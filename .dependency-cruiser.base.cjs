/**
 * Dev2 Shared Architecture Guardrails (Dependency Cruiser base config)
 * Managed by C:\Dev2\_workspace\templates\quality-gate — do not edit directly.
 * Project overrides belong in `.dependency-cruiser.cjs` extending this module.
 */

/** @type {import('dependency-cruiser').IConfiguration} */
module.exports = {
  forbidden: [
    {
      name: 'no-circular',
      severity: 'error',
      comment: 'Circular dependencies create brittle initialization order and memory/DI bugs.',
      from: {},
      to: {
        circular: true,
      },
    },
    {
      name: 'no-cross-package-relative-import',
      severity: 'error',
      comment:
        'Do not reach across workspace packages via relative paths (../../packages/*); use workspace aliases.',
      from: {
        path: '^(apps|packages)/([^/]+)/',
      },
      to: {
        path: '^(apps|packages)/',
        pathNot: '^(apps|packages)/$2/',
      },
    },
    {
      name: 'no-relative-escape-out-of-repo',
      severity: 'error',
      comment:
        'Projects in C:\\Dev2\\projects\\* are independent repos. Cross-repo source imports are forbidden; use contracts/API/events.',
      from: {},
      to: {
        path: '^\\.\\./\\.\\./\\.\\./',
      },
    },
    {
      name: 'no-client-importing-server-only-modules',
      severity: 'error',
      comment:
        'Frontend/client bundles must never import database, queue, server crypto, or heavy server-only modules.',
      from: {
        path: '(^apps/web/|^samplepos\\.client/|^dashboard/|/client/|\\.client\\.)',
      },
      to: {
        path: '(^apps/api/|^apps/worker/|^SamplePOS\\.Server/|packages/database|packages/queue|@prisma/client|^prisma$|^bullmq$|^ioredis$|^pg$|^bcryptjs$|^argon2$|/server/)',
      },
    },
    {
      name: 'no-shared-depending-on-apps',
      severity: 'error',
      comment:
        'Shared packages (packages/shared, packages/ui, shared/) must remain leaf/foundation layers and never depend on apps/*.',
      from: {
        path: '^(packages/(shared|ui|config|auth)|shared)/',
      },
      to: {
        path: '^(apps/|SamplePOS\\.Server/|samplepos\\.client/|dashboard/)',
      },
    },
    {
      name: 'no-orphans-warn',
      severity: 'warn',
      comment:
        'Flag unreferenced source modules (entry points, tests, Next.js pages, NestJS modules excluded).',
      from: {
        orphan: true,
        pathNot: [
          '(^|/)\\.[^/]+\\.(js|cjs|mjs|ts|json)$',
          '\\.d\\.ts$',
          '(^|/)tsconfig\\.json$',
          '(^|/)(vitest|playwright|eslint|babel|jest|next|vite|tailwind|postcss)\\.config\\.',
          '\\.(test|spec)\\.(ts|tsx|js|jsx|mjs)$',
          '(^|/)(main|index|server|seed|cli)\\.(ts|tsx|js|mjs)$',
          '(^|/)app/.*(page|layout|loading|error|not-found|route|template|default)\\.(ts|tsx)$',
          '\\.(module|controller)\\.ts$',
        ],
      },
      to: {},
    },
  ],
  options: {
    doNotFollow: {
      path: ['node_modules', 'dist', 'build', '\\.next', 'coverage', 'generated', '_archive'],
    },
    exclude: {
      path: [
        'node_modules',
        'dist',
        'build',
        '\\.next',
        'coverage',
        'prisma/migrations',
        '_archive',
      ],
    },
    includeOnly:
      '^(src|apps|packages|SamplePOS\\.Server/src|samplepos\\.client/src|shared|dashboard/src)',
    tsPreCompilationDeps: true,
    enhancedResolveOptions: {
      exportsFields: ['exports'],
      conditionNames: ['import', 'require', 'node', 'default'],
      mainFields: ['module', 'main', 'types', 'typings'],
    },
    reporterOptions: {
      text: {
        highlightFocused: true,
      },
    },
  },
};
