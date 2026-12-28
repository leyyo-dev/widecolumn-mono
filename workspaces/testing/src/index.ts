// The shared tests of the widecolumn packages. They need Vitest, so they live in this test-only
// package (a dev dependency); the fakes that need no Vitest stay in `@leyyo/widecolumn/testing`.
import './leyyo/guard.ts';

export { widecolumnSuite, type WidecolumnSuiteTarget } from './suite.ts';
