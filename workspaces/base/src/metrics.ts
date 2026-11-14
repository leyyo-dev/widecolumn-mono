import { testResets } from '@leyyo/core';

/** A counter of `@leyyo/app-infra`, as far as the wide-column base uses it. */
interface MetricCounter {
  inc(labels: Readonly<Record<string, string>>, value?: number): void;
}

/** A histogram of `@leyyo/app-infra`, as far as the wide-column base uses it. */
interface MetricHistogram {
  observe(labels: Readonly<Record<string, string>>, value: number): void;
}

/** The part of `metrics` of `@leyyo/app-infra` the wide-column base needs. */
export interface MetricFactory {
  createCounter(config: {
    name: string;
    help: string;
    labelNames: readonly string[];
  }): MetricCounter;
  createHistogram(config: {
    name: string;
    help: string;
    labelNames: readonly string[];
  }): MetricHistogram;
}

/** An operation of a wide-column connection that is measured. */
export type WidecolumnOperation =
  | 'connect'
  | 'create-table'
  | 'drop-table'
  | 'find'
  | 'put'
  | 'delete'
  | 'scan'
  | 'ping'
  | 'execute';

/** How an operation ended; `not-found` when `find` found no row. */
export type WidecolumnOperationResult = 'ok' | 'not-found' | 'error';

/**
 * The Prometheus metrics of the wide-column connections. Nothing is measured until the host
 * attaches them, which it does only when the application has imported `@leyyo/app-infra`.
 */
export interface WidecolumnMetrics {
  /** Creates the metrics once; later calls do nothing. */
  attach(factory: MetricFactory): void;
  /** Counts an operation by how it ended and records how long it took. */
  measured(
    connection: string,
    op: WidecolumnOperation,
    result: WidecolumnOperationResult,
    seconds: number,
  ): void;
  /** Only for tests: forgets the metrics, so another factory can be attached. */
  $testReset(): void;
}

class WidecolumnMetricsImpl implements WidecolumnMetrics {
  private _operations: MetricCounter | undefined;
  private _duration: MetricHistogram | undefined;

  attach(factory: MetricFactory): void {
    if (this._operations !== undefined) {
      return;
    }
    this._operations = factory.createCounter({
      name: 'widecolumn_operations_total',
      help: 'Operations of a wide-column connection, by how they ended',
      labelNames: ['connection', 'op', 'result'],
    });
    this._duration = factory.createHistogram({
      name: 'widecolumn_operation_duration_seconds',
      help: 'How long an operation of a wide-column connection took',
      labelNames: ['connection', 'op'],
    });
  }

  measured(
    connection: string,
    op: WidecolumnOperation,
    result: WidecolumnOperationResult,
    seconds: number,
  ): void {
    this._operations?.inc({ connection, op, result });
    this._duration?.observe({ connection, op }, seconds);
  }

  $testReset(): void {
    this._operations = undefined;
    this._duration = undefined;
  }
}

/** The metrics of the wide-column connections of the process. */
export const widecolumnMetrics: WidecolumnMetrics = new WidecolumnMetricsImpl();

// Back to the start in a test: testResets.$testRun() of @leyyo/core.
testResets.register('leyyo.widecolumn.metrics', () => {
  widecolumnMetrics.$testReset();
});
