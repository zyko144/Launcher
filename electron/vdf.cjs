'use strict';
// Lecteur du format texte KeyValues de Valve (.vdf / .acf).
// Renvoie un objet : { cle: "valeur" | { ... } }. Les clés gardent leur casse ; get() cherche sans casse.

function parse(text) {
  let i = 0;
  const n = text.length;
  const root = {};
  const stack = [root];

  function skip() {
    while (i < n) {
      const c = text[i];
      if (c === ' ' || c === '\t' || c === '\r' || c === '\n' || c === '﻿') { i++; continue; }
      if (c === '/' && text[i + 1] === '/') { while (i < n && text[i] !== '\n') i++; continue; }
      break;
    }
  }
  function token() {
    skip();
    if (i >= n) return null;
    const c = text[i];
    if (c === '{' || c === '}') { i++; return { t: c }; }
    if (c === '"') {
      i++;
      let s = '';
      while (i < n && text[i] !== '"') {
        if (text[i] === '\\' && i + 1 < n) {
          const e = text[i + 1];
          s += e === 'n' ? '\n' : e === 't' ? '\t' : e;
          i += 2;
        } else s += text[i++];
      }
      i++;
      return { t: 's', v: s };
    }
    let s = '';
    while (i < n && !/[\s{}"]/.test(text[i])) s += text[i++];
    return { t: 's', v: s };
  }

  for (;;) {
    const k = token();
    if (!k) break;
    if (k.t === '}') { if (stack.length > 1) stack.pop(); continue; }
    if (k.t !== 's') continue;
    const v = token();
    if (!v) break;
    const cur = stack[stack.length - 1];
    if (v.t === '{') { const o = {}; cur[k.v] = o; stack.push(o); }
    else if (v.t === 's') cur[k.v] = v.v;
    else if (v.t === '}') { if (stack.length > 1) stack.pop(); }
  }
  return root;
}

function get(obj, ...keys) {
  let cur = obj;
  for (const key of keys) {
    if (!cur || typeof cur !== 'object') return undefined;
    const lower = String(key).toLowerCase();
    const found = Object.keys(cur).find((k) => k.toLowerCase() === lower);
    if (found === undefined) return undefined;
    cur = cur[found];
  }
  return cur;
}

module.exports = { parse, get };
