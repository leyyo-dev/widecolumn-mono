import type { MetricLabels } from '@leyyo/core';
import type { RecordingInfra } from '@leyyo/core/testing';

/** The sum of what the metric `name` of the recorder measured under exactly these labels. */
export function recordedTotal(infra: RecordingInfra, name: string, labels: MetricLabels): number {
  return recordedCalls(infra, name, labels).reduce((sum, c) => sum + c.value, 0);
}

/** How many measurements the metric `name` of the recorder took under exactly these labels. */
export function recordedCount(infra: RecordingInfra, name: string, labels: MetricLabels): number {
  return recordedCalls(infra, name, labels).length;
}

/** Every label value the metrics of the recorder measured with. */
export function recordedLabelValues(infra: RecordingInfra): string[] {
  return [...infra.metrics.values()].flatMap((m) =>
    m.calls.flatMap((c) => Object.values(c.labels)),
  );
}

/**
 * Runs the check `name` registered in the recorder, as a health package reports it: `UP` when it
 * resolves, `DOWN` when it throws; `critical`, `required` and `usedBy` from the check and its
 * connection. `undefined` when no such check is registered.
 */
export async function recordedCheck(
  infra: RecordingInfra,
  name: string,
): Promise<Record<string, unknown> | undefined> {
  const check = infra.checks.get(name);
  if (check === undefined) {
    return undefined;
  }
  let status = 'UP';
  try {
    await check.check(new AbortController().signal);
  } catch {
    status = 'DOWN';
  }
  const component: Record<string, unknown> = { status, critical: check.critical ?? true };
  if (check.connection !== undefined) {
    component['required'] = check.connection.isRequired;
    component['usedBy'] = [...check.connection.users];
  }
  return component;
}

/** The measurements of the metric `name` under exactly these labels. */
function recordedCalls(infra: RecordingInfra, name: string, labels: MetricLabels) {
  const wanted = JSON.stringify(Object.entries(labels).sort());
  return (infra.metrics.get(name)?.calls ?? []).filter(
    (c) => JSON.stringify(Object.entries(c.labels).sort()) === wanted,
  );
}
