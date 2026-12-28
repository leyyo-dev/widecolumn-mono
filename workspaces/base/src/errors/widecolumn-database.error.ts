import { BaseError, ErrorDef } from '@leyyo/core';
import { FQN } from '../leyyo/namespace.ts';
import { WIDECOLUMN_INTERNAL_PARAMS } from './internal-params.ts';

/** Any other failure of the database or its library. */
@ErrorDef(FQN, {
  message: 'Wide-column database {{connection}} failed ({{op}})',
  internalParams: WIDECOLUMN_INTERNAL_PARAMS,
})
export class WidecolumnDatabaseError extends BaseError {}
