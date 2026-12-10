// Envoltorio mínimo para Deno (Supabase Edge Functions): toda la lógica está en ../_shared y se prueba en Node.
import { createApp } from "../_shared/app.mjs";

const app = createApp(Deno.env.toObject());
Deno.serve((req: Request) => app.createCheckout(req));
