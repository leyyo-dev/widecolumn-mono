import { describe, test, vi } from 'vitest';
import { strict as assert } from 'node:assert';

// Counts the loads of the library: the factory runs when a module imports it the first time.
const library = vi.hoisted(() => ({ loads: 0 }));
vi.mock('cassandra-driver', async (importOriginal) => {
  library.loads += 1;
  return importOriginal();
});

describe('the library', () => {
  test('[widecolumn-t155] the main entry loads no cassandra-driver; /sdk gives it', async () => {
    const driver: Record<string, unknown> = await import('@leyyo/widecolumn-cassandra');
    assert.equal(typeof driver['WidecolumnCassandra'], 'function');
    assert.equal('cassandra' in driver, false);
    assert.equal(library.loads, 0);
    const { cassandra } = await import('@leyyo/widecolumn-cassandra/sdk');
    assert.equal(typeof cassandra.Client, 'function');
    assert.equal(library.loads, 1);
  });
});
