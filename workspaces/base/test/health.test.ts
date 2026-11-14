import { afterEach, describe, expect, it, vi } from 'vitest';
import { config, connections, Injectable } from '@leyyo/core';
import '@leyyo/app-infra';
import { health } from '@leyyo/app-infra';
import {
  InjectWidecolumn,
  WidecolumnAuthenticationError,
  WidecolumnHost,
  WidecolumnQuotaError,
  WidecolumnTimeoutError,
  WidecolumnUnavailableError,
  widecolumns,
  type WidecolumnBase,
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
    config.load({ sources: [{ name: 'test', keys: () => [], get: () => undefined }] });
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
  it('[5.1.3] an optional connection that cannot open lets the start go on, fails fast and comes back', async () => {
    vi.useFakeTimers();
    config.load({ sources: [{ name: 'test', keys: () => [], get: () => undefined }] });
    const cache = FakeDatabase.create('cache').configure({}).optional().attach();
    cache.failOpen = fakeLibraryError('unavailable', 'refused');
    const host = new WidecolumnHost();
    await host.connect();
    expect((await health.check()).components['widecolumn-cache']).toMatchObject({
      status: 'DOWN',
      critical: false,
      required: false,
    });
    await expect(cache.find('profiles', 'k1')).rejects.toBeInstanceOf(WidecolumnUnavailableError);
    cache.failOpen = undefined;
    await vi.advanceTimersByTimeAsync(1000);
    expect(connections.find('widecolumn', 'cache')?.isUp).toBe(true);
    await cache.find('profiles', 'k1');
    await host.close();
  });

  it('[5.1.4] a required connection that cannot open stops the start', async () => {
    config.load({ sources: [{ name: 'test', keys: () => [], get: () => undefined }] });
    const main = FakeDatabase.create('required').configure({}).attach();
    main.failOpen = fakeLibraryError('unavailable', 'refused');
    await expect(new WidecolumnHost().connect()).rejects.toBeInstanceOf(WidecolumnUnavailableError);
  });

  it('[5.1.5] the classes that inject a connection are its users', async () => {
    config.load({ sources: [{ name: 'test', keys: () => [], get: () => undefined }] });
    FakeDatabase.create('profiles').configure({}).attach();
    @Injectable()
    class ProfileRepo {
      @InjectWidecolumn('profiles') accessor db!: WidecolumnBase;
    }
    const host = new WidecolumnHost();
    await host.connect();
    expect(new ProfileRepo().db.name).toBe('profiles');
    expect((await health.check()).components['widecolumn-profiles']).toMatchObject({
      required: true,
      usedBy: ['ProfileRepo'],
    });
    await host.close();
  });

  it('[5.1.6] a refused right, a timeout or throttling fails that call only; the connection stays up', async () => {
    config.load({ sources: [{ name: 'test', keys: () => [], get: () => undefined }] });
    const cache = FakeDatabase.create('cache').configure({}).optional().attach();
    const host = new WidecolumnHost();
    await host.connect();
    const cases: [FakeLibraryError, unknown, number | undefined][] = [
      [fakeLibraryError('auth', 'permission denied'), WidecolumnAuthenticationError, undefined],
      [fakeLibraryError('timeout', 'read timeout'), WidecolumnTimeoutError, 504],
      [fakeLibraryError('quota', 'throttled'), WidecolumnQuotaError, 504],
    ];
    for (const [error, cls, status] of cases) {
      cache.native.next = error;
      const failure = await cache.find('profiles', 'k1').catch((e: unknown) => e);
      expect(failure, error.message).toBeInstanceOf(cls);
      expect(failure, error.message).not.toBeInstanceOf(WidecolumnUnavailableError);
      expect((failure as WidecolumnTimeoutError).params['$status'], error.message).toBe(status);
      expect(connections.find('widecolumn', 'cache')?.isUp, error.message).toBe(true);
    }
    await cache.find('profiles', 'k1');
    await host.close();
  });
});
