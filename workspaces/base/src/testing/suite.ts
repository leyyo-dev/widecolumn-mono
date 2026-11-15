import { afterAll, beforeAll, describe, test as vitestTest, type TestContext } from 'vitest';
import { strict as assert } from 'node:assert';
import { testMatch } from '@leyyo/core/testing';
import { DeveloperError } from '@leyyo/core';
import {
  WidecolumnQueryError,
  WidecolumnUnavailableError,
  type WidecolumnBase,
} from '@leyyo/widecolumn';

/** What the suite runs on. */
export interface WidecolumnSuiteTarget {
  /** Creates an attached, unopened connection; the name is unique per call. */
  readonly attach: (name: string) => WidecolumnBase;
  /**
   * Tests the target cannot pass, by their id within the file (`'4.2'` for `[2.4.2]`), with the
   * reason; for databases or emulators that differ. They are skipped.
   */
  readonly gaps?: Readonly<Record<string, string>>;
  /** How long a test or a hook may take; 30 seconds by default, for servers in containers. */
  readonly timeoutMs?: number;
}

/**
 * The behaviour every wide-column driver must have: `widecolumnSuite(2, { attach })`. The suite
 * opens the connection, works on tables of its own (families `profile` and `stats`), drops them
 * and closes the connection at the end. The scan tests run only where `hasScan` is `true`.
 */
export function widecolumnSuite(file: number, target: WidecolumnSuiteTarget): void {
  const n = String(file);
  const suffix = `${String(process.pid)}${String(Date.now())}`;
  // Letters and digits only: the one form every database takes for a table name.
  const table = `leyyosuite${suffix}`;
  const scanned = `leyyoscan${suffix}`;
  const timeoutMs = target.timeoutMs ?? 30_000;
  let db: WidecolumnBase;

  /** `it` with the timeout of the target, skipped for a gap of the target. */
  const test =
    (id: string) =>
    (title: string, body: (ctx: TestContext) => Promise<void>): void => {
      (target.gaps?.[id] === undefined ? vitestTest : vitestTest.skip)(title, body, timeoutMs);
    };

  beforeAll(async () => {
    db = target.attach(`suite-${suffix}`);
    await db.connect();
    await db.createTable(table, ['profile', 'stats']);
    await db.createTable(scanned, ['profile', 'stats']);
  }, timeoutMs);

  afterAll(async () => {
    // Undefined when the connection could not be attached.
    if ((db as WidecolumnBase | undefined)?.isConnected === true) {
      await db.dropTable(table);
      await db.dropTable(scanned);
      await db.close();
    }
  }, timeoutMs);

  describe(`[${n}.1] tables`, () => {
    test('1.1')(`[${n}.1.1] creating a table that exists changes nothing`, async () => {
      await db.put(table, 'kept', { profile: { name: 'kept' } });
      await db.createTable(table, ['profile', 'stats']);
      testMatch.same(await db.find(table, 'kept'), {
        key: 'kept',
        cells: { profile: { name: 'kept' } },
      });
    });

    test('1.2')(`[${n}.1.2] drops a table, and a missing one quietly`, async () => {
      const other = `${table}x`;
      await db.createTable(other, ['profile']);
      await db.dropTable(other);
      await db.dropTable(other);
      await assert.rejects(db.find(other, 'a'), WidecolumnQueryError);
    });
  });

  describe(`[${n}.2] put and find`, () => {
    test('2.1')(`[${n}.2.1] writes cells and reads them back as text`, async () => {
      await db.put(table, 'user-1', {
        profile: { name: 'Ada', city: 'London' },
        stats: { visits: '3' },
      });
      testMatch.same(await db.find(table, 'user-1'), {
        key: 'user-1',
        cells: { profile: { name: 'Ada', city: 'London' }, stats: { visits: '3' } },
      });
    });

    test('2.2')(`[${n}.2.2] a missing row is undefined`, async () => {
      assert.equal(await db.find(table, 'missing'), undefined);
    });

    test('2.3')(`[${n}.2.3] keeps bytes as they are`, async () => {
      const bytes = Uint8Array.from([0, 1, 254, 255]);
      await db.put(table, 'bytes', { stats: { raw: bytes } });
      const row = await db.find(table, 'bytes', { as: 'bytes' });
      testMatch.same(row?.cells['stats']?.['raw'], bytes);
    });

    test('2.4')(`[${n}.2.4] a put adds to the row and overwrites only its own cells`, async () => {
      await db.put(table, 'user-2', { profile: { name: 'Bob', city: 'Paris' } });
      await db.put(table, 'user-2', { profile: { city: 'Rome' }, stats: { visits: '1' } });
      testMatch.same(await db.find(table, 'user-2'), {
        key: 'user-2',
        cells: { profile: { name: 'Bob', city: 'Rome' }, stats: { visits: '1' } },
      });
    });

    test('2.5')(`[${n}.2.5] reads only the families and columns asked for`, async () => {
      testMatch.same(await db.find(table, 'user-1', { columns: ['stats'] }), {
        key: 'user-1',
        cells: { stats: { visits: '3' } },
      });
      testMatch.same(
        await db.find(table, 'user-1', { columns: ['profile:name', 'stats:visits'] }),
        { key: 'user-1', cells: { profile: { name: 'Ada' }, stats: { visits: '3' } } },
      );
      assert.equal(await db.find(table, 'user-1', { columns: ['profile:missing'] }), undefined);
    });

    test('2.6')(`[${n}.2.6] keeps keys and values of any characters`, async () => {
      const key = 'ü/ş #?%:é 1';
      await db.put(table, key, { profile: { 'na/me #?': 'Çağ ✓' } });
      testMatch.same(await db.find(table, key), {
        key,
        cells: { profile: { 'na/me #?': 'Çağ ✓' } },
      });
    });
  });

  describe(`[${n}.3] delete`, () => {
    test('3.1')(`[${n}.3.1] deletes a column and a family`, async () => {
      await db.put(table, 'user-3', {
        profile: { name: 'Cem', city: 'Izmir' },
        stats: { visits: '7' },
      });
      await db.delete(table, 'user-3', ['profile:city']);
      testMatch.same(await db.find(table, 'user-3'), {
        key: 'user-3',
        cells: { profile: { name: 'Cem' }, stats: { visits: '7' } },
      });
      await db.delete(table, 'user-3', ['stats']);
      testMatch.same(await db.find(table, 'user-3'), {
        key: 'user-3',
        cells: { profile: { name: 'Cem' } },
      });
    });

    test('3.2')(`[${n}.3.2] deletes a row, and a missing one quietly`, async () => {
      await db.delete(table, 'user-3');
      assert.equal(await db.find(table, 'user-3'), undefined);
      await db.delete(table, 'user-3');
      await db.delete(table, 'user-3', ['profile:name']);
    });
  });

  describe(`[${n}.4] scan`, () => {
    const keys = ['a-1', 'a-2', 'a-3', 'b-1', 'b-2', 'c-1'];

    beforeAll(async () => {
      if (!db.hasScan) {
        return;
      }
      for (const key of [...keys].reverse()) {
        await db.put(scanned, key, {
          profile: { name: key },
          ...(key.endsWith('-1') ? { stats: { first: 'yes' } } : {}),
        });
      }
    }, timeoutMs);

    const keysOf = (rows: readonly { key: string }[]): string[] => rows.map((r) => r.key);

    /** A test that runs only on a database with key order. */
    const scanTest = (id: string, title: string, body: () => Promise<void>): void => {
      test(id)(title, async (ctx) => {
        if (!db.hasScan) {
          ctx.skip();
          return;
        }
        await body();
      });
    };

    scanTest('4.1', `[${n}.4.1] reads every row in key order`, async () => {
      testMatch.same(keysOf(await db.scan(scanned)), keys);
    });

    scanTest('4.2', `[${n}.4.2] reads the rows of a prefix`, async () => {
      const rows = await db.scan(scanned, { prefix: 'b-' });
      testMatch.same(rows, [
        { key: 'b-1', cells: { profile: { name: 'b-1' }, stats: { first: 'yes' } } },
        { key: 'b-2', cells: { profile: { name: 'b-2' } } },
      ]);
    });

    scanTest('4.3', `[${n}.4.3] reads a range, the end left out, up to the limit`, async () => {
      testMatch.same(keysOf(await db.scan(scanned, { start: 'a-2', end: 'b-2' })), [
        'a-2',
        'a-3',
        'b-1',
      ]);
      testMatch.same(keysOf(await db.scan(scanned, { start: 'a-2', limit: 2 })), ['a-2', 'a-3']);
      testMatch.same(keysOf(await db.scan(scanned, { end: 'a-3' })), ['a-1', 'a-2']);
    });

    scanTest('4.4', `[${n}.4.4] leaves out rows without the columns asked for`, async () => {
      const rows = await db.scan(scanned, { columns: ['stats:first'], limit: 2 });
      testMatch.same(rows, [
        { key: 'a-1', cells: { stats: { first: 'yes' } } },
        { key: 'b-1', cells: { stats: { first: 'yes' } } },
      ]);
    });

    scanTest('4.5', `[${n}.4.5] a prefix without rows gives none`, async () => {
      testMatch.same(await db.scan(scanned, { prefix: 'z' }), []);
    });

    test('4.6')(`[${n}.4.6] a database without key order refuses scan`, async (ctx) => {
      if (db.hasScan) {
        ctx.skip();
        return;
      }
      await assert.rejects(db.scan(scanned), DeveloperError);
    });
  });

  describe(`[${n}.5] errors`, () => {
    test('5.1')(`[${n}.5.1] an unknown table is WidecolumnQueryError`, async () => {
      const missing = `${table}missing`;
      await assert.rejects(db.find(missing, 'a'), WidecolumnQueryError);
      await assert.rejects(db.put(missing, 'a', { profile: { name: 'x' } }), WidecolumnQueryError);
    });

    test('5.2')(`[${n}.5.2] an unknown family is WidecolumnQueryError`, async () => {
      await assert.rejects(db.put(table, 'a', { missing: { name: 'x' } }), WidecolumnQueryError);
    });

    test('5.3')(`[${n}.5.3] the error names the connection and the operation`, async () => {
      const error = await db.find(`${table}missing`, 'a').then(
        () => undefined,
        (e: unknown) => e,
      );
      assert.ok(error instanceof WidecolumnQueryError);
      testMatch.like(error.params, {
        database: db.name,
        op: 'find',
      });
    });
  });

  describe(`[${n}.6] connection`, () => {
    test('6.1')(`[${n}.6.1] answers ping and gives the native client while open`, async () => {
      await db.ping();
      assert.equal(db.isConnected, true);
      assert.notEqual(db.native, undefined);
    });

    test('6.2')(
      `[${n}.6.2] a closed connection runs nothing and has no native client`,
      async () => {
        const other = target.attach(`suite-${suffix}-closed`);
        await other.connect();
        await other.close();
        assert.equal(other.isConnected, false);
        await assert.rejects(other.find(table, 'user-1'), WidecolumnUnavailableError);
        await assert.rejects(
          other.put(table, 'a', { profile: { name: 'x' } }),
          WidecolumnUnavailableError,
        );
        await assert.rejects(other.ping(), WidecolumnUnavailableError);
        assert.throws(() => other.native, DeveloperError);
      },
    );
  });
}
