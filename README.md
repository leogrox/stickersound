# StickerSound

Marketplace de packs de stickers con sonido + **Sticker Studio** para crear stickers a partir de clips de video.
Sitio estático: sin servidor ni dependencias. Todo el video y audio se procesa en el navegador.

```
index.html          punto de entrada
css/styles.css      diseño (blanco, negro y verde) y adaptación móvil/táctil
js/core.js          utilidades
js/engine.js        MOTOR (no modificar): sonidos, dibujo, grabación, clip→WebP/MP4, empaquetador de WebP animado
js/share.js         envío a WhatsApp (Web Share) y descarga
js/catalog.js       catálogo y creadores de ejemplo + búsqueda
js/ui.js            iconos, cabecera, navegación móvil, tarjetas
js/studio.js        interfaz del editor (llama al motor tal cual)
js/market.js        inicio, explorar, ficha de pack, creadores, carrito, entrega
js/app.js           router y eventos globales
lab.html            laboratorio para probar cómo recibe WhatsApp los archivos compartidos
tests/e2e.js        pruebas de extremo a extremo (Playwright, ffmpeg, Pillow)
```

Ejecutar: `python3 -m http.server 8000` y abrir `http://localhost:8000`. En un móvil hace falta HTTPS para compartir archivos.
Probar: `node tests/e2e.js` (capturas en `SHOTS=<carpeta>`).

Video por enlace: el Studio acepta el enlace directo a un archivo (.mp4, .webm…) solo si su servidor permite CORS; páginas como YouTube, TikTok o Instagram no sirven sin un servidor que extraiga el video.

Estado: el Studio y las exportaciones son reales. Catálogo, perfiles de creador y pago son de demostración (sin cuentas ni cobros).
Animación y audio se exportan por separado: no hay compatibilidad comprobada con sonido dentro del sticker en WhatsApp.
