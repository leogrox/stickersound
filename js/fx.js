"use strict";
/* Efectos visuales: aparición escalonada al desplazarse, foco de luz que sigue al puntero en las tarjetas y nebulosa de la
   portada que reacciona al ratón. Solo presentación: no cambia ningún contenido. Si el sistema pide menos movimiento,
   no se activa nada (y el CSS deja todo quieto y visible). */
(() => {
  const reduce = matchMedia("(prefers-reduced-motion: reduce)");
  if (reduce.matches) return;
  const SKIP = new Set(["studio", "carrito", "pago", "entrega"]); // pantallas de trabajo: sin animaciones de entrada
  const SEL = ".hb-center > *, .wall, .create-l > *, .hero-r, .perks > li, .sec-head, .sec > h2, .steps > *, .pack-grid > *, .creator-grid > *, .cols3 > *, .profile, .pack-page > *, #app > .card";
  const io = "IntersectionObserver" in window ? new IntersectionObserver((entries) => {
    for (const e of entries) if (e.isIntersecting) { e.target.classList.add("rv-in"); io.unobserve(e.target); }
  }, { rootMargin: "0px 0px -6% 0px" }) : null;

  let lastHash = null;
  function scan() {
    const view = document.body.dataset.view;
    if (!io || SKIP.has(view)) return;
    // Solo al cambiar de pantalla: si la misma pantalla se repinta (p. ej. al añadir al carrito) no vuelve a animarse.
    const fresh = location.hash !== lastHash;
    lastHash = location.hash;
    const seen = new Map();
    for (const el of document.querySelectorAll(SEL)) {
      if (el.classList.contains("rv")) continue;
      el.classList.add("rv");
      if (!fresh) { el.classList.add("rv-in"); continue; }
      const n = seen.get(el.parentNode) ?? 0; seen.set(el.parentNode, n + 1);
      el.style.setProperty("--d", `${Math.min(n, 7) * 70}ms`);
      io.observe(el);
    }
    const hero = document.querySelector(".hero");
    if (hero) heroIO?.observe(hero);
    if (fresh) document.querySelectorAll("[data-count]").forEach(countUp);
  }
  // Cifras de la portada: cuentan desde 0 hasta el valor real (el HTML ya trae el valor final).
  function countUp(el) {
    const end = Number(el.dataset.count), t0 = performance.now(), dur = 1400;
    if (!(end > 0)) return;
    const tick = (t) => {
      const k = Math.min(1, (t - t0) / dur), v = Math.round(end * (1 - Math.pow(1 - k, 3)));
      el.textContent = v.toLocaleString("es");
      if (k < 1 && el.isConnected) requestAnimationFrame(tick);
    };
    el.textContent = "0"; requestAnimationFrame(tick);
  }
  // Buscador de la portada: el ejemplo del marcador va cambiando.
  const HINTS = ["Busca «risa»…", "Busca «drama»…", "Busca «viernes»…", "Busca «fiesta»…", "Busca «miedo»…", "Busca «dale»…"];
  let hint = 0;
  setInterval(() => {
    const q = document.getElementById("hq");
    if (!q || q.value || document.activeElement === q || document.hidden) return;
    hint = (hint + 1) % HINTS.length; q.placeholder = HINTS[hint];
  }, 2600);
  const heroIO = "IntersectionObserver" in window ? new IntersectionObserver((es) => es.forEach((e) => e.target.classList.toggle("fx-pause", !e.isIntersecting))) : null;
  new MutationObserver(scan).observe(document.getElementById("app"), { childList: true });

  // Foco de luz en tarjetas y paralaje de la nebulosa, una vez por fotograma.
  let ev = null;
  addEventListener("pointermove", (e) => {
    if (e.pointerType === "touch") return;
    if (!ev) requestAnimationFrame(() => {
      const { clientX: x, clientY: y, target } = ev; ev = null;
      const card = target.closest?.(".pack-card, .creator-card, .step, .info-card");
      if (card) { const r = card.getBoundingClientRect(); card.style.setProperty("--mx", `${x - r.left}px`); card.style.setProperty("--my", `${y - r.top}px`); }
      const hero = document.querySelector(".hero");
      if (hero) { hero.style.setProperty("--px", (x / innerWidth * 2 - 1).toFixed(3)); hero.style.setProperty("--py", (y / innerHeight * 2 - 1).toFixed(3)); }
    });
    ev = e;
  }, { passive: true });
})();
