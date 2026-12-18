import { config, Injectable, OnBootstrap, tasks } from '@leyyo/core';
import { migrateHooks } from '@leyyo/migrate';
import { WidecolumnHost } from '@leyyo/widecolumn';
import { widecolumnMigrate } from './area.ts';
import { WidecolumnMigrateConfig, WidecolumnSeedConfig } from './config.ts';

/** The longest timeout a Node.js timer takes: the hooks wait as long as the steps take. */
const MAX_TIMER_MS = 2_147_483_647;

/**
 * Applies the migrations at bootstrap when `WIDECOLUMN_MIGRATE_ON_START` is on: after
 * `WidecolumnHost` opened the connections, before the ready stage. With it off, it checks them
 * instead (`WIDECOLUMN_MIGRATE_SHOULD_CHECK`, on by default): a step the history has and the code
 * does not is a warning, so a pod of an older image says its schema is ahead of it. A run of
 * `leyyo run` skips both.
 * Joins the application when the package is imported.
 */
@Injectable()
export class WidecolumnMigrateHost {
  /**
   * Applies the pending migrations of every attached connection, when asked to; checks them
   * against the history otherwise.
   */
  @OnBootstrap({ after: [WidecolumnHost], timeoutMs: MAX_TIMER_MS })
  async migrate(): Promise<void> {
    if (tasks.isTask) {
      return;
    }
    const options = config.get(WidecolumnMigrateConfig);
    if (options.onStart) {
      await widecolumnMigrate.migrate();
    } else if (options.shouldCheck) {
      await widecolumnMigrate.check();
    }
  }
}

/**
 * Applies the seeds of `DEPLOY_ENV` at the end of bootstrap when `WIDECOLUMN_SEED_ON_START` is on:
 * after the migrations and every other bootstrap hook (but the seeds of the other areas), before the
 * ready stage. A run of `leyyo run` skips it. Joins the application when the package is imported.
 */
@Injectable()
export class WidecolumnSeedHost {
  /** Applies the pending seeds of every attached connection, when asked to. */
  @OnBootstrap(migrateHooks.seedHook(() => WidecolumnSeedHost, MAX_TIMER_MS))
  async seed(): Promise<void> {
    if (!tasks.isTask && config.get(WidecolumnSeedConfig).onStart) {
      await widecolumnMigrate.seed();
    }
  }
}
