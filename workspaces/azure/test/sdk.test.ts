import { describe, test, vi } from 'vitest';
import { strict as assert } from 'node:assert';

// Counts the loads of the library: the factory runs when a module imports it the first time.
const library = vi.hoisted(() => ({ loads: 0 }));
vi.mock('@azure/data-tables', async (importOriginal) => {
  library.loads += 1;
  return importOriginal();
});

describe('the library', () => {
  test('[widecolumn-t153] the main entry loads no @azure/data-tables; /sdk gives it', async () => {
    const driver: Record<string, unknown> = await import('@leyyo/widecolumn-azure');
    assert.equal(typeof driver['WidecolumnAzure'], 'function');
    assert.equal('azureTables' in driver, false);
    assert.equal(library.loads, 0);
    const { azureTables } = await import('@leyyo/widecolumn-azure/sdk');
    assert.equal(typeof azureTables.TableClient, 'function');
    assert.equal(library.loads, 1);
  });
});
