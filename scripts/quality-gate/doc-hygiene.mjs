#!/usr/bin/env node
/**
 * Dev2 Documentation Hygiene & Compaction Auditor (`doc-hygiene.mjs`)
 * Managed by C:\Dev2\_workspace\templates\quality-gate
 *
 * Read-only by default (`--audit`). NEVER deletes any file.
 * Any physical deletion requires explicit Owner approval (Tier 3 Owner Gate).
 *
 * Usage:
 *   node doc-hygiene.mjs --audit <dir> [--strict]
 *   node doc-hygiene.mjs --propose-archive <dir> [--out <manifest.md>]
 */
import fs from 'node:fs';
import path from 'node:path';

const MAX_AGENTS_MD_LINES = 120;
const MAX_POINTER_MD_LINES = 15;
const MAX_SKILL_MD_BYTES = 3072;
const STALE_REPORT_DAYS = 14;
const MOJIBAKE_RE = /â€”|â€“|Ã¡|Ã |Ã©|Ä‘|Æ°|á»/;
const ROOT_CLUTTER_RE =
  /^((PROOF_|FORENSIC_|DEPLOY_).+|.*\.(sql|log|bak.*)|copilot.*\.md|COPILOT_.*\.md)$/i;

export function auditDirectory(targetDir) {
  const absDir = path.resolve(targetDir);
  const issues = [];

  if (!fs.existsSync(absDir)) {
    return [
      {
        severity: 'error',
        code: 'missing-dir',
        file: absDir,
        message: 'Target directory does not exist',
      },
    ];
  }

  const rootEntries = fs.readdirSync(absDir, { withFileTypes: true });
  for (const entry of rootEntries) {
    if (!entry.isFile()) continue;
    const full = path.join(absDir, entry.name);
    const stat = fs.statSync(full);

    if (entry.name === 'AGENTS.md') {
      const content = fs.readFileSync(full, 'utf8');
      const lines = content.split(/\r?\n/).length;
      if (lines > MAX_AGENTS_MD_LINES) {
        issues.push({
          severity: 'warn',
          code: 'agents-md-too-long',
          file: full,
          message: `AGENTS.md has ${lines} lines (limit <= ${MAX_AGENTS_MD_LINES}).`,
        });
      }
      if (MOJIBAKE_RE.test(content)) {
        issues.push({
          severity: 'error',
          code: 'utf8-mojibake',
          file: full,
          message: 'Detected UTF-8 mojibake sequence.',
        });
      }
    }

    if (entry.name === 'CLAUDE.md' || entry.name === 'GEMINI.md') {
      const content = fs.readFileSync(full, 'utf8');
      const lines = content.split(/\r?\n/).length;
      if (lines > MAX_POINTER_MD_LINES) {
        issues.push({
          severity: 'warn',
          code: 'duplicate-agent-pointer',
          file: full,
          message: `${entry.name} has ${lines} lines; keep <= ${MAX_POINTER_MD_LINES} lines as a thin pointer to AGENTS.md.`,
        });
      }
      if (MOJIBAKE_RE.test(content)) {
        issues.push({
          severity: 'error',
          code: 'utf8-mojibake',
          file: full,
          message: 'Detected UTF-8 mojibake sequence.',
        });
      }
    }

    if (ROOT_CLUTTER_RE.test(entry.name)) {
      issues.push({
        severity: 'warn',
        code: 'root-clutter',
        file: full,
        message: `Root clutter file '${entry.name}' (${stat.size} B) should be archived or relocated.`,
      });
    }
  }

  // Check skills directory if present
  const skillsDir = path.join(absDir, 'skills');
  if (fs.existsSync(skillsDir) && fs.statSync(skillsDir).isDirectory()) {
    for (const entry of fs.readdirSync(skillsDir, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      const skillMd = path.join(skillsDir, entry.name, 'SKILL.md');
      if (fs.existsSync(skillMd)) {
        const size = fs.statSync(skillMd).size;
        if (size > MAX_SKILL_MD_BYTES) {
          issues.push({
            severity: 'warn',
            code: 'skill-md-too-large',
            file: skillMd,
            message: `SKILL.md is ${size} bytes (limit <= ${MAX_SKILL_MD_BYTES} B; split details into references/).`,
          });
        }
      }
    }
  }

  // Check .reports age/binary clutter if present
  const reportsDir = path.join(absDir, '.reports');
  if (fs.existsSync(reportsDir) && fs.statSync(reportsDir).isDirectory()) {
    const now = Date.now();
    for (const entry of fs.readdirSync(reportsDir, { withFileTypes: true })) {
      if (!entry.isFile()) continue;
      const full = path.join(reportsDir, entry.name);
      const stat = fs.statSync(full);
      const ageDays = Math.floor((now - stat.mtimeMs) / 86_400_000);
      if (ageDays > STALE_REPORT_DAYS) {
        issues.push({
          severity: 'warn',
          code: 'stale-report',
          file: full,
          message: `Report is ${ageDays} days old (> ${STALE_REPORT_DAYS}d); candidate for _archive/.`,
        });
      }
      if (/\.(png|jpg|sql|log)$/i.test(entry.name) && stat.size > 200 * 1024) {
        issues.push({
          severity: 'warn',
          code: 'large-report-artifact',
          file: full,
          message: `Large non-markdown artifact (${Math.round(stat.size / 1024)} KB) in .reports/.`,
        });
      }
    }
  }

  return issues;
}

function main() {
  const args = process.argv.slice(2);
  let mode = 'audit';
  let target = process.cwd();
  let strict = false;
  let outFile = null;

  for (let i = 0; i < args.length; i += 1) {
    const a = args[i];
    if (a === '--audit' || a === '--propose-archive') {
      mode = a.slice(2);
      if (args[i + 1] && !args[i + 1].startsWith('--')) {
        target = args[i + 1];
        i += 1;
      }
    } else if (a === '--strict') {
      strict = true;
    } else if (a === '--out') {
      outFile = args[i + 1];
      i += 1;
    }
  }

  const issues = auditDirectory(target);
  if (mode === 'propose-archive') {
    const lines = [
      `# Cleanup & Archive Proposal (${new Date().toISOString().slice(0, 10)})`,
      '',
      '> Read-only proposal generated by `doc-hygiene.mjs`. Archive first; **all deletions require Owner approval (Tier 3 Owner Gate)**.',
      '',
      `| Severity | Code | File | Suggestion |`,
      `|---|---|---|---|`,
      ...issues.map((i) => `| ${i.severity} | \`${i.code}\` | \`${i.file}\` | ${i.message} |`),
      '',
    ];
    const md = lines.join('\n');
    if (outFile) {
      fs.mkdirSync(path.dirname(path.resolve(outFile)), { recursive: true });
      fs.writeFileSync(path.resolve(outFile), md, 'utf8');
      console.log(`[doc-hygiene] Wrote proposal (${issues.length} item(s)) -> ${outFile}`);
    } else {
      console.log(md);
    }
    return;
  }

  const errors = issues.filter((i) => i.severity === 'error');
  const warns = issues.filter((i) => i.severity === 'warn');
  if (issues.length === 0) {
    console.log(`[doc-hygiene] PASS (0 issues in ${path.resolve(target)}).`);
    return;
  }

  for (const i of issues) {
    console.log(`[${i.severity.toUpperCase()}] [${i.code}] ${i.file}: ${i.message}`);
  }
  if (errors.length > 0 || (strict && warns.length > 0)) {
    process.exit(1);
  }
}

const isDirect =
  process.argv[1] &&
  path.resolve(process.argv[1]) ===
    path.resolve(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'));
if (isDirect) main();
