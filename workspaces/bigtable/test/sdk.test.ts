import { describe, test, vi } from 'vitest';
import { strict as assert } from 'node:assert';

// Counts the loads of the library: the factory runs when a module imports it the first time.
const library = vi.hoisted(() => ({ loads: 0 }));
vi.mock('@google-cloud/bigtable', async (importOriginal) => {
  library.loads += 1;
  return importOriginal();
});

describe('the library', () => {
  test('[widecolumn-t154] the main entry loads no @google-cloud/bigtable; /sdk gives it', async () => {
    const driver: Record<string, unknown> = await import('@leyyo/widecolumn-bigtable');
    assert.equal(typeof driver['WidecolumnBigtable'], 'function');
    assert.equal('bigtable' in driver, false);
    assert.equal(library.loads, 0);
    const { bigtable } = await import('@leyyo/widecolumn-bigtable/sdk');
    assert.equal(typeof bigtable.Bigtable, 'function');
    assert.equal(library.loads, 1);
  });
});
