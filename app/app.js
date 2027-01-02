'use strict';
/* global Core */

// ============================================================================
// Setup
// ============================================================================

const $app = document.getElementById('app');
const TOPICS = Array.isArray(window.TOPICS) ? window.TOPICS : [];
const BY_KEY = Core.indexTopics(TOPICS);
const LS_KEY = 'java-exam-trainer-state-v1';

let state = Core.emptyState();
let serverMode = false;
let localStorageOk = true;
let serverError = null;

const esc = (s) =>
  String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// Java code block with syntax colors (app/highlight.js); plain block if the highlighter is missing.
function javaBlock(src) {
  const html = typeof highlightJava === 'function' ? highlightJava(src) : esc(src);
  return `<pre class="java"><code>${html}</code></pre>`;
}

// Minimal markdown: ```fenced``` blocks and `inline code`; everything else is escaped.
function md(s) {
  return String(s ?? '')
    .split(/```(\w*)\n?([\s\S]*?)```/g)
    .map((p, i, all) => {
      if (i % 3 === 1) return '';                        // the fence's language tag
      if (i % 3 === 0) return esc(p).replace(/`([^`\n]+)`/g, '<code>$1</code>');
      const body = p.replace(/\n$/, '');
      return all[i - 1] === 'java' ? javaBlock(body) : `<pre><code>${esc(body)}</code></pre>`;
    })
    .join('');
}

const fmtDate = (iso) => (iso ? new Date(iso).toLocaleString('bg-BG', { dateStyle: 'short', timeStyle: 'short' }) : '');
const enc = encodeURIComponent;

const TYPE_LABEL = {
  theory: 'Теория', true_false: 'Вярно/Грешно', compiles: 'Компилира ли се?', output: 'Какво ще отпечата?',
  find_bug: 'Намери грешката', write_code: 'Напиши код', java_vs_cpp: 'Java vs C++', why: 'Защо?', trap: 'Капан',
};
const LEVEL_LABEL = { intern: 'Intern', junior: 'Junior', mid: 'Mid', senior: 'Senior' };
const KIND_LABEL = { summary: 'Обобщение', theory: 'Теория', trap: 'Капан' };
const STATUS_LABEL = { not_started: 'Незапочната', in_progress: 'В процес', graded: 'Оценена' };
const isCode = (q) => q.type === 'write_code' || q.answer_format === 'code';

function scoreChip(score, extra = '') {
  const b = Core.band(score);
  const text = score == null ? b.label : `${score}/100 · ${b.label}`;
  return `<span class="score ${b.cls}" ${extra}>${esc(text)}</span>`;
}

// ============================================================================
// Storage: localStorage always; plus data/*.json when served by `npm start`
// ============================================================================

function loadLocal() {
  try {
    const raw = localStorage.getItem(LS_KEY);
    return Core.normalizeState(raw ? JSON.parse(raw) : null);
  } catch (e) {
    localStorageOk = false;
    console.error(e);
    return Core.emptyState();
  }
}

let syncTimer = null;
function persist() {
  try {
    localStorage.setItem(LS_KEY, JSON.stringify(state));
    localStorageOk = true;
  } catch (e) {
    localStorageOk = false;
    console.error(e);
  }
  if (serverMode) {
    clearTimeout(syncTimer);
    syncTimer = setTimeout(syncToServer, 400);
  }
  renderStorageMode();
}

async function syncToServer() {
  try {
    const r = await fetch('api/state', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(state) });
    if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || `HTTP ${r.status}`);
    serverError = null;
  } catch (e) {
    serverError = e.message;
  }
  renderStorageMode();
}

async function initStorage() {
  state = loadLocal();
  if (location.protocol === 'http:' || location.protocol === 'https:') {
    try {
      const r = await fetch('api/state', { cache: 'no-store' });
      if (r.ok) {
        state = Core.mergeStates(state, await r.json());
        serverMode = true;
        persist();
      }
    } catch {
      /* plain static hosting: localStorage only */
    }
  }
  renderStorageMode();
}

function renderStorageMode() {
  const el = document.getElementById('storage-mode');
  if (!el) return;
  if (!localStorageOk && !serverMode) {
    el.innerHTML = '<span class="warn">⚠ Браузърът не позволява localStorage — отговорите НЕ се запазват! Стартирайте с npm start.</span>';
  } else if (serverMode && serverError) {
    el.innerHTML = `<span class="warn">⚠ Запис в data/*.json не успя (${esc(serverError)}); пазя в браузъра.</span>`;
  } else if (serverMode) {
    el.textContent = 'Запис: data/*.json + браузър';
  } else {
    el.innerHTML = 'Запис: само в браузъра · <a href="#/backup">правете резервно копие</a>';
  }
}

// ---------- answers ----------

const pendingSaves = new Map(); // key -> {text, timer, stateEl}

function saveAnswerNow(key, text) {
  const cur = state.answers[key];
  if (cur && cur.text === text) return;
  state.answers[key] = { ...(cur || {}), text, updated_at: new Date().toISOString(), history: cur?.history || [] };
  persist();
}

function scheduleSave(key, text, stateEl) {
  const p = pendingSaves.get(key);
  if (p) clearTimeout(p.timer);
  stateEl.textContent = 'Незапазено…';
  const entry = { text, stateEl };
  entry.timer = setTimeout(() => flushSave(key), 400);
  pendingSaves.set(key, entry);
}

function flushSave(key) {
  const p = pendingSaves.get(key);
  if (!p) return;
  clearTimeout(p.timer);
  pendingSaves.delete(key);
  saveAnswerNow(key, p.text);
  p.stateEl.textContent = localStorageOk || serverMode ? `Запазено ${new Date().toLocaleTimeString('bg-BG', { timeStyle: 'short' })}` : 'НЕ е запазено (няма localStorage)';
  refreshOutdatedMarks();
}

const flushAll = () => [...pendingSaves.keys()].forEach(flushSave);
window.addEventListener('beforeunload', flushAll);
document.addEventListener('visibilitychange', () => document.visibilityState === 'hidden' && flushAll());

// ============================================================================
// Derived data
// ============================================================================

function itemsFor(topic, subtopicId) {
  return (topic.questions || []).filter((q) => !subtopicId || q.subtopic === subtopicId).map((q) => BY_KEY.get(Core.keyOf(topic, q)));
}

function stats(items, latest) {
  const dist = { red: 0, orange: 0, yellow: 0, green: 0, none: 0 };
  let sum = 0;
  let graded = 0;
  let answered = 0;
  let outdated = 0;
  for (const it of items) {
    if (state.answers[it.key]?.text?.trim()) answered++;
    const g = latest[it.key];
    if (g) {
      graded++;
      sum += g.score;
      dist[Core.band(g.score).cls]++;
      if (g.outdated) outdated++;
    } else dist.none++;
  }
  const avg = graded ? Math.round(sum / graded) : null;
  const status = graded === items.length && items.length ? 'graded' : answered || graded ? 'in_progress' : 'not_started';
  return { dist, avg, graded, answered, outdated, total: items.length, status };
}

function distBar(st) {
  const order = ['red', 'orange', 'yellow', 'green', 'none'];
  const names = { red: 'много слабо', orange: 'слабо', yellow: 'добре', green: 'отлично', none: 'неоценени' };
  const title = order.map((c) => `${names[c]}: ${st.dist[c]}`).join(', ');
  return `<div class="distbar" title="${esc(title)}" aria-label="${esc(title)}">${order
    .filter((c) => st.dist[c])
    .map((c) => `<span class="${c}" style="width:${(st.dist[c] / st.total) * 100}%"></span>`)
    .join('')}</div>`;
}

function legend(st) {
  const order = [['red', 'много слабо'], ['orange', 'слабо'], ['yellow', 'добре'], ['green', 'отлично'], ['none', 'неоценени']];
  const colors = { red: 'var(--red)', orange: 'var(--orange)', yellow: 'var(--yellow-bar)', green: 'var(--green)', none: 'var(--none-bar)' };
  return `<span class="legend">${order.map(([c, n]) => `<i style="background:${colors[c]}"></i>${n} ${st.dist[c]}`).join('')}</span>`;
}

// ============================================================================
// Export / import widgets
// ============================================================================

function download(filename, text) {
  const blob = new Blob([text], { type: 'text/markdown;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = Object.assign(document.createElement('a'), { href: url, download: filename });
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}

async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    const ta = Object.assign(document.createElement('textarea'), { value: text });
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand('copy');
    ta.remove();
    return ok;
  }
}

/**
 * @param {object} scope { items, title, filename, topicId, subtopicId }
 */
function exportBoxHtml(id) {
  return `
    <div class="card" id="${id}">
      <div class="row">
        <b>Оценяване</b>
        <span class="muted small">Експортирайте, качете файла в отделен чат с Claude, поставете отговора долу.</span>
      </div>
      <div class="toolbar" style="margin-top:8px">
        <button class="primary" data-act="export">Експорт за оценяване (.md)</button>
        <button data-act="copy">Копирай в клипборда</button>
        <span class="small muted" data-role="export-msg"></span>
      </div>
    </div>`;
}

function wireExport(rootEl, scope) {
  const msg = rootEl.querySelector('[data-role="export-msg"]');
  const make = () => {
    flushAll();
    const exportId = Core.makeExportId(new Date(), scope.topicId, scope.subtopicId);
    const { markdown, record } = Core.buildExport({ items: scope.items, answers: state.answers, exportId, title: scope.title, scope: { topicId: scope.topicId, subtopicId: scope.subtopicId } });
    state.exports[exportId] = record;
    persist();
    const unanswered = scope.items.filter((i) => !state.answers[i.key]?.text?.trim()).length;
    return { markdown, exportId, unanswered };
  };
  const note = (r) => (r.unanswered ? ` ⚠ ${r.unanswered} въпроса са без отговор (ще бъдат „(no answer)").` : '');
  rootEl.querySelector('[data-act="export"]').addEventListener('click', () => {
    const r = make();
    download(scope.filename, r.markdown);
    msg.textContent = `Свален ${scope.filename} (export_id ${r.exportId}).${note(r)}`;
  });
  rootEl.querySelector('[data-act="copy"]').addEventListener('click', async () => {
    const r = make();
    msg.textContent = (await copyText(r.markdown)) ? `Копирано (export_id ${r.exportId}).${note(r)}` : 'Копирането не успя — използвайте бутона за сваляне.';
  });
}

function importBoxHtml(id) {
  return `
    <div class="card" id="${id}">
      <b>Импорт на оценки</b>
      <p class="small muted" style="margin:4px 0 8px">Поставете целия отговор на оценителя (може с <code>\`\`\`json</code> и текст около него).</p>
      <textarea class="import-box" data-role="import-text" spellcheck="false" placeholder='{ "format": "java-trainer-grades-v1", "export_id": "…", "grades": [ … ], "theory": [ … ] }'></textarea>
      <div class="toolbar" style="margin-top:8px">
        <button class="primary" data-act="check">Провери</button>
        <button data-act="clear">Изчисти</button>
      </div>
      <div data-role="import-result"></div>
    </div>`;
}

function listHtml(items) {
  return `<ul>${items.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>`;
}

function wireImport(rootEl, scope, onImported) {
  const ta = rootEl.querySelector('[data-role="import-text"]');
  const out = rootEl.querySelector('[data-role="import-result"]');
  rootEl.querySelector('[data-act="clear"]').addEventListener('click', () => {
    ta.value = '';
    out.innerHTML = '';
  });
  rootEl.querySelector('[data-act="check"]').addEventListener('click', () => {
    flushAll();
    const v = Core.validateImport(ta.value, { byKey: BY_KEY, exports: state.exports, expectedKeys: scope.items.map((i) => i.key), scopeTitle: scope.title });
    if (v.fatal) {
      out.innerHTML = `<div class="msg error" data-role="fatal"><b>Нищо не е импортирано.</b><br>${esc(v.fatal)}</div>`;
      return;
    }
    let html = '';
    if (v.errors.length) html += `<div class="msg error" data-role="errors"><b>Грешки (${v.errors.length}) — тези записи НЯМА да бъдат импортирани:</b>${listHtml(v.errors)}</div>`;
    if (v.warnings.length) html += `<div class="msg warn" data-role="warnings"><b>Предупреждения (${v.warnings.length}):</b>${listHtml(v.warnings)}</div>`;
    if (!v.valid.length) {
      html += '<div class="msg error" data-role="fatal"><b>Нищо не е импортирано:</b> няма нито един валиден запис.</div>';
      out.innerHTML = html;
      return;
    }
    const label = v.errors.length ? `Импортирай само валидните ${v.valid.length} (пропускат се ${v.errors.length})` : `Импортирай ${v.valid.length} оценки`;
    html += `<div class="msg info">Готови за импорт: ${v.valid.length} оценки${v.theory.length ? ` и ${v.theory.length} бележки допълнителна теория` : ''}.${v.export ? ` Експорт: „${esc(v.export.title)}" от ${fmtDate(v.export.created_at)}.` : ''}
      <div style="margin-top:8px"><button class="primary" data-act="do-import">${esc(label)}</button></div></div>`;
    out.innerHTML = html;
    out.querySelector('[data-act="do-import"]').addEventListener('click', () => {
      const now = new Date().toISOString();
      const entries = v.valid.map((e) => ({
        key: e.key,
        score: e.score,
        comment: e.comment,
        // hash of the answer as it was when exported; unknown export -> current answer
        answer_hash: v.export?.hashes?.[e.key] ?? Core.hashText(state.answers[e.key]?.text || ''),
      }));
      state.grades.push({ id: `imp-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`, imported_at: now, export_id: v.export?.export_id || null, entries, ...(v.theory.length ? { theory: v.theory } : {}) });
      persist();
      ta.value = '';
      onImported(`Импортирани ${entries.length} оценки (${fmtDate(now)}).${v.theory.length ? ` Добавени ${v.theory.length} бележки в „Допълнителна теория“.` : ''}${v.errors.length ? ` Пропуснати: ${v.errors.length} — вижте грешките по-горе.` : ''}`, v);
    });
  });
}

// ============================================================================
// Code editor behaviour
// ============================================================================

const INDENT = '    ';
function insertText(ta, text) {
  ta.focus();
  if (!document.execCommand('insertText', false, text)) {
    ta.setRangeText(text, ta.selectionStart, ta.selectionEnd, 'end');
    ta.dispatchEvent(new Event('input', { bubbles: true }));
  }
}
function codeKeydown(e) {
  const ta = e.target;
  const { value, selectionStart: s, selectionEnd: end } = ta;
  const lineStart = value.lastIndexOf('\n', s - 1) + 1;
  if (e.key === 'Tab') {
    e.preventDefault();
    if (!value.slice(s, end).includes('\n') && !e.shiftKey) return insertText(ta, INDENT);
    const lines = value.slice(lineStart, end).split('\n');
    const changed = (e.shiftKey ? lines.map((l) => l.replace(/^( {1,4}|\t)/, '')) : lines.map((l) => INDENT + l)).join('\n');
    ta.setSelectionRange(lineStart, end);
    insertText(ta, changed);
    ta.setSelectionRange(lineStart, lineStart + changed.length);
  } else if (e.key === 'Enter' && !e.ctrlKey && !e.metaKey) {
    e.preventDefault();
    const line = value.slice(lineStart, s);
    let indent = /^[ \t]*/.exec(line)[0];
    if (/[{(\[]\s*$/.test(line)) indent += INDENT;
    insertText(ta, '\n' + indent);
  } else if (e.key === '}' && s === end) {
    const before = value.slice(lineStart, s);
    if (/^ +$/.test(before) && before.length >= INDENT.length) {
      e.preventDefault();
      ta.setSelectionRange(s - INDENT.length, s);
      insertText(ta, '}');
    }
  }
}

// ============================================================================
// Pages
// ============================================================================

function renderTopics() {
  const latest = Core.latestGrades(state);
  if (!TOPICS.length) {
    $app.innerHTML = `<h1>Теми</h1><div class="msg warn">Няма заредени теми. Проверете, че <code>data/topics.js</code> съществува (генерира се с <code>npm run build</code>).</div>`;
    return;
  }
  $app.innerHTML = `
    <h1>Теми</h1>
    <div class="grid">
      ${TOPICS.map((t) => {
        const st = stats(itemsFor(t), latest);
        return `
        <a class="card" href="#/topic/${enc(t.id)}" data-topic="${esc(t.id)}">
          <div class="row"><span class="badge ${st.status}">${STATUS_LABEL[st.status]}</span><span class="spacer"></span>${st.avg != null ? scoreChip(st.avg) : ''}</div>
          <div class="card-title">${t.number != null ? `${esc(t.number)}. ` : ''}${esc(t.title)}</div>
          <div class="muted small">${(t.subtopics || []).length} подтеми · ${st.total} въпроса · отговорени ${st.answered} · оценени ${st.graded}</div>
          ${distBar(st)}
        </a>`;
      }).join('')}
    </div>`;
}

function renderTopic(topicId, flash) {
  const t = TOPICS.find((x) => x.id === topicId);
  if (!t) return notFound();
  const latest = Core.latestGrades(state);
  const items = itemsFor(t);
  const st = stats(items, latest);
  $app.innerHTML = `
    <div class="crumbs"><a href="#/">Теми</a> ›</div>
    <h1>${t.number != null ? `${esc(t.number)}. ` : ''}${esc(t.title)}</h1>
    <div class="row" style="margin-bottom:10px">
      <span class="badge ${st.status}">${STATUS_LABEL[st.status]}</span>
      ${st.avg != null ? `<span>Среден резултат: ${scoreChip(st.avg)}</span>` : ''}
      ${distBar(st)}
    </div>
    ${t.description ? `<p class="muted">${md(t.description)}</p>` : ''}
    ${(t.subtopics || []).map((s, i) => {
      const sst = stats(itemsFor(t, s.id), latest);
      return `
      <a class="card row" href="#/topic/${enc(t.id)}/${enc(s.id)}" style="color:inherit">
        <div style="flex:1;min-width:220px">
          <div class="card-title">${i + 1}. ${esc(s.title)}</div>
          <div class="muted small">${sst.answered}/${sst.total} отговорени · ${sst.graded} оценени${sst.outdated ? ` · ${sst.outdated} остарели` : ''}</div>
        </div>
        ${distBar(sst)}
        ${scoreChip(sst.avg)}
      </a>`;
    }).join('')}
    <h2>Цялата тема</h2>
    <div id="flash">${flash ? `<div class="msg ok">${esc(flash)}</div>` : ''}</div>
    ${exportBoxHtml('export-box')}
    ${importBoxHtml('import-box')}`;
  const scope = { items, title: `Тема ${t.number ?? ''} „${t.title}" (всички подтеми)`, filename: `export-topic${String(t.number ?? t.id).padStart(2, '0')}-all.md`, topicId: t.id, subtopicId: 'all' };
  wireExport(document.getElementById('export-box'), scope);
  wireImport(document.getElementById('import-box'), scope, (m) => renderTopic(topicId, m));
}

function renderSubtopic(topicId, subId, focusQid, flash) {
  const t = TOPICS.find((x) => x.id === topicId);
  const s = t && (t.subtopics || []).find((x) => x.id === subId);
  if (!s) return notFound();
  const subIndex = t.subtopics.indexOf(s) + 1;
  const items = itemsFor(t, s.id);
  const latest = Core.latestGrades(state);
  const st = stats(items, latest);
  const nNotes = Core.theoryNotes(state).filter((n) => n.topicId === t.id && n.subtopicId === s.id).length;

  $app.innerHTML = `
    <div class="crumbs"><a href="#/">Теми</a> › <a href="#/topic/${enc(t.id)}">${esc(t.title)}</a> ›</div>
    <h1>${esc(s.title)}</h1>
    <div class="card" id="sub-header">
      <div class="row">
        <b>Среден резултат:</b> ${scoreChip(st.avg)}
        <span class="muted small">оценени ${st.graded}/${st.total}${st.outdated ? ` · <span class="badge outdated">${st.outdated} остарели</span>` : ''}</span>
        <span class="spacer"></span>
        <span class="timer" role="timer" title="Време от отварянето на страницата">⏱ <span data-role="timer">${timerText()}</span></span>
      </div>
      <div class="row" style="margin-top:8px">${distBar(st)} ${legend(st)}</div>
      ${nNotes ? `<div class="small" style="margin-top:8px"><a href="#/theory/${enc(t.id)}/${enc(s.id)}">Допълнителна теория (${nNotes})</a></div>` : ''}
    </div>
    <div id="flash">${flash ? `<div class="msg ok">${esc(flash)}</div>` : ''}</div>
    ${navHtml(items, latest)}
    ${items.map((it, i) => questionHtml(it, i, latest[it.key])).join('')}
    <h2>Оценяване на подтемата</h2>
    ${exportBoxHtml('export-box')}
    ${importBoxHtml('import-box')}`;

  for (const ta of $app.querySelectorAll('textarea[data-key]')) {
    const key = ta.dataset.key;
    const stateEl = $app.querySelector(`[data-state="${CSS.escape(key)}"]`);
    ta.addEventListener('input', () => {
      scheduleSave(key, ta.value, stateEl);
      refreshNavButton(key, ta.value, latest[key]);
    });
    ta.addEventListener('blur', () => flushSave(key));
    if (ta.classList.contains('code')) ta.addEventListener('keydown', codeKeydown);
  }
  for (const btn of $app.querySelectorAll('.qnav button')) {
    btn.addEventListener('click', () => {
      const calm = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      document.getElementById(btn.dataset.target).scrollIntoView({ block: 'start', behavior: calm ? 'auto' : 'smooth' });
    });
  }
  for (const btn of $app.querySelectorAll('[data-act="retest"]')) {
    btn.addEventListener('click', () => testAgain(btn.dataset.key));
  }

  const scope = { items, title: `Тема ${t.number ?? ''} „${t.title}" › ${s.title}`, filename: `export-topic${String(t.number ?? t.id).padStart(2, '0')}-subtopic${subIndex}.md`, topicId: t.id, subtopicId: s.id };
  wireExport(document.getElementById('export-box'), scope);
  wireImport(document.getElementById('import-box'), scope, (m) => renderSubtopic(topicId, subId, null, m));

  if (focusQid) {
    const card = document.getElementById(`q-${focusQid}`);
    if (card) {
      card.scrollIntoView({ block: 'start' });
      card.querySelector('textarea')?.focus({ preventScroll: true });
    }
  } else if (flash) {
    document.getElementById('flash').scrollIntoView({ block: 'center' });
  }
}

// Time since the subtopic page was opened. Never stored: a refresh or reopening the page starts from 0,
// redrawing the same page (e.g. after an import) does not.
let pageTimer = { page: null, start: Date.now() };

function startPageTimer(page) {
  if (page !== pageTimer.page) pageTimer = { page, start: Date.now() };
}

function timerText() {
  const s = Math.max(0, Math.floor((Date.now() - pageTimer.start) / 1000));
  const two = (n) => String(n).padStart(2, '0');
  const h = Math.floor(s / 3600);
  return `${h ? `${h}:` : ''}${two(Math.floor(s / 60) % 60)}:${two(s % 60)}`;
}

setInterval(() => {
  const el = $app.querySelector('[data-role="timer"]');
  if (el) el.textContent = timerText();
}, 1000);

// Side buttons, one per question: gray = empty, pale yellow = something written, score color = graded.
function navState(q, text, g) {
  if (g) {
    const outdated = Core.hashText(text) !== g.answer_hash;
    return { cls: `${Core.band(g.score).cls}${outdated ? ' outdated' : ''}`, label: `${g.score}/100 · ${Core.band(g.score).label}${outdated ? ', отговорът е променен' : ''}` };
  }
  const written = text.trim() && text.trim() !== (q.starter_code || '').trim(); // untouched starter code is not an answer
  return written ? { cls: 'written', label: 'има отговор' } : { cls: '', label: 'без отговор' };
}

function navHtml(items, latest) {
  return `<nav class="qnav" aria-label="Въпроси">${items.map((it, i) => {
    const s = navState(it.q, state.answers[it.key]?.text ?? '', latest[it.key]);
    const label = `Въпрос ${i + 1}: ${s.label}`;
    return `<button type="button" class="${s.cls}" data-nav="${esc(it.key)}" data-target="q-${esc(it.q.id)}" title="${esc(label)}" aria-label="${esc(label)}">${i + 1}</button>`;
  }).join('')}</nav>`;
}

function refreshNavButton(key, text, g) {
  const btn = $app.querySelector(`[data-nav="${CSS.escape(key)}"]`);
  const s = navState(BY_KEY.get(key).q, text, g);
  btn.className = s.cls;
  btn.title = `Въпрос ${btn.textContent}: ${s.label}`;
  btn.setAttribute('aria-label', btn.title);
}

function questionHtml(it, i, g) {
  const q = it.q;
  const code = isCode(q);
  const ans = state.answers[it.key];
  const text = ans?.text ?? (code && q.starter_code ? q.starter_code : '');
  const b = Core.band(g?.score);
  const history = ans?.history || [];
  return `
    <div class="card question ${g ? b.cls : ''}" id="q-${esc(q.id)}" data-key="${esc(it.key)}">
      <div class="qhead">
        <span class="qnum">${i + 1}.</span>
        <span class="tag">${esc(TYPE_LABEL[q.type] || q.type)}</span>
        ${q.difficulty ? `<span class="tag" title="трудност">${'★'.repeat(Number(q.difficulty) || 1)}</span>` : ''}
        ${LEVEL_LABEL[q.level] ? `<span class="tag level" title="ниво на въпроса">${LEVEL_LABEL[q.level]}</span>` : ''}
        <span class="tag">${esc(q.points)} т.</span>
        ${q.verified === false ? '<span class="tag" title="Кодът не е проверен с JDK">непроверен код</span>' : ''}
        <span class="spacer"></span>
        <span data-role="chip">${scoreChip(g?.score)}</span>
      </div>
      <div class="qtext">${md(q.question)}</div>
      ${q.code ? javaBlock(q.code) : ''}
      <textarea class="${code ? 'code' : ''}" data-key="${esc(it.key)}" spellcheck="${code ? 'false' : 'true'}"
        placeholder="${code ? 'Напишете кода тук (Tab = отстъп, Shift+Tab = обратно)…' : 'Вашият отговор…'}">${esc(text)}</textarea>
      <div class="save-state" data-state="${esc(it.key)}">${ans ? `Запазено ${fmtDate(ans.updated_at)}` : ''}</div>
      ${g ? `
        <div class="feedback" data-hash="${esc(g.answer_hash)}">
          <div class="row small muted">Оценено ${fmtDate(g.imported_at)} <span class="badge outdated" data-role="outdated" ${g.outdated ? '' : 'hidden'}>остаряла: отговорът е променен след експорта</span></div>
          ${g.comment ? `<div class="comment ${b.cls}">${md(g.comment)}</div>` : '<div class="muted small">(оценителят не е дал коментар)</div>'}
          <details><summary>Покажи еталонния отговор</summary><div class="ref">${md(q.reference_answer)}</div></details>
        </div>` : ''}
      ${history.length ? `
        <details><summary>Предишни опити (${history.length})</summary>
          ${history.slice().reverse().map((h) => `<div class="history-item"><span class="small muted">${fmtDate(h.archived_at)}${h.score != null ? ` · ${h.score}/100` : ''}</span><pre>${esc(h.text)}</pre></div>`).join('')}
        </details>` : ''}
    </div>`;
}

function refreshOutdatedMarks() {
  for (const card of $app.querySelectorAll('.question[data-key]')) {
    const fb = card.querySelector('.feedback');
    if (!fb) continue;
    const ta = card.querySelector('textarea');
    fb.querySelector('[data-role="outdated"]').hidden = Core.hashText(ta.value) === fb.dataset.hash;
  }
}

// "Test me again": archive the current answer (never deleted), clear the box, jump to the question.
function testAgain(key) {
  flushAll();
  const it = BY_KEY.get(key);
  if (!it) return;
  const cur = state.answers[key];
  const latest = Core.latestGrades(state)[key];
  const now = new Date().toISOString();
  const history = [...(cur?.history || [])];
  if (cur?.text?.trim()) history.push({ text: cur.text, archived_at: now, reason: 'retest', score: latest?.score ?? null });
  state.answers[key] = { text: '', updated_at: now, history };
  persist();
  const target = `#/topic/${enc(it.topic.id)}/${enc(it.subtopic.id)}/${enc(it.q.id)}`;
  if (location.hash === target) route();
  else location.hash = target;
}

function renderWeak(flash) {
  const latest = Core.latestGrades(state);
  const weak = [...BY_KEY.values()]
    .filter((it) => latest[it.key] && latest[it.key].score < 70)
    .sort((a, b) => latest[a.key].score - latest[b.key].score || a.key.localeCompare(b.key));
  $app.innerHTML = `
    <h1>Слаби места</h1>
    <p class="muted">Всички въпроси с последна оценка под 70, от най-слабите нагоре. „Тествай ме пак" запазва стария отговор в историята, изчиства полето и ви води до въпроса.</p>
    <div id="flash">${flash ? `<div class="msg ok">${esc(flash)}</div>` : ''}</div>
    ${weak.length ? `
      <div class="card"><table class="weak">
        <thead><tr><th>Оценка</th><th>Въпрос</th><th></th></tr></thead>
        <tbody>
          ${weak.map((it) => {
            const g = latest[it.key];
            return `<tr data-key="${esc(it.key)}">
              <td>${scoreChip(g.score)}${g.outdated ? '<div><span class="badge outdated">чака нова оценка</span></div>' : ''}</td>
              <td><div class="small muted">${esc(it.topic.title)} › ${esc(it.subtopic?.title || '')}</div>
                <a href="#/topic/${enc(it.topic.id)}/${enc(it.subtopic.id)}/${enc(it.q.id)}">${md(it.q.question.length > 180 ? it.q.question.slice(0, 180) + '…' : it.q.question)}</a>
                ${g.comment ? `<div class="comment ${Core.band(g.score).cls} small">${md(g.comment)}</div>` : ''}</td>
              <td><button class="small" data-act="retest" data-key="${esc(it.key)}">Тествай ме пак</button></td>
            </tr>`;
          }).join('')}
        </tbody></table></div>
      <h2>Оценяване на слабите места</h2>
      ${exportBoxHtml('export-box')}
      ${importBoxHtml('import-box')}`
      : '<div class="msg ok">Няма въпроси под 70 точки. (Или още нищо не е оценено.)</div>'}`;
  for (const btn of $app.querySelectorAll('[data-act="retest"]')) btn.addEventListener('click', () => testAgain(btn.dataset.key));
  if (weak.length) {
    const scope = { items: weak, title: 'Слаби места (под 70)', filename: 'export-weak-spots.md', topicId: 'weak', subtopicId: 'all' };
    wireExport(document.getElementById('export-box'), scope);
    wireImport(document.getElementById('import-box'), scope, (m) => renderWeak(m));
  }
}

// ---------- search: word + type + level ----------

const searchFilter = { word: '', type: '', level: '' }; // kept while the site is open, so "back" returns to the same results

const plainText = (s) => String(s ?? '').replace(/```\w*|`/g, '').replace(/\s+/g, ' ').trim();

// All words must appear in the question, its code or its topic/subtopic title. The reference answer is
// left out on purpose: a match there would give the answer away.
function searchQuestions({ word, type, level }) {
  const words = word.toLowerCase().split(/\s+/).filter(Boolean);
  const items = [...BY_KEY.values()].filter((it) => {
    const q = it.q;
    if (type && q.type !== type) return false;
    if (level && (level === 'none' ? LEVEL_LABEL[q.level] : q.level !== level)) return false;
    const text = [plainText(q.question), plainText(q.code), it.topic.title, it.subtopic?.title || ''].join('\n').toLowerCase();
    return words.every((w) => text.includes(w));
  });
  return { items, words };
}

function markWords(text, words) {
  if (!words.length) return esc(text);
  const re = new RegExp(`(${words.map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})`, 'gi');
  return text.split(re).map((p, i) => (i % 2 ? `<mark>${esc(p)}</mark>` : esc(p))).join('');
}

// At most 180 characters, moved so that the first found word is visible.
function excerpt(text, words) {
  const found = words.map((w) => text.toLowerCase().indexOf(w)).filter((i) => i >= 0);
  const from = found.length && Math.min(...found) > 130 ? Math.min(...found) - 60 : 0;
  return `${from ? '…' : ''}${markWords(text.slice(from, from + 180), words)}${text.length > from + 180 ? '…' : ''}`;
}

function searchResultHtml(it, words, latest) {
  const q = it.q;
  const question = plainText(q.question);
  const code = plainText(q.code);
  const inCode = words.some((w) => !question.toLowerCase().includes(w) && code.toLowerCase().includes(w));
  const no = itemsFor(it.topic, q.subtopic).indexOf(it) + 1;
  const g = latest[it.key];
  return `
    <div class="card result">
      <div class="qhead">
        <span class="tag">${esc(TYPE_LABEL[q.type] || q.type)}</span>
        ${LEVEL_LABEL[q.level] ? `<span class="tag level">${LEVEL_LABEL[q.level]}</span>` : ''}
        <span class="spacer"></span>
        ${g ? scoreChip(g.score) : state.answers[it.key]?.text?.trim() ? '<span class="badge in_progress">има отговор</span>' : ''}
      </div>
      <a href="#/topic/${enc(it.topic.id)}/${enc(q.subtopic)}/${enc(q.id)}">${excerpt(question, words)}</a>
      ${inCode ? `<div class="small" style="margin-top:4px"><code>${excerpt(code, words)}</code></div>` : ''}
      <div class="small muted" style="margin-top:4px">${it.topic.number != null ? `${esc(it.topic.number)}. ` : ''}${esc(it.topic.title)} › ${esc(it.subtopic?.title || '')} · въпрос ${no}</div>
    </div>`;
}

function renderSearch() {
  const options = (labels, selected) => Object.entries(labels).map(([v, l]) => `<option value="${v}" ${v === selected ? 'selected' : ''}>${esc(l)}</option>`).join('');
  $app.innerHTML = `
    <h1>Търсене</h1>
    <form class="card filters" role="search">
      <label class="word">Дума във въпроса или кода
        <input type="search" name="word" value="${esc(searchFilter.word)}" placeholder="напр. enum, hashCode, изключение" autocomplete="off" spellcheck="false"></label>
      <label>Тип<select name="type"><option value="">Всички типове</option>${options(TYPE_LABEL, searchFilter.type)}</select></label>
      <label>Ниво<select name="level"><option value="">Всички нива</option>${options({ ...LEVEL_LABEL, none: 'Без ниво (теми 0–3)' }, searchFilter.level)}</select></label>
      <button type="button" data-act="clear-filters">Изчисти</button>
    </form>
    <p class="muted" data-role="count" role="status"></p>
    <div data-role="results"></div>`;
  const form = $app.querySelector('form');
  const show = () => {
    for (const name of Object.keys(searchFilter)) searchFilter[name] = form.elements[name].value;
    const { items, words } = searchQuestions(searchFilter);
    const latest = Core.latestGrades(state);
    $app.querySelector('[data-role="count"]').textContent = items.length ? `Намерени: ${plural(items.length, 'въпрос', 'въпроса')} от ${BY_KEY.size}` : 'Няма въпроси с тези филтри. Опитайте с по-кратка дума или махнете някой филтър.';
    $app.querySelector('[data-role="results"]').innerHTML = items.map((it) => searchResultHtml(it, words, latest)).join('');
  };
  form.addEventListener('input', show);
  form.addEventListener('submit', (e) => e.preventDefault());
  $app.querySelector('[data-act="clear-filters"]').addEventListener('click', () => {
    for (const name of Object.keys(searchFilter)) form.elements[name].value = '';
    show();
    form.elements.word.focus();
  });
  show();
}

// ---------- extra theory: topics -> subtopics -> notes ----------

// Topics that have notes, each with its parts in lecture order. Notes whose topic or subtopic no longer
// exists go to "general" / "whole topic", so nothing disappears.
function theoryTree() {
  const notes = Core.theoryNotes(state);
  const known = new Set(TOPICS.map((t) => t.id));
  const build = (id, title, subtopics, own) => {
    const subs = new Set(subtopics.map((s) => s.id));
    const parts = subtopics.map((s) => ({ id: s.id, title: s.title, notes: own.filter((n) => n.subtopicId === s.id) }));
    parts.push({ id: 'all', title: id === 'general' ? 'Общи бележки' : 'За цялата тема', notes: own.filter((n) => !subs.has(n.subtopicId)) });
    return { id, title, notes: own, parts: parts.filter((p) => p.notes.length) };
  };
  return [
    ...TOPICS.map((t) => build(t.id, `${t.number != null ? `${t.number}. ` : ''}${t.title}`, t.subtopics || [], notes.filter((n) => n.topicId === t.id))),
    build('general', 'Общи', [], notes.filter((n) => !known.has(n.topicId))),
  ].filter((t) => t.notes.length);
}

const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;

function kindTags(notes) {
  return Object.entries(KIND_LABEL)
    .map(([k, label]) => [k, label, notes.filter((n) => n.kind === k).length])
    .filter(([, , n]) => n)
    .map(([k, label, n]) => `<span class="kind ${k}">${label} · ${n}</span>`)
    .join(' ');
}

function renderTheory(topicId, partId) {
  const tree = theoryTree();
  if (!topicId) {
    $app.innerHTML = `
      <h1>Допълнителна теория</h1>
      <p class="muted">Обобщения, липсваща теория и обяснени капани от оценителя, според грешките ви. Добавят се автоматично при импорт на оценки.</p>
      ${tree.length ? `<div class="grid">${tree.map((t) => `
        <a class="card" href="#/theory/${enc(t.id)}">
          <div class="card-title">${esc(t.title)}</div>
          <div class="muted small">${plural(t.parts.length, 'част', 'части')} · ${plural(t.notes.length, 'бележка', 'бележки')}</div>
          <div>${kindTags(t.notes)}</div>
        </a>`).join('')}</div>`
        : '<div class="msg info">Още няма бележки. Експортирайте отговори, дайте файла на оценителя и импортирайте отговора му — бележките ще се появят тук.</div>'}`;
    return;
  }
  const t = tree.find((x) => x.id === topicId);
  if (!t) return notFound();
  if (!partId) {
    $app.innerHTML = `
      <div class="crumbs"><a href="#/theory">Допълнителна теория</a> ›</div>
      <h1>${esc(t.title)}</h1>
      ${t.parts.map((p, i) => `
        <a class="card row" href="#/theory/${enc(t.id)}/${enc(p.id)}" style="color:inherit">
          <div style="flex:1;min-width:220px">
            <div class="card-title">${i + 1}. ${esc(p.title)}</div>
            <div class="muted small">${plural(p.notes.length, 'бележка', 'бележки')}</div>
          </div>
          <div>${kindTags(p.notes)}</div>
        </a>`).join('')}`;
    return;
  }
  const p = t.parts.find((x) => x.id === partId);
  if (!p) return notFound();
  const latest = Core.latestGrades(state);
  const isSubtopic = TOPICS.some((x) => x.id === t.id && (x.subtopics || []).some((s) => s.id === p.id));
  $app.innerHTML = `
    <div class="crumbs"><a href="#/theory">Допълнителна теория</a> › <a href="#/theory/${enc(t.id)}">${esc(t.title)}</a> ›</div>
    <h1>${esc(p.title)}</h1>
    ${isSubtopic ? `<p class="small"><a href="#/topic/${enc(t.id)}/${enc(p.id)}">Към въпросите от подтемата</a></p>` : ''}
    ${p.notes.map((n, i) => noteHtml(n, i, latest)).join('')}`;
}

function noteHtml(n, i, latest) {
  const links = (n.keys || []).map((k) => BY_KEY.get(k)).filter(Boolean).map((it) => {
    const no = itemsFor(it.topic, it.q.subtopic).indexOf(it) + 1;
    const text = it.q.question.replace(/`/g, '').replace(/\s+/g, ' ').trim();
    return `<li><a href="#/topic/${enc(it.topic.id)}/${enc(it.q.subtopic)}/${enc(it.q.id)}">Въпрос ${no}: ${esc(text.length > 90 ? `${text.slice(0, 90)}…` : text)}</a> ${latest[it.key] ? scoreChip(latest[it.key].score) : ''}</li>`;
  });
  return `
    <div class="card note ${esc(n.kind)}">
      <div class="qhead">
        <span class="qnum">${i + 1}.</span>
        <span class="kind ${esc(n.kind)}">${esc(KIND_LABEL[n.kind] || n.kind)}</span>
        <span class="spacer"></span>
        <span class="small muted">${fmtDate(n.imported_at)}</span>
      </div>
      <div class="card-title">${md(n.title)}</div>
      <div class="qtext">${md(n.text)}</div>
      ${links.length ? `<div class="small muted">Свързани въпроси:</div><ul class="small note-links">${links.join('')}</ul>` : ''}
    </div>`;
}

function renderBackup(flash) {
  const nAns = Object.values(state.answers).filter((a) => a.text?.trim()).length;
  $app.innerHTML = `
    <h1>Резервно копие</h1>
    <div id="flash">${flash ? `<div class="msg ${flash.startsWith('Грешка') ? 'error' : 'ok'}">${esc(flash)}</div>` : ''}</div>
    <div class="card">
      <p>Съхранени: <b>${nAns}</b> отговора, <b>${state.grades.length}</b> импорта на оценки, <b>${Object.keys(state.exports).length}</b> експорта.</p>
      <p class="small muted">${serverMode ? 'Сайтът е стартиран с npm start: прогресът се пише и в data/answers.json, data/grades.json, data/exports.json.' : 'Сайтът е отворен като файл: прогресът е само в localStorage на този браузър. Изтриването на данните на браузъра ще го изтрие — сваляйте резервно копие редовно.'}</p>
      <div class="toolbar">
        <button class="primary" data-act="download">Свали резервно копие (.json)</button>
        <label class="small">Възстанови от файл: <input type="file" accept=".json,application/json" data-act="restore"></label>
      </div>
      <p class="small muted">Възстановяването СЛИВА файла с текущия прогрес — нищо не се изтрива (по-новият отговор печели, по-старият отива в историята).</p>
    </div>`;
  $app.querySelector('[data-act="download"]').addEventListener('click', () => {
    flushAll();
    const blob = JSON.stringify({ kind: 'java-exam-trainer-backup', saved_at: new Date().toISOString(), state }, null, 2);
    download(`java-trainer-backup-${new Date().toISOString().slice(0, 10)}.json`, blob);
  });
  $app.querySelector('[data-act="restore"]').addEventListener('change', async (e) => {
    const file = e.target.files[0];
    if (!file) return;
    try {
      const data = JSON.parse(await file.text());
      if (data.kind !== 'java-exam-trainer-backup' || !data.state) throw new Error('това не е резервно копие от този сайт');
      state = Core.mergeStates(state, data.state);
      persist();
      renderBackup(`Слято резервно копие от ${fmtDate(data.saved_at)}.`);
    } catch (err) {
      renderBackup(`Грешка: файлът не може да се възстанови — ${err.message}.`);
    }
  });
}

function notFound() {
  $app.innerHTML = '<div class="msg error">Няма такава страница.</div><p><a href="#/">Към темите</a></p>';
}

// ============================================================================
// Minecraft background: the logo button turns it on/off; every "on" shows the next picture.
// A display preference only, so it is stored apart from the progress and is not in backups.
// ============================================================================

const MC_KEY = 'java-exam-trainer-minecraft';
const MC_PICTURES = 3; // app/img/minecraft-1..3.webp, classes mc-1..3 in style.css

function initMinecraft() {
  const btn = document.getElementById('mc-toggle');
  let mc = { on: false, picture: 0 };
  try {
    const saved = JSON.parse(localStorage.getItem(MC_KEY));
    if (saved) mc = { on: saved.on === true, picture: Number(saved.picture) || 0 };
  } catch {
    /* unreadable or blocked: start with the background off */
  }
  const apply = () => {
    const root = document.documentElement;
    root.classList.toggle('mc', mc.on);
    for (let i = 1; i <= MC_PICTURES; i++) root.classList.toggle(`mc-${i}`, mc.on && i === mc.picture);
    btn.setAttribute('aria-pressed', String(mc.on));
  };
  btn.addEventListener('click', () => {
    mc = mc.on ? { ...mc, on: false } : { on: true, picture: (mc.picture % MC_PICTURES) + 1 };
    apply();
    try {
      localStorage.setItem(MC_KEY, JSON.stringify(mc));
    } catch {
      /* not remembered, still works for this visit */
    }
  });
  apply();
}
initMinecraft();

// ============================================================================
// Router
// ============================================================================

function route() {
  flushAll();
  const parts = location.hash.replace(/^#\/?/, '').split('/').filter(Boolean).map(decodeURIComponent);
  startPageTimer(parts.slice(0, 3).join('/'));
  if (parts[0] === 'topic' && parts[2]) renderSubtopic(parts[1], parts[2], parts[3]);
  else if (parts[0] === 'topic' && parts[1]) renderTopic(parts[1]);
  else if (parts[0] === 'search') renderSearch();
  else if (parts[0] === 'weak') renderWeak();
  else if (parts[0] === 'theory') renderTheory(parts[1], parts[2]);
  else if (parts[0] === 'backup') renderBackup();
  else renderTopics();
  if (!parts[3]) window.scrollTo(0, 0);
}

window.addEventListener('hashchange', route);
window.addEventListener('storage', (e) => {
  // another tab changed progress: reload state so tabs don't overwrite each other's view
  if (e.key === LS_KEY) {
    state = loadLocal();
    if (!document.activeElement || document.activeElement.tagName !== 'TEXTAREA') route();
  }
});

initStorage().then(route);
