// OPTIONAL tiny server (Node, no npm dependencies). The site works without it by opening index.html.
// What it adds: progress is also written to data/answers.json, data/grades.json, data/exports.json.
// It never calls any API or CLI. Listens on 127.0.0.1 only.
//   npm start            -> http://localhost:3000
//   PORT=4000 npm start  -> another port
// JET_DATA_DIR overrides where the three progress files live (used for testing only).
'use strict';

const http = require('http');
const fs = require('fs');
const path = require('path');

const ROOT = __dirname;
const PORT = Number(process.env.PORT || 3000);
const DATA = process.env.JET_DATA_DIR ? path.resolve(process.env.JET_DATA_DIR) : path.join(ROOT, 'data');
const FILES = {
  answers: path.join(DATA, 'answers.json'),
  grades: path.join(DATA, 'grades.json'),
  exports: path.join(DATA, 'exports.json'),
};
const EMPTY = { answers: {}, grades: [], exports: {} };

// Only these are served; everything else (CLAUDE.md, data/*.json progress files, ...) is not.
const STATIC = { '/': 'index.html', '/index.html': 'index.html', '/data/topics.js': 'data/topics.js' };
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.webp': 'image/webp' };

fs.mkdirSync(DATA, { recursive: true });

function readPart(name) {
  try {
    return JSON.parse(fs.readFileSync(FILES[name], 'utf8'));
  } catch (e) {
    if (e.code === 'ENOENT') return structuredClone(EMPTY[name]);
    throw new Error(`${path.basename(FILES[name])} is not valid JSON, refusing to touch it: ${e.message}`);
  }
}

function writePart(name, value) {
  const tmp = `${FILES[name]}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(value, null, 2) + '\n', 'utf8');
  fs.renameSync(tmp, FILES[name]);
}

// Same merge rules as app.js mergeStates(): newer answer wins, history/grades/exports are unioned.
function mergeAnswers(a, b) {
  const out = { ...a };
  for (const [k, v] of Object.entries(b || {})) {
    const cur = out[k];
    const newer = !cur || (v.updated_at || '') > (cur.updated_at || '') ? v : cur;
    const hist = new Map();
    for (const h of [...(cur?.history || []), ...(v.history || [])]) hist.set(`${h.archived_at}|${h.text}`, h);
    out[k] = { ...newer, history: [...hist.values()].sort((x, y) => (x.archived_at < y.archived_at ? -1 : 1)) };
  }
  return out;
}
function mergeGrades(a, b) {
  const byId = new Map();
  for (const g of [...(a || []), ...(b || [])]) if (g && g.id && !byId.has(g.id)) byId.set(g.id, g);
  return [...byId.values()].sort((x, y) => (x.imported_at < y.imported_at ? -1 : 1));
}

let queue = Promise.resolve();
function saveState(incoming) {
  queue = queue.then(() => {
    const merged = {
      answers: mergeAnswers(readPart('answers'), incoming.answers),
      grades: mergeGrades(readPart('grades'), incoming.grades),
      exports: { ...(incoming.exports || {}), ...readPart('exports') }, // exports are immutable once created
    };
    for (const name of Object.keys(FILES)) writePart(name, merged[name]);
    return merged;
  });
  return queue;
}

function send(res, status, body, type = 'application/json; charset=utf-8') {
  res.writeHead(status, { 'Content-Type': type, 'Cache-Control': 'no-store' });
  res.end(typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body));
}

const server = http.createServer((req, res) => {
  const url = new URL(req.url, 'http://localhost');
  try {
    if (url.pathname === '/api/state' && req.method === 'GET') {
      return send(res, 200, { answers: readPart('answers'), grades: readPart('grades'), exports: readPart('exports') });
    }
    if (url.pathname === '/api/state' && req.method === 'PUT') {
      const chunks = [];
      req.on('data', (c) => chunks.push(c));
      req.on('end', async () => {
        try {
          const merged = await saveState(JSON.parse(Buffer.concat(chunks).toString('utf8')));
          send(res, 200, { ok: true, answers: Object.keys(merged.answers).length, grades: merged.grades.length });
        } catch (e) {
          console.error(e.message);
          send(res, 500, { error: e.message });
        }
      });
      return;
    }
    let rel = STATIC[url.pathname];
    if (!rel && /^\/app\/(img\/)?[\w.-]+\.(js|css|svg|png|webp)$/.test(url.pathname)) rel = url.pathname.slice(1);
    if (!rel || req.method !== 'GET') return send(res, 404, { error: 'Not found' });
    fs.readFile(path.join(ROOT, rel), (err, buf) => (err ? send(res, 404, { error: 'Not found' }) : send(res, 200, buf, MIME[path.extname(rel)])));
  } catch (e) {
    console.error(e.message);
    send(res, 500, { error: e.message });
  }
});

server.listen(PORT, '127.0.0.1', () => {
  console.log(`Java Exam Trainer: http://localhost:${PORT}`);
  console.log(`Progress files: ${DATA}${path.sep}{answers,grades,exports}.json`);
});
