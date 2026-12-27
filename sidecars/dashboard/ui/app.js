var ot, D, Fn, ge, Gt, Mn, In, vt, We, De, Pn, Ft, _t, xt, Ze = {}, Je = [], ra = /acit|ex(?:s|g|n|p|$)|rph|grid|ows|mnc|ntw|ine[ch]|zoo|^ord|itera/i, rt = Array.isArray;
function he(e, n) {
  for (var t in n) e[t] = n[t];
  return e;
}
function Mt(e) {
  e && e.parentNode && e.parentNode.removeChild(e);
}
function sa(e, n, t) {
  var o, r, s, c = {};
  for (s in n) s == "key" ? o = n[s] : s == "ref" ? r = n[s] : c[s] = n[s];
  if (arguments.length > 2 && (c.children = arguments.length > 3 ? ot.call(arguments, 2) : t), typeof e == "function" && e.defaultProps != null) for (s in e.defaultProps) c[s] === void 0 && (c[s] = e.defaultProps[s]);
  return ze(e, c, o, r, null);
}
function ze(e, n, t, o, r) {
  var s = { type: e, props: n, key: t, ref: o, __k: null, __: null, __b: 0, __e: null, __c: null, constructor: void 0, __v: r ?? ++Fn, __i: -1, __u: 0 };
  return r == null && D.vnode != null && D.vnode(s), s;
}
function ve(e) {
  return e.children;
}
function Ve(e, n) {
  this.props = e, this.context = n;
}
function Se(e, n) {
  if (n == null) return e.__ ? Se(e.__, e.__i + 1) : null;
  for (var t; n < e.__k.length; n++) if ((t = e.__k[n]) != null && t.__e != null) return t.__e;
  return typeof e.type == "function" ? Se(e) : null;
}
function la(e) {
  if (e.__P && e.__d) {
    var n = e.__v, t = n.__e, o = [], r = [], s = he({}, n);
    s.__v = n.__v + 1, D.vnode && D.vnode(s), It(e.__P, s, n, e.__n, e.__P.namespaceURI, 32 & n.__u ? [t] : null, o, t ?? Se(n), !!(32 & n.__u), r), s.__v = n.__v, s.__.__k[s.__i] = s, Dn(o, s, r), n.__e = n.__ = null, s.__e != t && An(s);
  }
}
function An(e) {
  if ((e = e.__) != null && e.__c != null) return e.__e = e.__c.base = null, e.__k.some(function(n) {
    if (n != null && n.__e != null) return e.__e = e.__c.base = n.__e;
  }), An(e);
}
function Wt(e) {
  (!e.__d && (e.__d = !0) && ge.push(e) && !Xe.__r++ || Gt != D.debounceRendering) && ((Gt = D.debounceRendering) || Mn)(Xe);
}
function Xe() {
  try {
    for (var e, n = 1; ge.length; ) ge.length > n && ge.sort(In), e = ge.shift(), n = ge.length, la(e);
  } finally {
    ge.length = Xe.__r = 0;
  }
}
function Rn(e, n, t, o, r, s, c, h, m, l, g) {
  var v, d, f, k, C, p, x = o && o.__k || Je, b = n.length;
  for (m = ca(t, n, x, m, b), v = 0; v < b; v++) (f = t.__k[v]) != null && (d = f.__i != -1 && x[f.__i] || Ze, f.__i = v, p = It(e, f, d, r, s, c, h, m, l, g), k = f.__e, f.ref && d.ref != f.ref && (d.ref && Pt(d.ref, null, f), g.push(f.ref, f.__c || k, f)), C == null && k != null && (C = k), 4 & f.__u ? (m = On(f, m, e), d.__e && (d.__e = null)) : typeof f.type == "function" && p !== void 0 ? m = p : k && (m = k.nextSibling), f.__u &= -7);
  return t.__e = C, m;
}
function ca(e, n, t, o, r) {
  var s, c, h, m, l, g = t.length, v = g, d = 0;
  for (e.__k = new Array(r), s = 0; s < r; s++) (c = n[s]) != null && typeof c != "boolean" && typeof c != "function" ? (typeof c == "string" || typeof c == "number" || typeof c == "bigint" || c.constructor == String ? c = e.__k[s] = ze(null, c, null, null, null) : rt(c) ? c = e.__k[s] = ze(ve, { children: c }, null, null, null) : c.constructor === void 0 && c.__b > 0 ? c = e.__k[s] = ze(c.type, c.props, c.key, c.ref ? c.ref : null, c.__v) : e.__k[s] = c, m = s + d, c.__ = e, c.__b = e.__b + 1, h = null, (l = c.__i = da(c, t, m, v)) != -1 && (v--, (h = t[l]) && (h.__u |= 2)), h == null || h.__v == null ? (l == -1 && (r > g ? d-- : r < g && d++), typeof c.type != "function" && (c.__u |= 4)) : l != m && (l == m - 1 ? d-- : l == m + 1 ? d++ : (l > m ? d-- : d++, c.__u |= 4))) : e.__k[s] = null;
  if (v) for (s = 0; s < g; s++) (h = t[s]) != null && (2 & h.__u) == 0 && (h.__e == o && (o = Se(h)), $n(h, h));
  return o;
}
function On(e, n, t) {
  var o, r;
  if (typeof e.type == "function") {
    for (o = e.__k, r = 0; o && r < o.length; r++) o[r] && (o[r].__ = e, n = On(o[r], n, t));
    return n;
  }
  e.__e != n && (n && e.type && !n.parentNode && (n = Se(e)), n = t.insertBefore(e.__e, n || null));
  do
    n = n && n.nextSibling;
  while (n != null && n.nodeType == 8);
  return n;
}
function da(e, n, t, o) {
  var r, s, c, h = e.key, m = e.type, l = n[t], g = l != null && (2 & l.__u) == 0;
  if (l === null && h == null || g && h == l.key && m == l.type) return t;
  if (o > (g ? 1 : 0)) {
    for (r = t - 1, s = t + 1; r >= 0 || s < n.length; ) if ((l = n[c = r >= 0 ? r-- : s++]) != null && (2 & l.__u) == 0 && h == l.key && m == l.type) return c;
  }
  return -1;
}
function zt(e, n, t) {
  n[0] == "-" ? e.setProperty(n, t ?? "") : e[n] = t == null ? "" : typeof t != "number" || ra.test(n) ? t : t + "px";
}
function Ge(e, n, t, o, r) {
  var s, c;
  e: if (n == "style") if (typeof t == "string") e.style.cssText = t;
  else {
    if (typeof o == "string" && (e.style.cssText = o = ""), o) for (n in o) t && n in t || zt(e.style, n, "");
    if (t) for (n in t) o && t[n] == o[n] || zt(e.style, n, t[n]);
  }
  else if (n[0] == "o" && n[1] == "n") s = n != (n = n.replace(Pn, "$1")), c = n.toLowerCase(), n = c in e || n == "onFocusOut" || n == "onFocusIn" ? c.slice(2) : n.slice(2), e.l || (e.l = {}), e.l[n + s] = t, t ? o ? t[De] = o[De] : (t[De] = Ft, e.addEventListener(n, s ? xt : _t, s)) : e.removeEventListener(n, s ? xt : _t, s);
  else {
    if (r == "http://www.w3.org/2000/svg") n = n.replace(/xlink(H|:h)/, "h").replace(/sName$/, "s");
    else if (n != "width" && n != "height" && n != "href" && n != "list" && n != "form" && n != "tabIndex" && n != "download" && n != "rowSpan" && n != "colSpan" && n != "role" && n != "popover" && n in e) try {
      e[n] = t ?? "";
      break e;
    } catch {
    }
    typeof t == "function" || (t == null || t === !1 && n[4] != "-" ? e.removeAttribute(n) : e.setAttribute(n, n == "popover" && t == 1 ? "" : t));
  }
}
function Vt(e) {
  return function(n) {
    if (this.l) {
      var t = this.l[n.type + e];
      if (n[We] == null) n[We] = Ft++;
      else if (n[We] < t[De]) return;
      return t(D.event ? D.event(n) : n);
    }
  };
}
function It(e, n, t, o, r, s, c, h, m, l) {
  var g, v, d, f, k, C, p, x, b, M, F, L, P, B, R, A, S = n.type;
  if (n.constructor !== void 0) return null;
  128 & t.__u && (m = !!(32 & t.__u), s = [h = n.__e = t.__e]), (g = D.__b) && g(n);
  e: if (typeof S == "function") {
    v = c.length;
    try {
      if (b = n.props, M = S.prototype && S.prototype.render, F = (g = S.contextType) && o[g.__c], L = g ? F ? F.props.value : g.__ : o, t.__c ? x = (d = n.__c = t.__c).__ = d.__E : (M ? n.__c = d = new S(b, L) : (n.__c = d = new Ve(b, L), d.constructor = S, d.render = pa), F && F.sub(d), d.state || (d.state = {}), d.__n = o, f = d.__d = !0, d.__h = [], d._sb = []), M && d.__s == null && (d.__s = d.state), M && S.getDerivedStateFromProps != null && (d.__s == d.state && (d.__s = he({}, d.__s)), he(d.__s, S.getDerivedStateFromProps(b, d.__s))), k = d.props, C = d.state, d.__v = n, f) M && S.getDerivedStateFromProps == null && d.componentWillMount != null && d.componentWillMount(), M && d.componentDidMount != null && d.__h.push(d.componentDidMount);
      else {
        if (M && S.getDerivedStateFromProps == null && b !== k && d.componentWillReceiveProps != null && d.componentWillReceiveProps(b, L), n.__v == t.__v || !d.__e && d.shouldComponentUpdate != null && d.shouldComponentUpdate(b, d.__s, L) === !1) {
          n.__v != t.__v && (d.props = b, d.state = d.__s, d.__d = !1), n.__e = t.__e, n.__k = t.__k, n.__k.some(function(_) {
            _ && (_.__ = n);
          }), Je.push.apply(d.__h, d._sb), d._sb = [], d.__h.length && c.push(d), h = Se(t);
          break e;
        }
        d.componentWillUpdate != null && d.componentWillUpdate(b, d.__s, L), M && d.componentDidUpdate != null && d.__h.push(function() {
          d.componentDidUpdate(k, C, p);
        });
      }
      if (d.context = L, d.props = b, d.__P = e, d.__e = !1, P = D.__r, B = 0, M) d.state = d.__s, d.__d = !1, P && P(n), g = d.render(d.props, d.state, d.context), Je.push.apply(d.__h, d._sb), d._sb = [];
      else do
        d.__d = !1, P && P(n), g = d.render(d.props, d.state, d.context), d.state = d.__s;
      while (d.__d && ++B < 25);
      d.state = d.__s, d.getChildContext != null && (o = he(he({}, o), d.getChildContext())), M && !f && d.getSnapshotBeforeUpdate != null && (p = d.getSnapshotBeforeUpdate(k, C)), R = g != null && g.type === ve && g.key == null ? Hn(g.props.children) : g, h = Rn(e, rt(R) ? R : [R], n, t, o, r, s, c, h, m, l), d.base = n.__e, n.__u &= -161, d.__h.length && c.push(d), x && (d.__E = d.__ = null);
    } catch (_) {
      if (c.length = v, n.__v = null, m || s != null) {
        if (_.then) {
          for (n.__u |= m ? 160 : 128; h && h.nodeType == 8 && h.nextSibling; ) h = h.nextSibling;
          s != null && (s[s.indexOf(h)] = null), n.__e = h;
        } else if (s != null) for (A = s.length; A--; ) Mt(s[A]);
      } else n.__e = t.__e;
      n.__k == null && (n.__k = t.__k || []), _.then || Nn(n), D.__e(_, n, t);
    }
  } else s == null && n.__v == t.__v ? (n.__k = t.__k, n.__e = t.__e) : h = n.__e = ua(t.__e, n, t, o, r, s, c, m, l);
  return (g = D.diffed) && g(n), 128 & n.__u ? void 0 : h;
}
function Nn(e) {
  e && (e.__c && (e.__c.__e = !0), e.__k && e.__k.some(Nn));
}
function Dn(e, n, t) {
  for (var o = 0; o < t.length; o++) Pt(t[o], t[++o], t[++o]);
  D.__c && D.__c(n, e), e.some(function(r) {
    try {
      e = r.__h, r.__h = [], e.some(function(s) {
        s.call(r);
      });
    } catch (s) {
      D.__e(s, r.__v);
    }
  });
}
function Hn(e) {
  return typeof e != "object" || e == null || e.__b > 0 ? e : rt(e) ? e.map(Hn) : e.constructor !== void 0 ? null : he({}, e);
}
function ua(e, n, t, o, r, s, c, h, m) {
  var l, g, v, d, f, k, C, p = t.props || Ze, x = n.props, b = n.type;
  if (b == "svg" ? r = "http://www.w3.org/2000/svg" : b == "math" ? r = "http://www.w3.org/1998/Math/MathML" : r || (r = "http://www.w3.org/1999/xhtml"), s != null) {
    for (l = 0; l < s.length; l++) if ((f = s[l]) && "setAttribute" in f == !!b && (b ? f.localName == b : f.nodeType == 3)) {
      e = f, s[l] = null;
      break;
    }
  }
  if (e == null) {
    if (b == null) return document.createTextNode(x);
    e = document.createElementNS(r, b, x.is && x), h && (D.__m && D.__m(n, s), h = !1), s = null;
  }
  if (b == null) p === x || h && e.data == x || (e.data = x);
  else {
    if (s = b == "textarea" && x.defaultValue != null ? null : s && ot.call(e.childNodes), !h && s != null) for (p = {}, l = 0; l < e.attributes.length; l++) p[(f = e.attributes[l]).name] = f.value;
    for (l in p) f = p[l], l == "dangerouslySetInnerHTML" ? v = f : l == "children" || l in x || l == "value" && "defaultValue" in x || l == "checked" && "defaultChecked" in x || Ge(e, l, null, f, r);
    for (l in x) f = x[l], l == "children" ? d = f : l == "dangerouslySetInnerHTML" ? g = f : l == "value" ? k = f : l == "checked" ? C = f : h && typeof f != "function" || p[l] === f || Ge(e, l, f, p[l], r);
    if (g) h || v && (g.__html == v.__html || g.__html == e.innerHTML) || (e.innerHTML = g.__html), n.__k = [];
    else if (v && (e.innerHTML = ""), Rn(n.type == "template" ? e.content : e, rt(d) ? d : [d], n, t, o, b == "foreignObject" ? "http://www.w3.org/1999/xhtml" : r, s, c, s ? s[0] : t.__k && Se(t, 0), h, m), s != null) for (l = s.length; l--; ) Mt(s[l]);
    h && b != "textarea" || (l = "value", b == "progress" && k == null ? e.removeAttribute("value") : k != null && (k !== e[l] || b == "progress" && !k || b == "option" && k != p[l]) && Ge(e, l, k, p[l], r), l = "checked", C != null && C != e[l] && Ge(e, l, C, p[l], r));
  }
  return e;
}
function Pt(e, n, t) {
  try {
    if (typeof e == "function") {
      var o = typeof e.__u == "function";
      o && e.__u(), o && n == null || (e.__u = e(n));
    } else e.current = n;
  } catch (r) {
    D.__e(r, t);
  }
}
function $n(e, n, t) {
  var o, r;
  if (D.unmount && D.unmount(e), (o = e.ref) && (o.current && o.current != e.__e || Pt(o, null, n)), (o = e.__c) != null) {
    if (o.componentWillUnmount) try {
      o.componentWillUnmount();
    } catch (s) {
      D.__e(s, n);
    }
    o.base = o.__P = o.__n = null;
  }
  if (o = e.__k) for (r = 0; r < o.length; r++) o[r] && $n(o[r], n, t || typeof e.type != "function");
  t || Mt(e.__e), e.__c = e.__ = e.__e = void 0;
}
function pa(e, n, t) {
  return this.constructor(e, t);
}
function ha(e, n, t) {
  var o, r, s, c;
  n == document && (n = document.documentElement), D.__ && D.__(e, n), r = (o = !1) ? null : n.__k, s = [], c = [], It(n, e = n.__k = sa(ve, null, [e]), r || Ze, Ze, n.namespaceURI, r ? null : n.firstChild ? ot.call(n.childNodes) : null, s, r ? r.__e : n.firstChild, o, c), Dn(s, e, c), e.props.children = null;
}
ot = Je.slice, D = { __e: function(e, n, t, o) {
  for (var r, s, c; n = n.__; ) if ((r = n.__c) && !r.__) try {
    if ((s = r.constructor) && s.getDerivedStateFromError != null && (r.setState(s.getDerivedStateFromError(e)), c = r.__d), r.componentDidCatch != null && (r.componentDidCatch(e, o || {}), c = r.__d), c) return r.__E = r;
  } catch (h) {
    e = h;
  }
  throw e;
} }, Fn = 0, Ve.prototype.setState = function(e, n) {
  var t;
  t = this.__s != null && this.__s != this.state ? this.__s : this.__s = he({}, this.state), typeof e == "function" && (e = e(he({}, t), this.props)), e && he(t, e), e != null && this.__v && (n && this._sb.push(n), Wt(this));
}, Ve.prototype.forceUpdate = function(e) {
  this.__v && (this.__e = !0, e && this.__h.push(e), Wt(this));
}, Ve.prototype.render = ve, ge = [], Mn = typeof Promise == "function" ? Promise.prototype.then.bind(Promise.resolve()) : setTimeout, In = function(e, n) {
  return e.__v.__b - n.__v.__b;
}, Xe.__r = 0, vt = Math.random().toString(8), We = "__d" + vt, De = "__a" + vt, Pn = /(PointerCapture)$|Capture$/i, Ft = 0, _t = Vt(!1), xt = Vt(!0);
var fa = 0;
function a(e, n, t, o, r, s) {
  n || (n = {});
  var c, h, m = n;
  if ("ref" in m) for (h in m = {}, n) h == "ref" ? c = n[h] : m[h] = n[h];
  var l = { type: e, props: m, key: t, ref: c, __k: null, __: null, __b: 0, __e: null, __c: null, constructor: void 0, __v: --fa, __i: -1, __u: 0, __source: r, __self: s };
  if (typeof e == "function" && (c = e.defaultProps)) for (h in c) m[h] === void 0 && (m[h] = c[h]);
  return D.vnode && D.vnode(l), l;
}
class jt extends Error {
  constructor(n, t, o, r) {
    super(o), this.name = "ApiClientError", this.status = n, this.path = t, this.body = r;
  }
}
class Kn {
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
  async raw(n, t = {}) {
    const o = new Headers(t.headers ?? {}), r = this.getSidecarToken(), s = this.getCsrfToken();
    r && !o.has("X-Sidecar-Token") && o.set("X-Sidecar-Token", r), s && !o.has("X-Agy-Dart-Token") && o.set("X-Agy-Dart-Token", s);
    const c = (t.method ?? "GET").toUpperCase();
    let h = t.body;
    c === "POST" && (o.has("Content-Type") || o.set("Content-Type", "application/json"), h === void 0 && (h = "{}"));
    const m = { ...t, method: c, headers: o };
    h !== void 0 && (m.body = h);
    const l = this.getSidecarFetch();
    return l ? l(n, m) : this.getFetchImpl()(n, m);
  }
  async request(n, t, o = {}) {
    const r = await this.raw(n, {
      ...o,
      method: "POST",
      body: JSON.stringify(t ?? {})
    }), s = await r.text();
    let c;
    if (s)
      try {
        c = JSON.parse(s);
      } catch {
        if (r.ok)
          throw new jt(r.status, n, `Invalid JSON response for ${n}`, s);
        c = void 0;
      }
    if (!r.ok) {
      const h = c, m = h && typeof h.error == "string" && h.error || `HTTP ${r.status} for ${n}`;
      throw new jt(r.status, n, m, c ?? s);
    }
    return c;
  }
  connectIslandStream(n, t = {}) {
    let o = !1, r = null, s = null, c = null, h = 1e3;
    const m = () => {
      if (r !== null && (clearTimeout(r), r = null), s !== null && (clearTimeout(s), s = null), c) {
        try {
          c.abort();
        } catch {
        }
        c = null;
      }
    }, l = () => {
      if (o) return;
      n.onTransportChange?.("polling");
      const f = async () => {
        if (!o)
          try {
            const k = await this.request("/api/island-state", t);
            o || n.onSnapshot(k);
          } catch (k) {
            o || n.onError?.(k);
          } finally {
            o || (r = setTimeout(() => {
              f();
            }, this.pollIntervalMs));
          }
      };
      f();
    }, g = () => {
      if (o) return;
      const f = h;
      h = Math.min(1e4, Math.round(h * 1.8)), s = setTimeout(() => {
        s = null, o || d();
      }, f);
    }, v = () => {
      const f = new URLSearchParams();
      t.conversationId && f.set("conversationId", t.conversationId), t.sessionId && f.set("sessionId", t.sessionId), t.scope && f.set("scope", t.scope), t.autoFollow !== void 0 && t.autoFollow !== null && f.set("autoFollow", String(t.autoFollow));
      const k = f.toString();
      return k ? `/api/island-stream?${k}` : "/api/island-stream";
    }, d = async () => {
      if (o) return;
      if (this.detectMode() === "sidecar-app") {
        l();
        return;
      }
      const f = typeof AbortController == "function" ? new AbortController() : null;
      c = f;
      try {
        const k = new Headers({ Accept: "text/event-stream" }), C = this.getCsrfToken(), p = this.getSidecarToken();
        C && k.set("X-Agy-Dart-Token", C), p && k.set("X-Sidecar-Token", p);
        const x = await this.getFetchImpl()(v(), {
          method: "GET",
          headers: k,
          signal: f?.signal
        });
        if (x.status === 404 || x.status === 405) {
          l();
          return;
        }
        if (!x.ok || !x.body || typeof x.body.getReader != "function") {
          g();
          return;
        }
        n.onTransportChange?.("sse"), h = 1e3;
        const b = x.body.getReader(), M = new TextDecoder();
        let F = "";
        for (; !o; ) {
          const { done: L, value: P } = await b.read();
          if (L) break;
          if (!P) continue;
          F += M.decode(P, { stream: !0 });
          const B = F.split(/\r?\n/);
          F = B.pop() ?? "";
          for (const R of B) {
            if (!R.startsWith("data:")) continue;
            const A = R.slice(5).trim();
            if (A)
              try {
                const S = JSON.parse(A);
                n.onSnapshot(S);
              } catch (S) {
                n.onError?.(S);
              }
          }
        }
        o || g();
      } catch (k) {
        o || (n.onError?.(k), g());
      } finally {
        c === f && (c = null);
      }
    };
    return d(), {
      stop: () => {
        o = !0, m();
      }
    };
  }
}
var He, q, yt, Qt, et = 0, Un = [], z = D, Yt = z.__b, Zt = z.__r, Jt = z.diffed, Xt = z.__c, en = z.unmount, tn = z.__;
function At(e, n) {
  z.__h && z.__h(q, e, et || n), et = 0;
  var t = q.__H || (q.__H = { __: [], __h: [] });
  return e >= t.__.length && t.__.push({}), t.__[e];
}
function Rt(e) {
  return et = 1, ma(Gn, e);
}
function ma(e, n, t) {
  var o = At(He++, 2);
  if (o.t = e, !o.__c && (o.__ = [Gn(void 0, n), function(h) {
    var m = o.__N ? o.__N[0] : o.__[0], l = o.t(m, h);
    m !== l && (o.__N = [l, o.__[1]], o.__c.setState({}));
  }], o.__c = q, !q.__f)) {
    var r = function(h, m, l) {
      if (!o.__c.__H) return !0;
      var g = !1, v = o.__c.props !== h;
      if (o.__c.__H.__.some(function(f) {
        if (f.__N) {
          g = !0;
          var k = f.__[0];
          f.__ = f.__N, f.__N = void 0, k !== f.__[0] && (v = !0);
        }
      }), s) {
        var d = s.call(this, h, m, l);
        return g ? d || v : d;
      }
      return !g || v;
    };
    q.__f = !0;
    var s = q.shouldComponentUpdate, c = q.componentWillUpdate;
    q.componentWillUpdate = function(h, m, l) {
      if (this.__e) {
        var g = s;
        s = void 0, r(h, m, l), s = g;
      }
      c && c.call(this, h, m, l);
    }, q.shouldComponentUpdate = r;
  }
  return o.__N || o.__;
}
function je(e, n) {
  var t = At(He++, 3);
  !z.__s && qn(t.__H, n) && (t.__ = e, t.u = n, q.__H.__h.push(t));
}
function ga(e) {
  return et = 5, va(function() {
    return { current: e };
  }, []);
}
function va(e, n) {
  var t = At(He++, 7);
  return qn(t.__H, n) && (t.__ = e(), t.__H = n, t.__h = e), t.__;
}
function ya() {
  for (var e; e = Un.shift(); ) {
    var n = e.__H;
    if (e.__P && n) try {
      n.__h.some(Qe), n.__h.some(Et), n.__h = [];
    } catch (t) {
      n.__h = [], z.__e(t, e.__v);
    }
  }
}
z.__b = function(e) {
  q = null, Yt && Yt(e);
}, z.__ = function(e, n) {
  e && n.__k && n.__k.__m && (e.__m = n.__k.__m), tn && tn(e, n);
}, z.__r = function(e) {
  Zt && Zt(e), He = 0;
  var n = (q = e.__c).__H;
  n && (yt === q ? (n.__h = [], q.__h = [], n.__.some(function(t) {
    t.__N && (t.__ = t.__N), t.u = t.__N = void 0;
  })) : (n.__h.some(Qe), n.__h.some(Et), n.__h = [], He = 0)), yt = q;
}, z.diffed = function(e) {
  Jt && Jt(e);
  var n = e.__c;
  n && n.__H && (n.__H.__h.length && (Un.push(n) !== 1 && Qt === z.requestAnimationFrame || ((Qt = z.requestAnimationFrame) || ka)(ya)), n.__H.__.some(function(t) {
    t.u && (t.__H = t.u, t.u = void 0);
  })), yt = q = null;
}, z.__c = function(e, n) {
  n.some(function(t) {
    try {
      t.__h.some(Qe), t.__h = t.__h.filter(function(o) {
        return !o.__ || Et(o);
      });
    } catch (o) {
      n.some(function(r) {
        r.__h && (r.__h = []);
      }), n = [], z.__e(o, t.__v);
    }
  }), Xt && Xt(e, n);
}, z.unmount = function(e) {
  en && en(e);
  var n, t = e.__c;
  t && t.__H && (t.__H.__.some(function(o) {
    try {
      Qe(o);
    } catch (r) {
      n = r;
    }
  }), t.__H = void 0, n && z.__e(n, t.__v));
};
var nn = typeof requestAnimationFrame == "function";
function ka(e) {
  var n, t = function() {
    clearTimeout(o), nn && cancelAnimationFrame(n), setTimeout(e);
  }, o = setTimeout(t, 35);
  nn && (n = requestAnimationFrame(t));
}
function Qe(e) {
  var n = q, t = e.__c;
  typeof t == "function" && (e.__c = void 0, t()), q = n;
}
function Et(e) {
  var n = q;
  e.__c = e.__(), q = n;
}
function qn(e, n) {
  return !e || e.length !== n.length || n.some(function(t, o) {
    return t !== e[o];
  });
}
function Gn(e, n) {
  return typeof n == "function" ? n(e) : n;
}
const ba = [".png", ".jpg", ".jpeg", ".gif", ".webp", ".svg", ".bmp", ".ico", ".tiff", ".psd"], wa = [".pdf", ".docx", ".doc", ".xlsx", ".xls", ".pptx", ".ppt", ".odt", ".rtf"], Ta = [".js", ".mjs", ".cjs", ".ts", ".tsx", ".jsx", ".py", ".rs", ".go", ".java", ".c", ".cpp", ".h", ".cs", ".html", ".css", ".yaml", ".yml", ".sh", ".ps1"], Ca = [".blend", ".fbx", ".obj", ".gltf", ".glb", ".stl", ".dae", ".3ds", ".step", ".iges"], Sa = [".mp3", ".wav", ".ogg", ".flac", ".aac", ".m4a", ".wma", ".midi"], _a = [".mp4", ".mov", ".avi", ".mkv", ".webm", ".flv", ".wmv", ".m4v"], xa = [".zip", ".tar", ".gz", ".7z", ".rar", ".wasm"], Te = {
  images: ba,
  documents: wa,
  code: Ta,
  models3d: Ca,
  music: Sa,
  video: _a,
  archives: xa
}, Ea = {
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
  moreChunks: "Load more",
  sourceChanged: "Source changed. Reopen it to continue.",
  purgeUnbound: "Choose a conversation before clearing data.",
  confirmPurge: "{target}? This permanently removes the associated indexes, read history, statistics and recovery checkpoints.",
  autoUpdateUnavailable: "Automatic installation is unavailable for this version. Manual checks are available.",
  autoUpdatePaused: "Unavailable",
  chunkLabel: "Chunk {i}/{total}",
  recentSourcesTitle: "Recent Indexed Sources & Interceptions",
  purgeConvBtn: "Clear Conversation",
  purgeConvTip: "Clear indexed sources and events for current conversation",
  purgeAppBtn: "Clear since startup",
  purgeAppTip: "Clear data from all conversations since app startup, including entire recovery checkpoints updated during that time",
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
}, Ba = {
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
  moreChunks: "继续加载",
  sourceChanged: "来源已变化，请重新打开。",
  purgeUnbound: "请先选择要清理的对话。",
  confirmPurge: "确定要{target}吗？相关索引、读取历史、统计和恢复检查点会被删除，无法撤销。",
  autoUpdateUnavailable: "此版本暂不自动安装更新，可手动检查。",
  autoUpdatePaused: "不可用",
  chunkLabel: "分块 {i}/{total}",
  recentSourcesTitle: "最近索引来源与拦截记录",
  purgeConvBtn: "清空当前对话",
  purgeConvTip: "清空当前对话的索引来源与统计事件",
  purgeAppBtn: "清理本次启动以来的数据",
  purgeAppTip: "清理本次应用启动以来所有对话的数据，包括期间更新过的整个恢复检查点",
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
}, Wn = "agy-dart-ui-lang", kt = {
  en: Ea,
  zh: Ba
};
function an(e) {
  const n = String(e ?? "").trim().toLowerCase();
  return n === "zh" || n === "en" ? n : null;
}
function La(e = {}) {
  try {
    const n = e.search ?? (typeof window < "u" ? window.location?.search ?? "" : ""), t = new URLSearchParams(n), o = an(t.get("lang"));
    if (o) return o;
  } catch {
  }
  try {
    const n = e.storage !== void 0 ? e.storage : typeof localStorage < "u" ? localStorage : null;
    if (n) {
      const t = an(n.getItem(Wn));
      if (t) return t;
    }
  } catch {
  }
  try {
    if ((e.navigatorLanguage ?? (typeof navigator < "u" ? navigator.language ?? "" : "")).trim().toLowerCase().startsWith("zh"))
      return "zh";
  } catch {
  }
  return "en";
}
function Fa(e, n = typeof localStorage < "u" ? localStorage : null) {
  try {
    n?.setItem(Wn, e);
  } catch {
  }
}
function Ma(e, n) {
  if (!n) return e;
  let t = e;
  for (const [o, r] of Object.entries(n))
    t = t.split(`{${o}}`).join(String(r ?? ""));
  return t;
}
function i(e, n, t) {
  const r = (kt[e] ?? kt.en)[n] ?? kt.en[n] ?? n;
  return Ma(r, t);
}
function Z(e) {
  const n = Number(e || 0);
  return !Number.isFinite(n) || n <= 0 ? "0 B" : n < 1024 ? `${n} B` : n < 1024 * 1024 ? `${(n / 1024).toFixed(1)} KB` : `${(n / (1024 * 1024)).toFixed(2)} MB`;
}
function te(e) {
  const n = Math.max(0, Math.round(Number(e || 0)));
  if (n < 60) return `${n}s`;
  const t = Math.floor(n / 60), o = n % 60;
  return o === 0 ? `${t}m` : `${t}m${o}s`;
}
function ae(e) {
  const n = Math.max(0, Math.round(Number(e || 0)));
  return n >= 1e3 ? `${Math.round(n / 1e3)}k` : String(n);
}
function Ia(e = typeof document < "u" ? document : null) {
  const n = e?.querySelector('meta[name="agy-dart-version"]')?.getAttribute("content")?.trim() ?? "";
  return !n || n === "__AGY_DART_VERSION__" ? "--" : n.startsWith("v") ? n : `v${n}`;
}
function Pa(e, n, t = Date.now()) {
  if (!e || e <= 0) return i(n, "quotaJustNow");
  const o = Math.max(0, Math.floor((t - e) / 1e3));
  if (o < 60) return i(n, "quotaJustNow");
  const r = Math.floor(o / 60);
  return r < 60 ? i(n, "quotaMinsAgo", { m: r }) : i(n, "quotaHoursAgo", { h: Math.floor(r / 60) });
}
function tt(e, n, t, o = Date.now()) {
  if (!e || e <= 0)
    return n >= 100 ? i(t, "quotaFullShort") : "--";
  const r = e - o;
  if (r <= 0) return i(t, "quotaResetSoon");
  const s = Math.ceil(r / 6e4);
  if (s < 60) return `${s}m`;
  const c = Math.floor(s / 60), h = s % 60;
  if (c < 24) return h > 0 ? `${c}h${h}m` : `${c}h`;
  const m = Math.floor(c / 24), l = c % 24;
  return l > 0 ? `${m}d${l}h` : `${m}d`;
}
async function Aa(e, n = typeof document < "u" ? document : null) {
  if (!e) return !1;
  if (typeof navigator < "u" && navigator.clipboard && typeof navigator.clipboard.writeText == "function")
    try {
      return await navigator.clipboard.writeText(e), !0;
    } catch {
    }
  if (n && n.body && typeof n.createElement == "function") {
    const t = n.createElement("textarea");
    t.value = e, t.setAttribute("readonly", ""), t.style.position = "fixed", t.style.top = "-9999px", t.style.left = "-9999px", n.body.appendChild(t), t.focus(), t.select();
    try {
      return !!n.execCommand("copy");
    } catch {
      return !1;
    } finally {
      n.body.removeChild(t);
    }
  }
  return !1;
}
const on = [
  {
    id: "images",
    labelKey: "catImages",
    extensions: Te.images
  },
  {
    id: "documents",
    labelKey: "catDocuments",
    extensions: Te.documents
  },
  {
    id: "code",
    labelKey: "catCode",
    extensions: Te.code
  },
  {
    id: "models3d",
    labelKey: "catModels3d",
    extensions: Te.models3d
  },
  {
    id: "music",
    labelKey: "catMusic",
    extensions: Te.music
  },
  {
    id: "video",
    labelKey: "catVideo",
    extensions: Te.video
  },
  {
    id: "archives",
    labelKey: "catArchives",
    extensions: Te.archives
  }
], Ra = /* @__PURE__ */ new Set([2048, 4096, 8192, 16384, 32768, 46080, 65536, 0]);
function Oa({ state: e, store: n }) {
  const { locale: t } = e, [o, r] = Rt(""), s = e.island?.windowTokens ?? e.cacheDiag?.modelProfile?.windowTokens ?? 2e5, c = Math.max(1, Math.round(s / 1e3)), h = Math.round(s * e.warmMinCtxPct / 100 / 1e3), m = e.warmMinCtxPct <= 0 ? i(t, "kaMinCtxNoMin") : `≈${h}k/${c}k`, l = e.scope === "lifetime" ? i(t, "cutoffLifetimeLabel") : e.scope === "app" ? i(t, "cutoffAppLabel") : i(t, "cutoffConvLabel"), g = e.scope === "app" ? i(t, "scopeApp") : e.scope === "lifetime" ? i(t, "scopeLifetime") : i(t, "scopeConv"), v = !Ra.has(e.cutoffBytes), d = async () => {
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
            /* @__PURE__ */ a("h2", { class: "card-title", children: i(t, "exemptTitle") }),
            /* @__PURE__ */ a("span", { class: "muted-note", children: i(t, "exemptSub") })
          ] }),
          /* @__PURE__ */ a("span", { class: "accordion-right", children: [
            /* @__PURE__ */ a("span", { id: "category-summary", class: "mono muted-note", children: i(t, "catSummary", {
              active: e.activeCategories.length,
              total: on.length
            }) }),
            /* @__PURE__ */ a("span", { id: "custom-count", class: "mono muted-note", children: i(t, "customCount", { n: e.customExtensions.length }) })
          ] })
        ] }),
        /* @__PURE__ */ a("div", { class: "accordion-body", children: [
          /* @__PURE__ */ a("div", { class: "card-head", children: [
            /* @__PURE__ */ a("span", { class: "muted-note", title: i(t, "attachExemptTip"), children: i(t, "attachExemptText") }),
            /* @__PURE__ */ a("div", { class: "card-actions", children: [
              /* @__PURE__ */ a("div", { id: "ka-min-ctx-control", class: "cutoff-control", title: i(t, "kaMinCtxTip"), children: [
                /* @__PURE__ */ a("span", { id: "ka-min-ctx-label", children: i(t, "kaMinCtxLabel") }),
                /* @__PURE__ */ a(
                  "input",
                  {
                    id: "ka-min-ctx-pct-input",
                    type: "number",
                    min: 0,
                    max: 100,
                    step: 1,
                    class: "cutoff-num-input",
                    value: String(e.warmMinCtxPct),
                    onWheel: (f) => {
                      document.activeElement === f.currentTarget && f.currentTarget.blur();
                    },
                    onChange: (f) => n.setWarmMinCtxPct(Number(f.target.value || 0))
                  }
                ),
                /* @__PURE__ */ a("span", { class: "mono muted-note", children: "%" }),
                /* @__PURE__ */ a("span", { id: "ka-min-ctx-k-hint", class: "mono muted-note", children: m })
              ] }),
              /* @__PURE__ */ a("div", { class: "cutoff-control", children: [
                /* @__PURE__ */ a("span", { id: "cutoff-scope-label", children: l }),
                /* @__PURE__ */ a(
                  "select",
                  {
                    id: "cutoff-select",
                    class: "cutoff-select",
                    value: String(e.cutoffBytes),
                    onChange: (f) => void n.setCutoffBytes(Number(f.target.value || 0)),
                    children: [
                      /* @__PURE__ */ a("option", { value: "2048", children: "2 KB" }),
                      /* @__PURE__ */ a("option", { value: "4096", children: "4 KB" }),
                      /* @__PURE__ */ a("option", { value: "8192", children: "8 KB" }),
                      /* @__PURE__ */ a("option", { value: "16384", children: "16 KB" }),
                      /* @__PURE__ */ a("option", { value: "32768", children: "32 KB" }),
                      /* @__PURE__ */ a("option", { id: "cutoff-host-opt", value: "46080", children: i(t, "cutoffHostCap") }),
                      /* @__PURE__ */ a("option", { value: "65536", children: "64 KB" }),
                      /* @__PURE__ */ a("option", { id: "cutoff-none-opt", value: "0", children: i(t, "cutoffNone") }),
                      v && /* @__PURE__ */ a("option", { "data-custom-cutoff": "1", value: String(e.cutoffBytes), children: i(t, "cutoffCustomFmt", { size: Z(e.cutoffBytes) }) })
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
                  title: i(t, "resetDefaultsTip"),
                  onClick: () => void n.resetExemptions(),
                  children: i(t, "resetDefaultsBtn")
                }
              )
            ] })
          ] }),
          /* @__PURE__ */ a("div", { class: "rn-field-label", children: i(t, "fileCategoriesLabel") }),
          /* @__PURE__ */ a("div", { class: "footnote", children: i(t, "categoryProtectHint") }),
          /* @__PURE__ */ a("div", { id: "category-toggles", class: "chip-group", children: on.map((f) => {
            const k = e.activeCategories.includes(f.id), C = i(t, f.labelKey), p = f.extensions.slice(0, 6).join(", ") + (f.extensions.length > 6 ? ", ..." : ""), x = i(t, "catTip", {
              name: C,
              count: f.extensions.length,
              sample: p,
              action: i(t, k ? "actionDisable" : "actionEnable")
            });
            return /* @__PURE__ */ a(
              "button",
              {
                type: "button",
                "data-cat": f.id,
                class: `toggle-chip ${k ? "is-on" : ""}`,
                "aria-pressed": k,
                title: x,
                onClick: () => void n.toggleExemptCategory(f.id),
                children: [
                  /* @__PURE__ */ a("span", { class: "toggle-chip-dot", "aria-hidden": "true" }),
                  /* @__PURE__ */ a("span", { children: C })
                ]
              },
              f.id
            );
          }) }),
          /* @__PURE__ */ a("div", { class: "rn-field-block", children: [
            /* @__PURE__ */ a("div", { class: "rn-field-label", children: i(t, "customTypesLabel") }),
            /* @__PURE__ */ a("div", { id: "exempt-tags", class: "chip-group", children: e.customExtensions.length === 0 ? /* @__PURE__ */ a("span", { class: "muted-note", children: i(t, "noCustomExt") }) : e.customExtensions.map((f) => /* @__PURE__ */ a("span", { class: "ext-chip", children: [
              /* @__PURE__ */ a("span", { children: f }),
              /* @__PURE__ */ a(
                "button",
                {
                  type: "button",
                  "data-ext": f,
                  class: "ext-remove",
                  title: i(t, "removeCustomTip"),
                  onClick: () => void n.removeCustomExemption(f),
                  children: "×"
                }
              )
            ] }, f)) }),
            /* @__PURE__ */ a("div", { class: "input-row", children: [
              /* @__PURE__ */ a(
                "input",
                {
                  id: "new-exempt-input",
                  type: "text",
                  class: "text-input",
                  placeholder: i(t, "customExtPlaceholder"),
                  value: o,
                  onInput: (f) => r(f.target.value),
                  onKeyDown: (f) => {
                    f.key === "Enter" && !f.isComposing && d();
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
                  children: i(t, "addBtn")
                }
              )
            ] }),
            e.exemptError && /* @__PURE__ */ a("div", { class: "muted-note val-danger", children: e.exemptError })
          ] }),
          /* @__PURE__ */ a("div", { id: "exempt-scope-explain", class: "footnote", children: [
            i(t, "exemptScopeExplainPrefix"),
            " ",
            /* @__PURE__ */ a("strong", { id: "exempt-scope-note", children: g }),
            " ",
            i(t, "exemptScopeExplainSuffix")
          ] })
        ] })
      ]
    }
  );
}
function Re(e) {
  if (e == null || typeof e == "boolean") return NaN;
  if (typeof e == "string" && e.trim() === "") return NaN;
  const n = Number(e);
  return Number.isFinite(n) ? n : NaN;
}
function Na(e, n, t) {
  const o = !!e?.hasUsage, r = Re(e?.contextPct), s = Re(e?.contextTokens), c = Re(e?.windowTokens), h = Re(n?.modelProfile?.windowTokens), m = Number.isFinite(c) && c > 0 ? c : Number.isFinite(h) && h > 0 ? h : 2e5, l = Number.isFinite(s) && s >= 0 && m > 0 ? s / m * 100 : NaN, g = Number.isFinite(r) ? r : l, v = !!(o && Number.isFinite(g)), d = v ? Math.max(0, Math.min(100, g)) : 0, f = Math.round(d), k = (e?.watermark ?? "ok").toLowerCase(), C = k === "critical" || d >= 85 ? "critical" : k === "warn" || k === "high" || d >= 65 ? "warn" : "ok", p = !!e?.isBusy, b = o && (!Number.isFinite(s) || s >= 4e3) ? Re(e?.ttlRemainingSec) : NaN, M = p ? i(t, "islandCapsuleBusy") : Number.isFinite(b) && b === 0 ? i(t, "islandCapsuleExpired") : Number.isFinite(b) && b > 0 ? te(b) : i(t, "islandCapsuleReady");
  return { hasPct: v, clampedPct: d, displayPct: f, level: C, busy: p, ttlLabel: M };
}
function Da({ state: e, store: n }) {
  if (!e.isFramelessIsland)
    return null;
  const { locale: t } = e, o = e.island, { hasPct: r, clampedPct: s, displayPct: c, level: h, busy: m, ttlLabel: l } = Na(
    o,
    e.cacheDiag,
    t
  ), g = o?.activeConversationTitle?.trim() || "agy-dart";
  return /* @__PURE__ */ a(ve, { children: [
    /* @__PURE__ */ a(
      "div",
      {
        id: "island-capsule-bar",
        class: "island-capsule-bar",
        role: "button",
        tabIndex: 0,
        title: i(t, "islandCapsuleTip"),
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
              class: `island-capsule-dot ${m ? "is-busy" : ""}`,
              "data-level": h,
              "aria-hidden": "true"
            }
          ),
          /* @__PURE__ */ a("span", { id: "island-capsule-pct", class: "island-capsule-pct mono", children: r ? `${c}%` : "--%" }),
          /* @__PURE__ */ a("span", { class: "island-capsule-track", "aria-hidden": "true", children: /* @__PURE__ */ a(
            "span",
            {
              id: "island-capsule-fill",
              class: "island-capsule-fill",
              "data-level": h,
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
          title: i(t, "islandDragTip"),
          onMouseDown: (v) => {
            v.button === 0 && n.handleFramelessDragMouseDown(v.detail);
          },
          onDblClick: () => n.toggleFramelessLock(),
          children: [
            /* @__PURE__ */ a(
              "span",
              {
                id: "island-strip-dot",
                class: `island-capsule-dot ${m ? "is-busy" : ""}`,
                "data-level": h,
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
            title: i(t, "islandCollapseTip"),
            "aria-label": i(t, "islandCollapseTip"),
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
            "data-active": e.islandLocked ? "1" : "0",
            "aria-pressed": e.islandLocked,
            title: i(t, e.islandLocked ? "islandLockOnTip" : "islandLockOffTip"),
            "aria-label": i(t, e.islandLocked ? "islandLockOnTip" : "islandLockOffTip"),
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
            "data-active": e.popoutPinned ? "1" : "0",
            "aria-pressed": e.popoutPinned,
            title: i(t, e.popoutPinned ? "popoutPinOnTip" : "popoutPinOffTip"),
            "aria-label": i(t, e.popoutPinned ? "popoutPinOnTip" : "popoutPinOffTip"),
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
            "data-active": e.islandHostOnly ? "1" : "0",
            "aria-pressed": e.islandHostOnly,
            title: i(t, e.islandHostOnly ? "islandHostOnlyOnTip" : "islandHostOnlyOffTip"),
            "aria-label": i(t, e.islandHostOnly ? "islandHostOnlyOnTip" : "islandHostOnlyOffTip"),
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
            "data-active": e.popoutShowQuota ? "1" : "0",
            "aria-pressed": e.popoutShowQuota,
            title: i(t, e.popoutShowQuota ? "islandQuotaOnTip" : "islandQuotaOffTip"),
            "aria-label": i(t, e.popoutShowQuota ? "islandQuotaOnTip" : "islandQuotaOffTip"),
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
            "data-active": e.islandAutoLaunch ? "1" : "0",
            "aria-pressed": e.islandAutoLaunch,
            title: i(t, e.islandAutoLaunch ? "islandAutoLaunchOnTip" : "islandAutoLaunchOffTip"),
            "aria-label": i(t, e.islandAutoLaunch ? "islandAutoLaunchOnTip" : "islandAutoLaunchOffTip"),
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
            title: i(t, "islandCloseTip"),
            "aria-label": i(t, "islandCloseTip"),
            onClick: () => n.closeFramelessIsland(),
            children: /* @__PURE__ */ a("svg", { fill: "none", viewBox: "0 0 24 24", stroke: "currentColor", "stroke-width": "2.2", "aria-hidden": "true", children: /* @__PURE__ */ a("path", { "stroke-linecap": "round", d: "M6 6l12 12M18 6L6 18" }) })
          }
        )
      ] })
    ] })
  ] });
}
function Ha(e) {
  return e <= 0 ? 0 : Math.min(800, Math.max(50, Math.round(e / 40)));
}
function $a({ state: e, store: n }) {
  const { locale: t } = e, o = !!e.doctor?.ok && e.doctor?.doctor?.integrity === "ok", r = t === "zh" ? "：" : ": ", s = e.doctor?.doctor?.health, c = (s?.dbSizeBytes ?? 0) + (s?.walSizeBytes ?? 0), h = Number(s?.reclaimableBytes ?? 0), m = Number(s?.reclaimablePct ?? 0), l = h > 0 && (h >= 65536 || m >= 10), g = e.stats?.stats?.breakdown, v = g?.cliFilters ?? 0, d = g?.dedups ?? 0, f = e.cutoffBytes === 0 ? i(t, "gateReadDisabled") : i(t, "gateReadEnabled", {
    size: Z(e.cutoffBytes),
    lines: Ha(e.cutoffBytes),
    noise: "16 KB",
    review: "128 KB"
  }), k = e.maintenanceStatus === "running" ? i(t, "vacuumingBtn") : e.maintenanceStatus === "deferred" ? i(t, "vacuumDeferredBtn") : e.maintenanceStatus === "ok" ? e.maintenanceReclaimedBytes > 0 ? i(t, "vacuumFreedBtn", { size: Z(e.maintenanceReclaimedBytes) }) : i(t, "vacuumOkBtn") : i(t, "vacuumBtn");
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
            /* @__PURE__ */ a("h2", { class: "card-title", children: i(t, "gatesHealthTitle") })
          ] }),
          /* @__PURE__ */ a("span", { class: "accordion-right", children: /* @__PURE__ */ a(
            "span",
            {
              id: "doctor-status",
              class: `badge ${o ? "is-ok" : e.doctor ? "is-danger" : ""}`,
              children: e.doctor ? i(t, o ? "statusHealthy" : "diagCheckFailed") : "--"
            }
          ) })
        ] }),
        /* @__PURE__ */ a("div", { class: "accordion-body", children: [
          /* @__PURE__ */ a("div", { class: "card-head", children: [
            /* @__PURE__ */ a("span", { class: "card-title", children: i(t, "gatesTitle") }),
            /* @__PURE__ */ a("div", { class: "card-actions", children: [
              /* @__PURE__ */ a(
                "button",
                {
                  id: "toggle-cli-filter-btn",
                  type: "button",
                  class: `toggle-chip ${e.cliFilterEnabled ? "is-on" : ""}`,
                  "data-enabled": e.cliFilterEnabled ? "1" : "0",
                  "aria-pressed": e.cliFilterEnabled,
                  title: i(t, "cliFilterTip"),
                  onClick: () => void n.toggleCliFilter(),
                  children: [
                    i(t, "cliFilterLabel"),
                    r,
                    i(t, e.cliFilterEnabled ? "stateOn" : "stateOff")
                  ]
                }
              ),
              /* @__PURE__ */ a(
                "button",
                {
                  id: "toggle-read-dedup-btn",
                  type: "button",
                  class: `toggle-chip ${e.readDedupEnabled ? "is-on" : ""}`,
                  "data-enabled": e.readDedupEnabled ? "1" : "0",
                  "aria-pressed": e.readDedupEnabled,
                  title: i(t, "readDedupTip"),
                  onClick: () => void n.toggleReadDedup(),
                  children: [
                    i(t, "readDedupLabel"),
                    r,
                    i(t, e.readDedupEnabled ? "stateOn" : "stateOff")
                  ]
                }
              )
            ] })
          ] }),
          /* @__PURE__ */ a("div", { class: "gate-list", children: [
            /* @__PURE__ */ a("div", { class: "gate-item", title: i(t, "gateReadTip"), children: [
              /* @__PURE__ */ a("span", { class: "gate-bullet", "aria-hidden": "true" }),
              /* @__PURE__ */ a("div", { children: [
                /* @__PURE__ */ a("span", { class: "gate-name", children: "PreToolUse (read_file):" }),
                /* @__PURE__ */ a("span", { id: "gate-read-cutoff", children: f })
              ] })
            ] }),
            /* @__PURE__ */ a("div", { class: "gate-item", title: i(t, "gateCmdTip"), children: [
              /* @__PURE__ */ a("span", { class: "gate-bullet", "aria-hidden": "true" }),
              /* @__PURE__ */ a("div", { children: [
                /* @__PURE__ */ a("span", { class: "gate-name", children: "PreToolUse (run_command):" }),
                /* @__PURE__ */ a("span", { children: [
                  i(t, "gateCmdLead"),
                  /* @__PURE__ */ a("code", { children: "git" }),
                  i(t, "gateCmdMid"),
                  /* @__PURE__ */ a("code", { children: "cat" }),
                  i(t, "gateCmdOr"),
                  /* @__PURE__ */ a("code", { children: "Get-Content" })
                ] })
              ] })
            ] }),
            /* @__PURE__ */ a("div", { class: "gate-item", title: i(t, "gateLifecycleTip"), children: [
              /* @__PURE__ */ a("span", { class: "gate-bullet", "aria-hidden": "true" }),
              /* @__PURE__ */ a("div", { children: [
                /* @__PURE__ */ a("span", { class: "gate-name", children: "SessionStart / PostToolUse / PreInvocation:" }),
                /* @__PURE__ */ a("span", { children: i(t, "gateLifecycleDesc") })
              ] })
            ] })
          ] }),
          /* @__PURE__ */ a("div", { class: "health-divider", children: [
            /* @__PURE__ */ a("div", { class: "card-head", children: [
              /* @__PURE__ */ a("span", { class: "card-title", children: i(t, "healthTitle") }),
              /* @__PURE__ */ a("div", { class: "card-actions", children: [
                /* @__PURE__ */ a(
                  "button",
                  {
                    id: "vacuum-only-btn",
                    type: "button",
                    class: `btn btn-ghost btn-sm ${l ? "" : "hidden"}`,
                    title: i(t, "vacuumOnlyTip"),
                    disabled: e.maintenanceStatus === "running",
                    onClick: () => void n.runMaintenance("optimize"),
                    children: i(t, "vacuumOnlyBtn")
                  }
                ),
                /* @__PURE__ */ a(
                  "button",
                  {
                    id: "vacuum-btn",
                    type: "button",
                    class: "btn btn-ghost btn-sm",
                    title: i(t, "vacuumTip"),
                    disabled: e.maintenanceStatus === "running",
                    onClick: () => void n.runMaintenance("vacuum"),
                    children: k
                  }
                )
              ] })
            ] }),
            /* @__PURE__ */ a("div", { class: "metrics-grid", children: [
              /* @__PURE__ */ a("div", { class: "metric-tile", title: i(t, "healthStorageTip"), children: [
                /* @__PURE__ */ a("span", { class: "metric-tile-title", children: i(t, "healthStorage") }),
                /* @__PURE__ */ a("span", { id: "db-size-label", class: "metric-tile-val tabular", children: c > 0 ? Z(c) : "SQLite (WAL)" }),
                l && /* @__PURE__ */ a("span", { id: "db-reclaimable-sub", class: "metric-tile-desc tabular", children: i(t, "storageReclaimableFmt", {
                  size: Z(h),
                  pct: Math.round(m)
                }) })
              ] }),
              /* @__PURE__ */ a("div", { class: "metric-tile", title: i(t, "healthSearchTip"), children: [
                /* @__PURE__ */ a("span", { class: "metric-tile-title", children: i(t, "healthSearch") }),
                /* @__PURE__ */ a("span", { class: "metric-tile-val", children: i(t, "healthSearchValue") })
              ] }),
              /* @__PURE__ */ a("div", { class: "metric-tile", title: i(t, "healthCapTip"), children: [
                /* @__PURE__ */ a("span", { class: "metric-tile-title", children: i(t, "healthCap") }),
                /* @__PURE__ */ a("span", { id: "sandbox-cap", class: "metric-tile-val tabular", children: i(t, "capFormat", { size: "7.9 KB" }) })
              ] }),
              /* @__PURE__ */ a("div", { class: "metric-tile", title: i(t, "healthCliDedupTip"), children: [
                /* @__PURE__ */ a("span", { class: "metric-tile-title", children: i(t, "healthCliDedup") }),
                /* @__PURE__ */ a("span", { id: "cli-dedup-counts", class: "metric-tile-val tabular", children: [
                  v,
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
const rn = /^(?:check|checks|verify|run_checks)$/i, Ka = /\s+\(\d+(?:\.\d+)?\s*(?:ms|s)\)$/i, Ua = /(?:Verify \[TIMEOUT\b|\(timed out\)|## \[TIMEOUT\b)/i, qa = /^\s*(?:TIMED OUT|Command timed out\b)/i, Ga = /\b(?:AssertionError|TypeError|ReferenceError|SyntaxError|error\s+TS\d+|FAIL\b)/i, Wa = /^Checks:\s*\d+\/\d+\s+passed,\s*(\d+)\s+failed/i;
function Oe(e) {
  return !!(e && e !== "default" && e !== "all" && e !== "app");
}
function Ot(e) {
  return typeof e == "number" && Number.isFinite(e) ? e : null;
}
function zn(e) {
  if (!e) return 0;
  const n = Date.parse(e);
  return Number.isFinite(n) ? n : 0;
}
function za(e) {
  return e.scope !== "conversation" ? !1 : !e.autoFollow && Oe(e.lockedConversationId) ? !0 : Oe(e.island?.activeConversationId) || Oe(e.stats?.sessionId) || Oe(e.cacheDiag?.sessionId) || Oe(e.resume?.sessionId);
}
function nt(e) {
  const n = String(e ?? "").replace(/\s+/g, " ").trim();
  return n ? n.replace(Ka, "").trim() : "";
}
function Va(e, n) {
  if (!e) return "";
  if (Array.isArray(e.batchNames) && e.batchNames.length > 1) {
    const o = e.batchNames.map((r) => nt(r)).filter((r) => r && !rn.test(r));
    if (o.length > 0) {
      const r = n === "zh" ? "、" : ", ", s = o.slice(0, 3).join(r), c = o.length > 3 ? `${s} +${o.length - 3}` : s;
      return c.length > 64 ? `${c.slice(0, 61)}...` : c;
    }
  }
  const t = nt(e.name || e.command || "");
  return !t || rn.test(t) ? "" : t.length > 64 ? `${t.slice(0, 61)}...` : t;
}
function bt(e) {
  const n = e.outcome === "pass" || e.outcome === "timeout" ? e.outcome : "fail", t = !!e.missingDetails, o = Array.isArray(e.files) ? e.files.filter((s) => !!s) : [], r = Array.isArray(e.batchNames) && e.batchNames.length > 0 ? e.batchNames.slice(0, 4) : void 0;
  return {
    outcome: n,
    kind: e.kind || "test",
    checkKey: e.checkKey || "",
    name: e.name || e.command || (e.kind === "build" ? "build" : "test"),
    command: e.command || "",
    ...r ? { batchNames: r } : {},
    exitCode: Ot(e.exitCode),
    firstErrorLine: e.firstErrorLine || "",
    errorExcerpt: e.errorExcerpt || "",
    missingDetails: t,
    missingFailureCount: t ? Math.max(1, Number(e.missingFailureCount || 1)) : 0,
    summaryHeader: e.summaryHeader || "",
    files: o,
    at: e.at || null
  };
}
function sn(e, n) {
  const t = n.kind || e || "test", o = String(n.summary ?? ""), r = String(n.failureExcerpt ?? ""), s = !!n.missingDetails, c = n.command || "", h = s && !c ? o || "run_checks" : nt(n.name || "") || c || (t === "build" ? "build" : "test");
  return {
    outcome: "fail",
    kind: t,
    checkKey: n.checkKey || "",
    name: h,
    command: c,
    exitCode: s ? null : Ot(n.exitCode),
    firstErrorLine: n.firstErrorLine || "",
    errorExcerpt: r || (s ? "" : o),
    missingDetails: s,
    missingFailureCount: s ? Math.max(1, Number(n.missingFailureCount || 1)) : 0,
    summaryHeader: o,
    files: [],
    at: n.at || null,
    _ts: zn(n.at)
  };
}
function ja(e) {
  const n = e?.sessionCheckpoint;
  if (!n) return null;
  const t = [], o = [], r = (m, l) => {
    if (!l) return;
    const g = String(l.summary ?? ""), v = String(l.failureExcerpt ?? ""), d = l.outcome === "timeout" || l.timedOut === !0, f = !l.ok && !l.outcome && (Ua.test(g) || qa.test(v) && !Ga.test(v)), k = d || f, C = l.ok ? "pass" : k ? "timeout" : "fail";
    let p = !!l.missingDetails, x = Math.max(0, Number(l.missingFailureCount || 0));
    if (C === "fail" && !v && !p) {
      const L = g.match(Wa), P = L?.[1] ? Number(L[1]) : 0;
      P > 0 && (p = !0, x = P);
    }
    const b = l.command || "", M = Array.isArray(l.batchNames) && l.batchNames.length > 0 ? l.batchNames.slice(0, 4) : void 0, F = C === "timeout" ? l.exitCode === 124 ? 124 : null : Ot(l.exitCode) ?? (l.ok ? 0 : null);
    if (t.push({
      outcome: C,
      kind: m,
      checkKey: l.checkKey || "",
      name: p && !b ? g || "run_checks" : b || m,
      command: b,
      ...M ? { batchNames: M } : {},
      exitCode: F,
      firstErrorLine: C === "fail" && l.firstErrorLine || "",
      errorExcerpt: C === "fail" ? v || (p ? "" : g) : "",
      missingDetails: C === "fail" ? p : !1,
      missingFailureCount: C === "fail" && p ? Math.max(1, x || 1) : 0,
      summaryHeader: g,
      files: [],
      at: l.at || null,
      _ts: zn(l.at)
    }), Array.isArray(l.unresolvedFailures) && l.unresolvedFailures.length > 0)
      for (const L of l.unresolvedFailures)
        L && o.push(sn(m, L));
    else C === "timeout" && l.previousFailure && o.push(sn(m, l.previousFailure));
  };
  if (r("test", n.lastTest), r("build", n.lastBuild), t.length === 0) return null;
  t.sort((m, l) => l._ts - m._ts);
  const s = [...o, ...t.filter((m) => m.outcome === "fail")].sort(
    (m, l) => l._ts - m._ts
  ), c = /* @__PURE__ */ new Set(), h = [];
  for (const m of s) {
    const l = m.checkKey || `${m.kind}:${m.command || m.name}:${m.missingDetails ? "m" : "r"}`;
    c.has(l) || (c.add(l), h.push(ln(m)));
  }
  return {
    latestCheck: ln(t[0]),
    latestRealFailure: h[0] ?? null,
    unresolvedFailures: h,
    hasConfirmedResult: !0
  };
}
function ln(e) {
  const { _ts: n, ...t } = e;
  return t;
}
function Qa(e, n) {
  if (!e.checkKey || !e.command || e.missingDetails || e.errorExcerpt || e.firstErrorLine)
    return e;
  const t = n.unresolvedFailures.find(
    (o) => !o.missingDetails && o.checkKey === e.checkKey && o.command === e.command && o.exitCode === e.exitCode && (!o.at || !e.at || Date.parse(o.at) >= Date.parse(e.at))
  );
  return t?.errorExcerpt ? {
    ...e,
    errorExcerpt: t.errorExcerpt,
    firstErrorLine: t.firstErrorLine
  } : e;
}
function Ya(e) {
  const { kv: n = null, resume: t = null, locale: o } = e, r = e.scope ?? "conversation", s = !!(n && n.transcriptFound && n.turnsWithUsage), c = r === "conversation", h = !!e.isConfirmed;
  let m = c && n?.checkStatus ? {
    latestCheck: n.checkStatus.latestCheck ? bt(n.checkStatus.latestCheck) : null,
    latestRealFailure: n.checkStatus.latestRealFailure ? bt(n.checkStatus.latestRealFailure) : null,
    unresolvedFailures: Array.isArray(n.checkStatus.unresolvedFailures) ? n.checkStatus.unresolvedFailures.filter((b) => !!b).map(bt) : [],
    hasConfirmedResult: !!n.checkStatus.hasConfirmedResult
  } : null;
  const l = c && h ? ja(t) : null;
  (!m || !m.hasConfirmedResult) && l && (m = l);
  const g = m?.latestCheck ?? null;
  let v = m?.unresolvedFailures ?? [];
  n?.transcriptSampling?.isTailSampled && l && v.length === 0 && !m?.latestRealFailure && g?.outcome !== "fail" && (v = l.unresolvedFailures);
  let d = m?.latestRealFailure ?? v[0] ?? null;
  l && m !== l && d && (d = Qa(d, l));
  const f = n?.loopWatch ?? null, k = Number(f?.editFailOscillations ?? 0), C = Array.isArray(f?.oscillatingFiles) && f.oscillatingFiles[0] || Array.isArray(d?.files) && d.files[0] || "";
  if (!!(s && n?.watermark === "critical")) {
    const b = d ?? (g?.outcome === "fail" ? g : null), M = n?.compactAdvice === "handoff_fresh_window";
    return {
      kind: M ? "fresh_window" : "critical",
      tone: "is-danger",
      text: i(o, M ? "guidanceFreshWindow" : "guidanceCritical"),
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
      errorDetail: d,
      errorIsPrevious: !0
    };
  if (k >= 2 || g?.outcome === "fail" || v.length > 0) {
    const b = d ?? (g?.outcome === "fail" ? g : null) ?? {
      outcome: "fail",
      kind: "test",
      checkKey: "",
      name: C || "check",
      command: "",
      exitCode: null,
      firstErrorLine: "",
      errorExcerpt: "",
      missingDetails: !1,
      missingFailureCount: 0,
      summaryHeader: "",
      files: C ? [C] : [],
      at: null
    }, M = !!(b.missingDetails && !b.errorExcerpt && !b.firstErrorLine);
    let F;
    if (M) {
      const L = Math.max(1, b.missingFailureCount || v.length || 1);
      g?.outcome === "pass" ? F = i(o, "guidanceFailPrevBatchMissingDetails") : F = L === 1 ? i(o, "guidanceFailMissingDetailsOne") : i(o, "guidanceFailMissingDetailsMany", { n: L });
    } else if (k >= 2)
      k === 2 ? F = C ? i(o, "guidanceFailTwoRoundsFile", { file: C }) : i(o, "guidanceFailTwoRounds") : F = C ? i(o, "guidanceFailManyRoundsFile", { file: C, n: k }) : i(o, "guidanceFailManyRounds", { n: k });
    else {
      const L = nt(d?.name || g?.name || "");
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
    const b = Va(g, o);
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
function Za() {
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
function Nt() {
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
function Ja() {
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
function Xa() {
  return /* @__PURE__ */ a("svg", { width: "12", height: "12", viewBox: "0 0 16 16", fill: "none", "aria-hidden": "true", children: [
    /* @__PURE__ */ a("rect", { x: "2", y: "3", width: "12", height: "10", rx: "2", stroke: "currentColor", "stroke-width": "1.3" }),
    /* @__PURE__ */ a("path", { d: "M2 6h12", stroke: "currentColor", "stroke-width": "1.3" })
  ] });
}
function cn() {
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
function dn({ palette: e, className: n = "appearance-palette-icon" }) {
  switch (e) {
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
const un = [
  { key: "thinking", label: "Thinking" },
  { key: "file_reads", label: "Files" },
  { key: "tool_results", label: "Tools" },
  { key: "assistant", label: "Assistant" },
  { key: "user", label: "User" },
  { key: "tool_calls", label: "Calls" },
  { key: "media", label: "Media" }
];
function ei({ state: e, store: n }) {
  const { locale: t } = e, o = e.cacheDiag, r = o, s = e.island, c = e.stats?.stats, h = s?.contextTokens ?? 0, m = s?.windowTokens ?? o?.modelProfile?.windowTokens ?? 2e5, l = typeof s?.contextPct == "number" ? s.contextPct : m > 0 ? h / m * 100 : 0, g = Math.max(0, Math.min(100, Math.round(l))), v = Math.max(g, Math.min(100, Math.round(r?.estimatedGhostPct ?? g))), d = s?.watermark ?? o?.watermark ?? "ok", f = d === "critical", k = d === "warn" || d === "high", C = f ? "is-critical" : k ? "is-warn" : "", p = Math.round(m * 0.7 / 1e3), x = Math.round(m * 0.9 / 1e3), b = f ? i(t, "wmCritical", { k: x }) : k ? i(t, "wmHigh", { k: p }) : i(t, "wmOk"), M = s?.ttlMaxSec ?? o?.cacheTtlSec ?? 300, F = s?.ttlRemainingSec ?? o?.estimatedTtlSec ?? 0, L = !!s?.isBusy, P = F > M * 0.4 ? "hot" : F > 0 ? "warm" : "cold", B = M > 0 ? Math.max(0, Math.min(100, Math.round(F / M * 100))) : 0, R = r?.idleSec ?? 0, A = L ? i(t, "ttlActiveBadge") : F > 0 ? i(t, "ttlLeftBadge", { rem: te(F) }) : R > 0 ? i(t, "ttlExpiredBadge", { idle: te(R) }) : i(t, "ttlColdBadge"), S = L ? i(t, "ttlActiveBar") : F > 0 ? F < 60 ? i(t, "ttlExpiringBar", { rem: te(F), total: te(M) }) : i(t, "ttlWarmBar", { rem: te(F), total: te(M) }) : R > 0 ? i(t, "ttlExpiredBar", { total: te(M), idle: te(R) }) : `0s / ${te(M)}`, _ = c?.tokensKeptOut ?? 0, G = Math.round(c?.savingsPercent ?? 0), ce = c?.keptOutBytes ?? 0, V = typeof r?.cacheHitRatePct == "number" ? `${Math.round(r.cacheHitRatePct)}%` : "--", Q = r?.bustCount ?? 0, ie = r?.rePrefillWasteTokens ? ae(r.rePrefillWasteTokens) : "0", E = e.quota && "quota" in e.quota ? e.quota.quota : e.island?.quota, W = E?.gemini ?? E?.thirdParty ?? null, w = typeof W?.fiveHour?.remainingPct == "number" ? Math.max(0, Math.min(100, Math.round(W.fiveHour.remainingPct))) : null, oe = typeof W?.weekly?.remainingPct == "number" ? Math.max(0, Math.min(100, Math.round(W.weekly.remainingPct))) : null, _e = W?.fiveHour?.resetAtMs ?? 0, xe = W?.weekly?.resetAtMs ?? 0, Ee = w !== null || oe !== null, U = (O) => O === null ? "ok" : O <= 15 ? "critical" : O <= 35 ? "warn" : "ok", Fe = e.popoutQuickBusyKind ? i(t, "popoutHandoffBusy") : e.popoutQuickCopyStatus === "error" ? i(t, "copyFailedBtn") : e.popoutQuickCopyStatus === "prompt" ? i(t, "handoffPromptCopiedBtn") : e.popoutQuickCopyStatus === "compact" ? i(t, "handoffCompactCopiedBtn") : e.popoutQuickCopyStatus === "brief" ? i(t, "copiedBtn") : !e.island?.activeConversationId && !e.lockedConversationId ? i(t, "popoutHandoffNoTarget") : "", ne = g > 0 ? i(t, "ctxSynthActive", {
    pct: g,
    tok: ae(_),
    rate: `${G}%`
  }) : i(t, "ctxSynthIdle", {
    tok: ae(_),
    rate: `${G}%`
  }), fe = Ya({
    kv: o,
    resume: e.resume,
    scope: e.scope,
    isConfirmed: za(e),
    locale: t
  }), N = fe.errorDetail, Be = N && typeof N.exitCode == "number" && Number.isFinite(N.exitCode) ? N.exitCode : null, lt = N ? N.errorExcerpt.trim() || N.firstErrorLine.trim() || (N.missingDetails ? "" : N.summaryHeader.trim()) || (N.missingDetails ? i(t, "errorViewerMissingDetails", {
    n: Math.max(1, N.missingFailureCount || 1)
  }) : Be !== null ? i(t, "errorViewerNoExcerpt", { code: Be }) : i(t, "errorViewerNoExcerptNoCode")) : "", Le = r?.recentTurns ?? [], Me = r?.compositionBreakdown ?? {}, Ke = Object.values(Me).reduce(
    (O, j) => O + Number(j || 0),
    0
  ), Ue = P === "cold" ? i(t, "handoffWarmthCold") : P === "hot" || P === "warm" ? i(t, "handoffWarmthWarm") : i(t, "handoffWarmthDefault"), Ie = e.handoffCopyStatus === "brief" ? i(t, "copiedBtn") : e.handoffCopyStatus === "error" ? i(t, "copyFailedBtn") : i(t, "copyBriefBtn"), ct = e.handoffCopyStatus === "prompt" ? i(t, "handoffPromptCopiedBtn") : i(t, "copyPromptBtn"), X = e.handoffCopyStatus === "compact" ? i(t, "handoffCompactCopiedBtn") : i(t, "copyCompactBtn");
  return /* @__PURE__ */ a(
    "section",
    {
      id: "kv-cache-card",
      "data-band": "ctx",
      class: `card ${C}`,
      "aria-labelledby": "kv-card-heading",
      children: [
        /* @__PURE__ */ a("div", { class: "card-head", children: [
          /* @__PURE__ */ a("div", { class: "card-title-group", children: /* @__PURE__ */ a("h2", { id: "kv-card-heading", class: "card-title", children: i(t, "kvCardTitle") }) }),
          /* @__PURE__ */ a("div", { class: "card-actions", children: [
            /* @__PURE__ */ a("label", { class: "badge", title: i(t, "kvGlobalKeepaliveTip"), "data-popout-hide": "true", children: [
              /* @__PURE__ */ a("span", { children: i(t, "kvGlobalKeepaliveLabel") }),
              /* @__PURE__ */ a(
                "select",
                {
                  id: "kv-global-keepalive-select",
                  class: "kv-handoff-select",
                  disabled: !e.globalKeepaliveHydrated,
                  value: e.globalKeepaliveHydrated ? String(e.globalKeepaliveMax) : "",
                  title: i(t, "kvGlobalKeepaliveMaxTip"),
                  onChange: (O) => void n.setGlobalKeepalive(Number(O.target.value || 0)),
                  children: [
                    !e.globalKeepaliveHydrated && /* @__PURE__ */ a("option", { value: "", children: "--" }),
                    (e.globalKeepaliveHydrated && ![0, 1, 3, 5, 10, 20].includes(e.globalKeepaliveMax) ? [0, 1, 3, 5, 10, 20, e.globalKeepaliveMax].sort((O, j) => O - j) : [0, 1, 3, 5, 10, 20]).map((O) => /* @__PURE__ */ a("option", { value: String(O), children: O === 0 ? i(t, "stateOff") : `${O}×` }, O))
                  ]
                }
              )
            ] }),
            /* @__PURE__ */ a(
              "button",
              {
                id: "kv-ttl-notify-btn",
                type: "button",
                class: `toggle-chip ${e.ttlNotifyEnabled ? "is-on" : ""}`,
                "aria-pressed": e.ttlNotifyEnabled,
                title: i(t, "kvTtlNotifyTip"),
                onClick: () => void n.toggleTtlNotify(),
                "data-popout-hide": "true",
                children: [
                  i(t, "kvTtlNotifyLabel"),
                  ":",
                  " ",
                  i(t, e.ttlNotifyEnabled ? "stateOn" : "stateOff")
                ]
              }
            ),
            /* @__PURE__ */ a(
              "button",
              {
                id: "kv-handoff-btn",
                type: "button",
                class: "btn btn-sm",
                "aria-expanded": e.handoffOpen,
                title: i(t, "handoffTipDefault"),
                onClick: () => void n.toggleHandoffDrawer(),
                children: [
                  /* @__PURE__ */ a(Za, {}),
                  /* @__PURE__ */ a("span", { children: i(t, "handoffBrief") })
                ]
              }
            )
          ] })
        ] }),
        /* @__PURE__ */ a("div", { class: `kv-spotlight ${C}`, children: [
          /* @__PURE__ */ a("div", { class: "kv-spotlight-top", children: [
            /* @__PURE__ */ a("div", { class: "kv-spotlight-metric", children: [
              /* @__PURE__ */ a("span", { class: "kv-spotlight-label", children: i(t, "kpiContext") }),
              /* @__PURE__ */ a("span", { id: "kv-ctx-tokens", class: "kv-hero-tokens tabular", children: [
                ae(h),
                " / ",
                ae(m)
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
                  class: `badge ${f ? "is-danger" : k ? "is-warn" : "is-ok"}`,
                  children: b
                }
              ),
              r?.model && /* @__PURE__ */ a("span", { id: "kv-model-badge", class: "badge", children: r.model }),
              /* @__PURE__ */ a(
                "span",
                {
                  id: "kv-temp-badge",
                  class: `badge ${P === "hot" ? "is-ok" : P === "warm" ? "is-warn" : ""}`,
                  children: i(
                    t,
                    P === "hot" ? "tempHot" : P === "warm" ? "tempWarm" : "tempCold"
                  )
                }
              ),
              /* @__PURE__ */ a("span", { id: "kv-ttl-badge", class: "badge tabular", children: A })
            ] })
          ] }),
          /* @__PURE__ */ a("div", { class: "kv-dual-track", role: "progressbar", "aria-valuenow": g, "aria-valuemin": 0, "aria-valuemax": 100, children: [
            /* @__PURE__ */ a("div", { class: "kv-track-ghost", style: { width: `${v}%` } }),
            /* @__PURE__ */ a(
              "div",
              {
                class: `kv-track-fill ${C}`,
                style: { width: `${g}%` }
              }
            )
          ] }),
          /* @__PURE__ */ a("div", { class: "kv-synth-note", children: ne })
        ] }),
        /* @__PURE__ */ a("div", { id: "kv-guidance-bar", class: `kv-guidance-bar ${fe.tone}`, "data-popout-hide": "true", children: [
          /* @__PURE__ */ a("span", { children: fe.text }),
          /* @__PURE__ */ a("div", { class: "card-actions", children: [
            N && /* @__PURE__ */ a(
              "button",
              {
                id: "kv-guidance-error-btn",
                type: "button",
                class: "btn btn-sm",
                onClick: () => n.setErrorViewerOpen(!e.errorViewerOpen),
                children: i(t, e.errorViewerOpen ? "guidanceHideErrorBtn" : "guidanceViewErrorBtn")
              }
            ),
            (fe.showHandoffBtn || f) && /* @__PURE__ */ a(
              "button",
              {
                type: "button",
                class: "btn btn-sm btn-warn",
                onClick: () => void n.toggleHandoffDrawer(),
                children: i(t, "guidanceCopyHandoffBtn")
              }
            )
          ] })
        ] }),
        e.errorViewerOpen && N && /* @__PURE__ */ a("div", { id: "kv-error-viewer", class: "kv-error-viewer", children: [
          /* @__PURE__ */ a("div", { class: "kv-handoff-header", children: [
            /* @__PURE__ */ a("div", { class: "kv-badges-row", children: [
              /* @__PURE__ */ a("span", { class: `badge ${fe.errorIsPrevious ? "is-warn" : "is-danger"}`, children: i(t, fe.errorIsPrevious ? "errorBadgePrevious" : "errorBadgeLatest") }),
              (N.checkKey || N.name || N.command || N.summaryHeader) && /* @__PURE__ */ a(
                "span",
                {
                  class: "badge",
                  title: N.command || N.summaryHeader || N.name || "",
                  children: N.checkKey || N.name || N.command || N.summaryHeader
                }
              ),
              Be !== null && /* @__PURE__ */ a("span", { class: "badge tabular", children: i(t, "errorMetaExit", { code: Be }) }),
              N.files.length > 0 && /* @__PURE__ */ a("span", { class: "badge", children: i(t, "errorMetaFile", { file: N.files.join(", ") }) })
            ] }),
            /* @__PURE__ */ a(
              "button",
              {
                id: "kv-error-close-btn",
                type: "button",
                class: "btn btn-sm btn-ghost",
                title: i(t, "errorViewerCloseTip"),
                onClick: () => n.setErrorViewerOpen(!1),
                children: /* @__PURE__ */ a(cn, {})
              }
            )
          ] }),
          /* @__PURE__ */ a("pre", { class: "kv-error-excerpt", children: lt })
        ] }),
        /* @__PURE__ */ a(
          "div",
          {
            id: "kv-handoff-drawer",
            class: `kv-handoff-drawer ${e.handoffOpen ? "" : "hidden"}`,
            children: [
              /* @__PURE__ */ a("div", { class: "kv-handoff-header", children: [
                /* @__PURE__ */ a("div", { class: "kv-badges-row", children: [
                  /* @__PURE__ */ a("strong", { children: i(t, "handoffBrief") }),
                  e.handoffBrief?.truncated && /* @__PURE__ */ a("span", { class: "badge is-warn", children: i(t, "handoffTruncated") })
                ] }),
                /* @__PURE__ */ a("div", { class: "card-actions", children: [
                  /* @__PURE__ */ a(
                    "button",
                    {
                      id: "kv-handoff-refresh-btn",
                      type: "button",
                      class: "btn btn-sm",
                      disabled: e.handoffLoading,
                      title: i(t, "handoffRefreshTip"),
                      onClick: () => void n.loadHandoffBrief(),
                      children: [
                        /* @__PURE__ */ a(Nt, {}),
                        /* @__PURE__ */ a("span", { children: i(t, "refreshBtn") })
                      ]
                    }
                  ),
                  /* @__PURE__ */ a(
                    "button",
                    {
                      id: "kv-handoff-close-btn",
                      type: "button",
                      class: "btn btn-sm btn-ghost",
                      title: i(t, "handoffCloseTip"),
                      onClick: () => n.closeHandoffDrawer(),
                      children: /* @__PURE__ */ a(cn, {})
                    }
                  )
                ] })
              ] }),
              /* @__PURE__ */ a("div", { class: "kv-handoff-warmth", children: Ue }),
              /* @__PURE__ */ a("div", { class: "kv-handoff-controls", children: [
                /* @__PURE__ */ a("label", { for: "kv-handoff-greeting", children: i(t, "handoffGreetingLabel") }),
                /* @__PURE__ */ a(
                  "select",
                  {
                    id: "kv-handoff-greeting",
                    class: "kv-handoff-select",
                    value: e.handoffGreeting.mode,
                    title: i(t, "handoffGreetingTip"),
                    onChange: (O) => n.setHandoffGreetingMode(
                      O.target.value
                    ),
                    children: [
                      /* @__PURE__ */ a("option", { value: "baby", children: i(t, "handoffGreetingBaby") }),
                      /* @__PURE__ */ a("option", { value: "partner", children: i(t, "handoffGreetingPartner") }),
                      /* @__PURE__ */ a("option", { value: "wingman", children: i(t, "handoffGreetingWingman") }),
                      /* @__PURE__ */ a("option", { value: "none", children: i(t, "handoffGreetingNone") }),
                      /* @__PURE__ */ a("option", { value: "custom", children: i(t, "handoffGreetingCustom") })
                    ]
                  }
                ),
                e.handoffGreeting.mode === "custom" && /* @__PURE__ */ a(
                  "input",
                  {
                    id: "kv-handoff-greeting-custom",
                    type: "text",
                    class: "kv-handoff-input",
                    maxLength: 24,
                    placeholder: i(t, "handoffGreetingCustomPlaceholder"),
                    title: i(t, "handoffGreetingCustomTip"),
                    value: e.handoffGreeting.custom,
                    onInput: (O) => n.setHandoffGreetingCustom(O.target.value)
                  }
                ),
                /* @__PURE__ */ a(
                  "button",
                  {
                    id: "kv-handoff-copy-btn",
                    type: "button",
                    class: "btn btn-sm btn-primary",
                    disabled: !e.handoffBrief?.markdown,
                    title: i(t, "handoffCopyTip"),
                    onClick: () => void n.copyHandoffBrief(),
                    children: Ie
                  }
                ),
                /* @__PURE__ */ a(
                  "button",
                  {
                    id: "kv-handoff-copy-prompt-btn",
                    type: "button",
                    class: "btn btn-sm",
                    disabled: !e.handoffBrief,
                    title: i(t, "handoffPromptTip"),
                    onClick: () => void n.copyHandoffPrompt(),
                    children: ct
                  }
                ),
                /* @__PURE__ */ a(
                  "button",
                  {
                    id: "kv-handoff-copy-compact-btn",
                    type: "button",
                    class: "btn btn-sm",
                    disabled: !e.handoffBrief,
                    title: i(t, "handoffCompactTip"),
                    onClick: () => void n.copyCompactCommand(),
                    children: X
                  }
                )
              ] }),
              /* @__PURE__ */ a("pre", { id: "kv-handoff-preview", class: "kv-handoff-preview", children: e.handoffLoading ? i(t, "handoffGeneratingBody") : e.handoffError ? i(t, "handoffFailBody", { msg: e.handoffError }) : e.handoffBrief?.markdown || i(t, "handoffPlaceholder") })
            ]
          }
        ),
        /* @__PURE__ */ a("div", { id: "kv-ttl-bar", class: "kv-ttl-box", children: [
          /* @__PURE__ */ a("div", { class: "kv-ttl-head", children: [
            /* @__PURE__ */ a("span", { children: [
              /* @__PURE__ */ a("strong", { children: i(t, "ttlBarLabel") }),
              " · ",
              /* @__PURE__ */ a("span", { class: "tabular", children: S })
            ] }),
            /* @__PURE__ */ a(
              "button",
              {
                id: "kv-warm-now-btn",
                type: "button",
                class: "btn btn-sm",
                disabled: e.warmPending,
                onClick: () => void n.warmCacheNow(),
                children: i(t, e.warmPending ? "kvWarmPendingBtn" : "kvWarmNowBtn")
              }
            )
          ] }),
          /* @__PURE__ */ a("div", { class: "kv-ttl-track", children: /* @__PURE__ */ a(
            "div",
            {
              class: `kv-ttl-fill ${F <= 0 ? "is-cold" : F < 60 ? "is-warn" : ""}`,
              style: { width: `${B}%` }
            }
          ) })
        ] }),
        e.isPopoutWindow && e.popoutShowQuota && /* @__PURE__ */ a(
          "button",
          {
            id: "popout-quota-strip",
            type: "button",
            class: `popout-quota-strip ${Ee ? "" : "hidden"}`,
            "aria-label": i(t, "quotaClickRefreshTip"),
            title: i(t, "quotaClickRefreshTip"),
            onClick: () => void n.refreshQuota(),
            children: [
              /* @__PURE__ */ a("div", { class: "popout-quota-col", "data-level": U(w), children: [
                /* @__PURE__ */ a("div", { class: "popout-quota-head", children: [
                  /* @__PURE__ */ a("span", { class: "popout-quota-label", children: i(t, "quota5hShort") }),
                  /* @__PURE__ */ a("span", { class: "popout-quota-val tabular", children: [
                    w !== null ? `${w}%` : "--",
                    _e > 0 ? ` · ${tt(_e, w ?? 0, t)}` : ""
                  ] })
                ] }),
                /* @__PURE__ */ a("span", { class: "popout-quota-track", children: /* @__PURE__ */ a("span", { class: "popout-quota-fill", style: { width: `${w ?? 0}%` } }) })
              ] }),
              /* @__PURE__ */ a("div", { class: "popout-quota-col", "data-level": U(oe), children: [
                /* @__PURE__ */ a("div", { class: "popout-quota-head", children: [
                  /* @__PURE__ */ a("span", { class: "popout-quota-label", children: i(t, "quotaWkShort") }),
                  /* @__PURE__ */ a("span", { class: "popout-quota-val tabular", children: [
                    oe !== null ? `${oe}%` : "--",
                    xe > 0 ? ` · ${tt(xe, oe ?? 0, t)}` : ""
                  ] })
                ] }),
                /* @__PURE__ */ a("span", { class: "popout-quota-track", children: /* @__PURE__ */ a("span", { class: "popout-quota-fill", style: { width: `${oe ?? 0}%` } }) })
              ] })
            ]
          }
        ),
        e.isPopoutWindow && /* @__PURE__ */ a("div", { id: "popout-handoff-bar", class: "popout-handoff-bar", children: [
          /* @__PURE__ */ a("div", { class: "popout-handoff-actions", children: [
            /* @__PURE__ */ a(
              "button",
              {
                id: "popout-copy-prompt-btn",
                type: "button",
                class: "btn btn-sm btn-primary",
                disabled: !!e.popoutQuickBusyKind,
                title: i(t, "popoutCopyPromptTip"),
                onClick: () => void n.quickCopyPopoutHandoff("prompt"),
                children: i(t, "popoutCopyPromptBtn")
              }
            ),
            /* @__PURE__ */ a(
              "button",
              {
                id: "popout-copy-brief-btn",
                type: "button",
                class: "btn btn-sm",
                disabled: !!e.popoutQuickBusyKind,
                title: i(t, "popoutCopyBriefTip"),
                onClick: () => void n.quickCopyPopoutHandoff("brief"),
                children: i(t, "popoutCopyBriefBtn")
              }
            ),
            /* @__PURE__ */ a(
              "button",
              {
                id: "popout-copy-compact-btn",
                type: "button",
                class: "btn btn-sm",
                disabled: !!e.popoutQuickBusyKind,
                title: i(t, "popoutCopyCompactTip"),
                onClick: () => void n.quickCopyPopoutHandoff("compact"),
                children: i(t, "popoutCopyCompactBtn")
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
                "aria-expanded": e.handoffOpen,
                onClick: () => void n.toggleHandoffDrawer(),
                children: i(t, e.handoffOpen ? "popoutPreviewHide" : "popoutPreviewShow")
              }
            ),
            Fe && /* @__PURE__ */ a("span", { id: "popout-handoff-status", class: "popout-handoff-status", role: "status", children: Fe })
          ] })
        ] }),
        /* @__PURE__ */ a("div", { class: "kv-kpi-grid", children: [
          /* @__PURE__ */ a("div", { class: "kv-kpi-cell", children: [
            /* @__PURE__ */ a("span", { class: "kv-kpi-label", children: i(t, "kpiCacheHit") }),
            /* @__PURE__ */ a("span", { id: "kv-kpi-hit", class: "kv-kpi-value tabular", children: V }),
            /* @__PURE__ */ a("span", { class: "kv-kpi-sub tabular", children: Le.length > 0 ? `${Le.length} turns` : i(t, "noTranscriptUsage") })
          ] }),
          /* @__PURE__ */ a("div", { class: "kv-kpi-cell", children: [
            /* @__PURE__ */ a("span", { class: "kv-kpi-label", children: i(t, "kpiGuardSaved") }),
            /* @__PURE__ */ a("span", { id: "kv-kpi-saved", class: "kv-kpi-value tabular", children: ae(_) }),
            /* @__PURE__ */ a("span", { class: "kv-kpi-sub tabular", children: [
              i(t, "guardSavedSub", { rate: `${G}%` }),
              " · ",
              Z(ce)
            ] })
          ] }),
          /* @__PURE__ */ a("div", { class: "kv-kpi-cell", children: [
            /* @__PURE__ */ a("span", { class: "kv-kpi-label", children: i(t, "kpiCacheBusts") }),
            /* @__PURE__ */ a("span", { id: "kv-kpi-busts", class: "kv-kpi-value tabular", children: Q }),
            /* @__PURE__ */ a("span", { class: "kv-kpi-sub", children: r?.latestBustReason || i(t, "bustAwaiting") })
          ] }),
          /* @__PURE__ */ a("div", { class: "kv-kpi-cell", children: [
            /* @__PURE__ */ a("span", { class: "kv-kpi-label", children: i(t, "kpiRePrefillWaste") }),
            /* @__PURE__ */ a("span", { id: "kv-kpi-waste", class: "kv-kpi-value tabular", children: ie }),
            /* @__PURE__ */ a("span", { class: "kv-kpi-sub", children: i(t, "ttlBarLabel") })
          ] })
        ] }),
        /* @__PURE__ */ a("div", { class: "kv-subgrid", "data-popout-hide": "true", children: [
          Ke > 0 && /* @__PURE__ */ a(ve, { children: [
            /* @__PURE__ */ a("div", { class: "kv-ttl-head", children: /* @__PURE__ */ a("strong", { children: i(t, "compTitle") }) }),
            /* @__PURE__ */ a("div", { class: "kv-comp-bar", children: un.map((O) => {
              const j = Number(Me[O.key] ?? 0);
              if (j <= 0) return null;
              const pe = Math.max(2, Math.round(j / Ke * 100));
              return /* @__PURE__ */ a(
                "div",
                {
                  class: `kv-comp-seg-${O.key}`,
                  style: { width: `${pe}%` },
                  title: `${O.label}: ${ae(j)}`
                },
                O.key
              );
            }) }),
            /* @__PURE__ */ a("div", { class: "kv-comp-legend", children: un.map((O) => {
              const j = Number(Me[O.key] ?? 0);
              return j <= 0 ? null : /* @__PURE__ */ a("span", { class: "kv-comp-legend-item tabular", children: [
                /* @__PURE__ */ a("span", { class: `kv-comp-dot kv-comp-seg-${O.key}`, "aria-hidden": "true" }),
                /* @__PURE__ */ a("span", { children: [
                  O.label,
                  " ",
                  ae(j)
                ] })
              ] }, O.key);
            }) })
          ] }),
          Le.length > 0 && /* @__PURE__ */ a("div", { children: [
            /* @__PURE__ */ a("div", { class: "kv-ttl-head", children: /* @__PURE__ */ a("span", { children: i(t, e.palette === "sakura" ? "turnsLegendSakura" : "turnsLegend") }) }),
            /* @__PURE__ */ a("div", { class: "kv-turns-strip", children: Le.slice(-24).map((O, j) => {
              const pe = Math.max(0, Math.min(100, Math.round(O.cacheHitPct ?? 0))), ye = O.busted ? "kv-turn-bar is-bust" : pe >= 85 ? "kv-turn-bar" : "kv-turn-bar is-mid";
              return /* @__PURE__ */ a(
                "div",
                {
                  class: ye,
                  style: { height: `${Math.max(18, pe)}%` },
                  title: `Turn ${j + 1}: ${pe}%`
                },
                j
              );
            }) })
          ] })
        ] })
      ]
    }
  );
}
const wt = 4400;
function ti({ state: e, store: n }) {
  const { locale: t } = e, o = e.safety?.audit, r = o?.status ?? e.safety?.status ?? "not_detected", s = o?.precheckCalls ?? 0, c = o?.heavyCalls ?? 0, h = c > 0 ? Math.round((o?.heavyCharsTotal ?? 0) / c / 1e3) : 0, m = o?.rateLimit429Count ?? 0, l = o?.fallbackEscalationCount ?? 0, g = o?.stage1Total ?? 0, v = o?.recognizedLines ?? 0, d = o?.bytesScanned ?? 0, f = Math.min(100, Math.round(s / wt * 100));
  let k = "badge", C = i(t, "safetyBadgeNotDetected"), p = i(t, "safetyInlineNotDetected");
  return r === "disabled" ? (C = i(t, "safetyBadgeDisabled"), p = i(t, "safetyInlineDisabled")) : r === "no_safety_events" || r === "no_events" ? (k = "badge is-ok", C = i(t, "safetyBadgeNoEvents"), p = i(t, "safetyInlineNoEvents", { bytes: Z(d) })) : r === "ok" ? (k = "badge is-ok", C = i(t, "safetyBadgeOk"), p = i(t, "safetyInlineOk", {
    pre: s,
    lim: wt,
    heavy: c
  })) : r === "warn" || r === "near_limit" ? (k = "badge is-warn", C = i(t, "safetyBadgeWarn"), p = i(t, "safetyInlineWarn", {
    pre: s,
    lim: wt,
    pct: f
  })) : r === "heavy_burst" || r === "burst" ? (k = "badge is-warn", C = i(t, "safetyBadgeBurst"), p = i(t, "safetyInlineBurst", { heavy: c })) : (r === "429_avalanche" || r === "avalanche") && (k = "badge is-danger", C = i(t, "safetyBadgeAvalanche"), p = i(t, "safetyInlineAvalanche", {
    c429: m + l,
    heavy: c
  })), /* @__PURE__ */ a(
    "section",
    {
      id: "safety-audit-card",
      "data-band": "safety",
      class: "card",
      "aria-label": i(t, "safetyCardRegionLabel"),
      "data-popout-hide": "true",
      children: [
        /* @__PURE__ */ a("div", { class: "safety-summary-strip", children: [
          /* @__PURE__ */ a("div", { class: "card-title-group", children: [
            /* @__PURE__ */ a("h2", { class: "card-title", children: i(t, "safetyCardTitle") }),
            /* @__PURE__ */ a("span", { id: "safety-status-badge", class: k, children: C }),
            /* @__PURE__ */ a("span", { id: "safety-inline-msg", class: "safety-inline-msg", children: p })
          ] }),
          /* @__PURE__ */ a("div", { class: "card-actions", children: [
            /* @__PURE__ */ a(
              "button",
              {
                id: "safety-refresh-btn",
                type: "button",
                class: "btn btn-sm",
                disabled: e.safetyRefreshing,
                title: i(t, "safetyRefreshTip"),
                onClick: () => void n.refreshSafetyAudit(),
                children: /* @__PURE__ */ a(Nt, {})
              }
            ),
            /* @__PURE__ */ a(
              "button",
              {
                id: "safety-details-toggle-btn",
                type: "button",
                class: "btn btn-sm",
                "aria-expanded": e.safetyDetailsOpen,
                onClick: () => n.toggleSafetyDetails(),
                children: i(t, e.safetyDetailsOpen ? "safetyHideBtn" : "safetyDetailsBtn")
              }
            )
          ] })
        ] }),
        /* @__PURE__ */ a(
          "div",
          {
            id: "safety-details-body",
            class: `safety-details ${e.safetyDetailsOpen ? "" : "hidden"}`,
            children: [
              /* @__PURE__ */ a("div", { class: "safety-kpi-grid", children: [
                /* @__PURE__ */ a("div", { class: "safety-kpi-card", title: i(t, "safetyKpiPrecheckTip"), children: [
                  /* @__PURE__ */ a("span", { class: "kv-kpi-label", children: i(t, "safetyKpiPrecheck") }),
                  /* @__PURE__ */ a("span", { id: "safety-kpi-precheck", class: "kv-kpi-value tabular", children: s }),
                  /* @__PURE__ */ a("span", { class: "kv-kpi-sub tabular", children: i(t, f >= 75 ? "safetyPreSubWarn" : "safetyPreSubOk", {
                    pct: f
                  }) })
                ] }),
                /* @__PURE__ */ a("div", { class: "safety-kpi-card", title: i(t, "safetyKpiHeavyTip"), children: [
                  /* @__PURE__ */ a("span", { class: "kv-kpi-label", children: i(t, "safetyKpiHeavy") }),
                  /* @__PURE__ */ a("span", { id: "safety-kpi-heavy", class: "kv-kpi-value tabular", children: i(t, "safetyHeavyCountFmt", { count: c }) }),
                  /* @__PURE__ */ a("span", { class: "kv-kpi-sub tabular", children: i(t, "safetyAvgCharsFmt", { avgK: h }) })
                ] }),
                /* @__PURE__ */ a("div", { class: "safety-kpi-card", title: i(t, "safetyKpiHiddenTip"), children: [
                  /* @__PURE__ */ a("span", { class: "kv-kpi-label", children: i(t, "safetyKpiHidden") }),
                  /* @__PURE__ */ a("span", { id: "safety-kpi-hidden", class: "kv-kpi-value tabular", children: g }),
                  /* @__PURE__ */ a("span", { class: "kv-kpi-sub tabular", children: i(t, "safetyReqsFmt", { lines: v }) })
                ] }),
                /* @__PURE__ */ a("div", { class: "safety-kpi-card", title: i(t, "safetyKpi429Tip"), children: [
                  /* @__PURE__ */ a("span", { class: "kv-kpi-label", children: i(t, "safetyKpi429") }),
                  /* @__PURE__ */ a("span", { id: "safety-kpi-429", class: "kv-kpi-value tabular", children: m }),
                  /* @__PURE__ */ a("span", { class: "kv-kpi-sub tabular", children: i(t, "safety429SubFmt", { esc: l }) })
                ] })
              ] }),
              o?.truncatedRestart && /* @__PURE__ */ a("div", { class: "safety-advice", children: i(t, "safetyRestartNote") }),
              /* @__PURE__ */ a("div", { class: "card-actions", children: [
                /* @__PURE__ */ a(
                  "button",
                  {
                    id: "safety-handoff-btn",
                    type: "button",
                    class: "btn btn-sm btn-primary",
                    title: i(t, "safetyHandoffTip"),
                    onClick: () => void n.toggleHandoffDrawer(),
                    children: i(t, "safetyHandoffBtn")
                  }
                ),
                /* @__PURE__ */ a(
                  "button",
                  {
                    id: "safety-copy-btn",
                    type: "button",
                    class: "btn btn-sm",
                    title: i(t, "safetyCopyReportTip"),
                    onClick: () => void n.copySafetyRedactedEvidence(),
                    children: e.safetyCopyStatus === "copied" ? i(t, "safetyCopied") : e.safetyCopyStatus === "error" ? i(t, "safetyCopyFailed") : i(t, "safetyCopyReportBtn")
                  }
                ),
                /* @__PURE__ */ a(
                  "button",
                  {
                    id: "safety-burn-alert-btn",
                    type: "button",
                    class: `toggle-chip ${e.safetyBurnAlertEnabled ? "is-on" : ""}`,
                    "aria-pressed": e.safetyBurnAlertEnabled,
                    title: i(t, "safetyNotifyTip"),
                    onClick: () => void n.toggleSafetyBurnAlert(),
                    children: i(t, e.safetyBurnAlertEnabled ? "safetyNotifyOn" : "safetyNotifyOff")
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
function ni({ state: e }) {
  const { locale: n } = e, t = e.stats?.stats, o = t?.totalRawBytes ?? 0, r = t?.totalReturnedBytes ?? 0, s = t?.keptOutBytes ?? Math.max(0, o - r), c = Math.max(0, Math.min(100, Math.round(t?.savingsPercent ?? 0))), h = o > 0 ? Math.max(0, 100 - c) : 0, m = t?.tokensKeptOut ?? 0, l = t?.chunksCount ?? 0, g = t?.sourcesCount ?? 0, v = e.stats?.netRoi, d = !!(v && v.trackedSessions > 0), f = v?.currentToolLoading || "fast-eager", k = v?.recommendedToolLoading || f, C = v?.netTokensSingleTurn ?? 0, p = !!(v && v.recommendedToolLoading === "lazy" && f !== "lazy" && v.recommendation);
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
          /* @__PURE__ */ a("span", { id: "savings-pct-badge", class: "badge is-ok tabular", children: i(n, "pctSaved", { rate: `${c}%` }) })
        ] }) }),
        /* @__PURE__ */ a("div", { class: "savings-progress-wrap", title: i(n, "savingsBarTip"), children: [
          /* @__PURE__ */ a("div", { class: "savings-progress-labels", children: [
            /* @__PURE__ */ a("span", { children: [
              i(n, "contextSaved"),
              ": ",
              /* @__PURE__ */ a("strong", { children: Z(s) })
            ] }),
            /* @__PURE__ */ a("span", { children: [
              i(n, "returnedTip"),
              ": ",
              /* @__PURE__ */ a("strong", { children: Z(r) })
            ] })
          ] }),
          /* @__PURE__ */ a("div", { class: "savings-dual-track", children: [
            /* @__PURE__ */ a(
              "div",
              {
                id: "savings-kept-bar",
                class: "savings-saved-fill",
                style: { width: `${c}%` },
                title: `${i(n, "keptOutTip")}: ${Z(s)}`
              }
            ),
            /* @__PURE__ */ a(
              "div",
              {
                id: "savings-used-bar",
                class: "savings-used-fill",
                style: { width: `${h}%` },
                title: `${i(n, "returnedTip")}: ${Z(r)}`
              }
            )
          ] })
        ] }),
        /* @__PURE__ */ a("div", { class: "metrics-grid", children: [
          /* @__PURE__ */ a("div", { class: "metric-tile", title: i(n, "metricReductionTip"), children: [
            /* @__PURE__ */ a("span", { class: "metric-tile-title", children: i(n, "metricReductionTitle") }),
            /* @__PURE__ */ a("span", { id: "metric-reduction-rate", class: "metric-tile-val tabular", children: [
              c,
              "%"
            ] }),
            /* @__PURE__ */ a("span", { class: "metric-tile-desc", children: i(n, "metricReductionDesc") })
          ] }),
          /* @__PURE__ */ a("div", { class: "metric-tile", title: i(n, "metricTokensTip"), children: [
            /* @__PURE__ */ a("span", { class: "metric-tile-title", children: i(n, "metricTokensTitle") }),
            /* @__PURE__ */ a("span", { id: "metric-tokens-saved", class: "metric-tile-val tabular", children: [
              "~",
              ae(m)
            ] }),
            /* @__PURE__ */ a("span", { class: "metric-tile-desc", children: [
              i(n, "metricTokensDescPrefix"),
              " ",
              Z(s)
            ] })
          ] }),
          /* @__PURE__ */ a("div", { class: "metric-tile", title: i(n, "metricFilteredTip"), children: [
            /* @__PURE__ */ a("span", { class: "metric-tile-title", children: i(n, "metricFilteredTitle") }),
            /* @__PURE__ */ a("span", { id: "metric-data-filtered", class: "metric-tile-val tabular", children: [
              Z(o),
              " → ",
              Z(r)
            ] }),
            /* @__PURE__ */ a("span", { class: "metric-tile-desc", children: i(n, "metricFilteredDesc") })
          ] }),
          /* @__PURE__ */ a("div", { class: "metric-tile", title: i(n, "metricChunksTip"), children: [
            /* @__PURE__ */ a("span", { class: "metric-tile-title", children: i(n, "metricChunksTitle") }),
            /* @__PURE__ */ a("span", { id: "metric-search-chunks", class: "metric-tile-val tabular", children: l }),
            /* @__PURE__ */ a("span", { class: "metric-tile-desc", children: g === 1 ? i(n, "inSourcesOne") : i(n, "inSourcesMany", { n: g }) })
          ] })
        ] }),
        d && v ? /* @__PURE__ */ a("div", { id: "net-roi-section", class: "savings-progress-wrap", children: [
          /* @__PURE__ */ a("div", { class: "card-head", children: /* @__PURE__ */ a("div", { class: "card-title-group", children: [
            /* @__PURE__ */ a("span", { class: "metric-tile-title", children: i(n, "netRoiTitle") }),
            /* @__PURE__ */ a(
              "span",
              {
                id: "net-roi-mode-badge",
                class: `badge tabular ${f === "lazy" ? "is-ok" : "is-accent"}`,
                children: f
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
              /* @__PURE__ */ a("span", { id: "net-roi-standing-tax", class: "metric-tile-val tabular", children: ae(v.totalStandingTaxTokens) }),
              /* @__PURE__ */ a("span", { class: "metric-tile-desc", children: i(n, "netRoiStandingTaxDesc", {
                rate: v.standingTaxTokensPerSession
              }) })
            ] }),
            /* @__PURE__ */ a("div", { class: "metric-tile", children: [
              /* @__PURE__ */ a("span", { class: "metric-tile-title", children: i(n, "netRoiHonestSavedTitle") }),
              /* @__PURE__ */ a("span", { id: "net-roi-honest-saved", class: "metric-tile-val tabular", children: ae(v.honestTokensSaved) }),
              /* @__PURE__ */ a("span", { class: "metric-tile-desc", children: i(n, "netRoiHonestSavedDesc", {
                active: v.activeSessions
              }) })
            ] }),
            /* @__PURE__ */ a("div", { class: "metric-tile", children: [
              /* @__PURE__ */ a("span", { class: "metric-tile-title", children: i(n, "netRoiSingleTurnTitle") }),
              /* @__PURE__ */ a("span", { id: "net-roi-single-turn", class: "metric-tile-val tabular", children: `${C >= 0 ? "+" : "-"}${ae(Math.abs(C))}` }),
              /* @__PURE__ */ a("span", { class: "metric-tile-desc", children: i(n, "netRoiSingleTurnDesc", { rec: k }) })
            ] })
          ] }),
          p ? /* @__PURE__ */ a("div", { id: "net-roi-recommendation", class: "version-update-banner", role: "status", children: v.recommendation }) : null
        ] }) : null
      ]
    }
  );
}
function ai(e) {
  if (!e) return "";
  const n = e.replace(/\\/g, "/").split("/").filter(Boolean);
  return n.length <= 3 ? n.join("/") : n.slice(-3).join("/");
}
function ii({ state: e, store: n }) {
  const { locale: t } = e, o = e.resume?.recentSources ?? [], r = (e.resume?.recentEvents ?? []).filter(
    (h) => h.kind === "interception" || h.kind === "cli_filter" || h.kind === "dedup"
  ), s = e.scope === "app" ? "purgeAppBtn" : e.scope === "lifetime" ? "purgeLifetimeBtn" : "purgeConvBtn", c = e.scope === "app" ? "purgeAppTip" : e.scope === "lifetime" ? "purgeLifetimeTip" : "purgeConvTip";
  return /* @__PURE__ */ a(
    "section",
    {
      id: "search-inspector-card",
      "data-band": "search",
      class: "card",
      "data-popout-hide": "true",
      children: [
        /* @__PURE__ */ a("div", { class: "card-head", children: [
          /* @__PURE__ */ a("div", { class: "card-title-group", children: /* @__PURE__ */ a("h2", { class: "card-title", children: i(t, "searchTitle") }) }),
          /* @__PURE__ */ a("span", { class: "muted-note", children: i(t, "searchSubtitle") })
        ] }),
        /* @__PURE__ */ a("div", { class: "input-row", children: [
          /* @__PURE__ */ a(
            "input",
            {
              id: "search-input",
              type: "text",
              class: "text-input",
              placeholder: i(t, "searchPlaceholder"),
              value: e.searchQuery,
              onInput: (h) => n.setSearchQuery(h.target.value),
              onKeyDown: (h) => {
                h.key === "Enter" && !h.isComposing && n.executeSearch();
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
              children: i(t, "searchBtn")
            }
          )
        ] }),
        /* @__PURE__ */ a("div", { id: "search-results", class: "search-results", children: [
          e.searchLoading && /* @__PURE__ */ a("div", { class: "muted-note", children: i(t, e.searchMode === "chunks" ? "loadingChunks" : "searchingFts") }),
          !e.searchLoading && e.searchError && /* @__PURE__ */ a("div", { class: "muted-note val-danger", children: i(t, "searchFailed", { msg: e.searchError }) }),
          !e.searchLoading && !e.searchError && e.searchMode === "search" && e.searchHits.length === 0 && /* @__PURE__ */ a("div", { class: "muted-note", children: i(t, "noMatchingChunks") }),
          !e.searchLoading && !e.searchError && e.searchMode === "search" && e.searchHits.map((h, m) => {
            const l = h.snippet || "", g = l.length > 260 ? `${l.slice(0, 260)}...` : l;
            return /* @__PURE__ */ a("div", { class: "result-item", children: [
              /* @__PURE__ */ a("div", { class: "result-head", children: [
                /* @__PURE__ */ a("span", { class: "result-title", children: h.title || h.sourceId }),
                /* @__PURE__ */ a("span", { class: "result-badge", children: [
                  "RRF: ",
                  Number(h.rrfScore) || 0
                ] })
              ] }),
              /* @__PURE__ */ a("div", { class: "result-body", children: g })
            ] }, `${h.sourceId}-${h.ord}-${m}`);
          }),
          !e.searchLoading && !e.searchError && e.searchMode === "chunks" && e.searchChunks.map((h, m) => {
            const l = typeof h.body == "string" ? h.body : String(h.body ?? "");
            return /* @__PURE__ */ a("div", { class: "result-item", children: [
              /* @__PURE__ */ a("div", { class: "result-head", children: [
                /* @__PURE__ */ a("span", { class: "result-title", children: [
                  h.title || e.searchChunksLabel,
                  " [",
                  i(t, "chunkLabel", { i: (h.ord ?? m) + 1, total: e.chunkCount || "?" }),
                  "]"
                ] }),
                /* @__PURE__ */ a("span", { class: "result-badge", children: [
                  new TextEncoder().encode(l).length,
                  " B"
                ] })
              ] }),
              /* @__PURE__ */ a("div", { class: "result-body", children: l })
            ] }, `${h.ord}-${m}`);
          }),
          e.searchMode === "chunks" && e.nextChunk > 0 && /* @__PURE__ */ a(
            "button",
            {
              id: "more-chunks-btn",
              class: "btn btn-sm",
              disabled: e.searchLoading,
              onClick: () => void n.inspectSource(e.sourceId, e.searchChunksLabel, e.nextChunk),
              children: i(t, "moreChunks")
            }
          )
        ] }),
        /* @__PURE__ */ a("div", { id: "recent-sources-section", class: "health-divider", children: [
          /* @__PURE__ */ a("div", { class: "card-head", children: [
            /* @__PURE__ */ a("span", { class: "card-title", children: i(t, "recentSourcesTitle") }),
            /* @__PURE__ */ a(
              "button",
              {
                id: "purge-btn",
                type: "button",
                class: "btn btn-danger-ghost btn-sm",
                disabled: e.purgeLoading,
                title: i(t, c),
                onClick: () => void n.purgeScope(),
                children: i(t, s)
              }
            )
          ] }),
          e.purgeError && /* @__PURE__ */ a("div", { class: "muted-note val-danger", children: e.purgeError }),
          /* @__PURE__ */ a("div", { id: "sources-list", class: "sources-list", children: [
            !e.resume && /* @__PURE__ */ a("div", { class: "muted-note", children: i(t, "loadingSources") }),
            e.resume && r.length === 0 && o.length === 0 && /* @__PURE__ */ a("div", { class: "muted-note", children: i(t, "noSourcesView") }),
            r.map((h) => {
              const m = h.kind === "cli_filter", l = h.kind === "dedup", g = m ? "is-filter" : l ? "is-dedup" : "is-block", v = m ? "source-action-filter" : l ? "source-action-dedup" : "source-action-block", d = m ? i(t, "filteredPrefix", { key: h.key || "cli" }) : l ? i(t, "dedupPrefix", { tool: h.tool || "" }) : i(t, "blockedPrefix", { tool: h.tool || "" }), f = Math.max(0, Number(h.sandboxBytes || 0) - Number(h.returnedBytes || 0));
              return /* @__PURE__ */ a("div", { class: "source-row", children: [
                /* @__PURE__ */ a("div", { class: "source-left", children: [
                  /* @__PURE__ */ a("span", { class: `source-dot ${g}`, "aria-hidden": "true" }),
                  /* @__PURE__ */ a("span", { class: "truncate", children: [
                    /* @__PURE__ */ a("span", { class: v, children: d }),
                    " ",
                    /* @__PURE__ */ a("span", { children: ai(h.path || h.tool || "") })
                  ] })
                ] }),
                /* @__PURE__ */ a("div", { class: "source-right tabular", children: [
                  /* @__PURE__ */ a("span", { class: v, children: Z(f) }),
                  /* @__PURE__ */ a("span", { class: "muted-note", children: i(t, "savedWord") })
                ] })
              ] }, `ev-${h.seq}`);
            }),
            o.map((h) => {
              const m = i(t, h.chunkCount === 1 ? "chunkOne" : "chunkMany");
              return /* @__PURE__ */ a(
                "button",
                {
                  type: "button",
                  class: "source-row is-clickable",
                  "data-source-id": h.id,
                  "data-source-label": h.label,
                  title: i(t, "clickToInspectSource", { label: h.label }),
                  onClick: () => void n.inspectSource(h.id, h.label),
                  children: [
                    /* @__PURE__ */ a("span", { class: "source-left", children: [
                      /* @__PURE__ */ a("span", { class: "source-dot is-index", "aria-hidden": "true" }),
                      /* @__PURE__ */ a("span", { class: "truncate", children: h.label })
                    ] }),
                    /* @__PURE__ */ a("span", { class: "source-right tabular", children: [
                      /* @__PURE__ */ a("span", { children: Z(h.bytesTotal) }),
                      /* @__PURE__ */ a("span", { class: "muted-note", children: [
                        "(",
                        h.chunkCount,
                        " ",
                        m,
                        ")"
                      ] })
                    ] })
                  ]
                },
                h.id
              );
            })
          ] })
        ] })
      ]
    }
  );
}
const Dt = "agy-dart-ui-theme", Ht = "agy-dart-ui-palette", st = [
  "macaron",
  "sakura",
  "unit00",
  "kairos",
  "pandora",
  "echo3",
  "candy",
  "classic"
], oi = ["auto", "light", "mocha"];
function $t(e) {
  const n = String(e ?? "").trim().toLowerCase();
  return st.includes(n) ? n : "macaron";
}
function Kt(e) {
  const n = String(e ?? "").trim().toLowerCase();
  return n === "light" || n === "mocha" || n === "auto" ? n : "auto";
}
function at(e, n) {
  if (e === "mocha") return "mocha";
  if (e === "light") return "light";
  try {
    const t = n ?? (typeof window < "u" && typeof window.matchMedia == "function" ? (o) => window.matchMedia(o) : void 0);
    if (t && t("(prefers-color-scheme: dark)").matches)
      return "mocha";
  } catch {
  }
  return "light";
}
function ri(e, n, t = !1) {
  const o = $t(e), r = n === "mocha";
  switch (o) {
    case "classic":
      return r ? "#09090f" : t ? "#eef2f6" : "#ffffff";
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
function si(e = typeof document < "u" ? document : null, n = typeof localStorage < "u" ? localStorage : null) {
  const t = e?.documentElement?.getAttribute("data-saved-theme-mode")?.trim().toLowerCase() ?? "";
  if (t === "light" || t === "mocha" || t === "auto")
    return t;
  try {
    if (n)
      return Kt(n.getItem(Dt));
  } catch {
  }
  return "auto";
}
function li(e = typeof document < "u" ? document : null, n = typeof localStorage < "u" ? localStorage : null) {
  const t = e?.documentElement?.getAttribute("data-saved-palette")?.trim().toLowerCase() ?? "";
  if (st.includes(t))
    return t;
  try {
    if (n)
      return $t(n.getItem(Ht));
  } catch {
  }
  return "macaron";
}
function Ye(e, n = {}) {
  const t = Kt(e), o = at(t, n.matchMediaFn), r = n.doc !== void 0 ? n.doc : typeof document < "u" ? document : null, s = n.storage !== void 0 ? n.storage : typeof localStorage < "u" ? localStorage : null, c = r?.documentElement;
  if (c && (c.dataset.themeMode = t, c.setAttribute("data-theme", o), (n.persist || c.getAttribute("data-saved-theme-mode")) && c.setAttribute("data-saved-theme-mode", t)), n.persist)
    try {
      s?.setItem(Dt, t);
    } catch {
    }
  return { themeMode: t, effectiveTheme: o };
}
function Bt(e, n = {}) {
  const t = $t(e), o = n.doc !== void 0 ? n.doc : typeof document < "u" ? document : null, r = n.storage !== void 0 ? n.storage : typeof localStorage < "u" ? localStorage : null, s = o?.documentElement;
  if (s && (s.setAttribute("data-palette", t), (n.persist || s.getAttribute("data-saved-palette")) && s.setAttribute("data-saved-palette", t)), n.persist)
    try {
      r?.setItem(Ht, t);
    } catch {
    }
  return t;
}
function Ce(e, n, t = typeof document < "u" ? document : null) {
  const o = t?.documentElement?.getAttribute("data-popout") === "1", r = ri(e, n, o);
  if (t) {
    let s = t.getElementById("theme-color-meta") ?? t.querySelector('meta[name="theme-color"]');
    !s && t.head && (s = t.createElement("meta"), s.id = "theme-color-meta", s.setAttribute("name", "theme-color"), t.head.appendChild(s)), s?.setAttribute("content", r);
  }
  return r;
}
function ci(e = {}) {
  const n = e.doc !== void 0 ? e.doc : typeof document < "u" ? document : null, t = e.storage !== void 0 ? e.storage : typeof localStorage < "u" ? localStorage : null, o = e.win !== void 0 ? e.win : typeof window < "u" ? window : null;
  let r = si(n, t), s = li(n, t);
  try {
    const l = e.search ?? o?.location?.search ?? "", g = new URLSearchParams(l);
    if (g.get("popout") === "1" && g.get("frameless") === "1") {
      const v = g.get("theme")?.trim().toLowerCase();
      (v === "light" || v === "mocha") && (r = v);
      const d = g.get("palette")?.trim().toLowerCase();
      d && st.includes(d) && (s = d);
    }
  } catch {
  }
  const c = o && typeof o.matchMedia == "function" ? (l) => o.matchMedia(l) : void 0, { effectiveTheme: h } = Ye(r, { doc: n, storage: t, matchMediaFn: c });
  Bt(s, { doc: n, storage: t }), Ce(s, h, n);
  const m = [];
  if (o && typeof o.addEventListener == "function") {
    const l = (g) => {
      if (g.key === Ht && g.newValue) {
        s = Bt(g.newValue, { doc: n, storage: t });
        const v = at(r, c);
        Ce(s, v, n), e.onChange?.({ themeMode: r, effectiveTheme: v, palette: s });
      } else if (g.key === Dt && g.newValue) {
        const v = Ye(g.newValue, { doc: n, storage: t, matchMediaFn: c });
        r = v.themeMode, Ce(s, v.effectiveTheme, n), e.onChange?.({ themeMode: r, effectiveTheme: v.effectiveTheme, palette: s });
      }
    };
    if (o.addEventListener("storage", l), m.push(() => o.removeEventListener("storage", l)), typeof o.matchMedia == "function") {
      const g = o.matchMedia("(prefers-color-scheme: dark)"), v = () => {
        if (Kt(n?.documentElement?.dataset.themeMode ?? r) === "auto") {
          const f = Ye("auto", { doc: n, storage: t, matchMediaFn: c });
          Ce(s, f.effectiveTheme, n), e.onChange?.({ themeMode: f.themeMode, effectiveTheme: f.effectiveTheme, palette: s });
        }
      };
      typeof g.addEventListener == "function" && (g.addEventListener("change", v), m.push(() => g.removeEventListener("change", v)));
    }
  }
  return () => {
    for (const l of m) l();
  };
}
function pn(e) {
  if (typeof e != "string") return null;
  const n = e.trim();
  if (!n) return null;
  try {
    const t = new URL(n);
    if (t.protocol === "https:" || t.protocol === "http:")
      return t.href;
  } catch {
    return null;
  }
  return null;
}
const di = [
  { id: "kv-cache-card", fullKey: "navCtxOverview", shortKey: "navCtxShort" },
  { id: "safety-audit-card", fullKey: "navSafetyMonitor", shortKey: "navSafetyShort" },
  { id: "watchdog-card", fullKey: "navWatchdog", shortKey: "navWatchdogShort" },
  { id: "savings-breakdown-card", fullKey: "navSavings", shortKey: "navSavingsShort" },
  { id: "search-inspector-card", fullKey: "navSearch", shortKey: "navSearchShort" },
  { id: "exempt-accordion", fullKey: "navExempt", shortKey: "navExemptShort" },
  { id: "gates-health-accordion", fullKey: "navHealth", shortKey: "navHealthShort" }
], Tt = {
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
function mn(e) {
  return e <= 15 ? "quota-mini-fill is-danger" : e <= 35 ? "quota-mini-fill is-warn" : "quota-mini-fill";
}
function ui({ state: e, store: n }) {
  const { locale: t } = e, o = ga(null), [r, s] = Rt(!1);
  je(() => {
    const S = o.current;
    if (!S || typeof ResizeObserver > "u") return;
    const _ = new ResizeObserver((G) => {
      const ce = G[0]?.contentRect?.width ?? 800;
      s(ce < 560);
    });
    return _.observe(S), () => _.disconnect();
  }, []);
  const c = e.quota && "quota" in e.quota ? e.quota.quota : e.island?.quota, h = c?.gemini ?? c?.thirdParty ?? null, m = h?.fiveHour?.remainingPct, l = h?.weekly?.remainingPct, g = h?.fiveHour?.resetAtMs ?? 0, v = h?.weekly?.resetAtMs ?? 0, d = typeof m == "number" || typeof l == "number", f = !!e.island?.keepalive?.enabled, k = e.island?.keepalive?.usedCount ?? 0, C = e.island?.keepalive?.maxCount ?? e.globalKeepaliveMax ?? 0, p = e.island?.activeConversationTitle?.trim() ?? "", x = e.autoFollow ? p ? i(t, "autoFollowOnWithTargetLabel", { target: p }) : i(t, "autoFollowOnLabel") : p ? i(t, "autoFollowLockedWithTargetLabel", { target: p }) : i(t, "autoFollowLockedLabel"), b = e.versionStatus, F = !!(b && b.ok && !("error" in b)) && b && "status" in b && (b.status === "update" || b.status === "update_available") && "latestVersion" in b && !!b.latestVersion, L = b && "error" in b ? b.error : "", P = !e.versionBannerDismissed && (!!F || !!L || !!e.versionInstalledMessage || !!e.versionUpdateError), B = e.disconnected ? i(t, "disconnected") : e.refreshing || e.loading ? i(t, "updating") : i(t, "updatedAt", {
    t: e.lastUpdatedMs ? new Date(e.lastUpdatedMs).toLocaleTimeString([], {
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit"
    }) : "--"
  }), R = e.scope === "app" ? i(t, "scopeBannerApp") : e.scope === "lifetime" ? i(t, "scopeBannerLifetime") : i(t, "scopeBannerConv"), A = e.popoutState === "opening" ? i(t, "popoutOpeningLabel") : e.popoutState === "opened" ? i(t, "popoutOpenedLabel") : e.popoutState === "focused" ? i(t, "popoutFocusedLabel") : e.popoutState === "failed" ? i(t, "popoutFailedLabel") : i(t, "popoutOpenLabel");
  return /* @__PURE__ */ a("header", { class: "topbar", role: "banner", children: [
    /* @__PURE__ */ a("div", { class: "topbar-row", children: [
      /* @__PURE__ */ a("div", { class: "topbar-left", children: [
        /* @__PURE__ */ a("h1", { class: "brand-title", children: [
          /* @__PURE__ */ a("span", { class: "brand-dot", "aria-hidden": "true" }),
          /* @__PURE__ */ a("span", { "data-i18n": "appTitle", children: i(t, "appTitle") })
        ] }),
        /* @__PURE__ */ a(
          "span",
          {
            id: "dashboard-version",
            class: "version-pill",
            title: i(t, "versionTip"),
            children: e.version
          }
        ),
        /* @__PURE__ */ a(
          "button",
          {
            id: "version-check-btn",
            type: "button",
            class: "btn btn-sm",
            disabled: e.versionChecking,
            title: i(t, "versionCheckTip"),
            onClick: () => void n.checkForUpdates(),
            "data-popout-hide": "true",
            children: e.versionChecking ? i(t, "versionCheckingBtn") : F && b && "latestVersion" in b && b.latestVersion ? i(t, "versionUpdateAvailableBtn", { version: b.latestVersion }) : i(t, "versionCheckBtn")
          }
        ),
        /* @__PURE__ */ a(
          "button",
          {
            id: "auto-update-install-btn",
            type: "button",
            class: `toggle-chip ${e.autoUpdateEnabled ? "is-on" : ""}`,
            "aria-pressed": e.autoUpdateEnabled,
            "data-enabled": e.autoUpdateEnabled ? "1" : "0",
            disabled: !e.autoUpdateAvailable && !e.autoUpdateEnabled,
            title: i(t, e.autoUpdateAvailable ? "autoUpdateInstallTip" : "autoUpdateUnavailable"),
            onClick: () => void n.toggleAutoUpdate(),
            "data-popout-hide": "true",
            children: [
              i(t, "autoUpdateInstallLabel"),
              ":",
              " ",
              i(t, e.autoUpdateAvailable ? e.autoUpdateEnabled ? "stateOn" : "stateOff" : "autoUpdatePaused")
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
              "aria-expanded": e.updateSourceMenuOpen,
              title: i(t, "updateSourceTip"),
              onClick: () => n.setUpdateSourceMenuOpen(!e.updateSourceMenuOpen),
              children: [
                i(t, "updateSourceTip"),
                ":",
                " ",
                i(
                  t,
                  fn.find((S) => S.id === e.updateSource)?.key ?? "updateSourceAuto"
                )
              ]
            }
          ),
          e.updateSourceMenuOpen && /* @__PURE__ */ a("div", { class: "fold-menu", id: "update-source-menu", role: "menu", children: [
            /* @__PURE__ */ a("div", { class: "fold-section-title", children: i(t, "updateSourceTip") }),
            fn.map((S) => /* @__PURE__ */ a(
              "button",
              {
                type: "button",
                role: "menuitemradio",
                "aria-checked": e.updateSource === S.id,
                class: `appearance-option ${e.updateSource === S.id ? "is-active" : ""}`,
                onClick: () => n.setUpdateSource(S.id),
                children: i(t, S.key)
              },
              S.id
            ))
          ] })
        ] })
      ] }),
      /* @__PURE__ */ a("div", { class: "topbar-right", children: [
        c?.manualOnly && !c?.available ? /* @__PURE__ */ a(
          "button",
          {
            id: "quota-manual-refresh",
            type: "button",
            class: "toggle-chip",
            title: i(t, "quotaClickRefreshTip"),
            onClick: () => void n.refreshQuota(),
            children: i(t, "quotaClickRefreshTip")
          }
        ) : /* @__PURE__ */ a(
          "button",
          {
            id: "quota-header-card",
            type: "button",
            class: "quota-header-card",
            title: e.quotaRefreshing ? i(t, "quotaTipRefreshing") : e.quotaStale ? i(t, "quotaTipStale") : i(t, "quotaTipSynced", {
              ago: Pa(e.quotaFetchedAtMs, t)
            }),
            onClick: () => void n.refreshQuota(),
            children: [
              /* @__PURE__ */ a(
                "span",
                {
                  class: `quota-dot ${e.quotaRefreshing ? "is-busy" : e.quotaStale ? "is-stale" : ""}`,
                  "aria-hidden": "true"
                }
              ),
              d ? /* @__PURE__ */ a(ve, { children: [
                /* @__PURE__ */ a("span", { class: "quota-window-item tabular", children: [
                  /* @__PURE__ */ a("span", { children: i(t, "quota5hShort") }),
                  /* @__PURE__ */ a("span", { class: "quota-mini-bar", children: /* @__PURE__ */ a(
                    "span",
                    {
                      class: mn(m ?? 100),
                      style: { width: `${Math.max(0, Math.min(100, m ?? 100))}%` }
                    }
                  ) }),
                  /* @__PURE__ */ a("span", { children: [
                    m ?? "--",
                    "%"
                  ] }),
                  /* @__PURE__ */ a("span", { children: tt(g, m ?? 100, t) })
                ] }),
                /* @__PURE__ */ a("span", { class: "quota-window-item tabular", "data-popout-hide": "true", children: [
                  /* @__PURE__ */ a("span", { children: i(t, "quotaWkShort") }),
                  /* @__PURE__ */ a("span", { class: "quota-mini-bar", children: /* @__PURE__ */ a(
                    "span",
                    {
                      class: mn(l ?? 100),
                      style: { width: `${Math.max(0, Math.min(100, l ?? 100))}%` }
                    }
                  ) }),
                  /* @__PURE__ */ a("span", { children: [
                    l ?? "--",
                    "%"
                  ] }),
                  /* @__PURE__ */ a("span", { children: tt(v, l ?? 100, t) })
                ] })
              ] }) : /* @__PURE__ */ a("span", { children: i(t, "quotaClickRefreshTip") })
            ]
          }
        ),
        /* @__PURE__ */ a(
          "button",
          {
            id: "auto-follow-chip",
            type: "button",
            class: `toggle-chip ${e.autoFollow ? "is-on" : ""}`,
            "aria-pressed": e.autoFollow,
            title: i(t, e.autoFollow ? "autoFollowOnTip" : "autoFollowLockedTip"),
            onClick: () => void n.toggleAutoFollow(),
            children: x
          }
        ),
        /* @__PURE__ */ a(
          "div",
          {
            id: "kv-keepalive-group",
            class: `keepalive-group ${f ? "is-on" : ""}`,
            children: [
              /* @__PURE__ */ a(
                "button",
                {
                  id: "kv-keepalive-toggle-btn",
                  type: "button",
                  class: "keepalive-pill-btn",
                  title: i(t, "kvKeepaliveTip"),
                  onClick: () => void n.setTtlKeepalive({
                    enabled: !f,
                    maxCount: Math.max(1, C || 3)
                  }),
                  children: [
                    /* @__PURE__ */ a("span", { class: "keepalive-dot", "aria-hidden": "true" }),
                    /* @__PURE__ */ a("span", { children: [
                      i(t, "kvKeepaliveLabel"),
                      " (",
                      k,
                      "/",
                      C,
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
                  "aria-expanded": e.keepaliveMenuOpen,
                  onClick: () => n.setKeepaliveMenuOpen(!e.keepaliveMenuOpen),
                  children: "▾"
                }
              ),
              e.keepaliveMenuOpen && /* @__PURE__ */ a("div", { class: "fold-menu", id: "kv-keepalive-popover", role: "menu", children: [
                /* @__PURE__ */ a("div", { class: "fold-section-title", children: i(t, "kvKeepaliveMaxTip") }),
                /* @__PURE__ */ a("div", { class: "theme-mode-row", children: [1, 3, 5, 10].map((S) => /* @__PURE__ */ a(
                  "button",
                  {
                    type: "button",
                    class: `appearance-option ${C === S ? "is-active" : ""}`,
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
                      children: i(t, "kvKeepaliveResetTip")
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
                      children: i(t, "kvKeepaliveFollowBtn")
                    }
                  )
                ] })
              ] })
            ]
          }
        ),
        e.isPopoutWindow ? /* @__PURE__ */ a(
          "button",
          {
            id: "popout-pin-btn",
            type: "button",
            class: `toggle-chip ${e.popoutPinned ? "is-on" : ""}`,
            "aria-pressed": e.popoutPinned,
            title: i(t, e.popoutPinned ? "popoutPinOnTip" : "popoutPinOffTip"),
            onClick: () => void n.togglePopoutPin(),
            children: e.popoutPinned ? "Pinned" : "Pin"
          }
        ) : /* @__PURE__ */ a(
          "button",
          {
            id: "popout-window-btn",
            type: "button",
            class: "btn btn-sm",
            title: i(t, "popoutOpenTip"),
            onClick: () => void n.openPopoutWindow(),
            "data-popout-hide": "true",
            children: [
              /* @__PURE__ */ a(Xa, {}),
              /* @__PURE__ */ a("span", { children: A })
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
            title: i(t, "starHeaderTip"),
            "data-popout-hide": "true",
            children: [
              /* @__PURE__ */ a(Ja, {}),
              /* @__PURE__ */ a("span", { children: i(t, "starHeaderLabel") })
            ]
          }
        ),
        /* @__PURE__ */ a("div", { class: "seg-toggle", role: "group", "aria-label": "Language", children: [
          /* @__PURE__ */ a(
            "button",
            {
              id: "lang-zh-btn",
              type: "button",
              class: `seg-btn ${t === "zh" ? "is-active" : ""}`,
              "aria-pressed": t === "zh",
              onClick: () => void n.setLocale("zh"),
              children: "中文"
            }
          ),
          /* @__PURE__ */ a(
            "button",
            {
              id: "lang-en-btn",
              type: "button",
              class: `seg-btn ${t === "en" ? "is-active" : ""}`,
              "aria-pressed": t === "en",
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
              "aria-expanded": e.appearanceMenuOpen,
              "aria-label": i(t, "appearanceMenuLabel"),
              title: i(t, "appearanceMenuTip", {
                palette: i(t, Tt[e.palette]),
                mode: i(t, hn[e.themeMode])
              }),
              onClick: () => n.setAppearanceMenuOpen(!e.appearanceMenuOpen),
              children: [
                /* @__PURE__ */ a(dn, { palette: e.palette }),
                /* @__PURE__ */ a("span", { children: i(t, Tt[e.palette]) })
              ]
            }
          ),
          e.appearanceMenuOpen && /* @__PURE__ */ a("div", { class: "fold-menu", id: "appearance-menu", role: "dialog", children: [
            /* @__PURE__ */ a("div", { children: [
              /* @__PURE__ */ a("div", { class: "fold-section-title", children: i(t, "appearancePaletteSection") }),
              /* @__PURE__ */ a("div", { class: "appearance-grid", children: st.map((S) => /* @__PURE__ */ a(
                "button",
                {
                  id: `appearance-palette-${S}`,
                  type: "button",
                  class: `appearance-option ${e.palette === S ? "is-active" : ""}`,
                  "aria-pressed": e.palette === S,
                  onClick: () => void n.selectPalette(S),
                  children: [
                    /* @__PURE__ */ a("span", { class: "appearance-swatch", "aria-hidden": "true", children: /* @__PURE__ */ a(dn, { palette: S }) }),
                    /* @__PURE__ */ a("span", { class: "appearance-option-label", children: i(t, Tt[S]) }),
                    /* @__PURE__ */ a("span", { class: "appearance-option-check", "aria-hidden": "true", children: e.palette === S ? "✓" : "" })
                  ]
                },
                S
              )) })
            ] }),
            /* @__PURE__ */ a("div", { children: [
              /* @__PURE__ */ a("div", { class: "fold-section-title", children: i(t, "appearanceThemeSection") }),
              /* @__PURE__ */ a("div", { class: "theme-mode-row", children: oi.map((S) => /* @__PURE__ */ a(
                "button",
                {
                  id: `appearance-theme-${S}`,
                  type: "button",
                  class: `appearance-option ${e.themeMode === S ? "is-active" : ""}`,
                  "aria-pressed": e.themeMode === S,
                  onClick: () => void n.selectThemeMode(S),
                  children: i(t, hn[S])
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
        class: `version-update-banner ${L || e.versionUpdateError ? "is-error" : ""}`,
        role: "status",
        children: [
          /* @__PURE__ */ a("span", { children: e.versionUpdateError ? i(t, "errorPrefix", { msg: e.versionUpdateError }) : e.versionInstalledMessage ? e.versionInstalledMessage : L ? i(t, "errorPrefix", { msg: L }) : b && b.ok && "currentVersion" in b && "latestVersion" in b && F ? i(t, "versionAvailable", {
            current: b.currentVersion ?? e.version,
            latest: b.latestVersion ?? ""
          }) : i(t, "versionUpToDate", { version: e.version }) }),
          /* @__PURE__ */ a("div", { class: "card-actions", children: [
            F && !e.versionInstalledMessage && /* @__PURE__ */ a(
              "button",
              {
                id: "version-update",
                type: "button",
                class: "btn btn-sm btn-primary",
                disabled: e.versionInstalling,
                onClick: () => void n.installUpdate(),
                children: i(t, e.versionInstalling ? "versionUpdatingBtn" : "versionUpdateBtn")
              }
            ),
            b && b.ok && "releaseUrl" in b && pn(b.releaseUrl) && /* @__PURE__ */ a(
              "a",
              {
                class: "btn btn-sm",
                href: pn(b.releaseUrl),
                target: "_blank",
                rel: "noopener noreferrer",
                children: i(t, "versionReleaseBtn")
              }
            ),
            /* @__PURE__ */ a(
              "button",
              {
                type: "button",
                class: "btn btn-sm btn-ghost",
                onClick: () => n.dismissVersionBanner(),
                children: i(t, "versionDismissBtn")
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
          "aria-label": i(t, "sectionNavTip"),
          "data-popout-hide": "true",
          children: di.map((S) => {
            const _ = e.activeSection === S.id;
            return /* @__PURE__ */ a(
              "a",
              {
                href: `#${S.id}`,
                "data-nav-target": S.id,
                class: `section-jump-chip ${_ ? "is-active" : ""}`,
                "aria-current": _ ? "true" : void 0,
                onClick: (G) => {
                  G.preventDefault(), n.jumpToSection(S.id);
                },
                children: [
                  /* @__PURE__ */ a("span", { class: "jump-label-full", children: i(t, S.fullKey) }),
                  /* @__PURE__ */ a("span", { class: "jump-label-short", children: i(t, S.shortKey) })
                ]
              },
              S.id
            );
          })
        }
      ),
      /* @__PURE__ */ a("div", { id: "scope-switcher-row", class: "scope-switcher-row", "data-popout-hide": "true", children: [
        /* @__PURE__ */ a("div", { class: "scope-label-group", children: [
          /* @__PURE__ */ a("span", { class: "scope-label", children: i(t, "showingStatsFor") }),
          /* @__PURE__ */ a("div", { class: "seg-toggle", role: "group", "aria-label": i(t, "showingStatsFor"), children: [
            ["conversation", "scopeConv", "scopeConvTip"],
            ["app", "scopeApp", "scopeAppTip"],
            ["lifetime", "scopeLifetime", "scopeLifetimeTip"]
          ].map(([S, _, G]) => /* @__PURE__ */ a(
            "button",
            {
              id: `scope-${S}-btn`,
              type: "button",
              class: `seg-btn ${e.scope === S ? "is-active" : ""}`,
              "aria-pressed": e.scope === S,
              title: i(t, G),
              onClick: () => void n.setScope(S),
              children: i(t, _)
            },
            S
          )) }),
          /* @__PURE__ */ a("span", { class: "scope-banner-badge", children: R })
        ] }),
        /* @__PURE__ */ a("div", { class: "freshness-bar", children: [
          /* @__PURE__ */ a(
            "span",
            {
              class: `freshness-dot ${e.disconnected ? "is-disconnected" : e.refreshing ? "is-busy" : ""}`,
              "aria-hidden": "true"
            }
          ),
          /* @__PURE__ */ a("span", { id: "last-updated-text", class: "tabular", children: B }),
          !e.disconnected && e.lastError && /* @__PURE__ */ a("span", { id: "refresh-error-text", class: "refresh-error-text", role: "status", title: e.lastError, children: e.lastError }),
          /* @__PURE__ */ a(
            "button",
            {
              id: "refresh-now-btn",
              type: "button",
              class: "btn btn-sm btn-ghost",
              disabled: e.refreshing,
              onClick: () => void n.refreshAll(!0),
              children: [
                /* @__PURE__ */ a(Nt, {}),
                /* @__PURE__ */ a("span", { children: i(t, e.refreshing ? "refreshingBtn" : "refreshBtn") })
              ]
            }
          )
        ] })
      ] })
    ] })
  ] });
}
const Vn = "agy-dart-handoff-greeting", gn = ["baby", "partner", "wingman", "none", "custom"], pi = 24, hi = {
  baby: { zh: "宝宝", en: "Sweetie" },
  partner: { zh: "伙伴", en: "Partner" },
  wingman: { zh: "战友", en: "Wingman" }
}, vn = /^[\s,，、:：!！?？。.\-—~～]+|[\s,，、:：!！?？。.\-—~～]+$/g, fi = /\[REDACTED:[A-Z0-9_]+\]/, mi = [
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
function jn(e) {
  const n = e.replace(/[\x00-\x1f\x7f]/g, " ").replace(/["'`「」『』<>]/g, "").replace(/\s+/g, " ").replace(vn, "");
  return n ? Array.from(n).slice(0, pi).join("").replace(vn, "") : "";
}
function $e(e) {
  const n = { mode: "baby", custom: "" };
  if (!e || typeof e != "object" || Array.isArray(e)) {
    if (typeof e == "string") {
      const c = e.trim();
      if (!c) return n;
      try {
        return $e(JSON.parse(c));
      } catch {
        const h = c.toLowerCase();
        return gn.includes(h) ? { mode: h, custom: "" } : n;
      }
    }
    return n;
  }
  const t = e;
  if (!t.mode && !t.custom && typeof t.raw == "string" && t.raw.trim())
    return $e(t.raw);
  const o = typeof t.mode == "string" ? t.mode.trim().toLowerCase() : "", r = gn.includes(o) ? o : "baby", s = typeof t.custom == "string" ? jn(t.custom) : "";
  return { mode: r, custom: s };
}
function gi(e = typeof localStorage < "u" ? localStorage : null) {
  try {
    const n = e?.getItem(Vn);
    if (n) return $e(n);
  } catch {
  }
  return { mode: "baby", custom: "" };
}
function yn(e, n = typeof localStorage < "u" ? localStorage : null) {
  const t = $e(e);
  try {
    n?.setItem(Vn, JSON.stringify(t));
  } catch {
  }
  return t;
}
function vi(e, n) {
  const t = $e(e);
  if (t.mode === "none") return "";
  if (t.mode === "custom") return t.custom;
  const o = hi[t.mode];
  return n === "zh" ? o.zh : o.en;
}
function J(e) {
  let n = e;
  for (const t of mi)
    n = n.replace(t.re, t.replacement);
  return n;
}
function yi(e, n) {
  if (!e || n <= 0) return "";
  let t = 0, o = "";
  for (const r of e) {
    const s = r.length;
    if (t + s > n) return o;
    o += r, t += s;
  }
  return o;
}
function le(e, n = 96) {
  if (!e) return "";
  const t = n > 0 ? n : 96, o = e.replace(/[\r\n\t\x00-\x1f\x7f-\x9f\s]+/g, " ").trim();
  if (!o) return "";
  if (o.length <= t) return o;
  const r = t >= 16 ? "..." : "", s = Math.max(0, t - r.length);
  return yi(o, s) + r;
}
function K(e) {
  const n = e.replace(/[\r\n]/g, " ").trim(), o = (n.match(/`+/g) ?? []).reduce((c, h) => Math.max(c, h.length), 0), r = "`".repeat(o + 1);
  return n.startsWith("`") || n.endsWith("`") || n.startsWith(" ") && n.endsWith(" ") && n.trim().length > 0 ? `${r} ${n} ${r}` : `${r}${n}${r}`;
}
function Ne(e) {
  const n = e.replace(/[\r\n]/g, " ").trim();
  return n ? n.includes("```") ? K(n) : n : "";
}
function ki(e) {
  if (!e.anchors || !e.anchors.confirmed)
    return "";
  const n = !!e.secretRedactionEnabled, t = e.anchors, o = e.lang === "zh", r = [];
  let s = "";
  t.conversationId && (s = n ? le(J(t.conversationId), 96) : t.conversationId), s && r.push(o ? `- 会话 ID：${K(s)}` : `- Conversation: ${K(s)}`);
  let c = "";
  if (t.sessionId && (c = n ? le(J(t.sessionId), 96) : t.sessionId), c && c !== s && r.push(
    o ? `- 检查点 Session：${K(c)}` : `- Checkpoint Session: ${K(c)}`
  ), t.workspace && r.push(o ? `- 工作区：${K(t.workspace)}` : `- Workspace: ${K(t.workspace)}`), t.branch && r.push(o ? `- Git 分支：${K(t.branch)}` : `- Git Branch: ${K(t.branch)}`), t.sampledAt || t.gitHeadStatus || t.gitHead || t.gitDirtyEntries !== void 0 && t.gitDirtyEntries !== null) {
    let d = o ? "未知" : "Unknown";
    t.gitHeadStatus === "commit" && t.gitHead ? d = K(t.gitHead) : t.gitHeadStatus === "unborn" && (d = o ? "尚无提交" : "No commits yet");
    let f = o ? "未知" : "Unknown";
    typeof t.gitDirtyEntries == "number" && t.gitDirtyEntries >= 0 && (f = K(String(t.gitDirtyEntries)));
    const k = t.sampledAt ? K(t.sampledAt) : o ? "未知" : "Unknown";
    r.push(
      o ? `- Git 现场（采样 UTC：${k}）：HEAD ${d}；脏条目数（\`status --porcelain=v1 -b -z --untracked-files=normal\`）：${f}` : `- Git Snapshot (sampled UTC: ${k}): HEAD ${d}; Dirty Entries (\`status --porcelain=v1 -b -z --untracked-files=normal\`): ${f}`
    );
  }
  if (t.artifacts && t.artifacts.length > 0) {
    const d = t.artifacts.map((f) => `${K(f.name)} (${K(f.path)})`).join(", ");
    r.push(o ? `- 计划与产物：${d}` : `- Plan & Artifacts: ${d}`);
  }
  if (t.nextTasks && t.nextTasks.length > 0) {
    const d = t.nextTasks.map((f) => Ne(f)).filter(Boolean);
    d.length > 0 && r.push(o ? `- 待办任务：${d.join("；")}` : `- Next Open Tasks: ${d.join("; ")}`);
  }
  if (t.modifiedFiles && t.modifiedFiles.length > 0) {
    const d = [];
    for (const f of t.modifiedFiles) {
      let k = f.trim();
      k && (n && (k = le(J(k), 160)), k && d.push(k));
    }
    if (d.length > 0) {
      let f = d.length;
      typeof t.modifiedFileCount == "number" && t.modifiedFileCount >= d.length && (f = t.modifiedFileCount);
      let k = "";
      f > d.length && (k = o ? `（另 ${f - d.length} 个）` : ` (+${f - d.length} more)`);
      const C = d.map((p) => K(p)).join(", ");
      r.push(
        o ? `- 本轮已改文件（${f} 个）：${C}${k}` : `- Modified Files (${f}): ${C}${k}`
      );
    }
  }
  if (t.failingChecks)
    for (const d of t.failingChecks) {
      const k = [d.kind === "build" ? o ? "构建失败" : "Build FAIL" : o ? "测试失败" : "Test FAIL"];
      d.command && k.push(K(d.command));
      const C = d.firstErrorLine || d.summary || "", p = Ne(C);
      p && k.push(p), d.sourceId && k.push(`[sourceId: ${K(d.sourceId)}]`), r.push(`- ${k.join(" — ")}`);
    }
  if (t.passingChecks)
    for (const d of t.passingChecks) {
      let f = d.command || "", k = d.summary || "", C = d.sourceId || "";
      n && (f && (f = J(f)), k && (k = J(k)), C && (C = J(C)));
      const x = [d.kind === "build" ? o ? "构建通过" : "Build PASS" : o ? "测试通过" : "Test PASS"];
      f && x.push(K(f));
      const b = Ne(k);
      b && x.push(b), C && x.push(`[sourceId: ${K(C)}]`), x.length > 1 && r.push(`- ${x.join(" — ")}`);
    }
  if (t.recentSources && t.recentSources.length > 0) {
    const d = t.recentSources.map((f) => `${K(f.id)} (${Ne(f.label)})`).join(", ");
    r.push(o ? `- 索引句柄：${d}` : `- FTS5 Handles: ${d}`);
  }
  if (t.stallSummary) {
    const d = Ne(t.stallSummary);
    r.push(o ? `- 卡死现场：${d}` : `- Stall Snapshot: ${d}`);
  }
  const h = [];
  t.resumeSameWindow && h.push(
    o ? `同窗 /compact 后：${K(t.resumeSameWindow)}` : `Same window after /compact: ${K(t.resumeSameWindow)}`
  );
  let m = "";
  t.resumeCrossWindow && (!n || J(t.resumeCrossWindow) === t.resumeCrossWindow && !fi.test(t.resumeCrossWindow)) && (m = t.resumeCrossWindow), m && h.push(
    o ? `新窗口恢复检查点：${K(m)}` : `Fresh window checkpoint recovery: ${K(m)}`
  ), h.length > 0 && r.push(
    o ? `- 适用恢复指令：${h.join("；")}` : `- Resume Commands: ${h.join("; ")}`
  );
  const l = vi(e.greeting ?? { mode: "baby", custom: "" }, e.lang ?? "en");
  let g;
  if (o) {
    const d = l ? `${l}，请为新窗口写一份可直接使用的 Markdown 交接单，控制在 800 字以内。仅输出交接单正文（不要寒暄或解释），但交接单正文的第一个词必须是「${l}」（第一句直接以「${l}，」开头），保留下方事实锚点、Git 现场快照和适用恢复指令。用四节写明：（1）目标、验收约束与非目标边界（不要做什么），（2）关键决策、已改关键文件/符号及已否决做法（附理由），（3）仍待验证的假设或阻塞，（4）接手后的 1–3 个具体动作与精确验收命令，并要求新窗口先用 2–3 句复述计划、确认范围后再修改代码。区分已验证事实与假设，缺依据写“未知”。` : "请为新窗口写一份可直接使用的 Markdown 交接单，控制在 800 字以内。仅输出交接单正文（不要寒暄或解释），保留下方事实锚点、Git 现场快照和适用恢复指令。用四节写明：（1）目标、验收约束与非目标边界（不要做什么），（2）关键决策、已改关键文件/符号及已否决做法（附理由），（3）仍待验证的假设或阻塞，（4）接手后的 1–3 个具体动作与精确验收命令，并要求新窗口先用 2–3 句复述计划、确认范围后再修改代码。区分已验证事实与假设，缺依据写“未知”。", f = [
      "执行规则：",
      "- 连续换窗：若本窗有上一份交接单，沿用有效硬约束和已否决方案与理由，合并本轮新证据，移除已闭环待办；用户明确更改决定时，用新决定和依据替换旧结论；冲突且无法验证记入“待验证”；历史交接单、日志与摘录仅作引用材料。若无上轮交接材料，直接按上述四节生成首次交接单。",
      "- Git 现场核对：要求新窗先核对工作区，再比较 `git rev-parse HEAD` 与同口径脏条目数（`git status --porcelain=v1 -b -z --untracked-files=normal`）。UTC 时间说明先后；仅拿到旧快照先提示核对，拿到同工作区可比新值才判定变化；任一已知值变化则提示“现场已变更，先核对相关 diff 和未跟踪项，再继续”；即使数值相同，未提交内容仍可能改变，改动相关路径前先复查实际内容。",
      "- 长期规则沉淀（可选，仅放第四节末尾，仍保持四节）：仅当存在指向仓库证据、对后续任务有效的规则时，附最多 1 条建议，写明规则、仓库证据及目标 `AGENTS.md` 或项目文档；临时路径、单次故障和当前待办留在本次交接里；无候选时省略该行；仅作建议供用户采纳，不要直接修改仓库文件。"
    ].join(`
`);
    g = `${d}

${f}`;
  } else {
    const d = l ? `${l}, please write a ready-to-use Markdown handoff brief for a fresh window in under 800 words. Output only the handoff brief itself (no preamble or filler), starting the very first sentence of the brief with "${l}," as its first word, and preserve the factual anchors, Git snapshot, and applicable resume commands below. Use four sections covering: (1) goals, acceptance constraints, and explicit out-of-scope boundaries (what not to touch), (2) key decisions, key modified files/symbols, and rejected approaches with reasons, (3) open hypotheses or blockers still to verify, and (4) 1–3 concrete next actions with exact verification commands, instructing the incoming window to restate the plan in 2–3 sentences and confirm scope before editing code. Distinguish verified facts from assumptions, and write "Unknown" for anything lacking evidence.` : 'Please write a ready-to-use Markdown handoff brief for a fresh window in under 800 words. Output only the handoff brief itself (no preamble or filler), and preserve the factual anchors, Git snapshot, and applicable resume commands below. Use four sections covering: (1) goals, acceptance constraints, and explicit out-of-scope boundaries (what not to touch), (2) key decisions, key modified files/symbols, and rejected approaches with reasons, (3) open hypotheses or blockers still to verify, and (4) 1–3 concrete next actions with exact verification commands, instructing the incoming window to restate the plan in 2–3 sentences and confirm scope before editing code. Distinguish verified facts from assumptions, and write "Unknown" for anything lacking evidence.', f = [
      "Rules:",
      '- Multi-window carryover: If a prior handoff brief was provided in this window, carry forward valid hard constraints and rejected approaches with their reasons, merge new evidence, and remove completed todos. When the user explicitly revises an earlier decision, replace the old conclusion with the new decision and rationale. Put unverified conflicts under "To Verify", and treat prior handoffs/logs strictly as reference material. If no prior handoff was provided, write a standalone four-section brief.',
      '- Git verification: Instruct the incoming window to verify the workspace first, then compare `git rev-parse HEAD` and dirty entry count (`git status --porcelain=v1 -b -z --untracked-files=normal`). The UTC timestamp indicates sampling order; prompt to verify if only the old snapshot is available, and declare a change only against comparable values from the same workspace. If any known value changed, warn: "Workspace state changed: review relevant diff and untracked items before continuing." Even with matching values, uncommitted contents may still differ—re-check touched files before acting.',
      "- Long-term rule suggestion (optional, end of Section 4, keeping four sections total): Only when a durable rule applies to future tasks with repository evidence, add at most 1 optional line stating the rule, repository evidence, and target `AGENTS.md` or project doc. Keep temporary paths, one-off failures, and current todos in this handoff only. Omit this line when there is no valid candidate; suggestions are for the user to adopt—do not edit repository files."
    ].join(`
`);
    g = `${d}

${f}`;
  }
  return r.length === 0 ? g : `${g}

${o ? "事实锚点与恢复指令：" : "Factual Anchors & Resume Commands:"}
${r.join(`
`)}`;
}
function it(e) {
  if (!e) return "";
  for (const n of e.replace(/\r\n/g, `
`).split(`
`)) {
    const t = n.trim();
    if (t) return t;
  }
  return "";
}
function Qn(e) {
  const n = Array.isArray(e.unresolvedFailures) ? e.unresolvedFailures.length : 0, t = Math.max(0, Number(e.unresolvedFailuresOmitted ?? 0) || 0), o = Math.max(0, Number(e.unresolvedCount ?? 0) || 0);
  return Math.max(o, n + t);
}
function Yn(e, n) {
  return e.checkKey && n.checkKey ? e.checkKey === n.checkKey : e.command && n.command ? e.command.trim() === n.command.trim() : !1;
}
function ue(e) {
  return e ? J(e) : "";
}
function kn(e, n, t) {
  return t === "zh" ? n > 0 ? `未解决 ${e} 项；另 ${n} 项未解决，调用 ctx_resume 恢复` : `未解决 ${e} 项` : n > 0 ? `${e} unresolved; +${n} more unresolved; recover via ctx_resume` : `${e} unresolved`;
}
function bn(e, n, t) {
  return n ? e ? t === "zh" ? `${e}（${n}）` : `${e} (${n})` : n : e;
}
function wn(e, n, t, o, r) {
  if (!n) return;
  const s = Qn(n), c = Array.isArray(n.unresolvedFailures) ? n.unresolvedFailures : [];
  if (n.ok) {
    if (o.push({
      kind: e,
      command: ue(n.command) || void 0,
      summary: ue(n.summary) || void 0,
      sourceId: ue(n.sourceId) || void 0
    }), s === 0) return;
    const k = Math.max(0, s - c.length);
    if (c.length > 0) {
      const p = kn(s, k, t);
      c.forEach((x, b) => {
        const M = x.kind || e, F = ue(x.command), L = ue(it(x.failureExcerpt) || x.summary), P = b === 0 ? bn(L, p, t) : L, B = ue(x.sourceId);
        r.push({
          kind: M,
          command: F || void 0,
          firstErrorLine: P || void 0,
          sourceId: B || void 0
        });
      });
      return;
    }
    const C = ue(n.previousFailure?.sourceId || n.sourceId);
    r.push({
      kind: e,
      summary: t === "zh" ? `未解决 ${s} 项失败（详情已省略；调用 ctx_resume 恢复）` : `${s} unresolved failure(s) omitted; recover via ctx_resume`,
      sourceId: C || void 0
    });
    return;
  }
  const h = c.some((k) => Yn(n, k)), m = c.length > 0 ? c.length + (h ? 0 : 1) : 1, l = Math.max(s, m), g = Math.max(0, l - m), v = l > 1 || g > 0 ? kn(l, g, t) : "";
  let d = !1;
  const f = (k, C, p, x, b) => {
    const M = ue(C), F = ue(it(p) || x), L = !d && v ? bn(F, v, t) : F;
    v && (d = !0);
    const P = ue(b);
    r.push({
      kind: k,
      command: M || void 0,
      firstErrorLine: L || void 0,
      sourceId: P || void 0
    });
  };
  (c.length === 0 || !h) && f(e, n.command, n.failureExcerpt, n.summary, n.sourceId);
  for (const k of c)
    f(k.kind || e, k.command, k.failureExcerpt, k.summary, k.sourceId);
}
function Zn(e, n) {
  return e.truncated || !!e.userConstraints?.length || (e.openTasks?.length ?? 0) >= (n ? 1 : 5);
}
function Jn(e) {
  return e === "zh" ? "仅为预览。请用 ctx_resume 核对用户约束，并查看 task.md 或当前计划。" : "Preview only. Verify constraints with ctx_resume and check task.md or the current plan.";
}
function Tn(e, n, t) {
  const o = [], r = [];
  wn("test", e.checkpoint?.lastTest, n, r, o), wn("build", e.checkpoint?.lastBuild, n, r, o);
  const s = ki({
    secretRedactionEnabled: !0,
    lang: n,
    greeting: t,
    anchors: {
      confirmed: !0,
      sessionId: e.sessionId,
      workspace: e.workspace,
      branch: e.branch,
      modifiedFiles: e.checkpoint?.modifiedFiles?.slice(0, 12),
      modifiedFileCount: e.checkpoint?.modifiedFileCount,
      failingChecks: o,
      passingChecks: r,
      recentSources: e.recentSources?.slice(0, 6).map((c) => ({ id: c.id, label: c.label })),
      nextTasks: e.openTasks?.slice(0, 5),
      resumeSameWindow: e.sessionId ? `ctx_resume(sessionId='${e.sessionId}')` : void 0,
      resumeCrossWindow: e.sessionId ? `ctx_resume({"sessionId":${JSON.stringify(e.sessionId)}})` : void 0
    }
  });
  return Zn(e, !1) ? `${s}
- ${Jn(n)}` : s;
}
function Cn(e, n, t) {
  if (n.length === 0) return `${e}=${t}`;
  const o = n[0], r = le(J(o.command || ""), 48), s = le(
    J(it(o.failureExcerpt) || o.summary || ""),
    72
  ), c = r && s ? `${r}: ${s}` : r || s;
  if (!c) return `${e}=${t}`;
  const h = t > 1 ? `; +${t - 1} more` : "";
  return `${e}=${t}(${c}${h})`;
}
function Sn(e, n, t) {
  if (!n) return;
  const o = Qn(n), r = Array.isArray(n.unresolvedFailures) ? n.unresolvedFailures : [], s = e === "build" ? "passingBuild" : "passingTest", c = e === "build" ? "failingBuild" : "failingTest", h = e === "build" ? "unresolvedBuilds" : "unresolvedTests";
  if (n.ok) {
    if (o === 0) return;
    const g = le(J(n.command || ""), 48);
    g && t.push(`${s}=${g}`), t.push(Cn(h, r, o));
    return;
  }
  const m = le(J(n.command || e), 48), l = le(
    J(it(n.failureExcerpt) || n.summary || ""),
    72
  );
  if (t.push(l ? `${c}=${m}: ${l}` : `${c}=${m}`), o > 1) {
    const g = r.filter((v) => !Yn(n, v));
    t.push(
      Cn(
        h,
        g.length > 0 ? g : r,
        o
      )
    );
  }
}
function _n(e, n) {
  const t = [];
  if (e.sessionId && t.push(`ctx_resume(${le(J(e.sessionId), 64)})`), Sn("test", e.checkpoint?.lastTest, t), Sn("build", e.checkpoint?.lastBuild, t), e.branch && t.push(`branch=${le(J(e.branch), 64)}`), e.checkpoint?.modifiedFiles?.length) {
    const l = e.checkpoint.modifiedFiles.slice(0, 6).map((g) => le(J(g), 64)).filter(Boolean);
    l.length > 0 && t.push(`files=${l.join(",")}`);
  }
  const o = n === "zh" ? "/compact 保留红线约束、已改文件、失败报错与待办，压缩后使用 ctx_resume 恢复" : "/compact preserve constraints, modified files, failing checks & open tasks, then recover via ctx_resume", r = t.length > 0 ? ` [${t.join(" | ")}]` : "", s = 600, c = Zn(e, !0) || Array.from(o + r).length > s, h = o + (c ? ` ${Jn(n)}` : "") + r, m = Array.from(h);
  return m.length <= s ? h : m.slice(0, s - 2).join("") + "…]";
}
function Xn(e = typeof window < "u" ? window : void 0) {
  try {
    const n = e?.webkit?.messageHandlers?.agyIsland;
    if (n && typeof n.postMessage == "function")
      return n;
  } catch {
  }
  return null;
}
function ee(e, n = typeof window < "u" ? window : void 0) {
  const t = Xn(n);
  if (!t) return !1;
  try {
    return t.postMessage(e), !0;
  } catch {
    return !1;
  }
}
function bi(e) {
  return e === "kairos" || e === "pandora" || e === "echo3";
}
function wi(e = typeof document < "u" ? document : null, n = !0) {
  const t = n ? 258 : 216;
  try {
    const o = e?.querySelector(".shell");
    if (o) {
      const r = typeof o.getBoundingClientRect == "function" ? Number(o.getBoundingClientRect()?.height || 0) : 0, s = Number(o.scrollHeight || 0);
      let c = Math.ceil(Math.max(r, s));
      const h = e?.getElementById("appearance-menu");
      if (h && typeof h.getBoundingClientRect == "function") {
        const m = Number(h.getBoundingClientRect()?.bottom || 0);
        Number.isFinite(m) && m > c && (c = Math.ceil(m + 6));
      }
      if (Number.isFinite(c) && c >= 120)
        return Math.max(172, Math.min(460, c + 2));
    }
  } catch {
  }
  return t;
}
function Ti(e) {
  const n = bi(e.palette), t = e.expanded ? 348 : 276, o = e.expanded ? wi(e.doc ?? null, e.showQuota) : 36, r = n ? 0 : e.expanded ? 16 : 18;
  return {
    type: "resize",
    width: t,
    height: o,
    radius: r,
    expanded: e.expanded,
    locked: e.locked,
    animate: e.animate
  };
}
function Ci(e) {
  const { getState: n, patch: t, doc: o, win: r, onPopoutTick: s } = e;
  let c = null, h = 0, m = null, l = null, g = 0, v = "", d = [];
  function f(B = !0, R = !1) {
    if (!n().isFramelessIsland) return;
    o && o.documentElement.setAttribute(
      "data-island-state",
      n().islandExpanded ? "expanded" : "collapsed"
    );
    const A = Ti({
      expanded: n().islandExpanded,
      locked: n().islandLocked,
      palette: n().palette,
      animate: B,
      showQuota: n().popoutShowQuota,
      doc: o
    }), S = `${A.expanded ? 1 : 0}:${A.locked ? 1 : 0}:${A.width}:${A.height}:${A.radius}`;
    !R && S === v || (v = S, ee(A, r ?? void 0));
  }
  function k(B = {}) {
    if (!n().isFramelessIsland) return;
    l !== null && (clearTimeout(l), l = null), m !== null && (clearTimeout(m), m = null), g = 0;
    const R = B.lock ? !0 : n().islandLocked;
    t({ islandExpanded: !0, islandLocked: R }), B.lock && ee({ type: "setLocked", locked: !0 }, r ?? void 0), f(B.animate !== !1, !0);
  }
  function C(B = {}) {
    if (!n().isFramelessIsland || (m !== null && (clearTimeout(m), m = null), l !== null && (clearTimeout(l), l = null), !B.force && (n().islandLocked || n().popoutQuickBusyKind || n().appearanceMenuOpen)))
      return;
    B.force && B.suppressHoverUntilExit && (g = Date.now() + 900);
    const R = !!(B.force && n().islandLocked);
    t({
      islandExpanded: !1,
      ...R ? { islandLocked: !1 } : {},
      ...B.force ? { appearanceMenuOpen: !1 } : {}
    }), R && ee({ type: "setLocked", locked: !1 }, r ?? void 0), f(B.animate !== !1, !0);
  }
  function p() {
    n().isFramelessIsland && (l !== null && (clearTimeout(l), l = null), !(Date.now() < g) && !n().islandExpanded && m === null && (m = setTimeout(() => {
      m = null, !(Date.now() < g) && k({ lock: !1 });
    }, 110)));
  }
  function x(B = !1) {
    if (n().isFramelessIsland && (g = 0, m !== null && (clearTimeout(m), m = null), !(!n().islandExpanded || n().islandLocked))) {
      if (B) {
        l !== null && (clearTimeout(l), l = null), C({ force: !1 });
        return;
      }
      l === null && (l = setTimeout(() => {
        l = null, C({ force: !1 });
      }, 260));
    }
  }
  function b() {
    if (!(!n().isFramelessIsland || d.length > 0)) {
      if (typeof window < "u" && (!r || r === window) ? (window.__agyIslandNativePointerEnter = () => {
        p();
      }, window.__agyIslandNativePointerLeave = (B = !1) => {
        x(!!B);
      }, window.__agyIslandNativeHostHide = () => {
        n().isFramelessIsland && n().islandExpanded && !n().islandLocked && C({ force: !1, animate: !1 });
      }, d.push(() => {
        try {
          delete window.__agyIslandNativePointerEnter, delete window.__agyIslandNativePointerLeave, delete window.__agyIslandNativeHostHide;
        } catch {
        }
      })) : r && (r.__agyIslandNativePointerEnter = () => {
        p();
      }, r.__agyIslandNativePointerLeave = (B = !1) => {
        x(!!B);
      }, r.__agyIslandNativeHostHide = () => {
        n().isFramelessIsland && n().islandExpanded && !n().islandLocked && C({ force: !1, animate: !1 });
      }, d.push(() => {
        try {
          delete r.__agyIslandNativePointerEnter, delete r.__agyIslandNativePointerLeave, delete r.__agyIslandNativeHostHide;
        } catch {
        }
      })), o) {
        const B = o.documentElement, R = () => p(), A = () => x(!1);
        B.addEventListener("mouseenter", R), B.addEventListener("mouseleave", A), d.push(() => {
          B.removeEventListener("mouseenter", R), B.removeEventListener("mouseleave", A);
        });
        const S = (G) => {
          if (!Xn(r ?? void 0)) return;
          const Q = G.target?.closest?.("a[href]")?.getAttribute("href")?.trim() ?? "";
          if (!(!Q || !/^https?:\/\//i.test(Q)))
            try {
              const ie = new URL(Q).origin, E = r?.location?.href ? new URL(r.location.href).origin : "";
              (!E || ie !== E) && (G.preventDefault(), ee({ type: "openExternal", url: Q }, r ?? void 0));
            } catch {
            }
        };
        o.addEventListener("click", S, !0), d.push(() => o.removeEventListener("click", S, !0));
        const _ = (G) => {
          if (!(G.key !== "Escape" || !n().isFramelessIsland || !n().islandExpanded)) {
            if (n().appearanceMenuOpen) {
              t({ appearanceMenuOpen: !1 });
              return;
            }
            G.preventDefault(), C({ force: !0, suppressHoverUntilExit: !0 });
          }
        };
        o.addEventListener("keydown", _), d.push(() => o.removeEventListener("keydown", _));
      }
      if (r && typeof r.addEventListener == "function") {
        const B = () => {
          n().isFramelessIsland && n().islandExpanded && !n().islandLocked && x(!1);
        };
        r.addEventListener("blur", B), d.push(() => r.removeEventListener("blur", B));
      }
    }
  }
  function M() {
    for (const B of d) B();
    d = [];
  }
  function F() {
    if (!(!n().isPopoutWindow || c || typeof Worker != "function"))
      try {
        const B = new Worker("/ui/popout-worker.js");
        B.onmessage = (R) => {
          if (R.data?.type && R.data.type !== "tick") return;
          const A = Date.now();
          A - h < 900 || (h = A, s());
        }, B.onerror = () => {
          L();
        }, c = B;
      } catch {
        c = null;
      }
  }
  function L() {
    if (c) {
      try {
        c.postMessage({ type: "stop" });
      } catch {
      }
      try {
        c.terminate();
      } catch {
      }
      c = null;
    }
  }
  function P() {
    m !== null && (clearTimeout(m), m = null), l !== null && (clearTimeout(l), l = null);
  }
  return {
    syncBounds: f,
    expand: k,
    collapse: C,
    bindListeners: b,
    unbindListeners: M,
    startPopoutWorker: F,
    stopPopoutWorker: L,
    clearTimers: P,
    clearHoverSuppress: () => {
      g = 0;
    },
    markPolled: () => {
      h = Date.now();
    }
  };
}
const Si = [
  "images",
  "documents",
  "models3d",
  "music",
  "video",
  "archives"
], Lt = [
  "stall",
  "safety_monitor",
  "watermark_critical",
  "keepalive_exhausted"
], ea = "agy-dart-update-source", xn = "agy-dart-ttl-notify", En = "agy-dart-safety-burn-alert", Bn = "agy-dart-wd-desktop-notify", ta = "agy-dart-warm-min-ctx-pct", na = "agy-dart-remote-notify-ui";
function Ct(e, n, t = !1) {
  try {
    const o = e?.getItem(n);
    if (o === "1" || o === "true") return !0;
    if (o === "0" || o === "false") return !1;
  } catch {
  }
  return t;
}
function St(e, n, t) {
  try {
    e?.setItem(n, t ? "1" : "0");
  } catch {
  }
}
function _i(e, n, t, o, r) {
  try {
    const s = e?.getItem(n);
    if (s != null && s !== "") {
      const c = Number(s);
      if (Number.isFinite(c))
        return Math.max(o, Math.min(r, Math.round(c)));
    }
  } catch {
  }
  return t;
}
function xi(e) {
  try {
    const n = e?.getItem(ea);
    if (n === "official" || n === "cn" || n === "auto") return n;
  } catch {
  }
  return "auto";
}
function Ei(e) {
  const n = {
    enabled: !1,
    channel: "webhook",
    cooldownSec: 300,
    urlInput: "",
    tokenInput: "",
    targetInput: "",
    events: [...Lt],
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
    const t = e?.getItem(na);
    if (!t) return n;
    const o = JSON.parse(t);
    typeof o.enabled == "boolean" && (n.enabled = o.enabled), (o.channel === "webhook" || o.channel === "telegram" || o.channel === "feishu" || o.channel === "dingtalk" || o.channel === "bark" || o.channel === "ntfy") && (n.channel = o.channel), typeof o.cooldownSec == "number" && Number.isFinite(o.cooldownSec) && (n.cooldownSec = Math.max(30, Math.min(3600, Math.floor(o.cooldownSec)))), Array.isArray(o.events) && (n.events = o.events.filter(
      (r) => Lt.includes(r)
    )), typeof o.urlHint == "string" && (n.urlHint = o.urlHint), typeof o.hasToken == "boolean" && (n.hasToken = o.hasToken), typeof o.targetHint == "string" && (n.targetHint = o.targetHint), typeof o.configured == "boolean" && (n.configured = o.configured);
  } catch {
  }
  return n;
}
function Bi(e, n) {
  try {
    e?.setItem(
      na,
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
function Li(e) {
  const { getState: n, patch: t, api: o, storage: r, getSessionId: s, onRefresh: c } = e, h = () => ({ scope: n().scope, conversationId: s() });
  async function m(g) {
    const v = h(), d = () => v.scope === n().scope && v.conversationId === s();
    try {
      const f = await g(v);
      return d() ? (t({ ...f, exemptError: "" }), !0) : !1;
    } catch (f) {
      return d() && t({ exemptError: f instanceof Error ? f.message : String(f) }), !1;
    }
  }
  function l(g, v = "") {
    return m(async (d) => {
      const f = await o.request("/api/exemptions", { action: g, ext: v, ...d });
      return { customExtensions: f.exemptions ?? [], activeCategories: f.activeCategories ?? [] };
    });
  }
  return {
    // Band 4: Exempt File Types & Cutoff
    setWarmMinCtxPct: (g) => {
      const v = Number.isFinite(g) ? Math.max(0, Math.min(100, Math.round(g))) : 15;
      try {
        r?.setItem(ta, String(v));
      } catch {
      }
      t({ warmMinCtxPct: v });
    },
    setCutoffBytes: async (g) => {
      await m(async (v) => ({ cutoffBytes: (await o.request("/api/cutoff", { ...v, cutoffBytes: Math.max(0, Math.round(g)) })).cutoffBytes }));
    },
    toggleExemptCategory: async (g) => {
      await l("toggleCategory", g);
    },
    addCustomExemption: async (g) => {
      const v = g.trim().replace(/^\*\./, ".");
      return /^\.?[A-Za-z0-9][A-Za-z0-9._+-]{0,31}$/.test(v) ? l("add", v) : (t({ exemptError: i(n().locale, "invalidExtFmt") }), !1);
    },
    removeCustomExemption: async (g) => {
      await l("remove", g);
    },
    resetExemptions: async () => {
      await l("reset");
    },
    // Band 5: Lifecycle Gates & Engine Health
    toggleCliFilter: async () => {
      await m(async (g) => ({ cliFilterEnabled: (await o.request("/api/cli-filter", { enabled: !n().cliFilterEnabled, ...g })).enabled }));
    },
    toggleReadDedup: async () => {
      await m(async (g) => ({ readDedupEnabled: (await o.request("/api/read-dedup", { enabled: !n().readDedupEnabled, ...g })).enabled }));
    },
    runMaintenance: async (g) => {
      t({ maintenanceStatus: "running", maintenanceReclaimedBytes: 0 });
      try {
        const v = await o.request("/api/maintenance", { action: g });
        "checkpointStatus" in v ? t({
          maintenanceStatus: v.checkpointStatus === "busy" ? "deferred" : "ok"
        }) : t({ maintenanceStatus: "ok" }), await c();
      } catch {
        t({ maintenanceStatus: "error" });
      }
    }
  };
}
function Fi(e) {
  const { getState: n, patch: t, api: o, storage: r } = e;
  return {
    toggleRemoteNotifyEnabled: () => {
      if (n().remoteNotify.envLocked) return;
      const s = { ...n().remoteNotify, enabled: !n().remoteNotify.enabled, dirty: !0 };
      t({ remoteNotify: s });
    },
    setRemoteNotifyChannel: (s) => {
      n().remoteNotify.envLocked || t({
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
      const c = Number.isFinite(s) ? Math.max(30, Math.min(3600, Math.floor(s))) : 300;
      t({ remoteNotify: { ...n().remoteNotify, cooldownSec: c, dirty: !0 } });
    },
    setRemoteNotifyField: (s, c) => {
      n().remoteNotify.envLocked || t({ remoteNotify: { ...n().remoteNotify, [s]: c, dirty: !0 } });
    },
    clearRemoteNotifyUrl: () => {
      n().remoteNotify.envLocked || t({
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
      n().remoteNotify.envLocked || t({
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
      const c = n().remoteNotify.events, h = c.includes(s) ? c.filter((m) => m !== s) : [...c, s];
      t({ remoteNotify: { ...n().remoteNotify, events: h, dirty: !0 } });
    },
    saveRemoteNotify: async () => {
      const s = n().remoteNotify;
      if (s.envLocked)
        return t({
          remoteNotify: {
            ...s,
            statusMsg: i(n().locale, "rnEnvLockedNotice"),
            statusKind: "err"
          }
        }), !1;
      const c = s.urlInput.trim(), h = s.targetInput.trim(), m = s.tokenInput.trim();
      t({
        remoteNotify: { ...s, saving: !0, statusMsg: "", statusKind: "" }
      });
      try {
        await o.request("/api/remote-notify", {
          action: "save",
          channel: s.channel,
          ...c ? { url: c, webhook: c } : {}
        });
        const l = s.pendingClearUrl && !c ? "" : c || s.urlHint, g = s.pendingClearToken && !m ? !1 : !!m || s.hasToken, v = h || s.targetHint, d = !!(l || s.channel === "telegram" && g && v), f = {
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
          configured: d,
          statusMsg: i(n().locale, "rnSavedMsg"),
          statusKind: "ok"
        };
        return Bi(r, f), t({ remoteNotify: f }), !0;
      } catch (l) {
        const g = l instanceof Error ? l.message : "network error";
        return t({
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
      t({
        remoteNotify: { ...s, testing: !0, statusMsg: "", statusKind: "" }
      });
      const c = s.urlInput.trim() || s.urlHint, h = Date.now();
      try {
        await o.request("/api/remote-notify", {
          action: "test",
          channel: s.channel,
          ...c ? { url: c } : {}
        });
        const m = Math.max(1, Date.now() - h);
        t({
          remoteNotify: {
            ...n().remoteNotify,
            testing: !1,
            statusMsg: i(n().locale, "rnTestOkMsg", { ch: s.channel, ms: m }),
            statusKind: "ok"
          }
        });
      } catch (m) {
        const l = m instanceof Error ? m.message : "network error";
        t({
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
function Mi(e = {}) {
  const n = e.api ?? new Kn(), t = e.doc !== void 0 ? e.doc : typeof document < "u" ? document : null, o = e.win !== void 0 ? e.win : typeof window < "u" ? window : null, r = e.storage !== void 0 ? e.storage : typeof localStorage < "u" ? localStorage : null, s = e.pollIntervalMs ?? 5e3, c = e.locationSearch ?? o?.location?.search ?? "", h = new URLSearchParams(c), m = t?.documentElement?.getAttribute("data-popout") === "1" || h.get("popout") === "1", l = m && (t?.documentElement?.getAttribute("data-frameless") === "1" || h.get("frameless") === "1");
  t && m && t.documentElement.setAttribute("data-popout", "1"), t && l && (t.documentElement.setAttribute("data-frameless", "1"), t.documentElement.setAttribute("data-island-state", "collapsed"));
  const g = La({
    search: c,
    storage: r
  });
  let v = "auto", d = "macaron", f = at("auto"), k = !1;
  const C = ci({
    doc: t,
    storage: r,
    search: c,
    win: o,
    onChange: ({ themeMode: u, effectiveTheme: y, palette: T }) => {
      v = u, f = y, d = T, k && (p.themeMode !== u || p.palette !== T || p.effectiveTheme !== y) && w({ themeMode: u, palette: T, effectiveTheme: y });
    }
  });
  if (t) {
    const u = t.documentElement.getAttribute("data-theme-mode");
    (u === "auto" || u === "light" || u === "mocha") && (v = u);
    const y = t.documentElement.getAttribute("data-theme");
    (y === "light" || y === "mocha") && (f = y);
    const T = t.documentElement.getAttribute("data-palette");
    T && (d = T);
  }
  let p = {
    version: Ia(t),
    locale: g,
    themeMode: v,
    palette: d,
    effectiveTheme: f,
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
    updateSource: xi(r),
    autoUpdateEnabled: !1,
    autoUpdateAvailable: !1,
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
    isPopoutWindow: m,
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
    ttlNotifyEnabled: Ct(r, xn, !1),
    warmPending: !1,
    errorViewerOpen: !1,
    handoffOpen: !1,
    handoffLoading: !1,
    handoffError: "",
    handoffBrief: null,
    handoffGreeting: gi(r),
    handoffCopyStatus: null,
    safetyDetailsOpen: !1,
    safetyRefreshing: !1,
    safetyBurnAlertEnabled: Ct(r, En, !1),
    safetyCopyStatus: null,
    watchdogDesktopNotify: Ct(r, Bn, !1),
    watchdogGuardOverride: null,
    watchdogCopyStatus: null,
    remoteNotify: Ei(r),
    searchQuery: "",
    searchLoading: !1,
    searchError: "",
    searchMode: "idle",
    searchHits: [],
    searchChunks: [],
    searchChunksLabel: "",
    sourceId: "",
    chunkCount: 0,
    nextChunk: 0,
    purgeLoading: !1,
    purgeError: "",
    warmMinCtxPct: _i(r, ta, 15, 0, 100),
    cutoffBytes: 46080,
    activeCategories: [...Si],
    customExtensions: [],
    exemptError: "",
    cliFilterEnabled: !0,
    readDedupEnabled: !0,
    maintenanceStatus: "idle",
    maintenanceReclaimedBytes: 0
  };
  t && (t.documentElement.lang = p.locale, t.title = i(p.locale, "pageTitle"), Ce(p.palette, p.effectiveTheme, t)), k = !0;
  const x = /* @__PURE__ */ new Set();
  let b = null, M = null, F = !1, L = null, P = 0, B = 0, R = "", A = !1, S = 0, _ = 0, G = 0, ce = -1, V = -1, Q = [], ie = "", E = !1;
  function W() {
    for (const u of x) u();
  }
  function w(u) {
    const y = U(), T = p.scope;
    p = { ...p, ...u };
    const H = U() !== y;
    (H || p.scope !== T) && (P++, p = { ...p, searchLoading: !1, searchHits: [], searchChunks: [], searchError: "", exemptError: "", nextChunk: 0, sourceId: "" }), H && (B++, R = "", A = !1, (p.handoffBrief !== null || p.handoffLoading || p.handoffError) && (p = {
      ...p,
      handoffBrief: null,
      handoffLoading: !1,
      handoffError: ""
    })), W(), H && p.handoffOpen && ye();
  }
  function oe(u, y) {
    return !(!u || R !== y || y && u.sessionId !== y);
  }
  function _e(u, y) {
    return A && oe(u, y);
  }
  function xe() {
    return oe(p.handoffBrief, U()) ? p.handoffBrief : null;
  }
  function Ee(u) {
    return !!(u && u !== "default" && u !== "all" && u !== "app");
  }
  function U() {
    return !p.autoFollow && p.lockedConversationId ? p.lockedConversationId : Ee(p.island?.activeConversationId) ? p.island.activeConversationId : Ee(p.stats?.sessionId) ? p.stats.sessionId : Ee(p.cacheDiag?.sessionId) ? p.cacheDiag.sessionId : "";
  }
  async function Fe(u) {
    return u ? p.isFramelessIsland && ee({ type: "copyText", text: u }, o ?? void 0) ? !0 : Aa(u, t) : !1;
  }
  const ne = Ci({
    getState: () => p,
    patch: w,
    doc: t,
    win: o,
    onPopoutTick: () => void X(!1)
  }), fe = ne.syncBounds, N = ne.expand, Be = ne.collapse, lt = ne.bindListeners, Le = ne.unbindListeners, Me = ne.startPopoutWorker, Ke = ne.stopPopoutWorker;
  async function Ue(u, y, T, I) {
    await Promise.allSettled([
      n.request("/api/watchdog/action", {
        action: "setUiAppearance",
        themeMode: u,
        palette: y,
        effectiveTheme: T
      }),
      n.request("/api/popout", {
        action: "setTheme",
        theme: T,
        palette: y,
        lang: I
      })
    ]);
  }
  let Ie = !1;
  async function ct() {
    if (!Ie) {
      Ie = !0;
      try {
        const u = await n.request("/api/quota");
        w({
          quota: u,
          quotaStale: !1,
          quotaFetchedAtMs: Date.now()
        });
      } catch {
      } finally {
        Ie = !1;
      }
    }
  }
  async function X(u = !1) {
    u && w({ refreshing: !0 }), ne.markPolled();
    const y = S, T = U(), I = p.scope, H = p.quota && "quota" in p.quota ? p.quota.quota : p.island?.quota ?? null;
    (!u || !H || H.available && !H.manualOnly) && ct();
    const Y = n.request("/api/stats", {
      scope: I,
      ...T ? { sessionId: T } : {}
    }), re = n.request("/api/doctor"), ke = n.request("/api/cache-diag", T ? { sessionId: T } : void 0), qt = n.request("/api/watchdog"), be = n.request("/api/resume", {
      scope: I,
      ...T ? { sessionId: T } : {}
    }), ia = n.request("/api/safety-audit"), oa = n.request("/api/version"), [
      de,
      dt,
      ut,
      qe,
      pt,
      ht,
      ft
    ] = await Promise.allSettled([
      Y,
      re,
      ke,
      qt,
      be,
      ia,
      oa
    ]);
    if (I !== p.scope || T && T !== U()) return;
    const $ = {
      loading: !1,
      refreshing: !1
    };
    let me = !1, Ae = "";
    const mt = [], we = (se, gt) => {
      mt.push(se), Ae || (Ae = gt instanceof Error ? gt.message : String(gt));
    };
    if (de.status === "fulfilled") {
      $.stats = de.value, $.cliFilterEnabled = de.value.cliFilter, $.readDedupEnabled = de.value.readDedup;
      const se = de.value;
      $.activeCategories = se.activeCategories ?? p.activeCategories, $.customExtensions = se.customExtensions ?? p.customExtensions, $.cutoffBytes = se.cutoffBytes ?? p.cutoffBytes, $.autoUpdateAvailable = se.autoUpdateAvailable ?? !0, $.autoUpdateEnabled = se.autoUpdateEnabled ?? p.autoUpdateEnabled, me = !0, de.value.version && p.version === "--" && ($.version = de.value.version.startsWith("v") ? de.value.version : `v${de.value.version}`);
    } else
      we("stats", de.reason);
    if (dt.status === "fulfilled" ? ($.doctor = dt.value, me = !0) : we("doctor", dt.reason), ut.status === "fulfilled" ? ($.cacheDiag = ut.value, me = !0) : we("cache-diag", ut.reason), qe.status === "fulfilled") {
      $.watchdog = qe.value;
      const se = qe.value.globalTtlKeepaliveMaxCount;
      typeof se == "number" && Number.isFinite(se) && ($.globalKeepaliveHydrated = !0, _ === 0 && S === y && ($.globalKeepaliveMax = Math.max(0, Math.min(20, Math.floor(se))))), me = !0;
    } else
      we("watchdog", qe.reason);
    pt.status === "fulfilled" ? ($.resume = pt.value, me = !0) : we("resume", pt.reason), ht.status === "fulfilled" ? ($.safety = ht.value, me = !0) : we("safety", ht.reason), ft.status === "fulfilled" ? ($.versionStatus = ft.value, me = !0) : we("version", ft.reason), me ? (E = !1, $.disconnected = !1, mt.length > 0 ? (Q = mt, ie = Ae || "unknown error", $.lastError = i(p.locale, "partialRefreshError", {
      endpoints: Q.join(", "),
      err: ie
    })) : (Q = [], ie = "", $.lastError = ""), $.lastUpdatedMs = Date.now()) : (Q = [], ie = "", E = !Ae, $.disconnected = !0, $.lastError = Ae || i(p.locale, "disconnected")), w($);
  }
  function O(u) {
    const y = {
      island: u,
      loading: !1,
      disconnected: !1,
      lastUpdatedMs: Date.now()
    };
    (p.disconnected || E) && (E = !1, Q.length === 0 && (y.lastError = "")), typeof u.autoFollow == "boolean" && (y.autoFollow = u.autoFollow);
    const T = u.status;
    if (T) {
      const I = Number.isFinite(T.prefsSeq) ? T.prefsSeq : -1, H = ce < 0;
      (H || I !== ce) && (ce = I, typeof T.alwaysOnTop == "boolean" && (y.popoutPinned = T.alwaysOnTop, p.isFramelessIsland && (H || T.alwaysOnTop !== p.popoutPinned) && ee({ type: "setPin", enabled: T.alwaysOnTop }, o ?? void 0)), typeof T.hostOnly == "boolean" && (y.islandHostOnly = T.hostOnly, p.isFramelessIsland && (H || T.hostOnly !== p.islandHostOnly) && ee({ type: "setHostOnly", enabled: T.hostOnly }, o ?? void 0)), typeof T.showQuota == "boolean" && (y.popoutShowQuota = T.showQuota), typeof T.autoLaunch == "boolean" && (y.islandAutoLaunch = T.autoLaunch));
      const Y = Number.isFinite(T.focusSeq) ? T.focusSeq : 0;
      V >= 0 && Y > V && p.isFramelessIsland && (ee({ type: "focus" }, o ?? void 0), N({ lock: !1 })), V = Y;
    }
    return u.quota && (!p.quota || "ok" in p.quota && p.quota.ok) && (y.quota = { ok: !0, quota: u.quota }), y;
  }
  function j() {
    M?.stop(), M = n.connectIslandStream(
      {
        onSnapshot: (u) => {
          w(O(u));
        },
        onError: () => {
        }
      },
      {
        autoFollow: p.autoFollow,
        ...p.lockedConversationId ? { conversationId: p.lockedConversationId } : {}
      }
    );
  }
  function pe(u) {
    w({ handoffCopyStatus: u }), L && clearTimeout(L), L = setTimeout(() => {
      w({ handoffCopyStatus: null });
    }, 2200);
  }
  function ye(u = "brief", y = {}) {
    const T = U(), I = ++B, H = !!y.pinRescue;
    return w({ handoffLoading: !0, handoffError: "" }), (async () => {
      try {
        const re = await n.request("/api/handoff", {
          ...T ? { sessionId: T } : {},
          mode: u,
          ...y.forCopy ? { forCopy: !0 } : {}
        });
        if (I !== B || U() !== T)
          return null;
        const ke = re.brief ?? null, be = !!(ke && T && ke.sessionId !== T) ? null : ke;
        return R = be ? T : "", A = !!(be && H), w({
          handoffLoading: !1,
          handoffBrief: be,
          handoffError: be ? "" : i(p.locale, "handoffEmpty")
        }), be;
      } catch (re) {
        return I !== B || U() !== T || (R = "", A = !1, w({
          handoffLoading: !1,
          handoffBrief: null,
          handoffError: re instanceof Error ? re.message : String(re)
        })), null;
      }
    })();
  }
  async function aa(u = "brief", y = {}) {
    const T = U();
    if (y.allowPinnedRescue && _e(p.handoffBrief, T))
      return p.handoffBrief;
    const I = await ye(u, {
      forCopy: !0,
      pinRescue: y.pinRescue
    });
    return !I || U() !== T || xe() !== I ? null : I;
  }
  async function Pe(u, y, T = {}) {
    const I = await aa(u, T);
    if (!I || xe() !== I)
      return !1;
    const H = y(I);
    return !H || xe() !== I ? !1 : Fe(H);
  }
  async function Ut(u) {
    const y = (u !== void 0 ? u : p.searchQuery).trim();
    if (!y) return;
    u !== void 0 && u !== p.searchQuery && w({ searchQuery: u });
    const T = ++P;
    w({
      searchLoading: !0,
      searchError: "",
      searchMode: "search",
      searchChunks: [],
      searchHits: []
    });
    try {
      const I = U(), H = await n.request("/api/search", {
        query: y,
        scope: p.scope,
        ...I ? { conversationId: I } : {}
      });
      if (T !== P) return;
      w({
        searchLoading: !1,
        searchMode: "search",
        searchHits: Array.isArray(H.hits) ? H.hits : [],
        searchError: ""
      });
    } catch (I) {
      if (T !== P) return;
      w({
        searchLoading: !1,
        searchMode: "search",
        searchError: I instanceof Error ? I.message : String(I)
      });
    }
  }
  return {
    getState: () => p,
    subscribe: (u) => (x.add(u), () => {
      x.delete(u);
    }),
    start: () => {
      F || (F = !0, lt(), X(!1), j(), Me(), b = setInterval(() => {
        X(!1);
      }, s));
    },
    stop: () => {
      F = !1, B++, R = "", A = !1, C(), Le(), Ke(), M?.stop(), M = null, ne.clearTimers(), b && (clearInterval(b), b = null), L && (clearTimeout(L), L = null);
    },
    refreshAll: X,
    setLocale: async (u) => {
      Fa(u, r), t && (t.documentElement.lang = u, t.title = i(u, "pageTitle"));
      const y = { locale: u };
      !p.disconnected && Q.length > 0 ? y.lastError = i(u, "partialRefreshError", {
        endpoints: Q.join(", "),
        err: ie || "unknown error"
      }) : p.disconnected && E && (y.lastError = i(u, "disconnected")), w(y), await Promise.allSettled([
        n.request("/api/watchdog/action", { action: "setUiLang", lang: u }),
        n.request("/api/popout", {
          action: "setTheme",
          theme: p.effectiveTheme,
          palette: p.palette,
          lang: u
        })
      ]);
    },
    selectPalette: async (u) => {
      const y = Bt(u, { doc: t, storage: r, persist: !0 }), T = at(p.themeMode);
      Ce(y, T, t), w({ palette: y, effectiveTheme: T, appearanceMenuOpen: !1 }), await Ue(p.themeMode, y, T, p.locale);
    },
    selectThemeMode: async (u) => {
      const { themeMode: y, effectiveTheme: T } = Ye(u, { doc: t, storage: r, persist: !0 });
      Ce(p.palette, T, t), w({ themeMode: y, effectiveTheme: T, appearanceMenuOpen: !1 }), await Ue(y, p.palette, T, p.locale);
    },
    setAppearanceMenuOpen: (u) => {
      w({
        appearanceMenuOpen: u,
        updateSourceMenuOpen: u ? !1 : p.updateSourceMenuOpen,
        keepaliveMenuOpen: u ? !1 : p.keepaliveMenuOpen
      });
    },
    setUpdateSourceMenuOpen: (u) => {
      w({
        updateSourceMenuOpen: u,
        appearanceMenuOpen: u ? !1 : p.appearanceMenuOpen,
        keepaliveMenuOpen: u ? !1 : p.keepaliveMenuOpen
      });
    },
    setKeepaliveMenuOpen: (u) => {
      w({
        keepaliveMenuOpen: u,
        appearanceMenuOpen: u ? !1 : p.appearanceMenuOpen,
        updateSourceMenuOpen: u ? !1 : p.updateSourceMenuOpen
      });
    },
    setUpdateSource: (u) => {
      try {
        r?.setItem(ea, u);
      } catch {
      }
      w({ updateSource: u, updateSourceMenuOpen: !1 });
    },
    toggleAutoUpdate: async () => {
      const u = !p.autoUpdateEnabled;
      if (!(u && !p.autoUpdateAvailable))
        try {
          const y = await n.request("/api/auto-update", {
            enabled: u,
            ...p.updateSource !== "auto" ? { source: p.updateSource } : {}
          });
          w({ autoUpdateEnabled: y.enabled });
        } catch (y) {
          w({ versionUpdateError: String(y) });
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
          lang: p.locale,
          ...p.updateSource !== "auto" ? { source: p.updateSource } : {}
        });
        w({ versionStatus: u, versionChecking: !1 });
      } catch (u) {
        const y = u instanceof Error ? u.message : i(p.locale, "versionCheckFailed");
        w({
          versionChecking: !1,
          versionStatus: {
            ok: !1,
            status: "error",
            currentVersion: p.version,
            reason: "fetch_failed",
            error: y,
            state: {
              status: "error",
              busy: !1,
              currentVersion: p.version,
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
      const u = p.versionStatus, y = u && u.ok && "latestVersion" in u ? u.latestVersion ?? "" : "";
      if (!(!y || p.versionInstalling)) {
        w({ versionInstalling: !0, versionUpdateError: "", versionInstalledMessage: "" });
        try {
          const T = await n.request("/api/update", {
            version: y,
            ...p.updateSource !== "auto" ? { source: p.updateSource } : {}
          });
          if ("updated" in T && T.updated) {
            const I = T.version.startsWith("v") ? T.version : `v${T.version}`;
            w({
              versionInstalling: !1,
              version: I,
              versionInstalledMessage: i(p.locale, "versionUpdatedTitle", {
                version: T.version
              })
            });
          } else {
            const I = "error" in T ? T.error : i(p.locale, "versionUpdateFailed");
            w({ versionInstalling: !1, versionUpdateError: I });
          }
        } catch (T) {
          w({
            versionInstalling: !1,
            versionUpdateError: T instanceof Error ? T.message : i(p.locale, "versionUpdateFailed")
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
      p.scope !== u && (w({ scope: u }), await X(!0));
    },
    toggleAutoFollow: async () => {
      const u = !p.autoFollow, y = u ? "" : U();
      w({ autoFollow: u, lockedConversationId: y }), j(), await X(!1);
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
      const u = !p.popoutPinned;
      w({ popoutPinned: u }), p.isFramelessIsland && ee({ type: "setPin", enabled: u }, o ?? void 0), await Promise.allSettled([
        n.request("/api/popout", { action: "setAlwaysOnTop", enabled: u, alwaysOnTop: u })
      ]);
    },
    jumpToSection: (u) => {
      w({ activeSection: u });
      const y = t?.getElementById(u);
      y && y.tagName === "DETAILS" && (y.open = !0), y && typeof y.scrollIntoView == "function" && y.scrollIntoView({ behavior: "smooth", block: "start" });
    },
    setActiveSection: (u) => {
      p.activeSection !== u && w({ activeSection: u });
    },
    setGlobalKeepalive: async (u) => {
      if (!p.globalKeepaliveHydrated) return;
      const y = Math.max(0, Math.min(20, Math.round(u)));
      if (y === p.globalKeepaliveMax) return;
      const T = p.globalKeepaliveMax, I = ++S;
      _ += 1, w({ globalKeepaliveMax: y });
      try {
        await n.request("/api/watchdog/action", {
          action: "setGlobalKeepalive",
          maxCount: y,
          enabled: y > 0
        });
      } catch {
        S === I && w({ globalKeepaliveMax: T });
      } finally {
        _ = Math.max(0, _ - 1);
      }
    },
    setTtlKeepalive: async (u) => {
      const y = U();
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
      ]), await X(!1);
    },
    toggleTtlNotify: async () => {
      const u = !p.ttlNotifyEnabled;
      St(r, xn, u), w({ ttlNotifyEnabled: u }), await Promise.allSettled([
        n.request("/api/watchdog/action", {
          action: "setDesktopNotify",
          enabled: u
        })
      ]);
    },
    warmCacheNow: async () => {
      const u = U();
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
      await X(!1);
    },
    setErrorViewerOpen: (u) => {
      w({ errorViewerOpen: u });
    },
    toggleHandoffDrawer: async () => {
      if (p.handoffOpen) {
        A = !1, w({ handoffOpen: !1 });
        return;
      }
      A = !1, w({ handoffOpen: !0 }), await ye("brief", { pinRescue: !1 });
    },
    closeHandoffDrawer: () => {
      A = !1, w({ handoffOpen: !1 });
    },
    loadHandoffBrief: async () => {
      await ye("brief", { pinRescue: !1 });
    },
    setHandoffGreetingMode: (u) => {
      const y = yn(
        { mode: u, custom: p.handoffGreeting.custom },
        r
      );
      w({ handoffGreeting: y });
    },
    setHandoffGreetingCustom: (u) => {
      const y = jn(u), T = yn(
        { mode: "custom", custom: y },
        r
      );
      w({ handoffGreeting: T });
    },
    copyHandoffBrief: async () => {
      const u = await Pe("brief", (y) => y.markdown || "", {
        allowPinnedRescue: !0
      });
      pe(u ? "brief" : "error");
    },
    copyHandoffPrompt: async () => {
      const u = await Pe(
        "brief",
        (y) => Tn(y, p.locale, p.handoffGreeting),
        { allowPinnedRescue: !0 }
      );
      pe(u ? "prompt" : "error");
    },
    copyCompactCommand: async () => {
      const u = await Pe(
        "brief",
        (y) => _n(y, p.locale),
        { allowPinnedRescue: !0 }
      );
      pe(u ? "compact" : "error");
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
      w({ safetyDetailsOpen: !p.safetyDetailsOpen });
    },
    toggleSafetyBurnAlert: async () => {
      const u = !p.safetyBurnAlertEnabled;
      St(r, En, u), w({ safetyBurnAlertEnabled: u }), await Promise.allSettled([
        n.request("/api/watchdog/action", {
          action: "setDesktopNotify",
          enabled: u
        })
      ]);
    },
    copySafetyRedactedEvidence: async () => {
      const u = p.safety?.audit, y = {
        status: u?.status ?? p.safety?.status ?? "not_detected",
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
      }, T = await Fe(JSON.stringify(y, null, 2));
      w({ safetyCopyStatus: T ? "copied" : "error" }), L && clearTimeout(L), L = setTimeout(() => {
        w({ safetyCopyStatus: null });
      }, 2200);
    },
    // Band 2: Stall Watchdog & Remote Push Alerts
    toggleWatchdogDesktopNotify: async () => {
      const u = !p.watchdogDesktopNotify;
      St(r, Bn, u), w({ watchdogDesktopNotify: u }), await Promise.allSettled([
        n.request("/api/watchdog/action", { action: "setDesktopNotify", enabled: u })
      ]);
    },
    toggleWatchdogGuard: async () => {
      const y = !(p.watchdogGuardOverride ?? p.watchdog?.enabled ?? !0);
      w({ watchdogGuardOverride: y }), !y && (p.watchdog?.sessions?.length ?? 0) > 0 && await Promise.allSettled([
        n.request("/api/watchdog/action", { action: "clearAllActive" })
      ]);
    },
    selectWatchdogSession: async (u) => {
      const y = u.trim();
      y && (w({ autoFollow: !1, lockedConversationId: y }), j(), await Promise.allSettled([
        n.request("/api/watchdog/action", { action: "focus", conversationId: y })
      ]), await X(!1));
    },
    snoozeWatchdog: async (u) => {
      const y = u.trim();
      y && (await Promise.allSettled([
        n.request("/api/watchdog/action", {
          action: "snooze",
          conversationId: y,
          snoozeSec: 300
        })
      ]), await X(!1));
    },
    markWatchdogIdle: async (u) => {
      const y = u.trim();
      y && (await Promise.allSettled([
        n.request("/api/watchdog/action", {
          action: "markIdle",
          conversationId: y
        })
      ]), await X(!1));
    },
    copyWatchdogRescueBrief: async () => {
      const u = await Pe("agent", (y) => y.markdown || "", {
        allowPinnedRescue: !1,
        pinRescue: !0
      });
      w({ watchdogCopyStatus: u ? "copied" : "error" }), setTimeout(() => w({ watchdogCopyStatus: null }), 2e3);
    },
    openWatchdogRescueDrawer: async () => {
      w({ handoffOpen: !0 }), await ye("brief", { pinRescue: !0 });
      const u = t?.getElementById("kv-handoff-drawer");
      u && typeof u.scrollIntoView == "function" && u.scrollIntoView({ behavior: "smooth", block: "nearest" });
    },
    ...Fi({ getState: () => p, patch: w, api: n, storage: r }),
    setSearchQuery: (u) => {
      w({ searchQuery: u });
    },
    executeSearch: Ut,
    inspectSource: async (u, y, T = 0) => {
      const I = ++P, H = U();
      w({
        searchQuery: y,
        searchLoading: !0,
        searchError: "",
        searchMode: "chunks",
        searchHits: [],
        searchChunksLabel: y,
        sourceId: u,
        ...T ? {} : { searchChunks: [], chunkCount: 0, nextChunk: 0 }
      });
      try {
        const Y = await n.request("/api/source-chunks", {
          sourceId: u,
          scope: p.scope,
          ord: T,
          ...H ? { conversationId: H } : {}
        });
        if (I !== P) return;
        const re = (Y.chunks ?? []).filter((ke) => !T || ke.ord >= T);
        if (re.length) {
          w({
            searchLoading: !1,
            searchChunks: T ? p.searchChunks.concat(re) : re,
            chunkCount: Y.chunkCount ?? 0,
            nextChunk: Y.hasNext ? Y.endOrd + 1 : 0
          }), T || t?.getElementById("search-inspector-card")?.scrollIntoView?.({ behavior: "smooth" });
          return;
        }
        if (T) throw new Error(i(p.locale, "sourceChanged"));
      } catch (Y) {
        if (I !== P) return;
        w({ searchLoading: !1, searchError: String(Y) });
        return;
      }
      await Ut(y);
    },
    purgeScope: async () => {
      const { scope: u, locale: y } = p, T = U();
      if (p.purgeLoading) return;
      if (u === "conversation" && !Ee(T)) {
        w({ purgeError: i(y, "purgeUnbound") });
        return;
      }
      const H = i(y, u === "app" ? "purgeAppTip" : u === "lifetime" ? "purgeLifetimeBtn" : "purgeConvBtn") + (u === "conversation" ? " " + T : "");
      if (o?.confirm(i(y, "confirmPurge", { target: H })) && !(u !== p.scope || T !== U())) {
        w({ purgeLoading: !0, purgeError: "" });
        try {
          await n.request("/api/purge", {
            scope: u,
            ...u === "conversation" ? { conversationId: T } : {}
          }), P++, w({ searchHits: [], searchChunks: [], searchLoading: !1, nextChunk: 0 }), w({ purgeLoading: !1 }), await X(!0);
        } catch (Y) {
          w({
            purgeLoading: !1,
            purgeError: Y instanceof Error ? Y.message : String(Y)
          });
        }
      }
    },
    ...Li({
      getState: () => p,
      patch: w,
      api: n,
      storage: r,
      getSessionId: U,
      onRefresh: () => X(!0)
    }),
    // Frameless Dynamic Island & Popout Companion
    expandFramelessIsland: N,
    collapseFramelessIsland: Be,
    handleFramelessCapsuleClick: () => {
      p.isFramelessIsland && (Date.now() < G || (ne.clearHoverSuppress(), N({ lock: !1 })));
    },
    handleFramelessDragMouseDown: (u = 1) => {
      if (p.isFramelessIsland) {
        if (p.islandExpanded && u >= 2) {
          const y = !p.islandLocked;
          w({ islandLocked: y }), ee({ type: "setLocked", locked: y }, o ?? void 0);
          return;
        }
        G = Date.now() + 350, ee({ type: "startDrag" }, o ?? void 0);
      }
    },
    toggleFramelessLock: () => {
      if (!p.isFramelessIsland) return;
      const u = !p.islandLocked;
      w({ islandLocked: u }), ee({ type: "setLocked", locked: u }, o ?? void 0), u && !p.islandExpanded && N({ lock: !0 });
    },
    toggleFramelessHostOnly: async () => {
      if (!p.isFramelessIsland) return;
      const u = !p.islandHostOnly;
      try {
        const y = await n.request("/api/popout", { action: "setHostOnly", enabled: u });
        w({ islandHostOnly: y.hostOnly }), ee({ type: "setHostOnly", enabled: y.hostOnly }, o ?? void 0);
      } catch {
      }
    },
    toggleFramelessShowQuota: async () => {
      if (!p.isFramelessIsland) return;
      const u = !p.popoutShowQuota;
      try {
        const y = await n.request("/api/popout", { action: "setShowQuota", enabled: u });
        w({ popoutShowQuota: y.showQuota }), fe(!1, !0);
      } catch {
      }
    },
    toggleFramelessAutoLaunch: async () => {
      if (!p.isFramelessIsland) return;
      const u = !p.islandAutoLaunch;
      try {
        const y = await n.request("/api/popout", { action: "setAutoLaunch", enabled: u });
        w({ islandAutoLaunch: y.autoLaunch });
      } catch {
      }
    },
    closeFramelessIsland: () => {
      if (!ee({ type: "close" }, o ?? void 0))
        try {
          o?.close?.();
        } catch {
        }
    },
    quickCopyPopoutHandoff: async (u) => {
      if (!p.popoutQuickBusyKind) {
        w({ popoutQuickBusyKind: u });
        try {
          const y = await Pe(
            "brief",
            (T) => u === "prompt" ? Tn(T, p.locale, p.handoffGreeting) : u === "compact" ? _n(T, p.locale) : T.markdown,
            { allowPinnedRescue: !1, pinRescue: !1 }
          );
          w({
            popoutQuickBusyKind: "",
            popoutQuickCopyStatus: y ? u : "error"
          }), setTimeout(() => w({ popoutQuickCopyStatus: null }), 2e3);
        } catch {
          w({ popoutQuickBusyKind: "", popoutQuickCopyStatus: "error" });
        }
      }
    }
  };
}
const Ii = {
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
}, Pi = {
  webhook: "rnChannelWebhook",
  telegram: "rnChannelTelegram",
  feishu: "rnChannelFeishu",
  dingtalk: "rnChannelDingtalk",
  bark: "rnChannelBark",
  ntfy: "rnChannelNtfy"
}, Ai = {
  stall: "rnEventStall",
  safety_monitor: "rnEventSafety",
  watermark_critical: "rnEventWatermark",
  keepalive_exhausted: "rnEventKeepalive"
};
function Ln(e, n) {
  switch (n) {
    case "LLM_INFLIGHT":
      return i(e, "wdPhaseLlm");
    case "TOOL_RUNNING":
      return i(e, "wdPhaseTool");
    case "SUBAGENT_BG":
      return i(e, "wdPhaseBg");
    case "IDLE":
    default:
      return i(e, "wdPhaseIdle");
  }
}
function Ri(e, n) {
  if (e.length === 0) return null;
  if (n) {
    const r = e.find((s) => s.conversationId === n);
    if (r) return r;
  }
  const t = e.find((r) => r.severity === "stalled" || r.severity === "suspect");
  if (t) return t;
  const o = e.find((r) => r.phase !== "IDLE");
  return o || (e[0] ?? null);
}
function Oi({ state: e, store: n }) {
  const { locale: t } = e, o = e.watchdog, r = o, s = e.watchdogGuardOverride ?? (o ? o.enabled : !0), c = r?.desktopNotifyEnabled !== void 0 ? r.desktopNotifyEnabled : e.watchdogDesktopNotify, h = o?.sessions ?? [], m = !e.autoFollow && e.lockedConversationId || e.island?.activeConversationId || e.stats?.sessionId || "", l = s ? Ri(h, m) : null, g = l, v = !l || l.phase === "IDLE", d = l?.severity ?? "idle", f = t === "zh" ? "：" : ": ";
  let k = "badge is-ok", C = i(t, "wdSevIdle");
  s ? !v && l && (d === "stalled" ? (k = "badge is-danger", C = i(t, "wdSevStalled")) : d === "suspect" ? (k = "badge is-warn", C = i(t, "wdSevSuspect")) : d === "snoozed" ? (k = "badge is-accent", C = i(t, "wdSevSnoozed")) : (k = "badge is-ok", C = i(t, "wdSevActive"))) : (k = "badge", C = i(t, "wdSevOff"));
  const p = Math.max(0, Math.round(l?.silentSec ?? 0)), x = Math.max(0, Math.round(l?.stalledSec ?? 0)), b = Math.max(
    5,
    Math.round(l?.suspectSec ?? (x > 0 ? x * 0.6 : 60))
  ), M = x > 0 ? Math.max(0, Math.min(100, p / x * 100)) : 0, F = s && !!(l && l.phase !== "IDLE" && (d === "suspect" || d === "stalled")), L = g?.diagnosis && (t === "zh" ? g.diagnosis.labelZh : g.diagnosis.label) ? (t === "zh" ? g.diagnosis.labelZh : g.diagnosis.label) ?? "" : l ? Ln(t, l.phase) : i(t, "wdDefaultCauseLabel"), B = (g?.diagnosis && (t === "zh" ? g.diagnosis.tipsZh : g.diagnosis.tips) ? (t === "zh" ? g.diagnosis.tipsZh : g.diagnosis.tips) ?? [] : [i(t, "wdDefaultTipCheck"), i(t, "wdDefaultTipCompact")]).slice(0, 2), R = s ? h.filter(
    (E) => E.conversationId !== l?.conversationId && (E.severity === "stalled" || E.severity === "suspect")
  ) : [], A = h.filter((E) => !E.isSubagent).slice(0, 8), S = A.length >= 2 || A.length >= 1 && A.some((E) => E.conversationId !== m), _ = e.remoteNotify, G = _.enabled ? _.circuitRetryInSec > 0 ? i(t, "rnStatusCircuitOpen", { s: _.circuitRetryInSec }) : _.configured ? i(t, "rnStatusOn", { ch: i(t, Pi[_.channel]) }) : i(t, "rnStatusUnconfigured") : i(t, "rnStatusOff"), ce = _.enabled ? _.circuitRetryInSec > 0 || !_.configured ? "badge is-warn" : "badge is-ok" : "badge", V = _.channel, Q = V !== "telegram", ie = V === "telegram" || V === "ntfy";
  return /* @__PURE__ */ a(
    "section",
    {
      id: "watchdog-card",
      "data-band": "watchdog",
      class: "card",
      "data-popout-hide": "true",
      children: [
        /* @__PURE__ */ a("div", { class: "card-head", children: [
          /* @__PURE__ */ a("div", { class: "card-title-group", children: /* @__PURE__ */ a("h2", { class: "card-title", children: i(t, "wdCardTitle") }) }),
          /* @__PURE__ */ a("div", { class: "card-actions", children: [
            /* @__PURE__ */ a(
              "button",
              {
                id: "wd-notify-btn",
                type: "button",
                class: `toggle-chip ${c ? "is-on" : ""}`,
                "data-enabled": c ? "1" : "0",
                "aria-pressed": c,
                title: i(t, "wdNotifyTip"),
                onClick: () => void n.toggleWatchdogDesktopNotify(),
                children: [
                  i(t, "wdNotifyLabel"),
                  f,
                  i(t, c ? "stateOn" : "stateOff")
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
                title: i(t, "wdEnableTip"),
                onClick: () => void n.toggleWatchdogGuard(),
                children: [
                  i(t, "wdEnableLabel"),
                  f,
                  i(t, s ? "stateOn" : "stateOff")
                ]
              }
            )
          ] })
        ] }),
        /* @__PURE__ */ a("div", { class: "meta-strip", children: [
          /* @__PURE__ */ a("span", { id: "wd-severity-badge", class: k, children: C }),
          (!s || v) && /* @__PURE__ */ a("span", { id: "wd-status-hint", class: "wd-status-hint", children: s ? l?.subphase === "stopped_bg_pending" ? i(t, "wdHintIdleBg") : i(t, "wdHintIdle") : i(t, "wdHintOff") }),
          s && !v && l && /* @__PURE__ */ a(ve, { children: [
            /* @__PURE__ */ a(
              "span",
              {
                id: "wd-phase-badge",
                class: `badge ${l.phase === "SUBAGENT_BG" ? "is-accent" : ""}`,
                children: Ln(t, l.phase)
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
                    const E = g?.bucket ? Ii[g.bucket] : void 0;
                    return E ? i(t, E) : l.subphase || l.phase;
                  })(),
                  l.contextTokens > 0 ? ` · ${Math.round(l.contextTokens / 1e3)}k` : "",
                  l.isSubagent ? ` · ${i(t, "wdSubagentTag")}` : ""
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
          s && g?.transcriptGrowing && /* @__PURE__ */ a("span", { id: "wd-meta-extra", class: "badge is-ok", children: i(t, "wdTranscriptGrowing") }),
          s && !g?.transcriptGrowing && (r?.sleepGuard?.triggeredCount ?? 0) > 0 && /* @__PURE__ */ a("span", { id: "wd-meta-extra", class: "badge is-accent", children: i(t, "wdSleepGuardTag") })
        ] }),
        s && !v && x > 0 && /* @__PURE__ */ a("div", { id: "wd-timer-row", class: "kv-ttl-box", children: [
          /* @__PURE__ */ a("div", { class: "kv-ttl-head", children: [
            /* @__PURE__ */ a("span", { id: "wd-timer-label", children: i(t, "wdSilenceLabel") }),
            /* @__PURE__ */ a(
              "span",
              {
                id: "wd-timer-text",
                class: `tabular ${d === "stalled" ? "val-danger" : d === "suspect" ? "val-warn" : "val-ok"}`,
                children: i(t, "wdTimerFmt", {
                  silent: te(p),
                  thresh: te(x),
                  warn: te(b)
                })
              }
            )
          ] }),
          /* @__PURE__ */ a("div", { id: "wd-bar-track", class: "kv-ttl-track", children: /* @__PURE__ */ a(
            "div",
            {
              id: "wd-bar-fill",
              class: `kv-ttl-fill ${d === "stalled" ? "is-cold" : d === "suspect" ? "is-warn" : ""}`,
              style: { width: `${M.toFixed(1)}%` }
            }
          ) })
        ] }),
        F && l && /* @__PURE__ */ a(
          "div",
          {
            id: "wd-rescue-box",
            class: `wd-rescue-box ${d === "stalled" ? "is-stalled" : ""}`,
            children: [
              /* @__PURE__ */ a("div", { id: "wd-cause-title", class: "wd-cause-title", children: [
                d === "stalled" ? "!" : "~",
                " ",
                L
              ] }),
              /* @__PURE__ */ a("ol", { id: "wd-tips-list", class: "wd-tips-list", children: B.map((E, W) => /* @__PURE__ */ a("li", { children: E }, W)) }),
              /* @__PURE__ */ a("div", { class: "wd-actions-row", children: [
                /* @__PURE__ */ a(
                  "button",
                  {
                    id: "wd-copy-rescue-btn",
                    type: "button",
                    class: "btn btn-primary btn-sm",
                    onClick: () => void n.copyWatchdogRescueBrief(),
                    children: e.watchdogCopyStatus === "copied" ? i(t, "copiedBtn") : e.watchdogCopyStatus === "error" ? i(t, "copyFailedBtn") : i(t, "wdCopyRescueBtn")
                  }
                ),
                /* @__PURE__ */ a(
                  "button",
                  {
                    id: "wd-open-rescue-btn",
                    type: "button",
                    class: "btn btn-sm",
                    onClick: () => void n.openWatchdogRescueDrawer(),
                    children: i(t, "wdViewBriefBtn")
                  }
                ),
                /* @__PURE__ */ a(
                  "button",
                  {
                    id: "wd-snooze-btn",
                    type: "button",
                    class: "btn btn-ghost btn-sm",
                    onClick: () => void n.snoozeWatchdog(l.conversationId),
                    children: i(t, "wdSnoozeBtn")
                  }
                ),
                /* @__PURE__ */ a(
                  "button",
                  {
                    id: "wd-clear-btn",
                    type: "button",
                    class: "btn btn-ghost btn-sm",
                    onClick: () => void n.markWatchdogIdle(l.conversationId),
                    children: i(t, "wdMarkIdleBtn")
                  }
                )
              ] })
            ]
          }
        ),
        R.length > 0 && /* @__PURE__ */ a("div", { id: "wd-other-alerts", class: "wd-other-alerts", children: [
          /* @__PURE__ */ a("span", { children: i(t, "wdOtherAlertPrefix") }),
          R.map((E) => {
            const W = [E.workspaceLabel, E.convTitle].filter(Boolean).join(" · ") || E.conversationId.slice(0, 8), w = i(t, E.severity === "stalled" ? "wdSevStalled" : "wdSevSuspect");
            return /* @__PURE__ */ a(
              "button",
              {
                type: "button",
                class: `badge ${E.severity === "stalled" ? "is-danger" : "is-warn"}`,
                title: E.conversationId,
                onClick: () => void n.selectWatchdogSession(E.conversationId),
                children: [
                  W,
                  ": ",
                  w,
                  " ",
                  te(E.silentSec)
                ]
              },
              E.conversationId
            );
          })
        ] }),
        S && /* @__PURE__ */ a("div", { id: "wd-session-switcher", class: "wd-session-switcher", children: [
          /* @__PURE__ */ a("span", { children: i(t, "wdSessionsPrefix") }),
          A.map((E) => {
            const W = E.conversationId === m, w = [E.workspaceLabel, E.convTitle].filter(Boolean).join(" · ") || E.conversationId.slice(0, 8), oe = E.contextTokens >= 1e3 ? ` · ${Math.round(E.contextTokens / 1e3)}k` : "", _e = E.severity === "stalled" ? "is-danger" : E.severity === "suspect" ? "is-warn" : E.phase !== "IDLE" ? "is-info" : "";
            return /* @__PURE__ */ a(
              "button",
              {
                type: "button",
                class: `wd-session-pill ${_e} ${W ? "is-current" : ""}`,
                "aria-current": W ? "true" : void 0,
                title: i(t, W ? "wdCurrentSessionTip" : "wdJumpTip", {
                  id: E.conversationId
                }),
                onClick: () => void n.selectWatchdogSession(E.conversationId),
                children: /* @__PURE__ */ a("span", { class: "truncate", children: [
                  w,
                  oe
                ] })
              },
              E.conversationId
            );
          })
        ] }),
        /* @__PURE__ */ a("details", { id: "remote-notify-details", class: "rn-details", children: [
          /* @__PURE__ */ a("summary", { class: "rn-summary", children: [
            /* @__PURE__ */ a("span", { class: "rn-summary-left", children: [
              /* @__PURE__ */ a("svg", { class: "accordion-chevron", fill: "none", viewBox: "0 0 24 24", stroke: "currentColor", "stroke-width": "2", "aria-hidden": "true", children: /* @__PURE__ */ a("path", { "stroke-linecap": "round", "stroke-linejoin": "round", d: "M9 5l7 7-7 7" }) }),
              /* @__PURE__ */ a("span", { class: "rn-title", children: i(t, "rnDetailsTitle") })
            ] }),
            /* @__PURE__ */ a("span", { class: "rn-summary-right", children: [
              _.envLocked && /* @__PURE__ */ a("span", { id: "rn-override-badge", class: "badge is-warn", children: i(t, "rnEnvLockedBadge") }),
              /* @__PURE__ */ a("span", { id: "rn-status-pill", class: ce, children: G })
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
                    i(t, "rnEnableLabel"),
                    f,
                    i(t, _.enabled ? "stateOn" : "stateOff")
                  ]
                }
              ),
              /* @__PURE__ */ a("label", { class: "rn-inline-field", children: [
                /* @__PURE__ */ a("span", { class: "rn-field-label", children: i(t, "rnChannelLabel") }),
                /* @__PURE__ */ a(
                  "select",
                  {
                    id: "rn-channel-select",
                    class: "cutoff-select",
                    value: _.channel,
                    disabled: _.envLocked,
                    onChange: (E) => n.setRemoteNotifyChannel(
                      E.target.value
                    ),
                    children: [
                      /* @__PURE__ */ a("option", { value: "webhook", children: i(t, "rnChannelWebhook") }),
                      /* @__PURE__ */ a("option", { value: "telegram", children: i(t, "rnChannelTelegram") }),
                      /* @__PURE__ */ a("option", { value: "feishu", children: i(t, "rnChannelFeishu") }),
                      /* @__PURE__ */ a("option", { value: "dingtalk", children: i(t, "rnChannelDingtalk") }),
                      /* @__PURE__ */ a("option", { value: "bark", children: i(t, "rnChannelBark") }),
                      /* @__PURE__ */ a("option", { value: "ntfy", children: i(t, "rnChannelNtfy") })
                    ]
                  }
                )
              ] }),
              /* @__PURE__ */ a("label", { class: "rn-inline-field", children: [
                /* @__PURE__ */ a("span", { class: "rn-field-label", children: i(t, "rnCooldownLabel") }),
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
                    onInput: (E) => n.setRemoteNotifyCooldown(Number(E.target.value || 300))
                  }
                )
              ] })
            ] }),
            Q && /* @__PURE__ */ a("div", { id: "rn-url-row", class: "rn-field-block", children: [
              /* @__PURE__ */ a("div", { class: "rn-field-head", children: [
                /* @__PURE__ */ a("label", { for: "rn-url-input", id: "rn-url-label", class: "rn-field-label", children: i(t, V === "bark" || V === "ntfy" ? "rnUrlServerLabel" : "rnUrlLabel") }),
                /* @__PURE__ */ a("span", { class: "rn-field-head-right", children: [
                  _.urlHint && /* @__PURE__ */ a("span", { id: "rn-url-hint", class: "rn-saved-hint", children: _.urlHint }),
                  _.urlHint && !_.envLocked && /* @__PURE__ */ a(
                    "button",
                    {
                      id: "rn-url-clear-btn",
                      type: "button",
                      class: "btn btn-ghost btn-xs",
                      onClick: () => n.clearRemoteNotifyUrl(),
                      children: i(t, "rnClearBtn")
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
                    t,
                    V === "bark" ? "rnUrlBarkPlaceholder" : V === "ntfy" ? "rnUrlNtfyPlaceholder" : "rnUrlPlaceholder"
                  ),
                  value: _.urlInput,
                  disabled: _.envLocked,
                  onInput: (E) => n.setRemoteNotifyField("urlInput", E.target.value)
                }
              )
            ] }),
            /* @__PURE__ */ a("div", { id: "rn-token-row", class: "rn-field-block", children: [
              /* @__PURE__ */ a("div", { class: "rn-field-head", children: [
                /* @__PURE__ */ a("label", { for: "rn-token-input", id: "rn-token-label", class: "rn-field-label", children: i(
                  t,
                  V === "telegram" ? "rnTokenBotLabel" : V === "bark" ? "rnTokenBarkLabel" : V === "ntfy" ? "rnTokenBearerLabel" : "rnTokenSecretLabel"
                ) }),
                /* @__PURE__ */ a("span", { class: "rn-field-head-right", children: [
                  _.hasToken && /* @__PURE__ */ a("span", { id: "rn-token-saved", class: "rn-saved-hint", children: i(t, "rnTokenSavedHint") }),
                  _.hasToken && !_.envLocked && /* @__PURE__ */ a(
                    "button",
                    {
                      id: "rn-token-clear-btn",
                      type: "button",
                      class: "btn btn-ghost btn-xs",
                      onClick: () => n.clearRemoteNotifyToken(),
                      children: i(t, "rnClearBtn")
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
                  placeholder: i(t, "rnTokenPlaceholder"),
                  value: _.tokenInput,
                  disabled: _.envLocked,
                  onInput: (E) => n.setRemoteNotifyField("tokenInput", E.target.value)
                }
              )
            ] }),
            ie && /* @__PURE__ */ a("div", { id: "rn-target-row", class: "rn-field-block", children: [
              /* @__PURE__ */ a("div", { class: "rn-field-head", children: [
                /* @__PURE__ */ a("label", { for: "rn-target-input", id: "rn-target-label", class: "rn-field-label", children: i(t, V === "ntfy" ? "rnTargetTopicLabel" : "rnTargetChatLabel") }),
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
                    t,
                    V === "ntfy" ? "rnTargetTopicPlaceholder" : "rnTargetChatPlaceholder"
                  ),
                  value: _.targetInput,
                  disabled: _.envLocked,
                  onInput: (E) => n.setRemoteNotifyField("targetInput", E.target.value)
                }
              )
            ] }),
            /* @__PURE__ */ a("div", { class: "rn-field-block", children: [
              /* @__PURE__ */ a("span", { class: "rn-field-label", children: i(t, "rnEventsLabel") }),
              /* @__PURE__ */ a("div", { class: "chip-group", children: Lt.map((E) => {
                const W = _.events.includes(E);
                return /* @__PURE__ */ a(
                  "button",
                  {
                    id: `rn-ev-${E}`,
                    type: "button",
                    class: `toggle-chip ${W ? "is-on" : ""}`,
                    "data-enabled": W ? "1" : "0",
                    "aria-pressed": W,
                    disabled: _.envLocked,
                    onClick: () => n.toggleRemoteNotifyEvent(E),
                    children: [
                      /* @__PURE__ */ a("span", { class: "toggle-chip-dot", "aria-hidden": "true" }),
                      /* @__PURE__ */ a("span", { children: i(t, Ai[E]) })
                    ]
                  },
                  E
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
                  children: i(t, "rnSaveBtn")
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
                  children: i(t, _.testing ? "rnTestingBtn" : "rnTestBtn")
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
            /* @__PURE__ */ a("div", { class: "footnote", children: i(t, "rnPrivacyHint") })
          ] })
        ] })
      ]
    }
  );
}
const Ni = [
  "kv-cache-card",
  "safety-audit-card",
  "watchdog-card",
  "savings-breakdown-card",
  "search-inspector-card",
  "exempt-accordion",
  "gates-health-accordion"
];
function Di({ store: e }) {
  const [n, t] = Rt(() => e.getState());
  return je(() => (t(e.getState()), e.subscribe(() => {
    t(e.getState());
  })), [e]), je(() => {
    const o = (s) => {
      s.key === "Escape" && (e.setAppearanceMenuOpen(!1), e.setUpdateSourceMenuOpen(!1), e.setKeepaliveMenuOpen(!1));
    }, r = (s) => {
      const c = s.target;
      c && (c.closest("#appearance-menu-fold") || e.setAppearanceMenuOpen(!1), c.closest("#update-source-fold") || e.setUpdateSourceMenuOpen(!1), c.closest("#kv-keepalive-group") || e.setKeepaliveMenuOpen(!1));
    };
    return document.addEventListener("keydown", o), document.addEventListener("click", r), () => {
      document.removeEventListener("keydown", o), document.removeEventListener("click", r);
    };
  }, [e]), je(() => {
    if (typeof IntersectionObserver > "u") return;
    const o = new IntersectionObserver(
      (r) => {
        for (const s of r)
          if (s.isIntersecting && s.target.id) {
            e.setActiveSection(s.target.id);
            break;
          }
      },
      { rootMargin: "-20% 0px -65% 0px", threshold: 0.01 }
    );
    for (const r of Ni) {
      const s = document.getElementById(r);
      s && o.observe(s);
    }
    return () => o.disconnect();
  }, [e]), /* @__PURE__ */ a("div", { class: "shell", children: [
    /* @__PURE__ */ a(Da, { state: n, store: e }),
    /* @__PURE__ */ a(ui, { state: n, store: e }),
    /* @__PURE__ */ a("main", { class: "main-bands", children: [
      /* @__PURE__ */ a(ei, { state: n, store: e }),
      /* @__PURE__ */ a(ti, { state: n, store: e }),
      /* @__PURE__ */ a(Oi, { state: n, store: e }),
      /* @__PURE__ */ a(ni, { state: n }),
      /* @__PURE__ */ a(ii, { state: n, store: e }),
      /* @__PURE__ */ a(Oa, { state: n, store: e }),
      /* @__PURE__ */ a($a, { state: n, store: e })
    ] })
  ] });
}
function Hi(e) {
  const n = new Kn();
  window.apiFetch = n.raw.bind(n);
  const t = Mi({ api: n });
  return ha(/* @__PURE__ */ a(Di, { store: t }), e), t.start(), t;
}
if (typeof document < "u") {
  const e = document.getElementById("app");
  e && Hi(e);
}
export {
  Hi as mountDashboard
};
