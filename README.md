# StickerSound

Marketplace de packs de stickers con sonido + **Sticker Studio** para crear stickers a partir de clips de video.
Sitio estático: sin servidor ni dependencias. Todo el video y audio se procesa en el navegador. Los pagos (opcionales, apagados por defecto) usan un servidor mínimo en `supabase/`.

```
index.html          punto de entrada
css/styles.css      diseño (líneas rectas y rejilla, tema morado), editor oscuro y adaptación móvil/táctil
css/fonts/          IBM Plex Sans y Mono autoalojadas (licencia SIL OFL 1.1 en css/fonts/OFL.txt)
js/core.js          utilidades
js/engine.js        MOTOR (no modificar): sonidos, dibujo, grabación, clip→WebP/MP4, empaquetador de WebP animado
js/share.js         envío a WhatsApp (Web Share) y descarga
js/catalog.js       catálogo y creadores de ejemplo + búsqueda
media/clips/        stickers de demostración (WebP animado, video, audio); créditos en CREDITOS.md
tools/              build_clips.py: genera media/clips/ desde clips gratuitos de Mixkit
js/ui.js            iconos, cabecera, navegación móvil, tarjetas
js/library.js       herramienta «Biblioteca»: búsqueda y descarga de clips libres de Wikimedia Commons (sin servidor ni claves)
js/capture.js       herramienta «Capturar»: YouTube incrustado + grabación de pestaña (no toca el motor)
js/studio.js        interfaz del editor (llama al motor tal cual)
js/native.js        puente con la app de Android (solo actúa dentro de la app; en un navegador no hace nada)
js/market.js        inicio, explorar, ficha de pack, creadores, carrito, entrega
js/config.js        configuración del sitio: payApi (vacío = pagos de demostración), nombre del proveedor y correo de contacto
js/pay.js           pasarela de pago en la web: crear el pago, pantalla «Confirmando tu pago», pedidos reales (solo si payApi está configurado)
js/app.js           router y eventos globales
lab.html            laboratorio para probar cómo recibe WhatsApp los archivos compartidos
tests/e2e.js        pruebas de extremo a extremo (Playwright, ffmpeg, Pillow)
tests/pay-*.test.mjs, tests/e2e-pay.js, tests/pay-server.mjs   pruebas de la pasarela (ver supabase/README.md)
tests/contrast.py   comprueba el contraste WCAG AA de los pares de color del diseño (lee los tokens de :root)
tests/capture-stubs.js  dobles del reproductor de YouTube y de getDisplayMedia para probar la captura
tests/native-stub.js    doble del puente de la app (implementa android/bridge-api.json) para probar la web sin teléfono
tests/verify_wa_pack.py comprueba un pack contra las reglas del validador oficial de WhatsApp (Pillow)
supabase/           pasarela de pago: base de datos de pedidos, funciones de Supabase y su documentación (supabase/README.md)
android/            app de Android (WebView + «Añadir a WhatsApp»), Java sin librerías en la app; ver «App de Android»
downloads/          APK publicado: stickersound.apk y latest.json (versión, tamaño y SHA-256 que muestra la página #android)
```

Ejecutar: `python3 -m http.server 8000` y abrir `http://localhost:8000`. En un móvil hace falta HTTPS para compartir archivos.
Probar: `node tests/e2e.js` (capturas en `SHOTS=<carpeta>`) y `python3 tests/contrast.py`.

Diseño: sistema propio inspirado en la disciplina visual del sistema Carbon de IBM (esquinas sin redondear, rejilla de líneas finas de 1 px, escala de espaciado de 2 px, cabecera de 48 px, IBM Plex) con una paleta morada; no es un producto de IBM ni usa sus marcas. Los colores y medidas son variables CSS en `:root`. Las tipografías se sirven desde `css/fonts/` (sin CDN ni peticiones a terceros). El editor usa un gris neutro para juzgar bien los colores del sticker. Accesibilidad: `tests/contrast.py` verifica 50 pares de color a AA, y una auditoría con axe-core (reglas WCAG 2.x A/AA y buenas prácticas, sin añadirlo al proyecto) no dio infracciones en ninguna página ni panel del Studio, en escritorio y móvil; eso no sustituye una prueba manual con lector de pantalla.

Video por enlace: el Studio acepta el enlace directo a un archivo (.mp4, .webm…) solo si su servidor permite CORS; páginas como YouTube, TikTok o Instagram no sirven como archivo.

Biblioteca: busca clips con licencia libre en Wikimedia Commons directamente desde el navegador (API anónima con CORS; sin servidor ni claves), elige la calidad (hasta 480 p) y tamaño (≤ 78 MB) adecuados y abre el clip en el Studio como cualquier otro. Se guarda y muestra la fuente, el autor y la licencia, también en la tarjeta de cada exportación. Todos los clips de Commons permiten uso comercial, pero muchos exigen citar al autor (CC BY) o compartir igual (CC BY-SA): hay un filtro «solo dominio público / CC0».
Las pruebas simulan Commons (`page.route`, con la forma documentada de su API); la API real no se pudo consultar desde el entorno de pruebas (límite de peticiones), así que hay que comprobarla a mano en el sitio publicado. Pexels y Pixabay no se incluyen porque exigen una clave de API.

Capturar (YouTube y otras pestañas): la herramienta **Capturar** muestra el reproductor oficial de YouTube dentro del Studio, graba el tramo elegido con `getDisplayMedia` + `MediaRecorder` (recortado al reproductor con Region Capture) y abre el resultado como cualquier otro clip, listo para recortar y exportar. También puede grabar otra pestaña o ventana (TikTok, Instagram…).
La captura se graba en WebM (MP4 solo de respaldo en navegadores sin WebM); si el navegador no puede abrir lo grabado, el panel muestra el detalle técnico y ofrece descargarlo.
Límites: solo Chrome/Edge de escritorio (iPhone y la mayoría de móviles no pueden capturar pantalla); se graba en tiempo real (máx. 60 s por captura); hay que marcar «Compartir audio de la pestaña»; los anuncios del video también se graban; la calidad depende del tamaño del reproductor en pantalla; no funciona con videos que el dueño no deja incrustar ni con contenido protegido (DRM). Los videos de terceros están sujetos a derechos de autor: no vendas packs con fragmentos que no tengas derecho a usar.
Las pruebas automáticas simulan el reproductor y la captura (`tests/capture-stubs.js`): verifican la interfaz, la grabación con MediaRecorder, la carga y la exportación, **no** la captura real de pestaña, el audio de pestaña ni Region Capture, que hay que comprobar a mano en Chrome/Edge.

## Pagos (Polar o Stripe + Supabase)

**Estado: construida y probada con proveedores simulados; todavía sin desplegar ni probada contra Polar o Stripe reales.** Mientras `payApi` esté vacío en `js/config.js` la tienda es de demostración (no cobra nada) y lo dice en pantalla. Con `payApi` configurado, el carrito lleva a la página de pago del proveedor (Polar o Stripe, según `PAYMENT_PROVIDER`), vuelve a la web, y la entrega solo se abre cuando el servidor confirma el pago (webhook firmado, importe y moneda comprobados). Los precios los fija el servidor, el navegador nunca toca la base de datos, y la «llave» del pedido es un enlace con un token de 256 bits que se guarda solo como hash. **Stripe no abre cuentas a negocios en República Dominicana** (comprobado en su lista de países): desde allí el camino documentado es Polar; las comisiones, la revisión de Polar y la comparación están en `supabase/README.md`. Cómo ponerla en marcha, qué se probó y qué no, y los límites (**el contenido de los packs no está protegido**: los archivos están en `media/clips/`, públicos; falta alojarlos en privado con URLs firmadas): `supabase/README.md`.

## App de Android: añadir packs a WhatsApp como las apps nativas

La web sola no puede «instalar» un pack en WhatsApp: eso solo lo hace una app Android que ofrezca el pack por la API oficial de stickers de WhatsApp (`WhatsApp/stickers`). Por eso hay una app (`android/`) que es la propia web dentro de un WebView más un puente (`window.StickerSoundNative`, contrato en `android/bridge-api.json`):

- En la entrega de un pedido, dentro de la app aparece **Añadir pack a WhatsApp**: la web arma el pack con el motor (`stickerWebp`, WebP 512×512 estático + icono 96×96), se lo pasa a la app, la app lo valida con las reglas del validador oficial, lo guarda y lo ofrece por un `ContentProvider` (autoridad `io.github.leogrox.stickersound.stickercontentprovider`, permiso `com.whatsapp.sticker.READ`) y pide a WhatsApp / WhatsApp Business que lo añada (`com.whatsapp.intent.action.ENABLE_STICKER_PACK`).
- «Enviar» y «Descargar» también pasan por la app (hoja de compartir de Android; archivos en Descargas/StickerSound).
- Recibir de otras apps (desde la versión 1.2): la app aparece en «Compartir» como **Hacer sticker** para videos (`video/*`) y textos con enlace (`text/plain`). Un video guardado con el botón oficial de TikTok «Guardar video» (o de la galería, Descargas…) se copia a la caché de la app (máx. 150 MB, solo Uris `content://` de otras apps) y la web lo pide por trozos (`sharedInfo` / `sharedRead` / `sharedClear`) y lo abre en el editor. Un enlace de TikTok lleva a la guía `#traer` con el botón «Abrir en TikTok»: **no se descargan videos desde enlaces** (lo prohíben las condiciones de TikTok, necesitaría un servidor y el autor puede haber desactivado las descargas).
- Fuera de la app no se ofrece nada de esto (no se simula). La página `#android` explica la instalación y muestra el SHA-256 del APK publicado.
- La app solo da acceso al puente cuando la página de nivel superior es de `https://leogrox.github.io/stickersound/` (ese dominio aloja otros sitios, por eso también se limita la ruta), valida cada archivo y cada tamaño, y solo declara el permiso INTERNET.
- `addJavascriptInterface` hace visible el puente a todos los marcos de la página, y Android no dice desde cuál se llama. Por eso, dentro de la app **Capturar está desactivado** (es lo único que carga contenido de terceros: el script y el marco de YouTube; además un WebView no captura pantalla) y la web no carga ningún otro marco ni script externo. Si algún día se añade contenido de terceros dentro de la app, habría que pasar a `WebMessageListener` con orígenes permitidos (librería AndroidX WebKit).

Límites, sin adornos:

- **Los packs añadidos así no llevan sonido.** La API de stickers de WhatsApp para terceros no tiene audio (solo imágenes); el sonido sigue en las exportaciones WAV/video, separadas.
- **Solo Android.** En iPhone hace falta una app compilada con Xcode en un Mac y una cuenta de desarrollador de Apple; no existe.
- **No probada en un teléfono ni con WhatsApp real** (el entorno de desarrollo no tiene teléfono, emulador ni WhatsApp). Está sin validar: el comportamiento del WebView real con el puente, la aceptación del pack por WhatsApp, la instalación del APK y Play Protect, el guardado en Descargas (MediaStore), el selector de archivos y la página sin conexión.
- El APK está firmado con una clave creada en el entorno de compilación (`~/.stickersound/`, fuera del repositorio). Si se pierde, la siguiente versión no se podrá instalar encima: habrá que desinstalar la app. No es para Google Play (targetSdk 34 habría que subirlo y hay requisitos de la tienda). Hay que permitir «instalar apps de origen desconocido».

Compilar y revisar (JDK 17+, SDK de Android con `platforms;android-34` y `build-tools;34.0.0`):

```
cd android
ANDROID_HOME=/ruta/al/sdk ./build-apk.sh      # pruebas + APK firmado -> ../downloads/stickersound.apk y latest.json
ANDROID_HOME=/ruta/al/sdk ./verify-apk.sh     # paquete, versiones, permisos, componentes exportados, puente y firma del APK ya compilado
./gradlew :app:testDebugUnitTest              # solo las pruebas de Java
```

Para otra dirección de la web: `-PstartUrl=https://…/` (por defecto, la de GitHub Pages). Si Maven Central limita las descargas, `-Drobolectric.dependency.repo.url=<espejo>` y `-Drobolectric.dependency.repo.id=<id>` hacen que Robolectric use un espejo.

Pruebas (sin teléfono): las de Java (Robolectric) cubren el lector de WebP/PNG, las reglas del pack, el proveedor con las columnas y rutas del contrato oficial, el puente (validación, confianza en la página, límites, flujo de añadir/compartir con WhatsApp simulado), la configuración del WebView y que los métodos expuestos coincidan exactamente con `bridge-api.json`; la web se prueba contra `tests/native-stub.js`, que implementa ese mismo contrato (`node tests/e2e.js`). Prueba cruzada: `PACK_OUT=<carpeta> node tests/e2e.js` deja los packs que arma la web con el motor y `./gradlew :app:testDebugUnitTest -Dpack.dir=<carpeta>` comprueba que la app los acepta y los sirve byte a byte como los leería WhatsApp.

Estado: el Studio y las exportaciones son reales. Catálogo, perfiles de creador y pago son de demostración (sin cuentas ni cobros). Los packs del catálogo usan clips y sonidos gratuitos de Mixkit, recortados como stickers de WhatsApp (`tools/build_clips.py`, créditos en `media/clips/CREDITOS.md`): sirven para mostrar la tienda en construcción, pero **hay que reemplazarlos por contenido propio antes de vender**, porque las condiciones de Mixkit no permiten vender sus archivos solo recortados.
Animación y audio se exportan por separado: no hay compatibilidad comprobada con sonido dentro del sticker en WhatsApp.
