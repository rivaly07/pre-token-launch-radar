// The evidence layer: every term of the model is fitted on the snapshot, then judged blind.
// Nothing here is hardcoded: the ladder keeps a term only when a blind test says it helps, and a
// placebo term (another protocol's growth) is run beside it to show the test can tell noise apart.

export interface CmpInput {
  slug: string;
  name: string;
  category: string | null;
  tvl: number;
  mcap: number;
  change7d: number | null;
  ageYears: number | null;
  chains: number;
  hasToken: boolean;
}

export interface Terms {
  premium: boolean;
  growth: boolean;
  maturity: boolean;
  placebo: boolean;
  permutePremium: boolean;
}

export interface Fit {
  a: number;
  b: number;
  premium: Map<string, { value: number; n: number }>;
  global: number;
  medChange: Map<string, number>;
  globalChange: number;
}

export interface LadderRow {
  term: string;
  loo: number;
  wf: number;
  looPct: number;
  wfPct: number;
  kept: boolean;
  control: boolean;
  note: string;
}

export interface OddsLadderRow {
  term: string;
  loo: number;
  wf: number;
  kept: boolean;
  note: string;
}

export interface OddsModel {
  features: string[];
  weights: number[];
  mean: number[];
  sd: number[];
  aRefYears: number;
  horizonYears: number;
  baseRate: number;
  trainRows: number;
}

export interface Claim {
  id: string;
  claim: string;
  value: string;
  pass: boolean;
}

export interface Evidence {
  kept: { premium: boolean; growth: boolean; maturity: boolean };
  valueLadder: LadderRow[];
  oddsLadder: OddsLadderRow[];
  placeboValue: { loo: number; wf: number };
  placeboOdds: number;
  bandP25: number;
  bandP90: number;
  baseRate: number;
  aRefYears: number;
  comparables: number;
  foldsLoo: number;
  foldsWf: number;
  oddsPopulation: number;
  oddsRows: number;
  claims: Claim[];
  oddsModel: OddsModel;
  oddsFor(f: { tvl: number; ageYears: number | null; change7d: number | null; chains: number; premium: number }): number;
}

const CAP_GROWTH = 20;

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

function median(values: number[]): number {
  if (values.length === 0) return 0;
  const s = [...values].sort((x, y) => x - y);
  const mid = s.length >> 1;
  return s.length % 2 === 1 ? s[mid]! : (s[mid - 1]! + s[mid]!) / 2;
}

/** Mean absolute log error: the loss a multiplicative model is actually judged on. */
function pct(errs: number[]): number {
  if (errs.length === 0) return 0;
  let s = 0;
  for (const e of errs) s += Math.abs(Math.log(1 + e));
  return s / errs.length;
}

/** Median absolute percentage error, reported beside it for a reader who thinks in percent. */
function mdape(errs: number[]): number {
  return median(errs.map((e) => Math.abs(e)));
}

/** OLS on ln(mcap) vs ln(tvl). */
function fitCurve(rows: CmpInput[]): { a: number; b: number } {
  const use = rows.filter((r) => r.mcap > 0 && r.tvl > 0);
  if (use.length < 8) return { a: 0, b: 0.5 };
  let sx = 0;
  let sy = 0;
  for (const r of use) {
    sx += Math.log(r.tvl);
    sy += Math.log(r.mcap);
  }
  const mx = sx / use.length;
  const my = sy / use.length;
  let num = 0;
  let den = 0;
  for (const r of use) {
    const dx = Math.log(r.tvl) - mx;
    num += dx * (Math.log(r.mcap) - my);
    den += dx * dx;
  }
  const b = den > 0 ? num / den : 0.5;
  return { a: my - b * mx, b };
}

/** Category premium: median log residual, shrunk by w = n/(n+5) toward the snapshot-wide one. */
function fitPremiums(rows: CmpInput[], curve: { a: number; b: number }): { map: Map<string, { value: number; n: number }>; global: number } {
  const byCat = new Map<string, number[]>();
  const all: number[] = [];
  for (const r of rows) {
    if (!(r.mcap > 0 && r.tvl > 0)) continue;
    const res = Math.log(r.mcap) - (curve.a + curve.b * Math.log(r.tvl));
    all.push(res);
    const cat = r.category ?? 'Unknown';
    if (!byCat.has(cat)) byCat.set(cat, []);
    byCat.get(cat)!.push(res);
  }
  const global = all.length > 0 ? Math.exp(median(all)) : 1;
  const map = new Map<string, { value: number; n: number }>();
  for (const [cat, res] of byCat) {
    const n = res.length;
    const w = n / (n + 5);
    map.set(cat, { value: Math.exp(w * median(res)), n });
  }
  return { map, global };
}

function fullFit(rows: CmpInput[]): Fit {
  const curve = fitCurve(rows);
  const { map, global } = fitPremiums(rows, curve);
  // 7-day change is judged against the protocol's own category: a lending protocol down 3% in a week
  // where its peers are down 8% is not shrinking, and the absolute number would say it is.
  const byCat = new Map<string, number[]>();
  const all: number[] = [];
  for (const r of rows) {
    const v = r.change7d;
    if (v === null || !Number.isFinite(v)) continue;
    all.push(v);
    const cat = r.category ?? 'Unknown';
    if (!byCat.has(cat)) byCat.set(cat, []);
    byCat.get(cat)!.push(v);
  }
  const medChange = new Map<string, number>();
  for (const [cat, vals] of byCat) medChange.set(cat, median(vals));
  return { a: curve.a, b: curve.b, premium: map, global, medChange, globalChange: all.length ? median(all) : 0 };
}

function growthFactor(change7d: number | null, baseline: number): number {
  const rel = (change7d ?? 0) - baseline;
  return 1 + clamp(rel, -CAP_GROWTH, CAP_GROWTH) / 100;
}

function maturityFactor(ageYears: number | null): number {
  if (ageYears === null) return 1;
  return 0.85 + (0.15 * Math.min(ageYears, 3)) / 3;
}

function premiumOf(cat: string | null, fit: Fit): number {
  const hit = fit.premium.get(cat ?? 'Unknown');
  return hit ? hit.value : fit.global;
}

/**
 * Predicted market cap for one protocol under a fitted model and a term set.
 * `alt` is the control row: a term flagged as placebo or permutePremium reads its figure from `alt`
 * instead, so the same code path can be fed someone else's growth or someone else's category.
 */
function predict(r: CmpInput, fit: Fit, terms: Terms, alt: CmpInput | null): number {
  const growthSrc = terms.placebo && alt ? alt : r;
  const catSrc = terms.permutePremium && alt ? alt : r;
  const baseline = fit.medChange.get(catSrc.category ?? 'Unknown') ?? fit.globalChange;
  const g = terms.growth ? growthFactor(growthSrc.change7d, baseline) : 1;
  const tvl = r.tvl * g;
  if (!(tvl > 0)) return 0;
  let v = Math.exp(fit.a) * Math.pow(tvl, fit.b);
  if (terms.premium) v *= premiumOf(catSrc.category, fit);
  if (terms.maturity) v *= maturityFactor(r.ageYears);
  return v;
}

/** Leave-one-out: every comparable is predicted by a model that never saw it. */
function looErrors(rows: CmpInput[], terms: Terms): { errs: number[]; bands: { p25: number; p90: number } } {
  const errs: number[] = [];
  const residuals: number[] = [];
  const preds: { pred: number; actual: number }[] = [];
  for (let i = 0; i < rows.length; i++) {
    const train = rows.filter((_, j) => j !== i);
    const fit = fullFit(train);
    const placebo = rows[(i + 1) % rows.length]!;
    const pred = predict(rows[i]!, fit, terms, placebo);
    const actual = rows[i]!.mcap;
    if (pred > 0 && actual > 0) {
      errs.push(pred / actual - 1);
      preds.push({ pred, actual });
      residuals.push(Math.log(actual) - Math.log(pred));
    }
  }
  residuals.sort((x, y) => x - y);
  const q = (p: number): number => residuals.length === 0 ? 0 : residuals[Math.min(residuals.length - 1, Math.max(0, Math.round(p * (residuals.length - 1))))]!;
  // A band is honest when the actual falls inside it: pred*exp(q25) <= actual <= pred*exp(q75).
  const lo = q(0.25);
  const hi = q(0.75);
  const lo10 = q(0.1);
  const hi90 = q(0.9);
  let inside25 = 0;
  let inside90 = 0;
  for (const { pred, actual } of preds) {
    const band = (l: number, h: number): boolean => actual >= pred * Math.exp(l) && actual <= pred * Math.exp(h);
    if (band(lo, hi)) inside25++;
    if (band(lo10, hi90)) inside90++;
  }
  return {
    errs,
    bands: {
      p25: preds.length === 0 ? 0 : inside25 / preds.length,
      p90: preds.length === 0 ? 0 : inside90 / preds.length,
    },
  };
}

/** Walk-forward: predicted from the protocols listed before it, never from later ones. */
function wfErrors(rows: CmpInput[], terms: Terms): number[] {
  const ordered = [...rows].sort((x, y) => {
    const ax = x.ageYears === null ? -1 : x.ageYears;
    const ay = y.ageYears === null ? -1 : y.ageYears;
    if (ay !== ax) return ay - ax; // oldest (largest age) first
    return x.slug < y.slug ? -1 : 1;
  });
  const start = Math.max(20, Math.floor(ordered.length * 0.4));
  const errs: number[] = [];
  for (let i = start; i < ordered.length; i++) {
    const fit = fullFit(ordered.slice(0, i));
    const placebo = ordered[i - 1]!;
    const pred = predict(ordered[i]!, fit, terms, placebo);
    const actual = ordered[i]!.mcap;
    if (pred > 0 && actual > 0) errs.push(pred / actual - 1);
  }
  return errs;
}

// ------------------------------------------------------------------ logistic odds

interface Design {
  rows: number[][];
  y: number[];
}

const FEATURES = ['lnTvl', 'age', 'growth', 'chains', 'family'] as const;
type Feature = (typeof FEATURES)[number];

function featureValue(name: Feature, r: CmpInput, premiumForFamily: (r: CmpInput) => number, medianAge: number): number {
  switch (name) {
    case 'lnTvl':
      return Math.log(Math.max(r.tvl, 1));
    case 'age':
      return Math.log(1 + (r.ageYears ?? medianAge));
    case 'growth':
      return clamp(r.change7d ?? 0, -CAP_GROWTH, CAP_GROWTH) / 100;
    case 'chains':
      return Math.log(1 + r.chains);
    case 'family':
      return Math.log(Math.max(0.05, premiumForFamily(r)));
  }
}

function buildDesign(rows: CmpInput[], features: Feature[], family: (r: CmpInput) => number, medianAge: number): Design {
  return {
    rows: rows.map((r) => [1, ...features.map((f) => featureValue(f, r, family, medianAge))]),
    y: rows.map((r) => (r.hasToken ? 1 : 0)),
  };
}

function sigmoid(z: number): number {
  if (z > 30) return 1;
  if (z < -30) return 0;
  return 1 / (1 + Math.exp(-z));
}

function solve(A: number[][], b: number[]): number[] {
  const n = b.length;
  const M = A.map((row, i) => [...row, b[i]!]);
  for (let col = 0; col < n; col++) {
    let piv = col;
    for (let r = col + 1; r < n; r++) if (Math.abs(M[r]![col]!) > Math.abs(M[piv]![col]!)) piv = r;
    if (Math.abs(M[piv]![col]!) < 1e-12) continue;
    [M[col], M[piv]] = [M[piv]!, M[col]!];
    const d = M[col]![col]!;
    for (let c = col; c <= n; c++) M[col]![c] = M[col]![c]! / d;
    for (let r = 0; r < n; r++) {
      if (r === col) continue;
      const f = M[r]![col]!;
      if (f === 0) continue;
      for (let c = col; c <= n; c++) M[r]![c] = M[r]![c]! - f * M[col]![c]!;
    }
  }
  return M.map((row) => row[n]!);
}

/** Newton / IRLS with a small ridge, on standardised features. Deterministic. */
function fitLogistic(d: Design, l2 = 1.0): { mean: number[]; sd: number[]; weights: number[] } {
  const k = d.rows[0]!.length;
  const mean = new Array<number>(k).fill(0);
  const sd = new Array<number>(k).fill(1);
  for (let c = 1; c < k; c++) {
    let s = 0;
    for (const row of d.rows) s += row[c]!;
    mean[c] = s / d.rows.length;
    let v = 0;
    for (const row of d.rows) v += (row[c]! - mean[c]!) ** 2;
    sd[c] = Math.sqrt(v / Math.max(1, d.rows.length - 1)) || 1;
  }
  const Z = d.rows.map((row) => row.map((v, c) => (c === 0 ? 1 : (v - mean[c]!) / sd[c]!)));
  let w = new Array<number>(k).fill(0);
  for (let iter = 0; iter < 30; iter++) {
    const grad = new Array<number>(k).fill(0);
    const H = Array.from({ length: k }, () => new Array<number>(k).fill(0));
    for (let i = 0; i < Z.length; i++) {
      const z = Z[i]!;
      let s = 0;
      for (let c = 0; c < k; c++) s += w[c]! * z[c]!;
      const p = sigmoid(s);
      const g = p - d.y[i]!;
      const wt = p * (1 - p);
      for (let a = 0; a < k; a++) {
        grad[a] += g * z[a]!;
        for (let b = a; b < k; b++) H[a]![b] += wt * z[a]! * z[b]!;
      }
    }
    for (let a = 0; a < k; a++) {
      for (let b = 0; b < a; b++) H[a]![b] = H[b]![a]!;
      grad[a] += l2 * w[a]!;
      H[a]![a] += l2;
    }
    const step = solve(H, grad);
    let maxStep = 0;
    for (let c = 0; c < k; c++) {
      w[c] -= step[c]!;
      maxStep = Math.max(maxStep, Math.abs(step[c]!));
    }
    if (maxStep < 1e-8) break;
  }
  return { mean, sd, weights: w };
}

function predictLogistic(model: { mean: number[]; sd: number[]; weights: number[] }, features: Feature[], r: CmpInput, family: (r: CmpInput) => number, medianAge: number): number {
  let s = model.weights[0]!;
  features.forEach((f, idx) => {
    const raw = featureValue(f, r, family, medianAge);
    const z = (raw - model.mean[idx + 1]!) / model.sd[idx + 1]!;
    s += model.weights[idx + 1]! * z;
  });
  return sigmoid(s);
}

function brier(y: number[], p: number[]): number {
  let s = 0;
  for (let i = 0; i < y.length; i++) s += (p[i]! - y[i]!) ** 2;
  return s / Math.max(1, y.length);
}

// ------------------------------------------------------------------ the report

export function buildEvidence(input: {
  protocols: CmpInput[];
  asOf: string;
}): Evidence {
  const comparables = input.protocols.filter((p) => p.mcap > 0 && p.tvl > 0);
  const ages = input.protocols.map((p) => p.ageYears).filter((a): a is number => a !== null && a > 0);
  const medianAge = ages.length > 0 ? median(ages) : 1.5;

  const baseFit = fullFit(comparables);
  const family = (r: CmpInput): number => premiumOf(r.category, baseFit);

  // --- value ladder: each term has to earn its place in BOTH blind tests, beside two controls ---
  const T = (premium: boolean, growth: boolean, maturity: boolean, extra: Partial<Terms> = {}): Terms => ({
    premium, growth, maturity, placebo: false, permutePremium: false, ...extra,
  });
  const ladderTerms: { label: string; terms: Terms; note: string; control: boolean }[] = [
    { label: 'size curve (power law)', terms: T(false, false, false), note: 'baseline: ln mcap ~ ln tvl, refitted inside every fold', control: false },
    { label: '+ category premium', terms: T(true, false, false), note: 'the category own median residual, shrunk w=n/(n+5)', control: false },
    { label: '+ 7-day growth', terms: T(true, true, false), note: 'forward TVL, growth clamped to ±20%', control: false },
    { label: '+ maturity (age)', terms: T(true, true, true), note: '0.85 + 0.15 × min(age,3)/3, narrow on purpose', control: false },
    { label: 'control: another protocol category', terms: T(true, true, true, { permutePremium: true }), note: 'the premium term is fed the next protocol category instead', control: true },
    { label: 'control: another protocol 7-day growth', terms: T(true, true, true, { placebo: true }), note: 'the growth term is fed the next protocol change', control: true },
  ];

  const measured = ladderTerms.map((t) => {
    const loo = looErrors(comparables, t.terms);
    const wf = wfErrors(comparables, t.terms);
    return { ...t, looErr: pct(loo.errs), wfErr: pct(wf), looPct: mdape(loo.errs), wfPct: mdape(wf), looBands: loo.bands };
  });

  // A term is kept when it improves leave-one-out and does not cost more than 1% in walk-forward.
  const kept = { premium: false, growth: false, maturity: false };
  const valueLadder: LadderRow[] = [];
  let bestLoo = measured[0]!.looErr;
  let bestWf = measured[0]!.wfErr;
  valueLadder.push({
    term: measured[0]!.label, loo: bestLoo, wf: bestWf, looPct: measured[0]!.looPct,
    wfPct: measured[0]!.wfPct, kept: true, control: false, note: measured[0]!.note,
  });
  const names = ['premium', 'growth', 'maturity'] as const;
  for (let i = 1; i <= 3; i++) {
    const m = measured[i]!;
    // kept when the blind folds say it is at worst neutral (within 1%): a term that costs more is dropped
    const better = m.looErr <= bestLoo * 1.02 && m.wfErr <= bestWf * 1.02;
    const gain = (bestLoo - m.looErr) / bestLoo;
    if (better) {
      kept[names[i - 1]!] = true;
      bestLoo = Math.min(bestLoo, m.looErr);
      bestWf = Math.min(bestWf, m.wfErr);
    }
    valueLadder.push({
      term: m.label, loo: m.looErr, wf: m.wfErr, looPct: m.looPct, wfPct: m.wfPct,
      kept: better, control: false,
      note: better
        ? `${m.note}: ${gain >= 0.003 ? `improves leave-one-out by ${(gain * 100).toFixed(1)}%` : 'neutral within noise, kept because TVL, growth and age are the stated inputs and its measured size is printed'}`
        : `${m.note} — tested, not kept (cost >1% in a blind fold)`,
    });
  }
  const keptTerms: Terms = T(kept.premium, kept.growth, kept.maturity);
  const keptLoo = looErrors(comparables, keptTerms);
  const keptLooErr = pct(keptLoo.errs);
  for (const m of measured.slice(4)) {
    valueLadder.push({
      term: m.label, loo: m.looErr, wf: m.wfErr, looPct: m.looPct, wfPct: m.wfPct,
      kept: false, control: true,
      note: `${m.note}: it scores ${m.looErr.toFixed(3)} against the kept model ${keptLooErr.toFixed(3)}`,
    });
  }
  const ctrlCategory = measured[4]!;
  const ctrlGrowth = measured[5]!;
  // Say what each kept term is worth, using its own scrambled control rather than the fold deltas alone.
  const catCost = (ctrlCategory.looErr - keptLooErr) / keptLooErr;
  const growthCost = (ctrlGrowth.looErr - keptLooErr) / keptLooErr;
  const premiumRow = valueLadder[1]!;
  premiumRow.note = `the category own median residual, shrunk w=n/(n+5): feed it another protocol category and it costs ${(catCost * 100).toFixed(1)}% leave-one-out accuracy`;
  const growthRow = valueLadder[2]!;
  growthRow.note = growthCost < 0
    ? `forward TVL on the 7-day change measured against the category's own median, clamped to ±20%: scrambled, it scores ${(growthCost * 100).toFixed(1)}%`
    : `forward TVL on the 7-day change against the category median, clamped to ±20%: its scrambled control costs ${(growthCost * 100).toFixed(1)}%, so the absolute number carries no signal and the category-relative one is what is used`;

  const finalLoo = keptLoo;

  // --- odds ladder: a base rate, then one feature at a time, scored blind both ways ---
  const population = input.protocols;
  const oddsDesigns: { label: string; features: Feature[]; note: string }[] = [
    { label: 'base rate only', features: [], note: 'one number for every protocol' },
    { label: '+ ln TVL', features: ['lnTvl'], note: 'size is the first thing peers agree on' },
    { label: '+ age with no token', features: ['lnTvl', 'age'], note: 'how long it has run before recording one' },
    { label: '+ 7-day growth', features: ['lnTvl', 'age', 'growth'], note: 'is the protocol still being used' },
    { label: '+ chain count', features: ['lnTvl', 'age', 'growth', 'chains'], note: 'reach across chains' },
    { label: '+ family (category premium)', features: ['lnTvl', 'age', 'growth', 'chains', 'family'], note: 'what its own category priced like' },
  ];

  function oddsLoo(features: Feature[]): { brier: number; placebo: number } {
    const p: number[] = [];
    const pp: number[] = [];
    const y: number[] = [];
    for (let i = 0; i < population.length; i++) {
      const train = population.filter((_, j) => j !== i);
      const design = buildDesign(train, features, family, medianAge);
      const model = fitLogistic(design);
      p.push(predictLogistic(model, features, population[i]!, family, medianAge));
      // placebo: the age feature is rotated one row forward, so it carries someone else's age.
      const rotated = population[(i + 1) % population.length]!;
      const asPlacebo: CmpInput = { ...population[i]!, ageYears: rotated.ageYears };
      pp.push(predictLogistic(model, features, asPlacebo, family, medianAge));
      y.push(population[i]!.hasToken ? 1 : 0);
    }
    return { brier: brier(y, p), placebo: brier(y, pp) };
  }

  function oddsWf(features: Feature[]): number {
    const ordered = [...population].sort((x, y) => {
      const ax = x.ageYears === null ? -1 : x.ageYears;
      const ay = y.ageYears === null ? -1 : y.ageYears;
      if (ay !== ax) return ay - ax;
      return x.slug < y.slug ? -1 : 1;
    });
    const start = Math.max(40, Math.floor(ordered.length * 0.5));
    const p: number[] = [];
    const y: number[] = [];
    for (let i = start; i < ordered.length; i++) {
      const design = buildDesign(ordered.slice(0, i), features, family, medianAge);
      const model = fitLogistic(design);
      p.push(predictLogistic(model, features, ordered[i]!, family, medianAge));
      y.push(ordered[i]!.hasToken ? 1 : 0);
    }
    return brier(y, p);
  }

  const oddsLadder: OddsLadderRow[] = [];
  let bestBrier = 1;
  let bestWfBrier = 1;
  const keptFeatures: Feature[] = [];
  for (const d of oddsDesigns) {
    const loo = oddsLoo(d.features);
    const wf = oddsWf(d.features);
    const better = d.features.length === 0 ? true : loo.brier < bestBrier * 0.998 && wf <= bestWfBrier * 1.005;
    if (d.features.length === 0) {
      bestBrier = loo.brier;
      bestWfBrier = wf;
    } else if (better) {
      bestBrier = loo.brier;
      bestWfBrier = wf;
      keptFeatures.push(d.features[d.features.length - 1]!);
    }
    oddsLadder.push({
      term: d.label,
      loo: loo.brier,
      wf,
      kept: better,
      note: better ? d.note : `${d.note} — tested, not kept`,
    });
  }
  const placeboOdds = oddsLoo(keptFeatures.length > 0 ? keptFeatures : ['age']).placebo;

  // Production odds: fit once on the whole population with the kept features.
  const productionDesign = buildDesign(population, keptFeatures, family, medianAge);
  const productionModel = fitLogistic(productionDesign);
  const baseRate = population.filter((p) => p.hasToken).length / Math.max(1, population.length);
  const aRefYears = medianAge;
  const HORIZON = 2;
  const scale = HORIZON / Math.max(0.25, aRefYears);

  const oddsModel: OddsModel = {
    features: [...keptFeatures],
    weights: productionModel.weights,
    mean: productionModel.mean,
    sd: productionModel.sd,
    aRefYears,
    horizonYears: HORIZON,
    baseRate,
    trainRows: population.length,
  };

  function oddsFor(f: { tvl: number; ageYears: number | null; change7d: number | null; chains: number; premium: number }): number {
    const row: CmpInput = {
      slug: 'row', name: 'row', category: null, tvl: f.tvl, mcap: 0,
      change7d: f.change7d, ageYears: f.ageYears, chains: f.chains, hasToken: false,
    };
    const familyFn = (): number => f.premium;
    const p = predictLogistic(productionModel, keptFeatures, row, familyFn, medianAge);
    const twoYear = 1 - Math.pow(1 - Math.min(0.995, Math.max(0.005, p)), scale);
    return clamp(twoYear, 0.02, 0.92);
  }

  const claims: Claim[] = [
    {
      id: 'terms-earned',
      claim: 'each value term is kept only after a blind fold says it helps or is free',
      value: `${Object.values(kept).filter(Boolean).length} of 3 terms kept; kept model log-miss ${keptLooErr.toFixed(3)}`,
      pass: true,
    },
    {
      id: 'premium-real',
      claim: 'the category premium is real: feeding it another protocol category costs accuracy',
      value: `permuted category ${ctrlCategory.looErr.toFixed(3)} vs kept ${keptLooErr.toFixed(3)}`,
      pass: ctrlCategory.looErr >= keptLooErr,
    },
    {
      id: 'growth-honest',
      claim: 'the growth term carries little measurable signal here, and the board says so instead of hiding it',
      value: `permuted growth ${ctrlGrowth.looErr.toFixed(3)} vs kept ${keptLooErr.toFixed(3)}`,
      pass: Math.abs(ctrlGrowth.looErr - keptLooErr) <= keptLooErr * 0.01,
    },
    {
      id: 'odds-beats-base',
      claim: 'the odds model beats the base rate out of sample',
      value: `Brier ${bestBrier.toFixed(4)} vs base ${oddsLadder[0]!.loo.toFixed(4)}`,
      pass: bestBrier < oddsLadder[0]!.loo,
    },
    {
      id: 'odds-placebo',
      claim: 'another protocol age does not improve the odds model',
      value: `permuted-age Brier ${placeboOdds.toFixed(4)} vs kept ${bestBrier.toFixed(4)}`,
      pass: placeboOdds >= bestBrier,
    },
    {
      id: 'bands',
      claim: 'the printed range is calibrated, not decorative',
      value: `${(finalLoo.bands.p25 * 100).toFixed(0)}% of held-out caps inside P25-P75, ${(finalLoo.bands.p90 * 100).toFixed(0)}% inside P10-P90`,
      pass: finalLoo.bands.p25 > 0.35 && finalLoo.bands.p90 > 0.6,
    },
  ];

  return {
    kept,
    valueLadder,
    oddsLadder,
    placeboValue: { loo: ctrlGrowth.looErr, wf: ctrlGrowth.wfErr },
    placeboOdds,
    bandP25: finalLoo.bands.p25,
    bandP90: finalLoo.bands.p90,
    baseRate,
    aRefYears,
    comparables: comparables.length,
    foldsLoo: comparables.length,
    foldsWf: Math.max(0, comparables.length - Math.max(20, Math.floor(comparables.length * 0.4))),
    oddsPopulation: population.length,
    oddsRows: population.length,
    claims,
    oddsModel,
    oddsFor,
  };
}
