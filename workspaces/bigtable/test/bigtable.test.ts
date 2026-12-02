import { afterEach, describe, test, vi } from 'vitest';
import { strict as assert } from 'node:assert';
import { config, envSource, registry, Sealed } from '@leyyo/core';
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
  widecolumnSuite(2, {
    attach: (name) => WidecolumnBigtable.create(name).configure(options).attach(),
    gaps: {
      '5.2': 'the emulator answers an unknown family with INTERNAL, Bigtable with NOT_FOUND',
    },
  });
});

describe.skipIf(instance === undefined || endpoint !== undefined)('Bigtable', () => {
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
