import { afterEach, describe, onTestFinished, test, vi } from 'vitest';
import { strict as assert } from 'node:assert';
import { config, envSource, Logger, registry, Sealed } from '@leyyo/core';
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
import { gcpCredentials } from '@leyyo/cloud-gcp';
import {
  WIDECOLUMN_BIGTABLE_CONFIG,
  WidecolumnBigtable,
  WidecolumnBigtableConfig,
  type WidecolumnBigtableOptions,
} from '@leyyo/widecolumn-bigtable';
import { vitestKit } from '@leyyo/test/vitest';

// The tests run when WIDECOLUMN_BIGTABLE_INSTANCE_ID is set, with _PROJECT_ID: against the emulator
// when WIDECOLUMN_BIGTABLE_API_ENDPOINT is set too (localhost:38086, ly-bigtable-emulator), else
// against Bigtable itself with Application Default Credentials; skipped otherwise.
const env = testTool.envOf('WIDECOLUMN_BIGTABLE');
const instance = env['instanceId'];
const endpoint = env['apiEndpoint'];
const options: WidecolumnBigtableOptions = {
  projectId: env['projectId'],
  instanceId: instance ?? '',
  apiEndpoint: endpoint,
};

afterEach(() => {
  widecolumns.$testReset();
});

describe.skipIf(instance === undefined || endpoint === undefined)('Bigtable emulator', () => {
  vitestKit.useRealRun({
    package: '@leyyo/widecolumn-bigtable',
    target: 'Bigtable emulator (gcr.io/google.com/cloudsdktool/google-cloud-cli:emulators)',
    kind: 'emulator',
  });
  widecolumnSuite(2, {
    attach: (name) => WidecolumnBigtable.create(name).configure(options).attach(),
    gaps: {
      '5.2': 'the emulator answers an unknown family with INTERNAL, Bigtable with NOT_FOUND',
    },
  });

  test('[widecolumn-t207] putIf over a cell stamped in the future is read back, and a second taker is refused', async () => {
    const table = `future_${String(Date.now())}`;
    const db = WidecolumnBigtable.create('future').configure(options).attach();
    await db.connect();
    onTestFinished(async () => {
      await db.dropTable(table);
      await db.close();
    });
    await db.createTable(table, ['f']);
    await db.put(table, 'k', { f: { q: 'v1', r: 'r1' } }, { timestampMs: Date.now() + 60_000 });
    const check = { column: 'f:q', value: 'v1' };
    assert.equal(await db.putIf(table, 'k', check, { f: { q: 'v2', r: 'r2' } }), true);
    testMatch.same((await db.find(table, 'k'))?.cells, { f: { q: 'v2', r: 'r2' } });
    assert.equal(await db.putIf(table, 'k', check, { f: { q: 'v3' } }), false);
    // An older version stays: only what is newer than the write goes.
    assert.equal(
      await db.putIf(table, 'k', { column: 'f:q', value: 'v2' }, { f: { q: 'v4' } }),
      true,
    );
    assert.equal((await db.find(table, 'k'))?.cells['f']?.['q'], 'v4');
  });
});

describe.skipIf(instance === undefined || endpoint !== undefined)('Bigtable', () => {
  vitestKit.useRealRun({
    package: '@leyyo/widecolumn-bigtable',
    target: 'Google Cloud Bigtable',
    kind: 'account',
  });
  widecolumnSuite(3, {
    attach: (name) => WidecolumnBigtable.create(name).configure(options).attach(),
  });
});

describe('Bigtable without a server', () => {
  test('[widecolumn-t96] maps the gRPC status codes', () => {
    const db = WidecolumnBigtable.create('errors')
      .configure({ projectId: 'p', instanceId: 'i' })
      .attach();
    const cases: [number, abstract new (...args: never[]) => object][] = [
      [3, WidecolumnQueryError],
      [5, WidecolumnQueryError],
      [7, WidecolumnAuthenticationError],
      [16, WidecolumnAuthenticationError],
      [8, WidecolumnQuotaError],
      [4, WidecolumnTimeoutError],
      [10, WidecolumnTimeoutError],
      [14, WidecolumnUnavailableError],
      [13, WidecolumnDatabaseError],
    ];
    for (const [code, cls] of cases) {
      const error = Object.assign(new Error(`code ${String(code)}`), { code });
      assert.ok(db.mapError(error) instanceof cls, error.message);
    }
    assert.ok(db.mapError(new Error('plain')) instanceof WidecolumnDatabaseError);
    const partial = Object.assign(new Error('partial'), { errors: [{ code: 5 }] });
    assert.ok(db.mapError(partial) instanceof WidecolumnQueryError);
  });
});

describe('Bigtable garbage not yet collected', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  /** A version as the library gives it: the value and the timestamp in microseconds, as a text. */
  const version = (text: string, timestampMs: number): { value: Buffer; timestamp: string } => ({
    value: Buffer.from(text),
    timestamp: String(timestampMs * 1000),
  });

  /** An open connection over a fake instance: the rules of its families and the row it gives. */
  const openedOver = async (
    name: string,
    getFamilies: () => Promise<unknown>,
    data: () => unknown,
  ): Promise<{ db: WidecolumnBigtable; asked: { families: number; filters: unknown[] } }> => {
    const asked = { families: 0, filters: [] as unknown[] };
    const table = {
      getFamilies: () => {
        asked.families++;
        return getFamilies();
      },
      getRows: () => Promise.resolve([[{ id: 'k', data: data() }]]),
      row: () => ({
        filter: (filter: unknown) => {
          asked.filters.push(filter);
          return Promise.resolve([true]);
        },
      }),
    };
    const instance = { table: () => table, bigtable: { close: () => Promise.resolve() } };
    vi.spyOn(
      WidecolumnBigtable.prototype as unknown as { open: () => Promise<unknown> },
      'open',
    ).mockResolvedValue(instance);
    const db = WidecolumnBigtable.create(name)
      .configure({ projectId: 'velo', instanceId: 'rides' })
      .attach();
    await db.connect();
    return { db, asked };
  };

  test('[widecolumn-t180] leaves out versions past the family rule and cells past its age, from rules read once', async () => {
    const now = Date.now();
    const { db, asked } = await openedOver(
      'gc',
      () =>
        Promise.resolve([
          [
            {
              id: 'log',
              metadata: {
                gcRule: {
                  union: { rules: [{ maxAge: { seconds: '3600' } }, { maxNumVersions: 2 }] },
                },
              },
            },
            { id: 'one', metadata: { gcRule: { maxNumVersions: 1 } } },
            { id: 'aged', metadata: { gcRule: { maxAge: { seconds: '60' } } } },
            // A rule the driver does not write: left to the database.
            { id: 'both', metadata: { gcRule: { intersection: { rules: [] } } } },
          ],
        ]),
      () => ({
        log: {
          q: [
            version('c', now - 1000),
            version('b', now - 2000),
            version('a', now - 3000),
            version('expired', now - 7_200_000),
          ],
        },
        one: { q: [version('new', now - 1000), version('old', now - 2000)] },
        aged: { q: [version('gone', now - 120_000)] },
        both: { q: [version('y', now - 1000), version('x', now - 99_000_000)] },
      }),
    );
    const found = await db.findVersions('rides', 'k');
    const valuesOf = (family: string): string[] | undefined =>
      found?.cells[family]?.['q']?.map((v) => v.value);
    testMatch.same(valuesOf('log'), ['c', 'b']);
    testMatch.same(valuesOf('one'), ['new']);
    assert.equal(found?.cells['aged'], undefined);
    testMatch.same(valuesOf('both'), ['y', 'x']);
    assert.equal(found?.cells['log']?.['q']?.[0]?.timestampMs, now - 1000);
    // The latest value of a read is the newest live one; a cell past its age is no cell.
    testMatch.same((await db.find('rides', 'k'))?.cells, {
      log: { q: 'c' },
      one: { q: 'new' },
      both: { q: 'y' },
    });
    assert.equal(await db.find('rides', 'k', { columns: ['aged'] }), undefined);
    // A check in a family with an age looks only at cells inside it.
    await db.putIf('rides', 'k', { column: 'aged:q', value: undefined }, { aged: { q: 'v' } });
    await db.putIf('rides', 'k', { column: 'one:q', value: undefined }, { one: { q: 'v' } });
    const [aged, one] = asked.filters as Record<string, unknown>[][];
    assert.equal(
      aged?.some((f) => 'time' in f),
      true,
    );
    assert.equal(
      one?.some((f) => 'time' in f),
      false,
    );
    assert.equal(asked.families, 1);
    await db.close();
  });

  test('[widecolumn-t183] without the right to read the rules it warns once and gives what the database gives', async () => {
    const warn = vi.fn();
    vi.spyOn(Logger.prototype as unknown as Record<'warn', unknown>, 'warn', 'get').mockReturnValue(
      warn,
    );
    const now = Date.now();
    const { db, asked } = await openedOver(
      'denied',
      () => Promise.reject(Object.assign(new Error('denied'), { code: 7 })),
      () => ({ log: { q: [version('b', now - 1000), version('a', now - 2000)] } }),
    );
    const found = await db.findVersions('rides', 'k');
    testMatch.same(
      found?.cells['log']?.['q']?.map((v) => v.value),
      ['b', 'a'],
    );
    await db.find('rides', 'k');
    assert.equal(asked.families, 1);
    assert.equal(warn.mock.calls.length, 1);
    await db.close();
  });
});

describe('config', () => {
  afterEach(() => {
    config.$testReset();
    vi.unstubAllEnvs();
  });

  test('[widecolumn-t97] reads WIDECOLUMN_BIGTABLE_*, the variables of the Google library as aliases', () => {
    vi.stubEnv('GOOGLE_CLOUD_PROJECT', 'from-google');
    vi.stubEnv('BIGTABLE_EMULATOR_HOST', 'localhost:8086');
    vi.stubEnv('WIDECOLUMN_BIGTABLE_PROJECT_ID', 'own');
    vi.stubEnv('WIDECOLUMN_BIGTABLE_API_ENDPOINT', undefined);
    vi.stubEnv('WIDECOLUMN_BIGTABLE_INSTANCE_ID', 'profiles');
    vi.stubEnv('WIDECOLUMN_BIGTABLE_TIMEOUT_MS', '3000');
    const db = WidecolumnBigtable.create().configure(WIDECOLUMN_BIGTABLE_CONFIG).attach();
    config.load({ sources: [envSource()] });
    testMatch.like(db.$leyyo.options(), {
      projectId: 'own',
      instanceId: 'profiles',
      apiEndpoint: 'localhost:8086',
      timeoutMs: 3000,
    });
  });

  test('[widecolumn-t98] the credential fields of @leyyo/cloud-gcp are read under WIDECOLUMN_BIGTABLE_*', () => {
    vi.stubEnv('WIDECOLUMN_BIGTABLE_INSTANCE_ID', 'profiles');
    vi.stubEnv('WIDECOLUMN_BIGTABLE_CREDENTIALS_JSON', '{"type":"service_account"}');
    vi.stubEnv(
      'WIDECOLUMN_BIGTABLE_IMPERSONATE_SERVICE_ACCOUNT',
      'tables@velo.iam.gserviceaccount.com',
    );
    const db = WidecolumnBigtable.create().configure(WIDECOLUMN_BIGTABLE_CONFIG).attach();
    config.load({ sources: [envSource()] });
    testMatch.like(db.$leyyo.options(), {
      credentialsJson: '{"type":"service_account"}',
      impersonateServiceAccount: 'tables@velo.iam.gserviceaccount.com',
    });
  });
});

describe('sealed fields', () => {
  test('[widecolumn-t99] the connection fields are sealed, so a change while running never touches them; tuning fields stay open', () => {
    const sealed = registry
      .decoratorsOf(WidecolumnBigtableConfig, { def: registry.get(Sealed) })
      .map((e) => e.member)
      .sort();
    testMatch.same(sealed, [
      'apiEndpoint',
      'appProfileId',
      'credentialsJson',
      'impersonateServiceAccount',
      'insecure',
      'instanceId',
      'projectId',
    ]);
  });
});

describe('credentials', () => {
  afterEach(() => {
    widecolumns.$testReset();
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  /** Connects without a server and tells whether the credentials of @leyyo/cloud-gcp were asked. */
  const askedOf = async (
    options: Partial<WidecolumnBigtableOptions>,
    native: Record<string, unknown> = {},
  ): Promise<boolean> => {
    vi.spyOn(
      WidecolumnBigtable.prototype as unknown as { check: () => Promise<void> },
      'check',
    ).mockResolvedValue(undefined);
    const client = { getRequestHeaders: () => Promise.resolve(new Headers()) };
    const authOf = vi.spyOn(gcpCredentials, 'authOf').mockResolvedValue({
      getClient: () => Promise.resolve(client),
    } as unknown as Awaited<ReturnType<typeof gcpCredentials.authOf>>);
    authOf.mockClear();
    const db = WidecolumnBigtable.create(`c${String(Math.random()).slice(2)}`)
      .configure({ projectId: 'velo', instanceId: 'profiles', ...options })
      .native(native)
      .attach();
    await db.connect();
    await db.close();
    return authOf.mock.calls.length > 0;
  };

  test('[widecolumn-t100] asks @leyyo/cloud-gcp only when the options name a source', async () => {
    assert.equal(await askedOf({}), false);
    assert.equal(
      await askedOf({ impersonateServiceAccount: 'tables@velo.iam.gserviceaccount.com' }),
      true,
    );
  });

  test('[widecolumn-t101] a login of .native(...) and the emulator never ask it', async () => {
    const source = { credentialsJson: '{"type":"service_account"}' };
    const own = { getRequestHeaders: () => Promise.resolve(new Headers()) };
    assert.equal(await askedOf(source, { authClient: own }), false);
    vi.stubEnv('BIGTABLE_EMULATOR_HOST', 'localhost:8086');
    assert.equal(await askedOf(source), false);
  });

  test('[widecolumn-t102] credentials that are not a JSON object fail at connect', async () => {
    vi.spyOn(
      WidecolumnBigtable.prototype as unknown as { check: () => Promise<void> },
      'check',
    ).mockResolvedValue(undefined);
    const db = WidecolumnBigtable.create('bad-json')
      .configure({ projectId: 'velo', instanceId: 'profiles', credentialsJson: 'not json' })
      .attach();
    const error = await testTool.rejectionOf(db.connect());
    assert.match(JSON.stringify(error), /leyyo\.cloud\.gcp\.invalid-credentials/);
  });
});
