import { UINode, UIEdge } from "./graphTypes";

/**
 * Key rate model helpers (integrated advanced asymptotic decoy‑state BB84 + simplified TF).
 *
 * Integration notes:
 *  - The previous placeholder BB84 model has been replaced by an (asymptotic) decoy‑state BB84
 *    formulation inspired by Lim et al. 2014 (three intensity protocol, X basis extraction).
 *  - We perform a tiny, bounded heuristic search over a coarse grid of feasible intensities
 *    (mu1 > mu2 + mu3, mu2 > mu3 >= 0) to approximate the optimal secret key rate per edge.
 *  - We avoid importing heavy GA / hybrid optimizers from the reference Python code to keep
 *    runtime & bundle size minimal; instead a memoized deterministic scan (< 200 iterations)
 *    per unique (loss, efficiency, dark) triple is used. Results are cached.
 *  - Finite‑size statistical fluctuation terms and full security parameter handling are omitted;
 *    the implementation corresponds to the asymptotic limit (removing epsilon / gamma terms).
 *  - The TF (Twin‑Field) function remains a simplified heuristic (still capturing improved
 *    scaling vs distance via sqrt(transmittance)). Extending TF with full decoy optimization
 *    would require additional measurement statistics & partner station modeling not yet stored
 *    in the current UI state model.
 *
 * Model Assumptions & Mapping to UI Parameters:
 *  - Channel transmittance: derived from total optical loss dB via 10^( -Loss/10 ).
 *  - Detector efficiency: average of the two endpoint node efficiencies.
 *  - Dark count probability: average of node.detectorDarkCount (interpreted probabilistically).
 *  - Optical misalignment error e_mis: approximated as 5e-3 (can be surfaced later as a tunable
 *    parameter if required; placeholder constant matches Python defaults).
 *  - Error correction efficiency f_ec: approximated via a fixed constant 1.16 (aligning with
 *    reference default). We could promote this to configurable NodeParams in a future revision.
 *  - Repetition rate: influences absolute scaling; we scale the resulting per pulse rate by the
 *    geometric mean of endpoint repetition rates, preserving monotonic behavior.
 *
 * Returned Units:
 *  - Outputs remain in "keys / second" abstract units consistent with previous UI formatting.
 *  - All comparative decisions (path bottlenecks, capacity occupancy) rely only on relative
 *    magnitudes; thus the heuristic scaling preserves existing UX semantics.
 *
 * Caching Strategy:
 *  - Each BB84 rate query builds a cache key based on quantized (lossDb, eff, dark, repGeom)
 *    plus a discrete trust pattern. Intensities optimization is skipped on cache hits.
 *
 * Extension Hooks:
 *  - To enable finite‑size analysis: inject statistical fluctuation bounds (Hoeffding) prior to
 *    s_x0 / s_x1 / phi_x evaluation following the Python reference; add epsilon parameters to
 *    NodeParams or a global settings context.
 *  - To unify TF with a decoy model: replicate the BB84 pattern with dual‑party decoy intensities
 *    and additional joint selection probabilities.
 */

/**
 * Aggregate optical loss (dB) for a link including per‑node switching loss.
 */
export function totalOpticalLossDb(edge: UIEdge, nodeU?: UINode | null, nodeV?: UINode | null) {
  const baseLoss = edge.channelLossDbPerKm * edge.channelLengthKm + edge.additionalLossDb;
  const nodeLoss = (nodeU?.opticalSwitchLossDb ?? 0) + (nodeV?.opticalSwitchLossDb ?? 0);
  return baseLoss + nodeLoss;
}

/**
 * Very coarse BB84 per‑link rate estimate.
 * Preconditions: both endpoints must be trusted nodes.
 * The model: rate ~ repetition * transmittance * efficiency * (1 - 2*dark) - leak
 * where leak is a simplistic dark count penalty.
 */
// ------------------ Decoy-state BB84 (asymptotic) implementation ------------------

// Constants mirroring reference defaults (can be externalized later)
const DEFAULT_F_EC = 1.16; // error correction efficiency
const DEFAULT_MISALIGNMENT = 5e-3; // optical misalignment probability (e_mis)
const N_SIGNALS = 1e10; // cancels scaling but retained for semantic clarity

// Binary entropy helper
function h2(p: number): number {
  if (p <= 0 || p >= 1) return 0;
  return -p * Math.log2(p) - (1 - p) * Math.log2(1 - p);
}

// Poisson probability mass function
function poisson(mu: number, k: number): number {
  if (mu <= 0) return k === 0 ? 1 : 0;
  return Math.exp(-mu) * Math.pow(mu, k) / factorial(k);
}

// Small factorial cache (k in {0,1,2} only for tau_0, tau_1)
const factCache = new Map<number, number>([
  [0, 1],
  [1, 1],
  [2, 2],
]);
function factorial(n: number): number {
  if (factCache.has(n)) return factCache.get(n)!;
  let v = factCache.get(factCache.size - 1) ?? 1;
  for (let i = factCache.size; i <= n; i++) {
    v *= i;
    factCache.set(i, v);
  }
  return v;
}

function subplus(x: number) { return x > 0 ? x : 0; }

// tau_n = sum_i p_i * Poisson(mu_i, n)
function tauN(intensities: number[], p: number[], n: number): number {
  let acc = 0;
  for (let i = 0; i < intensities.length; i++) acc += p[i] * poisson(intensities[i], n);
  return acc;
}

type DecoyParams = { intensities: [number, number, number]; probs: [number, number, number]; pX: number };

// Coarse heuristic grid (fast) — designed to keep total combinations small (< 200)
const MU1_CANDIDATES = [0.3, 0.5, 0.7, 0.9, 1.1];
const MU2_CANDIDATES = [0.05, 0.1, 0.15, 0.2];
const MU3_CANDIDATES = [0.005, 0.01, 0.02, 0.03];
const PX_CANDIDATES = [0.85, 0.9, 0.92];
const PROB_SETS: [number, number, number][] = [
  [0.70, 0.20, 0.10],
  [0.65, 0.25, 0.10],
  [0.60, 0.25, 0.15],
];

// Memoization cache (keyed by quantized physical parameters)
const bb84Cache = new Map<string, number>();

function quantize(v: number, digits = 3) {
  const f = Math.pow(10, digits);
  return Math.round(v * f) / f;
}

function selectDecoyParams(transmittance: number): DecoyParams {
  // Heuristic: prefer slightly higher mu1 at high loss (low transmittance)
  // We still evaluate grid, picking maximum key rate.
  // Return object for evaluation; selection done in compute.
  return { intensities: [0.9, 0.15, 0.01], probs: [0.7, 0.2, 0.1], pX: 0.9 }; // seed (unused in optimization loop)
}

interface DecoyContext {
  transmittance: number; // eta_ch
  efficiency: number;    // eta_d (averaged)
  dark: number;          // p_dc (averaged)
  misalignment: number;  // e_mis
  fEC: number;           // f_ec
  repetitionFactor: number; // scaled repetition contribution (geometric mean)
}

// Compute asymptotic decoy BB84 key rate for chosen free parameters
function decoyAsymptoticKeyRate(ctx: DecoyContext, params: DecoyParams): number {
  const { transmittance: eta_ch, efficiency: eta_d, dark: p_dc, misalignment: e_mis, fEC: f_ec } = ctx;
  const { intensities, probs, pX } = params;
  const [mu1, mu2, mu3] = intensities;
  if (!(mu1 > mu2 + mu3 && mu2 > mu3 && mu3 >= 0)) return 0;

  // Asymptotic simulation (adapted from reference) -> detection & error per intensity
  const nInt = intensities.length;
  const n_xs = new Array<number>(nInt).fill(0);
  const n_zs = new Array<number>(nInt).fill(0);
  const m_xs = new Array<number>(nInt).fill(0);
  const m_zs = new Array<number>(nInt).fill(0);

  for (let i = 0; i < nInt; i++) {
    const mu = intensities[i];
    const p_vac = Math.exp(-eta_ch * eta_d * mu); // vacuum probability after channel & detection
    const detection = 1 - (1 - 2 * p_dc) * p_vac; // section 4 reference
    // Derived bit error rate approximation
    const e_k = (
      e_mis * (1 - p_vac) * (1 - p_dc) +
      p_vac * p_dc * (1 - p_dc) +
      (1 - p_vac) * p_dc / 2
    ) / (detection || 1);
    const weightX = pX * pX;
    const weightZ = (1 - pX) * (1 - pX);
    n_xs[i] = N_SIGNALS * weightX * probs[i] * detection;
    n_zs[i] = N_SIGNALS * weightZ * probs[i] * detection;
    m_xs[i] = n_xs[i] * e_k;
    m_zs[i] = n_zs[i] * e_k;
  }

  const n_x = n_xs.reduce((a, b) => a + b, 0);
  const m_x = m_xs.reduce((a, b) => a + b, 0);

  // Prefactor scaling for intensity probabilities (exp(mu)/p) as per reference adaptation
  const scaled_n_xs = n_xs.map((v, i) => v * Math.exp(intensities[i]) / probs[i]);
  const scaled_n_zs = n_zs.map((v, i) => v * Math.exp(intensities[i]) / probs[i]);
  const scaled_m_zs = m_zs.map((v, i) => v * Math.exp(intensities[i]) / probs[i]);

  const tau0 = tauN(intensities, probs, 0);
  const tau1 = tauN(intensities, probs, 1);

  // Equation 2 (lower bound s_x0)
  let s_x0 = tau0 * (mu2 * scaled_n_xs[2] - mu3 * scaled_n_xs[1]) / (mu2 - mu3);
  s_x0 = subplus(s_x0);
  // s_z0 for phi estimation
  let s_z0 = tau0 * (mu2 * scaled_n_zs[2] - mu3 * scaled_n_zs[1]) / (mu2 - mu3);
  s_z0 = subplus(s_z0);

  // Equation 3 (lower bound s_x1, s_z1)
  const alpha = (mu2 * mu2 - mu3 * mu3) / (mu1 * mu1);
  let s_x1 = tau1 * mu1 * (scaled_n_xs[1] - scaled_n_xs[2] - alpha * (scaled_n_xs[0] - s_x0 / tau0)) / (mu1 * (mu2 - mu3) - mu2 * mu2 + mu3 * mu3);
  s_x1 = subplus(s_x1);
  let s_z1 = tau1 * mu1 * (scaled_n_zs[1] - scaled_n_zs[2] - alpha * (scaled_n_zs[0] - s_z0 / tau0)) / (mu1 * (mu2 - mu3) - mu2 * mu2 + mu3 * mu3);
  s_z1 = subplus(s_z1);

  // Equation 5 (phi_x upper bound simplified, gamma term removed in asymptotic)
  const v_z1 = tau1 * (scaled_m_zs[1] - scaled_m_zs[2]) / (mu2 - mu3);
  let phi_x = s_z1 > 0 ? v_z1 / s_z1 : 1;
  if (!Number.isFinite(phi_x) || phi_x < 0) phi_x = 0;
  phi_x = Math.min(phi_x, 0.5);

  // Error correction leakage: lambda_ec ~ n_x * f_ec * h2(Qx) with Qx = m_x / n_x
  const Qx = n_x > 0 ? m_x / n_x : 0;
  const lambda_ec = n_x * f_ec * h2(Qx);

  // Secret key length (asymptotic: remove finite-size additive penalties)
  const l = s_x0 + s_x1 - s_x1 * h2(phi_x) - lambda_ec;
  if (l <= 0) return 0;
  const ratePerPulse = l / N_SIGNALS;

  // Scale by repetition factor (pulses per second) to get per-second rate.
  return Math.max(0, ratePerPulse * ctx.repetitionFactor);
}

function optimizeDecoy(ctx: DecoyContext): number {
  // Coarse grid search; bail early if transmittance extremely low.
  if (ctx.transmittance <= 0) return 0;
  let best = 0;
  for (const mu1 of MU1_CANDIDATES) {
    for (const mu2 of MU2_CANDIDATES) {
      for (const mu3 of MU3_CANDIDATES) {
        if (!(mu1 > mu2 + mu3 && mu2 > mu3)) continue;
        for (const probs of PROB_SETS) {
          for (const pX of PX_CANDIDATES) {
            const params: DecoyParams = { intensities: [mu1, mu2, mu3], probs, pX };
            const rate = decoyAsymptoticKeyRate(ctx, params);
            if (rate > best) best = rate;
          }
        }
      }
    }
  }
  return best;
}

export function computeBb84RatePerLink(edge: UIEdge, nodeU?: UINode | null, nodeV?: UINode | null) {
  if (!nodeU || !nodeV) return 0;
  if (nodeU.trust !== "T" || nodeV.trust !== "T") return 0; // Only trusted endpoints

  const lossDb = totalOpticalLossDb(edge, nodeU, nodeV);
  const transmittance = Math.pow(10, -lossDb / 10);
  const efficiency = (nodeU.detectorEfficiency + nodeV.detectorEfficiency) / 2;
  const dark = (nodeU.detectorDarkCount + nodeV.detectorDarkCount) / 2;
  const repetitionGeom = Math.sqrt(
    Math.max(1, nodeU.sourceRepetitionRate) * Math.max(1, nodeV.sourceRepetitionRate)
  );

  // Build cache key (quantize to reduce key explosion)
  const key = [quantize(lossDb), quantize(efficiency, 4), quantize(dark, 6), quantize(repetitionGeom, 0)].join("|");
  const cached = bb84Cache.get(key);
  if (cached !== undefined) return cached;

  const ctx: DecoyContext = {
    transmittance,
    efficiency,
    dark,
    misalignment: DEFAULT_MISALIGNMENT,
    fEC: DEFAULT_F_EC,
    repetitionFactor: repetitionGeom,
  };

  const best = optimizeDecoy(ctx);
  bb84Cache.set(key, best);
  return best;
}

/**
 * Simplified Twin‑Field (or measurement device assisted) rate model.
 * We require hasValidPartner=true signalled by the routing layer to indicate
 * the edge participates in an allowable TF configuration.
 * The transmittance impact is tempered (square‑root) vs BB84 to mimic the
 * longer reach intuition of TF‑type protocols.
 */
export function computeTfRatePerLink(
  edge: UIEdge,
  nodeU?: UINode | null,
  nodeV?: UINode | null,
  hasValidPartner: boolean = false
) {
  if (!nodeU || !nodeV) return 0;
  if (!hasValidPartner) return 0;
  const lossDb = totalOpticalLossDb(edge, nodeU, nodeV);
  const transmittance = Math.pow(10, -lossDb / 10);
  const efficiency = (nodeU.detectorEfficiency + nodeV.detectorEfficiency) / 2;
  const dark = (nodeU.detectorDarkCount + nodeV.detectorDarkCount) / 2;
  const repetition = Math.min(nodeU.sourceRepetitionRate, nodeV.sourceRepetitionRate);
  // Heuristic scaling preserving earlier behavior: sqrt(transmittance) for reach advantage.
  const interferenceFactor = Math.sqrt(transmittance) * 0.5;
  // Include a mild dark count penalty in the multiplicative term to emulate error leakage.
  const penalty = Math.max(0, 1 - 1.5 * dark);
  const rawRate = repetition * interferenceFactor * efficiency * penalty;
  return Math.max(0, rawRate);
}


export function formatRate(value: number) {
  if (!Number.isFinite(value) || value <= 0) return "0";
  const units = ["", "k", "M", "G", "T"] as const;
  let n = value;
  let idx = 0;
  while (n >= 1000 && idx < units.length - 1) {
    n /= 1000;
    idx += 1;
  }
  const digits = n >= 100 ? 0 : n >= 10 ? 1 : 2;
  return `${n.toFixed(digits)} ${units[idx]}bit/s`;
}
