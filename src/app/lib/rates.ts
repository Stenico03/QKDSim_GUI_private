/**
 * Barrel exports for modular key rate models (decoy BB84, TF heuristic, hybrid).
 * Maintains legacy import path stability.
 */
export { totalOpticalLossDb, formatRate } from './rates/shared';
export { computeDecoyBb84PerLink as computeBb84RatePerLink, computeDecoyBb84Detailed } from './rates/decoyBb84';
export { computeTwinFieldPerLink as computeTfRatePerLink, computeTwinFieldDetailed } from './rates/twinField';
export { computeHybridPerLink } from './rates/hybridBb84Tf';
