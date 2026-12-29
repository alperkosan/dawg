/**
 * Check inline relative Markdown file links against the Git-tracked path set.
 * Archive and dependency Markdown are intentionally excluded. URL/fragment-only
 * links, absolute URLs, and reference-style links are not validated by this check.
 */
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { posix, resolve } from 'node:path';

const root = execFileSync('git', ['rev-parse', '--show-toplevel'], { encoding: 'utf8' }).trim();
const files = execFileSync('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard'], {
  cwd: root, encoding: 'utf8', maxBuffer: 16 * 1024 * 1024
}).split('\0').filter(Boolean);
const known = new Set(files);
for (const file of files) {
  let dir = posix.dirname(file);
  while (dir !== '.') {
    known.add(dir);
    dir = posix.dirname(dir);
  }
}
const docs = [...new Set(files)].filter(file =>
  file.endsWith('.md') && !file.startsWith('docs/archive/') && !file.split('/').includes('node_modules')
).sort();
const issues = [];
let scanned = 0;
for (const file of docs) {
  let content;
  try {
    content = readFileSync(resolve(root, file), 'utf8');
  } catch {
    issues.push(`${file}: Markdown file could not be read`);
    continue;
  }
  scanned++;
  for (const [i, line] of content.split(/\r?\n/).entries()) {
    for (const match of line.matchAll(/!?\[[^\]]*\]\(<?([^\s)>]+)>?(?:\s+"[^"]*")?\)/g)) {
      const raw = match[1].split('#', 1)[0].split('?', 1)[0];
      if (!raw || /^(?:[a-z][a-z0-9+.-]*:|\/)/i.test(raw)) continue;
      let target;
      try {
        target = decodeURIComponent(raw);
      } catch {
        issues.push(`${file}:${i + 1}: invalid link encoding: ${raw}`);
        continue;
      }
      // Focus on file-like relative links; this is not a complete Markdown parser.
      if (!target.includes('/') && !posix.basename(target).includes('.')) continue;
      const resolved = posix.normalize(posix.join(posix.dirname(file), target)).replace(/\/$/, '');
      if (!known.has(resolved)) issues.push(`${file}:${i + 1}: unresolved relative path: ${target}`);
    }
  }
}
for (const issue of issues) console.error(issue);
console.log(`Checked ${scanned}/${docs.length} non-archive Markdown files; ${issues.length} unresolved/unreadable entries.`);
if (issues.length) process.exitCode = 1;
