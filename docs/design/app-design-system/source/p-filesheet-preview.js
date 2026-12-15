// A stand-in for the canvas runtime, for local checks only: holes, one sc-for, onClick, state. It patches the DOM in
// place (same nodes, changed attributes) so CSS transitions run the way they do under a React-like renderer.
(function () {
  var tpl = document.getElementById('tpl').textContent
  var root = document.getElementById('root')
  var q = new URLSearchParams(location.search)
  var handlers = []
  function get(o, path) { return path.split('.').reduce(function (v, k) { return v == null ? v : v[k] }, o) }
  function esc(v) { return String(v).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;') }
  function fill(html, scope) {
    html = html.replace(/ on([A-Z][a-zA-Z]*)="\{\{\s*([\w.$]+)\s*\}\}"/g, function (m, ev, path) { handlers.push(get(scope, path)); return ' data-on-' + ev.toLowerCase() + '="' + (handlers.length - 1) + '"' })
    return html.replace(/\{\{\s*([\w.$]+)\s*\}\}/g, function (m, path) { var v = get(scope, path); if (v === undefined) window.__missing[path] = 1; return v == null || typeof v === 'function' ? '' : esc(v) })
  }
  window.__missing = {}
  function render(vals) {
    handlers = []
    var html = tpl.replace(/<sc-for list="\{\{\s*(\w+)\s*\}\}" as="(\w+)"[^>]*>([\s\S]*?)<\/sc-for>/g, function (m, list, as, inner) {
      return (vals[list] || []).map(function (it) { var sc = Object.assign({}, vals); sc[as] = it; return fill(inner, sc) }).join('')
    })
    return fill(html, vals)
  }
  function morph(a, b) {
    if (a.nodeType !== b.nodeType || a.nodeName !== b.nodeName) { a.replaceWith(b.cloneNode(true)); return }
    if (a.nodeType === 3) { if (a.data !== b.data) a.data = b.data; return }
    if (a.nodeType !== 1) return
    var i
    for (i = a.attributes.length - 1; i >= 0; i--) { var n = a.attributes[i].name; if (!b.hasAttribute(n)) a.removeAttribute(n) }
    for (i = 0; i < b.attributes.length; i++) { var at = b.attributes[i]; if (a.getAttribute(at.name) !== at.value) a.setAttribute(at.name, at.value) }
    kids(a, b)
  }
  function kids(a, b) {
    var bc = b.childNodes
    for (var i = 0; i < bc.length; i++) { if (i < a.childNodes.length) morph(a.childNodes[i], bc[i]); else a.appendChild(bc[i].cloneNode(true)) }
    while (a.childNodes.length > bc.length) a.removeChild(a.lastChild)
  }
  var pending = false, paint = function () {}
  function schedule() { if (pending) return; pending = true; Promise.resolve().then(function () { pending = false; paint() }) }
  window.DCLogic = function () { this.state = null; this.props = { theme: q.get('theme') || 'dark' } }
  window.DCLogic.prototype.setState = function (p) { this.state = Object.assign({}, this.state || {}, p); schedule() }
  window.DCLogic.prototype.forceUpdate = function () { schedule() }
  window.mount = function (C) {
    var c = new C()
    window.__c = c
    paint = function () { var div = document.createElement('div'); div.innerHTML = render(c.renderVals()); kids(root, div) }
    paint()
    if (q.has('t')) { c.state = { t: +q.get('t'), paused: true, ui: null }; paint() } else if (c.componentDidMount) c.componentDidMount()
    root.addEventListener('click', function (e) { var el = e.target.closest('[data-on-click]'); if (el) { var fn = handlers[+el.getAttribute('data-on-click')]; if (fn) fn(e) } })
  }
})()
