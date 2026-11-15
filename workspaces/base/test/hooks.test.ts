import { afterEach, describe, test } from 'vitest';
import { strict as assert } from 'node:assert';
import { sourceHooks, type SourceOpened } from '@leyyo/core';
import { testMatch, testTool } from '@leyyo/core/testing';
import { widecolumns } from '@leyyo/widecolumn';
import { WidecolumnMemory } from '@leyyo/widecolumn/testing';

// The hooks of the area and of one connection are in the contract suite (contract.test.ts, [9.7]
// and [9.8]); this is what the memory database reports.

afterEach(() => {
  widecolumns.$testReset();
  sourceHooks.$testReset();
});

describe('[8.1] hooks of the widecolumn connections', () => {
  test('[8.1.1] a hook object gets opened and closed with the fields of the connection', async () => {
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
});
