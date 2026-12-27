const assert = require("node:assert/strict");
const before = require("../perf-base/core.js");
const after = require("../core.js");

let seed = 20261226;
function random(n) {
  seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
  return seed % n;
}
const cells = ["", "  ", "甲", "乙", "答案", "题干", "选项B", "a", "题型", "北京", null, 0, false, "长".repeat(25)];
for (let trial = 0; trial < 2000; trial++) {
  const rows = Array.from({ length: random(10) }, () => {
    const row = Array(random(9));
    for (let i = 0; i < row.length; i++) if (random(5)) row[i] = cells[random(cells.length)];
    return row;
  });
  const csv = rows.map(row => row.join(",")).join(["\r", "\n", "\r\n"][random(3)]);
  assert.deepEqual(after.parseCsvMatrix(csv), before.parseCsvMatrix(csv), "CSV trial " + trial);
  const records = after.parseSheet(rows, "表");
  assert.deepEqual(records, before.parseSheet(rows, "表"), "matrix trial " + trial);
  const type = ["qa", "choice", "all"][random(3)];
  const term = cells[random(cells.length)] + " " + cells[random(cells.length)];
  assert.deepEqual(records.filter(after.query(term, type).matches),
    records.filter(before.query(term, type).matches), "query trial " + trial);
}
console.log("2000 seeded sparse matrices, CSVs, headers and queries match the control");
