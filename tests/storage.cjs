const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const { chromium } = require("playwright");
const { pathToFileURL } = require("node:url");
const url = pathToFileURL("index.html").href;
let browser;
before(async () => { browser = await chromium.launch(); });
after(() => browser.close());

async function offline(t) {
  const context = await browser.newContext();
  const page = await context.newPage();
  t.after(() => context.close());
  page.setDefaultTimeout(5000);
  page.on("dialog", d => d.accept());
  await page.route("https://**", r => r.abort());
  return page;
}

test("only the summary announces results", async t => {
  const page = await offline(t);
  await page.goto(url);
  assert.equal(await page.locator('#resultSummary[role=status][aria-live=polite][aria-atomic=true]').count(), 1);
  assert.equal(await page.locator("#results[aria-live]").count(), 0);
  assert.equal(await page.locator("#loadError[role=alert]").count(), 1);
});

test("early same-name imports serialize, replace in place and preserve unrelated cards", async t => {
  const page = await offline(t);
  await page.addInitScript(() => {
    window.drop = (name, value) => {
      const dataTransfer = new DataTransfer();
      dataTransfer.items.add(new File(["问题,答案\n城市," + value], name + ".csv"));
      document.querySelector("#dropZone").dispatchEvent(new DragEvent("drop", { dataTransfer }));
      dataTransfer.items.clear();
    };
    document.addEventListener("DOMContentLoaded", () => {
      drop("A", "旧");
      drop("B", "其他");
      drop("A", "新");
    });
  });
  await page.goto(url);
  await page.locator("#searchInput").fill("城市");
  await page.getByText("新", { exact: true }).waitFor();
  assert.equal(await page.locator(".bank-item").count(), 2);
  const id = await page.locator(".active").getAttribute("data-id");
  await page.evaluate(() => drop("A", "替换"));
  await page.getByText("替换", { exact: true }).waitFor();
  assert.equal(await page.locator(".active").getAttribute("data-id"), id);
  const card = await page.locator(".question-card").elementHandle();
  await page.click(".active .bank-select");
  assert.ok(await card.evaluate(el => el.isConnected));
  await page.click(".bank-item:not(.active) .bank-delete");
  await page.getByText("1 个", { exact: true }).waitFor();
  assert.ok(await card.evaluate(el => el.isConnected));
});

test("real v1 upgrade, lazy reads, rollback and reload", async t => {
  const page = await offline(t);
  await seedLegacy(page, ["A", "B"].map(id => ({
    id, name: id + ".csv", updatedAt: id === "A" ? 2 : 1, sheetCount: 1,
    questions: [{ question: id + "甲乙", answer: "丙丁", searchText: id.toLowerCase() + "甲乙丙丁" }],
  })));
  await page.addInitScript(() => {
    window.reads = [];
    for (const method of ["get", "getAll"]) {
      const original = IDBObjectStore.prototype[method];
      IDBObjectStore.prototype[method] = function (...args) {
        if (this.name === "banksMeta" && method === "get" && this.transaction.mode === "readwrite")
          return original.apply(this, args); // Revision check before an index write.
        reads.push([this.name, method, ...args]);
        return original.apply(this, args);
      };
    }
  });
  await page.reload();
  const input = page.locator("#searchInput");
  await input.fill("乙丙");
  assert.deepEqual(await page.evaluate(() => reads), [["banksMeta", "getAll"], ["bankPayloads", "get", "A"]]);
  assert.equal(await page.locator(".question-card").count(), 0);
  await input.fill("甲乙");
  await page.click(".bank-item:not(.active) .bank-select");
  await page.getByText("B甲乙", { exact: true }).waitFor();
  assert.deepEqual(await page.evaluate(() => reads.at(-1)), ["bankPayloads", "get", "B"]);
  await page.evaluate(() => {
    const put = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function (...args) {
      if (this.name === "bankPayloads") throw new DOMException("quota", "QuotaExceededError");
      return put.apply(this, args);
    };
  });
  await page.locator("#fileInput").setInputFiles({
    name: "B.csv", mimeType: "text/csv", buffer: Buffer.from("问题,答案\n替换,失败\n第二,条"),
  });
  await page.locator("#loadError").waitFor();
  await page.reload();
  await input.fill("甲乙");
  await page.getByText("A甲乙", { exact: true }).waitFor();
  await page.click(".active .bank-delete");
  await page.getByText("B甲乙", { exact: true }).waitFor();
  await page.reload();
  await input.waitFor();
  assert.equal(await page.locator(".bank-item").count(), 1);
  assert.match(await page.textContent("#fileSummary"), /B.csv · 共 1 条/);
});

const legacyBank = {
  id: "legacy", name: "old.csv", updatedAt: 1,
  questions: [{ question: "北京", answer: "城市", searchText: "北京城市", pinyinText: "beijing chengshi" }],
};

async function seedLegacy(page, banks, hold = false) {
  await page.route("**/app.js", r => r.fulfill({ body: "" }));
  await page.goto(url);
  await page.evaluate(({ banks, hold }) => new Promise((resolve, reject) => {
    const req = indexedDB.open("answersearch-db", 1);
    req.onupgradeneeded = () => {
      const store = req.result.createObjectStore("banks", { keyPath: "id" });
      for (const bank of banks) store.put(bank);
    };
    req.onerror = () => reject(req.error);
    req.onsuccess = () => {
      if (hold) window.legacy = req.result;
      else req.result.close();
      resolve();
    };
  }), { banks, hold });
  await page.unroute("**/app.js");
}

test("blocked upgrade explains how to resume and clears on success", async t => {
  const old = await offline(t);
  await seedLegacy(old, [legacyBank], true);
  const page = await old.context().newPage();
  page.setDefaultTimeout(5000);
  await page.route("https://**", r => r.abort());
  await page.goto(url);
  await page.locator("#loadError").waitFor();
  assert.match(await page.textContent("#loadError"), /关闭.*标签/);
  await old.evaluate(() => legacy.close());
  await page.locator("#searchInput").waitFor();
  assert.ok(await page.locator("#loadError").isHidden());
});

test("legacy pinyin works offline and upgraded indexes survive reload", async t => {
  const page = await offline(t);
  await seedLegacy(page, [legacyBank]);
  await page.reload();
  const input = page.locator("#searchInput");
  await input.fill("beijing");
  assert.equal(await page.locator(".question-card").count(), 1);
  await page.route("**/pinyin-pro@*/dist/index.js", r =>
    r.fulfill({ path: "node_modules/pinyin-pro/dist/index.js", contentType: "application/javascript" }));
  await page.reload();
  await input.waitFor();
  await page.waitForFunction(() => new Promise(resolve => {
    const req = indexedDB.open("answersearch-db");
    req.onsuccess = () => {
      const db = req.result;
      const read = db.transaction("bankPayloads").objectStore("bankPayloads").get("legacy");
      read.onsuccess = () => {
        const [q] = read.result;
        db.close();
        resolve(q.indexVersion === 2 && q.searchText.includes("北京\u001f城市") &&
          q.pinyinText.includes("beijing\u001fchengshi"));
      };
    };
  }));
});

test("a successful queued drop keeps the preceding error visible", async t => {
  const page = await offline(t);
  await page.goto(url);
  await page.evaluate(() => {
    for (const [name, text] of [["bad.csv", ""], ["good.csv", "问题,答案\n题,答"]]) {
      const dataTransfer = new DataTransfer();
      dataTransfer.items.add(new File([text], name));
      document.querySelector("#dropZone").dispatchEvent(new DragEvent("drop", { dataTransfer }));
    }
  });
  await page.getByText("good.csv", { exact: true }).waitFor();
  assert.ok(await page.locator("#loadError").isVisible());
  assert.match(await page.textContent("#loadError"), /bad.csv/);
});

test("storage initialization failure is reported on every retry", async t => {
  const page = await offline(t);
  await page.addInitScript(() => { indexedDB.open = () => { throw Error("denied"); }; });
  await page.goto(url);
  for (let i = 0; i < 2; i++) {
    await page.click("#closeUploadBtn");
    await page.locator("#fileInput").setInputFiles("题库导入模板.csv");
    await page.locator("#loadError").waitFor();
    assert.match(await page.textContent("#loadError"), /存储初始化失败/);
  }
});
