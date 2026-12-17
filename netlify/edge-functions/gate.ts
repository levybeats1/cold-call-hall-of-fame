// Password gate for the whole site.
// SITE_PASSWORD  = the team password (required)
// ADMIN_PASSWORD = your own password for the Insights tab (required for Insights)
import type { Config, Context } from "https://edge.netlify.com";

const TEAM = "hof_team";
const ADMIN = "hof_admin";
const MONTH = 60 * 60 * 24 * 30;

async function token(kind: string, pw: string) {
  const d = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`hof:${kind}:${pw}`));
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

function page(title: string, action: string, error: boolean) {
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex"><title>${title}</title>
<style>
*{box-sizing:border-box}body{margin:0;min-height:100vh;display:grid;place-items:center;font-family:system-ui,-apple-system,"Segoe UI",sans-serif;background:linear-gradient(135deg,#0258D6,#A7A4E0 55%,#FF8D6D);color:#010101}
form{background:#F7F4EE;border-radius:20px;padding:32px;width:min(92vw,380px);display:grid;gap:14px;box-shadow:0 20px 60px rgba(0,0,0,.2)}
h1{margin:0;font-size:24px;letter-spacing:-.02em}p{margin:0;color:#555;font-size:15px}
input{font:inherit;font-size:16px;padding:12px 14px;border:1px solid #ccc;border-radius:12px;background:#fff}
button{font:inherit;font-size:16px;font-weight:600;padding:12px;border:0;border-radius:999px;background:#010101;color:#fff;cursor:pointer}
.err{color:#B3261E;font-weight:600}
</style></head><body>
<form method="post" action="${action}">
<h1>📞 Cold Call Hall of Fame</h1>
<p>${action === "/__admin" ? "Owner login for the Insights tab." : "Enter the team password to get in."}</p>
${error ? '<p class="err">That password isn\'t right. Try again.</p>' : ""}
<input type="password" name="password" placeholder="Password" autofocus required autocomplete="current-password">
<button type="submit">Let me in</button>
</form></body></html>`;
  return new Response(html, { status: error ? 401 : 200, headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" } });
}

function cookie(name: string, value: string, maxAge: number) {
  return `${name}=${value}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${maxAge}`;
}

export default async (req: Request, ctx: Context) => {
  const teamPw = Netlify.env.get("SITE_PASSWORD");
  const adminPw = Netlify.env.get("ADMIN_PASSWORD");
  if (!teamPw) return new Response("Set SITE_PASSWORD in Netlify: Site configuration > Environment variables, then redeploy.", { status: 500 });

  const url = new URL(req.url);
  const teamTok = await token("team", teamPw);
  const adminTok = adminPw ? await token("admin", adminPw) : null;
  const hasTeam = ctx.cookies.get(TEAM) === teamTok;
  const hasAdmin = !!adminTok && ctx.cookies.get(ADMIN) === adminTok;

  if (url.pathname === "/__login" && req.method === "POST") {
    const pw = String((await req.formData()).get("password") || "");
    if (pw === teamPw) return new Response(null, { status: 303, headers: { Location: "/", "Set-Cookie": cookie(TEAM, teamTok, MONTH) } });
    await new Promise((r) => setTimeout(r, 800));
    return page("Cold Call Hall of Fame", "/__login", true);
  }
  if (url.pathname === "/__admin") {
    if (req.method === "POST" && adminTok) {
      const pw = String((await req.formData()).get("password") || "");
      if (pw === adminPw) {
        const h = new Headers({ Location: "/#insights" });
        h.append("Set-Cookie", cookie(ADMIN, adminTok, MONTH));
        h.append("Set-Cookie", cookie(TEAM, teamTok, MONTH));
        return new Response(null, { status: 303, headers: h });
      }
      await new Promise((r) => setTimeout(r, 800));
      return page("Owner login", "/__admin", true);
    }
    return page("Owner login", "/__admin", false);
  }
  if (url.pathname === "/__logout") {
    const h = new Headers({ Location: "/" });
    h.append("Set-Cookie", cookie(TEAM, "", 0));
    h.append("Set-Cookie", cookie(ADMIN, "", 0));
    return new Response(null, { status: 303, headers: h });
  }

  // Owner-only files (Nooks stats for Insights)
  if (url.pathname.startsWith("/private/")) {
    if (!hasAdmin) return new Response("Not found", { status: 404 });
    return ctx.next();
  }
  if (hasTeam || hasAdmin) return ctx.next();
  if (url.pathname.startsWith("/api/")) return new Response(JSON.stringify({ error: "login" }), { status: 401, headers: { "content-type": "application/json" } });
  return page("Cold Call Hall of Fame", "/__login", false);
};

export const config: Config = { path: "/*" };
