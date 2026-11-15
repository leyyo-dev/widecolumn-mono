import { BaseError, ErrorDef } from '@leyyo/core';

/** Any other failure of the database or its library. */
@ErrorDef({
  message: 'Wide-column database {{database}} failed ({{op}})',
  fqn: 'leyyo.widecolumn.WidecolumnDatabaseError',
})
export class WidecolumnDatabaseError extends BaseError {}
