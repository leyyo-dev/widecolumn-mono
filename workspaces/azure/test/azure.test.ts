import { afterEach, describe, expect, it } from 'vitest';
import {
  WidecolumnAuthenticationError,
  WidecolumnDatabaseError,
  WidecolumnQueryError,
  WidecolumnQuotaError,
  WidecolumnUnavailableError,
  widecolumns,
} from '@leyyo/widecolumn';
import { widecolumnSuite } from '@leyyo/widecolumn/testing';
import { AzureTableDatabase, azureTables } from '@leyyo/widecolumn-azure';

// The server tests run when AZURE_TABLES_URL is set: a connection string, e.g. Azurite's
// `UseDevelopmentStorage=true` or one with `TableEndpoint=http://localhost:10002/devstoreaccount1`;
// skipped otherwise.
const connectionString = process.env['AZURE_TABLES_URL'];

afterEach(() => {
  widecolumns.$testReset();
});

describe.skipIf(connectionString === undefined)('[2] Azure Table Storage', () => {
  widecolumnSuite(2, {
    attach: (name) =>
      AzureTableDatabase.create(name)
        .azure({
          connectionString: connectionString ?? '',
          clientOptions: { allowInsecureConnection: true },
        })
        .attach(),
    gaps: { '5.2': 'Azure tables have no column families; the table keeps any family' },
  });

  it(
    '[2.7.1] writes and deletes more cells than one transaction takes',
    { timeout: 60_000 },
    async () => {
      const db = AzureTableDatabase.create('large')
        .azure({
          connectionString: connectionString ?? '',
          clientOptions: { allowInsecureConnection: true },
        })
        .attach();
      await db.connect();
      const table = `leyyolarge${String(process.pid)}`;
      await db.createTable(table, ['f']);
      const cells = Object.fromEntries(
        Array.from({ length: 150 }, (_v, i) => [`q${String(i)}`, String(i)]),
      );
      await db.put(table, 'k', { f: cells });
      const row = await db.find(table, 'k');
      expect(Object.keys(row?.cells['f'] ?? {})).toHaveLength(150);
      await db.delete(table, 'k');
      expect(await db.find(table, 'k')).toBeUndefined();
      await db.dropTable(table);
      await db.close();
    },
  );
});

describe('[3.1] Azure Table Storage without a server', () => {
  it('[3.1.1] maps the statuses of the service', () => {
    const db = AzureTableDatabase.create('errors')
      .azure({ connectionString: 'UseDevelopmentStorage=true' })
      .attach();
    const cases: [number | undefined, unknown][] = [
      [400, WidecolumnQueryError],
      [404, WidecolumnQueryError],
      [403, WidecolumnAuthenticationError],
      [429, WidecolumnQuotaError],
      [503, WidecolumnQuotaError],
      [504, WidecolumnUnavailableError],
      [502, WidecolumnDatabaseError],
      [undefined, WidecolumnUnavailableError],
    ];
    for (const [statusCode, cls] of cases) {
      const error = new azureTables.RestError('failed', {
        ...(statusCode === undefined ? {} : { statusCode }),
      });
      expect(db.mapError(error), String(statusCode)).toBeInstanceOf(cls);
    }
    const aborted = Object.assign(new Error('aborted'), { name: 'AbortError' });
    expect(db.mapError(aborted)).toBeInstanceOf(WidecolumnUnavailableError);
  });
});
