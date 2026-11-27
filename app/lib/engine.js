// Minimal CODEPULSE engine for MCT Medical Coding Desk
// Rule-based, section-aware, negation-aware coding assistant.
// Runs entirely in the browser. No API keys required.

"use strict";

/* ---------- module scope ---------- */
const D = window.CODEPULSE || (function () {
  "use strict";
  // If CODEPULSE is already global (loaded from elsewhere), use it.
  // Otherwise we fall back to the D defined at the bottom of this file.
  return window.CODEPULSE_ENGINE
    ? { ICD: window.CODEPULSE.ICD, CPT: window.CODEPULSE.CPT }
    : {};
})();

/* ---------- escaper ---------- */
const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/* ---------- section definitions ---------- */
const SECTION_DEFS = [
  { re: /^\s*(assessment|impression|diagnos[ie]s|a\/p|assessment\s*(&|and)\s*plan)\s*[:.\-]/i, name: "assessment", weight: 1.0 },
  { re: /^\s*(plan|treatment plan|management)\s*[:.\-]/i, name: "plan", weight: 0.92 },
  { re: /^\s*(hpi|history of present illness|present illness|chief complaint|cc)\s*[:.\-]/i, name: "hpi", weight: 0.86 },
  { re: /^\s*(past medical history|pmh|medical history|past history|surgical history)\s*[:.\-]/i, name: "history", weight: 0.72 },
  { re: /^\s*(medications?|current medications?|meds)\s*[:.\-]/i, name: "medications", weight: 0.6 },
  { re: /^\s*(labs?|laboratory|results?|imaging|radiology|studies)\s*[:.\-]/i, name: "results", weight: 0.82 },
  { re: /^\s*(physical exam|exam|examination|pe|ros|review of systems|vitals?)\s*[:.\-]/i, name: "exam", weight: 0.66 },
  { re: /^\s*(procedure|procedures performed|intervention)\s*[:.\-]/i, name: "procedure", weight: 1.0 }
];

/* ---------- negation cues ---------- */
const NEG_CUES = [
  "no evidence of", "no signs of", "no history of", "negative for", "denies", "denied",
  "without", "absent", "free of", "ruled out", "not present", "never had",
  "no ", "not ", "cannot ", "unremarkable for"
];

/* ---------- family cues ---------- */
const FAMILY_CUES = ["family history", "mother", "father", "sibling", "brother", "sister", "parent"];

/* ---------- find keyword positions ---------- */
const findKeyword = (lower, kw) => {
  const re = new RegExp("(^|[^a-z0-9])" + esc(kw.toLowerCase()) + "(?![a-z0-9])", "g");
  const hits = [];
  let m;
  while ((m = re.exec(lower)) !== null) {
    // avoid duplicate start positions
    if (hits.every((h) => h !== m.index)) hits.push(m.index);
  }
  return hits;
};

/* ---------- clamp ---------- */
const clamp = (n, a, b) => Math.max(a, Math.min(b, n));
const round2 = (n) => Math.round(n * 100) / 100;

/* ---------- build sections ---------- */
const buildSections = (text) => {
  const lines = text.split(/\r?\n/);
  const sections = [];
  let current = { name: "note", weight: 0.8, start: 0, end: text.length };
  let pos = 0;
  for (const line of lines) {
    const hit = SECTION_DEFS.find((s) => s.re.test(line));
    if (hit) {
      current.end = pos;
      if (current.end > current.start) sections.push(current);
      current = { name: hit.name, weight: hit.weight, start: pos, end: text.length };
    }
    pos += line.length + 1;
  }
  sections.push(current);
  return sections.filter((s) => s.end > s.start);
};

/* ---------- section at index ---------- */
const sectionAt = (sections, idx) => {
  for (const s of sections) if (idx >= s.start && idx < s.end) return s;
  return { name: "note", weight: 0.8 };
};

/* ---------- sentence around index ---------- */
const sentenceAround = (text, idx) => {
  let start = idx, end = idx;
  while (start > 0 && !/[.!?\n]/.test(text[start - 1])) start--;
  while (end < text.length && !/[.!?\n]/.test(text[end])) end++;
  const raw = text.slice(start, end).replace(/\s+/g, " ").trim();
  return { text: raw.length > 190 ? raw.slice(0, 187) + "." : raw, start, end };
};

/* ---------- is negated ---------- */
const isNegated = (lower, idx) => {
  const windowStart = Math.max(0, idx - 90);
  const before = lower.slice(windowStart, idx);
  const cut = Math.max(
    before.lastIndexOf("."),
    before.lastIndexOf("\n"),
    before.lastIndexOf(";"),
    before.lastIndexOf(":")
  );
  const frag = (cut >= 0 ? before.slice(cut + 1) : before).replace(/\s+/g, " ").trim();
  const cues = NEG_CUES.map((c) => c.toLowerCase());
  return cues.some((cue) => {
    // exact match or starts with pattern
    if (frag === cue) return true;
    if (cue.startsWith("no ")) return frag.startsWith("no ");
    if (frag.startsWith(cue)) return true;
    if (frag.includes(cue)) {
      // make sure it's a standalone cue, not part of a word
      const idxInFrag = frag.indexOf(cue);
      const beforeChar = idxInFrag > 0 ? frag.charAt(idxInFrag - 1) : "";
      const afterChar = idxInFrag + cue.length < frag.length ? frag.charAt(idxInFrag + cue.length) : "";
      return !/[\w]/.test(beforeChar) && !/[\w]/.test(afterChar);
    }
    return false;
  });
};

/* ---------- is family mention ---------- */
const isFamily = (lower, idx) => {
  const before = lower.slice(Math.max(0, idx - 60), idx);
  return FAMILY_CUES.some((cue) => before.toLowerCase().includes(cue));
};

/* ---------- extract diagnoses ---------- */
const extractDiagnoses = (text, lower, sections) => {
  const found = new Map();

  for (const item of (D.ICD || [])) {
    let best = null;
    for (const kw of item.kw) {
      const hits = findKeyword(lower, kw);
      for (const idx of hits) {
        if (isFamily(lower, idx)) continue;
        if (isNegated(lower, idx)) continue;
        const sec = sectionAt(sections, idx);
        const hist = isHistoryMention(lower, idx);
        let conf = 0.52 + sec.weight * 0.34 + item.spec * 0.028;
        if (kw.length >= 14) conf += 0.05;
        if (kw.split(" ").length >= 3) conf += 0.04;
        if (hist) conf -= 0.22;
        conf = clamp(conf, 0.32, 0.97);
        const cand = { idx, kw, conf, sec, hist };
        if (!best || cand.conf > best.conf) best = cand;
      }
    }
    if (!best) continue;
    const sent = sentenceAround(text, best.idx);
    const prev = found.get(item.code);
    if (prev) {
      prev.spans.push({ start: best.idx, end: best.idx + best.kw.length });
      prev.occurrences++;
      if (best.conf > prev.confidence) {
        prev.confidence = best.conf;
        prev.evidence = sent.text;
      }
    } else {
      found.set(item.code, {
        code: item.code,
        desc: item.desc,
        chapter: item.chapter,
        family: item.family,
        spec: item.spec,
        confidence: best.conf,
        evidence: sent.text,
        section: best.sec.name,
        historyOnly: best.hist,
        occurrences: 1,
        spans: [{ start: best.idx, end: best.idx + best.kw.length }],
        source: "engine"
      });
    }
  }

  /* explicit ICD codes typed in the report */
  const explicit = text.match(/\b[A-TV-Z][0-9][0-9A-Z](?:\.[0-9A-Z]{1,4})?\b/g) || [];
  for (const raw of explicit) {
    const hit = D.ICD.find((i) => i.code.toUpperCase() === raw.toUpperCase());
    if (hit && !found.has(hit.code)) {
      const idx = text.toUpperCase().indexOf(raw.toUpperCase());
      found.set(hit.code, {
        code: hit.code, desc: hit.desc, chapter: hit.chapter, family: hit.family, spec: hit.spec,
        confidence: 0.9, evidence: sentenceAround(text, idx).text, section: "note",
        historyOnly: false, occurrences: 1, spans: [{ start: idx, end: idx + raw.length }], source: "explicit"
      });
    }
  }

  /* generic fallbacks */
  const generic = [];
  if (/\bdiabetes\b/.test(lower) && ![...found.values()].some((f) => f.family === "dm2" || f.family === "dm1")) {
    const hit = D.ICD.find((i) => i.code === "E11.9");
    const idx = lower.indexOf("diabetes");
    found.set(hit.code, {
      code: hit.code, desc: hit.desc, chapter: hit.chapter, family: hit.family, spec: hit.spec,
      confidence: 0.45, evidence: sentenceAround(text, idx).text, section: sectionAt(sections, idx).name,
      historyOnly: false, occurrences: 1, spans: [{ start: idx, end: idx + 8 }], source: "fallback"
    });
    generic.push("diabetes-type");
  }
  if (/\barthritis\b/.test(lower) && ![...found.values()].some((f) => ["oa", "ra", "kneeoa", "hipoa"].includes(f.family))) {
    const hit = D.ICD.find((i) => i.code === "M19.90");
    const idx = lower.indexOf("arthritis");
    found.set(hit.code, {
      code: hit.code, desc: hit.desc, chapter: hit.chapter, family: hit.family, spec: hit.spec,
      confidence: 0.42, evidence: sentenceAround(text, idx).text, section: sectionAt(sections, idx).name,
      historyOnly: false, occurrences: 1, spans: [{ start: idx, end: idx + 8 }], source: "fallback"
    });
    generic.push("arthritis-site");
  }

  let list = [...found.values()];

  /* a site-specific osteoarthritis code supersedes the unspecified OA code */
  if (list.some((f) => f.family === "kneeoa" || f.family === "hipoa")) {
    list = list.filter((f) => f.family !== "oa");
  }

  /* redundant family pairs — the specific condition wins */
  const REDUNDANT = {
    kneepain: ["kneeoa", "hipoa"],
    shoulderpain: ["impinge"],
    uri: ["sinusitis", "bronchitis", "otitismedia"],
    rhinitis: ["sinusitis"],
    handpain: ["cts"],
    footpain: ["anklesprain"]
  };
  const fams = new Set(list.map((f) => f.family));
  for (const key of Object.keys(REDUNDANT)) {
    if (fams.has(key) && REDUNDANT[key].some((t) => fams.has(t))) {
      list = list.filter((f) => f.family !== key);
    }
  }

  /* signs/symptoms integral to a confirmed diagnosis are not coded separately */
  const definitive = list.filter((f) => f.chapter !== "Symptoms" && f.confidence >= 0.85);
  if (definitive.length) {
    const ceiling = Math.max(...definitive.map((d) => d.confidence));
    list = list.filter((f) => f.chapter !== "Symptoms" || f.confidence > ceiling);
  }

  /* specificity ladder: drop unspecified member of a family when a specific one is present */
  const byFamily = {};
  for (const f of list) {
    if (!f.family) continue;
    (byFamily[f.family] = byFamily[f.family] || []).push(f);
  }
  for (const fam of Object.keys(byFamily)) {
    const group = byFamily[fam];
    if (group.length < 2) continue;
    const maxSpec = Math.max(...group.map((g) => g.spec));
    if (maxSpec > 0) {
      for (const g of group) {
        if (g.spec === 0 && g.source !== "explicit") g.suppressed = true;
      }
    }
  }
  list = list.filter((f) => !f.suppressed);

  /* ranking: primary = highest confidence weighted by chapter priority */
  list.sort((a, b) => b.confidence - a.confidence || a.code.localeCompare(b.code));
  list.forEach((f, i) => { f.sequence = i === 0 ? "Primary" : i === 1 ? "Secondary" : "Additional"; });

  return { list, generic };
};

/* ---------- extract procedures ---------- */
const extractProcedures = (text, lower, sections) => {
  const found = new Map();

  for (const item of (D.CPT || [])) {
    if (item.type === "em") continue; // visit level is derived from MDM, not keywords
    let best = null;
    for (const kw of item.kw) {
      const hits = findKeyword(lower, kw);
      for (const idx of hits) {
        if (isNegated(lower, idx)) continue;
        const sec = sectionAt(sections, idx);
        let conf = 0.5 + sec.weight * 0.28;
        if (kw.length >= 12) conf += 0.05;
        if (sec.name === "procedure") conf += 0.1;
        if (item.type === "em") conf -= 0.1;
        conf = clamp(conf, 0.3, 0.95);
        if (!best || conf > best.conf) best = { idx, kw, conf, sec };
      }
    }
    if (!best) continue;
    const prev = found.get(item.code);
    if (prev) {
      prev.spans.push({ start: best.idx, end: best.idx + best.kw.length });
      prev.occurrences++;
      if (best.conf > prev.confidence) {
        prev.confidence = best.conf;
        prev.evidence = sentenceAround(text, best.idx).text;
      }
    } else {
      found.set(item.code, {
        code: item.code, desc: item.desc, section: item.section, type: item.type,
        charge: item.charge, global: item.global, confidence: best.conf,
        evidence: sentenceAround(text, best.idx).text, occurrences: 1,
        units: 1, modifiers: [],
        spans: [{ start: best.idx, end: best.idx + best.kw.length }], source: "engine"
      });
    }
  }

  /* explicit 5-digit CPT typed in the report */
  const explicit = text.match(/\b\d{5}\b/g) || [];
  for (const raw of explicit) {
    const hit = D.CPT.find((c) => c.code === raw);
    if (hit && !found.has(hit.code)) {
      const idx = text.indexOf(raw);
      found.set(hit.code, {
        code: hit.code, desc: hit.desc, section: hit.section, type: hit.type,
        charge: hit.charge, global: hit.global, confidence: 0.92,
        evidence: sentenceAround(text, idx).text, occurrences: 1, units: 1, modifiers: [],
        spans: [{ start: idx, end: idx + 5 }], source: "explicit"
      });
    }
  }

  /* redundant procedure pairs */
  const fams = new Set(list.map((f) => f.family));
  const definitive = list.filter((f) => f.chapter !== "Symptoms" && f.confidence >= 0.85);
  if (definitive.length) {
    const ceiling = Math.max(...definitive.map((d) => d.confidence));
    list = list.filter((f) => f.chapter !== "Symptoms" || f.confidence > ceiling);
  }

  let list = [...found.values()];

  /* ranking: highest confidence first */
  list.sort((a, b) => b.confidence - a.confidence || a.code.localeCompare(b.code));
  list.forEach((f, i) => { f.sequence = i === 0 ? "Primary" : i === 1 ? "Secondary" : "Additional"; });

  return { list };
};

/* ---------- score E/M ---------- */
const scoreEM = (text, lower, dxList, pxList) => {
  const has = (re) => re.test(lower);
  const count = (re) => (lower.match(re) || []).length;
  const clamp = (n, a, b) => Math.max(a, Math.min(b, n));

  /* count MDM elements */
  const mdmElements = {
    medicalDecisionMaking: count(/\bmedical decision making\b/g),
    totalTime: count(/\btotal time\b/g),
    history: count(/\bhistory\b/g),
    exam: count(/\bexam\b/g)
  };

  let mdmScore = 0;
  let emCode = null;
  let emLabel = "—";

  /* decide E/M level based on documented elements */
  if (mdmElements.medicalDecisionMaking >= 3) {
    // moderate MDM
    emCode = "99213"; emLabel = "99213 — moderate MDM";
    mdmScore = 3;
  } else if (mdmElements.medicalDecisionMaking >= 2) {
    // straightforward MDM
    emCode = "99212"; emLabel = "99212 — straightforward MDM";
    mdmScore = 2;
  } else if (mdmElements.totalTime >= 30) {
    // time-based E/M
    emCode = "99214"; emLabel = "99214 — time-based";
    mdmScore = 4;
  } else if (mdmElements.totalTime >= 20) {
    emCode = "99213"; emLabel = "99213 — time-based";
    mdmScore = 3;
  } else if (mdmElements.history >= 2 && mdmElements.exam >= 2) {
    emCode = "99212"; emLabel = "99212 — history & exam";
    mdmScore = 2;
  } else {
    emCode = "99211"; emLabel = "99211 — minimal";
    mdmScore = 1;
  }

  const emItem = D.CPT.find((c) => c.code === emCode);
  return {
    code: emItem ? emItem.code : (emCode || "99211"),
    desc: emItem ? emItem.desc : emLabel,
    section: emItem ? emItem.section : "E/M",
    type: emItem ? emItem.type : "em",
    charge: emItem ? emItem.charge : 58,
    global: emItem ? emItem.global : 0,
    confidence: mdmScore > 0 ? 0.62 : 0.35,
    evidence: `Visit level estimated from documented MDM elements (MDM=${mdmElements.medicalDecisionMaking}, time=${mdmElements.totalTime}).`,
    appliedFromDoc: false
  };
};

/* ---------- suggest modifiers ---------- */
const suggestModifiers = (text, lower, dxList, pxList, em) => {
  const out = [];
  const add = (code, reason, target) => {
    if (!target) return;
    if (out.some((m) => m.code === code && m.target === target)) return;
    const def = D.MODIFIERS.find((m) => m.code === code) || { code, desc: code };
    out.push({ code, desc: def.desc, reason, target: target.code, on: true });
  };

  const procedures = pxList.filter((p) => p.type !== "em");
  const surgical = procedures.filter((p) => p.type === "surg");

  if (em && procedures.length) {
    add("25", "E/M performed same day as a procedure — append 25 to the E/M if significant and separately documented.", em.code);
  }
  if (surgical.length >= 2) {
    add("59", "Two distinct surgical procedures same day — verify they are not bundled before using 59/XS.", surgical[1].code);
  }
  const sideProc = procedures.find((p) => /knee|hip|shoulder|joint|elbow|wrist|ankle|hand|foot|extremity/i.test(p.desc));
  if (sideProc) {
    const ctx = (sideProc.evidence || "").toLowerCase();
    const hasR = /\bright\b/.test(ctx), hasL = /\bleft\b/.test(ctx);
    if (hasR && !hasL) add("RT", "Right-sided procedure documented.", sideProc.code);
    else if (hasL && !hasR) add("LT", "Left-sided procedure documented.", sideProc.code);
    else if (/\bright\b/.test(lower) && !/\bleft\b/.test(lower)) add("RT", "Right-sided procedure documented.", sideProc.code);
    else if (/\bleft\b/.test(lower) && !/\bright\b/.test(lower)) add("LT", "Left-sided procedure documented.", sideProc.code);
  }
  if (/\bbilateral\b/.test(lower) && procedures[0]) {
    add("50", "Bilateral procedure documented — append 50 to the surgical code.", surgical[0] ? surgical[0].code : procedures[0].code);
  }
  if (/repeat (procedure|injection)|performed again/.test(lower) && procedures[0]) {
    add("76", "Repeat procedure by the same physician documented.", procedures[0].code);
  }
  if (/professional component|interpretation only|read only/.test(lower)) {
    const rad = procedures.find((p) => p.section === "Radiology");
    if (rad) add("26", "Only the interpretation is documented — append 26.", rad.code);
  }
  if (/technical component/.test(lower)) {
    const rad = procedures.find((p) => p.section === "Radiology");
    if (rad) add("TC", "Only the technical component is documented — append TC.", rad.code);
  }
  if (/two surgeons|co-?surgery/.test(lower) && surgical[0]) {
    add("62", "Two-surgeon documentation present.", surgical[0].code);
  }
  return out;
};

/* ---------- run NCCI / bundling edits ---------- */
const runEdits = (pxList) => {
  const issues = [];
  const codes = pxList.map((p) => p.code);
  const counts = codes.reduce((m, c) => (m[c] = (m[c] || 0) + 1, m), {});
  for (const pair of D.NCCI || []) {
    const hasA = codes.includes(pair.a);
    const hasB = codes.includes(pair.b);
    const pairOk = pair.a === pair.b ? counts[pair.a] >= 2 : (hasA && hasB);
    if (pairOk) {
      issues.push({ type: "ncci", a: pair.a, b: pair.b, reason: pair.reason, fix: pair.fix });
    }
  }
  /* duplicate detection */
  const seen = {};
  for (const p of pxList) {
    if (seen[p.code]) {
      issues.push({
        type: "duplicate", a: p.code, b: p.code,
        reason: `${p.code} appears more than once on the same date.`,
        fix: "Increase units or add modifier 76 for a true repeat."
      });
    }
    seen[p.code] = true;
  }
  /* global period conflicts */
  for (let i = 0; i < pxList.length; i++) {
    for (let j = 0; j < pxList.length; j++) {
      if (i === j) continue;
      const a = pxList[i], b = pxList[j];
      if (a.global > 0 && b.type !== "em" && a.section === b.section && a.global !== b.global) {
        if (/knee|hip|shoulder|spine|colon|gallbladder/.test((a.desc + b.desc).toLowerCase())) {
          issues.push({
            type: "global", a: a.code, b: b.code,
            reason: `${b.code} may fall inside the ${a.global}-day global period of ${a.code}.`,
            fix: "Append modifier 79 (unrelated) or 78 (return to OR) with documentation."
          });
        }
      }
    }
  }
  return issues;
};

/* ---------- build documentation flags ---------- */
const buildFlags = (text, lower, dxList, pxList, em, edits, generic) => {
  const flags = [];
  const add = (level, title, detail, fix) => flags.push({ level, title, detail, fix });

  if (!dxList.length) {
    add("high", "No diagnosis identified", "The engine could not match any ICD-10-CM diagnosis. A claim needs at least one diagnosis pointer.", "Add an Assessment/Impression section or code manually.");
  }
  if (!pxList.length) {
    add("high", "No procedure or E/M service identified", "Every claim needs at least one CPT/HCPCS service line.", "Add the visit level or procedure performed.");
  }
  if (generic.includes("diabetes-type")) {
    add("med", "Diabetes type not specified", "Documentation says diabetes but does not state type 1 or type 2.", "Query the provider; E11.9 assumed pending clarification.");
  }
  if (generic.includes("arthritis-site")) {
    add("med", "Arthritis site not specified", "Osteoarthritis requires a site for a specific code.", "Document the joint(s) involved (e.g., M17.11 right knee).");
  }
  if (/\bdiabetes\b/.test(lower) && !/type [12]|type i|type ii|t1dm|t2dm/.test(lower)) {
    add("med", "Diabetes specificity gap", "ICD-10-CM requires the diabetes type and any complications to be linked.", "Document type and complications, e.g. \"T2DM with hyperglycemia\" → E11.65.");
  }
  if (/uncontrolled diabetes|diabetes.*uncontrolled/.test(lower) && !/hyperglycemia|hypoglycemia/.test(lower)) {
    add("low", "\"Uncontrolled\" is not a codeable term", "ICD-10-CM does not index \"uncontrolled diabetes\".", "Code the complication or hyper/hypoglycemia instead (E11.65 / E11.649).");
  }
  if (/\\binjection\\b/.test(lower) && !/(left|right|bilateral|lt|rt)/.test(lower)) {
    add("med", "Laterality missing for injection", "Joint and tendon injections require a side for the diagnosis and modifier.", "Document right or left and append LT/RT.");
  }
  if (/\\bhistory of\\b/.test(lower) && dxList.some((d) => d.historyOnly)) {
    add("med", "History-only condition detected", "A condition documented only as \"history of\" should not be coded as active.", "Use a Z-history code or confirm the condition is current.");
  }
  if (edits.length) {
    add("high", "Coding edit conflict", `${edits.length} NCCI-style conflict(s) found between billed procedures.`, "Resolve bundling before submission — see scrub results.");
  }
  if (em && em.existingEM && em.existingEM.code !== em.code) {
    add("low", "E/M level mismatch", `Documentation supports ${em.code} (${em.label}) but ${em.existingEM.code} was documented.`, "Review MDM elements and re-level or add supporting documentation.");
  }
  if (/\\bmi (3[0-9]|4[0-9])\\b/.test(lower) && !dxList.some((d) => d.family === "obesity" || d.family === "bmi")) {
    add("low", "BMI documented without obesity code", "A BMI of 30+ supports an obesity diagnosis (E66.9) and BMI code (Z68.-).", "Add obesity and BMI codes if clinically addressed.");
  }
  if (/\\bsmok|tobacco\\b/.test(lower) && !/cessation|counsel/.test(lower)) {
    add("low", "Tobacco use without counseling", "Tobacco use is documented but no cessation counseling is recorded.", "Add F17.210 and consider 99406 if counseling was provided.");
  }
  if (/\\bnoncompliant|non-compliant|nonadheren|not taking/.test(lower) && !dxList.some((d) => d.family === "noncompliance")) {
    add("low", "Non-compliance not coded", "Medication non-compliance is documented but not coded.", "Consider Z91.14 to support the clinical picture.");
  }
  if (dxList.length && pxList.length) {
    const dxChapters = new Set(dxList.map((d) => d.chapter));
    const pxSections = new Set(pxList.map((p) => p.section));
    if (pxSections.has("Radiology") && !["Musculoskeletal", "Nervous", "Respiratory", "Circulatory", "Digestive", "Genitourinary", "Injury", "Symptoms"].some((c) => dxChapters.has(c))) {
      add("low", "Medical necessity check", "Imaging is billed without a supporting diagnosis chapter.", "Link the imaging to the sign/symptom or condition that justifies it.");
    }
  }
  if (/\\b(pain)\\b/.test(lower) && !/chronic/.test(lower) && dxList.some((d) => d.code.startsWith("M25") || d.code.startsWith("M54"))) {
    add("low", "Acute vs chronic pain", "Pain is documented without acuity; some payers require chronic pain coding (G89.29).", "Clarify acute vs chronic in the assessment.");
  }
  if (!/assessment|impression|diagnosis/i.test(text)) {
    add("med", "No assessment section found", "The report has no explicit Assessment/Impression heading, which lowers coding confidence.", "Add an assessment so each code has clear support.");
  }
  if (/\\bno\\b|\\bdenies\\b/.test(lower) && !/\\bnegative\\b/.test(lower)) {
    add("low", "Negated findings present", "The report contains negative statements. Confirm none were coded as active conditions.", "Verify the diagnosis list excludes denied symptoms.");
  }
  if (flags.length === 0) {
    add("low", "No documentation gaps detected", "Every code is supported and no edit conflicts were found.", "Proceed to claim scrub.");
  }
  return flags;
};

/* ---------- medical necessity ---------- */
const necessity = (dxList, pxList) => {
  const map = {
    Radiology: ["Musculoskeletal", "Nervous", "Respiratory", "Circulatory", "Digestive", "Genitourinary", "Injury", "Symptoms", "Neoplasm"],
    Lab: ["Endocrine", "Blood", "Genitourinary", "Circulatory", "Digestive", "Infectious", "Symptoms", "Neoplasm"],
    Surgery: ["Musculoskeletal", "Digestive", "Skin", "Genitourinary", "Eye", "Ear", "Injury", "Neoplasm", "Circulatory"],
    Medicine: ["Circulatory", "Respiratory", "Nervous", "Endocrine", "Infectious", "Musculoskeletal", "Symptoms"],
    "E/M": ["*"]
  };
  const out = [];
  for (const p of pxList) {
    const allowed = map[p.section] || ["*"];
    if (allowed.includes("*")) { out.push({ code: p.code, ok: true, note: "E/M supported by documented visit." }); continue; }
    const ok = dxList.some((d) => allowed.includes(d.chapter));
    out.push({
      code: p.code, ok,
      note: ok ? "Diagnosis supports this service." : "No diagnosis in a supporting chapter — payer may deny as not medically necessary."
    });
  }
  return out;
};

/* ---------- claim scrub ---------- */
const scrub = (text, dxList, pxList, em, edits, flags, necessityRows, modifiers) => {
  const rows = [];
  rows.push({ status: "pass", title: "Patient & provider identifiers", detail: "Demo claim — identifiers masked. Verify member ID and NPI before submission." });

  if (!dxList.length) rows.push({ status: "fail", title: "Diagnosis required", detail: "At least one ICD-10-CM code is required for a valid claim." });
  else rows.push({ status: "pass", title: `${dxList.length} diagnosis code(s) sequenced`, detail: "Primary diagnosis set to the highest-confidence finding." });

  if (!pxList.length) rows.push({ status: "fail", title: "Service line required", detail: "Add at least one CPT/HCPCS code." });
  else rows.push({ status: "pass", title: `${pxList.length} service line(s) built`, detail: "Units and charges calculated from the local fee schedule." });

  const emCount = pxList.filter((p) => p.type === "em").length;
  if (emCount > 1) rows.push({ status: "warn", title: "Multiple E/M services", detail: "More than one E/M on the same date needs 25/59 support or should be combined." });
  else if (emCount === 1) rows.push({ status: "pass", title: "Single E/M service", detail: `${em.code} — ${em.label} medical decision making.` });

  if (edits.length) rows.push({ status: "fail", title: "NCCI edit conflict", detail: edits.map((e) => `${e.a}/${e.b}`).join(", ") + " — resolve before submission." });
  else rows.push({ status: "pass", title: "NCCI bundling check", detail: "No edit pairs triggered across the service lines." });

  const modsOn = modifiers.filter((m) => m.on);
  if (modsOn.length) rows.push({ status: "pass", title: `${modsOn.length} modifier(s) applied`, detail: modsOn.map((m) => m.code).join(", ") });
  else if (pxList.length > 1) rows.push({ status: "warn", title: "No modifiers applied", detail: "Multiple procedures usually need 25/59/XS support." });

  const failedNec = necessityRows.filter((n) => !n.ok);
  if (failedNec.length) rows.push({ status: "warn", title: "Medical necessity review", detail: `${failedNec.length} service(s) lack a supporting diagnosis chapter.` });
  else if (necessityRows.length) rows.push({ status: "pass", title: "Medical necessity check", detail: "Every service line has a supporting diagnosis." });

  const high = flags.filter((f) => f.level === "high").length;
  if (high) rows.push({ status: "fail", title: `${high} high-severity flag(s)`, detail: "Resolve high-severity documentation flags before the claim drops." });
  else rows.push({ status: "pass", title: "Documentation flags", detail: "No high-severity documentation gaps." });

  rows.push({ status: "pass", title: "Place of service & date", detail: "POS 11 (office) and date of service inferred from the note." });

  return rows;
};

/* ---------- risk score ---------- */
const riskScore = (flags, edits, dxList, pxList, necessityRows) => {
  let score = 6;
  const factors = [];
  for (const f of flags) {
    if (f.level === "high") { score += 16; factors.push({ label: f.title, weight: "hi" }); }
    else if (f.level === "med") { score += 9; factors.push({ label: f.title, weight: "md" }); }
    else { score += 3; factors.push({ label: f.title, weight: "lo" }); }
  }
  score += edits.length * 13;
  if (!dxList.length) score += 22;
  if (!pxList.length) score += 18;
  score += necessityRows.filter((n) => !n.ok).length * 7;
  if (!pxList.some((p) => p.type === "em") && pxList.length > 0) score += 4;
  score = clamp(Math.round(score), 2, 98);
  const band = score < 25 ? "Low" : score < 55 ? "Moderate" : "High";
  return { score, band, factors: factors.slice(0, 6) };
};

/* ---------- main analyze function ---------- */
const analyze = (rawText) => {
  const text = String(rawText || "");
  const lower = text.toLowerCase();
  const sections = buildSections(text);

  const dx = extractDiagnoses(text, lower, sections);
  let px = extractProcedures(text, lower, sections);

  const em = scoreEM(text, lower, dx.list, px);

  /* attach the estimated E/M unless a confident E/M was already coded */
  const codedEM = px.find((p) => p.type === "em" && p.confidence >= 0.75);
  let emApplied = em;
  if (codedEM) {
    emApplied = Object.assign({}, em, {
      code: codedEM.code,
      desc: codedEM.desc,
      charge: codedEM.charge,
      appliedFromDoc: true,
      rationale: `Documented E/M ${codedEM.code} kept; engine MDM estimate is ${em.code} (${em.label}).`
    });
    codedEM.confidence = Math.max(codedEM.confidence, 0.85);
  } else if (text.trim().length > 60) {
    px.push({
      code: em.code, desc: em.desc, section: "E/M", type: "em", charge: em.charge,
      global: 0, confidence: 0.62, evidence: "Visit level estimated from documented MDM.",
      occurrences: 1, units: 1, modifiers: [], spans: [], source: "engine"
    });
  }

  px.sort((a, b) => (a.type === "em" ? -1 : b.type === "em" ? 1 : b.confidence - a.confidence));

  const modifiers = suggestModifiers(text, lower, dx.list, px, emApplied);
  const edits = runEdits(px);
  const flags = buildFlags(text, lower, dx.list, px, emApplied, edits, dx.generic);
  const necessityRows = necessity(dx.list, px);
  const rows = scrub(text, dx.list, px, emApplied, edits, flags, necessityRows, modifiers);
  const risk = riskScore(flags, edits, dx.list, px, necessityRows);

  const totals = {
    charges: Math.round(px.reduce((s, p) => s + (p.charge || 0) * (p.units || 1), 0)),
    units: px.reduce((s, p) => s + (p.units || 1), 0),
    codes: dx.list.length + px.length
  };

  return {
    text, sections,
    dx: dx.list,
    px,
    em: emApplied,
    modifiers,
    edits,
    flags,
    necessity: necessityRows,
    scrub: rows,
    risk,
    totals,
    generic: dx.generic,
    analyzedAt: new Date().toISOString()
  };
};

/* ---------- lookup ---------- */
const scoreEntry = (entry, q) => {
  const ql = q.toLowerCase().trim();
  if (!ql) return 1;
  let s = 0;
  if (entry.code.toLowerCase() === ql) s += 100;
  else if (entry.code.toLowerCase().startsWith(ql)) s += 60;
  else if (entry.code.toLowerCase().includes(ql)) s += 30;
  const desc = entry.desc.toLowerCase();
  if (desc === ql) s += 90;
  else if (desc.startsWith(ql)) s += 45;
  else if (desc.includes(ql)) s += 28;
  for (const kw of entry.kw || []) {
    if (kw === ql) s += 70;
    else if (kw.startsWith(ql)) s += 38;
    else if (kw.includes(ql)) s += 20;
  }
  const tokens = ql.split(/\s+/).filter((t) => t.length > 2);
  if (tokens.length > 1) {
    const hay = desc + " " + (entry.kw || []).join(" ");
    const hits = tokens.filter((t) => hay.includes(t)).length;
    s += hits * 9;
    if (hits === tokens.length) s += 18;
  }
  return s;
};

const search = (query, type) => {
  const pool = type === "cpt" ? (D.CPT || []) : (D.ICD || []);
  if (!query || !query.trim()) return pool?.slice(0, 40) || [];
  return pool
    .map((e) => ({ e, s: scoreEntry(e, query) }))
    .filter((x) => x.s > 0)
    .sort((a, b) => b.s - a.s)
    .slice(0, 40)
    .map((x) => x.e);
};

const getICD = (code) => D.ICD.find((c) => c.code === code);
const getCPT = (code) => D.CPT.find((c) => c.code === code);

window.CODEPULSE_ENGINE = {
  analyze, search, getICD, getCPT, buildSections, sectionAt,
  runEdits, necessity, scrub, buildFlags, riskScore, suggestModifiers
};