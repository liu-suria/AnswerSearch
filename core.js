const AnswerSearch = (() => {
  "use strict";
  const aliases = {
    type: ["类型", "题型", "type", "questiontype", "题目类型", "分类"],
    question: [
      "题干",
      "题目",
      "问题",
      "提问",
      "标题",
      "名称",
      "主题",
      "关键词",
      "question",
      "title",
      "name",
      "subject",
      "prompt",
      "key",
    ],
    answer: [
      "答案",
      "正确答案",
      "参考答案",
      "回复",
      "内容",
      "正文",
      "详情",
      "说明",
      "知识",
      "知识内容",
      "value",
      "answer",
      "content",
      "detail",
      "description",
      "response",
    ],
    explanation: [
      "解析",
      "答案解析",
      "备注",
      "补充",
      "解释",
      "来源",
      "出处",
      "explanation",
      "analysis",
      "remark",
      "note",
      "source",
    ],
    optionA: ["选项a", "a", "optiona", "答案a"],
    optionB: ["选项b", "b", "optionb", "答案b"],
    optionC: ["选项c", "c", "optionc", "答案c"],
    optionD: ["选项d", "d", "optiond", "答案d"],
    optionE: ["选项e", "e", "optione", "答案e"],
    optionF: ["选项f", "f", "optionf", "答案f"],
  };
  const allAliasNames = new Set(Object.values(aliases).flat().map(normalizeHeader));
  function normalizeHeader(v) {
    return String(v ?? "")
      .trim()
      .toLowerCase()
      .replace(/[\s_\-—（）()【】[\]：:]/g, "");
  }
  const normalize = (v) =>
    String(v ?? "")
      .toLowerCase()
      .replace(/\s+/g, "");
  const clean = (v) => String(v ?? "").trim();
  function pinyinText(v) {
    try {
      return (
        globalThis.pinyinPro
          ?.pinyin(String(v ?? ""), { toneType: "none", type: "array" })
          .join("")
          .toLowerCase() || ""
      );
    } catch {
      return "";
    }
  }
  function trimMatrix(matrix) {
    const rows = [];
    let width = 0;
    for (const source of matrix || []) {
      const row = (source || []).map(clean);
      let end = row.length;
      while (end && !row[end - 1]) end--;
      if (!end) continue;
      width = Math.max(width, end);
      rows.push(row);
    }
    // Only the header needs slots for absent cells in wider rows.
    if (rows.length) rows[0] = Array.from({ length: width }, (_, i) => rows[0][i] || "");
    return rows;
  }
  function looksLikeHeader(row, nextRows) {
    const values = row.filter(Boolean);
    if (!values.length) return false;
    const normalized = values.map(normalizeHeader);
    if (normalized.some((v) => allAliasNames.has(v))) return true;
    const unique = new Set(normalized).size === normalized.length;
    const short = values.filter((v) => v.length <= 24).length / values.length >= 0.8;
    const dataBelow = nextRows.length > 0;
    const repeatedBelow = nextRows
      .some((r) => r.some((v, i) => v && normalizeHeader(v) === normalized[i]));
    return unique && short && dataBelow && !repeatedBelow;
  }
  function uniqueHeaders(row) {
    const used = new Map();
    return row.map((v, i) => {
      const base = clean(v) || `第${i + 1}列`;
      const count = (used.get(base) || 0) + 1;
      used.set(base, count);
      return count === 1 ? base : `${base}_${count}`;
    });
  }

  function indexRecord(q, i) {
    q.id ??= i + 1;
    q.options ??= [];
    q.extras ??= [];
    q.sheetName ??= "";
    q.type = q.options.some(Boolean) ? "choice" : "qa";
    q.kind ||= q.type === "choice" ? "question" : "qa";
    const convert = typeof globalThis.pinyinPro?.pinyin === "function";
    if (q.indexVersion !== 2) {
      q.searchText = "";
      if (q.pinyinText) q.legacyPinyin = true;
    }
    q.indexVersion = 2;
    q.pinyinText ||= "";
    const rebuildPinyin = convert && (!q.pinyinText || q.legacyPinyin);
    if (!q.searchText || rebuildPinyin) {
      const text = [
        q.question,
        q.answer,
        q.explanation,
        ...q.options,
        ...q.extras.flatMap((x) => [x.label, x.value]),
        q.sheetName,
      ].join("\u001f");
      q.searchText ||= normalize(text);
      if (rebuildPinyin) {
        const converted = normalize(pinyinText(text));
        if (converted) {
          q.pinyinText = converted;
          delete q.legacyPinyin;
        }
      }
    }
    return q;
  }

  function parseSheet(matrix, sheetName) {
    const rows = trimMatrix(matrix);
    if (!rows.length) return [];
    const hasHeader = looksLikeHeader(rows[0], rows.slice(1, 6));
    const headers = uniqueHeaders(hasHeader ? rows.shift() : rows[0].map(() => ""));
    const names = headers.map(normalizeHeader);
    const columns = Object.fromEntries(
      Object.entries(aliases).map(([key, list]) => [key, names.findIndex((name) => list.includes(name))]),
    );
    const used = new Set(Object.values(columns).filter((i) => i >= 0));
    const pair = !used.size && headers.length === 2;
    return rows.map((row, i) => {
      const options = ["A", "B", "C", "D", "E", "F"].map((letter) => row[columns["option" + letter]] || "");
      let primary = row[columns.question] ? columns.question : row.findIndex((v, j) => v && !used.has(j));
      if (primary < 0) primary = row.findIndex(Boolean);
      const question = row[primary];
      const answerColumn = pair ? 1 : columns.answer;
      const answer = primary === answerColumn ? "" : row[answerColumn] || "";
      const extras = [];
      if (!pair)
        row.forEach((value, j) => {
          if (value && j !== primary && (j === columns.type || !used.has(j)))
            extras.push({ label: headers[j], value });
        });
      const kind = options.some(Boolean)
        ? "question"
        : columns.question >= 0 && columns.answer >= 0
          ? "qa"
          : "knowledge";
      return indexRecord(
        {
          id: sheetName + "-" + (i + 1),
          question,
          answer,
          explanation: row[columns.explanation] || "",
          options,
          extras,
          sheetName,
          kind,
        },
        i,
      );
    });
  }

  function parseCsvMatrix(text) {
    if (!text.includes('"')) return text.split(/\r\n?|\n/).map(line => line.split(","));
    const rows = [];
    let row = [],
      cell = "",
      quoted = false;
    for (let i = 0; i < text.length; i++) {
      const c = text[i],
        n = text[i + 1];
      if (c === '"' && quoted && n === '"') {
        cell += '"';
        i++;
      } else if (c === '"') quoted = !quoted;
      else if (c === "," && !quoted) {
        row.push(cell);
        cell = "";
      } else if ((c === "\n" || c === "\r") && !quoted) {
        if (c === "\r" && n === "\n") i++;
        row.push(cell);
        rows.push(row);
        row = [];
        cell = "";
      } else cell += c;
    }
    row.push(cell);
    rows.push(row);
    return rows;
  }

  function query(value, type) {
    const terms = value.trim().split(/\s+/).filter(Boolean);
    const keys = terms.map((term) => [normalize(term), normalize(pinyinText(term))].filter(Boolean));
    const matches = (q) =>
      (type === "all" || q.type === type) &&
      keys.every(
        ([word, py]) =>
          q.searchText.includes(word) || q.pinyinText.includes(word) || (py && q.pinyinText.includes(py)),
      );
    return { terms, matches };
  }
  async function readFile(file, ext) {
    if (ext === "csv")
      return { records: parseSheet(parseCsvMatrix(await file.text()), "CSV"), sheetCount: 1 };
    if (!globalThis.XLSX) throw new Error("Excel 解析组件加载失败，请检查网络或改用 CSV。");
    const book = XLSX.read(await file.arrayBuffer(), { type: "array", cellDates: false });
    if (!book.SheetNames.length) throw new Error("文件中没有可读取的工作表。");
    const records = [];
    for (const name of book.SheetNames) {
      const matrix = XLSX.utils.sheet_to_json(book.Sheets[name], {
        header: 1,
        defval: "",
        raw: false,
        blankrows: false,
      });
      for (const record of parseSheet(matrix, name)) records.push(record);
    }
    return { records, sheetCount: book.SheetNames.length };
  }
  return { parseSheet, parseCsvMatrix, indexRecord, query, readFile };
})();
if (typeof module !== "undefined") module.exports = AnswerSearch;
