import { afterEach, describe, test, vi } from 'vitest';
import { strict as assert } from 'node:assert';
import { config, connections, testResets } from '@leyyo/core';
import { testMatch, testTool } from '@leyyo/core/testing';
import {
  WidecolumnAuthenticationError,
  WidecolumnHost,
  WidecolumnQuotaError,
  WidecolumnTimeoutError,
  WidecolumnUnavailableError,
  widecolumns,
} from '@leyyo/widecolumn';
import { FakeDatabase, fakeLibraryError, type FakeLibraryError } from './fake.ts';
import { recordedCheck } from './recorded.ts';

afterEach(async () => {
  vi.useRealTimers();
  connections.$testReset();
  widecolumns.$testReset();
  config.$testReset();
  await testResets.$testRun();
});

describe('health checks', () => {
  test('[widecolumn-t88] every connection gets a non-critical check in the health checks of the core', async () => {
    const infra = testTool.infra();
    config.load({ sources: [testTool.source()] });
    const main = FakeDatabase.create('main').configure({ eager: true }).attach();
    const host = new WidecolumnHost();
    await host.connect();
    testMatch.like(await recordedCheck(infra, 'widecolumn-main'), {
      status: 'UP',
      critical: false,
    });
    testMatch.same(main.native.calls, testMatch.someOf([{ op: 'check' }]));
    await main.close();
    await host.close();
  });

  test('[widecolumn-t89] ping fails on a closed connection', async () => {
    const db = FakeDatabase.create('closed').configure({}).attach();
    await assert.rejects(db.ping(), WidecolumnUnavailableError);
  });
  test('[widecolumn-t90] a refused right, a timeout or throttling fails that call only; the connection stays up', async () => {
    config.load({ sources: [testTool.source()] });
    const cache = FakeDatabase.create('cache').configure({ eager: true }).optional().attach();
    const host = new WidecolumnHost();
    await host.connect();
    const cases: [
      FakeLibraryError,
      abstract new (...args: never[]) => object,
      number | undefined,
    ][] = [
      [fakeLibraryError('auth', 'permission denied'), WidecolumnAuthenticationError, undefined],
      [fakeLibraryError('timeout', 'read timeout'), WidecolumnTimeoutError, 504],
      [fakeLibraryError('quota', 'throttled'), WidecolumnQuotaError, 429],
    ];
    for (const [error, cls, status] of cases) {
      cache.native.next = error;
      const failure = await testTool.rejectionOf(cache.find('profiles', 'k1'));
      assert.ok(failure instanceof cls, error.message);
      assert.ok(!(failure instanceof WidecolumnUnavailableError), error.message);
      assert.equal((failure as WidecolumnTimeoutError).params['$status'], status, error.message);
      assert.equal(connections.find('widecolumn', 'cache')?.isUp, true, error.message);
    }
    await cache.find('profiles', 'k1');
    await host.close();
  });
});
