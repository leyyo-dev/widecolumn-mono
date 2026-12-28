import { Config, Field } from '@leyyo/core';
import { FQN } from '../leyyo/namespace.ts';

/** The FQN of `WidecolumnConfig`. */
export const WIDECOLUMN_CONFIG = FQN.of('WidecolumnConfig');

/**
 * The settings of every wide-column connection of the process, `WIDECOLUMN_*`: operations force
 * the open at start without code. It wins over the same key of a connection's own config
 * (`WIDECOLUMN_CASSANDRA_EAGER`) and over its `.configure(...)`.
 */
@Config(WIDECOLUMN_CONFIG, { prefix: 'WIDECOLUMN' })
export class WidecolumnConfig {
  /**
   * `WIDECOLUMN_EAGER`: `true` opens every connection at start; `false` leaves every one for its
   * first use, the memory database too. When unset each connection's own `eager` decides (off by
   * default, on for the memory database).
   */
  @Field('boolean | undefined')
  eager: boolean | undefined;
}
