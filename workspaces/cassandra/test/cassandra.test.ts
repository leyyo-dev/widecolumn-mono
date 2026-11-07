import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { DeveloperError } from '@leyyo/core';
import {
  WidecolumnAuthenticationError,
  WidecolumnQueryError,
  WidecolumnQuotaError,
  WidecolumnUnavailableError,
  widecolumns,
} from '@leyyo/widecolumn';
import { widecolumnSuite } from '@leyyo/widecolumn/testing';
import { CassandraDatabase, cassandra } from '@leyyo/widecolumn-cassandra';

// The server tests run when CASSANDRA_URL is set
// (cassandra://user:password@host:9042/keyspace?dc=datacenter1); skipped otherwise. The keyspace
// is created when it is missing.
const url = process.env['CASSANDRA_URL'];

/** The client options of CASSANDRA_URL. */
function optionsOf(address: string): {
  contactPoints: string[];
  localDataCenter: string;
  keyspace: string;
  credentials?: { username: string; password: string };
} {
  const parsed = new URL(address);
  const username = decodeURIComponent(parsed.username);
  return {
    contactPoints: [`${parsed.hostname}:${parsed.port === '' ? '9042' : parsed.port}`],
    localDataCenter: parsed.searchParams.get('dc') ?? 'datacenter1',
    keyspace: parsed.pathname.slice(1),
    ...(username === ''
      ? {}
      : { credentials: { username, password: decodeURIComponent(parsed.password) } }),
  };
}

afterEach(() => {
  widecolumns.$testReset();
});

describe.skipIf(url === undefined)('[2] Cassandra server', () => {
  const options = optionsOf(url ?? 'cassandra://localhost/leyyo');

  beforeAll(async () => {
    const { keyspace, ...rest } = options;
    const client = new cassandra.Client(rest);
    await client.connect();
    await client.execute(
      `CREATE KEYSPACE IF NOT EXISTS ${keyspace} WITH replication = ` +
        "{'class': 'SimpleStrategy', 'replication_factor': 1}",
    );
    await client.shutdown();
  }, 60_000);

  widecolumnSuite(2, {
    attach: (name) => CassandraDatabase.create(name).cassandra(options).attach(),
    gaps: { '5.2': 'Cassandra has no column families; the table keeps any family' },
  });

  describe('[2.7] CQL', () => {
    it('[2.7.1] runs a statement with positional and named parameters', async () => {
      const db = CassandraDatabase.create('cql').cassandra(options).attach();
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
  it('[3.1.1] the keyspace is required', () => {
    expect(() =>
      CassandraDatabase.create('no-keyspace')
        .cassandra({ contactPoints: ['localhost'], localDataCenter: 'dc1', keyspace: '' })
        .attach(),
    ).toThrow(DeveloperError);
  });

  it('[3.1.2] maps the errors of the driver by their class and code', () => {
    const db = CassandraDatabase.create('errors')
      .cassandra({ contactPoints: ['localhost'], localDataCenter: 'dc1', keyspace: 'ks' })
      .attach();
    const { errors, types } = cassandra;
    const codes = types.responseErrorCodes;
    const cases: [Error, unknown][] = [
      [new errors.NoHostAvailableError({}), WidecolumnUnavailableError],
      [new errors.OperationTimedOutError('slow'), WidecolumnUnavailableError],
      [new errors.AuthenticationError('no'), WidecolumnAuthenticationError],
      [new errors.ArgumentError('bad'), WidecolumnQueryError],
      [new errors.ResponseError(codes.syntaxError, 'x'), WidecolumnQueryError],
      [new errors.ResponseError(codes.invalid, 'unconfigured table'), WidecolumnQueryError],
      [new errors.ResponseError(codes.unauthorized, 'x'), WidecolumnAuthenticationError],
      [new errors.ResponseError(codes.overloaded, 'x'), WidecolumnQuotaError],
      [new errors.ResponseError(codes.readTimeout, 'x'), WidecolumnUnavailableError],
    ];
    for (const [error, cls] of cases) {
      expect(db.mapError(error), error.message).toBeInstanceOf(cls);
    }
  });

  it('[3.1.3] refuses scan and runs nothing before connect', async () => {
    const db = CassandraDatabase.create('closed')
      .cassandra({ contactPoints: ['localhost'], localDataCenter: 'dc1', keyspace: 'ks' })
      .attach();
    expect(db.hasScan).toBe(false);
    await expect(db.scan('t')).rejects.toThrow(DeveloperError);
    await expect(db.execute('SELECT 1')).rejects.toThrow(WidecolumnUnavailableError);
  });
});
