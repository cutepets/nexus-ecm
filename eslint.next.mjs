/**
 * Dev2 Thin ESLint Config — Next.js App Router ONLY
 * Managed by C:\Dev2\_workspace\templates\quality-gate
 *
 * Biome v2.6 handles 100% of formatting, import organization, unused vars, and
 * native `noFloatingPromises`. This thin ESLint layer ONLY covers Next.js-specific
 * framework rules (@next/next/*) that Biome does not yet replicate.
 *
 * Non-Next.js packages (NestJS, Express, Vite, shared) run 100% Biome with 0 ESLint.
 */
import nextPlugin from '@next/eslint-plugin-next';
import tseslint from 'typescript-eslint';

export default [
  {
    ignores: [
      '**/node_modules/**',
      '**/.next/**',
      '**/dist/**',
      '**/coverage/**',
      '**/_archive/**',
    ],
  },
  {
    files: ['**/*.{ts,tsx,js,jsx}'],
    languageOptions: {
      parser: tseslint.parser,
      parserOptions: {
        ecmaVersion: 'latest',
        sourceType: 'module',
        ecmaFeatures: { jsx: true },
      },
    },
    plugins: {
      '@next/next': nextPlugin,
    },
    rules: {
      ...nextPlugin.configs.recommended.rules,
      ...nextPlugin.configs['core-web-vitals'].rules,
    },
  },
];
