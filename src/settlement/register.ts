import type { CancellationHook, EventExtensions } from '../events/extensions.js';
import { settleCancelledEvent } from './service.js';

/** The cancellation hook of F06 (one function object, so it is registered only once). */
export const settlementHook: CancellationHook = async (trx, event) => {
  await settleCancelledEvent(trx, event);
};

/** Plugs the settlement into the cancellation transaction of F02 (ext.cancellationHooks). */
export function registerCancellationSettlement(ext: EventExtensions): void {
  if (!ext.cancellationHooks.includes(settlementHook)) ext.cancellationHooks.push(settlementHook);
}
