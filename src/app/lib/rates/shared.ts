import { UIEdge, UINode } from "../graphTypes";

/** Common optical loss aggregation used by all rate modules. */
export function totalOpticalLossDb(edge: UIEdge, nodeU?: UINode | null, nodeV?: UINode | null) {
  const baseLoss = edge.channelLossDbPerKm * edge.channelLengthKm + edge.additionalLossDb;
  const nodeLoss = (nodeU?.opticalSwitchLossDb ?? 0) + (nodeV?.opticalSwitchLossDb ?? 0);
  return baseLoss + nodeLoss;
}

export function formatRate(value: number) {
  if (!Number.isFinite(value) || value <= 0) return "0";
  const units = ["", "k", "M", "G", "T"] as const;
  let n = value; let idx = 0;
  while (n >= 1000 && idx < units.length - 1) { n /= 1000; idx++; }
  const digits = n >= 100 ? 0 : n >= 10 ? 1 : 2;
  return `${n.toFixed(digits)} ${units[idx]}bit/s`;
}
