import { ErrorDef, ServiceUnavailableError } from '@leyyo/core';

/**
 * The database could not be reached or the connection broke; retrying later may help. The only
 * class that marks an optional connection down (503).
 */
@ErrorDef({
  message: 'Wide-column database {{database}} is unavailable ({{op}})',
  fqn: 'leyyo.widecolumn.WidecolumnUnavailableError',
})
export class WidecolumnUnavailableError extends ServiceUnavailableError {}
