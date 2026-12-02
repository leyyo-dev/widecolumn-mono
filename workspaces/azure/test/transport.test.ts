import { afterEach, describe, test } from 'vitest';
import { strict as assert } from 'node:assert';
import { config, transportPolicy } from '@leyyo/core';
import { testMatch, testTool } from '@leyyo/core/testing';
import { widecolumns } from '@leyyo/widecolumn';
import { WIDECOLUMN_AZURE_CONFIG, WidecolumnAzure } from '@leyyo/widecolumn-azure';

afterEach(() => {
  widecolumns.$testReset();
  config.$testReset();
  transportPolicy.$testReset();
});

/** Loads a config of `environment` with `env`. */
function load(environment: string, env: Record<string, string> = {}): void {
  config.load({ sources: [testTool.source({ DEPLOY_ENV: environment, ...env })] });
}

const KEY = 'AccountKey=a2V5;';

describe('transport policy (common-1660)', () => {
  test('[widecolumn-t149] an http:// table endpoint off loopback is refused at attach in production; https and Azurite on loopback go', () => {
    load('production');
    for (const options of [
      { url: 'http://tables.internal:10002/devstoreaccount1' },
      { connectionString: `DefaultEndpointsProtocol=http;AccountName=acme;${KEY}` },
      { connectionString: `TableEndpoint=http://tables.internal:10002/acme;${KEY}` },
    ]) {
      assert.equal(
        testTool.codeOf(() => WidecolumnAzure.create().configure(options).attach()),
        'leyyo.core.transport.refused',
      );
      widecolumns.$testReset();
    }
    for (const [index, options] of [
      { url: 'https://acme.table.core.windows.net' },
      { connectionString: `DefaultEndpointsProtocol=https;AccountName=acme;${KEY}` },
      { connectionString: 'UseDevelopmentStorage=true' },
      { connectionString: `TableEndpoint=http://127.0.0.1:10002/devstoreaccount1;${KEY}` },
    ].entries()) {
      WidecolumnAzure.create(`ok${String(index)}`)
        .configure(options)
        .attach();
    }
    testMatch.same(transportPolicy.exceptions(), []);
  });

  test('[widecolumn-t150] an exception with a reason is accepted in production, from the options or WIDECOLUMN_AZURE_INSECURE_REASON', () => {
    load('production', {
      WIDECOLUMN_AZURE_URL: 'http://tables.internal:10002/devstoreaccount1',
      WIDECOLUMN_AZURE_INSECURE_REASON: 'Azurite in the test cluster',
    });
    const db = WidecolumnAzure.create().configure(WIDECOLUMN_AZURE_CONFIG).attach();
    db.$leyyo.options();
    WidecolumnAzure.create('legacy')
      .configure({
        connectionString: `TableEndpoint=http://legacy.internal:10002/acme;${KEY}`,
        insecure: { reason: 'closed network' },
      })
      .attach();
    testMatch.like(transportPolicy.exceptions(), [
      { kind: 'azure-table', name: 'main', tls: 'none', reason: 'Azurite in the test cluster' },
      { kind: 'azure-table', name: 'legacy', reason: 'closed network' },
    ]);
  });
});
