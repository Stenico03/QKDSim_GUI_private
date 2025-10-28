"use client";

import React from "react";
import { UIDemand } from "../../lib/graphTypes";
import { ActionWrap } from "../ui/HelpBadge";
import NumericInput from "../ui/NumericInput";
import { parseOrDefault } from "../../lib/graphUtils";
import { formatRate } from "../../lib/rates";

export type DemandRouteSegment = {
  edgeId: string;
  from: string;
  to: string;
  direction: "forward" | "reverse" | "bidirectional";
};

export type DemandSuggestion = {
  edgeId: string;
  edgeLabel: string;
  direction: "forward" | "reverse" | "bidirectional";
  neededLinks: number;
};

export type DemandStats = {
  id: string;
  s: string;
  t: string;
  k: number;
  ok: boolean;
  rate: number;
  meetsVolume: boolean;
  deficit: number;
  suggestion?: DemandSuggestion;
  route: DemandRouteSegment[];
  reason?: string;
  pathRank?: number;
  pathsCount?: number;
  limitingEdges: { edgeId: string; label: string }[];
};

export type DemandsPanelProps = {
  demands: UIDemand[];
  stats: DemandStats[];
  selectedDemandId: string | null;
  nodeLabels: Map<string, string>;
  onSelectDemand: (id: string) => void;
  onRemoveDemand: (id: string) => void;
  onVolumeChange: (id: string, volume: number) => void;
  onTryAlternatePath?: (demandId: string) => void;
  onIncreaseLinks?: (edgeId: string, extra: number) => void;
  routingAware?: boolean;
  onFocusRoute?: (demandId: string) => void;
};

function directionLabel(direction: DemandRouteSegment["direction"]) {
  switch (direction) {
    case "forward":
      return "→";
    case "reverse":
      return "←";
    case "bidirectional":
    default:
      return "↔";
  }
}

export function DemandsPanel({ demands, stats, selectedDemandId, nodeLabels, onSelectDemand, onRemoveDemand, onVolumeChange, onTryAlternatePath, onIncreaseLinks, routingAware, onFocusRoute }: DemandsPanelProps) {
  const handleFocus = (event: React.FocusEvent<HTMLInputElement>) => event.target.select();

  return (
    <div className="space-y-2">
      {demands.length === 0 && (
        <div className="text-sm text-slate-500">Use the Demand tool: select two nodes on the canvas to add a request.</div>
      )}
      {demands.map((d, i) => {
        const stat = stats.find((s) => s.id === d.id);
        const selected = selectedDemandId === d.id;
        const meetsVolume = stat?.meetsVolume ?? false;
        const rateLabel = stat ? formatRate(stat.rate) : "0";
        const sLabel = nodeLabels.get(d.s) ?? d.s;
        const tLabel = nodeLabels.get(d.t) ?? d.t;
        const suggestion = stat?.suggestion;
        const reason = stat?.reason;

        const statusClass = stat
          ? meetsVolume
            ? "border-emerald-200 bg-emerald-100/70"
            : "border-rose-200 bg-rose-100/70"
          : "border-slate-200 bg-white/80";

        return (
          <div
            key={d.id}
            onClick={() => onSelectDemand(d.id)}
            className={`flex flex-col gap-3 rounded-2xl border p-3 text-sm transition cursor-pointer ${statusClass} ${selected ? "ring-2 ring-emerald-400/70" : ""}`}
          >
            <div className="flex flex-wrap items-center gap-3">
              <div className="h-3 w-3 rounded-full" style={{ backgroundColor: `hsl(${(i * 137.508) % 360} 70% 45%)` }} />
              <div>
                {d.id}: <b>{sLabel}</b> → <b>{tLabel}</b>
              </div>
              <span
                className={`rounded-full px-2 py-0.5 text-xs ${
                  stat?.ok ? "bg-emerald-100 text-emerald-700" : "bg-rose-100 text-rose-700"
                }`}
              >
                min-cut = {stat?.k ?? "-"}
              </span>
              <span
                className={`rounded-full px-2 py-0.5 text-xs ${
                  meetsVolume ? "bg-emerald-100 text-emerald-700" : "bg-rose-100 text-rose-700"
                }`}
              >
                {meetsVolume ? "Satisfied" : "Unsatisfied"}
              </span>
              {/* Path badge removed from header; kept only in Route card header below */}
            </div>

            <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
              <div className="text-xs text-slate-600">
                Delivered: <b>{rateLabel}</b> · Need: <b>{d.volume.toFixed(1)} bit/s</b>
              </div>
              <div className="flex items-center gap-1">
                <span className="text-xs uppercase tracking-wide text-slate-500">bit/s</span>
                <ActionWrap tip="Demand volume (bit/s)." badgePlacement="top-right">
                  <NumericInput
                    min={0}
                    value={d.volume}
                    onChange={(v) => onVolumeChange(d.id, v)}
                    onFocus={(e) => {
                      e.stopPropagation();
                      handleFocus(e);
                    }}
                    className="w-24 bg-white border border-slate-200 text-slate-700"
                  />
                </ActionWrap>
              </div>
              <button
                type="button"
                className="rounded-full border border-rose-400/60 px-2 py-0.5 text-xs text-rose-700 transition hover:bg-rose-500/15"
                onClick={(e) => {
                  e.stopPropagation();
                  onRemoveDemand(d.id);
                }}
              >
                Remove
              </button>
            </div>

            {suggestion && (
              <div className="text-xs text-amber-700">
                Consider adding +{suggestion.neededLinks} link{suggestion.neededLinks === 1 ? "" : "s"} on {suggestion.edgeLabel} ({directionLabel(suggestion.direction)}).
                <div className="mt-2 flex gap-2">
                  {typeof onIncreaseLinks === "function" && (
                    <button
                      className="rounded-full border px-2 py-0.5 text-xs"
                      onClick={(e) => {
                        e.stopPropagation();
                        onIncreaseLinks(suggestion.edgeId, suggestion.neededLinks);
                      }}
                    >
                      Increase links (quick fix)
                    </button>
                  )}
                  {typeof onTryAlternatePath === "function" && (
                    <button
                      className="rounded-full border px-2 py-0.5 text-xs"
                      onClick={(e) => {
                        e.stopPropagation();
                        onTryAlternatePath(d.id);
                      }}
                    >
                      Try alternate path (quick fix)
                    </button>
                  )}
                </div>
              </div>
            )}
            {reason && <div className="text-xs text-slate-600">Reason: {reason}</div>}

            {stat?.route && stat.route.length > 0 && (
              <div
                className="rounded-lg border border-slate-200 bg-slate-50/60 p-2 text-xs text-slate-600"
                onClick={(e) => {
                  e.stopPropagation();
                  onFocusRoute?.(d.id);
                }}
              >
                <div className="flex items-center justify-between">
                  <div className="font-semibold text-slate-700">Route</div>
                  <button
                    type="button"
                    className="rounded-full px-2 py-0.5 text-[11px] bg-blue-100 text-blue-700 hover:bg-blue-200"
                    title={
                      "Path #N means the N-th best edge-disjoint path from the previous ones. Path #1 is the best (widest bottleneck); Path #2 is the best alternative disjoint from Path #1, and so on. Click to cycle to the next path."
                    }
                    onClick={(e) => {
                      e.stopPropagation();
                      onTryAlternatePath?.(d.id);
                    }}
                  >
                    {`Path #${(stat?.pathRank ?? 0) + 1}${stat?.pathsCount ? ` / ${stat.pathsCount}` : ""}`}
                  </button>
                </div>
                <ul className="mt-1 space-y-1">
                  {stat.route.map((segment, idx) => (
                    <li key={`${segment.edgeId}-${idx}`}>
                      {directionLabel(segment.direction)} {segment.from} → {segment.to} ({segment.edgeId})
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}
