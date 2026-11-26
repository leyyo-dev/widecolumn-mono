import { afterEach, describe, test } from 'vitest';
import { strict as assert } from 'node:assert';
import { testMatch } from '@leyyo/core/testing';
import { widecolumns } from '@leyyo/widecolumn';
import { WidecolumnMemory } from '@leyyo/widecolumn/testing';
import { widecolumnSuite } from '@leyyo/widecolumn/testing/suite';

describe('the memory database', () => {
  afterEach(() => {
    widecolumns.$testReset();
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
