// The shared tests (they need Vitest); `@leyyo/widecolumn/testing` loads without it, so a script or
// an example can take its memory drivers and helpers next to those of other packages.
export { widecolumnSuite, type WidecolumnSuiteTarget } from './suite.ts';
