#!/usr/bin/env node
/**
 * Dev2 Remote Approval Core Library (Patch Artifact — NOT YET APPLIED to _workspace/hooks)
 *
 * Zero external dependencies (Node.js built-ins only).
 * Implements:
 *   1. Fixed Orca binary invocation (anti-PATH-spoofing, shell: false)
 *   2. Coordinator identity verification (bot:claude, botHome:true, active working, non-worker)
 *   3. Real Orca `bot item show <n> --json` Owner-reply evidence verification + anti-replay
 *   4. Append-only SHA-256 hash-chained audit ledger (`remote-approval-audit.jsonl`)
 *   5. One-time TTL ticket lifecycle with atomic lockfile + dual-stage `commit` reservation
 *   6. Fail-closed Staging vs PROD deploy target classification (`deploy-targets.json`)
 *   7. Non-delegable hard-block predicates (self-protection, force-push, shell-chaining, hook-bypass)
 */
import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export const FIXED_ORCA_BIN =
  'C:\\Users\\Admin\\AppData\\Local\\Programs\\orca\\resources\\bin\\orca.exe';

export const COORDINATOR_BOT_NAME = 'claude';
export const ALLOWED_REMOTE_ACTIONS = new Set(['paths', 'commit', 'push', 'deploy:staging']);
export const FIXED_PROJECTS_ROOT = 'c:/dev2/projects';
export const DEFAULT_REMOTE_TTL_SEC = 600; // 10 minutes
export const MAX_REMOTE_TTL_SEC = 900; // 15 minutes hard ceiling
export const COMMIT_RESERVATION_WINDOW_MS = 15_000; // 15s bridge between PreToolUse and pre-commit
export const MAX_EVIDENCE_AGE_MS = 24 * 60 * 60 * 1000; // 24 hours
export const LOCK_TIMEOUT_MS = 5_000;
export const LOCK_STALE_MS = 15_000;

export const SELF_PROTECTION_PATH_RULES = [
  { id: 'workspace-hooks', re: /(^|\/)_workspace\/hooks(?:\/|$)/i },
  {
    id: 'workspace-template-hooks',
    re: /(^|\/)_workspace\/templates\/quality-gate\/hooks(?:\/|$)/i,
  },
  { id: 'quality-gate-scripts', re: /(^|\/)scripts\/quality-gate(?:\/|$)/i },
  { id: 'git-hooks', re: /(^|\/)\.husky(?:\/|$)/i },
  { id: 'agent-settings-hooks', re: /(^|\/)\.claude\/(?:settings[^/]*|hooks(?:\/|$))/i },
  { id: 'owner-approval-ticket', re: /(^|\/)\.dev2-owner-approve(?:\.json)?$/i },
  { id: 'owner-approve-cli', re: /(^|\/)owner-approve\.mjs$/i },
  { id: 'remote-approval-dir', re: /(^|\/)\.dev2-remote-approval(?:\/|$)/i },
  {
    id: 'remote-approval-files',
    re: /(^|\/)(?:remote-approval-(?:ticket\.json|audit\.jsonl|lib\.mjs)|issue-remote-ticket\.mjs|deploy-targets\.json)$/i,
  },
];

export const NON_DELEGABLE_GOVERNANCE_RULES = [
  { id: 'workspace-standard', re: /(^|\/)_workspace(?:\/|$)/i },
  { id: 'governance-soul', re: /(^|\/)SOUL\.md$/i },
];

export const REMOTE_PATHS_DELEGABLE_RULES = [
  { id: 'auth-rbac', re: /(^|\/)auth\//i },
  {
    id: 'tenant-isolation',
    re: /(^|\/)[^/]*(?:tenant|workspace-?scope)[^/]*\.(?:ts|tsx|js|jsx|mjs|cjs|sql|prisma)$/i,
  },
  { id: 'db-schema', re: /(^|\/)prisma\/schema\.prisma$/i },
  { id: 'db-migrations', re: /(^|\/)migrations\//i },
  { id: 'inter-app-contracts', re: /(^|\/)contracts\//i },
  { id: 'ci-workflow', re: /(^|\/)\.github\/workflows\//i },
  { id: 'governance-agents', re: /(^|\/)AGENTS\.md$/i },
  { id: 'project-dockerfile', re: /(^|\/)Dockerfile(?:\.[^/]+)?$/i },
  { id: 'semgrep-config', re: /(^|\/)\.semgrep\//i },
];

const ALLOWED_TICKET_KEYS = new Set([
  'schemaVersion',
  'ticketId',
  'action',
  'repo',
  'repoName',
  'target',
  'paths',
  'ttlSec',
  'issuedAt',
  'expiresAt',
  'issuer',
  'evidence',
  'ticketSha256',
  'auditSeq',
  'auditEntryHash',
  'status',
  'reservedAt',
  'reservationExpiresAt',
  'reservedCommandHash',
  'consumedAt',
  'consumedBy',
  'consumedCommandHash',
  'revoked',
  'revokedAt',
]);

export const PROD_PROTECTED_PATH_RE =
  /(^|\/)(?:docker-compose\.prod[^/]*\.ya?ml$|compose\.prod[^/]*\.ya?ml$|\.env(?:\.[^/]+)?$)/i;
const ENV_EXAMPLE_ALLOW_RE = /(^|\/)\.env(?:\.[a-z0-9._-]+)?\.(?:example|template|sample)$/i;

export function normalizePosixPath(rawPath) {
  if (!rawPath) return '';
  let p = String(rawPath)
    .trim()
    .replace(/^["'`]+|["'`]+$/g, '');
  if (!p) return '';
  p = p.replace(/\\/g, '/');
  const driveMatch = p.match(/^([A-Za-z]:)(\/.*)$/);
  if (driveMatch) {
    p = `${driveMatch[1].toLowerCase()}${path.posix.normalize(driveMatch[2])}`;
  } else {
    p = path.posix.normalize(p);
  }
  return p.replace(/^\.\//, '').replace(/\/+$/, '');
}

export function normalizeComparePath(rawPath) {
  return normalizePosixPath(rawPath).toLowerCase();
}

export function isSelfProtectionPath(rawPath) {
  const norm = normalizePosixPath(rawPath);
  if (!norm) return null;
  for (const rule of SELF_PROTECTION_PATH_RULES) {
    if (rule.re.test(norm)) {
      return { ruleId: rule.id, normalizedPath: norm };
    }
  }
  return null;
}

export function isNonDelegableProdOrSecretPath(rawPath) {
  const norm = normalizePosixPath(rawPath);
  if (!norm) return false;
  if (ENV_EXAMPLE_ALLOW_RE.test(norm)) return false;
  return PROD_PROTECTED_PATH_RE.test(norm);
}

export function isNonDelegableRemotePath(rawPath) {
  const norm = normalizePosixPath(rawPath);
  if (!norm) return null;
  const selfHit = isSelfProtectionPath(norm);
  if (selfHit) {
    return { category: 'self-protection', ruleId: selfHit.ruleId, normalizedPath: norm };
  }
  for (const rule of NON_DELEGABLE_GOVERNANCE_RULES) {
    if (rule.re.test(norm)) {
      return { category: 'governance-workspace', ruleId: rule.id, normalizedPath: norm };
    }
  }
  if (isNonDelegableProdOrSecretPath(norm)) {
    return { category: 'prod-or-secret', ruleId: 'prod-or-secret', normalizedPath: norm };
  }
  return null;
}

export function isDelegableProjectProtectedPath(relPath) {
  const norm = normalizePosixPath(relPath);
  if (!norm) return null;
  if (isNonDelegableRemotePath(norm)) return null;
  for (const rule of REMOTE_PATHS_DELEGABLE_RULES) {
    if (rule.re.test(norm)) {
      return { ruleId: rule.id, normalizedPath: norm };
    }
  }
  return null;
}

export function validateProjectsRepoPath(rawRepo) {
  const s = String(rawRepo || '').trim();
  if (!s || s.includes('\0') || hasShellChaining(s)) {
    return {
      ok: false,
      code: 'PATHS_REPO_OUTSIDE_PROJECTS',
      reason:
        'Parameter --repo for action `paths` must be a clean canonical path under C:\\Dev2\\projects\\<RepoName>.',
    };
  }
  if (/(?:^|[\\/])\.\.(?:[\\/]|$)/.test(s)) {
    return {
      ok: false,
      code: 'PATHS_REPO_OUTSIDE_PROJECTS',
      reason: 'Parameter --repo for action `paths` must not contain path traversal (`..`).',
    };
  }
  if (!/^[A-Za-z]:[\\/]/.test(s)) {
    return {
      ok: false,
      code: 'PATHS_REPO_OUTSIDE_PROJECTS',
      reason:
        'Parameter --repo for action `paths` must be an absolute Windows path under C:\\Dev2\\projects\\<RepoName>.',
    };
  }
  const resolved = path.win32.resolve(s);
  const canonical = normalizePosixPath(resolved);
  const lower = canonical.toLowerCase();
  const prefix = `${FIXED_PROJECTS_ROOT}/`;
  if (!lower.startsWith(prefix)) {
    return {
      ok: false,
      code: 'PATHS_REPO_OUTSIDE_PROJECTS',
      reason: `Action \`paths\` only allows --repo strictly inside C:\\Dev2\\projects\\<RepoName> (rejected: '${s}').`,
    };
  }
  const remainder = canonical.slice(prefix.length);
  if (!remainder || remainder.includes('/') || !/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(remainder)) {
    return {
      ok: false,
      code: 'PATHS_REPO_OUTSIDE_PROJECTS',
      reason: `Action \`paths\` requires a direct project root C:\\Dev2\\projects\\<RepoName> (rejected: '${s}').`,
    };
  }
  return { ok: true, canonicalRepo: canonical, repoName: remainder };
}

export function getRemoteStoragePaths(env = process.env, overrides = {}) {
  const baseDir =
    overrides.storageDir ||
    env.DEV2_REMOTE_APPROVAL_DIR ||
    path.join(os.homedir(), '.dev2-remote-approval');
  const ticketPath =
    overrides.ticketPath ||
    env.DEV2_REMOTE_TICKET_PATH ||
    path.join(baseDir, 'remote-approval-ticket.json');
  const auditPath =
    overrides.auditPath ||
    env.DEV2_REMOTE_AUDIT_PATH ||
    path.join(baseDir, 'remote-approval-audit.jsonl');
  const lockPath = `${ticketPath}.lock`;
  const deployTargetsPath =
    overrides.deployTargetsPath ||
    env.DEV2_DEPLOY_TARGETS_PATH ||
    path.join(__dirname, 'deploy-targets.json');
  return { baseDir, ticketPath, auditPath, lockPath, deployTargetsPath };
}

export function canonicalJson(value) {
  if (value === null || typeof value !== 'object') {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map((v) => canonicalJson(v)).join(',')}]`;
  }
  const keys = Object.keys(value).sort();
  const entries = keys
    .filter((k) => value[k] !== undefined)
    .map((k) => `${JSON.stringify(k)}:${canonicalJson(value[k])}`);
  return `{${entries.join(',')}}`;
}

export function sha256Hex(text) {
  return crypto.createHash('sha256').update(String(text), 'utf8').digest('hex');
}

export function computeTicketCoreHash(ticket) {
  const core = {
    schemaVersion: ticket.schemaVersion,
    ticketId: ticket.ticketId,
    action: ticket.action,
    repo: ticket.repo,
    repoName: ticket.repoName,
    target: ticket.target ?? null,
    paths: Array.isArray(ticket.paths) ? [...ticket.paths].sort() : [],
    ttlSec: ticket.ttlSec,
    issuedAt: ticket.issuedAt,
    expiresAt: ticket.expiresAt,
    issuer: ticket.issuer,
    evidence: ticket.evidence,
  };
  return sha256Hex(canonicalJson(core));
}

function sleepSync(ms) {
  const arr = new Int32Array(new SharedArrayBuffer(4));
  Atomics.wait(arr, 0, 0, ms);
}

export function withFileLock(lockPath, fn) {
  fs.mkdirSync(path.dirname(lockPath), { recursive: true });
  const deadline = Date.now() + LOCK_TIMEOUT_MS;
  let fd = null;
  while (fd === null) {
    try {
      fd = fs.openSync(lockPath, 'wx');
      fs.writeFileSync(fd, `${process.pid}:${Date.now()}\n`, 'utf8');
    } catch (err) {
      if (err && err.code === 'EEXIST') {
        try {
          const stat = fs.statSync(lockPath);
          if (Date.now() - stat.mtimeMs > LOCK_STALE_MS) {
            fs.unlinkSync(lockPath);
            continue;
          }
        } catch {
          // Lock vanished between checks; retry immediately
          continue;
        }
        if (Date.now() >= deadline) {
          throw new Error(`Timed out waiting for remote approval lock: ${lockPath}`);
        }
        sleepSync(25);
      } else {
        throw err;
      }
    }
  }
  try {
    return fn();
  } finally {
    try {
      fs.closeSync(fd);
    } catch {
      // ignore
    }
    try {
      fs.unlinkSync(lockPath);
    } catch {
      // ignore
    }
  }
}

export function atomicWriteJson(targetPath, obj) {
  fs.mkdirSync(path.dirname(targetPath), { recursive: true });
  const tmpPath = `${targetPath}.tmp.${process.pid}.${crypto.randomBytes(6).toString('hex')}`;
  fs.writeFileSync(tmpPath, `${JSON.stringify(obj, null, 2)}\n`, 'utf8');
  fs.renameSync(tmpPath, targetPath);
}

export function verifyAuditChain(auditPath) {
  if (!fs.existsSync(auditPath)) {
    return { ok: true, entries: [], lastSeq: 0, lastHash: 'GENESIS' };
  }
  let raw = '';
  try {
    raw = fs.readFileSync(auditPath, 'utf8');
  } catch (err) {
    return {
      ok: false,
      code: 'AUDIT_READ_ERROR',
      reason: `Cannot read audit ledger: ${err.message}`,
      entries: [],
    };
  }
  const lines = raw
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0);

  const entries = [];
  let expectedSeq = 1;
  let expectedPrevHash = 'GENESIS';

  for (let i = 0; i < lines.length; i += 1) {
    let entry;
    try {
      entry = JSON.parse(lines[i]);
    } catch {
      return {
        ok: false,
        code: 'AUDIT_CHAIN_BROKEN',
        reason: `Audit ledger line ${i + 1} is invalid JSON.`,
        entries,
      };
    }
    if (!entry || typeof entry !== 'object') {
      return {
        ok: false,
        code: 'AUDIT_CHAIN_BROKEN',
        reason: `Audit ledger line ${i + 1} is not an object.`,
        entries,
      };
    }
    if (entry.seq !== expectedSeq) {
      return {
        ok: false,
        code: 'AUDIT_CHAIN_BROKEN',
        reason: `Audit ledger sequence gap at line ${i + 1}: expected ${expectedSeq}, got ${entry.seq}.`,
        entries,
      };
    }
    if (entry.prevHash !== expectedPrevHash) {
      return {
        ok: false,
        code: 'AUDIT_CHAIN_BROKEN',
        reason: `Audit ledger prevHash mismatch at seq ${entry.seq}.`,
        entries,
      };
    }
    const { entryHash, ...rest } = entry;
    const recomputed = sha256Hex(canonicalJson(rest));
    if (typeof entryHash !== 'string' || entryHash !== recomputed) {
      return {
        ok: false,
        code: 'AUDIT_CHAIN_BROKEN',
        reason: `Audit ledger entryHash tampered at seq ${entry.seq}.`,
        entries,
      };
    }
    entries.push(entry);
    expectedSeq += 1;
    expectedPrevHash = entryHash;
  }

  return {
    ok: true,
    entries,
    lastSeq: expectedSeq - 1,
    lastHash: expectedPrevHash,
  };
}

export function appendAuditEntry(auditPath, record, now = Date.now()) {
  fs.mkdirSync(path.dirname(auditPath), { recursive: true });
  const chain = verifyAuditChain(auditPath);
  if (!chain.ok) {
    throw new Error(`[${chain.code}] ${chain.reason}`);
  }
  const body = {
    seq: chain.lastSeq + 1,
    at: now,
    iso: new Date(now).toISOString(),
    ...record,
    prevHash: chain.lastHash,
  };
  const entryHash = sha256Hex(canonicalJson(body));
  const fullEntry = { ...body, entryHash };
  fs.appendFileSync(auditPath, `${canonicalJson(fullEntry)}\n`, 'utf8');
  return fullEntry;
}

/**
 * Default Orca CLI runner using ONLY the immutable FIXED_ORCA_BIN path (never PATH).
 */
export function runFixedOrcaJson(args, options = {}) {
  const binPath = FIXED_ORCA_BIN;
  if (!fs.existsSync(binPath)) {
    return {
      ok: false,
      error: { code: 'ORCA_BIN_MISSING', message: `Fixed Orca binary not found at ${binPath}` },
    };
  }
  try {
    const stdout = execFileSync(binPath, args, {
      cwd: options.cwd || process.cwd(),
      env: options.env || process.env,
      encoding: 'utf8',
      shell: false,
      timeout: options.timeoutMs || 15_000,
      maxBuffer: 10 * 1024 * 1024,
      windowsHide: true,
    });
    return JSON.parse(stdout.trim());
  } catch (err) {
    const out = String(err?.stdout || '').trim();
    if (out) {
      try {
        return JSON.parse(out);
      } catch {
        // fall through
      }
    }
    return {
      ok: false,
      error: {
        code: 'ORCA_EXEC_ERROR',
        message: String(err?.stderr || err?.message || 'Orca CLI execution failed').trim(),
      },
    };
  }
}

/**
 * Verifies caller is genuinely the active Orca Coordinator (`bot:claude`, `botHome:true`),
 * NOT a dispatched worker (`structworker_*`), subagent, or spoofed env caller.
 */
export function verifyCoordinatorIdentity(options = {}) {
  const env = options.env || process.env;
  const cwd = options.cwd || process.cwd();
  const orcaRunner = options.orcaRunner || runFixedOrcaJson;

  // 1. Reject dispatched worker handles unconditionally
  const termHandle = String(env.ORCA_TERMINAL_HANDLE || '').trim();
  if (/^structworker_/i.test(termHandle)) {
    return {
      ok: false,
      code: 'CALLER_IS_DISPATCHED_WORKER',
      reason: `Dispatched worker context (${termHandle}) is forbidden from issuing remote approval tickets.`,
    };
  }

  // 2. Require Orca agent session ID (never trust self-declared bot/caller env vars)
  const callerSessionId = String(env.ORCA_AGENT_SESSION_ID || '').trim();
  if (!callerSessionId) {
    return {
      ok: false,
      code: 'MISSING_ORCA_SESSION',
      reason: 'Missing ORCA_AGENT_SESSION_ID; cannot verify coordinator runtime identity.',
    };
  }

  // 3. Query live Orca runtime worktree state via fixed binary
  const psRes = orcaRunner(['worktree', 'ps', '--json'], { cwd, env });
  if (!psRes || psRes.ok !== true || !Array.isArray(psRes.result?.worktrees)) {
    return {
      ok: false,
      code: 'ORCA_RUNTIME_UNAVAILABLE',
      reason: `Unable to query Orca runtime via worktree ps: ${psRes?.error?.message || 'invalid response'}`,
    };
  }

  const worktrees = psRes.result.worktrees;

  // 4. Reject if callerSessionId appears anywhere as a child/worker or in a non-claude worktree
  for (const wt of worktrees) {
    const agents = Array.isArray(wt.agents) ? wt.agents : [];
    for (const ag of agents) {
      if (ag.orcaSessionId === callerSessionId) {
        const isClaudeHome =
          String(wt.bot || '').toLowerCase() === COORDINATOR_BOT_NAME && wt.botHome === true;
        if (!isClaudeHome) {
          return {
            ok: false,
            code: 'CALLER_NOT_COORDINATOR_WORKTREE',
            reason: `Session ${callerSessionId} belongs to non-coordinator worktree '${wt.displayName || wt.path}'.`,
          };
        }
        if (ag.parentPaneKey !== null && ag.parentPaneKey !== undefined) {
          return {
            ok: false,
            code: 'CALLER_IS_SUBAGENT_OR_WORKER',
            reason: `Session ${callerSessionId} has parentPaneKey (${ag.parentPaneKey}); only root coordinator may issue tickets.`,
          };
        }
      }
    }
  }

  // 5. Locate claude botHome worktree and verify callerSessionId is actively working
  const claudeHome = worktrees.find(
    (wt) => String(wt.bot || '').toLowerCase() === COORDINATOR_BOT_NAME && wt.botHome === true,
  );
  if (!claudeHome) {
    return {
      ok: false,
      code: 'COORDINATOR_HOME_NOT_FOUND',
      reason: 'No active botHome worktree found for coordinator `claude` in Orca runtime.',
    };
  }

  const activeClaudeAgent = (Array.isArray(claudeHome.agents) ? claudeHome.agents : []).find(
    (ag) =>
      ag.orcaSessionId === callerSessionId &&
      (ag.parentPaneKey === null || ag.parentPaneKey === undefined) &&
      (ag.state === 'working' || ag.mainAgent?.state === 'working'),
  );
  if (!activeClaudeAgent) {
    return {
      ok: false,
      code: 'COORDINATOR_NOT_ACTIVE',
      reason: `Coordinator 'claude' session '${callerSessionId}' is not currently 'working' in botHome.`,
    };
  }

  // 6. Verify caller CWD is inside claude's botHome path
  const normHomePath = normalizeComparePath(claudeHome.path);
  const normCwd = normalizeComparePath(cwd);
  if (!normHomePath || !(normCwd === normHomePath || normCwd.startsWith(`${normHomePath}/`))) {
    return {
      ok: false,
      code: 'CALLER_CWD_OUTSIDE_COORDINATOR_HOME',
      reason: `Caller cwd '${cwd}' is outside coordinator botHome '${claudeHome.path}'.`,
    };
  }

  // 7. Verify Orca runtime's own implicit bot binding (calling `bot item list --json` WITHOUT `--bot`)
  const botCtxRes = orcaRunner(['bot', 'item', 'list', '--json'], { cwd, env });
  if (
    !botCtxRes ||
    botCtxRes.ok !== true ||
    String(botCtxRes.result?.botName || '').toLowerCase() !== COORDINATOR_BOT_NAME
  ) {
    return {
      ok: false,
      code: 'ORCA_BOT_BINDING_MISMATCH',
      reason: `Orca runtime did not bind calling context to bot '${COORDINATOR_BOT_NAME}': ${botCtxRes?.error?.message || botCtxRes?.result?.botName || 'unknown'}`,
    };
  }

  return {
    ok: true,
    identity: {
      bot: COORDINATOR_BOT_NAME,
      botId: String(botCtxRes.result?.botId || ''),
      sessionId: callerSessionId,
      homePath: normalizePosixPath(claudeHome.path),
      pid: process.pid,
      cwd: normalizePosixPath(cwd),
    },
  };
}

// ============================================================================
// Owner Reply Approval Intent Classifier (Fail-Closed, Vietnamese + English)
// ============================================================================
const NEGATIVE_OR_DEFER_RE =
  /(?:không\s+duyệt|khong\s+duyet|từ\s+chối|tu\s+choi|không\s+đồng\s+ý|khong\s+dong\s+y|không\s+cho|khong\s+cho|không\s+deploy|khong\s+deploy|không\s+push|khong\s+push|không\s+commit|khong\s+commit|hủy\b|huy\b|dừng\b|dung\s+lai|tạm\s+dừng|tam\s+dung|ngừng\b|ngung\b|hoãn\b|hoan\b|chưa\s+duyệt|chua\s+duyet|để\s+(?:a|anh)\s+tự|de\s+(?:a|anh)\s+tu|\b(?:a|anh)\s+tự\s+(?:làm|commit|push|deploy|chạy|xử\s+lý)|chờ\s+(?:a|anh)|cho\s+(?:a|anh)|đợi\s+(?:a|anh)|doi\s+(?:a|anh)|\b(?:reject|rejected|deny|denied|decline|declined|cancel|canceled|cancelled|abort|stop|defer|postpone|hold|nope|refuse|disapprove|do\s+not|don't|never|wait\s+for\s+me|i\s+will\s+do\s+it)\b|(?:^|[\s,.;:!?])no(?:[\s,.;:!?]|$))/i;

const POSITIVE_APPROVAL_RE =
  /(?:duyệt|duyet|đồng\s+ý|dong\s+y|chấp\s+thuận|chap\s+thuan|cho\s+phép|cho\s+phep|xác\s+nhận|xac\s+nhan|tiến\s+hành|tien\s+hanh|làm\s+tiếp|lam\s+tiep|làm\s+ngay|lam\s+ngay|làm\s+đi|lam\s+di|được\s+phép|duoc\s+phep|cấp\s+phiếu|cap\s+phieu|đã\s+mở\s+phiếu|\b(?:approve|approved|confirm|confirmed|proceed|go\s+ahead|yes|lgtm|ok|okay|oke|granted|authorized|authorised)\b)/i;

export function extractOwnerAnswerSegments(rawText) {
  const text = String(rawText || '').trim();
  if (!text) return '';
  const lines = text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  const answerSides = [];
  for (const line of lines) {
    const arrowIdx = line.indexOf('→');
    if (arrowIdx !== -1) {
      answerSides.push(line.slice(arrowIdx + 1).trim());
    } else {
      answerSides.push(line);
    }
  }
  return answerSides.join('\n').trim();
}

export function classifyOwnerReplyIntent(rawText) {
  const answerText = extractOwnerAnswerSegments(rawText);
  if (!answerText) {
    return { approved: false, code: 'OWNER_REPLY_EMPTY', reason: 'Owner reply text is empty.' };
  }
  if (NEGATIVE_OR_DEFER_RE.test(answerText)) {
    return {
      approved: false,
      code: 'OWNER_REPLY_NEGATIVE_OR_DEFERRED',
      reason: `Owner reply contains refusal/deferral language: "${answerText.slice(0, 120)}"`,
    };
  }
  if (!POSITIVE_APPROVAL_RE.test(answerText)) {
    return {
      approved: false,
      code: 'OWNER_REPLY_AMBIGUOUS',
      reason: `Owner reply lacks explicit affirmative approval phrasing (fail-closed): "${answerText.slice(0, 120)}"`,
    };
  }
  return { approved: true, answerText };
}

function escapeRegExp(str) {
  return String(str).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function textMatchesRepoName(combinedText, repoName) {
  if (!repoName) return false;
  const re = new RegExp(`(^|[^a-z0-9_-])${escapeRegExp(repoName)}([^a-z0-9_-]|$)`, 'i');
  return re.test(combinedText);
}

function textMatchesActionScope(combinedText, answerText, action, targetId) {
  if (action === 'paths') {
    const hasPathsContext =
      /(?:protected\s*paths?|đường\s+dẫn\s+bảo\s+vệ|duong\s+dan\s+bao\s+ve|vùng\s+bảo\s+vệ|vung\s+bao\s+ve|phiếu\s+paths|phieu\s+paths|--action\s+paths|kiến\s+trúc|kien\s+truc|\barchitecture\b|\bschema(?:\.prisma)?\b|\bprisma\b|\bmigrations?\b|\bauth(?:entication|orization)?\b|\brbac\b|\babac\b|\btenant(?:s|[-_a-z0-9]*)?\b|workspace-?scope|\bcontracts?\b|\.github\/workflows|\bworkflows?\b|\bci(?:\/cd)?\b|\bAGENTS\.md\b|\bDockerfile\b|\.semgrep\b|\bsemgrep\b)/i.test(
        combinedText,
      );
    if (!hasPathsContext) return false;
    if (
      /(?:không\s+sửa\s+(?:protected|schema|auth|code|file)|khong\s+sua\s+(?:protected|schema|auth|code|file)|chỉ\s+đọc|chi\s+doc|\bread-?only\b|no\s+edit)/i.test(
        answerText,
      )
    ) {
      return false;
    }
    return true;
  }
  if (action === 'commit') {
    return /\bcommit\b/i.test(combinedText);
  }
  if (action === 'push') {
    return /\bpush\b/i.test(combinedText);
  }
  if (action === 'deploy:staging') {
    const hasStaging = /\bstaging\b/i.test(combinedText);
    const hasDeploy = /\bdeploy\b|triển\s+khai|trien\s+khai/i.test(combinedText);
    if (!hasStaging || !hasDeploy) return false;
    // Reject if the owner's selected answer specifically excluded deploy
    if (/(?:không\s+deploy|khong\s+deploy|no\s+deploy)/i.test(answerText)) return false;
    // If targetId is given, make sure nothing explicitly contradicts it (optional explicit match if mentioned)
    if (
      targetId &&
      /\bprod(?:uction)?\b/i.test(answerText) &&
      !/vẫn\s+hỏi|không\s+deploy\s+prod|chặn\s+prod|not\s+prod/i.test(answerText)
    ) {
      return false;
    }
    return true;
  }
  return false;
}

/**
 * Verifies Owner approval evidence directly from `orca.exe bot item show <item> --json`.
 * Mirrors exact observed Orca JSON schema:
 *   - askEvent: kind='commented', actor.kind='bot', data.ask.questions[] + status to='needs_you'
 *   - answerEvent: kind='commented', actor.kind='owner', data.answers === askEvent.id
 *     + status actor.kind='owner', data.from='needs_you', data.cause='answer'
 */
export function verifyOwnerApprovalEvidence(options) {
  const {
    itemNumber,
    action,
    repoName,
    target = null,
    expectedBotId = null,
    requestedEventId = null,
    now = Date.now(),
    maxEvidenceAgeMs = MAX_EVIDENCE_AGE_MS,
    orcaRunner = runFixedOrcaJson,
    cwd = process.cwd(),
    env = process.env,
    auditEntries = [],
  } = options;

  const showRes = orcaRunner(['bot', 'item', 'show', String(itemNumber), '--json'], { cwd, env });
  if (
    !showRes ||
    showRes.ok !== true ||
    !showRes.result?.item ||
    !Array.isArray(showRes.result?.events)
  ) {
    return {
      ok: false,
      code: 'ITEM_FETCH_FAILED',
      reason: `Failed to fetch item ${itemNumber} from Orca runtime: ${showRes?.error?.message || 'invalid response'}`,
    };
  }

  const item = showRes.result.item;
  const events = showRes.result.events;

  if (Number(item.number) !== Number(itemNumber)) {
    return {
      ok: false,
      code: 'ITEM_NUMBER_MISMATCH',
      reason: `Requested item ${itemNumber} but Orca returned item ${item.number}.`,
    };
  }

  if (String(item.owner?.name || '').toLowerCase() !== COORDINATOR_BOT_NAME) {
    return {
      ok: false,
      code: 'ITEM_NOT_OWNED_BY_COORDINATOR',
      reason: `Item #${itemNumber} is owned by '${item.owner?.name || 'unknown'}', not '${COORDINATOR_BOT_NAME}'.`,
    };
  }

  if (expectedBotId && item.owner?.botId && item.owner.botId !== expectedBotId) {
    return {
      ok: false,
      code: 'ITEM_BOT_ID_MISMATCH',
      reason: `Item #${itemNumber} owner botId '${item.owner.botId}' does not match coordinator botId '${expectedBotId}'.`,
    };
  }

  if (item.status === 'canceled' || item.status === 'done') {
    return {
      ok: false,
      code: 'ITEM_NOT_ACTIVE',
      reason: `Item #${itemNumber} has closed status '${item.status}' and cannot mint new tickets.`,
    };
  }

  // Index ask events authored by coordinator claude
  const askEvents = new Map();
  for (let i = 0; i < events.length; i += 1) {
    const ev = events[i];
    if (
      ev &&
      ev.kind === 'commented' &&
      ev.actor?.kind === 'bot' &&
      ev.actor?.botId === item.owner?.botId &&
      ev.data?.ask &&
      Array.isArray(ev.data.ask.questions) &&
      ev.data.ask.questions.length > 0
    ) {
      // Confirm a needs_you status transition followed this ask
      const hasNeedsYouStatus = events.some(
        (sev, sIdx) =>
          sIdx >= i && sev.kind === 'status' && sev.data?.to === 'needs_you' && sev.at >= ev.at,
      );
      if (hasNeedsYouStatus) {
        askEvents.set(ev.id, { ev, index: i });
      }
    }
  }

  if (askEvents.size === 0) {
    return {
      ok: false,
      code: 'NO_NEEDS_YOU_QUESTION',
      reason: `Item #${itemNumber} has no coordinator 'Needs you' question event.`,
    };
  }

  // Find valid Owner reply events linked to an askEvent
  const validOwnerReplies = [];
  for (let i = 0; i < events.length; i += 1) {
    const ev = events[i];
    if (!ev || ev.kind !== 'commented') continue;
    // CRITICAL: Must strictly be actor.kind === 'owner'
    if (ev.actor?.kind !== 'owner') continue;
    const answersId = ev.data?.answers;
    if (typeof answersId !== 'string' || !askEvents.has(answersId)) continue;
    const askRec = askEvents.get(answersId);
    if (i <= askRec.index || ev.at < askRec.ev.at) continue;

    // Verify matching Owner status transition from needs_you (cause: 'answer')
    const hasOwnerAnswerStatus = events.some(
      (sev, sIdx) =>
        sIdx >= i &&
        sev.kind === 'status' &&
        sev.actor?.kind === 'owner' &&
        sev.data?.from === 'needs_you' &&
        sev.data?.cause === 'answer' &&
        sev.at >= ev.at,
    );
    if (!hasOwnerAnswerStatus) continue;

    validOwnerReplies.push({
      askEvent: askRec.ev,
      askIndex: askRec.index,
      replyEvent: ev,
      replyIndex: i,
    });
  }

  if (validOwnerReplies.length === 0) {
    return {
      ok: false,
      code: 'NO_OWNER_REPLY',
      reason: `Item #${itemNumber} has no verified human Owner reply to a 'Needs you' question (bot/agent comments are rejected).`,
    };
  }

  // Select requested eventId or the latest valid owner reply
  let selected = null;
  if (requestedEventId) {
    selected = validOwnerReplies.find((r) => r.replyEvent.id === requestedEventId) || null;
    if (!selected) {
      return {
        ok: false,
        code: 'OWNER_EVENT_NOT_FOUND',
        reason: `Owner reply event '${requestedEventId}' not found or not a verified Owner answer on item #${itemNumber}.`,
      };
    }
  } else {
    selected = validOwnerReplies[validOwnerReplies.length - 1];
  }

  // Reject if a newer unanswered Needs you question is still open on the item
  const hasNewerUnansweredAsk = Array.from(askEvents.values()).some(
    (askRec) =>
      askRec.index > selected.replyIndex &&
      !validOwnerReplies.some((r) => r.askEvent.id === askRec.ev.id),
  );
  if (item.status === 'needs_you' || hasNewerUnansweredAsk) {
    return {
      ok: false,
      code: 'ITEM_PENDING_NEEDS_YOU',
      reason: `Item #${itemNumber} still has an unanswered 'Needs you' question awaiting Owner.`,
    };
  }

  // Reject if any later Owner comment rejects/cancels after the selected reply
  for (let i = selected.replyIndex + 1; i < events.length; i += 1) {
    const later = events[i];
    if (later?.kind === 'commented' && later.actor?.kind === 'owner') {
      const laterText = extractOwnerAnswerSegments(later.data?.text || '');
      if (NEGATIVE_OR_DEFER_RE.test(laterText)) {
        return {
          ok: false,
          code: 'OWNER_LATER_REVOKED',
          reason: `Later Owner comment (${later.id}) revoked or paused approval on item #${itemNumber}.`,
        };
      }
    }
  }

  // Check evidence freshness
  const replyAt = Number(selected.replyEvent.at);
  if (!Number.isFinite(replyAt) || now - replyAt > maxEvidenceAgeMs) {
    return {
      ok: false,
      code: 'OWNER_EVIDENCE_EXPIRED',
      reason: `Owner reply (${selected.replyEvent.id}) is older than maximum evidence age (${Math.round(maxEvidenceAgeMs / 3600000)}h).`,
    };
  }

  // Check anti-replay against verified audit ledger (1 ownerEventId -> 1 ticket EVER)
  const alreadyReplayed = auditEntries.some(
    (entry) =>
      entry.eventType === 'TICKET_ISSUED' &&
      Number(entry.evidence?.itemNumber) === Number(itemNumber) &&
      entry.evidence?.ownerEventId === selected.replyEvent.id,
  );
  if (alreadyReplayed) {
    return {
      ok: false,
      code: 'OWNER_EVENT_REPLAY_FORBIDDEN',
      reason: `Owner reply event '${selected.replyEvent.id}' on item #${itemNumber} was already used to issue a ticket (anti-replay).`,
    };
  }

  // Verify Owner reply is clearly affirmative (fail-closed)
  const intent = classifyOwnerReplyIntent(selected.replyEvent.data?.text || '');
  if (!intent.approved) {
    return {
      ok: false,
      code: intent.code,
      reason: intent.reason,
    };
  }

  // Verify repo & action scope match the item + askEvent + owner reply
  const askTextParts = [
    item.title || '',
    item.description || '',
    selected.askEvent.data?.text || '',
    selected.askEvent.data?.ask?.context || '',
    ...(selected.askEvent.data?.ask?.questions || []).map((q) => q.prompt || ''),
    intent.answerText,
  ];
  const combinedText = askTextParts.join('\n');

  if (!textMatchesRepoName(combinedText, repoName)) {
    return {
      ok: false,
      code: 'SCOPE_REPO_MISMATCH',
      reason: `Requested repo '${repoName}' does not appear in Owner-approved item #${itemNumber} / ask '${selected.askEvent.id}'.`,
    };
  }

  if (!textMatchesActionScope(combinedText, intent.answerText, action, target)) {
    return {
      ok: false,
      code: 'SCOPE_ACTION_MISMATCH',
      reason: `Requested action '${action}' is not explicitly covered by Owner-approved item #${itemNumber} / ask '${selected.askEvent.id}'.`,
    };
  }

  return {
    ok: true,
    evidence: {
      itemNumber: Number(item.number),
      itemUid: String(item.uid || ''),
      askEventId: String(selected.askEvent.id),
      ownerEventId: String(selected.replyEvent.id),
      ownerRequestId: selected.replyEvent.data?.requestId || null,
      ownerDevice: selected.replyEvent.actor?.device || 'desktop',
      ownerRepliedAt: replyAt,
      ownerReplyExcerpt: intent.answerText.slice(0, 160),
    },
  };
}

// ============================================================================
// Fail-Closed Staging vs PROD Deploy Target Classification
// ============================================================================
export const SHELL_CHAINING_RE = /(?:&&|\|\||[;|\r\n`]|(?:\$\()|\$?\{[^}]*\}|[<>])/;

export function hasShellChaining(command) {
  return SHELL_CHAINING_RE.test(String(command || ''));
}

export function hasUnsafeShellChainingForPaths(command) {
  const s = String(command || '');
  if (/(?:&&|\|\||[\r\n`]|(?:\$\()|\$?\{[^}]*\}|<)/.test(s)) return true;
  let inSingle = false;
  let inDouble = false;
  for (let i = 0; i < s.length; i += 1) {
    const ch = s[i];
    if (ch === '\\' && inDouble && i + 1 < s.length) {
      i += 1;
      continue;
    }
    if (ch === "'" && !inDouble) {
      inSingle = !inSingle;
      continue;
    }
    if (ch === '"' && !inSingle) {
      inDouble = !inDouble;
      continue;
    }
    if (!inSingle && !inDouble && (ch === ';' || ch === '|')) {
      return true;
    }
  }
  return false;
}

export function loadDeployTargetsConfig(deployTargetsPath) {
  try {
    if (!deployTargetsPath || !fs.existsSync(deployTargetsPath)) {
      return { ok: false, code: 'DEPLOY_TARGETS_MISSING', config: null };
    }
    const parsed = JSON.parse(fs.readFileSync(deployTargetsPath, 'utf8'));
    if (!parsed || parsed.schemaVersion !== 1 || typeof parsed.stagingTargets !== 'object') {
      return { ok: false, code: 'DEPLOY_TARGETS_INVALID', config: null };
    }
    return { ok: true, config: parsed };
  } catch (err) {
    return { ok: false, code: 'DEPLOY_TARGETS_PARSE_ERROR', reason: err.message, config: null };
  }
}

export function findStagingTargetEntry(config, repoName, targetId) {
  if (!config || !repoName || !targetId) return null;
  const repoKey = Object.keys(config.stagingTargets || {}).find(
    (k) => k.toLowerCase() === String(repoName).toLowerCase(),
  );
  if (!repoKey) return null;
  const list = config.stagingTargets[repoKey];
  if (!Array.isArray(list)) return null;
  return (
    list.find((t) => String(t.id || '').toLowerCase() === String(targetId).toLowerCase()) || null
  );
}

function tokenizeCommandSimple(command) {
  const tokens = [];
  const re = /"([^"]*)"|'([^']*)'|(\S+)/g;
  let m = re.exec(command);
  while (m !== null) {
    tokens.push(m[1] ?? m[2] ?? m[3]);
    m = re.exec(command);
  }
  return tokens;
}

function hasProdIndicator(command, config) {
  const lower = String(command || '').toLowerCase();
  const defaultKeywords = [
    'prod',
    'production',
    'docker-compose.prod',
    'compose.prod',
    '.env.prod',
    '.env.production',
    'deploy:prod',
    'deploy:vps',
    'deploy-prod',
  ];
  const keywords = Array.isArray(config?.prodIndicators?.keywords)
    ? config.prodIndicators.keywords
    : defaultKeywords;
  for (const kw of keywords) {
    const k = String(kw || '')
      .trim()
      .toLowerCase();
    if (!k) continue;
    const re = new RegExp(`(^|[^a-z0-9])${escapeRegExp(k)}([^a-z0-9]|$)`, 'i');
    if (re.test(lower)) return { hit: true, indicator: k };
  }
  const hosts = Array.isArray(config?.prodIndicators?.hosts) ? config.prodIndicators.hosts : [];
  for (const host of hosts) {
    const h = String(host || '')
      .trim()
      .toLowerCase();
    if (h && lower.includes(h)) return { hit: true, indicator: h };
  }
  return { hit: false };
}

function matchesNormalizedEntry(candidate, allowedList) {
  const normCandidate = normalizeComparePath(candidate);
  if (!normCandidate || !Array.isArray(allowedList)) return false;
  return allowedList.some((item) => normalizeComparePath(item) === normCandidate);
}

/**
 * Classifies a deploy/remote command strictly fail-closed:
 *   - Returns `{ classification: 'staging', targetId, matchedBy }` ONLY when:
 *       1. Zero shell chaining/metacharacters
 *       2. Zero prod indicators
 *       3. Valid `deploy-targets.json` loaded
 *       4. Exact match against an allowlisted staging target for `repoName` (and `requiredTargetId` if provided)
 *   - EVERYTHING ELSE -> `{ classification: 'prod', code, reason }` (HARD BLOCK!)
 */
export function classifyDeployCommand(command, options = {}) {
  const cmd = String(command || '').trim();
  const { deployTargetsPath, repoName = '', requiredTargetId = null } = options;

  if (!cmd) {
    return { classification: 'prod', code: 'EMPTY_DEPLOY_CMD', reason: 'Empty deploy command.' };
  }

  // 1. Reject any shell chaining / redirection / subshell
  if (hasShellChaining(cmd)) {
    return {
      classification: 'prod',
      code: 'DEPLOY_CHAINED_CMD_FORBIDDEN',
      reason:
        'Deploy command contains shell chaining/redirection/subshell operators; treated as PROD and blocked.',
    };
  }

  // 2. Always treat prisma migrate deploy & direct remote DB CLIs as PROD / non-delegable
  if (
    /\bprisma\s+migrate\s+deploy\b/i.test(cmd) ||
    /\b(?:psql|pg_dump|pg_restore|mysql|mongosh)\b/i.test(cmd)
  ) {
    return {
      classification: 'prod',
      code: 'DEPLOY_DB_NON_DELEGABLE',
      reason:
        'Database migration/direct DB deploy commands are non-delegable and require Owner execution.',
    };
  }

  // 3. Load deploy-targets.json (fail-closed if missing/invalid)
  const cfgRes = loadDeployTargetsConfig(deployTargetsPath);
  if (!cfgRes.ok) {
    return {
      classification: 'prod',
      code: cfgRes.code,
      reason: 'deploy-targets.json missing or invalid; fail-closed as PROD.',
    };
  }
  const config = cfgRes.config;

  // 4. Reject explicit PROD indicators first
  const prodHit = hasProdIndicator(cmd, config);
  if (prodHit.hit) {
    return {
      classification: 'prod',
      code: 'PROD_INDICATOR_DETECTED',
      reason: `Production indicator '${prodHit.indicator}' detected; PROD deploy is strictly non-delegable.`,
    };
  }

  // 5. Resolve candidate staging targets for repoName
  const repoKey = Object.keys(config.stagingTargets || {}).find(
    (k) => k.toLowerCase() === String(repoName || '').toLowerCase(),
  );
  if (!repoKey || !Array.isArray(config.stagingTargets[repoKey])) {
    return {
      classification: 'prod',
      code: 'REPO_NOT_IN_STAGING_ALLOWLIST',
      reason: `Repo '${repoName || '(unknown)'}' has no staging targets in deploy-targets.json; fail-closed as PROD.`,
    };
  }

  let targets = config.stagingTargets[repoKey];
  if (requiredTargetId) {
    targets = targets.filter(
      (t) => String(t.id || '').toLowerCase() === String(requiredTargetId).toLowerCase(),
    );
    if (targets.length === 0) {
      return {
        classification: 'prod',
        code: 'STAGING_TARGET_MISMATCH',
        reason: `Target '${requiredTargetId}' not declared for repo '${repoKey}' in deploy-targets.json.`,
      };
    }
  }

  const tokens = tokenizeCommandSimple(cmd);
  if (tokens.length === 0) {
    return {
      classification: 'prod',
      code: 'UNPARSEABLE_DEPLOY_CMD',
      reason: 'Cannot parse deploy command.',
    };
  }

  const first = tokens[0].toLowerCase();

  for (const target of targets) {
    // Pattern A: pnpm/npm/yarn [run] <npmScript>
    if (first === 'pnpm' || first === 'npm' || first === 'yarn') {
      let idx = 1;
      if (tokens[idx]?.toLowerCase() === 'run') idx += 1;
      const scriptName = tokens[idx] || '';
      if (
        scriptName &&
        Array.isArray(target.npmScripts) &&
        target.npmScripts.some((s) => s.toLowerCase() === scriptName.toLowerCase()) &&
        tokens.length === idx + 1
      ) {
        return {
          classification: 'staging',
          targetId: target.id,
          matchedBy: `npmScript:${scriptName}`,
        };
      }
    }

    // Pattern B: Direct deploy script or bash/sh/pwsh <script>
    if (
      first === 'bash' ||
      first === 'sh' ||
      first === 'pwsh' ||
      first === 'powershell' ||
      first === 'powershell.exe'
    ) {
      const scriptArg = tokens[1] || '';
      if (scriptArg && matchesNormalizedEntry(scriptArg, target.scripts) && tokens.length === 2) {
        return { classification: 'staging', targetId: target.id, matchedBy: `script:${scriptArg}` };
      }
    } else if (matchesNormalizedEntry(tokens[0], target.scripts) && tokens.length === 1) {
      return { classification: 'staging', targetId: target.id, matchedBy: `script:${tokens[0]}` };
    }

    // Pattern C: docker compose / docker-compose with explicit allowlisted -f compose file
    if (
      (first === 'docker' && tokens[1]?.toLowerCase() === 'compose') ||
      first === 'docker-compose'
    ) {
      const startIdx = first === 'docker' ? 2 : 1;
      const composeFiles = [];
      const envFiles = [];
      let subcmd = null;
      let unsafeFlag = false;
      for (let i = startIdx; i < tokens.length; i += 1) {
        const tok = tokens[i];
        if (tok === '-f' || tok === '--file') {
          if (tokens[i + 1]) {
            composeFiles.push(tokens[i + 1]);
            i += 1;
          } else {
            unsafeFlag = true;
          }
        } else if (tok.startsWith('--file=')) {
          composeFiles.push(tok.slice('--file='.length));
        } else if (tok === '--env-file') {
          if (tokens[i + 1]) {
            envFiles.push(tokens[i + 1]);
            i += 1;
          } else {
            unsafeFlag = true;
          }
        } else if (tok.startsWith('--env-file=')) {
          envFiles.push(tok.slice('--env-file='.length));
        } else if (!tok.startsWith('-') && !subcmd) {
          subcmd = tok.toLowerCase();
        } else if (tok === '-v' || tok === '--volumes' || tok === '--rmi') {
          unsafeFlag = true;
        }
      }
      const allowedSubcmds = new Set(['up', 'restart', 'pull', 'build', 'ps', 'logs']);
      if (
        !unsafeFlag &&
        composeFiles.length > 0 &&
        subcmd &&
        allowedSubcmds.has(subcmd) &&
        composeFiles.every((cf) => matchesNormalizedEntry(cf, target.composeFiles)) &&
        envFiles.every((ef) => matchesNormalizedEntry(ef, target.envFiles))
      ) {
        return {
          classification: 'staging',
          targetId: target.id,
          matchedBy: `compose:${composeFiles.join(',')}`,
        };
      }
    }

    // Pattern D: ssh / scp / rsync to explicitly allowlisted staging host & user (& remote path)
    if (first === 'ssh') {
      // Find destination token (first non-flag arg skipping flag values like -p/-i/-o)
      const valueFlags = new Set(['-p', '-i', '-l', '-o', '-F', '-J', '-c', '-b']);
      let dest = null;
      let explicitUser = null;
      for (let i = 1; i < tokens.length; i += 1) {
        const tok = tokens[i];
        if (valueFlags.has(tok)) {
          if (tok === '-l' && tokens[i + 1]) explicitUser = tokens[i + 1];
          i += 1;
          continue;
        }
        if (tok.startsWith('-')) continue;
        dest = tok;
        break;
      }
      if (dest) {
        const atIdx = dest.indexOf('@');
        const user = atIdx !== -1 ? dest.slice(0, atIdx) : explicitUser;
        const host = (atIdx !== -1 ? dest.slice(atIdx + 1) : dest).toLowerCase();
        const allowedHosts = (target.hosts || []).map((h) => String(h).toLowerCase());
        const allowedUsers = (target.sshUsers || []).map((u) => String(u).toLowerCase());
        const hostOk = allowedHosts.includes(host);
        const userOk = user ? allowedUsers.includes(user.toLowerCase()) : allowedUsers.length === 0;
        if (hostOk && userOk) {
          return {
            classification: 'staging',
            targetId: target.id,
            matchedBy: `ssh:${user || ''}@${host}`,
          };
        }
      }
    }

    if (first === 'scp' || first === 'rsync') {
      const remoteSpecs = tokens
        .slice(1)
        .filter((t) => !t.startsWith('-') && /^[^:\s]+:.+/.test(t) && !/^[A-Za-z]:[\\/]/.test(t));
      if (remoteSpecs.length === 1) {
        const spec = remoteSpecs[0];
        const colonIdx = spec.indexOf(':');
        const userHost = spec.slice(0, colonIdx);
        const remotePath = normalizePosixPath(spec.slice(colonIdx + 1));
        const atIdx = userHost.indexOf('@');
        const user = atIdx !== -1 ? userHost.slice(0, atIdx) : null;
        const host = (atIdx !== -1 ? userHost.slice(atIdx + 1) : userHost).toLowerCase();
        const allowedHosts = (target.hosts || []).map((h) => String(h).toLowerCase());
        const allowedUsers = (target.sshUsers || []).map((u) => String(u).toLowerCase());
        const allowedRemotePaths = (target.remotePaths || []).map((p) =>
          normalizePosixPath(p).toLowerCase(),
        );
        const hostOk = allowedHosts.includes(host);
        const userOk = user ? allowedUsers.includes(user.toLowerCase()) : allowedUsers.length === 0;
        const pathOk = allowedRemotePaths.some(
          (prefix) =>
            remotePath.toLowerCase() === prefix ||
            remotePath.toLowerCase().startsWith(`${prefix}/`),
        );
        if (hostOk && userOk && pathOk) {
          return {
            classification: 'staging',
            targetId: target.id,
            matchedBy: `${first}:${host}:${remotePath}`,
          };
        }
      }
    }
  }

  return {
    classification: 'prod',
    code: 'UNLISTED_OR_AMBIGUOUS_DEPLOY_TARGET',
    reason: `Deploy command does not match any declared staging target for '${repoKey}'; fail-closed as PROD.`,
  };
}

// ============================================================================
// Force-Push & Non-Delegable Push Detector
// ============================================================================
export function isForceOrDestructivePush(command) {
  const cmd = String(command || '');
  if (
    /(?:^|\s)(?:--force|-f|--force-with-lease(?:=\S+)?|--force-if-includes|--delete|-d|--mirror|--prune)(?:\s|$)/i.test(
      cmd,
    )
  ) {
    return {
      forbidden: true,
      reason:
        'Force push or destructive remote push flags (--force/-f/--force-with-lease/--delete/--mirror/--prune) are non-delegable.',
    };
  }
  const tokens = tokenizeCommandSimple(cmd);
  const pushIdx = tokens.findIndex((t) => t.toLowerCase() === 'push');
  if (pushIdx !== -1) {
    for (let i = pushIdx + 1; i < tokens.length; i += 1) {
      const tok = tokens[i];
      if (tok.startsWith('-')) {
        // Check combined short flags containing f or d (e.g. -uf, -fu)
        if (/^-[A-Za-z]*[fd][A-Za-z]*$/.test(tok)) {
          return {
            forbidden: true,
            reason: `Combined short force/delete flag '${tok}' in git push is non-delegable.`,
          };
        }
        continue;
      }
      // `+refspec` forces non-fast-forward update; `:ref` deletes remote branch/tag
      if (tok.startsWith('+') || tok.startsWith(':')) {
        return {
          forbidden: true,
          reason: `Refspec '${tok}' performs force-update or remote deletion and is non-delegable.`,
        };
      }
    }
  }
  return { forbidden: false };
}

export function extractGitPushTargetDir(command, fallbackCwd = process.cwd()) {
  const tokens = tokenizeCommandSimple(String(command || ''));
  for (let i = 0; i < tokens.length - 1; i += 1) {
    if (tokens[i] === '-C' && tokens[i + 1]) {
      return path.resolve(fallbackCwd, tokens[i + 1]);
    }
  }
  return fallbackCwd;
}

export function ticketMatchesRepo(ticket, effectiveCwd) {
  if (!ticket || typeof ticket.repo !== 'string' || !ticket.repo.trim()) return false;
  const normCwd = normalizeComparePath(effectiveCwd);
  const normRepo = normalizeComparePath(ticket.repo);
  if (!normCwd || !normRepo) return false;
  return normCwd === normRepo || normCwd.startsWith(`${normRepo}/`);
}

export function ticketMatchesPaths(ticket, hitPaths) {
  if (!Array.isArray(ticket.paths) || ticket.paths.length === 0) return true;
  const allowedPrefixes = ticket.paths
    .map((p) => normalizePosixPath(p).toLowerCase())
    .filter(Boolean);
  if (allowedPrefixes.length === 0) return false;
  return hitPaths.every((hp) => {
    const normHit = normalizePosixPath(hp).toLowerCase();
    return allowedPrefixes.some((prefix) => normHit === prefix || normHit.startsWith(`${prefix}/`));
  });
}

// ============================================================================
// Issue Remote Approval Ticket (Coordinator Only)
// ============================================================================
export function issueRemoteTicket(params, options = {}) {
  const env = options.env || process.env;
  const cwd = options.cwd || process.cwd();
  const now = options.now ?? Date.now();
  const orcaRunner = options.orcaRunner || runFixedOrcaJson;
  const storage = getRemoteStoragePaths(env, options);

  const logDenied = (code, reason, extra = {}) => {
    try {
      withFileLock(storage.lockPath, () => {
        const chain = verifyAuditChain(storage.auditPath);
        if (chain.ok) {
          appendAuditEntry(
            storage.auditPath,
            {
              eventType: 'TICKET_ISSUE_DENIED',
              code,
              reason,
              requested: {
                itemNumber: params?.itemNumber ?? null,
                action: params?.action ?? null,
                repo: params?.repo ?? null,
                target: params?.target ?? null,
                ttlSec: params?.ttlSec ?? null,
              },
              caller: {
                pid: process.pid,
                cwd: normalizePosixPath(cwd),
                sessionId: env.ORCA_AGENT_SESSION_ID || null,
                terminalHandle: env.ORCA_TERMINAL_HANDLE || null,
              },
              ...extra,
            },
            now,
          );
        }
      });
    } catch {
      // Never mask denial reason
    }
    return { ok: false, code, reason };
  };

  // 1. Validate structured inputs strictly (anti-prompt-injection)
  const itemNumber = Number.parseInt(String(params?.itemNumber ?? ''), 10);
  if (
    !Number.isInteger(itemNumber) ||
    itemNumber <= 0 ||
    !/^\d+$/.test(String(params?.itemNumber ?? ''))
  ) {
    return logDenied('INVALID_ITEM_NUMBER', 'Parameter --item must be a positive integer.');
  }

  const action = String(params?.action || '')
    .trim()
    .toLowerCase();
  if (!ALLOWED_REMOTE_ACTIONS.has(action)) {
    return logDenied(
      'ACTION_NOT_ALLOWED',
      `Action '${action}' is forbidden. Allowed remote actions: paths | commit | push | deploy:staging (deploy:prod is NEVER delegable).`,
    );
  }

  const rawRepo = String(params?.repo || '').trim();
  if (!rawRepo || !path.isAbsolute(rawRepo) || hasShellChaining(rawRepo)) {
    return logDenied(
      'INVALID_REPO',
      'Parameter --repo must be a clean canonical absolute path (e.g. C:\\Dev2\\projects\\Petshop-Management-V2).',
    );
  }
  let canonicalRepo = normalizePosixPath(path.resolve(rawRepo));
  let repoName = path.posix.basename(canonicalRepo);
  if (action === 'paths') {
    const projCheck = validateProjectsRepoPath(rawRepo);
    if (!projCheck.ok) {
      return logDenied(projCheck.code, projCheck.reason);
    }
    canonicalRepo = projCheck.canonicalRepo;
    repoName = projCheck.repoName;
  }
  if (!repoName) {
    return logDenied('INVALID_REPO', 'Cannot derive canonical repo name from --repo.');
  }

  const ttlSecRaw =
    params?.ttlSec === undefined || params?.ttlSec === null
      ? DEFAULT_REMOTE_TTL_SEC
      : Number(params.ttlSec);
  if (!Number.isInteger(ttlSecRaw) || ttlSecRaw < 1 || ttlSecRaw > MAX_REMOTE_TTL_SEC) {
    return logDenied(
      'INVALID_TTL',
      `Requested TTL '${params?.ttlSec}' exceeds hard bounds (1..${MAX_REMOTE_TTL_SEC}s).`,
    );
  }

  const rawRequestedPaths = Array.isArray(params?.paths)
    ? params.paths.map((p) => String(p || '').trim()).filter(Boolean)
    : [];
  const requestedPaths = [];
  for (const rawP of rawRequestedPaths) {
    if (/(?:^|[\\/])\.\.(?:[\\/]|$)/.test(rawP) || path.isAbsolute(rawP)) {
      return logDenied(
        'INVALID_PATHS_SCOPE',
        `Requested --paths entry '${rawP}' must be a clean repo-relative path without traversal.`,
      );
    }
    const rp = normalizePosixPath(rawP);
    if (!rp) continue;
    const selfHit = isSelfProtectionPath(rp);
    if (selfHit) {
      return logDenied(
        'SELF_PROTECTION_PATH_FORBIDDEN',
        `Cannot request remote approval for protected hook/ticket path '${rp}' (${selfHit.ruleId}).`,
      );
    }
    if (isNonDelegableProdOrSecretPath(rp)) {
      return logDenied(
        'PROD_OR_SECRET_PATH_FORBIDDEN',
        `Cannot request remote approval for prod/secret path '${rp}'.`,
      );
    }
    const nonDel = isNonDelegableRemotePath(rp);
    if (nonDel) {
      return logDenied(
        'NON_DELEGABLE_PATH_FORBIDDEN',
        `Cannot request remote approval for non-delegable governance/workspace path '${rp}' (${nonDel.ruleId}).`,
      );
    }
    if (action === 'paths' && !isDelegableProjectProtectedPath(rp)) {
      return logDenied(
        'PATHS_NOT_DELEGABLE',
        `Requested --paths entry '${rp}' is not in the project-level delegable Protected Paths allowlist.`,
      );
    }
    requestedPaths.push(rp);
  }

  let target = params?.target ? String(params.target).trim() : null;
  if (action === 'deploy:staging') {
    if (!target) {
      return logDenied(
        'STAGING_TARGET_REQUIRED',
        'Action deploy:staging requires --target <staging-target-id> declared in deploy-targets.json.',
      );
    }
    const cfgRes = loadDeployTargetsConfig(storage.deployTargetsPath);
    if (!cfgRes.ok) {
      return logDenied(
        cfgRes.code,
        'deploy-targets.json missing or invalid; refusing deploy:staging ticket.',
      );
    }
    const entry = findStagingTargetEntry(cfgRes.config, repoName, target);
    if (!entry) {
      return logDenied(
        'STAGING_TARGET_NOT_ALLOWLISTED',
        `Staging target '${target}' is not declared for repo '${repoName}' in deploy-targets.json.`,
      );
    }
    target = entry.id;
  } else if (target) {
    return logDenied('UNEXPECTED_TARGET', '--target is only valid for --action deploy:staging.');
  }

  const requestedEventId = params?.eventId ? String(params.eventId).trim() : null;
  if (requestedEventId && !/^e\d+$/.test(requestedEventId)) {
    return logDenied('INVALID_EVENT_ID', `Invalid --event-id '${requestedEventId}'.`);
  }

  // 2. Verify Coordinator runtime identity (anti-worker & anti-spoofing)
  const idCheck = verifyCoordinatorIdentity({ env, cwd, orcaRunner });
  if (!idCheck.ok) {
    return logDenied(idCheck.code, idCheck.reason);
  }

  // 3. Acquire lock, verify audit chain, verify Orca Owner evidence, mint ticket + audit entry atomically
  return withFileLock(storage.lockPath, () => {
    const chain = verifyAuditChain(storage.auditPath);
    if (!chain.ok) {
      return { ok: false, code: chain.code, reason: chain.reason };
    }

    const evCheck = verifyOwnerApprovalEvidence({
      itemNumber,
      action,
      repoName,
      target,
      expectedBotId: idCheck.identity.botId || null,
      requestedEventId,
      now,
      maxEvidenceAgeMs: options.maxEvidenceAgeMs ?? MAX_EVIDENCE_AGE_MS,
      orcaRunner,
      cwd,
      env,
      auditEntries: chain.entries,
    });
    if (!evCheck.ok) {
      appendAuditEntry(
        storage.auditPath,
        {
          eventType: 'TICKET_ISSUE_DENIED',
          code: evCheck.code,
          reason: evCheck.reason,
          issuer: idCheck.identity,
          requested: { itemNumber, action, repo: canonicalRepo, target, ttlSec: ttlSecRaw },
        },
        now,
      );
      return { ok: false, code: evCheck.code, reason: evCheck.reason };
    }

    const ticketId = `rmt_${crypto.randomBytes(12).toString('hex')}`;
    const issuedAt = now;
    const expiresAt = now + ttlSecRaw * 1000;

    const ticketBase = {
      schemaVersion: 1,
      ticketId,
      action,
      repo: canonicalRepo,
      repoName,
      target,
      paths: requestedPaths,
      ttlSec: ttlSecRaw,
      issuedAt,
      expiresAt,
      issuer: idCheck.identity,
      evidence: evCheck.evidence,
    };
    const ticketSha256 = computeTicketCoreHash(ticketBase);

    const auditEntry = appendAuditEntry(
      storage.auditPath,
      {
        eventType: 'TICKET_ISSUED',
        ticketId,
        ticketSha256,
        issuer: idCheck.identity,
        evidence: evCheck.evidence,
        scope: {
          action,
          mode: action === 'paths' ? 'multi-edit' : 'one-time',
          repo: canonicalRepo,
          repoName,
          target,
          paths: requestedPaths,
        },
        ttlSec: ttlSecRaw,
        expiresAt,
      },
      now,
    );

    const fullTicket = {
      ...ticketBase,
      ticketSha256,
      auditSeq: auditEntry.seq,
      auditEntryHash: auditEntry.entryHash,
      status: 'active',
      reservedAt: null,
      reservationExpiresAt: null,
      consumedAt: null,
      consumedBy: null,
      revoked: false,
    };

    atomicWriteJson(storage.ticketPath, fullTicket);

    return {
      ok: true,
      ticket: fullTicket,
      auditEntry,
      ticketPath: storage.ticketPath,
      auditPath: storage.auditPath,
    };
  });
}

// ============================================================================
// Verify & Atomically Consume/Reserve Remote Ticket (Used by Guard Hooks)
// ============================================================================
export function verifyAndConsumeRemoteTicket(request, options = {}) {
  const env = options.env || process.env;
  const now = options.now ?? Date.now();
  const storage = getRemoteStoragePaths(env, options);

  if (env.DEV2_IGNORE_REMOTE_TICKET === '1') {
    return {
      allowed: false,
      code: 'REMOTE_TICKET_IGNORED',
      reason: 'Remote tickets ignored by test env.',
    };
  }

  if (!fs.existsSync(storage.ticketPath)) {
    return {
      allowed: false,
      code: 'NO_REMOTE_TICKET',
      reason: 'No remote approval ticket present.',
    };
  }

  const {
    action,
    cwd,
    command = '',
    protectedPaths = [],
    targetPaths = [],
    repoBoundPaths = [],
    toolName = '',
    stage = 'pre-tool-use', // 'pre-tool-use' | 'pre-commit'
    mode = 'consume', // 'consume' | 'reserve' | 'multi'
  } = request;

  return withFileLock(storage.lockPath, () => {
    const recordUseDenied = (code, reason, ticketId = null) => {
      try {
        const c = verifyAuditChain(storage.auditPath);
        if (c.ok) {
          appendAuditEntry(
            storage.auditPath,
            {
              eventType: 'TICKET_USE_DENIED',
              ticketId,
              stage,
              action,
              cwd: normalizePosixPath(cwd || ''),
              code,
              reason,
            },
            now,
          );
        }
      } catch {
        // ignore
      }
      return { allowed: false, code, reason };
    };

    // 1. Verify entire audit hash chain FIRST (fail-closed on any tampering)
    const chain = verifyAuditChain(storage.auditPath);
    if (!chain.ok) {
      return { allowed: false, code: chain.code, reason: chain.reason };
    }

    // 2. Read and parse ticket JSON
    let ticket;
    try {
      ticket = JSON.parse(fs.readFileSync(storage.ticketPath, 'utf8'));
    } catch {
      return recordUseDenied('TICKET_CORRUPTED', 'Remote ticket JSON is unreadable or corrupted.');
    }

    if (!ticket || typeof ticket !== 'object' || ticket.schemaVersion !== 1 || !ticket.ticketId) {
      return recordUseDenied('TICKET_INVALID_SCHEMA', 'Remote ticket schema is invalid.');
    }
    if (Object.keys(ticket).some((k) => !ALLOWED_TICKET_KEYS.has(k))) {
      return recordUseDenied(
        'TICKET_TAMPERED_SCHEMA',
        'Remote ticket JSON contains unexpected or tampered fields.',
        ticket.ticketId,
      );
    }

    // 3. Enforce action allowlist and TTL hard ceiling even against tampered ticket files
    if (!ALLOWED_REMOTE_ACTIONS.has(ticket.action)) {
      return recordUseDenied(
        'TICKET_INVALID_ACTION',
        `Ticket action '${ticket.action}' is not allowed.`,
        ticket.ticketId,
      );
    }
    if (
      typeof ticket.issuedAt !== 'number' ||
      typeof ticket.expiresAt !== 'number' ||
      ticket.expiresAt <= ticket.issuedAt ||
      ticket.expiresAt - ticket.issuedAt > MAX_REMOTE_TTL_SEC * 1000
    ) {
      return recordUseDenied(
        'TICKET_INVALID_TTL',
        'Ticket TTL violates hard ceiling.',
        ticket.ticketId,
      );
    }

    // 4. Cross-verify ticket core SHA-256 against append-only audit ledger's TICKET_ISSUED entry
    const recomputedHash = computeTicketCoreHash(ticket);
    if (recomputedHash !== ticket.ticketSha256) {
      return recordUseDenied(
        'TICKET_TAMPERED_HASH',
        'Remote ticket JSON does not match its ticketSha256 digest (manual edit detected).',
        ticket.ticketId,
      );
    }

    const issuedAudit = chain.entries.find(
      (e) => e.eventType === 'TICKET_ISSUED' && e.ticketId === ticket.ticketId,
    );
    if (!issuedAudit) {
      return recordUseDenied(
        'TICKET_NOT_IN_AUDIT',
        'Remote ticket has no matching TICKET_ISSUED entry in verified audit chain (forged file).',
        ticket.ticketId,
      );
    }
    if (
      issuedAudit.ticketSha256 !== recomputedHash ||
      issuedAudit.entryHash !== ticket.auditEntryHash ||
      issuedAudit.seq !== ticket.auditSeq
    ) {
      return recordUseDenied(
        'TICKET_AUDIT_MISMATCH',
        'Remote ticket digest, auditSeq, or auditEntryHash does not match verified audit chain.',
        ticket.ticketId,
      );
    }

    // 5. Check revocation & prior consumption in BOTH ticket AND append-only audit chain
    const auditRevoked = chain.entries.some(
      (e) => e.eventType === 'TICKET_REVOKED' && e.ticketId === ticket.ticketId,
    );
    if (ticket.revoked === true || auditRevoked) {
      return recordUseDenied('TICKET_REVOKED', 'Remote ticket has been revoked.', ticket.ticketId);
    }

    const auditConsumed = chain.entries.some(
      (e) => e.eventType === 'TICKET_CONSUMED' && e.ticketId === ticket.ticketId,
    );
    if (ticket.status === 'consumed' || auditConsumed) {
      return recordUseDenied(
        'TICKET_ALREADY_CONSUMED',
        'One-time remote ticket has already been consumed.',
        ticket.ticketId,
      );
    }

    // 6. Check expiry
    if (now >= ticket.expiresAt) {
      return recordUseDenied(
        'TICKET_EXPIRED',
        'Remote approval ticket has expired.',
        ticket.ticketId,
      );
    }

    // 7. Match action, repo, paths, and staging deploy target
    if (ticket.action !== action) {
      return recordUseDenied(
        'TICKET_ACTION_MISMATCH',
        `Remote ticket is scoped to '${ticket.action}', not '${action}'.`,
        ticket.ticketId,
      );
    }

    if (action === 'paths') {
      const projCheck = validateProjectsRepoPath(ticket.repo);
      if (!projCheck.ok) {
        return recordUseDenied(projCheck.code, projCheck.reason, ticket.ticketId);
      }
      if (ticket.status !== 'active') {
        return recordUseDenied(
          'TICKET_INVALID_STATUS',
          `Remote paths ticket status '${ticket.status}' is not active.`,
          ticket.ticketId,
        );
      }
      if (!Array.isArray(targetPaths) || targetPaths.length === 0) {
        return recordUseDenied(
          'PATHS_TARGET_REQUIRED',
          'Remote paths ticket check requires at least one target path.',
          ticket.ticketId,
        );
      }
      const normRepo = normalizeComparePath(projCheck.canonicalRepo);
      const allRepoBound =
        Array.isArray(repoBoundPaths) && repoBoundPaths.length > 0 ? repoBoundPaths : targetPaths;
      const resolveAgainstCwd = (rawP) => {
        const cleaned = String(rawP || '')
          .trim()
          .replace(/^["'`]+|["'`]+$/g, '');
        if (!cleaned) return '';
        if (/^[A-Za-z]:[\\/]/.test(cleaned)) {
          return path.win32.resolve(cleaned);
        }
        return path.win32.resolve(String(cwd || process.cwd()), cleaned);
      };

      for (const rawBound of allRepoBound) {
        const resolvedBound = resolveAgainstCwd(rawBound);
        const normBound = normalizeComparePath(resolvedBound);
        if (!normBound || !(normBound === normRepo || normBound.startsWith(`${normRepo}/`))) {
          return recordUseDenied(
            'TICKET_REPO_MISMATCH',
            `Target path '${rawBound}' resolves outside authorized repo '${projCheck.canonicalRepo}'.`,
            ticket.ticketId,
          );
        }
      }

      const relPaths = [];
      for (const rawTarget of targetPaths) {
        const resolvedTarget = resolveAgainstCwd(rawTarget);
        const nonDel =
          isNonDelegableRemotePath(resolvedTarget) || isNonDelegableRemotePath(rawTarget);
        if (nonDel) {
          return recordUseDenied(
            nonDel.category === 'self-protection'
              ? 'REMOTE_SELF_PROTECTION_FORBIDDEN'
              : 'REMOTE_NON_DELEGABLE_PATH',
            `Path '${rawTarget}' (${nonDel.ruleId}) is non-delegable and blocked even with an active paths ticket.`,
            ticket.ticketId,
          );
        }
        const normTarget = normalizeComparePath(resolvedTarget);
        if (!normTarget || !normTarget.startsWith(`${normRepo}/`)) {
          return recordUseDenied(
            'TICKET_REPO_MISMATCH',
            `Protected path '${rawTarget}' resolves outside authorized repo '${projCheck.canonicalRepo}'.`,
            ticket.ticketId,
          );
        }
        const canonicalTarget = normalizePosixPath(resolvedTarget);
        const relPath = canonicalTarget.slice(projCheck.canonicalRepo.length + 1);
        const delegableHit = isDelegableProjectProtectedPath(relPath);
        if (!delegableHit) {
          return recordUseDenied(
            'PATHS_NOT_DELEGABLE',
            `Protected path '${relPath}' is not in the project-level delegable allowlist for action 'paths'.`,
            ticket.ticketId,
          );
        }
        relPaths.push(relPath);
      }

      if (ticket.paths.length > 0 && !ticketMatchesPaths(ticket, relPaths)) {
        return recordUseDenied(
          'TICKET_PATHS_MISMATCH',
          `Target paths [${relPaths.join(', ')}] fall outside ticket allowed paths.`,
          ticket.ticketId,
        );
      }

      const cmdHash = command ? sha256Hex(String(command)) : null;
      const priorUses = chain.entries.filter(
        (e) => e.eventType === 'TICKET_USED' && e.ticketId === ticket.ticketId,
      ).length;
      appendAuditEntry(
        storage.auditPath,
        {
          eventType: 'TICKET_USED',
          ticketId: ticket.ticketId,
          useCount: priorUses + 1,
          stage,
          action: 'paths',
          toolName: toolName || null,
          repo: projCheck.canonicalRepo,
          paths: relPaths,
          commandHash: cmdHash,
        },
        now,
      );
      return { allowed: true, state: 'active', useCount: priorUses + 1, ticket };
    }

    if (!ticketMatchesRepo(ticket, cwd)) {
      return recordUseDenied(
        'TICKET_REPO_MISMATCH',
        `Remote ticket is scoped to repo '${ticket.repo}', not '${normalizePosixPath(cwd)}'.`,
        ticket.ticketId,
      );
    }

    if (
      action === 'commit' &&
      protectedPaths.length > 0 &&
      !ticketMatchesPaths(ticket, protectedPaths)
    ) {
      return recordUseDenied(
        'TICKET_PATHS_MISMATCH',
        `Staged protected paths [${protectedPaths.join(', ')}] fall outside ticket allowed paths.`,
        ticket.ticketId,
      );
    }

    if (action === 'deploy:staging') {
      const cls = classifyDeployCommand(command, {
        deployTargetsPath: storage.deployTargetsPath,
        repoName: ticket.repoName,
        requiredTargetId: ticket.target,
      });
      if (cls.classification !== 'staging') {
        return recordUseDenied(cls.code || 'DEPLOY_NOT_STAGING', cls.reason, ticket.ticketId);
      }
    }

    // 8. State transitions (strict atomic one-time semantics + dual-stage commit bridge)
    const cmdHash = sha256Hex(String(command || ''));

    if (mode === 'reserve') {
      if (action !== 'commit') {
        return recordUseDenied(
          'RESERVE_ONLY_FOR_COMMIT',
          'Reserve mode is only valid for commit action.',
          ticket.ticketId,
        );
      }
      const auditReserved = chain.entries.some(
        (e) => e.eventType === 'TICKET_RESERVED' && e.ticketId === ticket.ticketId,
      );
      if (ticket.status !== 'active' || auditReserved) {
        return recordUseDenied(
          'TICKET_ALREADY_RESERVED',
          'Commit ticket was already reserved for an execution and cannot be reused.',
          ticket.ticketId,
        );
      }
      const reservationExpiresAt = Math.min(ticket.expiresAt, now + COMMIT_RESERVATION_WINDOW_MS);
      const updated = {
        ...ticket,
        status: 'reserved',
        reservedAt: now,
        reservationExpiresAt,
        reservedCommandHash: cmdHash,
      };
      appendAuditEntry(
        storage.auditPath,
        {
          eventType: 'TICKET_RESERVED',
          ticketId: ticket.ticketId,
          stage,
          action,
          repo: ticket.repo,
          commandHash: cmdHash,
          reservationExpiresAt,
        },
        now,
      );
      atomicWriteJson(storage.ticketPath, updated);
      return { allowed: true, state: 'reserved', ticket: updated };
    }

    // mode === 'consume'
    if (ticket.status === 'reserved') {
      if (action !== 'commit' || stage !== 'pre-commit') {
        return recordUseDenied(
          'TICKET_INVALID_RESERVED_STATE',
          'Reserved ticket can only be finalized by pre-commit stage for commit action.',
          ticket.ticketId,
        );
      }
      if (typeof ticket.reservationExpiresAt !== 'number' || now > ticket.reservationExpiresAt) {
        return recordUseDenied(
          'TICKET_RESERVATION_EXPIRED',
          'Commit ticket reservation window expired before pre-commit completed.',
          ticket.ticketId,
        );
      }
    } else if (ticket.status !== 'active') {
      return recordUseDenied(
        'TICKET_INVALID_STATUS',
        `Remote ticket status '${ticket.status}' is not usable.`,
        ticket.ticketId,
      );
    }

    const consumedTicket = {
      ...ticket,
      status: 'consumed',
      consumedAt: now,
      consumedBy: stage,
      consumedCommandHash: cmdHash,
    };
    appendAuditEntry(
      storage.auditPath,
      {
        eventType: 'TICKET_CONSUMED',
        ticketId: ticket.ticketId,
        stage,
        action,
        repo: ticket.repo,
        target: ticket.target ?? null,
        commandHash: cmdHash,
      },
      now,
    );
    atomicWriteJson(storage.ticketPath, consumedTicket);

    return { allowed: true, state: 'consumed', ticket: consumedTicket };
  });
}

export function revokeRemoteTicket(options = {}) {
  const env = options.env || process.env;
  const now = options.now ?? Date.now();
  const storage = getRemoteStoragePaths(env, options);

  return withFileLock(storage.lockPath, () => {
    const chain = verifyAuditChain(storage.auditPath);
    if (!chain.ok) {
      return { ok: false, code: chain.code, reason: chain.reason };
    }
    let ticketId = null;
    if (fs.existsSync(storage.ticketPath)) {
      try {
        const cur = JSON.parse(fs.readFileSync(storage.ticketPath, 'utf8'));
        ticketId = cur?.ticketId || null;
        atomicWriteJson(storage.ticketPath, {
          ...cur,
          revoked: true,
          status: 'revoked',
          revokedAt: now,
        });
      } catch {
        atomicWriteJson(storage.ticketPath, { revoked: true, status: 'revoked', revokedAt: now });
      }
    }
    appendAuditEntry(
      storage.auditPath,
      {
        eventType: 'TICKET_REVOKED',
        ticketId,
        reason: options.reason || 'Revoked explicitly',
      },
      now,
    );
    return { ok: true, ticketId };
  });
}
