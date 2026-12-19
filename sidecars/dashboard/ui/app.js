var je, D, mn, se, At, gn, vn, rt, Pe, xe, yn, wt, mt, gt, $e = {}, qe = [], Gn = /acit|ex(?:s|g|n|p|$)|rph|grid|ows|mnc|ntw|ine[ch]|zoo|^ord|itera/i, Qe = Array.isArray;
function ne(t, n) {
  for (var e in n) t[e] = n[e];
  return t;
}
function Tt(t) {
  t && t.parentNode && t.parentNode.removeChild(t);
}
function Wn(t, n, e) {
  var o, r, s, p = {};
  for (s in n) s == "key" ? o = n[s] : s == "ref" ? r = n[s] : p[s] = n[s];
  if (arguments.length > 2 && (p.children = arguments.length > 3 ? je.call(arguments, 2) : e), typeof t == "function" && t.defaultProps != null) for (s in t.defaultProps) p[s] === void 0 && (p[s] = t.defaultProps[s]);
  return Oe(t, p, o, r, null);
}
function Oe(t, n, e, o, r) {
  var s = { type: t, props: n, key: e, ref: o, __k: null, __: null, __b: 0, __e: null, __c: null, constructor: void 0, __v: r ?? ++mn, __i: -1, __u: 0 };
  return r == null && D.vnode != null && D.vnode(s), s;
}
function le(t) {
  return t.children;
}
function Re(t, n) {
  this.props = t, this.context = n;
}
function fe(t, n) {
  if (n == null) return t.__ ? fe(t.__, t.__i + 1) : null;
  for (var e; n < t.__k.length; n++) if ((e = t.__k[n]) != null && e.__e != null) return e.__e;
  return typeof t.type == "function" ? fe(t) : null;
}
function zn(t) {
  if (t.__P && t.__d) {
    var n = t.__v, e = n.__e, o = [], r = [], s = ne({}, n);
    s.__v = n.__v + 1, D.vnode && D.vnode(s), Ct(t.__P, s, n, t.__n, t.__P.namespaceURI, 32 & n.__u ? [e] : null, o, e ?? fe(n), !!(32 & n.__u), r), s.__v = n.__v, s.__.__k[s.__i] = s, Cn(o, s, r), n.__e = n.__ = null, s.__e != e && kn(s);
  }
}
function kn(t) {
  if ((t = t.__) != null && t.__c != null) return t.__e = t.__c.base = null, t.__k.some(function(n) {
    if (n != null && n.__e != null) return t.__e = t.__c.base = n.__e;
  }), kn(t);
}
function Pt(t) {
  (!t.__d && (t.__d = !0) && se.push(t) && !Ue.__r++ || At != D.debounceRendering) && ((At = D.debounceRendering) || gn)(Ue);
}
function Ue() {
  try {
    for (var t, n = 1; se.length; ) se.length > n && se.sort(vn), t = se.shift(), n = se.length, zn(t);
  } finally {
    se.length = Ue.__r = 0;
  }
}
function bn(t, n, e, o, r, s, p, d, h, l, g) {
  var v, c, m, k, T, f, B = o && o.__k || qe, b = n.length;
  for (h = Vn(e, n, B, h, b), v = 0; v < b; v++) (m = e.__k[v]) != null && (c = m.__i != -1 && B[m.__i] || $e, m.__i = v, f = Ct(t, m, c, r, s, p, d, h, l, g), k = m.__e, m.ref && c.ref != m.ref && (c.ref && St(c.ref, null, m), g.push(m.ref, m.__c || k, m)), T == null && k != null && (T = k), 4 & m.__u ? (h = wn(m, h, t), c.__e && (c.__e = null)) : typeof m.type == "function" && f !== void 0 ? h = f : k && (h = k.nextSibling), m.__u &= -7);
  return e.__e = T, h;
}
function Vn(t, n, e, o, r) {
  var s, p, d, h, l, g = e.length, v = g, c = 0;
  for (t.__k = new Array(r), s = 0; s < r; s++) (p = n[s]) != null && typeof p != "boolean" && typeof p != "function" ? (typeof p == "string" || typeof p == "number" || typeof p == "bigint" || p.constructor == String ? p = t.__k[s] = Oe(null, p, null, null, null) : Qe(p) ? p = t.__k[s] = Oe(le, { children: p }, null, null, null) : p.constructor === void 0 && p.__b > 0 ? p = t.__k[s] = Oe(p.type, p.props, p.key, p.ref ? p.ref : null, p.__v) : t.__k[s] = p, h = s + c, p.__ = t, p.__b = t.__b + 1, d = null, (l = p.__i = jn(p, e, h, v)) != -1 && (v--, (d = e[l]) && (d.__u |= 2)), d == null || d.__v == null ? (l == -1 && (r > g ? c-- : r < g && c++), typeof p.type != "function" && (p.__u |= 4)) : l != h && (l == h - 1 ? c-- : l == h + 1 ? c++ : (l > h ? c-- : c++, p.__u |= 4))) : t.__k[s] = null;
  if (v) for (s = 0; s < g; s++) (d = e[s]) != null && (2 & d.__u) == 0 && (d.__e == o && (o = fe(d)), _n(d, d));
  return o;
}
function wn(t, n, e) {
  var o, r;
  if (typeof t.type == "function") {
    for (o = t.__k, r = 0; o && r < o.length; r++) o[r] && (o[r].__ = t, n = wn(o[r], n, e));
    return n;
  }
  t.__e != n && (n && t.type && !n.parentNode && (n = fe(t)), n = e.insertBefore(t.__e, n || null));
  do
    n = n && n.nextSibling;
  while (n != null && n.nodeType == 8);
  return n;
}
function jn(t, n, e, o) {
  var r, s, p, d = t.key, h = t.type, l = n[e], g = l != null && (2 & l.__u) == 0;
  if (l === null && d == null || g && d == l.key && h == l.type) return e;
  if (o > (g ? 1 : 0)) {
    for (r = e - 1, s = e + 1; r >= 0 || s < n.length; ) if ((l = n[p = r >= 0 ? r-- : s++]) != null && (2 & l.__u) == 0 && d == l.key && h == l.type) return p;
  }
  return -1;
}
function Ot(t, n, e) {
  n[0] == "-" ? t.setProperty(n, e ?? "") : t[n] = e == null ? "" : typeof e != "number" || Gn.test(n) ? e : e + "px";
}
function Ae(t, n, e, o, r) {
  var s, p;
  e: if (n == "style") if (typeof e == "string") t.style.cssText = e;
  else {
    if (typeof o == "string" && (t.style.cssText = o = ""), o) for (n in o) e && n in e || Ot(t.style, n, "");
    if (e) for (n in e) o && e[n] == o[n] || Ot(t.style, n, e[n]);
  }
  else if (n[0] == "o" && n[1] == "n") s = n != (n = n.replace(yn, "$1")), p = n.toLowerCase(), n = p in t || n == "onFocusOut" || n == "onFocusIn" ? p.slice(2) : n.slice(2), t.l || (t.l = {}), t.l[n + s] = e, e ? o ? e[xe] = o[xe] : (e[xe] = wt, t.addEventListener(n, s ? gt : mt, s)) : t.removeEventListener(n, s ? gt : mt, s);
  else {
    if (r == "http://www.w3.org/2000/svg") n = n.replace(/xlink(H|:h)/, "h").replace(/sName$/, "s");
    else if (n != "width" && n != "height" && n != "href" && n != "list" && n != "form" && n != "tabIndex" && n != "download" && n != "rowSpan" && n != "colSpan" && n != "role" && n != "popover" && n in t) try {
      t[n] = e ?? "";
      break e;
    } catch {
    }
    typeof e == "function" || (e == null || e === !1 && n[4] != "-" ? t.removeAttribute(n) : t.setAttribute(n, n == "popover" && e == 1 ? "" : e));
  }
}
function Rt(t) {
  return function(n) {
    if (this.l) {
      var e = this.l[n.type + t];
      if (n[Pe] == null) n[Pe] = wt++;
      else if (n[Pe] < e[xe]) return;
      return e(D.event ? D.event(n) : n);
    }
  };
}
function Ct(t, n, e, o, r, s, p, d, h, l) {
  var g, v, c, m, k, T, f, B, b, I, F, L, O, E, P, R, C = n.type;
  if (n.constructor !== void 0) return null;
  128 & e.__u && (h = !!(32 & e.__u), s = [d = n.__e = e.__e]), (g = D.__b) && g(n);
  e: if (typeof C == "function") {
    v = p.length;
    try {
      if (b = n.props, I = C.prototype && C.prototype.render, F = (g = C.contextType) && o[g.__c], L = g ? F ? F.props.value : g.__ : o, e.__c ? B = (c = n.__c = e.__c).__ = c.__E : (I ? n.__c = c = new C(b, L) : (n.__c = c = new Re(b, L), c.constructor = C, c.render = Yn), F && F.sub(c), c.state || (c.state = {}), c.__n = o, m = c.__d = !0, c.__h = [], c._sb = []), I && c.__s == null && (c.__s = c.state), I && C.getDerivedStateFromProps != null && (c.__s == c.state && (c.__s = ne({}, c.__s)), ne(c.__s, C.getDerivedStateFromProps(b, c.__s))), k = c.props, T = c.state, c.__v = n, m) I && C.getDerivedStateFromProps == null && c.componentWillMount != null && c.componentWillMount(), I && c.componentDidMount != null && c.__h.push(c.componentDidMount);
      else {
        if (I && C.getDerivedStateFromProps == null && b !== k && c.componentWillReceiveProps != null && c.componentWillReceiveProps(b, L), n.__v == e.__v || !c.__e && c.shouldComponentUpdate != null && c.shouldComponentUpdate(b, c.__s, L) === !1) {
          n.__v != e.__v && (c.props = b, c.state = c.__s, c.__d = !1), n.__e = e.__e, n.__k = e.__k, n.__k.some(function(_) {
            _ && (_.__ = n);
          }), qe.push.apply(c.__h, c._sb), c._sb = [], c.__h.length && p.push(c), d = fe(e);
          break e;
        }
        c.componentWillUpdate != null && c.componentWillUpdate(b, c.__s, L), I && c.componentDidUpdate != null && c.__h.push(function() {
          c.componentDidUpdate(k, T, f);
        });
      }
      if (c.context = L, c.props = b, c.__P = t, c.__e = !1, O = D.__r, E = 0, I) c.state = c.__s, c.__d = !1, O && O(n), g = c.render(c.props, c.state, c.context), qe.push.apply(c.__h, c._sb), c._sb = [];
      else do
        c.__d = !1, O && O(n), g = c.render(c.props, c.state, c.context), c.state = c.__s;
      while (c.__d && ++E < 25);
      c.state = c.__s, c.getChildContext != null && (o = ne(ne({}, o), c.getChildContext())), I && !m && c.getSnapshotBeforeUpdate != null && (f = c.getSnapshotBeforeUpdate(k, T)), P = g != null && g.type === le && g.key == null ? Sn(g.props.children) : g, d = bn(t, Qe(P) ? P : [P], n, e, o, r, s, p, d, h, l), c.base = n.__e, n.__u &= -161, c.__h.length && p.push(c), B && (c.__E = c.__ = null);
    } catch (_) {
      if (p.length = v, n.__v = null, h || s != null) {
        if (_.then) {
          for (n.__u |= h ? 160 : 128; d && d.nodeType == 8 && d.nextSibling; ) d = d.nextSibling;
          s != null && (s[s.indexOf(d)] = null), n.__e = d;
        } else if (s != null) for (R = s.length; R--; ) Tt(s[R]);
      } else n.__e = e.__e;
      n.__k == null && (n.__k = e.__k || []), _.then || Tn(n), D.__e(_, n, e);
    }
  } else s == null && n.__v == e.__v ? (n.__k = e.__k, n.__e = e.__e) : d = n.__e = Qn(e.__e, n, e, o, r, s, p, h, l);
  return (g = D.diffed) && g(n), 128 & n.__u ? void 0 : d;
}
function Tn(t) {
  t && (t.__c && (t.__c.__e = !0), t.__k && t.__k.some(Tn));
}
function Cn(t, n, e) {
  for (var o = 0; o < e.length; o++) St(e[o], e[++o], e[++o]);
  D.__c && D.__c(n, t), t.some(function(r) {
    try {
      t = r.__h, r.__h = [], t.some(function(s) {
        s.call(r);
      });
    } catch (s) {
      D.__e(s, r.__v);
    }
  });
}
function Sn(t) {
  return typeof t != "object" || t == null || t.__b > 0 ? t : Qe(t) ? t.map(Sn) : t.constructor !== void 0 ? null : ne({}, t);
}
function Qn(t, n, e, o, r, s, p, d, h) {
  var l, g, v, c, m, k, T, f = e.props || $e, B = n.props, b = n.type;
  if (b == "svg" ? r = "http://www.w3.org/2000/svg" : b == "math" ? r = "http://www.w3.org/1998/Math/MathML" : r || (r = "http://www.w3.org/1999/xhtml"), s != null) {
    for (l = 0; l < s.length; l++) if ((m = s[l]) && "setAttribute" in m == !!b && (b ? m.localName == b : m.nodeType == 3)) {
      t = m, s[l] = null;
      break;
    }
  }
  if (t == null) {
    if (b == null) return document.createTextNode(B);
    t = document.createElementNS(r, b, B.is && B), d && (D.__m && D.__m(n, s), d = !1), s = null;
  }
  if (b == null) f === B || d && t.data == B || (t.data = B);
  else {
    if (s = b == "textarea" && B.defaultValue != null ? null : s && je.call(t.childNodes), !d && s != null) for (f = {}, l = 0; l < t.attributes.length; l++) f[(m = t.attributes[l]).name] = m.value;
    for (l in f) m = f[l], l == "dangerouslySetInnerHTML" ? v = m : l == "children" || l in B || l == "value" && "defaultValue" in B || l == "checked" && "defaultChecked" in B || Ae(t, l, null, m, r);
    for (l in B) m = B[l], l == "children" ? c = m : l == "dangerouslySetInnerHTML" ? g = m : l == "value" ? k = m : l == "checked" ? T = m : d && typeof m != "function" || f[l] === m || Ae(t, l, m, f[l], r);
    if (g) d || v && (g.__html == v.__html || g.__html == t.innerHTML) || (t.innerHTML = g.__html), n.__k = [];
    else if (v && (t.innerHTML = ""), bn(n.type == "template" ? t.content : t, Qe(c) ? c : [c], n, e, o, b == "foreignObject" ? "http://www.w3.org/1999/xhtml" : r, s, p, s ? s[0] : e.__k && fe(e, 0), d, h), s != null) for (l = s.length; l--; ) Tt(s[l]);
    d && b != "textarea" || (l = "value", b == "progress" && k == null ? t.removeAttribute("value") : k != null && (k !== t[l] || b == "progress" && !k || b == "option" && k != f[l]) && Ae(t, l, k, f[l], r), l = "checked", T != null && T != t[l] && Ae(t, l, T, f[l], r));
  }
  return t;
}
function St(t, n, e) {
  try {
    if (typeof t == "function") {
      var o = typeof t.__u == "function";
      o && t.__u(), o && n == null || (t.__u = t(n));
    } else t.current = n;
  } catch (r) {
    D.__e(r, e);
  }
}
function _n(t, n, e) {
  var o, r;
  if (D.unmount && D.unmount(t), (o = t.ref) && (o.current && o.current != t.__e || St(o, null, n)), (o = t.__c) != null) {
    if (o.componentWillUnmount) try {
      o.componentWillUnmount();
    } catch (s) {
      D.__e(s, n);
    }
    o.base = o.__P = o.__n = null;
  }
  if (o = t.__k) for (r = 0; r < o.length; r++) o[r] && _n(o[r], n, e || typeof t.type != "function");
  e || Tt(t.__e), t.__c = t.__ = t.__e = void 0;
}
function Yn(t, n, e) {
  return this.constructor(t, e);
}
function Zn(t, n, e) {
  var o, r, s, p;
  n == document && (n = document.documentElement), D.__ && D.__(t, n), r = (o = !1) ? null : n.__k, s = [], p = [], Ct(n, t = n.__k = Wn(le, null, [t]), r || $e, $e, n.namespaceURI, r ? null : n.firstChild ? je.call(n.childNodes) : null, s, r ? r.__e : n.firstChild, o, p), Cn(s, t, p), t.props.children = null;
}
je = qe.slice, D = { __e: function(t, n, e, o) {
  for (var r, s, p; n = n.__; ) if ((r = n.__c) && !r.__) try {
    if ((s = r.constructor) && s.getDerivedStateFromError != null && (r.setState(s.getDerivedStateFromError(t)), p = r.__d), r.componentDidCatch != null && (r.componentDidCatch(t, o || {}), p = r.__d), p) return r.__E = r;
  } catch (d) {
    t = d;
  }
  throw t;
} }, mn = 0, Re.prototype.setState = function(t, n) {
  var e;
  e = this.__s != null && this.__s != this.state ? this.__s : this.__s = ne({}, this.state), typeof t == "function" && (t = t(ne({}, e), this.props)), t && ne(e, t), t != null && this.__v && (n && this._sb.push(n), Pt(this));
}, Re.prototype.forceUpdate = function(t) {
  this.__v && (this.__e = !0, t && this.__h.push(t), Pt(this));
}, Re.prototype.render = le, se = [], gn = typeof Promise == "function" ? Promise.prototype.then.bind(Promise.resolve()) : setTimeout, vn = function(t, n) {
  return t.__v.__b - n.__v.__b;
}, Ue.__r = 0, rt = Math.random().toString(8), Pe = "__d" + rt, xe = "__a" + rt, yn = /(PointerCapture)$|Capture$/i, wt = 0, mt = Rt(!1), gt = Rt(!0);
var Jn = 0;
function a(t, n, e, o, r, s) {
  n || (n = {});
  var p, d, h = n;
  if ("ref" in h) for (d in h = {}, n) d == "ref" ? p = n[d] : h[d] = n[d];
  var l = { type: t, props: h, key: e, ref: p, __k: null, __: null, __b: 0, __e: null, __c: null, constructor: void 0, __v: --Jn, __i: -1, __u: 0, __source: r, __self: s };
  if (typeof t == "function" && (p = t.defaultProps)) for (d in p) h[d] === void 0 && (h[d] = p[d]);
  return D.vnode && D.vnode(l), l;
}
class Nt extends Error {
  constructor(n, e, o, r) {
    super(o), this.name = "ApiClientError", this.status = n, this.path = e, this.body = r;
  }
}
class xn {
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
    const o = new Headers(e.headers ?? {}), r = this.getSidecarToken(), s = this.getCsrfToken();
    r && !o.has("X-Sidecar-Token") && o.set("X-Sidecar-Token", r), s && !o.has("X-Agy-Dart-Token") && o.set("X-Agy-Dart-Token", s);
    const p = (e.method ?? "GET").toUpperCase();
    let d = e.body;
    p === "POST" && (o.has("Content-Type") || o.set("Content-Type", "application/json"), d === void 0 && (d = "{}"));
    const h = { ...e, method: p, headers: o };
    d !== void 0 && (h.body = d);
    const l = this.getSidecarFetch();
    return l ? l(n, h) : this.getFetchImpl()(n, h);
  }
  async request(n, e, o = {}) {
    const r = await this.raw(n, {
      ...o,
      method: "POST",
      body: JSON.stringify(e ?? {})
    }), s = await r.text();
    let p;
    if (s)
      try {
        p = JSON.parse(s);
      } catch {
        if (r.ok)
          throw new Nt(r.status, n, `Invalid JSON response for ${n}`, s);
        p = void 0;
      }
    if (!r.ok) {
      const d = p, h = d && typeof d.error == "string" && d.error || `HTTP ${r.status} for ${n}`;
      throw new Nt(r.status, n, h, p ?? s);
    }
    return p;
  }
  connectIslandStream(n, e = {}) {
    let o = !1, r = null, s = null, p = null, d = 1e3;
    const h = () => {
      if (r !== null && (clearTimeout(r), r = null), s !== null && (clearTimeout(s), s = null), p) {
        try {
          p.abort();
        } catch {
        }
        p = null;
      }
    }, l = () => {
      if (o) return;
      n.onTransportChange?.("polling");
      const m = async () => {
        if (!o)
          try {
            const k = await this.request("/api/island-state", e);
            o || n.onSnapshot(k);
          } catch (k) {
            o || n.onError?.(k);
          } finally {
            o || (r = setTimeout(() => {
              m();
            }, this.pollIntervalMs));
          }
      };
      m();
    }, g = () => {
      if (o) return;
      const m = d;
      d = Math.min(1e4, Math.round(d * 1.8)), s = setTimeout(() => {
        s = null, o || c();
      }, m);
    }, v = () => {
      const m = new URLSearchParams();
      e.conversationId && m.set("conversationId", e.conversationId), e.sessionId && m.set("sessionId", e.sessionId), e.scope && m.set("scope", e.scope), e.autoFollow !== void 0 && e.autoFollow !== null && m.set("autoFollow", String(e.autoFollow));
      const k = m.toString();
      return k ? `/api/island-stream?${k}` : "/api/island-stream";
    }, c = async () => {
      if (o) return;
      if (this.detectMode() === "sidecar-app") {
        l();
        return;
      }
      const m = typeof AbortController == "function" ? new AbortController() : null;
      p = m;
      try {
        const k = new Headers({ Accept: "text/event-stream" }), T = this.getCsrfToken(), f = this.getSidecarToken();
        T && k.set("X-Agy-Dart-Token", T), f && k.set("X-Sidecar-Token", f);
        const B = await this.getFetchImpl()(v(), {
          method: "GET",
          headers: k,
          signal: m?.signal
        });
        if (B.status === 404 || B.status === 405) {
          l();
          return;
        }
        if (!B.ok || !B.body || typeof B.body.getReader != "function") {
          g();
          return;
        }
        n.onTransportChange?.("sse"), d = 1e3;
        const b = B.body.getReader(), I = new TextDecoder();
        let F = "";
        for (; !o; ) {
          const { done: L, value: O } = await b.read();
          if (L) break;
          if (!O) continue;
          F += I.decode(O, { stream: !0 });
          const E = F.split(/\r?\n/);
          F = E.pop() ?? "";
          for (const P of E) {
            if (!P.startsWith("data:")) continue;
            const R = P.slice(5).trim();
            if (R)
              try {
                const C = JSON.parse(R);
                n.onSnapshot(C);
              } catch (C) {
                n.onError?.(C);
              }
          }
        }
        o || g();
      } catch (k) {
        o || (n.onError?.(k), g());
      } finally {
        p === m && (p = null);
      }
    };
    return c(), {
      stop: () => {
        o = !0, h();
      }
    };
  }
}
var Be, $, st, Dt, Ge = 0, Bn = [], U = D, Ht = U.__b, Kt = U.__r, $t = U.diffed, qt = U.__c, Ut = U.unmount, Gt = U.__;
function _t(t, n) {
  U.__h && U.__h($, t, Ge || n), Ge = 0;
  var e = $.__H || ($.__H = { __: [], __h: [] });
  return t >= e.__.length && e.__.push({}), e.__[t];
}
function xt(t) {
  return Ge = 1, Xn(Ln, t);
}
function Xn(t, n, e) {
  var o = _t(Be++, 2);
  if (o.t = t, !o.__c && (o.__ = [Ln(void 0, n), function(d) {
    var h = o.__N ? o.__N[0] : o.__[0], l = o.t(h, d);
    h !== l && (o.__N = [l, o.__[1]], o.__c.setState({}));
  }], o.__c = $, !$.__f)) {
    var r = function(d, h, l) {
      if (!o.__c.__H) return !0;
      var g = !1, v = o.__c.props !== d;
      if (o.__c.__H.__.some(function(m) {
        if (m.__N) {
          g = !0;
          var k = m.__[0];
          m.__ = m.__N, m.__N = void 0, k !== m.__[0] && (v = !0);
        }
      }), s) {
        var c = s.call(this, d, h, l);
        return g ? c || v : c;
      }
      return !g || v;
    };
    $.__f = !0;
    var s = $.shouldComponentUpdate, p = $.componentWillUpdate;
    $.componentWillUpdate = function(d, h, l) {
      if (this.__e) {
        var g = s;
        s = void 0, r(d, h, l), s = g;
      }
      p && p.call(this, d, h, l);
    }, $.shouldComponentUpdate = r;
  }
  return o.__N || o.__;
}
function Ne(t, n) {
  var e = _t(Be++, 3);
  !U.__s && En(e.__H, n) && (e.__ = t, e.u = n, $.__H.__h.push(e));
}
function ea(t) {
  return Ge = 5, ta(function() {
    return { current: t };
  }, []);
}
function ta(t, n) {
  var e = _t(Be++, 7);
  return En(e.__H, n) && (e.__ = t(), e.__H = n, e.__h = t), e.__;
}
function na() {
  for (var t; t = Bn.shift(); ) {
    var n = t.__H;
    if (t.__P && n) try {
      n.__h.some(De), n.__h.some(vt), n.__h = [];
    } catch (e) {
      n.__h = [], U.__e(e, t.__v);
    }
  }
}
U.__b = function(t) {
  $ = null, Ht && Ht(t);
}, U.__ = function(t, n) {
  t && n.__k && n.__k.__m && (t.__m = n.__k.__m), Gt && Gt(t, n);
}, U.__r = function(t) {
  Kt && Kt(t), Be = 0;
  var n = ($ = t.__c).__H;
  n && (st === $ ? (n.__h = [], $.__h = [], n.__.some(function(e) {
    e.__N && (e.__ = e.__N), e.u = e.__N = void 0;
  })) : (n.__h.some(De), n.__h.some(vt), n.__h = [], Be = 0)), st = $;
}, U.diffed = function(t) {
  $t && $t(t);
  var n = t.__c;
  n && n.__H && (n.__H.__h.length && (Bn.push(n) !== 1 && Dt === U.requestAnimationFrame || ((Dt = U.requestAnimationFrame) || aa)(na)), n.__H.__.some(function(e) {
    e.u && (e.__H = e.u, e.u = void 0);
  })), st = $ = null;
}, U.__c = function(t, n) {
  n.some(function(e) {
    try {
      e.__h.some(De), e.__h = e.__h.filter(function(o) {
        return !o.__ || vt(o);
      });
    } catch (o) {
      n.some(function(r) {
        r.__h && (r.__h = []);
      }), n = [], U.__e(o, e.__v);
    }
  }), qt && qt(t, n);
}, U.unmount = function(t) {
  Ut && Ut(t);
  var n, e = t.__c;
  e && e.__H && (e.__H.__.some(function(o) {
    try {
      De(o);
    } catch (r) {
      n = r;
    }
  }), e.__H = void 0, n && U.__e(n, e.__v));
};
var Wt = typeof requestAnimationFrame == "function";
function aa(t) {
  var n, e = function() {
    clearTimeout(o), Wt && cancelAnimationFrame(n), setTimeout(t);
  }, o = setTimeout(e, 35);
  Wt && (n = requestAnimationFrame(e));
}
function De(t) {
  var n = $, e = t.__c;
  typeof e == "function" && (t.__c = void 0, e()), $ = n;
}
function vt(t) {
  var n = $;
  t.__c = t.__(), $ = n;
}
function En(t, n) {
  return !t || t.length !== n.length || n.some(function(e, o) {
    return e !== t[o];
  });
}
function Ln(t, n) {
  return typeof n == "function" ? n(t) : n;
}
const ia = {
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
  partialRefreshError: "Partial refresh failed ({endpoints}): {err}",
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
  guidanceFailTwoRoundsFile: "{file} was edited twice and both checks failed. Inspect the latest error first.",
  guidanceFailTwoRounds: "This file was edited twice and both checks failed. Inspect the latest error first.",
  guidanceFailManyRoundsFile: "{file} failed checks across {n} edit rounds. Inspect the latest error first.",
  guidanceFailManyRounds: "This file failed checks across {n} edit rounds. Inspect the latest error first.",
  guidanceFailSingleCheck: "Latest check ({name}) failed. Inspect the latest error first.",
  guidanceFailUnresolvedCheck: "Unresolved failing check ({name}). Inspect its error first.",
  guidanceFailSingle: "Latest check failed. Inspect the latest error first.",
  guidanceFailMissingDetailsOne: "1 check failed, but error details are missing from the current log.",
  guidanceFailMissingDetailsMany: "{n} checks failed, but error details are missing from the current log.",
  guidanceFailPrevBatchMissingDetails: "An earlier check batch failed with missing details. Re-run that batch to confirm.",
  guidanceTimeout: "Check timed out — outcome is still unknown. You can re-run this check.",
  guidanceCritical: "This conversation is nearly full. Copy the Handoff Brief to capture where you are before compacting.",
  guidanceFreshWindow: "Repeated compactions or high retention detected — copy the Handoff Brief and continue in a fresh window.",
  guidancePurify: "High-reasoning context is getting heavy — copy /compact at the next milestone to purify context.",
  guidanceViewErrorBtn: "View Error",
  guidanceHideErrorBtn: "Hide Error",
  guidanceCopyHandoffBtn: "Copy Handoff Brief",
  errorBadgeLatest: "Latest error",
  errorBadgePrevious: "Previous real failure",
  errorViewerCloseTip: "Close error details",
  errorMetaExit: "exit {code}",
  errorMetaFile: "file: {file}",
  errorViewerMissingDetails: "(Current log is missing error details; check summary reported {n} failure(s))",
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
  netRoiTitle: "Net ROI",
  netRoiZeroTriggerTitle: "Zero-Trigger",
  netRoiZeroTriggerDesc: "{zero}/{tracked} sessions",
  netRoiStandingTaxTitle: "Standing Tax",
  netRoiStandingTaxDesc: "{rate} tok/window",
  netRoiHonestSavedTitle: "Honest Saved",
  netRoiHonestSavedDesc: "{active} active sessions",
  netRoiSingleTurnTitle: "Net (1-turn)",
  netRoiSingleTurnDesc: "rec: {rec}",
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
}, oa = {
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
  partialRefreshError: "部分数据刷新失败（{endpoints}）：{err}",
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
  guidanceFailTwoRoundsFile: "这个文件（{file}）改了两轮，检查都没过。先看最近一次报错。",
  guidanceFailTwoRounds: "这个文件改了两轮，检查都没过。先看最近一次报错。",
  guidanceFailManyRoundsFile: "这个文件（{file}）改了 {n} 轮，检查都没过。先看最近一次报错。",
  guidanceFailManyRounds: "这个文件改了 {n} 轮，检查都没过。先看最近一次报错。",
  guidanceFailSingleCheck: "最近一次检查（{name}）没过。先看最近一次报错。",
  guidanceFailUnresolvedCheck: "还有检查未通过（{name}）。先看这项报错。",
  guidanceFailSingle: "最近一次检查没过。先看最近一次报错。",
  guidanceFailMissingDetailsOne: "有 1 项检查失败，当前日志缺少报错明细。",
  guidanceFailMissingDetailsMany: "有 {n} 项检查失败，当前日志缺少报错明细。",
  guidanceFailPrevBatchMissingDetails: "上批检查有失败，明细缺失。请重跑原检查批次确认。",
  guidanceTimeout: "检查超时，结果还不知道。可以重跑这项检查。",
  guidanceCritical: "这段对话快满了。先复制交接简报，记下做到哪儿，再压缩。",
  guidanceFreshWindow: "本会话已多次压缩或压后残留偏高，建议直接复制「交接简报」并换新窗口继续。",
  guidancePurify: "高推理模型上下文已过软阈值，建议阶段收尾后复制 /compact 提纯上下文。",
  guidanceViewErrorBtn: "看报错",
  guidanceHideErrorBtn: "收起报错",
  guidanceCopyHandoffBtn: "复制交接简报",
  errorBadgeLatest: "最近一次报错",
  errorBadgePrevious: "上一次真实报错",
  errorViewerCloseTip: "收起报错详情",
  errorMetaExit: "退出码 {code}",
  errorMetaFile: "文件：{file}",
  errorViewerMissingDetails: "（当前日志缺少报错明细；检查汇总显示有 {n} 项失败）",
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
  netRoiTitle: "净收益 (Net ROI)",
  netRoiZeroTriggerTitle: "零触发会话",
  netRoiZeroTriggerDesc: "{zero}/{tracked} 个会话",
  netRoiStandingTaxTitle: "常驻开销",
  netRoiStandingTaxDesc: "{rate} tok/窗口",
  netRoiHonestSavedTitle: "真实节省",
  netRoiHonestSavedDesc: "{active} 个活跃会话",
  netRoiSingleTurnTitle: "单轮净收益",
  netRoiSingleTurnDesc: "建议: {rec}",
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
}, Mn = "agy-dart-ui-lang", lt = {
  en: ia,
  zh: oa
};
function zt(t) {
  const n = String(t ?? "").trim().toLowerCase();
  return n === "zh" || n === "en" ? n : null;
}
function ra(t = {}) {
  try {
    const n = t.search ?? (typeof window < "u" ? window.location?.search ?? "" : ""), e = new URLSearchParams(n), o = zt(e.get("lang"));
    if (o) return o;
  } catch {
  }
  try {
    const n = t.storage !== void 0 ? t.storage : typeof localStorage < "u" ? localStorage : null;
    if (n) {
      const e = zt(n.getItem(Mn));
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
function sa(t, n = typeof localStorage < "u" ? localStorage : null) {
  try {
    n?.setItem(Mn, t);
  } catch {
  }
}
function la(t, n) {
  if (!n) return t;
  let e = t;
  for (const [o, r] of Object.entries(n))
    e = e.split(`{${o}}`).join(String(r ?? ""));
  return e;
}
function i(t, n, e) {
  const r = (lt[t] ?? lt.en)[n] ?? lt.en[n] ?? n;
  return la(r, e);
}
function j(t) {
  const n = Number(t || 0);
  return !Number.isFinite(n) || n <= 0 ? "0 B" : n < 1024 ? `${n} B` : n < 1024 * 1024 ? `${(n / 1024).toFixed(1)} KB` : `${(n / (1024 * 1024)).toFixed(2)} MB`;
}
function Z(t) {
  const n = Math.max(0, Math.round(Number(t || 0)));
  if (n < 60) return `${n}s`;
  const e = Math.floor(n / 60), o = n % 60;
  return o === 0 ? `${e}m` : `${e}m${o}s`;
}
function X(t) {
  const n = Math.max(0, Math.round(Number(t || 0)));
  return n >= 1e3 ? `${Math.round(n / 1e3)}k` : String(n);
}
function ca(t = typeof document < "u" ? document : null) {
  const n = t?.querySelector('meta[name="agy-dart-version"]')?.getAttribute("content")?.trim() ?? "";
  return !n || n === "__AGY_DART_VERSION__" ? "--" : n.startsWith("v") ? n : `v${n}`;
}
function da(t, n, e = Date.now()) {
  if (!t || t <= 0) return i(n, "quotaJustNow");
  const o = Math.max(0, Math.floor((e - t) / 1e3));
  if (o < 60) return i(n, "quotaJustNow");
  const r = Math.floor(o / 60);
  return r < 60 ? i(n, "quotaMinsAgo", { m: r }) : i(n, "quotaHoursAgo", { h: Math.floor(r / 60) });
}
function We(t, n, e, o = Date.now()) {
  if (!t || t <= 0)
    return n >= 100 ? i(e, "quotaFullShort") : "--";
  const r = t - o;
  if (r <= 0) return i(e, "quotaResetSoon");
  const s = Math.ceil(r / 6e4);
  if (s < 60) return `${s}m`;
  const p = Math.floor(s / 60), d = s % 60;
  if (p < 24) return d > 0 ? `${p}h${d}m` : `${p}h`;
  const h = Math.floor(p / 24), l = p % 24;
  return l > 0 ? `${h}d${l}h` : `${h}d`;
}
async function ua(t, n = typeof document < "u" ? document : null) {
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
const Vt = [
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
], pa = /* @__PURE__ */ new Set([2048, 4096, 8192, 16384, 32768, 46080, 65536, 0]);
function ha({ state: t, store: n }) {
  const { locale: e } = t, [o, r] = xt(""), s = t.island?.windowTokens ?? t.cacheDiag?.modelProfile?.windowTokens ?? 2e5, p = Math.max(1, Math.round(s / 1e3)), d = Math.round(s * t.warmMinCtxPct / 100 / 1e3), h = t.warmMinCtxPct <= 0 ? i(e, "kaMinCtxNoMin") : `≈${d}k/${p}k`, l = t.scope === "lifetime" ? i(e, "cutoffLifetimeLabel") : t.scope === "app" ? i(e, "cutoffAppLabel") : i(e, "cutoffConvLabel"), g = t.scope === "app" ? i(e, "scopeApp") : t.scope === "lifetime" ? i(e, "scopeLifetime") : i(e, "scopeConv"), v = !pa.has(t.cutoffBytes), c = async () => {
    await n.addCustomExemption(o) && r("");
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
              total: Vt.length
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
                /* @__PURE__ */ a("span", { id: "ka-min-ctx-k-hint", class: "mono muted-note", children: h })
              ] }),
              /* @__PURE__ */ a("div", { class: "cutoff-control", children: [
                /* @__PURE__ */ a("span", { id: "cutoff-scope-label", children: l }),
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
                      v && /* @__PURE__ */ a("option", { "data-custom-cutoff": "1", value: String(t.cutoffBytes), children: i(e, "cutoffCustomFmt", { size: j(t.cutoffBytes) }) })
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
          /* @__PURE__ */ a("div", { id: "category-toggles", class: "chip-group", children: Vt.map((m) => {
            const k = t.activeCategories.includes(m.id), T = i(e, m.labelKey), f = m.extensions.slice(0, 6).join(", ") + (m.extensions.length > 6 ? ", ..." : ""), B = i(e, "catTip", {
              name: T,
              count: m.extensions.length,
              sample: f,
              action: i(e, k ? "actionDisable" : "actionEnable")
            });
            return /* @__PURE__ */ a(
              "button",
              {
                type: "button",
                "data-cat": m.id,
                class: `toggle-chip ${k ? "is-on" : ""}`,
                "aria-pressed": k,
                title: B,
                onClick: () => void n.toggleExemptCategory(m.id),
                children: [
                  /* @__PURE__ */ a("span", { class: "toggle-chip-dot", "aria-hidden": "true" }),
                  /* @__PURE__ */ a("span", { children: T })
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
                  onInput: (m) => r(m.target.value),
                  onKeyDown: (m) => {
                    m.key === "Enter" && !m.isComposing && c();
                  }
                }
              ),
              /* @__PURE__ */ a(
                "button",
                {
                  id: "add-exempt-btn",
                  type: "button",
                  class: "btn",
                  onClick: () => void c(),
                  children: i(e, "addBtn")
                }
              )
            ] }),
            t.exemptError && /* @__PURE__ */ a("div", { class: "muted-note val-danger", children: t.exemptError })
          ] }),
          /* @__PURE__ */ a("div", { id: "exempt-scope-explain", class: "footnote", children: [
            i(e, "exemptScopeExplainPrefix"),
            " ",
            /* @__PURE__ */ a("strong", { id: "exempt-scope-note", children: g }),
            " ",
            i(e, "exemptScopeExplainSuffix")
          ] })
        ] })
      ]
    }
  );
}
function Te(t) {
  if (t == null || typeof t == "boolean") return NaN;
  if (typeof t == "string" && t.trim() === "") return NaN;
  const n = Number(t);
  return Number.isFinite(n) ? n : NaN;
}
function fa(t, n, e) {
  const o = !!t?.hasUsage, r = Te(t?.contextPct), s = Te(t?.contextTokens), p = Te(t?.windowTokens), d = Te(n?.modelProfile?.windowTokens), h = Number.isFinite(p) && p > 0 ? p : Number.isFinite(d) && d > 0 ? d : 2e5, l = Number.isFinite(s) && s >= 0 && h > 0 ? s / h * 100 : NaN, g = Number.isFinite(r) ? r : l, v = !!(o && Number.isFinite(g)), c = v ? Math.max(0, Math.min(100, g)) : 0, m = Math.round(c), k = (t?.watermark ?? "ok").toLowerCase(), T = k === "critical" || c >= 85 ? "critical" : k === "warn" || k === "high" || c >= 65 ? "warn" : "ok", f = !!t?.isBusy, b = o && (!Number.isFinite(s) || s >= 4e3) ? Te(t?.ttlRemainingSec) : NaN, I = f ? i(e, "islandCapsuleBusy") : Number.isFinite(b) && b === 0 ? i(e, "islandCapsuleExpired") : Number.isFinite(b) && b > 0 ? Z(b) : i(e, "islandCapsuleReady");
  return { hasPct: v, clampedPct: c, displayPct: m, level: T, busy: f, ttlLabel: I };
}
function ma({ state: t, store: n }) {
  if (!t.isFramelessIsland)
    return null;
  const { locale: e } = t, o = t.island, { hasPct: r, clampedPct: s, displayPct: p, level: d, busy: h, ttlLabel: l } = fa(
    o,
    t.cacheDiag,
    e
  ), g = o?.activeConversationTitle?.trim() || "agy-dart";
  return /* @__PURE__ */ a(le, { children: [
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
        onMouseDown: (v) => {
          v.button === 0 && v.target?.id === "island-capsule-dot" && n.handleFramelessDragMouseDown(v.detail);
        },
        onKeyDown: (v) => {
          (v.key === "Enter" || v.key === " ") && (v.preventDefault(), n.expandFramelessIsland({ lock: !0 }));
        },
        children: [
          /* @__PURE__ */ a(
            "span",
            {
              id: "island-capsule-dot",
              class: `island-capsule-dot ${h ? "is-busy" : ""}`,
              "data-level": d,
              "aria-hidden": "true"
            }
          ),
          /* @__PURE__ */ a("span", { id: "island-capsule-pct", class: "island-capsule-pct mono", children: r ? `${p}%` : "--%" }),
          /* @__PURE__ */ a("span", { class: "island-capsule-track", "aria-hidden": "true", children: /* @__PURE__ */ a(
            "span",
            {
              id: "island-capsule-fill",
              class: "island-capsule-fill",
              "data-level": d,
              style: { width: `${s.toFixed(1)}%` }
            }
          ) }),
          /* @__PURE__ */ a("span", { id: "island-capsule-ttl", class: "island-capsule-ttl mono", children: l })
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
          onMouseDown: (v) => {
            v.button === 0 && n.handleFramelessDragMouseDown(v.detail);
          },
          onDblClick: () => n.toggleFramelessLock(),
          children: [
            /* @__PURE__ */ a(
              "span",
              {
                id: "island-strip-dot",
                class: `island-capsule-dot ${h ? "is-busy" : ""}`,
                "data-level": d,
                "aria-hidden": "true"
              }
            ),
            /* @__PURE__ */ a("span", { id: "island-frameless-title", class: "island-frameless-title", title: g, children: g })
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
function ga(t) {
  return t <= 0 ? 0 : Math.min(800, Math.max(50, Math.round(t / 40)));
}
function va({ state: t, store: n }) {
  const { locale: e } = t, o = !!t.doctor?.ok && t.doctor?.doctor?.integrity === "ok", r = e === "zh" ? "：" : ": ", s = t.doctor?.doctor?.health, p = (s?.dbSizeBytes ?? 0) + (s?.walSizeBytes ?? 0), d = Number(s?.reclaimableBytes ?? 0), h = Number(s?.reclaimablePct ?? 0), l = d > 0 && (d >= 65536 || h >= 10), g = t.stats?.stats?.breakdown, v = g?.cliFilters ?? 0, c = g?.dedups ?? 0, m = t.cutoffBytes === 0 ? i(e, "gateReadDisabled") : i(e, "gateReadEnabled", {
    size: j(t.cutoffBytes),
    lines: ga(t.cutoffBytes),
    noise: "16 KB",
    review: "128 KB"
  }), k = t.maintenanceStatus === "running" ? i(e, "vacuumingBtn") : t.maintenanceStatus === "deferred" ? i(e, "vacuumDeferredBtn") : t.maintenanceStatus === "ok" ? t.maintenanceReclaimedBytes > 0 ? i(e, "vacuumFreedBtn", { size: j(t.maintenanceReclaimedBytes) }) : i(e, "vacuumOkBtn") : i(e, "vacuumBtn");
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
                    r,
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
                    r,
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
                    class: `btn btn-ghost btn-sm ${l ? "" : "hidden"}`,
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
                    children: k
                  }
                )
              ] })
            ] }),
            /* @__PURE__ */ a("div", { class: "metrics-grid", children: [
              /* @__PURE__ */ a("div", { class: "metric-tile", title: i(e, "healthStorageTip"), children: [
                /* @__PURE__ */ a("span", { class: "metric-tile-title", children: i(e, "healthStorage") }),
                /* @__PURE__ */ a("span", { id: "db-size-label", class: "metric-tile-val tabular", children: p > 0 ? j(p) : "SQLite (WAL)" }),
                l && /* @__PURE__ */ a("span", { id: "db-reclaimable-sub", class: "metric-tile-desc tabular", children: i(e, "storageReclaimableFmt", {
                  size: j(d),
                  pct: Math.round(h)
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
                  v,
                  " / ",
                  c
                ] })
              ] })
            ] })
          ] })
        ] })
      ]
    }
  );
}
const jt = /^(?:check|checks|verify|run_checks)$/i, ya = /\s+\(\d+(?:\.\d+)?\s*(?:ms|s)\)$/i, ka = /(?:Verify \[TIMEOUT\b|\(timed out\)|## \[TIMEOUT\b)/i, ba = /^\s*(?:TIMED OUT|Command timed out\b)/i, wa = /\b(?:AssertionError|TypeError|ReferenceError|SyntaxError|error\s+TS\d+|FAIL\b)/i, Ta = /^Checks:\s*\d+\/\d+\s+passed,\s*(\d+)\s+failed/i;
function Ce(t) {
  return !!(t && t !== "default" && t !== "all" && t !== "app");
}
function Bt(t) {
  return typeof t == "number" && Number.isFinite(t) ? t : null;
}
function Fn(t) {
  if (!t) return 0;
  const n = Date.parse(t);
  return Number.isFinite(n) ? n : 0;
}
function Ca(t) {
  return t.scope !== "conversation" ? !1 : !t.autoFollow && Ce(t.lockedConversationId) ? !0 : Ce(t.island?.activeConversationId) || Ce(t.stats?.sessionId) || Ce(t.cacheDiag?.sessionId) || Ce(t.resume?.sessionId);
}
function ze(t) {
  const n = String(t ?? "").replace(/\s+/g, " ").trim();
  return n ? n.replace(ya, "").trim() : "";
}
function Sa(t, n) {
  if (!t) return "";
  if (Array.isArray(t.batchNames) && t.batchNames.length > 1) {
    const o = t.batchNames.map((r) => ze(r)).filter((r) => r && !jt.test(r));
    if (o.length > 0) {
      const r = n === "zh" ? "、" : ", ", s = o.slice(0, 3).join(r), p = o.length > 3 ? `${s} +${o.length - 3}` : s;
      return p.length > 64 ? `${p.slice(0, 61)}...` : p;
    }
  }
  const e = ze(t.name || t.command || "");
  return !e || jt.test(e) ? "" : e.length > 64 ? `${e.slice(0, 61)}...` : e;
}
function ct(t) {
  const n = t.outcome === "pass" || t.outcome === "timeout" ? t.outcome : "fail", e = !!t.missingDetails, o = Array.isArray(t.files) ? t.files.filter((s) => !!s) : [], r = Array.isArray(t.batchNames) && t.batchNames.length > 0 ? t.batchNames.slice(0, 4) : void 0;
  return {
    outcome: n,
    kind: t.kind || "test",
    checkKey: t.checkKey || "",
    name: t.name || t.command || (t.kind === "build" ? "build" : "test"),
    command: t.command || "",
    ...r ? { batchNames: r } : {},
    exitCode: Bt(t.exitCode),
    firstErrorLine: t.firstErrorLine || "",
    errorExcerpt: t.errorExcerpt || "",
    missingDetails: e,
    missingFailureCount: e ? Math.max(1, Number(t.missingFailureCount || 1)) : 0,
    summaryHeader: t.summaryHeader || "",
    files: o,
    at: t.at || null
  };
}
function Qt(t, n) {
  const e = n.kind || t || "test", o = String(n.summary ?? ""), r = String(n.failureExcerpt ?? ""), s = !!n.missingDetails, p = n.command || "", d = s && !p ? o || "run_checks" : ze(n.name || "") || p || (e === "build" ? "build" : "test");
  return {
    outcome: "fail",
    kind: e,
    checkKey: n.checkKey || "",
    name: d,
    command: p,
    exitCode: s ? null : Bt(n.exitCode),
    firstErrorLine: n.firstErrorLine || "",
    errorExcerpt: r || (s ? "" : o),
    missingDetails: s,
    missingFailureCount: s ? Math.max(1, Number(n.missingFailureCount || 1)) : 0,
    summaryHeader: o,
    files: [],
    at: n.at || null,
    _ts: Fn(n.at)
  };
}
function _a(t) {
  const n = t?.sessionCheckpoint;
  if (!n) return null;
  const e = [], o = [], r = (h, l) => {
    if (!l) return;
    const g = String(l.summary ?? ""), v = String(l.failureExcerpt ?? ""), c = l.outcome === "timeout" || l.timedOut === !0, m = !l.ok && !l.outcome && (ka.test(g) || ba.test(v) && !wa.test(v)), k = c || m, T = l.ok ? "pass" : k ? "timeout" : "fail";
    let f = !!l.missingDetails, B = Math.max(0, Number(l.missingFailureCount || 0));
    if (T === "fail" && !v && !f) {
      const L = g.match(Ta), O = L?.[1] ? Number(L[1]) : 0;
      O > 0 && (f = !0, B = O);
    }
    const b = l.command || "", I = Array.isArray(l.batchNames) && l.batchNames.length > 0 ? l.batchNames.slice(0, 4) : void 0, F = T === "timeout" ? l.exitCode === 124 ? 124 : null : Bt(l.exitCode) ?? (l.ok ? 0 : null);
    if (e.push({
      outcome: T,
      kind: h,
      checkKey: l.checkKey || "",
      name: f && !b ? g || "run_checks" : b || h,
      command: b,
      ...I ? { batchNames: I } : {},
      exitCode: F,
      firstErrorLine: T === "fail" && l.firstErrorLine || "",
      errorExcerpt: T === "fail" ? v || (f ? "" : g) : "",
      missingDetails: T === "fail" ? f : !1,
      missingFailureCount: T === "fail" && f ? Math.max(1, B || 1) : 0,
      summaryHeader: g,
      files: [],
      at: l.at || null,
      _ts: Fn(l.at)
    }), Array.isArray(l.unresolvedFailures) && l.unresolvedFailures.length > 0)
      for (const L of l.unresolvedFailures)
        L && o.push(Qt(h, L));
    else T === "timeout" && l.previousFailure && o.push(Qt(h, l.previousFailure));
  };
  if (r("test", n.lastTest), r("build", n.lastBuild), e.length === 0) return null;
  e.sort((h, l) => l._ts - h._ts);
  const s = [...o, ...e.filter((h) => h.outcome === "fail")].sort(
    (h, l) => l._ts - h._ts
  ), p = /* @__PURE__ */ new Set(), d = [];
  for (const h of s) {
    const l = h.checkKey || `${h.kind}:${h.command || h.name}:${h.missingDetails ? "m" : "r"}`;
    p.has(l) || (p.add(l), d.push(Yt(h)));
  }
  return {
    latestCheck: Yt(e[0]),
    latestRealFailure: d[0] ?? null,
    unresolvedFailures: d,
    hasConfirmedResult: !0
  };
}
function Yt(t) {
  const { _ts: n, ...e } = t;
  return e;
}
function xa(t, n) {
  if (!t.checkKey || !t.command || t.missingDetails || t.errorExcerpt || t.firstErrorLine)
    return t;
  const e = n.unresolvedFailures.find(
    (o) => !o.missingDetails && o.checkKey === t.checkKey && o.command === t.command && o.exitCode === t.exitCode && (!o.at || !t.at || Date.parse(o.at) >= Date.parse(t.at))
  );
  return e?.errorExcerpt ? {
    ...t,
    errorExcerpt: e.errorExcerpt,
    firstErrorLine: e.firstErrorLine
  } : t;
}
function Ba(t) {
  const { kv: n = null, resume: e = null, locale: o } = t, r = t.scope ?? "conversation", s = !!(n && n.transcriptFound && n.turnsWithUsage), p = r === "conversation", d = !!t.isConfirmed;
  let h = p && n?.checkStatus ? {
    latestCheck: n.checkStatus.latestCheck ? ct(n.checkStatus.latestCheck) : null,
    latestRealFailure: n.checkStatus.latestRealFailure ? ct(n.checkStatus.latestRealFailure) : null,
    unresolvedFailures: Array.isArray(n.checkStatus.unresolvedFailures) ? n.checkStatus.unresolvedFailures.filter((b) => !!b).map(ct) : [],
    hasConfirmedResult: !!n.checkStatus.hasConfirmedResult
  } : null;
  const l = p && d ? _a(e) : null;
  (!h || !h.hasConfirmedResult) && l && (h = l);
  const g = h?.latestCheck ?? null;
  let v = h?.unresolvedFailures ?? [];
  n?.transcriptSampling?.isTailSampled && l && v.length === 0 && !h?.latestRealFailure && g?.outcome !== "fail" && (v = l.unresolvedFailures);
  let c = h?.latestRealFailure ?? v[0] ?? null;
  l && h !== l && c && (c = xa(c, l));
  const m = n?.loopWatch ?? null, k = Number(m?.editFailOscillations ?? 0), T = Array.isArray(m?.oscillatingFiles) && m.oscillatingFiles[0] || Array.isArray(c?.files) && c.files[0] || "";
  if (!!(s && n?.watermark === "critical")) {
    const b = c ?? (g?.outcome === "fail" ? g : null), I = n?.compactAdvice === "handoff_fresh_window";
    return {
      kind: I ? "fresh_window" : "critical",
      tone: "is-danger",
      text: i(o, I ? "guidanceFreshWindow" : "guidanceCritical"),
      showHandoffBtn: !0,
      errorDetail: b,
      errorIsPrevious: !!(b && g?.outcome === "timeout")
    };
  }
  if (g?.outcome === "timeout")
    return {
      kind: "timeout",
      tone: "is-warn",
      text: i(o, "guidanceTimeout"),
      showHandoffBtn: !1,
      errorDetail: c,
      errorIsPrevious: !0
    };
  if (k >= 2 || g?.outcome === "fail" || v.length > 0) {
    const b = c ?? (g?.outcome === "fail" ? g : null) ?? {
      outcome: "fail",
      kind: "test",
      checkKey: "",
      name: T || "check",
      command: "",
      exitCode: null,
      firstErrorLine: "",
      errorExcerpt: "",
      missingDetails: !1,
      missingFailureCount: 0,
      summaryHeader: "",
      files: T ? [T] : [],
      at: null
    }, I = !!(b.missingDetails && !b.errorExcerpt && !b.firstErrorLine);
    let F;
    if (I) {
      const L = Math.max(1, b.missingFailureCount || v.length || 1);
      g?.outcome === "pass" ? F = i(o, "guidanceFailPrevBatchMissingDetails") : F = L === 1 ? i(o, "guidanceFailMissingDetailsOne") : i(o, "guidanceFailMissingDetailsMany", { n: L });
    } else if (k >= 2)
      k === 2 ? F = T ? i(o, "guidanceFailTwoRoundsFile", { file: T }) : i(o, "guidanceFailTwoRounds") : F = T ? i(o, "guidanceFailManyRoundsFile", { file: T, n: k }) : i(o, "guidanceFailManyRounds", { n: k });
    else {
      const L = ze(c?.name || g?.name || "");
      g?.outcome === "pass" && L ? F = i(o, "guidanceFailUnresolvedCheck", { name: L }) : F = L ? i(o, "guidanceFailSingleCheck", { name: L }) : i(o, "guidanceFailSingle");
    }
    return {
      kind: "fail",
      tone: "is-danger",
      text: F,
      showHandoffBtn: !1,
      errorDetail: b,
      errorIsPrevious: !1
    };
  }
  if (s && (n?.watermark === "warn" || n?.watermark === "ok")) {
    if (n.compactAdvice === "handoff_fresh_window")
      return {
        kind: "fresh_window",
        tone: "is-danger",
        text: i(o, "guidanceFreshWindow"),
        showHandoffBtn: !0,
        errorDetail: null,
        errorIsPrevious: !1
      };
    if (n.compactAdvice === "high_reasoning_purify")
      return {
        kind: "purify",
        tone: "is-warn",
        text: i(o, "guidancePurify"),
        showHandoffBtn: !0,
        errorDetail: null,
        errorIsPrevious: !1
      };
  }
  if (g?.outcome === "pass") {
    const b = Sa(g, o);
    return {
      kind: "pass",
      tone: "is-ok",
      text: b ? i(o, "guidancePassNamed", { name: b }) : i(o, "guidancePass"),
      showHandoffBtn: !1,
      errorDetail: null,
      errorIsPrevious: !1
    };
  }
  return {
    kind: "none",
    tone: "is-neutral",
    text: i(o, "guidanceNoCheck"),
    showHandoffBtn: !1,
    errorDetail: null,
    errorIsPrevious: !1
  };
}
function Ea() {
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
function La() {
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
function Ma() {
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
function Jt({ palette: t, className: n = "appearance-palette-icon" }) {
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
const Xt = [
  { key: "thinking", label: "Thinking" },
  { key: "file_reads", label: "Files" },
  { key: "tool_results", label: "Tools" },
  { key: "assistant", label: "Assistant" },
  { key: "user", label: "User" },
  { key: "tool_calls", label: "Calls" },
  { key: "media", label: "Media" }
];
function Fa({ state: t, store: n }) {
  const { locale: e } = t, o = t.cacheDiag, r = o, s = t.island, p = t.stats?.stats, d = s?.contextTokens ?? 0, h = s?.windowTokens ?? o?.modelProfile?.windowTokens ?? 2e5, l = typeof s?.contextPct == "number" ? s.contextPct : h > 0 ? d / h * 100 : 0, g = Math.max(0, Math.min(100, Math.round(l))), v = Math.max(g, Math.min(100, Math.round(r?.estimatedGhostPct ?? g))), c = s?.watermark ?? o?.watermark ?? "ok", m = c === "critical", k = c === "high", T = m ? "is-critical" : k ? "is-warn" : "", f = Math.round(h * 0.7 / 1e3), B = Math.round(h * 0.9 / 1e3), b = m ? i(e, "wmCritical", { k: B }) : k ? i(e, "wmHigh", { k: f }) : i(e, "wmOk"), I = s?.ttlMaxSec ?? o?.cacheTtlSec ?? 300, F = s?.ttlRemainingSec ?? o?.estimatedTtlSec ?? 0, L = !!s?.isBusy, O = F > I * 0.4 ? "hot" : F > 0 ? "warm" : "cold", E = I > 0 ? Math.max(0, Math.min(100, Math.round(F / I * 100))) : 0, P = r?.idleSec ?? 0, R = L ? i(e, "ttlActiveBadge") : F > 0 ? i(e, "ttlLeftBadge", { rem: Z(F) }) : P > 0 ? i(e, "ttlExpiredBadge", { idle: Z(P) }) : i(e, "ttlColdBadge"), C = L ? i(e, "ttlActiveBar") : F > 0 ? F < 60 ? i(e, "ttlExpiringBar", { rem: Z(F), total: Z(I) }) : i(e, "ttlWarmBar", { rem: Z(F), total: Z(I) }) : P > 0 ? i(e, "ttlExpiredBar", { total: Z(I), idle: Z(P) }) : `0s / ${Z(I)}`, _ = p?.tokensKeptOut ?? 0, G = Math.round(p?.savingsPercent ?? 0), w = p?.keptOutBytes ?? 0, W = typeof r?.cacheHitRatePct == "number" ? `${Math.round(r.cacheHitRatePct)}%` : "--", z = r?.bustCount ?? 0, J = r?.rePrefillWasteTokens ? X(r.rePrefillWasteTokens) : "0", x = t.quota && "quota" in t.quota ? t.quota.quota : t.island?.quota, q = x?.gemini ?? x?.thirdParty ?? null, Q = typeof q?.fiveHour?.remainingPct == "number" ? Math.max(0, Math.min(100, Math.round(q.fiveHour.remainingPct))) : null, ee = typeof q?.weekly?.remainingPct == "number" ? Math.max(0, Math.min(100, Math.round(q.weekly.remainingPct))) : null, me = q?.fiveHour?.resetAtMs ?? 0, Le = q?.weekly?.resetAtMs ?? 0, Ze = Q !== null || ee !== null, Me = (M) => M === null ? "ok" : M <= 15 ? "critical" : M <= 35 ? "warn" : "ok", ve = t.popoutQuickBusyKind ? i(e, "popoutHandoffBusy") : t.popoutQuickCopyStatus === "error" ? i(e, "copyFailedBtn") : t.popoutQuickCopyStatus === "prompt" ? i(e, "handoffPromptCopiedBtn") : t.popoutQuickCopyStatus === "compact" ? i(e, "handoffCompactCopiedBtn") : t.popoutQuickCopyStatus === "brief" ? i(e, "copiedBtn") : !t.island?.activeConversationId && !t.lockedConversationId ? i(e, "popoutHandoffNoTarget") : "", ye = g > 0 ? i(e, "ctxSynthActive", {
    pct: g,
    tok: X(_),
    rate: `${G}%`
  }) : i(e, "ctxSynthIdle", {
    tok: X(_),
    rate: `${G}%`
  }), ae = Ba({
    kv: o,
    resume: t.resume,
    scope: t.scope,
    isConfirmed: Ca(t),
    locale: e
  }), A = ae.errorDetail, ge = A && typeof A.exitCode == "number" && Number.isFinite(A.exitCode) ? A.exitCode : null, ke = A ? A.errorExcerpt.trim() || A.firstErrorLine.trim() || (A.missingDetails ? "" : A.summaryHeader.trim()) || (A.missingDetails ? i(e, "errorViewerMissingDetails", {
    n: Math.max(1, A.missingFailureCount || 1)
  }) : ge !== null ? i(e, "errorViewerNoExcerpt", { code: ge }) : i(e, "errorViewerNoExcerptNoCode")) : "", ie = r?.recentTurns ?? [], oe = r?.compositionBreakdown ?? {}, be = Object.values(oe).reduce(
    (M, K) => M + Number(K || 0),
    0
  ), u = O === "cold" ? i(e, "handoffWarmthCold") : O === "hot" || O === "warm" ? i(e, "handoffWarmthWarm") : i(e, "handoffWarmthDefault"), y = t.handoffCopyStatus === "brief" ? i(e, "copiedBtn") : t.handoffCopyStatus === "error" ? i(e, "copyFailedBtn") : i(e, "copyBriefBtn"), S = t.handoffCopyStatus === "prompt" ? i(e, "handoffPromptCopiedBtn") : i(e, "copyPromptBtn"), N = t.handoffCopyStatus === "compact" ? i(e, "handoffCompactCopiedBtn") : i(e, "copyCompactBtn");
  return /* @__PURE__ */ a(
    "section",
    {
      id: "kv-cache-card",
      "data-band": "ctx",
      class: `card ${T}`,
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
                    (t.globalKeepaliveHydrated && ![0, 1, 3, 5, 10, 20].includes(t.globalKeepaliveMax) ? [0, 1, 3, 5, 10, 20, t.globalKeepaliveMax].sort((M, K) => M - K) : [0, 1, 3, 5, 10, 20]).map((M) => /* @__PURE__ */ a("option", { value: String(M), children: M === 0 ? i(e, "stateOff") : `${M}×` }, M))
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
                  /* @__PURE__ */ a(Ea, {}),
                  /* @__PURE__ */ a("span", { children: i(e, "handoffBrief") })
                ]
              }
            )
          ] })
        ] }),
        /* @__PURE__ */ a("div", { class: `kv-spotlight ${T}`, children: [
          /* @__PURE__ */ a("div", { class: "kv-spotlight-top", children: [
            /* @__PURE__ */ a("div", { class: "kv-spotlight-metric", children: [
              /* @__PURE__ */ a("span", { class: "kv-spotlight-label", children: i(e, "kpiContext") }),
              /* @__PURE__ */ a("span", { id: "kv-ctx-tokens", class: "kv-hero-tokens tabular", children: [
                X(d),
                " / ",
                X(h)
              ] }),
              /* @__PURE__ */ a("span", { id: "kv-ctx-pct", class: "kv-ctx-pct tabular", children: [
                g,
                "%"
              ] })
            ] }),
            /* @__PURE__ */ a("div", { class: "kv-badges-row", children: [
              /* @__PURE__ */ a(
                "span",
                {
                  id: "kv-watermark-badge",
                  class: `badge ${m ? "is-danger" : k ? "is-warn" : "is-ok"}`,
                  children: b
                }
              ),
              r?.model && /* @__PURE__ */ a("span", { id: "kv-model-badge", class: "badge", children: r.model }),
              /* @__PURE__ */ a(
                "span",
                {
                  id: "kv-temp-badge",
                  class: `badge ${O === "hot" ? "is-ok" : O === "warm" ? "is-warn" : ""}`,
                  children: i(
                    e,
                    O === "hot" ? "tempHot" : O === "warm" ? "tempWarm" : "tempCold"
                  )
                }
              ),
              /* @__PURE__ */ a("span", { id: "kv-ttl-badge", class: "badge tabular", children: R })
            ] })
          ] }),
          /* @__PURE__ */ a("div", { class: "kv-dual-track", role: "progressbar", "aria-valuenow": g, "aria-valuemin": 0, "aria-valuemax": 100, children: [
            /* @__PURE__ */ a("div", { class: "kv-track-ghost", style: { width: `${v}%` } }),
            /* @__PURE__ */ a(
              "div",
              {
                class: `kv-track-fill ${T}`,
                style: { width: `${g}%` }
              }
            )
          ] }),
          /* @__PURE__ */ a("div", { class: "kv-synth-note", children: ye })
        ] }),
        /* @__PURE__ */ a("div", { id: "kv-guidance-bar", class: `kv-guidance-bar ${ae.tone}`, "data-popout-hide": "true", children: [
          /* @__PURE__ */ a("span", { children: ae.text }),
          /* @__PURE__ */ a("div", { class: "card-actions", children: [
            A && /* @__PURE__ */ a(
              "button",
              {
                id: "kv-guidance-error-btn",
                type: "button",
                class: "btn btn-sm",
                onClick: () => n.setErrorViewerOpen(!t.errorViewerOpen),
                children: i(e, t.errorViewerOpen ? "guidanceHideErrorBtn" : "guidanceViewErrorBtn")
              }
            ),
            (ae.showHandoffBtn || m) && /* @__PURE__ */ a(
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
        t.errorViewerOpen && A && /* @__PURE__ */ a("div", { id: "kv-error-viewer", class: "kv-error-viewer", children: [
          /* @__PURE__ */ a("div", { class: "kv-handoff-header", children: [
            /* @__PURE__ */ a("div", { class: "kv-badges-row", children: [
              /* @__PURE__ */ a("span", { class: `badge ${ae.errorIsPrevious ? "is-warn" : "is-danger"}`, children: i(e, ae.errorIsPrevious ? "errorBadgePrevious" : "errorBadgeLatest") }),
              (A.checkKey || A.name || A.command || A.summaryHeader) && /* @__PURE__ */ a(
                "span",
                {
                  class: "badge",
                  title: A.command || A.summaryHeader || A.name || "",
                  children: A.checkKey || A.name || A.command || A.summaryHeader
                }
              ),
              ge !== null && /* @__PURE__ */ a("span", { class: "badge tabular", children: i(e, "errorMetaExit", { code: ge }) }),
              A.files.length > 0 && /* @__PURE__ */ a("span", { class: "badge", children: i(e, "errorMetaFile", { file: A.files.join(", ") }) })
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
          /* @__PURE__ */ a("pre", { class: "kv-error-excerpt", children: ke })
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
              /* @__PURE__ */ a("div", { class: "kv-handoff-warmth", children: u }),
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
                    children: y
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
                    children: S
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
                    children: N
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
              /* @__PURE__ */ a("span", { class: "tabular", children: C })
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
              class: `kv-ttl-fill ${F <= 0 ? "is-cold" : F < 60 ? "is-warn" : ""}`,
              style: { width: `${E}%` }
            }
          ) })
        ] }),
        t.isPopoutWindow && t.popoutShowQuota && /* @__PURE__ */ a(
          "button",
          {
            id: "popout-quota-strip",
            type: "button",
            class: `popout-quota-strip ${Ze ? "" : "hidden"}`,
            "aria-label": i(e, "quotaClickRefreshTip"),
            title: i(e, "quotaClickRefreshTip"),
            onClick: () => void n.refreshQuota(),
            children: [
              /* @__PURE__ */ a("div", { class: "popout-quota-col", "data-level": Me(Q), children: [
                /* @__PURE__ */ a("div", { class: "popout-quota-head", children: [
                  /* @__PURE__ */ a("span", { class: "popout-quota-label", children: i(e, "quota5hShort") }),
                  /* @__PURE__ */ a("span", { class: "popout-quota-val tabular", children: [
                    Q !== null ? `${Q}%` : "--",
                    me > 0 ? ` · ${We(me, Q ?? 0, e)}` : ""
                  ] })
                ] }),
                /* @__PURE__ */ a("span", { class: "popout-quota-track", children: /* @__PURE__ */ a("span", { class: "popout-quota-fill", style: { width: `${Q ?? 0}%` } }) })
              ] }),
              /* @__PURE__ */ a("div", { class: "popout-quota-col", "data-level": Me(ee), children: [
                /* @__PURE__ */ a("div", { class: "popout-quota-head", children: [
                  /* @__PURE__ */ a("span", { class: "popout-quota-label", children: i(e, "quotaWkShort") }),
                  /* @__PURE__ */ a("span", { class: "popout-quota-val tabular", children: [
                    ee !== null ? `${ee}%` : "--",
                    Le > 0 ? ` · ${We(Le, ee ?? 0, e)}` : ""
                  ] })
                ] }),
                /* @__PURE__ */ a("span", { class: "popout-quota-track", children: /* @__PURE__ */ a("span", { class: "popout-quota-fill", style: { width: `${ee ?? 0}%` } }) })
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
            ve && /* @__PURE__ */ a("span", { id: "popout-handoff-status", class: "popout-handoff-status", role: "status", children: ve })
          ] })
        ] }),
        /* @__PURE__ */ a("div", { class: "kv-kpi-grid", children: [
          /* @__PURE__ */ a("div", { class: "kv-kpi-cell", children: [
            /* @__PURE__ */ a("span", { class: "kv-kpi-label", children: i(e, "kpiCacheHit") }),
            /* @__PURE__ */ a("span", { id: "kv-kpi-hit", class: "kv-kpi-value tabular", children: W }),
            /* @__PURE__ */ a("span", { class: "kv-kpi-sub tabular", children: ie.length > 0 ? `${ie.length} turns` : i(e, "noTranscriptUsage") })
          ] }),
          /* @__PURE__ */ a("div", { class: "kv-kpi-cell", children: [
            /* @__PURE__ */ a("span", { class: "kv-kpi-label", children: i(e, "kpiGuardSaved") }),
            /* @__PURE__ */ a("span", { id: "kv-kpi-saved", class: "kv-kpi-value tabular", children: X(_) }),
            /* @__PURE__ */ a("span", { class: "kv-kpi-sub tabular", children: [
              i(e, "guardSavedSub", { rate: `${G}%` }),
              " · ",
              j(w)
            ] })
          ] }),
          /* @__PURE__ */ a("div", { class: "kv-kpi-cell", children: [
            /* @__PURE__ */ a("span", { class: "kv-kpi-label", children: i(e, "kpiCacheBusts") }),
            /* @__PURE__ */ a("span", { id: "kv-kpi-busts", class: "kv-kpi-value tabular", children: z }),
            /* @__PURE__ */ a("span", { class: "kv-kpi-sub", children: r?.latestBustReason || i(e, "bustAwaiting") })
          ] }),
          /* @__PURE__ */ a("div", { class: "kv-kpi-cell", children: [
            /* @__PURE__ */ a("span", { class: "kv-kpi-label", children: i(e, "kpiRePrefillWaste") }),
            /* @__PURE__ */ a("span", { id: "kv-kpi-waste", class: "kv-kpi-value tabular", children: J }),
            /* @__PURE__ */ a("span", { class: "kv-kpi-sub", children: i(e, "ttlBarLabel") })
          ] })
        ] }),
        /* @__PURE__ */ a("div", { class: "kv-subgrid", "data-popout-hide": "true", children: [
          be > 0 && /* @__PURE__ */ a(le, { children: [
            /* @__PURE__ */ a("div", { class: "kv-ttl-head", children: /* @__PURE__ */ a("strong", { children: i(e, "compTitle") }) }),
            /* @__PURE__ */ a("div", { class: "kv-comp-bar", children: Xt.map((M) => {
              const K = Number(oe[M.key] ?? 0);
              if (K <= 0) return null;
              const ce = Math.max(2, Math.round(K / be * 100));
              return /* @__PURE__ */ a(
                "div",
                {
                  class: `kv-comp-seg-${M.key}`,
                  style: { width: `${ce}%` },
                  title: `${M.label}: ${X(K)}`
                },
                M.key
              );
            }) }),
            /* @__PURE__ */ a("div", { class: "kv-comp-legend", children: Xt.map((M) => {
              const K = Number(oe[M.key] ?? 0);
              return K <= 0 ? null : /* @__PURE__ */ a("span", { class: "kv-comp-legend-item tabular", children: [
                /* @__PURE__ */ a("span", { class: `kv-comp-dot kv-comp-seg-${M.key}`, "aria-hidden": "true" }),
                /* @__PURE__ */ a("span", { children: [
                  M.label,
                  " ",
                  X(K)
                ] })
              ] }, M.key);
            }) })
          ] }),
          ie.length > 0 && /* @__PURE__ */ a("div", { children: [
            /* @__PURE__ */ a("div", { class: "kv-ttl-head", children: /* @__PURE__ */ a("span", { children: i(e, t.palette === "sakura" ? "turnsLegendSakura" : "turnsLegend") }) }),
            /* @__PURE__ */ a("div", { class: "kv-turns-strip", children: ie.slice(-24).map((M, K) => {
              const ce = Math.max(0, Math.min(100, Math.round(M.cacheHitPct ?? 0))), Je = M.busted ? "kv-turn-bar is-bust" : ce >= 85 ? "kv-turn-bar" : "kv-turn-bar is-mid";
              return /* @__PURE__ */ a(
                "div",
                {
                  class: Je,
                  style: { height: `${Math.max(18, ce)}%` },
                  title: `Turn ${K + 1}: ${ce}%`
                },
                K
              );
            }) })
          ] })
        ] })
      ]
    }
  );
}
const dt = 4400;
function Ia({ state: t, store: n }) {
  const { locale: e } = t, o = t.safety?.audit, r = o?.status ?? t.safety?.status ?? "not_detected", s = o?.precheckCalls ?? 0, p = o?.heavyCalls ?? 0, d = p > 0 ? Math.round((o?.heavyCharsTotal ?? 0) / p / 1e3) : 0, h = o?.rateLimit429Count ?? 0, l = o?.fallbackEscalationCount ?? 0, g = o?.stage1Total ?? 0, v = o?.recognizedLines ?? 0, c = o?.bytesScanned ?? 0, m = Math.min(100, Math.round(s / dt * 100));
  let k = "badge", T = i(e, "safetyBadgeNotDetected"), f = i(e, "safetyInlineNotDetected");
  return r === "disabled" ? (T = i(e, "safetyBadgeDisabled"), f = i(e, "safetyInlineDisabled")) : r === "no_events" ? (k = "badge is-ok", T = i(e, "safetyBadgeNoEvents"), f = i(e, "safetyInlineNoEvents", { bytes: j(c) })) : r === "ok" ? (k = "badge is-ok", T = i(e, "safetyBadgeOk"), f = i(e, "safetyInlineOk", {
    pre: s,
    lim: dt,
    heavy: p
  })) : r === "warn" || r === "near_limit" ? (k = "badge is-warn", T = i(e, "safetyBadgeWarn"), f = i(e, "safetyInlineWarn", {
    pre: s,
    lim: dt,
    pct: m
  })) : r === "burst" ? (k = "badge is-warn", T = i(e, "safetyBadgeBurst"), f = i(e, "safetyInlineBurst", { heavy: p })) : r === "avalanche" && (k = "badge is-danger", T = i(e, "safetyBadgeAvalanche"), f = i(e, "safetyInlineAvalanche", {
    c429: h + l,
    heavy: p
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
            /* @__PURE__ */ a("span", { id: "safety-status-badge", class: k, children: T }),
            /* @__PURE__ */ a("span", { id: "safety-inline-msg", class: "safety-inline-msg", children: f })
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
                  /* @__PURE__ */ a("span", { id: "safety-kpi-precheck", class: "kv-kpi-value tabular", children: s }),
                  /* @__PURE__ */ a("span", { class: "kv-kpi-sub tabular", children: i(e, m >= 75 ? "safetyPreSubWarn" : "safetyPreSubOk", {
                    pct: m
                  }) })
                ] }),
                /* @__PURE__ */ a("div", { class: "safety-kpi-card", title: i(e, "safetyKpiHeavyTip"), children: [
                  /* @__PURE__ */ a("span", { class: "kv-kpi-label", children: i(e, "safetyKpiHeavy") }),
                  /* @__PURE__ */ a("span", { id: "safety-kpi-heavy", class: "kv-kpi-value tabular", children: i(e, "safetyHeavyCountFmt", { count: p }) }),
                  /* @__PURE__ */ a("span", { class: "kv-kpi-sub tabular", children: i(e, "safetyAvgCharsFmt", { avgK: d }) })
                ] }),
                /* @__PURE__ */ a("div", { class: "safety-kpi-card", title: i(e, "safetyKpiHiddenTip"), children: [
                  /* @__PURE__ */ a("span", { class: "kv-kpi-label", children: i(e, "safetyKpiHidden") }),
                  /* @__PURE__ */ a("span", { id: "safety-kpi-hidden", class: "kv-kpi-value tabular", children: g }),
                  /* @__PURE__ */ a("span", { class: "kv-kpi-sub tabular", children: i(e, "safetyReqsFmt", { lines: v }) })
                ] }),
                /* @__PURE__ */ a("div", { class: "safety-kpi-card", title: i(e, "safetyKpi429Tip"), children: [
                  /* @__PURE__ */ a("span", { class: "kv-kpi-label", children: i(e, "safetyKpi429") }),
                  /* @__PURE__ */ a("span", { id: "safety-kpi-429", class: "kv-kpi-value tabular", children: h }),
                  /* @__PURE__ */ a("span", { class: "kv-kpi-sub tabular", children: i(e, "safety429SubFmt", { esc: l }) })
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
function Aa({ state: t }) {
  const { locale: n } = t, e = t.stats?.stats, o = e?.totalRawBytes ?? 0, r = e?.totalReturnedBytes ?? 0, s = e?.keptOutBytes ?? Math.max(0, o - r), p = Math.max(0, Math.min(100, Math.round(e?.savingsPercent ?? 0))), d = o > 0 ? Math.max(0, 100 - p) : 0, h = e?.tokensKeptOut ?? 0, l = e?.chunksCount ?? 0, g = e?.sourcesCount ?? 0, v = t.stats?.netRoi, c = !!(v && v.trackedSessions > 0), m = v?.currentToolLoading || "fast-eager", k = v?.recommendedToolLoading || m, T = v?.netTokensSingleTurn ?? 0, f = !!(v && v.recommendedToolLoading === "lazy" && m !== "lazy" && v.recommendation);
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
          /* @__PURE__ */ a("span", { id: "savings-pct-badge", class: "badge is-ok tabular", children: i(n, "pctSaved", { rate: `${p}%` }) })
        ] }) }),
        /* @__PURE__ */ a("div", { class: "savings-progress-wrap", title: i(n, "savingsBarTip"), children: [
          /* @__PURE__ */ a("div", { class: "savings-progress-labels", children: [
            /* @__PURE__ */ a("span", { children: [
              i(n, "contextSaved"),
              ": ",
              /* @__PURE__ */ a("strong", { children: j(s) })
            ] }),
            /* @__PURE__ */ a("span", { children: [
              i(n, "returnedTip"),
              ": ",
              /* @__PURE__ */ a("strong", { children: j(r) })
            ] })
          ] }),
          /* @__PURE__ */ a("div", { class: "savings-dual-track", children: [
            /* @__PURE__ */ a(
              "div",
              {
                id: "savings-kept-bar",
                class: "savings-saved-fill",
                style: { width: `${p}%` },
                title: `${i(n, "keptOutTip")}: ${j(s)}`
              }
            ),
            /* @__PURE__ */ a(
              "div",
              {
                id: "savings-used-bar",
                class: "savings-used-fill",
                style: { width: `${d}%` },
                title: `${i(n, "returnedTip")}: ${j(r)}`
              }
            )
          ] })
        ] }),
        /* @__PURE__ */ a("div", { class: "metrics-grid", children: [
          /* @__PURE__ */ a("div", { class: "metric-tile", title: i(n, "metricReductionTip"), children: [
            /* @__PURE__ */ a("span", { class: "metric-tile-title", children: i(n, "metricReductionTitle") }),
            /* @__PURE__ */ a("span", { id: "metric-reduction-rate", class: "metric-tile-val tabular", children: [
              p,
              "%"
            ] }),
            /* @__PURE__ */ a("span", { class: "metric-tile-desc", children: i(n, "metricReductionDesc") })
          ] }),
          /* @__PURE__ */ a("div", { class: "metric-tile", title: i(n, "metricTokensTip"), children: [
            /* @__PURE__ */ a("span", { class: "metric-tile-title", children: i(n, "metricTokensTitle") }),
            /* @__PURE__ */ a("span", { id: "metric-tokens-saved", class: "metric-tile-val tabular", children: [
              "~",
              X(h)
            ] }),
            /* @__PURE__ */ a("span", { class: "metric-tile-desc", children: [
              i(n, "metricTokensDescPrefix"),
              " ",
              j(s)
            ] })
          ] }),
          /* @__PURE__ */ a("div", { class: "metric-tile", title: i(n, "metricFilteredTip"), children: [
            /* @__PURE__ */ a("span", { class: "metric-tile-title", children: i(n, "metricFilteredTitle") }),
            /* @__PURE__ */ a("span", { id: "metric-data-filtered", class: "metric-tile-val tabular", children: [
              j(o),
              " → ",
              j(r)
            ] }),
            /* @__PURE__ */ a("span", { class: "metric-tile-desc", children: i(n, "metricFilteredDesc") })
          ] }),
          /* @__PURE__ */ a("div", { class: "metric-tile", title: i(n, "metricChunksTip"), children: [
            /* @__PURE__ */ a("span", { class: "metric-tile-title", children: i(n, "metricChunksTitle") }),
            /* @__PURE__ */ a("span", { id: "metric-search-chunks", class: "metric-tile-val tabular", children: l }),
            /* @__PURE__ */ a("span", { class: "metric-tile-desc", children: g === 1 ? i(n, "inSourcesOne") : i(n, "inSourcesMany", { n: g }) })
          ] })
        ] }),
        c && v ? /* @__PURE__ */ a("div", { id: "net-roi-section", class: "savings-progress-wrap", children: [
          /* @__PURE__ */ a("div", { class: "card-head", children: /* @__PURE__ */ a("div", { class: "card-title-group", children: [
            /* @__PURE__ */ a("span", { class: "metric-tile-title", children: i(n, "netRoiTitle") }),
            /* @__PURE__ */ a(
              "span",
              {
                id: "net-roi-mode-badge",
                class: `badge tabular ${m === "lazy" ? "is-ok" : "is-accent"}`,
                children: m
              }
            )
          ] }) }),
          /* @__PURE__ */ a("div", { class: "metrics-grid", children: [
            /* @__PURE__ */ a("div", { class: "metric-tile", children: [
              /* @__PURE__ */ a("span", { class: "metric-tile-title", children: i(n, "netRoiZeroTriggerTitle") }),
              /* @__PURE__ */ a("span", { id: "net-roi-zero-trigger", class: "metric-tile-val tabular", children: [
                v.zeroTriggerPct,
                "%"
              ] }),
              /* @__PURE__ */ a("span", { class: "metric-tile-desc", children: i(n, "netRoiZeroTriggerDesc", {
                zero: v.zeroTriggerSessions,
                tracked: v.trackedSessions
              }) })
            ] }),
            /* @__PURE__ */ a("div", { class: "metric-tile", children: [
              /* @__PURE__ */ a("span", { class: "metric-tile-title", children: i(n, "netRoiStandingTaxTitle") }),
              /* @__PURE__ */ a("span", { id: "net-roi-standing-tax", class: "metric-tile-val tabular", children: X(v.totalStandingTaxTokens) }),
              /* @__PURE__ */ a("span", { class: "metric-tile-desc", children: i(n, "netRoiStandingTaxDesc", {
                rate: v.standingTaxTokensPerSession
              }) })
            ] }),
            /* @__PURE__ */ a("div", { class: "metric-tile", children: [
              /* @__PURE__ */ a("span", { class: "metric-tile-title", children: i(n, "netRoiHonestSavedTitle") }),
              /* @__PURE__ */ a("span", { id: "net-roi-honest-saved", class: "metric-tile-val tabular", children: X(v.honestTokensSaved) }),
              /* @__PURE__ */ a("span", { class: "metric-tile-desc", children: i(n, "netRoiHonestSavedDesc", {
                active: v.activeSessions
              }) })
            ] }),
            /* @__PURE__ */ a("div", { class: "metric-tile", children: [
              /* @__PURE__ */ a("span", { class: "metric-tile-title", children: i(n, "netRoiSingleTurnTitle") }),
              /* @__PURE__ */ a("span", { id: "net-roi-single-turn", class: "metric-tile-val tabular", children: `${T >= 0 ? "+" : "-"}${X(Math.abs(T))}` }),
              /* @__PURE__ */ a("span", { class: "metric-tile-desc", children: i(n, "netRoiSingleTurnDesc", { rec: k }) })
            ] })
          ] }),
          f ? /* @__PURE__ */ a("div", { id: "net-roi-recommendation", class: "version-update-banner", role: "status", children: v.recommendation }) : null
        ] }) : null
      ]
    }
  );
}
function Pa(t) {
  if (!t) return "";
  const n = t.replace(/\\/g, "/").split("/").filter(Boolean);
  return n.length <= 3 ? n.join("/") : n.slice(-3).join("/");
}
function Oa({ state: t, store: n }) {
  const { locale: e } = t, o = t.resume?.recentSources ?? [], r = (t.resume?.recentEvents ?? []).filter(
    (d) => d.kind === "interception" || d.kind === "cli_filter" || d.kind === "dedup"
  ), s = t.scope === "app" ? "purgeAppBtn" : t.scope === "lifetime" ? "purgeLifetimeBtn" : "purgeConvBtn", p = t.scope === "app" ? "purgeAppTip" : t.scope === "lifetime" ? "purgeLifetimeTip" : "purgeConvTip";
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
              onInput: (d) => n.setSearchQuery(d.target.value),
              onKeyDown: (d) => {
                d.key === "Enter" && !d.isComposing && n.executeSearch();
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
          !t.searchLoading && !t.searchError && t.searchMode === "search" && t.searchHits.map((d, h) => {
            const l = d.snippet || "", g = l.length > 260 ? `${l.slice(0, 260)}...` : l;
            return /* @__PURE__ */ a("div", { class: "result-item", children: [
              /* @__PURE__ */ a("div", { class: "result-head", children: [
                /* @__PURE__ */ a("span", { class: "result-title", children: d.title || d.sourceId }),
                /* @__PURE__ */ a("span", { class: "result-badge", children: [
                  "RRF: ",
                  Number(d.rrfScore) || 0
                ] })
              ] }),
              /* @__PURE__ */ a("div", { class: "result-body", children: g })
            ] }, `${d.sourceId}-${d.ord}-${h}`);
          }),
          !t.searchLoading && !t.searchError && t.searchMode === "chunks" && t.searchChunks.map((d, h) => {
            const l = typeof d.body == "string" ? d.body : String(d.body ?? ""), g = l.length > 380 ? `${l.slice(0, 380)}...` : l;
            return /* @__PURE__ */ a("div", { class: "result-item", children: [
              /* @__PURE__ */ a("div", { class: "result-head", children: [
                /* @__PURE__ */ a("span", { class: "result-title", children: [
                  d.title || t.searchChunksLabel,
                  " [",
                  i(e, "chunkLabel", { i: h + 1, total: t.searchChunks.length }),
                  "]"
                ] }),
                /* @__PURE__ */ a("span", { class: "result-badge", children: [
                  l.length,
                  " B"
                ] })
              ] }),
              /* @__PURE__ */ a("div", { class: "result-body", children: g })
            ] }, `${d.ord}-${h}`);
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
                title: i(e, p),
                onClick: () => void n.purgeScope(),
                children: i(e, s)
              }
            )
          ] }),
          t.purgeError && /* @__PURE__ */ a("div", { class: "muted-note val-danger", children: t.purgeError }),
          /* @__PURE__ */ a("div", { id: "sources-list", class: "sources-list", children: [
            !t.resume && /* @__PURE__ */ a("div", { class: "muted-note", children: i(e, "loadingSources") }),
            t.resume && r.length === 0 && o.length === 0 && /* @__PURE__ */ a("div", { class: "muted-note", children: i(e, "noSourcesView") }),
            r.map((d) => {
              const h = d.kind === "cli_filter", l = d.kind === "dedup", g = h ? "is-filter" : l ? "is-dedup" : "is-block", v = h ? "source-action-filter" : l ? "source-action-dedup" : "source-action-block", c = h ? i(e, "filteredPrefix", { key: d.key || "cli" }) : l ? i(e, "dedupPrefix", { tool: d.tool || "" }) : i(e, "blockedPrefix", { tool: d.tool || "" }), m = Math.max(0, Number(d.sandboxBytes || 0) - Number(d.returnedBytes || 0));
              return /* @__PURE__ */ a("div", { class: "source-row", children: [
                /* @__PURE__ */ a("div", { class: "source-left", children: [
                  /* @__PURE__ */ a("span", { class: `source-dot ${g}`, "aria-hidden": "true" }),
                  /* @__PURE__ */ a("span", { class: "truncate", children: [
                    /* @__PURE__ */ a("span", { class: v, children: c }),
                    " ",
                    /* @__PURE__ */ a("span", { children: Pa(d.path || d.tool || "") })
                  ] })
                ] }),
                /* @__PURE__ */ a("div", { class: "source-right tabular", children: [
                  /* @__PURE__ */ a("span", { class: v, children: j(m) }),
                  /* @__PURE__ */ a("span", { class: "muted-note", children: i(e, "savedWord") })
                ] })
              ] }, `ev-${d.seq}`);
            }),
            o.map((d) => {
              const h = i(e, d.chunkCount === 1 ? "chunkOne" : "chunkMany");
              return /* @__PURE__ */ a(
                "button",
                {
                  type: "button",
                  class: "source-row is-clickable",
                  "data-source-id": d.id,
                  "data-source-label": d.label,
                  title: i(e, "clickToInspectSource", { label: d.label }),
                  onClick: () => void n.inspectSource(d.id, d.label),
                  children: [
                    /* @__PURE__ */ a("span", { class: "source-left", children: [
                      /* @__PURE__ */ a("span", { class: "source-dot is-index", "aria-hidden": "true" }),
                      /* @__PURE__ */ a("span", { class: "truncate", children: d.label })
                    ] }),
                    /* @__PURE__ */ a("span", { class: "source-right tabular", children: [
                      /* @__PURE__ */ a("span", { children: j(d.bytesTotal) }),
                      /* @__PURE__ */ a("span", { class: "muted-note", children: [
                        "(",
                        d.chunkCount,
                        " ",
                        h,
                        ")"
                      ] })
                    ] })
                  ]
                },
                d.id
              );
            })
          ] })
        ] })
      ]
    }
  );
}
const Lt = "agy-dart-ui-theme", Mt = "agy-dart-ui-palette", Ye = [
  "macaron",
  "sakura",
  "unit00",
  "kairos",
  "pandora",
  "echo3",
  "candy",
  "classic"
], Ra = ["auto", "light", "mocha"];
function Ft(t) {
  const n = String(t ?? "").trim().toLowerCase();
  return Ye.includes(n) ? n : "macaron";
}
function It(t) {
  const n = String(t ?? "").trim().toLowerCase();
  return n === "light" || n === "mocha" || n === "auto" ? n : "auto";
}
function Ve(t, n) {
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
function Na(t, n, e = !1) {
  const o = Ft(t), r = n === "mocha";
  switch (o) {
    case "classic":
      return r ? "#09090f" : e ? "#eef2f6" : "#ffffff";
    case "sakura":
      return r ? "#1A0E14" : "#FFF5F8";
    case "unit00":
      return r ? "#0A141E" : "#F8FCFF";
    case "kairos":
      return r ? "#0E1117" : "#E9EDF3";
    case "pandora":
      return r ? "#14171D" : "#EDE1C5";
    case "echo3":
      return r ? "#0A0B1E" : "#E4EEF6";
    case "candy":
      return r ? "#111520" : "#F4F4F0";
    case "macaron":
    default:
      return r ? "#0F1116" : "#F4F4F0";
  }
}
function Da(t = typeof document < "u" ? document : null, n = typeof localStorage < "u" ? localStorage : null) {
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
function Ha(t = typeof document < "u" ? document : null, n = typeof localStorage < "u" ? localStorage : null) {
  const e = t?.documentElement?.getAttribute("data-saved-palette")?.trim().toLowerCase() ?? "";
  if (Ye.includes(e))
    return e;
  try {
    if (n)
      return Ft(n.getItem(Mt));
  } catch {
  }
  return "macaron";
}
function He(t, n = {}) {
  const e = It(t), o = Ve(e, n.matchMediaFn), r = n.doc !== void 0 ? n.doc : typeof document < "u" ? document : null, s = n.storage !== void 0 ? n.storage : typeof localStorage < "u" ? localStorage : null, p = r?.documentElement;
  if (p && (p.dataset.themeMode = e, p.setAttribute("data-theme", o), (n.persist || p.getAttribute("data-saved-theme-mode")) && p.setAttribute("data-saved-theme-mode", e)), n.persist)
    try {
      s?.setItem(Lt, e);
    } catch {
    }
  return { themeMode: e, effectiveTheme: o };
}
function yt(t, n = {}) {
  const e = Ft(t), o = n.doc !== void 0 ? n.doc : typeof document < "u" ? document : null, r = n.storage !== void 0 ? n.storage : typeof localStorage < "u" ? localStorage : null, s = o?.documentElement;
  if (s && (s.setAttribute("data-palette", e), (n.persist || s.getAttribute("data-saved-palette")) && s.setAttribute("data-saved-palette", e)), n.persist)
    try {
      r?.setItem(Mt, e);
    } catch {
    }
  return e;
}
function he(t, n, e = typeof document < "u" ? document : null) {
  const o = e?.documentElement?.getAttribute("data-popout") === "1", r = Na(t, n, o);
  if (e) {
    let s = e.getElementById("theme-color-meta") ?? e.querySelector('meta[name="theme-color"]');
    !s && e.head && (s = e.createElement("meta"), s.id = "theme-color-meta", s.setAttribute("name", "theme-color"), e.head.appendChild(s)), s?.setAttribute("content", r);
  }
  return r;
}
function Ka(t = {}) {
  const n = t.doc !== void 0 ? t.doc : typeof document < "u" ? document : null, e = t.storage !== void 0 ? t.storage : typeof localStorage < "u" ? localStorage : null, o = t.win !== void 0 ? t.win : typeof window < "u" ? window : null;
  let r = Da(n, e), s = Ha(n, e);
  try {
    const l = t.search ?? o?.location?.search ?? "", g = new URLSearchParams(l);
    if (g.get("popout") === "1" && g.get("frameless") === "1") {
      const v = g.get("theme")?.trim().toLowerCase();
      (v === "light" || v === "mocha") && (r = v);
      const c = g.get("palette")?.trim().toLowerCase();
      c && Ye.includes(c) && (s = c);
    }
  } catch {
  }
  const p = o && typeof o.matchMedia == "function" ? (l) => o.matchMedia(l) : void 0, { effectiveTheme: d } = He(r, { doc: n, storage: e, matchMediaFn: p });
  yt(s, { doc: n, storage: e }), he(s, d, n);
  const h = [];
  if (o && typeof o.addEventListener == "function") {
    const l = (g) => {
      if (g.key === Mt && g.newValue) {
        s = yt(g.newValue, { doc: n, storage: e });
        const v = Ve(r, p);
        he(s, v, n), t.onChange?.({ themeMode: r, effectiveTheme: v, palette: s });
      } else if (g.key === Lt && g.newValue) {
        const v = He(g.newValue, { doc: n, storage: e, matchMediaFn: p });
        r = v.themeMode, he(s, v.effectiveTheme, n), t.onChange?.({ themeMode: r, effectiveTheme: v.effectiveTheme, palette: s });
      }
    };
    if (o.addEventListener("storage", l), h.push(() => o.removeEventListener("storage", l)), typeof o.matchMedia == "function") {
      const g = o.matchMedia("(prefers-color-scheme: dark)"), v = () => {
        if (It(n?.documentElement?.dataset.themeMode ?? r) === "auto") {
          const m = He("auto", { doc: n, storage: e, matchMediaFn: p });
          he(s, m.effectiveTheme, n), t.onChange?.({ themeMode: m.themeMode, effectiveTheme: m.effectiveTheme, palette: s });
        }
      };
      typeof g.addEventListener == "function" && (g.addEventListener("change", v), h.push(() => g.removeEventListener("change", v)));
    }
  }
  return () => {
    for (const l of h) l();
  };
}
const In = "agy-dart-handoff-greeting", en = ["baby", "partner", "wingman", "none", "custom"], $a = 24, qa = {
  baby: { zh: "宝宝", en: "Sweetie" },
  partner: { zh: "伙伴", en: "Partner" },
  wingman: { zh: "战友", en: "Wingman" }
}, tn = /^[\s,，、:：!！?？。.\-—~～]+|[\s,，、:：!！?？。.\-—~～]+$/g, Ua = /\[REDACTED:[A-Z0-9_]+\]/, Ga = [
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
  const n = t.replace(/[\x00-\x1f\x7f]/g, " ").replace(/["'`「」『』<>]/g, "").replace(/\s+/g, " ").replace(tn, "");
  return n ? Array.from(n).slice(0, $a).join("").replace(tn, "") : "";
}
function Ee(t) {
  const n = { mode: "baby", custom: "" };
  if (!t || typeof t != "object" || Array.isArray(t)) {
    if (typeof t == "string") {
      const p = t.trim();
      if (!p) return n;
      try {
        return Ee(JSON.parse(p));
      } catch {
        const d = p.toLowerCase();
        return en.includes(d) ? { mode: d, custom: "" } : n;
      }
    }
    return n;
  }
  const e = t;
  if (!e.mode && !e.custom && typeof e.raw == "string" && e.raw.trim())
    return Ee(e.raw);
  const o = typeof e.mode == "string" ? e.mode.trim().toLowerCase() : "", r = en.includes(o) ? o : "baby", s = typeof e.custom == "string" ? An(e.custom) : "";
  return { mode: r, custom: s };
}
function Wa(t = typeof localStorage < "u" ? localStorage : null) {
  try {
    const n = t?.getItem(In);
    if (n) return Ee(n);
  } catch {
  }
  return { mode: "baby", custom: "" };
}
function nn(t, n = typeof localStorage < "u" ? localStorage : null) {
  const e = Ee(t);
  try {
    n?.setItem(In, JSON.stringify(e));
  } catch {
  }
  return e;
}
function za(t, n) {
  const e = Ee(t);
  if (e.mode === "none") return "";
  if (e.mode === "custom") return e.custom;
  const o = qa[e.mode];
  return n === "zh" ? o.zh : o.en;
}
function ue(t) {
  let n = t;
  for (const e of Ga)
    n = n.replace(e.re, e.replacement);
  return n;
}
function Va(t, n) {
  if (!t || n <= 0) return "";
  let e = 0, o = "";
  for (const r of t) {
    const s = r.length;
    if (e + s > n) return o;
    o += r, e += s;
  }
  return o;
}
function ut(t, n = 96) {
  if (!t) return "";
  const e = n > 0 ? n : 96, o = t.replace(/[\r\n\t\x00-\x1f\x7f-\x9f\s]+/g, " ").trim();
  if (!o) return "";
  if (o.length <= e) return o;
  const r = e >= 16 ? "..." : "", s = Math.max(0, e - r.length);
  return Va(o, s) + r;
}
function H(t) {
  const n = t.replace(/[\r\n]/g, " ").trim(), o = (n.match(/`+/g) ?? []).reduce((p, d) => Math.max(p, d.length), 0), r = "`".repeat(o + 1);
  return n.startsWith("`") || n.endsWith("`") || n.startsWith(" ") && n.endsWith(" ") && n.trim().length > 0 ? `${r} ${n} ${r}` : `${r}${n}${r}`;
}
function Se(t) {
  const n = t.replace(/[\r\n]/g, " ").trim();
  return n ? n.includes("```") ? H(n) : n : "";
}
function ja(t) {
  if (!t.anchors || !t.anchors.confirmed)
    return "";
  const n = !!t.secretRedactionEnabled, e = t.anchors, o = t.lang === "zh", r = [];
  let s = "";
  e.conversationId && (s = n ? ut(ue(e.conversationId), 96) : e.conversationId), s && r.push(o ? `- 会话 ID：${H(s)}` : `- Conversation: ${H(s)}`);
  let p = "";
  if (e.sessionId && (p = n ? ut(ue(e.sessionId), 96) : e.sessionId), p && p !== s && r.push(
    o ? `- 检查点 Session：${H(p)}` : `- Checkpoint Session: ${H(p)}`
  ), e.workspace && r.push(o ? `- 工作区：${H(e.workspace)}` : `- Workspace: ${H(e.workspace)}`), e.branch && r.push(o ? `- Git 分支：${H(e.branch)}` : `- Git Branch: ${H(e.branch)}`), e.sampledAt || e.gitHeadStatus || e.gitHead || e.gitDirtyEntries !== void 0 && e.gitDirtyEntries !== null) {
    let c = o ? "未知" : "Unknown";
    e.gitHeadStatus === "commit" && e.gitHead ? c = H(e.gitHead) : e.gitHeadStatus === "unborn" && (c = o ? "尚无提交" : "No commits yet");
    let m = o ? "未知" : "Unknown";
    typeof e.gitDirtyEntries == "number" && e.gitDirtyEntries >= 0 && (m = H(String(e.gitDirtyEntries)));
    const k = e.sampledAt ? H(e.sampledAt) : o ? "未知" : "Unknown";
    r.push(
      o ? `- Git 现场（采样 UTC：${k}）：HEAD ${c}；脏条目数（\`status --porcelain=v1 -b -z --untracked-files=normal\`）：${m}` : `- Git Snapshot (sampled UTC: ${k}): HEAD ${c}; Dirty Entries (\`status --porcelain=v1 -b -z --untracked-files=normal\`): ${m}`
    );
  }
  if (e.artifacts && e.artifacts.length > 0) {
    const c = e.artifacts.map((m) => `${H(m.name)} (${H(m.path)})`).join(", ");
    r.push(o ? `- 计划与产物：${c}` : `- Plan & Artifacts: ${c}`);
  }
  if (e.nextTasks && e.nextTasks.length > 0) {
    const c = e.nextTasks.map((m) => Se(m)).filter(Boolean);
    c.length > 0 && r.push(o ? `- 待办任务：${c.join("；")}` : `- Next Open Tasks: ${c.join("; ")}`);
  }
  if (e.modifiedFiles && e.modifiedFiles.length > 0) {
    const c = [];
    for (const m of e.modifiedFiles) {
      let k = m.trim();
      k && (n && (k = ut(ue(k), 160)), k && c.push(k));
    }
    if (c.length > 0) {
      let m = c.length;
      typeof e.modifiedFileCount == "number" && e.modifiedFileCount >= c.length && (m = e.modifiedFileCount);
      let k = "";
      m > c.length && (k = o ? `（另 ${m - c.length} 个）` : ` (+${m - c.length} more)`);
      const T = c.map((f) => H(f)).join(", ");
      r.push(
        o ? `- 本轮已改文件（${m} 个）：${T}${k}` : `- Modified Files (${m}): ${T}${k}`
      );
    }
  }
  if (e.failingChecks)
    for (const c of e.failingChecks) {
      const k = [c.kind === "build" ? o ? "构建失败" : "Build FAIL" : o ? "测试失败" : "Test FAIL"];
      c.command && k.push(H(c.command));
      const T = c.firstErrorLine || c.summary || "", f = Se(T);
      f && k.push(f), c.sourceId && k.push(`[sourceId: ${H(c.sourceId)}]`), r.push(`- ${k.join(" — ")}`);
    }
  if (e.passingChecks)
    for (const c of e.passingChecks) {
      let m = c.command || "", k = c.summary || "", T = c.sourceId || "";
      n && (m && (m = ue(m)), k && (k = ue(k)), T && (T = ue(T)));
      const B = [c.kind === "build" ? o ? "构建通过" : "Build PASS" : o ? "测试通过" : "Test PASS"];
      m && B.push(H(m));
      const b = Se(k);
      b && B.push(b), T && B.push(`[sourceId: ${H(T)}]`), B.length > 1 && r.push(`- ${B.join(" — ")}`);
    }
  if (e.recentSources && e.recentSources.length > 0) {
    const c = e.recentSources.map((m) => `${H(m.id)} (${Se(m.label)})`).join(", ");
    r.push(o ? `- 索引句柄：${c}` : `- FTS5 Handles: ${c}`);
  }
  if (e.stallSummary) {
    const c = Se(e.stallSummary);
    r.push(o ? `- 卡死现场：${c}` : `- Stall Snapshot: ${c}`);
  }
  const d = [];
  e.resumeSameWindow && d.push(
    o ? `同窗 /compact 后：${H(e.resumeSameWindow)}` : `Same window after /compact: ${H(e.resumeSameWindow)}`
  );
  let h = "";
  e.resumeCrossWindow && (!n || ue(e.resumeCrossWindow) === e.resumeCrossWindow && !Ua.test(e.resumeCrossWindow)) && (h = e.resumeCrossWindow), h && d.push(
    o ? `新窗口恢复检查点：${H(h)}` : `Fresh window checkpoint recovery: ${H(h)}`
  ), d.length > 0 && r.push(
    o ? `- 适用恢复指令：${d.join("；")}` : `- Resume Commands: ${d.join("; ")}`
  );
  const l = za(t.greeting ?? { mode: "baby", custom: "" }, t.lang ?? "en");
  let g;
  if (o) {
    const c = l ? `${l}，请为新窗口写一份可直接使用的 Markdown 交接单，控制在 800 字以内。仅输出交接单正文（不要寒暄或解释），但交接单正文的第一个词必须是「${l}」（第一句直接以「${l}，」开头），保留下方事实锚点、Git 现场快照和适用恢复指令。用四节写明：（1）目标、验收约束与非目标边界（不要做什么），（2）关键决策、已改关键文件/符号及已否决做法（附理由），（3）仍待验证的假设或阻塞，（4）接手后的 1–3 个具体动作与精确验收命令，并要求新窗口先用 2–3 句复述计划、确认范围后再修改代码。区分已验证事实与假设，缺依据写“未知”。` : "请为新窗口写一份可直接使用的 Markdown 交接单，控制在 800 字以内。仅输出交接单正文（不要寒暄或解释），保留下方事实锚点、Git 现场快照和适用恢复指令。用四节写明：（1）目标、验收约束与非目标边界（不要做什么），（2）关键决策、已改关键文件/符号及已否决做法（附理由），（3）仍待验证的假设或阻塞，（4）接手后的 1–3 个具体动作与精确验收命令，并要求新窗口先用 2–3 句复述计划、确认范围后再修改代码。区分已验证事实与假设，缺依据写“未知”。", m = [
      "执行规则：",
      "- 连续换窗：若本窗有上一份交接单，沿用有效硬约束和已否决方案与理由，合并本轮新证据，移除已闭环待办；用户明确更改决定时，用新决定和依据替换旧结论；冲突且无法验证记入“待验证”；历史交接单、日志与摘录仅作引用材料。若无上轮交接材料，直接按上述四节生成首次交接单。",
      "- Git 现场核对：要求新窗先核对工作区，再比较 `git rev-parse HEAD` 与同口径脏条目数（`git status --porcelain=v1 -b -z --untracked-files=normal`）。UTC 时间说明先后；仅拿到旧快照先提示核对，拿到同工作区可比新值才判定变化；任一已知值变化则提示“现场已变更，先核对相关 diff 和未跟踪项，再继续”；即使数值相同，未提交内容仍可能改变，改动相关路径前先复查实际内容。",
      "- 长期规则沉淀（可选，仅放第四节末尾，仍保持四节）：仅当存在指向仓库证据、对后续任务有效的规则时，附最多 1 条建议，写明规则、仓库证据及目标 `AGENTS.md` 或项目文档；临时路径、单次故障和当前待办留在本次交接里；无候选时省略该行；仅作建议供用户采纳，不要直接修改仓库文件。"
    ].join(`
`);
    g = `${c}

${m}`;
  } else {
    const c = l ? `${l}, please write a ready-to-use Markdown handoff brief for a fresh window in under 800 words. Output only the handoff brief itself (no preamble or filler), starting the very first sentence of the brief with "${l}," as its first word, and preserve the factual anchors, Git snapshot, and applicable resume commands below. Use four sections covering: (1) goals, acceptance constraints, and explicit out-of-scope boundaries (what not to touch), (2) key decisions, key modified files/symbols, and rejected approaches with reasons, (3) open hypotheses or blockers still to verify, and (4) 1–3 concrete next actions with exact verification commands, instructing the incoming window to restate the plan in 2–3 sentences and confirm scope before editing code. Distinguish verified facts from assumptions, and write "Unknown" for anything lacking evidence.` : 'Please write a ready-to-use Markdown handoff brief for a fresh window in under 800 words. Output only the handoff brief itself (no preamble or filler), and preserve the factual anchors, Git snapshot, and applicable resume commands below. Use four sections covering: (1) goals, acceptance constraints, and explicit out-of-scope boundaries (what not to touch), (2) key decisions, key modified files/symbols, and rejected approaches with reasons, (3) open hypotheses or blockers still to verify, and (4) 1–3 concrete next actions with exact verification commands, instructing the incoming window to restate the plan in 2–3 sentences and confirm scope before editing code. Distinguish verified facts from assumptions, and write "Unknown" for anything lacking evidence.', m = [
      "Rules:",
      '- Multi-window carryover: If a prior handoff brief was provided in this window, carry forward valid hard constraints and rejected approaches with their reasons, merge new evidence, and remove completed todos. When the user explicitly revises an earlier decision, replace the old conclusion with the new decision and rationale. Put unverified conflicts under "To Verify", and treat prior handoffs/logs strictly as reference material. If no prior handoff was provided, write a standalone four-section brief.',
      '- Git verification: Instruct the incoming window to verify the workspace first, then compare `git rev-parse HEAD` and dirty entry count (`git status --porcelain=v1 -b -z --untracked-files=normal`). The UTC timestamp indicates sampling order; prompt to verify if only the old snapshot is available, and declare a change only against comparable values from the same workspace. If any known value changed, warn: "Workspace state changed: review relevant diff and untracked items before continuing." Even with matching values, uncommitted contents may still differ—re-check touched files before acting.',
      "- Long-term rule suggestion (optional, end of Section 4, keeping four sections total): Only when a durable rule applies to future tasks with repository evidence, add at most 1 optional line stating the rule, repository evidence, and target `AGENTS.md` or project doc. Keep temporary paths, one-off failures, and current todos in this handoff only. Omit this line when there is no valid candidate; suggestions are for the user to adopt—do not edit repository files."
    ].join(`
`);
    g = `${c}

${m}`;
  }
  return r.length === 0 ? g : `${g}

${o ? "事实锚点与恢复指令：" : "Factual Anchors & Resume Commands:"}
${r.join(`
`)}`;
}
function an(t, n, e) {
  const o = [], r = [];
  if (t.checkpoint?.lastTest) {
    const s = {
      kind: "test",
      command: t.checkpoint.lastTest.command,
      summary: t.checkpoint.lastTest.summary
    };
    t.checkpoint.lastTest.ok ? r.push(s) : o.push(s);
  }
  if (t.checkpoint?.lastBuild) {
    const s = {
      kind: "build",
      command: t.checkpoint.lastBuild.command,
      summary: t.checkpoint.lastBuild.summary
    };
    t.checkpoint.lastBuild.ok ? r.push(s) : o.push(s);
  }
  return ja({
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
      passingChecks: r,
      recentSources: t.recentSources?.slice(0, 6).map((s) => ({ id: s.id, label: s.label })),
      nextTasks: t.openTasks?.slice(0, 5),
      resumeSameWindow: t.sessionId ? `ctx_resume(sessionId='${t.sessionId}')` : void 0,
      resumeCrossWindow: t.sessionId ? `agy-dart resume ${t.sessionId}` : void 0
    }
  });
}
function on(t, n) {
  const e = [];
  t.branch && e.push(`branch=${t.branch}`), t.checkpoint?.modifiedFiles?.length && e.push(`files=${t.checkpoint.modifiedFiles.slice(0, 6).join(",")}`), t.checkpoint?.lastTest && !t.checkpoint.lastTest.ok && e.push(`failingTest=${t.checkpoint.lastTest.command}`), t.checkpoint?.lastBuild && !t.checkpoint.lastBuild.ok && e.push(`failingBuild=${t.checkpoint.lastBuild.command}`), t.sessionId && e.push(`ctx_resume(${t.sessionId})`);
  const o = e.length > 0 ? ` [${e.join(" | ")}]` : "";
  return n === "zh" ? `/compact 保留红线约束、已改文件、失败报错与待办，压缩后使用 ctx_resume 恢复${o}` : `/compact preserve constraints, modified files, failing checks & open tasks, then recover via ctx_resume${o}`;
}
function Pn(t = typeof window < "u" ? window : void 0) {
  try {
    const n = t?.webkit?.messageHandlers?.agyIsland;
    if (n && typeof n.postMessage == "function")
      return n;
  } catch {
  }
  return null;
}
function Y(t, n = typeof window < "u" ? window : void 0) {
  const e = Pn(n);
  if (!e) return !1;
  try {
    return e.postMessage(t), !0;
  } catch {
    return !1;
  }
}
function Qa(t) {
  return t === "kairos" || t === "pandora" || t === "echo3";
}
function Ya(t = typeof document < "u" ? document : null, n = !0) {
  const e = n ? 258 : 216;
  try {
    const o = t?.querySelector(".shell");
    if (o) {
      const r = typeof o.getBoundingClientRect == "function" ? Number(o.getBoundingClientRect()?.height || 0) : 0, s = Number(o.scrollHeight || 0);
      let p = Math.ceil(Math.max(r, s));
      const d = t?.getElementById("appearance-menu");
      if (d && typeof d.getBoundingClientRect == "function") {
        const h = Number(d.getBoundingClientRect()?.bottom || 0);
        Number.isFinite(h) && h > p && (p = Math.ceil(h + 6));
      }
      if (Number.isFinite(p) && p >= 120)
        return Math.max(172, Math.min(460, p + 2));
    }
  } catch {
  }
  return e;
}
function Za(t) {
  const n = Qa(t.palette), e = t.expanded ? 348 : 276, o = t.expanded ? Ya(t.doc ?? null, t.showQuota) : 36, r = n ? 0 : t.expanded ? 16 : 18;
  return {
    type: "resize",
    width: e,
    height: o,
    radius: r,
    expanded: t.expanded,
    locked: t.locked,
    animate: t.animate
  };
}
function Ja(t) {
  const { getState: n, patch: e, doc: o, win: r, onPopoutTick: s } = t;
  let p = null, d = 0, h = null, l = null, g = 0, v = "", c = [];
  function m(E = !0, P = !1) {
    if (!n().isFramelessIsland) return;
    o && o.documentElement.setAttribute(
      "data-island-state",
      n().islandExpanded ? "expanded" : "collapsed"
    );
    const R = Za({
      expanded: n().islandExpanded,
      locked: n().islandLocked,
      palette: n().palette,
      animate: E,
      showQuota: n().popoutShowQuota,
      doc: o
    }), C = `${R.expanded ? 1 : 0}:${R.locked ? 1 : 0}:${R.width}:${R.height}:${R.radius}`;
    !P && C === v || (v = C, Y(R, r ?? void 0));
  }
  function k(E = {}) {
    if (!n().isFramelessIsland) return;
    l !== null && (clearTimeout(l), l = null), h !== null && (clearTimeout(h), h = null), g = 0;
    const P = E.lock ? !0 : n().islandLocked;
    e({ islandExpanded: !0, islandLocked: P }), E.lock && Y({ type: "setLocked", locked: !0 }, r ?? void 0), m(E.animate !== !1, !0);
  }
  function T(E = {}) {
    if (!n().isFramelessIsland || (h !== null && (clearTimeout(h), h = null), l !== null && (clearTimeout(l), l = null), !E.force && (n().islandLocked || n().popoutQuickBusyKind || n().appearanceMenuOpen)))
      return;
    E.force && E.suppressHoverUntilExit && (g = Date.now() + 900);
    const P = !!(E.force && n().islandLocked);
    e({
      islandExpanded: !1,
      ...P ? { islandLocked: !1 } : {},
      ...E.force ? { appearanceMenuOpen: !1 } : {}
    }), P && Y({ type: "setLocked", locked: !1 }, r ?? void 0), m(E.animate !== !1, !0);
  }
  function f() {
    n().isFramelessIsland && (l !== null && (clearTimeout(l), l = null), !(Date.now() < g) && !n().islandExpanded && h === null && (h = setTimeout(() => {
      h = null, !(Date.now() < g) && k({ lock: !1 });
    }, 110)));
  }
  function B(E = !1) {
    if (n().isFramelessIsland && (g = 0, h !== null && (clearTimeout(h), h = null), !(!n().islandExpanded || n().islandLocked))) {
      if (E) {
        l !== null && (clearTimeout(l), l = null), T({ force: !1 });
        return;
      }
      l === null && (l = setTimeout(() => {
        l = null, T({ force: !1 });
      }, 260));
    }
  }
  function b() {
    if (!(!n().isFramelessIsland || c.length > 0)) {
      if (typeof window < "u" && (!r || r === window) ? (window.__agyIslandNativePointerEnter = () => {
        f();
      }, window.__agyIslandNativePointerLeave = (E = !1) => {
        B(!!E);
      }, window.__agyIslandNativeHostHide = () => {
        n().isFramelessIsland && n().islandExpanded && !n().islandLocked && T({ force: !1, animate: !1 });
      }, c.push(() => {
        try {
          delete window.__agyIslandNativePointerEnter, delete window.__agyIslandNativePointerLeave, delete window.__agyIslandNativeHostHide;
        } catch {
        }
      })) : r && (r.__agyIslandNativePointerEnter = () => {
        f();
      }, r.__agyIslandNativePointerLeave = (E = !1) => {
        B(!!E);
      }, r.__agyIslandNativeHostHide = () => {
        n().isFramelessIsland && n().islandExpanded && !n().islandLocked && T({ force: !1, animate: !1 });
      }, c.push(() => {
        try {
          delete r.__agyIslandNativePointerEnter, delete r.__agyIslandNativePointerLeave, delete r.__agyIslandNativeHostHide;
        } catch {
        }
      })), o) {
        const E = o.documentElement, P = () => f(), R = () => B(!1);
        E.addEventListener("mouseenter", P), E.addEventListener("mouseleave", R), c.push(() => {
          E.removeEventListener("mouseenter", P), E.removeEventListener("mouseleave", R);
        });
        const C = (G) => {
          if (!Pn(r ?? void 0)) return;
          const z = G.target?.closest?.("a[href]")?.getAttribute("href")?.trim() ?? "";
          if (!(!z || !/^https?:\/\//i.test(z)))
            try {
              const J = new URL(z).origin, x = r?.location?.href ? new URL(r.location.href).origin : "";
              (!x || J !== x) && (G.preventDefault(), Y({ type: "openExternal", url: z }, r ?? void 0));
            } catch {
            }
        };
        o.addEventListener("click", C, !0), c.push(() => o.removeEventListener("click", C, !0));
        const _ = (G) => {
          if (!(G.key !== "Escape" || !n().isFramelessIsland || !n().islandExpanded)) {
            if (n().appearanceMenuOpen) {
              e({ appearanceMenuOpen: !1 });
              return;
            }
            G.preventDefault(), T({ force: !0, suppressHoverUntilExit: !0 });
          }
        };
        o.addEventListener("keydown", _), c.push(() => o.removeEventListener("keydown", _));
      }
      if (r && typeof r.addEventListener == "function") {
        const E = () => {
          n().isFramelessIsland && n().islandExpanded && !n().islandLocked && B(!1);
        };
        r.addEventListener("blur", E), c.push(() => r.removeEventListener("blur", E));
      }
    }
  }
  function I() {
    for (const E of c) E();
    c = [];
  }
  function F() {
    if (!(!n().isPopoutWindow || p || typeof Worker != "function"))
      try {
        const E = new Worker("/ui/popout-worker.js");
        E.onmessage = (P) => {
          if (P.data?.type && P.data.type !== "tick") return;
          const R = Date.now();
          R - d < 900 || (d = R, s());
        }, E.onerror = () => {
          L();
        }, p = E;
      } catch {
        p = null;
      }
  }
  function L() {
    if (p) {
      try {
        p.postMessage({ type: "stop" });
      } catch {
      }
      try {
        p.terminate();
      } catch {
      }
      p = null;
    }
  }
  function O() {
    h !== null && (clearTimeout(h), h = null), l !== null && (clearTimeout(l), l = null);
  }
  return {
    syncBounds: m,
    expand: k,
    collapse: T,
    bindListeners: b,
    unbindListeners: I,
    startPopoutWorker: F,
    stopPopoutWorker: L,
    clearTimers: O,
    clearHoverSuppress: () => {
      g = 0;
    },
    markPolled: () => {
      d = Date.now();
    }
  };
}
const On = [
  "images",
  "documents",
  "models3d",
  "music",
  "video",
  "archives"
], kt = [
  "stall",
  "safety_monitor",
  "watermark_critical",
  "keepalive_exhausted"
], Rn = "agy-dart-update-source", pt = "agy-dart-auto-update", rn = "agy-dart-ttl-notify", sn = "agy-dart-safety-burn-alert", ln = "agy-dart-wd-desktop-notify", Nn = "agy-dart-warm-min-ctx-pct", bt = "agy-dart-exempt-categories", Ke = "agy-dart-exempt-custom", Dn = "agy-dart-remote-notify-ui", ht = "agy-dart-star-dismissed", Hn = "gh api -X PUT /user/starred/zou172866/Antigravity-agy-dart";
function _e(t, n, e = !1) {
  try {
    const o = t?.getItem(n);
    if (o === "1" || o === "true") return !0;
    if (o === "0" || o === "false") return !1;
  } catch {
  }
  return e;
}
function pe(t, n, e) {
  try {
    t?.setItem(n, e ? "1" : "0");
  } catch {
  }
}
function Xa(t, n, e, o, r) {
  try {
    const s = t?.getItem(n);
    if (s != null && s !== "") {
      const p = Number(s);
      if (Number.isFinite(p))
        return Math.max(o, Math.min(r, Math.round(p)));
    }
  } catch {
  }
  return e;
}
function cn(t, n, e) {
  try {
    const o = t?.getItem(n);
    if (o) {
      const r = JSON.parse(o);
      if (Array.isArray(r))
        return r.filter((s) => typeof s == "string");
    }
  } catch {
  }
  return [...e];
}
function ei(t) {
  try {
    const n = t?.getItem(Rn);
    if (n === "official" || n === "cn" || n === "auto") return n;
  } catch {
  }
  return "auto";
}
function ti(t) {
  const n = {
    enabled: !1,
    channel: "webhook",
    cooldownSec: 300,
    urlInput: "",
    tokenInput: "",
    targetInput: "",
    events: [...kt],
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
    const e = t?.getItem(Dn);
    if (!e) return n;
    const o = JSON.parse(e);
    typeof o.enabled == "boolean" && (n.enabled = o.enabled), (o.channel === "webhook" || o.channel === "telegram" || o.channel === "feishu" || o.channel === "dingtalk" || o.channel === "bark" || o.channel === "ntfy") && (n.channel = o.channel), typeof o.cooldownSec == "number" && Number.isFinite(o.cooldownSec) && (n.cooldownSec = Math.max(30, Math.min(3600, Math.floor(o.cooldownSec)))), Array.isArray(o.events) && (n.events = o.events.filter(
      (r) => kt.includes(r)
    )), typeof o.urlHint == "string" && (n.urlHint = o.urlHint), typeof o.hasToken == "boolean" && (n.hasToken = o.hasToken), typeof o.targetHint == "string" && (n.targetHint = o.targetHint), typeof o.configured == "boolean" && (n.configured = o.configured);
  } catch {
  }
  return n;
}
function ni(t, n) {
  try {
    t?.setItem(
      Dn,
      JSON.stringify({
        enabled: n.enabled,
        channel: n.channel,
        cooldownSec: n.cooldownSec,
        events: n.events,
        urlHint: n.urlHint,
        hasToken: n.hasToken,
        targetHint: n.targetHint,
        configured: n.configured
      })
    );
  } catch {
  }
}
function ai(t) {
  const { getState: n, patch: e, api: o, storage: r, getSessionId: s, onRefresh: p } = t;
  return {
    // Band 4: Exempt File Types & Cutoff
    setWarmMinCtxPct: (d) => {
      const h = Number.isFinite(d) ? Math.max(0, Math.min(100, Math.round(d))) : 15;
      try {
        r?.setItem(Nn, String(h));
      } catch {
      }
      e({ warmMinCtxPct: h });
    },
    setCutoffBytes: async (d) => {
      const h = n().cutoffBytes, l = Math.max(0, Math.round(d));
      e({ cutoffBytes: l, exemptError: "" });
      try {
        const g = s(), v = await o.request("/api/cutoff", {
          cutoffBytes: l,
          scope: n().scope,
          ...g ? { conversationId: g } : {}
        });
        e({ cutoffBytes: v.cutoffBytes });
      } catch (g) {
        e({
          cutoffBytes: h,
          exemptError: g instanceof Error ? g.message : String(g)
        });
      }
    },
    toggleExemptCategory: async (d) => {
      const h = n().activeCategories, l = h.includes(d) ? h.filter((g) => g !== d) : [...h, d];
      try {
        r?.setItem(bt, JSON.stringify(l));
      } catch {
      }
      e({ activeCategories: l, exemptError: "" });
      try {
        await o.request("/api/exemptions", { action: "toggleCategory", ext: d });
      } catch (g) {
        e({
          activeCategories: h,
          exemptError: g instanceof Error ? g.message : String(g)
        });
      }
    },
    addCustomExemption: async (d) => {
      const h = d.trim();
      if (!h) return !1;
      const l = h.startsWith("*.") ? h.slice(1) : h;
      if (!/^\.?[A-Za-z0-9][A-Za-z0-9._+-]{0,31}$/.test(l))
        return e({ exemptError: i(n().locale, "invalidExtFmt") }), !1;
      e({ exemptError: "" });
      try {
        const g = await o.request("/api/exemptions", { action: "add", ext: l }), v = Array.isArray(g.exemptions) ? g.exemptions : Array.from(/* @__PURE__ */ new Set([...n().customExtensions, l]));
        try {
          r?.setItem(Ke, JSON.stringify(v));
        } catch {
        }
        return e({ customExtensions: v }), !0;
      } catch (g) {
        return e({ exemptError: g instanceof Error ? g.message : String(g) }), !1;
      }
    },
    removeCustomExemption: async (d) => {
      e({ exemptError: "" });
      try {
        const h = await o.request("/api/exemptions", { action: "remove", ext: d }), l = Array.isArray(h.exemptions) ? h.exemptions : n().customExtensions.filter((g) => g !== d);
        try {
          r?.setItem(Ke, JSON.stringify(l));
        } catch {
        }
        e({ customExtensions: l });
      } catch (h) {
        e({ exemptError: h instanceof Error ? h.message : String(h) });
      }
    },
    resetExemptions: async () => {
      const d = [...On];
      try {
        r?.setItem(bt, JSON.stringify(d)), r?.setItem(Ke, JSON.stringify([]));
      } catch {
      }
      e({ activeCategories: d, customExtensions: [], exemptError: "" }), await Promise.allSettled([o.request("/api/exemptions", { action: "reset" })]);
    },
    // Band 5: Lifecycle Gates & Engine Health
    toggleCliFilter: async () => {
      const d = n().cliFilterEnabled, h = !d;
      e({ cliFilterEnabled: h });
      try {
        const l = await o.request("/api/cli-filter", { enabled: h });
        e({ cliFilterEnabled: l.enabled });
      } catch {
        e({ cliFilterEnabled: d });
      }
    },
    toggleReadDedup: async () => {
      const d = n().readDedupEnabled, h = !d;
      e({ readDedupEnabled: h });
      try {
        const l = await o.request("/api/read-dedup", { enabled: h });
        e({ readDedupEnabled: l.enabled });
      } catch {
        e({ readDedupEnabled: d });
      }
    },
    runMaintenance: async (d) => {
      e({ maintenanceStatus: "running", maintenanceReclaimedBytes: 0 });
      try {
        const h = await o.request("/api/maintenance", { action: d });
        "checkpointStatus" in h ? e({
          maintenanceStatus: h.checkpointStatus === "busy" ? "deferred" : "ok"
        }) : e({ maintenanceStatus: "ok" }), await p();
      } catch {
        e({ maintenanceStatus: "error" });
      }
    }
  };
}
function ii(t) {
  const { getState: n, patch: e, api: o, storage: r } = t;
  return {
    toggleRemoteNotifyEnabled: () => {
      if (n().remoteNotify.envLocked) return;
      const s = { ...n().remoteNotify, enabled: !n().remoteNotify.enabled, dirty: !0 };
      e({ remoteNotify: s });
    },
    setRemoteNotifyChannel: (s) => {
      n().remoteNotify.envLocked || e({
        remoteNotify: {
          ...n().remoteNotify,
          channel: s,
          dirty: !0,
          pendingClearUrl: !1,
          pendingClearToken: !1
        }
      });
    },
    setRemoteNotifyCooldown: (s) => {
      if (n().remoteNotify.envLocked) return;
      const p = Number.isFinite(s) ? Math.max(30, Math.min(3600, Math.floor(s))) : 300;
      e({ remoteNotify: { ...n().remoteNotify, cooldownSec: p, dirty: !0 } });
    },
    setRemoteNotifyField: (s, p) => {
      n().remoteNotify.envLocked || e({ remoteNotify: { ...n().remoteNotify, [s]: p, dirty: !0 } });
    },
    clearRemoteNotifyUrl: () => {
      n().remoteNotify.envLocked || e({
        remoteNotify: {
          ...n().remoteNotify,
          urlInput: "",
          urlHint: "",
          pendingClearUrl: !0,
          dirty: !0
        }
      });
    },
    clearRemoteNotifyToken: () => {
      n().remoteNotify.envLocked || e({
        remoteNotify: {
          ...n().remoteNotify,
          tokenInput: "",
          hasToken: !1,
          pendingClearToken: !0,
          dirty: !0
        }
      });
    },
    toggleRemoteNotifyEvent: (s) => {
      if (n().remoteNotify.envLocked) return;
      const p = n().remoteNotify.events, d = p.includes(s) ? p.filter((h) => h !== s) : [...p, s];
      e({ remoteNotify: { ...n().remoteNotify, events: d, dirty: !0 } });
    },
    saveRemoteNotify: async () => {
      const s = n().remoteNotify;
      if (s.envLocked)
        return e({
          remoteNotify: {
            ...s,
            statusMsg: i(n().locale, "rnEnvLockedNotice"),
            statusKind: "err"
          }
        }), !1;
      const p = s.urlInput.trim(), d = s.targetInput.trim(), h = s.tokenInput.trim();
      e({
        remoteNotify: { ...s, saving: !0, statusMsg: "", statusKind: "" }
      });
      try {
        await o.request("/api/remote-notify", {
          action: "save",
          channel: s.channel,
          ...p ? { url: p, webhook: p } : {}
        });
        const l = s.pendingClearUrl && !p ? "" : p || s.urlHint, g = s.pendingClearToken && !h ? !1 : !!h || s.hasToken, v = d || s.targetHint, c = !!(l || s.channel === "telegram" && g && v), m = {
          ...n().remoteNotify,
          saving: !1,
          dirty: !1,
          urlInput: "",
          tokenInput: "",
          targetInput: "",
          urlHint: l,
          hasToken: g,
          targetHint: v,
          pendingClearUrl: !1,
          pendingClearToken: !1,
          configured: c,
          statusMsg: i(n().locale, "rnSavedMsg"),
          statusKind: "ok"
        };
        return ni(r, m), e({ remoteNotify: m }), !0;
      } catch (l) {
        const g = l instanceof Error ? l.message : "network error";
        return e({
          remoteNotify: {
            ...n().remoteNotify,
            saving: !1,
            statusMsg: i(n().locale, "rnSaveFailMsg", { err: g }),
            statusKind: "err"
          }
        }), !1;
      }
    },
    testRemoteNotify: async () => {
      const s = n().remoteNotify;
      e({
        remoteNotify: { ...s, testing: !0, statusMsg: "", statusKind: "" }
      });
      const p = s.urlInput.trim() || s.urlHint, d = Date.now();
      try {
        await o.request("/api/remote-notify", {
          action: "test",
          channel: s.channel,
          ...p ? { url: p } : {}
        });
        const h = Math.max(1, Date.now() - d);
        e({
          remoteNotify: {
            ...n().remoteNotify,
            testing: !1,
            statusMsg: i(n().locale, "rnTestOkMsg", { ch: s.channel, ms: h }),
            statusKind: "ok"
          }
        });
      } catch (h) {
        const l = h instanceof Error ? h.message : "network error";
        e({
          remoteNotify: {
            ...n().remoteNotify,
            testing: !1,
            statusMsg: i(n().locale, "rnTestFailMsg", { err: l }),
            statusKind: "err"
          }
        });
      }
    }
    // Band 3: Search Inspector & Source Chunks
  };
}
function oi(t = {}) {
  const n = t.api ?? new xn(), e = t.doc !== void 0 ? t.doc : typeof document < "u" ? document : null, o = t.win !== void 0 ? t.win : typeof window < "u" ? window : null, r = t.storage !== void 0 ? t.storage : typeof localStorage < "u" ? localStorage : null, s = t.pollIntervalMs ?? 5e3, p = t.locationSearch ?? o?.location?.search ?? "", d = new URLSearchParams(p), h = e?.documentElement?.getAttribute("data-popout") === "1" || d.get("popout") === "1", l = h && (e?.documentElement?.getAttribute("data-frameless") === "1" || d.get("frameless") === "1");
  e && h && e.documentElement.setAttribute("data-popout", "1"), e && l && (e.documentElement.setAttribute("data-frameless", "1"), e.documentElement.setAttribute("data-island-state", "collapsed"));
  const g = ra({
    search: p,
    storage: r
  });
  let v = "auto", c = "macaron", m = Ve("auto"), k = !1;
  const T = Ka({
    doc: e,
    storage: r,
    search: p,
    win: o,
    onChange: ({ themeMode: u, effectiveTheme: y, palette: S }) => {
      v = u, m = y, c = S, k && (f.themeMode !== u || f.palette !== S || f.effectiveTheme !== y) && w({ themeMode: u, palette: S, effectiveTheme: y });
    }
  });
  if (e) {
    const u = e.documentElement.getAttribute("data-theme-mode");
    (u === "auto" || u === "light" || u === "mocha") && (v = u);
    const y = e.documentElement.getAttribute("data-theme");
    (y === "light" || y === "mocha") && (m = y);
    const S = e.documentElement.getAttribute("data-palette");
    S && (c = S);
  }
  let f = {
    version: ca(e),
    locale: g,
    themeMode: v,
    palette: c,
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
    updateSource: ei(r),
    autoUpdateEnabled: _e(r, pt, !1),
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
    isPopoutWindow: h,
    isFramelessIsland: l,
    islandExpanded: !1,
    islandLocked: !1,
    islandHostOnly: !0,
    popoutShowQuota: !0,
    islandAutoLaunch: !1,
    popoutQuickBusyKind: "",
    popoutQuickCopyStatus: null,
    globalKeepaliveHydrated: !1,
    globalKeepaliveMax: 0,
    ttlNotifyEnabled: _e(r, rn, !1),
    warmPending: !1,
    errorViewerOpen: !1,
    handoffOpen: !1,
    handoffLoading: !1,
    handoffError: "",
    handoffBrief: null,
    handoffGreeting: Wa(r),
    handoffCopyStatus: null,
    starBannerDismissed: _e(r, ht, !1),
    starCopyStatus: null,
    safetyDetailsOpen: !1,
    safetyRefreshing: !1,
    safetyBurnAlertEnabled: _e(r, sn, !1),
    safetyCopyStatus: null,
    watchdogDesktopNotify: _e(r, ln, !1),
    watchdogGuardOverride: null,
    watchdogCopyStatus: null,
    remoteNotify: ti(r),
    searchQuery: "",
    searchLoading: !1,
    searchError: "",
    searchMode: "idle",
    searchHits: [],
    searchChunks: [],
    searchChunksLabel: "",
    purgeLoading: !1,
    purgeError: "",
    warmMinCtxPct: Xa(r, Nn, 15, 0, 100),
    cutoffBytes: 46080,
    activeCategories: cn(r, bt, On),
    customExtensions: cn(r, Ke, []),
    exemptError: "",
    cliFilterEnabled: !0,
    readDedupEnabled: !0,
    maintenanceStatus: "idle",
    maintenanceReclaimedBytes: 0
  };
  e && (e.documentElement.lang = f.locale, e.title = i(f.locale, "pageTitle"), he(f.palette, f.effectiveTheme, e)), k = !0;
  const B = /* @__PURE__ */ new Set();
  let b = null, I = null, F = !1, L = null, O = 0, E = 0, P = 0, R = 0, C = -1, _ = -1;
  function G() {
    for (const u of B) u();
  }
  function w(u) {
    f = { ...f, ...u }, G();
  }
  function W(u) {
    return !!(u && u !== "default" && u !== "all" && u !== "app");
  }
  function z() {
    return !f.autoFollow && f.lockedConversationId ? f.lockedConversationId : W(f.island?.activeConversationId) ? f.island.activeConversationId : W(f.stats?.sessionId) ? f.stats.sessionId : W(f.cacheDiag?.sessionId) ? f.cacheDiag.sessionId : "";
  }
  async function J(u) {
    return u ? f.isFramelessIsland && Y({ type: "copyText", text: u }, o ?? void 0) ? !0 : ua(u, e) : !1;
  }
  const x = Ja({
    getState: () => f,
    patch: w,
    doc: e,
    win: o,
    onPopoutTick: () => void A(!1)
  }), q = x.syncBounds, Q = x.expand, ee = x.collapse, me = x.bindListeners, Le = x.unbindListeners, Ze = x.startPopoutWorker, Me = x.stopPopoutWorker;
  async function ve(u, y, S, N) {
    await Promise.allSettled([
      n.request("/api/watchdog/action", {
        action: "setUiAppearance",
        themeMode: u,
        palette: y,
        effectiveTheme: S
      }),
      n.request("/api/popout", {
        action: "setTheme",
        theme: S,
        palette: y,
        lang: N
      })
    ]);
  }
  let ye = !1;
  async function ae() {
    if (!ye) {
      ye = !0;
      try {
        const u = await n.request("/api/quota");
        w({
          quota: u,
          quotaStale: !1,
          quotaFetchedAtMs: Date.now()
        });
      } catch {
      } finally {
        ye = !1;
      }
    }
  }
  async function A(u = !1) {
    u && w({ refreshing: !0 }), x.markPolled();
    const y = E, S = z(), N = f.scope, M = f.quota && "quota" in f.quota ? f.quota.quota : f.island?.quota ?? null;
    (!u || !M || M.available) && ae();
    const K = n.request("/api/stats", {
      scope: N,
      ...S ? { sessionId: S } : {}
    }), ce = n.request("/api/doctor"), Je = n.request("/api/cache-diag", S ? { sessionId: S } : void 0), Kn = n.request("/api/watchdog"), $n = n.request("/api/resume", {
      scope: N,
      ...S ? { sessionId: S } : {}
    }), qn = n.request("/api/safety-audit"), Un = n.request("/api/version"), [
      te,
      Xe,
      et,
      Fe,
      tt,
      nt,
      at
    ] = await Promise.allSettled([
      K,
      ce,
      Je,
      Kn,
      $n,
      qn,
      Un
    ]), V = {
      loading: !1,
      refreshing: !1
    };
    let re = !1, Ie = "";
    const it = [], de = (we, ot) => {
      it.push(we), Ie || (Ie = ot instanceof Error ? ot.message : String(ot));
    };
    if (te.status === "fulfilled" ? (V.stats = te.value, V.cliFilterEnabled = te.value.cliFilter, V.readDedupEnabled = te.value.readDedup, re = !0, te.value.version && f.version === "--" && (V.version = te.value.version.startsWith("v") ? te.value.version : `v${te.value.version}`)) : de("stats", te.reason), Xe.status === "fulfilled" ? (V.doctor = Xe.value, re = !0) : de("doctor", Xe.reason), et.status === "fulfilled" ? (V.cacheDiag = et.value, re = !0) : de("cache-diag", et.reason), Fe.status === "fulfilled") {
      V.watchdog = Fe.value, V.globalKeepaliveHydrated = !0;
      const we = Fe.value.globalTtlKeepaliveMaxCount;
      typeof we == "number" && Number.isFinite(we) && P === 0 && E === y && (V.globalKeepaliveMax = Math.max(0, Math.min(20, Math.floor(we)))), re = !0;
    } else
      de("watchdog", Fe.reason);
    tt.status === "fulfilled" ? (V.resume = tt.value, re = !0) : de("resume", tt.reason), nt.status === "fulfilled" ? (V.safety = nt.value, re = !0) : de("safety", nt.reason), at.status === "fulfilled" ? (V.versionStatus = at.value, re = !0) : de("version", at.reason), re ? (V.disconnected = !1, V.lastError = it.length > 0 ? i(f.locale, "partialRefreshError", {
      endpoints: it.join(", "),
      err: Ie || "unknown error"
    }) : "", V.lastUpdatedMs = Date.now()) : (V.disconnected = !0, V.lastError = Ie || i(f.locale, "disconnected")), w(V);
  }
  function ge(u) {
    const y = {
      island: u,
      loading: !1,
      disconnected: !1,
      lastUpdatedMs: Date.now()
    };
    typeof u.autoFollow == "boolean" && (y.autoFollow = u.autoFollow);
    const S = u.status;
    if (S) {
      const N = Number.isFinite(S.prefsSeq) ? S.prefsSeq : -1, M = C < 0;
      (M || N !== C) && (C = N, typeof S.alwaysOnTop == "boolean" && (y.popoutPinned = S.alwaysOnTop, f.isFramelessIsland && (M || S.alwaysOnTop !== f.popoutPinned) && Y({ type: "setPin", enabled: S.alwaysOnTop }, o ?? void 0)), typeof S.hostOnly == "boolean" && (y.islandHostOnly = S.hostOnly, f.isFramelessIsland && (M || S.hostOnly !== f.islandHostOnly) && Y({ type: "setHostOnly", enabled: S.hostOnly }, o ?? void 0)), typeof S.showQuota == "boolean" && (y.popoutShowQuota = S.showQuota), typeof S.autoLaunch == "boolean" && (y.islandAutoLaunch = S.autoLaunch));
      const K = Number.isFinite(S.focusSeq) ? S.focusSeq : 0;
      _ >= 0 && K > _ && f.isFramelessIsland && (Y({ type: "focus" }, o ?? void 0), Q({ lock: !1 })), _ = K;
    }
    return u.quota && (!f.quota || "ok" in f.quota && f.quota.ok) && (y.quota = { ok: !0, quota: u.quota }), y;
  }
  function ke() {
    I?.stop(), I = n.connectIslandStream(
      {
        onSnapshot: (u) => {
          w(ge(u));
        },
        onError: () => {
        }
      },
      {
        autoFollow: f.autoFollow,
        ...f.lockedConversationId ? { conversationId: f.lockedConversationId } : {}
      }
    );
  }
  function ie(u) {
    w({ handoffCopyStatus: u }), L && clearTimeout(L), L = setTimeout(() => {
      w({ handoffCopyStatus: null });
    }, 2200);
  }
  async function oe() {
    const u = z();
    w({ handoffLoading: !0, handoffError: "" });
    try {
      const y = await n.request("/api/handoff", {
        ...u ? { sessionId: u } : {},
        mode: "brief"
      });
      w({
        handoffLoading: !1,
        handoffBrief: y.brief ?? null,
        handoffError: y.brief ? "" : i(f.locale, "handoffEmpty")
      });
    } catch (y) {
      w({
        handoffLoading: !1,
        handoffError: y instanceof Error ? y.message : String(y)
      });
    }
  }
  async function be(u) {
    const y = (u !== void 0 ? u : f.searchQuery).trim();
    if (!y) return;
    u !== void 0 && u !== f.searchQuery && w({ searchQuery: u });
    const S = ++O;
    w({
      searchLoading: !0,
      searchError: "",
      searchMode: "search",
      searchChunks: [],
      searchHits: []
    });
    try {
      const N = z(), M = await n.request("/api/search", {
        query: y,
        scope: f.scope,
        ...N ? { conversationId: N } : {}
      });
      if (S !== O) return;
      w({
        searchLoading: !1,
        searchMode: "search",
        searchHits: Array.isArray(M.hits) ? M.hits : [],
        searchError: ""
      });
    } catch (N) {
      if (S !== O) return;
      w({
        searchLoading: !1,
        searchMode: "search",
        searchError: N instanceof Error ? N.message : String(N)
      });
    }
  }
  return {
    getState: () => f,
    subscribe: (u) => (B.add(u), () => {
      B.delete(u);
    }),
    start: () => {
      F || (F = !0, me(), A(!1), ke(), Ze(), b = setInterval(() => {
        A(!1);
      }, s));
    },
    stop: () => {
      F = !1, T(), Le(), Me(), I?.stop(), I = null, x.clearTimers(), b && (clearInterval(b), b = null), L && (clearTimeout(L), L = null);
    },
    refreshAll: A,
    setLocale: async (u) => {
      sa(u, r), e && (e.documentElement.lang = u, e.title = i(u, "pageTitle")), w({ locale: u }), await Promise.allSettled([
        n.request("/api/watchdog/action", { action: "setUiLang", lang: u }),
        n.request("/api/popout", {
          action: "setTheme",
          theme: f.effectiveTheme,
          palette: f.palette,
          lang: u
        })
      ]);
    },
    selectPalette: async (u) => {
      const y = yt(u, { doc: e, storage: r, persist: !0 }), S = Ve(f.themeMode);
      he(y, S, e), w({ palette: y, effectiveTheme: S, appearanceMenuOpen: !1 }), await ve(f.themeMode, y, S, f.locale);
    },
    selectThemeMode: async (u) => {
      const { themeMode: y, effectiveTheme: S } = He(u, { doc: e, storage: r, persist: !0 });
      he(f.palette, S, e), w({ themeMode: y, effectiveTheme: S, appearanceMenuOpen: !1 }), await ve(y, f.palette, S, f.locale);
    },
    setAppearanceMenuOpen: (u) => {
      w({
        appearanceMenuOpen: u,
        updateSourceMenuOpen: u ? !1 : f.updateSourceMenuOpen,
        keepaliveMenuOpen: u ? !1 : f.keepaliveMenuOpen
      });
    },
    setUpdateSourceMenuOpen: (u) => {
      w({
        updateSourceMenuOpen: u,
        appearanceMenuOpen: u ? !1 : f.appearanceMenuOpen,
        keepaliveMenuOpen: u ? !1 : f.keepaliveMenuOpen
      });
    },
    setKeepaliveMenuOpen: (u) => {
      w({
        keepaliveMenuOpen: u,
        appearanceMenuOpen: u ? !1 : f.appearanceMenuOpen,
        updateSourceMenuOpen: u ? !1 : f.updateSourceMenuOpen
      });
    },
    setUpdateSource: (u) => {
      try {
        r?.setItem(Rn, u);
      } catch {
      }
      w({ updateSource: u, updateSourceMenuOpen: !1 });
    },
    toggleAutoUpdate: async () => {
      const u = !f.autoUpdateEnabled;
      pe(r, pt, u), w({ autoUpdateEnabled: u });
      try {
        const y = await n.request("/api/auto-update", {
          enabled: u,
          ...f.updateSource !== "auto" ? { source: f.updateSource } : {}
        });
        w({ autoUpdateEnabled: y.enabled }), pe(r, pt, y.enabled);
      } catch {
      }
    },
    checkForUpdates: async () => {
      w({
        versionChecking: !0,
        versionBannerDismissed: !1,
        versionUpdateError: "",
        versionInstalledMessage: ""
      });
      try {
        const u = await n.request("/api/version", {
          force: !0,
          fresh: !0,
          mode: "manual",
          lang: f.locale,
          ...f.updateSource !== "auto" ? { source: f.updateSource } : {}
        });
        w({ versionStatus: u, versionChecking: !1 });
      } catch (u) {
        const y = u instanceof Error ? u.message : i(f.locale, "versionCheckFailed");
        w({
          versionChecking: !1,
          versionStatus: {
            ok: !1,
            status: "error",
            currentVersion: f.version,
            reason: "fetch_failed",
            error: y,
            state: {
              status: "error",
              busy: !1,
              currentVersion: f.version,
              latestVersion: "",
              lastCheckAt: (/* @__PURE__ */ new Date()).toISOString(),
              lastError: y,
              restartRequired: !1
            }
          }
        });
      }
    },
    installUpdate: async () => {
      const u = f.versionStatus, y = u && u.ok && "latestVersion" in u ? u.latestVersion ?? "" : "";
      if (!(!y || f.versionInstalling)) {
        w({ versionInstalling: !0, versionUpdateError: "", versionInstalledMessage: "" });
        try {
          const S = await n.request("/api/update", {
            version: y,
            ...f.updateSource !== "auto" ? { source: f.updateSource } : {}
          });
          if ("updated" in S && S.updated) {
            const N = S.version.startsWith("v") ? S.version : `v${S.version}`;
            w({
              versionInstalling: !1,
              version: N,
              versionInstalledMessage: i(f.locale, "versionUpdatedTitle", {
                version: S.version
              })
            });
          } else {
            const N = "error" in S ? S.error : i(f.locale, "versionUpdateFailed");
            w({ versionInstalling: !1, versionUpdateError: N });
          }
        } catch (S) {
          w({
            versionInstalling: !1,
            versionUpdateError: S instanceof Error ? S.message : i(f.locale, "versionUpdateFailed")
          });
        }
      }
    },
    dismissVersionBanner: () => {
      w({
        versionBannerDismissed: !0,
        versionInstalledMessage: "",
        versionUpdateError: ""
      });
    },
    setScope: async (u) => {
      f.scope !== u && (w({ scope: u }), await A(!0));
    },
    toggleAutoFollow: async () => {
      const u = !f.autoFollow, y = u ? "" : z();
      w({ autoFollow: u, lockedConversationId: y }), ke(), await A(!1);
    },
    refreshQuota: async () => {
      w({ quotaRefreshing: !0 });
      try {
        const u = await n.request("/api/quota", { refresh: !0 });
        w({
          quota: u,
          quotaRefreshing: !1,
          quotaStale: !1,
          quotaFetchedAtMs: Date.now()
        });
      } catch {
        w({ quotaRefreshing: !1, quotaStale: !0 });
      }
    },
    openPopoutWindow: async () => {
      w({ popoutState: "opening" });
      try {
        await n.request("/api/popout", { action: "open" }), w({ popoutState: "opened" });
      } catch {
        w({ popoutState: "failed" });
      }
    },
    togglePopoutPin: async () => {
      const u = !f.popoutPinned;
      w({ popoutPinned: u }), f.isFramelessIsland && Y({ type: "setPin", enabled: u }, o ?? void 0), await Promise.allSettled([
        n.request("/api/popout", { action: "setAlwaysOnTop", enabled: u, alwaysOnTop: u })
      ]);
    },
    jumpToSection: (u) => {
      w({ activeSection: u });
      const y = e?.getElementById(u);
      y && y.tagName === "DETAILS" && (y.open = !0), y && typeof y.scrollIntoView == "function" && y.scrollIntoView({ behavior: "smooth", block: "start" });
    },
    setActiveSection: (u) => {
      f.activeSection !== u && w({ activeSection: u });
    },
    setGlobalKeepalive: async (u) => {
      if (!f.globalKeepaliveHydrated) return;
      const y = Math.max(0, Math.min(20, Math.round(u)));
      if (y !== f.globalKeepaliveMax) {
        E += 1, P += 1, w({ globalKeepaliveMax: y });
        try {
          await Promise.allSettled([
            n.request("/api/watchdog/action", {
              action: "setGlobalKeepalive",
              maxCount: y,
              enabled: y > 0
            })
          ]);
        } finally {
          P = Math.max(0, P - 1);
        }
      }
    },
    setTtlKeepalive: async (u) => {
      const y = z();
      await Promise.allSettled([
        n.request("/api/watchdog/action", {
          action: u.resetCount ? "resetTtlKeepalive" : u.followGlobal ? "resetTtlKeepaliveOverride" : "setTtlKeepalive",
          ...y ? { conversationId: y } : {},
          ...u.enabled !== void 0 ? { enabled: u.enabled } : {},
          ...u.maxCount !== void 0 ? { maxCount: u.maxCount } : {},
          ...u.intervalSec !== void 0 ? { intervalSec: u.intervalSec } : {},
          ...u.followGlobal !== void 0 ? { followGlobal: u.followGlobal } : {},
          ...u.resetCount !== void 0 ? { resetCount: u.resetCount } : {}
        })
      ]), await A(!1);
    },
    toggleTtlNotify: async () => {
      const u = !f.ttlNotifyEnabled;
      pe(r, rn, u), w({ ttlNotifyEnabled: u }), await Promise.allSettled([
        n.request("/api/watchdog/action", {
          action: "setDesktopNotify",
          enabled: u
        })
      ]);
    },
    warmCacheNow: async () => {
      const u = z();
      w({ warmPending: !0 });
      try {
        await n.request("/api/watchdog/action", {
          action: "manualKeepalive",
          ...u ? { conversationId: u } : {}
        });
      } catch {
      } finally {
        w({ warmPending: !1 });
      }
      await A(!1);
    },
    setErrorViewerOpen: (u) => {
      w({ errorViewerOpen: u });
    },
    toggleHandoffDrawer: async () => {
      if (f.handoffOpen) {
        w({ handoffOpen: !1 });
        return;
      }
      w({ handoffOpen: !0 }), f.handoffBrief || await oe();
    },
    closeHandoffDrawer: () => {
      w({ handoffOpen: !1 });
    },
    loadHandoffBrief: oe,
    setHandoffGreetingMode: (u) => {
      const y = nn(
        { mode: u, custom: f.handoffGreeting.custom },
        r
      );
      w({ handoffGreeting: y });
    },
    setHandoffGreetingCustom: (u) => {
      const y = An(u), S = nn(
        { mode: "custom", custom: y },
        r
      );
      w({ handoffGreeting: S });
    },
    copyHandoffBrief: async () => {
      const u = f.handoffBrief?.markdown || "", y = await J(u);
      ie(y ? "brief" : "error");
    },
    copyHandoffPrompt: async () => {
      if (!f.handoffBrief) return;
      const u = an(
        f.handoffBrief,
        f.locale,
        f.handoffGreeting
      ), y = await J(u);
      ie(y ? "prompt" : "error");
    },
    copyCompactCommand: async () => {
      if (!f.handoffBrief) return;
      const u = on(f.handoffBrief, f.locale), y = await J(u);
      ie(y ? "compact" : "error");
    },
    refreshSafetyAudit: async () => {
      w({ safetyRefreshing: !0 });
      try {
        const u = await n.request("/api/safety-audit");
        w({ safety: u, safetyRefreshing: !1 });
      } catch {
        w({ safetyRefreshing: !1 });
      }
    },
    toggleSafetyDetails: () => {
      w({ safetyDetailsOpen: !f.safetyDetailsOpen });
    },
    toggleSafetyBurnAlert: async () => {
      const u = !f.safetyBurnAlertEnabled;
      pe(r, sn, u), w({ safetyBurnAlertEnabled: u }), await Promise.allSettled([
        n.request("/api/watchdog/action", {
          action: "setDesktopNotify",
          enabled: u
        })
      ]);
    },
    copySafetyRedactedEvidence: async () => {
      const u = f.safety?.audit, y = {
        status: u?.status ?? f.safety?.status ?? "not_detected",
        parseStatus: u?.parseStatus ?? "unknown",
        recognizedLines: u?.recognizedLines ?? 0,
        oversizedLinesSkipped: u?.oversizedLinesSkipped ?? 0,
        bytesScanned: u?.bytesScanned ?? 0,
        stage1Total: u?.stage1Total ?? 0,
        precheckCalls: u?.precheckCalls ?? 0,
        heavyCalls: u?.heavyCalls ?? 0,
        heavyCharsTotal: u?.heavyCharsTotal ?? 0,
        rateLimit429Count: u?.rateLimit429Count ?? 0,
        fallbackEscalationCount: u?.fallbackEscalationCount ?? 0
      }, S = await J(JSON.stringify(y, null, 2));
      w({ safetyCopyStatus: S ? "copied" : "error" }), L && clearTimeout(L), L = setTimeout(() => {
        w({ safetyCopyStatus: null });
      }, 2200);
    },
    // Star Milestone Banner
    handleStarBannerAction: async (u) => {
      if (u === "copied_cli") {
        const y = await J(Hn);
        w({ starCopyStatus: y ? "copied" : "error" }), setTimeout(() => {
          pe(r, ht, !0), w({ starCopyStatus: null, starBannerDismissed: !0 });
        }, 2200);
      } else
        pe(r, ht, !0), w({ starBannerDismissed: !0 });
      await Promise.allSettled([
        n.request("/api/star-prompt", { state: u, action: u })
      ]);
    },
    // Band 2: Stall Watchdog & Remote Push Alerts
    toggleWatchdogDesktopNotify: async () => {
      const u = !f.watchdogDesktopNotify;
      pe(r, ln, u), w({ watchdogDesktopNotify: u }), await Promise.allSettled([
        n.request("/api/watchdog/action", { action: "setDesktopNotify", enabled: u })
      ]);
    },
    toggleWatchdogGuard: async () => {
      const y = !(f.watchdogGuardOverride ?? f.watchdog?.enabled ?? !0);
      w({ watchdogGuardOverride: y }), !y && (f.watchdog?.sessions?.length ?? 0) > 0 && await Promise.allSettled([
        n.request("/api/watchdog/action", { action: "clearAllActive" })
      ]);
    },
    selectWatchdogSession: async (u) => {
      const y = u.trim();
      y && (w({ autoFollow: !1, lockedConversationId: y }), ke(), await Promise.allSettled([
        n.request("/api/watchdog/action", { action: "focus", conversationId: y })
      ]), await A(!1));
    },
    snoozeWatchdog: async (u) => {
      const y = u.trim();
      y && (await Promise.allSettled([
        n.request("/api/watchdog/action", {
          action: "snooze",
          conversationId: y,
          snoozeSec: 300
        })
      ]), await A(!1));
    },
    markWatchdogIdle: async (u) => {
      const y = u.trim();
      y && (await Promise.allSettled([
        n.request("/api/watchdog/action", {
          action: "markIdle",
          conversationId: y
        })
      ]), await A(!1));
    },
    copyWatchdogRescueBrief: async () => {
      let u = f.handoffBrief?.markdown || "";
      if (!u)
        try {
          const S = z(), N = await n.request("/api/handoff", {
            ...S ? { sessionId: S } : {},
            mode: "agent"
          });
          u = N.brief?.markdown || "", N.brief && w({ handoffBrief: N.brief });
        } catch {
          u = "";
        }
      const y = u ? await J(u) : !1;
      w({ watchdogCopyStatus: y ? "copied" : "error" }), setTimeout(() => w({ watchdogCopyStatus: null }), 2e3);
    },
    openWatchdogRescueDrawer: async () => {
      w({ handoffOpen: !0 }), await oe();
      const u = e?.getElementById("kv-handoff-drawer");
      u && typeof u.scrollIntoView == "function" && u.scrollIntoView({ behavior: "smooth", block: "nearest" });
    },
    ...ii({ getState: () => f, patch: w, api: n, storage: r }),
    setSearchQuery: (u) => {
      w({ searchQuery: u });
    },
    executeSearch: be,
    inspectSource: async (u, y) => {
      const S = ++O;
      w({
        searchQuery: y,
        searchLoading: !0,
        searchError: "",
        searchMode: "chunks",
        searchChunks: [],
        searchHits: [],
        searchChunksLabel: y
      });
      try {
        const N = z(), M = await n.request("/api/source-chunks", {
          sourceId: u,
          scope: f.scope,
          ...N ? { conversationId: N } : {}
        });
        if (S !== O) return;
        if (Array.isArray(M.chunks) && M.chunks.length > 0) {
          w({
            searchLoading: !1,
            searchMode: "chunks",
            searchChunks: M.chunks,
            searchChunksLabel: y
          });
          const K = e?.getElementById("search-inspector-card");
          K && typeof K.scrollIntoView == "function" && K.scrollIntoView({ behavior: "smooth" });
          return;
        }
      } catch {
        if (S !== O) return;
      }
      S === O && await be(y);
    },
    purgeScope: async () => {
      w({ purgeLoading: !0, purgeError: "" });
      try {
        const u = z();
        await n.request("/api/purge", {
          scope: f.scope,
          ...u ? { conversationId: u } : {}
        }), w({ purgeLoading: !1 }), await A(!0);
      } catch (u) {
        w({
          purgeLoading: !1,
          purgeError: u instanceof Error ? u.message : String(u)
        });
      }
    },
    ...ai({
      getState: () => f,
      patch: w,
      api: n,
      storage: r,
      getSessionId: z,
      onRefresh: () => A(!0)
    }),
    // Frameless Dynamic Island & Popout Companion
    expandFramelessIsland: Q,
    collapseFramelessIsland: ee,
    handleFramelessCapsuleClick: () => {
      f.isFramelessIsland && (Date.now() < R || (x.clearHoverSuppress(), Q({ lock: !1 })));
    },
    handleFramelessDragMouseDown: (u = 1) => {
      if (f.isFramelessIsland) {
        if (f.islandExpanded && u >= 2) {
          const y = !f.islandLocked;
          w({ islandLocked: y }), Y({ type: "setLocked", locked: y }, o ?? void 0);
          return;
        }
        R = Date.now() + 350, Y({ type: "startDrag" }, o ?? void 0);
      }
    },
    toggleFramelessLock: () => {
      if (!f.isFramelessIsland) return;
      const u = !f.islandLocked;
      w({ islandLocked: u }), Y({ type: "setLocked", locked: u }, o ?? void 0), u && !f.islandExpanded && Q({ lock: !0 });
    },
    toggleFramelessHostOnly: async () => {
      if (!f.isFramelessIsland) return;
      const u = !f.islandHostOnly;
      try {
        const y = await n.request("/api/popout", { action: "setHostOnly", enabled: u });
        w({ islandHostOnly: y.hostOnly }), Y({ type: "setHostOnly", enabled: y.hostOnly }, o ?? void 0);
      } catch {
      }
    },
    toggleFramelessShowQuota: async () => {
      if (!f.isFramelessIsland) return;
      const u = !f.popoutShowQuota;
      try {
        const y = await n.request("/api/popout", { action: "setShowQuota", enabled: u });
        w({ popoutShowQuota: y.showQuota }), q(!1, !0);
      } catch {
      }
    },
    toggleFramelessAutoLaunch: async () => {
      if (!f.isFramelessIsland) return;
      const u = !f.islandAutoLaunch;
      try {
        const y = await n.request("/api/popout", { action: "setAutoLaunch", enabled: u });
        w({ islandAutoLaunch: y.autoLaunch });
      } catch {
      }
    },
    closeFramelessIsland: () => {
      if (!Y({ type: "close" }, o ?? void 0))
        try {
          o?.close?.();
        } catch {
        }
    },
    quickCopyPopoutHandoff: async (u) => {
      if (!f.popoutQuickBusyKind) {
        w({ popoutQuickBusyKind: u });
        try {
          f.handoffBrief || await oe();
          const y = f.handoffBrief;
          if (!y) {
            w({ popoutQuickBusyKind: "", popoutQuickCopyStatus: "error" });
            return;
          }
          const S = u === "prompt" ? an(y, f.locale, f.handoffGreeting) : u === "compact" ? on(y, f.locale) : y.markdown, N = await J(S);
          w({
            popoutQuickBusyKind: "",
            popoutQuickCopyStatus: N ? u : "error"
          }), setTimeout(() => w({ popoutQuickCopyStatus: null }), 2e3);
        } catch {
          w({ popoutQuickBusyKind: "", popoutQuickCopyStatus: "error" });
        }
      }
    }
  };
}
function ri({ state: t, store: n }) {
  const { locale: e } = t, r = t.stats?.starPrompt;
  if (!!!(r && r.shouldShow && r.state === "pending" && !t.starBannerDismissed))
    return null;
  const p = Number(r?.lifetimeSavedBytes ?? r?.milestoneSavedBytes ?? 0), d = p > 0 ? i(e, "starBannerMsgSavings", { savedText: j(p) }) : i(e, "starBannerMsgAudit");
  return /* @__PURE__ */ a(
    "section",
    {
      id: "star-milestone-banner",
      class: "star-banner",
      role: "region",
      "aria-label": i(e, "starBannerRegionLabel"),
      "data-popout-hide": "true",
      children: [
        /* @__PURE__ */ a("div", { id: "star-banner-msg", class: "star-banner-msg", children: d }),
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
          t.starCopyStatus && /* @__PURE__ */ a("span", { id: "star-banner-feedback", class: "star-banner-feedback", children: t.starCopyStatus === "copied" ? i(e, "starBannerCopiedNotice") : i(e, "starBannerCopyFailedNotice", { cmd: Hn }) })
        ] })
      ]
    }
  );
}
function dn(t) {
  if (typeof t != "string") return null;
  const n = t.trim();
  if (!n) return null;
  try {
    const e = new URL(n);
    if (e.protocol === "https:" || e.protocol === "http:")
      return e.href;
  } catch {
    return null;
  }
  return null;
}
const si = [
  { id: "kv-cache-card", fullKey: "navCtxOverview", shortKey: "navCtxShort" },
  { id: "safety-audit-card", fullKey: "navSafetyMonitor", shortKey: "navSafetyShort" },
  { id: "watchdog-card", fullKey: "navWatchdog", shortKey: "navWatchdogShort" },
  { id: "savings-breakdown-card", fullKey: "navSavings", shortKey: "navSavingsShort" },
  { id: "search-inspector-card", fullKey: "navSearch", shortKey: "navSearchShort" },
  { id: "exempt-accordion", fullKey: "navExempt", shortKey: "navExemptShort" },
  { id: "gates-health-accordion", fullKey: "navHealth", shortKey: "navHealthShort" }
], ft = {
  macaron: "paletteMacaron",
  sakura: "paletteSakura",
  unit00: "paletteUnit00",
  kairos: "paletteKairos",
  pandora: "palettePandora",
  echo3: "paletteEcho3",
  candy: "paletteCandy",
  classic: "paletteClassic"
}, un = {
  auto: "themeModeAutoShort",
  light: "themeModeLight",
  mocha: "themeModeMochaShort"
}, pn = [
  { id: "auto", key: "updateSourceAuto" },
  { id: "official", key: "updateSourceOfficial" },
  { id: "cn", key: "updateSourceCn" }
];
function hn(t) {
  return t <= 15 ? "quota-mini-fill is-danger" : t <= 35 ? "quota-mini-fill is-warn" : "quota-mini-fill";
}
function li({ state: t, store: n }) {
  const { locale: e } = t, o = ea(null), [r, s] = xt(!1);
  Ne(() => {
    const C = o.current;
    if (!C || typeof ResizeObserver > "u") return;
    const _ = new ResizeObserver((G) => {
      const w = G[0]?.contentRect?.width ?? 800;
      s(w < 560);
    });
    return _.observe(C), () => _.disconnect();
  }, []);
  const p = t.quota && "quota" in t.quota ? t.quota.quota : t.island?.quota, d = p?.gemini ?? p?.thirdParty ?? null, h = d?.fiveHour?.remainingPct, l = d?.weekly?.remainingPct, g = d?.fiveHour?.resetAtMs ?? 0, v = d?.weekly?.resetAtMs ?? 0, c = typeof h == "number" || typeof l == "number", m = !!t.island?.keepalive?.enabled, k = t.island?.keepalive?.usedCount ?? 0, T = t.island?.keepalive?.maxCount ?? t.globalKeepaliveMax ?? 0, f = t.island?.activeConversationTitle?.trim() ?? "", B = t.autoFollow ? f ? i(e, "autoFollowOnWithTargetLabel", { target: f }) : i(e, "autoFollowOnLabel") : f ? i(e, "autoFollowLockedWithTargetLabel", { target: f }) : i(e, "autoFollowLockedLabel"), b = t.versionStatus, F = !!(b && b.ok && !("error" in b)) && b && "latestVersion" in b && !!b.latestVersion && b.latestVersion !== b.currentVersion, L = b && "error" in b ? b.error : "", O = !t.versionBannerDismissed && (!!F || !!L || !!t.versionInstalledMessage || !!t.versionUpdateError), E = t.disconnected ? i(e, "disconnected") : t.refreshing || t.loading ? i(e, "updating") : i(e, "updatedAt", {
    t: t.lastUpdatedMs ? new Date(t.lastUpdatedMs).toLocaleTimeString([], {
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit"
    }) : "--"
  }), P = t.scope === "app" ? i(e, "scopeBannerApp") : t.scope === "lifetime" ? i(e, "scopeBannerLifetime") : i(e, "scopeBannerConv"), R = t.popoutState === "opening" ? i(e, "popoutOpeningLabel") : t.popoutState === "opened" ? i(e, "popoutOpenedLabel") : t.popoutState === "focused" ? i(e, "popoutFocusedLabel") : t.popoutState === "failed" ? i(e, "popoutFailedLabel") : i(e, "popoutOpenLabel");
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
            children: t.versionChecking ? i(e, "versionCheckingBtn") : F && b && "latestVersion" in b && b.latestVersion ? i(e, "versionUpdateAvailableBtn", { version: b.latestVersion }) : i(e, "versionCheckBtn")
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
                  pn.find((C) => C.id === t.updateSource)?.key ?? "updateSourceAuto"
                )
              ]
            }
          ),
          t.updateSourceMenuOpen && /* @__PURE__ */ a("div", { class: "fold-menu", id: "update-source-menu", role: "menu", children: [
            /* @__PURE__ */ a("div", { class: "fold-section-title", children: i(e, "updateSourceTip") }),
            pn.map((C) => /* @__PURE__ */ a(
              "button",
              {
                type: "button",
                role: "menuitemradio",
                "aria-checked": t.updateSource === C.id,
                class: `appearance-option ${t.updateSource === C.id ? "is-active" : ""}`,
                onClick: () => n.setUpdateSource(C.id),
                children: i(e, C.key)
              },
              C.id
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
              ago: da(t.quotaFetchedAtMs, e)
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
              c ? /* @__PURE__ */ a(le, { children: [
                /* @__PURE__ */ a("span", { class: "quota-window-item tabular", children: [
                  /* @__PURE__ */ a("span", { children: i(e, "quota5hShort") }),
                  /* @__PURE__ */ a("span", { class: "quota-mini-bar", children: /* @__PURE__ */ a(
                    "span",
                    {
                      class: hn(h ?? 100),
                      style: { width: `${Math.max(0, Math.min(100, h ?? 100))}%` }
                    }
                  ) }),
                  /* @__PURE__ */ a("span", { children: [
                    h ?? "--",
                    "%"
                  ] }),
                  /* @__PURE__ */ a("span", { children: We(g, h ?? 100, e) })
                ] }),
                /* @__PURE__ */ a("span", { class: "quota-window-item tabular", "data-popout-hide": "true", children: [
                  /* @__PURE__ */ a("span", { children: i(e, "quotaWkShort") }),
                  /* @__PURE__ */ a("span", { class: "quota-mini-bar", children: /* @__PURE__ */ a(
                    "span",
                    {
                      class: hn(l ?? 100),
                      style: { width: `${Math.max(0, Math.min(100, l ?? 100))}%` }
                    }
                  ) }),
                  /* @__PURE__ */ a("span", { children: [
                    l ?? "--",
                    "%"
                  ] }),
                  /* @__PURE__ */ a("span", { children: We(v, l ?? 100, e) })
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
            children: B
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
                    maxCount: Math.max(1, T || 3)
                  }),
                  children: [
                    /* @__PURE__ */ a("span", { class: "keepalive-dot", "aria-hidden": "true" }),
                    /* @__PURE__ */ a("span", { children: [
                      i(e, "kvKeepaliveLabel"),
                      " (",
                      k,
                      "/",
                      T,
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
                /* @__PURE__ */ a("div", { class: "theme-mode-row", children: [1, 3, 5, 10].map((C) => /* @__PURE__ */ a(
                  "button",
                  {
                    type: "button",
                    class: `appearance-option ${T === C ? "is-active" : ""}`,
                    onClick: () => {
                      n.setKeepaliveMenuOpen(!1), n.setTtlKeepalive({ enabled: !0, maxCount: C });
                    },
                    children: [
                      C,
                      "×"
                    ]
                  },
                  C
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
              /* @__PURE__ */ a(Ma, {}),
              /* @__PURE__ */ a("span", { children: R })
            ]
          }
        ),
        /* @__PURE__ */ a(
          "a",
          {
            id: "github-star-link",
            class: "btn btn-sm",
            href: "https://github.com/zou172866/Antigravity-agy-dart",
            target: "_blank",
            rel: "noopener noreferrer",
            title: i(e, "starHeaderTip"),
            "data-popout-hide": "true",
            onClick: () => void n.handleStarBannerAction("clicked"),
            children: [
              /* @__PURE__ */ a(La, {}),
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
                palette: i(e, ft[t.palette]),
                mode: i(e, un[t.themeMode])
              }),
              onClick: () => n.setAppearanceMenuOpen(!t.appearanceMenuOpen),
              children: [
                /* @__PURE__ */ a(Jt, { palette: t.palette }),
                /* @__PURE__ */ a("span", { children: i(e, ft[t.palette]) })
              ]
            }
          ),
          t.appearanceMenuOpen && /* @__PURE__ */ a("div", { class: "fold-menu", id: "appearance-menu", role: "dialog", children: [
            /* @__PURE__ */ a("div", { children: [
              /* @__PURE__ */ a("div", { class: "fold-section-title", children: i(e, "appearancePaletteSection") }),
              /* @__PURE__ */ a("div", { class: "appearance-grid", children: Ye.map((C) => /* @__PURE__ */ a(
                "button",
                {
                  id: `appearance-palette-${C}`,
                  type: "button",
                  class: `appearance-option ${t.palette === C ? "is-active" : ""}`,
                  "aria-pressed": t.palette === C,
                  onClick: () => void n.selectPalette(C),
                  children: [
                    /* @__PURE__ */ a("span", { class: "appearance-swatch", "aria-hidden": "true", children: /* @__PURE__ */ a(Jt, { palette: C }) }),
                    /* @__PURE__ */ a("span", { class: "appearance-option-label", children: i(e, ft[C]) }),
                    /* @__PURE__ */ a("span", { class: "appearance-option-check", "aria-hidden": "true", children: t.palette === C ? "✓" : "" })
                  ]
                },
                C
              )) })
            ] }),
            /* @__PURE__ */ a("div", { children: [
              /* @__PURE__ */ a("div", { class: "fold-section-title", children: i(e, "appearanceThemeSection") }),
              /* @__PURE__ */ a("div", { class: "theme-mode-row", children: Ra.map((C) => /* @__PURE__ */ a(
                "button",
                {
                  id: `appearance-theme-${C}`,
                  type: "button",
                  class: `appearance-option ${t.themeMode === C ? "is-active" : ""}`,
                  "aria-pressed": t.themeMode === C,
                  onClick: () => void n.selectThemeMode(C),
                  children: i(e, un[C])
                },
                C
              )) })
            ] })
          ] })
        ] })
      ] })
    ] }),
    O && /* @__PURE__ */ a(
      "div",
      {
        id: "version-update-banner",
        class: `version-update-banner ${L || t.versionUpdateError ? "is-error" : ""}`,
        role: "status",
        children: [
          /* @__PURE__ */ a("span", { children: t.versionUpdateError ? i(e, "errorPrefix", { msg: t.versionUpdateError }) : t.versionInstalledMessage ? t.versionInstalledMessage : L ? i(e, "errorPrefix", { msg: L }) : b && b.ok && "currentVersion" in b && "latestVersion" in b && F ? i(e, "versionAvailable", {
            current: b.currentVersion ?? t.version,
            latest: b.latestVersion ?? ""
          }) : i(e, "versionUpToDate", { version: t.version }) }),
          /* @__PURE__ */ a("div", { class: "card-actions", children: [
            F && !t.versionInstalledMessage && /* @__PURE__ */ a(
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
            b && b.ok && "releaseUrl" in b && dn(b.releaseUrl) && /* @__PURE__ */ a(
              "a",
              {
                class: "btn btn-sm",
                href: dn(b.releaseUrl),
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
          class: `section-jump-strip ${r ? "is-compact" : ""}`,
          "data-section-jump-strip": "true",
          "aria-label": i(e, "sectionNavTip"),
          "data-popout-hide": "true",
          children: si.map((C) => {
            const _ = t.activeSection === C.id;
            return /* @__PURE__ */ a(
              "a",
              {
                href: `#${C.id}`,
                "data-nav-target": C.id,
                class: `section-jump-chip ${_ ? "is-active" : ""}`,
                "aria-current": _ ? "true" : void 0,
                onClick: (G) => {
                  G.preventDefault(), n.jumpToSection(C.id);
                },
                children: [
                  /* @__PURE__ */ a("span", { class: "jump-label-full", children: i(e, C.fullKey) }),
                  /* @__PURE__ */ a("span", { class: "jump-label-short", children: i(e, C.shortKey) })
                ]
              },
              C.id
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
          ].map(([C, _, G]) => /* @__PURE__ */ a(
            "button",
            {
              id: `scope-${C}-btn`,
              type: "button",
              class: `seg-btn ${t.scope === C ? "is-active" : ""}`,
              "aria-pressed": t.scope === C,
              title: i(e, G),
              onClick: () => void n.setScope(C),
              children: i(e, _)
            },
            C
          )) }),
          /* @__PURE__ */ a("span", { class: "scope-banner-badge", children: P })
        ] }),
        /* @__PURE__ */ a("div", { class: "freshness-bar", children: [
          /* @__PURE__ */ a(
            "span",
            {
              class: `freshness-dot ${t.disconnected ? "is-disconnected" : t.refreshing ? "is-busy" : ""}`,
              "aria-hidden": "true"
            }
          ),
          /* @__PURE__ */ a("span", { id: "last-updated-text", class: "tabular", children: E }),
          !t.disconnected && t.lastError && /* @__PURE__ */ a("span", { id: "refresh-error-text", class: "ver-banner-text is-err", role: "status", title: t.lastError, children: t.lastError }),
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
const ci = {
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
}, di = {
  webhook: "rnChannelWebhook",
  telegram: "rnChannelTelegram",
  feishu: "rnChannelFeishu",
  dingtalk: "rnChannelDingtalk",
  bark: "rnChannelBark",
  ntfy: "rnChannelNtfy"
}, ui = {
  stall: "rnEventStall",
  safety_monitor: "rnEventSafety",
  watermark_critical: "rnEventWatermark",
  keepalive_exhausted: "rnEventKeepalive"
};
function fn(t, n) {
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
function pi(t, n) {
  if (t.length === 0) return null;
  if (n) {
    const r = t.find((s) => s.conversationId === n);
    if (r) return r;
  }
  const e = t.find((r) => r.severity === "stalled" || r.severity === "suspect");
  if (e) return e;
  const o = t.find((r) => r.phase !== "IDLE");
  return o || (t[0] ?? null);
}
function hi({ state: t, store: n }) {
  const { locale: e } = t, o = t.watchdog, r = o, s = t.watchdogGuardOverride ?? (o ? o.enabled : !0), p = r?.desktopNotifyEnabled !== void 0 ? r.desktopNotifyEnabled : t.watchdogDesktopNotify, d = o?.sessions ?? [], h = !t.autoFollow && t.lockedConversationId || t.island?.activeConversationId || t.stats?.sessionId || "", l = s ? pi(d, h) : null, g = l, v = !l || l.phase === "IDLE", c = l?.severity ?? "idle", m = e === "zh" ? "：" : ": ";
  let k = "badge is-ok", T = i(e, "wdSevIdle");
  s ? !v && l && (c === "stalled" ? (k = "badge is-danger", T = i(e, "wdSevStalled")) : c === "suspect" ? (k = "badge is-warn", T = i(e, "wdSevSuspect")) : c === "snoozed" ? (k = "badge is-accent", T = i(e, "wdSevSnoozed")) : (k = "badge is-ok", T = i(e, "wdSevActive"))) : (k = "badge", T = i(e, "wdSevOff"));
  const f = Math.max(0, Math.round(l?.silentSec ?? 0)), B = Math.max(0, Math.round(l?.stalledSec ?? 0)), b = Math.max(
    5,
    Math.round(l?.suspectSec ?? (B > 0 ? B * 0.6 : 60))
  ), I = B > 0 ? Math.max(0, Math.min(100, f / B * 100)) : 0, F = s && !!(l && l.phase !== "IDLE" && (c === "suspect" || c === "stalled")), L = g?.diagnosis && (e === "zh" ? g.diagnosis.labelZh : g.diagnosis.label) ? (e === "zh" ? g.diagnosis.labelZh : g.diagnosis.label) ?? "" : l ? fn(e, l.phase) : i(e, "wdDefaultCauseLabel"), E = (g?.diagnosis && (e === "zh" ? g.diagnosis.tipsZh : g.diagnosis.tips) ? (e === "zh" ? g.diagnosis.tipsZh : g.diagnosis.tips) ?? [] : [i(e, "wdDefaultTipCheck"), i(e, "wdDefaultTipCompact")]).slice(0, 2), P = s ? d.filter(
    (x) => x.conversationId !== l?.conversationId && (x.severity === "stalled" || x.severity === "suspect")
  ) : [], R = d.filter((x) => !x.isSubagent).slice(0, 8), C = R.length >= 2 || R.length >= 1 && R.some((x) => x.conversationId !== h), _ = t.remoteNotify, G = _.enabled ? _.circuitRetryInSec > 0 ? i(e, "rnStatusCircuitOpen", { s: _.circuitRetryInSec }) : _.configured ? i(e, "rnStatusOn", { ch: i(e, di[_.channel]) }) : i(e, "rnStatusUnconfigured") : i(e, "rnStatusOff"), w = _.enabled ? _.circuitRetryInSec > 0 || !_.configured ? "badge is-warn" : "badge is-ok" : "badge", W = _.channel, z = W !== "telegram", J = W === "telegram" || W === "ntfy";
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
                class: `toggle-chip ${p ? "is-on" : ""}`,
                "data-enabled": p ? "1" : "0",
                "aria-pressed": p,
                title: i(e, "wdNotifyTip"),
                onClick: () => void n.toggleWatchdogDesktopNotify(),
                children: [
                  i(e, "wdNotifyLabel"),
                  m,
                  i(e, p ? "stateOn" : "stateOff")
                ]
              }
            ),
            /* @__PURE__ */ a(
              "button",
              {
                id: "wd-enable-btn",
                type: "button",
                class: `toggle-chip ${s ? "is-on" : ""}`,
                "data-enabled": s ? "1" : "0",
                "aria-pressed": s,
                title: i(e, "wdEnableTip"),
                onClick: () => void n.toggleWatchdogGuard(),
                children: [
                  i(e, "wdEnableLabel"),
                  m,
                  i(e, s ? "stateOn" : "stateOff")
                ]
              }
            )
          ] })
        ] }),
        /* @__PURE__ */ a("div", { class: "meta-strip", children: [
          /* @__PURE__ */ a("span", { id: "wd-severity-badge", class: k, children: T }),
          (!s || v) && /* @__PURE__ */ a("span", { id: "wd-status-hint", class: "wd-status-hint", children: s ? l?.subphase === "stopped_bg_pending" ? i(e, "wdHintIdleBg") : i(e, "wdHintIdle") : i(e, "wdHintOff") }),
          s && !v && l && /* @__PURE__ */ a(le, { children: [
            /* @__PURE__ */ a(
              "span",
              {
                id: "wd-phase-badge",
                class: `badge ${l.phase === "SUBAGENT_BG" ? "is-accent" : ""}`,
                children: fn(e, l.phase)
              }
            ),
            /* @__PURE__ */ a(
              "span",
              {
                id: "wd-bucket-badge",
                class: "badge",
                title: [l.workspaceLabel, l.convTitle, l.conversationId].filter(Boolean).join(" · "),
                children: [
                  (() => {
                    const x = g?.bucket ? ci[g.bucket] : void 0;
                    return x ? i(e, x) : l.subphase || l.phase;
                  })(),
                  l.contextTokens > 0 ? ` · ${Math.round(l.contextTokens / 1e3)}k` : "",
                  l.isSubagent ? ` · ${i(e, "wdSubagentTag")}` : ""
                ]
              }
            ),
            l.activeTool && /* @__PURE__ */ a(
              "span",
              {
                id: "wd-tool-badge",
                class: "badge is-accent",
                title: l.activeToolSummary || l.activeTool,
                children: [
                  l.activeTool,
                  l.activeToolSummary ? `: ${l.activeToolSummary.slice(0, 42)}` : ""
                ]
              }
            )
          ] }),
          s && g?.transcriptGrowing && /* @__PURE__ */ a("span", { id: "wd-meta-extra", class: "badge is-ok", children: i(e, "wdTranscriptGrowing") }),
          s && !g?.transcriptGrowing && (r?.sleepGuard?.triggeredCount ?? 0) > 0 && /* @__PURE__ */ a("span", { id: "wd-meta-extra", class: "badge is-accent", children: i(e, "wdSleepGuardTag") })
        ] }),
        s && !v && B > 0 && /* @__PURE__ */ a("div", { id: "wd-timer-row", class: "kv-ttl-box", children: [
          /* @__PURE__ */ a("div", { class: "kv-ttl-head", children: [
            /* @__PURE__ */ a("span", { id: "wd-timer-label", children: i(e, "wdSilenceLabel") }),
            /* @__PURE__ */ a(
              "span",
              {
                id: "wd-timer-text",
                class: `tabular ${c === "stalled" ? "val-danger" : c === "suspect" ? "val-warn" : "val-ok"}`,
                children: i(e, "wdTimerFmt", {
                  silent: Z(f),
                  thresh: Z(B),
                  warn: Z(b)
                })
              }
            )
          ] }),
          /* @__PURE__ */ a("div", { id: "wd-bar-track", class: "kv-ttl-track", children: /* @__PURE__ */ a(
            "div",
            {
              id: "wd-bar-fill",
              class: `kv-ttl-fill ${c === "stalled" ? "is-cold" : c === "suspect" ? "is-warn" : ""}`,
              style: { width: `${I.toFixed(1)}%` }
            }
          ) })
        ] }),
        F && l && /* @__PURE__ */ a(
          "div",
          {
            id: "wd-rescue-box",
            class: `wd-rescue-box ${c === "stalled" ? "is-stalled" : ""}`,
            children: [
              /* @__PURE__ */ a("div", { id: "wd-cause-title", class: "wd-cause-title", children: [
                c === "stalled" ? "!" : "~",
                " ",
                L
              ] }),
              /* @__PURE__ */ a("ol", { id: "wd-tips-list", class: "wd-tips-list", children: E.map((x, q) => /* @__PURE__ */ a("li", { children: x }, q)) }),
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
                    onClick: () => void n.snoozeWatchdog(l.conversationId),
                    children: i(e, "wdSnoozeBtn")
                  }
                ),
                /* @__PURE__ */ a(
                  "button",
                  {
                    id: "wd-clear-btn",
                    type: "button",
                    class: "btn btn-ghost btn-sm",
                    onClick: () => void n.markWatchdogIdle(l.conversationId),
                    children: i(e, "wdMarkIdleBtn")
                  }
                )
              ] })
            ]
          }
        ),
        P.length > 0 && /* @__PURE__ */ a("div", { id: "wd-other-alerts", class: "wd-other-alerts", children: [
          /* @__PURE__ */ a("span", { children: i(e, "wdOtherAlertPrefix") }),
          P.map((x) => {
            const q = [x.workspaceLabel, x.convTitle].filter(Boolean).join(" · ") || x.conversationId.slice(0, 8), Q = i(e, x.severity === "stalled" ? "wdSevStalled" : "wdSevSuspect");
            return /* @__PURE__ */ a(
              "button",
              {
                type: "button",
                class: `badge ${x.severity === "stalled" ? "is-danger" : "is-warn"}`,
                title: x.conversationId,
                onClick: () => void n.selectWatchdogSession(x.conversationId),
                children: [
                  q,
                  ": ",
                  Q,
                  " ",
                  Z(x.silentSec)
                ]
              },
              x.conversationId
            );
          })
        ] }),
        C && /* @__PURE__ */ a("div", { id: "wd-session-switcher", class: "wd-session-switcher", children: [
          /* @__PURE__ */ a("span", { children: i(e, "wdSessionsPrefix") }),
          R.map((x) => {
            const q = x.conversationId === h, Q = [x.workspaceLabel, x.convTitle].filter(Boolean).join(" · ") || x.conversationId.slice(0, 8), ee = x.contextTokens >= 1e3 ? ` · ${Math.round(x.contextTokens / 1e3)}k` : "", me = x.severity === "stalled" ? "is-danger" : x.severity === "suspect" ? "is-warn" : x.phase !== "IDLE" ? "is-info" : "";
            return /* @__PURE__ */ a(
              "button",
              {
                type: "button",
                class: `wd-session-pill ${me} ${q ? "is-current" : ""}`,
                "aria-current": q ? "true" : void 0,
                title: i(e, q ? "wdCurrentSessionTip" : "wdJumpTip", {
                  id: x.conversationId
                }),
                onClick: () => void n.selectWatchdogSession(x.conversationId),
                children: /* @__PURE__ */ a("span", { class: "truncate", children: [
                  Q,
                  ee
                ] })
              },
              x.conversationId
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
              _.envLocked && /* @__PURE__ */ a("span", { id: "rn-override-badge", class: "badge is-warn", children: i(e, "rnEnvLockedBadge") }),
              /* @__PURE__ */ a("span", { id: "rn-status-pill", class: w, children: G })
            ] })
          ] }),
          /* @__PURE__ */ a("div", { class: "rn-body", children: [
            /* @__PURE__ */ a("div", { class: "rn-row", children: [
              /* @__PURE__ */ a(
                "button",
                {
                  id: "rn-enable-btn",
                  type: "button",
                  class: `toggle-chip ${_.enabled ? "is-on" : ""}`,
                  "data-enabled": _.enabled ? "1" : "0",
                  "aria-pressed": _.enabled,
                  disabled: _.envLocked,
                  onClick: () => n.toggleRemoteNotifyEnabled(),
                  children: [
                    i(e, "rnEnableLabel"),
                    m,
                    i(e, _.enabled ? "stateOn" : "stateOff")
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
                    value: _.channel,
                    disabled: _.envLocked,
                    onChange: (x) => n.setRemoteNotifyChannel(
                      x.target.value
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
                    value: String(_.cooldownSec),
                    disabled: _.envLocked,
                    onInput: (x) => n.setRemoteNotifyCooldown(Number(x.target.value || 300))
                  }
                )
              ] })
            ] }),
            z && /* @__PURE__ */ a("div", { id: "rn-url-row", class: "rn-field-block", children: [
              /* @__PURE__ */ a("div", { class: "rn-field-head", children: [
                /* @__PURE__ */ a("label", { for: "rn-url-input", id: "rn-url-label", class: "rn-field-label", children: i(e, W === "bark" || W === "ntfy" ? "rnUrlServerLabel" : "rnUrlLabel") }),
                /* @__PURE__ */ a("span", { class: "rn-field-head-right", children: [
                  _.urlHint && /* @__PURE__ */ a("span", { id: "rn-url-hint", class: "rn-saved-hint", children: _.urlHint }),
                  _.urlHint && !_.envLocked && /* @__PURE__ */ a(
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
                    W === "bark" ? "rnUrlBarkPlaceholder" : W === "ntfy" ? "rnUrlNtfyPlaceholder" : "rnUrlPlaceholder"
                  ),
                  value: _.urlInput,
                  disabled: _.envLocked,
                  onInput: (x) => n.setRemoteNotifyField("urlInput", x.target.value)
                }
              )
            ] }),
            /* @__PURE__ */ a("div", { id: "rn-token-row", class: "rn-field-block", children: [
              /* @__PURE__ */ a("div", { class: "rn-field-head", children: [
                /* @__PURE__ */ a("label", { for: "rn-token-input", id: "rn-token-label", class: "rn-field-label", children: i(
                  e,
                  W === "telegram" ? "rnTokenBotLabel" : W === "bark" ? "rnTokenBarkLabel" : W === "ntfy" ? "rnTokenBearerLabel" : "rnTokenSecretLabel"
                ) }),
                /* @__PURE__ */ a("span", { class: "rn-field-head-right", children: [
                  _.hasToken && /* @__PURE__ */ a("span", { id: "rn-token-saved", class: "rn-saved-hint", children: i(e, "rnTokenSavedHint") }),
                  _.hasToken && !_.envLocked && /* @__PURE__ */ a(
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
                  value: _.tokenInput,
                  disabled: _.envLocked,
                  onInput: (x) => n.setRemoteNotifyField("tokenInput", x.target.value)
                }
              )
            ] }),
            J && /* @__PURE__ */ a("div", { id: "rn-target-row", class: "rn-field-block", children: [
              /* @__PURE__ */ a("div", { class: "rn-field-head", children: [
                /* @__PURE__ */ a("label", { for: "rn-target-input", id: "rn-target-label", class: "rn-field-label", children: i(e, W === "ntfy" ? "rnTargetTopicLabel" : "rnTargetChatLabel") }),
                _.targetHint && /* @__PURE__ */ a("span", { id: "rn-target-hint", class: "rn-saved-hint", children: _.targetHint })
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
                    W === "ntfy" ? "rnTargetTopicPlaceholder" : "rnTargetChatPlaceholder"
                  ),
                  value: _.targetInput,
                  disabled: _.envLocked,
                  onInput: (x) => n.setRemoteNotifyField("targetInput", x.target.value)
                }
              )
            ] }),
            /* @__PURE__ */ a("div", { class: "rn-field-block", children: [
              /* @__PURE__ */ a("span", { class: "rn-field-label", children: i(e, "rnEventsLabel") }),
              /* @__PURE__ */ a("div", { class: "chip-group", children: kt.map((x) => {
                const q = _.events.includes(x);
                return /* @__PURE__ */ a(
                  "button",
                  {
                    id: `rn-ev-${x}`,
                    type: "button",
                    class: `toggle-chip ${q ? "is-on" : ""}`,
                    "data-enabled": q ? "1" : "0",
                    "aria-pressed": q,
                    disabled: _.envLocked,
                    onClick: () => n.toggleRemoteNotifyEvent(x),
                    children: [
                      /* @__PURE__ */ a("span", { class: "toggle-chip-dot", "aria-hidden": "true" }),
                      /* @__PURE__ */ a("span", { children: i(e, ui[x]) })
                    ]
                  },
                  x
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
                  disabled: _.envLocked || _.saving,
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
                  disabled: _.testing,
                  onClick: () => void n.testRemoteNotify(),
                  children: i(e, _.testing ? "rnTestingBtn" : "rnTestBtn")
                }
              )
            ] }),
            _.statusMsg && /* @__PURE__ */ a(
              "div",
              {
                id: "rn-status-msg",
                class: `rn-status-msg ${_.statusKind === "ok" ? "is-ok" : _.statusKind === "err" ? "is-err" : ""}`,
                role: "status",
                children: _.statusMsg
              }
            ),
            /* @__PURE__ */ a("div", { class: "footnote", children: i(e, "rnPrivacyHint") })
          ] })
        ] })
      ]
    }
  );
}
const fi = [
  "kv-cache-card",
  "safety-audit-card",
  "watchdog-card",
  "savings-breakdown-card",
  "search-inspector-card",
  "exempt-accordion",
  "gates-health-accordion"
];
function mi({ store: t }) {
  const [n, e] = xt(() => t.getState());
  return Ne(() => (e(t.getState()), t.subscribe(() => {
    e(t.getState());
  })), [t]), Ne(() => {
    const o = (s) => {
      s.key === "Escape" && (t.setAppearanceMenuOpen(!1), t.setUpdateSourceMenuOpen(!1), t.setKeepaliveMenuOpen(!1));
    }, r = (s) => {
      const p = s.target;
      p && (p.closest("#appearance-menu-fold") || t.setAppearanceMenuOpen(!1), p.closest("#update-source-fold") || t.setUpdateSourceMenuOpen(!1), p.closest("#kv-keepalive-group") || t.setKeepaliveMenuOpen(!1));
    };
    return document.addEventListener("keydown", o), document.addEventListener("click", r), () => {
      document.removeEventListener("keydown", o), document.removeEventListener("click", r);
    };
  }, [t]), Ne(() => {
    if (typeof IntersectionObserver > "u") return;
    const o = new IntersectionObserver(
      (r) => {
        for (const s of r)
          if (s.isIntersecting && s.target.id) {
            t.setActiveSection(s.target.id);
            break;
          }
      },
      { rootMargin: "-20% 0px -65% 0px", threshold: 0.01 }
    );
    for (const r of fi) {
      const s = document.getElementById(r);
      s && o.observe(s);
    }
    return () => o.disconnect();
  }, [t]), /* @__PURE__ */ a("div", { class: "shell", children: [
    /* @__PURE__ */ a(ma, { state: n, store: t }),
    /* @__PURE__ */ a(li, { state: n, store: t }),
    /* @__PURE__ */ a("main", { class: "main-bands", children: [
      /* @__PURE__ */ a(Fa, { state: n, store: t }),
      /* @__PURE__ */ a(ri, { state: n, store: t }),
      /* @__PURE__ */ a(Ia, { state: n, store: t }),
      /* @__PURE__ */ a(hi, { state: n, store: t }),
      /* @__PURE__ */ a(Aa, { state: n }),
      /* @__PURE__ */ a(Oa, { state: n, store: t }),
      /* @__PURE__ */ a(ha, { state: n, store: t }),
      /* @__PURE__ */ a(va, { state: n, store: t })
    ] })
  ] });
}
function gi(t) {
  const n = new xn();
  window.apiFetch = n.raw.bind(n);
  const e = oi({ api: n });
  return Zn(/* @__PURE__ */ a(mi, { store: e }), t), e.start(), e;
}
if (typeof document < "u") {
  const t = document.getElementById("app");
  t && gi(t);
}
export {
  gi as mountDashboard
};
