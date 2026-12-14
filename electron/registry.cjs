'use strict';
// Lecture du registre Windows avec reg.exe (aucun module natif).
const { execFile } = require('child_process');

function regQuery(key, recursive = false) {
  return new Promise((resolve) => {
    if (process.platform !== 'win32') return resolve({});
    const args = ['query', key];
    if (recursive) args.push('/s');
    execFile('reg', args, { windowsHide: true, maxBuffer: 64 * 1024 * 1024, encoding: 'utf8' }, (err, out) => {
      if (err || !out) return resolve({});
      resolve(parseRegOutput(out));
    });
  });
}

// Sortie de reg.exe : une ligne de clé (HKEY_...), puis des lignes "    Nom    REG_TYPE    Valeur".
function parseRegOutput(out) {
  const result = {};
  let current = null;
  for (const raw of out.split(/\r?\n/)) {
    if (!raw.trim()) continue;
    if (/^HKEY_/i.test(raw)) { current = raw.trim(); result[current] = result[current] || {}; continue; }
    const m = raw.match(/^\s{2,}(.*?)\s{2,}(REG_\w+)\s{2,}(.*)$/) || raw.match(/^\s{2,}(.*?)\s{2,}(REG_\w+)\s*$/);
    if (m && current) {
      const name = m[1] === '(Default)' || m[1] === '(par défaut)' ? '' : m[1];
      let value = m[3] ?? '';
      if (m[2] === 'REG_DWORD' || m[2] === 'REG_QWORD') value = parseInt(value, 16);
      result[current][name] = value;
    }
  }
  return result;
}

async function regValue(key, name) {
  const r = await regQuery(key);
  const values = Object.values(r)[0];
  return values ? values[name] : undefined;
}

module.exports = { regQuery, regValue, parseRegOutput };
