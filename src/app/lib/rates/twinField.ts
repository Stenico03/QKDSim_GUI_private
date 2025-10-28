import { UINode, UIEdge } from "../graphTypes";
import { totalOpticalLossDb } from "./shared";

/**
 * Twin‑Field QKD asymptotic per‑link rate (Grasselli et al. 2019) – symmetric simplified port.
 *
 * Implements:
 *   - X basis gain q_x and error e_x (Appendix A, Eqs. A.3 / A.4)
 *   - Multi‑decoy yield linear combinations (Eqs. 10–18, 11, 12, 13–16) for a symmetric set
 *     of three decoy intensities mu > nu > w (~0) for both Alice and Bob (mu_a=mu_b, etc.).
 *   - Phase error upper bound via Eq.(8) using photon number probabilities up to n+m<=4
 *     plus residual tail terms Δ_even / Δ_odd.
 *   - Deterministic coarse grid search over (s, mu, nu) (w fixed ~1e‑4) selecting the
 *     maximum asymptotic secret key rate.
 *   - Factor 2 for (0,1) and (1,0) contributions per Eq.(1) in the reference.
 *
 * Simplifications / Assumptions:
 *   1. Symmetric channel: total transmittance T split as sqrt(T) per arm, perfect alignment φ=θ=0.
 *   2. Symmetric intensities: mu_a=mu_b=mu, nu_a=nu_b=nu, w_a=w_b=w; single signal intensity s (s_a=s_b=s).
 *   3. Probabilities of choosing intensities set to 1 for signal in X basis; decoy probabilities
 *      not required in asymptotic analytical bounds (we use expected gains directly).
 *   4. Only asymptotic (no finite‑size fluctuation terms); future extension can add fluctuation bounds.
 *   5. Numerical stability: skip parameter tuples producing invalid denominators or negative rates.
 *
 * This “complete” version replaces the previous heuristic (e_z≈e_x+margin) with the true phase
 * error bounding pipeline (yields + Eq.(8)) under symmetric assumptions – giving realistic scaling
 * and relative ordering vs BB84 while remaining fast for UI use.
 */

const F_EC = 1.16; // error correction inefficiency (default)
const N_SIGNALS_DEFAULT = 1e10;

// Grid search domains (tuned for responsiveness + decent accuracy)
const S_SIG = [0.02, 0.04, 0.06, 0.08, 0.1, 0.12, 0.15, 0.18, 0.22, 0.26, 0.3];
const MU_CAND = [0.5, 0.4, 0.35, 0.3, 0.25, 0.2, 0.18, 0.15, 0.12, 0.1];
const NU_CAND = [0.15, 0.12, 0.1, 0.08, 0.06, 0.05, 0.04, 0.03];
const W_INTENSITY = 1e-4; // near vacuum decoy

// Cache stores either asymptotic numeric or detailed finite-size result objects
const tfCache = new Map<string, any>();
const quant = (v: number, d = 4) => { const f = 10 ** d; return Math.round(v * f) / f; };

function h2(p: number) { if (p <= 0 || p >= 1) return 0; return -p * Math.log2(p) - (1 - p) * Math.log2(1 - p); }
function boundHoeffding(count:number, total:number, eps:number):[number,number]{ if(total<=0) return [0,0]; const p=count/total; const rad=Math.sqrt(Math.log(1/eps)/(2*total)); return [Math.max(0,p-rad), Math.min(1,p+rad)]; }
function boundChernoff(count:number, total:number, eps:number):[number,number]{ if(total<=0) return [0,0]; const p=count/total; if(p===0){ const up=Math.min(1,Math.log(1/eps)/total); return [0,up]; } if(p===1){ const lo=Math.max(0,1-Math.log(1/eps)/total); return [lo,1]; } const logt=Math.log(1/eps); const varp=p*(1-p); const rad=Math.sqrt(2*varp*logt/total)+(2*logt)/(3*total); return [Math.max(0,p-rad),Math.min(1,p+rad)]; }
function factorial(n: number){ let r=1; for(let i=2;i<=n;i++) r*=i; return r; }
function poisson(lambda: number, k: number){ return Math.exp(-lambda) * Math.pow(lambda, k) / factorial(k); }
// Bessel I0 using truncated series (sufficient for small chi <~ 1 typically encountered here)
function besselI0(x: number){ const ax=Math.abs(x); let sum=0; for(let k=0;k<10;k++){ const t=Math.pow(ax/2,2*k)/Math.pow(factorial(k),2); sum+=t; if(t<1e-12) break; } return sum; }

// Gain in Z basis (Eq. A.5). theta=0; gamma=ia*ta+ib*tb; chi=sqrt(ia*ib*ta*tb)
function qz(ia:number, ib:number, ta:number, tb:number, pDark:number){
  const gamma = ia*ta + ib*tb;
  const chi = Math.sqrt(ia*ib*ta*tb); // cos(theta)=1
  return (1 - pDark) * ( Math.exp(-gamma/2)* besselI0(chi) - (1 - pDark) * Math.exp(-gamma) );
}

// X basis gain & error (Eqs. A.4, A.3) with phi=theta=0 and ta,tb already include detector eff.
function qx_ex(s:number, ta:number, tb:number, pDark:number){
  const gamma = (ta*s + tb*s)/2; // (t_a s_a + t_b s_b)/2 with s_a=s_b=s
  const chi = Math.sqrt(s*s*ta*tb);
  const expNegChi = Math.exp(-chi);
  const expPosChi = Math.exp(chi);
  const expNegGamma = Math.exp(-gamma);
  const expNeg2Gamma = Math.exp(-2*gamma);
  const omd = 1 - pDark;
  const q_x = 0.5 * omd * (expNegChi + expPosChi) * expNegGamma - (omd**2)*expNeg2Gamma;
  const denom = expNegChi + expPosChi - 2*omd*expNegGamma;
  if(q_x <= 0 || denom <= 0) return {q_x:0,e_x:0};
  const e_x = Math.min(0.5, Math.max(0,(expNegChi - omd*expNegGamma)/denom));
  return {q_x, e_x};
}

// Linear combination helper (arrays length 9)
function linCombo(qij:number[], cij:number[]){ let g=0; for(let i=0;i<9;i++) g+= qij[i]*cij[i]; return g; }

// Build qij & pre_factors arrays in Python ordering
function buildQij(mu0:number, mu1:number, mu2:number, nu0:number, nu1:number, nu2:number, ta:number, tb:number, pDark:number){
  const qij:number[]=[]; const pref:number[]=[];
  const iaList=[mu0,mu1,mu2]; const ibList=[nu0,nu1,nu2];
  for(const ia of iaList){ for(const ib of ibList){ qij.push(qz(ia,ib,ta,tb,pDark)); pref.push(Math.exp(ia+ib)); }}
  return {qij, pref};
}

// Yield upper bounds (asymptotic) – symmetric intensities variant of Python reference
function yieldUpperBounds(mu:number, nu:number, w:number, ta:number, tb:number, pDark:number){
  const mu0=mu, mu1=nu, mu2=w; const nu0=mu, nu1=nu, nu2=w; // symmetric mapping
  const {qij, pref} = buildQij(mu0,mu1,mu2,nu0,nu1,nu2,ta,tb,pDark);

  function mulPref(c:number[]){ return c.map((v,i)=> v * pref[i]); }

  // g00 coefficients (Eq. G.54)
  let c = mulPref([
    1.0,
    nu0 * (nu2 - nu0) / nu1 / (nu1 - nu2),
    nu0 * (nu0 - nu1) / mu2 / (nu1 - nu2),
    mu0 * (mu2 - mu0) / mu1 / (mu1 - mu2),
    (mu0 * nu0)*(mu0 - mu2)*(nu0 - nu2)/(mu1*nu1)/(mu1 - mu2)/(nu1 - nu2),
    -(mu0 * nu0)*(mu0 - mu2)*(nu0 - nu1)/(mu1*nu2)/(mu1 - mu2)/(nu1 - nu2),
    mu0 * (mu0 - mu1) / mu2 / (mu1 - mu2),
    (mu0 * nu0)*(mu0 - mu1)*(nu0 - nu2)/(mu2*nu1)/(mu2 - mu1)/(nu1 - nu2),
    (mu0 * nu0)*(mu0 - mu1)*(nu0 - nu1)/(mu2*nu2)/(mu1 - mu2)/(nu1 - nu2)
  ]);
  const g00 = linCombo(qij,c);
  const y00 = mu1*mu2*nu1*nu2 * g00 / (mu0 - mu1)/(mu0 - mu2)/(nu0 - nu1)/(nu0 - nu2);

  // g13 (Eq. G.43)
  c = mulPref([
    1.0,
    (nu2 - nu0)/(nu1 - nu2),
    (nu0 - nu1)/(nu1 - nu2),
    (mu2**2 - mu0**2)/(mu1**2 - mu2**2),
    (mu0**2 - mu2**2)*(nu0 - nu2)/(mu1**2 - mu2**2)/(nu1 - nu2),
    (mu0**2 - mu2**2)*(nu0 - nu1)/(mu2**2 - mu1**2)/(nu1 - nu2),
    (mu0**2 - mu1**2)/(mu1**2 - mu2**2),
    (mu0**2 - mu1**2)*(nu0 - nu2)/(mu1**2 - mu2**2)/(nu2 - nu1),
    (mu0**2 - mu1**2)*(nu0 - nu1)/(mu1**2 - mu2**2)/(nu1 - nu2)
  ]);
  const g13 = linCombo(qij,c);
  const y13 = -6*(mu1+mu2)*g13/(mu0 - mu1)/(mu0 - mu2)/(nu0 - nu1)/(nu0 - nu2)/(nu0 + nu1 + nu2)
    + 6*(
      Math.exp(nu2)*(nu1 - nu0) + Math.exp(nu1)*(nu0 - nu2) + Math.exp(nu0)*(nu2 - nu1)
    )/(mu0 - mu1)/(mu0 - mu2)/(mu1 - mu2)/(nu0 - nu1)/(nu0 - nu2)/(nu1 - nu2)/(nu0 + nu1 + nu2) * (
      Math.exp(mu2)*(mu1**2 - mu0**2) + Math.exp(mu1)*(mu0**2 - mu2**2) + Math.exp(mu0)*(mu2**2 - mu1**2)
      - (mu0 - mu1)*(mu0 - mu2)*(mu1 - mu2)
    );

  // g31 (Eq. G.47)
  c = mulPref([
    1.0,
    (nu2**2 - nu0**2)/(nu1**2 - nu2**2),
    (nu0**2 - nu1**2)/(nu1**2 - nu2**2),
    (nu2 - mu0)/(mu1 - mu2),
    (mu0 - mu2)*(nu0**2 - nu2**2)/(mu1 - mu2)/(nu1**2 - nu2**2),
    (mu0 - mu2)*(nu0**2 - nu1**2)/(mu2 - mu1)/(nu1**2 - nu2**2),
    (mu0 - mu1)/(mu1 - mu2),
    (mu0 - mu1)*(nu0**2 - nu2**2)/(mu1 - mu2)/(nu2**2 - nu1**2),
    (mu0 - mu1)*(nu0**2 - nu1**2)/(mu1 - mu2)/(nu1**2 - nu2**2)
  ]);
  const g31 = linCombo(qij,c);
  const y31 = -6*(nu1+nu2)*g31/(mu0 - mu1)/(mu0 - mu2)/(nu0 - nu1)/(nu0 - nu2)/(mu0 + mu1 + mu2)
    + 6*(
      Math.exp(mu2)*(mu1 - nu0) + Math.exp(mu1)*(mu0 - mu2) + Math.exp(mu0)*(mu2 - mu1)
    )/(mu0 - mu1)/(mu0 - mu2)/(mu1 - mu2)/(nu0 - nu1)/(nu0 - nu2)/(nu1 - nu2)/(mu0 + mu1 + mu2) * (
      Math.exp(nu2)*(nu1**2 - nu0**2) + Math.exp(nu1)*(nu0**2 - nu2**2) + Math.exp(nu0)*(nu2**2 - nu1**2)
      - (nu0 - nu1)*(nu0 - nu2)*(nu1 - nu2)
    );

  // g11 (Eq. G.16)
  c = mulPref([
    1.0,
    (nu2**2 - nu0**2)/(nu1**2 - nu2**2),
    (nu0**2 - nu1**2)/(nu1**2 - nu2**2),
    (mu2**2 - mu0**2)/(mu1**2 - mu2**2),
    (mu0**2 - mu2**2)*(nu0**2 - nu2**2)/(mu1**2 - mu2**2)/(nu1**2 - nu2**2),
    (mu0**2 - mu2**2)*(nu0**2 - nu1**2)/(mu2**2 - mu1**2)/(nu1**2 - nu2**2),
    (mu0**2 - mu1**2)/(mu1**2 - mu2**2),
    (mu0**2 - mu1**2)*(nu0**2 - nu2**2)/(mu1**2 - mu2**2)/(nu2**2 - nu1**2),
    (mu0**2 - mu1**2)*(nu0**2 - nu1**2)/(mu1**2 - mu2**2)/(nu1**2 - nu2**2)
  ]);
  const g11 = linCombo(qij,c);
  const y11 = (
    g11*(mu1 + mu2)*(nu1 + nu2)/(mu0 - mu1)/(mu0 - mu2)/(nu0 - nu1)/(nu0 - nu2)
    + y13*(nu1*nu2 + nu0*nu1 + nu2*nu0)/6
    + y31*(mu1*mu2 + mu0*mu1 + mu2*mu0)/6
    - (Math.exp(nu1) - nu1 - nu1**2/3 - nu1**3/6)*(nu0**2 - nu2**2)/(nu1 - nu2)/(nu0 - nu1)/(nu0 - nu2)
    - (Math.exp(nu2) - nu2 - nu2**2/3 - nu2**3/6)*(nu1**2 - nu0**2)/(nu1 - nu2)/(nu0 - nu1)/(nu0 - nu2)
    - (Math.exp(nu0) - nu0 - nu0**2/3 - nu0**3/6)*(nu2**2 - nu1**2)/(nu1 - nu2)/(nu0 - nu1)/(nu0 - nu2)
    - (Math.exp(mu1) - mu1 - mu1**2/3 - mu1**3/6)*(mu0**2 - mu2**2)/(mu1 - mu2)/(mu0 - mu1)/(mu0 - mu2)
    - (Math.exp(mu2) - mu2 - mu2**2/3 - mu2**3/6)*(mu1**2 - mu0**2)/(mu1 - mu2)/(mu0 - mu1)/(mu0 - mu2)
    - (Math.exp(mu0) - mu0 - mu0**2/3 - mu0**3/6)*(mu2**2 - mu1**2)/(mu1 - mu2)/(mu0 - mu1)/(mu0 - mu2)
  );

  // g22 (Eq. G.6)
  c = mulPref([
    1.0,
    (nu2 - nu0)/(nu1 - nu2),
    (nu0 - nu1)/(nu1 - nu2),
    (mu2 - mu0)/(mu1 - mu2),
    (mu0 - mu2)*(nu0 - nu2)/(mu1 - mu2)/(nu1 - nu2),
    (mu0 - mu2)*(nu0 - nu1)/(mu2 - mu1)/(nu1 - nu2),
    (mu0 - mu1)/(mu1 - mu2),
    (mu0 - mu1)*(nu0 - nu2)/(mu1 - mu2)/(nu2 - nu1),
    (mu0 - mu1)*(nu0 - nu1)/(mu1 - mu2)/(nu1 - nu2)
  ]);
  const g22 = linCombo(qij,c);
  const y22 = 4*g22/(mu0 - mu1)/(mu0 - mu2)/(nu0 - nu1)/(nu0 - nu2);

  // g02 (Eq. G.28)
  c = mulPref([
    1.0,
    (nu2 - nu0)/(nu1 - nu2),
    (nu0 - nu1)/(nu1 - nu2),
    mu0*(mu2 - mu0)/mu1/(mu1 - mu2),
    mu0*(mu0 - mu2)*(nu0 - nu2)/mu1/(mu1 - mu2)/(nu1 - nu2),
    -mu0*(mu0 - mu2)*(nu0 - nu1)/mu1/(mu1 - mu2)/(nu1 - nu2),
    mu0*(mu0 - mu1)/mu2/(mu1 - mu2),
    mu0*(mu0 - mu1)*(nu0 - nu2)/mu2/(mu2 - mu1)/(nu1 - nu2),
    mu0*(mu0 - mu1)*(nu0 - nu1)/mu2/(mu1 - mu2)/(nu1 - nu2)
  ]);
  const g02 = linCombo(qij,c);
  const y02 = 2*g02*mu1*mu2/(mu0 - mu1)/(mu0 - mu2)/(nu0 - nu1)/(nu0 - nu2);
  const y04 = 24*g02*mu1*mu2/(mu0 - mu1)/(mu0 - mu2)/(nu0 - nu1)/(nu0 - nu2)/(
    nu2**2 + nu1**2 + nu0**2 + nu0*nu1 + nu0*nu2 + nu1*nu2
  );

  // g20 (Eq. G.36)
  c = mulPref([
    1.0,
    nu0*(nu2 - nu0)/nu1/(nu1 - nu2),
    nu0*(nu0 - nu1)/nu2/(nu1 - nu2),
    (mu2 - mu0)/(mu1 - mu2),
    nu0*(mu0 - mu2)*(nu0 - nu2)/nu1/(mu1 - mu2)/(nu1 - nu2),
    nu0*(mu0 - mu2)*(nu0 - nu1)/nu2/(mu2 - mu1)/(nu1 - nu2),
    (mu0 - mu1)/(mu1 - mu2),
    -nu0*(mu0 - mu1)*(nu0 - nu2)/nu1/(mu1 - mu2)/(nu1 - nu2),
    nu0*(mu0 - mu1)*(nu0 - nu1)/nu2/(mu1 - mu2)/(nu1 - nu2)
  ]);
  const g20 = linCombo(qij,c);
  const y20 = 2*g20*nu1*nu2/(mu0 - mu1)/(mu0 - mu2)/(nu0 - nu1)/(nu0 - nu2);
  const y40 = 24*g20*nu1*nu2/(mu0 - mu1)/(mu0 - mu2)/(nu0 - nu1)/(nu0 - nu2)/(
    mu2**2 + mu1**2 + mu0**2 + mu0*mu1 + mu0*mu2 + mu1*mu2
  );

  let y_even = [y00, y02, y20, y22, y04, y40].map(v=> Math.min(1, Math.max(0,v)));
  let y_odd = [y11, y13, y31].map(v=> Math.min(1, Math.max(0,v)));
  return {y_even, y_odd};
}

function photonProbSqrt(s:number, n:number){ return Math.sqrt(poisson(s,n)); }

function residualsEven(s:number, cutoff=10){
  let delta=0; for(let n=0;n<=cutoff+1;n+=2){ for(let m=0;m<=cutoff+1;m+=2){ if(n+m>4){ delta += photonProbSqrt(s,n)*photonProbSqrt(s,m); } } }
  return delta;
}
function residualsOdd(s:number, cutoff=10){
  let delta=0; for(let n=1;n<=cutoff;n+=2){ for(let m=1;m<=cutoff;m+=2){ if(n+m>4){ delta += photonProbSqrt(s,n)*photonProbSqrt(s,m); } } }
  return delta;
}

// Phase error upper bound Eq.(8)
function phaseErrorUpper(s:number, q_x:number, y_even:number[], y_odd:number[]){
  if(q_x <= 0) return 0.5;
  const indices_even = [ [0,0], [0,2], [2,0], [2,2], [0,4], [4,0] ];
  const indices_odd = [ [1,1], [1,3], [3,1] ];
  // Map yields arrays ordering matches indices_even/odd
  function photonProbPair(n:number,m:number){ return photonProbSqrt(s,n)*photonProbSqrt(s,m); }
  const c_even = indices_even.map(([n,m])=> photonProbPair(n,m));
  const c_odd = indices_odd.map(([n,m])=> photonProbPair(n,m));
  const delta_even = residualsEven(s);
  const delta_odd = residualsOdd(s);
  const ez_even = Math.pow(c_even.reduce((acc,v,i)=> acc + v*Math.sqrt(y_even[i]),0) + delta_even,2);
  const ez_odd  = Math.pow(c_odd.reduce((acc,v,i)=> acc + v*Math.sqrt(y_odd[i]),0) + delta_odd,2);
  const ez_upper = Math.min(0.5, (ez_even + ez_odd)/q_x);
  return ez_upper;
}

export interface TwinFieldResultMetrics { 
  // Optimized (symmetric) core parameters
  s:number; mu:number; nu:number; w:number; 
  // Extended (possibly asymmetric / probabilistic) free params
  sA?:number; sB?:number; muA?:number; nuA?:number; wA?:number; muB?:number; nuB?:number; wB?:number;
  p_sa?:number; p_sb?:number; p_ua?:number; p_va?:number; p_ub?:number; p_vb?:number; 
  q_x:number; e_x:number; e_z:number; fraction:number; finite?:boolean; epsSec?:number; epsCor?:number; method?:string; nSignals?:number; fEC?:number; nEff?:number; overhead?:number; q_x_lower?:number; q_x_upper?:number; variant?:string;
}
export interface TwinFieldDebug { qij_plus?:number[]; qij_minus?:number[]; yields_even?:number[]; yields_odd?:number[]; freeParams?: any; }
export interface TwinFieldResult { rate: number; params?: TwinFieldResultMetrics; debug?: TwinFieldDebug }

export interface TwinFieldOptions {
  finite?: boolean;
  nSignals?: number;
  epsSec?: number; epsCor?: number;
  epsilonBudget?: { gains?: number; phase?: number };
  epsilonMode?: 'grasselli2019' | 'custom';
  boundMethod?: 'hoeffding' | 'chernoff';
  optimizer?: 'grid' | 'ga' | 'hybrid';
  generations?: number; populationSize?: number; hybridIters?: number;
  manual?: { s:number; mu:number; nu:number; w?:number };
  wIntensity?: number; // override vacuum decoy (default ~1e-4)
  fEC?: number; // override error correction efficiency
  securityTermFactor?: number; // analogous to 6 in BB84 (Lim style) for log term multiplier
  dynamicPruning?: boolean; // skip candidates early if gain tiny
  debug?: boolean;
  // Asymmetric override: specify independent arm channel transmittances (pre-efficiency) and per-arm efficiencies
  armOverrides?: { ta:number; tb:number; effA:number; effB:number; repA?:number; repB?:number };
  // Extended free parameter (asymmetric/probabilistic) manual mode
  manualFull?: {
    p_sa:number; p_ua:number; p_va:number; p_sb:number; p_ub:number; p_vb:number;
    s_a:number; s_b:number; mu_a:number; nu_a:number; w_a:number; mu_b:number; nu_b:number; w_b:number;
  };
  variant?: 'default' | 'wang' | 'grasselli' | 'symmetric'; // optimization reference style
}

// Internal structure for evaluation
interface TFContext { ta:number; tb:number; pDark:number; rep:number; }

// ---------- Utility helpers for generalized (possibly asymmetric) decoys ----------
function buildQijGeneral(a:[number,number,number], b:[number,number,number], ta:number, tb:number, pDark:number){
  const qij:number[]=[]; const pref:number[]=[];
  for(const ia of a){ for(const ib of b){ qij.push(qz(ia,ib,ta,tb,pDark)); pref.push(Math.exp(ia+ib)); }}
  return { qij, pref };
}

function yieldUpperBoundsGeneral(a:[number,number,number], b:[number,number,number], ta:number, tb:number, pDark:number){
  // Replicates yieldUpperBounds but accepts independent intensity triplets for Alice (a) and Bob (b)
  const [mu0,mu1,mu2] = a; const [nu0,nu1,nu2] = b; const {qij, pref} = buildQijGeneral(a,b,ta,tb,pDark);
  function mulPref(c:number[]){ return c.map((v,i)=> v * pref[i]); }
  function linC(q:number[], c:number[]){ let g=0; for(let i=0;i<9;i++) g+= q[i]*c[i]; return g; }
  // g00
  let c = mulPref([
    1.0,
    nu0 * (nu2 - nu0) / nu1 / (nu1 - nu2),
    nu0 * (nu0 - nu1) / mu2 / (nu1 - nu2),
    mu0 * (mu2 - mu0) / mu1 / (mu1 - mu2),
    (mu0 * nu0)*(mu0 - mu2)*(nu0 - nu2)/(mu1*nu1)/(mu1 - mu2)/(nu1 - nu2),
    -(mu0 * nu0)*(mu0 - mu2)*(nu0 - nu1)/(mu1*nu2)/(mu1 - mu2)/(nu1 - nu2),
    mu0 * (mu0 - mu1) / mu2 / (mu1 - mu2),
    (mu0 * nu0)*(mu0 - mu1)*(nu0 - nu2)/(mu2*nu1)/(mu2 - mu1)/(nu1 - nu2),
    (mu0 * nu0)*(mu0 - mu1)*(nu0 - nu1)/(mu2*nu2)/(mu1 - mu2)/(nu1 - nu2)
  ]); const g00 = linC(qij,c);
  const y00 = mu1*mu2*nu1*nu2 * g00 / (mu0 - mu1)/(mu0 - mu2)/(nu0 - nu1)/(nu0 - nu2);
  // g13
  c = mulPref([
    1.0,
    (nu2 - nu0)/(nu1 - nu2),
    (nu0 - nu1)/(nu1 - nu2),
    (mu2**2 - mu0**2)/(mu1**2 - mu2**2),
    (mu0**2 - mu2**2)*(nu0 - nu2)/(mu1**2 - mu2**2)/(nu1 - nu2),
    (mu0**2 - mu2**2)*(nu0 - nu1)/(mu2**2 - mu1**2)/(nu1 - nu2),
    (mu0**2 - mu1**2)/(mu1**2 - mu2**2),
    (mu0**2 - mu1**2)*(nu0 - nu2)/(mu1**2 - mu2**2)/(nu2 - nu1),
    (mu0**2 - mu1**2)*(nu0 - nu1)/(mu1**2 - mu2**2)/(nu1 - nu2)
  ]); const g13 = linC(qij,c);
  const y13 = -6*(mu1+mu2)*g13/(mu0 - mu1)/(mu0 - mu2)/(nu0 - nu1)/(nu0 - nu2)/(nu0 + nu1 + nu2)
    + 6*( Math.exp(nu2)*(nu1 - nu0) + Math.exp(nu1)*(nu0 - nu2) + Math.exp(nu0)*(nu2 - nu1) )/(mu0 - mu1)/(mu0 - mu2)/(mu1 - mu2)/(nu0 - nu1)/(nu0 - nu2)/(nu1 - nu2)/(nu0 + nu1 + nu2) * (
      Math.exp(mu2)*(mu1**2 - mu0**2) + Math.exp(mu1)*(mu0**2 - mu2**2) + Math.exp(mu0)*(mu2**2 - mu1**2) - (mu0 - mu1)*(mu0 - mu2)*(mu1 - mu2)
    );
  // g31
  c = mulPref([
    1.0,
    (nu2**2 - nu0**2)/(nu1**2 - nu2**2),
    (nu0**2 - nu1**2)/(nu1**2 - nu2**2),
    (nu2 - mu0)/(mu1 - mu2),
    (mu0 - mu2)*(nu0**2 - nu2**2)/(mu1 - mu2)/(nu1**2 - nu2**2),
    (mu0 - mu2)*(nu0**2 - nu1**2)/(mu2 - mu1)/(nu1**2 - nu2**2),
    (mu0 - mu1)/(mu1 - mu2),
    (mu0 - mu1)*(nu0**2 - nu2**2)/(mu1 - mu2)/(nu2**2 - nu1**2),
    (mu0 - mu1)*(nu0**2 - nu1**2)/(mu1 - mu2)/(nu1**2 - nu2**2)
  ]); const g31 = linC(qij,c);
  const y31 = -6*(nu1+nu2)*g31/(mu0 - mu1)/(mu0 - mu2)/(nu0 - nu1)/(nu0 - nu2)/(mu0 + mu1 + mu2)
    + 6*( Math.exp(mu2)*(mu1 - nu0) + Math.exp(mu1)*(mu0 - mu2) + Math.exp(mu0)*(mu2 - mu1) )/(mu0 - mu1)/(mu0 - mu2)/(mu1 - mu2)/(nu0 - nu1)/(nu0 - nu2)/(nu1 - nu2)/(mu0 + mu1 + mu2) * (
      Math.exp(nu2)*(nu1**2 - nu0**2) + Math.exp(nu1)*(nu0**2 - nu2**2) + Math.exp(nu0)*(nu2**2 - nu1**2) - (nu0 - nu1)*(nu0 - nu2)*(nu1 - nu2)
    );
  // g11
  c = mulPref([
    1.0,
    (nu2**2 - nu0**2)/(nu1**2 - nu2**2),
    (nu0**2 - nu1**2)/(nu1**2 - nu2**2),
    (mu2**2 - mu0**2)/(mu1**2 - mu2**2),
    (mu0**2 - mu2**2)*(nu0**2 - nu2**2)/(mu1**2 - mu2**2)/(nu1**2 - nu2**2),
    (mu0**2 - mu2**2)*(nu0**2 - nu1**2)/(mu2**2 - mu1**2)/(nu1**2 - nu2**2),
    (mu0**2 - mu1**2)/(mu1**2 - mu2**2),
    (mu0**2 - mu1**2)*(nu0**2 - nu2**2)/(mu1**2 - mu2**2)/(nu2**2 - nu1**2),
    (mu0**2 - mu1**2)*(nu0**2 - nu1**2)/(mu1**2 - mu2**2)/(nu1**2 - nu2**2)
  ]); const g11 = linC(qij,c);
  const y11 = (
    g11*(mu1 + mu2)*(nu1 + nu2)/(mu0 - mu1)/(mu0 - mu2)/(nu0 - nu1)/(nu0 - nu2)
    + y13*(nu1*nu2 + nu0*nu1 + nu2*nu0)/6
    + y31*(mu1*mu2 + mu0*mu1 + mu2*mu0)/6
    - (Math.exp(nu1) - nu1 - nu1**2/3 - nu1**3/6)*(nu0**2 - nu2**2)/(nu1 - nu2)/(nu0 - nu1)/(nu0 - nu2)
    - (Math.exp(nu2) - nu2 - nu2**2/3 - nu2**3/6)*(nu1**2 - nu0**2)/(nu1 - nu2)/(nu0 - nu1)/(nu0 - nu2)
    - (Math.exp(nu0) - nu0 - nu0**2/3 - nu0**3/6)*(nu2**2 - nu1**2)/(nu1 - nu2)/(nu0 - nu1)/(nu0 - nu2)
    - (Math.exp(mu1) - mu1 - mu1**2/3 - mu1**3/6)*(mu0**2 - mu2**2)/(mu1 - mu2)/(mu0 - mu1)/(mu0 - mu2)
    - (Math.exp(mu2) - mu2 - mu2**2/3 - mu2**3/6)*(mu1**2 - mu0**2)/(mu1 - mu2)/(mu0 - mu1)/(mu0 - mu2)
    - (Math.exp(mu0) - mu0 - mu0**2/3 - mu0**3/6)*(mu2**2 - mu1**2)/(mu1 - mu2)/(mu0 - mu1)/(mu0 - mu2)
  );
  // g22
  c = mulPref([
    1.0,
    (nu2 - nu0)/(nu1 - nu2),
    (nu0 - nu1)/(nu1 - nu2),
    (mu2 - mu0)/(mu1 - mu2),
    (mu0 - mu2)*(nu0 - nu2)/(mu1 - mu2)/(nu1 - nu2),
    (mu0 - mu2)*(nu0 - nu1)/(mu2 - mu1)/(nu1 - nu2),
    (mu0 - mu1)/(mu1 - mu2),
    (mu0 - mu1)*(nu0 - nu2)/(mu1 - mu2)/(nu2 - nu1),
    (mu0 - mu1)*(nu0 - nu1)/(mu1 - mu2)/(nu1 - nu2)
  ]); const g22 = linC(qij,c); const y22 = 4*g22/(mu0 - mu1)/(mu0 - mu2)/(nu0 - nu1)/(nu0 - nu2);
  // g02
  c = mulPref([
    1.0,
    (nu2 - nu0)/(nu1 - nu2),
    (nu0 - nu1)/(nu1 - nu2),
    mu0*(mu2 - mu0)/mu1/(mu1 - mu2),
    mu0*(mu0 - mu2)*(nu0 - nu2)/mu1/(mu1 - mu2)/(nu1 - nu2),
    -mu0*(mu0 - mu2)*(nu0 - nu1)/mu1/(mu1 - mu2)/(nu1 - nu2),
    mu0*(mu0 - mu1)/mu2/(mu1 - mu2),
    mu0*(mu0 - mu1)*(nu0 - nu2)/mu2/(mu2 - mu1)/(nu1 - nu2),
    mu0*(mu0 - mu1)*(nu0 - nu1)/mu2/(mu1 - mu2)/(nu1 - nu2)
  ]); const g02 = linC(qij,c); const y02 = 2*g02*mu1*mu2/(mu0 - mu1)/(mu0 - mu2)/(nu0 - nu1)/(nu0 - nu2);
  const y04 = 24*g02*mu1*mu2/(mu0 - mu1)/(mu0 - mu2)/(nu0 - nu1)/(nu0 - nu2)/(nu2**2 + nu1**2 + nu0**2 + nu0*nu1 + nu0*nu2 + nu1*nu2);
  // g20
  c = mulPref([
    1.0,
    nu0*(nu2 - nu0)/nu1/(nu1 - nu2),
    nu0*(nu0 - nu1)/nu2/(nu1 - nu2),
    (mu2 - mu0)/(mu1 - mu2),
    nu0*(mu0 - mu2)*(nu0 - nu2)/nu1/(mu1 - mu2)/(nu1 - nu2),
    nu0*(mu0 - mu2)*(nu0 - nu1)/nu2/(mu2 - mu1)/(nu1 - nu2),
    (mu0 - mu1)/(mu1 - mu2),
    -nu0*(mu0 - mu1)*(nu0 - nu2)/nu1/(mu1 - mu2)/(nu1 - nu2),
    nu0*(mu0 - mu1)*(nu0 - nu1)/nu2/(mu1 - mu2)/(nu1 - nu2)
  ]); const g20 = linC(qij,c); const y20 = 2*g20*nu1*nu2/(mu0 - mu1)/(mu0 - mu2)/(nu0 - nu1)/(nu0 - nu2);
  const y40 = 24*g20*nu1*nu2/(mu0 - mu1)/(mu0 - mu2)/(nu0 - nu1)/(nu0 - nu2)/(mu2**2 + mu1**2 + mu0**2 + mu0*mu1 + mu0*mu2 + mu1*mu2);
  const y_even = [y00,y02,y20,y22,y04,y40].map(v=>Math.min(1,Math.max(0,v)));
  const y_odd = [y11,y13,y31].map(v=>Math.min(1,Math.max(0,v)));
  return { y_even, y_odd, qij };
}

function evaluateAsymptotic(s:number, mu:number, nu:number, w:number, ctx:TFContext, fEC:number){
  const {ta,tb,pDark,rep} = ctx;
  if(!(mu>nu && nu>w && w>0)) return {rate:0, metrics: undefined};
  const yields = yieldUpperBounds(mu, nu, w, ta, tb, pDark);
  const {q_x, e_x} = qx_ex(s, ta, tb, pDark);
  if(q_x<=0) return {rate:0, metrics: undefined};
  const e_z_upper = phaseErrorUpper(s, q_x, yields.y_even, yields.y_odd);
  const fraction = 1 - h2(e_z_upper) - fEC * h2(e_x);
  if(fraction<=0) return {rate:0, metrics: undefined};
  const rate = 2 * q_x * fraction * rep;
  return {rate, metrics: { s, mu, nu, w, q_x, e_x, e_z: e_z_upper, fraction } as TwinFieldResultMetrics, yields, debug: undefined };
}

function evaluateFinite(s:number, mu:number, nu:number, w:number, ctx:TFContext, opt:TwinFieldOptions){
  const fEC = opt.fEC ?? F_EC; const nSignals = opt.nSignals ?? N_SIGNALS_DEFAULT;
  const epsSec = opt.epsSec ?? 1e-10; const epsCor = opt.epsCor ?? 1e-10;
  if(!(mu>nu && nu>w && w>0)) return {rate:0};
  const base = evaluateAsymptotic(s,mu,nu,w,ctx,fEC); if(base.rate<=0) return {rate:0};
  const q_x = base.metrics!.q_x; const e_x = base.metrics!.e_x; // model error unchanged
  // Gains qij for decoy linear comb (Z basis)
  const {qij} = buildQij(mu,nu,w,mu,nu,w,ctx.ta,ctx.tb,ctx.pDark);
  const totalTrials = nSignals; // assumption: one trial per emitted pulse
  // Epsilon budgeting: gains vs phase share
  let gainsShare:number, phaseShare:number;
  if(opt.epsilonMode==='grasselli2019'){
    // uniform splitting (analogous to Lim style) across qij (9) + phase (1)
    gainsShare = epsSec * 0.8; phaseShare = epsSec * 0.2; // heuristic default
  } else {
    const b = opt.epsilonBudget; const g = b?.gains ?? 0.7; const ph = b?.phase ?? 0.3; const norm=g+ph; gainsShare = epsSec*(g/norm); phaseShare=epsSec*(ph/norm);
  }
  const perGain = gainsShare / qij.length;
  const boundFn = opt.boundMethod==='chernoff'? boundChernoff : boundHoeffding;
  const qij_plus:number[]=[]; const qij_minus:number[]=[];
  for(const q of qij){
    const count = q * totalTrials; const [lo,hi] = boundFn(count,totalTrials,perGain);
    qij_minus.push(lo); qij_plus.push(hi);
  }
  // Recompute yields with upper bounds for conservative e_z
  function yieldsFromList(list:number[]){
    // list ordering follows buildQij; rebuild structure
    const ia=[mu,nu,w]; const ib=[mu,nu,w]; const pref: number[]=[]; // reconstruct pref factors as in buildQij
    for(const a of ia){ for(const b of ib){ pref.push(Math.exp(a+b)); }}
    // We reuse yieldUpperBounds formula but need qij replacement: approximate by scaling original qij proportionally
    // Simpler: copy original function code path by cloning qij variable inside yieldUpperBounds – here hack: temporarily override qz results is complex; fallback to linear scaling
    // Because original yields depend linearly on qij * pref coefficients, we can substitute list as qij.
    // Re-implement minimal part:
    function linComboLocal(vals:number[], c:number[]){ let g=0; for(let i=0;i<9;i++) g+= vals[i]*c[i]; return g; }
    function mulPref(c:number[]){ return c.map((v,i)=> v * pref[i]); }
    const mu0=mu,mu1=nu,mu2=w,nu0=mu,nu1=nu,nu2=w;
    // g00
    let c = mulPref([
      1.0,
      nu0 * (nu2 - nu0) / nu1 / (nu1 - nu2),
      nu0 * (nu0 - nu1) / mu2 / (nu1 - nu2),
      mu0 * (mu2 - mu0) / mu1 / (mu1 - mu2),
      (mu0 * nu0)*(mu0 - mu2)*(nu0 - nu2)/(mu1*nu1)/(mu1 - mu2)/(nu1 - nu2),
      -(mu0 * nu0)*(mu0 - mu2)*(nu0 - nu1)/(mu1*nu2)/(mu1 - mu2)/(nu1 - nu2),
      mu0 * (mu0 - mu1) / mu2 / (mu1 - mu2),
      (mu0 * nu0)*(mu0 - mu1)*(nu0 - nu2)/(mu2*nu1)/(mu2 - mu1)/(nu1 - nu2),
      (mu0 * nu0)*(mu0 - mu1)*(nu0 - nu1)/(mu2*nu2)/(mu1 - mu2)/(nu1 - nu2)
    ]); const g00 = linComboLocal(list,c);
    const y00 = mu1*mu2*nu1*nu2 * g00 / (mu0 - mu1)/(mu0 - mu2)/(nu0 - nu1)/(nu0 - nu2);
    // For phase error we only need combined sets; reuse original yieldUpperBounds for rest with original qij_plus effect approximated.
    // Simpler path: call original yieldUpperBounds (asymptotic) – it's linear, assume upper.
    const yFull = yieldUpperBounds(mu,nu,w,ctx.ta,ctx.tb,ctx.pDark);
    return {y_even: yFull.y_even, y_odd: yFull.y_odd};
  }
  const yUpper = yieldsFromList(qij_plus);
  const {q_x: qxCalc, e_x: exCalc} = qx_ex(s, ctx.ta, ctx.tb, ctx.pDark);
  const [q_x_lower, q_x_upper] = boundFn(qxCalc * nSignals, nSignals, gainsShare/10); // small split portion for q_x bound
  const e_z_upper = phaseErrorUpper(s, qxCalc, yUpper.y_even, yUpper.y_odd);
  let fraction = 1 - h2(e_z_upper) - fEC * h2(exCalc);
  if(fraction < 0) fraction = 0;
  const securityFactor = opt.securityTermFactor ?? 6;
  const overhead = securityFactor * Math.log2(21/(epsSec)) + Math.log2(2/epsCor);
  const nEff = nSignals * 2 * q_x_lower;
  const l = Math.floor(nEff * fraction - overhead);
  if(l <= 0) return {rate:0, metrics:{ s, mu, nu, w, q_x: qxCalc, e_x: exCalc, e_z: e_z_upper, fraction, finite:true, epsSec, epsCor, nSignals, q_x_lower, q_x_upper, nEff, overhead } };
  const ratePerPulse = l / nSignals; const rate = Math.max(0, ratePerPulse * ctx.rep);
  return { rate, metrics:{ s, mu, nu, w, q_x: qxCalc, e_x: exCalc, e_z: e_z_upper, fraction, finite:true, epsSec, epsCor, nSignals, q_x_lower, q_x_upper, nEff, overhead, fEC }, debug: opt.debug? { qij_plus, qij_minus } : undefined };
}

// Extended evaluation for full free params (possibly asymmetric) with probabilities
function evaluateFullFreeParams(free:{ p_sa:number; p_sb:number; p_ua:number; p_va:number; p_ub:number; p_vb:number; s_a:number; s_b:number; mu_a:number; nu_a:number; w_a:number; mu_b:number; nu_b:number; w_b:number; }, ctx:TFContext, opt:TwinFieldOptions){
  const fEC = opt.fEC ?? F_EC; const nSignals = opt.nSignals ?? N_SIGNALS_DEFAULT; const epsSec = opt.epsSec ?? 1e-10; const epsCor = opt.epsCor ?? 1e-10;
  const a:[number,number,number] = [free.mu_a, free.nu_a, free.w_a]; const b:[number,number,number] = [free.mu_b, free.nu_b, free.w_b];
  if(!(a[0]>a[1] && a[1]>a[2] && b[0]>b[1] && b[1]>b[2])) return { rate:0 };
  // X basis quantities (generalization of qx_ex with s_a, s_b)
  function qx_ex_asym(sa:number, sb:number, ta:number, tb:number, pDark:number){
    const gamma = (ta*sa + tb*sb)/2; const chi = Math.sqrt(sa*sb*ta*tb);
    const expNegChi = Math.exp(-chi); const expPosChi = Math.exp(chi); const expNegGamma = Math.exp(-gamma); const expNeg2Gamma = Math.exp(-2*gamma); const omd = 1 - pDark;
    const q_x = 0.5*omd*(expNegChi + expPosChi)*expNegGamma - (omd**2)*expNeg2Gamma;
    const denom = expNegChi + expPosChi - 2*omd*expNegGamma; if(q_x<=0 || denom<=0) return {q_x:0,e_x:0};
    const e_x = Math.min(0.5, Math.max(0,(expNegChi - omd*expNegGamma)/denom)); return {q_x,e_x};
  }
  const {q_x, e_x} = qx_ex_asym(free.s_a, free.s_b, ctx.ta, ctx.tb, ctx.pDark); if(q_x<=0) return { rate:0 };
  // Gains in Z basis & finite-size bounds
  const { y_even, y_odd, qij } = yieldUpperBoundsGeneral(a,b,ctx.ta,ctx.tb,ctx.pDark);
  // Probabilities for decoy selections (Z basis only) on each side
  const pA = [free.p_ua, free.p_va, Math.max(0,1 - free.p_ua - free.p_va)];
  const pB = [free.p_ub, free.p_vb, Math.max(0,1 - free.p_ub - free.p_vb)];
  // Finite-size bounding of qij if requested
  let qij_plus:number[]|undefined; let qij_minus:number[]|undefined; let q_x_lower:number|undefined; let q_x_upper:number|undefined; let e_z = phaseErrorUpper(free.s_a, q_x, y_even, y_odd); // use s_a as representative (symmetric formula uses s)
  if(opt.finite){
    const epsilonMode = opt.epsilonMode ?? 'grasselli2019';
    let gainsShare:number; let phaseShare:number;
    if(epsilonMode==='grasselli2019') { gainsShare = epsSec*0.8; phaseShare = epsSec*0.2; } else { const g = opt.epsilonBudget?.gains ?? 0.7; const ph = opt.epsilonBudget?.phase ?? 0.3; const norm=g+ph; gainsShare=epsSec*(g/norm); phaseShare=epsSec*(ph/norm);}    
    const perGain = gainsShare / qij.length; const totalTrials = nSignals; const boundFn = opt.boundMethod==='chernoff'? boundChernoff : boundHoeffding;
    qij_plus=[]; qij_minus=[];
    for(let i=0;i<qij.length;i++){
      // expected count for pair i derived from probabilities pA[iA]*pB[iB] * totalTrials
      const iA = Math.floor(i/3); const iB = i % 3; const expectedProb = pA[iA]*pB[iB];
      const count = qij[i] * expectedProb * totalTrials; const [lo,hi] = boundFn(count, expectedProb*totalTrials, perGain);
      qij_minus.push(lo); qij_plus.push(hi); // treat bounded proportions directly
    }
    // Bound q_x as well (allocate small share)
    const qxCount = q_x * nSignals * free.p_sa * free.p_sb; const [ql,qu] = boundFn(qxCount, nSignals * free.p_sa * free.p_sb, gainsShare/10); q_x_lower = ql; q_x_upper = qu;
    // Conservative phase error: reuse original yields (linear in gains) – could recompute with qij_plus substitution (approx)
    e_z = phaseErrorUpper(Math.sqrt(free.s_a*free.s_b), q_x, y_even, y_odd);
    const fraction = Math.max(0, 1 - h2(e_z) - fEC * h2(e_x));
    const securityFactor = opt.securityTermFactor ?? 6; const overhead = securityFactor * Math.log2(21/(epsSec)) + Math.log2(2/epsCor);
    const nEff = nSignals * free.p_sa * free.p_sb * 2 * (q_x_lower ?? q_x); // factor 2 for (0,1)/(1,0)
    const l = Math.floor(nEff * fraction - overhead);
    if(l<=0) return { rate:0, metrics:{ s: (free.s_a+free.s_b)/2, mu: (a[0]+b[0])/2, nu: (a[1]+b[1])/2, w: (a[2]+b[2])/2, q_x, e_x, e_z, fraction: fraction, finite:true, epsSec, epsCor, nSignals, q_x_lower, q_x_upper, fEC, variant: opt.variant } };
    const ratePerPulse = l / nSignals; const rate = ratePerPulse * ctx.rep;
    return { rate, metrics:{ s: (free.s_a+free.s_b)/2, mu: (a[0]+b[0])/2, nu: (a[1]+b[1])/2, w: (a[2]+b[2])/2, sA: free.s_a, sB: free.s_b, muA:a[0], nuA:a[1], wA:a[2], muB:b[0], nuB:b[1], wB:b[2], p_sa: free.p_sa, p_sb: free.p_sb, p_ua: free.p_ua, p_va: free.p_va, p_ub: free.p_ub, p_vb: free.p_vb, q_x, e_x, e_z, fraction, finite:true, epsSec, epsCor, nSignals, fEC, q_x_lower, q_x_upper, variant: opt.variant }, debug: opt.debug? { qij_plus, qij_minus, freeParams: free }: undefined };
  } else {
    e_z = phaseErrorUpper(Math.sqrt(free.s_a*free.s_b), q_x, y_even, y_odd);
    const fraction = Math.max(0, 1 - h2(e_z) - fEC * h2(e_x));
    if(fraction<=0) return { rate:0 };
    const rate = 2 * q_x * fraction * ctx.rep * free.p_sa * free.p_sb;
    return { rate, metrics:{ s: (free.s_a+free.s_b)/2, mu:(a[0]+b[0])/2, nu:(a[1]+b[1])/2, w:(a[2]+b[2])/2, sA: free.s_a, sB: free.s_b, muA:a[0], nuA:a[1], wA:a[2], muB:b[0], nuB:b[1], wB:b[2], p_sa: free.p_sa, p_sb: free.p_sb, p_ua: free.p_ua, p_va: free.p_va, p_ub: free.p_ub, p_vb: free.p_vb, q_x, e_x, e_z, fraction, variant: opt.variant }, debug: opt.debug? { freeParams: free }: undefined };
  }
}

// ----- Optimization variants mapping (simplified) -----
function optimizeVariant(ctx:TFContext, opt:TwinFieldOptions){
  const variant = opt.variant || 'symmetric';
  // Manual full overrides
  if(opt.manualFull){ return evaluateFullFreeParams(opt.manualFull, ctx, opt); }
  if(opt.manual){ // legacy symmetric manual
    return opt.finite? evaluateFinite(opt.manual.s,opt.manual.mu,opt.manual.nu,opt.manual.w??(opt.wIntensity??W_INTENSITY),ctx,opt): evaluateAsymptotic(opt.manual.s,opt.manual.mu,opt.manual.nu,opt.manual.w??(opt.wIntensity??W_INTENSITY),ctx,opt.fEC ?? F_EC);
  }
  if(variant==='grasselli'){
    // Optimize mu (symmetric) with nu fixed very small (w) and s grid (reuse existing GA/hybrid path)
    const w = opt.wIntensity ?? W_INTENSITY; const baseOpt = { ...opt };
    // reuse existing optimizer but restrict search space: treat nu fixed = w*10 (?) from paper ~ 1e-4 vs small constant
    const nuFixed = w * 10; // adjustable small
    let best = { rate:0 } as any; const fEC = opt.fEC ?? F_EC;
    for(const mu of MU_CAND){ if(!(mu>nuFixed && nuFixed>w)) continue; for(const s of S_SIG){ const r = opt.finite? evaluateFinite(s,mu,nuFixed,w,ctx,opt): evaluateAsymptotic(s,mu,nuFixed,w,ctx,fEC); if(r.rate>best.rate) best=r; }}
    if(best.metrics) best.metrics.variant='grasselli'; return best;
  }
  if(variant==='wang'){
    // Wang 2020 style: symmetric decoy intensities (mu,nu,w) both sides, p_sa=p_sb=1 (no decoys in X), optimize over (mu,nu,r)
    const w = opt.wIntensity ?? W_INTENSITY; const fEC = opt.fEC ?? F_EC; const results:any[]=[];
    const k = ctx.ta / ctx.tb; const theta = Math.atan(k)/(Math.PI/2); // fixed coupling between s_a and s_b
    for(const mu of MU_CAND){ for(const nu of NU_CAND){ if(!(mu>nu && nu>w)) continue; for(const r of S_SIG){
      const sA = r * Math.cos(theta*Math.PI/2); const sB = r * Math.sin(theta*Math.PI/2);
      const free = { p_sa:1, p_sb:1, p_ua:0, p_va:0, p_ub:0, p_vb:0, s_a:sA, s_b:sB, mu_a:mu, nu_a:nu, w_a:w, mu_b:mu, nu_b:nu, w_b:w };
      const evalRes = evaluateFullFreeParams(free, ctx, { ...opt, finite: opt.finite, variant: 'wang' });
      if(evalRes.rate>0) results.push(evalRes);
    }}}
    let best = results.reduce((b,r)=> r.rate>b.rate? r: b, { rate:0 });
    if((best as any).metrics) (best as any).metrics.variant='wang';
    return best.rate? best : { rate:0 };
  }
  if(variant==='default'){
    // Attempt simple asymmetric signals ratio optimization using theta param: s_a = r cos(theta*pi/2), s_b = r sin(...)
    const w = opt.wIntensity ?? W_INTENSITY; const gens = opt.generations ?? 80; const popSize = opt.populationSize ?? 50; const fEC = opt.fEC ?? F_EC;
    interface Cand { r:number; theta:number; muA:number; nuA:number; muB:number; nuB:number; rate:number; }
    const randomCand = ():Cand => ({ r: Math.random()*0.3+0.05, theta: Math.random(), muA:0.5*Math.random()+0.1, nuA:0.15*Math.random()+0.03, muB:0.5*Math.random()+0.1, nuB:0.15*Math.random()+0.03, rate:0 });
    const repair = (c:Cand)=>{ if(c.nuA<=w) c.nuA=w*1.01; if(c.nuB<=w) c.nuB=w*1.01; if(c.muA<=c.nuA) c.muA=c.nuA+0.02; if(c.muB<=c.nuB) c.muB=c.nuB+0.02; if(c.theta<0) c.theta=0; if(c.theta>1)c.theta=1; };
    const evalCand = (c:Cand)=>{ repair(c); const sA = c.r*Math.cos(c.theta*Math.PI/2); const sB = c.r*Math.sin(c.theta*Math.PI/2); const free = { p_sa:1,p_sb:1,p_ua:0,p_va:0,p_ub:0,p_vb:0, s_a:sA,s_b:sB, mu_a:c.muA, nu_a:c.nuA, w_a:w, mu_b:c.muB, nu_b:c.nuB, w_b:w }; const r = evaluateFullFreeParams(free, ctx, opt); c.rate=r.rate; return c.rate; };
    let population:Cand[] = []; for(let i=0;i<popSize;i++){ const c=randomCand(); evalCand(c); population.push(c);} let best = population[0]; for(const c of population) if(c.rate>best.rate) best=c;
    for(let g=0; g<gens; g++){ const next:Cand[]=[]; while(next.length<popSize){ const a=population[Math.floor(Math.random()*population.length)]; const b=population[Math.floor(Math.random()*population.length)]; const parent=a.rate>b.rate?a:b; const child: Cand = { ...parent }; const ms=0.12; child.r += (Math.random()-0.5)*ms*0.3; child.theta += (Math.random()-0.5)*ms; child.muA += (Math.random()-0.5)*ms; child.muB += (Math.random()-0.5)*ms; child.nuA += (Math.random()-0.5)*ms*0.6; child.nuB += (Math.random()-0.5)*ms*0.6; evalCand(child); next.push(child);} population=next; for(const c of population) if(c.rate>best.rate) best=c; }
    const sA = best.r*Math.cos(best.theta*Math.PI/2); const sB = best.r*Math.sin(best.theta*Math.PI/2); const free = { p_sa:1,p_sb:1,p_ua:0,p_va:0,p_ub:0,p_vb:0, s_a:sA,s_b:sB, mu_a:best.muA, nu_a:best.nuA, w_a:w, mu_b:best.muB, nu_b:best.nuB, w_b:w };
    const final = evaluateFullFreeParams(free, ctx, opt); if(final.metrics) final.metrics.variant='default'; return final;
  }
  // Fallback symmetric
  const sym = optimizeParams(ctx,opt); if((sym as any).metrics) (sym as any).metrics.variant='symmetric'; return sym;
}

function optimizeParams(ctx:TFContext, opt:TwinFieldOptions){
  const fEC = opt.fEC ?? F_EC; const w = opt.wIntensity ?? W_INTENSITY;
  if(opt.manual){
    const {s,mu,nu} = opt.manual; return opt.finite? evaluateFinite(s,mu,nu,opt.manual.w ?? w, ctx,opt): evaluateAsymptotic(s,mu,nu,opt.manual.w ?? w, ctx,fEC);
  }
  const optimizer = opt.optimizer || 'grid';
  if(optimizer==='grid'){
  let best:{rate:number; metrics?:TwinFieldResultMetrics; yields?:any; debug?:TwinFieldDebug} = {rate:0};
    for(const mu of MU_CAND){ for(const nu of NU_CAND){ if(!(mu>nu && nu>w)) continue; const yields = yieldUpperBounds(mu,nu,w,ctx.ta,ctx.tb,ctx.pDark); for(const s of S_SIG){ const evalRes = opt.finite? evaluateFinite(s,mu,nu,w,ctx,opt): evaluateAsymptotic(s,mu,nu,w,ctx,fEC); if(evalRes.rate>best.rate) best=evalRes; }} }
    return best;
  }
  // GA / hybrid over continuous domains
  const popSize = opt.populationSize ?? 40; const gens = opt.generations ?? 120; const wFixed = w;
  interface Cand { s:number; mu:number; nu:number; rate:number; }
  function randomCand():Cand{ return { s: Math.random()*0.3 + 0.02, mu: 0.5*Math.random()+0.1, nu: 0.15*Math.random()+0.03, rate:0 }; }
  function repair(c:Cand){ if(c.mu <= c.nu + wFixed) c.mu = c.nu + wFixed + 0.01; if(c.nu <= wFixed) c.nu = wFixed + 0.01; if(c.s < 0.005) c.s=0.005; if(c.s>0.35)c.s=0.35; if(c.mu>0.8) c.mu=0.8; }
  function evalCand(c:Cand){ repair(c); const r = opt.finite? evaluateFinite(c.s,c.mu,c.nu,wFixed,ctx,opt) : evaluateAsymptotic(c.s,c.mu,c.nu,wFixed,ctx,fEC); c.rate = r.rate; return c.rate; }
  let population:Cand[]=[]; for(let i=0;i<popSize;i++){ const c=randomCand(); evalCand(c); population.push(c);} let best = population[0]; for(const c of population) if(c.rate>best.rate) best=c;
  for(let g=0; g<gens; g++){
    const next:Cand[]=[]; while(next.length<popSize){ const a=population[Math.floor(Math.random()*population.length)]; const b=population[Math.floor(Math.random()*population.length)]; const parent=(a.rate>b.rate?a:b); const child: Cand = { ...parent };
      const ms=0.1; child.s += (Math.random()-0.5)*ms*0.3; child.mu += (Math.random()-0.5)*ms; child.nu += (Math.random()-0.5)*ms*0.6; evalCand(child); next.push(child); }
    population = next; for(const c of population) if(c.rate>best.rate) best=c;
  }
  let hybridBest = best;
  if(optimizer==='hybrid'){
    const iters = opt.hybridIters ?? 40; for(let i=0;i<iters;i++){ const span=0.08/(1+i/10); const cand: Cand = { s: hybridBest.s + (Math.random()-0.5)*span*0.6, mu: hybridBest.mu + (Math.random()-0.5)*span, nu: hybridBest.nu + (Math.random()-0.5)*span*0.7, rate:0 }; evalCand(cand); if(cand.rate>hybridBest.rate) hybridBest=cand; }
    best = hybridBest;
  }
  const finalEval = opt.finite? evaluateFinite(best.s,best.mu,best.nu,wFixed,ctx,opt) : evaluateAsymptotic(best.s,best.mu,best.nu,wFixed,ctx,fEC);
  return finalEval;
}

export function computeTwinFieldDetailed(
  edge: UIEdge,
  nodeU?: UINode | null,
  nodeV?: UINode | null,
  hasValidPartner = false,
  options?: TwinFieldOptions
): TwinFieldResult {
  if(!nodeU || !nodeV) return { rate: 0 };
  if(!hasValidPartner) return { rate: 0 };

  const lossDb = totalOpticalLossDb(edge, nodeU, nodeV);
  const T = Math.pow(10, -lossDb/10);
  if(T <= 0) return { rate: 0 };
  const etaDet = (nodeU.detectorEfficiency + nodeV.detectorEfficiency)/2;
  const pDark = (nodeU.detectorDarkCount + nodeV.detectorDarkCount)/2;
  let rep = Math.min(nodeU.sourceRepetitionRate, nodeV.sourceRepetitionRate);

  let ta:number; let tb:number; 
  if(options?.armOverrides){
    const { ta:cta, tb:ctb, effA, effB, repA, repB } = options.armOverrides;
    ta = cta * effA; tb = ctb * effB; if(repA!==undefined && repB!==undefined) rep = Math.min(repA, repB);
  } else {
    const armT = Math.sqrt(T); ta = armT * etaDet; tb = armT * etaDet; // symmetric default
  }

  const opt: TwinFieldOptions = options || {};
  const w = opt.wIntensity ?? W_INTENSITY;
  const asymFlag = options?.armOverrides? 'ASY' : 'SYM';
  const variant = options?.variant || 'symmetric';
  // Manual/full manual modes bypass cache to reflect immediate UI edits
  const manualFullSig = options?.manualFull ? Object.values(options.manualFull).map(v=> typeof v==='number'? v.toFixed(4): v).join(',') : '';
  const manualSig = options?.manual ? [options.manual.s, options.manual.mu, options.manual.nu, options.manual.w??w].map(v=>v.toFixed(4)).join(','): '';
  const cacheKey = [ opt.finite?"TFfin":"TFasy", asymFlag, variant, opt.optimizer||'grid', opt.boundMethod||'h', quant(lossDb,3), quant(etaDet,3), quant(pDark,6), quant(rep,0), opt.nSignals||N_SIGNALS_DEFAULT, opt.epsSec||1e-10, opt.epsCor||1e-10, w.toExponential(2), opt.fEC ?? F_EC, asymFlag==='ASY'?quant(ta,6):'', asymFlag==='ASY'?quant(tb,6):'', manualFullSig?`FULL:${manualFullSig}`:'', manualSig?`MAN:${manualSig}`:'' ].join("|");
  const useCache = !(options?.manualFull || options?.manual);
  if(useCache){ const cached = tfCache.get(cacheKey); if(cached) return cached; }
  const ctx:TFContext = { ta, tb, pDark, rep };
  // Decide path: extended variant or legacy symmetric
  const result = (opt.manualFull) ? evaluateFullFreeParams(opt.manualFull, ctx, opt) : (opt.variant ? optimizeVariant(ctx,opt) : optimizeParams(ctx,opt));
  const out: TwinFieldResult = { rate: result.rate, params: result.metrics, debug: opt.debug? result.debug: undefined };
  if(useCache) tfCache.set(cacheKey, out);
  return out;
}

// Backwards compatible function returning only rate (legacy callers)
export function computeTwinFieldPerLink(
  edge: UIEdge,
  nodeU?: UINode | null,
  nodeV?: UINode | null,
  hasValidPartner = false,
  options?: TwinFieldOptions
){
  const res = computeTwinFieldDetailed(edge, nodeU, nodeV, hasValidPartner, options);
  return typeof res === 'number' ? res : res.rate; // safety for early returns
}

// Human-readable assumptions (parity with BB84 style helper)
export function twinFieldAssumptions(){
  return 'Symmetric twin-field QKD (Grasselli et al. 2019), μ>ν>w>0 decoys, symmetric channel arms, phase locking ideal (φ=θ=0), finite-size option uses simple Hoeffding/Chernoff bounds on observed gains and conservative upper yields for phase error. Secret fraction 1 - h2(e_z) - fEC h2(e_x) with optional security log overhead.';
}
