const R=window.RADAR;
const ROWS=R.rows;
const EV=R.evidence;
const $=s=>document.querySelector(s);
const $$=s=>[...document.querySelectorAll(s)];
const fmt=n=>n>=1e12?`$${(n/1e12).toFixed(2)}T`:n>=1e9?`$${(n/1e9).toFixed(2)}B`:n>=1e6?`$${(n/1e6).toFixed(2)}M`:n>=1e3?`$${(n/1e3).toFixed(1)}K`:`$${n.toFixed(0)}`;
const fmtPct=n=>`${(n*100).toFixed(1)}%`;
const fmtDays=d=>d==null?'not tracked':`${Math.round(d)}d (${(d/365.25).toFixed(2)}y)`;
const fmtLog=n=>n.toFixed(3);
const clamp=(v,a,b)=>Math.max(a,Math.min(b,v));
const HOURS=12;                     // 6 transactions plus a weekly touch over 12 weeks, at half an hour each
const netPerHour=r=>r.net_ev_usd/HOURS;

/* KPI strip */
function renderKPI(){
  const l=EV.value_ladder;
  const base=l[0], keptRow=l.filter(x=>x.kept&&!x.control).slice(-1)[0];
  const oddsBase=EV.odds_ladder[0], oddsKept=EV.odds_ladder.filter(x=>x.kept).slice(-1)[0];
  const cards=[
    ['Ranked',`${R.candidates_count}`,`${R.watchlist_size} watchlist &middot; ${R.off_list_size} off list &middot; ${R.below_floor_size} below floor`],
    ['Implied value in view',fmt(R.total_implied_value),`median ${fmt(ROWS[Math.floor(ROWS.length/2)].implied_value_usd)} &middot; range ${fmt(ROWS[0].implied_low_p25)}&ndash;${fmt(ROWS[0].implied_high_p75)} on rank 1`],
    ['Value model, blind',`${fmtLog(keptRow.loo)} log-miss`,`baseline curve ${fmtLog(base.loo)} &middot; ${EV.comparables} comparables, leave-one-out &amp; walk-forward`],
    ['Launch odds, blind',`Brier ${oddsKept.loo.toFixed(3)}`,`base rate ${EV.base_rate.toFixed(3)} &middot; ${EV.odds_rows} protocols &middot; ${EV.odds_features.join(' + ')}`],
    ['Range calibration',`${(EV.band_p25*100).toFixed(0)}% P25&ndash;P75`,`${(EV.band_p90*100).toFixed(0)}% inside P10&ndash;P90 of held-out caps`],
    ['Worth farming',`FARM ${R.farm_count}`,`MARGINAL ${R.marginal_count} &middot; SKIP ${R.skip_count}`]
  ];
  $('#kpi').innerHTML=cards.map(([label,val,sub])=>`<div class=kpi-card><div class=kpi-label>${label}</div><div class=kpi-value>${val}</div>${sub?`<div class=kpi-sub>${sub}</div>`:''}</div>`).join('');
}

/* Evidence: the two blind ladders and the claim ledger */
function renderEvidence(){
  const tag=r=>r.control?'<span class="tag ctrl">control</span>':(r.kept?'<span class="tag kept">kept</span>':'<span class="tag drop">dropped</span>');
  $('#ev-value-note').innerHTML=`loss is mean absolute log error of predicted market cap over ${EV.folds_loo} leave-one-out folds and ${EV.folds_wf} walk-forward folds; lower is better`;
  $('#ev-value').innerHTML=`<table class=ev-table>
    <thead><tr><th>term</th><th class=n>leave-one-out</th><th class=n>walk-forward</th><th class=n>median error</th><th></th></tr></thead>
    <tbody>${EV.value_ladder.map(r=>`<tr class="${r.control?'ctrl-row':''}">
      <td><strong>${esc(r.term)}</strong><div class=ev-termnote>${esc(r.note)}</div></td>
      <td class=n>${fmtLog(r.loo)}</td>
      <td class=n>${fmtLog(r.wf)}</td>
      <td class=n>${(r.loo_pct*100).toFixed(0)}%</td>
      <td>${tag(r)}</td></tr>`).join('')}</tbody></table>`;

  $('#ev-odds').innerHTML=`<table class=ev-table>
    <thead><tr><th>term added in order</th><th class=n>Brier LOO</th><th class=n>Brier WF</th><th></th></tr></thead>
    <tbody>${EV.odds_ladder.map(r=>`<tr>
      <td><strong>${esc(r.term)}</strong><div class=ev-termnote>${esc(r.note)}</div></td>
      <td class=n>${r.loo.toFixed(4)}</td>
      <td class=n>${r.wf.toFixed(4)}</td>
      <td>${r.kept?'<span class="tag kept">kept</span>':'<span class="tag drop">dropped</span>'}</td></tr>`).join('')}</tbody></table>
    <p class=ev-note>Odds for a row: one minus the hazard the fitted model gives it, scaled from the snapshot's median tracked age ${EV.a_ref_years.toFixed(2)}y to the plan's 2-year horizon, clamped to 2&ndash;92%. Weights on the standardised features: ${EV.odds_features.map((f,i)=>`${esc(f)} ${EV.odds_weights[i+1].toFixed(2)}`).join(', ')}.</p>`;

  $('#claims').innerHTML=`<h3>Claims, each computed here</h3><div class=claim-grid>${EV.claims.map(c=>`
    <div class="claim ${c.pass?'ok':'bad'}">
      <div class=claim-id>${c.pass?'&#10003;':'!'} ${esc(c.id)}</div>
      <div class=claim-text>${esc(c.claim)}</div>
      <div class=claim-val>${esc(c.value)}</div>
    </div>`).join('')}</div>`;
}

/* Cohort accounting bar */
function renderCohort(){
  const b=R.setaside_breakdown;
  const chips=[
    ['Total protocols',`${R.total_protocols}`],
    ['Candidates ranked',`${R.candidates_count}`],
    ['Set aside: CEX',`${b['CEX']}`],
    ['Set aside: Liquid Staking',`${b['Liquid Staking']}`],
    ['Set aside: Bridge',`${b['Bridge']}`],
    ['Set aside: Canonical Bridge',`${b['Canonical Bridge']}`],
    ['Set aside: versioned',`${b['versioned']}`],
    ['Set aside: wrapped/staked',`${b['wrapped/staked']}`],
    ['Set aside: Liquid Restaking',`${b['Liquid Restaking']}`],
    ['Set aside: Restaked BTC',`${b['Restaked BTC']}`],
    ['Token + cap (comparables)',`${R.with_token_with_cap}`],
    ['Token, no usable cap',`${R.with_token_no_cap}`]
  ];
  $('#cohort').innerHTML=`<div class=cohort-head>Every protocol in the snapshot, accounted for</div><div class=cohort-row>${chips.map(([l,v])=>`<span class=cohort-chip><strong>${v}</strong> ${l}</span>`).join('')}</div>`;
}

/* Filters & tabs */
let activeTab='all', activeVerdict='all', activeCat='all', activeChain='all', searchText='';
function renderTabs(){
  const items=[
    ['all',`All ${R.candidates_count}`],
    ['watchlist',`Watchlist ${R.watchlist_size}`],
    ['off-list',`Off list ${R.off_list_size}`],
    ['below-floor',`Below floor ${R.below_floor_size}`]
  ];
  $('#tabs').innerHTML=items.map(([k,label])=>`<button class="tab${activeTab===k?' active':''}" data-tab="${k}">${label}</button>`).join('')
    +[['FARM',`FARM ${R.farm_count}`],['MARGINAL',`MARGINAL ${R.marginal_count}`],['SKIP',`SKIP ${R.skip_count}`]]
      .map(([k,label])=>`<button class="tab v${activeVerdict===k?' active':''}" data-verdict="${k}">${label}</button>`).join('');
  $$('#tabs .tab').forEach(b=>b.onclick=()=>{
    if(b.dataset.verdict){activeVerdict=activeVerdict===b.dataset.verdict?'all':b.dataset.verdict;}
    else{activeTab=b.dataset.tab;activeVerdict='all';}
    renderTabs();renderTable();
  });
  const cats=[...new Set(ROWS.map(r=>r.category))].sort();
  $('#cat').innerHTML=`<option value="all">All categories</option>`+cats.map(c=>`<option value="${esc(c)}"${activeCat===c?' selected':''}>${esc(c)}</option>`).join('');
  $('#cat').onchange=e=>{activeCat=e.target.value;renderTable()};
  const chains=[...new Set(ROWS.flatMap(r=>r.chains))].sort();
  $('#chain').innerHTML=`<option value="all">All chains</option>`+chains.map(c=>`<option value="${esc(c)}"${activeChain===c?' selected':''}>${esc(c)}</option>`).join('');
  $('#chain').onchange=e=>{activeChain=e.target.value;renderTable()};
  $('#search').oninput=e=>{searchText=e.target.value.toLowerCase();renderTable()};
}

/* Table */
const COLS=['rank','name','category','chains','tvl_usd','change_7d','age_days','implied_value_usd','launch_odds','verdict','net_ev_usd','net_per_h'];
const LABELS={rank:'#',name:'Protocol',category:'Category',chains:'Chains',tvl_usd:'TVL',change_7d:'7d Δ',age_days:'No token for',implied_value_usd:'Implied value',launch_odds:'Odds',verdict:'Verdict',net_ev_usd:'Net EV',net_per_h:'Net / h'};
let sortCol='rank', sortDir=1;
const TIPS={
  tvl_usd:'total value locked, from the snapshot',
  change_7d:'seven-day TVL change, measured against the category median when pricing',
  age_days:'days since the listing date with no token recorded',
  implied_value_usd:'value if it launches × launch odds',
  launch_odds:'one minus the hazard the fitted model gives it at a two-year horizon',
  net_ev_usd:'expected airdrop at a $3,100 position and a 7% drop share, minus gas over 12 weeks',
  net_per_h:'net EV over the 12 hours the plan costs',
  verdict:'FARM when net EV passes $5 and the airdrop beats twice the fees'
};
const sortVal=(r,c)=>c==='net_per_h'?netPerHour(r):r[c];
function chainCell(chains){
  if(!chains||!chains.length) return '&mdash;';
  const rest=chains.length-3;
  return esc(chains.slice(0,3).join(', '))+(rest>0?` <span class=chain-more>+${rest}</span>`:'');
}
function filtered(){
  return ROWS.filter(r=>{
    if(activeTab!=='all' && r.status!==activeTab) return false;
    if(activeVerdict!=='all' && r.verdict!==activeVerdict) return false;
    if(activeCat!=='all' && r.category!==activeCat) return false;
    if(activeChain!=='all' && !r.chains.includes(activeChain)) return false;
    if(searchText && ![r.name,r.slug,r.category].some(s=>String(s).toLowerCase().includes(searchText))) return false;
    return true;
  });
}
function renderTable(){
  const rows=filtered().sort((a,b)=>{
    let av=sortVal(a,sortCol), bv=sortVal(b,sortCol);
    if(typeof av==='string'){av=av.toLowerCase();bv=bv.toLowerCase();}
    if(av<bv) return -sortDir;
    if(av>bv) return sortDir;
    return a.rank-b.rank;
  });
  $('#board thead').innerHTML=`<tr>${COLS.map(c=>`<th data-col="${c}" title="${TIPS[c]||''}" class="${c===sortCol?'sorted':''}">${LABELS[c]}</th>`).join('')}</tr>`;
  $$('#board thead th').forEach(t=>t.onclick=()=>{const c=t.dataset.col;sortDir=c===sortCol?-sortDir:1;sortCol=c;renderTable()});
  $('#board tbody').innerHTML=rows.map(r=>{
    const barW=clamp((r.implied_high_p75-r.implied_low_p25)/r.implied_value_usd*100,2,100);
    const barL=clamp(r.implied_low_p25/r.implied_high_p75*100/2,0,99);
    return `<tr data-slug="${r.slug}" onclick="openDetail('${r.slug}')">
      <td class=mono>${r.rank}</td>
      <td><strong>${esc(r.name)}</strong><br><span class=slug>${esc(r.slug)}</span></td>
      <td>${esc(r.category)}</td>
      <td class=mono title="${esc(r.chains.join(', '))}">${chainCell(r.chains)}</td>
      <td class=mono>${fmt(r.tvl_usd)}</td>
      <td class="mono ${r.change_7d<0?'neg':''}">${r.change_7d==null?'&mdash;':(r.change_7d>=0?'+':'')+r.change_7d.toFixed(1)+'%'}</td>
      <td class=mono>${r.age_days==null?'&mdash;':Math.round(r.age_days)+'d'}</td>
      <td class=mono><strong>${fmt(r.implied_value_usd)}</strong><div class=barcell><span style="left:${barL}%;width:${barW}%"></span></div></td>
      <td class=mono>${(r.launch_odds*100).toFixed(0)}%</td>
      <td><span class="verdict ${r.verdict}">${r.verdict}</span></td>
      <td class="mono ${r.net_ev_usd<0?'neg':''}">${fmt(r.net_ev_usd)}</td>
      <td class="mono ${netPerHour(r)<0?'neg':''}">${fmt(netPerHour(r))}</td>
    </tr>`;
  }).join('');
  $('#board tbody').insertAdjacentHTML('afterbegin',`<tr class=countline><td colspan="${COLS.length}">${rows.length} of ${ROWS.length} rows &middot; ${fmt(rows.reduce((s,r)=>s+r.implied_value_usd,0))} implied in view &middot; sorted by ${LABELS[sortCol]} ${sortDir===1?'ascending':'descending'}</td></tr>`);
}
function esc(s){return String(s==null?'':s).replace(/[&<>"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]))}

/* Detail */
function openDetail(slug){
  const r=ROWS.find(x=>x.slug===slug);if(!r)return;
  history.replaceState(null,'',`?mode=detail&slug=${slug}`);
  $('#detail').hidden=false;
  document.body.classList.add('detail-open');
  $$('#board tbody tr').forEach(t=>t.classList.toggle('selected',t.dataset.slug===slug));
  renderDetail(r);
}

/* Kept in a named handler so the row still opens even when the listener is bound once. */
window.openDetail=openDetail;
function closeDetail(){
  $('#detail').hidden=true;
  document.body.classList.remove('detail-open');
  history.replaceState(null,'',location.pathname);
  $$('#board tbody tr').forEach(t=>t.classList.remove('selected'));
}
$('#close-detail').onclick=closeDetail;

function renderDetail(r){
  const p10=r.implied_low_p10/r.implied_value_usd*100;
  const p25=r.implied_low_p25/r.implied_value_usd*100;
  const p75=r.implied_high_p75/r.implied_value_usd*100;
  const p90=r.implied_high_p90/r.implied_value_usd*100;
  const sorted=ROWS.map(x=>x.implied_value_usd).sort((a,b)=>b-a);
  const loRank=sorted.findIndex(v=>v<=r.implied_low_p25)+1;
  const hiRank=sorted.findIndex(v=>v<=r.implied_high_p75)+1;
  const rankRange=loRank===hiRank?`#${loRank}`:`#${hiRank}&ndash;#${loRank}`;

  $('.d-head').innerHTML=`<h2>${esc(r.name)} <span class=slug>${esc(r.slug)}</span></h2>
    <div class=meta>Rank #${r.rank} &middot; ${esc(r.category)} &middot; ${esc(r.chains.slice(0,6).join(', '))}${r.chains.length>6?` +${r.chains.length-6} more`:''} &middot; range rank ${rankRange} &middot; <span class="verdict ${r.verdict}">${r.verdict}</span></div>`;

  $('.d-barbox').innerHTML=`
    <span class="d-bar-p10" style="width:${p10}%"></span>
    <span class="d-bar-p25" style="left:${p10}%;width:${Math.max(1,p25-p10)}%"></span>
    <span class="d-bar-p75" style="left:${p25}%;width:${Math.max(1,p75-p25)}%"></span>
    <span class="d-bar-p90" style="left:${p75}%;width:${Math.max(1,p90-p75)}%"></span>`;
  $('.d-value').innerHTML=`<span class=dv-main>${fmt(r.implied_value_usd)}</span>
    <span class=dv-range>P10 ${fmt(r.implied_low_p10)} &middot; P25 ${fmt(r.implied_low_p25)} &middot; P75 ${fmt(r.implied_high_p75)} &middot; P90 ${fmt(r.implied_high_p90)}</span>`;

  const comps=r.nearest_comparables||[];
  $('.d-comps').innerHTML=`<h3>Nearest comparables by TVL</h3>`+comps.map(c=>`
    <div class=comp-row><span class=comp-name>${esc(c.name)}</span><span class=comp-mcap>${fmt(c.mcap_usd)} mcap &middot; ${fmt(c.tvl_usd)} TVL</span></div>`).join('');

  const made=[
    `TVL ${fmt(r.tvl_usd)} on ${esc(r.cheapest_chain)} (cheapest chain it records)`,
    `Forward TVL ${fmt(r.forward_tvl_usd)}: 7-day change ${r.change_7d==null?'not tracked':r.change_7d.toFixed(1)+'%'}, clamped to &plusmn;20%`,
    `Size curve exp(${R.size_curve_intercept}) &times; TVL^${R.size_curve_exponent} = ${fmt(r.size_curve_usd)}`,
    `Category premium ${r.category_premium.toFixed(3)}&times; from ${r.category_premium_n} peers`,
    `Maturity ${r.model.maturity_multiplier.toFixed(2)}&times; for ${r.age_days==null?'an untracked listing':Math.round(r.age_days)+' days with no token'}`,
    `Value if it launches ${fmt(r.value_if_launch_usd)}`,
    `Launch odds ${(r.launch_odds*100).toFixed(1)}% (peer hazard ${r.launch_lambda.toFixed(3)}/y over ${r.launch_peers} peers, 1/&lambda; ${r.launch_years_to_launch.toFixed(1)}y)`,
    `Implied value ${fmt(r.implied_value_usd)}${r.model.clamped?' &mdash; clamped: '+esc(r.model.clamp_reason):''}`
  ];
  $('.d-made').innerHTML=made.map(t=>`<li>${t}</li>`).join('');

  const ft=r.farm_table||[], deposits=[1000,3100,10000], drops=[0.035,0.07,0.14];
  let farmHtml=`<h3>Farm EV by deposit and drop share &mdash; gas on ${esc(r.cheapest_chain)} at $${r.gas_per_tx.toFixed(2)}/tx, 18 transactions over 12 weeks</h3>
    <div class=farm-grid><div class=farm-cell><div class=farm-cell-head>deposit</div>${deposits.map(d=>`<div class=farm-cell-row><span>$${d.toLocaleString()}</span><span>&mdash;</span></div>`).join('')}</div>`;
  drops.forEach((ds,di)=>{
    farmHtml+=`<div class=farm-cell><div class=farm-cell-head>${(ds*100).toFixed(1)}% reaches farmers</div>`;
    deposits.forEach((d,depi)=>{
      const cell=ft[depi]?.[di];
      farmHtml+=cell
        ? `<div class="farm-cell-row ${cell.net_ev_usd>=0?'pos':'neg'}"><span>${fmt(cell.airdrop_usd)} drop</span><span>${fmt(cell.net_ev_usd)} net</span></div>`
        : `<div class=farm-cell-row><span>&mdash;</span><span>&mdash;</span></div>`;
    });
    farmHtml+='</div>';
  });
  $('.d-farm-table').innerHTML=farmHtml+'</div>';

  const steps=r.farm_steps||[];
  $('.d-steps').innerHTML=`<h3>Farm plan &mdash; ${steps.length} steps, ${fmt(r.net_ev_usd)} net on a $3,100 position, ${fmt(netPerHour(r))} per hour of work</h3><ol>`+steps.map(s=>`<li>${esc(s)}</li>`).join('')+'</ol>';
}

/* Method footer */
function renderMethod(){
  const l=EV.value_ladder, kept=l.filter(x=>x.kept&&!x.control);
  $('#method').innerHTML=`
    <h3>Method &amp; limits</h3>
    <div class=method-grid>
      <div>
        <h4>Value if it launches</h4>
        <ol>
          <li>Size curve: OLS of ln(mcap) on ln(tvl) over ${EV.comparables} comparables &rarr; exp(${R.size_curve_intercept}) &times; TVL^${R.size_curve_exponent}; in-sample miss ${(R.curve_ape*100).toFixed(1)}% against ${(R.flat_ape*100).toFixed(1)}% for one flat multiple.</li>
          <li>Category premium: the category's own median log residual, shrunk by w=n/(n+5); thin categories fall back to ${R.global_premium.toFixed(3)}.</li>
          <li>Growth: forward TVL from the 7-day change, clamped to &plusmn;20% so one week cannot swing the board.</li>
          <li>Maturity: 0.85 + 0.15 &times; min(age,3)/3, 1.0 when the listing is not tracked. Age is not counted twice: it is in the odds too.</li>
          <li>Guards: no row above 4&times; its own TVL or $1.5B, and the build fails rather than ship one.</li>
        </ol>
      </div>
      <div>
        <h4>Launch odds</h4>
        <ol>
          <li>A hazard fitted on the protocols' own record: does the protocol record a token at all, given its age with no token, its category's price, its size and its growth.</li>
          <li>Blind folds: leave-one-out over ${EV.odds_rows} protocols, then walk-forward over the ones listed later. Brier ${EV.odds_ladder.filter(x=>x.kept).slice(-1)[0].loo.toFixed(3)} against a base rate of ${EV.base_rate.toFixed(3)}.</li>
          <li>Scaled from the median tracked age ${EV.a_ref_years.toFixed(2)}y to the plan's 2-year horizon and clamped to 2&ndash;92%: nothing certain, nothing hopeless.</li>
          <li>It is a hazard, not a forecast of whether a token arrives. The peer &lambda; on each row is a second, cruder estimate shown beside it.</li>
        </ol>
      </div>
      <div>
        <h4>Honesty</h4>
        <ol>
          <li>The range is wide on purpose: P25 is about &times;${R.range_p25.toFixed(2)} and P75 about &times;${R.range_p75.toFixed(2)} of the point estimate, and ${(EV.band_p25*100).toFixed(0)}% of held-out caps land inside P25&ndash;P75 (${(EV.band_p90*100).toFixed(0)}% inside P10&ndash;P90).</li>
          <li>${kept.length} of 3 candidate terms survived the folds; the ones that did not are printed with their cost anyway.</li>
          <li>Farm EV assumes 7% of implied value reaches farmers, with 3.5% and 14% shown beside it; fees use a stated gas table ($0.02 Solana, $0.05 Base, $0.10 Arbitrum, $0.30 Optimism or Polygon, $3.00 Ethereum) on the cheapest chain the protocol records, over 18 transactions.</li>
          <li>Nothing here is investment advice, and no number on this page is a promise. The snapshot is ${R.as_of}; the page has no network.</li>
        </ol>
      </div>
    </div>`;
}

/* Init */
function init(){
  renderKPI();
  renderEvidence();
  renderCohort();
  renderTabs();
  renderTable();
  renderMethod();
  const p=new URLSearchParams(location.search);
  if(p.get('mode')==='detail'&&p.get('slug')) openDetail(p.get('slug'));
  else if(p.get('mode')==='filter'){activeVerdict=p.get('verdict')||'FARM';renderTabs();renderTable();}
  document.body.dataset.ready='1';
}
init();
