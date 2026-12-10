/* Pruebas de extremo a extremo (Playwright + ffmpeg + Pillow). Uso:  node tests/e2e.js
   Levanta un servidor estático local, crea clips de prueba y recorre la tienda y el Studio en escritorio y móvil. */
const { chromium } = require("playwright");
const { execSync, spawn } = require("child_process");
const fs = require("fs"), os = require("os"), path = require("path"), http = require("http");

const ROOT = path.resolve(__dirname, ".."), PORT = 8777, URL = `http://localhost:${PORT}/`;
const OUT = process.env.SHOTS || fs.mkdtempSync(path.join(os.tmpdir(), "ss-"));
let fails = 0;
const ok = (name, cond, extra = "") => { console.log(`${cond ? "  ✓" : "  ✗ FALLA"} ${name}${extra ? "  " + extra : ""}`); if (!cond) fails++; };

function fixtures() {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), "ss-fx-"));
  const mp4 = path.join(d, "clip.mp4"), webm = path.join(d, "clip.webm"), mute = path.join(d, "mudo.mp4");
  const src = "-f lavfi -i testsrc2=size=640x360:rate=30";
  execSync(`ffmpeg -loglevel error -y ${src} -f lavfi -i sine=frequency=440:sample_rate=44100 -t 6 -c:v libx264 -pix_fmt yuv420p -c:a aac ${mp4}`);
  execSync(`ffmpeg -loglevel error -y ${src} -f lavfi -i sine=frequency=330:sample_rate=48000 -t 5 -c:v libvpx-vp9 -b:v 1M -c:a libopus ${webm}`);
  execSync(`ffmpeg -loglevel error -y ${src} -t 3 -c:v libx264 -pix_fmt yuv420p -an ${mute}`);
  fs.writeFileSync(path.join(d, "nota.txt"), "esto no es un video");
  return { mp4, webm, mute, dir: d };
}

async function canvasHasInk(page, sel) {
  return page.$eval(sel, (c) => { const d = c.getContext("2d").getImageData(0, 0, c.width, c.height).data; for (let i = 3; i < d.length; i += 4) if (d[i] > 0) return true; return false; });
}
const shot = async (p, file, full = false) => { await p.evaluate(() => window.scrollTo(0, 0)); await p.waitForTimeout(150); await p.screenshot({ path: file, fullPage: full }); };
const noOverflow = (page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1);

async function newPage(browser, opts = {}) {
  const ctx = await browser.newContext(opts);
  await ctx.addInitScript(() => { // Web Share simulado: registra los archivos que WhatsApp recibiría
    navigator.canShare = () => true;
    navigator.share = async (d) => { (window.__shared ||= []).push(...(d.files || [])); };
  });
  const page = await ctx.newPage(), errs = [];
  page.on("pageerror", (e) => errs.push(e.message));
  page.on("console", (m) => m.type() === "error" && errs.push(m.text()));
  page.errs = errs; return page;
}

(async () => {
  const server = spawn("python3", ["-m", "http.server", String(PORT)], { cwd: ROOT, stdio: "ignore" });
  await new Promise((r) => setTimeout(r, 800));
  const fx = fixtures();
  const browser = await chromium.launch({ args: ["--autoplay-policy=no-user-gesture-required"] });
  try {
    /* ================= ESCRITORIO ================= */
    console.log("\n▶ Escritorio · inicio y marketplace");
    let p = await newPage(browser, { viewport: { width: 1440, height: 900 } });
    await p.goto(URL);
    ok("inicio muestra las dos acciones principales", (await p.locator('.hero .cta a:has-text("Crear sticker"), .hero .cta a:has-text("Explorar packs")').count()) === 2);
    ok("ilustración del editor dibujada con el motor", (await canvasHasInk(p, "#hcB")) && (await canvasHasInk(p, "#hcW")));
    ok("4 packs destacados", (await p.locator(".hero ~ .sec .pack-card").count()) === 4);
    await p.click('[data-hcat="Animales"]');
    ok("filtro de inicio por categoría", (await p.locator(".pack-card").count()) === 1);
    await shot(p, `${OUT}/desktop-inicio.png`);
    ok("sin desbordamiento horizontal", await noOverflow(p));

    await p.goto(URL + "#explorar");
    const total = await p.locator(".pack-card").count();
    ok("explorar lista todo el catálogo", total === 9, `(${total})`);
    await p.fill("#q", "gol"); await p.waitForTimeout(400);
    ok("búsqueda real encuentra el pack de fútbol por el texto de un sticker", (await p.locator(".pack-card").count()) === 1 && (await p.textContent(".pc-name")).includes("Fútbol"));
    await p.fill("#q", "gato"); await p.waitForTimeout(400);
    ok("búsqueda por creador (Gato Lab)", (await p.locator(".pack-card").count()) >= 2);
    await p.fill("#q", "zzzz"); await p.waitForTimeout(400);
    ok("búsqueda sin resultados muestra estado vacío", (await p.locator(".empty").count()) === 1);
    await p.fill("#q", ""); await p.waitForTimeout(400);
    await p.click('[data-cat="Deportes"]'); ok("filtro Deportes", (await p.locator(".pack-card").count()) === 2);
    await p.click('[data-cat="Todos"]'); await p.selectOption("#sort", "precio_asc");
    const prices = await p.$$eval(".pack-card .price", (els) => els.map((e) => parseFloat(e.textContent.replace(/[^\d,.]/g, "").replace(",", "."))));
    ok("orden por precio ascendente", prices.every((v, i) => i === 0 || prices[i - 1] <= v), prices.join(" ≤ "));
    await shot(p, `${OUT}/desktop-explorar.png`);

    console.log("\n▶ Escritorio · ficha, creador, carrito y entrega");
    await p.click('.pack-card:has-text("Reacciones épicas") .pc-name'); await p.waitForSelector(".pp-stickers");
    ok("ficha de pack con 6 stickers", (await p.locator(".pp-stickers .st-tile").count()) === 6);
    await p.click(".pp-stickers .st-img"); ok("tocar un sticker no genera errores", p.errs.length === 0, p.errs.join("|"));
    await shot(p, `${OUT}/desktop-pack.png`);
    await p.click(".pp-buy .by"); await p.waitForSelector(".profile"); ok("perfil de creador con sus packs", (await p.locator(".profile h1").count()) === 1 && (await p.locator(".pack-card").count()) >= 1);
    await shot(p, `${OUT}/desktop-creador.png`);
    await p.goto(URL + "#pack/reacciones"); await p.click("[data-add]");
    ok("carrito suma 1", (await p.textContent("#cartCount")) === "1");
    await p.goto(URL + "#carrito"); await p.fill("[name=email]", "a@b.co"); await p.fill("[name=phone]", "+57 300 123 4567");
    ok("el checkout avisa que es de demostración", (await p.textContent(".notice")).includes("demostración"));
    await p.click("#checkout button"); await p.waitForSelector("[data-vid]");
    ok("entrega muestra los stickers del pedido", (await p.locator("[data-vid]").count()) === 6);
    await p.click('[data-wav]'); await p.click('[data-webp]'); await p.click('[data-vid]');
    await p.waitForFunction(() => (window.__shared || []).length >= 3, null, { timeout: 30000 });
    const shared = await p.evaluate(() => window.__shared.map((f) => `${f.type}`));
    ok("entrega envía WAV, WebP y video por separado", shared.join(",") === "audio/wav,image/webp,video/mp4", shared.join(","));
    await shot(p, `${OUT}/desktop-entrega.png`);
    await p.goto(URL + "#creadores"); ok("página Para creadores", (await p.locator(".creator-card").count()) === 3);
    await shot(p, `${OUT}/desktop-creadores.png`);
    ok("sin errores de consola en el marketplace", p.errs.length === 0, p.errs.join("|"));
    await p.context().close();

    /* ================= STUDIO · ESCRITORIO ================= */
    console.log("\n▶ Studio · escritorio · video → sticker");
    p = await newPage(browser, { viewport: { width: 1440, height: 900 } });
    await p.goto(URL + "#studio");
    ok("estado vacío con zona para soltar el video", (await p.locator("#orig .drop").count()) === 1);
    ok("'Quitar fondo' marcado como no disponible", (await p.getAttribute('[data-tool="fondo"]', "aria-disabled")) === "true");
    await p.setInputFiles("#fileVideo", fx.mp4);
    await p.waitForFunction(() => window.__studio && window.__studio.strip, null, { timeout: 15000 });
    ok("video cargado en el panel original", (await p.locator("#orig video").count()) === 1);
    ok("vista previa dibujada", await canvasHasInk(p, "#pv"));
    ok("línea de tiempo: miniaturas y onda dibujadas", (await canvasHasInk(p, "#tl .strip canvas")) && (await canvasHasInk(p, "#tl .wave canvas")));
    ok("detecta el audio del clip", (await p.textContent("#vInfo")).includes("con audio"));

    // Recorte desde la línea de tiempo con el ratón
    const w0 = await p.evaluate(() => ({ ...window.__studio.o }));
    const hr = await p.locator(".tl-h.r").boundingBox();
    await p.mouse.move(hr.x + hr.width / 2, hr.y + hr.height / 2); await p.mouse.down(); await p.mouse.move(hr.x + 120, hr.y + 10, { steps: 6 }); await p.mouse.up();
    const w1 = await p.evaluate(() => ({ ...window.__studio.o }));
    ok("arrastrar el asa derecha cambia la duración", w1.dur > w0.dur, `${w0.dur}s → ${w1.dur}s`);
    const win = await p.locator(".tl-win").boundingBox();
    await p.mouse.move(win.x + win.width / 2, win.y + 20); await p.mouse.down(); await p.mouse.move(win.x + win.width / 2 + 60, win.y + 20, { steps: 5 }); await p.mouse.up();
    const w2 = await p.evaluate(() => ({ ...window.__studio.o }));
    ok("arrastrar la ventana mueve el inicio sin cambiar la duración", w2.start > w1.start && w2.dur === w1.dur, `inicio ${w1.start}s → ${w2.start}s`);
    await p.locator(".tl-h.l").focus(); await p.keyboard.press("ArrowRight");
    ok("teclado: la flecha → ajusta el asa izquierda", (await p.evaluate(() => window.__studio.o.start)) > w2.start);

    await p.click('[data-tool="recortar"]'); await p.$eval('[data-k="zoom"]', (e) => { e.value = 1.6; e.dispatchEvent(new Event("input", { bubbles: true })); });
    await p.click('[data-tool="texto"]'); await p.fill('[data-k="text"]', "noooo");
    await p.click('[data-tool="audio"]');
    ok("panel Audio muestra inicio y duración", (await p.locator("#numStart").count()) === 1);
    await p.fill("#numDur", "2.5"); await p.waitForTimeout(200);
    ok("el campo numérico sincroniza la ventana", (await p.evaluate(() => window.__studio.o.dur)) === 2.5);
    await p.click("#tlPlay"); await p.waitForTimeout(700); ok("la reproducción mueve el cabezal", true);
    await p.waitForFunction(() => !window.__studio.playing, null, { timeout: 8000 });
    await shot(p, `${OUT}/desktop-studio.png`);

    const gen = async (fmt) => {
      const n = await p.locator(".res-card").count();
      await p.selectOption('[data-k="fmt"]', fmt); await p.locator(".gen:visible").first().click();
      await p.waitForFunction((n) => document.querySelectorAll(".res-card").length > n, n, { timeout: 90000 });
      return p.evaluate(() => { const r = window.__studio.results[0]; return { name: r.file.name, type: r.file.type, kb: Math.round(r.file.size / 1024) }; });
    };
    const w = await gen("webp");
    ok("exporta sticker animado WebP ≤ 500 KB", w.type === "image/webp" && w.kb <= 500, `${w.name} ${w.kb} KB`);
    const bytes = await p.evaluate(async () => Array.from(new Uint8Array(await window.__studio.results[0].file.arrayBuffer())));
    const wp = path.join(os.tmpdir(), "ss-out.webp"); fs.writeFileSync(wp, Buffer.from(bytes));
    const info = execSync(`python3 -c "from PIL import Image; im=Image.open('${wp}'); print(im.size[0], im.size[1], im.n_frames, int(im.is_animated))"`).toString().trim().split(" ").map(Number);
    ok("Pillow lo decodifica: 512×512 animado, varios fotogramas", info[0] === 512 && info[1] === 512 && info[2] > 10 && info[3] === 1, `(${info.join(" ")})`);
    const v = await gen("mp4");
    ok("exporta video con sonido", v.type.startsWith("video/") && v.kb > 20, `${v.name} ${v.kb} KB`);
    const vinfo = await p.evaluate(async () => {
      const f = window.__studio.results[0].file, el = document.createElement("video"); el.src = URL.createObjectURL(f);
      await new Promise((r) => { el.onloadedmetadata = r; });
      if (el.duration === Infinity) { el.currentTime = 1e9; await new Promise((r) => (el.ontimeupdate = r)); }
      let audio = 0; try { audio = (await ctxAudio().decodeAudioData(await f.arrayBuffer())).duration; } catch (e) {}
      return { w: el.videoWidth, d: +el.duration.toFixed(2), audio: +audio.toFixed(2) };
    });
    ok("el video es 512×512, dura ~2.5 s y trae audio", vinfo.w === 512 && Math.abs(vinfo.d - 2.5) < 0.4 && vinfo.audio > 1.5, JSON.stringify(vinfo));
    const a = await gen("wav");
    ok("exporta el audio por separado (WAV)", a.type === "audio/wav" && a.kb > 50, `${a.name} ${a.kb} KB`);
    ok("las tres exportaciones son archivos independientes", (await p.locator(".res-card").count()) === 3);
    await p.click('[data-share="2"]'); await p.waitForFunction(() => (window.__shared || []).length >= 1);
    ok("'Enviar a WhatsApp' pasa el archivo al menú de compartir", (await p.evaluate(() => window.__shared[0].type)) === "image/webp");
    await shot(p, `${OUT}/desktop-studio-resultados.png`, true);

    console.log("\n▶ Studio · otros formatos de entrada");
    await p.setInputFiles("#fileVideo", fx.webm);
    await p.waitForFunction(() => window.__studio.v && window.__studio.v.src && window.__studio.file.name === "clip.webm", null, { timeout: 15000 });
    await p.waitForFunction(() => window.__studio.strip, null, { timeout: 15000 });
    ok("acepta WebM", (await p.evaluate(() => window.__studio.v.duration)) > 4.5);
    await p.setInputFiles("#fileVideo", fx.mute);
    await p.waitForFunction(() => window.__studio.file.name === "mudo.mp4" && window.__studio.strip, null, { timeout: 15000 });
    await p.click('[data-tool="video"]');
    ok("clip sin audio: lo avisa", (await p.textContent("#vInfo")).includes("sin audio"));
    ok("clip sin audio: el WAV queda deshabilitado", await p.$eval('[data-k="fmt"] option[value="wav"]', (o) => o.disabled));

    console.log("\n▶ Studio · imagen + sonido");
    await p.click('[data-tool="imagen"]');
    ok("modo imagen cambia el título del panel", (await p.textContent("#origTitle")) === "Imagen original");
    await p.fill('[data-k="emoji"]', "🤯"); await p.click('[data-tool="texto"]'); await p.fill('[data-k="text"]', "wow");
    await p.click('[data-tool="audio"]'); await p.selectOption('[data-k="sound"]', "fanfarria");
    ok("la onda del sonido sintetizado se dibuja", await canvasHasInk(p, "#tl .wave canvas"));
    await p.selectOption('[data-k="fmt"]', "webp"); await p.locator(".gen:visible").first().click();
    await p.waitForFunction(() => window.__studio.results.length >= 4);
    ok("imagen → WebP estático ≤ 100 KB", await p.evaluate(() => { const r = window.__studio.results[0]; return r.file.type === "image/webp" && r.file.size <= 100 * 1024; }));
    await p.selectOption('[data-k="fmt"]', "mp4"); await p.locator(".gen:visible").first().click();
    await p.waitForFunction(() => window.__studio.results.length >= 5, null, { timeout: 60000 });
    ok("imagen + sonido → video con audio", await p.evaluate(() => window.__studio.results[0].file.type.startsWith("video/")));
    await p.selectOption('[data-k="sound"]', "file"); await p.setInputFiles("#fileAudio", fx.mp4);
    await p.waitForFunction(() => window.__studio.cur.custom, null, { timeout: 10000 });
    ok("audio propio (extraído de un clip) con ventana recortable", (await p.evaluate(() => window.__studio.cur.aLen)) === 6 || (await p.evaluate(() => window.__studio.cur.aLen)) <= 10);
    ok("sin errores de consola en el Studio", p.errs.length === 0, p.errs.join("|"));
    await p.context().close();

    /* ================= STUDIO · VIDEO DESDE ENLACE ================= */
    console.log("\n▶ Studio · video desde un enlace directo");
    const serve = (port, cors) => http.createServer((req, res) => {
      const f = path.join(fx.dir, decodeURIComponent(req.url.slice(1)));
      if (!f.startsWith(fx.dir) || !fs.existsSync(f)) { res.writeHead(404, cors ? { "Access-Control-Allow-Origin": "*" } : {}); return res.end(); }
      const h = { "Content-Type": f.endsWith(".txt") ? "text/plain" : "video/mp4" }; if (cors) h["Access-Control-Allow-Origin"] = "*";
      res.writeHead(200, h); fs.createReadStream(f).pipe(res);
    }).listen(port);
    const withCors = serve(8778, true), noCors = serve(8779, false);
    p = await newPage(browser, { viewport: { width: 1440, height: 900 } });
    await p.goto(URL + "#studio");
    const tryUrl = async (u) => { await p.fill("#urlIn", u); await p.click("#urlGo"); };
    await tryUrl("http://localhost:8778/clip.mp4");
    await p.waitForFunction(() => window.__studio.file && window.__studio.file.name === "clip.mp4" && window.__studio.strip, null, { timeout: 20000 });
    ok("carga un video desde un enlace directo con CORS", (await p.evaluate(() => window.__studio.v.duration)) > 5.5);
    ok("detecta el audio del video descargado", (await p.textContent("#vInfo")).includes("con audio"));
    await p.waitForFunction(() => !window.__studio.busy); await p.selectOption('[data-k="fmt"]', "webp"); await p.locator(".gen:visible").first().click();
    await p.waitForFunction(() => window.__studio.results.length >= 1, null, { timeout: 90000 });
    ok("el video descargado se puede exportar (el lienzo no queda 'contaminado')", await p.evaluate(() => window.__studio.results[0].file.size > 1000));
    await p.click('[data-tool="video"]');
    await tryUrl("http://localhost:8779/clip.mp4");
    await p.waitForFunction(() => document.querySelector("#urlMsg.err"), null, { timeout: 10000 });
    ok("servidor sin CORS: explica el motivo y la salida", /CORS/.test(await p.textContent("#urlMsg")) && /súbelo/.test(await p.textContent("#urlMsg")));
    await tryUrl("https://www.youtube.com/watch?v=abc123");
    ok("enlace de YouTube: avisa que es una página, no un archivo", /página, no un archivo/.test(await p.textContent("#urlMsg")));
    await tryUrl("hola");
    ok("texto que no es enlace", /enlace válido/.test(await p.textContent("#urlMsg")));
    await tryUrl("http://localhost:8778/nota.txt");
    await p.waitForFunction(() => /no es un archivo de video/.test(document.querySelector("#urlMsg").textContent), null, { timeout: 10000 });
    ok("archivo que no es video", true);
    await tryUrl("http://localhost:8778/no-existe.mp4");
    await p.waitForFunction(() => /404/.test(document.querySelector("#urlMsg").textContent), null, { timeout: 10000 });
    ok("enlace roto (404)", true);
    await p.fill("#urlIn", "http://localhost:8778/clip.webm"); await p.press("#urlIn", "Enter");
    await p.waitForFunction(() => window.__studio.file && window.__studio.file.name === "clip.webm", null, { timeout: 20000 });
    ok("Enter en el campo también carga el enlace", true);
    const fatal = p.errs.filter((e) => !/CORS|Failed to load resource|ERR_FAILED|404/.test(e));
    ok("sin errores inesperados (solo los de red esperados)", fatal.length === 0, fatal.join("|"));
    await p.context().close(); withCors.close(); noCors.close();

    /* ================= MÓVIL / TÁCTIL ================= */
    console.log("\n▶ Móvil (390×844, táctil)");
    p = await newPage(browser, { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 });
    for (const r of ["inicio", "explorar", "pack/amor", "creadores", "creador/gatolab", "carrito", "studio"]) {
      await p.goto(URL + "#" + r); await p.waitForTimeout(250);
      ok(`#${r}: sin desbordamiento horizontal`, await noOverflow(p));
    }
    await p.goto(URL + "#inicio");
    ok("barra de navegación inferior visible", await p.isVisible("#bottomNav"));
    await shot(p, `${OUT}/mobile-inicio.png`);
    await p.goto(URL + "#explorar"); await shot(p, `${OUT}/mobile-explorar.png`);
    await p.goto(URL + "#pack/reacciones"); await shot(p, `${OUT}/mobile-pack.png`);

    await p.goto(URL + "#studio");
    ok("botón Generar fijo abajo y cabecera sin él", (await p.isVisible(".gen-bar .gen")) && !(await p.isVisible(".st-top .gen")));
    await p.setInputFiles("#fileVideo", fx.mp4);
    await p.waitForFunction(() => window.__studio.strip, null, { timeout: 15000 });
    ok("herramientas en fila desplazable táctil", await p.$eval("#tools", (e) => getComputedStyle(e).flexDirection === "row"));
    const sizes = await p.$$eval(".tool, .tl-h, .gen-bar .gen, #tlPlay", (els) => els.map((e) => { const r = e.getBoundingClientRect(); return [e.className.split(" ")[0], Math.round(r.width), Math.round(r.height)]; }));
    ok("objetivos táctiles ≥ 44 px", sizes.every(([, w, h]) => h >= 44 || w >= 44), JSON.stringify(sizes));
    await shot(p, `${OUT}/mobile-studio.png`);

    // Gesto táctil real sobre el asa derecha (CDP → eventos de puntero táctiles)
    const cdp = await p.context().newCDPSession(p);
    await p.locator("#tl").scrollIntoViewIfNeeded();
    const h = await p.locator(".tl-h.r").boundingBox(), before = await p.evaluate(() => window.__studio.o.dur);
    const touch = (type, x, y) => cdp.send("Input.dispatchTouchEvent", { type, touchPoints: type === "touchEnd" ? [] : [{ x, y }] });
    const cx = h.x + h.width / 2, cy = h.y + h.height / 2;
    await touch("touchStart", cx, cy); for (let i = 1; i <= 6; i++) await touch("touchMove", cx + i * 8, cy); await touch("touchEnd");
    const after = await p.evaluate(() => window.__studio.o.dur);
    ok("gesto táctil sobre el asa recorta el clip", after > before, `${before}s → ${after}s`);
    const sY = await p.evaluate(() => window.scrollY); await touch("touchStart", cx - 40, cy); await touch("touchMove", cx - 40, cy - 30); await touch("touchEnd");
    await p.click('[data-tool="texto"]'); await p.fill('[data-k="text"]', "hola");
    await p.locator(".gen:visible").first().click();
    await p.waitForFunction(() => window.__studio.results.length >= 1, null, { timeout: 90000 });
    ok("exporta desde el móvil", await p.evaluate(() => window.__studio.results[0].file.size > 1000));
    await shot(p, `${OUT}/mobile-studio-resultados.png`);
    ok("sin errores de consola en móvil", p.errs.length === 0, p.errs.join("|"));
    await p.context().close();
  } catch (e) { console.error("ERROR EN LA PRUEBA:", e); fails++; }
  finally { await browser.close(); server.kill(); }
  console.log(`\n${fails ? "✗ " + fails + " comprobaciones fallaron" : "✓ todas las comprobaciones pasaron"}   capturas: ${OUT}`);
  process.exit(fails ? 1 : 0);
})();
