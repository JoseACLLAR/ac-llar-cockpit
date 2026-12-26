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
//        crea en BC una oferta de venta al cliente de BC de la ficha, con «Nº documento externo» = CRM-<nº de oportunidad con el año> (CRM-26-0006)
//        (así la reconoce la copia diaria, script 39) y una línea con la autocaravana. Si falla la línea, la borra.
//   {"accion":"leer","numero","tipo"?:"oferta"|"pedido","empresa"?}   SOLO LECTURA: cabecera y TODAS las líneas de una
//        oferta (o pedido) de BC, con todos los campos que da la API; si no se dice la empresa, se busca en todas.
//   {"accion":"pedido","oportunidad_id","oferta_bc_no","empresa"?,"oferta_id"?}
//        pasa a pedido una oferta de BC (acción makeOrder de BC; la oferta desaparece y queda el pedido).
//   {"accion":"cliente_alta","oportunidad_id","datos":{…},"forzar"?}   crea el cliente de la ficha en BC, siempre en Liberty
//        (AC-LLAR PRODUCCION; Jose 26/12/2026). Antes busca por NIF, correo y teléfono: con el mismo NIF no crea; con el
//        mismo correo o teléfono devuelve los parecidos y solo sigue con «forzar».
//   {"accion":"cliente_leer","oportunidad_id"}                   SOLO LECTURA: los datos del cliente ahora en BC.
//   {"accion":"cliente_cambio","oportunidad_id","etag","datos":{solo lo que cambia}}   modifica esos datos y ninguno más.
//        Si alguien lo ha tocado en BC desde que se leyó (etag), BC lo rechaza y no se pisa nada.
//        En el entorno de PRUEBAS el cliente creado NO se vincula con la ficha: su nº no es el del BC real. Y un cliente ya
//        vinculado solo se cambia si allí es el mismo (NIF o nombre) que en el BC real.
// Quién puede: administrador, gestor del CRM o el comercial responsable de la oportunidad.
//        El alta va por la página «Ficha_cliente» (servicio web OData de BC) y no por la API v2.0: así el CRM pone los grupos
//        contables y el pago (CONTABLE_CLI) y no interviene ninguna plantilla de BC (Jose 26/12/2026).
// Nunca borra ni bloquea clientes. Sus datos contables solo se ponen al crearlo; «cliente_cambio» no los toca.
// Pendiente de decisión (Jose): ocasión REBU (de momento se rechaza: el IVA del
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
async function bc(tk: string, metodo: string, url: string, cuerpo?: unknown, etag = "*") {
  const r = await fetch(url, {
    method: metodo,
    headers: { Authorization: `Bearer ${tk}`, Accept: "application/json", "Content-Type": "application/json", ...(metodo === "DELETE" || metodo === "PATCH" ? { "If-Match": etag } : {}) },
    body: cuerpo === undefined ? undefined : JSON.stringify(cuerpo),
  });
  const txt = await r.text();
  let j: any = null; try { j = txt ? JSON.parse(txt) : null; } catch { j = { texto: txt.slice(0, 500) }; }
  if (r.status === 412 || (r.status === 409 && metodo === "PATCH")) throw new Fallo("Alguien ha cambiado este cliente en BC mientras lo editabas. No se ha tocado nada: ciérralo y vuelve a abrirlo.", j);
  if (!r.ok) throw new Fallo(`BC contestó ${r.status}: ${j?.error?.message ?? txt.slice(0, 300)}`, j);
  return j;
}

// ---- Clientes (Jose 26/12/2026) ----
// Datos que el CRM puede escribir y su largo máximo en BC. Nada más: lo que no esté aquí se rechaza.
const CAMPOS_CLI: Record<string, number> = {
  displayName: 100, taxRegistrationNumber: 20, addressLine1: 100, postalCode: 20, city: 30, state: 30, country: 10, phoneNumber: 30, email: 80,
};
// Datos contables con los que nace todo cliente (Jose 26/12/2026: sin plantillas; pago «0D - INDETERMI»). Nombres de la página Ficha_cliente.
const CONTABLE_CLI: Record<string, string | boolean> = {
  Gen_Bus_Posting_Group: "GENERICO", VAT_Bus_Posting_Group: "NAC", Customer_Posting_Group: "CLIENTES",
  Payment_Terms_Code: "0D", Payment_Method_Code: "INDETERMI", Prices_Including_VAT: true,
};
// Dato del CRM → campo de Ficha_cliente. El país va antes que CP y población: al cambiarlo, BC los borra.
const FICHA_CLI: [string, string][] = [
  ["displayName", "Name"], ["country", "Country_Region_Code"], ["addressLine1", "Address"], ["postalCode", "Post_Code"], ["city", "City"],
  ["state", "County"], ["phoneNumber", "Phone_No"], ["email", "E_Mail"], ["taxRegistrationNumber", "VAT_Registration_No"],
];
const limpiaNif = (v: unknown) => String(v ?? "").toUpperCase().replace(/[^A-Z0-9]/g, "");
const nueve = (v: unknown) => String(v ?? "").replace(/\D/g, "").slice(-9);

// NIF, NIE o CIF español con su letra o dígito de control correcto
function nifEspanolOk(n: string): boolean {
  const L = "TRWAGMYFPDXBNJZSQVHLCKE";
  let m = n.match(/^([XYZ]?)(\d{7,8})([A-Z])$/);
  if (m && (m[1] ? m[2].length === 7 : m[2].length === 8)) return L[Number((m[1] ? String("XYZ".indexOf(m[1])) : "") + m[2]) % 23] === m[3];
  m = n.match(/^([KLM])(\d{7})([A-Z])$/);
  if (m) return L[Number(m[2]) % 23] === m[3];
  m = n.match(/^([ABCDEFGHJNPQRSUVW])(\d{7})([0-9A-J])$/);
  if (!m) return false;
  let t = 0;
  [...m[2]].forEach((c, i) => { let x = Number(c); if (i % 2 === 0) { x *= 2; if (x > 9) x -= 9; } t += x; });
  const c = (10 - (t % 10)) % 10;
  return m[3] === String(c) || m[3] === "JABCDEFGHI"[c];
}

// Deja los datos como los guarda BC y rechaza los que no se pueden escribir
function datosCliente(d: any): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(d ?? {})) {
    if (!(k in CAMPOS_CLI)) throw new Fallo(`El dato «${k}» no se puede escribir en BC desde el CRM`);
    const t = k === "taxRegistrationNumber" ? limpiaNif(v) : k === "email" ? String(v ?? "").trim().toLowerCase() : k === "country" ? String(v ?? "").trim().toUpperCase() : String(v ?? "").replace(/\s+/g, " ").trim();
    if (t.length > CAMPOS_CLI[k]) throw new Fallo(`«${t.slice(0, 40)}…» es demasiado largo para BC (máximo ${CAMPOS_CLI[k]} letras)`);
    out[k] = t;
  }
  if ("displayName" in out && !out.displayName) throw new Fallo("El nombre no puede quedar vacío");
  if ("taxRegistrationNumber" in out && !out.taxRegistrationNumber) throw new Fallo("El NIF no puede quedar vacío");
  if (out.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(out.email)) throw new Fallo(`El correo «${out.email}» no es válido`);
  if (out.country && !/^[A-Z]{2}$/.test(out.country)) throw new Fallo("El país va con su código de 2 letras (ES, FR, DE…)");
  return out;
}

const CLI_SEL = "$select=id,number,type,displayName,taxRegistrationNumber,addressLine1,addressLine2,postalCode,city,state,country,phoneNumber,email,blocked,lastModifiedDateTime";
const resumenCli = (x: any) => ({ no: x.number, nombre: x.displayName, nif: x.taxRegistrationNumber, telefono: x.phoneNumber, email: x.email, ciudad: x.city });

// Clientes de BC con el mismo NIF, correo o teléfono: en BC ahora mismo y en la copia diaria (que compara sin espacios ni guiones)
async function parecidos(sb: any, tk: string, base: string, d: Record<string, string>, menos = "") {
  const vistos = new Map<string, any>();
  const ver = (c: any, por: string) => { if (c.no && c.no !== menos) { const y = vistos.get(c.no) ?? { ...c, por: [] }; if (!y.por.includes(por)) y.por.push(por); vistos.set(c.no, y); } };
  // BC no deja filtrar por NIF (taxRegistrationNumber «is not filterable»): se lee la lista y se compara aquí, sin espacios ni guiones
  const tel = nueve(d.phoneNumber).length === 9 ? nueve(d.phoneNumber) : "";
  let url = `${base}/customers?$select=number,displayName,taxRegistrationNumber,phoneNumber,email,city`;
  while (url) {
    const p = await bc(tk, "GET", url);
    if (!Array.isArray(p?.value)) throw new Fallo("BC no ha devuelto la lista de clientes: no se puede comprobar si ya existe");
    for (const x of p.value) {
      if (d.taxRegistrationNumber && limpiaNif(x.taxRegistrationNumber) === d.taxRegistrationNumber) ver(resumenCli(x), "NIF");
      if (d.email && String(x.email ?? "").trim().toLowerCase() === d.email) ver(resumenCli(x), "correo");
      if (tel && nueve(x.phoneNumber) === tel) ver(resumenCli(x), "teléfono");
    }
    url = p["@odata.nextLink"] ?? "";
  }
  const copia = async (col: string, valor: string, por: string, like = false) => {
    const c = sb.from("ventas_bc_cliente").select("no,nombre,nif,telefono,movil,email,ciudad").eq("baja", false).limit(10);
    const { data, error } = await (like ? c.like(col, `%${valor}%`) : c.eq(col, valor));
    if (error) throw new Fallo("No se pudo buscar en la copia de clientes: " + error.message);
    for (const x of data ?? []) ver({ no: x.no, nombre: x.nombre, nif: x.nif, telefono: x.telefono || x.movil, email: x.email, ciudad: x.ciudad }, por);
  };
  if (d.taxRegistrationNumber) await copia("nif", d.taxRegistrationNumber, "NIF");
  if (d.email) await copia("email", d.email, "correo");
  if (tel) await copia("tels", tel, "teléfono", true);
  return [...vistos.values()];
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
    if (!["probar", "leer", "oferta", "pedido", "cliente_alta", "cliente_leer", "cliente_cambio"].includes(accion)) return resp({ ok: false, error: "Acción no válida" }, 400);
    if (accion === "probar" && !jefe) return resp({ ok: false, error: "Solo administrador o gestor" }, 403);
    const ent = entorno();
    const api = `https://api.businesscentral.dynamics.com/v2.0/${env("VENTAS_BC_TENANT_ID")}/${encodeURIComponent(ent)}/api/v2.0`;
    const empresas = (Deno.env.get("VENTAS_BC_EMPRESAS") ?? Deno.env.get("VENTAS_BC_EMPRESA") ?? "").split(";").map((x) => x.trim()).filter(Boolean);
    const esCliente = accion.startsWith("cliente_");
    if (accion !== "cliente_leer") reg = { accion: esCliente ? "cliente" : accion, entorno: ent, created_by: email };   // leer no se registra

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
    if (reg) reg.oportunidad_id = opId;
    const { data: op, error: e1 } = await sb.from("ventas_oportunidad").select("id,numero,codigo,ficha_id,responsable_email,vehiculo_bc_no,anulada").eq("id", opId).maybeSingle();
    if (e1 || !op) throw new Fallo("No encuentro la oportunidad");
    if (!jefe && String(op.responsable_email ?? "").toLowerCase() !== email) throw new Fallo("Solo el comercial responsable de la oportunidad (o un gestor) puede enviarla a BC");
    if (op.anulada) throw new Fallo("La oportunidad está anulada");
    const { data: fi } = op.ficha_id ? await sb.from("ventas_ficha").select("bc_no,bc_empresa").eq("id", op.ficha_id).maybeSingle() : { data: null };
    if (!esCliente && !fi?.bc_no) throw new Fallo("La ficha no está vinculada con un cliente de BC (bloque Cliente). Vincúlala o créalo antes.");
    const extDoc = `CRM-${op.codigo || op.numero}`;
    const tk = await token();
    const cias = (await bc(tk, "GET", `${api}/companies`))?.value ?? [];

    if (esCliente) {
      if (!op.ficha_id) throw new Fallo("La oportunidad no tiene ficha de cliente. Pon el nombre y guarda antes.");
      const real = /^production$/i.test(ent);
      // Siempre en Liberty (Jose 26/12/2026: «los clientes mejor grabarlos en Liberty»)
      const empresa = empresas.find((x) => /produc/i.test(x)) ?? empresas[0] ?? "";
      const cia = cias.find((x: any) => x.name === empresa);
      if (!cia) throw new Fallo(`La empresa «${empresa}» no existe en el entorno ${ent}`);
      const base = `${api}/companies(${cia.id})`;
      if (reg) { reg.empresa = empresa; reg.documento_tipo = "cliente"; }
      // Alta ya hecha desde esta ficha en este entorno (también evita crear dos veces por un doble clic)
      const { data: altas, error: e2 } = await sb.from("ventas_bc_envio").select("documento_no").eq("accion", "cliente").eq("ok", true).eq("entorno", ent)
        .eq("peticion->>tipo", "alta").eq("peticion->>ficha_id", op.ficha_id).order("created_at", { ascending: false }).limit(1);
      if (e2) throw new Fallo("No se pudo consultar el registro de envíos: " + e2.message);
      const creado = altas?.[0]?.documento_no ?? null;
      // ¿Está también en la otra empresa? (las listas de clientes de las dos están vinculadas en BC)
      const otras = async (no: string) => {
        const o: Record<string, boolean | null> = {};
        for (const x of cias.filter((y: any) => empresas.includes(y.name) && y.name !== empresa)) {
          try { o[x.name] = !!((await bc(tk, "GET", `${api}/companies(${x.id})/customers?$filter=number eq '${lit(no)}'&$select=number`))?.value?.length); } catch { o[x.name] = null; }
        }
        return o;
      };

      if (accion === "cliente_alta") {
        if (fi?.bc_no) throw new Fallo(`La ficha ya está vinculada con el cliente ${fi.bc_no} de BC`);
        if (creado) throw new Fallo(`Este cliente ya se creó en BC (${ent}) con el nº ${creado}`);
        const d = datosCliente({ country: "ES", ...(c.datos ?? {}) });
        if (!d.displayName) throw new Fallo("Falta el nombre");
        if (!d.taxRegistrationNumber) throw new Fallo("Falta el NIF: sin él no se crea el cliente en BC");
        if (d.country === "ES" && !nifEspanolOk(d.taxRegistrationNumber)) throw new Fallo(`El NIF ${d.taxRegistrationNumber} no es correcto: la letra o el dígito de control no cuadra`);
        const tipo = c.tipo_bc === "Person" || c.tipo_bc === "Company" ? c.tipo_bc : /^[0-9XYZKLM]/.test(d.taxRegistrationNumber) ? "Person" : "Company";
        reg!.peticion = { tipo: "alta", ficha_id: op.ficha_id, datos: { type: tipo, ...d } };
        const dup = await parecidos(sb, tk, base, d);
        const mismoNif = dup.filter((x) => x.por.includes("NIF"));
        if (mismoNif.length) { reg = null; return resp({ ok: false, duplicados: mismoNif, bloquea: true, error: "Ya hay un cliente en BC con ese NIF. No se crea otro: vincula la ficha con él." }); }
        if (dup.length && c.forzar !== true) { reg = null; return resp({ ok: false, duplicados: dup, error: "Hay clientes en BC con el mismo correo o teléfono. Comprueba que no es ninguno de ellos." }); }
        const ficha = `${api.replace(/\/api\/v2\.0$/, "/ODataV4")}/Company('${encodeURIComponent(lit(empresa))}')/Ficha_cliente`;
        // Antes de crear: que la página exista y tenga todos los campos. Si falta alguno, no se crea nada a medias.
        const muestra = (await bc(tk, "GET", `${ficha}?$top=1`))?.value?.[0];
        if (!muestra) throw new Fallo("BC no deja leer la página Ficha_cliente: no se ha creado nada");
        const cuerpo: Record<string, string | boolean> = {};
        for (const [k, campo] of FICHA_CLI) if (d[k]) cuerpo[campo] = d[k];
        Object.assign(cuerpo, CONTABLE_CLI);
        const faltan = Object.keys(cuerpo).filter((k) => !(k in muestra));
        if (faltan.length) throw new Fallo(`La página Ficha_cliente de BC no tiene estos campos: ${faltan.join(", ")}. No se ha creado nada.`);
        if ("Contact_Type" in muestra) cuerpo.Contact_Type = tipo;
        if ("Language_Code" in muestra && d.country === "ES") cuerpo.Language_Code = "ESP";
        (reg!.peticion as any).contable = CONTABLE_CLI;
        const x = await bc(tk, "POST", ficha, cuerpo);
        reg!.documento_no = x.No; reg!.ok = true;   // desde aquí existe en BC, falle lo que falle después
        const n: Record<string, unknown> = { number: x.No, ...Object.fromEntries(FICHA_CLI.map(([k, campo]) => [k, x[campo]])) };
        const contable = Object.fromEntries(Object.keys(CONTABLE_CLI).map((k) => [k, x[k]]));
        reg!.respuesta = { ...resumenCli(n), contable };
        const mal = Object.keys(CONTABLE_CLI).filter((k) => x[k] !== CONTABLE_CLI[k]);
        let aviso = mal.length ? `Creado, pero BC ha guardado distintos estos datos contables: ${mal.map((k) => `${k} «${x[k] ?? ""}»`).join(", ")}. Revísalo en BC.` : "";
        if (real) {
          const { error } = await sb.from("ventas_ficha").update({ bc_no: n.number, vinculado_bc_at: new Date().toISOString(), vinculado_bc_por: email }).eq("id", op.ficha_id).is("bc_no", null);
          if (error) aviso += (aviso ? " " : "") + "Creado en BC, pero no se pudo vincular la ficha: " + error.message;
        }
        const distinto = Object.keys(d).filter((k) => d[k] && String(n[k] ?? "").trim() !== d[k]);   // BC puede completar o cambiar CP y población
        return resp({ ok: true, entorno: ent, pruebas: !real, empresa, numero: x.No, otras: await otras(x.No), distinto: distinto.map((k) => ({ campo: k, puesto: d[k], bc: n[k] ?? "" })), aviso });
      }

      // leer o cambiar: el cliente vinculado; en pruebas, si no hay vínculo, el que se creó desde esta ficha
      const no = fi?.bc_no || (real ? null : creado);
      if (!no) throw new Fallo("La ficha no está vinculada con un cliente de BC" + (real ? "" : " ni se ha creado antes desde ella"));
      const act = (await bc(tk, "GET", `${base}/customers?$filter=number eq '${lit(no)}'&${CLI_SEL}`))?.value?.[0];
      if (!act) throw new Fallo(`El cliente ${no} no está en «${empresa}» (${ent})${real ? "" : ": es una copia de un día y los clientes dados de alta después no están"}`);
      if (!real && fi?.bc_no) {   // el entorno de pruebas es una copia: ese nº puede ser allí otro cliente (uno creado en pruebas)
        const { data: cp, error } = await sb.from("ventas_bc_cliente").select("nombre,nif").eq("no", no).limit(5);
        if (error) throw new Fallo("No se pudo consultar la copia de clientes: " + error.message);
        const txt = (v: unknown) => String(v ?? "").toUpperCase().replace(/\s+/g, " ").trim();
        const nif = limpiaNif(act.taxRegistrationNumber), nom = txt(act.displayName);
        if (!(cp ?? []).some((x: any) => (nif && limpiaNif(x.nif) === nif) || (nom && (txt(x.nombre) === nom || txt(x.nombre).startsWith(nom + " ")))))
          throw new Fallo(`En ${ent} el nº ${no} es otro cliente (${act.displayName}) que en el BC real. No se toca.`);
      }
      if (accion === "cliente_leer") {
        const datos = Object.fromEntries(Object.keys(CAMPOS_CLI).map((k) => [k, String(act[k] ?? "")]));
        return resp({ ok: true, entorno: ent, pruebas: !real, empresa, numero: no, etag: act["@odata.etag"], datos, bloqueado: String(act.blocked ?? "").replace("_x0020_", "").trim(), otras: await otras(no) });
      }
      const d = datosCliente(c.datos);
      const cambios = Object.fromEntries(Object.entries(d).filter(([k, v]) => String(act[k] ?? "").trim() !== v));
      if (!Object.keys(cambios).length) throw new Fallo("No hay nada que cambiar: BC ya tiene esos datos");
      if (!c.etag) throw new Fallo("Vuelve a abrir el cliente antes de cambiarlo");
      if (cambios.taxRegistrationNumber) {
        if (/^(ES)?$/.test(cambios.country ?? String(act.country ?? "")) && !nifEspanolOk(cambios.taxRegistrationNumber)) throw new Fallo(`El NIF ${cambios.taxRegistrationNumber} no es correcto: la letra o el dígito de control no cuadra`);
        const dup = await parecidos(sb, tk, base, { taxRegistrationNumber: cambios.taxRegistrationNumber }, no);
        if (dup.length) { reg = null; return resp({ ok: false, duplicados: dup, bloquea: true, error: "Ese NIF ya lo tiene otro cliente de BC." }); }
      }
      reg!.documento_no = no; reg!.documento_id = act.id;
      reg!.peticion = { tipo: "cambio", ficha_id: op.ficha_id, antes: Object.fromEntries(Object.keys(cambios).map((k) => [k, act[k] ?? ""])), datos: cambios };
      const n = await bc(tk, "PATCH", `${base}/customers(${act.id})`, cambios, String(c.etag));
      reg!.ok = true; reg!.respuesta = resumenCli(n ?? {});
      return resp({ ok: true, entorno: ent, pruebas: !real, empresa, numero: no, cambiados: Object.keys(cambios), distinto: Object.keys(cambios).filter((k) => String(n?.[k] ?? "").trim() !== cambios[k]).map((k) => ({ campo: k, puesto: cambios[k], bc: n?.[k] ?? "" })) });
    }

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
