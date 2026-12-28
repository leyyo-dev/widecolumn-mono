import './leyyo/guard.ts';
import './literals.ts';

export {
  WIDECOLUMN_DEFAULT_NAME,
  WIDECOLUMN_LIMIT_DEFAULTS,
  WidecolumnBase,
  MAX_FIND_MANY_KEYS,
  MAX_PUT_MANY_ROWS,
  MAX_INCREMENT_ATTEMPTS,
  MAX_TIMESTAMP_MS,
  MAX_TTL_SECONDS,
  type WidecolumnCellVersion,
  type WidecolumnFamily,
  type WidecolumnRawFamily,
  type WidecolumnRawVersionedRow,
  type WidecolumnRawWrite,
  type WidecolumnVersionedRow,
  type WidecolumnVersionsOptions,
  type WidecolumnWriteOptions,
  type WidecolumnPutRow,
  type WidecolumnBaseLeyyo,
  type WidecolumnOptions,
  type WidecolumnSettings,
  type WidecolumnCells,
  type WidecolumnCheck,
  type WidecolumnColumn,
  type WidecolumnDecode,
  type WidecolumnRange,
  type WidecolumnRawCells,
  type WidecolumnRawCheck,
  type WidecolumnRawRow,
  type WidecolumnReadOptions,
  type WidecolumnRow,
  type WidecolumnScanOptions,
  type WidecolumnValue,
} from './base.ts';
export { WIDECOLUMN_CONFIG, WidecolumnConfig } from './config/widecolumn.config.ts';
export { WidecolumnAuthenticationError } from './errors/widecolumn-authentication.error.ts';
export { WidecolumnDatabaseError } from './errors/widecolumn-database.error.ts';
export { WidecolumnQueryError } from './errors/widecolumn-query.error.ts';
export { WidecolumnQuotaError } from './errors/widecolumn-quota.error.ts';
export { WidecolumnTimeoutError } from './errors/widecolumn-timeout.error.ts';
export { WidecolumnUnavailableError } from './errors/widecolumn-unavailable.error.ts';
export type { WidecolumnErrorClass } from './base.ts';
export { WidecolumnHost } from './host.ts';
export {
  WidecolumnConnectionScopeItems,
  type WidecolumnConnectionScope,
} from './widecolumn-connection-scope.ts';
export {
  widecolumnMetrics,
  type WidecolumnOperationResult,
  type WidecolumnMetrics,
  type WidecolumnOperation,
} from './metrics.ts';
export { widecolumnCounter, type WidecolumnCounter } from './widecolumn-counter.ts';
export { InjectWidecolumn } from './inject.ts';
export { widecolumns, type WidecolumnBaseClass, type WidecolumnPool } from './pool.ts';
export { WidecolumnSetup, type WidecolumnFactory, type WidecolumnSetupLeyyo } from './setup.ts';
export type { WidecolumnHook } from './hooks.ts';
export type { SecretDigest, SourceClosed, SourceOpened } from '@leyyo/core';
