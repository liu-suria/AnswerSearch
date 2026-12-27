const { chromium } = require("playwright");
const assert = require("node:assert/strict");
const { pathToFileURL } = require("node:url");

(async () => {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    page.setDefaultTimeout(5000);
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await page.route("https://cdn.jsdelivr.net/**", (route) => route.abort());
    await page.goto(pathToFileURL("index.html").href);
    const input = page.locator("#searchInput");
    const upload = page.locator("#fileInput");
    const cards = page.locator(".question-card");
    await page.click("#firstAddBtn");
    await upload.setInputFiles("题库导入模板.csv");
    await input.fill("首都");
    console.log("离线检索", await page.textContent("#resultSummary"));
    assert.equal(await cards.count(), 1);
    assert.match(await cards.innerText(), /北京/);
    await input.fill("火星");
    assert.equal(await cards.count(), 0);
    await input.evaluate((el) => {
      el.dispatchEvent(new CompositionEvent("compositionstart"));
      el.value = "光合作用";
      el.dispatchEvent(new InputEvent("input", { isComposing: true }));
    });
    assert.equal(await cards.count(), 0);
    await input.dispatchEvent("compositionend");
    assert.equal(await cards.count(), 1);
    await page.click("#addBankBtn");
    await upload.setInputFiles({ name: "空.csv", mimeType: "text/csv", buffer: Buffer.alloc(0) });
    await page.locator("#loadError").waitFor();
    await page.click("#closeUploadBtn");
    // 使用与页面相同版本的真实依赖，让文件入口不依赖 CDN 可用性。
    await page.route("https://cdn.jsdelivr.net/npm/**", (route) => {
      const path = route
        .request()
        .url()
        .split("/npm/")[1]
        .replace(/@[0-9.]+\//, "/");
      return route.fulfill({ path: "node_modules/" + path, contentType: "application/javascript" });
    });
    await page.reload();
    await input.fill("guanghezuoyong");
    assert.match(await cards.innerText(), /绿色植物/);
    await page.selectOption("#typeFilter", "choice");
    assert.equal(await cards.count(), 0);
    await page.selectOption("#typeFilter", "all");
    const XLSX = require("xlsx");
    const book = XLSX.utils.book_new();
    const payload = "<img src=x onerror=window.injected=1> & mark 北京";
    for (const name of ["甲表", "乙表"]) {
      const sheet = XLSX.utils.aoa_to_sheet([
        ["问题", "答案", "地区", "编号"],
        [payload, "首都", name, 7],
      ]);
      sheet.D2.z = "0000";
      XLSX.utils.book_append_sheet(book, sheet, name);
    }
    for (const bookType of ["xls", "xlsx"]) {
      await page.click("#addBankBtn");
      await upload.setInputFiles({
        name: "城市." + bookType,
        mimeType: "application/octet-stream",
        buffer: XLSX.write(book, { bookType, type: "buffer" }),
      });
      await page.locator("#uploadPanel").waitFor({ state: "hidden" });
      await input.fill("beijing 首都");
      assert.equal(await cards.count(), 2);
      assert.deepEqual(await cards.locator(".sheet-badge").allTextContents(), ["甲表", "乙表"]);
      assert.deepEqual(await cards.locator(".extra-row:last-child span").allTextContents(), ["0007", "0007"]);
      await input.fill("北京 mark 乙表");
      assert.equal(await cards.count(), 1);
      assert.equal(await cards.locator(".question-text").textContent(), payload);
      assert.equal(await cards.locator("img, mark mark").count(), 0);
      assert.equal(await cards.locator(".question-text mark").count(), 2);
      assert.equal(await page.evaluate(() => window.injected), undefined);
    }
    for (const width of [1280, 390]) {
      await page.setViewportSize({ width, height: 844 });
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
      const box = await input.boundingBox();
      assert.ok(box.width > 150 && box.x + box.width <= width);
      console.log(width, await page.textContent("#fileSummary"), await page.textContent("#resultSummary"));
    }
    page.on("dialog", (d) => d.accept());
    await page.click(".active .bank-delete");
    await page.getByText("2 个", { exact: true }).waitFor();
    await page.reload();
    await input.waitFor();
    assert.equal(await page.locator(".bank-item").count(), 2);
    assert.equal(await page.getByText("城市.xlsx").count(), 0);
    await page.keyboard.press("/");
    assert.ok(await input.evaluate((el) => el === document.activeElement));
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
  }
})();
