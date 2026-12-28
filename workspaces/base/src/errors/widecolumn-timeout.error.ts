import { ErrorDef, GatewayTimeoutError } from '@leyyo/core';
import { FQN } from '../leyyo/namespace.ts';
import { WIDECOLUMN_INTERNAL_PARAMS } from './internal-params.ts';

/**
 * One operation did not finish in time: it timed out, or the server gave it up for now (too few
 * replicas, aborted, a node still starting); retrying later may help (504). The connection stays
 * up.
 */
@ErrorDef(FQN, {
  message: 'Wide-column database {{connection}} did not finish the operation in time ({{op}})',
  internalParams: WIDECOLUMN_INTERNAL_PARAMS,
})
export class WidecolumnTimeoutError extends GatewayTimeoutError {}
