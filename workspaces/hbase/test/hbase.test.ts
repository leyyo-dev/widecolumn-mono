import { afterAll, afterEach, beforeAll, describe, test, vi } from 'vitest';
import { strict as assert } from 'node:assert';
import { config, DeveloperError, envSource, provider, registry, Sealed } from '@leyyo/core';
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
import { HttpClientNetworkError, HttpClientTimeoutError } from '@leyyo/http';
import { AxiosProvider } from '@leyyo/http-axios';
import {
  WIDECOLUMN_HBASE_CONFIG,
  WidecolumnHbase,
  WidecolumnHbaseConfig,
} from '@leyyo/widecolumn-hbase';
import { vitestKit } from '@leyyo/test/vitest';
import { FakeHbaseServer } from './fake-server.ts';

// The server tests run when WIDECOLUMN_HBASE_URL is set (the REST server, http://host:8080), with
// _NAMESPACE, _USER and _PASSWORD as the server needs; skipped otherwise. Without it the shared
// suite runs against a fake REST server in memory.
const env = testTool.envOf('WIDECOLUMN_HBASE');
const url = env['url'];

describe.skipIf(url === undefined)('HBase server', () => {
  vitestKit.useRealRun({
    package: '@leyyo/widecolumn-hbase',
    target: 'Apache HBase (dajobe/hbase)',
    kind: 'container',
  });
  beforeAll(() => {
    AxiosProvider.create().client({ timeoutMs: 30_000 }).attach();
  });

  afterAll(() => {
    provider.$testClear('http-client');
  });

  widecolumnSuite(2, {
    attach: (name) =>
      WidecolumnHbase.create(name)
        .configure({
          url: url ?? '',
          namespace: env['namespace'],
          user: env['user'],
          password: env['password'],
        })
        .attach(),
  });
});

describe.skipIf(url !== undefined)('HBase on a fake REST server', () => {
  let server: FakeHbaseServer;

  beforeAll(() => {
    server = FakeHbaseServer.create().client({ timeoutMs: 1000 }).attach();
  });

  afterAll(() => {
    provider.$testClear('http-client');
  });

  widecolumnSuite(3, {
    attach: (name) =>
      WidecolumnHbase.create(name).configure({ url: 'https://hbase:8080' }).attach(),
  });

  describe('requests', () => {
    afterEach(() => {
      widecolumns.$testReset();
    });

    test('[widecolumn-t119] sends keys and columns encoded, values in Base64, and no correlation id', async () => {
      const db = WidecolumnHbase.create('requests')
        .configure({ url: 'https://hbase:8080', namespace: 'app' })
        .attach();
      await db.connect();
      await db.createTable('t', ['f']);
      await db.put('t', 'a/b,c', { f: { 'q:1': 'v' } });
      testMatch.same(await db.find('t', 'a/b,c', { columns: ['f:q:1'] }), {
        key: 'a/b,c',
        cells: { f: { 'q:1': 'v' } },
      });
      const urls = server.sent.map((r) => `${r.method} ${r.url}`);
      assert.ok(urls.includes('PUT https://hbase:8080/app%3At/a%2Fb%2Cc'));
      assert.ok(urls.includes('GET https://hbase:8080/app%3At/a%2Fb%2Cc/f:q%3A1'));
      const put = server.sent.find((r) => r.method === 'PUT' && r.url.endsWith('%2Cc'));
      testMatch.same(JSON.parse(new TextDecoder().decode(put?.body)), {
        Row: [
          {
            key: Buffer.from('a/b,c').toString('base64'),
            Cell: [{ column: Buffer.from('f:q:1').toString('base64'), $: 'dg==' }],
          },
        ],
      });
      assert.equal(server.tables.has('app:t'), true);
      const headers = Object.keys(server.sent.at(-1)?.headers ?? {}).map((k) => k.toLowerCase());
      assert.ok(!headers.includes('correlation-id'));
    });

    test('[widecolumn-t189] a prefix scan sends the range of its keys, never the prefix of the scanner', async () => {
      const db = WidecolumnHbase.create('prefix').configure({ url: 'https://hbase:8080' }).attach();
      await db.connect();
      await db.createTable('p', ['f']);
      await db.putMany(
        'p',
        ['a-1', 'b-1', 'b-2', 'c-1'].map((key) => ({ key, cells: { f: { q: key } } })),
      );
      const queryOf = (index: number): [string, [string, string][]] => {
        const sent = new URL(server.sent.at(index)?.url ?? '');
        return [sent.pathname, [...sent.searchParams.entries()]];
      };
      // The scanner of HBase 2.1 reads on after the keys of `/<table>/b-*`: c-1 would be a row.
      assert.deepEqual(
        (await db.scan('p', { prefix: 'b-' })).map((r) => r.key),
        ['b-1', 'b-2'],
      );
      testMatch.same(queryOf(-1), [
        '/p/*',
        [
          ['limit', '100'],
          ['startrow', 'b-'],
          ['endrow', 'b.'],
        ],
      ]);
      assert.deepEqual(
        (await db.scan('p', { prefix: 'b-', after: 'b-1' })).map((r) => r.key),
        ['b-2'],
      );
      testMatch.same(queryOf(-1), [
        '/p/*',
        [
          ['limit', '100'],
          ['startrow', 'b-1\u0000'],
          ['endrow', 'b.'],
        ],
      ]);
      // A range without rows is an empty cell set, no error.
      assert.deepEqual(await db.scan('p', { prefix: 'x-' }), []);
    });

    test('[widecolumn-t181] sends VERSIONS and TTL in the schema, the timestamp in each cell, and asks for versions with v', async () => {
      const db = WidecolumnHbase.create('versions')
        .configure({ url: 'https://hbase:8080' })
        .attach();
      await db.connect();
      testMatch.same(
        [db.hasTimestamps, db.hasVersions, db.hasCellTtl, db.hasFamilyTtl],
        [true, true, false, true],
      );
      await db.createTable('v', ['f', { name: 'log', maxVersions: 3, ttlSeconds: 86_400 }]);
      const now = Date.now();
      await db.putMany('v', [{ key: 'k', cells: { log: { q: 'a' } } }], { timestampMs: now - 2 });
      await db.put('v', 'k', { log: { q: 'b' } }, { timestampMs: now - 1 });
      await db.put('v', 'k', { f: { q: 'c' } });
      const bodyOf = (index: number): unknown =>
        JSON.parse(new TextDecoder().decode(server.sent.at(index)?.body));
      const sent = server.sent.length;
      testMatch.same(bodyOf(sent - 4), {
        name: 'v',
        ColumnSchema: [
          { name: 'f', VERSIONS: '1' },
          { name: 'log', VERSIONS: '3', TTL: '86400' },
        ],
      });
      const column = Buffer.from('log:q').toString('base64');
      const key = Buffer.from('k').toString('base64');
      testMatch.same(bodyOf(sent - 3), {
        Row: [{ key, Cell: [{ column, $: 'YQ==', timestamp: now - 2 }] }],
      });
      testMatch.same(bodyOf(sent - 2), {
        Row: [{ key, Cell: [{ column, $: 'Yg==', timestamp: now - 1 }] }],
      });
      // Without a timestamp none is sent: the region server sets it.
      testMatch.same(bodyOf(sent - 1), {
        Row: [{ key, Cell: [{ column: Buffer.from('f:q').toString('base64'), $: 'Yw==' }] }],
      });
      testMatch.same((await db.findVersions('v', 'k', { columns: ['log'] }))?.cells, {
        log: {
          q: [
            { value: 'b', timestampMs: now - 1 },
            { value: 'a', timestampMs: now - 2 },
          ],
        },
      });
      assert.equal(server.sent.at(-1)?.url, 'https://hbase:8080/v/k/log?v=2147483647');
      await db.findVersions('v', 'k', { maxVersions: 1 });
      assert.equal(server.sent.at(-1)?.url, 'https://hbase:8080/v/k?v=1');
      assert.equal(
        await testTool.rejectionCodeOf(db.put('v', 'k', { f: { q: 'c' } }, { ttlSeconds: 5 })),
        'leyyo.widecolumn.no-cell-ttl',
      );
    });

    test('[widecolumn-t120] maps the exceptions named in the answer, then the HTTP status', async () => {
      const db = WidecolumnHbase.create('errors').configure({ url: 'https://hbase:8080' }).attach();
      await db.connect();
      const cases: [number, string, abstract new (...args: never[]) => object][] = [
        [
          500,
          'org.apache.hadoop.hbase.regionserver.NoSuchColumnFamilyException',
          WidecolumnQueryError,
        ],
        [500, 'org.apache.hadoop.hbase.quotas.RpcThrottlingException', WidecolumnQuotaError],
        [400, 'Bad request', WidecolumnQueryError],
        [401, 'Unauthorized', WidecolumnAuthenticationError],
        [503, 'Service unavailable', WidecolumnUnavailableError],
        [504, 'Gateway timeout', WidecolumnTimeoutError],
        [403, 'Forbidden', WidecolumnAuthenticationError],
        [500, 'Internal error', WidecolumnDatabaseError],
      ];
      for (const [status, text, cls] of cases) {
        server.next = { status, text };
        await assert.rejects(db.ping(), cls, text);
      }
    });

    test('[widecolumn-t121] the user and the password of the options go as Basic auth', async () => {
      const db = WidecolumnHbase.create('basic')
        .configure({ url: 'https://hbase:8080', user: 'ada', password: 'secret' })
        .attach();
      await db.connect();
      const headers = Object.entries(server.sent.at(-1)?.headers ?? {});
      const auth = headers.find(([k]) => k.toLowerCase() === 'authorization')?.[1];
      assert.equal(auth, `Basic ${Buffer.from('ada:secret').toString('base64')}`);
    });

    test('[widecolumn-t122] a request over its timeout fails that call; only a network failure is unavailable', () => {
      const db = WidecolumnHbase.create('timeouts')
        .configure({ url: 'https://hbase:8080' })
        .attach();
      assert.ok(db.mapError(new HttpClientTimeoutError()) instanceof WidecolumnTimeoutError);
      assert.ok(db.mapError(new HttpClientNetworkError()) instanceof WidecolumnUnavailableError);
    });

    test('[widecolumn-t123] putIf and deleteIf send check-and-put and check-and-delete, the check cell last', async () => {
      const db = WidecolumnHbase.create('checks').configure({ url: 'https://hbase:8080' }).attach();
      await db.connect();
      await db.createTable('locks', ['lease', 'meta']);
      const b64 = (text: string): string => Buffer.from(text).toString('base64');
      const bodyOf = (): unknown => JSON.parse(new TextDecoder().decode(server.sent.at(-1)?.body));
      // A missing cell is checked with an empty value.
      assert.equal(
        await db.putIf(
          'locks',
          'job',
          { column: 'lease:holder', value: undefined },
          { lease: { holder: 'pod-a' } },
        ),
        true,
      );
      assert.equal(server.sent.at(-1)?.url, 'https://hbase:8080/locks/job?check=put');
      testMatch.same(bodyOf(), {
        Row: [
          {
            key: b64('job'),
            Cell: [
              { column: b64('lease:holder'), $: b64('pod-a') },
              { column: b64('lease:holder'), $: '' },
            ],
          },
        ],
      });
      // A check of a value the cells don't write writes that value back.
      assert.equal(
        await db.putIf(
          'locks',
          'job',
          { column: 'lease:holder', value: 'pod-a' },
          { meta: { at: '1' } },
        ),
        true,
      );
      testMatch.same(await db.find('locks', 'job'), {
        key: 'job',
        cells: { lease: { holder: 'pod-a' }, meta: { at: '1' } },
      });
      // A whole row is deleted as all its families.
      assert.equal(
        await db.deleteIf('locks', 'job', { column: 'lease:holder', value: 'pod-a' }),
        true,
      );
      assert.equal(server.sent.at(-1)?.url, 'https://hbase:8080/locks/job?check=delete');
      testMatch.same(bodyOf(), {
        Row: [
          {
            key: b64('job'),
            Cell: [
              { column: b64('lease'), $: '' },
              { column: b64('meta'), $: '' },
              { column: b64('lease:holder'), $: b64('pod-a') },
            ],
          },
        ],
      });
      assert.equal(await db.find('locks', 'job'), undefined);
    });

    test('[widecolumn-t124] a missing cell that putIf does not write is a developer error', async () => {
      const db = WidecolumnHbase.create('missing')
        .configure({ url: 'https://hbase:8080' })
        .attach();
      await db.connect();
      await db.createTable('locks', ['lease', 'meta']);
      await assert.rejects(
        db.putIf(
          'locks',
          'job',
          { column: 'lease:holder', value: undefined },
          { meta: { at: '1' } },
        ),
        (e: unknown) => e instanceof DeveloperError && e.code === 'leyyo.widecolumn.invalid-check',
      );
    });
  });
});

describe('config', () => {
  afterEach(() => {
    widecolumns.$testReset();
    config.$testReset();
    vi.unstubAllEnvs();
  });

  test('[widecolumn-t125] the main connection reads WIDECOLUMN_HBASE_*, another name its own keys', () => {
    vi.stubEnv('WIDECOLUMN_HBASE_URL', 'https://hbase:8080');
    vi.stubEnv('WIDECOLUMN_HBASE_NAMESPACE', 'app');
    vi.stubEnv('WIDECOLUMN_HBASE_TIMEOUT_MS', '2000');
    vi.stubEnv('WIDECOLUMN_HBASE_EVENTS_URL', 'https://events:8080');
    vi.stubEnv('WIDECOLUMN_HBASE_EVENTS_USER', 'ada');
    vi.stubEnv('WIDECOLUMN_HBASE_EVENTS_PASSWORD', 'secret');
    const main = WidecolumnHbase.create().configure(WIDECOLUMN_HBASE_CONFIG).attach();
    const events = WidecolumnHbase.create('events').configure(WIDECOLUMN_HBASE_CONFIG).attach();
    config.load({ sources: [envSource()] });
    testMatch.like(main.$leyyo.options(), {
      url: 'https://hbase:8080',
      namespace: 'app',
      timeoutMs: 2000,
    });
    testMatch.like(events.$leyyo.options(), {
      url: 'https://events:8080',
      user: 'ada',
      password: 'secret',
    });
  });
});

describe('sealed fields', () => {
  test('[widecolumn-t126] the connection fields are sealed, so a change while running never touches them; tuning fields stay open', () => {
    const sealed = registry
      .decoratorsOf(WidecolumnHbaseConfig, { def: registry.get(Sealed) })
      .map((e) => e.member)
      .sort();
    testMatch.same(sealed, ['insecure', 'namespace', 'password', 'url', 'user']);
  });
});
