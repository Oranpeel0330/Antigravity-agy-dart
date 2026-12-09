var Qe, F, cn, pe, Mt, dn, un, tt, Ne, Ie, pn, ft, ct, dt, $e = {}, Ue = [], In = /acit|ex(?:s|g|n|p|$)|rph|grid|ows|mnc|ntw|ine[ch]|zoo|^ord|itera/i, je = Array.isArray;
function re(t, n) {
  for (var e in n) t[e] = n[e];
  return t;
}
function mt(t) {
  t && t.parentNode && t.parentNode.removeChild(t);
}
function Pn(t, n, e) {
  var r, s, l, u = {};
  for (l in n) l == "key" ? r = n[l] : l == "ref" ? s = n[l] : u[l] = n[l];
  if (arguments.length > 2 && (u.children = arguments.length > 3 ? Qe.call(arguments, 2) : e), typeof t == "function" && t.defaultProps != null) for (l in t.defaultProps) u[l] === void 0 && (u[l] = t.defaultProps[l]);
  return He(t, u, r, s, null);
}
function He(t, n, e, r, s) {
  var l = { type: t, props: n, key: e, ref: r, __k: null, __: null, __b: 0, __e: null, __c: null, constructor: void 0, __v: s ?? ++cn, __i: -1, __u: 0 };
  return s == null && F.vnode != null && F.vnode(l), l;
}
function he(t) {
  return t.children;
}
function Re(t, n) {
  this.props = t, this.context = n;
}
function ke(t, n) {
  if (n == null) return t.__ ? ke(t.__, t.__i + 1) : null;
  for (var e; n < t.__k.length; n++) if ((e = t.__k[n]) != null && e.__e != null) return e.__e;
  return typeof t.type == "function" ? ke(t) : null;
}
function On(t) {
  if (t.__P && t.__d) {
    var n = t.__v, e = n.__e, r = [], s = [], l = re({}, n);
    l.__v = n.__v + 1, F.vnode && F.vnode(l), gt(t.__P, l, n, t.__n, t.__P.namespaceURI, 32 & n.__u ? [e] : null, r, e ?? ke(n), !!(32 & n.__u), s), l.__v = n.__v, l.__.__k[l.__i] = l, vn(r, l, s), n.__e = n.__ = null, l.__e != e && hn(l);
  }
}
function hn(t) {
  if ((t = t.__) != null && t.__c != null) return t.__e = t.__c.base = null, t.__k.some(function(n) {
    if (n != null && n.__e != null) return t.__e = t.__c.base = n.__e;
  }), hn(t);
}
function It(t) {
  (!t.__d && (t.__d = !0) && pe.push(t) && !Ge.__r++ || Mt != F.debounceRendering) && ((Mt = F.debounceRendering) || dn)(Ge);
}
function Ge() {
  try {
    for (var t, n = 1; pe.length; ) pe.length > n && pe.sort(un), t = pe.shift(), n = pe.length, On(t);
  } finally {
    pe.length = Ge.__r = 0;
  }
}
function fn(t, n, e, r, s, l, u, h, g, p, y) {
  var S, f, v, _, E, c, x = r && r.__k || Ue, T = n.length;
  for (g = An(e, n, x, g, T), S = 0; S < T; S++) (v = e.__k[S]) != null && (f = v.__i != -1 && x[v.__i] || $e, v.__i = S, c = gt(t, v, f, s, l, u, h, g, p, y), _ = v.__e, v.ref && f.ref != v.ref && (f.ref && vt(f.ref, null, v), y.push(v.ref, v.__c || _, v)), E == null && _ != null && (E = _), 4 & v.__u ? (g = mn(v, g, t), f.__e && (f.__e = null)) : typeof v.type == "function" && c !== void 0 ? g = c : _ && (g = _.nextSibling), v.__u &= -7);
  return e.__e = E, g;
}
function An(t, n, e, r, s) {
  var l, u, h, g, p, y = e.length, S = y, f = 0;
  for (t.__k = new Array(s), l = 0; l < s; l++) (u = n[l]) != null && typeof u != "boolean" && typeof u != "function" ? (typeof u == "string" || typeof u == "number" || typeof u == "bigint" || u.constructor == String ? u = t.__k[l] = He(null, u, null, null, null) : je(u) ? u = t.__k[l] = He(he, { children: u }, null, null, null) : u.constructor === void 0 && u.__b > 0 ? u = t.__k[l] = He(u.type, u.props, u.key, u.ref ? u.ref : null, u.__v) : t.__k[l] = u, g = l + f, u.__ = t, u.__b = t.__b + 1, h = null, (p = u.__i = Fn(u, e, g, S)) != -1 && (S--, (h = e[p]) && (h.__u |= 2)), h == null || h.__v == null ? (p == -1 && (s > y ? f-- : s < y && f++), typeof u.type != "function" && (u.__u |= 4)) : p != g && (p == g - 1 ? f-- : p == g + 1 ? f++ : (p > g ? f-- : f++, u.__u |= 4))) : t.__k[l] = null;
  if (S) for (l = 0; l < y; l++) (h = e[l]) != null && (2 & h.__u) == 0 && (h.__e == r && (r = ke(h)), bn(h, h));
  return r;
}
function mn(t, n, e) {
  var r, s;
  if (typeof t.type == "function") {
    for (r = t.__k, s = 0; r && s < r.length; s++) r[s] && (r[s].__ = t, n = mn(r[s], n, e));
    return n;
  }
  t.__e != n && (n && t.type && !n.parentNode && (n = ke(t)), n = e.insertBefore(t.__e, n || null));
  do
    n = n && n.nextSibling;
  while (n != null && n.nodeType == 8);
  return n;
}
function Fn(t, n, e, r) {
  var s, l, u, h = t.key, g = t.type, p = n[e], y = p != null && (2 & p.__u) == 0;
  if (p === null && h == null || y && h == p.key && g == p.type) return e;
  if (r > (y ? 1 : 0)) {
    for (s = e - 1, l = e + 1; s >= 0 || l < n.length; ) if ((p = n[u = s >= 0 ? s-- : l++]) != null && (2 & p.__u) == 0 && h == p.key && g == p.type) return u;
  }
  return -1;
}
function Pt(t, n, e) {
  n[0] == "-" ? t.setProperty(n, e ?? "") : t[n] = e == null ? "" : typeof e != "number" || In.test(n) ? e : e + "px";
}
function Ae(t, n, e, r, s) {
  var l, u;
  e: if (n == "style") if (typeof e == "string") t.style.cssText = e;
  else {
    if (typeof r == "string" && (t.style.cssText = r = ""), r) for (n in r) e && n in e || Pt(t.style, n, "");
    if (e) for (n in e) r && e[n] == r[n] || Pt(t.style, n, e[n]);
  }
  else if (n[0] == "o" && n[1] == "n") l = n != (n = n.replace(pn, "$1")), u = n.toLowerCase(), n = u in t || n == "onFocusOut" || n == "onFocusIn" ? u.slice(2) : n.slice(2), t.l || (t.l = {}), t.l[n + l] = e, e ? r ? e[Ie] = r[Ie] : (e[Ie] = ft, t.addEventListener(n, l ? dt : ct, l)) : t.removeEventListener(n, l ? dt : ct, l);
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
function Ot(t) {
  return function(n) {
    if (this.l) {
      var e = this.l[n.type + t];
      if (n[Ne] == null) n[Ne] = ft++;
      else if (n[Ne] < e[Ie]) return;
      return e(F.event ? F.event(n) : n);
    }
  };
}
function gt(t, n, e, r, s, l, u, h, g, p) {
  var y, S, f, v, _, E, c, x, T, O, L, N, P, q, H, I, k = n.type;
  if (n.constructor !== void 0) return null;
  128 & e.__u && (g = !!(32 & e.__u), l = [h = n.__e = e.__e]), (y = F.__b) && y(n);
  e: if (typeof k == "function") {
    S = u.length;
    try {
      if (T = n.props, O = k.prototype && k.prototype.render, L = (y = k.contextType) && r[y.__c], N = y ? L ? L.props.value : y.__ : r, e.__c ? x = (f = n.__c = e.__c).__ = f.__E : (O ? n.__c = f = new k(T, N) : (n.__c = f = new Re(T, N), f.constructor = k, f.render = Hn), L && L.sub(f), f.state || (f.state = {}), f.__n = r, v = f.__d = !0, f.__h = [], f._sb = []), O && f.__s == null && (f.__s = f.state), O && k.getDerivedStateFromProps != null && (f.__s == f.state && (f.__s = re({}, f.__s)), re(f.__s, k.getDerivedStateFromProps(T, f.__s))), _ = f.props, E = f.state, f.__v = n, v) O && k.getDerivedStateFromProps == null && f.componentWillMount != null && f.componentWillMount(), O && f.componentDidMount != null && f.__h.push(f.componentDidMount);
      else {
        if (O && k.getDerivedStateFromProps == null && T !== _ && f.componentWillReceiveProps != null && f.componentWillReceiveProps(T, N), n.__v == e.__v || !f.__e && f.shouldComponentUpdate != null && f.shouldComponentUpdate(T, f.__s, N) === !1) {
          n.__v != e.__v && (f.props = T, f.state = f.__s, f.__d = !1), n.__e = e.__e, n.__k = e.__k, n.__k.some(function(w) {
            w && (w.__ = n);
          }), Ue.push.apply(f.__h, f._sb), f._sb = [], f.__h.length && u.push(f), h = ke(e);
          break e;
        }
        f.componentWillUpdate != null && f.componentWillUpdate(T, f.__s, N), O && f.componentDidUpdate != null && f.__h.push(function() {
          f.componentDidUpdate(_, E, c);
        });
      }
      if (f.context = N, f.props = T, f.__P = t, f.__e = !1, P = F.__r, q = 0, O) f.state = f.__s, f.__d = !1, P && P(n), y = f.render(f.props, f.state, f.context), Ue.push.apply(f.__h, f._sb), f._sb = [];
      else do
        f.__d = !1, P && P(n), y = f.render(f.props, f.state, f.context), f.state = f.__s;
      while (f.__d && ++q < 25);
      f.state = f.__s, f.getChildContext != null && (r = re(re({}, r), f.getChildContext())), O && !v && f.getSnapshotBeforeUpdate != null && (c = f.getSnapshotBeforeUpdate(_, E)), H = y != null && y.type === he && y.key == null ? yn(y.props.children) : y, h = fn(t, je(H) ? H : [H], n, e, r, s, l, u, h, g, p), f.base = n.__e, n.__u &= -161, f.__h.length && u.push(f), x && (f.__E = f.__ = null);
    } catch (w) {
      if (u.length = S, n.__v = null, g || l != null) {
        if (w.then) {
          for (n.__u |= g ? 160 : 128; h && h.nodeType == 8 && h.nextSibling; ) h = h.nextSibling;
          l != null && (l[l.indexOf(h)] = null), n.__e = h;
        } else if (l != null) for (I = l.length; I--; ) mt(l[I]);
      } else n.__e = e.__e;
      n.__k == null && (n.__k = e.__k || []), w.then || gn(n), F.__e(w, n, e);
    }
  } else l == null && n.__v == e.__v ? (n.__k = e.__k, n.__e = e.__e) : h = n.__e = Nn(e.__e, n, e, r, s, l, u, g, p);
  return (y = F.diffed) && y(n), 128 & n.__u ? void 0 : h;
}
function gn(t) {
  t && (t.__c && (t.__c.__e = !0), t.__k && t.__k.some(gn));
}
function vn(t, n, e) {
  for (var r = 0; r < e.length; r++) vt(e[r], e[++r], e[++r]);
  F.__c && F.__c(n, t), t.some(function(s) {
    try {
      t = s.__h, s.__h = [], t.some(function(l) {
        l.call(s);
      });
    } catch (l) {
      F.__e(l, s.__v);
    }
  });
}
function yn(t) {
  return typeof t != "object" || t == null || t.__b > 0 ? t : je(t) ? t.map(yn) : t.constructor !== void 0 ? null : re({}, t);
}
function Nn(t, n, e, r, s, l, u, h, g) {
  var p, y, S, f, v, _, E, c = e.props || $e, x = n.props, T = n.type;
  if (T == "svg" ? s = "http://www.w3.org/2000/svg" : T == "math" ? s = "http://www.w3.org/1998/Math/MathML" : s || (s = "http://www.w3.org/1999/xhtml"), l != null) {
    for (p = 0; p < l.length; p++) if ((v = l[p]) && "setAttribute" in v == !!T && (T ? v.localName == T : v.nodeType == 3)) {
      t = v, l[p] = null;
      break;
    }
  }
  if (t == null) {
    if (T == null) return document.createTextNode(x);
    t = document.createElementNS(s, T, x.is && x), h && (F.__m && F.__m(n, l), h = !1), l = null;
  }
  if (T == null) c === x || h && t.data == x || (t.data = x);
  else {
    if (l = T == "textarea" && x.defaultValue != null ? null : l && Qe.call(t.childNodes), !h && l != null) for (c = {}, p = 0; p < t.attributes.length; p++) c[(v = t.attributes[p]).name] = v.value;
    for (p in c) v = c[p], p == "dangerouslySetInnerHTML" ? S = v : p == "children" || p in x || p == "value" && "defaultValue" in x || p == "checked" && "defaultChecked" in x || Ae(t, p, null, v, s);
    for (p in x) v = x[p], p == "children" ? f = v : p == "dangerouslySetInnerHTML" ? y = v : p == "value" ? _ = v : p == "checked" ? E = v : h && typeof v != "function" || c[p] === v || Ae(t, p, v, c[p], s);
    if (y) h || S && (y.__html == S.__html || y.__html == t.innerHTML) || (t.innerHTML = y.__html), n.__k = [];
    else if (S && (t.innerHTML = ""), fn(n.type == "template" ? t.content : t, je(f) ? f : [f], n, e, r, T == "foreignObject" ? "http://www.w3.org/1999/xhtml" : s, l, u, l ? l[0] : e.__k && ke(e, 0), h, g), l != null) for (p = l.length; p--; ) mt(l[p]);
    h && T != "textarea" || (p = "value", T == "progress" && _ == null ? t.removeAttribute("value") : _ != null && (_ !== t[p] || T == "progress" && !_ || T == "option" && _ != c[p]) && Ae(t, p, _, c[p], s), p = "checked", E != null && E != t[p] && Ae(t, p, E, c[p], s));
  }
  return t;
}
function vt(t, n, e) {
  try {
    if (typeof t == "function") {
      var r = typeof t.__u == "function";
      r && t.__u(), r && n == null || (t.__u = t(n));
    } else t.current = n;
  } catch (s) {
    F.__e(s, e);
  }
}
function bn(t, n, e) {
  var r, s;
  if (F.unmount && F.unmount(t), (r = t.ref) && (r.current && r.current != t.__e || vt(r, null, n)), (r = t.__c) != null) {
    if (r.componentWillUnmount) try {
      r.componentWillUnmount();
    } catch (l) {
      F.__e(l, n);
    }
    r.base = r.__P = r.__n = null;
  }
  if (r = t.__k) for (s = 0; s < r.length; s++) r[s] && bn(r[s], n, e || typeof t.type != "function");
  e || mt(t.__e), t.__c = t.__ = t.__e = void 0;
}
function Hn(t, n, e) {
  return this.constructor(t, e);
}
function Rn(t, n, e) {
  var r, s, l, u;
  n == document && (n = document.documentElement), F.__ && F.__(t, n), s = (r = !1) ? null : n.__k, l = [], u = [], gt(n, t = n.__k = Pn(he, null, [t]), s || $e, $e, n.namespaceURI, s ? null : n.firstChild ? Qe.call(n.childNodes) : null, l, s ? s.__e : n.firstChild, r, u), vn(l, t, u), t.props.children = null;
}
Qe = Ue.slice, F = { __e: function(t, n, e, r) {
  for (var s, l, u; n = n.__; ) if ((s = n.__c) && !s.__) try {
    if ((l = s.constructor) && l.getDerivedStateFromError != null && (s.setState(l.getDerivedStateFromError(t)), u = s.__d), s.componentDidCatch != null && (s.componentDidCatch(t, r || {}), u = s.__d), u) return s.__E = s;
  } catch (h) {
    t = h;
  }
  throw t;
} }, cn = 0, Re.prototype.setState = function(t, n) {
  var e;
  e = this.__s != null && this.__s != this.state ? this.__s : this.__s = re({}, this.state), typeof t == "function" && (t = t(re({}, e), this.props)), t && re(e, t), t != null && this.__v && (n && this._sb.push(n), It(this));
}, Re.prototype.forceUpdate = function(t) {
  this.__v && (this.__e = !0, t && this.__h.push(t), It(this));
}, Re.prototype.render = he, pe = [], dn = typeof Promise == "function" ? Promise.prototype.then.bind(Promise.resolve()) : setTimeout, un = function(t, n) {
  return t.__v.__b - n.__v.__b;
}, Ge.__r = 0, tt = Math.random().toString(8), Ne = "__d" + tt, Ie = "__a" + tt, pn = /(PointerCapture)$|Capture$/i, ft = 0, ct = Ot(!1), dt = Ot(!0);
var Dn = 0;
function a(t, n, e, r, s, l) {
  n || (n = {});
  var u, h, g = n;
  if ("ref" in g) for (h in g = {}, n) h == "ref" ? u = n[h] : g[h] = n[h];
  var p = { type: t, props: g, key: e, ref: u, __k: null, __: null, __b: 0, __e: null, __c: null, constructor: void 0, __v: --Dn, __i: -1, __u: 0, __source: s, __self: l };
  if (typeof t == "function" && (u = t.defaultProps)) for (h in u) g[h] === void 0 && (g[h] = u[h]);
  return F.vnode && F.vnode(p), p;
}
class qn extends Error {
  constructor(n, e, r, s) {
    super(r), this.name = "ApiClientError", this.status = n, this.path = e, this.body = s;
  }
}
class kn {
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
    const r = new Headers(e.headers ?? {}), s = this.getSidecarToken(), l = this.getCsrfToken();
    s && !r.has("X-Sidecar-Token") && r.set("X-Sidecar-Token", s), l && !r.has("X-Agy-Dart-Token") && r.set("X-Agy-Dart-Token", l);
    const u = (e.method ?? "GET").toUpperCase();
    let h = e.body;
    u === "POST" && (r.has("Content-Type") || r.set("Content-Type", "application/json"), h === void 0 && (h = "{}"));
    const g = { ...e, method: u, headers: r };
    h !== void 0 && (g.body = h);
    const p = this.getSidecarFetch();
    return p ? p(n, g) : this.getFetchImpl()(n, g);
  }
  async request(n, e, r = {}) {
    const s = await this.raw(n, {
      ...r,
      method: "POST",
      body: JSON.stringify(e ?? {})
    }), l = await s.text();
    let u;
    if (l)
      try {
        u = JSON.parse(l);
      } catch {
        u = void 0;
      }
    if (!s.ok) {
      const h = u, g = h && typeof h.error == "string" && h.error || `HTTP ${s.status} for ${n}`;
      throw new qn(s.status, n, g, u ?? l);
    }
    return u;
  }
  connectIslandStream(n, e = {}) {
    let r = !1, s = null, l = null, u = null, h = 1e3;
    const g = () => {
      if (s !== null && (clearTimeout(s), s = null), l !== null && (clearTimeout(l), l = null), u) {
        try {
          u.abort();
        } catch {
        }
        u = null;
      }
    }, p = () => {
      if (r) return;
      n.onTransportChange?.("polling");
      const v = async () => {
        if (!r)
          try {
            const _ = await this.request("/api/island-state", e);
            r || n.onSnapshot(_);
          } catch (_) {
            r || n.onError?.(_);
          } finally {
            r || (s = setTimeout(() => {
              v();
            }, this.pollIntervalMs));
          }
      };
      v();
    }, y = () => {
      if (r) return;
      const v = h;
      h = Math.min(1e4, Math.round(h * 1.8)), l = setTimeout(() => {
        l = null, r || f();
      }, v);
    }, S = () => {
      const v = new URLSearchParams();
      e.conversationId && v.set("conversationId", e.conversationId), e.sessionId && v.set("sessionId", e.sessionId), e.scope && v.set("scope", e.scope), e.autoFollow !== void 0 && e.autoFollow !== null && v.set("autoFollow", String(e.autoFollow));
      const _ = v.toString();
      return _ ? `/api/island-stream?${_}` : "/api/island-stream";
    }, f = async () => {
      if (r) return;
      if (this.detectMode() === "sidecar-app") {
        p();
        return;
      }
      const v = typeof AbortController == "function" ? new AbortController() : null;
      u = v;
      try {
        const _ = new Headers({ Accept: "text/event-stream" }), E = this.getCsrfToken(), c = this.getSidecarToken();
        E && _.set("X-Agy-Dart-Token", E), c && _.set("X-Sidecar-Token", c);
        const x = await this.getFetchImpl()(S(), {
          method: "GET",
          headers: _,
          signal: v?.signal
        });
        if (x.status === 404 || x.status === 405) {
          p();
          return;
        }
        if (!x.ok || !x.body || typeof x.body.getReader != "function") {
          y();
          return;
        }
        n.onTransportChange?.("sse"), h = 1e3;
        const T = x.body.getReader(), O = new TextDecoder();
        let L = "";
        for (; !r; ) {
          const { done: N, value: P } = await T.read();
          if (N) break;
          if (!P) continue;
          L += O.decode(P, { stream: !0 });
          const q = L.split(/\r?\n/);
          L = q.pop() ?? "";
          for (const H of q) {
            if (!H.startsWith("data:")) continue;
            const I = H.slice(5).trim();
            if (I)
              try {
                const k = JSON.parse(I);
                n.onSnapshot(k);
              } catch (k) {
                n.onError?.(k);
              }
          }
        }
        r || y();
      } catch (_) {
        r || (n.onError?.(_), y());
      } finally {
        u === v && (u = null);
      }
    };
    return f(), {
      stop: () => {
        r = !0, g();
      }
    };
  }
}
var Pe, R, nt, At, We = 0, wn = [], D = F, Ft = D.__b, Nt = D.__r, Ht = D.diffed, Rt = D.__c, Dt = D.unmount, qt = D.__;
function yt(t, n) {
  D.__h && D.__h(R, t, We || n), We = 0;
  var e = R.__H || (R.__H = { __: [], __h: [] });
  return t >= e.__.length && e.__.push({}), e.__[t];
}
function bt(t) {
  return We = 1, Kn(Cn, t);
}
function Kn(t, n, e) {
  var r = yt(Pe++, 2);
  if (r.t = t, !r.__c && (r.__ = [Cn(void 0, n), function(h) {
    var g = r.__N ? r.__N[0] : r.__[0], p = r.t(g, h);
    g !== p && (r.__N = [p, r.__[1]], r.__c.setState({}));
  }], r.__c = R, !R.__f)) {
    var s = function(h, g, p) {
      if (!r.__c.__H) return !0;
      var y = !1, S = r.__c.props !== h;
      if (r.__c.__H.__.some(function(v) {
        if (v.__N) {
          y = !0;
          var _ = v.__[0];
          v.__ = v.__N, v.__N = void 0, _ !== v.__[0] && (S = !0);
        }
      }), l) {
        var f = l.call(this, h, g, p);
        return y ? f || S : f;
      }
      return !y || S;
    };
    R.__f = !0;
    var l = R.shouldComponentUpdate, u = R.componentWillUpdate;
    R.componentWillUpdate = function(h, g, p) {
      if (this.__e) {
        var y = l;
        l = void 0, s(h, g, p), l = y;
      }
      u && u.call(this, h, g, p);
    }, R.shouldComponentUpdate = s;
  }
  return r.__N || r.__;
}
function De(t, n) {
  var e = yt(Pe++, 3);
  !D.__s && Tn(e.__H, n) && (e.__ = t, e.u = n, R.__H.__h.push(e));
}
function $n(t) {
  return We = 5, Un(function() {
    return { current: t };
  }, []);
}
function Un(t, n) {
  var e = yt(Pe++, 7);
  return Tn(e.__H, n) && (e.__ = t(), e.__H = n, e.__h = t), e.__;
}
function Gn() {
  for (var t; t = wn.shift(); ) {
    var n = t.__H;
    if (t.__P && n) try {
      n.__h.some(qe), n.__h.some(ut), n.__h = [];
    } catch (e) {
      n.__h = [], D.__e(e, t.__v);
    }
  }
}
D.__b = function(t) {
  R = null, Ft && Ft(t);
}, D.__ = function(t, n) {
  t && n.__k && n.__k.__m && (t.__m = n.__k.__m), qt && qt(t, n);
}, D.__r = function(t) {
  Nt && Nt(t), Pe = 0;
  var n = (R = t.__c).__H;
  n && (nt === R ? (n.__h = [], R.__h = [], n.__.some(function(e) {
    e.__N && (e.__ = e.__N), e.u = e.__N = void 0;
  })) : (n.__h.some(qe), n.__h.some(ut), n.__h = [], Pe = 0)), nt = R;
}, D.diffed = function(t) {
  Ht && Ht(t);
  var n = t.__c;
  n && n.__H && (n.__H.__h.length && (wn.push(n) !== 1 && At === D.requestAnimationFrame || ((At = D.requestAnimationFrame) || Wn)(Gn)), n.__H.__.some(function(e) {
    e.u && (e.__H = e.u, e.u = void 0);
  })), nt = R = null;
}, D.__c = function(t, n) {
  n.some(function(e) {
    try {
      e.__h.some(qe), e.__h = e.__h.filter(function(r) {
        return !r.__ || ut(r);
      });
    } catch (r) {
      n.some(function(s) {
        s.__h && (s.__h = []);
      }), n = [], D.__e(r, e.__v);
    }
  }), Rt && Rt(t, n);
}, D.unmount = function(t) {
  Dt && Dt(t);
  var n, e = t.__c;
  e && e.__H && (e.__H.__.some(function(r) {
    try {
      qe(r);
    } catch (s) {
      n = s;
    }
  }), e.__H = void 0, n && D.__e(n, e.__v));
};
var Kt = typeof requestAnimationFrame == "function";
function Wn(t) {
  var n, e = function() {
    clearTimeout(r), Kt && cancelAnimationFrame(n), setTimeout(t);
  }, r = setTimeout(e, 35);
  Kt && (n = requestAnimationFrame(e));
}
function qe(t) {
  var n = R, e = t.__c;
  typeof e == "function" && (t.__c = void 0, e()), R = n;
}
function ut(t) {
  var n = R;
  t.__c = t.__(), R = n;
}
function Tn(t, n) {
  return !t || t.length !== n.length || n.some(function(e, r) {
    return e !== t[r];
  });
}
function Cn(t, n) {
  return typeof n == "function" ? n(t) : n;
}
const _n = "agy-dart-ui-lang", at = {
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
function $t(t) {
  const n = String(t ?? "").trim().toLowerCase();
  return n === "zh" || n === "en" ? n : null;
}
function zn(t = {}) {
  try {
    const n = t.search ?? (typeof window < "u" ? window.location?.search ?? "" : ""), e = new URLSearchParams(n), r = $t(e.get("lang"));
    if (r) return r;
  } catch {
  }
  try {
    const n = t.storage !== void 0 ? t.storage : typeof localStorage < "u" ? localStorage : null;
    if (n) {
      const e = $t(n.getItem(_n));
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
function Vn(t, n = typeof localStorage < "u" ? localStorage : null) {
  try {
    n?.setItem(_n, t);
  } catch {
  }
}
function Qn(t, n) {
  if (!n) return t;
  let e = t;
  for (const [r, s] of Object.entries(n))
    e = e.split(`{${r}}`).join(String(s ?? ""));
  return e;
}
function o(t, n, e) {
  const s = (at[t] ?? at.en)[n] ?? at.en[n] ?? n;
  return Qn(s, e);
}
function W(t) {
  const n = Number(t || 0);
  return !Number.isFinite(n) || n <= 0 ? "0 B" : n < 1024 ? `${n} B` : n < 1024 * 1024 ? `${(n / 1024).toFixed(1)} KB` : `${(n / (1024 * 1024)).toFixed(2)} MB`;
}
function ee(t) {
  const n = Math.max(0, Math.round(Number(t || 0)));
  if (n < 60) return `${n}s`;
  const e = Math.floor(n / 60), r = n % 60;
  return r === 0 ? `${e}m` : `${e}m${r}s`;
}
function ie(t) {
  const n = Math.max(0, Math.round(Number(t || 0)));
  return n >= 1e3 ? `${Math.round(n / 1e3)}k` : String(n);
}
function jn(t = typeof document < "u" ? document : null) {
  const n = t?.querySelector('meta[name="agy-dart-version"]')?.getAttribute("content")?.trim() ?? "";
  return !n || n === "__AGY_DART_VERSION__" ? "--" : n.startsWith("v") ? n : `v${n}`;
}
function Yn(t, n, e = Date.now()) {
  if (!t || t <= 0) return o(n, "quotaJustNow");
  const r = Math.max(0, Math.floor((e - t) / 1e3));
  if (r < 60) return o(n, "quotaJustNow");
  const s = Math.floor(r / 60);
  return s < 60 ? o(n, "quotaMinsAgo", { m: s }) : o(n, "quotaHoursAgo", { h: Math.floor(s / 60) });
}
function ze(t, n, e, r = Date.now()) {
  if (!t || t <= 0)
    return n >= 100 ? o(e, "quotaFullShort") : "--";
  const s = t - r;
  if (s <= 0) return o(e, "quotaResetSoon");
  const l = Math.ceil(s / 6e4);
  if (l < 60) return `${l}m`;
  const u = Math.floor(l / 60), h = l % 60;
  if (u < 24) return h > 0 ? `${u}h${h}m` : `${u}h`;
  const g = Math.floor(u / 24), p = u % 24;
  return p > 0 ? `${g}d${p}h` : `${g}d`;
}
async function Jn(t, n = typeof document < "u" ? document : null) {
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
const Ut = [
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
], Zn = /* @__PURE__ */ new Set([2048, 4096, 8192, 16384, 32768, 46080, 65536, 0]);
function Xn({ state: t, store: n }) {
  const { locale: e } = t, [r, s] = bt(""), l = t.island?.windowTokens ?? t.cacheDiag?.modelProfile?.windowTokens ?? 2e5, u = Math.max(1, Math.round(l / 1e3)), h = Math.round(l * t.warmMinCtxPct / 100 / 1e3), g = t.warmMinCtxPct <= 0 ? o(e, "kaMinCtxNoMin") : `≈${h}k/${u}k`, p = t.scope === "lifetime" ? o(e, "cutoffLifetimeLabel") : t.scope === "app" ? o(e, "cutoffAppLabel") : o(e, "cutoffConvLabel"), y = t.scope === "app" ? o(e, "scopeApp") : t.scope === "lifetime" ? o(e, "scopeLifetime") : o(e, "scopeConv"), S = !Zn.has(t.cutoffBytes), f = async () => {
    await n.addCustomExemption(r) && s("");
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
            /* @__PURE__ */ a("h2", { class: "card-title", children: o(e, "exemptTitle") }),
            /* @__PURE__ */ a("span", { class: "muted-note", children: o(e, "exemptSub") })
          ] }),
          /* @__PURE__ */ a("span", { class: "accordion-right", children: [
            /* @__PURE__ */ a("span", { id: "category-summary", class: "mono muted-note", children: o(e, "catSummary", {
              active: t.activeCategories.length,
              total: Ut.length
            }) }),
            /* @__PURE__ */ a("span", { id: "custom-count", class: "mono muted-note", children: o(e, "customCount", { n: t.customExtensions.length }) })
          ] })
        ] }),
        /* @__PURE__ */ a("div", { class: "accordion-body", children: [
          /* @__PURE__ */ a("div", { class: "card-head", children: [
            /* @__PURE__ */ a("span", { class: "muted-note", title: o(e, "attachExemptTip"), children: o(e, "attachExemptText") }),
            /* @__PURE__ */ a("div", { class: "card-actions", children: [
              /* @__PURE__ */ a("div", { id: "ka-min-ctx-control", class: "cutoff-control", title: o(e, "kaMinCtxTip"), children: [
                /* @__PURE__ */ a("span", { id: "ka-min-ctx-label", children: o(e, "kaMinCtxLabel") }),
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
                    onChange: (v) => n.setWarmMinCtxPct(Number(v.target.value || 0))
                  }
                ),
                /* @__PURE__ */ a("span", { class: "mono muted-note", children: "%" }),
                /* @__PURE__ */ a("span", { id: "ka-min-ctx-k-hint", class: "mono muted-note", children: g })
              ] }),
              /* @__PURE__ */ a("div", { class: "cutoff-control", children: [
                /* @__PURE__ */ a("span", { id: "cutoff-scope-label", children: p }),
                /* @__PURE__ */ a(
                  "select",
                  {
                    id: "cutoff-select",
                    class: "cutoff-select",
                    value: String(t.cutoffBytes),
                    onChange: (v) => void n.setCutoffBytes(Number(v.target.value || 0)),
                    children: [
                      /* @__PURE__ */ a("option", { value: "2048", children: "2 KB" }),
                      /* @__PURE__ */ a("option", { value: "4096", children: "4 KB" }),
                      /* @__PURE__ */ a("option", { value: "8192", children: "8 KB" }),
                      /* @__PURE__ */ a("option", { value: "16384", children: "16 KB" }),
                      /* @__PURE__ */ a("option", { value: "32768", children: "32 KB" }),
                      /* @__PURE__ */ a("option", { id: "cutoff-host-opt", value: "46080", children: o(e, "cutoffHostCap") }),
                      /* @__PURE__ */ a("option", { value: "65536", children: "64 KB" }),
                      /* @__PURE__ */ a("option", { id: "cutoff-none-opt", value: "0", children: o(e, "cutoffNone") }),
                      S && /* @__PURE__ */ a("option", { "data-custom-cutoff": "1", value: String(t.cutoffBytes), children: o(e, "cutoffCustomFmt", { size: W(t.cutoffBytes) }) })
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
                  title: o(e, "resetDefaultsTip"),
                  onClick: () => void n.resetExemptions(),
                  children: o(e, "resetDefaultsBtn")
                }
              )
            ] })
          ] }),
          /* @__PURE__ */ a("div", { class: "rn-field-label", children: o(e, "fileCategoriesLabel") }),
          /* @__PURE__ */ a("div", { class: "footnote", children: o(e, "categoryProtectHint") }),
          /* @__PURE__ */ a("div", { id: "category-toggles", class: "chip-group", children: Ut.map((v) => {
            const _ = t.activeCategories.includes(v.id), E = o(e, v.labelKey), c = v.extensions.slice(0, 6).join(", ") + (v.extensions.length > 6 ? ", ..." : ""), x = o(e, "catTip", {
              name: E,
              count: v.extensions.length,
              sample: c,
              action: o(e, _ ? "actionDisable" : "actionEnable")
            });
            return /* @__PURE__ */ a(
              "button",
              {
                type: "button",
                "data-cat": v.id,
                class: `toggle-chip ${_ ? "is-on" : ""}`,
                "aria-pressed": _,
                title: x,
                onClick: () => void n.toggleExemptCategory(v.id),
                children: [
                  /* @__PURE__ */ a("span", { class: "toggle-chip-dot", "aria-hidden": "true" }),
                  /* @__PURE__ */ a("span", { children: E })
                ]
              },
              v.id
            );
          }) }),
          /* @__PURE__ */ a("div", { class: "rn-field-block", children: [
            /* @__PURE__ */ a("div", { class: "rn-field-label", children: o(e, "customTypesLabel") }),
            /* @__PURE__ */ a("div", { id: "exempt-tags", class: "chip-group", children: t.customExtensions.length === 0 ? /* @__PURE__ */ a("span", { class: "muted-note", children: o(e, "noCustomExt") }) : t.customExtensions.map((v) => /* @__PURE__ */ a("span", { class: "ext-chip", children: [
              /* @__PURE__ */ a("span", { children: v }),
              /* @__PURE__ */ a(
                "button",
                {
                  type: "button",
                  "data-ext": v,
                  class: "ext-remove",
                  title: o(e, "removeCustomTip"),
                  onClick: () => void n.removeCustomExemption(v),
                  children: "×"
                }
              )
            ] }, v)) }),
            /* @__PURE__ */ a("div", { class: "input-row", children: [
              /* @__PURE__ */ a(
                "input",
                {
                  id: "new-exempt-input",
                  type: "text",
                  class: "text-input",
                  placeholder: o(e, "customExtPlaceholder"),
                  value: r,
                  onInput: (v) => s(v.target.value),
                  onKeyDown: (v) => {
                    v.key === "Enter" && !v.isComposing && f();
                  }
                }
              ),
              /* @__PURE__ */ a(
                "button",
                {
                  id: "add-exempt-btn",
                  type: "button",
                  class: "btn",
                  onClick: () => void f(),
                  children: o(e, "addBtn")
                }
              )
            ] }),
            t.exemptError && /* @__PURE__ */ a("div", { class: "muted-note val-danger", children: t.exemptError })
          ] }),
          /* @__PURE__ */ a("div", { id: "exempt-scope-explain", class: "footnote", children: [
            o(e, "exemptScopeExplainPrefix"),
            " ",
            /* @__PURE__ */ a("strong", { id: "exempt-scope-note", children: y }),
            " ",
            o(e, "exemptScopeExplainSuffix")
          ] })
        ] })
      ]
    }
  );
}
function ea({ state: t, store: n }) {
  if (!t.isFramelessIsland)
    return null;
  const { locale: e } = t, r = t.island, s = !!r?.hasUsage, l = s ? Math.max(0, Math.min(100, Math.round(r?.contextPct ?? 0))) : 0, u = (r?.watermark ?? "ok").toLowerCase(), h = u === "critical" || l >= 85 ? "critical" : u === "warn" || u === "high" || l >= 65 ? "warn" : "ok", g = !!r?.isBusy, p = r?.ttlRemainingSec ?? -1, y = g ? o(e, "islandCapsuleBusy") : p === 0 ? o(e, "islandCapsuleExpired") : p > 0 ? ee(p) : o(e, "islandCapsuleReady"), S = r?.activeConversationTitle?.trim() || "agy-dart";
  return /* @__PURE__ */ a(he, { children: [
    /* @__PURE__ */ a(
      "div",
      {
        id: "island-capsule-bar",
        class: "island-capsule-bar",
        role: "button",
        tabIndex: 0,
        title: o(e, "islandCapsuleTip"),
        "aria-label": "Dynamic Island capsule",
        onClick: () => n.handleFramelessCapsuleClick(),
        onMouseDown: (f) => {
          f.button === 0 && f.target?.id === "island-capsule-dot" && n.handleFramelessDragMouseDown(f.detail);
        },
        onKeyDown: (f) => {
          (f.key === "Enter" || f.key === " ") && (f.preventDefault(), n.expandFramelessIsland({ lock: !0 }));
        },
        children: [
          /* @__PURE__ */ a(
            "span",
            {
              id: "island-capsule-dot",
              class: `island-capsule-dot ${g ? "is-busy" : ""}`,
              "data-level": h,
              "aria-hidden": "true"
            }
          ),
          /* @__PURE__ */ a("span", { id: "island-capsule-pct", class: "island-capsule-pct mono", children: s ? `${l}%` : "--%" }),
          /* @__PURE__ */ a("span", { class: "island-capsule-track", "aria-hidden": "true", children: /* @__PURE__ */ a(
            "span",
            {
              id: "island-capsule-fill",
              class: "island-capsule-fill",
              "data-level": h,
              style: { width: `${l.toFixed(1)}%` }
            }
          ) }),
          /* @__PURE__ */ a("span", { id: "island-capsule-ttl", class: "island-capsule-ttl mono", children: y })
        ]
      }
    ),
    /* @__PURE__ */ a("div", { id: "island-frameless-strip", class: "island-frameless-strip", children: [
      /* @__PURE__ */ a(
        "div",
        {
          id: "island-frameless-drag",
          class: "island-frameless-drag",
          title: o(e, "islandDragTip"),
          onMouseDown: (f) => {
            f.button === 0 && n.handleFramelessDragMouseDown(f.detail);
          },
          onDblClick: () => n.toggleFramelessLock(),
          children: [
            /* @__PURE__ */ a(
              "span",
              {
                id: "island-strip-dot",
                class: `island-capsule-dot ${g ? "is-busy" : ""}`,
                "data-level": h,
                "aria-hidden": "true"
              }
            ),
            /* @__PURE__ */ a("span", { id: "island-frameless-title", class: "island-frameless-title", title: S, children: S })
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
            title: o(e, "islandCollapseTip"),
            "aria-label": o(e, "islandCollapseTip"),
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
            title: o(e, t.islandLocked ? "islandLockOnTip" : "islandLockOffTip"),
            "aria-label": o(e, t.islandLocked ? "islandLockOnTip" : "islandLockOffTip"),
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
            title: o(e, t.popoutPinned ? "popoutPinOnTip" : "popoutPinOffTip"),
            "aria-label": o(e, t.popoutPinned ? "popoutPinOnTip" : "popoutPinOffTip"),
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
            title: o(e, t.islandHostOnly ? "islandHostOnlyOnTip" : "islandHostOnlyOffTip"),
            "aria-label": o(e, t.islandHostOnly ? "islandHostOnlyOnTip" : "islandHostOnlyOffTip"),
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
            title: o(e, t.popoutShowQuota ? "islandQuotaOnTip" : "islandQuotaOffTip"),
            "aria-label": o(e, t.popoutShowQuota ? "islandQuotaOnTip" : "islandQuotaOffTip"),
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
            title: o(e, t.islandAutoLaunch ? "islandAutoLaunchOnTip" : "islandAutoLaunchOffTip"),
            "aria-label": o(e, t.islandAutoLaunch ? "islandAutoLaunchOnTip" : "islandAutoLaunchOffTip"),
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
            title: o(e, "islandCloseTip"),
            "aria-label": o(e, "islandCloseTip"),
            onClick: () => n.closeFramelessIsland(),
            children: /* @__PURE__ */ a("svg", { fill: "none", viewBox: "0 0 24 24", stroke: "currentColor", "stroke-width": "2.2", "aria-hidden": "true", children: /* @__PURE__ */ a("path", { "stroke-linecap": "round", d: "M6 6l12 12M18 6L6 18" }) })
          }
        )
      ] })
    ] })
  ] });
}
function ta(t) {
  return t <= 0 ? 0 : Math.min(800, Math.max(50, Math.round(t / 40)));
}
function na({ state: t, store: n }) {
  const { locale: e } = t, r = !!t.doctor?.ok && t.doctor?.doctor?.integrity === "ok", s = e === "zh" ? "：" : ": ", l = t.doctor?.doctor?.health, u = (l?.dbSizeBytes ?? 0) + (l?.walSizeBytes ?? 0), h = Number(l?.reclaimableBytes ?? 0), g = Number(l?.reclaimablePct ?? 0), p = h > 0 && (h >= 65536 || g >= 10), y = t.stats?.stats?.breakdown, S = y?.cliFilters ?? 0, f = y?.dedups ?? 0, v = t.cutoffBytes === 0 ? o(e, "gateReadDisabled") : o(e, "gateReadEnabled", {
    size: W(t.cutoffBytes),
    lines: ta(t.cutoffBytes),
    noise: "16 KB",
    review: "128 KB"
  }), _ = t.maintenanceStatus === "running" ? o(e, "vacuumingBtn") : t.maintenanceStatus === "deferred" ? o(e, "vacuumDeferredBtn") : t.maintenanceStatus === "ok" ? t.maintenanceReclaimedBytes > 0 ? o(e, "vacuumFreedBtn", { size: W(t.maintenanceReclaimedBytes) }) : o(e, "vacuumOkBtn") : o(e, "vacuumBtn");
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
            /* @__PURE__ */ a("h2", { class: "card-title", children: o(e, "gatesHealthTitle") })
          ] }),
          /* @__PURE__ */ a("span", { class: "accordion-right", children: /* @__PURE__ */ a(
            "span",
            {
              id: "doctor-status",
              class: `badge ${r ? "is-ok" : t.doctor ? "is-danger" : ""}`,
              children: t.doctor ? o(e, r ? "statusHealthy" : "diagCheckFailed") : "--"
            }
          ) })
        ] }),
        /* @__PURE__ */ a("div", { class: "accordion-body", children: [
          /* @__PURE__ */ a("div", { class: "card-head", children: [
            /* @__PURE__ */ a("span", { class: "card-title", children: o(e, "gatesTitle") }),
            /* @__PURE__ */ a("div", { class: "card-actions", children: [
              /* @__PURE__ */ a(
                "button",
                {
                  id: "toggle-cli-filter-btn",
                  type: "button",
                  class: `toggle-chip ${t.cliFilterEnabled ? "is-on" : ""}`,
                  "data-enabled": t.cliFilterEnabled ? "1" : "0",
                  "aria-pressed": t.cliFilterEnabled,
                  title: o(e, "cliFilterTip"),
                  onClick: () => void n.toggleCliFilter(),
                  children: [
                    o(e, "cliFilterLabel"),
                    s,
                    o(e, t.cliFilterEnabled ? "stateOn" : "stateOff")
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
                  title: o(e, "readDedupTip"),
                  onClick: () => void n.toggleReadDedup(),
                  children: [
                    o(e, "readDedupLabel"),
                    s,
                    o(e, t.readDedupEnabled ? "stateOn" : "stateOff")
                  ]
                }
              )
            ] })
          ] }),
          /* @__PURE__ */ a("div", { class: "gate-list", children: [
            /* @__PURE__ */ a("div", { class: "gate-item", title: o(e, "gateReadTip"), children: [
              /* @__PURE__ */ a("span", { class: "gate-bullet", "aria-hidden": "true" }),
              /* @__PURE__ */ a("div", { children: [
                /* @__PURE__ */ a("span", { class: "gate-name", children: "PreToolUse (read_file):" }),
                /* @__PURE__ */ a("span", { id: "gate-read-cutoff", children: v })
              ] })
            ] }),
            /* @__PURE__ */ a("div", { class: "gate-item", title: o(e, "gateCmdTip"), children: [
              /* @__PURE__ */ a("span", { class: "gate-bullet", "aria-hidden": "true" }),
              /* @__PURE__ */ a("div", { children: [
                /* @__PURE__ */ a("span", { class: "gate-name", children: "PreToolUse (run_command):" }),
                /* @__PURE__ */ a("span", { children: [
                  o(e, "gateCmdLead"),
                  /* @__PURE__ */ a("code", { children: "git" }),
                  o(e, "gateCmdMid"),
                  /* @__PURE__ */ a("code", { children: "cat" }),
                  o(e, "gateCmdOr"),
                  /* @__PURE__ */ a("code", { children: "Get-Content" })
                ] })
              ] })
            ] }),
            /* @__PURE__ */ a("div", { class: "gate-item", title: o(e, "gateLifecycleTip"), children: [
              /* @__PURE__ */ a("span", { class: "gate-bullet", "aria-hidden": "true" }),
              /* @__PURE__ */ a("div", { children: [
                /* @__PURE__ */ a("span", { class: "gate-name", children: "SessionStart / PostToolUse / PreInvocation:" }),
                /* @__PURE__ */ a("span", { children: o(e, "gateLifecycleDesc") })
              ] })
            ] })
          ] }),
          /* @__PURE__ */ a("div", { class: "health-divider", children: [
            /* @__PURE__ */ a("div", { class: "card-head", children: [
              /* @__PURE__ */ a("span", { class: "card-title", children: o(e, "healthTitle") }),
              /* @__PURE__ */ a("div", { class: "card-actions", children: [
                /* @__PURE__ */ a(
                  "button",
                  {
                    id: "vacuum-only-btn",
                    type: "button",
                    class: `btn btn-ghost btn-sm ${p ? "" : "hidden"}`,
                    title: o(e, "vacuumOnlyTip"),
                    disabled: t.maintenanceStatus === "running",
                    onClick: () => void n.runMaintenance("optimize"),
                    children: o(e, "vacuumOnlyBtn")
                  }
                ),
                /* @__PURE__ */ a(
                  "button",
                  {
                    id: "vacuum-btn",
                    type: "button",
                    class: "btn btn-ghost btn-sm",
                    title: o(e, "vacuumTip"),
                    disabled: t.maintenanceStatus === "running",
                    onClick: () => void n.runMaintenance("vacuum"),
                    children: _
                  }
                )
              ] })
            ] }),
            /* @__PURE__ */ a("div", { class: "metrics-grid", children: [
              /* @__PURE__ */ a("div", { class: "metric-tile", title: o(e, "healthStorageTip"), children: [
                /* @__PURE__ */ a("span", { class: "metric-tile-title", children: o(e, "healthStorage") }),
                /* @__PURE__ */ a("span", { id: "db-size-label", class: "metric-tile-val tabular", children: u > 0 ? W(u) : "SQLite (WAL)" }),
                p && /* @__PURE__ */ a("span", { id: "db-reclaimable-sub", class: "metric-tile-desc tabular", children: o(e, "storageReclaimableFmt", {
                  size: W(h),
                  pct: Math.round(g)
                }) })
              ] }),
              /* @__PURE__ */ a("div", { class: "metric-tile", title: o(e, "healthSearchTip"), children: [
                /* @__PURE__ */ a("span", { class: "metric-tile-title", children: o(e, "healthSearch") }),
                /* @__PURE__ */ a("span", { class: "metric-tile-val", children: o(e, "healthSearchValue") })
              ] }),
              /* @__PURE__ */ a("div", { class: "metric-tile", title: o(e, "healthCapTip"), children: [
                /* @__PURE__ */ a("span", { class: "metric-tile-title", children: o(e, "healthCap") }),
                /* @__PURE__ */ a("span", { id: "sandbox-cap", class: "metric-tile-val tabular", children: o(e, "capFormat", { size: "7.9 KB" }) })
              ] }),
              /* @__PURE__ */ a("div", { class: "metric-tile", title: o(e, "healthCliDedupTip"), children: [
                /* @__PURE__ */ a("span", { class: "metric-tile-title", children: o(e, "healthCliDedup") }),
                /* @__PURE__ */ a("span", { id: "cli-dedup-counts", class: "metric-tile-val tabular", children: [
                  S,
                  " / ",
                  f
                ] })
              ] })
            ] })
          ] })
        ] })
      ]
    }
  );
}
function aa() {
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
function kt() {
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
function oa() {
  return /* @__PURE__ */ a("svg", { width: "13", height: "13", viewBox: "0 0 16 16", fill: "none", "aria-hidden": "true", children: [
    /* @__PURE__ */ a(
      "path",
      {
        d: "M8 2a6 6 0 1 0 0 12c.9 0 1.4-.5 1.4-1.2 0-.4-.2-.8-.4-1.1-.2-.3-.1-.7.3-.9.5-.2 1.2-.2 2-.2A2.7 2.7 0 0 0 14 7.9 6 6 0 0 0 8 2z",
        stroke: "currentColor",
        "stroke-width": "1.3"
      }
    ),
    /* @__PURE__ */ a("circle", { cx: "5.2", cy: "6.6", r: "0.9", fill: "currentColor" }),
    /* @__PURE__ */ a("circle", { cx: "8.2", cy: "5", r: "0.9", fill: "currentColor" }),
    /* @__PURE__ */ a("circle", { cx: "11", cy: "6.8", r: "0.9", fill: "currentColor" })
  ] });
}
function ia() {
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
function ra() {
  return /* @__PURE__ */ a("svg", { width: "12", height: "12", viewBox: "0 0 16 16", fill: "none", "aria-hidden": "true", children: [
    /* @__PURE__ */ a("rect", { x: "2", y: "3", width: "12", height: "10", rx: "2", stroke: "currentColor", "stroke-width": "1.3" }),
    /* @__PURE__ */ a("path", { d: "M2 6h12", stroke: "currentColor", "stroke-width": "1.3" })
  ] });
}
function Gt() {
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
const Wt = [
  { key: "thinking", label: "Thinking" },
  { key: "file_reads", label: "Files" },
  { key: "tool_results", label: "Tools" },
  { key: "assistant", label: "Assistant" },
  { key: "user", label: "User" },
  { key: "tool_calls", label: "Calls" },
  { key: "media", label: "Media" }
];
function sa({ state: t, store: n }) {
  const { locale: e } = t, r = t.cacheDiag, s = r, l = t.island, u = t.stats?.stats, h = l?.contextTokens ?? 0, g = l?.windowTokens ?? r?.modelProfile?.windowTokens ?? 2e5, p = typeof l?.contextPct == "number" ? l.contextPct : g > 0 ? h / g * 100 : 0, y = Math.max(0, Math.min(100, Math.round(p))), S = Math.max(y, Math.min(100, Math.round(s?.estimatedGhostPct ?? y))), f = l?.watermark ?? r?.watermark ?? "ok", v = f === "critical", _ = f === "high", E = v ? "is-critical" : _ ? "is-warn" : "", c = Math.round(g * 0.7 / 1e3), x = Math.round(g * 0.9 / 1e3), T = v ? o(e, "wmCritical", { k: x }) : _ ? o(e, "wmHigh", { k: c }) : o(e, "wmOk"), O = l?.ttlMaxSec ?? r?.cacheTtlSec ?? 300, L = l?.ttlRemainingSec ?? r?.estimatedTtlSec ?? 0, N = !!l?.isBusy, P = L > O * 0.4 ? "hot" : L > 0 ? "warm" : "cold", q = O > 0 ? Math.max(0, Math.min(100, Math.round(L / O * 100))) : 0, H = s?.idleSec ?? 0, I = N ? o(e, "ttlActiveBadge") : L > 0 ? o(e, "ttlLeftBadge", { rem: ee(L) }) : H > 0 ? o(e, "ttlExpiredBadge", { idle: ee(H) }) : o(e, "ttlColdBadge"), k = N ? o(e, "ttlActiveBar") : L > 0 ? L < 60 ? o(e, "ttlExpiringBar", { rem: ee(L), total: ee(O) }) : o(e, "ttlWarmBar", { rem: ee(L), total: ee(O) }) : H > 0 ? o(e, "ttlExpiredBar", { total: ee(O), idle: ee(H) }) : `0s / ${ee(O)}`, w = u?.tokensKeptOut ?? 0, j = Math.round(u?.savingsPercent ?? 0), se = u?.keptOutBytes ?? 0, U = typeof s?.cacheHitRatePct == "number" ? `${Math.round(s.cacheHitRatePct)}%` : "--", fe = s?.bustCount ?? 0, te = s?.rePrefillWasteTokens ? ie(s.rePrefillWasteTokens) : "0", B = t.quota && "quota" in t.quota ? t.quota.quota : t.island?.quota, m = B?.gemini ?? B?.thirdParty ?? null, Y = typeof m?.fiveHour?.remainingPct == "number" ? Math.max(0, Math.min(100, Math.round(m.fiveHour.remainingPct))) : null, K = typeof m?.weekly?.remainingPct == "number" ? Math.max(0, Math.min(100, Math.round(m.weekly.remainingPct))) : null, we = m?.fiveHour?.resetAtMs ?? 0, ne = m?.weekly?.resetAtMs ?? 0, _e = Y !== null || K !== null, le = (M) => M === null ? "ok" : M <= 15 ? "critical" : M <= 35 ? "warn" : "ok", ae = t.popoutQuickBusyKind ? o(e, "popoutHandoffBusy") : t.popoutQuickCopyStatus === "error" ? o(e, "copyFailedBtn") : t.popoutQuickCopyStatus === "prompt" ? o(e, "handoffPromptCopiedBtn") : t.popoutQuickCopyStatus === "compact" ? o(e, "handoffCompactCopiedBtn") : t.popoutQuickCopyStatus === "brief" ? o(e, "copiedBtn") : !t.island?.activeConversationId && !t.lockedConversationId ? o(e, "popoutHandoffNoTarget") : "", Se = y > 0 ? o(e, "ctxSynthActive", {
    pct: y,
    tok: ie(w),
    rate: `${j}%`
  }) : o(e, "ctxSynthIdle", {
    tok: ie(w),
    rate: `${j}%`
  }), G = t.resume?.sessionCheckpoint?.lastTest ?? t.resume?.sessionCheckpoint?.lastBuild ?? null, J = G && (!G.ok || G.outcome === "fail" || G.outcome === "timeout") ? G : null;
  let me = "", ge = o(e, "guidanceNoCheck");
  if (v)
    me = "is-danger", ge = o(e, "guidanceCritical");
  else if (G) {
    const M = G.checkKey || G.ruleId || G.command || "check";
    G.outcome === "pass" || G.ok ? (me = "is-ok", ge = o(e, "guidancePassNamed", { name: M })) : G.outcome === "timeout" ? (me = "is-warn", ge = o(e, "guidanceTimeout")) : (me = "is-danger", ge = o(e, "guidanceFailSingleCheck", {
      name: M
    }));
  }
  const ve = s?.recentTurns ?? [], Te = s?.compositionBreakdown ?? {}, Ce = Object.values(Te).reduce(
    (M, z) => M + Number(z || 0),
    0
  ), Ze = P === "cold" ? o(e, "handoffWarmthCold") : P === "hot" || P === "warm" ? o(e, "handoffWarmthWarm") : o(e, "handoffWarmthDefault"), Q = t.handoffCopyStatus === "brief" ? o(e, "copiedBtn") : t.handoffCopyStatus === "error" ? o(e, "copyFailedBtn") : o(e, "copyBriefBtn"), Xe = t.handoffCopyStatus === "prompt" ? o(e, "handoffPromptCopiedBtn") : o(e, "copyPromptBtn"), Be = t.handoffCopyStatus === "compact" ? o(e, "handoffCompactCopiedBtn") : o(e, "copyCompactBtn");
  return /* @__PURE__ */ a(
    "section",
    {
      id: "kv-cache-card",
      "data-band": "ctx",
      class: `card ${E}`,
      "aria-labelledby": "kv-card-heading",
      children: [
        /* @__PURE__ */ a("div", { class: "card-head", children: [
          /* @__PURE__ */ a("div", { class: "card-title-group", children: /* @__PURE__ */ a("h2", { id: "kv-card-heading", class: "card-title", children: o(e, "kvCardTitle") }) }),
          /* @__PURE__ */ a("div", { class: "card-actions", children: [
            /* @__PURE__ */ a("label", { class: "badge", title: o(e, "kvGlobalKeepaliveTip"), "data-popout-hide": "true", children: [
              /* @__PURE__ */ a("span", { children: o(e, "kvGlobalKeepaliveLabel") }),
              /* @__PURE__ */ a(
                "select",
                {
                  id: "kv-global-keepalive-select",
                  class: "kv-handoff-select",
                  value: String(t.globalKeepaliveMax),
                  title: o(e, "kvGlobalKeepaliveMaxTip"),
                  onChange: (M) => void n.setGlobalKeepalive(Number(M.target.value || 0)),
                  children: [0, 1, 3, 5, 10, 20].map((M) => /* @__PURE__ */ a("option", { value: String(M), children: M === 0 ? o(e, "stateOff") : `${M}×` }, M))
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
                title: o(e, "kvTtlNotifyTip"),
                onClick: () => void n.toggleTtlNotify(),
                "data-popout-hide": "true",
                children: [
                  o(e, "kvTtlNotifyLabel"),
                  ":",
                  " ",
                  o(e, t.ttlNotifyEnabled ? "stateOn" : "stateOff")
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
                title: o(e, "handoffTipDefault"),
                onClick: () => void n.toggleHandoffDrawer(),
                children: [
                  /* @__PURE__ */ a(aa, {}),
                  /* @__PURE__ */ a("span", { children: o(e, "handoffBrief") })
                ]
              }
            )
          ] })
        ] }),
        /* @__PURE__ */ a("div", { class: `kv-spotlight ${E}`, children: [
          /* @__PURE__ */ a("div", { class: "kv-spotlight-top", children: [
            /* @__PURE__ */ a("div", { class: "kv-spotlight-metric", children: [
              /* @__PURE__ */ a("span", { class: "kv-spotlight-label", children: o(e, "kpiContext") }),
              /* @__PURE__ */ a("span", { id: "kv-ctx-tokens", class: "kv-hero-tokens tabular", children: [
                ie(h),
                " / ",
                ie(g)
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
                  class: `badge ${v ? "is-danger" : _ ? "is-warn" : "is-ok"}`,
                  children: T
                }
              ),
              s?.model && /* @__PURE__ */ a("span", { id: "kv-model-badge", class: "badge", children: s.model }),
              /* @__PURE__ */ a(
                "span",
                {
                  id: "kv-temp-badge",
                  class: `badge ${P === "hot" ? "is-ok" : P === "warm" ? "is-warn" : ""}`,
                  children: o(
                    e,
                    P === "hot" ? "tempHot" : P === "warm" ? "tempWarm" : "tempCold"
                  )
                }
              ),
              /* @__PURE__ */ a("span", { id: "kv-ttl-badge", class: "badge tabular", children: I })
            ] })
          ] }),
          /* @__PURE__ */ a("div", { class: "kv-dual-track", role: "progressbar", "aria-valuenow": y, "aria-valuemin": 0, "aria-valuemax": 100, children: [
            /* @__PURE__ */ a("div", { class: "kv-track-ghost", style: { width: `${S}%` } }),
            /* @__PURE__ */ a(
              "div",
              {
                class: `kv-track-fill ${E}`,
                style: { width: `${y}%` }
              }
            )
          ] }),
          /* @__PURE__ */ a("div", { class: "kv-synth-note", children: Se })
        ] }),
        /* @__PURE__ */ a("div", { id: "kv-guidance-bar", class: `kv-guidance-bar ${me}`, "data-popout-hide": "true", children: [
          /* @__PURE__ */ a("span", { children: ge }),
          /* @__PURE__ */ a("div", { class: "card-actions", children: [
            J && /* @__PURE__ */ a(
              "button",
              {
                id: "kv-guidance-error-btn",
                type: "button",
                class: "btn btn-sm",
                onClick: () => n.setErrorViewerOpen(!t.errorViewerOpen),
                children: o(e, t.errorViewerOpen ? "guidanceHideErrorBtn" : "guidanceViewErrorBtn")
              }
            ),
            v && /* @__PURE__ */ a(
              "button",
              {
                type: "button",
                class: "btn btn-sm btn-warn",
                onClick: () => void n.toggleHandoffDrawer(),
                children: o(e, "guidanceCopyHandoffBtn")
              }
            )
          ] })
        ] }),
        t.errorViewerOpen && J && /* @__PURE__ */ a("div", { id: "kv-error-viewer", class: "kv-error-viewer", children: [
          /* @__PURE__ */ a("div", { class: "kv-handoff-header", children: [
            /* @__PURE__ */ a("div", { class: "kv-badges-row", children: [
              /* @__PURE__ */ a("span", { class: "badge is-danger", children: o(e, "errorBadgeLatest") }),
              (J.checkKey || J.command) && /* @__PURE__ */ a("span", { class: "badge", children: J.checkKey || J.command }),
              typeof J.exitCode == "number" && /* @__PURE__ */ a("span", { class: "badge tabular", children: o(e, "errorMetaExit", { code: J.exitCode }) })
            ] }),
            /* @__PURE__ */ a(
              "button",
              {
                id: "kv-error-close-btn",
                type: "button",
                class: "btn btn-sm btn-ghost",
                title: o(e, "errorViewerCloseTip"),
                onClick: () => n.setErrorViewerOpen(!1),
                children: /* @__PURE__ */ a(Gt, {})
              }
            )
          ] }),
          /* @__PURE__ */ a("pre", { class: "kv-error-excerpt", children: J.failureExcerpt?.trim() || J.summary?.trim() || (typeof J.exitCode == "number" ? o(e, "errorViewerNoExcerpt", { code: J.exitCode }) : o(e, "errorViewerNoExcerptNoCode")) })
        ] }),
        /* @__PURE__ */ a(
          "div",
          {
            id: "kv-handoff-drawer",
            class: `kv-handoff-drawer ${t.handoffOpen ? "" : "hidden"}`,
            children: [
              /* @__PURE__ */ a("div", { class: "kv-handoff-header", children: [
                /* @__PURE__ */ a("div", { class: "kv-badges-row", children: [
                  /* @__PURE__ */ a("strong", { children: o(e, "handoffBrief") }),
                  t.handoffBrief?.truncated && /* @__PURE__ */ a("span", { class: "badge is-warn", children: o(e, "handoffTruncated") })
                ] }),
                /* @__PURE__ */ a("div", { class: "card-actions", children: [
                  /* @__PURE__ */ a(
                    "button",
                    {
                      id: "kv-handoff-refresh-btn",
                      type: "button",
                      class: "btn btn-sm",
                      disabled: t.handoffLoading,
                      title: o(e, "handoffRefreshTip"),
                      onClick: () => void n.loadHandoffBrief(),
                      children: [
                        /* @__PURE__ */ a(kt, {}),
                        /* @__PURE__ */ a("span", { children: o(e, "refreshBtn") })
                      ]
                    }
                  ),
                  /* @__PURE__ */ a(
                    "button",
                    {
                      id: "kv-handoff-close-btn",
                      type: "button",
                      class: "btn btn-sm btn-ghost",
                      title: o(e, "handoffCloseTip"),
                      onClick: () => n.closeHandoffDrawer(),
                      children: /* @__PURE__ */ a(Gt, {})
                    }
                  )
                ] })
              ] }),
              /* @__PURE__ */ a("div", { class: "kv-handoff-warmth", children: Ze }),
              /* @__PURE__ */ a("div", { class: "kv-handoff-controls", children: [
                /* @__PURE__ */ a("label", { for: "kv-handoff-greeting", children: o(e, "handoffGreetingLabel") }),
                /* @__PURE__ */ a(
                  "select",
                  {
                    id: "kv-handoff-greeting",
                    class: "kv-handoff-select",
                    value: t.handoffGreeting.mode,
                    title: o(e, "handoffGreetingTip"),
                    onChange: (M) => n.setHandoffGreetingMode(
                      M.target.value
                    ),
                    children: [
                      /* @__PURE__ */ a("option", { value: "baby", children: o(e, "handoffGreetingBaby") }),
                      /* @__PURE__ */ a("option", { value: "partner", children: o(e, "handoffGreetingPartner") }),
                      /* @__PURE__ */ a("option", { value: "wingman", children: o(e, "handoffGreetingWingman") }),
                      /* @__PURE__ */ a("option", { value: "none", children: o(e, "handoffGreetingNone") }),
                      /* @__PURE__ */ a("option", { value: "custom", children: o(e, "handoffGreetingCustom") })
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
                    placeholder: o(e, "handoffGreetingCustomPlaceholder"),
                    title: o(e, "handoffGreetingCustomTip"),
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
                    title: o(e, "handoffCopyTip"),
                    onClick: () => void n.copyHandoffBrief(),
                    children: Q
                  }
                ),
                /* @__PURE__ */ a(
                  "button",
                  {
                    id: "kv-handoff-copy-prompt-btn",
                    type: "button",
                    class: "btn btn-sm",
                    disabled: !t.handoffBrief,
                    title: o(e, "handoffPromptTip"),
                    onClick: () => void n.copyHandoffPrompt(),
                    children: Xe
                  }
                ),
                /* @__PURE__ */ a(
                  "button",
                  {
                    id: "kv-handoff-copy-compact-btn",
                    type: "button",
                    class: "btn btn-sm",
                    disabled: !t.handoffBrief,
                    title: o(e, "handoffCompactTip"),
                    onClick: () => void n.copyCompactCommand(),
                    children: Be
                  }
                )
              ] }),
              /* @__PURE__ */ a("pre", { id: "kv-handoff-preview", class: "kv-handoff-preview", children: t.handoffLoading ? o(e, "handoffGeneratingBody") : t.handoffError ? o(e, "handoffFailBody", { msg: t.handoffError }) : t.handoffBrief?.markdown || o(e, "handoffPlaceholder") })
            ]
          }
        ),
        /* @__PURE__ */ a("div", { id: "kv-ttl-bar", class: "kv-ttl-box", children: [
          /* @__PURE__ */ a("div", { class: "kv-ttl-head", children: [
            /* @__PURE__ */ a("span", { children: [
              /* @__PURE__ */ a("strong", { children: o(e, "ttlBarLabel") }),
              " · ",
              /* @__PURE__ */ a("span", { class: "tabular", children: k })
            ] }),
            /* @__PURE__ */ a(
              "button",
              {
                id: "kv-warm-now-btn",
                type: "button",
                class: "btn btn-sm",
                disabled: t.warmPending,
                onClick: () => void n.warmCacheNow(),
                children: o(e, t.warmPending ? "kvWarmPendingBtn" : "kvWarmNowBtn")
              }
            )
          ] }),
          /* @__PURE__ */ a("div", { class: "kv-ttl-track", children: /* @__PURE__ */ a(
            "div",
            {
              class: `kv-ttl-fill ${L <= 0 ? "is-cold" : L < 60 ? "is-warn" : ""}`,
              style: { width: `${q}%` }
            }
          ) })
        ] }),
        t.isPopoutWindow && t.popoutShowQuota && /* @__PURE__ */ a(
          "button",
          {
            id: "popout-quota-strip",
            type: "button",
            class: `popout-quota-strip ${_e ? "" : "hidden"}`,
            "aria-label": o(e, "quotaClickRefreshTip"),
            title: o(e, "quotaClickRefreshTip"),
            onClick: () => void n.refreshQuota(),
            children: [
              /* @__PURE__ */ a("div", { class: "popout-quota-col", "data-level": le(Y), children: [
                /* @__PURE__ */ a("div", { class: "popout-quota-head", children: [
                  /* @__PURE__ */ a("span", { class: "popout-quota-label", children: o(e, "quota5hShort") }),
                  /* @__PURE__ */ a("span", { class: "popout-quota-val tabular", children: [
                    Y !== null ? `${Y}%` : "--",
                    we > 0 ? ` · ${ze(we, Y ?? 0, e)}` : ""
                  ] })
                ] }),
                /* @__PURE__ */ a("span", { class: "popout-quota-track", children: /* @__PURE__ */ a("span", { class: "popout-quota-fill", style: { width: `${Y ?? 0}%` } }) })
              ] }),
              /* @__PURE__ */ a("div", { class: "popout-quota-col", "data-level": le(K), children: [
                /* @__PURE__ */ a("div", { class: "popout-quota-head", children: [
                  /* @__PURE__ */ a("span", { class: "popout-quota-label", children: o(e, "quotaWkShort") }),
                  /* @__PURE__ */ a("span", { class: "popout-quota-val tabular", children: [
                    K !== null ? `${K}%` : "--",
                    ne > 0 ? ` · ${ze(ne, K ?? 0, e)}` : ""
                  ] })
                ] }),
                /* @__PURE__ */ a("span", { class: "popout-quota-track", children: /* @__PURE__ */ a("span", { class: "popout-quota-fill", style: { width: `${K ?? 0}%` } }) })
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
                title: o(e, "popoutCopyPromptTip"),
                onClick: () => void n.quickCopyPopoutHandoff("prompt"),
                children: o(e, "popoutCopyPromptBtn")
              }
            ),
            /* @__PURE__ */ a(
              "button",
              {
                id: "popout-copy-brief-btn",
                type: "button",
                class: "btn btn-sm",
                disabled: !!t.popoutQuickBusyKind,
                title: o(e, "popoutCopyBriefTip"),
                onClick: () => void n.quickCopyPopoutHandoff("brief"),
                children: o(e, "popoutCopyBriefBtn")
              }
            ),
            /* @__PURE__ */ a(
              "button",
              {
                id: "popout-copy-compact-btn",
                type: "button",
                class: "btn btn-sm",
                disabled: !!t.popoutQuickBusyKind,
                title: o(e, "popoutCopyCompactTip"),
                onClick: () => void n.quickCopyPopoutHandoff("compact"),
                children: o(e, "popoutCopyCompactBtn")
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
                children: o(e, t.handoffOpen ? "popoutPreviewHide" : "popoutPreviewShow")
              }
            ),
            ae && /* @__PURE__ */ a("span", { id: "popout-handoff-status", class: "popout-handoff-status", role: "status", children: ae })
          ] })
        ] }),
        /* @__PURE__ */ a("div", { class: "kv-kpi-grid", children: [
          /* @__PURE__ */ a("div", { class: "kv-kpi-cell", children: [
            /* @__PURE__ */ a("span", { class: "kv-kpi-label", children: o(e, "kpiCacheHit") }),
            /* @__PURE__ */ a("span", { id: "kv-kpi-hit", class: "kv-kpi-value tabular", children: U }),
            /* @__PURE__ */ a("span", { class: "kv-kpi-sub tabular", children: ve.length > 0 ? `${ve.length} turns` : o(e, "noTranscriptUsage") })
          ] }),
          /* @__PURE__ */ a("div", { class: "kv-kpi-cell", children: [
            /* @__PURE__ */ a("span", { class: "kv-kpi-label", children: o(e, "kpiGuardSaved") }),
            /* @__PURE__ */ a("span", { id: "kv-kpi-saved", class: "kv-kpi-value tabular", children: ie(w) }),
            /* @__PURE__ */ a("span", { class: "kv-kpi-sub tabular", children: [
              o(e, "guardSavedSub", { rate: `${j}%` }),
              " · ",
              W(se)
            ] })
          ] }),
          /* @__PURE__ */ a("div", { class: "kv-kpi-cell", children: [
            /* @__PURE__ */ a("span", { class: "kv-kpi-label", children: o(e, "kpiCacheBusts") }),
            /* @__PURE__ */ a("span", { id: "kv-kpi-busts", class: "kv-kpi-value tabular", children: fe }),
            /* @__PURE__ */ a("span", { class: "kv-kpi-sub", children: s?.latestBustReason || o(e, "bustAwaiting") })
          ] }),
          /* @__PURE__ */ a("div", { class: "kv-kpi-cell", children: [
            /* @__PURE__ */ a("span", { class: "kv-kpi-label", children: o(e, "kpiRePrefillWaste") }),
            /* @__PURE__ */ a("span", { id: "kv-kpi-waste", class: "kv-kpi-value tabular", children: te }),
            /* @__PURE__ */ a("span", { class: "kv-kpi-sub", children: o(e, "ttlBarLabel") })
          ] })
        ] }),
        /* @__PURE__ */ a("div", { class: "kv-subgrid", "data-popout-hide": "true", children: [
          Ce > 0 && /* @__PURE__ */ a(he, { children: [
            /* @__PURE__ */ a("div", { class: "kv-ttl-head", children: /* @__PURE__ */ a("strong", { children: o(e, "compTitle") }) }),
            /* @__PURE__ */ a("div", { class: "kv-comp-bar", children: Wt.map((M) => {
              const z = Number(Te[M.key] ?? 0);
              if (z <= 0) return null;
              const ce = Math.max(2, Math.round(z / Ce * 100));
              return /* @__PURE__ */ a(
                "div",
                {
                  class: `kv-comp-seg-${M.key}`,
                  style: { width: `${ce}%` },
                  title: `${M.label}: ${ie(z)}`
                },
                M.key
              );
            }) }),
            /* @__PURE__ */ a("div", { class: "kv-comp-legend", children: Wt.map((M) => {
              const z = Number(Te[M.key] ?? 0);
              return z <= 0 ? null : /* @__PURE__ */ a("span", { class: "kv-comp-legend-item tabular", children: [
                /* @__PURE__ */ a("span", { class: `kv-comp-dot kv-comp-seg-${M.key}`, "aria-hidden": "true" }),
                /* @__PURE__ */ a("span", { children: [
                  M.label,
                  " ",
                  ie(z)
                ] })
              ] }, M.key);
            }) })
          ] }),
          ve.length > 0 && /* @__PURE__ */ a("div", { children: [
            /* @__PURE__ */ a("div", { class: "kv-ttl-head", children: /* @__PURE__ */ a("span", { children: o(e, t.palette === "sakura" ? "turnsLegendSakura" : "turnsLegend") }) }),
            /* @__PURE__ */ a("div", { class: "kv-turns-strip", children: ve.slice(-24).map((M, z) => {
              const ce = Math.max(0, Math.min(100, Math.round(M.cacheHitPct ?? 0))), i = M.busted ? "kv-turn-bar is-bust" : ce >= 85 ? "kv-turn-bar" : "kv-turn-bar is-mid";
              return /* @__PURE__ */ a(
                "div",
                {
                  class: i,
                  style: { height: `${Math.max(18, ce)}%` },
                  title: `Turn ${z + 1}: ${ce}%`
                },
                z
              );
            }) })
          ] })
        ] })
      ]
    }
  );
}
const ot = 4400;
function la({ state: t, store: n }) {
  const { locale: e } = t, r = t.safety?.audit, s = r?.status ?? t.safety?.status ?? "not_detected", l = r?.precheckCalls ?? 0, u = r?.heavyCalls ?? 0, h = u > 0 ? Math.round((r?.heavyCharsTotal ?? 0) / u / 1e3) : 0, g = r?.rateLimit429Count ?? 0, p = r?.fallbackEscalationCount ?? 0, y = r?.stage1Total ?? 0, S = r?.recognizedLines ?? 0, f = r?.bytesScanned ?? 0, v = Math.min(100, Math.round(l / ot * 100));
  let _ = "badge", E = o(e, "safetyBadgeNotDetected"), c = o(e, "safetyInlineNotDetected");
  return s === "disabled" ? (E = o(e, "safetyBadgeDisabled"), c = o(e, "safetyInlineDisabled")) : s === "no_events" ? (_ = "badge is-ok", E = o(e, "safetyBadgeNoEvents"), c = o(e, "safetyInlineNoEvents", { bytes: W(f) })) : s === "ok" ? (_ = "badge is-ok", E = o(e, "safetyBadgeOk"), c = o(e, "safetyInlineOk", {
    pre: l,
    lim: ot,
    heavy: u
  })) : s === "warn" || s === "near_limit" ? (_ = "badge is-warn", E = o(e, "safetyBadgeWarn"), c = o(e, "safetyInlineWarn", {
    pre: l,
    lim: ot,
    pct: v
  })) : s === "burst" ? (_ = "badge is-warn", E = o(e, "safetyBadgeBurst"), c = o(e, "safetyInlineBurst", { heavy: u })) : s === "avalanche" && (_ = "badge is-danger", E = o(e, "safetyBadgeAvalanche"), c = o(e, "safetyInlineAvalanche", {
    c429: g + p,
    heavy: u
  })), /* @__PURE__ */ a(
    "section",
    {
      id: "safety-audit-card",
      "data-band": "safety",
      class: "card",
      "aria-label": o(e, "safetyCardRegionLabel"),
      "data-popout-hide": "true",
      children: [
        /* @__PURE__ */ a("div", { class: "safety-summary-strip", children: [
          /* @__PURE__ */ a("div", { class: "card-title-group", children: [
            /* @__PURE__ */ a("h2", { class: "card-title", children: o(e, "safetyCardTitle") }),
            /* @__PURE__ */ a("span", { id: "safety-status-badge", class: _, children: E }),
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
                title: o(e, "safetyRefreshTip"),
                onClick: () => void n.refreshSafetyAudit(),
                children: /* @__PURE__ */ a(kt, {})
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
                children: o(e, t.safetyDetailsOpen ? "safetyHideBtn" : "safetyDetailsBtn")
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
                /* @__PURE__ */ a("div", { class: "safety-kpi-card", title: o(e, "safetyKpiPrecheckTip"), children: [
                  /* @__PURE__ */ a("span", { class: "kv-kpi-label", children: o(e, "safetyKpiPrecheck") }),
                  /* @__PURE__ */ a("span", { id: "safety-kpi-precheck", class: "kv-kpi-value tabular", children: l }),
                  /* @__PURE__ */ a("span", { class: "kv-kpi-sub tabular", children: o(e, v >= 75 ? "safetyPreSubWarn" : "safetyPreSubOk", {
                    pct: v
                  }) })
                ] }),
                /* @__PURE__ */ a("div", { class: "safety-kpi-card", title: o(e, "safetyKpiHeavyTip"), children: [
                  /* @__PURE__ */ a("span", { class: "kv-kpi-label", children: o(e, "safetyKpiHeavy") }),
                  /* @__PURE__ */ a("span", { id: "safety-kpi-heavy", class: "kv-kpi-value tabular", children: o(e, "safetyHeavyCountFmt", { count: u }) }),
                  /* @__PURE__ */ a("span", { class: "kv-kpi-sub tabular", children: o(e, "safetyAvgCharsFmt", { avgK: h }) })
                ] }),
                /* @__PURE__ */ a("div", { class: "safety-kpi-card", title: o(e, "safetyKpiHiddenTip"), children: [
                  /* @__PURE__ */ a("span", { class: "kv-kpi-label", children: o(e, "safetyKpiHidden") }),
                  /* @__PURE__ */ a("span", { id: "safety-kpi-hidden", class: "kv-kpi-value tabular", children: y }),
                  /* @__PURE__ */ a("span", { class: "kv-kpi-sub tabular", children: o(e, "safetyReqsFmt", { lines: S }) })
                ] }),
                /* @__PURE__ */ a("div", { class: "safety-kpi-card", title: o(e, "safetyKpi429Tip"), children: [
                  /* @__PURE__ */ a("span", { class: "kv-kpi-label", children: o(e, "safetyKpi429") }),
                  /* @__PURE__ */ a("span", { id: "safety-kpi-429", class: "kv-kpi-value tabular", children: g }),
                  /* @__PURE__ */ a("span", { class: "kv-kpi-sub tabular", children: o(e, "safety429SubFmt", { esc: p }) })
                ] })
              ] }),
              r?.truncatedRestart && /* @__PURE__ */ a("div", { class: "safety-advice", children: o(e, "safetyRestartNote") }),
              /* @__PURE__ */ a("div", { class: "card-actions", children: [
                /* @__PURE__ */ a(
                  "button",
                  {
                    id: "safety-handoff-btn",
                    type: "button",
                    class: "btn btn-sm btn-primary",
                    title: o(e, "safetyHandoffTip"),
                    onClick: () => void n.toggleHandoffDrawer(),
                    children: o(e, "safetyHandoffBtn")
                  }
                ),
                /* @__PURE__ */ a(
                  "button",
                  {
                    id: "safety-copy-btn",
                    type: "button",
                    class: "btn btn-sm",
                    title: o(e, "safetyCopyReportTip"),
                    onClick: () => void n.copySafetyRedactedEvidence(),
                    children: t.safetyCopyStatus === "copied" ? o(e, "safetyCopied") : t.safetyCopyStatus === "error" ? o(e, "safetyCopyFailed") : o(e, "safetyCopyReportBtn")
                  }
                ),
                /* @__PURE__ */ a(
                  "button",
                  {
                    id: "safety-burn-alert-btn",
                    type: "button",
                    class: `toggle-chip ${t.safetyBurnAlertEnabled ? "is-on" : ""}`,
                    "aria-pressed": t.safetyBurnAlertEnabled,
                    title: o(e, "safetyNotifyTip"),
                    onClick: () => void n.toggleSafetyBurnAlert(),
                    children: o(e, t.safetyBurnAlertEnabled ? "safetyNotifyOn" : "safetyNotifyOff")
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
function ca({ state: t }) {
  const { locale: n } = t, e = t.stats?.stats, r = e?.totalRawBytes ?? 0, s = e?.totalReturnedBytes ?? 0, l = e?.keptOutBytes ?? Math.max(0, r - s), u = Math.max(0, Math.min(100, Math.round(e?.savingsPercent ?? 0))), h = r > 0 ? Math.max(0, 100 - u) : 0, g = e?.tokensKeptOut ?? 0, p = e?.chunksCount ?? 0, y = e?.sourcesCount ?? 0;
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
          /* @__PURE__ */ a("h2", { id: "savings-heading", class: "card-title", children: o(n, "navSavings") }),
          /* @__PURE__ */ a("span", { id: "savings-pct-badge", class: "badge is-ok tabular", children: o(n, "pctSaved", { rate: `${u}%` }) })
        ] }) }),
        /* @__PURE__ */ a("div", { class: "savings-progress-wrap", title: o(n, "savingsBarTip"), children: [
          /* @__PURE__ */ a("div", { class: "savings-progress-labels", children: [
            /* @__PURE__ */ a("span", { children: [
              o(n, "contextSaved"),
              ": ",
              /* @__PURE__ */ a("strong", { children: W(l) })
            ] }),
            /* @__PURE__ */ a("span", { children: [
              o(n, "returnedTip"),
              ": ",
              /* @__PURE__ */ a("strong", { children: W(s) })
            ] })
          ] }),
          /* @__PURE__ */ a("div", { class: "savings-dual-track", children: [
            /* @__PURE__ */ a(
              "div",
              {
                id: "savings-kept-bar",
                class: "savings-saved-fill",
                style: { width: `${u}%` },
                title: `${o(n, "keptOutTip")}: ${W(l)}`
              }
            ),
            /* @__PURE__ */ a(
              "div",
              {
                id: "savings-used-bar",
                class: "savings-used-fill",
                style: { width: `${h}%` },
                title: `${o(n, "returnedTip")}: ${W(s)}`
              }
            )
          ] })
        ] }),
        /* @__PURE__ */ a("div", { class: "metrics-grid", children: [
          /* @__PURE__ */ a("div", { class: "metric-tile", title: o(n, "metricReductionTip"), children: [
            /* @__PURE__ */ a("span", { class: "metric-tile-title", children: o(n, "metricReductionTitle") }),
            /* @__PURE__ */ a("span", { id: "metric-reduction-rate", class: "metric-tile-val tabular", children: [
              u,
              "%"
            ] }),
            /* @__PURE__ */ a("span", { class: "metric-tile-desc", children: o(n, "metricReductionDesc") })
          ] }),
          /* @__PURE__ */ a("div", { class: "metric-tile", title: o(n, "metricTokensTip"), children: [
            /* @__PURE__ */ a("span", { class: "metric-tile-title", children: o(n, "metricTokensTitle") }),
            /* @__PURE__ */ a("span", { id: "metric-tokens-saved", class: "metric-tile-val tabular", children: [
              "~",
              ie(g)
            ] }),
            /* @__PURE__ */ a("span", { class: "metric-tile-desc", children: [
              o(n, "metricTokensDescPrefix"),
              " ",
              W(l)
            ] })
          ] }),
          /* @__PURE__ */ a("div", { class: "metric-tile", title: o(n, "metricFilteredTip"), children: [
            /* @__PURE__ */ a("span", { class: "metric-tile-title", children: o(n, "metricFilteredTitle") }),
            /* @__PURE__ */ a("span", { id: "metric-data-filtered", class: "metric-tile-val tabular", children: [
              W(r),
              " → ",
              W(s)
            ] }),
            /* @__PURE__ */ a("span", { class: "metric-tile-desc", children: o(n, "metricFilteredDesc") })
          ] }),
          /* @__PURE__ */ a("div", { class: "metric-tile", title: o(n, "metricChunksTip"), children: [
            /* @__PURE__ */ a("span", { class: "metric-tile-title", children: o(n, "metricChunksTitle") }),
            /* @__PURE__ */ a("span", { id: "metric-search-chunks", class: "metric-tile-val tabular", children: p }),
            /* @__PURE__ */ a("span", { class: "metric-tile-desc", children: y === 1 ? o(n, "inSourcesOne") : o(n, "inSourcesMany", { n: y }) })
          ] })
        ] })
      ]
    }
  );
}
function da(t) {
  if (!t) return "";
  const n = t.replace(/\\/g, "/").split("/").filter(Boolean);
  return n.length <= 3 ? n.join("/") : n.slice(-3).join("/");
}
function ua({ state: t, store: n }) {
  const { locale: e } = t, r = t.resume?.recentSources ?? [], s = (t.resume?.recentEvents ?? []).filter(
    (h) => h.kind === "interception" || h.kind === "cli_filter" || h.kind === "dedup"
  ), l = t.scope === "app" ? "purgeAppBtn" : t.scope === "lifetime" ? "purgeLifetimeBtn" : "purgeConvBtn", u = t.scope === "app" ? "purgeAppTip" : t.scope === "lifetime" ? "purgeLifetimeTip" : "purgeConvTip";
  return /* @__PURE__ */ a(
    "section",
    {
      id: "search-inspector-card",
      "data-band": "search",
      class: "card",
      "data-popout-hide": "true",
      children: [
        /* @__PURE__ */ a("div", { class: "card-head", children: [
          /* @__PURE__ */ a("div", { class: "card-title-group", children: /* @__PURE__ */ a("h2", { class: "card-title", children: o(e, "searchTitle") }) }),
          /* @__PURE__ */ a("span", { class: "muted-note", children: o(e, "searchSubtitle") })
        ] }),
        /* @__PURE__ */ a("div", { class: "input-row", children: [
          /* @__PURE__ */ a(
            "input",
            {
              id: "search-input",
              type: "text",
              class: "text-input",
              placeholder: o(e, "searchPlaceholder"),
              value: t.searchQuery,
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
              children: o(e, "searchBtn")
            }
          )
        ] }),
        /* @__PURE__ */ a("div", { id: "search-results", class: "search-results", children: [
          t.searchLoading && /* @__PURE__ */ a("div", { class: "muted-note", children: o(e, t.searchMode === "chunks" ? "loadingChunks" : "searchingFts") }),
          !t.searchLoading && t.searchError && /* @__PURE__ */ a("div", { class: "muted-note val-danger", children: o(e, "searchFailed", { msg: t.searchError }) }),
          !t.searchLoading && !t.searchError && t.searchMode === "search" && t.searchHits.length === 0 && /* @__PURE__ */ a("div", { class: "muted-note", children: o(e, "noMatchingChunks") }),
          !t.searchLoading && !t.searchError && t.searchMode === "search" && t.searchHits.map((h, g) => {
            const p = h.snippet || "", y = p.length > 260 ? `${p.slice(0, 260)}...` : p;
            return /* @__PURE__ */ a("div", { class: "result-item", children: [
              /* @__PURE__ */ a("div", { class: "result-head", children: [
                /* @__PURE__ */ a("span", { class: "result-title", children: h.title || h.sourceId }),
                /* @__PURE__ */ a("span", { class: "result-badge", children: [
                  "RRF: ",
                  Number(h.rrfScore) || 0
                ] })
              ] }),
              /* @__PURE__ */ a("div", { class: "result-body", children: y })
            ] }, `${h.sourceId}-${h.ord}-${g}`);
          }),
          !t.searchLoading && !t.searchError && t.searchMode === "chunks" && t.searchChunks.map((h, g) => {
            const p = typeof h.body == "string" ? h.body : String(h.body ?? ""), y = p.length > 380 ? `${p.slice(0, 380)}...` : p;
            return /* @__PURE__ */ a("div", { class: "result-item", children: [
              /* @__PURE__ */ a("div", { class: "result-head", children: [
                /* @__PURE__ */ a("span", { class: "result-title", children: [
                  h.title || t.searchChunksLabel,
                  " [",
                  o(e, "chunkLabel", { i: g + 1, total: t.searchChunks.length }),
                  "]"
                ] }),
                /* @__PURE__ */ a("span", { class: "result-badge", children: [
                  p.length,
                  " B"
                ] })
              ] }),
              /* @__PURE__ */ a("div", { class: "result-body", children: y })
            ] }, `${h.ord}-${g}`);
          })
        ] }),
        /* @__PURE__ */ a("div", { id: "recent-sources-section", class: "health-divider", children: [
          /* @__PURE__ */ a("div", { class: "card-head", children: [
            /* @__PURE__ */ a("span", { class: "card-title", children: o(e, "recentSourcesTitle") }),
            /* @__PURE__ */ a(
              "button",
              {
                id: "purge-btn",
                type: "button",
                class: "btn btn-danger-ghost btn-sm",
                disabled: t.purgeLoading,
                title: o(e, u),
                onClick: () => void n.purgeScope(),
                children: o(e, l)
              }
            )
          ] }),
          t.purgeError && /* @__PURE__ */ a("div", { class: "muted-note val-danger", children: t.purgeError }),
          /* @__PURE__ */ a("div", { id: "sources-list", class: "sources-list", children: [
            !t.resume && /* @__PURE__ */ a("div", { class: "muted-note", children: o(e, "loadingSources") }),
            t.resume && s.length === 0 && r.length === 0 && /* @__PURE__ */ a("div", { class: "muted-note", children: o(e, "noSourcesView") }),
            s.map((h) => {
              const g = h.kind === "cli_filter", p = h.kind === "dedup", y = g ? "is-filter" : p ? "is-dedup" : "is-block", S = g ? "source-action-filter" : p ? "source-action-dedup" : "source-action-block", f = g ? o(e, "filteredPrefix", { key: h.key || "cli" }) : p ? o(e, "dedupPrefix", { tool: h.tool || "" }) : o(e, "blockedPrefix", { tool: h.tool || "" }), v = Math.max(0, Number(h.sandboxBytes || 0) - Number(h.returnedBytes || 0));
              return /* @__PURE__ */ a("div", { class: "source-row", children: [
                /* @__PURE__ */ a("div", { class: "source-left", children: [
                  /* @__PURE__ */ a("span", { class: `source-dot ${y}`, "aria-hidden": "true" }),
                  /* @__PURE__ */ a("span", { class: "truncate", children: [
                    /* @__PURE__ */ a("span", { class: S, children: f }),
                    " ",
                    /* @__PURE__ */ a("span", { children: da(h.path || h.tool || "") })
                  ] })
                ] }),
                /* @__PURE__ */ a("div", { class: "source-right tabular", children: [
                  /* @__PURE__ */ a("span", { class: S, children: W(v) }),
                  /* @__PURE__ */ a("span", { class: "muted-note", children: o(e, "savedWord") })
                ] })
              ] }, `ev-${h.seq}`);
            }),
            r.map((h) => {
              const g = o(e, h.chunkCount === 1 ? "chunkOne" : "chunkMany");
              return /* @__PURE__ */ a(
                "button",
                {
                  type: "button",
                  class: "source-row is-clickable",
                  "data-source-id": h.id,
                  "data-source-label": h.label,
                  title: o(e, "clickToInspectSource", { label: h.label }),
                  onClick: () => void n.inspectSource(h.id, h.label),
                  children: [
                    /* @__PURE__ */ a("span", { class: "source-left", children: [
                      /* @__PURE__ */ a("span", { class: "source-dot is-index", "aria-hidden": "true" }),
                      /* @__PURE__ */ a("span", { class: "truncate", children: h.label })
                    ] }),
                    /* @__PURE__ */ a("span", { class: "source-right tabular", children: [
                      /* @__PURE__ */ a("span", { children: W(h.bytesTotal) }),
                      /* @__PURE__ */ a("span", { class: "muted-note", children: [
                        "(",
                        h.chunkCount,
                        " ",
                        g,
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
const wt = "agy-dart-ui-theme", Tt = "agy-dart-ui-palette", Ye = [
  "macaron",
  "sakura",
  "unit00",
  "kairos",
  "pandora",
  "echo3",
  "candy",
  "classic"
], pa = ["auto", "light", "mocha"];
function Ct(t) {
  const n = String(t ?? "").trim().toLowerCase();
  return Ye.includes(n) ? n : "macaron";
}
function _t(t) {
  const n = String(t ?? "").trim().toLowerCase();
  return n === "light" || n === "mocha" || n === "auto" ? n : "auto";
}
function Ve(t, n) {
  if (t === "mocha") return "mocha";
  if (t === "light") return "light";
  try {
    const e = n ?? (typeof window < "u" && typeof window.matchMedia == "function" ? (r) => window.matchMedia(r) : void 0);
    if (e && e("(prefers-color-scheme: dark)").matches)
      return "mocha";
  } catch {
  }
  return "light";
}
function ha(t, n, e = !1) {
  const r = Ct(t), s = n === "mocha";
  switch (r) {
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
function fa(t = typeof document < "u" ? document : null, n = typeof localStorage < "u" ? localStorage : null) {
  const e = t?.documentElement?.getAttribute("data-saved-theme-mode")?.trim().toLowerCase() ?? "";
  if (e === "light" || e === "mocha" || e === "auto")
    return e;
  try {
    if (n)
      return _t(n.getItem(wt));
  } catch {
  }
  return "auto";
}
function ma(t = typeof document < "u" ? document : null, n = typeof localStorage < "u" ? localStorage : null) {
  const e = t?.documentElement?.getAttribute("data-saved-palette")?.trim().toLowerCase() ?? "";
  if (Ye.includes(e))
    return e;
  try {
    if (n)
      return Ct(n.getItem(Tt));
  } catch {
  }
  return "macaron";
}
function Ke(t, n = {}) {
  const e = _t(t), r = Ve(e, n.matchMediaFn), s = n.doc !== void 0 ? n.doc : typeof document < "u" ? document : null, l = n.storage !== void 0 ? n.storage : typeof localStorage < "u" ? localStorage : null, u = s?.documentElement;
  if (u && (u.dataset.themeMode = e, u.setAttribute("data-theme", r), (n.persist || u.getAttribute("data-saved-theme-mode")) && u.setAttribute("data-saved-theme-mode", e)), n.persist)
    try {
      l?.setItem(wt, e);
    } catch {
    }
  return { themeMode: e, effectiveTheme: r };
}
function pt(t, n = {}) {
  const e = Ct(t), r = n.doc !== void 0 ? n.doc : typeof document < "u" ? document : null, s = n.storage !== void 0 ? n.storage : typeof localStorage < "u" ? localStorage : null, l = r?.documentElement;
  if (l && (l.setAttribute("data-palette", e), (n.persist || l.getAttribute("data-saved-palette")) && l.setAttribute("data-saved-palette", e)), n.persist)
    try {
      s?.setItem(Tt, e);
    } catch {
    }
  return e;
}
function be(t, n, e = typeof document < "u" ? document : null) {
  const r = e?.documentElement?.getAttribute("data-popout") === "1", s = ha(t, n, r);
  if (e) {
    let l = e.getElementById("theme-color-meta") ?? e.querySelector('meta[name="theme-color"]');
    !l && e.head && (l = e.createElement("meta"), l.id = "theme-color-meta", l.setAttribute("name", "theme-color"), e.head.appendChild(l)), l?.setAttribute("content", s);
  }
  return s;
}
function ga(t = {}) {
  const n = t.doc !== void 0 ? t.doc : typeof document < "u" ? document : null, e = t.storage !== void 0 ? t.storage : typeof localStorage < "u" ? localStorage : null, r = t.win !== void 0 ? t.win : typeof window < "u" ? window : null;
  let s = fa(n, e), l = ma(n, e);
  try {
    const p = t.search ?? r?.location?.search ?? "", y = new URLSearchParams(p);
    if (y.get("popout") === "1" && y.get("frameless") === "1") {
      const S = y.get("theme")?.trim().toLowerCase();
      (S === "light" || S === "mocha") && (s = S);
      const f = y.get("palette")?.trim().toLowerCase();
      f && Ye.includes(f) && (l = f);
    }
  } catch {
  }
  const u = r && typeof r.matchMedia == "function" ? (p) => r.matchMedia(p) : void 0, { effectiveTheme: h } = Ke(s, { doc: n, storage: e, matchMediaFn: u });
  pt(l, { doc: n, storage: e }), be(l, h, n);
  const g = [];
  if (r && typeof r.addEventListener == "function") {
    const p = (y) => {
      if (y.key === Tt && y.newValue) {
        l = pt(y.newValue, { doc: n, storage: e });
        const S = Ve(s, u);
        be(l, S, n), t.onChange?.({ themeMode: s, effectiveTheme: S, palette: l });
      } else if (y.key === wt && y.newValue) {
        const S = Ke(y.newValue, { doc: n, storage: e, matchMediaFn: u });
        s = S.themeMode, be(l, S.effectiveTheme, n), t.onChange?.({ themeMode: s, effectiveTheme: S.effectiveTheme, palette: l });
      }
    };
    if (r.addEventListener("storage", p), g.push(() => r.removeEventListener("storage", p)), typeof r.matchMedia == "function") {
      const y = r.matchMedia("(prefers-color-scheme: dark)"), S = () => {
        if (_t(n?.documentElement?.dataset.themeMode ?? s) === "auto") {
          const v = Ke("auto", { doc: n, storage: e, matchMediaFn: u });
          be(l, v.effectiveTheme, n), t.onChange?.({ themeMode: v.themeMode, effectiveTheme: v.effectiveTheme, palette: l });
        }
      };
      typeof y.addEventListener == "function" && (y.addEventListener("change", S), g.push(() => y.removeEventListener("change", S)));
    }
  }
  return () => {
    for (const p of g) p();
  };
}
const Sn = "agy-dart-handoff-greeting", zt = ["baby", "partner", "wingman", "none", "custom"], va = 24, ya = {
  baby: { zh: "宝宝", en: "Sweetie" },
  partner: { zh: "伙伴", en: "Partner" },
  wingman: { zh: "战友", en: "Wingman" }
}, Vt = /^[\s,，、:：!！?？。.\-—~～]+|[\s,，、:：!！?？。.\-—~～]+$/g, ba = [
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
function Bn(t) {
  const n = t.replace(/[\x00-\x1f\x7f]/g, " ").replace(/["'`「」『』<>]/g, "").replace(/\s+/g, " ").replace(Vt, "");
  return n ? Array.from(n).slice(0, va).join("").replace(Vt, "") : "";
}
function Je(t) {
  const n = { mode: "baby", custom: "" };
  if (!t || typeof t != "object" || Array.isArray(t)) {
    if (typeof t == "string") {
      const u = t.trim();
      if (!u) return n;
      try {
        return Je(JSON.parse(u));
      } catch {
        const h = u.toLowerCase();
        return zt.includes(h) ? { mode: h, custom: "" } : n;
      }
    }
    return n;
  }
  const e = t, r = typeof e.mode == "string" ? e.mode.trim().toLowerCase() : "", s = zt.includes(r) ? r : "baby", l = typeof e.custom == "string" ? Bn(e.custom) : "";
  return { mode: s, custom: l };
}
function ka(t = typeof localStorage < "u" ? localStorage : null) {
  try {
    const n = t?.getItem(Sn);
    if (n) return Je(n);
  } catch {
  }
  return { mode: "baby", custom: "" };
}
function Qt(t, n = typeof localStorage < "u" ? localStorage : null) {
  const e = Je(t);
  try {
    n?.setItem(Sn, JSON.stringify(e));
  } catch {
  }
  return e;
}
function wa(t, n) {
  const e = Je(t);
  if (e.mode === "none") return "";
  if (e.mode === "custom") return e.custom;
  const r = ya[e.mode];
  return n === "zh" ? r.zh : r.en;
}
function jt(t) {
  let n = t;
  for (const e of ba)
    n = n.replace(e.re, e.replacement);
  return n;
}
function ue(t) {
  const n = t.replace(/[\r\n]+/g, " ").trim(), r = (n.match(/`+/g) ?? []).reduce((u, h) => Math.max(u, h.length), 0), s = "`".repeat(r + 1);
  return n.startsWith("`") || n.endsWith("`") || n.startsWith(" ") && n.endsWith(" ") && n.trim().length > 0 ? `${s} ${n} ${s}` : `${s}${n}${s}`;
}
function Yt(t, n, e) {
  const r = n === "zh", s = wa(e, n), l = [];
  if (t.sessionId) {
    const g = jt(t.sessionId);
    l.push(r ? `- 检查点 Session：${ue(g)}` : `- Checkpoint Session: ${ue(g)}`);
  }
  if (t.workspace && l.push(r ? `- 工作区：${ue(t.workspace)}` : `- Workspace: ${ue(t.workspace)}`), t.branch && l.push(r ? `- Git 分支：${ue(t.branch)}` : `- Git Branch: ${ue(t.branch)}`), t.checkpoint?.modifiedFiles?.length) {
    const g = t.checkpoint.modifiedFiles.slice(0, 12).map((p) => ue(jt(p))).join(", ");
    l.push(
      r ? `- 本轮已改文件（${t.checkpoint.modifiedFileCount} 个）：${g}` : `- Modified Files (${t.checkpoint.modifiedFileCount}): ${g}`
    );
  }
  if (t.recentSources?.length) {
    const g = t.recentSources.slice(0, 6).map((p) => `${ue(p.id)} (${p.label})`).join(", ");
    l.push(r ? `- 索引句柄：${g}` : `- FTS5 Handles: ${g}`);
  }
  t.openTasks?.length && l.push(
    r ? `- 待办任务：${t.openTasks.slice(0, 5).join("；")}` : `- Next Open Tasks: ${t.openTasks.slice(0, 5).join("; ")}`
  );
  const u = r ? s ? `${s}，请为新窗口写一份可直接使用的 Markdown 交接单，控制在 800 字以内。仅输出交接单正文（不要寒暄或解释），第一句直接以「${s}，」开头，保留下方事实锚点。` : "请为新窗口写一份可直接使用的 Markdown 交接单，控制在 800 字以内。仅输出交接单正文（不要寒暄或解释），保留下方事实锚点。" : s ? `${s}, please write a ready-to-use Markdown handoff brief for a fresh window in under 800 words. Output only the brief itself, starting the first sentence with "${s},", and preserve the factual anchors below.` : "Please write a ready-to-use Markdown handoff brief for a fresh window in under 800 words. Output only the brief itself, and preserve the factual anchors below.";
  return l.length === 0 ? u : `${u}

${r ? "事实锚点与恢复指令：" : "Factual Anchors & Resume Commands:"}
${l.join(`
`)}`;
}
function Jt(t, n) {
  const e = [];
  t.branch && e.push(`branch=${t.branch}`), t.checkpoint?.modifiedFiles?.length && e.push(`files=${t.checkpoint.modifiedFiles.slice(0, 6).join(",")}`), t.checkpoint?.lastTest && !t.checkpoint.lastTest.ok && e.push(`failingTest=${t.checkpoint.lastTest.command}`), t.checkpoint?.lastBuild && !t.checkpoint.lastBuild.ok && e.push(`failingBuild=${t.checkpoint.lastBuild.command}`), t.sessionId && e.push(`ctx_resume(${t.sessionId})`);
  const r = e.length > 0 ? ` [${e.join(" | ")}]` : "";
  return n === "zh" ? `/compact 保留红线约束、已改文件、失败报错与待办，压缩后使用 ctx_resume 恢复${r}` : `/compact preserve constraints, modified files, failing checks & open tasks, then recover via ctx_resume${r}`;
}
function En(t = typeof window < "u" ? window : void 0) {
  try {
    const n = t?.webkit?.messageHandlers?.agyIsland;
    if (n && typeof n.postMessage == "function")
      return n;
  } catch {
  }
  return null;
}
function X(t, n = typeof window < "u" ? window : void 0) {
  const e = En(n);
  if (!e) return !1;
  try {
    return e.postMessage(t), !0;
  } catch {
    return !1;
  }
}
function Ta(t) {
  return t === "kairos" || t === "pandora" || t === "echo3";
}
function Ca(t = typeof document < "u" ? document : null, n = !0) {
  const e = n ? 258 : 216;
  try {
    const r = t?.querySelector(".shell");
    if (r) {
      const s = typeof r.getBoundingClientRect == "function" ? Number(r.getBoundingClientRect()?.height || 0) : 0, l = Number(r.scrollHeight || 0);
      let u = Math.ceil(Math.max(s, l));
      const h = t?.getElementById("appearance-menu");
      if (h && typeof h.getBoundingClientRect == "function") {
        const g = Number(h.getBoundingClientRect()?.bottom || 0);
        Number.isFinite(g) && g > u && (u = Math.ceil(g + 6));
      }
      if (Number.isFinite(u) && u >= 120)
        return Math.max(172, Math.min(460, u + 2));
    }
  } catch {
  }
  return e;
}
function _a(t) {
  const n = Ta(t.palette), e = t.expanded ? 348 : 276, r = t.expanded ? Ca(t.doc ?? null, t.showQuota) : 36, s = n ? 0 : t.expanded ? 16 : 18;
  return {
    type: "resize",
    width: e,
    height: r,
    radius: s,
    expanded: t.expanded,
    locked: t.locked,
    animate: t.animate
  };
}
const Zt = [
  "images",
  "documents",
  "models3d",
  "music",
  "video",
  "archives"
], ht = [
  "stall",
  "safety_monitor",
  "watermark_critical",
  "keepalive_exhausted"
], xn = "agy-dart-update-source", it = "agy-dart-auto-update", Xt = "agy-dart-ttl-notify", en = "agy-dart-safety-burn-alert", tn = "agy-dart-wd-desktop-notify", nn = "agy-dart-warm-min-ctx-pct", rt = "agy-dart-exempt-categories", Fe = "agy-dart-exempt-custom", Ln = "agy-dart-remote-notify-ui", st = "agy-dart-star-dismissed", Mn = "gh api -X PUT /user/starred/zou172866/Antigravity-agy-dart";
function Me(t, n, e = !1) {
  try {
    const r = t?.getItem(n);
    if (r === "1" || r === "true") return !0;
    if (r === "0" || r === "false") return !1;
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
function Sa(t, n, e, r, s) {
  try {
    const l = t?.getItem(n);
    if (l != null && l !== "") {
      const u = Number(l);
      if (Number.isFinite(u))
        return Math.max(r, Math.min(s, Math.round(u)));
    }
  } catch {
  }
  return e;
}
function an(t, n, e) {
  try {
    const r = t?.getItem(n);
    if (r) {
      const s = JSON.parse(r);
      if (Array.isArray(s))
        return s.filter((l) => typeof l == "string");
    }
  } catch {
  }
  return [...e];
}
function Ba(t) {
  try {
    const n = t?.getItem(xn);
    if (n === "official" || n === "cn" || n === "auto") return n;
  } catch {
  }
  return "auto";
}
function Ea(t) {
  const n = {
    enabled: !1,
    channel: "webhook",
    cooldownSec: 300,
    urlInput: "",
    tokenInput: "",
    targetInput: "",
    events: [...ht],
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
    const e = t?.getItem(Ln);
    if (!e) return n;
    const r = JSON.parse(e);
    typeof r.enabled == "boolean" && (n.enabled = r.enabled), (r.channel === "webhook" || r.channel === "telegram" || r.channel === "feishu" || r.channel === "dingtalk" || r.channel === "bark" || r.channel === "ntfy") && (n.channel = r.channel), typeof r.cooldownSec == "number" && Number.isFinite(r.cooldownSec) && (n.cooldownSec = Math.max(30, Math.min(3600, Math.floor(r.cooldownSec)))), Array.isArray(r.events) && (n.events = r.events.filter(
      (s) => ht.includes(s)
    )), typeof r.urlHint == "string" && (n.urlHint = r.urlHint), typeof r.hasToken == "boolean" && (n.hasToken = r.hasToken), typeof r.targetHint == "string" && (n.targetHint = r.targetHint), typeof r.configured == "boolean" && (n.configured = r.configured);
  } catch {
  }
  return n;
}
function xa(t = {}) {
  const n = t.api ?? new kn(), e = t.doc !== void 0 ? t.doc : typeof document < "u" ? document : null, r = t.win !== void 0 ? t.win : typeof window < "u" ? window : null, s = t.storage !== void 0 ? t.storage : typeof localStorage < "u" ? localStorage : null, l = t.pollIntervalMs ?? 5e3, u = t.locationSearch ?? r?.location?.search ?? "", h = new URLSearchParams(u), g = e?.documentElement?.getAttribute("data-popout") === "1" || h.get("popout") === "1", p = g && (e?.documentElement?.getAttribute("data-frameless") === "1" || h.get("frameless") === "1");
  e && g && e.documentElement.setAttribute("data-popout", "1"), e && p && (e.documentElement.setAttribute("data-frameless", "1"), e.documentElement.setAttribute("data-island-state", "collapsed"));
  const y = zn({
    search: u,
    storage: s
  });
  let S = "auto", f = "macaron", v = Ve("auto"), _ = !1;
  const E = ga({
    doc: e,
    storage: s,
    search: u,
    win: r,
    onChange: ({ themeMode: i, effectiveTheme: d, palette: b }) => {
      S = i, v = d, f = b, _ && (c.themeMode !== i || c.palette !== b || c.effectiveTheme !== d) && m({ themeMode: i, palette: b, effectiveTheme: d });
    }
  });
  if (e) {
    const i = e.documentElement.getAttribute("data-theme-mode");
    (i === "auto" || i === "light" || i === "mocha") && (S = i);
    const d = e.documentElement.getAttribute("data-theme");
    (d === "light" || d === "mocha") && (v = d);
    const b = e.documentElement.getAttribute("data-palette");
    b && (f = b);
  }
  let c = {
    version: jn(e),
    locale: y,
    themeMode: S,
    palette: f,
    effectiveTheme: v,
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
    updateSource: Ba(s),
    autoUpdateEnabled: Me(s, it, !1),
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
    isPopoutWindow: g,
    isFramelessIsland: p,
    islandExpanded: !1,
    islandLocked: !1,
    islandHostOnly: !0,
    popoutShowQuota: !0,
    islandAutoLaunch: !1,
    popoutQuickBusyKind: "",
    popoutQuickCopyStatus: null,
    globalKeepaliveMax: 0,
    ttlNotifyEnabled: Me(s, Xt, !1),
    warmPending: !1,
    errorViewerOpen: !1,
    handoffOpen: !1,
    handoffLoading: !1,
    handoffError: "",
    handoffBrief: null,
    handoffGreeting: ka(s),
    handoffCopyStatus: null,
    starBannerDismissed: Me(s, st, !1),
    starCopyStatus: null,
    safetyDetailsOpen: !1,
    safetyRefreshing: !1,
    safetyBurnAlertEnabled: Me(s, en, !1),
    safetyCopyStatus: null,
    watchdogDesktopNotify: Me(s, tn, !1),
    watchdogGuardOverride: null,
    watchdogCopyStatus: null,
    remoteNotify: Ea(s),
    searchQuery: "",
    searchLoading: !1,
    searchError: "",
    searchMode: "idle",
    searchHits: [],
    searchChunks: [],
    searchChunksLabel: "",
    purgeLoading: !1,
    purgeError: "",
    warmMinCtxPct: Sa(s, nn, 15, 0, 100),
    cutoffBytes: 46080,
    activeCategories: an(s, rt, Zt),
    customExtensions: an(s, Fe, []),
    exemptError: "",
    cliFilterEnabled: !0,
    readDedupEnabled: !0,
    maintenanceStatus: "idle",
    maintenanceReclaimedBytes: 0
  };
  e && (e.documentElement.lang = c.locale, e.title = o(c.locale, "pageTitle"), be(c.palette, c.effectiveTheme, e)), _ = !0;
  const x = /* @__PURE__ */ new Set();
  let T = null, O = null, L = null, N = !1, P = null, q = 0, H = 0, I = null, k = null, w = 0, j = 0, se = "", U = -1, fe = -1, te = [];
  function B() {
    for (const i of x) i();
  }
  function m(i) {
    c = { ...c, ...i }, B();
  }
  function Y(i) {
    return !!(i && i !== "default" && i !== "all" && i !== "app");
  }
  function K() {
    return !c.autoFollow && c.lockedConversationId ? c.lockedConversationId : Y(c.island?.activeConversationId) ? c.island.activeConversationId : Y(c.stats?.sessionId) ? c.stats.sessionId : Y(c.cacheDiag?.sessionId) ? c.cacheDiag.sessionId : "";
  }
  function we(i) {
    try {
      s?.setItem(
        Ln,
        JSON.stringify({
          enabled: i.enabled,
          channel: i.channel,
          cooldownSec: i.cooldownSec,
          events: i.events,
          urlHint: i.urlHint,
          hasToken: i.hasToken,
          targetHint: i.targetHint,
          configured: i.configured
        })
      );
    } catch {
    }
  }
  async function ne(i) {
    return i ? c.isFramelessIsland && X({ type: "copyText", text: i }, r ?? void 0) ? !0 : Jn(i, e) : !1;
  }
  function _e(i = !0, d = !1) {
    if (!c.isFramelessIsland) return;
    e && e.documentElement.setAttribute(
      "data-island-state",
      c.islandExpanded ? "expanded" : "collapsed"
    );
    const b = _a({
      expanded: c.islandExpanded,
      locked: c.islandLocked,
      palette: c.palette,
      animate: i,
      showQuota: c.popoutShowQuota,
      doc: e
    }), C = `${b.expanded ? 1 : 0}:${b.locked ? 1 : 0}:${b.width}:${b.height}:${b.radius}`;
    !d && C === se || (se = C, X(b, r ?? void 0));
  }
  function le(i = {}) {
    if (!c.isFramelessIsland) return;
    k !== null && (clearTimeout(k), k = null), I !== null && (clearTimeout(I), I = null), w = 0;
    const d = i.lock ? !0 : c.islandLocked;
    m({ islandExpanded: !0, islandLocked: d }), i.lock && X({ type: "setLocked", locked: !0 }, r ?? void 0), _e(i.animate !== !1, !0);
  }
  function ae(i = {}) {
    if (!c.isFramelessIsland || (I !== null && (clearTimeout(I), I = null), k !== null && (clearTimeout(k), k = null), !i.force && (c.islandLocked || c.popoutQuickBusyKind || c.appearanceMenuOpen)))
      return;
    i.force && i.suppressHoverUntilExit && (w = Date.now() + 900);
    const d = !!(i.force && c.islandLocked);
    m({
      islandExpanded: !1,
      ...d ? { islandLocked: !1 } : {},
      ...i.force ? { appearanceMenuOpen: !1 } : {}
    }), d && X({ type: "setLocked", locked: !1 }, r ?? void 0), _e(i.animate !== !1, !0);
  }
  function Se() {
    c.isFramelessIsland && (k !== null && (clearTimeout(k), k = null), !(Date.now() < w) && !c.islandExpanded && I === null && (I = setTimeout(() => {
      I = null, !(Date.now() < w) && le({ lock: !1 });
    }, 110)));
  }
  function G(i = !1) {
    if (c.isFramelessIsland && (w = 0, I !== null && (clearTimeout(I), I = null), !(!c.islandExpanded || c.islandLocked))) {
      if (i) {
        k !== null && (clearTimeout(k), k = null), ae({ force: !1 });
        return;
      }
      k === null && (k = setTimeout(() => {
        k = null, ae({ force: !1 });
      }, 260));
    }
  }
  function J() {
    if (!(!c.isFramelessIsland || te.length > 0)) {
      if (typeof window < "u" && (!r || r === window) ? (window.__agyIslandNativePointerEnter = () => {
        Se();
      }, window.__agyIslandNativePointerLeave = (i = !1) => {
        G(!!i);
      }, window.__agyIslandNativeHostHide = () => {
        c.isFramelessIsland && c.islandExpanded && !c.islandLocked && ae({ force: !1, animate: !1 });
      }, te.push(() => {
        try {
          delete window.__agyIslandNativePointerEnter, delete window.__agyIslandNativePointerLeave, delete window.__agyIslandNativeHostHide;
        } catch {
        }
      })) : r && (r.__agyIslandNativePointerEnter = () => {
        Se();
      }, r.__agyIslandNativePointerLeave = (i = !1) => {
        G(!!i);
      }, r.__agyIslandNativeHostHide = () => {
        c.isFramelessIsland && c.islandExpanded && !c.islandLocked && ae({ force: !1, animate: !1 });
      }, te.push(() => {
        try {
          delete r.__agyIslandNativePointerEnter, delete r.__agyIslandNativePointerLeave, delete r.__agyIslandNativeHostHide;
        } catch {
        }
      })), e) {
        const i = e.documentElement, d = () => Se(), b = () => G(!1);
        i.addEventListener("mouseenter", d), i.addEventListener("mouseleave", b), te.push(() => {
          i.removeEventListener("mouseenter", d), i.removeEventListener("mouseleave", b);
        });
        const C = ($) => {
          if (!En(r ?? void 0)) return;
          const oe = $.target?.closest?.("a[href]")?.getAttribute("href")?.trim() ?? "";
          if (!(!oe || !/^https?:\/\//i.test(oe)))
            try {
              const et = new URL(oe).origin, Z = r?.location?.href ? new URL(r.location.href).origin : "";
              (!Z || et !== Z) && ($.preventDefault(), X({ type: "openExternal", url: oe }, r ?? void 0));
            } catch {
            }
        };
        e.addEventListener("click", C, !0), te.push(() => e.removeEventListener("click", C, !0));
        const A = ($) => {
          if (!($.key !== "Escape" || !c.isFramelessIsland || !c.islandExpanded)) {
            if (c.appearanceMenuOpen) {
              m({ appearanceMenuOpen: !1 });
              return;
            }
            $.preventDefault(), ae({ force: !0, suppressHoverUntilExit: !0 });
          }
        };
        e.addEventListener("keydown", A), te.push(() => e.removeEventListener("keydown", A));
      }
      if (r && typeof r.addEventListener == "function") {
        const i = () => {
          c.isFramelessIsland && c.islandExpanded && !c.islandLocked && G(!1);
        };
        r.addEventListener("blur", i), te.push(() => r.removeEventListener("blur", i));
      }
    }
  }
  function me() {
    for (const i of te) i();
    te = [];
  }
  function ge() {
    if (!(!c.isPopoutWindow || L || typeof Worker != "function"))
      try {
        const i = new Worker("/ui/popout-worker.js");
        i.onmessage = (d) => {
          if (d.data?.type && d.data.type !== "tick") return;
          const b = Date.now();
          b - H < 900 || (H = b, Q(!1));
        }, i.onerror = () => {
          ve();
        }, L = i;
      } catch {
        L = null;
      }
  }
  function ve() {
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
  async function Te(i, d, b, C) {
    await Promise.allSettled([
      n.request("/api/watchdog/action", {
        action: "setUiAppearance",
        themeMode: i,
        palette: d,
        effectiveTheme: b
      }),
      n.request("/api/popout", {
        action: "setTheme",
        theme: b,
        palette: d,
        lang: C
      })
    ]);
  }
  let Ce = !1;
  async function Ze() {
    if (!Ce) {
      Ce = !0;
      try {
        const i = await n.request("/api/quota");
        m({
          quota: i,
          quotaStale: !1,
          quotaFetchedAtMs: Date.now()
        });
      } catch {
      } finally {
        Ce = !1;
      }
    }
  }
  async function Q(i = !1) {
    i && m({ refreshing: !0 }), H = Date.now();
    const d = K(), b = c.scope;
    Ze();
    const C = n.request("/api/stats", {
      scope: b,
      ...d ? { sessionId: d } : {}
    }), A = n.request("/api/doctor"), $ = n.request("/api/cache-diag", d ? { sessionId: d } : void 0), Ee = n.request("/api/watchdog"), Oe = n.request("/api/resume", {
      scope: b,
      ...d ? { sessionId: d } : {}
    }), oe = n.request("/api/safety-audit"), et = n.request("/api/version"), [
      Z,
      xe,
      St,
      Bt,
      Et,
      xt,
      Lt
    ] = await Promise.allSettled([
      C,
      A,
      $,
      Ee,
      Oe,
      oe,
      et
    ]), V = {
      loading: !1,
      refreshing: !1
    };
    let de = !1, Le = "";
    Z.status === "fulfilled" ? (V.stats = Z.value, V.cliFilterEnabled = Z.value.cliFilter, V.readDedupEnabled = Z.value.readDedup, de = !0, Z.value.version && c.version === "--" && (V.version = Z.value.version.startsWith("v") ? Z.value.version : `v${Z.value.version}`)) : Le || (Le = Z.reason instanceof Error ? Z.reason.message : String(Z.reason)), xe.status === "fulfilled" ? (V.doctor = xe.value, de = !0) : Le || (Le = xe.reason instanceof Error ? xe.reason.message : String(xe.reason)), St.status === "fulfilled" && (V.cacheDiag = St.value, de = !0), Bt.status === "fulfilled" && (V.watchdog = Bt.value, de = !0), Et.status === "fulfilled" && (V.resume = Et.value, de = !0), xt.status === "fulfilled" && (V.safety = xt.value, de = !0), Lt.status === "fulfilled" && (V.versionStatus = Lt.value, de = !0), de ? (V.disconnected = !1, V.lastError = "", V.lastUpdatedMs = Date.now()) : (V.disconnected = !0, V.lastError = Le || o(c.locale, "disconnected")), m(V);
  }
  function Xe(i) {
    const d = {
      island: i,
      loading: !1,
      disconnected: !1,
      lastUpdatedMs: Date.now()
    };
    typeof i.autoFollow == "boolean" && (d.autoFollow = i.autoFollow);
    const b = i.status;
    if (b) {
      const C = Number.isFinite(b.prefsSeq) ? b.prefsSeq : -1, A = U < 0;
      (A || C !== U) && (U = C, typeof b.alwaysOnTop == "boolean" && (d.popoutPinned = b.alwaysOnTop, c.isFramelessIsland && (A || b.alwaysOnTop !== c.popoutPinned) && X({ type: "setPin", enabled: b.alwaysOnTop }, r ?? void 0)), typeof b.hostOnly == "boolean" && (d.islandHostOnly = b.hostOnly, c.isFramelessIsland && (A || b.hostOnly !== c.islandHostOnly) && X({ type: "setHostOnly", enabled: b.hostOnly }, r ?? void 0)), typeof b.showQuota == "boolean" && (d.popoutShowQuota = b.showQuota), typeof b.autoLaunch == "boolean" && (d.islandAutoLaunch = b.autoLaunch));
      const $ = Number.isFinite(b.focusSeq) ? b.focusSeq : 0;
      fe >= 0 && $ > fe && c.isFramelessIsland && (X({ type: "focus" }, r ?? void 0), le({ lock: !1 })), fe = $;
    }
    return i.quota && (!c.quota || "ok" in c.quota && c.quota.ok) && (d.quota = { ok: !0, quota: i.quota }), d;
  }
  function Be() {
    O?.stop(), O = n.connectIslandStream(
      {
        onSnapshot: (i) => {
          m(Xe(i));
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
  function M(i) {
    m({ handoffCopyStatus: i }), P && clearTimeout(P), P = setTimeout(() => {
      m({ handoffCopyStatus: null });
    }, 2200);
  }
  async function z() {
    const i = K();
    m({ handoffLoading: !0, handoffError: "" });
    try {
      const d = await n.request("/api/handoff", {
        ...i ? { sessionId: i } : {},
        mode: "brief"
      });
      m({
        handoffLoading: !1,
        handoffBrief: d.brief ?? null,
        handoffError: d.brief ? "" : o(c.locale, "handoffEmpty")
      });
    } catch (d) {
      m({
        handoffLoading: !1,
        handoffError: d instanceof Error ? d.message : String(d)
      });
    }
  }
  async function ce(i) {
    const d = (i !== void 0 ? i : c.searchQuery).trim();
    if (!d) return;
    i !== void 0 && i !== c.searchQuery && m({ searchQuery: i });
    const b = ++q;
    m({
      searchLoading: !0,
      searchError: "",
      searchMode: "search",
      searchChunks: [],
      searchHits: []
    });
    try {
      const C = K(), A = await n.request("/api/search", {
        query: d,
        scope: c.scope,
        ...C ? { conversationId: C } : {}
      });
      if (b !== q) return;
      m({
        searchLoading: !1,
        searchMode: "search",
        searchHits: Array.isArray(A.hits) ? A.hits : [],
        searchError: ""
      });
    } catch (C) {
      if (b !== q) return;
      m({
        searchLoading: !1,
        searchMode: "search",
        searchError: C instanceof Error ? C.message : String(C)
      });
    }
  }
  return {
    getState: () => c,
    subscribe: (i) => (x.add(i), () => {
      x.delete(i);
    }),
    start: () => {
      N || (N = !0, J(), Q(!1), Be(), ge(), T = setInterval(() => {
        Q(!1);
      }, l));
    },
    stop: () => {
      N = !1, E(), me(), ve(), O?.stop(), O = null, I && (clearTimeout(I), I = null), k && (clearTimeout(k), k = null), T && (clearInterval(T), T = null), P && (clearTimeout(P), P = null);
    },
    refreshAll: Q,
    setLocale: async (i) => {
      Vn(i, s), e && (e.documentElement.lang = i, e.title = o(i, "pageTitle")), m({ locale: i }), await Promise.allSettled([
        n.request("/api/watchdog/action", { action: "setUiLang", lang: i }),
        n.request("/api/popout", {
          action: "setTheme",
          theme: c.effectiveTheme,
          palette: c.palette,
          lang: i
        })
      ]);
    },
    selectPalette: async (i) => {
      const d = pt(i, { doc: e, storage: s, persist: !0 }), b = Ve(c.themeMode);
      be(d, b, e), m({ palette: d, effectiveTheme: b, appearanceMenuOpen: !1 }), await Te(c.themeMode, d, b, c.locale);
    },
    selectThemeMode: async (i) => {
      const { themeMode: d, effectiveTheme: b } = Ke(i, { doc: e, storage: s, persist: !0 });
      be(c.palette, b, e), m({ themeMode: d, effectiveTheme: b, appearanceMenuOpen: !1 }), await Te(d, c.palette, b, c.locale);
    },
    setAppearanceMenuOpen: (i) => {
      m({
        appearanceMenuOpen: i,
        updateSourceMenuOpen: i ? !1 : c.updateSourceMenuOpen,
        keepaliveMenuOpen: i ? !1 : c.keepaliveMenuOpen
      });
    },
    setUpdateSourceMenuOpen: (i) => {
      m({
        updateSourceMenuOpen: i,
        appearanceMenuOpen: i ? !1 : c.appearanceMenuOpen,
        keepaliveMenuOpen: i ? !1 : c.keepaliveMenuOpen
      });
    },
    setKeepaliveMenuOpen: (i) => {
      m({
        keepaliveMenuOpen: i,
        appearanceMenuOpen: i ? !1 : c.appearanceMenuOpen,
        updateSourceMenuOpen: i ? !1 : c.updateSourceMenuOpen
      });
    },
    setUpdateSource: (i) => {
      try {
        s?.setItem(xn, i);
      } catch {
      }
      m({ updateSource: i, updateSourceMenuOpen: !1 });
    },
    toggleAutoUpdate: async () => {
      const i = !c.autoUpdateEnabled;
      ye(s, it, i), m({ autoUpdateEnabled: i });
      try {
        const d = await n.request("/api/auto-update", {
          enabled: i,
          ...c.updateSource !== "auto" ? { source: c.updateSource } : {}
        });
        m({ autoUpdateEnabled: d.enabled }), ye(s, it, d.enabled);
      } catch {
      }
    },
    checkForUpdates: async () => {
      m({
        versionChecking: !0,
        versionBannerDismissed: !1,
        versionUpdateError: "",
        versionInstalledMessage: ""
      });
      try {
        const i = await n.request("/api/version", {
          force: !0,
          fresh: !0,
          mode: "manual",
          lang: c.locale,
          ...c.updateSource !== "auto" ? { source: c.updateSource } : {}
        });
        m({ versionStatus: i, versionChecking: !1 });
      } catch (i) {
        const d = i instanceof Error ? i.message : o(c.locale, "versionCheckFailed");
        m({
          versionChecking: !1,
          versionStatus: {
            ok: !1,
            status: "error",
            currentVersion: c.version,
            reason: "fetch_failed",
            error: d,
            state: {
              status: "error",
              busy: !1,
              currentVersion: c.version,
              latestVersion: "",
              lastCheckAt: (/* @__PURE__ */ new Date()).toISOString(),
              lastError: d,
              restartRequired: !1
            }
          }
        });
      }
    },
    installUpdate: async () => {
      const i = c.versionStatus, d = i && i.ok && "latestVersion" in i ? i.latestVersion ?? "" : "";
      if (!(!d || c.versionInstalling)) {
        m({ versionInstalling: !0, versionUpdateError: "", versionInstalledMessage: "" });
        try {
          const b = await n.request("/api/update", {
            version: d,
            ...c.updateSource !== "auto" ? { source: c.updateSource } : {}
          });
          if ("updated" in b && b.updated) {
            const C = b.version.startsWith("v") ? b.version : `v${b.version}`;
            m({
              versionInstalling: !1,
              version: C,
              versionInstalledMessage: o(c.locale, "versionUpdatedTitle", {
                version: b.version
              })
            });
          } else {
            const C = "error" in b ? b.error : o(c.locale, "versionUpdateFailed");
            m({ versionInstalling: !1, versionUpdateError: C });
          }
        } catch (b) {
          m({
            versionInstalling: !1,
            versionUpdateError: b instanceof Error ? b.message : o(c.locale, "versionUpdateFailed")
          });
        }
      }
    },
    dismissVersionBanner: () => {
      m({
        versionBannerDismissed: !0,
        versionInstalledMessage: "",
        versionUpdateError: ""
      });
    },
    setScope: async (i) => {
      c.scope !== i && (m({ scope: i }), await Q(!0));
    },
    toggleAutoFollow: async () => {
      const i = !c.autoFollow, d = i ? "" : K();
      m({ autoFollow: i, lockedConversationId: d }), Be(), await Q(!1);
    },
    refreshQuota: async () => {
      m({ quotaRefreshing: !0 });
      try {
        const i = await n.request("/api/quota", { refresh: !0 });
        m({
          quota: i,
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
        await n.request("/api/popout", { action: "open" }), m({ popoutState: "opened" });
      } catch {
        m({ popoutState: "failed" });
      }
    },
    togglePopoutPin: async () => {
      const i = !c.popoutPinned;
      m({ popoutPinned: i }), c.isFramelessIsland && X({ type: "setPin", enabled: i }, r ?? void 0), await Promise.allSettled([
        n.request("/api/popout", { action: "setAlwaysOnTop", enabled: i, alwaysOnTop: i })
      ]);
    },
    jumpToSection: (i) => {
      m({ activeSection: i });
      const d = e?.getElementById(i);
      d && d.tagName === "DETAILS" && (d.open = !0), d && typeof d.scrollIntoView == "function" && d.scrollIntoView({ behavior: "smooth", block: "start" });
    },
    setActiveSection: (i) => {
      c.activeSection !== i && m({ activeSection: i });
    },
    setGlobalKeepalive: async (i) => {
      const d = Math.max(0, Math.min(20, Math.round(i)));
      m({ globalKeepaliveMax: d }), await Promise.allSettled([
        n.request("/api/watchdog/action", {
          action: "setGlobalKeepalive",
          maxCount: d,
          enabled: d > 0
        })
      ]);
    },
    setTtlKeepalive: async (i) => {
      const d = K();
      await Promise.allSettled([
        n.request("/api/watchdog/action", {
          action: i.resetCount ? "resetTtlKeepalive" : i.followGlobal ? "resetTtlKeepaliveOverride" : "setTtlKeepalive",
          ...d ? { conversationId: d } : {},
          ...i.enabled !== void 0 ? { enabled: i.enabled } : {},
          ...i.maxCount !== void 0 ? { maxCount: i.maxCount } : {},
          ...i.intervalSec !== void 0 ? { intervalSec: i.intervalSec } : {},
          ...i.followGlobal !== void 0 ? { followGlobal: i.followGlobal } : {},
          ...i.resetCount !== void 0 ? { resetCount: i.resetCount } : {}
        })
      ]), await Q(!1);
    },
    toggleTtlNotify: async () => {
      const i = !c.ttlNotifyEnabled;
      ye(s, Xt, i), m({ ttlNotifyEnabled: i }), await Promise.allSettled([
        n.request("/api/watchdog/action", {
          action: "setDesktopNotify",
          enabled: i
        })
      ]);
    },
    warmCacheNow: async () => {
      const i = K();
      m({ warmPending: !0 });
      try {
        await n.request("/api/watchdog/action", {
          action: "manualKeepalive",
          ...i ? { conversationId: i } : {}
        });
      } catch {
      } finally {
        m({ warmPending: !1 });
      }
      await Q(!1);
    },
    setErrorViewerOpen: (i) => {
      m({ errorViewerOpen: i });
    },
    toggleHandoffDrawer: async () => {
      if (c.handoffOpen) {
        m({ handoffOpen: !1 });
        return;
      }
      m({ handoffOpen: !0 }), c.handoffBrief || await z();
    },
    closeHandoffDrawer: () => {
      m({ handoffOpen: !1 });
    },
    loadHandoffBrief: z,
    setHandoffGreetingMode: (i) => {
      const d = Qt(
        { mode: i, custom: c.handoffGreeting.custom },
        s
      );
      m({ handoffGreeting: d });
    },
    setHandoffGreetingCustom: (i) => {
      const d = Bn(i), b = Qt(
        { mode: "custom", custom: d },
        s
      );
      m({ handoffGreeting: b });
    },
    copyHandoffBrief: async () => {
      const i = c.handoffBrief?.markdown || "", d = await ne(i);
      M(d ? "brief" : "error");
    },
    copyHandoffPrompt: async () => {
      if (!c.handoffBrief) return;
      const i = Yt(
        c.handoffBrief,
        c.locale,
        c.handoffGreeting
      ), d = await ne(i);
      M(d ? "prompt" : "error");
    },
    copyCompactCommand: async () => {
      if (!c.handoffBrief) return;
      const i = Jt(c.handoffBrief, c.locale), d = await ne(i);
      M(d ? "compact" : "error");
    },
    refreshSafetyAudit: async () => {
      m({ safetyRefreshing: !0 });
      try {
        const i = await n.request("/api/safety-audit");
        m({ safety: i, safetyRefreshing: !1 });
      } catch {
        m({ safetyRefreshing: !1 });
      }
    },
    toggleSafetyDetails: () => {
      m({ safetyDetailsOpen: !c.safetyDetailsOpen });
    },
    toggleSafetyBurnAlert: async () => {
      const i = !c.safetyBurnAlertEnabled;
      ye(s, en, i), m({ safetyBurnAlertEnabled: i }), await Promise.allSettled([
        n.request("/api/watchdog/action", {
          action: "setDesktopNotify",
          enabled: i
        })
      ]);
    },
    copySafetyRedactedEvidence: async () => {
      const i = c.safety?.audit, d = {
        status: i?.status ?? c.safety?.status ?? "not_detected",
        parseStatus: i?.parseStatus ?? "unknown",
        recognizedLines: i?.recognizedLines ?? 0,
        oversizedLinesSkipped: i?.oversizedLinesSkipped ?? 0,
        bytesScanned: i?.bytesScanned ?? 0,
        stage1Total: i?.stage1Total ?? 0,
        precheckCalls: i?.precheckCalls ?? 0,
        heavyCalls: i?.heavyCalls ?? 0,
        heavyCharsTotal: i?.heavyCharsTotal ?? 0,
        rateLimit429Count: i?.rateLimit429Count ?? 0,
        fallbackEscalationCount: i?.fallbackEscalationCount ?? 0
      }, b = await ne(JSON.stringify(d, null, 2));
      m({ safetyCopyStatus: b ? "copied" : "error" }), P && clearTimeout(P), P = setTimeout(() => {
        m({ safetyCopyStatus: null });
      }, 2200);
    },
    // Star Milestone Banner
    handleStarBannerAction: async (i) => {
      if (i === "copied_cli") {
        const d = await ne(Mn);
        m({ starCopyStatus: d ? "copied" : "error" }), setTimeout(() => {
          ye(s, st, !0), m({ starCopyStatus: null, starBannerDismissed: !0 });
        }, 2200);
      } else
        ye(s, st, !0), m({ starBannerDismissed: !0 });
      await Promise.allSettled([
        n.request("/api/star-prompt", { state: i, action: i })
      ]);
    },
    // Band 2: Stall Watchdog & Remote Push Alerts
    toggleWatchdogDesktopNotify: async () => {
      const i = !c.watchdogDesktopNotify;
      ye(s, tn, i), m({ watchdogDesktopNotify: i }), await Promise.allSettled([
        n.request("/api/watchdog/action", { action: "setDesktopNotify", enabled: i })
      ]);
    },
    toggleWatchdogGuard: async () => {
      const d = !(c.watchdogGuardOverride ?? c.watchdog?.enabled ?? !0);
      m({ watchdogGuardOverride: d }), !d && (c.watchdog?.sessions?.length ?? 0) > 0 && await Promise.allSettled([
        n.request("/api/watchdog/action", { action: "clearAllActive" })
      ]);
    },
    selectWatchdogSession: async (i) => {
      const d = i.trim();
      d && (m({ autoFollow: !1, lockedConversationId: d }), Be(), await Promise.allSettled([
        n.request("/api/watchdog/action", { action: "focus", conversationId: d })
      ]), await Q(!1));
    },
    snoozeWatchdog: async (i) => {
      const d = i.trim();
      d && (await Promise.allSettled([
        n.request("/api/watchdog/action", {
          action: "snooze",
          conversationId: d,
          snoozeSec: 300
        })
      ]), await Q(!1));
    },
    markWatchdogIdle: async (i) => {
      const d = i.trim();
      d && (await Promise.allSettled([
        n.request("/api/watchdog/action", {
          action: "markIdle",
          conversationId: d
        })
      ]), await Q(!1));
    },
    copyWatchdogRescueBrief: async () => {
      let i = c.handoffBrief?.markdown || "";
      if (!i)
        try {
          const b = K(), C = await n.request("/api/handoff", {
            ...b ? { sessionId: b } : {},
            mode: "agent"
          });
          i = C.brief?.markdown || "", C.brief && m({ handoffBrief: C.brief });
        } catch {
          i = "";
        }
      const d = i ? await ne(i) : !1;
      m({ watchdogCopyStatus: d ? "copied" : "error" }), setTimeout(() => m({ watchdogCopyStatus: null }), 2e3);
    },
    openWatchdogRescueDrawer: async () => {
      m({ handoffOpen: !0 }), await z();
      const i = e?.getElementById("kv-handoff-drawer");
      i && typeof i.scrollIntoView == "function" && i.scrollIntoView({ behavior: "smooth", block: "nearest" });
    },
    toggleRemoteNotifyEnabled: () => {
      if (c.remoteNotify.envLocked) return;
      const i = { ...c.remoteNotify, enabled: !c.remoteNotify.enabled, dirty: !0 };
      m({ remoteNotify: i });
    },
    setRemoteNotifyChannel: (i) => {
      c.remoteNotify.envLocked || m({
        remoteNotify: {
          ...c.remoteNotify,
          channel: i,
          dirty: !0,
          pendingClearUrl: !1,
          pendingClearToken: !1
        }
      });
    },
    setRemoteNotifyCooldown: (i) => {
      if (c.remoteNotify.envLocked) return;
      const d = Number.isFinite(i) ? Math.max(30, Math.min(3600, Math.floor(i))) : 300;
      m({ remoteNotify: { ...c.remoteNotify, cooldownSec: d, dirty: !0 } });
    },
    setRemoteNotifyField: (i, d) => {
      c.remoteNotify.envLocked || m({ remoteNotify: { ...c.remoteNotify, [i]: d, dirty: !0 } });
    },
    clearRemoteNotifyUrl: () => {
      c.remoteNotify.envLocked || m({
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
      c.remoteNotify.envLocked || m({
        remoteNotify: {
          ...c.remoteNotify,
          tokenInput: "",
          hasToken: !1,
          pendingClearToken: !0,
          dirty: !0
        }
      });
    },
    toggleRemoteNotifyEvent: (i) => {
      if (c.remoteNotify.envLocked) return;
      const d = c.remoteNotify.events, b = d.includes(i) ? d.filter((C) => C !== i) : [...d, i];
      m({ remoteNotify: { ...c.remoteNotify, events: b, dirty: !0 } });
    },
    saveRemoteNotify: async () => {
      const i = c.remoteNotify;
      if (i.envLocked)
        return m({
          remoteNotify: {
            ...i,
            statusMsg: o(c.locale, "rnEnvLockedNotice"),
            statusKind: "err"
          }
        }), !1;
      const d = i.urlInput.trim(), b = i.targetInput.trim(), C = i.tokenInput.trim();
      m({
        remoteNotify: { ...i, saving: !0, statusMsg: "", statusKind: "" }
      });
      try {
        await n.request("/api/remote-notify", {
          action: "save",
          channel: i.channel,
          ...d ? { url: d, webhook: d } : {}
        });
        const A = i.pendingClearUrl && !d ? "" : d || i.urlHint, $ = i.pendingClearToken && !C ? !1 : !!C || i.hasToken, Ee = b || i.targetHint, Oe = !!(A || i.channel === "telegram" && $ && Ee), oe = {
          ...c.remoteNotify,
          saving: !1,
          dirty: !1,
          urlInput: "",
          tokenInput: "",
          targetInput: "",
          urlHint: A,
          hasToken: $,
          targetHint: Ee,
          pendingClearUrl: !1,
          pendingClearToken: !1,
          configured: Oe,
          statusMsg: o(c.locale, "rnSavedMsg"),
          statusKind: "ok"
        };
        return we(oe), m({ remoteNotify: oe }), !0;
      } catch (A) {
        const $ = A instanceof Error ? A.message : "network error";
        return m({
          remoteNotify: {
            ...c.remoteNotify,
            saving: !1,
            statusMsg: o(c.locale, "rnSaveFailMsg", { err: $ }),
            statusKind: "err"
          }
        }), !1;
      }
    },
    testRemoteNotify: async () => {
      const i = c.remoteNotify;
      m({
        remoteNotify: { ...i, testing: !0, statusMsg: "", statusKind: "" }
      });
      const d = i.urlInput.trim() || i.urlHint, b = Date.now();
      try {
        await n.request("/api/remote-notify", {
          action: "test",
          channel: i.channel,
          ...d ? { url: d } : {}
        });
        const C = Math.max(1, Date.now() - b);
        m({
          remoteNotify: {
            ...c.remoteNotify,
            testing: !1,
            statusMsg: o(c.locale, "rnTestOkMsg", { ch: i.channel, ms: C }),
            statusKind: "ok"
          }
        });
      } catch (C) {
        const A = C instanceof Error ? C.message : "network error";
        m({
          remoteNotify: {
            ...c.remoteNotify,
            testing: !1,
            statusMsg: o(c.locale, "rnTestFailMsg", { err: A }),
            statusKind: "err"
          }
        });
      }
    },
    // Band 3: Search Inspector & Source Chunks
    setSearchQuery: (i) => {
      m({ searchQuery: i });
    },
    executeSearch: ce,
    inspectSource: async (i, d) => {
      const b = ++q;
      m({
        searchQuery: d,
        searchLoading: !0,
        searchError: "",
        searchMode: "chunks",
        searchChunks: [],
        searchHits: [],
        searchChunksLabel: d
      });
      try {
        const C = K(), A = await n.request("/api/source-chunks", {
          sourceId: i,
          scope: c.scope,
          ...C ? { conversationId: C } : {}
        });
        if (b !== q) return;
        if (Array.isArray(A.chunks) && A.chunks.length > 0) {
          m({
            searchLoading: !1,
            searchMode: "chunks",
            searchChunks: A.chunks,
            searchChunksLabel: d
          });
          const $ = e?.getElementById("search-inspector-card");
          $ && typeof $.scrollIntoView == "function" && $.scrollIntoView({ behavior: "smooth" });
          return;
        }
      } catch {
        if (b !== q) return;
      }
      b === q && await ce(d);
    },
    purgeScope: async () => {
      m({ purgeLoading: !0, purgeError: "" });
      try {
        const i = K();
        await n.request("/api/purge", {
          scope: c.scope,
          ...i ? { conversationId: i } : {}
        }), m({ purgeLoading: !1 }), await Q(!0);
      } catch (i) {
        m({
          purgeLoading: !1,
          purgeError: i instanceof Error ? i.message : String(i)
        });
      }
    },
    // Band 4: Exempt File Types & Cutoff
    setWarmMinCtxPct: (i) => {
      const d = Number.isFinite(i) ? Math.max(0, Math.min(100, Math.round(i))) : 15;
      try {
        s?.setItem(nn, String(d));
      } catch {
      }
      m({ warmMinCtxPct: d });
    },
    setCutoffBytes: async (i) => {
      const d = c.cutoffBytes, b = Math.max(0, Math.round(i));
      m({ cutoffBytes: b, exemptError: "" });
      try {
        const C = K(), A = await n.request("/api/cutoff", {
          cutoffBytes: b,
          scope: c.scope,
          ...C ? { conversationId: C } : {}
        });
        m({ cutoffBytes: A.cutoffBytes });
      } catch (C) {
        m({
          cutoffBytes: d,
          exemptError: C instanceof Error ? C.message : String(C)
        });
      }
    },
    toggleExemptCategory: async (i) => {
      const d = c.activeCategories, b = d.includes(i) ? d.filter((C) => C !== i) : [...d, i];
      try {
        s?.setItem(rt, JSON.stringify(b));
      } catch {
      }
      m({ activeCategories: b, exemptError: "" });
      try {
        await n.request("/api/exemptions", { action: "toggleCategory", ext: i });
      } catch (C) {
        m({
          activeCategories: d,
          exemptError: C instanceof Error ? C.message : String(C)
        });
      }
    },
    addCustomExemption: async (i) => {
      const d = i.trim();
      if (!d) return !1;
      const b = d.startsWith("*.") ? d.slice(1) : d;
      if (!/^\.?[A-Za-z0-9][A-Za-z0-9._+-]{0,31}$/.test(b))
        return m({ exemptError: o(c.locale, "invalidExtFmt") }), !1;
      m({ exemptError: "" });
      try {
        const C = await n.request("/api/exemptions", { action: "add", ext: b }), A = Array.isArray(C.exemptions) ? C.exemptions : Array.from(/* @__PURE__ */ new Set([...c.customExtensions, b]));
        try {
          s?.setItem(Fe, JSON.stringify(A));
        } catch {
        }
        return m({ customExtensions: A }), !0;
      } catch (C) {
        return m({ exemptError: C instanceof Error ? C.message : String(C) }), !1;
      }
    },
    removeCustomExemption: async (i) => {
      m({ exemptError: "" });
      try {
        const d = await n.request("/api/exemptions", { action: "remove", ext: i }), b = Array.isArray(d.exemptions) ? d.exemptions : c.customExtensions.filter((C) => C !== i);
        try {
          s?.setItem(Fe, JSON.stringify(b));
        } catch {
        }
        m({ customExtensions: b });
      } catch (d) {
        m({ exemptError: d instanceof Error ? d.message : String(d) });
      }
    },
    resetExemptions: async () => {
      const i = [...Zt];
      try {
        s?.setItem(rt, JSON.stringify(i)), s?.setItem(Fe, JSON.stringify([]));
      } catch {
      }
      m({ activeCategories: i, customExtensions: [], exemptError: "" }), await Promise.allSettled([n.request("/api/exemptions", { action: "reset" })]);
    },
    // Band 5: Lifecycle Gates & Engine Health
    toggleCliFilter: async () => {
      const i = c.cliFilterEnabled, d = !i;
      m({ cliFilterEnabled: d });
      try {
        const b = await n.request("/api/cli-filter", { enabled: d });
        m({ cliFilterEnabled: b.enabled });
      } catch {
        m({ cliFilterEnabled: i });
      }
    },
    toggleReadDedup: async () => {
      const i = c.readDedupEnabled, d = !i;
      m({ readDedupEnabled: d });
      try {
        const b = await n.request("/api/read-dedup", { enabled: d });
        m({ readDedupEnabled: b.enabled });
      } catch {
        m({ readDedupEnabled: i });
      }
    },
    runMaintenance: async (i) => {
      m({ maintenanceStatus: "running", maintenanceReclaimedBytes: 0 });
      try {
        const d = await n.request("/api/maintenance", { action: i });
        "checkpointStatus" in d ? m({
          maintenanceStatus: d.checkpointStatus === "busy" ? "deferred" : "ok"
        }) : m({ maintenanceStatus: "ok" }), await Q(!0);
      } catch {
        m({ maintenanceStatus: "error" });
      }
    },
    // Frameless Dynamic Island & Popout Companion
    expandFramelessIsland: le,
    collapseFramelessIsland: ae,
    handleFramelessCapsuleClick: () => {
      c.isFramelessIsland && (Date.now() < j || (w = 0, le({ lock: !1 })));
    },
    handleFramelessDragMouseDown: (i = 1) => {
      if (c.isFramelessIsland) {
        if (c.islandExpanded && i >= 2) {
          const d = !c.islandLocked;
          m({ islandLocked: d }), X({ type: "setLocked", locked: d }, r ?? void 0);
          return;
        }
        j = Date.now() + 350, X({ type: "startDrag" }, r ?? void 0);
      }
    },
    toggleFramelessLock: () => {
      if (!c.isFramelessIsland) return;
      const i = !c.islandLocked;
      m({ islandLocked: i }), X({ type: "setLocked", locked: i }, r ?? void 0), i && !c.islandExpanded && le({ lock: !0 });
    },
    toggleFramelessHostOnly: async () => {
      if (!c.isFramelessIsland) return;
      const i = !c.islandHostOnly;
      try {
        const d = await n.request("/api/popout", { action: "setHostOnly", enabled: i });
        m({ islandHostOnly: d.hostOnly }), X({ type: "setHostOnly", enabled: d.hostOnly }, r ?? void 0);
      } catch {
      }
    },
    toggleFramelessShowQuota: async () => {
      if (!c.isFramelessIsland) return;
      const i = !c.popoutShowQuota;
      try {
        const d = await n.request("/api/popout", { action: "setShowQuota", enabled: i });
        m({ popoutShowQuota: d.showQuota }), _e(!1, !0);
      } catch {
      }
    },
    toggleFramelessAutoLaunch: async () => {
      if (!c.isFramelessIsland) return;
      const i = !c.islandAutoLaunch;
      try {
        const d = await n.request("/api/popout", { action: "setAutoLaunch", enabled: i });
        m({ islandAutoLaunch: d.autoLaunch });
      } catch {
      }
    },
    closeFramelessIsland: () => {
      if (!X({ type: "close" }, r ?? void 0))
        try {
          r?.close?.();
        } catch {
        }
    },
    quickCopyPopoutHandoff: async (i) => {
      if (!c.popoutQuickBusyKind) {
        m({ popoutQuickBusyKind: i });
        try {
          c.handoffBrief || await z();
          const d = c.handoffBrief;
          if (!d) {
            m({ popoutQuickBusyKind: "", popoutQuickCopyStatus: "error" });
            return;
          }
          const b = i === "prompt" ? Yt(d, c.locale, c.handoffGreeting) : i === "compact" ? Jt(d, c.locale) : d.markdown, C = await ne(b);
          m({
            popoutQuickBusyKind: "",
            popoutQuickCopyStatus: C ? i : "error"
          }), setTimeout(() => m({ popoutQuickCopyStatus: null }), 2e3);
        } catch {
          m({ popoutQuickBusyKind: "", popoutQuickCopyStatus: "error" });
        }
      }
    }
  };
}
function La({ state: t, store: n }) {
  const { locale: e } = t, s = t.stats?.starPrompt;
  if (!!!(s && s.shouldShow && s.state === "pending" && !t.starBannerDismissed))
    return null;
  const u = Number(s?.lifetimeSavedBytes ?? s?.milestoneSavedBytes ?? 0), h = u > 0 ? o(e, "starBannerMsgSavings", { savedText: W(u) }) : o(e, "starBannerMsgAudit");
  return /* @__PURE__ */ a(
    "section",
    {
      id: "star-milestone-banner",
      class: "star-banner",
      role: "region",
      "aria-label": o(e, "starBannerRegionLabel"),
      "data-popout-hide": "true",
      children: [
        /* @__PURE__ */ a("div", { id: "star-banner-msg", class: "star-banner-msg", children: h }),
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
              children: o(e, "starBannerOpenBtn")
            }
          ),
          /* @__PURE__ */ a(
            "button",
            {
              id: "star-banner-dismiss-btn",
              type: "button",
              class: "btn btn-ghost btn-sm",
              onClick: () => void n.handleStarBannerAction("dismissed"),
              children: o(e, "starBannerDismissBtn")
            }
          ),
          /* @__PURE__ */ a(
            "button",
            {
              id: "star-banner-copy-cli-btn",
              type: "button",
              class: "star-cli-link",
              title: o(e, "starBannerCopyCliTip"),
              onClick: () => void n.handleStarBannerAction("copied_cli"),
              children: o(e, "starBannerCopyCliBtn")
            }
          ),
          t.starCopyStatus && /* @__PURE__ */ a("span", { id: "star-banner-feedback", class: "star-banner-feedback", children: t.starCopyStatus === "copied" ? o(e, "starBannerCopiedNotice") : o(e, "starBannerCopyFailedNotice", { cmd: Mn }) })
        ] })
      ]
    }
  );
}
const Ma = [
  { id: "kv-cache-card", fullKey: "navCtxOverview", shortKey: "navCtxShort" },
  { id: "safety-audit-card", fullKey: "navSafetyMonitor", shortKey: "navSafetyShort" },
  { id: "watchdog-card", fullKey: "navWatchdog", shortKey: "navWatchdogShort" },
  { id: "savings-breakdown-card", fullKey: "navSavings", shortKey: "navSavingsShort" },
  { id: "search-inspector-card", fullKey: "navSearch", shortKey: "navSearchShort" },
  { id: "exempt-accordion", fullKey: "navExempt", shortKey: "navExemptShort" },
  { id: "gates-health-accordion", fullKey: "navHealth", shortKey: "navHealthShort" }
], lt = {
  macaron: "paletteMacaron",
  sakura: "paletteSakura",
  unit00: "paletteUnit00",
  kairos: "paletteKairos",
  pandora: "palettePandora",
  echo3: "paletteEcho3",
  candy: "paletteCandy",
  classic: "paletteClassic"
}, on = {
  auto: "themeModeAutoShort",
  light: "themeModeLight",
  mocha: "themeModeMochaShort"
}, rn = [
  { id: "auto", key: "updateSourceAuto" },
  { id: "official", key: "updateSourceOfficial" },
  { id: "cn", key: "updateSourceCn" }
];
function sn(t) {
  return t <= 15 ? "quota-mini-fill is-danger" : t <= 35 ? "quota-mini-fill is-warn" : "quota-mini-fill";
}
function Ia({ state: t, store: n }) {
  const { locale: e } = t, r = $n(null), [s, l] = bt(!1);
  De(() => {
    const k = r.current;
    if (!k || typeof ResizeObserver > "u") return;
    const w = new ResizeObserver((j) => {
      const se = j[0]?.contentRect?.width ?? 800;
      l(se < 560);
    });
    return w.observe(k), () => w.disconnect();
  }, []);
  const u = t.quota && "quota" in t.quota ? t.quota.quota : t.island?.quota, h = u?.gemini ?? u?.thirdParty ?? null, g = h?.fiveHour?.remainingPct, p = h?.weekly?.remainingPct, y = h?.fiveHour?.resetAtMs ?? 0, S = h?.weekly?.resetAtMs ?? 0, f = typeof g == "number" || typeof p == "number", v = !!t.island?.keepalive?.enabled, _ = t.island?.keepalive?.usedCount ?? 0, E = t.island?.keepalive?.maxCount ?? t.globalKeepaliveMax ?? 0, c = t.island?.activeConversationTitle?.trim() ?? "", x = t.autoFollow ? c ? o(e, "autoFollowOnWithTargetLabel", { target: c }) : o(e, "autoFollowOnLabel") : c ? o(e, "autoFollowLockedWithTargetLabel", { target: c }) : o(e, "autoFollowLockedLabel"), T = t.versionStatus, L = !!(T && T.ok && !("error" in T)) && T && "latestVersion" in T && !!T.latestVersion && T.latestVersion !== T.currentVersion, N = T && "error" in T ? T.error : "", P = !t.versionBannerDismissed && (!!L || !!N || !!t.versionInstalledMessage || !!t.versionUpdateError), q = t.disconnected ? o(e, "disconnected") : t.refreshing || t.loading ? o(e, "updating") : o(e, "updatedAt", {
    t: t.lastUpdatedMs ? new Date(t.lastUpdatedMs).toLocaleTimeString([], {
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit"
    }) : "--"
  }), H = t.scope === "app" ? o(e, "scopeBannerApp") : t.scope === "lifetime" ? o(e, "scopeBannerLifetime") : o(e, "scopeBannerConv"), I = t.popoutState === "opening" ? o(e, "popoutOpeningLabel") : t.popoutState === "opened" ? o(e, "popoutOpenedLabel") : t.popoutState === "focused" ? o(e, "popoutFocusedLabel") : t.popoutState === "failed" ? o(e, "popoutFailedLabel") : o(e, "popoutOpenLabel");
  return /* @__PURE__ */ a("header", { class: "topbar", role: "banner", children: [
    /* @__PURE__ */ a("div", { class: "topbar-row", children: [
      /* @__PURE__ */ a("div", { class: "topbar-left", children: [
        /* @__PURE__ */ a("h1", { class: "brand-title", children: [
          /* @__PURE__ */ a("span", { class: "brand-dot", "aria-hidden": "true" }),
          /* @__PURE__ */ a("span", { "data-i18n": "appTitle", children: o(e, "appTitle") })
        ] }),
        /* @__PURE__ */ a(
          "span",
          {
            id: "dashboard-version",
            class: "version-pill",
            title: o(e, "versionTip"),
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
            title: o(e, "versionCheckTip"),
            onClick: () => void n.checkForUpdates(),
            "data-popout-hide": "true",
            children: t.versionChecking ? o(e, "versionCheckingBtn") : L && T && "latestVersion" in T && T.latestVersion ? o(e, "versionUpdateAvailableBtn", { version: T.latestVersion }) : o(e, "versionCheckBtn")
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
            title: o(e, "autoUpdateInstallTip"),
            onClick: () => void n.toggleAutoUpdate(),
            "data-popout-hide": "true",
            children: [
              o(e, "autoUpdateInstallLabel"),
              ":",
              " ",
              o(e, t.autoUpdateEnabled ? "stateOn" : "stateOff")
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
              title: o(e, "updateSourceTip"),
              onClick: () => n.setUpdateSourceMenuOpen(!t.updateSourceMenuOpen),
              children: [
                o(e, "updateSourceTip"),
                ":",
                " ",
                o(
                  e,
                  rn.find((k) => k.id === t.updateSource)?.key ?? "updateSourceAuto"
                )
              ]
            }
          ),
          t.updateSourceMenuOpen && /* @__PURE__ */ a("div", { class: "fold-menu", id: "update-source-menu", role: "menu", children: [
            /* @__PURE__ */ a("div", { class: "fold-section-title", children: o(e, "updateSourceTip") }),
            rn.map((k) => /* @__PURE__ */ a(
              "button",
              {
                type: "button",
                role: "menuitemradio",
                "aria-checked": t.updateSource === k.id,
                class: `appearance-option ${t.updateSource === k.id ? "is-active" : ""}`,
                onClick: () => n.setUpdateSource(k.id),
                children: o(e, k.key)
              },
              k.id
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
            title: t.quotaRefreshing ? o(e, "quotaTipRefreshing") : t.quotaStale ? o(e, "quotaTipStale") : o(e, "quotaTipSynced", {
              ago: Yn(t.quotaFetchedAtMs, e)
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
              f ? /* @__PURE__ */ a(he, { children: [
                /* @__PURE__ */ a("span", { class: "quota-window-item tabular", children: [
                  /* @__PURE__ */ a("span", { children: o(e, "quota5hShort") }),
                  /* @__PURE__ */ a("span", { class: "quota-mini-bar", children: /* @__PURE__ */ a(
                    "span",
                    {
                      class: sn(g ?? 100),
                      style: { width: `${Math.max(0, Math.min(100, g ?? 100))}%` }
                    }
                  ) }),
                  /* @__PURE__ */ a("span", { children: [
                    g ?? "--",
                    "%"
                  ] }),
                  /* @__PURE__ */ a("span", { children: ze(y, g ?? 100, e) })
                ] }),
                /* @__PURE__ */ a("span", { class: "quota-window-item tabular", "data-popout-hide": "true", children: [
                  /* @__PURE__ */ a("span", { children: o(e, "quotaWkShort") }),
                  /* @__PURE__ */ a("span", { class: "quota-mini-bar", children: /* @__PURE__ */ a(
                    "span",
                    {
                      class: sn(p ?? 100),
                      style: { width: `${Math.max(0, Math.min(100, p ?? 100))}%` }
                    }
                  ) }),
                  /* @__PURE__ */ a("span", { children: [
                    p ?? "--",
                    "%"
                  ] }),
                  /* @__PURE__ */ a("span", { children: ze(S, p ?? 100, e) })
                ] })
              ] }) : /* @__PURE__ */ a("span", { children: o(e, "quotaClickRefreshTip") })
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
            title: o(e, t.autoFollow ? "autoFollowOnTip" : "autoFollowLockedTip"),
            onClick: () => void n.toggleAutoFollow(),
            children: x
          }
        ),
        /* @__PURE__ */ a(
          "div",
          {
            id: "kv-keepalive-group",
            class: `keepalive-group ${v ? "is-on" : ""}`,
            children: [
              /* @__PURE__ */ a(
                "button",
                {
                  id: "kv-keepalive-toggle-btn",
                  type: "button",
                  class: "keepalive-pill-btn",
                  title: o(e, "kvKeepaliveTip"),
                  onClick: () => void n.setTtlKeepalive({
                    enabled: !v,
                    maxCount: Math.max(1, E || 3)
                  }),
                  children: [
                    /* @__PURE__ */ a("span", { class: "keepalive-dot", "aria-hidden": "true" }),
                    /* @__PURE__ */ a("span", { children: [
                      o(e, "kvKeepaliveLabel"),
                      " (",
                      _,
                      "/",
                      E,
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
                /* @__PURE__ */ a("div", { class: "fold-section-title", children: o(e, "kvKeepaliveMaxTip") }),
                /* @__PURE__ */ a("div", { class: "theme-mode-row", children: [1, 3, 5, 10].map((k) => /* @__PURE__ */ a(
                  "button",
                  {
                    type: "button",
                    class: `appearance-option ${E === k ? "is-active" : ""}`,
                    onClick: () => {
                      n.setKeepaliveMenuOpen(!1), n.setTtlKeepalive({ enabled: !0, maxCount: k });
                    },
                    children: [
                      k,
                      "×"
                    ]
                  },
                  k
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
                      children: o(e, "kvKeepaliveResetTip")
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
                      children: o(e, "kvKeepaliveFollowBtn")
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
            title: o(e, t.popoutPinned ? "popoutPinOnTip" : "popoutPinOffTip"),
            onClick: () => void n.togglePopoutPin(),
            children: t.popoutPinned ? "Pinned" : "Pin"
          }
        ) : /* @__PURE__ */ a(
          "button",
          {
            id: "popout-window-btn",
            type: "button",
            class: "btn btn-sm",
            title: o(e, "popoutOpenTip"),
            onClick: () => void n.openPopoutWindow(),
            "data-popout-hide": "true",
            children: [
              /* @__PURE__ */ a(ra, {}),
              /* @__PURE__ */ a("span", { children: I })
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
            title: o(e, "starHeaderTip"),
            "data-popout-hide": "true",
            onClick: () => void n.handleStarBannerAction("clicked"),
            children: [
              /* @__PURE__ */ a(ia, {}),
              /* @__PURE__ */ a("span", { children: o(e, "starHeaderLabel") })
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
              "aria-label": o(e, "appearanceMenuLabel"),
              title: o(e, "appearanceMenuTip", {
                palette: o(e, lt[t.palette]),
                mode: o(e, on[t.themeMode])
              }),
              onClick: () => n.setAppearanceMenuOpen(!t.appearanceMenuOpen),
              children: [
                /* @__PURE__ */ a(oa, {}),
                /* @__PURE__ */ a("span", { class: "palette-swatch", "data-swatch": t.palette, "aria-hidden": "true" }),
                /* @__PURE__ */ a("span", { children: o(e, lt[t.palette]) })
              ]
            }
          ),
          t.appearanceMenuOpen && /* @__PURE__ */ a("div", { class: "fold-menu", id: "appearance-menu", role: "dialog", children: [
            /* @__PURE__ */ a("div", { children: [
              /* @__PURE__ */ a("div", { class: "fold-section-title", children: o(e, "appearancePaletteSection") }),
              /* @__PURE__ */ a("div", { class: "appearance-grid", children: Ye.map((k) => /* @__PURE__ */ a(
                "button",
                {
                  id: `appearance-palette-${k}`,
                  type: "button",
                  class: `appearance-option ${t.palette === k ? "is-active" : ""}`,
                  "aria-pressed": t.palette === k,
                  onClick: () => void n.selectPalette(k),
                  children: [
                    /* @__PURE__ */ a("span", { class: "palette-swatch", "data-swatch": k, "aria-hidden": "true" }),
                    /* @__PURE__ */ a("span", { children: o(e, lt[k]) })
                  ]
                },
                k
              )) })
            ] }),
            /* @__PURE__ */ a("div", { children: [
              /* @__PURE__ */ a("div", { class: "fold-section-title", children: o(e, "appearanceThemeSection") }),
              /* @__PURE__ */ a("div", { class: "theme-mode-row", children: pa.map((k) => /* @__PURE__ */ a(
                "button",
                {
                  id: `appearance-theme-${k}`,
                  type: "button",
                  class: `appearance-option ${t.themeMode === k ? "is-active" : ""}`,
                  "aria-pressed": t.themeMode === k,
                  onClick: () => void n.selectThemeMode(k),
                  children: o(e, on[k])
                },
                k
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
        class: `version-update-banner ${N || t.versionUpdateError ? "is-error" : ""}`,
        role: "status",
        children: [
          /* @__PURE__ */ a("span", { children: t.versionUpdateError ? o(e, "errorPrefix", { msg: t.versionUpdateError }) : t.versionInstalledMessage ? t.versionInstalledMessage : N ? o(e, "errorPrefix", { msg: N }) : T && T.ok && "currentVersion" in T && "latestVersion" in T && L ? o(e, "versionAvailable", {
            current: T.currentVersion ?? t.version,
            latest: T.latestVersion ?? ""
          }) : o(e, "versionUpToDate", { version: t.version }) }),
          /* @__PURE__ */ a("div", { class: "card-actions", children: [
            L && !t.versionInstalledMessage && /* @__PURE__ */ a(
              "button",
              {
                id: "version-update",
                type: "button",
                class: "btn btn-sm btn-primary",
                disabled: t.versionInstalling,
                onClick: () => void n.installUpdate(),
                children: o(e, t.versionInstalling ? "versionUpdatingBtn" : "versionUpdateBtn")
              }
            ),
            T && T.ok && "releaseUrl" in T && T.releaseUrl && /* @__PURE__ */ a(
              "a",
              {
                class: "btn btn-sm",
                href: T.releaseUrl,
                target: "_blank",
                rel: "noopener noreferrer",
                children: o(e, "versionReleaseBtn")
              }
            ),
            /* @__PURE__ */ a(
              "button",
              {
                type: "button",
                class: "btn btn-sm btn-ghost",
                onClick: () => n.dismissVersionBanner(),
                children: o(e, "versionDismissBtn")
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
          ref: r,
          class: `section-jump-strip ${s ? "is-compact" : ""}`,
          "data-section-jump-strip": "true",
          "aria-label": o(e, "sectionNavTip"),
          "data-popout-hide": "true",
          children: Ma.map((k) => {
            const w = t.activeSection === k.id;
            return /* @__PURE__ */ a(
              "a",
              {
                href: `#${k.id}`,
                "data-nav-target": k.id,
                class: `section-jump-chip ${w ? "is-active" : ""}`,
                "aria-current": w ? "true" : void 0,
                onClick: (j) => {
                  j.preventDefault(), n.jumpToSection(k.id);
                },
                children: [
                  /* @__PURE__ */ a("span", { class: "jump-label-full", children: o(e, k.fullKey) }),
                  /* @__PURE__ */ a("span", { class: "jump-label-short", children: o(e, k.shortKey) })
                ]
              },
              k.id
            );
          })
        }
      ),
      /* @__PURE__ */ a("div", { id: "scope-switcher-row", class: "scope-switcher-row", "data-popout-hide": "true", children: [
        /* @__PURE__ */ a("div", { class: "scope-label-group", children: [
          /* @__PURE__ */ a("span", { class: "scope-label", children: o(e, "showingStatsFor") }),
          /* @__PURE__ */ a("div", { class: "seg-toggle", role: "group", "aria-label": o(e, "showingStatsFor"), children: [
            ["conversation", "scopeConv", "scopeConvTip"],
            ["app", "scopeApp", "scopeAppTip"],
            ["lifetime", "scopeLifetime", "scopeLifetimeTip"]
          ].map(([k, w, j]) => /* @__PURE__ */ a(
            "button",
            {
              id: `scope-${k}-btn`,
              type: "button",
              class: `seg-btn ${t.scope === k ? "is-active" : ""}`,
              "aria-pressed": t.scope === k,
              title: o(e, j),
              onClick: () => void n.setScope(k),
              children: o(e, w)
            },
            k
          )) }),
          /* @__PURE__ */ a("span", { class: "scope-banner-badge", children: H })
        ] }),
        /* @__PURE__ */ a("div", { class: "freshness-bar", children: [
          /* @__PURE__ */ a(
            "span",
            {
              class: `freshness-dot ${t.disconnected ? "is-disconnected" : t.refreshing ? "is-busy" : ""}`,
              "aria-hidden": "true"
            }
          ),
          /* @__PURE__ */ a("span", { id: "last-updated-text", class: "tabular", children: q }),
          /* @__PURE__ */ a(
            "button",
            {
              id: "refresh-now-btn",
              type: "button",
              class: "btn btn-sm btn-ghost",
              disabled: t.refreshing,
              onClick: () => void n.refreshAll(!0),
              children: [
                /* @__PURE__ */ a(kt, {}),
                /* @__PURE__ */ a("span", { children: o(e, t.refreshing ? "refreshingBtn" : "refreshBtn") })
              ]
            }
          )
        ] })
      ] })
    ] })
  ] });
}
const Pa = {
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
}, Oa = {
  webhook: "rnChannelWebhook",
  telegram: "rnChannelTelegram",
  feishu: "rnChannelFeishu",
  dingtalk: "rnChannelDingtalk",
  bark: "rnChannelBark",
  ntfy: "rnChannelNtfy"
}, Aa = {
  stall: "rnEventStall",
  safety_monitor: "rnEventSafety",
  watermark_critical: "rnEventWatermark",
  keepalive_exhausted: "rnEventKeepalive"
};
function ln(t, n) {
  switch (n) {
    case "LLM_INFLIGHT":
      return o(t, "wdPhaseLlm");
    case "TOOL_RUNNING":
      return o(t, "wdPhaseTool");
    case "SUBAGENT_BG":
      return o(t, "wdPhaseBg");
    case "IDLE":
    default:
      return o(t, "wdPhaseIdle");
  }
}
function Fa(t, n) {
  if (t.length === 0) return null;
  if (n) {
    const s = t.find((l) => l.conversationId === n);
    if (s) return s;
  }
  const e = t.find((s) => s.severity === "stalled" || s.severity === "suspect");
  if (e) return e;
  const r = t.find((s) => s.phase !== "IDLE");
  return r || (t[0] ?? null);
}
function Na({ state: t, store: n }) {
  const { locale: e } = t, r = t.watchdog, s = r, l = t.watchdogGuardOverride ?? (r ? r.enabled : !0), u = s?.desktopNotifyEnabled !== void 0 ? s.desktopNotifyEnabled : t.watchdogDesktopNotify, h = r?.sessions ?? [], g = !t.autoFollow && t.lockedConversationId || t.island?.activeConversationId || t.stats?.sessionId || "", p = l ? Fa(h, g) : null, y = p, S = !p || p.phase === "IDLE", f = p?.severity ?? "idle", v = e === "zh" ? "：" : ": ";
  let _ = "badge is-ok", E = o(e, "wdSevIdle");
  l ? !S && p && (f === "stalled" ? (_ = "badge is-danger", E = o(e, "wdSevStalled")) : f === "suspect" ? (_ = "badge is-warn", E = o(e, "wdSevSuspect")) : f === "snoozed" ? (_ = "badge is-accent", E = o(e, "wdSevSnoozed")) : (_ = "badge is-ok", E = o(e, "wdSevActive"))) : (_ = "badge", E = o(e, "wdSevOff"));
  const c = Math.max(0, Math.round(p?.silentSec ?? 0)), x = Math.max(0, Math.round(p?.stalledSec ?? 0)), T = Math.max(
    5,
    Math.round(p?.suspectSec ?? (x > 0 ? x * 0.6 : 60))
  ), O = x > 0 ? Math.max(0, Math.min(100, c / x * 100)) : 0, L = l && !!(p && p.phase !== "IDLE" && (f === "suspect" || f === "stalled")), N = y?.diagnosis && (e === "zh" ? y.diagnosis.labelZh : y.diagnosis.label) ? (e === "zh" ? y.diagnosis.labelZh : y.diagnosis.label) ?? "" : p ? ln(e, p.phase) : o(e, "wdDefaultCauseLabel"), q = (y?.diagnosis && (e === "zh" ? y.diagnosis.tipsZh : y.diagnosis.tips) ? (e === "zh" ? y.diagnosis.tipsZh : y.diagnosis.tips) ?? [] : [o(e, "wdDefaultTipCheck"), o(e, "wdDefaultTipCompact")]).slice(0, 2), H = l ? h.filter(
    (B) => B.conversationId !== p?.conversationId && (B.severity === "stalled" || B.severity === "suspect")
  ) : [], I = h.filter((B) => !B.isSubagent).slice(0, 8), k = I.length >= 2 || I.length >= 1 && I.some((B) => B.conversationId !== g), w = t.remoteNotify, j = w.enabled ? w.circuitRetryInSec > 0 ? o(e, "rnStatusCircuitOpen", { s: w.circuitRetryInSec }) : w.configured ? o(e, "rnStatusOn", { ch: o(e, Oa[w.channel]) }) : o(e, "rnStatusUnconfigured") : o(e, "rnStatusOff"), se = w.enabled ? w.circuitRetryInSec > 0 || !w.configured ? "badge is-warn" : "badge is-ok" : "badge", U = w.channel, fe = U !== "telegram", te = U === "telegram" || U === "ntfy";
  return /* @__PURE__ */ a(
    "section",
    {
      id: "watchdog-card",
      "data-band": "watchdog",
      class: "card",
      "data-popout-hide": "true",
      children: [
        /* @__PURE__ */ a("div", { class: "card-head", children: [
          /* @__PURE__ */ a("div", { class: "card-title-group", children: /* @__PURE__ */ a("h2", { class: "card-title", children: o(e, "wdCardTitle") }) }),
          /* @__PURE__ */ a("div", { class: "card-actions", children: [
            /* @__PURE__ */ a(
              "button",
              {
                id: "wd-notify-btn",
                type: "button",
                class: `toggle-chip ${u ? "is-on" : ""}`,
                "data-enabled": u ? "1" : "0",
                "aria-pressed": u,
                title: o(e, "wdNotifyTip"),
                onClick: () => void n.toggleWatchdogDesktopNotify(),
                children: [
                  o(e, "wdNotifyLabel"),
                  v,
                  o(e, u ? "stateOn" : "stateOff")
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
                title: o(e, "wdEnableTip"),
                onClick: () => void n.toggleWatchdogGuard(),
                children: [
                  o(e, "wdEnableLabel"),
                  v,
                  o(e, l ? "stateOn" : "stateOff")
                ]
              }
            )
          ] })
        ] }),
        /* @__PURE__ */ a("div", { class: "meta-strip", children: [
          /* @__PURE__ */ a("span", { id: "wd-severity-badge", class: _, children: E }),
          (!l || S) && /* @__PURE__ */ a("span", { id: "wd-status-hint", class: "wd-status-hint", children: l ? p?.subphase === "stopped_bg_pending" ? o(e, "wdHintIdleBg") : o(e, "wdHintIdle") : o(e, "wdHintOff") }),
          l && !S && p && /* @__PURE__ */ a(he, { children: [
            /* @__PURE__ */ a(
              "span",
              {
                id: "wd-phase-badge",
                class: `badge ${p.phase === "SUBAGENT_BG" ? "is-accent" : ""}`,
                children: ln(e, p.phase)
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
                    const B = y?.bucket ? Pa[y.bucket] : void 0;
                    return B ? o(e, B) : p.subphase || p.phase;
                  })(),
                  p.contextTokens > 0 ? ` · ${Math.round(p.contextTokens / 1e3)}k` : "",
                  p.isSubagent ? ` · ${o(e, "wdSubagentTag")}` : ""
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
          l && y?.transcriptGrowing && /* @__PURE__ */ a("span", { id: "wd-meta-extra", class: "badge is-ok", children: o(e, "wdTranscriptGrowing") }),
          l && !y?.transcriptGrowing && (s?.sleepGuard?.triggeredCount ?? 0) > 0 && /* @__PURE__ */ a("span", { id: "wd-meta-extra", class: "badge is-accent", children: o(e, "wdSleepGuardTag") })
        ] }),
        l && !S && x > 0 && /* @__PURE__ */ a("div", { id: "wd-timer-row", class: "kv-ttl-box", children: [
          /* @__PURE__ */ a("div", { class: "kv-ttl-head", children: [
            /* @__PURE__ */ a("span", { id: "wd-timer-label", children: o(e, "wdSilenceLabel") }),
            /* @__PURE__ */ a(
              "span",
              {
                id: "wd-timer-text",
                class: `tabular ${f === "stalled" ? "val-danger" : f === "suspect" ? "val-warn" : "val-ok"}`,
                children: o(e, "wdTimerFmt", {
                  silent: ee(c),
                  thresh: ee(x),
                  warn: ee(T)
                })
              }
            )
          ] }),
          /* @__PURE__ */ a("div", { id: "wd-bar-track", class: "kv-ttl-track", children: /* @__PURE__ */ a(
            "div",
            {
              id: "wd-bar-fill",
              class: `kv-ttl-fill ${f === "stalled" ? "is-cold" : f === "suspect" ? "is-warn" : ""}`,
              style: { width: `${O.toFixed(1)}%` }
            }
          ) })
        ] }),
        L && p && /* @__PURE__ */ a(
          "div",
          {
            id: "wd-rescue-box",
            class: `wd-rescue-box ${f === "stalled" ? "is-stalled" : ""}`,
            children: [
              /* @__PURE__ */ a("div", { id: "wd-cause-title", class: "wd-cause-title", children: [
                f === "stalled" ? "!" : "~",
                " ",
                N
              ] }),
              /* @__PURE__ */ a("ol", { id: "wd-tips-list", class: "wd-tips-list", children: q.map((B, m) => /* @__PURE__ */ a("li", { children: B }, m)) }),
              /* @__PURE__ */ a("div", { class: "wd-actions-row", children: [
                /* @__PURE__ */ a(
                  "button",
                  {
                    id: "wd-copy-rescue-btn",
                    type: "button",
                    class: "btn btn-primary btn-sm",
                    onClick: () => void n.copyWatchdogRescueBrief(),
                    children: t.watchdogCopyStatus === "copied" ? o(e, "copiedBtn") : t.watchdogCopyStatus === "error" ? o(e, "copyFailedBtn") : o(e, "wdCopyRescueBtn")
                  }
                ),
                /* @__PURE__ */ a(
                  "button",
                  {
                    id: "wd-open-rescue-btn",
                    type: "button",
                    class: "btn btn-sm",
                    onClick: () => void n.openWatchdogRescueDrawer(),
                    children: o(e, "wdViewBriefBtn")
                  }
                ),
                /* @__PURE__ */ a(
                  "button",
                  {
                    id: "wd-snooze-btn",
                    type: "button",
                    class: "btn btn-ghost btn-sm",
                    onClick: () => void n.snoozeWatchdog(p.conversationId),
                    children: o(e, "wdSnoozeBtn")
                  }
                ),
                /* @__PURE__ */ a(
                  "button",
                  {
                    id: "wd-clear-btn",
                    type: "button",
                    class: "btn btn-ghost btn-sm",
                    onClick: () => void n.markWatchdogIdle(p.conversationId),
                    children: o(e, "wdMarkIdleBtn")
                  }
                )
              ] })
            ]
          }
        ),
        H.length > 0 && /* @__PURE__ */ a("div", { id: "wd-other-alerts", class: "wd-other-alerts", children: [
          /* @__PURE__ */ a("span", { children: o(e, "wdOtherAlertPrefix") }),
          H.map((B) => {
            const m = [B.workspaceLabel, B.convTitle].filter(Boolean).join(" · ") || B.conversationId.slice(0, 8), Y = o(e, B.severity === "stalled" ? "wdSevStalled" : "wdSevSuspect");
            return /* @__PURE__ */ a(
              "button",
              {
                type: "button",
                class: `badge ${B.severity === "stalled" ? "is-danger" : "is-warn"}`,
                title: B.conversationId,
                onClick: () => void n.selectWatchdogSession(B.conversationId),
                children: [
                  m,
                  ": ",
                  Y,
                  " ",
                  ee(B.silentSec)
                ]
              },
              B.conversationId
            );
          })
        ] }),
        k && /* @__PURE__ */ a("div", { id: "wd-session-switcher", class: "wd-session-switcher", children: [
          /* @__PURE__ */ a("span", { children: o(e, "wdSessionsPrefix") }),
          I.map((B) => {
            const m = B.conversationId === g, Y = [B.workspaceLabel, B.convTitle].filter(Boolean).join(" · ") || B.conversationId.slice(0, 8), K = B.contextTokens >= 1e3 ? ` · ${Math.round(B.contextTokens / 1e3)}k` : "", we = B.severity === "stalled" ? "is-danger" : B.severity === "suspect" ? "is-warn" : B.phase !== "IDLE" ? "is-info" : "";
            return /* @__PURE__ */ a(
              "button",
              {
                type: "button",
                class: `wd-session-pill ${we} ${m ? "is-current" : ""}`,
                "aria-current": m ? "true" : void 0,
                title: o(e, m ? "wdCurrentSessionTip" : "wdJumpTip", {
                  id: B.conversationId
                }),
                onClick: () => void n.selectWatchdogSession(B.conversationId),
                children: /* @__PURE__ */ a("span", { class: "truncate", children: [
                  Y,
                  K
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
              /* @__PURE__ */ a("span", { class: "rn-title", children: o(e, "rnDetailsTitle") })
            ] }),
            /* @__PURE__ */ a("span", { class: "rn-summary-right", children: [
              w.envLocked && /* @__PURE__ */ a("span", { id: "rn-override-badge", class: "badge is-warn", children: o(e, "rnEnvLockedBadge") }),
              /* @__PURE__ */ a("span", { id: "rn-status-pill", class: se, children: j })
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
                    o(e, "rnEnableLabel"),
                    v,
                    o(e, w.enabled ? "stateOn" : "stateOff")
                  ]
                }
              ),
              /* @__PURE__ */ a("label", { class: "rn-inline-field", children: [
                /* @__PURE__ */ a("span", { class: "rn-field-label", children: o(e, "rnChannelLabel") }),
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
                      /* @__PURE__ */ a("option", { value: "webhook", children: o(e, "rnChannelWebhook") }),
                      /* @__PURE__ */ a("option", { value: "telegram", children: o(e, "rnChannelTelegram") }),
                      /* @__PURE__ */ a("option", { value: "feishu", children: o(e, "rnChannelFeishu") }),
                      /* @__PURE__ */ a("option", { value: "dingtalk", children: o(e, "rnChannelDingtalk") }),
                      /* @__PURE__ */ a("option", { value: "bark", children: o(e, "rnChannelBark") }),
                      /* @__PURE__ */ a("option", { value: "ntfy", children: o(e, "rnChannelNtfy") })
                    ]
                  }
                )
              ] }),
              /* @__PURE__ */ a("label", { class: "rn-inline-field", children: [
                /* @__PURE__ */ a("span", { class: "rn-field-label", children: o(e, "rnCooldownLabel") }),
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
            fe && /* @__PURE__ */ a("div", { id: "rn-url-row", class: "rn-field-block", children: [
              /* @__PURE__ */ a("div", { class: "rn-field-head", children: [
                /* @__PURE__ */ a("label", { for: "rn-url-input", id: "rn-url-label", class: "rn-field-label", children: o(e, U === "bark" || U === "ntfy" ? "rnUrlServerLabel" : "rnUrlLabel") }),
                /* @__PURE__ */ a("span", { class: "rn-field-head-right", children: [
                  w.urlHint && /* @__PURE__ */ a("span", { id: "rn-url-hint", class: "rn-saved-hint", children: w.urlHint }),
                  w.urlHint && !w.envLocked && /* @__PURE__ */ a(
                    "button",
                    {
                      id: "rn-url-clear-btn",
                      type: "button",
                      class: "btn btn-ghost btn-xs",
                      onClick: () => n.clearRemoteNotifyUrl(),
                      children: o(e, "rnClearBtn")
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
                  placeholder: o(
                    e,
                    U === "bark" ? "rnUrlBarkPlaceholder" : U === "ntfy" ? "rnUrlNtfyPlaceholder" : "rnUrlPlaceholder"
                  ),
                  value: w.urlInput,
                  disabled: w.envLocked,
                  onInput: (B) => n.setRemoteNotifyField("urlInput", B.target.value)
                }
              )
            ] }),
            /* @__PURE__ */ a("div", { id: "rn-token-row", class: "rn-field-block", children: [
              /* @__PURE__ */ a("div", { class: "rn-field-head", children: [
                /* @__PURE__ */ a("label", { for: "rn-token-input", id: "rn-token-label", class: "rn-field-label", children: o(
                  e,
                  U === "telegram" ? "rnTokenBotLabel" : U === "bark" ? "rnTokenBarkLabel" : U === "ntfy" ? "rnTokenBearerLabel" : "rnTokenSecretLabel"
                ) }),
                /* @__PURE__ */ a("span", { class: "rn-field-head-right", children: [
                  w.hasToken && /* @__PURE__ */ a("span", { id: "rn-token-saved", class: "rn-saved-hint", children: o(e, "rnTokenSavedHint") }),
                  w.hasToken && !w.envLocked && /* @__PURE__ */ a(
                    "button",
                    {
                      id: "rn-token-clear-btn",
                      type: "button",
                      class: "btn btn-ghost btn-xs",
                      onClick: () => n.clearRemoteNotifyToken(),
                      children: o(e, "rnClearBtn")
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
                  placeholder: o(e, "rnTokenPlaceholder"),
                  value: w.tokenInput,
                  disabled: w.envLocked,
                  onInput: (B) => n.setRemoteNotifyField("tokenInput", B.target.value)
                }
              )
            ] }),
            te && /* @__PURE__ */ a("div", { id: "rn-target-row", class: "rn-field-block", children: [
              /* @__PURE__ */ a("div", { class: "rn-field-head", children: [
                /* @__PURE__ */ a("label", { for: "rn-target-input", id: "rn-target-label", class: "rn-field-label", children: o(e, U === "ntfy" ? "rnTargetTopicLabel" : "rnTargetChatLabel") }),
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
                  placeholder: o(
                    e,
                    U === "ntfy" ? "rnTargetTopicPlaceholder" : "rnTargetChatPlaceholder"
                  ),
                  value: w.targetInput,
                  disabled: w.envLocked,
                  onInput: (B) => n.setRemoteNotifyField("targetInput", B.target.value)
                }
              )
            ] }),
            /* @__PURE__ */ a("div", { class: "rn-field-block", children: [
              /* @__PURE__ */ a("span", { class: "rn-field-label", children: o(e, "rnEventsLabel") }),
              /* @__PURE__ */ a("div", { class: "chip-group", children: ht.map((B) => {
                const m = w.events.includes(B);
                return /* @__PURE__ */ a(
                  "button",
                  {
                    id: `rn-ev-${B}`,
                    type: "button",
                    class: `toggle-chip ${m ? "is-on" : ""}`,
                    "data-enabled": m ? "1" : "0",
                    "aria-pressed": m,
                    disabled: w.envLocked,
                    onClick: () => n.toggleRemoteNotifyEvent(B),
                    children: [
                      /* @__PURE__ */ a("span", { class: "toggle-chip-dot", "aria-hidden": "true" }),
                      /* @__PURE__ */ a("span", { children: o(e, Aa[B]) })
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
                  children: o(e, "rnSaveBtn")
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
                  children: o(e, w.testing ? "rnTestingBtn" : "rnTestBtn")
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
            /* @__PURE__ */ a("div", { class: "footnote", children: o(e, "rnPrivacyHint") })
          ] })
        ] })
      ]
    }
  );
}
const Ha = [
  "kv-cache-card",
  "safety-audit-card",
  "watchdog-card",
  "savings-breakdown-card",
  "search-inspector-card",
  "exempt-accordion",
  "gates-health-accordion"
];
function Ra({ store: t }) {
  const [n, e] = bt(() => t.getState());
  return De(() => (e(t.getState()), t.subscribe(() => {
    e(t.getState());
  })), [t]), De(() => {
    const r = (l) => {
      l.key === "Escape" && (t.setAppearanceMenuOpen(!1), t.setUpdateSourceMenuOpen(!1), t.setKeepaliveMenuOpen(!1));
    }, s = (l) => {
      const u = l.target;
      u && (u.closest("#appearance-menu-fold") || t.setAppearanceMenuOpen(!1), u.closest("#update-source-fold") || t.setUpdateSourceMenuOpen(!1), u.closest("#kv-keepalive-group") || t.setKeepaliveMenuOpen(!1));
    };
    return document.addEventListener("keydown", r), document.addEventListener("click", s), () => {
      document.removeEventListener("keydown", r), document.removeEventListener("click", s);
    };
  }, [t]), De(() => {
    if (typeof IntersectionObserver > "u") return;
    const r = new IntersectionObserver(
      (s) => {
        for (const l of s)
          if (l.isIntersecting && l.target.id) {
            t.setActiveSection(l.target.id);
            break;
          }
      },
      { rootMargin: "-20% 0px -65% 0px", threshold: 0.01 }
    );
    for (const s of Ha) {
      const l = document.getElementById(s);
      l && r.observe(l);
    }
    return () => r.disconnect();
  }, [t]), /* @__PURE__ */ a("div", { class: "shell", children: [
    /* @__PURE__ */ a(ea, { state: n, store: t }),
    /* @__PURE__ */ a(Ia, { state: n, store: t }),
    /* @__PURE__ */ a("main", { class: "main-bands", children: [
      /* @__PURE__ */ a(sa, { state: n, store: t }),
      /* @__PURE__ */ a(La, { state: n, store: t }),
      /* @__PURE__ */ a(la, { state: n, store: t }),
      /* @__PURE__ */ a(Na, { state: n, store: t }),
      /* @__PURE__ */ a(ca, { state: n }),
      /* @__PURE__ */ a(ua, { state: n, store: t }),
      /* @__PURE__ */ a(Xn, { state: n, store: t }),
      /* @__PURE__ */ a(na, { state: n, store: t })
    ] })
  ] });
}
function Da(t) {
  const n = new kn();
  window.apiFetch = n.raw.bind(n);
  const e = xa({ api: n });
  return Rn(/* @__PURE__ */ a(Ra, { store: e }), t), e.start(), e;
}
if (typeof document < "u") {
  const t = document.getElementById("app");
  t && Da(t);
}
export {
  Da as mountDashboard
};
