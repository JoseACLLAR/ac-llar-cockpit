// ======================================================================
// CRM de ventas AC-LLAR · Edge Function ventas-entrada-correo
//
// SOLO LECTURA DEL CORREO. Lee dos buzones y guarda las solicitudes en la bandeja «Entradas» del CRM
// (ventas_entradas_cargar → ventas_entrada):
//   · el de ventas, con los correos que envía el formulario de la web;
//   · el del chatbot de WhatsApp, con los avisos que resumen cada conversación. De estos solo entran los de venta y los
//     que llegan sin área clara; los de alquiler y soporte (taller) se quedan en el buzón.
// Si un buzón falla, el otro se lee igual. A Microsoft Graph solo se le hacen peticiones
// GET: no marca, mueve, borra ni contesta ningún correo. La única petición POST a Microsoft es la que pide el token.
// La app de Entra debe estar limitada a ESOS buzones desde Exchange (rol «Application Mail.Read» con ámbito) y NO tener
// además el permiso Mail.Read general en Entra: los dos se suman y abrirían todos los buzones de la empresa.
//
// La IP del visitante, que viene en el correo, no se guarda.
// No crea oportunidades: eso lo hace una persona en la pantalla «Entradas».
//
// Se llama cada 5 minutos con la cabecera x-guard. Cuerpo opcional: {"dias": 7} para releer hasta 30 días atrás.
//
// Secretos (Supabase → Edge Functions → Secrets; NUNCA en el código ni en el repo):
//   VENTAS_CORREO_TENANT_ID, VENTAS_CORREO_CLIENT_ID, VENTAS_CORREO_CLIENT_SECRET   app de Entra de solo lectura
//   VENTAS_CORREO_BUZON       buzón que se lee
//   VENTAS_CORREO_REMITENTE   dirección desde la que envía el formulario de la web
//   VENTAS_CORREO_BUZON_WHATSAPP, VENTAS_CORREO_REMITENTE_WHATSAPP   lo mismo para el chatbot (sin ellos no se lee)
//   VENTAS_SYNC_GUARD         la misma clave que usa ventas-bc-sync
// SUPABASE_URL y SUPABASE_SERVICE_ROLE_KEY los pone Supabase solo.
// ======================================================================

import { createClient } from "npm:@supabase/supabase-js@2";

const env = (k: string) => {
  const v = Deno.env.get(k);
  if (!v) throw new Error(`Falta el secreto ${k}`);
  return v;
};

async function token(): Promise<string> {
  const r = await fetch(`https://login.microsoftonline.com/${env("VENTAS_CORREO_TENANT_ID")}/oauth2/v2.0/token`, {
    method: "POST", // petición a Microsoft para pedir el token, no al buzón
    body: new URLSearchParams({
      client_id: env("VENTAS_CORREO_CLIENT_ID"),
      client_secret: env("VENTAS_CORREO_CLIENT_SECRET"),
      scope: "https://graph.microsoft.com/.default",
      grant_type: "client_credentials",
    }),
  });
  if (!r.ok) throw new Error(`Token de Entra: ${r.status} ${(await r.text()).slice(0, 300)}`);
  return (await r.json()).access_token;
}

// Solo GET. Correos de un remitente recibidos desde una fecha, en todas las carpetas (aunque alguien lo haya movido).
async function leerCorreos(tk: string, desde: Date, buzon: string, remitente: string): Promise<any[]> {
  const filtro = `receivedDateTime ge ${desde.toISOString()} and from/emailAddress/address eq '${remitente.replace(/'/g, "''")}'`;
  let url: string | undefined = `https://graph.microsoft.com/v1.0/users/${encodeURIComponent(buzon)}/messages` +
    `?$select=id,internetMessageId,receivedDateTime,isDraft,body&$top=50&$filter=${encodeURIComponent(filtro)}`;
  const filas: any[] = [];
  while (url) {
    const r: Response = await fetch(url, { method: "GET", headers: { Authorization: `Bearer ${tk}`, Accept: "application/json" } });
    if (!r.ok) throw new Error(`Correo ${r.status}: ${(await r.text()).slice(0, 300)}`);
    const j = await r.json();
    filas.push(...(j.value ?? []));
    url = j["@odata.nextLink"];
  }
  return filas.filter((m) => !m.isDraft);
}

const ENTIDADES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };
const caracter = (n: number) => (n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : "");
function aTexto(html: string): string {
  return html
    .replace(/<(style|script|head)\b[\s\S]*?<\/\1>/gi, "")
    .replace(/\r?\n/g, " ")
    .replace(/<br\s*\/?>|<\/(p|div|tr|li)>/gi, "\n")
    .replace(/<[^>]+>/g, "")
    .replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (t, e) =>
      /^#x/i.test(e) ? caracter(parseInt(e.slice(2), 16)) : e[0] === "#" ? caracter(Number(e.slice(1))) : ENTIDADES[e.toLowerCase()] ?? t)
    .replace(/[ \t\u00a0]+/g, " ")
    .replace(/ *\n */g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

// «…/venta/benimar-tessoro-496-peugeot-140cv-t2024/» → «Benimar Tessoro 496 Peugeot 140cv T2024»
function vehiculoDe(pagina: string | null): string | null {
  const m = /\/venta\/([a-z0-9-]+)/i.exec(pagina ?? "");
  if (!m) return null;
  return m[1].split("-").filter(Boolean).map((p) => p[0].toUpperCase() + p.slice(1)).join(" ") || null;
}

const SIN_IP = /^\s*IP del visitante:.*$/gim;

function textoDe(m: any): string {
  const cuerpo = String(m.body?.content ?? "");
  return String(m.body?.contentType ?? "").toLowerCase() === "text" ? cuerpo.replace(/\r/g, "").trim() : aTexto(cuerpo);
}

function leerFormulario(m: any) {
  const texto = textoDe(m);
  const base = { ref: m.internetMessageId || m.id, recibido_at: m.receivedDateTime };
  // Los campos van antes de «Mensaje:»; lo que escriba el visitante después no se interpreta como campo
  const corte = /^\s*Mensaje:[ \t]*/im.exec(texto);
  const cabecera = corte ? texto.slice(0, corte.index) : "";
  const campo = (rotulo: string) => {
    const r = new RegExp(`^\\s*${rotulo}:[ \\t]*(.*)$`, "im").exec(cabecera);
    return r && r[1].trim() ? r[1].trim() : null;
  };
  const nombre = campo("Nombre"), email = campo("Email"), telefono = campo("Tel[eé]fono");
  if (!corte || (!email && !telefono)) {
    // Formato desconocido: no se pierde, entra con el texto completo y marcada para revisar
    return { ...base, leido: false, mensaje: texto.replace(SIN_IP, "").trim() };
  }
  const pagina = campo("Formulario remitido desde");
  const resto = texto.slice(corte.index + corte[0].length);
  const ips = [...resto.matchAll(SIN_IP)]; // la buena es la última: la pone el formulario al final
  const mensaje = (ips.length ? resto.slice(0, ips[ips.length - 1].index) : resto).trim();
  const vehiculo_txt = vehiculoDe(pagina);
  return {
    ...base, leido: true, pagina, de_vehiculo: !!vehiculo_txt, vehiculo_txt, nombre, email, telefono,
    provincia: campo("Provincia"), localidad: campo("Localidad"), cp: campo("C[oó]digo Postal"), mensaje: mensaje || null,
  };
}

// Aviso del chatbot. Dos formatos: «Nueva derivación» (con prioridad, causa y área) e «Interés de compra detectado» (siempre
// venta, sin área). Devuelve null si es de alquiler o de soporte.
function leerChatbot(m: any) {
  const texto = textoDe(m);
  const base = { ref: m.internetMessageId || m.id, recibido_at: m.receivedDateTime };
  // Los campos van antes del resumen; lo que diga el resumen no se interpreta como campo
  const corte = /^[ \t]*Resumen(?: de la consulta)?:?[ \t]*$/im.exec(texto);
  const cabecera = corte ? texto.slice(0, corte.index) : "";
  const campo = (rotulo: string) => {
    const r = new RegExp(`^[^\\p{L}\\n]*${rotulo}:[ \\t]*(.*)$`, "imu").exec(cabecera); // delante puede llevar un icono
    return r && r[1].trim() ? r[1].trim() : null;
  };
  const telefono = campo("Tel[eé]fono");
  if (!corte || !telefono) return { ...base, leido: false, mensaje: texto };
  if (/^(alquiler|soporte|taller)$/i.test(campo("[AÁ]rea") ?? "")) return null;
  const mensaje = texto.slice(corte.index + corte[0].length).replace(/^[ \t]*Ver conversaciones[ \t]*$[\s\S]*/im, "").trim();
  return {
    ...base, leido: true, telefono, nombre: campo("Nombre"), email: campo("Email"), provincia: campo("Procedencia"),
    prioridad: campo("Prioridad"), mensaje: mensaje || null,
  };
}

Deno.serve(async (req) => {
  const guard = Deno.env.get("VENTAS_SYNC_GUARD");
  if (!guard || req.headers.get("x-guard") !== guard) return new Response("No autorizado", { status: 401 });
  const sb = createClient(env("SUPABASE_URL"), env("SUPABASE_SERVICE_ROLE_KEY"), { auth: { persistSession: false } });
  const cuerpo = await req.json().catch(() => ({}));
  const dias = Math.min(30, Math.max(0, Number(cuerpo?.dias) || 0));
  const dia = 86400000;
  let tk: Promise<string> | null = null;

  async function leer(origen: string, clave: string, sufijo: string, interpretar: (m: any) => any) {
    try {
      // Desde la última lectura correcta menos 1 día de margen (los repetidos se ignoran). La primera vez, 1 día.
      const { data: est, error: e0 } = await sb.from("ventas_sync_estado").select("ultimo_ok").eq("clave", clave).maybeSingle();
      if (e0) throw new Error(e0.message);
      const ultimo = est?.ultimo_ok ? new Date(est.ultimo_ok).getTime() : Date.now();
      const desde = new Date(Math.max(Date.now() - 30 * dia, dias ? Date.now() - dias * dia : ultimo - dia));
      const correos = await leerCorreos(await (tk ??= token()), desde, env("VENTAS_CORREO_BUZON" + sufijo), env("VENTAS_CORREO_REMITENTE" + sufijo));
      const filas = correos.map(interpretar).filter(Boolean);
      const { data, error } = await sb.rpc("ventas_entradas_cargar", { p_filas: filas, p_origen: origen });
      if (error) throw new Error(error.message);
      return { ok: true, ...data, apartados: correos.length - filas.length };
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      await sb.rpc("ventas_sync_error", { p_clave: clave, p_error: msg });
      return { ok: false, error: msg };
    }
  }

  const web = await leer("web", "correo_web", "", leerFormulario);
  const whatsapp = Deno.env.get("VENTAS_CORREO_BUZON_WHATSAPP") ? await leer("whatsapp", "correo_whatsapp", "_WHATSAPP", leerChatbot) : null;
  const ok = web.ok && (!whatsapp || whatsapp.ok);
  return Response.json({ ok, web, whatsapp }, { status: ok ? 200 : 500 });
});
