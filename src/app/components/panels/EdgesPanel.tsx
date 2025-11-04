"use client";

import React, { useEffect, useRef } from "react";
import { ActionWrap } from "../ui/HelpBadge";
import { Input } from "../ui/input";
import { UINode, UIEdge } from "../../lib/graphTypes";
import { parseOrDefault } from "../../lib/graphUtils";
import { formatRate, computeBb84RatePerLink, computeTfRatePerLink } from "../../lib/rates";

export type EdgesPanelProps = {
  edges: UIEdge[];
  nodes: UINode[];
  tfWarnings: Map<string, string>;
  edgeOccupancy?: Map<string, { demandId: string; links: number }[]>;
  selectedEdgeId: string | null;
  onParallelLinksChange: (edgeId: string, value: number) => void;
  onProtocolAllocationChange: (edgeId: string, kind: "bb84" | "tf", value: number) => void;
  onLossChange: (edgeId: string, field: "channelLossDbPerKm" | "additionalLossDb", value: number) => void;
  onToggleFailed: (edgeId: string) => void;
  onRemoveEdge: (edgeId: string) => void;
  onCreateNode: (edgeId: string, endpoint: "a" | "b") => void;
  onOpenRateInfo: (edgeId: string) => void;
  onSelectEdge: (edgeId: string) => void;
  nodeDisplayNames?: Map<string, { primary: string; base: string }>;
};

function getNode(nodes: UINode[], nodeId: string | null) {
  return nodeId ? nodes.find((n) => n.id === nodeId) ?? null : null;
}

export function EdgesPanel({
  edges,
  nodes,
  tfWarnings,
  edgeOccupancy,
  selectedEdgeId,
  onParallelLinksChange,
  onProtocolAllocationChange,
  onLossChange,
  onToggleFailed,
  onRemoveEdge,
  onCreateNode,
  onOpenRateInfo,
  onSelectEdge,
  nodeDisplayNames,
}: EdgesPanelProps) {
  const listRef = useRef<HTMLDivElement | null>(null);
  const handleFocus = (event: React.FocusEvent<HTMLInputElement>) => event.target.select();

  useEffect(() => {
    if (!selectedEdgeId || !listRef.current) return;
    const target = listRef.current.querySelector<HTMLElement>(`[data-edge-card="${selectedEdgeId}"]`);
    target?.scrollIntoView({ behavior: "smooth", block: "nearest" });
  }, [selectedEdgeId]);

  return (
    <div ref={listRef} className="space-y-2 max-h-[420px] overflow-y-auto">
      {edges.length === 0 && (
        <div className="text-sm text-muted-foreground">Add edges from the canvas using the Edge tool.</div>
      )}
      {edges.map((edge) => {
        const aNode = getNode(nodes, edge.a.nodeId);
        const bNode = getNode(nodes, edge.b.nodeId);
        const warning = tfWarnings.get(edge.id);
        const bb84PerLink = computeBb84RatePerLink(edge, aNode ?? undefined, bNode ?? undefined);
        const tfPerLink = computeTfRatePerLink(edge, aNode ?? undefined, bNode ?? undefined, !warning);
        const hasMissingNode = !edge.a.nodeId || !edge.b.nodeId;
        const selected = selectedEdgeId === edge.id;
        const labelForNode = (node: UINode | null) => {
          if (!node) return "(x)";
          const display = nodeDisplayNames?.get(node.id)?.primary;
          return display ?? node.label ?? node.id;
        };
        const endpointLabels = `${labelForNode(aNode)} · ${labelForNode(bNode)}`;

        return (
          <div
            key={edge.id}
            data-edge-card={edge.id}
            onClick={() => onSelectEdge(edge.id)}
            className={`rounded-xl border p-3 space-y-3 transition ${
              edge.failed
                ? "border-rose-300 bg-rose-50/80"
                : hasMissingNode
                ? "border-amber-300 bg-amber-50/60"
                : selected
                ? "border-emerald-300 bg-emerald-50/80"
                : ""
            } ${selected ? "ring-2 ring-emerald-300/60" : ""}`}
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="text-sm font-semibold">
                {edge.id}: {endpointLabels}
              </div>
              <div className="flex items-center gap-2 text-xs">
                <button
                  type="button"
                  className={`rounded-full px-2 py-0.5 ${edge.failed ? "bg-rose-500 text-white" : "bg-emerald-100 text-emerald-700"}`}
                  onClick={(event) => {
                    event.stopPropagation();
                    onToggleFailed(edge.id);
                  }}
                >
                  {edge.failed ? "Failed" : "Healthy"}
                </button>
                <button
                  type="button"
                  className="rounded-full border border-rose-300 px-2 py-0.5 text-rose-600 transition hover:bg-rose-50"
                  onClick={(event) => {
                    event.stopPropagation();
                    onRemoveEdge(edge.id);
                  }}
                >
                  Delete
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 gap-3 text-xs sm:text-sm sm:grid-cols-2">
              <div>
                <span className="font-medium">Length:</span> {edge.channelLengthKm.toFixed(1)} km
              </div>
              <div className="flex items-center gap-2">
                <span className="font-medium">Parallel links:</span>
                <ActionWrap tip="Number of physical parallel links represented by this edge." badgePlacement="top-right">
                  <Input
                    type="number"
                    min={1}
                    value={edge.parallelLinks}
                    onChange={(e) =>
                      onParallelLinksChange(edge.id, Math.max(1, parseInt(e.target.value || "1", 10)))
                    }
                    onFocus={handleFocus}
                    className="w-20"
                  />
                </ActionWrap>
              </div>
              <div className="flex items-center gap-2">
                <span className="font-medium">BB84 links:</span>
                <ActionWrap
                  tip="How many parallel links use BB84. Both endpoints must be trusted."
                  badgePlacement="top-right"
                >
                  <Input
                    type="number"
                    min={0}
                    value={edge.bb84Links}
                    onChange={(e) =>
                      onProtocolAllocationChange(edge.id, "bb84", Math.max(0, parseInt(e.target.value || "0", 10)))
                    }
                    onFocus={handleFocus}
                    className="w-20"
                  />
                </ActionWrap>
              </div>
              <div className="flex items-center gap-2">
                <span className="font-medium">TF links:</span>
                <ActionWrap
                  tip="How many parallel links attempt TF QKD. Needs at least another TF edge sharing a node with trusted endpoints."
                  badgePlacement="top-right"
                >
                  <Input
                    type="number"
                    min={0}
                    value={edge.tfLinks}
                    onChange={(e) =>
                      onProtocolAllocationChange(edge.id, "tf", Math.max(0, parseInt(e.target.value || "0", 10)))
                    }
                    onFocus={handleFocus}
                    className="w-20"
                  />
                </ActionWrap>
              </div>
            </div>

            {/* Directional split inputs removed: edges are treated as undirected collections of parallel links. */}

            {hasMissingNode && (
              <div className="rounded-lg border border-amber-300 bg-amber-100/70 px-2 py-1 text-xs text-amber-800">
                Missing node endpoint:
                {!edge.a.nodeId && (
                  <button
                    type="button"
                    className="ml-2 underline"
                    onClick={() => onCreateNode(edge.id, "a")}
                  >
                    create at start
                  </button>
                )}
                {!edge.b.nodeId && (
                  <button
                    type="button"
                    className="ml-2 underline"
                    onClick={() => onCreateNode(edge.id, "b")}
                  >
                    create at end
                  </button>
                )}
              </div>
            )}

            {warning && (
              <div className="rounded-lg border border-rose-300 bg-rose-50/80 px-2 py-1 text-xs text-rose-700">
                {warning}
              </div>
            )}

            {edgeOccupancy && edgeOccupancy.get(edge.id) && (
              <div className="rounded-lg border border-slate-200 bg-slate-50/70 px-2 py-1 text-xs text-slate-700">
                Occupied by: {edgeOccupancy.get(edge.id)!.map((o) => `${o.demandId}(${o.links})`).join(", ")}
              </div>
            )}

            <details className="rounded-lg border border-emerald-100 bg-emerald-50/60 px-3 py-2 text-xs">
              <summary className="cursor-pointer select-none font-medium text-emerald-700">Advanced options</summary>
              <div className="mt-2 space-y-2">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-medium">Channel loss (dB/km):</span>
                  <Input
                    type="number"
                    min={0}
                    step="0.01"
                    value={edge.channelLossDbPerKm}
                    onChange={(e) =>
                      onLossChange(edge.id, "channelLossDbPerKm", Math.max(0, parseOrDefault(e.target.value || "0", 0)))
                    }
                    onFocus={handleFocus}
                    className="w-24"
                  />
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-medium">Additional loss (dB):</span>
                  <Input
                    type="number"
                    min={0}
                    step="0.01"
                    value={edge.additionalLossDb}
                    onChange={(e) =>
                      onLossChange(edge.id, "additionalLossDb", Math.max(0, parseOrDefault(e.target.value || "0", 0)))
                    }
                    onFocus={handleFocus}
                    className="w-24"
                  />
                </div>
                <div className="rounded-lg border border-emerald-200 bg-white/80 px-3 py-2 text-xs text-emerald-800">
                  <div className="flex items-center justify-between gap-2">
                    <div className="font-semibold">Estimated key rates</div>
                    <button
                      type="button"
                      onClick={() => onOpenRateInfo(edge.id)}
                      className="rounded-full border border-emerald-200 px-2 py-0.5 text-[11px] font-medium text-emerald-700 transition hover:bg-emerald-100"
                    >
                      Model details
                    </button>
                  </div>
                  <div>BB84 per link: {formatRate(bb84PerLink)}</div>
                  <div>TF per link: {formatRate(tfPerLink)}</div>
                </div>
              </div>
            </details>
          </div>
        );
      })}
    </div>
  );
}
