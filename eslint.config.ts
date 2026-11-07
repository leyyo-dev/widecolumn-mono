import js from '@eslint/js';
import vitest from '@vitest/eslint-plugin';
import prettier from 'eslint-config-prettier';
import jsdoc from 'eslint-plugin-jsdoc';
import { defineConfig } from 'eslint/config';
import tseslint from 'typescript-eslint';

export default defineConfig(
  {
    ignores: ['**/dist/', '**/coverage/', '**/src/assets/', '**/node_modules/'],
  },
  js.configs.recommended,
  tseslint.configs.strictTypeChecked,
  tseslint.configs.stylisticTypeChecked,
  {
    languageOptions: {
      // Rules that need type information use the nearest tsconfig.json.
      parserOptions: { projectService: true, tsconfigRootDir: import.meta.dirname },
    },
    rules: {
      // Type imports with `import type`; together with verbatimModuleSyntax this keeps the output explicit.
      '@typescript-eslint/consistent-type-imports': 'error',
      '@typescript-eslint/consistent-type-exports': 'error',
      '@typescript-eslint/no-import-type-side-effects': 'error',
      // Catches missing cases in switches over unions and enums.
      '@typescript-eslint/switch-exhaustiveness-check': 'error',
      // In a decorator-based platform, empty classes that carry decorators (e.g. @Injectable) are legitimate.
      '@typescript-eslint/no-extraneous-class': ['error', { allowWithDecorator: true }],
    },
  },
  {
    // Public API documentation: every exported declaration of library and app sources needs JSDoc.
    files: ['workspaces/*/src/**/*.ts'],
    ...jsdoc.configs['flat/recommended-typescript-error'],
    rules: {
      ...jsdoc.configs['flat/recommended-typescript-error'].rules,
      'jsdoc/require-jsdoc': [
        'error',
        {
          publicOnly: true,
          require: {
            FunctionDeclaration: true,
            ClassDeclaration: true,
            MethodDefinition: true,
            ArrowFunctionExpression: true,
          },
          contexts: [
            'TSInterfaceDeclaration',
            'TSTypeAliasDeclaration',
            'TSEnumDeclaration',
            'ExportNamedDeclaration > VariableDeclaration',
          ],
          checkConstructors: false,
        },
      ],
      // Types come from TypeScript; @param/@returns are written only where they add information.
      'jsdoc/require-param': 'off',
      'jsdoc/require-returns': 'off',
    },
  },
  {
    files: ['**/test/**/*.ts'],
    ...vitest.configs.recommended,
  },
  {
    // Every describe/it/test title starts with its id, e.g. `[1.4]` or `[1.4.2]`.
    files: ['**/test/**/*.ts'],
    rules: {
      // The second argument is the message shown on failure.
      'vitest/valid-expect': ['error', { maxArgs: 2 }],
      // Type tests assert with expectTypeOf; `npm run x:type` checks them.
      'vitest/expect-expect': ['error', { assertFunctionNames: ['expect', 'expectTypeOf'] }],
      'vitest/valid-title': [
        'error',
        {
          mustMatch: {
            describe: ['^\\[\\d+(\\.\\d+)*\\] ', 'Start the title with its id, e.g. [1.4]'],
            it: ['^\\[\\d+(\\.\\d+)+\\] ', 'Start the title with its id, e.g. [1.4.2]'],
            test: ['^\\[\\d+(\\.\\d+)+\\] ', 'Start the title with its id, e.g. [1.4.2]'],
          },
        },
      ],
    },
  },
  {
    // Config files work with loosely typed external libraries.
    files: ['**/*.config.ts', 'vitest.shared.ts'],
    rules: {
      '@typescript-eslint/no-unsafe-assignment': 'off',
      '@typescript-eslint/no-unsafe-member-access': 'off',
    },
  },
  prettier,
);
