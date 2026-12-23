import { afterAll, beforeAll, describe, test as vitestTest, type TestContext } from 'vitest';
import { strict as assert } from 'node:assert';
import { testMatch } from '@leyyo/core/testing';
import { DeveloperError } from '@leyyo/core';
import {
  MAX_FIND_MANY_KEYS,
  MAX_PUT_MANY_ROWS,
  MAX_TTL_SECONDS,
  widecolumnCounter,
  WidecolumnQueryError,
  WidecolumnUnavailableError,
  type WidecolumnBase,
} from '@leyyo/widecolumn';

/** What the suite runs on. */
export interface WidecolumnSuiteTarget {
  /** Creates an attached, unopened connection; the name is unique per call. */
  readonly attach: (name: string) => WidecolumnBase;
  /**
   * Tests the target cannot pass, by the key the suite gives them (`'4.2'`), with the
   * reason; for databases or emulators that differ. They are skipped.
   */
  readonly gaps?: Readonly<Record<string, string>>;
  /** How long a test or a hook may take; 30 seconds by default, for servers in containers. */
  readonly timeoutMs?: number;
}

/**
 * The behaviour every wide-column driver must have: `widecolumnSuite(2, { attach })`. The suite
 * opens the connection, works on tables of its own (families `profile` and `stats`), drops them
 * and closes the connection at the end. The scan tests run only where `hasScan` is `true`. The
 * tests of timestamps, versions and time to live check the feature where the connection says it
 * has it (`hasTimestamps`, `hasVersions`, `hasCellTtl`, `hasFamilyTtl`), and that it is refused
 * with its developer error where not; the test of a time to live per write waits for it (about
 * 3 seconds).
 */
export function widecolumnSuite(_file: number, target: WidecolumnSuiteTarget): void {
  const suffix = `${String(process.pid)}${String(Date.now())}`;
  // Letters and digits only: the one form every database takes for a table name.
  const table = `leyyosuite${suffix}`;
  const scanned = `leyyoscan${suffix}`;
  const versioned = `leyyoversions${suffix}`;
  const expiring = `leyyoexpiring${suffix}`;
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
      await db.dropTable(versioned);
      await db.dropTable(expiring);
      await db.close();
    }
  }, timeoutMs);

  describe(`tables`, () => {
    test('1.1')(`[widecolumn-t35] creating a table that exists changes nothing`, async () => {
      await db.put(table, 'kept', { profile: { name: 'kept' } });
      await db.createTable(table, ['profile', 'stats']);
      testMatch.same(await db.find(table, 'kept'), {
        key: 'kept',
        cells: { profile: { name: 'kept' } },
      });
    });

    test('1.2')(`[widecolumn-t36] drops a table, and a missing one quietly`, async () => {
      const other = `${table}x`;
      await db.createTable(other, ['profile']);
      await db.dropTable(other);
      await db.dropTable(other);
      await assert.rejects(db.find(other, 'a'), WidecolumnQueryError);
    });
  });

  describe(`put and find`, () => {
    test('2.1')(`[widecolumn-t37] writes cells and reads them back as text`, async () => {
      await db.put(table, 'user-1', {
        profile: { name: 'Ada', city: 'London' },
        stats: { visits: '3' },
      });
      testMatch.same(await db.find(table, 'user-1'), {
        key: 'user-1',
        cells: { profile: { name: 'Ada', city: 'London' }, stats: { visits: '3' } },
      });
    });

    test('2.2')(`[widecolumn-t38] a missing row is undefined`, async () => {
      assert.equal(await db.find(table, 'missing'), undefined);
    });

    test('2.3')(`[widecolumn-t39] keeps bytes as they are`, async () => {
      const bytes = Uint8Array.from([0, 1, 254, 255]);
      await db.put(table, 'bytes', { stats: { raw: bytes } });
      const row = await db.find(table, 'bytes', { as: 'bytes' });
      testMatch.same(row?.cells['stats']?.['raw'], bytes);
    });

    test('2.4')(
      `[widecolumn-t40] a put adds to the row and overwrites only its own cells`,
      async () => {
        await db.put(table, 'user-2', { profile: { name: 'Bob', city: 'Paris' } });
        await db.put(table, 'user-2', { profile: { city: 'Rome' }, stats: { visits: '1' } });
        testMatch.same(await db.find(table, 'user-2'), {
          key: 'user-2',
          cells: { profile: { name: 'Bob', city: 'Rome' }, stats: { visits: '1' } },
        });
      },
    );

    test('2.5')(`[widecolumn-t41] reads only the families and columns asked for`, async () => {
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

    test('2.6')(`[widecolumn-t42] keeps keys and values of any characters`, async () => {
      const key = 'ü/ş #?%:é 1';
      await db.put(table, key, { profile: { 'na/me #?': 'Çağ ✓' } });
      testMatch.same(await db.find(table, key), {
        key,
        cells: { profile: { 'na/me #?': 'Çağ ✓' } },
      });
    });

    test('2.7')(
      `[widecolumn-t159] findMany reads many keys in one call, leaving out missing rows`,
      async () => {
        const found = await db.findMany(table, ['user-1', 'missing', 'user-1', 'bytes']);
        testMatch.same([...found.keys()].sort(), ['bytes', 'user-1']);
        testMatch.same(found.get('user-1'), {
          key: 'user-1',
          cells: { profile: { name: 'Ada', city: 'London' }, stats: { visits: '3' } },
        });
        const narrowed = await db.findMany(table, ['user-1', 'bytes'], { columns: ['profile'] });
        testMatch.same([...narrowed.keys()], ['user-1']);
        const bytes = await db.findMany(table, ['bytes'], { as: 'bytes' });
        testMatch.same(
          bytes.get('bytes')?.cells['stats']?.['raw'],
          Uint8Array.from([0, 1, 254, 255]),
        );
        assert.equal((await db.findMany(table, [])).size, 0);
      },
    );

    test('2.8')(`[widecolumn-t160] findMany refuses an empty key and too many keys`, async () => {
      await assert.rejects(
        db.findMany(table, ['user-1', '']),
        testMatch.error({ code: 'leyyo.widecolumn.invalid-key' }),
      );
      const many = Array.from({ length: MAX_FIND_MANY_KEYS + 1 }, (_, i) => `k-${String(i)}`);
      await assert.rejects(
        db.findMany(table, many),
        testMatch.error({ code: 'leyyo.widecolumn.too-many-keys' }),
      );
    });
  });

  describe(`putMany`, () => {
    test('2.9')(`[widecolumn-t161] putMany writes many rows, each as put writes it`, async () => {
      await db.put(table, 'many-1', { profile: { name: 'Old', city: 'Rome' } });
      await db.putMany(table, [
        { key: 'many-1', cells: { profile: { name: 'Ann' } } },
        { key: 'many-2', cells: { profile: { name: 'Ben' }, stats: { visits: '1' } } },
        { key: 'many-3', cells: {} },
      ]);
      const found = await db.findMany(table, ['many-1', 'many-2', 'many-3']);
      testMatch.same(found.get('many-1')?.cells, { profile: { name: 'Ann', city: 'Rome' } });
      testMatch.same(found.get('many-2')?.cells, {
        profile: { name: 'Ben' },
        stats: { visits: '1' },
      });
      assert.equal(found.has('many-3'), false);
      await db.putMany(table, []);
    });

    test('2.10')(
      `[widecolumn-t162] putMany refuses a key given twice and too many rows`,
      async () => {
        await assert.rejects(
          db.putMany(table, [
            { key: 'twice', cells: { profile: { name: 'a' } } },
            { key: 'twice', cells: { profile: { city: 'b' } } },
          ]),
          testMatch.error({ code: 'leyyo.widecolumn.duplicate-key' }),
        );
        assert.equal(await db.find(table, 'twice'), undefined);
        const rows = Array.from({ length: MAX_PUT_MANY_ROWS + 1 }, (_, i) => ({
          key: `r-${String(i)}`,
          cells: { profile: { name: 'x' } },
        }));
        await assert.rejects(
          db.putMany(table, rows),
          testMatch.error({ code: 'leyyo.widecolumn.too-many-keys' }),
        );
      },
    );
  });

  describe(`delete`, () => {
    test('3.1')(`[widecolumn-t43] deletes a column and a family`, async () => {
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

    test('3.2')(`[widecolumn-t44] deletes a row, and a missing one quietly`, async () => {
      await db.delete(table, 'user-3');
      assert.equal(await db.find(table, 'user-3'), undefined);
      await db.delete(table, 'user-3');
      await db.delete(table, 'user-3', ['profile:name']);
    });
  });

  describe(`scan`, () => {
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

    scanTest('4.1', `[widecolumn-t45] reads every row in key order`, async () => {
      testMatch.same(keysOf(await db.scan(scanned)), keys);
    });

    scanTest('4.2', `[widecolumn-t46] reads the rows of a prefix`, async () => {
      const rows = await db.scan(scanned, { prefix: 'b-' });
      testMatch.same(rows, [
        { key: 'b-1', cells: { profile: { name: 'b-1' }, stats: { first: 'yes' } } },
        { key: 'b-2', cells: { profile: { name: 'b-2' } } },
      ]);
    });

    scanTest(
      '4.3',
      `[widecolumn-t47] reads a range, the end left out, up to the limit`,
      async () => {
        testMatch.same(keysOf(await db.scan(scanned, { start: 'a-2', end: 'b-2' })), [
          'a-2',
          'a-3',
          'b-1',
        ]);
        testMatch.same(keysOf(await db.scan(scanned, { start: 'a-2', limit: 2 })), ['a-2', 'a-3']);
        testMatch.same(keysOf(await db.scan(scanned, { end: 'a-3' })), ['a-1', 'a-2']);
      },
    );

    scanTest('4.4', `[widecolumn-t48] leaves out rows without the columns asked for`, async () => {
      const rows = await db.scan(scanned, { columns: ['stats:first'], limit: 2 });
      testMatch.same(rows, [
        { key: 'a-1', cells: { stats: { first: 'yes' } } },
        { key: 'b-1', cells: { stats: { first: 'yes' } } },
      ]);
    });

    scanTest('4.5', `[widecolumn-t49] a prefix without rows gives none`, async () => {
      testMatch.same(await db.scan(scanned, { prefix: 'z' }), []);
    });

    scanTest(
      '4.7',
      `[widecolumn-t163] reads page by page after the last key, also in a prefix`,
      async () => {
        const first = await db.scan(scanned, { limit: 2 });
        testMatch.same(keysOf(first), ['a-1', 'a-2']);
        testMatch.same(keysOf(await db.scan(scanned, { after: 'a-2', limit: 2 })), ['a-3', 'b-1']);
        testMatch.same(keysOf(await db.scan(scanned, { prefix: 'a-', after: 'a-1' })), [
          'a-2',
          'a-3',
        ]);
        testMatch.same(keysOf(await db.scan(scanned, { after: 'a-3', end: 'b-2' })), ['b-1']);
        testMatch.same(keysOf(await db.scan(scanned, { prefix: 'b-', after: 'b-2' })), []);
        await assert.rejects(
          db.scan(scanned, { start: 'a', after: 'a-1' }),
          testMatch.error({ code: 'leyyo.widecolumn.invalid-range' }),
        );
      },
    );

    scanTest('4.8', `[widecolumn-t164] stream reads every row of a range in pages`, async () => {
      const all: string[] = [];
      for await (const row of db.stream(scanned, { limit: 2 })) {
        all.push(row.key);
      }
      testMatch.same(all, keys);
      const inPrefix: string[] = [];
      for await (const row of db.stream(scanned, { prefix: 'a-', limit: 1, columns: ['stats'] })) {
        inPrefix.push(row.key);
      }
      testMatch.same(inPrefix, ['a-1']);
      const stopped: string[] = [];
      for await (const row of db.stream(scanned, { start: 'b-1', limit: 1 })) {
        stopped.push(row.key);
        if (stopped.length === 2) {
          break;
        }
      }
      testMatch.same(stopped, ['b-1', 'b-2']);
    });

    test('4.6')(`[widecolumn-t50] a database without key order refuses scan`, async (ctx) => {
      if (db.hasScan) {
        ctx.skip();
        return;
      }
      await assert.rejects(db.scan(scanned), DeveloperError);
    });
  });

  describe(`errors`, () => {
    test('5.1')(`[widecolumn-t51] an unknown table is WidecolumnQueryError`, async () => {
      const missing = `${table}missing`;
      await assert.rejects(db.find(missing, 'a'), WidecolumnQueryError);
      await assert.rejects(db.put(missing, 'a', { profile: { name: 'x' } }), WidecolumnQueryError);
    });

    test('5.2')(`[widecolumn-t52] an unknown family is WidecolumnQueryError`, async () => {
      await assert.rejects(db.put(table, 'a', { missing: { name: 'x' } }), WidecolumnQueryError);
    });

    test('5.3')(`[widecolumn-t53] the error names the connection and the operation`, async () => {
      const error = await db.find(`${table}missing`, 'a').then(
        () => undefined,
        (e: unknown) => e,
      );
      assert.ok(error instanceof WidecolumnQueryError);
      testMatch.like(error.params, {
        connection: db.name,
        driver: db.tech,
        op: 'find',
      });
    });
  });

  describe(`connection`, () => {
    test('6.1')(
      `[widecolumn-t54] answers ping and gives the native client while open`,
      async () => {
        await db.ping();
        assert.equal(db.isConnected, true);
        assert.notEqual(db.native, undefined);
      },
    );

    test('6.2')(
      `[widecolumn-t55] a closed connection runs nothing and has no native client`,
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

  describe(`conditional writes`, () => {
    // The lease of a migration run of Velo's catalog: one cell that names its holder.
    const lease = (holder: string | undefined): { column: string; value: string | undefined } => ({
      column: 'profile:holder',
      value: holder,
    });

    test('8.1')(
      `[widecolumn-t56] putIf on a missing cell writes once; a second taker is refused`,
      async () => {
        assert.equal(
          await db.putIf(table, 'lease-1', lease(undefined), {
            profile: { holder: 'pod-a' },
            stats: { until: '100' },
          }),
          true,
        );
        assert.equal(
          await db.putIf(table, 'lease-1', lease(undefined), { profile: { holder: 'pod-b' } }),
          false,
        );
        testMatch.same(await db.find(table, 'lease-1'), {
          key: 'lease-1',
          cells: { profile: { holder: 'pod-a' }, stats: { until: '100' } },
        });
      },
    );

    test('8.2')(
      `[widecolumn-t57] putIf on the value read writes; a stale value is refused`,
      async () => {
        await db.put(table, 'lease-2', { profile: { holder: 'pod-a' }, stats: { until: '100' } });
        assert.equal(
          await db.putIf(table, 'lease-2', lease('pod-a'), { profile: { holder: 'pod-b' } }),
          true,
        );
        assert.equal(
          await db.putIf(table, 'lease-2', lease('pod-a'), { profile: { holder: 'pod-c' } }),
          false,
        );
        testMatch.same(await db.find(table, 'lease-2'), {
          key: 'lease-2',
          cells: { profile: { holder: 'pod-b' }, stats: { until: '100' } },
        });
      },
    );

    test('8.3')(
      `[widecolumn-t58] deleteIf deletes only while the cell holds the value`,
      async () => {
        await db.put(table, 'lease-3', { profile: { holder: 'pod-a' } });
        assert.equal(await db.deleteIf(table, 'lease-3', lease('pod-b')), false);
        assert.notEqual(await db.find(table, 'lease-3'), undefined);
        assert.equal(await db.deleteIf(table, 'lease-3', lease('pod-a')), true);
        assert.equal(await db.find(table, 'lease-3'), undefined);
      },
    );

    test('8.4')(`[widecolumn-t59] of many takers at once, one wins`, async () => {
      const won = await Promise.all(
        ['pod-a', 'pod-b', 'pod-c', 'pod-d'].map((holder) =>
          db.putIf(table, 'lease-4', lease(undefined), { profile: { holder } }),
        ),
      );
      assert.equal(won.filter((w) => w).length, 1);
    });

    test('8.5')(
      `[widecolumn-t60] a check of a family, deleteIf on a missing cell, or putIf on a missing cell it does not write is a developer error`,
      async () => {
        const codeOf = async (work: Promise<unknown>): Promise<unknown> => {
          try {
            await work;
            return undefined;
          } catch (e) {
            return e instanceof DeveloperError ? e.code : e;
          }
        };
        assert.equal(
          await codeOf(
            db.putIf(table, 'x', { column: 'profile', value: undefined }, { profile: { a: '1' } }),
          ),
          'leyyo.widecolumn.invalid-check',
        );
        assert.equal(
          await codeOf(db.deleteIf(table, 'x', lease(undefined))),
          'leyyo.widecolumn.invalid-check',
        );
        assert.equal(
          await codeOf(db.putIf(table, 'x', lease(undefined), { stats: { until: '1' } })),
          'leyyo.widecolumn.invalid-check',
        );
      },
    );
  });

  describe(`counters`, () => {
    test('9.1')(
      `[widecolumn-t165] increment counts from 0 and gives the new value, in 64-bit big-endian bytes`,
      async () => {
        assert.equal(await db.increment(table, 'counter-1', 'stats:visits'), 1n);
        assert.equal(await db.increment(table, 'counter-1', 'stats:visits', 41), 42n);
        assert.equal(await db.increment(table, 'counter-1', 'stats:visits', -2), 40n);
        const row = await db.find(table, 'counter-1', { as: 'bytes' });
        const bytes = row?.cells['stats']?.['visits'];
        assert.ok(bytes instanceof Uint8Array);
        assert.equal(bytes.byteLength, 8);
        assert.equal(widecolumnCounter.decode(bytes), 40n);
      },
    );

    test('9.2')(`[widecolumn-t166] increments at once all count`, async () => {
      await Promise.all(
        Array.from({ length: 8 }, () => db.increment(table, 'counter-2', 'stats:visits')),
      );
      assert.equal(await db.increment(table, 'counter-2', 'stats:visits', 0), 8n);
    });

    test('9.3')(
      `[widecolumn-t167] a cell that holds no counter is WidecolumnQueryError`,
      async () => {
        await db.put(table, 'counter-3', { stats: { visits: 'many' } });
        await assert.rejects(
          db.increment(table, 'counter-3', 'stats:visits'),
          WidecolumnQueryError,
        );
      },
    );

    test('9.4')(
      `[widecolumn-t168] a family without a qualifier, or a step that is no safe integer, is a developer error`,
      async () => {
        const codeOf = async (work: Promise<unknown>): Promise<unknown> => {
          try {
            await work;
            return undefined;
          } catch (e) {
            return e instanceof DeveloperError ? e.code : e;
          }
        };
        assert.equal(
          await codeOf(db.increment(table, 'x', 'stats')),
          'leyyo.widecolumn.invalid-check',
        );
        assert.equal(
          await codeOf(db.increment(table, 'x', 'stats:visits', 1.5)),
          'leyyo.widecolumn.invalid-increment',
        );
      },
    );
  });

  describe(`timestamps, versions and time to live`, () => {
    const codeOf = async (work: Promise<unknown>): Promise<unknown> => {
      try {
        await work;
        return undefined;
      } catch (e) {
        return e instanceof DeveloperError ? e.code : e;
      }
    };
    // Whole seconds in the past, so no database rounds it.
    const at = Math.floor(Date.now() / 1000) * 1000 - 600_000;

    test('10.1')(
      `[widecolumn-t172] a write takes a timestamp and findVersions gives it back; a database without timestamps refuses both`,
      async () => {
        if (!db.hasTimestamps) {
          assert.equal(
            await codeOf(db.put(table, 'ts-1', { profile: { name: 'Ada' } }, { timestampMs: at })),
            'leyyo.widecolumn.no-timestamps',
          );
          assert.equal(
            await codeOf(db.findVersions(table, 'ts-1')),
            'leyyo.widecolumn.no-timestamps',
          );
          assert.equal(await db.find(table, 'ts-1'), undefined);
          return;
        }
        await db.put(
          table,
          'ts-1',
          { profile: { name: 'Ada' }, stats: { visits: '3' } },
          { timestampMs: at },
        );
        testMatch.same(await db.findVersions(table, 'ts-1'), {
          key: 'ts-1',
          cells: {
            profile: { name: [{ value: 'Ada', timestampMs: at }] },
            stats: { visits: [{ value: '3', timestampMs: at }] },
          },
        });
        testMatch.same(
          await db.findVersions(table, 'ts-1', { columns: ['stats:visits'], as: 'bytes' }),
          {
            key: 'ts-1',
            cells: { stats: { visits: [{ value: Uint8Array.from([51]), timestampMs: at }] } },
          },
        );
        assert.equal(await db.findVersions(table, 'ts-missing'), undefined);
        // Without a timestamp, the time of the write (the clocks of a container may differ a bit).
        await db.putMany(table, [{ key: 'ts-2', cells: { profile: { name: 'Bob' } } }]);
        const row = await db.findVersions(table, 'ts-2');
        const written = row?.cells['profile']?.['name']?.[0]?.timestampMs ?? 0;
        assert.ok(Math.abs(written - Date.now()) < 300_000, String(written));
      },
    );

    test('10.2')(
      `[widecolumn-t173] the newest timestamp is the value: a write with an older one never replaces it`,
      async (ctx) => {
        if (!db.hasTimestamps) {
          ctx.skip();
          return;
        }
        await db.put(table, 'ts-3', { profile: { name: 'now' } }, { timestampMs: at });
        await db.put(table, 'ts-3', { profile: { name: 'late' } }, { timestampMs: at - 1000 });
        testMatch.same((await db.find(table, 'ts-3'))?.cells, { profile: { name: 'now' } });
        await db.putMany(table, [{ key: 'ts-3', cells: { profile: { name: 'next' } } }], {
          timestampMs: at + 1000,
        });
        testMatch.same(await db.findVersions(table, 'ts-3'), {
          key: 'ts-3',
          cells: { profile: { name: [{ value: 'next', timestampMs: at + 1000 }] } },
        });
      },
    );

    test('10.3')(
      `[widecolumn-t174] a family keeps its newest versions, the newest first; a database of one version refuses more`,
      async () => {
        if (!db.hasVersions) {
          assert.equal(
            await codeOf(db.createTable(versioned, [{ name: 'log', maxVersions: 3 }])),
            'leyyo.widecolumn.no-versions',
          );
          return;
        }
        await db.createTable(versioned, [{ name: 'log', maxVersions: 3 }, 'profile']);
        for (const n of [1, 2, 3, 4]) {
          await db.put(
            versioned,
            'k',
            { log: { line: `v${String(n)}` }, profile: { name: `n${String(n)}` } },
            { timestampMs: at + n * 1000 },
          );
        }
        testMatch.same((await db.find(versioned, 'k'))?.cells, {
          log: { line: 'v4' },
          profile: { name: 'n4' },
        });
        testMatch.same((await db.findVersions(versioned, 'k'))?.cells, {
          log: {
            line: [
              { value: 'v4', timestampMs: at + 4000 },
              { value: 'v3', timestampMs: at + 3000 },
              { value: 'v2', timestampMs: at + 2000 },
            ],
          },
          profile: { name: [{ value: 'n4', timestampMs: at + 4000 }] },
        });
        const two = await db.findVersions(versioned, 'k', { columns: ['log'], maxVersions: 2 });
        testMatch.same(
          two?.cells['log']?.['line']?.map((v) => v.value),
          ['v4', 'v3'],
        );
        // A write with the timestamp of a version replaces that version.
        await db.put(versioned, 'k', { log: { line: 'v3b' } }, { timestampMs: at + 3000 });
        const replaced = await db.findVersions(versioned, 'k', { columns: ['log:line'] });
        testMatch.same(
          replaced?.cells['log']?.['line']?.map((v) => v.value),
          ['v4', 'v3b', 'v2'],
        );
        // A delete removes every version.
        await db.delete(versioned, 'k', ['log:line']);
        assert.equal(await db.findVersions(versioned, 'k', { columns: ['log'] }), undefined);
        testMatch.same((await db.find(versioned, 'k'))?.cells, { profile: { name: 'n4' } });
      },
    );

    test('10.4')(
      `[widecolumn-t175] a write with a time to live is gone when it is over; a database without one per write refuses it`,
      async () => {
        if (!db.hasCellTtl) {
          assert.equal(
            await codeOf(db.put(table, 'ttl-1', { profile: { name: 'x' } }, { ttlSeconds: 60 })),
            'leyyo.widecolumn.no-cell-ttl',
          );
          assert.equal(await db.find(table, 'ttl-1'), undefined);
          return;
        }
        await db.put(table, 'ttl-1', { stats: { visits: '1' } });
        await db.put(table, 'ttl-1', { profile: { name: 'short' } }, { ttlSeconds: 2 });
        await db.put(table, 'ttl-2', { profile: { name: 'long' } }, { ttlSeconds: 3600 });
        testMatch.same((await db.find(table, 'ttl-1'))?.cells, {
          profile: { name: 'short' },
          stats: { visits: '1' },
        });
        await new Promise((resolve) => setTimeout(resolve, 3200));
        testMatch.same((await db.find(table, 'ttl-1'))?.cells, { stats: { visits: '1' } });
        assert.equal(await db.find(table, 'ttl-1', { columns: ['profile'] }), undefined);
        testMatch.same((await db.find(table, 'ttl-2'))?.cells, { profile: { name: 'long' } });
      },
    );

    test('10.5')(
      `[widecolumn-t176] a family with a time to live never gives a cell older than it; a database without one per family refuses it`,
      async () => {
        if (!db.hasFamilyTtl) {
          assert.equal(
            await codeOf(db.createTable(expiring, [{ name: 'session', ttlSeconds: 3600 }])),
            'leyyo.widecolumn.no-family-ttl',
          );
          return;
        }
        await db.createTable(expiring, [{ name: 'session', ttlSeconds: 3600 }, 'profile']);
        const now = Date.now();
        // Two hours old in a family of one hour: past its time from the start.
        await db.put(
          expiring,
          'old',
          { session: { token: 'gone' }, profile: { name: 'kept' } },
          { timestampMs: now - 7_200_000 },
        );
        await db.put(
          expiring,
          'new',
          { session: { token: 'here' } },
          { timestampMs: now - 60_000 },
        );
        testMatch.same((await db.find(expiring, 'old'))?.cells, { profile: { name: 'kept' } });
        testMatch.same((await db.find(expiring, 'new'))?.cells, { session: { token: 'here' } });
        assert.equal(await db.findVersions(expiring, 'old', { columns: ['session'] }), undefined);
        testMatch.same(
          [...(await db.findMany(expiring, ['old', 'new'], { columns: ['session'] })).keys()],
          ['new'],
        );
        if (db.hasScan) {
          testMatch.same(
            (await db.scan(expiring, { columns: ['session'] })).map((r) => r.key),
            ['new'],
          );
        }
        // A cell past its time counts as missing for a check.
        assert.equal(
          await db.putIf(
            expiring,
            'old',
            { column: 'session:token', value: undefined },
            { session: { token: 'again' } },
          ),
          true,
        );
        testMatch.same((await db.find(expiring, 'old', { columns: ['session'] }))?.cells, {
          session: { token: 'again' },
        });
      },
    );

    test('10.6')(
      `[widecolumn-t177] a time to live of 0, a fraction, a timestamp below 1 or no versions is a developer error on every database`,
      async () => {
        const cells = { profile: { name: 'x' } };
        for (const ttlSeconds of [0, -1, 1.5, MAX_TTL_SECONDS + 1]) {
          assert.equal(
            await codeOf(db.put(table, 'bad', cells, { ttlSeconds })),
            'leyyo.widecolumn.invalid-ttl',
          );
          assert.equal(
            await codeOf(db.createTable(expiring, [{ name: 'session', ttlSeconds }])),
            'leyyo.widecolumn.invalid-ttl',
          );
        }
        for (const timestampMs of [0, -1, 1.5, Number.NaN]) {
          assert.equal(
            await codeOf(db.putMany(table, [{ key: 'bad', cells }], { timestampMs })),
            'leyyo.widecolumn.invalid-timestamp',
          );
        }
        for (const maxVersions of [0, 1.5]) {
          assert.equal(
            await codeOf(db.createTable(versioned, [{ name: 'log', maxVersions }])),
            'leyyo.widecolumn.invalid-versions',
          );
        }
        assert.equal(await db.find(table, 'bad'), undefined);
      },
    );
  });
}
