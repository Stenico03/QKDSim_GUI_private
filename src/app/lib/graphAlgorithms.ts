import { UINode, UIEdge } from "./graphTypes";

/**
 * Graph algorithm primitives used by the UI for routing / path inspection.
 * Includes:
 *  - Simple distance helper (Euclidean in canvas space)
 *  - Reachability (BFS)
 *  - Edge‑disjoint maximum path count via unit capacity max‑flow (Edmonds‑Karp style)
 *  - Extraction of actual edge‑disjoint paths by repeated augmentation tracking flow.
 *
 * Notes:
 *  - Edges are undirected; we model them with a single capacity that can carry one unit of flow per parallel link allocation (bb84+tf or fallback to parallelLinks if both zero).
 *  - We aggregate multiple UIEdge objects between the same node pair into a single capacity entry.
 *  - For path enumeration we push augmenting paths until no more residual path exists or maxPaths reached.
 */

/** Euclidean distance helper (canvas units). */
export function dist(a: { x: number; y: number }, b: { x: number; y: number }) {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

/** Internal: both endpoints anchored to nodes. */
function edgeHasFullNodes(edge: UIEdge) {
  return Boolean(edge.a.nodeId && edge.b.nodeId);
}

/** Recalculate & return edges with up-to-date endpoint coordinates & derived channelLengthKm. */
export function computeEdgeLengths(nodes: UINode[], edges: UIEdge[]) {
  const lookup = new Map(nodes.map((n) => [n.id, n]));
  return edges.map((edge) => {
    const aNode = edge.a.nodeId ? lookup.get(edge.a.nodeId) : null;
    const bNode = edge.b.nodeId ? lookup.get(edge.b.nodeId) : null;
    const ax = aNode ? aNode.x : edge.a.x;
    const ay = aNode ? aNode.y : edge.a.y;
    const bx = bNode ? bNode.x : edge.b.x;
    const by = bNode ? bNode.y : edge.b.y;
    const length = Math.hypot(ax - bx, ay - by);
    return { ...edge, channelLengthKm: length, a: { ...edge.a, x: ax, y: ay }, b: { ...edge.b, x: bx, y: by } };
  });
}

/** Breadth‑first search reachability ignoring failed or partial edges. */
export function hasPath(nodes: UINode[], edges: UIEdge[], s: string, t: string) {
  if (s === t) return true;
  const nodeIds = new Set(nodes.map((n) => n.id));
  if (!nodeIds.has(s) || !nodeIds.has(t)) return false;
  const adj = new Map<string, string[]>();
  nodes.forEach((n) => adj.set(n.id, []));
  for (const e of edges) {
    if (e.failed) continue;
    if (!edgeHasFullNodes(e)) continue;
    const u = e.a.nodeId!;
    const v = e.b.nodeId!;
    if (!nodeIds.has(u) || !nodeIds.has(v)) continue;
    adj.get(u)!.push(v);
    adj.get(v)!.push(u);
  }
  const q = [s];
  const seen = new Set([s]);
  while (q.length) {
    const u = q.shift()!;
    if (u === t) return true;
    for (const v of adj.get(u) ?? []) {
      if (!seen.has(v)) {
        seen.add(v);
        q.push(v);
      }
    }
  }
  return false;
}

/**
 * Compute max number of edge‑disjoint s‑t paths using a unit capacity undirected flow model.
 * Returns Infinity if s==t for caller convenience; 0 if either node missing.
 */
export function maxEdgeDisjointPaths(nodes: UINode[], edges: UIEdge[], s: string, t: string) {
  if (s === t) return Infinity;
  const nodeIds = new Set(nodes.map((n) => n.id));
  if (!nodeIds.has(s) || !nodeIds.has(t)) return 0;

  const E = new Map<string, { a: string; b: string; flow: number; cap: number }>();
  const adj = new Map<string, { to: string; key: string }[]>();
  nodes.forEach((n) => adj.set(n.id, []));

  for (const edge of edges) {
    if (edge.failed || !edgeHasFullNodes(edge)) continue;
    const u = edge.a.nodeId!;
    const v = edge.b.nodeId!;
    const key = u < v ? `${u}|${v}` : `${v}|${u}`;
    const capacity = Math.max(0, edge.bb84Links + edge.tfLinks) || edge.parallelLinks;
    if (capacity <= 0) continue;
    if (!E.has(key)) {
      const a = u < v ? u : v;
      const b = u < v ? v : u;
      E.set(key, { a, b, flow: 0, cap: capacity });
      adj.get(a)!.push({ to: b, key });
      adj.get(b)!.push({ to: a, key });
    } else {
      E.get(key)!.cap += capacity;
    }
  }

  let total = 0;
  const S = s;
  const T = t;

  while (true) {
    const prev = new Map<string, { p: string | null; key: string | null }>();
    const q = [S];
    prev.set(S, { p: null, key: null });

    bfs: while (q.length) {
      const u = q.shift()!;
      if (u === T) break bfs;
      for (const { to, key } of adj.get(u) ?? []) {
        if (prev.has(to)) continue;
        const e = E.get(key)!;
        const fwd = u === e.a && to === e.b;
        const bwd = u === e.b && to === e.a;
        if (fwd && e.flow < e.cap) {
          prev.set(to, { p: u, key });
          q.push(to);
        } else if (bwd && e.flow > -e.cap) {
          prev.set(to, { p: u, key });
          q.push(to);
        }
      }
    }

    if (!prev.has(T)) break;

    let v = T;
    while (prev.get(v)?.p !== null) {
      const { p, key } = prev.get(v)!;
      const e = E.get(key!)!;
      if (p === e.a && v === e.b) e.flow += 1;
      else if (p === e.b && v === e.a) e.flow -= 1;
      v = p!;
    }
    total += 1;
  }

  return total;
}

/**
 * Enumerate up to maxPaths edge‑disjoint paths. Each path is represented as an array of UIEdge ids
 * in traversal order. The enumeration order corresponds to successive augmenting paths discovered
 * by BFS in the residual graph (not globally optimal ordering by any weight).
 */
export function findEdgeDisjointPaths(
  nodes: UINode[],
  edges: UIEdge[],
  s: string,
  t: string,
  maxPaths: number = 999
): string[][] {
  if (s === t) return [];
  const nodeIds = new Set(nodes.map((n) => n.id));
  if (!nodeIds.has(s) || !nodeIds.has(t)) return [];

  const E = new Map<string, { a: string; b: string; flow: number; cap: number }>();
  const adj = new Map<string, { to: string; key: string }[]>();
  nodes.forEach((n) => adj.set(n.id, []));

  for (const edge of edges) {
    if (edge.failed || !edgeHasFullNodes(edge)) continue;
    const u = edge.a.nodeId!;
    const v = edge.b.nodeId!;
    const key = u < v ? `${u}|${v}` : `${v}|${u}`;
    const capacity = Math.max(0, edge.bb84Links + edge.tfLinks) || edge.parallelLinks;
    if (capacity <= 0) continue;
    if (!E.has(key)) {
      const a = u < v ? u : v;
      const b = u < v ? v : u;
      E.set(key, { a, b, flow: 0, cap: capacity });
      adj.get(a)!.push({ to: b, key });
      adj.get(b)!.push({ to: a, key });
    } else {
      E.get(key)!.cap += capacity;
    }
  }

  const paths: string[][] = [];

  function edgeIdFor(u: string, v: string): string | null {
    const match = edges.find((edge) => {
      if (!edgeHasFullNodes(edge)) return false;
      const eu = edge.a.nodeId!;
      const ev = edge.b.nodeId!;
      return (eu === u && ev === v) || (eu === v && ev === u);
    });
    return match?.id ?? null;
  }

  while (paths.length < maxPaths) {
    const prev = new Map<string, { p: string | null; key: string | null }>();
    const q = [s];
    prev.set(s, { p: null, key: null });

    bfs: while (q.length) {
      const u = q.shift()!;
      if (u === t) break bfs;
      for (const { to, key } of adj.get(u) ?? []) {
        if (prev.has(to)) continue;
        const e = E.get(key)!;
        const fwd = u === e.a && to === e.b;
        const bwd = u === e.b && to === e.a;
        if (fwd && e.flow < e.cap) {
          prev.set(to, { p: u, key });
          q.push(to);
        } else if (bwd && e.flow > -e.cap) {
          prev.set(to, { p: u, key });
          q.push(to);
        }
      }
    }

    if (!prev.has(t)) break;

    const path: string[] = [];
    let v = t;
    while (prev.get(v)?.p !== null) {
      const { p, key } = prev.get(v)!;
      const e = E.get(key!)!;
      const id = edgeIdFor(p!, v);
      if (id) path.push(id);
      if (p === e.a && v === e.b) e.flow += 1;
      else if (p === e.b && v === e.a) e.flow -= 1;
      v = p!;
    }
    paths.push(path.reverse());
  }

  return paths;
}
