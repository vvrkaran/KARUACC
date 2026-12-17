// Bills (photo or PDF) of Cash / Bank book lines: kept in the PRIVATE storage bucket "bills" as "<company id>/<file>".
// Used by the Reconciliation screen (web/ledgeredit.js); the Cash / Bank book (web/voucher.js) has the same steps.
export const MAXB = 5 * 1024 * 1024;
// photos are made smaller (longest side 1600px, JPEG) before upload; PDFs go as they are
export const shrink = file => new Promise(res => {
  if (!file.type.startsWith("image/")) return res(file);
  const img = new Image(), url = URL.createObjectURL(file);
  img.onload = () => {
    const k = Math.min(1, 1600 / Math.max(img.width, img.height)), c = document.createElement("canvas");
    c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
    c.getContext("2d").drawImage(img, 0, 0, c.width, c.height); URL.revokeObjectURL(url);
    c.toBlob(b => res(b || file), "image/jpeg", 0.8);
  };
  img.onerror = () => { URL.revokeObjectURL(url); res(file); };
  img.src = url;
});
// asks for a file and uploads it; resolves { path } or { error } (or null when nothing was chosen)
export function pickAndUpload(sb, companyId, date) {
  return new Promise(resolve => {
    const inp = document.createElement("input");
    Object.assign(inp, { type: "file", accept: "image/*,application/pdf" }); inp.style.display = "none";
    inp.addEventListener("change", async () => {
      const f = inp.files && inp.files[0]; inp.remove(); if (!f) return resolve(null);
      if (!f.type.startsWith("image/") && f.type !== "application/pdf") return resolve({ error: "Choose a photo or a PDF" });
      const blob = await shrink(f);
      if (blob.size > MAXB) return resolve({ error: "The file is larger than 5 MB" });
      const pdf = blob.type === "application/pdf", rnd = crypto.randomUUID ? crypto.randomUUID() : String(Date.now()) + Math.random().toString(16).slice(2);
      const path = companyId + "/" + date + "-" + rnd + (pdf ? ".pdf" : ".jpg");
      const { error } = await sb.storage.from("bills").upload(path, blob, { contentType: pdf ? "application/pdf" : "image/jpeg" });
      resolve(error ? { error: "The bill could not be uploaded: " + (error.message || error) } : { path });
    });
    document.body.append(inp); inp.click();
  });
}
// opens a bill with a 5-minute signed link
export async function openBill(sb, path, toast) {
  const w = window.open("", "_blank");                 // opened at once, so the browser does not block it
  const { data, error } = await sb.storage.from("bills").createSignedUrl(path, 300);
  if (error || !data) { if (w) w.close(); if (toast) toast("The bill could not be opened"); return; }
  if (w) w.location = data.signedUrl; else location.href = data.signedUrl;
}
