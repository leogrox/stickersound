/* Puente con la app de Android de StickerSound.
   Solo se activa si la web corre dentro de la app (existe window.StickerSoundNative); en un navegador normal
   nada de esto cambia. El contrato de llamadas está en android/bridge-api.json. */

const nativeApp = () => { const n = window.StickerSoundNative; return !!(n && typeof n.info === "function"); };

/* La app responde siempre con un JSON {ok, ...}; si no responde, se devuelve un fallo en el mismo formato. */
function nativeCall(method, ...args) {
  try { return JSON.parse(window.StickerSoundNative[method](...args)); }
  catch (e) { return { ok: false, code: "error", error: "La app no respondió" }; }
}

/* Operaciones que terminan más tarde (WhatsApp pregunta al usuario): la app llama a __ssNativeResult. */
const nativePending = new Map();
let nativeSeq = 0;
window.__ssNativeResult = (id, json) => {
  const done = nativePending.get(id); if (!done) return;
  nativePending.delete(id);
  try { done(JSON.parse(json)); } catch (e) { done({ ok: false, code: "error", error: "Respuesta no válida de la app" }); }
};
function nativeAsync(method, ...args) {
  return new Promise((resolve) => {
    const id = "r" + Date.now().toString(36) + (++nativeSeq);
    const timer = setTimeout(() => { if (nativePending.delete(id)) resolve({ ok: false, code: "timeout", error: "WhatsApp no respondió. Inténtalo otra vez." }); }, 10 * 60 * 1000);
    nativePending.set(id, (r) => { clearTimeout(timer); resolve(r); });
    const r = nativeCall(method, id, ...args);
    if (!r.ok) { clearTimeout(timer); nativePending.delete(id); resolve(r); }
  });
}

const blobToBase64 = (blob) => new Promise((resolve, reject) => {
  const r = new FileReader();
  r.onload = () => { const s = String(r.result); resolve(s.slice(s.indexOf(",") + 1)); };
  r.onerror = () => reject(r.error || new Error("No se pudo leer el archivo"));
  r.readAsDataURL(blob);
});

/* ---------- Compartir y guardar desde la app ---------- */
async function nativeShareFiles(files, text) {
  try {
    const tokens = [];
    for (const f of files) {
      const r = nativeCall("stageFile", f.name, f.type || "", await blobToBase64(f));
      if (!r.ok) { toast(r.error || "No se pudo preparar el archivo"); return false; }
      tokens.push(r.token);
    }
    const r = nativeCall("shareStaged", JSON.stringify(tokens), text || "");
    if (!r.ok) toast(r.error || "No se pudo compartir");
    return !!r.ok;
  } catch (e) { toast("No se pudo compartir: " + e.message); return false; }
}
async function nativeSaveFile(f) {
  try {
    const r = nativeCall("saveFile", f.name, f.type || "", await blobToBase64(f));
    toast(r.ok ? "Guardado en " + r.location : (r.error || "No se pudo guardar el archivo"));
    return !!r.ok;
  } catch (e) { toast("No se pudo guardar: " + e.message); return false; }
}

/* ---------- Pack para WhatsApp (API oficial de apps de stickers) ---------- */
const WA_MIN = 3, WA_MAX = 30;
const waPackId = (p) => "ss-" + p.id;

/* Icono del pack: 96 × 96 px PNG, hecho con el primer sticker. */
async function waTray(st) {
  const c = document.createElement("canvas"); c.width = c.height = 96;
  c.getContext("2d").drawImage(stickerCanvas(st), 0, 0, 96, 96);
  return toBlob(c, "image/png");
}

/* Arma los archivos y datos del pack con el mismo motor que las exportaciones (stickerWebp: 512×512, < 100 KB). */
async function buildWaPack(p) {
  const n = p.stickers.length;
  if (n < WA_MIN || n > WA_MAX) throw new Error(`WhatsApp pide entre ${WA_MIN} y ${WA_MAX} stickers por pack`);
  const files = [], list = [];
  for (const [i, s] of p.stickers.entries()) {
    const blob = await stickerWebp(s);
    if (!blob || blob.type !== "image/webp") throw new Error("Este dispositivo no pudo crear los stickers en WebP");
    const file = `s${String(i + 1).padStart(2, "0")}.webp`;
    files.push({ name: file, blob });
    list.push({ file, emojis: [s.emoji], alt: s.text });
  }
  const tray = await waTray(p.stickers[0]);
  if (!tray) throw new Error("No se pudo crear el icono del pack");
  files.push({ name: "tray.png", blob: tray });
  const website = location.protocol === "https:" ? new URL("./", location.href).href : "";
  return { id: waPackId(p), files, meta: { name: p.name, publisher: creatorById(p.creator).name, website, tray: "tray.png", animated: false, stickers: list } };
}

/* Entrega el pack a la app y le pide a WhatsApp que lo añada. Devuelve {ok, added} o {ok:false, code, message}. */
async function addPackToWhatsApp(p, onStep = () => {}) {
  const fail = (r) => ({ ok: false, code: r.code || "error", message: r.error || "No se pudo añadir el pack" });
  let built;
  try { onStep("Preparando los stickers…"); built = await buildWaPack(p); }
  catch (e) { return { ok: false, code: "build", message: e.message }; }
  try {
    let r = nativeCall("packBegin", built.id); if (!r.ok) return fail(r);
    for (const f of built.files) {
      onStep("Enviando a la app…");
      r = nativeCall("packFile", built.id, f.name, await blobToBase64(f.blob)); if (!r.ok) return fail(r);
    }
    r = nativeCall("packCommit", built.id, JSON.stringify(built.meta)); if (!r.ok) return fail(r);
    onStep("Abriendo WhatsApp…");
    r = await nativeAsync("packAdd", built.id);
    return r.ok ? { ok: true, added: true } : fail(r);
  } catch (e) { return { ok: false, code: "error", message: "No se pudo añadir el pack: " + e.message }; }
}

/* Botón «Añadir pack a WhatsApp» de la entrega. El texto del resultado se escribe con textContent. */
async function runAddPack(btn, id) {
  const p = packById(id), msg = $("#wa-" + id); if (!p || !msg || btn.disabled) return;
  const say = (t, cls = "") => { msg.textContent = t; msg.className = "wa-msg " + cls; };
  btn.disabled = true;
  const r = await addPackToWhatsApp(p, (t) => say(t));
  btn.disabled = false;
  if (r.ok) say("Listo: el pack está en tu WhatsApp. Ábrelo desde el teclado de stickers. Estos stickers no llevan sonido (el audio va aparte).", "ok");
  else say(r.message, r.code === "already_added" ? "ok" : "err");
}
