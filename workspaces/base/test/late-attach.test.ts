import { afterEach, describe, test } from 'vitest';
import { strict as assert } from 'node:assert';
import {
  type BaseError,
  config,
  connections,
  Injectable,
  OnBootstrap,
  OnReady,
  testResets,
} from '@leyyo/core';
import { testMatch, testTool } from '@leyyo/core/testing';
import { WidecolumnHost, WidecolumnUnavailableError, widecolumns } from '@leyyo/widecolumn';
import { FakeDatabase } from './fake.ts';

afterEach(async () => {
  connections.$testReset();
  widecolumns.$testReset();
  config.$testReset();
  await testResets.$testRun();
});

/** What the application's hooks of a test do; set by the test before the start. */
const steps: { bootstrap: () => Promise<void> | void; ready: () => Promise<void> | void } = {
  bootstrap: () => undefined,
  ready: () => undefined,
};

/** An application class whose bootstrap hook runs after `WidecolumnHost` took its list. */
@Injectable()
class AppSetup {
  @OnBootstrap({ after: [WidecolumnHost] })
  async attach(): Promise<void> {
    await steps.bootstrap();
  }

  @OnReady()
  async use(): Promise<void> {
    await steps.ready();
  }
}

function load(env: Record<string, string> = {}): void {
  config.load({ sources: [testTool.source(env, 'env')] });
}

describe('connections attached after the host took its list (record-39)', () => {
  test('[widecolumn-t195] a connection attached in a bootstrap hook after the host is opened when eager, known to connections and health-checked', async () => {
    const infra = testTool.infra();
    load();
    let eager: FakeDatabase | undefined;
    let cold: FakeDatabase | undefined;
    let wasOpenAtReady: boolean | undefined;
    steps.bootstrap = () => {
      eager = FakeDatabase.create('late').configure({ eager: true }).attach();
      cold = FakeDatabase.create('cold').configure({ eager: false }).attach();
    };
    steps.ready = () => {
      wasOpenAtReady = eager?.isConnected;
    };
    const lifecycle = testTool.lifecycle([WidecolumnHost, AppSetup]);
    await lifecycle.start();
    try {
      assert.equal(wasOpenAtReady, true);
      assert.ok(infra.checks.has('widecolumn-late'));
      assert.ok(infra.checks.has('widecolumn-cold'));
      // The one left for its first use is known, idle, and opens through its connection.
      assert.equal(cold?.isConnected, false);
      const connection = connections.find('widecolumn', 'cold');
      assert.equal(connection?.isIdle, true);
      await connection.ensureOpen();
      assert.equal(cold.isConnected, true);
    } finally {
      await lifecycle.stop();
    }
  });

  test('[widecolumn-t196] an eager connection attached in a bootstrap hook that cannot open fails the start in connectLate', async () => {
    load({ CONNECTIONS_START_TRIES: '1' });
    steps.bootstrap = () => {
      const late = FakeDatabase.create('late').configure({ eager: true }).attach();
      late.failOpen = new WidecolumnUnavailableError({
        connection: 'late',
        driver: 'fake',
        op: 'connect',
      });
    };
    steps.ready = () => undefined;
    const lifecycle = testTool.lifecycle([WidecolumnHost, AppSetup]);
    const error = (await testTool.rejectionOf(lifecycle.start())) as BaseError;
    testMatch.like(error.params, { target: 'WidecolumnHost', member: 'connectLate' });
    assert.ok(error.$causes[0] instanceof WidecolumnUnavailableError, String(error.$causes[0]));
    assert.equal(lifecycle.state, 'failed');
  });

  test('[widecolumn-t197] the shutdown closes a connection attached late, and one attached after it is not opened', async () => {
    load();
    let late: FakeDatabase | undefined;
    steps.bootstrap = () => {
      late = FakeDatabase.create('late').configure({ eager: true }).attach();
    };
    steps.ready = () => undefined;
    const lifecycle = testTool.lifecycle([WidecolumnHost, AppSetup]);
    await lifecycle.start();
    // Attached while the application runs: opened at once when eager.
    const runtime = FakeDatabase.create('runtime').configure({ eager: true }).attach();
    await testTool.until(() => runtime.isConnected);
    assert.equal(late?.isConnected, true);
    await lifecycle.stop();
    assert.equal(late.isConnected, false);
    assert.equal(runtime.isConnected, false);
    const after = FakeDatabase.create('after').configure({ eager: true }).attach();
    await testTool.flush();
    assert.equal(after.isConnected, false);
    assert.equal(connections.find('widecolumn', 'after'), undefined);
  });
});
