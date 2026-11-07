import { BaseError, ErrorDef, ServiceUnavailableError, TooManyRequestsError } from '@leyyo/core';

/**
 * The database could not be reached, the connection broke or the operation timed out; retrying
 * later may help.
 */
@ErrorDef({
  message: 'Wide-column database {{database}} is unavailable ({{op}})',
  fqn: 'leyyo.widecolumn.WidecolumnUnavailableError',
})
export class WidecolumnUnavailableError extends ServiceUnavailableError {}

/** The database refused the credentials, or they have no right to what was asked. */
@ErrorDef({
  message: 'Wide-column database {{database}} refused the credentials ({{op}})',
  fqn: 'leyyo.widecolumn.WidecolumnAuthenticationError',
})
export class WidecolumnAuthenticationError extends ServiceUnavailableError {}

/**
 * A rate limit, a quota or a throughput limit stopped the operation; retrying later or with less
 * may help.
 */
@ErrorDef({
  message: 'Wide-column database {{database}} refused the operation: a limit was reached ({{op}})',
  fqn: 'leyyo.widecolumn.WidecolumnQuotaError',
})
export class WidecolumnQuotaError extends TooManyRequestsError {}

/**
 * The operation is wrong: an unknown table or column family, a key or value the database does
 * not take, a wrong CQL statement.
 */
@ErrorDef({
  message: 'Wide-column database {{database}} could not run the operation ({{op}})',
  fqn: 'leyyo.widecolumn.WidecolumnQueryError',
})
export class WidecolumnQueryError extends BaseError {}

/** Any other failure of the database or its library. */
@ErrorDef({
  message: 'Wide-column database {{database}} failed ({{op}})',
  fqn: 'leyyo.widecolumn.WidecolumnDatabaseError',
})
export class WidecolumnDatabaseError extends BaseError {}

/** One of the error classes of the package; a driver maps the errors of its library to them. */
export type WidecolumnErrorClass =
  | typeof WidecolumnUnavailableError
  | typeof WidecolumnAuthenticationError
  | typeof WidecolumnQuotaError
  | typeof WidecolumnQueryError
  | typeof WidecolumnDatabaseError;
