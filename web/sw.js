// Minimal offline shell: the app files load without network. (Data sync for collections comes in a later step.)
const V = "shell-v172";
const FILES = ["./", "index.html", "app.js", "voucher.js", "voucher-dos.js", "years.js", "journal.js", "picker.js", "reports.js", "loanreports.js", "opening.js", "loans.js", "rate.js", "collections.js", "display.js", "import.js", "importloans.js", "dashboard.js", "calendar.js", "bankimport.js", "bankbooks.js", "pdfstatement.js", "workspaces.js", "logins.js", "ledgeredit.js", "layout.js", "datebox.js", "leave.js", "calc.js", "coa.js", "activity.js", "pwbox.js", "bills.js", "stmtread.js", "stmtanalyse.js", "stmtanalyser.js", "styles.css", "config.js", "amtwords.js", "icon.svg", "icon-192.png", "icon-512.png", "icon-maskable-512.png", "apple-touch-icon.png", "manifest.webmanifest"];
self.addEventListener("install", e => { e.waitUntil(caches.open(V).then(c => c.addAll(FILES)).then(() => self.skipWaiting())); });
self.addEventListener("activate", e => { e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== V).map(k => caches.delete(k)))).then(() => self.clients.claim())); });
self.addEventListener("fetch", e => {
  const u = new URL(e.request.url);
  if (e.request.method !== "GET" || u.origin !== location.origin) return;   // never cache API calls
  // the network first, asking the server again each time (no-cache: never an old copy from the browser's own store); offline: the saved copy
  const req = e.request.mode === "navigate" ? new Request(e.request.url, { cache: "no-cache", credentials: "same-origin" }) : new Request(e.request, { cache: "no-cache" });
  e.respondWith(fetch(req).then(r => { const c = r.clone(); caches.open(V).then(x => x.put(e.request, c)); return r; }).catch(() => caches.match(e.request)));
});
