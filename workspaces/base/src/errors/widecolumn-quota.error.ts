import { ErrorDef, TooManyRequestsError } from '@leyyo/core';
import { FQN } from '../leyyo/namespace.ts';
import { WIDECOLUMN_INTERNAL_PARAMS } from './internal-params.ts';

/**
 * A rate limit, a quota or a throughput limit of the server stopped the operation (throttling);
 * retrying later or with less may help (429, the user's decision of 2026-11-15: throttling and
 * quotas of a dependency are 429 in every leyyo package, never 504 or 503). The connection stays
 * up.
 */
@ErrorDef(FQN, {
  message:
    'Wide-column database {{connection}} refused the operation: a limit was reached ({{op}})',
  internalParams: WIDECOLUMN_INTERNAL_PARAMS,
})
export class WidecolumnQuotaError extends TooManyRequestsError {}
