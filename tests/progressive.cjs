const { chromium } = require("playwright");
const assert = require("node:assert/strict");
const { createServer } = require("node:http");
const { readFile } = require("node:fs/promises");

(async () => {
  const server = createServer(async (req, res) => {
    const file = req.url.slice(1);
    if (!["index.html", "app.js", "import-worker.js", "core.js", "styles.css", "smart.css", "favicon.svg"].includes(file))
      return res.writeHead(404).end();
    res.setHeader("Content-Type", file.endsWith(".js") ? "text/javascript" :
      file.endsWith(".css") ? "text/css" : file.endsWith(".svg") ? "image/svg+xml" : "text/html; charset=utf-8");
    res.end(await readFile(file));
  });
  const browser = await chromium.launch();
  try {
    await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
    const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
    await page.route("https://**", route => route.abort());
    await page.goto(`http://127.0.0.1:${server.address().port}/index.html`);
    page.on("dialog", d => d.accept());
    await page.locator("#fileInput").setInputFiles({
      name: "small.csv", mimeType: "text/csv", buffer: Buffer.from("问题,答案\n城市小,唯一"),
    });
    await page.locator("#searchInput").waitFor();
    await page.click("#addBankBtn");
    // The HTTP import must complete even when main-thread CSV decoding is unavailable.
    await page.evaluate(() => { File.prototype.text = () => { throw Error("main-thread decode"); }; });
    const rows = Array.from({ length: 1200 }, (_, i) => `城市${i},<img src=x> & A`);
    await page.locator("#fileInput").setInputFiles({
      name: "large.csv", mimeType: "text/csv", buffer: Buffer.from(["问题,答案", ...rows].join("\n")),
    });
    const input = page.locator("#searchInput");
    await page.getByText("large.csv", { exact: true }).waitFor();
    const rapid = action => page.evaluate(async action => {
      const input = document.querySelector("#searchInput");
      const results = document.querySelector("#results");
      const run = value => {
        input.value = value;
        input.dispatchEvent(new Event("input"));
      };
      const frames = async () => {
        await new Promise(requestAnimationFrame);
        await new Promise(requestAnimationFrame);
      };
      run("城市");
      const first = results.childElementCount;
      const summary = document.querySelector("#resultSummary").textContent;
      if (action === "mid") await frames();
      const pending = results.childElementCount;
      if (action === "query" || action === "mid") run("城市1199");
      else document.querySelector(action).click();
      let stale = false;
      const observer = new MutationObserver(() => { stale ||= results.childElementCount > 20; });
      observer.observe(results, { childList: true });
      await frames();
      await frames();
      observer.disconnect();
      return [first, summary, pending, stale, results.childElementCount];
    }, action);
    for (const action of ["query", "#resetSearchBtn", "mid", ".bank-item:not(.active) .bank-select"]) {
      assert.deepEqual(await rapid(action), [20, "命中 1200 条", 20, false, action === "#resetSearchBtn" ? 0 : 1], action);
    }
    await page.getByText("城市小", { exact: true }).waitFor();
    await page.click(".bank-item:not(.active) .bank-select");
    await page.waitForFunction(() => document.querySelector("#resultSummary").textContent === "命中 1200 条");
    await input.fill("城市");
    assert.equal(await page.textContent("#resultSummary"), "命中 1200 条");
    await input.fill("城市1199");
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    const cards = page.locator(".question-card");
    assert.equal(await cards.count(), 1);
    await input.fill("城市");
    await cards.nth(1199).scrollIntoViewIfNeeded();
    assert.equal(await cards.last().locator(".number").textContent(), "1200");
    assert.equal(await cards.last().locator("mark").textContent(), "城市");
    assert.equal(await cards.last().locator(".answer-content").innerText(), "<img src=x> & A");
    assert.equal(await cards.locator("img").count(), 0);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    assert.deepEqual(await rapid(".active .bank-delete"), [20, "命中 1200 条", 20, false, 1]);
    await page.getByText("城市小", { exact: true }).waitFor();
    console.log("HTTP offline, replacement, 1200 cards, last highlight, escaping and mobile layout passed");
  } finally {
    server.close();
    await browser.close();
  }
})();
