/**
 * Trust classification for a node.
 * "T"  - Trusted node (can host measurement / key generation endpoints).
 * "UT" - Untrusted/Charlie / intermediate node (only supports TF style relays; BB84 between two UT nodes is disallowed).
 */
export type TrustLevel = "T" | "UT";

/** Supported units for demand volume entry. Stored order matches UI preference. */
export type VolumeUnit = "bit/s" | "kbit/s" | "Mbit/s" | "Gbit/s";

export const VOLUME_UNITS: VolumeUnit[] = ["bit/s", "kbit/s", "Mbit/s", "Gbit/s"];

export const VOLUME_UNIT_FACTORS: Record<VolumeUnit, number> = {
  "bit/s": 1,
  "kbit/s": 1_000,
  "Mbit/s": 1_000_000,
  "Gbit/s": 1_000_000_000,
} as const;

/**
 * Tunable physical / device parameters attached to each node.
 * These feed into the simplified key rate models in rates.ts.
 * All values are expressed in SI-compatible units (Hz, dimensionless efficiency, dB etc.).
 */
export type NodeParams = {
  /** Passive loss introduced by the node's switching / routing hardware (dB). */
  opticalSwitchLossDb: number;
  /** Emission repetition rate of the source associated with the node (pulses / second). */
  sourceRepetitionRate: number;
  /** Minimum intensity used in certain decoy style calculations (currently informational). */
  sourceMinIntensity: number;
  /** Average detector efficiency (0..1). */
  detectorEfficiency: number;
  /** Dark count probability approximation (used as linear factor here). */
  detectorDarkCount: number;
  /** Maximum detector event handling rate (Hz). */
  detectorDetectionRate: number;
};

/**
 * In‑canvas node representation with geometry + trust + device parameters.
 * label/customLabel allow operator naming while preserving stable ids for logic.
 */
export type UINode = {
  /** Stable identifier (e.g. "N1"). Renumbering may rewrite this. */
  id: string;
  /** Canvas X coordinate (pixels). */
  x: number;
  /** Canvas Y coordinate (pixels). */
  y: number;
  /** Trust state controlling allowable protocols. */
  trust: TrustLevel;
  /** Display label (can diverge from id if customLabel = true). */
  label: string;
  /** Whether the label was manually overridden by the operator. */
  customLabel: boolean;
} & NodeParams;

/**
 * One side of an edge. If nodeId is null the endpoint is currently "floating"
 * (e.g. while drawing a new edge) and x/y contain the provisional coordinates.
 */
export type EdgeEndpoint = {
  nodeId: string | null;
  x: number;
  y: number;
};

/**
 * Edge abstraction capturing physical link bundle plus per‑protocol allocation.
 * parallelLinks is the total count; bb84Links + tfLinks should be kept consistent with it.
 * forwardOnly/reverseOnly/bidirectional are placeholders for future directional modeling.
 */
export type UIEdge = {
  id: string;
  a: EdgeEndpoint;
  b: EdgeEndpoint;
  /** Marked failed edges are ignored by routing / rate calculations. */
  failed: boolean;
  /** Total number of physical (parallel) links in this bundle. */
  parallelLinks: number;
  /** Count of links allocated to BB84. */
  bb84Links: number;
  /** Count of links allocated to TF. */
  tfLinks: number;
  /** Reserved for directional modeling (unused currently). */
  forwardOnlyLinks: number;
  /** Reserved for directional modeling (unused currently). */
  reverseOnlyLinks: number;
  /** Count of links available bidirectionally (currently == parallelLinks). */
  bidirectionalLinks: number;
  /** Geodesic channel length (km) derived from canvas distance. */
  channelLengthKm: number;
  /** Fiber/channel attenuation per km (dB/km). */
  channelLossDbPerKm: number;
  /** Additional lumped loss (connectors, splices, etc.) (dB). */
  additionalLossDb: number;
};

/**
 * A point‑to‑point key volume request between source (s) and target (t) nodes.
 * selectedPathIndex allows the operator to pin a specific edge‑disjoint path
 * among the enumerated set (0 = default widest path).
 */
export type UIDemand = { 
  id: string; 
  s: string; 
  t: string; 
  /** Requested key volume (abstract units, used for capacity allocation). */
  volume: number;
  /** Preferred display unit for the operator; volume is stored in base units (bit/s). */
  volumeUnit: VolumeUnit;
  selectedPathIndex?: number; // Index of chosen disjoint path (if set)
};

/** Monte‑Carlo result series: for each k (number of random edge failures) a success probability. */
export type SimulationResults = { k: number; success: number }[];

/** Interaction modes for the canvas editing tool. */
export type GraphMode =
  | "move"
  | "select"
  | "addNode"
  | "addEdge"
  | "addDemand"
  | "addCharlie"
  | "delete";
