const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const { chromium } = require("playwright");
const { pathToFileURL } = require("node:url");
const url = pathToFileURL("index.html").href;
let browser;
before(async () => { browser = await chromium.launch(); });
after(() => browser.close());

async function offline(t) {
  const page = await browser.newPage();
  t.after(() => page.close());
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
