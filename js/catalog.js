/* Catálogo de demostración: packs y perfiles de ejemplo hechos con el propio motor (emoji + sonido sintetizado). */

const CREATORS = [
  { id: "estudio", name: "Estudio StickerSound", handle: "@estudio", emoji: "🎛️", color: "#16a34a",
    bio: "Packs de reacciones y humor para el grupo de WhatsApp, con sonidos sintetizados sin derechos de autor." },
  { id: "gatolab", name: "Gato Lab", handle: "@gatolab", emoji: "😼", color: "#7c3aed",
    bio: "Animales con mucha actitud: cada sticker lleva un sonido pensado para hacer reír." },
  { id: "fiestera", name: "Fiestera", handle: "@fiestera", emoji: "🥳", color: "#d97706",
    bio: "Cumpleaños, fútbol, buenos días y todo lo que se comenta en el chat familiar." },
];
const creatorById = (id) => CREATORS.find((c) => c.id === id);

const PACK_CATS = ["Reacciones", "Animales", "Frases", "Emoticones", "Trabajo", "Amor", "Deportes"];
const BG = {
  violeta: "linear-gradient(135deg,#c7b8ff,#8fa8ff)", verde: "linear-gradient(135deg,#bff0c8,#7fd6a0)",
  azul: "linear-gradient(135deg,#bfe3ff,#7cc0f5)", amarillo: "linear-gradient(135deg,#fff3a6,#ffd24d)",
  rosa: "linear-gradient(135deg,#ffd0dc,#ff9db7)", naranja: "linear-gradient(135deg,#ffe0bd,#ffb36b)", gris: "linear-gradient(135deg,#e3e8e5,#c5cec8)",
};
const PACKS = [
  { id: "reacciones", name: "Reacciones épicas", cat: "Reacciones", creator: "estudio", price: 1.99, bg: BG.violeta, nuevo: false,
    desc: "Las reacciones que más se usan en los chats, cada una con su efecto de sonido.", stickers: [
    ["😂", "JAJAJA", "risa"], ["😱", "¡NOOO!", "baja"], ["🤯", "MIND BLOW", "boing"], ["👏", "BRAVO", "aplausos"], ["🙄", "AJÁ…", "error"], ["😎", "OBVIO", "ding"]] },
  { id: "animales", name: "Animales divertidos", cat: "Animales", creator: "gatolab", price: 2.49, bg: BG.verde, nuevo: true,
    desc: "Mascotas y bichos con mala idea. Sonidos cortos que funcionan como remate de chiste.", stickers: [
    ["😼", "TRAMA", "suspenso"], ["🐵", "¡UH UH!", "boing"], ["🦆", "¡CUAC!", "ding"], ["🐮", "MUUU", "baja"], ["🐸", "ASÍ NOMÁS", "sube"], ["🐶", "¡GUAU!", "tambor"]] },
  { id: "frases", name: "Frases del día", cat: "Frases", creator: "fiestera", price: 1.99, bg: BG.azul, nuevo: true,
    desc: "Saludos y frases listas para mandar en la mañana, con un toque sonoro.", stickers: [
    ["☀️", "¡BUEN DÍA!", "ding"], ["💪", "¡VAMOS!", "fanfarria"], ["🤷", "¿QUÉ LO QUÉ?", "boing"], ["✌️", "TRANQUILO", "sube"], ["🌙", "BUENAS NOCHES", "suspenso"], ["🙏", "GRACIAS", "ding"]] },
  { id: "emoticones", name: "Emoticones express", cat: "Emoticones", creator: "estudio", price: 1.99, bg: BG.amarillo, nuevo: false,
    desc: "Caras para cada estado de ánimo, de la risa al enojo.", stickers: [
    ["😎", "COOL", "ding"], ["😂", "JAJA", "risa"], ["😮", "WOW", "sube"], ["😍", "AMO ESTO", "boing"], ["😡", "¡YA BASTA!", "tambor"], ["😢", "SNIF", "baja"]] },
  { id: "oficina", name: "Vida de oficina", cat: "Trabajo", creator: "estudio", price: 2.49, bg: BG.gris, nuevo: false,
    desc: "Café, reuniones y viernes: el día a día del trabajo en el chat del equipo.", stickers: [
    ["☕", "PRIMERO CAFÉ", "sube"], ["📅", "¿REUNIÓN?", "suspenso"], ["✅", "LISTO", "ding"], ["🔥", "URGENTE", "tambor"], ["😴", "VIERNES YA", "baja"], ["💸", "QUINCENA", "fanfarria"]] },
  { id: "amor", name: "Amor y cariño", cat: "Amor", creator: "fiestera", price: 1.49, bg: BG.rosa, nuevo: false,
    desc: "Para decir te quiero sin escribir nada.", stickers: [
    ["❤️", "TE QUIERO", "ding"], ["😘", "MUAK", "boing"], ["🥺", "¿ME EXTRAÑAS?", "suspenso"], ["🌹", "PARA TI", "fanfarria"], ["🤗", "ABRAZO", "sube"], ["💌", "BUENOS DÍAS", "ding"]] },
  { id: "futbol", name: "Fútbol en el grupo", cat: "Deportes", creator: "fiestera", price: 1.99, bg: BG.verde, nuevo: false,
    desc: "Goles, atajadas y sufrimiento, con los sonidos del estadio.", stickers: [
    ["⚽", "¡GOOOL!", "fanfarria"], ["🧤", "¡QUÉ ATAJADA!", "aplausos"], ["🟥", "¡ROJA!", "error"], ["😭", "PERDIMOS", "baja"], ["🏆", "CAMPEONES", "fanfarria"], ["📺", "¿LO VISTE?", "suspenso"]] },
  { id: "fiesta", name: "Modo fiesta", cat: "Emoticones", creator: "fiestera", price: 0.99, bg: BG.naranja, nuevo: true,
    desc: "Cumpleaños y reuniones: música, aplausos y pizza.", stickers: [
    ["🎉", "¡FIESTA!", "fanfarria"], ["💃", "A BAILAR", "tambor"], ["🍕", "¿PIZZA?", "boing"], ["🥳", "CUMPLE", "aplausos"]] },
  { id: "gimnasio", name: "Gimnasio y ánimo", cat: "Deportes", creator: "gatolab", price: 1.49, bg: BG.violeta, nuevo: true,
    desc: "Motivación para el grupo del gym y para los que dicen que empiezan el lunes.", stickers: [
    ["💪", "¡FUERZA!", "tambor"], ["🏋️", "UNA MÁS", "sube"], ["🥵", "NO PUEDO", "baja"], ["🥗", "DIETA YA", "error"], ["🏃", "A CORRER", "boing"]] },
].map((p) => ({ ...p, stickers: p.stickers.map(([emoji, text, sound], i) => ({ id: `${p.id}-${i}`, emoji, text, sound })) }));

const packById = (id) => PACKS.find((p) => p.id === id);
const allStickers = () => PACKS.flatMap((p) => p.stickers);
const stickerById = (id) => allStickers().find((s) => s.id === id);

/* Miniaturas pequeñas (192 px) para listados; reutiliza stickerCanvas del motor. */
const miniCache = new Map();
function mini(st) {
  if (!miniCache.has(st.id)) {
    const c = document.createElement("canvas"); c.width = c.height = 192;
    c.getContext("2d").drawImage(stickerCanvas(st), 0, 0, 192, 192);
    miniCache.set(st.id, c.toDataURL("image/png"));
  }
  return miniCache.get(st.id);
}

/* Búsqueda real sobre el catálogo: nombre, categoría, creador, descripción y texto de cada sticker. */
const fold = (s) => String(s).toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "");
function searchPacks({ q = "", cat = "Todos", sort = "destacados" } = {}) {
  const terms = fold(q).split(/\s+/).filter(Boolean);
  let list = PACKS.filter((p) => {
    if (cat === "Nuevos" ? !p.nuevo : cat !== "Todos" && p.cat !== cat) return false;
    const hay = fold([p.name, p.cat, p.desc, creatorById(p.creator).name, ...p.stickers.map((s) => s.text)].join(" "));
    return terms.every((t) => hay.includes(t));
  });
  const by = { precio_asc: (a, b) => a.price - b.price, precio_desc: (a, b) => b.price - a.price, nuevos: (a, b) => b.nuevo - a.nuevo };
  if (by[sort]) list = [...list].sort(by[sort]);
  return list;
}
