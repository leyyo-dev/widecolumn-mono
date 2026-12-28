import {
  Alias,
  Config,
  Field,
  Sealed,
  TransportInsecureConfig,
  type TransportInsecure,
} from '@leyyo/core';
import type { WidecolumnOptions } from '@leyyo/widecolumn';
import { gcpCredentials, type GcpCredentialsOptions } from '@leyyo/cloud-gcp';
import { FQN } from '../leyyo/namespace.ts';

/** The FQN of `WidecolumnBigtableConfig`, its token in `.configure(...)`. */
export const WIDECOLUMN_BIGTABLE_CONFIG = FQN.of('WidecolumnBigtableConfig');

/**
 * The options of a Bigtable connection: the project and the credentials of `@leyyo/cloud-gcp` (a
 * key or federation JSON, a service account to act as; Application Default Credentials without
 * them), and those of Bigtable. A login of `.native(...)` (`authClient`, `credentials`,
 * `keyFilename`) wins; the other options of the client go there too.
 */
export interface WidecolumnBigtableOptions extends WidecolumnOptions, GcpCredentialsOptions {
  /** The Bigtable instance the tables live in. */
  readonly instanceId: string;
  /** The app profile of the requests; the instance's default when missing. */
  readonly appProfileId?: string | undefined;
  /**
   * Another endpoint, e.g. the emulator's `localhost:8086`; Google's when missing. The library
   * talks to another endpoint without TLS, so off loopback it needs `insecure`.
   */
  readonly apiEndpoint?: string | undefined;
  /**
   * The exception from the transport policy of `@leyyo/core` (common-1660): another endpoint
   * (`apiEndpoint`, `BIGTABLE_EMULATOR_HOST`) gets no TLS from the library, so off loopback it is
   * refused unless the connection has `insecure: { reason }`. The reason is required in
   * `staging` and `production`.
   */
  readonly insecure?: TransportInsecure | undefined;
}

/**
 * The config of a Bigtable connection, `WIDECOLUMN_BIGTABLE_*`, read only when a connection uses it
 * (`.configure(WIDECOLUMN_BIGTABLE_CONFIG)`). The variables the Google library reads itself are
 * aliases: `GOOGLE_CLOUD_PROJECT` and `BIGTABLE_EMULATOR_HOST`. The credential fields come from
 * `@leyyo/cloud-gcp` (`WIDECOLUMN_BIGTABLE_PROJECT_ID` or `GOOGLE_CLOUD_PROJECT`,
 * `_CREDENTIALS_JSON`, `_IMPERSONATE_SERVICE_ACCOUNT`).
 */
@Config(WIDECOLUMN_BIGTABLE_CONFIG, { prefix: 'WIDECOLUMN_BIGTABLE', onDemand: true })
export class WidecolumnBigtableConfig
  extends gcpCredentials.fieldsOf(Object)
  implements WidecolumnBigtableOptions
{
  /** `WIDECOLUMN_BIGTABLE_INSTANCE_ID`: the Bigtable instance. */
  @Field('leyyo.core.PlainText')
  @Sealed()
  instanceId!: string;
  /** `WIDECOLUMN_BIGTABLE_APP_PROFILE_ID`: the app profile; the instance's default when missing. */
  @Field('leyyo.core.PlainText | undefined')
  @Sealed()
  appProfileId: string | undefined;
  /** `WIDECOLUMN_BIGTABLE_API_ENDPOINT`, else `BIGTABLE_EMULATOR_HOST`: another endpoint. */
  @Field('leyyo.core.PlainText | undefined')
  @Alias('BIGTABLE_EMULATOR_HOST')
  @Sealed()
  apiEndpoint: string | undefined;
  /** `WIDECOLUMN_BIGTABLE_INSECURE_REASON`: the exception from the transport policy, with its reason. */
  @Field(TransportInsecureConfig)
  @Sealed()
  insecure!: TransportInsecureConfig;
  /** `WIDECOLUMN_BIGTABLE_TIMEOUT_MS`: how long one operation may take; 5 minutes when missing, no limit with `0`. */
  @Field('leyyo.core.Integer | undefined')
  timeoutMs: number | undefined;
  /**
   * `WIDECOLUMN_BIGTABLE_MAX_SCAN_ROWS`: the most rows one scan reads (a larger `limit` is lowered
   * to it); 100 000 when missing, no limit with `0`.
   */
  @Field('leyyo.core.Integer | undefined')
  maxScanRows: number | undefined;
  /**
   * `WIDECOLUMN_BIGTABLE_EAGER`: the connection opens at start; off when missing (it opens on its first
   * call). `WIDECOLUMN_EAGER` wins over it.
   */
  @Field('boolean | undefined')
  eager: boolean | undefined;
}
