// The run canvas behaves as the app's does today (React Flow defaults in LiveRunView.tsx): drag empty space to pan,
// wheel or pinch to zoom about the pointer, + and - step the zoom, Fit resets. Range 30% to 200%. Agents do not drag.
import { btn, chip } from './site.mjs'

// live: the zoom buttons and read-out are wired; otherwise they are drawn at 100%.
export const drawer = (live = false, extra = '') => `<div class="og-drawer">${chip('Org chart ▾')}<span class="og-zoomgrp" role="group" aria-label="Zoom"><button class="og-btn is-ghost is-sm" aria-label="Zoom out" title="Zoom out (-)"${live ? ' onClick="{{ zout }}"' : ''}>−</button><span class="og-mono">${live ? '{{zoomPct}}' : '100%'}</span><button class="og-btn is-ghost is-sm" aria-label="Zoom in" title="Zoom in (+)"${live ? ' onClick="{{ zin }}"' : ''}>+</button></span><button class="og-btn is-ghost is-sm"${live ? ' onClick="{{ zfit }}"' : ''}>Fit</button>${btn('Find', 'is-ghost is-sm')}${btn('View', 'is-ghost is-sm')}${extra}</div>`
export const stage = (inner) => `<div class="og-stage" title="Drag to move. Scroll to zoom."><div class="og-pan {{panCls}}" style="transform: {{panT}}">${inner}</div></div>`
export const minimap = '<div class="og-minimap is-run" aria-label="Run minimap"><i></i><i></i><i></i><i></i><b></b></div>'

export const PZ_MOUNT = `
    var pan = null;
    var stageOf = function (e, anywhere) {
      var p = e.composedPath ? e.composedPath() : [];
      for (var i = 0; i < p.length; i++) {
        var c = p[i] && p[i].classList; if (!c) continue;
        if (!anywhere && (c.contains('og-node') || c.contains('og-vnode') || c.contains('og-vrow') || c.contains('og-vmore') || c.contains('og-btn'))) return null;
        if (c.contains('og-stage')) return p[i];
      }
      return null;
    };
    this.pzDown = function (e) {
      if (e.button !== 0) return; var st = stageOf(e, false); if (!st) return;
      var s = self.state || {}, r = st.getBoundingClientRect();
      pan = { x0: e.clientX, y0: e.clientY, px: s.px || 0, py: s.py || 0, k: s.pk || 1, st: st, layer: st.querySelector('.og-pan'), r: r.width / st.offsetWidth || 1 };
      st.classList.add('is-panning'); e.preventDefault();
    };
    this.pzMove = function (e) {
      if (!pan) return;
      pan.nx = pan.px + (e.clientX - pan.x0) / pan.r; pan.ny = pan.py + (e.clientY - pan.y0) / pan.r;
      pan.layer.style.transform = 'translate(' + pan.nx.toFixed(1) + 'px, ' + pan.ny.toFixed(1) + 'px) scale(' + pan.k + ')';
    };
    this.pzUp = function () { if (!pan) return; pan.st.classList.remove('is-panning'); if (pan.nx != null) self.setState({ px: pan.nx, py: pan.ny, tween: false }); pan = null; };
    this.pzWheel = function (e) {
      var st = stageOf(e, true); if (!st) return; e.preventDefault();
      var s = self.state || {}, k = s.pk || 1, x = s.px || 0, y = s.py || 0, r = st.getBoundingClientRect(), sc = r.width / st.offsetWidth || 1;
      var cx = (e.clientX - r.left - r.width / 2) / sc, cy = (e.clientY - r.top - r.height / 2) / sc;
      var nk = Math.max(0.3, Math.min(2, k * (e.deltaY < 0 ? 1.1 : 1 / 1.1)));
      self.setState({ pk: nk, px: cx - (cx - x) / k * nk, py: cy - (cy - y) / k * nk, tween: false });
    };
    if (typeof document !== 'undefined') { document.addEventListener('mousedown', this.pzDown); document.addEventListener('mousemove', this.pzMove); document.addEventListener('mouseup', this.pzUp); document.addEventListener('wheel', this.pzWheel, { passive: false }); }
`
export const PZ_UNMOUNT = `if (typeof document !== 'undefined') { document.removeEventListener('mousedown', this.pzDown); document.removeEventListener('mousemove', this.pzMove); document.removeEventListener('mouseup', this.pzUp); document.removeEventListener('wheel', this.pzWheel); }`
export const PZ_VALS = `
    var pk = s.pk || 1, px = s.px || 0, py = s.py || 0;
    var zstep = function (f) { return function () { var nk = Math.max(0.3, Math.min(2, pk * f)); self.setState({ pk: nk, px: px * nk / pk, py: py * nk / pk, tween: true }); }; };
    var pzv = { panT: 'translate(' + px.toFixed(1) + 'px, ' + py.toFixed(1) + 'px) scale(' + pk.toFixed(3) + ')', panCls: s.tween ? 'is-tween' : '', zoomPct: Math.round(pk * 100) + '%', zin: zstep(1.2), zout: zstep(1 / 1.2), zfit: function () { self.setState({ pk: 1, px: 0, py: 0, tween: true }); } };
`
export const PZ_RETURN = 'panT: pzv.panT, panCls: pzv.panCls, zoomPct: pzv.zoomPct, zin: pzv.zin, zout: pzv.zout, zfit: pzv.zfit,'
