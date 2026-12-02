import { afterEach, describe, test } from 'vitest';
import { strict as assert } from 'node:assert';
import { config, transportPolicy } from '@leyyo/core';
import { testMatch, testTool } from '@leyyo/core/testing';
import { widecolumns } from '@leyyo/widecolumn';
import {
  WIDECOLUMN_CASSANDRA_CONFIG,
  WidecolumnCassandra,
  type WidecolumnCassandraOptions,
} from '@leyyo/widecolumn-cassandra';

afterEach(() => {
  widecolumns.$testReset();
  config.$testReset();
  transportPolicy.$testReset();
});

/** Loads a config of `environment` with `env`. */
function load(environment: string, env: Record<string, string> = {}): void {
  config.load({ sources: [testTool.source({ DEPLOY_ENV: environment, ...env })] });
}

/** The TLS options the client gets, a private member. */
function sslOf(db: WidecolumnCassandra, options: WidecolumnCassandraOptions): unknown {
  return (db as unknown as { _sslOf(o: WidecolumnCassandraOptions): unknown })._sslOf(options);
}

const OFF: WidecolumnCassandraOptions = {
  contactPoints: ['cass-1.internal:9042', 'cass-2.internal'],
  localDataCenter: 'dc1',
  keyspace: 'app',
  user: 'app',
  password: 'p',
};

describe('transport policy (common-1660)', () => {
  test('[widecolumn-t145] off loopback ssl: false or unverified TLS is refused at attach in production; the default goes', () => {
    load('production');
    for (const [options, native] of [
      [{ ...OFF, ssl: false }, {}],
      [OFF, { sslOptions: { rejectUnauthorized: false } }],
      [{ ...OFF, ssl: true }, { sslOptions: { rejectUnauthorized: false } }],
    ] as const) {
      assert.equal(
        testTool.codeOf(() =>
          WidecolumnCassandra.create().configure(options).native(native).attach(),
        ),
        'leyyo.core.transport.refused',
      );
      widecolumns.$testReset();
    }
    WidecolumnCassandra.create().configure(OFF).attach();
    WidecolumnCassandra.create('ca')
      .configure(OFF)
      .native({ sslOptions: { ca: 'a private CA' } })
      .attach();
    testMatch.same(transportPolicy.exceptions(), []);
  });

  test('[widecolumn-t146] an exception with a reason is accepted in production, from the options or WIDECOLUMN_CASSANDRA_INSECURE_REASON', () => {
    load('production', {
      WIDECOLUMN_CASSANDRA_CONTACT_POINTS: 'cass-1.internal',
      WIDECOLUMN_CASSANDRA_LOCAL_DATA_CENTER: 'dc1',
      WIDECOLUMN_CASSANDRA_KEYSPACE: 'app',
      WIDECOLUMN_CASSANDRA_SSL: 'false',
      WIDECOLUMN_CASSANDRA_INSECURE_REASON: 'mTLS by the mesh',
    });
    const db = WidecolumnCassandra.create().configure(WIDECOLUMN_CASSANDRA_CONFIG).attach();
    db.$leyyo.options();
    WidecolumnCassandra.create('legacy')
      .configure({
        ...OFF,
        contactPoints: ['legacy.internal'],
        ssl: false,
        insecure: { reason: 'legacy server on a closed network' },
      })
      .attach();
    testMatch.like(transportPolicy.exceptions(), [
      { kind: 'cassandra', name: 'main', address: 'cass-1.internal', tls: 'none' },
      { kind: 'cassandra', name: 'legacy', hasCredentials: true },
    ]);
    assert.equal(
      testTool.codeOf(() =>
        WidecolumnCassandra.create('blank')
          .configure({ ...OFF, ssl: false, insecure: { reason: '' } })
          .attach(),
      ),
      'leyyo.core.transport.no-reason',
    );
  });

  test('[widecolumn-t147] without ssl, the client gets verified TLS off loopback and none on loopback', () => {
    load('production');
    const off = WidecolumnCassandra.create().configure(OFF).attach();
    testMatch.same(sslOf(off, OFF), { rejectUnauthorized: true });
    const ca = WidecolumnCassandra.create('ca')
      .configure(OFF)
      .native({ sslOptions: { ca: 'a private CA' } })
      .attach();
    testMatch.same(sslOf(ca, OFF), { rejectUnauthorized: true, ca: 'a private CA' });
    const local = { ...OFF, contactPoints: ['127.0.0.1:9042', 'localhost'] };
    const db = WidecolumnCassandra.create('local').configure(local).attach();
    assert.equal(sslOf(db, local), undefined);
    testMatch.same(transportPolicy.exceptions(), []);
  });
});
