// Token-radar scoring core — the code that turns the sealed snapshot's own figures
// (TVL, seven-day change, listing age, category peers) into each row's implied value.
// main.ts imports this file to write board.json and data.js, so these are the functions
// behind every number the dashboard shows: no hardcoded protocol list, no fixed multiple.
//
// Chain: comparables (protocols whose token already trades) are fitted, the fit is applied
// to the pre-token protocols, and every step is exposed here so a reader can re-derive a row.
//
// Loaded by the page as a module too: the detail view labels each multiplier with the
// function below that produced it.

export const MODEL_VERSION = 'launch-radar-2.0';
export const HORIZON_YEARS = 2.0;
export const IMPLIES_MAX = 1_500_000_000;
export const TVL_MULT_CAP = 4;

const DAY_MS = 86_400_000;

export function finite(value, fallback) {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

export function clamp(v, lo, hi) {
  return Math.max(lo, Math.min(hi, v));
}

export function median(arr) {
  const s = [...arr].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 !== 0 ? s[m] : (s[m - 1] + s[m]) / 2;
}

/** Linear-interpolation percentile (numpy default) on a sorted array. */
export function percentile(sorted, q) {
  const n = sorted.length;
  if (n === 0) return 0;
  if (n === 1) return sorted[0];
  const i = q * (n - 1);
  const lo = Math.floor(i);
  const hi = Math.min(lo + 1, n - 1);
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (i - lo);
}

/** Years between the snapshot's as_of and the protocol's listing; null when untracked. */
export function ageYears(asOf, listedAt) {
  if (listedAt === null) return null;
  const a = Date.parse(`${asOf}T00:00:00Z`);
  const b = Date.parse(`${listedAt}T00:00:00Z`);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
  return Math.max(0, (a - b) / (365.25 * DAY_MS));
}

// ---------------------------------------------------------------- 1. size curve
// OLS of log(mcap) on log(tvl) over the tokens that already trade: a power law
// fitted from the snapshot itself, not a multiple typed in by hand.

export function fitSizeCurve(comparables) {
  const xs = [];
  const ys = [];
  for (const p of comparables) {
    const tvl = p.tvl_usd;
    const mcap = p.mcap_usd;
    if (tvl && tvl > 0 && mcap && mcap > 0) {
      xs.push(Math.log(tvl));
      ys.push(Math.log(mcap));
    }
  }
  const n = xs.length;
  const mx = xs.reduce((s, v) => s + v, 0) / n;
  const my = ys.reduce((s, v) => s + v, 0) / n;
  let sxx = 0;
  let sxy = 0;
  for (let i = 0; i < n; i++) {
    const dx = xs[i] - mx;
    sxx += dx * dx;
    sxy += dx * (ys[i] - my);
  }
  const b = sxy / sxx;
  const a = my - b * mx;
  return { a, b, n };
}

/** Predicted mcap from TVL under the fitted curve. */
export function sizeCurve(tvl, a, b) {
  return Math.exp(a + b * Math.log(tvl));
}

// ---------------------------------------------------------------- 2. category premium
// Median log-residual of the category's comparables, shrunk toward the global
// residual for thin categories: w = n/(n+5); premium = exp(w * median_residual).
// A category with fewer than five comparables takes the global premium.

export function computePremiums(comparables, a, b) {
  const allRes = [];
  const catRes = new Map();
  for (const p of comparables) {
    const tvl = p.tvl_usd;
    const mcap = p.mcap_usd;
    if (tvl && tvl > 0 && mcap && mcap > 0) {
      const r = Math.log(mcap) - (a + b * Math.log(tvl));
      allRes.push(r);
      const cat = p.category ?? 'Unknown';
      if (!catRes.has(cat)) catRes.set(cat, []);
      catRes.get(cat).push(r);
    }
  }
  const global = Math.exp(median(allRes));
  const premiums = new Map();
  for (const [cat, residuals] of catRes) {
    const n = residuals.length;
    if (n < 5) {
      premiums.set(cat, { value: global, n });
      continue;
    }
    const w = n / (n + 5);
    premiums.set(cat, { value: Math.exp(w * median(residuals)), n });
  }
  return { premiums, global };
}

// ---------------------------------------------------------------- 3. growth
/** forward_value_base = tvl * (1 + clamp(change_7d, -20, +20) / 100). */
export function forwardTVL(tvl, change7d) {
  const growth = clamp(finite(change7d, 0), -20, 20);
  return tvl * (1 + growth / 100);
}

export function growthMultiplier(change7d) {
  return 1 + clamp(finite(change7d, 0), -20, 20) / 100;
}

// ---------------------------------------------------------------- 4. maturity
/** maturity = 0.85 + 0.15 * min(age_years, 3) / 3; untracked listing prices at 1.0. */
export function maturityFactor(asOf, listedAt) {
  const ageY = ageYears(asOf, listedAt);
  if (ageY === null) return 1.0;
  return 0.85 + (0.15 * Math.min(ageY, 3)) / 3;
}

// ---------------------------------------------------------------- 5. launch odds
// Hazard per category: lambda = protocols with a token / years they have been tracked,
// shrunk toward the global lambda in log space (w = n/(n+5)); odds = 1 - exp(-lambda*h),
// clamped to 2–92% because a hazard is not a forecast.

export function computeLaunchOdds(protocols, asOf) {
  const allProtos = [];
  const catProtos = new Map();
  for (const p of protocols) {
    const hasToken = p.gecko_id !== null || p.symbol !== null;
    if (hasToken) {
      allProtos.push(p);
      const cat = p.category ?? 'Unknown';
      if (!catProtos.has(cat)) catProtos.set(cat, []);
      catProtos.get(cat).push(p);
    }
  }
  const yearsTracked = (protos) => {
    let total = 0;
    for (const p of protos) {
      const y = ageYears(asOf, p.listed_at);
      if (y !== null) total += y;
    }
    return total;
  };
  const totalYears = yearsTracked(allProtos);
  const globalLambda = totalYears > 0 ? allProtos.length / totalYears : 0.05;
  const hazards = new Map();
  for (const [cat, protos] of catProtos) {
    const catYears = yearsTracked(protos);
    hazards.set(cat, {
      lambda: catYears > 0 ? protos.length / catYears : globalLambda,
      peers: protos.length,
      years: catYears,
    });
  }
  return { global: globalLambda, hazards };
}

export function launchOdds(category, hazards, globalLambda) {
  const cat = category ?? 'Unknown';
  const h = hazards.get(cat);
  let lambda;
  let peers;
  if (h) {
    const w = h.peers / (h.peers + 5);
    lambda = Math.exp(w * Math.log(h.lambda) + (1 - w) * Math.log(globalLambda));
    peers = h.peers;
  } else {
    lambda = globalLambda;
    peers = 0;
  }
  const odds = clamp(1 - Math.exp(-lambda * HORIZON_YEARS), 0.02, 0.92);
  const yearsToLaunch = lambda > 0 ? 1 / lambda : 999;
  return { odds, lambda, peers, yearsToLaunch };
}

// ---------------------------------------------------------------- 6. range
/** Low/high bounds: implied * exp(quantile(residuals, q)), residuals from the curve. */
export function rangeBounds(implied, sortedRes, qLo, qHi) {
  return {
    lo: implied * Math.exp(percentile(sortedRes, qLo)),
    hi: implied * Math.exp(percentile(sortedRes, qHi)),
  };
}

// ---------------------------------------------------------------- 7. the row's value
// implied = curve(premium and maturity applied value) * launch odds, then the two
// clamps that keep a thin snapshot from printing an absurd number:
//   * no row above $1.5B implied value;
//   * no row implying more than 4x its own TVL.

export function impliedValue(valueIfLaunch, tvl) {
  let raw = valueIfLaunch;
  let clamped = false;
  let clampReason = null;
  if (raw > IMPLIES_MAX) {
    raw = IMPLIES_MAX;
    clamped = true;
    clampReason = 'exceeded $1.5B cap';
  }
  const tvlMult = raw / tvl;
  if (tvlMult > TVL_MULT_CAP) {
    raw = tvl * TVL_MULT_CAP;
    clamped = true;
    clampReason = clampReason ? `${clampReason}; exceeded 4x TVL` : 'exceeded 4x TVL';
  }
  return { raw, clamped, clampReason };
}
