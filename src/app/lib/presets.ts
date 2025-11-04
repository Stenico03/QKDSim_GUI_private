import { UIDemand, UINode, UIEdge } from "./graphTypes";
import { createNode, createEdge, createEdgeEndpoint, uid } from "./graphUtils";

/**
 * Predefined topology generators and id utilities.
 * threeDisjointPreset: Three independent BB84 paths between two users.
 * twinFieldPreset: Minimal Twin-Field example (two users via an untrusted Charlie).
 * hybridTfBb84Preset: Parallel TF and BB84 routes between the same pair of users.
 * newEdgeId / newDemandId: Lightweight unique-ish id helpers for ad-hoc additions.
 */

const DEFAULT_DEMAND_VOLUME_BITS = 0.5 * 1_000_000; // 0.5 Mbit/s expressed in bit/s

export function threeDisjointPreset() {
  const userA = createNode("U1", 160, 260, "T");
  const userB = createNode("U2", 620, 260, "T");
  const relayTop = createNode("R1", 360, 150, "T");
  const relayMid = createNode("R2", 360, 260, "T");
  const relayBottom = createNode("R3", 360, 370, "T");

  const nodes: UINode[] = [userA, userB, relayTop, relayMid, relayBottom];
  const edges: UIEdge[] = [
    createEdge(
      "E1",
      createEdgeEndpoint({ nodeId: userA.id, x: userA.x, y: userA.y }),
      createEdgeEndpoint({ nodeId: relayTop.id, x: relayTop.x, y: relayTop.y })
    ),
    createEdge(
      "E2",
      createEdgeEndpoint({ nodeId: relayTop.id, x: relayTop.x, y: relayTop.y }),
      createEdgeEndpoint({ nodeId: userB.id, x: userB.x, y: userB.y })
    ),
    createEdge(
      "E3",
      createEdgeEndpoint({ nodeId: userA.id, x: userA.x, y: userA.y }),
      createEdgeEndpoint({ nodeId: relayMid.id, x: relayMid.x, y: relayMid.y })
    ),
    createEdge(
      "E4",
      createEdgeEndpoint({ nodeId: relayMid.id, x: relayMid.x, y: relayMid.y }),
      createEdgeEndpoint({ nodeId: userB.id, x: userB.x, y: userB.y })
    ),
    createEdge(
      "E5",
      createEdgeEndpoint({ nodeId: userA.id, x: userA.x, y: userA.y }),
      createEdgeEndpoint({ nodeId: relayBottom.id, x: relayBottom.x, y: relayBottom.y })
    ),
    createEdge(
      "E6",
      createEdgeEndpoint({ nodeId: relayBottom.id, x: relayBottom.x, y: relayBottom.y }),
      createEdgeEndpoint({ nodeId: userB.id, x: userB.x, y: userB.y })
    ),
  ];

  const demands: UIDemand[] = [
    { id: "D1", s: userA.id, t: userB.id, volume: DEFAULT_DEMAND_VOLUME_BITS, volumeUnit: "Mbit/s" },
  ];

  return { nodes, edges, demands };
}

export function twinFieldPreset() {
  const userA = createNode("U1", 200, 260, "T");
  const userB = createNode("U2", 560, 260, "T");
  const charlie = createNode("C1", 380, 260, "UT");

  const nodes: UINode[] = [userA, userB, charlie];
  const edges: UIEdge[] = [
    createEdge(
      "TF1",
      createEdgeEndpoint({ nodeId: userA.id, x: userA.x, y: userA.y }),
      createEdgeEndpoint({ nodeId: charlie.id, x: charlie.x, y: charlie.y }),
      { parallelLinks: 1, bb84Links: 0, tfLinks: 1 }
    ),
    createEdge(
      "TF2",
      createEdgeEndpoint({ nodeId: charlie.id, x: charlie.x, y: charlie.y }),
      createEdgeEndpoint({ nodeId: userB.id, x: userB.x, y: userB.y }),
      { parallelLinks: 1, bb84Links: 0, tfLinks: 1 }
    ),
  ];

  const demands: UIDemand[] = [
    { id: "D1", s: userA.id, t: userB.id, volume: DEFAULT_DEMAND_VOLUME_BITS, volumeUnit: "Mbit/s" },
  ];

  return { nodes, edges, demands };
}

export function hybridTfBb84Preset() {
  const userA = createNode("U1", 180, 260, "T");
  const userB = createNode("U2", 600, 260, "T");
  const charlie = createNode("C1", 390, 200, "UT");
  const relay = createNode("R1", 390, 340, "T");

  const nodes: UINode[] = [userA, userB, charlie, relay];
  const edges: UIEdge[] = [
    createEdge(
      "TF_A",
      createEdgeEndpoint({ nodeId: userA.id, x: userA.x, y: userA.y }),
      createEdgeEndpoint({ nodeId: charlie.id, x: charlie.x, y: charlie.y }),
      { parallelLinks: 1, bb84Links: 0, tfLinks: 1 }
    ),
    createEdge(
      "TF_B",
      createEdgeEndpoint({ nodeId: charlie.id, x: charlie.x, y: charlie.y }),
      createEdgeEndpoint({ nodeId: userB.id, x: userB.x, y: userB.y }),
      { parallelLinks: 1, bb84Links: 0, tfLinks: 1 }
    ),
    createEdge(
      "BB84_A",
      createEdgeEndpoint({ nodeId: userA.id, x: userA.x, y: userA.y }),
      createEdgeEndpoint({ nodeId: relay.id, x: relay.x, y: relay.y }),
      { parallelLinks: 1, bb84Links: 1, tfLinks: 0 }
    ),
    createEdge(
      "BB84_B",
      createEdgeEndpoint({ nodeId: relay.id, x: relay.x, y: relay.y }),
      createEdgeEndpoint({ nodeId: userB.id, x: userB.x, y: userB.y }),
      { parallelLinks: 1, bb84Links: 1, tfLinks: 0 }
    ),
  ];

  const demands: UIDemand[] = [
    { id: "D1", s: userA.id, t: userB.id, volume: DEFAULT_DEMAND_VOLUME_BITS, volumeUnit: "Mbit/s" },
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
