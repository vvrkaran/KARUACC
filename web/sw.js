// Minimal offline shell: the app files load without network. (Data sync for collections comes in a later step.)
const V = "shell-v244";
const FILES = ["./", "index.html", "app.js", "voucher.js", "voucher-dos.js", "years.js", "journal.js", "picker.js", "rail.js", "tamil.js", "lang.js", "reports.js", "commonreports.js", "loanreports.js", "opening.js", "loans.js", "rate.js", "collections.js", "display.js", "import.js", "importloans.js", "dashboard.js", "calendar.js", "bankimport.js", "bankbooks.js", "pdfstatement.js", "workspaces.js", "logins.js", "ledgeredit.js", "layout.js", "datebox.js", "leave.js", "calc.js", "coa.js", "activity.js", "recent.js", "pwbox.js", "bills.js", "stmtread.js", "stmtanalyse.js", "stmtanalyser.js", "styles.css", "config.js", "amtwords.js", "popup.js", "grid.js", "print.js", "icon.svg", "icon-192.png", "icon-512.png", "icon-maskable-512.png", "apple-touch-icon.png", "manifest.webmanifest"];
const FILES = ["./", "index.html", "app.js", "voucher.js", "voucher-dos.js", "years.js", "journal.js", "picker.js", "rail.js", "tamil.js", "lang.js", "reports.js", "commonreports.js", "loanreports.js", "opening.js", "loans.js", "rate.js", "collections.js", "agentcoll.js", "display.js", "import.js", "importloans.js", "dashboard.js", "calendar.js", "bankimport.js", "bankbooks.js", "pdfstatement.js", "workspaces.js", "logins.js", "ledgeredit.js", "layout.js", "datebox.js", "leave.js", "calc.js", "coa.js", "activity.js", "recent.js", "pwbox.js", "bills.js", "stmtread.js", "stmtanalyse.js", "stmtanalyser.js", "styles.css", "config.js", "amtwords.js", "popup.js", "grid.js", "print.js", "icon.svg", "icon-192.png", "icon-512.png", "icon-maskable-512.png", "apple-touch-icon.png", "manifest.webmanifest"];
self.addEventListener("install", e => { e.waitUntil(caches.open(V).then(c => c.addAll(FILES)).then(() => self.skipWaiting())); });
self.addEventListener("activate", e => { e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== V).map(k => caches.delete(k)))).then(() => self.clients.claim())); });
// SAFE FETCH (owner saw "This site can't be reached / ERR_FAILED" on app.finyxbooks.com): a page request must never end in an
// empty answer. A redirected answer is re-made as a plain one (a browser refuses a redirected answer to a page request),
// only good same-site answers are saved, and with no network the saved copy of the page, else index.html, else a short
// "No connection" page is shown.
const OFFLINE = "<!doctype html><meta charset=utf-8><meta name=viewport content='width=device-width'><title>FINyx Books</title>" +
  "<body style='font-family:system-ui,sans-serif;padding:32px;max-width:520px'><h2>No connection</h2>" +
  "<p>FINyx Books could not reach the internet. Check the Wi-Fi or mobile data, then <a href='./'>try again</a>.</p></body>";
self.addEventListener("fetch", e => {
  const u = new URL(e.request.url);
  if (e.request.method !== "GET" || u.origin !== location.origin) return;   // never cache API calls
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
