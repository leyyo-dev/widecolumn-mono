import { afterEach, describe, test } from 'vitest';
import { strict as assert } from 'node:assert';
import { config, transportPolicy } from '@leyyo/core';
import { testMatch, testTool } from '@leyyo/core/testing';
import { widecolumns } from '@leyyo/widecolumn';
import { WIDECOLUMN_HBASE_CONFIG, WidecolumnHbase } from '@leyyo/widecolumn-hbase';

afterEach(() => {
  widecolumns.$testReset();
  config.$testReset();
  transportPolicy.$testReset();
});

const OFF = { url: 'http://hbase.internal:8080', user: 'app', password: 'p' };

describe('transport policy (common-1660)', () => {
  test('[widecolumn-t148] the HttpClient refuses http:// off loopback in production when the connection opens; insecure and WIDECOLUMN_HBASE_INSECURE_REASON let it through; loopback is untouched', async () => {
    config.load({
      sources: [
        testTool.source({
          DEPLOY_ENV: 'production',
          WIDECOLUMN_HBASE_URL: 'http://hbase.internal:8080',
          WIDECOLUMN_HBASE_INSECURE_REASON: 'mTLS by the mesh',
        }),
      ],
    });
    const refused = WidecolumnHbase.create('refused').configure(OFF).attach();
    assert.equal(await testTool.rejectionCodeOf(refused.connect()), 'leyyo.core.transport.refused');
    // No HTTP provider is attached: these get past the policy and fail on the first request.
    for (const db of [
      WidecolumnHbase.create().configure(WIDECOLUMN_HBASE_CONFIG).attach(),
      WidecolumnHbase.create('legacy')
        .configure({
          ...OFF,
          url: 'http://hbase-legacy.internal:8080',
          insecure: { reason: 'legacy server on a closed network' },
        })
        .attach(),
      WidecolumnHbase.create('local')
        .configure({ ...OFF, url: 'http://127.0.0.1:8080' })
        .attach(),
    ]) {
      assert.notEqual(await testTool.rejectionCodeOf(db.connect()), 'leyyo.core.transport.refused');
    }
    testMatch.like(transportPolicy.exceptions(), [
      { kind: 'http', tls: 'none', reason: 'mTLS by the mesh' },
      { kind: 'http', tls: 'none', reason: 'legacy server on a closed network' },
    ]);
    assert.equal(transportPolicy.exceptions().length, 2);
  });
});
