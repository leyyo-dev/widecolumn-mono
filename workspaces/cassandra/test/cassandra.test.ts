import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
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
import {
  WidecolumnAuthenticationError,
  WidecolumnQueryError,
  WidecolumnHost,
  WidecolumnQuotaError,
  WidecolumnTimeoutError,
  WidecolumnUnavailableError,
  widecolumns,
} from '@leyyo/widecolumn';
import { widecolumnSuite } from '@leyyo/widecolumn/testing';
import {
  cassandra,
  WIDECOLUMN_CASSANDRA_CONFIG,
  WidecolumnCassandra,
  WidecolumnCassandraConfig,
  type WidecolumnCassandraOptions,
} from '@leyyo/widecolumn-cassandra';

// The server tests run when WIDECOLUMN_CASSANDRA_CONTACT_POINTS is set (localhost:9042), with
// _LOCAL_DATA_CENTER, _KEYSPACE, _USER and _PASSWORD as the server needs; skipped otherwise. The
// keyspace is created when it is missing.
const points = process.env['WIDECOLUMN_CASSANDRA_CONTACT_POINTS'];
const env = (key: string): string | undefined => process.env[`WIDECOLUMN_CASSANDRA_${key}`];
const options: WidecolumnCassandraOptions = {
  contactPoints: (points ?? 'localhost').split(';').map((i) => i.trim()),
  localDataCenter: env('LOCAL_DATA_CENTER') ?? 'datacenter1',
  keyspace: env('KEYSPACE') ?? 'leyyo_test',
  user: env('USER'),
  password: env('PASSWORD'),
};

afterEach(() => {
  widecolumns.$testReset();
});

describe.skipIf(points === undefined)('[2] Cassandra server', () => {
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

  describe('[2.7] CQL', () => {
    it('[2.7.1] runs a statement with positional and named parameters', async () => {
      const db = WidecolumnCassandra.create('cql').configure(options).attach();
      await db.connect();
      const table = `leyyocql${String(process.pid)}`;
      await db.createTable(table, ['f']);
      await db.put(table, 'k', { f: { q: 'v' } });
      const { rows } = await db.execute<{ qualifier: string }>(
        `SELECT qualifier FROM "${table}" WHERE key = ?`,
        ['k'],
      );
      expect(rows).toEqual([{ qualifier: 'q' }]);
      const named = await db.execute(`SELECT key FROM "${table}" WHERE key = :key`, { key: 'k' });
      expect(named.rows).toHaveLength(1);
      await expect(db.execute('SELEC 1')).rejects.toThrow(WidecolumnQueryError);
      await db.dropTable(table);
      await db.close();
    });
  });
});

describe('[3.1] Cassandra without a server', () => {
  it('[3.1.1] the keyspace is required', async () => {
    const db = WidecolumnCassandra.create('no-keyspace')
      .configure({ contactPoints: ['localhost'], localDataCenter: 'dc1', keyspace: '' })
      .attach();
    await expect(db.connect()).rejects.toThrow(DeveloperError);
  });

  it('[3.1.2] maps the errors of the driver by their class and code', () => {
    const db = WidecolumnCassandra.create('errors')
      .configure({ contactPoints: ['localhost'], localDataCenter: 'dc1', keyspace: 'ks' })
      .attach();
    const { errors, types } = cassandra;
    const codes = types.responseErrorCodes;
    const cases: [Error, unknown][] = [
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
      expect(db.mapError(error), error.message).toBeInstanceOf(cls);
    }
  });

  it('[3.1.3] refuses scan and runs nothing before connect', async () => {
    const db = WidecolumnCassandra.create('closed')
      .configure({ contactPoints: ['localhost'], localDataCenter: 'dc1', keyspace: 'ks' })
      .attach();
    expect(db.hasScan).toBe(false);
    await expect(db.scan('t')).rejects.toThrow(DeveloperError);
    await expect(db.execute('SELECT 1')).rejects.toThrow(WidecolumnUnavailableError);
  });
});

describe('[3.2] config', () => {
  afterEach(() => {
    config.$testReset();
    vi.unstubAllEnvs();
  });

  it('[3.2.1] the main connection reads WIDECOLUMN_CASSANDRA_*, another name its own keys', () => {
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
    expect(main.$leyyo.options()).toMatchObject({
      contactPoints: ['one:9042', 'two'],
      localDataCenter: 'dc1',
      keyspace: 'app',
      timeoutMs: 5000,
    });
    expect(profiles.$leyyo.options()).toMatchObject({
      contactPoints: ['three'],
      localDataCenter: 'dc2',
      keyspace: 'profiles',
      user: 'ada',
      password: 'secret',
    });
  });
});

describe('[3.3] hooks', () => {
  const key = { id: 'k1', secret: 'hook-key' };
  /** Lets the hooks, which run after the work without being awaited, finish. */
  const flush = (): Promise<void> => new Promise((resolve) => setImmediate(resolve));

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

  it('[3.3.1] the password given in options reaches a hook as a digest, never in clear', async () => {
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
    await flush();
    expect(events[0]).toMatchObject({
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
    expect(events[0]?.fields['password']).toEqual(sourceHookTool.digest('the-password', key));
    expect(JSON.stringify(events)).not.toContain('the-password');
    await db.close();
  });

  it('[3.3.2] a hook without a key leaves the secret out and names it in omitted', async () => {
    const sent: object[] = [];
    widecolumns.hook({
      send: (_channel, data) => {
        sent.push(data);
        return Promise.resolve();
      },
      request: () => Promise.reject(new Error('not used')),
      consume: () => Promise.resolve(() => Promise.resolve()),
    });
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
    await flush();
    expect(sent[0]).toMatchObject({ omitted: ['password'] });
    expect(JSON.stringify(sent)).not.toContain('the-password');
    await db.close();
  });
});

describe('[3.4] execute and the connection', () => {
  afterEach(() => {
    connections.$testReset();
    widecolumns.$testReset();
    config.$testReset();
    vi.restoreAllMocks();
  });

  it('[3.4.1] execute tells the connection its result, like the row methods', async () => {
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
    config.load({ sources: [{ name: 'test', keys: () => [], get: () => undefined }] });
    const db = WidecolumnCassandra.create('cql')
      .configure({ contactPoints: ['cassandra'], localDataCenter: 'dc1', keyspace: 'app' })
      .optional()
      .attach();
    const host = new WidecolumnHost();
    await host.connect();
    next = new errors.OperationTimedOutError('slow');
    await expect(db.execute('SELECT 1')).rejects.toBeInstanceOf(WidecolumnTimeoutError);
    expect(connections.find('widecolumn', 'cql')?.isUp).toBe(true);
    next = new errors.NoHostAvailableError({});
    await expect(db.execute('SELECT 1')).rejects.toBeInstanceOf(WidecolumnUnavailableError);
    expect(connections.find('widecolumn', 'cql')?.isUp).toBe(false);
    // Down: the next statement fails at once, without reaching the driver.
    next = undefined;
    await expect(db.execute('SELECT 1')).rejects.toBeInstanceOf(WidecolumnUnavailableError);
    await host.close();
  });
});

describe('[3.5] sealed fields', () => {
  it('[3.5.1] the connection fields are sealed, so a change while running never touches them; tuning fields stay open', () => {
    const sealed = registry
      .decoratorsOf(WidecolumnCassandraConfig, { def: registry.get(Sealed) })
      .map((e) => e.member)
      .sort();
    expect(sealed).toEqual(['contactPoints', 'keyspace', 'localDataCenter', 'password', 'user']);
  });
});
