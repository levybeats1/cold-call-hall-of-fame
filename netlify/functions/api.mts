// Small shared-data API for the Hall of Fame: comments, breakdowns, plays, likes,
// saved items, cached transcripts and usage analytics. Data lives in Netlify Blobs.
import { getStore } from "@netlify/blobs";
import type { Config, Context } from "@netlify/functions";

export const config: Config = { path: "/api/*" };

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", "cache-control": "no-store" } });

async function sha(s: string) {
  const d = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s));
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

const UID = /^u_[a-z0-9]{8,32}$/;
const SAFE = /^[A-Za-z0-9_.@:-]{1,120}$/;

type Who = { uid: string | null; admin: boolean };

function segs(p: string) {
  const s = p.split("/").filter(Boolean);
  return s.every((x) => SAFE.test(x)) ? s : null;
}

// ---- access rules -------------------------------------------------------
function canReadCol(c: string[], w: Who) {
  const [a, b, x, d] = c;
  if (a === "usage") return w.admin || (c.length === 3 && b === w.uid && x === "days");
  if (a === "stats") return w.admin;
  if (a === "data") return a === "data" && b === "users" && x === w.uid && c.length === 3 && !d;
  if (a === "feed" || a === "config") return false;
  return c.length === 1 && ["comments", "breakdowns", "plays", "fire", "transcripts"].includes(a);
}
function canWriteDoc(c: string[], id: string, w: Who) {
  if (!w.uid) return false;
  const [a, b, x] = c;
  if (c.length === 1 && ["comments", "breakdowns", "transcripts"].includes(a)) return true;
  if (c.length === 1 && (a === "plays" || a === "fire")) return id.endsWith("__" + w.uid);
  if (c.length === 1 && a === "usage") return id === w.uid;
  if (c.length === 3 && a === "usage" && b === w.uid && x === "days") return true;
  if (c.length === 3 && a === "data" && b === "users" && x === w.uid) return true;
  return false;
}

// ---- storage: one blob per collection, {docId: data} --------------------
const store = () => getStore({ name: "hof", consistency: "strong" });
const key = (c: string[]) => "c_" + c.join("~");

async function readCol(c: string[]): Promise<Record<string, any>> {
  return ((await store().get(key(c), { type: "json" })) as Record<string, any>) || {};
}
async function mutate(c: string[], fn: (m: Record<string, any>) => Record<string, any> | null) {
  const s = store();
  for (let i = 0; i < 6; i++) {
    const cur = await s.getWithMetadata(key(c), { type: "json" });
    const m = ((cur?.data as Record<string, any>) || {}) as Record<string, any>;
    const next = fn({ ...m });
    if (next === null) return false;
    const res = cur ? await s.setJSON(key(c), next, { onlyIfMatch: cur.etag }) : await s.setJSON(key(c), next, { onlyIfNew: true });
    if (res.modified) return true;
    await new Promise((r) => setTimeout(r, 60 + Math.random() * 120));
  }
  throw new Error("busy");
}

const clip = (v: unknown, n: number) => (typeof v === "string" ? v.slice(0, n) : v);
function clean(c: string[], data: any) {
  if (typeof data !== "object" || !data || Array.isArray(data)) return null;
  const s = JSON.stringify(data);
  const limit = c[0] === "transcripts" ? 200_000 : c[0] === "usage" ? 60_000 : 8_000;
  if (s.length > limit) return null;
  if (c[0] === "comments") return { callId: clip(data.callId, 80), uid: data.uid, text: clip(data.text, 1000), at: clip(data.at, 40) };
  if (c[0] === "breakdowns") return { callId: clip(data.callId, 80), uid: data.uid, w: clip(data.w, 600), o: clip(data.o, 600), s: clip(data.s, 600), at: clip(data.at, 40) };
  return data;
}

async function names(): Promise<Record<string, string>> {
  return ((await store().get("names", { type: "json" })) as Record<string, string>) || {};
}

async function notifySlack(kind: "comment" | "breakdown", d: any, req: Request) {
  const hook = process.env.SLACK_WEBHOOK_URL;
  if (!hook) return;
  const who = (await names())[d.uid] || "Someone";
  const id = String(d.callId || "");
  const k = /^(em|es|ac|ar)-/.test(id) ? id : "call-" + id.slice(0, 8);
  const site = process.env.URL || new URL(req.url).origin;
  const text =
    kind === "comment"
      ? `💬 *${who}* commented on a call: "${String(d.text).slice(0, 300)}"\n<${site}/#${k}|Open it in the Hall of Fame>`
      : `✍️ *${who}* added a breakdown to a call.\n<${site}/#${k}|Read it in the Hall of Fame>`;
  try { await fetch(hook, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ text }) }); } catch {}
}

export default async (req: Request, ctx: Context) => {
  const url = new URL(req.url);
  const route = url.pathname.replace(/^\/api\//, "");
  const hdr = req.headers.get("x-hof-uid") || "";
  const adminPw = process.env.ADMIN_PASSWORD;
  const who: Who = {
    uid: UID.test(hdr) ? hdr : null,
    admin: !!adminPw && ctx.cookies.get("hof_admin") === (await sha(`hof:admin:${adminPw}`)),
  };

  try {
    if (route === "me") return json({ admin: who.admin });

    if (route === "names") {
      if (req.method === "PUT") {
        if (!who.uid) return json({ error: "uid" }, 400);
        const body = await req.json().catch(() => ({}));
        const name = String(body.name || "").trim().slice(0, 60);
        if (!name) return json({ error: "name" }, 400);
        const s = store();
        for (let i = 0; i < 6; i++) {
          const cur = await s.getWithMetadata("names", { type: "json" });
          const m = { ...((cur?.data as any) || {}), [who.uid]: name };
          const r = cur ? await s.setJSON("names", m, { onlyIfMatch: cur.etag }) : await s.setJSON("names", m, { onlyIfNew: true });
          if (r.modified) return json({ ok: true });
        }
        return json({ error: "busy" }, 503);
      }
      const all = await names();
      const ids = (url.searchParams.get("ids") || "").split(",").filter(Boolean);
      return json(Object.fromEntries(ids.map((i) => [i, all[i] || ""])));
    }

    const p = url.searchParams.get("p") || "";
    const s = segs(p);
    if (!s) return json({ error: "path" }, 400);

    if (route === "col" && req.method === "GET") {
      if (!canReadCol(s, who)) return json({ docs: [] });
      const m = await readCol(s);
      return json({ docs: Object.entries(m).map(([id, data]) => ({ id, data })) });
    }

    if (route === "add" && req.method === "POST") {
      const id = crypto.randomUUID().replace(/-/g, "").slice(0, 20);
      if (!canWriteDoc(s, id, who)) return json({ error: "denied" }, 403);
      const data = clean(s, await req.json().catch(() => null));
      if (!data) return json({ error: "bad data" }, 400);
      if ("uid" in data) data.uid = who.uid;
      await mutate(s, (m) => ({ ...m, [id]: data }));
      if (s[0] === "comments" || s[0] === "breakdowns") await notifySlack(s[0] === "comments" ? "comment" : "breakdown", data, req);
      return json({ id });
    }

    if (route === "doc") {
      if (s.length < 2) return json({ error: "path" }, 400);
      const c = s.slice(0, -1), id = s[s.length - 1];
      if (req.method === "GET") {
        const own = c.length === 1 && c[0] === "usage" && id === who.uid;
        if (!own && !canReadCol(c, who)) return json({ exists: false });
        const m = await readCol(c);
        return json(id in m ? { exists: true, data: m[id] } : { exists: false });
      }
      if (!canWriteDoc(c, id, who)) return json({ error: "denied" }, 403);
      if (req.method === "PUT") {
        const data = clean(c, await req.json().catch(() => null));
        if (!data) return json({ error: "bad data" }, 400);
        if ((c[0] === "comments" || c[0] === "breakdowns") && "uid" in data) data.uid = who.uid;
        const ok = await mutate(c, (m) => {
          if ((c[0] === "comments" || c[0] === "breakdowns") && m[id] && m[id].uid !== who.uid && !who.admin) return null;
          return { ...m, [id]: data };
        });
        return ok ? json({ ok: true }) : json({ error: "denied" }, 403);
      }
      if (req.method === "DELETE") {
        const ok = await mutate(c, (m) => {
          if (!(id in m)) return m;
          if ((c[0] === "comments" || c[0] === "breakdowns") && m[id].uid !== who.uid && !who.admin) return null;
          delete m[id];
          return m;
        });
        return ok ? json({ ok: true }) : json({ error: "denied" }, 403);
      }
    }
    return json({ error: "not found" }, 404);
  } catch (e) {
    return json({ error: "server" }, 500);
  }
};
