// Tests for app/core.js (export, import validation, colors, outdated detection, merge).
// Run: npm test   (does not touch any progress data)
'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const Core = require('../app/core.js');

const ROOT = path.resolve(__dirname, '..');
const sandbox = { window: {} };
vm.runInNewContext(fs.readFileSync(path.join(ROOT, 'data', 'topics.js'), 'utf8'), sandbox);
const TOPICS = sandbox.window.TOPICS;
const BY_KEY = Core.indexTopics(TOPICS);
const demo = TOPICS.find((t) => t.id === '00-demo');
const items = demo.questions.map((q) => BY_KEY.get(`00-demo/${q.id}`));
const KEYS = items.map((i) => i.key);

let failed = 0;
function test(name, fn) {
  try {
    fn();
    console.log(`  ok    ${name}`);
  } catch (e) {
    failed++;
    console.log(`  FAIL  ${name}\n        ${String(e.message).split('\n').join('\n        ')}`);
  }
}

// a fresh export with two answered questions and one unanswered
function setup() {
  const state = Core.emptyState();
  state.answers['00-demo/q01'] = { text: 'Enum наследява java.lang.Enum и е final.', updated_at: '2026-12-18T10:00:00Z', history: [] };
  state.answers['00-demo/q03'] = { text: 'public enum Operation { PLUS, MINUS, TIMES; }', updated_at: '2026-12-18T10:01:00Z', history: [] };
  const exportId = Core.makeExportId(new Date('2026-12-18T10:05:00Z'), '00-demo', 'enum-basics');
  const { markdown, record } = Core.buildExport({ items, answers: state.answers, exportId, title: 'Демо › enum', scope: {} });
  state.exports[exportId] = record;
  return { state, exportId, markdown, ctx: { byKey: BY_KEY, exports: state.exports, expectedKeys: KEYS, scopeTitle: 'Демо › enum' } };
}

const reply = (exportId, grades, extra = {}) => JSON.stringify({ format: Core.FORMAT, export_id: exportId, grades, ...extra }, null, 2);

console.log('Export');
test('grader instructions are embedded verbatim from CLAUDE.md', () => {
  if (!fs.existsSync(path.join(ROOT, 'CLAUDE.md'))) return; // not in the public repository
  const claude = fs.readFileSync(path.join(ROOT, 'CLAUDE.md'), 'utf8').replace(/\r\n/g, '\n');
  const m = /GRADER INSTRUCTIONS[^\n]*\n"""\n([\s\S]*?)\n"""/.exec(claude);
  assert.ok(m, 'instruction block not found in CLAUDE.md');
  assert.strictEqual(Core.GRADER_INSTRUCTIONS, m[1]);
});
test('export starts with instructions and contains export_id, every id, reference answers and answers', () => {
  const { markdown, exportId } = setup();
  assert.ok(markdown.startsWith('# GRADER INSTRUCTIONS\n\nYou are a strict but fair Java exam grader.'));
  assert.ok(markdown.includes(`export_id: \`${exportId}\``));
  for (const it of items) {
    assert.ok(markdown.includes(`## Question id: \`${it.key}\``), it.key);
    assert.ok(markdown.includes(it.q.reference_answer.slice(0, 60)), `reference for ${it.key}`);
    assert.ok(markdown.includes(it.q.grading_notes.slice(0, 60)), `grading_notes for ${it.key}`);
  }
  assert.ok(markdown.includes('(no answer)'), 'unanswered q02 must say (no answer)');
  assert.ok(markdown.includes('Enum наследява java.lang.Enum'));
  // the reference answer of q03 contains ```java; the student-answer fence must not collide with it
  assert.ok(markdown.includes('````java\npublic enum Operation { PLUS, MINUS, TIMES; }\n````') || markdown.includes('```java\npublic enum Operation { PLUS, MINUS, TIMES; }\n```'));
});

console.log('\nImport: good replies');
test('fenced JSON with chatty text around it is accepted', () => {
  const { exportId, ctx } = setup();
  const raw = `Ето оценките:\n\n\`\`\`json\n${reply(exportId, KEYS.map((id, i) => ({ id, score: [90, 0, 45][i], comment: 'Коментар.' })))}\n\`\`\`\n\nУспех!`;
  const v = Core.validateImport(raw, ctx);
  assert.ok(!v.fatal, v.fatal);
  assert.deepStrictEqual(v.errors, []);
  assert.deepStrictEqual(v.warnings, []);
  assert.deepStrictEqual(v.valid.map((x) => x.score), [90, 0, 45]);
});
test('bare JSON, trailing commas and smart quotes are forgiven', () => {
  const { exportId, ctx } = setup();
  const raw = `{ “format”: “${Core.FORMAT}”, “export_id”: “${exportId}”, “grades”: [ { “id”: “00-demo/q01”, “score”: 70, “comment”: “ок” }, ], }`;
  const v = Core.validateImport(raw, ctx);
  assert.ok(!v.fatal, v.fatal);
  assert.strictEqual(v.valid.length, 1);
});

test('Bulgarian „…“ quotes inside comments are kept, not turned into JSON quotes', () => {
  const { exportId, ctx } = setup();
  const v = Core.validateImport(reply(exportId, [{ id: '00-demo/q01', score: 40, comment: 'Не е „2^15 sign“, а -2^15 … 2^15-1. Запомни: “асиметрично”.' }]), ctx);
  assert.ok(!v.fatal, v.fatal);
  assert.strictEqual(v.valid[0].comment, 'Не е „2^15 sign“, а -2^15 … 2^15-1. Запомни: “асиметрично”.');
});
test('the example reply in GRADER_PROMPT.md is accepted by the importer', () => {
  const md = fs.readFileSync(path.join(ROOT, 'GRADER_PROMPT.md'), 'utf8').replace(/\r\n/g, '\n');
  const block = /```json\n[\s\S]*?\n```/.exec(md)[0];
  const data = JSON.parse(/```json\n([\s\S]*?)\n```/.exec(block)[1]);
  const exportsMap = { [data.export_id]: { export_id: data.export_id, title: 't', keys: data.grades.map((g) => g.id), hashes: {} } };
  const v = Core.validateImport('Ето оценките:\n' + block, { byKey: BY_KEY, exports: exportsMap, expectedKeys: exportsMap[data.export_id].keys, scopeTitle: 't' });
  assert.ok(!v.fatal, v.fatal);
  assert.deepStrictEqual(v.errors, []);
  assert.deepStrictEqual(v.warnings, []);
  assert.strictEqual(v.valid.length, data.grades.length);
  assert.strictEqual(v.theory.length, data.theory.length);
});

console.log('\nImport: bad replies');
test('malformed (truncated) JSON is a fatal error in Bulgarian', () => {
  const { exportId, ctx } = setup();
  const full = reply(exportId, KEYS.map((id) => ({ id, score: 50, comment: 'x' })));
  const v = Core.validateImport('```json\n' + full.slice(0, full.length - 40) + '\n```', ctx);
  assert.ok(v.fatal && /не може да се разчете/.test(v.fatal), v.fatal);
  assert.strictEqual(v.valid.length, 0);
});
test('text with no JSON at all is a fatal error', () => {
  const v = Core.validateImport('Съжалявам, не мога да оценя това.', setup().ctx);
  assert.ok(/няма JSON обект/.test(v.fatal), v.fatal);
});
test('empty paste is a fatal error', () => {
  assert.ok(/празно/.test(Core.validateImport('   ', setup().ctx).fatal));
});
test('missing "grades" array is fatal', () => {
  assert.ok(/"grades"/.test(Core.validateImport('{"format":"java-trainer-grades-v1"}', setup().ctx).fatal));
});
test('missing question id is reported (warning) and the rest is importable', () => {
  const { exportId, ctx } = setup();
  const v = Core.validateImport(reply(exportId, [{ id: '00-demo/q01', score: 88, comment: 'a' }, { id: '00-demo/q03', score: 20, comment: 'b' }]), ctx);
  assert.deepStrictEqual(v.errors, []);
  assert.strictEqual(v.valid.length, 2);
  assert.ok(v.warnings.some((w) => /Липсват оценки за 1 въпрос\(а\): 00-demo\/q02/.test(w)), v.warnings.join('\n'));
});
test('unknown id, duplicate id, fractional/out-of-range/string scores and no id are each an error', () => {
  const { exportId, ctx } = setup();
  const v = Core.validateImport(
    reply(exportId, [
      { id: '00-demo/q01', score: 80, comment: 'ok' },
      { id: '00-demo/q99', score: 50, comment: 'unknown' },
      { id: '00-demo/q01', score: 10, comment: 'dup' },
      { id: '00-demo/q02', score: 72.5, comment: 'frac' },
      { id: '00-demo/q03', score: '85', comment: 'string' },
      { score: 40, comment: 'no id' },
    ]),
    ctx
  );
  assert.strictEqual(v.valid.length, 1);
  assert.strictEqual(v.errors.length, 5, v.errors.join('\n'));
  assert.ok(v.errors.some((e) => /непознат id "00-demo\/q99"/.test(e)));
  assert.ok(v.errors.some((e) => /се повтаря/.test(e)));
  assert.ok(v.errors.some((e) => /цяло число от 0 до 100, а е 72.5/.test(e)));
  assert.ok(v.errors.some((e) => /а е "85"/.test(e)));
  assert.ok(v.errors.some((e) => /липсва "id"/.test(e)));
  // q02 and q03 were invalid, so they are reported as missing too? No: they are in errors, not silently missing
  assert.ok(!v.warnings.some((w) => /Липсват оценки/.test(w)), v.warnings.join('\n'));
});
test('score 101 and -1 are rejected', () => {
  const { exportId, ctx } = setup();
  const v = Core.validateImport(reply(exportId, [{ id: '00-demo/q01', score: 101, comment: 'a' }, { id: '00-demo/q02', score: -1, comment: 'b' }]), ctx);
  assert.strictEqual(v.errors.length, 2);
});
test('bare id "q02" is mapped to the only match in scope (with a warning)', () => {
  const { exportId, ctx } = setup();
  const v = Core.validateImport(reply(exportId, [{ id: 'q02', score: 60, comment: 'c' }]), ctx);
  assert.strictEqual(v.valid[0].key, '00-demo/q02');
  assert.ok(v.warnings.some((w) => /приемам го като "00-demo\/q02"/.test(w)));
});
test('wrong format string, missing export_id and unknown export_id are warnings, not errors', () => {
  const { ctx } = setup();
  const g = [{ id: '00-demo/q01', score: 50, comment: 'x' }];
  let v = Core.validateImport(JSON.stringify({ format: 'other-v9', export_id: 'nope', grades: g }), ctx);
  assert.ok(v.warnings.some((w) => /"format" е "other-v9"/.test(w)));
  assert.ok(v.warnings.some((w) => /export_id "nope" не е намерен/.test(w)));
  v = Core.validateImport(JSON.stringify({ grades: g }), ctx);
  assert.ok(v.warnings.some((w) => /Липсва поле "format"/.test(w)));
  assert.ok(v.warnings.some((w) => /Липсва "export_id"/.test(w)));
  assert.strictEqual(v.valid.length, 1);
});
test('export_id of another subtopic warns but still imports by id', () => {
  const { exportId, ctx } = setup();
  const v = Core.validateImport(reply(exportId, [{ id: '00-demo/q01', score: 50, comment: 'x' }]), { ...ctx, expectedKeys: ['99-other/q01'], scopeTitle: 'Друга' });
  assert.ok(v.warnings.some((w) => /за друг експорт/.test(w)), v.warnings.join('\n'));
  assert.strictEqual(v.valid.length, 1);
});

console.log('\nExtra theory notes');
const G = [{ id: '00-demo/q01', score: 50, comment: 'x' }, { id: '00-demo/q02', score: 50, comment: 'x' }, { id: '00-demo/q03', score: 50, comment: 'x' }];
test('notes are imported and placed by their first question; code fences inside the JSON survive', () => {
  const { exportId, ctx } = setup();
  const text = 'Enum е final.\n```java\nenum A { X }\n```\nЗапомни.';
  const v = Core.validateImport('```json\n' + reply(exportId, G, { theory: [{ kind: 'trap', title: 'Капан', text, questions: ['00-demo/q02', 'q03'] }] }) + '\n```', ctx);
  assert.ok(!v.fatal, v.fatal);
  assert.deepStrictEqual([v.errors, v.warnings], [[], []]);
  assert.deepStrictEqual(v.theory, [{ kind: 'trap', title: 'Капан', text, keys: ['00-demo/q02', '00-demo/q03'], topicId: '00-demo', subtopicId: demo.questions[1].subtopic }]);
});
test('replies without "theory" still import; bad notes are reported and never block the grades', () => {
  const { exportId, ctx } = setup();
  assert.deepStrictEqual(Core.validateImport(reply(exportId, G), ctx).theory, []);
  const v = Core.validateImport(reply(exportId, G, { theory: [{ kind: 'trap', title: 'без текст' }, { kind: 'друго', text: 'т', questions: ['q77'] }, null] }), ctx);
  assert.strictEqual(v.valid.length, 3);
  assert.strictEqual(v.errors.length, 2, v.errors.join('\n'));
  assert.ok(v.warnings.some((w) => /непознат вид/.test(w)) && v.warnings.some((w) => /непознат въпрос "q77"/.test(w)));
  assert.strictEqual(v.theory[0].kind, 'theory');
  assert.strictEqual(v.theory[0].topicId, '00-demo');
  assert.ok(Core.validateImport(reply(exportId, G, { theory: 'x' }), ctx).errors.some((e) => /"theory" не е масив/.test(e)));
});
test('a note without questions from a multi-topic export goes to "general"', () => {
  const { ctx } = setup();
  const other = [...BY_KEY.keys()].find((k) => !k.startsWith('00-demo/'));
  const v = Core.validateImport(JSON.stringify({ format: Core.FORMAT, grades: G, theory: [{ kind: 'summary', title: 'т', text: 'т' }] }), { ...ctx, expectedKeys: [KEYS[0], other] });
  assert.strictEqual(v.theory[0].topicId, 'general');
});
test('theoryNotes: newest first, the same note imported twice is listed once, merge keeps notes', () => {
  const n = (title) => ({ kind: 'theory', title, text: 't', keys: [], topicId: '00-demo', subtopicId: 'all' });
  const a = { grades: [{ id: 'g1', imported_at: '1', entries: [], theory: [n('A')] }] };
  const b = { grades: [{ id: 'g2', imported_at: '2', entries: [], theory: [n('A'), n('B')] }, { id: 'g0', imported_at: '0', entries: [] }] };
  const notes = Core.theoryNotes(Core.mergeStates(a, b));
  assert.deepStrictEqual(notes.map((x) => x.title), ['A', 'B']);
  assert.strictEqual(notes[0].imported_at, '2');
});

console.log('\nDisplay rules');
test('color bands: 0-29 red, 30-59 orange, 60-84 yellow, 85-100 green, with labels', () => {
  const c = (s) => Core.band(s).cls;
  assert.deepStrictEqual([0, 29, 30, 59, 60, 84, 85, 100].map(c), ['red', 'red', 'orange', 'orange', 'yellow', 'yellow', 'green', 'green']);
  assert.strictEqual(Core.band(null).cls, 'none');
  for (const s of [0, 30, 60, 85]) assert.ok(Core.band(s).label);
});
test('grade becomes "outdated" when the answer changes after export', () => {
  const { state, exportId, ctx } = setup();
  const v = Core.validateImport(reply(exportId, [{ id: '00-demo/q01', score: 50, comment: 'x' }]), ctx);
  state.grades.push({ id: 'imp-1', imported_at: '2026-12-18T11:00:00Z', export_id: exportId, entries: v.valid.map((e) => ({ ...e, answer_hash: v.export.hashes[e.key] })) });
  assert.strictEqual(Core.latestGrades(state)['00-demo/q01'].outdated, false);
  state.answers['00-demo/q01'].text += ' Може да имплементира интерфейси.';
  assert.strictEqual(Core.latestGrades(state)['00-demo/q01'].outdated, true);
});
test('edited between export and import -> outdated immediately after import', () => {
  const { state, exportId, ctx } = setup();
  state.answers['00-demo/q03'].text = 'нов текст';
  const v = Core.validateImport(reply(exportId, [{ id: '00-demo/q03', score: 30, comment: 'x' }]), ctx);
  state.grades.push({ id: 'imp-2', imported_at: '2026-12-18T11:00:00Z', export_id: exportId, entries: v.valid.map((e) => ({ ...e, answer_hash: v.export.hashes[e.key] })) });
  assert.strictEqual(Core.latestGrades(state)['00-demo/q03'].outdated, true);
});

console.log('\nState merge');
test('merge keeps newer answer, archives the older one, unions grades and exports', () => {
  const a = { answers: { k: { text: 'old', updated_at: '2026-01-01', history: [] } }, grades: [{ id: 'g1', imported_at: '1' }], exports: { e1: {} } };
  const b = { answers: { k: { text: 'new', updated_at: '2026-02-01', history: [] } }, grades: [{ id: 'g2', imported_at: '2' }, { id: 'g1', imported_at: '1' }], exports: { e2: {} } };
  const m = Core.mergeStates(a, b);
  assert.strictEqual(m.answers.k.text, 'new');
  assert.ok(m.answers.k.history.some((h) => h.text === 'old'));
  assert.deepStrictEqual(m.grades.map((g) => g.id), ['g1', 'g2']);
  assert.deepStrictEqual(Object.keys(m.exports).sort(), ['e1', 'e2']);
});

console.log(failed ? `\n${failed} test(s) failed.` : '\nAll tests passed.');
process.exit(failed ? 1 : 0);
