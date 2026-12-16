var et, N, vn, pe, Dt, yn, kn, lt, qe, Ae, bn, Tt, vt, yt, Qe = {}, je = [], Kn = /acit|ex(?:s|g|n|p|$)|rph|grid|ows|mnc|ntw|ine[ch]|zoo|^ord|itera/i, tt = Array.isArray;
function ce(t, n) {
  for (var e in n) t[e] = n[e];
  return t;
}
function Ct(t) {
  t && t.parentNode && t.parentNode.removeChild(t);
}
function $n(t, n, e) {
  var o, s, l, f = {};
  for (l in n) l == "key" ? o = n[l] : l == "ref" ? s = n[l] : f[l] = n[l];
  if (arguments.length > 2 && (f.children = arguments.length > 3 ? et.call(arguments, 2) : e), typeof t == "function" && t.defaultProps != null) for (l in t.defaultProps) f[l] === void 0 && (f[l] = t.defaultProps[l]);
  return Ue(t, f, o, s, null);
}
function Ue(t, n, e, o, s) {
  var l = { type: t, props: n, key: e, ref: o, __k: null, __: null, __b: 0, __e: null, __c: null, constructor: void 0, __v: s ?? ++vn, __i: -1, __u: 0 };
  return s == null && N.vnode != null && N.vnode(l), l;
}
function he(t) {
  return t.children;
}
function Ge(t, n) {
  this.props = t, this.context = n;
}
function be(t, n) {
  if (n == null) return t.__ ? be(t.__, t.__i + 1) : null;
  for (var e; n < t.__k.length; n++) if ((e = t.__k[n]) != null && e.__e != null) return e.__e;
  return typeof t.type == "function" ? be(t) : null;
}
function qn(t) {
  if (t.__P && t.__d) {
    var n = t.__v, e = n.__e, o = [], s = [], l = ce({}, n);
    l.__v = n.__v + 1, N.vnode && N.vnode(l), St(t.__P, l, n, t.__n, t.__P.namespaceURI, 32 & n.__u ? [e] : null, o, e ?? be(n), !!(32 & n.__u), s), l.__v = n.__v, l.__.__k[l.__i] = l, _n(o, l, s), n.__e = n.__ = null, l.__e != e && wn(l);
  }
}
function wn(t) {
  if ((t = t.__) != null && t.__c != null) return t.__e = t.__c.base = null, t.__k.some(function(n) {
    if (n != null && n.__e != null) return t.__e = t.__c.base = n.__e;
  }), wn(t);
}
function Rt(t) {
  (!t.__d && (t.__d = !0) && pe.push(t) && !Ye.__r++ || Dt != N.debounceRendering) && ((Dt = N.debounceRendering) || yn)(Ye);
}
function Ye() {
  try {
    for (var t, n = 1; pe.length; ) pe.length > n && pe.sort(kn), t = pe.shift(), n = pe.length, qn(t);
  } finally {
    pe.length = Ye.__r = 0;
  }
}
function Tn(t, n, e, o, s, l, f, u, v, p, y) {
  var T, d, m, b, x, c, E = o && o.__k || je, C = n.length;
  for (v = Un(e, n, E, v, C), T = 0; T < C; T++) (m = e.__k[T]) != null && (d = m.__i != -1 && E[m.__i] || Qe, m.__i = T, c = St(t, m, d, s, l, f, u, v, p, y), b = m.__e, m.ref && d.ref != m.ref && (d.ref && _t(d.ref, null, m), y.push(m.ref, m.__c || b, m)), x == null && b != null && (x = b), 4 & m.__u ? (v = Cn(m, v, t), d.__e && (d.__e = null)) : typeof m.type == "function" && c !== void 0 ? v = c : b && (v = b.nextSibling), m.__u &= -7);
  return e.__e = x, v;
}
function Un(t, n, e, o, s) {
  var l, f, u, v, p, y = e.length, T = y, d = 0;
  for (t.__k = new Array(s), l = 0; l < s; l++) (f = n[l]) != null && typeof f != "boolean" && typeof f != "function" ? (typeof f == "string" || typeof f == "number" || typeof f == "bigint" || f.constructor == String ? f = t.__k[l] = Ue(null, f, null, null, null) : tt(f) ? f = t.__k[l] = Ue(he, { children: f }, null, null, null) : f.constructor === void 0 && f.__b > 0 ? f = t.__k[l] = Ue(f.type, f.props, f.key, f.ref ? f.ref : null, f.__v) : t.__k[l] = f, v = l + d, f.__ = t, f.__b = t.__b + 1, u = null, (p = f.__i = Gn(f, e, v, T)) != -1 && (T--, (u = e[p]) && (u.__u |= 2)), u == null || u.__v == null ? (p == -1 && (s > y ? d-- : s < y && d++), typeof f.type != "function" && (f.__u |= 4)) : p != v && (p == v - 1 ? d-- : p == v + 1 ? d++ : (p > v ? d-- : d++, f.__u |= 4))) : t.__k[l] = null;
  if (T) for (l = 0; l < y; l++) (u = e[l]) != null && (2 & u.__u) == 0 && (u.__e == o && (o = be(u)), xn(u, u));
  return o;
}
function Cn(t, n, e) {
  var o, s;
  if (typeof t.type == "function") {
    for (o = t.__k, s = 0; o && s < o.length; s++) o[s] && (o[s].__ = t, n = Cn(o[s], n, e));
    return n;
  }
  t.__e != n && (n && t.type && !n.parentNode && (n = be(t)), n = e.insertBefore(t.__e, n || null));
  do
    n = n && n.nextSibling;
  while (n != null && n.nodeType == 8);
  return n;
}
function Gn(t, n, e, o) {
  var s, l, f, u = t.key, v = t.type, p = n[e], y = p != null && (2 & p.__u) == 0;
  if (p === null && u == null || y && u == p.key && v == p.type) return e;
  if (o > (y ? 1 : 0)) {
    for (s = e - 1, l = e + 1; s >= 0 || l < n.length; ) if ((p = n[f = s >= 0 ? s-- : l++]) != null && (2 & p.__u) == 0 && u == p.key && v == p.type) return f;
  }
  return -1;
}
function Kt(t, n, e) {
  n[0] == "-" ? t.setProperty(n, e ?? "") : t[n] = e == null ? "" : typeof e != "number" || Kn.test(n) ? e : e + "px";
}
function Ke(t, n, e, o, s) {
  var l, f;
  e: if (n == "style") if (typeof e == "string") t.style.cssText = e;
  else {
    if (typeof o == "string" && (t.style.cssText = o = ""), o) for (n in o) e && n in e || Kt(t.style, n, "");
    if (e) for (n in e) o && e[n] == o[n] || Kt(t.style, n, e[n]);
  }
  else if (n[0] == "o" && n[1] == "n") l = n != (n = n.replace(bn, "$1")), f = n.toLowerCase(), n = f in t || n == "onFocusOut" || n == "onFocusIn" ? f.slice(2) : n.slice(2), t.l || (t.l = {}), t.l[n + l] = e, e ? o ? e[Ae] = o[Ae] : (e[Ae] = Tt, t.addEventListener(n, l ? yt : vt, l)) : t.removeEventListener(n, l ? yt : vt, l);
  else {
    if (s == "http://www.w3.org/2000/svg") n = n.replace(/xlink(H|:h)/, "h").replace(/sName$/, "s");
    else if (n != "width" && n != "height" && n != "href" && n != "list" && n != "form" && n != "tabIndex" && n != "download" && n != "rowSpan" && n != "colSpan" && n != "role" && n != "popover" && n in t) try {
      t[n] = e ?? "";
      break e;
    } catch {
    }
    typeof e == "function" || (e == null || e === !1 && n[4] != "-" ? t.removeAttribute(n) : t.setAttribute(n, n == "popover" && e == 1 ? "" : e));
  }
}
function $t(t) {
  return function(n) {
    if (this.l) {
      var e = this.l[n.type + t];
      if (n[qe] == null) n[qe] = Tt++;
      else if (n[qe] < e[Ae]) return;
      return e(N.event ? N.event(n) : n);
    }
  };
}
function St(t, n, e, o, s, l, f, u, v, p) {
  var y, T, d, m, b, x, c, E, C, I, L, H, P, U, R, $, S = n.type;
  if (n.constructor !== void 0) return null;
  128 & e.__u && (v = !!(32 & e.__u), l = [u = n.__e = e.__e]), (y = N.__b) && y(n);
  e: if (typeof S == "function") {
    T = f.length;
    try {
      if (C = n.props, I = S.prototype && S.prototype.render, L = (y = S.contextType) && o[y.__c], H = y ? L ? L.props.value : y.__ : o, e.__c ? E = (d = n.__c = e.__c).__ = d.__E : (I ? n.__c = d = new S(C, H) : (n.__c = d = new Ge(C, H), d.constructor = S, d.render = zn), L && L.sub(d), d.state || (d.state = {}), d.__n = o, m = d.__d = !0, d.__h = [], d._sb = []), I && d.__s == null && (d.__s = d.state), I && S.getDerivedStateFromProps != null && (d.__s == d.state && (d.__s = ce({}, d.__s)), ce(d.__s, S.getDerivedStateFromProps(C, d.__s))), b = d.props, x = d.state, d.__v = n, m) I && S.getDerivedStateFromProps == null && d.componentWillMount != null && d.componentWillMount(), I && d.componentDidMount != null && d.__h.push(d.componentDidMount);
      else {
        if (I && S.getDerivedStateFromProps == null && C !== b && d.componentWillReceiveProps != null && d.componentWillReceiveProps(C, H), n.__v == e.__v || !d.__e && d.shouldComponentUpdate != null && d.shouldComponentUpdate(C, d.__s, H) === !1) {
          n.__v != e.__v && (d.props = C, d.state = d.__s, d.__d = !1), n.__e = e.__e, n.__k = e.__k, n.__k.some(function(w) {
            w && (w.__ = n);
          }), je.push.apply(d.__h, d._sb), d._sb = [], d.__h.length && f.push(d), u = be(e);
          break e;
        }
        d.componentWillUpdate != null && d.componentWillUpdate(C, d.__s, H), I && d.componentDidUpdate != null && d.__h.push(function() {
          d.componentDidUpdate(b, x, c);
        });
      }
      if (d.context = H, d.props = C, d.__P = t, d.__e = !1, P = N.__r, U = 0, I) d.state = d.__s, d.__d = !1, P && P(n), y = d.render(d.props, d.state, d.context), je.push.apply(d.__h, d._sb), d._sb = [];
      else do
        d.__d = !1, P && P(n), y = d.render(d.props, d.state, d.context), d.state = d.__s;
      while (d.__d && ++U < 25);
      d.state = d.__s, d.getChildContext != null && (o = ce(ce({}, o), d.getChildContext())), I && !m && d.getSnapshotBeforeUpdate != null && (c = d.getSnapshotBeforeUpdate(b, x)), R = y != null && y.type === he && y.key == null ? Bn(y.props.children) : y, u = Tn(t, tt(R) ? R : [R], n, e, o, s, l, f, u, v, p), d.base = n.__e, n.__u &= -161, d.__h.length && f.push(d), E && (d.__E = d.__ = null);
    } catch (w) {
      if (f.length = T, n.__v = null, v || l != null) {
        if (w.then) {
          for (n.__u |= v ? 160 : 128; u && u.nodeType == 8 && u.nextSibling; ) u = u.nextSibling;
          l != null && (l[l.indexOf(u)] = null), n.__e = u;
        } else if (l != null) for ($ = l.length; $--; ) Ct(l[$]);
      } else n.__e = e.__e;
      n.__k == null && (n.__k = e.__k || []), w.then || Sn(n), N.__e(w, n, e);
    }
  } else l == null && n.__v == e.__v ? (n.__k = e.__k, n.__e = e.__e) : u = n.__e = Wn(e.__e, n, e, o, s, l, f, v, p);
  return (y = N.diffed) && y(n), 128 & n.__u ? void 0 : u;
}
function Sn(t) {
  t && (t.__c && (t.__c.__e = !0), t.__k && t.__k.some(Sn));
}
function _n(t, n, e) {
  for (var o = 0; o < e.length; o++) _t(e[o], e[++o], e[++o]);
  N.__c && N.__c(n, t), t.some(function(s) {
    try {
      t = s.__h, s.__h = [], t.some(function(l) {
        l.call(s);
      });
    } catch (l) {
      N.__e(l, s.__v);
    }
  });
}
function Bn(t) {
  return typeof t != "object" || t == null || t.__b > 0 ? t : tt(t) ? t.map(Bn) : t.constructor !== void 0 ? null : ce({}, t);
}
function Wn(t, n, e, o, s, l, f, u, v) {
  var p, y, T, d, m, b, x, c = e.props || Qe, E = n.props, C = n.type;
  if (C == "svg" ? s = "http://www.w3.org/2000/svg" : C == "math" ? s = "http://www.w3.org/1998/Math/MathML" : s || (s = "http://www.w3.org/1999/xhtml"), l != null) {
    for (p = 0; p < l.length; p++) if ((m = l[p]) && "setAttribute" in m == !!C && (C ? m.localName == C : m.nodeType == 3)) {
      t = m, l[p] = null;
      break;
    }
  }
  if (t == null) {
    if (C == null) return document.createTextNode(E);
    t = document.createElementNS(s, C, E.is && E), u && (N.__m && N.__m(n, l), u = !1), l = null;
  }
  if (C == null) c === E || u && t.data == E || (t.data = E);
  else {
    if (l = C == "textarea" && E.defaultValue != null ? null : l && et.call(t.childNodes), !u && l != null) for (c = {}, p = 0; p < t.attributes.length; p++) c[(m = t.attributes[p]).name] = m.value;
    for (p in c) m = c[p], p == "dangerouslySetInnerHTML" ? T = m : p == "children" || p in E || p == "value" && "defaultValue" in E || p == "checked" && "defaultChecked" in E || Ke(t, p, null, m, s);
    for (p in E) m = E[p], p == "children" ? d = m : p == "dangerouslySetInnerHTML" ? y = m : p == "value" ? b = m : p == "checked" ? x = m : u && typeof m != "function" || c[p] === m || Ke(t, p, m, c[p], s);
    if (y) u || T && (y.__html == T.__html || y.__html == t.innerHTML) || (t.innerHTML = y.__html), n.__k = [];
    else if (T && (t.innerHTML = ""), Tn(n.type == "template" ? t.content : t, tt(d) ? d : [d], n, e, o, C == "foreignObject" ? "http://www.w3.org/1999/xhtml" : s, l, f, l ? l[0] : e.__k && be(e, 0), u, v), l != null) for (p = l.length; p--; ) Ct(l[p]);
    u && C != "textarea" || (p = "value", C == "progress" && b == null ? t.removeAttribute("value") : b != null && (b !== t[p] || C == "progress" && !b || C == "option" && b != c[p]) && Ke(t, p, b, c[p], s), p = "checked", x != null && x != t[p] && Ke(t, p, x, c[p], s));
  }
  return t;
}
function _t(t, n, e) {
  try {
    if (typeof t == "function") {
      var o = typeof t.__u == "function";
      o && t.__u(), o && n == null || (t.__u = t(n));
    } else t.current = n;
  } catch (s) {
    N.__e(s, e);
  }
}
function xn(t, n, e) {
  var o, s;
  if (N.unmount && N.unmount(t), (o = t.ref) && (o.current && o.current != t.__e || _t(o, null, n)), (o = t.__c) != null) {
    if (o.componentWillUnmount) try {
      o.componentWillUnmount();
    } catch (l) {
      N.__e(l, n);
    }
    o.base = o.__P = o.__n = null;
  }
  if (o = t.__k) for (s = 0; s < o.length; s++) o[s] && xn(o[s], n, e || typeof t.type != "function");
  e || Ct(t.__e), t.__c = t.__ = t.__e = void 0;
}
function zn(t, n, e) {
  return this.constructor(t, e);
}
function Vn(t, n, e) {
  var o, s, l, f;
  n == document && (n = document.documentElement), N.__ && N.__(t, n), s = (o = !1) ? null : n.__k, l = [], f = [], St(n, t = n.__k = $n(he, null, [t]), s || Qe, Qe, n.namespaceURI, s ? null : n.firstChild ? et.call(n.childNodes) : null, l, s ? s.__e : n.firstChild, o, f), _n(l, t, f), t.props.children = null;
}
et = je.slice, N = { __e: function(t, n, e, o) {
  for (var s, l, f; n = n.__; ) if ((s = n.__c) && !s.__) try {
    if ((l = s.constructor) && l.getDerivedStateFromError != null && (s.setState(l.getDerivedStateFromError(t)), f = s.__d), s.componentDidCatch != null && (s.componentDidCatch(t, o || {}), f = s.__d), f) return s.__E = s;
  } catch (u) {
    t = u;
  }
  throw t;
} }, vn = 0, Ge.prototype.setState = function(t, n) {
  var e;
  e = this.__s != null && this.__s != this.state ? this.__s : this.__s = ce({}, this.state), typeof t == "function" && (t = t(ce({}, e), this.props)), t && ce(e, t), t != null && this.__v && (n && this._sb.push(n), Rt(this));
}, Ge.prototype.forceUpdate = function(t) {
  this.__v && (this.__e = !0, t && this.__h.push(t), Rt(this));
}, Ge.prototype.render = he, pe = [], yn = typeof Promise == "function" ? Promise.prototype.then.bind(Promise.resolve()) : setTimeout, kn = function(t, n) {
  return t.__v.__b - n.__v.__b;
}, Ye.__r = 0, lt = Math.random().toString(8), qe = "__d" + lt, Ae = "__a" + lt, bn = /(PointerCapture)$|Capture$/i, Tt = 0, vt = $t(!1), yt = $t(!0);
var Qn = 0;
function a(t, n, e, o, s, l) {
  n || (n = {});
  var f, u, v = n;
  if ("ref" in v) for (u in v = {}, n) u == "ref" ? f = n[u] : v[u] = n[u];
  var p = { type: t, props: v, key: e, ref: f, __k: null, __: null, __b: 0, __e: null, __c: null, constructor: void 0, __v: --Qn, __i: -1, __u: 0, __source: s, __self: l };
  if (typeof t == "function" && (f = t.defaultProps)) for (u in f) v[u] === void 0 && (v[u] = f[u]);
  return N.vnode && N.vnode(p), p;
}
class jn extends Error {
  constructor(n, e, o, s) {
    super(o), this.name = "ApiClientError", this.status = n, this.path = e, this.body = s;
  }
}
class En {
  constructor(n = {}) {
    this.locationSearch = n.locationSearch, this.doc = n.doc !== void 0 ? n.doc : typeof document < "u" ? document : null, this.explicitSidecarFetch = n.sidecarFetch, this.explicitFetchImpl = n.fetchImpl, this.pollIntervalMs = n.pollIntervalMs ?? 1500;
  }
  getSearchString() {
    return this.locationSearch !== void 0 ? this.locationSearch : typeof window < "u" && window.location ? window.location.search ?? "" : "";
  }
  getSidecarFetch() {
    if (this.explicitSidecarFetch !== void 0)
      return this.explicitSidecarFetch ?? void 0;
    if (typeof window < "u" && typeof window.sidecar?.fetch == "function")
      return window.sidecar.fetch.bind(window.sidecar);
  }
  getFetchImpl() {
    return this.explicitFetchImpl ? this.explicitFetchImpl : globalThis.fetch.bind(globalThis);
  }
  getSidecarToken() {
    try {
      return new URLSearchParams(this.getSearchString()).get("token") ?? "";
    } catch {
      return "";
    }
  }
  getCsrfToken() {
    return this.doc?.querySelector('meta[name="agy-dart-token"]')?.getAttribute("content") ?? "";
  }
  detectMode() {
    return this.getSidecarFetch() || this.getSidecarToken() ? "sidecar-app" : "standalone";
  }
  async raw(n, e = {}) {
    const o = new Headers(e.headers ?? {}), s = this.getSidecarToken(), l = this.getCsrfToken();
    s && !o.has("X-Sidecar-Token") && o.set("X-Sidecar-Token", s), l && !o.has("X-Agy-Dart-Token") && o.set("X-Agy-Dart-Token", l);
    const f = (e.method ?? "GET").toUpperCase();
    let u = e.body;
    f === "POST" && (o.has("Content-Type") || o.set("Content-Type", "application/json"), u === void 0 && (u = "{}"));
    const v = { ...e, method: f, headers: o };
    u !== void 0 && (v.body = u);
    const p = this.getSidecarFetch();
    return p ? p(n, v) : this.getFetchImpl()(n, v);
  }
  async request(n, e, o = {}) {
    const s = await this.raw(n, {
      ...o,
      method: "POST",
      body: JSON.stringify(e ?? {})
    }), l = await s.text();
    let f;
    if (l)
      try {
        f = JSON.parse(l);
      } catch {
        f = void 0;
      }
    if (!s.ok) {
      const u = f, v = u && typeof u.error == "string" && u.error || `HTTP ${s.status} for ${n}`;
      throw new jn(s.status, n, v, f ?? l);
    }
    return f;
  }
  connectIslandStream(n, e = {}) {
    let o = !1, s = null, l = null, f = null, u = 1e3;
    const v = () => {
      if (s !== null && (clearTimeout(s), s = null), l !== null && (clearTimeout(l), l = null), f) {
        try {
          f.abort();
        } catch {
        }
        f = null;
      }
    }, p = () => {
      if (o) return;
      n.onTransportChange?.("polling");
      const m = async () => {
        if (!o)
          try {
            const b = await this.request("/api/island-state", e);
            o || n.onSnapshot(b);
          } catch (b) {
            o || n.onError?.(b);
          } finally {
            o || (s = setTimeout(() => {
              m();
            }, this.pollIntervalMs));
          }
      };
      m();
    }, y = () => {
      if (o) return;
      const m = u;
      u = Math.min(1e4, Math.round(u * 1.8)), l = setTimeout(() => {
        l = null, o || d();
      }, m);
    }, T = () => {
      const m = new URLSearchParams();
      e.conversationId && m.set("conversationId", e.conversationId), e.sessionId && m.set("sessionId", e.sessionId), e.scope && m.set("scope", e.scope), e.autoFollow !== void 0 && e.autoFollow !== null && m.set("autoFollow", String(e.autoFollow));
      const b = m.toString();
      return b ? `/api/island-stream?${b}` : "/api/island-stream";
    }, d = async () => {
      if (o) return;
      if (this.detectMode() === "sidecar-app") {
        p();
        return;
      }
      const m = typeof AbortController == "function" ? new AbortController() : null;
      f = m;
      try {
        const b = new Headers({ Accept: "text/event-stream" }), x = this.getCsrfToken(), c = this.getSidecarToken();
        x && b.set("X-Agy-Dart-Token", x), c && b.set("X-Sidecar-Token", c);
        const E = await this.getFetchImpl()(T(), {
          method: "GET",
          headers: b,
          signal: m?.signal
        });
        if (E.status === 404 || E.status === 405) {
          p();
          return;
        }
        if (!E.ok || !E.body || typeof E.body.getReader != "function") {
          y();
          return;
        }
        n.onTransportChange?.("sse"), u = 1e3;
        const C = E.body.getReader(), I = new TextDecoder();
        let L = "";
        for (; !o; ) {
          const { done: H, value: P } = await C.read();
          if (H) break;
          if (!P) continue;
          L += I.decode(P, { stream: !0 });
          const U = L.split(/\r?\n/);
          L = U.pop() ?? "";
          for (const R of U) {
            if (!R.startsWith("data:")) continue;
            const $ = R.slice(5).trim();
            if ($)
              try {
                const S = JSON.parse($);
                n.onSnapshot(S);
              } catch (S) {
                n.onError?.(S);
              }
          }
        }
        o || y();
      } catch (b) {
        o || (n.onError?.(b), y());
      } finally {
        f === m && (f = null);
      }
    };
    return d(), {
      stop: () => {
        o = !0, v();
      }
    };
  }
}
var Oe, K, ct, qt, Je = 0, Ln = [], q = N, Ut = q.__b, Gt = q.__r, Wt = q.diffed, zt = q.__c, Vt = q.unmount, Qt = q.__;
function Bt(t, n) {
  q.__h && q.__h(K, t, Je || n), Je = 0;
  var e = K.__H || (K.__H = { __: [], __h: [] });
  return t >= e.__.length && e.__.push({}), e.__[t];
}
function xt(t) {
  return Je = 1, Yn(Fn, t);
}
function Yn(t, n, e) {
  var o = Bt(Oe++, 2);
  if (o.t = t, !o.__c && (o.__ = [Fn(void 0, n), function(u) {
    var v = o.__N ? o.__N[0] : o.__[0], p = o.t(v, u);
    v !== p && (o.__N = [p, o.__[1]], o.__c.setState({}));
  }], o.__c = K, !K.__f)) {
    var s = function(u, v, p) {
      if (!o.__c.__H) return !0;
      var y = !1, T = o.__c.props !== u;
      if (o.__c.__H.__.some(function(m) {
        if (m.__N) {
          y = !0;
          var b = m.__[0];
          m.__ = m.__N, m.__N = void 0, b !== m.__[0] && (T = !0);
        }
      }), l) {
        var d = l.call(this, u, v, p);
        return y ? d || T : d;
      }
      return !y || T;
    };
    K.__f = !0;
    var l = K.shouldComponentUpdate, f = K.componentWillUpdate;
    K.componentWillUpdate = function(u, v, p) {
      if (this.__e) {
        var y = l;
        l = void 0, s(u, v, p), l = y;
      }
      f && f.call(this, u, v, p);
    }, K.shouldComponentUpdate = s;
  }
  return o.__N || o.__;
}
function We(t, n) {
  var e = Bt(Oe++, 3);
  !q.__s && Mn(e.__H, n) && (e.__ = t, e.u = n, K.__H.__h.push(e));
}
function Jn(t) {
  return Je = 5, Zn(function() {
    return { current: t };
  }, []);
}
function Zn(t, n) {
  var e = Bt(Oe++, 7);
  return Mn(e.__H, n) && (e.__ = t(), e.__H = n, e.__h = t), e.__;
}
function Xn() {
  for (var t; t = Ln.shift(); ) {
    var n = t.__H;
    if (t.__P && n) try {
      n.__h.some(ze), n.__h.some(kt), n.__h = [];
    } catch (e) {
      n.__h = [], q.__e(e, t.__v);
    }
  }
}
q.__b = function(t) {
  K = null, Ut && Ut(t);
}, q.__ = function(t, n) {
  t && n.__k && n.__k.__m && (t.__m = n.__k.__m), Qt && Qt(t, n);
}, q.__r = function(t) {
  Gt && Gt(t), Oe = 0;
  var n = (K = t.__c).__H;
  n && (ct === K ? (n.__h = [], K.__h = [], n.__.some(function(e) {
    e.__N && (e.__ = e.__N), e.u = e.__N = void 0;
  })) : (n.__h.some(ze), n.__h.some(kt), n.__h = [], Oe = 0)), ct = K;
}, q.diffed = function(t) {
  Wt && Wt(t);
  var n = t.__c;
  n && n.__H && (n.__H.__h.length && (Ln.push(n) !== 1 && qt === q.requestAnimationFrame || ((qt = q.requestAnimationFrame) || ea)(Xn)), n.__H.__.some(function(e) {
    e.u && (e.__H = e.u, e.u = void 0);
  })), ct = K = null;
}, q.__c = function(t, n) {
  n.some(function(e) {
    try {
      e.__h.some(ze), e.__h = e.__h.filter(function(o) {
        return !o.__ || kt(o);
      });
    } catch (o) {
      n.some(function(s) {
        s.__h && (s.__h = []);
      }), n = [], q.__e(o, e.__v);
    }
  }), zt && zt(t, n);
}, q.unmount = function(t) {
  Vt && Vt(t);
  var n, e = t.__c;
  e && e.__H && (e.__H.__.some(function(o) {
    try {
      ze(o);
    } catch (s) {
      n = s;
    }
  }), e.__H = void 0, n && q.__e(n, e.__v));
};
var jt = typeof requestAnimationFrame == "function";
function ea(t) {
  var n, e = function() {
    clearTimeout(o), jt && cancelAnimationFrame(n), setTimeout(t);
  }, o = setTimeout(e, 35);
  jt && (n = requestAnimationFrame(e));
}
function ze(t) {
  var n = K, e = t.__c;
  typeof e == "function" && (t.__c = void 0, e()), K = n;
}
function kt(t) {
  var n = K;
  t.__c = t.__(), K = n;
}
function Mn(t, n) {
  return !t || t.length !== n.length || n.some(function(e, o) {
    return e !== t[o];
  });
}
function Fn(t, n) {
  return typeof n == "function" ? n(t) : n;
}
const In = "agy-dart-ui-lang", dt = {
  en: {
    pageTitle: "agy-dart Context Inspector",
    appTitle: "agy-dart Context Guard",
    themeModeAuto: "Auto (System)",
    themeModeAutoShort: "Auto",
    themeModeLight: "Light",
    themeModeMocha: "Mocha Dark",
    themeModeMochaShort: "Dark",
    paletteMacaron: "Macaron",
    paletteSakura: "Sakura Snow",
    paletteUnit00: "Unit-00",
    paletteKairos: "Kairos (BL4)",
    palettePandora: "Pandora (BL2)",
    paletteEcho3: "ECHO-3 (BL3)",
    paletteCandy: "Candy Window",
    paletteClassic: "Classic",
    appearanceMenuLabel: "Appearance & theme",
    appearanceMenuTip: "Appearance: {palette} · {mode} (click to choose)",
    appearancePaletteSection: "Palette",
    appearanceThemeSection: "Mode",
    sectionNavTip: "Jump to section",
    navCtxShort: "Ctx",
    navSafetyShort: "Safe",
    navWatchdogShort: "Stall",
    navSavingsShort: "Save",
    navSearchShort: "Find",
    navExemptShort: "Exmt",
    navHealthShort: "Hlth",
    navCtxOverview: "Context Overview",
    navSafetyMonitor: "Safety Monitor",
    navWatchdog: "Stall Guard",
    navSavings: "Context Savings",
    navSearch: "Local Search",
    navExempt: "Exempt File Types",
    navHealth: "Gates & Health",
    scopeConv: "Conversation",
    scopeConvTip: "Active conversation metrics",
    scopeApp: "Session",
    scopeAppTip: "Current app session (since restart)",
    scopeLifetime: "Lifetime",
    scopeLifetimeTip: "All-time cumulative metrics",
    showingStatsFor: "Scope:",
    scopeBannerConv: "CONVERSATION",
    scopeBannerApp: "SESSION",
    scopeBannerLifetime: "LIFETIME (ALL-TIME)",
    disconnected: "Disconnected",
    updating: "Updating...",
    updatedAt: "Updated {t}",
    errorPrefix: "Error: {msg}",
    refreshBtn: "Refresh",
    refreshingBtn: "Refreshing…",
    versionTip: "Current agy-dart Version",
    versionCheckBtn: "Check Update",
    versionCheckTip: "Check for agy-dart updates on GitHub Releases",
    versionCheckingBtn: "Checking...",
    versionUpdateAvailableBtn: "Update v{version}",
    versionChecking: "Checking GitHub Releases for updates...",
    versionUpToDate: "agy-dart is up to date (v{version}).",
    versionAvailable: "New version available: v{current} → v{latest}",
    versionUpdateBtn: "Update Now",
    versionUpdatingBtn: "Updating...",
    versionReleaseBtn: "Release Notes",
    versionDismissBtn: "Dismiss",
    versionCheckFailed: "Could not check for updates.",
    autoUpdateInstallLabel: "Auto-Update",
    autoUpdateInstallTip: "Off by default. When enabled, silently installs same-major GitHub Releases with verified SHA-256 packages.",
    updateSourceAuto: "Auto",
    updateSourceOfficial: "Official",
    updateSourceCn: "CN Mirror",
    updateSourceTip: "Update Source",
    quota5hShort: "5h",
    quotaWkShort: "Wk",
    quotaClickRefreshTip: "Gemini quota — click to refresh",
    quotaTip5hLine: "Gemini 5h quota: {pct}%{reset}",
    quotaTipWkLine: "Gemini weekly quota: {pct}%{reset}",
    quotaTipSynced: "Last synced: {ago} · Click to refresh",
    quotaTipRefreshing: "Refreshing Gemini quota...",
    quotaTipStale: "Last refresh failed · Click to retry",
    quotaResetSoon: "Soon",
    quotaFullShort: "Full",
    quotaJustNow: "just now",
    quotaMinsAgo: "{m}m ago",
    quotaHoursAgo: "{h}h ago",
    autoFollowOnLabel: "Auto-Follow: ON",
    autoFollowOnWithTargetLabel: "Auto-Follow · {target}",
    autoFollowOnTip: "Auto-following latest active window — click to lock onto current conversation",
    autoFollowLockedLabel: "Locked · Auto-Follow",
    autoFollowLockedWithTargetLabel: "Locked · {target}",
    autoFollowLockedTip: "Locked to selected conversation — click to resume auto-following",
    popoutOpenTip: "Open Auto-Follow Companion Window (stays open across all conversations)",
    popoutOpeningTip: "Opening companion window...",
    popoutOpenLabel: "Mini Window",
    popoutOpeningLabel: "Opening...",
    popoutOpenedLabel: "Opened",
    popoutFocusedLabel: "Focused",
    popoutFailedLabel: "Failed",
    popoutNewBadge: "NEW",
    popoutPinOnTip: "Pinned on top — click to unpin companion window",
    popoutPinOffTip: "Pin companion window on top of other windows",
    starHeaderLabel: "Star",
    starHeaderTip: "Star or Watch Releases on GitHub for Antigravity compatibility fixes",
    kvCardTitle: "KV-Cache & Context Watermark",
    kvGlobalKeepaliveLabel: "Global Warm",
    kvGlobalKeepaliveTip: "Global default cache keepalive count (0 = off by default for uncustomized windows; 1–20 = auto-warm count)",
    kvGlobalKeepaliveMaxTip: "Set global default keepalive count (0–20; 0 turns off default keepalive)",
    kvKeepaliveLabel: "Auto-Keepalive",
    kvKeepaliveCustomLabel: "Window Warm",
    kvKeepaliveTip: "Off by default. Sends an OK-only message about 60s before est. expiry and skips when margin is tight.",
    kvKeepaliveMaxTip: "Max auto-keepalive count for this conversation window (1–20)",
    kvKeepaliveIntervalAuto: "Auto",
    kvKeepaliveInterval4m: "Fixed 4min",
    kvKeepaliveInterval9m: "Fixed 9min",
    kvKeepaliveInterval15m: "Fixed 15min",
    kvKeepaliveIntervalCustom: "Custom",
    kvKeepaliveIntervalTip: "Keepalive trigger schedule for this window",
    kvKeepaliveIntervalCustomTip: "Custom fixed keepalive interval in minutes (1–60)",
    kvKeepaliveFollowBtn: "Global",
    kvKeepaliveFollowTip: "Clear custom setting and follow global default",
    kvKeepaliveResetTip: "Reset used keepalive count back to 0",
    kvTtlNotifyLabel: "TTL Alert",
    kvTtlNotifyTip: "Show desktop alerts for expiring high-context caches in windows with warming enabled.",
    kvWarmNowBtn: "Warm 1×",
    kvWarmPendingBtn: "Warming...",
    handoffBrief: "Handoff Brief",
    handoffTipDefault: "Generate cache-friendly compaction / session-switch Handoff Brief",
    handoffRefreshTip: "Regenerate brief from latest workspace & checkpoint state",
    handoffCloseTip: "Close Handoff Brief preview",
    handoffPlaceholder: "Click Handoff Brief to generate snapshot...",
    handoffGenerating: "Generating...",
    handoffGeneratingBody: "Generating cache-friendly handoff brief...",
    handoffEmpty: "(empty handoff brief)",
    handoffTruncated: "truncated",
    handoffError: "Error",
    handoffFailBody: "Failed to build handoff brief: {msg}",
    handoffWarmthCold: "Cache is cold — copy the Fact Brief directly before /compact or opening a new window.",
    handoffWarmthWarm: "Cache is still warm — if switching windows, copy the Handoff Prompt for the current model.",
    handoffWarmthDefault: "Copy the Fact Brief for deterministic state, or the Handoff Prompt to have the current model summarize.",
    handoffGreetingLabel: "Greeting:",
    handoffGreetingTip: "Opening greeting used in the handoff prompt",
    handoffGreetingBaby: "Sweetie (Default)",
    handoffGreetingPartner: "Partner (Neutral)",
    handoffGreetingWingman: "Wingman (Encouraging)",
    handoffGreetingNone: "None (Neutral)",
    handoffGreetingCustom: "Custom...",
    handoffGreetingCustomPlaceholder: "Custom greeting (empty = none)",
    handoffGreetingCustomTip: "Enter a custom greeting (up to 24 chars; leave empty for no greeting)",
    copyBriefBtn: "Copy Fact Brief",
    copyPromptBtn: "Copy Handoff Prompt",
    copyCompactBtn: "Copy /compact Command",
    copiedBtn: "Copied!",
    handoffPromptCopiedBtn: "Prompt Copied!",
    handoffCompactCopiedBtn: "/compact Copied!",
    copyFailedBtn: "Copy failed",
    handoffCopyTip: "Copy deterministic factual Markdown handoff brief to clipboard",
    handoffPromptTip: "Copy semantic handoff instruction with factual anchors",
    handoffCompactTip: "Copy single-line /compact focus command",
    kpiContext: "CURRENT CONTEXT",
    kpiCacheHit: "CACHE HIT",
    kpiGuardSaved: "GUARD SAVED",
    kpiCacheBusts: "CACHE BUSTS",
    kpiRePrefillWaste: "RE-PREFILL WASTE",
    guardSavedSub: "{rate} filtered",
    ctxSynthIdle: "Guard saved ~{tok} tok ({rate}) in this conversation",
    ctxSynthActive: "Window {pct}% used · Guard saved ~{tok} tok ({rate})",
    wmOk: "OK",
    wmHigh: "HIGH >={k}k",
    wmCritical: "CRITICAL >={k}k",
    tempHot: "HOT",
    tempWarm: "WARM",
    tempCold: "COLD",
    ttlBarLabel: "Prompt Cache TTL",
    ttlActiveBar: "Turn active · refreshes on completion",
    ttlActiveBadge: "TTL: turn active",
    ttlWarmBar: "Est. {rem} / {total}",
    ttlExpiredBar: "0s / {total} · Est. expired ({idle} idle)",
    ttlExpiredBadge: "TTL EXPIRED ({idle} idle)",
    ttlExpiringBar: "Est. {rem} / {total} · Expiring soon",
    ttlLeftBadge: "TTL ~{rem} left",
    ttlColdBadge: "TTL: cold",
    guidanceNoCheck: "No check result yet.",
    guidancePass: "The latest check passed — you can keep going.",
    guidancePassNamed: "{name} passed — you can keep going.",
    guidanceFailSingleCheck: "Latest check ({name}) failed. Inspect the latest error first.",
    guidanceTimeout: "Check timed out — outcome is still unknown. You can re-run this check.",
    guidanceCritical: "This conversation is nearly full. Copy the Handoff Brief to capture where you are before compacting.",
    guidanceViewErrorBtn: "View Error",
    guidanceHideErrorBtn: "Hide Error",
    guidanceCopyHandoffBtn: "Copy Handoff Brief",
    errorBadgeLatest: "Latest error",
    errorBadgePrevious: "Previous real failure",
    errorViewerCloseTip: "Close error details",
    errorMetaExit: "exit {code}",
    errorViewerNoExcerpt: "(No raw error output captured; check exited with code {code})",
    errorViewerNoExcerptNoCode: "(No raw error output captured)",
    compTitle: "Context Composition",
    turnsLegend: "green ≥85% · blue ≥50% · red bust",
    turnsLegendSakura: "pink ≥85% · peach ≥50% · berry bust",
    bustAwaiting: "Bust attribution: awaiting transcript...",
    noTranscriptUsage: "No transcript token usage recorded yet.",
    stateOn: "ON",
    stateOff: "OFF",
    safetyCardTitle: "Safety Check",
    safetyCardRegionLabel: "Safety Monitor Audit",
    safetyChecking: "Checking background safety logs...",
    safetyDetailsBtn: "Details",
    safetyHideBtn: "Hide",
    safetyRefreshTip: "Re-scan local Antigravity logs for hidden background checks",
    safetyKpiPrecheck: "5H ROUTINE CHECKS",
    safetyKpiPrecheckTip: "Routine background safety checks in the last 5h (~4,400 triggers 429 heavy fallback)",
    safetyKpiHeavy: "HEAVY REVIEWS",
    safetyKpiHeavyTip: "Full-model background re-reviews (up to ~300K chars each)",
    safetyKpiHidden: "STAGE 1 / LINES",
    safetyKpiHiddenTip: "Stage-1 safety triggers and recognized audit log lines",
    safetyKpi429: "429 & ESCALATIONS",
    safetyKpi429Tip: "HTTP 429 rate-limit hits and fallback escalations",
    safetyHandoffBtn: "Pack Progress & New Chat",
    safetyHandoffTip: "Pack current progress into a short summary so you can continue in a fresh chat",
    safetyCopyReportBtn: "Copy Evidence (Redacted)",
    safetyCopyReportTip: "Copy privacy-scrubbed audit evidence (for bug reports)",
    safetyCopied: "Copied redacted audit evidence",
    safetyCopyFailed: "Copy failed",
    safetyNotifyOff: "Burn Alert: OFF",
    safetyNotifyOn: "Burn Alert: ON",
    safetyNotifyTip: "Opt-in OS desktop alert when background safety actively bursts or hits 429",
    safetyBadgeNotDetected: "No Logs",
    safetyBadgeNoEvents: "No Events",
    safetyBadgeDisabled: "Disabled",
    safetyBadgeOk: "OK",
    safetyBadgeWarn: "Near Limit",
    safetyBadgeBurst: "Bursting",
    safetyBadgeAvalanche: "429 Burst",
    safetyInlineOk: "Normal ({pre}/{lim} routine checks · {heavy} heavy reviews)",
    safetyInlineWarn: "Routine checks at {pre}/{lim} ({pct}%) — approaching rate limit",
    safetyInlineBurst: "Detected {heavy} heavy background reviews — consider starting a fresh chat",
    safetyInlineAvalanche: "Hit {c429} rate-limit/escalation events with {heavy} heavy reviews",
    safetyInlineNotDetected: "No local Antigravity safety logs detected yet",
    safetyInlineNoEvents: "Scanned {bytes} · no background safety events recorded",
    safetyInlineDisabled: "Safety audit disabled in settings",
    safetyRestartNote: "Desktop log rotation/restart truncation detected; cursor state preserved.",
    safetyHeavyCountFmt: "{count}",
    safetyAvgCharsFmt: "avg {avgK}K chars",
    safetyReqsFmt: "{lines} lines parsed",
    safetyPreSubOk: "{pct}% used",
    safetyPreSubWarn: "{pct}% (high)",
    safety429SubFmt: "fallback: {esc}",
    savingsBarTip: "Context Savings: Kept out of context (Green) vs Returned to context (Red)",
    contextSaved: "Context Saved",
    keptOutTip: "Kept out of context",
    returnedTip: "Returned to context",
    pctSaved: "{rate} saved",
    metricReductionTip: "Percentage of large files and command outputs kept out of context",
    metricReductionTitle: "Reduction Rate",
    metricReductionDesc: "Window preserved",
    metricTokensTip: "Calculated tokens saved (~4 bytes per token) by keeping large files and outputs out of context",
    metricTokensTitle: "Tokens Preserved",
    metricTokensDescPrefix: "Reduced by",
    metricFilteredTip: "Total raw data intercepted versus the compact slice actually returned into context",
    metricFilteredTitle: "Data Filtered",
    metricFilteredDesc: "Raw → Returned",
    metricChunksTip: "Searchable content segments indexed locally so the model can retrieve exact details on demand",
    metricChunksTitle: "Search Index Chunks",
    inSourcesOne: "in 1 source",
    inSourcesMany: "in {n} sources",
    wdCardTitle: "Stall Guard",
    wdEnableLabel: "Guard",
    wdNotifyLabel: "Desktop Alert",
    wdEnableTip: "Toggle Sidecar Stall Guard monitoring",
    wdNotifyTip: "Opt-in OS desktop alert when a session appears hung (debounced, OFF by default)",
    wdSilenceLabel: "Silent Time",
    wdSevIdle: "Ready",
    wdSevActive: "Monitoring",
    wdSevSuspect: "Slow Response",
    wdSevStalled: "Likely Hung",
    wdSevSnoozed: "Snoozed",
    wdSevOff: "Paused",
    wdPhaseIdle: "Idle",
    wdPhaseLlm: "AI Thinking",
    wdPhaseTool: "Running Tool",
    wdPhaseBg: "Background / Subagent",
    wdHintIdle: "Idle · Auto-alerts & prepares a rescue handoff if a turn hangs",
    wdHintIdleBg: "Main turn done · Background tasks still running",
    wdHintOff: "Monitoring paused · Click Guard switch above to resume",
    wdBucketLlmLow: "Standard chat",
    wdBucketLlmHigh: "High context",
    wdBucketLlmCompact: "Compacting",
    wdBucketLlmMedia: "High-ctx + images",
    wdBucketLlmReasoning: "Deep reasoning",
    wdBucketLlmUltraHigh: "Ultra-long context",
    wdBucketLlmCompound: "Deep reasoning + long ctx",
    wdBucketSubagentLlm: "Subagent thinking",
    wdBucketToolCmd: "Shell command",
    wdBucketToolMcpLong: "Long MCP task",
    wdBucketToolMcpFast: "MCP tool",
    wdBucketToolRead: "Reading file",
    wdBucketToolHost: "Host tool",
    wdBucketBg: "Background task",
    wdTranscriptGrowing: "Still writing",
    wdSleepGuardTag: "Sleep time adjusted",
    wdSubagentTag: "subagent",
    wdCopyRescueBtn: "Copy Rescue Brief",
    wdViewBriefBtn: "View Brief",
    wdSnoozeBtn: "Snooze 5m",
    wdMarkIdleBtn: "Mark Idle",
    wdOtherAlertPrefix: "Other active alerts:",
    wdSessionsPrefix: "Tracked sessions:",
    wdJumpTip: "Click to jump to conversation ({id})",
    wdCurrentSessionTip: "Current conversation ({id})",
    wdTimerFmt: "{silent} silent / {thresh} hang limit (warn {warn})",
    wdDefaultCauseLabel: "Turn stalled",
    wdDefaultTipCheck: "Inspect the latest active tool or switch to a fresh window with the Rescue Brief.",
    wdDefaultTipCompact: "Copy the Rescue Brief or Snooze 5m if a long operation is expected.",
    rnDetailsTitle: "Remote Push Alerts",
    rnStatusOff: "OFF",
    rnStatusOn: "ON · {ch}",
    rnStatusUnconfigured: "ON (incomplete)",
    rnStatusCircuitOpen: "Paused ({s}s)",
    rnEnableLabel: "Remote Push",
    rnChannelLabel: "Channel",
    rnChannelWebhook: "Webhook",
    rnChannelTelegram: "Telegram",
    rnChannelFeishu: "Feishu / Lark",
    rnChannelDingtalk: "DingTalk",
    rnChannelBark: "Bark",
    rnChannelNtfy: "ntfy",
    rnCooldownLabel: "Cooldown(s)",
    rnUrlLabel: "HTTPS Webhook URL",
    rnUrlServerLabel: "HTTPS Server URL (optional)",
    rnUrlPlaceholder: "https://example.com/webhook",
    rnUrlBarkPlaceholder: "https://api.day.app",
    rnUrlNtfyPlaceholder: "https://ntfy.sh",
    rnTokenSecretLabel: "Signing Secret (optional)",
    rnTokenBotLabel: "Telegram Bot Token",
    rnTokenBarkLabel: "Bark Device Key",
    rnTokenBearerLabel: "Bearer Token (optional)",
    rnTokenPlaceholder: "Enter secret / token...",
    rnTokenSavedHint: "Saved (leave blank to keep)",
    rnClearBtn: "Clear",
    rnTargetChatLabel: "Telegram Chat ID",
    rnTargetTopicLabel: "ntfy Topic",
    rnTargetChatPlaceholder: "-1001234567890",
    rnTargetTopicPlaceholder: "my-agy-alerts",
    rnEventsLabel: "Alert Triggers",
    rnEventStall: "Stall",
    rnEventSafety: "Safety / 429",
    rnEventWatermark: "Context Full",
    rnEventKeepalive: "Keepalive Full",
    rnSaveBtn: "Save",
    rnTestBtn: "Send Test Notification",
    rnTestingBtn: "Sending...",
    rnPrivacyHint: "One-way HTTPS only · Sends sanitized metadata only (project + short title + alert status), never code or secrets.",
    rnEnvLockedBadge: "Env override",
    rnEnvLockedNotice: "Locked by environment variables (AGY_DART_REMOTE_NOTIFY*). Clear env vars to edit here.",
    rnSavedMsg: "Remote push settings saved.",
    rnTestOkMsg: "Test notification sent via {ch} ({ms}ms).",
    rnTestFailMsg: "Test notification failed: {err}",
    rnSaveFailMsg: "Failed to save: {err}",
    searchTitle: "Search Indexed Files & Outputs",
    searchSubtitle: "BM25 + Trigram RRF",
    searchPlaceholder: "Search indexed files, code, logs, errors, symbols...",
    searchBtn: "Search",
    loadingChunks: "Loading chunks for source...",
    searchingFts: "Searching SQLite FTS5...",
    noMatchingChunks: "No matching chunks found.",
    searchFailed: "Search failed: {msg}",
    chunkLabel: "Chunk {i}/{total}",
    recentSourcesTitle: "Recent Indexed Sources & Interceptions",
    purgeConvBtn: "Clear Conversation",
    purgeConvTip: "Clear indexed sources and events for current conversation",
    purgeAppBtn: "Clear Session",
    purgeAppTip: "Clear indexed sources and events recorded since app restart",
    purgeLifetimeBtn: "Reset Lifetime",
    purgeLifetimeTip: "Clear all stored sources, events, and metrics across all sessions",
    loadingSources: "Loading sources...",
    noSourcesView: "No indexed sources or interceptions in current view",
    filteredPrefix: "Filtered ({key}):",
    dedupPrefix: "Dedup {tool}:",
    blockedPrefix: "Blocked {tool}:",
    triggeredBySubagent: "Triggered by subagent: {agent}",
    clickToInspectSource: "Click to view indexed chunks in Search Inspector: {label}",
    chunkOne: "chunk",
    chunkMany: "chunks",
    savedWord: "saved",
    exemptTitle: "Exempt File Types",
    exemptSub: "(Bypass read_file size guard only; keeps read-dedup & cat/curl guards)",
    attachExemptTip: "Files attached directly in chat messages bypass cutoff restrictions so agents can inspect them in full",
    attachExemptText: "@ / Drag-drop attachments always exempt",
    kaMinCtxLabel: "Warm ≥",
    kaMinCtxNoMin: "(no min)",
    kaMinCtxTip: "Minimum context window % for default auto-keepalive (default 15%: 512k≈77k, 256k≈38k, 200k=30k; 0% = no minimum; per-window custom overrides bypass this threshold)",
    cutoffConvLabel: "Cutoff:",
    cutoffAppLabel: "Session Cutoff:",
    cutoffLifetimeLabel: "Global Cutoff:",
    cutoffHostCap: "45 KB (host cap)",
    cutoffCustomFmt: "{size} (custom)",
    cutoffNone: "none",
    resetDefaultsBtn: "Reset Defaults",
    resetDefaultsTip: "Restore default file categories and clear custom extensions",
    fileCategoriesLabel: "File Categories (toggle groups):",
    categoryProtectHint: "Unchecked groups (such as Source Code) are still readable — files over the cutoff guide the AI to inspect outlines and read line slices instead of dumping the whole file.",
    catSummary: "{active} of {total} active",
    catTip: "{name} ({count} types: {sample}) — Click to {action}",
    actionDisable: "disable",
    actionEnable: "enable",
    catImages: "Images",
    catDocuments: "Documents",
    catCode: "Source Code",
    catModels3d: "3D Models",
    catMusic: "Music",
    catVideo: "Video",
    catArchives: "Archives",
    customTypesLabel: "Custom File Types:",
    customCount: "{n} custom",
    noCustomExt: "No custom extensions added.",
    removeCustomTip: "Remove custom exemption",
    customExtPlaceholder: "Add extension (e.g. .csv, .parquet, .log)...",
    invalidExtFmt: "Invalid extension format (e.g. .log or .csv)",
    addBtn: "+ Add",
    exemptScopeExplainPrefix: "Exemptions and cutoffs save to",
    exemptScopeExplainSuffix: "scope (Conversation: this chat; Session: until restart; Lifetime: persistent).",
    gatesHealthTitle: "Lifecycle Gates & Engine Health",
    gatesTitle: "Active Lifecycle Gates",
    cliFilterLabel: "CLI Filter",
    readDedupLabel: "Read Dedup",
    cliFilterTip: "Toggle transparent PreToolUse.overwrite CLI filtering",
    readDedupTip: "Toggle unchanged read_file session deduplication",
    gateReadTip: "Prevents huge files from overflowing the LLM context window and guards against unchanged duplicate re-reads",
    gateReadDisabled: "read_file size cutoff disabled (read-dedup & cat/curl guards stay active)",
    gateReadEnabled: "Soft-guards >{size} un-paged ({noise} logs/minified, {review} diffs); ≤{lines}-line slices + 2-strike dedup",
    gateCmdTip: "Transparently filters noisy dev CLI outputs via PreToolUse.overwrite and blocks unbounded raw file dumps",
    gateCmdLead: "Transparently compacts noisy CLI (",
    gateCmdMid: ", tests, builds) to ≤8.8 KB + blocks unbounded ",
    gateCmdOr: " / ",
    gateLifecycleTip: "Invalidates read-dedup entries on edits and emits zero-prefix-pollution UI-only KV-cache watermark/TTL warnings",
    gateLifecycleDesc: "Prefix-stable snapshot + edit invalidation + UI-only KV-cache watch",
    healthTitle: "Engine & Storage Health",
    vacuumBtn: "Prune & Vacuum",
    vacuumOnlyBtn: "Compact DB",
    vacuumOnlyTip: "Compact SQLite database without deleting records (reclaims unused freelist pages)",
    storageReclaimableFmt: "{size} reclaimable ({pct}%)",
    vacuumingBtn: "Vacuuming...",
    vacuumFreedBtn: "Freed {size}",
    vacuumOkBtn: "Vacuum OK",
    vacuumDeferredBtn: "WAL Pending",
    vacuumTip: "Prune stale records (>14d) and run SQLite VACUUM + WAL checkpoint",
    statusHealthy: "HEALTHY",
    healthStorage: "STORAGE",
    healthStorageTip: "Local native SQLite database engine + disk size",
    healthSearch: "SEARCH MODE",
    healthSearchTip: "Hybrid search combining Porter BM25 + Trigram RRF with heading-aware Markdown chunking",
    healthSearchValue: "BM25 + Tri (MD)",
    healthCap: "INLINE CAP",
    healthCapTip: "Maximum preview slice of command/script output returned into context",
    capFormat: "{size} cap",
    healthCliDedup: "CLI / DEDUP",
    healthCliDedupTip: "Breakdown of CLI filters and unchanged read-dedup saves in current scope",
    starBannerRegionLabel: "GitHub Star Milestone",
    starBannerMsgSavings: "Saved {savedText} of context bloat so far. Antigravity updates fast — Star or Watch releases on GitHub so you never miss compatibility fixes.",
    starBannerMsgAudit: "Your Prompt Cache audit passed. Antigravity updates fast — Star or Watch releases on GitHub so you never miss compatibility fixes.",
    starBannerOpenBtn: "★ Star on GitHub",
    starBannerDismissBtn: "Dismiss",
    starBannerCopyCliBtn: "Copy gh command",
    starBannerCopyCliTip: "Copy gh api -X PUT /user/starred/zou172866/Antigravity-agy-dart to clipboard (never executed automatically)",
    starBannerCopiedNotice: "Copied — run it manually in your terminal.",
    starBannerCopyFailedNotice: "Copy failed — run manually: {cmd}",
    islandCapsuleTip: "Hover or click to expand Dynamic Island; drag to reposition",
    islandDragTip: "Drag to move Dynamic Island",
    islandCollapseTip: "Collapse back to Dynamic Island",
    islandLockOnTip: "Expanded card locked open — click to allow auto-collapse",
    islandLockOffTip: "Lock expanded card open",
    islandHostOnlyOnTip: "Antigravity-only mode ON — click to keep visible across all apps",
    islandHostOnlyOffTip: "Always visible across apps — click to show only inside Antigravity",
    islandQuotaOnTip: "Gemini quota strip ON — click to hide",
    islandQuotaOffTip: "Gemini quota strip OFF — click to show",
    islandAutoLaunchOnTip: "Auto-open on Antigravity launch: ON — click to disable",
    islandAutoLaunchOffTip: "Auto-open on Antigravity launch: OFF — click to enable",
    islandCloseTip: "Close Dynamic Island",
    islandCapsuleBusy: "Busy",
    islandCapsuleReady: "Ready",
    islandCapsuleExpired: "Exp",
    popoutCopyPromptBtn: "Prompt",
    popoutCopyPromptTip: "Generate latest anchors and copy handoff prompt for the active window",
    popoutCopyBriefBtn: "Live Brief",
    popoutCopyBriefTip: "Generate and copy real-time factual Markdown brief",
    popoutCopyCompactBtn: "/compact",
    popoutCopyCompactTip: "Generate latest anchors and copy single-line /compact focus command",
    popoutPreviewShow: "Preview Live Brief",
    popoutPreviewHide: "Hide Preview",
    popoutHandoffBusy: "Generating...",
    popoutHandoffNoTarget: "Waiting for active chat...",
    versionUpdatedTitle: "Updated to v{version}",
    versionUpdateFailed: "Update failed.",
    diagConnecting: "Connecting to agy-dart diagnostics…",
    diagLoading: "Loading agy-dart diagnostics…",
    diagCancelled: "Diagnostic request cancelled.",
    diagTitle: "agy-dart Diagnostics",
    diagStatsTitle: "agy-dart Context Stats",
    diagHealthTitle: "agy-dart Runtime Health",
    diagHealthy: "Healthy",
    diagCheckFailed: "Check Failed"
  },
  zh: {
    pageTitle: "agy-dart 上下文检查器",
    appTitle: "agy-dart 上下文护栏",
    themeModeAuto: "跟随系统",
    themeModeAutoShort: "自动",
    themeModeLight: "浅色",
    themeModeMocha: "摩卡暗色",
    themeModeMochaShort: "暗黑",
    paletteMacaron: "马卡龙",
    paletteSakura: "樱花粉雪",
    paletteUnit00: "零号机",
    paletteKairos: "凯罗斯 BL4",
    palettePandora: "潘多拉 BL2",
    paletteEcho3: "ECHO-3 全息",
    paletteCandy: "糖果弹窗",
    paletteClassic: "经典",
    appearanceMenuLabel: "主题与外观",
    appearanceMenuTip: "外观：{palette} · {mode}（点击展开选择）",
    appearancePaletteSection: "主题配色",
    appearanceThemeSection: "明暗模式",
    sectionNavTip: "快速跳转板块",
    navCtxShort: "总览",
    navSafetyShort: "安检",
    navWatchdogShort: "卡死",
    navSavingsShort: "节省",
    navSearchShort: "检索",
    navExemptShort: "豁免",
    navHealthShort: "健康",
    navCtxOverview: "本次对话上下文总览",
    navSafetyMonitor: "后台安检监测",
    navWatchdog: "防卡死监测",
    navSavings: "上下文节省率",
    navSearch: "本地索引检索",
    navExempt: "豁免文件类型",
    navHealth: "生命周期护栏与存储健康",
    scopeConv: "当前对话",
    scopeConvTip: "当前对话窗口的统计指标",
    scopeApp: "本次会话",
    scopeAppTip: "自 Antigravity 启动以来的统计指标",
    scopeLifetime: "历史累计",
    scopeLifetimeTip: "全历史累计统计指标",
    showingStatsFor: "统计范围：",
    scopeBannerConv: "当前对话",
    scopeBannerApp: "本次会话",
    scopeBannerLifetime: "历史累计（全部）",
    disconnected: "连接已断开",
    updating: "更新中...",
    updatedAt: "更新于 {t}",
    errorPrefix: "错误：{msg}",
    refreshBtn: "刷新",
    refreshingBtn: "刷新中…",
    versionTip: "当前 agy-dart 版本",
    versionCheckBtn: "检查更新",
    versionCheckTip: "从 GitHub Releases 检查 agy-dart 新版本",
    versionCheckingBtn: "检查中...",
    versionUpdateAvailableBtn: "更新 v{version}",
    versionChecking: "正在向 GitHub Releases 检查更新…",
    versionUpToDate: "当前已是最新版本（v{version}）。",
    versionAvailable: "发现新版本：v{current} → v{latest}",
    versionUpdateBtn: "立即更新",
    versionUpdatingBtn: "正在更新...",
    versionReleaseBtn: "查看更新说明",
    versionDismissBtn: "关闭",
    versionCheckFailed: "检查更新失败。",
    autoUpdateInstallLabel: "自动更新",
    autoUpdateInstallTip: "默认关闭。开启后仅对同主版本且带 SHA-256 校验的 GitHub Release 静默升级。",
    updateSourceAuto: "自动",
    updateSourceOfficial: "官方源",
    updateSourceCn: "国内镜像",
    updateSourceTip: "更新源",
    quota5hShort: "5h",
    quotaWkShort: "周",
    quotaClickRefreshTip: "Gemini 剩余额度 — 点击立即刷新",
    quotaTip5hLine: "Gemini 5小时额度：{pct}%{reset}",
    quotaTipWkLine: "Gemini 周额度：{pct}%{reset}",
    quotaTipSynced: "上次同步：{ago} · 点击刷新",
    quotaTipRefreshing: "正在刷新 Gemini 额度...",
    quotaTipStale: "上次刷新失败 · 点击重试",
    quotaResetSoon: "即将重置",
    quotaFullShort: "满额",
    quotaJustNow: "刚刚",
    quotaMinsAgo: "{m} 分钟前",
    quotaHoursAgo: "{h} 小时前",
    autoFollowOnLabel: "自动跟随：开",
    autoFollowOnWithTargetLabel: "自动跟随 · {target}",
    autoFollowOnTip: "自动跟随最新活跃窗口 — 点击锁定当前对话",
    autoFollowLockedLabel: "已锁定 · 点此恢复跟随",
    autoFollowLockedWithTargetLabel: "已锁定 · {target}",
    autoFollowLockedTip: "当前锁定在手动选择的对话 — 点击恢复自动跟随",
    popoutOpenTip: "一键弹出「自动跟随独立小窗」（切任意新旧对话都常驻显示）",
    popoutOpeningTip: "正在打开独立小窗...",
    popoutOpenLabel: "悬浮小窗",
    popoutOpeningLabel: "打开中...",
    popoutOpenedLabel: "已打开",
    popoutFocusedLabel: "已置前",
    popoutFailedLabel: "打开失败",
    popoutNewBadge: "NEW",
    popoutPinOnTip: "已始终置顶 — 点击取消独立小窗置顶",
    popoutPinOffTip: "点击让独立小窗始终置顶浮在最前",
    starHeaderLabel: "Star",
    starHeaderTip: "去 GitHub 点 Star / Watch Releases 跟进 Antigravity 兼容修复",
    kvCardTitle: "本次对话上下文总览",
    kvGlobalKeepaliveLabel: "全局加热",
    kvGlobalKeepaliveTip: "全局默认缓存续温次数（0 = 默认关闭；1–20 = 默认自动加热次数）",
    kvGlobalKeepaliveMaxTip: "设置全局默认续温次数（0–20 次；填 0 关闭默认自动加热）",
    kvKeepaliveLabel: "自动续温",
    kvKeepaliveCustomLabel: "本窗续温",
    kvKeepaliveTip: "默认关闭。在预计到期前约 60 秒发送仅回复 OK 的消息，余量过窄时自动跳过。",
    kvKeepaliveMaxTip: "当前对话允许自动续温的最大次数（1–20 次）",
    kvKeepaliveIntervalAuto: "动态(现方案)",
    kvKeepaliveInterval4m: "固定 4min",
    kvKeepaliveInterval9m: "固定 9min",
    kvKeepaliveInterval15m: "固定 15min",
    kvKeepaliveIntervalCustom: "自定义",
    kvKeepaliveIntervalTip: "本窗口续温触发策略",
    kvKeepaliveIntervalCustomTip: "自定义固定续温间隔（1–60 分钟）",
    kvKeepaliveFollowBtn: "随全局",
    kvKeepaliveFollowTip: "清除本窗口独立覆盖，恢复跟随全局设置",
    kvKeepaliveResetTip: "手动将当前对话已续温次数重置为 0",
    kvTtlNotifyLabel: "临期提醒",
    kvTtlNotifyTip: "为开启续温的窗口显示高上下文缓存临期桌面提醒。",
    kvWarmNowBtn: "续温 1×",
    kvWarmPendingBtn: "续温中...",
    handoffBrief: "交接简报",
    handoffTipDefault: "生成缓存友好的上下文压缩 / 跨窗口交接简报",
    handoffRefreshTip: "基于最新工作区与检查点重新生成简报",
    handoffCloseTip: "收起交接简报预览",
    handoffPlaceholder: "点击右上角「交接简报」生成当前会话快照...",
    handoffGenerating: "生成中...",
    handoffGeneratingBody: "正在生成交接简报...",
    handoffEmpty: "（空交接简报）",
    handoffTruncated: "已截断",
    handoffError: "出错",
    handoffFailBody: "生成交接简报失败：{msg}",
    handoffWarmthCold: "缓存已冷 — 优先直接复制「事实简报」用于 /compact 或新窗口接手。",
    handoffWarmthWarm: "缓存尚热 — 准备换窗时可复制「给当前窗口的交接指令」让当前模型总结。",
    handoffWarmthDefault: "可直接复制「事实简报」，或在换窗前复制「交接指令」给当前模型整理。",
    handoffGreetingLabel: "指令称呼：",
    handoffGreetingTip: "交接指令开头与生成交接单首句使用的称呼风格",
    handoffGreetingBaby: "宝宝（默认）",
    handoffGreetingPartner: "伙伴（中性鼓励）",
    handoffGreetingWingman: "战友（并肩鼓励）",
    handoffGreetingNone: "无称呼（纯通用）",
    handoffGreetingCustom: "自定义...",
    handoffGreetingCustomPlaceholder: "输入称呼（留空=无称呼）",
    handoffGreetingCustomTip: "输入自定义称呼（最多 24 字；留空则按无称呼处理）",
    copyBriefBtn: "复制事实简报",
    copyPromptBtn: "复制给当前窗口的交接指令",
    copyCompactBtn: "复制 /compact 压缩指令",
    copiedBtn: "已复制",
    handoffPromptCopiedBtn: "指令已复制",
    handoffCompactCopiedBtn: "压缩指令已复制",
    copyFailedBtn: "复制失败",
    handoffCopyTip: "复制由本地事实确定的 Markdown 交接简报到剪贴板",
    handoffPromptTip: "复制含本次快照事实锚点的语义交接指令",
    handoffCompactTip: "复制单行 /compact 焦点指令",
    kpiContext: "当前上下文",
    kpiCacheHit: "缓存命中率",
    kpiGuardSaved: "已挡冗余",
    kpiCacheBusts: "缓存失效",
    kpiRePrefillWaste: "重填浪费",
    guardSavedSub: "已省 {rate}",
    ctxSynthIdle: "本次对话护栏已挡住 ~{tok} tok 冗余（节省 {rate}）",
    ctxSynthActive: "窗口已用 {pct}% · 护栏已挡住 ~{tok} tok 冗余（节省 {rate}）",
    wmOk: "正常",
    wmHigh: "偏高 >={k}k",
    wmCritical: "告急 >={k}k",
    tempHot: "热缓存",
    tempWarm: "温缓存",
    tempCold: "冷缓存",
    ttlBarLabel: "提示词缓存 TTL",
    ttlActiveBar: "执行中 · 本轮完成后刷新",
    ttlActiveBadge: "TTL：执行中",
    ttlWarmBar: "预计 {rem} / {total}",
    ttlExpiredBar: "0s / {total} · 预计已过期（空闲 {idle}）",
    ttlExpiredBadge: "TTL 已过期（空闲 {idle}）",
    ttlExpiringBar: "预计 {rem} / {total} · 即将过期",
    ttlLeftBadge: "TTL 约剩 {rem}",
    ttlColdBadge: "TTL：冷态",
    guidanceNoCheck: "还没有检查结果。",
    guidancePass: "刚才的检查通过了，可以接着做。",
    guidancePassNamed: "{name} 通过了，可以接着做。",
    guidanceFailSingleCheck: "最近一次检查（{name}）没过。先看最近一次报错。",
    guidanceTimeout: "检查超时，结果还不知道。可以重跑这项检查。",
    guidanceCritical: "这段对话快满了。先复制交接简报，记下做到哪儿，再压缩。",
    guidanceViewErrorBtn: "看报错",
    guidanceHideErrorBtn: "收起报错",
    guidanceCopyHandoffBtn: "复制交接简报",
    errorBadgeLatest: "最近一次报错",
    errorBadgePrevious: "上一次真实报错",
    errorViewerCloseTip: "收起报错详情",
    errorMetaExit: "退出码 {code}",
    errorViewerNoExcerpt: "（未捕获到原始报错输出；检查退出码 {code}）",
    errorViewerNoExcerptNoCode: "（未捕获到原始报错输出）",
    compTitle: "上下文构成",
    turnsLegend: "绿 ≥85% · 蓝 ≥50% · 红 失效",
    turnsLegendSakura: "粉 ≥85% · 桃 ≥50% · 莓 失效",
    bustAwaiting: "失效归因：等待会话轨迹...",
    noTranscriptUsage: "暂未记录到会话 Token 用量。",
    stateOn: "开",
    stateOff: "关",
    safetyCardTitle: "后台安检监测",
    safetyCardRegionLabel: "后台安检监测",
    safetyChecking: "正在查看后台安检日志...",
    safetyDetailsBtn: "详情",
    safetyHideBtn: "收起",
    safetyRefreshTip: "立即重新扫描本机 Antigravity 后台安检日志",
    safetyKpiPrecheck: "近 5h 常规安检",
    safetyKpiPrecheckTip: "近 5 小时后台轻量预检次数；超过约 4,400 次容易撞限流触发大模型重审",
    safetyKpiHeavy: "大模型白审",
    safetyKpiHeavyTip: "后台升级拉大模型重审长聊天记录的次数与平均字符数",
    safetyKpiHidden: "一级触发 / 已解析行",
    safetyKpiHiddenTip: "一级安检触发数与已识别日志行数",
    safetyKpi429: "429 与升级次数",
    safetyKpi429Tip: "HTTP 429 限流命中与降级重审次数",
    safetyHandoffBtn: "整理进度，换新对话",
    safetyHandoffTip: "把当前对话做到哪了自动整理成一小段文字，换新对话继续干",
    safetyCopyReportBtn: "复制排查证据（已去隐私）",
    safetyCopyReportTip: "仅在需要反馈问题时一键复制脱敏证据",
    safetyCopied: "已复制脱敏审计证据",
    safetyCopyFailed: "复制失败",
    safetyNotifyOff: "偷烧弹窗提醒：关",
    safetyNotifyOn: "偷烧弹窗提醒：开",
    safetyNotifyTip: "开启后，一旦后台安检狂烧额度或撞上 429，立刻弹桌面通知提醒换新窗",
    safetyBadgeNotDetected: "无日志",
    safetyBadgeNoEvents: "无记录",
    safetyBadgeDisabled: "已关闭",
    safetyBadgeOk: "正常",
    safetyBadgeWarn: "快到上限",
    safetyBadgeBurst: "正在偷烧额度",
    safetyBadgeAvalanche: "429 疯狂偷烧",
    safetyInlineOk: "运行正常（常规安检 {pre}/{lim} 次 · 大模型重审 {heavy} 次）",
    safetyInlineWarn: "常规安检已达 {pre}/{lim}（{pct}%），快到限流红线，建议放缓并发",
    safetyInlineBurst: "检测到 {heavy} 次后台大模型重审，建议换新对话止血",
    safetyInlineAvalanche: "已触发 {c429} 次 429 限流/升级，伴随 {heavy} 次大模型重审",
    safetyInlineNotDetected: "暂未检测到本机反重力安检日志（不影响正常使用）",
    safetyInlineNoEvents: "已扫描 {bytes} · 暂无后台安检事件记录",
    safetyInlineDisabled: "已在设置中关闭监测",
    safetyRestartNote: "提示：检测到桌面端日志截断/重启，agy-dart 游标状态已保留。",
    safetyHeavyCountFmt: "{count} 次",
    safetyAvgCharsFmt: "均 {avgK}K 字符",
    safetyReqsFmt: "已解析 {lines} 行",
    safetyPreSubOk: "已用 {pct}%（安全）",
    safetyPreSubWarn: "已用 {pct}%（偏高）",
    safety429SubFmt: "升级：{esc} 次",
    savingsBarTip: "上下文节省比例：已挡在上下文外（绿） vs 实际注入上下文（红）",
    contextSaved: "上下文节省率",
    keptOutTip: "已挡在上下文外",
    returnedTip: "实际注入上下文",
    pctSaved: "已省 {rate}",
    metricReductionTip: "大文件与命令输出被挡在上下文之外的体积比例",
    metricReductionTitle: "压缩节省率",
    metricReductionDesc: "上下文留存比例",
    metricTokensTip: "按约 4 字节 / Token 估算通过拦截与过滤节省的 Token 数",
    metricTokensTitle: "已省 Token",
    metricTokensDescPrefix: "已减少注入",
    metricFilteredTip: "原始拦截数据总量对比实际注入模型的精简内容",
    metricFilteredTitle: "已过滤数据",
    metricFilteredDesc: "原始拦截 → 实际注入",
    metricChunksTip: "已写入本地 SQLite FTS5 索引的分块数，支持按需精准检索",
    metricChunksTitle: "本地索引分块",
    inSourcesOne: "共 1 个来源",
    inSourcesMany: "共 {n} 个来源",
    wdCardTitle: "防卡死监测",
    wdEnableLabel: "防卡死",
    wdNotifyLabel: "桌面弹窗",
    wdEnableTip: "开关防卡死监测：开启后 AI 长时间卡住无输出会自动预警并准备交接简报",
    wdNotifyTip: "默认关闭：勾选后，判定疑似卡死时弹出系统桌面通知",
    wdSilenceLabel: "已无新输出",
    wdSevIdle: "正常待命",
    wdSevActive: "正常监测中",
    wdSevSuspect: "响应偏慢",
    wdSevStalled: "疑似卡死",
    wdSevSnoozed: "已延后提醒",
    wdSevOff: "已关闭",
    wdPhaseIdle: "空闲",
    wdPhaseLlm: "AI 思考/输出中",
    wdPhaseTool: "执行工具中",
    wdPhaseBg: "后台任务/子代理",
    wdHintIdle: "对话空闲中 · AI 长时间无输出时会自动预警并备好交接简报",
    wdHintIdleBg: "主对话已结束 · 后台任务仍在运行",
    wdHintOff: "已暂停卡死监测 · 点击右上角开关可重新开启",
    wdBucketLlmLow: "常规对话",
    wdBucketLlmHigh: "高上下文",
    wdBucketLlmCompact: "压缩上下文中",
    wdBucketLlmMedia: "高上下文含图片",
    wdBucketLlmReasoning: "深度推理",
    wdBucketLlmUltraHigh: "超长上下文",
    wdBucketLlmCompound: "深度推理·超长窗",
    wdBucketSubagentLlm: "子代理推理",
    wdBucketToolCmd: "终端命令",
    wdBucketToolMcpLong: "长耗时 MCP",
    wdBucketToolMcpFast: "MCP 工具",
    wdBucketToolRead: "读取文件",
    wdBucketToolHost: "编辑器工具",
    wdBucketBg: "后台任务",
    wdTranscriptGrowing: "正在持续输出",
    wdSleepGuardTag: "已扣减休眠时间",
    wdSubagentTag: "子代理",
    wdCopyRescueBtn: "复制抢救简报",
    wdViewBriefBtn: "展开简报",
    wdSnoozeBtn: "延后 5 分钟",
    wdMarkIdleBtn: "标为空闲",
    wdOtherAlertPrefix: "其他会话告警：",
    wdSessionsPrefix: "多窗口会话：",
    wdJumpTip: "点击跳转到该会话（{id}）",
    wdCurrentSessionTip: "当前会话（{id}）",
    wdTimerFmt: "已等 {silent} / 超 {thresh} 判定卡死（{warn} 提醒）",
    wdDefaultCauseLabel: "对话疑似卡死",
    wdDefaultTipCheck: "检查当前工具状态，或复制抢救简报在新窗口继续。",
    wdDefaultTipCompact: "若为正常长耗时任务，可点击延后 5 分钟或复制抢救简报。",
    rnDetailsTitle: "远程推送告警",
    rnStatusOff: "关",
    rnStatusOn: "开 · {ch}",
    rnStatusUnconfigured: "开（未配完整）",
    rnStatusCircuitOpen: "熔断冷却 ({s}s)",
    rnEnableLabel: "远程推送",
    rnChannelLabel: "通道",
    rnChannelWebhook: "Webhook",
    rnChannelTelegram: "Telegram",
    rnChannelFeishu: "飞书 / Lark",
    rnChannelDingtalk: "钉钉",
    rnChannelBark: "Bark",
    rnChannelNtfy: "ntfy",
    rnCooldownLabel: "冷却(秒)",
    rnUrlLabel: "HTTPS Webhook 地址",
    rnUrlServerLabel: "HTTPS 服务地址（可选）",
    rnUrlPlaceholder: "https://example.com/webhook",
    rnUrlBarkPlaceholder: "https://api.day.app",
    rnUrlNtfyPlaceholder: "https://ntfy.sh",
    rnTokenSecretLabel: "加签密钥（可选）",
    rnTokenBotLabel: "Telegram Bot Token",
    rnTokenBarkLabel: "Bark Device Key",
    rnTokenBearerLabel: "Bearer Token（可选）",
    rnTokenPlaceholder: "输入密钥或 Token...",
    rnTokenSavedHint: "已保存（留空保持不变）",
    rnClearBtn: "清除",
    rnTargetChatLabel: "Telegram Chat ID",
    rnTargetTopicLabel: "ntfy Topic",
    rnTargetChatPlaceholder: "-1001234567890",
    rnTargetTopicPlaceholder: "my-agy-alerts",
    rnEventsLabel: "触发告警项",
    rnEventStall: "卡死超时",
    rnEventSafety: "后台偷烧/429",
    rnEventWatermark: "上下文临满",
    rnEventKeepalive: "续温耗尽",
    rnSaveBtn: "保存配置",
    rnTestBtn: "发送测试通知",
    rnTestingBtn: "发送中...",
    rnPrivacyHint: "仅单向 HTTPS 推送 · 只发脱敏元数据（项目名 + 短标题 + 告警状态），绝不发送代码或密钥。",
    rnEnvLockedBadge: "环境变量覆盖",
    rnEnvLockedNotice: "当前受环境变量（AGY_DART_REMOTE_NOTIFY*）锁定；清除环境变量后可在此编辑。",
    rnSavedMsg: "远程推送配置已保存。",
    rnTestOkMsg: "测试通知已通过 {ch} 发送成功（{ms}ms）。",
    rnTestFailMsg: "测试通知发送失败：{err}",
    rnSaveFailMsg: "保存失败：{err}",
    searchTitle: "本地索引检索",
    searchSubtitle: "BM25 + Trigram RRF",
    searchPlaceholder: "搜索已索引的文件、代码、日志、报错或符号...",
    searchBtn: "搜索",
    loadingChunks: "正在加载该来源的分块...",
    searchingFts: "正在检索 SQLite FTS5...",
    noMatchingChunks: "未找到匹配分块。",
    searchFailed: "搜索失败：{msg}",
    chunkLabel: "分块 {i}/{total}",
    recentSourcesTitle: "最近索引来源与拦截记录",
    purgeConvBtn: "清空当前对话",
    purgeConvTip: "清空当前对话的索引来源与统计事件",
    purgeAppBtn: "清空本次会话",
    purgeAppTip: "清空本次应用启动后记录的索引与事件",
    purgeLifetimeBtn: "重置全部历史",
    purgeLifetimeTip: "清空所有会话存储的全部索引来源、事件与统计",
    loadingSources: "正在加载来源...",
    noSourcesView: "当前范围暂无索引来源或拦截记录",
    filteredPrefix: "已过滤 ({key})：",
    dedupPrefix: "去重拦截 {tool}：",
    blockedPrefix: "已拦截 {tool}：",
    triggeredBySubagent: "由子 Agent 触发：{agent}",
    clickToInspectSource: "点击在索引检索中查看分块：{label}",
    chunkOne: "分块",
    chunkMany: "分块",
    savedWord: "已省",
    exemptTitle: "豁免文件类型",
    exemptSub: "（仅跳过 read_file 体积拦截，保留读去重与 cat/curl 防护）",
    attachExemptTip: "聊天中通过 @ 或拖拽直接附加的文件始终豁免截断，保证模型完整查看",
    attachExemptText: "@ / 拖拽附件始终豁免",
    kaMinCtxLabel: "续温门槛",
    kaMinCtxNoMin: "（无门槛）",
    kaMinCtxTip: "默认自动续温的上下文窗口百分比门槛（默认 15%：512k≈77k、256k≈38k、200k=30k；填 0% 无门槛；单窗口手动开启/自定义续温不受此门槛限制）",
    cutoffConvLabel: "截断阈值：",
    cutoffAppLabel: "会话阈值：",
    cutoffLifetimeLabel: "全局阈值：",
    cutoffHostCap: "45 KB（宿主上限）",
    cutoffCustomFmt: "{size}（自定义）",
    cutoffNone: "不限制",
    resetDefaultsBtn: "恢复默认",
    resetDefaultsTip: "恢复默认文件分组并清空自定义扩展名",
    fileCategoriesLabel: "文件分组（点击开关）：",
    categoryProtectHint: "未勾选分组（如源代码）并非禁止读取，而是在文件超过截断阈值时引导 AI 先看大纲再按行分段精读，防止大文件撑爆上下文。",
    catSummary: "已启用 {active} / {total} 组",
    catTip: "{name}（{count} 种：{sample}）— 点击{action}",
    actionDisable: "关闭",
    actionEnable: "启用",
    catImages: "图片",
    catDocuments: "文档",
    catCode: "源代码",
    catModels3d: "3D 模型",
    catMusic: "音频",
    catVideo: "视频",
    catArchives: "压缩包",
    customTypesLabel: "自定义扩展名：",
    customCount: "{n} 项自定义",
    noCustomExt: "暂无自定义扩展名。",
    removeCustomTip: "移除该自定义豁免",
    customExtPlaceholder: "添加扩展名（如 .csv, .parquet, .log）...",
    invalidExtFmt: "扩展名格式无效（例如 .log 或 .csv）",
    addBtn: "+ 添加",
    exemptScopeExplainPrefix: "当前写入",
    exemptScopeExplainSuffix: "范围（当前对话仅本窗口；本次会话重启前有效；历史累计持久化）。",
    gatesHealthTitle: "生命周期护栏与存储健康",
    gatesTitle: "生命周期护栏状态",
    cliFilterLabel: "CLI 过滤",
    readDedupLabel: "读去重",
    cliFilterTip: "开关透明 CLI 输出降噪（PreToolUse.overwrite）",
    readDedupTip: "开关同会话未变更文件二次读取去重",
    gateReadTip: "防止超大文件撑爆上下文，并拦截未修改文件的重复读取",
    gateReadDisabled: "read_file 体积拦截已关闭（读去重与 cat/curl 防护仍生效）",
    gateReadEnabled: ">{size} 未分页软护栏（日志/压缩 {noise}，diff/patch {review}）；≤{lines} 行切片 + 二次读去重",
    gateCmdTip: "通过 PreToolUse.overwrite 透明压缩开发命令输出，并硬拒绝无界整文件打印",
    gateCmdLead: "透明压缩高频 CLI（",
    gateCmdMid: "、测试、构建）至 ≤8.8 KB，并拦截无界 ",
    gateCmdOr: " / ",
    gateLifecycleTip: "编辑文件自动失效读去重缓存，并通过零前缀污染 UI-only 通道推送 KV-Cache 水位/TTL 预警",
    gateLifecycleDesc: "前缀稳定启动快照 + 编辑自动失效去重 + 零污染 UI-only 缓存监控",
    healthTitle: "引擎与存储健康",
    vacuumBtn: "清理并压缩库",
    vacuumOnlyBtn: "无损压缩库",
    vacuumOnlyTip: "仅执行 SQLite VACUUM 回收空洞页（不删除任何已索引记录）",
    storageReclaimableFmt: "可回收 {size}（{pct}%）",
    vacuumingBtn: "压缩中...",
    vacuumFreedBtn: "已释放 {size}",
    vacuumOkBtn: "压缩完成",
    vacuumDeferredBtn: "待截断 WAL",
    vacuumTip: "清理超过 14 天的过期记录并执行 SQLite VACUUM 与 WAL 检查点",
    statusHealthy: "健康",
    healthStorage: "存储引擎",
    healthStorageTip: "本地原生 SQLite 数据库引擎与磁盘占用",
    healthSearch: "检索模式",
    healthSearchTip: "Porter BM25 + Trigram RRF 混合检索，支持 Markdown 标题感知分块",
    healthSearchValue: "BM25 + Tri (MD)",
    healthCap: "内联上限",
    healthCapTip: "单次工具/沙盒输出内联返回给模型的最大体积上限",
    capFormat: "上限 {size}",
    healthCliDedup: "过滤 / 去重",
    healthCliDedupTip: "当前范围内 CLI 过滤与未变读去重的生效次数",
    starBannerRegionLabel: "GitHub Star 里程碑",
    starBannerMsgSavings: "已为你累计拦下 {savedText} 冗余上下文。Antigravity 更新频繁，去 GitHub 点个 Star / Watch 防下次失效找不到修复版。",
    starBannerMsgAudit: "Prompt Cache 体检已通过。Antigravity 更新频繁，去 GitHub 点个 Star / Watch 防下次失效找不到修复版。",
    starBannerOpenBtn: "★ 去 GitHub 点 Star",
    starBannerDismissBtn: "不再提示",
    starBannerCopyCliBtn: "复制 gh 命令",
    starBannerCopyCliTip: "仅将 gh api -X PUT /user/starred/zou172866/Antigravity-agy-dart 复制到剪贴板，绝不自动执行",
    starBannerCopiedNotice: "已复制，需自行在终端运行",
    starBannerCopyFailedNotice: "复制失败，可手动执行：{cmd}",
    islandCapsuleTip: "悬停或点击展开灵动岛卡片；按住可拖动位置",
    islandDragTip: "按住拖动调整灵动岛位置",
    islandCollapseTip: "收起回灵动岛胶囊",
    islandLockOnTip: "已锁定展开 — 点击恢复移开鼠标自动收起",
    islandLockOffTip: "锁定展开卡片（移开鼠标不自动收起）",
    islandHostOnlyOnTip: "仅在 Antigravity 内显示：开 — 点击切回全局常驻悬浮",
    islandHostOnlyOffTip: "全局常驻悬浮中 — 点击切为仅在 Antigravity 内显示",
    islandQuotaOnTip: "Gemini 额度条：开 — 点击隐藏",
    islandQuotaOffTip: "Gemini 额度条：关 — 点击显示",
    islandAutoLaunchOnTip: "启动 Antigravity 时自动打开灵动岛：开 — 点击关闭",
    islandAutoLaunchOffTip: "启动 Antigravity 时自动打开灵动岛：关 — 点击开启",
    islandCloseTip: "关闭灵动岛",
    islandCapsuleBusy: "忙碌",
    islandCapsuleReady: "就绪",
    islandCapsuleExpired: "过期",
    popoutCopyPromptBtn: "交接提示",
    popoutCopyPromptTip: "自动拉取当前对话最新锚点并复制给当前窗口的交接简报口令",
    popoutCopyBriefBtn: "实时简报",
    popoutCopyBriefTip: "自动生成并复制当前对话的最新实时 Markdown 事实简报",
    popoutCopyCompactBtn: "/compact",
    popoutCopyCompactTip: "自动拉取最新锚点并复制单行 /compact 焦点压缩指令",
    popoutPreviewShow: "预览实时简报",
    popoutPreviewHide: "收起预览",
    popoutHandoffBusy: "生成中...",
    popoutHandoffNoTarget: "等待识别当前对话...",
    versionUpdatedTitle: "已更新至 v{version}",
    versionUpdateFailed: "更新失败。",
    diagConnecting: "正在连接 agy-dart 诊断…",
    diagLoading: "正在加载 agy-dart 诊断…",
    diagCancelled: "诊断请求已取消。",
    diagTitle: "agy-dart 诊断",
    diagStatsTitle: "agy-dart 上下文统计",
    diagHealthTitle: "agy-dart 运行时健康",
    diagHealthy: "健康",
    diagCheckFailed: "检查异常"
  }
};
function Yt(t) {
  const n = String(t ?? "").trim().toLowerCase();
  return n === "zh" || n === "en" ? n : null;
}
function ta(t = {}) {
  try {
    const n = t.search ?? (typeof window < "u" ? window.location?.search ?? "" : ""), e = new URLSearchParams(n), o = Yt(e.get("lang"));
    if (o) return o;
  } catch {
  }
  try {
    const n = t.storage !== void 0 ? t.storage : typeof localStorage < "u" ? localStorage : null;
    if (n) {
      const e = Yt(n.getItem(In));
      if (e) return e;
    }
  } catch {
  }
  try {
    if ((t.navigatorLanguage ?? (typeof navigator < "u" ? navigator.language ?? "" : "")).trim().toLowerCase().startsWith("zh"))
      return "zh";
  } catch {
  }
  return "en";
}
function na(t, n = typeof localStorage < "u" ? localStorage : null) {
  try {
    n?.setItem(In, t);
  } catch {
  }
}
function aa(t, n) {
  if (!n) return t;
  let e = t;
  for (const [o, s] of Object.entries(n))
    e = e.split(`{${o}}`).join(String(s ?? ""));
  return e;
}
function i(t, n, e) {
  const s = (dt[t] ?? dt.en)[n] ?? dt.en[n] ?? n;
  return aa(s, e);
}
function j(t) {
  const n = Number(t || 0);
  return !Number.isFinite(n) || n <= 0 ? "0 B" : n < 1024 ? `${n} B` : n < 1024 * 1024 ? `${(n / 1024).toFixed(1)} KB` : `${(n / (1024 * 1024)).toFixed(2)} MB`;
}
function X(t) {
  const n = Math.max(0, Math.round(Number(t || 0)));
  if (n < 60) return `${n}s`;
  const e = Math.floor(n / 60), o = n % 60;
  return o === 0 ? `${e}m` : `${e}m${o}s`;
}
function le(t) {
  const n = Math.max(0, Math.round(Number(t || 0)));
  return n >= 1e3 ? `${Math.round(n / 1e3)}k` : String(n);
}
function ia(t = typeof document < "u" ? document : null) {
  const n = t?.querySelector('meta[name="agy-dart-version"]')?.getAttribute("content")?.trim() ?? "";
  return !n || n === "__AGY_DART_VERSION__" ? "--" : n.startsWith("v") ? n : `v${n}`;
}
function oa(t, n, e = Date.now()) {
  if (!t || t <= 0) return i(n, "quotaJustNow");
  const o = Math.max(0, Math.floor((e - t) / 1e3));
  if (o < 60) return i(n, "quotaJustNow");
  const s = Math.floor(o / 60);
  return s < 60 ? i(n, "quotaMinsAgo", { m: s }) : i(n, "quotaHoursAgo", { h: Math.floor(s / 60) });
}
function Ze(t, n, e, o = Date.now()) {
  if (!t || t <= 0)
    return n >= 100 ? i(e, "quotaFullShort") : "--";
  const s = t - o;
  if (s <= 0) return i(e, "quotaResetSoon");
  const l = Math.ceil(s / 6e4);
  if (l < 60) return `${l}m`;
  const f = Math.floor(l / 60), u = l % 60;
  if (f < 24) return u > 0 ? `${f}h${u}m` : `${f}h`;
  const v = Math.floor(f / 24), p = f % 24;
  return p > 0 ? `${v}d${p}h` : `${v}d`;
}
async function ra(t, n = typeof document < "u" ? document : null) {
  if (!t) return !1;
  if (typeof navigator < "u" && navigator.clipboard && typeof navigator.clipboard.writeText == "function")
    try {
      return await navigator.clipboard.writeText(t), !0;
    } catch {
    }
  if (n && n.body && typeof n.createElement == "function") {
    const e = n.createElement("textarea");
    e.value = t, e.setAttribute("readonly", ""), e.style.position = "fixed", e.style.top = "-9999px", e.style.left = "-9999px", n.body.appendChild(e), e.focus(), e.select();
    try {
      return !!n.execCommand("copy");
    } catch {
      return !1;
    } finally {
      n.body.removeChild(e);
    }
  }
  return !1;
}
const Jt = [
  {
    id: "images",
    labelKey: "catImages",
    extensions: [".png", ".jpg", ".jpeg", ".gif", ".webp", ".svg", ".bmp", ".ico", ".tiff", ".psd"]
  },
  {
    id: "documents",
    labelKey: "catDocuments",
    extensions: [".pdf", ".docx", ".doc", ".xlsx", ".xls", ".pptx", ".ppt", ".odt", ".rtf"]
  },
  {
    id: "code",
    labelKey: "catCode",
    extensions: [".js", ".mjs", ".cjs", ".ts", ".tsx", ".jsx", ".py", ".rs", ".go", ".java", ".c", ".cpp", ".h", ".cs", ".html", ".css", ".yaml", ".yml", ".sh", ".ps1"]
  },
  {
    id: "models3d",
    labelKey: "catModels3d",
    extensions: [".blend", ".fbx", ".obj", ".gltf", ".glb", ".stl", ".dae", ".3ds", ".step", ".iges"]
  },
  {
    id: "music",
    labelKey: "catMusic",
    extensions: [".mp3", ".wav", ".ogg", ".flac", ".aac", ".m4a", ".wma", ".midi"]
  },
  {
    id: "video",
    labelKey: "catVideo",
    extensions: [".mp4", ".mov", ".avi", ".mkv", ".webm", ".flv", ".wmv", ".m4v"]
  },
  {
    id: "archives",
    labelKey: "catArchives",
    extensions: [".zip", ".tar", ".gz", ".7z", ".rar", ".wasm"]
  }
], sa = /* @__PURE__ */ new Set([2048, 4096, 8192, 16384, 32768, 46080, 65536, 0]);
function la({ state: t, store: n }) {
  const { locale: e } = t, [o, s] = xt(""), l = t.island?.windowTokens ?? t.cacheDiag?.modelProfile?.windowTokens ?? 2e5, f = Math.max(1, Math.round(l / 1e3)), u = Math.round(l * t.warmMinCtxPct / 100 / 1e3), v = t.warmMinCtxPct <= 0 ? i(e, "kaMinCtxNoMin") : `≈${u}k/${f}k`, p = t.scope === "lifetime" ? i(e, "cutoffLifetimeLabel") : t.scope === "app" ? i(e, "cutoffAppLabel") : i(e, "cutoffConvLabel"), y = t.scope === "app" ? i(e, "scopeApp") : t.scope === "lifetime" ? i(e, "scopeLifetime") : i(e, "scopeConv"), T = !sa.has(t.cutoffBytes), d = async () => {
    await n.addCustomExemption(o) && s("");
  };
  return /* @__PURE__ */ a(
    "details",
    {
      id: "exempt-accordion",
      "data-band": "exempt",
      class: "card accordion-band",
      open: !0,
      "data-popout-hide": "true",
      children: [
        /* @__PURE__ */ a("summary", { class: "accordion-summary", children: [
          /* @__PURE__ */ a("span", { class: "accordion-left", children: [
            /* @__PURE__ */ a("svg", { class: "accordion-chevron", fill: "none", viewBox: "0 0 24 24", stroke: "currentColor", "stroke-width": "2", "aria-hidden": "true", children: /* @__PURE__ */ a("path", { "stroke-linecap": "round", "stroke-linejoin": "round", d: "M9 5l7 7-7 7" }) }),
            /* @__PURE__ */ a("h2", { class: "card-title", children: i(e, "exemptTitle") }),
            /* @__PURE__ */ a("span", { class: "muted-note", children: i(e, "exemptSub") })
          ] }),
          /* @__PURE__ */ a("span", { class: "accordion-right", children: [
            /* @__PURE__ */ a("span", { id: "category-summary", class: "mono muted-note", children: i(e, "catSummary", {
              active: t.activeCategories.length,
              total: Jt.length
            }) }),
            /* @__PURE__ */ a("span", { id: "custom-count", class: "mono muted-note", children: i(e, "customCount", { n: t.customExtensions.length }) })
          ] })
        ] }),
        /* @__PURE__ */ a("div", { class: "accordion-body", children: [
          /* @__PURE__ */ a("div", { class: "card-head", children: [
            /* @__PURE__ */ a("span", { class: "muted-note", title: i(e, "attachExemptTip"), children: i(e, "attachExemptText") }),
            /* @__PURE__ */ a("div", { class: "card-actions", children: [
              /* @__PURE__ */ a("div", { id: "ka-min-ctx-control", class: "cutoff-control", title: i(e, "kaMinCtxTip"), children: [
                /* @__PURE__ */ a("span", { id: "ka-min-ctx-label", children: i(e, "kaMinCtxLabel") }),
                /* @__PURE__ */ a(
                  "input",
                  {
                    id: "ka-min-ctx-pct-input",
                    type: "number",
                    min: 0,
                    max: 100,
                    step: 1,
                    class: "cutoff-num-input",
                    value: String(t.warmMinCtxPct),
                    onWheel: (m) => {
                      document.activeElement === m.currentTarget && m.currentTarget.blur();
                    },
                    onChange: (m) => n.setWarmMinCtxPct(Number(m.target.value || 0))
                  }
                ),
                /* @__PURE__ */ a("span", { class: "mono muted-note", children: "%" }),
                /* @__PURE__ */ a("span", { id: "ka-min-ctx-k-hint", class: "mono muted-note", children: v })
              ] }),
              /* @__PURE__ */ a("div", { class: "cutoff-control", children: [
                /* @__PURE__ */ a("span", { id: "cutoff-scope-label", children: p }),
                /* @__PURE__ */ a(
                  "select",
                  {
                    id: "cutoff-select",
                    class: "cutoff-select",
                    value: String(t.cutoffBytes),
                    onChange: (m) => void n.setCutoffBytes(Number(m.target.value || 0)),
                    children: [
                      /* @__PURE__ */ a("option", { value: "2048", children: "2 KB" }),
                      /* @__PURE__ */ a("option", { value: "4096", children: "4 KB" }),
                      /* @__PURE__ */ a("option", { value: "8192", children: "8 KB" }),
                      /* @__PURE__ */ a("option", { value: "16384", children: "16 KB" }),
                      /* @__PURE__ */ a("option", { value: "32768", children: "32 KB" }),
                      /* @__PURE__ */ a("option", { id: "cutoff-host-opt", value: "46080", children: i(e, "cutoffHostCap") }),
                      /* @__PURE__ */ a("option", { value: "65536", children: "64 KB" }),
                      /* @__PURE__ */ a("option", { id: "cutoff-none-opt", value: "0", children: i(e, "cutoffNone") }),
                      T && /* @__PURE__ */ a("option", { "data-custom-cutoff": "1", value: String(t.cutoffBytes), children: i(e, "cutoffCustomFmt", { size: j(t.cutoffBytes) }) })
                    ]
                  }
                )
              ] }),
              /* @__PURE__ */ a(
                "button",
                {
                  id: "reset-exempt-btn",
                  type: "button",
                  class: "btn btn-ghost btn-sm",
                  title: i(e, "resetDefaultsTip"),
                  onClick: () => void n.resetExemptions(),
                  children: i(e, "resetDefaultsBtn")
                }
              )
            ] })
          ] }),
          /* @__PURE__ */ a("div", { class: "rn-field-label", children: i(e, "fileCategoriesLabel") }),
          /* @__PURE__ */ a("div", { class: "footnote", children: i(e, "categoryProtectHint") }),
          /* @__PURE__ */ a("div", { id: "category-toggles", class: "chip-group", children: Jt.map((m) => {
            const b = t.activeCategories.includes(m.id), x = i(e, m.labelKey), c = m.extensions.slice(0, 6).join(", ") + (m.extensions.length > 6 ? ", ..." : ""), E = i(e, "catTip", {
              name: x,
              count: m.extensions.length,
              sample: c,
              action: i(e, b ? "actionDisable" : "actionEnable")
            });
            return /* @__PURE__ */ a(
              "button",
              {
                type: "button",
                "data-cat": m.id,
                class: `toggle-chip ${b ? "is-on" : ""}`,
                "aria-pressed": b,
                title: E,
                onClick: () => void n.toggleExemptCategory(m.id),
                children: [
                  /* @__PURE__ */ a("span", { class: "toggle-chip-dot", "aria-hidden": "true" }),
                  /* @__PURE__ */ a("span", { children: x })
                ]
              },
              m.id
            );
          }) }),
          /* @__PURE__ */ a("div", { class: "rn-field-block", children: [
            /* @__PURE__ */ a("div", { class: "rn-field-label", children: i(e, "customTypesLabel") }),
            /* @__PURE__ */ a("div", { id: "exempt-tags", class: "chip-group", children: t.customExtensions.length === 0 ? /* @__PURE__ */ a("span", { class: "muted-note", children: i(e, "noCustomExt") }) : t.customExtensions.map((m) => /* @__PURE__ */ a("span", { class: "ext-chip", children: [
              /* @__PURE__ */ a("span", { children: m }),
              /* @__PURE__ */ a(
                "button",
                {
                  type: "button",
                  "data-ext": m,
                  class: "ext-remove",
                  title: i(e, "removeCustomTip"),
                  onClick: () => void n.removeCustomExemption(m),
                  children: "×"
                }
              )
            ] }, m)) }),
            /* @__PURE__ */ a("div", { class: "input-row", children: [
              /* @__PURE__ */ a(
                "input",
                {
                  id: "new-exempt-input",
                  type: "text",
                  class: "text-input",
                  placeholder: i(e, "customExtPlaceholder"),
                  value: o,
                  onInput: (m) => s(m.target.value),
                  onKeyDown: (m) => {
                    m.key === "Enter" && !m.isComposing && d();
                  }
                }
              ),
              /* @__PURE__ */ a(
                "button",
                {
                  id: "add-exempt-btn",
                  type: "button",
                  class: "btn",
                  onClick: () => void d(),
                  children: i(e, "addBtn")
                }
              )
            ] }),
            t.exemptError && /* @__PURE__ */ a("div", { class: "muted-note val-danger", children: t.exemptError })
          ] }),
          /* @__PURE__ */ a("div", { id: "exempt-scope-explain", class: "footnote", children: [
            i(e, "exemptScopeExplainPrefix"),
            " ",
            /* @__PURE__ */ a("strong", { id: "exempt-scope-note", children: y }),
            " ",
            i(e, "exemptScopeExplainSuffix")
          ] })
        ] })
      ]
    }
  );
}
function _e(t) {
  if (t == null || typeof t == "boolean") return NaN;
  if (typeof t == "string" && t.trim() === "") return NaN;
  const n = Number(t);
  return Number.isFinite(n) ? n : NaN;
}
function ca(t, n, e) {
  const o = !!t?.hasUsage, l = _e(t?.contextPercent), f = Number.isFinite(l) ? l : _e(t?.contextPct), u = _e(t?.contextTokens), v = _e(t?.windowTokens), p = _e(n?.modelProfile?.windowTokens), y = Number.isFinite(v) && v > 0 ? v : Number.isFinite(p) && p > 0 ? p : 2e5, T = Number.isFinite(u) && u >= 0 && y > 0 ? u / y * 100 : NaN, d = Number.isFinite(f) ? f : T, m = !!(o && Number.isFinite(d)), b = m ? Math.max(0, Math.min(100, d)) : 0, x = Math.round(b), c = (t?.watermark ?? "ok").toLowerCase(), E = c === "critical" || b >= 85 ? "critical" : c === "warn" || c === "high" || b >= 65 ? "warn" : "ok", C = !!t?.isBusy, L = o && (!Number.isFinite(u) || u >= 4e3) ? _e(t?.ttlRemainingSec) : NaN, H = C ? i(e, "islandCapsuleBusy") : Number.isFinite(L) && L === 0 ? i(e, "islandCapsuleExpired") : Number.isFinite(L) && L > 0 ? X(L) : i(e, "islandCapsuleReady");
  return { hasPct: m, clampedPct: b, displayPct: x, level: E, busy: C, ttlLabel: H };
}
function da({ state: t, store: n }) {
  if (!t.isFramelessIsland)
    return null;
  const { locale: e } = t, o = t.island, { hasPct: s, clampedPct: l, displayPct: f, level: u, busy: v, ttlLabel: p } = ca(
    o,
    t.cacheDiag,
    e
  ), y = o?.activeConversationTitle?.trim() || "agy-dart";
  return /* @__PURE__ */ a(he, { children: [
    /* @__PURE__ */ a(
      "div",
      {
        id: "island-capsule-bar",
        class: "island-capsule-bar",
        role: "button",
        tabIndex: 0,
        title: i(e, "islandCapsuleTip"),
        "aria-label": "Dynamic Island capsule",
        onClick: () => n.handleFramelessCapsuleClick(),
        onMouseDown: (T) => {
          T.button === 0 && T.target?.id === "island-capsule-dot" && n.handleFramelessDragMouseDown(T.detail);
        },
        onKeyDown: (T) => {
          (T.key === "Enter" || T.key === " ") && (T.preventDefault(), n.expandFramelessIsland({ lock: !0 }));
        },
        children: [
          /* @__PURE__ */ a(
            "span",
            {
              id: "island-capsule-dot",
              class: `island-capsule-dot ${v ? "is-busy" : ""}`,
              "data-level": u,
              "aria-hidden": "true"
            }
          ),
          /* @__PURE__ */ a("span", { id: "island-capsule-pct", class: "island-capsule-pct mono", children: s ? `${f}%` : "--%" }),
          /* @__PURE__ */ a("span", { class: "island-capsule-track", "aria-hidden": "true", children: /* @__PURE__ */ a(
            "span",
            {
              id: "island-capsule-fill",
              class: "island-capsule-fill",
              "data-level": u,
              style: { width: `${l.toFixed(1)}%` }
            }
          ) }),
          /* @__PURE__ */ a("span", { id: "island-capsule-ttl", class: "island-capsule-ttl mono", children: p })
        ]
      }
    ),
    /* @__PURE__ */ a("div", { id: "island-frameless-strip", class: "island-frameless-strip", children: [
      /* @__PURE__ */ a(
        "div",
        {
          id: "island-frameless-drag",
          class: "island-frameless-drag",
          title: i(e, "islandDragTip"),
          onMouseDown: (T) => {
            T.button === 0 && n.handleFramelessDragMouseDown(T.detail);
          },
          onDblClick: () => n.toggleFramelessLock(),
          children: [
            /* @__PURE__ */ a(
              "span",
              {
                id: "island-strip-dot",
                class: `island-capsule-dot ${v ? "is-busy" : ""}`,
                "data-level": u,
                "aria-hidden": "true"
              }
            ),
            /* @__PURE__ */ a("span", { id: "island-frameless-title", class: "island-frameless-title", title: y, children: y })
          ]
        }
      ),
      /* @__PURE__ */ a("div", { class: "island-frameless-actions", children: [
        /* @__PURE__ */ a(
          "button",
          {
            id: "island-collapse-btn",
            type: "button",
            class: "island-micro-btn",
            title: i(e, "islandCollapseTip"),
            "aria-label": i(e, "islandCollapseTip"),
            onClick: () => n.collapseFramelessIsland({ force: !0, suppressHoverUntilExit: !0 }),
            children: /* @__PURE__ */ a("svg", { fill: "none", viewBox: "0 0 24 24", stroke: "currentColor", "stroke-width": "2.2", "aria-hidden": "true", children: /* @__PURE__ */ a("path", { "stroke-linecap": "round", "stroke-linejoin": "round", d: "M18 15l-6-6-6 6" }) })
          }
        ),
        /* @__PURE__ */ a(
          "button",
          {
            id: "island-lock-btn",
            type: "button",
            class: "island-micro-btn",
            "data-active": t.islandLocked ? "1" : "0",
            "aria-pressed": t.islandLocked,
            title: i(e, t.islandLocked ? "islandLockOnTip" : "islandLockOffTip"),
            "aria-label": i(e, t.islandLocked ? "islandLockOnTip" : "islandLockOffTip"),
            onClick: () => n.toggleFramelessLock(),
            children: /* @__PURE__ */ a("svg", { fill: "none", viewBox: "0 0 24 24", stroke: "currentColor", "stroke-width": "2", "aria-hidden": "true", children: [
              /* @__PURE__ */ a("rect", { x: "5", y: "11", width: "14", height: "9", rx: "2" }),
              /* @__PURE__ */ a("path", { "stroke-linecap": "round", d: "M8 11V7a4 4 0 118 0v4" })
            ] })
          }
        ),
        /* @__PURE__ */ a(
          "button",
          {
            id: "island-pin-btn",
            type: "button",
            class: "island-micro-btn",
            "data-active": t.popoutPinned ? "1" : "0",
            "aria-pressed": t.popoutPinned,
            title: i(e, t.popoutPinned ? "popoutPinOnTip" : "popoutPinOffTip"),
            "aria-label": i(e, t.popoutPinned ? "popoutPinOnTip" : "popoutPinOffTip"),
            onClick: () => void n.togglePopoutPin(),
            children: /* @__PURE__ */ a("svg", { fill: "none", viewBox: "0 0 24 24", stroke: "currentColor", "stroke-width": "2", "aria-hidden": "true", children: /* @__PURE__ */ a("path", { "stroke-linecap": "round", "stroke-linejoin": "round", d: "M12 17v5m-5-5h10l-1.5-4.5V6a1 1 0 00-1-1h-5a1 1 0 00-1 1v6.5L7 17z" }) })
          }
        ),
        /* @__PURE__ */ a(
          "button",
          {
            id: "island-hostonly-btn",
            type: "button",
            class: "island-micro-btn",
            "data-active": t.islandHostOnly ? "1" : "0",
            "aria-pressed": t.islandHostOnly,
            title: i(e, t.islandHostOnly ? "islandHostOnlyOnTip" : "islandHostOnlyOffTip"),
            "aria-label": i(e, t.islandHostOnly ? "islandHostOnlyOnTip" : "islandHostOnlyOffTip"),
            onClick: () => void n.toggleFramelessHostOnly(),
            children: /* @__PURE__ */ a("svg", { fill: "none", viewBox: "0 0 24 24", stroke: "currentColor", "stroke-width": "2", "aria-hidden": "true", children: [
              /* @__PURE__ */ a("rect", { x: "3", y: "4", width: "18", height: "14", rx: "2" }),
              /* @__PURE__ */ a("path", { "stroke-linecap": "round", d: "M8 20h8" })
            ] })
          }
        ),
        /* @__PURE__ */ a(
          "button",
          {
            id: "island-quota-btn",
            type: "button",
            class: "island-micro-btn",
            "data-active": t.popoutShowQuota ? "1" : "0",
            "aria-pressed": t.popoutShowQuota,
            title: i(e, t.popoutShowQuota ? "islandQuotaOnTip" : "islandQuotaOffTip"),
            "aria-label": i(e, t.popoutShowQuota ? "islandQuotaOnTip" : "islandQuotaOffTip"),
            onClick: () => void n.toggleFramelessShowQuota(),
            children: /* @__PURE__ */ a("svg", { fill: "none", viewBox: "0 0 24 24", stroke: "currentColor", "stroke-width": "2", "aria-hidden": "true", children: /* @__PURE__ */ a("path", { "stroke-linecap": "round", "stroke-linejoin": "round", d: "M4 18V10m6 8V6m6 12v-5m4 5v-8" }) })
          }
        ),
        /* @__PURE__ */ a(
          "button",
          {
            id: "island-autolaunch-btn",
            type: "button",
            class: "island-micro-btn",
            "data-active": t.islandAutoLaunch ? "1" : "0",
            "aria-pressed": t.islandAutoLaunch,
            title: i(e, t.islandAutoLaunch ? "islandAutoLaunchOnTip" : "islandAutoLaunchOffTip"),
            "aria-label": i(e, t.islandAutoLaunch ? "islandAutoLaunchOnTip" : "islandAutoLaunchOffTip"),
            onClick: () => void n.toggleFramelessAutoLaunch(),
            children: /* @__PURE__ */ a("svg", { fill: "none", viewBox: "0 0 24 24", stroke: "currentColor", "stroke-width": "2", "aria-hidden": "true", children: /* @__PURE__ */ a("path", { "stroke-linecap": "round", "stroke-linejoin": "round", d: "M13 3L4 14h7l-1 7 9-11h-7l1-7z" }) })
          }
        ),
        /* @__PURE__ */ a(
          "button",
          {
            id: "island-close-btn",
            type: "button",
            class: "island-micro-btn is-close",
            title: i(e, "islandCloseTip"),
            "aria-label": i(e, "islandCloseTip"),
            onClick: () => n.closeFramelessIsland(),
            children: /* @__PURE__ */ a("svg", { fill: "none", viewBox: "0 0 24 24", stroke: "currentColor", "stroke-width": "2.2", "aria-hidden": "true", children: /* @__PURE__ */ a("path", { "stroke-linecap": "round", d: "M6 6l12 12M18 6L6 18" }) })
          }
        )
      ] })
    ] })
  ] });
}
function ua(t) {
  return t <= 0 ? 0 : Math.min(800, Math.max(50, Math.round(t / 40)));
}
function pa({ state: t, store: n }) {
  const { locale: e } = t, o = !!t.doctor?.ok && t.doctor?.doctor?.integrity === "ok", s = e === "zh" ? "：" : ": ", l = t.doctor?.doctor?.health, f = (l?.dbSizeBytes ?? 0) + (l?.walSizeBytes ?? 0), u = Number(l?.reclaimableBytes ?? 0), v = Number(l?.reclaimablePct ?? 0), p = u > 0 && (u >= 65536 || v >= 10), y = t.stats?.stats?.breakdown, T = y?.cliFilters ?? 0, d = y?.dedups ?? 0, m = t.cutoffBytes === 0 ? i(e, "gateReadDisabled") : i(e, "gateReadEnabled", {
    size: j(t.cutoffBytes),
    lines: ua(t.cutoffBytes),
    noise: "16 KB",
    review: "128 KB"
  }), b = t.maintenanceStatus === "running" ? i(e, "vacuumingBtn") : t.maintenanceStatus === "deferred" ? i(e, "vacuumDeferredBtn") : t.maintenanceStatus === "ok" ? t.maintenanceReclaimedBytes > 0 ? i(e, "vacuumFreedBtn", { size: j(t.maintenanceReclaimedBytes) }) : i(e, "vacuumOkBtn") : i(e, "vacuumBtn");
  return /* @__PURE__ */ a(
    "details",
    {
      id: "gates-health-accordion",
      "data-band": "health",
      class: "card accordion-band",
      open: !0,
      "data-popout-hide": "true",
      children: [
        /* @__PURE__ */ a("summary", { class: "accordion-summary", children: [
          /* @__PURE__ */ a("span", { class: "accordion-left", children: [
            /* @__PURE__ */ a("svg", { class: "accordion-chevron", fill: "none", viewBox: "0 0 24 24", stroke: "currentColor", "stroke-width": "2", "aria-hidden": "true", children: /* @__PURE__ */ a("path", { "stroke-linecap": "round", "stroke-linejoin": "round", d: "M9 5l7 7-7 7" }) }),
            /* @__PURE__ */ a("h2", { class: "card-title", children: i(e, "gatesHealthTitle") })
          ] }),
          /* @__PURE__ */ a("span", { class: "accordion-right", children: /* @__PURE__ */ a(
            "span",
            {
              id: "doctor-status",
              class: `badge ${o ? "is-ok" : t.doctor ? "is-danger" : ""}`,
              children: t.doctor ? i(e, o ? "statusHealthy" : "diagCheckFailed") : "--"
            }
          ) })
        ] }),
        /* @__PURE__ */ a("div", { class: "accordion-body", children: [
          /* @__PURE__ */ a("div", { class: "card-head", children: [
            /* @__PURE__ */ a("span", { class: "card-title", children: i(e, "gatesTitle") }),
            /* @__PURE__ */ a("div", { class: "card-actions", children: [
              /* @__PURE__ */ a(
                "button",
                {
                  id: "toggle-cli-filter-btn",
                  type: "button",
                  class: `toggle-chip ${t.cliFilterEnabled ? "is-on" : ""}`,
                  "data-enabled": t.cliFilterEnabled ? "1" : "0",
                  "aria-pressed": t.cliFilterEnabled,
                  title: i(e, "cliFilterTip"),
                  onClick: () => void n.toggleCliFilter(),
                  children: [
                    i(e, "cliFilterLabel"),
                    s,
                    i(e, t.cliFilterEnabled ? "stateOn" : "stateOff")
                  ]
                }
              ),
              /* @__PURE__ */ a(
                "button",
                {
                  id: "toggle-read-dedup-btn",
                  type: "button",
                  class: `toggle-chip ${t.readDedupEnabled ? "is-on" : ""}`,
                  "data-enabled": t.readDedupEnabled ? "1" : "0",
                  "aria-pressed": t.readDedupEnabled,
                  title: i(e, "readDedupTip"),
                  onClick: () => void n.toggleReadDedup(),
                  children: [
                    i(e, "readDedupLabel"),
                    s,
                    i(e, t.readDedupEnabled ? "stateOn" : "stateOff")
                  ]
                }
              )
            ] })
          ] }),
          /* @__PURE__ */ a("div", { class: "gate-list", children: [
            /* @__PURE__ */ a("div", { class: "gate-item", title: i(e, "gateReadTip"), children: [
              /* @__PURE__ */ a("span", { class: "gate-bullet", "aria-hidden": "true" }),
              /* @__PURE__ */ a("div", { children: [
                /* @__PURE__ */ a("span", { class: "gate-name", children: "PreToolUse (read_file):" }),
                /* @__PURE__ */ a("span", { id: "gate-read-cutoff", children: m })
              ] })
            ] }),
            /* @__PURE__ */ a("div", { class: "gate-item", title: i(e, "gateCmdTip"), children: [
              /* @__PURE__ */ a("span", { class: "gate-bullet", "aria-hidden": "true" }),
              /* @__PURE__ */ a("div", { children: [
                /* @__PURE__ */ a("span", { class: "gate-name", children: "PreToolUse (run_command):" }),
                /* @__PURE__ */ a("span", { children: [
                  i(e, "gateCmdLead"),
                  /* @__PURE__ */ a("code", { children: "git" }),
                  i(e, "gateCmdMid"),
                  /* @__PURE__ */ a("code", { children: "cat" }),
                  i(e, "gateCmdOr"),
                  /* @__PURE__ */ a("code", { children: "Get-Content" })
                ] })
              ] })
            ] }),
            /* @__PURE__ */ a("div", { class: "gate-item", title: i(e, "gateLifecycleTip"), children: [
              /* @__PURE__ */ a("span", { class: "gate-bullet", "aria-hidden": "true" }),
              /* @__PURE__ */ a("div", { children: [
                /* @__PURE__ */ a("span", { class: "gate-name", children: "SessionStart / PostToolUse / PreInvocation:" }),
                /* @__PURE__ */ a("span", { children: i(e, "gateLifecycleDesc") })
              ] })
            ] })
          ] }),
          /* @__PURE__ */ a("div", { class: "health-divider", children: [
            /* @__PURE__ */ a("div", { class: "card-head", children: [
              /* @__PURE__ */ a("span", { class: "card-title", children: i(e, "healthTitle") }),
              /* @__PURE__ */ a("div", { class: "card-actions", children: [
                /* @__PURE__ */ a(
                  "button",
                  {
                    id: "vacuum-only-btn",
                    type: "button",
                    class: `btn btn-ghost btn-sm ${p ? "" : "hidden"}`,
                    title: i(e, "vacuumOnlyTip"),
                    disabled: t.maintenanceStatus === "running",
                    onClick: () => void n.runMaintenance("optimize"),
                    children: i(e, "vacuumOnlyBtn")
                  }
                ),
                /* @__PURE__ */ a(
                  "button",
                  {
                    id: "vacuum-btn",
                    type: "button",
                    class: "btn btn-ghost btn-sm",
                    title: i(e, "vacuumTip"),
                    disabled: t.maintenanceStatus === "running",
                    onClick: () => void n.runMaintenance("vacuum"),
                    children: b
                  }
                )
              ] })
            ] }),
            /* @__PURE__ */ a("div", { class: "metrics-grid", children: [
              /* @__PURE__ */ a("div", { class: "metric-tile", title: i(e, "healthStorageTip"), children: [
                /* @__PURE__ */ a("span", { class: "metric-tile-title", children: i(e, "healthStorage") }),
                /* @__PURE__ */ a("span", { id: "db-size-label", class: "metric-tile-val tabular", children: f > 0 ? j(f) : "SQLite (WAL)" }),
                p && /* @__PURE__ */ a("span", { id: "db-reclaimable-sub", class: "metric-tile-desc tabular", children: i(e, "storageReclaimableFmt", {
                  size: j(u),
                  pct: Math.round(v)
                }) })
              ] }),
              /* @__PURE__ */ a("div", { class: "metric-tile", title: i(e, "healthSearchTip"), children: [
                /* @__PURE__ */ a("span", { class: "metric-tile-title", children: i(e, "healthSearch") }),
                /* @__PURE__ */ a("span", { class: "metric-tile-val", children: i(e, "healthSearchValue") })
              ] }),
              /* @__PURE__ */ a("div", { class: "metric-tile", title: i(e, "healthCapTip"), children: [
                /* @__PURE__ */ a("span", { class: "metric-tile-title", children: i(e, "healthCap") }),
                /* @__PURE__ */ a("span", { id: "sandbox-cap", class: "metric-tile-val tabular", children: i(e, "capFormat", { size: "7.9 KB" }) })
              ] }),
              /* @__PURE__ */ a("div", { class: "metric-tile", title: i(e, "healthCliDedupTip"), children: [
                /* @__PURE__ */ a("span", { class: "metric-tile-title", children: i(e, "healthCliDedup") }),
                /* @__PURE__ */ a("span", { id: "cli-dedup-counts", class: "metric-tile-val tabular", children: [
                  T,
                  " / ",
                  d
                ] })
              ] })
            ] })
          ] })
        ] })
      ]
    }
  );
}
function ha() {
  return /* @__PURE__ */ a("svg", { width: "13", height: "13", viewBox: "0 0 16 16", fill: "none", "aria-hidden": "true", children: /* @__PURE__ */ a(
    "path",
    {
      d: "M8 1.5l1.6 4.4L14 7.5l-4.4 1.6L8 13.5l-1.6-4.4L2 7.5l4.4-1.6L8 1.5z",
      stroke: "currentColor",
      "stroke-width": "1.35",
      "stroke-linejoin": "round"
    }
  ) });
}
function Et() {
  return /* @__PURE__ */ a("svg", { width: "13", height: "13", viewBox: "0 0 16 16", fill: "none", "aria-hidden": "true", children: /* @__PURE__ */ a(
    "path",
    {
      d: "M13.2 8a5.2 5.2 0 1 1-1.4-3.55M13.5 2.5v2.6h-2.6",
      stroke: "currentColor",
      "stroke-width": "1.4",
      "stroke-linecap": "round",
      "stroke-linejoin": "round"
    }
  ) });
}
function fa() {
  return /* @__PURE__ */ a("svg", { width: "12", height: "12", viewBox: "0 0 16 16", fill: "none", "aria-hidden": "true", children: /* @__PURE__ */ a(
    "path",
    {
      d: "M8 1.7l1.95 3.95 4.35.63-3.15 3.07.74 4.34L8 11.64l-3.89 2.05.74-4.34L1.7 6.28l4.35-.63L8 1.7z",
      stroke: "currentColor",
      "stroke-width": "1.3",
      "stroke-linejoin": "round"
    }
  ) });
}
function ma() {
  return /* @__PURE__ */ a("svg", { width: "12", height: "12", viewBox: "0 0 16 16", fill: "none", "aria-hidden": "true", children: [
    /* @__PURE__ */ a("rect", { x: "2", y: "3", width: "12", height: "10", rx: "2", stroke: "currentColor", "stroke-width": "1.3" }),
    /* @__PURE__ */ a("path", { d: "M2 6h12", stroke: "currentColor", "stroke-width": "1.3" })
  ] });
}
function Zt() {
  return /* @__PURE__ */ a("svg", { width: "12", height: "12", viewBox: "0 0 16 16", fill: "none", "aria-hidden": "true", children: /* @__PURE__ */ a(
    "path",
    {
      d: "M4 4l8 8M12 4l-8 8",
      stroke: "currentColor",
      "stroke-width": "1.5",
      "stroke-linecap": "round"
    }
  ) });
}
function Xt({ palette: t, className: n = "appearance-palette-icon" }) {
  switch (t) {
    case "macaron":
      return /* @__PURE__ */ a("svg", { class: n, width: "14", height: "14", viewBox: "0 0 24 24", fill: "none", "aria-hidden": "true", children: [
        /* @__PURE__ */ a("rect", { x: "3", y: "3", width: "8", height: "8", rx: "2", fill: "#FFC900", stroke: "#141414", "stroke-width": "1.8" }),
        /* @__PURE__ */ a("rect", { x: "13", y: "3", width: "8", height: "8", rx: "2", fill: "#FF90E8", stroke: "#141414", "stroke-width": "1.8" }),
        /* @__PURE__ */ a("rect", { x: "3", y: "13", width: "8", height: "8", rx: "2", fill: "#98F5FF", stroke: "#141414", "stroke-width": "1.8" }),
        /* @__PURE__ */ a("rect", { x: "13", y: "13", width: "8", height: "8", rx: "2", fill: "#B1FF6B", stroke: "#141414", "stroke-width": "1.8" })
      ] });
    case "sakura":
      return /* @__PURE__ */ a("svg", { class: n, width: "14", height: "14", viewBox: "0 0 24 24", fill: "none", "aria-hidden": "true", children: [
        /* @__PURE__ */ a("circle", { cx: "12", cy: "12", r: "9", fill: "#FFE5EC", stroke: "#FF8FAB", "stroke-width": "1.8" }),
        /* @__PURE__ */ a("circle", { cx: "9.2", cy: "9.6", r: "2.2", fill: "#FF8FAB" }),
        /* @__PURE__ */ a("circle", { cx: "14.9", cy: "9.9", r: "1.9", fill: "#FFC2D1" }),
        /* @__PURE__ */ a("circle", { cx: "12.2", cy: "15.0", r: "2.0", fill: "#733146" })
      ] });
    case "unit00":
      return /* @__PURE__ */ a("svg", { class: n, width: "14", height: "14", viewBox: "0 0 24 24", fill: "none", "aria-hidden": "true", children: [
        /* @__PURE__ */ a("rect", { x: "3", y: "3", width: "18", height: "18", rx: "3", fill: "#E9F5FD", stroke: "#246EA8", "stroke-width": "1.8" }),
        /* @__PURE__ */ a("path", { d: "M3 7.5h18", stroke: "#68A5D4", "stroke-width": "1.2" }),
        /* @__PURE__ */ a("rect", { x: "6.5", y: "10.2", width: "4.4", height: "7.2", rx: "1.6", stroke: "#173A54", "stroke-width": "1.7" }),
        /* @__PURE__ */ a("rect", { x: "13.1", y: "10.2", width: "4.4", height: "7.2", rx: "1.6", stroke: "#246EA8", "stroke-width": "1.7" }),
        /* @__PURE__ */ a("circle", { cx: "17.5", cy: "5.3", r: "1.1", fill: "#C43B59" })
      ] });
    case "kairos":
      return /* @__PURE__ */ a("svg", { class: n, width: "14", height: "14", viewBox: "0 0 24 24", fill: "none", "aria-hidden": "true", children: [
        /* @__PURE__ */ a("circle", { cx: "12", cy: "12", r: "9", fill: "#191F2B", stroke: "#07090D", "stroke-width": "2" }),
        /* @__PURE__ */ a("path", { d: "M7.6 16.8L12 6.4L16.4 16.8", stroke: "#FFB900", "stroke-width": "2.2", "stroke-linecap": "round", "stroke-linejoin": "round" }),
        /* @__PURE__ */ a("circle", { cx: "12", cy: "14.2", r: "1.6", fill: "#00D2FF" })
      ] });
    case "pandora":
      return /* @__PURE__ */ a("svg", { class: n, width: "14", height: "14", viewBox: "0 0 24 24", fill: "none", "aria-hidden": "true", children: [
        /* @__PURE__ */ a("circle", { cx: "12", cy: "12", r: "9", fill: "#FFCC00", stroke: "#141414", "stroke-width": "2" }),
        /* @__PURE__ */ a("path", { d: "M7.6 16.8L12 6.4L16.4 16.8", stroke: "#141414", "stroke-width": "2.2", "stroke-linecap": "round", "stroke-linejoin": "round" }),
        /* @__PURE__ */ a("circle", { cx: "12", cy: "14.2", r: "1.6", fill: "#11CCCF", stroke: "#141414", "stroke-width": "1" })
      ] });
    case "echo3":
      return /* @__PURE__ */ a("svg", { class: n, width: "14", height: "14", viewBox: "0 0 24 24", fill: "none", "aria-hidden": "true", children: [
        /* @__PURE__ */ a("circle", { cx: "12", cy: "12", r: "9", fill: "#0E0B26", stroke: "#11CCCF", "stroke-width": "2" }),
        /* @__PURE__ */ a("path", { d: "M7.6 16.8L12 6.4L16.4 16.8", stroke: "#11CCCF", "stroke-width": "2.2", "stroke-linecap": "round", "stroke-linejoin": "round" }),
        /* @__PURE__ */ a("circle", { cx: "12", cy: "14.2", r: "1.6", fill: "#FCB100" })
      ] });
    case "candy":
      return /* @__PURE__ */ a("svg", { class: n, width: "14", height: "14", viewBox: "0 0 24 24", fill: "none", "aria-hidden": "true", children: [
        /* @__PURE__ */ a("rect", { x: "3", y: "3", width: "18", height: "18", rx: "3.5", fill: "#F4F4F0", stroke: "#141414", "stroke-width": "1.8" }),
        /* @__PURE__ */ a("path", { d: "M3 6.5A3.5 3.5 0 0 1 6.5 3h11A3.5 3.5 0 0 1 21 6.5V9H3V6.5z", fill: "#98F5FF", stroke: "#141414", "stroke-width": "1.8" }),
        /* @__PURE__ */ a("circle", { cx: "7.2", cy: "6.2", r: "1.3", fill: "#FF90E8", stroke: "#141414", "stroke-width": "0.9" }),
        /* @__PURE__ */ a("rect", { x: "6", y: "11.6", width: "5.4", height: "6.2", rx: "1.3", fill: "#B1FF6B", stroke: "#141414", "stroke-width": "1.4" }),
        /* @__PURE__ */ a("rect", { x: "13", y: "11.6", width: "5", height: "6.2", rx: "1.3", fill: "#FFC900", stroke: "#141414", "stroke-width": "1.4" })
      ] });
    case "classic":
    default:
      return /* @__PURE__ */ a("svg", { class: n, width: "14", height: "14", viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", "stroke-width": "2", "aria-hidden": "true", children: [
        /* @__PURE__ */ a("rect", { x: "3.5", y: "3.5", width: "7", height: "7", rx: "1.8" }),
        /* @__PURE__ */ a("rect", { x: "13.5", y: "3.5", width: "7", height: "7", rx: "1.8" }),
        /* @__PURE__ */ a("rect", { x: "3.5", y: "13.5", width: "7", height: "7", rx: "1.8" }),
        /* @__PURE__ */ a("rect", { x: "13.5", y: "13.5", width: "7", height: "7", rx: "1.8" })
      ] });
  }
}
const en = [
  { key: "thinking", label: "Thinking" },
  { key: "file_reads", label: "Files" },
  { key: "tool_results", label: "Tools" },
  { key: "assistant", label: "Assistant" },
  { key: "user", label: "User" },
  { key: "tool_calls", label: "Calls" },
  { key: "media", label: "Media" }
];
function ga({ state: t, store: n }) {
  const { locale: e } = t, o = t.cacheDiag, s = o, l = t.island, f = t.stats?.stats, u = l?.contextTokens ?? 0, v = l?.windowTokens ?? o?.modelProfile?.windowTokens ?? 2e5, p = typeof l?.contextPct == "number" ? l.contextPct : v > 0 ? u / v * 100 : 0, y = Math.max(0, Math.min(100, Math.round(p))), T = Math.max(y, Math.min(100, Math.round(s?.estimatedGhostPct ?? y))), d = l?.watermark ?? o?.watermark ?? "ok", m = d === "critical", b = d === "high", x = m ? "is-critical" : b ? "is-warn" : "", c = Math.round(v * 0.7 / 1e3), E = Math.round(v * 0.9 / 1e3), C = m ? i(e, "wmCritical", { k: E }) : b ? i(e, "wmHigh", { k: c }) : i(e, "wmOk"), I = l?.ttlMaxSec ?? o?.cacheTtlSec ?? 300, L = l?.ttlRemainingSec ?? o?.estimatedTtlSec ?? 0, H = !!l?.isBusy, P = L > I * 0.4 ? "hot" : L > 0 ? "warm" : "cold", U = I > 0 ? Math.max(0, Math.min(100, Math.round(L / I * 100))) : 0, R = s?.idleSec ?? 0, $ = H ? i(e, "ttlActiveBadge") : L > 0 ? i(e, "ttlLeftBadge", { rem: X(L) }) : R > 0 ? i(e, "ttlExpiredBadge", { idle: X(R) }) : i(e, "ttlColdBadge"), S = H ? i(e, "ttlActiveBar") : L > 0 ? L < 60 ? i(e, "ttlExpiringBar", { rem: X(L), total: X(I) }) : i(e, "ttlWarmBar", { rem: X(L), total: X(I) }) : R > 0 ? i(e, "ttlExpiredBar", { total: X(I), idle: X(R) }) : `0s / ${X(I)}`, w = f?.tokensKeptOut ?? 0, F = Math.round(f?.savingsPercent ?? 0), te = f?.keptOutBytes ?? 0, V = typeof s?.cacheHitRatePct == "number" ? `${Math.round(s.cacheHitRatePct)}%` : "--", we = s?.bustCount ?? 0, fe = s?.rePrefillWasteTokens ? le(s.rePrefillWasteTokens) : "0", B = t.quota && "quota" in t.quota ? t.quota.quota : t.island?.quota, O = B?.gemini ?? B?.thirdParty ?? null, ne = typeof O?.fiveHour?.remainingPct == "number" ? Math.max(0, Math.min(100, Math.round(O.fiveHour.remainingPct))) : null, g = typeof O?.weekly?.remainingPct == "number" ? Math.max(0, Math.min(100, Math.round(O.weekly.remainingPct))) : null, de = O?.fiveHour?.resetAtMs ?? 0, ee = O?.weekly?.resetAtMs ?? 0, at = ne !== null || g !== null, ie = (M) => M === null ? "ok" : M <= 15 ? "critical" : M <= 35 ? "warn" : "ok", Te = t.popoutQuickBusyKind ? i(e, "popoutHandoffBusy") : t.popoutQuickCopyStatus === "error" ? i(e, "copyFailedBtn") : t.popoutQuickCopyStatus === "prompt" ? i(e, "handoffPromptCopiedBtn") : t.popoutQuickCopyStatus === "compact" ? i(e, "handoffCompactCopiedBtn") : t.popoutQuickCopyStatus === "brief" ? i(e, "copiedBtn") : !t.island?.activeConversationId && !t.lockedConversationId ? i(e, "popoutHandoffNoTarget") : "", me = y > 0 ? i(e, "ctxSynthActive", {
    pct: y,
    tok: le(w),
    rate: `${F}%`
  }) : i(e, "ctxSynthIdle", {
    tok: le(w),
    rate: `${F}%`
  }), G = t.resume?.sessionCheckpoint?.lastTest ?? t.resume?.sessionCheckpoint?.lastBuild ?? null, Y = G && (!G.ok || G.outcome === "fail" || G.outcome === "timeout") ? G : null;
  let oe = "", ge = i(e, "guidanceNoCheck");
  if (m)
    oe = "is-danger", ge = i(e, "guidanceCritical");
  else if (G) {
    const M = G.checkKey || G.ruleId || G.command || "check";
    G.outcome === "pass" || G.ok ? (oe = "is-ok", ge = i(e, "guidancePassNamed", { name: M })) : G.outcome === "timeout" ? (oe = "is-warn", ge = i(e, "guidanceTimeout")) : (oe = "is-danger", ge = i(e, "guidanceFailSingleCheck", {
      name: M
    }));
  }
  const Ce = s?.recentTurns ?? [], Be = s?.compositionBreakdown ?? {}, xe = Object.values(Be).reduce(
    (M, Q) => M + Number(Q || 0),
    0
  ), He = P === "cold" ? i(e, "handoffWarmthCold") : P === "hot" || P === "warm" ? i(e, "handoffWarmthWarm") : i(e, "handoffWarmthDefault"), Ee = t.handoffCopyStatus === "brief" ? i(e, "copiedBtn") : t.handoffCopyStatus === "error" ? i(e, "copyFailedBtn") : i(e, "copyBriefBtn"), it = t.handoffCopyStatus === "prompt" ? i(e, "handoffPromptCopiedBtn") : i(e, "copyPromptBtn"), J = t.handoffCopyStatus === "compact" ? i(e, "handoffCompactCopiedBtn") : i(e, "copyCompactBtn");
  return /* @__PURE__ */ a(
    "section",
    {
      id: "kv-cache-card",
      "data-band": "ctx",
      class: `card ${x}`,
      "aria-labelledby": "kv-card-heading",
      children: [
        /* @__PURE__ */ a("div", { class: "card-head", children: [
          /* @__PURE__ */ a("div", { class: "card-title-group", children: /* @__PURE__ */ a("h2", { id: "kv-card-heading", class: "card-title", children: i(e, "kvCardTitle") }) }),
          /* @__PURE__ */ a("div", { class: "card-actions", children: [
            /* @__PURE__ */ a("label", { class: "badge", title: i(e, "kvGlobalKeepaliveTip"), "data-popout-hide": "true", children: [
              /* @__PURE__ */ a("span", { children: i(e, "kvGlobalKeepaliveLabel") }),
              /* @__PURE__ */ a(
                "select",
                {
                  id: "kv-global-keepalive-select",
                  class: "kv-handoff-select",
                  disabled: !t.globalKeepaliveHydrated,
                  value: t.globalKeepaliveHydrated ? String(t.globalKeepaliveMax) : "",
                  title: i(e, "kvGlobalKeepaliveMaxTip"),
                  onChange: (M) => void n.setGlobalKeepalive(Number(M.target.value || 0)),
                  children: [
                    !t.globalKeepaliveHydrated && /* @__PURE__ */ a("option", { value: "", children: "--" }),
                    (t.globalKeepaliveHydrated && ![0, 1, 3, 5, 10, 20].includes(t.globalKeepaliveMax) ? [0, 1, 3, 5, 10, 20, t.globalKeepaliveMax].sort((M, Q) => M - Q) : [0, 1, 3, 5, 10, 20]).map((M) => /* @__PURE__ */ a("option", { value: String(M), children: M === 0 ? i(e, "stateOff") : `${M}×` }, M))
                  ]
                }
              )
            ] }),
            /* @__PURE__ */ a(
              "button",
              {
                id: "kv-ttl-notify-btn",
                type: "button",
                class: `toggle-chip ${t.ttlNotifyEnabled ? "is-on" : ""}`,
                "aria-pressed": t.ttlNotifyEnabled,
                title: i(e, "kvTtlNotifyTip"),
                onClick: () => void n.toggleTtlNotify(),
                "data-popout-hide": "true",
                children: [
                  i(e, "kvTtlNotifyLabel"),
                  ":",
                  " ",
                  i(e, t.ttlNotifyEnabled ? "stateOn" : "stateOff")
                ]
              }
            ),
            /* @__PURE__ */ a(
              "button",
              {
                id: "kv-handoff-btn",
                type: "button",
                class: "btn btn-sm",
                "aria-expanded": t.handoffOpen,
                title: i(e, "handoffTipDefault"),
                onClick: () => void n.toggleHandoffDrawer(),
                children: [
                  /* @__PURE__ */ a(ha, {}),
                  /* @__PURE__ */ a("span", { children: i(e, "handoffBrief") })
                ]
              }
            )
          ] })
        ] }),
        /* @__PURE__ */ a("div", { class: `kv-spotlight ${x}`, children: [
          /* @__PURE__ */ a("div", { class: "kv-spotlight-top", children: [
            /* @__PURE__ */ a("div", { class: "kv-spotlight-metric", children: [
              /* @__PURE__ */ a("span", { class: "kv-spotlight-label", children: i(e, "kpiContext") }),
              /* @__PURE__ */ a("span", { id: "kv-ctx-tokens", class: "kv-hero-tokens tabular", children: [
                le(u),
                " / ",
                le(v)
              ] }),
              /* @__PURE__ */ a("span", { id: "kv-ctx-pct", class: "kv-ctx-pct tabular", children: [
                y,
                "%"
              ] })
            ] }),
            /* @__PURE__ */ a("div", { class: "kv-badges-row", children: [
              /* @__PURE__ */ a(
                "span",
                {
                  id: "kv-watermark-badge",
                  class: `badge ${m ? "is-danger" : b ? "is-warn" : "is-ok"}`,
                  children: C
                }
              ),
              s?.model && /* @__PURE__ */ a("span", { id: "kv-model-badge", class: "badge", children: s.model }),
              /* @__PURE__ */ a(
                "span",
                {
                  id: "kv-temp-badge",
                  class: `badge ${P === "hot" ? "is-ok" : P === "warm" ? "is-warn" : ""}`,
                  children: i(
                    e,
                    P === "hot" ? "tempHot" : P === "warm" ? "tempWarm" : "tempCold"
                  )
                }
              ),
              /* @__PURE__ */ a("span", { id: "kv-ttl-badge", class: "badge tabular", children: $ })
            ] })
          ] }),
          /* @__PURE__ */ a("div", { class: "kv-dual-track", role: "progressbar", "aria-valuenow": y, "aria-valuemin": 0, "aria-valuemax": 100, children: [
            /* @__PURE__ */ a("div", { class: "kv-track-ghost", style: { width: `${T}%` } }),
            /* @__PURE__ */ a(
              "div",
              {
                class: `kv-track-fill ${x}`,
                style: { width: `${y}%` }
              }
            )
          ] }),
          /* @__PURE__ */ a("div", { class: "kv-synth-note", children: me })
        ] }),
        /* @__PURE__ */ a("div", { id: "kv-guidance-bar", class: `kv-guidance-bar ${oe}`, "data-popout-hide": "true", children: [
          /* @__PURE__ */ a("span", { children: ge }),
          /* @__PURE__ */ a("div", { class: "card-actions", children: [
            Y && /* @__PURE__ */ a(
              "button",
              {
                id: "kv-guidance-error-btn",
                type: "button",
                class: "btn btn-sm",
                onClick: () => n.setErrorViewerOpen(!t.errorViewerOpen),
                children: i(e, t.errorViewerOpen ? "guidanceHideErrorBtn" : "guidanceViewErrorBtn")
              }
            ),
            m && /* @__PURE__ */ a(
              "button",
              {
                type: "button",
                class: "btn btn-sm btn-warn",
                onClick: () => void n.toggleHandoffDrawer(),
                children: i(e, "guidanceCopyHandoffBtn")
              }
            )
          ] })
        ] }),
        t.errorViewerOpen && Y && /* @__PURE__ */ a("div", { id: "kv-error-viewer", class: "kv-error-viewer", children: [
          /* @__PURE__ */ a("div", { class: "kv-handoff-header", children: [
            /* @__PURE__ */ a("div", { class: "kv-badges-row", children: [
              /* @__PURE__ */ a("span", { class: "badge is-danger", children: i(e, "errorBadgeLatest") }),
              (Y.checkKey || Y.command) && /* @__PURE__ */ a("span", { class: "badge", children: Y.checkKey || Y.command }),
              typeof Y.exitCode == "number" && /* @__PURE__ */ a("span", { class: "badge tabular", children: i(e, "errorMetaExit", { code: Y.exitCode }) })
            ] }),
            /* @__PURE__ */ a(
              "button",
              {
                id: "kv-error-close-btn",
                type: "button",
                class: "btn btn-sm btn-ghost",
                title: i(e, "errorViewerCloseTip"),
                onClick: () => n.setErrorViewerOpen(!1),
                children: /* @__PURE__ */ a(Zt, {})
              }
            )
          ] }),
          /* @__PURE__ */ a("pre", { class: "kv-error-excerpt", children: Y.failureExcerpt?.trim() || Y.summary?.trim() || (typeof Y.exitCode == "number" ? i(e, "errorViewerNoExcerpt", { code: Y.exitCode }) : i(e, "errorViewerNoExcerptNoCode")) })
        ] }),
        /* @__PURE__ */ a(
          "div",
          {
            id: "kv-handoff-drawer",
            class: `kv-handoff-drawer ${t.handoffOpen ? "" : "hidden"}`,
            children: [
              /* @__PURE__ */ a("div", { class: "kv-handoff-header", children: [
                /* @__PURE__ */ a("div", { class: "kv-badges-row", children: [
                  /* @__PURE__ */ a("strong", { children: i(e, "handoffBrief") }),
                  t.handoffBrief?.truncated && /* @__PURE__ */ a("span", { class: "badge is-warn", children: i(e, "handoffTruncated") })
                ] }),
                /* @__PURE__ */ a("div", { class: "card-actions", children: [
                  /* @__PURE__ */ a(
                    "button",
                    {
                      id: "kv-handoff-refresh-btn",
                      type: "button",
                      class: "btn btn-sm",
                      disabled: t.handoffLoading,
                      title: i(e, "handoffRefreshTip"),
                      onClick: () => void n.loadHandoffBrief(),
                      children: [
                        /* @__PURE__ */ a(Et, {}),
                        /* @__PURE__ */ a("span", { children: i(e, "refreshBtn") })
                      ]
                    }
                  ),
                  /* @__PURE__ */ a(
                    "button",
                    {
                      id: "kv-handoff-close-btn",
                      type: "button",
                      class: "btn btn-sm btn-ghost",
                      title: i(e, "handoffCloseTip"),
                      onClick: () => n.closeHandoffDrawer(),
                      children: /* @__PURE__ */ a(Zt, {})
                    }
                  )
                ] })
              ] }),
              /* @__PURE__ */ a("div", { class: "kv-handoff-warmth", children: He }),
              /* @__PURE__ */ a("div", { class: "kv-handoff-controls", children: [
                /* @__PURE__ */ a("label", { for: "kv-handoff-greeting", children: i(e, "handoffGreetingLabel") }),
                /* @__PURE__ */ a(
                  "select",
                  {
                    id: "kv-handoff-greeting",
                    class: "kv-handoff-select",
                    value: t.handoffGreeting.mode,
                    title: i(e, "handoffGreetingTip"),
                    onChange: (M) => n.setHandoffGreetingMode(
                      M.target.value
                    ),
                    children: [
                      /* @__PURE__ */ a("option", { value: "baby", children: i(e, "handoffGreetingBaby") }),
                      /* @__PURE__ */ a("option", { value: "partner", children: i(e, "handoffGreetingPartner") }),
                      /* @__PURE__ */ a("option", { value: "wingman", children: i(e, "handoffGreetingWingman") }),
                      /* @__PURE__ */ a("option", { value: "none", children: i(e, "handoffGreetingNone") }),
                      /* @__PURE__ */ a("option", { value: "custom", children: i(e, "handoffGreetingCustom") })
                    ]
                  }
                ),
                t.handoffGreeting.mode === "custom" && /* @__PURE__ */ a(
                  "input",
                  {
                    id: "kv-handoff-greeting-custom",
                    type: "text",
                    class: "kv-handoff-input",
                    maxLength: 24,
                    placeholder: i(e, "handoffGreetingCustomPlaceholder"),
                    title: i(e, "handoffGreetingCustomTip"),
                    value: t.handoffGreeting.custom,
                    onInput: (M) => n.setHandoffGreetingCustom(M.target.value)
                  }
                ),
                /* @__PURE__ */ a(
                  "button",
                  {
                    id: "kv-handoff-copy-btn",
                    type: "button",
                    class: "btn btn-sm btn-primary",
                    disabled: !t.handoffBrief?.markdown,
                    title: i(e, "handoffCopyTip"),
                    onClick: () => void n.copyHandoffBrief(),
                    children: Ee
                  }
                ),
                /* @__PURE__ */ a(
                  "button",
                  {
                    id: "kv-handoff-copy-prompt-btn",
                    type: "button",
                    class: "btn btn-sm",
                    disabled: !t.handoffBrief,
                    title: i(e, "handoffPromptTip"),
                    onClick: () => void n.copyHandoffPrompt(),
                    children: it
                  }
                ),
                /* @__PURE__ */ a(
                  "button",
                  {
                    id: "kv-handoff-copy-compact-btn",
                    type: "button",
                    class: "btn btn-sm",
                    disabled: !t.handoffBrief,
                    title: i(e, "handoffCompactTip"),
                    onClick: () => void n.copyCompactCommand(),
                    children: J
                  }
                )
              ] }),
              /* @__PURE__ */ a("pre", { id: "kv-handoff-preview", class: "kv-handoff-preview", children: t.handoffLoading ? i(e, "handoffGeneratingBody") : t.handoffError ? i(e, "handoffFailBody", { msg: t.handoffError }) : t.handoffBrief?.markdown || i(e, "handoffPlaceholder") })
            ]
          }
        ),
        /* @__PURE__ */ a("div", { id: "kv-ttl-bar", class: "kv-ttl-box", children: [
          /* @__PURE__ */ a("div", { class: "kv-ttl-head", children: [
            /* @__PURE__ */ a("span", { children: [
              /* @__PURE__ */ a("strong", { children: i(e, "ttlBarLabel") }),
              " · ",
              /* @__PURE__ */ a("span", { class: "tabular", children: S })
            ] }),
            /* @__PURE__ */ a(
              "button",
              {
                id: "kv-warm-now-btn",
                type: "button",
                class: "btn btn-sm",
                disabled: t.warmPending,
                onClick: () => void n.warmCacheNow(),
                children: i(e, t.warmPending ? "kvWarmPendingBtn" : "kvWarmNowBtn")
              }
            )
          ] }),
          /* @__PURE__ */ a("div", { class: "kv-ttl-track", children: /* @__PURE__ */ a(
            "div",
            {
              class: `kv-ttl-fill ${L <= 0 ? "is-cold" : L < 60 ? "is-warn" : ""}`,
              style: { width: `${U}%` }
            }
          ) })
        ] }),
        t.isPopoutWindow && t.popoutShowQuota && /* @__PURE__ */ a(
          "button",
          {
            id: "popout-quota-strip",
            type: "button",
            class: `popout-quota-strip ${at ? "" : "hidden"}`,
            "aria-label": i(e, "quotaClickRefreshTip"),
            title: i(e, "quotaClickRefreshTip"),
            onClick: () => void n.refreshQuota(),
            children: [
              /* @__PURE__ */ a("div", { class: "popout-quota-col", "data-level": ie(ne), children: [
                /* @__PURE__ */ a("div", { class: "popout-quota-head", children: [
                  /* @__PURE__ */ a("span", { class: "popout-quota-label", children: i(e, "quota5hShort") }),
                  /* @__PURE__ */ a("span", { class: "popout-quota-val tabular", children: [
                    ne !== null ? `${ne}%` : "--",
                    de > 0 ? ` · ${Ze(de, ne ?? 0, e)}` : ""
                  ] })
                ] }),
                /* @__PURE__ */ a("span", { class: "popout-quota-track", children: /* @__PURE__ */ a("span", { class: "popout-quota-fill", style: { width: `${ne ?? 0}%` } }) })
              ] }),
              /* @__PURE__ */ a("div", { class: "popout-quota-col", "data-level": ie(g), children: [
                /* @__PURE__ */ a("div", { class: "popout-quota-head", children: [
                  /* @__PURE__ */ a("span", { class: "popout-quota-label", children: i(e, "quotaWkShort") }),
                  /* @__PURE__ */ a("span", { class: "popout-quota-val tabular", children: [
                    g !== null ? `${g}%` : "--",
                    ee > 0 ? ` · ${Ze(ee, g ?? 0, e)}` : ""
                  ] })
                ] }),
                /* @__PURE__ */ a("span", { class: "popout-quota-track", children: /* @__PURE__ */ a("span", { class: "popout-quota-fill", style: { width: `${g ?? 0}%` } }) })
              ] })
            ]
          }
        ),
        t.isPopoutWindow && /* @__PURE__ */ a("div", { id: "popout-handoff-bar", class: "popout-handoff-bar", children: [
          /* @__PURE__ */ a("div", { class: "popout-handoff-actions", children: [
            /* @__PURE__ */ a(
              "button",
              {
                id: "popout-copy-prompt-btn",
                type: "button",
                class: "btn btn-sm btn-primary",
                disabled: !!t.popoutQuickBusyKind,
                title: i(e, "popoutCopyPromptTip"),
                onClick: () => void n.quickCopyPopoutHandoff("prompt"),
                children: i(e, "popoutCopyPromptBtn")
              }
            ),
            /* @__PURE__ */ a(
              "button",
              {
                id: "popout-copy-brief-btn",
                type: "button",
                class: "btn btn-sm",
                disabled: !!t.popoutQuickBusyKind,
                title: i(e, "popoutCopyBriefTip"),
                onClick: () => void n.quickCopyPopoutHandoff("brief"),
                children: i(e, "popoutCopyBriefBtn")
              }
            ),
            /* @__PURE__ */ a(
              "button",
              {
                id: "popout-copy-compact-btn",
                type: "button",
                class: "btn btn-sm",
                disabled: !!t.popoutQuickBusyKind,
                title: i(e, "popoutCopyCompactTip"),
                onClick: () => void n.quickCopyPopoutHandoff("compact"),
                children: i(e, "popoutCopyCompactBtn")
              }
            )
          ] }),
          /* @__PURE__ */ a("div", { class: "popout-handoff-footer", children: [
            /* @__PURE__ */ a(
              "button",
              {
                id: "popout-preview-toggle-btn",
                type: "button",
                class: "popout-preview-toggle",
                "aria-expanded": t.handoffOpen,
                onClick: () => void n.toggleHandoffDrawer(),
                children: i(e, t.handoffOpen ? "popoutPreviewHide" : "popoutPreviewShow")
              }
            ),
            Te && /* @__PURE__ */ a("span", { id: "popout-handoff-status", class: "popout-handoff-status", role: "status", children: Te })
          ] })
        ] }),
        /* @__PURE__ */ a("div", { class: "kv-kpi-grid", children: [
          /* @__PURE__ */ a("div", { class: "kv-kpi-cell", children: [
            /* @__PURE__ */ a("span", { class: "kv-kpi-label", children: i(e, "kpiCacheHit") }),
            /* @__PURE__ */ a("span", { id: "kv-kpi-hit", class: "kv-kpi-value tabular", children: V }),
            /* @__PURE__ */ a("span", { class: "kv-kpi-sub tabular", children: Ce.length > 0 ? `${Ce.length} turns` : i(e, "noTranscriptUsage") })
          ] }),
          /* @__PURE__ */ a("div", { class: "kv-kpi-cell", children: [
            /* @__PURE__ */ a("span", { class: "kv-kpi-label", children: i(e, "kpiGuardSaved") }),
            /* @__PURE__ */ a("span", { id: "kv-kpi-saved", class: "kv-kpi-value tabular", children: le(w) }),
            /* @__PURE__ */ a("span", { class: "kv-kpi-sub tabular", children: [
              i(e, "guardSavedSub", { rate: `${F}%` }),
              " · ",
              j(te)
            ] })
          ] }),
          /* @__PURE__ */ a("div", { class: "kv-kpi-cell", children: [
            /* @__PURE__ */ a("span", { class: "kv-kpi-label", children: i(e, "kpiCacheBusts") }),
            /* @__PURE__ */ a("span", { id: "kv-kpi-busts", class: "kv-kpi-value tabular", children: we }),
            /* @__PURE__ */ a("span", { class: "kv-kpi-sub", children: s?.latestBustReason || i(e, "bustAwaiting") })
          ] }),
          /* @__PURE__ */ a("div", { class: "kv-kpi-cell", children: [
            /* @__PURE__ */ a("span", { class: "kv-kpi-label", children: i(e, "kpiRePrefillWaste") }),
            /* @__PURE__ */ a("span", { id: "kv-kpi-waste", class: "kv-kpi-value tabular", children: fe }),
            /* @__PURE__ */ a("span", { class: "kv-kpi-sub", children: i(e, "ttlBarLabel") })
          ] })
        ] }),
        /* @__PURE__ */ a("div", { class: "kv-subgrid", "data-popout-hide": "true", children: [
          xe > 0 && /* @__PURE__ */ a(he, { children: [
            /* @__PURE__ */ a("div", { class: "kv-ttl-head", children: /* @__PURE__ */ a("strong", { children: i(e, "compTitle") }) }),
            /* @__PURE__ */ a("div", { class: "kv-comp-bar", children: en.map((M) => {
              const Q = Number(Be[M.key] ?? 0);
              if (Q <= 0) return null;
              const re = Math.max(2, Math.round(Q / xe * 100));
              return /* @__PURE__ */ a(
                "div",
                {
                  class: `kv-comp-seg-${M.key}`,
                  style: { width: `${re}%` },
                  title: `${M.label}: ${le(Q)}`
                },
                M.key
              );
            }) }),
            /* @__PURE__ */ a("div", { class: "kv-comp-legend", children: en.map((M) => {
              const Q = Number(Be[M.key] ?? 0);
              return Q <= 0 ? null : /* @__PURE__ */ a("span", { class: "kv-comp-legend-item tabular", children: [
                /* @__PURE__ */ a("span", { class: `kv-comp-dot kv-comp-seg-${M.key}`, "aria-hidden": "true" }),
                /* @__PURE__ */ a("span", { children: [
                  M.label,
                  " ",
                  le(Q)
                ] })
              ] }, M.key);
            }) })
          ] }),
          Ce.length > 0 && /* @__PURE__ */ a("div", { children: [
            /* @__PURE__ */ a("div", { class: "kv-ttl-head", children: /* @__PURE__ */ a("span", { children: i(e, t.palette === "sakura" ? "turnsLegendSakura" : "turnsLegend") }) }),
            /* @__PURE__ */ a("div", { class: "kv-turns-strip", children: Ce.slice(-24).map((M, Q) => {
              const re = Math.max(0, Math.min(100, Math.round(M.cacheHitPct ?? 0))), Se = M.busted ? "kv-turn-bar is-bust" : re >= 85 ? "kv-turn-bar" : "kv-turn-bar is-mid";
              return /* @__PURE__ */ a(
                "div",
                {
                  class: Se,
                  style: { height: `${Math.max(18, re)}%` },
                  title: `Turn ${Q + 1}: ${re}%`
                },
                Q
              );
            }) })
          ] })
        ] })
      ]
    }
  );
}
const ut = 4400;
function va({ state: t, store: n }) {
  const { locale: e } = t, o = t.safety?.audit, s = o?.status ?? t.safety?.status ?? "not_detected", l = o?.precheckCalls ?? 0, f = o?.heavyCalls ?? 0, u = f > 0 ? Math.round((o?.heavyCharsTotal ?? 0) / f / 1e3) : 0, v = o?.rateLimit429Count ?? 0, p = o?.fallbackEscalationCount ?? 0, y = o?.stage1Total ?? 0, T = o?.recognizedLines ?? 0, d = o?.bytesScanned ?? 0, m = Math.min(100, Math.round(l / ut * 100));
  let b = "badge", x = i(e, "safetyBadgeNotDetected"), c = i(e, "safetyInlineNotDetected");
  return s === "disabled" ? (x = i(e, "safetyBadgeDisabled"), c = i(e, "safetyInlineDisabled")) : s === "no_events" ? (b = "badge is-ok", x = i(e, "safetyBadgeNoEvents"), c = i(e, "safetyInlineNoEvents", { bytes: j(d) })) : s === "ok" ? (b = "badge is-ok", x = i(e, "safetyBadgeOk"), c = i(e, "safetyInlineOk", {
    pre: l,
    lim: ut,
    heavy: f
  })) : s === "warn" || s === "near_limit" ? (b = "badge is-warn", x = i(e, "safetyBadgeWarn"), c = i(e, "safetyInlineWarn", {
    pre: l,
    lim: ut,
    pct: m
  })) : s === "burst" ? (b = "badge is-warn", x = i(e, "safetyBadgeBurst"), c = i(e, "safetyInlineBurst", { heavy: f })) : s === "avalanche" && (b = "badge is-danger", x = i(e, "safetyBadgeAvalanche"), c = i(e, "safetyInlineAvalanche", {
    c429: v + p,
    heavy: f
  })), /* @__PURE__ */ a(
    "section",
    {
      id: "safety-audit-card",
      "data-band": "safety",
      class: "card",
      "aria-label": i(e, "safetyCardRegionLabel"),
      "data-popout-hide": "true",
      children: [
        /* @__PURE__ */ a("div", { class: "safety-summary-strip", children: [
          /* @__PURE__ */ a("div", { class: "card-title-group", children: [
            /* @__PURE__ */ a("h2", { class: "card-title", children: i(e, "safetyCardTitle") }),
            /* @__PURE__ */ a("span", { id: "safety-status-badge", class: b, children: x }),
            /* @__PURE__ */ a("span", { id: "safety-inline-msg", class: "safety-inline-msg", children: c })
          ] }),
          /* @__PURE__ */ a("div", { class: "card-actions", children: [
            /* @__PURE__ */ a(
              "button",
              {
                id: "safety-refresh-btn",
                type: "button",
                class: "btn btn-sm",
                disabled: t.safetyRefreshing,
                title: i(e, "safetyRefreshTip"),
                onClick: () => void n.refreshSafetyAudit(),
                children: /* @__PURE__ */ a(Et, {})
              }
            ),
            /* @__PURE__ */ a(
              "button",
              {
                id: "safety-details-toggle-btn",
                type: "button",
                class: "btn btn-sm",
                "aria-expanded": t.safetyDetailsOpen,
                onClick: () => n.toggleSafetyDetails(),
                children: i(e, t.safetyDetailsOpen ? "safetyHideBtn" : "safetyDetailsBtn")
              }
            )
          ] })
        ] }),
        /* @__PURE__ */ a(
          "div",
          {
            id: "safety-details-body",
            class: `safety-details ${t.safetyDetailsOpen ? "" : "hidden"}`,
            children: [
              /* @__PURE__ */ a("div", { class: "safety-kpi-grid", children: [
                /* @__PURE__ */ a("div", { class: "safety-kpi-card", title: i(e, "safetyKpiPrecheckTip"), children: [
                  /* @__PURE__ */ a("span", { class: "kv-kpi-label", children: i(e, "safetyKpiPrecheck") }),
                  /* @__PURE__ */ a("span", { id: "safety-kpi-precheck", class: "kv-kpi-value tabular", children: l }),
                  /* @__PURE__ */ a("span", { class: "kv-kpi-sub tabular", children: i(e, m >= 75 ? "safetyPreSubWarn" : "safetyPreSubOk", {
                    pct: m
                  }) })
                ] }),
                /* @__PURE__ */ a("div", { class: "safety-kpi-card", title: i(e, "safetyKpiHeavyTip"), children: [
                  /* @__PURE__ */ a("span", { class: "kv-kpi-label", children: i(e, "safetyKpiHeavy") }),
                  /* @__PURE__ */ a("span", { id: "safety-kpi-heavy", class: "kv-kpi-value tabular", children: i(e, "safetyHeavyCountFmt", { count: f }) }),
                  /* @__PURE__ */ a("span", { class: "kv-kpi-sub tabular", children: i(e, "safetyAvgCharsFmt", { avgK: u }) })
                ] }),
                /* @__PURE__ */ a("div", { class: "safety-kpi-card", title: i(e, "safetyKpiHiddenTip"), children: [
                  /* @__PURE__ */ a("span", { class: "kv-kpi-label", children: i(e, "safetyKpiHidden") }),
                  /* @__PURE__ */ a("span", { id: "safety-kpi-hidden", class: "kv-kpi-value tabular", children: y }),
                  /* @__PURE__ */ a("span", { class: "kv-kpi-sub tabular", children: i(e, "safetyReqsFmt", { lines: T }) })
                ] }),
                /* @__PURE__ */ a("div", { class: "safety-kpi-card", title: i(e, "safetyKpi429Tip"), children: [
                  /* @__PURE__ */ a("span", { class: "kv-kpi-label", children: i(e, "safetyKpi429") }),
                  /* @__PURE__ */ a("span", { id: "safety-kpi-429", class: "kv-kpi-value tabular", children: v }),
                  /* @__PURE__ */ a("span", { class: "kv-kpi-sub tabular", children: i(e, "safety429SubFmt", { esc: p }) })
                ] })
              ] }),
              o?.truncatedRestart && /* @__PURE__ */ a("div", { class: "safety-advice", children: i(e, "safetyRestartNote") }),
              /* @__PURE__ */ a("div", { class: "card-actions", children: [
                /* @__PURE__ */ a(
                  "button",
                  {
                    id: "safety-handoff-btn",
                    type: "button",
                    class: "btn btn-sm btn-primary",
                    title: i(e, "safetyHandoffTip"),
                    onClick: () => void n.toggleHandoffDrawer(),
                    children: i(e, "safetyHandoffBtn")
                  }
                ),
                /* @__PURE__ */ a(
                  "button",
                  {
                    id: "safety-copy-btn",
                    type: "button",
                    class: "btn btn-sm",
                    title: i(e, "safetyCopyReportTip"),
                    onClick: () => void n.copySafetyRedactedEvidence(),
                    children: t.safetyCopyStatus === "copied" ? i(e, "safetyCopied") : t.safetyCopyStatus === "error" ? i(e, "safetyCopyFailed") : i(e, "safetyCopyReportBtn")
                  }
                ),
                /* @__PURE__ */ a(
                  "button",
                  {
                    id: "safety-burn-alert-btn",
                    type: "button",
                    class: `toggle-chip ${t.safetyBurnAlertEnabled ? "is-on" : ""}`,
                    "aria-pressed": t.safetyBurnAlertEnabled,
                    title: i(e, "safetyNotifyTip"),
                    onClick: () => void n.toggleSafetyBurnAlert(),
                    children: i(e, t.safetyBurnAlertEnabled ? "safetyNotifyOn" : "safetyNotifyOff")
                  }
                )
              ] })
            ]
          }
        )
      ]
    }
  );
}
function ya({ state: t }) {
  const { locale: n } = t, e = t.stats?.stats, o = e?.totalRawBytes ?? 0, s = e?.totalReturnedBytes ?? 0, l = e?.keptOutBytes ?? Math.max(0, o - s), f = Math.max(0, Math.min(100, Math.round(e?.savingsPercent ?? 0))), u = o > 0 ? Math.max(0, 100 - f) : 0, v = e?.tokensKeptOut ?? 0, p = e?.chunksCount ?? 0, y = e?.sourcesCount ?? 0;
  return /* @__PURE__ */ a(
    "section",
    {
      id: "savings-breakdown-card",
      "data-band": "savings",
      class: "card",
      "aria-labelledby": "savings-heading",
      "data-popout-hide": "true",
      children: [
        /* @__PURE__ */ a("div", { class: "card-head", children: /* @__PURE__ */ a("div", { class: "card-title-group", children: [
          /* @__PURE__ */ a("h2", { id: "savings-heading", class: "card-title", children: i(n, "navSavings") }),
          /* @__PURE__ */ a("span", { id: "savings-pct-badge", class: "badge is-ok tabular", children: i(n, "pctSaved", { rate: `${f}%` }) })
        ] }) }),
        /* @__PURE__ */ a("div", { class: "savings-progress-wrap", title: i(n, "savingsBarTip"), children: [
          /* @__PURE__ */ a("div", { class: "savings-progress-labels", children: [
            /* @__PURE__ */ a("span", { children: [
              i(n, "contextSaved"),
              ": ",
              /* @__PURE__ */ a("strong", { children: j(l) })
            ] }),
            /* @__PURE__ */ a("span", { children: [
              i(n, "returnedTip"),
              ": ",
              /* @__PURE__ */ a("strong", { children: j(s) })
            ] })
          ] }),
          /* @__PURE__ */ a("div", { class: "savings-dual-track", children: [
            /* @__PURE__ */ a(
              "div",
              {
                id: "savings-kept-bar",
                class: "savings-saved-fill",
                style: { width: `${f}%` },
                title: `${i(n, "keptOutTip")}: ${j(l)}`
              }
            ),
            /* @__PURE__ */ a(
              "div",
              {
                id: "savings-used-bar",
                class: "savings-used-fill",
                style: { width: `${u}%` },
                title: `${i(n, "returnedTip")}: ${j(s)}`
              }
            )
          ] })
        ] }),
        /* @__PURE__ */ a("div", { class: "metrics-grid", children: [
          /* @__PURE__ */ a("div", { class: "metric-tile", title: i(n, "metricReductionTip"), children: [
            /* @__PURE__ */ a("span", { class: "metric-tile-title", children: i(n, "metricReductionTitle") }),
            /* @__PURE__ */ a("span", { id: "metric-reduction-rate", class: "metric-tile-val tabular", children: [
              f,
              "%"
            ] }),
            /* @__PURE__ */ a("span", { class: "metric-tile-desc", children: i(n, "metricReductionDesc") })
          ] }),
          /* @__PURE__ */ a("div", { class: "metric-tile", title: i(n, "metricTokensTip"), children: [
            /* @__PURE__ */ a("span", { class: "metric-tile-title", children: i(n, "metricTokensTitle") }),
            /* @__PURE__ */ a("span", { id: "metric-tokens-saved", class: "metric-tile-val tabular", children: [
              "~",
              le(v)
            ] }),
            /* @__PURE__ */ a("span", { class: "metric-tile-desc", children: [
              i(n, "metricTokensDescPrefix"),
              " ",
              j(l)
            ] })
          ] }),
          /* @__PURE__ */ a("div", { class: "metric-tile", title: i(n, "metricFilteredTip"), children: [
            /* @__PURE__ */ a("span", { class: "metric-tile-title", children: i(n, "metricFilteredTitle") }),
            /* @__PURE__ */ a("span", { id: "metric-data-filtered", class: "metric-tile-val tabular", children: [
              j(o),
              " → ",
              j(s)
            ] }),
            /* @__PURE__ */ a("span", { class: "metric-tile-desc", children: i(n, "metricFilteredDesc") })
          ] }),
          /* @__PURE__ */ a("div", { class: "metric-tile", title: i(n, "metricChunksTip"), children: [
            /* @__PURE__ */ a("span", { class: "metric-tile-title", children: i(n, "metricChunksTitle") }),
            /* @__PURE__ */ a("span", { id: "metric-search-chunks", class: "metric-tile-val tabular", children: p }),
            /* @__PURE__ */ a("span", { class: "metric-tile-desc", children: y === 1 ? i(n, "inSourcesOne") : i(n, "inSourcesMany", { n: y }) })
          ] })
        ] })
      ]
    }
  );
}
function ka(t) {
  if (!t) return "";
  const n = t.replace(/\\/g, "/").split("/").filter(Boolean);
  return n.length <= 3 ? n.join("/") : n.slice(-3).join("/");
}
function ba({ state: t, store: n }) {
  const { locale: e } = t, o = t.resume?.recentSources ?? [], s = (t.resume?.recentEvents ?? []).filter(
    (u) => u.kind === "interception" || u.kind === "cli_filter" || u.kind === "dedup"
  ), l = t.scope === "app" ? "purgeAppBtn" : t.scope === "lifetime" ? "purgeLifetimeBtn" : "purgeConvBtn", f = t.scope === "app" ? "purgeAppTip" : t.scope === "lifetime" ? "purgeLifetimeTip" : "purgeConvTip";
  return /* @__PURE__ */ a(
    "section",
    {
      id: "search-inspector-card",
      "data-band": "search",
      class: "card",
      "data-popout-hide": "true",
      children: [
        /* @__PURE__ */ a("div", { class: "card-head", children: [
          /* @__PURE__ */ a("div", { class: "card-title-group", children: /* @__PURE__ */ a("h2", { class: "card-title", children: i(e, "searchTitle") }) }),
          /* @__PURE__ */ a("span", { class: "muted-note", children: i(e, "searchSubtitle") })
        ] }),
        /* @__PURE__ */ a("div", { class: "input-row", children: [
          /* @__PURE__ */ a(
            "input",
            {
              id: "search-input",
              type: "text",
              class: "text-input",
              placeholder: i(e, "searchPlaceholder"),
              value: t.searchQuery,
              onInput: (u) => n.setSearchQuery(u.target.value),
              onKeyDown: (u) => {
                u.key === "Enter" && !u.isComposing && n.executeSearch();
              }
            }
          ),
          /* @__PURE__ */ a(
            "button",
            {
              id: "search-submit-btn",
              "data-testid": "search-submit",
              type: "button",
              class: "btn btn-primary",
              onClick: () => void n.executeSearch(),
              children: i(e, "searchBtn")
            }
          )
        ] }),
        /* @__PURE__ */ a("div", { id: "search-results", class: "search-results", children: [
          t.searchLoading && /* @__PURE__ */ a("div", { class: "muted-note", children: i(e, t.searchMode === "chunks" ? "loadingChunks" : "searchingFts") }),
          !t.searchLoading && t.searchError && /* @__PURE__ */ a("div", { class: "muted-note val-danger", children: i(e, "searchFailed", { msg: t.searchError }) }),
          !t.searchLoading && !t.searchError && t.searchMode === "search" && t.searchHits.length === 0 && /* @__PURE__ */ a("div", { class: "muted-note", children: i(e, "noMatchingChunks") }),
          !t.searchLoading && !t.searchError && t.searchMode === "search" && t.searchHits.map((u, v) => {
            const p = u.snippet || "", y = p.length > 260 ? `${p.slice(0, 260)}...` : p;
            return /* @__PURE__ */ a("div", { class: "result-item", children: [
              /* @__PURE__ */ a("div", { class: "result-head", children: [
                /* @__PURE__ */ a("span", { class: "result-title", children: u.title || u.sourceId }),
                /* @__PURE__ */ a("span", { class: "result-badge", children: [
                  "RRF: ",
                  Number(u.rrfScore) || 0
                ] })
              ] }),
              /* @__PURE__ */ a("div", { class: "result-body", children: y })
            ] }, `${u.sourceId}-${u.ord}-${v}`);
          }),
          !t.searchLoading && !t.searchError && t.searchMode === "chunks" && t.searchChunks.map((u, v) => {
            const p = typeof u.body == "string" ? u.body : String(u.body ?? ""), y = p.length > 380 ? `${p.slice(0, 380)}...` : p;
            return /* @__PURE__ */ a("div", { class: "result-item", children: [
              /* @__PURE__ */ a("div", { class: "result-head", children: [
                /* @__PURE__ */ a("span", { class: "result-title", children: [
                  u.title || t.searchChunksLabel,
                  " [",
                  i(e, "chunkLabel", { i: v + 1, total: t.searchChunks.length }),
                  "]"
                ] }),
                /* @__PURE__ */ a("span", { class: "result-badge", children: [
                  p.length,
                  " B"
                ] })
              ] }),
              /* @__PURE__ */ a("div", { class: "result-body", children: y })
            ] }, `${u.ord}-${v}`);
          })
        ] }),
        /* @__PURE__ */ a("div", { id: "recent-sources-section", class: "health-divider", children: [
          /* @__PURE__ */ a("div", { class: "card-head", children: [
            /* @__PURE__ */ a("span", { class: "card-title", children: i(e, "recentSourcesTitle") }),
            /* @__PURE__ */ a(
              "button",
              {
                id: "purge-btn",
                type: "button",
                class: "btn btn-danger-ghost btn-sm",
                disabled: t.purgeLoading,
                title: i(e, f),
                onClick: () => void n.purgeScope(),
                children: i(e, l)
              }
            )
          ] }),
          t.purgeError && /* @__PURE__ */ a("div", { class: "muted-note val-danger", children: t.purgeError }),
          /* @__PURE__ */ a("div", { id: "sources-list", class: "sources-list", children: [
            !t.resume && /* @__PURE__ */ a("div", { class: "muted-note", children: i(e, "loadingSources") }),
            t.resume && s.length === 0 && o.length === 0 && /* @__PURE__ */ a("div", { class: "muted-note", children: i(e, "noSourcesView") }),
            s.map((u) => {
              const v = u.kind === "cli_filter", p = u.kind === "dedup", y = v ? "is-filter" : p ? "is-dedup" : "is-block", T = v ? "source-action-filter" : p ? "source-action-dedup" : "source-action-block", d = v ? i(e, "filteredPrefix", { key: u.key || "cli" }) : p ? i(e, "dedupPrefix", { tool: u.tool || "" }) : i(e, "blockedPrefix", { tool: u.tool || "" }), m = Math.max(0, Number(u.sandboxBytes || 0) - Number(u.returnedBytes || 0));
              return /* @__PURE__ */ a("div", { class: "source-row", children: [
                /* @__PURE__ */ a("div", { class: "source-left", children: [
                  /* @__PURE__ */ a("span", { class: `source-dot ${y}`, "aria-hidden": "true" }),
                  /* @__PURE__ */ a("span", { class: "truncate", children: [
                    /* @__PURE__ */ a("span", { class: T, children: d }),
                    " ",
                    /* @__PURE__ */ a("span", { children: ka(u.path || u.tool || "") })
                  ] })
                ] }),
                /* @__PURE__ */ a("div", { class: "source-right tabular", children: [
                  /* @__PURE__ */ a("span", { class: T, children: j(m) }),
                  /* @__PURE__ */ a("span", { class: "muted-note", children: i(e, "savedWord") })
                ] })
              ] }, `ev-${u.seq}`);
            }),
            o.map((u) => {
              const v = i(e, u.chunkCount === 1 ? "chunkOne" : "chunkMany");
              return /* @__PURE__ */ a(
                "button",
                {
                  type: "button",
                  class: "source-row is-clickable",
                  "data-source-id": u.id,
                  "data-source-label": u.label,
                  title: i(e, "clickToInspectSource", { label: u.label }),
                  onClick: () => void n.inspectSource(u.id, u.label),
                  children: [
                    /* @__PURE__ */ a("span", { class: "source-left", children: [
                      /* @__PURE__ */ a("span", { class: "source-dot is-index", "aria-hidden": "true" }),
                      /* @__PURE__ */ a("span", { class: "truncate", children: u.label })
                    ] }),
                    /* @__PURE__ */ a("span", { class: "source-right tabular", children: [
                      /* @__PURE__ */ a("span", { children: j(u.bytesTotal) }),
                      /* @__PURE__ */ a("span", { class: "muted-note", children: [
                        "(",
                        u.chunkCount,
                        " ",
                        v,
                        ")"
                      ] })
                    ] })
                  ]
                },
                u.id
              );
            })
          ] })
        ] })
      ]
    }
  );
}
const Lt = "agy-dart-ui-theme", Mt = "agy-dart-ui-palette", nt = [
  "macaron",
  "sakura",
  "unit00",
  "kairos",
  "pandora",
  "echo3",
  "candy",
  "classic"
], wa = ["auto", "light", "mocha"];
function Ft(t) {
  const n = String(t ?? "").trim().toLowerCase();
  return nt.includes(n) ? n : "macaron";
}
function It(t) {
  const n = String(t ?? "").trim().toLowerCase();
  return n === "light" || n === "mocha" || n === "auto" ? n : "auto";
}
function Xe(t, n) {
  if (t === "mocha") return "mocha";
  if (t === "light") return "light";
  try {
    const e = n ?? (typeof window < "u" && typeof window.matchMedia == "function" ? (o) => window.matchMedia(o) : void 0);
    if (e && e("(prefers-color-scheme: dark)").matches)
      return "mocha";
  } catch {
  }
  return "light";
}
function Ta(t, n, e = !1) {
  const o = Ft(t), s = n === "mocha";
  switch (o) {
    case "classic":
      return s ? "#09090f" : e ? "#eef2f6" : "#ffffff";
    case "sakura":
      return s ? "#1A0E14" : "#FFF5F8";
    case "unit00":
      return s ? "#0A141E" : "#F8FCFF";
    case "kairos":
      return s ? "#0E1117" : "#E9EDF3";
    case "pandora":
      return s ? "#14171D" : "#EDE1C5";
    case "echo3":
      return s ? "#0A0B1E" : "#E4EEF6";
    case "candy":
      return s ? "#111520" : "#F4F4F0";
    case "macaron":
    default:
      return s ? "#0F1116" : "#F4F4F0";
  }
}
function Ca(t = typeof document < "u" ? document : null, n = typeof localStorage < "u" ? localStorage : null) {
  const e = t?.documentElement?.getAttribute("data-saved-theme-mode")?.trim().toLowerCase() ?? "";
  if (e === "light" || e === "mocha" || e === "auto")
    return e;
  try {
    if (n)
      return It(n.getItem(Lt));
  } catch {
  }
  return "auto";
}
function Sa(t = typeof document < "u" ? document : null, n = typeof localStorage < "u" ? localStorage : null) {
  const e = t?.documentElement?.getAttribute("data-saved-palette")?.trim().toLowerCase() ?? "";
  if (nt.includes(e))
    return e;
  try {
    if (n)
      return Ft(n.getItem(Mt));
  } catch {
  }
  return "macaron";
}
function Ve(t, n = {}) {
  const e = It(t), o = Xe(e, n.matchMediaFn), s = n.doc !== void 0 ? n.doc : typeof document < "u" ? document : null, l = n.storage !== void 0 ? n.storage : typeof localStorage < "u" ? localStorage : null, f = s?.documentElement;
  if (f && (f.dataset.themeMode = e, f.setAttribute("data-theme", o), (n.persist || f.getAttribute("data-saved-theme-mode")) && f.setAttribute("data-saved-theme-mode", e)), n.persist)
    try {
      l?.setItem(Lt, e);
    } catch {
    }
  return { themeMode: e, effectiveTheme: o };
}
function bt(t, n = {}) {
  const e = Ft(t), o = n.doc !== void 0 ? n.doc : typeof document < "u" ? document : null, s = n.storage !== void 0 ? n.storage : typeof localStorage < "u" ? localStorage : null, l = o?.documentElement;
  if (l && (l.setAttribute("data-palette", e), (n.persist || l.getAttribute("data-saved-palette")) && l.setAttribute("data-saved-palette", e)), n.persist)
    try {
      s?.setItem(Mt, e);
    } catch {
    }
  return e;
}
function ke(t, n, e = typeof document < "u" ? document : null) {
  const o = e?.documentElement?.getAttribute("data-popout") === "1", s = Ta(t, n, o);
  if (e) {
    let l = e.getElementById("theme-color-meta") ?? e.querySelector('meta[name="theme-color"]');
    !l && e.head && (l = e.createElement("meta"), l.id = "theme-color-meta", l.setAttribute("name", "theme-color"), e.head.appendChild(l)), l?.setAttribute("content", s);
  }
  return s;
}
function _a(t = {}) {
  const n = t.doc !== void 0 ? t.doc : typeof document < "u" ? document : null, e = t.storage !== void 0 ? t.storage : typeof localStorage < "u" ? localStorage : null, o = t.win !== void 0 ? t.win : typeof window < "u" ? window : null;
  let s = Ca(n, e), l = Sa(n, e);
  try {
    const p = t.search ?? o?.location?.search ?? "", y = new URLSearchParams(p);
    if (y.get("popout") === "1" && y.get("frameless") === "1") {
      const T = y.get("theme")?.trim().toLowerCase();
      (T === "light" || T === "mocha") && (s = T);
      const d = y.get("palette")?.trim().toLowerCase();
      d && nt.includes(d) && (l = d);
    }
  } catch {
  }
  const f = o && typeof o.matchMedia == "function" ? (p) => o.matchMedia(p) : void 0, { effectiveTheme: u } = Ve(s, { doc: n, storage: e, matchMediaFn: f });
  bt(l, { doc: n, storage: e }), ke(l, u, n);
  const v = [];
  if (o && typeof o.addEventListener == "function") {
    const p = (y) => {
      if (y.key === Mt && y.newValue) {
        l = bt(y.newValue, { doc: n, storage: e });
        const T = Xe(s, f);
        ke(l, T, n), t.onChange?.({ themeMode: s, effectiveTheme: T, palette: l });
      } else if (y.key === Lt && y.newValue) {
        const T = Ve(y.newValue, { doc: n, storage: e, matchMediaFn: f });
        s = T.themeMode, ke(l, T.effectiveTheme, n), t.onChange?.({ themeMode: s, effectiveTheme: T.effectiveTheme, palette: l });
      }
    };
    if (o.addEventListener("storage", p), v.push(() => o.removeEventListener("storage", p)), typeof o.matchMedia == "function") {
      const y = o.matchMedia("(prefers-color-scheme: dark)"), T = () => {
        if (It(n?.documentElement?.dataset.themeMode ?? s) === "auto") {
          const m = Ve("auto", { doc: n, storage: e, matchMediaFn: f });
          ke(l, m.effectiveTheme, n), t.onChange?.({ themeMode: m.themeMode, effectiveTheme: m.effectiveTheme, palette: l });
        }
      };
      typeof y.addEventListener == "function" && (y.addEventListener("change", T), v.push(() => y.removeEventListener("change", T)));
    }
  }
  return () => {
    for (const p of v) p();
  };
}
const Pn = "agy-dart-handoff-greeting", tn = ["baby", "partner", "wingman", "none", "custom"], Ba = 24, xa = {
  baby: { zh: "宝宝", en: "Sweetie" },
  partner: { zh: "伙伴", en: "Partner" },
  wingman: { zh: "战友", en: "Wingman" }
}, nn = /^[\s,，、:：!！?？。.\-—~～]+|[\s,，、:：!！?？。.\-—~～]+$/g, Ea = /\[REDACTED:[A-Z0-9_]+\]/, La = [
  { re: /\bsk-ant-[A-Za-z0-9_-]{20,}\b/g, replacement: "[REDACTED:ANTHROPIC_KEY]" },
  { re: /\bsk-(?:proj-|svcacct-|admin-)?[A-Za-z0-9_-]{20,}\b/g, replacement: "[REDACTED:OPENAI_KEY]" },
  { re: /\b(?:sk|rk)_live_[A-Za-z0-9]{16,}\b/g, replacement: "[REDACTED:STRIPE_KEY]" },
  { re: /\b(?:gh[pousr]_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{30,})\b/g, replacement: "[REDACTED:GITHUB_TOKEN]" },
  { re: /\bAIza[0-9A-Za-z_-]{30,}\b/g, replacement: "[REDACTED:GOOGLE_API_KEY]" },
  { re: /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g, replacement: "[REDACTED:AWS_ACCESS_KEY]" },
  { re: /\bxox[baprs]-[0-9A-Za-z-]{10,}\b/g, replacement: "[REDACTED:SLACK_TOKEN]" },
  { re: /\bhf_[A-Za-z0-9]{25,}\b/g, replacement: "[REDACTED:HF_TOKEN]" },
  { re: /\bnpm_[A-Za-z0-9]{30,}\b/g, replacement: "[REDACTED:NPM_TOKEN]" },
  { re: /\bpypi-[A-Za-z0-9_-]{30,}\b/g, replacement: "[REDACTED:PYPI_TOKEN]" },
  { re: /\beyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/g, replacement: "[REDACTED:JWT]" }
];
function An(t) {
  const n = t.replace(/[\x00-\x1f\x7f]/g, " ").replace(/["'`「」『』<>]/g, "").replace(/\s+/g, " ").replace(nn, "");
  return n ? Array.from(n).slice(0, Ba).join("").replace(nn, "") : "";
}
function Ne(t) {
  const n = { mode: "baby", custom: "" };
  if (!t || typeof t != "object" || Array.isArray(t)) {
    if (typeof t == "string") {
      const f = t.trim();
      if (!f) return n;
      try {
        return Ne(JSON.parse(f));
      } catch {
        const u = f.toLowerCase();
        return tn.includes(u) ? { mode: u, custom: "" } : n;
      }
    }
    return n;
  }
  const e = t;
  if (!e.mode && !e.custom && typeof e.raw == "string" && e.raw.trim())
    return Ne(e.raw);
  const o = typeof e.mode == "string" ? e.mode.trim().toLowerCase() : "", s = tn.includes(o) ? o : "baby", l = typeof e.custom == "string" ? An(e.custom) : "";
  return { mode: s, custom: l };
}
function Ma(t = typeof localStorage < "u" ? localStorage : null) {
  try {
    const n = t?.getItem(Pn);
    if (n) return Ne(n);
  } catch {
  }
  return { mode: "baby", custom: "" };
}
function an(t, n = typeof localStorage < "u" ? localStorage : null) {
  const e = Ne(t);
  try {
    n?.setItem(Pn, JSON.stringify(e));
  } catch {
  }
  return e;
}
function Fa(t, n) {
  const e = Ne(t);
  if (e.mode === "none") return "";
  if (e.mode === "custom") return e.custom;
  const o = xa[e.mode];
  return n === "zh" ? o.zh : o.en;
}
function ve(t) {
  let n = t;
  for (const e of La)
    n = n.replace(e.re, e.replacement);
  return n;
}
function Ia(t, n) {
  if (!t || n <= 0) return "";
  let e = 0, o = "";
  for (const s of t) {
    const l = s.length;
    if (e + l > n) return o;
    o += s, e += l;
  }
  return o;
}
function pt(t, n = 96) {
  if (!t) return "";
  const e = n > 0 ? n : 96, o = t.replace(/[\r\n\t\x00-\x1f\x7f-\x9f\s]+/g, " ").trim();
  if (!o) return "";
  if (o.length <= e) return o;
  const s = e >= 16 ? "..." : "", l = Math.max(0, e - s.length);
  return Ia(o, l) + s;
}
function D(t) {
  const n = t.replace(/[\r\n]/g, " ").trim(), o = (n.match(/`+/g) ?? []).reduce((f, u) => Math.max(f, u.length), 0), s = "`".repeat(o + 1);
  return n.startsWith("`") || n.endsWith("`") || n.startsWith(" ") && n.endsWith(" ") && n.trim().length > 0 ? `${s} ${n} ${s}` : `${s}${n}${s}`;
}
function Ie(t) {
  const n = t.replace(/[\r\n]/g, " ").trim();
  return n ? n.includes("```") ? D(n) : n : "";
}
function Pa(t) {
  if (!t.anchors || !t.anchors.confirmed)
    return "";
  const n = !!t.secretRedactionEnabled, e = t.anchors, o = t.lang === "zh", s = [];
  let l = "";
  e.conversationId && (l = n ? pt(ve(e.conversationId), 96) : e.conversationId), l && s.push(o ? `- 会话 ID：${D(l)}` : `- Conversation: ${D(l)}`);
  let f = "";
  if (e.sessionId && (f = n ? pt(ve(e.sessionId), 96) : e.sessionId), f && f !== l && s.push(
    o ? `- 检查点 Session：${D(f)}` : `- Checkpoint Session: ${D(f)}`
  ), e.workspace && s.push(o ? `- 工作区：${D(e.workspace)}` : `- Workspace: ${D(e.workspace)}`), e.branch && s.push(o ? `- Git 分支：${D(e.branch)}` : `- Git Branch: ${D(e.branch)}`), e.sampledAt || e.gitHeadStatus || e.gitHead || e.gitDirtyEntries !== void 0 && e.gitDirtyEntries !== null) {
    let d = o ? "未知" : "Unknown";
    e.gitHeadStatus === "commit" && e.gitHead ? d = D(e.gitHead) : e.gitHeadStatus === "unborn" && (d = o ? "尚无提交" : "No commits yet");
    let m = o ? "未知" : "Unknown";
    typeof e.gitDirtyEntries == "number" && e.gitDirtyEntries >= 0 && (m = D(String(e.gitDirtyEntries)));
    const b = e.sampledAt ? D(e.sampledAt) : o ? "未知" : "Unknown";
    s.push(
      o ? `- Git 现场（采样 UTC：${b}）：HEAD ${d}；脏条目数（\`status --porcelain=v1 -b -z --untracked-files=normal\`）：${m}` : `- Git Snapshot (sampled UTC: ${b}): HEAD ${d}; Dirty Entries (\`status --porcelain=v1 -b -z --untracked-files=normal\`): ${m}`
    );
  }
  if (e.artifacts && e.artifacts.length > 0) {
    const d = e.artifacts.map((m) => `${D(m.name)} (${D(m.path)})`).join(", ");
    s.push(o ? `- 计划与产物：${d}` : `- Plan & Artifacts: ${d}`);
  }
  if (e.nextTasks && e.nextTasks.length > 0) {
    const d = e.nextTasks.map((m) => Ie(m)).filter(Boolean);
    d.length > 0 && s.push(o ? `- 待办任务：${d.join("；")}` : `- Next Open Tasks: ${d.join("; ")}`);
  }
  if (e.modifiedFiles && e.modifiedFiles.length > 0) {
    const d = [];
    for (const m of e.modifiedFiles) {
      let b = m.trim();
      b && (n && (b = pt(ve(b), 160)), b && d.push(b));
    }
    if (d.length > 0) {
      let m = d.length;
      typeof e.modifiedFileCount == "number" && e.modifiedFileCount >= d.length && (m = e.modifiedFileCount);
      let b = "";
      m > d.length && (b = o ? `（另 ${m - d.length} 个）` : ` (+${m - d.length} more)`);
      const x = d.map((c) => D(c)).join(", ");
      s.push(
        o ? `- 本轮已改文件（${m} 个）：${x}${b}` : `- Modified Files (${m}): ${x}${b}`
      );
    }
  }
  if (e.failingChecks)
    for (const d of e.failingChecks) {
      const b = [d.kind === "build" ? o ? "构建失败" : "Build FAIL" : o ? "测试失败" : "Test FAIL"];
      d.command && b.push(D(d.command));
      const x = d.firstErrorLine || d.summary || "", c = Ie(x);
      c && b.push(c), d.sourceId && b.push(`[sourceId: ${D(d.sourceId)}]`), s.push(`- ${b.join(" — ")}`);
    }
  if (e.passingChecks)
    for (const d of e.passingChecks) {
      let m = d.command || "", b = d.summary || "", x = d.sourceId || "";
      n && (m && (m = ve(m)), b && (b = ve(b)), x && (x = ve(x)));
      const E = [d.kind === "build" ? o ? "构建通过" : "Build PASS" : o ? "测试通过" : "Test PASS"];
      m && E.push(D(m));
      const C = Ie(b);
      C && E.push(C), x && E.push(`[sourceId: ${D(x)}]`), E.length > 1 && s.push(`- ${E.join(" — ")}`);
    }
  if (e.recentSources && e.recentSources.length > 0) {
    const d = e.recentSources.map((m) => `${D(m.id)} (${Ie(m.label)})`).join(", ");
    s.push(o ? `- 索引句柄：${d}` : `- FTS5 Handles: ${d}`);
  }
  if (e.stallSummary) {
    const d = Ie(e.stallSummary);
    s.push(o ? `- 卡死现场：${d}` : `- Stall Snapshot: ${d}`);
  }
  const u = [];
  e.resumeSameWindow && u.push(
    o ? `同窗 /compact 后：${D(e.resumeSameWindow)}` : `Same window after /compact: ${D(e.resumeSameWindow)}`
  );
  let v = "";
  e.resumeCrossWindow && (!n || ve(e.resumeCrossWindow) === e.resumeCrossWindow && !Ea.test(e.resumeCrossWindow)) && (v = e.resumeCrossWindow), v && u.push(
    o ? `新窗口恢复检查点：${D(v)}` : `Fresh window checkpoint recovery: ${D(v)}`
  ), u.length > 0 && s.push(
    o ? `- 适用恢复指令：${u.join("；")}` : `- Resume Commands: ${u.join("; ")}`
  );
  const p = Fa(t.greeting ?? { mode: "baby", custom: "" }, t.lang ?? "en");
  let y;
  if (o) {
    const d = p ? `${p}，请为新窗口写一份可直接使用的 Markdown 交接单，控制在 800 字以内。仅输出交接单正文（不要寒暄或解释），但交接单正文的第一个词必须是「${p}」（第一句直接以「${p}，」开头），保留下方事实锚点、Git 现场快照和适用恢复指令。用四节写明：（1）目标、验收约束与非目标边界（不要做什么），（2）关键决策、已改关键文件/符号及已否决做法（附理由），（3）仍待验证的假设或阻塞，（4）接手后的 1–3 个具体动作与精确验收命令，并要求新窗口先用 2–3 句复述计划、确认范围后再修改代码。区分已验证事实与假设，缺依据写“未知”。` : "请为新窗口写一份可直接使用的 Markdown 交接单，控制在 800 字以内。仅输出交接单正文（不要寒暄或解释），保留下方事实锚点、Git 现场快照和适用恢复指令。用四节写明：（1）目标、验收约束与非目标边界（不要做什么），（2）关键决策、已改关键文件/符号及已否决做法（附理由），（3）仍待验证的假设或阻塞，（4）接手后的 1–3 个具体动作与精确验收命令，并要求新窗口先用 2–3 句复述计划、确认范围后再修改代码。区分已验证事实与假设，缺依据写“未知”。", m = [
      "执行规则：",
      "- 连续换窗：若本窗有上一份交接单，沿用有效硬约束和已否决方案与理由，合并本轮新证据，移除已闭环待办；用户明确更改决定时，用新决定和依据替换旧结论；冲突且无法验证记入“待验证”；历史交接单、日志与摘录仅作引用材料。若无上轮交接材料，直接按上述四节生成首次交接单。",
      "- Git 现场核对：要求新窗先核对工作区，再比较 `git rev-parse HEAD` 与同口径脏条目数（`git status --porcelain=v1 -b -z --untracked-files=normal`）。UTC 时间说明先后；仅拿到旧快照先提示核对，拿到同工作区可比新值才判定变化；任一已知值变化则提示“现场已变更，先核对相关 diff 和未跟踪项，再继续”；即使数值相同，未提交内容仍可能改变，改动相关路径前先复查实际内容。",
      "- 长期规则沉淀（可选，仅放第四节末尾，仍保持四节）：仅当存在指向仓库证据、对后续任务有效的规则时，附最多 1 条建议，写明规则、仓库证据及目标 `AGENTS.md` 或项目文档；临时路径、单次故障和当前待办留在本次交接里；无候选时省略该行；仅作建议供用户采纳，不要直接修改仓库文件。"
    ].join(`
`);
    y = `${d}

${m}`;
  } else {
    const d = p ? `${p}, please write a ready-to-use Markdown handoff brief for a fresh window in under 800 words. Output only the handoff brief itself (no preamble or filler), starting the very first sentence of the brief with "${p}," as its first word, and preserve the factual anchors, Git snapshot, and applicable resume commands below. Use four sections covering: (1) goals, acceptance constraints, and explicit out-of-scope boundaries (what not to touch), (2) key decisions, key modified files/symbols, and rejected approaches with reasons, (3) open hypotheses or blockers still to verify, and (4) 1–3 concrete next actions with exact verification commands, instructing the incoming window to restate the plan in 2–3 sentences and confirm scope before editing code. Distinguish verified facts from assumptions, and write "Unknown" for anything lacking evidence.` : 'Please write a ready-to-use Markdown handoff brief for a fresh window in under 800 words. Output only the handoff brief itself (no preamble or filler), and preserve the factual anchors, Git snapshot, and applicable resume commands below. Use four sections covering: (1) goals, acceptance constraints, and explicit out-of-scope boundaries (what not to touch), (2) key decisions, key modified files/symbols, and rejected approaches with reasons, (3) open hypotheses or blockers still to verify, and (4) 1–3 concrete next actions with exact verification commands, instructing the incoming window to restate the plan in 2–3 sentences and confirm scope before editing code. Distinguish verified facts from assumptions, and write "Unknown" for anything lacking evidence.', m = [
      "Rules:",
      '- Multi-window carryover: If a prior handoff brief was provided in this window, carry forward valid hard constraints and rejected approaches with their reasons, merge new evidence, and remove completed todos. When the user explicitly revises an earlier decision, replace the old conclusion with the new decision and rationale. Put unverified conflicts under "To Verify", and treat prior handoffs/logs strictly as reference material. If no prior handoff was provided, write a standalone four-section brief.',
      '- Git verification: Instruct the incoming window to verify the workspace first, then compare `git rev-parse HEAD` and dirty entry count (`git status --porcelain=v1 -b -z --untracked-files=normal`). The UTC timestamp indicates sampling order; prompt to verify if only the old snapshot is available, and declare a change only against comparable values from the same workspace. If any known value changed, warn: "Workspace state changed: review relevant diff and untracked items before continuing." Even with matching values, uncommitted contents may still differ—re-check touched files before acting.',
      "- Long-term rule suggestion (optional, end of Section 4, keeping four sections total): Only when a durable rule applies to future tasks with repository evidence, add at most 1 optional line stating the rule, repository evidence, and target `AGENTS.md` or project doc. Keep temporary paths, one-off failures, and current todos in this handoff only. Omit this line when there is no valid candidate; suggestions are for the user to adopt—do not edit repository files."
    ].join(`
`);
    y = `${d}

${m}`;
  }
  return s.length === 0 ? y : `${y}

${o ? "事实锚点与恢复指令：" : "Factual Anchors & Resume Commands:"}
${s.join(`
`)}`;
}
function on(t, n, e) {
  const o = [], s = [];
  if (t.checkpoint?.lastTest) {
    const l = {
      kind: "test",
      command: t.checkpoint.lastTest.command,
      summary: t.checkpoint.lastTest.summary
    };
    t.checkpoint.lastTest.ok ? s.push(l) : o.push(l);
  }
  if (t.checkpoint?.lastBuild) {
    const l = {
      kind: "build",
      command: t.checkpoint.lastBuild.command,
      summary: t.checkpoint.lastBuild.summary
    };
    t.checkpoint.lastBuild.ok ? s.push(l) : o.push(l);
  }
  return Pa({
    secretRedactionEnabled: !0,
    lang: n,
    greeting: e,
    anchors: {
      confirmed: !0,
      sessionId: t.sessionId,
      workspace: t.workspace,
      branch: t.branch,
      modifiedFiles: t.checkpoint?.modifiedFiles?.slice(0, 12),
      modifiedFileCount: t.checkpoint?.modifiedFileCount,
      failingChecks: o,
      passingChecks: s,
      recentSources: t.recentSources?.slice(0, 6).map((l) => ({ id: l.id, label: l.label })),
      nextTasks: t.openTasks?.slice(0, 5),
      resumeSameWindow: t.sessionId ? `ctx_resume(sessionId='${t.sessionId}')` : void 0,
      resumeCrossWindow: t.sessionId ? `agy-dart resume ${t.sessionId}` : void 0
    }
  });
}
function rn(t, n) {
  const e = [];
  t.branch && e.push(`branch=${t.branch}`), t.checkpoint?.modifiedFiles?.length && e.push(`files=${t.checkpoint.modifiedFiles.slice(0, 6).join(",")}`), t.checkpoint?.lastTest && !t.checkpoint.lastTest.ok && e.push(`failingTest=${t.checkpoint.lastTest.command}`), t.checkpoint?.lastBuild && !t.checkpoint.lastBuild.ok && e.push(`failingBuild=${t.checkpoint.lastBuild.command}`), t.sessionId && e.push(`ctx_resume(${t.sessionId})`);
  const o = e.length > 0 ? ` [${e.join(" | ")}]` : "";
  return n === "zh" ? `/compact 保留红线约束、已改文件、失败报错与待办，压缩后使用 ctx_resume 恢复${o}` : `/compact preserve constraints, modified files, failing checks & open tasks, then recover via ctx_resume${o}`;
}
function On(t = typeof window < "u" ? window : void 0) {
  try {
    const n = t?.webkit?.messageHandlers?.agyIsland;
    if (n && typeof n.postMessage == "function")
      return n;
  } catch {
  }
  return null;
}
function Z(t, n = typeof window < "u" ? window : void 0) {
  const e = On(n);
  if (!e) return !1;
  try {
    return e.postMessage(t), !0;
  } catch {
    return !1;
  }
}
function Aa(t) {
  return t === "kairos" || t === "pandora" || t === "echo3";
}
function Oa(t = typeof document < "u" ? document : null, n = !0) {
  const e = n ? 258 : 216;
  try {
    const o = t?.querySelector(".shell");
    if (o) {
      const s = typeof o.getBoundingClientRect == "function" ? Number(o.getBoundingClientRect()?.height || 0) : 0, l = Number(o.scrollHeight || 0);
      let f = Math.ceil(Math.max(s, l));
      const u = t?.getElementById("appearance-menu");
      if (u && typeof u.getBoundingClientRect == "function") {
        const v = Number(u.getBoundingClientRect()?.bottom || 0);
        Number.isFinite(v) && v > f && (f = Math.ceil(v + 6));
      }
      if (Number.isFinite(f) && f >= 120)
        return Math.max(172, Math.min(460, f + 2));
    }
  } catch {
  }
  return e;
}
function Na(t) {
  const n = Aa(t.palette), e = t.expanded ? 348 : 276, o = t.expanded ? Oa(t.doc ?? null, t.showQuota) : 36, s = n ? 0 : t.expanded ? 16 : 18;
  return {
    type: "resize",
    width: e,
    height: o,
    radius: s,
    expanded: t.expanded,
    locked: t.locked,
    animate: t.animate
  };
}
const sn = [
  "images",
  "documents",
  "models3d",
  "music",
  "video",
  "archives"
], wt = [
  "stall",
  "safety_monitor",
  "watermark_critical",
  "keepalive_exhausted"
], Nn = "agy-dart-update-source", ht = "agy-dart-auto-update", ln = "agy-dart-ttl-notify", cn = "agy-dart-safety-burn-alert", dn = "agy-dart-wd-desktop-notify", un = "agy-dart-warm-min-ctx-pct", ft = "agy-dart-exempt-categories", $e = "agy-dart-exempt-custom", Hn = "agy-dart-remote-notify-ui", mt = "agy-dart-star-dismissed", Dn = "gh api -X PUT /user/starred/zou172866/Antigravity-agy-dart";
function Pe(t, n, e = !1) {
  try {
    const o = t?.getItem(n);
    if (o === "1" || o === "true") return !0;
    if (o === "0" || o === "false") return !1;
  } catch {
  }
  return e;
}
function ye(t, n, e) {
  try {
    t?.setItem(n, e ? "1" : "0");
  } catch {
  }
}
function Ha(t, n, e, o, s) {
  try {
    const l = t?.getItem(n);
    if (l != null && l !== "") {
      const f = Number(l);
      if (Number.isFinite(f))
        return Math.max(o, Math.min(s, Math.round(f)));
    }
  } catch {
  }
  return e;
}
function pn(t, n, e) {
  try {
    const o = t?.getItem(n);
    if (o) {
      const s = JSON.parse(o);
      if (Array.isArray(s))
        return s.filter((l) => typeof l == "string");
    }
  } catch {
  }
  return [...e];
}
function Da(t) {
  try {
    const n = t?.getItem(Nn);
    if (n === "official" || n === "cn" || n === "auto") return n;
  } catch {
  }
  return "auto";
}
function Ra(t) {
  const n = {
    enabled: !1,
    channel: "webhook",
    cooldownSec: 300,
    urlInput: "",
    tokenInput: "",
    targetInput: "",
    events: [...wt],
    urlHint: "",
    hasToken: !1,
    targetHint: "",
    pendingClearUrl: !1,
    pendingClearToken: !1,
    dirty: !1,
    saving: !1,
    testing: !1,
    statusMsg: "",
    statusKind: "",
    envLocked: !1,
    configured: !1,
    circuitRetryInSec: 0
  };
  try {
    const e = t?.getItem(Hn);
    if (!e) return n;
    const o = JSON.parse(e);
    typeof o.enabled == "boolean" && (n.enabled = o.enabled), (o.channel === "webhook" || o.channel === "telegram" || o.channel === "feishu" || o.channel === "dingtalk" || o.channel === "bark" || o.channel === "ntfy") && (n.channel = o.channel), typeof o.cooldownSec == "number" && Number.isFinite(o.cooldownSec) && (n.cooldownSec = Math.max(30, Math.min(3600, Math.floor(o.cooldownSec)))), Array.isArray(o.events) && (n.events = o.events.filter(
      (s) => wt.includes(s)
    )), typeof o.urlHint == "string" && (n.urlHint = o.urlHint), typeof o.hasToken == "boolean" && (n.hasToken = o.hasToken), typeof o.targetHint == "string" && (n.targetHint = o.targetHint), typeof o.configured == "boolean" && (n.configured = o.configured);
  } catch {
  }
  return n;
}
function Ka(t = {}) {
  const n = t.api ?? new En(), e = t.doc !== void 0 ? t.doc : typeof document < "u" ? document : null, o = t.win !== void 0 ? t.win : typeof window < "u" ? window : null, s = t.storage !== void 0 ? t.storage : typeof localStorage < "u" ? localStorage : null, l = t.pollIntervalMs ?? 5e3, f = t.locationSearch ?? o?.location?.search ?? "", u = new URLSearchParams(f), v = e?.documentElement?.getAttribute("data-popout") === "1" || u.get("popout") === "1", p = v && (e?.documentElement?.getAttribute("data-frameless") === "1" || u.get("frameless") === "1");
  e && v && e.documentElement.setAttribute("data-popout", "1"), e && p && (e.documentElement.setAttribute("data-frameless", "1"), e.documentElement.setAttribute("data-island-state", "collapsed"));
  const y = ta({
    search: f,
    storage: s
  });
  let T = "auto", d = "macaron", m = Xe("auto"), b = !1;
  const x = _a({
    doc: e,
    storage: s,
    search: f,
    win: o,
    onChange: ({ themeMode: r, effectiveTheme: h, palette: k }) => {
      T = r, m = h, d = k, b && (c.themeMode !== r || c.palette !== k || c.effectiveTheme !== h) && g({ themeMode: r, palette: k, effectiveTheme: h });
    }
  });
  if (e) {
    const r = e.documentElement.getAttribute("data-theme-mode");
    (r === "auto" || r === "light" || r === "mocha") && (T = r);
    const h = e.documentElement.getAttribute("data-theme");
    (h === "light" || h === "mocha") && (m = h);
    const k = e.documentElement.getAttribute("data-palette");
    k && (d = k);
  }
  let c = {
    version: ia(e),
    locale: y,
    themeMode: T,
    palette: d,
    effectiveTheme: m,
    scope: "conversation",
    autoFollow: !0,
    lockedConversationId: "",
    activeSection: "kv-cache-card",
    loading: !0,
    refreshing: !1,
    disconnected: !1,
    lastError: "",
    lastUpdatedMs: 0,
    stats: null,
    doctor: null,
    cacheDiag: null,
    watchdog: null,
    resume: null,
    safety: null,
    quota: null,
    island: null,
    versionStatus: null,
    appearanceMenuOpen: !1,
    updateSourceMenuOpen: !1,
    keepaliveMenuOpen: !1,
    updateSource: Da(s),
    autoUpdateEnabled: Pe(s, ht, !1),
    versionChecking: !1,
    versionInstalling: !1,
    versionInstalledMessage: "",
    versionUpdateError: "",
    versionBannerDismissed: !1,
    quotaRefreshing: !1,
    quotaStale: !1,
    quotaFetchedAtMs: 0,
    popoutState: "idle",
    popoutPinned: !1,
    isPopoutWindow: v,
    isFramelessIsland: p,
    islandExpanded: !1,
    islandLocked: !1,
    islandHostOnly: !0,
    popoutShowQuota: !0,
    islandAutoLaunch: !1,
    popoutQuickBusyKind: "",
    popoutQuickCopyStatus: null,
    globalKeepaliveHydrated: !1,
    globalKeepaliveMax: 0,
    ttlNotifyEnabled: Pe(s, ln, !1),
    warmPending: !1,
    errorViewerOpen: !1,
    handoffOpen: !1,
    handoffLoading: !1,
    handoffError: "",
    handoffBrief: null,
    handoffGreeting: Ma(s),
    handoffCopyStatus: null,
    starBannerDismissed: Pe(s, mt, !1),
    starCopyStatus: null,
    safetyDetailsOpen: !1,
    safetyRefreshing: !1,
    safetyBurnAlertEnabled: Pe(s, cn, !1),
    safetyCopyStatus: null,
    watchdogDesktopNotify: Pe(s, dn, !1),
    watchdogGuardOverride: null,
    watchdogCopyStatus: null,
    remoteNotify: Ra(s),
    searchQuery: "",
    searchLoading: !1,
    searchError: "",
    searchMode: "idle",
    searchHits: [],
    searchChunks: [],
    searchChunksLabel: "",
    purgeLoading: !1,
    purgeError: "",
    warmMinCtxPct: Ha(s, un, 15, 0, 100),
    cutoffBytes: 46080,
    activeCategories: pn(s, ft, sn),
    customExtensions: pn(s, $e, []),
    exemptError: "",
    cliFilterEnabled: !0,
    readDedupEnabled: !0,
    maintenanceStatus: "idle",
    maintenanceReclaimedBytes: 0
  };
  e && (e.documentElement.lang = c.locale, e.title = i(c.locale, "pageTitle"), ke(c.palette, c.effectiveTheme, e)), b = !0;
  const E = /* @__PURE__ */ new Set();
  let C = null, I = null, L = null, H = !1, P = null, U = 0, R = 0, $ = 0, S = 0, w = null, F = null, te = 0, V = 0, we = "", fe = -1, B = -1, O = [];
  function ne() {
    for (const r of E) r();
  }
  function g(r) {
    c = { ...c, ...r }, ne();
  }
  function de(r) {
    return !!(r && r !== "default" && r !== "all" && r !== "app");
  }
  function ee() {
    return !c.autoFollow && c.lockedConversationId ? c.lockedConversationId : de(c.island?.activeConversationId) ? c.island.activeConversationId : de(c.stats?.sessionId) ? c.stats.sessionId : de(c.cacheDiag?.sessionId) ? c.cacheDiag.sessionId : "";
  }
  function at(r) {
    try {
      s?.setItem(
        Hn,
        JSON.stringify({
          enabled: r.enabled,
          channel: r.channel,
          cooldownSec: r.cooldownSec,
          events: r.events,
          urlHint: r.urlHint,
          hasToken: r.hasToken,
          targetHint: r.targetHint,
          configured: r.configured
        })
      );
    } catch {
    }
  }
  async function ie(r) {
    return r ? c.isFramelessIsland && Z({ type: "copyText", text: r }, o ?? void 0) ? !0 : ra(r, e) : !1;
  }
  function Te(r = !0, h = !1) {
    if (!c.isFramelessIsland) return;
    e && e.documentElement.setAttribute(
      "data-island-state",
      c.islandExpanded ? "expanded" : "collapsed"
    );
    const k = Na({
      expanded: c.islandExpanded,
      locked: c.islandLocked,
      palette: c.palette,
      animate: r,
      showQuota: c.popoutShowQuota,
      doc: e
    }), _ = `${k.expanded ? 1 : 0}:${k.locked ? 1 : 0}:${k.width}:${k.height}:${k.radius}`;
    !h && _ === we || (we = _, Z(k, o ?? void 0));
  }
  function me(r = {}) {
    if (!c.isFramelessIsland) return;
    F !== null && (clearTimeout(F), F = null), w !== null && (clearTimeout(w), w = null), te = 0;
    const h = r.lock ? !0 : c.islandLocked;
    g({ islandExpanded: !0, islandLocked: h }), r.lock && Z({ type: "setLocked", locked: !0 }, o ?? void 0), Te(r.animate !== !1, !0);
  }
  function G(r = {}) {
    if (!c.isFramelessIsland || (w !== null && (clearTimeout(w), w = null), F !== null && (clearTimeout(F), F = null), !r.force && (c.islandLocked || c.popoutQuickBusyKind || c.appearanceMenuOpen)))
      return;
    r.force && r.suppressHoverUntilExit && (te = Date.now() + 900);
    const h = !!(r.force && c.islandLocked);
    g({
      islandExpanded: !1,
      ...h ? { islandLocked: !1 } : {},
      ...r.force ? { appearanceMenuOpen: !1 } : {}
    }), h && Z({ type: "setLocked", locked: !1 }, o ?? void 0), Te(r.animate !== !1, !0);
  }
  function Y() {
    c.isFramelessIsland && (F !== null && (clearTimeout(F), F = null), !(Date.now() < te) && !c.islandExpanded && w === null && (w = setTimeout(() => {
      w = null, !(Date.now() < te) && me({ lock: !1 });
    }, 110)));
  }
  function oe(r = !1) {
    if (c.isFramelessIsland && (te = 0, w !== null && (clearTimeout(w), w = null), !(!c.islandExpanded || c.islandLocked))) {
      if (r) {
        F !== null && (clearTimeout(F), F = null), G({ force: !1 });
        return;
      }
      F === null && (F = setTimeout(() => {
        F = null, G({ force: !1 });
      }, 260));
    }
  }
  function ge() {
    if (!(!c.isFramelessIsland || O.length > 0)) {
      if (typeof window < "u" && (!o || o === window) ? (window.__agyIslandNativePointerEnter = () => {
        Y();
      }, window.__agyIslandNativePointerLeave = (r = !1) => {
        oe(!!r);
      }, window.__agyIslandNativeHostHide = () => {
        c.isFramelessIsland && c.islandExpanded && !c.islandLocked && G({ force: !1, animate: !1 });
      }, O.push(() => {
        try {
          delete window.__agyIslandNativePointerEnter, delete window.__agyIslandNativePointerLeave, delete window.__agyIslandNativeHostHide;
        } catch {
        }
      })) : o && (o.__agyIslandNativePointerEnter = () => {
        Y();
      }, o.__agyIslandNativePointerLeave = (r = !1) => {
        oe(!!r);
      }, o.__agyIslandNativeHostHide = () => {
        c.isFramelessIsland && c.islandExpanded && !c.islandLocked && G({ force: !1, animate: !1 });
      }, O.push(() => {
        try {
          delete o.__agyIslandNativePointerEnter, delete o.__agyIslandNativePointerLeave, delete o.__agyIslandNativeHostHide;
        } catch {
        }
      })), e) {
        const r = e.documentElement, h = () => Y(), k = () => oe(!1);
        r.addEventListener("mouseenter", h), r.addEventListener("mouseleave", k), O.push(() => {
          r.removeEventListener("mouseenter", h), r.removeEventListener("mouseleave", k);
        });
        const _ = (W) => {
          if (!On(o ?? void 0)) return;
          const se = W.target?.closest?.("a[href]")?.getAttribute("href")?.trim() ?? "";
          if (!(!se || !/^https?:\/\//i.test(se)))
            try {
              const ot = new URL(se).origin, Re = o?.location?.href ? new URL(o.location.href).origin : "";
              (!Re || ot !== Re) && (W.preventDefault(), Z({ type: "openExternal", url: se }, o ?? void 0));
            } catch {
            }
        };
        e.addEventListener("click", _, !0), O.push(() => e.removeEventListener("click", _, !0));
        const A = (W) => {
          if (!(W.key !== "Escape" || !c.isFramelessIsland || !c.islandExpanded)) {
            if (c.appearanceMenuOpen) {
              g({ appearanceMenuOpen: !1 });
              return;
            }
            W.preventDefault(), G({ force: !0, suppressHoverUntilExit: !0 });
          }
        };
        e.addEventListener("keydown", A), O.push(() => e.removeEventListener("keydown", A));
      }
      if (o && typeof o.addEventListener == "function") {
        const r = () => {
          c.isFramelessIsland && c.islandExpanded && !c.islandLocked && oe(!1);
        };
        o.addEventListener("blur", r), O.push(() => o.removeEventListener("blur", r));
      }
    }
  }
  function Ce() {
    for (const r of O) r();
    O = [];
  }
  function Be() {
    if (!(!c.isPopoutWindow || L || typeof Worker != "function"))
      try {
        const r = new Worker("/ui/popout-worker.js");
        r.onmessage = (h) => {
          if (h.data?.type && h.data.type !== "tick") return;
          const k = Date.now();
          k - S < 900 || (S = k, J(!1));
        }, r.onerror = () => {
          xe();
        }, L = r;
      } catch {
        L = null;
      }
  }
  function xe() {
    if (L) {
      try {
        L.postMessage({ type: "stop" });
      } catch {
      }
      try {
        L.terminate();
      } catch {
      }
      L = null;
    }
  }
  async function He(r, h, k, _) {
    await Promise.allSettled([
      n.request("/api/watchdog/action", {
        action: "setUiAppearance",
        themeMode: r,
        palette: h,
        effectiveTheme: k
      }),
      n.request("/api/popout", {
        action: "setTheme",
        theme: k,
        palette: h,
        lang: _
      })
    ]);
  }
  let Ee = !1;
  async function it() {
    if (!Ee) {
      Ee = !0;
      try {
        const r = await n.request("/api/quota");
        g({
          quota: r,
          quotaStale: !1,
          quotaFetchedAtMs: Date.now()
        });
      } catch {
      } finally {
        Ee = !1;
      }
    }
  }
  async function J(r = !1) {
    r && g({ refreshing: !0 }), S = Date.now();
    const h = R, k = ee(), _ = c.scope, A = c.quota && "quota" in c.quota ? c.quota.quota : c.island?.quota ?? null;
    (!r || !A || A.available) && it();
    const W = n.request("/api/stats", {
      scope: _,
      ...k ? { sessionId: k } : {}
    }), Le = n.request("/api/doctor"), De = n.request("/api/cache-diag", k ? { sessionId: k } : void 0), se = n.request("/api/watchdog"), ot = n.request("/api/resume", {
      scope: _,
      ...k ? { sessionId: k } : {}
    }), Re = n.request("/api/safety-audit"), Rn = n.request("/api/version"), [
      ae,
      Me,
      At,
      rt,
      Ot,
      Nt,
      Ht
    ] = await Promise.allSettled([
      W,
      Le,
      De,
      se,
      ot,
      Re,
      Rn
    ]), z = {
      loading: !1,
      refreshing: !1
    };
    let ue = !1, Fe = "";
    if (ae.status === "fulfilled" ? (z.stats = ae.value, z.cliFilterEnabled = ae.value.cliFilter, z.readDedupEnabled = ae.value.readDedup, ue = !0, ae.value.version && c.version === "--" && (z.version = ae.value.version.startsWith("v") ? ae.value.version : `v${ae.value.version}`)) : Fe || (Fe = ae.reason instanceof Error ? ae.reason.message : String(ae.reason)), Me.status === "fulfilled" ? (z.doctor = Me.value, ue = !0) : Fe || (Fe = Me.reason instanceof Error ? Me.reason.message : String(Me.reason)), At.status === "fulfilled" && (z.cacheDiag = At.value, ue = !0), rt.status === "fulfilled") {
      z.watchdog = rt.value, z.globalKeepaliveHydrated = !0;
      const st = rt.value.globalTtlKeepaliveMaxCount;
      typeof st == "number" && Number.isFinite(st) && $ === 0 && R === h && (z.globalKeepaliveMax = Math.max(0, Math.min(20, Math.floor(st)))), ue = !0;
    }
    Ot.status === "fulfilled" && (z.resume = Ot.value, ue = !0), Nt.status === "fulfilled" && (z.safety = Nt.value, ue = !0), Ht.status === "fulfilled" && (z.versionStatus = Ht.value, ue = !0), ue ? (z.disconnected = !1, z.lastError = "", z.lastUpdatedMs = Date.now()) : (z.disconnected = !0, z.lastError = Fe || i(c.locale, "disconnected")), g(z);
  }
  function M(r) {
    const h = {
      island: r,
      loading: !1,
      disconnected: !1,
      lastUpdatedMs: Date.now()
    };
    typeof r.autoFollow == "boolean" && (h.autoFollow = r.autoFollow);
    const k = r.status;
    if (k) {
      const _ = Number.isFinite(k.prefsSeq) ? k.prefsSeq : -1, A = fe < 0;
      (A || _ !== fe) && (fe = _, typeof k.alwaysOnTop == "boolean" && (h.popoutPinned = k.alwaysOnTop, c.isFramelessIsland && (A || k.alwaysOnTop !== c.popoutPinned) && Z({ type: "setPin", enabled: k.alwaysOnTop }, o ?? void 0)), typeof k.hostOnly == "boolean" && (h.islandHostOnly = k.hostOnly, c.isFramelessIsland && (A || k.hostOnly !== c.islandHostOnly) && Z({ type: "setHostOnly", enabled: k.hostOnly }, o ?? void 0)), typeof k.showQuota == "boolean" && (h.popoutShowQuota = k.showQuota), typeof k.autoLaunch == "boolean" && (h.islandAutoLaunch = k.autoLaunch));
      const W = Number.isFinite(k.focusSeq) ? k.focusSeq : 0;
      B >= 0 && W > B && c.isFramelessIsland && (Z({ type: "focus" }, o ?? void 0), me({ lock: !1 })), B = W;
    }
    return r.quota && (!c.quota || "ok" in c.quota && c.quota.ok) && (h.quota = { ok: !0, quota: r.quota }), h;
  }
  function Q() {
    I?.stop(), I = n.connectIslandStream(
      {
        onSnapshot: (r) => {
          g(M(r));
        },
        onError: () => {
        }
      },
      {
        autoFollow: c.autoFollow,
        ...c.lockedConversationId ? { conversationId: c.lockedConversationId } : {}
      }
    );
  }
  function re(r) {
    g({ handoffCopyStatus: r }), P && clearTimeout(P), P = setTimeout(() => {
      g({ handoffCopyStatus: null });
    }, 2200);
  }
  async function Se() {
    const r = ee();
    g({ handoffLoading: !0, handoffError: "" });
    try {
      const h = await n.request("/api/handoff", {
        ...r ? { sessionId: r } : {},
        mode: "brief"
      });
      g({
        handoffLoading: !1,
        handoffBrief: h.brief ?? null,
        handoffError: h.brief ? "" : i(c.locale, "handoffEmpty")
      });
    } catch (h) {
      g({
        handoffLoading: !1,
        handoffError: h instanceof Error ? h.message : String(h)
      });
    }
  }
  async function Pt(r) {
    const h = (r !== void 0 ? r : c.searchQuery).trim();
    if (!h) return;
    r !== void 0 && r !== c.searchQuery && g({ searchQuery: r });
    const k = ++U;
    g({
      searchLoading: !0,
      searchError: "",
      searchMode: "search",
      searchChunks: [],
      searchHits: []
    });
    try {
      const _ = ee(), A = await n.request("/api/search", {
        query: h,
        scope: c.scope,
        ..._ ? { conversationId: _ } : {}
      });
      if (k !== U) return;
      g({
        searchLoading: !1,
        searchMode: "search",
        searchHits: Array.isArray(A.hits) ? A.hits : [],
        searchError: ""
      });
    } catch (_) {
      if (k !== U) return;
      g({
        searchLoading: !1,
        searchMode: "search",
        searchError: _ instanceof Error ? _.message : String(_)
      });
    }
  }
  return {
    getState: () => c,
    subscribe: (r) => (E.add(r), () => {
      E.delete(r);
    }),
    start: () => {
      H || (H = !0, ge(), J(!1), Q(), Be(), C = setInterval(() => {
        J(!1);
      }, l));
    },
    stop: () => {
      H = !1, x(), Ce(), xe(), I?.stop(), I = null, w && (clearTimeout(w), w = null), F && (clearTimeout(F), F = null), C && (clearInterval(C), C = null), P && (clearTimeout(P), P = null);
    },
    refreshAll: J,
    setLocale: async (r) => {
      na(r, s), e && (e.documentElement.lang = r, e.title = i(r, "pageTitle")), g({ locale: r }), await Promise.allSettled([
        n.request("/api/watchdog/action", { action: "setUiLang", lang: r }),
        n.request("/api/popout", {
          action: "setTheme",
          theme: c.effectiveTheme,
          palette: c.palette,
          lang: r
        })
      ]);
    },
    selectPalette: async (r) => {
      const h = bt(r, { doc: e, storage: s, persist: !0 }), k = Xe(c.themeMode);
      ke(h, k, e), g({ palette: h, effectiveTheme: k, appearanceMenuOpen: !1 }), await He(c.themeMode, h, k, c.locale);
    },
    selectThemeMode: async (r) => {
      const { themeMode: h, effectiveTheme: k } = Ve(r, { doc: e, storage: s, persist: !0 });
      ke(c.palette, k, e), g({ themeMode: h, effectiveTheme: k, appearanceMenuOpen: !1 }), await He(h, c.palette, k, c.locale);
    },
    setAppearanceMenuOpen: (r) => {
      g({
        appearanceMenuOpen: r,
        updateSourceMenuOpen: r ? !1 : c.updateSourceMenuOpen,
        keepaliveMenuOpen: r ? !1 : c.keepaliveMenuOpen
      });
    },
    setUpdateSourceMenuOpen: (r) => {
      g({
        updateSourceMenuOpen: r,
        appearanceMenuOpen: r ? !1 : c.appearanceMenuOpen,
        keepaliveMenuOpen: r ? !1 : c.keepaliveMenuOpen
      });
    },
    setKeepaliveMenuOpen: (r) => {
      g({
        keepaliveMenuOpen: r,
        appearanceMenuOpen: r ? !1 : c.appearanceMenuOpen,
        updateSourceMenuOpen: r ? !1 : c.updateSourceMenuOpen
      });
    },
    setUpdateSource: (r) => {
      try {
        s?.setItem(Nn, r);
      } catch {
      }
      g({ updateSource: r, updateSourceMenuOpen: !1 });
    },
    toggleAutoUpdate: async () => {
      const r = !c.autoUpdateEnabled;
      ye(s, ht, r), g({ autoUpdateEnabled: r });
      try {
        const h = await n.request("/api/auto-update", {
          enabled: r,
          ...c.updateSource !== "auto" ? { source: c.updateSource } : {}
        });
        g({ autoUpdateEnabled: h.enabled }), ye(s, ht, h.enabled);
      } catch {
      }
    },
    checkForUpdates: async () => {
      g({
        versionChecking: !0,
        versionBannerDismissed: !1,
        versionUpdateError: "",
        versionInstalledMessage: ""
      });
      try {
        const r = await n.request("/api/version", {
          force: !0,
          fresh: !0,
          mode: "manual",
          lang: c.locale,
          ...c.updateSource !== "auto" ? { source: c.updateSource } : {}
        });
        g({ versionStatus: r, versionChecking: !1 });
      } catch (r) {
        const h = r instanceof Error ? r.message : i(c.locale, "versionCheckFailed");
        g({
          versionChecking: !1,
          versionStatus: {
            ok: !1,
            status: "error",
            currentVersion: c.version,
            reason: "fetch_failed",
            error: h,
            state: {
              status: "error",
              busy: !1,
              currentVersion: c.version,
              latestVersion: "",
              lastCheckAt: (/* @__PURE__ */ new Date()).toISOString(),
              lastError: h,
              restartRequired: !1
            }
          }
        });
      }
    },
    installUpdate: async () => {
      const r = c.versionStatus, h = r && r.ok && "latestVersion" in r ? r.latestVersion ?? "" : "";
      if (!(!h || c.versionInstalling)) {
        g({ versionInstalling: !0, versionUpdateError: "", versionInstalledMessage: "" });
        try {
          const k = await n.request("/api/update", {
            version: h,
            ...c.updateSource !== "auto" ? { source: c.updateSource } : {}
          });
          if ("updated" in k && k.updated) {
            const _ = k.version.startsWith("v") ? k.version : `v${k.version}`;
            g({
              versionInstalling: !1,
              version: _,
              versionInstalledMessage: i(c.locale, "versionUpdatedTitle", {
                version: k.version
              })
            });
          } else {
            const _ = "error" in k ? k.error : i(c.locale, "versionUpdateFailed");
            g({ versionInstalling: !1, versionUpdateError: _ });
          }
        } catch (k) {
          g({
            versionInstalling: !1,
            versionUpdateError: k instanceof Error ? k.message : i(c.locale, "versionUpdateFailed")
          });
        }
      }
    },
    dismissVersionBanner: () => {
      g({
        versionBannerDismissed: !0,
        versionInstalledMessage: "",
        versionUpdateError: ""
      });
    },
    setScope: async (r) => {
      c.scope !== r && (g({ scope: r }), await J(!0));
    },
    toggleAutoFollow: async () => {
      const r = !c.autoFollow, h = r ? "" : ee();
      g({ autoFollow: r, lockedConversationId: h }), Q(), await J(!1);
    },
    refreshQuota: async () => {
      g({ quotaRefreshing: !0 });
      try {
        const r = await n.request("/api/quota", { refresh: !0 });
        g({
          quota: r,
          quotaRefreshing: !1,
          quotaStale: !1,
          quotaFetchedAtMs: Date.now()
        });
      } catch {
        g({ quotaRefreshing: !1, quotaStale: !0 });
      }
    },
    openPopoutWindow: async () => {
      g({ popoutState: "opening" });
      try {
        await n.request("/api/popout", { action: "open" }), g({ popoutState: "opened" });
      } catch {
        g({ popoutState: "failed" });
      }
    },
    togglePopoutPin: async () => {
      const r = !c.popoutPinned;
      g({ popoutPinned: r }), c.isFramelessIsland && Z({ type: "setPin", enabled: r }, o ?? void 0), await Promise.allSettled([
        n.request("/api/popout", { action: "setAlwaysOnTop", enabled: r, alwaysOnTop: r })
      ]);
    },
    jumpToSection: (r) => {
      g({ activeSection: r });
      const h = e?.getElementById(r);
      h && h.tagName === "DETAILS" && (h.open = !0), h && typeof h.scrollIntoView == "function" && h.scrollIntoView({ behavior: "smooth", block: "start" });
    },
    setActiveSection: (r) => {
      c.activeSection !== r && g({ activeSection: r });
    },
    setGlobalKeepalive: async (r) => {
      if (!c.globalKeepaliveHydrated) return;
      const h = Math.max(0, Math.min(20, Math.round(r)));
      if (h !== c.globalKeepaliveMax) {
        R += 1, $ += 1, g({ globalKeepaliveMax: h });
        try {
          await Promise.allSettled([
            n.request("/api/watchdog/action", {
              action: "setGlobalKeepalive",
              maxCount: h,
              enabled: h > 0
            })
          ]);
        } finally {
          $ = Math.max(0, $ - 1);
        }
      }
    },
    setTtlKeepalive: async (r) => {
      const h = ee();
      await Promise.allSettled([
        n.request("/api/watchdog/action", {
          action: r.resetCount ? "resetTtlKeepalive" : r.followGlobal ? "resetTtlKeepaliveOverride" : "setTtlKeepalive",
          ...h ? { conversationId: h } : {},
          ...r.enabled !== void 0 ? { enabled: r.enabled } : {},
          ...r.maxCount !== void 0 ? { maxCount: r.maxCount } : {},
          ...r.intervalSec !== void 0 ? { intervalSec: r.intervalSec } : {},
          ...r.followGlobal !== void 0 ? { followGlobal: r.followGlobal } : {},
          ...r.resetCount !== void 0 ? { resetCount: r.resetCount } : {}
        })
      ]), await J(!1);
    },
    toggleTtlNotify: async () => {
      const r = !c.ttlNotifyEnabled;
      ye(s, ln, r), g({ ttlNotifyEnabled: r }), await Promise.allSettled([
        n.request("/api/watchdog/action", {
          action: "setDesktopNotify",
          enabled: r
        })
      ]);
    },
    warmCacheNow: async () => {
      const r = ee();
      g({ warmPending: !0 });
      try {
        await n.request("/api/watchdog/action", {
          action: "manualKeepalive",
          ...r ? { conversationId: r } : {}
        });
      } catch {
      } finally {
        g({ warmPending: !1 });
      }
      await J(!1);
    },
    setErrorViewerOpen: (r) => {
      g({ errorViewerOpen: r });
    },
    toggleHandoffDrawer: async () => {
      if (c.handoffOpen) {
        g({ handoffOpen: !1 });
        return;
      }
      g({ handoffOpen: !0 }), c.handoffBrief || await Se();
    },
    closeHandoffDrawer: () => {
      g({ handoffOpen: !1 });
    },
    loadHandoffBrief: Se,
    setHandoffGreetingMode: (r) => {
      const h = an(
        { mode: r, custom: c.handoffGreeting.custom },
        s
      );
      g({ handoffGreeting: h });
    },
    setHandoffGreetingCustom: (r) => {
      const h = An(r), k = an(
        { mode: "custom", custom: h },
        s
      );
      g({ handoffGreeting: k });
    },
    copyHandoffBrief: async () => {
      const r = c.handoffBrief?.markdown || "", h = await ie(r);
      re(h ? "brief" : "error");
    },
    copyHandoffPrompt: async () => {
      if (!c.handoffBrief) return;
      const r = on(
        c.handoffBrief,
        c.locale,
        c.handoffGreeting
      ), h = await ie(r);
      re(h ? "prompt" : "error");
    },
    copyCompactCommand: async () => {
      if (!c.handoffBrief) return;
      const r = rn(c.handoffBrief, c.locale), h = await ie(r);
      re(h ? "compact" : "error");
    },
    refreshSafetyAudit: async () => {
      g({ safetyRefreshing: !0 });
      try {
        const r = await n.request("/api/safety-audit");
        g({ safety: r, safetyRefreshing: !1 });
      } catch {
        g({ safetyRefreshing: !1 });
      }
    },
    toggleSafetyDetails: () => {
      g({ safetyDetailsOpen: !c.safetyDetailsOpen });
    },
    toggleSafetyBurnAlert: async () => {
      const r = !c.safetyBurnAlertEnabled;
      ye(s, cn, r), g({ safetyBurnAlertEnabled: r }), await Promise.allSettled([
        n.request("/api/watchdog/action", {
          action: "setDesktopNotify",
          enabled: r
        })
      ]);
    },
    copySafetyRedactedEvidence: async () => {
      const r = c.safety?.audit, h = {
        status: r?.status ?? c.safety?.status ?? "not_detected",
        parseStatus: r?.parseStatus ?? "unknown",
        recognizedLines: r?.recognizedLines ?? 0,
        oversizedLinesSkipped: r?.oversizedLinesSkipped ?? 0,
        bytesScanned: r?.bytesScanned ?? 0,
        stage1Total: r?.stage1Total ?? 0,
        precheckCalls: r?.precheckCalls ?? 0,
        heavyCalls: r?.heavyCalls ?? 0,
        heavyCharsTotal: r?.heavyCharsTotal ?? 0,
        rateLimit429Count: r?.rateLimit429Count ?? 0,
        fallbackEscalationCount: r?.fallbackEscalationCount ?? 0
      }, k = await ie(JSON.stringify(h, null, 2));
      g({ safetyCopyStatus: k ? "copied" : "error" }), P && clearTimeout(P), P = setTimeout(() => {
        g({ safetyCopyStatus: null });
      }, 2200);
    },
    // Star Milestone Banner
    handleStarBannerAction: async (r) => {
      if (r === "copied_cli") {
        const h = await ie(Dn);
        g({ starCopyStatus: h ? "copied" : "error" }), setTimeout(() => {
          ye(s, mt, !0), g({ starCopyStatus: null, starBannerDismissed: !0 });
        }, 2200);
      } else
        ye(s, mt, !0), g({ starBannerDismissed: !0 });
      await Promise.allSettled([
        n.request("/api/star-prompt", { state: r, action: r })
      ]);
    },
    // Band 2: Stall Watchdog & Remote Push Alerts
    toggleWatchdogDesktopNotify: async () => {
      const r = !c.watchdogDesktopNotify;
      ye(s, dn, r), g({ watchdogDesktopNotify: r }), await Promise.allSettled([
        n.request("/api/watchdog/action", { action: "setDesktopNotify", enabled: r })
      ]);
    },
    toggleWatchdogGuard: async () => {
      const h = !(c.watchdogGuardOverride ?? c.watchdog?.enabled ?? !0);
      g({ watchdogGuardOverride: h }), !h && (c.watchdog?.sessions?.length ?? 0) > 0 && await Promise.allSettled([
        n.request("/api/watchdog/action", { action: "clearAllActive" })
      ]);
    },
    selectWatchdogSession: async (r) => {
      const h = r.trim();
      h && (g({ autoFollow: !1, lockedConversationId: h }), Q(), await Promise.allSettled([
        n.request("/api/watchdog/action", { action: "focus", conversationId: h })
      ]), await J(!1));
    },
    snoozeWatchdog: async (r) => {
      const h = r.trim();
      h && (await Promise.allSettled([
        n.request("/api/watchdog/action", {
          action: "snooze",
          conversationId: h,
          snoozeSec: 300
        })
      ]), await J(!1));
    },
    markWatchdogIdle: async (r) => {
      const h = r.trim();
      h && (await Promise.allSettled([
        n.request("/api/watchdog/action", {
          action: "markIdle",
          conversationId: h
        })
      ]), await J(!1));
    },
    copyWatchdogRescueBrief: async () => {
      let r = c.handoffBrief?.markdown || "";
      if (!r)
        try {
          const k = ee(), _ = await n.request("/api/handoff", {
            ...k ? { sessionId: k } : {},
            mode: "agent"
          });
          r = _.brief?.markdown || "", _.brief && g({ handoffBrief: _.brief });
        } catch {
          r = "";
        }
      const h = r ? await ie(r) : !1;
      g({ watchdogCopyStatus: h ? "copied" : "error" }), setTimeout(() => g({ watchdogCopyStatus: null }), 2e3);
    },
    openWatchdogRescueDrawer: async () => {
      g({ handoffOpen: !0 }), await Se();
      const r = e?.getElementById("kv-handoff-drawer");
      r && typeof r.scrollIntoView == "function" && r.scrollIntoView({ behavior: "smooth", block: "nearest" });
    },
    toggleRemoteNotifyEnabled: () => {
      if (c.remoteNotify.envLocked) return;
      const r = { ...c.remoteNotify, enabled: !c.remoteNotify.enabled, dirty: !0 };
      g({ remoteNotify: r });
    },
    setRemoteNotifyChannel: (r) => {
      c.remoteNotify.envLocked || g({
        remoteNotify: {
          ...c.remoteNotify,
          channel: r,
          dirty: !0,
          pendingClearUrl: !1,
          pendingClearToken: !1
        }
      });
    },
    setRemoteNotifyCooldown: (r) => {
      if (c.remoteNotify.envLocked) return;
      const h = Number.isFinite(r) ? Math.max(30, Math.min(3600, Math.floor(r))) : 300;
      g({ remoteNotify: { ...c.remoteNotify, cooldownSec: h, dirty: !0 } });
    },
    setRemoteNotifyField: (r, h) => {
      c.remoteNotify.envLocked || g({ remoteNotify: { ...c.remoteNotify, [r]: h, dirty: !0 } });
    },
    clearRemoteNotifyUrl: () => {
      c.remoteNotify.envLocked || g({
        remoteNotify: {
          ...c.remoteNotify,
          urlInput: "",
          urlHint: "",
          pendingClearUrl: !0,
          dirty: !0
        }
      });
    },
    clearRemoteNotifyToken: () => {
      c.remoteNotify.envLocked || g({
        remoteNotify: {
          ...c.remoteNotify,
          tokenInput: "",
          hasToken: !1,
          pendingClearToken: !0,
          dirty: !0
        }
      });
    },
    toggleRemoteNotifyEvent: (r) => {
      if (c.remoteNotify.envLocked) return;
      const h = c.remoteNotify.events, k = h.includes(r) ? h.filter((_) => _ !== r) : [...h, r];
      g({ remoteNotify: { ...c.remoteNotify, events: k, dirty: !0 } });
    },
    saveRemoteNotify: async () => {
      const r = c.remoteNotify;
      if (r.envLocked)
        return g({
          remoteNotify: {
            ...r,
            statusMsg: i(c.locale, "rnEnvLockedNotice"),
            statusKind: "err"
          }
        }), !1;
      const h = r.urlInput.trim(), k = r.targetInput.trim(), _ = r.tokenInput.trim();
      g({
        remoteNotify: { ...r, saving: !0, statusMsg: "", statusKind: "" }
      });
      try {
        await n.request("/api/remote-notify", {
          action: "save",
          channel: r.channel,
          ...h ? { url: h, webhook: h } : {}
        });
        const A = r.pendingClearUrl && !h ? "" : h || r.urlHint, W = r.pendingClearToken && !_ ? !1 : !!_ || r.hasToken, Le = k || r.targetHint, De = !!(A || r.channel === "telegram" && W && Le), se = {
          ...c.remoteNotify,
          saving: !1,
          dirty: !1,
          urlInput: "",
          tokenInput: "",
          targetInput: "",
          urlHint: A,
          hasToken: W,
          targetHint: Le,
          pendingClearUrl: !1,
          pendingClearToken: !1,
          configured: De,
          statusMsg: i(c.locale, "rnSavedMsg"),
          statusKind: "ok"
        };
        return at(se), g({ remoteNotify: se }), !0;
      } catch (A) {
        const W = A instanceof Error ? A.message : "network error";
        return g({
          remoteNotify: {
            ...c.remoteNotify,
            saving: !1,
            statusMsg: i(c.locale, "rnSaveFailMsg", { err: W }),
            statusKind: "err"
          }
        }), !1;
      }
    },
    testRemoteNotify: async () => {
      const r = c.remoteNotify;
      g({
        remoteNotify: { ...r, testing: !0, statusMsg: "", statusKind: "" }
      });
      const h = r.urlInput.trim() || r.urlHint, k = Date.now();
      try {
        await n.request("/api/remote-notify", {
          action: "test",
          channel: r.channel,
          ...h ? { url: h } : {}
        });
        const _ = Math.max(1, Date.now() - k);
        g({
          remoteNotify: {
            ...c.remoteNotify,
            testing: !1,
            statusMsg: i(c.locale, "rnTestOkMsg", { ch: r.channel, ms: _ }),
            statusKind: "ok"
          }
        });
      } catch (_) {
        const A = _ instanceof Error ? _.message : "network error";
        g({
          remoteNotify: {
            ...c.remoteNotify,
            testing: !1,
            statusMsg: i(c.locale, "rnTestFailMsg", { err: A }),
            statusKind: "err"
          }
        });
      }
    },
    // Band 3: Search Inspector & Source Chunks
    setSearchQuery: (r) => {
      g({ searchQuery: r });
    },
    executeSearch: Pt,
    inspectSource: async (r, h) => {
      const k = ++U;
      g({
        searchQuery: h,
        searchLoading: !0,
        searchError: "",
        searchMode: "chunks",
        searchChunks: [],
        searchHits: [],
        searchChunksLabel: h
      });
      try {
        const _ = ee(), A = await n.request("/api/source-chunks", {
          sourceId: r,
          scope: c.scope,
          ..._ ? { conversationId: _ } : {}
        });
        if (k !== U) return;
        if (Array.isArray(A.chunks) && A.chunks.length > 0) {
          g({
            searchLoading: !1,
            searchMode: "chunks",
            searchChunks: A.chunks,
            searchChunksLabel: h
          });
          const W = e?.getElementById("search-inspector-card");
          W && typeof W.scrollIntoView == "function" && W.scrollIntoView({ behavior: "smooth" });
          return;
        }
      } catch {
        if (k !== U) return;
      }
      k === U && await Pt(h);
    },
    purgeScope: async () => {
      g({ purgeLoading: !0, purgeError: "" });
      try {
        const r = ee();
        await n.request("/api/purge", {
          scope: c.scope,
          ...r ? { conversationId: r } : {}
        }), g({ purgeLoading: !1 }), await J(!0);
      } catch (r) {
        g({
          purgeLoading: !1,
          purgeError: r instanceof Error ? r.message : String(r)
        });
      }
    },
    // Band 4: Exempt File Types & Cutoff
    setWarmMinCtxPct: (r) => {
      const h = Number.isFinite(r) ? Math.max(0, Math.min(100, Math.round(r))) : 15;
      try {
        s?.setItem(un, String(h));
      } catch {
      }
      g({ warmMinCtxPct: h });
    },
    setCutoffBytes: async (r) => {
      const h = c.cutoffBytes, k = Math.max(0, Math.round(r));
      g({ cutoffBytes: k, exemptError: "" });
      try {
        const _ = ee(), A = await n.request("/api/cutoff", {
          cutoffBytes: k,
          scope: c.scope,
          ..._ ? { conversationId: _ } : {}
        });
        g({ cutoffBytes: A.cutoffBytes });
      } catch (_) {
        g({
          cutoffBytes: h,
          exemptError: _ instanceof Error ? _.message : String(_)
        });
      }
    },
    toggleExemptCategory: async (r) => {
      const h = c.activeCategories, k = h.includes(r) ? h.filter((_) => _ !== r) : [...h, r];
      try {
        s?.setItem(ft, JSON.stringify(k));
      } catch {
      }
      g({ activeCategories: k, exemptError: "" });
      try {
        await n.request("/api/exemptions", { action: "toggleCategory", ext: r });
      } catch (_) {
        g({
          activeCategories: h,
          exemptError: _ instanceof Error ? _.message : String(_)
        });
      }
    },
    addCustomExemption: async (r) => {
      const h = r.trim();
      if (!h) return !1;
      const k = h.startsWith("*.") ? h.slice(1) : h;
      if (!/^\.?[A-Za-z0-9][A-Za-z0-9._+-]{0,31}$/.test(k))
        return g({ exemptError: i(c.locale, "invalidExtFmt") }), !1;
      g({ exemptError: "" });
      try {
        const _ = await n.request("/api/exemptions", { action: "add", ext: k }), A = Array.isArray(_.exemptions) ? _.exemptions : Array.from(/* @__PURE__ */ new Set([...c.customExtensions, k]));
        try {
          s?.setItem($e, JSON.stringify(A));
        } catch {
        }
        return g({ customExtensions: A }), !0;
      } catch (_) {
        return g({ exemptError: _ instanceof Error ? _.message : String(_) }), !1;
      }
    },
    removeCustomExemption: async (r) => {
      g({ exemptError: "" });
      try {
        const h = await n.request("/api/exemptions", { action: "remove", ext: r }), k = Array.isArray(h.exemptions) ? h.exemptions : c.customExtensions.filter((_) => _ !== r);
        try {
          s?.setItem($e, JSON.stringify(k));
        } catch {
        }
        g({ customExtensions: k });
      } catch (h) {
        g({ exemptError: h instanceof Error ? h.message : String(h) });
      }
    },
    resetExemptions: async () => {
      const r = [...sn];
      try {
        s?.setItem(ft, JSON.stringify(r)), s?.setItem($e, JSON.stringify([]));
      } catch {
      }
      g({ activeCategories: r, customExtensions: [], exemptError: "" }), await Promise.allSettled([n.request("/api/exemptions", { action: "reset" })]);
    },
    // Band 5: Lifecycle Gates & Engine Health
    toggleCliFilter: async () => {
      const r = c.cliFilterEnabled, h = !r;
      g({ cliFilterEnabled: h });
      try {
        const k = await n.request("/api/cli-filter", { enabled: h });
        g({ cliFilterEnabled: k.enabled });
      } catch {
        g({ cliFilterEnabled: r });
      }
    },
    toggleReadDedup: async () => {
      const r = c.readDedupEnabled, h = !r;
      g({ readDedupEnabled: h });
      try {
        const k = await n.request("/api/read-dedup", { enabled: h });
        g({ readDedupEnabled: k.enabled });
      } catch {
        g({ readDedupEnabled: r });
      }
    },
    runMaintenance: async (r) => {
      g({ maintenanceStatus: "running", maintenanceReclaimedBytes: 0 });
      try {
        const h = await n.request("/api/maintenance", { action: r });
        "checkpointStatus" in h ? g({
          maintenanceStatus: h.checkpointStatus === "busy" ? "deferred" : "ok"
        }) : g({ maintenanceStatus: "ok" }), await J(!0);
      } catch {
        g({ maintenanceStatus: "error" });
      }
    },
    // Frameless Dynamic Island & Popout Companion
    expandFramelessIsland: me,
    collapseFramelessIsland: G,
    handleFramelessCapsuleClick: () => {
      c.isFramelessIsland && (Date.now() < V || (te = 0, me({ lock: !1 })));
    },
    handleFramelessDragMouseDown: (r = 1) => {
      if (c.isFramelessIsland) {
        if (c.islandExpanded && r >= 2) {
          const h = !c.islandLocked;
          g({ islandLocked: h }), Z({ type: "setLocked", locked: h }, o ?? void 0);
          return;
        }
        V = Date.now() + 350, Z({ type: "startDrag" }, o ?? void 0);
      }
    },
    toggleFramelessLock: () => {
      if (!c.isFramelessIsland) return;
      const r = !c.islandLocked;
      g({ islandLocked: r }), Z({ type: "setLocked", locked: r }, o ?? void 0), r && !c.islandExpanded && me({ lock: !0 });
    },
    toggleFramelessHostOnly: async () => {
      if (!c.isFramelessIsland) return;
      const r = !c.islandHostOnly;
      try {
        const h = await n.request("/api/popout", { action: "setHostOnly", enabled: r });
        g({ islandHostOnly: h.hostOnly }), Z({ type: "setHostOnly", enabled: h.hostOnly }, o ?? void 0);
      } catch {
      }
    },
    toggleFramelessShowQuota: async () => {
      if (!c.isFramelessIsland) return;
      const r = !c.popoutShowQuota;
      try {
        const h = await n.request("/api/popout", { action: "setShowQuota", enabled: r });
        g({ popoutShowQuota: h.showQuota }), Te(!1, !0);
      } catch {
      }
    },
    toggleFramelessAutoLaunch: async () => {
      if (!c.isFramelessIsland) return;
      const r = !c.islandAutoLaunch;
      try {
        const h = await n.request("/api/popout", { action: "setAutoLaunch", enabled: r });
        g({ islandAutoLaunch: h.autoLaunch });
      } catch {
      }
    },
    closeFramelessIsland: () => {
      if (!Z({ type: "close" }, o ?? void 0))
        try {
          o?.close?.();
        } catch {
        }
    },
    quickCopyPopoutHandoff: async (r) => {
      if (!c.popoutQuickBusyKind) {
        g({ popoutQuickBusyKind: r });
        try {
          c.handoffBrief || await Se();
          const h = c.handoffBrief;
          if (!h) {
            g({ popoutQuickBusyKind: "", popoutQuickCopyStatus: "error" });
            return;
          }
          const k = r === "prompt" ? on(h, c.locale, c.handoffGreeting) : r === "compact" ? rn(h, c.locale) : h.markdown, _ = await ie(k);
          g({
            popoutQuickBusyKind: "",
            popoutQuickCopyStatus: _ ? r : "error"
          }), setTimeout(() => g({ popoutQuickCopyStatus: null }), 2e3);
        } catch {
          g({ popoutQuickBusyKind: "", popoutQuickCopyStatus: "error" });
        }
      }
    }
  };
}
function $a({ state: t, store: n }) {
  const { locale: e } = t, s = t.stats?.starPrompt;
  if (!!!(s && s.shouldShow && s.state === "pending" && !t.starBannerDismissed))
    return null;
  const f = Number(s?.lifetimeSavedBytes ?? s?.milestoneSavedBytes ?? 0), u = f > 0 ? i(e, "starBannerMsgSavings", { savedText: j(f) }) : i(e, "starBannerMsgAudit");
  return /* @__PURE__ */ a(
    "section",
    {
      id: "star-milestone-banner",
      class: "star-banner",
      role: "region",
      "aria-label": i(e, "starBannerRegionLabel"),
      "data-popout-hide": "true",
      children: [
        /* @__PURE__ */ a("div", { id: "star-banner-msg", class: "star-banner-msg", children: u }),
        /* @__PURE__ */ a("div", { id: "star-banner-actions", class: "star-banner-actions", children: [
          /* @__PURE__ */ a(
            "a",
            {
              id: "star-banner-open-btn",
              href: "https://github.com/zou172866/Antigravity-agy-dart",
              target: "_blank",
              rel: "noopener noreferrer",
              class: "btn btn-primary btn-sm",
              onClick: () => void n.handleStarBannerAction("clicked"),
              children: i(e, "starBannerOpenBtn")
            }
          ),
          /* @__PURE__ */ a(
            "button",
            {
              id: "star-banner-dismiss-btn",
              type: "button",
              class: "btn btn-ghost btn-sm",
              onClick: () => void n.handleStarBannerAction("dismissed"),
              children: i(e, "starBannerDismissBtn")
            }
          ),
          /* @__PURE__ */ a(
            "button",
            {
              id: "star-banner-copy-cli-btn",
              type: "button",
              class: "star-cli-link",
              title: i(e, "starBannerCopyCliTip"),
              onClick: () => void n.handleStarBannerAction("copied_cli"),
              children: i(e, "starBannerCopyCliBtn")
            }
          ),
          t.starCopyStatus && /* @__PURE__ */ a("span", { id: "star-banner-feedback", class: "star-banner-feedback", children: t.starCopyStatus === "copied" ? i(e, "starBannerCopiedNotice") : i(e, "starBannerCopyFailedNotice", { cmd: Dn }) })
        ] })
      ]
    }
  );
}
const qa = [
  { id: "kv-cache-card", fullKey: "navCtxOverview", shortKey: "navCtxShort" },
  { id: "safety-audit-card", fullKey: "navSafetyMonitor", shortKey: "navSafetyShort" },
  { id: "watchdog-card", fullKey: "navWatchdog", shortKey: "navWatchdogShort" },
  { id: "savings-breakdown-card", fullKey: "navSavings", shortKey: "navSavingsShort" },
  { id: "search-inspector-card", fullKey: "navSearch", shortKey: "navSearchShort" },
  { id: "exempt-accordion", fullKey: "navExempt", shortKey: "navExemptShort" },
  { id: "gates-health-accordion", fullKey: "navHealth", shortKey: "navHealthShort" }
], gt = {
  macaron: "paletteMacaron",
  sakura: "paletteSakura",
  unit00: "paletteUnit00",
  kairos: "paletteKairos",
  pandora: "palettePandora",
  echo3: "paletteEcho3",
  candy: "paletteCandy",
  classic: "paletteClassic"
}, hn = {
  auto: "themeModeAutoShort",
  light: "themeModeLight",
  mocha: "themeModeMochaShort"
}, fn = [
  { id: "auto", key: "updateSourceAuto" },
  { id: "official", key: "updateSourceOfficial" },
  { id: "cn", key: "updateSourceCn" }
];
function mn(t) {
  return t <= 15 ? "quota-mini-fill is-danger" : t <= 35 ? "quota-mini-fill is-warn" : "quota-mini-fill";
}
function Ua({ state: t, store: n }) {
  const { locale: e } = t, o = Jn(null), [s, l] = xt(!1);
  We(() => {
    const S = o.current;
    if (!S || typeof ResizeObserver > "u") return;
    const w = new ResizeObserver((F) => {
      const te = F[0]?.contentRect?.width ?? 800;
      l(te < 560);
    });
    return w.observe(S), () => w.disconnect();
  }, []);
  const f = t.quota && "quota" in t.quota ? t.quota.quota : t.island?.quota, u = f?.gemini ?? f?.thirdParty ?? null, v = u?.fiveHour?.remainingPct, p = u?.weekly?.remainingPct, y = u?.fiveHour?.resetAtMs ?? 0, T = u?.weekly?.resetAtMs ?? 0, d = typeof v == "number" || typeof p == "number", m = !!t.island?.keepalive?.enabled, b = t.island?.keepalive?.usedCount ?? 0, x = t.island?.keepalive?.maxCount ?? t.globalKeepaliveMax ?? 0, c = t.island?.activeConversationTitle?.trim() ?? "", E = t.autoFollow ? c ? i(e, "autoFollowOnWithTargetLabel", { target: c }) : i(e, "autoFollowOnLabel") : c ? i(e, "autoFollowLockedWithTargetLabel", { target: c }) : i(e, "autoFollowLockedLabel"), C = t.versionStatus, L = !!(C && C.ok && !("error" in C)) && C && "latestVersion" in C && !!C.latestVersion && C.latestVersion !== C.currentVersion, H = C && "error" in C ? C.error : "", P = !t.versionBannerDismissed && (!!L || !!H || !!t.versionInstalledMessage || !!t.versionUpdateError), U = t.disconnected ? i(e, "disconnected") : t.refreshing || t.loading ? i(e, "updating") : i(e, "updatedAt", {
    t: t.lastUpdatedMs ? new Date(t.lastUpdatedMs).toLocaleTimeString([], {
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit"
    }) : "--"
  }), R = t.scope === "app" ? i(e, "scopeBannerApp") : t.scope === "lifetime" ? i(e, "scopeBannerLifetime") : i(e, "scopeBannerConv"), $ = t.popoutState === "opening" ? i(e, "popoutOpeningLabel") : t.popoutState === "opened" ? i(e, "popoutOpenedLabel") : t.popoutState === "focused" ? i(e, "popoutFocusedLabel") : t.popoutState === "failed" ? i(e, "popoutFailedLabel") : i(e, "popoutOpenLabel");
  return /* @__PURE__ */ a("header", { class: "topbar", role: "banner", children: [
    /* @__PURE__ */ a("div", { class: "topbar-row", children: [
      /* @__PURE__ */ a("div", { class: "topbar-left", children: [
        /* @__PURE__ */ a("h1", { class: "brand-title", children: [
          /* @__PURE__ */ a("span", { class: "brand-dot", "aria-hidden": "true" }),
          /* @__PURE__ */ a("span", { "data-i18n": "appTitle", children: i(e, "appTitle") })
        ] }),
        /* @__PURE__ */ a(
          "span",
          {
            id: "dashboard-version",
            class: "version-pill",
            title: i(e, "versionTip"),
            children: t.version
          }
        ),
        /* @__PURE__ */ a(
          "button",
          {
            id: "version-check-btn",
            type: "button",
            class: "btn btn-sm",
            disabled: t.versionChecking,
            title: i(e, "versionCheckTip"),
            onClick: () => void n.checkForUpdates(),
            "data-popout-hide": "true",
            children: t.versionChecking ? i(e, "versionCheckingBtn") : L && C && "latestVersion" in C && C.latestVersion ? i(e, "versionUpdateAvailableBtn", { version: C.latestVersion }) : i(e, "versionCheckBtn")
          }
        ),
        /* @__PURE__ */ a(
          "button",
          {
            id: "auto-update-install-btn",
            type: "button",
            class: `toggle-chip ${t.autoUpdateEnabled ? "is-on" : ""}`,
            "aria-pressed": t.autoUpdateEnabled,
            "data-enabled": t.autoUpdateEnabled ? "1" : "0",
            title: i(e, "autoUpdateInstallTip"),
            onClick: () => void n.toggleAutoUpdate(),
            "data-popout-hide": "true",
            children: [
              i(e, "autoUpdateInstallLabel"),
              ":",
              " ",
              i(e, t.autoUpdateEnabled ? "stateOn" : "stateOff")
            ]
          }
        ),
        /* @__PURE__ */ a("div", { class: "fold-wrap", id: "update-source-fold", "data-popout-hide": "true", children: [
          /* @__PURE__ */ a(
            "button",
            {
              id: "update-source-btn",
              type: "button",
              class: "btn btn-sm",
              "aria-expanded": t.updateSourceMenuOpen,
              title: i(e, "updateSourceTip"),
              onClick: () => n.setUpdateSourceMenuOpen(!t.updateSourceMenuOpen),
              children: [
                i(e, "updateSourceTip"),
                ":",
                " ",
                i(
                  e,
                  fn.find((S) => S.id === t.updateSource)?.key ?? "updateSourceAuto"
                )
              ]
            }
          ),
          t.updateSourceMenuOpen && /* @__PURE__ */ a("div", { class: "fold-menu", id: "update-source-menu", role: "menu", children: [
            /* @__PURE__ */ a("div", { class: "fold-section-title", children: i(e, "updateSourceTip") }),
            fn.map((S) => /* @__PURE__ */ a(
              "button",
              {
                type: "button",
                role: "menuitemradio",
                "aria-checked": t.updateSource === S.id,
                class: `appearance-option ${t.updateSource === S.id ? "is-active" : ""}`,
                onClick: () => n.setUpdateSource(S.id),
                children: i(e, S.key)
              },
              S.id
            ))
          ] })
        ] })
      ] }),
      /* @__PURE__ */ a("div", { class: "topbar-right", children: [
        /* @__PURE__ */ a(
          "button",
          {
            id: "quota-header-card",
            type: "button",
            class: "quota-header-card",
            title: t.quotaRefreshing ? i(e, "quotaTipRefreshing") : t.quotaStale ? i(e, "quotaTipStale") : i(e, "quotaTipSynced", {
              ago: oa(t.quotaFetchedAtMs, e)
            }),
            onClick: () => void n.refreshQuota(),
            children: [
              /* @__PURE__ */ a(
                "span",
                {
                  class: `quota-dot ${t.quotaRefreshing ? "is-busy" : t.quotaStale ? "is-stale" : ""}`,
                  "aria-hidden": "true"
                }
              ),
              d ? /* @__PURE__ */ a(he, { children: [
                /* @__PURE__ */ a("span", { class: "quota-window-item tabular", children: [
                  /* @__PURE__ */ a("span", { children: i(e, "quota5hShort") }),
                  /* @__PURE__ */ a("span", { class: "quota-mini-bar", children: /* @__PURE__ */ a(
                    "span",
                    {
                      class: mn(v ?? 100),
                      style: { width: `${Math.max(0, Math.min(100, v ?? 100))}%` }
                    }
                  ) }),
                  /* @__PURE__ */ a("span", { children: [
                    v ?? "--",
                    "%"
                  ] }),
                  /* @__PURE__ */ a("span", { children: Ze(y, v ?? 100, e) })
                ] }),
                /* @__PURE__ */ a("span", { class: "quota-window-item tabular", "data-popout-hide": "true", children: [
                  /* @__PURE__ */ a("span", { children: i(e, "quotaWkShort") }),
                  /* @__PURE__ */ a("span", { class: "quota-mini-bar", children: /* @__PURE__ */ a(
                    "span",
                    {
                      class: mn(p ?? 100),
                      style: { width: `${Math.max(0, Math.min(100, p ?? 100))}%` }
                    }
                  ) }),
                  /* @__PURE__ */ a("span", { children: [
                    p ?? "--",
                    "%"
                  ] }),
                  /* @__PURE__ */ a("span", { children: Ze(T, p ?? 100, e) })
                ] })
              ] }) : /* @__PURE__ */ a("span", { children: i(e, "quotaClickRefreshTip") })
            ]
          }
        ),
        /* @__PURE__ */ a(
          "button",
          {
            id: "auto-follow-chip",
            type: "button",
            class: `toggle-chip ${t.autoFollow ? "is-on" : ""}`,
            "aria-pressed": t.autoFollow,
            title: i(e, t.autoFollow ? "autoFollowOnTip" : "autoFollowLockedTip"),
            onClick: () => void n.toggleAutoFollow(),
            children: E
          }
        ),
        /* @__PURE__ */ a(
          "div",
          {
            id: "kv-keepalive-group",
            class: `keepalive-group ${m ? "is-on" : ""}`,
            children: [
              /* @__PURE__ */ a(
                "button",
                {
                  id: "kv-keepalive-toggle-btn",
                  type: "button",
                  class: "keepalive-pill-btn",
                  title: i(e, "kvKeepaliveTip"),
                  onClick: () => void n.setTtlKeepalive({
                    enabled: !m,
                    maxCount: Math.max(1, x || 3)
                  }),
                  children: [
                    /* @__PURE__ */ a("span", { class: "keepalive-dot", "aria-hidden": "true" }),
                    /* @__PURE__ */ a("span", { children: [
                      i(e, "kvKeepaliveLabel"),
                      " (",
                      b,
                      "/",
                      x,
                      ")"
                    ] })
                  ]
                }
              ),
              /* @__PURE__ */ a(
                "button",
                {
                  id: "kv-keepalive-menu-btn",
                  type: "button",
                  class: "keepalive-action-btn",
                  "aria-expanded": t.keepaliveMenuOpen,
                  onClick: () => n.setKeepaliveMenuOpen(!t.keepaliveMenuOpen),
                  children: "▾"
                }
              ),
              t.keepaliveMenuOpen && /* @__PURE__ */ a("div", { class: "fold-menu", id: "kv-keepalive-popover", role: "menu", children: [
                /* @__PURE__ */ a("div", { class: "fold-section-title", children: i(e, "kvKeepaliveMaxTip") }),
                /* @__PURE__ */ a("div", { class: "theme-mode-row", children: [1, 3, 5, 10].map((S) => /* @__PURE__ */ a(
                  "button",
                  {
                    type: "button",
                    class: `appearance-option ${x === S ? "is-active" : ""}`,
                    onClick: () => {
                      n.setKeepaliveMenuOpen(!1), n.setTtlKeepalive({ enabled: !0, maxCount: S });
                    },
                    children: [
                      S,
                      "×"
                    ]
                  },
                  S
                )) }),
                /* @__PURE__ */ a("div", { class: "theme-mode-row", children: [
                  /* @__PURE__ */ a(
                    "button",
                    {
                      type: "button",
                      class: "appearance-option",
                      onClick: () => {
                        n.setKeepaliveMenuOpen(!1), n.setTtlKeepalive({ resetCount: !0 });
                      },
                      children: i(e, "kvKeepaliveResetTip")
                    }
                  ),
                  /* @__PURE__ */ a(
                    "button",
                    {
                      type: "button",
                      class: "appearance-option",
                      onClick: () => {
                        n.setKeepaliveMenuOpen(!1), n.setTtlKeepalive({ followGlobal: !0 });
                      },
                      children: i(e, "kvKeepaliveFollowBtn")
                    }
                  )
                ] })
              ] })
            ]
          }
        ),
        t.isPopoutWindow ? /* @__PURE__ */ a(
          "button",
          {
            id: "popout-pin-btn",
            type: "button",
            class: `toggle-chip ${t.popoutPinned ? "is-on" : ""}`,
            "aria-pressed": t.popoutPinned,
            title: i(e, t.popoutPinned ? "popoutPinOnTip" : "popoutPinOffTip"),
            onClick: () => void n.togglePopoutPin(),
            children: t.popoutPinned ? "Pinned" : "Pin"
          }
        ) : /* @__PURE__ */ a(
          "button",
          {
            id: "popout-window-btn",
            type: "button",
            class: "btn btn-sm",
            title: i(e, "popoutOpenTip"),
            onClick: () => void n.openPopoutWindow(),
            "data-popout-hide": "true",
            children: [
              /* @__PURE__ */ a(ma, {}),
              /* @__PURE__ */ a("span", { children: $ })
            ]
          }
        ),
        /* @__PURE__ */ a(
          "a",
          {
            id: "github-star-link",
            class: "btn btn-sm",
            href: "https://github.com/Oranpeel/agy-dart",
            target: "_blank",
            rel: "noopener noreferrer",
            title: i(e, "starHeaderTip"),
            "data-popout-hide": "true",
            onClick: () => void n.handleStarBannerAction("clicked"),
            children: [
              /* @__PURE__ */ a(fa, {}),
              /* @__PURE__ */ a("span", { children: i(e, "starHeaderLabel") })
            ]
          }
        ),
        /* @__PURE__ */ a("div", { class: "seg-toggle", role: "group", "aria-label": "Language", children: [
          /* @__PURE__ */ a(
            "button",
            {
              id: "lang-zh-btn",
              type: "button",
              class: `seg-btn ${e === "zh" ? "is-active" : ""}`,
              "aria-pressed": e === "zh",
              onClick: () => void n.setLocale("zh"),
              children: "中文"
            }
          ),
          /* @__PURE__ */ a(
            "button",
            {
              id: "lang-en-btn",
              type: "button",
              class: `seg-btn ${e === "en" ? "is-active" : ""}`,
              "aria-pressed": e === "en",
              onClick: () => void n.setLocale("en"),
              children: "EN"
            }
          )
        ] }),
        /* @__PURE__ */ a("div", { class: "fold-wrap", id: "appearance-menu-fold", children: [
          /* @__PURE__ */ a(
            "button",
            {
              id: "appearance-menu-btn",
              type: "button",
              class: "btn btn-sm",
              "aria-expanded": t.appearanceMenuOpen,
              "aria-label": i(e, "appearanceMenuLabel"),
              title: i(e, "appearanceMenuTip", {
                palette: i(e, gt[t.palette]),
                mode: i(e, hn[t.themeMode])
              }),
              onClick: () => n.setAppearanceMenuOpen(!t.appearanceMenuOpen),
              children: [
                /* @__PURE__ */ a(Xt, { palette: t.palette }),
                /* @__PURE__ */ a("span", { children: i(e, gt[t.palette]) })
              ]
            }
          ),
          t.appearanceMenuOpen && /* @__PURE__ */ a("div", { class: "fold-menu", id: "appearance-menu", role: "dialog", children: [
            /* @__PURE__ */ a("div", { children: [
              /* @__PURE__ */ a("div", { class: "fold-section-title", children: i(e, "appearancePaletteSection") }),
              /* @__PURE__ */ a("div", { class: "appearance-grid", children: nt.map((S) => /* @__PURE__ */ a(
                "button",
                {
                  id: `appearance-palette-${S}`,
                  type: "button",
                  class: `appearance-option ${t.palette === S ? "is-active" : ""}`,
                  "aria-pressed": t.palette === S,
                  onClick: () => void n.selectPalette(S),
                  children: [
                    /* @__PURE__ */ a("span", { class: "appearance-swatch", "aria-hidden": "true", children: /* @__PURE__ */ a(Xt, { palette: S }) }),
                    /* @__PURE__ */ a("span", { class: "appearance-option-label", children: i(e, gt[S]) }),
                    /* @__PURE__ */ a("span", { class: "appearance-option-check", "aria-hidden": "true", children: t.palette === S ? "✓" : "" })
                  ]
                },
                S
              )) })
            ] }),
            /* @__PURE__ */ a("div", { children: [
              /* @__PURE__ */ a("div", { class: "fold-section-title", children: i(e, "appearanceThemeSection") }),
              /* @__PURE__ */ a("div", { class: "theme-mode-row", children: wa.map((S) => /* @__PURE__ */ a(
                "button",
                {
                  id: `appearance-theme-${S}`,
                  type: "button",
                  class: `appearance-option ${t.themeMode === S ? "is-active" : ""}`,
                  "aria-pressed": t.themeMode === S,
                  onClick: () => void n.selectThemeMode(S),
                  children: i(e, hn[S])
                },
                S
              )) })
            ] })
          ] })
        ] })
      ] })
    ] }),
    P && /* @__PURE__ */ a(
      "div",
      {
        id: "version-update-banner",
        class: `version-update-banner ${H || t.versionUpdateError ? "is-error" : ""}`,
        role: "status",
        children: [
          /* @__PURE__ */ a("span", { children: t.versionUpdateError ? i(e, "errorPrefix", { msg: t.versionUpdateError }) : t.versionInstalledMessage ? t.versionInstalledMessage : H ? i(e, "errorPrefix", { msg: H }) : C && C.ok && "currentVersion" in C && "latestVersion" in C && L ? i(e, "versionAvailable", {
            current: C.currentVersion ?? t.version,
            latest: C.latestVersion ?? ""
          }) : i(e, "versionUpToDate", { version: t.version }) }),
          /* @__PURE__ */ a("div", { class: "card-actions", children: [
            L && !t.versionInstalledMessage && /* @__PURE__ */ a(
              "button",
              {
                id: "version-update",
                type: "button",
                class: "btn btn-sm btn-primary",
                disabled: t.versionInstalling,
                onClick: () => void n.installUpdate(),
                children: i(e, t.versionInstalling ? "versionUpdatingBtn" : "versionUpdateBtn")
              }
            ),
            C && C.ok && "releaseUrl" in C && C.releaseUrl && /* @__PURE__ */ a(
              "a",
              {
                class: "btn btn-sm",
                href: C.releaseUrl,
                target: "_blank",
                rel: "noopener noreferrer",
                children: i(e, "versionReleaseBtn")
              }
            ),
            /* @__PURE__ */ a(
              "button",
              {
                type: "button",
                class: "btn btn-sm btn-ghost",
                onClick: () => n.dismissVersionBanner(),
                children: i(e, "versionDismissBtn")
              }
            )
          ] })
        ]
      }
    ),
    /* @__PURE__ */ a("div", { class: "topbar-subrow", children: [
      /* @__PURE__ */ a(
        "nav",
        {
          ref: o,
          class: `section-jump-strip ${s ? "is-compact" : ""}`,
          "data-section-jump-strip": "true",
          "aria-label": i(e, "sectionNavTip"),
          "data-popout-hide": "true",
          children: qa.map((S) => {
            const w = t.activeSection === S.id;
            return /* @__PURE__ */ a(
              "a",
              {
                href: `#${S.id}`,
                "data-nav-target": S.id,
                class: `section-jump-chip ${w ? "is-active" : ""}`,
                "aria-current": w ? "true" : void 0,
                onClick: (F) => {
                  F.preventDefault(), n.jumpToSection(S.id);
                },
                children: [
                  /* @__PURE__ */ a("span", { class: "jump-label-full", children: i(e, S.fullKey) }),
                  /* @__PURE__ */ a("span", { class: "jump-label-short", children: i(e, S.shortKey) })
                ]
              },
              S.id
            );
          })
        }
      ),
      /* @__PURE__ */ a("div", { id: "scope-switcher-row", class: "scope-switcher-row", "data-popout-hide": "true", children: [
        /* @__PURE__ */ a("div", { class: "scope-label-group", children: [
          /* @__PURE__ */ a("span", { class: "scope-label", children: i(e, "showingStatsFor") }),
          /* @__PURE__ */ a("div", { class: "seg-toggle", role: "group", "aria-label": i(e, "showingStatsFor"), children: [
            ["conversation", "scopeConv", "scopeConvTip"],
            ["app", "scopeApp", "scopeAppTip"],
            ["lifetime", "scopeLifetime", "scopeLifetimeTip"]
          ].map(([S, w, F]) => /* @__PURE__ */ a(
            "button",
            {
              id: `scope-${S}-btn`,
              type: "button",
              class: `seg-btn ${t.scope === S ? "is-active" : ""}`,
              "aria-pressed": t.scope === S,
              title: i(e, F),
              onClick: () => void n.setScope(S),
              children: i(e, w)
            },
            S
          )) }),
          /* @__PURE__ */ a("span", { class: "scope-banner-badge", children: R })
        ] }),
        /* @__PURE__ */ a("div", { class: "freshness-bar", children: [
          /* @__PURE__ */ a(
            "span",
            {
              class: `freshness-dot ${t.disconnected ? "is-disconnected" : t.refreshing ? "is-busy" : ""}`,
              "aria-hidden": "true"
            }
          ),
          /* @__PURE__ */ a("span", { id: "last-updated-text", class: "tabular", children: U }),
          /* @__PURE__ */ a(
            "button",
            {
              id: "refresh-now-btn",
              type: "button",
              class: "btn btn-sm btn-ghost",
              disabled: t.refreshing,
              onClick: () => void n.refreshAll(!0),
              children: [
                /* @__PURE__ */ a(Et, {}),
                /* @__PURE__ */ a("span", { children: i(e, t.refreshing ? "refreshingBtn" : "refreshBtn") })
              ]
            }
          )
        ] })
      ] })
    ] })
  ] });
}
const Ga = {
  llm_low_ctx: "wdBucketLlmLow",
  llm_high_ctx: "wdBucketLlmHigh",
  llm_compact: "wdBucketLlmCompact",
  llm_multimodal_high_ctx: "wdBucketLlmMedia",
  llm_reasoning: "wdBucketLlmReasoning",
  llm_ultra_high_ctx: "wdBucketLlmUltraHigh",
  llm_reasoning_compound: "wdBucketLlmCompound",
  subagent_llm: "wdBucketSubagentLlm",
  tool_sync_cmd: "wdBucketToolCmd",
  tool_mcp_long: "wdBucketToolMcpLong",
  tool_mcp_fast: "wdBucketToolMcpFast",
  tool_read: "wdBucketToolRead",
  tool_host: "wdBucketToolHost",
  subagent_bg: "wdBucketBg"
}, Wa = {
  webhook: "rnChannelWebhook",
  telegram: "rnChannelTelegram",
  feishu: "rnChannelFeishu",
  dingtalk: "rnChannelDingtalk",
  bark: "rnChannelBark",
  ntfy: "rnChannelNtfy"
}, za = {
  stall: "rnEventStall",
  safety_monitor: "rnEventSafety",
  watermark_critical: "rnEventWatermark",
  keepalive_exhausted: "rnEventKeepalive"
};
function gn(t, n) {
  switch (n) {
    case "LLM_INFLIGHT":
      return i(t, "wdPhaseLlm");
    case "TOOL_RUNNING":
      return i(t, "wdPhaseTool");
    case "SUBAGENT_BG":
      return i(t, "wdPhaseBg");
    case "IDLE":
    default:
      return i(t, "wdPhaseIdle");
  }
}
function Va(t, n) {
  if (t.length === 0) return null;
  if (n) {
    const s = t.find((l) => l.conversationId === n);
    if (s) return s;
  }
  const e = t.find((s) => s.severity === "stalled" || s.severity === "suspect");
  if (e) return e;
  const o = t.find((s) => s.phase !== "IDLE");
  return o || (t[0] ?? null);
}
function Qa({ state: t, store: n }) {
  const { locale: e } = t, o = t.watchdog, s = o, l = t.watchdogGuardOverride ?? (o ? o.enabled : !0), f = s?.desktopNotifyEnabled !== void 0 ? s.desktopNotifyEnabled : t.watchdogDesktopNotify, u = o?.sessions ?? [], v = !t.autoFollow && t.lockedConversationId || t.island?.activeConversationId || t.stats?.sessionId || "", p = l ? Va(u, v) : null, y = p, T = !p || p.phase === "IDLE", d = p?.severity ?? "idle", m = e === "zh" ? "：" : ": ";
  let b = "badge is-ok", x = i(e, "wdSevIdle");
  l ? !T && p && (d === "stalled" ? (b = "badge is-danger", x = i(e, "wdSevStalled")) : d === "suspect" ? (b = "badge is-warn", x = i(e, "wdSevSuspect")) : d === "snoozed" ? (b = "badge is-accent", x = i(e, "wdSevSnoozed")) : (b = "badge is-ok", x = i(e, "wdSevActive"))) : (b = "badge", x = i(e, "wdSevOff"));
  const c = Math.max(0, Math.round(p?.silentSec ?? 0)), E = Math.max(0, Math.round(p?.stalledSec ?? 0)), C = Math.max(
    5,
    Math.round(p?.suspectSec ?? (E > 0 ? E * 0.6 : 60))
  ), I = E > 0 ? Math.max(0, Math.min(100, c / E * 100)) : 0, L = l && !!(p && p.phase !== "IDLE" && (d === "suspect" || d === "stalled")), H = y?.diagnosis && (e === "zh" ? y.diagnosis.labelZh : y.diagnosis.label) ? (e === "zh" ? y.diagnosis.labelZh : y.diagnosis.label) ?? "" : p ? gn(e, p.phase) : i(e, "wdDefaultCauseLabel"), U = (y?.diagnosis && (e === "zh" ? y.diagnosis.tipsZh : y.diagnosis.tips) ? (e === "zh" ? y.diagnosis.tipsZh : y.diagnosis.tips) ?? [] : [i(e, "wdDefaultTipCheck"), i(e, "wdDefaultTipCompact")]).slice(0, 2), R = l ? u.filter(
    (B) => B.conversationId !== p?.conversationId && (B.severity === "stalled" || B.severity === "suspect")
  ) : [], $ = u.filter((B) => !B.isSubagent).slice(0, 8), S = $.length >= 2 || $.length >= 1 && $.some((B) => B.conversationId !== v), w = t.remoteNotify, F = w.enabled ? w.circuitRetryInSec > 0 ? i(e, "rnStatusCircuitOpen", { s: w.circuitRetryInSec }) : w.configured ? i(e, "rnStatusOn", { ch: i(e, Wa[w.channel]) }) : i(e, "rnStatusUnconfigured") : i(e, "rnStatusOff"), te = w.enabled ? w.circuitRetryInSec > 0 || !w.configured ? "badge is-warn" : "badge is-ok" : "badge", V = w.channel, we = V !== "telegram", fe = V === "telegram" || V === "ntfy";
  return /* @__PURE__ */ a(
    "section",
    {
      id: "watchdog-card",
      "data-band": "watchdog",
      class: "card",
      "data-popout-hide": "true",
      children: [
        /* @__PURE__ */ a("div", { class: "card-head", children: [
          /* @__PURE__ */ a("div", { class: "card-title-group", children: /* @__PURE__ */ a("h2", { class: "card-title", children: i(e, "wdCardTitle") }) }),
          /* @__PURE__ */ a("div", { class: "card-actions", children: [
            /* @__PURE__ */ a(
              "button",
              {
                id: "wd-notify-btn",
                type: "button",
                class: `toggle-chip ${f ? "is-on" : ""}`,
                "data-enabled": f ? "1" : "0",
                "aria-pressed": f,
                title: i(e, "wdNotifyTip"),
                onClick: () => void n.toggleWatchdogDesktopNotify(),
                children: [
                  i(e, "wdNotifyLabel"),
                  m,
                  i(e, f ? "stateOn" : "stateOff")
                ]
              }
            ),
            /* @__PURE__ */ a(
              "button",
              {
                id: "wd-enable-btn",
                type: "button",
                class: `toggle-chip ${l ? "is-on" : ""}`,
                "data-enabled": l ? "1" : "0",
                "aria-pressed": l,
                title: i(e, "wdEnableTip"),
                onClick: () => void n.toggleWatchdogGuard(),
                children: [
                  i(e, "wdEnableLabel"),
                  m,
                  i(e, l ? "stateOn" : "stateOff")
                ]
              }
            )
          ] })
        ] }),
        /* @__PURE__ */ a("div", { class: "meta-strip", children: [
          /* @__PURE__ */ a("span", { id: "wd-severity-badge", class: b, children: x }),
          (!l || T) && /* @__PURE__ */ a("span", { id: "wd-status-hint", class: "wd-status-hint", children: l ? p?.subphase === "stopped_bg_pending" ? i(e, "wdHintIdleBg") : i(e, "wdHintIdle") : i(e, "wdHintOff") }),
          l && !T && p && /* @__PURE__ */ a(he, { children: [
            /* @__PURE__ */ a(
              "span",
              {
                id: "wd-phase-badge",
                class: `badge ${p.phase === "SUBAGENT_BG" ? "is-accent" : ""}`,
                children: gn(e, p.phase)
              }
            ),
            /* @__PURE__ */ a(
              "span",
              {
                id: "wd-bucket-badge",
                class: "badge",
                title: [p.workspaceLabel, p.convTitle, p.conversationId].filter(Boolean).join(" · "),
                children: [
                  (() => {
                    const B = y?.bucket ? Ga[y.bucket] : void 0;
                    return B ? i(e, B) : p.subphase || p.phase;
                  })(),
                  p.contextTokens > 0 ? ` · ${Math.round(p.contextTokens / 1e3)}k` : "",
                  p.isSubagent ? ` · ${i(e, "wdSubagentTag")}` : ""
                ]
              }
            ),
            p.activeTool && /* @__PURE__ */ a(
              "span",
              {
                id: "wd-tool-badge",
                class: "badge is-accent",
                title: p.activeToolSummary || p.activeTool,
                children: [
                  p.activeTool,
                  p.activeToolSummary ? `: ${p.activeToolSummary.slice(0, 42)}` : ""
                ]
              }
            )
          ] }),
          l && y?.transcriptGrowing && /* @__PURE__ */ a("span", { id: "wd-meta-extra", class: "badge is-ok", children: i(e, "wdTranscriptGrowing") }),
          l && !y?.transcriptGrowing && (s?.sleepGuard?.triggeredCount ?? 0) > 0 && /* @__PURE__ */ a("span", { id: "wd-meta-extra", class: "badge is-accent", children: i(e, "wdSleepGuardTag") })
        ] }),
        l && !T && E > 0 && /* @__PURE__ */ a("div", { id: "wd-timer-row", class: "kv-ttl-box", children: [
          /* @__PURE__ */ a("div", { class: "kv-ttl-head", children: [
            /* @__PURE__ */ a("span", { id: "wd-timer-label", children: i(e, "wdSilenceLabel") }),
            /* @__PURE__ */ a(
              "span",
              {
                id: "wd-timer-text",
                class: `tabular ${d === "stalled" ? "val-danger" : d === "suspect" ? "val-warn" : "val-ok"}`,
                children: i(e, "wdTimerFmt", {
                  silent: X(c),
                  thresh: X(E),
                  warn: X(C)
                })
              }
            )
          ] }),
          /* @__PURE__ */ a("div", { id: "wd-bar-track", class: "kv-ttl-track", children: /* @__PURE__ */ a(
            "div",
            {
              id: "wd-bar-fill",
              class: `kv-ttl-fill ${d === "stalled" ? "is-cold" : d === "suspect" ? "is-warn" : ""}`,
              style: { width: `${I.toFixed(1)}%` }
            }
          ) })
        ] }),
        L && p && /* @__PURE__ */ a(
          "div",
          {
            id: "wd-rescue-box",
            class: `wd-rescue-box ${d === "stalled" ? "is-stalled" : ""}`,
            children: [
              /* @__PURE__ */ a("div", { id: "wd-cause-title", class: "wd-cause-title", children: [
                d === "stalled" ? "!" : "~",
                " ",
                H
              ] }),
              /* @__PURE__ */ a("ol", { id: "wd-tips-list", class: "wd-tips-list", children: U.map((B, O) => /* @__PURE__ */ a("li", { children: B }, O)) }),
              /* @__PURE__ */ a("div", { class: "wd-actions-row", children: [
                /* @__PURE__ */ a(
                  "button",
                  {
                    id: "wd-copy-rescue-btn",
                    type: "button",
                    class: "btn btn-primary btn-sm",
                    onClick: () => void n.copyWatchdogRescueBrief(),
                    children: t.watchdogCopyStatus === "copied" ? i(e, "copiedBtn") : t.watchdogCopyStatus === "error" ? i(e, "copyFailedBtn") : i(e, "wdCopyRescueBtn")
                  }
                ),
                /* @__PURE__ */ a(
                  "button",
                  {
                    id: "wd-open-rescue-btn",
                    type: "button",
                    class: "btn btn-sm",
                    onClick: () => void n.openWatchdogRescueDrawer(),
                    children: i(e, "wdViewBriefBtn")
                  }
                ),
                /* @__PURE__ */ a(
                  "button",
                  {
                    id: "wd-snooze-btn",
                    type: "button",
                    class: "btn btn-ghost btn-sm",
                    onClick: () => void n.snoozeWatchdog(p.conversationId),
                    children: i(e, "wdSnoozeBtn")
                  }
                ),
                /* @__PURE__ */ a(
                  "button",
                  {
                    id: "wd-clear-btn",
                    type: "button",
                    class: "btn btn-ghost btn-sm",
                    onClick: () => void n.markWatchdogIdle(p.conversationId),
                    children: i(e, "wdMarkIdleBtn")
                  }
                )
              ] })
            ]
          }
        ),
        R.length > 0 && /* @__PURE__ */ a("div", { id: "wd-other-alerts", class: "wd-other-alerts", children: [
          /* @__PURE__ */ a("span", { children: i(e, "wdOtherAlertPrefix") }),
          R.map((B) => {
            const O = [B.workspaceLabel, B.convTitle].filter(Boolean).join(" · ") || B.conversationId.slice(0, 8), ne = i(e, B.severity === "stalled" ? "wdSevStalled" : "wdSevSuspect");
            return /* @__PURE__ */ a(
              "button",
              {
                type: "button",
                class: `badge ${B.severity === "stalled" ? "is-danger" : "is-warn"}`,
                title: B.conversationId,
                onClick: () => void n.selectWatchdogSession(B.conversationId),
                children: [
                  O,
                  ": ",
                  ne,
                  " ",
                  X(B.silentSec)
                ]
              },
              B.conversationId
            );
          })
        ] }),
        S && /* @__PURE__ */ a("div", { id: "wd-session-switcher", class: "wd-session-switcher", children: [
          /* @__PURE__ */ a("span", { children: i(e, "wdSessionsPrefix") }),
          $.map((B) => {
            const O = B.conversationId === v, ne = [B.workspaceLabel, B.convTitle].filter(Boolean).join(" · ") || B.conversationId.slice(0, 8), g = B.contextTokens >= 1e3 ? ` · ${Math.round(B.contextTokens / 1e3)}k` : "", de = B.severity === "stalled" ? "is-danger" : B.severity === "suspect" ? "is-warn" : B.phase !== "IDLE" ? "is-info" : "";
            return /* @__PURE__ */ a(
              "button",
              {
                type: "button",
                class: `wd-session-pill ${de} ${O ? "is-current" : ""}`,
                "aria-current": O ? "true" : void 0,
                title: i(e, O ? "wdCurrentSessionTip" : "wdJumpTip", {
                  id: B.conversationId
                }),
                onClick: () => void n.selectWatchdogSession(B.conversationId),
                children: /* @__PURE__ */ a("span", { class: "truncate", children: [
                  ne,
                  g
                ] })
              },
              B.conversationId
            );
          })
        ] }),
        /* @__PURE__ */ a("details", { id: "remote-notify-details", class: "rn-details", children: [
          /* @__PURE__ */ a("summary", { class: "rn-summary", children: [
            /* @__PURE__ */ a("span", { class: "rn-summary-left", children: [
              /* @__PURE__ */ a("svg", { class: "accordion-chevron", fill: "none", viewBox: "0 0 24 24", stroke: "currentColor", "stroke-width": "2", "aria-hidden": "true", children: /* @__PURE__ */ a("path", { "stroke-linecap": "round", "stroke-linejoin": "round", d: "M9 5l7 7-7 7" }) }),
              /* @__PURE__ */ a("span", { class: "rn-title", children: i(e, "rnDetailsTitle") })
            ] }),
            /* @__PURE__ */ a("span", { class: "rn-summary-right", children: [
              w.envLocked && /* @__PURE__ */ a("span", { id: "rn-override-badge", class: "badge is-warn", children: i(e, "rnEnvLockedBadge") }),
              /* @__PURE__ */ a("span", { id: "rn-status-pill", class: te, children: F })
            ] })
          ] }),
          /* @__PURE__ */ a("div", { class: "rn-body", children: [
            /* @__PURE__ */ a("div", { class: "rn-row", children: [
              /* @__PURE__ */ a(
                "button",
                {
                  id: "rn-enable-btn",
                  type: "button",
                  class: `toggle-chip ${w.enabled ? "is-on" : ""}`,
                  "data-enabled": w.enabled ? "1" : "0",
                  "aria-pressed": w.enabled,
                  disabled: w.envLocked,
                  onClick: () => n.toggleRemoteNotifyEnabled(),
                  children: [
                    i(e, "rnEnableLabel"),
                    m,
                    i(e, w.enabled ? "stateOn" : "stateOff")
                  ]
                }
              ),
              /* @__PURE__ */ a("label", { class: "rn-inline-field", children: [
                /* @__PURE__ */ a("span", { class: "rn-field-label", children: i(e, "rnChannelLabel") }),
                /* @__PURE__ */ a(
                  "select",
                  {
                    id: "rn-channel-select",
                    class: "cutoff-select",
                    value: w.channel,
                    disabled: w.envLocked,
                    onChange: (B) => n.setRemoteNotifyChannel(
                      B.target.value
                    ),
                    children: [
                      /* @__PURE__ */ a("option", { value: "webhook", children: i(e, "rnChannelWebhook") }),
                      /* @__PURE__ */ a("option", { value: "telegram", children: i(e, "rnChannelTelegram") }),
                      /* @__PURE__ */ a("option", { value: "feishu", children: i(e, "rnChannelFeishu") }),
                      /* @__PURE__ */ a("option", { value: "dingtalk", children: i(e, "rnChannelDingtalk") }),
                      /* @__PURE__ */ a("option", { value: "bark", children: i(e, "rnChannelBark") }),
                      /* @__PURE__ */ a("option", { value: "ntfy", children: i(e, "rnChannelNtfy") })
                    ]
                  }
                )
              ] }),
              /* @__PURE__ */ a("label", { class: "rn-inline-field", children: [
                /* @__PURE__ */ a("span", { class: "rn-field-label", children: i(e, "rnCooldownLabel") }),
                /* @__PURE__ */ a(
                  "input",
                  {
                    id: "rn-cooldown-input",
                    type: "number",
                    min: 30,
                    max: 3600,
                    step: 10,
                    class: "cutoff-num-input rn-num-input",
                    value: String(w.cooldownSec),
                    disabled: w.envLocked,
                    onInput: (B) => n.setRemoteNotifyCooldown(Number(B.target.value || 300))
                  }
                )
              ] })
            ] }),
            we && /* @__PURE__ */ a("div", { id: "rn-url-row", class: "rn-field-block", children: [
              /* @__PURE__ */ a("div", { class: "rn-field-head", children: [
                /* @__PURE__ */ a("label", { for: "rn-url-input", id: "rn-url-label", class: "rn-field-label", children: i(e, V === "bark" || V === "ntfy" ? "rnUrlServerLabel" : "rnUrlLabel") }),
                /* @__PURE__ */ a("span", { class: "rn-field-head-right", children: [
                  w.urlHint && /* @__PURE__ */ a("span", { id: "rn-url-hint", class: "rn-saved-hint", children: w.urlHint }),
                  w.urlHint && !w.envLocked && /* @__PURE__ */ a(
                    "button",
                    {
                      id: "rn-url-clear-btn",
                      type: "button",
                      class: "btn btn-ghost btn-xs",
                      onClick: () => n.clearRemoteNotifyUrl(),
                      children: i(e, "rnClearBtn")
                    }
                  )
                ] })
              ] }),
              /* @__PURE__ */ a(
                "input",
                {
                  id: "rn-url-input",
                  type: "url",
                  autocomplete: "off",
                  spellcheck: !1,
                  class: "text-input rn-input",
                  placeholder: i(
                    e,
                    V === "bark" ? "rnUrlBarkPlaceholder" : V === "ntfy" ? "rnUrlNtfyPlaceholder" : "rnUrlPlaceholder"
                  ),
                  value: w.urlInput,
                  disabled: w.envLocked,
                  onInput: (B) => n.setRemoteNotifyField("urlInput", B.target.value)
                }
              )
            ] }),
            /* @__PURE__ */ a("div", { id: "rn-token-row", class: "rn-field-block", children: [
              /* @__PURE__ */ a("div", { class: "rn-field-head", children: [
                /* @__PURE__ */ a("label", { for: "rn-token-input", id: "rn-token-label", class: "rn-field-label", children: i(
                  e,
                  V === "telegram" ? "rnTokenBotLabel" : V === "bark" ? "rnTokenBarkLabel" : V === "ntfy" ? "rnTokenBearerLabel" : "rnTokenSecretLabel"
                ) }),
                /* @__PURE__ */ a("span", { class: "rn-field-head-right", children: [
                  w.hasToken && /* @__PURE__ */ a("span", { id: "rn-token-saved", class: "rn-saved-hint", children: i(e, "rnTokenSavedHint") }),
                  w.hasToken && !w.envLocked && /* @__PURE__ */ a(
                    "button",
                    {
                      id: "rn-token-clear-btn",
                      type: "button",
                      class: "btn btn-ghost btn-xs",
                      onClick: () => n.clearRemoteNotifyToken(),
                      children: i(e, "rnClearBtn")
                    }
                  )
                ] })
              ] }),
              /* @__PURE__ */ a(
                "input",
                {
                  id: "rn-token-input",
                  type: "password",
                  autocomplete: "off",
                  spellcheck: !1,
                  class: "text-input rn-input",
                  placeholder: i(e, "rnTokenPlaceholder"),
                  value: w.tokenInput,
                  disabled: w.envLocked,
                  onInput: (B) => n.setRemoteNotifyField("tokenInput", B.target.value)
                }
              )
            ] }),
            fe && /* @__PURE__ */ a("div", { id: "rn-target-row", class: "rn-field-block", children: [
              /* @__PURE__ */ a("div", { class: "rn-field-head", children: [
                /* @__PURE__ */ a("label", { for: "rn-target-input", id: "rn-target-label", class: "rn-field-label", children: i(e, V === "ntfy" ? "rnTargetTopicLabel" : "rnTargetChatLabel") }),
                w.targetHint && /* @__PURE__ */ a("span", { id: "rn-target-hint", class: "rn-saved-hint", children: w.targetHint })
              ] }),
              /* @__PURE__ */ a(
                "input",
                {
                  id: "rn-target-input",
                  type: "text",
                  autocomplete: "off",
                  spellcheck: !1,
                  class: "text-input rn-input",
                  placeholder: i(
                    e,
                    V === "ntfy" ? "rnTargetTopicPlaceholder" : "rnTargetChatPlaceholder"
                  ),
                  value: w.targetInput,
                  disabled: w.envLocked,
                  onInput: (B) => n.setRemoteNotifyField("targetInput", B.target.value)
                }
              )
            ] }),
            /* @__PURE__ */ a("div", { class: "rn-field-block", children: [
              /* @__PURE__ */ a("span", { class: "rn-field-label", children: i(e, "rnEventsLabel") }),
              /* @__PURE__ */ a("div", { class: "chip-group", children: wt.map((B) => {
                const O = w.events.includes(B);
                return /* @__PURE__ */ a(
                  "button",
                  {
                    id: `rn-ev-${B}`,
                    type: "button",
                    class: `toggle-chip ${O ? "is-on" : ""}`,
                    "data-enabled": O ? "1" : "0",
                    "aria-pressed": O,
                    disabled: w.envLocked,
                    onClick: () => n.toggleRemoteNotifyEvent(B),
                    children: [
                      /* @__PURE__ */ a("span", { class: "toggle-chip-dot", "aria-hidden": "true" }),
                      /* @__PURE__ */ a("span", { children: i(e, za[B]) })
                    ]
                  },
                  B
                );
              }) })
            ] }),
            /* @__PURE__ */ a("div", { class: "rn-actions-row", children: [
              /* @__PURE__ */ a(
                "button",
                {
                  id: "rn-save-btn",
                  type: "button",
                  class: "btn btn-primary btn-sm",
                  disabled: w.envLocked || w.saving,
                  onClick: () => void n.saveRemoteNotify(),
                  children: i(e, "rnSaveBtn")
                }
              ),
              /* @__PURE__ */ a(
                "button",
                {
                  id: "rn-test-btn",
                  type: "button",
                  class: "btn btn-sm",
                  disabled: w.testing,
                  onClick: () => void n.testRemoteNotify(),
                  children: i(e, w.testing ? "rnTestingBtn" : "rnTestBtn")
                }
              )
            ] }),
            w.statusMsg && /* @__PURE__ */ a(
              "div",
              {
                id: "rn-status-msg",
                class: `rn-status-msg ${w.statusKind === "ok" ? "is-ok" : w.statusKind === "err" ? "is-err" : ""}`,
                role: "status",
                children: w.statusMsg
              }
            ),
            /* @__PURE__ */ a("div", { class: "footnote", children: i(e, "rnPrivacyHint") })
          ] })
        ] })
      ]
    }
  );
}
const ja = [
  "kv-cache-card",
  "safety-audit-card",
  "watchdog-card",
  "savings-breakdown-card",
  "search-inspector-card",
  "exempt-accordion",
  "gates-health-accordion"
];
function Ya({ store: t }) {
  const [n, e] = xt(() => t.getState());
  return We(() => (e(t.getState()), t.subscribe(() => {
    e(t.getState());
  })), [t]), We(() => {
    const o = (l) => {
      l.key === "Escape" && (t.setAppearanceMenuOpen(!1), t.setUpdateSourceMenuOpen(!1), t.setKeepaliveMenuOpen(!1));
    }, s = (l) => {
      const f = l.target;
      f && (f.closest("#appearance-menu-fold") || t.setAppearanceMenuOpen(!1), f.closest("#update-source-fold") || t.setUpdateSourceMenuOpen(!1), f.closest("#kv-keepalive-group") || t.setKeepaliveMenuOpen(!1));
    };
    return document.addEventListener("keydown", o), document.addEventListener("click", s), () => {
      document.removeEventListener("keydown", o), document.removeEventListener("click", s);
    };
  }, [t]), We(() => {
    if (typeof IntersectionObserver > "u") return;
    const o = new IntersectionObserver(
      (s) => {
        for (const l of s)
          if (l.isIntersecting && l.target.id) {
            t.setActiveSection(l.target.id);
            break;
          }
      },
      { rootMargin: "-20% 0px -65% 0px", threshold: 0.01 }
    );
    for (const s of ja) {
      const l = document.getElementById(s);
      l && o.observe(l);
    }
    return () => o.disconnect();
  }, [t]), /* @__PURE__ */ a("div", { class: "shell", children: [
    /* @__PURE__ */ a(da, { state: n, store: t }),
    /* @__PURE__ */ a(Ua, { state: n, store: t }),
    /* @__PURE__ */ a("main", { class: "main-bands", children: [
      /* @__PURE__ */ a(ga, { state: n, store: t }),
      /* @__PURE__ */ a($a, { state: n, store: t }),
      /* @__PURE__ */ a(va, { state: n, store: t }),
      /* @__PURE__ */ a(Qa, { state: n, store: t }),
      /* @__PURE__ */ a(ya, { state: n }),
      /* @__PURE__ */ a(ba, { state: n, store: t }),
      /* @__PURE__ */ a(la, { state: n, store: t }),
      /* @__PURE__ */ a(pa, { state: n, store: t })
    ] })
  ] });
}
function Ja(t) {
  const n = new En();
  window.apiFetch = n.raw.bind(n);
  const e = Ka({ api: n });
  return Vn(/* @__PURE__ */ a(Ya, { store: e }), t), e.start(), e;
}
if (typeof document < "u") {
  const t = document.getElementById("app");
  t && Ja(t);
}
export {
  Ja as mountDashboard
};
