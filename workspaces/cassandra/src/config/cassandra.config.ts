import { Config, Field, Sealed, Secret } from '@leyyo/core';
import type { WidecolumnOptions } from '@leyyo/widecolumn';

/** The FQN of `WidecolumnCassandraConfig`, its token in `.configure(...)`. */
export const WIDECOLUMN_CASSANDRA_CONFIG = 'leyyo.widecolumn.cassandra.WidecolumnCassandraConfig';

/**
 * The options of a Cassandra connection. The other options of cassandra-driver (TLS, policies,
 * pooling, an `authProvider` of its own) go to `.native(...)`.
 */
export interface WidecolumnCassandraOptions extends WidecolumnOptions {
  /** The nodes to reach first, each `host` or `host:port` (`9042` when missing). */
  readonly contactPoints: readonly string[];
  /** The data center of the nodes the driver talks to, e.g. `datacenter1`. */
  readonly localDataCenter: string;
  /** The keyspace the tables of the connection live in. */
  readonly keyspace: string;
  /** The user; no login when missing. */
  readonly user?: string | undefined;
  /** The password of the user. */
  readonly password?: string | undefined;
  /**
   * The most rows `execute` reads, page by page; a larger result fails with
   * `WidecolumnQueryError`. `WIDECOLUMN_CASSANDRA_EXECUTE_MAX_ROWS` (100 000) when missing, no
   * limit with `0`.
   */
  readonly executeMaxRows?: number | undefined;
}

/**
 * The config of a Cassandra connection, `WIDECOLUMN_CASSANDRA_*`, read only when a connection uses
 * it (`.configure(WIDECOLUMN_CASSANDRA_CONFIG)`). cassandra-driver reads no environment variable,
 * so there are no aliases.
 */
@Config(WIDECOLUMN_CASSANDRA_CONFIG, { prefix: 'WIDECOLUMN_CASSANDRA', onDemand: true })
export class WidecolumnCassandraConfig implements WidecolumnCassandraOptions {
  /** `WIDECOLUMN_CASSANDRA_CONTACT_POINTS`: the nodes to reach first, `;`-separated. */
  @Field('List<leyyo.core.PlainText>') @Sealed() contactPoints!: string[];
  /** `WIDECOLUMN_CASSANDRA_LOCAL_DATA_CENTER`: the data center the driver talks to. */
  @Field('leyyo.core.PlainText') @Sealed() localDataCenter!: string;
  /** `WIDECOLUMN_CASSANDRA_KEYSPACE`: the keyspace of the tables. */
  @Field('leyyo.core.PlainText') @Sealed() keyspace!: string;
  /** `WIDECOLUMN_CASSANDRA_USER`: the user; no login when missing. */
  @Field('leyyo.core.PlainText | undefined') @Sealed() user: string | undefined;
  /** `WIDECOLUMN_CASSANDRA_PASSWORD`: the password of the user. */
  @Field('leyyo.core.PlainText | undefined') @Secret() @Sealed() password: string | undefined;
  /** `WIDECOLUMN_CASSANDRA_TIMEOUT_MS`: how long one request may take (the driver's `readTimeout`); the driver's 12 s when missing, no limit with `0`. */
  @Field('leyyo.core.Integer | undefined') timeoutMs: number | undefined;
  /**
   * `WIDECOLUMN_CASSANDRA_EXECUTE_MAX_ROWS`: the most rows `execute` reads, page by page; a larger
   * result fails; 100 000 when missing, no limit with `0`.
   */
  @Field('leyyo.core.Integer | undefined') executeMaxRows: number | undefined;
  /**
   * `WIDECOLUMN_CASSANDRA_EAGER`: the connection opens at start; off when missing (it opens on its first
   * call). `WIDECOLUMN_EAGER` wins over it.
   */
  @Field('boolean | undefined') eager: boolean | undefined;
}
