import js from '@eslint/js';
import tseslint from 'typescript-eslint';

export default tseslint.config({ ignores: ['**/dist/**', '**/node_modules/**'] }, js.configs.recommended, {
  files: ['**/*.ts', '**/*.tsx'],
  extends: [...tseslint.configs.strictTypeChecked],
  languageOptions: { parserOptions: { projectService: true, tsconfigRootDir: import.meta.dirname } },
  rules: {
    // node:test's test() returns a promise the runner itself awaits.
    '@typescript-eslint/no-floating-promises': [
      'error',
      { allowForKnownSafeCalls: [{ from: 'package', name: ['test'], package: 'node:test' }] },
    ],
    // Numbers print as themselves in log and error texts.
    '@typescript-eslint/restrict-template-expressions': ['error', { allowNumber: true }],
  },
});
