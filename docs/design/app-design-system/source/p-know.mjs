// Knowledge: the details are the page. A narrow list (or the graph) picks an item; the wide panel shows it in full.
// List and Graph are two views of the same items; click a row, a node or a linked item to open it.
import { spacer, btn, chip, search, select, ctx } from './site.mjs'

const KIND = { person: 'Person', org: 'Organisation', decision: 'Decision', risk: 'Risk', note: 'Note' }
const N = [
  ['n3', 'risk', 'Depreciation changed', 'Equipment depreciation method differs from last year', 'Last year used straight-line over five years. This year’s schedule uses reducing balance, which changes the claim.', 'Analyst', 'Compare the prior-year return', '1m', 19, 30],
  ['n7', 'decision', 'Move to quarterly draws', 'Move to quarterly draws', 'Both partners agreed to take draws quarterly from April to smooth cash flow.', 'Orchestrator', 'Draft the partner draw', '1m', 86, 12],
  ['n2', 'person', 'Dr Mara Quinn', 'Dr Mara Quinn signs for the clinic', 'Managing partner. Signs the return and answers questions on the accounts.', 'You', 'Added by hand', '1m', 36, 9],
  ['n4', 'note', 'Prior-year comparison', 'Prior-year comparison', 'A line-by-line comparison of this year’s draft with the FY24 return. Three lines differ by more than 10%.', 'Analyst', 'Compare the prior-year return', '1m', 15, 10],
  ['n8', 'note', 'Partner draw schedule', 'Partner draw schedule', 'The sheet that sets each partner’s draw for the year. Version 2 reflects quarterly draws.', 'Orchestrator', 'Draft the partner draw', '1h', 62, 9],
  ['n5', 'decision', 'Reducing balance from FY25', 'Use reducing balance from FY25', 'The bookkeeper switched method in April. Nobody recorded who approved it.', 'Analyst', 'Read the fixed asset register', '3d', 17, 50],
  ['n1', 'org', 'Birch Street Clinic LLP', 'Birch Street Clinic LLP', 'The client. A two-partner medical practice with a 31 March year end.', 'Analyst', 'Read the engagement letter', '12d', 50, 30],
  ['n6', 'person', 'Dr Imre Vass', 'Dr Imre Vass is the second partner', 'Holds 40% of the partnership. Takes draws monthly today.', 'Analyst', 'Read the partnership deed', '12d', 78, 27],
  ['n9', 'org', 'Tally & Co', 'Tally & Co keeps the books', 'Outside bookkeeper. Sends the ledger export on the 5th of each month.', 'You', 'Added by hand', '12d', 55, 50],
  ['n10', 'risk', 'Two invoices missing', 'Invoices for March and October are missing', 'The ledger shows both payments, but no invoice is on file for either.', 'Analyst', 'Reconcile the ledger', '12d', 86, 41],
  ['n11', 'note', 'File by 31 January', 'File by 31 January', 'The return is due on 31 January. Allow a week for the partners to sign.', 'You', 'Added by hand', '12d', 76, 54]
].map(([id, k, label, title, text, by, src, when, x, y]) => ({ id, k, label, title, text, by, src, when, x, y, hub: true }))
// a, b, how a relates to b, how b relates to a, inferred
const E = [
  ['n2', 'n1', 'signs for', 'signed for by', 0], ['n6', 'n1', 'partner in', 'has as partner', 0], ['n9', 'n1', 'keeps books for', 'books kept by', 0],
  ['n3', 'n1', 'a risk for', 'has this risk', 0], ['n3', 'n4', 'found in', 'shows', 0], ['n3', 'n2', 'to raise with', 'should hear about', 1],
  ['n5', 'n3', 'led to', 'caused by', 1], ['n10', 'n9', 'to ask', 'asked about', 1], ['n10', 'n11', 'could delay', 'at risk from', 1],
  ['n7', 'n8', 'changes', 'changed by', 0], ['n7', 'n6', 'agreed by', 'agreed', 0], ['n11', 'n1', 'deadline for', 'must meet', 0], ['n8', 'n1', 'belongs to', 'has', 0]
]
// The graph gets packed in real use, so the drawing is packed too: 51 smaller items in rings around the named ones.
const POOL = {
  person: ['Nadia Okafor, practice manager', 'Tom Reyes, bookkeeper', 'Dr Lena Hart, locum', 'Priya Shah, payroll clerk', 'HMRC caseworker', 'Sam Doyle, landlord’s agent'],
  org: ['Northgate Bank', 'MedSupply Ltd', 'Harbour Leasing', 'City Council rates office', 'Clinic landlord', 'Payroll bureau'],
  decision: ['Capitalise the new scanner', 'Write off 2019 debtors', 'Keep the cash basis for VAT', 'Lease, not buy, the autoclave', 'Split locum costs by session'],
  risk: ['Locum paid without a contract', 'VAT on mixed supplies unclear', 'Petty cash not reconciled', 'Lease classified wrongly', 'Late payroll filing in June'],
  note: ['Ledger export · April', 'Ledger export · May', 'Bank statement · March', 'Fixed asset register', 'Partnership deed', 'Engagement letter', 'Scanner invoice', 'Lease agreement', 'Payroll summary · Q1', 'Rates bill', 'Minutes · 4 April', 'Draw sheet v1', 'Email from Dr Quinn', 'FY24 return', 'Depreciation schedule', 'October invoice query', 'March invoice query', 'Filing checklist', 'Signing pack', 'Call notes · 2 Dec', 'Supplier statement · MedSupply', 'Loan agreement', 'Insurance schedule', 'Mileage log', 'Capital account summary', 'Trial balance · March', 'VAT return · Q4', 'Aged debtors list', 'Payroll journal']
}
const QUOTA = { n1: 8, n3: 6, n9: 7, n6: 5, n2: 4, n10: 5, n7: 4, n5: 3, n4: 3, n8: 3, n11: 3 }
{
  const order = ['note', 'person', 'note', 'org', 'note', 'risk', 'note', 'decision'], used = { person: 0, org: 0, decision: 0, risk: 0, note: 0 }
  const hubs = N.slice(), who = ['Analyst', 'Orchestrator', 'You'], ages = ['2d', '3d', '5d', '8d', '12d']
  let c = 0
  for (const h of hubs) {
    const k = QUOTA[h.id]
    for (let i = 0; i < k; i++, c++) {
      let kind = order[c % order.length]
      if (used[kind] >= POOL[kind].length) kind = 'note'
      const title = POOL[kind][used[kind]++]
      let r = 7 + (i % 3) * 2.4, x, y
      const a = (c * 0.7) + (i * 2 * Math.PI) / k
      for (let tries = 0; tries < 8; tries++, r += 1.6) {
        x = Math.max(3, Math.min(97, h.x + r * Math.cos(a))); y = Math.max(4, Math.min(56, h.y + r * 0.86 * Math.sin(a)))
        if (!N.some((n) => Math.hypot(n.x - x, (n.y - y) * 1.16) < (n.hub ? 4.6 : 3))) break
      }
      const id = 'f' + c
      N.push({ id, k: kind, label: title, title, text: `Recorded while working on “${h.title}”.`, by: who[c % 3], src: h.src, when: ages[c % 5], x: +x.toFixed(1), y: +y.toFixed(1), hub: false })
      E.push([id, h.id, 'linked to', 'linked to', c % 4 === 0 ? 1 : 0])
      if (c % 9 === 4) E.push([id, hubs[(hubs.indexOf(h) + 3) % hubs.length].id, 'also mentions', 'mentioned in', 1])
    }
  }
}
const at = Object.fromEntries(N.map((n) => [n.id, n]))
const nLinks = (id) => E.filter((e) => e[0] === id || e[1] === id).length
const rowOf = (n) => `<button class="og-row {{rc.${n.id}}}" onClick="{{ pick.${n.id} }}"><i class="og-kdot kk-${n.k}" aria-hidden="true"></i><div class="og-row-main"><span class="og-row-title">${n.title}</span><span class="og-row-meta">${KIND[n.k]} · ${n.by} · ${nLinks(n.id)} link${nLinks(n.id) === 1 ? '' : 's'}</span></div><span class="og-mono og-muted">${n.when}</span></button>`
const dia = (n) => (n.hub ? Math.min(30, 15 + nLinks(n.id) * 1.2) : 10).toFixed(0)
const node = (n) => `<button class="og-gdot kk-${n.k}${n.hub ? ' is-hub' : ''}${n.y < 16 ? ' is-low' : ''}${n.x < 16 ? ' is-l' : n.x > 84 ? ' is-r' : ''} {{gc.${n.id}}}" style="left: ${n.x}%; top: ${((n.y / 60) * 100).toFixed(1)}%; --d: ${dia(n)}px" aria-label="${n.title}" onClick="{{ pick.${n.id} }}"><span class="og-glab">${n.label}</span><span class="og-gtip"><span class="og-gtip-k"><i class="og-kdot" aria-hidden="true"></i>${KIND[n.k]} · ${nLinks(n.id)} link${nLinks(n.id) === 1 ? '' : 's'} · ${n.by}</span><b>${n.title}</b><span>${n.text}</span><em>Click to open</em></span></button>`
const edge = (e, i) => `<line x1="${at[e[0]].x}" y1="${at[e[0]].y}" x2="${at[e[1]].x}" y2="${at[e[1]].y}" class="${e[4] ? 'is-inferred ' : ''}{{ec.e${i}}}"/>`
const elabel = (e, i) => `<span class="og-glabel {{lc.e${i}}}" style="left: ${(at[e[0]].x + at[e[1]].x) / 2}%; top: ${(((at[e[0]].y + at[e[1]].y) / 2 / 60) * 100).toFixed(1)}%">${e[2]}</span>`
const kinds = [['person', 'People'], ['org', 'Organisations'], ['decision', 'Decisions'], ['risk', 'Risks'], ['note', 'Notes']].map(([k, l]) => [k, l, N.filter((n) => n.k === k).length])

export const KNOW_BODY = `
<div class="og-ctx"><p class="og-sum"><b>${N.length} items</b> · ${E.length} links · 5 added this week</p><div class="og-seg" role="group" aria-label="View"><button class="{{vc.list}}" onClick="{{ setV.list }}">List</button><button class="{{vc.graph}}" onClick="{{ setV.graph }}">Graph</button></div>${search('Search what the team knows')}${chip('Everyone', 'is-accent')}${chip('You')}${chip('Team')}${spacer}${btn('Add a note', 'is-primary')}</div>
<div class="og-live is-know {{viewCls}}">
<section class="og-card og-dock og-klist" aria-label="Items"><div class="og-card-h"><h2>Items</h2><span class="og-count">${N.length}</span>${spacer}${select('Kind', 'All kinds', ...kinds.map(([, l, c]) => `${l} · ${c}`))}</div>
<div class="og-dock-scroll"><div class="og-list">${N.map(rowOf).join('\n')}</div></div></section>
<section class="og-card og-dock og-kgraph" aria-label="Graph"><div class="og-pv-bar">${kinds.map(([k, l, c]) => `<button class="og-chip"><i class="og-kdot kk-${k}" aria-hidden="true"></i>${l} <span class="og-muted">${c}</span></button>`).join('')}${spacer}<label class="og-line" style="gap: 8px"><button class="og-switch" role="switch" aria-checked="true" aria-label="Show inferred links"></button><span>Inferred links</span></label></div>
<div class="og-gwrap"><svg class="og-gedges" viewBox="0 0 100 60" preserveAspectRatio="none" aria-hidden="true">${E.map(edge).join('')}</svg>
${E.map((e, i) => (at[e[0]].hub && at[e[1]].hub ? elabel(e, i) : '')).join('')}
${N.map(node).join('\n')}
<div class="og-gkey"><span><i></i>Recorded</span><span><i class="is-inferred"></i>Inferred by the team</span></div>
<div class="og-zoom" role="group" aria-label="Zoom">${btn('−', 'is-ghost is-sm')}<span class="og-mono">100%</span>${btn('+', 'is-ghost is-sm')}${btn('Fit', 'is-ghost is-sm')}</div>
</div></section>
<section class="og-card og-dock og-kdetail" aria-label="Item"><div class="og-card-h"><i class="og-kdot {{d.kc}}" aria-hidden="true"></i><span class="og-label">{{d.kind}}</span>${spacer}${btn('Edit', 'is-sm')}${btn('Retire', 'is-ghost is-sm')}</div>
<div class="og-dock-scroll"><div class="og-card-b {{d.mv}}" style="gap: 18px; padding-top: 4px">
<div class="og-stack" style="gap: 8px"><h2 class="og-read-sub">{{d.title}}</h2><p class="og-p" style="font-size: 14px; line-height: 22px">{{d.text}}</p></div>
<div class="og-facts"><div><span class="og-label">Recorded by</span><span>{{d.by}}</span></div><div><span class="og-label">From</span><span>{{d.src}}</span></div><div><span class="og-label">Added</span><span>{{d.when}} ago</span></div><div><span class="og-label">Used in</span><span>{{d.used}}</span></div></div>
<div class="og-stack" style="gap: 6px"><div class="og-line"><h3 class="og-sect-h">Linked to</h3><span class="og-count">{{d.n}}</span>${spacer}<button class="og-btn is-ghost is-sm" onClick="{{ setV.graph }}">Show in graph</button></div>
<div class="og-list is-flush">
<sc-for list="{{ links }}" as="l" hint-placeholder-count="3">
<button class="og-row" onClick="{{ l.go }}"><i class="og-kdot {{l.kc}}" aria-hidden="true"></i><div class="og-row-main"><span class="og-row-title">{{l.title}}</span><span class="og-row-meta">{{l.rel}}</span></div><span class="og-chip">{{l.how}}</span></button>
</sc-for>
</div></div>
<div class="og-stack" style="gap: 6px"><h3 class="og-sect-h">History</h3><div class="og-list is-flush"><div class="og-row"><div class="og-row-main"><span class="og-row-title">Recorded by {{d.by}}</span><span class="og-row-meta">{{d.src}}</span></div><span class="og-mono og-muted">{{d.when}}</span></div></div></div>
</div></div></section>
</div>`

export const knowScript = (view) => `
class Component extends DCLogic {
  componentDidMount() {
    var self = this, order = ['n3', 'n1', 'n9', 'n7', 'n2'];
    this.auto = setInterval(function () { var s = self.state || {}, cur = s.sel || 'n3'; if (s.auto_sel !== undefined && cur !== s.auto_sel) return; if (s.view) return; var next = order[(order.indexOf(cur) + 1) % order.length]; self.setState({ sel: next, auto_sel: next, n: (s.n || 0) + 1 }); }, 3800);
  }
  componentWillUnmount() { clearInterval(this.auto); }
  renderVals() {
    var self = this, s = this.state || {};
    var N = ${JSON.stringify(Object.fromEntries(N.map((n) => [n.id, { k: n.k, title: n.title, text: n.text, by: n.by, src: n.src, when: n.when }])))};
    var E = ${JSON.stringify(E)}, KIND = ${JSON.stringify(KIND)};
    var sel = s.sel || 'n3', view = s.view || '${view}', tip = s.sel ? '' : 'f2';
    var near = {}, links = [], ec = {}, lc = {};
    E.forEach(function (e, i) {
      var on = e[0] === sel || e[1] === sel;
      ec['e' + i] = on ? 'is-on' : 'is-dim'; lc['e' + i] = on ? '' : 'og-hide';
      if (!on) return;
      var other = e[0] === sel ? e[1] : e[0];
      near[other] = true;
      links.push({ title: N[other].title, rel: (e[0] === sel ? e[2] : e[3]) + ' · ' + KIND[N[other].k], how: e[4] ? 'Inferred' : 'Recorded', kc: 'kk-' + N[other].k, go: function () { self.setState({ sel: other, n: (s.n || 0) + 1 }); } });
    });
    var rc = {}, gc = {}, pick = {};
    Object.keys(N).forEach(function (id) {
      rc[id] = id === sel ? 'is-selected' : '';
      gc[id] = (id === sel ? 'is-selected' : near[id] ? 'is-near' : 'is-dim') + (id === tip ? ' is-tip' : '');
      pick[id] = function () { self.setState({ sel: id, n: (s.n || 0) + 1 }); };
    });
    var d = N[sel];
    return {
      theme: this.props.theme || 'dark', rc: rc, gc: gc, ec: ec, lc: lc, pick: pick, links: links,
      viewCls: view === 'graph' ? 'is-graph' : 'is-list',
      vc: { list: view === 'list' ? 'is-active' : '', graph: view === 'graph' ? 'is-active' : '' },
      setV: { list: function () { self.setState({ view: 'list' }); }, graph: function () { self.setState({ view: 'graph' }); } },
      d: { mv: 'mv' + ((s.n || 0) % 2), kind: KIND[d.k], kc: 'kk-' + d.k, title: d.title, text: d.text, by: d.by, src: d.src, when: d.when, n: String(links.length), used: links.length > 2 ? '3 runs' : '1 run' }
    };
  }
}
`
export const KNOW_FRAMES = (view) => [{ name: view, state: {} }, { name: view + '-org', state: { sel: 'n1' } }]
