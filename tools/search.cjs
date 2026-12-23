// Bounded regex search in one file through the running Electron runtime (ASAR-aware).
// usage: node search.cjs <file> <regex> [contextLines=0] [maxMatches=60]
const fs = require('node:fs');
const [file, pattern, ctxArg, maxArg] = process.argv.slice(2);
if (!file || !pattern) throw new Error('usage: search.cjs <file> <regex> [context] [max]');
const context = Number(ctxArg || 0);
const max = Number(maxArg || 60);
const text = fs.readFileSync(file, 'utf8');
const lines = text.split(/\r?\n/);
const re = new RegExp(pattern, 'i');
let shown = 0;
for (let i = 0; i < lines.length && shown < max; i++) {
  if (!re.test(lines[i])) continue;
  shown++;
  const from = Math.max(0, i - context);
  const to = Math.min(lines.length - 1, i + context);
  console.log(`--- match at line ${i + 1} ---`);
  for (let j = from; j <= to; j++) console.log(`${j + 1}: ${lines[j].slice(0, 500)}`);
}
if (shown === 0) console.log('(no matches)');
console.log(`[${shown} match(es); file has ${lines.length} lines, ${text.length} chars]`);
