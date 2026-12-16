import { BaseError, ErrorDef } from '@leyyo/core';
import { FQN } from '../namespace.ts';

/** Any other failure of the database or its library. */
@ErrorDef(FQN, {
  message: 'Wide-column database {{connection}} failed ({{op}})',
})
export class WidecolumnDatabaseError extends BaseError {}
