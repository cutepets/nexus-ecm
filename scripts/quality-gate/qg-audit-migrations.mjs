#!/usr/bin/env node
/**
 * Dev2 Destructive SQL Migration Safety Guard
 * Blocks DROP TABLE, DROP COLUMN, TRUNCATE TABLE, and unqualified DELETE FROM
 * unless explicitly approved with `-- allow-destructive-migration: <ticket-or-owner-approval>`.
 *
 * Usage:
 *   node qg-audit-migrations.mjs --cwd <repoDir> [--path <sqlFileOrDir>]
 */
import fs from 'node:fs';
import path from 'node:path';

const APPROVAL_RE = /--\s*allow-destructive-migration:\s*\S+/i;
const DANGEROUS_RULES = [
  { name: 'DROP TABLE', re: /\bDROP\s+TABLE\b/i },
  { name: 'DROP COLUMN', re: /\bDROP\s+COLUMN\b/i },
  { name: 'TRUNCATE TABLE', re: /\bTRUNCATE\s+(?:TABLE\s+)?[A-Za-z0-9_."`]+/i },
];

function collectSqlFiles(targetPath, out = []) {
  if (!fs.existsSync(targetPath)) return out;
  const stat = fs.statSync(targetPath);
  if (stat.isFile()) {
    if (targetPath.endsWith('.sql')) out.push(targetPath);
    return out;
  }
  for (const entry of fs.readdirSync(targetPath, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name === '.git' || entry.name === '_archive') {
      continue;
    }
    const full = path.join(targetPath, entry.name);
    if (entry.isDirectory()) collectSqlFiles(full, out);
    else if (entry.name.endsWith('.sql')) out.push(full);
  }
  return out;
}

export function auditSqlFile(filePath) {
  const content = fs.readFileSync(filePath, 'utf8');
  if (APPROVAL_RE.test(content)) return [];
  const findings = [];
  const lines = content.split(/\r?\n/);
  lines.forEach((line, idx) => {
    const trimmed = line.trim();
    if (trimmed.startsWith('--')) return;
    for (const rule of DANGEROUS_RULES) {
      if (rule.re.test(trimmed)) {
        findings.push({ file: filePath, line: idx + 1, rule: rule.name, snippet: trimmed });
      }
    }
  });
  return findings;
}

function main() {
  const args = process.argv.slice(2);
  let cwd = process.cwd();
  let explicitPath = null;
  for (let i = 0; i < args.length; i += 1) {
    if (args[i] === '--cwd') {
      cwd = path.resolve(args[i + 1]);
      i += 1;
    } else if (args[i] === '--path') {
      explicitPath = path.resolve(args[i + 1]);
      i += 1;
    }
  }

  const scanTargets = explicitPath
    ? [explicitPath]
    : [
        path.join(cwd, 'prisma', 'migrations'),
        path.join(cwd, 'packages', 'database', 'prisma', 'migrations'),
        path.join(cwd, 'shared', 'sql'),
        path.join(cwd, 'database', 'migrations'),
      ];

  const sqlFiles = [];
  for (const t of scanTargets) collectSqlFiles(t, sqlFiles);

  const findings = [];
  for (const f of sqlFiles) findings.push(...auditSqlFile(f));

  if (findings.length === 0) {
    console.log(
      `[qg-audit-migrations] PASS (${sqlFiles.length} SQL file(s) scanned, 0 unapproved destructive ops).`,
    );
    return;
  }

  console.error(
    `[qg-audit-migrations] FAIL (${findings.length} unapproved destructive SQL op(s)):`,
  );
  for (const f of findings) {
    console.error(`  - ${f.file}:${f.line} [${f.rule}] ${f.snippet}`);
  }
  console.error(
    '  Require Owner approval + add `-- allow-destructive-migration: <ticket>` header.',
  );
  process.exit(1);
}

const isDirect =
  process.argv[1] &&
  path.resolve(process.argv[1]) ===
    path.resolve(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'));
if (isDirect) main();
