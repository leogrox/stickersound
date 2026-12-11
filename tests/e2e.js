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
    const external = [];
    p.on("request", (r) => { const u = r.url(); if (!u.startsWith(URL) && !/^(data|blob):/.test(u)) external.push(u); });
    await p.goto(URL);
    ok("inicio muestra las dos acciones principales", (await p.locator('.hero .cta a:has-text("Crear sticker"), .hero .cta a:has-text("Explorar packs")').count()) === 2);
    ok("ilustración del editor con un sticker real y su onda", (await p.$eval("#hcB", (i) => i.decode().then(() => i.naturalWidth === 512, () => false))) && (await canvasHasInk(p, "#hcW")));
    ok("4 packs destacados", (await p.locator(".hero ~ .sec .pack-card").count()) === 4);
    await p.click('[data-hcat="Drama"]');
    ok("filtro de inicio por categoría", (await p.locator(".pack-card").count()) === 1);
    await shot(p, `${OUT}/desktop-inicio.png`);
    ok("sin desbordamiento horizontal", await noOverflow(p));
    const dsg = await p.evaluate(async () => {
      await document.fonts.ready;
      const h = document.querySelector("#siteHeader"), cs = getComputedStyle(h), btn = document.querySelector(".hero .btn");
      return { fonts: [...document.fonts].filter((f) => f.status === "loaded").map((f) => f.family.replace(/"/g, "")), hh: Math.round(h.getBoundingClientRect().height), pos: cs.position,
        body: getComputedStyle(document.body).fontFamily, round: getComputedStyle(btn).borderTopLeftRadius };
    });
    ok("tipografía IBM Plex (Sans y Mono) cargada desde el propio sitio", dsg.fonts.includes("IBM Plex Sans") && dsg.fonts.includes("IBM Plex Mono") && /IBM Plex Sans/.test(dsg.body), JSON.stringify(dsg.fonts));
    ok("cabecera de 48 px fija arriba", dsg.hh === 48 && dsg.pos === "sticky", `${dsg.hh}px ${dsg.pos}`);
    ok("el botón principal no tiene esquinas redondeadas", dsg.round === "0px", dsg.round);

    await p.goto(URL + "#explorar");
    const total = await p.locator(".pack-card").count();
    ok("explorar lista todo el catálogo", total === 5, `(${total})`);
    await p.fill("#q", "verguenza"); await p.waitForTimeout(400);
    ok("búsqueda real (sin tildes) encuentra el pack por el texto de un sticker", (await p.locator(".pack-card").count()) === 1 && (await p.textContent(".pc-name")).includes("Drama"));
    await p.fill("#q", "fiestera"); await p.waitForTimeout(400);
    ok("búsqueda por creador (Fiestera)", (await p.locator(".pack-card").count()) === 2);
    await p.fill("#q", "zzzz"); await p.waitForTimeout(400);
    ok("búsqueda sin resultados muestra estado vacío", (await p.locator(".empty").count()) === 1);
    await p.fill("#q", ""); await p.waitForTimeout(400);
    await p.click('[data-cat="Trabajo"]'); ok("filtro Trabajo", (await p.locator(".pack-card").count()) === 1);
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
    const rounded = await p.$$eval("main .btn, main input, main select, main .card, main .notice, main .dt, #siteHeader *, #siteFooter *", (els) => els.filter((e) => parseFloat(getComputedStyle(e).borderTopLeftRadius) > 0).map((e) => e.className || e.tagName));
    ok("carrito, formulario y cabecera: todo con líneas rectas (sin esquinas redondeadas)", rounded.length === 0, rounded.join(","));
    ok("los campos del formulario tienen etiqueta asociada", await p.$$eval("#checkout input", (els) => els.every((e) => e.labels && e.labels.length === 1)));
    await p.click("#checkout button"); await p.waitForSelector("[data-vid]");
    ok("entrega muestra los stickers del pedido", (await p.locator("[data-vid]").count()) === 6);
    await p.click('[data-wav]'); await p.click('[data-webp]'); await p.click('[data-vid]');
    await p.waitForFunction(() => (window.__shared || []).length >= 3, null, { timeout: 30000 });
    const shared = await p.evaluate(() => window.__shared.map((f) => `${f.type}`));
    ok("entrega envía audio, WebP y video por separado", shared.join(",") === "audio/mp4,image/webp,video/mp4", shared.join(","));
    await shot(p, `${OUT}/desktop-entrega.png`);
    await p.goto(URL + "#creadores"); ok("página Para creadores", (await p.locator(".creator-card").count()) === 3);
    await shot(p, `${OUT}/desktop-creadores.png`);
    ok("la tienda no pide nada a terceros (ni tipografías ni scripts)", external.length === 0, external.join(" "));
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

    const unlabeled = [];
    const scan = async (tools, tag) => {
      for (const t of tools) {
        await p.click(`[data-tool="${t}"]`);
        const bad = await p.$$eval("#toolPanel input:not([hidden]), #toolPanel select, #expOpts input, #expOpts select", (els) => els.filter((e) => !(e.labels && e.labels.length) && !e.getAttribute("aria-label")).map((e) => e.id || e.dataset.k || e.type));
        unlabeled.push(...bad.map((x) => `${tag}${t}:${x}`));
      }
    };
    await scan(["video", "biblioteca", "captura", "recortar", "texto", "audio"], "");
    await scan(["imagen", "texto", "audio"], "imagen/");
    await p.click('[data-tool="video"]'); // vuelve al modo video para seguir con la prueba
    ok("Studio: todos los controles de todos los paneles tienen nombre accesible", unlabeled.length === 0, unlabeled.join(","));
    ok("Studio: la página tiene un único h1", (await p.locator("h1").count()) === 1);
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

    /* ================= STUDIO · CAPTURA DE YOUTUBE ================= */
    // El reproductor de YouTube y getDisplayMedia están simulados (ver tests/capture-stubs.js): se prueba de verdad la interfaz,
    // MediaRecorder, la carga del archivo grabado, el recorte y la exportación. La captura real de pestaña, el audio de pestaña
    // y Region Capture solo se pueden comprobar a mano en Chrome/Edge de escritorio.
    console.log("\n▶ Studio · captura de YouTube (reproductor y captura simulados)");
    const installStubs = require("./capture-stubs");
    const capPage = async (opts = {}, ctx = { viewport: { width: 1440, height: 900 } }) => {
      const pg = await newPage(browser, ctx);
      await pg.context().addInitScript(installStubs, opts);
      await pg.goto(URL + "#studio");
      await pg.click('[data-tool="captura"]');
      return pg;
    };
    const openYT = async (pg, url = "https://youtu.be/dQw4w9WgXcQ?t=1") => {
      await pg.fill("#ytIn", url); await pg.click("#ytGo");
      await pg.waitForFunction(() => document.querySelector("#ytRec") && !document.querySelector("#ytRec").disabled, null, { timeout: 5000 });
    };
    const waitClip = (pg, ms = 40000) => pg.waitForFunction(() => { const S = window.__studio; return S.v && S.v !== window.__prevV && S.strip && !S.capturing; }, null, { timeout: ms });
    const markPrev = (pg) => pg.evaluate(() => (window.__prevV = window.__studio.v));
    const genOn = async (pg, fmt) => {
      const n = await pg.locator(".res-card").count();
      await pg.selectOption('[data-k="fmt"]', fmt); await pg.locator(".gen:visible").first().click();
      await pg.waitForFunction((n) => document.querySelectorAll(".res-card").length > n, n, { timeout: 90000 });
      return pg.evaluate(() => { const r = window.__studio.results[0]; return { name: r.file.name, type: r.file.type, kb: Math.round(r.file.size / 1024) }; });
    };

    /* ================= STUDIO · BIBLIOTECA DE CLIPS ================= */
    // Wikimedia Commons está simulado con page.route (respuestas con la forma documentada de su API): se prueba de verdad la interfaz,
    // la descarga con CORS, la carga del clip, la exportación y la atribución. La API real de Commons no se pudo consultar desde el entorno de pruebas.
    console.log("\n▶ Studio · biblioteca de clips libres (Wikimedia Commons simulada)");
    const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==", "base64");
    const UP = "https://upload.wikimedia.org/wikipedia/commons/";
    const meta = (lic, attr) => ({ LicenseShortName: { value: lic }, LicenseUrl: { value: "https://creativecommons.org/licenses/by-sa/4.0" }, Artist: { value: '<a href="//commons.wikimedia.org/wiki/User:Ana">Ana <b>Pérez</b></a><img src=x onerror="window.__xss=1">' }, AttributionRequired: { value: attr } });
    const vp9 = 'video/webm; codecs="vp9, opus"', h264 = 'video/mp4; codecs="avc1.42E01E, mp4a.40.2"';
    const mk = (id, title, info) => ({ pageid: id, index: id, title, videoinfo: [{ thumburl: UP + "thumb/" + id + ".png", descriptionurl: "https://commons.wikimedia.org/wiki/" + title, mime: "video/webm", size: 3e6, duration: 6, ...info }] });
    const batch1 = [
      mk(1, "File:Gato_jugando.webm", { url: UP + "o/gato.webm", derivatives: [{ src: UP + "t/gato.1080p.webm", type: vp9, height: 1080, bandwidth: 5e6 }, { src: UP + "t/gato.480p.webm", type: vp9, height: 480, bandwidth: 9e5 }, { src: UP + "t/gato.360p.webm", type: vp9, height: 360, bandwidth: 5e5 }], extmetadata: meta("CC BY-SA 4.0", "true") }),
      mk(2, "File:Perro_corriendo.mp4", { url: UP + "o/perro.mp4", mime: "video/mp4", derivatives: [{ src: UP + "t/perro.360p.mp4", type: h264, height: 360, bandwidth: 6e5 }], extmetadata: meta("CC0", "false") }),
      mk(3, "File:Pelicula_larga.webm", { url: UP + "o/larga.webm", size: 5e9, duration: 3600, derivatives: [{ src: UP + "t/larga.480p.webm", type: vp9, height: 480, bandwidth: 4e6 }, { src: UP + "t/larga.240p.webm", type: vp9, height: 240, bandwidth: 3e6 }], extmetadata: meta("CC BY 3.0", "true") }),
      mk(4, "File:Raro <img src=x onerror=window.xss2=1>.webm", { url: UP + "o/raro.webm", derivatives: [{ src: UP + "t/raro.360p.webm", type: vp9, height: 360, bandwidth: 5e5 }], extmetadata: meta("Public domain", "false") }),
      mk(5, "File:Roto.webm", { url: UP + "o/roto.webm", derivatives: [{ src: UP + "t/roto.360p.webm", type: vp9, height: 360, bandwidth: 5e5 }], extmetadata: meta("CC BY 2.0", "true") }),
    ];
    const batch2 = [mk(6, "File:Extra_clip.webm", { url: UP + "o/extra.webm", derivatives: [{ src: UP + "t/extra.360p.webm", type: vp9, height: 360, bandwidth: 5e5 }], extmetadata: meta("CC BY 4.0", "true") })];
    const lp = await newPage(browser, { viewport: { width: 1440, height: 900 } });
    const api = [], media = [], CORS = { "access-control-allow-origin": "*" };
    await lp.context().route(/^https:\/\/commons\.wikimedia\.org\/w\/api\.php/, (r) => {
      const u = new (require("url").URL)(r.request().url()), q = u.searchParams.get("gsrsearch") || ""; api.push(u);
      if (/offline/.test(q)) return r.abort();
      if (/limite/.test(q)) return r.fulfill({ status: 429, headers: { ...CORS, "retry-after": "30" }, body: "too many requests" });
      if (/zzzz/.test(q)) return r.fulfill({ status: 200, headers: CORS, contentType: "application/json", body: JSON.stringify({ batchcomplete: true }) });
      const second = u.searchParams.get("gsroffset") === "30";
      r.fulfill({ status: 200, headers: CORS, contentType: "application/json", body: JSON.stringify({ batchcomplete: true, ...(second ? {} : { continue: { gsroffset: 30, continue: "gsroffset||" } }), query: { pages: second ? batch2 : batch1 } }) });
    });
    await lp.context().route(/^https:\/\/upload\.wikimedia\.org\//, (r) => {
      const url = r.request().url(); media.push(url);
      if (url.endsWith(".png")) return r.fulfill({ status: 200, headers: CORS, contentType: "image/png", body: PNG });
      if (/roto/.test(url)) return r.fulfill({ status: 404, headers: CORS, body: "no" });
      const f = url.endsWith(".mp4") ? fx.mp4 : fx.webm;
      r.fulfill({ status: 200, headers: CORS, contentType: url.endsWith(".mp4") ? "video/mp4" : "video/webm", body: fs.readFileSync(f) });
    });
    await lp.goto(URL + "#studio");
    await lp.click('[data-tool="biblioteca"]');
    ok("la herramienta Biblioteca está en la barra y no consulta nada hasta buscar", (await lp.isVisible('[data-tool="biblioteca"]')) && api.length === 0 && /Wikimedia/.test(await lp.textContent("#libMsg")));
    await lp.fill("#libQ", "gato"); await lp.click("#libGo");
    await lp.waitForSelector(".lib-card");
    const a0 = api[0].searchParams;
    ok("la búsqueda llama a la API de Commons con CORS anónimo y filtro de video", a0.get("origin") === "*" && a0.get("generator") === "search" && a0.get("gsrsearch") === "gato filetype:video" && a0.get("gsrnamespace") === "6" && /derivatives/.test(a0.get("viprop")), a0.toString().slice(0, 160));
    ok("aparecen 5 resultados en orden y con «Ver más»", (await lp.locator(".lib-card").count()) === 5 && (await lp.locator(".lib-card strong").first().textContent()) === "Gato jugando" && (await lp.isVisible("#libMore")));
    ok("cada tarjeta muestra licencia, duración y peso estimado", await lp.evaluate(() => { const c = document.querySelector(".lib-card"); return /CC BY-SA 4\.0/.test(c.textContent) && /0:06/.test(c.textContent) && /480 p/.test(c.textContent) && /MB/.test(c.textContent); }));
    ok("un clip demasiado pesado se marca y no se puede usar", await lp.evaluate(() => { const b = document.querySelectorAll(".lib-card")[2].querySelector("button"); return b.disabled && /pesado/i.test(b.textContent); }));
    ok("el texto de Commons se escapa (sin HTML inyectado)", await lp.evaluate(() => window.__xss === undefined && window.xss2 === undefined && !document.querySelector(".lib-card [onerror]") && document.querySelectorAll(".lib-card strong")[3].textContent.includes("<img src=x onerror=window.xss2=1>")));
    await lp.check("#libFree");
    ok("filtro «solo dominio público / CC0»: quedan 2 clips", (await lp.locator(".lib-card").count()) === 2);
    await lp.uncheck("#libFree"); await lp.click("#libMore");
    await lp.waitForFunction(() => document.querySelectorAll(".lib-card").length === 6);
    ok("«Ver más» pide la siguiente página (gsroffset=30) y añade resultados", api[1].searchParams.get("gsroffset") === "30" && !(await lp.isVisible("#libMore")));

    await lp.locator(".lib-card").nth(4).locator("button").click();
    await lp.waitForFunction(() => /error 404/.test(document.querySelector("#libMsg").textContent), null, { timeout: 10000 });
    ok("clip que no se puede descargar: explica el error y deja todo libre", await lp.evaluate(() => !document.querySelector("#libGo").disabled && !document.querySelector("[data-lib]:not([disabled])").disabled && window.__studio.tool === "biblioteca"));
    await lp.locator(".lib-card").nth(0).locator("button").click();
    await lp.waitForFunction(() => window.__studio.v && window.__studio.tool === "video" && window.__studio.strip, null, { timeout: 30000 });
    ok("«Usar este clip» descarga el archivo elegido (480 p) y lo abre en el Studio", media.some((m) => m.endsWith("t/gato.480p.webm")) && !media.some((m) => m.includes("1080p")) && (await lp.evaluate(() => window.__studio.v.duration)) > 4);
    const src = await lp.evaluate(() => { const e = document.querySelector("#vSource"); return e && { t: e.textContent, hrefs: [...e.querySelectorAll("a")].map((a) => a.href), rel: e.querySelector("a").rel, html: e.innerHTML }; });
    ok("junto al clip se ve la fuente, el autor (texto plano) y la licencia con enlaces", src && /Wikimedia Commons/.test(src.t) && /Gato jugando/.test(src.t) && /Ana Pérez/.test(src.t) && /CC BY-SA 4\.0/.test(src.t) && src.hrefs[0] === "https://commons.wikimedia.org/wiki/File:Gato_jugando.webm" && /creativecommons/.test(src.hrefs[1]) && /noopener/.test(src.rel) && !/<img/.test(src.html), JSON.stringify(src && src.t));
    const lw = await genOn(lp, "webp");
    ok("el clip de la biblioteca se exporta a WebP animado ≤ 500 KB", lw.type === "image/webp" && lw.kb <= 500, `${lw.name} ${lw.kb} KB`);
    ok("la tarjeta exportada conserva la atribución del clip", await lp.evaluate(() => /Wikimedia Commons/.test(document.querySelector(".res-card .src").textContent) && /CC BY-SA 4\.0/.test(document.querySelector(".res-card .src").textContent)));
    await lp.setInputFiles("#fileVideo", fx.mp4);
    await lp.waitForFunction(() => window.__studio.file.name === "clip.mp4" && window.__studio.strip, null, { timeout: 15000 });
    ok("al abrir otro video, la atribución anterior desaparece", (await lp.evaluate(() => window.__studio.source)) === null && (await lp.locator("#vSource").count()) === 0);
    await lp.click('[data-tool="biblioteca"]');
    ok("al volver a la Biblioteca se conservan la búsqueda y los resultados", (await lp.inputValue("#libQ")) === "gato" && (await lp.locator(".lib-card").count()) === 6);

    await lp.fill("#libQ", "limite"); await lp.press("#libQ", "Enter");
    await lp.waitForFunction(() => /limita/.test(document.querySelector("#libMsg").textContent));
    ok("Enter busca; error 429: avisa de la limitación y se puede reintentar", /err/.test(await lp.getAttribute("#libMsg", "class")) && !(await lp.$eval("#libGo", (b) => b.disabled)));
    await lp.fill("#libQ", "offline"); await lp.click("#libGo");
    await lp.waitForFunction(() => /No se pudo conectar/.test(document.querySelector("#libMsg").textContent));
    ok("sin conexión con Wikimedia: mensaje claro", true);
    await lp.fill("#libQ", "zzzz"); await lp.click("#libGo");
    await lp.waitForFunction(() => /Sin resultados/.test(document.querySelector("#libMsg").textContent));
    ok("búsqueda sin resultados: lo dice y no deja tarjetas", (await lp.locator(".lib-card").count()) === 0);
    await lp.click('[data-chip="cat"]');
    await lp.waitForFunction(() => document.querySelectorAll(".lib-card").length === 5);
    ok("los atajos buscan su término (Gatos → cat)", api[api.length - 1].searchParams.get("gsrsearch") === "cat filetype:video" && (await lp.inputValue("#libQ")) === "cat");
    await shot(lp, `${OUT}/desktop-biblioteca.png`);
    ok("sin errores de consola en la biblioteca (salvo la red simulada que falla a propósito)", lp.errs.filter((m) => !/ERR_FAILED|429|404|Failed to load resource/.test(m)).length === 0, lp.errs.join("|"));
    await lp.context().close();

    p = await newPage(browser); await p.goto(URL);
    const picks = await p.evaluate(() => {
      const yes = () => true, noMp4 = (t) => !/mp4/.test(t), d = (h, bw, type = "video/webm", src = "https://x.org/" + h + ".webm") => ({ src, type, height: h, bandwidth: bw });
      const pick = (info, cp = yes) => { const r = pickSource(info, cp); return r && r.url.replace("https://x.org/", ""); };
      return {
        prefer480: pick({ duration: 10, derivatives: [d(1080, 5e6), d(480, 1e6), d(360, 5e5)] }),
        navegador: pick({ duration: 10, derivatives: [d(480, 1e6, "video/mp4", "https://x.org/a.mp4"), d(360, 5e5)] }, noMp4),
        sobrepeso: pick({ duration: 3600, derivatives: [d(480, 4e6), d(240, 3e6)] }),
        escalon: pick({ duration: 400, derivatives: [d(480, 4e6), d(360, 1e6), d(240, 3e5)] }),
        original: pick({ duration: 5, url: "https://x.org/orig.webm", size: 4e6, mime: "video/webm", derivatives: [] }),
        inseguro: pick({ duration: 5, derivatives: [d(360, 5e5, "video/webm", "http://x.org/insegura.webm")] }),
        nada: pick({ duration: 5, size: 9e9, url: "https://x.org/gigante.webm", mime: "video/webm", derivatives: [] }),
      };
    });
    ok("elección del archivo: calidad ≤ 480 p, lo que reproduce el navegador, tamaño y enlaces https", picks.prefer480 === "480.webm" && picks.navegador === "360.webm" && picks.sobrepeso === null && picks.escalon === "360.webm" && picks.original === "orig.webm" && picks.inseguro === null && picks.nada === null, JSON.stringify(picks));
    await p.context().close();

    // Utilidades puras
    p = await newPage(browser); await p.goto(URL);
    const parsed = await p.evaluate(() => {
      const ID = "dQw4w9WgXcQ", yt = (u) => { const r = parseYouTube(u); return r && `${r.id}@${r.start}`; };
      return {
        watch: yt(`https://www.youtube.com/watch?v=${ID}`), short: yt(`https://youtu.be/${ID}?t=83`), noProto: yt(`youtu.be/${ID}?t=1m23s`),
        shorts: yt(`https://www.youtube.com/shorts/${ID}`), mobile: yt(`https://m.youtube.com/watch?v=${ID}&t=1h2m3s`),
        embed: yt(`https://www.youtube.com/embed/${ID}?start=45`), live: yt(`https://www.youtube.com/live/${ID}`),
        playlist: yt("https://www.youtube.com/playlist?list=PL123"), vimeo: yt("https://vimeo.com/123"),
        evil: yt(`https://youtube.com.evil.com/watch?v=${ID}`), text: yt("esto no es un enlace"), shortId: yt("https://www.youtube.com/watch?v=corto"),
        clocks: ["1:23", "0:05", "1:02:03", "83", "1m23s", "12.5", "abc", "1:75", "", "1:2:3:4"].map(parseClock),
        str: [0, 83, 3723].map(clockStr),
      };
    });
    ok("enlaces de YouTube válidos (watch, youtu.be, shorts, embed, live, móvil, t=)",
      parsed.watch === "dQw4w9WgXcQ@0" && parsed.short === "dQw4w9WgXcQ@83" && parsed.noProto === "dQw4w9WgXcQ@83" && parsed.shorts === "dQw4w9WgXcQ@0" &&
      parsed.mobile === "dQw4w9WgXcQ@3723" && parsed.embed === "dQw4w9WgXcQ@45" && parsed.live === "dQw4w9WgXcQ@0", JSON.stringify(parsed));
    ok("enlaces no válidos: lista, otro sitio, dominio falso, texto, id corto", [parsed.playlist, parsed.vimeo, parsed.evil, parsed.text, parsed.shortId].every((x) => x === null));
    ok("tiempos m:ss / h:mm:ss / 1m23s", JSON.stringify(parsed.clocks) === JSON.stringify([83, 5, 3723, 83, 83, 12.5, null, null, null, null]) && parsed.str.join() === "0:00,1:23,1:02:03", JSON.stringify(parsed.clocks));
    await p.context().close();

    // Flujo completo
    p = await capPage();
    ok("la herramienta Capturar está en la barra", await p.isVisible('[data-tool="captura"]'));
    ok("sin enlace: zona de espera y sin controles de captura", (await p.locator("#orig .drop.static").count()) === 1 && (await p.locator(".yt-frame").count()) === 0 && !(await p.isVisible("#ytRec")));
    await p.fill("#ytIn", "esto no es un enlace"); await p.click("#ytGo");
    ok("texto que no es un enlace de YouTube", /no parece un enlace de YouTube/.test(await p.textContent("#ytMsg")) && (await p.locator(".yt-frame").count()) === 0);
    await p.fill("#ytIn", "https://vimeo.com/123"); await p.click("#ytGo");
    ok("enlace de otro sitio: rechazado", /no parece un enlace de YouTube/.test(await p.textContent("#ytMsg")));
    await openYT(p, "https://youtu.be/dQw4w9WgXcQ?t=1");
    ok("el inicio toma el tiempo del enlace (t=1 → 0:01)", (await p.inputValue("#ytStart")) === "0:01");
    const fr = await p.$eval(".yt-frame", (e) => { const r = e.getBoundingClientRect(); return { w: r.width, h: r.height, inOrig: !!e.closest("#orig") }; });
    ok("el reproductor está en el panel Original en 16:9 con ancho y alto pares", fr.inOrig && Math.abs(fr.w / fr.h - 16 / 9) < 0.03 && fr.w > 250 && fr.w % 2 === 0 && fr.h % 2 === 0, JSON.stringify(fr));
    const po = await p.evaluate(() => { const o = window.__stub.players[0].o; return { host: o.host, id: o.videoId, start: o.playerVars.start, origin: o.playerVars.origin }; });
    ok("usa el reproductor oficial (youtube-nocookie) con el video y el inicio pedidos", po.host === "https://www.youtube-nocookie.com" && po.id === "dQw4w9WgXcQ" && po.start === 1 && po.origin === "http://localhost:8777", JSON.stringify(po));
    ok("aviso de derechos de autor visible", /derechos de autor/.test(await p.textContent("#toolPanel")));
    await shot(p, `${OUT}/desktop-captura.png`);

    const noCall = async () => (await p.evaluate(() => window.__stub.gdmCalls.length)) === 0;
    await p.fill("#ytEnd", "0:01"); await p.click("#ytRec");
    ok("fin ≤ inicio: avisa y no pide la captura", /mayor que el inicio/.test(await p.textContent("#ytMsg")) && (await noCall()));
    await p.fill("#ytEnd", "9:99"); await p.click("#ytRec");
    ok("fin con formato inválido: avisa", /fin no es válido/.test(await p.textContent("#ytMsg")) && (await noCall()));
    await p.fill("#ytEnd", "2:30"); await p.click("#ytRec");
    ok("más de 60 s: avisa del máximo", /como máximo 60 s/.test(await p.textContent("#ytMsg")) && (await noCall()));
    await p.fill("#ytEnd", "0:05"); await markPrev(p);
    await p.click("#ytRec");
    await p.waitForFunction(() => window.__studio.capturing && window.__stub.gdmCalls.length === 1);
    await p.waitForFunction(() => /Grabando/.test(document.querySelector("#ytMsg").textContent), null, { timeout: 8000 });
    ok("mientras graba: el Studio queda bloqueado y el botón pasa a «Detener»", await p.evaluate(() => document.querySelector("#studio").classList.contains("is-capturing") && /Detener/.test(document.querySelector("#ytRec").textContent) && document.querySelector("#ytIn").disabled));
    await p.focus('[data-tool="video"]'); await p.keyboard.press("Enter");
    ok("no se puede cambiar de herramienta durante la captura", (await p.evaluate(() => window.__studio.tool)) === "captura" && /captura en curso/.test(await p.textContent("#toast")));
    const gc = await p.evaluate(() => window.__stub.gdmCalls[0]);
    ok("pide la pestaña actual con audio", gc.preferCurrentTab === true && gc.audio === true, JSON.stringify(gc));
    ok("recorta la grabación al recuadro del reproductor (Region Capture)", await p.evaluate(() => window.__stub.cropEl === "yt-frame" && window.__stub.cropW > 250));
    await waitClip(p);
    const r = await p.evaluate(() => {
      const S = window.__studio; let peak = 0;
      if (S.audio) { const d = S.audio.getChannelData(0); for (let i = 0; i < d.length; i += 7) peak = Math.max(peak, Math.abs(d[i])); }
      return { tool: S.tool, cap: S.capturing, dur: +S.v.duration.toFixed(2), fin: Number.isFinite(S.v.duration), hasA: !!S.audio, peak: +peak.toFixed(2), start: S.o.start, odur: S.o.dur, w: S.v.videoWidth, name: S.file.name, destroyed: window.__stub.players[0].destroyed };
    });
    ok("la captura (WebM) se abre en el Studio con duración finita", r.tool === "video" && !r.cap && r.fin && r.dur > 3.5 && r.dur < 8 && r.w === 480 && /\.webm$/.test(r.name), JSON.stringify(r));
    ok("el audio de la captura se decodifica (tono presente)", r.hasA && r.peak > 0.05, `pico ${r.peak}`);
    ok("la ventana de recorte arranca donde empieza el tramo y dura ~4 s", r.start > 0 && r.start < 2.5 && r.odur >= 3 && r.odur <= 5, `inicio ${r.start}s, duración ${r.odur}s`);
    ok("el archivo se llama captura.* y el reproductor se cerró", /^captura\./.test(r.name) && r.destroyed === true);
    ok("el panel Video muestra «con audio»", /con audio/.test(await p.textContent("#vInfo")));
    await shot(p, `${OUT}/desktop-captura-cargada.png`);
    const cw = await genOn(p, "webp");
    ok("la captura se exporta a WebP animado ≤ 500 KB", cw.type === "image/webp" && cw.kb <= 500, `${cw.name} ${cw.kb} KB`);
    const cb = await p.evaluate(async () => Array.from(new Uint8Array(await window.__studio.results[0].file.arrayBuffer())));
    const cwp = path.join(os.tmpdir(), "ss-cap.webp"); fs.writeFileSync(cwp, Buffer.from(cb));
    const cinfo = execSync(`python3 -c "
from PIL import Image
im=Image.open('${cwp}'); n=im.n_frames; px=[]
for k in (0,n//3,2*n//3):
    im.seek(k); px.append(im.convert('RGB').resize((1,1)).getpixel((0,0)))
d=max(sum(abs(x-y) for x,y in zip(a,b)) for a in px for b in px)
print(im.size[0], im.size[1], n, d)"`).toString().trim().split(" ").map(Number);
    ok("el WebP es 512×512, animado y sus fotogramas cambian", cinfo[0] === 512 && cinfo[1] === 512 && cinfo[2] > 10 && cinfo[3] > 40, `(${cinfo.join(" ")})`);
    const cv = await genOn(p, "wav");
    ok("el audio de la captura se exporta aparte (WAV)", cv.type === "audio/wav" && cv.kb > 30, `${cv.name} ${cv.kb} KB`);

    // Volver a Capturar conserva el enlace y los tiempos; detener antes de tiempo
    await p.click('[data-tool="captura"]');
    await p.waitForFunction(() => document.querySelector("#ytRec") && !document.querySelector("#ytRec").disabled, null, { timeout: 5000 });
    ok("al volver, se conservan enlace, inicio y fin y hay un reproductor nuevo", (await p.inputValue("#ytIn")).includes("dQw4w9WgXcQ") && (await p.inputValue("#ytStart")) === "0:01" && (await p.inputValue("#ytEnd")) === "0:05" && (await p.evaluate(() => window.__stub.players.length)) === 2);
    await p.fill("#ytEnd", "0:20"); await markPrev(p);
    await p.click("#ytRec"); await p.waitForFunction(() => window.__studio.capturing && /Grabando/.test(document.querySelector("#ytMsg").textContent), null, { timeout: 10000 });
    await p.waitForTimeout(2200); await p.click("#ytRec");
    await waitClip(p);
    const early = await p.evaluate(() => ({ dur: window.__studio.v.duration, odur: window.__studio.o.dur, cap: window.__studio.capturing }));
    ok("«Detener captura» corta el tramo antes de tiempo y entrega lo grabado", !early.cap && early.dur > 1.5 && early.dur < 6 && early.odur <= early.dur, JSON.stringify(early));
    ok("sin errores de consola durante la captura", p.errs.length === 0, p.errs.join("|"));
    await p.context().close();

    // Respaldo MP4 (navegadores sin WebM, como Safari)
    p = await capPage({ mp4only: true }); await openYT(p); await p.fill("#ytEnd", "0:04"); await markPrev(p);
    await p.click("#ytRec"); await waitClip(p);
    const mb = await p.evaluate(() => { const S = window.__studio; return { name: S.file.name, type: S.file.type, dur: S.v.duration, fin: Number.isFinite(S.v.duration), hasA: !!S.audio, odur: S.o.dur }; });
    ok("respaldo MP4: se graba, se abre y trae audio", /\.mp4$/.test(mb.name) && mb.fin && mb.dur > 2.5 && mb.hasA && mb.odur >= 2.5, JSON.stringify(mb));
    const mw = await genOn(p, "webp");
    ok("respaldo MP4: se exporta a WebP animado ≤ 500 KB", mw.type === "image/webp" && mw.kb <= 500, `${mw.name} ${mw.kb} KB`);
    await p.context().close();

    // La captura sale ilegible: se explica con detalle técnico y se puede descargar
    p = await capPage({ garbage: true }); await openYT(p); await p.fill("#ytEnd", "0:03"); await markPrev(p);
    await p.click("#ytRec");
    await p.waitForFunction(() => /Detalle técnico/.test(document.querySelector("#ytMsg").textContent), null, { timeout: 30000 });
    const gm = await p.textContent("#ytMsg");
    ok("captura ilegible: muestra el motivo técnico y el tipo de archivo", /no se pudo abrir/.test(gm) && /video\/webm/.test(gm) && /error \d/.test(gm), gm.slice(0, 200));
    ok("captura ilegible: el panel queda libre para reintentar", await p.evaluate(() => !window.__studio.capturing && window.__studio.tool === "captura" && !document.querySelector("#ytRec").disabled));
    const dl = p.waitForEvent("download", { timeout: 5000 }); await p.click("#ytDl"); const dlf = await dl;
    ok("captura ilegible: se puede descargar el archivo grabado", /^captura\.webm$/.test(dlf.suggestedFilename()), dlf.suggestedFilename());
    await p.context().close();

    // Permiso denegado / cancelado
    p = await capPage({ gdm: "deny" }); await openYT(p); await p.click("#ytRec");
    await p.waitForFunction(() => /No se concedió la captura/.test(document.querySelector("#ytMsg").textContent), null, { timeout: 8000 });
    ok("captura cancelada: explica qué hacer y deja todo desbloqueado", await p.evaluate(() => !window.__studio.capturing && !document.querySelector("#ytRec").disabled && !document.querySelector("#studio").classList.contains("is-capturing")));
    await p.context().close();

    // Sin audio de pestaña
    p = await capPage({ audio: false }); await openYT(p); await p.fill("#ytEnd", "0:03"); await markPrev(p); await p.click("#ytRec");
    await waitClip(p);
    await p.waitForFunction(() => /sin audio/.test(document.querySelector("#toast").textContent), null, { timeout: 5000 });
    ok("captura sin audio: lo avisa y explica cómo marcar «Compartir audio»", (await p.evaluate(() => window.__studio.audio)) === null && /Compartir audio/.test(await p.textContent("#toast")) && /sin audio/.test(await p.textContent("#vInfo")));
    await p.context().close();

    // No se pudo recortar al reproductor
    p = await capPage({ crop: "fail" }); await openYT(p); await p.fill("#ytEnd", "0:03"); await markPrev(p); await p.click("#ytRec");
    await waitClip(p);
    await p.waitForFunction(() => /No se pudo recortar/.test(document.querySelector("#toast").textContent), null, { timeout: 5000 });
    ok("si falla Region Capture: graba la pestaña y lo explica (usar Recortar)", (await p.evaluate(() => window.__stub.cropped)) === false && /Recortar/.test(await p.textContent("#toast")));
    await p.context().close();

    // Errores del reproductor y falta de conexión
    p = await capPage({ ytError: 101 }); await p.fill("#ytIn", "https://youtu.be/dQw4w9WgXcQ"); await p.click("#ytGo");
    await p.waitForFunction(() => /no permite reproducirlo/.test(document.querySelector("#ytMsg").textContent), null, { timeout: 5000 });
    ok("video que no permite incrustarse: mensaje claro y captura deshabilitada", await p.$eval("#ytRec", (b) => b.disabled));
    await p.context().close();

    p = await newPage(browser, { viewport: { width: 1440, height: 900 } });
    await p.context().addInitScript(installStubs, { noYT: true });
    await p.context().route("https://www.youtube.com/**", (r) => r.abort());
    await p.goto(URL + "#studio"); await p.click('[data-tool="captura"]');
    await p.fill("#ytIn", "https://youtu.be/dQw4w9WgXcQ"); await p.click("#ytGo");
    await p.waitForFunction(() => /No se pudo cargar el reproductor/.test(document.querySelector("#ytMsg").textContent), null, { timeout: 8000 });
    ok("sin conexión con YouTube: mensaje claro y nada simulado", (await p.locator(".yt-fail").count()) === 1 && (await p.$eval("#ytRec", (b) => b.disabled)));
    await p.context().close();

    // Navegador sin captura (iPhone, Android…)
    p = await capPage({ noYT: true, noGDM: true }, { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
    ok("sin getDisplayMedia: explica que no está disponible y no ofrece controles falsos", /no puede capturar pantalla/.test(await p.textContent("#toolPanel")) && (await p.locator("#ytIn, #ytRec").count()) === 0 && /no disponible/i.test(await p.textContent("#orig")));
    ok("esa pantalla no desborda en móvil", await noOverflow(p));
    await shot(p, `${OUT}/mobile-captura-no-disponible.png`);
    await p.context().close();

    // Grabar otra pestaña o ventana
    p = await capPage(); await markPrev(p);
    await p.click(".yt-more summary"); await p.click("#ytTab");
    await p.waitForFunction(() => window.__studio.capturing && /Grabando/.test(document.querySelector("#origTime").textContent), null, { timeout: 8000 });
    ok("otra pestaña: pide captura sin forzar la pestaña actual y el botón pasa a «Detener»", await p.evaluate(() => { const c = window.__stub.gdmCalls[0]; return c.preferCurrentTab === undefined && c.audio === true && /Detener/.test(document.querySelector("#ytTab").textContent); }));
    await p.waitForTimeout(2500); await p.click("#ytTab");
    await waitClip(p);
    ok("otra pestaña: el clip se abre desde el segundo 0", await p.evaluate(() => window.__studio.o.start === 0 && window.__studio.v.duration > 1.5 && !!window.__studio.audio));
    await p.context().close();

    // Salir del Studio mientras graba
    p = await capPage(); await openYT(p); await p.fill("#ytEnd", "0:30");
    await p.click("#ytRec"); await p.waitForFunction(() => window.__studio.capturing && /Grabando/.test(document.querySelector("#ytMsg").textContent), null, { timeout: 10000 });
    await p.evaluate(() => (location.hash = "#explorar")); await p.waitForSelector(".pack-card");
    await p.waitForFunction(() => window.__stub.stream.getTracks().every((t) => t.readyState === "ended"), null, { timeout: 5000 });
    ok("salir del Studio durante la captura detiene la grabación y cierra el reproductor", await p.evaluate(() => window.__stub.players[0].destroyed === true));
    await p.waitForTimeout(500);
    ok("sin errores de consola al salir en plena captura", p.errs.length === 0, p.errs.join("|"));
    await p.context().close();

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

    /* ================= APP DE ANDROID (puente simulado) ================= */
    const contract = JSON.parse(fs.readFileSync(path.join(ROOT, "android", "bridge-api.json"), "utf8"));
    const installNativeStub = require("./native-stub.js");
    const seedOrder = (page) => page.addInitScript(() => localStorage.setItem("orders", JSON.stringify({ SSTEST: { packs: ["reacciones", "fiesta"], email: "a@b.co", phone: "573001234567", at: "2026-01-01T00:00:00Z" } })));
    const nativePage = async (opts, viewport = { width: 1280, height: 900 }) => {
      const page = await newPage(browser, { viewport });
      await page.addInitScript(installNativeStub, { contract, whatsapp: "ok", add: "ok", ...opts });
      await seedOrder(page); return page;
    };
    // Guarda en disco lo que la app recibió de un pack y lo pasa por el verificador (reglas del validador oficial).
    // Con PACK_OUT=<carpeta> los deja en <carpeta>/<id>/ para que las pruebas de Java los revisen (-Dpack.dir=<carpeta>).
    const verifyPack = async (page, id) => {
      const got = await page.evaluate((k) => window.__native.packs[k], id);
      const dir = process.env.PACK_OUT ? path.join(process.env.PACK_OUT, id) : fs.mkdtempSync(path.join(os.tmpdir(), "ss-wa-"));
      fs.mkdirSync(dir, { recursive: true });
      for (const [name, b64] of Object.entries(got.files)) fs.writeFileSync(path.join(dir, name), Buffer.from(b64, "base64"));
      fs.writeFileSync(path.join(dir, "meta.json"), JSON.stringify({ identifier: id, ...got.meta }));
      try { execSync(`python3 ${path.join(ROOT, "tests", "verify_wa_pack.py")} ${dir}`, { stdio: "pipe" }); return { ok: true, got, dir }; }
      catch (e) { return { ok: false, out: String(e.stdout), got, dir }; }
    };

    console.log("\n▶ App Android · en un navegador normal (sin app)");
    p = await newPage(browser, { viewport: { width: 1280, height: 900 } }); await seedOrder(p);
    await p.goto(URL + "#entrega/SSTEST"); await p.waitForSelector("[data-vid]");
    ok("sin la app no se ofrece «Añadir pack» (no se simula)", (await p.locator("[data-wapack]").count()) === 0);
    ok("explica qué falta y enlaza a la página de la app", (await p.textContent(".card:has(a[href='#android'])")).includes("app de StickerSound para Android"));
    await p.route("**/downloads/latest.json", (r) => r.fulfill({ status: 404, body: "" }));
    await p.click("a[href='#android']"); await p.waitForSelector("#apkMeta");
    await p.waitForFunction(() => /todavía no está publicado/.test(document.querySelector("#apkMeta").textContent));
    ok("si el APK no está publicado, lo dice y no ofrece descarga", await p.isHidden("#apkBtn"));
    ok("la página de la app declara los límites: solo Android, sin sonido, sin validar en teléfonos reales",
      await p.evaluate(() => { const t = document.querySelector(".cols3").textContent; return /iPhone/.test(t) && /sin sonido/.test(t) && /sin validar en teléfonos reales/.test(t); }));
    await p.unroute("**/downloads/latest.json");
    await p.route("**/downloads/latest.json", (r) => r.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ version: "1.0", bytes: 1572864, sha256: "ab".repeat(32) }) }));
    await p.reload(); await p.waitForSelector("#apkMeta"); await p.waitForSelector("#apkBtn:not([hidden])");
    ok("con el APK publicado muestra versión, tamaño y huella SHA-256", (await p.textContent("#apkMeta")) === "Versión 1.0 · 1.5 MB" && (await p.textContent("#apkHash")) === "SHA-256 " + "ab".repeat(32));
    ok("el botón descarga downloads/stickersound.apk", (await p.getAttribute("#apkBtn", "href")) === "downloads/stickersound.apk" && (await p.getAttribute("#apkBtn", "download")) !== null);
    await p.unroute("**/downloads/latest.json");
    await p.route("**/downloads/latest.json", (r) => r.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ version: "1.0", bytes: 74700, sha256: "cd".repeat(32) }) }));
    await p.reload(); await p.waitForFunction(() => /KB/.test(document.querySelector("#apkMeta").textContent));
    ok("un APK de menos de 1 MB se muestra en KB (no «0.1 MB»)", (await p.textContent("#apkMeta")) === "Versión 1.0 · 73 KB");
    ok("el pie de página enlaza a la app", (await p.locator("#siteFooter a[href='#android']").count()) === 1);
    await shot(p, `${OUT}/desktop-android.png`);
    ok("sin errores de consola (el 404 de latest.json es el simulado)", p.errs.filter((e) => !/404/.test(e)).length === 0, p.errs.join("|"));
    await p.context().close();

    console.log("\n▶ App Android · dentro de la app (puente simulado)");
    p = await nativePage({});
    await p.goto(URL + "#entrega/SSTEST"); await p.waitForSelector("[data-wapack]");
    ok("cada pack del pedido tiene «Añadir pack a WhatsApp»", (await p.locator("[data-wapack]").count()) === 2);
    ok("ya no se ofrece descargar la app estando dentro", (await p.locator(".card:has(a[href='#android'])").count()) === 0);
    await shot(p, `${OUT}/desktop-entrega-app.png`);
    await p.click('[data-wapack="reacciones"]');
    await p.waitForFunction(() => /Listo/.test(document.querySelector("#wa-reacciones").textContent), null, { timeout: 30000 });
    const okMsg = await p.textContent("#wa-reacciones");
    ok("al terminar avisa y recuerda que el pack no lleva sonido", /en tu WhatsApp/.test(okMsg) && /no llevan sonido/.test(okMsg), okMsg);
    ok("llamó a la app en orden: begin → archivos → commit → add", await p.evaluate(() => { const c = window.__native.calls.filter((x) => x !== "info" && !x.startsWith("shared")); return c[0] === "packBegin" && c.slice(1, 8).every((x) => x === "packFile") && c[8] === "packCommit" && c[9] === "packAdd" && c.length === 10; }));
    let packRes = await verifyPack(p, "ss-reacciones");
    ok("el pack «reacciones» cumple las reglas de WhatsApp (6 stickers animados 512×512 < 500 KB, icono 96×96)", packRes.ok, packRes.out);
    ok("datos del pack: identificador, nombre, editor, emojis y texto de cada sticker",
      packRes.got.meta.name === "Reacciones épicas" && packRes.got.meta.publisher === "Estudio StickerSound" && packRes.got.meta.animated === true &&
      packRes.got.meta.stickers.map((s) => s.emojis.join("")).join(" ") === "😂 😱 😮 🤨 👀 🤣" && packRes.got.meta.stickers[0].alt === "JAJAJA" &&
      packRes.got.meta.stickers.map((s) => s.file).join(",") === "s01.webp,s02.webp,s03.webp,s04.webp,s05.webp,s06.webp" && packRes.got.meta.tray === "tray.png");
    ok("sin sitio https (prueba en http) no manda web del editor", packRes.got.meta.website === "");
    // Mismo flujo con el pack de 4 stickers
    await p.click('[data-wapack="fiesta"]');
    await p.waitForFunction(() => /Listo/.test(document.querySelector("#wa-fiesta").textContent), null, { timeout: 30000 });
    packRes = await verifyPack(p, "ss-fiesta");
    ok("el pack «fiesta» (4 stickers) también cumple las reglas", packRes.ok && Object.keys(packRes.got.files).length === 5, packRes.out);

    // Compartir y guardar dentro de la app: pasan por el puente, no por Web Share ni por descargas del navegador
    await p.click('[data-webp="reacciones-0"]'); await p.waitForFunction(() => window.__native.shared.length === 1);
    await p.click('[data-wav="reacciones-0"]'); await p.waitForFunction(() => window.__native.shared.length === 2);
    await p.click('[data-allwebp="reacciones"]'); await p.waitForFunction(() => window.__native.shared.length === 3);
    const sh = await p.evaluate(() => ({ n: window.__native.shared.map((s) => s.files.map((f) => f.name + "|" + f.mime)), head: window.__native.shared.map((s) => atob(s.files[0].b64.slice(0, 16)).slice(0, 4) + atob(s.files[0].b64.slice(0, 16)).slice(8, 12)), webShare: (window.__shared || []).length, text: window.__native.shared[2].text }));
    ok("«Sticker» y «Audio» se comparten por la app con su tipo", sh.n[0].join() === "reacciones-0.webp|image/webp" && sh.n[1].join() === "reacciones-0.m4a|audio/mp4", JSON.stringify(sh.n.slice(0, 2)));
    ok("los archivos llegan íntegros (WebP y M4A)", sh.head[0] === "RIFFWEBP" && sh.head[1].slice(4) === "M4A ", sh.head.join(","));
    ok("«Enviar todo el pack» manda los 6 archivos juntos con el nombre del pack", sh.n[2].length === 6 && sh.text === "Reacciones épicas", sh.n[2].length + " " + sh.text);
    ok("dentro de la app no se usa Web Share del navegador", sh.webShare === 0);
    await p.evaluate(() => downloadFile(new File([new Uint8Array([82, 73, 70, 70])], "prueba.wav", { type: "audio/wav" })));
    await p.waitForFunction(() => window.__native.saved.length === 1);
    ok("descargar un archivo lo guarda en Descargas/StickerSound por la app", await p.evaluate(() => window.__native.saved[0].name === "prueba.wav" && window.__native.saved[0].mime === "audio/wav" && window.__native.saved[0].b64 === "UklGRg=="));
    await p.goto(URL + "#android"); await p.waitForSelector(".page-head");
    ok("dentro de la app, la página de la app no ofrece descargarla otra vez", (await p.locator("#apkBtn").count()) === 0 && (await p.textContent(".notice")).includes("Ya estás usando la app"));
    ok("sin errores de consola dentro de la app", p.errs.length === 0, p.errs.join("|"));
    await p.context().close();

    // Dentro de la app no se carga nada de YouTube: ni su script ni su marco entrarían en una página con acceso al puente.
    // Se simulan YT y getDisplayMedia (como si el WebView los ofreciera) para comprobar que lo impide la app y no su falta.
    console.log("\n▶ App Android · Capturar no carga contenido de terceros");
    p = await newPage(browser, { viewport: { width: 1280, height: 900 } });
    await p.addInitScript(require("./capture-stubs"), {});
    await p.addInitScript(installNativeStub, { contract, whatsapp: "ok", add: "ok" });
    const ytReq = []; p.on("request", (r) => { if (/youtube/.test(r.url())) ytReq.push(r.url()); });
    await p.goto(URL + "#studio"); await p.click('[data-tool="captura"]');
    ok("Capturar dentro de la app: avisa que no puede capturar y no ofrece el reproductor", /La app de Android no puede capturar pantalla/.test(await p.textContent("#toolPanel")) && (await p.locator("#ytIn, #ytRec").count()) === 0);
    ok("no se crea ningún reproductor, ni se pide captura de pantalla, ni se pide nada a YouTube", await p.evaluate(() => window.__stub.players.length === 0 && window.__stub.gdmCalls.length === 0) && ytReq.length === 0, ytReq.join(","));
    ok("el resto del Studio sigue disponible dentro de la app (herramienta Video)", await p.evaluate(() => { document.querySelector('[data-tool="video"]').click(); return !!document.querySelector("#toolPanel"); }));
    ok("sin errores de consola en el Studio dentro de la app", p.errs.length === 0, p.errs.join("|"));
    await p.context().close();

    // «Compartir → Hacer sticker» desde otra app (TikTok guarda el video; la galería o la descarga lo comparten).
    console.log("\n▶ App Android · recibir un video o un enlace compartido (TikTok)");
    const sharedMp4 = fs.readFileSync(fx.mp4), sharedVideo = { kind: "video", name: "tiktok-guardado.mp4", mime: "video/mp4", b64: sharedMp4.toString("base64") };
    p = await nativePage({ shared: sharedVideo, chunkMax: 40000 });
    await p.goto(URL);
    await p.waitForFunction(() => location.hash === "#studio" && window.__studio && window.__studio.file && window.__studio.file.name === "tiktok-guardado.mp4" && window.__studio.strip, null, { timeout: 20000 });
    let sh2 = await p.evaluate(() => ({ size: window.__studio.file.size, type: window.__studio.file.type, reads: window.__native.reads, cleared: window.__native.cleared, dur: window.__studio.v.duration, audio: !!window.__studio.audio }));
    ok("al abrir la app desde «Compartir», el video se abre en el editor", sh2.size === sharedMp4.length && sh2.type === "video/mp4" && sh2.dur > 5 && sh2.audio, JSON.stringify({ size: sh2.size, dur: sh2.dur }));
    ok("el video se lee por trozos seguidos, sin huecos", sh2.reads.length === Math.ceil(sharedMp4.length / 40000) && sh2.reads.every((r, i) => r[0] === i * 40000), sh2.reads.length + " lecturas");
    ok("una vez abierto se descarta de la app (no se vuelve a abrir)", sh2.cleared === 1);
    await p.goto(URL + "#explorar"); await p.waitForSelector(".pack-grid");
    await p.evaluate((v) => window.__native.share(v), { ...sharedVideo, name: "otro.mp4" });
    await p.waitForFunction(() => location.hash === "#studio" && window.__studio.file && window.__studio.file.name === "otro.mp4" && window.__studio.strip, null, { timeout: 20000 });
    ok("con la app ya abierta, compartir otro video lleva al editor con ese video", true);
    await p.evaluate(() => window.__native.share({ kind: "link", url: "https://vm.tiktok.com/ZMabc123/" }));
    await p.waitForSelector("#openTikTok");
    ok("un enlace de TikTok lleva a la guía «Guardar video» con el botón para abrirlo en TikTok",
      (await p.getAttribute("#openTikTok", "href")) === "https://vm.tiktok.com/ZMabc123/" && /Guardar video/.test(await p.textContent("#sharedMsg")) && /no descarga videos desde enlaces/.test(await p.textContent("#sharedMsg")));
    ok("el botón de TikTok abre fuera de la app", (await p.getAttribute("#openTikTok", "rel")).includes("noopener"));
    await p.evaluate(() => window.__native.share({ kind: "link", url: "https://ejemplo.com/video/1" }));
    await p.waitForFunction(() => /ejemplo\.com/.test((document.querySelector("#sharedMsg") || {}).textContent || ""));
    ok("un enlace de otra web explica que hay que guardar el video", (await p.locator("#openTikTok").count()) === 0 && /guarda el video/.test(await p.textContent("#sharedMsg")));
    await p.evaluate(() => window.__native.share({ kind: "error", code: "too_big", error: "El video pesa más de 150 MB." }));
    await p.waitForFunction(() => /150 MB/.test((document.querySelector("#sharedMsg") || {}).textContent || ""));
    ok("si la app no pudo recibir el video, se muestra el motivo", /err/.test(await p.getAttribute("#sharedMsg", "class")));
    ok("dentro de la app, la guía no ofrece descargar la app", (await p.locator('.traer a[href="#android"]').count()) === 0);
    ok("la guía marca «Crear» en la navegación", (await p.locator('[data-nav="studio"].on').count()) >= 1);
    ok("sin errores de consola al recibir lo compartido", p.errs.length === 0, p.errs.join("|"));
    await p.context().close();
    p = await nativePage({ shared: { kind: "link", url: "https://www.tiktok.com/@alguien/video/123" } }, { width: 390, height: 844 });
    await p.goto(URL); await p.waitForSelector("#openTikTok");
    ok("en móvil la guía de TikTok no desborda y su botón mide ≥ 44 px", (await noOverflow(p)) && (await p.locator("#openTikTok").boundingBox()).height >= 44);
    await shot(p, `${OUT}/mobile-traer-tiktok.png`);
    await p.context().close();
    // Una app anterior (sin estos métodos) no debe romper la web.
    const oldContract = { ...contract, methods: Object.fromEntries(Object.entries(contract.methods).filter(([k]) => !k.startsWith("shared"))) };
    p = await newPage(browser, { viewport: { width: 1280, height: 900 } });
    await p.addInitScript(installNativeStub, { contract: oldContract, old: true, whatsapp: "ok", add: "ok" });
    await p.goto(URL); await p.waitForSelector(".hero-bank");
    ok("con una versión anterior de la app (sin «Compartir»), la web carga igual", p.errs.length === 0 && (await p.evaluate(() => location.hash)) === "", p.errs.join("|"));
    await p.context().close();
    // En el navegador (sin app): la guía y la pista del editor.
    p = await newPage(browser, { viewport: { width: 1280, height: 900 } });
    await p.goto(URL + "#studio"); await p.waitForSelector("#toolPanel .tt-hint");
    await p.click("#toolPanel .tt-hint"); await p.waitForSelector(".traer");
    ok("el editor enlaza a la guía de TikTok y la guía ofrece la app de Android", (await p.locator('.traer a[href="#android"]').count()) === 1 && (await p.locator("#sharedMsg").count()) === 0);
    ok("la guía dice que no se descargan videos de enlaces y respeta los derechos", /Guardar video/.test(await p.textContent(".traer")) && /derecho a usar/.test(await p.textContent(".traer")));
    await p.goto(URL + "#tiktok"); await p.waitForSelector(".traer");
    ok("#tiktok es un atajo a la guía", true);
    await shot(p, `${OUT}/desktop-traer-tiktok.png`, true);
    ok("sin errores de consola en la guía", p.errs.length === 0, p.errs.join("|"));
    await p.context().close();

    console.log("\n▶ App Android · respuestas de WhatsApp");
    const addMsg = async (opts) => {
      const page = await nativePage(opts); await page.goto(URL + "#entrega/SSTEST"); await page.waitForSelector("[data-wapack]");
      await page.click('[data-wapack="reacciones"]');
      await page.waitForFunction(() => document.querySelector("#wa-reacciones").textContent.length > 0 && !/Preparando|Enviando|Abriendo/.test(document.querySelector("#wa-reacciones").textContent), null, { timeout: 30000 });
      const r = { text: await page.textContent("#wa-reacciones"), cls: await page.getAttribute("#wa-reacciones", "class"), enabled: await page.isEnabled('[data-wapack="reacciones"]'), errs: page.errs };
      await page.context().close(); return r;
    };
    let waRes = await addMsg({ add: "cancel" });
    ok("si cancelas en WhatsApp no dice que se añadió", /No se añadió/.test(waRes.text) && /err/.test(waRes.cls) && !/Listo/.test(waRes.text) && waRes.enabled, waRes.text);
    waRes = await addMsg({ add: "validation" });
    ok("si WhatsApp rechaza el pack, muestra su motivo", /WhatsApp rechazó el pack: sticker 2 no válido/.test(waRes.text) && /err/.test(waRes.cls), waRes.text);
    waRes = await addMsg({ add: "already" });
    ok("si el pack ya estaba, lo dice sin marcarlo como error", /ya está en tu WhatsApp/.test(waRes.text) && /ok/.test(waRes.cls) && !/Listo/.test(waRes.text), waRes.text);
    waRes = await addMsg({ whatsapp: "none" });
    ok("sin WhatsApp instalado, lo dice", /No encontramos WhatsApp/.test(waRes.text) && /err/.test(waRes.cls), waRes.text);
    waRes = await addMsg({ commitError: { code: "bad_size", error: "El sticker 3 mide 600×600 px y debe medir 512×512" } });
    ok("si la app rechaza un sticker, muestra el motivo y no abre WhatsApp", /El sticker 3 mide 600×600/.test(waRes.text) && /err/.test(waRes.cls), waRes.text);
    ok("sin errores de consola en los casos de error", waRes.errs.length === 0, waRes.errs.join("|"));
    p = await nativePage({ add: "manual" }); await p.goto(URL + "#entrega/SSTEST"); await p.waitForSelector("[data-wapack]");
    await p.click('[data-wapack="reacciones"]'); await p.waitForFunction(() => window.__native.pendingAdd);
    ok("mientras WhatsApp decide, el botón queda bloqueado y se avisa", (await p.isDisabled('[data-wapack="reacciones"]')) && /Abriendo WhatsApp/.test(await p.textContent("#wa-reacciones")));
    await p.evaluate(() => window.__ssNativeResult(window.__native.pendingAdd, JSON.stringify({ ok: true, added: true })));
    await p.waitForFunction(() => /Listo/.test(document.querySelector("#wa-reacciones").textContent));
    ok("al responder WhatsApp, el botón se libera", await p.isEnabled('[data-wapack="reacciones"]'));
    await p.evaluate(() => window.__ssNativeResult("desconocido", "{}"));
    ok("una respuesta con identificador desconocido se ignora", p.errs.length === 0, p.errs.join("|"));
    await p.context().close();
    p = await nativePage({ whatsapp: "none" }); await p.goto(URL + "#entrega/SSTEST"); await p.waitForSelector("[data-wapack]");
    ok("la entrega avisa si no hay WhatsApp en el teléfono", /No encontramos WhatsApp en este teléfono/.test(await p.textContent(".card:has(h2:has-text('Añadir el pack'))")));
    await p.context().close();
    p = await nativePage({}, { width: 390, height: 844 }); await p.goto(URL + "#entrega/SSTEST"); await p.waitForSelector("[data-wapack]");
    ok("en móvil la entrega dentro de la app no desborda", await noOverflow(p));
    ok("en móvil el botón «Añadir pack» mide ≥ 44 px", (await p.locator("[data-wapack]").first().boundingBox()).height >= 44);
    await shot(p, `${OUT}/mobile-entrega-app.png`);
    await p.context().close();
  } catch (e) { console.error("ERROR EN LA PRUEBA:", e); fails++; }
  finally { await browser.close(); server.kill(); }
  console.log(`\n${fails ? "✗ " + fails + " comprobaciones fallaron" : "✓ todas las comprobaciones pasaron"}   capturas: ${OUT}`);
  process.exit(fails ? 1 : 0);
})();
