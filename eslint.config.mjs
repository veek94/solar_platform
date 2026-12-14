export default [
  {
    files: ['**/*.js', '**/*.cjs'],
    ignores: ['node_modules/**'],
    languageOptions: {
      ecmaVersion: 'latest',
      sourceType: 'script'
    },
    rules: {
      'no-redeclare': ['error', { builtinGlobals: false }],
      'no-func-assign': 'error'
    }
  }
];
