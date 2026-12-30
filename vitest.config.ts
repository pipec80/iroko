import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';
import path from 'path';

export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: {
      '@': path.resolve(__dirname, './src'),
      // `server-only` throws if imported outside Next.js build; in Vitest
      // (jsdom/Node) we just need a no-op shim so the module resolves.
      'server-only': path.resolve(__dirname, './src/test/server-only-shim.ts'),
    },
  },
  test: {
    environment: 'jsdom',
    globals: true,
    setupFiles: ['./src/test/setup.ts'],
    // Glob explícito para evitar que fast-glob interprete [locale], [slug], etc.
    // como clases de caracteres en Windows. Ver: https://github.com/mrmlnc/fast-glob#pattern-syntax
    include: ['src/**/*.{test,spec}.{ts,tsx}'],
    // Playwright specs live in src/test/e2e/ — excluded from unit run.
    exclude: ['**/node_modules/**', '**/dist/**', '**/.next/**', 'src/test/e2e/**'],
    clearMocks: true,
    restoreMocks: true,
    coverage: {
      provider: 'v8',
      reporter: ['text', 'json', 'html', 'lcov'],
      // Se mide solo código con lógica: lib + server actions + route
      // handlers + el edge proxy. La UI (shadcn, layouts, providers) se
      // cubre vía E2E, no con coverage unitario.
      include: [
        'src/lib/**/*.{ts,tsx}',
        'src/app/**/{actions,actions-*,*-actions}.ts',
        'src/app/**/route.ts',
        'src/proxy.ts',
      ],
      exclude: [
        'src/test/**',
        'src/types/**',
        'src/**/*.d.ts',
        // Wrappers triviales del SDK: solo instancian el cliente con cookies.
        'src/lib/supabase/client.ts',
        'src/lib/supabase/server.ts',
        'src/lib/supabase/admin.ts',
      ],
      // Trinquete: nunca bajarlos. Subirlos al cerrar cada fase de TESTING-PLAN.md.
      // Recalibrado (2026-08-05, Plan 005-E) al ampliar include con route
      // handlers + proxy.ts: 93.9 / 82.8 / 95.8 / 94.7 — margen ~4 puntos.
      thresholds: {
        statements: 90,
        branches: 78,
        functions: 90,
        lines: 90,
      },
    },
  },
});
