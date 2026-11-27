/* ============================================================
   MCT — Medical Coding Desk  (app.js — offline first pass)
   Runs entirely on this computer. No API keys, no uploads.
   ============================================================ */

"use strict";

// Set up module namespace
window.MCT = (function () {
  "use strict";

  /* ---------- public helpers ---------- */
  function $(q, ctx) { return (ctx || document).querySelector(q); }
  function $$(q, ctx) { return Array.from((ctx || document).querySelectorAll(q)); }

  function cls(el, c) { el.classList.toggle(c); }
  function hasCls(el, c) { return el.classList.contains(c); }
  function addCls(el, c) { el.classList.add(c); }
  function remCls(el, c) { el.classList.remove(c); }
  function setAria(el, n, v) { if (v === undefined) el.setAttribute(n, v); else el.removeAttribute(n); }
  function show(el) { el.hidden = false; }
  function hide(el) { el.hidden = true; }
  function txt(el, t) { if (t === undefined) return el.textContent; el.textContent = t; }
  function html(el, h) { if (h === undefined) return el.innerHTML; el.innerHTML = h; }
  function on(el, ev, fn) { el.addEventListener(ev, fn); }
  function off(el, ev, fn) { el.removeEventListener(ev, fn); }
  function toggle(el) { el.hidden ? show(el) : hide(el); }
  function setProp(el, k, v) { el.setAttribute(k, v); }
  function clsAdd(el, c) { el.classList.add(c); }
  function clsRem(el, c) { el.classList.remove(c); }

  /* text extraction from PDF (PDFTXT reader) */
  async function readPdfText(file) {
    // pdf.js worker is loaded as dependency; window.PDFJS is available
    if (!window.PDFJS) return null;
    const url = URL.createObjectURL(file);
    try {
      const loadingTask = window.PDFJS.getDocument({ url });
      const pdf = await loadingTask.promise;
      let txt = "";
      const numPages = pdf.numPages;
      for (let i = 1; i <= Math.min(numPages, 20); i++) {
        const page = await pdf.getPage(i);
        const textContent = await page.getTextContent();
        const spans = textContent.items.map(function (s) { return s.str; });
        txt += spans.join(" ") + " ";
      }
      URL.revokeObjectURL(url);
      return txt.trim() || null;
    } catch (e) {
      URL.revokeObjectURL(url);
      return null;
    }
  }

  /* OCR a page image with Tesseract */
  async function ocrImage(file) {
    if (!window.Tesseract) return null;
    return new Promise((resolve) => {
      const reader = new FileReader();
      reader.onload = async (e) => {
        const dataURL = e.target.result;
        try {
          const { data: text } = await window.Tesseract.recognize(
            dataURL,
            "eng",
            { logger: m => console.log("tesseract log:", m) }
          );
          resolve(text.trim() || null);
        } catch (e2) {
          resolve(null);
        }
      };
      reader.readAsDataURL(file);
    });
  }

  /* ICD-10 / CPT search from CODEPULSE */
  function searchCodes(query, type) {
    // type: "dx" for ICD, "px" for CPT
    const pool = window.CODEPULSE[type.toUpperCase()];
    if (!query || !query.trim()) return pool?.slice(0, 30) || [];

    const ql = query.trim().toLowerCase();
    return pool
      .map((e) => {
        let s = 0;
        // exact code match
        if (e.code.toLowerCase() === ql) s += 100;
        else if (e.code.toLowerCase().startsWith(ql)) s += 60;
        else if (e.code.toLowerCase().includes(ql)) s += 30;

        // desc match
        const desc = (e.desc || "").toLowerCase();
        if (desc === ql) s += 90;
        else if (desc.startsWith(ql)) s += 45;
        else if (desc.includes(ql)) s += 28;

        // keyword match
        for (const kw of (e.kw || [])) {
          if (kw === ql) s += 70;
          else if (kw.startsWith(ql)) s += 38;
          else if (kw.includes(ql)) s += 20;
        }

        // token coverage
        const tokens = ql.split(/\s+/).filter((t) => t.length > 2);
        if (tokens.length > 1) {
          const hay = desc + " " + (e.kw || []).join(" ");
          const hits = tokens.filter((t) => hay.includes(t)).length;
          s += hits * 9;
          if (hits === tokens.length) s += 18;
        }
        return { e, s };
      })
      .filter((x) => x.s > 0)
      .sort((a, b) => b.s - a.s)
      .slice(0, 40)
      .map((x) => x.e);
  }

  /* extract diagnoses from engine using ICD list */
  function extractDiagnoses(text) {
    // Use the browser-based CODEPULSE engine
    if (!window.CODEPULSE_ENGINE) return { list: [], generic: [] };
    return window.CODEPULSE_ENGINE.analyze(text);
  }

  /* load sample text */
  function loadSample(id) {
    const s = window.CODEPULSE.SAMPLES.find((x) => x.id === id);
    if (!s) return null;
    document.getElementById("reportBody").textContent = s.text;
    txt(document.getElementById("caseName"), s.title || "Untitled");
    txt(document.getElementById("caseSource"), "Sample: " + s.title);
    txt(document.getElementById("caseMeta"), "—");
    show(document.getElementById("summary"));
    show(document.getElementById("exportMenu"));
    hide(document.getElementById("addDx"));
    hide(document.getElementById("addPx"));
    show(document.getElementById("dxList"));
    show(document.getElementById("pxList"));
    refreshCounts();
    // update legend
    html(document.getElementById("legend"), `<span class="lg lg-dx"><i></i>Diagnosis</span><span class="lg lg-px"><i></i>Service</span>`);
    return s;
  }

  /* refresh count displays */
  function refreshCounts() {
    const dxList = window.MCT.state?.dx?.list || [];
    const pxList = window.MCT.state?.px || [];
    txt(document.getElementById("tabDxCount"), dxList.length);
    txt(document.getElementById("tabPxCount"), pxList.length);
    const reviewCount = dxList.filter((d) => !d.confidence || d.confidence < 0.7).length +
                        pxList.filter((p) => !p.confidence || p.confidence < 0.7).length;
    txt(document.getElementById("tabReviewCount"), reviewCount);
  }

  /* simple "confidence band" for a value */
  function bandColor(conf) {
    if (conf >= 0.85) return "high";
    if (conf >= 0.65) return "mid";
    return "low";
  }

  /* render a diagnosis code card */
  function renderDxCard(codeObj) {
    const conf = codeObj.confidence || 0;
    const sec = codeObj.section || "note";
    const isPrimary = codeObj.sequence === "Primary";
    const tagCls = conf >= 0.85 ? "primary" : "soft";

    const card = document.createElement("div");
    card.className = "code-card" + (conf < 0.6 ? " is-off" : "");
    card.setAttribute("data-code", codeObj.code);
    card.setAttribute("data-conf", conf);
    card.setAttribute("aria-label", `${codeObj.desc} — confidence ${Math.round(conf * 100)}%`);

    const tags = [];
    if (codeObj.family === "dm2") tags.push(`<span class="tag ${tagCls}">DM2</span>`);
    if (codeObj.historyOnly) tags.push(`<span class="tag ghost-btn" data-remove>del</span>`);
    if (codeObj.suppressed) tags.push(`<span class="tag warn">⚠</span>`);

    card.innerHTML = `
      <div class="cc-top">
        <div class="code-chip ${tagCls}">${codeObj.code}</div>
        <div class="conf">
          <span class="conf-${bandColor(conf)}"><i></i>${conf.toFixed(2)}</span>
        </div>
      </div>
      <div class="cc-desc">${codeObj.desc || "—"}</div>
      <div class="cc-evidence">${codeObj.evidence || "—"}</div>
      <div class="cc-meta">
        <div class="tag ${codeObj.chapter ? chapterTag(codeObj.chapter) : "soft"}">${codeObj.chapter || "—"}</div>
        ${tags.join("")}
      </div>
    `;
    return card;
  }

  function chapterTag(ch) {
    const map = {
      Infectious: "tag warn", Respiratory: "tag soft", Endocrine: "tag soft",
      Neoplasm: "tag warn", Musculoskeletal: "tag soft", Circulatory: "tag soft",
      Digestive: "tag soft", Genitourinary: "tag soft", Skin: "tag soft",
      "E/M": "tag ghost-btn", Radiology: "tag ghost-btn", Lab: "tag ghost-btn",
      Surgery: "tag soft", HCPCS: "tag ghost-btn", Factors: "tag soft"
    };
    return map[ch] || "tag soft";
  }

  /* render a procedure/service code card */
  function renderPxCard(codeObj) {
    const conf = codeObj.confidence || 0;
    const tagCls = conf >= 0.85 ? "primary" : "soft";

    const card = document.createElement("div");
    card.className = "code-card" + (conf < 0.6 ? " is-off" : "");
    card.setAttribute("data-code", codeObj.code);
    card.setAttribute("data-conf", conf);
    card.setAttribute("aria-label", `${codeObj.desc} — confidence ${Math.round(conf * 100)}%`);

    // modifiers
    let modsHtml = "";
    if (codeObj.modifiers && codeObj.modifiers.length) {
      modsHtml = `<div class="mods">${codeObj.modifiers.map((m) => `
        <span class="mod ${m.on ? "on" : ""}" data-toggle="${m.code}">
          ${m.code}${m.reason ? ` — ${m.reason}` : ""}
        </span>
      `).join("")}</div>`;
    }

    card.innerHTML = `
      <div class="cc-top">
        <div class="code-chip ${tagCls}">${codeObj.code}</div>
        <div class="conf">
          <span class="conf-${bandColor(conf)}"><i></i>${conf.toFixed(2)}</span>
        </div>
      </div>
      <div class="cc-desc">${codeObj.desc || "—"}</div>
      <div class="cc-evidence">${codeObj.evidence || "—"}</div>
      <div class="cc-meta">
        <div class="tag ${codeObj.section ? chapterTag(codeObj.section) : "soft"}">${codeObj.section || "—"}</div>
        ${modsHtml}
      </div>
    `;
    return card;
  }

  /* --- DOM mount helpers --- */
  function mountDxList(dxList) {
    const container = $("#dxList");
    if (!dxList || dxList.length === 0) {
      container.innerHTML = `<div class="empty-state"><svg viewBox="0 0 32 32"><rect x="6" y="6" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.6"/><path d="M11 15l3-3l3 3"/></svg><strong>No diagnoses found</strong><span>Add some keywords or try a sample report.</span></div>`;
      return;
    }
    container.innerHTML = "";
    dxList.slice(0, 25).forEach((d) => {
      const card = renderDxCard(d);
      container.appendChild(card);
    });
    if (dxList.length > 25) {
      const more = document.createElement("div");
      more.className = "cc-more"; more.textContent = `+${dxList.length - 25} more`;
      container.appendChild(more);
    }
  }

  function mountPxList(pxList) {
    const container = $("#pxList`);
    if (!pxList || pxList.length === 0) {
      container.innerHTML = `<div class="empty-state"><svg viewBox="0 0 32 32"><rect x="6" y="6" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.6"/><path d="M11 15l3-3l3 3"/></svg><strong>No services found</strong><span>Add the procedure or E/M code.</span></div>`;
      return;
    }
    container.innerHTML = "";
    pxList.slice(0, 25).forEach((p) => {
      const card = renderPxCard(p);
      container.appendChild(card);
    });
    if (pxList.length > 25) {
      const more = document.createElement("div");
      more.className = "cc-more"; more.textContent = `+${pxList.length - 25} more`;
      container.appendChild(more);
    }
  }

  /* --- engine integration --- */
  async function runEngine(text) {
    // show busy
    show(document.getElementById("busy"));
    txt(document.getElementById("busyTitle"), "Analyzing the report");
    txt(document.getElementById("busyNote"), "The engine is scanning the text for diagnoses and procedures.");

    const result = window.CODEPULSE_ENGINE.analyze(text);

    // hide busy
    hide(document.getElementById("busy"));

    // store state
    window.MCT.state = {
      text,
      dx: result.dx,
      px: result.px,
      em: result.em,
      modifiers: result.modifiers,
      edits: result.edits,
      flags: result.flags,
      necessity: result.necessity,
      scrub: result.scrub,
      risk: result.risk,
      totals: result.totals,
      generic: result.generic,
      analyzedAt: result.analyzedAt
    };

    // render diagnoses
    mountDxList(window.MCT.state.dx.list);

    // render procedures
    mountPxList(window.MCT.state.px);

    // render summary
    renderSummary();

    // render risk badge
    renderRiskBadge(window.MCT.state.risk);

    // enable export
    enableExportButtons();

    refreshCounts();
  }

  function renderSummary() {
    const s = window.MCT.state;
    if (!s) return;

    const dxList = s.dx.list || [];
    const pxList = s.px || [];

    // diagnoses summary
    const dxCountEl = $("#statDx");
    const pxCountEl = $("#statPx");
    const riskEl = $("#statRisk");
    const reviewCountEl = $("#tabReviewCount");

    if (dxCountEl) txt(dxCountEl, dxList.length);
    if (pxCountEl) txt(pxCountEl, pxList.length);

    // risk score interpretation
    const risk = s.risk;
    if (riskEl) {
      if (risk.score < 25) {
        txt(riskEl, "Low"); riskEl.className = "stat-risk low";
      } else if (risk.score < 55) {
        txt(riskEl, "Moderate"); riskEl.className = "stat-risk mid";
      } else {
        txt(riskEl, "High"); riskEl.className = "stat-risk high";
      }
    }

    // review count
    if (reviewCountEl) txt(reviewCountEl, dxList.filter(d => !d.confidence || d.confidence < 0.7).length + pxList.filter(p => !p.confidence || p.confidence < 0.7).length);

    // build worksheet
    if (s.scrub) {
      const rows = s.scrub;
      let pass = 0, warn = 0, fail = 0;
      rows.forEach((r) => {
        if (r.status === "pass") pass++;
        else if (r.status === "warn") warn++;
        else fail++;
      });
      // could display these somewhere, for now just store
    }
  }

  function renderRiskBadge(risk) {
    const el = $("#statRisk");
    if (!el) return;
    if (risk.score < 25) {
      txt(el, "Low"); el.className = "stat-risk low";
    } else if (risk.score < 55) {
      txt(el, "Moderate"); el.className = "stat-risk mid";
    } else {
      txt(el, "High"); el.className = "stat-risk high";
    }
  }

  function enableExportButtons() {
    const btn = $("#exportBtn");
    if (!btn) return;
    btn.disabled = false;
    on(btn, "click", () => show(document.getElementById("exportMenu")));
  }

  /* --- event delegation for code actions --- */
  function handleCodeActions() {
    // add diagnosis
    on(document, "click", '[data-add="dx"]', function () {
      show(document.getElementById("addDx"));
    });

    // add procedure
    on(document, "click", '[data-add="px"]', function () {
      show(document.getElementById("addPx"));
    });

    // remove a code tag
    on(document, "click", ".tag.ghost-btn[data-remove]", function () {
      const card = this.closest(".code-card");
      if (card) card.remove();
      refreshCounts();
    });

    // toggle modifier
    on(document, "click", ".mod", function () {
      const mod = this;
      clsToggle(mod, "on");
      refreshCounts();
    });
  }

  function clsToggle(el, c) { if (el.classList) el.classList.toggle(c); }

  /* --- file drop / paste --- */
  async function handleFileDrop(file) {
    let text = null;

    if (file.type === "application/pdf" || file.type === "text/plain") {
      if (file.type === "application/pdf") {
        text = await readPdfText(file);
      } else {
        text = file.text();
      }
    } else {
      // image: PNG, JPG, etc.
      text = await ocrImage(file);
    }

    if (!text) {
      toast("Could not read this file. Make sure it’s a PDF with selectable text, a clear photo, or a TXT file.");
      return;
    }

    // populate the report
    document.getElementById("reportBody").textContent = text;
    txt(document.getElementById("caseName"), "Uploaded report");
    txt(document.getElementById("caseSource"), "Upload");
    txt(document.getElementById("caseMeta"), `— ${file.name}`);
    show(document.getElementById("summary"));
    show(document.getElementById("exportMenu"));
    hide(document.getElementById("addDx"));
    hide(document.getElementById("addPx"));
    show(document.getElementById("dxList"));
    show(document.getElementById("pxList"));
    show(document.getElementById("findBtn"));

    // run the engine
    runEngine(text);
  }

  function toast(msg) {
    const el = $("#toast");
    if (!el) return;
    txt(el, msg);
    show(el);
    setTimeout(() => hide(el), 5000);
  }

  /* --- init --- */
  function init() {
    // bind sample buttons
    on(document, "click", "#pickBtn", function () { show(document.getElementById("emptyView")); hide(document.getElementById("workView")); });
    on(document, "click", "#pasteBtn", function () { toast("Paste text into the report area, then hit Run AI Coder."); });
    on(document, "click", "#sampleBtn", function () { loadSample("s1"); show(document.getElementById("workView")); hide(document.getElementById("emptyView")); });
    on(document, "click", "#newBtn", function () { resetCase(); });

    // file input
    const fileInput = $("#fileInput");
    on(fileInput, "change", function (e) {
      const files = e.target.files;
      if (files && files[0]) handleFileDrop(files[0]);
    });
    on(document, "click", "#browseBtn", function () { fileInput.click(); });

    // engine actions
    on(document, "click", "#rescanBtn", function () {
      const text = document.getElementById("reportBody").textContent;
      if (text) runEngine(text);
    });

    on(document, "click", "#clearBtn", function () {
      resetCase();
    });

    on(document, "click", "#exportBtn", function () { show(document.getElementById("exportMenu")); });

    on(document, "click", "#copySummaryBtn", function () {
      const text = $("#summaryText").textContent;
      if (navigator.clipboard) {
        navigator.clipboard.writeText(text).then(() => toast("Copied to clipboard!"));
      } else {
        // fallback
        const ta = document.createElement("textarea");
        ta.value = text;
        document.body.appendChild(ta);
        ta.select();
        document.execCommand("Copy");
        document.body.removeChild(ta);
        toast("Copied!");
      }
    });

    on(document, "click", "#csvBtn", function () {
      generateAndDownloadCSV();
    });

    on(document, "click", "#printBtn", function () {
      window.print();
    });

    // lookup modal
    on(document, "click", "#lookupBtn", function () { show(document.getElementById("lookupModal")); });
    on(document, "click", "#guideBtn", function () { show(document.getElementById("guideModal")); });

    // lookup search
    on(document, "input", "#lookupInput", function (e) {
      const q = e.target.value.trim();
      const results = searchCodes(q, "dx"); // show ICD for now
      renderLookupResults(results, q);
    });

    // close modals
    on(document, "click", '[data-close="guideModal"], [data-close="lookupModal"]', function () {
      hide(document.getElementById(this.getAttribute("data-close")));
    });

    // tab switching
    on(document, "click", ".tab", function () {
      $$(".tab.is-active").forEach((t) => remCls(t, "is-active"));
      addCls(this, "is-active");
      $$(".panel").forEach((p) => hide(p));
      const tabName = this.getAttribute("data-tab");
      show(document.getElementById("panel-" + tabName));
      refreshCounts();
    });

    // add diagnosis from search
    on(document, "click", ".add-results button", function () {
      const code = this.getAttribute("data-code");
      if (!code) return;
      const hit = window.CODEPULSE.ICD.find((i) => i.code === code);
      if (hit) {
        const existing = window.MCT.state.dx.list.find((d) => d.code === code);
        if (existing) {
          // increment occurrences
          existing.occurrences = (existing.occurrences || 0) + 1;
        } else {
          window.MCT.state.dx.list.push({
            code: hit.code,
            desc: hit.desc,
            chapter: hit.chapter,
            family: hit.family,
            spec: hit.spec,
            confidence: 0.55,
            evidence: hit.desc,
            section: "note",
            historyOnly: false,
            occurrences: 1,
            spans: [],
            source: "added"
          });
        }
        mountDxList(window.MCT.state.dx.list);
        refreshCounts();
        hide(document.getElementById("addDx"));
      }
    });

    // add procedure from search
    on(document, "click", ".add-results.px button", function () {
      const code = this.getAttribute("data-code");
      if (!code) return;
      const hit = window.CODEPULSE.CPT.find((c) => c.code === code);
      if (hit) {
        const existing = window.MCT.state.px.find((p) => p.code === code);
        if (existing) {
          existing.occurrences = (existing.occurrences || 0) + 1;
        } else {
          window.MCT.state.px.push({
            code: hit.code,
            desc: hit.desc,
            section: hit.section,
            type: hit.type,
            charge: hit.charge,
            global: hit.global,
            confidence: 0.55,
            evidence: hit.desc,
            occurrences: 1,
            units: 1,
            modifiers: [],
            spans: [],
            source: "added"
          });
        }
        mountPxList(window.MCT.state.px);
        refreshCounts();
        hide(document.getElementById("addPx"));
      }
    });

    // keyboard shortcuts
    on(document, "keydown", function (e) {
      if (e.key === "Escape") {
        hide(document.getElementById("lookupModal"));
        hide(document.getElementById("guideModal"));
        hide(document.getElementById("exportMenu"));
      }
    });

    // initial state
    show(document.getElementById("emptyView"));
    hide(document.getElementById("workView"));
    hide(document.getElementById("busy"));
    hide(document.getElementById("exportMenu"));
    hide(document.getElementById("lookupModal"));
    hide(document.getElementById("guideModal"));
    hide(document.getElementById("toast"));
    hide(document.getElementById("addDx"));
    hide(document.getElementById("addPx"));
  }

  function resetCase() {
    window.MCT.state = null;
    hide(document.getElementById("workView"));
    show(document.getElementById("emptyView"));
    hide(document.getElementById("addDx"));
    hide(document.getElementById("addPx"));
    hide(document.getElementById("exportMenu"));
    hide(document.getElementById("lookupModal"));
    hide(document.getElementById("guideModal"));
    hide(document.getElementById("toast"));
    $$(".tab").forEach((t) => remCls(t, "is-active"));
    $$(".panel").forEach((p) => hide(p));
    $$(".code-card").forEach((c) => c.remove());
    txt(document.getElementById("tabDxCount"), "0");
    txt(document.getElementById("tabPxCount"), "0");
    txt(document.getElementById("tabReviewCount"), "0");
    remCls($("#statRisk"), "low mid high");
  }

  function generateAndDownloadCSV() {
    const s = window.MCT.state;
    if (!s) { toast("No coding results to export."); return; }

    const dxList = s.dx.list || [];
    const pxList = s.px || [];

    let csv = "Code Type,Code,Description,Chapter,Confidence,Evidence\n";

    dxList.forEach((d) => {
      csv += `Diagnosis,"${d.code}","${d.desc || ""}","${d.chapter || ""}",${(d.confidence || 0).toFixed(2)},"${(d.evidence || "").replace(/"/g, '\\"')}"\n`;
    });

    pxList.forEach((p) => {
      const mods = (p.modifiers || []).map((m) => m.code).join("|");
      csv += `CPT,"${p.code}","${p.desc || ""}","${p.section || ""}",${(p.confidence || 0).toFixed(2)},"${(p.evidence || "").replace(/"/g, '\\"')}";${mods}\n`;
    });

    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url; a.download = "mct-coding worksheet.csv"; a.click();
    URL.revokeObjectURL(url);
    toast("CSV downloaded!");
  }

  // expose
  return {
    init,
    runEngine,
    searchCodes,
    extractDiagnoses,
    loadSample,
    refreshCounts,
    renderDxCard,
    renderPxCard,
    renderSummary,
    renderRiskBadge,
    enableExportButtons,
    generateAndDownloadCSV,
    toast
  };
})();

// Initialize when DOM is ready
if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", () => window.MCT.init());
} else {
  window.MCT.init();
}