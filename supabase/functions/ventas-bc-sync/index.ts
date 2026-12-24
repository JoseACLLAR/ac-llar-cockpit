// ======================================================================
// CRM de ventas AC-LLAR · Edge Function ventas-bc-sync (vehículos, facturas de compra y clientes)
//
// SOLO LECTURA DE BUSINESS CENTRAL. A BC solo se le hacen peticiones GET. La única petición POST es la que pide
// el token a Microsoft (login.microsoftonline.com). Además, la app de Entra «CRM ventas - lectura BC» solo tiene
// el permiso D365 READ en BC: aunque este código intentara escribir, BC lo rechazaría (comprobado el 14/12/2026).
//
// Qué hace: lee de la página publicada Ficha_producto las autocaravanas (Caravana = sí) de la empresa principal y
// su inventario y pedidos en todas las empresas configuradas (los productos se dan de alta en Producción y se
// replican a Costa Blanca, donde se opera con sus unidades; Jose 14/12/2026). Mira en los movimientos de producto
// (ItemLedgerEntries) de cada empresa cuáles ya han salido (venta o consumo) y lo pasa todo a la función
// ventas_bc_sync_productos() de la base de datos, que actualiza ventas_bc_producto sin borrar nada. Después trae las
// facturas de compra registradas de esas autocaravanas (ventas_bc_sync_compras → ventas_bc_factura_compra).
// Facturas de venta registradas de esas autocaravanas (ventas_bc_sync_ventas → ventas_bc_factura), y ofertas y pedidos
// de venta abiertos (ventas_bc_sync_documentos → ventas_bc_documento), en la misma carga.
// Clientes (Jose 14/12/2026: copia mínima diaria): llamada aparte con el cuerpo {"partes":["clientes"]}; lee la página
// Ficha_cliente de cada empresa (solo los campos que usa el CRM) y la pasa a ventas_bc_sync_clientes().
// Sin cuerpo (o {"partes":["vehiculos"]}) hace vehículos + facturas de compra, como hasta ahora.
// Desde el CRM (botones, Jose 15/12/2026): un usuario con sesión (admin, comercial o gestor) puede pedir
//   {"cliente":"C00123"}  → vuelve a leer ese cliente en BC y actualiza la copia;
//   {"recientes":true}    → trae los clientes creados o modificados en BC desde ayer (los dados de alta hoy).
//   {"vehiculos":true}   → carga normal de vehículos (+ compras, ventas, ofertas, HQ); solo admin y gestores.
// Esas llamadas no llevan x-guard: se comprueba la sesión del usuario y su rol con mi_rol() / ventas_es_gestor().
// Flota de alquiler de HQ (Jose 15/12/2026): en la carga diaria normal, y sola con {"partes":["hq"]}. SOLO GET a
//   /fleets/vehicles con el usuario de HQ «CRM» (rol «CRM lectura»: solo puede ver vehículos) → ventas_hq_sync_flota().
//   Si no están los secretos de HQ, esta parte se salta sin error.
//
// Secretos (se guardan en Supabase → Edge Functions → Secrets; NUNCA en el código ni en el repo):
//   VENTAS_BC_TENANT_ID, VENTAS_BC_CLIENT_ID, VENTAS_BC_CLIENT_SECRET   app de Entra de solo lectura
//   VENTAS_BC_ENTORNO   (p. ej. PRODUCTION)
//   VENTAS_BC_EMPRESAS  empresas separadas por «;». La primera es la que da de alta los productos (sus datos mandan);
//                       en las demás solo se suman inventario, pedidos y movimientos. Ej.:
//                       AC-LLAR PRODUCCION;AC-LLAR Costa Blanca S.L.   (si no está, se usa VENTAS_BC_EMPRESA, una sola)
//   VENTAS_SYNC_GUARD   clave que debe venir en la cabecera x-guard para poder ejecutar la función
//   VENTAS_HQ_TENANT_TOKEN, VENTAS_HQ_USER_TOKEN   tokens de HQ (empresa y usuario «CRM» de solo lectura)
//   VENTAS_HQ_API       raíz de la API de HQ; si no está: https://api-europe.caagcrm.com/api-europe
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

// Como leerTodo, pero si BC rechaza un campo opcional (p. ej. taxCode en las líneas, REBU 21/12/2026) repite sin él.
async function leerConOpcional(url: string, sinOpcional: string, tk: string): Promise<any[]> {
  try { return await leerTodo(url, tk); } catch (_) { return await leerTodo(sinOpcional, tk); }
}

const lit = (s: string) => `'${String(s).replace(/'/g, "''")}'`;

const num = (v: unknown) => Number(v ?? 0) || 0;
// Autocaravana en una factura, oferta o pedido de venta: una de las que llegan de la ficha de producto o un código con
// prefijo de autocaravana (ACT nuevas, ACOC ocasión, AC- y CB- alquiler). Las vendidas de temporadas pasadas ya no
// tienen marcada «Caravana» en BC (Jose 15/12/2026: 294 facturas con autocaravana en Producción desde 2024).
const esAutocaravana = (caravanas: Set<string>, n: string) => caravanas.has(n) || /^(ACT|ACOC|AC-|CB-)/i.test(n ?? "");
const norm = (s: unknown) => String(s ?? "").toUpperCase().replace(/[^A-Z0-9]/g, "");

const CAMPOS_CLIENTE = [
  "No", "Name", "Name_2", "VAT_Registration_No", "Phone_No", "MobilePhoneNo", "E_Mail", "Address", "Address_2", "Post_Code",
  "City", "County", "Salesperson_Code", "Responsibility_Center", "Blocked", "Privacy_Blocked", "Last_Date_Modified",
];

// Clientes de todas las empresas configuradas. Se mandan a la base de datos en trozos de 1.000 y al final se cierra
// la carga (los que ya no llegan quedan de baja, sin borrarse).
async function sincronizarClientes(sb: any, tk: string, empresas: string[], odata: (e: string) => string) {
  const ahora = new Date().toISOString();
  const leidos: Record<string, number> = {};
  for (const e of empresas) {
    const filas = await leerTodo(`${odata(e)}/Ficha_cliente?$select=${CAMPOS_CLIENTE.join(",")}`, tk);
    leidos[e] = filas.length;
    for (let i = 0; i < filas.length; i += 1000) {
      const { error } = await sb.rpc("ventas_bc_sync_clientes", { p_empresa: e, p_filas: filas.slice(i, i + 1000), p_ahora: ahora });
      if (error) throw new Error(`Base de datos (clientes ${e}): ${error.message}`);
    }
  }
  const { data, error } = await sb.rpc("ventas_bc_sync_clientes_cierre", { p_empresas: empresas, p_ahora: ahora, p_detalle: { leidos } });
  if (error) throw new Error(`Base de datos (cierre de clientes): ${error.message}`);
  return { ok: true, ...data };
}

// Régimen de IVA de las líneas (script 55). Si la base aún no tiene la función (script 55 sin ejecutar), no falla la
// carga: solo lo avisa en la respuesta.
async function guardarRegimen(sb: any, filas: any[]) {
  if (!filas.length) return { regimen_leidos: 0 };
  const { data, error } = await sb.rpc("ventas_bc_sync_regimen", { p_filas: filas });
  if (error) return { regimen_leidos: filas.length, regimen_error: error.message };
  return { regimen_leidos: filas.length, ...data };
}

// Facturas de venta registradas (API v2.0 salesInvoices) de todas las empresas que llevan una línea de autocaravana.
// Primera vez: desde «ventas_desde» (cuerpo) o el 01/01/2024; después, las modificadas desde la última carga correcta.
async function sincronizarVentas(sb: any, tk: string, empresas: string[], caravanas: Set<string>, cuerpo: any) {
  const api = `https://api.businesscentral.dynamics.com/v2.0/${env("VENTAS_BC_TENANT_ID")}/${env("VENTAS_BC_ENTORNO")}/api/v2.0`;
  const cias = await leerTodo(`${api}/companies`, tk);
  const { data: est } = await sb.from("ventas_sync_estado").select("ultimo_ok").eq("clave", "bc_ventas").maybeSingle();
  let filtro: string;
  if (cuerpo?.ventas_desde) filtro = `postingDate ge ${cuerpo.ventas_desde}`;
  else if (est?.ultimo_ok) filtro = `lastModifiedDateTime gt ${new Date(new Date(est.ultimo_ok).getTime() - 2 * 864e5).toISOString()}`;
  else filtro = "postingDate ge 2024-01-01";
  const filas: any[] = [];
  const regimenes: any[] = [];
  for (const e of empresas) {
    const cia = cias.find((c) => c.name === e);
    if (!cia) throw new Error(`No encuentro la empresa ${e} en BC`);
    const base = `${api}/companies(${cia.id})/salesInvoices?$filter=${encodeURIComponent(filtro)}` +
      `&$select=number,postingDate,dueDate,customerNumber,orderNumber,salesperson,totalAmountExcludingTax,totalAmountIncludingTax,remainingAmount`;
    const facturas = await leerConOpcional(`${base}&$expand=salesInvoiceLines($select=lineType,lineObjectNumber,netAmount,amountExcludingTax,taxCode)`,
      `${base}&$expand=salesInvoiceLines($select=lineType,lineObjectNumber,netAmount,amountExcludingTax)`, tk);
    for (const f of facturas) {
      const l = (f.salesInvoiceLines ?? []).find((x: any) => x.lineType === "Item" && esAutocaravana(caravanas, x.lineObjectNumber));
      if (!l) continue;
      const { salesInvoiceLines: _, ...cab } = f;
      // Importe sin IVA de la(s) línea(s) del vehículo (Jose 20/12/2026: el precio de venta es el del vehículo; los
      // accesorios de la factura no cuentan hasta que las ofertas los lleven). netAmount = tras el descuento de factura.
      const vehiculoImporte = (f.salesInvoiceLines ?? [])
        .filter((x: any) => x.lineType === "Item" && x.lineObjectNumber === l.lineObjectNumber)
        .reduce((t: number, x: any) => t + Number(x.netAmount ?? x.amountExcludingTax ?? 0), 0);
      filas.push({ Empresa: e, ...cab, lineObjectNumber: l.lineObjectNumber, vehiculoImporte });
      // Régimen de IVA (REBU, Jose 21/12/2026): código de IVA de cualquier línea; si alguna dice REBU, manda esa.
      const codigos = (f.salesInvoiceLines ?? []).map((x: any) => String(x.taxCode ?? "").trim()).filter(Boolean);
      const regimen = codigos.find((c: string) => /REBU/i.test(c)) ?? l.taxCode ?? codigos[0];
      if (regimen) regimenes.push({ tabla: "venta", no: `${e}/${f.number}`, regimen });
    }
  }
  const { data, error } = await sb.rpc("ventas_bc_sync_ventas", { p_filas: filas });
  if (error) throw new Error(`Base de datos (ventas): ${error.message}`);
  const reg = await guardarRegimen(sb, regimenes);
  return { ok: true, filtro, ...data, ...reg };
}

// Ofertas y pedidos de venta ABIERTOS (API v2.0 salesQuotes / salesOrders) con línea de autocaravana, de todas las
// empresas. Se leen enteros cada vez (son pocos): lo que ya no llega queda inactivo en la copia (no se borra).
async function sincronizarDocumentos(sb: any, tk: string, empresas: string[], caravanas: Set<string>) {
  const api = `https://api.businesscentral.dynamics.com/v2.0/${env("VENTAS_BC_TENANT_ID")}/${env("VENTAS_BC_ENTORNO")}/api/v2.0`;
  const cias = await leerTodo(`${api}/companies`, tk);
  const comunes = "number,customerNumber,salesperson,status,totalAmountExcludingTax,totalAmountIncludingTax,lastModifiedDateTime,externalDocumentNumber";
  const tipos = [
    { tipo: "oferta", ruta: "salesQuotes", campos: `${comunes},documentDate,validUntilDate`, lineas: "salesQuoteLines" },
    { tipo: "pedido", ruta: "salesOrders", campos: `${comunes},orderDate`, lineas: "salesOrderLines" },
  ];
  const filas: any[] = [];
  for (const e of empresas) {
    const cia = cias.find((c) => c.name === e);
    if (!cia) throw new Error(`No encuentro la empresa ${e} en BC`);
    for (const t of tipos) {
      const docs = await leerTodo(`${api}/companies(${cia.id})/${t.ruta}?$select=${t.campos}` +
        `&$expand=${t.lineas}($select=lineType,lineObjectNumber)`, tk);
      for (const d of docs) {
        const l = (d[t.lineas] ?? []).find((x: any) => x.lineType === "Item" && esAutocaravana(caravanas, x.lineObjectNumber));
        if (!l) continue;
        const { [t.lineas]: _, ...cab } = d;
        filas.push({ Tipo: t.tipo, Empresa: e, ...cab, lineObjectNumber: l.lineObjectNumber });
      }
    }
  }
  const { data, error } = await sb.rpc("ventas_bc_sync_documentos", { p_filas: filas });
  if (error) throw new Error(`Base de datos (ofertas y pedidos): ${error.message}`);
  return { ok: true, ...data };
}

// Pedidos de compra ABIERTOS (API v2.0 purchaseOrders) con línea de autocaravana, de todas las empresas (Jose 23-24/12/2026):
// fecha prometida por el proveedor para la prioridad «Sin prisa». Solo GET. De la línea se toma expectedReceiptDate
// («Fecha recepción esperada», que BC calcula desde la prometida); si no viene, la fecha solicitada de la cabecera.
async function sincronizarPedidosCompra(sb: any, tk: string, empresas: string[], caravanas: Set<string>) {
  const api = `https://api.businesscentral.dynamics.com/v2.0/${env("VENTAS_BC_TENANT_ID")}/${env("VENTAS_BC_ENTORNO")}/api/v2.0`;
  const cias = await leerTodo(`${api}/companies`, tk);
  const filas: any[] = [];
  const fecha = (v: unknown) => { const t = String(v ?? "").slice(0, 10); return /^\d{4}-\d{2}-\d{2}$/.test(t) && !t.startsWith("0001") ? t : null; };
  for (const e of empresas) {
    const cia = cias.find((c) => c.name === e);
    if (!cia) throw new Error(`No encuentro la empresa ${e} en BC`);
    const base = `${api}/companies(${cia.id})/purchaseOrders`;
    const lin = "lineType,lineObjectNumber,quantity,receivedQuantity";
    const pedidos = await leerConOpcional(
      `${base}?$select=number,orderDate,vendorName,requestedReceiptDate&$expand=purchaseOrderLines($select=${lin},expectedReceiptDate)`,
      `${base}?$select=number,orderDate,vendorName&$expand=purchaseOrderLines($select=${lin})`, tk);
    for (const d of pedidos) {
      for (const l of d.purchaseOrderLines ?? []) {
        if (l.lineType !== "Item" || !esAutocaravana(caravanas, l.lineObjectNumber)) continue;
        const pendiente = Number(l.quantity ?? 0) - Number(l.receivedQuantity ?? 0);
        if (pendiente <= 0) continue;   // ya recibida
        filas.push({ Empresa: e, number: d.number, orderDate: d.orderDate, vendorName: d.vendorName, lineObjectNumber: l.lineObjectNumber,
          fechaPrometida: fecha(l.expectedReceiptDate) ?? fecha(d.requestedReceiptDate), pendiente });
      }
    }
  }
  const { data, error } = await sb.rpc("ventas_bc_sync_pedidos_compra", { p_filas: filas });
  if (error) throw new Error(`Base de datos (pedidos de compra): ${error.message}`);
  return { ok: true, ...data };
}

async function sincronizarCompras(sb: any, tk: string, empresas: string[], caravanas: Set<string>, cuerpo: any) {
  const api = `https://api.businesscentral.dynamics.com/v2.0/${env("VENTAS_BC_TENANT_ID")}/${env("VENTAS_BC_ENTORNO")}/api/v2.0`;
  const cias = await leerTodo(`${api}/companies`, tk);
  // Proveedores que son empresas del grupo (compra interna): nombre de una empresa configurada, AC-LLAR o Liberty Road,
  // o los del secreto opcional VENTAS_BC_PROVEEDORES_INTERNOS (separados por «;»).
  const internos = [...empresas, ...(Deno.env.get("VENTAS_BC_PROVEEDORES_INTERNOS") ?? "").split(";")].map(norm).filter(Boolean);
  const esInterno = (nombre: string) => { const n = norm(nombre); return n.includes("ACLLAR") || n.includes("LIBERTYROAD") || internos.some((i) => n.includes(i)); };
  const { data: est } = await sb.from("ventas_sync_estado").select("ultimo_ok").eq("clave", "bc_compras").maybeSingle();
  let filtro: string;
  if (cuerpo?.compras_desde) filtro = `postingDate ge ${cuerpo.compras_desde}`;
  else if (est?.ultimo_ok) filtro = `lastModifiedDateTime gt ${new Date(new Date(est.ultimo_ok).getTime() - 2 * 864e5).toISOString()}`;
  else filtro = "postingDate ge 2024-01-01";
  const filas: any[] = [];
  const regimenes: any[] = [];
  for (const e of empresas) {
    const cia = cias.find((c) => c.name === e);
    if (!cia) throw new Error(`No encuentro la empresa ${e} en BC`);
    const base = `${api}/companies(${cia.id})/purchaseInvoices?$filter=${encodeURIComponent(filtro)}` +
      `&$select=number,postingDate,dueDate,vendorInvoiceNumber,vendorNumber,vendorName` +
      `&$expand=purchaseInvoiceLines($select=lineType,lineObjectNumber,quantity,unitCost,netAmount,netAmountIncludingTax,amountExcludingTax,amountIncludingTax`;
    const facturas = await leerConOpcional(`${base},taxCode)`, `${base})`, tk);
    for (const f of facturas) {
      for (const l of f.purchaseInvoiceLines ?? []) {
        if (l.lineType !== "Item" || !caravanas.has(l.lineObjectNumber)) continue;
        filas.push({ Empresa: e, number: f.number, postingDate: f.postingDate, dueDate: f.dueDate,
          vendorInvoiceNumber: f.vendorInvoiceNumber, vendorNumber: f.vendorNumber, vendorName: f.vendorName,
          Interempresa: esInterno(f.vendorName), lineObjectNumber: l.lineObjectNumber,
          // En facturas registradas BC puede dejar amountExcludingTax a 0 (18/12/2026: todas llegaban a 0,00):
          // se usa el primer importe que no sea 0: netAmount, amountExcludingTax o unitCost × quantity.
          amountExcludingTax: primerImporte(l.netAmount, l.amountExcludingTax, Number(l.unitCost ?? 0) * Number(l.quantity ?? 0)),
          amountIncludingTax: primerImporte(l.netAmountIncludingTax, l.amountIncludingTax) });
        // Régimen de IVA de la línea del vehículo (REBU, Jose 21/12/2026). Misma clave que ventas_bc_sync_compras.
        const regimen = String(l.taxCode ?? "").trim();
        if (regimen) regimenes.push({ tabla: "compra", no: `${e}/${f.number}/${l.lineObjectNumber}`, regimen });
      }
    }
  }
  const { data, error } = await sb.rpc("ventas_bc_sync_compras", { p_filas: filas });
  if (error) throw new Error(`Base de datos (compras): ${error.message}`);
  const reg = await guardarRegimen(sb, regimenes);
  return { ok: true, filtro, ...data, ...reg };
}

// «Pagado» automático de los nuevos (Jose 19-20/12/2026, script 49). Solo GET. Para cada factura de compra de
// autocaravana aún sin liquidar (o sin leer), mira su movimiento de proveedor (VendorLedgerEntries: abierto y
// pendiente); si está cerrado, los movimientos detallados de tipo «Application» dicen qué pagos la liquidaron, y los
// asientos contables de cada pago dicen desde qué banco y qué cuenta (572… banco, 520… póliza Cetelem).
async function sincronizarLiquidaciones(sb: any, tk: string, empresas: string[]) {
  const raiz = `https://api.businesscentral.dynamics.com/v2.0/${env("VENTAS_BC_TENANT_ID")}/${env("VENTAS_BC_ENTORNO")}/ODataV4`;
  const { data: pend, error: e0 } = await sb.from("ventas_bc_factura_compra").select("empresa, factura_no")
    .eq("interempresa", false).not("factura_no", "is", null).or("liquidacion_tipo.is.null,liquidacion_tipo.eq.abierta,liquidacion_tipo.eq.sin_pago");
  if (e0) throw new Error(`Base de datos (facturas a revisar): ${e0.message}`);
  const filas: any[] = [];
  const trozos = <T,>(xs: T[], n: number) => { const r: T[][] = []; for (let i = 0; i < xs.length; i += n) r.push(xs.slice(i, i + n)); return r; };
  for (const e of empresas) {
    const odata = `${raiz}/Company(${encodeURIComponent(lit(e))})`;
    const nums = [...new Set((pend ?? []).filter((x: any) => x.empresa === e).map((x: any) => x.factura_no as string))];
    for (const grupo of trozos(nums, 15)) {
      const movs = await leerTodo(`${odata}/VendorLedgerEntries?$filter=${encodeURIComponent(grupo.map((n) => `Document_No eq ${lit(n)}`).join(" or "))}` +
        `&$select=Entry_No,Document_No,Document_Type,Vendor_No,Open,Remaining_Amount,Amount`, tk);
      // En España la factura puede pasar a «efecto» (Bill, cartera): la factura queda cerrada y el efecto, con el mismo
      // nº de documento, abierto hasta que se paga. Por eso se miran factura + efectos: pagada solo si todos están cerrados.
      const movsDoc = movs.filter((m) => m.Document_Type === "Invoice" || m.Document_Type === "Bill");
      const cerradas = movsDoc.filter((m) => m.Open === false);
      // Liquidaciones de esos movimientos: solo las que hace un PAGO (no el paso de factura a efecto)
      const apps: any[] = [];
      for (const g2 of trozos(cerradas, 15)) {
        const det = await leerTodo(`${odata}/Movimientos_detallados_de_proveedor_Excel?$filter=${encodeURIComponent(g2.map((m) => `Vendor_Ledger_Entry_No eq ${Number(m.Entry_No)}`).join(" or "))}` +
          `&$select=Entry_Type,Document_Type,Document_No,Posting_Date,Amount,Vendor_Ledger_Entry_No,Unapplied`, tk);
        // Cuenta el pago (Payment, Refund o asiento general sin tipo) y el abono (Credit Memo); no el paso a efecto (Bill)
        apps.push(...det.filter((d) => d.Entry_Type === "Application" && !d.Unapplied && d.Document_Type !== "Invoice" && d.Document_Type !== "Bill"));
      }
      // Asientos contables de los pagos: la línea del pago a ese proveedor trae el banco (Source_No) y la cuenta
      const asientos: Record<string, any[]> = {};
      for (const g3 of trozos([...new Set(apps.filter((a) => a.Document_Type !== "Credit Memo").map((a) => a.Document_No as string))], 10)) {
        const gl = await leerTodo(`${odata}/Movs_contabilidad?$filter=${encodeURIComponent(g3.map((n) => `Document_No eq ${lit(n)}`).join(" or "))}` +
          `&$select=Document_No,Posting_Date,Amount,G_L_Account_No,Bal_Account_Type,Bal_Account_No,Source_Type,Source_No,Description`, tk);
        for (const a of gl) (asientos[a.Document_No] ??= []).push(a);
      }
      for (const num of [...new Set(movsDoc.map((m) => m.Document_No as string))]) {
        const ms = movsDoc.filter((m) => m.Document_No === num);
        const abiertos = ms.filter((m) => m.Open !== false);
        if (abiertos.length) {
          filas.push({ empresa: e, factura_no: num, abierta: true, efecto: ms.some((m) => m.Document_Type === "Bill"),
            pendiente: abiertos.reduce((t, m) => t + Math.abs(Number(m.Remaining_Amount ?? 0)), 0) });
          continue;
        }
        const entradas = new Set(ms.map((m) => Number(m.Entry_No)));
        const abonos = apps.filter((a) => entradas.has(Number(a.Vendor_Ledger_Entry_No)) && a.Document_Type === "Credit Memo")
          .map((a) => ({ documento: a.Document_No, fecha: a.Posting_Date, importe: Math.abs(Number(a.Amount)) }));
        const pagos = apps.filter((a) => entradas.has(Number(a.Vendor_Ledger_Entry_No)) && a.Document_Type !== "Credit Memo").map((a) => {
          const vend = ms[0].Vendor_No;
          // Línea del banco en el asiento del pago. Con contrapartida el proveedor (pago normal) o, en asientos generales
          // sin contrapartida (p. ej. G02590 desde la póliza B140), la línea de banco con la misma fecha e importe.
          const lineas = asientos[a.Document_No] ?? [];
          const mismoImporte = (g: any) => Math.abs(Math.abs(Number(g.Amount)) - Math.abs(Number(a.Amount))) < 0.01;
          const banco = lineas.filter((g) => g.Source_Type === "Bank Account");
          const conProv = banco.filter((g) => g.Bal_Account_Type === "Vendor" && g.Bal_Account_No === vend);
          const exacta = conProv.find((g) => g.Posting_Date === a.Posting_Date && mismoImporte(g))
            ?? conProv.find((g) => g.Posting_Date === a.Posting_Date)
            ?? banco.find((g) => g.Posting_Date === a.Posting_Date && mismoImporte(g) && Number(g.Amount) < 0)
            ?? conProv[0]
            // Sin banco: la deuda pasa directamente a otra cuenta (p. ej. 5200006, póliza Trigano): la línea con la misma
            // fecha e importe que no sea la del propio proveedor (400…)
            ?? lineas.find((g) => g.Posting_Date === a.Posting_Date && mismoImporte(g) && Number(g.Amount) < 0 && !String(g.G_L_Account_No ?? "").startsWith("400"));
          // Confirming (cuenta 5200006): el banco paga al proveedor y nos lo carga al vencimiento, que va en el texto «VTO. dd/mm/aa»
          const v = /VTO\.?\s*(\d{1,2})\/(\d{1,2})\/(\d{2,4})/i.exec(String(exacta?.Description ?? ""));
          const vto = v ? `${v[3].length === 2 ? "20" + v[3] : v[3]}-${v[2].padStart(2, "0")}-${v[1].padStart(2, "0")}` : null;
          return { documento: a.Document_No, fecha: a.Posting_Date, importe: Math.abs(Number(a.Amount)),
            banco: exacta?.Source_Type === "Bank Account" ? exacta.Source_No : null, cuenta: exacta?.G_L_Account_No ?? null, vto };
        });
        filas.push({ empresa: e, factura_no: num, abierta: false, pendiente: 0, pagos, abonos });
      }
    }
  }
  const { data, error } = await sb.rpc("ventas_bc_sync_liquidaciones", { p_filas: filas });
  if (error) throw new Error(`Base de datos (liquidaciones): ${error.message}`);
  return { ok: true, revisadas: filas.length, ...data };
}

function primerImporte(...v: unknown[]): number | null {
  for (const x of v) { const n = Number(x); if (x != null && isFinite(n) && n !== 0) return n; }
  return null;
}

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
// Flota de alquiler de HQ (solo GET). Se mandan solo los campos que usa el CRM (nada de clientes ni de reservas).
async function sincronizarHQ(sb: any) {
  const tenant = Deno.env.get("VENTAS_HQ_TENANT_TOKEN"), usuario = Deno.env.get("VENTAS_HQ_USER_TOKEN");
  if (!tenant || !usuario) return { ok: false, saltado: "faltan los secretos VENTAS_HQ_TENANT_TOKEN / VENTAS_HQ_USER_TOKEN" };
  const raiz = (Deno.env.get("VENTAS_HQ_API") ?? "https://api-europe.caagcrm.com/api-europe").replace(/\/+$/, "");
  const r = await fetch(`${raiz}/fleets/vehicles`, { method: "GET", headers: { Authorization: "Basic " + btoa(`${tenant}:${usuario}`), Accept: "application/json" } });
  if (!r.ok) throw new Error(`HQ ${r.status} ${r.statusText}`);
  const j = await r.json();
  if (!Array.isArray(j?.data)) throw new Error("HQ: respuesta sin lista de vehículos");
  const filas = j.data.filter((v: any) => !v.deleted_at).map((v: any) => ({
    codigo: v.vehicle_key, matricula: v.plate, bastidor: v.vin,
    marca: v.vehicle_model?.vehicle_brand?.name ?? null, modelo: v.vehicle_model?.name ?? null,
    fecha_entrada: v.vehicle_entry_date, fecha_salida: v.vehicle_exit_date, estatus: v.status_label ?? v.status,
    propietario: v.f305 ?? null, fecha_compra: v.f228 ?? null,
  }));
  const { data, error } = await sb.rpc("ventas_hq_sync_flota", { p_filas: filas });
  if (error) throw new Error(`Base de datos: ${error.message}`);
  return data;
}

const empresasConf = () => (Deno.env.get("VENTAS_BC_EMPRESAS") ?? env("VENTAS_BC_EMPRESA")).split(";").map((x) => x.trim()).filter(Boolean);
const odataDe = (e: string) =>
  `https://api.businesscentral.dynamics.com/v2.0/${env("VENTAS_BC_TENANT_ID")}/${env("VENTAS_BC_ENTORNO")}/ODataV4/Company(${encodeURIComponent(lit(e))})`;

// Petición de un usuario del CRM (sin x-guard): actualizar un cliente o traer los de hoy. Solo lectura de BC.
async function peticionUsuario(req: Request): Promise<Response> {
  const resp = (b: unknown, status = 200) => Response.json(b, { status, headers: CORS });
  const usuario = createClient(env("SUPABASE_URL"), env("SUPABASE_ANON_KEY"),
    { auth: { persistSession: false }, global: { headers: { Authorization: req.headers.get("Authorization") ?? "" } } });
  const { data: rol, error: e1 } = await usuario.rpc("mi_rol");
  const { data: gestor } = await usuario.rpc("ventas_es_gestor");
  if (e1 || !(["admin", "comercial"].includes(rol) || gestor === true)) return resp({ ok: false, error: "No autorizado" }, 403);
  const cuerpo = await req.json().catch(() => ({}));
  // Botón «Actualizar vehículos desde BC y HQ» (Jose 19/12/2026): la misma carga que la diaria (vehículos, facturas
  // de compra nuevas, ventas, ofertas y HQ), solo para admin y gestores. Nunca recarga desde una fecha a petición.
  if (cuerpo?.vehiculos === true) {
    if (!(rol === "admin" || gestor === true)) return resp({ ok: false, error: "Solo un administrador o un gestor del CRM puede actualizar los vehículos" }, 403);
    const sbs = createClient(env("SUPABASE_URL"), env("SUPABASE_SERVICE_ROLE_KEY"), { auth: { persistSession: false } });
    const r = await cargaCompleta(sbs, {});
    return new Response(await r.text(), { status: r.status, headers: { ...CORS, "Content-Type": "application/json" } });
  }
  // Pack de accesorios (Jose 22/12/2026, parte 2 de la oferta): lee de BC la lista de ensamblado de un producto
  // (AC-000, autocaravana ficticia) y la ficha de cada artículo, en las dos empresas. Solo GET; no guarda nada.
  // Páginas publicadas por Jose: CRM_ENSAMBLADO (página 36) y CRM_PRODUCTO (página 30).
  if (typeof cuerpo?.pack === "string") {
    if (!/^[A-Za-z0-9._\-\/+]{1,30}$/.test(cuerpo.pack)) return resp({ ok: false, error: "Nº de producto no válido" }, 400);
    try { return resp({ ok: true, ...(await leerPack(await token(), cuerpo.pack)) }); }
    catch (e) { return resp({ ok: false, error: e instanceof Error ? e.message : String(e) }, 500); }
  }
  // Buscar accesorios en BC para añadirlos a la oferta (Jose 24/12/2026): por nº (empieza por) o por descripción
  // (contiene), en la empresa del vehículo. Solo GET a CRM_PRODUCTO; no guarda nada. Máximo 25 de cada búsqueda.
  if (typeof cuerpo?.buscar_producto === "string") {
    const txt = cuerpo.buscar_producto.trim();
    if (!/^[\p{L}\p{N} ._\-\/+]{2,40}$/u.test(txt)) return resp({ ok: false, error: "Escribe entre 2 y 40 letras o números" }, 400);
    const emps = empresasConf();
    const e = typeof cuerpo?.empresa === "string" && emps.includes(cuerpo.empresa) ? cuerpo.empresa : emps[0];
    try { return resp({ ok: true, empresa: e, productos: await buscarProductos(await token(), e, txt) }); }
    catch (err) { return resp({ ok: false, error: err instanceof Error ? err.message : String(err) }, 500); }
  }
  // Textos adicionales de BC (Jose 24/12/2026): van como comentario debajo de cada producto de la oferta que los tenga.
  // Solo GET a CRM_TEXTOS (página 387 «Líneas texto adicional», publicada por Jose en Production). No guarda nada.
  if (Array.isArray(cuerpo?.textos)) {
    // Los nº de las nuevas llevan «+» (p. ej. ACT27PP10H+01, Jose 24/12/2026)
    const nos = [...new Set(cuerpo.textos.filter((x: unknown) => typeof x === "string" && /^[A-Za-z0-9._\-\/+]{1,30}$/.test(x as string)))].slice(0, 60) as string[];
    const emps = empresasConf();
    const e = typeof cuerpo?.empresa === "string" && emps.includes(cuerpo.empresa) ? cuerpo.empresa : emps[0];
    try { return resp({ ok: true, empresa: e, ...(await leerTextos(await token(), e, nos)) }); }
    catch (err) { return resp({ ok: false, error: err instanceof Error ? err.message : String(err) }, 500); }
  }
  let filtro: string;
  if (typeof cuerpo?.cliente === "string" && /^[A-Za-z0-9._\-\/]{1,30}$/.test(cuerpo.cliente)) filtro = `No eq ${lit(cuerpo.cliente)}`;
  else if (cuerpo?.recientes === true) filtro = `Last_Date_Modified ge ${new Date(Date.now() - 864e5).toISOString().slice(0, 10)}`;
  else return resp({ ok: false, error: "Petición no válida" }, 400);
  const sb = createClient(env("SUPABASE_URL"), env("SUPABASE_SERVICE_ROLE_KEY"), { auth: { persistSession: false } });
  try {
    const tk = await token();
    const ahora = new Date().toISOString();
    const leidos: Record<string, number> = {};
    for (const e of empresasConf()) {
      const filas = await leerTodo(`${odataDe(e)}/Ficha_cliente?$filter=${encodeURIComponent(filtro)}&$select=${CAMPOS_CLIENTE.join(",")}`, tk);
      leidos[e] = filas.length;
      for (let i = 0; i < filas.length; i += 1000) {
        const { error } = await sb.rpc("ventas_bc_sync_clientes", { p_empresa: e, p_filas: filas.slice(i, i + 1000), p_ahora: ahora });
        if (error) throw new Error(`Base de datos: ${error.message}`);
      }
    }
    return resp({ ok: true, leidos });
  } catch (e) {
    return resp({ ok: false, error: e instanceof Error ? e.message : String(e) }, 500);
  }
}

async function buscarProductos(tk: string, e: string, txt: string) {
  const campos = ["No", "Description", "Precio_oferta", "Horas_M_O", "Profit_Percent", "Unit_Price", "Blocked"];
  const get = async (f: string, sel: boolean) => {
    const r = await fetch(`${odataDe(e)}/CRM_PRODUCTO?$filter=${encodeURIComponent(f)}&$top=25${sel ? "&$select=" + campos.join(",") : ""}`,
      { headers: { Authorization: `Bearer ${tk}`, Accept: "application/json" } });
    const t = await r.text();
    if (!r.ok) throw new Error(`BC ${r.status}: ${t.slice(0, 300)}`);
    return (JSON.parse(t).value ?? []) as any[];
  };
  // BC no admite OR entre campos distintos (error 501): dos consultas y se juntan. La descripción de búsqueda va en mayúsculas.
  const q = async (f: string) => { try { return await get(f, true); } catch { return await get(f, false); } };
  const up = txt.toUpperCase();
  const [porNo, porDesc] = await Promise.all([
    q(`startswith(No,${lit(up)})`),
    q(`contains(Search_Description,${lit(up)})`).catch(() => q(`contains(Description,${lit(txt)})`)),
  ]);
  const vistos = new Set<string>(); const sal: any[] = [];
  for (const p of [...porNo, ...porDesc]) {
    if (!p?.No || vistos.has(p.No) || p.Blocked === true) continue;
    vistos.add(p.No);
    sal.push({ No: p.No, Description: p.Description ?? "", Precio_oferta: p.Precio_oferta ?? null, Horas_M_O: p.Horas_M_O ?? null, Profit_Percent: p.Profit_Percent ?? null, Unit_Price: p.Unit_Price ?? null });
  }
  return sal.slice(0, 40);
}

// Líneas de texto adicional de esos productos. Solo las de producto (Table_Name Item) y sin idioma (o, si un producto
// no tiene ninguna sin idioma, todas las suyas), en el orden de BC (nº de texto y nº de línea).
async function leerTextos(tk: string, e: string, nos: string[]) {
  const textos: Record<string, string[]> = {};
  if (!nos.length) return { textos };
  const filas: any[] = [];
  for (let i = 0; i < nos.length; i += 15) {
    const f = nos.slice(i, i + 15).map((n) => `No eq ${lit(n)}`).join(" or ");
    filas.push(...(await leerTodo(`${odataDe(e)}/CRM_TEXTOS?$filter=${encodeURIComponent(f)}`, tk)));
  }
  const de = (x: any, re: RegExp) => { const k = Object.keys(x).find((k) => re.test(k)); return k ? x[k] : undefined; };
  const prod = filas.filter((x) => { const t = de(x, /^Table_Name$/i); return t == null || /item|producto|art/i.test(String(t)); });
  for (const n of nos) {
    const suyas = prod.filter((x) => x.No === n);
    const sinIdioma = suyas.filter((x) => !String(de(x, /^Language_Code$/i) ?? "").trim());
    const usar = (sinIdioma.length ? sinIdioma : suyas)
      .sort((a, b) => (Number(de(a, /^Text_No$/i)) || 0) - (Number(de(b, /^Text_No$/i)) || 0) || (Number(de(a, /^Line_No$/i)) || 0) - (Number(de(b, /^Line_No$/i)) || 0));
    const ls = usar.map((x) => String(de(x, /^Text$/i) ?? "").trim()).filter(Boolean);
    if (ls.length) textos[n] = ls;
  }
  return { textos, campos: filas[0] ? Object.keys(filas[0]).filter((k) => !k.startsWith("@")) : [] };
}

async function leerPack(tk: string, padre: string) {
  const get = async (url: string) => {
    const r = await fetch(url, { headers: { Authorization: `Bearer ${tk}`, Accept: "application/json" } });
    const t = await r.text();
    if (!r.ok) return { error: `BC ${r.status}: ${t.slice(0, 300)}` };
    return JSON.parse(t);
  };
  const empresas: Record<string, unknown> = {};
  for (const e of empresasConf()) {
    const sal: Record<string, unknown> = {};
    // Lista de ensamblado del padre. Si el filtro por Parent_Item_No no vale (nombre distinto), se lee y se filtra aquí.
    let lista = await get(`${odataDe(e)}/CRM_ENSAMBLADO?$filter=${encodeURIComponent(`Parent_Item_No eq ${lit(padre)}`)}`);
    if (lista.error) {
      const todo = await get(`${odataDe(e)}/CRM_ENSAMBLADO?$top=500`);
      lista = todo.error ? todo : { value: (todo.value ?? []).filter((x: any) => Object.entries(x).some(([k, v]) => /parent/i.test(k) && v === padre)) };
    }
    if (lista.error) { sal.error = lista.error; empresas[e] = sal; continue; }
    const comp = (lista.value ?? []) as any[];
    sal.lineas = comp;
    // Ficha de cada artículo (todos sus campos: así se ven los propios de AC-LLAR, como «Precio coste Oferta»)
    const nos = [...new Set(comp.map((x) => x.No).filter((n) => typeof n === "string" && n))] as string[];
    const productos: any[] = [];
    for (let i = 0; i < nos.length; i += 15) {
      const f = nos.slice(i, i + 15).map((n) => `No eq ${lit(n)}`).join(" or ");
      const r = await get(`${odataDe(e)}/CRM_PRODUCTO?$filter=${encodeURIComponent(f)}`);
      if (r.error) { sal.error_productos = r.error; break; }
      productos.push(...(r.value ?? []));
    }
    sal.productos = productos;
    empresas[e] = sal;
  }
  return { padre, empresas };
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (!req.headers.get("x-guard") && req.headers.get("Authorization")) return await peticionUsuario(req);
  if (req.headers.get("x-guard") !== Deno.env.get("VENTAS_SYNC_GUARD") || !Deno.env.get("VENTAS_SYNC_GUARD")) {
    return new Response("No autorizado", { status: 401 });
  }
  const sb = createClient(env("SUPABASE_URL"), env("SUPABASE_SERVICE_ROLE_KEY"), { auth: { persistSession: false } });
  const cuerpo = await req.json().catch(() => ({}));
  if (Array.isArray(cuerpo?.explorar_proveedor)) return await explorarProveedor(cuerpo.explorar_proveedor);
  return await cargaCompleta(sb, cuerpo);
});

// EXPLORACIÓN (Jose 19/12/2026, para el «pagado» automático): con x-guard y {"explorar_proveedor":["FC25-0067", ...]}
// devuelve qué páginas OData de proveedor hay publicadas y los movimientos de proveedor de esas facturas de compra
// (liquidación, pendiente, fechas). Solo GET, no guarda nada. Máximo 5 facturas.
async function explorarProveedor(docs: unknown[]): Promise<Response> {
  const nums = docs.filter((d) => typeof d === "string" && /^[A-Za-z0-9._\-\/]{1,30}$/.test(d as string)).slice(0, 5) as string[];
  if (!nums.length) return Response.json({ ok: false, error: "Indica nº de factura de compra" }, { status: 400 });
  try {
    const tk = await token();
    const raiz = `https://api.businesscentral.dynamics.com/v2.0/${env("VENTAS_BC_TENANT_ID")}/${env("VENTAS_BC_ENTORNO")}/ODataV4`;
    const get = async (url: string) => {
      const r = await fetch(url, { method: "GET", headers: { Authorization: `Bearer ${tk}`, Accept: "application/json" } });
      const t = await r.text();
      if (!r.ok) return { error: `BC ${r.status}: ${t.slice(0, 300)}` };
      return JSON.parse(t);
    };
    const salida: Record<string, unknown> = {};
    const vals = async (url: string) => { const j = await get(url); return j.error ?? j.value; };
    for (const e of empresasConf()) {
      const odata = `${raiz}/Company(${encodeURIComponent(lit(e))})`;
      const r: Record<string, unknown> = {};
      // 1. Movimiento de proveedor de cada factura (abierto, pendiente, cerrado por…)
      const fil = nums.map((n) => `Document_No eq ${lit(n)}`).join(" or ");
      const fact = await vals(`${odata}/VendorLedgerEntries?$filter=${encodeURIComponent(fil)}`);
      r.factura = fact;
      if (!Array.isArray(fact) || !fact.length) { salida[e] = r; continue; }
      // 2. Movimientos detallados de esos movimientos: las liquidaciones y con qué documento
      const det: any[] = [];
      for (const f of fact) {
        const x = await vals(`${odata}/Movimientos_detallados_de_proveedor_Excel?$filter=${encodeURIComponent(`Vendor_Ledger_Entry_No eq ${Number(f.Entry_No)}`)}`);
        if (Array.isArray(x)) det.push(...x); else det.push({ error: x });
      }
      r.detallados = det;
      // 3. Documentos que liquidaron la factura (pagos): su movimiento de proveedor y sus asientos contables
      const docsPago = [...new Set(det.filter((d) => d.Entry_Type === "Application" && d.Document_No && !nums.includes(d.Document_No)).map((d) => d.Document_No))].slice(0, 6) as string[];
      const cerrados = fact.map((f: any) => f.Closed_by_Entry_No).filter((n: any) => Number(n) > 0);
      if (cerrados.length) r.cerrado_por = await vals(`${odata}/VendorLedgerEntries?$filter=${encodeURIComponent(cerrados.map((n: any) => `Entry_No eq ${Number(n)}`).join(" or "))}`);
      if (docsPago.length) {
        const fp = docsPago.map((n) => `Document_No eq ${lit(n)}`).join(" or ");
        r.pagos_proveedor = await vals(`${odata}/VendorLedgerEntries?$filter=${encodeURIComponent(fp)}`);
        r.pagos_contabilidad = await vals(`${odata}/Movs_contabilidad?$filter=${encodeURIComponent(fp)}&$select=Entry_No,Posting_Date,Document_Type,Document_No,G_L_Account_No,G_L_Account_Name,Description,Amount,Bal_Account_Type,Bal_Account_No,Source_Code,Source_Type,Source_No,External_Document_No`);
      }
      salida[e] = r;
    }
    const paginas: string[] = [];
    return Response.json({ ok: true, paginas, movimientos: salida });
  } catch (e) {
    return Response.json({ ok: false, error: e instanceof Error ? e.message : String(e) }, { status: 500 });
  }
}

// Carga normal (la diaria con x-guard, o el botón «Actualizar vehículos» de admin/gestores).
async function cargaCompleta(sb: any, cuerpo: any): Promise<Response> {
  const partes: string[] = Array.isArray(cuerpo?.partes) && cuerpo.partes.length ? cuerpo.partes : ["vehiculos"];
  if (partes.includes("hq") && !partes.includes("vehiculos")) {
    try {
      return Response.json({ ok: true, hq: await sincronizarHQ(sb) });
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      await sb.rpc("ventas_sync_error", { p_clave: "hq_flota", p_error: msg });
      return Response.json({ ok: false, error: msg }, { status: 500 });
    }
  }
  if (partes.includes("clientes")) {
    try {
      const tk = await token();
      const empresas = (Deno.env.get("VENTAS_BC_EMPRESAS") ?? env("VENTAS_BC_EMPRESA")).split(";").map((x) => x.trim()).filter(Boolean);
      const raiz = `https://api.businesscentral.dynamics.com/v2.0/${env("VENTAS_BC_TENANT_ID")}/${env("VENTAS_BC_ENTORNO")}/ODataV4`;
      const clientes = await sincronizarClientes(sb, tk, empresas, (e) => `${raiz}/Company(${encodeURIComponent(lit(e))})`);
      if (!partes.includes("vehiculos")) return Response.json({ ok: true, empresas, clientes });
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      await sb.rpc("ventas_sync_error", { p_clave: "bc_clientes", p_error: msg });
      if (!partes.includes("vehiculos")) return Response.json({ ok: false, error: msg }, { status: 500 });
    }
  }
  try {
    const tk = await token();
    const empresas = (Deno.env.get("VENTAS_BC_EMPRESAS") ?? env("VENTAS_BC_EMPRESA")).split(";").map((x) => x.trim()).filter(Boolean);
    const raiz = `https://api.businesscentral.dynamics.com/v2.0/${env("VENTAS_BC_TENANT_ID")}/${env("VENTAS_BC_ENTORNO")}/ODataV4`;
    const odata = (empresa: string) => `${raiz}/Company(${encodeURIComponent(lit(empresa))})`;

    // 1. Autocaravanas de la ficha de producto de la empresa principal (sus datos son los que se guardan)
    const productos = await leerTodo(
      `${odata(empresas[0])}/Ficha_producto?$filter=${encodeURIComponent("Caravana eq true")}&$select=${CAMPOS.join(",")}`, tk);
    // 1 bis. Producto ORIGINAL (la ACT) de cada alquiler, buscado por bastidor aunque no tenga marcado «Caravana»
    //    (Jose 18/12/2026): hace falta su factura de compra para el IEDMT que paga Liberty. Entra como un producto más;
    //    como ya salió al ensamblar, no queda a la venta.
    const yaNos = new Set(productos.map((p) => p.No));
    const diagOrig = { alquiler_con_bastidor: 0, encontrados_por_bastidor: 0, nuevos: [] as string[] };
    const bastAlq = [...new Set(productos.filter((p) => /ALQUILER/i.test(String(p.Gen_Prod_Posting_Group ?? "")) && String(p.No_Bastidor ?? "").trim())
      .map((p) => String(p.No_Bastidor).trim()))];
    //    Las ACT antiguas no tienen el campo «Nº bastidor» relleno: el bastidor está en la descripción (Jose 18/12/2026).
    //    Se busca en los dos sitios y, si solo estaba en la descripción, se le pone ese bastidor para poder cruzarla.
    //    BC no admite OR entre campos distintos en un filtro OData: se hacen dos búsquedas por grupo
    //    (Nº bastidor y descripción). Si la de descripción falla en grupo, se repite bastidor a bastidor;
    //    un fallo aquí nunca para la sincronización (queda en el diagnóstico).
    diagOrig.alquiler_con_bastidor = bastAlq.length;
    const diagErr: string[] = [];
    //    Se busca en todas las empresas (Jose 19/12/2026: la ACT de CB-009 solo tiene el bastidor en Costa Blanca).
    //    Si la ACT solo se encuentra en otra empresa, se marca _soloEn para no contar su inventario dos veces.
    const urlProd = (e: string, f: string) => `${odata(e)}/Ficha_producto?$filter=${encodeURIComponent(f)}&$select=${CAMPOS.join(",")}`;
    const meter = (filas: any[], grupo: string[], e: string) => {
      diagOrig.encontrados_por_bastidor += filas.length;
      for (const f of filas) {
        if (yaNos.has(f.No)) continue;
        if (e !== empresas[0]) f._soloEn = e;
        diagOrig.nuevos.push(e === empresas[0] ? f.No : `${f.No} (${e})`);
        if (!String(f.No_Bastidor ?? "").trim()) f.No_Bastidor = grupo.find((b) => String(f.Description ?? "").toUpperCase().includes(b.toUpperCase())) ?? null;
        productos.push(f); yaNos.add(f.No);
      }
    };
    for (const e of empresas) {
      for (let i = 0; i < bastAlq.length; i += 8) {
        const grupo = bastAlq.slice(i, i + 8);
        try {
          meter(await leerTodo(urlProd(e, grupo.map((b) => `No_Bastidor eq ${lit(b)}`).join(" or ")), tk), grupo, e);
        } catch (err) { if (diagErr.length < 5) diagErr.push(`${e} bastidor: ${String((err as Error).message).slice(0, 160)}`); }
        try {
          meter(await leerTodo(urlProd(e, grupo.map((b) => `contains(Description,${lit(b)})`).join(" or ")), tk), grupo, e);
        } catch (_e) {
          for (const b of grupo) {
            try { meter(await leerTodo(urlProd(e, `contains(Description,${lit(b)})`), tk), [b], e); }
            catch (e2) { if (diagErr.length < 5) diagErr.push(`${e} descripción ${b}: ${String((e2 as Error).message).slice(0, 160)}`); }
          }
        }
      }
    }
    (diagOrig as any).errores = diagErr;
    const nums = productos.map((p) => p.No);

    // 2. Las mismas autocaravanas en cada empresa: inventario, pedidos y coste. Se consultan en grupos de 15.
    //    porEmpresa[empresa][nº] = fila de esa empresa
    const porEmpresa: Record<string, Record<string, any>> = { [empresas[0]]: Object.fromEntries(productos.filter((p) => !p._soloEn).map((p) => [p.No, p])) };
    for (const e of empresas.slice(1)) {
      porEmpresa[e] = {};
      for (let i = 0; i < nums.length; i += 15) {
        const filtro = nums.slice(i, i + 15).map((n) => `No eq ${lit(n)}`).join(" or ");
        const filas = await leerTodo(`${odata(e)}/Ficha_producto?$filter=${encodeURIComponent(filtro)}` +
          `&$select=No,Inventory,Qty_on_Sales_Order,Qty_on_Purch_Order,Unit_Cost,Last_Direct_Cost`, tk);
        filas.forEach((f) => (porEmpresa[e][f.No] = f));
      }
    }
    const suma = (n: string, campo: string) => empresas.reduce((t, e) => t + num(porEmpresa[e][n]?.[campo]), 0);

    // 3. Movimientos de las que no tienen inventario en ninguna empresa: ¿en qué empresa se movieron y han salido?
    //    Salida = movimiento con cantidad negativa (venta, consumo en ensamblado, ajuste negativo…).
    const sinInventario = nums.filter((n) => suma(n, "Inventory") < 1);
    const conSalida = new Set<string>();
    const empresaMov: Record<string, string> = {};
    for (const e of empresas) {
      for (let i = 0; i < sinInventario.length; i += 15) {
        const filtro = sinInventario.slice(i, i + 15).map((n) => `Item_No eq ${lit(n)}`).join(" or ");
        const movs = await leerTodo(`${odata(e)}/ItemLedgerEntries?$filter=${encodeURIComponent(filtro)}&$select=Item_No,Quantity`, tk);
        movs.forEach((m) => {
          empresaMov[m.Item_No] = e;   // la última empresa de la lista con movimientos (Costa Blanca si los tiene)
          if (num(m.Quantity) < 0) conSalida.add(m.Item_No);
        });
      }
    }

    // 4. Una fila por autocaravana: datos de la empresa principal + sumas de todas + empresa donde está la unidad
    const filas = productos.map((p) => {
      const n = p.No;
      const conStock = empresas.find((e) => num(porEmpresa[e][n]?.Inventory) >= 1);
      const conPedido = empresas.find((e) => num(porEmpresa[e][n]?.Qty_on_Sales_Order) > 0 || num(porEmpresa[e][n]?.Qty_on_Purch_Order) > 0);
      const empresa = conStock ?? conPedido ?? empresaMov[n] ?? p._soloEn ?? empresas[0];
      const fe = porEmpresa[empresa][n] ?? p;
      const { _soloEn, ...datos } = p;
      return {
        ...datos,
        Inventory: suma(n, "Inventory"),
        Qty_on_Sales_Order: suma(n, "Qty_on_Sales_Order"),
        Qty_on_Purch_Order: suma(n, "Qty_on_Purch_Order"),
        Unit_Cost: fe.Unit_Cost ?? p.Unit_Cost,
        Last_Direct_Cost: fe.Last_Direct_Cost ?? p.Last_Direct_Cost,
        Con_salida: conSalida.has(n),
        Empresa: empresa,
      };
    });
    const { data, error } = await sb.rpc("ventas_bc_sync_productos", { p_filas: filas });
    if (error) throw new Error(`Base de datos: ${error.message}`);

    // 5. Facturas de compra registradas de las autocaravanas, en todas las empresas (API estándar v2.0, solo GET).
    //    Primera vez: desde «compras_desde» (cuerpo de la llamada) o el 01/01/2024. Después, solo las modificadas desde
    //    la última sincronización correcta (menos 2 días de margen). Un fallo aquí no deshace lo de los vehículos.
    let compras: unknown;
    try {
      compras = await sincronizarCompras(sb, tk, empresas, new Set(nums), cuerpo);
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      await sb.rpc("ventas_sync_error", { p_clave: "bc_compras", p_error: msg });
      compras = { ok: false, error: msg };
    }
    // 5 bis. Liquidación de esas facturas de compra en BC: pagado por banco o financiado por póliza (script 49).
    let liquidaciones: unknown;
    try {
      liquidaciones = await sincronizarLiquidaciones(sb, tk, empresas);
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      await sb.rpc("ventas_sync_error", { p_clave: "bc_compras", p_error: "Liquidaciones: " + msg });
      liquidaciones = { ok: false, error: msg };
    }
    // 6. Facturas de venta registradas de las autocaravanas (para cerrar la fase Facturada). Un fallo aquí no deshace nada.
    let ventas: unknown;
    try {
      ventas = await sincronizarVentas(sb, tk, empresas, new Set(nums), cuerpo);
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      await sb.rpc("ventas_sync_error", { p_clave: "bc_ventas", p_error: msg });
      ventas = { ok: false, error: msg };
    }
    // 7. Ofertas y pedidos de venta abiertos con autocaravana.
    let documentos: unknown;
    try {
      documentos = await sincronizarDocumentos(sb, tk, empresas, new Set(nums));
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      await sb.rpc("ventas_sync_error", { p_clave: "bc_documentos", p_error: msg });
      documentos = { ok: false, error: msg };
    }
    // 7 bis. Pedidos de compra abiertos con autocaravana: fecha prometida del proveedor (script 69). Un fallo aquí no deshace nada.
    let pedidosCompra: unknown;
    try {
      pedidosCompra = await sincronizarPedidosCompra(sb, tk, empresas, new Set(nums));
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      await sb.rpc("ventas_sync_error", { p_clave: "bc_pedidos_compra", p_error: msg });
      pedidosCompra = { ok: false, error: msg };
    }
    // 8. Flota de alquiler de HQ (conexión propia de solo lectura). Un fallo aquí no deshace nada.
    let hq: unknown;
    try {
      hq = await sincronizarHQ(sb);
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      await sb.rpc("ventas_sync_error", { p_clave: "hq_flota", p_error: msg });
      hq = { ok: false, error: msg };
    }
    return Response.json({ ok: true, empresas, leidos_bc: productos.length, originales_act: { ...diagOrig, nuevos: diagOrig.nuevos.slice(0, 20) }, con_salida: conSalida.size, resultado: data, compras, liquidaciones, ventas, documentos, pedidosCompra, hq });
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    await sb.rpc("ventas_sync_error", { p_clave: "bc_productos", p_error: msg });
    return Response.json({ ok: false, error: msg }, { status: 500 });
  }
}
