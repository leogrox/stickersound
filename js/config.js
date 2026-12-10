"use strict";
/* Configuración del sitio.
   payApi: URL de las funciones de Supabase, p. ej. https://<proyecto>.supabase.co/functions/v1
           Vacío = pagos de demostración: no se cobra nada. Solo se rellena cuando las funciones están
           desplegadas y probadas (ver supabase/README.md).
   supportEmail: correo de contacto que se muestra si un pago necesita revisión (opcional). */
const CONFIG = { payApi: "", supportEmail: "" };
