#!/usr/bin/env node
/**
 * Dev2 Deterministic Git Pre-Commit Guard (SSOT: _workspace/templates/quality-gate/hooks)
 *
 * Commit KHÔNG còn cần phiếu duyệt (bỏ phiếu commit từ 2026-12-22). Guard vẫn chặn:
 *   1. File bảo vệ (Protected Paths): hooks, scripts/quality-gate, .husky, .claude/settings*, _workspace,
 *      SOUL.md/AGENTS.md, .env*, docker-compose.prod*, Dockerfile, deploy/, .github, prisma/schema.prisma,
 *      migrations, contracts, auth, tenant, .semgrep/.gitleaks.toml/mcp.json
 *   2. Xóa hàng loạt (>= 5 file staged bị xóa)
 *   3. SQL phá hủy (DROP, TRUNCATE, DELETE không WHERE, prisma migrate reset, --force-reset, --accept-data-loss)
 *   4. Dấu xung đột merge, lộ bí mật
 *   5. File phiếu/cơ chế duyệt (luôn chặn, kể cả khi đã duyệt)
 * Mở chặn 1-3: chủ nhân duyệt trên item, sau đó bot đặt DEV2_OWNER_APPROVED=1 cho đúng lệnh git commit
 * (hoặc phiếu cục bộ do chủ nhân tự chạy owner-approve.mjs).
 */
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const OWNER_APPROVAL_HINT =
  'Cần chủ nhân duyệt trên item; chỉ sau khi đã duyệt, bot mới đặt DEV2_OWNER_APPROVED=1 cho đúng lệnh git commit (vd: DEV2_OWNER_APPROVED=1 git commit -m "...").';

const DEFAULT_MAX_STAGED_DELETES = 5;
const ENV_ALLOW_RE = /(^|\/)\.env(?:\.[a-z0-9._-]+)?\.(?:example|template|sample)$/i;
const FIXTURE_ALLOW_RE = /(^|\/)_fixtures\//i;
const AGENTS_TEMPLATE_ALLOW_RE = /(^|\/)AGENTS\.template\.md$/i;
const DESTRUCTIVE_SQL_APPROVAL_RE = /--\s*allow-destructive-migration:\s*\S+/i;
const QUALITY_GATE_SQL_SELF_SKIP_RE =
  /(^|\/)(?:scripts\/quality-gate\/(?:qg-audit-migrations|pre-commit-guard|pre-tool-use-guard|verify-hooks|remote-approval-lib|issue-remote-ticket)\.mjs|_workspace\/(?:templates\/quality-gate\/(?:hooks|scripts)\/|hooks\/)(?:qg-audit-migrations|pre-commit-guard|pre-tool-use-guard|verify-hooks|remote-approval-lib|issue-remote-ticket)\.mjs)$/i;

export const PROTECTED_PATH_RULES = [
  { id: 'ci-workflow', re: /(^|\/)\.github\/(?:workflows\/|$)/i },
  { id: 'github-config', re: /(^|\/)\.github\//i },
  {
    id: 'deploy-infra',
    re: /(^|\/)(?:deploy\/|docker-compose\.prod[^/]*\.ya?ml$|compose\.prod[^/]*\.ya?ml$|Dockerfile(?:\.[^/]+)?$)/i,
  },
  { id: 'env-secret', re: /(^|\/)\.env(?:\.[^/]+)?$/i, allow: ENV_ALLOW_RE },
  { id: 'git-hooks', re: /(^|\/)\.husky\//i },
  { id: 'agent-settings-hooks', re: /(^|\/)\.claude\/(?:settings[^/]*|hooks(?:\/|$))/i },
  { id: 'workspace-hooks', re: /(^|\/)_workspace\/hooks\//i },
  { id: 'workspace-standard', re: /(^|\/)_workspace\//i },
  { id: 'quality-gate-scripts', re: /(^|\/)scripts\/quality-gate\//i },
  { id: 'governance-soul', re: /(^|\/)SOUL\.md$/i },
  {
    id: 'governance-agents',
    re: /(^|\/)AGENTS\.md$/i,
    allow: (p) => FIXTURE_ALLOW_RE.test(p) || AGENTS_TEMPLATE_ALLOW_RE.test(p),
  },
  { id: 'db-schema', re: /(^|\/)prisma\/schema\.prisma$/i },
  { id: 'db-migrations', re: /(^|\/)(?:migrations|shared\/sql)\//i },
  { id: 'inter-app-contracts', re: /(^|\/)contracts\//i },
  { id: 'auth-rbac', re: /(^|\/)auth\//i },
  {
    id: 'tenant-isolation',
    re: /(^|\/)[^/]*(?:tenant|workspace-?scope)[^/]*\.(?:ts|tsx|js|jsx|mjs|cjs|sql|prisma)$/i,
  },
  { id: 'security-config', re: /(^|\/)(?:\.semgrep\/|\.gitleaks\.toml$|mcp\.json$)/i },
  {
    id: 'owner-approval-ticket',
    re: /(^|\/)\.dev2-owner-approve(?:\.json)?$/i,
    alwaysBlock: true,
  },
  {
    id: 'remote-approval-dir',
    re: /(^|\/)\.dev2-remote-approval(?:\/|$)/i,
    alwaysBlock: true,
  },
  {
    id: 'remote-approval-mechanism',
    re: /(^|\/)(?:remote-approval-(?:ticket\.json|audit\.jsonl|lib\.mjs)|issue-remote-ticket\.mjs|deploy-targets\.json|owner-approve\.mjs)$/i,
    alwaysBlock: true,
  },
];

const DESTRUCTIVE_SQL_RULES = [
  { id: 'DROP_OBJECT', re: /\bDROP\s+(?:TABLE|DATABASE|SCHEMA|COLUMN)\b/i },
  { id: 'TRUNCATE', re: /\bTRUNCATE\s+(?:TABLE\s+)?[A-Za-z_"`[][A-Za-z0-9_."`[\]]*/i },
  { id: 'PRISMA_RESET', re: /\bprisma\s+migrate\s+reset\b/i },
  {
    id: 'PRISMA_FORCE_PUSH',
    re: /\bprisma\s+db\s+push\b[^\r\n]*(?:--force-reset|--accept-data-loss)\b/i,
  },
];

const PRISMA_DESTRUCTIVE_RULES = [
  { id: 'PRISMA_RESET', re: /\bprisma\s+migrate\s+reset\b/i },
  {
    id: 'PRISMA_FORCE_PUSH',
    re: /\bprisma\s+db\s+push\b[^\r\n]*(?:--force-reset|--accept-data-loss)\b/i,
  },
];

const SQL_EXEC_CONTEXT_RE =
  /(?:\$(?:execute|query)Raw(?:Unsafe)?\b|\.query\s*\(|\.raw\s*\(|\bsql\s*`|\b(?:psql|mysql|sqlite3)\b)/i;
const JSX_CLASS_HELPER_RE = /\b(?:className|cn|clsx|twMerge|cva)\s*(?:=|\()/i;
const DROP_OBJECT_SQL_RE =
  /\bDROP\s+(?:TABLE|DATABASE|SCHEMA|COLUMN)\s+(?:IF\s+EXISTS\s+)?[A-Za-z_"`[][A-Za-z0-9_."`[\]]*/i;
const TRUNCATE_TABLE_SQL_RE =
  /\bTRUNCATE\s+TABLE\s+(?:ONLY\s+)?(?:"[^"]+"|`[^`]+`|\[[^\]]+\]|[A-Za-z_][A-Za-z0-9_.]*(?![A-Za-z0-9_-]*-))/i;
const TRUNCATE_ANY_SQL_RE =
  /\bTRUNCATE\s+(?:TABLE\s+)?(?:ONLY\s+)?[A-Za-z_"`[][A-Za-z0-9_."`[\]]*/i;

const SECRET_RULES = [
  { id: 'private-key', re: /-----BEGIN (?:RSA |EC |DSA |OPENSSH |PGP )?PRIVATE KEY-----/ },
  { id: 'aws-access-key', re: /\bAKIA[0-9A-Z]{16}\b/ },
  {
    id: 'github-token',
    re: /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{36,}\b|\bgithub_pat_[A-Za-z0-9_]{22,}\b/,
  },
  { id: 'api-secret-key', re: /\bsk-(?:proj-|ant-|live-)[A-Za-z0-9_-]{20,}\b/ },
  {
    id: 'postgres-uri-secret',
    re: /postgres(?:ql)?:\/\/[^:\s'"`]+:[^@\s'"`]+@(?!localhost\b|127\.0\.0\.1\b|postgres\b|db\b)[^\s'"`]+/i,
  },
  {
    id: 'hardcoded-jwt-secret',
    re: /\b(?:jwt_secret|jwtSecret)\s*[:=]\s*['"][A-Za-z0-9_\-!@#$%^&*]{12,}['"]/i,
  },
];

const SECRET_ALLOWLIST_RE =
  /(?:test_password|changeme|your-secret-here|dummy-[a-z0-9-]+|example[_-]?secret)/i;
const SECRET_SKIP_FILE_RE =
  /(?:pnpm-lock\.yaml$|package-lock\.json$|\.env(?:\.[^/]+)?\.(?:example|template|sample)$|_fixtures\/|\.(?:test|spec)\.(?:ts|tsx|js|jsx|mjs)$)/i;
const MERGE_MARKER_RE = /^(?:<{7}\s|={7}$|>{7}\s)/;
const CODE_SQL_SCAN_EXT_RE = /\.(?:sql|ts|tsx|js|jsx|mjs|cjs|sh|ps1|py)$/i;

export function normalizeRepoPath(rawPath) {
  if (!rawPath) return '';
  const p = path.posix.normalize(String(rawPath).trim().replace(/\\/g, '/'));
  return p.replace(/^\.\//, '');
}

export function matchProtectedPath(rawPath) {
  const norm = normalizeRepoPath(rawPath);
  if (!norm) return null;
  for (const rule of PROTECTED_PATH_RULES) {
    if (!rule.re.test(norm)) continue;
    if (rule.allow) {
      const allowed = typeof rule.allow === 'function' ? rule.allow(norm) : rule.allow.test(norm);
      if (allowed) continue;
    }
    return { ruleId: rule.id, normalizedPath: norm, alwaysBlock: Boolean(rule.alwaysBlock) };
  }
  return null;
}

function hasUnqualifiedDeleteFrom(line) {
  const re = /\bDELETE\s+FROM\s+[A-Za-z_"`[][A-Za-z0-9_."`[\]]*([^;'"\r\n]*)/gi;
  let m = re.exec(line);
  while (m !== null) {
    if (!/\bWHERE\b/i.test(m[1] || '')) return true;
    m = re.exec(line);
  }
  return false;
}

function runGit(args, cwd) {
  return spawnSync('git', args, {
    cwd,
    encoding: 'utf8',
    maxBuffer: 20 * 1024 * 1024,
  });
}

function parseNameStatus(stdout) {
  const entries = [];
  const tokens = stdout.split('\0').filter((t) => t.length > 0);
  let i = 0;
  while (i < tokens.length) {
    const status = tokens[i];
    if (/^[RC]\d*$/.test(status)) {
      const oldPath = tokens[i + 1] || '';
      const newPath = tokens[i + 2] || '';
      entries.push({
        status: status[0],
        paths: [oldPath, newPath].filter(Boolean),
        primaryPath: newPath || oldPath,
      });
      i += 3;
    } else {
      const filePath = tokens[i + 1] || '';
      entries.push({ status: status[0], paths: filePath ? [filePath] : [], primaryPath: filePath });
      i += 2;
    }
  }
  return entries;
}

function scanStagedSqlFile(cwd, filePath) {
  const show = runGit(['show', `:${filePath}`], cwd);
  if (show.status !== 0 || !show.stdout) return [];
  const content = show.stdout;
  if (DESTRUCTIVE_SQL_APPROVAL_RE.test(content)) return [];

  const findings = [];
  const lines = content.split(/\r?\n/);
  lines.forEach((line, idx) => {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('--')) return;
    for (const rule of DESTRUCTIVE_SQL_RULES) {
      if (rule.re.test(trimmed)) {
        findings.push({
          file: filePath,
          line: idx + 1,
          rule: rule.id,
          snippet: trimmed.slice(0, 120),
        });
      }
    }
    if (hasUnqualifiedDeleteFrom(trimmed)) {
      findings.push({
        file: filePath,
        line: idx + 1,
        rule: 'UNQUALIFIED_DELETE',
        snippet: trimmed.slice(0, 120),
      });
    }
  });
  return findings;
}

function detectCodeLineDestructiveSql(line) {
  const hits = [];
  for (const rule of PRISMA_DESTRUCTIVE_RULES) {
    if (rule.re.test(line)) {
      hits.push(rule.id);
    }
  }

  const hasSqlContext = SQL_EXEC_CONTEXT_RE.test(line);
  const sanitized = line.replace(/\bclassName\s*=\s*(?:"[^"]*"|'[^']*')/g, 'className=""');

  if (hasSqlContext) {
    if (DROP_OBJECT_SQL_RE.test(sanitized)) hits.push('DROP_OBJECT');
    if (TRUNCATE_ANY_SQL_RE.test(sanitized)) hits.push('TRUNCATE');
    if (hasUnqualifiedDeleteFrom(sanitized)) hits.push('UNQUALIFIED_DELETE');
    return hits;
  }

  if (JSX_CLASS_HELPER_RE.test(line)) {
    return hits;
  }

  if (DROP_OBJECT_SQL_RE.test(sanitized)) hits.push('DROP_OBJECT');
  if (TRUNCATE_TABLE_SQL_RE.test(sanitized)) hits.push('TRUNCATE');
  if (hasUnqualifiedDeleteFrom(sanitized)) hits.push('UNQUALIFIED_DELETE');
  return hits;
}

function scanStagedDiff(diffText) {
  const mergeConflicts = [];
  const secretFindings = [];
  const sqlFindings = [];

  let currentFile = '';
  let currentLine = 0;

  for (const rawLine of diffText.split(/\r?\n/)) {
    if (rawLine.startsWith('+++ b/')) {
      currentFile = normalizeRepoPath(rawLine.slice(6));
      continue;
    }
    if (rawLine.startsWith('@@ ')) {
      const m = rawLine.match(/\+(\d+)/);
      currentLine = m ? Number(m[1]) - 1 : 0;
      continue;
    }
    if (!rawLine.startsWith('+') || rawLine.startsWith('+++')) continue;
    currentLine += 1;
    const added = rawLine.slice(1);
    const trimmed = added.trim();

    if (MERGE_MARKER_RE.test(added)) {
      mergeConflicts.push({ file: currentFile, line: currentLine, snippet: trimmed.slice(0, 80) });
    }

    if (!SECRET_SKIP_FILE_RE.test(currentFile) && !SECRET_ALLOWLIST_RE.test(added)) {
      for (const rule of SECRET_RULES) {
        if (rule.re.test(added)) {
          secretFindings.push({ file: currentFile, line: currentLine, rule: rule.id });
        }
      }
    }

    if (
      currentFile &&
      !/\.sql$/i.test(currentFile) &&
      CODE_SQL_SCAN_EXT_RE.test(currentFile) &&
      !FIXTURE_ALLOW_RE.test(currentFile) &&
      !QUALITY_GATE_SQL_SELF_SKIP_RE.test(currentFile) &&
      !/^\s*(?:\/\/|\/\*|\*|--|#)/.test(added)
    ) {
      for (const ruleId of detectCodeLineDestructiveSql(added)) {
        sqlFindings.push({
          file: currentFile,
          line: currentLine,
          rule: ruleId,
          snippet: trimmed.slice(0, 120),
        });
      }
    }
  }

  return { mergeConflicts, secretFindings, sqlFindings };
}

export function readOwnerTicket(env = process.env) {
  if (env.DEV2_IGNORE_OWNER_TICKET === '1') return null;
  const ticketPath =
    env.DEV2_OWNER_TICKET_PATH || path.join(os.homedir(), '.dev2-owner-approve.json');
  try {
    if (!fs.existsSync(ticketPath)) return null;
    const data = JSON.parse(fs.readFileSync(ticketPath, 'utf8'));
    if (!data || typeof data !== 'object' || data.revoked === true) return null;
    if (typeof data.expiresAt !== 'number' || !Number.isFinite(data.expiresAt)) return null;
    if (Date.now() >= data.expiresAt) return null;
    if (typeof data.issuedAt === 'number' && data.expiresAt <= data.issuedAt) return null;
    if (
      !Array.isArray(data.groups) ||
      data.groups.length === 0 ||
      !data.groups.every((g) => typeof g === 'string' && g.trim().length > 0)
    ) {
      return null;
    }
    return data;
  } catch {
    return null;
  }
}

function normalizeComparePath(rawPath) {
  return String(rawPath || '')
    .trim()
    .replace(/\\/g, '/')
    .replace(/\/+$/, '')
    .toLowerCase();
}

function ticketMatchesRepo(ticket, cwd) {
  if (typeof ticket.repo !== 'string' || !ticket.repo.trim()) return true;
  const normCwd = normalizeComparePath(cwd);
  const normRepo = normalizeComparePath(ticket.repo);
  if (!normCwd || !normRepo) return false;
  return normCwd === normRepo || normCwd.endsWith(`/${normRepo}`);
}

function ticketMatchesProtectedPaths(ticket, hitPaths) {
  if (!Array.isArray(ticket.paths) || ticket.paths.length === 0) return true;
  const allowedPrefixes = ticket.paths
    .map((p) => normalizeRepoPath(p).replace(/\/+$/, '').toLowerCase())
    .filter(Boolean);
  if (allowedPrefixes.length === 0) return false;
  return hitPaths.every((hp) => {
    const normHit = normalizeRepoPath(hp).toLowerCase();
    return allowedPrefixes.some((prefix) => normHit === prefix || normHit.startsWith(`${prefix}/`));
  });
}

export function isApprovedForGroup(group, env = process.env, context = {}) {
  if (env.DEV2_OWNER_APPROVED === '1') return true;
  const ticket = readOwnerTicket(env);
  if (!ticket) return false;
  if (!ticket.groups.includes('*') && !ticket.groups.includes(group)) return false;
  if (context.cwd && !ticketMatchesRepo(ticket, context.cwd)) return false;
  if (
    group === 'E-PROTECTED_PATH' &&
    Array.isArray(context.protectedPaths) &&
    context.protectedPaths.length > 0 &&
    !ticketMatchesProtectedPaths(ticket, context.protectedPaths)
  ) {
    return false;
  }
  return true;
}

export function runPreCommitGuard(cwd = process.cwd(), env = process.env) {
  const maxDeletesRaw = Number.parseInt(env.DEV2_MAX_STAGED_DELETES || '', 10);
  const maxDeletes =
    Number.isFinite(maxDeletesRaw) && maxDeletesRaw > 0
      ? maxDeletesRaw
      : DEFAULT_MAX_STAGED_DELETES;

  const nsRes = runGit(['diff', '--cached', '--name-status', '-z'], cwd);
  if (nsRes.status !== 0) {
    return {
      ok: false,
      errors: [`Failed to inspect staged changes via git: ${(nsRes.stderr || '').trim()}`],
    };
  }
  if (!nsRes.stdout) {
    return { ok: true, errors: [], summary: 'No staged changes.' };
  }

  const entries = parseNameStatus(nsRes.stdout);
  const errors = [];

  // 1. Collect Protected Paths (always-blocked approval/mechanism files vs standard Protected Paths)
  const alwaysBlockedHits = [];
  const protectedHits = [];
  for (const entry of entries) {
    for (const p of entry.paths) {
      const hit = matchProtectedPath(p);
      if (!hit) continue;
      const record = { path: hit.normalizedPath, rule: hit.ruleId, status: entry.status };
      if (hit.alwaysBlock) {
        alwaysBlockedHits.push(record);
      } else {
        protectedHits.push(record);
      }
    }
  }
  if (alwaysBlockedHits.length > 0) {
    const details = alwaysBlockedHits.map((h) => `${h.status}:${h.path} (${h.rule})`).join(', ');
    errors.push(
      `[OWNER_TICKET_TAMPER_FORBIDDEN] Staged commit touches forbidden Owner/Remote approval mechanism file(s): ${details}. Agents cannot create/modify/delete approval tickets or mechanism files.`,
    );
  }

  // 2. Mass file deletion guard
  const deletedFiles = entries.filter((e) => e.status === 'D').map((e) => e.primaryPath);
  if (
    deletedFiles.length >= maxDeletes &&
    !isApprovedForGroup('D-DESTRUCTIVE_FS_GIT', env, { cwd })
  ) {
    errors.push(
      `[OWNER_GATE_MASS_DELETE] Staged commit deletes ${deletedFiles.length} file(s) (threshold: >= ${maxDeletes}). Archive first. ${OWNER_APPROVAL_HINT} Sample: ${deletedFiles.slice(0, 5).join(', ')}`,
    );
  }

  // 3a. Destructive SQL in staged .sql files
  const sqlFindings = [];
  for (const entry of entries) {
    if (entry.status === 'D') continue;
    if (/\.sql$/i.test(entry.primaryPath)) {
      sqlFindings.push(...scanStagedSqlFile(cwd, entry.primaryPath));
    }
  }

  // 3b & 4. Staged diff scan (merge markers, secrets, destructive SQL in scripts/code)
  const diffRes = runGit(['diff', '--cached', '--unified=0', '--no-color'], cwd);
  const diffScan =
    diffRes.status === 0 && diffRes.stdout
      ? scanStagedDiff(diffRes.stdout)
      : { mergeConflicts: [], secretFindings: [], sqlFindings: [] };

  const allSqlFindings = [...sqlFindings, ...diffScan.sqlFindings];
  if (allSqlFindings.length > 0 && !isApprovedForGroup('C-DESTRUCTIVE_DB', env, { cwd })) {
    const details = allSqlFindings.map((f) => `${f.file}:${f.line} [${f.rule}]`).join(', ');
    errors.push(
      `[OWNER_GATE_DESTRUCTIVE_DB] Unapproved destructive SQL detected: ${details}. ${OWNER_APPROVAL_HINT} SQL migration còn cần dòng '-- allow-destructive-migration: <item>'.`,
    );
  }

  if (diffScan.mergeConflicts.length > 0) {
    const details = diffScan.mergeConflicts.map((m) => `${m.file}:${m.line}`).join(', ');
    errors.push(`[MERGE_CONFLICT_MARKER] Unresolved Git merge conflict markers found: ${details}.`);
  }

  if (diffScan.secretFindings.length > 0) {
    const details = diffScan.secretFindings
      .map((s) => `${s.file}:${s.line} [${s.rule}]`)
      .join(', ');
    errors.push(
      `[SECRET_LEAK_GUARD] Potential secret/credential detected in staged diff: ${details}. Remove secret and rotate if exposed.`,
    );
  }

  // 5. Protected Paths: chặn cứng khi chưa có duyệt của chủ nhân (không còn phiếu commit)
  if (protectedHits.length > 0) {
    const hitPathList = protectedHits.map((h) => h.path);
    const approved = isApprovedForGroup('E-PROTECTED_PATH', env, {
      cwd,
      protectedPaths: hitPathList,
    });
    if (!approved) {
      const details = protectedHits.map((h) => `${h.status}:${h.path} (${h.rule})`).join(', ');
      errors.push(
        `[OWNER_GATE_PROTECTED_PATH] Staged commit touches Protected Path(s): ${details}. ${OWNER_APPROVAL_HINT}`,
      );
    }
  }

  return {
    ok: errors.length === 0,
    errors,
    stagedCount: entries.length,
    deletedCount: deletedFiles.length,
  };
}

export function runCli() {
  const args = process.argv.slice(2);
  let cwd = process.cwd();
  for (let i = 0; i < args.length; i += 1) {
    if (args[i] === '--cwd' && args[i + 1]) {
      cwd = path.resolve(args[i + 1]);
      i += 1;
    }
  }

  const result = runPreCommitGuard(cwd, process.env);
  if (!result.ok) {
    console.error('[dev2-pre-commit-guard] COMMIT BLOCKED:');
    for (const err of result.errors) {
      console.error(`  - ${err}`);
    }
    console.error(
      '  -> Báo Coordinator để chủ nhân duyệt trên item (`Needs you`). Không bao giờ dùng `--no-verify`.',
    );
    process.exit(1);
  }
  console.log(
    `[dev2-pre-commit-guard] PASS (${result.stagedCount ?? 0} staged file(s), 0 violations).`,
  );
  process.exit(0);
}

const isDirect =
  process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));
if (isDirect) {
  runCli();
}
