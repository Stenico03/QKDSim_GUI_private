"use client";

import React, { useEffect, useRef } from "react";
import { UINode, UIEdge, UIDemand, TrustLevel } from "../../lib/graphTypes";
import { ActionWrap, HelpBadge } from "../ui/HelpBadge";
import { parseOrDefault } from "../../lib/graphUtils";
import { Input } from "../ui/input";

export type NodesPanelProps = {
  nodes: UINode[];
  edges: UIEdge[];
  demands: UIDemand[];
  onTrustChange: (id: string, trust: TrustLevel) => void;
  onNodeParamChange: <K extends keyof UINode>(id: string, key: K, value: UINode[K]) => void;
  onNodeLabelChange?: (id: string, label: string) => void;
  onRenameNodeId?: (oldId: string, newId: string) => void;
  selectedNodeId?: string | null;
  onSelectNode?: (id: string | null) => void;
  displayNames?: Map<string, { primary: string; base: string }>;
};

function incidentCounts(edges: UIEdge[], demands: UIDemand[], nodeId: string) {
  const eCount = edges.filter((edge) => edge.a.nodeId === nodeId || edge.b.nodeId === nodeId).length;
  const dCount = demands.filter((d) => d.s === nodeId || d.t === nodeId).length;
  return { eCount, dCount };
}

export function NodesPanel({ nodes, edges, demands, onTrustChange, onNodeParamChange, onNodeLabelChange, onRenameNodeId, selectedNodeId, onSelectNode, displayNames }: NodesPanelProps) {
  const listRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!selectedNodeId || !listRef.current) return;
    const target = listRef.current.querySelector<HTMLElement>(`[data-node-card="${selectedNodeId}"]`);
    target?.scrollIntoView({ behavior: "smooth", block: "nearest" });
  }, [selectedNodeId]);
  return (
    <div ref={listRef} className="space-y-2 max-h-[420px] overflow-y-auto">
      {nodes.length === 0 && (
        <div className="text-sm text-muted-foreground">Use the Node tool or the quick presets to add nodes.</div>
      )}
      {nodes.map((node) => {
        const displayInfo = displayNames?.get(node.id);
        const displayLabel = node.customLabel
          ? node.label
          : displayInfo?.primary ?? node.label ?? node.id;
        const secondaryTag = node.customLabel ? displayInfo?.base : undefined;
        const { eCount, dCount } = incidentCounts(edges, demands, node.id);
        return (
          <div key={node.id} data-node-card={node.id} onClick={() => onSelectNode?.(node.id)} className="rounded-xl border p-3 space-y-3">
            <div className="flex items-center justify-between gap-3">
              <div className="flex flex-col gap-1">
                <span className="text-xs font-medium uppercase tracking-wide text-muted-foreground">Display name</span>
                <Input
                  key={`${node.id}-display-${displayLabel}`}
                  type="text"
                  defaultValue={displayLabel}
                  onClick={(e) => e.stopPropagation()}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      const value = (e.target as HTMLInputElement).value;
                      if (value.trim() !== displayLabel) onNodeLabelChange?.(node.id, value);
                    }
                  }}
                  onBlur={(e) => {
                    const value = (e.target as HTMLInputElement).value;
                    if (value.trim() !== displayLabel) onNodeLabelChange?.(node.id, value);
                  }}
                  className="w-32"
                />
                {secondaryTag && (
                  <span className="text-[11px] text-slate-500">Auto tag: {secondaryTag}</span>
                )}
              </div>
              <div className="text-xs text-muted-foreground">
                ({Math.round(node.x)}, {Math.round(node.y)})
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2 text-sm">
              <span className="text-xs font-medium uppercase tracking-wide text-muted-foreground">Trust</span>
              <div className="relative inline-flex items-center">
                <select
                  value={node.trust}
                  onChange={(e) => onTrustChange(node.id, e.target.value as TrustLevel)}
                  className="rounded-lg border border-emerald-100 bg-white px-2 py-1 text-sm shadow-sm outline-none transition focus:ring-2 focus:ring-emerald-400"
                >
                  <option value="T">Trusted (T)</option>
                  <option value="UT">Untrusted (UT)</option>
                </select>
                <HelpBadge tip="Mark whether this node is trusted (T) or untrusted (UT)." placement="top-right" />
              </div>
            </div>

            <div className="text-xs text-muted-foreground">
              {eCount} edge{eCount === 1 ? "" : "s"} · {dCount} demand{dCount === 1 ? "" : "s"}
            </div>

            <details className="rounded-lg border border-emerald-100 bg-emerald-50/60 px-3 py-2 text-xs">
              <summary className="cursor-pointer select-none font-medium text-emerald-700">Advanced options</summary>
              <div className="mt-2 space-y-2">
                <NodeParamInput
                  label="Optical switch loss (dB)"
                  value={node.opticalSwitchLossDb}
                  onChange={(value) => onNodeParamChange(node.id, "opticalSwitchLossDb", value)}
                />
                <NodeParamInput
                  label="Source repetition rate (Hz)"
                  value={node.sourceRepetitionRate}
                  onChange={(value) => onNodeParamChange(node.id, "sourceRepetitionRate", value)}
                />
                <NodeParamInput
                  label="Source min intensity"
                  step="0.0001"
                  value={node.sourceMinIntensity}
                  onChange={(value) => onNodeParamChange(node.id, "sourceMinIntensity", value)}
                />
                <NodeParamInput
                  label="Detector efficiency"
                  min={0}
                  max={1}
                  step="0.01"
                  value={node.detectorEfficiency}
                  onChange={(value) => onNodeParamChange(node.id, "detectorEfficiency", Math.min(1, Math.max(0, value)))}
                />
                <NodeParamInput
                  label="Detector dark-count probability"
                  step="1e-6"
                  value={node.detectorDarkCount}
                  onChange={(value) => onNodeParamChange(node.id, "detectorDarkCount", value)}
                />
                <NodeParamInput
                  label="Detector detection rate (Hz)"
                  value={node.detectorDetectionRate}
                  onChange={(value) => onNodeParamChange(node.id, "detectorDetectionRate", value)}
                />
              </div>
            </details>
          </div>
        );
      })}
    </div>
  );
}

type NodeParamInputProps = {
  label: string;
  value: number;
  onChange: (value: number) => void;
  min?: number;
  max?: number;
  step?: string;
};

function NodeParamInput({ label, value, onChange, min, max, step }: NodeParamInputProps) {
  return (
    <div className="flex flex-wrap items-center gap-2">
      <span className="font-medium w-40">{label}:</span>
      <Input
        type="number"
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(e) => onChange(Math.max(min ?? -Infinity, Math.min(max ?? Infinity, parseOrDefault(e.target.value || "0", 0))))}
        className="w-24"
      />
    </div>
  );
}
