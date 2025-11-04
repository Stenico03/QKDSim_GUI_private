"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Button } from "./components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "./components/ui/card";
import { Input } from "./components/ui/input";
import { Switch } from "./components/ui/switch";
import { Label } from "./components/ui/label";

import { cn } from "./components/ui/utils";
import { GraphCanvas, EdgeEndpointInput } from "./components/GraphCanvas";
import { NodesPanel } from "./components/panels/NodesPanel";
import { EdgesPanel } from "./components/panels/EdgesPanel";
import { DemandsPanel, DemandStats } from "./components/panels/DemandsPanel";
import { MonteCarloPanel } from "./components/panels/MonteCarloPanel";
import { SavedNetworksPanel } from "./components/panels/SavedNetworksPanel";
import { KeyRateModal } from "./components/KeyRateModal";
import { ReportModal } from "./components/ReportModal";
import { HelpBadge, ActionWrap, HoverHelp } from "./components/ui/HelpBadge";
import { Download, Upload, Settings as SettingsIcon, Undo2, Redo2, Trash2 } from "lucide-react";

import {
  GraphMode,
  UINode,
  UIEdge,
  UIDemand,
  SimulationResults,
  TrustLevel,
  VolumeUnit,
  VOLUME_UNIT_FACTORS,
  VOLUME_UNITS,
} from "./lib/graphTypes";
import {
  createNode,
  createEdge,
  createEdgeEndpoint,
  defaultTrust,
  normalizeEdge,
  syncEdgeWithNodes,
  removeNodeFromEdges,
  parseOrDefault,
  edgeHasBothNodes,
  newNodeId,
  renumberGraph,
  adjustEdgeProtocols,
} from "./lib/graphUtils";
import { maxEdgeDisjointPaths, findEdgeDisjointPaths, hasPath } from "./lib/graphAlgorithms";
import { threeDisjointPreset, twinFieldPreset, hybridTfBb84Preset, newEdgeId, newDemandId } from "./lib/presets";
import { formatRate, computeBb84RatePerLink, computeTfRatePerLink } from "./lib/rates";
import { buildReportData } from "./lib/reportData";

const SNAPSHOT_PREFIX = "qkd:snap:";

function demandColor(index: number) {
  return `hsl(${(index * 137.508) % 360} 70% 45%)`;
}

function toUnitValue(bitsPerSecond: number, unit: VolumeUnit) {
  const factor = VOLUME_UNIT_FACTORS[unit] ?? 1;
  return bitsPerSecond / factor;
}

function fromUnitValue(value: number, unit: VolumeUnit) {
  const factor = VOLUME_UNIT_FACTORS[unit] ?? 1;
  return value * factor;
}

function normalizeDemands(list: UIDemand[]): UIDemand[] {
  return list.map((demand) => ({
    ...demand,
    volumeUnit: demand.volumeUnit ?? "bit/s",
  }));
}

export default function Page() {
  const [nodes, setNodes] = useState<UINode[]>([]);
  const [edges, setEdges] = useState<UIEdge[]>([]);
  const [demands, setDemands] = useState<UIDemand[]>([]);

  const [mode, setMode] = useState<GraphMode>("move");
  const [t, setT] = useState(1);
  const [defaultVolume, setDefaultVolume] = useState(0.5 * VOLUME_UNIT_FACTORS["Mbit/s"]);
  const [defaultVolumeUnit, setDefaultVolumeUnit] = useState<VolumeUnit>("Mbit/s");
  const [showLengths, setShowLengths] = useState(true);
  const [routingAware, setRoutingAware] = useState(true);

  const [selectedDemandId, setSelectedDemandId] = useState<string | null>(null);
  const [pendingDemandNodeId, setPendingDemandNodeId] = useState<string | null>(null);
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const [selectedEdgeId, setSelectedEdgeId] = useState<string | null>(null);
  const [multiSelectedNodeIds, setMultiSelectedNodeIds] = useState<string[]>([]);
  const [multiSelectedEdgeIds, setMultiSelectedEdgeIds] = useState<string[]>([]);

  const [mcTrials, setMcTrials] = useState(200);
  const [mcMaxK, setMcMaxK] = useState(3);
  const [mcResults, setMcResults] = useState<SimulationResults>([]);

  const [rateInfoEdgeId, setRateInfoEdgeId] = useState<string | null>(null);
  type ExportedFigure = { pngUrl: string | null; svgUrl: string; width: number; height: number };
  type ReportPreviewFigure = { src: string; width: number; height: number };
  type ExportSvgOptions = { scale?: number };

  const [reportOpen, setReportOpen] = useState(false);
  const [reportFigure, setReportFigure] = useState<ExportedFigure | null>(null);
  const [flashPathEdges, setFlashPathEdges] = useState<string[] | null>(null);
  const svgExportRef = useRef<SVGSVGElement | null>(null);
  const importInputRef = useRef<HTMLInputElement | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [problemsOpen, setProblemsOpen] = useState(false);
  const [problemsCount, setProblemsCount] = useState(0);
  const [nodesOpen, setNodesOpen] = useState(true);
  const [edgesOpen, setEdgesOpen] = useState(true);
  const [demandsOpen, setDemandsOpen] = useState(true);
  const [history, setHistory] = useState<Array<{ nodes: UINode[]; edges: UIEdge[]; demands: UIDemand[] }>>([]);
  const [future, setFuture] = useState<Array<{ nodes: UINode[]; edges: UIEdge[]; demands: UIDemand[] }>>([]);
  const [saveDialogOpen, setSaveDialogOpen] = useState(false);
  const [saveName, setSaveName] = useState("");
  const [savedList, setSavedList] = useState<SavedListItem[]>(collectSaved());
  const [customPresets, setCustomPresets] = useState<CustomPreset[]>(collectCustomPresets());
  const [presetDialogOpen, setPresetDialogOpen] = useState(false);
  const [presetName, setPresetName] = useState("");
  const [activeNetworkName, setActiveNetworkName] = useState<string | null>(null);
  const [nextUpdatesHovered, setNextUpdatesHovered] = useState(false);
  const nextUpdatesTimeout = useRef<number | null>(null);
  useEffect(
    () => () => {
      if (nextUpdatesTimeout.current) {
        window.clearTimeout(nextUpdatesTimeout.current);
      }
    },
    []
  );
  const [nextUpdatesOpen, setNextUpdatesOpen] = useState(false);

  useEffect(() => {
    const { nodes: presetNodes, edges: presetEdges, demands: presetDemands } = threeDisjointPreset();
    setNodes(presetNodes);
    setEdges(presetEdges);
    setDemands(normalizeDemands(presetDemands));
    setActiveNetworkName(null);
  }, []);

  useEffect(() => {
    if (!rateInfoEdgeId) return;
    if (!edges.some((edge) => edge.id === rateInfoEdgeId)) {
      setRateInfoEdgeId(null);
    }
  }, [edges, rateInfoEdgeId]);

  useEffect(() => {
    if (mode !== "addDemand") {
      setPendingDemandNodeId(null);
    }
  }, [mode]);

  const nodeMap = useMemo(() => new Map(nodes.map((n) => [n.id, n])), [nodes]);
  const edgeMap = useMemo(() => new Map(edges.map((edge) => [edge.id, edge])), [edges]);


  const exportSvgToPng = useCallback(
    async (
      svg: SVGSVGElement,
      nodesForBounds: UINode[],
      edgesForBounds: UIEdge[],
      options?: ExportSvgOptions
    ) => {
      try {
        const clone = svg.cloneNode(true) as SVGSVGElement;
        clone.setAttribute("xmlns", "http://www.w3.org/2000/svg");

        const cameraGroup = clone.querySelector("g");
        if (cameraGroup) {
          cameraGroup.setAttribute("transform", "translate(0 0) scale(1)");
        }

        try {
          const originals = svg.querySelectorAll("*");
          const cloned = clone.querySelectorAll("*");
          for (let i = 0; i < cloned.length; i++) {
            const orig = originals[i] as Element | undefined;
            const copy = cloned[i] as Element;
            if (!orig) continue;
            const style = window.getComputedStyle(orig);
            const attributes: Array<[string, string | null]> = [
              ["fill", style.fill],
              ["stroke", style.stroke],
              ["stroke-width", style.strokeWidth],
              ["stroke-linecap", style.strokeLinecap],
              ["stroke-linejoin", style.strokeLinejoin],
              ["font-family", style.fontFamily],
              ["font-size", style.fontSize],
              ["font-weight", style.fontWeight],
              ["color", style.color],
            ];
            attributes.forEach(([name, value]) => {
              if (value && !copy.getAttribute(name)) {
                copy.setAttribute(name, value);
              }
            });
            const inlineStyle = style.cssText;
            if (inlineStyle && inlineStyle.length > 0) {
              copy.setAttribute("style", inlineStyle);
            }
            const passThrough = ["stop-color", "stop-opacity"] as const;
            passThrough.forEach((attr) => {
              const val = orig.getAttribute(attr);
              if (val && !copy.getAttribute(attr)) {
                copy.setAttribute(attr, val);
              }
            });
          }
        } catch (error) {
          console.warn("Failed to inline styles for SVG export", error);
        }

        const points: { x: number; y: number }[] = [];
        nodesForBounds.forEach((node) => points.push({ x: node.x, y: node.y }));
        edgesForBounds.forEach((edge) => {
          points.push({ x: edge.a.x, y: edge.a.y });
          points.push({ x: edge.b.x, y: edge.b.y });
        });
        if (points.length === 0) {
          points.push({ x: 0, y: 0 });
        }

        const margin = 60;
        let minX = Math.min(...points.map((p) => p.x));
        let maxX = Math.max(...points.map((p) => p.x));
        let minY = Math.min(...points.map((p) => p.y));
        let maxY = Math.max(...points.map((p) => p.y));
        if (!isFinite(minX) || !isFinite(maxX) || !isFinite(minY) || !isFinite(maxY)) {
          minX = -margin;
          minY = -margin;
          maxX = margin;
          maxY = margin;
        }

        const rawWidth = Math.max(1, maxX - minX);
        const rawHeight = Math.max(1, maxY - minY);
        const width = rawWidth + margin * 2;
        const height = rawHeight + margin * 2;
        const viewMinX = minX - margin;
        const viewMinY = minY - margin;

        clone.setAttribute("viewBox", `${viewMinX} ${viewMinY} ${width} ${height}`);
        clone.setAttribute("width", `${width}`);
        clone.setAttribute("height", `${height}`);
        const scale = (() => {
          const value = options?.scale ?? 1;
          if (!Number.isFinite(value)) return 1;
          return Math.min(8, Math.max(0.5, value));
        })();

        const serializer = new XMLSerializer();
        const svgString = serializer.serializeToString(clone);
        const svgBase64 = window.btoa(
          Array.from(new TextEncoder().encode(svgString))
            .map((byte) => String.fromCharCode(byte))
            .join("")
        );
        const svgDataUrl = `data:image/svg+xml;base64,${svgBase64}`;

        const blob = new Blob([svgString], { type: "image/svg+xml;charset=utf-8" });
        const url = URL.createObjectURL(blob);

        try {
          const image = await new Promise<HTMLImageElement>((resolve, reject) => {
            const img = new Image();
            img.onload = () => resolve(img);
            img.onerror = () => reject(new Error("Unable to render SVG"));
            img.src = url;
          });
          if (typeof (image as any).decode === "function") {
            try {
              await (image as any).decode();
            } catch {
              // ignore
            }
          }

          const canvas = document.createElement("canvas");
          const scaledWidth = Math.max(1, Math.round(width * scale));
          const scaledHeight = Math.max(1, Math.round(height * scale));
          canvas.width = scaledWidth;
          canvas.height = scaledHeight;
          const ctx = canvas.getContext("2d");
          if (!ctx) {
            throw new Error("Canvas context unavailable");
          }
          ctx.fillStyle = "#ffffff";
          ctx.fillRect(0, 0, canvas.width, canvas.height);
          ctx.drawImage(image, 0, 0, canvas.width, canvas.height);

          return {
            pngUrl: canvas.toDataURL("image/png"),
            svgUrl: svgDataUrl,
            width,
            height,
          } satisfies ExportedFigure;
        } catch (error) {
          console.warn("Failed to draw exported SVG onto canvas", error);
          return { pngUrl: null, svgUrl: svgDataUrl, width, height } satisfies ExportedFigure;
        } finally {
          URL.revokeObjectURL(url);
        }
      } catch (error) {
        console.warn("Failed to export network figure", error);
        return null;
      }
    },
    []
  );
  const nodeClassification = useMemo(() => {
    const map = new Map<string, { primary: string; base: string; combined: string }>();
    if (nodes.length === 0) return map;

    const demandSet = new Set<string>();
    demands.forEach((demand) => {
      demandSet.add(demand.s);
      demandSet.add(demand.t);
    });

    const sortNodes = (list: UINode[]) =>
      [...list].sort((a, b) => a.id.localeCompare(b.id, undefined, { numeric: true, sensitivity: "base" }));

    const assign = (list: UINode[], prefix: string) => {
      const sorted = sortNodes(list);
      let counter = 1;
      sorted.forEach((node) => {
        if (map.has(node.id)) return;
        const autoLabel = `${prefix}${counter++}`;
        const base = node.label ?? node.id;
        if (node.customLabel && base.trim().length > 0) {
          const combined = autoLabel === base ? base : `${base} · ${autoLabel}`;
          map.set(node.id, { primary: base, base: autoLabel, combined });
        } else {
          const combined = autoLabel === base ? autoLabel : `${autoLabel} · ${base}`;
          map.set(node.id, { primary: autoLabel, base, combined });
        }
      });
    };

    assign(nodes.filter((node) => demandSet.has(node.id)), "C");
    assign(nodes.filter((node) => !demandSet.has(node.id) && node.trust === "T"), "T");
    assign(nodes.filter((node) => !demandSet.has(node.id) && node.trust === "UT"), "U");

    nodes.forEach((node) => {
      if (map.has(node.id)) return;
      const base = node.label ?? node.id;
      map.set(node.id, { primary: base, base, combined: base });
    });

    return map;
  }, [nodes, demands]);

  const nodeCanvasLabelMap = useMemo(() => {
    const map = new Map<string, { primary: string; base: string }>();
    nodeClassification.forEach((value, key) => {
      map.set(key, { primary: value.primary, base: value.base });
    });
    return map;
  }, [nodeClassification]);

  const nodeLabelMap = useMemo(() => {
    const map = new Map<string, string>();
    nodes.forEach((node) => {
      const display = nodeCanvasLabelMap.get(node.id)?.primary ?? node.label ?? node.id;
      map.set(node.id, display);
    });
    return map;
  }, [nodes, nodeCanvasLabelMap]);

  const labelFor = useCallback(
    (id: string) => nodeLabelMap.get(id) ?? id,
    [nodeLabelMap]
  );

  const nodesRef = useRef(nodes);
  useEffect(() => {
    nodesRef.current = nodes;
  }, [nodes]);

  const multiNodeSelectionSet = useMemo(() => new Set(multiSelectedNodeIds), [multiSelectedNodeIds]);
  const multiEdgeSelectionSet = useMemo(() => new Set(multiSelectedEdgeIds), [multiSelectedEdgeIds]);

  const defaultVolumeValue = useMemo(
    () => toUnitValue(defaultVolume, defaultVolumeUnit),
    [defaultVolume, defaultVolumeUnit]
  );


  const pushHistory = useCallback(
    (nextState: { nodes: UINode[]; edges: UIEdge[]; demands: UIDemand[] }, clearFuture = true) => {
      if (nextState.nodes === nodes && nextState.edges === edges && nextState.demands === demands) return;
      setHistory((prev) => [...prev.slice(-29), { nodes, edges, demands }]);
      if (clearFuture) setFuture([]);
      const normalizedDemands = normalizeDemands(nextState.demands);
      setNodes(nextState.nodes);
      setEdges(nextState.edges);
      setDemands(normalizedDemands);
    },
    [nodes, edges, demands]
  );

  const handleSelectEdge = useCallback(
    (edgeId: string | null) => {
      if (edgeId === null) {
        setSelectedEdgeId(null);
        setMultiSelectedEdgeIds([]);
        return;
      }
      setSelectedNodeId(null);
      setMultiSelectedNodeIds([]);
      setEdgesOpen(true);
      setSelectedEdgeId(edgeId);
      setMultiSelectedEdgeIds([edgeId]);
    },
    []
  );

  const handleSelectNode = useCallback(
    (nodeId: string | null) => {
      if (nodeId === null) {
        setSelectedNodeId(null);
        setMultiSelectedNodeIds([]);
        return;
      }
      setSelectedEdgeId(null);
      setMultiSelectedEdgeIds([]);
      setNodesOpen(true);
      setSelectedNodeId(nodeId);
      setMultiSelectedNodeIds([nodeId]);
    },
    []
  );

  const handleCanvasSelection = useCallback(
    (selection: { nodes: string[]; edges: string[] }) => {
      const uniqueNodes = Array.from(new Set(selection.nodes));
      const uniqueEdges = Array.from(new Set(selection.edges));
      setMultiSelectedNodeIds(uniqueNodes);
      setMultiSelectedEdgeIds(uniqueEdges);
      if (uniqueNodes.length === 1 && uniqueEdges.length === 0) {
        setSelectedNodeId(uniqueNodes[0]);
        setSelectedEdgeId(null);
        setNodesOpen(true);
      } else if (uniqueEdges.length === 1 && uniqueNodes.length === 0) {
        setSelectedEdgeId(uniqueEdges[0]);
        setSelectedNodeId(null);
        setEdgesOpen(true);
      } else {
        setSelectedNodeId(null);
        setSelectedEdgeId(null);
      }
    },
    []
  );

  const handleUndo = useCallback(() => {
    setHistory((prev) => {
      if (prev.length === 0) return prev;
      const last = prev[prev.length - 1];
      setFuture((f) => [...f, { nodes, edges, demands }]);
      setNodes(last.nodes);
      setEdges(last.edges);
      setDemands(normalizeDemands(last.demands));
      setSelectedDemandId((currentId) =>
        currentId && last.demands.some((d) => d.id === currentId) ? currentId : null
      );
      setRateInfoEdgeId((currentEdge) =>
        currentEdge && last.edges.some((edge) => edge.id === currentEdge) ? currentEdge : null
      );
      setSelectedEdgeId((currentEdge) =>
        currentEdge && last.edges.some((edge) => edge.id === currentEdge) ? currentEdge : null
      );
      setSelectedNodeId((currentNode) =>
        currentNode && last.nodes.some((node) => node.id === currentNode) ? currentNode : null
      );
      setPendingDemandNodeId(null);
      setMultiSelectedNodeIds([]);
      setMultiSelectedEdgeIds([]);
      return prev.slice(0, -1);
    });
  }, [nodes, edges, demands]);

  const handleRedo = useCallback(() => {
    setFuture((prev) => {
      if (prev.length === 0) return prev;
      const next = prev[prev.length - 1];
      setHistory((h) => [...h, { nodes, edges, demands }]);
      setNodes(next.nodes);
      setEdges(next.edges);
      setDemands(normalizeDemands(next.demands));
      setSelectedDemandId((currentId) =>
        currentId && next.demands.some((d) => d.id === currentId) ? currentId : null
      );
      setRateInfoEdgeId((currentEdge) =>
        currentEdge && next.edges.some((edge) => edge.id === currentEdge) ? currentEdge : null
      );
      setSelectedEdgeId((currentEdge) =>
        currentEdge && next.edges.some((edge) => edge.id === currentEdge) ? currentEdge : null
      );
      setSelectedNodeId((currentNode) =>
        currentNode && next.nodes.some((node) => node.id === currentNode) ? currentNode : null
      );
      setPendingDemandNodeId(null);
      setMultiSelectedNodeIds([]);
      setMultiSelectedEdgeIds([]);
      return prev.slice(0, -1);
    });
  }, [nodes, edges, demands]);

  useEffect(() => {
    const handler = (event: KeyboardEvent) => {
      const meta = event.metaKey || event.ctrlKey;
      if (!meta) return;
      if (event.key.toLowerCase() === "z" && !event.shiftKey) {
        event.preventDefault();
        if (history.length > 0) handleUndo();
      } else if (event.key.toLowerCase() === "z" && event.shiftKey) {
        event.preventDefault();
        if (future.length > 0) handleRedo();
      } else if (event.key.toLowerCase() === "y") {
        event.preventDefault();
        if (future.length > 0) handleRedo();
      }
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, [handleUndo, handleRedo, history.length, future.length]);

  const panelCardClass =
    "relative overflow-hidden rounded-2xl border border-slate-200 bg-white/95 text-slate-900 shadow-sm";
  const mainActionButtonClass =
    "w-full h-12 rounded-xl border text-sm font-semibold tracking-wide transition-colors leading-none";
  const presetButtonStyle =
    "bg-white text-slate-800 hover:bg-slate-50 border border-slate-200";
  const shortcutButtonStyle = presetButtonStyle;
  const inactiveModeButtonStyle =
    "bg-white border border-slate-200 text-slate-800 hover:bg-slate-50";
  const activeModeButtonStyle =
    "bg-emerald-500/90 text-white border border-emerald-500/90 hover:bg-emerald-500";
  const dangerButtonStyle =
    "bg-rose-500/90 text-white hover:bg-rose-500 border-rose-500/90 border";
  const iconButtonClass =
    "inline-flex h-9 w-9 items-center justify-center rounded-lg border border-slate-200 bg-white/90 text-slate-600 shadow-sm transition hover:bg-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-300 disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:bg-white";
  const minimalIconButtonClass =
    "inline-flex h-8 w-8 items-center justify-center rounded-md p-1.5 text-slate-500 transition hover:text-emerald-600 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-300";
  const miniActionButtonClass =
    "inline-flex items-center gap-1 rounded-md border border-emerald-200 bg-white px-2 py-1 text-xs font-medium text-emerald-700 shadow-sm transition hover:bg-emerald-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-300";

  const tfPartnerData = useMemo(() => {
    const warnings = new Map<string, string>();
    const soleCentralForEdge = new Map<string, string>();

    const adjacency = new Map<string, UIEdge[]>();
    edges.forEach((edge) => {
      if (edge.tfLinks <= 0 || !edgeHasBothNodes(edge)) return;
      adjacency.set(edge.a.nodeId!, [...(adjacency.get(edge.a.nodeId!) ?? []), edge]);
      adjacency.set(edge.b.nodeId!, [...(adjacency.get(edge.b.nodeId!) ?? []), edge]);
    });

    const trustOf = (nodeId: string | null) => (nodeId ? nodeMap.get(nodeId)?.trust ?? "UT" : "UT");
    const labelForNode = (nodeId: string) => nodeMap.get(nodeId)?.label ?? nodeId;

    function candidatePairing(central: string, e1: UIEdge, e2: UIEdge) {
      if (e1.id === e2.id) return null;
      if (!edgeHasBothNodes(e1) || !edgeHasBothNodes(e2)) return null;
      const far1 = e1.a.nodeId === central ? e1.b.nodeId : e1.a.nodeId;
      const far2 = e2.a.nodeId === central ? e2.b.nodeId : e2.a.nodeId;
      if (!far1 || !far2 || far1 === far2) return null;
      if (trustOf(far1) !== "T" || trustOf(far2) !== "T") return null;
      if ((e1.bb84Links > 0 || e2.bb84Links > 0) && trustOf(central) !== "T") return null;
      return { central, e1: e1.id, e2: e2.id, far1: far1!, far2: far2! };
    }

    const nodeRole = new Map<string, "server" | "client">();
    const edgePaired = new Map<string, Set<string>>();
    const pairingCentral = new Map<string, Set<string>>();

    const edgeIndex = new Map<string, number>();
    edges.forEach((e, idx) => edgeIndex.set(e.id, idx));

    type Candidate = { central: string; e1: UIEdge; e2: UIEdge; priority: number };
    const candidates: Candidate[] = [];

    adjacency.forEach((incident, central) => {
      const sorted = incident
        .slice()
        .sort((a, b) => (edgeIndex.get(a.id) ?? 0) - (edgeIndex.get(b.id) ?? 0));
      for (let i = 0; i < sorted.length; i++) {
        for (let j = i + 1; j < sorted.length; j++) {
          const e1 = sorted[i];
          const e2 = sorted[j];
          const pair = candidatePairing(central, e1, e2);
          if (!pair) continue;
          const priority = Math.min(edgeIndex.get(e1.id) ?? 0, edgeIndex.get(e2.id) ?? 0);
          candidates.push({ central, e1, e2, priority });
        }
      }
    });

    candidates.sort((a, b) => {
      if (a.priority !== b.priority) return a.priority - b.priority;
      if (a.central !== b.central) return a.central.localeCompare(b.central);
      if (a.e1.id !== b.e1.id) return a.e1.id.localeCompare(b.e1.id);
      return a.e2.id.localeCompare(b.e2.id);
    });

    for (const cand of candidates) {
      const { central, e1, e2 } = cand;
      if ((edgePaired.get(e1.id)?.size ?? 0) > 0 || (edgePaired.get(e2.id)?.size ?? 0) > 0) continue;
      const pair = candidatePairing(central, e1, e2);
      if (!pair) continue;
      const far1Role = nodeRole.get(pair.far1);
      const far2Role = nodeRole.get(pair.far2);
      const centralRole = nodeRole.get(central);
      if (far1Role === "server" || far2Role === "server") continue;
      if (centralRole === "client") continue;

      nodeRole.set(central, "server");
      nodeRole.set(pair.far1, "client");
      nodeRole.set(pair.far2, "client");

      edgePaired.set(
        pair.e1,
        new Set([...Array.from(edgePaired.get(pair.e1) ?? new Set<string>()), pair.e2])
      );
      edgePaired.set(
        pair.e2,
        new Set([...Array.from(edgePaired.get(pair.e2) ?? new Set<string>()), pair.e1])
      );

      pairingCentral.set(
        pair.e1,
        new Set([...Array.from(pairingCentral.get(pair.e1) ?? new Set<string>()), central])
      );
      pairingCentral.set(
        pair.e2,
        new Set([...Array.from(pairingCentral.get(pair.e2) ?? new Set<string>()), central])
      );
    }

    edges.forEach((edge) => {
      if (edge.tfLinks <= 0) return;
      if (!edgeHasBothNodes(edge)) {
        warnings.set(edge.id, "Assign TF endpoints to nodes");
        return;
      }
      const paired = edgePaired.get(edge.id);
      if (!paired || paired.size === 0) {
        const a = edge.a.nodeId!;
        const b = edge.b.nodeId!;
        const eligible: string[] = [];
        if (nodeRole.get(a) !== "client") eligible.push(a);
        if (nodeRole.get(b) !== "client") eligible.push(b);

        if (eligible.length === 0) {
          warnings.set(edge.id, "No available TF central: both endpoints are marked as clients");
        } else if (eligible.length === 1) {
          const which = eligible[0];
          warnings.set(
            edge.id,
            `Needs a TF partner on ${labelForNode(which)} with trusted far endpoints`
          );
        } else {
          warnings.set(
            edge.id,
            `Needs a TF partner on ${labelForNode(eligible[0])} or ${labelForNode(eligible[1])} with trusted far endpoints`
          );
        }
        return;
      }
      const centrals = pairingCentral.get(edge.id) ?? new Set<string>();
      if (centrals.size === 1) {
        soleCentralForEdge.set(edge.id, Array.from(centrals)[0]);
      }
    });

    return { warnings, soleCentralForEdge };
  }, [edges, nodeMap]);

  const tfWarnings = useMemo(() => tfPartnerData.warnings, [tfPartnerData]);

  // ...problems computation moved below (needs demandStats)...

  // keyboard shortcuts: Ctrl+Z / Ctrl+Y for undo/redo
  useEffect(() => {
    const handleKeys = (ev: KeyboardEvent) => {
      if ((ev.ctrlKey || ev.metaKey) && !ev.shiftKey && ev.key.toLowerCase() === "z") {
        ev.preventDefault();
        handleUndo();
      }
      if ((ev.ctrlKey || ev.metaKey) && !ev.shiftKey && ev.key.toLowerCase() === "y") {
        ev.preventDefault();
        handleRedo();
      }
    };
    window.addEventListener("keydown", handleKeys);
    return () => window.removeEventListener("keydown", handleKeys);
  }, [handleUndo, handleRedo]);

  const edgeRateMap = useMemo(() => {
    const map = new Map<
      string,
      {
        forward: number;
        reverse: number;
        perLinkRate: number;
        forwardLinks: number;
        reverseLinks: number;
        bb84PerLink: number;
        tfPerLink: number;
        totalRate: number;
      }
    >();
    edges.forEach((edge) => {
      if (!edgeHasBothNodes(edge) || edge.failed) {
        map.set(edge.id, {
          forward: 0,
          reverse: 0,
          perLinkRate: 0,
          forwardLinks: 0,
          reverseLinks: 0,
          bb84PerLink: 0,
          tfPerLink: 0,
          totalRate: 0,
        });
        return;
      }
      const nodeA = edge.a.nodeId ? nodeMap.get(edge.a.nodeId) : undefined;
      const nodeB = edge.b.nodeId ? nodeMap.get(edge.b.nodeId) : undefined;
      const bb84PerLink = computeBb84RatePerLink(edge, nodeA, nodeB);
      const tfPerLink = computeTfRatePerLink(edge, nodeA, nodeB, !tfWarnings.get(edge.id));
      const bb84Total = Math.max(0, edge.bb84Links) * bb84PerLink;
      const tfTotal = Math.max(0, edge.tfLinks) * tfPerLink;
      const totalLinks = Math.max(1, edge.parallelLinks);
      const perLinkRate = (bb84Total + tfTotal) / totalLinks;
      const forwardLinks = Math.max(0, edge.forwardOnlyLinks + edge.bidirectionalLinks);
      const reverseLinks = Math.max(0, edge.reverseOnlyLinks + edge.bidirectionalLinks);
      const totalRate = bb84Total + tfTotal;
      map.set(edge.id, {
        forward: perLinkRate > 0 ? perLinkRate * forwardLinks : 0,
        reverse: perLinkRate > 0 ? perLinkRate * reverseLinks : 0,
        perLinkRate,
        forwardLinks,
        reverseLinks,
        bb84PerLink,
        tfPerLink,
        totalRate,
      });
    });
    return map;
  }, [edges, nodeMap, tfWarnings]);

  const demandStats: DemandStats[] = useMemo(() => {
    // New model: edges are undirected collections of `parallelLinks` physical links.
    // Demands pick the path that maximizes the minimum per-link rate (best-bottleneck).
    // Each demand requires an integer number of parallel links = ceil(volume / bottleneckPerLinkRate).
    // Links are discrete resources per-edge and cannot be shared concurrently. We simulate a greedy
    // allocation (largest-volume demands first) and mark unsatisfied demands with suggestions.

    type Segment = { edgeId: string; from: string; to: string };

    // Build per-edge BEST per-link rate (by protocol) and available links map for that best protocol
    const perLinkRate = new Map<string, number>();
    const availableLinks = new Map<string, number>();
    edges.forEach((edge) => {
      if (!edgeHasBothNodes(edge) || edge.failed) {
        perLinkRate.set(edge.id, 0);
        availableLinks.set(edge.id, 0);
        return;
      }
      const nodeA = edge.a.nodeId ? nodeMap.get(edge.a.nodeId) : undefined;
      const nodeB = edge.b.nodeId ? nodeMap.get(edge.b.nodeId) : undefined;
      const bb84 = computeBb84RatePerLink(edge, nodeA, nodeB);
      const tf = computeTfRatePerLink(edge, nodeA, nodeB, !tfWarnings.get(edge.id));
      const bb84Eligible = (edge.bb84Links ?? 0) > 0 && bb84 > 0;
      const tfEligible = (edge.tfLinks ?? 0) > 0 && tf > 0;
      let best = 0;
      let cap = 0;
      if (bb84Eligible || tfEligible) {
        if (bb84 >= tf) {
          best = bb84Eligible ? bb84 : tfEligible ? tf : 0;
          cap = bb84Eligible ? Math.max(0, Math.floor(edge.bb84Links)) : tfEligible ? Math.max(0, Math.floor(edge.tfLinks)) : 0;
        } else {
          best = tfEligible ? tf : bb84Eligible ? bb84 : 0;
          cap = tfEligible ? Math.max(0, Math.floor(edge.tfLinks)) : bb84Eligible ? Math.max(0, Math.floor(edge.bb84Links)) : 0;
        }
      }
      perLinkRate.set(edge.id, best);
      // when routing awareness is off, we won't decrement; still keep capacity meaningful
      availableLinks.set(edge.id, cap);
    });

    // Build undirected adjacency using per-link rate as the metric for widest-path
    const adjacency = new Map<string, { nodeId: string; edgeId: string; rate: number }[]>();
    edges.forEach((edge) => {
      if (edge.failed || !edgeHasBothNodes(edge)) return;
      const rate = perLinkRate.get(edge.id) ?? 0;
      if (rate <= 0) return;
      const a = edge.a.nodeId!;
      const b = edge.b.nodeId!;
      adjacency.set(a, [...(adjacency.get(a) ?? []), { nodeId: b, edgeId: edge.id, rate }]);
      adjacency.set(b, [...(adjacency.get(b) ?? []), { nodeId: a, edgeId: edge.id, rate }]);
    });

    // Widest-path (maximizes min per-link rate)
    const widestPath = (source: string, target: string) => {
      if (source === target) return { rate: 0, segments: [] as Segment[] };
      const best = new Map<string, number>();
      const prev = new Map<string, { node: string; edgeId: string }>();
      const visited = new Set<string>();
      best.set(source, Number.POSITIVE_INFINITY);

      while (true) {
        let currentNode: string | null = null;
        let currentRate = -1;
        best.forEach((rate, node) => {
          if (visited.has(node)) return;
          if (rate > currentRate) {
            currentRate = rate;
            currentNode = node;
          }
        });
        if (!currentNode) break;
        if (currentNode === target) break;
        visited.add(currentNode);
        const neighbors = adjacency.get(currentNode) ?? [];
        neighbors.forEach((step) => {
          const nextRate = Math.min(currentRate, step.rate);
          if (nextRate > (best.get(step.nodeId) ?? 0)) {
            best.set(step.nodeId, nextRate);
            prev.set(step.nodeId, { node: currentNode!, edgeId: step.edgeId });
          }
        });
      }

      const rate = best.get(target) ?? 0;
      if (rate <= 0) return { rate: 0, segments: [] as Segment[] };
      const segments: Segment[] = [];
      let cursor: string | undefined = target;
      const seen = new Set<string>();
      while (cursor && cursor !== source) {
        if (seen.has(cursor)) break;
        seen.add(cursor);
        const info = prev.get(cursor);
        if (!info) break;
        segments.push({ edgeId: info.edgeId, from: info.node, to: cursor });
        cursor = info.node;
      }
      segments.reverse();
      return { rate, segments };
    };

    const describeEdge = (edge: UIEdge | undefined) => {
      if (!edge) return "edge";
      if (edge.a.nodeId && edge.b.nodeId) return `${labelFor(edge.a.nodeId)} – ${labelFor(edge.b.nodeId)}`;
      return edge.id;
    };

    // Helper: compute all available paths for a demand and rank them by bottleneck rate
    const computeAvailablePaths = (source: string, target: string) => {
      // Get up to 10 edge-disjoint paths
      const pathEdgeIds = findEdgeDisjointPaths(nodes, edges, source, target, 10);
      
      // For each path, compute its bottleneck rate and convert to segments
      const rankedPaths = pathEdgeIds
        .map((edgeIds) => {
          if (edgeIds.length === 0) return null;
          
          // Compute bottleneck per-link rate for this path
          const perLinkRates = edgeIds.map((edgeId) => perLinkRate.get(edgeId) ?? 0);
          if (perLinkRates.some((r) => r <= 0)) return null;
          const bottleneckRate = Math.min(...perLinkRates);
          
          // Convert edge IDs to segments with node information
          const segments: Segment[] = [];
          let currentNode = source;
          for (const edgeId of edgeIds) {
            const edge = edgeMap.get(edgeId);
            if (!edge || !edgeHasBothNodes(edge)) return null;
            const a = edge.a.nodeId!;
            const b = edge.b.nodeId!;
            const nextNode = currentNode === a ? b : a;
            segments.push({ edgeId, from: currentNode, to: nextNode });
            currentNode = nextNode;
          }
          
          if (currentNode !== target) return null; // path doesn't reach target
          
          return { rate: bottleneckRate, segments, edgeIds };
        })
        .filter((p) => p !== null) as { rate: number; segments: Segment[]; edgeIds: string[] }[];
      
      // Sort by descending bottleneck rate (best first)
      rankedPaths.sort((a, b) => b.rate - a.rate);
      
      return rankedPaths;
    };

    // Precompute per-demand best path and links required
    const demandPlans = demands.map((demand) => {
      // Get all available paths for this demand
      const availablePaths = computeAvailablePaths(demand.s, demand.t);
      
      // Use selectedPathIndex if specified, otherwise use path 0 (widest/best)
      const pathIndex = Math.min(demand.selectedPathIndex ?? 0, availablePaths.length - 1);
      const selectedPath = pathIndex >= 0 && availablePaths.length > 0 
        ? availablePaths[pathIndex]
        : null;
      
      // Fall back to widest path algorithm if no paths found or index invalid
      const pathData = selectedPath ?? widestPath(demand.s, demand.t);
      
      const perLink = pathData.rate ?? 0;
      const segments = pathData.segments ?? [];
      const linksNeeded = perLink > 0 ? Math.max(1, Math.ceil(demand.volume / perLink)) : Infinity;
      // Compute the rank of the currently selected path among all available paths (by bottleneck rate)
      const selectedRank = selectedPath ? availablePaths.indexOf(selectedPath) : 0;
      return { demand, perLink, linksNeeded, segments, availablePaths, selectedRank: Math.max(0, selectedRank) };
    });

    // Allocation: greedy by descending demand volume (deterministic)
    const assignments = new Map<string, { links: number; path: Segment[]; perLink: number }>();
    const edgeAssigned = new Map<string, { demandId: string; links: number }[]>();

    const byPriority = [...demandPlans].sort((a, b) => b.demand.volume - a.demand.volume);
    const remaining = new Map(availableLinks);

    byPriority.forEach((plan) => {
      const { demand, linksNeeded, segments, perLink } = plan;
      if (linksNeeded === Infinity || segments.length === 0) {
        // cannot satisfy (no path or zero per-link rate)
        return;
      }

      if (!routingAware) {
        // routing-unaware: demands don't consume each other's links. If path exists and perLink>0 we assign.
        assignments.set(demand.id, { links: linksNeeded, path: segments, perLink });
        // Do not record edgeAssigned to avoid "occupied" style diagnostics when routing awareness is off.
        return;
      }

      // routing-aware mode: check every edge on path has enough remaining links
      let ok = true;
      for (const seg of segments) {
        const rem = remaining.get(seg.edgeId) ?? 0;
        if (rem < linksNeeded) {
          ok = false;
          break;
        }
      }
      if (ok) {
        // allocate
        for (const seg of segments) {
          remaining.set(seg.edgeId, (remaining.get(seg.edgeId) ?? 0) - linksNeeded);
          edgeAssigned.set(seg.edgeId, [...(edgeAssigned.get(seg.edgeId) ?? []), { demandId: demand.id, links: linksNeeded }]);
        }
        assignments.set(demand.id, { links: linksNeeded, path: segments, perLink });
      }
    });

    // Build final stats in original demand order
    return demands.map((demand) => {
      const plan = demandPlans.find((p) => p.demand.id === demand.id)!;
      const assigned = assignments.get(demand.id);
      const k = maxEdgeDisjointPaths(nodes, edges, demand.s, demand.t);
      if (!assigned) {
        // unsatisfied: find the first bottleneck edge on planned path
        const segments = plan.segments;
        let reason: string | undefined;
        let suggestion: DemandStats["suggestion"] | undefined;
        let achievedRate = 0;
        const limitingEdges: { edgeId: string; label: string }[] = [];

        if (segments.length === 0 || !isFinite(plan.linksNeeded)) {
          const undirectedReachable = hasPath(nodes, edges, demand.s, demand.t);
          if (!undirectedReachable) {
            reason = `No operational route exists between ${labelFor(demand.s)} and ${labelFor(demand.t)}.`;
          } else {
            reason = "All feasible paths currently deliver zero per-link key-rate; adjust protocols or add parallel links.";
          }
        } else if (routingAware) {
          // find worst remaining edge
          let bottleneckEdgeId: string | null = null;
          let minRemaining = Infinity;
          for (const seg of segments) {
            const rem = remaining.get(seg.edgeId) ?? 0;
            if (rem < minRemaining) {
              minRemaining = rem;
              bottleneckEdgeId = seg.edgeId;
            }
          }
          if (bottleneckEdgeId) {
            const need = Math.max(1, plan.linksNeeded - (remaining.get(bottleneckEdgeId) ?? 0));
            suggestion = {
              edgeId: bottleneckEdgeId,
              edgeLabel: describeEdge(edgeMap.get(bottleneckEdgeId)),
              direction: "forward",
              neededLinks: need,
            };
            const conflicting = edgeAssigned.get(bottleneckEdgeId) ?? [];
            const conflictingList = conflicting.map((c) => ({ id: c.demandId, label: demands.find((d) => d.id === c.demandId)?.id ?? c.demandId, links: c.links }));
            reason = `Insufficient parallel links on ${describeEdge(edgeMap.get(bottleneckEdgeId))}; conflicting demands: ${conflictingList
              .map((c) => `${c.id}(${c.links})`)
              .join(", ")}`;
            limitingEdges.push({ edgeId: bottleneckEdgeId, label: describeEdge(edgeMap.get(bottleneckEdgeId)) });
          }
        }

        return {
          id: demand.id,
          s: demand.s,
          t: demand.t,
          k,
          ok: k >= t + 1,
          rate: achievedRate,
          meetsVolume: false,
          deficit: Math.max(0, demand.volume - achievedRate),
          suggestion,
          route: plan.segments.map((s) => ({ edgeId: s.edgeId, from: s.from, to: s.to, direction: "forward" })),
          reason,
          pathRank: plan.selectedRank,
          pathsCount: plan.availablePaths.length,
          limitingEdges,
        };
      }

      // satisfied
      const perLink = assigned.perLink;
      const links = assigned.links;
      const rate = perLink * links; // achieved bit/s
      const meetsVolume = rate >= demand.volume;
      const limitingEdges = (() => {
        if (!assigned.path || assigned.path.length === 0) return [];
        let minRate = Number.POSITIVE_INFINITY;
        const rates: { edgeId: string; rate: number }[] = [];
        for (const segment of assigned.path) {
          const info = edgeRateMap.get(segment.edgeId);
          const value = info?.perLinkRate ?? 0;
          rates.push({ edgeId: segment.edgeId, rate: value });
          if (value > 0 && value < minRate) minRate = value;
        }
        if (!isFinite(minRate)) return [];
        const tolerance = Math.max(1e-9, Math.abs(minRate) * 1e-3);
        return rates
          .filter(({ rate }) => rate > 0 && Math.abs(rate - minRate) <= tolerance)
          .map(({ edgeId }) => ({ edgeId, label: describeEdge(edgeMap.get(edgeId)) }));
      })();
      return {
        id: demand.id,
        s: demand.s,
        t: demand.t,
        k,
        ok: k >= t + 1,
        rate,
        meetsVolume,
        deficit: Math.max(0, demand.volume - rate),
        suggestion: undefined,
        route: assigned.path.map((s) => ({ edgeId: s.edgeId, from: s.from, to: s.to, direction: "forward" })),
        reason: meetsVolume ? undefined : `Delivering ${formatRate(rate)} but need ${demand.volume.toFixed(1)} bit/s.`,
        pathRank: plan.selectedRank,
        pathsCount: plan.availablePaths.length,
        limitingEdges,
      };
    });
  }, [nodes, edges, demands, t, edgeRateMap, edgeMap, labelFor, routingAware, tfWarnings, nodeMap]);

  // Build edge occupancy map from allocation in demandStats: which demand(s) occupy each edge
  const edgeOccupancy = useMemo(() => {
    if (!routingAware) {
      // When routing awareness is disabled, treat edges as non-congested: no occupancy reporting.
      return new Map<string, { demandId: string; links: number }[]>();
    }
    const map = new Map<string, { demandId: string; links: number }[]>();
    // reconstruct the allocation similarly to the allocation phase in demandStats
    // We'll reuse the greedy allocation logic to know which demand took which edge.
    // Build per-link rate and available links
    const perLinkRate = new Map<string, number>();
    const remaining = new Map<string, number>();
    edges.forEach((edge) => {
      if (!edgeHasBothNodes(edge) || edge.failed) {
        perLinkRate.set(edge.id, 0);
        remaining.set(edge.id, 0);
        return;
      }
      const nodeA = edge.a.nodeId ? nodeMap.get(edge.a.nodeId) : undefined;
      const nodeB = edge.b.nodeId ? nodeMap.get(edge.b.nodeId) : undefined;
      const bb84 = computeBb84RatePerLink(edge, nodeA, nodeB);
      const tf = computeTfRatePerLink(edge, nodeA, nodeB, !tfWarnings.get(edge.id));
      const bb84Eligible = (edge.bb84Links ?? 0) > 0 && bb84 > 0;
      const tfEligible = (edge.tfLinks ?? 0) > 0 && tf > 0;
      let best = 0;
      let cap = 0;
      if (bb84Eligible || tfEligible) {
        if (bb84 >= tf) {
          best = bb84Eligible ? bb84 : tfEligible ? tf : 0;
          cap = bb84Eligible ? Math.max(0, Math.floor(edge.bb84Links)) : tfEligible ? Math.max(0, Math.floor(edge.tfLinks)) : 0;
        } else {
          best = tfEligible ? tf : bb84Eligible ? bb84 : 0;
          cap = tfEligible ? Math.max(0, Math.floor(edge.tfLinks)) : bb84Eligible ? Math.max(0, Math.floor(edge.bb84Links)) : 0;
        }
      }
      perLinkRate.set(edge.id, best);
      remaining.set(edge.id, cap);
    });

    // compute widest path for each demand
    type Segment = { edgeId: string; from: string; to: string };
    const adjacency = new Map<string, { nodeId: string; edgeId: string; rate: number }[]>();
    edges.forEach((edge) => {
      if (edge.failed || !edgeHasBothNodes(edge)) return;
      const rate = perLinkRate.get(edge.id) ?? 0;
      if (rate <= 0) return;
      const a = edge.a.nodeId!;
      const b = edge.b.nodeId!;
      adjacency.set(a, [...(adjacency.get(a) ?? []), { nodeId: b, edgeId: edge.id, rate }]);
      adjacency.set(b, [...(adjacency.get(b) ?? []), { nodeId: a, edgeId: edge.id, rate }]);
    });

    const widestPath = (source: string, target: string) => {
      if (source === target) return { rate: 0, segments: [] as Segment[] };
      const best = new Map<string, number>();
      const prev = new Map<string, { node: string; edgeId: string }>();
      const visited = new Set<string>();
      best.set(source, Number.POSITIVE_INFINITY);
      while (true) {
        let currentNode: string | null = null;
        let currentRate = -1;
        best.forEach((rate, node) => {
          if (visited.has(node)) return;
          if (rate > currentRate) {
            currentRate = rate;
            currentNode = node;
          }
        });
        if (!currentNode) break;
        if (currentNode === target) break;
        visited.add(currentNode);
        const neighbors = adjacency.get(currentNode) ?? [];
        neighbors.forEach((step) => {
          const nextRate = Math.min(currentRate, step.rate);
          if (nextRate > (best.get(step.nodeId) ?? 0)) {
            best.set(step.nodeId, nextRate);
            prev.set(step.nodeId, { node: currentNode!, edgeId: step.edgeId });
          }
        });
      }
      const rate = best.get(target) ?? 0;
      if (rate <= 0) return { rate: 0, segments: [] as Segment[] };
      const segments: Segment[] = [];
      let cursor: string | undefined = target;
      const seen = new Set<string>();
      while (cursor && cursor !== source) {
        if (seen.has(cursor)) break;
        seen.add(cursor);
        const info = prev.get(cursor);
        if (!info) break;
        segments.push({ edgeId: info.edgeId, from: info.node, to: cursor });
        cursor = info.node;
      }
      segments.reverse();
      return { rate, segments };
    };

    // Helper: compute all available paths for a demand and rank them by bottleneck rate
    const computeAvailablePathsForOccupancy = (source: string, target: string) => {
      const pathEdgeIds = findEdgeDisjointPaths(nodes, edges, source, target, 10);
      const rankedPaths = pathEdgeIds
        .map((edgeIds) => {
          if (edgeIds.length === 0) return null;
          const perLinkRates = edgeIds.map((edgeId) => perLinkRate.get(edgeId) ?? 0);
          if (perLinkRates.some((r) => r <= 0)) return null;
          const bottleneckRate = Math.min(...perLinkRates);
          const segments: Segment[] = [];
          let currentNode = source;
          for (const edgeId of edgeIds) {
            const edge = edges.find((e) => e.id === edgeId);
            if (!edge || !edgeHasBothNodes(edge)) return null;
            const a = edge.a.nodeId!;
            const b = edge.b.nodeId!;
            const nextNode = currentNode === a ? b : a;
            segments.push({ edgeId, from: currentNode, to: nextNode });
            currentNode = nextNode;
          }
          if (currentNode !== target) return null;
          return { rate: bottleneckRate, segments };
        })
        .filter((p) => p !== null) as { rate: number; segments: Segment[] }[];
      rankedPaths.sort((a, b) => b.rate - a.rate);
      return rankedPaths;
    };

    const demandPlans = demands.map((demand) => {
      const availablePaths = computeAvailablePathsForOccupancy(demand.s, demand.t);
      const pathIndex = Math.min(demand.selectedPathIndex ?? 0, availablePaths.length - 1);
      const selectedPath = pathIndex >= 0 && availablePaths.length > 0 
        ? availablePaths[pathIndex]
        : null;
      const pathData = selectedPath ?? widestPath(demand.s, demand.t);
      const perLink = pathData.rate ?? 0;
      const segments = pathData.segments ?? [];
      const linksNeeded = perLink > 0 ? Math.max(1, Math.ceil(demand.volume / perLink)) : Infinity;
      return { demand, perLink, linksNeeded, segments };
    });

    const byPriority = [...demandPlans].sort((a, b) => b.demand.volume - a.demand.volume);

    byPriority.forEach((plan) => {
      const { demand, linksNeeded, segments } = plan;
      if (linksNeeded === Infinity || segments.length === 0) return;
      if (!routingAware) {
        // routing-unaware: list which demands would use edges, but don't decrement remaining
        for (const seg of segments) {
          map.set(seg.edgeId, [...(map.get(seg.edgeId) ?? []), { demandId: demand.id, links: linksNeeded }]);
        }
        return;
      }
      let ok = true;
      for (const seg of segments) {
        const rem = remaining.get(seg.edgeId) ?? 0;
        if (rem < linksNeeded) {
          ok = false;
          break;
        }
      }
      if (ok) {
        for (const seg of segments) {
          remaining.set(seg.edgeId, (remaining.get(seg.edgeId) ?? 0) - linksNeeded);
          map.set(seg.edgeId, [...(map.get(seg.edgeId) ?? []), { demandId: demand.id, links: linksNeeded }]);
        }
      }
    });

    return map;
  }, [demands, edges, edgeRateMap, edgeMap, routingAware]);

  // Quick-fix: try to reroute a demand to an alternate disjoint path
  function prioritizeDemand(demandId: string) {
    const demand = demands.find((d) => d.id === demandId);
    if (!demand) return;
    
    // Find all disjoint paths and rank them by bottleneck per-link rate (desc)
    const pathEdgeIds = findEdgeDisjointPaths(nodes, edges, demand.s, demand.t, 50);
    if (!pathEdgeIds || pathEdgeIds.length === 0) {
      window.alert("No paths found for this demand.");
      return;
    }
    const ranked = pathEdgeIds
      .map((p) => {
        const rates = p.map((eid) => {
          const e = edges.find((x) => x.id === eid);
          if (!e || !edgeHasBothNodes(e) || e.failed) return 0;
          const nodeA = e.a.nodeId ? nodeMap.get(e.a.nodeId) : undefined;
          const nodeB = e.b.nodeId ? nodeMap.get(e.b.nodeId) : undefined;
          const bb84 = computeBb84RatePerLink(e, nodeA, nodeB);
          const tf = computeTfRatePerLink(e, nodeA, nodeB, !tfWarnings.get(e.id));
          const bb84Eligible = (e.bb84Links ?? 0) > 0 && bb84 > 0;
          const tfEligible = (e.tfLinks ?? 0) > 0 && tf > 0;
          let best = 0;
          if (bb84Eligible || tfEligible) {
            best = Math.max(bb84Eligible ? bb84 : 0, tfEligible ? tf : 0);
          }
          return best;
        });
        if (rates.length === 0 || rates.some((r) => r <= 0)) return null;
        const perLink = Math.min(...rates);
        return { edgeIds: p, perLink };
      })
      .filter((x) => x !== null)
      .sort((a, b) => (b!.perLink - a!.perLink)) as { edgeIds: string[]; perLink: number }[];

    if (ranked.length <= 1) {
      window.alert("Only one path exists for this demand.");
      return;
    }

    const currentRank = demand.selectedPathIndex ?? 0;
    const nextRank = ranked.length > 0 ? (currentRank + 1) % ranked.length : 0;
    const next = ranked[nextRank];

    const updatedDemands = demands.map((d) =>
      d.id === demandId ? { ...d, selectedPathIndex: nextRank } : d
    );
    pushHistory({ nodes, edges, demands: updatedDemands });
    setSelectedDemandId(demandId);
    setDemandsOpen(true);
    setFlashPathEdges(next.edgeIds);
    window.setTimeout(() => setFlashPathEdges(null), 1500);
  }

  const overallOK = useMemo(() => demandStats.every((stat) => stat.ok), [demandStats]);
  const allDemandsSatisfied = useMemo(() => demandStats.every((stat) => stat.meetsVolume), [demandStats]);
  const overallGood = overallOK && allDemandsSatisfied;

  const highlightContext = useMemo(() => {
    if (!selectedDemandId)
      return {
        highlight: new Set<string>(),
        colorMap: new Map<string, string>(),
      };
    const demand = demands.find((d) => d.id === selectedDemandId);
    if (!demand)
      return {
        highlight: new Set<string>(),
        colorMap: new Map<string, string>(),
      };
    const paths = findEdgeDisjointPaths(nodes, edges, demand.s, demand.t, 20);
    const highlight = new Set<string>();
    const colorMap = new Map<string, string>();
    paths.forEach((path, i) => {
      const color = `hsl(${(i * 127) % 360} 80% 40%)`;
      path.forEach((edgeId) => {
        highlight.add(edgeId);
        if (!colorMap.has(edgeId)) colorMap.set(edgeId, color);
      });
    });
    if (flashPathEdges && flashPathEdges.length > 0) {
      flashPathEdges.forEach((edgeId) => {
        highlight.add(edgeId);
        colorMap.set(edgeId, "#2563eb");
      });
    }
    return { highlight, colorMap };
  }, [nodes, edges, demands, selectedDemandId, flashPathEdges]);

  const edgeColorMap = useMemo(() => {
    const map = new Map(highlightContext.colorMap);
    if (selectedEdgeId && !map.has(selectedEdgeId)) {
      map.set(selectedEdgeId, "#2563eb");
    }
    return map;
  }, [highlightContext.colorMap, selectedEdgeId]);

  const highlightEdges = useMemo(() => {
    const set = new Set(highlightContext.highlight);
    multiEdgeSelectionSet.forEach((id) => set.add(id));
    if (selectedEdgeId) set.add(selectedEdgeId);
    return set;
  }, [highlightContext.highlight, multiEdgeSelectionSet, selectedEdgeId]);

  const animatedPathSegments = useMemo(() => {
    if (!selectedDemandId) return [] as Array<{ x1: number; y1: number; x2: number; y2: number }>;
    const stat = demandStats.find((item) => item.id === selectedDemandId);
    if (!stat || !stat.route || stat.route.length === 0) return [] as Array<{ x1: number; y1: number; x2: number; y2: number }>;
    const segments = stat.route
      .map((segment) => {
        const fromNode = nodeMap.get(segment.from);
        const toNode = nodeMap.get(segment.to);
        if (!fromNode || !toNode) return null;
        return { x1: fromNode.x, y1: fromNode.y, x2: toNode.x, y2: toNode.y };
      })
      .filter((segment): segment is { x1: number; y1: number; x2: number; y2: number } => segment !== null);
    return segments;
  }, [selectedDemandId, demandStats, nodeMap]);

  function applyEdgesUpdate(updater: (prev: UIEdge[]) => UIEdge[]) {
    const nextEdges = updater(edges).map((edge) => syncEdgeWithNodes(edge, nodes));
    pushHistory({ nodes, edges: nextEdges, demands });
  }

  function handleAddNode(x: number, y: number, trust: TrustLevel = defaultTrust, recordHistory = true) {
    const id = newNodeId(nodes);
    const node = createNode(id, x, y, trust);
    const nextNodes = [...nodes, node];
    const nextEdges = edges.map((edge) => syncEdgeWithNodes(edge, nextNodes));
    const state = { nodes: nextNodes, edges: nextEdges, demands };
    if (recordHistory) pushHistory(state);
    else {
      setNodes(nextNodes);
      setEdges(nextEdges);
    }
  // only open/select in the side panel when in explicit select mode
  if (mode === "select") handleSelectNode(id);
  }

  function handleMoveNodes(updates: Array<{ id: string; x: number; y: number }>) {
    if (updates.length === 0) return;
    setNodes((prevNodes) => {
      const updateMap = new Map(updates.map((update) => [update.id, update]));
      const nextNodes = prevNodes.map((node) => {
        const update = updateMap.get(node.id);
        return update ? { ...node, x: update.x, y: update.y } : node;
      });
      const attachmentThreshold = 20;
      setEdges((prevEdges) =>
        prevEdges.map((edge) => {
          let updatedEdge: UIEdge = edge;
          (["a", "b"] as const).forEach((key) => {
            const endpoint = updatedEdge[key];
            if (endpoint.nodeId) return;
            for (const update of updates) {
              const dx = update.x - endpoint.x;
              const dy = update.y - endpoint.y;
              if (Math.hypot(dx, dy) <= attachmentThreshold) {
                updatedEdge = {
                  ...updatedEdge,
                  [key]: { nodeId: update.id, x: update.x, y: update.y },
                } as UIEdge;
                break;
              }
            }
          });
          return syncEdgeWithNodes(updatedEdge, nextNodes);
        })
      );
      return nextNodes;
    });
  }

  function handleMoveNode(id: string, x: number, y: number) {
    handleMoveNodes([{ id, x, y }]);
  }

  function handleDeleteNode(id: string) {
    const filteredNodes = nodes.filter((node) => node.id !== id);
    const filteredEdges = removeNodeFromEdges(edges, id);
    const filteredDemands = demands.filter((d) => d.s !== id && d.t !== id);
    const { nodes: renNodes, edges: renEdges, demands: renDemands, idMap } = renumberGraph(
      filteredNodes,
      filteredEdges,
      filteredDemands
    );
    pushHistory({ nodes: renNodes, edges: renEdges, demands: renDemands });
    setMultiSelectedNodeIds([]);
    setMultiSelectedEdgeIds([]);

    if (selectedDemandId && !renDemands.some((d) => d.id === selectedDemandId)) {
      setSelectedDemandId(null);
    }

    if (pendingDemandNodeId) {
      setPendingDemandNodeId(idMap.get(pendingDemandNodeId) ?? null);
    }

    setSelectedNodeId((current) => {
      if (!current) return null;
      if (current === id) return null;
      const mapped = idMap.get(current);
      return mapped ?? (renNodes.some((node) => node.id === current) ? current : null);
    });

    setSelectedEdgeId((current) =>
      current && renEdges.some((edge) => edge.id === current) ? current : null
    );
  }

  function handleAddEdge(start: EdgeEndpointInput, end: EdgeEndpointInput) {
    const id = newEdgeId(edges);
    const startNode = start.nodeId ? nodeMap.get(start.nodeId) : null;
    const endNode = end.nodeId ? nodeMap.get(end.nodeId) : null;
    const edge = createEdge(
      id,
      createEdgeEndpoint({ nodeId: start.nodeId, x: startNode ? startNode.x : start.x, y: startNode ? startNode.y : start.y }),
      createEdgeEndpoint({ nodeId: end.nodeId, x: endNode ? endNode.x : end.x, y: endNode ? endNode.y : end.y })
    );
  pushHistory({ nodes, edges: [...edges, edge], demands });
  // don't force opening/scrolling panels on creation unless user is in select mode
  if (mode === "select") handleSelectEdge(id);
  }

  const handleSplitEdge = useCallback(
    (edgeId: string, x: number, y: number) => {
      const edge = edges.find((item) => item.id === edgeId);
      if (!edge || !edgeHasBothNodes(edge)) {
        window.alert("Select an edge with both endpoints assigned before inserting a node.");
        return;
      }
      const requiresConfirm = edge.bb84Links > 0;
      if (requiresConfirm) {
        const proceed = window.confirm(
          "Inserting a Charlie will convert all BB84 links on this edge to TF links. Continue?"
        );
        if (!proceed) return;
      }

      const newNodeIdValue = newNodeId(nodes);
      const newNode = createNode(newNodeIdValue, x, y, "UT");
      const totalLinks = Math.max(1, edge.parallelLinks);

      const remainingEdges = edges.filter((item) => item.id !== edgeId);

      const firstEdgeId = newEdgeId(remainingEdges);
      const secondEdgeId = newEdgeId([...remainingEdges, { ...edge, id: firstEdgeId }]);

      const nextNodes = [...nodes, newNode];
      const sharedOptions = {
        parallelLinks: totalLinks,
        bb84Links: 0,
        tfLinks: totalLinks,
        channelLossDbPerKm: edge.channelLossDbPerKm,
        additionalLossDb: edge.additionalLossDb,
        failed: edge.failed,
      } as const;

      const firstEdge = syncEdgeWithNodes(
        createEdge(
          firstEdgeId,
          createEdgeEndpoint({ nodeId: edge.a.nodeId, x: edge.a.x, y: edge.a.y }),
          createEdgeEndpoint({ nodeId: newNodeIdValue, x, y }),
          sharedOptions
        ),
        nextNodes
      );

      const secondEdge = syncEdgeWithNodes(
        createEdge(
          secondEdgeId,
          createEdgeEndpoint({ nodeId: newNodeIdValue, x, y }),
          createEdgeEndpoint({ nodeId: edge.b.nodeId, x: edge.b.x, y: edge.b.y }),
          sharedOptions
        ),
        nextNodes
      );

      const nextEdges = [...remainingEdges, firstEdge, secondEdge];
  pushHistory({ nodes: nextNodes, edges: nextEdges, demands });
  if (mode === "select") handleSelectNode(newNodeIdValue);
      handleSelectEdge(null);
    },
    [edges, nodes, demands, handleSelectEdge, handleSelectNode]
  );

  function handleCreateNodeFromEdge(edgeId: string, endpoint: "a" | "b") {
    const edge = edges.find((e) => e.id === edgeId);
    if (!edge) return;
    const point = endpoint === "a" ? edge.a : edge.b;
    const id = newNodeId(nodes);
    const node = createNode(id, point.x, point.y, defaultTrust);
    const nextNodes = [...nodes, node];
    const nextEdges = edges.map((candidate) => {
      if (candidate.id !== edgeId) return candidate;
      const updated = {
        ...candidate,
        [endpoint]: { nodeId: id, x: node.x, y: node.y },
      } as UIEdge;
      return normalizeEdge(syncEdgeWithNodes(updated, nextNodes));
    });
    pushHistory({ nodes: nextNodes, edges: nextEdges, demands });
  if (mode === "select") handleSelectNode(id);
  }

  function handleDemandNodeSelection(nodeId: string | null) {
    // clicking empty canvas should cancel pending selection
    if (nodeId === null) {
      setPendingDemandNodeId(null);
      return;
    }

    // prevent selecting untrusted nodes as source/target
    const node = nodeMap.get(nodeId);
    if (node && node.trust === "UT") {
      window.alert("Cannot select an untrusted node as source or target for demands.");
      return;
    }

    if (!pendingDemandNodeId) {
      setPendingDemandNodeId(nodeId);
    } else if (pendingDemandNodeId && pendingDemandNodeId !== nodeId) {
      // prevent creating a duplicate demand with same direction (s -> t)
      const exists = demands.some((d) => d.s === pendingDemandNodeId && d.t === nodeId);
      if (exists) {
        const sLabel = nodeLabelMap.get(pendingDemandNodeId) ?? pendingDemandNodeId;
        const tLabel = nodeLabelMap.get(nodeId) ?? nodeId;
        window.alert(`A demand from ${sLabel} to ${tLabel} already exists.`);
        setPendingDemandNodeId(null);
        return;
      }
      const id = newDemandId(demands);
      const newDemand: UIDemand = {
        id,
        s: pendingDemandNodeId,
        t: nodeId,
        volume: defaultVolume,
        volumeUnit: defaultVolumeUnit,
      };
      const nextDemands = [...demands, newDemand];
      pushHistory({ nodes, edges, demands: nextDemands });
      setSelectedDemandId(id);
      setPendingDemandNodeId(null);
    }
  }

  function handleTrustChange(nodeId: string, trust: TrustLevel) {
    const current = nodes.find((node) => node.id === nodeId);
    if (!current || current.trust === trust) return;
    const nextNodes = nodes.map((node) => (node.id === nodeId ? { ...node, trust } : node));
    const nextEdges = edges.map((edge) => syncEdgeWithNodes(edge, nextNodes));
    pushHistory({ nodes: nextNodes, edges: nextEdges, demands });
  }

  function handleNodeParamChange<K extends keyof UINode>(nodeId: string, key: K, value: UINode[K]) {
    const current = nodes.find((node) => node.id === nodeId);
    if (!current || current[key] === value) return;
    const nextNodes = nodes.map((node) => (node.id === nodeId ? { ...node, [key]: value } : node));
    const nextEdges = edges.map((edge) => syncEdgeWithNodes(edge, nextNodes));
    pushHistory({ nodes: nextNodes, edges: nextEdges, demands });
  }

  function handleNodeLabelChange(nodeId: string, label: string) {
    const current = nodes.find((node) => node.id === nodeId);
    if (!current) return;
    const trimmed = label.trim();
    const nextLabel = trimmed.length === 0 ? current.id : trimmed;
    const custom = trimmed.length !== 0 && trimmed !== current.id;
    if (current.label === nextLabel && current.customLabel === custom) return;
    const nextNodes = nodes.map((node) =>
      node.id === nodeId ? { ...node, label: nextLabel, customLabel: custom } : node
    );
    pushHistory({ nodes: nextNodes, edges, demands });
  }

  // Renaming with N# rules and uniqueness constraints
  function handleRenameNodeId(oldId: string, newIdRaw: string) {
    const oldNode = nodes.find((n) => n.id === oldId);
    if (!oldNode) return;
    const newId = newIdRaw.trim();
    if (newId.length === 0 || newId === oldId) return;

    const isNFormat = (s: string) => /^N\d+$/.test(s);
    const parseN = (s: string) => (isNFormat(s) ? parseInt(s.slice(1), 10) : null);
    const formatN = (k: number) => `N${k}`;

    const existingIds = new Set(nodes.map((n) => n.id));
    const newIdExists = existingIds.has(newId);
    const oldIsN = isNFormat(oldId);
    const newIsN = isNFormat(newId);

    // Helper to apply a mapping of node IDs and update edges/demands consistently
    const applyIdMap = (idMap: Map<string, string>) => {
      const remapId = (id: string) => idMap.get(id) ?? id;
      const updatedNodes = nodes.map((n) => {
        const nextId = remapId(n.id);
        const updateLabel = !n.customLabel && n.label === n.id;
        return { ...n, id: nextId, label: updateLabel ? nextId : n.label };
      });
      const updatedEdges = edges.map((e) => {
        const a = { ...e.a, nodeId: e.a.nodeId ? remapId(e.a.nodeId) : e.a.nodeId };
        const b = { ...e.b, nodeId: e.b.nodeId ? remapId(e.b.nodeId) : e.b.nodeId };
        return { ...e, a, b } as UIEdge;
      }).map((e) => syncEdgeWithNodes(e, updatedNodes));
      const updatedDemands = demands.map((d) => ({
        ...d,
        s: remapId(d.s),
        t: remapId(d.t),
      }));
      pushHistory({ nodes: updatedNodes, edges: updatedEdges, demands: updatedDemands });
      setSelectedNodeId(remapId(oldId));
    };

    if (!newIdExists) {
      // Simple case: target unused
      const idMap = new Map<string, string>();
      idMap.set(oldId, newId);
      // If old was N#, compress numbers greater than old
      if (oldIsN) {
        const nOld = parseN(oldId)!;
        nodes.forEach((n) => {
          const k = parseN(n.id);
          if (k !== null && k > nOld) idMap.set(n.id, formatN(k - 1));
        });
      }
      applyIdMap(idMap);
      return;
    }

    // Target exists
    if (newIsN) {
      if (oldIsN) {
        // Swap IDs if both are N#
        const idMap = new Map<string, string>();
        idMap.set(oldId, newId);
        idMap.set(newId, oldId);
        applyIdMap(idMap);
        return;
      } else {
        // old not N#, new is N# already exists: existing N# moves to next available, old takes newId
        const nums = nodes.map((n) => parseN(n.id)).filter((x): x is number => x !== null);
        const maxK = nums.length ? Math.max(...nums) : 0;
        const nextId = formatN(maxK + 1);
        const idMap = new Map<string, string>();
        idMap.set(newId, nextId);
        idMap.set(oldId, newId);
        applyIdMap(idMap);
        return;
      }
    }

    // newId exists and is not N#: reject
    window.alert(`Node name "${newId}" is already in use.`);
  }

  const handleParallelLinksChange = (edgeId: string, value: number) => {
    applyEdgesUpdate((prev) =>
      prev.map((edge) => (edge.id === edgeId ? adjustEdgeProtocols(edge, { parallelLinks: value }) : edge))
    );
  };

  const handleProtocolAllocationChange = (edgeId: string, kind: "bb84" | "tf", value: number) => {
    applyEdgesUpdate((prev) =>
      prev.map((edge) =>
        edge.id === edgeId
          ? adjustEdgeProtocols(edge, kind === "bb84" ? { bb84Links: value } : { tfLinks: value })
          : edge
      )
    );
  };

  const handleLossChange = (edgeId: string, field: "channelLossDbPerKm" | "additionalLossDb", value: number) => {
    applyEdgesUpdate((prev) => prev.map((edge) => (edge.id === edgeId ? { ...edge, [field]: value } : edge)));
  };

  const handleToggleEdge = (edgeId: string) => {
    applyEdgesUpdate((prev) => prev.map((edge) => (edge.id === edgeId ? { ...edge, failed: !edge.failed } : edge)));
  };

  const handleRemoveEdge = (edgeId: string) => {
    const nextEdges = edges.filter((edge) => edge.id !== edgeId);
    pushHistory({ nodes, edges: nextEdges, demands });
    if (rateInfoEdgeId === edgeId) setRateInfoEdgeId(null);
    setMultiSelectedEdgeIds((prev) => prev.filter((id) => id !== edgeId));
  };

  const handleRemoveSelection = useCallback(() => {
    if (multiSelectedNodeIds.length === 0 && multiSelectedEdgeIds.length === 0) return;
    const nodesToRemove = new Set(multiSelectedNodeIds);
    const edgesToRemove = new Set(multiSelectedEdgeIds);
    const filteredNodes = nodes.filter((node) => !nodesToRemove.has(node.id));
    let filteredEdges = edges.filter((edge) => !edgesToRemove.has(edge.id));
    const rateAffected =
      rateInfoEdgeId !== null &&
      edges.some((edge) => {
        if (edge.id !== rateInfoEdgeId) return false;
        const nodeA = edge.a.nodeId ?? null;
        const nodeB = edge.b.nodeId ?? null;
        return (
          edgesToRemove.has(edge.id) ||
          (nodeA !== null && nodesToRemove.has(nodeA)) ||
          (nodeB !== null && nodesToRemove.has(nodeB))
        );
      });
    filteredEdges = filteredEdges.filter(
      (edge) =>
        (!edge.a.nodeId || !nodesToRemove.has(edge.a.nodeId)) &&
        (!edge.b.nodeId || !nodesToRemove.has(edge.b.nodeId))
    );
    const filteredDemands = demands.filter(
      (demand) => !nodesToRemove.has(demand.s) && !nodesToRemove.has(demand.t)
    );
    const { nodes: renNodes, edges: renEdges, demands: renDemands } = renumberGraph(
      filteredNodes,
      filteredEdges,
      filteredDemands
    );
    pushHistory({ nodes: renNodes, edges: renEdges, demands: renDemands });
    if (rateAffected) setRateInfoEdgeId(null);
    setSelectedNodeId(null);
    setSelectedEdgeId(null);
    setSelectedDemandId((current) =>
      current && renDemands.some((demand) => demand.id === current) ? current : null
    );
    setPendingDemandNodeId(null);
    setMultiSelectedNodeIds([]);
    setMultiSelectedEdgeIds([]);
  }, [
    multiSelectedNodeIds,
    multiSelectedEdgeIds,
    nodes,
    edges,
    demands,
    rateInfoEdgeId,
    pushHistory,
  ]);

  const handleMoveEdgeEndpoint = useCallback(
    (edgeId: string, endpoint: "a" | "b", x: number, y: number) => {
      setEdges((prevEdges) =>
        prevEdges.map((edge) => {
          if (edge.id !== edgeId) return edge;
          const updated = {
            ...edge,
            [endpoint]: { nodeId: null, x, y },
          } as UIEdge;
          return syncEdgeWithNodes(updated, nodesRef.current);
        })
      );
    },
    []
  );

  const handleAttachEdgeEndpoint = useCallback(
    (
      edgeId: string,
      endpoint: "a" | "b",
      { nodeId, x, y }: { nodeId: string | null; x: number; y: number }
    ) => {
      setEdges((prevEdges) =>
        prevEdges.map((edge) => {
          if (edge.id !== edgeId) return edge;
          if (nodeId) {
            const node = nodesRef.current.find((item) => item.id === nodeId);
            const nx = node ? node.x : x;
            const ny = node ? node.y : y;
            const updated = {
              ...edge,
              [endpoint]: { nodeId, x: nx, y: ny },
            } as UIEdge;
            return syncEdgeWithNodes(updated, nodesRef.current);
          }
          const updated = {
            ...edge,
            [endpoint]: { nodeId: null, x, y },
          } as UIEdge;
          return syncEdgeWithNodes(updated, nodesRef.current);
        })
      );
    },
    []
  );

  const nextPresetName = useCallback(() => {
    const existing = new Set(customPresets.map((preset) => preset.name));
    let index = customPresets.length + 1;
    let candidate = `Preset-${index}`;
    while (existing.has(candidate)) {
      index += 1;
      candidate = `Preset-${index}`;
    }
    return candidate;
  }, [customPresets]);

  const handleSavePresetConfirm = useCallback(() => {
    const name = (presetName || nextPresetName()).trim();
    const nodesClone = JSON.parse(JSON.stringify(nodes)) as UINode[];
    const edgesClone = JSON.parse(JSON.stringify(edges)) as UIEdge[];
    const demandsClone = normalizeDemands(
      JSON.parse(JSON.stringify(demands)) as UIDemand[]
    );
    const preset: CustomPreset = {
      id: generatePresetId(),
      name,
      date: Date.now(),
      nodes: nodesClone,
      edges: edgesClone,
      demands: demandsClone,
    };
    setCustomPresets((prev) => {
      const updated = [...prev, preset].sort((a, b) => b.date - a.date);
      persistCustomPresets(updated);
      return updated;
    });
    setPresetDialogOpen(false);
    setPresetName("");
  }, [presetName, nextPresetName, nodes, edges, demands]);

  const handleDeletePreset = useCallback((id: string) => {
    setCustomPresets((prev) => {
      const updated = prev.filter((preset) => preset.id !== id);
      persistCustomPresets(updated);
      return updated;
    });
  }, []);

  const handleLoadPreset = useCallback(
    (preset: CustomPreset) => {
      const nodesClone = JSON.parse(JSON.stringify(preset.nodes)) as UINode[];
      const edgesClone = JSON.parse(JSON.stringify(preset.edges)) as UIEdge[];
      const demandsClone = normalizeDemands(
        JSON.parse(JSON.stringify(preset.demands)) as UIDemand[]
      );
      pushHistory({ nodes: nodesClone, edges: edgesClone, demands: demandsClone });
      setSelectedDemandId(null);
      setMultiSelectedNodeIds([]);
      setMultiSelectedEdgeIds([]);
      setActiveNetworkName(null);
      setCustomPresets((prev) => {
        const updated = prev
          .map((item) => (item.id === preset.id ? { ...item, date: Date.now() } : item))
          .sort((a, b) => b.date - a.date);
        persistCustomPresets(updated);
        return updated;
      });
    },
    [pushHistory]
  );

  function loadPreset(name: "threeDisjoint" | "twinField" | "hybridTfBb84") {
    const preset =
      name === "threeDisjoint"
        ? threeDisjointPreset()
        : name === "twinField"
        ? twinFieldPreset()
        : hybridTfBb84Preset();
    pushHistory({ nodes: preset.nodes, edges: preset.edges, demands: preset.demands });
    setSelectedDemandId(null);
    setPendingDemandNodeId(null);
    setSelectedNodeId(null);
    setSelectedEdgeId(null);
    setMultiSelectedNodeIds([]);
    setMultiSelectedEdgeIds([]);
    setActiveNetworkName(null);
  }

  function randomShortcutEdges() {
    if (nodes.length < 2) return;
    const pairKey = (a: string, b: string) => (a < b ? `${a}|${b}` : `${b}|${a}`);
    const existingPairs = new Set<string>();
    edges.forEach((edge) => {
      if (edgeHasBothNodes(edge)) existingPairs.add(pairKey(edge.a.nodeId!, edge.b.nodeId!));
    });

    const candidates: [UINode, UINode][] = [];
    for (let i = 0; i < nodes.length; i++) {
      for (let j = i + 1; j < nodes.length; j++) {
        if (!existingPairs.has(pairKey(nodes[i].id, nodes[j].id))) {
          candidates.push([nodes[i], nodes[j]]);
        }
      }
    }

    if (candidates.length === 0) return;
    const additions: UIEdge[] = [];
    const copies = [...edges];

    for (let attempt = 0; attempt < 2 && candidates.length > 0; attempt++) {
      const index = Math.floor(Math.random() * candidates.length);
      const [a, b] = candidates.splice(index, 1)[0];
      const id = newEdgeId(copies.concat(additions));
      additions.push(
        createEdge(
          id,
          createEdgeEndpoint({ nodeId: a.id, x: a.x, y: a.y }),
          createEdgeEndpoint({ nodeId: b.id, x: b.x, y: b.y })
        )
      );
    }

    if (additions.length > 0) {
      pushHistory({ nodes, edges: [...edges, ...additions], demands });
    }
  }

  const handleDemandVolumeChange = (id: string, value: number, unit: VolumeUnit) => {
    const current = demands.find((demand) => demand.id === id);
    const clampedValue = Math.max(0, value);
    const nextBits = fromUnitValue(clampedValue, unit);
    if (!current || (current.volume === nextBits && current.volumeUnit === unit)) return;
    const nextDemands = demands.map((d) =>
      d.id === id ? { ...d, volume: nextBits, volumeUnit: unit } : d
    );
    pushHistory({ nodes, edges, demands: nextDemands });
  };

  const handleRemoveDemand = (id: string) => {
    const nextDemands = demands.filter((d) => d.id !== id);
    pushHistory({ nodes, edges, demands: nextDemands });
    if (selectedDemandId === id) setSelectedDemandId(null);
  };

  function runMonteCarlo() {
    const results: SimulationResults = [];
    const stableEdges = edges.filter((edge) => !edge.failed && edgeHasBothNodes(edge));

    for (let k = 0; k <= mcMaxK; k++) {
      let ok = 0;
      for (let trial = 0; trial < mcTrials; trial++) {
        const shuffled = [...stableEdges];
        for (let i = shuffled.length - 1; i > 0; i--) {
          const j = Math.floor(Math.random() * (i + 1));
          [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
        }
        const removedIds = new Set(shuffled.slice(0, Math.min(k, shuffled.length)).map((edge) => edge.id));
        const remaining = stableEdges.map((edge) => ({ ...edge, failed: removedIds.has(edge.id) }));
        const passes = demands.every((demand) => hasPath(nodes, remaining, demand.s, demand.t));
        if (passes) ok += 1;
      }
      results.push({ k, success: (ok / mcTrials) * 100 });
    }

    setMcResults(results);
  }

  const rateInfoEdge = rateInfoEdgeId ? edges.find((edge) => edge.id === rateInfoEdgeId) ?? null : null;

  // compute problems after demandStats is available
  const problems = useMemo(() => {
    const list: { id: string; type: "tf-isolated" | "tf-conflict" | "demand-unsatisfied" | "t-robust"; label: string; detail?: any }[] = [];

    // TF isolated / partner-related warnings from tfPartnerData
    edges.forEach((edge) => {
      if (edge.tfLinks <= 0) return;
      const warn = tfPartnerData.warnings.get(edge.id);
      if (warn) list.push({ id: `tf-${edge.id}`, type: "tf-isolated", label: `TF issue on ${edge.id}`, detail: { edgeId: edge.id, message: warn } });
    });

  // Note: central-node conflict reporting removed. We now surface TF issues as per-edge warnings
  // which already incorporate node-role eligibility (client endpoints are excluded as possible centrals).

    demandStats.forEach((stat) => {
      if (!stat.meetsVolume) list.push({ id: `d-${stat.id}`, type: "demand-unsatisfied", label: `Demand ${stat.id} not satisfied`, detail: stat });
      if (!stat.ok) list.push({ id: `t-${stat.id}`, type: "t-robust", label: `Demand ${stat.id} not t-robust`, detail: stat });
    });
    return list;
  }, [edges, demandStats, tfPartnerData]);

  useEffect(() => setProblemsCount(problems.length), [problems]);

  // Local storage helpers for snapshots
  type Snapshot = { name: string; date: number; nodes: UINode[]; edges: UIEdge[]; demands: UIDemand[]; favorite?: boolean };
  type SavedListItem = { id: string; name: string; date: number; nodesCount: number; edgesCount: number; demandsCount: number; favorite: boolean };
  type CustomPreset = { id: string; name: string; date: number; nodes: UINode[]; edges: UIEdge[]; demands: UIDemand[] };
  const CUSTOM_PRESETS_KEY = "qkd:custom-presets";
  function nextDefaultName() {
    const list = collectSaved();
    let idx = 1;
    while (list.some((x) => x.name === `Network-${idx}`)) idx += 1;
    return `Network-${idx}`;
  }
  function generateSnapshotId() {
    if (typeof window === "undefined") {
      return `${SNAPSHOT_PREFIX}${Date.now()}`;
    }
    let attempt = Date.now();
    let key = `${SNAPSHOT_PREFIX}${attempt}`;
    while (localStorage.getItem(key)) {
      attempt += 1;
      key = `${SNAPSHOT_PREFIX}${attempt}`;
    }
    return key;
  }

  function persistSnapshot(id: string, snapshot: Snapshot) {
    if (typeof window === "undefined") return;
    localStorage.setItem(id, JSON.stringify(snapshot));
  }

  function collectSaved(): SavedListItem[] {
    const items: SavedListItem[] = [];
    if (typeof window === "undefined") return items;
    for (let i = 0; i < localStorage.length; i++) {
      const rawKey = localStorage.key(i);
      if (!rawKey || !rawKey.startsWith(SNAPSHOT_PREFIX)) continue;
      const key = rawKey;
      try {
        const data = JSON.parse(localStorage.getItem(key) || "null") as Snapshot | null;
        if (!data) continue;
        items.push({
          id: key,
          name: data.name,
          date: data.date,
          nodesCount: data.nodes.length,
          edgesCount: data.edges.length,
          demandsCount: data.demands.length,
          favorite: Boolean(data.favorite),
        });
      } catch {}
    }
    items.sort((a, b) => {
      if (a.favorite !== b.favorite) return a.favorite ? -1 : 1;
      return b.date - a.date;
    });
    return items;
  }

  function collectCustomPresets(): CustomPreset[] {
    if (typeof window === "undefined") return [];
    try {
      const raw = localStorage.getItem(CUSTOM_PRESETS_KEY);
      if (!raw) return [];
      const parsed = JSON.parse(raw);
      if (!Array.isArray(parsed)) return [];
      return parsed
        .map((item: any) => {
          if (!item || typeof item !== "object") return null;
          const nodes = Array.isArray(item.nodes) ? (item.nodes as UINode[]) : [];
          const edges = Array.isArray(item.edges) ? (item.edges as UIEdge[]) : [];
          const demands = Array.isArray(item.demands) ? normalizeDemands(item.demands as UIDemand[]) : [];
          return {
            id: typeof item.id === "string" ? item.id : generatePresetId(),
            name: typeof item.name === "string" ? item.name : "Preset",
            date: typeof item.date === "number" ? item.date : Date.now(),
            nodes,
            edges,
            demands,
          } as CustomPreset;
        })
        .filter((entry): entry is CustomPreset => entry !== null)
        .sort((a, b) => b.date - a.date);
    } catch (error) {
      console.error("Failed to read presets", error);
      return [];
    }
  }

  function persistCustomPresets(list: CustomPreset[]) {
    if (typeof window === "undefined") return;
    try {
      localStorage.setItem(CUSTOM_PRESETS_KEY, JSON.stringify(list));
    } catch (error) {
      console.error("Failed to persist presets", error);
    }
  }

  function generatePresetId() {
    return `preset-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
  }
  function saveCurrent(name: string) {
    if (typeof window === "undefined") return;
    const snap: Snapshot = { name, date: Date.now(), nodes, edges, demands, favorite: false };
    const id = generateSnapshotId();
    persistSnapshot(id, snap);
    setSavedList(collectSaved());
    setActiveNetworkName(name);
  }
  function resumeSaved(id: string) {
    const raw = typeof window !== "undefined" ? localStorage.getItem(id) : null;
    if (!raw) return;
    try {
      const data = JSON.parse(raw) as Snapshot;
      pushHistory({ nodes: data.nodes, edges: data.edges, demands: data.demands });
      setActiveNetworkName(data.name);
    } catch {}
  }
  function deleteSaved(id: string) {
    if (typeof window === "undefined") return;
    localStorage.removeItem(id);
    setSavedList(collectSaved());
  }
  function toggleFavorite(id: string, value: boolean) {
    if (typeof window === "undefined") return;
    const raw = localStorage.getItem(id);
    if (!raw) return;
    try {
      const data = JSON.parse(raw) as Snapshot;
      data.favorite = value;
      persistSnapshot(id, data);
      setSavedList(collectSaved());
    } catch {}
  }


  // Quick-fix helpers used by the Problems modal
  function convertEdgeTfToBb84(edgeId: string) {
    applyEdgesUpdate((prev) =>
      prev.map((edge) => (edge.id === edgeId ? adjustEdgeProtocols(edge, { bb84Links: Math.max(1, Math.floor(edge.parallelLinks)), tfLinks: 0 }) : edge))
    );
  }

  function increaseEdgeLinks(edgeId: string, extra: number) {
    applyEdgesUpdate((prev) =>
      prev.map((edge) => {
        if (edge.id !== edgeId) return edge;
        const newParallel = Math.max(1, Math.floor(edge.parallelLinks + extra));
        // If this edge is TF-only (has TF links and no BB84 links), prefer increasing TF links.
        if ((edge.tfLinks ?? 0) > 0 && (edge.bb84Links ?? 0) === 0) {
          const newTf = Math.max(0, Math.floor((edge.tfLinks ?? 0) + extra));
          return adjustEdgeProtocols(edge, { parallelLinks: newParallel, tfLinks: newTf });
        }
        // Otherwise increase BB84 links by default to add capacity for non-TF demands.
        const newBb84 = Math.max(0, Math.floor((edge.bb84Links ?? 0) + extra));
        return adjustEdgeProtocols(edge, { parallelLinks: newParallel, bb84Links: newBb84 });
      })
    );
  }

  function ProblemsModal({ open, onClose }: { open: boolean; onClose: () => void }) {
    if (!open) return null;
    return (
      <div className="fixed inset-0 z-40 flex items-center justify-center bg-black/40 px-4" onClick={onClose}>
        <div className="relative w-full max-w-2xl rounded-3xl bg-white p-6 shadow-2xl" onClick={(e) => e.stopPropagation()}>
          <div className="flex items-center justify-between">
            <h2 className="text-lg font-semibold text-emerald-700">Problems ({problems.length})</h2>
            <button className="rounded-full border px-3 py-1" onClick={onClose}>Close</button>
          </div>
                <div className="mt-4 space-y-3 text-sm">
                  {problems.length === 0 && <div className="text-sm text-slate-600">No problems found.</div>}
                  {problems.map((p) => (
                    <div key={p.id} className="rounded-lg border p-3">
                      <div className="font-semibold">{p.label}</div>
                      <div className="text-xs text-slate-600 mt-1">Type: {p.type}</div>
                      <div className="mt-2 text-xs text-slate-700">
                        {p.type === "tf-isolated" && (
                          <>
                            <div>
                              Explanation: This TF-enabled edge has no neighbouring TF edge meeting the trust requirements. TF
                              requires at least one adjacent TF partner whose far endpoint is Trusted; if the partner uses BB84,
                              the shared node must also be Trusted.
                            </div>
                            <div className="mt-2 flex gap-2">
                              <button
                                className="rounded-full border px-3 py-1 text-xs"
                                onClick={() => {
                                  const edgeId = p.detail.edgeId as string;
                                  setSelectedEdgeId(edgeId);
                                  onClose();
                                }}
                              >
                                Inspect edge
                              </button>
                              <button
                                className="rounded-full border px-3 py-1 text-xs"
                                onClick={() => {
                                  const edgeId = p.detail.edgeId as string;
                                  convertEdgeTfToBb84(edgeId);
                                  onClose();
                                }}
                              >
                                Convert TF → BB84 (quick fix)
                              </button>
                            </div>
                          </>
                        )}

                        {p.type === "demand-unsatisfied" && (
                          <>
                            <div>
                              Explanation: The demand's planned path lacks enough parallel links to deliver the requested
                              volume. Consider increasing parallel links on the bottleneck edge or adjusting protocols.
                            </div>
                            <div className="mt-2 flex gap-2">
                              <button
                                className="rounded-full border px-3 py-1 text-xs"
                                onClick={() => {
                                  const stat: any = p.detail;
                                  setSelectedDemandId(stat.id);
                                  onClose();
                                }}
                              >
                                Inspect demand
                              </button>
                              {p.detail?.suggestion && (
                                <button
                                  className="rounded-full border px-3 py-1 text-xs"
                                  onClick={() => {
                                    const suggestion = p.detail.suggestion as any;
                                    const needed = suggestion.neededLinks ?? suggestion.neededLinks ?? 1;
                                    increaseEdgeLinks(suggestion.edgeId, needed);
                                    onClose();
                                  }}
                                >
                                  Increase links on bottleneck (quick fix)
                                </button>
                              )}
                              <button
                                className="rounded-full border px-3 py-1 text-xs"
                                onClick={() => {
                                  const stat: any = p.detail;
                                  prioritizeDemand(stat.id);
                                  onClose();
                                }}
                              >
                                Try alternate path (quick fix)
                              </button>
                            </div>
                          </>
                        )}

                        {p.type === "t-robust" && (
                          <>
                            <div>
                              Explanation: This demand does not have at least t+1 edge-disjoint paths. To satisfy t-robustness add
                              alternative edges or increase link multiplicity on critical edges.
                            </div>
                            <div className="mt-2 flex gap-2">
                              <button
                                className="rounded-full border px-3 py-1 text-xs"
                                onClick={() => {
                                  const stat: any = p.detail;
                                  setSelectedDemandId(stat.id);
                                  onClose();
                                }}
                              >
                                Inspect demand
                              </button>
                            </div>
                          </>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
        </div>
      </div>
    );
  }

  const bb84Summary = useMemo(() => {
    const totals = edges.reduce(
      (acc, edge) => {
        const nodeA = edge.a.nodeId ? nodeMap.get(edge.a.nodeId) : undefined;
        const nodeB = edge.b.nodeId ? nodeMap.get(edge.b.nodeId) : undefined;
        const perLink = computeBb84RatePerLink(edge, nodeA, nodeB);
        return acc + perLink * edge.bb84Links;
      },
      0
    );
    return totals;
  }, [edges, nodeMap]);

  const tfSummary = useMemo(() => {
    const totals = edges.reduce(
      (acc, edge) => {
        const nodeA = edge.a.nodeId ? nodeMap.get(edge.a.nodeId) : undefined;
        const nodeB = edge.b.nodeId ? nodeMap.get(edge.b.nodeId) : undefined;
        const perLink = computeTfRatePerLink(edge, nodeA, nodeB, !tfWarnings.get(edge.id));
        return acc + perLink * edge.tfLinks;
      },
      0
    );
    return totals;
  }, [edges, nodeMap, tfWarnings]);

  const reportEdgeRates = useMemo(() => {
    const map = new Map<string, { perLinkRate: number; bb84PerLink: number; tfPerLink: number }>();
    edgeRateMap.forEach((value, key) => {
      map.set(key, {
        perLinkRate: value.perLinkRate,
        bb84PerLink: value.bb84PerLink,
        tfPerLink: value.tfPerLink,
      });
    });
    return map;
  }, [edgeRateMap]);

  const reportData = useMemo(
    () =>
      buildReportData({
        nodes,
        edges,
        demands,
        demandStats,
        labelFor,
        t,
        tSatisfied: overallOK,
        bb84Total: bb84Summary,
        tfTotal: tfSummary,
        edgeRateMap: reportEdgeRates,
        routingAware,
        mcResults,
        mcTrials,
        mcMaxK,
        defaultDemandVolume: defaultVolume,
        defaultDemandVolumeUnit: defaultVolumeUnit,
      }),
    [
      nodes,
      edges,
      demands,
      demandStats,
      labelFor,
      t,
      overallOK,
      bb84Summary,
      tfSummary,
      reportEdgeRates,
      routingAware,
      mcResults,
      mcTrials,
      mcMaxK,
      defaultVolume,
      defaultVolumeUnit,
    ]
  );

  const reportModalData = useMemo(() => {
    const figure = reportFigure
      ? {
          dataUrl: reportFigure.pngUrl ?? reportFigure.svgUrl,
          width: reportFigure.width,
          height: reportFigure.height,
        }
      : null;
    return { ...reportData, networkFigure: figure };
  }, [reportData, reportFigure]);

  const reportPreviewFigure = useMemo<ReportPreviewFigure | null>(() => {
    if (!reportFigure) return null;
    return {
      src: reportFigure.pngUrl ?? reportFigure.svgUrl,
      width: reportFigure.width,
      height: reportFigure.height,
    };
  }, [reportFigure]);

  const reportDefaultName = useMemo(() => {
    const activeMatch = activeNetworkName?.match(/^Network-(\d+)$/i);
    if (activeMatch) {
      return `Report Network-${activeMatch[1]}`;
    }
    const taken = new Set<number>();
    savedList.forEach((item) => {
      const match = item.name.match(/^Network-(\d+)$/i);
      if (match) taken.add(Number(match[1]));
    });
    let candidate = 1;
    while (taken.has(candidate)) candidate += 1;
    return `Report Network-${candidate}`;
  }, [activeNetworkName, savedList]);

  const handleOpenReport = useCallback(async () => {
    let figure: ExportedFigure | null = null;
    if (typeof window !== "undefined" && svgExportRef.current) {
      figure = await exportSvgToPng(svgExportRef.current, nodes, edges, { scale: 3 });
    }
    setReportFigure(figure);
    setReportOpen(true);
  }, [exportSvgToPng, nodes, edges]);

  const handleCloseReport = useCallback(() => {
    setReportOpen(false);
    setReportFigure(null);
  }, []);

  const handleSaveFigure = useCallback(async () => {
    if (typeof window === "undefined") return;
    if (!svgExportRef.current) return;
    const figure = await exportSvgToPng(svgExportRef.current, nodes, edges, { scale: 3 });
    if (!figure) return;
    const timestamp = new Date().toISOString().replace(/[:]/g, "-");
    const baseRaw = activeNetworkName ?? "Network";
    const sanitizedBase = baseRaw
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/-+/g, "-")
      .replace(/^-|-$/g, "");
    const baseName = sanitizedBase.length > 0 ? sanitizedBase : "network";
    const pngFilename = `${baseName}-figure-${timestamp}.png`;
    if (figure.pngUrl) {
      const link = document.createElement("a");
      link.href = figure.pngUrl;
      link.download = pngFilename;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      return;
    }
    const svgFilename = pngFilename.replace(/\.png$/i, ".svg");
    const fallbackLink = document.createElement("a");
    fallbackLink.href = figure.svgUrl;
    fallbackLink.download = svgFilename;
    document.body.appendChild(fallbackLink);
    fallbackLink.click();
    document.body.removeChild(fallbackLink);
  }, [exportSvgToPng, nodes, edges, activeNetworkName]);

  const downloadNetworkData = useCallback(() => {
    if (typeof window === "undefined") return;
    const nodesExport = [...nodes]
      .map((node) => ({
        ...node,
        classification: nodeClassification.get(node.id)?.primary ?? null,
      }))
      .sort((a, b) => a.id.localeCompare(b.id, undefined, { numeric: true, sensitivity: "base" }));
    const edgesExport = [...edges]
      .map((edge) => ({ ...edge, a: { ...edge.a }, b: { ...edge.b } }))
      .sort((a, b) => a.id.localeCompare(b.id, undefined, { numeric: true, sensitivity: "base" }));
    const demandsExport = [...demands]
      .map((demand) => ({ ...demand }))
      .sort((a, b) => a.id.localeCompare(b.id, undefined, { numeric: true, sensitivity: "base" }));

    const timestamp = new Date().toISOString();
    const payload = {
      meta: {
        name: "Network export",
        exportedAt: timestamp,
        defaultVolume,
        defaultVolumeUnit,
        t,
        routingAware,
        monteCarlo: { trials: mcTrials, maxK: mcMaxK },
      },
      nodes: nodesExport,
      edges: edgesExport,
      demands: demandsExport,
    };

    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `qkd-network-${timestamp.replace(/[:]/g, "-")}.json`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  }, [nodes, edges, demands, defaultVolume, defaultVolumeUnit, t, routingAware, mcTrials, mcMaxK]);

  const handleImportSelected = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;
    try {
      const textContent = await file.text();
      const parsed = JSON.parse(textContent);
      if (!parsed || typeof parsed !== "object") throw new Error("Invalid JSON");
      const nodesData = Array.isArray((parsed as any).nodes) ? (parsed as any).nodes : null;
      const edgesData = Array.isArray((parsed as any).edges) ? (parsed as any).edges : null;
      const demandsData = Array.isArray((parsed as any).demands) ? (parsed as any).demands : null;
      if (!nodesData || !edgesData || !demandsData) throw new Error("Missing nodes/edges/demands arrays");
      const meta = ((parsed as any).meta ?? {}) as { name?: string; favorite?: boolean };
      const normalizedDemands = normalizeDemands(demandsData as UIDemand[]);
      const snapshot: Snapshot = {
        name:
          typeof meta.name === "string" && meta.name.trim().length > 0
            ? meta.name.trim()
            : file.name.replace(/\.json$/i, ""),
        date: Date.now(),
        nodes: nodesData,
        edges: edgesData,
        demands: normalizedDemands,
        favorite: Boolean(meta.favorite),
      };
      if (typeof window !== "undefined") {
        const id = generateSnapshotId();
        persistSnapshot(id, snapshot);
        setSavedList(collectSaved());
      }
    } catch (error) {
      console.error("Failed to import network", error);
    } finally {
      event.target.value = "";
    }
  };

  useEffect(() => {
    const handleKey = (event: KeyboardEvent) => {
      if (event.defaultPrevented) return;
      const target = event.target as HTMLElement | null;
      if (target) {
        const tag = target.tagName.toLowerCase();
        if (
          tag === "input" ||
          tag === "textarea" ||
          tag === "select" ||
          target.getAttribute("contenteditable") === "true"
        ) {
          return;
        }
      }
      if (event.key === "Delete" || event.key === "Backspace") {
        if (multiSelectedNodeIds.length === 0 && multiSelectedEdgeIds.length === 0) return;
        event.preventDefault();
        handleRemoveSelection();
      }
    };
    window.addEventListener("keydown", handleKey);
    return () => window.removeEventListener("keydown", handleKey);
  }, [multiSelectedNodeIds, multiSelectedEdgeIds, handleRemoveSelection]);




  const modeButtons: Array<{ label: string; value: GraphMode; tip: string }> = [
    {
      label: "Select",
      value: "select",
      tip: "Click a node or edge to focus it in the side panel.",
    },
    {
      label: "Move",
      value: "move",
      tip: "Drag nodes or edges directly on the canvas.",
    },
    {
      label: "Node",
      value: "addNode",
      tip: "Click anywhere on the canvas to spawn a new node.",
    },
    {
      label: "Edge",
      value: "addEdge",
      tip: "Click and drag to connect two endpoints and create a link.",
    },
    {
      label: "Demand",
      value: "addDemand",
      tip: "Select two nodes in sequence to define a traffic demand.",
    },
    {
      label: "Charlie",
      value: "addCharlie",
      tip: "Insert an untrusted intermediate node (Charlie) along an edge; BB84 links on that edge will be converted to TF.",
    },
    {
      label: "Delete",
      value: "delete",
      tip: "Remove nodes, edges, or demands with a click.",
    },
  ];

  return (
    <>
      {reportOpen && (
        <ReportModal
          data={reportModalData}
          previewFigure={reportPreviewFigure}
          defaultReportName={reportDefaultName}
          onClose={handleCloseReport}
        />
      )}
      {nextUpdatesOpen && (
        <div
          className="fixed inset-0 z-40 flex items-center justify-center bg-black/40 px-4"
          onClick={() => setNextUpdatesOpen(false)}
        >
          <div
            className="relative w-full max-w-md rounded-3xl bg-white p-6 shadow-2xl"
            onClick={(event) => event.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <h2 className="text-lg font-semibold text-emerald-700">Next updates</h2>
              <button
                type="button"
                className="rounded-full border border-emerald-200 px-3 py-1 text-sm text-emerald-700 transition hover:bg-emerald-50"
                onClick={() => setNextUpdatesOpen(false)}
              >
                Close
              </button>
            </div>
            <p className="mt-3 text-sm text-slate-600">
              These roadmap items are currently in progress:
            </p>
            <ul className="mt-3 space-y-2 text-sm text-slate-700 list-disc list-inside">
              <li>Total network cost calculation.</li>
              <li>QKD source and detector presets for each supported protocol.</li>
              <li>Additional protocols, including classical options such as DSKE.</li>
              <li>Streamlined network export compatible with NetworkX workflows.</li>
            </ul>
          </div>
        </div>
      )}
      <input
        ref={importInputRef}
        type="file"
        accept="application/json"
        className="hidden"
        onChange={handleImportSelected}
      />
      <div
        className="fixed left-4 top-4 z-50"
        onMouseEnter={() => {
          if (nextUpdatesTimeout.current) window.clearTimeout(nextUpdatesTimeout.current);
          setNextUpdatesHovered(true);
        }}
        onMouseLeave={() => {
          nextUpdatesTimeout.current = window.setTimeout(() => setNextUpdatesHovered(false), 120);
        }}
      >
        <div className="relative inline-flex">
          <button
            type="button"
            onClick={() => setNextUpdatesOpen(true)}
            className="inline-flex items-center gap-2 rounded-full border border-emerald-200 bg-white px-3 py-1.5 text-sm font-semibold text-emerald-700 shadow-sm transition hover:bg-emerald-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-300"
          >
            Next updates!
          </button>
          <div
            className={`pointer-events-none absolute left-0 top-[calc(100%+0.5rem)] w-72 rounded-2xl border border-emerald-200 bg-white p-4 text-sm text-slate-700 shadow-lg transition-all duration-200 ${
              nextUpdatesHovered ? "translate-y-0 opacity-100" : "-translate-y-2 opacity-0"
            }`}
          >
            <div className="flex items-center justify-between text-emerald-700">
              <span className="font-semibold uppercase tracking-wide text-xs">Up next</span>
              <span className="text-[10px] text-emerald-500">hover to pin</span>
            </div>
            <ul className="mt-2 space-y-1.5">
              <li className="flex items-start gap-2">
                <span className="mt-1 h-1.5 w-1.5 flex-none rounded-full bg-emerald-500" />
                <span>Total network cost calculation.</span>
              </li>
              <li className="flex items-start gap-2">
                <span className="mt-1 h-1.5 w-1.5 flex-none rounded-full bg-emerald-500" />
                <span>QKD source/detector presets for each protocol.</span>
              </li>
              <li className="flex items-start gap-2">
                <span className="mt-1 h-1.5 w-1.5 flex-none rounded-full bg-emerald-500" />
                <span>Additional protocols, including DSKE.</span>
              </li>
              <li className="flex items-start gap-2">
                <span className="mt-1 h-1.5 w-1.5 flex-none rounded-full bg-emerald-500" />
                <span>Network export tailored for NetworkX.</span>
              </li>
            </ul>
          </div>
        </div>
      </div>
      <div className="relative min-h-screen overflow-hidden bg-neutral-50 text-slate-800">
        <div className="pointer-events-none absolute inset-0" />

        <div className="relative z-10 w-full px-4 pt-2 pb-8 lg:px-8">
          <div className="flex justify-end">
            <HoverHelp tip="Open settings" placement="bottom" align="end">
              <button
                type="button"
                className="inline-flex h-9 w-9 items-center justify-center rounded-md text-slate-500 transition hover:text-emerald-600 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-300"
                onClick={() => setSettingsOpen(true)}
                aria-label="Open settings"
              >
                <SettingsIcon className="h-5 w-5" />
              </button>
            </HoverHelp>
          </div>
          <div className="mt-4 grid grid-cols-12 gap-6">
            <div className="col-span-12 lg:col-span-4 space-y-4">
              <Card className={cn(panelCardClass)}>
                <CardHeader className="space-y-1">
              <CardTitle className="text-xl font-semibold tracking-wide text-emerald-700">
                QKD Simulator GUI - QBT
              </CardTitle>
                </CardHeader>
                <CardContent className="space-y-3">
                  <div className="grid grid-cols-2 gap-2 sm:gap-3 sm:grid-cols-3">
                    {modeButtons.map((item) => (
                      <ActionWrap key={item.value} tip={item.tip}>
                        <Button
                          variant="secondary"
                          onClick={() => setMode(item.value)}
                          className={cn(
                            mainActionButtonClass,
                            mode === item.value ? activeModeButtonStyle : inactiveModeButtonStyle
                          )}
                        >
                          {item.label}
                        </Button>
                      </ActionWrap>
                    ))}
                  </div>


                  <ActionWrap tip="Remove every node, edge and demand from the workspace." badgePlacement="top-right">
                    <Button
                      variant="secondary"
                      className={cn(mainActionButtonClass, dangerButtonStyle)}
                      onClick={() => {
                        if (nodes.length || edges.length || demands.length) {
                          pushHistory({ nodes: [], edges: [], demands: [] });
                        }
                        setSelectedDemandId(null);
                        setPendingDemandNodeId(null);
                        setMcResults([]);
                        setRateInfoEdgeId(null);
                        setActiveNetworkName(null);
                      }}
                    >
                      Delete all
                    </Button>
                  </ActionWrap>

                  <ActionWrap tip="Preview and export a detailed report of the current topology." badgePlacement="top-right">
                    <Button
                      variant="secondary"
                      className={cn(mainActionButtonClass, presetButtonStyle)}
                      onClick={() => {
                        void handleOpenReport();
                      }}
                    >
                      Generate report
                    </Button>
                  </ActionWrap>

                  <div className="space-y-2">
                    <div className="flex items-center gap-2">
                      <Label className="text-sm font-medium text-slate-700">Default demand volume</Label>
                      <HelpBadge tip="Magnitude assigned to new demands." />
                    </div>
                    <div className="flex items-center gap-2 flex-wrap sm:flex-nowrap">
                      <Input
                        type="number"
                        min={0}
                        step="0.1"
                        value={defaultVolumeValue}
                        onChange={(e) => {
                          const next = parseOrDefault(e.target.value || "0", 0);
                          setDefaultVolume(fromUnitValue(Math.max(0, next), defaultVolumeUnit));
                        }}
                        className="w-24 bg-white border border-slate-200 text-slate-700 text-right"
                      />
                      <select
                        value={defaultVolumeUnit}
                        onChange={(event) => {
                          const nextUnit = event.target.value as VolumeUnit;
                          setDefaultVolumeUnit(nextUnit);
                        }}
                        className="rounded-lg border border-slate-200 bg-white px-2 py-1 text-sm text-slate-700 shadow-sm outline-none transition focus-visible:ring-2 focus-visible:ring-emerald-300"
                      >
                        {VOLUME_UNITS.map((unit) => (
                          <option key={unit} value={unit}>
                            {unit}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>

                  <div className="space-y-2">
                    <div className="flex items-center">
                      <Label className="text-sm font-medium text-slate-700">t (failures to tolerate)</Label>
                      <HelpBadge tip="Set the tolerated number of edge failures t. Each demand needs ≥ t+1 edge-disjoint paths." />
                    </div>
                    <Input
                      type="number"
                      min={0}
                      max={10}
                      step={1}
                      value={t}
                      onChange={(e) => {
                        const next = Math.round(parseOrDefault(e.target.value || "0", 0));
                        setT(Math.max(0, Math.min(10, next)));
                      }}
                      className="w-24 bg-white border border-slate-200 text-slate-700"
                    />
                    <div className="text-sm text-slate-600">
                      Requires ≥ {t + 1} edge-disjoint path(s) for each demand.
                    </div>
                  </div>

                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      <Switch checked={showLengths} onCheckedChange={setShowLengths} />
                      <Label className="text-slate-700">Show edge length</Label>
                      <HelpBadge tip="Display the Euclidean length of each edge next to the link." />
                    </div>
                    <div className="flex items-center gap-2 ml-4">
                      <Switch checked={routingAware} onCheckedChange={setRoutingAware} />
                      <Label className="text-slate-700">Capacity awareness</Label>
                      <HelpBadge tip="When enabled, demands reserve link capacity simultaneously. When disabled, demands are treated one at a time so links never saturate." />
                    </div>
                  </div>

                  <div
                    className={`rounded-2xl border p-3 text-sm ${
                      overallGood
                        ? "border-emerald-200 bg-emerald-100/60 text-emerald-700"
                        : "border-rose-200 bg-rose-100/60 text-rose-700"
                    }`}
                  >
                    <div>
                      Resilience: <b>{overallOK ? `t-robust for t = ${t}` : "NOT t-robust"}</b>
                    </div>
                    <div>
                      Rates: <b>{allDemandsSatisfied ? "All demands satisfied" : "Some demands unsatisfied"}</b>
                    </div>
                  </div>

                  <div className="rounded-2xl border border-emerald-200 bg-white/80 p-3 text-xs text-emerald-700 space-y-1">
                    <div className="flex items-center justify-between text-emerald-600">
                      <span className="font-semibold uppercase tracking-wide">Aggregate key-rate estimates</span>
                    </div>
                    <div>BB84 total: {formatRate(bb84Summary)}</div>
                    <div>TF total: {formatRate(tfSummary)}</div>
                  </div>
                </CardContent>
              </Card>

              <Card className={cn(panelCardClass)}>
                <CardHeader className="space-y-1">
                  <div className="flex items-center gap-2">
                    <CardTitle className="text-lg font-semibold tracking-wide text-slate-800">
                      Quick presets
                    </CardTitle>
                    <HelpBadge tip="Load ready-made topologies to experiment quickly." />
                  </div>
                </CardHeader>
                <CardContent>
                  <div className="grid grid-cols-3 gap-2 sm:grid-cols-3 sm:gap-3 items-stretch content-end">
                    <Button
                      variant="secondary"
                      onClick={() => loadPreset("threeDisjoint")}
                      className={cn("self-end justify-self-stretch", mainActionButtonClass, presetButtonStyle)}
                    >
                      Three disjoint
                    </Button>
                    <Button
                      variant="secondary"
                      onClick={() => loadPreset("twinField")}
                      className={cn("self-end justify-self-stretch", mainActionButtonClass, presetButtonStyle)}
                    >
                      Twin-field relay
                    </Button>
                    <Button
                      variant="secondary"
                      onClick={() => loadPreset("hybridTfBb84")}
                      className={cn("self-end justify-self-stretch", mainActionButtonClass, presetButtonStyle)}
                    >
                      Hybrid TF + BB84
                    </Button>

                    <div className="col-span-3 mt-3 border-t border-dashed border-slate-200 pt-3">
                      <div className="flex items-center justify-between">
                        <span className="text-sm font-medium text-slate-700">Your presets</span>
                        <span className="text-xs text-slate-500">Saved from the canvas button</span>
                      </div>
                      {customPresets.length === 0 ? (
                        <p className="mt-2 text-xs text-slate-500">
                          No presets yet. Use “Save preset” in the topology editor to capture your layout.
                        </p>
                      ) : (
                        <div className="mt-2 space-y-2">
                          {customPresets.map((preset) => (
                            <div
                              key={preset.id}
                              className="flex items-center justify-between rounded-lg border border-slate-200 bg-white px-2 py-1.5 shadow-sm"
                            >
                              <button
                                type="button"
                                className="flex-1 text-left text-sm font-medium text-emerald-700 hover:underline"
                                onClick={() => handleLoadPreset(preset)}
                              >
                                {preset.name}
                                <span className="ml-2 text-[10px] text-slate-500">
                                  {new Date(preset.date).toLocaleDateString()}
                                </span>
                              </button>
                              <button
                                type="button"
                                className="ml-2 rounded-full border border-slate-200 p-1 text-slate-500 transition hover:border-rose-300 hover:text-rose-600"
                                onClick={() => handleDeletePreset(preset.id)}
                                aria-label={`Delete preset ${preset.name}`}
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </button>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  </div>
                </CardContent>
              </Card>

              <Card className={cn(panelCardClass)}>
                <CardHeader className="space-y-1">
                  <div className="flex items-center gap-2">
                    <CardTitle className="text-lg font-semibold tracking-wide text-slate-800">
                      Monte Carlo: random edge failures
                    </CardTitle>
                    <HelpBadge tip="For each K from 0..maxK, we perform many trials. In each trial, we randomly remove K distinct healthy edges and check if every demand still has at least one path (connectivity). The success percentage per K is the fraction of trials where all demands remained connected." />
                  </div>
                </CardHeader>
                <CardContent>
                  <MonteCarloPanel
                    trials={mcTrials}
                    maxK={mcMaxK}
                    results={mcResults}
                    onTrialsChange={setMcTrials}
                    onMaxKChange={setMcMaxK}
                    onRun={runMonteCarlo}
                  />
                </CardContent>
              </Card>

              {/* Saved networks */}
              <Card className={cn(panelCardClass)}>
                <CardHeader className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <CardTitle className="text-lg leading-none font-semibold tracking-wide text-slate-800">
                      Saved networks
                    </CardTitle>
                  </div>
                </CardHeader>
                <CardContent>
                  <SavedNetworksPanel
                    items={savedList}
                    onResume={resumeSaved}
                    onDelete={deleteSaved}
                    onToggleFavorite={toggleFavorite}
                  />
                </CardContent>
              </Card>
            </div>

            <div className="col-span-12 lg:col-span-8 space-y-4">
              <Card className={cn(panelCardClass)}>
                <CardHeader className="flex items-start justify-between gap-3">
                  <div className="flex items-center gap-2">
                    <CardTitle className="text-lg font-semibold tracking-wide text-slate-800">
                      Topology editor
                    </CardTitle>
                    <HelpBadge tip="Interactive canvas: move nodes, drag edges, add/remove items according to the selected mode." />
                    <button
                      type="button"
                      onClick={() => setProblemsOpen(true)}
                      className="ml-2 rounded-full bg-rose-50 border border-rose-100 px-3 py-1 text-sm text-rose-700"
                      title="Show problems"
                    >
                      Problems: {problemsCount}
                    </button>
                  </div>
                </CardHeader>
                <CardContent className="relative p-4">
                  <div className="pointer-events-none absolute left-5 top-5 flex gap-2">
                    <HoverHelp
                      tip="Undo last change (Ctrl+Z)"
                      placement="bottom"
                      align="start"
                      className="pointer-events-auto"
                    >
                      <button
                        type="button"
                        className={`${iconButtonClass} pointer-events-auto`}
                        onClick={handleUndo}
                        aria-label="Undo last change"
                        disabled={history.length === 0}
                      >
                        <Undo2 className="h-4 w-4" />
                      </button>
                    </HoverHelp>
                    <HoverHelp
                      tip="Redo last change (Ctrl+Shift+Z)"
                      placement="bottom"
                      className="pointer-events-auto"
                    >
                      <button
                        type="button"
                        className={`${iconButtonClass} pointer-events-auto`}
                        onClick={handleRedo}
                        aria-label="Redo last change"
                        disabled={future.length === 0}
                      >
                        <Redo2 className="h-4 w-4" />
                      </button>
                    </HoverHelp>
                  </div>
                  <div className="pointer-events-none absolute right-5 top-5 flex gap-2">
                    <HoverHelp
                      tip="Download nodes/edges/demands JSON"
                      placement="bottom"
                      align="end"
                      className="pointer-events-auto"
                    >
                      <button
                        type="button"
                        className={`${minimalIconButtonClass} pointer-events-auto`}
                        onClick={downloadNetworkData}
                        aria-label="Download network data"
                      >
                        <Download className="h-4 w-4" />
                      </button>
                    </HoverHelp>
                    <HoverHelp
                      tip="Import network JSON"
                      placement="bottom"
                      className="pointer-events-auto"
                    >
                      <button
                        type="button"
                        className={`${minimalIconButtonClass} pointer-events-auto`}
                        onClick={() => importInputRef.current?.click()}
                        aria-label="Import network"
                      >
                        <Upload className="h-4 w-4" />
                      </button>
                    </HoverHelp>
                    <HoverHelp
                      tip="Save the current topology as a reusable preset"
                      placement="bottom"
                      align="end"
                      className="pointer-events-auto"
                    >
                      <button
                        type="button"
                        className={`${miniActionButtonClass} pointer-events-auto`}
                        onClick={() => {
                          setPresetName(nextPresetName());
                          setPresetDialogOpen(true);
                        }}
                      >
                        Save preset
                      </button>
                    </HoverHelp>
                  </div>
                  <GraphCanvas
                    nodes={nodes}
                    edges={edges}
                    demands={demands}
                    mode={mode}
                    showLengths={showLengths}
                    highlightEdges={highlightEdges}
                    edgeColorMap={edgeColorMap}
                    tfWarnings={tfWarnings}
                    nodeDisplayMap={nodeCanvasLabelMap}
                    selectedEdgeId={selectedEdgeId}
                    selectedNodeId={selectedNodeId}
                    selectedEdgeIds={multiEdgeSelectionSet}
                    selectedNodeIds={multiNodeSelectionSet}
                    focusEdges={flashPathEdges ?? null}
                    onMoveNode={handleMoveNode}
                    onMoveNodes={handleMoveNodes}
                    onSelectionChange={handleCanvasSelection}
                    onMoveEdgeEndpoint={handleMoveEdgeEndpoint}
                    onAttachEdgeEndpoint={handleAttachEdgeEndpoint}
                    animatedPath={animatedPathSegments}
                    onAddNode={(x, y) => handleAddNode(x, y, defaultTrust)}
                    onDeleteNode={handleDeleteNode}
                    onAddEdge={handleAddEdge}
                    onToggleEdge={handleToggleEdge}
                    onRemoveEdge={handleRemoveEdge}
                    onCreateNodeFromEdge={handleCreateNodeFromEdge}
                    onDemandNodeClick={handleDemandNodeSelection}
                    onSelectEdge={handleSelectEdge}
                    onSelectNode={handleSelectNode}
                    onSplitEdge={handleSplitEdge}
                    onCanvasReady={(svg) => {
                      svgExportRef.current = svg;
                    }}
                  />
                  <div className="pointer-events-none absolute right-5 bottom-5 flex gap-2">
                    <button
                      type="button"
                      className="pointer-events-auto rounded-full bg-white border border-emerald-200 px-4 py-2 text-sm text-emerald-700 shadow-md hover:bg-emerald-50"
                      title="Save current network snapshot"
                      onClick={() => {
                        setSaveName(nextDefaultName());
                        setSaveDialogOpen(true);
                      }}
                    >
                      Save
                    </button>
                    <button
                      type="button"
                      className="pointer-events-auto rounded-full bg-white border border-emerald-200 px-4 py-2 text-sm text-emerald-700 shadow-md hover:bg-emerald-50"
                      title="Export the current network canvas as a high-resolution PNG"
                      onClick={handleSaveFigure}
                    >
                      Save figure
                    </button>
                    <button
                      type="button"
                      className="pointer-events-auto rounded-full bg-white border border-emerald-200 px-4 py-2 text-sm text-emerald-700 shadow-md hover:bg-emerald-50"
                      title="Save as custom preset"
                      onClick={() => {
                        setPresetName(nextPresetName());
                        setPresetDialogOpen(true);
                      }}
                    >
                      Save preset
                    </button>
                  </div>
                  {mode === "addDemand" && pendingDemandNodeId && (
                    <div className="mt-3 rounded-lg border border-emerald-200 bg-emerald-100 px-3 py-2 text-xs text-emerald-700">
                      Selected source: <b>{pendingDemandNodeId}</b>. Click a different node to complete the demand.
                    </div>
                  )}
                </CardContent>
              </Card>

              <div className="grid grid-cols-1 gap-4 xl:grid-cols-3">
                <Card className={cn(panelCardClass)}>
                  <CardHeader className="flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      <CardTitle className="text-lg leading-none font-semibold tracking-wide text-slate-800">
                        Nodes
                      </CardTitle>
                      <HelpBadge tip="List of nodes with position and trust level. Configure advanced device parameters." />
                    </div>
                    <button
                      type="button"
                      className="text-sm leading-none text-emerald-600 underline-offset-4 hover:underline"
                      onClick={() => setNodesOpen((prev) => !prev)}
                    >
                      {nodesOpen ? "Collapse" : "Expand"}
                    </button>
                  </CardHeader>
                  {nodesOpen && (
                    <CardContent>
                      <NodesPanel
                        nodes={nodes}
                        edges={edges}
                        demands={demands}
                        onTrustChange={handleTrustChange}
                        onNodeParamChange={handleNodeParamChange}
                        onNodeLabelChange={handleNodeLabelChange}
                        onRenameNodeId={handleRenameNodeId}
                        selectedNodeId={selectedNodeId}
                        onSelectNode={handleSelectNode}
                        displayNames={nodeCanvasLabelMap}
                      />
                    </CardContent>
                  )}
                </Card>

                <Card className={cn(panelCardClass)}>
                  <CardHeader className="flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      <CardTitle className="text-lg leading-none font-semibold tracking-wide text-slate-800">
                        Edges
                      </CardTitle>
                      <HelpBadge tip="Inspect each edge: length, directionality, protocol counts, and channel parameters." />
                    </div>
                    <button
                      type="button"
                      className="text-sm leading-none text-emerald-600 underline-offset-4 hover:underline"
                      onClick={() => setEdgesOpen((prev) => !prev)}
                    >
                      {edgesOpen ? "Collapse" : "Expand"}
                    </button>
                  </CardHeader>
                  {edgesOpen && (
                    <CardContent>
                      <EdgesPanel
                        edges={edges}
                        nodes={nodes}
                        tfWarnings={tfWarnings}
                        nodeDisplayNames={nodeCanvasLabelMap}
                        onParallelLinksChange={handleParallelLinksChange}
                        onProtocolAllocationChange={handleProtocolAllocationChange}
                        onLossChange={handleLossChange}
                        onToggleFailed={handleToggleEdge}
                        onRemoveEdge={handleRemoveEdge}
                        onCreateNode={handleCreateNodeFromEdge}
                        onOpenRateInfo={setRateInfoEdgeId}
                        selectedEdgeId={selectedEdgeId}
                        onSelectEdge={handleSelectEdge}
                      />
                    </CardContent>
                  )}
                </Card>

                <Card className={cn(panelCardClass)}>
                  <CardHeader className="flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      <CardTitle className="text-lg leading-none font-semibold tracking-wide text-slate-800">
                        Demands
                      </CardTitle>
                      <HelpBadge tip="List of source–target pairs. Select a demand to inspect disjoint paths." />
                    </div>
                    <button
                      type="button"
                      className="text-sm leading-none text-emerald-600 underline-offset-4 hover:underline"
                      onClick={() => setDemandsOpen((prev) => !prev)}
                    >
                      {demandsOpen ? "Collapse" : "Expand"}
                    </button>
                  </CardHeader>
                  {demandsOpen && (
                    <CardContent>
                      <DemandsPanel
                        demands={demands}
                        stats={demandStats}
                        selectedDemandId={selectedDemandId}
                        nodeLabels={nodeLabelMap}
                        onSelectDemand={setSelectedDemandId}
                        onRemoveDemand={handleRemoveDemand}
                        onVolumeChange={handleDemandVolumeChange}
                        onTryAlternatePath={prioritizeDemand}
                        onIncreaseLinks={increaseEdgeLinks}
                        routingAware={routingAware}
                        onFocusRoute={(demandId) => {
                          const stat = demandStats.find((s) => s.id === demandId);
                          if (!stat || !stat.route || stat.route.length === 0) return;
                          const edgeIds = stat.route.map((seg) => seg.edgeId);
                          setFlashPathEdges(edgeIds);
                          // clear after 1.5s
                          window.setTimeout(() => setFlashPathEdges(null), 1500);
                        }}
                      />
                    </CardContent>
                  )}
                </Card>
              </div>
            </div>
          </div>
        </div>
      </div>

      {rateInfoEdge && (
        <KeyRateModal
          edge={rateInfoEdge}
          nodes={nodes}
          hasTfWarning={Boolean(tfWarnings.get(rateInfoEdge.id))}
          onClose={() => setRateInfoEdgeId(null)}
        />
      )}
      {saveDialogOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 px-4" onClick={() => setSaveDialogOpen(false)}>
          <div className="relative w-full max-w-sm rounded-2xl bg-white p-4 shadow-xl" onClick={(e) => e.stopPropagation()}>
            <div className="text-sm font-semibold text-slate-800">Save network</div>
            <div className="mt-3">
              <Label className="text-sm">Name</Label>
              <Input value={saveName} onChange={(e) => setSaveName(e.target.value)} className="mt-1" />
            </div>
            <div className="mt-4 flex justify-end gap-2">
              <button className="rounded-full border px-3 py-1" onClick={() => setSaveDialogOpen(false)}>Cancel</button>
              <button
                className="rounded-full border border-emerald-300 bg-emerald-50 px-3 py-1 text-emerald-700"
                onClick={() => {
                  const name = saveName.trim() || nextDefaultName();
                  saveCurrent(name);
                  setSaveDialogOpen(false);
                }}
              >
                Save
              </button>
            </div>
          </div>
        </div>
      )}
      {presetDialogOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 px-4" onClick={() => setPresetDialogOpen(false)}>
          <div className="relative w-full max-w-sm rounded-2xl bg-white p-4 shadow-xl" onClick={(e) => e.stopPropagation()}>
            <div className="text-sm font-semibold text-slate-800">Save preset</div>
            <div className="mt-3">
              <Label className="text-sm text-slate-600">Name</Label>
              <Input value={presetName} onChange={(e) => setPresetName(e.target.value)} className="mt-1" />
            </div>
            <div className="mt-4 flex justify-end gap-2">
              <button className="rounded-full border px-3 py-1" onClick={() => setPresetDialogOpen(false)}>Cancel</button>
              <button
                className="rounded-full border border-emerald-300 bg-emerald-50 px-3 py-1 text-emerald-700"
                onClick={handleSavePresetConfirm}
              >
                Save preset
              </button>
            </div>
          </div>
        </div>
      )}
      {settingsOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 px-4" onClick={() => setSettingsOpen(false)}>
          <div className="relative w-full max-w-md rounded-2xl bg-white p-5 shadow-xl" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center justify-between">
              <div className="text-base font-semibold text-slate-800">Settings</div>
              <button className="rounded-full border px-3 py-1 text-sm" onClick={() => setSettingsOpen(false)}>Close</button>
            </div>
            <div className="mt-4 space-y-3 text-sm text-slate-600">
              <div>Global configuration options will appear here in a future update.</div>
              <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 text-xs text-slate-500">Placeholder settings panel</div>
            </div>
          </div>
        </div>
      )}
  <ProblemsModal open={problemsOpen} onClose={() => setProblemsOpen(false)} />
    </>
  );
}
