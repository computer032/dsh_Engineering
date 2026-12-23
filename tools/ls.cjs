// List a directory through the running Electron runtime (ASAR-aware).
const fs = require('node:fs');
const dir = process.argv[2];
if (!dir) throw new Error('directory required');
const entries = fs.readdirSync(dir, { withFileTypes: true });
for (const entry of entries) {
  let extra = '';
  try { extra = entry.isFile() ? ` ${fs.statSync(dir + '/' + entry.name).size}` : '/'; } catch {}
  console.log(`${entry.name}${extra}`);
}
