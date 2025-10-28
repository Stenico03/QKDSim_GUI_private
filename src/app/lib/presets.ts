import { UIDemand, UINode, UIEdge } from "./graphTypes";
import { createNode, createEdge, createEdgeEndpoint, uid, newNodeId } from "./graphUtils";

/**
 * Predefined topology generators and id utilities.
 * ringPreset: Places nodes uniformly on a circle and connects them in a ring.
 * gridPreset: Cartesian grid with 4-neighbor connectivity.
 * newEdgeId / newDemandId: Lightweight unique-ish id helpers for ad-hoc additions.
 */

/** Create an n-node ring with a single demand diametrically across the ring. */
export function ringPreset(n = 8, radius = 200) {
  const centerX = 380;
  const centerY = 230;
  const nodes: UINode[] = Array.from({ length: n }, (_, i) => {
    const angle = (2 * Math.PI * i) / n;
    const x = centerX + radius * Math.cos(angle);
    const y = centerY + radius * Math.sin(angle);
    return createNode(`N${i + 1}`, x, y);
  });

  const edges: UIEdge[] = Array.from({ length: n }, (_, i) => {
    const a = nodes[i];
    const b = nodes[(i + 1) % n];
    return createEdge(
      `E${i + 1}`,
      createEdgeEndpoint({ nodeId: a.id, x: a.x, y: a.y }),
      createEdgeEndpoint({ nodeId: b.id, x: b.x, y: b.y })
    );
  });

  const demands: UIDemand[] = [
    { id: "D1", s: nodes[0].id, t: nodes[Math.floor(n / 2)].id, volume: 100 },
  ];

  return { nodes, edges, demands };
}

/** Create a rows x cols rectangular grid, horizontal & vertical edges only, with two diagonal demands. */
export function gridPreset(rows = 3, cols = 4, gap = 150) {
  const startX = 120;
  const startY = 90;
  const nodes: UINode[] = [];

  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const id = `N${r}-${c}`;
      const x = startX + c * gap;
      const y = startY + r * gap;
      nodes.push(createNode(id, x, y));
    }
  }

  const nodeAt = (r: number, c: number) => nodes.find((n) => n.id === `N${r}-${c}`)!;
  const edges: UIEdge[] = [];

  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      if (c + 1 < cols) {
        const a = nodeAt(r, c);
        const b = nodeAt(r, c + 1);
        edges.push(
          createEdge(
            `E${r}-${c}-h`,
            createEdgeEndpoint({ nodeId: a.id, x: a.x, y: a.y }),
            createEdgeEndpoint({ nodeId: b.id, x: b.x, y: b.y })
          )
        );
      }
      if (r + 1 < rows) {
        const a = nodeAt(r, c);
        const b = nodeAt(r + 1, c);
        edges.push(
          createEdge(
            `E${r}-${c}-v`,
            createEdgeEndpoint({ nodeId: a.id, x: a.x, y: a.y }),
            createEdgeEndpoint({ nodeId: b.id, x: b.x, y: b.y })
          )
        );
      }
    }
  }

  const demands: UIDemand[] = [
    { id: "D1", s: nodeAt(0, 0).id, t: nodeAt(rows - 1, cols - 1).id, volume: 100 },
    { id: "D2", s: nodeAt(0, cols - 1).id, t: nodeAt(rows - 1, 0).id, volume: 100 },
  ];

  return { nodes, edges, demands };
}

/** Generate a unique edge id not present in existing (uses random suffix). */
export function newEdgeId(existing: UIEdge[]) {
  let candidate = `E${uid()}`;
  while (existing.some((edge) => edge.id === candidate)) {
    candidate = `E${uid()}`;
  }
  return candidate;
}

/** Generate a demand id (D#) avoiding collisions; random fallback if needed. */
export function newDemandId(existing: UIDemand[]) {
  let candidate = `D${existing.length + 1}`;
  const taken = new Set(existing.map((d) => d.id));
  while (taken.has(candidate)) {
    candidate = `D${uid()}`;
  }
  return candidate;
}
