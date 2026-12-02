import { afterEach, describe, test, vi } from 'vitest';
import { strict as assert } from 'node:assert';
import { config, transportPolicy } from '@leyyo/core';
import { testMatch, testTool } from '@leyyo/core/testing';
import { widecolumns } from '@leyyo/widecolumn';
import { WIDECOLUMN_BIGTABLE_CONFIG, WidecolumnBigtable } from '@leyyo/widecolumn-bigtable';

afterEach(() => {
  widecolumns.$testReset();
  config.$testReset();
  transportPolicy.$testReset();
  vi.unstubAllEnvs();
});

/** Loads a config of `environment` with `env`. */
function load(environment: string, env: Record<string, string> = {}): void {
  config.load({ sources: [testTool.source({ DEPLOY_ENV: environment, ...env })] });
}

describe('transport policy (common-1660)', () => {
  test("[widecolumn-t151] another endpoint (no TLS in the library) off loopback is refused at attach in production; Google's and the emulator on loopback go", () => {
    load('production');
    assert.equal(
      testTool.codeOf(() =>
        WidecolumnBigtable.create()
          .configure({ projectId: 'p', instanceId: 'i', apiEndpoint: 'bigtable-emu:8086' })
          .attach(),
      ),
      'leyyo.core.transport.refused',
    );
    widecolumns.$testReset();
    vi.stubEnv('BIGTABLE_EMULATOR_HOST', 'bigtable-emu:8086');
    assert.equal(
      testTool.codeOf(() =>
        WidecolumnBigtable.create().configure({ projectId: 'p', instanceId: 'i' }).attach(),
      ),
      'leyyo.core.transport.refused',
    );
    widecolumns.$testReset();
    vi.stubEnv('BIGTABLE_EMULATOR_HOST', 'localhost:8086');
    WidecolumnBigtable.create().configure({ projectId: 'p', instanceId: 'i' }).attach();
    vi.unstubAllEnvs();
    vi.stubEnv('BIGTABLE_EMULATOR_HOST', undefined);
    WidecolumnBigtable.create('google').configure({ projectId: 'p', instanceId: 'i' }).attach();
    testMatch.same(transportPolicy.exceptions(), []);
  });

  test('[widecolumn-t152] an exception with a reason is accepted in production, from the options or WIDECOLUMN_BIGTABLE_INSECURE_REASON', () => {
    vi.stubEnv('BIGTABLE_EMULATOR_HOST', undefined);
    load('production', {
      WIDECOLUMN_BIGTABLE_PROJECT_ID: 'p',
      WIDECOLUMN_BIGTABLE_INSTANCE_ID: 'i',
      WIDECOLUMN_BIGTABLE_API_ENDPOINT: 'bigtable-emu:8086',
      WIDECOLUMN_BIGTABLE_INSECURE_REASON: 'emulator in the test cluster',
    });
    const db = WidecolumnBigtable.create().configure(WIDECOLUMN_BIGTABLE_CONFIG).attach();
    db.$leyyo.options();
    WidecolumnBigtable.create('emu')
      .configure({
        projectId: 'p',
        instanceId: 'i',
        apiEndpoint: 'bigtable-emu:8086',
        insecure: { reason: 'closed network' },
      })
      .attach();
    testMatch.like(transportPolicy.exceptions(), [
      { kind: 'bigtable', name: 'main', tls: 'none', reason: 'emulator in the test cluster' },
      { kind: 'bigtable', name: 'emu', hasCredentials: false, reason: 'closed network' },
    ]);
  });
});
