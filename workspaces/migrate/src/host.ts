import { config, developerWarnings, Injectable, logger, OnBootstrap, tasks } from '@leyyo/core';
import { migrateHooks } from '@leyyo/migrate';
import { WidecolumnHost, widecolumns, type WidecolumnBase } from '@leyyo/widecolumn';
import { widecolumnMigrate } from './area.ts';
import { WidecolumnMigrateConfig, WidecolumnSeedConfig } from './config.ts';

/** The longest timeout a Node.js timer takes: the hooks wait as long as the steps take. */
const MAX_TIMER_MS = 2_147_483_647;

const log = logger.named('leyyo.widecolumn-migrate.WidecolumnLateSources');

/**
 * Says which connections missed a pass of the start: the migrations and the seeds run once each, at
 * bootstrap, over the connections attached by then, and one attached after a pass (inside a later
 * hook, or while the application runs) gets none of it. Nothing runs for it here; it is warned of,
 * once per connection (`leyyo.widecolumn.migrate.late-source`, record-39).
 */
class WidecolumnLateSources {
  /** Whether the migrate pass of this start ran. */
  private _isMigrated = false;
  /** Whether the seed pass of this start ran. */
  private _isSeeded = false;

  /**
   * A start begins: no pass ran yet, and the pool tells of every connection attached from now on
   * (`observe` of its watch, after `WidecolumnHost` took it). `WidecolumnHost` ends it as it stops.
   */
  begin(): void {
    this._isMigrated = false;
    this._isSeeded = false;
    widecolumns.$leyyo.watch.observe(this._warn, (e) => {
      log.error('The warning of a wide-column connection attached after the start failed', e);
    });
  }

  /** The migrate pass ran: a connection attached from now on gets no migrations by itself. */
  migrated(): void {
    this._isMigrated = true;
  }

  /** The seed pass ran: a connection attached from now on gets no seeds by itself. */
  seeded(): void {
    this._isSeeded = true;
  }

  /**
   * Says once per connection which steps of the start one attached after their pass did not get;
   * nothing is run and nothing is opened for it. A field, so the same function observes once
   * however often the host starts.
   */
  private readonly _warn = (connection: WidecolumnBase): void => {
    const skipped = [
      ...(this._isMigrated && config.get(WidecolumnMigrateConfig).onStart ? ['migrations'] : []),
      ...(this._isSeeded && config.get(WidecolumnSeedConfig).onStart ? ['seeds'] : []),
    ];
    if (skipped.length === 0) {
      // Its pass is still to come, or nothing runs at start (the check alone is not worth it).
      return;
    }
    developerWarnings.warn(
      'leyyo.widecolumn.migrate.late-source',
      `The wide-column connection ${connection.name} (${connection.tech}) was attached after the start ran its ${skipped.join(' and ')}: they did not run for it`,
      {
        connection: connection.name,
        driver: connection.tech,
        skipped,
        hint: 'The steps of the start (WIDECOLUMN_MIGRATE_ON_START, WIDECOLUMN_SEED_ON_START) run once, at bootstrap, for the connections attached by then; one attached after a pass gets none of it, and nothing counted its pending steps: that needs its history, so an open connection.',
        fix: `Call await widecolumnMigrate.migrate(['--${connection.tech}', '${connection.name}']) (and widecolumnMigrate.seed with the same arguments) after the attach, or attach it before the start runs the steps (@OnBootstrap({ before: [WidecolumnHost] })).`,
      },
    );
  };
}

const widecolumnLateSources = new WidecolumnLateSources();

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
   * against the history otherwise. One pass: a connection attached after it gets no migrations in
   * this start, and a developer warning says so (`leyyo.widecolumn.migrate.late-source`).
   */
  @OnBootstrap({ after: [WidecolumnHost], timeoutMs: MAX_TIMER_MS })
  async migrate(): Promise<void> {
    if (tasks.isTask) {
      return;
    }
    widecolumnLateSources.begin();
    const options = config.get(WidecolumnMigrateConfig);
    if (options.onStart) {
      await widecolumnMigrate.migrate();
    } else if (options.shouldCheck) {
      await widecolumnMigrate.check();
    }
    widecolumnLateSources.migrated();
  }
}

/**
 * Applies the seeds of `DEPLOY_ENV` at the end of bootstrap when `WIDECOLUMN_SEED_ON_START` is on:
 * after the migrations and every other bootstrap hook (but the seeds of the other areas), before the
 * ready stage. A run of `leyyo run` skips it. Joins the application when the package is imported.
 */
@Injectable()
export class WidecolumnSeedHost {
  /**
   * Applies the pending seeds of every attached connection, when asked to. One pass: a connection
   * attached after it gets no seeds, and the same developer warning says so.
   */
  @OnBootstrap(migrateHooks.seedHook(() => WidecolumnSeedHost, MAX_TIMER_MS))
  async seed(): Promise<void> {
    if (tasks.isTask) {
      return;
    }
    if (config.get(WidecolumnSeedConfig).onStart) {
      await widecolumnMigrate.seed();
    }
    widecolumnLateSources.seeded();
  }
}
