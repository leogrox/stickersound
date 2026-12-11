/* Puente nativo simulado para las pruebas de la web (se inyecta con page.addInitScript).
   Expone window.StickerSoundNative con EXACTAMENTE los métodos de android/bridge-api.json y comprueba el número
   de argumentos, como hace WebView con la app real. Guarda lo que recibe en window.__native para inspeccionarlo.
   NO prueba la app: la parte de Android (validación, proveedor de contenido, intents) se prueba en android/app/src/test.
   opts: { contract, whatsapp: "ok"|"none", add: "ok"|"cancel"|"validation"|"already"|"manual", commitError,
           shared: lo que otra app compartió — {kind:"video", name, mime, b64} | {kind:"link", url} | {kind:"error", code, error} | {kind:"loading"} }
   window.__native.share(x) simula un nuevo «Compartir» con la app ya abierta (y avisa con __ssShared). */
module.exports = function installNativeStub(opts) {
  const N = (window.__native = { calls: [], packs: {}, staged: {}, shared: [], saved: [], pendingAdd: null, opts });
  const ID = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/, FILE = /^[A-Za-z0-9_-]{1,40}\.(webp|png)$/;
  const ok = (extra = {}) => JSON.stringify({ ok: true, ...extra });
  const fail = (code, error) => JSON.stringify({ ok: false, code, error });
  let shared = opts.shared || null, sharedId = shared ? 1 : 0, sharedBytes = null;
  const setShared = (x) => { shared = x; sharedId++; sharedBytes = x && x.b64 ? Uint8Array.from(atob(x.b64), (c) => c.charCodeAt(0)) : null; };
  setShared(shared); sharedId = shared ? 1 : 0;
  N.share = (x) => { setShared(x); if (window.__ssShared) window.__ssShared(); };
  N.reads = [];
  const finish = (id, r) => setTimeout(() => window.__ssNativeResult && window.__ssNativeResult(id, JSON.stringify(r)), 30);

  const impl = {
    info: () => ok({ app: "stickersound-android", api: opts.contract.api, version: "test", sdk: 34, whatsapp: { consumer: opts.whatsapp !== "none", business: false } }),
    packBegin: (id) => { if (!ID.test(id)) return fail("bad_id", "Identificador de pack no válido"); N.packs[id] = { files: {}, committed: false }; return ok(); },
    packFile: (id, name, b64) => {
      const p = N.packs[id]; if (!p) return fail("no_begin", "El pack no se había iniciado");
      if (!FILE.test(name)) return fail("bad_name", "Nombre de archivo no válido");
      if (!/^[A-Za-z0-9+/=]+$/.test(b64) || !b64) return fail("bad_data", "El archivo llegó dañado");
      p.files[name] = b64; return ok();
    },
    packCommit: (id, metaJson) => {
      const p = N.packs[id]; if (!p) return fail("no_begin", "El pack no se había iniciado");
      if (opts.commitError) return fail(opts.commitError.code, opts.commitError.error);
      p.meta = JSON.parse(metaJson); p.committed = true; return ok({ version: "v1", stickers: p.meta.stickers.length });
    },
    packStatus: (id) => ok({ exists: !!(N.packs[id] && N.packs[id].committed) }),
    packAdd: (rid, id) => {
      const p = N.packs[id]; if (!p || !p.committed) return fail("no_pack", "Ese pack todavía no está preparado en la app");
      if (opts.whatsapp === "none") return fail("no_whatsapp", "No encontramos WhatsApp en este teléfono.");
      if (opts.add === "already") return fail("already_added", "Este pack ya está en tu WhatsApp.");
      N.addedId = id;
      if (opts.add === "cancel") finish(rid, { ok: false, code: "cancelled", error: "No se añadió el pack. Si no lo cancelaste tú, actualiza WhatsApp e inténtalo de nuevo." });
      else if (opts.add === "validation") finish(rid, { ok: false, code: "validation", error: "WhatsApp rechazó el pack: sticker 2 no válido" });
      else if (opts.add === "manual") N.pendingAdd = rid;
      else finish(rid, { ok: true, added: true });
      return ok({ pending: true });
    },
    packDelete: (id) => { const had = !!N.packs[id]; delete N.packs[id]; return ok({ deleted: had }); },
    stageFile: (name, mime, b64) => { const t = "t" + Object.keys(N.staged).length + "/" + name; N.staged[t] = { name, mime, b64 }; return ok({ token: t, mime }); },
    shareStaged: (tokensJson, text) => {
      const files = JSON.parse(tokensJson).map((t) => N.staged[t]); if (files.some((f) => !f)) return fail("bad_token", "Un archivo ya no está disponible");
      N.shared.push({ files, text }); return ok();
    },
    saveFile: (name, mime, b64) => { N.saved.push({ name, mime, b64 }); return ok({ location: "Descargas/StickerSound/" + name }); },
    sharedInfo: () => {
      if (!shared) return ok({ kind: "none", id: sharedId });
      if (shared.kind === "video") return ok({ kind: "video", id: sharedId, name: shared.name, mime: shared.mime, size: sharedBytes.length });
      if (shared.kind === "link") return ok({ kind: "link", id: sharedId, url: shared.url, tiktok: /(^|\.)tiktok\.com$/.test(new URL(shared.url).hostname) });
      return ok({ id: sharedId, ...shared });
    },
    sharedRead: (off, len) => {
      if (typeof off !== "string" || typeof len !== "string") throw new Error("sharedRead: los argumentos deben ser texto");
      if (!sharedBytes) return fail("no_shared", "No hay ningún video compartido");
      const o = +off, n = Math.min(+len, opts.chunkMax || 2 * 1024 * 1024, sharedBytes.length - o); N.reads.push([o, +len]);
      if (!(o >= 0) || n < 0) return fail("bad_request", "Trozo no válido");
      let bin = ""; const part = sharedBytes.subarray(o, o + n);
      for (let i = 0; i < part.length; i += 0x8000) bin += String.fromCharCode.apply(null, part.subarray(i, i + 0x8000));
      return ok({ base64: btoa(bin), bytes: n });
    },
    sharedClear: () => { shared = null; sharedBytes = null; sharedId++; N.cleared = (N.cleared || 0) + 1; return ok(); },
  };

  const api = {};
  for (const [name, spec] of Object.entries(opts.contract.methods)) {
    if (!impl[name]) throw new Error("El simulador no implementa " + name);
    api[name] = (...args) => {
      if (args.length !== spec.args.length) throw new Error(`${name}: se esperaban ${spec.args.length} argumentos y llegaron ${args.length}`);
      N.calls.push(name); return impl[name](...args);
    };
  }
  // opts.old: simula una versión anterior de la app con un contrato recortado.
  for (const name of Object.keys(impl)) if (!opts.old && !opts.contract.methods[name]) throw new Error("El simulador tiene un método fuera del contrato: " + name);
  window.StickerSoundNative = api;
};
