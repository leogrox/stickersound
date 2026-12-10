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
js/capture.js       herramienta «Capturar»: YouTube incrustado + grabación de pestaña (no toca el motor)
js/studio.js        interfaz del editor (llama al motor tal cual)
js/market.js        inicio, explorar, ficha de pack, creadores, carrito, entrega
js/app.js           router y eventos globales
lab.html            laboratorio para probar cómo recibe WhatsApp los archivos compartidos
tests/e2e.js        pruebas de extremo a extremo (Playwright, ffmpeg, Pillow)
tests/capture-stubs.js  dobles del reproductor de YouTube y de getDisplayMedia para probar la captura
```

Ejecutar: `python3 -m http.server 8000` y abrir `http://localhost:8000`. En un móvil hace falta HTTPS para compartir archivos.
Probar: `node tests/e2e.js` (capturas en `SHOTS=<carpeta>`).

Video por enlace: el Studio acepta el enlace directo a un archivo (.mp4, .webm…) solo si su servidor permite CORS; páginas como YouTube, TikTok o Instagram no sirven como archivo.

Capturar (YouTube y otras pestañas): la herramienta **Capturar** muestra el reproductor oficial de YouTube dentro del Studio, graba el tramo elegido con `getDisplayMedia` + `MediaRecorder` (recortado al reproductor con Region Capture) y abre el resultado como cualquier otro clip, listo para recortar y exportar. También puede grabar otra pestaña o ventana (TikTok, Instagram…).
La captura se graba en WebM (MP4 solo de respaldo en navegadores sin WebM); si el navegador no puede abrir lo grabado, el panel muestra el detalle técnico y ofrece descargarlo.
Límites: solo Chrome/Edge de escritorio (iPhone y la mayoría de móviles no pueden capturar pantalla); se graba en tiempo real (máx. 60 s por captura); hay que marcar «Compartir audio de la pestaña»; los anuncios del video también se graban; la calidad depende del tamaño del reproductor en pantalla; no funciona con videos que el dueño no deja incrustar ni con contenido protegido (DRM). Los videos de terceros están sujetos a derechos de autor: no vendas packs con fragmentos que no tengas derecho a usar.
Las pruebas automáticas simulan el reproductor y la captura (`tests/capture-stubs.js`): verifican la interfaz, la grabación con MediaRecorder, la carga y la exportación, **no** la captura real de pestaña, el audio de pestaña ni Region Capture, que hay que comprobar a mano en Chrome/Edge.

Estado: el Studio y las exportaciones son reales. Catálogo, perfiles de creador y pago son de demostración (sin cuentas ni cobros).
Animación y audio se exportan por separado: no hay compatibilidad comprobada con sonido dentro del sticker en WhatsApp.
