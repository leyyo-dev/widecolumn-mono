import {
  connections,
  logger,
  Injectable,
  type Connection,
  OnBootstrap,
  OnShutdown,
  packageGuard,
} from '@leyyo/core';
import { WidecolumnUnavailableError } from './errors/widecolumn-unavailable.error.ts';
import { widecolumnMetrics } from './metrics.ts';
import { healthChecks, widecolumns, type WidecolumnPoolImpl } from './pool.ts';

// The pool with the methods the package uses itself.
const databasePool = widecolumns as WidecolumnPoolImpl;

/**
 * Puts the wide-column connections into the lifecycle: they open at bootstrap and close at shutdown.
 * When the application has imported `@leyyo/app-infra`, every connection gets a non-critical
 * health check, `widecolumn-<name>`, and `widecolumnMetrics` measures the operations. Joins the application when the package is imported; never
 * call it yourself.
 */
@Injectable()
export class WidecolumnHost {
  /**
   * Attaches the setups left without `.attach()`, then opens every connection; a required one that
   * fails stops the start, an optional one (`.optional()`) is tried again in the background.
   */
  @OnBootstrap()
  async connect(): Promise<void> {
    databasePool.verify();
    await Promise.all(
      databasePool.list().map((d) =>
        connections.open({
          area: 'widecolumn',
          name: d.name,
          open: () => d.connect(),
          probe: () => (d.isConnected ? d.ping() : d.connect()),
          unavailable: () => new WidecolumnUnavailableError({ database: d.name, op: 'down' }),
        }),
      ),
    );
    await this._attachInfra();
  }

  /**
   * Closes every connection; one that fails to close does not keep the others open, and its error
   * is logged as a warning with the name of the connection.
   */
  @OnShutdown()
  async close(): Promise<void> {
    connections.stop('widecolumn');
    const list = databasePool.list();
    const results = await Promise.allSettled(list.map((d) => d.close()));
    results.forEach((r, index) => {
      if (r.status === 'rejected') {
        logger.named(this).warn('A wide-column connection failed to close', r.reason, {
          database: list[index]?.name,
        });
      }
    });
  }

  /**
   * A check per connection and the metrics of `widecolumnMetrics`, when the application has
   * imported `@leyyo/app-infra`; it is never loaded from here, so an application without it gets
   * no infra endpoints.
   */
  private async _attachInfra(): Promise<void> {
    if (!packageGuard.has('@leyyo/app-infra')) {
      return;
    }
    const infra = await import('@leyyo/app-infra');
    widecolumnMetrics.attach(infra.metrics);
    for (const connection of databasePool.list()) {
      const name = `widecolumn-${connection.name}`;
      if (!healthChecks.has(name)) {
        infra.health.register({
          name,
          critical: false,
          ...this._connectionOf(connection.name),
          check: () => connection.ping(),
        });
        healthChecks.add(name);
      }
    }
  }

  /** The state of a connection for its health check, once it was opened. */
  private _connectionOf(name: string): { connection?: Connection } {
    const connection = connections.find('widecolumn', name);
    return connection === undefined ? {} : { connection };
  }
}
