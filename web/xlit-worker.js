// TAMIL HELPER (owner: "do deep research in translating it in real; it looks not working as expected"; chose "Offline AI
// model"): English-spelt names -> Tamil letters by AI4Bharat's IndicXlit model (MIT licence, web/xlit/LICENSE.txt), run IN
// THE BROWSER with ONNX Runtime Web (WASM, one thread). No name leaves the device. The two model files (int8, about 14.5 MB)
// and the runtime (about 12 MB, from cdn.jsdelivr.net, version pinned) are fetched ONCE and kept in the cache "xlit-1" (sw.js leaves it alone), so later uses
// and offline use need no download. Messages: {id, words:[...]} -> {id, out: {word: [up to 4 Tamil spellings, best first]}};
// {type: "status", text} while getting ready; {id, error} when it cannot run (the app then uses its own rules).
"use strict";
const ORT = "https://cdn.jsdelivr.net/npm/onnxruntime-web@1.20.1/dist/";
const CACHE = "xlit-1", EOS = 2, UNK = 3, BEAM = 4, MAXLEN = 40;
let ort, enc, dec, src, tgt, allow, ready;

async function cached(url) {   // the file from the cache "xlit-1", else from the network (then kept)
  let c = null; try { c = await caches.open(CACHE); } catch (e) {}
  const hit = c && await c.match(url);
  if (hit) return hit;
  const r = await fetch(url, { cache: "no-cache" });
  if (!r.ok) throw new Error(url + ": " + r.status);
  if (c) try { await c.put(url, r.clone()); } catch (e) {}
  return r;
}
function init() {
  return ready ||= (async () => {
    const fresh = !(await caches.has(CACHE).catch(() => false));
    if (fresh) postMessage({ type: "status", text: "getting ready (one-time download, about 26 MB)" });
    // the pinned runtime (one file with its loader) and its engine, kept in the cache so they also start offline
    // (read from the cache it has no address of its own, so its own address is written in: "import.meta.url" -> the CDN file)
    const js = (await (await cached(ORT + "ort.bundle.min.mjs")).text()).replaceAll("import.meta.url", JSON.stringify(ORT + "ort.bundle.min.mjs"));
    const url = URL.createObjectURL(new Blob([js], { type: "text/javascript" }));
    ort = await import(url);
    URL.revokeObjectURL(url);
    ort.env.wasm.numThreads = 1; ort.env.wasm.proxy = false; ort.env.logLevel = "error";
    ort.env.wasm.wasmBinary = await (await cached(ORT + "ort-wasm-simd-threaded.wasm")).arrayBuffer();
    const base = new URL("xlit/", self.location.href).href;
    const [sv, tv, eb, db] = await Promise.all([
      cached(base + "src.json").then(r => r.json()), cached(base + "tgt.json").then(r => r.json()),
      cached(base + "enc8.onnx").then(r => r.arrayBuffer()), cached(base + "dec8.onnx").then(r => r.arrayBuffer())]);
    src = new Map(sv.map((c, i) => [c, i])); tgt = tv;
    // only Tamil letters (and the end mark) may be written: the model knows 21 scripts
    allow = new Float32Array(tv.length).fill(-1e9);
    tv.forEach((c, i) => { if (c && [...c].every(ch => ch >= "\u0B80" && ch <= "\u0BFF")) allow[i] = 0; });
    allow[EOS] = 0;
    const o = { executionProviders: ["wasm"], graphOptimizationLevel: "all" };
    enc = await ort.InferenceSession.create(new Uint8Array(eb), o);
    dec = await ort.InferenceSession.create(new Uint8Array(db), o);
    if (fresh) postMessage({ type: "status", text: "" });
  })();
}
const big = a => BigInt64Array.from(a, BigInt);
// beam search: the 4 best spellings, scored by the average log-probability per letter
async function one(word) {
  const s = [src.get("__ta__"), ...Array.from(word, c => src.get(c) ?? UNK), EOS];
  const eo = await enc.run({ src_tokens: new ort.Tensor("int64", big(s), [1, s.length]) });
  const E = eo.encoder_out, M = eo.encoder_padding_mask, L = E.dims[0], H = E.dims[2], V = tgt.length;
  let beams = [{ t: [EOS], s: 0 }]; const done = [];
  for (let step = 0; step < MAXLEN && beams.length; step++) {
    const n = beams.length, rep = new Float32Array(L * n * H), mask = new Uint8Array(n * L);
    for (let p = 0; p < L; p++) for (let b = 0; b < n; b++) rep.set(E.data.subarray(p * H, p * H + H), (p * n + b) * H);
    for (let b = 0; b < n; b++) mask.set(M.data, b * L);
    const out = await dec.run({ prev_output_tokens: new ort.Tensor("int64", big(beams.flatMap(b => b.t)), [n, step + 1]),
      encoder_out: new ort.Tensor("float32", rep, [L, n, H]), encoder_padding_mask: new ort.Tensor("bool", mask, [n, L]) });
    const lg = out.logits.data, cand = [];
    for (let b = 0; b < n; b++) {
      const off = (b * (step + 1) + step) * V, row = new Float32Array(V);
      let mx = -Infinity; for (let k = 0; k < V; k++) { row[k] = lg[off + k] + allow[k]; if (step === 0 && k === EOS) row[k] = -1e9; if (row[k] > mx) mx = row[k]; }
      let sum = 0; for (let k = 0; k < V; k++) sum += Math.exp(row[k] - mx);
      const norm = mx + Math.log(sum), top = [];
      for (let k = 0; k < V; k++) { const v = row[k] - norm; if (top.length < BEAM * 2 || v > top[top.length - 1].v) { top.push({ k, v }); top.sort((x, y) => y.v - x.v); if (top.length > BEAM * 2) top.pop(); } }
      for (const { k, v } of top) cand.push({ s: beams[b].s + v, b, k });
    }
    cand.sort((x, y) => y.s - x.s); const nb = [];
    for (const c of cand) {
      const t = [...beams[c.b].t, c.k];
      if (c.k === EOS) done.push({ t: t.slice(1, -1), s: c.s / (t.length - 1) }); else nb.push({ t, s: c.s });
      if (nb.length >= BEAM) break;
    }
    beams = nb;
    if (done.length >= BEAM) break;
  }
  done.sort((x, y) => y.s - x.s);
  const all = [...new Set(done.map(d => d.t.map(i => tgt[i]).join("").normalize("NFC")).filter(Boolean))];
  // leave out the best spelling with an ending added ("சரவணனின்" = "of Saravanan"): not a name
  const stem = all.length ? all[0].replace(/\u0BCD$/, "") : "";   // (without its last pulli: ன் + இன் is written னின்)
  return all.filter((c, i) => i === 0 || !(c.startsWith(stem) && c.length > all[0].length)).slice(0, BEAM);
}
let queue = Promise.resolve();
self.onmessage = ({ data }) => {
  queue = queue.then(async () => {
    try {
      await init();
      const out = {};
      for (const w of data.words || []) if (/^[a-z]{2,40}$/.test(w)) out[w] = await one(w);
      postMessage({ id: data.id, out });
    } catch (e) { ready = null; postMessage({ id: data.id, error: String(e && e.message || e) }); }
  });
};
