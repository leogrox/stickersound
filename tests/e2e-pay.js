/* Pasarela de pago de extremo a extremo en un navegador real. Uso:
     NODE_PATH=<playwright>:<carpeta con @electric-sql/pglite> node tests/e2e-pay.js
   La web de verdad (js/*.js) habla por HTTP con las funciones de pago de verdad (supabase/functions/_shared) sobre PostgreSQL
   real en memoria (tests/pay-server.mjs). Lo único simulado es Stripe: su API y su página de pago (un HTML de prueba servido
   en checkout.stripe.com solo dentro de este test, que al «pagar» hace llegar el webhook firmado). js/config.js se sustituye
   aquí para apuntar al servidor de pruebas; en el sitio publicado payApi sigue vacío. */
const { chromium } = require("playwright");
const fs = require("fs"), os = require("os"), path = require("path"), http = require("http");

const ROOT = path.resolve(__dirname, ".."), PORT = 8779, SITE = `http://localhost:${PORT}/`;
const OUT = process.env.SHOTS || fs.mkdtempSync(path.join(os.tmpdir(), "ss-pay-"));
let fails = 0;
const ok = (name, cond, extra = "") => { console.log(`${cond ? "  ✓" : "  ✗ FALLA"} ${name}${extra ? "  " + extra : ""}`); if (!cond) fails++; };
const MIME = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".woff2": "font/woff2", ".svg": "image/svg+xml", ".json": "application/json" };

function staticServer() {
  const server = http.createServer((req, res) => {
    const file = path.join(ROOT, decodeURIComponent(new URL(req.url, SITE).pathname).replace(/\/$/, "/index.html"));
    if (!file.startsWith(ROOT) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) { res.writeHead(404); return res.end(); }
    res.writeHead(200, { "content-type": MIME[path.extname(file)] || "application/octet-stream" });
    fs.createReadStream(file).pipe(res);
  });
  return new Promise((r) => server.listen(PORT, r)).then(() => server);
}

const hostedPage = () => `<!doctype html><meta charset="utf-8"><title>Página de pago simulada</title>
<h1>Página de pago simulada (solo en pruebas)</h1><p id="amt">…</p>
<button id="pay">Pagar con tarjeta de prueba</button> <button id="cancel">Cancelar</button>
<script>
const id = location.pathname.split("/").pop(), api = "";
const info = fetch(api + "/__stripe/info?session=" + id).then((r) => r.json());
info.then((i) => (document.getElementById("amt").textContent = "Total: " + (i.amount_cents / 100).toFixed(2) + " USD"));
document.getElementById("pay").onclick = async () => { const r = await (await fetch(api + "/__stripe/pay?session=" + id, { method: "POST" })).json(); location.href = r.success_url; };
document.getElementById("cancel").onclick = async () => { location.href = (await info).cancel_url; };
</script>`;

(async () => {
  const server = await staticServer();
  const { startPayServer } = await import("./pay-server.mjs");
  const pay = await startPayServer({ siteUrl: SITE });
  const browser = await chromium.launch();
  const action = (name, session) => fetch(`${pay.url}/__stripe/${name}?session=${session}`, { method: "POST" }).then((r) => r.json());
  const lastSession = () => [...pay.sessions.keys()].pop();
  const orderRow = async (id) => (await pay.pg.query("select status, amount_cents, email from public.orders where id = $1", [id])).rows[0];

  async function newPage(opts = {}, config = { payApi: pay.url, payName: "Stripe", supportEmail: "ayuda@example.com" }) {
    const ctx = await browser.newContext(opts), errs = [];
    await ctx.route("**/js/config.js", (r) => r.fulfill({ contentType: "text/javascript", body: `const CONFIG = ${JSON.stringify(config)};` }));
    await ctx.route("https://checkout.stripe.com/**", (r) => r.fulfill({ contentType: "text/html", body: hostedPage() }));
    // Las acciones de la página de pago de mentira llegan al servidor de pruebas por aquí (mismo origen, sin CORS).
    await ctx.route("https://checkout.stripe.com/__stripe/**", async (r) => {
      const u = new URL(r.request().url()), res = await fetch(pay.url + u.pathname + u.search, { method: "POST" });
      r.fulfill({ status: res.status, contentType: "application/json", body: await res.text() });
    });
    const page = await ctx.newPage();
    page.on("pageerror", (e) => errs.push(e.message));
    page.on("console", (m) => m.type() === "error" && errs.push(m.text()));
    page.errs = errs; return page;
  }
  const checkout = async (p, packs, email = "comprador@example.com") => {
    await p.goto(SITE); await p.evaluate((c) => localStorage.setItem("cart", JSON.stringify(c)), packs);
    await p.goto(SITE + "#carrito"); await p.reload();
    await p.fill("#ckEmail", email);
    await p.click("#checkout .btn.xl");
  };
  const shot = async (p, name) => { await p.evaluate(() => window.scrollTo(0, 0)); await p.waitForTimeout(150); await p.screenshot({ path: `${OUT}/pay-${name}.png`, fullPage: true }); };
  const hashOf = (p) => p.evaluate(() => location.hash);

  try {
    /* ---------- 1. Compra completa ---------- */
    console.log("▶ Compra completa en el navegador");
    let p = await newPage({ viewport: { width: 1440, height: 900 } });
    await p.goto(SITE + "#pack/reacciones");
    ok("ficha de pack: ya no dice «demostración», habla de Stripe", /Stripe/.test(await p.textContent("main")) && !/demostración/i.test(await p.textContent("main")));
    ok("pie de página: describe los pagos reales", /Los pagos se cobran en la página segura de Stripe/.test(await p.textContent("#siteFooter")));
    await p.click("[data-add=reacciones]");
    await p.goto(SITE + "#carrito");
    ok("carrito real: botón «Pagar · …», aviso de Stripe y sin texto de demostración", /^Pagar · /.test((await p.textContent("#checkout .btn.xl")).trim()) && /no ve ni guarda los datos de tu tarjeta/.test(await p.textContent("#checkout")) && !/demostración/i.test(await p.textContent("main")));
    ok("el teléfono es opcional en el pago real", (await p.$eval("#ckPhone", (e) => e.required)) === false);
    await shot(p, "carrito");
    await p.fill("#ckEmail", "comprador@example.com");
    await p.click("#checkout .btn.xl");
    await p.waitForURL("https://checkout.stripe.com/**");
    ok("el botón lleva a la página de pago de Stripe", true, p.url());
    await p.waitForFunction(() => /Total: /.test(document.getElementById("amt").textContent));
    ok("la página de pago muestra el precio fijado por el servidor (1,99)", /Total: 1\.99 USD/.test(await p.textContent("#amt")));
    const order1 = (await pay.pg.query("select id, status, email from public.orders")).rows[0];
    ok("el pedido está pendiente en la base de datos, con el correo normalizado", order1.status === "pending" && order1.email === "comprador@example.com");
    await p.click("#pay");
    await p.waitForURL(/#entrega\/[0-9a-f-]{36}\.[A-Za-z0-9_-]{43}$/, { timeout: 15000 });
    ok("al volver de Stripe la web confirma el pago y abre la entrega", true);
    const link = p.url();
    ok("el token ya no queda en la dirección como parámetro (?pago=)", new URL(link).search === "", new URL(link).search);
    await p.waitForSelector("[data-allwebp]");
    ok("la entrega dice «pago confirmado» y muestra los 6 stickers del pack", /pago confirmado/.test(await p.textContent(".page-head")) && (await p.locator(".stickers.deliver .st-tile").count()) === 6);
    const st = await p.evaluate(() => ({ cart: JSON.parse(localStorage.getItem("cart")), orders: JSON.parse(localStorage.getItem("orders")) }));
    ok("el carrito se vació y el pedido quedó guardado como pagado", st.cart.length === 0 && Object.values(st.orders).some((o) => o.real && o.paid && o.packs[0] === "reacciones"));
    ok("en la base de datos el pedido está pagado por 199 centavos", JSON.stringify(await orderRow(order1.id)) === JSON.stringify({ status: "paid", amount_cents: 199, email: "comprador@example.com" }));
    await shot(p, "entrega");
    ok("sin errores de consola en la compra", p.errs.length === 0, p.errs.join(" | "));
    await p.context().close();

    /* ---------- 2. Recuperar la compra desde otro dispositivo ---------- */
    console.log("▶ Otro dispositivo, enlace incompleto y token falso");
    let q = await newPage();
    await q.goto(link); await q.waitForSelector("[data-allwebp]");
    ok("el enlace de entrega abre los packs pagados en un navegador sin datos", (await q.locator(".stickers.deliver .st-tile").count()) === 6 && /pago confirmado/.test(await q.textContent(".page-head")));
    ok("el enlace de WhatsApp que se ofrece lleva la llave del pedido", decodeURIComponent(await q.getAttribute("a[href*='wa.me']", "href")).includes(link.split("#")[1]));
    await q.context().close();
    q = await newPage();
    await q.goto(SITE + "#entrega/" + link.split("#entrega/")[1].replace(/.$/, (c) => (c === "A" ? "B" : "A")));
    await q.waitForSelector("#payState");
    ok("un token equivocado no entrega nada: «No encontramos este pedido»", /No encontramos este pedido/.test(await q.textContent("main")) && (await q.locator("[data-allwebp]").count()) === 0);
    await q.goto(SITE + "#entrega/" + link.split("#entrega/")[1].split(".")[0]);
    ok("el número de pedido sin la llave tampoco entrega nada", /Pedido no encontrado/.test(await q.textContent("main")));
    await q.context().close();

    /* ---------- 3. Cancelar y pagar más tarde ---------- */
    console.log("▶ Cancelar en Stripe, y pago que llega mientras la web espera");
    p = await newPage({ viewport: { width: 390, height: 844 } });
    await checkout(p, ["animo"]);
    await p.waitForURL("https://checkout.stripe.com/**");
    await p.click("#cancel");
    await p.waitForURL(/#carrito$/);
    ok("cancelar en Stripe devuelve al carrito sin vaciarlo", (await p.locator("#checkout").count()) === 1 && /Pago cancelado/.test(await p.textContent("#toast")));
    ok("el carrito avisa de que hay un pago en curso", /Tienes un pago en curso/.test(await p.textContent("main")));
    await p.click("a:has-text('comprueba tu pago')");
    await p.waitForSelector("#payState");
    ok("«comprueba tu pago» muestra «Confirmando tu pago» con barra de progreso y aviso accesible", /Confirmando tu pago/.test(await p.textContent("h1")) && (await p.getAttribute("#payState", "role")) === "status" && (await p.locator(".bar-ind").count()) === 1);
    ok("la pantalla de espera no desborda en móvil", await p.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1));
    await shot(p, "espera-movil");
    const orderId3 = (await hashOf(p)).split("/")[1];
    await action("pay", lastSession());
    await p.waitForURL(/#entrega\//, { timeout: 15000 });
    await p.waitForSelector("[data-allwebp]");
    ok("el pago llegó mientras se esperaba y la web pasó sola a la entrega", (await orderRow(orderId3)).status === "paid" && (await p.locator(".stickers.deliver .st-tile").count()) === 6);
    await p.context().close();

    /* ---------- 4. Caducado y reembolsado ---------- */
    console.log("▶ Sesión caducada y pedido reembolsado");
    p = await newPage();
    await checkout(p, ["fiesta"]);
    await p.waitForURL("https://checkout.stripe.com/**");
    await action("expire", lastSession());
    await p.goto(SITE + "#carrito");
    await p.click("a:has-text('comprueba tu pago')");
    await p.waitForFunction(() => /caducó/.test(document.querySelector("h1").textContent), null, { timeout: 15000 });
    ok("una sesión de pago caducada lo dice y ofrece volver al carrito", (await p.locator("a.btn:has-text('Volver al carrito')").count()) === 1 && /No se completó ningún pago/.test(await p.textContent("#payState")));
    await p.context().close();
    p = await newPage();
    await p.goto(link);
    await p.waitForSelector("[data-allwebp]");
    await action("refund", [...pay.sessions.keys()][0]);
    await p.goto(SITE + "#carrito"); await p.goto(link);
    await p.waitForFunction(() => /reembolsado/i.test(document.querySelector("h1").textContent));
    ok("un pedido reembolsado deja de entregar los packs", (await p.locator("[data-allwebp]").count()) === 0 && /ya no da acceso/.test(await p.textContent("#payState")));
    await p.context().close();

    /* ---------- 5. Errores ---------- */
    console.log("▶ Errores en el pago");
    const spam = "spam@example.com";
    for (let i = 0; i < 5; i++) await fetch(pay.url + "/create-checkout", { method: "POST", headers: { "content-type": "application/json", origin: "http://localhost:8779" }, body: JSON.stringify({ email: spam, packs: ["animo"] }) });
    p = await newPage();
    await checkout(p, ["animo"], spam);
    await p.waitForSelector("#payMsg:not([hidden])");
    ok("demasiados pagos pendientes: mensaje claro y el botón vuelve a estar disponible", /varios pagos sin terminar/.test(await p.textContent("#payMsg")) && (await p.getAttribute("#payMsg", "role")) === "alert" && !(await p.$eval("#checkout .btn.xl", (b) => b.disabled)) && /^Pagar · /.test((await p.textContent("#checkout .btn.xl")).trim()));
    await p.context().close();
    p = await newPage();
    await p.context().route("**/create-checkout", (r) => r.abort());
    await checkout(p, ["animo"]);
    await p.waitForSelector("#payMsg:not([hidden])");
    ok("sin conexión con el servidor de pagos: lo explica y se puede reintentar", /No hay conexión con el servidor de pagos/.test(await p.textContent("#payMsg")) && !(await p.$eval("#checkout .btn.xl", (b) => b.disabled)));
    await p.context().close();

    /* ---------- 6. Direcciones manipuladas ---------- */
    console.log("▶ Direcciones manipuladas");
    p = await newPage();
    let statusCalls = 0;
    await p.context().route("**/order-status", (r) => { statusCalls++; r.continue(); });
    for (const hash of ["#pago/%22%3E%3Cimg%20src=x%20onerror=window.__xss=1%3E.abc", "#entrega/%22%20onmouseover=%22window.__xss=1.%22", "#entrega/__proto__", "#entrega/constructor", "#pago/__proto__.x"]) {
      await p.goto(SITE + hash); await p.reload(); await p.waitForTimeout(300);
      const r = await p.evaluate(() => ({ xss: !!window.__xss, injected: !!document.querySelector("main img[src='x'], main [onmouseover]"), blank: document.querySelector("main").textContent.trim().length === 0, text: document.querySelector("main").textContent }));
      ok(`${decodeURIComponent(hash).slice(0, 42)}: no inyecta nada y dice «no encontrado»`, !r.xss && !r.injected && !r.blank && /no encontr/i.test(r.text));
    }
    ok("las direcciones mal formadas no llegan a consultar al servidor", statusCalls === 0, `${statusCalls} consultas`);
    const fakeId = "12345678-1234-4234-8234-123456789abc", fakeKey = "k".repeat(43);
    await p.context().route("**/order-status", (r) => r.abort());
    await p.goto(SITE + `#entrega/${fakeId}.${fakeKey}`); await p.reload();
    await p.waitForSelector("a:has-text('vuelve a intentarlo')");
    ok("sin conexión, la entrega avisa y el enlace de reintento es exactamente el del pedido", (await p.getAttribute("a:has-text('vuelve a intentarlo')", "href")) === `#entrega/${fakeId}.${fakeKey}`);
    await p.context().close();

    /* ---------- 7. Sin servidor configurado la tienda sigue siendo de demostración ---------- */
    console.log("▶ Sin payApi: demostración honesta");
    p = await newPage({}, { payApi: "", supportEmail: "" });
    await p.goto(SITE); await p.evaluate(() => localStorage.setItem("cart", JSON.stringify(["animo"])));
    await p.goto(SITE + "#carrito"); await p.reload();
    ok("sin payApi el carrito sigue diciendo «Pago de demostración» y no ofrece pagar", /Pago de demostración/.test(await p.textContent("#checkout")) && /Confirmar pedido de prueba/.test(await p.textContent("#checkout .btn.xl")));
    await p.goto(SITE + "#pago/" + "0".repeat(8) + "-0000-4000-8000-" + "0".repeat(12) + "." + "x".repeat(43));
    ok("sin payApi la ruta #pago no consulta nada: «No encontramos este pedido»", /No encontramos este pedido/.test(await p.textContent("main")));
    await p.context().close();
  } catch (e) { console.error("ERROR EN LA PRUEBA:", e); fails++; }
  finally { await browser.close(); server.close(); await pay.close(); }
  console.log(`\n${fails ? "✗ " + fails + " comprobaciones fallaron" : "✓ todas las comprobaciones pasaron"}   capturas: ${OUT}`);
  process.exit(fails ? 1 : 0);
})();
