// Offline shell: the app files (and the database library from the CDN) load without network; My collections works offline (agentcoll.js).
const V = "shell-v559";
const FILES = ["./", "index.html", "app.js", "tanglish.js", "tamilnames.js", "npawo.js", "thisweek.js", "loannote.js", "loangroups.js", "version.js", "voucher.js", "voucher-dos.js", "years.js", "journal.js", "picker.js", "rail.js", "topbar.js", "tamil.js", "xlit-worker.js", "lang.js", "reports.js", "commonreports.js", "loanreports.js", "opening.js", "loans.js", "rate.js", "collections.js", "agentcoll.js", "display.js", "import.js", "importloans.js", "dashboard.js", "phonedash.js", "calendar.js", "bankimport.js", "bankbooks.js", "pdfstatement.js", "workspaces.js", "logins.js", "ledgeredit.js", "layout.js", "datebox.js", "leave.js", "calc.js", "coa.js", "activity.js", "recent.js", "duesrecon.js", "chqfill.js", "dueslist.js", "loanpop.js", "followup.js", "pwbox.js", "bills.js", "stmtread.js", "stmtanalyse.js", "stmtanalyser.js", "styles.css", "config.js", "amtwords.js", "popup.js", "grid.js", "print.js", "excel.js", "pickcols.js", "repswitch.js", "loancounts.js", "rows.js", "backup.js", "icon.svg", "icon-192.png", "icon-512.png", "icon-maskable-512.png", "apple-touch-icon.png", "manifest.webmanifest"];
self.addEventListener("install", e => { e.waitUntil(caches.open(V).then(c => c.addAll(FILES)).then(() => self.skipWaiting())); });
self.addEventListener("activate", e => { e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== V && !k.startsWith("xlit-")).map(k => caches.delete(k)))).then(() => self.clients.claim())); });
// SAFE FETCH (owner saw "This site can't be reached / ERR_FAILED" on app.finyxbooks.com): a page request must never end in an
// empty answer. A redirected answer is re-made as a plain one (a browser refuses a redirected answer to a page request),
// only good same-site answers are saved, and with no network the saved copy of the page, else index.html, else a short
// "No connection" page is shown.
const OFFLINE = "<!doctype html><meta charset=utf-8><meta name=viewport content='width=device-width'><title>FINyx Books</title>" +
  "<body style='font-family:system-ui,sans-serif;padding:32px;max-width:520px'><h2>No connection</h2>" +
  "<p>FINyx Books could not reach the internet. Check the Wi-Fi or mobile data, then <a href='./'>try again</a>.</p></body>";
self.addEventListener("fetch", e => {
  const u = new URL(e.request.url);
  // OFFLINE START (owner: "Offline phone entry"): the database library comes from the CDN as ES modules (".../+esm");
  // keep a copy of each, so the app starts with no signal (network first, the copy only when there is none)
  if (e.request.method === "GET" && u.hostname === "cdn.jsdelivr.net" && /\/\+esm$/.test(u.pathname)) {
    e.respondWith(fetch(e.request).then(r => { if (r.ok) { const c = r.clone(); caches.open(V).then(x => x.put(e.request, c)).catch(() => {}); } return r; })
      .catch(async () => (await caches.match(e.request)) || Response.error()));
    return;
  }
  if (e.request.method !== "GET" || u.origin !== location.origin) return;   // never cache API calls
  if (u.pathname.includes("/xlit/")) return;   // the Tamil model keeps its own cache "xlit-1" (xlit-worker.js), kept across updates
  const nav = e.request.mode === "navigate";
  // the network first, asking the server again each time (no-cache: never an old copy from the browser's own store); offline: the saved copy
  const req = nav ? new Request(e.request.url, { cache: "no-cache", credentials: "same-origin" }) : new Request(e.request, { cache: "no-cache" });
  e.respondWith((async () => {
    try {
      let r = await fetch(req);
      if (nav && r.redirected) r = new Response(await r.blob(), { status: r.status, statusText: r.statusText, headers: r.headers });
      if (r.ok && (r.type === "basic" || r.type === "default")) { const c = r.clone(); caches.open(V).then(x => x.put(e.request, c)).catch(() => {}); }
      return r;
    } catch (err) {
      const m = await caches.match(e.request) || (nav && (await caches.match("./") || await caches.match("index.html")));
      if (m) return m.redirected ? new Response(await m.blob(), { status: m.status, statusText: m.statusText, headers: m.headers }) : m;   // (the server sends /index.html on to /)
      return nav ? new Response(OFFLINE, { status: 503, headers: { "Content-Type": "text/html; charset=utf-8" } }) : Response.error();
    }
  })());
});
