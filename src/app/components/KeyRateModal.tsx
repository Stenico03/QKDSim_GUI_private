"use client";

import React, { useState } from "react";
import { UIEdge, UINode } from "../lib/graphTypes";
import { totalOpticalLossDb, computeBb84RatePerLink, computeDecoyBb84Detailed, computeTfRatePerLink, computeTwinFieldDetailed, formatRate } from "../lib/rates";

export type KeyRateModalProps = {
  edge: UIEdge;
  nodes: UINode[];
  hasTfWarning: boolean;
  onClose: () => void;
};

function getNode(nodes: UINode[], nodeId: string | null) {
  return nodeId ? nodes.find((n) => n.id === nodeId) ?? null : null;
}

export function KeyRateModal({ edge, nodes, hasTfWarning, onClose }: KeyRateModalProps) {
  const nodeU = getNode(nodes, edge.a.nodeId);
  const nodeV = getNode(nodes, edge.b.nodeId);
  const lossDb = totalOpticalLossDb(edge, nodeU ?? undefined, nodeV ?? undefined);
  const transmittance = Math.pow(10, -lossDb / 10);
  const [finiteBb84, setFiniteBb84] = useState(false);
  // Advanced BB84 controls (added)
  const [epsSec, setEpsSec] = useState(1e-10);
  const [epsCor, setEpsCor] = useState(1e-10);
  const [boundMethod, setBoundMethod] = useState<'hoeffding'|'chernoff'>('hoeffding');
  const [adaptiveRefine, setAdaptiveRefine] = useState(0);
  const [dynamicBasis, setDynamicBasis] = useState(false);
  const [useManual, setUseManual] = useState(false);
  const [m1,setM1] = useState(0.9); const [m2,setM2] = useState(0.15); const [m3,setM3] = useState(0.01);
  const [p1,setP1] = useState(0.7); const [p2,setP2] = useState(0.2); const [p3,setP3] = useState(0.1);
  const [pX,setPX]   = useState(0.9);
  const [showBb84Advanced, setShowBb84Advanced] = useState(false);
  const manualOpts = useManual
    ? {
        intensities: [m1, m2, m3] as [number, number, number],
        probs: [p1, p2, p3] as [number, number, number],
        pX,
      }
    : undefined;
  const bb84Detailed = computeDecoyBb84Detailed(edge, nodeU ?? undefined, nodeV ?? undefined, {
    finite: finiteBb84,
    epsSec,
    epsCor,
    boundMethod,
    adaptiveRefine: adaptiveRefine || 0,
    dynamicBasis,
    manual: manualOpts,
    optimizer: 'grid' // modal sticks to grid for determinism; GA/hybrid UI not yet exposed here
  });
  const bb84PerLink = bb84Detailed.rate;
  // Detect potential asymmetric Twin-Field: if exactly one endpoint is UT (Charlie) and the other is T, we treat this as a half-link.
  // In this modal we only have a single edge; to approximate asymmetry we compare channel length to a nominal partner length if provided later.
  // For now: heuristic – if endpoints both trusted => symmetric; if one trusted (T) and one UT, still symmetric (missing second arm). If both are T we stay with symmetric.
  // Extended heuristic: if channel length exceeds 5 km difference vs a hypothetical second arm (not present), skip. True multi-arm asymmetry needs path context.
  // Placeholder detection for future multi-edge context (would pass actual second arm length).
  const asymmetric = false; // real network-wide detection handled outside when both arms known.
  const tfDetailed = computeTwinFieldDetailed(edge, nodeU ?? undefined, nodeV ?? undefined, !hasTfWarning, asymmetric? { armOverrides: undefined }: undefined);
  const tfPerLink = typeof tfDetailed === 'number' ? tfDetailed : tfDetailed.rate;
  const avgEfficiency = nodeU && nodeV ? (nodeU.detectorEfficiency + nodeV.detectorEfficiency) / 2 : 0;
  const avgDark = nodeU && nodeV ? (nodeU.detectorDarkCount + nodeV.detectorDarkCount) / 2 : 0;
  const avgRep = nodeU && nodeV ? (nodeU.sourceRepetitionRate + nodeV.sourceRepetitionRate) / 2 : 0;
  const minRep = nodeU && nodeV ? Math.min(nodeU.sourceRepetitionRate, nodeV.sourceRepetitionRate) : 0;
  const detRate = nodeU && nodeV ? (nodeU.detectorDetectionRate + nodeV.detectorDetectionRate) / 2 : 0;

  const [showTfParams, setShowTfParams] = useState(false);
  const [showBb84Params, setShowBb84Params] = useState(false);
  const SHOW_OPTIMIZATION_UI = false;
  return (
    <div className="fixed inset-0 z-40 flex items-center justify-center bg-black/40 px-4" onClick={onClose}>
      <div
        className="relative w-full max-w-2xl rounded-3xl bg-white p-6 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between gap-4">
          <div>
            <h2 className="text-lg font-semibold text-emerald-700">Key-rate model details</h2>
            <p className="text-sm text-muted-foreground">
              Edge {edge.id}: {edge.a.nodeId ?? "(x)"} - {edge.b.nodeId ?? "(x)"}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-full border border-emerald-200 px-3 py-1 text-sm text-emerald-700 transition hover:bg-emerald-100"
          >
            Close
          </button>
        </div>

        <div className="mt-4 space-y-6 text-sm text-zinc-700">
          <section className="space-y-2">
            <h3 className="font-semibold text-emerald-700">Decoy‑state BB84 key rate</h3>
            <div className="rounded-2xl bg-slate-50/80 px-3 py-2 text-sm leading-relaxed text-slate-700">
              <span className="block font-mono">R<sub>BB84</sub> = max(0, s<sub>X,0</sub> + s<sub>X,1</sub>[1 − h₂(ϕ<sub>X</sub>)] − λ<sub>EC</sub>)</span>
              <span className="block text-xs text-slate-500">λ<sub>EC</sub> = n<sub>X</sub>·f<sub>EC</sub>·h₂(Q<sub>X</sub>); s<sub>X,0</sub>, s<sub>X,1</sub> from decoy yields; ϕ<sub>X</sub> bounds phase errors.</span>
            </div>
            <p>
              Deterministic grids on (μ<sub>1</sub>, μ<sub>2</sub>, μ<sub>3</sub>) and p<sub>X</sub> supply the asymptotic yields, with the repetition rate scaling the per‑pulse secret fraction into bits per second.
            </p>
            <div className="rounded-lg border border-slate-200 bg-white/60 px-3 py-2 text-xs leading-5 text-slate-700">
              <strong className="block text-emerald-700">Simboli usati</strong>
              <ul className="ml-4 list-disc space-y-1">
                <li>s<sub>X,0</sub>: stima dei click causati dal vuoto nel canale X (decoy linearizzati).</li>
                <li>s<sub>X,1</sub>: stima dei click dovuti ai singoli fotoni nel canale X.</li>
                <li>ϕ<sub>X</sub>: bound dell’errore di fase ricavato dai conteggi in base Z (ϕ<sub>X</sub> = v<sub>Z,1</sub>/s<sub>Z,1</sub>).</li>
                <li>λ<sub>EC</sub>: leakage di correzione d’errore = n<sub>X</sub>·f<sub>EC</sub>·h₂(Q<sub>X</sub>).</li>
                <li>n<sub>X</sub>: numero di segnali rivelati in base X dopo la griglia di intensità.</li>
                <li>Q<sub>X</sub>: tasso di errore bit in base X = m<sub>X</sub>/n<sub>X</sub>.</li>
                <li>h₂(·): entropia binaria in bit.</li>
                <li>R<sub>rep</sub>: fattore di scala in Hz dato dalla media geometrica dei repetition rate dei due nodi.</li>
              </ul>
            </div>
            <div className="rounded-lg border border-slate-200 bg-white/60 px-3 py-2 text-xs leading-5 text-slate-700">
              <strong className="block text-emerald-700">Costanti / default</strong>
              <ul className="ml-4 list-disc space-y-1">
                <li>f<sub>EC</sub> = 1.16 (efficienza correzione d’errore).</li>
                <li>e<sub>mis</sub> = 5×10<sup>−3</sup> (misalignment ottico).</li>
                <li>ε<sub>sec</sub> = ε<sub>cor</sub> = 1×10<sup>−10</sup> (budget sicurezza/correzione per finite size).</li>
                <li>N<sub>signals</sub> = 1×10<sup>10</sup> lanci per finestra di valutazione.</li>
                <li>Griglia intensità: μ₁ ∈ [0.5, 1.0], μ₂ ∈ [0.05, 0.4], μ₃ ∈ [0.0, 0.08] con vincolo μ₁ &gt; μ₂ + μ₃.</li>
                <li>p<sub>X</sub> esplorato tra 0.75 e 0.94 in funzione della trasmittanza η<sub>ch</sub>.</li>
              </ul>
            </div>
            {SHOW_OPTIMIZATION_UI && (
              <>
                <div className="flex flex-wrap items-center gap-3 pt-1">
                  <label className="flex items-center gap-1 text-xs font-medium text-emerald-700">Finite‑size
                    <input type="checkbox" className="accent-emerald-600" checked={finiteBb84} onChange={e=> setFiniteBb84(e.target.checked)} />
                  </label>
                  <button type="button" onClick={()=> setShowBb84Params(v=> !v)} className="text-xs font-medium text-emerald-700 underline underline-offset-4 hover:text-emerald-600">
                    {showBb84Params?"Hide BB84 parameters":"Show BB84 parameters"}
                  </button>
                  <button type="button" onClick={()=> setShowBb84Advanced(v=> !v)} className="text-xs font-medium text-emerald-700 underline underline-offset-4 hover:text-emerald-600">
                    {showBb84Advanced?"Hide advanced":"Show advanced"}
                  </button>
                </div>
                {showBb84Advanced && (
                  <div className="mt-2 space-y-2 rounded-lg border border-emerald-200 p-3 text-xs">
                    <div className="flex flex-wrap gap-3 items-end">
                      <label className="flex flex-col">ε_sec
                        <input type="number" step="1e-12" className="w-28 rounded border px-1 py-0.5" value={epsSec}
                          onChange={e=> setEpsSec(parseFloat(e.target.value)||1e-12)} />
                      </label>
                      <label className="flex flex-col">ε_cor
                        <input type="number" step="1e-12" className="w-28 rounded border px-1 py-0.5" value={epsCor}
                          onChange={e=> setEpsCor(parseFloat(e.target.value)||1e-12)} />
                      </label>
                      <label className="flex flex-col">Bound
                        <select className="rounded border px-1 py-0.5" value={boundMethod} onChange={e=> setBoundMethod(e.target.value as any)}>
                          <option value="hoeffding">Hoeffding</option>
                          <option value="chernoff">Chernoff</option>
                        </select>
                      </label>
                      <label className="flex items-center gap-1">Adaptive
                        <select className="rounded border px-1 py-0.5" value={adaptiveRefine} onChange={e=> setAdaptiveRefine(parseInt(e.target.value)||0)}>
                          <option value={0}>0</option>
                          <option value={1}>1</option>
                          <option value={2}>2</option>
                          <option value={3}>3</option>
                        </select>
                      </label>
                      <label className="flex items-center gap-1">Dyn pX
                        <input type="checkbox" className="accent-emerald-600" checked={dynamicBasis} onChange={e=> setDynamicBasis(e.target.checked)} />
                      </label>
                      <label className="flex items-center gap-1">Manual
                        <input type="checkbox" className="accent-emerald-600" checked={useManual} onChange={e=> setUseManual(e.target.checked)} />
                      </label>
                    </div>
                    {useManual && (
                      <div className="flex flex-wrap items-end gap-3">
                        <label className="flex flex-col">μ1<input type="number" step="0.01" className="w-20 rounded border px-1 py-0.5" value={m1} onChange={e=> setM1(parseFloat(e.target.value)||m1)} /></label>
                        <label className="flex flex-col">μ2<input type="number" step="0.01" className="w-20 rounded border px-1 py-0.5" value={m2} onChange={e=> setM2(parseFloat(e.target.value)||m2)} /></label>
                        <label className="flex flex-col">μ3<input type="number" step="0.005" className="w-20 rounded border px-1 py-0.5" value={m3} onChange={e=> setM3(parseFloat(e.target.value)||m3)} /></label>
                        <label className="flex flex-col">p1<input type="number" step="0.01" className="w-20 rounded border px-1 py-0.5" value={p1} onChange={e=> setP1(parseFloat(e.target.value)||p1)} /></label>
                        <label className="flex flex-col">p2<input type="number" step="0.01" className="w-20 rounded border px-1 py-0.5" value={p2} onChange={e=> setP2(parseFloat(e.target.value)||p2)} /></label>
                        <label className="flex flex-col">p3<input type="number" step="0.01" className="w-20 rounded border px-1 py-0.5" value={p3} onChange={e=> setP3(parseFloat(e.target.value)||p3)} /></label>
                        <label className="flex flex-col">pX<input type="number" step="0.01" className="w-20 rounded border px-1 py-0.5" value={pX} onChange={e=> setPX(parseFloat(e.target.value)||pX)} /></label>
                        <div className="text-[10px] text-slate-600">(p1+p2+p3 ≈ 1; μ1 &gt; μ2+μ3; μ2 &gt; μ3)</div>
                      </div>
                    )}
                    {bb84Detailed.params && (
                      <div className="text-[10px] text-slate-600 flex flex-wrap gap-x-4 gap-y-1">
                        <span>ε_sec={epsSec}</span>
                        <span>ε_cor={epsCor}</span>
                        {bb84Detailed.params.method && <span>method={bb84Detailed.params.method}</span>}
                      </div>
                    )}
                  </div>
                )}
              </>
            )}
            <ul className="ml-4 mt-2 list-disc space-y-1">
              <li>Total loss: <span className="font-mono">{lossDb.toFixed(2)} dB</span></li>
              <li>Transmittance: <span className="font-mono">{transmittance.toExponential(3)}</span></li>
              <li>Average detector efficiency: <span className="font-mono">{avgEfficiency.toFixed(3)}</span></li>
              <li>Average dark count probability: <span className="font-mono">{avgDark.toExponential(2)}</span></li>
              <li>Mean repetition rate: <span className="font-mono">{avgRep.toExponential(3)} Hz</span></li>
              <li>Key rate BB84: <span className="font-mono">{formatRate(bb84PerLink)}</span></li>
            </ul>
            {SHOW_OPTIMIZATION_UI && showBb84Params && bb84Detailed.params && (
              <div className="mt-2 rounded bg-emerald-50 p-2 text-xs font-mono flex flex-wrap gap-x-4 gap-y-1">
                <span>μ1={bb84Detailed.params.intensities[0].toFixed(3)}</span>
                <span>μ2={bb84Detailed.params.intensities[1].toFixed(3)}</span>
                <span>μ3={bb84Detailed.params.intensities[2].toFixed(3)}</span>
                <span>p=({bb84Detailed.params.probs.map(p=>p.toFixed(2)).join(",")})</span>
                <span>pX={bb84Detailed.params.pX.toFixed(3)}</span>
                <span>s_x0={bb84Detailed.params.s_x0.toExponential(2)}</span>
                <span>s_x1={bb84Detailed.params.s_x1.toExponential(2)}</span>
                <span>φ_x={bb84Detailed.params.phi_x.toFixed(3)}</span>
                <span>Qx={(bb84Detailed.params.Qx*100).toFixed(3)}%</span>
                {bb84Detailed.params.method && <span>bound={bb84Detailed.params.method}</span>}
                {bb84Detailed.params.finite && <span className="text-emerald-700 font-semibold">finite</span>}
              </div>
            )}
          </section>

          <section className="space-y-2">
            <h3 className="font-semibold text-emerald-700">Twin‑Field QKD key rate</h3>
            <div className="rounded-2xl bg-slate-50/80 px-3 py-2 text-sm leading-relaxed text-slate-700">
              <span className="font-mono">R = 2·p<sub>s</sub>²·q<sub>X</sub>·[1 − h₂(e<sub>Z</sub>) − f<sub>EC</sub>·h₂(e<sub>X</sub>)]</span>
              <span className="block text-xs text-slate-500">q<sub>X</sub> &amp; e<sub>X</sub> from Appendix&nbsp;A (A.4/A.3); e<sub>Z</sub> bound via Eq.&nbsp;(8) using multi-decoy yields.</span>
            </div>
            <p className="text-sm leading-relaxed text-slate-700">
              Baseline symmetric variant with √η<sub>ch</sub> scaling and detector efficiency weighting; other literature variants remain wired in code for later toggles.
            </p>
            <div className="rounded-lg border border-slate-200 bg-white/60 px-3 py-2 text-xs leading-5 text-slate-700">
              <strong className="block text-emerald-700">Simboli usati</strong>
              <ul className="ml-4 list-disc space-y-1">
                <li>p<sub>s</sub>: probabilità che entrambi i terminali emettano l’intensità segnale (nel caso simmetrico vale 1).</li>
                <li>q<sub>X</sub>: guadagno in base X, cioè probabilità di click con interferenza corretta.</li>
                <li>e<sub>X</sub>: tasso di errore bit in base X ottenuto dalle statistiche di interferenza.</li>
                <li>e<sub>Z</sub>: bound dell’errore di fase via Eq.(8) (Grasselli 2019) usando le combinazioni multi-decoy.</li>
                <li>h₂(·): entropia binaria in bit.</li>
                <li>√η<sub>ch</sub>: trasmittanza per singolo braccio (η<sub>ch</sub> calcolata dalla perdita totale del link).</li>
                <li>Rep: ritmo minimo fra le sorgenti dei due nodi, usato come scala per trasformare il tasso per impulso.</li>
              </ul>
            </div>
            <div className="rounded-lg border border-slate-200 bg-white/60 px-3 py-2 text-xs leading-5 text-slate-700">
              <strong className="block text-emerald-700">Costanti / default</strong>
              <ul className="ml-4 list-disc space-y-1">
                <li>f<sub>EC</sub> = 1.16 (identico a BB84).</li>
                <li>N<sub>signals</sub> = 1×10<sup>10</sup> lanci nella stima asintotica.</li>
                <li>ε<sub>sec</sub>, ε<sub>cor</sub> = 1×10<sup>−10</sup> (utilizzati quando si abilita la variante con bound Hoeffding/Chernoff).</li>
                <li>w (decoy “vacuum”) = 1×10<sup>−4</sup>; μ e ν scanditi su griglie 0.5→0.1 e 0.15→0.03 rispettivamente.</li>
                <li>s (intensità segnale) scandita da 0.02 a 0.30; bracci simmetrici: t<sub>A</sub> = t<sub>B</sub> = √η<sub>ch</sub>.</li>
              </ul>
            </div>
            {SHOW_OPTIMIZATION_UI && (
              <div className="flex flex-wrap items-center gap-3 pt-1 text-sm text-slate-600">
                <label className="flex items-center gap-1">Finite‑size
                  <input type="checkbox" className="accent-emerald-600" checked={false /* placeholder to be wired */} readOnly />
                </label>
                <span className="text-sm text-slate-500">(UI variant selector non ancora collegato in questa versione)</span>
                <span className="text-sm text-slate-500">Engine currently supports: symmetric, Wang-2020, Grasselli-2019 and asymmetric GA variants</span>
              </div>
            )}
            <ul className="ml-4 list-disc space-y-1">
              <li>TF key rate (baseline symmetric): <span className="font-mono">{formatRate(tfPerLink)}</span></li>
              <li>Min repetition rate: <span className="font-mono">{minRep.toExponential(3)} Hz</span></li>
            </ul>
            {SHOW_OPTIMIZATION_UI && showTfParams && tfDetailed && typeof tfDetailed !== 'number' && tfDetailed.params && (
              <div className="mt-2 rounded bg-emerald-50 p-2 text-xs font-mono flex flex-wrap gap-x-4 gap-y-1">
                {tfDetailed.params.s !== undefined && <span>s≈{tfDetailed.params.s.toFixed(3)}</span>}
                {tfDetailed.params.mu !== undefined && <span>μ≈{tfDetailed.params.mu.toFixed(3)}</span>}
                {tfDetailed.params.nu !== undefined && <span>ν≈{tfDetailed.params.nu.toFixed(3)}</span>}
                {tfDetailed.params.q_x !== undefined && <span>q_x={tfDetailed.params.q_x.toExponential(2)}</span>}
                {tfDetailed.params.e_x !== undefined && <span>e_x={(tfDetailed.params.e_x*100).toFixed(2)}%</span>}
                {tfDetailed.params.e_z !== undefined && <span>e_z={(tfDetailed.params.e_z*100).toFixed(2)}%</span>}
              </div>
            )}
          </section>

          {SHOW_OPTIMIZATION_UI && (
            <>
              <section className="space-y-2">
                <h3 className="font-semibold text-emerald-700">Caching & performance</h3>
                <p>
                  Results are cached with quantized (loss, η, p<sub>dark</sub>, f<sub>rep</sub>) keys to avoid recomputation when reopening the modal.
                  Intensity grids are chosen to balance fidelity and interactive latency (&lt;1 ms typical per link on modern hardware).
                </p>
              </section>

              <section className="space-y-2">
                <h3 className="font-semibold text-emerald-700">Current limitations</h3>
                <ul className="ml-4 list-disc space-y-1">
                  <li>BB84 finite-size implemented; TF finite-size available (bounds + epsilon budgeting).</li>
                  <li>Asymmetric TF arms supported via armOverrides (UI arm pairing logic pending).</li>
                  <li>Adaptive optimization (GA / Hybrid) for both protocols (UI wiring pending for TF advanced options).</li>
                </ul>
              </section>

              <section className="space-y-2">
                <h3 className="font-semibold text-emerald-700">Suggested next extensions</h3>
                <ul className="ml-4 list-disc space-y-1">
                  <li>Add Twin‑Field finite‑size / fluctuation bounds.</li>
                  <li>Enable asymmetric Twin‑Field variants (μ<sub>A</sub> ≠ μ<sub>B</sub>).</li>
                  <li>Advanced UI panel for manual intensity / probability overrides.</li>
                  <li>Export of optimal parameters for all links (JSON/CSV).</li>
                </ul>
              </section>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
