// ======================================================================
// CRM de ventas AC-LLAR · Edge Function ventas-bc-escribe (ESCRITURA en Business Central)
//
// Regla de oro 4 (Jose, 21/12/2026): el CRM solo escribe en BC por esta función, y solo ofertas, pedidos y
// clientes; NUNCA facturas ni nada contable. Usa una app de Entra propia para escribir («CRM ventas - escritura BC»),
// distinta de la de lectura, y apunta al entorno de PRUEBAS de BC hasta que Jose dé su OK. Cada envío, bien o mal,
// queda registrado en ventas_bc_envio (script 57).
//
// Acciones (cuerpo JSON):
//   {"accion":"probar"}                                          admin o gestor: comprueba la conexión y lista empresas
//   {"accion":"oferta","oportunidad_id","vehiculo_bc_no","precio_con_iva","condiciones"?}
//        crea en BC una oferta de venta al cliente de BC de la ficha, con «Nº documento externo» = CRM-<nº oportunidad>
//        (así la reconoce la copia diaria, script 39) y una línea con la autocaravana. Si falla la línea, la borra.
//   {"accion":"leer","numero","tipo"?:"oferta"|"pedido","empresa"?}   SOLO LECTURA: cabecera y TODAS las líneas de una
//        oferta (o pedido) de BC, con todos los campos que da la API; si no se dice la empresa, se busca en todas.
//   {"accion":"pedido","oportunidad_id","oferta_bc_no","empresa"?,"oferta_id"?}
//        pasa a pedido una oferta de BC (acción makeOrder de BC; la oferta desaparece y queda el pedido).
// Quién puede: administrador, gestor del CRM o el comercial responsable de la oportunidad.
// Pendiente de decisión (Jose): alta y modificación de clientes; ocasión REBU (de momento se rechaza: el IVA del
// margen se hace a mano en BC); código de vendedor de BC (de momento lo pone BC según el cliente).
//
// Secretos (Supabase › Edge Functions › Secrets; NUNCA en el código):
//   VENTAS_BC_TENANT_ID        (ya existe, el mismo de la lectura)
//   VENTAS_BCW_CLIENT_ID, VENTAS_BCW_CLIENT_SECRET   app de Entra de ESCRITURA
//   VENTAS_BCW_ENTORNO         entorno de BC donde se escribe (CRM-PRUEBAS). PRODUCTION se rechaza salvo que
//                              VENTAS_BCW_PRODUCCION = "SI" (solo cuando Jose lo apruebe).
//   VENTAS_BC_EMPRESAS         (ya existe) empresas de BC; la primera, por defecto
// SUPABASE_URL, SUPABASE_ANON_KEY y SUPABASE_SERVICE_ROLE_KEY los pone Supabase solo.
// ======================================================================

import { createClient } from "npm:@supabase/supabase-js@2";

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const env = (k: string) => { const v = Deno.env.get(k); if (!v) throw new Error(`Falta el secreto ${k}`); return v; };
const resp = (b: unknown, status = 200) => Response.json(b, { status, headers: CORS });
const lit = (s: string) => s.replace(/'/g, "''");
const IVA = 1.21;

class Fallo extends Error { constructor(m: string, public detalle?: unknown) { super(m); } }

async function token(): Promise<string> {
  const body = new URLSearchParams({
    client_id: env("VENTAS_BCW_CLIENT_ID"),
    client_secret: env("VENTAS_BCW_CLIENT_SECRET"),
    scope: "https://api.businesscentral.dynamics.com/.default",
    grant_type: "client_credentials",
  });
  const r = await fetch(`https://login.microsoftonline.com/${env("VENTAS_BC_TENANT_ID")}/oauth2/v2.0/token`, { method: "POST", body });
  if (!r.ok) throw new Fallo(`Microsoft no da permiso a la app de escritura (${r.status}). Revisa VENTAS_BCW_CLIENT_ID y VENTAS_BCW_CLIENT_SECRET.`, await r.text());
  return (await r.json()).access_token;
}

function entorno(): string {
  const e = env("VENTAS_BCW_ENTORNO").trim();
  if (/^production$/i.test(e) && Deno.env.get("VENTAS_BCW_PRODUCCION") !== "SI")
    throw new Fallo("La escritura en el BC real (PRODUCTION) aún no está aprobada. Usa el entorno de pruebas.");
  return e;
}

// Llamada a la API v2.0 de BC. Devuelve el JSON (o null si BC no devuelve cuerpo).
async function bc(tk: string, metodo: string, url: string, cuerpo?: unknown) {
  const r = await fetch(url, {
    method: metodo,
    headers: { Authorization: `Bearer ${tk}`, Accept: "application/json", "Content-Type": "application/json", ...(metodo === "DELETE" || metodo === "PATCH" ? { "If-Match": "*" } : {}) },
    body: cuerpo === undefined ? undefined : JSON.stringify(cuerpo),
  });
  const txt = await r.text();
  let j: any = null; try { j = txt ? JSON.parse(txt) : null; } catch { j = { texto: txt.slice(0, 500) }; }
  if (!r.ok) throw new Fallo(`BC contestó ${r.status}: ${j?.error?.message ?? txt.slice(0, 300)}`, j);
  return j;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  const sb = createClient(env("SUPABASE_URL"), env("SUPABASE_SERVICE_ROLE_KEY"), { auth: { persistSession: false } });
  let reg: Record<string, unknown> | null = null;   // fila del registro (se guarda al final, vaya bien o mal)
  try {
    const usuario = createClient(env("SUPABASE_URL"), env("SUPABASE_ANON_KEY"),
      { auth: { persistSession: false }, global: { headers: { Authorization: req.headers.get("Authorization") ?? "" } } });
    const { data: yo } = await usuario.auth.getUser();
    const email = (yo?.user?.email ?? "").toLowerCase();
    if (!email) return resp({ ok: false, error: "Hace falta iniciar sesión" }, 401);
    const { data: rol } = await usuario.rpc("mi_rol");
    const { data: gestor } = await usuario.rpc("ventas_es_gestor");
    const jefe = rol === "admin" || gestor === true;
    if (!jefe && rol !== "comercial") return resp({ ok: false, error: "Sin permiso para enviar a BC" }, 403);

    const c = await req.json().catch(() => ({}));
    const accion = String(c?.accion || "");
    if (!["probar", "leer", "oferta", "pedido"].includes(accion)) return resp({ ok: false, error: "Acción no válida" }, 400);
    if (accion === "probar" && !jefe) return resp({ ok: false, error: "Solo administrador o gestor" }, 403);
    const ent = entorno();
    const api = `https://api.businesscentral.dynamics.com/v2.0/${env("VENTAS_BC_TENANT_ID")}/${encodeURIComponent(ent)}/api/v2.0`;
    const empresas = (Deno.env.get("VENTAS_BC_EMPRESAS") ?? Deno.env.get("VENTAS_BC_EMPRESA") ?? "").split(";").map((x) => x.trim()).filter(Boolean);
    reg = { accion, entorno: ent, created_by: email };

    if (accion === "leer") {
      reg = null;   // solo lectura: no se registra
      const num = String(c.numero || "").trim();
      if (!num) throw new Fallo("Falta el nº de la oferta");
      const ruta = c.tipo === "pedido" ? "salesOrders" : "salesQuotes", lineas = c.tipo === "pedido" ? "salesOrderLines" : "salesQuoteLines";
      const tk = await token();
      const cias = ((await bc(tk, "GET", `${api}/companies`))?.value ?? [])
        .filter((x: any) => c.empresa ? x.name === c.empresa : empresas.length ? empresas.includes(x.name) : true);
      for (const cia of cias) {
        const doc = (await bc(tk, "GET", `${api}/companies(${cia.id})/${ruta}?$filter=number eq '${lit(num)}'&$expand=${lineas}`))?.value?.[0];
        if (doc) {
          const { [lineas]: ls, ...cab } = doc;
          (ls ?? []).sort((a: any, b: any) => Number(a.sequence ?? 0) - Number(b.sequence ?? 0));
          return resp({ ok: true, entorno: ent, empresa: cia.name, tipo: c.tipo === "pedido" ? "pedido" : "oferta", cabecera: cab, lineas: ls ?? [] });
        }
      }
      throw new Fallo(`No encuentro la ${c.tipo === "pedido" ? "orden" : "oferta"} ${num} en el entorno ${ent}${c.empresa ? " (" + c.empresa + ")" : ""}`);
    }

    if (accion === "probar") {
      const tk = await token();
      const cias = (await bc(tk, "GET", `${api}/companies`))?.value ?? [];
      const nombres = cias.map((x: any) => x.name);
      reg = { ...reg, ok: true, respuesta: { empresas: nombres } };
      return resp({ ok: true, entorno: ent, empresas: nombres, configuradas: empresas, faltan: empresas.filter((e) => !nombres.includes(e)) });
    }

    // ---- oportunidad, permiso y cliente de BC
    const opId = String(c.oportunidad_id || "");
    if (!/^[0-9a-f-]{36}$/i.test(opId)) throw new Fallo("Falta la oportunidad");
    reg.oportunidad_id = opId;
    const { data: op, error: e1 } = await sb.from("ventas_oportunidad").select("id,numero,ficha_id,responsable_email,vehiculo_bc_no,anulada").eq("id", opId).maybeSingle();
    if (e1 || !op) throw new Fallo("No encuentro la oportunidad");
    if (!jefe && String(op.responsable_email ?? "").toLowerCase() !== email) throw new Fallo("Solo el comercial responsable de la oportunidad (o un gestor) puede enviarla a BC");
    if (op.anulada) throw new Fallo("La oportunidad está anulada");
    const { data: fi } = op.ficha_id ? await sb.from("ventas_ficha").select("bc_no,bc_empresa").eq("id", op.ficha_id).maybeSingle() : { data: null };
    if (!fi?.bc_no) throw new Fallo("La ficha no está vinculada con un cliente de BC (bloque Cliente). El alta de clientes en BC llegará después.");
    const extDoc = `CRM-${op.numero}`;
    const tk = await token();
    const cias = (await bc(tk, "GET", `${api}/companies`))?.value ?? [];

    if (accion === "oferta") {
      const veh = String(c.vehiculo_bc_no || "").trim();
      const precio = Number(c.precio_con_iva);
      if (!veh) throw new Fallo("Falta el vehículo concreto");
      if (!(precio > 0) || precio > 1_000_000) throw new Fallo("Precio con IVA no válido");
      // REBU (ocasión comprada a particular): el IVA va solo sobre el margen; hasta probar cómo lo quiere BC, se hace a mano.
      const { data: rb } = await sb.from("ventas_vehiculo_rebu").select("rebu").eq("no", veh).maybeSingle();
      if (rb?.rebu) throw new Fallo("Este vehículo de ocasión va en REBU (IVA solo del margen). De momento, su oferta se hace a mano en BC.");
      const { data: pr } = await sb.from("ventas_bc_producto").select("empresa").eq("no", veh).maybeSingle();
      const empresa = fi.bc_empresa || pr?.empresa || empresas[0];
      if (!empresa) throw new Fallo("No sé en qué empresa de BC crear la oferta (falta VENTAS_BC_EMPRESAS)");
      if (fi.bc_empresa && pr?.empresa && pr.empresa !== fi.bc_empresa)
        throw new Fallo(`El cliente está en «${fi.bc_empresa}» y el vehículo en «${pr.empresa}». Hazla a mano en BC o vincula el cliente de esa empresa.`);
      reg.empresa = empresa;
      const cia = cias.find((x: any) => x.name === empresa);
      if (!cia) throw new Fallo(`La empresa «${empresa}» no existe en el entorno ${ent}`);
      const base = `${api}/companies(${cia.id})`;
      // el entorno de pruebas es una copia de un día: el cliente o el vehículo pueden no estar
      const cli = (await bc(tk, "GET", `${base}/customers?$filter=number eq '${lit(fi.bc_no)}'&$select=id,number,displayName,blocked`))?.value?.[0];
      if (!cli) throw new Fallo(`El cliente ${fi.bc_no} no existe en «${empresa}» del entorno ${ent}${/prod/i.test(ent) ? "" : " (es una copia: los clientes dados de alta después no están)"}`);
      if (cli.blocked && String(cli.blocked).trim() && cli.blocked !== "_x0020_") throw new Fallo(`El cliente ${fi.bc_no} está bloqueado en BC (${cli.blocked})`);
      const art = (await bc(tk, "GET", `${base}/items?$filter=number eq '${lit(veh)}'&$select=id,number,displayName,blocked`))?.value?.[0];
      if (!art) throw new Fallo(`El vehículo ${veh} no existe en «${empresa}» del entorno ${ent}`);
      if (art.blocked) throw new Fallo(`El vehículo ${veh} está bloqueado en BC`);

      const cab = { customerNumber: fi.bc_no, externalDocumentNumber: extDoc };
      reg.peticion = { cabecera: cab, vehiculo: veh, precio_con_iva: precio };
      const of = await bc(tk, "POST", `${base}/salesQuotes`, cab);
      reg.documento_tipo = "oferta"; reg.documento_no = of.number; reg.documento_id = of.id;
      const conIva = of.pricesIncludeTax === true;
      const unitPrice = conIva ? precio : Math.round((precio / IVA) * 100) / 100;
      const linea = { lineType: "Item", lineObjectNumber: veh, quantity: 1, unitPrice };
      (reg.peticion as any).linea = linea;
      try {
        await bc(tk, "POST", `${base}/salesQuotes(${of.id})/salesQuoteLines`, linea);
        // condiciones como líneas de comentario (máx. 5 de 100 caracteres)
        const txt = String(c.condiciones || "").replace(/\s+/g, " ").trim();
        for (let i = 0, n = 0; i < txt.length && n < 5; i += 100, n++)
          await bc(tk, "POST", `${base}/salesQuotes(${of.id})/salesQuoteLines`, { lineType: "Comment", description: txt.slice(i, i + 100) });
      } catch (e) {
        await bc(tk, "DELETE", `${base}/salesQuotes(${of.id})`).catch(() => null);   // no dejar ofertas a medias
        reg.documento_no = null; reg.documento_id = null;
        throw e;
      }
      const fin = await bc(tk, "GET", `${base}/salesQuotes(${of.id})?$select=number,totalAmountExcludingTax,totalAmountIncludingTax,status,validUntilDate`);
      reg.ok = true; reg.respuesta = fin;
      return resp({ ok: true, entorno: ent, empresa, numero: of.number, total_con_iva: fin?.totalAmountIncludingTax, total_sin_iva: fin?.totalAmountExcludingTax, valida_hasta: fin?.validUntilDate, cliente: cli.displayName });
    }

    // accion === "pedido"
    const num = String(c.oferta_bc_no || "").trim();
    if (!num) throw new Fallo("Falta el nº de la oferta de BC");
    if (c.oferta_id && /^[0-9a-f-]{36}$/i.test(String(c.oferta_id))) reg.oferta_id = String(c.oferta_id);
    // empresa: la que se registró al crear la oferta; si no, la del cliente o la primera
    const { data: prev } = await sb.from("ventas_bc_envio").select("empresa").eq("accion", "oferta").eq("ok", true).eq("entorno", ent).eq("documento_no", num).order("created_at", { ascending: false }).limit(1);
    const empresa = String(c.empresa || prev?.[0]?.empresa || fi.bc_empresa || empresas[0] || "");
    reg.empresa = empresa;
    const cia = cias.find((x: any) => x.name === empresa);
    if (!cia) throw new Fallo(`La empresa «${empresa}» no existe en el entorno ${ent}`);
    const base = `${api}/companies(${cia.id})`;
    const of = (await bc(tk, "GET", `${base}/salesQuotes?$filter=number eq '${lit(num)}'&$select=id,number,customerNumber,externalDocumentNumber`))?.value?.[0];
    if (!of) throw new Fallo(`La oferta ${num} ya no está en BC (${ent}): ¿se pasó ya a pedido o se borró?`);
    if (of.customerNumber !== fi.bc_no) throw new Fallo(`La oferta ${num} es de otro cliente (${of.customerNumber})`);
    reg.peticion = { oferta: num, id: of.id };
    await bc(tk, "POST", `${base}/salesQuotes(${of.id})/Microsoft.NAV.makeOrder`);
    // el pedido nuevo conserva el «Nº documento externo» de la oferta
    const peds = (await bc(tk, "GET", `${base}/salesOrders?$filter=externalDocumentNumber eq '${lit(of.externalDocumentNumber || extDoc)}' and customerNumber eq '${lit(fi.bc_no)}'&$select=id,number,orderDate,totalAmountIncludingTax,lastModifiedDateTime`))?.value ?? [];
    peds.sort((a: any, b: any) => String(b.lastModifiedDateTime).localeCompare(String(a.lastModifiedDateTime)));
    const ped = peds[0];
    reg.ok = true; reg.documento_tipo = "pedido"; reg.documento_no = ped?.number ?? null; reg.documento_id = ped?.id ?? null; reg.respuesta = ped ?? { aviso: "pedido creado; no lo encuentro por el nº documento externo" };
    return resp({ ok: true, entorno: ent, empresa, pedido: ped?.number ?? null, total_con_iva: ped?.totalAmountIncludingTax ?? null });
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    if (reg) { reg.ok = false; reg.error = msg; if (e instanceof Fallo && e.detalle) reg.respuesta = e.detalle as any; }
    return resp({ ok: false, error: msg }, 200);
  } finally {
    if (reg) { const { error } = await sb.from("ventas_bc_envio").insert(reg); if (error) console.error("registro ventas_bc_envio:", error.message); }
  }
});
