# Pasarela de pago de StickerSound

Una web estática no puede saber si alguien pagó: hace falta un servidor que hable con el proveedor de cobro. Este directorio es ese
servidor, el mínimo posible: una tabla de pedidos y tres funciones de Supabase. El cobro lo hace **la página de pago del proveedor**
(Polar o Stripe, se elige con `PAYMENT_PROVIDER`): ni la web ni estas funciones ven jamás una tarjeta.

> Estado: **construida y probada con proveedores simulados; todavía no desplegada ni probada contra Polar o Stripe reales.**
> Mientras `payApi` esté vacío en `js/config.js`, la tienda sigue siendo de demostración y lo dice en pantalla.

## Qué proveedor usar

Comprobado el 11-12-2026 en las páginas oficiales de cada uno (las condiciones cambian: míralas antes de decidir).

| | Quién puede cobrar | Comisión por venta (tarjeta de fuera de EE. UU.) | Notas |
| --- | --- | --- | --- |
| **Polar** (recomendado desde República Dominicana) | Lista RD entre sus países de pago, por Stripe Connect Express | 5 % + 0,50 USD (plan gratuito) + 1,5 % si la tarjeta no es de EE. UU.; retiro: 0,25 % + 0,25 USD y 0–1,25 % de transferencia internacional según el país | Es el «vendedor oficial» (merchant of record): asume el impuesto de ventas de cada país. Retiene los fondos 7 días en cuentas nuevas; los retiros tardan 4–7 días hábiles; mínimo 10 USD. Revisa y aprueba cada cuenta a su criterio |
| **Stripe** | Solo negocios en sus países; **República Dominicana no está** (en Latinoamérica solo Brasil y México) | 2,9 % + 0,30 USD + 1,5 % tarjeta internacional | Para usarlo desde RD haría falta una empresa y un banco en un país admitido (p. ej. una LLC de EE. UU. con Stripe Atlas, 500 USD): asunto de un contador, no de este código |
| ~~Lemon Squeezy~~ | — | — | **Descartado**: ya no admite altas y cierra el 31-03-2027 |
| PayPal | Cuentas de RD pueden recibir (5,40 % + 0,30 USD en cobros internacionales) | — | **No implementado** (plan B). Sin confirmar si un comprador puede pagar con tarjeta sin cuenta PayPal desde un comercio dominicano |

Con precios de 0,99–2,49 USD, las comisiones fijas se comen entre el 16 % y el 57 % de cada venta. Con un pedido mínimo (p. ej. 2,99 USD) el
peso baja al 14 % (Stripe) o al 23 % (Polar). Conviene decidirlo antes de lanzar.

## Cómo funciona

```
navegador ─ POST create-checkout {correo, packs} ─▶ la función pone los precios (tabla catalog_packs), crea el pedido
          ◀─ {pedido, token, URL de pago} ────────  y la sesión de pago en el proveedor
navegador ─▶ página de pago del proveedor ─ paga ─▶ vuelve a la web con ?pago=<pedido>.<token> (la web quita el token de la dirección)
proveedor ─ webhook firmado ─▶ payment-webhook: verifica la firma, el importe y la moneda ─▶ el pedido pasa a «paid»
navegador ─ POST order-status {pedido, token} ─▶ {status, packs si está pagado}  → pantalla de entrega
```

| Archivo | Qué es |
| --- | --- |
| `migrations/…_pedidos.sql` | tablas `catalog_packs`, `orders`, `payment_events` (con RLS y sin políticas) y las funciones SQL que son la única vía de acceso. No depende del proveedor |
| `migrations/…_catalogo.sql` | precios del catálogo, **generado** desde `js/catalog.js` con `node supabase/catalog-sql.mjs` |
| `functions/_shared/` | toda la lógica (Web APIs estándar: corre igual en Deno y en Node): `handlers.mjs`, `polar.mjs` y `stripe.mjs` (cada uno es el único archivo que conoce a su proveedor), `db.mjs`, `core.mjs`, `app.mjs` (elige proveedor) |
| `functions/{create-checkout,order-status,payment-webhook}/index.ts` | envoltorios de 4 líneas para Deno |
| `config.toml` | `verify_jwt = false`: el navegador (sin cuenta) y el proveedor no envían JWT de Supabase; cada función valida lo suyo |

## Puesta en marcha con Polar (entorno de pruebas primero)

Polar tiene dos entornos separados, con cuentas, productos y claves propios: **sandbox** (`sandbox.polar.sh`, no mueve dinero, su documentación no pide
verificar identidad) y producción (`polar.sh`). Empieza siempre por sandbox.

1. En `sandbox.polar.sh`: crea tu cuenta y una organización.
2. Crea **un producto** «Pedido StickerSound»: pago único, precio fijo de 1,00 USD (es solo un valor de relleno: cada pago lo sustituye por el total del pedido).
   No lo publiques en una tienda ni crees enlaces de pago con él (quien pagara por ahí no tendría pedido en StickerSound). Copia su ID (un UUID).
3. Crea un **token de acceso de la organización** (en los ajustes de la organización) con el permiso `checkouts:write`. Cópialo directamente al secreto de Supabase del paso 5: no lo pegues en ningún chat.
4. Supabase: crea el proyecto, aplica las dos migraciones (`supabase db push`, o pega los `.sql` de `migrations/` en orden en el editor SQL) y despliega
   `supabase functions deploy create-checkout order-status payment-webhook --no-verify-jwt`.
5. **Secretos**, en el panel de Supabase → *Edge Functions* → *Secrets* (nunca en el repositorio ni en un chat):

   | Secreto | Valor |
   | --- | --- |
   | `PAYMENT_PROVIDER` | `polar` |
   | `POLAR_SERVER` | `sandbox` (luego `production`). Sin valor por defecto a propósito: apuntar a producción por descuido movería dinero real |
   | `POLAR_ACCESS_TOKEN` | el token del paso 3 |
   | `POLAR_PRODUCT_ID` | el UUID del paso 2 |
   | `POLAR_WEBHOOK_SECRET` | `whsec_…` (paso 6) |
   | `SITE_URL` | `https://leogrox.github.io/stickersound/` (adonde vuelve el comprador; también fija el origen CORS permitido) |
   | `CURRENCY` | opcional, `usd` por defecto (los precios del catálogo están en esa moneda) |

   Supabase añade solo `SUPABASE_URL` y la clave de servicio (`SUPABASE_SECRET_KEYS`, o la heredada `SUPABASE_SERVICE_ROLE_KEY`,
   que Supabase retira a finales de 2026; el código acepta las dos).
6. **Webhook en Polar** (en los ajustes de la organización, sección de webhooks): URL `https://<proyecto>.supabase.co/functions/v1/payment-webhook`, formato *Raw*, y solo
   estos eventos: `order.paid` y `order.refunded`. Copia el secreto del endpoint al secreto `POLAR_WEBHOOK_SECRET`. (Los secretos nuevos usan Standard
   Webhooks; los antiguos de Polar usaban otra clave. El código acepta las dos.)
7. **Web**: en `js/config.js` pon `payApi: "https://<proyecto>.supabase.co/functions/v1"` y `payName: "Polar"`, y publica.
8. **Prueba real en sandbox**: añade un pack, paga con la tarjeta `4242 4242 4242 4242` (cualquier fecha futura y CVC) y comprueba que vuelves a la web, que
   el pedido queda en `paid` (tabla `orders`) y que la entrega muestra los packs. Mira *Logs* de las funciones si algo falla. Esto comprueba justo lo que
   aquí **no** se ha podido comprobar (ver «Qué NO se ha comprobado»).
9. Para cobrar de verdad: repite los pasos 1–3 y 6 en `polar.sh` (organización, producto, token y webhook propios), cambia `POLAR_SERVER` a `production`
   con sus secretos y completa lo de la lista siguiente.

### Antes de cobrar dinero de verdad (Polar)

- **Revisión de la organización** (lista de Polar, todo obligatorio): un producto, el checkout por API, **verificar tu identidad** (documento + selfie, por Stripe Identity),
  conectar una cuenta de pagos (Stripe Connect Express), describir lo que vendes (mín. 30 caracteres), una web `https://` que cargue en menos de 5 s (no detrás de
  contraseña ni de un «próximamente») y un correo de soporte verificado. Un correo personal (Gmail, Outlook…) o de otro dominio solo da un aviso.
- **Política de uso aceptable de Polar**: permite activos digitales (iconos, diseños, audio…), pero prohíbe infringir derechos de autor y marcas, los «marketplaces» que venden
  productos de otros y los descargadores de contenido de terceros; pone **en revisión** las herramientas de generación con IA. Aprueba o rechaza a su criterio. Vende packs con
  material propio o con licencia: ningún proveedor acepta de buen grado stickers hechos con fragmentos de películas, series o música de terceros, y además es un riesgo legal tuyo.
- **Textos legales**: términos, privacidad, reembolsos/desistimiento y datos del vendedor. Los tiene que redactar quien vende; no se incluyen aquí.
- **Impuestos**: según su documentación, Polar asume el impuesto de ventas de cada país donde vendes. Tus impuestos locales los resuelves tú con un contador.
- **Datos que salen hacia Polar**: correo del comprador, importe total, id del pedido y lista de ids de packs (metadata de la venta). El recibo de Polar nombra el producto
  «Pedido», no cada pack.
- **Pedidos abandonados**: Polar no avisa cuando alguien cierra su página de pago; el pedido queda «pending» (solo cuenta para el tope de 5 pendientes por correo y hora).
  Y no hay botón «volver a la tienda» en esa página: el comprador cierra la pestaña y el carrito sigue intacto.
- **Precios y pedido mínimo**: ver arriba.

## Puesta en marcha con Stripe

Solo si tienes un negocio y un banco en un país que Stripe admite. Mismos pasos 4 y 7 de arriba (`payName: "Stripe"`), y:

1. Cuenta de Stripe en modo de prueba. 2. Secretos: `PAYMENT_PROVIDER=stripe`, `STRIPE_SECRET_KEY` (`sk_test_…`, luego `sk_live_…`), `STRIPE_WEBHOOK_SECRET`, `SITE_URL`
   (y `CURRENCY` opcional). 3. Webhook en Stripe (Developers → Webhooks → Add endpoint): misma URL de `payment-webhook` y estos eventos:
   `checkout.session.completed`, `checkout.session.async_payment_succeeded`, `checkout.session.async_payment_failed`, `checkout.session.expired`, `charge.refunded`;
   copia su *Signing secret* (`whsec_…`) a `STRIPE_WEBHOOK_SECRET`. 4. Prueba con `4242 4242 4242 4242`. 5. Para cobrar de verdad: claves `live`, un webhook nuevo en modo
   `live` con su propio `whsec_…`, textos legales e impuestos (p. ej. Stripe Tax). Stripe sí vuelve a la web si el comprador cancela (`?pago=cancelado`).

## Cambiar precios o packs

Edita `js/catalog.js` y genera la migración: `node supabase/catalog-sql.mjs > supabase/migrations/<AAAAMMDDHHMMSS>_catalogo.sql`; aplícala.
El servidor cobra lo que diga `catalog_packs`, nunca lo que mande el navegador. Un pack que ya no está en el catálogo se desactiva.

## Pruebas

Todo corre sin cuentas ni red. Hace falta Node 22 y, **fuera del proyecto**, `@electric-sql/pglite` (PostgreSQL en WebAssembly) y, opcionalmente,
`stripe` y `standardwebhooks` (para las comparaciones con las librerías oficiales); se encuentran con `NODE_PATH`, igual que Playwright.

```
export NODE_PATH=<node_modules con @electric-sql/pglite, stripe y standardwebhooks>
node --test tests/pay-db.test.mjs tests/pay-api.test.mjs tests/pay-stripe.test.mjs tests/pay-polar.test.mjs   # 89 pruebas
NODE_PATH=<playwright>:<pglite> node tests/e2e-pay.js                                                         # navegador real, de punta a punta
```

- `pay-db`: el SQL sobre PostgreSQL real con los roles de Supabase (precios del servidor, límites, eventos repetidos, importes, estados, permisos de `anon`).
- `pay-api`: manejadores completos sobre esa base (CORS, firmas, reintentos, claves, errores sin filtrar secretos, recorrido completo).
- `pay-stripe`: firma y traducción de eventos, y **comparación con la librería oficial `stripe`**.
- `pay-polar`: firma Standard Webhooks (**comparada con la librería oficial `standardwebhooks`**, con el secreto nuevo y el antiguo), traducción de eventos, la petición de pago
  y el recorrido completo (`createApp` → REST → SQL real) con Polar simulado: precio del servidor, aviso firmado, repetidos, importes distintos a revisión, reembolsos y configuración.
- `e2e-pay.js`: la web real, por HTTP, contra las funciones reales y una base real; solo la API y la página de pago son un doble (`tests/pay-server.mjs`, simula Stripe: el flujo del navegador no depende del proveedor).
- Además se provocaron averías a propósito (16 en la base y Stripe: sin comprobar el importe, firmas sin validar, token cualquiera, CORS abierto, claves mal enviadas, direcciones sin validar…;
  18 en Polar: firma sin tolerancia o siempre válida, impuestos contados como importe, descuentos permitidos, servidor por defecto = producción, URL de pago de cualquier dominio…) y las pruebas detectaron todas.

**Qué NO se ha comprobado**: nada contra Polar ni Stripe reales (ni siquiera en su entorno de pruebas), ni en el entorno de ejecución de Supabase (Deno + PostgREST; aquí se prueba con Node y las mismas Web APIs),
ni pagos con tarjeta reales, 3-D Secure, impuestos, disputas o recibos. De Polar, en concreto, se apoya en su documentación pero hay que ver en la prueba real del paso 8:
que acepta un precio de un solo uso (`prices`) sobre un producto de precio fijo, la cabecera `Polar-Version: 2026-10`, que `checkout_id` del pedido coincide con el id de la sesión,
que `metadata` pasa de la sesión al pedido y que `net_amount` es el precio fijado (sin impuestos).

## Decisiones de seguridad

- El navegador **nunca** toca la base de datos: RLS activado sin políticas, `anon` y `authenticated` sin permisos, y las funciones SQL solo las ejecuta `service_role`.
- Los precios y el importe los fija el servidor; el webhook rechaza (pedido a «review», sin entrega) cualquier importe o moneda distintos del pedido. Con Polar se compara el importe
  **antes de impuestos** (`net_amount`) y no se admiten códigos de descuento.
- Webhook: firma HMAC-SHA256 sobre el cuerpo exacto, tolerancia de 5 minutos, y cada evento se aplica una sola vez (clave primaria `(provider, event_id)`). Si la base falla responde 500 para que el proveedor reintente.
- El token del comprador (256 bits aleatorios) solo se guarda como SHA-256; la comparación es en tiempo constante; pedido inexistente y token erróneo responden igual.
- CORS limitado al origen de `SITE_URL`, cuerpos con tope de tamaño, máximo 5 pedidos pendientes por correo y hora, una URL de pago solo si es de `stripe.com` / `polar.sh`.
- Las URLs de retorno salen de `SITE_URL`, nunca de la petición. Los registros no llevan correos, tokens ni claves.
- Los secretos solo viven en los secretos de Supabase. Ninguno está en el repositorio.

## Límites (sin adornos)

- **El contenido de los packs no está protegido.** Los stickers se generan en el navegador a partir del catálogo, que es código público del sitio: quien sepa
  leerlo puede generarlos sin pagar. La pasarela controla el flujo de compra y la pantalla de entrega, no es DRM. Para vender packs de verdad hay que alojarlos
  en Storage privado y entregarlos con URLs firmadas tras comprobar el pago (no implementado).
- Un proveedor a la vez y una sola moneda (USD). Otro (PayPal, Mercado Pago, Wompi…) se añade escribiendo otro adaptador como `polar.mjs`
  (`{ name, createCheckout, parseWebhook }`) sin tocar la base ni los manejadores; un `PAYMENT_PROVIDER` desconocido deja las funciones en 503.
- Sin captcha ni límite por IP (solo por correo); un atacante puede crear pedidos pendientes con correos distintos. Sin limpieza automática de pedidos antiguos ni panel de pedidos (se ven en el editor de tablas de Supabase). Un pedido en `review` hay que resolverlo a mano.
- Reembolsos parciales se ignoran (solo un reembolso total quita el acceso). Sin cuentas de comprador: la «llave» es el enlace de entrega.
- En la app de Android, el pago se abre en el navegador del teléfono (la app solo carga la web de StickerSound); al volver, «Tienes un pago en curso» en el carrito permite comprobarlo.
