// ======================================================================
// CRM de ventas AC-LLAR · Edge Function ventas-bc-sync (parte 1: vehículos)
//
// SOLO LECTURA DE BUSINESS CENTRAL. A BC solo se le hacen peticiones GET. La única petición POST es la que pide
// el token a Microsoft (login.microsoftonline.com). Además, la app de Entra «CRM ventas - lectura BC» solo tiene
// el permiso D365 READ en BC: aunque este código intentara escribir, BC lo rechazaría (comprobado el 14/12/2026).
//
// Qué hace: lee de la página publicada Ficha_producto las autocaravanas (Caravana = sí) de la empresa configurada,
// mira en los movimientos de producto (ItemLedgerEntries) cuáles ya han salido (venta o consumo) y lo pasa todo a
// la función ventas_bc_sync_productos() de la base de datos, que actualiza ventas_bc_producto sin borrar nada.
//
// Secretos (se guardan en Supabase → Edge Functions → Secrets; NUNCA en el código ni en el repo):
//   VENTAS_BC_TENANT_ID, VENTAS_BC_CLIENT_ID, VENTAS_BC_CLIENT_SECRET   app de Entra de solo lectura
//   VENTAS_BC_ENTORNO   (p. ej. PRODUCTION)        VENTAS_BC_EMPRESA   (p. ej. AC-LLAR PRODUCCION)
//   VENTAS_SYNC_GUARD   clave que debe venir en la cabecera x-guard para poder ejecutar la función
// SUPABASE_URL y SUPABASE_SERVICE_ROLE_KEY los pone Supabase solo.
// ======================================================================

import { createClient } from "npm:@supabase/supabase-js@2";

const env = (k: string) => {
  const v = Deno.env.get(k);
  if (!v) throw new Error(`Falta el secreto ${k}`);
  return v;
};

const CAMPOS = [
  "No", "Description", "Blocked", "Sales_Blocked", "Last_Date_Modified", "Inventory", "Qty_on_Sales_Order",
  "Qty_on_Purch_Order", "Unit_Price", "Precio_oferta", "Unit_Cost", "Last_Direct_Cost", "Gen_Prod_Posting_Group",
  "Caravana", "Temporada", "Matricula", "Marca", "Modelo", "Chasis", "Tipo", "Kilometros", "Ubicacion_Actual",
  "Distribucion", "DestinoPrevisto", "Financiacion", "Primera_matriculacion", "No_Bastidor", "Url_HQ",
];

async function token(): Promise<string> {
  const body = new URLSearchParams({
    client_id: env("VENTAS_BC_CLIENT_ID"),
    client_secret: env("VENTAS_BC_CLIENT_SECRET"),
    scope: "https://api.businesscentral.dynamics.com/.default",
    grant_type: "client_credentials",
  });
  const r = await fetch(`https://login.microsoftonline.com/${env("VENTAS_BC_TENANT_ID")}/oauth2/v2.0/token`, {
    method: "POST", // petición a Microsoft para pedir el token, no a BC
    body,
  });
  if (!r.ok) throw new Error(`Token de Entra: ${r.status} ${await r.text()}`);
  return (await r.json()).access_token;
}

// Solo GET. Sigue las páginas (@odata.nextLink) hasta traerlo todo.
async function leerTodo(url: string, tk: string): Promise<any[]> {
  const filas: any[] = [];
  let siguiente: string | undefined = url;
  while (siguiente) {
    const r = await fetch(siguiente, { method: "GET", headers: { Authorization: `Bearer ${tk}`, Accept: "application/json" } });
    if (!r.ok) throw new Error(`BC ${r.status}: ${(await r.text()).slice(0, 500)}`);
    const j = await r.json();
    filas.push(...(j.value ?? []));
    siguiente = j["@odata.nextLink"];
  }
  return filas;
}

const lit = (s: string) => `'${String(s).replace(/'/g, "''")}'`;

Deno.serve(async (req) => {
  if (req.headers.get("x-guard") !== Deno.env.get("VENTAS_SYNC_GUARD") || !Deno.env.get("VENTAS_SYNC_GUARD")) {
    return new Response("No autorizado", { status: 401 });
  }
  const sb = createClient(env("SUPABASE_URL"), env("SUPABASE_SERVICE_ROLE_KEY"), { auth: { persistSession: false } });
  try {
    const tk = await token();
    const odata = `https://api.businesscentral.dynamics.com/v2.0/${env("VENTAS_BC_TENANT_ID")}/${env("VENTAS_BC_ENTORNO")}/ODataV4/Company(${encodeURIComponent(lit(env("VENTAS_BC_EMPRESA")))})`;

    // 1. Autocaravanas de la ficha de producto
    const productos = await leerTodo(
      `${odata}/Ficha_producto?$filter=${encodeURIComponent("Caravana eq true")}&$select=${CAMPOS.join(",")}`, tk);

    // 2. ¿Han salido? Solo hace falta mirarlo en las que no tienen inventario. Salida = movimiento con cantidad
    //    negativa (venta, consumo en ensamblado, ajuste negativo…). Se consulta en grupos de 15 productos.
    const sinInventario = productos.filter((p) => Number(p.Inventory ?? 0) < 1).map((p) => p.No);
    const conSalida = new Set<string>();
    for (let i = 0; i < sinInventario.length; i += 15) {
      const grupo = sinInventario.slice(i, i + 15);
      const filtro = `(${grupo.map((n) => `Item_No eq ${lit(n)}`).join(" or ")}) and Quantity lt 0`;
      const movs = await leerTodo(`${odata}/ItemLedgerEntries?$filter=${encodeURIComponent(filtro)}&$select=Item_No`, tk);
      movs.forEach((m) => conSalida.add(m.Item_No));
    }

    const filas = productos.map((p) => ({ ...p, Con_salida: conSalida.has(p.No) }));
    const { data, error } = await sb.rpc("ventas_bc_sync_productos", { p_filas: filas });
    if (error) throw new Error(`Base de datos: ${error.message}`);
    return Response.json({ ok: true, leidos_bc: productos.length, con_salida: conSalida.size, resultado: data });
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    await sb.rpc("ventas_sync_error", { p_clave: "bc_productos", p_error: msg });
    return Response.json({ ok: false, error: msg }, { status: 500 });
  }
});
