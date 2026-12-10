# Pasarela de pago de StickerSound

Una web estática no puede saber si alguien pagó: hace falta un servidor que hable con el proveedor de cobro. Este directorio es ese
servidor, el mínimo posible: una tabla de pedidos y tres funciones de Supabase. El cobro lo hace **Stripe Checkout** en su propia página:
ni la web ni estas funciones ven jamás una tarjeta.

> Estado: **construida y probada con un Stripe simulado; todavía no desplegada ni probada contra Stripe real.**
> Mientras `payApi` esté vacío en `js/config.js`, la tienda sigue siendo de demostración y lo dice en pantalla.

## Cómo funciona

```
navegador ─ POST create-checkout {correo, packs} ─▶ la función pone los precios (tabla catalog_packs), crea el pedido
          ◀─ {pedido, token, URL de Stripe} ──────  y la sesión de Stripe Checkout
navegador ─▶ página de pago de Stripe ─ paga ─▶ vuelve a la web con ?pago=<pedido>.<token> (la web quita el token de la dirección)
Stripe ─ webhook firmado ─▶ payment-webhook: verifica la firma, el importe y la moneda ─▶ el pedido pasa a «paid»
navegador ─ POST order-status {pedido, token} ─▶ {status, packs si está pagado}  → pantalla de entrega
```

| Archivo | Qué es |
| --- | --- |
| `migrations/…_pedidos.sql` | tablas `catalog_packs`, `orders`, `payment_events` (con RLS y sin políticas) y las funciones SQL que son la única vía de acceso |
| `migrations/…_catalogo.sql` | precios del catálogo, **generado** desde `js/catalog.js` con `node supabase/catalog-sql.mjs` |
| `functions/_shared/` | toda la lógica (Web APIs estándar: corre igual en Deno y en Node): `handlers.mjs`, `stripe.mjs` (único archivo que conoce a Stripe), `db.mjs`, `core.mjs`, `app.mjs` |
| `functions/{create-checkout,order-status,payment-webhook}/index.ts` | envoltorios de 4 líneas para Deno |
| `config.toml` | `verify_jwt = false`: el navegador (sin cuenta) y Stripe no envían JWT de Supabase; cada función valida lo suyo |

## Puesta en marcha (modo de prueba primero)

1. **Proyecto de Supabase** y **cuenta de Stripe** (en modo de prueba, sin activar cobros reales).
2. **Migraciones**: `supabase db push` (o pegar los dos `.sql` de `migrations/`, en orden, en el editor SQL).
3. **Funciones**: `supabase functions deploy create-checkout order-status payment-webhook --no-verify-jwt`.
4. **Secretos**, en el panel de Supabase → *Edge Functions* → *Secrets* (nunca en el repositorio ni en un chat):

   | Secreto | Valor |
   | --- | --- |
   | `STRIPE_SECRET_KEY` | `sk_test_…` (luego `sk_live_…`) |
   | `STRIPE_WEBHOOK_SECRET` | `whsec_…` (paso 5) |
   | `SITE_URL` | `https://leogrox.github.io/stickersound/` (adonde vuelve el comprador; también fija el origen CORS permitido) |
   | `CURRENCY` | opcional, `usd` por defecto (los precios del catálogo están en esa moneda) |

   Supabase añade solo `SUPABASE_URL` y la clave de servicio (`SUPABASE_SECRET_KEYS`, o la heredada `SUPABASE_SERVICE_ROLE_KEY`,
   que Supabase retira a finales de 2026; el código acepta las dos).
5. **Webhook en Stripe** (Developers → Webhooks → Add endpoint): URL `https://<proyecto>.supabase.co/functions/v1/payment-webhook` y estos
   eventos: `checkout.session.completed`, `checkout.session.async_payment_succeeded`, `checkout.session.async_payment_failed`,
   `checkout.session.expired`, `charge.refunded`. Copia su *Signing secret* (`whsec_…`) al secreto `STRIPE_WEBHOOK_SECRET`.
6. **Web**: en `js/config.js` pon `payApi: "https://<proyecto>.supabase.co/functions/v1"` y publica.
7. **Prueba real en modo de prueba**: añade un pack, paga con la tarjeta `4242 4242 4242 4242` (cualquier fecha futura y CVC) y comprueba que
   vuelves a la web, que el pedido queda en `paid` (tabla `orders`) y que la entrega muestra los packs. Mira *Logs* de las funciones si algo falla.
8. Para cobrar de verdad: claves `live`, un webhook nuevo en modo `live` con su propio `whsec_…`, y lo de la lista siguiente.

### Antes de cobrar dinero de verdad

- **Textos legales**: términos, privacidad, reembolsos/desistimiento y datos del vendedor. Los tiene que redactar quien vende; no se incluyen aquí.
- **Impuestos** (IVA / ventas): no están implementados; hay que decidir cómo se declaran (p. ej. Stripe Tax).
- **Recibos**: se activan en Stripe (Settings → Emails). En modo de prueba Stripe no envía correos. Este proyecto no envía correos propios.
- **País y activación**: Stripe solo permite abrir cuenta de comercio en ciertos países y exige verificar la cuenta. Si no está disponible donde vives,
  hace falta otro proveedor (ver «Otro proveedor»). Las comisiones de tarjeta pesan mucho en precios de 0,99–2,49 USD.
- **Contenido de pago**: ver «Límites».

## Cambiar precios o packs

Edita `js/catalog.js` y genera la migración: `node supabase/catalog-sql.mjs > supabase/migrations/<AAAAMMDDHHMMSS>_catalogo.sql`; aplícala.
El servidor cobra lo que diga `catalog_packs`, nunca lo que mande el navegador. Un pack que ya no está en el catálogo se desactiva.

## Pruebas

Todo corre sin cuentas ni red. Hace falta Node 22 y, **fuera del proyecto**, `@electric-sql/pglite` (PostgreSQL en WebAssembly) y, opcionalmente,
`stripe` (para las comparaciones con la librería oficial); se encuentran con `NODE_PATH`, igual que Playwright.

```
export NODE_PATH=<node_modules con @electric-sql/pglite y stripe>
node --test tests/pay-db.test.mjs tests/pay-api.test.mjs tests/pay-stripe.test.mjs   # 64 pruebas
NODE_PATH=<playwright>:<pglite> node tests/e2e-pay.js                                 # navegador real, de punta a punta
```

- `pay-db`: el SQL sobre PostgreSQL real con los roles de Supabase (precios del servidor, límites, eventos repetidos, importes, estados, permisos de `anon`).
- `pay-api`: manejadores completos sobre esa base (CORS, firmas, reintentos, claves, errores sin filtrar secretos, recorrido completo).
- `pay-stripe`: firma y traducción de eventos, y **comparación con la librería oficial `stripe`** (acepta nuestras firmas, la codificación de la petición es idéntica).
- `e2e-pay.js`: la web real, por HTTP, contra las funciones reales y una base real; solo la API y la página de Stripe son un doble (`tests/pay-server.mjs`).
- Además se provocaron 16 averías a propósito (sin comprobar el importe, firmas sin validar, token cualquiera, CORS abierto, claves mal enviadas, direcciones sin validar…) y las pruebas las detectaron todas.

**Qué NO se ha comprobado**: nada contra Stripe real (ni siquiera en modo de prueba), ni en el entorno de ejecución de Supabase (Deno + PostgREST;
aquí se prueba con Node y las mismas Web APIs), ni pagos con tarjeta reales, 3-D Secure, impuestos, disputas o correos de recibo. Eso es lo que hay que ver en el paso 7.

## Decisiones de seguridad

- El navegador **nunca** toca la base de datos: RLS activado sin políticas, `anon` y `authenticated` sin permisos, y las funciones SQL solo las ejecuta `service_role`.
- Los precios y el importe los fija el servidor; el webhook rechaza (pedido a «review», sin entrega) cualquier importe o moneda distintos del pedido.
- Webhook: firma HMAC-SHA256 sobre el cuerpo exacto, tolerancia de 5 minutos, y cada evento se aplica una sola vez (clave primaria `(provider, event_id)`). Si la base falla responde 500 para que Stripe reintente.
- El token del comprador (256 bits aleatorios) solo se guarda como SHA-256; la comparación es en tiempo constante; pedido inexistente y token erróneo responden igual.
- CORS limitado al origen de `SITE_URL`, cuerpos con tope de tamaño, máximo 5 pedidos pendientes por correo y hora, una URL de pago solo si es de `stripe.com`.
- Las URLs de retorno salen de `SITE_URL`, nunca de la petición. Los registros no llevan correos, tokens ni claves.
- Los secretos solo viven en los secretos de Supabase. Ninguno está en el repositorio.

## Límites (sin adornos)

- **El contenido de los packs no está protegido.** Los stickers se generan en el navegador a partir del catálogo, que es código público del sitio: quien sepa
  leerlo puede generarlos sin pagar. La pasarela controla el flujo de compra y la pantalla de entrega, no es DRM. Para vender packs de verdad hay que alojarlos
  en Storage privado y entregarlos con URLs firmadas tras comprobar el pago (no implementado).
- Un solo proveedor (Stripe) y una sola moneda (USD). Otro proveedor (Mercado Pago, PayPal, Wompi…) se añade escribiendo otro adaptador como `stripe.mjs`
  (`{ name, createCheckout, parseWebhook }`) sin tocar la base ni los manejadores; hoy no existe ninguno y `PAYMENT_PROVIDER` distinto de `stripe` deja las funciones en 503.
- Sin captcha ni límite por IP (solo por correo); un atacante puede crear pedidos pendientes con correos distintos. Sin limpieza automática de pedidos antiguos ni panel de pedidos (se ven en el editor de tablas de Supabase). Un pedido en `review` hay que resolverlo a mano.
- Reembolsos parciales se ignoran (solo un reembolso total quita el acceso). Sin cuentas de comprador: la «llave» es el enlace de entrega.
- En la app de Android, el pago se abre en el navegador del teléfono (la app solo carga la web de StickerSound); al volver, «Tienes un pago en curso» en el carrito permite comprobarlo.
