import { BaseError, ErrorDef } from '@leyyo/core';

/**
 * The database refused the credentials, or they have no right to what was asked: a problem of the
 * setup (500), not of the connection, so it never marks the connection down.
 */
@ErrorDef({
  message: 'Wide-column database {{database}} refused the credentials or a right ({{op}})',
  fqn: 'leyyo.widecolumn.WidecolumnAuthenticationError',
})
export class WidecolumnAuthenticationError extends BaseError {}
