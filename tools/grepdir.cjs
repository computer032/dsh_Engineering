// Bounded regex search across one directory tree (ASAR-aware), skipping big files.
// usage: node grepdir.cjs <dir> <regex> [maxMatches=40] [extFilter=ts,js,json,md]
const fs = require('node:fs');
const path = require('node:path');
const [dir, pattern, maxArg, extArg] = process.argv.slice(2);
if (!dir || !pattern) throw new Error('usage: grepdir.cjs <dir> <regex> [maxMatches] [extFilter]');
const max = Number(maxArg || 40);
const exts = (extArg || 'ts,js,json,md,yml,yaml').split(',').map(x => '.' + x.replace(/^\./, ''));
const re = new RegExp(pattern, 'i');
let shown = 0;
function walk(d) {
  let entries;
  try { entries = fs.readdirSync(d, { withFileTypes: true }); } catch { return; }
  for (const e of entries) {
    if (shown >= max) return;
    if (e.name === 'node_modules' || e.name === '.git') continue;
    const p = d + '/' + e.name;
    if (e.isDirectory()) { walk(p); continue; }
    if (!exts.some(x => e.name.endsWith(x))) continue;
    let text;
    try { if (fs.statSync(p).size > 1024 * 1024) continue; text = fs.readFileSync(p, 'utf8'); } catch { continue; }
    const lines = text.split(/\r?\n/);
    for (let i = 0; i < lines.length && shown < max; i++) {
      if (re.test(lines[i])) { shown++; console.log(`${p}:${i + 1}: ${lines[i].trim().slice(0, 400)}`); }
    }
  }
}
walk(dir);
if (shown === 0) console.log('(no matches)');
console.log(`[${shown} match(es)]`);
