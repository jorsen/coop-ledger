# Self-hosting Feeds Ledger on a Windows PC (no Vercel)

**Public address: https://feeds-ledger.pages.dev**

## Install on any PC

1. Download **[Feeds Ledger Setup.exe](https://github.com/jorsen/coop-ledger/raw/main/Feeds%20Ledger%20Setup.exe)** and double-click it.
   - Windows may show "Windows protected your PC": click **More info → Run anyway** (the setup isn't code-signed).
   - Or: download the repo (ZIP or `git clone`) and double-click **`install.bat`**.
2. Click **Yes** on the administrator prompt. A setup window opens: pick **Member PC** or **Host PC**, enter the settings, then **Install** and watch the progress.
3. What it asks:
   - **Passphrase**: unlocks the shared settings (`.env.enc`: database, Discord webhook, host key). Ask the admin; it's shared privately. (No `.env.enc` in the repo? Setup asks for the `DATABASE_URL` and the host key instead.)
   - **Make this PC the HOST?** Yes = this PC serves https://feeds-ledger.pages.dev. **No Cloudflare login needed**: the host key from `.env.enc` is enough.
   - **Keep this PC awake?** Yes for the host.

Setup installs Node.js and Git if missing, downloads the app to `%USERPROFILE%\Feeds Ledger`, builds it, and runs it in the background. It starts with Windows (no sign-in needed) and restarts itself if it crashes. A **Feeds Ledger** shortcut is put on the desktop.

- Local: http://localhost:3100 (3000 and 3001 are used by Capital Records and Sovereign)
- Logs: `logs\server.log`, `logs\tunnel.log`, `logs\cron.log`; setup log: `%TEMP%\feeds-ledger-setup.log`
- **Update:** run Setup again (it pulls the latest code from GitHub and rebuilds)
- **Remove:** `uninstall.bat`

Only **one** PC should be the host. If two are, the one that started most recently is the one people reach.

## For the admin

- **Shared settings.** After changing `.env` (database or Discord webhook), run `node installer/env-secret.js encrypt`, pick a 12+ character passphrase, commit `.env.enc`, and send the passphrase privately. The repo is public: never commit `.env` itself.
- **Setup.exe.** After changing [installer/setup.ps1](installer/setup.ps1) or [installer/Launcher.cs](installer/Launcher.cs), run `installer\build-launcher.bat` and commit `Feeds Ledger Setup.exe`. The .exe always runs the newest `setup.ps1` from GitHub, so a rebuild is only needed for its built-in offline copy.

## How the public address works

```
phone / any network
   → https://feeds-ledger.pages.dev      (free Cloudflare Pages, never changes)
   → https://<random>.trycloudflare.com  (free Quick Tunnel, changes on restart)
   → http://127.0.0.1:3100               (the app on the host PC)
```

- [cloudflare/functions/[[path]].js](cloudflare/functions/[[path]].js) forwards every request to the tunnel link stored in a Cloudflare KV store (key `url`). When the host is off, visitors see an "offline" page that rechecks every 30 seconds.
- [installer/quick-tunnel.ps1](installer/quick-tunnel.ps1) runs the tunnel on the host and reports each new link to `POST /__host/link` on the public address, signed with the host key (`LINK_SECRET`). The function only accepts `*.trycloudflare.com` links, so even a leaked key can't point the address at another site. The link is also kept in `logs\public-url.txt`.
- The Pages project is connected to this GitHub repo, so every push to `main` redeploys `cloudflare/` on its own. No command-line tools are needed (see below).

### Cloudflare Pages setup (admin, once, in the browser)

All on [dash.cloudflare.com](https://dash.cloudflare.com) → **Workers & Pages**:

1. **Host key.** On your PC run `node installer/env-secret.js host-key`. It shows `LINK_SECRET` (it makes one in `.env` if there isn't one). Then run `node installer/env-secret.js encrypt` and commit `.env.enc`.
2. **Project.** *Create → Pages → Connect to Git*. Pick `jorsen/coop-ledger`, name it **`feeds-ledger`**, production branch `main`, framework preset *None*, build command empty, **root directory `cloudflare`**, build output directory `public`.
   - If an older `feeds-ledger` project that was uploaded directly (not from Git) exists, delete it first (*Settings → Delete project*). Otherwise the name isn't free. The KV store and its link are kept.
3. **KV store.** *Settings → Bindings → Add → KV namespace*. Variable name **`LINKS`**, namespace `feeds-ledger-links` (create it under *Storage & Databases → KV* if it's missing).
4. **Secret.** *Settings → Variables and Secrets → Add*, type *Secret*, name **`LINK_SECRET`**, value from step 1 (Production).
5. **Deploy.** *Deployments → Retry deployment* (or push a commit) so the binding and secret take effect. https://feeds-ledger.pages.dev shows the "offline" page until the host reports its link.

To change the host key: put a new `LINK_SECRET` in `.env`, update the secret in step 4 and redeploy (step 5), re-encrypt `.env.enc`, then re-run Setup on the host.

No port forwarding is needed: the PC connects *out* to Cloudflare, so it works behind any router or ISP (including CGNAT).

## Notes

- The database stays on Neon, so every PC (and Vercel, if still running) shares the same data.
- The weekly Discord reminder runs from Windows Task Scheduler on the host PC only (task *CoopLedger Weekly Reminder*), Mondays at 12:00 UTC.
- Sign in through https://feeds-ledger.pages.dev or `http://localhost:3100`. Login cookies are HTTPS-only in production, so a plain `http://192.168.x.x` address won't keep you signed in.
