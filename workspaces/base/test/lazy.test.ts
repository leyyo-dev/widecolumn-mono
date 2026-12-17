import { afterEach, describe, test, vi } from 'vitest';
import { strict as assert } from 'node:assert';
import {
  Config,
  ConfigLoadError,
  config,
  connections,
  Field,
  type HookSet,
  testResets,
} from '@leyyo/core';
import { testMatch, testTool } from '@leyyo/core/testing';
import {
  WidecolumnDatabaseError,
  WidecolumnHost,
  type WidecolumnHook,
  type WidecolumnOptions,
  type WidecolumnSettings,
  widecolumns,
} from '@leyyo/widecolumn';
import { WidecolumnMemory } from '@leyyo/widecolumn/testing';
import { FakeDatabase, type FakeNative, FakeSetup, fakeLibraryError } from './fake.ts';

afterEach(async () => {
  vi.useRealTimers();
  connections.$testReset();
  widecolumns.$testReset();
  config.$testReset();
  await testResets.$testRun();
});

@Config('widecolumn.test.LazyFakeConfig', { prefix: 'WIDECOLUMN_LAZY_FAKE', onDemand: true })
class LazyFakeConfig implements WidecolumnOptions {
  @Field('leyyo.core.Integer | undefined')
  timeoutMs: number | undefined;
  @Field('boolean | undefined')
  eager: boolean | undefined;
}

/** The fake driver with a config class, `WIDECOLUMN_LAZY_FAKE_*`, like a real driver. */
class LazyFake extends FakeDatabase {
  static createLazy(name?: string): FakeSetup {
    return new FakeSetup(
      name,
      (settings, n, library, hooks) => new LazyFake(n, settings, library, hooks),
      LazyFakeConfig,
    );
  }

  protected constructor(
    name: string,
    settings: WidecolumnSettings<WidecolumnOptions, WidecolumnOptions>,
    library: FakeNative | undefined,
    hooks?: HookSet<WidecolumnHook>,
  ) {
    super(name, settings, library, hooks);
  }
}

describe('connections opened on their first call', () => {
  test('[widecolumn-t134] a wrong config still stops the start of a connection that opens later; a first open that fails with another error fails its call with the mapped error, and the next call opens', async () => {
    config.load({ sources: [testTool.source({ WIDECOLUMN_LAZY_FAKE_TIMEOUT_MS: 'slow' })] });
    const lazy = LazyFake.createLazy().configure(LazyFakeConfig).attach();
    await assert.rejects(new WidecolumnHost().connect(), ConfigLoadError);
    assert.equal(lazy.isConnected, false);
    await widecolumnsReset();
    // A failed first open fails that call with the mapped error; the next call tries again.
    config.load({ sources: [testTool.source()] });
    const flaky = FakeDatabase.create('flaky').configure({}).attach();
    flaky.failOpen = fakeLibraryError('other', 'refused');
    const again = new WidecolumnHost();
    await again.connect();
    const error = await testTool.rejectionOf(flaky.find('profiles', 'k1'));
    assert.ok(error instanceof WidecolumnDatabaseError);
    flaky.failOpen = undefined;
    await flaky.find('profiles', 'k1');
    assert.equal(flaky.isConnected, true);
    await again.close();
  });

  test('[widecolumn-t135] eager opens at start, WIDECOLUMN_EAGER wins; the memory database is eager unless eager: false, and its native throws not-open while closed', async () => {
    config.load({ sources: [testTool.source()] });
    const eager = FakeDatabase.create('eager').configure({ eager: true }).attach();
    const lazy = FakeDatabase.create('lazy').configure({}).attach();
    const memory = WidecolumnMemory.create('memory').configure({}).attach();
    const quiet = WidecolumnMemory.create('quiet').configure({ eager: false }).attach();
    const host = new WidecolumnHost();
    await host.connect();
    testMatch.same(
      [eager.isConnected, lazy.isConnected, memory.isConnected, quiet.isConnected],
      [true, false, true, false],
    );
    assert.equal(
      testTool.codeOf(() => quiet.native),
      'leyyo.widecolumn.not-open',
    );
    await quiet.createTable('users', ['profile']);
    assert.equal(quiet.native.has('users'), true);
    await host.close();
    assert.equal(
      testTool.codeOf(() => memory.native),
      'leyyo.widecolumn.not-open',
    );
    await widecolumnsReset();
    config.load({ sources: [testTool.source({ WIDECOLUMN_EAGER: 'false' })] });
    const forced = FakeDatabase.create('eager').configure({ eager: true }).attach();
    const held = WidecolumnMemory.create('memory').configure({}).attach();
    const off = new WidecolumnHost();
    await off.connect();
    testMatch.same([forced.isConnected, held.isConnected], [false, false]);
    await off.close();
    await widecolumnsReset();
    config.load({ sources: [testTool.source({ WIDECOLUMN_EAGER: 'true' })] });
    const every = FakeDatabase.create('lazy').configure({ eager: false }).attach();
    const lazyConfig = LazyFake.createLazy('keyed').configure(LazyFakeConfig).attach();
    const on = new WidecolumnHost();
    await on.connect();
    testMatch.same([every.isConnected, lazyConfig.isConnected], [true, true]);
    await on.close();
    await widecolumnsReset();
    // The connection's own key, `WIDECOLUMN_LAZY_FAKE_EAGER`, opens it without the area key.
    config.load({ sources: [testTool.source({ WIDECOLUMN_LAZY_FAKE_EAGER: 'true' })] });
    const own = LazyFake.createLazy().configure(LazyFakeConfig).attach();
    const keyed = new WidecolumnHost();
    await keyed.connect();
    assert.equal(own.isConnected, true);
    await keyed.close();
  });
});

/** Back to a process without connections or config, between the steps of one test. */
async function widecolumnsReset(): Promise<void> {
  connections.$testReset();
  widecolumns.$testReset();
  config.$testReset();
  await testResets.$testRun();
}
