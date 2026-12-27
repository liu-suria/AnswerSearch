const { test } = require("node:test");
const assert = require("node:assert/strict");
const { parseSheet, parseCsvMatrix, indexRecord, query } = require("../core.js");

test("CSV 引号、换行、空行、重复列与相同值保留", () => {
  const rows = parseCsvMatrix('\ufeff问题,答案,城市,城市\r\n\r\n"谁,在哪","他说""好""\n再见",北京,北京');
  const [q] = parseSheet(rows, "测试");
  assert.equal(q.question, "谁,在哪");
  assert.equal(q.answer, '他说"好"\n再见');
  assert.deepEqual(q.extras, [
    { label: "城市", value: "北京" },
    { label: "城市_2", value: "北京" },
  ]);
  assert.ok(query("北京 再见 测试", "qa").matches(q));
  assert.ok(!query("北京 上海", "all").matches(q));
});
test("单列、无表头两列、普通多列和空表", () => {
  assert.deepEqual(parseSheet([[" "], []], "表"), []);
  assert.equal(parseSheet([[0]], "表")[0].question, "0");
  assert.equal(parseSheet([["甲", "乙"]], "表")[0].answer, "乙");
  const [q] = parseSheet(
    [
      ["品名", "颜色", "库存"],
      ["笔", "红", 0],
    ],
    "表",
  );
  assert.equal(q.extras[1].value, "0");
});
test("旧记录和导入记录共用索引，保留原拼音", () => {
  const [q] = parseSheet(
    [
      ["题干", "选项B", "答案"],
      ["城市", "北京", "B"],
    ],
    "表",
  );
  const old = indexRecord(
    {
      question: "城市",
      options: ["", "北京", "", "", "", ""],
      answer: "B",
      sheetName: "表",
      pinyinText: "beijing",
    },
    0,
  );
  assert.equal(q.searchText, old.searchText);
  assert.ok(query("beiJing 城市", "choice").matches(old));
  assert.ok(!query("北京", "qa").matches(q));
});

test("分类原样可检索，题型筛选仍取决于选项", () => {
  for (const label of ["分类", "题型", "类型"]) {
    const [q, empty] = parseSheet([["问题", label], ["首都", "世界地理"], ["其他", ""]], "表");
    assert.deepEqual(q.extras, [{ label, value: "世界地理" }]);
    assert.deepEqual(empty.extras, []);
    assert.ok(query("地理", "qa").matches(q));
    assert.ok(!query("地理", "choice").matches(q));
  }
});

test("知识内容只在同一列回退时去重", () => {
  assert.equal(parseSheet([["知识内容"], ["甲"]], "表")[0].answer, "");
  assert.equal(parseSheet([["问题", "知识内容"], ["甲", "甲"]], "表")[0].answer, "甲");
});

test("离线重载有效索引不再遍历附加字段", () => {
  const [q] = parseSheet([["问题"], ["甲"]], "表");
  // Existing fields are initialized on reload, but their contents should never be scanned.
  Object.defineProperty(q, "extras", { value: { flatMap() { throw Error("重复扫描"); } } });
  indexRecord(q, 0);
});

test("旧索引重建，字段内忽略空格，字段间仅分词匹配", () => {
  global.pinyinPro = { pinyin: s => [...s].map(c => ({ 乙: "yi", 丙: "bing" })[c] || c) };
  try {
    const q = indexRecord({ question: "甲 乙", answer: "丙丁", searchText: "甲乙丙丁", pinyinText: "jiayibingding" }, 0);
    for (const term of ["乙丙", "yibing"]) assert.ok(!query(term, "all").matches(q));
    for (const term of ["甲乙", "乙 丙", "yi bing"]) assert.ok(query(term, "all").matches(q));
  } finally {
    delete global.pinyinPro;
  }
});

test("分类用作标题时不重复显示", () => {
  const [q] = parseSheet([["分类", "答案"], ["地理", "甲"]], "表");
  assert.equal(q.question, "地理");
  assert.deepEqual(q.extras, []);
});
