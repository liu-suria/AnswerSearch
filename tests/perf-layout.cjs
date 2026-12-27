const { chromium } = require("playwright");
const { pathToFileURL } = require("node:url");
const assert = require("node:assert/strict");
(async () => {
  const browser = await chromium.launch();
  try {
    for (const width of [1280, 390]) {
      const boxes = [];
      for (const root of ["perf-base", "."]) {
        const page = await browser.newPage({ viewport: { width, height: 844 } });
        await page.route("https://**", (r) => r.abort());
        await page.goto(pathToFileURL(root + "/index.html").href);
        await page.click("#firstAddBtn");
        const rows = Array.from(
          { length: 120 },
          (_, i) =>
            `城市${i}如何换乘？,站点${i},${i % 2 ? "出行".repeat(100) : "出行"},${i % 2 ? "线路" : ""},${i % 2 ? "地铁" : ""}`,
        );
        await page
          .locator("#fileInput")
          .setInputFiles({
            name: "bank.csv",
            mimeType: "text/csv",
            buffer: Buffer.from(["问题,答案,分类备注,解析,选项A", ...rows].join("\r\n")),
          });
        await page.waitForSelector("#searchInput");
        const snapshot = await page.evaluate(async () => {
          const input = document.querySelector("#searchInput"),
            out = document.querySelector("#results");
          function search(text) {
            input.value = text;
            input.dispatchEvent(new Event("input"));
          }
          const frame = () => new Promise(requestAnimationFrame);
          search("城市");
          await frame();
          const first = out.childElementCount;
          search("城市119");
          await frame();
          await frame();
          const after = out.childElementCount;
          search("城市");
          await frame();
          await frame();
          // A pending smooth scroll can advance during the search frames.
          const previousScroll = scrollY;
          window.scrollTo({ top: 0, behavior: "instant" });
          return {
            previousScroll, scroll: scrollY,
            first,
            after,
            count: out.childElementCount,
            rects: [...out.querySelectorAll("*")].map((e) => {
              const { x, y, width, height } = e.getBoundingClientRect();
              return [e.className, x, y, width, height];
            }),
          };
        });
        console.log(root, width, "scroll before measurement", snapshot.previousScroll, snapshot.rects[0]);
        assert.equal(snapshot.scroll, 0);
        assert.equal(snapshot.after, 1);
        assert.equal(snapshot.count, 120);
        if (root === ".") assert.equal(snapshot.first, 20);
        boxes.push(snapshot.rects);
        await page.close();
      }
      assert.equal(boxes[0].length, boxes[1].length);
      const diffs = boxes[0].filter((a, i) => a.some((v, j) => v !== boxes[1][i][j]));
      console.log(width, boxes[0].length, "rects, differences", diffs.length, diffs.slice(0, 5));
      assert.equal(diffs.length, 0);
    }
  } finally {
    await browser.close();
  }
})();
