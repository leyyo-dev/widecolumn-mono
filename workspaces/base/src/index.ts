import './guard.ts';

export {
  WIDECOLUMN_DEFAULT_NAME,
  WidecolumnBase,
  type WidecolumnBaseLeyyo,
  type WidecolumnOptions,
  type WidecolumnSettings,
  type WidecolumnCells,
  type WidecolumnColumn,
  type WidecolumnDecode,
  type WidecolumnRange,
  type WidecolumnRawCells,
  type WidecolumnRawRow,
  type WidecolumnReadOptions,
  type WidecolumnRow,
  type WidecolumnScanOptions,
  type WidecolumnValue,
} from './base.ts';
export { WidecolumnAuthenticationError } from './widecolumn-authentication.error.ts';
export { WidecolumnDatabaseError } from './widecolumn-database.error.ts';
export { WidecolumnQueryError } from './widecolumn-query.error.ts';
export { WidecolumnQuotaError } from './widecolumn-quota.error.ts';
export { WidecolumnTimeoutError } from './widecolumn-timeout.error.ts';
export { WidecolumnUnavailableError } from './widecolumn-unavailable.error.ts';
export type { WidecolumnErrorClass } from './base.ts';
export { WidecolumnHost } from './host.ts';
export {
  widecolumnMetrics,
  type MetricFactory,
  type WidecolumnOperationResult,
  type WidecolumnMetrics,
  type WidecolumnOperation,
} from './metrics.ts';
export { InjectWidecolumn } from './inject.ts';
export { widecolumns, type WidecolumnBaseClass, type WidecolumnPool } from './pool.ts';
export { WidecolumnSetup, type WidecolumnFactory, type WidecolumnSetupLeyyo } from './setup.ts';
export type { WidecolumnHook } from './hooks.ts';
export type { SecretDigest, SourceClosed, SourceOpened } from '@leyyo/core';
