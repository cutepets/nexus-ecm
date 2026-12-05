import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { AuditService } from '../core/audit/audit.service';
import { PrismaService } from '../core/prisma/prisma.service';
import { parseIpOrCidr, tryNormalizeIpAddress } from '../modules/security/ip-cidr';
import { IpSecurityService } from '../modules/security/ip-security.service';

export const CLI_ACTOR = 'cli:admin-unblock-ip';

export const USAGE_TEXT = [
  'Usage:',
  '  pnpm admin:unblock-ip <ip>',
  '  pnpm admin:unblock-ip --list',
  '  pnpm admin:unblock-ip --all --yes',
  '  pnpm admin:unblock-ip --disable-allowlist',
  '  pnpm admin:unblock-ip --allow <ip-or-cidr>',
].join('\n');

export type CliCommand =
  | { mode: 'list' }
  | { mode: 'unblock'; ip: string }
  | { mode: 'unblock-all' }
  | { mode: 'disable-allowlist' }
  | { mode: 'allow'; ipOrCidr: string };

export type ParseResult =
  | { ok: true; command: CliCommand }
  | { ok: false; error: string };

export interface BlockedIpEntry {
  ipAddress: string;
  blockedAt: Date | null;
  expiresAt: Date | null;
  isPermanent: boolean;
  reason: string | null;
  failedAttempts?: number;
}

export interface IpSecurityPort {
  listBlockedIps(): Promise<BlockedIpEntry[]>;
  unblockIp(ipAddress: string, actorId: string, actorIp?: string): Promise<{ success: boolean }>;
  disableStrictAllowlist?(
    actorId: string,
    actorIp?: string,
  ): Promise<{ autoUnblockMinutes: number; allowlistOnly: boolean }>;
  addAllowlistEntry?(
    input: { ipOrCidr: string; note?: string },
    actorId: string | null,
    actorIp?: string,
  ): Promise<{ cidrOrIp: string }>;
}

export interface CliIo {
  stdout: (message: string) => void;
  stderr: (message: string) => void;
}

export interface RunCliOptions {
  argv: string[];
  io?: CliIo;
  env?: NodeJS.ProcessEnv;
  loadEnv?: (env: NodeJS.ProcessEnv) => void;
  createService?: () => Promise<{
    service: IpSecurityPort;
    close: () => Promise<void>;
  }>;
}

export function normalizeIpAddress(ip: string): string | null {
  return tryNormalizeIpAddress(ip);
}

export function parseCliArgs(rawArgs: string[]): ParseResult {
  const args = [...rawArgs];
  while (args[0] === '--') {
    args.shift();
  }

  if (args.length === 0) {
    return {
      ok: false,
      error:
        'Missing required argument (<ip>, --list, --all --yes, --disable-allowlist, or --allow <ip-or-cidr>).',
    };
  }

  let hasList = false;
  let hasAll = false;
  let hasYes = false;
  let hasDisableAllowlist = false;
  let allowArg: string | null = null;
  const positionals: string[] = [];

  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === '--list') {
      if (hasList) return { ok: false, error: 'Duplicate flag: --list.' };
      hasList = true;
      continue;
    }
    if (arg === '--all') {
      if (hasAll) return { ok: false, error: 'Duplicate flag: --all.' };
      hasAll = true;
      continue;
    }
    if (arg === '--yes') {
      if (hasYes) return { ok: false, error: 'Duplicate flag: --yes.' };
      hasYes = true;
      continue;
    }
    if (arg === '--disable-allowlist') {
      if (hasDisableAllowlist) {
        return { ok: false, error: 'Duplicate flag: --disable-allowlist.' };
      }
      hasDisableAllowlist = true;
      continue;
    }
    if (arg === '--allow') {
      if (allowArg !== null) return { ok: false, error: 'Duplicate flag: --allow.' };
      const next = args[i + 1];
      if (!next || next.startsWith('-')) {
        return { ok: false, error: '--allow requires an IP or CIDR argument.' };
      }
      allowArg = next;
      i++;
      continue;
    }
    if (arg.startsWith('-')) {
      return { ok: false, error: `Unknown option: ${arg}` };
    }
    positionals.push(arg);
  }

  if (hasDisableAllowlist) {
    if (hasList || hasAll || hasYes || allowArg !== null || positionals.length > 0) {
      return {
        ok: false,
        error: '--disable-allowlist cannot be combined with other arguments.',
      };
    }
    return { ok: true, command: { mode: 'disable-allowlist' } };
  }

  if (allowArg !== null) {
    if (hasList || hasAll || hasYes || positionals.length > 0) {
      return {
        ok: false,
        error: '--allow cannot be combined with other arguments.',
      };
    }
    try {
      const parsed = parseIpOrCidr(allowArg);
      return { ok: true, command: { mode: 'allow', ipOrCidr: parsed.normalized } };
    } catch (error) {
      return {
        ok: false,
        error: error instanceof Error ? error.message : `Invalid IP or CIDR: ${allowArg}`,
      };
    }
  }

  if (hasList) {
    if (hasAll || hasYes || positionals.length > 0) {
      return { ok: false, error: '--list cannot be combined with <ip>, --all, or --yes.' };
    }
    return { ok: true, command: { mode: 'list' } };
  }

  if (hasAll) {
    if (positionals.length > 0) {
      return { ok: false, error: '--all cannot be combined with an IP address.' };
    }
    if (!hasYes) {
      return { ok: false, error: 'Refusing bulk unblock without explicit --yes confirmation.' };
    }
    return { ok: true, command: { mode: 'unblock-all' } };
  }

  if (hasYes) {
    return { ok: false, error: '--yes can only be used together with --all.' };
  }

  if (positionals.length !== 1) {
    return { ok: false, error: 'Provide exactly one IP address to unblock.' };
  }

  const normalized = normalizeIpAddress(positionals[0]);
  if (!normalized) {
    return { ok: false, error: `Invalid IP address: ${positionals[0]}` };
  }

  return { ok: true, command: { mode: 'unblock', ip: normalized } };
}

export function parseEnvFile(content: string): Record<string, string> {
  const parsed: Record<string, string> = {};
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const withoutExport = line.startsWith('export ') ? line.slice(7).trim() : line;
    const eqIndex = withoutExport.indexOf('=');
    if (eqIndex <= 0) continue;

    const key = withoutExport.slice(0, eqIndex).trim();
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(key)) continue;

    let value = withoutExport.slice(eqIndex + 1).trim();
    if (value.startsWith('"') && value.endsWith('"') && value.length >= 2) {
      value = value
        .slice(1, -1)
        .replace(/\\n/g, '\n')
        .replace(/\\r/g, '\r')
        .replace(/\\"/g, '"')
        .replace(/\\\\/g, '\\');
    } else if (value.startsWith("'") && value.endsWith("'") && value.length >= 2) {
      value = value.slice(1, -1);
    } else {
      value = value.replace(/\s+#.*$/, '').trim();
    }

    parsed[key] = value;
  }
  return parsed;
}

export function loadProjectEnv(
  env: NodeJS.ProcessEnv = process.env,
  candidatePaths?: string[],
): void {
  const apiDir = resolve(__dirname, '../..');
  const repoRoot = resolve(__dirname, '../../../..');
  const paths = candidatePaths ?? [resolve(apiDir, '.env'), resolve(repoRoot, '.env')];

  for (const filePath of paths) {
    if (!existsSync(filePath)) continue;
    const entries = parseEnvFile(readFileSync(filePath, 'utf8'));
    for (const [key, value] of Object.entries(entries)) {
      if (env[key] === undefined) {
        env[key] = value;
      }
    }
  }
}

export function sanitizeErrorMessage(
  error: unknown,
  env: NodeJS.ProcessEnv = process.env,
): string {
  const raw = error instanceof Error ? error.message : String(error);
  let sanitized = raw.replace(/\bpostgres(?:ql)?:\/\/[^\s"'`]+/gi, '[REDACTED_DATABASE_URL]');
  const dbUrl = env.DATABASE_URL?.trim();
  if (dbUrl) {
    sanitized = sanitized.split(dbUrl).join('[REDACTED_DATABASE_URL]');
  }
  return sanitized;
}

export function formatBlockedIpsList(entries: BlockedIpEntry[]): string {
  if (entries.length === 0) {
    return 'No blocked IPs found.';
  }

  const lines = [`Blocked IPs (${entries.length}):`];
  for (const entry of entries) {
    const scope = entry.isPermanent
      ? 'permanent'
      : `temporary (expires ${entry.expiresAt ? entry.expiresAt.toISOString() : 'unknown'})`;
    const parts = [entry.ipAddress, scope];
    if (typeof entry.failedAttempts === 'number') {
      parts.push(`failures: ${entry.failedAttempts}`);
    }
    if (entry.blockedAt) {
      parts.push(`blocked: ${entry.blockedAt.toISOString()}`);
    }
    parts.push(`reason: ${entry.reason ?? '-'}`);
    lines.push(`- ${parts.join(' | ')}`);
  }
  return lines.join('\n');
}

/**
 * AuditService adapter for CLI invocations.
 * AuditLog.actorId has a foreign key to users(id), so non-user CLI actors cannot be stored
 * directly in actorId without triggering a PostgreSQL FK violation. Keeping actorId null
 * and recording CLI_ACTOR in both userAgent and after.actor ensures the audit row persists.
 */
export class CliAuditService extends AuditService {
  override record(params: Parameters<AuditService['record']>[0]) {
    if (params.ctx?.actorId !== CLI_ACTOR) {
      return super.record(params);
    }

    const after =
      params.after && typeof params.after === 'object' && !Array.isArray(params.after)
        ? { ...(params.after as Record<string, unknown>), actor: CLI_ACTOR }
        : { value: params.after, actor: CLI_ACTOR };

    return super.record({
      ...params,
      after,
      ctx: {
        ...params.ctx,
        actorId: undefined,
        ua: params.ctx?.ua ?? CLI_ACTOR,
      },
    });
  }
}

async function createDefaultIpSecurityService() {
  const prisma = new PrismaService();
  try {
    await prisma.$connect();
  } catch (error) {
    await prisma.$disconnect().catch(() => undefined);
    throw error;
  }
  const audit = new CliAuditService(prisma);
  const service = new IpSecurityService(prisma, audit);
  return {
    service,
    close: () => prisma.$disconnect(),
  };
}

export async function runCli(options: RunCliOptions): Promise<number> {
  const io: CliIo = options.io ?? {
    stdout: (msg) => process.stdout.write(`${msg}\n`),
    stderr: (msg) => process.stderr.write(`${msg}\n`),
  };
  const env = options.env ?? process.env;

  const parsed = parseCliArgs(options.argv);
  if (!parsed.ok) {
    io.stderr(`Error: ${parsed.error}\n${USAGE_TEXT}`);
    return 1;
  }

  const loadEnv = options.loadEnv ?? loadProjectEnv;
  loadEnv(env);

  if (!options.createService && !env.DATABASE_URL?.trim()) {
    io.stderr(
      'Error: DATABASE_URL is not set. Configure apps/api/.env or root .env before running this command.',
    );
    return 1;
  }

  let close: (() => Promise<void>) | undefined;
  try {
    const context = await (options.createService ?? createDefaultIpSecurityService)();
    close = context.close;

    if (parsed.command.mode === 'list') {
      const blocked = await context.service.listBlockedIps();
      io.stdout(formatBlockedIpsList(blocked));
      return 0;
    }

    if (parsed.command.mode === 'disable-allowlist') {
      if (!context.service.disableStrictAllowlist) {
        throw new Error('disableStrictAllowlist is not supported by this IpSecurityService.');
      }
      await context.service.disableStrictAllowlist(CLI_ACTOR);
      io.stdout(`Disabled strict IP allowlist mode (audit: ${CLI_ACTOR})`);
      return 0;
    }

    if (parsed.command.mode === 'allow') {
      if (!context.service.addAllowlistEntry) {
        throw new Error('addAllowlistEntry is not supported by this IpSecurityService.');
      }
      const created = await context.service.addAllowlistEntry(
        { ipOrCidr: parsed.command.ipOrCidr, note: 'Added via rescue CLI' },
        CLI_ACTOR,
      );
      io.stdout(`Added to IP allowlist: ${created.cidrOrIp} (audit: ${CLI_ACTOR})`);
      return 0;
    }

    if (parsed.command.mode === 'unblock') {
      await context.service.unblockIp(parsed.command.ip, CLI_ACTOR);
      io.stdout(`Unblocked IP: ${parsed.command.ip} (audit: ${CLI_ACTOR})`);
      return 0;
    }

    const blocked = await context.service.listBlockedIps();
    if (blocked.length === 0) {
      io.stdout('No blocked IPs found.');
      return 0;
    }
    for (const entry of blocked) {
      await context.service.unblockIp(entry.ipAddress, CLI_ACTOR);
    }
    const ips = blocked.map((entry) => entry.ipAddress).join(', ');
    io.stdout(`Unblocked ${blocked.length} IP(s): ${ips} (audit: ${CLI_ACTOR})`);
    return 0;
  } catch (error: unknown) {
    io.stderr(`Error: ${sanitizeErrorMessage(error, env)}`);
    return 1;
  } finally {
    if (close) {
      await close();
    }
  }
}

if (require.main === module) {
  runCli({ argv: process.argv.slice(2) })
    .then((exitCode) => {
      process.exitCode = exitCode;
    })
    .catch((error: unknown) => {
      process.stderr.write(`Error: ${sanitizeErrorMessage(error)}\n`);
      process.exitCode = 1;
    });
}
