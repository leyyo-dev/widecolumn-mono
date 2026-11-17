import { Alias, Config, Field, Sealed } from '@leyyo/core';
import type { WidecolumnOptions } from '@leyyo/widecolumn';

/** The FQN of `WidecolumnBigtableConfig`, its token in `.configure(...)`. */
export const WIDECOLUMN_BIGTABLE_CONFIG = 'leyyo.widecolumn.bigtable.WidecolumnBigtableConfig';

/**
 * The options of a Bigtable connection. How to log in (`credentials`, `keyFilename`) and the other
 * options of the client go to `.native(...)`; without them the client takes Application Default
 * Credentials.
 */
export interface WidecolumnBigtableOptions extends WidecolumnOptions {
  /** The Google Cloud project; the one of the credentials when missing. */
  readonly projectId?: string | undefined;
  /** The Bigtable instance the tables live in. */
  readonly instanceId: string;
  /** The app profile of the requests; the instance's default when missing. */
  readonly appProfileId?: string | undefined;
  /** Another endpoint, e.g. the emulator's `localhost:8086`; Google's when missing. */
  readonly apiEndpoint?: string | undefined;
}

/**
 * The config of a Bigtable connection, `WIDECOLUMN_BIGTABLE_*`, read only when a connection uses it
 * (`.configure(WIDECOLUMN_BIGTABLE_CONFIG)`). The variables the Google library reads itself are
 * aliases: `GOOGLE_CLOUD_PROJECT` and `BIGTABLE_EMULATOR_HOST`.
 */
@Config(WIDECOLUMN_BIGTABLE_CONFIG, { prefix: 'WIDECOLUMN_BIGTABLE', onDemand: true })
export class WidecolumnBigtableConfig implements WidecolumnBigtableOptions {
  /** `WIDECOLUMN_BIGTABLE_PROJECT_ID`, else `GOOGLE_CLOUD_PROJECT`: the Google Cloud project. */
  @Field('leyyo.core.PlainText | undefined') @Alias('GOOGLE_CLOUD_PROJECT') @Sealed() projectId:
    string | undefined;
  /** `WIDECOLUMN_BIGTABLE_INSTANCE_ID`: the Bigtable instance. */
  @Field('leyyo.core.PlainText') @Sealed() instanceId!: string;
  /** `WIDECOLUMN_BIGTABLE_APP_PROFILE_ID`: the app profile; the instance's default when missing. */
  @Field('leyyo.core.PlainText | undefined') @Sealed() appProfileId: string | undefined;
  /** `WIDECOLUMN_BIGTABLE_API_ENDPOINT`, else `BIGTABLE_EMULATOR_HOST`: another endpoint. */
  @Field('leyyo.core.PlainText | undefined')
  @Alias('BIGTABLE_EMULATOR_HOST')
  @Sealed()
  apiEndpoint: string | undefined;
  /** `WIDECOLUMN_BIGTABLE_TIMEOUT_MS`: how long one operation may take; 5 minutes when missing, no limit with `0`. */
  @Field('leyyo.core.Integer | undefined') timeoutMs: number | undefined;
  /**
   * `WIDECOLUMN_BIGTABLE_MAX_SCAN_ROWS`: the most rows one scan reads (a larger `limit` is lowered
   * to it); 100 000 when missing, no limit with `0`.
   */
  @Field('leyyo.core.Integer | undefined') maxScanRows: number | undefined;
}
