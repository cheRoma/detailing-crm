import eslint from '@eslint/js';
import tseslint from 'typescript-eslint';
import globals from 'globals';

/**
 * The API's first real lint. It was `eslint src test || true` with no config on ESLint 10 — a
 * command that could only ever fail silently. This is the `typescript-eslint` recommended set on a
 * flat config: no Prettier (formatting is not this gate's job). Type-aware checking is on only for
 * a handful of rules — not the full `recommendedTypeChecked` (a separate conversation) — because a
 * forgotten `await` in this codebase commits a transaction without the write it was supposed to
 * make, or leaks a rejection into `unhandledRejection` instead of the response. Same reasoning
 * extends to `restrict-template-expressions` (a `null`/object printed straight into a message —
 * Telegram texts, error strings), `switch-exhaustiveness-check` (a status `switch` missing a new
 * enum member), `no-base-to-string` (`[object Object]` in a string), and `await-thenable` (an
 * `await` on a non-promise, usually a lost call).
 */
export default tseslint.config(
  { ignores: ['dist/**', 'node_modules/**', 'prisma/migrations/**'] },
  eslint.configs.recommended,
  ...tseslint.configs.recommended,
  {
    languageOptions: {
      globals: { ...globals.node, ...globals.jest },
      parserOptions: {
        projectService: true,
        tsconfigRootDir: import.meta.dirname,
      },
    },
    rules: {
      '@typescript-eslint/no-floating-promises': 'error',
      '@typescript-eslint/no-misused-promises': 'error',
      '@typescript-eslint/restrict-template-expressions': 'error',
      '@typescript-eslint/switch-exhaustiveness-check': 'error',
      '@typescript-eslint/no-base-to-string': 'error',
      '@typescript-eslint/await-thenable': 'error',
      // A leading underscore, or a sibling left behind by `...rest` destructuring, is a deliberate
      // discard — the codebase strips ids and costs out of objects exactly this way.
      '@typescript-eslint/no-unused-vars': [
        'error',
        {
          argsIgnorePattern: '^_',
          varsIgnorePattern: '^_',
          caughtErrorsIgnorePattern: '^_',
          destructuredArrayIgnorePattern: '^_',
          ignoreRestSiblings: true,
        },
      ],
    },
  },
  {
    // Test bodies read supertest responses as `any` and reach for `require` — idiomatic there, and
    // typing every `res.body` would add noise without catching a bug. Relaxed for specs only.
    files: ['test/**/*.ts', 'src/**/*.spec.ts'],
    rules: {
      '@typescript-eslint/no-explicit-any': 'off',
      '@typescript-eslint/no-require-imports': 'off',
    },
  },
);
