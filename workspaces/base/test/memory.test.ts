import { afterEach, describe, expect, it } from 'vitest';
import { widecolumns } from '@leyyo/widecolumn';
import { MemoryWidecolumnDatabase, widecolumnSuite } from '@leyyo/widecolumn/testing';

describe('[6.1] the memory database', () => {
  afterEach(() => {
    widecolumns.$testReset();
  });

  it('[6.1.1] forgets its tables when it closes', async () => {
    const db = MemoryWidecolumnDatabase.create('closing').memory({}).attach();
    await db.connect();
    await db.createTable('t', ['f']);
    await db.put('t', 'k', { f: { q: 'v' } });
    await db.close();
    await db.connect();
    expect(db.native.size).toBe(0);
    await db.close();
  });

  it('[6.1.2] orders keys by their UTF-8 bytes', async () => {
    const db = MemoryWidecolumnDatabase.create('order').memory({}).attach();
    await db.connect();
    await db.createTable('t', ['f']);
    // U+1F600 sorts before U+FF5E by UTF-16 code units, after it by UTF-8 bytes.
    for (const key of ['\u{1F600}', '～', 'b', 'a']) {
      await db.put('t', key, { f: { q: key } });
    }
    expect((await db.scan('t')).map((r) => r.key)).toEqual(['a', 'b', '～', '\u{1F600}']);
    await db.close();
  });
});

widecolumnSuite(7, {
  attach: (name) => MemoryWidecolumnDatabase.create(name).memory({}).attach(),
});
