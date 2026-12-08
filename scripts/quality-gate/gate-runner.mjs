#!/usr/bin/env node
/**
 * Dev2 Unified Quality Gate Runner (`gate:fast` & `gate:full`)
 * Managed by C:\Dev2\_workspace\templates\quality-gate
 *
 * Usage:
 *   node scripts/quality-gate/gate-runner.mjs --mode fast [--cwd <dir>] [--changed-files f1,f2]
 *   node scripts/quality-gate/gate-runner.mjs --mode full [--cwd <dir>] [--skip-semgrep-docker]
 *
 * Also scans changed files against Protected Paths and prints:
 *   OWNER_GATE_TRIGGERED: [...]
 * so Orca Coordinator automatically escalates high-risk changes to Owner (Needs you).
 */
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const DEFAULT_PROTECTED_PATTERNS = [
  { tag: 'db-schema', re: /(^|\/)prisma\/schema\.prisma$/i },
  { tag: 'db-migration', re: /(^|\/)(migrations|shared\/sql)\/.*\.sql$/i },
  { tag: 'inter-app-contract', re: /(^|\/)contracts\//i },
  { tag: 'deploy-infra', re: /(^|\/)(deploy\/|Dockerfile|docker-compose\.prod)/i },
  { tag: 'ci-workflow', re: /(^|\/)\.github\/workflows\//i },
  { tag: 'workspace-standard', re: /(^|\/)_workspace\//i },
  { tag: 'auth-rbac', re: /(^|\/)auth\//i },
  { tag: 'tenant-isolation', re: /tenant|workspace-?scope/i },
  { tag: 'security-rules', re: /(^|\/)(\.semgrep\/|\.gitleaks\.toml|mcp\.json)/i },
];

function parseArgs(argv) {
  const opts = {
    mode: 'fast',
    cwd: process.cwd(),
    changedFiles: null,
    skipSemgrepDocker: false,
    dryRun: false,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === '--mode') {
      opts.mode = argv[i + 1];
      i += 1;
    } else if (a === '--cwd') {
      opts.cwd = path.resolve(argv[i + 1]);
      i += 1;
    } else if (a === '--changed-files') {
      opts.changedFiles = (argv[i + 1] || '')
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
      i += 1;
    } else if (a === '--skip-semgrep-docker') {
      opts.skipSemgrepDocker = true;
    } else if (a === '--dry-run') {
      opts.dryRun = true;
    }
  }
  return opts;
}

function getChangedFiles(cwd, explicit) {
  if (explicit) return explicit;
  const r = spawnSync('git', ['status', '--porcelain'], { cwd, encoding: 'utf8' });
  if (r.status !== 0 || !r.stdout) return [];
  return r.stdout
    .split(/\r?\n/)
    .filter(Boolean)
    .map((line) => line.slice(3).trim().replace(/\\/g, '/'));
}

export function detectOwnerGateTriggers(files) {
  const tags = new Set();
  for (const file of files) {
    const norm = file.replace(/\\/g, '/');
    for (const rule of DEFAULT_PROTECTED_PATTERNS) {
      if (rule.re.test(norm)) tags.add(rule.tag);
    }
  }
  return [...tags].sort();
}

function hasLocalBin(cwd, binName) {
  const ext = process.platform === 'win32' ? '.cmd' : '';
  return fs.existsSync(path.join(cwd, 'node_modules', '.bin', `${binName}${ext}`));
}

function runStep(name, cmd, args, cwd, { allowSkip = false, dryRun = false } = {}) {
  const label = `${cmd} ${args.join(' ')}`;
  if (dryRun) {
    console.log(`[DRY-RUN] ${name}: ${label}`);
    return { name, status: 'DRY-RUN', ms: 0 };
  }
  const t0 = Date.now();
  const res = spawnSync(cmd, args, {
    cwd,
    stdio: 'inherit',
    shell: process.platform === 'win32' && cmd !== process.execPath,
  });
  const ms = Date.now() - t0;
  if (res.status === 0) {
    console.log(`[PASS] ${name} (${ms}ms)`);
    return { name, status: 'PASS', ms };
  }
  if (allowSkip) {
    console.warn(`[WARN] ${name} exited ${res.status} (${ms}ms)`);
    return { name, status: 'WARN', ms };
  }
  console.error(`[FAIL] ${name} exited ${res.status} (${ms}ms)`);
  return { name, status: 'FAIL', ms };
}

function run() {
  const opts = parseArgs(process.argv.slice(2));
  const cwd = opts.cwd;
  const results = [];
  const tStart = Date.now();

  console.log(`=== Dev2 Quality Gate (${opts.mode.toUpperCase()}) in ${cwd} ===`);

  const changed = getChangedFiles(cwd, opts.changedFiles);
  const triggers = detectOwnerGateTriggers(changed);
  if (triggers.length > 0) {
    console.log(`OWNER_GATE_TRIGGERED: [${triggers.join(', ')}]`);
  }

  // 1. Biome (format + core lint + native noFloatingPromises)
  if (hasLocalBin(cwd, 'biome')) {
    results.push(runStep('biome', 'npx', ['biome', 'check', '.'], cwd, { dryRun: opts.dryRun }));
  }

  // 2. ast-grep fast structural security guard (<0.2s native Windows)
  if (hasLocalBin(cwd, 'ast-grep') && fs.existsSync(path.join(cwd, 'sgconfig.yml'))) {
    results.push(
      runStep('ast-grep', 'npx', ['ast-grep', 'scan', '--error'], cwd, { dryRun: opts.dryRun }),
    );
  }

  // 3. Type check (optional tsgo in fast mode, always tsc in full mode)
  if (opts.mode === 'fast' && hasLocalBin(cwd, 'tsgo')) {
    results.push(
      runStep('typecheck:tsgo', 'npx', ['tsgo', '--noEmit'], cwd, { dryRun: opts.dryRun }),
    );
  } else if (hasLocalBin(cwd, 'tsc') && fs.existsSync(path.join(cwd, 'tsconfig.json'))) {
    results.push(
      runStep('typecheck:tsc', 'npx', ['tsc', '--noEmit'], cwd, { dryRun: opts.dryRun }),
    );
  }

  // 4. Vitest unit tests (100% standard)
  if (hasLocalBin(cwd, 'vitest')) {
    results.push(runStep('vitest', 'npx', ['vitest', 'run'], cwd, { dryRun: opts.dryRun }));
  }

  // Full-only layers (Coordinator sequential run & CI)
  if (opts.mode === 'full') {
    // 5. Thin ESLint ONLY if Next.js config present
    if (hasLocalBin(cwd, 'eslint') && fs.existsSync(path.join(cwd, 'eslint.next.mjs'))) {
      results.push(
        runStep('eslint:next', 'npx', ['eslint', '--config', 'eslint.next.mjs', '.'], cwd, {
          dryRun: opts.dryRun,
        }),
      );
    }

    // 6. Knip dead code & unused deps
    if (hasLocalBin(cwd, 'knip') && fs.existsSync(path.join(cwd, 'knip.json'))) {
      results.push(runStep('knip', 'npx', ['knip'], cwd, { dryRun: opts.dryRun }));
    }

    // 7. Dependency Cruiser architecture boundaries
    const depConfig = fs.existsSync(path.join(cwd, '.dependency-cruiser.cjs'))
      ? '.dependency-cruiser.cjs'
      : '.dependency-cruiser.base.cjs';
    if (hasLocalBin(cwd, 'depcruise') && fs.existsSync(path.join(cwd, depConfig))) {
      results.push(
        runStep('depcruise', 'npx', ['depcruise', '--config', depConfig, 'src'], cwd, {
          dryRun: opts.dryRun,
        }),
      );
    }

    // 8. Migration SQL safety guard
    const migScript = path.join(cwd, 'scripts', 'quality-gate', 'qg-audit-migrations.mjs');
    if (fs.existsSync(migScript)) {
      results.push(
        runStep('migration-guard', process.execPath, [migScript, '--cwd', cwd], cwd, {
          dryRun: opts.dryRun,
        }),
      );
    }

    // 9. Doc hygiene audit
    const docScript = path.join(cwd, 'scripts', 'quality-gate', 'doc-hygiene.mjs');
    if (fs.existsSync(docScript)) {
      results.push(
        runStep('doc-hygiene', process.execPath, [docScript, '--audit', cwd], cwd, {
          allowSkip: true,
          dryRun: opts.dryRun,
        }),
      );
    }

    // 10. Semgrep OSS (Docker local on Windows / native on Linux CI)
    if (!opts.skipSemgrepDocker && fs.existsSync(path.join(cwd, '.semgrep'))) {
      if (process.platform === 'win32') {
        results.push(
          runStep(
            'semgrep:docker',
            'docker',
            [
              'run',
              '--rm',
              '-v',
              `${cwd}:/src`,
              'semgrep/semgrep:latest',
              'semgrep',
              '--config',
              '/src/.semgrep',
              '--error',
              '/src',
            ],
            cwd,
            { dryRun: opts.dryRun },
          ),
        );
      } else {
        results.push(
          runStep('semgrep', 'semgrep', ['--config', '.semgrep', '--error', '.'], cwd, {
            dryRun: opts.dryRun,
          }),
        );
      }
    }
  }

  const failed = results.filter((r) => r.status === 'FAIL');
  const totalMs = Date.now() - tStart;
  console.log(
    `=== Summary (${opts.mode}): ${results.length} steps, ${failed.length} failed (${totalMs}ms) ===`,
  );
  if (triggers.length > 0) {
    console.log(
      `REMINDER: Protected paths touched -> escalate to Owner (Needs you): ${triggers.join(', ')}`,
    );
  }
  if (failed.length > 0) process.exit(1);
}

if (
  process.argv[1] &&
  path.resolve(process.argv[1]) ===
    path.resolve(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'))
) {
  run();
}
