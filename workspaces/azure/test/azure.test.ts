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
import { widecolumnSuite } from '@leyyo/widecolumn-testing';
import {
  WIDECOLUMN_AZURE_CONFIG,
  WidecolumnAzure,
  WidecolumnAzureConfig,
} from '@leyyo/widecolumn-azure';
import { azureTables } from '@leyyo/widecolumn-azure/sdk';
import { vitestKit } from '@leyyo/test/vitest';

// The server tests run when WIDECOLUMN_AZURE_CONNECTION_STRING is set, e.g. the full
// connection string of ly-azurite, with `TableEndpoint=http://127.0.0.1:40002/devstoreaccount1`;
// skipped otherwise.
const connectionString = testTool.envOf('WIDECOLUMN_AZURE')['connectionString'];

afterEach(() => {
  widecolumns.$testReset();
});

describe.skipIf(connectionString === undefined)('Azure Table Storage', () => {
  vitestKit.useRealRun({
    package: '@leyyo/widecolumn-azure',
    target: 'Azurite 3.38.0 (mcr.microsoft.com/azure-storage/azurite, Table)',
    kind: 'emulator',
  });
  widecolumnSuite(2, {
    attach: (name) =>
      WidecolumnAzure.create(name)
        .configure({ connectionString: connectionString ?? '' })
        .native({ allowInsecureConnection: true })
        .attach(),
    gaps: { '5.2': 'Azure tables have no column families; the table keeps any family' },
  });

  test(
    '[widecolumn-t22] writes and deletes more cells than one transaction takes',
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

describe('Azure Table Storage without a server', () => {
  test('[widecolumn-t23] maps the statuses of the service', () => {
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

  test('[widecolumn-t24] a put splits its transactions by 100 actions and by 4 MiB of payload', async () => {
    const proto = WidecolumnAzure.prototype as unknown as {
      check(native: unknown): Promise<void>;
      shut(native: unknown): Promise<void>;
    };
    // The real open (it loads the library and makes the client); only the call to the service is mocked.
    vi.spyOn(proto, 'check').mockResolvedValue(undefined);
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

describe('config', () => {
  afterEach(() => {
    config.$testReset();
    vi.unstubAllEnvs();
  });

  test('[widecolumn-t25] the main connection reads WIDECOLUMN_AZURE_*, another name its own keys', () => {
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

  test('[widecolumn-t26] a connection string or a URL is required', async () => {
    const db = WidecolumnAzure.create('nothing').configure({}).attach();
    await assert.rejects(db.connect(), DeveloperError);
  });
});

describe('sealed fields', () => {
  test('[widecolumn-t27] the connection fields are sealed, so a change while running never touches them; tuning fields stay open', () => {
    const sealed = registry
      .decoratorsOf(WidecolumnAzureConfig, { def: registry.get(Sealed) })
      .map((e) => e.member)
      .sort();
    testMatch.same(sealed, [
      'authorityHost',
      'clientCertificatePassword',
      'clientCertificatePath',
      'clientId',
      'clientSecret',
      'connectionString',
      'federatedTokenFile',
      'insecure',
      'managedIdentityClientId',
      'tenantId',
      'url',
    ]);
  });
});

describe('limits', () => {
  afterEach(() => {
    widecolumns.$testReset();
    vi.restoreAllMocks();
  });

  const mockLifecycle = (): void => {
    const proto = WidecolumnAzure.prototype as unknown as {
      check(native: unknown): Promise<void>;
      shut(native: unknown): Promise<void>;
    };
    // The real open (it loads the library and makes the client); only the call to the service is mocked.
    vi.spyOn(proto, 'check').mockResolvedValue(undefined);
    vi.spyOn(proto, 'shut').mockResolvedValue(undefined);
  };

  test('[widecolumn-t28] maxTables bounds the table clients; the least recently used is dropped and made again on its next use', async () => {
    mockLifecycle();
    const made: string[] = [];
    vi.spyOn(azureTables.TableClient, 'fromConnectionString').mockImplementation(
      (_connection, table) => {
        made.push(table);
        return {
          submitTransaction: () => Promise.resolve({}),
        } as unknown as azureTables.TableClient;
      },
    );
    const db = WidecolumnAzure.create('tables')
      .configure({ connectionString: 'UseDevelopmentStorage=true', maxTables: 2 })
      .attach();
    await db.connect();
    for (const table of ['a', 'b', 'a', 'c', 'a', 'b']) {
      await db.put(table, 'k', { f: { q: 'v' } });
    }
    // a, b; a is used again; c drops b; a stays; b is made again (dropping c).
    testMatch.same(made, ['a', 'b', 'c', 'b']);
    await db.close();
  });

  test('[widecolumn-t29] the transactions of one put share one deadline', async () => {
    mockLifecycle();
    const signals: unknown[] = [];
    vi.spyOn(azureTables.TableClient.prototype, 'submitTransaction').mockImplementation(
      (_actions, options) => {
        signals.push(options?.abortSignal);
        return Promise.resolve({} as never);
      },
    );
    const db = WidecolumnAzure.create('deadline')
      .configure({ connectionString: 'UseDevelopmentStorage=true' })
      .attach();
    await db.connect();
    await db.put('files', 'k', {
      f: Object.fromEntries(Array.from({ length: 250 }, (_v, i) => [`q${String(i)}`, 'x'])),
    });
    assert.equal(signals.length, 3);
    assert.ok(signals[0] !== undefined);
    assert.ok(signals.every((s) => s === signals[0]));
    await db.close();
  });

  test('[widecolumn-t30] an answer that cannot be read is a database error, never unavailable', () => {
    const db = WidecolumnAzure.create('parse')
      .configure({ connectionString: 'UseDevelopmentStorage=true' })
      .attach();
    const error = new azureTables.RestError('bad body', {
      code: azureTables.RestError.PARSE_ERROR,
    });
    assert.ok(db.mapError(error) instanceof WidecolumnDatabaseError);
  });

  test('[widecolumn-t31] maxTables out of its range is refused at connect', async () => {
    const db = WidecolumnAzure.create('bad-tables')
      .configure({ connectionString: 'UseDevelopmentStorage=true', maxTables: -1 })
      .attach();
    assert.equal(await testTool.rejectionCodeOf(db.connect()), 'leyyo.widecolumn.invalid-option');
  });
});

describe('credentials', () => {
  afterEach(() => {
    config.$testReset();
    vi.unstubAllEnvs();
  });

  /** The account a connection would make its clients with. */
  const accountOf = (
    db: WidecolumnAzure,
  ): { connectionString?: string; url?: string; credential?: unknown } =>
    (
      db as unknown as {
        _account(): { connectionString?: string; url?: string; credential?: unknown };
      }
    )._account();

  const URL = 'https://acme.table.core.windows.net';

  test('[widecolumn-t32] the Entra ID fields of @leyyo/cloud-azure are read under WIDECOLUMN_AZURE_*', () => {
    vi.stubEnv('WIDECOLUMN_AZURE_URL', URL);
    vi.stubEnv('WIDECOLUMN_AZURE_TENANT_ID', 'tenant');
    vi.stubEnv('WIDECOLUMN_AZURE_CLIENT_ID', 'app');
    vi.stubEnv('WIDECOLUMN_AZURE_CLIENT_SECRET', 'secret');
    const db = WidecolumnAzure.create().configure(WIDECOLUMN_AZURE_CONFIG).attach();
    config.load({ sources: [envSource()] });
    testMatch.like(db.$leyyo.options(), {
      url: URL,
      tenantId: 'tenant',
      clientId: 'app',
      clientSecret: 'secret',
    });
  });

  test('[widecolumn-t33] the credential of the code, the connection string, a SAS, then Entra ID', () => {
    const named = { name: 'acme', key: 'a2V5' };
    const coded = WidecolumnAzure.create('coded')
      .configure({
        url: URL,
        connectionString: 'UseDevelopmentStorage=true',
        credential: named as never,
      })
      .attach();
    assert.equal(accountOf(coded).credential, named);
    const connection = WidecolumnAzure.create('connection')
      .configure({ connectionString: 'UseDevelopmentStorage=true', url: URL })
      .attach();
    assert.equal(accountOf(connection).connectionString, 'UseDevelopmentStorage=true');
    const sas = WidecolumnAzure.create('sas')
      .configure({ url: `${URL}/?sv=x&sig=y` })
      .attach();
    assert.equal(accountOf(sas).credential, undefined);
    const entra = WidecolumnAzure.create('entra').configure({ url: URL }).attach();
    const credential = accountOf(entra).credential as { getToken?: unknown } | undefined;
    assert.equal(typeof credential?.getToken, 'function');
    // One credential per connection, so its tokens are shared by the table clients.
    assert.equal(accountOf(entra).credential, credential);
  });

  test('[widecolumn-t34] Entra ID options with another credential, or not fitting together, are refused', () => {
    const repeated = WidecolumnAzure.create('repeated')
      .configure({
        connectionString: 'UseDevelopmentStorage=true',
        tenantId: 't',
        clientId: 'c',
        clientSecret: 's',
      })
      .attach();
    assert.equal(
      testTool.codeOf(() => accountOf(repeated)),
      'leyyo.widecolumn.azure.repeated-credential',
    );
    const partial = WidecolumnAzure.create('partial')
      .configure({ url: URL, clientSecret: 's' })
      .attach();
    assert.equal(
      testTool.codeOf(() => accountOf(partial)),
      'leyyo.cloud.azure.partial-credentials',
    );
  });
});
