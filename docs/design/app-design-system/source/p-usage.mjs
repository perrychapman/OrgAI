// Usage as a working page: switching the period or the chart metric animates every number and mark that depends on it.
import { spacer, av, mono, btn, link, count, body, card, select, g, tileStat, rank, legend, meter } from './site.mjs'

const SERIES = [['Harbor Notes API', 's1'], ['Acme Corp FY25 audit', 's2'], ['Lantern Mobile App', 's3'], ['Birch Street Clinic', 's4'], ['Quarry Data Pipeline', 's5']]
const slot = (i) => `<div class="og-slot {{b.o${i}}}" style="--i: ${i}"><div class="og-bar is-stack" style="height: {{b.h${i}}}">${[0, 1, 2, 3, 4].map((k) => `<i class="k${k + 1}" style="flex-grow: {{b.s${i}_${k}}}"></i>`).join('')}</div></div>`
const statCard = (k, label) => `<div class="og-card c3"><div class="og-card-b" style="padding-top: 14px; gap: 2px"><span class="og-stat-label">${label}</span><span class="og-stat-value">{{st.${k}.v}}</span><span class="og-delta {{st.${k}.dir}}">{{st.${k}.d}}</span><div class="og-spark {{wipe}}" aria-hidden="true"><svg viewBox="0 0 100 28" preserveAspectRatio="none"><path class="a" d="{{st.${k}.area}}"/><path class="l" d="{{st.${k}.line}}"/></svg><i style="bottom: {{st.${k}.dot}}"></i></div></div></div>`
const rankRow = (i, [name, c]) => `<div><b><i class="og-sw" style="--c: var(--chart-${c})"></i>${name}</b><span class="og-mono">{{rk.v${i}}}</span><div class="og-meter" style="--c: var(--chart-${c})"><span style="width: {{rk.w${i}}}"></span></div></div>`

// Efficiency as one picture: a typical run drawn to scale, with a numbered key. The four measures annotate the picture.
const lane = (i, hue, name, bars) => `<span class="n">${av(i, hue)}<span>${name}</span></span><div class="og-lane">${bars}</div>`
const lb = (l, w, cls = '') => `<i class="${cls}" style="--l: ${l}%; --w: ${w}%"></i>`
const pin = (n, l) => `<span class="og-num" style="--l: ${l}%">${n}</span>`
const EFFICIENCY = `<section class="og-card c12"><div class="og-card-h"><h2>Efficiency</h2>${spacer}${btn('Table', 'is-ghost is-sm')}</div><div class="og-card-b og-eff-wrap"><div class="og-eff">
<div><p class="og-eff-t">The typical run of 96, drawn to scale.</p>
<div class="og-lanes" role="img" aria-label="Timeline of a typical 9 minute run. The lead plans, then three reports work one after another; the third returned nothing.">
${lane('OR', 8, 'Lead', lb(0, 6, 'is-lead') + lb(6, 82, 'is-wait') + lb(88, 12, 'is-lead'))}
${lane('IM', 1, 'Report 1', lb(7, 39) + pin(1, 7))}
${lane('RE', 3, 'Report 2', lb(47, 27) + pin(2, 46.5))}
${lane('TE', 6, 'Report 3', lb(75, 12, 'is-none') + pin(3, 81))}
<div class="og-lane-axis"><span>0</span><span>3m</span><span>6m</span><span>9m</span></div>
</div>
<div class="og-legend"><span style="--c: var(--accent-text)">Lead working</span><span>Report working</span><span class="is-line">Lead waiting on reports</span><span class="is-hatch">Returned nothing</span></div></div>
<div class="og-key">
<div><span class="og-num">1</span><b>2s</b><span><strong>Time to first report.</strong> The lead hands work on almost at once.</span></div>
<div><span class="og-num">2</span><b>1.0×</b><span><strong>Overlap.</strong> Reports work one after another, not side by side.</span></div>
<div><span class="og-num">3</span><b>10%</b><span><strong>No result.</strong> 15 agents returned nothing; a tenth of tokens went to them.</span></div>
<div><span class="og-num">4</span><b>$0.63</b><span><strong>Median run.</strong> Half of runs cost less. Two cost over $6; the dearest was $14.20.</span><div class="og-strip-wrap"><div class="og-strip" role="img" aria-label="Cost of each of 96 runs on a log scale. Median 63 cents; two runs above 6 dollars."><i style="--l: 12.2%; --b: 4px"></i><i style="--l: 72.3%; --b: 14px"></i><i style="--l: 69.0%; --b: 24px"></i><i style="--l: 65.7%; --b: 34px"></i><i style="--l: 62.3%; --b: 4px"></i><i style="--l: 59.0%; --b: 14px"></i><i style="--l: 55.6%; --b: 24px"></i><i style="--l: 52.3%; --b: 34px"></i><i style="--l: 49.0%; --b: 4px"></i><i style="--l: 45.6%; --b: 14px"></i><i style="--l: 42.3%; --b: 24px"></i><i style="--l: 39.0%; --b: 34px"></i><i style="--l: 35.6%; --b: 4px"></i><i style="--l: 32.3%; --b: 14px"></i><i style="--l: 28.9%; --b: 24px"></i><i style="--l: 25.6%; --b: 34px"></i><i style="--l: 22.3%; --b: 4px"></i><i style="--l: 18.9%; --b: 14px"></i><i style="--l: 15.6%; --b: 24px"></i><i style="--l: 12.2%; --b: 34px"></i><i style="--l: 72.3%; --b: 4px"></i><i style="--l: 69.0%; --b: 14px"></i><i style="--l: 65.7%; --b: 24px"></i><i style="--l: 62.3%; --b: 34px"></i><i style="--l: 59.0%; --b: 4px"></i><i style="--l: 55.6%; --b: 14px"></i><i style="--l: 52.3%; --b: 24px"></i><i style="--l: 49.0%; --b: 34px"></i><i style="--l: 45.6%; --b: 4px"></i><i style="--l: 42.3%; --b: 14px"></i><i style="--l: 39.0%; --b: 24px"></i><i style="--l: 35.6%; --b: 34px"></i><i style="--l: 32.3%; --b: 4px"></i><i style="--l: 28.9%; --b: 14px"></i><i style="--l: 25.6%; --b: 24px"></i><i style="--l: 22.3%; --b: 34px"></i><i style="--l: 18.9%; --b: 4px"></i><i style="--l: 15.6%; --b: 14px"></i><i class="is-out" style="--l: 80.0%; --b: 4px"></i><i class="is-out" style="--l: 94.3%; --b: 4px"></i><u style="--l: 42.3%"></u></div><div class="og-lane-axis" style="position: relative; height: 16px"><span style="position: absolute; left: 11.6%; transform: translateX(-50%)">$0.10</span><span style="position: absolute; left: 50.0%; transform: translateX(-50%)">$1</span><span style="position: absolute; left: 88.4%; transform: translateX(-50%)">$10</span></div></div></div>
</div>
</div></div></section>`

export const USAGE_BODY = `
<div class="og-ctx"><p class="og-sum is-steady">{{range}} · <b>{{runsText}}</b> · costs are estimates</p>
<div class="og-seg" role="group" aria-label="Period"><button class="{{pc.pt}}" onClick="{{ pick.pt }}">Today</button><button class="{{pc.p7}}" onClick="{{ pick.p7 }}">Week</button><button class="{{pc.pm}}" onClick="{{ pick.pm }}">Month</button><button class="{{pc.pl}}" onClick="{{ pick.pl }}">Last month</button></div>
${select('Projects', 'All projects')}${select('Kinds', 'All kinds')}${spacer}${btn('Export')}</div>
${g(
  `<section class="og-card is-hero c8"><div class="og-card-h"><h2>Estimated cost</h2>${spacer}<span class="og-mono og-muted">{{label}}</span></div><div class="og-card-b"><div class="og-line" style="align-items: flex-end; gap: 8px 32px"><div class="og-stat"><span class="og-figure">{{hero.cost}}</span><span class="og-delta {{hero.dir}}">{{hero.delta}}</span></div><div class="og-stack" style="flex: 1 1 280px; gap: 6px"><div class="og-meter {{hero.mcls}}"><span style="width: {{hero.pct}}"></span></div><div class="og-line"><span>{{hero.limit}}</span>${spacer}<span class="og-muted">{{hero.pace}}</span></div></div></div></div></section>`,
  card('Plan limits', { right: link('AI providers', 'SetProviders'), span: 'c4' }, body(rank([['Claude · 5-hour window', '42%', 42], ['Claude · weekly', '61%', 61]]))),
  statCard('tokens', 'Tokens'), statCard('runs', 'Runs'), statCard('hours', 'Agent time'), statCard('per', 'Cost per run'),
  `<section class="og-card c8"><div class="og-card-h"><h2>Spend over time</h2>${spacer}<div class="og-seg" role="group" aria-label="Chart shows"><button class="{{mc.cost}}" onClick="{{ mpick.cost }}">Cost</button><button class="{{mc.tokens}}" onClick="{{ mpick.tokens }}">Tokens</button><button class="{{mc.runs}}" onClick="{{ mpick.runs }}">Runs</button></div>${btn('Table', 'is-ghost is-sm')}</div><div class="og-card-b">${legend(SERIES)}
<div class="og-chart" style="--h: 220px" role="img" aria-label="Totals stacked by project for the chosen period: by hour for today, by day otherwise"><div class="og-yaxis"><span>{{y.t0}}</span><span>{{y.t1}}</span><span>{{y.t2}}</span><span>{{y.t3}}</span><span>{{y.t4}}</span></div><div class="og-plot">${Array.from({ length: 30 }, (_, i) => slot(i)).join('')}</div><div class="og-xaxis"><span>{{x.a}}</span><span>{{x.b}}</span><span>{{x.c}}</span><span>{{x.d}}</span><b>{{x.e}}</b></div></div></div></section>`,
  `<section class="og-card c4"><div class="og-card-h"><h2>Where it went</h2>${spacer}${select('Group by', 'By project', 'By model', 'By role', 'By connection')}</div><div class="og-card-b"><div class="og-rank">${SERIES.map((s, i) => rankRow(i, s)).join('')}</div></div></section>`,
  EFFICIENCY,
  card('Runs worth a look', { right: select('Sort by', 'Cost with no result', 'Most spend', 'Longest'), span: 'c8' }, `<div class="og-scroll"><table class="og-table">
<thead><tr><th scope="col" style="width: 38%">Run</th><th scope="col" style="width: 24%">Project</th><th scope="col" style="width: 18%">Why</th><th scope="col" class="is-num" style="width: 10%">Time</th><th scope="col" class="is-num" style="width: 10%">Cost</th></tr></thead>
<tbody>
<tr><th scope="row">Summarise vendor contracts</th><td>Acme Corp FY25 audit</td><td>Most spend</td><td class="is-num">48m</td><td class="is-num">$14.20</td></tr>
<tr><th scope="row">Port the settings screen</th><td>Lantern Mobile App</td><td>Failed twice</td><td class="is-num">22m</td><td class="is-num">$6.05</td></tr>
<tr><th scope="row">Draft the partner draw</th><td>Birch Street Clinic</td><td>No result</td><td class="is-num">4m</td><td class="is-num">$0.57</td></tr>
<tr><th scope="row">Rename the notes route</th><td>Harbor Notes API</td><td>Not priced</td><td class="is-num">6m</td><td class="is-num">$0.84+</td></tr>
</tbody></table></div>`),
  card('Cost by tier', { span: 'c4' }, body(`<div class="og-rank"><div><b>Deep</b><span class="og-mono">{{tier.v0}}</span><div class="og-meter"><span style="width: {{tier.w0}}"></span></div></div><div><b>Everyday</b><span class="og-mono">{{tier.v1}}</span><div class="og-meter"><span style="width: {{tier.w1}}"></span></div></div></div>`, `<div class="og-line og-muted"><span>Lead alone: 13 runs, median $0.14</span></div><div class="og-line og-muted"><span>With reports: 21 runs, median $1.02</span></div>`)),
  `<section class="og-card c12"><div class="og-card-h"><h2>All runs</h2><span class="og-count">{{runs}}</span>${spacer}${btn('Show', 'is-sm', 'History')}</div></section>`
)}`

export const USAGE_SCRIPT = `
class Component extends DCLogic {
  componentDidMount() {
    var self = this;
    this.timer = setInterval(function () { var s = self.state || {}; if (s.anim != null && s.anim < 1) self.setState({ anim: Math.min(1, s.anim + 0.07) }); }, 33);
    this.auto = setInterval(function () { var s = self.state || {}, cur = s.period || 'pm'; if (s.autoP !== undefined && cur !== s.autoP) return; if (s.metric) return; var order = ['pm', 'pt', 'p7', 'pl'], next = order[(order.indexOf(cur) + 1) % 4]; self.setState({ from: cur, period: next, anim: 0, gen: (s.gen || 0) + 1, autoP: next }); }, 5000);
  }
  componentWillUnmount() { clearInterval(this.timer); clearInterval(this.auto); }
  renderVals() {
    var self = this, s = this.state || {};
    var period = s.period || 'pm', metric = s.metric || 'cost', from = s.from || period, gen = s.gen || 0;
    var anim = s.anim == null ? 1 : s.anim, ease = 1 - Math.pow(1 - anim, 3);
    var P = {
      pt: { i: 0, range: 'Today, 10 Dec', label: 'today, by the hour', vs: 'yesterday by this time', cost: 7.4, d: 1.2, dir: 'is-up', runs: 4, tokens: 0.6, hours: 1.1, per: 1.85, pct: 24, pace: 'On pace for $222', days: 15, seed: 2, x: ['00:00', '03:00', '07:00', '10:00', 'Now'] },
      p7: { i: 1, range: '4 Dec to 10 Dec', label: 'the last 7 days', vs: 'the 7 days before', cost: 48.2, d: 6.1, dir: 'is-up', runs: 21, tokens: 3.6, hours: 6.2, per: 2.3, pct: 24, pace: 'On pace for $222', days: 7, seed: 1, x: ['4 Dec', '5 Dec', '7 Dec', '9 Dec', 'Today'] },
      pm: { i: 2, range: '1 Dec to 10 Dec', label: 'this month', vs: 'the same days last month', cost: 71.6, d: 9.4, dir: 'is-down', runs: 34, tokens: 5.1, hours: 10.5, per: 2.1, pct: 24, pace: 'On pace for $222', days: 10, seed: 1, x: ['1 Dec', '3 Dec', '6 Dec', '8 Dec', 'Today'] },
      pl: { i: 3, range: '1 Nov to 30 Nov', label: 'last month', vs: 'October', cost: 241.9, d: 33, dir: 'is-up', runs: 128, tokens: 19.8, hours: 44, per: 1.89, pct: 81, pace: 'Month closed', days: 30, seed: 4, x: ['1 Nov', '8 Nov', '15 Nov', '22 Nov', '30 Nov'] }
    };
    var W = [1.2, 0.9, 0.8, 0.4, 0.2], MK = { cost: [1, 1, 1, 1, 1], tokens: [0.7, 1.3, 1.1, 0.6, 1.6], runs: [1.4, 0.6, 1, 0.5, 0.9] };
    var val = function (p, m, i, k) {
      var b = (i + p.seed) % 7 > 4 ? 1 : 3 + ((i * 7 + p.seed * 5) % 5);
      return b * W[k] * (0.35 + ((i + k * 2 + p.seed) % 4) / 4) * MK[m][k];
    };
    var series = function (p, m) {
      var days = [], tot = [0, 0, 0, 0, 0], max = 0;
      for (var i = 0; i < 30; i++) {
        var on = i >= 30 - p.days, segs = [], sum = 0;
        for (var k = 0; k < 5; k++) { var v = on ? val(p, m, i, k) : 0; segs.push(v); sum += v; tot[k] += v; }
        if (sum > max) max = sum;
        days.push({ on: on, segs: segs, sum: sum });
      }
      return { days: days, tot: tot, max: max };
    };
    var to = P[period], fr = P[from];
    var lerp = function (a, b) { return a + (b - a) * ease; };
    var money = function (n) { return '$' + n.toFixed(2); };

    // chart: bars for the chosen period and metric
    var cur = series(to, metric), b = {};
    var scale = { cost: to.cost / series(to, 'cost').tot.reduce(function (a, c) { return a + c; }, 0), tokens: 0.9, runs: 0.35 }[metric];
    var rawMax = cur.max * scale, steps = [1, 2, 4, 5, 8, 10, 12, 16, 20, 24, 40, 60, 80, 100], top = steps[steps.length - 1];
    for (var q = 0; q < steps.length; q++) { if (steps[q] >= rawMax) { top = steps[q]; break; } }
    var tick = function (f) { var n = top * f; return metric === 'cost' ? '$' + n : metric === 'tokens' ? n * 10 + 'k' : String(n); };
    cur.days.forEach(function (d, i) {
      b['o' + i] = d.on ? '' : 'is-off';
      b['h' + i] = (d.on ? Math.max(1, (d.sum * scale / top) * 100) : 0).toFixed(1) + '%';
      for (var k = 0; k < 5; k++) b['s' + i + '_' + k] = (d.segs[k] || 0.0001).toFixed(3);
    });

    // numbers: tween from the previous period to the chosen one
    var costTo = series(to, 'cost'), costFr = series(fr, 'cost'), rk = {}, sumTo = 0, sumFr = 0;
    costTo.tot.forEach(function (v) { sumTo += v; }); costFr.tot.forEach(function (v) { sumFr += v; });
    var maxShare = Math.max.apply(null, costTo.tot) / sumTo;
    for (var r = 0; r < 5; r++) {
      rk['v' + r] = money(lerp(costFr.tot[r] / sumFr * fr.cost, costTo.tot[r] / sumTo * to.cost));
      rk['w' + r] = (costTo.tot[r] / sumTo / maxShare * 100).toFixed(1) + '%';
    }
    var cost = lerp(fr.cost, to.cost), deep = 0.62 + (to.seed % 3) * 0.035 + to.i * 0.01;
    var sparkOf = function (k, mult) {
      var pts = [], vals = [];
      for (var i = 0; i < 7; i++) vals.push(2 + ((i * (3 + k) + to.seed * 2 + to.i * 3) % 5) + i * mult);
      var mx = Math.max.apply(null, vals);
      vals.forEach(function (v, i) { pts.push((i / 6 * 100).toFixed(1) + ',' + (27 - v / mx * 24).toFixed(1)); });
      return { line: 'M' + pts.join(' L'), area: 'M0,28 L' + pts.join(' L') + ' L100,28Z', dot: (((vals[6] / mx) * 24 + 1) / 28 * 100).toFixed(1) + '%' };
    };
    var stat = function (v, d, dir, k, mult) { var sp = sparkOf(k, mult); return { v: v, d: d + ' vs before', dir: dir, line: sp.line, area: sp.area, dot: sp.dot }; };
    var pc = {}, pick = {}, mc = {}, mpick = {};
    Object.keys(P).forEach(function (k) { pc[k] = k === period ? 'is-active' : ''; pick[k] = function () { if (k !== period) self.setState({ from: period, period: k, anim: 0, gen: gen + 1 }); }; });
    ['cost', 'tokens', 'runs'].forEach(function (m) { mc[m] = m === metric ? 'is-active' : ''; mpick[m] = function () { self.setState({ metric: m }); }; });
    return {
      theme: this.props.theme || 'dark', range: to.range, label: to.label, runsText: Math.round(lerp(fr.runs, to.runs)) + ' runs', runs: String(Math.round(lerp(fr.runs, to.runs))),
      pc: pc, pick: pick, pInd: 'at' + to.i, mc: mc, mpick: mpick, mInd: 'at' + ['cost', 'tokens', 'runs'].indexOf(metric), wipe: gen ? 'w' + (gen % 2) : '',
      hero: { cost: money(cost), delta: money(lerp(fr.d, to.d)) + ' vs ' + to.vs, dir: to.dir, pct: to.pct + '%', mcls: to.pct >= 80 ? 'is-warn' : '', limit: to.pct + '% of your $300 monthly limit', pace: to.pace },
      st: {
        tokens: stat(lerp(fr.tokens, to.tokens).toFixed(1) + 'M', (to.tokens * 0.13).toFixed(1) + 'M', 'is-up', 1, 0.6),
        runs: stat(String(Math.round(lerp(fr.runs, to.runs))), String(Math.round(to.runs * 0.12)), 'is-up', 2, 0.9),
        hours: stat(lerp(fr.hours, to.hours).toFixed(to.hours < 10 ? 1 : 0) + 'h', (to.hours * 0.07).toFixed(1) + 'h', 'is-down', 3, -0.2),
        per: stat(money(lerp(fr.per, to.per)), '$0.08', 'is-up', 4, 0.2)
      },
      b: b, y: { t0: tick(1), t1: tick(0.75), t2: tick(0.5), t3: tick(0.25), t4: tick(0) }, x: { a: to.x[0], b: to.x[1], c: to.x[2], d: to.x[3], e: to.x[4] },
      rk: rk, tier: { v0: money(cost * deep) + ' · ' + Math.round(deep * 100) + '%', w0: Math.round(deep * 100) + '%', v1: money(cost * (1 - deep)) + ' · ' + Math.round((1 - deep) * 100) + '%', w1: Math.round((1 - deep) * 100) + '%' }
    };
  }
}
`
