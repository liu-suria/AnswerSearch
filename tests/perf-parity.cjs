const assert = require("node:assert/strict");
const before = require("../perf-base/core.js");
const after = require("../core.js");

let seed = 20261226;
function random(n) {
  seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
  return seed % n;
}
const cells = ["", "  ", "甲", "乙", "答案", "题干", "选项B", "a", "题型", "北京", null, 0, false, "长".repeat(25)];
// Keep the frozen parser as the oracle. Tag populated cells under recognized
// headers to distinguish equal values in different columns without guessing by value.
function expectedRecords(rows) {
  const records = before.parseSheet(rows, "表");
  const data = rows.filter(row => row.some(v => String(v ?? "").trim()));
  const header = data[0] || [];
  const classification = header.indexOf("题型");
  if (classification >= 0 || header.includes("答案")) {
    const tagged = data.slice(1).map(row => row.map((v, j) => String(v ?? "").trim() ? String(j) : ""));
    const sources = before.parseSheet([header, ...tagged], "表");
    records.forEach((q, i) => {
      const source = sources[i];
      if (source.answer === source.question) q.answer = "";
      const value = String(data[i + 1][classification] ?? "").trim();
      if (value && source.question !== String(classification)) {
        const pos = source.extras.filter(x => Number(x.value) < classification).length;
        q.extras.splice(pos, 0, { label: "题型", value });
      }
    });
  }
  for (const q of records) {
    q.indexVersion = 2;
    q.searchText = [q.question, q.answer, q.explanation, ...q.options,
      ...q.extras.flatMap(x => [x.label, x.value]), q.sheetName]
      .map(v => String(v ?? "").toLowerCase().replace(/\s/g, "")).join("\u001f");
  }
  return records;
}
for (let trial = 0; trial < 2000; trial++) {
  const rows = Array.from({ length: random(10) }, () => {
    const row = Array(random(9));
    for (let i = 0; i < row.length; i++) if (random(5)) row[i] = cells[random(cells.length)];
    return row;
  });
  const csv = rows.map(row => row.join(",")).join(["\r", "\n", "\r\n"][random(3)]);
  assert.deepEqual(after.parseCsvMatrix(csv), before.parseCsvMatrix(csv), "CSV trial " + trial);
  const records = after.parseSheet(rows, "表");
  assert.deepEqual(records, expectedRecords(rows), "matrix trial " + trial);
  const type = ["qa", "choice", "all"][random(3)];
  const term = cells[random(cells.length)] + " " + cells[random(cells.length)];
  assert.deepEqual(records.filter(after.query(term, type).matches),
    records.filter(before.query(term, type).matches), "query trial " + trial);
}
console.log("2000 seeded sparse matrices, CSVs, headers and queries match the control");
