(() => {
  "use strict";
  const DB_NAME = "answersearch-db",
    META = "banksMeta",
    PAYLOADS = "bankPayloads",
    DB_VERSION = 2;
  const storageError = "浏览器本地存储初始化失败，请确认未处于严格隐私模式。";
  const els = Object.fromEntries(Array.from(document.querySelectorAll("[id]"), el => [el.id, el]));
  let banks = [],
    activeBankId = "",
    questions, selection = 0, db;
  const { indexRecord, query } = AnswerSearch;
  function openDb() {
    return new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const database = req.result;
        const meta = database.createObjectStore(META, { keyPath: "id" });
        const payloads = database.createObjectStore(PAYLOADS);
        if (!database.objectStoreNames.contains("banks")) return;
        const scan = req.transaction.objectStore("banks").openCursor();
        scan.onsuccess = () => {
          const cursor = scan.result;
          if (!cursor) {
            database.deleteObjectStore("banks");
            return;
          }
          const { questions = [], ...bank } = cursor.value;
          meta.add({ ...bank, count: questions.length });
          payloads.add(questions, bank.id);
          cursor.continue();
        };
      };
      const blocked = "资料库升级受阻，请关闭其他打开本页面的标签页，升级将自动继续。";
      req.onblocked = () => showError(blocked);
      req.onsuccess = () => {
        if (els.loadError.textContent === blocked) hideError();
        req.result.onversionchange = () => req.result.close();
        resolve(req.result);
      };
      req.onerror = () => reject(req.error);
    });
  }

  function transact(stores, mode, action) {
    return new Promise((resolve, reject) => {
      const tx = db.transaction(stores, mode);
      tx.onabort = () => reject(tx.error);
      try {
        const request = action(...stores.map(name => tx.objectStore(name)));
        tx.oncomplete = () => resolve(request?.result);
      } catch (error) {
        // A synchronous clone/quota failure must also roll back the first write.
        tx.abort();
        reject(error);
      }
    });
  }
  const uid = () => crypto.randomUUID?.() || `${Date.now()}-${Math.random().toString(16).slice(2)}`;
  const esc = (v) =>
    String(v ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#039;");
  async function readFile(file, ext) {
    if (location.protocol !== "file:" && window.Worker) {
      let worker;
      try {
        worker = new Worker("import-worker.js");
        const result = await new Promise((resolve, reject) => {
          worker.onmessage = e => resolve(e.data);
          worker.onerror = e => { e.preventDefault(); reject(e); };
          worker.onmessageerror = reject;
          worker.postMessage({
            file, ext,
            scripts: [ext !== "csv" && window.XLSX && els.xlsxScript.src,
              window.pinyinPro && els.pinyinScript.src].filter(Boolean),
          });
        });
        if (result.error) throw new Error(result.error);
        return result;
      } catch {
        // A blocked worker or unavailable worker dependency can use the page's scripts.
      } finally {
        worker?.terminate();
      }
    }
    return AnswerSearch.readFile(file, ext);
  }
  let pendingImports = 0;
  function handleFiles(files) {
    const snapshot = Array.from(files);
    els.fileInput.value = "";
    const first = pendingImports++ === 0;
    enqueue(async () => {
      if (first) hideError();
      await importFiles(snapshot);
    }).finally(() => {
      pendingImports--;
      if (!pendingImports && els.loadError.classList.contains("hidden")) closeUpload();
    });
  }
  async function importFiles(files) {
    for (const file of files) {
      const ext = file.name.split(".").pop().toLowerCase();
      if (!["xlsx", "xls", "csv"].includes(ext)) {
        showError(`${file.name} 格式不支持`);
        continue;
      }
      try {
        const { records, sheetCount } = await readFile(file, ext);
        if (!records.length) throw new Error("未识别到有效内容");
        const existing = banks.find((b) => b.name === file.name);
        const bank = {
          id: existing?.id || uid(),
          name: file.name,
          count: records.length,
          updatedAt: Date.now(),
          sheetCount,
        };
        await transact([META, PAYLOADS], "readwrite", (meta, payloads) => {
          meta.put(bank);
          payloads.put(records, bank.id);
        });
        banks = banks
          .filter((b) => b.id !== bank.id)
          .concat(bank)
          .sort((a, b) => b.updatedAt - a.updatedAt);
        await selectBank(bank, records);
      } catch (err) {
        const message = err?.name === "QuotaExceededError" ? "本地存储空间不足，请释放空间后重试。" : err?.message;
        showError(`${file.name}：${message || "解析失败"}`);
      }
    }
  }

  function refreshIndexes(bank, rows) {
    let changed = false;
    rows.forEach((row, i) => {
      const { indexVersion, searchText, pinyinText, legacyPinyin } = row;
      indexRecord(row, i);
      changed ||= indexVersion !== row.indexVersion || searchText !== row.searchText ||
        pinyinText !== row.pinyinText || legacyPinyin !== row.legacyPinyin;
    });
    if (!changed) return;
    // Check the revision inside the write transaction, including changes from other tabs.
    setTimeout(() => {
      transact([META, PAYLOADS], "readwrite", (meta, payloads) => {
        const check = meta.get(bank.id);
        check.onsuccess = () => {
          if (check.result && check.result.updatedAt === bank.updatedAt) payloads.put(rows, bank.id);
        };
      }).catch(() => { /* A failed cache refresh leaves the original payload usable. */ });
    }, 0);
  }

  // Keep only the active payload. A later selection supersedes any pending read.
  async function selectBank(bank, imported) {
    const current = ++selection;
    cancelBatch();
    questions = undefined;
    activeBankId = bank?.id || "";
    els.results.replaceChildren();
    els.resultSummary.textContent = "";
    renderList();
    if (!bank) {
      els.workspace.classList.add("hidden");
      els.firstUse.classList.remove("hidden");
      return;
    }
    els.fileSummary.textContent = `${bank.name} · 共 ${bank.count} 条内容`;
    try {
      const rows = imported ?? await transact([PAYLOADS], "readonly", store => store.get(bank.id));
      if (current !== selection) return;
      if (!imported) refreshIndexes(bank, rows);
      questions = rows;
      els.firstUse.classList.add("hidden");
      els.workspace.classList.remove("hidden");
      search();
    } catch {
      if (current !== selection) return;
      activeBankId = "";
      renderList();
      showError("读取题库失败，请重新选择或导入。");
    }
  }
  function renderList() {
    els.bankCount.textContent = `${banks.length} 个`;
    els.bankList.innerHTML = banks
      .map(
        (b) =>
          `<div class="bank-item ${b.id === activeBankId ? "active" : ""}" data-id="${esc(b.id)}"><button class="bank-select" type="button"><strong>${esc(b.name)}</strong><span>${b.count} 条 · ${esc(b.sheetCount || 1)} 个工作表</span></button><button class="bank-delete" type="button" aria-label="删除题库" data-delete="${esc(b.id)}">×</button></div>`,
      )
      .join("");
  }

  let composing = false;
  let pendingBatch, generation = 0;
  function cancelBatch() {
    generation++;
    cancelAnimationFrame(pendingBatch);
  }
  function search() {
    if (!questions || composing) return;
    const { terms, matches } = query(els.searchInput.value, els.typeFilter.value);
    const matched = terms.length ? questions.filter(matches) : [];
    els.resetSearchBtn.classList.toggle("hidden", !terms.length);
    els.emptyState.classList.toggle("hidden", !!terms.length);
    els.noResult.classList.toggle("hidden", !terms.length || !!matched.length);
    els.resultSummary.textContent = terms.length ? `命中 ${matched.length} 条` : "请输入关键词";
    const highlight = highlighter(terms);
    cancelBatch();
    const current = generation;
    let i = 0, html = "";
    while (i < Math.min(20, matched.length)) {
      html += card(matched[i], i, highlight);
      i++;
    }
    els.results.innerHTML = html;
    if (i === matched.length) return;

    // Parse detached batches so yielding does not lay out the entire list each time.
    const fragment = document.createDocumentFragment();
    const template = document.createElement("template");
    async function buildRemainder() {
      while (i < matched.length) {
        if (generation !== current) return;
        const deadline = performance.now() + 8;
        const minimum = i + 128;
        const limit = Math.min(i + 512, matched.length);
        let batch = "";
        do {
          batch += card(matched[i], i, highlight);
          i++;
        } while (i < limit && (i < minimum || performance.now() < deadline));
        template.innerHTML = batch;
        fragment.append(template.content);
        if (i < matched.length) {
          if (globalThis.scheduler?.yield) await scheduler.yield();
          else await new Promise(resolve => setTimeout(resolve, 0));
        }
      }
      if (generation === current) els.results.append(fragment);
    }
    pendingBatch = requestAnimationFrame(() => {
      pendingBatch = requestAnimationFrame(buildRemainder);
    });
  }

  function highlighter(terms) {
    const words = terms.filter((t) => /[\u3400-\u9fffA-Za-z0-9]/.test(t)).sort((a, b) => b.length - a.length);
    if (!words.length) return esc;
    const pattern = new RegExp(
      "(" + words.map((t) => t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|") + ")",
      "gi",
    );
    return (value) =>
      String(value)
        .split(pattern)
        .map((part, i) => (i % 2 ? `<mark>${esc(part)}</mark>` : esc(part)))
        .join("");
  }
  function kindLabel(q) {
    return q.type === "choice" ? "选择题" : q.kind === "knowledge" ? "知识条目" : "问答题";
  }
  function card(q, i, highlight) {
    const opts = q.options
      .map((o, j) => ({ o, l: String.fromCharCode(65 + j) }))
      .filter((x) => x.o)
      .map((x) => `<div class="option"><span class="option-label">${x.l}.</span>${highlight(x.o)}</div>`)
      .join("");
    const extras = q.extras
      .map(
        (x) =>
          `<div class="extra-row"><strong>${highlight(x.label)}</strong><span>${highlight(x.value)}</span></div>`,
      )
      .join("");
    const meta = q.sheetName ? `<span class="sheet-badge">${esc(q.sheetName)}</span>` : "";
    const answer = q.answer
      ? `<div class="answer-block"><div class="answer-title">${q.kind === "knowledge" ? "内容" : "答案"}</div><div class="answer-content">${highlight(q.answer)}</div></div>`
      : "";
    return `<article class="question-card"><div class="question-main"><div class="question-head"><span class="number">${i + 1}</span><span class="badge">${kindLabel(q)}</span>${meta}<div class="question-text">${highlight(q.question)}</div></div>${opts ? `<div class="options">${opts}</div>` : ""}</div>${answer}${extras ? `<div class="extra-fields">${extras}</div>` : ""}${q.explanation ? `<div class="explanation"><strong>补充信息</strong>${highlight(q.explanation)}</div>` : ""}</article>`;
  }
  function openUpload() {
    els.uploadPanel.classList.remove("hidden");
    els.uploadPanel.scrollIntoView({ behavior: "smooth", block: "start" });
  }
  function closeUpload() {
    els.uploadPanel.classList.add("hidden");
    hideError();
  }
  function showError(msg) {
    els.uploadPanel.classList.remove("hidden");
    els.loadError.textContent = msg;
    els.loadError.classList.remove("hidden");
  }
  function hideError() {
    els.loadError.textContent = "";
    els.loadError.classList.add("hidden");
  }
  [els.addBankBtn, els.asideAddBtn, els.firstAddBtn].forEach((b) => b.addEventListener("click", openUpload));
  els.closeUploadBtn.addEventListener("click", closeUpload);
  els.dropZone.addEventListener("click", () => els.fileInput.click());
  els.dropZone.addEventListener("keydown", (e) => {
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      els.fileInput.click();
    }
  });
  els.fileInput.addEventListener("change", (e) => handleFiles(e.target.files));
  ["dragenter", "dragover"].forEach((n) =>
    els.dropZone.addEventListener(n, (e) => {
      e.preventDefault();
      els.dropZone.classList.add("dragover");
    }),
  );
  ["dragleave", "drop"].forEach((n) =>
    els.dropZone.addEventListener(n, (e) => {
      e.preventDefault();
      els.dropZone.classList.remove("dragover");
    }),
  );
  els.dropZone.addEventListener("drop", (e) => handleFiles(e.dataTransfer.files));

  els.searchInput.addEventListener("compositionstart", () => {
    composing = true;
  });
  els.searchInput.addEventListener("compositionend", () => {
    composing = false;
    search();
  });
  els.searchInput.addEventListener("input", (e) => {
    if (!e.isComposing) search();
  });
  els.bankList.addEventListener("click", (e) => {
    const del = e.target.closest("[data-delete]");
    if (del) {
      e.stopPropagation();
      const id = del.dataset.delete;
      if (!confirm("确认删除这个本地题库？")) return;
      if (activeBankId === id) cancelBatch();
      enqueue(async () => {
        try {
          await transact([META, PAYLOADS], "readwrite", (meta, payloads) => {
            meta.delete(id);
            payloads.delete(id);
          });
        } catch {
          if (activeBankId === id) search();
          showError("删除资料库失败，请重试。");
          return;
        }
        banks = banks.filter((b) => b.id !== id);
        if (activeBankId === id) {
          await selectBank(banks[0]);
        } else renderList();
      });
      return;
    }
    const item = e.target.closest(".bank-item");
    if (item && item.dataset.id !== activeBankId) {
      selectBank(banks.find(bank => bank.id === item.dataset.id));
    }
  });
  els.typeFilter.addEventListener("change", search);
  els.resetSearchBtn.addEventListener("click", () => {
    els.searchInput.value = "";
    search();
    els.searchInput.focus();
  });
  document.addEventListener("keydown", (e) => {
    if (
      !e.isComposing &&
      !composing &&
      e.key === "/" &&
      !e.ctrlKey &&
      !e.metaKey &&
      !e.altKey &&
      !/INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName)
    ) {
      e.preventDefault();
      els.searchInput.focus();
    }
  });
  const ready = (async () => {
    try {
      db = await openDb();
      banks = (await transact([META], "readonly", store => store.getAll()))
        .sort((a, b) => b.updatedAt - a.updatedAt);
      await selectBank(banks[0]);
      return true;
    } catch {
      showError(storageError);
      els.firstUse.classList.remove("hidden");
    }
  })();
  let mutations = ready;
  function enqueue(action) {
    mutations = mutations.then(async () => {
      if (await ready) await action();
      else showError(storageError);
    }).catch(() => showError("本地题库操作失败，请重试。"));
    return mutations;
  }
})();
