import { afterEach, describe, expect, it } from 'vitest';
import { sourceHooks, type SourceOpened } from '@leyyo/core';
import { testTool } from '@leyyo/core/testing';
import { widecolumns } from '@leyyo/widecolumn';
import { WidecolumnMemory } from '@leyyo/widecolumn/testing';

// The hooks of the area and of one connection are in the contract suite (contract.test.ts, [9.7]
// and [9.8]); this is what the memory database reports.

afterEach(() => {
  widecolumns.$testReset();
  sourceHooks.$testReset();
});

describe('[8.1] hooks of the widecolumn connections', () => {
  it('[8.1.1] a hook object gets opened and closed with the fields of the connection', async () => {
    const opened: SourceOpened[] = [];
    widecolumns.hook({ opened: (e) => void opened.push(e) });
    const db = WidecolumnMemory.create('reports').configure({}).attach();
    await db.connect();
    await testTool.flush();
    expect(opened[0]).toMatchObject({
      area: 'widecolumn',
      tech: 'memory',
      name: 'reports',
      given: 'options',
      hasNative: false,
    });
    expect(opened[0]?.driver).toMatch(/WidecolumnMemory$/);
    await db.close();
  });
});
