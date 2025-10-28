import { UINode, UIEdge } from "../graphTypes";
import { totalOpticalLossDb } from "./shared";

/*
 * Decoy-state BB84 key-rate model (Lim et al. 2014) ported from the
 * QKD_Sim_Source project. We implement both the asymptotic expression and the
 * finite-size variant using the same equations and helper bounds (Hoeffding or
 * Chernoff) as the reference implementation. Optimisation over intensities and
 * probabilities is performed via a deterministic coarse grid chosen to mirror
 * the parameter domains used by the genetic / hybrid searches in the Python
 * tool while keeping the evaluation fast enough for interactive UI use.
 */

export type BoundMethod = "hoeffding" | "chernoff";

export type DecoyBb84Options = {
  finite?: boolean;
  epsSec?: number;
  epsCor?: number;
  nSignals?: number;
  fEC?: number;
  misalignment?: number;
  boundMethod?: BoundMethod;
  manual?: { intensities: [number, number, number]; probs: [number, number, number]; pX: number };
  optimizer?: "grid";
  adaptiveRefine?: number;
  dynamicBasis?: boolean;
  leakageModel?: "fixed" | "shannonPlus";
};

export type DecoyBb84ResultMetrics = {
  intensities: [number, number, number];
  probs: [number, number, number];
  pX: number;
  s_x0: number;
  s_x1: number;
  s_z1: number;
  phi_x: number;
  Qx: number;
  n_x: number;
  lambdaEC: number;
  finite: boolean;
  method: BoundMethod;
  epsSec: number;
  epsCor: number;
  fEC: number;
};

export type DecoyBb84Result = { rate: number; params?: DecoyBb84ResultMetrics };

const DEFAULT_F_EC = 1.16;
const DEFAULT_EPS_SEC = 1e-10;
const DEFAULT_EPS_COR = 1e-10;
const DEFAULT_MISALIGNMENT = 5e-3;
const DEFAULT_N_SIGNALS = 1e10;
const MIN_VALUE = 1e-12;

const MU1_GRID = [0.6, 0.8, 1.0, 1.2, 1.4];
const MU2_GRID = [0.15, 0.2, 0.25, 0.3];
const MU3_GRID = [0.005, 0.01, 0.015, 0.02];
const P1_GRID = [0.5, 0.6, 0.7];
const P2_GRID = [0.15, 0.2, 0.25];
const PX_GRID = [0.82, 0.86, 0.9, 0.92];

const cache = new Map<string, DecoyBb84Result>();

const roundKey = (value: number, digits = 6) => {
  const f = 10 ** digits;
  return Math.round(value * f) / f;
};

const h2 = (p: number) => {
  if (!(p > 0 && p < 1)) return 0;
  return -p * Math.log2(p) - (1 - p) * Math.log2(1 - p);
};

const leakEc = (q: number, fEc: number) => fEc * h2(Math.min(Math.max(q, 0), 0.5));

const subplus = (x: number) => (x > MIN_VALUE ? x : MIN_VALUE);

const factorial = (n: number) => {
  let res = 1;
  for (let i = 2; i <= n; i++) res *= i;
  return res;
};

const poisson = (mu: number, n: number) => Math.exp(-mu) * Math.pow(mu, n) / factorial(n);

const hoeffdingUpper = (count: number, total: number, eps: number) => {
  return count + Math.sqrt(total * Math.log(1 / eps) / 2);
};

const hoeffdingLower = (count: number, total: number, eps: number) => {
  return Math.max(0, count - Math.sqrt(total * Math.log(1 / eps) / 2));
};

const chernoffBounds = (count: number, total: number, eps: number): [number, number] => {
  if (total <= 0) return [0, 0];
  const pHat = count / total;
  if (pHat === 0) {
    const upper = Math.min(1, Math.log(1 / eps) / total);
    return [0, upper];
  }
  if (pHat === 1) {
    const lower = Math.max(0, 1 - Math.log(1 / eps) / total);
    return [lower, 1];
  }
  const logTerm = Math.log(1 / eps);
  const variance = pHat * (1 - pHat);
  const rad = Math.sqrt((2 * variance * logTerm) / total) + (2 * logTerm) / (3 * total);
  return [Math.max(0, pHat - rad), Math.min(1, pHat + rad)];
};

const tauN = (intensities: number[], probs: number[], n: number) => {
  let acc = 0;
  for (let i = 0; i < intensities.length; i++) {
    acc += probs[i] * poisson(intensities[i], n);
  }
  return acc;
};

interface DecoySimParams {
  epsSec: number;
  epsCor: number;
  nSignals: number;
  etaCh: number;
  fEC: number;
  pDark: number;
  etaDet: number;
  eMis: number;
}

interface DecoyFreeParams {
  intensities: [number, number, number];
  probs: [number, number, number];
  pX: number;
}

interface AsymptoticStats {
  nX: number[];
  nZ: number[];
  mX: number[];
  mZ: number[];
}

const asymptoticSimulation = (sim: DecoySimParams, free: DecoyFreeParams): AsymptoticStats => {
  const { intensities, probs, pX } = free;
  const { etaCh, etaDet, pDark, eMis, nSignals } = sim;
  const nInt = intensities.length;
  const nX = new Array<number>(nInt).fill(0);
  const nZ = new Array<number>(nInt).fill(0);
  const mX = new Array<number>(nInt).fill(0);
  const mZ = new Array<number>(nInt).fill(0);

  for (let i = 0; i < nInt; i++) {
    const mu = intensities[i];
    const pVac = Math.exp(-etaCh * etaDet * mu);
    const detection = 1 - (1 - 2 * pDark) * pVac;
    const eK =
      (eMis * (1 - pVac) * (1 - pDark) + pVac * pDark * (1 - pDark) + (1 - pVac) * pDark / 2) /
      (detection || MIN_VALUE);

    const weightX = pX * pX * probs[i];
    const weightZ = (1 - pX) * (1 - pX) * probs[i];

    const nSignalsEff = nSignals === Infinity ? 1e20 : nSignals;
    nX[i] = nSignalsEff * weightX * detection;
    nZ[i] = nSignalsEff * weightZ * detection;
    mX[i] = nX[i] * eK;
    mZ[i] = nZ[i] * eK;
  }

  return { nX, nZ, mX, mZ };
};

const addFluctuation = (
  asymptotic: number[],
  intensities: number[],
  probs: number[],
  eps: number,
  method: BoundMethod
): { upper: number[]; lower: number[] } => {
  const total = asymptotic.reduce((acc, v) => acc + v, 0);
  const upper: number[] = [];
  const lower: number[] = [];
  for (let i = 0; i < asymptotic.length; i++) {
    const pref = Math.exp(intensities[i]) / probs[i];
    if (method === "chernoff") {
      const [lo, hi] = chernoffBounds(asymptotic[i], total, eps / 21);
      upper.push(pref * hi);
      lower.push(pref * lo);
    } else {
      upper.push(pref * hoeffdingUpper(asymptotic[i], total, eps / 21));
      lower.push(pref * hoeffdingLower(asymptotic[i], total, eps / 21));
    }
  }
  return { upper, lower };
};

const evaluateAsymptotic = (
  sim: DecoySimParams,
  free: DecoyFreeParams,
  repetition: number,
  method: BoundMethod
): DecoyBb84Result => {
  const { intensities, probs, pX } = free;
  const { nX, nZ, mX, mZ } = asymptoticSimulation(sim, free);
  const nXSum = nX.reduce((a, b) => a + b, 0);
  const mXSum = mX.reduce((a, b) => a + b, 0);

  const tau0 = tauN(intensities, probs, 0);
  const tau1 = tauN(intensities, probs, 1);

  const scaledNX = intensities.map((mu, i) => (nX[i] * Math.exp(mu)) / probs[i]);
  const scaledNZ = intensities.map((mu, i) => (nZ[i] * Math.exp(mu)) / probs[i]);
  const scaledMZ = intensities.map((mu, i) => (mZ[i] * Math.exp(mu)) / probs[i]);

  const [mu1, mu2, mu3] = intensities;
  const alpha = (mu2 ** 2 - mu3 ** 2) / (mu1 ** 2 || MIN_VALUE);

  const s_x0 = subplus((tau0 * (mu2 * scaledNX[2] - mu3 * scaledNX[1])) / (mu2 - mu3 || MIN_VALUE));
  const s_z0 = subplus((tau0 * (mu2 * scaledNZ[2] - mu3 * scaledNZ[1])) / (mu2 - mu3 || MIN_VALUE));
  const s_x1 = subplus(
    (tau1 * mu1 * (scaledNX[1] - scaledNX[2] - alpha * (scaledNX[0] - s_x0 / (tau0 || MIN_VALUE)))) /
      (mu1 * (mu2 - mu3) - mu2 ** 2 + mu3 ** 2 || MIN_VALUE)
  );
  const s_z1 = subplus(
    (tau1 * mu1 * (scaledNZ[1] - scaledNZ[2] - alpha * (scaledNZ[0] - s_z0 / (tau0 || MIN_VALUE)))) /
      (mu1 * (mu2 - mu3) - mu2 ** 2 + mu3 ** 2 || MIN_VALUE)
  );

  const v_z1 = (tau1 * (scaledMZ[1] - scaledMZ[2])) / (mu2 - mu3 || MIN_VALUE);
  const phi_x = Math.min(0.5, subplus(v_z1) / subplus(s_z1));

  const Qx = nXSum > 0 ? mXSum / nXSum : 0;
  const lambdaEc = nXSum * leakEc(Qx, sim.fEC);
  const secret = s_x0 + s_x1 - s_x1 * h2(phi_x) - lambdaEc;
  const perPulse = Math.max(0, secret / (sim.nSignals === Infinity ? 1e20 : sim.nSignals));

  const rate = Math.max(0, perPulse * repetition);
  return {
    rate,
    params: {
      intensities,
      probs,
      pX,
      s_x0,
      s_x1,
      s_z1,
      phi_x,
      Qx,
      n_x: nXSum,
      lambdaEC: lambdaEc,
      finite: false,
      method,
      epsSec: sim.epsSec,
      epsCor: sim.epsCor,
      fEC: sim.fEC,
    },
  };
};

const evaluateFinite = (
  sim: DecoySimParams,
  free: DecoyFreeParams,
  repetition: number,
  method: BoundMethod
): DecoyBb84Result => {
  const { intensities, probs, pX } = free;
  const { nX, nZ, mX, mZ } = asymptoticSimulation(sim, free);
  const nXSum = nX.reduce((a, b) => a + b, 0);
  const mXSum = mX.reduce((a, b) => a + b, 0);

  const nxBounds = addFluctuation(nX, intensities, probs, sim.epsSec, method);
  const nzBounds = addFluctuation(nZ, intensities, probs, sim.epsSec, method);
  const mzBounds = addFluctuation(mZ, intensities, probs, sim.epsSec, method);

  const tau0 = tauN(intensities, probs, 0);
  const tau1 = tauN(intensities, probs, 1);
  const [mu1, mu2, mu3] = intensities;
  const alpha = (mu2 ** 2 - mu3 ** 2) / (mu1 ** 2 || MIN_VALUE);

  const s_x0 = subplus(
    (tau0 * (mu2 * nxBounds.lower[2] - mu3 * nxBounds.upper[1])) / (mu2 - mu3 || MIN_VALUE)
  );
  const s_z0 = subplus(
    (tau0 * (mu2 * nzBounds.lower[2] - mu3 * nzBounds.upper[1])) / (mu2 - mu3 || MIN_VALUE)
  );
  const s_x1 = subplus(
    (tau1 * mu1 * (nxBounds.lower[1] - nxBounds.upper[2] - alpha * (nxBounds.upper[0] - s_x0 / (tau0 || MIN_VALUE)))) /
      (mu1 * (mu2 - mu3) - mu2 ** 2 + mu3 ** 2 || MIN_VALUE)
  );
  const s_z1 = subplus(
    (tau1 * mu1 * (nzBounds.lower[1] - nzBounds.upper[2] - alpha * (nzBounds.upper[0] - s_z0 / (tau0 || MIN_VALUE)))) /
      (mu1 * (mu2 - mu3) - mu2 ** 2 + mu3 ** 2 || MIN_VALUE)
  );

  const v_z1 = (tau1 * (mzBounds.upper[1] - mzBounds.lower[2])) / (mu2 - mu3 || MIN_VALUE);
  const phi_x = Math.min(0.5, subplus(v_z1) / subplus(s_z1));

  const Qx = nXSum > 0 ? mXSum / nXSum : 0;
  const lambdaEc = nXSum * leakEc(Qx, sim.fEC);
  const penalty = 6 * Math.log2(21 / sim.epsSec) + Math.log2(2 / sim.epsCor);
  const secret = Math.floor(s_x0 + s_x1 - s_x1 * h2(phi_x) - lambdaEc - penalty);
  const perPulse = Math.max(0, secret) / (sim.nSignals === Infinity ? 1e20 : sim.nSignals);
  const rate = Math.max(0, perPulse * repetition);

  return {
    rate,
    params: {
      intensities,
      probs,
      pX,
      s_x0,
      s_x1,
      s_z1,
      phi_x,
      Qx,
      n_x: nXSum,
      lambdaEC: lambdaEc,
      finite: true,
      method,
      epsSec: sim.epsSec,
      epsCor: sim.epsCor,
      fEC: sim.fEC,
    },
  };
};

const evaluateDecoy = (
  sim: DecoySimParams,
  free: DecoyFreeParams,
  repetition: number,
  options: DecoyBb84Options,
  method: BoundMethod
) => {
  return options.finite
    ? evaluateFinite(sim, free, repetition, method)
    : evaluateAsymptotic(sim, free, repetition, method);
};

const deriveSimParams = (
  edge: UIEdge,
  nodeU: UINode,
  nodeV: UINode,
  options: DecoyBb84Options
): { sim: DecoySimParams; repetition: number } => {
  const lossDb = totalOpticalLossDb(edge, nodeU, nodeV);
  const etaCh = Math.pow(10, -lossDb / 10);
  const etaDet = Math.max(MIN_VALUE, (nodeU.detectorEfficiency + nodeV.detectorEfficiency) / 2);
  const pDark = Math.max(MIN_VALUE, (nodeU.detectorDarkCount + nodeV.detectorDarkCount) / 2);
  const eMis = options.misalignment ?? DEFAULT_MISALIGNMENT;
  const fEC = options.fEC ?? DEFAULT_F_EC;
  const epsSec = options.epsSec ?? DEFAULT_EPS_SEC;
  const epsCor = options.epsCor ?? DEFAULT_EPS_COR;
  const nSignals = options.nSignals ?? DEFAULT_N_SIGNALS;
  const repetition = Math.sqrt(
    Math.max(nodeU.sourceRepetitionRate, MIN_VALUE) *
      Math.max(nodeV.sourceRepetitionRate, MIN_VALUE)
  );

  return {
    sim: { epsSec, epsCor, nSignals, etaCh, fEC, pDark, etaDet, eMis },
    repetition,
  };
};

const choosePXGrid = (etaCh: number) => {
  if (etaCh < 1e-4) return [0.9, 0.92, 0.94];
  if (etaCh < 5e-4) return [0.86, 0.9, 0.92];
  if (etaCh < 1e-3) return [0.84, 0.88, 0.9];
  return PX_GRID;
};

const optimiseFreeParams = (
  sim: DecoySimParams,
  repetition: number,
  options: DecoyBb84Options,
  method: BoundMethod
): DecoyBb84Result => {
  const pxGrid = options.dynamicBasis ? choosePXGrid(sim.etaCh) : PX_GRID;
  let best: DecoyBb84Result | null = null;
  for (const mu1 of MU1_GRID) {
    for (const mu2 of MU2_GRID) {
      for (const mu3 of MU3_GRID) {
        if (!(mu1 > mu2 + mu3 && mu2 > mu3 && mu3 >= 0)) continue;
        for (const p1 of P1_GRID) {
          for (const p2 of P2_GRID) {
            const p3 = 1 - p1 - p2;
            if (p3 <= 0) continue;
            const probs: [number, number, number] = [p1, p2, p3];
            for (const pX of pxGrid) {
              const free: DecoyFreeParams = { intensities: [mu1, mu2, mu3], probs, pX };
              const current = evaluateDecoy(sim, free, repetition, options, method);
              if (!best || current.rate > best.rate) {
                best = current;
              }
            }
          }
        }
      }
    }
  }
  return best ?? { rate: 0 };
};

export function computeDecoyBb84PerLink(
  edge: UIEdge,
  nodeU?: UINode | null,
  nodeV?: UINode | null,
  options: DecoyBb84Options = {}
) {
  const detailed = computeDecoyBb84Detailed(edge, nodeU, nodeV, options);
  return detailed.rate;
}

export function computeDecoyBb84Detailed(
  edge: UIEdge,
  nodeU?: UINode | null,
  nodeV?: UINode | null,
  options: DecoyBb84Options = {}
): DecoyBb84Result {
  if (!nodeU || !nodeV) return { rate: 0 };
  if (nodeU.trust !== "T" || nodeV.trust !== "T") return { rate: 0 };

  const leakageModel = options.leakageModel ?? "fixed";
  const boundMethod: BoundMethod = options.boundMethod ?? "hoeffding";
  const { sim, repetition } = deriveSimParams(edge, nodeU, nodeV, options);

  const manual = options.manual;
  const cacheKey = manual
    ? null
    : [
        options.finite ? "F" : "A",
        boundMethod,
        roundKey(sim.etaCh),
        roundKey(sim.etaDet),
        roundKey(sim.pDark, 8),
        roundKey(sim.eMis, 6),
        roundKey(repetition, 2),
        leakageModel,
        options.dynamicBasis ? "dyn" : "fix",
      ].join("|");

  if (cacheKey && cache.has(cacheKey)) {
    return cache.get(cacheKey)!;
  }

  if (manual) {
    const probsSum = manual.probs.reduce((a, b) => a + b, 0);
    const intensities: [number, number, number] = [
      manual.intensities[0],
      manual.intensities[1],
      manual.intensities[2],
    ];
    const probs: [number, number, number] = [
      manual.probs[0] / probsSum,
      manual.probs[1] / probsSum,
      manual.probs[2] / probsSum,
    ];
    const free: DecoyFreeParams = { intensities, probs, pX: manual.pX };
    const adjustedSim =
      leakageModel === "shannonPlus"
        ? { ...sim, fEC: DEFAULT_F_EC + 0.16 * (1 - Math.exp(-5 * 0.01)) }
        : sim;
    const result = evaluateDecoy(adjustedSim, free, repetition, options, boundMethod);
    if (cacheKey) cache.set(cacheKey, result);
    return result;
  }

  const adjustedSim =
    leakageModel === "shannonPlus"
      ? { ...sim, fEC: DEFAULT_F_EC + 0.16 * (1 - Math.exp(-5 * 0.01)) }
      : sim;
  const result = optimiseFreeParams(adjustedSim, repetition, options, boundMethod);
  if (cacheKey) cache.set(cacheKey, result);
  return result;
}
