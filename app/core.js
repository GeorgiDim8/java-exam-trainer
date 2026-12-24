// Pure logic shared by the page (window.Core) and by scripts/test-core.js (module.exports).
// No DOM, no network.
'use strict';

(function (root) {
  const FORMAT = 'java-trainer-grades-v1';

  // Verbatim from CLAUDE.md "GRADER INSTRUCTIONS". Do not edit without editing CLAUDE.md.
  const GRADER_INSTRUCTIONS = `You are a strict but fair Java exam grader. Grade every answer below against its reference_answer and
grading_notes. Give partial credit. A shallow answer without justification scores low. If a question
involves code and you can run code, compile and run it with javac/java before judging; otherwise reason
carefully. Reply with ONE JSON code block and nothing after it. Schema:
{
  "format": "java-trainer-grades-v1",
  "export_id": "<copy export_id from this file>",
  "grades": [
    { "id": "<question id>",
      "score": <integer 0-100>,
      "comment": "<2-4 sentences in Bulgarian: what is right, what is missing/wrong, one memory tip>" }
  ],
  "theory": [
    { "kind": "<summary | theory | trap>",
      "title": "<short title in Bulgarian>",
      "text": "<2-4 short sentences in Bulgarian, max 60 words; optionally one Java example of max 5 lines in a \`\`\`java fence>",
      "questions": ["<ids of the questions this note is about>"] }
  ]
}
Include every question id exactly once in "grades". Do not change ids. Do not add text outside the JSON block.
"theory" is extra study material based on the student's most common or most serious errors: "summary" = short
recap of a concept, "theory" = background that was missing, "trap" = why a tricky case misleads and how to spot it.
Write 1-3 notes per subtopic that has mistakes, merge similar errors into one note, do not repeat the
comments, and keep each note to questions of one subtopic. Use "theory": [] if there were no real mistakes.`;

  // ---------- scores ----------

  const BANDS = [
    { min: 85, cls: 'green', label: 'Отлично' },
    { min: 60, cls: 'yellow', label: 'Добре' },
    { min: 30, cls: 'orange', label: 'Слабо' },
    { min: 0, cls: 'red', label: 'Много слабо' },
  ];
  function band(score) {
    if (score == null || !Number.isFinite(score)) return { cls: 'none', label: 'Неоценен' };
    return BANDS.find((b) => score >= b.min);
  }

  // ---------- hashing (FNV-1a 32-bit; sync, works on file:// where crypto.subtle may be missing) ----------

  function hashText(text) {
    const s = String(text ?? '').replace(/\r\n/g, '\n').trim();
    let h = 0x811c9dc5;
    for (let i = 0; i < s.length; i++) {
      h ^= s.charCodeAt(i);
      h = Math.imul(h, 0x01000193);
    }
    return (h >>> 0).toString(16).padStart(8, '0');
  }

  // ---------- topics index ----------

  function keyOf(topic, q) {
    return `${topic.id}/${q.id}`;
  }

  function indexTopics(topics) {
    const byKey = new Map();
    for (const t of topics) {
      for (const q of t.questions || []) {
        const sub = (t.subtopics || []).find((s) => s.id === q.subtopic);
        byKey.set(keyOf(t, q), { key: keyOf(t, q), topic: t, subtopic: sub, q });
      }
    }
    return byKey;
  }

  // ---------- export ----------

  function fence(text, lang = '') {
    // pick a fence longer than any backtick run inside the text
    const longest = Math.max(2, ...(String(text).match(/`+/g) || []).map((m) => m.length));
    const f = '`'.repeat(longest + 1);
    return `${f}${lang}\n${text}\n${f}`;
  }

  function makeExportId(now, topicId, subtopicId) {
    const ts = now.toISOString().replace(/[:.]/g, '-');
    return `${ts}__${topicId}__${subtopicId}`;
  }

  /**
   * @param {object} p
   * @param {Array<{key, topic, subtopic, q}>} p.items  questions to export
   * @param {object} p.answers  state.answers
   * @param {string} p.exportId
   * @param {string} p.title    human title of the scope
   * @returns {{ markdown: string, record: object }}
   */
  function buildExport({ items, answers, exportId, title, scope, now = new Date() }) {
    const hashes = {};
    const parts = [];
    parts.push('# GRADER INSTRUCTIONS', '', GRADER_INSTRUCTIONS, '');
    parts.push('---', '', `export_id: \`${exportId}\``, '', `Обхват: ${title}`, `Въпроси: ${items.length}`, `Дата: ${now.toISOString()}`, '');
    for (const it of items) {
      const text = (answers[it.key]?.text || '').trim();
      hashes[it.key] = hashText(text);
      const q = it.q;
      parts.push('---', '', `## Question id: \`${it.key}\``, '');
      parts.push(`- type: ${q.type}`, `- points: ${q.points}`, `- difficulty: ${q.difficulty ?? '-'}`, `- subtopic: ${it.subtopic ? it.subtopic.title : q.subtopic}`, `- lecture_ref: ${q.lecture_ref}`, '');
      parts.push('### Question', '', q.question, '');
      if (q.code) parts.push('### Code', '', fence(q.code, 'java'), '');
      parts.push('### reference_answer', '', q.reference_answer, '');
      parts.push('### grading_notes', '', q.grading_notes || '(none)', '');
      parts.push('### Student answer', '', text ? fence(text, q.type === 'write_code' || q.answer_format === 'code' ? 'java' : 'text') : '(no answer)', '');
    }
    parts.push('---', '', `Reminder: reply with ONE JSON code block, "format": "${FORMAT}", "export_id": "${exportId}", one "grades" entry per id listed above, plus "theory" notes on the main errors.`, '');
    return {
      markdown: parts.join('\n'),
      record: { export_id: exportId, created_at: now.toISOString(), title, scope, keys: items.map((i) => i.key), hashes },
    };
  }

  // ---------- import ----------

  function tryParse(s) {
    const attempts = [s, s.replace(/,\s*([}\]])/g, '$1')]; // forgive trailing commas
    let err;
    for (const a of attempts) {
      try {
        return { value: JSON.parse(a) };
      } catch (e) {
        err = err || e;
      }
    }
    return { error: err };
  }

  // Extract the grader's JSON object from a pasted reply: fenced or not, with stray text around it.
  function extractJson(raw) {
    const s = String(raw ?? '').replace(/^\uFEFF/, '').trim();
    if (!s) return { error: 'Полето е празно. Поставете отговора на оценителя.' };
    const first = extractFrom(s);
    if (first.value) return first;
    // Fallback: some chat UIs turn the JSON's own quotes into “smart quotes”. Only try this after the
    // text as pasted failed, because Bulgarian comments legitimately contain „…“ inside strings.
    const normalized = s.replace(/[\u201C\u201D\u201E]/g, '"');
    if (normalized !== s) {
      const second = extractFrom(normalized);
      if (second.value) return second;
    }
    return first;
  }

  function extractFrom(s) {
    const candidates = [];
    for (const m of s.matchAll(/(`{3,})[ \t]*(?:json|JSON)?[ \t]*\r?\n([\s\S]*?)\1/g)) candidates.push(m[2]);
    const a = s.indexOf('{');
    const b = s.lastIndexOf('}');
    if (a !== -1 && b > a) candidates.push(s.slice(a, b + 1));
    candidates.push(s);

    let firstError = null;
    for (const c of candidates) {
      const r = tryParse(c.trim());
      if (r.value && typeof r.value === 'object' && !Array.isArray(r.value)) return { value: r.value };
      if (r.error && !firstError) firstError = r.error;
    }
    if (a === -1) return { error: 'В поставения текст няма JSON обект (не намирам „{"). Поставете целия отговор на оценителя, включително блока ```json.' };
    return {
      error: `Намерих нещо, което прилича на JSON, но не може да се разчете: ${firstError ? firstError.message : 'неизвестна грешка'}. Вероятно отговорът е отрязан или има синтактична грешка — помолете оценителя да върне само валиден JSON блок.`,
    };
  }

  /**
   * Validates a pasted reply. Never drops anything silently: every skipped entry appears in `errors`.
   * @param {string} raw pasted text
   * @param {object} ctx { byKey: Map from indexTopics, exports: state.exports, expectedKeys?: string[] (current page scope), scopeTitle? }
   * @returns {{ fatal?: string, errors: string[], warnings: string[], valid: Array<{key, score, comment}>, theory: Array<{kind, title, text, keys, topicId, subtopicId}>, export: object|null, expectedKeys: string[] }}
   */
  function validateImport(raw, ctx) {
    const res = { errors: [], warnings: [], valid: [], theory: [], export: null, expectedKeys: [] };
    const parsed = extractJson(raw);
    if (parsed.error) return { ...res, fatal: parsed.error };
    const data = parsed.value;

    if (data.format === undefined) res.warnings.push(`Липсва поле "format" (очаквах "${FORMAT}"). Продължавам, защото структурата изглежда правилна.`);
    else if (data.format !== FORMAT) res.warnings.push(`Полето "format" е "${data.format}", а очаквах "${FORMAT}". Продължавам, но проверете дали това е правилният отговор.`);

    if (!Array.isArray(data.grades)) {
      return { ...res, fatal: 'В JSON-а няма масив "grades". Без него няма какво да импортирам. Помолете оценителя да спази схемата от експорта.' };
    }
    if (!data.grades.length) return { ...res, fatal: 'Масивът "grades" е празен — няма оценки за импортиране.' };

    // export_id
    const exp = data.export_id ? ctx.exports[data.export_id] : null;
    if (!data.export_id) {
      res.warnings.push('Липсва "export_id". Не мога да проверя дали сте редактирали отговорите след експорта — оценките ще се сравняват с текущите ви отговори.');
    } else if (!exp) {
      res.warnings.push(`export_id "${data.export_id}" не е намерен в този браузър/компютър. Импортирам по id-тата на въпросите; оценките ще се сравняват с текущите ви отговори.`);
    } else {
      res.export = exp;
      if (ctx.expectedKeys && ctx.expectedKeys.length) {
        const here = new Set(ctx.expectedKeys);
        if (!exp.keys.some((k) => here.has(k))) {
          res.warnings.push(`Този отговор е за друг експорт („${exp.title}"), не за текущата страница („${ctx.scopeTitle}"). Ще импортирам оценките към техните въпроси.`);
        } else if (exp.keys.length !== ctx.expectedKeys.length || !exp.keys.every((k) => here.has(k))) {
          res.warnings.push(`Експортът „${exp.title}" не съвпада точно с текущата страница („${ctx.scopeTitle}").`);
        }
      }
    }
    const expectedKeys = exp ? exp.keys : ctx.expectedKeys || [];
    res.expectedKeys = expectedKeys;

    const seen = new Map(); // key -> index of first occurrence
    data.grades.forEach((g, i) => {
      const where = `Запис №${i + 1}`;
      if (!g || typeof g !== 'object') {
        res.errors.push(`${where}: не е обект — пропуснат.`);
        return;
      }
      const id = typeof g.id === 'string' ? g.id.trim() : g.id;
      if (id === undefined || id === null || id === '') {
        res.errors.push(`${where}: липсва "id" — пропуснат.`);
        return;
      }
      let key = String(id);
      if (!ctx.byKey.has(key)) {
        // forgive a bare question id ("q01") when it is unambiguous within the expected scope
        const matches = expectedKeys.filter((k) => k.endsWith(`/${key}`));
        if (matches.length === 1) {
          res.warnings.push(`${where}: id "${key}" е без тема; приемам го като "${matches[0]}".`);
          key = matches[0];
        } else {
          res.errors.push(`${where}: непознат id "${key}" — няма такъв въпрос, пропуснат.`);
          return;
        }
      }
      if (seen.has(key)) {
        res.errors.push(`${where}: id "${key}" се повтаря (вече е в запис №${seen.get(key) + 1}) — вторият запис е пропуснат.`);
        return;
      }
      seen.set(key, i);
      const score = g.score;
      if (typeof score !== 'number' || !Number.isInteger(score) || score < 0 || score > 100) {
        res.errors.push(`${where} ("${key}"): оценката трябва да е цяло число от 0 до 100, а е ${JSON.stringify(score)} — пропуснат.`);
        return;
      }
      let comment = g.comment;
      if (typeof comment !== 'string' || !comment.trim()) {
        res.warnings.push(`${where} ("${key}"): няма коментар. Оценката се импортира без коментар.`);
        comment = '';
      }
      if (expectedKeys.length && !expectedKeys.includes(key)) {
        res.warnings.push(`${where}: "${key}" не е част от ${exp ? 'този експорт' : 'текущата страница'}, но е валиден въпрос — ще бъде импортиран.`);
      }
      res.valid.push({ key, score, comment: comment.trim() });
    });

    const got = new Set(res.valid.map((v) => v.key));
    const missing = expectedKeys.filter((k) => !got.has(k) && !seen.has(k));
    if (missing.length) {
      res.warnings.push(`Липсват оценки за ${missing.length} въпрос(а): ${missing.join(', ')}. Те остават без нова оценка — помолете оценителя да ги добави.`);
    }
    validateTheory(data.theory, res, ctx.byKey);
    return res;
  }

  // ---------- extra theory notes ----------

  const THEORY_KINDS = ['summary', 'theory', 'trap'];

  // Where a note with no usable question ids goes: the subtopic or topic the keys share, else "general".
  function commonPlace(keys, byKey) {
    const its = keys.map((k) => byKey.get(k)).filter(Boolean);
    const topics = new Set(its.map((i) => i.topic.id));
    if (topics.size !== 1) return { topicId: 'general', subtopicId: 'all' };
    const subs = new Set(its.map((i) => i.q.subtopic));
    return { topicId: its[0].topic.id, subtopicId: subs.size === 1 ? its[0].q.subtopic : 'all' };
  }

  // Validates data.theory (optional) into res.theory; every problem is reported in errors/warnings.
  function validateTheory(list, res, byKey) {
    if (list === undefined || list === null) return;
    if (!Array.isArray(list)) {
      res.errors.push('Полето "theory" не е масив — допълнителната теория е пропусната.');
      return;
    }
    list.forEach((n, i) => {
      const where = `Теория №${i + 1}`;
      if (!n || typeof n !== 'object') {
        res.errors.push(`${where}: не е обект — пропусната.`);
        return;
      }
      const text = typeof n.text === 'string' ? n.text.trim() : '';
      if (!text) {
        res.errors.push(`${where}: липсва "text" — пропусната.`);
        return;
      }
      let kind = String(n.kind ?? '').trim().toLowerCase();
      if (!THEORY_KINDS.includes(kind)) {
        res.warnings.push(`${where}: непознат вид ${JSON.stringify(n.kind ?? null)} (очаквах summary, theory или trap) — приемам я като "theory".`);
        kind = 'theory';
      }
      let title = typeof n.title === 'string' ? n.title.trim() : '';
      if (!title) {
        res.warnings.push(`${where}: няма заглавие.`);
        title = 'Без заглавие';
      }
      const keys = [];
      for (const raw of Array.isArray(n.questions) ? n.questions : n.questions ? [n.questions] : []) {
        const id = String(raw).trim();
        const matches = byKey.has(id) ? [id] : res.expectedKeys.filter((k) => k.endsWith(`/${id}`));
        if (matches.length !== 1) res.warnings.push(`${where} („${title}“): непознат въпрос "${id}" — връзката е пропусната.`);
        else if (!keys.includes(matches[0])) keys.push(matches[0]);
      }
      const place = commonPlace(keys.length ? [keys[0]] : res.expectedKeys, byKey);
      if (!keys.length) res.warnings.push(`${where} („${title}“): няма свързани въпроси — ще бъде поставена според обхвата на експорта.`);
      res.theory.push({ kind, title, text, keys, ...place });
    });
  }

  // All imported notes, newest import first; identical notes (same reply pasted twice) are shown once.
  function theoryNotes(state) {
    const seen = new Set();
    const out = [];
    for (const imp of state.grades.slice().reverse()) {
      for (const n of imp.theory || []) {
        const id = JSON.stringify([n.topicId, n.subtopicId, n.kind, n.title, n.text]);
        if (seen.has(id)) continue;
        seen.add(id);
        out.push({ ...n, imported_at: imp.imported_at });
      }
    }
    return out;
  }

  // ---------- state ----------

  function emptyState() {
    return { version: 1, answers: {}, grades: [], exports: {} };
  }

  function normalizeState(s) {
    const out = emptyState();
    if (!s || typeof s !== 'object') return out;
    if (s.answers && typeof s.answers === 'object') out.answers = s.answers;
    if (Array.isArray(s.grades)) out.grades = s.grades;
    if (s.exports && typeof s.exports === 'object') out.exports = s.exports;
    return out;
  }

  // Merge two states without losing anything: newer answer wins (older text kept in history),
  // grade imports and exports are unioned by id.
  function mergeStates(a, b) {
    a = normalizeState(a);
    b = normalizeState(b);
    const answers = { ...a.answers };
    for (const [k, v] of Object.entries(b.answers)) {
      const cur = answers[k];
      if (!cur) {
        answers[k] = v;
        continue;
      }
      const newer = (v.updated_at || '') > (cur.updated_at || '') ? v : cur;
      const older = newer === v ? cur : v;
      const hist = new Map();
      for (const h of [...(cur.history || []), ...(v.history || [])]) hist.set(`${h.archived_at}|${h.text}`, h);
      // keep the losing text too if it differs and is not already archived
      if (older.text && older.text.trim() && older.text !== newer.text && ![...hist.values()].some((h) => h.text === older.text)) {
        hist.set(`${older.updated_at}|${older.text}`, { text: older.text, archived_at: older.updated_at || '', reason: 'merge' });
      }
      answers[k] = { ...newer, history: [...hist.values()].sort((x, y) => (x.archived_at < y.archived_at ? -1 : 1)) };
    }
    const byId = new Map();
    for (const g of [...a.grades, ...b.grades]) if (g && g.id && !byId.has(g.id)) byId.set(g.id, g);
    const grades = [...byId.values()].sort((x, y) => (x.imported_at < y.imported_at ? -1 : 1));
    return { version: 1, answers, grades, exports: { ...b.exports, ...a.exports } };
  }

  // Latest grade per question key, with outdated flag against the current answer.
  function latestGrades(state) {
    const latest = {};
    for (const imp of state.grades) {
      for (const e of imp.entries || []) latest[e.key] = { ...e, imported_at: imp.imported_at, export_id: imp.export_id };
    }
    for (const [k, g] of Object.entries(latest)) {
      g.outdated = hashText(state.answers[k]?.text || '') !== g.answer_hash;
    }
    return latest;
  }

  const Core = { FORMAT, GRADER_INSTRUCTIONS, band, hashText, keyOf, indexTopics, buildExport, makeExportId, extractJson, validateImport, emptyState, normalizeState, mergeStates, latestGrades, theoryNotes };
  if (typeof module !== 'undefined' && module.exports) module.exports = Core;
  else root.Core = Core;
})(typeof window !== 'undefined' ? window : globalThis);
