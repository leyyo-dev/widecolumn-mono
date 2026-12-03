import { Config, Field } from '@leyyo/core';

/** The FQN of `WidecolumnMigrateConfig`. */
export const WIDECOLUMN_MIGRATE_CONFIG = 'leyyo.widecolumn.migrate.WidecolumnMigrateConfig';

/** The FQN of `WidecolumnSeedConfig`. */
export const WIDECOLUMN_SEED_CONFIG = 'leyyo.widecolumn.migrate.WidecolumnSeedConfig';

/** Whether the migrations of the wide column databases run at start, `WIDECOLUMN_MIGRATE_*`. */
@Config(WIDECOLUMN_MIGRATE_CONFIG, { prefix: 'WIDECOLUMN_MIGRATE' })
export class WidecolumnMigrateConfig {
  /**
   * `WIDECOLUMN_MIGRATE_ON_START` (`leyyo start --migrate`): applies the pending migrations of every
   * attached wide column connection at bootstrap, once it is open and before anything serves.
   */
  @Field('boolean')
  onStart = false;
}

/** Whether the seeds of the wide column databases run at start, `WIDECOLUMN_SEED_*`. */
@Config(WIDECOLUMN_SEED_CONFIG, { prefix: 'WIDECOLUMN_SEED' })
export class WidecolumnSeedConfig {
  /**
   * `WIDECOLUMN_SEED_ON_START` (`leyyo start --seed`): applies the pending seeds of `DEPLOY_ENV` on
   * every attached wide column connection at the end of bootstrap, after the migrations, before
   * anything serves.
   */
  @Field('boolean')
  onStart = false;
}
