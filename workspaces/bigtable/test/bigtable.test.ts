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
import { widecolumnSuite } from '@leyyo/widecolumn/testing';
import {
  WIDECOLUMN_BIGTABLE_CONFIG,
  WidecolumnBigtable,
  WidecolumnBigtableConfig,
  type WidecolumnBigtableOptions,
} from '@leyyo/widecolumn-bigtable';

// The tests run when WIDECOLUMN_BIGTABLE_INSTANCE_ID is set, with _PROJECT_ID: against the emulator
// when WIDECOLUMN_BIGTABLE_API_ENDPOINT is set too (localhost:8086), else against Bigtable itself
// with Application Default Credentials; skipped otherwise.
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

describe.skipIf(instance === undefined || endpoint === undefined)('[2] Bigtable emulator', () => {
  widecolumnSuite(2, {
    attach: (name) => WidecolumnBigtable.create(name).configure(options).attach(),
    gaps: {
      '5.2': 'the emulator answers an unknown family with INTERNAL, Bigtable with NOT_FOUND',
    },
  });
});

describe.skipIf(instance === undefined || endpoint !== undefined)('[3] Bigtable', () => {
  widecolumnSuite(3, {
    attach: (name) => WidecolumnBigtable.create(name).configure(options).attach(),
  });
});

describe('[4.1] Bigtable without a server', () => {
  test('[4.1.1] maps the gRPC status codes', () => {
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

describe('[4.2] config', () => {
  afterEach(() => {
    config.$testReset();
    vi.unstubAllEnvs();
  });

  test('[4.2.1] reads WIDECOLUMN_BIGTABLE_*, the variables of the Google library as aliases', () => {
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
});

describe('[4.3] sealed fields', () => {
  test('[4.3.1] the connection fields are sealed, so a change while running never touches them; tuning fields stay open', () => {
    const sealed = registry
      .decoratorsOf(WidecolumnBigtableConfig, { def: registry.get(Sealed) })
      .map((e) => e.member)
      .sort();
    testMatch.same(sealed, ['apiEndpoint', 'appProfileId', 'instanceId', 'projectId']);
  });
});
