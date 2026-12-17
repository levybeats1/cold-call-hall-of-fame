// Gives the page the same db/user API it uses inside Claude, backed by this site's /api.
(function () {
  document.documentElement.classList.add("netlify");
  var LS = {
    get: function (k) { try { return localStorage.getItem(k); } catch (e) { return null; } },
    set: function (k, v) { try { localStorage.setItem(k, v); } catch (e) {} }
  };
  var uid = LS.get("hof_uid");
  if (!/^u_[a-z0-9]{8,32}$/.test(uid || "")) {
    var a = new Uint8Array(12); crypto.getRandomValues(a);
    uid = "u_" + Array.from(a, function (b) { return (b % 36).toString(36); }).join("");
    LS.set("hof_uid", uid);
  }
  var H = { "x-hof-uid": uid, "content-type": "application/json" };
  function api(method, route, p, body) {
    var u = "/api/" + route + (p ? "?p=" + encodeURIComponent(p) : "");
    return fetch(u, { method: method, headers: H, body: body ? JSON.stringify(body) : undefined, credentials: "same-origin" })
      .then(function (r) {
        if (r.status === 401) { location.reload(); throw { code: "login" }; }
        return r.json().then(function (j) { if (!r.ok) throw { code: j.error || "error" }; return j; });
      });
  }
  function frozen(o) { return Object.freeze(Object.assign({}, o)); }
  function docSnap(id, res) { return { id: id, exists: !!res.exists, data: function () { return res.exists ? frozen(res.data) : undefined; }, metadata: { fromCache: false } }; }
  function colSnap(res) { return { docs: res.docs.map(function (d) { return { id: d.id, exists: true, data: function () { return frozen(d.data); } }; }), metadata: { fromCache: false } }; }

  // static docs that come from files instead of the API
  var STATIC = { "stats/nooks": "/private/stats.json" };
  var SKIP = /^(feed|config)\//;

  var listeners = []; // {kind, path, cb}
  function fire(l) {
    if (l.kind === "col") return api("GET", "col", l.path).then(function (r) { l.cb(colSnap(r)); }).catch(function () {});
    return getDoc(l.path).then(function (s) { l.cb(s); }).catch(function () {});
  }
  function refresh(path) {
    listeners.forEach(function (l) { if (!path || l.path === path || path.indexOf(l.path + "/") === 0) fire(l); });
  }
  setInterval(function () { if (document.visibilityState === "visible") refresh(); }, 60000);
  document.addEventListener("visibilitychange", function () { if (document.visibilityState === "visible") refresh(); });

  function getDoc(path) {
    if (SKIP.test(path)) return Promise.resolve(docSnap(path.split("/").pop(), { exists: false }));
    if (STATIC[path]) return fetch(STATIC[path], { credentials: "same-origin", cache: "no-store" })
      .then(function (r) { return r.ok ? r.json().then(function (d) { return docSnap(path, { exists: true, data: d }); }) : docSnap(path, { exists: false }); })
      .catch(function () { return docSnap(path, { exists: false }); });
    return api("GET", "doc", path).then(function (r) { return docSnap(path.split("/").pop(), r); });
  }
  function docRef(path) {
    return {
      id: path.split("/").pop(),
      get: function () { return getDoc(path); },
      set: function (data) { return api("PUT", "doc", path, data).then(function () { refresh(path.split("/").slice(0, -1).join("/")); refresh(path); }); },
      update: function (data) { var self = this; return getDoc(path).then(function (s) { return self.set(Object.assign({}, s.exists ? s.data() : {}, data)); }); },
      delete: function () { return api("DELETE", "doc", path).then(function () { refresh(path.split("/").slice(0, -1).join("/")); }); },
      onSnapshot: function (cb, err) { var l = { kind: "doc", path: path, cb: cb }; listeners.push(l); fire(l); return function () { listeners.splice(listeners.indexOf(l), 1); }; }
    };
  }
  function colRef(path) {
    return {
      get: function () { return api("GET", "col", path).then(colSnap); },
      add: function (data) { return api("POST", "add", path, data).then(function (r) { refresh(path); return docRef(path + "/" + r.id); }); },
      doc: function (id) { return docRef(path + "/" + id); },
      onSnapshot: function (cb, err) { var l = { kind: "col", path: path, cb: cb }; listeners.push(l); fire(l); return function () { listeners.splice(listeners.indexOf(l), 1); }; }
    };
  }
  var db = Object.freeze({ collection: colRef, doc: docRef });

  // ---- who you are: a name you type once on this browser ----
  var nameReady = new Promise(function (resolve) {
    var nm = LS.get("hof_name");
    if (nm) { resolve(nm); api("PUT", "names", null, { name: nm }).catch(function () {}); return; }
    function ask() {
      var o = document.createElement("div");
      o.innerHTML = '<div style="position:fixed;inset:0;background:rgba(1,1,1,.45);display:grid;place-items:center;z-index:9999;font-family:inherit">' +
        '<form style="background:#F7F4EE;color:#010101;border-radius:20px;padding:28px;width:min(92vw,380px);display:grid;gap:12px;box-shadow:0 20px 60px rgba(0,0,0,.25)">' +
        '<h2 style="margin:0;font-size:22px">👋 What\'s your name?</h2>' +
        '<p style="margin:0;color:#555;font-size:15px">It shows next to your comments and breakdowns.</p>' +
        '<input name="n" required maxlength="60" placeholder="First and last name" style="font:inherit;font-size:16px;padding:12px 14px;border:1px solid #ccc;border-radius:12px">' +
        '<button style="font:inherit;font-size:16px;font-weight:600;padding:12px;border:0;border-radius:999px;background:#010101;color:#fff;cursor:pointer">Continue</button></form></div>';
      document.body.appendChild(o);
      var f = o.querySelector("form"); f.querySelector("input").focus();
      f.addEventListener("submit", function (e) {
        e.preventDefault(); var v = f.n.value.trim(); if (!v) return;
        LS.set("hof_name", v); api("PUT", "names", null, { name: v }).catch(function () {});
        o.remove(); resolve(v);
      });
    }
    if (document.body) ask(); else document.addEventListener("DOMContentLoaded", ask);
  });

  var user = Object.freeze({
    id: function () { return Promise.resolve(uid); },
    profiles: function (ids) {
      return nameReady.then(function () { return fetch("/api/names?ids=" + encodeURIComponent(ids.join(",")), { headers: H }); })
        .then(function (r) { return r.json(); })
        .then(function (m) { var out = {}; ids.forEach(function (i) { out[i] = { name: m[i] || (i === uid ? LS.get("hof_name") : "") || "" }; }); return out; });
    }
  });

  window.claude = Object.freeze({
    use: function (name) {
      if (name === "db") return Promise.resolve(db);
      if (name === "user") return Promise.resolve(user);
      return Promise.resolve(null);
    }
  });
})();
