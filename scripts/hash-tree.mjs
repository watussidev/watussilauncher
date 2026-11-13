// Prints one SHA-256 over every file path + mtime + size under a folder (used to prove .minecraft is untouched).
// Usage: node scripts/hash-tree.mjs "%APPDATA%\.minecraft"
import fs from 'fs';
import path from 'path';
import crypto from 'crypto';

const root = process.argv[2];
if (!fs.existsSync(root)) { console.log(`NO EXISTE: ${root}`); process.exit(0); }
const h = crypto.createHash('sha256');
let n = 0;
const walk = (d) => {
  for (const e of fs.readdirSync(d, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
    const f = path.join(d, e.name);
    if (e.isDirectory()) walk(f);
    else { const s = fs.statSync(f); h.update(`${path.relative(root, f)}|${s.size}|${s.mtimeMs}\n`); n++; }
  }
};
walk(root);
console.log(`${h.digest('hex')}  files=${n}  ${root}`);
