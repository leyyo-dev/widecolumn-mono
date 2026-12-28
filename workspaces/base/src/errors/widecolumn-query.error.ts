import { BaseError, ErrorDef } from '@leyyo/core';
import { FQN } from '../leyyo/namespace.ts';
import { WIDECOLUMN_INTERNAL_PARAMS } from './internal-params.ts';

/**
 * The operation is wrong: an unknown table or column family, a key or value the database does
 * not take, a wrong CQL statement.
 */
@ErrorDef(FQN, {
  message: 'Wide-column database {{connection}} could not run the operation ({{op}})',
  internalParams: WIDECOLUMN_INTERNAL_PARAMS,
})
export class WidecolumnQueryError extends BaseError {}
