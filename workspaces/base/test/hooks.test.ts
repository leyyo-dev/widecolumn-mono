import { afterEach, describe, test, vi } from 'vitest';
import { strict as assert } from 'node:assert';
import { Logger, ServiceUnavailableError, sourceHooks, type SourceOpened } from '@leyyo/core';
import { testMatch, testTool } from '@leyyo/core/testing';
import { widecolumns } from '@leyyo/widecolumn';
import { WidecolumnMemory } from '@leyyo/widecolumn/testing';

// The hooks of the area and of one connection are in the contract suite (contract.test.ts);
// this is what the memory database reports.

afterEach(() => {
  widecolumns.$testReset();
  sourceHooks.$testReset();
});

describe('hooks of the widecolumn connections', () => {
  test('[widecolumn-t91] a hook object gets opened and closed with the fields of the connection', async () => {
    const opened: SourceOpened[] = [];
    widecolumns.hook({ opened: (e) => void opened.push(e) });
    const db = WidecolumnMemory.create('reports').configure({}).attach();
    await db.connect();
    await testTool.flush();
    testMatch.like(opened[0], {
      area: 'widecolumn',
      tech: 'memory',
      name: 'reports',
      given: 'options',
      hasNative: false,
    });
    assert.match(opened[0]?.driver ?? '', /WidecolumnMemory$/);
    await db.close();
  });

  test('[widecolumn-t156] a hook runs after the work, never awaited by it; a failing hook is logged and dropped', async () => {
    const warn = vi.fn();
    vi.spyOn(Logger.prototype as unknown as Record<'warn', unknown>, 'warn', 'get').mockReturnValue(
      warn,
    );
    const calls: string[] = [];
    try {
      // A hook that never settles: connect and close do not wait for it.
      widecolumns.hook({
        opened: () => {
          calls.push('pending');
          return new Promise<void>(() => undefined);
        },
      });
      widecolumns.hook({
        opened: () => {
          calls.push('failing');
          throw new ServiceUnavailableError();
        },
      });
      const db = WidecolumnMemory.create('reports').configure({}).attach();
      await db.connect();
      assert.equal(db.isConnected, true);
      await testTool.flush();
      testMatch.same(calls.sort(), ['failing', 'pending']);
      assert.ok(warn.mock.calls.some((c) => c[0] === 'a hook failed'));
      await db.close();
      assert.equal(db.isConnected, false);
    } finally {
      vi.restoreAllMocks();
    }
  });
});
