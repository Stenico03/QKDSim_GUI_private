import { UIEdge, UINode } from "../graphTypes";
import { computeDecoyBb84PerLink } from "./decoyBb84";
import { computeTwinFieldPerLink } from "./twinField";

/**
 * Hybrid model selector: choose max of (decoy BB84, TF) when both applicable.
 * This gives an optimistic upper bound if either protocol could be deployed.
 * The UI currently uses protocol allocation counts separately; this function
 * can be leveraged for analytical comparisons or future automatic protocol selection.
 */
export function computeHybridPerLink(edge: UIEdge, nodeU?: UINode | null, nodeV?: UINode | null, hasValidTfPartner = false) {
  const bb84 = computeDecoyBb84PerLink(edge, nodeU, nodeV);
  const tf = computeTwinFieldPerLink(edge, nodeU, nodeV, hasValidTfPartner);
  return Math.max(bb84, tf);
}
