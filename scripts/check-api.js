import { readdirSync, readFileSync } from 'node:fs';
import { join, extname } from 'node:path';
import { spawnSync } from 'node:child_process';

const root = new URL('../api/', import.meta.url);
const files = [];
function walk(directory) {
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const full = join(directory, entry.name);
    if (entry.isDirectory()) walk(full);
    else if (entry.isFile() && extname(entry.name) === '.js') files.push(full);
  }
}
walk(root.pathname);

const forbidden = [
  ['child_process', /\bchild_process\b|node:child_process/],
  ['filesystem access', /node:fs|from\s*['"]fs['"]|require\s*\(\s*['"]fs['"]/],
  ['dynamic code execution', /\beval\s*\(|new\s+Function\s*\(/]
];
let failed = false;
for (const file of files) {
  const syntax = spawnSync(process.execPath, ['--check', file], { encoding: 'utf8' });
  if (syntax.status !== 0) {
    failed = true;
    process.stderr.write(syntax.stderr || `Syntax check failed: ${file}\n`);
  }
  const source = readFileSync(file, 'utf8');
  for (const [label, pattern] of forbidden) {
    if (pattern.test(source)) {
      failed = true;
      process.stderr.write(`Security check failed (${label}): ${file}\n`);
    }
  }
}
if (failed) process.exit(1);
process.stdout.write(`API static checks passed for ${files.length} JavaScript files.\n`);
