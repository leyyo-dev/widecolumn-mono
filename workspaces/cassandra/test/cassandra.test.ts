import { afterEach, beforeAll, beforeEach, describe, test, vi } from 'vitest';
import { strict as assert } from 'node:assert';
import {
  config,
  connections,
  DeveloperError,
  envSource,
  registry,
  Sealed,
  sourceHookTool,
  type SourceOpened,
} from '@leyyo/core';
import { testMatch, testTool } from '@leyyo/core/testing';
import {
  WidecolumnAuthenticationError,
  WidecolumnQueryError,
  WidecolumnHost,
  WidecolumnQuotaError,
  WidecolumnTimeoutError,
  WidecolumnUnavailableError,
  widecolumns,
} from '@leyyo/widecolumn';
import { widecolumnSuite } from '@leyyo/widecolumn-testing';
import {
  WIDECOLUMN_CASSANDRA_CONFIG,
  WIDECOLUMN_CASSANDRA_DEFUNCT_READ_TIMEOUT_THRESHOLD,
  WidecolumnCassandra,
  WidecolumnCassandraConfig,
  type WidecolumnCassandraOptions,
} from '@leyyo/widecolumn-cassandra';
import { cassandra } from '@leyyo/widecolumn-cassandra/sdk';
import { vitestKit } from '@leyyo/test/vitest';

// The server tests run when WIDECOLUMN_CASSANDRA_CONTACT_POINTS is set (127.0.0.1:39042,
// ly-scylla), with _LOCAL_DATA_CENTER, _KEYSPACE, _USER and _PASSWORD as the server needs; skipped
// otherwise. The keyspace is created when it is missing.
const env = testTool.envOf('WIDECOLUMN_CASSANDRA');
const points = env['contactPoints'];
const options: WidecolumnCassandraOptions = {
  contactPoints: (points ?? 'localhost').split(';').map((i) => i.trim()),
  localDataCenter: env['localDataCenter'] ?? 'datacenter1',
  keyspace: env['keyspace'] ?? 'leyyo_test',
  user: env['user'],
  password: env['password'],
};

afterEach(() => {
  widecolumns.$testReset();
});

describe.skipIf(points === undefined)('Cassandra server', () => {
  vitestKit.useRealRun({
    package: '@leyyo/widecolumn-cassandra',
    target: 'ScyllaDB 6.2 (scylladb/scylla:6.2)',
    kind: 'container',
  });
  beforeAll(async () => {
    const { contactPoints, localDataCenter, keyspace, user, password } = options;
    const client = new cassandra.Client({
      contactPoints: [...contactPoints],
      localDataCenter,
      ...(user === undefined ? {} : { credentials: { username: user, password: password ?? '' } }),
    });
    await client.connect();
    await client.execute(
      `CREATE KEYSPACE IF NOT EXISTS ${keyspace} WITH replication = ` +
        "{'class': 'SimpleStrategy', 'replication_factor': 1}",
    );
    await client.shutdown();
  }, 60_000);

  widecolumnSuite(2, {
    attach: (name) => WidecolumnCassandra.create(name).configure(options).attach(),
    gaps: { '5.2': 'Cassandra has no column families; the table keeps any family' },
  });

  describe('CQL', () => {
    test('[widecolumn-t103] runs a statement with positional and named parameters', async () => {
      const db = WidecolumnCassandra.create('cql').configure(options).attach();
      await db.connect();
      const table = `leyyocql${String(process.pid)}`;
      await db.createTable(table, ['f']);
      await db.put(table, 'k', { f: { q: 'v' } });
      const { rows } = await db.execute<{ qualifier: string }>(
        `SELECT qualifier FROM "${table}" WHERE key = ?`,
        ['k'],
      );
      testMatch.same(rows, [{ qualifier: 'q' }]);
      const named = await db.execute(`SELECT key FROM "${table}" WHERE key = :key`, { key: 'k' });
      assert.equal(named.rows.length, 1);
      await assert.rejects(db.execute('SELEC 1'), WidecolumnQueryError);
      await db.dropTable(table);
      await db.close();
    });

    test('[widecolumn-t182] a write goes with USING TIMESTAMP and USING TTL; a family takes neither versions nor a time to live', async () => {
      const db = WidecolumnCassandra.create('ttl').configure(options).attach();
      await db.connect();
      testMatch.same(
        [db.hasTimestamps, db.hasVersions, db.hasCellTtl, db.hasFamilyTtl],
        [true, false, true, false],
      );
      const table = `leyyottl${String(process.pid)}`;
      await db.createTable(table, ['f']);
      const at = Date.now() - 5000;
      await db.put(table, 'k', { f: { a: '1', b: '2' } }, { timestampMs: at, ttlSeconds: 600 });
      await db.put(table, 'k', { f: { c: '3' } });
      const { rows } = await db.execute<{
        qualifier: string;
        left: number | null;
        written: unknown;
      }>(
        `SELECT qualifier, TTL(value) AS left, WRITETIME(value) AS written FROM "${table}" WHERE key = ?`,
        ['k'],
      );
      const byQualifier = new Map(rows.map((r) => [r.qualifier, r]));
      for (const qualifier of ['a', 'b']) {
        const row = byQualifier.get(qualifier);
        assert.equal(String(row?.written), String(at * 1000));
        assert.ok((row?.left ?? 0) > 590 && (row?.left ?? 0) <= 600, String(row?.left));
      }
      assert.equal(byQualifier.get('c')?.left, null);
      assert.equal(
        await testTool.rejectionCodeOf(
          db.createTable(`${table}v`, [{ name: 'f', maxVersions: 2 }]),
        ),
        'leyyo.widecolumn.no-versions',
      );
      assert.equal(
        await testTool.rejectionCodeOf(
          db.createTable(`${table}t`, [{ name: 'f', ttlSeconds: 60 }]),
        ),
        'leyyo.widecolumn.no-family-ttl',
      );
      await db.dropTable(table);
      await db.close();
    });

    test('[widecolumn-t104] a row of more cells than a page (5000) is read whole', async () => {
      const db = WidecolumnCassandra.create('wide').configure(options).attach();
      await db.connect();
      const table = `leyyowide${String(process.pid)}`;
      await db.createTable(table, ['f']);
      for (let part = 0; part < 12; part++) {
        const cells: Record<string, string> = {};
        for (let index = part * 500; index < (part + 1) * 500; index++) {
          cells[`q${String(index)}`] = String(index);
        }
        await db.put(table, 'k', { f: cells });
      }
      const row = await db.find(table, 'k');
      assert.equal(Object.keys(row?.cells['f'] ?? {}).length, 6000);
      assert.equal(row?.cells['f']?.['q5999'], '5999');
      await db.dropTable(table);
      await db.close();
    }, 60_000);
  });
});

describe('Cassandra without a server', () => {
  test('[widecolumn-t105] the keyspace is required', async () => {
    const db = WidecolumnCassandra.create('no-keyspace')
      .configure({ contactPoints: ['localhost'], localDataCenter: 'dc1', keyspace: '' })
      .attach();
    await assert.rejects(db.connect(), DeveloperError);
  });

  test('[widecolumn-t106] maps the errors of the driver by their class and code', () => {
    const db = WidecolumnCassandra.create('errors')
      .configure({ contactPoints: ['localhost'], localDataCenter: 'dc1', keyspace: 'ks' })
      .attach();
    const { errors, types } = cassandra;
    const codes = types.responseErrorCodes;
    const cases: [Error, abstract new (...args: never[]) => object][] = [
      [new errors.NoHostAvailableError({}), WidecolumnUnavailableError],
      [new errors.OperationTimedOutError('slow'), WidecolumnTimeoutError],
      [new errors.AuthenticationError('no'), WidecolumnAuthenticationError],
      [new errors.ArgumentError('bad'), WidecolumnQueryError],
      [new errors.ResponseError(codes.syntaxError, 'x'), WidecolumnQueryError],
      [new errors.ResponseError(codes.invalid, 'unconfigured table'), WidecolumnQueryError],
      [new errors.ResponseError(codes.unauthorized, 'x'), WidecolumnAuthenticationError],
      [new errors.ResponseError(codes.overloaded, 'x'), WidecolumnQuotaError],
      [new errors.ResponseError(codes.readTimeout, 'x'), WidecolumnTimeoutError],
      [new errors.ResponseError(codes.writeTimeout, 'x'), WidecolumnTimeoutError],
      [new errors.ResponseError(codes.unavailableException, 'x'), WidecolumnTimeoutError],
    ];
    for (const [error, cls] of cases) {
      assert.ok(db.mapError(error) instanceof cls, error.message);
    }
  });

  test('[widecolumn-t107] refuses scan and runs nothing before connect', async () => {
    const db = WidecolumnCassandra.create('closed')
      .configure({ contactPoints: ['localhost'], localDataCenter: 'dc1', keyspace: 'ks' })
      .attach();
    assert.equal(db.hasScan, false);
    await assert.rejects(db.scan('t'), DeveloperError);
    await assert.rejects(db.execute('SELECT 1'), WidecolumnUnavailableError);
  });
});

describe('config', () => {
  afterEach(() => {
    config.$testReset();
    vi.unstubAllEnvs();
  });

  test('[widecolumn-t108] the main connection reads WIDECOLUMN_CASSANDRA_*, another name its own keys', () => {
    vi.stubEnv('WIDECOLUMN_CASSANDRA_CONTACT_POINTS', 'one:9042;two');
    vi.stubEnv('WIDECOLUMN_CASSANDRA_LOCAL_DATA_CENTER', 'dc1');
    vi.stubEnv('WIDECOLUMN_CASSANDRA_KEYSPACE', 'app');
    vi.stubEnv('WIDECOLUMN_CASSANDRA_TIMEOUT_MS', '5000');
    vi.stubEnv('WIDECOLUMN_CASSANDRA_PROFILES_CONTACT_POINTS', 'three');
    vi.stubEnv('WIDECOLUMN_CASSANDRA_PROFILES_LOCAL_DATA_CENTER', 'dc2');
    vi.stubEnv('WIDECOLUMN_CASSANDRA_PROFILES_KEYSPACE', 'profiles');
    vi.stubEnv('WIDECOLUMN_CASSANDRA_PROFILES_USER', 'ada');
    vi.stubEnv('WIDECOLUMN_CASSANDRA_PROFILES_PASSWORD', 'secret');
    const main = WidecolumnCassandra.create().configure(WIDECOLUMN_CASSANDRA_CONFIG).attach();
    const profiles = WidecolumnCassandra.create('profiles')
      .configure(WIDECOLUMN_CASSANDRA_CONFIG)
      .attach();
    config.load({ sources: [envSource()] });
    testMatch.like(main.$leyyo.options(), {
      contactPoints: ['one:9042', 'two'],
      localDataCenter: 'dc1',
      keyspace: 'app',
      timeoutMs: 5000,
    });
    testMatch.like(profiles.$leyyo.options(), {
      contactPoints: ['three'],
      localDataCenter: 'dc2',
      keyspace: 'profiles',
      user: 'ada',
      password: 'secret',
    });
  });
});

describe('hooks', () => {
  const key = { id: 'k1', secret: 'hook-key' };

  beforeEach(() => {
    // No server: the driver's own open and close are replaced.
    const proto = WidecolumnCassandra.prototype as unknown as {
      open(): Promise<unknown>;
      shut(native: unknown): Promise<void>;
    };
    vi.spyOn(proto, 'open').mockResolvedValue({});
    vi.spyOn(proto, 'shut').mockResolvedValue(undefined);
  });

  afterEach(() => {
    widecolumns.$testReset();

    vi.restoreAllMocks();
    vi.unstubAllEnvs();
  });

  test('[widecolumn-t109] the password given in options reaches a hook as a digest, never in clear', async () => {
    const events: SourceOpened[] = [];
    widecolumns.hook({ opened: (e) => void events.push(e) }, { digestKey: key });
    const db = WidecolumnCassandra.create()
      .configure({
        contactPoints: ['cassandra'],
        localDataCenter: 'dc1',
        keyspace: 'app',
        user: 'app',
        password: 'the-password',
      })
      .attach();
    await db.connect();
    await testTool.flush();
    testMatch.like(events[0], {
      area: 'widecolumn',
      tech: 'cassandra',
      name: 'main',
      given: 'options',
      fields: {
        contactPoints: ['cassandra'],
        localDataCenter: 'dc1',
        keyspace: 'app',
        user: 'app',
      },
    });
    testMatch.same(events[0]?.fields['password'], sourceHookTool.digest('the-password', key));
    assert.ok(!JSON.stringify(events).includes('the-password'));
    await db.close();
  });

  test('[widecolumn-t110] a hook without a key leaves the secret out and names it in omitted', async () => {
    const transport = testTool.transport();
    widecolumns.hook(transport);
    const db = WidecolumnCassandra.create()
      .configure({
        contactPoints: ['cassandra'],
        localDataCenter: 'dc1',
        keyspace: 'app',
        user: 'app',
        password: 'the-password',
      })
      .attach();
    await db.connect();
    await testTool.flush();
    testMatch.like(transport.sent[0]?.data, { omitted: ['password'] });
    assert.ok(!JSON.stringify(transport.sent).includes('the-password'));
    await db.close();
  });
});

describe('execute and the connection', () => {
  afterEach(() => {
    connections.$testReset();
    widecolumns.$testReset();
    config.$testReset();
    vi.restoreAllMocks();
  });

  test('[widecolumn-t111] execute tells the connection its result, like the row methods', async () => {
    const { errors } = cassandra;
    let next: Error | undefined;
    const native = {
      execute: () => (next === undefined ? Promise.resolve({ rows: [] }) : Promise.reject(next)),
    };
    const proto = WidecolumnCassandra.prototype as unknown as {
      open(): Promise<unknown>;
      shut(native: unknown): Promise<void>;
    };
    vi.spyOn(proto, 'open').mockResolvedValue(native);
    vi.spyOn(proto, 'shut').mockResolvedValue(undefined);
    config.load({ sources: [testTool.source()] });
    const db = WidecolumnCassandra.create('cql')
      .configure({ contactPoints: ['cassandra'], localDataCenter: 'dc1', keyspace: 'app' })
      .optional()
      .attach();
    const host = new WidecolumnHost();
    await host.connect();
    next = new errors.OperationTimedOutError('slow');
    await assert.rejects(db.execute('SELECT 1'), WidecolumnTimeoutError);
    assert.equal(connections.find('widecolumn', 'cql')?.isUp, true);
    next = new errors.NoHostAvailableError({});
    await assert.rejects(db.execute('SELECT 1'), WidecolumnUnavailableError);
    assert.equal(connections.find('widecolumn', 'cql')?.isUp, false);
    // Down: the next statement fails at once, without reaching the driver.
    next = undefined;
    await assert.rejects(db.execute('SELECT 1'), WidecolumnUnavailableError);
    await host.close();
  });

  test('[widecolumn-t112] a row wider than a page is read whole, page by page', async () => {
    // 12 001 cells: three pages of the driver's 5000 rows.
    const cells = Array.from({ length: 12_001 }, (_, index) => ({
      family: 'f',
      qualifier: `q${String(index)}`,
      value: Buffer.from(String(index)),
    }));
    const asked: (string | undefined)[] = [];
    const native = {
      execute: (
        _cql: string,
        _params: unknown[],
        options: { fetchSize?: number; pageState?: string },
      ) => {
        asked.push(options.pageState);
        const size = options.fetchSize ?? 5000;
        const from = options.pageState === undefined ? 0 : Number(options.pageState);
        const to = Math.min(cells.length, from + size);
        return Promise.resolve({
          rows: cells.slice(from, to),
          pageState: to < cells.length ? String(to) : null,
        });
      },
    };
    const proto = WidecolumnCassandra.prototype as unknown as {
      open(): Promise<unknown>;
      shut(native: unknown): Promise<void>;
    };
    vi.spyOn(proto, 'open').mockResolvedValue(native);
    vi.spyOn(proto, 'shut').mockResolvedValue(undefined);
    const db = WidecolumnCassandra.create('wide')
      .configure({ contactPoints: ['cassandra'], localDataCenter: 'dc1', keyspace: 'app' })
      .attach();
    await db.connect();
    const row = await db.find('t', 'k');
    assert.equal(Object.keys(row?.cells['f'] ?? {}).length, 12_001);
    assert.equal(row?.cells['f']?.['q12000'], '12000');
    testMatch.same(asked, [undefined, '5000', '10000']);
    await db.close();
  });
});

describe('sealed fields', () => {
  test('[widecolumn-t113] the connection fields are sealed, so a change while running never touches them; tuning fields stay open', () => {
    const sealed = registry
      .decoratorsOf(WidecolumnCassandraConfig, { def: registry.get(Sealed) })
      .map((e) => e.member)
      .sort();
    testMatch.same(sealed, [
      'contactPoints',
      'insecure',
      'keyspace',
      'localDataCenter',
      'password',
      'ssl',
      'user',
    ]);
  });
});

describe('execute pages', () => {
  afterEach(() => {
    widecolumns.$testReset();
    vi.restoreAllMocks();
  });

  /** A native client whose `execute` answers `total` rows in pages of `fetchSize`. */
  const pagedNative = (total: number, asked: (string | undefined)[]): unknown => ({
    execute: (
      _cql: string,
      _params: unknown,
      options: { fetchSize?: number; pageState?: string },
    ) => {
      asked.push(options.pageState);
      const size = options.fetchSize ?? 5000;
      const from = options.pageState === undefined ? 0 : Number(options.pageState);
      const to = Math.min(total, from + size);
      return Promise.resolve({
        rows: Array.from({ length: to - from }, (_, index) => ({ id: from + index })),
        pageState: to < total ? String(to) : null,
      });
    },
  });

  const mockLifecycle = (native: unknown): void => {
    const proto = WidecolumnCassandra.prototype as unknown as {
      open(): Promise<unknown>;
      shut(native: unknown): Promise<void>;
    };
    vi.spyOn(proto, 'open').mockResolvedValue(native);
    vi.spyOn(proto, 'shut').mockResolvedValue(undefined);
  };

  test('[widecolumn-t114] execute reads every page of a result, not only the first', async () => {
    const asked: (string | undefined)[] = [];
    mockLifecycle(pagedNative(12_001, asked));
    const db = WidecolumnCassandra.create('pages')
      .configure({ contactPoints: ['cassandra'], localDataCenter: 'dc1', keyspace: 'app' })
      .attach();
    await db.connect();
    const result = await db.execute<{ id: number }>('SELECT id FROM orders');
    assert.equal(result.rows.length, 12_001);
    assert.equal(result.rows[12_000]?.id, 12_000);
    testMatch.same(asked, [undefined, '5000', '10000']);
    await db.close();
  });

  test('[widecolumn-t115] a result above executeMaxRows fails instead of coming back cut off; 0 turns it off', async () => {
    const asked: (string | undefined)[] = [];
    mockLifecycle(pagedNative(12_001, asked));
    const capped = WidecolumnCassandra.create('capped')
      .configure({
        contactPoints: ['cassandra'],
        localDataCenter: 'dc1',
        keyspace: 'app',
        executeMaxRows: 6000,
      })
      .attach();
    await capped.connect();
    const error = await testTool.rejectionOf(capped.execute('SELECT id FROM orders'));
    assert.ok(error instanceof WidecolumnQueryError);
    testMatch.like(error.params, { connection: 'capped', op: 'execute', max: 6000 });
    // It stops at the page that went over the limit.
    testMatch.same(asked, [undefined, '5000']);
    await capped.close();
    const open = WidecolumnCassandra.create('open')
      .configure({
        contactPoints: ['cassandra'],
        localDataCenter: 'dc1',
        keyspace: 'app',
        executeMaxRows: 0,
      })
      .attach();
    await open.connect();
    assert.equal((await open.execute('SELECT id FROM orders')).rows.length, 12_001);
    await open.close();
  });
});

describe('busy and refused hosts', () => {
  afterEach(() => {
    widecolumns.$testReset();
  });

  test('[widecolumn-t116] every host busy is a 429 and every host refusing the login an authentication error; neither is unavailable', () => {
    const db = WidecolumnCassandra.create('hosts')
      .configure({ contactPoints: ['localhost'], localDataCenter: 'dc1', keyspace: 'ks' })
      .attach();
    const { errors, types } = cassandra;
    const busy = (host: string): Error => new errors.BusyConnectionError(host, 2048, 1);
    const cases: [Error, abstract new (...args: never[]) => object][] = [
      [
        new errors.NoHostAvailableError({ a: busy('a:9042'), b: busy('b:9042') }),
        WidecolumnQuotaError,
      ],
      [
        new errors.NoHostAvailableError({
          a: new errors.AuthenticationError('bad'),
          b: new errors.ResponseError(types.responseErrorCodes.badCredentials, 'bad'),
        }),
        WidecolumnAuthenticationError,
      ],
      [
        new errors.NoHostAvailableError({ a: busy('a:9042'), b: new Error('ECONNREFUSED') }),
        WidecolumnUnavailableError,
      ],
      [new errors.NoHostAvailableError({}), WidecolumnUnavailableError],
    ];
    for (const [error, cls] of cases) {
      assert.ok(db.mapError(error) instanceof cls, error.message);
    }
  });

  test('[widecolumn-t117] executeMaxRows out of its range is refused at connect', async () => {
    for (const executeMaxRows of [-1, 2.5, Number.POSITIVE_INFINITY]) {
      const db = WidecolumnCassandra.create(`rows-${String(Math.abs(executeMaxRows) | 0)}`)
        .configure({
          contactPoints: ['localhost'],
          localDataCenter: 'dc1',
          keyspace: 'ks',
          executeMaxRows,
        })
        .attach();
      assert.equal(
        await testTool.rejectionCodeOf(db.connect()),
        'leyyo.widecolumn.invalid-option',
        String(executeMaxRows),
      );
      widecolumns.$testReset();
    }
  });
});

describe('client options', () => {
  afterEach(() => {
    widecolumns.$testReset();
    vi.restoreAllMocks();
  });

  /** The socket options of the client that `connect` built, without a server. */
  const socketOptionsOf = async (
    db: WidecolumnCassandra,
  ): Promise<{ defunctReadTimeoutThreshold?: number; readTimeout?: number }> => {
    vi.spyOn(cassandra.Client.prototype, 'connect').mockResolvedValue(undefined);
    vi.spyOn(cassandra.Client.prototype, 'shutdown').mockResolvedValue(undefined);
    await db.connect();
    // The options the client merged with the library's defaults; its typings leave them out.
    const client = db.native as unknown as {
      options: { socketOptions?: { defunctReadTimeoutThreshold?: number; readTimeout?: number } };
    };
    const options = client.options.socketOptions ?? {};
    await db.close();
    return options;
  };

  test("[widecolumn-t118] a connection is dropped after a few timeouts, not the library's 64; .native(...) overrides it", async () => {
    const own = WidecolumnCassandra.create('defunct')
      .configure({ contactPoints: ['cassandra'], localDataCenter: 'dc1', keyspace: 'app' })
      .attach();
    const ownOptions = await socketOptionsOf(own);
    assert.equal(WIDECOLUMN_CASSANDRA_DEFUNCT_READ_TIMEOUT_THRESHOLD, 3);
    assert.equal(ownOptions.defunctReadTimeoutThreshold, 3);
    // The rest of the library's socket defaults stay.
    assert.equal(ownOptions.readTimeout, 12_000);
    vi.restoreAllMocks();
    const given = WidecolumnCassandra.create('given')
      .configure({ contactPoints: ['cassandra'], localDataCenter: 'dc1', keyspace: 'app' })
      .native({ socketOptions: { defunctReadTimeoutThreshold: 10, readTimeout: 5000 } })
      .attach();
    testMatch.like(await socketOptionsOf(given), {
      defunctReadTimeoutThreshold: 10,
      readTimeout: 5000,
    });
  });
});

describe('opened on the first call', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
    connections.$testReset();
    widecolumns.$testReset();
    config.$testReset();
  });

  test('[widecolumn-t136] a connection opens on its first call, at start with WIDECOLUMN_CASSANDRA_<NAME>_EAGER; the library is exported only from /sdk', async () => {
    const entry: Record<string, unknown> = await import('@leyyo/widecolumn-cassandra');
    assert.equal(entry['cassandra'], undefined);
    assert.equal(typeof cassandra.Client, 'function');
    const connect = vi.spyOn(cassandra.Client.prototype, 'connect').mockResolvedValue(undefined);
    vi.spyOn(cassandra.Client.prototype, 'shutdown').mockResolvedValue(undefined);
    vi.spyOn(cassandra.Client.prototype, 'execute').mockResolvedValue({
      rows: [],
      pageState: null,
    } as never);
    for (const name of ['', 'EARLY_']) {
      vi.stubEnv(`WIDECOLUMN_CASSANDRA_${name}CONTACT_POINTS`, 'cassandra');
      vi.stubEnv(`WIDECOLUMN_CASSANDRA_${name}LOCAL_DATA_CENTER`, 'dc1');
      vi.stubEnv(`WIDECOLUMN_CASSANDRA_${name}KEYSPACE`, 'app');
    }
    vi.stubEnv('WIDECOLUMN_CASSANDRA_EARLY_EAGER', 'true');
    const main = WidecolumnCassandra.create().configure(WIDECOLUMN_CASSANDRA_CONFIG).attach();
    const early = WidecolumnCassandra.create('early')
      .configure(WIDECOLUMN_CASSANDRA_CONFIG)
      .attach();
    config.load({ sources: [envSource()] });
    const host = new WidecolumnHost();
    await host.connect();
    try {
      testMatch.same([main.isConnected, early.isConnected], [false, true]);
      assert.equal(connect.mock.calls.length, 1);
      testMatch.same(await main.execute('SELECT key FROM users'), { rows: [] });
      assert.equal(main.isConnected, true);
      assert.equal(connect.mock.calls.length, 2);
    } finally {
      await host.close();
    }
  });
});
