import { afterEach, describe, expect, it } from 'vitest';
import { config } from '@leyyo/core';
import '@leyyo/app-infra';
import { health } from '@leyyo/app-infra';
import {
  WidecolumnHost,
  WidecolumnUnavailableError,
  widecolumnMetrics,
  widecolumns,
} from '@leyyo/widecolumn';
import { FakeDatabase } from './fake.ts';

afterEach(() => {
  widecolumns.$testReset();
  widecolumnMetrics.$testReset();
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
});
