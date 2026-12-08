import nextCoreWebVitals from 'eslint-config-next/core-web-vitals';
import nextTypescript from 'eslint-config-next/typescript';
import tseslint from 'typescript-eslint';

/**
 * Flat config: `next lint` was removed in Next 16, and ESLint 9+ reads only this shape.
 *
 * `eslint-config-next` ships native flat arrays (`./core-web-vitals`, `./typescript`), so they are
 * spread in directly. The `FlatCompat` bridge that older guides use is deliberately avoided — under
 * ESLint 10 its config validator chokes on the plugins' circular references.
 *
 * `eslint-config-next/typescript` uses `typescript-eslint`'s non-type-aware `recommended` — no
 * `parserOptions.project`, so cross-type rules never run. Turned on here for a handful of rules that
 * catch real bugs in this repo (see `apps/api/eslint.config.mjs` for the same reasoning on the API
 * side), not the full `recommendedTypeChecked`.
 */
const config = [
  { ignores: ['.next/**', 'node_modules/**', 'playwright-report/**', 'test-results/**', 'e2e/.auth/**'] },
  ...nextCoreWebVitals,
  ...nextTypescript,
  {
    // Scoped to TS/TSX: the project service resolves files against `tsconfig.json`, which does not
    // (and should not) include this repo's plain `.mjs` config and script files.
    files: ['**/*.{ts,tsx}'],
    languageOptions: {
      parserOptions: {
        projectService: true,
        tsconfigRootDir: import.meta.dirname,
      },
    },
    plugins: { '@typescript-eslint': tseslint.plugin },
    rules: {
      '@typescript-eslint/restrict-template-expressions': 'error',
      '@typescript-eslint/switch-exhaustiveness-check': 'error',
      '@typescript-eslint/no-base-to-string': 'error',
      '@typescript-eslint/await-thenable': 'error',
      // A forgotten `await` on a request is an error that vanishes: the form says «saved» while the
      // API refused. Intentional fire-and-forget (`router.refresh()`, navigation) is marked `void`
      // with the reason next to it.
      '@typescript-eslint/no-floating-promises': 'error',
      // `attributes: false` — async handlers in JSX (`onClick`, `action`) are the React 19 / Next 16
      // idiom, not a mistake. The rule stays on for everything else: a Promise passed where a
      // boolean is tested, or a callback whose return value is dropped (`arr.forEach(async …)`).
      '@typescript-eslint/no-misused-promises': ['error', { checksVoidReturn: { attributes: false } }],
    },
  },
];

export default config;
