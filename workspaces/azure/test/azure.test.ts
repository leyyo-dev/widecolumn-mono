import { afterEach, describe, expect, it, vi } from 'vitest';
import { config, DeveloperError, envSource } from '@leyyo/core';
import {
  WidecolumnAuthenticationError,
  WidecolumnDatabaseError,
  WidecolumnQueryError,
  WidecolumnQuotaError,
  WidecolumnUnavailableError,
  widecolumns,
} from '@leyyo/widecolumn';
import { widecolumnSuite } from '@leyyo/widecolumn/testing';
import { WIDECOLUMN_AZURE_CONFIG, WidecolumnAzure, azureTables } from '@leyyo/widecolumn-azure';

// The server tests run when WIDECOLUMN_AZURE_CONNECTION_STRING is set, e.g. Azurite's
// `UseDevelopmentStorage=true` or one with `TableEndpoint=http://localhost:10002/devstoreaccount1`;
// skipped otherwise.
const connectionString = process.env['WIDECOLUMN_AZURE_CONNECTION_STRING'];

afterEach(() => {
  widecolumns.$testReset();
});

describe.skipIf(connectionString === undefined)('[2] Azure Table Storage', () => {
  widecolumnSuite(2, {
    attach: (name) =>
      WidecolumnAzure.create(name)
        .configure({ connectionString: connectionString ?? '' })
        .native({ allowInsecureConnection: true })
        .attach(),
    gaps: { '5.2': 'Azure tables have no column families; the table keeps any family' },
  });

  it(
    '[2.7.1] writes and deletes more cells than one transaction takes',
    { timeout: 60_000 },
    async () => {
      const db = WidecolumnAzure.create('large')
        .configure({ connectionString: connectionString ?? '' })
        .native({ allowInsecureConnection: true })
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
    const db = WidecolumnAzure.create('errors')
      .configure({ connectionString: 'UseDevelopmentStorage=true' })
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

describe('[3.2] config', () => {
  afterEach(() => {
    config.$testReset();
    vi.unstubAllEnvs();
  });

  it('[3.2.1] the main connection reads WIDECOLUMN_AZURE_*, another name its own keys', () => {
    vi.stubEnv('WIDECOLUMN_AZURE_CONNECTION_STRING', 'UseDevelopmentStorage=true');
    vi.stubEnv('WIDECOLUMN_AZURE_TIMEOUT_MS', '4000');
    vi.stubEnv('WIDECOLUMN_AZURE_EVENTS_URL', 'https://acme.table.core.windows.net/?sv=x');
    const main = WidecolumnAzure.create().configure(WIDECOLUMN_AZURE_CONFIG).attach();
    const events = WidecolumnAzure.create('events').configure(WIDECOLUMN_AZURE_CONFIG).attach();
    config.load({ sources: [envSource()] });
    expect(main.$leyyo.options()).toMatchObject({
      connectionString: 'UseDevelopmentStorage=true',
      timeoutMs: 4000,
    });
    expect(events.$leyyo.options()).toMatchObject({
      url: 'https://acme.table.core.windows.net/?sv=x',
    });
  });

  it('[3.2.2] a connection string or a URL is required', async () => {
    const db = WidecolumnAzure.create('nothing').configure({}).attach();
    await expect(db.connect()).rejects.toThrow(DeveloperError);
  });
});
