# Cold Call Hall of Fame (team site)

Password-protected team site. Comments, likes, saves, breakdowns and usage stats
are stored by Netlify (Netlify Blobs). Call data updates hourly from Nooks.

## Settings in Netlify (Site configuration → Environment variables)
| Name | What it is |
|---|---|
| `SITE_PASSWORD` | The team password everyone uses to get in. Required. |
| `ADMIN_PASSWORD` | Your own password for the 📊 Insights tab. Log in at `/__admin`. |
| `SLACK_WEBHOOK_URL` | Optional. A Slack incoming-webhook URL; new comments and breakdowns post there. |

After adding or changing a variable: Deploys → Trigger deploy → Deploy site.

## Handy links
- `/__admin` Owner login (shows the Insights tab)
- `/__logout` Log out on this browser

## Files
- `site/` the page (`index.html`, `shim.js`, data files, audio)
- `site/private/` owner-only files (Insights stats); blocked unless logged in at `/__admin`
- `netlify/edge-functions/gate.ts` the password screen
- `netlify/functions/api.mts` comments, likes, saves, breakdowns, usage
