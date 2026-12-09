import js from '@eslint/js';
import tseslint from 'typescript-eslint';

/** Node.js globals for the build, test and install scripts (plain JavaScript). */
const nodeGlobals = Object.fromEntries(
  ['process', 'console', 'setTimeout', 'clearTimeout', 'Buffer', 'URL'].map((name) => [name, 'readonly'])
);
const commonJsGlobals = Object.fromEntries(['require', 'module', 'exports', '__dirname', '__filename'].map((name) => [name, 'readonly']));

export default tseslint.config(
  { ignores: ['dist/**', 'node_modules/**', '.vscode-test/**', '.cache/**', 'test/fixtures/**', '*.vsix'] },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    rules: {
      '@typescript-eslint/no-explicit-any': 'off',
      '@typescript-eslint/no-unused-vars': ['warn', { argsIgnorePattern: '^_' }],
      'no-control-regex': 'off',
      // Micromark tokenizers keep the tokenize context in `self` for their nested state functions.
      '@typescript-eslint/no-this-alias': ['error', { allowedNames: ['self'] }]
    }
  },
  {
    files: ['**/*.mjs'],
    languageOptions: { globals: nodeGlobals }
  },
  {
    // The integration suite runs inside the extension host, which loads CommonJS.
    files: ['**/*.cjs'],
    languageOptions: { sourceType: 'commonjs', globals: { ...nodeGlobals, ...commonJsGlobals } },
    rules: { '@typescript-eslint/no-require-imports': 'off' }
  }
);
