// The run dock's shared parts: the drag handle that resizes it, and a composer whose three selectors always fit.
// Used static on the run-tab boards (one menu drawn open) and with holes on the Live board (click to open).
import { spacer } from './site.mjs'

const ICON = {
  model: '<rect x="6" y="6" width="12" height="12" rx="2"/><path d="M9 2v4M15 2v4M9 18v4M15 18v4M2 9h4M2 15h4M18 9h4M18 15h4"/>',
  effort: '<path d="M4 17a8 8 0 1 1 16 0"/><path d="m12 17 4-6"/>',
  perm: '<path d="M12 3 5 6v6c0 4.5 3 7.5 7 9 4-1.5 7-4.5 7-9V6z"/>'
}
export const DSEL = {
  model: { label: 'Model', def: 0, short: ['Opus 5.5', 'Sonnet 5.5', 'Haiku 5.5'], opts: [['Opus 5.5', 'Most capable'], ['Sonnet 5.5', 'Fast and capable'], ['Haiku 5.5', 'Fastest, lowest cost']], foot: 'For the lead agent, from your next message.' },
  effort: { label: 'Effort', def: 2, short: ['Default', 'Low', 'Medium', 'High', 'Max'], opts: [['Model default', 'Let the model decide how hard to think'], ['Low', 'Quick answers, least cost'], ['Medium', 'A balance of speed and care'], ['High', 'Slower, more thorough'], ['Max', 'As thorough as it gets, costs most']] },
  perm: { label: 'Permissions', def: 0, short: ['Risky actions', 'Every change', 'Follows rules'], end: true, opts: [['Ask before risky actions', 'Edits go ahead; installs, deletes and pushes ask'], ['Ask before every change', 'Every edit and command waits for you'], ['Follow the rules', 'Asks only when a rule or limit says so']], foot: 'Asking less than now is confirmed first.' }
}
const chev = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg>'
// live: values and classes come from holes. Otherwise `open` names the one menu drawn open.
const sel = (k, live, open) => {
  const s = DSEL[k], cls = live ? `{{dsc.${k}}}` : open === k ? 'is-open' : ''
  return `<div class="og-selwrap${s.end ? ' is-end' : ''}"><button class="og-sel is-compact ${cls}" aria-haspopup="listbox" aria-label="${s.label}" title="${s.label}"${live ? ` onClick="{{ dtog.${k} }}"` : ''}><svg viewBox="0 0 24 24" aria-hidden="true">${ICON[k]}</svg><b>${live ? `{{dval.${k}}}` : s.short[s.def]}</b>${chev}</button><div class="og-pop ${cls}" role="listbox" aria-label="${s.label}"><span class="og-pop-g">${s.label}</span>${s.opts.map((o, i) => `<button class="og-opt ${live ? `{{doc.${k}_${i}}}` : i === s.def ? 'is-on' : ''}" role="option"${live ? ` onClick="{{ dopt.${k}_${i} }}"` : ''}><span class="og-opt-t"><b>${o[0]}</b><span>${o[1]}</span></span><i aria-hidden="true">✓</i></button>`).join('')}${s.foot ? `<span class="og-pop-f">${s.foot}</span>` : ''}</div></div>`
}
export const dockComposer = ({ live = false, open = '' } = {}) => `<div class="og-dock-foot"><div class="og-composer"><textarea aria-label="Message" rows="2" placeholder="Message the team"></textarea><div class="og-setbar is-up is-dock" role="group" aria-label="Run settings">${Object.keys(DSEL).map((k) => sel(k, live, open)).join('')}${spacer}<button class="og-btn is-primary is-sm is-icon" aria-label="Send" title="Send (Ctrl Enter)"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 19V5M5 12l7-7 7 7"/></svg></button></div></div></div>`
export const resizer = '<div class="og-resizer" role="separator" aria-orientation="vertical" aria-label="Resize the side panel" tabindex="0" title="Drag to resize. Double-click to reset."><i aria-hidden="true"></i></div>'

// Pieces for a scripted board: state for the selectors, and best-effort dragging of the handle.
export const DOCK_DATA = JSON.stringify(Object.fromEntries(Object.entries(DSEL).map(([k, v]) => [k, { d: v.def, n: v.short }])))
export const DOCK_MOUNT = `
    var drag = null;
    var find = function (e) { var p = e.composedPath ? e.composedPath() : [e.target]; for (var i = 0; i < p.length; i++) { if (p[i] && p[i].classList && p[i].classList.contains('og-resizer')) return p[i]; } return null; };
    this.onDown = function (e) {
      var h = find(e); if (!h) return;
      var dock = h.parentNode.querySelector('.og-dock'), r = dock.getBoundingClientRect();
      drag = { x: e.clientX, w: dock.offsetWidth, k: r.width / dock.offsetWidth || 1, dock: dock, live: h.parentNode };
      drag.live.classList.add('is-resizing'); e.preventDefault();
    };
    this.onMove = function (e) { if (!drag) return; drag.now = Math.round(Math.max(360, Math.min(720, drag.w - (e.clientX - drag.x) / drag.k))); drag.dock.style.width = drag.now + 'px'; };
    this.onUp = function () { if (!drag) return; drag.live.classList.remove('is-resizing'); if (drag.now) self.setState({ dockW: drag.now + 'px' }); drag = null; };
    this.onDbl = function (e) { if (find(e)) self.setState({ dockW: '448px' }); };
    if (typeof document !== 'undefined') { document.addEventListener('mousedown', this.onDown); document.addEventListener('mousemove', this.onMove); document.addEventListener('mouseup', this.onUp); document.addEventListener('dblclick', this.onDbl); }
`
export const DOCK_UNMOUNT = `if (typeof document !== 'undefined') { document.removeEventListener('mousedown', this.onDown); document.removeEventListener('mousemove', this.onMove); document.removeEventListener('mouseup', this.onUp); document.removeEventListener('dblclick', this.onDbl); }`
export const DOCK_VALS = `
    var DS = ${DOCK_DATA}, dv = s.dv || {}, dopen = s.dopen || '';
    var dsc = {}, dval = {}, doc = {}, dopt = {}, dtog = {};
    Object.keys(DS).forEach(function (k) {
      var cur = dv[k] == null ? DS[k].d : dv[k];
      dval[k] = DS[k].n[cur]; dsc[k] = dopen === k ? 'is-open' : '';
      dtog[k] = function () { self.setState({ dopen: dopen === k ? '' : k }); };
      DS[k].n.forEach(function (name, i) {
        doc[k + '_' + i] = i === cur ? 'is-on' : '';
        dopt[k + '_' + i] = function () { var nv = {}; Object.keys(dv).forEach(function (x) { nv[x] = dv[x]; }); nv[k] = i; self.setState({ dv: nv, dopen: '' }); };
      });
    });
`
