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
}

/**
 * The config of a Cassandra connection, `WIDECOLUMN_CASSANDRA_*`, read only when a connection uses
 * it (`.configure(WIDECOLUMN_CASSANDRA_CONFIG)`). cassandra-driver reads no environment variable,
 * so there are no aliases.
 */
@Config(WIDECOLUMN_CASSANDRA_CONFIG, { prefix: 'WIDECOLUMN_CASSANDRA', onDemand: true })
export class WidecolumnCassandraConfig implements WidecolumnCassandraOptions {
  /** `WIDECOLUMN_CASSANDRA_CONTACT_POINTS`: the nodes to reach first, `;`-separated. */
  @Field('List<text>') @Sealed() contactPoints!: string[];
  /** `WIDECOLUMN_CASSANDRA_LOCAL_DATA_CENTER`: the data center the driver talks to. */
  @Field('text') @Sealed() localDataCenter!: string;
  /** `WIDECOLUMN_CASSANDRA_KEYSPACE`: the keyspace of the tables. */
  @Field('text') @Sealed() keyspace!: string;
  /** `WIDECOLUMN_CASSANDRA_USER`: the user; no login when missing. */
  @Field('text | undefined') @Sealed() user: string | undefined;
  /** `WIDECOLUMN_CASSANDRA_PASSWORD`: the password of the user. */
  @Field('text | undefined') @Secret() @Sealed() password: string | undefined;
  /** `WIDECOLUMN_CASSANDRA_TIMEOUT_MS`: how long one operation may take; no limit when missing. */
  @Field('integer | undefined') timeoutMs: number | undefined;
}
