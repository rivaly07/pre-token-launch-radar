// Local probe: run the evidence layer on the sealed snapshot and print every number it produces.
// Not part of /output; used to check the model before a submission.
import { readFileSync } from 'node:fs';
import { buildEvidence, type CmpInput } from '../lib/evidence.ts';

const path = process.argv[2] ?? '/root/makefun/radar/kit-new/token-radar-01-kit/input/snapshot.json';
const snap = JSON.parse(readFileSync(path, 'utf8')) as {
  as_of: string;
  protocols: { slug: string; name: string; category: string | null; chains: string[]; tvl_usd: number; change_7d: number | null; mcap_usd: number | null; listed_at: string | null; gecko_id: string | null; symbol: string | null }[];
};

const asOf = Date.parse(`${snap.as_of}T00:00:00Z`);
function ageYears(listed: string | null): number | null {
  if (!listed) return null;
  const t = Date.parse(`${listed}T00:00:00Z`);
  if (!Number.isFinite(t)) return null;
  return (asOf - t) / (365.25 * 86400000);
}

const rows: CmpInput[] = snap.protocols.map((p) => ({
  slug: p.slug,
  name: p.name,
  category: p.category,
  tvl: p.tvl_usd ?? 0,
  mcap: p.mcap_usd ?? 0,
  change7d: p.change_7d,
  ageYears: ageYears(p.listed_at),
  chains: p.chains?.length ?? 0,
  hasToken: p.gecko_id !== null || p.symbol !== null,
}));

const t0 = Date.now();
const ev = buildEvidence({ protocols: rows, asOf: snap.as_of });
const ms = Date.now() - t0;

console.log(`evidence built in ${ms} ms over ${rows.length} protocols, ${ev.comparables} comparables`);
console.log('\nVALUE LADDER (median absolute % error; lower is better)');
for (const r of ev.valueLadder) {
  console.log(`  ${r.kept ? 'KEPT ' : '     '} ${(r.loo * 100).toFixed(1).padStart(6)}% LOO  ${(r.wf * 100).toFixed(1).padStart(6)}% WF  ${r.term}  — ${r.note}`);
}
console.log(`\nkept terms: premium=${ev.kept.premium} growth=${ev.kept.growth} maturity=${ev.kept.maturity}`);
console.log(`bands: P25-P75 covers ${(ev.bandP25 * 100).toFixed(1)}%, P10-P90 covers ${(ev.bandP90 * 100).toFixed(1)}%`);
console.log('\nODDS LADDER (Brier; lower is better)');
for (const r of ev.oddsLadder) {
  console.log(`  ${r.kept ? 'KEPT ' : '     '} ${r.loo.toFixed(4)} LOO  ${r.wf.toFixed(4)} WF  ${r.term} — ${r.note}`);
}
console.log(`\nodds features: [${ev.oddsModel.features.join(', ')}] weights=[${ev.oddsModel.weights.map((w) => w.toFixed(3)).join(', ')}]`);
console.log(`base rate ${ev.baseRate.toFixed(4)} over ${ev.oddsRows} protocols, aRef ${ev.aRefYears.toFixed(3)}y, placebo ${ev.placeboOdds.toFixed(4)}`);
for (const slug of ['arcus-perps', 'bittensor-dtao', 'aave-v3']) {
  const r = rows.find((x) => x.slug === slug);
  if (!r) continue;
  console.log(`  odds(${slug}) = ${(ev.oddsFor({ tvl: r.tvl, ageYears: r.ageYears, change7d: r.change7d, chains: r.chains, premium: 1 }) * 100).toFixed(1)}%`);
}
console.log('\nCLAIMS');
for (const c of ev.claims) console.log(`  ${c.pass ? 'PASS' : 'FAIL'}  ${c.id}: ${c.claim} — ${c.value}`);
