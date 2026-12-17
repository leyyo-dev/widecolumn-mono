import {
  connections,
  logger,
  Injectable,
  type Connection,
  type ConnectionSpec,
  OnBootstrap,
  OnShutdown,
  timeLimits,
  type HookCall,
  healthChecks,
} from '@leyyo/core';
import type { WidecolumnBase } from './base.ts';
import { WidecolumnUnavailableError } from './errors/widecolumn-unavailable.error.ts';
import { widecolumns } from './pool.ts';

const log = logger.named('leyyo.widecolumn.WidecolumnHost');
const DEFAULT_SHUTDOWN_MS = 10_000;

// The pool with the methods the package uses itself.

/**
 * Puts the wide-column connections into the lifecycle: an eager one opens at bootstrap, any other on
 * its first call; all close at shutdown. Every connection gets a non-critical health check,
 * `widecolumn-<name>`, through `healthChecks` of `@leyyo/core`; it runs once the application plugs
 * a health package into the core, and counts a connection not opened yet healthy (idle). Joins the
 * application when the package is imported; never call it yourself.
 */
@Injectable()
export class WidecolumnHost {
  /**
   * Attaches the setups left without `.attach()` and reads the config of every connection (a wrong
   * config stops the start, opened or not), then opens the eager ones
   * (`.configure({ eager: true })`, `WIDECOLUMN_<DRIVER>_EAGER`, `WIDECOLUMN_EAGER`; the memory
   * database by default). Any other opens on its first call, its driver loading its library then.
   * A required connection that fails stops the start, an optional one (`.optional()`) is tried
   * again in the background.
   */
  @OnBootstrap()
  async connect(): Promise<void> {
    widecolumns.$leyyo.verify();
    const list = widecolumns.list();
    // Read and checked at start, also for a connection that opens later.
    list.forEach((d) => d.$leyyo.options());
    const specs = list.map((d) => this._specOf(d));
    specs.forEach((s) => connections.register(s));
    await connections.startAll(specs);
    this._registerChecks();
  }

  /**
   * Closes every connection; one that fails to close does not keep the others open, and its error
   * is logged as a warning with the name of the connection.
   * One that does not close within half the hook's time (5 s when called outside the lifecycle) is
   * named in a warning with its area and connection; the others go on.
   */
  @OnShutdown()
  async close(call?: HookCall): Promise<void> {
    connections.stop('widecolumn');
    // Half the hook's time per connection: a hung one is named here before the lifecycle gives up.
    const timeoutMs = Math.max(1, Math.floor((call?.timeoutMs ?? DEFAULT_SHUTDOWN_MS) / 2));
    // A close builds nothing: a setup left without .attach() was never started.
    await Promise.all(
      widecolumns.$leyyo.attached().map(async (connection) => {
        // A failed close may lose data (a store that writes on close); it is never silent.
        const disconnecting = Promise.resolve()
          .then(() => connection.close())
          .catch((e: unknown) => {
            log.warn('A wide-column connection failed to close', e, { database: connection.name });
          });
        if (await timeLimits.outlasts(disconnecting, timeoutMs)) {
          log.warn('A wide-column connection did not close in time', {
            area: 'widecolumn',
            connection: connection.name,
            timeoutMs,
          });
        }
      }),
    );
  }

  /** How `connections` opens a connection, and when (its direction, whether it is eager). */
  private _specOf(database: WidecolumnBase): ConnectionSpec {
    return {
      area: 'widecolumn',
      name: database.name,
      open: () => database.connect(),
      probe: () => connections.probe(database),
      unavailable: () =>
        new WidecolumnUnavailableError({
          connection: database.name,
          driver: database.tech,
          op: 'down',
        }),
      direction: database.direction,
      isEager: database.$leyyo.isEager(),
    };
  }

  /** A non-critical check per connection, `widecolumn-<name>`, registered once per process. */
  private _registerChecks(): void {
    for (const connection of widecolumns.list()) {
      const name = `widecolumn-${connection.name}`;
      if (!healthChecks.has(name)) {
        healthChecks.register({
          name,
          critical: false,
          ...this._connectionOf(connection.name),
          check: () => connection.ping(),
        });
      }
    }
  }

  /** The state of a connection for its health check, once it was opened. */
  private _connectionOf(name: string): { connection?: Connection } {
    const connection = connections.find('widecolumn', name);
    return connection === undefined ? {} : { connection };
  }
}
