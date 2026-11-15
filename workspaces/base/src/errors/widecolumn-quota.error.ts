import { ErrorDef, TooManyRequestsError } from '@leyyo/core';

/**
 * A rate limit, a quota or a throughput limit of the server stopped the operation (throttling);
 * retrying later or with less may help (429, the user's decision of 2026-11-15: throttling and
 * quotas of a dependency are 429 in every leyyo package, never 504 or 503). The connection stays
 * up.
 */
@ErrorDef({
  message: 'Wide-column database {{database}} refused the operation: a limit was reached ({{op}})',
  fqn: 'leyyo.widecolumn.WidecolumnQuotaError',
})
export class WidecolumnQuotaError extends TooManyRequestsError {}
