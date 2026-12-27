const assert = require("node:assert/strict");
const { chromium } = require("playwright");
const XLSX = require("xlsx");
const { pathToFileURL } = require("node:url");
const { readFileSync } = require("node:fs");
const { gzipSync } = require("node:zlib");
const { createHash } = require("node:crypto");

const count = 10000;
const rows = [["问题", "答案", "分类备注"]];
for (let i = 0; i < count; i++)
  rows.push([`第${i}题 城市交通 route${i} 如何换乘？`, `地铁${i % 37}号线 <站点> & 公交`, "出行"]);
const book = XLSX.utils.book_new();
XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet(rows), "CSV");
const fixtures = {
  csv: Buffer.from(rows.map(row => row.join(",")).join("\r\n")),
  xlsx: XLSX.write(book, { bookType: "xlsx", type: "buffer" }),
};
const digests = {};
async function sample(browser, root, ext) {
  const page = await browser.newPage();
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Emulation.setCPUThrottlingRate", { rate: 2 });
  await page.route("https://cdn.jsdelivr.net/npm/**", route => {
    if (ext === "csv") return route.abort();
    const path = route.request().url().split("/npm/")[1].replace(/@[0-9.]+\//, "/");
    return route.fulfill({ path: "node_modules/" + path, contentType: "application/javascript" });
  });
  await page.goto(pathToFileURL(root + "/index.html").href);
  await page.waitForSelector("#firstAddBtn");
  const start = await page.evaluate(() => {
    window.stats = {};
    function time(obj, key) {
      const fn = obj[key];
      obj[key] = function (...args) {
        const t = performance.now();
        const result = fn.apply(this, args);
        stats[key] = performance.now() - t;
        return result;
      };
    }
    if (window.XLSX) {
      time(XLSX, "read");
      time(XLSX.utils, "sheet_to_json");
    }
    // app.js already captured the core functions. Profile a separate pass after import.
    const put = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function (...args) {
      const t = performance.now();
      this.transaction.addEventListener("complete", () => stats.write = performance.now() - t);
      return put.apply(this, args);
    };
    return performance.now();
  });
  await page.locator("#fileInput").setInputFiles({
    name: "bank." + ext, mimeType: "application/octet-stream", buffer: fixtures[ext],
  });
  await page.waitForFunction(() => document.querySelector("#fileSummary").textContent.includes("10000"));
  const metrics = await page.evaluate(() => ({ ...stats, import: performance.now() }));
  metrics.import -= start;
  metrics.start = start;
  Object.assign(metrics, await page.evaluate(text => {
    const t = performance.now();
    const matrix = AnswerSearch.parseCsvMatrix(text);
    const m = performance.now();
    AnswerSearch.parseSheet(matrix, "CSV");
    return { csvDecode: m-t, index: performance.now()-m };
  }, fixtures.csv.toString()));
  await page.reload();
  await page.waitForSelector("#searchInput");
  metrics.reload = await page.evaluate(() => performance.now());
  const result = await page.evaluate(async count => {
    const input = document.querySelector("#searchInput");
    const results = document.querySelector("#results");
    function run(value) {
      input.value = value;
      input.dispatchEvent(new Event("input"));
      return results.offsetHeight;
    }
    const db = await new Promise(resolve => {
      const req = indexedDB.open("answersearch-db");
      req.onsuccess = () => resolve(req.result);
    });
    const store = db.version === 1 ? "banks" : "bankPayloads";
    const [stored] = await new Promise(resolve => {
      const req = db.transaction(store).objectStore(store).getAll();
      req.onsuccess = () => resolve(req.result);
    });
    const questions = db.version === 1 ? stored.questions : stored;
    db.close();
    const queries = ["route9876", "route987", "route987 城", "route987 城市", "route987 chengshi", "无结果"];
    let t = performance.now();
    let hits = 0;
    for (let i = 0; i < 4; i++)
      for (const term of queries) hits += questions.filter(AnswerSearch.query(term, "all").matches).length;
    const scan = performance.now() - t;
    t = performance.now();
    const output = queries.map(term => {
      run(term);
      return results.innerHTML;
    });
    const incremental = performance.now() - t;
    t = performance.now();
    run("城市");
    const first = performance.now() - t;
    if (!results.firstElementChild || !document.querySelector("#resultSummary").textContent.includes(count))
      throw Error("Missing first result or total");
    while (results.childElementCount < count) await new Promise(requestAnimationFrame);
    const height = results.offsetHeight;
    const full = performance.now() - t;
    const html = results.innerHTML;
    async function hash(records) {
      const bytes = new TextEncoder().encode(JSON.stringify([records, hits, output, html]));
      return Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", bytes)));
    }
    const raw = await hash(questions);
    // Only the derived index format differs across schemas. Keep raw hashes within
    // each version, and compare all fields, hits and HTML across versions.
    const digest = await hash(questions.map(({ indexVersion, searchText, pinyinText, ...fields }) => ({
      ...fields, searchText: searchText.replace(/\u001f/g, ""),
      pinyinText: pinyinText.replace(/[\s\u001f]/g, ""),
    })));
    return { scan, incremental, first, full, height, digest, raw };
  }, count);
  const { digest, raw, height, ...times } = result;
  const rawHash = Buffer.from(raw).toString("hex");
  assert.equal(rawHash, digests[root + ext] ??= rawHash);
  assert.ok(height > 0);
  const hash = Buffer.from(digest).toString("hex");
  assert.equal(hash, digests[ext] ??= hash);
  await page.close();
  return { ...metrics, ...times };
}

(async () => {
  const browser = await chromium.launch();
  console.log(require("node:os").hostname(), browser.version());
  const labels = process.argv[2] === "baseline" ? ["A", "A'"] : ["A", "A'", "B"];
  const data = {};
  try {
    for (const label of labels) {
      const root = label === "B" ? "." : "perf-base";
      const files = ["index.html", "app.js", "core.js", "styles.css", "smart.css", "favicon.svg",
        ...(root === "." ? ["import-worker.js"] : [])]
        .map(file => readFileSync(root + "/" + file));
      const size = fn => files.reduce((n, f) => n + fn(f).length, 0);
      console.log(label, size(f => f), size(gzipSync), createHash("sha256").update(Buffer.concat(files)).digest("hex"));
    }
    for (let i = 0; i < (labels.length === 2 ? 2 : 6); i++) {
      for (const label of labels)
        for (const ext of Object.keys(fixtures)) {
          const times = await sample(browser, label === "B" ? "." : "perf-base", ext);
          console.log(i, label, ext, JSON.stringify(times), digests[ext]);
          for (const [key, value] of Object.entries(times))
            ((data[ext + "." + key] ??= {})[label] ??= []).push(value);
        }
      labels.push(labels.shift());
    }
    for (const [key, groups] of Object.entries(data)) {
      const stats = Object.values(groups).map(values => {
        values.sort((a,b) => a-b);
        const n = values.length;
        const mean = values.reduce((a,b) => a+b) / n;
        return [(values[n/2-1]+values[n/2])/2, values[Math.ceil(n*.95)-1],
          values.reduce((s,v) => s+(v-mean)**2, 0)/n];
      });
      console.log("|", key, "|", stats.map(row => row.map(x => x.toFixed(2)).join("/")).join(" | "),
        "|", (stats[0][0]/stats.at(-1)[0]).toFixed(2), "|");
    }
  } finally {
    await browser.close();
  }
})();
