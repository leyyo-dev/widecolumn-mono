import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll } from 'vitest';

// Test workers write nothing to stdout. The default log writer of leyyo/core writes there, and
// Vitest captures only console output, not stdout; its own reports come from the main process,
// so they are not affected. Tests of a writer give it a stream of their own.
process.stdout.write = () => true;

// Every test file gets a temp folder of its own as `os.tmpdir()` (it reads TMPDIR at each call),
// removed with everything in it when the file ends.
const before = process.env['TMPDIR'];
const temp = fs.mkdtempSync(
  path.join(os.tmpdir(), `leyyo-test-${path.basename(import.meta.dirname)}-`),
);
process.env['TMPDIR'] = temp;
// What a test runs through a shell keeps its compile cache there, not in the developer's folder.
process.env['NODE_COMPILE_CACHE'] = path.join(temp, 'node-compile-cache');
// API documents are served only in `development` by default, and Vitest runs with NODE_ENV=test.
process.env['API_DOC_IS_SERVED'] = 'true';
afterAll(() => {
  if (before === undefined) {
    delete process.env['TMPDIR'];
  } else {
    process.env['TMPDIR'] = before;
  }
  // A child process of the tests may still write there for a moment.
  fs.rmSync(temp, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
});
