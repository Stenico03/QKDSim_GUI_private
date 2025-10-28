import { EdgeEndpoint, GraphMode, TrustLevel, UINode, UIEdge, UIDemand } from "./graphTypes";

/**
 * Utility helpers for constructing & normalizing the editable network graph.
 * Responsibilities:
 *  - Creation of nodes/edges with default physical & protocol parameters.
 *  - Consistency enforcement between parallel link counts and per‑protocol allocation.
 *  - Geometry syncing (edge length computation from canvas coordinates).
 *  - ID management (new ids, renumbering, UID generation).
 *  - Pure helpers (clamp, parse) used by UI panels.
 * No React imports here: this module is deliberately pure / side‑effect free.
 */

/** Default trust level for newly created nodes. */
export const defaultTrust: TrustLevel = "T";
/** Scaling factor converting canvas pixel distance into km of fiber. */
export const PIXELS_TO_KM = 0.12;

/** Baseline physical parameter defaults applied to every new node. */
export const defaultNodeParams = {
  opticalSwitchLossDb: 0,
  sourceRepetitionRate: 1e8,
  sourceMinIntensity: 1e-4,
  detectorEfficiency: 0.3,
  detectorDarkCount: 1e-6,
  detectorDetectionRate: 1e8,
} as const;

/** Pseudo‑random short id utility (not cryptographically secure). */
export const uid = () => Math.random().toString(36).slice(2, 9);

/**
 * Construct a node object (no side effects) with merged default + supplied params.
 */
export function createNode(
  id: string,
  x: number,
  y: number,
  trust: TrustLevel = defaultTrust,
  params: Partial<typeof defaultNodeParams> = {}
): UINode {
  return {
    id,
    x,
    y,
    trust,
    label: id,
    customLabel: false,
    opticalSwitchLossDb: params.opticalSwitchLossDb ?? defaultNodeParams.opticalSwitchLossDb,
    sourceRepetitionRate: params.sourceRepetitionRate ?? defaultNodeParams.sourceRepetitionRate,
    sourceMinIntensity: params.sourceMinIntensity ?? defaultNodeParams.sourceMinIntensity,
    detectorEfficiency: params.detectorEfficiency ?? defaultNodeParams.detectorEfficiency,
    detectorDarkCount: params.detectorDarkCount ?? defaultNodeParams.detectorDarkCount,
    detectorDetectionRate: params.detectorDetectionRate ?? defaultNodeParams.detectorDetectionRate,
  };
}

/** Create an edge endpoint (helper while drawing or generating presets). */
export function createEdgeEndpoint(endpoint: Partial<EdgeEndpoint> & { x: number; y: number }): EdgeEndpoint {
  return {
    nodeId: endpoint.nodeId ?? null,
    x: endpoint.x,
    y: endpoint.y,
  };
}

export type CreateEdgeOptions = Partial<
  Pick<
    UIEdge,
    | "parallelLinks"
    | "bb84Links"
    | "tfLinks"
    | "forwardOnlyLinks"
    | "reverseOnlyLinks"
    | "bidirectionalLinks"
    | "channelLossDbPerKm"
    | "additionalLossDb"
    | "failed"
  >
>;

/**
 * Build a new edge and immediately normalize protocol allocation & physical length.
 */
export function createEdge(
  id: string,
  a: EdgeEndpoint,
  b: EdgeEndpoint,
  options: CreateEdgeOptions = {}
): UIEdge {
  const base = normalizeEdge({
    id,
    a,
    b,
    failed: options.failed ?? false,
    parallelLinks: options.parallelLinks ?? 1,
    bb84Links: options.bb84Links ?? (options.parallelLinks ?? 1),
    tfLinks: options.tfLinks ?? 0,
    forwardOnlyLinks: options.forwardOnlyLinks ?? 0,
    reverseOnlyLinks: options.reverseOnlyLinks ?? 0,
    bidirectionalLinks: options.bidirectionalLinks ?? (options.parallelLinks ?? 1),
    channelLengthKm: 0,
    channelLossDbPerKm: options.channelLossDbPerKm ?? 0.2,
    additionalLossDb: options.additionalLossDb ?? 0,
  });
  return updateEdgeLength(base);
}

/** Clamp a numeric value into an integer range; NaN yields min. */
export const clampInt = (value: number, min: number, max: number) =>
  Math.min(max, Math.max(min, Math.floor(Number.isFinite(value) ? value : min)));

/** Parse a float from UI input or fall back to provided default. */
export const parseOrDefault = (input: string, fallback: number) => {
  const parsed = parseFloat(input);
  return Number.isFinite(parsed) ? parsed : fallback;
};

/**
 * Generate the next sequential node id (N1,N2,...) skipping any currently taken.
 */
export function newNodeId(existing: UINode[]) {
  let index = 1;
  const taken = new Set(existing.map((node) => node.id));
  while (true) {
    const id = `N${index}`;
    if (!taken.has(id)) return id;
    index += 1;
  }
}

/**
 * Ensure internal invariants: bb84Links + tfLinks == parallelLinks (after rounding / scaling).
 * If sums mismatch we redistribute proportionally (or assign all to BB84 if empty).
 */
export function normalizeEdge(edge: UIEdge): UIEdge {
  const total = Math.max(1, clampInt(edge.parallelLinks, 1, 1000));
  let bb84 = clampInt(edge.bb84Links, 0, 1000);
  let tf = clampInt(edge.tfLinks, 0, 1000);

  const sum = bb84 + tf;
  if (sum !== total) {
    if (sum === 0) {
      bb84 = total;
      tf = 0;
    } else if (sum < total) {
      bb84 = Math.min(total, bb84 + (total - sum));
      tf = Math.max(0, total - bb84);
    } else {
      const ratio = total / sum;
      bb84 = Math.max(0, Math.min(total, Math.round(bb84 * ratio)));
      tf = Math.max(0, total - bb84);
    }
  }

  return {
    ...edge,
    parallelLinks: total,
    bb84Links: bb84,
    tfLinks: tf,
    forwardOnlyLinks: 0,
    reverseOnlyLinks: 0,
    bidirectionalLinks: total,
  };
}

/**
 * Adjust protocol allocations in an edge given partial updates while maintaining invariants.
 * Rules:
 *  - Changing one protocol without total adjusts the other to preserve total.
 *  - Changing total rescales/limits protocol counts.
 */
export function adjustEdgeProtocols(
  edge: UIEdge,
  updates: Partial<Pick<UIEdge, "parallelLinks" | "bb84Links" | "tfLinks">>
): UIEdge {
  let total = updates.parallelLinks !== undefined ? updates.parallelLinks : edge.parallelLinks;
  let bb84 = updates.bb84Links !== undefined ? updates.bb84Links : edge.bb84Links;
  let tf = updates.tfLinks !== undefined ? updates.tfLinks : edge.tfLinks;

  const changedParallel = updates.parallelLinks !== undefined;
  const changedBb84 = updates.bb84Links !== undefined;
  const changedTf = updates.tfLinks !== undefined;

  total = clampInt(total, 1, 1000);
  bb84 = clampInt(bb84, 0, 1000);
  tf = clampInt(tf, 0, 1000);

  if (changedTf && !changedParallel) {
    if (tf >= total) {
      bb84 = 0;
    } else {
      bb84 = total - tf;
    }
  }

  if (changedBb84 && !changedParallel) {
    if (bb84 >= total) {
      tf = 0;
    } else {
      tf = total - bb84;
    }
  }

  if (changedParallel) {
    if (tf > total) {
      tf = total;
      bb84 = 0;
    } else {
      bb84 = total - tf;
    }
  } else {
    total = Math.max(1, bb84 + tf);
  }

  return normalizeEdge({
    ...edge,
    parallelLinks: total,
    bb84Links: bb84,
    tfLinks: tf,
  });
}

/** True if endpoints are both attached to actual nodes. */
export function edgeHasBothNodes(edge: UIEdge): boolean {
  return Boolean(edge.a.nodeId && edge.b.nodeId);
}

/** Recompute derived physical length from endpoint coordinates. */
export function updateEdgeLength(edge: UIEdge): UIEdge {
  const dx = edge.a.x - edge.b.x;
  const dy = edge.a.y - edge.b.y;
  const lengthKm = Math.sqrt(dx * dx + dy * dy) * PIXELS_TO_KM;
  return { ...edge, channelLengthKm: Number.isFinite(lengthKm) ? lengthKm : 0 };
}

/**
 * Snap a floating edge's endpoint coordinates to their node's coordinates (if attached)
 * and update its length.
 */
export function syncEdgeWithNodes(edge: UIEdge, nodes: UINode[]): UIEdge {
  const lookup = new Map(nodes.map((n) => [n.id, n]));
  const aNode = edge.a.nodeId ? lookup.get(edge.a.nodeId) : null;
  const bNode = edge.b.nodeId ? lookup.get(edge.b.nodeId) : null;
  const next: UIEdge = {
    ...edge,
    a: {
      nodeId: edge.a.nodeId,
      x: aNode ? aNode.x : edge.a.x,
      y: aNode ? aNode.y : edge.a.y,
    },
    b: {
      nodeId: edge.b.nodeId,
      x: bNode ? bNode.x : edge.b.x,
      y: bNode ? bNode.y : edge.b.y,
    },
  };
  return updateEdgeLength(next);
}

/** Detach a node from all edges it participates in (used before deletion). */
export function removeNodeFromEdges(edges: UIEdge[], nodeId: string): UIEdge[] {
  return edges.map((edge) => {
    const a = edge.a.nodeId === nodeId ? { nodeId: null, x: edge.a.x, y: edge.a.y } : edge.a;
    const b = edge.b.nodeId === nodeId ? { nodeId: null, x: edge.b.x, y: edge.b.y } : edge.b;
    return updateEdgeLength({ ...edge, a, b, failed: edge.failed });
  });
}

/** Convenience predicate: does this demand reference the given node id. */
export function demandUsesNode(d: UIDemand, nodeId: string) {
  return d.s === nodeId || d.t === nodeId;
}

/** Ordered list of interaction modes for cycling or validation. */
export const graphModes: GraphMode[] = ["move", "select", "addNode", "addEdge", "addDemand", "addCharlie", "delete"];

/**
 * Produce a new graph where nodes are reassigned compact sequential ids (N1..Nn),
 * updating all referencing edges & demands. Returns the mapping for external bookkeeping.
 */
export function renumberGraph(
  nodes: UINode[],
  edges: UIEdge[],
  demands: UIDemand[]
): { nodes: UINode[]; edges: UIEdge[]; demands: UIDemand[]; idMap: Map<string, string> } {
  const idMap = new Map<string, string>();
  const newNodes = nodes.map((node, idx) => {
    const newId = `N${idx + 1}`;
    idMap.set(node.id, newId);
    const isCustom = node.customLabel;
    return {
      ...node,
      id: newId,
      label: isCustom ? node.label : newId,
      customLabel: isCustom,
    };
  });

  const remapEndpoint = (endpoint: EdgeEndpoint): EdgeEndpoint => {
    if (!endpoint.nodeId) return endpoint;
    const mapped = idMap.get(endpoint.nodeId);
    return mapped ? { ...endpoint, nodeId: mapped } : { ...endpoint, nodeId: null };
  };

  const newEdges = edges.map((edge) => {
    const updated = {
      ...edge,
      a: remapEndpoint(edge.a),
      b: remapEndpoint(edge.b),
    };
    return syncEdgeWithNodes(updated, newNodes);
  });

  const newDemands = demands
    .map((demand) => {
      const s = idMap.get(demand.s);
      const t = idMap.get(demand.t);
      if (!s || !t) return null;
      return { ...demand, s, t };
    })
    .filter((demand): demand is UIDemand => demand !== null);

  return { nodes: newNodes, edges: newEdges, demands: newDemands, idMap };
}
