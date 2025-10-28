"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { GraphMode, UINode, UIEdge, UIDemand } from "../lib/graphTypes";
import { PIXELS_TO_KM } from "../lib/graphUtils";

const NODE_RADIUS = 14;
const EDGE_LABEL_OFFSET = 6;
const HANDLE_RADIUS = 7;
const EDGE_NODE_MARGIN = Math.max(0, NODE_RADIUS - 1);
const EDGE_ORPHAN_MARGIN = 6;

export type EdgeEndpointInput = {
  nodeId: string | null;
  x: number;
  y: number;
};

export type EdgeDraft = {
  start: EdgeEndpointInput;
  current: { x: number; y: number };
};

function getRelativePoint(svg: SVGSVGElement, clientX: number, clientY: number) {
  const rect = svg.getBoundingClientRect();
  return {
    x: clientX - rect.left,
    y: clientY - rect.top,
  };
}

function findNodeAtPoint(nodes: UINode[], point: { x: number; y: number }) {
  return nodes.find((node) => Math.hypot(node.x - point.x, node.y - point.y) <= NODE_RADIUS + 2) ?? null;
}

function clamp(value: number, min: number, max: number) {
  return Math.min(max, Math.max(min, value));
}

function trimSegment(ax: number, ay: number, bx: number, by: number, margin: number) {
  const dx = bx - ax;
  const dy = by - ay;
  const dist = Math.hypot(dx, dy) || 1;
  const maxMargin = Math.max(0, dist / 2 - 0.1);
  const safeMargin = Math.min(margin, maxMargin);
  const ratio = safeMargin > 0 ? safeMargin / dist : 0;
  return {
    sx: ax + dx * ratio,
    sy: ay + dy * ratio,
    ex: bx - dx * ratio,
    ey: by - dy * ratio,
  };
}

function projectPointOnSegment(
  ax: number,
  ay: number,
  bx: number,
  by: number,
  px: number,
  py: number
) {
  const dx = bx - ax;
  const dy = by - ay;
  const lengthSq = dx * dx + dy * dy || 1;
  let t = ((px - ax) * dx + (py - ay) * dy) / lengthSq;
  t = Math.max(0, Math.min(1, t));
  return {
    x: ax + dx * t,
    y: ay + dy * t,
    t,
  };
}

export type GraphCanvasProps = {
  nodes: UINode[];
  edges: UIEdge[];
  demands: UIDemand[];
  mode: GraphMode;
  showLengths: boolean;
  highlightEdges: Set<string>;
  edgeColorMap: Map<string, string>;
  tfWarnings: Map<string, string>;
  selectedEdgeId: string | null;
  selectedNodeId: string | null;
  focusEdges?: string[] | null;
  onMoveNode: (nodeId: string, x: number, y: number) => void;
  onAddNode: (x: number, y: number) => void;
  onDeleteNode: (nodeId: string) => void;
  onAddEdge: (start: EdgeEndpointInput, end: EdgeEndpointInput) => void;
  onToggleEdge: (edgeId: string) => void;
  onRemoveEdge: (edgeId: string) => void;
  onCreateNodeFromEdge: (edgeId: string, endpoint: "a" | "b") => void;
  onDemandNodeClick: (nodeId: string | null) => void;
  onSelectEdge?: (edgeId: string | null) => void;
  onSelectNode?: (nodeId: string | null) => void;
  onSplitEdge?: (edgeId: string, x: number, y: number) => void;
  onInsertNodeOnEdge?: (edgeId: string, x: number, y: number) => void;
  onCanvasReady?: (svg: SVGSVGElement | null) => void;
  nodeDisplayMap?: Map<string, { primary: string; base: string }>;
};

export function GraphCanvas({
  nodes,
  edges,
  demands,
  mode,
  showLengths,
  highlightEdges,
  edgeColorMap,
  tfWarnings,
  selectedEdgeId,
  selectedNodeId,
  focusEdges,
  onMoveNode,
  onAddNode,
  onDeleteNode,
  onAddEdge,
  onToggleEdge,
  onRemoveEdge,
  onCreateNodeFromEdge,
  onDemandNodeClick,
  onSelectEdge,
  onSelectNode,
  onSplitEdge,
  onInsertNodeOnEdge,
  onCanvasReady,
  nodeDisplayMap,
}: GraphCanvasProps) {
  const svgRef = useRef<SVGSVGElement | null>(null);
  const assignSvgRef = useCallback((node: SVGSVGElement | null) => {
    svgRef.current = node;
    onCanvasReady?.(node);
  }, [onCanvasReady]);
  const [drag, setDrag] = useState<{ id: string; dx: number; dy: number } | null>(null);
  const [draft, setDraft] = useState<EdgeDraft | null>(null);
  const [draftDistance, setDraftDistance] = useState<number>(0);
  const [charliePreview, setCharliePreview] = useState<{ edgeId: string; x: number; y: number } | null>(null);
  const [camera, setCamera] = useState<{ x: number; y: number; scale: number }>({ x: 0, y: 0, scale: 1 });

  const toGraphPoint = useCallback(
    (point: { x: number; y: number }) => ({
      x: (point.x - camera.x) / camera.scale,
      y: (point.y - camera.y) / camera.scale,
    }),
    [camera]
  );

  const clampPan = useCallback((value: number) => clamp(value, -1200, 1200), []);

  const zoomAt = useCallback(
    (point: { x: number; y: number }, factor: number) => {
      setCamera((prev) => {
        const graphPoint = {
          x: (point.x - prev.x) / prev.scale,
          y: (point.y - prev.y) / prev.scale,
        };
        const nextScale = clamp(prev.scale * factor, 0.4, 2.8);
        const nextX = point.x - graphPoint.x * nextScale;
        const nextY = point.y - graphPoint.y * nextScale;
        return {
          scale: nextScale,
          x: clampPan(nextX),
          y: clampPan(nextY),
        };
      });
    },
    [clampPan]
  );

  useEffect(() => {
    const handleKeys = (event: KeyboardEvent) => {
      if (event.defaultPrevented) return;
      const target = event.target as HTMLElement | null;
      if (target) {
        const tag = target.tagName.toLowerCase();
        if (tag === "input" || tag === "textarea" || tag === "select" || target.getAttribute("contenteditable") === "true") {
          return;
        }
      }
      const key = event.key.toLowerCase();
      if (!["w", "a", "s", "d"].includes(key)) return;
      event.preventDefault();
  const step = 90;
      setCamera((prev) => {
        let nextX = prev.x;
        let nextY = prev.y;
        if (key === "w") nextY += step;
        if (key === "s") nextY -= step;
        if (key === "a") nextX += step;
        if (key === "d") nextX -= step;
        return { ...prev, x: clampPan(nextX), y: clampPan(nextY) };
      });
    };
    window.addEventListener("keydown", handleKeys);
    return () => window.removeEventListener("keydown", handleKeys);
  }, [clampPan]);

  // Prevent page scrolling when the mouse is over the SVG: attach a non-passive wheel handler
  useEffect(() => {
    const svg = svgRef.current;
    if (!svg) return;
    const handler = (ev: WheelEvent) => {
      // only when pointer is over the svg
      ev.preventDefault();
    };
    svg.addEventListener("wheel", handler, { passive: false });
    return () => svg.removeEventListener("wheel", handler);
  }, []);

  // Center the camera on the provided focusEdges when they change
  useEffect(() => {
    if (!focusEdges || focusEdges.length === 0 || !svgRef.current) return;
    const pts: { x: number; y: number }[] = [];
    focusEdges.forEach((eid) => {
      const e = edges.find((x) => x.id === eid);
      if (!e) return;
      if (e.a) pts.push({ x: e.a.x, y: e.a.y });
      if (e.b) pts.push({ x: e.b.x, y: e.b.y });
    });
    if (pts.length === 0) return;
    const minX = Math.min(...pts.map((p) => p.x));
    const maxX = Math.max(...pts.map((p) => p.x));
    const minY = Math.min(...pts.map((p) => p.y));
    const maxY = Math.max(...pts.map((p) => p.y));
    const cx = (minX + maxX) / 2;
    const cy = (minY + maxY) / 2;
    const rect = svgRef.current.getBoundingClientRect();
    const viewCenter = { x: rect.width / 2, y: rect.height / 2 };
    setCamera((prev) => ({
      ...prev,
      x: clampPan(viewCenter.x - cx * prev.scale),
      y: clampPan(viewCenter.y - cy * prev.scale),
    }));
  }, [focusEdges, edges, clampPan]);

  const handleMouseDown = (event: React.MouseEvent<SVGSVGElement>) => {
    if (!svgRef.current) return;
    const point = getRelativePoint(svgRef.current, event.clientX, event.clientY);
    const graphPoint = toGraphPoint(point);
  const targetNode = findNodeAtPoint(nodes, graphPoint);

    if (mode === "addCharlie") {
      if (charliePreview) {
        onSplitEdge?.(charliePreview.edgeId, charliePreview.x, charliePreview.y);
        setCharliePreview(null);
        event.preventDefault();
        event.stopPropagation();
      }
      onSelectEdge?.(null);
      return;
    }

    if (mode === "move" && targetNode) {
      setDrag({ id: targetNode.id, dx: targetNode.x - graphPoint.x, dy: targetNode.y - graphPoint.y });
      return;
    }
    if (mode === "delete" && targetNode) {
      onDeleteNode(targetNode.id);
      return;
    }
    if (mode === "addDemand" && targetNode) {
      onDemandNodeClick(targetNode.id);
      return;
    }
    if (mode === "addDemand" && !targetNode) {
      onSelectEdge?.(null);
      onDemandNodeClick(null);
      return;
    }
    if (mode === "addNode") {
      if (targetNode) {
  // in addNode mode, clicking an existing node keeps it selected
  if (typeof onSelectNode === "function") onSelectNode(targetNode.id);
        return;
      }
      onAddNode(graphPoint.x, graphPoint.y);
      return;
    }
    if (mode === "addEdge") {
      const start: EdgeEndpointInput = targetNode
        ? { nodeId: targetNode.id, x: targetNode.x, y: targetNode.y }
        : { nodeId: null, x: graphPoint.x, y: graphPoint.y };
      setDraft({ start, current: graphPoint });
      setDraftDistance(0);
      return;
    }

    // Only run selection when explicitly in Select mode
    if (mode === "select") {
      if (targetNode) onSelectNode?.(targetNode.id);
      else onSelectNode?.(null);
      onSelectEdge?.(null);
    }
  };

  const handleMouseMove = (event: React.MouseEvent<SVGSVGElement>) => {
    if (!svgRef.current) return;
    const point = getRelativePoint(svgRef.current, event.clientX, event.clientY);
    const graphPoint = toGraphPoint(point);

    if (mode === "addCharlie") {
      let closest: { edgeId: string; x: number; y: number; dist: number } | null = null;
      const threshold = 26 / camera.scale;
      edges.forEach((edge) => {
        if (!edge.a.nodeId || !edge.b.nodeId) return;
        const projection = projectPointOnSegment(edge.a.x, edge.a.y, edge.b.x, edge.b.y, graphPoint.x, graphPoint.y);
        const dist = Math.hypot(graphPoint.x - projection.x, graphPoint.y - projection.y);
        if (dist <= threshold && (!closest || dist < closest.dist)) {
          closest = { edgeId: edge.id, x: projection.x, y: projection.y, dist };
        }
      });
      setCharliePreview(closest ? { edgeId: closest.edgeId, x: closest.x, y: closest.y } : null);
      return;
    }

    if (charliePreview) setCharliePreview(null);

    if (drag) {
      onMoveNode(drag.id, graphPoint.x + drag.dx, graphPoint.y + drag.dy);
      return;
    }
    if (draft) {
      setDraft((prev) => (prev ? { ...prev, current: graphPoint } : prev));
      const dx = draft.start.x - graphPoint.x;
      const dy = draft.start.y - graphPoint.y;
      setDraftDistance(Math.hypot(dx, dy) * PIXELS_TO_KM);
    }
  };

  const handleMouseUp = (event: React.MouseEvent<SVGSVGElement>) => {
    if (!svgRef.current) {
      setDrag(null);
      setDraft(null);
      return;
    }
    const point = getRelativePoint(svgRef.current, event.clientX, event.clientY);
    const graphPoint = toGraphPoint(point);
    const targetNode = findNodeAtPoint(nodes, graphPoint);

    if (drag) {
      setDrag(null);
      return;
    }
    if (draft) {
      const end: EdgeEndpointInput = targetNode
        ? { nodeId: targetNode.id, x: targetNode.x, y: targetNode.y }
        : { nodeId: null, x: graphPoint.x, y: graphPoint.y };

      const minDistance = 4;
      const distance = Math.hypot(draft.start.x - end.x, draft.start.y - end.y);
      if (distance >= minDistance) {
        onAddEdge(draft.start, end);
      }
      setDraft(null);
      setDraftDistance(0);
    }
  };

  useEffect(() => {
    if (mode !== "addEdge") {
      setDraft(null);
      setDraftDistance(0);
    }
    if (mode !== "addCharlie") {
      setCharliePreview(null);
    }
  }, [mode]);

  const handleWheel = (event: React.WheelEvent<SVGSVGElement>) => {
    if (!svgRef.current) return;
    event.preventDefault();
    event.stopPropagation();
    const point = getRelativePoint(svgRef.current, event.clientX, event.clientY);
    const factor = Math.exp(-event.deltaY * 0.0015);
    zoomAt(point, factor);
  };

  const handleZoomButton = useCallback(
    (direction: "in" | "out") => {
      if (!svgRef.current) return;
      const rect = svgRef.current.getBoundingClientRect();
      const center = { x: rect.width / 2, y: rect.height / 2 };
      const factor = direction === "in" ? 1.12 : 1 / 1.12;
      zoomAt(center, factor);
    },
    [zoomAt]
  );

  const orphanEdges = useMemo(() => {
    const list: { edge: UIEdge; endpoints: ("a" | "b")[] }[] = [];
    edges.forEach((edge) => {
      const missing: ("a" | "b")[] = [];
      if (!edge.a.nodeId) missing.push("a");
      if (!edge.b.nodeId) missing.push("b");
      if (missing.length) list.push({ edge, endpoints: missing });
    });
    return list;
  }, [edges]);

  return (
    <div className="relative">
      <svg
        ref={assignSvgRef}
        onMouseDown={handleMouseDown}
        onMouseMove={handleMouseMove}
        onMouseUp={handleMouseUp}
        onWheel={handleWheel}
        className="w-full h-[calc(100vh-18rem)] min-h-[520px] rounded-2xl bg-white border"
        style={{ touchAction: "none", overscrollBehavior: "contain" }}
      >
        <defs>
          <radialGradient id="node-glow" cx="50%" cy="50%" r="60%">
            <stop offset="0%" stopColor="#ecfdf5" />
            <stop offset="60%" stopColor="#a7f3d0" />
            <stop offset="100%" stopColor="#34d399" />
          </radialGradient>
          <radialGradient id="node-outline" cx="50%" cy="50%" r="75%">
            <stop offset="70%" stopColor="#0f172a" stopOpacity="0.15" />
            <stop offset="100%" stopColor="#0f172a" stopOpacity="0.35" />
          </radialGradient>
        </defs>

        <g transform={`translate(${camera.x} ${camera.y}) scale(${camera.scale})`}>
          {edges.map((edge) => {
            const highlighted = highlightEdges.has(edge.id);
            const isSelected = selectedEdgeId === edge.id;
            const strokeColor = highlighted
              ? edgeColorMap.get(edge.id) ?? "var(--emerald-600)"
              : edge.failed
              ? "#f87171"
              : !edge.a.nodeId || !edge.b.nodeId
              ? "#f87171"
              : "#71717a";

            const margin = edge.a.nodeId && edge.b.nodeId ? EDGE_NODE_MARGIN : EDGE_ORPHAN_MARGIN;
            const segment = trimSegment(edge.a.x, edge.a.y, edge.b.x, edge.b.y, margin);
            const mid = {
              x: (segment.sx + segment.ex) / 2,
              y: (segment.sy + segment.ey) / 2,
            };
            const warning = tfWarnings.get(edge.id);
            const strokeWidth = isSelected ? 4 : highlighted ? 3.4 : 2.4;
            const dash = edge.failed ? "6 4" : undefined;

            return (
              <g key={edge.id}>
                <title>Click to select this edge • Ctrl/Cmd-click to toggle failure</title>
                <line
                  x1={segment.sx}
                  y1={segment.sy}
                  x2={segment.ex}
                  y2={segment.ey}
                  stroke={strokeColor}
                  strokeWidth={strokeWidth}
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  strokeDasharray={dash}
                  className="cursor-pointer transition-[stroke-width] duration-150"
                  style={{ pointerEvents: "visibleStroke" }}
                  onClick={(ev) => {
                    ev.stopPropagation();
                    if (mode === "delete") {
                      onRemoveEdge(edge.id);
                      return;
                    }
                    if (ev.metaKey || ev.ctrlKey) {
                      onToggleEdge(edge.id);
                      return;
                    }
                    // In addNode mode clicking an edge inserts a node at the clicked point (split)
                    if (mode === "addNode") {
                      const rect = svgRef.current!.getBoundingClientRect();
                      const clickPoint = { x: ev.clientX - rect.left, y: ev.clientY - rect.top };
                      const graphPoint = toGraphPoint(clickPoint);
                      if (typeof onInsertNodeOnEdge === "function") {
                        onInsertNodeOnEdge(edge.id, graphPoint.x, graphPoint.y);
                      } else {
                        onSplitEdge?.(edge.id, graphPoint.x, graphPoint.y);
                      }
                      return;
                    }

                    // Selection is explicit in Select mode only
                    if (mode === "select") {
                      onSelectNode?.(null);
                      onSelectEdge?.(edge.id);
                    }
                  }}
                />
                {showLengths && (
                  <text x={mid.x} y={mid.y - EDGE_LABEL_OFFSET} className="text-[10px] fill-zinc-600 select-none" textAnchor="middle">
                    {edge.channelLengthKm.toFixed(1)} km
                  </text>
                )}
                {warning && (
                  <text x={mid.x} y={mid.y + EDGE_LABEL_OFFSET + 12} className="text-[10px] fill-rose-600 select-none" textAnchor="middle">
                    add TF edge
                  </text>
                )}
              </g>
            );
          })}

          {charliePreview && (
            <g pointerEvents="none">
              <circle
                cx={charliePreview.x}
                cy={charliePreview.y}
                r={9}
                fill="#ecfeff"
                stroke="#0891b2"
                strokeWidth={1.4}
              />
              <circle cx={charliePreview.x} cy={charliePreview.y} r={3.6} fill="#06b6d4" />
            </g>
          )}

          {orphanEdges.map(({ edge, endpoints }) =>
            endpoints.map((endpoint) => {
              const point = endpoint === "a" ? edge.a : edge.b;
              return (
                <g key={`${edge.id}-${endpoint}`}>
                  <circle cx={point.x} cy={point.y} r={HANDLE_RADIUS} fill="#fca5a5" stroke="#f87171" strokeWidth={1.5} />
                  <circle
                    cx={point.x}
                    cy={point.y}
                    r={HANDLE_RADIUS + 6}
                    fill="transparent"
                    className="cursor-pointer"
                    onMouseDown={(ev) => ev.stopPropagation()}
                    onClick={(ev) => {
                      ev.stopPropagation();
                      onCreateNodeFromEdge(edge.id, endpoint);
                    }}
                  />
                </g>
              );
            })
          )}

          {/* Removed demand markers above nodes for a cleaner look */}

          {nodes.map((node) => {
            const nodeSelected = selectedNodeId === node.id;
            const displayInfo = nodeDisplayMap?.get(node.id);
            const fallbackBase = node.label ?? node.id;
            const primaryLabel = displayInfo?.primary ?? fallbackBase;
            const baseLabel = displayInfo?.base ?? fallbackBase;
            const showSecondary = displayInfo ? displayInfo.primary !== displayInfo.base : false;
            const primaryY = showSecondary ? node.y - 2 : node.y + 4;
            return (
              <g key={node.id} className="cursor-pointer" onClick={(ev) => ev.stopPropagation()}>
                {nodeSelected && (
                  <circle cx={node.x} cy={node.y} r={NODE_RADIUS + 6} fill="none" stroke="#2563eb" strokeWidth={1.5} />
                )}
                {node.trust === "T" ? (
                  // Trusted: simple soft green circle
                  <circle cx={node.x} cy={node.y} r={NODE_RADIUS} fill="#ecfdf5" stroke="#10b981" strokeWidth={2} />
                ) : (
                  // Untrusted: sober gray outlined circle
                  <circle cx={node.x} cy={node.y} r={NODE_RADIUS} fill="#ffffff" stroke="#94a3b8" strokeWidth={2} />
                )}
                <text
                  x={node.x}
                  y={primaryY}
                  className={`text-[11px] font-semibold select-none ${nodeSelected ? "fill-slate-900" : "fill-slate-700"}`}
                  textAnchor="middle"
                >
                  {primaryLabel}
                </text>
                {showSecondary && (
                  <text
                    x={node.x}
                    y={node.y + 10}
                    className={`text-[10px] select-none ${nodeSelected ? "fill-slate-500" : "fill-slate-500"}`}
                    textAnchor="middle"
                  >
                    {baseLabel}
                  </text>
                )}
              </g>
            );
          })}

          {draft && (
            <g>
              <line
                x1={draft.start.x}
                y1={draft.start.y}
                x2={draft.current.x}
                y2={draft.current.y}
                stroke="#0ea5e9"
                strokeDasharray="8 4"
                strokeWidth={3}
                strokeLinecap="round"
              />
              <circle cx={draft.start.x} cy={draft.start.y} r={5} fill="#38bdf8" />
              <circle cx={draft.current.x} cy={draft.current.y} r={5} fill="#38bdf8" />
              <text x={draft.current.x + 10} y={draft.current.y - 10} className="text-[11px] font-semibold fill-sky-600 select-none">
                {draftDistance.toFixed(1)} km
              </text>
            </g>
          )}
        </g>
      </svg>
      <div className="pointer-events-none absolute right-4 top-4 flex flex-col gap-2">
        <button
          type="button"
          aria-label="Zoom in"
          className="pointer-events-auto rounded-full border border-emerald-200 bg-white/90 p-2 text-emerald-600 shadow-md transition hover:bg-emerald-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-300"
          onClick={(event) => {
            event.stopPropagation();
            event.preventDefault();
            handleZoomButton("in");
          }}
        >
          <span className="block text-base font-semibold leading-none">＋</span>
        </button>
        <button
          type="button"
          aria-label="Zoom out"
          className="pointer-events-auto rounded-full border border-emerald-200 bg-white/90 p-2 text-emerald-600 shadow-md transition hover:bg-emerald-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-300"
          onClick={(event) => {
            event.stopPropagation();
            event.preventDefault();
            handleZoomButton("out");
          }}
        >
          <span className="block text-base font-semibold leading-none">－</span>
        </button>
      </div>
    </div>
  );
}
