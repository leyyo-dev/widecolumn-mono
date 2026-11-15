import { BaseError, ErrorDef } from '@leyyo/core';

/**
 * The operation is wrong: an unknown table or column family, a key or value the database does
 * not take, a wrong CQL statement.
 */
@ErrorDef({
  message: 'Wide-column database {{database}} could not run the operation ({{op}})',
  fqn: 'leyyo.widecolumn.WidecolumnQueryError',
})
export class WidecolumnQueryError extends BaseError {}
