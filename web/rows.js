// WHOLE ROWS ONLY (owner, the customer pop-up: "is it difficult to adjust full rows? top and bottom show part" and "maintain
// this in all reports / search boxes"): every scrolling list box (pick pop-ups, grids, report tables) is cut a few pixels
// shorter so it ends on a row's edge, and its scroll stops on a row's top edge (CSS .wr-on: scroll snap, the headings and a
// sticky total line kept clear). Runs after anything is drawn (one observer for the whole page, at most once a frame) and on
// resize. A box that does not scroll, or shows under 3 rows, is left alone. The box's own max-height (set by a screen) is
// kept as the base: the cut is taken from it, and given back before measuring again.
const BOXES = ".mp-wrap, .gd-box, .lr-wrap, .rc-wrap, .act-wrap, .cm-wrap";

function fit(b) {
  const t = b.querySelector(":scope > table"); if (!t) return;
  // undo our last cut (unless the screen set a new max-height since)
  if (b.dataset.wrSet != null) { if (b.style.maxHeight === b.dataset.wrSet) b.style.maxHeight = b.dataset.wrPrev || ""; delete b.dataset.wrSet; delete b.dataset.wrPrev; }
  b.classList.remove("wr-on");
  const tb = t.tBodies[0], rows = tb ? tb.rows : null;
  if (!rows || rows.length < 4 || b.scrollHeight <= b.clientHeight + 1) return;
  const z = parseFloat(getComputedStyle(document.body).zoom) || 1, br = b.getBoundingClientRect();
  if (!(b.clientHeight > 0)) return;
  const sticky = el => el && getComputedStyle(el.rows[0] && el.rows[0].cells[0] || el).position === "sticky";
  const hd = t.tHead && sticky(t.tHead) ? t.tHead.getBoundingClientRect().height : 0;
  const ft = t.tFoot && sticky(t.tFoot) ? t.tFoot.getBoundingClientRect().height : 0;
  // the rows' window in screen pixels, from the box's exact height (clientHeight is rounded): less its borders, a sideways
  // scroll bar, the headings and a sticky total line
  const cs = getComputedStyle(b), bt = parseFloat(cs.borderTopWidth) || 0, bb = parseFloat(cs.borderBottomWidth) || 0;
  const sb = Math.max(0, b.offsetHeight - b.clientHeight - bt - bb);
  const room = br.height - (bt + bb + sb) * z - hd - ft;
  const top0 = rows[0].getBoundingClientRect().top;
  let used = 0, n = 0;
  for (const r of rows) { const bt = r.getBoundingClientRect().bottom - top0; if (bt > room + 0.1) break; used = bt; n++; }
  if (n < 3) return;
  const cut = room - used;
  b.style.setProperty("--wr-hd", hd / z + "px"); b.style.setProperty("--wr-ft", ft / z + "px");
  b.classList.add("wr-on");
  if (cut < 0.5) return;
  const prev = b.style.maxHeight, now = (br.height - cut) / z + "px";
  b.dataset.wrPrev = prev; b.style.maxHeight = now; b.dataset.wrSet = b.style.maxHeight;
}

let raf = 0;
export function wholeRows() { if (raf) return; raf = requestAnimationFrame(() => { raf = 0; document.querySelectorAll(BOXES).forEach(b => { try { fit(b); } catch (e) { /* a box gone */ } }); }); }

if (typeof window !== "undefined" && !window.__wholeRows) {
  window.__wholeRows = true;
  new MutationObserver(ms => { for (const m of ms) if (m.addedNodes.length || m.removedNodes.length) { wholeRows(); return; } })
    .observe(document.body, { childList: true, subtree: true });
  let t = 0; window.addEventListener("resize", () => { clearTimeout(t); t = setTimeout(wholeRows, 160); });
}
