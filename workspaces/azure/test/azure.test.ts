import { afterEach, describe, test, vi } from 'vitest';
import { strict as assert } from 'node:assert';
import { config, DeveloperError, envSource, registry, Sealed } from '@leyyo/core';
import { testMatch, testTool } from '@leyyo/core/testing';
import {
  WidecolumnAuthenticationError,
  WidecolumnDatabaseError,
  WidecolumnQueryError,
  WidecolumnQuotaError,
  WidecolumnTimeoutError,
  WidecolumnUnavailableError,
  widecolumns,
} from '@leyyo/widecolumn';
import { widecolumnSuite } from '@leyyo/widecolumn/testing';
import {
  azureTables,
  WIDECOLUMN_AZURE_CONFIG,
  WidecolumnAzure,
  WidecolumnAzureConfig,
} from '@leyyo/widecolumn-azure';

// The server tests run when WIDECOLUMN_AZURE_CONNECTION_STRING is set, e.g. Azurite's
// `UseDevelopmentStorage=true` or one with `TableEndpoint=http://localhost:10002/devstoreaccount1`;
// skipped otherwise.
const connectionString = testTool.envOf('WIDECOLUMN_AZURE')['connectionString'];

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

  test(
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
      assert.equal(Object.keys(row?.cells['f'] ?? {}).length, 150);
      await db.delete(table, 'k');
      assert.equal(await db.find(table, 'k'), undefined);
      await db.dropTable(table);
      await db.close();
    },
  );
});

describe('[3.1] Azure Table Storage without a server', () => {
  test('[3.1.1] maps the statuses of the service', () => {
    const db = WidecolumnAzure.create('errors')
      .configure({ connectionString: 'UseDevelopmentStorage=true' })
      .attach();
    const cases: [number | undefined, abstract new (...args: never[]) => object][] = [
      [400, WidecolumnQueryError],
      [404, WidecolumnQueryError],
      [403, WidecolumnAuthenticationError],
      [429, WidecolumnQuotaError],
      [503, WidecolumnQuotaError],
      [504, WidecolumnTimeoutError],
      [408, WidecolumnTimeoutError],
      [502, WidecolumnDatabaseError],
      [undefined, WidecolumnUnavailableError],
    ];
    for (const [statusCode, cls] of cases) {
      const error = new azureTables.RestError('failed', {
        ...(statusCode === undefined ? {} : { statusCode }),
      });
      assert.ok(db.mapError(error) instanceof cls, String(statusCode));
    }
    const aborted = Object.assign(new Error('aborted'), { name: 'AbortError' });
    assert.ok(db.mapError(aborted) instanceof WidecolumnTimeoutError);
  });

  test('[3.1.2] a put splits its transactions by 100 actions and by 4 MiB of payload', async () => {
    const proto = WidecolumnAzure.prototype as unknown as {
      open(): Promise<unknown>;
      shut(native: unknown): Promise<void>;
    };
    vi.spyOn(proto, 'open').mockResolvedValue({});
    vi.spyOn(proto, 'shut').mockResolvedValue(undefined);
    const batches: unknown[][] = [];
    vi.spyOn(azureTables.TableClient.prototype, 'submitTransaction').mockImplementation(
      (actions) => {
        batches.push([...actions]);
        return Promise.resolve({} as never);
      },
    );
    const db = WidecolumnAzure.create('batches')
      .configure({ connectionString: 'UseDevelopmentStorage=true' })
      .attach();
    await db.connect();
    // A hundred values of 60 KiB (a property holds 64 KiB at most): base64 makes each 80 KiB, so
    // 100 of them are over 4 MiB and only 50 go in one transaction.
    const big = new Uint8Array(60 * 1024);
    await db.put('files', 'k1', {
      f: Object.fromEntries(Array.from({ length: 100 }, (_v, i) => [`q${String(i)}`, big])),
    });
    testMatch.same(
      batches.map((b) => b.length),
      [50, 50],
    );
    batches.length = 0;
    await db.put('files', 'k2', {
      f: Object.fromEntries(Array.from({ length: 150 }, (_v, i) => [`q${String(i)}`, 'x'])),
    });
    testMatch.same(
      batches.map((b) => b.length),
      [100, 50],
    );
    await db.close();
    vi.restoreAllMocks();
  });
});

describe('[3.2] config', () => {
  afterEach(() => {
    config.$testReset();
    vi.unstubAllEnvs();
  });

  test('[3.2.1] the main connection reads WIDECOLUMN_AZURE_*, another name its own keys', () => {
    vi.stubEnv('WIDECOLUMN_AZURE_CONNECTION_STRING', 'UseDevelopmentStorage=true');
    vi.stubEnv('WIDECOLUMN_AZURE_TIMEOUT_MS', '4000');
    vi.stubEnv('WIDECOLUMN_AZURE_EVENTS_URL', 'https://acme.table.core.windows.net/?sv=x');
    const main = WidecolumnAzure.create().configure(WIDECOLUMN_AZURE_CONFIG).attach();
    const events = WidecolumnAzure.create('events').configure(WIDECOLUMN_AZURE_CONFIG).attach();
    config.load({ sources: [envSource()] });
    testMatch.like(main.$leyyo.options(), {
      connectionString: 'UseDevelopmentStorage=true',
      timeoutMs: 4000,
    });
    testMatch.like(events.$leyyo.options(), {
      url: 'https://acme.table.core.windows.net/?sv=x',
    });
  });

  test('[3.2.2] a connection string or a URL is required', async () => {
    const db = WidecolumnAzure.create('nothing').configure({}).attach();
    await assert.rejects(db.connect(), DeveloperError);
  });
});

describe('[3.3] sealed fields', () => {
  test('[3.3.1] the connection fields are sealed, so a change while running never touches them; tuning fields stay open', () => {
    const sealed = registry
      .decoratorsOf(WidecolumnAzureConfig, { def: registry.get(Sealed) })
      .map((e) => e.member)
      .sort();
    testMatch.same(sealed, ['connectionString', 'url']);
  });
});
