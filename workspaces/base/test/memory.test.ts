import { afterEach, describe, test } from 'vitest';
import { strict as assert } from 'node:assert';
import { errorTexts } from '@leyyo/core';
import { testMatch, testTool } from '@leyyo/core/testing';
import {
  WidecolumnAuthenticationError,
  WidecolumnDatabaseError,
  WidecolumnQueryError,
  WidecolumnQuotaError,
  WidecolumnTimeoutError,
  WidecolumnUnavailableError,
  widecolumns,
} from '@leyyo/widecolumn';
import { WidecolumnMemory } from '@leyyo/widecolumn/testing';
import { widecolumnSuite } from '@leyyo/widecolumn-testing';

describe('the memory database', () => {
  afterEach(() => {
    widecolumns.$testReset();
  });

  test('[widecolumn-t204] a cell that holds no counter answers a caller with no connection, table or column, while the service reads them', async () => {
    const db = WidecolumnMemory.create('main').configure({}).attach();
    await db.connect();
    await db.createTable('visits', ['stats']);
    await db.put('visits', 'k1', { stats: { count: 'many' } });
    const error = await testTool.rejectionOf(db.increment('visits', 'k1', 'stats:count'));
    assert.ok(error instanceof WidecolumnQueryError);
    testMatch.like(error.params, { connection: 'main', driver: db.tech, column: 'stats:count' });
    assert.equal(
      error.message,
      'Wide-column database main could not increment the cell: it does not hold a counter',
    );
    const json = error.toPublicJSON();
    assert.deepEqual(json.params, { op: 'increment' });
    assert.equal(
      json.message,
      'Wide-column database could not increment the cell: it does not hold a counter',
    );
    assert.equal(errorTexts.localize(error), json.message);
    await db.close();
  });

  test('[widecolumn-t205] every error class of the package keeps the same params out of an answer', () => {
    const params = {
      connection: 'main',
      driver: 'memory',
      table: 'visits',
      family: 'stats',
      column: 'stats:count',
      op: 'increment',
    };
    for (const cls of [
      WidecolumnAuthenticationError,
      WidecolumnDatabaseError,
      WidecolumnQueryError,
      WidecolumnQuotaError,
      WidecolumnTimeoutError,
      WidecolumnUnavailableError,
    ]) {
      const error = new cls(params);
      assert.deepEqual(error.toPublicJSON().params, { op: 'increment' }, cls.name);
      assert.equal(error.params['table'], 'visits', cls.name);
    }
  });

  test('[widecolumn-t92] forgets its tables when it closes', async () => {
    const db = WidecolumnMemory.create('closing').configure({}).attach();
    await db.connect();
    await db.createTable('t', ['f']);
    await db.put('t', 'k', { f: { q: 'v' } });
    await db.close();
    await db.connect();
    assert.equal(db.native.size, 0);
    await db.close();
  });

  test('[widecolumn-t93] orders keys by their UTF-8 bytes', async () => {
    const db = WidecolumnMemory.create('order').configure({}).attach();
    await db.connect();
    await db.createTable('t', ['f']);
    // U+1F600 sorts before U+FF5E by UTF-16 code units, after it by UTF-8 bytes.
    for (const key of ['\u{1F600}', '～', 'b', 'a']) {
      await db.put('t', key, { f: { q: key } });
    }
    testMatch.same(
      (await db.scan('t')).map((r) => r.key),
      ['a', 'b', '～', '\u{1F600}'],
    );
    await db.close();
  });
});

widecolumnSuite(7, {
  attach: (name) => WidecolumnMemory.create(name).configure({}).attach(),
});
