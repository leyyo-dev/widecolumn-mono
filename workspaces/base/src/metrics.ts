import { metricFactory, testResets, type MetricCounter, type MetricHistogram } from '@leyyo/core';

/** An operation of a wide-column connection that is measured. */
export type WidecolumnOperation =
  | 'connect'
  | 'create-table'
  | 'drop-table'
  | 'find'
  | 'find-many'
  | 'find-versions'
  | 'put'
  | 'put-many'
  | 'delete'
  | 'put-if'
  | 'delete-if'
  | 'increment'
  | 'scan'
  | 'ping'
  | 'execute';

/** How an operation ended; `not-found` when `find` found no row. */
export type WidecolumnOperationResult = 'ok' | 'not-found' | 'error';

/**
 * The Prometheus metrics of the wide-column connections, created through `metricFactory` of
 * `@leyyo/core` at their first use. Nothing is measured until the application plugs a metrics
 * package into the core.
 */
export interface WidecolumnMetrics {
  /** Counts an operation by how it ended and records how long it took. */
  measured(
    connection: string,
    op: WidecolumnOperation,
    result: WidecolumnOperationResult,
    seconds: number,
  ): void;
  /** Only for tests: forgets the metrics; they are created again at their first use. */
  $testReset(): void;
}

class WidecolumnMetricsImpl implements WidecolumnMetrics {
  private _operations: MetricCounter | undefined;
  private _duration: MetricHistogram | undefined;

  measured(
    connection: string,
    op: WidecolumnOperation,
    result: WidecolumnOperationResult,
    seconds: number,
  ): void {
    this._operationsMetric().inc({ connection, op, result });
    this._durationMetric().observe({ connection, op }, seconds);
  }

  $testReset(): void {
    this._operations = undefined;
    this._duration = undefined;
  }

  /** `widecolumn_operations_total`, created at its first use. */
  private _operationsMetric(): MetricCounter {
    this._operations ??= metricFactory.createCounter({
      name: 'widecolumn_operations_total',
      help: 'Operations of a wide-column connection, by how they ended',
      labelNames: ['connection', 'op', 'result'],
    });
    return this._operations;
  }

  /** `widecolumn_operation_duration_seconds`, created at its first use. */
  private _durationMetric(): MetricHistogram {
    this._duration ??= metricFactory.createHistogram({
      name: 'widecolumn_operation_duration_seconds',
      help: 'How long an operation of a wide-column connection took',
      labelNames: ['connection', 'op'],
    });
    return this._duration;
  }
}

/** The metrics of the wide-column connections of the process. */
export const widecolumnMetrics: WidecolumnMetrics = new WidecolumnMetricsImpl();

// Back to the start in a test: testResets.$testRun() of @leyyo/core.
testResets.register('leyyo.widecolumn.metrics', () => {
  widecolumnMetrics.$testReset();
});
