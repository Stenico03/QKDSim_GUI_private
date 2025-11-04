import { DemandStats } from "../components/panels/DemandsPanel";
import { SimulationResults, UIEdge, UIDemand, UINode, VolumeUnit, VOLUME_UNIT_FACTORS } from "./graphTypes";
import { formatRate } from "./rates";

const FALLBACK_APP_VERSION = "0.1.0";

export type ReportNetworkSummaryRow = {
  label: string;
  value: string;
};

export type ReportDemandEntry = {
  id: string;
  sourceId: string;
  targetId: string;
  source: string;
  target: string;
  requested: number;
  delivered: number;
  requestedLabel: string;
  deliveredLabel: string;
  satisfied: boolean;
  minCut: number;
  tRobust: boolean;
  pathRank?: number | null;
  pathsCount?: number | null;
  routeLabel?: string;
  routeLengthKm?: number | null;
  totalLossDb?: number | null;
  limitingEdges: { id: string; label: string }[];
  limitingSummary: string;
  reason?: string | null;
};

export type ReportEdgeEntry = {
  id: string;
  label: string;
  lengthKm: number;
  bb84Links: number;
  tfLinks: number;
  parallel: number;
  channelLoss: number;
  additionalLoss: number;
  bb84PerLink: number;
  tfPerLink: number;
  bb84Label: string;
  tfLabel: string;
  failed: boolean;
};

export type ReportNodeEntry = {
  id: string;
  label: string;
  trust: string;
  position: string;
  involvedInDemands: boolean;
  opticalSwitchLossDb: number;
  sourceRepetitionRate: number;
  sourceMinIntensity: number;
  detectorEfficiency: number;
  detectorDarkCount: number;
  detectorDetectionRate: number;
};

export type ReportSummary = {
  appVersion: string;
  generatedAtIso: string;
  generatedAtLabel: string;
  totalNodes: number;
  clientsCount: number;
  trustedNodes: number;
  untrustedNodes: number;
  totalEdges: number;
  activeEdges: number;
  failedEdges: number;
  bb84EnabledEdges: number;
  tfEnabledEdges: number;
  totalDemands: number;
  satisfiedDemands: number;
  totalLengthKm: number;
  totalParallelLinks: number;
  tRequested: number;
  tSatisfied: boolean;
  bb84TotalLabel: string;
  tfTotalLabel: string;
  networkTypeLabel: string;
};

export type ReportMetadataEntry = { label: string; value: string };

export type ReportMonteCarloEntry = {
  k: number;
  success: number;
  successLabel: string;
};

export type ReportData = {
  summary: ReportSummary;
  networkSummaryRows: ReportNetworkSummaryRow[];
  nodes: ReportNodeEntry[];
  edges: ReportEdgeEntry[];
  demands: ReportDemandEntry[];
  metadata: ReportMetadataEntry[];
  monteCarlo: ReportMonteCarloEntry[];
  resultsFootnotes: string[];
  pathGuidance: string[];
  notes: string[];
  networkFigure?: { dataUrl: string; width: number; height: number } | null;
};

function classifyNetworkType(args: {
  trustedNodes: number;
  untrustedNodes: number;
  bb84Edges: number;
  tfEdges: number;
}): string {
  const { trustedNodes, untrustedNodes, bb84Edges, tfEdges } = args;
  const hasTrusted = trustedNodes > 0;
  const hasUntrusted = untrustedNodes > 0;
  const hasBb84 = bb84Edges > 0;
  const hasTf = tfEdges > 0;

  if (hasUntrusted && hasTf) return "Hybrid trusted/untrusted TF-enabled network";
  if (hasUntrusted && hasBb84) return "Hybrid trusted/untrusted BB84 network";
  if (hasTf && hasBb84) return "Hybrid BB84 + TF network";
  if (hasTf) return "TF-QKD network";
  if (hasTrusted) return "Trusted BB84 network";
  return "Mixed topology";
}

export function buildReportData(params: {
  nodes: UINode[];
  edges: UIEdge[];
  demands: UIDemand[];
  demandStats: DemandStats[];
  labelFor: (id: string) => string;
  t: number;
  tSatisfied: boolean;
  bb84Total: number;
  tfTotal: number;
  edgeRateMap: Map<
    string,
    { perLinkRate: number; bb84PerLink: number; tfPerLink: number }
  >;
  routingAware: boolean;
  mcResults: SimulationResults;
  mcTrials: number;
  mcMaxK: number;
  defaultDemandVolume: number;
  defaultDemandVolumeUnit: VolumeUnit;
}): ReportData {
  const {
    nodes,
    edges,
    demands,
    demandStats,
    labelFor,
    t,
    tSatisfied,
    bb84Total,
    tfTotal,
    edgeRateMap,
    routingAware,
    mcResults,
    mcTrials,
    mcMaxK,
    defaultDemandVolume,
    defaultDemandVolumeUnit,
  } = params;

  const generatedAt = new Date();
  const demandStatMap = new Map(demandStats.map((stat) => [stat.id, stat]));
  const appVersion = process.env.NEXT_PUBLIC_APP_VERSION ?? FALLBACK_APP_VERSION;

  const involvedNodeIds = new Set<string>();
  const edgeMap = new Map(edges.map((edge) => [edge.id, edge]));

  const demandEntries: ReportDemandEntry[] = demands.map((demand) => {
    const stat = demandStatMap.get(demand.id);
    const delivered = stat?.rate ?? 0;
    const satisfied = stat?.meetsVolume ?? false;
    const minCut = stat?.k ?? 0;
    const tRobust = stat?.ok ?? false;
    const pathRank = typeof stat?.pathRank === "number" ? stat.pathRank + 1 : null;
    const pathsCount = stat?.pathsCount ?? null;
    const route = stat?.route ?? [];
    const routeLabel = (() => {
      if (!route || route.length === 0) return "(no routed path)";
      const fragments: string[] = [];
      route.forEach((segment, index) => {
        if (index === 0) fragments.push(labelFor(segment.from));
        const arrow = segment.direction === "forward" ? "→" : segment.direction === "reverse" ? "←" : "↔";
        fragments.push(`${arrow} ${labelFor(segment.to)}`);
      });
      return fragments.join(" ");
    })();

    let routeLengthKm: number | null = null;
    let totalLossDb: number | null = null;
    if (route && route.length > 0) {
      let distance = 0;
      let loss = 0;
      route.forEach((segment) => {
        const edge = edgeMap.get(segment.edgeId);
        if (!edge) return;
        distance += edge.channelLengthKm;
        loss += edge.channelLossDbPerKm * edge.channelLengthKm + edge.additionalLossDb;
      });
      routeLengthKm = Number(distance.toFixed(2));
      totalLossDb = Number(loss.toFixed(2));
    }

    const limitingEdgesRaw = stat?.limitingEdges ?? [];
    const limitingEdges = limitingEdgesRaw.map((item) => ({ id: item.edgeId, label: item.label }));
    const limitingSummary = limitingEdges.length
      ? limitingEdges.map((item) => `${item.id} (${item.label})`).join(", ")
      : "n/a";

    involvedNodeIds.add(demand.s);
    involvedNodeIds.add(demand.t);

    const requestUnit = demand.volumeUnit ?? "bit/s";
    const requestFactor = VOLUME_UNIT_FACTORS[requestUnit] ?? 1;
    const requestedDisplay = requestFactor > 0 ? demand.volume / requestFactor : demand.volume;

    return {
      id: demand.id,
      sourceId: demand.s,
      targetId: demand.t,
      source: labelFor(demand.s),
      target: labelFor(demand.t),
      requested: demand.volume,
      delivered,
      requestedLabel: `${requestedDisplay.toFixed(2)} ${requestUnit}`,
      deliveredLabel: formatRate(delivered),
      satisfied,
      minCut,
      tRobust,
      pathRank,
      pathsCount,
      routeLabel,
      routeLengthKm,
      totalLossDb,
      limitingEdges,
      limitingSummary,
      reason: stat?.reason ?? null,
    };
  });

  const nodeEntries: ReportNodeEntry[] = nodes.map((node) => ({
    id: node.id,
    label: labelFor(node.id),
    trust: node.trust === "T" ? "Trusted" : "Untrusted",
    position: `(${Math.round(node.x)}, ${Math.round(node.y)})`,
    involvedInDemands: involvedNodeIds.has(node.id),
    opticalSwitchLossDb: node.opticalSwitchLossDb,
    sourceRepetitionRate: node.sourceRepetitionRate,
    sourceMinIntensity: node.sourceMinIntensity,
    detectorEfficiency: node.detectorEfficiency,
    detectorDarkCount: node.detectorDarkCount,
    detectorDetectionRate: node.detectorDetectionRate,
  }));

  let totalLength = 0;
  let totalParallel = 0;
  let activeEdges = 0;
  let bb84EnabledEdges = 0;
  let tfEnabledEdges = 0;

  const edgeEntries: ReportEdgeEntry[] = edges.map((edge) => {
    const aLabel = edge.a.nodeId ? labelFor(edge.a.nodeId) : "(unassigned)";
    const bLabel = edge.b.nodeId ? labelFor(edge.b.nodeId) : "(unassigned)";
    const label = `${aLabel} – ${bLabel}`;
    totalLength += edge.channelLengthKm;
    totalParallel += edge.parallelLinks;
    if (!edge.failed) activeEdges += 1;
    if (edge.bb84Links > 0) bb84EnabledEdges += 1;
    if (edge.tfLinks > 0) tfEnabledEdges += 1;
    const rateInfo = edgeRateMap.get(edge.id);
    const bb84PerLink = rateInfo?.bb84PerLink ?? 0;
    const tfPerLink = rateInfo?.tfPerLink ?? 0;
    return {
      id: edge.id,
      label,
      lengthKm: edge.channelLengthKm,
      bb84Links: edge.bb84Links,
      tfLinks: edge.tfLinks,
      parallel: edge.parallelLinks,
      channelLoss: edge.channelLossDbPerKm,
      additionalLoss: edge.additionalLossDb,
      bb84PerLink,
      tfPerLink,
      bb84Label: formatRate(bb84PerLink),
      tfLabel: formatRate(tfPerLink),
      failed: edge.failed,
    };
  });

  const satisfiedDemands = demandEntries.filter((entry) => entry.satisfied).length;
  const trustedNodes = nodes.filter((node) => node.trust === "T").length;
  const untrustedNodes = nodes.length - trustedNodes;
  const clientsCount = involvedNodeIds.size;

  const networkTypeLabel = classifyNetworkType({
    trustedNodes,
    untrustedNodes,
    bb84Edges: bb84EnabledEdges,
    tfEdges: tfEnabledEdges,
  });

  const summary: ReportSummary = {
    appVersion,
    generatedAtIso: generatedAt.toISOString(),
    generatedAtLabel: generatedAt.toLocaleString(),
    totalNodes: nodes.length,
    clientsCount,
    trustedNodes,
    untrustedNodes,
    totalEdges: edges.length,
    activeEdges,
    failedEdges: edges.length - activeEdges,
    bb84EnabledEdges,
    tfEnabledEdges,
    totalDemands: demands.length,
    satisfiedDemands,
    totalLengthKm: Number(totalLength.toFixed(2)),
    totalParallelLinks: totalParallel,
    tRequested: t,
    tSatisfied,
    bb84TotalLabel: formatRate(bb84Total),
    tfTotalLabel: formatRate(tfTotal),
    networkTypeLabel,
  };

  const networkSummaryRows: ReportNetworkSummaryRow[] = [
    { label: "Network Type", value: summary.networkTypeLabel },
    { label: "Number of Clients", value: String(summary.clientsCount) },
    { label: "Number of Trusted Nodes", value: String(summary.trustedNodes) },
    { label: "Number of Untrusted Relays", value: String(summary.untrustedNodes) },
    { label: "Total Parallel Links", value: String(summary.totalParallelLinks) },
  ];

  if (summary.bb84EnabledEdges > 0) {
    networkSummaryRows.push({
      label: "Edges with BB84 capacity",
      value: String(summary.bb84EnabledEdges),
    });
  }
  if (summary.tfEnabledEdges > 0) {
    networkSummaryRows.push({
      label: "Edges with TF capacity",
      value: String(summary.tfEnabledEdges),
    });
  }

  const metadata: ReportMetadataEntry[] = [
    { label: "Generated on", value: summary.generatedAtLabel },
    { label: "App version", value: summary.appVersion },
    { label: "Total nodes", value: String(summary.totalNodes) },
    { label: "Trusted nodes", value: String(summary.trustedNodes) },
    { label: "Untrusted nodes", value: String(summary.untrustedNodes) },
    { label: "Active edges", value: `${summary.activeEdges}/${summary.totalEdges}` },
    { label: "Total demands", value: String(summary.totalDemands) },
    { label: "Demands satisfied", value: `${summary.satisfiedDemands}/${summary.totalDemands}` },
    { label: "Total fiber length", value: `${summary.totalLengthKm.toFixed(2)} km` },
    { label: "Parallel links", value: String(summary.totalParallelLinks) },
    { label: "Routing awareness", value: routingAware ? "Enabled" : "Disabled" },
    {
      label: "Default demand volume",
      value: `${(defaultDemandVolume / (VOLUME_UNIT_FACTORS[defaultDemandVolumeUnit] ?? 1)).toFixed(2)} ${defaultDemandVolumeUnit}`,
    },
    { label: "Monte Carlo trials per K", value: String(mcTrials) },
    { label: "Monte Carlo max K", value: String(mcMaxK) },
  ];

  const monteCarlo: ReportMonteCarloEntry[] = mcResults.map((entry) => ({
    k: entry.k,
    success: entry.success,
    successLabel: `${entry.success.toFixed(1)} %`,
  }));

  const resultsFootnotes = [
    "Total distance aggregates the fibre length of every segment that participates in the selected rate-determining path.",
    "Total channel loss combines per-kilometre attenuation with the additional connector loss configured on each edge.",
    "Delivered key rate reflects the bottleneck bundle along the routed path. Requested volume is the operator target for the demand.",
    "Rate-limiting edges list the path segments whose per-link rate matches the bottleneck value.",
    `Robustness is evaluated as min-cut ≥ t + 1 with t = ${t}.`,
  ];

  const pathGuidance = [
    "Example 1: a path 1 → 2 → 3 indicates optical switches only; the length is the sum of edges (1-2) and (2-3).",
    "Example 2: 1 → 2 ← 3 shows an untrusted intermediate node enabling TF-style relaying between the two trusted endpoints.",
    "Example 3: 1 → 2 → 3, 3 → 4 → 5 denotes two edge-disjoint segments chaining through a trusted relay; commas separate the segments ranked by key rate.",
    "Example 4: if no routed path exists, the row reports “(no routed path)” and the demand will necessarily be unsatisfied.",
  ];

  const notes = [
    "Rates are expressed in bit/s.",
    summary.tSatisfied
      ? `Network is t-robust for t = ${summary.tRequested}.`
      : `Network is not t-robust for t = ${summary.tRequested}.`,
  ];

  if (monteCarlo.length > 0) {
    notes.push(
      "Monte Carlo reliability estimates indicate the percentage of random edge failure scenarios where all demands remain connected."
    );
  }

  const routesIncluded = demandEntries.some(
    (entry) => entry.routeLabel && entry.routeLabel !== "(no routed path)"
  );
  if (routesIncluded) {
    notes.push(
      "Route strings use arrows to indicate traversal direction; path ranks are 1-indexed across edge-disjoint alternatives."
    );
  }

  return {
    summary,
    networkSummaryRows,
    nodes: nodeEntries,
    edges: edgeEntries,
    demands: demandEntries,
    metadata,
    monteCarlo,
    resultsFootnotes,
    pathGuidance,
    notes,
  };
}
