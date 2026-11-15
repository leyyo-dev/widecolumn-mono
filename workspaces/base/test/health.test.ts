import { afterEach, describe, expect, it, vi } from 'vitest';
import { config, connections } from '@leyyo/core';
import { testTool } from '@leyyo/core/testing';
import '@leyyo/app-infra';
import { health } from '@leyyo/app-infra';
import {
  WidecolumnAuthenticationError,
  WidecolumnHost,
  WidecolumnQuotaError,
  WidecolumnTimeoutError,
  WidecolumnUnavailableError,
  widecolumns,
} from '@leyyo/widecolumn';
import { FakeDatabase, fakeLibraryError, type FakeLibraryError } from './fake.ts';

afterEach(() => {
  vi.useRealTimers();
  connections.$testReset();
  widecolumns.$testReset();
  health.$testReset();
  config.$testReset();
});

describe('[5.1] health checks', () => {
  it('[5.1.1] every connection gets a non-critical check once @leyyo/app-infra is loaded', async () => {
    config.load({ sources: [testTool.source()] });
    const main = FakeDatabase.create('main').configure({}).attach();
    const host = new WidecolumnHost();
    await host.connect();
    expect((await health.check()).components['widecolumn-main']).toMatchObject({
      status: 'UP',
      critical: false,
    });
    expect(main.native.calls).toContainEqual({ op: 'check' });
    await main.close();
    await host.close();
  });

  it('[5.1.2] ping fails on a closed connection', async () => {
    const db = FakeDatabase.create('closed').configure({}).attach();
    await expect(db.ping()).rejects.toThrow(WidecolumnUnavailableError);
  });
  it('[5.1.6] a refused right, a timeout or throttling fails that call only; the connection stays up', async () => {
    config.load({ sources: [testTool.source()] });
    const cache = FakeDatabase.create('cache').configure({}).optional().attach();
    const host = new WidecolumnHost();
    await host.connect();
    const cases: [FakeLibraryError, unknown, number | undefined][] = [
      [fakeLibraryError('auth', 'permission denied'), WidecolumnAuthenticationError, undefined],
      [fakeLibraryError('timeout', 'read timeout'), WidecolumnTimeoutError, 504],
      [fakeLibraryError('quota', 'throttled'), WidecolumnQuotaError, 429],
    ];
    for (const [error, cls, status] of cases) {
      cache.native.next = error;
      const failure = await testTool.rejectionOf(cache.find('profiles', 'k1'));
      expect(failure, error.message).toBeInstanceOf(cls);
      expect(failure, error.message).not.toBeInstanceOf(WidecolumnUnavailableError);
      expect((failure as WidecolumnTimeoutError).params['$status'], error.message).toBe(status);
      expect(connections.find('widecolumn', 'cache')?.isUp, error.message).toBe(true);
    }
    await cache.find('profiles', 'k1');
    await host.close();
  });
});
