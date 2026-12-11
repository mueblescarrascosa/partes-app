// Supabase Edge Function: extraer-parte
// Recibe un PDF o una foto de un parte (base64) y devuelve los datos en JSON.
// Proveedor de IA configurable con secretos:
//   IA_PROVEEDOR = orden de prueba, por defecto "anthropic,gemini" (Claude y, si falla, Gemini)
//   ANTHROPIC_API_KEY, ANTHROPIC_MODEL (opcional), ANTHROPIC_EFFORT (opcional: low, medium, high)
//   GEMINI_API_KEY,    GEMINI_MODEL    (opcional)

import { createClient } from "jsr:@supabase/supabase-js@2";
import { coste, conAnthropic, conGemini, type Entrada, type Uso } from "./lector.ts";

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

function resp(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...CORS, "content-type": "application/json" },
  });
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return resp({ error: "Método no permitido" }, 405);

  try {
    // Solo miembros del equipo que pueden escribir usan la IA (evita gasto por terceros y por usuarios de solo lectura)
    const auth = req.headers.get("Authorization") ?? "";
    if (!auth.startsWith("Bearer ")) return resp({ error: "No autorizado" }, 401);
    const sb = createClient(
      Deno.env.get("SUPABASE_URL")!,
      Deno.env.get("SUPABASE_ANON_KEY") ?? Deno.env.get("SUPABASE_PUBLISHABLE_KEY") ?? "",
      { global: { headers: { Authorization: auth } } },
    );
    const { data: miembro, error: e1 } = await sb.rpc("es_miembro");
    if (e1 || !miembro) return resp({ error: "No autorizado" }, 401);
    const { data: escribe, error: e2 } = await sb.rpc("puede_escribir");
    if (e2 || !escribe) return resp({ error: "Tu usuario es de solo lectura" }, 403);

    const { data, mime, proveedor: forzar } = await req.json() as Entrada & { proveedor?: string };
    if (!data || !mime) return resp({ error: "Faltan datos del archivo" }, 400);
    const permitidos = ["application/pdf", "image/jpeg", "image/png", "image/webp"];
    if (!permitidos.includes(mime)) return resp({ error: `Tipo no admitido: ${mime}` }, 400);
    if (data.length > 14_000_000) return resp({ error: "Archivo demasiado grande (máx. ~10 MB)" }, 413);

    // Orden de prueba: Claude primero y Gemini de respaldo (configurable con IA_PROVEEDOR="gemini,anthropic")
    const orden = (Deno.env.get("IA_PROVEEDOR") ?? "anthropic,gemini").toLowerCase().split(",").map((x) => x.trim());
    const disponibles = (forzar ? [forzar] : orden).filter((p) =>
      (p === "anthropic" && Deno.env.get("ANTHROPIC_API_KEY")) || (p === "gemini" && Deno.env.get("GEMINI_API_KEY")));
    if (!disponibles.length) return resp({ error: "No hay ninguna clave de IA configurada (ANTHROPIC_API_KEY o GEMINI_API_KEY)" }, 500);
    const fallos: string[] = [];
    // Registro del gasto (si falla, no impide devolver los datos)
    const registrar = async (proveedor: string, uso: Uso) => {
      try {
        const { data: aj } = await sb.from("ajustes").select("datos").eq("id", 1).maybeSingle();
        uso.coste_usd = coste(uso.modelo, uso.tokens_in, uso.tokens_out, aj?.datos?.PRECIOS_IA ?? {});
        const { error } = await sb.from("lecturas_ia").insert({ proveedor, ...uso });
        if (error) console.error("registro uso", error.message);
      } catch (e) { console.error("registro uso", e); }
    };
    for (const proveedor of disponibles) {
      try {
        const { datos, uso } = proveedor === "gemini" ? await conGemini({ data, mime }) : await conAnthropic({ data, mime });
        await registrar(proveedor, uso);
        return resp({ datos, proveedor, uso });
      } catch (e) {
        const u = (e as { uso?: Uso }).uso;
        if (u) await registrar(proveedor, u);   // lectura cobrada aunque la respuesta no sirviera
        console.error(proveedor, e);
        fallos.push(`${proveedor}: ${(e as Error).message}`);
      }
    }
    return resp({ error: fallos.join(" | ") }, 502);
  } catch (e) {
    console.error(e);
    return resp({ error: String((e as Error).message ?? e) }, 500);
  }
});
