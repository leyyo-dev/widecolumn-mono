import { afterEach, describe, test, vi } from 'vitest';
import { strict as assert } from 'node:assert';
import {
  DeveloperError,
  GatewayTimeoutError,
  Injectable,
  TooManyRequestsError,
  Logger,
} from '@leyyo/core';
import { testMatch, testTool } from '@leyyo/core/testing';
import {
  InjectWidecolumn,
  WIDECOLUMN_LIMIT_DEFAULTS,
  WidecolumnDatabaseError,
  WidecolumnHost,
  WidecolumnQueryError,
  WidecolumnQuotaError,
  WidecolumnUnavailableError,
  widecolumns,
  type WidecolumnBase,
} from '@leyyo/widecolumn';
import { FakeDatabase, fakeLibraryError, OtherDatabase } from './fake.ts';

/** An open fake connection. */
async function opened(name?: string): Promise<FakeDatabase> {
  const db = FakeDatabase.create(name).configure({}).attach();
  await db.connect();
  return db;
}

const bytes = (text: string): Uint8Array => new TextEncoder().encode(text);

afterEach(() => {
  widecolumns.$testReset();
});

describe('pool', () => {
  test('[widecolumn-t61] gets a connection typed by its class, and checks the class', () => {
    const main = FakeDatabase.create('main').configure({}).attach();
    assert.equal(widecolumns.get(FakeDatabase, 'main'), main);
    assert.equal(
      testTool.codeOf(() => widecolumns.get(OtherDatabase, 'main')),
      'leyyo.widecolumn.wrong-class',
    );
  });
});

describe('setup', () => {
  test('[widecolumn-t62] each method is called once', () => {
    assert.equal(
      testTool.codeOf(() => FakeDatabase.create('a').configure({}).configure({})),
      'leyyo.core.setup.repeated-option',
    );
    assert.equal(
      testTool.codeOf(() => FakeDatabase.create('b').native({}).native({})),
      'leyyo.core.setup.repeated-option',
    );
  });

  test('[widecolumn-t63] .configure(...) is required; the options are read when the connection opens', async () => {
    assert.equal(
      testTool.codeOf(() => FakeDatabase.create('a').native({}).attach()),
      'leyyo.widecolumn.missing-options',
    );
    const db = FakeDatabase.create('c').configure({ timeoutMs: 5 }).attach();
    await db.connect();
    testMatch.same(db.options, { timeoutMs: 5 });
  });
});

describe('host', () => {
  test('[widecolumn-t64] an eager connection that cannot open stops the bootstrap with a mapped error', async () => {
    const db = FakeDatabase.create('broken').configure({ eager: true }).attach();
    db.failOpen = fakeLibraryError('other', 'refused');
    const error = await testTool.rejectionOf(new WidecolumnHost().connect());
    assert.ok(error instanceof WidecolumnDatabaseError);
    testMatch.like(error.params, {
      connection: 'broken',
      op: 'connect',
    });
  });
});

describe('tables', () => {
  test('[widecolumn-t65] passes the table and its families to the driver, once each', async () => {
    const db = await opened();
    await db.createTable('users', ['profile', 'stats', 'profile']);
    await db.dropTable('users');
    testMatch.same(db.native.calls, [
      {
        op: 'makeTable',
        table: 'users',
        families: [
          { name: 'profile', maxVersions: 1 },
          { name: 'stats', maxVersions: 1 },
        ],
      },
      { op: 'removeTable', table: 'users' },
    ]);
  });

  test('[widecolumn-t66] checks the table name and the families', async () => {
    const db = await opened();
    assert.equal(
      await testTool.rejectionCodeOf(db.createTable('', ['f'])),
      'leyyo.widecolumn.invalid-table',
    );
    assert.equal(
      await testTool.rejectionCodeOf(db.createTable('t', [])),
      'leyyo.widecolumn.invalid-family',
    );
    assert.equal(
      await testTool.rejectionCodeOf(db.createTable('t', ['a:b'])),
      'leyyo.widecolumn.invalid-family',
    );
    assert.equal(
      await testTool.rejectionCodeOf(db.dropTable('')),
      'leyyo.widecolumn.invalid-table',
    );
    testMatch.same(db.native.calls, []);
  });
});

describe('timestamps, versions and time to live', () => {
  test('[widecolumn-t178] a driver without a feature refuses it by name and is never called', async () => {
    const db = await opened();
    assert.equal(db.hasTimestamps || db.hasVersions || db.hasCellTtl || db.hasFamilyTtl, false);
    const cells = { f: { q: 'v' } };
    const cases: [string, Promise<unknown>][] = [
      ['no-timestamps', db.put('t', 'k', cells, { timestampMs: 1000 })],
      ['no-timestamps', db.putMany('t', [{ key: 'k', cells }], { timestampMs: 1000 })],
      ['no-timestamps', db.findVersions('t', 'k')],
      ['no-cell-ttl', db.put('t', 'k', cells, { ttlSeconds: 60 })],
      ['no-versions', db.createTable('t', [{ name: 'f', maxVersions: 2 }])],
      ['no-family-ttl', db.createTable('t', [{ name: 'f', ttlSeconds: 60 }])],
    ];
    for (const [code, work] of cases) {
      const error = await testTool.rejectionOf(work);
      assert.ok(error instanceof DeveloperError, code);
      assert.equal(error.code, `leyyo.widecolumn.${code}`);
      testMatch.like(error.params, { connection: 'main', driver: 'fake' });
      assert.match(String(error.params['fix']), /\S/);
    }
    // One version and no time to live is what every driver has.
    await db.createTable('t', [{ name: 'f', maxVersions: 1 }]);
    testMatch.same(db.native.calls, [
      { op: 'makeTable', table: 't', families: [{ name: 'f', maxVersions: 1 }] },
    ]);
  });

  test('[widecolumn-t179] passes the families, the write options and maxVersions checked; gives versions the newest first, cut and filtered', async () => {
    const db = FakeDatabase.create('all').configure({}).native({ hasAll: true }).attach();
    await db.connect();
    await db.createTable('t', [
      'plain',
      { name: 'log', maxVersions: 3, ttlSeconds: 60 },
      { name: 'log', maxVersions: 3, ttlSeconds: 60 },
    ]);
    await db.put('t', 'k', { log: { q: 'v' } }, { timestampMs: 5, ttlSeconds: 9 });
    await db.put('t', 'k', { log: { q: 'v' } });
    testMatch.like(db.native.calls, [
      {
        op: 'makeTable',
        families: [
          { name: 'plain', maxVersions: 1 },
          { name: 'log', maxVersions: 3, ttlSeconds: 60 },
        ],
      },
      { op: 'writeRow', write: { timestampMs: 5, ttlSeconds: 9 } },
      { op: 'writeRow' },
    ]);
    assert.equal('write' in (db.native.calls.at(-1) ?? {}), false);
    assert.equal(
      await testTool.rejectionCodeOf(
        db.createTable('t', [{ name: 'log', maxVersions: 2 }, { name: 'log' }]),
      ),
      'leyyo.widecolumn.invalid-family',
    );
    assert.equal(
      await testTool.rejectionCodeOf(db.findVersions('t', 'k', { maxVersions: 0 })),
      'leyyo.widecolumn.invalid-versions',
    );
    const version = (text: string, timestampMs: number) => ({ value: bytes(text), timestampMs });
    db.native.next = {
      key: 'k',
      cells: {
        log: { q: [version('a', 1), version('c', 3), version('b', 2)], empty: [] },
        other: { q: [version('x', 1)] },
      },
    };
    testMatch.same(await db.findVersions('t', 'k', { columns: ['log'], maxVersions: 2 }), {
      key: 'k',
      cells: {
        log: {
          q: [
            { value: 'c', timestampMs: 3 },
            { value: 'b', timestampMs: 2 },
          ],
        },
      },
    });
    testMatch.like(db.native.calls.at(-1), {
      op: 'readVersions',
      columns: [{ family: 'log' }],
      maxVersions: 2,
    });
    assert.equal(await db.findVersions('t', 'missing'), undefined);
  });
});

describe('rows', () => {
  test('[widecolumn-t67] find decodes the values as text, or keeps the bytes', async () => {
    const db = await opened();
    const row = { key: 'k', cells: { f: { q: bytes('Çağ') } } };
    db.native.next = row;
    testMatch.same(await db.find('t', 'k'), { key: 'k', cells: { f: { q: 'Çağ' } } });
    db.native.next = row;
    testMatch.same(await db.find('t', 'k', { as: 'bytes' }), row);
    assert.equal(await db.find('t', 'other'), undefined);
  });

  test('[widecolumn-t68] find passes the columns and filters the cells again', async () => {
    const db = await opened();
    db.native.next = {
      key: 'k',
      cells: { f: { a: bytes('1'), b: bytes('2') }, g: { c: bytes('3') } },
    };
    testMatch.same(await db.find('t', 'k', { columns: ['f:b', 'h'] }), {
      key: 'k',
      cells: { f: { b: '2' } },
    });
    db.native.next = { key: 'k', cells: { g: { c: bytes('3') } } };
    assert.equal(await db.find('t', 'k', { columns: ['f'] }), undefined);
    testMatch.same(db.native.calls[0], {
      op: 'readRow',
      table: 't',
      key: 'k',
      columns: [{ family: 'f', qualifier: 'b' }, { family: 'h' }],
    });
  });

  test('[widecolumn-t69] put encodes text, keeps bytes and skips empty families', async () => {
    const db = await opened();
    const raw = Uint8Array.from([1, 2]);
    await db.put('t', 'k', { f: { a: 'ş', b: raw }, g: {} });
    await db.put('t', 'k', {});
    testMatch.same(db.native.calls, [
      {
        op: 'writeRow',
        table: 't',
        key: 'k',
        cells: new Map([
          [
            'f',
            new Map([
              ['a', bytes('ş')],
              ['b', raw],
            ]),
          ],
        ]),
      },
    ]);
  });

  test('[widecolumn-t70] delete passes the row, or its columns', async () => {
    const db = await opened();
    await db.delete('t', 'k');
    await db.delete('t', 'k', ['f', 'g:q']);
    await db.delete('t', 'k', []);
    testMatch.same(db.native.calls, [
      { op: 'removeRow', table: 't', key: 'k', columns: [] },
      {
        op: 'removeRow',
        table: 't',
        key: 'k',
        columns: [{ family: 'f' }, { family: 'g', qualifier: 'q' }],
      },
    ]);
  });

  test('[widecolumn-t71] checks keys, families, qualifiers and columns', async () => {
    const db = await opened();
    assert.equal(await testTool.rejectionCodeOf(db.find('t', '')), 'leyyo.widecolumn.invalid-key');
    assert.equal(
      await testTool.rejectionCodeOf(db.find('', 'k')),
      'leyyo.widecolumn.invalid-table',
    );
    assert.equal(
      await testTool.rejectionCodeOf(db.find('t', 'k', { columns: [':q'] })),
      'leyyo.widecolumn.invalid-column',
    );
    assert.equal(
      await testTool.rejectionCodeOf(db.delete('t', 'k', ['f:'])),
      'leyyo.widecolumn.invalid-column',
    );
    assert.equal(
      await testTool.rejectionCodeOf(db.put('t', 'k', { '': { q: 'v' } })),
      'leyyo.widecolumn.invalid-family',
    );
    assert.equal(
      await testTool.rejectionCodeOf(db.put('t', 'k', { f: { '': 'v' } })),
      'leyyo.widecolumn.invalid-qualifier',
    );
    testMatch.same(db.native.calls, []);
  });

  test('[widecolumn-t72] runs nothing before connect', async () => {
    const db = FakeDatabase.create().configure({}).attach();
    await assert.rejects(db.find('t', 'k'), WidecolumnUnavailableError);
    await assert.rejects(db.put('t', 'k', { f: { q: 'v' } }), WidecolumnUnavailableError);
    await assert.rejects(db.delete('t', 'k'), WidecolumnUnavailableError);
    await assert.rejects(db.scan('t'), WidecolumnUnavailableError);
    await assert.rejects(db.createTable('t', ['f']), WidecolumnUnavailableError);
    await assert.rejects(db.dropTable('t'), WidecolumnUnavailableError);
    assert.equal(
      testTool.codeOf(() => db.native),
      'leyyo.widecolumn.not-open',
    );
  });
});

describe('scan', () => {
  test('[widecolumn-t73] passes the range with the default limit', async () => {
    const db = await opened();
    await db.scan('t');
    await db.scan('t', { prefix: 'a', limit: 5, columns: ['f'] });
    await db.scan('t', { start: 'a', end: 'b' });
    await db.scan('t', { prefix: '' });
    testMatch.same(
      db.native.calls.map((c) => (c.op === 'scanRows' ? c.range : undefined)),
      [
        { limit: 100, columns: [] },
        { prefix: 'a', limit: 5, columns: [{ family: 'f' }] },
        { start: 'a', end: 'b', limit: 100, columns: [] },
        { limit: 100, columns: [] },
      ],
    );
  });

  test('[widecolumn-t74] filters and decodes the rows, and keeps to the limit', async () => {
    const db = await opened();
    db.native.next = [
      { key: 'a', cells: { f: { q: bytes('1') } } },
      { key: 'b', cells: { g: { q: bytes('2') } } },
      { key: 'c', cells: { f: { q: bytes('3') } } },
      { key: 'd', cells: { f: { q: bytes('4') } } },
    ];
    testMatch.same(await db.scan('t', { columns: ['f'], limit: 2 }), [
      { key: 'a', cells: { f: { q: '1' } } },
      { key: 'c', cells: { f: { q: '3' } } },
    ]);
  });

  test('[widecolumn-t75] checks the range and the limit', async () => {
    const db = await opened();
    assert.equal(
      await testTool.rejectionCodeOf(db.scan('t', { prefix: 'a', start: 'a' })),
      'leyyo.widecolumn.invalid-range',
    );
    assert.equal(
      await testTool.rejectionCodeOf(db.scan('t', { start: 'b', end: 'a' })),
      'leyyo.widecolumn.invalid-range',
    );
    assert.equal(
      await testTool.rejectionCodeOf(db.scan('t', { limit: 0 })),
      'leyyo.widecolumn.invalid-limit',
    );
    assert.equal(
      await testTool.rejectionCodeOf(db.scan('t', { limit: 1.5 })),
      'leyyo.widecolumn.invalid-limit',
    );
    testMatch.same(db.native.calls, []);
  });

  test('[widecolumn-t76] a database without key order refuses scan', async () => {
    const db = FakeDatabase.create().configure({}).native({ hasScan: false }).attach();
    await db.connect();
    assert.equal(await testTool.rejectionCodeOf(db.scan('t')), 'leyyo.widecolumn.no-scan');
  });
});

describe('errors', () => {
  test('[widecolumn-t77] maps the errors of the library, the original as the cause', async () => {
    const db = await opened();
    const original = fakeLibraryError('quota', 'too many requests');
    db.native.next = original;
    const error = await testTool.rejectionOf(db.put('t', 'k', { f: { q: 'v' } }));
    assert.ok(error instanceof WidecolumnQuotaError);
    testMatch.like(error.params, {
      connection: 'main',
      op: 'put',
    });
    assert.ok(error.$causes.includes(original));
  });

  test('[widecolumn-t78] names the operation of every method', async () => {
    const db = await opened();
    const calls: [string, () => Promise<unknown>][] = [
      ['find', () => db.find('t', 'k')],
      ['delete', () => db.delete('t', 'k')],
      ['scan', () => db.scan('t')],
      ['createTable', () => db.createTable('t', ['f'])],
      ['dropTable', () => db.dropTable('t')],
      ['ping', () => db.ping()],
    ];
    for (const [op, call] of calls) {
      db.native.next = fakeLibraryError('query');
      const error = await testTool.rejectionOf(call());
      assert.ok(error instanceof WidecolumnQueryError, op);
      assert.equal(error.params['op'], op);
    }
  });

  test('[widecolumn-t79] an unknown error is WidecolumnDatabaseError; an error of the platform stays', () => {
    const db = FakeDatabase.create().configure({}).attach();
    assert.ok(db.mapError(fakeLibraryError('other')) instanceof WidecolumnDatabaseError);
    assert.equal(db.mapError(fakeLibraryError('other')).params['op'], 'native');
    const own = new WidecolumnUnavailableError({ connection: 'x', op: 'y' });
    assert.equal(db.mapError(own), own);
    const developer = new DeveloperError('x.y', 'z');
    assert.equal(db.mapError(developer), developer);
  });

  test('[widecolumn-t80] throttling of the database is a 429, never a 504 or a 503 (2026-11-15)', () => {
    const error = new WidecolumnQuotaError({ connection: 'x', op: 'y' });
    assert.ok(error instanceof TooManyRequestsError);
    assert.equal(error.params['$status'], 429);
    assert.ok(!(error instanceof GatewayTimeoutError));
  });
});

describe('injection', () => {
  test('[widecolumn-t81] injects a connection by its name and by its class', () => {
    @Injectable()
    class ProfileService {
      @InjectWidecolumn()
      accessor main!: WidecolumnBase;
      @InjectWidecolumn('profiles')
      accessor profiles!: WidecolumnBase;
      @InjectWidecolumn(FakeDatabase, 'profiles')
      accessor typed!: FakeDatabase;
      @InjectWidecolumn(OtherDatabase, 'profiles')
      accessor wrong!: OtherDatabase;
    }
    const service = new ProfileService();
    const main = FakeDatabase.create().configure({}).attach();
    const profiles = FakeDatabase.create('profiles').configure({}).attach();
    assert.equal(service.main, main);
    assert.equal(service.profiles, profiles);
    assert.equal(service.typed, profiles);
    assert.equal(
      testTool.codeOf(() => service.wrong),
      'leyyo.widecolumn.wrong-class',
    );
  });
});

describe('connect in flight', () => {
  /** A connection whose `open` waits until `release` is called. */
  const gated = (): { db: FakeDatabase; release: () => void } => {
    const db = FakeDatabase.create().configure({}).attach();
    let release = (): void => undefined;
    db.openGate = new Promise<void>((resolve) => {
      release = resolve;
    });
    return { db, release };
  };

  test('[widecolumn-t82] a second connect while one runs waits for it and opens no second client', async () => {
    const { db, release } = gated();
    const first = db.connect();
    const second = db.connect();
    release();
    await Promise.all([first, second]);
    assert.equal(db.clients.length, 1);
    assert.equal(db.native, db.clients[0]);
  });

  test('[widecolumn-t83] a close during a connect closes the client that connect opened', async () => {
    const { db, release } = gated();
    const connecting = db.connect();
    const closing = db.close();
    release();
    await connecting;
    await closing;
    assert.equal(db.clients.length, 1);
    assert.equal(db.clients[0]?.isClosed, true);
    assert.equal(db.isConnected, false);
  });
});

describe('an aborted open', () => {
  test('[widecolumn-t206] an open its caller aborts fails at once, so the next connect opens again; the late client is closed', async () => {
    const db = FakeDatabase.create('aborted').configure({}).attach();
    let release = (): void => undefined;
    db.openGate = new Promise((resolve) => {
      release = resolve;
    });
    const controller = new AbortController();
    const connecting = db.connect(controller.signal);
    // The open is on its way.
    await new Promise((resolve) => setTimeout(resolve, 1));
    controller.abort();
    await assert.rejects(connecting, WidecolumnUnavailableError);
    db.openGate = undefined;
    // Aborted before it begins: nothing is opened.
    await assert.rejects(db.connect(controller.signal), WidecolumnUnavailableError);
    assert.equal(db.clients.length, 0);
    await db.connect(new AbortController().signal);
    const live = db.native;
    release();
    await new Promise((resolve) => setTimeout(resolve, 5));
    assert.equal(db.native, live);
    testMatch.same(
      db.clients.map((c) => c.isClosed),
      [false, true],
    );
    await db.close();
  });
});

describe('default limits', () => {
  test('[widecolumn-t84] an operation has a 5-minute limit by default; the options change it, 0 turns it off', async () => {
    const plain = await opened('plain');
    assert.equal(plain.limitMs, WIDECOLUMN_LIMIT_DEFAULTS.timeoutMs);
    assert.equal(WIDECOLUMN_LIMIT_DEFAULTS.timeoutMs, 300_000);
    const short = FakeDatabase.create('short').configure({ timeoutMs: 2000 }).attach();
    await short.connect();
    assert.equal(short.limitMs, 2000);
    const off = FakeDatabase.create('off').configure({ timeoutMs: 0 }).attach();
    await off.connect();
    assert.equal(off.limitMs, undefined);
  });

  test('[widecolumn-t85] a scan limit above maxScanRows is lowered to it; the options change it, 0 turns it off', async () => {
    assert.equal(WIDECOLUMN_LIMIT_DEFAULTS.maxScanRows, 100_000);
    const db = await opened();
    await db.scan('t', { limit: WIDECOLUMN_LIMIT_DEFAULTS.maxScanRows + 1 });
    testMatch.like(db.native.calls.at(-1), {
      op: 'scanRows',
      range: { limit: WIDECOLUMN_LIMIT_DEFAULTS.maxScanRows },
    });
    const small = FakeDatabase.create('small').configure({ maxScanRows: 10 }).attach();
    await small.connect();
    const warn = vi.fn();
    vi.spyOn(Logger.prototype as unknown as Record<'warn', unknown>, 'warn', 'get').mockReturnValue(
      warn,
    );
    try {
      await small.scan('t', { limit: 11 });
      await small.scan('t', { limit: 12 });
    } finally {
      vi.restoreAllMocks();
    }
    testMatch.like(small.native.calls.at(-1), { op: 'scanRows', range: { limit: 10 } });
    testMatch.same(warn.mock.calls, [
      [
        'A scan limit above maxScanRows was lowered to it',
        { database: 'small', driver: 'fake', limit: 11, max: 10 },
      ],
    ]);
    const off = FakeDatabase.create('off').configure({ maxScanRows: 0 }).attach();
    await off.connect();
    await off.scan('t', { limit: 1_000_000 });
    testMatch.like(off.native.calls.at(-1), { op: 'scanRows', range: { limit: 1_000_000 } });
  });
});

describe('host close', () => {
  test('[widecolumn-t86] a connection that fails to close is logged as a warning; the others still close', async () => {
    const one = FakeDatabase.create('one').configure({}).attach();
    const two = FakeDatabase.create('two').configure({}).attach();
    const host = new WidecolumnHost();
    await host.connect();
    const broken = new WidecolumnDatabaseError({ connection: 'one', op: 'close' });
    vi.spyOn(one, 'close').mockRejectedValue(broken);
    const warn = vi.fn();
    vi.spyOn(Logger.prototype as unknown as Record<'warn', unknown>, 'warn', 'get').mockReturnValue(
      warn,
    );
    try {
      await host.close();
    } finally {
      vi.restoreAllMocks();
    }
    assert.equal(two.isConnected, false);
    testMatch.same(warn.mock.calls, [
      ['A wide-column connection failed to close', broken, { database: 'one' }],
    ]);
  });

  test('[widecolumn-t158] a connection that does not close in time is named in a warning; the others still close', async () => {
    const one = FakeDatabase.create('one').configure({}).attach();
    const two = FakeDatabase.create('two').configure({}).attach();
    const host = new WidecolumnHost();
    await host.connect();
    vi.spyOn(one, 'close').mockReturnValue(new Promise<void>(() => undefined));
    const warn = vi.fn();
    vi.spyOn(Logger.prototype as unknown as Record<'warn', unknown>, 'warn', 'get').mockReturnValue(
      warn,
    );
    try {
      await host.close({ stage: 'shutdown', signal: new AbortController().signal, timeoutMs: 20 });
    } finally {
      vi.restoreAllMocks();
    }
    assert.equal(two.isConnected, false);
    testMatch.same(warn.mock.calls, [
      [
        'A wide-column connection did not close in time',
        { area: 'widecolumn', connection: 'one', timeoutMs: 10 },
      ],
    ]);
  });
});

describe('limits out of range', () => {
  test('[widecolumn-t87] timeoutMs and maxScanRows out of their ranges are refused at connect; 0 and the maximum are taken', async () => {
    const bad: Record<string, number>[] = [
      { timeoutMs: -1 },
      { timeoutMs: 1.5 },
      { timeoutMs: Number.NaN },
      { timeoutMs: Number.POSITIVE_INFINITY },
      { timeoutMs: 2_147_483_648 },
      { maxScanRows: -5 },
      { maxScanRows: Number.POSITIVE_INFINITY },
    ];
    for (const [index, options] of bad.entries()) {
      const db = FakeDatabase.create(`bad-${String(index)}`)
        .configure(options)
        .attach();
      assert.equal(
        await testTool.rejectionCodeOf(db.connect()),
        'leyyo.widecolumn.invalid-option',
        JSON.stringify(options),
      );
      assert.equal(db.isConnected, false);
    }
    const edge = FakeDatabase.create('edge')
      .configure({ timeoutMs: 2_147_483_647, maxScanRows: 0 })
      .attach();
    await edge.connect();
    assert.equal(edge.limitMs, 2_147_483_647);
  });
});
