/* MCT front end. Everything shown from a report or from the model is written with
   textContent, never as HTML, because both are untrusted text. */
(() => {
  'use strict';

  const SAMPLE = window.MCT_SAMPLE;
  const MAX_BYTES = 20 * 1024 * 1024;
  const IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/webp', 'image/gif'];
  const STAGES = ['read', 'reason', 'write', 'check'];
  const SETTINGS = {
    outpatient: 'Outpatient', inpatient: 'Inpatient', emergency: 'Emergency department',
    observation: 'Observation', ambulatory_surgery: 'Ambulatory surgery', telehealth: 'Telehealth', unknown: '',
  };
  const CONFIDENCE = { high: 'High', medium: 'Medium', low: 'Low' };
  const SEVERITY = { critical: 'Fix before release', warning: 'Verify', info: 'Note' };

  const $ = (id) => document.getElementById(id);
  const el = {
    keyBtn: $('keyBtn'), keyLabel: $('keyLabel'),
    chartPane: $('chartPane'), stage: $('stage'), chartScroll: $('chartScroll'),
    intake: $('intake'), drop: $('drop'), fileInput: $('fileInput'), paste: $('paste'),
    report: $('report'), files: $('files'),
    sampleBtn: $('sampleBtn'), editBtn: $('editBtn'), clearBtn: $('clearBtn'),
    basis: $('basis'), scanBtn: $('scanBtn'), stopBtn: $('stopBtn'),
    sheetTools: $('sheetTools'), copyBtn: $('copyBtn'), csvBtn: $('csvBtn'), printBtn: $('printBtn'),
    blank: $('blank'), tracker: $('tracker'), clock: $('clock'), stages: $('stages'), found: $('found'),
    problem: $('problem'), filled: $('filled'),
    keyDialog: $('keyDialog'), keyForm: $('keyForm'), keyInput: $('keyInput'), keyError: $('keyError'),
    keyCancel: $('keyCancel'), keySave: $('keySave'), demoBtn: $('demoBtn'),
    toast: $('toast'),
  };

  const state = {
    hasKey: false,
    files: [],          // {name, media_type, data, size, url}
    sourceText: '',     // the text the current result was coded from ('' for files)
    result: null,
    scanning: false,
    abort: null,
    timers: [],
    clockTimer: 0,
    afterKey: null,
    hover: null,
    pinned: null,
  };

  // ---------- small helpers ----------
  function h(tag, props = {}, ...kids) {
    const node = document.createElement(tag);
    for (const [key, value] of Object.entries(props)) {
      if (value == null || value === false) continue;
      if (key === 'class') node.className = value;
      else if (key === 'text') node.textContent = value;
      else if (key === 'style') node.style.cssText = value;
      else if (key.startsWith('on')) node.addEventListener(key.slice(2), value);
      else node.setAttribute(key, value === true ? '' : value);
    }
    for (const kid of kids.flat(Infinity)) {
      if (kid == null || kid === false) continue;
      node.append(kid.nodeType ? kid : document.createTextNode(String(kid)));
    }
    return node;
  }

  let toastTimer = 0;
  function toast(message, kind = '') {
    el.toast.textContent = message;
    el.toast.className = `toast show ${kind}`;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { el.toast.className = 'toast'; }, kind === 'error' ? 6500 : 3200);
  }

  async function postJSON(url, body) {
    let res;
    try {
      res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    } catch {
      throw new Error('MCT is not responding. Start it again with start.bat.');
    }
    let data = {};
    try { data = await res.json(); } catch { /* not JSON */ }
    if (!res.ok) {
      const err = new Error(data.error || 'That did not work. Try again.');
      err.code = data.code || '';
      throw err;
    }
    return data;
  }

  function toBase64(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result).split(',')[1] || '');
      reader.onerror = () => reject(new Error(`${file.name} could not be read.`));
      reader.readAsDataURL(file);
    });
  }

  const sizeLabel = (bytes) => (bytes > 1048576 ? `${(bytes / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`);
  const slotLetter = (n) => (n < 26 ? String.fromCharCode(65 + n) : `A${String.fromCharCode(65 + n - 26)}`);

  // ---------- API key ----------
  function syncKey() {
    el.keyBtn.dataset.state = state.hasKey ? 'ok' : 'missing';
    el.keyLabel.textContent = state.hasKey ? 'API key saved' : 'Add API key';
  }

  function openKeyDialog({ offerDemo = false, then = null } = {}) {
    state.afterKey = then;
    el.demoBtn.hidden = !offerDemo;
    el.keyError.hidden = true;
    el.keyInput.value = '';
    el.keyDialog.showModal();
    el.keyInput.focus();
  }

  async function saveKey(event) {
    event.preventDefault();
    const key = el.keyInput.value.trim();
    if (!key) {
      el.keyError.textContent = 'Paste your API key first.';
      el.keyError.hidden = false;
      return;
    }
    el.keySave.disabled = true;
    el.keySave.textContent = 'Checking the key';
    try {
      const res = await postJSON('/api/key', { key });
      state.hasKey = true;
      syncKey();
      el.keyDialog.close();
      toast(res.message || 'API key saved.');
      const next = state.afterKey;
      state.afterKey = null;
      if (next) next();
    } catch (err) {
      el.keyError.textContent = err.message;
      el.keyError.hidden = false;
    } finally {
      el.keySave.disabled = false;
      el.keySave.textContent = 'Save key';
    }
  }

  // ---------- report intake ----------
  function showChart(view) {
    el.intake.hidden = view !== 'intake';
    el.report.hidden = view !== 'report';
    el.files.hidden = view !== 'files';
    el.chartScroll.scrollTop = 0;
    syncTools();
  }

  function syncTools() {
    const busy = state.scanning;
    const hasInput = Boolean(el.paste.value.trim() || state.files.length || state.result);
    el.editBtn.hidden = el.report.hidden || busy;
    el.clearBtn.hidden = !hasInput || busy;
    el.sampleBtn.disabled = busy;
    el.basis.disabled = busy;
    el.scanBtn.hidden = busy;
    el.stopBtn.hidden = !busy;
  }

  function dropFiles() {
    state.files.forEach((file) => URL.revokeObjectURL(file.url));
    state.files = [];
    el.files.replaceChildren();
  }

  function setText(text) {
    dropFiles();
    el.paste.value = text;
    showChart('intake');
  }

  async function attach(file, mediaType) {
    const total = state.files.reduce((sum, item) => sum + item.size, 0) + file.size;
    if (total > MAX_BYTES) throw new Error('The files are too large. Keep the total under 20 MB.');
    const data = await toBase64(file);
    state.files.push({ name: file.name || 'page', media_type: mediaType, data, size: file.size, url: URL.createObjectURL(file) });
    el.paste.value = '';
    renderFiles();
    showChart('files');
  }

  async function addFiles(list) {
    if (state.scanning) return;
    for (const file of Array.from(list)) {
      const name = file.name || 'file';
      const ext = name.includes('.') ? name.split('.').pop().toLowerCase() : '';
      try {
        if (file.type === 'text/plain' || ['txt', 'text', 'md'].includes(ext)) {
          setText(await file.text());
        } else if (ext === 'docx') {
          const res = await postJSON('/api/extract', { name, data: await toBase64(file) });
          setText(res.text);
        } else if (file.type === 'application/pdf' || ext === 'pdf') {
          await attach(file, 'application/pdf');
        } else if (IMAGE_TYPES.includes(file.type)) {
          await attach(file, file.type);
        } else {
          toast(`${name} is not a supported file type. Use PDF, PNG, JPG, WEBP, DOCX or TXT.`, 'error');
        }
      } catch (err) {
        toast(err.message || `${name} could not be read.`, 'error');
      }
    }
  }

  function renderFiles() {
    const cards = state.files.map((file, index) => h('figure', { class: 'file' },
      file.media_type === 'application/pdf'
        ? h('iframe', { src: file.url, title: file.name })
        : h('img', { src: file.url, alt: `Scanned page: ${file.name}` }),
      h('figcaption', {},
        h('span', { text: `${file.name}, ${sizeLabel(file.size)}` }),
        h('button', {
          type: 'button', class: 'btn btn-quiet', text: 'Remove',
          onclick: () => {
            if (state.scanning) return;
            URL.revokeObjectURL(file.url);
            state.files.splice(index, 1);
            if (state.files.length) renderFiles(); else showChart('intake');
            syncTools();
          },
        }))));
    el.files.replaceChildren(...cards,
      h('button', { type: 'button', class: 'btn btn-quiet add-more', text: 'Add another page or file', onclick: () => el.fileInput.click() }));
  }

  function currentInput() {
    if (state.files.length) {
      return { text: '', files: state.files.map(({ name, media_type, data }) => ({ name, media_type, data })) };
    }
    return { text: el.paste.value.trim(), files: [] };
  }

  const isSample = (input) => !input.files.length && input.text === SAMPLE.text.trim();

  function clearAll() {
    dropFiles();
    el.paste.value = '';
    state.result = null;
    state.sourceText = '';
    state.hover = state.pinned = null;
    el.report.replaceChildren();
    el.filled.hidden = true;
    el.problem.hidden = true;
    el.sheetTools.hidden = true;
    el.blank.hidden = false;
    showChart('intake');
  }

  // ---------- scanning ----------
  function setStage(id) {
    const at = STAGES.indexOf(id);
    el.stages.querySelectorAll('li').forEach((li) => {
      const i = STAGES.indexOf(li.dataset.stage);
      li.classList.toggle('done', i < at);
      li.classList.toggle('active', i === at);
    });
  }

  function setFound(codes) {
    if (codes.length < el.found.childElementCount) el.found.replaceChildren();
    for (let i = el.found.childElementCount; i < codes.length; i += 1) {
      el.found.append(h('span', { class: 'chip', text: codes[i] }));
    }
  }

  function beginScan(input) {
    state.scanning = true;
    state.abort = new AbortController();
    state.sourceText = input.text;
    state.hover = state.pinned = null;
    if (input.text) {
      el.report.replaceChildren(document.createTextNode(input.text));
      showChart('report');
    }
    el.stage.classList.add('scanning');
    el.blank.hidden = true;
    el.filled.hidden = true;
    el.problem.hidden = true;
    el.sheetTools.hidden = true;
    el.tracker.hidden = false;
    el.found.replaceChildren();
    setStage('read');

    const started = Date.now();
    const tick = () => {
      const seconds = Math.floor((Date.now() - started) / 1000);
      el.clock.textContent = `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
    };
    tick();
    state.clockTimer = setInterval(tick, 500);
    syncTools();
  }

  function endScan() {
    state.scanning = false;
    state.abort = null;
    state.timers.forEach(clearTimeout);
    state.timers = [];
    clearInterval(state.clockTimer);
    el.stage.classList.remove('scanning');
    el.tracker.hidden = true;
    syncTools();
  }

  function finishScan(result) {
    el.stages.querySelectorAll('li').forEach((li) => { li.classList.add('done'); li.classList.remove('active'); });
    clearInterval(state.clockTimer);
    state.timers.push(setTimeout(() => { endScan(); renderSheet(result); }, 450));
  }

  function failScan(message, code = '') {
    endScan();
    state.result = null;
    if (code === 'bad_key') {
      showProblem('The scan did not finish', message, 'Change the API key', () => openKeyDialog({ then: onScan }));
    } else {
      showProblem('The scan did not finish', message, 'Scan again', onScan);
    }
  }

  function cancelScan() {
    endScan();
    if (state.result) {
      // Put the earlier result back, with its report and marks.
      renderSheet(state.result, { fresh: false });
    } else {
      el.blank.hidden = false;
      if (state.sourceText) showChart('intake');
    }
  }

  function showProblem(title, message, action, onAction) {
    el.blank.hidden = true;
    el.filled.hidden = true;
    el.sheetTools.hidden = true;
    el.problem.replaceChildren(
      h('h3', { text: title }),
      h('p', { text: message }),
      action ? h('button', { type: 'button', class: 'btn', text: action, onclick: onAction }) : null);
    el.problem.hidden = false;
    syncTools();
  }

  async function streamCode(body, onEvent, signal) {
    let res;
    try {
      res = await fetch('/api/code', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal,
      });
    } catch (err) {
      if (err.name === 'AbortError') throw err;
      throw new Error('MCT is not responding. Start it again with start.bat.');
    }
    if (!res.ok || !(res.headers.get('Content-Type') || '').includes('text/event-stream')) {
      let data = {};
      try { data = await res.json(); } catch { /* not JSON */ }
      const err = new Error(data.error || 'The scan could not start. Try again.');
      err.code = data.code || '';
      throw err;
    }
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      let cut;
      while ((cut = buffer.indexOf('\n\n')) >= 0) {
        const frame = buffer.slice(0, cut);
        buffer = buffer.slice(cut + 2);
        let name = 'message';
        let data = '';
        for (const line of frame.split('\n')) {
          if (line.startsWith('event:')) name = line.slice(6).trim();
          else if (line.startsWith('data:')) data += line.slice(5).trim();
        }
        if (data) onEvent(name, JSON.parse(data));
      }
    }
  }

  async function runScan(input) {
    beginScan(input);
    let settled = false;
    try {
      await streamCode({ ...input, basis: el.basis.value }, (name, data) => {
        if (name === 'stage') setStage(data.id);
        else if (name === 'progress') setFound(data.codes || []);
        else if (name === 'result') { settled = true; finishScan(data); }
        else if (name === 'error') { settled = true; failScan(data.error, data.code); }
      }, state.abort.signal);
      if (!settled) failScan('The connection closed before the result arrived. Scan the report again.');
    } catch (err) {
      if (err.name === 'AbortError') { cancelScan(); return; }
      if (err.code === 'no_key') {
        state.hasKey = false;
        syncKey();
        cancelScan();
        openKeyDialog({ offerDemo: isSample(input), then: () => runScan(input) });
        return;
      }
      failScan(err.message);
    }
  }

  function playDemo() {
    const input = { text: SAMPLE.text.trim(), files: [] };
    if (el.paste.value.trim() !== input.text) setText(SAMPLE.text);
    beginScan(input);
    state.abort.signal.addEventListener('abort', cancelScan);
    const codes = [...SAMPLE.result.diagnoses, ...SAMPLE.result.procedures].map((item) => item.code);
    const at = (ms, fn) => state.timers.push(setTimeout(fn, ms));
    at(600, () => setStage('reason'));
    at(2000, () => setStage('write'));
    codes.forEach((_, i) => at(2250 + i * 240, () => setFound(codes.slice(0, i + 1))));
    const end = 2250 + codes.length * 240 + 250;
    at(end, () => setStage('check'));
    at(end + 550, () => finishScan(structuredClone(SAMPLE.result)));
  }

  function onScan() {
    if (state.scanning) return;
    const input = currentInput();
    if (!input.text && !input.files.length) {
      toast('Add a report first: drop a file or paste the text.', 'error');
      if (!el.intake.hidden) el.paste.focus();
      return;
    }
    if (!state.hasKey) {
      openKeyDialog({ offerDemo: isSample(input), then: () => runScan(input) });
      return;
    }
    runScan(input);
  }

  // ---------- evidence marks ----------
  const escapeRe = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

  function locate(text, quote) {
    const tryOne = (piece) => {
      const tokens = piece.trim().replace(/^["'“‘]+|["'”’]+$/g, '').split(/\s+/).filter(Boolean).map(escapeRe);
      if (!tokens.length) return null;
      const match = new RegExp(tokens.join('\\s+'), 'i').exec(text);
      return match ? [match.index, match.index + match[0].length] : null;
    };
    const whole = tryOne(quote || '');
    if (whole) return whole;
    const pieces = String(quote || '').split(/\.{3,}|…/).filter((piece) => piece.trim().split(/\s+/).length >= 3);
    for (const piece of pieces) {
      const found = tryOne(piece);
      if (found) return found;
    }
    return null;
  }

  function renderReport(text, refs) {
    const cuts = [...new Set([0, text.length, ...refs.flatMap((ref) => ref.range)])].sort((a, b) => a - b);
    const nodes = [];
    let order = 0;
    for (let i = 0; i < cuts.length - 1; i += 1) {
      const [from, to] = [cuts[i], cuts[i + 1]];
      const inside = refs.filter((ref) => ref.range[0] <= from && ref.range[1] >= to);
      const piece = text.slice(from, to);
      if (!inside.length) { nodes.push(document.createTextNode(piece)); continue; }
      nodes.push(h('mark', {
        class: `ev ev-${inside[0].kind}`,
        'data-ids': inside.map((ref) => ref.id).join(' '),
        style: `--k:${order}`,
        text: piece,
      }));
      order += 1;
    }
    el.report.replaceChildren(...nodes);
  }

  const marksFor = (ref) => Array.from(el.report.querySelectorAll('.ev')).filter((mark) => mark.dataset.ids.split(' ').includes(ref));

  function paintMarks() {
    const live = state.hover || state.pinned;
    el.report.querySelectorAll('.ev').forEach((mark) => mark.classList.toggle('on', Boolean(live) && mark.dataset.ids.split(' ').includes(live)));
    el.filled.querySelectorAll('.row').forEach((row) => row.classList.toggle('active', row.dataset.ref === state.pinned));
  }

  function pin(ref, { scroll = true } = {}) {
    state.pinned = ref;
    paintMarks();
    if (!scroll || !ref) return;
    const [first] = marksFor(ref);
    if (first) first.scrollIntoView({ block: 'center', behavior: 'smooth' });
  }

  // ---------- coding sheet ----------
  function toggleRow(row, open = !row.classList.contains('open')) {
    row.classList.toggle('open', open);
    row.querySelector('.row-main').setAttribute('aria-expanded', String(open));
    if (open) pin(row.dataset.ref);
    else if (state.pinned === row.dataset.ref) pin(null);
  }

  function refreshSlots() {
    const letters = new Map();
    let n = 0;
    el.filled.querySelectorAll('.row.dx').forEach((row) => {
      const kept = !row.classList.contains('removed');
      row.querySelector('.slot').textContent = kept ? slotLetter(n) : '';
      if (kept) { letters.set(row.dataset.code, slotLetter(n)); n += 1; }
    });
    let line = 0;
    el.filled.querySelectorAll('.row.px').forEach((row) => {
      const kept = !row.classList.contains('removed');
      if (kept) line += 1;
      row.querySelector('.slot').textContent = kept ? String(line) : '';
      const pointers = JSON.parse(row.dataset.ptrs).map((code) => letters.get(code)).filter(Boolean);
      row.querySelector('.ptrs').textContent = pointers.join(' ') || '-';
    });
    return letters;
  }

  function buildRow(kind, item, index, order, cells, detail) {
    const ref = `${kind === 'dx' ? 'd' : 'p'}${index}`;
    const row = h('li', { class: `row ${kind}`, 'data-ref': ref, 'data-code': item.code, style: `--i:${order}` });
    if (kind === 'px') row.dataset.ptrs = JSON.stringify(item.dx_pointers || []);

    const main = h('button', { type: 'button', class: 'row-main', 'aria-expanded': 'false', onclick: () => toggleRow(row) }, cells);
    const remove = h('button', {
      type: 'button', class: 'row-x', text: '×', title: 'Remove from the sheet', 'aria-label': `Remove ${item.code} from the sheet`,
      onclick: () => {
        item.removed = !item.removed;
        row.classList.toggle('removed', item.removed);
        remove.textContent = item.removed ? '↺' : '×';
        remove.title = item.removed ? 'Put back on the sheet' : 'Remove from the sheet';
        remove.setAttribute('aria-label', `${item.removed ? 'Put' : 'Remove'} ${item.code} ${item.removed ? 'back on' : 'from'} the sheet`);
        refreshSlots();
      },
    });
    row.append(main, remove, h('div', { class: 'row-more' }, h('div', { class: 'row-more-in' }, h('div', { class: 'detail' }, detail))));
    row.addEventListener('mouseenter', () => { state.hover = ref; paintMarks(); });
    row.addEventListener('mouseleave', () => { state.hover = null; paintMarks(); });
    return row;
  }

  function flags(item) {
    return [
      item.format_ok === false ? h('span', { class: 'flag', text: 'This code is not in a valid format. Check it.' }) : null,
      item.unlocated ? h('span', { class: 'flag', text: 'The quoted evidence was not found word for word in the report.' }) : null,
    ];
  }

  function evidenceBlock(item) {
    return item.evidence ? [h('span', { class: 'detail-label', text: 'From the report' }), h('blockquote', { class: 'quote', text: item.evidence })] : [];
  }

  function section(title, small, boxNo, ...body) {
    return h('section', { class: 'sec rise' },
      h('div', { class: 'sec-head' }, boxNo ? h('span', { class: 'boxno', text: boxNo }) : null, h('h3', { text: title }), small ? h('small', { text: small }) : null),
      body);
  }

  function box(label, value, wide = false) {
    return h('div', { class: `box${wide ? ' box-wide' : ''}` }, h('dt', { text: label }), h('dd', { class: value ? '' : 'none', text: value || 'Not documented' }));
  }

  function renderSheet(result, { fresh = true } = {}) {
    state.result = result;
    el.blank.hidden = true;
    el.problem.hidden = true;
    el.tracker.hidden = true;

    if (result.document_ok === false) {
      state.result = null;
      showProblem('This could not be coded', result.document_note || 'The document does not look like a medical report.', null, null);
      return;
    }

    const text = state.sourceText;
    const dxList = result.diagnoses || [];
    const pxList = result.procedures || [];
    const inpatient = (result.encounter || {}).setting === 'inpatient';

    // Find each evidence quote in the report text so rows and passages can point at each other.
    const refs = [];
    if (text) {
      dxList.forEach((item, i) => {
        const range = locate(text, item.evidence);
        item.unlocated = Boolean(item.evidence) && !range;
        if (range) refs.push({ id: `d${i}`, kind: 'dx', range });
      });
      pxList.forEach((item, i) => {
        const range = locate(text, item.evidence);
        item.unlocated = Boolean(item.evidence) && !range;
        if (range) refs.push({ id: `p${i}`, kind: 'px', range });
      });
      renderReport(text, refs);
      showChart('report');
    }

    const parts = [];
    const meta = result.meta || {};
    if (meta.demo) parts.push(h('p', { class: 'demo-flag rise', text: 'Demo result for the sample report. Add an API key to code your own reports.' }));

    const enc = result.encounter || {};
    parts.push(h('dl', { class: 'boxes rise' },
      box('Patient', enc.patient_name),
      box('Age and sex', [enc.age, enc.sex].filter(Boolean).join(', ')),
      box('Date of service', enc.date_of_service),
      box('Setting', SETTINGS[enc.setting] || ''),
      box('Provider', enc.provider),
      box('Facility', enc.facility),
      box('Document', enc.document_type),
      box('Coded as', enc.coding_basis)));
    if (result.clinical_summary) parts.push(h('p', { class: 'summary rise', text: result.clinical_summary }));

    let order = 1;
    const dxRows = dxList.map((item, i) => buildRow('dx', item, i, order++, [
      h('span', { class: 'slot' }),
      h('span', { class: 'code', style: `--n:${Math.max(1, item.code.length)}`, text: item.code }),
      h('span', { class: 'desc' }, item.description,
        item.role === 'first_listed' ? h('span', { class: 'role', text: inpatient ? 'Principal' : 'First-listed' }) : null,
        flags(item)),
      h('span', { class: `conf conf-${item.confidence}`, text: CONFIDENCE[item.confidence] || '' }),
    ], [
      h('p', { text: item.rationale }),
      evidenceBlock(item),
      h('ul', { class: 'facts' },
        item.poa && item.poa !== 'na' ? h('li', {}, h('b', { text: 'Present on admission: ' }), item.poa) : null,
        item.risk_adjustment ? h('li', {}, h('b', { text: 'Risk adjustment: ' }), item.risk_adjustment) : null),
    ]));
    parts.push(section('Diagnoses', 'ICD-10-CM, in billing order', '21',
      dxRows.length
        ? [h('div', { class: 'cols dx-cols' }, h('span'), h('span', { class: 'c-code', text: 'Code' }), h('span', { class: 'c-desc', text: 'Diagnosis' }), h('span', { class: 'c-conf', text: 'Confidence' })),
           h('ol', { class: 'rows' }, dxRows)]
        : h('p', { class: 'summary', text: 'No diagnosis could be coded from this report.' })));

    const pxRows = pxList.map((item, i) => {
      const mods = (item.modifiers || []).map((mod) => mod.modifier).join(' ');
      return buildRow('px', item, i, order++, [
        h('span', { class: 'slot' }),
        h('span', { class: 'code', style: `--n:${Math.max(1, item.code.length)}`, text: item.code }),
        h('span', { class: 'mods', text: mods || '-' }),
        h('span', { class: 'ptrs' }),
        h('span', { class: 'units', text: String(item.units || 1) }),
        h('span', { class: 'desc' }, item.description, h('span', { class: 'sys', text: item.code_system }), flags(item)),
        h('span', { class: `conf conf-${item.confidence}`, text: CONFIDENCE[item.confidence] || '' }),
      ], [
        h('p', { text: item.rationale }),
        evidenceBlock(item),
        h('ul', { class: 'facts' },
          (item.modifiers || []).map((mod) => h('li', {}, h('b', { text: `Modifier ${mod.modifier}: ` }), mod.reason,
            mod.format_ok === false ? h('span', { class: 'flag', text: 'This modifier is not in a valid format.' }) : null)),
          (item.dx_pointers || []).length ? h('li', {}, h('b', { text: 'Supported by: ' }), item.dx_pointers.join(', ')) : null),
      ]);
    });
    if (pxRows.length) {
      parts.push(section('Services and procedures', [...new Set(pxList.map((item) => item.code_system))].join(', '), '24',
        h('div', { class: 'cols px-cols' }, h('span'), h('span', { class: 'c-code', text: 'Code' }), h('span', { class: 'c-mods', text: 'Modifier' }),
          h('span', { class: 'c-ptrs', text: 'Dx pointer' }), h('span', { class: 'c-units', text: 'Units' }), h('span', { class: 'c-desc', text: 'Service' }),
          h('span', { class: 'c-conf', text: 'Confidence' })),
        h('ol', { class: 'rows' }, pxRows)));
    }

    const em = result.em || {};
    if (em.applicable) {
      const basis = em.basis === 'time' ? 'from total time' : em.basis === 'mdm' ? 'from medical decision making' : '';
      parts.push(section('E/M level', [em.code, basis].filter(Boolean).join(', '), null,
        h('dl', { class: 'boxes boxes-3' }, box('Problems addressed', em.problems), box('Data reviewed', em.data), box('Risk', em.risk)),
        em.time_documented ? h('p', { class: 'summary' }, h('b', { text: 'Time documented: ' }), em.time_documented) : null,
        em.rationale ? h('p', { class: 'summary', text: em.rationale }) : null));
    }

    const queries = result.queries || [];
    if (queries.length) {
      parts.push(section('Questions for the provider', 'Documentation needed for a more specific code', null,
        h('ul', { class: 'cards' }, queries.map((query) => h('li', { class: 'card card-query' },
          h('h4', { text: query.topic }),
          h('p', { text: query.question }),
          query.why_it_matters ? h('p', { class: 'why', text: query.why_it_matters }) : null,
          h('button', { type: 'button', class: 'btn btn-small', text: 'Copy question', onclick: () => copyText(query.question, 'Question copied.') }))))));
    }

    const edits = result.edits || [];
    if (edits.length) {
      const rank = { critical: 0, warning: 1, info: 2 };
      parts.push(section('Checks before release', null, null,
        h('ul', { class: 'cards' }, [...edits].sort((a, b) => (rank[a.severity] ?? 3) - (rank[b.severity] ?? 3)).map((edit) =>
          h('li', { class: `card card-${edit.severity}` },
            h('h4', {}, h('span', { class: 'sev', text: SEVERITY[edit.severity] || 'Note' }), edit.title),
            h('p', { text: edit.detail }))))));
    }

    const skipped = result.not_coded || [];
    if (skipped.length) {
      parts.push(section('Left uncoded, and why', null, null,
        h('ul', { class: 'cards' }, skipped.map((item) => h('li', { class: 'card card-info' }, h('h4', { text: item.item }), h('p', { text: item.reason }))))));
    }

    const credit = meta.demo ? '' : `Coded by ${meta.model || 'Claude'} in ${Math.round(meta.seconds || 0)} seconds. `;
    parts.push(h('p', { class: 'sheet-foot rise', text: `${credit}These are AI-suggested codes. A certified coder must check each one against the current code books and payer rules before billing.` }));

    parts.filter((part) => part.classList.contains('rise')).forEach((part, i) => { if (!part.style.getPropertyValue('--i')) part.style.setProperty('--i', String(i)); });
    el.filled.replaceChildren(...parts);
    el.filled.hidden = false;
    el.sheetTools.hidden = false;
    $('sheetScroll').scrollTop = 0;
    refreshSlots();
    syncTools();

    const marks = el.report.querySelectorAll('.ev');
    if (fresh) {
      el.filled.classList.add('fresh');
      const settle = order * 110 + 900;
      setTimeout(() => marks.forEach((mark) => mark.classList.add('inked')), Math.min(settle, 1400));
      setTimeout(() => el.filled.classList.remove('fresh'), settle + 600);
    } else {
      marks.forEach((mark) => mark.classList.add('inked'));
    }
  }

  // ---------- export ----------
  function kept() {
    const result = state.result;
    const dx = (result.diagnoses || []).filter((item) => !item.removed);
    const letters = new Map(dx.map((item, i) => [item.code, slotLetter(i)]));
    const px = (result.procedures || []).filter((item) => !item.removed).map((item) => ({
      ...item,
      mods: (item.modifiers || []).map((mod) => mod.modifier),
      pointers: (item.dx_pointers || []).map((code) => letters.get(code)).filter(Boolean),
    }));
    return { dx, px, letters };
  }

  async function copyText(text, done) {
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      const area = h('textarea', { class: 'visually-hidden' });
      area.value = text;
      document.body.append(area);
      area.select();
      document.execCommand('copy');
      area.remove();
    }
    toast(done);
  }

  function copyCodes() {
    const { dx, px, letters } = kept();
    const enc = state.result.encounter || {};
    const lines = [];
    if (enc.patient_name || enc.date_of_service) lines.push([enc.patient_name, enc.date_of_service].filter(Boolean).join(', '), '');
    lines.push('Diagnoses (ICD-10-CM)');
    dx.forEach((item) => lines.push(`${letters.get(item.code)}  ${item.code}  ${item.description}`));
    if (px.length) {
      lines.push('', 'Services and procedures');
      px.forEach((item, i) => {
        const code = [item.code, ...item.mods].join('-');
        const pointers = item.pointers.length ? `  dx ${item.pointers.join(',')}` : '';
        lines.push(`${i + 1}  ${code}${pointers}  units ${item.units}  ${item.description}`);
      });
    }
    copyText(lines.join('\n'), 'Codes copied.');
  }

  function downloadCsv() {
    const { dx, px, letters } = kept();
    const cell = (value) => `"${String(value ?? '').replace(/"/g, '""')}"`;
    const rows = [['Section', 'Line', 'Code', 'Code system', 'Modifiers', 'Units', 'Dx pointers', 'Description', 'Confidence', 'Evidence', 'Rationale']];
    dx.forEach((item) => rows.push(['Diagnosis', letters.get(item.code), item.code, 'ICD-10-CM', '', '', '', item.description, item.confidence, item.evidence, item.rationale]));
    px.forEach((item, i) => rows.push(['Service', i + 1, item.code, item.code_system, item.mods.join(' '), item.units, item.pointers.join(' '), item.description, item.confidence, item.evidence, item.rationale]));
    const blob = new Blob(['﻿' + rows.map((row) => row.map(cell).join(',')).join('\r\n')], { type: 'text/csv;charset=utf-8' });
    const link = h('a', { href: URL.createObjectURL(blob), download: 'coding-sheet.csv' });
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(link.href), 1000);
    toast('CSV downloaded.');
  }

  // ---------- wiring ----------
  el.keyBtn.addEventListener('click', () => openKeyDialog());
  el.keyForm.addEventListener('submit', saveKey);
  el.keyCancel.addEventListener('click', () => { state.afterKey = null; el.keyDialog.close(); });
  el.demoBtn.addEventListener('click', () => { state.afterKey = null; el.keyDialog.close(); playDemo(); });

  el.fileInput.addEventListener('change', () => { addFiles(el.fileInput.files); el.fileInput.value = ''; });
  el.chartPane.addEventListener('dragover', (event) => { event.preventDefault(); el.drop.classList.add('over'); });
  el.chartPane.addEventListener('dragleave', (event) => { if (!el.chartPane.contains(event.relatedTarget)) el.drop.classList.remove('over'); });
  el.chartPane.addEventListener('drop', (event) => {
    event.preventDefault();
    el.drop.classList.remove('over');
    if (event.dataTransfer && event.dataTransfer.files.length) addFiles(event.dataTransfer.files);
  });
  document.addEventListener('paste', (event) => {
    const files = event.clipboardData ? event.clipboardData.files : [];
    if (files.length && !el.keyDialog.open) { event.preventDefault(); addFiles(files); }
  });

  el.paste.addEventListener('input', syncTools);
  el.paste.addEventListener('keydown', (event) => { if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) onScan(); });
  el.sampleBtn.addEventListener('click', () => { clearAll(); setText(SAMPLE.text); toast('Sample report loaded. The patient is fictional.'); });
  el.editBtn.addEventListener('click', () => { showChart('intake'); el.paste.focus(); });
  el.clearBtn.addEventListener('click', clearAll);
  el.scanBtn.addEventListener('click', onScan);
  el.stopBtn.addEventListener('click', () => { if (state.abort) state.abort.abort(); });

  el.report.addEventListener('click', (event) => {
    const mark = event.target.closest('.ev');
    if (!mark) return;
    const row = el.filled.querySelector(`.row[data-ref="${mark.dataset.ids.split(' ')[0]}"]`);
    if (!row) return;
    toggleRow(row, true);
    pin(row.dataset.ref, { scroll: false });
    row.scrollIntoView({ block: 'center', behavior: 'smooth' });
    row.classList.remove('flash');
    void row.offsetWidth;
    row.classList.add('flash');
  });

  el.copyBtn.addEventListener('click', copyCodes);
  el.csvBtn.addEventListener('click', downloadCsv);
  el.printBtn.addEventListener('click', () => window.print());

  fetch('/api/status')
    .then((res) => res.json())
    .then((data) => { state.hasKey = Boolean(data.has_key); syncKey(); })
    .catch(() => { syncKey(); toast('MCT is not responding. Start it again with start.bat.', 'error'); });
  syncTools();
})();
