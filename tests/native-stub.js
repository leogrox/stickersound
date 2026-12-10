/* Puente nativo simulado para las pruebas de la web (se inyecta con page.addInitScript).
   Expone window.StickerSoundNative con EXACTAMENTE los métodos de android/bridge-api.json y comprueba el número
   de argumentos, como hace WebView con la app real. Guarda lo que recibe en window.__native para inspeccionarlo.
   NO prueba la app: la parte de Android (validación, proveedor de contenido, intents) se prueba en android/app/src/test.
   opts: { contract, whatsapp: "ok"|"none", add: "ok"|"cancel"|"validation"|"already"|"manual", commitError } */
module.exports = function installNativeStub(opts) {
  const N = (window.__native = { calls: [], packs: {}, staged: {}, shared: [], saved: [], pendingAdd: null, opts });
  const ID = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/, FILE = /^[A-Za-z0-9_-]{1,40}\.(webp|png)$/;
  const ok = (extra = {}) => JSON.stringify({ ok: true, ...extra });
  const fail = (code, error) => JSON.stringify({ ok: false, code, error });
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
  };

  const api = {};
  for (const [name, spec] of Object.entries(opts.contract.methods)) {
    if (!impl[name]) throw new Error("El simulador no implementa " + name);
    api[name] = (...args) => {
      if (args.length !== spec.args.length) throw new Error(`${name}: se esperaban ${spec.args.length} argumentos y llegaron ${args.length}`);
      N.calls.push(name); return impl[name](...args);
    };
  }
  for (const name of Object.keys(impl)) if (!opts.contract.methods[name]) throw new Error("El simulador tiene un método fuera del contrato: " + name);
  window.StickerSoundNative = api;
};
