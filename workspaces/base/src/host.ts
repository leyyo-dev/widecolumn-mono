import { Injectable, OnBootstrap, OnShutdown, packageGuard } from '@leyyo/core';
import { widecolumnMetrics } from './metrics.ts';
import { widecolumns, type WidecolumnPoolImpl } from './pool.ts';

// The pool with the methods the package uses itself.
const databasePool = widecolumns as WidecolumnPoolImpl;

// Names of the health checks registered so far; a check is registered once per process.
const checked = new Set<string>();

/**
 * Puts the wide-column connections into the lifecycle: they open at bootstrap and close at shutdown.
 * When the application has imported `@leyyo/app-infra`, every connection gets a non-critical
 * health check, `widecolumn-<name>`, and `widecolumnMetrics` measures the operations. Joins the application when the package is imported; never
 * call it yourself.
 */
@Injectable()
export class WidecolumnHost {
  /**
   * Opens every attached connection; one that fails stops the start.
   * @throws {DeveloperError} `leyyo.widecolumn.not-attached` when a setup was never attached.
   */
  @OnBootstrap()
  async connect(): Promise<void> {
    databasePool.verify();
    await Promise.all(databasePool.list().map((d) => d.connect()));
    await this._attachInfra();
  }

  /** Closes every connection; one that fails to close does not keep the others open. */
  @OnShutdown()
  async close(): Promise<void> {
    await Promise.allSettled(databasePool.list().map((d) => d.close()));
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
      if (!checked.has(name)) {
        infra.health.register({ name, critical: false, check: () => connection.ping() });
        checked.add(name);
      }
    }
  }
}
