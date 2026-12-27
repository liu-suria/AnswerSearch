const { chromium } = require("playwright");
const assert = require("node:assert/strict");
const { createServer } = require("node:http");
const { readFile } = require("node:fs/promises");

(async () => {
  const server = createServer(async (req, res) => {
    const file = req.url.slice(1);
    if (!["index.html", "app.js", "core.js", "styles.css", "smart.css", "favicon.svg"].includes(file))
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
    await page.click("#firstAddBtn");
    const rows = Array.from({ length: 1200 }, (_, i) => `城市${i},<img src=x> & A`);
    await page.locator("#fileInput").setInputFiles({
      name: "large.csv", mimeType: "text/csv", buffer: Buffer.from(["问题,答案", ...rows].join("\n")),
    });
    const input = page.locator("#searchInput");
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
    console.log("HTTP offline, replacement, 1200 cards, last highlight, escaping and mobile layout passed");
  } finally {
    server.close();
    await browser.close();
  }
})();
