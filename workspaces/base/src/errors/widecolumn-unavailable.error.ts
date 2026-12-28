import { ErrorDef, ServiceUnavailableError } from '@leyyo/core';
import { FQN } from '../leyyo/namespace.ts';
import { WIDECOLUMN_INTERNAL_PARAMS } from './internal-params.ts';

/**
 * The database could not be reached or the connection broke; retrying later may help. The only
 * class that marks an optional connection down (503).
 */
@ErrorDef(FQN, {
  message: 'Wide-column database {{connection}} is unavailable ({{op}})',
  internalParams: WIDECOLUMN_INTERNAL_PARAMS,
})
export class WidecolumnUnavailableError extends ServiceUnavailableError {}
