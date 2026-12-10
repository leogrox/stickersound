/* Entrega a WhatsApp + descarga directa. Dentro de la app de Android se usa el puente nativo (js/native.js). */
/* ---------- Envío a WhatsApp ---------- */
async function shareFiles(files, text) {
  if (nativeApp()) return nativeShareFiles(files, text);
  const data = { files, text };
  if (navigator.canShare && navigator.canShare({ files })) {
    try { await navigator.share(data); return true; } catch (e) { if (e.name === "AbortError") return false; }
  }
  // Sin Web Share de archivos: se descargan para enviarlos a mano.
  files.forEach((f) => { const a = document.createElement("a"); a.href = URL.createObjectURL(f); a.download = f.name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 4000); });
  toast("Tu navegador no comparte archivos: se descargaron");
  return false;
}
const waLink = (phone, text) => `https://wa.me/${String(phone || "").replace(/\D/g, "")}?text=${encodeURIComponent(text)}`;

function downloadFile(f) {
  if (nativeApp()) { nativeSaveFile(f); return; }
  const a = document.createElement("a");
  a.href = URL.createObjectURL(f); a.download = f.name; document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
}
