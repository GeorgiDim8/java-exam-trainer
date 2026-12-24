// Tiny offline Java syntax highlighter (no dependencies).
// highlightJava(source) -> HTML string (already escaped), with <span class="tk-*"> tokens.
(function (global) {
  const KEYWORDS = new Set((
    'abstract assert boolean break byte case catch char class const continue default do double else enum ' +
    'extends final finally float for goto if implements import instanceof int interface long native new ' +
    'package private protected public return short static strictfp super switch synchronized this throw ' +
    'throws transient try void volatile while var record sealed non-sealed permits yield'
  ).split(' '));
  const LITERALS = new Set(['true', 'false', 'null']);

  const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

  // Order matters: comments and strings first, so keywords inside them are not colored.
  const TOKEN = new RegExp([
    /(\/\*[\s\S]*?(?:\*\/|$))/.source,                         // 1 block comment (also unterminated)
    /(\/\/[^\n]*)/.source,                                      // 2 line comment
    /("""[\s\S]*?(?:"""|$))/.source,                            // 3 text block
    /("(?:\\.|[^"\\\n])*"?)/.source,                            // 4 string
    /('(?:\\.|[^'\\\n])*'?)/.source,                            // 5 char
    /(@\s*[A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*)*)/.source,     // 6 annotation
    /(\b(?:0[xX][\da-fA-F_]+|0[bB][01_]+|\d[\d_]*\.?[\d_]*(?:[eE][+-]?\d+)?)[lLfFdD]?\b|\.\d[\d_]*(?:[eE][+-]?\d+)?[fFdD]?\b)/.source, // 7 number
    /(non-sealed\b|[A-Za-z_$][\w$]*)/.source,                   // 8 identifier / keyword
  ].join('|'), 'g');

  function highlightJava(src) {
    src = String(src ?? '');
    let out = '';
    let last = 0;
    let m;
    TOKEN.lastIndex = 0;
    while ((m = TOKEN.exec(src))) {
      if (m[0] === '') { TOKEN.lastIndex++; continue; }
      out += esc(src.slice(last, m.index));
      last = m.index + m[0].length;
      const t = esc(m[0]);
      let cls = null;
      if (m[1] || m[2]) cls = 'comment';
      else if (m[3] || m[4]) cls = 'string';
      else if (m[5]) cls = 'string';
      else if (m[6]) cls = 'annotation';
      else if (m[7]) cls = 'number';
      else if (m[8]) {
        const w = m[8];
        const prev = src.slice(0, m.index).match(/(\S)\s*$/);
        const afterDot = prev && prev[1] === '.';
        if ((KEYWORDS.has(w) || w === 'non-sealed') && !afterDot) cls = 'keyword';
        else if (LITERALS.has(w)) cls = 'keyword';
        else if (/^\s*\(/.test(src.slice(last))) cls = afterDot || !/^[A-Z]/.test(w) ? 'method' : 'type';
        else if (/^[A-Z][A-Z\d_]+$/.test(w) && w.length > 1) cls = 'constant';
        else if (/^[A-Z]/.test(w)) cls = 'type';
      }
      out += cls ? `<span class="tk-${cls}">${t}</span>` : t;
    }
    return out + esc(src.slice(last));
  }

  global.highlightJava = highlightJava;
  if (typeof module !== 'undefined') module.exports = { highlightJava };
})(typeof window !== 'undefined' ? window : globalThis);
