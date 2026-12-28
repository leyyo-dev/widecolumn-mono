import { BaseError, ErrorDef } from '@leyyo/core';
import { FQN } from '../leyyo/namespace.ts';
import { WIDECOLUMN_INTERNAL_PARAMS } from './internal-params.ts';

/**
 * The database refused the credentials, or they have no right to what was asked: a problem of the
 * setup (500), not of the connection, so it never marks the connection down.
 */
@ErrorDef(FQN, {
  message: 'Wide-column database {{connection}} refused the credentials or a right ({{op}})',
  internalParams: WIDECOLUMN_INTERNAL_PARAMS,
})
export class WidecolumnAuthenticationError extends BaseError {}
