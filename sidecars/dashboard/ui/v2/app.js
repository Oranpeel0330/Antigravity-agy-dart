var be, B, kt, j, je, bt, Tt, Be, de, ae, wt, Ne, Fe, Re, me = {}, ge = [], Dt = /acit|ex(?:s|g|n|p|$)|rph|grid|ows|mnc|ntw|ine[ch]|zoo|^ord|itera/i, Te = Array.isArray;
function V(t, e) {
  for (var a in e) t[a] = e[a];
  return t;
}
function Ke(t) {
  t && t.parentNode && t.parentNode.removeChild(t);
}
function qt(t, e, a) {
  var o, l, r, d = {};
  for (r in e) r == "key" ? o = e[r] : r == "ref" ? l = e[r] : d[r] = e[r];
  if (arguments.length > 2 && (d.children = arguments.length > 3 ? be.call(arguments, 2) : a), typeof t == "function" && t.defaultProps != null) for (r in t.defaultProps) d[r] === void 0 && (d[r] = t.defaultProps[r]);
  return ue(t, d, o, l, null);
}
function ue(t, e, a, o, l) {
  var r = { type: t, props: e, key: a, ref: o, __k: null, __: null, __b: 0, __e: null, __c: null, constructor: void 0, __v: l ?? ++kt, __i: -1, __u: 0 };
  return l == null && B.vnode != null && B.vnode(r), r;
}
function X(t) {
  return t.children;
}
function pe(t, e) {
  this.props = t, this.context = e;
}
function Q(t, e) {
  if (e == null) return t.__ ? Q(t.__, t.__i + 1) : null;
  for (var a; e < t.__k.length; e++) if ((a = t.__k[e]) != null && a.__e != null) return a.__e;
  return typeof t.type == "function" ? Q(t) : null;
}
function Gt(t) {
  if (t.__P && t.__d) {
    var e = t.__v, a = e.__e, o = [], l = [], r = V({}, e);
    r.__v = e.__v + 1, B.vnode && B.vnode(r), $e(t.__P, r, e, t.__n, t.__P.namespaceURI, 32 & e.__u ? [a] : null, o, a ?? Q(e), !!(32 & e.__u), l), r.__v = e.__v, r.__.__k[r.__i] = r, Mt(o, r, l), e.__e = e.__ = null, r.__e != a && Ct(r);
  }
}
function Ct(t) {
  if ((t = t.__) != null && t.__c != null) return t.__e = t.__c.base = null, t.__k.some(function(e) {
    if (e != null && e.__e != null) return t.__e = t.__c.base = e.__e;
  }), Ct(t);
}
function Ye(t) {
  (!t.__d && (t.__d = !0) && j.push(t) && !ye.__r++ || je != B.debounceRendering) && ((je = B.debounceRendering) || bt)(ye);
}
function ye() {
  try {
    for (var t, e = 1; j.length; ) j.length > e && j.sort(Tt), t = j.shift(), e = j.length, Gt(t);
  } finally {
    j.length = ye.__r = 0;
  }
}
function St(t, e, a, o, l, r, d, p, f, u, v) {
  var b, s, h, k, S, w, C = o && o.__k || ge, _ = e.length;
  for (f = Wt(a, e, C, f, _), b = 0; b < _; b++) (h = a.__k[b]) != null && (s = h.__i != -1 && C[h.__i] || me, h.__i = b, w = $e(t, h, s, l, r, d, p, f, u, v), k = h.__e, h.ref && s.ref != h.ref && (s.ref && De(s.ref, null, h), v.push(h.ref, h.__c || k, h)), S == null && k != null && (S = k), 4 & h.__u ? (f = Et(h, f, t), s.__e && (s.__e = null)) : typeof h.type == "function" && w !== void 0 ? f = w : k && (f = k.nextSibling), h.__u &= -7);
  return a.__e = S, f;
}
function Wt(t, e, a, o, l) {
  var r, d, p, f, u, v = a.length, b = v, s = 0;
  for (t.__k = new Array(l), r = 0; r < l; r++) (d = e[r]) != null && typeof d != "boolean" && typeof d != "function" ? (typeof d == "string" || typeof d == "number" || typeof d == "bigint" || d.constructor == String ? d = t.__k[r] = ue(null, d, null, null, null) : Te(d) ? d = t.__k[r] = ue(X, { children: d }, null, null, null) : d.constructor === void 0 && d.__b > 0 ? d = t.__k[r] = ue(d.type, d.props, d.key, d.ref ? d.ref : null, d.__v) : t.__k[r] = d, f = r + s, d.__ = t, d.__b = t.__b + 1, p = null, (u = d.__i = Ut(d, a, f, b)) != -1 && (b--, (p = a[u]) && (p.__u |= 2)), p == null || p.__v == null ? (u == -1 && (l > v ? s-- : l < v && s++), typeof d.type != "function" && (d.__u |= 4)) : u != f && (u == f - 1 ? s-- : u == f + 1 ? s++ : (u > f ? s-- : s++, d.__u |= 4))) : t.__k[r] = null;
  if (b) for (r = 0; r < v; r++) (p = a[r]) != null && (2 & p.__u) == 0 && (p.__e == o && (o = Q(p)), xt(p, p));
  return o;
}
function Et(t, e, a) {
  var o, l;
  if (typeof t.type == "function") {
    for (o = t.__k, l = 0; o && l < o.length; l++) o[l] && (o[l].__ = t, e = Et(o[l], e, a));
    return e;
  }
  t.__e != e && (e && t.type && !e.parentNode && (e = Q(t)), e = a.insertBefore(t.__e, e || null));
  do
    e = e && e.nextSibling;
  while (e != null && e.nodeType == 8);
  return e;
}
function Ut(t, e, a, o) {
  var l, r, d, p = t.key, f = t.type, u = e[a], v = u != null && (2 & u.__u) == 0;
  if (u === null && p == null || v && p == u.key && f == u.type) return a;
  if (o > (v ? 1 : 0)) {
    for (l = a - 1, r = a + 1; l >= 0 || r < e.length; ) if ((u = e[d = l >= 0 ? l-- : r++]) != null && (2 & u.__u) == 0 && p == u.key && f == u.type) return d;
  }
  return -1;
}
function Je(t, e, a) {
  e[0] == "-" ? t.setProperty(e, a ?? "") : t[e] = a == null ? "" : typeof a != "number" || Dt.test(e) ? a : a + "px";
}
function le(t, e, a, o, l) {
  var r, d;
  e: if (e == "style") if (typeof a == "string") t.style.cssText = a;
  else {
    if (typeof o == "string" && (t.style.cssText = o = ""), o) for (e in o) a && e in a || Je(t.style, e, "");
    if (a) for (e in a) o && a[e] == o[e] || Je(t.style, e, a[e]);
  }
  else if (e[0] == "o" && e[1] == "n") r = e != (e = e.replace(wt, "$1")), d = e.toLowerCase(), e = d in t || e == "onFocusOut" || e == "onFocusIn" ? d.slice(2) : e.slice(2), t.l || (t.l = {}), t.l[e + r] = a, a ? o ? a[ae] = o[ae] : (a[ae] = Ne, t.addEventListener(e, r ? Re : Fe, r)) : t.removeEventListener(e, r ? Re : Fe, r);
  else {
    if (l == "http://www.w3.org/2000/svg") e = e.replace(/xlink(H|:h)/, "h").replace(/sName$/, "s");
    else if (e != "width" && e != "height" && e != "href" && e != "list" && e != "form" && e != "tabIndex" && e != "download" && e != "rowSpan" && e != "colSpan" && e != "role" && e != "popover" && e in t) try {
      t[e] = a ?? "";
      break e;
    } catch {
    }
    typeof a == "function" || (a == null || a === !1 && e[4] != "-" ? t.removeAttribute(e) : t.setAttribute(e, e == "popover" && a == 1 ? "" : a));
  }
}
function Ze(t) {
  return function(e) {
    if (this.l) {
      var a = this.l[e.type + t];
      if (e[de] == null) e[de] = Ne++;
      else if (e[de] < a[ae]) return;
      return a(B.event ? B.event(e) : e);
    }
  };
}
function $e(t, e, a, o, l, r, d, p, f, u) {
  var v, b, s, h, k, S, w, C, _, m, E, P, A, $, x, K, y = e.type;
  if (e.constructor !== void 0) return null;
  128 & a.__u && (f = !!(32 & a.__u), r = [p = e.__e = a.__e]), (v = B.__b) && v(e);
  e: if (typeof y == "function") {
    b = d.length;
    try {
      if (_ = e.props, m = y.prototype && y.prototype.render, E = (v = y.contextType) && o[v.__c], P = v ? E ? E.props.value : v.__ : o, a.__c ? C = (s = e.__c = a.__c).__ = s.__E : (m ? e.__c = s = new y(_, P) : (e.__c = s = new pe(_, P), s.constructor = y, s.render = zt), E && E.sub(s), s.state || (s.state = {}), s.__n = o, h = s.__d = !0, s.__h = [], s._sb = []), m && s.__s == null && (s.__s = s.state), m && y.getDerivedStateFromProps != null && (s.__s == s.state && (s.__s = V({}, s.__s)), V(s.__s, y.getDerivedStateFromProps(_, s.__s))), k = s.props, S = s.state, s.__v = e, h) m && y.getDerivedStateFromProps == null && s.componentWillMount != null && s.componentWillMount(), m && s.componentDidMount != null && s.__h.push(s.componentDidMount);
      else {
        if (m && y.getDerivedStateFromProps == null && _ !== k && s.componentWillReceiveProps != null && s.componentWillReceiveProps(_, P), e.__v == a.__v || !s.__e && s.shouldComponentUpdate != null && s.shouldComponentUpdate(_, s.__s, P) === !1) {
          e.__v != a.__v && (s.props = _, s.state = s.__s, s.__d = !1), e.__e = a.__e, e.__k = a.__k, e.__k.some(function(L) {
            L && (L.__ = e);
          }), ge.push.apply(s.__h, s._sb), s._sb = [], s.__h.length && d.push(s), p = Q(a);
          break e;
        }
        s.componentWillUpdate != null && s.componentWillUpdate(_, s.__s, P), m && s.componentDidUpdate != null && s.__h.push(function() {
          s.componentDidUpdate(k, S, w);
        });
      }
      if (s.context = P, s.props = _, s.__P = t, s.__e = !1, A = B.__r, $ = 0, m) s.state = s.__s, s.__d = !1, A && A(e), v = s.render(s.props, s.state, s.context), ge.push.apply(s.__h, s._sb), s._sb = [];
      else do
        s.__d = !1, A && A(e), v = s.render(s.props, s.state, s.context), s.state = s.__s;
      while (s.__d && ++$ < 25);
      s.state = s.__s, s.getChildContext != null && (o = V(V({}, o), s.getChildContext())), m && !h && s.getSnapshotBeforeUpdate != null && (w = s.getSnapshotBeforeUpdate(k, S)), x = v != null && v.type === X && v.key == null ? At(v.props.children) : v, p = St(t, Te(x) ? x : [x], e, a, o, l, r, d, p, f, u), s.base = e.__e, e.__u &= -161, s.__h.length && d.push(s), C && (s.__E = s.__ = null);
    } catch (L) {
      if (d.length = b, e.__v = null, f || r != null) {
        if (L.then) {
          for (e.__u |= f ? 160 : 128; p && p.nodeType == 8 && p.nextSibling; ) p = p.nextSibling;
          r != null && (r[r.indexOf(p)] = null), e.__e = p;
        } else if (r != null) for (K = r.length; K--; ) Ke(r[K]);
      } else e.__e = a.__e;
      e.__k == null && (e.__k = a.__k || []), L.then || Bt(e), B.__e(L, e, a);
    }
  } else r == null && e.__v == a.__v ? (e.__k = a.__k, e.__e = a.__e) : p = e.__e = Vt(a.__e, e, a, o, l, r, d, f, u);
  return (v = B.diffed) && v(e), 128 & e.__u ? void 0 : p;
}
function Bt(t) {
  t && (t.__c && (t.__c.__e = !0), t.__k && t.__k.some(Bt));
}
function Mt(t, e, a) {
  for (var o = 0; o < a.length; o++) De(a[o], a[++o], a[++o]);
  B.__c && B.__c(e, t), t.some(function(l) {
    try {
      t = l.__h, l.__h = [], t.some(function(r) {
        r.call(l);
      });
    } catch (r) {
      B.__e(r, l.__v);
    }
  });
}
function At(t) {
  return typeof t != "object" || t == null || t.__b > 0 ? t : Te(t) ? t.map(At) : t.constructor !== void 0 ? null : V({}, t);
}
function Vt(t, e, a, o, l, r, d, p, f) {
  var u, v, b, s, h, k, S, w = a.props || me, C = e.props, _ = e.type;
  if (_ == "svg" ? l = "http://www.w3.org/2000/svg" : _ == "math" ? l = "http://www.w3.org/1998/Math/MathML" : l || (l = "http://www.w3.org/1999/xhtml"), r != null) {
    for (u = 0; u < r.length; u++) if ((h = r[u]) && "setAttribute" in h == !!_ && (_ ? h.localName == _ : h.nodeType == 3)) {
      t = h, r[u] = null;
      break;
    }
  }
  if (t == null) {
    if (_ == null) return document.createTextNode(C);
    t = document.createElementNS(l, _, C.is && C), p && (B.__m && B.__m(e, r), p = !1), r = null;
  }
  if (_ == null) w === C || p && t.data == C || (t.data = C);
  else {
    if (r = _ == "textarea" && C.defaultValue != null ? null : r && be.call(t.childNodes), !p && r != null) for (w = {}, u = 0; u < t.attributes.length; u++) w[(h = t.attributes[u]).name] = h.value;
    for (u in w) h = w[u], u == "dangerouslySetInnerHTML" ? b = h : u == "children" || u in C || u == "value" && "defaultValue" in C || u == "checked" && "defaultChecked" in C || le(t, u, null, h, l);
    for (u in C) h = C[u], u == "children" ? s = h : u == "dangerouslySetInnerHTML" ? v = h : u == "value" ? k = h : u == "checked" ? S = h : p && typeof h != "function" || w[u] === h || le(t, u, h, w[u], l);
    if (v) p || b && (v.__html == b.__html || v.__html == t.innerHTML) || (t.innerHTML = v.__html), e.__k = [];
    else if (b && (t.innerHTML = ""), St(e.type == "template" ? t.content : t, Te(s) ? s : [s], e, a, o, _ == "foreignObject" ? "http://www.w3.org/1999/xhtml" : l, r, d, r ? r[0] : a.__k && Q(a, 0), p, f), r != null) for (u = r.length; u--; ) Ke(r[u]);
    p && _ != "textarea" || (u = "value", _ == "progress" && k == null ? t.removeAttribute("value") : k != null && (k !== t[u] || _ == "progress" && !k || _ == "option" && k != w[u]) && le(t, u, k, w[u], l), u = "checked", S != null && S != t[u] && le(t, u, S, w[u], l));
  }
  return t;
}
function De(t, e, a) {
  try {
    if (typeof t == "function") {
      var o = typeof t.__u == "function";
      o && t.__u(), o && e == null || (t.__u = t(e));
    } else t.current = e;
  } catch (l) {
    B.__e(l, a);
  }
}
function xt(t, e, a) {
  var o, l;
  if (B.unmount && B.unmount(t), (o = t.ref) && (o.current && o.current != t.__e || De(o, null, e)), (o = t.__c) != null) {
    if (o.componentWillUnmount) try {
      o.componentWillUnmount();
    } catch (r) {
      B.__e(r, e);
    }
    o.base = o.__P = o.__n = null;
  }
  if (o = t.__k) for (l = 0; l < o.length; l++) o[l] && xt(o[l], e, a || typeof t.type != "function");
  a || Ke(t.__e), t.__c = t.__ = t.__e = void 0;
}
function zt(t, e, a) {
  return this.constructor(t, a);
}
function jt(t, e, a) {
  var o, l, r, d;
  e == document && (e = document.documentElement), B.__ && B.__(t, e), l = (o = !1) ? null : e.__k, r = [], d = [], $e(e, t = e.__k = qt(X, null, [t]), l || me, me, e.namespaceURI, l ? null : e.firstChild ? be.call(e.childNodes) : null, r, l ? l.__e : e.firstChild, o, d), Mt(r, t, d), t.props.children = null;
}
be = ge.slice, B = { __e: function(t, e, a, o) {
  for (var l, r, d; e = e.__; ) if ((l = e.__c) && !l.__) try {
    if ((r = l.constructor) && r.getDerivedStateFromError != null && (l.setState(r.getDerivedStateFromError(t)), d = l.__d), l.componentDidCatch != null && (l.componentDidCatch(t, o || {}), d = l.__d), d) return l.__E = l;
  } catch (p) {
    t = p;
  }
  throw t;
} }, kt = 0, pe.prototype.setState = function(t, e) {
  var a;
  a = this.__s != null && this.__s != this.state ? this.__s : this.__s = V({}, this.state), typeof t == "function" && (t = t(V({}, a), this.props)), t && V(a, t), t != null && this.__v && (e && this._sb.push(e), Ye(this));
}, pe.prototype.forceUpdate = function(t) {
  this.__v && (this.__e = !0, t && this.__h.push(t), Ye(this));
}, pe.prototype.render = X, j = [], bt = typeof Promise == "function" ? Promise.prototype.then.bind(Promise.resolve()) : setTimeout, Tt = function(t, e) {
  return t.__v.__b - e.__v.__b;
}, ye.__r = 0, Be = Math.random().toString(8), de = "__d" + Be, ae = "__a" + Be, wt = /(PointerCapture)$|Capture$/i, Ne = 0, Fe = Ze(!1), Re = Ze(!0);
var Yt = 0;
function n(t, e, a, o, l, r) {
  e || (e = {});
  var d, p, f = e;
  if ("ref" in f) for (p in f = {}, e) p == "ref" ? d = e[p] : f[p] = e[p];
  var u = { type: t, props: f, key: a, ref: d, __k: null, __: null, __b: 0, __e: null, __c: null, constructor: void 0, __v: --Yt, __i: -1, __u: 0, __source: l, __self: r };
  if (typeof t == "function" && (d = t.defaultProps)) for (p in d) f[p] === void 0 && (f[p] = d[p]);
  return B.vnode && B.vnode(u), u;
}
class Jt extends Error {
  constructor(e, a, o, l) {
    super(o), this.name = "ApiClientError", this.status = e, this.path = a, this.body = l;
  }
}
class Lt {
  constructor(e = {}) {
    this.locationSearch = e.locationSearch, this.doc = e.doc !== void 0 ? e.doc : typeof document < "u" ? document : null, this.explicitSidecarFetch = e.sidecarFetch, this.explicitFetchImpl = e.fetchImpl, this.pollIntervalMs = e.pollIntervalMs ?? 1500;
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
  async raw(e, a = {}) {
    const o = new Headers(a.headers ?? {}), l = this.getSidecarToken(), r = this.getCsrfToken();
    l && !o.has("X-Sidecar-Token") && o.set("X-Sidecar-Token", l), r && !o.has("X-Agy-Dart-Token") && o.set("X-Agy-Dart-Token", r);
    const d = (a.method ?? "GET").toUpperCase();
    let p = a.body;
    d === "POST" && (o.has("Content-Type") || o.set("Content-Type", "application/json"), p === void 0 && (p = "{}"));
    const f = { ...a, method: d, headers: o };
    p !== void 0 && (f.body = p);
    const u = this.getSidecarFetch();
    return u ? u(e, f) : this.getFetchImpl()(e, f);
  }
  async request(e, a, o = {}) {
    const l = await this.raw(e, {
      ...o,
      method: "POST",
      body: JSON.stringify(a ?? {})
    }), r = await l.text();
    let d;
    if (r)
      try {
        d = JSON.parse(r);
      } catch {
        d = void 0;
      }
    if (!l.ok) {
      const p = d, f = p && typeof p.error == "string" && p.error || `HTTP ${l.status} for ${e}`;
      throw new Jt(l.status, e, f, d ?? r);
    }
    return d;
  }
  connectIslandStream(e, a = {}) {
    let o = !1, l = null, r = null, d = null, p = 1e3;
    const f = () => {
      if (l !== null && (clearTimeout(l), l = null), r !== null && (clearTimeout(r), r = null), d) {
        try {
          d.abort();
        } catch {
        }
        d = null;
      }
    }, u = () => {
      if (o) return;
      e.onTransportChange?.("polling");
      const h = async () => {
        if (!o)
          try {
            const k = await this.request("/api/island-state", a);
            o || e.onSnapshot(k);
          } catch (k) {
            o || e.onError?.(k);
          } finally {
            o || (l = setTimeout(() => {
              h();
            }, this.pollIntervalMs));
          }
      };
      h();
    }, v = () => {
      if (o) return;
      const h = p;
      p = Math.min(1e4, Math.round(p * 1.8)), r = setTimeout(() => {
        r = null, o || s();
      }, h);
    }, b = () => {
      const h = new URLSearchParams();
      a.conversationId && h.set("conversationId", a.conversationId), a.sessionId && h.set("sessionId", a.sessionId), a.scope && h.set("scope", a.scope), a.autoFollow !== void 0 && a.autoFollow !== null && h.set("autoFollow", String(a.autoFollow));
      const k = h.toString();
      return k ? `/api/island-stream?${k}` : "/api/island-stream";
    }, s = async () => {
      if (o) return;
      if (this.getSidecarFetch()) {
        u();
        return;
      }
      const h = typeof AbortController == "function" ? new AbortController() : null;
      d = h;
      try {
        const k = new Headers({ Accept: "text/event-stream" }), S = this.getCsrfToken(), w = this.getSidecarToken();
        S && k.set("X-Agy-Dart-Token", S), w && k.set("X-Sidecar-Token", w);
        const C = await this.getFetchImpl()(b(), {
          method: "GET",
          headers: k,
          signal: h?.signal
        });
        if (C.status === 404 || C.status === 405) {
          u();
          return;
        }
        if (!C.ok || !C.body || typeof C.body.getReader != "function") {
          v();
          return;
        }
        e.onTransportChange?.("sse"), p = 1e3;
        const _ = C.body.getReader(), m = new TextDecoder();
        let E = "";
        for (; !o; ) {
          const { done: P, value: A } = await _.read();
          if (P) break;
          if (!A) continue;
          E += m.decode(A, { stream: !0 });
          const $ = E.split(/\r?\n/);
          E = $.pop() ?? "";
          for (const x of $) {
            if (!x.startsWith("data:")) continue;
            const K = x.slice(5).trim();
            if (K)
              try {
                const y = JSON.parse(K);
                e.onSnapshot(y);
              } catch (y) {
                e.onError?.(y);
              }
          }
        }
        o || v();
      } catch (k) {
        o || (e.onError?.(k), v());
      } finally {
        d === h && (d = null);
      }
    };
    return s(), {
      stop: () => {
        o = !0, f();
      }
    };
  }
}
var ne, O, Me, Qe, _e = 0, Ot = [], R = B, Xe = R.__b, et = R.__r, tt = R.diffed, at = R.__c, nt = R.unmount, ot = R.__;
function qe(t, e) {
  R.__h && R.__h(O, t, _e || e), _e = 0;
  var a = O.__H || (O.__H = { __: [], __h: [] });
  return t >= a.__.length && a.__.push({}), a.__[t];
}
function Pt(t) {
  return _e = 1, Zt(Rt, t);
}
function Zt(t, e, a) {
  var o = qe(ne++, 2);
  if (o.t = t, !o.__c && (o.__ = [Rt(void 0, e), function(p) {
    var f = o.__N ? o.__N[0] : o.__[0], u = o.t(f, p);
    f !== u && (o.__N = [u, o.__[1]], o.__c.setState({}));
  }], o.__c = O, !O.__f)) {
    var l = function(p, f, u) {
      if (!o.__c.__H) return !0;
      var v = !1, b = o.__c.props !== p;
      if (o.__c.__H.__.some(function(h) {
        if (h.__N) {
          v = !0;
          var k = h.__[0];
          h.__ = h.__N, h.__N = void 0, k !== h.__[0] && (b = !0);
        }
      }), r) {
        var s = r.call(this, p, f, u);
        return v ? s || b : s;
      }
      return !v || b;
    };
    O.__f = !0;
    var r = O.shouldComponentUpdate, d = O.componentWillUpdate;
    O.componentWillUpdate = function(p, f, u) {
      if (this.__e) {
        var v = r;
        r = void 0, l(p, f, u), r = v;
      }
      d && d.call(this, p, f, u);
    }, O.shouldComponentUpdate = l;
  }
  return o.__N || o.__;
}
function fe(t, e) {
  var a = qe(ne++, 3);
  !R.__s && Ft(a.__H, e) && (a.__ = t, a.u = e, O.__H.__h.push(a));
}
function Qt(t) {
  return _e = 5, Xt(function() {
    return { current: t };
  }, []);
}
function Xt(t, e) {
  var a = qe(ne++, 7);
  return Ft(a.__H, e) && (a.__ = t(), a.__H = e, a.__h = t), a.__;
}
function ea() {
  for (var t; t = Ot.shift(); ) {
    var e = t.__H;
    if (t.__P && e) try {
      e.__h.some(he), e.__h.some(He), e.__h = [];
    } catch (a) {
      e.__h = [], R.__e(a, t.__v);
    }
  }
}
R.__b = function(t) {
  O = null, Xe && Xe(t);
}, R.__ = function(t, e) {
  t && e.__k && e.__k.__m && (t.__m = e.__k.__m), ot && ot(t, e);
}, R.__r = function(t) {
  et && et(t), ne = 0;
  var e = (O = t.__c).__H;
  e && (Me === O ? (e.__h = [], O.__h = [], e.__.some(function(a) {
    a.__N && (a.__ = a.__N), a.u = a.__N = void 0;
  })) : (e.__h.some(he), e.__h.some(He), e.__h = [], ne = 0)), Me = O;
}, R.diffed = function(t) {
  tt && tt(t);
  var e = t.__c;
  e && e.__H && (e.__H.__h.length && (Ot.push(e) !== 1 && Qe === R.requestAnimationFrame || ((Qe = R.requestAnimationFrame) || ta)(ea)), e.__H.__.some(function(a) {
    a.u && (a.__H = a.u, a.u = void 0);
  })), Me = O = null;
}, R.__c = function(t, e) {
  e.some(function(a) {
    try {
      a.__h.some(he), a.__h = a.__h.filter(function(o) {
        return !o.__ || He(o);
      });
    } catch (o) {
      e.some(function(l) {
        l.__h && (l.__h = []);
      }), e = [], R.__e(o, a.__v);
    }
  }), at && at(t, e);
}, R.unmount = function(t) {
  nt && nt(t);
  var e, a = t.__c;
  a && a.__H && (a.__H.__.some(function(o) {
    try {
      he(o);
    } catch (l) {
      e = l;
    }
  }), a.__H = void 0, e && R.__e(e, a.__v));
};
var it = typeof requestAnimationFrame == "function";
function ta(t) {
  var e, a = function() {
    clearTimeout(o), it && cancelAnimationFrame(e), setTimeout(t);
  }, o = setTimeout(a, 35);
  it && (e = requestAnimationFrame(a));
}
function he(t) {
  var e = O, a = t.__c;
  typeof a == "function" && (t.__c = void 0, a()), O = e;
}
function He(t) {
  var e = O;
  t.__c = t.__(), O = e;
}
function Ft(t, e) {
  return !t || t.length !== e.length || e.some(function(a, o) {
    return a !== t[o];
  });
}
function Rt(t, e) {
  return typeof e == "function" ? e(t) : e;
}
const Ht = "agy-dart-ui-lang", Ae = {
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
    searchTitle: "Search Indexed Files & Outputs",
    exemptTitle: "Exempt File Types",
    gatesHealthTitle: "Lifecycle Gates & Engine Health",
    statusHealthy: "HEALTHY",
    p3PlaceholderNote: "Coming in Phase P3",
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
    paletteSakura: "樱雪",
    paletteUnit00: "零号机",
    paletteKairos: "凯洛斯 (BL4)",
    palettePandora: "潘多拉 (BL2)",
    paletteEcho3: "ECHO-3 (BL3)",
    paletteCandy: "糖果橱窗",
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
    searchTitle: "本地索引检索",
    exemptTitle: "豁免文件类型",
    gatesHealthTitle: "生命周期护栏与存储健康",
    statusHealthy: "健康",
    p3PlaceholderNote: "将于 Phase P3 迁入",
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
function rt(t) {
  const e = String(t ?? "").trim().toLowerCase();
  return e === "zh" || e === "en" ? e : null;
}
function aa(t = {}) {
  try {
    const e = t.search ?? (typeof window < "u" ? window.location?.search ?? "" : ""), a = new URLSearchParams(e), o = rt(a.get("lang"));
    if (o) return o;
  } catch {
  }
  try {
    const e = t.storage !== void 0 ? t.storage : typeof localStorage < "u" ? localStorage : null;
    if (e) {
      const a = rt(e.getItem(Ht));
      if (a) return a;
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
function na(t, e = typeof localStorage < "u" ? localStorage : null) {
  try {
    e?.setItem(Ht, t);
  } catch {
  }
}
function oa(t, e) {
  if (!e) return t;
  let a = t;
  for (const [o, l] of Object.entries(e))
    a = a.split(`{${o}}`).join(String(l ?? ""));
  return a;
}
function i(t, e, a) {
  const l = (Ae[t] ?? Ae.en)[e] ?? Ae.en[e] ?? e;
  return oa(l, a);
}
function U(t) {
  const e = Number(t || 0);
  return !Number.isFinite(e) || e <= 0 ? "0 B" : e < 1024 ? `${e} B` : e < 1024 * 1024 ? `${(e / 1024).toFixed(1)} KB` : `${(e / (1024 * 1024)).toFixed(2)} MB`;
}
function G(t) {
  const e = Math.max(0, Math.round(Number(t || 0)));
  if (e < 60) return `${e}s`;
  const a = Math.floor(e / 60), o = e % 60;
  return o === 0 ? `${a}m` : `${a}m${o}s`;
}
function W(t) {
  const e = Math.max(0, Math.round(Number(t || 0)));
  return e >= 1e3 ? `${Math.round(e / 1e3)}k` : String(e);
}
function ia(t = typeof document < "u" ? document : null) {
  const e = t?.querySelector('meta[name="agy-dart-version"]')?.getAttribute("content")?.trim() ?? "";
  return !e || e === "__AGY_DART_VERSION__" ? "--" : e.startsWith("v") ? e : `v${e}`;
}
function ra(t, e, a = Date.now()) {
  if (!t || t <= 0) return i(e, "quotaJustNow");
  const o = Math.max(0, Math.floor((a - t) / 1e3));
  if (o < 60) return i(e, "quotaJustNow");
  const l = Math.floor(o / 60);
  return l < 60 ? i(e, "quotaMinsAgo", { m: l }) : i(e, "quotaHoursAgo", { h: Math.floor(l / 60) });
}
function st(t, e, a, o = Date.now()) {
  if (!t || t <= 0)
    return e >= 100 ? i(a, "quotaFullShort") : "--";
  const l = t - o;
  if (l <= 0) return i(a, "quotaResetSoon");
  const r = Math.ceil(l / 6e4);
  if (r < 60) return `${r}m`;
  const d = Math.floor(r / 60), p = r % 60;
  if (d < 24) return p > 0 ? `${d}h${p}m` : `${d}h`;
  const f = Math.floor(d / 24), u = d % 24;
  return u > 0 ? `${f}d${u}h` : `${f}d`;
}
async function ce(t, e = typeof document < "u" ? document : null) {
  if (!t) return !1;
  if (typeof navigator < "u" && navigator.clipboard && typeof navigator.clipboard.writeText == "function")
    try {
      return await navigator.clipboard.writeText(t), !0;
    } catch {
    }
  if (e && e.body && typeof e.createElement == "function") {
    const a = e.createElement("textarea");
    a.value = t, a.setAttribute("readonly", ""), a.style.position = "fixed", a.style.top = "-9999px", a.style.left = "-9999px", e.body.appendChild(a), a.focus(), a.select();
    try {
      return !!e.execCommand("copy");
    } catch {
      return !1;
    } finally {
      e.body.removeChild(a);
    }
  }
  return !1;
}
function sa() {
  return /* @__PURE__ */ n("svg", { width: "13", height: "13", viewBox: "0 0 16 16", fill: "none", "aria-hidden": "true", children: /* @__PURE__ */ n(
    "path",
    {
      d: "M8 1.5l1.6 4.4L14 7.5l-4.4 1.6L8 13.5l-1.6-4.4L2 7.5l4.4-1.6L8 1.5z",
      stroke: "currentColor",
      "stroke-width": "1.35",
      "stroke-linejoin": "round"
    }
  ) });
}
function Ge() {
  return /* @__PURE__ */ n("svg", { width: "13", height: "13", viewBox: "0 0 16 16", fill: "none", "aria-hidden": "true", children: /* @__PURE__ */ n(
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
function la() {
  return /* @__PURE__ */ n("svg", { width: "13", height: "13", viewBox: "0 0 16 16", fill: "none", "aria-hidden": "true", children: [
    /* @__PURE__ */ n(
      "path",
      {
        d: "M8 2a6 6 0 1 0 0 12c.9 0 1.4-.5 1.4-1.2 0-.4-.2-.8-.4-1.1-.2-.3-.1-.7.3-.9.5-.2 1.2-.2 2-.2A2.7 2.7 0 0 0 14 7.9 6 6 0 0 0 8 2z",
        stroke: "currentColor",
        "stroke-width": "1.3"
      }
    ),
    /* @__PURE__ */ n("circle", { cx: "5.2", cy: "6.6", r: "0.9", fill: "currentColor" }),
    /* @__PURE__ */ n("circle", { cx: "8.2", cy: "5", r: "0.9", fill: "currentColor" }),
    /* @__PURE__ */ n("circle", { cx: "11", cy: "6.8", r: "0.9", fill: "currentColor" })
  ] });
}
function ca() {
  return /* @__PURE__ */ n("svg", { width: "12", height: "12", viewBox: "0 0 16 16", fill: "none", "aria-hidden": "true", children: /* @__PURE__ */ n(
    "path",
    {
      d: "M8 1.7l1.95 3.95 4.35.63-3.15 3.07.74 4.34L8 11.64l-3.89 2.05.74-4.34L1.7 6.28l4.35-.63L8 1.7z",
      stroke: "currentColor",
      "stroke-width": "1.3",
      "stroke-linejoin": "round"
    }
  ) });
}
function da() {
  return /* @__PURE__ */ n("svg", { width: "12", height: "12", viewBox: "0 0 16 16", fill: "none", "aria-hidden": "true", children: [
    /* @__PURE__ */ n("rect", { x: "2", y: "3", width: "12", height: "10", rx: "2", stroke: "currentColor", "stroke-width": "1.3" }),
    /* @__PURE__ */ n("path", { d: "M2 6h12", stroke: "currentColor", "stroke-width": "1.3" })
  ] });
}
function lt() {
  return /* @__PURE__ */ n("svg", { width: "12", height: "12", viewBox: "0 0 16 16", fill: "none", "aria-hidden": "true", children: /* @__PURE__ */ n(
    "path",
    {
      d: "M4 4l8 8M12 4l-8 8",
      stroke: "currentColor",
      "stroke-width": "1.5",
      "stroke-linecap": "round"
    }
  ) });
}
const ct = [
  { key: "thinking", label: "Thinking" },
  { key: "file_reads", label: "Files" },
  { key: "tool_results", label: "Tools" },
  { key: "assistant", label: "Assistant" },
  { key: "user", label: "User" },
  { key: "tool_calls", label: "Calls" },
  { key: "media", label: "Media" }
];
function ua({ state: t, store: e }) {
  const { locale: a } = t, o = t.cacheDiag, l = o, r = t.island, d = t.stats?.stats, p = r?.contextTokens ?? 0, f = r?.windowTokens ?? o?.modelProfile?.windowTokens ?? 2e5, u = typeof r?.contextPct == "number" ? r.contextPct : f > 0 ? p / f * 100 : 0, v = Math.max(0, Math.min(100, Math.round(u))), b = Math.max(v, Math.min(100, Math.round(l?.estimatedGhostPct ?? v))), s = r?.watermark ?? o?.watermark ?? "ok", h = s === "critical", k = s === "high", S = h ? "is-critical" : k ? "is-warn" : "", w = Math.round(f * 0.7 / 1e3), C = Math.round(f * 0.9 / 1e3), _ = h ? i(a, "wmCritical", { k: C }) : k ? i(a, "wmHigh", { k: w }) : i(a, "wmOk"), m = r?.ttlMaxSec ?? o?.cacheTtlSec ?? 300, E = r?.ttlRemainingSec ?? o?.estimatedTtlSec ?? 0, P = !!r?.isBusy, A = E > m * 0.4 ? "hot" : E > 0 ? "warm" : "cold", $ = m > 0 ? Math.max(0, Math.min(100, Math.round(E / m * 100))) : 0, x = l?.idleSec ?? 0, K = P ? i(a, "ttlActiveBadge") : E > 0 ? i(a, "ttlLeftBadge", { rem: G(E) }) : x > 0 ? i(a, "ttlExpiredBadge", { idle: G(x) }) : i(a, "ttlColdBadge"), y = P ? i(a, "ttlActiveBar") : E > 0 ? E < 60 ? i(a, "ttlExpiringBar", { rem: G(E), total: G(m) }) : i(a, "ttlWarmBar", { rem: G(E), total: G(m) }) : x > 0 ? i(a, "ttlExpiredBar", { total: G(m), idle: G(x) }) : `0s / ${G(m)}`, L = d?.tokensKeptOut ?? 0, c = Math.round(d?.savingsPercent ?? 0), g = d?.keptOutBytes ?? 0, M = typeof l?.cacheHitRatePct == "number" ? `${Math.round(l.cacheHitRatePct)}%` : "--", ee = l?.bustCount ?? 0, Se = l?.rePrefillWasteTokens ? W(l.rePrefillWasteTokens) : "0", Ee = v > 0 ? i(a, "ctxSynthActive", {
    pct: v,
    tok: W(L),
    rate: `${c}%`
  }) : i(a, "ctxSynthIdle", {
    tok: W(L),
    rate: `${c}%`
  }), H = t.resume?.sessionCheckpoint?.lastTest ?? t.resume?.sessionCheckpoint?.lastBuild ?? null, I = H && (!H.ok || H.outcome === "fail" || H.outcome === "timeout") ? H : null;
  let Y = "", J = i(a, "guidanceNoCheck");
  if (h)
    Y = "is-danger", J = i(a, "guidanceCritical");
  else if (H) {
    const T = H.checkKey || H.ruleId || H.command || "check";
    H.outcome === "pass" || H.ok ? (Y = "is-ok", J = i(a, "guidancePassNamed", { name: T })) : H.outcome === "timeout" ? (Y = "is-warn", J = i(a, "guidanceTimeout")) : (Y = "is-danger", J = i(a, "guidanceFailSingleCheck", {
      name: T
    }));
  }
  const N = l?.recentTurns ?? [], q = l?.compositionBreakdown ?? {}, te = Object.values(q).reduce(
    (T, F) => T + Number(F || 0),
    0
  ), oe = A === "cold" ? i(a, "handoffWarmthCold") : A === "hot" || A === "warm" ? i(a, "handoffWarmthWarm") : i(a, "handoffWarmthDefault"), ie = t.handoffCopyStatus === "brief" ? i(a, "copiedBtn") : t.handoffCopyStatus === "error" ? i(a, "copyFailedBtn") : i(a, "copyBriefBtn"), re = t.handoffCopyStatus === "prompt" ? i(a, "handoffPromptCopiedBtn") : i(a, "copyPromptBtn"), se = t.handoffCopyStatus === "compact" ? i(a, "handoffCompactCopiedBtn") : i(a, "copyCompactBtn");
  return /* @__PURE__ */ n(
    "section",
    {
      id: "kv-cache-card",
      "data-band": "ctx",
      class: `card ${S}`,
      "aria-labelledby": "kv-card-heading",
      children: [
        /* @__PURE__ */ n("div", { class: "card-head", children: [
          /* @__PURE__ */ n("div", { class: "card-title-group", children: /* @__PURE__ */ n("h2", { id: "kv-card-heading", class: "card-title", children: i(a, "kvCardTitle") }) }),
          /* @__PURE__ */ n("div", { class: "card-actions", children: [
            /* @__PURE__ */ n("label", { class: "badge", title: i(a, "kvGlobalKeepaliveTip"), "data-popout-hide": "true", children: [
              /* @__PURE__ */ n("span", { children: i(a, "kvGlobalKeepaliveLabel") }),
              /* @__PURE__ */ n(
                "select",
                {
                  id: "kv-global-keepalive-select",
                  class: "kv-handoff-select",
                  value: String(t.globalKeepaliveMax),
                  title: i(a, "kvGlobalKeepaliveMaxTip"),
                  onChange: (T) => void e.setGlobalKeepalive(Number(T.target.value || 0)),
                  children: [0, 1, 3, 5, 10, 20].map((T) => /* @__PURE__ */ n("option", { value: String(T), children: T === 0 ? i(a, "stateOff") : `${T}×` }, T))
                }
              )
            ] }),
            /* @__PURE__ */ n(
              "button",
              {
                id: "kv-ttl-notify-btn",
                type: "button",
                class: `toggle-chip ${t.ttlNotifyEnabled ? "is-on" : ""}`,
                "aria-pressed": t.ttlNotifyEnabled,
                title: i(a, "kvTtlNotifyTip"),
                onClick: () => void e.toggleTtlNotify(),
                "data-popout-hide": "true",
                children: [
                  i(a, "kvTtlNotifyLabel"),
                  ":",
                  " ",
                  i(a, t.ttlNotifyEnabled ? "stateOn" : "stateOff")
                ]
              }
            ),
            /* @__PURE__ */ n(
              "button",
              {
                id: "kv-handoff-btn",
                type: "button",
                class: "btn btn-sm btn-primary",
                "aria-expanded": t.handoffOpen,
                title: i(a, "handoffTipDefault"),
                onClick: () => void e.toggleHandoffDrawer(),
                children: [
                  /* @__PURE__ */ n(sa, {}),
                  /* @__PURE__ */ n("span", { children: i(a, "handoffBrief") })
                ]
              }
            )
          ] })
        ] }),
        /* @__PURE__ */ n("div", { class: `kv-spotlight ${S}`, children: [
          /* @__PURE__ */ n("div", { class: "kv-spotlight-top", children: [
            /* @__PURE__ */ n("div", { class: "kv-spotlight-metric", children: [
              /* @__PURE__ */ n("span", { class: "kv-spotlight-label", children: i(a, "kpiContext") }),
              /* @__PURE__ */ n("span", { id: "kv-ctx-tokens", class: "kv-hero-tokens tabular", children: [
                W(p),
                " / ",
                W(f)
              ] }),
              /* @__PURE__ */ n("span", { id: "kv-ctx-pct", class: "kv-ctx-pct tabular", children: [
                v,
                "%"
              ] })
            ] }),
            /* @__PURE__ */ n("div", { class: "kv-badges-row", children: [
              /* @__PURE__ */ n(
                "span",
                {
                  id: "kv-watermark-badge",
                  class: `badge ${h ? "is-danger" : k ? "is-warn" : "is-ok"}`,
                  children: _
                }
              ),
              l?.model && /* @__PURE__ */ n("span", { id: "kv-model-badge", class: "badge", children: l.model }),
              /* @__PURE__ */ n(
                "span",
                {
                  id: "kv-temp-badge",
                  class: `badge ${A === "hot" ? "is-ok" : A === "warm" ? "is-warn" : ""}`,
                  children: i(
                    a,
                    A === "hot" ? "tempHot" : A === "warm" ? "tempWarm" : "tempCold"
                  )
                }
              ),
              /* @__PURE__ */ n("span", { id: "kv-ttl-badge", class: "badge tabular", children: K })
            ] })
          ] }),
          /* @__PURE__ */ n("div", { class: "kv-dual-track", role: "progressbar", "aria-valuenow": v, "aria-valuemin": 0, "aria-valuemax": 100, children: [
            /* @__PURE__ */ n("div", { class: "kv-track-ghost", style: { width: `${b}%` } }),
            /* @__PURE__ */ n(
              "div",
              {
                class: `kv-track-fill ${S}`,
                style: { width: `${v}%` }
              }
            )
          ] }),
          /* @__PURE__ */ n("div", { class: "kv-synth-note", children: Ee })
        ] }),
        /* @__PURE__ */ n("div", { id: "kv-guidance-bar", class: `kv-guidance-bar ${Y}`, "data-popout-hide": "true", children: [
          /* @__PURE__ */ n("span", { children: J }),
          /* @__PURE__ */ n("div", { class: "card-actions", children: [
            I && /* @__PURE__ */ n(
              "button",
              {
                id: "kv-guidance-error-btn",
                type: "button",
                class: "btn btn-sm",
                onClick: () => e.setErrorViewerOpen(!t.errorViewerOpen),
                children: i(a, t.errorViewerOpen ? "guidanceHideErrorBtn" : "guidanceViewErrorBtn")
              }
            ),
            h && /* @__PURE__ */ n(
              "button",
              {
                type: "button",
                class: "btn btn-sm btn-warn",
                onClick: () => void e.toggleHandoffDrawer(),
                children: i(a, "guidanceCopyHandoffBtn")
              }
            )
          ] })
        ] }),
        t.errorViewerOpen && I && /* @__PURE__ */ n("div", { id: "kv-error-viewer", class: "kv-error-viewer", children: [
          /* @__PURE__ */ n("div", { class: "kv-handoff-header", children: [
            /* @__PURE__ */ n("div", { class: "kv-badges-row", children: [
              /* @__PURE__ */ n("span", { class: "badge is-danger", children: i(a, "errorBadgeLatest") }),
              (I.checkKey || I.command) && /* @__PURE__ */ n("span", { class: "badge", children: I.checkKey || I.command }),
              typeof I.exitCode == "number" && /* @__PURE__ */ n("span", { class: "badge tabular", children: i(a, "errorMetaExit", { code: I.exitCode }) })
            ] }),
            /* @__PURE__ */ n(
              "button",
              {
                id: "kv-error-close-btn",
                type: "button",
                class: "btn btn-sm btn-ghost",
                title: i(a, "errorViewerCloseTip"),
                onClick: () => e.setErrorViewerOpen(!1),
                children: /* @__PURE__ */ n(lt, {})
              }
            )
          ] }),
          /* @__PURE__ */ n("pre", { class: "kv-error-excerpt", children: I.failureExcerpt?.trim() || I.summary?.trim() || (typeof I.exitCode == "number" ? i(a, "errorViewerNoExcerpt", { code: I.exitCode }) : i(a, "errorViewerNoExcerptNoCode")) })
        ] }),
        /* @__PURE__ */ n(
          "div",
          {
            id: "kv-handoff-drawer",
            class: `kv-handoff-drawer ${t.handoffOpen ? "" : "hidden"}`,
            children: [
              /* @__PURE__ */ n("div", { class: "kv-handoff-header", children: [
                /* @__PURE__ */ n("div", { class: "kv-badges-row", children: [
                  /* @__PURE__ */ n("strong", { children: i(a, "handoffBrief") }),
                  t.handoffBrief?.truncated && /* @__PURE__ */ n("span", { class: "badge is-warn", children: i(a, "handoffTruncated") })
                ] }),
                /* @__PURE__ */ n("div", { class: "card-actions", children: [
                  /* @__PURE__ */ n(
                    "button",
                    {
                      id: "kv-handoff-refresh-btn",
                      type: "button",
                      class: "btn btn-sm",
                      disabled: t.handoffLoading,
                      title: i(a, "handoffRefreshTip"),
                      onClick: () => void e.loadHandoffBrief(),
                      children: [
                        /* @__PURE__ */ n(Ge, {}),
                        /* @__PURE__ */ n("span", { children: i(a, "refreshBtn") })
                      ]
                    }
                  ),
                  /* @__PURE__ */ n(
                    "button",
                    {
                      id: "kv-handoff-close-btn",
                      type: "button",
                      class: "btn btn-sm btn-ghost",
                      title: i(a, "handoffCloseTip"),
                      onClick: () => e.closeHandoffDrawer(),
                      children: /* @__PURE__ */ n(lt, {})
                    }
                  )
                ] })
              ] }),
              /* @__PURE__ */ n("div", { class: "kv-handoff-warmth", children: oe }),
              /* @__PURE__ */ n("div", { class: "kv-handoff-controls", children: [
                /* @__PURE__ */ n("label", { for: "kv-handoff-greeting", children: i(a, "handoffGreetingLabel") }),
                /* @__PURE__ */ n(
                  "select",
                  {
                    id: "kv-handoff-greeting",
                    class: "kv-handoff-select",
                    value: t.handoffGreeting.mode,
                    title: i(a, "handoffGreetingTip"),
                    onChange: (T) => e.setHandoffGreetingMode(
                      T.target.value
                    ),
                    children: [
                      /* @__PURE__ */ n("option", { value: "baby", children: i(a, "handoffGreetingBaby") }),
                      /* @__PURE__ */ n("option", { value: "partner", children: i(a, "handoffGreetingPartner") }),
                      /* @__PURE__ */ n("option", { value: "wingman", children: i(a, "handoffGreetingWingman") }),
                      /* @__PURE__ */ n("option", { value: "none", children: i(a, "handoffGreetingNone") }),
                      /* @__PURE__ */ n("option", { value: "custom", children: i(a, "handoffGreetingCustom") })
                    ]
                  }
                ),
                t.handoffGreeting.mode === "custom" && /* @__PURE__ */ n(
                  "input",
                  {
                    id: "kv-handoff-greeting-custom",
                    type: "text",
                    class: "kv-handoff-input",
                    maxLength: 24,
                    placeholder: i(a, "handoffGreetingCustomPlaceholder"),
                    title: i(a, "handoffGreetingCustomTip"),
                    value: t.handoffGreeting.custom,
                    onInput: (T) => e.setHandoffGreetingCustom(T.target.value)
                  }
                ),
                /* @__PURE__ */ n(
                  "button",
                  {
                    id: "kv-handoff-copy-btn",
                    type: "button",
                    class: "btn btn-sm btn-primary",
                    disabled: !t.handoffBrief?.markdown,
                    title: i(a, "handoffCopyTip"),
                    onClick: () => void e.copyHandoffBrief(),
                    children: ie
                  }
                ),
                /* @__PURE__ */ n(
                  "button",
                  {
                    id: "kv-handoff-copy-prompt-btn",
                    type: "button",
                    class: "btn btn-sm",
                    disabled: !t.handoffBrief,
                    title: i(a, "handoffPromptTip"),
                    onClick: () => void e.copyHandoffPrompt(),
                    children: re
                  }
                ),
                /* @__PURE__ */ n(
                  "button",
                  {
                    id: "kv-handoff-copy-compact-btn",
                    type: "button",
                    class: "btn btn-sm",
                    disabled: !t.handoffBrief,
                    title: i(a, "handoffCompactTip"),
                    onClick: () => void e.copyCompactCommand(),
                    children: se
                  }
                )
              ] }),
              /* @__PURE__ */ n("pre", { id: "kv-handoff-preview", class: "kv-handoff-preview", children: t.handoffLoading ? i(a, "handoffGeneratingBody") : t.handoffError ? i(a, "handoffFailBody", { msg: t.handoffError }) : t.handoffBrief?.markdown || i(a, "handoffPlaceholder") })
            ]
          }
        ),
        /* @__PURE__ */ n("div", { id: "kv-ttl-bar", class: "kv-ttl-box", children: [
          /* @__PURE__ */ n("div", { class: "kv-ttl-head", children: [
            /* @__PURE__ */ n("span", { children: [
              /* @__PURE__ */ n("strong", { children: i(a, "ttlBarLabel") }),
              " · ",
              /* @__PURE__ */ n("span", { class: "tabular", children: y })
            ] }),
            /* @__PURE__ */ n(
              "button",
              {
                id: "kv-warm-now-btn",
                type: "button",
                class: "btn btn-sm",
                disabled: t.warmPending,
                onClick: () => void e.warmCacheNow(),
                children: i(a, t.warmPending ? "kvWarmPendingBtn" : "kvWarmNowBtn")
              }
            )
          ] }),
          /* @__PURE__ */ n("div", { class: "kv-ttl-track", children: /* @__PURE__ */ n(
            "div",
            {
              class: `kv-ttl-fill ${E <= 0 ? "is-cold" : E < 60 ? "is-warn" : ""}`,
              style: { width: `${$}%` }
            }
          ) })
        ] }),
        /* @__PURE__ */ n("div", { class: "kv-kpi-grid", children: [
          /* @__PURE__ */ n("div", { class: "kv-kpi-cell", children: [
            /* @__PURE__ */ n("span", { class: "kv-kpi-label", children: i(a, "kpiCacheHit") }),
            /* @__PURE__ */ n("span", { id: "kv-kpi-hit", class: "kv-kpi-value tabular", children: M }),
            /* @__PURE__ */ n("span", { class: "kv-kpi-sub tabular", children: N.length > 0 ? `${N.length} turns` : i(a, "noTranscriptUsage") })
          ] }),
          /* @__PURE__ */ n("div", { class: "kv-kpi-cell", children: [
            /* @__PURE__ */ n("span", { class: "kv-kpi-label", children: i(a, "kpiGuardSaved") }),
            /* @__PURE__ */ n("span", { id: "kv-kpi-saved", class: "kv-kpi-value tabular", children: W(L) }),
            /* @__PURE__ */ n("span", { class: "kv-kpi-sub tabular", children: [
              i(a, "guardSavedSub", { rate: `${c}%` }),
              " · ",
              U(g)
            ] })
          ] }),
          /* @__PURE__ */ n("div", { class: "kv-kpi-cell", children: [
            /* @__PURE__ */ n("span", { class: "kv-kpi-label", children: i(a, "kpiCacheBusts") }),
            /* @__PURE__ */ n("span", { id: "kv-kpi-busts", class: "kv-kpi-value tabular", children: ee }),
            /* @__PURE__ */ n("span", { class: "kv-kpi-sub", children: l?.latestBustReason || i(a, "bustAwaiting") })
          ] }),
          /* @__PURE__ */ n("div", { class: "kv-kpi-cell", children: [
            /* @__PURE__ */ n("span", { class: "kv-kpi-label", children: i(a, "kpiRePrefillWaste") }),
            /* @__PURE__ */ n("span", { id: "kv-kpi-waste", class: "kv-kpi-value tabular", children: Se }),
            /* @__PURE__ */ n("span", { class: "kv-kpi-sub", children: i(a, "ttlBarLabel") })
          ] })
        ] }),
        /* @__PURE__ */ n("div", { class: "kv-subgrid", "data-popout-hide": "true", children: [
          te > 0 && /* @__PURE__ */ n(X, { children: [
            /* @__PURE__ */ n("div", { class: "kv-ttl-head", children: /* @__PURE__ */ n("strong", { children: i(a, "compTitle") }) }),
            /* @__PURE__ */ n("div", { class: "kv-comp-bar", children: ct.map((T) => {
              const F = Number(q[T.key] ?? 0);
              if (F <= 0) return null;
              const D = Math.max(2, Math.round(F / te * 100));
              return /* @__PURE__ */ n(
                "div",
                {
                  class: `kv-comp-seg-${T.key}`,
                  style: { width: `${D}%` },
                  title: `${T.label}: ${W(F)}`
                },
                T.key
              );
            }) }),
            /* @__PURE__ */ n("div", { class: "kv-comp-legend", children: ct.map((T) => {
              const F = Number(q[T.key] ?? 0);
              return F <= 0 ? null : /* @__PURE__ */ n("span", { class: "kv-comp-legend-item tabular", children: [
                /* @__PURE__ */ n("span", { class: `kv-comp-dot kv-comp-seg-${T.key}`, "aria-hidden": "true" }),
                /* @__PURE__ */ n("span", { children: [
                  T.label,
                  " ",
                  W(F)
                ] })
              ] }, T.key);
            }) })
          ] }),
          N.length > 0 && /* @__PURE__ */ n("div", { children: [
            /* @__PURE__ */ n("div", { class: "kv-ttl-head", children: /* @__PURE__ */ n("span", { children: i(a, t.palette === "sakura" ? "turnsLegendSakura" : "turnsLegend") }) }),
            /* @__PURE__ */ n("div", { class: "kv-turns-strip", children: N.slice(-24).map((T, F) => {
              const D = Math.max(0, Math.min(100, Math.round(T.cacheHitPct ?? 0))), $t = T.busted ? "kv-turn-bar is-bust" : D >= 85 ? "kv-turn-bar" : "kv-turn-bar is-mid";
              return /* @__PURE__ */ n(
                "div",
                {
                  class: $t,
                  style: { height: `${Math.max(18, D)}%` },
                  title: `Turn ${F + 1}: ${D}%`
                },
                F
              );
            }) })
          ] })
        ] })
      ]
    }
  );
}
function pa({ state: t }) {
  const { locale: e } = t, a = !!t.doctor?.ok && t.doctor?.doctor?.integrity === "ok";
  return /* @__PURE__ */ n(X, { children: [
    /* @__PURE__ */ n(
      "section",
      {
        id: "watchdog-card",
        "data-band": "watchdog",
        class: "card p3-placeholder-card",
        "data-popout-hide": "true",
        children: /* @__PURE__ */ n("div", { class: "card-head", children: [
          /* @__PURE__ */ n("div", { class: "card-title-group", children: [
            /* @__PURE__ */ n("h2", { class: "card-title", children: i(e, "wdCardTitle") }),
            /* @__PURE__ */ n("span", { class: "badge", children: [
              t.watchdog?.sessions?.length ?? 0,
              " sessions"
            ] })
          ] }),
          /* @__PURE__ */ n("span", { class: "p3-placeholder-note", children: i(e, "p3PlaceholderNote") })
        ] })
      }
    ),
    /* @__PURE__ */ n(
      "section",
      {
        id: "search-inspector-card",
        "data-band": "search",
        class: "card p3-placeholder-card",
        "data-popout-hide": "true",
        children: /* @__PURE__ */ n("div", { class: "card-head", children: [
          /* @__PURE__ */ n("h2", { class: "card-title", children: i(e, "searchTitle") }),
          /* @__PURE__ */ n("span", { class: "p3-placeholder-note", children: i(e, "p3PlaceholderNote") })
        ] })
      }
    ),
    /* @__PURE__ */ n(
      "details",
      {
        id: "exempt-accordion",
        "data-band": "exempt",
        class: "card p3-placeholder-card",
        "data-popout-hide": "true",
        children: /* @__PURE__ */ n("summary", { class: "accordion-summary", children: [
          /* @__PURE__ */ n("h2", { class: "card-title", children: i(e, "exemptTitle") }),
          /* @__PURE__ */ n("span", { class: "p3-placeholder-note", children: i(e, "p3PlaceholderNote") })
        ] })
      }
    ),
    /* @__PURE__ */ n(
      "details",
      {
        id: "gates-health-accordion",
        "data-band": "health",
        class: "card p3-placeholder-card",
        "data-popout-hide": "true",
        children: /* @__PURE__ */ n("summary", { class: "accordion-summary", children: [
          /* @__PURE__ */ n("div", { class: "card-title-group", children: [
            /* @__PURE__ */ n("h2", { class: "card-title", children: i(e, "gatesHealthTitle") }),
            /* @__PURE__ */ n(
              "span",
              {
                id: "doctor-status",
                class: `badge ${a ? "is-ok" : t.doctor ? "is-danger" : ""}`,
                children: t.doctor ? i(e, a ? "statusHealthy" : "diagCheckFailed") : "--"
              }
            )
          ] }),
          /* @__PURE__ */ n("span", { class: "p3-placeholder-note", children: i(e, "p3PlaceholderNote") })
        ] })
      }
    )
  ] });
}
const xe = 4400;
function fa({ state: t, store: e }) {
  const { locale: a } = t, o = t.safety?.audit, l = o?.status ?? t.safety?.status ?? "not_detected", r = o?.precheckCalls ?? 0, d = o?.heavyCalls ?? 0, p = d > 0 ? Math.round((o?.heavyCharsTotal ?? 0) / d / 1e3) : 0, f = o?.rateLimit429Count ?? 0, u = o?.fallbackEscalationCount ?? 0, v = o?.stage1Total ?? 0, b = o?.recognizedLines ?? 0, s = o?.bytesScanned ?? 0, h = Math.min(100, Math.round(r / xe * 100));
  let k = "badge", S = i(a, "safetyBadgeNotDetected"), w = i(a, "safetyInlineNotDetected");
  return l === "disabled" ? (S = i(a, "safetyBadgeDisabled"), w = i(a, "safetyInlineDisabled")) : l === "no_events" ? (k = "badge is-ok", S = i(a, "safetyBadgeNoEvents"), w = i(a, "safetyInlineNoEvents", { bytes: U(s) })) : l === "ok" ? (k = "badge is-ok", S = i(a, "safetyBadgeOk"), w = i(a, "safetyInlineOk", {
    pre: r,
    lim: xe,
    heavy: d
  })) : l === "warn" || l === "near_limit" ? (k = "badge is-warn", S = i(a, "safetyBadgeWarn"), w = i(a, "safetyInlineWarn", {
    pre: r,
    lim: xe,
    pct: h
  })) : l === "burst" ? (k = "badge is-warn", S = i(a, "safetyBadgeBurst"), w = i(a, "safetyInlineBurst", { heavy: d })) : l === "avalanche" && (k = "badge is-danger", S = i(a, "safetyBadgeAvalanche"), w = i(a, "safetyInlineAvalanche", {
    c429: f + u,
    heavy: d
  })), /* @__PURE__ */ n(
    "section",
    {
      id: "safety-audit-card",
      "data-band": "safety",
      class: "card",
      "aria-label": i(a, "safetyCardRegionLabel"),
      "data-popout-hide": "true",
      children: [
        /* @__PURE__ */ n("div", { class: "safety-summary-strip", children: [
          /* @__PURE__ */ n("div", { class: "card-title-group", children: [
            /* @__PURE__ */ n("h2", { class: "card-title", children: i(a, "safetyCardTitle") }),
            /* @__PURE__ */ n("span", { id: "safety-status-badge", class: k, children: S }),
            /* @__PURE__ */ n("span", { id: "safety-inline-msg", class: "safety-inline-msg", children: w })
          ] }),
          /* @__PURE__ */ n("div", { class: "card-actions", children: [
            /* @__PURE__ */ n(
              "button",
              {
                id: "safety-refresh-btn",
                type: "button",
                class: "btn btn-sm",
                disabled: t.safetyRefreshing,
                title: i(a, "safetyRefreshTip"),
                onClick: () => void e.refreshSafetyAudit(),
                children: /* @__PURE__ */ n(Ge, {})
              }
            ),
            /* @__PURE__ */ n(
              "button",
              {
                id: "safety-details-toggle-btn",
                type: "button",
                class: "btn btn-sm",
                "aria-expanded": t.safetyDetailsOpen,
                onClick: () => e.toggleSafetyDetails(),
                children: i(a, t.safetyDetailsOpen ? "safetyHideBtn" : "safetyDetailsBtn")
              }
            )
          ] })
        ] }),
        /* @__PURE__ */ n(
          "div",
          {
            id: "safety-details-body",
            class: `safety-details ${t.safetyDetailsOpen ? "" : "hidden"}`,
            children: [
              /* @__PURE__ */ n("div", { class: "safety-kpi-grid", children: [
                /* @__PURE__ */ n("div", { class: "safety-kpi-card", title: i(a, "safetyKpiPrecheckTip"), children: [
                  /* @__PURE__ */ n("span", { class: "kv-kpi-label", children: i(a, "safetyKpiPrecheck") }),
                  /* @__PURE__ */ n("span", { id: "safety-kpi-precheck", class: "kv-kpi-value tabular", children: r }),
                  /* @__PURE__ */ n("span", { class: "kv-kpi-sub tabular", children: i(a, h >= 75 ? "safetyPreSubWarn" : "safetyPreSubOk", {
                    pct: h
                  }) })
                ] }),
                /* @__PURE__ */ n("div", { class: "safety-kpi-card", title: i(a, "safetyKpiHeavyTip"), children: [
                  /* @__PURE__ */ n("span", { class: "kv-kpi-label", children: i(a, "safetyKpiHeavy") }),
                  /* @__PURE__ */ n("span", { id: "safety-kpi-heavy", class: "kv-kpi-value tabular", children: i(a, "safetyHeavyCountFmt", { count: d }) }),
                  /* @__PURE__ */ n("span", { class: "kv-kpi-sub tabular", children: i(a, "safetyAvgCharsFmt", { avgK: p }) })
                ] }),
                /* @__PURE__ */ n("div", { class: "safety-kpi-card", title: i(a, "safetyKpiHiddenTip"), children: [
                  /* @__PURE__ */ n("span", { class: "kv-kpi-label", children: i(a, "safetyKpiHidden") }),
                  /* @__PURE__ */ n("span", { id: "safety-kpi-hidden", class: "kv-kpi-value tabular", children: v }),
                  /* @__PURE__ */ n("span", { class: "kv-kpi-sub tabular", children: i(a, "safetyReqsFmt", { lines: b }) })
                ] }),
                /* @__PURE__ */ n("div", { class: "safety-kpi-card", title: i(a, "safetyKpi429Tip"), children: [
                  /* @__PURE__ */ n("span", { class: "kv-kpi-label", children: i(a, "safetyKpi429") }),
                  /* @__PURE__ */ n("span", { id: "safety-kpi-429", class: "kv-kpi-value tabular", children: f }),
                  /* @__PURE__ */ n("span", { class: "kv-kpi-sub tabular", children: i(a, "safety429SubFmt", { esc: u }) })
                ] })
              ] }),
              o?.truncatedRestart && /* @__PURE__ */ n("div", { class: "safety-advice", children: i(a, "safetyRestartNote") }),
              /* @__PURE__ */ n("div", { class: "card-actions", children: [
                /* @__PURE__ */ n(
                  "button",
                  {
                    id: "safety-handoff-btn",
                    type: "button",
                    class: "btn btn-sm btn-primary",
                    title: i(a, "safetyHandoffTip"),
                    onClick: () => void e.toggleHandoffDrawer(),
                    children: i(a, "safetyHandoffBtn")
                  }
                ),
                /* @__PURE__ */ n(
                  "button",
                  {
                    id: "safety-copy-btn",
                    type: "button",
                    class: "btn btn-sm",
                    title: i(a, "safetyCopyReportTip"),
                    onClick: () => void e.copySafetyRedactedEvidence(),
                    children: t.safetyCopyStatus === "copied" ? i(a, "safetyCopied") : t.safetyCopyStatus === "error" ? i(a, "safetyCopyFailed") : i(a, "safetyCopyReportBtn")
                  }
                ),
                /* @__PURE__ */ n(
                  "button",
                  {
                    id: "safety-burn-alert-btn",
                    type: "button",
                    class: `toggle-chip ${t.safetyBurnAlertEnabled ? "is-on" : ""}`,
                    "aria-pressed": t.safetyBurnAlertEnabled,
                    title: i(a, "safetyNotifyTip"),
                    onClick: () => void e.toggleSafetyBurnAlert(),
                    children: i(a, t.safetyBurnAlertEnabled ? "safetyNotifyOn" : "safetyNotifyOff")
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
function ha({ state: t }) {
  const { locale: e } = t, a = t.stats?.stats, o = a?.totalRawBytes ?? 0, l = a?.totalReturnedBytes ?? 0, r = a?.keptOutBytes ?? Math.max(0, o - l), d = Math.max(0, Math.min(100, Math.round(a?.savingsPercent ?? 0))), p = o > 0 ? Math.max(0, 100 - d) : 0, f = a?.tokensKeptOut ?? 0, u = a?.chunksCount ?? 0, v = a?.sourcesCount ?? 0;
  return /* @__PURE__ */ n(
    "section",
    {
      id: "savings-breakdown-card",
      "data-band": "savings",
      class: "card",
      "aria-labelledby": "savings-heading",
      "data-popout-hide": "true",
      children: [
        /* @__PURE__ */ n("div", { class: "card-head", children: /* @__PURE__ */ n("div", { class: "card-title-group", children: [
          /* @__PURE__ */ n("h2", { id: "savings-heading", class: "card-title", children: i(e, "navSavings") }),
          /* @__PURE__ */ n("span", { id: "savings-pct-badge", class: "badge is-ok tabular", children: i(e, "pctSaved", { rate: `${d}%` }) })
        ] }) }),
        /* @__PURE__ */ n("div", { class: "savings-progress-wrap", title: i(e, "savingsBarTip"), children: [
          /* @__PURE__ */ n("div", { class: "savings-progress-labels", children: [
            /* @__PURE__ */ n("span", { children: [
              i(e, "contextSaved"),
              ": ",
              /* @__PURE__ */ n("strong", { children: U(r) })
            ] }),
            /* @__PURE__ */ n("span", { children: [
              i(e, "returnedTip"),
              ": ",
              /* @__PURE__ */ n("strong", { children: U(l) })
            ] })
          ] }),
          /* @__PURE__ */ n("div", { class: "savings-dual-track", children: [
            /* @__PURE__ */ n(
              "div",
              {
                id: "savings-kept-bar",
                class: "savings-saved-fill",
                style: { width: `${d}%` },
                title: `${i(e, "keptOutTip")}: ${U(r)}`
              }
            ),
            /* @__PURE__ */ n(
              "div",
              {
                id: "savings-used-bar",
                class: "savings-used-fill",
                style: { width: `${p}%` },
                title: `${i(e, "returnedTip")}: ${U(l)}`
              }
            )
          ] })
        ] }),
        /* @__PURE__ */ n("div", { class: "metrics-grid", children: [
          /* @__PURE__ */ n("div", { class: "metric-tile", title: i(e, "metricReductionTip"), children: [
            /* @__PURE__ */ n("span", { class: "metric-tile-title", children: i(e, "metricReductionTitle") }),
            /* @__PURE__ */ n("span", { id: "metric-reduction-rate", class: "metric-tile-val tabular", children: [
              d,
              "%"
            ] }),
            /* @__PURE__ */ n("span", { class: "metric-tile-desc", children: i(e, "metricReductionDesc") })
          ] }),
          /* @__PURE__ */ n("div", { class: "metric-tile", title: i(e, "metricTokensTip"), children: [
            /* @__PURE__ */ n("span", { class: "metric-tile-title", children: i(e, "metricTokensTitle") }),
            /* @__PURE__ */ n("span", { id: "metric-tokens-saved", class: "metric-tile-val tabular", children: [
              "~",
              W(f)
            ] }),
            /* @__PURE__ */ n("span", { class: "metric-tile-desc", children: [
              i(e, "metricTokensDescPrefix"),
              " ",
              U(r)
            ] })
          ] }),
          /* @__PURE__ */ n("div", { class: "metric-tile", title: i(e, "metricFilteredTip"), children: [
            /* @__PURE__ */ n("span", { class: "metric-tile-title", children: i(e, "metricFilteredTitle") }),
            /* @__PURE__ */ n("span", { id: "metric-data-filtered", class: "metric-tile-val tabular", children: [
              U(o),
              " → ",
              U(l)
            ] }),
            /* @__PURE__ */ n("span", { class: "metric-tile-desc", children: i(e, "metricFilteredDesc") })
          ] }),
          /* @__PURE__ */ n("div", { class: "metric-tile", title: i(e, "metricChunksTip"), children: [
            /* @__PURE__ */ n("span", { class: "metric-tile-title", children: i(e, "metricChunksTitle") }),
            /* @__PURE__ */ n("span", { id: "metric-search-chunks", class: "metric-tile-val tabular", children: u }),
            /* @__PURE__ */ n("span", { class: "metric-tile-desc", children: v === 1 ? i(e, "inSourcesOne") : i(e, "inSourcesMany", { n: v }) })
          ] })
        ] })
      ]
    }
  );
}
const We = "agy-dart-ui-theme", Ue = "agy-dart-ui-palette", we = [
  "macaron",
  "sakura",
  "unit00",
  "kairos",
  "pandora",
  "echo3",
  "candy",
  "classic"
], va = ["auto", "light", "mocha"];
function Ve(t) {
  const e = String(t ?? "").trim().toLowerCase();
  return we.includes(e) ? e : "macaron";
}
function ze(t) {
  const e = String(t ?? "").trim().toLowerCase();
  return e === "light" || e === "mocha" || e === "auto" ? e : "auto";
}
function ke(t, e) {
  if (t === "mocha") return "mocha";
  if (t === "light") return "light";
  try {
    const a = e ?? (typeof window < "u" && typeof window.matchMedia == "function" ? (o) => window.matchMedia(o) : void 0);
    if (a && a("(prefers-color-scheme: dark)").matches)
      return "mocha";
  } catch {
  }
  return "light";
}
function ma(t, e, a = !1) {
  const o = Ve(t), l = e === "mocha";
  switch (o) {
    case "classic":
      return l ? "#09090f" : a ? "#eef2f6" : "#ffffff";
    case "sakura":
      return l ? "#1A0E14" : "#FFF5F8";
    case "unit00":
      return l ? "#0A141E" : "#F8FCFF";
    case "kairos":
      return l ? "#0E1117" : "#E9EDF3";
    case "pandora":
      return l ? "#14171D" : "#EDE1C5";
    case "echo3":
      return l ? "#0A0B1E" : "#E4EEF6";
    case "candy":
      return l ? "#111520" : "#F4F4F0";
    case "macaron":
    default:
      return l ? "#0F1116" : "#F4F4F0";
  }
}
function ga(t = typeof document < "u" ? document : null, e = typeof localStorage < "u" ? localStorage : null) {
  const a = t?.documentElement?.getAttribute("data-saved-theme-mode")?.trim().toLowerCase() ?? "";
  if (a === "light" || a === "mocha" || a === "auto")
    return a;
  try {
    if (e)
      return ze(e.getItem(We));
  } catch {
  }
  return "auto";
}
function ya(t = typeof document < "u" ? document : null, e = typeof localStorage < "u" ? localStorage : null) {
  const a = t?.documentElement?.getAttribute("data-saved-palette")?.trim().toLowerCase() ?? "";
  if (we.includes(a))
    return a;
  try {
    if (e)
      return Ve(e.getItem(Ue));
  } catch {
  }
  return "macaron";
}
function ve(t, e = {}) {
  const a = ze(t), o = ke(a, e.matchMediaFn), l = e.doc !== void 0 ? e.doc : typeof document < "u" ? document : null, r = e.storage !== void 0 ? e.storage : typeof localStorage < "u" ? localStorage : null, d = l?.documentElement;
  if (d && (d.dataset.themeMode = a, d.setAttribute("data-theme", o), (e.persist || d.getAttribute("data-saved-theme-mode")) && d.setAttribute("data-saved-theme-mode", a)), e.persist)
    try {
      r?.setItem(We, a);
    } catch {
    }
  return { themeMode: a, effectiveTheme: o };
}
function Ie(t, e = {}) {
  const a = Ve(t), o = e.doc !== void 0 ? e.doc : typeof document < "u" ? document : null, l = e.storage !== void 0 ? e.storage : typeof localStorage < "u" ? localStorage : null, r = o?.documentElement;
  if (r && (r.setAttribute("data-palette", a), (e.persist || r.getAttribute("data-saved-palette")) && r.setAttribute("data-saved-palette", a)), e.persist)
    try {
      l?.setItem(Ue, a);
    } catch {
    }
  return a;
}
function Z(t, e, a = typeof document < "u" ? document : null) {
  const o = a?.documentElement?.getAttribute("data-popout") === "1", l = ma(t, e, o);
  if (a) {
    let r = a.getElementById("theme-color-meta") ?? a.querySelector('meta[name="theme-color"]');
    !r && a.head && (r = a.createElement("meta"), r.id = "theme-color-meta", r.setAttribute("name", "theme-color"), a.head.appendChild(r)), r?.setAttribute("content", l);
  }
  return l;
}
function _a(t = {}) {
  const e = t.doc !== void 0 ? t.doc : typeof document < "u" ? document : null, a = t.storage !== void 0 ? t.storage : typeof localStorage < "u" ? localStorage : null, o = t.win !== void 0 ? t.win : typeof window < "u" ? window : null;
  let l = ga(e, a), r = ya(e, a);
  try {
    const u = t.search ?? o?.location?.search ?? "", v = new URLSearchParams(u);
    if (v.get("popout") === "1" && v.get("frameless") === "1") {
      const b = v.get("theme")?.trim().toLowerCase();
      (b === "light" || b === "mocha") && (l = b);
      const s = v.get("palette")?.trim().toLowerCase();
      s && we.includes(s) && (r = s);
    }
  } catch {
  }
  const d = o && typeof o.matchMedia == "function" ? (u) => o.matchMedia(u) : void 0, { effectiveTheme: p } = ve(l, { doc: e, storage: a, matchMediaFn: d });
  Ie(r, { doc: e, storage: a }), Z(r, p, e);
  const f = [];
  if (o && typeof o.addEventListener == "function") {
    const u = (v) => {
      if (v.key === Ue && v.newValue) {
        r = Ie(v.newValue, { doc: e, storage: a });
        const b = ke(l, d);
        Z(r, b, e), t.onChange?.({ themeMode: l, effectiveTheme: b, palette: r });
      } else if (v.key === We && v.newValue) {
        const b = ve(v.newValue, { doc: e, storage: a, matchMediaFn: d });
        l = b.themeMode, Z(r, b.effectiveTheme, e), t.onChange?.({ themeMode: l, effectiveTheme: b.effectiveTheme, palette: r });
      }
    };
    if (o.addEventListener("storage", u), f.push(() => o.removeEventListener("storage", u)), typeof o.matchMedia == "function") {
      const v = o.matchMedia("(prefers-color-scheme: dark)"), b = () => {
        if (ze(e?.documentElement?.dataset.themeMode ?? l) === "auto") {
          const h = ve("auto", { doc: e, storage: a, matchMediaFn: d });
          Z(r, h.effectiveTheme, e), t.onChange?.({ themeMode: h.themeMode, effectiveTheme: h.effectiveTheme, palette: r });
        }
      };
      typeof v.addEventListener == "function" && (v.addEventListener("change", b), f.push(() => v.removeEventListener("change", b)));
    }
  }
  return () => {
    for (const u of f) u();
  };
}
const ka = [
  { id: "kv-cache-card", fullKey: "navCtxOverview", shortKey: "navCtxShort" },
  { id: "safety-audit-card", fullKey: "navSafetyMonitor", shortKey: "navSafetyShort" },
  { id: "watchdog-card", fullKey: "navWatchdog", shortKey: "navWatchdogShort" },
  { id: "savings-breakdown-card", fullKey: "navSavings", shortKey: "navSavingsShort" },
  { id: "search-inspector-card", fullKey: "navSearch", shortKey: "navSearchShort" },
  { id: "exempt-accordion", fullKey: "navExempt", shortKey: "navExemptShort" },
  { id: "gates-health-accordion", fullKey: "navHealth", shortKey: "navHealthShort" }
], Le = {
  macaron: "paletteMacaron",
  sakura: "paletteSakura",
  unit00: "paletteUnit00",
  kairos: "paletteKairos",
  pandora: "palettePandora",
  echo3: "paletteEcho3",
  candy: "paletteCandy",
  classic: "paletteClassic"
}, dt = {
  auto: "themeModeAutoShort",
  light: "themeModeLight",
  mocha: "themeModeMochaShort"
}, ut = [
  { id: "auto", key: "updateSourceAuto" },
  { id: "official", key: "updateSourceOfficial" },
  { id: "cn", key: "updateSourceCn" }
];
function pt(t) {
  return t <= 15 ? "quota-mini-fill is-danger" : t <= 35 ? "quota-mini-fill is-warn" : "quota-mini-fill";
}
function ba({ state: t, store: e }) {
  const { locale: a } = t, o = Qt(null), [l, r] = Pt(!1);
  fe(() => {
    const y = o.current;
    if (!y || typeof ResizeObserver > "u") return;
    const L = new ResizeObserver((c) => {
      const g = c[0]?.contentRect?.width ?? 800;
      r(g < 560);
    });
    return L.observe(y), () => L.disconnect();
  }, []);
  const d = t.quota && "quota" in t.quota ? t.quota.quota : t.island?.quota, p = d?.gemini ?? d?.thirdParty ?? null, f = p?.fiveHour?.remainingPct, u = p?.weekly?.remainingPct, v = p?.fiveHour?.resetAtMs ?? 0, b = p?.weekly?.resetAtMs ?? 0, s = typeof f == "number" || typeof u == "number", h = !!t.island?.keepalive?.enabled, k = t.island?.keepalive?.usedCount ?? 0, S = t.island?.keepalive?.maxCount ?? t.globalKeepaliveMax ?? 0, w = t.island?.activeConversationTitle?.trim() ?? "", C = t.autoFollow ? w ? i(a, "autoFollowOnWithTargetLabel", { target: w }) : i(a, "autoFollowOnLabel") : w ? i(a, "autoFollowLockedWithTargetLabel", { target: w }) : i(a, "autoFollowLockedLabel"), _ = t.versionStatus, E = !!(_ && _.ok && !("error" in _)) && _ && "latestVersion" in _ && !!_.latestVersion && _.latestVersion !== _.currentVersion, P = _ && "error" in _ ? _.error : "", A = !t.versionBannerDismissed && (!!E || !!P), $ = t.disconnected ? i(a, "disconnected") : t.refreshing || t.loading ? i(a, "updating") : i(a, "updatedAt", {
    t: t.lastUpdatedMs ? new Date(t.lastUpdatedMs).toLocaleTimeString([], {
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit"
    }) : "--"
  }), x = t.scope === "app" ? i(a, "scopeBannerApp") : t.scope === "lifetime" ? i(a, "scopeBannerLifetime") : i(a, "scopeBannerConv"), K = t.popoutState === "opening" ? i(a, "popoutOpeningLabel") : t.popoutState === "opened" ? i(a, "popoutOpenedLabel") : t.popoutState === "focused" ? i(a, "popoutFocusedLabel") : t.popoutState === "failed" ? i(a, "popoutFailedLabel") : i(a, "popoutOpenLabel");
  return /* @__PURE__ */ n("header", { class: "topbar", role: "banner", children: [
    /* @__PURE__ */ n("div", { class: "topbar-row", children: [
      /* @__PURE__ */ n("div", { class: "topbar-left", children: [
        /* @__PURE__ */ n("h1", { class: "brand-title", children: [
          /* @__PURE__ */ n("span", { class: "brand-dot", "aria-hidden": "true" }),
          /* @__PURE__ */ n("span", { "data-i18n": "appTitle", children: i(a, "appTitle") })
        ] }),
        /* @__PURE__ */ n(
          "span",
          {
            id: "dashboard-version",
            class: "version-pill",
            title: i(a, "versionTip"),
            children: t.version
          }
        ),
        /* @__PURE__ */ n(
          "button",
          {
            id: "version-check-btn",
            type: "button",
            class: "btn btn-sm",
            disabled: t.versionChecking,
            title: i(a, "versionCheckTip"),
            onClick: () => void e.checkForUpdates(),
            "data-popout-hide": "true",
            children: t.versionChecking ? i(a, "versionCheckingBtn") : E && _ && "latestVersion" in _ && _.latestVersion ? i(a, "versionUpdateAvailableBtn", { version: _.latestVersion }) : i(a, "versionCheckBtn")
          }
        ),
        /* @__PURE__ */ n(
          "button",
          {
            id: "auto-update-install-btn",
            type: "button",
            class: `toggle-chip ${t.autoUpdateEnabled ? "is-on" : ""}`,
            "aria-pressed": t.autoUpdateEnabled,
            title: i(a, "autoUpdateInstallTip"),
            onClick: () => e.toggleAutoUpdate(),
            "data-popout-hide": "true",
            children: [
              i(a, "autoUpdateInstallLabel"),
              ":",
              " ",
              i(a, t.autoUpdateEnabled ? "stateOn" : "stateOff")
            ]
          }
        ),
        /* @__PURE__ */ n("div", { class: "fold-wrap", id: "update-source-fold", "data-popout-hide": "true", children: [
          /* @__PURE__ */ n(
            "button",
            {
              id: "update-source-btn",
              type: "button",
              class: "btn btn-sm",
              "aria-expanded": t.updateSourceMenuOpen,
              title: i(a, "updateSourceTip"),
              onClick: () => e.setUpdateSourceMenuOpen(!t.updateSourceMenuOpen),
              children: [
                i(a, "updateSourceTip"),
                ":",
                " ",
                i(
                  a,
                  ut.find((y) => y.id === t.updateSource)?.key ?? "updateSourceAuto"
                )
              ]
            }
          ),
          t.updateSourceMenuOpen && /* @__PURE__ */ n("div", { class: "fold-menu", id: "update-source-menu", role: "menu", children: [
            /* @__PURE__ */ n("div", { class: "fold-section-title", children: i(a, "updateSourceTip") }),
            ut.map((y) => /* @__PURE__ */ n(
              "button",
              {
                type: "button",
                role: "menuitemradio",
                "aria-checked": t.updateSource === y.id,
                class: `appearance-option ${t.updateSource === y.id ? "is-active" : ""}`,
                onClick: () => e.setUpdateSource(y.id),
                children: i(a, y.key)
              },
              y.id
            ))
          ] })
        ] })
      ] }),
      /* @__PURE__ */ n("div", { class: "topbar-right", children: [
        /* @__PURE__ */ n(
          "button",
          {
            id: "quota-header-card",
            type: "button",
            class: "quota-header-card",
            title: t.quotaRefreshing ? i(a, "quotaTipRefreshing") : t.quotaStale ? i(a, "quotaTipStale") : i(a, "quotaTipSynced", {
              ago: ra(t.quotaFetchedAtMs, a)
            }),
            onClick: () => void e.refreshQuota(),
            children: [
              /* @__PURE__ */ n(
                "span",
                {
                  class: `quota-dot ${t.quotaRefreshing ? "is-busy" : t.quotaStale ? "is-stale" : ""}`,
                  "aria-hidden": "true"
                }
              ),
              s ? /* @__PURE__ */ n(X, { children: [
                /* @__PURE__ */ n("span", { class: "quota-window-item tabular", children: [
                  /* @__PURE__ */ n("span", { children: i(a, "quota5hShort") }),
                  /* @__PURE__ */ n("span", { class: "quota-mini-bar", children: /* @__PURE__ */ n(
                    "span",
                    {
                      class: pt(f ?? 100),
                      style: { width: `${Math.max(0, Math.min(100, f ?? 100))}%` }
                    }
                  ) }),
                  /* @__PURE__ */ n("span", { children: [
                    f ?? "--",
                    "%"
                  ] }),
                  /* @__PURE__ */ n("span", { children: st(v, f ?? 100, a) })
                ] }),
                /* @__PURE__ */ n("span", { class: "quota-window-item tabular", "data-popout-hide": "true", children: [
                  /* @__PURE__ */ n("span", { children: i(a, "quotaWkShort") }),
                  /* @__PURE__ */ n("span", { class: "quota-mini-bar", children: /* @__PURE__ */ n(
                    "span",
                    {
                      class: pt(u ?? 100),
                      style: { width: `${Math.max(0, Math.min(100, u ?? 100))}%` }
                    }
                  ) }),
                  /* @__PURE__ */ n("span", { children: [
                    u ?? "--",
                    "%"
                  ] }),
                  /* @__PURE__ */ n("span", { children: st(b, u ?? 100, a) })
                ] })
              ] }) : /* @__PURE__ */ n("span", { children: i(a, "quotaClickRefreshTip") })
            ]
          }
        ),
        /* @__PURE__ */ n(
          "button",
          {
            id: "auto-follow-chip",
            type: "button",
            class: `toggle-chip ${t.autoFollow ? "is-on" : ""}`,
            "aria-pressed": t.autoFollow,
            title: i(a, t.autoFollow ? "autoFollowOnTip" : "autoFollowLockedTip"),
            onClick: () => void e.toggleAutoFollow(),
            children: C
          }
        ),
        /* @__PURE__ */ n(
          "div",
          {
            id: "kv-keepalive-group",
            class: `keepalive-group ${h ? "is-on" : ""}`,
            children: [
              /* @__PURE__ */ n(
                "button",
                {
                  id: "kv-keepalive-toggle-btn",
                  type: "button",
                  class: "keepalive-pill-btn",
                  title: i(a, "kvKeepaliveTip"),
                  onClick: () => void e.setTtlKeepalive({
                    enabled: !h,
                    maxCount: Math.max(1, S || 3)
                  }),
                  children: [
                    /* @__PURE__ */ n("span", { class: "keepalive-dot", "aria-hidden": "true" }),
                    /* @__PURE__ */ n("span", { children: [
                      i(a, "kvKeepaliveLabel"),
                      " (",
                      k,
                      "/",
                      S,
                      ")"
                    ] })
                  ]
                }
              ),
              /* @__PURE__ */ n(
                "button",
                {
                  id: "kv-keepalive-menu-btn",
                  type: "button",
                  class: "keepalive-action-btn",
                  "aria-expanded": t.keepaliveMenuOpen,
                  onClick: () => e.setKeepaliveMenuOpen(!t.keepaliveMenuOpen),
                  children: "▾"
                }
              ),
              t.keepaliveMenuOpen && /* @__PURE__ */ n("div", { class: "fold-menu", id: "kv-keepalive-popover", role: "menu", children: [
                /* @__PURE__ */ n("div", { class: "fold-section-title", children: i(a, "kvKeepaliveMaxTip") }),
                /* @__PURE__ */ n("div", { class: "theme-mode-row", children: [1, 3, 5, 10].map((y) => /* @__PURE__ */ n(
                  "button",
                  {
                    type: "button",
                    class: `appearance-option ${S === y ? "is-active" : ""}`,
                    onClick: () => {
                      e.setKeepaliveMenuOpen(!1), e.setTtlKeepalive({ enabled: !0, maxCount: y });
                    },
                    children: [
                      y,
                      "×"
                    ]
                  },
                  y
                )) }),
                /* @__PURE__ */ n("div", { class: "theme-mode-row", children: [
                  /* @__PURE__ */ n(
                    "button",
                    {
                      type: "button",
                      class: "appearance-option",
                      onClick: () => {
                        e.setKeepaliveMenuOpen(!1), e.setTtlKeepalive({ resetCount: !0 });
                      },
                      children: i(a, "kvKeepaliveResetTip")
                    }
                  ),
                  /* @__PURE__ */ n(
                    "button",
                    {
                      type: "button",
                      class: "appearance-option",
                      onClick: () => {
                        e.setKeepaliveMenuOpen(!1), e.setTtlKeepalive({ followGlobal: !0 });
                      },
                      children: i(a, "kvKeepaliveFollowBtn")
                    }
                  )
                ] })
              ] })
            ]
          }
        ),
        t.isPopoutWindow ? /* @__PURE__ */ n(
          "button",
          {
            id: "popout-pin-btn",
            type: "button",
            class: `toggle-chip ${t.popoutPinned ? "is-on" : ""}`,
            "aria-pressed": t.popoutPinned,
            title: i(a, t.popoutPinned ? "popoutPinOnTip" : "popoutPinOffTip"),
            onClick: () => void e.togglePopoutPin(),
            children: t.popoutPinned ? "Pinned" : "Pin"
          }
        ) : /* @__PURE__ */ n(
          "button",
          {
            id: "popout-window-btn",
            type: "button",
            class: "btn btn-sm",
            title: i(a, "popoutOpenTip"),
            onClick: () => void e.openPopoutWindow(),
            "data-popout-hide": "true",
            children: [
              /* @__PURE__ */ n(da, {}),
              /* @__PURE__ */ n("span", { children: K })
            ]
          }
        ),
        /* @__PURE__ */ n(
          "a",
          {
            id: "github-star-link",
            class: "btn btn-sm",
            href: "https://github.com/Oranpeel/agy-dart",
            target: "_blank",
            rel: "noopener noreferrer",
            title: i(a, "starHeaderTip"),
            "data-popout-hide": "true",
            children: [
              /* @__PURE__ */ n(ca, {}),
              /* @__PURE__ */ n("span", { children: i(a, "starHeaderLabel") })
            ]
          }
        ),
        /* @__PURE__ */ n("div", { class: "seg-toggle", role: "group", "aria-label": "Language", children: [
          /* @__PURE__ */ n(
            "button",
            {
              id: "lang-zh-btn",
              type: "button",
              class: `seg-btn ${a === "zh" ? "is-active" : ""}`,
              "aria-pressed": a === "zh",
              onClick: () => void e.setLocale("zh"),
              children: "中文"
            }
          ),
          /* @__PURE__ */ n(
            "button",
            {
              id: "lang-en-btn",
              type: "button",
              class: `seg-btn ${a === "en" ? "is-active" : ""}`,
              "aria-pressed": a === "en",
              onClick: () => void e.setLocale("en"),
              children: "EN"
            }
          )
        ] }),
        /* @__PURE__ */ n("div", { class: "fold-wrap", id: "appearance-menu-fold", children: [
          /* @__PURE__ */ n(
            "button",
            {
              id: "appearance-menu-btn",
              type: "button",
              class: "btn btn-sm",
              "aria-expanded": t.appearanceMenuOpen,
              "aria-label": i(a, "appearanceMenuLabel"),
              title: i(a, "appearanceMenuTip", {
                palette: i(a, Le[t.palette]),
                mode: i(a, dt[t.themeMode])
              }),
              onClick: () => e.setAppearanceMenuOpen(!t.appearanceMenuOpen),
              children: [
                /* @__PURE__ */ n(la, {}),
                /* @__PURE__ */ n("span", { class: "palette-swatch", "data-swatch": t.palette, "aria-hidden": "true" }),
                /* @__PURE__ */ n("span", { children: i(a, Le[t.palette]) })
              ]
            }
          ),
          t.appearanceMenuOpen && /* @__PURE__ */ n("div", { class: "fold-menu", id: "appearance-menu", role: "dialog", children: [
            /* @__PURE__ */ n("div", { children: [
              /* @__PURE__ */ n("div", { class: "fold-section-title", children: i(a, "appearancePaletteSection") }),
              /* @__PURE__ */ n("div", { class: "appearance-grid", children: we.map((y) => /* @__PURE__ */ n(
                "button",
                {
                  id: `appearance-palette-${y}`,
                  type: "button",
                  class: `appearance-option ${t.palette === y ? "is-active" : ""}`,
                  "aria-pressed": t.palette === y,
                  onClick: () => void e.selectPalette(y),
                  children: [
                    /* @__PURE__ */ n("span", { class: "palette-swatch", "data-swatch": y, "aria-hidden": "true" }),
                    /* @__PURE__ */ n("span", { children: i(a, Le[y]) })
                  ]
                },
                y
              )) })
            ] }),
            /* @__PURE__ */ n("div", { children: [
              /* @__PURE__ */ n("div", { class: "fold-section-title", children: i(a, "appearanceThemeSection") }),
              /* @__PURE__ */ n("div", { class: "theme-mode-row", children: va.map((y) => /* @__PURE__ */ n(
                "button",
                {
                  id: `appearance-theme-${y}`,
                  type: "button",
                  class: `appearance-option ${t.themeMode === y ? "is-active" : ""}`,
                  "aria-pressed": t.themeMode === y,
                  onClick: () => void e.selectThemeMode(y),
                  children: i(a, dt[y])
                },
                y
              )) })
            ] })
          ] })
        ] })
      ] })
    ] }),
    A && /* @__PURE__ */ n(
      "div",
      {
        id: "version-update-banner",
        class: `version-update-banner ${P ? "is-error" : ""}`,
        role: "status",
        children: [
          /* @__PURE__ */ n("span", { children: P ? i(a, "errorPrefix", { msg: P }) : _ && _.ok && "currentVersion" in _ && "latestVersion" in _ ? i(a, "versionAvailable", {
            current: _.currentVersion ?? t.version,
            latest: _.latestVersion ?? ""
          }) : i(a, "versionUpToDate", { version: t.version }) }),
          /* @__PURE__ */ n("div", { class: "card-actions", children: [
            _ && _.ok && "releaseUrl" in _ && _.releaseUrl && /* @__PURE__ */ n(
              "a",
              {
                class: "btn btn-sm",
                href: _.releaseUrl,
                target: "_blank",
                rel: "noopener noreferrer",
                children: i(a, "versionReleaseBtn")
              }
            ),
            /* @__PURE__ */ n(
              "button",
              {
                type: "button",
                class: "btn btn-sm btn-ghost",
                onClick: () => e.dismissVersionBanner(),
                children: i(a, "versionDismissBtn")
              }
            )
          ] })
        ]
      }
    ),
    /* @__PURE__ */ n("div", { class: "topbar-subrow", children: [
      /* @__PURE__ */ n(
        "nav",
        {
          ref: o,
          class: `section-jump-strip ${l ? "is-compact" : ""}`,
          "data-section-jump-strip": "true",
          "aria-label": i(a, "sectionNavTip"),
          "data-popout-hide": "true",
          children: ka.map((y) => {
            const L = t.activeSection === y.id;
            return /* @__PURE__ */ n(
              "a",
              {
                href: `#${y.id}`,
                "data-nav-target": y.id,
                class: `section-jump-chip ${L ? "is-active" : ""}`,
                "aria-current": L ? "true" : void 0,
                onClick: (c) => {
                  c.preventDefault(), e.jumpToSection(y.id);
                },
                children: [
                  /* @__PURE__ */ n("span", { class: "jump-label-full", children: i(a, y.fullKey) }),
                  /* @__PURE__ */ n("span", { class: "jump-label-short", children: i(a, y.shortKey) })
                ]
              },
              y.id
            );
          })
        }
      ),
      /* @__PURE__ */ n("div", { id: "scope-switcher-row", class: "scope-switcher-row", "data-popout-hide": "true", children: [
        /* @__PURE__ */ n("div", { class: "scope-label-group", children: [
          /* @__PURE__ */ n("span", { class: "scope-label", children: i(a, "showingStatsFor") }),
          /* @__PURE__ */ n("div", { class: "seg-toggle", role: "group", "aria-label": i(a, "showingStatsFor"), children: [
            ["conversation", "scopeConv", "scopeConvTip"],
            ["app", "scopeApp", "scopeAppTip"],
            ["lifetime", "scopeLifetime", "scopeLifetimeTip"]
          ].map(([y, L, c]) => /* @__PURE__ */ n(
            "button",
            {
              id: `scope-${y}-btn`,
              type: "button",
              class: `seg-btn ${t.scope === y ? "is-active" : ""}`,
              "aria-pressed": t.scope === y,
              title: i(a, c),
              onClick: () => void e.setScope(y),
              children: i(a, L)
            },
            y
          )) }),
          /* @__PURE__ */ n("span", { class: "scope-banner-badge", children: x })
        ] }),
        /* @__PURE__ */ n("div", { class: "freshness-bar", children: [
          /* @__PURE__ */ n(
            "span",
            {
              class: `freshness-dot ${t.disconnected ? "is-disconnected" : t.refreshing ? "is-busy" : ""}`,
              "aria-hidden": "true"
            }
          ),
          /* @__PURE__ */ n("span", { id: "last-updated-text", class: "tabular", children: $ }),
          /* @__PURE__ */ n(
            "button",
            {
              id: "refresh-now-btn",
              type: "button",
              class: "btn btn-sm btn-ghost",
              disabled: t.refreshing,
              onClick: () => void e.refreshAll(!0),
              children: [
                /* @__PURE__ */ n(Ge, {}),
                /* @__PURE__ */ n("span", { children: i(a, t.refreshing ? "refreshingBtn" : "refreshBtn") })
              ]
            }
          )
        ] })
      ] })
    ] })
  ] });
}
const Ta = [
  "kv-cache-card",
  "safety-audit-card",
  "watchdog-card",
  "savings-breakdown-card",
  "search-inspector-card",
  "exempt-accordion",
  "gates-health-accordion"
];
function wa({ store: t }) {
  const [e, a] = Pt(() => t.getState());
  return fe(() => (a(t.getState()), t.subscribe(() => {
    a(t.getState());
  })), [t]), fe(() => {
    const o = (r) => {
      r.key === "Escape" && (t.setAppearanceMenuOpen(!1), t.setUpdateSourceMenuOpen(!1), t.setKeepaliveMenuOpen(!1));
    }, l = (r) => {
      const d = r.target;
      d && (d.closest("#appearance-menu-fold") || t.setAppearanceMenuOpen(!1), d.closest("#update-source-fold") || t.setUpdateSourceMenuOpen(!1), d.closest("#kv-keepalive-group") || t.setKeepaliveMenuOpen(!1));
    };
    return document.addEventListener("keydown", o), document.addEventListener("click", l), () => {
      document.removeEventListener("keydown", o), document.removeEventListener("click", l);
    };
  }, [t]), fe(() => {
    if (typeof IntersectionObserver > "u") return;
    const o = new IntersectionObserver(
      (l) => {
        for (const r of l)
          if (r.isIntersecting && r.target.id) {
            t.setActiveSection(r.target.id);
            break;
          }
      },
      { rootMargin: "-20% 0px -65% 0px", threshold: 0.01 }
    );
    for (const l of Ta) {
      const r = document.getElementById(l);
      r && o.observe(r);
    }
    return () => o.disconnect();
  }, [t]), /* @__PURE__ */ n("div", { class: "shell", children: [
    /* @__PURE__ */ n(ba, { state: e, store: t }),
    /* @__PURE__ */ n("main", { class: "main-bands", children: [
      /* @__PURE__ */ n(ua, { state: e, store: t }),
      /* @__PURE__ */ n(fa, { state: e, store: t }),
      /* @__PURE__ */ n(ha, { state: e }),
      /* @__PURE__ */ n(pa, { state: e })
    ] })
  ] });
}
const It = "agy-dart-handoff-greeting", ft = ["baby", "partner", "wingman", "none", "custom"], Ca = 24, Sa = {
  baby: { zh: "宝宝", en: "Sweetie" },
  partner: { zh: "伙伴", en: "Partner" },
  wingman: { zh: "战友", en: "Wingman" }
}, ht = /^[\s,，、:：!！?？。.\-—~～]+|[\s,，、:：!！?？。.\-—~～]+$/g, Ea = [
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
function Nt(t) {
  const e = t.replace(/[\x00-\x1f\x7f]/g, " ").replace(/["'`「」『』<>]/g, "").replace(/\s+/g, " ").replace(ht, "");
  return e ? Array.from(e).slice(0, Ca).join("").replace(ht, "") : "";
}
function Ce(t) {
  const e = { mode: "baby", custom: "" };
  if (!t || typeof t != "object" || Array.isArray(t)) {
    if (typeof t == "string") {
      const d = t.trim();
      if (!d) return e;
      try {
        return Ce(JSON.parse(d));
      } catch {
        const p = d.toLowerCase();
        return ft.includes(p) ? { mode: p, custom: "" } : e;
      }
    }
    return e;
  }
  const a = t, o = typeof a.mode == "string" ? a.mode.trim().toLowerCase() : "", l = ft.includes(o) ? o : "baby", r = typeof a.custom == "string" ? Nt(a.custom) : "";
  return { mode: l, custom: r };
}
function Ba(t = typeof localStorage < "u" ? localStorage : null) {
  try {
    const e = t?.getItem(It);
    if (e) return Ce(e);
  } catch {
  }
  return { mode: "baby", custom: "" };
}
function vt(t, e = typeof localStorage < "u" ? localStorage : null) {
  const a = Ce(t);
  try {
    e?.setItem(It, JSON.stringify(a));
  } catch {
  }
  return a;
}
function Ma(t, e) {
  const a = Ce(t);
  if (a.mode === "none") return "";
  if (a.mode === "custom") return a.custom;
  const o = Sa[a.mode];
  return e === "zh" ? o.zh : o.en;
}
function mt(t) {
  let e = t;
  for (const a of Ea)
    e = e.replace(a.re, a.replacement);
  return e;
}
function z(t) {
  const e = t.replace(/[\r\n]+/g, " ").trim(), o = (e.match(/`+/g) ?? []).reduce((d, p) => Math.max(d, p.length), 0), l = "`".repeat(o + 1);
  return e.startsWith("`") || e.endsWith("`") || e.startsWith(" ") && e.endsWith(" ") && e.trim().length > 0 ? `${l} ${e} ${l}` : `${l}${e}${l}`;
}
function Aa(t, e, a) {
  const o = e === "zh", l = Ma(a, e), r = [];
  if (t.sessionId) {
    const f = mt(t.sessionId);
    r.push(o ? `- 检查点 Session：${z(f)}` : `- Checkpoint Session: ${z(f)}`);
  }
  if (t.workspace && r.push(o ? `- 工作区：${z(t.workspace)}` : `- Workspace: ${z(t.workspace)}`), t.branch && r.push(o ? `- Git 分支：${z(t.branch)}` : `- Git Branch: ${z(t.branch)}`), t.checkpoint?.modifiedFiles?.length) {
    const f = t.checkpoint.modifiedFiles.slice(0, 12).map((u) => z(mt(u))).join(", ");
    r.push(
      o ? `- 本轮已改文件（${t.checkpoint.modifiedFileCount} 个）：${f}` : `- Modified Files (${t.checkpoint.modifiedFileCount}): ${f}`
    );
  }
  if (t.recentSources?.length) {
    const f = t.recentSources.slice(0, 6).map((u) => `${z(u.id)} (${u.label})`).join(", ");
    r.push(o ? `- 索引句柄：${f}` : `- FTS5 Handles: ${f}`);
  }
  t.openTasks?.length && r.push(
    o ? `- 待办任务：${t.openTasks.slice(0, 5).join("；")}` : `- Next Open Tasks: ${t.openTasks.slice(0, 5).join("; ")}`
  );
  const d = o ? l ? `${l}，请为新窗口写一份可直接使用的 Markdown 交接单，控制在 800 字以内。仅输出交接单正文（不要寒暄或解释），第一句直接以「${l}，」开头，保留下方事实锚点。` : "请为新窗口写一份可直接使用的 Markdown 交接单，控制在 800 字以内。仅输出交接单正文（不要寒暄或解释），保留下方事实锚点。" : l ? `${l}, please write a ready-to-use Markdown handoff brief for a fresh window in under 800 words. Output only the brief itself, starting the first sentence with "${l},", and preserve the factual anchors below.` : "Please write a ready-to-use Markdown handoff brief for a fresh window in under 800 words. Output only the brief itself, and preserve the factual anchors below.";
  return r.length === 0 ? d : `${d}

${o ? "事实锚点与恢复指令：" : "Factual Anchors & Resume Commands:"}
${r.join(`
`)}`;
}
function xa(t, e) {
  const a = [];
  t.branch && a.push(`branch=${t.branch}`), t.checkpoint?.modifiedFiles?.length && a.push(`files=${t.checkpoint.modifiedFiles.slice(0, 6).join(",")}`), t.checkpoint?.lastTest && !t.checkpoint.lastTest.ok && a.push(`failingTest=${t.checkpoint.lastTest.command}`), t.checkpoint?.lastBuild && !t.checkpoint.lastBuild.ok && a.push(`failingBuild=${t.checkpoint.lastBuild.command}`), t.sessionId && a.push(`ctx_resume(${t.sessionId})`);
  const o = a.length > 0 ? ` [${a.join(" | ")}]` : "";
  return e === "zh" ? `/compact 保留红线约束、已改文件、失败报错与待办，压缩后使用 ctx_resume 恢复${o}` : `/compact preserve constraints, modified files, failing checks & open tasks, then recover via ctx_resume${o}`;
}
const Kt = "agy-dart-update-source", gt = "agy-dart-auto-update", yt = "agy-dart-ttl-notify", _t = "agy-dart-safety-burn-alert";
function Oe(t, e, a = !1) {
  try {
    const o = t?.getItem(e);
    if (o === "1" || o === "true") return !0;
    if (o === "0" || o === "false") return !1;
  } catch {
  }
  return a;
}
function Pe(t, e, a) {
  try {
    t?.setItem(e, a ? "1" : "0");
  } catch {
  }
}
function La(t) {
  try {
    const e = t?.getItem(Kt);
    if (e === "official" || e === "cn" || e === "auto") return e;
  } catch {
  }
  return "auto";
}
function Oa(t = {}) {
  const e = t.api ?? new Lt(), a = t.doc !== void 0 ? t.doc : typeof document < "u" ? document : null, o = t.storage !== void 0 ? t.storage : typeof localStorage < "u" ? localStorage : null, l = t.pollIntervalMs ?? 5e3, r = a?.documentElement?.getAttribute("data-popout") === "1", d = aa({
    search: typeof window < "u" ? window.location?.search ?? "" : "",
    storage: o
  });
  let p = "auto", f = "macaron", u = ke("auto"), v = !1;
  const b = _a({
    doc: a,
    storage: o,
    onChange: ({ themeMode: c, effectiveTheme: g, palette: M }) => {
      p = c, u = g, f = M, v && (s.themeMode !== c || s.palette !== M || s.effectiveTheme !== g) && m({ themeMode: c, palette: M, effectiveTheme: g });
    }
  });
  if (a) {
    const c = a.documentElement.getAttribute("data-theme-mode");
    (c === "auto" || c === "light" || c === "mocha") && (p = c);
    const g = a.documentElement.getAttribute("data-theme");
    (g === "light" || g === "mocha") && (u = g);
    const M = a.documentElement.getAttribute("data-palette");
    M && (f = M);
  }
  let s = {
    version: ia(a),
    locale: d,
    themeMode: p,
    palette: f,
    effectiveTheme: u,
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
    updateSource: La(o),
    autoUpdateEnabled: Oe(o, gt, !1),
    versionChecking: !1,
    versionInstalling: !1,
    versionBannerDismissed: !1,
    quotaRefreshing: !1,
    quotaStale: !1,
    quotaFetchedAtMs: 0,
    popoutState: "idle",
    popoutPinned: !1,
    isPopoutWindow: r,
    globalKeepaliveMax: 0,
    ttlNotifyEnabled: Oe(o, yt, !1),
    warmPending: !1,
    errorViewerOpen: !1,
    handoffOpen: !1,
    handoffLoading: !1,
    handoffError: "",
    handoffBrief: null,
    handoffGreeting: Ba(o),
    handoffCopyStatus: null,
    safetyDetailsOpen: !1,
    safetyRefreshing: !1,
    safetyBurnAlertEnabled: Oe(o, _t, !1),
    safetyCopyStatus: null
  };
  a && (a.documentElement.lang = s.locale, a.title = i(s.locale, "pageTitle"), Z(s.palette, s.effectiveTheme, a)), v = !0;
  const h = /* @__PURE__ */ new Set();
  let k = null, S = null, w = !1, C = null;
  function _() {
    for (const c of h) c();
  }
  function m(c) {
    s = { ...s, ...c }, _();
  }
  function E() {
    return !s.autoFollow && s.lockedConversationId ? s.lockedConversationId : s.island?.activeConversationId || s.stats?.sessionId || s.cacheDiag?.sessionId || "";
  }
  async function P(c, g, M, ee) {
    await Promise.allSettled([
      e.request("/api/watchdog/action", {
        action: "setUiAppearance",
        themeMode: c,
        palette: g,
        effectiveTheme: M
      }),
      e.request("/api/popout", {
        action: "setTheme",
        theme: M,
        palette: g,
        lang: ee
      })
    ]);
  }
  let A = !1;
  async function $() {
    if (!A) {
      A = !0;
      try {
        const c = await e.request("/api/quota");
        m({
          quota: c,
          quotaStale: !1,
          quotaFetchedAtMs: Date.now()
        });
      } catch {
      } finally {
        A = !1;
      }
    }
  }
  async function x(c = !1) {
    c && m({ refreshing: !0 });
    const g = E(), M = s.scope;
    $();
    const ee = e.request("/api/stats", {
      scope: M,
      ...g ? { sessionId: g } : {}
    }), Se = e.request("/api/doctor"), Ee = e.request("/api/cache-diag", g ? { sessionId: g } : void 0), H = e.request("/api/watchdog"), I = e.request("/api/resume", g ? { sessionId: g } : void 0), Y = e.request("/api/safety-audit"), J = e.request("/api/version"), [
      N,
      q,
      te,
      oe,
      ie,
      re,
      se
    ] = await Promise.allSettled([
      ee,
      Se,
      Ee,
      H,
      I,
      Y,
      J
    ]), T = {
      loading: !1,
      refreshing: !1
    };
    let F = !1, D = "";
    N.status === "fulfilled" ? (T.stats = N.value, F = !0, N.value.version && s.version === "--" && (T.version = N.value.version.startsWith("v") ? N.value.version : `v${N.value.version}`)) : D || (D = N.reason instanceof Error ? N.reason.message : String(N.reason)), q.status === "fulfilled" ? (T.doctor = q.value, F = !0) : D || (D = q.reason instanceof Error ? q.reason.message : String(q.reason)), te.status === "fulfilled" && (T.cacheDiag = te.value, F = !0), oe.status === "fulfilled" && (T.watchdog = oe.value, F = !0), ie.status === "fulfilled" && (T.resume = ie.value, F = !0), re.status === "fulfilled" && (T.safety = re.value, F = !0), se.status === "fulfilled" && (T.versionStatus = se.value, F = !0), F ? (T.disconnected = !1, T.lastError = "", T.lastUpdatedMs = Date.now()) : (T.disconnected = !0, T.lastError = D || i(s.locale, "disconnected")), m(T);
  }
  function K() {
    S?.stop(), S = e.connectIslandStream(
      {
        onSnapshot: (c) => {
          const g = {
            island: c,
            loading: !1,
            disconnected: !1,
            lastUpdatedMs: Date.now()
          };
          typeof c.autoFollow == "boolean" && (g.autoFollow = c.autoFollow), c.status?.alwaysOnTop !== void 0 && (g.popoutPinned = !!c.status.alwaysOnTop), c.quota && (!s.quota || "ok" in s.quota && s.quota.ok) && (g.quota = { ok: !0, quota: c.quota }), m(g);
        },
        onError: () => {
        }
      },
      {
        autoFollow: s.autoFollow,
        ...s.lockedConversationId ? { conversationId: s.lockedConversationId } : {}
      }
    );
  }
  return {
    getState: () => s,
    subscribe: (c) => (h.add(c), () => {
      h.delete(c);
    }),
    start: () => {
      w || (w = !0, x(!1), K(), k = setInterval(() => {
        x(!1);
      }, l));
    },
    stop: () => {
      w = !1, b(), S?.stop(), S = null, k && (clearInterval(k), k = null), C && (clearTimeout(C), C = null);
    },
    refreshAll: x,
    setLocale: async (c) => {
      na(c, o), a && (a.documentElement.lang = c, a.title = i(c, "pageTitle")), m({ locale: c }), await Promise.allSettled([
        e.request("/api/watchdog/action", { action: "setUiLang", lang: c }),
        e.request("/api/popout", {
          action: "setTheme",
          theme: s.effectiveTheme,
          palette: s.palette,
          lang: c
        })
      ]);
    },
    selectPalette: async (c) => {
      const g = Ie(c, { doc: a, storage: o, persist: !0 }), M = ke(s.themeMode);
      Z(g, M, a), m({ palette: g, effectiveTheme: M, appearanceMenuOpen: !1 }), await P(s.themeMode, g, M, s.locale);
    },
    selectThemeMode: async (c) => {
      const { themeMode: g, effectiveTheme: M } = ve(c, { doc: a, storage: o, persist: !0 });
      Z(s.palette, M, a), m({ themeMode: g, effectiveTheme: M, appearanceMenuOpen: !1 }), await P(g, s.palette, M, s.locale);
    },
    setAppearanceMenuOpen: (c) => {
      m({
        appearanceMenuOpen: c,
        updateSourceMenuOpen: c ? !1 : s.updateSourceMenuOpen,
        keepaliveMenuOpen: c ? !1 : s.keepaliveMenuOpen
      });
    },
    setUpdateSourceMenuOpen: (c) => {
      m({
        updateSourceMenuOpen: c,
        appearanceMenuOpen: c ? !1 : s.appearanceMenuOpen,
        keepaliveMenuOpen: c ? !1 : s.keepaliveMenuOpen
      });
    },
    setKeepaliveMenuOpen: (c) => {
      m({
        keepaliveMenuOpen: c,
        appearanceMenuOpen: c ? !1 : s.appearanceMenuOpen,
        updateSourceMenuOpen: c ? !1 : s.updateSourceMenuOpen
      });
    },
    setUpdateSource: (c) => {
      try {
        o?.setItem(Kt, c);
      } catch {
      }
      m({ updateSource: c, updateSourceMenuOpen: !1 });
    },
    toggleAutoUpdate: () => {
      const c = !s.autoUpdateEnabled;
      Pe(o, gt, c), m({ autoUpdateEnabled: c });
    },
    checkForUpdates: async () => {
      m({ versionChecking: !0, versionBannerDismissed: !1 });
      try {
        const c = await e.request("/api/version", { force: !0 });
        m({ versionStatus: c, versionChecking: !1 });
      } catch (c) {
        const g = c instanceof Error ? c.message : i(s.locale, "versionCheckFailed");
        m({
          versionChecking: !1,
          versionStatus: {
            ok: !1,
            status: "error",
            currentVersion: s.version,
            reason: "fetch_failed",
            error: g,
            state: {
              status: "error",
              busy: !1,
              currentVersion: s.version,
              latestVersion: "",
              lastCheckAt: (/* @__PURE__ */ new Date()).toISOString(),
              lastError: g,
              restartRequired: !1
            }
          }
        });
      }
    },
    dismissVersionBanner: () => {
      m({ versionBannerDismissed: !0 });
    },
    setScope: async (c) => {
      s.scope !== c && (m({ scope: c }), await x(!0));
    },
    toggleAutoFollow: async () => {
      const c = !s.autoFollow, g = c ? "" : E();
      m({ autoFollow: c, lockedConversationId: g }), K(), await x(!1);
    },
    refreshQuota: async () => {
      m({ quotaRefreshing: !0 });
      try {
        const c = await e.request("/api/quota", { refresh: !0 });
        m({
          quota: c,
          quotaRefreshing: !1,
          quotaStale: !1,
          quotaFetchedAtMs: Date.now()
        });
      } catch {
        m({ quotaRefreshing: !1, quotaStale: !0 });
      }
    },
    openPopoutWindow: async () => {
      m({ popoutState: "opening" });
      try {
        await e.request("/api/popout", { action: "open" }), m({ popoutState: "opened" });
      } catch {
        m({ popoutState: "failed" });
      }
    },
    togglePopoutPin: async () => {
      const c = !s.popoutPinned;
      m({ popoutPinned: c }), await Promise.allSettled([
        e.request("/api/popout", { action: "setAlwaysOnTop", alwaysOnTop: c })
      ]);
    },
    jumpToSection: (c) => {
      m({ activeSection: c });
      const g = a?.getElementById(c);
      g && typeof g.scrollIntoView == "function" && g.scrollIntoView({ behavior: "smooth", block: "start" });
    },
    setActiveSection: (c) => {
      s.activeSection !== c && m({ activeSection: c });
    },
    setGlobalKeepalive: async (c) => {
      const g = Math.max(0, Math.min(20, Math.round(c)));
      m({ globalKeepaliveMax: g }), await Promise.allSettled([
        e.request("/api/watchdog/action", {
          action: "setGlobalKeepalive",
          maxCount: g,
          enabled: g > 0
        })
      ]);
    },
    setTtlKeepalive: async (c) => {
      const g = E();
      await Promise.allSettled([
        e.request("/api/watchdog/action", {
          action: c.resetCount ? "resetTtlKeepalive" : c.followGlobal ? "resetTtlKeepaliveOverride" : "setTtlKeepalive",
          ...g ? { conversationId: g } : {},
          ...c.enabled !== void 0 ? { enabled: c.enabled } : {},
          ...c.maxCount !== void 0 ? { maxCount: c.maxCount } : {},
          ...c.intervalSec !== void 0 ? { intervalSec: c.intervalSec } : {},
          ...c.followGlobal !== void 0 ? { followGlobal: c.followGlobal } : {},
          ...c.resetCount !== void 0 ? { resetCount: c.resetCount } : {}
        })
      ]), await x(!1);
    },
    toggleTtlNotify: async () => {
      const c = !s.ttlNotifyEnabled;
      Pe(o, yt, c), m({ ttlNotifyEnabled: c }), await Promise.allSettled([
        e.request("/api/watchdog/action", {
          action: "setDesktopNotify",
          enabled: c
        })
      ]);
    },
    warmCacheNow: async () => {
      const c = E();
      m({ warmPending: !0 });
      try {
        await e.request("/api/watchdog/action", {
          action: "manualKeepalive",
          ...c ? { conversationId: c } : {}
        });
      } catch {
      } finally {
        m({ warmPending: !1 });
      }
      await x(!1);
    },
    setErrorViewerOpen: (c) => {
      m({ errorViewerOpen: c });
    },
    toggleHandoffDrawer: async () => {
      if (s.handoffOpen) {
        m({ handoffOpen: !1 });
        return;
      }
      m({ handoffOpen: !0 }), s.handoffBrief || await L();
    },
    closeHandoffDrawer: () => {
      m({ handoffOpen: !1 });
    },
    loadHandoffBrief: L,
    setHandoffGreetingMode: (c) => {
      const g = vt(
        { mode: c, custom: s.handoffGreeting.custom },
        o
      );
      m({ handoffGreeting: g });
    },
    setHandoffGreetingCustom: (c) => {
      const g = Nt(c), M = vt(
        { mode: "custom", custom: g },
        o
      );
      m({ handoffGreeting: M });
    },
    copyHandoffBrief: async () => {
      const c = s.handoffBrief?.markdown || "", g = await ce(c, a);
      y(g ? "brief" : "error");
    },
    copyHandoffPrompt: async () => {
      if (!s.handoffBrief) return;
      const c = Aa(
        s.handoffBrief,
        s.locale,
        s.handoffGreeting
      ), g = await ce(c, a);
      y(g ? "prompt" : "error");
    },
    copyCompactCommand: async () => {
      if (!s.handoffBrief) return;
      const c = xa(s.handoffBrief, s.locale), g = await ce(c, a);
      y(g ? "compact" : "error");
    },
    refreshSafetyAudit: async () => {
      m({ safetyRefreshing: !0 });
      try {
        const c = await e.request("/api/safety-audit");
        m({ safety: c, safetyRefreshing: !1 });
      } catch {
        m({ safetyRefreshing: !1 });
      }
    },
    toggleSafetyDetails: () => {
      m({ safetyDetailsOpen: !s.safetyDetailsOpen });
    },
    toggleSafetyBurnAlert: async () => {
      const c = !s.safetyBurnAlertEnabled;
      Pe(o, _t, c), m({ safetyBurnAlertEnabled: c }), await Promise.allSettled([
        e.request("/api/watchdog/action", {
          action: "setDesktopNotify",
          enabled: c
        })
      ]);
    },
    copySafetyRedactedEvidence: async () => {
      const c = s.safety?.audit, g = {
        status: c?.status ?? s.safety?.status ?? "not_detected",
        parseStatus: c?.parseStatus ?? "unknown",
        recognizedLines: c?.recognizedLines ?? 0,
        oversizedLinesSkipped: c?.oversizedLinesSkipped ?? 0,
        bytesScanned: c?.bytesScanned ?? 0,
        stage1Total: c?.stage1Total ?? 0,
        precheckCalls: c?.precheckCalls ?? 0,
        heavyCalls: c?.heavyCalls ?? 0,
        heavyCharsTotal: c?.heavyCharsTotal ?? 0,
        rateLimit429Count: c?.rateLimit429Count ?? 0,
        fallbackEscalationCount: c?.fallbackEscalationCount ?? 0
      }, M = await ce(JSON.stringify(g, null, 2), a);
      m({ safetyCopyStatus: M ? "copied" : "error" }), C && clearTimeout(C), C = setTimeout(() => {
        m({ safetyCopyStatus: null });
      }, 2200);
    }
  };
  function y(c) {
    m({ handoffCopyStatus: c }), C && clearTimeout(C), C = setTimeout(() => {
      m({ handoffCopyStatus: null });
    }, 2200);
  }
  async function L() {
    const c = E();
    m({ handoffLoading: !0, handoffError: "" });
    try {
      const g = await e.request("/api/handoff", {
        ...c ? { sessionId: c } : {},
        mode: "brief"
      });
      m({
        handoffLoading: !1,
        handoffBrief: g.brief ?? null,
        handoffError: g.brief ? "" : i(s.locale, "handoffEmpty")
      });
    } catch (g) {
      m({
        handoffLoading: !1,
        handoffError: g instanceof Error ? g.message : String(g)
      });
    }
  }
}
function Pa(t) {
  const e = new Lt();
  window.apiFetch = e.raw.bind(e);
  const a = Oa({ api: e });
  return jt(/* @__PURE__ */ n(wa, { store: a }), t), a.start(), a;
}
if (typeof document < "u") {
  const t = document.getElementById("app");
  t && Pa(t);
}
export {
  Pa as mountDashboard
};
