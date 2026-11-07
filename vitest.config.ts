import { defineLeyyoConfig } from './vitest.shared.ts';

// Every workspace at once; each workspace also has its own config for its own `npm test`.
export default defineLeyyoConfig({
  include: ['workspaces/*/test/**/*.test.ts'],
  coverage: ['workspaces/*/src/**/*.ts'],
});
