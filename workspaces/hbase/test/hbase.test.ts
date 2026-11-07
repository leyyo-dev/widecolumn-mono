import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { provider } from '@leyyo/core';
import {
  WidecolumnAuthenticationError,
  WidecolumnDatabaseError,
  WidecolumnQueryError,
  WidecolumnQuotaError,
  WidecolumnUnavailableError,
  widecolumns,
} from '@leyyo/widecolumn';
import { widecolumnSuite } from '@leyyo/widecolumn/testing';
import { AxiosProvider } from '@leyyo/http-axios';
import { HbaseDatabase } from '@leyyo/widecolumn-hbase';
import { FakeHbaseServer } from './fake-server.ts';

// The server tests run when HBASE_URL is set (the REST server, http://host:8080); skipped
// otherwise. Without it the shared suite runs against a fake REST server in memory.
const url = process.env['HBASE_URL'];

describe.skipIf(url === undefined)('[2] HBase server', () => {
  beforeAll(() => {
    AxiosProvider.create().client({ timeoutMs: 30_000 }).attach();
  });

  afterAll(() => {
    provider.$testClear('http-client');
  });

  widecolumnSuite(2, {
    attach: (name) =>
      HbaseDatabase.create(name)
        .hbase({ url: url ?? '' })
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
    attach: (name) => HbaseDatabase.create(name).hbase({ url: 'http://hbase:8080' }).attach(),
  });

  describe('[3.7] requests', () => {
    it('[3.7.1] sends keys and columns encoded, values in Base64, and no correlation id', async () => {
      const db = HbaseDatabase.create('requests')
        .hbase({ url: 'http://hbase:8080', namespace: 'app' })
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
      widecolumns.$testReset();
    });

    it('[3.7.2] maps the exceptions named in the answer, then the HTTP status', async () => {
      const db = HbaseDatabase.create('errors').hbase({ url: 'http://hbase:8080' }).attach();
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
        [500, 'Internal error', WidecolumnDatabaseError],
      ];
      for (const [status, text, cls] of cases) {
        server.next = { status, text };
        await expect(db.ping(), text).rejects.toThrow(cls);
      }
      widecolumns.$testReset();
    });
  });
});
