import { afterEach, describe, test } from 'vitest';
import { strict as assert } from 'node:assert';
import { Config, config, connections, Field, testResets, type HookSet } from '@leyyo/core';
import { testMatch, testTool } from '@leyyo/core/testing';
import {
  WidecolumnConnectionScopeItems,
  WidecolumnHost,
  WidecolumnSetup,
  widecolumns,
  type WidecolumnConnectionScope,
  type WidecolumnHook,
  type WidecolumnOptions,
  type WidecolumnSettings,
} from '@leyyo/widecolumn';
import { WidecolumnMemory } from '@leyyo/widecolumn/testing';
import en from '../src/assets/i18n/en.json' with { type: 'json' };

afterEach(async () => {
  connections.$testReset();
  widecolumns.$testReset();
  config.$testReset();
  await testResets.$testRun();
});

@Config('widecolumn.test.ScopedMemoryConfig', {
  prefix: 'WIDECOLUMN_SCOPED_MEMORY',
  onDemand: true,
})
class ScopedMemoryConfig implements WidecolumnOptions {
  @Field('leyyo.core.Integer')
  timeoutMs!: number;
}

/**
 * A memory database with a config whose options ask for a client per request, as a driver that
 * turns its config's values (`toOptions`) might.
 */
class ScopedMemory extends WidecolumnMemory {
  static scoped(
    name?: string,
  ): WidecolumnSetup<ScopedMemory, WidecolumnOptions, ScopedMemoryConfig> {
    return new WidecolumnSetup<ScopedMemory, WidecolumnOptions, ScopedMemoryConfig>(
      name,
      (settings, n, _library, hooks) => new ScopedMemory(n, settings, hooks),
      ScopedMemoryConfig,
    );
  }

  protected constructor(
    name: string,
    settings: WidecolumnSettings<WidecolumnOptions, ScopedMemoryConfig>,
    hooks: HookSet<WidecolumnHook> | undefined,
  ) {
    super(name, settings, hooks);
  }

  protected override toOptions(values: WidecolumnOptions): WidecolumnOptions {
    return { timeoutMs: values.timeoutMs, connectionScope: 'request' };
  }
}

/** A memory database that opens a client per request, as an edge driver would. */
class EdgeMemory extends WidecolumnMemory {
  static edge(name?: string): WidecolumnSetup<EdgeMemory, WidecolumnOptions> {
    return new WidecolumnSetup<EdgeMemory, WidecolumnOptions>(
      name,
      (settings, n, _library, hooks) => new EdgeMemory(n, settings, hooks),
      undefined,
    );
  }

  protected override get connectionScopes(): readonly WidecolumnConnectionScope[] {
    return ['process', 'request'];
  }
}

describe('connection scope', () => {
  test('[widecolumn-t139] a connection runs for the process; a driver without request refuses it at attach, or at start from a config; the lazy open stays', async () => {
    config.load({ sources: [testTool.source()] });
    const main = WidecolumnMemory.create('main').configure({}).attach();
    const given = WidecolumnMemory.create('given')
      .configure({ connectionScope: 'process', eager: false })
      .attach();
    assert.equal(main.connectionScope, 'process');
    assert.equal(given.connectionScope, 'process');
    // The scope does not change when a connection opens (dsr.3.8): read at start, opened on use.
    const host = new WidecolumnHost();
    await host.connect();
    assert.equal(main.isConnected, true);
    assert.equal(given.isConnected, false);
    await given.ping();
    assert.equal(given.isConnected, true);
    await host.close();
    assert.equal(
      testTool.codeOf(() =>
        WidecolumnMemory.create('edge').configure({ connectionScope: 'request' }).attach(),
      ),
      'leyyo.widecolumn.unsupported-scope',
    );

    connections.$testReset();
    widecolumns.$testReset();
    config.$testReset();
    ScopedMemory.scoped().configure(ScopedMemoryConfig).attach();
    config.load({ sources: [testTool.source({ WIDECOLUMN_SCOPED_MEMORY_TIMEOUT_MS: '1000' })] });
    assert.equal(
      await testTool.rejectionCodeOf(new WidecolumnHost().connect()),
      'leyyo.widecolumn.unsupported-scope',
    );
  });

  test('[widecolumn-t140] a driver that runs per request takes the request scope; every scope has a text', async () => {
    config.load({ sources: [testTool.source()] });
    const edge = EdgeMemory.edge('edge').configure({ connectionScope: 'request' }).attach();
    assert.equal(edge.connectionScope, 'request');
    const host = new WidecolumnHost();
    await host.connect();
    // Never eager with the request scope, not even on a driver that is by default (memory).
    assert.equal(edge.isConnected, false);
    await edge.ping();
    assert.equal(edge.isConnected, true);
    await host.close();

    // `eager: true` is refused at attach, `WIDECOLUMN_EAGER` at start.
    assert.equal(
      testTool.codeOf(() =>
        EdgeMemory.edge('eager').configure({ connectionScope: 'request', eager: true }).attach(),
      ),
      'leyyo.widecolumn.eager-request',
    );
    connections.$testReset();
    widecolumns.$testReset();
    config.$testReset();
    EdgeMemory.edge('edge').configure({ connectionScope: 'request' }).attach();
    config.load({ sources: [testTool.source({ WIDECOLUMN_EAGER: 'true' }, 'env')] });
    assert.equal(
      await testTool.rejectionCodeOf(new WidecolumnHost().connect()),
      'leyyo.widecolumn.eager-request',
    );

    const texts = (en as Record<string, Record<string, string> | undefined>)[
      'leyyo.widecolumn.WidecolumnConnectionScope'
    ];
    testMatch.same(Object.keys(texts ?? {}).sort(), [...WidecolumnConnectionScopeItems].sort());
  });
});
