/* Catálogo de demostración: packs y perfiles de ejemplo con clips de video reales (ver la nota sobre PACKS). */

const CREATORS = [
  { id: "estudio", name: "Estudio StickerSound", handle: "@estudio", emoji: "🎛️", color: "#8a3ffc",
    bio: "Packs de reacciones y humor para el grupo de WhatsApp, cada sticker con su sonido." },
  { id: "gatolab", name: "Gato Lab", handle: "@gatolab", emoji: "😼", color: "#007d79",
    bio: "Pulgares arriba y buena vibra: stickers para animar al grupo." },
  { id: "fiestera", name: "Fiestera", handle: "@fiestera", emoji: "🥳", color: "#d02670",
    bio: "Drama, fiesta y todo lo que se comenta en el chat de los panas." },
];
const creatorById = (id) => CREATORS.find((c) => c.id === id);

const PACK_CATS = ["Reacciones", "Drama", "Ánimo", "Trabajo", "Fiesta"];
const BG = { // color de cada pack: se usa como halo detrás de sus stickers
  violeta: "#e8daff", verde: "#a7f0ba", azul: "#d0e2ff", amarillo: "#fcf4d6", rosa: "#ffd6e8", naranja: "#ffd9be", gris: "#e0e0e0",
};
/* Clips de demostración: videos gratuitos de Mixkit (Stock Video Free License) recortados en cuadrado, con efectos
   de sonido de Mixkit (Sound Effects Free License). Los archivos se generan con tools/build_clips.py en media/clips/.
   Son para mostrar la tienda en construcción: hay que reemplazarlos por contenido propio antes de vender. */
const PACKS = [
  { id: "reacciones", name: "Reacciones épicas", cat: "Reacciones", creator: "estudio", price: 1.99, bg: BG.violeta, nuevo: false,
    desc: "Las caras que más se mandan en el chat: risa, sorpresa y «¿lo viste?», cada una con su sonido.", stickers: [["😂", "JAJAJA"], ["😱", "¡NO PUEDE SER!"], ["😮", "¡WOW!"], ["🤨", "¿EN SERIO?"], ["👀", "¿LO VISTE?"], ["🤣", "ME MUERO DE RISA"]] },
  { id: "drama", name: "Drama total", cat: "Drama", creator: "fiestera", price: 1.99, bg: BG.rosa, nuevo: true,
    desc: "Llanto, vergüenza y miedo exagerados para cuando el chat se pone intenso.", stickers: [["😭", "¡NOOO!"], ["😢", "SUFRIENDO"], ["🤦", "QUÉ VERGÜENZA"], ["😨", "¡QUÉ MIEDO!"], ["👻", "¿OÍSTE ESO?"], ["📱", "ME DEJARON EN VISTO"]] },
  { id: "animo", name: "Dale, tú puedes", cat: "Ánimo", creator: "gatolab", price: 1.49, bg: BG.verde, nuevo: true,
    desc: "Pulgares arriba, aprobaciones y «dímelo» para animar al grupo.", stickers: [["👍", "DÍMELO"], ["😌", "TRANQUILO"], ["💪", "¡DALE!"], ["🙌", "¡EQUIPO!"], ["✅", "¡APROBADO!"], ["👌", "ME GUSTA"]] },
  { id: "oficina", name: "Vida de oficina", cat: "Trabajo", creator: "estudio", price: 1.99, bg: BG.azul, nuevo: false,
    desc: "Sueño, reuniones eternas y estrés: el día a día del grupo del trabajo.", stickers: [["😴", "¿VIERNES YA?"], ["🥱", "ABURRIDOS"], ["🙄", "OTRA REUNIÓN"], ["🤔", "PENSANDO…"], ["😳", "¿QUÉ?"], ["😤", "¡ME ESTRESO!"]] },
  { id: "fiesta", name: "Modo fiesta", cat: "Fiesta", creator: "fiestera", price: 0.99, bg: BG.naranja, nuevo: true,
    desc: "Baile, celebración y risas para el cumpleaños y el fin de semana.", stickers: [["💃", "¡A BAILAR!"], ["🕺", "¡MIRA ESTO!"], ["🥳", "¡ESO!"], ["👶", "JIJIJI"]] },
].map((p) => ({ ...p, stickers: p.stickers.map(([emoji, text], i) => ({ id: `${p.id}-${i}`, emoji, text, clip: `media/clips/${p.id}-${i}` })) }));

const packById = (id) => PACKS.find((p) => p.id === id);
const allStickers = () => PACKS.flatMap((p) => p.stickers);
const stickerById = (id) => allStickers().find((s) => s.id === id);

/* Archivos de cada sticker (media/clips/<id>.*): miniatura, sticker animado, video con sonido y audio. */
const mini = (st) => st.clip + ".jpg";
const clipUrl = (st, ext) => st.clip + "." + ext;
const CLIP_TYPES = { webp: "image/webp", mp4: "video/mp4", m4a: "audio/mp4" };
async function clipFile(st, ext) {
  const r = await fetch(clipUrl(st, ext));
  if (!r.ok) throw new Error("No se pudo descargar " + st.id + "." + ext);
  return new File([await r.blob()], st.id + "." + ext, { type: CLIP_TYPES[ext] });
}
let clipAudio = null;
function playClip(st) {
  if (clipAudio) clipAudio.pause();
  clipAudio = new Audio(clipUrl(st, "m4a"));
  clipAudio.play().catch(() => toast("No se pudo reproducir el sonido"));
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
