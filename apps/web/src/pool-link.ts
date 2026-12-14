// Crossing from the custom ledger to Devnet loads its separately pinned SPA.
export const routeToDevnet =
  import.meta.env.BASE_URL === '/' && import.meta.env.VITE_HC_ROUTE_TO_DEVNET === '1';
export const poolPath = routeToDevnet ? '/devnet/pool' : '/pool';
export const relayersPath = routeToDevnet ? '/devnet/relayers' : '/relayers';
