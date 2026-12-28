import {
  Config,
  Field,
  Sealed,
  Secret,
  TransportInsecureConfig,
  type TransportInsecure,
} from '@leyyo/core';
import type { BasicAuthProvider, BasicCredentials, TokenProvider } from '@leyyo/http';
import type { WidecolumnOptions } from '@leyyo/widecolumn';
import { FQN } from '../leyyo/namespace.ts';

/** The FQN of `WidecolumnHbaseConfig`, its token in `.configure(...)`. */
export const WIDECOLUMN_HBASE_CONFIG = FQN.of('WidecolumnHbaseConfig');

/**
 * The options of an HBase connection as its config carries them: the REST server, the namespace
 * and the user of Basic auth. A token, credentials read late and headers only the options give
 * (`WidecolumnHbaseOptions`).
 */
export interface WidecolumnHbaseConf extends WidecolumnOptions {
  /** The address of the HBase REST server: `https://hbase-rest:8443` (`http://` on loopback). */
  readonly url: string;
  /** The namespace of the tables; `default` when missing. */
  readonly namespace?: string | undefined;
  /** The user of Basic auth; none when missing. */
  readonly user?: string | undefined;
  /** The password of Basic auth. */
  readonly password?: string | undefined;
  /**
   * The exception from the transport policy of `@leyyo/core` (common-1660), given to the
   * `HttpClient`: off loopback the `url` must be `https://` unless the connection has
   * `insecure: { reason }`. The reason is required in `staging` and `production`.
   */
  readonly insecure?: TransportInsecure | undefined;
}

/** The options of an HBase connection: those of the config, and what only code can give. */
export interface WidecolumnHbaseOptions extends WidecolumnHbaseConf {
  /** Gives the bearer token of every request, when the server takes one; not with Basic auth. */
  readonly tokenProvider?: TokenProvider | undefined;
  /**
   * The credentials of Basic auth, or a function that gives them for every request; instead of
   * `user` and `password`, and it wins over them.
   */
  readonly basicAuth?: BasicCredentials | BasicAuthProvider | undefined;
  /** Headers of every request; never `Authorization`. */
  readonly headers?: Readonly<Record<string, string>> | undefined;
}

/**
 * The config of an HBase connection, `WIDECOLUMN_HBASE_*`, read only when a connection uses it
 * (`.configure(WIDECOLUMN_HBASE_CONFIG)`). The REST server has no client library reading the
 * environment, so there are no aliases.
 */
@Config(WIDECOLUMN_HBASE_CONFIG, { prefix: 'WIDECOLUMN_HBASE', onDemand: true })
export class WidecolumnHbaseConfig implements WidecolumnHbaseConf {
  /** `WIDECOLUMN_HBASE_URL`: the address of the REST server. */
  @Field('leyyo.core.PlainText')
  @Sealed()
  url!: string;
  /** `WIDECOLUMN_HBASE_NAMESPACE`: the namespace of the tables; `default` when missing. */
  @Field('leyyo.core.PlainText | undefined')
  @Sealed()
  namespace: string | undefined;
  /** `WIDECOLUMN_HBASE_USER`: the user of Basic auth; none when missing. */
  @Field('leyyo.core.PlainText | undefined')
  @Sealed()
  user: string | undefined;
  /** `WIDECOLUMN_HBASE_PASSWORD`: the password of Basic auth. */
  @Field('leyyo.core.PlainText | undefined')
  @Secret()
  @Sealed()
  password: string | undefined;
  /** `WIDECOLUMN_HBASE_INSECURE_REASON`: the exception from the transport policy, with its reason. */
  @Field(TransportInsecureConfig)
  @Sealed()
  insecure!: TransportInsecureConfig;
  /** `WIDECOLUMN_HBASE_TIMEOUT_MS`: how long one request may take; the limit of the http-client provider when missing or `0`. */
  @Field('leyyo.core.Integer | undefined')
  timeoutMs: number | undefined;
  /**
   * `WIDECOLUMN_HBASE_MAX_SCAN_ROWS`: the most rows one scan reads (a larger `limit` is lowered
   * to it); 100 000 when missing, no limit with `0`.
   */
  @Field('leyyo.core.Integer | undefined')
  maxScanRows: number | undefined;
  /**
   * `WIDECOLUMN_HBASE_EAGER`: the connection opens at start; off when missing (it opens on its first
   * call). `WIDECOLUMN_EAGER` wins over it.
   */
  @Field('boolean | undefined')
  eager: boolean | undefined;
}
