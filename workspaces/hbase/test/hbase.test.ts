import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { config, envSource, provider, registry, Sealed } from '@leyyo/core';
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
import { HttpClientNetworkError, HttpClientTimeoutError } from '@leyyo/http';
import { AxiosProvider } from '@leyyo/http-axios';
import {
  WIDECOLUMN_HBASE_CONFIG,
  WidecolumnHbase,
  WidecolumnHbaseConfig,
} from '@leyyo/widecolumn-hbase';
import { FakeHbaseServer } from './fake-server.ts';

// The server tests run when WIDECOLUMN_HBASE_URL is set (the REST server, http://host:8080), with
// _NAMESPACE, _USER and _PASSWORD as the server needs; skipped otherwise. Without it the shared
// suite runs against a fake REST server in memory.
const url = process.env['WIDECOLUMN_HBASE_URL'];
const env = (key: string): string | undefined => process.env[`WIDECOLUMN_HBASE_${key}`];

describe.skipIf(url === undefined)('[2] HBase server', () => {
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
          namespace: env('NAMESPACE'),
          user: env('USER'),
          password: env('PASSWORD'),
        })
        .attach(),
  });
});

describe.skipIf(url !== undefined)('[3] HBase on a fake REST server', () => {
  let server: FakeHbaseServer;

  beforeAll(() => {
    server = FakeHbaseServer.create().client({ timeoutMs: 1000 }).attach();
  });

  afterAll(() => {
    provider.$testClear('http-client');
  });

  widecolumnSuite(3, {
    attach: (name) => WidecolumnHbase.create(name).configure({ url: 'http://hbase:8080' }).attach(),
  });

  describe('[3.7] requests', () => {
    afterEach(() => {
      widecolumns.$testReset();
    });

    it('[3.7.1] sends keys and columns encoded, values in Base64, and no correlation id', async () => {
      const db = WidecolumnHbase.create('requests')
        .configure({ url: 'http://hbase:8080', namespace: 'app' })
        .attach();
      await db.connect();
      await db.createTable('t', ['f']);
      await db.put('t', 'a/b,c', { f: { 'q:1': 'v' } });
      expect(await db.find('t', 'a/b,c', { columns: ['f:q:1'] })).toEqual({
        key: 'a/b,c',
        cells: { f: { 'q:1': 'v' } },
      });
      const urls = server.sent.map((r) => `${r.method} ${r.url}`);
      expect(urls).toContain('PUT http://hbase:8080/app%3At/a%2Fb%2Cc');
      expect(urls).toContain('GET http://hbase:8080/app%3At/a%2Fb%2Cc/f:q%3A1');
      const put = server.sent.find((r) => r.method === 'PUT' && r.url.endsWith('%2Cc'));
      expect(JSON.parse(new TextDecoder().decode(put?.body))).toEqual({
        Row: [
          {
            key: Buffer.from('a/b,c').toString('base64'),
            Cell: [{ column: Buffer.from('f:q:1').toString('base64'), $: 'dg==' }],
          },
        ],
      });
      expect(server.tables.has('app:t')).toBe(true);
      const headers = Object.keys(server.sent.at(-1)?.headers ?? {}).map((k) => k.toLowerCase());
      expect(headers).not.toContain('correlation-id');
    });

    it('[3.7.2] maps the exceptions named in the answer, then the HTTP status', async () => {
      const db = WidecolumnHbase.create('errors').configure({ url: 'http://hbase:8080' }).attach();
      await db.connect();
      const cases: [number, string, unknown][] = [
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
        await expect(db.ping(), text).rejects.toThrow(cls);
      }
    });

    it('[3.7.3] the user and the password of the options go as Basic auth', async () => {
      const db = WidecolumnHbase.create('basic')
        .configure({ url: 'http://hbase:8080', user: 'ada', password: 'secret' })
        .attach();
      await db.connect();
      const headers = Object.entries(server.sent.at(-1)?.headers ?? {});
      const auth = headers.find(([k]) => k.toLowerCase() === 'authorization')?.[1];
      expect(auth).toBe(`Basic ${Buffer.from('ada:secret').toString('base64')}`);
    });

    it('[3.7.4] a request over its timeout fails that call; only a network failure is unavailable', () => {
      const db = WidecolumnHbase.create('timeouts')
        .configure({ url: 'http://hbase:8080' })
        .attach();
      expect(db.mapError(new HttpClientTimeoutError())).toBeInstanceOf(WidecolumnTimeoutError);
      expect(db.mapError(new HttpClientNetworkError())).toBeInstanceOf(WidecolumnUnavailableError);
    });
  });
});

describe('[4.1] config', () => {
  afterEach(() => {
    widecolumns.$testReset();
    config.$testReset();
    vi.unstubAllEnvs();
  });

  it('[4.1.1] the main connection reads WIDECOLUMN_HBASE_*, another name its own keys', () => {
    vi.stubEnv('WIDECOLUMN_HBASE_URL', 'http://hbase:8080');
    vi.stubEnv('WIDECOLUMN_HBASE_NAMESPACE', 'app');
    vi.stubEnv('WIDECOLUMN_HBASE_TIMEOUT_MS', '2000');
    vi.stubEnv('WIDECOLUMN_HBASE_EVENTS_URL', 'http://events:8080');
    vi.stubEnv('WIDECOLUMN_HBASE_EVENTS_USER', 'ada');
    vi.stubEnv('WIDECOLUMN_HBASE_EVENTS_PASSWORD', 'secret');
    const main = WidecolumnHbase.create().configure(WIDECOLUMN_HBASE_CONFIG).attach();
    const events = WidecolumnHbase.create('events').configure(WIDECOLUMN_HBASE_CONFIG).attach();
    config.load({ sources: [envSource()] });
    expect(main.$leyyo.options()).toMatchObject({
      url: 'http://hbase:8080',
      namespace: 'app',
      timeoutMs: 2000,
    });
    expect(events.$leyyo.options()).toMatchObject({
      url: 'http://events:8080',
      user: 'ada',
      password: 'secret',
    });
  });
});

describe('[4.2] sealed fields', () => {
  it('[4.2.1] the connection fields are sealed, so a change while running never touches them; tuning fields stay open', () => {
    const sealed = registry
      .decoratorsOf(WidecolumnHbaseConfig, { def: registry.get(Sealed) })
      .map((e) => e.member)
      .sort();
    expect(sealed).toEqual(['namespace', 'password', 'url', 'user']);
  });
});
