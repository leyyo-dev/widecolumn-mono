import { BaseError, ErrorDef, GatewayTimeoutError, ServiceUnavailableError } from '@leyyo/core';

/**
 * The database could not be reached or the connection broke; retrying later may help. The only
 * class that marks an optional connection down (503).
 */
@ErrorDef({
  message: 'Wide-column database {{database}} is unavailable ({{op}})',
  fqn: 'leyyo.widecolumn.WidecolumnUnavailableError',
})
export class WidecolumnUnavailableError extends ServiceUnavailableError {}

/**
 * The database refused the credentials, or they have no right to what was asked: a problem of the
 * setup (500), not of the connection, so it never marks the connection down.
 */
@ErrorDef({
  message: 'Wide-column database {{database}} refused the credentials or a right ({{op}})',
  fqn: 'leyyo.widecolumn.WidecolumnAuthenticationError',
})
export class WidecolumnAuthenticationError extends BaseError {}

/**
 * One operation did not finish in time: it timed out, or the server gave it up for now (too few
 * replicas, aborted, a node still starting); retrying later may help (504). The connection stays
 * up.
 */
@ErrorDef({
  message: 'Wide-column database {{database}} did not finish the operation in time ({{op}})',
  fqn: 'leyyo.widecolumn.WidecolumnTimeoutError',
})
export class WidecolumnTimeoutError extends GatewayTimeoutError {}

/**
 * A rate limit, a quota or a throughput limit of the server stopped the operation (throttling);
 * retrying later or with less may help. A dependency of the service throttled it, not its caller,
 * so it is a 504 like a timeout, never a 429; the connection stays up.
 */
@ErrorDef({
  message: 'Wide-column database {{database}} refused the operation: a limit was reached ({{op}})',
  fqn: 'leyyo.widecolumn.WidecolumnQuotaError',
})
export class WidecolumnQuotaError extends GatewayTimeoutError {}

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
  | typeof WidecolumnTimeoutError
  | typeof WidecolumnQuotaError
  | typeof WidecolumnQueryError
  | typeof WidecolumnDatabaseError;
