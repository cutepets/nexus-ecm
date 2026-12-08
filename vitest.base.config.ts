import { defineConfig } from 'vitest/config';

/**
 * Dev2 Shared Vitest Base Configuration (100% Vitest Team Standard)
 * Managed by C:\Dev2\_workspace\templates\quality-gate
 *
 * Usage in project `vitest.config.ts`:
 *   import { mergeConfig, defineConfig } from 'vitest/config';
 *   import baseConfig from './vitest.base.config';
 *   export default mergeConfig(baseConfig, defineConfig({ ... }));
 */
export default defineConfig({
  test: {
    globals: true,
    environment: 'node',
    include: ['src/**/*.{test,spec}.{ts,tsx,js,jsx,mjs}', 'tests/**/*.{test,spec}.{ts,tsx}'],
    exclude: [
      '**/node_modules/**',
      '**/dist/**',
      '**/.next/**',
      '**/e2e/**',
      '**/tests/e2e/**',
      '**/*.e2e.spec.ts',
    ],
    passWithNoTests: false,
    clearMocks: true,
    restoreMocks: true,
    testTimeout: 15_000,
    hookTimeout: 15_000,
    reporters: process.env.CI ? ['default', 'junit'] : ['default'],
    outputFile: process.env.CI ? { junit: 'test-results/vitest-junit.xml' } : undefined,
    coverage: {
      provider: 'v8',
      reporter: ['text-summary', 'lcov', 'json-summary'],
      exclude: [
        '**/node_modules/**',
        '**/dist/**',
        '**/*.d.ts',
        '**/*.config.*',
        '**/prisma/**',
        '**/__mocks__/**',
      ],
    },
  },
});
