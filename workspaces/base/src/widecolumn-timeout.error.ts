import { ErrorDef, GatewayTimeoutError } from '@leyyo/core';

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
