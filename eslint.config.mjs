import { defineConfig, globalIgnores } from 'eslint/config';
import nextVitals from 'eslint-config-next/core-web-vitals';
import nextTs from 'eslint-config-next/typescript';
import prettierConfig from 'eslint-config-prettier';
import unicorn from 'eslint-plugin-unicorn';
import noSecrets from 'eslint-plugin-no-secrets';
import jsxA11y from 'eslint-plugin-jsx-a11y';
import betterTailwindcss from 'eslint-plugin-better-tailwindcss';

/** @type {import('eslint').Linter.Config[]} */
const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  prettierConfig,

  // ──────────────────────────────────────────────────────────────
  // Next registers jsx-a11y for React source files; apply its rules only there.
  // ──────────────────────────────────────────────────────────────
  {
    files: ['src/**/*.{jsx,tsx}'],
    rules: jsxA11y.configs.recommended.rules,
  },

  // ──────────────────────────────────────────────────────────────
  // better-tailwindcss: detecta clases arbitrarias que tienen
  // equivalente canónico en el theme (ej. size-[15px] -> size-3.75),
  // clases duplicadas/conflictivas y clases desconocidas.
  // No incluye enforce-consistent-class-order: ya lo cubre
  // prettier-plugin-tailwindcss en el formateo.
  // ──────────────────────────────────────────────────────────────
  {
    files: ['src/**/*.{ts,tsx}'],
    plugins: { 'better-tailwindcss': betterTailwindcss },
    settings: {
      'better-tailwindcss': {
        entryPoint: 'src/app/globals.css',
      },
    },
    rules: {
      'better-tailwindcss/enforce-canonical-classes': 'warn',
      'better-tailwindcss/no-duplicate-classes': 'warn',
      'better-tailwindcss/no-unnecessary-whitespace': 'warn',
      'better-tailwindcss/no-conflicting-classes': 'error',
    },
  },

  // ──────────────────────────────────────────────────────────────
  // no-secrets: detecta credentials y tokens hardcodeados en código
  // ──────────────────────────────────────────────────────────────
  {
    plugins: { 'no-secrets': noSecrets },
    rules: {
      'no-secrets/no-secrets': ['error', { tolerance: 5.7 }],
    },
  },

  // ──────────────────────────────────────────────────────────────
  // unicorn: reglas de calidad y corrección de bugs comunes
  // ──────────────────────────────────────────────────────────────
  {
    plugins: { unicorn },
    rules: {
      'unicorn/no-array-for-each': 'error',
      'unicorn/no-for-loop': 'error',
      'unicorn/prefer-includes': 'error',
      'unicorn/prefer-string-slice': 'error',
      'unicorn/prefer-optional-catch-binding': 'error',
      'unicorn/no-useless-undefined': 'error',
      'unicorn/prefer-number-properties': 'error',
      'unicorn/throw-new-error': 'error',
      'unicorn/no-instanceof-array': 'error',
      'unicorn/prefer-type-error': 'error',
      'unicorn/error-message': 'error',
    },
  },

  // ──────────────────────────────────────────────────────────────
  // react: seguridad — plugin ya registrado por eslint-config-next.
  // no-danger bloquea dangerouslySetInnerHTML, el único vector de
  // XSS de DOM (js/xss-through-dom) que puede aparecer en la app.
  // ──────────────────────────────────────────────────────────────
  {
    files: ['src/**/*.{jsx,tsx}'],
    rules: {
      'react/no-danger': 'error',
    },
  },

  // ──────────────────────────────────────────────────────────────
  // @typescript-eslint adicional (estricto)
  // ──────────────────────────────────────────────────────────────
  {
    files: ['**/*.{ts,tsx}'],
    rules: {
      '@typescript-eslint/no-explicit-any': 'error',
      '@typescript-eslint/consistent-type-imports': [
        'error',
        { prefer: 'type-imports', fixStyle: 'inline-type-imports' },
      ],
      '@typescript-eslint/no-non-null-assertion': 'warn',
      '@typescript-eslint/no-unused-vars': [
        'error',
        {
          argsIgnorePattern: '^_',
          varsIgnorePattern: '^_',
          caughtErrorsIgnorePattern: '^_',
        },
      ],
    },
  },

  // ──────────────────────────────────────────────────────────────
  // Type-checked rules — solo archivos src TS/TSX
  // Más lentas (~10s extra) pero detectan bugs que TypeScript no cubre:
  // floating promises, await en no-promises, async en event handlers
  // ──────────────────────────────────────────────────────────────
  {
    files: ['src/**/*.{ts,tsx}'],
    languageOptions: {
      parserOptions: {
        projectService: true,
        tsconfigRootDir: import.meta.dirname,
      },
    },
    rules: {
      '@typescript-eslint/no-floating-promises': 'error',
      '@typescript-eslint/no-misused-promises': [
        'error',
        { checksVoidReturn: { attributes: false } },
      ],
      '@typescript-eslint/await-thenable': 'error',
    },
  },

  // ──────────────────────────────────────────────────────────────
  // Test doubles intentionally use native links, explicit undefined and
  // domain-specific `role` props; these are not production accessibility nodes.
  {
    files: ['src/**/__tests__/**/*.{ts,tsx}'],
    rules: {
      '@next/next/no-html-link-for-pages': 'off',
      'jsx-a11y/aria-role': 'off',
      'unicorn/no-useless-undefined': 'off',
    },
  },
  {
    files: ['scripts/**/*.cjs'],
    rules: { '@typescript-eslint/no-require-imports': 'off' },
  },

  // Ignorar directorios globales
  // ──────────────────────────────────────────────────────────────
  globalIgnores([
    '.next/**',
    'coverage/**',
    '.agent/**',
    '.agents/**',
    '.claude/**',
    '.gemini/**',
    // Local rehearsals and alternate checkouts are outside this project's lint scope.
    // Flat config does not inherit their exclusions from .gitignore.
    '.superpowers/**',
    '.scratch/**',
    '.worktrees/**',
    'out/**',
    'build/**',
    'next-env.d.ts',
    'node_modules/**',
    'public/**',
    'dist/**',
    'docs/**',
    'cypress/**',
    'jest/**',
    // Local Supabase runtime artifacts (gitignored, regenerated by `supabase start`).
    'supabase/.temp/**',
    // Playwright output (gitignored, regenerated by `pnpm test:e2e`) — flat
    // config doesn't read .gitignore, so without this ESLint lints minified
    // vendor JS bundled into the HTML report (thousands of false positives).
    'playwright-report/**',
    'test-results/**',
  ]),
]);

export default eslintConfig;
