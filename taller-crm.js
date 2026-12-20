// taller-crm.js  ---  CRM de taller (grupo TALLER → Casos). Toda consulta entra aquí; las de garantía pasan a la pestaña Garantías.
// Se carga antes que motor.js y expone window.AcllarCRM (un componente React).
// motor.js lo monta dentro de TallerView pasándole la paleta T y las fuentes F.
// Datos: tablas crm_clientes / crm_casos / crm_eventos (historial automático por trigger)
// y el espejo de Business Central bc_clientes / bc_servicio (lo rellena bc-sync cada 10 min).
// Alta en BC: Edge Function crm-alta-bc (solo crea clientes, nunca modifica ni borra).
// Diseño completo: doc del proyecto claude/taller_crm_clientes_diseno.md
(function () {
  if (!window.React) return;
  const h = React.createElement;
  const { useState, useEffect, useRef } = React;

  const ANA_TEL = "34654775591";
  const RESPONSABLES = ["Sebastián", "Gonzalo", "Pablo"];
  const CANALES = [["telefono", "Teléfono"], ["email", "Email"], ["whatsapp", "WhatsApp"], ["presencial", "En persona"], ["otro", "Otro"]];
  const TIPOS = [["reparacion", "Reparación"], ["piezas", "Solo piezas"], ["gas", "Revisión de gas"], ["estanqueidad", "Estanqueidad"], ["aire", "Aire acondicionado"], ["peritaje", "Peritaje"], ["garantia", "Garantía"], ["otro", "Otro"]];
  // Un caso puede tener varios tipos: se guardan separados por comas en crm_casos.tipo ("gas,piezas").
  const tiposDe = (v) => String(v || "").split(",").map((x) => x.trim()).filter(Boolean);
  const lblTipos = (v) => tiposDe(v).map((k) => (TIPOS.find((t) => t[0] === k) || [k, k])[1]).join(" · ") || "—";
  const tieneGar = (v) => tiposDe(v).includes("garantia");
  const TIPOS_CLI = [["propio", "Cliente propio"], ["externo", "Cliente externo"]];
  // Bitácora: lo que se va haciendo con el cliente o el fabricante. Fecha, hora y autor los pone el servidor.
  const CLASES = [["respondi", "Le respondí"], ["pedi", "Le pedí"], ["respondio", "Me respondió"], ["fabricante", "Fabricante"], ["llamada", "Llamada"], ["nota", "Nota"]];
  const BITACORA = ["bitacora", "nota", "llamada", "mensaje"];
  const lbl = (arr, k) => (arr.find((x) => x[0] === k) || [k, k || "—"])[1];

  const CH = {
    gris: { bg: "#EDEFF3", bd: "#D5DAE3", fg: "#556274" }, azul: { bg: "#E9EEFC", bd: "#C9D4FB", fg: "#2A44D6" },
    ambar: { bg: "#FEF1E1", bd: "#F2C48D", fg: "#B45309" }, violeta: { bg: "#F2E9FB", bd: "#D8C3F5", fg: "#6D28D9" },
    verde: { bg: "#D7EFDA", bd: "#AED8B5", fg: "#1F5E2A" }, rojo: { bg: "#FDECEC", bd: "#F5B5B5", fg: "#B42318" },
  };
  const NOW = "__now__";
  // Máquina de estados: cada estado sabe su fase, su color y qué pasos siguientes ofrece.
  const E = {
    pendiente_respuesta: { l: "Pendiente de respuesta", f: "consulta", c: "ambar", sig: [{ to: "respondida", l: "Respondida" }, { to: "en_garantias", l: "Es garantía: pasar a Garantías" }] },
    respondida: { l: "Respondida", f: "consulta", c: "azul", sig: [
      { to: "presupuesto_por_hacer", l: "Hay que hacer presupuesto" },
      { to: "en_garantias", l: "Es garantía: pasar a Garantías" },
      { to: "cita_asignada", l: "Sin presupuesto: dar cita", set: { rama: "C" } }] },
    presupuesto_por_hacer: { l: "Presupuesto por hacer", f: "presupuesto", c: "ambar", sig: [{ to: "presupuesto_hecho", l: "Presupuesto hecho en BC" }] },
    presupuesto_hecho: { l: "Presupuesto hecho", f: "presupuesto", c: "azul", sig: [{ to: "presupuesto_enviado", l: "Enviado al cliente" }] },
    presupuesto_enviado: { l: "Presupuesto enviado", f: "presupuesto", c: "azul", sig: [
      { to: "aceptado", l: "Aceptado" }, { to: "rechazado", l: "Rechazado" }, { to: "sin_respuesta", l: "Sin respuesta" }] },
    aceptado: { l: "Aceptado", f: "presupuesto", c: "verde", sig: [
      { to: "senal_solicitada", l: "A · Piezas sin stock: pedir señal 50 %", set: { rama: "A" } },
      { to: "cita_asignada", l: "B · Piezas en stock: dar cita", set: { rama: "B" } },
      { to: "cita_asignada", l: "C · Sin piezas: dar cita", set: { rama: "C" } },
      { to: "avisado_retirar", l: "Solo piezas en stock: avisar para retirar", set: { rama: "B" } },
      { to: "pieza_enviada", l: "📦 Solo piezas en stock: enviar al cliente", set: { rama: "B" }, envio: true }] },
    senal_solicitada: { l: "Señal solicitada", f: "piezas", c: "ambar", sig: [{ to: "comprobante_recibido", l: "Comprobante recibido", set: { senal_comprobante_at: NOW } }] },
    comprobante_recibido: { l: "Comprobante recibido", f: "piezas", c: "ambar", sig: [{ to: "contabilidad_avisada", l: "Contabilidad avisada (sin WhatsApp)", set: { senal_aviso_at: NOW } }] },
    contabilidad_avisada: { l: "Contabilidad avisada", f: "piezas", c: "azul", sig: [{ to: "piezas_pedidas", l: "Piezas pedidas" }] },
    piezas_pedidas: { l: "Piezas pedidas", f: "piezas", c: "azul", sig: [{ to: "cliente_avisado_piezas", l: "Cliente avisado: piezas pedidas" }] },
    cliente_avisado_piezas: { l: "Cliente avisado (piezas pedidas)", f: "piezas", c: "azul", sig: [{ to: "piezas_recibidas", l: "Piezas recibidas" }] },
    piezas_recibidas: { l: "Piezas recibidas", f: "piezas", c: "verde", sig: [{ to: "cita_asignada", l: "Dar cita" }, { to: "avisado_retirar", l: "Solo piezas: avisar para retirar" }, { to: "pieza_enviada", l: "📦 Solo piezas: enviar al cliente", envio: true }] },
    pieza_enviada: { l: "Enviada al cliente", f: "retirar", c: "azul", sig: [{ to: "recibida_cliente", l: "Le ha llegado: cerrar caso" }] },
    recibida_cliente: { l: "Recibida por el cliente", f: "cerrado", c: "gris", fin: true },
    garantia_analisis: { l: "Garantía · en análisis", f: "piezas", c: "violeta", sig: [
      { to: "garantia_solicitada", l: "Viable: solicitada al fabricante", set: { garantia_ultimo_contacto: NOW } },
      { to: "presupuesto_por_hacer", l: "No viable: pasar a presupuesto" }, { to: "cerrado", l: "No viable: cerrar" }] },
    garantia_solicitada: { l: "Garantía · solicitada", f: "piezas", c: "violeta", sig: [{ to: "garantia_seguimiento", l: "En seguimiento con el fabricante" }] },
    garantia_seguimiento: { l: "Garantía · seguimiento fabricante", f: "piezas", c: "violeta", sig: [
      { to: "piezas_pedidas", l: "Aprobada total → piezas pedidas", set: { garantia_resultado: "total", garantia_100: true } },
      { to: "garantia_parcial", l: "Aprobada parcial", set: { garantia_resultado: "parcial" } },
      { to: "presupuesto_por_hacer", l: "Rechazada → presupuesto", set: { garantia_resultado: "rechazada" } },
      { to: "cerrado", l: "Rechazada → cerrar", set: { garantia_resultado: "rechazada" } }] },
    garantia_parcial: { l: "Garantía parcial · avisar al cliente", f: "piezas", c: "violeta", sig: [{ to: "cliente_avisado_cobertura", l: "Cliente avisado de qué cubre y qué no" }] },
    cliente_avisado_cobertura: { l: "Cliente avisado de la cobertura", f: "piezas", c: "violeta", sig: [
      { to: "piezas_pedidas", l: "Piezas pedidas" },
      { to: "senal_solicitada", l: "Lo no cubierto lleva piezas sin stock → pedir señal 50 %" }] },
    cita_asignada: { l: "Cita confirmada", f: "cita", c: "verde", sig: [{ to: "concluido", l: "Caso concluido: se fue con el trabajo hecho" }] },
    avisado_retirar: { l: "Avisado para retirar", f: "retirar", c: "azul", sig: [{ to: "retirado", l: "Retirado" }] },
    retirado: { l: "Retirado", f: "cerrado", c: "gris", fin: true },
    concluido: { l: "Caso concluido", f: "cerrado", c: "gris", fin: true },
    rechazado: { l: "Rechazado", f: "cerrado", c: "gris", fin: true },
    sin_respuesta: { l: "Sin respuesta", f: "cerrado", c: "gris", fin: true },
    cerrado: { l: "Cerrado sin completar", f: "cerrado", c: "gris", fin: true },
    descartado: { l: "Descartado", f: "cerrado", c: "gris", fin: true },
    en_garantias: { l: "En Garantías", f: "cerrado", c: "violeta", fin: true, gar: true },
  };
  const est = (k) => E[k] || { l: k || "—", f: "consulta", c: "gris", sig: [] };
  const FASES = [["consulta", "Consulta"], ["presupuesto", "Presupuesto"], ["piezas", "Piezas"], ["cita", "Cita"], ["retirar", "Para retirar o enviado"]];
  const RECORRIDO = ["consulta", "presupuesto", "piezas", "cita", "retirar"];
  const SEG_EST = [["pendiente", "Sin enviar al perito"], ["enviado", "Enviado al perito"], ["aprobado", "Aprobado"], ["rechazado", "Rechazado"]];
  const CAMPOS = { seguro_aseguradora: "Aseguradora", seguro_siniestro: "Nº de siniestro", seguro_perito: "Perito", seguro_estado: "Peritaje", franquicia: "Franquicia (cliente)", franquicia_pagada_at: "Franquicia pagada", seguro_pagado_at: "Seguro pagado", docs_extra: "Otros documentos de BC", docs_quitados: "Documentos quitados del caso", vehiculos_extra: "Otros vehículos", sin_bc: "Cobro sin documento de BC", cobro_metodo: "Forma de pago", cobro_concepto: "Concepto del cobro", movil: "Móvil", factura_bc: "Factura de servicio", importe_pactado: "Pactado antes de la visita", vendido_items: "Vendido en la visita", pactado_at: "Foto de lo pactado", pactado_origen: "Origen de lo pactado", pagado_at: "Pago completado", saldo_pagado: "Saldo pagado", envio_agencia: "Agencia del envío", envio_seguimiento: "Nº de seguimiento", envio_direccion: "Dirección de envío", enviado_at: "Enviado", standby_at: "Standby desde", standby_motivo: "Motivo del standby", plazo_desde: "Plazo reiniciado", clave: "Clave", estado: "Estado", proxima_accion: "Próxima acción", responsable: "Responsable", fecha_limite: "Fecha límite", recordar_at: "Recordar el", oferta_bc: "Oferta BC", pedido_bc: "Pedido BC",
    garantia_100: "100 % garantía", senal_importe: "Señal / pagado a cuenta", senal_comprobante_at: "Comprobante", senal_aviso_at: "Aviso a contabilidad", garantia_fabricante: "Fabricante",
    garantia_reclamacion: "Nº reclamación", garantia_ultimo_contacto: "Último contacto fabricante", garantia_resultado: "Resultado garantía", garantia_cubre: "Cubre", garantia_no_cubre: "No cubre",
    piezas_previstas: "Llegada de piezas", cita_at: "Cita", horas_estimadas: "Horas estimadas", cerrado_at: "Cerrado", motivo_cierre: "Motivo de cierre", archivado: "Archivado", rama: "Rama", vehiculo: "Vehículo",
    consulta: "Consulta", tipo: "Tipo", canal: "Canal", nombre: "Nombre", apellidos: "Apellidos", telefono: "Teléfono", email: "Email", nif: "NIF", direccion: "Dirección", cp: "CP",
    ciudad: "Población", provincia: "Provincia", vehiculos: "Vehículos", notas: "Notas", bc_no: "Nº cliente BC", tipo_cliente: "Tipo de cliente" };

  // ---------- utilidades ----------
  const sb = () => window.acllarCloud && window.acllarCloud.sb;
  const yo = () => {
    const e = ((window.acllarCloud && window.acllarCloud.usuario && window.acllarCloud.usuario()) || "").toLowerCase();
    return RESPONSABLES.find((r) => e.startsWith(r.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, ""))) || "";
  };
  const pad = (n) => String(n).padStart(2, "0");
  const fFecha = (iso) => { if (!iso) return "—"; const d = new Date(iso); return isNaN(d) ? "—" : `${pad(d.getDate())}/${pad(d.getMonth() + 1)}`; };
  const fFechaHora = (iso) => { if (!iso) return "—"; const d = new Date(iso); return isNaN(d) ? "—" : `${pad(d.getDate())}/${pad(d.getMonth() + 1)} ${pad(d.getHours())}:${pad(d.getMinutes())}`; };
  const toLocalInput = (iso) => { if (!iso) return ""; const d = new Date(iso); return isNaN(d) ? "" : `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`; };
  const fLarga = (iso) => { if (!iso) return "—"; const d = new Date(iso); return isNaN(d) ? "—" : `${["dom", "lun", "mar", "mié", "jue", "vie", "sáb"][d.getDay()]} ${pad(d.getDate())}/${pad(d.getMonth() + 1)}/${d.getFullYear()} ${pad(d.getHours())}:${pad(d.getMinutes())}`; };
  const fromLocalInput = (v) => (v ? new Date(v).toISOString() : null);
  const eur = (n) => (n == null || n === "" ? "—" : Number(n).toLocaleString("es-ES", { style: "currency", currency: "EUR" }));
  const nombreCli = (c) => (c ? [c.nombre, c.apellidos].filter(Boolean).join(" ") : "—");
  const horas = (iso) => (iso ? (Date.now() - new Date(iso).getTime()) / 36e5 : 0);
  const mismoDia = (a, b) => a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
  const norm = (s) => String(s || "").trim().toUpperCase();
  const sinAcentos = (s) => String(s || "").normalize("NFD").replace(/[̀-ͯ]/g, "");
  const qSafe = (s) => String(s || "").replace(/[,()%*]/g, " ").trim();
  // Vehículos del cliente = productos de servicio en BC (Descripción = modelo, Nº serie = matrícula, Descripción alias = bastidor).
  const normMat = (v) => String(v || "").toUpperCase().replace(/[^A-Z0-9]/g, "");
  const asVeh = (v) => (typeof v === "string" ? { modelo: v } : { ...(v || {}) });
  const vehTxt = (v) => { const x = asVeh(v); return [x.modelo, x.matricula ? normMat(x.matricula) : null].filter(Boolean).join(" · "); };
  // Bastidor desde la "Descripción alias" de BC, aunque venga con el modelo delante (igual que bastidor_de_alias en Supabase)
  const bastidorDeAlias = (alias, desc) => {
    const lim = (x) => x.replace(/^[\s\-–—:·/]+|[\s\-–—:·/]+$/g, "");
    let a = String(alias || "").trim().toUpperCase(); const d = String(desc || "").trim().toUpperCase();
    if (!a || normMat(a) === normMat(d)) return "";
    const m = a.match(/(?:^|[^A-Z0-9])([A-HJ-NPR-Z0-9]{17})(?:$|[^A-Z0-9])/); if (m) return m[1];
    if (d && a.startsWith(d)) a = a.slice(d.length);
    return lim(lim(a).replace(/^BAST(IDOR)?\.?\s*/, ""));
  };
  const vehDeBC = (p) => ({ modelo: p.descripcion || "(sin descripción)", matricula: p.serie || "", bastidor: bastidorDeAlias(p.alias, p.descripcion), bc_ps: p.no });
  // Qué ha cambiado entre dos versiones del mismo vehículo (para el historial)
  const difVeh = (de, a) => { const x = asVeh(de), y = asVeh(a), p = [];
    if (String(x.modelo || "").trim() !== String(y.modelo || "").trim()) p.push(`Modelo: ${x.modelo || "—"} → ${y.modelo || "—"}`);
    if (normMat(x.matricula) !== normMat(y.matricula)) p.push(`Matrícula: ${normMat(x.matricula) || "—"} → ${normMat(y.matricula) || "—"}`);
    if (normMat(x.bastidor) !== normMat(y.bastidor)) p.push(`Bastidor: ${normMat(x.bastidor) || "—"} → ${normMat(y.bastidor) || "—"}`);
    return p.join(" · "); };
  const mismoVeh = (a, b) => { const x = asVeh(a), y = asVeh(b); if (x.bc_ps && y.bc_ps) return x.bc_ps === y.bc_ps; const mx = normMat(x.matricula), my = normMat(y.matricula); if (mx || my) return mx === my; return String(x.modelo || "").trim().toLowerCase() === String(y.modelo || "").trim().toLowerCase(); };
  async function enviarABC(clienteId, forzar, accion) {
    const { data, error } = await sb().functions.invoke("crm-alta-bc", { body: { cliente_id: clienteId, forzar: !!forzar, accion } });
    let res = data;
    if (error) { try { res = error.context && (await error.context.json()); } catch (e) {} if (!res) res = { error: error.message }; }
    return res || { error: "Sin respuesta" };
  }

  // Avisos por tiempo (umbrales validados el 07/11/2026).
  // Plazos por paso: quién tiene la pelota, qué toca hacer y cuánto puede estar parado (h = horas; 0 = el mismo día).
  // El plazo empieza al entrar en el paso; al avanzar se reinicia. Rojo solo si está vencido.
  const PL = {
    pendiente_respuesta: { p: "nos", a: "Responder al cliente", h: 48 },
    respondida: { p: "cli", a: "Esperar su decisión", h: 120, v: "Volver a contactar" },
    presupuesto_por_hacer: { p: "nos", a: "Hacer la oferta en BC", h: 48 },
    presupuesto_hecho: { p: "nos", a: "Enviar el presupuesto al cliente", h: 12 },
    presupuesto_enviado: { p: "cli", a: "Esperar que acepte el presupuesto", h: 168, v: "Recordar al cliente" },
    aceptado: { p: "nos", a: "Pedir la señal o dar cita", h: 48 },
    senal_solicitada: { p: "cli", a: "Esperar la transferencia y el comprobante", h: 120, v: "Recordar la señal" },
    comprobante_recibido: { p: "nos", a: "Avisar a Ana", h: 0 },
    contabilidad_avisada: { p: "nos", a: "Pedir las piezas", h: 48 },
    piezas_pedidas: { p: "nos", a: "Avisar al cliente: piezas pedidas", h: 24 },
    cliente_avisado_piezas: { p: "prov", a: "Esperar las piezas", h: 360, v: "Reclamar al proveedor" },
    piezas_recibidas: { p: "nos", a: "Avisar al cliente o dar cita", h: 48 },
    cita_asignada: { p: "cita", a: "Que venga a la cita" },
    avisado_retirar: { p: "cli", a: "Que venga a recogerlo", h: 48, v: "Recordar que lo recoja" },
    pieza_enviada: { p: "cli", a: "Que le llegue el envío", h: 168, v: "¿Le llegó el envío?" },
    garantia_analisis: { p: "nos", a: "Analizar la garantía", h: 72 },
    garantia_solicitada: { p: "prov", a: "Esperar al fabricante", h: 168, v: "Reclamar al fabricante" },
    garantia_seguimiento: { p: "prov", a: "Esperar al fabricante", h: 168, v: "Reclamar al fabricante" },
    garantia_parcial: { p: "nos", a: "Avisar al cliente de qué cubre", h: 24 },
    cliente_avisado_cobertura: { p: "nos", a: "Pedir piezas o señal", h: 48 },
  };
  const PELOTA = { nos: "Nosotros", cli: "Cliente", prov: "Proveedor / fabricante", cita: "Cita", standby: "Nadie (en standby)" };
  // Standby: caso enfriado que no debe aparecer en las tareas. Se pasa y se reactiva a mano; el paso no cambia.
  const enStandby = (c) => !!(c && c.standby_at && !est(c.estado).fin);
  const finDia = (d) => { const x = new Date(d); x.setHours(23, 59, 0, 0); return x; };
  function plazo(c) {
    if (!c || est(c.estado).fin) return null;
    if (enStandby(c)) return { pel: "standby", accion: c.standby_motivo ? `En standby · ${c.standby_motivo}` : "En standby", limite: null, nivel: "standby", standby: new Date(c.standby_at), desde: new Date(c.standby_at) };
    const P = PL[c.estado] || { p: "nos", a: "Seguir con el caso", h: 48 };
    const now = new Date(), e0 = new Date(c.estado_at || c.created_at), pd = c.plazo_desde ? new Date(c.plazo_desde) : null, ini = pd && pd > e0 ? pd : e0;
    let pel = P.p, accion = P.a, limite;
    if (c.estado === "piezas_recibidas" && c.cita_at && new Date(c.cita_at) > now) { pel = "cita"; accion = "Que venga a la cita (cita ya dada)"; }
    if (pel === "cita") {
      if (!c.cita_at) { pel = "nos"; accion = "Poner fecha a la cita"; limite = finDia(ini); }
      else { limite = new Date(c.cita_at); if (mismoDia(limite, now) || limite < now) pel = "nos"; }
    } else limite = P.h === 0 ? finDia(ini) : new Date(ini.getTime() + P.h * 36e5);
    const esCita = c.estado === "cita_asignada" || (c.estado === "piezas_recibidas" && accion.includes("cita ya dada"));
    const pospuesto = c.recordar_at && new Date(c.recordar_at) > now ? new Date(c.recordar_at) : null;
    let nivel = "ok";
    if (pospuesto) nivel = "pospuesto";
    else if (esCita) nivel = mismoDia(limite, now) ? "hoy" : limite < now ? "vencido" : "ok";
    else if (limite < now) nivel = "vencido";
    else if (mismoDia(limite, now)) nivel = "hoy";
    if (esCita && nivel === "vencido") accion = "Cita pasada: ¿llegó el vehículo?";
    else if (nivel === "vencido" && P.v) accion = P.v;
    return { pel, accion, limite, nivel, pospuesto, esCita, desde: ini };
  }
  const durTxt = (ms) => { const hh = Math.max(0, ms) / 36e5; return hh < 1 ? `${Math.max(1, Math.round(hh * 60))} min` : hh < 48 ? `${Math.floor(hh)} h` : `${Math.floor(hh / 24)} d`; };
  const diaHora = (d) => `${["dom", "lun", "mar", "mié", "jue", "vie", "sáb"][d.getDay()]} ${fFecha(d.toISOString())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
  function chipPlazo(pz) {
    if (!pz) return null;
    const now = Date.now();
    if (pz.nivel === "standby") return { c: "gris", t: `⏸ Standby desde ${fFecha(pz.standby.toISOString())}` };
    if (pz.nivel === "pospuesto") return { c: "gris", t: `Pospuesto hasta ${fFecha(pz.pospuesto.toISOString())}` };
    if (pz.esCita) return pz.nivel === "hoy" ? { c: "ambar", t: `Cita hoy ${pad(pz.limite.getHours())}:${pad(pz.limite.getMinutes())}` } : pz.nivel === "vencido" ? { c: "rojo", t: "Cita pasada" } : { c: "gris", t: `Cita ${diaHora(pz.limite)}` };
    if (pz.nivel === "vencido") return { c: "rojo", t: pz.pel === "nos" ? `Vencido hace ${durTxt(now - pz.limite)}` : `${pz.accion} · ${durTxt(now - pz.desde)}` };
    if (pz.nivel === "hoy") return { c: "ambar", t: `Hoy ${pad(pz.limite.getHours())}:${pad(pz.limite.getMinutes())}` };
    return { c: "gris", t: pz.pel === "nos" ? `Quedan ${durTxt(pz.limite - now)}` : `Esperando ${durTxt(now - pz.desde)}` };
  }
  const ordPlazo = (a, b) => { const r = { vencido: 0, hoy: 1, ok: 2, pospuesto: 3, standby: 4 }; const x = plazo(a), y = plazo(b); if (!x || !y) return (x ? 0 : 1) - (y ? 0 : 1); return (r[x.nivel] - r[y.nivel]) || (x.limite - y.limite); };

  // ---------- piezas visuales ----------
  const Chip = ({ c = "gris", children, title, style }) => { const k = CH[c] || CH.gris; return h("span", { title, style: { display: "inline-block", fontWeight: 700, fontSize: "11.5px", borderRadius: "7px", padding: "2px 8px", border: `1px solid ${k.bd}`, background: k.bg, color: k.fg, whiteSpace: "nowrap", lineHeight: 1.45, ...style } }, children); };
  const btn = (T, kind) => {
    const base = { cursor: "pointer", borderRadius: "10px", fontFamily: "inherit", fontWeight: 700, fontSize: "13px", padding: "8px 14px", border: `1px solid ${T.border}`, background: T.surface, color: T.ink, lineHeight: 1.3 };
    if (kind === "p") return { ...base, background: T.rust, borderColor: T.rust, color: "#fff", fontWeight: 800 };
    if (kind === "wa") return { ...base, background: "#15803D", borderColor: "#15803D", color: "#fff", fontWeight: 800 };
    if (kind === "s") return { ...base, padding: "5px 10px", fontSize: "12.5px" };
    return base;
  };
  const inp = (T) => ({ width: "100%", boxSizing: "border-box", border: `1px solid ${T.borderHi}`, borderRadius: "10px", padding: "9px 11px", fontFamily: "inherit", fontSize: "14px", color: T.ink, background: T.surface });
  const Lbl = ({ T, children }) => h("div", { style: { fontSize: "11px", letterSpacing: ".08em", textTransform: "uppercase", color: T.inkSoft, fontWeight: 800, marginBottom: "8px" } }, children);
  const Box = ({ T, children, tone }) => h("div", { style: { border: `1px solid ${tone ? CH[tone].bd : T.border}`, borderRadius: "12px", padding: "14px", background: T.surface } }, children);
  const Row = ({ T, k, children }) => h("div", { style: { display: "flex", justifyContent: "space-between", gap: "12px", fontSize: "13.5px", padding: "3px 0", alignItems: "center" } }, h("span", { style: { color: T.inkSoft } }, k), h("span", { style: { textAlign: "right" } }, children));
  const Field = ({ T, label, children, style }) => h("label", { style: { display: "block", ...style } }, h("span", { style: { display: "block", fontSize: "12px", fontWeight: 800, color: T.inkSoft, marginBottom: "5px" } }, label), children);
  const Seg = ({ T, opts, value, onChange }) => h("div", { style: { display: "flex", flexWrap: "wrap", gap: "6px" } }, opts.map(([k, l]) => h("button", { key: k, type: "button", onClick: () => onChange(k),
    style: { cursor: "pointer", borderRadius: "9px", fontFamily: "inherit", fontWeight: 700, fontSize: "13px", padding: "7px 12px", border: `1px solid ${value === k ? T.ink : T.borderHi}`, background: value === k ? T.ink : T.surface, color: value === k ? T.bg : T.ink } }, l)));
  const SegMulti = ({ T, opts, value, onChange }) => { const sel = tiposDe(value); return h("div", { style: { display: "flex", flexWrap: "wrap", gap: "6px" } }, opts.map(([k, l]) => { const on = sel.includes(k); return h("button", { key: k, type: "button", "aria-pressed": on, "data-tipo": k, onClick: () => onChange(opts.map((o) => o[0]).filter((x) => (x === k ? !on : sel.includes(x))).join(",")),
    style: { cursor: "pointer", borderRadius: "9px", fontFamily: "inherit", fontWeight: 700, fontSize: "13px", padding: "7px 12px", border: `1px solid ${on ? T.ink : T.borderHi}`, background: on ? T.ink : T.surface, color: on ? T.bg : T.ink } }, (on ? "✓ " : "") + l); })); };
  const Drawer = ({ T, onClose, width = 580, children, label }) => h("div", { role: "dialog", "aria-label": label, style: { position: "fixed", inset: 0, zIndex: 1200, display: "flex", justifyContent: "flex-end" } },
    h("div", { onClick: onClose, style: { position: "absolute", inset: 0, background: "rgba(15,27,46,.35)" } }),
    h("div", { style: { position: "relative", width: `min(${width}px, 100vw)`, height: "100%", overflowY: "auto", background: T.bg, borderLeft: `1px solid ${T.border}`, boxShadow: "-10px 0 30px rgba(0,0,0,.15)" } }, children));

  // ---------- historial ----------
  function textoEvento(ev) {
    const d = ev.detalle || {};
    if (/^g_/.test(ev.tipo) && window.AcllarGarantias) return "Expediente de garantía · " + window.AcllarGarantias._test.textoEventoG(ev);
    if (ev.tipo === "creado") return ev.caso_id ? `Caso creado · ${lbl(CANALES, d.canal)} · ${lblTipos(d.tipo)}` : "Cliente creado en el CRM";
    if (ev.tipo === "bitacora") return `${lbl(CLASES, (ev.detalle || {}).clase)}: “${ev.texto}”`;
    if (ev.tipo === "nota") return `Nota: “${ev.texto}”`;
    if (ev.tipo === "llamada") return `Llamada: “${ev.texto}”`;
    if (ev.tipo === "mensaje") return `Mensaje: “${ev.texto}”`;
    if (ev.texto) return ev.texto;
    const partes = Object.keys(d).filter((k) => k !== "tels").map((k) => {
      const v = d[k] || {};
      if (k === "estado") return `Estado: ${est(v.de).l} → ${est(v.a).l}`;
      if (k === "tipo_cliente") return `Tipo de cliente: ${v.de ? lbl(TIPOS_CLI, v.de) : "—"} → ${v.a ? lbl(TIPOS_CLI, v.a) : "—"}`;
      if (k === "vehiculos") {
        const de = (Array.isArray(v.de) ? v.de : []).map(asVeh), a = (Array.isArray(v.a) ? v.a : []).map(asVeh);
        const add = a.filter((x) => !de.some((y) => mismoVeh(x, y))), del = de.filter((x) => !a.some((y) => mismoVeh(x, y)));
        const bc = a.filter((x) => x.bc_ps && de.some((y) => mismoVeh(x, y) && !y.bc_ps));
        const cam = a.map((x) => { const y = de.find((z) => mismoVeh(x, z)); const t = y ? difVeh(y, x) : ""; return t ? `Vehículo ${x.modelo || ""}${x.bc_ps ? " (" + x.bc_ps + ")" : ""}: ${t}` : ""; }).filter(Boolean);
        return [...cam, add.length ? "Vehículo añadido: " + add.map(vehTxt).join(", ") : "", del.length ? "Vehículo quitado de la ficha: " + del.map(vehTxt).join(", ") : "", bc.length ? "Vehículo en BC: " + bc.map((x) => `${vehTxt(x)} (${x.bc_ps})`).join(", ") : ""].filter(Boolean).join(" · ") || "Vehículos actualizados";
      }
      const f = (x) => (x == null || x === "" ? "—" : k === "docs_extra" ? ((Array.isArray(x) ? x : []).map(txtDoc).filter(Boolean).join(" · ") || "—") : k === "tipo" ? lblTipos(x) : k === "seguro_estado" ? lbl(SEG_EST, x) : k === "canal" ? lbl(CANALES, x) : typeof x === "boolean" ? (x ? "sí" : "no") : /_at$|fecha_limite/.test(k) ? fFechaHora(x) : Array.isArray(x) ? x.join(", ") : String(x));
      return `${CAMPOS[k] || k}: ${f(v.de)} → ${f(v.a)}`;
    });
    return partes.join(" · ") || ev.tipo;
  }
  const quien = (email) => { const e = String(email || ""); if (!e || e === "sistema") return "Sistema"; if (e === "bc@business-central") return "Business Central"; const r = RESPONSABLES.find((x) => e.startsWith(sinAcentos(x).toLowerCase())); return r || e.split("@")[0]; };
  const Historial = ({ T, eventos }) => h("ol", { style: { listStyle: "none", margin: 0, padding: 0, display: "flex", flexDirection: "column", gap: "9px", fontSize: "13px" } },
    eventos.length ? eventos.map((ev) => h("li", { key: ev.id, style: { display: "grid", gridTemplateColumns: "84px 1fr", gap: "8px" } },
      h("span", { style: { color: T.inkSoft } }, fFechaHora(ev.at)), h("span", null, h("b", null, quien(ev.autor)), " · ", textoEvento(ev))))
      : h("li", { style: { color: T.inkFaint } }, "Sin movimientos todavía."));

  // ---------- bitácora (Casos y Garantías) ----------
  // Se guarda en crm_eventos (tipo "bitacora"), que no se puede editar ni borrar.
  // Un expediente de garantía ligado a un caso comparte la bitácora con él.
  function Bitacora({ T, caso_id, garantia_id, montaje_id, cliente_id, titulo, recargar }) {
    const [lista, setLista] = useState(null); const [txt, setTxt] = useState(""); const [clase, setClase] = useState("respondi");
    const [msg, setMsg] = useState(""); const [guardando, setGuardando] = useState(false);
    const cargar = async () => {
      const f = [caso_id && `caso_id.eq.${caso_id}`, garantia_id && `garantia_id.eq.${garantia_id}`, montaje_id && `montaje_id.eq.${montaje_id}`].filter(Boolean).join(",");
      if (!f) { setLista([]); return; }
      const { data } = await sb().from("crm_eventos").select("*").or(f).in("tipo", BITACORA).order("at", { ascending: true }).limit(1000);
      setLista(data || []);
    };
    useEffect(() => { cargar(); }, [caso_id, garantia_id, montaje_id, recargar]);
    const add = async () => {
      if (!txt.trim()) return;
      setGuardando(true); setMsg("");
      const { error } = await sb().from("crm_eventos").insert({ tipo: "bitacora", detalle: { clase }, texto: txt.trim(), caso_id: caso_id || null, garantia_id: garantia_id || null, montaje_id: montaje_id || null, cliente_id: cliente_id || null });
      setGuardando(false);
      if (error) { setMsg("No se pudo guardar: " + error.message); return; }
      setTxt(""); cargar();
    };
    const I = inp(T);
    return h(Box, { T, tone: "azul" }, h(Lbl, { T }, titulo || "Bitácora del caso"),
      h("div", { style: { fontSize: "12px", color: T.inkSoft, marginTop: "-4px", marginBottom: "10px" } }, "Lo que vas haciendo con el cliente o el fabricante. Se guarda con fecha, hora y autor y no se puede modificar."),
      lista == null ? h("div", { style: { fontSize: "13px", color: T.inkFaint } }, "Cargando…")
        : lista.length ? h("ol", { "data-bitacora": "1", style: { listStyle: "none", margin: "0 0 12px", padding: 0, display: "flex", flexDirection: "column", gap: "8px" } },
          lista.map((e) => { const cl = e.tipo === "bitacora" ? (e.detalle || {}).clase : e.tipo === "mensaje" ? "respondi" : e.tipo;
            return h("li", { key: e.id, style: { borderLeft: `3px solid ${CH.azul.bd}`, paddingLeft: "10px" } },
              h("div", { style: { fontSize: "11.5px", color: T.inkSoft } }, fLarga(e.at), " · ", h("b", null, quien(e.autor)), e.garantia_id && caso_id && !garantia_id ? " · desde Garantías" : ""),
              h("div", { style: { fontSize: "13.5px", whiteSpace: "pre-wrap" } }, h(Chip, { c: cl === "respondio" ? "verde" : cl === "fabricante" ? "violeta" : cl === "pedi" ? "ambar" : "azul", style: { marginRight: "6px" } }, lbl(CLASES, cl) || "Nota"), e.texto)); }))
        : h("div", { style: { fontSize: "13px", color: T.inkFaint, marginBottom: "10px" } }, "Todavía no hay anotaciones."),
      h("div", { style: { display: "flex", flexWrap: "wrap", gap: "6px", marginBottom: "6px" } }, CLASES.map(([k, l]) => h("button", { key: k, type: "button", "data-bit-clase": k, onClick: () => setClase(k), style: { ...btn(T, "s"), background: clase === k ? T.ink : T.surface, color: clase === k ? T.bg : T.ink } }, l))),
      h("textarea", { rows: 2, "data-bit-texto": "1", value: txt, onChange: (e) => setTxt(e.target.value), onKeyDown: (e) => { if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) add(); }, placeholder: clase === "respondi" ? "Qué le respondiste…" : clase === "pedi" ? "Qué le pediste…" : clase === "respondio" ? "Qué te respondió…" : clase === "fabricante" ? "Qué hablaste o te respondió el fabricante…" : "Escribe aquí…", style: { ...I, resize: "vertical" } }),
      h("div", { style: { display: "flex", gap: "8px", alignItems: "center", marginTop: "6px" } }, h("button", { "data-bit-add": "1", onClick: add, disabled: guardando || !txt.trim(), style: btn(T, "p") }, guardando ? "Guardando…" : "Anotar"), h("span", { style: { fontSize: "11.5px", color: T.inkFaint } }, "Ctrl + Intro también anota"),
        msg ? h("span", { style: { fontSize: "12.5px", color: T.danger } }, msg) : null));
  }
  // Teléfono para wa.me (añade 34 a los móviles españoles de 9 cifras)
  // Teléfonos del cliente: en BC pueden estar en «Teléfono» o en «Móvil»; se usan los dos (sin repetir el mismo número).
  const digTel = (x) => String(x || "").replace(/\D/g, "").replace(/^(00)?34(?=\d{9}$)/, "");
  const telsDe = (c) => { const out = []; if (!c) return out; [c.telefono, c.movil].forEach((x) => { const v = String(x || "").trim(); if (v && !out.some((y) => digTel(y) === digTel(v))) out.push(v); }); return out; };
  const telMovil = (c) => { const xs = telsDe(c); return xs.find((x) => /^[67]\d{8}$/.test(digTel(x))) || xs[0] || ""; }; // para WhatsApp, mejor el que sea móvil
  // Una consulta puede ser de varios vehículos: «vehiculo» es el principal y «vehiculos_extra» los demás.
  // Otros documentos de BC del caso (el primero sigue en oferta_bc/pedido_bc/factura_bc); se cobra todo junto
  const docsExtra = (c) => (c && Array.isArray(c.docs_extra) ? c.docs_extra : []).filter((x) => x && (x.oferta || x.pedido || x.factura));
  const docsDeCaso = (c) => [c.oferta_bc || c.pedido_bc || c.factura_bc ? { oferta: c.oferta_bc, pedido: c.pedido_bc, factura: c.factura_bc } : null, ...docsExtra(c)].filter(Boolean);
  const claveDocs = (c) => docsDeCaso(c).flatMap((x) => [x.oferta && "oferta:" + norm(x.oferta), x.pedido && "pedido:" + norm(x.pedido)]).filter(Boolean);
  // Documentos que se quitaron a mano de un caso: no se vuelven a proponer ni a vincular solos
  const claveQuitados = (c) => (Array.isArray(c.docs_quitados) ? c.docs_quitados : []).filter((x) => x && x.no && x.tipo !== "factura").map((x) => x.tipo + ":" + norm(x.no));
  const txtDoc = (x) => [x.oferta, x.pedido, x.factura].filter(Boolean).join(" → ");
  const vehsCaso = (c) => (c ? [c.vehiculo, ...(Array.isArray(c.vehiculos_extra) ? c.vehiculos_extra : [])].filter(Boolean).join(" + ") : "");
  const telWa = (t) => { const d = String(t || "").replace(/\D/g, ""); if (!d) return ""; return d.length === 9 && /^[6789]/.test(d) ? "34" + d : d.replace(/^00/, ""); };
  // Saltar entre pestañas de TALLER
  const irA = (tab, claves) => { try { Object.keys(claves || {}).forEach((k) => localStorage.setItem(k, claves[k])); } catch (e) {} window.dispatchEvent(new CustomEvent("acllar-taller-tab", { detail: tab })); };
  const abrirExpediente = (id) => irA("garantias", { acllar_garantia_abrir: id });
  // Dar o ver la cita en TALLER → Calendario (o: { caso_id } o { garantia_id }; fecha: día a mostrar)
  const darCitaCal = (o, fecha) => irA("calendario", { acllar_cal_colocar: JSON.stringify(o), ...(fecha ? { acllar_cal_ir: fecha } : {}) });
  // Mecánicos del taller y su color en el calendario
  const MECANICOS_CAL = [["Ali", "#2563EB"], ["Carlos", "#16A34A"], ["Hugo", "#EA580C"], ["Nicolás", "#9333EA"], ["Agente externo", "#0E7490"]];
  const colorMec = (m) => (MECANICOS_CAL.find((x) => x[0] === m) || [null, "#64748B"])[1];
  // Botones para elegir mecánico (uno de color por mecánico)
  const ElegirMecanico = ({ T, value, onChange, disabled, compacto }) => h("div", { "data-mec-elegir": "1", style: { display: "flex", gap: "5px", flexWrap: "wrap" } },
    [["", "Sin asignar", "#64748B"], ...MECANICOS_CAL.map((m) => [m[0], m[0], m[1]])].map(([k, l, c]) => { const on = (value || "") === k;
      return h("button", { key: l, type: "button", disabled, "data-mec": l, onClick: () => onChange(k || null), style: { display: "inline-flex", alignItems: "center", gap: "5px", padding: compacto ? "3px 9px" : "5px 11px", borderRadius: "999px", cursor: disabled ? "default" : "pointer", fontSize: compacto ? "12px" : "13px", fontWeight: 700, border: `2px solid ${c}`, background: on ? c : "#fff", color: on ? "#fff" : "#0F1B2E" } },
        h("span", { style: { width: "8px", height: "8px", borderRadius: "50%", background: on ? "#fff" : c } }), l); }));
  // Pone el mecánico en la cita (la última programada) del caso o de la garantía
  const ponerMecanico = async (filtro, mec) => {
    let q = sb().from("citas").select("id,inicio").eq("estado", "programada"); Object.keys(filtro).forEach((k) => { q = q.eq(k, filtro[k]); });
    const r = await q.order("inicio", { ascending: false }).limit(1); const c = (r.data || [])[0]; if (!c) return false;
    const l = Array.isArray(mec) ? mec : mec ? [mec] : [];
    const u = await sb().from("citas").update({ mecanicos: l, mecanico: l[0] || null }).eq("id", c.id); return !u.error;
  };
  // Mecánico de la cita del caso o de la garantía, con botones para cambiarlo
  // Huecos del taller el día de la cita del caso (aviso; las citas se cuadran en el calendario)
  function CupoCaso({ T, caso, citaAt, horas }) {
    const [r, setR] = useState(null);
    useEffect(() => { let vivo = true; const C = window.AcllarCalendario && window.AcllarCalendario.cupo; if (!C || !citaAt) { setR(null); return; }
      const k = (() => { const x = new Date(citaAt); return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, "0")}-${String(x.getDate()).padStart(2, "0")}`; })();
      (async () => { const cs = await sb().from("citas").select("id,mecanico,inicio,estado").eq("caso_id", caso.id).eq("estado", "programada").order("inicio", { ascending: false }).limit(5);
        const mia = ((cs && cs.data) || []).find((x) => C.keyD(new Date(x.inicio)) === k) || null;
        const info = (await C.cupoRango(k, k)).de(k, mia && mia.id);
        const res = C.comprobarCupo(info, { tipo: "taller", estado: "programada", mecanico: mia ? mia.mecanico : null, horas_estimadas: horas === "" || horas == null ? null : Number(String(horas).replace(",", ".")) });
        if (vivo) setR({ info, res, txt: C.resumenCupo(info) }); })();
      return () => { vivo = false; }; }, [citaAt, horas, caso.id]);
    if (!r) return null;
    return h("div", { "data-crm-cupo": r.res.ok ? "ok" : "no", style: { fontSize: "12.5px", borderRadius: "10px", padding: "7px 10px", background: r.res.ok ? T.bg : "#FEF2F2", color: r.res.ok ? T.inkSoft : "#991B1B", border: r.res.ok ? "none" : `1px solid ${T.danger}` } },
      r.res.ok ? `Ese día: ${r.txt}.` : h(React.Fragment, null, h("b", null, "⛔ " + r.res.txt), " Cuádrala en el calendario («📅 Dar cita») para ver los días con hueco."));
  }
  function MecanicoCita({ T, filtro, citaAt, cuenta }) {
    const [mec, setMec] = useState(undefined); const [msg, setMsg] = useState(""); const [trab, setTrab] = useState(false);
    const clave = JSON.stringify(filtro);
    useEffect(() => { let vivo = true; if (!citaAt) { setMec(undefined); return; } let q = sb().from("citas").select("id,mecanico,mecanicos,inicio").eq("estado", "programada"); Object.keys(filtro).forEach((k) => { q = q.eq(k, filtro[k]); });
      q.order("inicio", { ascending: false }).limit(1).then(({ data }) => { const c = (data || [])[0]; if (vivo) setMec(c ? (c.mecanicos && c.mecanicos.length ? c.mecanicos : c.mecanico ? [c.mecanico] : []) : []); }); return () => { vivo = false; }; }, [clave, citaAt, cuenta]);
    if (!citaAt || mec === undefined) return null;
    return h("div", { "data-mec-cita": "1", style: { display: "flex", flexDirection: "column", gap: "5px" } },
      h("div", { style: { fontSize: "12px", fontWeight: 800, color: T.inkSoft } }, "Mecánicos de la cita (pueden ser varios a la vez; cada uno ocupa sus horas)"),
      h(ElegirMecanicos, { T, value: mec, disabled: trab, onChange: async (l) => { setTrab(true); setMsg(""); const ok = await ponerMecanico(filtro, l); setTrab(false); if (ok) { setMec(l); setMsg(l.length ? `Cita con ${l.join(" y ")}.` : "Sin mecánico."); } else setMsg("No se pudo cambiar (¿la cita está en el calendario?)."); } }),
      msg ? h("div", { style: { fontSize: "12px", color: /No se pudo/.test(msg) ? T.danger : T.inkSoft } }, msg) : null);
  }
  // ---------- Trabajos del caso: un problema por línea, cada uno con su mecánico (pueden trabajar dos a la vez) ----------
  // Los mecánicos de la cita siguen a los de los trabajos (lo hace la base de datos).
  const ElegirMecanicos = ({ T, value, onChange, disabled }) => h("div", { "data-mecs-elegir": "1", style: { display: "flex", gap: "5px", flexWrap: "wrap" } },
    MECANICOS_CAL.map(([m, c]) => { const on = (value || []).includes(m);
      return h("button", { key: m, type: "button", disabled, "data-mecs": m, "aria-pressed": on, onClick: () => onChange(on ? value.filter((x) => x !== m) : [...(value || []), m]),
        style: { display: "inline-flex", alignItems: "center", gap: "5px", padding: "3px 9px", borderRadius: "999px", cursor: disabled ? "default" : "pointer", fontSize: "12px", fontWeight: 700, border: `2px solid ${c}`, background: on ? c : T.surface, color: on ? "#fff" : T.ink } },
        h("span", { style: { width: "8px", height: "8px", borderRadius: "50%", background: on ? "#fff" : c } }), m); }));
  const partirTrabajos = (txt) => { const g = window.AcllarGarantias && window.AcllarGarantias._test && window.AcllarGarantias._test.partirProblemas;
    const l = g ? g(txt, "").map((x) => x.t) : String(txt || "").split(/\n+/).map((x) => x.trim()).filter(Boolean);
    return l.map((x) => x.replace(/^[\s•·▪◦●○\-–—*\d.)]+/, "").trim()).filter((x) => x.length > 2).map((x) => x.charAt(0).toUpperCase() + x.slice(1)); };
  function TrabajosCaso({ T, caso, onChanged }) {
    const I = inp(T);
    const [ts, setTs] = useState(null); const [prop, setProp] = useState(null); const [nuevo, setNuevo] = useState(""); const [hecho, setHecho] = useState(null); const [trab, setTrab] = useState(false); const [msg, setMsg] = useState("");
    const cargar = async () => { const { data } = await sb().from("caso_trabajos").select("*").eq("caso_id", caso.id).order("orden").order("created_at"); setTs(data || []); };
    useEffect(() => { cargar(); }, [caso.id]);
    if (!ts) return null;
    const vivos = ts.filter((t) => !t.anulado), quitados = ts.filter((t) => t.anulado);
    const listo = async () => { await cargar(); onChanged && onChanged(); };
    const up = async (t, patch) => { setTrab(true); const { error } = await sb().from("caso_trabajos").update(patch).eq("id", t.id); setTrab(false); if (error) setMsg("No se pudo guardar: " + error.message); await listo(); };
    const add = async (lista) => { if (!lista.length) return; setTrab(true);
      const { error } = await sb().from("caso_trabajos").insert(lista.map((d, i) => ({ caso_id: caso.id, descripcion: d, orden: ts.length + i })));
      setTrab(false); if (error) { setMsg("No se pudo añadir: " + error.message); return false; } await listo(); return true; };
    const porMec = {}; vivos.forEach((t) => { const k = t.mecanico || "Sin asignar"; porMec[k] = (porMec[k] || 0) + 1; });
    const nHechos = vivos.filter((t) => t.hecho_at).length;
    return h("div", { "data-crm-trabajos": `${nHechos}/${vivos.length}`, style: { display: "flex", flexDirection: "column", gap: "6px", borderTop: `1px solid ${T.border}`, paddingTop: "8px" } },
      h("div", { style: { display: "flex", justifyContent: "space-between", alignItems: "center", gap: "8px", flexWrap: "wrap" } },
        h("div", { style: { fontSize: "12px", fontWeight: 800, color: T.inkSoft } }, "TRABAJOS · cada uno con su mecánico"),
        vivos.length ? h("span", { style: { fontSize: "12px", fontWeight: 700, color: nHechos === vivos.length ? T.ok : T.inkSoft } }, `${nHechos} de ${vivos.length} hechos · ${Object.entries(porMec).map(([m, n]) => `${m} ${n}`).join(" · ")}`) : null),
      !vivos.length && !prop ? h("div", { style: { display: "flex", gap: "8px", alignItems: "center", flexWrap: "wrap" } },
        h("span", { style: { fontSize: "12.5px", color: T.inkSoft } }, "Separa la consulta en trabajos para asignar cada uno a un mecánico (pueden trabajar dos a la vez en el mismo vehículo)."),
        caso.consulta ? h("button", { "data-crm-trab-partir": "1", onClick: () => setProp(partirTrabajos(caso.consulta).map((t) => ({ t, on: true }))), style: { ...btn(T, "s"), fontSize: "12.5px" } }, "Separar la consulta en trabajos") : null) : null,
      prop ? h("div", { "data-crm-trab-prop": "1", style: { background: T.bg, borderRadius: "10px", padding: "8px", display: "flex", flexDirection: "column", gap: "5px" } },
        h("div", { style: { fontSize: "12px", color: T.inkSoft } }, "Revisa los trabajos (corrige, separa o quita) y añádelos:"),
        prop.map((x, i) => h("div", { key: i, style: { display: "flex", gap: "6px", alignItems: "center" } },
          h("input", { type: "checkbox", checked: x.on, onChange: (e) => setProp((p) => p.map((y, j) => (j === i ? { ...y, on: e.target.checked } : y))), "aria-label": "Incluir" }),
          h("input", { value: x.t, "data-crm-trab-prop-txt": String(i), onChange: (e) => setProp((p) => p.map((y, j) => (j === i ? { ...y, t: e.target.value } : y))), style: { ...I, padding: "4px 8px", flex: 1 } }))),
        h("div", { style: { display: "flex", gap: "6px" } },
          h("button", { onClick: () => setProp((p) => [...p, { t: "", on: true }]), style: { ...btn(T, "s"), fontSize: "12px" } }, "+ otro"),
          h("button", { "data-crm-trab-prop-ok": "1", disabled: trab, onClick: async () => { if (await add(prop.filter((x) => x.on && x.t.trim()).map((x) => x.t.trim()))) setProp(null); }, style: btn(T, "p") }, "Añadir estos trabajos"),
          h("button", { onClick: () => setProp(null), style: btn(T) }, "Cancelar"))) : null,
      vivos.map((t, i) => h("div", { key: t.id, "data-crm-trabajo": t.descripcion, style: { display: "flex", flexDirection: "column", gap: "4px", padding: "6px 8px", borderRadius: "10px", background: T.bg, borderLeft: `4px solid ${t.hecho_at ? CH.verde.bd : t.mecanico ? (MECANICOS_CAL.find((m) => m[0] === t.mecanico) || [0, T.border])[1] : T.border}` } },
        h("div", { style: { display: "flex", gap: "8px", alignItems: "center", flexWrap: "wrap" } },
          h("b", { style: { flex: "1 1 200px", fontSize: "13.5px", textDecoration: t.hecho_at ? "line-through" : "none" } }, `${i + 1}. ${t.descripcion}`),
          h("input", { type: "number", min: 0, step: 0.5, defaultValue: t.horas != null ? t.horas : "", placeholder: "h", "aria-label": `Horas: ${t.descripcion}`, title: "Horas de este trabajo (para las estadísticas)",
            onBlur: (e) => { const v = e.target.value === "" ? null : Number(e.target.value); if (v !== (t.horas == null ? null : Number(t.horas))) up(t, { horas: v }); }, style: { ...I, width: "62px", padding: "3px 6px", fontSize: "12.5px" } }),
          t.hecho_at ? h("span", { "data-crm-trab-hecho-ok": t.descripcion, title: "Pulsa para desmarcar", onClick: () => { if (window.confirm(`¿Desmarcar “${t.descripcion}” como hecho?`)) up(t, { hecho_at: null, hecho_por: null }); }, style: { cursor: "pointer" } },
              h(Chip, { c: "verde" }, `✓ Hecho · ${(t.hecho_por || []).join(" y ") || "—"} · ${fFecha(String(t.hecho_at).slice(0, 10))}`))
            : h("button", { "data-crm-trab-hecho": t.descripcion, disabled: trab, onClick: () => setHecho(hecho && hecho.id === t.id ? null : { id: t.id, mecs: t.mecanico ? [t.mecanico] : [] }), style: { ...btn(T, "p"), fontSize: "11.5px", padding: "4px 10px", background: CH.verde.fg, borderColor: CH.verde.fg } }, "✓ HECHO"),
          !t.hecho_at ? h("button", { "data-crm-trab-quitar": t.descripcion, onClick: () => { if (window.confirm(`¿Quitar “${t.descripcion}”? Queda en el historial.`)) up(t, { anulado: true }); }, style: { ...btn(T, "s"), fontSize: "11.5px", padding: "3px 8px", color: T.inkSoft } }, "Quitar") : null),
        t.hecho_at ? null : h(ElegirMecanico, { T, value: t.mecanico || null, disabled: trab, compacto: true, onChange: (m) => up(t, { mecanico: m || null }) }),
        hecho && hecho.id === t.id ? h("div", { style: { display: "flex", gap: "6px", alignItems: "center", flexWrap: "wrap", background: T.surface, borderRadius: "8px", padding: "6px" } },
          h("span", { style: { fontSize: "12px", fontWeight: 700 } }, "¿Quién lo hizo?"), h(ElegirMecanicos, { T, value: hecho.mecs, onChange: (l) => setHecho((x) => ({ ...x, mecs: l })) }),
          h("button", { "data-crm-trab-hecho-confirma": t.descripcion, disabled: !hecho.mecs.length || trab, onClick: async () => { const l = hecho.mecs; setHecho(null); await up(t, { hecho_at: new Date().toISOString(), hecho_por: l }); }, style: btn(T, "p") }, "Marcar hecho"),
          h("button", { onClick: () => setHecho(null), style: btn(T, "s") }, "×")) : null)),
      vivos.length || prop ? h("div", { style: { display: "flex", gap: "6px" } },
        h("input", { value: nuevo, onChange: (e) => setNuevo(e.target.value), onKeyDown: async (e) => { if (e.key === "Enter" && nuevo.trim()) { if (await add([nuevo.trim()])) setNuevo(""); } }, placeholder: "Otro trabajo", "aria-label": "Nuevo trabajo", style: { ...I, flex: 1, padding: "5px 8px" } }),
        h("button", { "data-crm-trab-add": "1", disabled: trab || !nuevo.trim(), onClick: async () => { if (await add([nuevo.trim()])) setNuevo(""); }, style: btn(T, "s") }, "Añadir")) : null,
      quitados.length ? h("div", { style: { fontSize: "12px", color: T.inkSoft } }, "Quitados: ", quitados.map((t) => h("span", { key: t.id, style: { marginRight: "8px" } }, h("s", null, t.descripcion), " ",
        h("button", { onClick: () => up(t, { anulado: false }), style: { border: "none", background: "transparent", color: T.rust, cursor: "pointer", fontSize: "12px", fontWeight: 700 } }, "volver a poner")))) : null,
      msg ? h("div", { style: { fontSize: "12px", color: T.danger } }, msg) : null);
  }
  const verCal = (fecha) => irA("calendario", { acllar_cal_ir: fecha || new Date().toISOString() });
  // Fabricante probable a partir del modelo (se puede cambiar en el expediente)
  const fabDeModelo = (m) => { const x = String(m || "").toLowerCase(); if (/benimar|tessoro|mileo|amphitryon|benivan|sport \d/.test(x)) return "Benimar"; if (/roller|kronos|zefiro|pegaso|livingstone|granduca/.test(x)) return "Roller Team"; return null; };
  // Un caso de garantía pasa a la pestaña Garantías: se crea su expediente y el caso queda "En Garantías".
  async function pasarAGarantias(caso) {
    if (!window.AcllarGarantiasCrear) throw new Error("La pestaña Garantías no está cargada. Recarga la página.");
    const ya = await sb().from("garantias").select("id").eq("caso_id", caso.id).limit(1);
    let gid = ya.data && ya.data[0] && ya.data[0].id;
    if (!gid) {
      const vs = ((caso.cliente && caso.cliente.vehiculos) || []).map(asVeh);
      const v = vs.find((x) => vehTxt(x) === caso.vehiculo) || { modelo: caso.vehiculo || "" };
      const g = await window.AcllarGarantiasCrear({ tipo: "garantia", origen: "cliente", cliente: caso.cliente, vehiculo: { modelo: v.modelo || "", matricula: v.matricula || "", bastidor: v.bastidor || "", bc_ps: v.bc_ps || null },
        fabricante: fabDeModelo(v.modelo), descripcion: caso.consulta || "", caso_id: caso.id });
      gid = g.id;
    }
    const up = await sb().from("crm_casos").update({ estado: "en_garantias", tipo: tieneGar(caso.tipo) ? caso.tipo : ["garantia", ...tiposDe(caso.tipo)].join(","), rama: "garantia" }).eq("id", caso.id).select("*, cliente:crm_clientes(*)").single();
    if (up.error) throw up.error;
    return { gid, caso: up.data };
  }
  // Etiqueta NUEVA durante las primeras 24 h, con quién la cargó
  // Nºs de gestión del fabricante de una garantía (puede haber varios; reclamacion_no es el primero)
  const numsGestion = (g) => [...new Set([g && g.reclamacion_no, ...((g && g.reclamaciones) || [])].map((x) => String(x || "").trim()).filter(Boolean))];
  const esNueva = (x) => !!(x && x.created_at && Date.now() - new Date(x.created_at) < 864e5);
  // Solapa roja en la punta izquierda de la fila o tarjeta (sale de su borde)
  const ChipNueva = ({ x, borde }) => (esNueva(x) ? h("div", { "data-nueva": "1", title: `Cargada el ${fFechaHora(x.created_at)}`, className: "acl-solapa", style: { marginLeft: `-${borde || 12}px` } },
    `NUEVA${x.created_by ? " · " + quien(x.created_by) : ""}`) : null);
  // Estilos compartidos: fila/tarjeta resaltada al pasar el ratón, nombre del cliente como enlace y solapa NUEVA
  (function () { try { if (document.getElementById("acl-estilos-taller")) return; const st = document.createElement("style"); st.id = "acl-estilos-taller";
    st.textContent = ".acl-fila{transition:background .12s}.acl-fila:hover{outline:2px solid #2F5BFF;outline-offset:-2px;background:rgba(47,91,255,.035)!important}"
      + ".acl-tarjeta{transition:border-color .12s,box-shadow .12s}.acl-tarjeta:hover{border-color:#2F5BFF!important;box-shadow:0 0 0 2px rgba(47,91,255,.28),0 6px 16px rgba(15,27,46,.10)}"
      + ".acl-link{cursor:pointer;font-weight:800;border-radius:3px}.acl-link:hover,.acl-link:focus-visible{color:#2F5BFF;text-decoration:underline;text-underline-offset:3px;outline:none}"
      + ".acl-solapa{display:inline-block;background:#D92D20;color:#fff;font-weight:800;font-size:11px;letter-spacing:.04em;padding:3px 9px 3px 10px;border-radius:0 7px 7px 0;margin-bottom:6px;white-space:nowrap;box-shadow:0 1px 2px rgba(0,0,0,.18)}"
      + "tr.acl-es-nueva>td:first-child{box-shadow:inset 4px 0 0 #D92D20}.acl-tarjeta.acl-es-nueva{border-left:4px solid #D92D20!important}";
    document.head.appendChild(st); } catch (e) {} })();
  // Nombre del cliente: siempre enlace a su ficha (no abre el caso de la fila)
  const NombreLink = ({ c, onCliente, children }) => {
    const id = c && c.id; const txt = children || nombreCli(c);
    if (!id || !onCliente) return h("b", null, txt);
    const ir = (e) => { e.stopPropagation(); e.preventDefault(); onCliente(id); };
    return h("span", { role: "link", tabIndex: 0, className: "acl-link", "data-cli-link": id, title: "Abrir la ficha del cliente", onClick: ir, onMouseDown: (e) => e.stopPropagation(), onKeyDown: (e) => { if (e.key === "Enter") ir(e); }, draggable: false }, txt);
  };
  const ChipCli = ({ c }) => (c && c.tipo_cliente ? h(Chip, { c: c.tipo_cliente === "propio" ? "verde" : "gris", style: { marginLeft: "6px" } }, c.tipo_cliente === "propio" ? "Propio" : "Externo") : null);

  // =====================================================================
  // Vista principal
  // =====================================================================
  function CRMView({ T, F }) {
    const [vista, setVista] = useState(() => { try { const v = localStorage.getItem("acllar_crm_vista"); return v && v !== "bandeja" ? v : "metoca"; } catch (e) { return "metoca"; } });
    const [casos, setCasos] = useState([]);
    const [bcServ, setBcServ] = useState([]);
    const [citasCaso, setCitasCaso] = useState({}); // caso_id -> citas del calendario (sin anuladas)
    const [sync, setSync] = useState(null);
    const [cargando, setCargando] = useState(true);
    const [error, setError] = useState("");
    const [casoId, setCasoId] = useState(() => { try { const x = localStorage.getItem("acllar_crm_abrir_caso"); if (x) localStorage.removeItem("acllar_crm_abrir_caso"); return x || null; } catch (e) { return null; } });
    const [clienteId, setClienteId] = useState(() => { try { const x = localStorage.getItem("acllar_crm_abrir_cliente"); if (x) localStorage.removeItem("acllar_crm_abrir_cliente"); return x || null; } catch (e) { return null; } });
    const [nueva, setNueva] = useState(null); // null | {} | { bc } | { cliente }
    // Si ya estamos en Casos y otro sitio pide abrir un caso o una ficha (irA), se abre aquí mismo
    useEffect(() => { const f = (e) => { if (!e || e.detail !== "clientes") return; try {
      const c = localStorage.getItem("acllar_crm_abrir_caso"); if (c) { localStorage.removeItem("acllar_crm_abrir_caso"); setNueva(null); setCasoId(c); }
      const k = localStorage.getItem("acllar_crm_abrir_cliente"); if (k) { localStorage.removeItem("acllar_crm_abrir_cliente"); setNueva(null); setClienteId(k); } } catch (x) {} };
      window.addEventListener("acllar-taller-tab", f); return () => window.removeEventListener("acllar-taller-tab", f); }, []);
    const [filtroTodos, setFiltroTodos] = useState("abiertos");
    const [orden, setOrden] = useOrden("acllar_orden_casos");
    const [mover, setMover] = useState(null); // { caso, tab } al soltar un caso sobre una pestaña
    const [sobre, setSobre] = useState(null); // pestaña bajo el cursor mientras se arrastra
    const rol = window.acllarCloud && window.acllarCloud.rol ? window.acllarCloud.rol() : null;
    const sinAcceso = rol && !["admin", "taller", "comercial"].includes(rol);

    const cambiarVista = (v) => { setVista(v); try { localStorage.setItem("acllar_crm_vista", v); } catch (e) {} };
    const cargar = async () => {
      if (!sb() || sinAcceso) { setCargando(false); return; }
      try {
        const [a, b, s, ct] = await Promise.all([
          sb().from("crm_casos").select("*, cliente:crm_clientes(*)").eq("archivado", false).order("created_at", { ascending: false }).limit(2000),
          sb().from("bc_servicio").select("*").limit(5000),
          sb().from("bc_sync_estado").select("clave,ultimo_ok,ultimo_error"),
          sb().from("citas").select("id,caso_id,inicio,fin,estado,mecanico,mecanicos,todo_dia").not("caso_id", "is", null).neq("estado", "anulada").gte("inicio", new Date(Date.now() - 180 * 864e5).toISOString()).order("inicio").limit(5000),
        ]);
        if (a.error) throw a.error;
        const cm = {}; ((ct && ct.data) || []).forEach((x) => { (cm[x.caso_id] = cm[x.caso_id] || []).push(x); });
        setCasos(a.data || []); setBcServ(b.data || []); setSync(s.data || []); setCitasCaso(cm); setError("");
      } catch (e) { setError("No se pudieron cargar los casos: " + (e.message || e)); }
      setCargando(false);
    };
    useEffect(() => { cargar(); const t = setInterval(cargar, 60000); return () => clearInterval(t); }, []);
    const [sincronizando, setSincronizando] = useState(false);
    const syncAhora = async () => { setSincronizando(true); try { await enviarABC(null, false, "sync"); } catch (e) {} await cargar(); setSincronizando(false); };
    const actualizarCaso = (c) => setCasos((xs) => { const i = xs.findIndex((x) => x.id === c.id); if (i < 0) return [c, ...xs]; const n = xs.slice(); n[i] = c; return n; });

    if (sinAcceso) return h("div", { style: { background: T.surface, border: `1px dashed ${T.border}`, borderRadius: "14px", padding: "36px", textAlign: "center", color: T.inkSoft, fontSize: "14px" } },
      h("div", { style: { fontWeight: 800, fontSize: "18px", color: T.ink, marginBottom: "6px" } }, "Casos de taller"), "Tu cuenta no tiene acceso a los casos de taller. Pídeselo a Sebastián.");

    const abiertosTodos = casos.filter((c) => !est(c.estado).fin);
    const abiertos = abiertosTodos.filter((c) => !enStandby(c)); // los de standby no agobian: solo en su pestaña
    const me = yo();
    const ordVence = ordPlazo;
    const pel = (c) => (plazo(c) || {}).pel;
    const listas = {
      metoca: abiertos.filter((c) => pel(c) === "nos" && (!me || c.responsable === me || !c.responsable)).sort(ordPlazo),
      espera: abiertos.filter((c) => ["cli", "cita"].includes(pel(c))).sort(ordPlazo),
      prov: abiertos.filter((c) => pel(c) === "prov").sort(ordPlazo),
      cerrados: casos.filter((c) => ["retirado", "concluido", "recibida_cliente"].includes(c.estado)).sort((a, b) => String(b.cerrado_at || b.estado_at || "").localeCompare(String(a.cerrado_at || a.estado_at || ""))),
      descartados: casos.filter((c) => ["descartado", "cerrado", "rechazado", "sin_respuesta"].includes(c.estado)).sort((a, b) => String(b.cerrado_at || b.estado_at || "").localeCompare(String(a.cerrado_at || a.estado_at || ""))),
      standby: casos.filter(enStandby).sort((a, b) => String(b.standby_at).localeCompare(String(a.standby_at))),
      todos: (filtroTodos === "abiertos" ? abiertosTodos : filtroTodos === "garantias" ? casos.filter((c) => c.estado === "en_garantias") : filtroTodos === "cerrados" ? casos.filter((c) => c.estado === "retirado" || c.estado === "concluido") : casos).slice().sort(ordVence),
    };
    const nVencidos = listas.metoca.filter((c) => plazo(c).nivel === "vencido").length;
    const nRecordar = listas.espera.filter((c) => plazo(c).nivel === "vencido").length;
    const nReclamar = listas.prov.filter((c) => plazo(c).nivel === "vencido").length;
    const ultSync = (sync || []).map((s) => s.ultimo_ok).filter(Boolean).sort().pop();
    const errSync = (sync || []).find((s) => s.ultimo_error);
    const casoAbierto = casoId && casos.find((c) => c.id === casoId);
    // Documentos de BC ya vinculados a algún caso, y propuesta automática de oferta/pedido para cada caso.
    const vinculados = new Set(casos.flatMap((c) => [...claveDocs(c), ...claveQuitados(c)]));
    const sugerencia = (c) => {
      const bcNo = c.cliente && c.cliente.bc_no; if (!bcNo || est(c.estado).fin) return null;
      const desde = String(c.created_at || "").slice(0, 10);
      const libres = (tipo) => bcServ.filter((x) => x.tipo === tipo && x.activo && x.cliente_no === bcNo && !vinculados.has(tipo + ":" + norm(x.no)) && (!x.fecha_pedido || x.fecha_pedido >= desde));
      if (!c.oferta_bc && !c.pedido_bc) { const o = libres("oferta"); if (o.length) return { tipo: "oferta", doc: o[0] }; }
      if (!c.pedido_bc && (c.oferta_bc || c.garantia_resultado === "parcial")) { const pe = libres("pedido"); if (pe.length) return { tipo: "pedido", doc: pe[0] }; }
      return null;
    };

    const DESTINOS = ["metoca", "espera", "prov", "standby", "cerrados", "descartados"];
    const soltar = (id) => DESTINOS.includes(id) ? {
      onDragOver: (e) => { if (e.dataTransfer.types.includes("text/caso")) { e.preventDefault(); if (sobre !== id) setSobre(id); } },
      onDragLeave: () => setSobre(null),
      onDrop: (e) => { e.preventDefault(); setSobre(null); const cid = e.dataTransfer.getData("text/caso"); const c = casos.find((x) => x.id === cid); if (c) setMover({ caso: c, tab: id }); },
    } : {};
    const tabBtn = (id, label, n, tone) => h("button", { key: id, "data-crm-tab": id, onClick: () => cambiarVista(id), ...soltar(id), style: { cursor: "pointer", border: "none", background: sobre === id ? CH.azul.bg : "transparent", outline: sobre === id ? `2px dashed ${CH.azul.bd}` : "none", borderRadius: sobre === id ? "8px 8px 0 0" : 0, fontFamily: "inherit", color: vista === id ? T.ink : T.inkSoft, fontWeight: vista === id ? 800 : 700, fontSize: "14px", padding: "10px 14px", borderBottom: `3px solid ${vista === id ? T.rust : "transparent"}`, marginBottom: "-2px", display: "flex", alignItems: "center", gap: "6px" } },
      label, n != null ? h(Chip, { c: tone || "gris" }, n) : null);

    return h("div", { "data-crm": "1", style: { fontFamily: F.body, color: T.ink, display: "flex", flexDirection: "column", gap: "16px" } },
      h("div", { style: { display: "flex", flexWrap: "wrap", gap: "12px", alignItems: "center" } },
        h(Buscador, { T, onCliente: (id) => setClienteId(id), onBC: (bc) => setNueva({ bc }), onCaso: (id) => setCasoId(id) }),
        h("button", { "data-crm-nueva": "1", onClick: () => setNueva({}), style: { ...btn(T, "p"), height: "46px", padding: "0 20px", fontSize: "15px" } }, "+ Nueva consulta")),
      h(CitasHoy, { T, recargar: casos }),
      h("div", { style: { display: "flex", flexWrap: "wrap", alignItems: "center", gap: "4px", borderBottom: `2px solid ${T.border}` } },
        tabBtn("metoca", me ? "Mis tareas" : "Pendientes", listas.metoca.length, nVencidos ? "rojo" : "azul"),
        tabBtn("espera", "Esperando al cliente", listas.espera.length, nRecordar ? "ambar" : "gris"),
        tabBtn("prov", "Esperando piezas / proveedor", listas.prov.length, nReclamar ? "ambar" : "gris"),
        tabBtn("standby", "⏸ Standby", listas.standby.length, "gris"),
        tabBtn("tablero", "Tablero", null),
        tabBtn("cerrados", "Cerrados", listas.cerrados.length, "gris"),
        tabBtn("descartados", "Descartados", listas.descartados.length, "gris"),
        tabBtn("todos", "Todos", null),
        h("div", { style: { marginLeft: "auto", display: "flex", gap: "8px", alignItems: "center", paddingBottom: "8px", flexWrap: "wrap" } },
          nVencidos ? h(Chip, { c: "rojo" }, `${nVencidos} tarea${nVencidos > 1 ? "s" : ""} vencida${nVencidos > 1 ? "s" : ""}`) : null,
          nRecordar ? h(Chip, { c: "ambar" }, `${nRecordar} para recordar al cliente`) : null,
          nReclamar ? h(Chip, { c: "ambar" }, `${nReclamar} para reclamar al proveedor`) : null,
          h("span", { title: errSync ? errSync.ultimo_error : "", style: { fontSize: "12px", color: errSync ? T.danger : T.inkFaint } }, errSync ? "⚠ Error al sincronizar con BC" : ultSync ? `BC sincronizado ${fFechaHora(ultSync)}` : ""),
          h("button", { "data-crm-sync": "1", onClick: syncAhora, disabled: sincronizando, title: "Traer ya los cambios de BC sin esperar a los 10 minutos", style: btn(T, "s") }, sincronizando ? "Actualizando…" : "↻ Actualizar desde BC"))),
      error ? h("div", { style: { color: T.danger, fontSize: "13px" } }, error) : null,
      cargando ? h("div", { style: { color: T.inkFaint, fontSize: "13px" } }, "Cargando…")
        : vista === "tablero" ? h(React.Fragment, null, h(AvisoOrden, { T, orden, setOrden, nombres: NOMBRES_CASOS }), h(Tablero, { T, casos: ordenar(abiertos, orden, ORDEN_CASOS), onOpen: setCasoId, onCliente: setClienteId }))
        : h(React.Fragment, null, h(AvisoOrden, { T, orden, setOrden, nombres: NOMBRES_CASOS }),
          vista === "todos" ? h("div", null, h(Seg, { T, opts: [["abiertos", "Abiertos"], ["garantias", "En Garantías"], ["todos", "Todos"]], value: filtroTodos, onChange: setFiltroTodos })) : null,
          vista === "espera" ? h(React.Fragment, null,
            [["cli", "Esperando al cliente", "Nadie espera respuesta del cliente."], ["cita", "Con cita dada", null]].map(([k, tit, vac]) => {
              const xs = listas.espera.filter((c) => pel(c) === k);
              if (!xs.length && !vac) return null;
              const frios = k === "cli" ? xs.filter((c) => { const pz = plazo(c); return pz && Date.now() - pz.desde > 7 * 864e5; }).length : 0;
              return h("div", { key: k, style: { display: "flex", flexDirection: "column", gap: "8px" } }, h("div", { style: { fontSize: "12px", letterSpacing: ".08em", textTransform: "uppercase", fontWeight: 800, color: T.inkSoft } }, `${tit} (${xs.length})`),
                frios ? h("div", { "data-crm-frios": "1", style: { fontSize: "12.5px", color: T.inkSoft } }, `${frios} llevan más de una semana sin responder. Si se han enfriado, arrástralos a «⏸ Standby» (o desde su ficha) para que no te agobien.`) : null,
                h(Lista, { T, F, citasCaso, casos: xs, bcServ, sugerencia, onOpen: setCasoId, onCliente: setClienteId, vacio: vac, arrastrable: true, orden, setOrden }));
            }))
          : h(Lista, { T, F, citasCaso, casos: listas[vista] || [], bcServ, sugerencia, onOpen: setCasoId, onCliente: setClienteId, arrastrable: true, orden, setOrden, vacio: vista === "metoca" ? "Nada te toca ahora. Todo al día." : vista === "standby" ? "No hay casos en standby. Para enfriar uno: arrástralo aquí o, en su ficha, «⏸ Pasar a standby…»." : vista === "cerrados" ? "Aún no hay casos terminados." : vista === "descartados" ? "No hay casos descartados." : vista === "prov" ? "No hay casos esperando piezas ni respuesta de proveedores." : "No hay casos." })),
      mover ? h(MoverDialog, { T, F, ...mover, onClose: () => setMover(null), onSaved: (c) => { actualizarCaso(c); setMover(null); } }) : null,
      casoAbierto ? h(CasoPanel, { T, F, caso: casoAbierto, bcServ, vinculados, sugerencia: sugerencia(casoAbierto), syncAhora, sincronizando, onRefresh: cargar, onClose: () => setCasoId(null), onSaved: actualizarCaso, onCliente: (id) => { setCasoId(null); setClienteId(id); } }) : null,
      clienteId ? h(ClientePanel, { T, F, id: clienteId, casos, bcServ, onClose: () => setClienteId(null), onCaso: (id) => { setClienteId(null); setCasoId(id); }, onNueva: (cliente) => { setClienteId(null); setNueva({ cliente }); }, onChanged: cargar }) : null,
      nueva ? h(NuevaConsulta, { T, F, inicial: nueva, onClose: () => setNueva(null), onCreated: (c, gid) => { setNueva(null); actualizarCaso(c); if (gid) abrirExpediente(gid); else setCasoId(c.id); } }) : null);
  }

  // ---------- buscador único (CRM + BC) ----------
  async function buscarClientes(q) {
    const s = qSafe(q); if (s.length < 2) return [];
    const dig = s.replace(/\D/g, "");
    const pat = `%${s}%`;
    const orCrm = [`nombre.ilike.${pat}`, `apellidos.ilike.${pat}`, `email.ilike.${pat}`, `nif.ilike.${pat}`, `bc_no.ilike.${pat}`];
    const orBc = [`nombre.ilike.${pat}`, `email.ilike.${pat}`, `nif.ilike.${pat}`, `no.ilike.${pat}`];
    if (dig.length >= 3 && /^[\d\s+().-]+$/.test(s)) { orCrm.push(`tels.ilike.%${dig}%`); orBc.push(`tels.ilike.%${dig}%`); }
    const [a, b] = await Promise.all([
      sb().from("crm_clientes").select("*").or(orCrm.join(",")).limit(10),
      sb().from("bc_clientes").select("no,nombre,telefono,movil,email,direccion,cp,ciudad,provincia,nif").or(orBc.join(",")).limit(12),
    ]);
    let crmRows = a.data || [], bcRows = b.data || [];
    const vehDe = {};
    const mat = normMat(s);
    let abiertos = [];
    // Parece matrícula o bastidor: busca el vehículo (fichas del cockpit y BC) y lo que hay abierto de él
    if (pareceVehiculo(s)) {
      const r = await buscarVehiculo(s);
      abiertos = r.abiertos;
      const vehDeCli = {};
      r.vehiculos.forEach((v) => { const t = [v.modelo, normMat(v.matricula) || null, v.bastidor ? "bastidor " + normMat(v.bastidor) : null].filter(Boolean).join(" · ");
        if (v.cliente_id) vehDeCli[v.cliente_id] = t; if (v.bc_no) vehDe[v.bc_no] = t; });
      const ids = Object.keys(vehDeCli).filter((id) => !crmRows.some((y) => y.id === id));
      const nos = [...new Set(r.vehiculos.map((v) => v.bc_no).filter(Boolean))];
      const [c2, b2] = await Promise.all([
        ids.length ? sb().from("crm_clientes").select("*").in("id", ids) : { data: [] },
        nos.length ? sb().from("bc_clientes").select("no,nombre,telefono,movil,email,direccion,cp,ciudad,provincia,nif").in("no", nos) : { data: [] }]);
      crmRows = [...crmRows, ...(c2.data || [])];
      bcRows = [...bcRows, ...(b2.data || []).filter((x) => !bcRows.some((y) => y.no === x.no))];
      crmRows.forEach((c) => { if (vehDeCli[c.id] && c.bc_no && !vehDe[c.bc_no]) vehDe[c.bc_no] = vehDeCli[c.id]; if (vehDeCli[c.id]) c.__veh = vehDeCli[c.id]; });
    }
    const crm = crmRows.map((c) => ({ k: "crm:" + c.id, tipo: "crm", c, veh: c.__veh || (c.bc_no && vehDe[c.bc_no]) }));
    const ya = new Set(crmRows.map((c) => c.bc_no).filter(Boolean));
    const bc = bcRows.filter((x) => !ya.has(x.no)).map((x) => ({ k: "bc:" + x.no, tipo: "bc", bc: x, veh: vehDe[x.no] }));
    const out = [...crm, ...bc]; out.abiertos = abiertos;
    return out;
  }
  // ---- Vehículo ya abierto (para no cargar dos veces la misma consulta)
  // Matrícula (letras y números) o trozo de bastidor (a veces solo los últimos números)
  const pareceVehiculo = (s) => { const m = normMat(s); return m.length >= 4 && /\d/.test(m) && (/[A-Z]/.test(m) || m.length >= 5); };
  async function buscarVehiculo(q) {
    try { const r = await sb().rpc("buscar_vehiculo", { q }); if (r.error) throw r.error; return { vehiculos: (r.data && r.data.vehiculos) || [], abiertos: (r.data && r.data.abiertos) || [] }; }
    catch (e) { return { vehiculos: [], abiertos: [] }; }
  }
  const FIN_CASO = ["retirado", "concluido", "recibida_cliente", "rechazado", "sin_respuesta", "cerrado", "descartado", "en_garantias"];
  async function abiertosDeCliente(clienteId) {
    const [a, b] = await Promise.all([
      sb().from("crm_casos").select("id,estado,cliente_id,vehiculo,vehiculos_extra,created_at,created_by,consulta").eq("cliente_id", clienteId).eq("archivado", false).not("estado", "in", `(${FIN_CASO.join(",")})`).limit(20),
      sb().from("garantias").select("id,numero,estado,cliente_id,vehiculo,created_at,created_by").eq("cliente_id", clienteId).eq("archivado", false).not("estado", "in", "(cerrada,descartada)").limit(20)]);
    return [...(a.data || []).map((k) => ({ kind: "caso", id: k.id, estado: k.estado, cliente_id: k.cliente_id, vehiculo: vehsCaso(k), created_at: k.created_at, created_by: k.created_by })),
      ...(b.data || []).map((g) => ({ kind: "garantia", id: g.id, ref: g.numero, estado: g.estado, cliente_id: g.cliente_id, vehiculo: [g.vehiculo && g.vehiculo.modelo, g.vehiculo && normMat(g.vehiculo.matricula)].filter(Boolean).join(" · "), created_at: g.created_at, created_by: g.created_by }))];
  }
  const estadoDe = (x) => { try {
    if (x.kind === "caso") return est(x.estado).l;
    if (x.kind === "garantia") return ((window.AcllarGarantias && window.AcllarGarantias._test.EST[x.estado]) || { l: x.estado }).l;
    return ((window.AcllarMontajes && window.AcllarMontajes._test.EST[x.estado]) || { l: x.estado }).l; } catch (e) { return x.estado; } };
  const abrirAbierto = (x) => (x.kind === "caso" ? irA("clientes", { acllar_crm_abrir_caso: x.id }) : x.kind === "garantia" ? irA("garantias", { acllar_garantia_abrir: x.id }) : irA(/^VO-/.test(String(x.numero || x.ref || "")) ? "ocasion" : "montajes", { acllar_montaje_abrir: x.id }));
  // ---- Envío de piezas al cliente (sin cita): agencia, nº de seguimiento y dirección. Lo usan Casos y Garantías.
  const AGENCIAS = ["SEUR", "MRW", "Correos Express", "Correos", "GLS", "Nacex", "DHL", "Otra"];
  const dirCliente = (c) => { if (!c) return ""; const l2 = [c.cp, c.ciudad].filter(Boolean).join(" "); return [[c.nombre, c.apellidos].filter(Boolean).join(" "), c.direccion, [l2, c.provincia && c.provincia !== c.ciudad ? `(${c.provincia})` : ""].filter(Boolean).join(" "), c.telefono ? "Tel. " + c.telefono : ""].filter(Boolean).join("\n"); };
  function EnvioBox({ T, cliente, inicial, cobro, onConfirm, onCancel, guardando }) {
    const ini = inicial || {};
    const [ag, setAg] = useState(ini.envio_agencia && !AGENCIAS.includes(ini.envio_agencia) ? "Otra" : ini.envio_agencia || "");
    const [otra, setOtra] = useState(ini.envio_agencia && !AGENCIAS.includes(ini.envio_agencia) ? ini.envio_agencia : "");
    const [seg, setSeg] = useState(ini.envio_seguimiento || ""); const [dir, setDir] = useState(ini.envio_direccion || dirCliente(cliente));
    const I = inp(T);
    return h("div", { "data-envio-box": "1", style: { background: T.bg, border: `1px solid ${T.border}`, borderRadius: "12px", padding: "12px", display: "flex", flexDirection: "column", gap: "10px" } },
      h("div", { style: { fontWeight: 800, fontSize: "14px" } }, "📦 Pieza enviada al cliente"),
      cobro ? h("div", { "data-envio-cobro": "1", style: { fontSize: "12.5px", background: CH.ambar.bg, border: `1px solid ${CH.ambar.bd}`, color: CH.ambar.fg, borderRadius: "8px", padding: "6px 10px" } }, "Recuerda: envíala solo si ya está cobrada.") : null,
      h("div", { style: { display: "grid", gridTemplateColumns: "1fr 1.3fr", gap: "8px" } },
        h(Field, { T, label: "Agencia (opcional)" }, h("select", { "aria-label": "Agencia", value: ag, onChange: (e) => setAg(e.target.value), style: I }, h("option", { value: "" }, "—"), AGENCIAS.map((a) => h("option", { key: a, value: a }, a)))),
        h(Field, { T, label: "Nº de seguimiento (opcional)" }, h("input", { "aria-label": "Nº de seguimiento", value: seg, onChange: (e) => setSeg(e.target.value), style: { ...I, fontFamily: "'JetBrains Mono', monospace" } }))),
      ag === "Otra" ? h(Field, { T, label: "¿Qué agencia?" }, h("input", { "aria-label": "Otra agencia", value: otra, onChange: (e) => setOtra(e.target.value), style: I })) : null,
      h(Field, { T, label: "Dirección de envío (sale de la ficha del cliente; cámbiala si es otra)" }, h("textarea", { rows: 4, "aria-label": "Dirección de envío", value: dir, onChange: (e) => setDir(e.target.value), style: { ...I, resize: "vertical" } })),
      h("div", { style: { display: "flex", gap: "8px", flexWrap: "wrap" } },
        h("button", { "data-envio-ok": "1", disabled: guardando, onClick: () => onConfirm({ envio_agencia: (ag === "Otra" ? otra.trim() : ag) || null, envio_seguimiento: seg.trim() || null, envio_direccion: dir.trim() || null, enviado_at: new Date().toISOString() }), style: btn(T, "p") }, "Marcar como enviada"),
        h("button", { type: "button", onClick: () => { try { navigator.clipboard.writeText(dir); } catch (e) {} }, style: btn(T, "s") }, "Copiar dirección"),
        h("button", { onClick: onCancel, style: btn(T) }, "Cancelar")));
  }
  const msgEnvio = (nombre, que, x) => `Hola ${String(nombre || "").trim().split(/\s+/)[0] || ""}, te hemos enviado ${que}${x.envio_agencia ? " por " + x.envio_agencia : ""}.` +
    (x.envio_seguimiento ? ` Nº de seguimiento: ${x.envio_seguimiento}.` : "") + (x.envio_direccion ? `\n\nDirección de entrega:\n${x.envio_direccion}` : "") + "\n\nCualquier duda, dinos. Taller AC·LLAR.";
  // Datos del envío + avisar al cliente por WhatsApp o email (queda en la bitácora con el texto)
  function EnvioInfo({ T, x, cliente, que, onAnotar, onEditar }) {
    if (!x.enviado_at) return null;
    const texto = msgEnvio(cliente && cliente.nombre, que, x);
    const abrir = async (canal) => {
      if (canal === "wa") { const tel = telWa(telMovil(cliente)); if (!tel) { alert("El cliente no tiene teléfono en su ficha."); return; } window.open(`https://wa.me/${tel}?text=${encodeURIComponent(texto)}`, "_blank", "noopener"); }
      else { if (!cliente || !cliente.email) { alert("El cliente no tiene email en su ficha."); return; } window.open(`mailto:${cliente.email}?subject=${encodeURIComponent("Te hemos enviado tu pieza · AC·LLAR")}&body=${encodeURIComponent(texto)}`, "_blank"); }
      onAnotar && (await onAnotar(`Le avisé del envío por ${canal === "wa" ? "WhatsApp" : "email"}:\n${texto}`));
    };
    return h("div", { "data-envio-info": "1", style: { background: CH.azul.bg, border: `1px solid ${CH.azul.bd}`, borderRadius: "10px", padding: "10px 12px", fontSize: "13px", display: "flex", flexDirection: "column", gap: "6px" } },
      h("div", null, h("b", null, `📦 Enviada el ${fFecha(x.enviado_at)}`), x.envio_agencia ? ` · ${x.envio_agencia}` : "", x.envio_seguimiento ? h(React.Fragment, null, " · nº ", h("b", { style: { fontFamily: "'JetBrains Mono', monospace" } }, x.envio_seguimiento)) : ""),
      x.envio_direccion ? h("div", { style: { whiteSpace: "pre-wrap", color: T.inkSoft } }, x.envio_direccion) : null,
      h("div", { style: { display: "flex", gap: "6px", flexWrap: "wrap" } },
        h("button", { "data-envio-wa": "1", onClick: () => abrir("wa"), style: btn(T, "wa") }, "💬 Avisar por WhatsApp"), h("button", { "data-envio-email": "1", onClick: () => abrir("email"), style: btn(T) }, "✉ Avisar por email"),
        onEditar ? h("button", { onClick: onEditar, style: { ...btn(T, "s"), color: T.inkSoft } }, "Corregir datos del envío") : null));
  }
  // ---- Vincular a mano una oferta o un pedido de servicio pegando su nº (p. ej. hecha a nombre de CLIENTES VARIOS)
  function VincularDocBC({ T, caso, guardar, guardando, onCaso }) {
    const [txt, setTxt] = useState(""); const [info, setInfo] = useState(null); const [busy, setBusy] = useState(false);
    const I = inp(T);
    const comprobar = async () => {
      const no = norm(txt).replace(/\s+/g, ""); if (!no) return; setBusy(true); setInfo(null);
      try {
        const [r, o] = await Promise.all([
          sb().from("bc_servicio").select("*").ilike("no", no).limit(2),
          sb().from("crm_casos").select("id,estado,cliente:crm_clientes(nombre,apellidos)").or(`oferta_bc.eq.${no},pedido_bc.eq.${no}`).limit(5)]);
        const doc = (r.data || [])[0] || null; const tipo = doc ? doc.tipo : /^P/i.test(no) ? "pedido" : "oferta";
        const ex = await sb().from("crm_casos").select("id,estado,cliente:crm_clientes(nombre,apellidos)").contains("docs_extra", [{ [tipo]: doc ? doc.no : no }]).limit(5);
        const otros = [...(o.data || []), ...((ex && ex.data) || [])].filter((x, i, a) => x.id !== caso.id && a.findIndex((y) => y.id === x.id) === i);
        const aqui = claveDocs(caso).includes(tipo + ":" + norm(doc ? doc.no : no));
        setInfo({ no: doc ? doc.no : no, doc, tipo, otros, aqui });
      } catch (e) { setInfo({ no, doc: null, tipo: /^P/i.test(no) ? "pedido" : "oferta", otros: [] }); }
      setBusy(false);
    };
    const vincular = async () => {
      const p = info.tipo === "pedido" ? { pedido_bc: info.no } : { oferta_bc: info.no };
      if (info.tipo === "oferta" && caso.estado === "presupuesto_por_hacer") p.estado = "presupuesto_hecho";
      const titular = info.doc && info.doc.cliente_nombre ? ` (en BC a nombre de ${info.doc.cliente_nombre})` : "";
      if (await guardar(p, `${info.tipo === "pedido" ? "Pedido" : "Oferta"} ${info.no} vinculado a mano${titular}.` + (p.estado ? " Estado: Presupuesto hecho." : ""))) { setTxt(""); setInfo(null); }
    };
    const yaTiene = info && (info.tipo === "pedido" ? caso.pedido_bc : caso.oferta_bc);
    const anadir = async () => { // otro documento del mismo caso (p. ej. una oferta por vehículo): se cobra todo junto
      const titular = info.doc && info.doc.cliente_nombre ? ` (en BC a nombre de ${info.doc.cliente_nombre})` : "";
      if (await guardar({ docs_extra: [...docsExtra(caso), { [info.tipo]: info.no }] }, `${info.tipo === "pedido" ? "Pedido" : "Oferta"} ${info.no} añadido al caso como otro documento${titular}. Se cobra todo junto.`)) { setTxt(""); setInfo(null); }
    };
    return h("div", { "data-crm-vincular-manual": "1", style: { borderTop: `1px solid ${T.border}`, marginTop: "8px", paddingTop: "8px", display: "flex", flexDirection: "column", gap: "6px" } },
      h("div", { style: { fontSize: "12px", color: T.inkSoft } }, "¿La oferta o el pedido está a nombre de otro cliente en BC (p. ej. CLIENTES VARIOS)? Pega su nº:"),
      h("div", { style: { display: "flex", gap: "6px" } },
        h("input", { value: txt, onChange: (e) => { setTxt(e.target.value); setInfo(null); }, onKeyDown: (e) => { if (e.key === "Enter") comprobar(); }, "aria-label": "Nº de oferta o pedido de BC", placeholder: "p. ej. OFSER26-0215",
          style: { ...I, flex: 1, padding: "6px 8px", fontFamily: "'JetBrains Mono', monospace", fontSize: "13px" } }),
        h("button", { "data-crm-vincular-buscar": "1", onClick: comprobar, disabled: busy || !txt.trim(), style: btn(T, "s") }, busy ? "Buscando…" : "Buscar en BC")),
      info ? h("div", { "data-crm-vincular-info": "1", style: { background: info.doc ? CH.azul.bg : CH.ambar.bg, border: `1px solid ${info.doc ? CH.azul.bd : CH.ambar.bd}`, borderRadius: "10px", padding: "8px 10px", fontSize: "13px", display: "flex", flexDirection: "column", gap: "6px" } },
        info.doc ? h("div", null, h("b", null, `${info.tipo === "pedido" ? "Pedido" : "Oferta"} ${info.doc.no}`), ` · a nombre de `, h("b", null, info.doc.cliente_nombre || info.doc.cliente_no || "—"), ` · ${eur(info.doc.importe_iva)} IVA incl.`, info.doc.activo === false ? " · ya no está abierta en BC" : "")
          : h("div", null, `No encuentro ${info.no} en BC. Si la acabas de crear, pulsa “Actualizar desde BC” arriba y vuelve a buscar. Puedes vincularla igualmente como ${info.tipo}.`),
        info.otros.length ? h("div", { style: { color: CH.rojo.fg } }, "⚠ Ya está vinculada a otro caso: ", info.otros.map((x) => h("span", { key: x.id, role: "link", className: "acl-link", onClick: () => onCaso && onCaso(x.id), style: { marginRight: "8px" } }, nombreCli(x.cliente) || "caso"))) : null,
        info.aqui ? h("div", { style: { color: T.ok, fontWeight: 700 } }, "Ya está en este caso.")
          : yaTiene || (info.tipo === "oferta" && caso.pedido_bc) ? h(React.Fragment, null,
            h("div", { style: { color: T.inkSoft } }, `Este caso ya tiene ${yaTiene ? (info.tipo === "pedido" ? "el pedido " : "la oferta ") + yaTiene : "documento de BC"}. Puedes añadirlo como otro documento (p. ej. otro vehículo): se suma y se cobra todo junto.`),
            h("div", { style: { display: "flex", gap: "6px", flexWrap: "wrap" } },
              h("button", { "data-crm-vincular-anadir": "1", onClick: anadir, disabled: guardando, style: btn(T, "p") }, `+ Añadir al caso como otro documento`),
              yaTiene ? h("button", { "data-crm-vincular-ok": "1", onClick: vincular, disabled: guardando, style: btn(T, "s") }, `Sustituir ${yaTiene}`)
                : h("button", { "data-crm-vincular-ok": "1", onClick: vincular, disabled: guardando, style: btn(T, "s") }, `Vincular como ${info.tipo === "pedido" ? "el pedido" : "la oferta"} principal`)))
          : h("div", null, h("button", { "data-crm-vincular-ok": "1", onClick: vincular, disabled: guardando, style: btn(T, "p") }, `Vincular ${info.tipo === "pedido" ? "este pedido" : "esta oferta"} al caso`))) : null);
  }
  // ---- Botón "Actualizar desde BC": trae ya los cambios de BC (clientes, vehículos, ofertas y pedidos) sin esperar a los 10 minutos
  function BotonSyncBC({ T, onDone, texto, small }) {
    const [st, setSt] = useState(""); // "" | "trab" | "ok" | "err"
    const ir = async (e) => { if (e) { e.preventDefault(); e.stopPropagation(); } setSt("trab");
      try { const r = await enviarABC(null, false, "sync"); if (r && r.error) throw new Error(r.error); setSt("ok"); } catch (x) { setSt("err"); }
      try { onDone && (await onDone()); } catch (x) {} };
    return h("button", { type: "button", "data-sync-bc": "1", onClick: ir, disabled: st === "trab", title: "Traer ya de Business Central los clientes y vehículos nuevos o cambiados, sin esperar a los 10 minutos",
      style: { ...btn(T, "s"), fontSize: small ? "12px" : "13px", padding: small ? "3px 9px" : undefined, color: st === "err" ? T.danger : st === "ok" ? T.ok : undefined } },
      st === "trab" ? "Actualizando desde BC…" : st === "ok" ? "✓ Actualizado desde BC" : st === "err" ? "No se pudo actualizar: reintentar" : texto || "↻ Actualizar desde BC");
  }
  // ---- Citas de hoy y de mañana (casos y garantías). De momento las citas se siguen apuntando también en Calendar.
  const DIAS = ["domingo", "lunes", "martes", "miércoles", "jueves", "viernes", "sábado"];
  function CitasHoy({ T, recargar }) {
    const [xs, setXs] = useState([]);
    const cargar = async () => {
      const ini = new Date(); ini.setHours(0, 0, 0, 0); const fin = new Date(ini.getTime() + 2 * 864e5);
      try {
        // Las citas salen del calendario (todas las programadas de hoy y mañana, tengan o no caso)
        const r = await sb().from("citas").select("id,inicio,todo_dia,tipo,titulo,mecanico,mecanicos,vehiculo,cliente_id,caso_id,garantia_id,estado").eq("estado", "programada").gte("inicio", ini.toISOString()).lt("inicio", fin.toISOString()).order("inicio").limit(100);
        const cs = (r.data || []).filter((c) => c.tipo !== "bloqueo");
        const ids = (k) => [...new Set(cs.map((c) => c[k]).filter(Boolean))];
        const [cl, ga, ca] = await Promise.all([
          ids("cliente_id").length ? sb().from("crm_clientes").select("id,nombre,apellidos").in("id", ids("cliente_id")) : { data: [] },
          ids("garantia_id").length ? sb().from("garantias").select("id,numero").in("id", ids("garantia_id")) : { data: [] },
          ids("caso_id").length ? sb().from("crm_casos").select("id,tipo").in("id", ids("caso_id")) : { data: [] }]);
        const M = (q) => Object.fromEntries((q.data || []).map((x) => [x.id, x])); const C = M(cl), G = M(ga), K = M(ca);
        setXs(cs.map((c) => ({ kind: c.garantia_id ? "garantia" : c.caso_id ? "caso" : "cita", id: c.garantia_id || c.caso_id || c.id, cita: c, at: c.inicio, mec: (c.mecanicos && c.mecanicos.length ? c.mecanicos.join(" y ") : c.mecanico),
          quien: C[c.cliente_id] ? nombreCli(C[c.cliente_id]) : c.titulo || "Cita", veh: c.vehiculo ? vehTxt(c.vehiculo) : "",
          que: G[c.garantia_id] ? `Garantía ${G[c.garantia_id].numero}` : K[c.caso_id] ? lblTipos(K[c.caso_id].tipo) : "Cita" })));
      } catch (e) {}
    };
    useEffect(() => { cargar(); }, [recargar]); // se recarga a la vez que la lista (cada minuto y al cambiar algo)
    const hoy = new Date(), man = new Date(Date.now() + 864e5);
    const deHoy = xs.filter((x) => mismoDia(new Date(x.at), hoy)), deMan = xs.filter((x) => mismoDia(new Date(x.at), man));
    if (!deHoy.length && !deMan.length) return null;
    const hora = (x) => { const d = new Date(x.at); return `${pad(d.getHours())}:${pad(d.getMinutes())}`; };
    const item = (x, grande) => { const pasada = new Date(x.at) < new Date(Date.now() - 3600e3);
      return h("button", { key: "c" + x.cita.id, "data-cita": x.id, onClick: () => (x.kind === "cita" ? verCal(x.at) : abrirAbierto(x)), title: x.mec ? `Abrir · ${x.mec}` : "Abrir · sin mecánico",
        style: { ...btn(T, "s"), background: T.surface, fontSize: grande ? "13px" : "12px", opacity: pasada ? 0.6 : 1, display: "inline-flex", gap: "6px", alignItems: "center" } },
        h("span", { style: { width: "9px", height: "9px", borderRadius: "50%", background: colorMec(x.mec), flex: "0 0 auto" } }),
        h("b", { style: { fontFamily: "'JetBrains Mono', monospace" } }, x.cita.todo_dia ? "día" : hora(x)), `${x.quien}${x.veh ? " · " + x.veh : ""} · ${x.que}${x.mec ? " · " + x.mec : ""}`); };
    return h("div", { "data-citas-hoy": "1", style: { background: deHoy.length ? CH.verde.bg : T.bg, border: `1px solid ${deHoy.length ? CH.verde.bd : T.border}`, borderRadius: "12px", padding: "10px 12px", display: "flex", flexDirection: "column", gap: "6px" } },
      h("div", { style: { display: "flex", flexWrap: "wrap", gap: "8px", alignItems: "center", fontSize: "13.5px" } },
        h("b", { style: { color: deHoy.length ? CH.verde.fg : T.inkSoft } }, deHoy.length ? `📅 Hoy, ${DIAS[hoy.getDay()]} ${pad(hoy.getDate())}/${pad(hoy.getMonth() + 1)}: ${deHoy.length} cita${deHoy.length > 1 ? "s" : ""}` : "📅 Hoy no hay citas"),
        deHoy.map((x) => item(x, true))),
      deMan.length ? h("div", { "data-citas-manana": "1", style: { display: "flex", flexWrap: "wrap", gap: "6px", alignItems: "center", fontSize: "12.5px", color: T.inkSoft } },
        h("span", { style: { fontWeight: 700 } }, `Mañana (${DIAS[man.getDay()]}): ${deMan.length}`), deMan.map((x) => item(x, false))) : null);
  }
  function YaAbiertos({ T, items, titulo, onOpen }) {
    const xs = []; (items || []).forEach((x) => { if (!xs.some((y) => y.id === x.id)) xs.push(x); });
    if (!xs.length) return null;
    return h("div", { "data-ya-abiertos": "1", style: { background: CH.ambar.bg, border: `1px solid ${CH.ambar.bd}`, borderRadius: "10px", padding: "8px 10px", display: "flex", flexDirection: "column", gap: "6px" } },
      h("div", { style: { fontSize: "12.5px", fontWeight: 800, color: CH.ambar.fg } }, titulo || "⚠ Ya hay algo abierto de este vehículo"),
      xs.map((x) => h("div", { key: x.id, "data-abierto": x.id, style: { display: "flex", justifyContent: "space-between", alignItems: "center", gap: "8px", fontSize: "13px", background: T.surface, borderRadius: "8px", padding: "6px 8px" } },
        h("span", null, h("b", null, x.kind === "caso" ? "Caso" : x.kind === "garantia" ? `Garantía ${x.ref || ""}` : `Vehículo nuevo ${x.ref || ""}`), " · ", estadoDe(x), " · ", x.cliente || "", x.vehiculo ? " · " + x.vehiculo : "",
          h("div", { style: { fontSize: "12px", color: T.inkSoft } }, `Cargado por ${quien(x.created_by)} el ${fFecha(x.created_at)}`)),
        h("button", { type: "button", onMouseDown: (e) => e.preventDefault(), onClick: () => (onOpen ? onOpen(x) : abrirAbierto(x)), style: { ...btn(T, "s"), whiteSpace: "nowrap" } }, "Abrir →"))));
  }
  const ResultadoCliente = ({ T, r, onPick, cta }) => {
    const nom = r.tipo === "crm" ? nombreCli(r.c) : r.bc.nombre;
    const tel = telsDe(r.tipo === "crm" ? r.c : r.bc).join(" · ");
    const ciu = r.tipo === "crm" ? r.c.ciudad : r.bc.ciudad;
    const no = r.tipo === "crm" ? r.c.bc_no : r.bc.no;
    return h("button", { type: "button", onClick: () => onPick(r), style: { display: "flex", width: "100%", justifyContent: "space-between", alignItems: "center", gap: "10px", padding: "9px 12px", border: "none", borderTop: `1px solid ${T.border}`, background: T.surface, cursor: "pointer", textAlign: "left", fontFamily: "inherit", color: T.ink } },
      h("span", null, h("b", null, nom || "(sin nombre)"), " ", no ? h("span", { style: { fontFamily: "'JetBrains Mono', monospace", fontSize: "12px", color: T.inkSoft } }, no) : h(Chip, { c: "ambar" }, "sin alta en BC"),
        h("div", { style: { fontSize: "12px", color: T.inkSoft } }, [tel, ciu].filter(Boolean).join(" · ") || "—"),
        r.veh ? h("div", { style: { fontSize: "12px", color: T.rust, fontWeight: 700 } }, "Vehículo: " + r.veh) : null),
      h("span", { style: { fontSize: "12px", fontWeight: 800, color: T.rust, whiteSpace: "nowrap" } }, cta));
  };
  function Buscador({ T, onCliente, onBC, onCaso }) {
    const [q, setQ] = useState(""); const [res, setRes] = useState([]); const [abierto, setAbierto] = useState(false);
    const abrirX = (x) => { setAbierto(false); setQ(""); if (x.kind === "caso" && onCaso) onCaso(x.id); else abrirAbierto(x); };
    const t = useRef(null);
    useEffect(() => { clearTimeout(t.current); if (qSafe(q).length < 2) { setRes([]); return; } t.current = setTimeout(async () => { try { setRes(await buscarClientes(q)); setAbierto(true); } catch (e) {} }, 300); }, [q]);
    return h("div", { style: { position: "relative", flex: "1 1 420px" } },
      h("input", { type: "search", "data-crm-buscar": "1", "aria-label": "Buscar cliente", value: q, onChange: (e) => setQ(e.target.value), onFocus: () => setAbierto(true), onBlur: () => setTimeout(() => setAbierto(false), 200),
        placeholder: "Buscar por cliente, teléfono, email, NIF, nº de BC, matrícula o bastidor", style: { ...inp(T), height: "46px", borderRadius: "12px", paddingLeft: "14px" } }),
      abierto && (res.length || (res.abiertos || []).length) ? h("div", { "data-crm-buscar-res": "1", style: { position: "absolute", top: "50px", left: 0, right: 0, zIndex: 60, background: T.surface, border: `1px solid ${T.border}`, borderRadius: "12px", boxShadow: "0 12px 30px rgba(0,0,0,.14)", overflow: "hidden", maxHeight: "460px", overflowY: "auto" } },
        (res.abiertos || []).length ? h("div", { style: { padding: "8px" } }, h(YaAbiertos, { T, items: res.abiertos, titulo: "⚠ Abierto con este vehículo: revísalo antes de cargar otra consulta", onOpen: abrirX })) : null,
        res.map((r) => h(ResultadoCliente, { key: r.k, T, r, cta: r.tipo === "crm" ? "Abrir ficha" : "Nueva consulta", onPick: (x) => { setAbierto(false); setQ(""); x.tipo === "crm" ? onCliente(x.c.id) : onBC(x.bc); } })))
        : abierto && qSafe(q).length >= 2 ? h("div", { style: { position: "absolute", top: "50px", left: 0, right: 0, zIndex: 60, background: T.surface, border: `1px solid ${T.border}`, borderRadius: "12px", padding: "12px", fontSize: "13px", color: T.inkSoft } }, "Sin coincidencias. Usa “+ Nueva consulta” para darlo de alta.") : null);
  }


  // Clave: 2-3 palabras para reconocer el caso en la tabla. Se edita en la propia celda (clic → escribir → Enter).
  function CeldaClave({ T, valor, tabla, id }) {
    const [v, setV] = useState(valor || ""); const [ed, setEd] = useState(false); const [err, setErr] = useState(false);
    useEffect(() => { if (!ed) setV(valor || ""); }, [valor]);
    const guardarClave = async () => {
      setEd(false); const nv = String(v || "").trim().slice(0, 40) || null;
      if ((nv || "") === (valor || "")) { setV(valor || ""); return; }
      const { error } = await sb().from(tabla).update({ clave: nv }).eq("id", id);
      if (error) { setErr(true); setV(valor || ""); } else { setErr(false); setV(nv || ""); }
    };
    const stop = (e) => e.stopPropagation();
    if (ed) return h("input", { autoFocus: true, value: v, maxLength: 40, placeholder: "2-3 palabras", onClick: stop, onMouseDown: stop, onChange: (e) => setV(e.target.value),
      onKeyDown: (e) => { e.stopPropagation(); if (e.key === "Enter") e.currentTarget.blur(); if (e.key === "Escape") { setV(valor || ""); setEd(false); } }, onBlur: guardarClave,
      style: { width: "100%", minWidth: "120px", boxSizing: "border-box", padding: "5px 8px", fontSize: "13px", fontFamily: "inherit", border: `1px solid ${T.rust}`, borderRadius: "8px", background: T.bg, color: T.ink } });
    return h("button", { "data-clave": id, title: err ? "No se pudo guardar" : "Clic para escribir la clave", onClick: (e) => { e.stopPropagation(); setEd(true); },
      style: { border: "none", background: "transparent", padding: 0, cursor: "text", textAlign: "left", fontFamily: "inherit", fontSize: "13.5px", fontWeight: v ? 800 : 400, color: err ? T.danger : v ? T.ink : T.inkFaint, textTransform: v ? "uppercase" : "none", letterSpacing: v ? ".02em" : 0 } }, v || "— añadir");
  }

  // ---------- lista ----------
  // ---------- ordenar listas por columna (clic: ▲, otro clic: ▼, tercero: orden normal). Se guarda en este navegador.
  const cmpTxt = (a, b) => String(a || "").localeCompare(String(b || ""), "es", { sensitivity: "base", numeric: true });
  const sigOrden = (o, k) => (!o || o.k !== k ? { k, d: 1 } : o.d === 1 ? { k, d: -1 } : null);
  const ordenar = (xs, o, fns) => (!o || !fns[o.k] ? xs : xs.slice().sort((a, b) => o.d * fns[o.k](a, b)));
  function useOrden(clave) {
    const [o, setO] = useState(() => { try { return JSON.parse(localStorage.getItem(clave) || "null"); } catch (e) { return null; } });
    return [o, (x) => { setO(x); try { if (x) localStorage.setItem(clave, JSON.stringify(x)); else localStorage.removeItem(clave); } catch (e) {} }];
  }
  function ThOrd({ T, th, label, k, orden, setOrden }) {
    if (!k || !setOrden) return h("th", { style: th }, label);
    const on = orden && orden.k === k;
    return h("th", { "data-orden": k, onClick: () => setOrden(sigOrden(orden, k)), title: "Clic para ordenar · otro clic invierte · un tercero vuelve al orden normal",
      style: { ...th, cursor: "pointer", userSelect: "none", whiteSpace: "nowrap", color: on ? T.ink : th.color } }, label, " ", h("span", { style: { opacity: on ? 1 : 0.35 } }, on ? (orden.d === 1 ? "▲" : "▼") : "↕"));
  }
  function AvisoOrden({ T, orden, setOrden, nombres }) {
    if (!orden || !nombres[orden.k]) return null;
    return h("div", { "data-orden-activo": orden.k, style: { display: "flex", gap: "8px", alignItems: "center", fontSize: "12.5px", color: T.inkSoft } },
      `Ordenado por ${nombres[orden.k][orden.d === 1 ? 0 : 1]}`, h("button", { "data-orden-quitar": "1", onClick: () => setOrden(null), style: { ...btn(T, "s"), fontSize: "12px", padding: "2px 8px" } }, "✕ Orden normal"));
  }
  const ESTADOS_ORDEN = Object.keys(E);
  const ORDEN_CASOS = {
    plazo: (a, b) => ordPlazo(a, b),
    entrada: (a, b) => cmpTxt(a.created_at, b.created_at),
    cliente: (a, b) => cmpTxt(nombreCli(a.cliente), nombreCli(b.cliente)),
    tipo: (a, b) => cmpTxt(lblTipos(a.tipo), lblTipos(b.tipo)),
    estado: (a, b) => ESTADOS_ORDEN.indexOf(a.estado) - ESTADOS_ORDEN.indexOf(b.estado),
    accion: (a, b) => cmpTxt((plazo(a) || {}).accion, (plazo(b) || {}).accion) || ordPlazo(a, b),
    cita: (a, b) => ((a.__cita ? a.__cita.ord : 1e16) - (b.__cita ? b.__cita.ord : 1e16)),
  };
  const NOMBRES_CASOS = { plazo: ["vencimiento (lo más urgente primero)", "vencimiento (lo menos urgente primero)"], entrada: ["antigüedad (lo más antiguo primero)", "antigüedad (lo más reciente primero)"],
    cliente: ["cliente (A-Z)", "cliente (Z-A)"], tipo: ["tipo de trabajo (A-Z)", "tipo de trabajo (Z-A)"], estado: ["estado (en el orden del recorrido)", "estado (al revés)"], cita: ["cita (la más próxima primero)", "cita (la más lejana primero)"], accion: ["próxima acción (A-Z)", "próxima acción (Z-A)"] };
  // Cita del caso para la lista: la próxima programada; si no hay, una pasada sin cerrar; si no, la última hecha.
  const DIA_CORTO = ["dom", "lun", "mar", "mié", "jue", "vie", "sáb"];
  const fCita = (x) => { const d = new Date(x.inicio), p = (n) => String(n).padStart(2, "0");
    return `${DIA_CORTO[d.getDay()]} ${p(d.getDate())}/${p(d.getMonth() + 1)}${d.getFullYear() !== new Date().getFullYear() ? "/" + String(d.getFullYear()).slice(2) : ""}${x.todo_dia ? "" : " · " + p(d.getHours()) + ":" + p(d.getMinutes())}`; };
  const citaDeCaso = (xs) => {
    if (!xs || !xs.length) return null;
    const hoy = new Date(); hoy.setHours(0, 0, 0, 0);
    const prox = xs.filter((x) => x.estado === "programada" && new Date(x.inicio) >= hoy);
    if (prox.length) return { tipo: "prox", c: prox[0], mas: prox.length - 1, ord: new Date(prox[0].inicio).getTime() };
    const sinCerrar = xs.filter((x) => x.estado === "programada");
    if (sinCerrar.length) { const c = sinCerrar[sinCerrar.length - 1]; return { tipo: "sin_cerrar", c, mas: 0, ord: new Date(c.inicio).getTime() }; }
    const c = xs[xs.length - 1]; return { tipo: "hecha", c, mas: 0, ord: 9e15 - new Date(c.inicio).getTime() };
  };
  function Lista({ T, casos: casos0, bcServ, sugerencia, onOpen, onCliente, vacio, arrastrable, orden, setOrden, citasCaso = {} }) {
    const casos = ordenar(casos0.map((c) => ({ ...c, __cita: citaDeCaso(citasCaso[c.id]) })), orden, ORDEN_CASOS);
    if (!casos.length) return h("div", { style: { background: T.surface, border: `1px solid ${T.border}`, borderRadius: "14px", padding: "28px", textAlign: "center", color: T.inkSoft, fontSize: "14px" } }, vacio);
    const th = { fontSize: "11px", letterSpacing: ".08em", textTransform: "uppercase", color: T.inkSoft, fontWeight: 700, padding: "10px 12px", textAlign: "left", borderBottom: `1.5px solid ${T.border}` };
    const td = { padding: "11px 12px", borderBottom: `1px solid ${T.border}`, verticalAlign: "top", fontSize: "13.5px" };
    return h("div", { style: { background: T.surface, border: `1px solid ${T.border}`, borderRadius: "14px", overflowX: "auto" } },
      h("table", { style: { width: "100%", borderCollapse: "collapse", minWidth: "1040px" } },
        h("thead", null, h("tr", null, [["Plazo", "plazo"], ["Entrada", "entrada"], ["Cliente · vehículo", "cliente"], ["Clave"], ["Tipo", "tipo"], ["Estado", "estado"], ["Cita", "cita"], ["Próxima acción", "accion"], ["Business Central"]].map(([x, k]) => h(ThOrd, { key: x, T, th, label: x, k, orden, setOrden })))),
        h("tbody", null, casos.map((c) => {
          const pz = plazo(c), v = chipPlazo(pz), s = est(c.estado);
          const doc = docBC(bcServ, c);
          return h("tr", { key: c.id, "data-crm-caso": c.id, className: "acl-fila" + (esNueva(c) ? " acl-es-nueva" : ""), onClick: () => onOpen(c.id), draggable: !!(arrastrable && !s.gar), title: arrastrable && !s.gar ? "Clic para abrir · arrastra a otra pestaña para moverlo" : undefined,
            onDragStart: (e) => { e.dataTransfer.setData("text/caso", c.id); e.dataTransfer.effectAllowed = "move"; }, style: { cursor: "pointer", background: v && v.c === "rojo" ? "rgba(220,38,38,.04)" : "transparent" } },
            h("td", { style: { ...td, whiteSpace: "nowrap" } }, h(ChipNueva, { x: c }), esNueva(c) ? h("br") : null, v ? h(Chip, { c: v.c }, v.t) : s.fin && (c.cerrado_at || c.estado_at) ? h("span", { style: { color: T.inkSoft, fontSize: "12.5px" } }, fFecha(c.cerrado_at || c.estado_at)) : h("span", { style: { color: T.inkFaint } }, "—")),
            h("td", { style: { ...td, whiteSpace: "nowrap", color: T.inkSoft, fontSize: "12.5px" } }, fFecha(c.created_at)),
            h("td", { style: td }, h(NombreLink, { c: c.cliente, onCliente }), h(ChipCli, { c: c.cliente }), h("div", { style: { color: T.inkSoft, fontSize: "12.5px" } }, vehsCaso(c) || "—")),
            h("td", { style: { ...td, maxWidth: "200px" } }, h(CeldaClave, { T, valor: c.clave, tabla: "crm_casos", id: c.id })),
            h("td", { style: td }, lblTipos(c.tipo)),
            h("td", { style: td }, h(Chip, { c: s.c }, s.l), c.pagado_at ? h("span", { style: { marginLeft: "4px" } }, h(Chip, { c: "verde" }, c.sin_bc ? "💶 Cobrado sin BC" : "💶 Pagado")) : null, c.factura_bc ? h("span", { style: { marginLeft: "4px" } }, h(Chip, { c: "azul", title: `Factura de servicio ${c.factura_bc}` }, "🧾 Facturado")) : null, s.fin && c.motivo_cierre ? h("div", { style: { fontSize: "12px", color: T.inkSoft, marginTop: "4px", maxWidth: "240px" } }, c.motivo_cierre) : null),
            h("td", { "data-crm-lista-cita": c.__cita ? c.__cita.tipo : "no", style: { ...td, whiteSpace: "nowrap" } }, (() => { const k = c.__cita; if (!k) return h("span", { style: { color: T.inkFaint } }, "—");
              const ms = (Array.isArray(k.c.mecanicos) && k.c.mecanicos.length ? k.c.mecanicos : k.c.mecanico ? [k.c.mecanico] : []);
              if (k.tipo === "hecha") return h("span", { style: { color: T.inkSoft, fontSize: "12.5px" } }, "Hecha " + fCita(k.c));
              return h(React.Fragment, null, h("div", { style: { fontWeight: 700, color: k.tipo === "sin_cerrar" ? CH.ambar.fg : T.ink } }, fCita(k.c)),
                h("div", { style: { fontSize: "12px", color: ms.length ? T.inkSoft : CH.ambar.fg, fontWeight: ms.length ? 400 : 700 } }, k.tipo === "sin_cerrar" ? "pasada, sin cerrar" : ms.length ? ms.join(" + ") : "Sin mecánico"),
                k.mas > 0 ? h("div", { style: { fontSize: "11.5px", color: T.inkSoft } }, `+${k.mas} cita${k.mas > 1 ? "s" : ""} más`) : null); })()),
            h("td", { style: td }, pz ? pz.accion : h("span", { style: { color: T.inkFaint } }, "—"), h("div", { style: { color: T.inkSoft, fontSize: "12px" } }, pz ? `${PELOTA[pz.pel]}${c.responsable && pz.pel === "nos" ? " · " + c.responsable : ""}` : "")),
            h("td", { style: td }, docsExtra(c).length ? h("div", { "data-crm-lista-docs": String(docsDeCaso(c).length) }, docsDeCaso(c).map((x, i) => h("div", { key: i, style: { fontFamily: "'JetBrains Mono', monospace", fontSize: "12px" } }, x.pedido || x.oferta || x.factura)),
                h("div", { style: { color: T.inkSoft, fontSize: "12px" } }, (() => { const xs = docsDeCaso(c).map((x) => impDoc(bcServ, x)); return `${xs.length} documentos · total ${xs.every((v) => v == null) ? "—" : eur(xs.reduce((a, v) => a + (v || 0), 0))}`; })()))
              : doc ? h(React.Fragment, null, h("span", { style: { fontFamily: "'JetBrains Mono', monospace", fontSize: "12px" } }, doc.no), h("div", { style: { color: T.inkSoft, fontSize: "12px" } }, `${doc.tipo === "oferta" ? "Oferta" : "Pedido"} · ${eur(doc.importe_iva)}`))
              : c.garantia_100 ? h("span", { style: { color: T.inkSoft, fontSize: "12.5px" } }, "100 % garantía") : h("span", { style: { color: T.inkFaint } }, "—"),
              sugerencia && sugerencia(c) ? h("div", { style: { marginTop: "4px" } }, h(Chip, { c: "azul" }, `${sugerencia(c).tipo === "oferta" ? "Oferta" : "Pedido"} en BC para vincular`)) : null));
        }))));
  }
  // Importe IVA incl. de un documento del caso según el espejo de BC (pedido si lo hay; si no, la oferta)
  const impDoc = (bcServ, x) => { const pe = x.pedido && bcServ.find((y) => y.tipo === "pedido" && norm(y.no) === norm(x.pedido)), of = x.oferta && bcServ.find((y) => y.tipo === "oferta" && norm(y.no) === norm(x.oferta)); const d = pe || of; return d && d.importe_iva != null ? Number(d.importe_iva) : null; };
  const docBC = (bcServ, c) => {
    const p = c.pedido_bc && bcServ.find((x) => x.tipo === "pedido" && norm(x.no) === norm(c.pedido_bc));
    const o = c.oferta_bc && bcServ.find((x) => x.tipo === "oferta" && norm(x.no) === norm(c.oferta_bc));
    return p || o || (c.pedido_bc ? { tipo: "pedido", no: c.pedido_bc } : c.oferta_bc ? { tipo: "oferta", no: c.oferta_bc } : null);
  };

  // ---------- tablero ----------
  function Tablero({ T, casos, onOpen, onCliente }) {
    return h("div", { style: { overflowX: "auto" } }, h("div", { style: { display: "grid", gridTemplateColumns: "repeat(5, minmax(180px, 1fr))", gap: "12px", minWidth: "920px" } },
      FASES.map(([f, nombre]) => {
        const xs = casos.filter((c) => est(c.estado).f === f);
        return h("section", { key: f, style: { background: T.bgAlt, borderRadius: "14px", padding: "10px", display: "flex", flexDirection: "column", gap: "8px", minHeight: "200px" } },
          h("div", { style: { display: "flex", justifyContent: "space-between", alignItems: "center", fontSize: "12px", letterSpacing: ".08em", textTransform: "uppercase", fontWeight: 800, color: T.inkSoft, padding: "4px 2px" } }, h("span", null, nombre), h(Chip, null, xs.length)),
          xs.map((c) => { const v = chipPlazo(plazo(c)), s = est(c.estado); return h("div", { key: c.id, "data-crm-card": c.id, role: "button", tabIndex: 0, className: "acl-tarjeta" + (esNueva(c) ? " acl-es-nueva" : ""), onClick: () => onOpen(c.id), onKeyDown: (e) => { if (e.key === "Enter") onOpen(c.id); }, draggable: true, title: "Clic para abrir · arrastra a una pestaña para moverlo", onDragStart: (e) => { e.dataTransfer.setData("text/caso", c.id); e.dataTransfer.effectAllowed = "move"; }, style: { textAlign: "left", cursor: "pointer", fontFamily: "inherit", color: T.ink, background: T.surface, border: `1px solid ${T.border}`, borderRadius: "12px", padding: "11px", display: "flex", flexDirection: "column", gap: "6px" } },
            esNueva(c) ? h("div", null, h(ChipNueva, { x: c, borde: 11 })) : null, h("span", null, h(NombreLink, { c: c.cliente, onCliente })), h("span", { style: { fontSize: "12px", color: T.inkSoft } }, [vehsCaso(c), lblTipos(c.tipo)].filter(Boolean).join(" · ")),
            h("span", null, h(Chip, { c: s.c }, s.l)), c.pagado_at ? h("span", null, h(Chip, { c: "verde" }, c.sin_bc ? "💶 Cobrado sin BC" : "💶 Pagado")) : null, c.factura_bc ? h("span", null, h(Chip, { c: "azul" }, "🧾 Facturado")) : null, v && v.c !== "gris" ? h("span", null, h(Chip, { c: v.c }, v.t)) : null); }));
      })));
  }

  // ---------- fotos del caso (bucket privado "casos"; nada se borra: se anulan) ----------
  const ETQ_FOTO = [["cliente", "Enviada por el cliente"], ["antes", "Antes"], ["despues", "Después"], ["pieza", "Pieza cambiada"], ["otra", "Otra"]];
  async function comprimirFoto(file) {
    try {
      const bmp = await createImageBitmap(file);
      const k = Math.min(1, 1600 / Math.max(bmp.width, bmp.height));
      const c = document.createElement("canvas"); c.width = Math.round(bmp.width * k); c.height = Math.round(bmp.height * k);
      c.getContext("2d").drawImage(bmp, 0, 0, c.width, c.height);
      return await new Promise((r) => c.toBlob((b) => r(b || file), "image/jpeg", 0.82));
    } catch (e) { return file; }
  }
  // Zona para soltar fotos arrastradas desde el ordenador (envuelve el bloque de fotos)
  // Visor de fotos a pantalla completa: flechas ‹ ›, teclas ← → y Esc, o deslizar el dedo en el móvil
  function VisorFotos({ T, lista, actual, onCambiar, onClose, urlDe, pie, acciones }) {
    const n = lista.length, i = Math.max(0, lista.findIndex((f) => f.id === actual.id)), f = lista[i] || actual;
    const ir = (d) => { if (n > 1) onCambiar(lista[(i + d + n) % n]); };
    useEffect(() => { const k = (e) => { if (e.key === "ArrowRight") ir(1); else if (e.key === "ArrowLeft") ir(-1); else if (e.key === "Escape") onClose(); };
      window.addEventListener("keydown", k); return () => window.removeEventListener("keydown", k); });
    const x0 = useRef(null);
    const flecha = (d) => n > 1 ? h("button", { "data-visor": d > 0 ? "sig" : "ant", "aria-label": d > 0 ? "Foto siguiente" : "Foto anterior", onClick: (e) => { e.stopPropagation(); ir(d); },
      style: { position: "absolute", top: "50%", [d > 0 ? "right" : "left"]: "14px", transform: "translateY(-50%)", width: "54px", height: "54px", borderRadius: "50%", border: "none", background: "rgba(255,255,255,.2)", color: "#fff", fontSize: "34px", lineHeight: "50px", cursor: "pointer" } }, d > 0 ? "›" : "‹") : null;
    return h("div", { role: "dialog", "aria-label": "Foto", "data-visor-fotos": "1", onClick: onClose,
      onTouchStart: (e) => { x0.current = e.touches[0].clientX; }, onTouchEnd: (e) => { if (x0.current == null) return; const dx = e.changedTouches[0].clientX - x0.current; x0.current = null; if (Math.abs(dx) > 50) ir(dx < 0 ? 1 : -1); },
      style: { position: "fixed", inset: 0, zIndex: 1300, background: "rgba(0,0,0,.88)", display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", gap: "10px", padding: "20px 80px" } },
      flecha(-1), flecha(1),
      urlDe(f) ? h("img", { key: f.id, src: urlDe(f), alt: "", onClick: (e) => { e.stopPropagation(); ir(1); }, style: { maxWidth: "100%", maxHeight: "78vh", borderRadius: "8px", cursor: n > 1 ? "pointer" : "default" } }) : h("div", { style: { color: "#fff" } }, "Cargando…"),
      h("div", { style: { color: "#fff", fontSize: "13px", textAlign: "center" } }, n > 1 ? h("b", { "data-visor-cuenta": "1", style: { marginRight: "8px" } }, `${i + 1} / ${n}`) : null, pie ? pie(f) : ""),
      acciones ? h("div", { onClick: (e) => e.stopPropagation(), style: { display: "flex", gap: "8px" } }, acciones(f)) : null);
  }
  // Fotos pegadas (Ctrl+V): del portapapeles salen como archivos de imagen
  const fotosPegadas = (e) => Array.from((e.clipboardData && e.clipboardData.items) || []).filter((i) => i.kind === "file" && /^image\//.test(i.type)).map((i) => i.getAsFile()).filter(Boolean)
    .map((f, i) => new File([f], `pegada-${Date.now()}-${i}.${(f.type.split("/")[1] || "png").replace("jpeg", "jpg")}`, { type: f.type }));
  const editable = (el) => el && (/^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName) || el.isContentEditable);
  function ZonaFotos({ T, onFiles, disabled, onAviso, children }) {
    const [sobre, setSobre] = useState(false); const n = useRef(0); const [foco, setFoco] = useState(false);
    const conArchivos = (e) => Array.from((e.dataTransfer && e.dataTransfer.types) || []).includes("Files");
    const cb = useRef({}); cb.current = { onFiles, disabled, onAviso };
    // Ctrl+V con la ficha abierta (sin estar escribiendo en un campo) también sube la foto
    useEffect(() => { const f = (e) => { if (editable(e.target) || editable(document.activeElement)) return; const fs = fotosPegadas(e); if (!fs.length) return; e.preventDefault(); if (cb.current.disabled) return; cb.current.onFiles(fs); };
      document.addEventListener("paste", f); return () => document.removeEventListener("paste", f); }, []);
    const pegarAqui = (e) => { e.preventDefault(); const fs = fotosPegadas(e); if (!fs.length) { onAviso && onAviso("Lo que has copiado no es una imagen. Copia la foto (clic derecho → «Copiar imagen») y vuelve a pegar."); return; } if (!disabled) onFiles(fs); };
    return h("div", { "data-zona-fotos": "1", style: { position: "relative", borderRadius: "12px", outline: sobre ? `2px dashed ${T.rust}` : "none", outlineOffset: "2px" },
      onDragEnter: (e) => { if (!conArchivos(e) || disabled) return; e.preventDefault(); n.current++; setSobre(true); },
      onDragOver: (e) => { if (!conArchivos(e) || disabled) return; e.preventDefault(); e.dataTransfer.dropEffect = "copy"; },
      onDragLeave: () => { n.current = Math.max(0, n.current - 1); if (!n.current) setSobre(false); },
      onDrop: (e) => { if (!conArchivos(e)) return; e.preventDefault(); n.current = 0; setSobre(false); if (disabled) return;
        const fs = Array.from(e.dataTransfer.files || []); const imgs = fs.filter((f) => /^image\//.test(f.type)); const fuera = fs.length - imgs.length;
        if (fuera && onAviso) onAviso(`${fuera} archivo${fuera > 1 ? "s" : ""} no ${fuera > 1 ? "son imágenes" : "es una imagen"}: no se ${fuera > 1 ? "han subido" : "ha subido"}.`);
        if (imgs.length) onFiles(imgs); } },
      children,
      h("textarea", { "data-pegar-fotos": "1", "aria-label": "Pegar fotos", rows: 1, value: "", onChange: () => {}, onPaste: pegarAqui, onFocus: () => setFoco(true), onBlur: () => setFoco(false),
        placeholder: foco ? "Ahora pulsa Ctrl+V (o clic derecho → Pegar)" : "📋 Pega aquí fotos copiadas: haz clic y pulsa Ctrl+V (también vale Ctrl+V con la ficha abierta)",
        style: { display: "block", width: "100%", boxSizing: "border-box", marginTop: "6px", border: `1.5px dashed ${foco ? T.rust : T.border}`, borderRadius: "10px", padding: "9px 12px", fontSize: "12.5px", fontFamily: "inherit", textAlign: "center", cursor: "text", outline: "none", resize: "none", background: foco ? "#EEF2FF" : "transparent", caretColor: "transparent", color: T.inkSoft } }),
      sobre ? h("div", { style: { position: "absolute", inset: 0, borderRadius: "12px", background: "rgba(255,255,255,.85)", display: "flex", alignItems: "center", justifyContent: "center", fontWeight: 800, fontSize: "15px", color: T.rust, pointerEvents: "none" } }, "Suelta aquí las fotos") : null);
  }
  // Fotos compartidas: el caso, su(s) garantía(s) y el caso de presupuesto de lo que no cubre son el mismo cliente y vehículo,
  // así que cada uno enseña también las fotos de los otros (sin copiarlas: cada foto sigue guardada una sola vez).
  async function fotosLigadas({ casoIds = [], garantiaIds = [] }) {
    const out = []; const urls = {};
    const cs = [...new Set(casoIds.filter(Boolean))], gs = [...new Set(garantiaIds.filter(Boolean))];
    if (cs.length) { const r = await sb().from("crm_caso_fotos").select("*").in("caso_id", cs).eq("anulada", false);
      (r.data || []).forEach((f) => out.push({ ...f, _tabla: "crm_caso_fotos", _bucket: "casos" })); }
    if (gs.length) { const r = await sb().from("garantia_fotos").select("*").in("garantia_id", gs).eq("anulada", false);
      (r.data || []).filter((f) => !f.linea_id).forEach((f) => out.push({ ...f, _tabla: "garantia_fotos", _bucket: "garantias" })); }
    for (const b of ["casos", "garantias"]) { const ps = out.filter((f) => f._bucket === b).map((f) => f.path);
      if (ps.length) { const r = await sb().storage.from(b).createSignedUrls(ps, 3600); (r.data || []).forEach((y) => { if (y.signedUrl) urls[y.path] = y.signedUrl; }); } }
    return { fotos: out, urls };
  }
  function CasoFotos({ T, caso }) {
    const [fotos, setFotos] = useState([]); const [urls, setUrls] = useState({}); const [ver, setVer] = useState(null);
    const [et, setEt] = useState("cliente"); const [trab, setTrab] = useState(false); const [msg, setMsg] = useState(""); const ref = useRef(null);
    const nota = (texto) => sb().from("crm_eventos").insert({ tipo: "bitacora", detalle: { clase: "nota" }, texto, caso_id: caso.id, cliente_id: caso.cliente_id || null });
    const cargar = async () => {
      if (!sb()) return;
      const { data } = await sb().from("crm_caso_fotos").select("*").eq("caso_id", caso.id).eq("anulada", false).order("created_at");
      const propias = (data || []).map((f) => ({ ...f, _tabla: "crm_caso_fotos", _bucket: "casos" }));
      // garantías ligadas a este caso (como caso de entrada o como presupuesto de lo que no cubre) y los otros casos de esas garantías
      const gr = await sb().from("garantias").select("id,numero,caso_id,presupuesto_caso_id").or(`caso_id.eq.${caso.id},presupuesto_caso_id.eq.${caso.id}`);
      const gars = gr.data || [];
      const otrosCasos = gars.flatMap((x) => [x.caso_id, x.presupuesto_caso_id]).filter((x) => x && x !== caso.id);
      const lig = gars.length ? await fotosLigadas({ casoIds: otrosCasos, garantiaIds: gars.map((x) => x.id) }) : { fotos: [], urls: {} };
      const de = (f) => (f._tabla === "garantia_fotos" ? (gars.find((x) => x.id === f.garantia_id) || {}).numero || "Garantía" : "Otro caso del vehículo");
      const xs = [...propias, ...lig.fotos.map((f) => ({ ...f, _de: de(f) }))].sort((a, b) => (a.created_at < b.created_at ? -1 : 1)); setFotos(xs);
      const paths = propias.map((f) => f.path).filter((x) => !urls[x]); const m = { ...urls, ...lig.urls };
      if (paths.length) { const r = await sb().storage.from("casos").createSignedUrls(paths, 3600); (r.data || []).forEach((y) => { if (y.signedUrl) m[y.path] = y.signedUrl; }); }
      setUrls(m);
    };
    useEffect(() => { cargar(); }, [caso.id]);
    const subir = async (files) => {
      if (!files || !files.length) return;
      setTrab(true); setMsg(`Subiendo ${files.length} foto${files.length > 1 ? "s" : ""}…`);
      let ok = 0, fallo = "";
      for (const f of Array.from(files)) {
        const blob = await comprimirFoto(f);
        const path = `${caso.id}/${Date.now()}-${Math.random().toString(36).slice(2, 8)}.jpg`;
        const up = await sb().storage.from("casos").upload(path, blob, { contentType: "image/jpeg", upsert: false });
        if (up.error) { fallo = up.error.message; continue; }
        const ins = await sb().from("crm_caso_fotos").insert({ caso_id: caso.id, path, etiqueta: et, nombre: f.name || null });
        if (!ins.error) ok++; else fallo = ins.error.message;
      }
      if (ok) await nota(`${ok} foto${ok > 1 ? "s" : ""} añadida${ok > 1 ? "s" : ""} (${lbl(ETQ_FOTO, et).toLowerCase()})`);
      setTrab(false); setMsg((m) => (fallo ? "No se pudo subir alguna foto: " + fallo : `${ok} foto${ok > 1 ? "s" : ""} subida${ok > 1 ? "s" : ""}.`) + (aviso.current ? " " + aviso.current : "")); aviso.current = ""; cargar();
    };
    const aviso = useRef("");
    const quitar = async (f) => {
      if (f._de && !window.confirm(`Esta foto está guardada en ${f._de}. ¿Quitarla? Deja de verse en los dos sitios (queda en el historial).`)) return;
      await sb().from(f._tabla || "crm_caso_fotos").update({ anulada: true }).eq("id", f.id);
      if (f._tabla === "garantia_fotos") await sb().from("crm_eventos").insert({ garantia_id: f.garantia_id, tipo: "g_foto", texto: "Foto retirada (desde el caso)" });
      await nota(f._de ? `Foto retirada (era de ${f._de})` : "Foto retirada del caso"); setVer(null); cargar(); };
    return h(ZonaFotos, { T, onFiles: subir, disabled: trab, onAviso: (t) => { aviso.current = t; setMsg(t); } }, h(Box, { T },
      h(Lbl, { T }, `Fotos${fotos.length ? " · " + fotos.length : ""}`),
      h("div", { style: { fontSize: "12px", color: T.inkSoft, marginTop: "-4px", marginBottom: "6px" } }, "Pulsa “Añadir fotos”, arrastra aquí fotos desde el ordenador o pégalas con Ctrl+V." + (fotos.some((f) => f._de) ? " Se ven también las de la garantía de este vehículo (y al revés): no hace falta subirlas dos veces." : "")),
      fotos.length ? h("div", { style: { display: "flex", flexWrap: "wrap", gap: "8px", margin: "6px 0" } }, fotos.map((f) => h("button", { key: f.id, "data-caso-foto": f.id, onClick: () => setVer(f), title: lbl(ETQ_FOTO, f.etiqueta), style: { border: `1px solid ${T.border}`, borderRadius: "8px", padding: 0, background: T.bg, cursor: "pointer", position: "relative", width: "92px", height: "92px", overflow: "hidden" } },
        urls[f.path] ? h("img", { src: urls[f.path], alt: lbl(ETQ_FOTO, f.etiqueta), style: { width: "100%", height: "100%", objectFit: "cover", display: "block" } }) : null,
        f._de ? h("span", { "data-foto-de": f._de, style: { position: "absolute", left: 3, top: 3, fontSize: "10px", fontWeight: 800, background: "rgba(124,58,237,.9)", color: "#fff", borderRadius: "5px", padding: "1px 5px" } }, f._de) : null,
        h("span", { style: { position: "absolute", left: 3, bottom: 3, fontSize: "10px", fontWeight: 700, background: "rgba(15,27,46,.75)", color: "#fff", borderRadius: "5px", padding: "1px 5px" } }, lbl(ETQ_FOTO, f.etiqueta))))) : h("div", { style: { fontSize: "13px", color: T.inkSoft, margin: "4px 0" } }, "Sin fotos todavía."),
      h("div", { style: { display: "flex", gap: "8px", alignItems: "center", flexWrap: "wrap", marginTop: "6px" } },
        h("select", { value: et, onChange: (e) => setEt(e.target.value), "aria-label": "Tipo de foto", style: { ...inp(T), width: "auto", padding: "6px 8px", fontSize: "13px" } }, ETQ_FOTO.map(([k, l]) => h("option", { key: k, value: k }, l))),
        h("button", { "data-caso-fotos-add": "1", disabled: trab, onClick: () => ref.current && ref.current.click(), style: btn(T, "s") }, "📷 Añadir fotos"),
        h("input", { ref, type: "file", accept: "image/*", multiple: true, style: { display: "none" }, onChange: (e) => { subir(e.target.files); e.target.value = ""; } })),
      msg ? h("div", { style: { marginTop: "6px", fontSize: "12.5px", color: /^No se/.test(msg) ? T.danger : T.ok } }, msg) : null,
      ver ? h(VisorFotos, { T, lista: fotos, actual: ver, onCambiar: setVer, onClose: () => setVer(null), urlDe: (f) => urls[f.path],
        pie: (f) => `${lbl(ETQ_FOTO, f.etiqueta)} · ${fFechaHora(f.created_at)}${f.created_by ? " · " + quien(f.created_by) : ""}${f._de ? " · de " + f._de : ""}`,
        acciones: (f) => [h("a", { key: "o", href: urls[f.path], target: "_blank", rel: "noopener", style: { ...btn(T), textDecoration: "none" } }, "Abrir original"), h("button", { key: "q", onClick: () => quitar(f), style: { ...btn(T), color: T.danger } }, f._de ? "Quitar foto" : "Quitar del caso")] }) : null));
  }

  // ---------- ficha del caso ----------
  // Mover un caso soltándolo sobre una pestaña: se propone el paso más lógico de esa pestaña y se confirma.
  const TAB_NOMBRE = { metoca: "Mis tareas", espera: "Esperando al cliente", prov: "Esperando piezas / proveedor", standby: "Standby", cerrados: "Cerrados", descartados: "Descartados" };
  async function ponerStandby(caso, motivo) {
    await sb().from("crm_eventos").insert({ tipo: "bitacora", detalle: { clase: "nota" }, texto: `⏸ Pasado a standby (estaba en "${est(caso.estado).l}")` + (motivo ? ` · ${motivo}` : ""), caso_id: caso.id, cliente_id: caso.cliente_id });
    return await sb().from("crm_casos").update({ standby_at: new Date().toISOString(), standby_motivo: motivo || null, recordar_at: null }).eq("id", caso.id).select("*, cliente:crm_clientes(*)").single();
  }
  async function reactivarStandby(caso, nota) {
    await sb().from("crm_eventos").insert({ tipo: "bitacora", detalle: { clase: "nota" }, texto: `▶ Reactivado (estuvo en standby desde ${fFecha(caso.standby_at)}); vuelve a "${est(caso.estado).l}" y el plazo empieza de nuevo` + (nota ? ` · ${nota}` : ""), caso_id: caso.id, cliente_id: caso.cliente_id });
    return await sb().from("crm_casos").update({ standby_at: null, standby_motivo: null, plazo_desde: new Date().toISOString(), recordar_at: null }).eq("id", caso.id).select("*, cliente:crm_clientes(*)").single();
  }
  const SUGERIDO = {
    espera: { pendiente_respuesta: "respondida", respondida: "respondida", presupuesto_por_hacer: "presupuesto_enviado", presupuesto_hecho: "presupuesto_enviado", aceptado: "senal_solicitada", contabilidad_avisada: "senal_solicitada", piezas_pedidas: "avisado_retirar", piezas_recibidas: "avisado_retirar" },
    metoca: { respondida: "presupuesto_por_hacer", presupuesto_enviado: "aceptado", senal_solicitada: "comprobante_recibido", cliente_avisado_piezas: "piezas_recibidas", avisado_retirar: "piezas_recibidas" },
  };
  async function moverCaso(caso, to, nota, extra) {
    await sb().from("crm_eventos").insert({ tipo: "bitacora", detalle: { clase: "nota" }, texto: `Movido a "${est(to).l}" (desde ${est(caso.estado).l})` + (nota ? ` · ${nota}` : ""), caso_id: caso.id, cliente_id: caso.cliente_id });
    const p = { estado: to, recordar_at: null, standby_at: null, standby_motivo: null, ...(extra || {}) };
    if (est(caso.estado).fin && !est(to).fin) { p.cerrado_at = null; p.motivo_cierre = null; }
    if (to === caso.estado) p.plazo_desde = new Date().toISOString(); // mismo paso (p. ej. reactivar un standby): el plazo empieza de nuevo
    if (est(to).fin && !p.cerrado_at) p.cerrado_at = new Date().toISOString();
    return await sb().from("crm_casos").update(p).eq("id", caso.id).select("*, cliente:crm_clientes(*)").single();
  }
  function MoverDialog({ T, F, caso, tab, onClose, onSaved }) {
    const pelotas = { metoca: ["nos"], espera: ["cli", "cita"], prov: ["prov"] }[tab];
    // Un caso en standby puede reactivarse en su mismo paso (o en otro de esa pestaña)
    const opciones = tab === "cerrados" ? ["concluido", "retirado", "recibida_cliente"] : pelotas ? PASOS_MANUALES.filter((k) => pelotas.includes((PL[k] || {}).p) && (k !== caso.estado || enStandby(caso))) : [];
    const sug0 = enStandby(caso) && opciones.includes(caso.estado) ? caso.estado : null;
    const sug = (SUGERIDO[tab] || {})[caso.estado];
    const [to, setTo] = useState(sug0 || (opciones.includes(sug) ? sug : opciones[0] || ""));
    const [nota, setNota] = useState(""); const [cita, setCita] = useState(toLocalInput(caso.cita_at));
    const [trab, setTrab] = useState(false); const [err, setErr] = useState("");
    const I = inp(T);
    const ir = async (destino, n, extra) => { setTrab(true); setErr(""); const { data, error } = await moverCaso(caso, destino, n, extra); setTrab(false); if (error) { setErr("No se pudo mover: " + error.message); return; } onSaved(data); };
    return h("div", { role: "dialog", "aria-label": "Mover caso", style: { position: "fixed", inset: 0, zIndex: 1260, display: "flex", alignItems: "flex-start", justifyContent: "center", padding: "60px 12px", overflowY: "auto" } },
      h("div", { onClick: onClose, style: { position: "fixed", inset: 0, background: "rgba(15,27,46,.35)" } }),
      h("div", { style: { position: "relative", width: "min(560px, 100%)", background: T.surface, borderRadius: "16px", border: `1px solid ${T.border}`, padding: "20px", display: "flex", flexDirection: "column", gap: "12px", fontFamily: F.body, color: T.ink } },
        h("div", { style: { fontFamily: F.display, fontSize: "20px", fontWeight: 800 } }, `Mover a ${TAB_NOMBRE[tab]}`),
        h("div", { style: { fontSize: "13.5px", color: T.inkSoft } }, h("b", { style: { color: T.ink } }, nombreCli(caso.cliente)), ` · ${vehsCaso(caso) || lblTipos(caso.tipo)} · ahora en "${est(caso.estado).l}"`),
        tab === "standby" ? h(StandbyBox, { T, guardando: trab, onCancel: onClose, onConfirm: async (mot) => { setTrab(true); setErr(""); const { data, error } = await ponerStandby(caso, mot); setTrab(false); if (error) { setErr("No se pudo: " + error.message); return; } onSaved(data); } })
        : tab === "descartados" ? h(CierreBox, { T, que: "caso", guardando: trab, onCancel: onClose, onConfirm: (modo, mot, n) => ir(modo === "descartar" ? "descartado" : "cerrado", `${mot}: ${n}`, { motivo_cierre: `${mot}: ${n}` }) })
          : !opciones.length ? h("div", { style: { fontSize: "13px" } }, "No hay ningún paso de esa pestaña al que llevarlo.")
          : h(React.Fragment, null,
            tab === "cerrados" ? h("div", { style: { fontSize: "13.5px" } }, "Se marcará como ", h("b", null, "Retirado"), " (trabajo terminado y entregado).")
              : h(Field, { T, label: "¿En qué paso queda?" }, h("select", { "data-mover-destino": "1", value: to, onChange: (e) => setTo(e.target.value), style: I }, opciones.map((k) => h("option", { key: k, value: k }, `${k === caso.estado ? "Reactivar en el mismo paso: " : ""}${E[k].l} — ${(PL[k] || {}).a || ""}`)))),
            to === "cita_asignada" ? h(Field, { T, label: "Fecha y hora de la cita" }, h("input", { type: "datetime-local", value: cita || "", onChange: (e) => setCita(e.target.value), style: I })) : null,
            h(Field, { T, label: "Nota (opcional)" }, h("textarea", { rows: 2, "data-mover-nota": "1", value: nota, onChange: (e) => setNota(e.target.value), style: { ...I, resize: "vertical" } })),
            h("div", { style: { display: "flex", gap: "8px", justifyContent: "flex-end" } }, h("button", { onClick: onClose, style: btn(T) }, "Cancelar"),
              h("button", { "data-mover-ok": "1", disabled: trab || !to || (to === "cita_asignada" && !cita), onClick: () => ir(to, nota.trim(), to === "cita_asignada" ? { cita_at: fromLocalInput(cita) } : null), style: btn(T, "p") }, trab ? "Moviendo…" : "Mover"))),
        err ? h("div", { style: { color: T.danger, fontSize: "13px" } }, err) : null,
        h("div", { style: { fontSize: "12px", color: T.inkSoft } }, "Queda anotado en la bitácora y el plazo empieza de nuevo.")));
  }
  // Cambiar de paso a mano (atrás o adelante): para cuando la realidad no sigue el orden previsto.
  const PASOS_MANUALES = Object.keys(E).filter((k) => !E[k].fin && !/^garantia_|cobertura/.test(k));
  function CambioPaso({ T, caso, onConfirm, onCancel, guardando }) {
    const [to, setTo] = useState(""); const [nota, setNota] = useState(""); const [cita, setCita] = useState(toLocalInput(caso.cita_at));
    const I = inp(T);
    const parcial = ["avisado_retirar", "piezas_recibidas", "retirado"].includes(caso.estado);
    const grupos = FASES.map(([f, n]) => [n, PASOS_MANUALES.filter((k) => E[k].f === f)]).filter(([, xs]) => xs.length);
    const necesitaCita = to === "cita_asignada";
    return h("div", { "data-cambio-paso": "1", style: { background: T.bg, border: `1px solid ${T.border}`, borderRadius: "12px", padding: "12px", display: "flex", flexDirection: "column", gap: "10px" } },
      parcial ? h("button", { "data-paso-parcial": "1", disabled: guardando, onClick: () => onConfirm("cliente_avisado_piezas", "Entrega parcial: se llevó una parte; el resto está pedido al proveedor." + (nota.trim() ? " " + nota.trim() : ""), null), style: { ...btn(T), textAlign: "left" } },
        h("b", null, "Entrega parcial"), h("div", { style: { fontSize: "12px", color: T.inkSoft, fontWeight: 600 } }, "Se llevó una parte y el resto está pedido → pasa a Esperando piezas / proveedor")) : null,
      h(Field, { T, label: "Llevar el caso al paso" }, h("select", { "data-paso-destino": "1", value: to, onChange: (e) => setTo(e.target.value), style: I },
        h("option", { value: "" }, "Elige el paso…"),
        grupos.map(([n, xs]) => h("optgroup", { key: n, label: n }, xs.map((k) => h("option", { key: k, value: k, disabled: k === caso.estado }, `${E[k].l} · ${PELOTA[(PL[k] || {}).p || "nos"]}${k === caso.estado ? " (actual)" : ""}`)))))),
      necesitaCita ? h(Field, { T, label: "Fecha y hora de la cita" }, h("input", { type: "datetime-local", value: cita || "", onChange: (e) => setCita(e.target.value), style: I })) : null,
      h(Field, { T, label: "Nota (por qué se cambia, opcional)" }, h("textarea", { rows: 2, "data-paso-nota": "1", value: nota, onChange: (e) => setNota(e.target.value), placeholder: "p. ej. se llevó los perfiles; los embellecedores llegan la semana que viene", style: { ...I, resize: "vertical" } })),
      h("div", { style: { display: "flex", gap: "8px" } },
        h("button", { "data-paso-ok": "1", disabled: !to || guardando || (necesitaCita && !cita), onClick: () => onConfirm(to, nota.trim(), necesitaCita ? fromLocalInput(cita) : null), style: btn(T, "p") }, "Cambiar de paso"),
        h("button", { onClick: onCancel, style: btn(T) }, "Cancelar")),
      h("div", { style: { fontSize: "12px", color: T.inkSoft } }, "El plazo vuelve a empezar desde ahora y el cambio queda anotado en la bitácora."));
  }
  // Pasar a standby: motivo rápido (opcional) + nota
  const MOTIVOS_STANDBY = ["No responde", "Se lo está pensando", "Lo quiere más adelante", "Otro"];
  function StandbyBox({ T, onConfirm, onCancel, guardando }) {
    const [m, setM] = useState("No responde"); const [nota, setNota] = useState("");
    const I = inp(T);
    return h("div", { "data-standby-box": "1", style: { background: T.bg, border: `1px solid ${T.border}`, borderRadius: "12px", padding: "12px", display: "flex", flexDirection: "column", gap: "10px" } },
      h("div", { style: { fontWeight: 800, fontSize: "14px" } }, "⏸ Pasar a standby"),
      h("div", { style: { fontSize: "12.5px", color: T.inkSoft } }, "Sale de Mis tareas y de Esperando al cliente, sin avisos. Se queda en la pestaña Standby y se reactiva cuando quieras, en el mismo paso."),
      h(Seg, { T, opts: MOTIVOS_STANDBY.map((x) => [x, x]), value: m, onChange: setM }),
      h(Field, { T, label: "Nota (opcional)" }, h("textarea", { rows: 2, "data-standby-nota": "1", value: nota, onChange: (e) => setNota(e.target.value), style: { ...I, resize: "vertical" } })),
      h("div", { style: { display: "flex", gap: "8px" } },
        h("button", { "data-standby-ok": "1", disabled: guardando, onClick: () => onConfirm([m, nota.trim()].filter(Boolean).join(": ")), style: btn(T, "p") }, "⏸ Pasar a standby"),
        h("button", { onClick: onCancel, style: btn(T) }, "Cancelar")));
  }
  // Descartar o cerrar sin completar: motivo rápido + nota final obligatoria (queda también en la bitácora)
  const MOTIVOS = {
    descartar: ["No es trabajo nuestro", "No nos interesa / no compensa", "Fuera de zona", "Otro"],
    cerrar: ["El cliente no responde", "No acepta el presupuesto", "Lo arregló en otro taller", "El cliente lo ha cancelado", "Otro"],
  };
  function CierreBox({ T, que, onConfirm, onCancel, guardando }) {
    const [modo, setModo] = useState("descartar"); const [mot, setMot] = useState(""); const [nota, setNota] = useState("");
    const I = inp(T);
    const ok = mot && nota.trim().length >= 3;
    return h("div", { "data-cierre": "1", style: { background: T.bg, border: `1px solid ${T.border}`, borderRadius: "12px", padding: "12px", display: "flex", flexDirection: "column", gap: "10px" } },
      h(Seg, { T, opts: [["descartar", `Descartar ${que}`], ["cerrar", "Cerrar sin completar"]], value: modo, onChange: (v) => { setModo(v); setMot(""); } }),
      h("div", { style: { fontSize: "12.5px", color: T.inkSoft } }, modo === "descartar" ? `El ${que} no es de nuestro interés: se cierra sin seguir.` : `El ${que} se ha caído por el camino: se cierra en el paso en que está.`),
      h("div", { style: { display: "flex", flexWrap: "wrap", gap: "6px" } }, MOTIVOS[modo].map((m) => h("button", { key: m, type: "button", "data-motivo": m, onClick: () => setMot(m), style: { ...btn(T, "s"), background: mot === m ? T.ink : T.surface, color: mot === m ? T.bg : T.ink } }, m))),
      h(Field, { T, label: "Nota final: por qué se cierra" }, h("textarea", { rows: 2, "data-cierre-nota": "1", value: nota, onChange: (e) => setNota(e.target.value), placeholder: "Explícalo brevemente", style: { ...I, resize: "vertical" } })),
      h("div", { style: { display: "flex", gap: "8px" } },
        h("button", { "data-cierre-ok": "1", disabled: !ok || guardando, onClick: () => onConfirm(modo, mot, nota.trim()), style: btn(T, "p") }, modo === "descartar" ? `Descartar ${que}` : `Cerrar ${que}`),
        h("button", { onClick: onCancel, style: btn(T) }, "Cancelar"),
        !ok ? h("span", { style: { fontSize: "12px", color: T.inkSoft, alignSelf: "center" } }, "Elige un motivo y escribe la nota.") : null));
  }
  // Plazo del paso actual: quién tiene la pelota, qué toca, cuándo vence; responsable y "recordármelo el…"
  function PlazoBox({ T, caso, guardar, guardando }) {
    const pz = plazo(caso); const ch = chipPlazo(pz);
    const [pos, setPos] = useState(""); const [abrir, setAbrir] = useState(false);
    if (!pz) return null;
    const I = inp(T);
    return h(Box, { T, tone: pz.nivel === "vencido" ? "rojo" : pz.nivel === "hoy" ? "ambar" : undefined }, h(Lbl, { T }, "Plazo"),
      h("div", { "data-crm-plazo": "1", style: { display: "grid", gridTemplateColumns: "auto 1fr", gap: "6px 14px", fontSize: "13.5px", alignItems: "center" } },
        h("span", { style: { color: T.inkSoft } }, "Tiene la pelota"), h("b", null, PELOTA[pz.pel]),
        h("span", { style: { color: T.inkSoft } }, "Toca"), h("b", null, pz.accion),
        h("span", { style: { color: T.inkSoft } }, pz.esCita ? "Cita" : "Vence"), h("span", null, diaHora(pz.limite), " ", ch ? h(Chip, { c: ch.c, style: { marginLeft: "6px" } }, ch.t) : null),
        h("span", { style: { color: T.inkSoft } }, "Responsable"), h("select", { value: caso.responsable || "", disabled: guardando, onChange: (e) => guardar({ responsable: e.target.value || null }, "Responsable cambiado."), style: { ...I, width: "auto", padding: "5px 8px" }, "aria-label": "Responsable" }, h("option", { value: "" }, "Sin responsable"), RESPONSABLES.map((r) => h("option", { key: r, value: r }, r)))),
      h("div", { style: { fontSize: "12px", color: T.inkSoft, marginTop: "8px" } }, "El plazo es automático: empieza al entrar en este paso y se reinicia al pulsar el siguiente."),
      pz.pospuesto ? h("div", { style: { display: "flex", gap: "8px", alignItems: "center", marginTop: "8px", flexWrap: "wrap" } }, h("span", { style: { fontSize: "13px" } }, `Pospuesto hasta ${diaHora(pz.pospuesto)}.`), h("button", { onClick: () => guardar({ recordar_at: null }, "Ya no está pospuesto."), disabled: guardando, style: btn(T, "s") }, "Quitar"))
        : abrir ? h("div", { style: { display: "flex", gap: "8px", alignItems: "flex-end", marginTop: "8px", flexWrap: "wrap" } },
          h(Field, { T, label: "Recordármelo el" }, h("input", { type: "datetime-local", "data-crm-posponer-fecha": "1", value: pos, onChange: (e) => setPos(e.target.value), style: I })),
          h("button", { "data-crm-posponer-ok": "1", disabled: !pos || guardando, onClick: async () => { if (await guardar({ recordar_at: fromLocalInput(pos) }, "Pospuesto.")) { setAbrir(false); setPos(""); } }, style: btn(T, "p") }, "Posponer"), h("button", { onClick: () => setAbrir(false), style: btn(T) }, "Cancelar"))
        : h("button", { "data-crm-posponer": "1", onClick: () => setAbrir(true), style: { ...btn(T, "s"), marginTop: "8px" } }, "Recordármelo el…"));
  }
  // Peritaje / seguro: un solo presupuesto y una sola factura; lo que cambia es quién paga:
  // el cliente la franquicia y el seguro el resto. Cada parte se marca como pagada por separado.
  const esPeritaje = (caso) => tiposDe(caso.tipo).includes("peritaje");
  function SeguroCaso({ T, caso, total, totalDe, partes = [], marcarPagadoExtra, guardarPago, guardar, guardando }) {
    const I = inp(T);
    const ini = () => ({ seguro_aseguradora: caso.seguro_aseguradora || "", seguro_siniestro: caso.seguro_siniestro || "", seguro_perito: caso.seguro_perito || "", franquicia: caso.franquicia == null ? "" : String(caso.franquicia).replace(".", ",") });
    const [d, setD] = useState(ini); useEffect(() => { setD(ini()); }, [caso.id, caso.updated_at]);
    const num = (t) => { const x = String(t || "").trim(); if (!x) return null; const n = Number(x.replace(/\./g, (m, i, s2) => (s2.includes(",") ? "" : m)).replace(",", ".")); return isNaN(n) ? NaN : Math.round(n * 100) / 100; };
    const fr = num(d.franquicia);
    const cambios = () => { const p = {}; ["seguro_aseguradora", "seguro_siniestro", "seguro_perito"].forEach((k) => { const v = d[k].trim() || null; if (v !== (caso[k] || null)) p[k] = v; });
      if (!Number.isNaN(fr) && fr !== (caso.franquicia == null ? null : Number(caso.franquicia))) p.franquicia = fr; return p; };
    const cam = cambios(); const frG = caso.franquicia == null ? null : Number(caso.franquicia);
    // Lo del seguro: el documento principal (y los añadidos marcados «paga el seguro») menos la franquicia.
    // Lo del cliente: la franquicia y los documentos añadidos que paga él (p. ej. una venta añadida en la visita).
    const r2 = (n) => Math.round(n * 100) / 100;
    const segExtra = partes.filter((p) => p.paga === "seguro" && p.imp != null).reduce((a, p) => a + p.imp, 0);
    const cli = partes.filter((p) => p.paga === "cliente");
    const parteSeguro = total != null ? r2(total + segExtra - (frG || 0)) : null;
    const totalCliente = r2((frG || 0) + cli.reduce((a, p) => a + (p.imp || 0), 0));
    const pagoExtra = (p) => h(Row, { key: p.i, T, k: `Cliente · ${p.aparte ? "venta añadida" : "documento"} ${p.no}` }, h("span", { "data-crm-seg-extra": p.no, style: { display: "inline-flex", alignItems: "center", gap: "6px", flexWrap: "wrap", justifyContent: "flex-end" } },
      p.imp != null ? h("b", null, eur(p.imp)) : h("span", { style: { fontSize: "12px", color: T.inkSoft } }, "importe aún no llega de BC"),
      p.cobradaBC ? h(Chip, { c: "verde" }, "✓ Cobrada en BC")
        : p.pagado_at ? h("button", { "data-crm-seg-extra-quitar": p.no, title: "Pulsa para quitar la marca", onClick: () => marcarPagadoExtra(p.i, false), style: { border: "none", background: "transparent", cursor: "pointer", padding: 0 } }, h(Chip, { c: "verde" }, `✓ Pagado ${fFecha(p.pagado_at)}`))
        : h("button", { "data-crm-seg-extra-pagar": p.no, disabled: guardando, onClick: () => marcarPagadoExtra(p.i, true), style: btn(T, "s") }, "Marcar pagado")));
    const pago = (k, l, importe) => h(Row, { T, k: l }, h("span", { style: { display: "inline-flex", alignItems: "center", gap: "6px", flexWrap: "wrap", justifyContent: "flex-end" } },
      importe != null ? h("b", null, eur(importe)) : null,
      caso[k] ? h("button", { "data-crm-seg-pagado": k, title: "Pulsa para quitar la marca", onClick: () => (guardarPago || guardar)({ [k]: null }, "Marca de pago quitada.", true), style: { border: "none", background: "transparent", cursor: "pointer", padding: 0 } }, h(Chip, { c: "verde" }, `✓ Pagado ${fFecha(caso[k])}`))
        : h("button", { "data-crm-seg-pagar": k, disabled: guardando, onClick: () => (guardarPago || guardar)({ [k]: new Date().toISOString() }, "Pago apuntado."), style: btn(T, "s") }, "Marcar pagado")));
    return h(Box, { T, tone: "azul" }, h(Lbl, { T }, "Seguro · peritaje"),
      h("div", { "data-crm-seguro": "1", style: { display: "flex", flexDirection: "column", gap: "8px" } },
        h("div", { style: { display: "grid", gridTemplateColumns: "1.2fr 1fr 1.2fr", gap: "8px" } },
          h(Field, { T, label: "Aseguradora" }, h("input", { "aria-label": "Aseguradora", value: d.seguro_aseguradora, onChange: (e) => setD((x) => ({ ...x, seguro_aseguradora: e.target.value })), style: I })),
          h(Field, { T, label: "Nº de siniestro" }, h("input", { "aria-label": "Nº de siniestro", value: d.seguro_siniestro, onChange: (e) => setD((x) => ({ ...x, seguro_siniestro: e.target.value })), style: I })),
          h(Field, { T, label: "Perito y su contacto" }, h("input", { "aria-label": "Perito", value: d.seguro_perito, onChange: (e) => setD((x) => ({ ...x, seguro_perito: e.target.value })), style: I }))),
        h("div", null, h("div", { style: { fontSize: "12px", fontWeight: 800, color: T.inkSoft, marginBottom: "5px" } }, "Presupuesto al perito"),
          h(Seg, { T, opts: SEG_EST, value: caso.seguro_estado || "pendiente", onChange: (v) => v !== (caso.seguro_estado || "pendiente") && guardar({ seguro_estado: v }, "Peritaje: " + lbl(SEG_EST, v) + ".") })),
        h("div", { style: { display: "flex", alignItems: "flex-end", gap: "8px", flexWrap: "wrap" } },
          h(Field, { T, label: "Franquicia que paga el cliente (€)" }, h("input", { "aria-label": "Franquicia", inputMode: "decimal", value: d.franquicia, onChange: (e) => setD((x) => ({ ...x, franquicia: e.target.value })), placeholder: "p. ej. 200", style: { ...I, width: "140px", textAlign: "right" } })),
          Number.isNaN(fr) ? h("span", { style: { color: T.danger, fontSize: "12.5px" } }, "Importe no válido") : null,
          h("div", { style: { flex: 1 } }),
          h("button", { "data-crm-seguro-guardar": "1", disabled: guardando || !Object.keys(cam).length || Number.isNaN(fr), onClick: () => guardar(cam, "Datos del seguro guardados."), style: btn(T, "p") }, "Guardar")),
        h("div", { style: { borderTop: `1px solid ${T.border}`, paddingTop: "6px" } },
          h(Row, { T, k: total != null ? `Total (${totalDe})` : "Total" }, total != null ? h("b", null, `${eur(total)} IVA incl.`) : h("span", { style: { fontSize: "12px", color: T.inkSoft } }, "Vincula la oferta o el pedido de BC")),
          frG == null && !cli.length ? h("div", { style: { fontSize: "12.5px", color: T.inkSoft, textAlign: "right" } }, "Indica la franquicia para repartir el pago entre el cliente y el seguro.")
            : h(React.Fragment, null,
                pago("seguro_pagado_at", `Seguro${caso.seguro_aseguradora ? " · " + caso.seguro_aseguradora : ""}${frG ? " (sin la franquicia)" : ""}`, parteSeguro),
                frG != null ? pago("franquicia_pagada_at", "Cliente · franquicia", frG) : null,
                cli.map(pagoExtra),
                cli.length ? h("div", { "data-crm-seg-cliente-total": String(totalCliente), style: { marginTop: "4px", fontSize: "13px", textAlign: "right" } }, "El cliente paga en total ", h("b", null, eur(totalCliente)),
                  frG == null ? h("span", { style: { color: T.inkSoft, fontSize: "12px" } }, " · sin franquicia (si la hay, escríbela arriba)") : null) : null))));
  }
  // Expediente(s) de la pestaña Garantías ligados a este caso
  // Un caso puede pasar entero a Garantías, o separar solo algunas cosas (p. ej. un peritaje con un USB en garantía):
  // el expediente queda enlazado al caso y comparte su cita (mismo vehículo, mismo cliente, misma visita al taller).
  async function separarAGarantias(caso, sel) {
    if (!window.AcllarGarantiasCrear) throw new Error("La pestaña Garantías no está cargada. Recarga la página.");
    const vs = ((caso.cliente && caso.cliente.vehiculos) || []).map(asVeh);
    const v = vs.find((x) => vehTxt(x) === caso.vehiculo) || { modelo: caso.vehiculo || "" };
    const g = await window.AcllarGarantiasCrear({ tipo: "garantia", origen: "cliente", cliente: caso.cliente, vehiculo: { modelo: v.modelo || "", matricula: v.matricula || "", bastidor: v.bastidor || "", bc_ps: v.bc_ps || null },
      fabricante: fabDeModelo(v.modelo), descripcion: sel.map((x) => "- " + x.t).join("\n"), caso_id: caso.id });
    const li = await sb().from("garantia_lineas").insert(sel.map((x, i) => ({ garantia_id: g.id, orden: i, tipo: "problema", descripcion: x.t, responde: x.responde || null, mecanico: x.mecanico || null, horas: x.horas ?? null })));
    if (li.error) throw li.error;
    const tids = sel.map((x) => x.trabajo_id).filter(Boolean); // lo que ya estaba como trabajo del caso pasa a la garantía (no se pierde: queda quitado)
    if (tids.length) await sb().from("caso_trabajos").update({ anulado: true }).in("id", tids);
    // misma cita: las citas pendientes del caso pasan a llevar también la garantía
    const ci = await sb().from("citas").select("id,inicio").eq("caso_id", caso.id).eq("estado", "programada").is("garantia_id", null).gte("inicio", new Date(Date.now() - 864e5).toISOString()).order("inicio");
    const cs = ci.data || [];
    if (cs.length) { await sb().from("citas").update({ garantia_id: g.id }).in("id", cs.map((x) => x.id)); await sb().from("garantias").update({ cita_at: cs[0].inicio }).eq("id", g.id); }
    const tipo = tiposDe(caso.tipo).filter((t) => t !== "garantia").join(",") || "reparacion";
    const up = await sb().from("crm_casos").update({ tipo }).eq("id", caso.id).select("*, cliente:crm_clientes(*)").single(); if (up.error) throw up.error;
    const lista = sel.map((x) => "- " + x.t).join("\n"), cita = cs.length ? ` Comparten la cita del ${fFechaHora(cs[0].inicio)}.` : "";
    await sb().from("crm_eventos").insert([
      { tipo: "bitacora", detalle: { clase: "nota" }, caso_id: caso.id, cliente_id: caso.cliente_id, texto: `Separado a Garantías (expediente ${g.numero}):\n${lista}${cita}` },
      { tipo: "bitacora", detalle: { clase: "nota" }, garantia_id: g.id, caso_id: caso.id, cliente_id: caso.cliente_id, texto: `Separado del caso de taller (${lblTipos(tipo)}):\n${lista}${cita}` }]);
    return { gid: g.id, caso: up.data };
  }
  function ExpedientesCaso({ T, caso, onPasar, pasando, onSaved }) {
    const [lista, setLista] = useState(null); const [sep, setSep] = useState(null); const [trab, setTrab] = useState(false); const [msg, setMsg] = useState("");
    useEffect(() => { let vivo = true; sb().from("garantias").select("id,numero,estado,fabricante,reclamacion_no,reclamaciones,descripcion").eq("caso_id", caso.id).order("created_at").then((r) => { if (vivo) setLista(r.data || []); }); return () => { vivo = false; }; }, [caso.id, caso.updated_at]);
    if (lista == null) return null;
    if (!lista.length && !tieneGar(caso.tipo) && caso.estado !== "en_garantias") return null;
    const entero = caso.estado === "en_garantias";
    const abrirSep = async () => { setMsg("");
      const { data } = await sb().from("caso_trabajos").select("*").eq("caso_id", caso.id).eq("anulado", false).order("orden");
      const base = (data || []).length ? data.map((t) => ({ t: t.descripcion, trabajo_id: t.id, mecanico: t.mecanico, horas: t.horas })) : partirTrabajos(caso.consulta).map((t) => ({ t }));
      setSep(base.map((x) => ({ ...x, ok: false, responde: "fabricante" }))); };
    const confirmar = async () => { const sel = sep.filter((x) => x.ok); if (!sel.length) { setMsg("Marca lo que va por garantía."); return; }
      setTrab(true); setMsg("");
      try { const r = await separarAGarantias(caso, sel); setSep(null); onSaved && onSaved(r.caso); abrirExpediente(r.gid); }
      catch (e) { setMsg("No se pudo separar: " + (e.message || e)); }
      setTrab(false); };
    return h(Box, { T, tone: "violeta" }, h(Lbl, { T }, "Garantía"),
      h("div", { "data-crm-expedientes": "1" },
        lista.length ? h(React.Fragment, null,
          h("div", { style: { fontSize: "13px", marginBottom: "8px" } }, entero ? "Este caso se gestiona en la pestaña Garantías: análisis, tramitación con el fabricante, piezas, cita y reparación."
            : "Parte de este vehículo va por garantía y se lleva en la pestaña Garantías. Mismo cliente, mismo vehículo y la misma cita que este caso."),
          lista.map((g) => h("div", { key: g.id, style: { marginBottom: "6px" } },
            h("button", { onClick: () => abrirExpediente(g.id), style: { ...btn(T, "p"), marginRight: "6px" } }, `Abrir expediente ${g.numero}${g.fabricante ? " · " + g.fabricante : ""}${numsGestion(g).length ? " · " + numsGestion(g).join(", ") : ""} →`),
            !entero && g.descripcion ? h("div", { "data-crm-exp-sep": g.numero, style: { fontSize: "12.5px", color: T.inkSoft, whiteSpace: "pre-wrap", marginTop: "4px" } }, g.descripcion) : null)))
        : sep ? h("div", { "data-crm-separar": "1", style: { display: "flex", flexDirection: "column", gap: "6px" } },
            h("div", { style: { fontSize: "13px" } }, "Marca lo que va por garantía. Se abre un expediente en Garantías con eso, enlazado a este caso y en la misma cita; lo demás sigue aquí."),
            sep.map((x, i) => h("div", { key: i, style: { display: "flex", alignItems: "center", gap: "8px", flexWrap: "wrap", padding: "6px 8px", borderRadius: "8px", background: x.ok ? T.bg : "transparent" } },
              h("label", { style: { display: "flex", alignItems: "center", gap: "8px", flex: "1 1 260px", cursor: "pointer", fontSize: "13.5px" } },
                h("input", { type: "checkbox", "data-crm-sep-item": i, checked: x.ok, onChange: (e) => setSep((xs) => xs.map((y, k) => (k === i ? { ...y, ok: e.target.checked } : y))) }), x.t),
              x.ok ? h("div", { style: { display: "flex", gap: "4px" } }, [["fabricante", "Responde el fabricante"], ["nosotros", "Responde AC·LLAR"]].map(([k, l]) =>
                h("button", { key: k, "data-crm-sep-resp": k, onClick: () => setSep((xs) => xs.map((y, j) => (j === i ? { ...y, responde: k } : y))), style: x.responde === k ? btn(T, "p") : btn(T, "s") }, l))) : null)),
            msg ? h("div", { style: { color: T.danger, fontSize: "13px" } }, msg) : null,
            h("div", { style: { display: "flex", gap: "8px", justifyContent: "flex-end" } }, h("button", { onClick: () => setSep(null), style: btn(T) }, "Cancelar"),
              h("button", { "data-crm-sep-ok": "1", disabled: trab, onClick: confirmar, style: btn(T, "p") }, trab ? "Separando…" : "Separar a Garantías →")))
        : h(React.Fragment, null, h("div", { style: { fontSize: "13px", marginBottom: "8px" } }, "Es un caso de garantía. Pásalo entero a Garantías o, si solo algunas cosas van por garantía, sepáralas (comparten la cita)."),
            h("div", { style: { display: "flex", gap: "8px", flexWrap: "wrap" } },
              h("button", { "data-crm-crear-exp": "1", onClick: onPasar, disabled: pasando, style: { ...btn(T, "p"), flex: "1 1 200px" } }, pasando ? "Pasando…" : "Pasar todo a Garantías →"),
              h("button", { "data-crm-separar-abrir": "1", onClick: abrirSep, style: { ...btn(T, "s"), flex: "1 1 200px" } }, "Separar solo algunas cosas…")))));
  }
  // Oferta hecha a «Clientes Varios» con vehículo genérico → pasarla al cliente real SIN cambiar su número.
  // BC borra las líneas al cambiar el cliente; la función bc-oferta-cliente guarda antes una copia (en la bitácora) y las vuelve a escribir.
  // Vehículos de la consulta: el principal y los demás (texto «modelo · matrícula»); propone los de la ficha del cliente.
  function VehiculosCaso({ T, I, cliente, principal, extra, onChange }) {
    const todos = [principal, ...extra];
    const fichaVs = ((cliente && cliente.vehiculos) || []).map(asVeh).map((v) => vehTxt(v) || v.modelo).filter(Boolean);
    const libres = fichaVs.filter((t) => !todos.some((x) => normMat(x) && normMat(x) === normMat(t)));
    const setI = (i, v) => { const n = [...todos]; n[i] = v; onChange(n[0], n.slice(1)); };
    const quitar = (i) => { const n = todos.filter((_, j) => j !== i); onChange(n[0] || "", n.slice(1)); };
    const anadir = (t) => { if (!todos[0]) onChange(t, extra); else onChange(principal, [...extra, t]); };
    return h("div", { "data-crm-vehs": String(todos.filter(Boolean).length) },
      h("div", { style: { fontSize: "12px", fontWeight: 800, color: T.inkSoft, marginBottom: "5px" } }, todos.length > 1 ? `Vehículos (${todos.length})` : "Vehículo"),
      h("div", { style: { display: "flex", flexDirection: "column", gap: "6px" } },
        todos.map((v, i) => h("div", { key: i, style: { display: "flex", gap: "6px", alignItems: "center" } },
          h("input", { "aria-label": i ? `Vehículo ${i + 1}` : "Vehículo", value: v, onChange: (e) => setI(i, e.target.value), placeholder: "Modelo · matrícula", style: I }),
          todos.length > 1 ? h("button", { type: "button", title: "Quitar este vehículo de la consulta", onClick: () => quitar(i), style: { ...btn(T, "s"), padding: "4px 10px" } }, "×") : null))),
      h("div", { style: { display: "flex", gap: "6px", flexWrap: "wrap", marginTop: "6px", alignItems: "center" } },
        libres.map((t) => h("button", { key: t, type: "button", "data-crm-veh-add": t, onClick: () => anadir(t), style: { ...btn(T, "s"), fontSize: "12px" } }, "+ " + t)),
        h("button", { type: "button", "data-crm-veh-add-otro": "1", onClick: () => onChange(principal, [...extra, ""]), style: { ...btn(T, "s"), fontSize: "12px", borderStyle: "dashed" } }, "+ Otro vehículo")));
  }

  function PasarClienteReal({ T, caso, doc, onHecho, onCliente }) {
    const cli = caso.cliente;
    const [st, setSt] = useState(null);
    const [bcNo, setBcNo] = useState(cli.bc_no || null);
    const [vsBD, setVsBD] = useState(null); // vehículos releídos tras el alta (ya con su nº de BC)
    const lista = (x) => (x || []).map(asVeh).filter((v) => v.modelo || v.bc_ps);
    const vs = lista(vsBD || cli.vehiculos);
    const matCaso = normMat(caso.vehiculo);
    const [vi, setVi] = useState(() => { const i = vs.findIndex((v) => normMat(v.matricula) && matCaso.includes(normMat(v.matricula))); return i >= 0 ? i : 0; });
    const llamar = async (ejecutar, no, veh) => {
      const body = { oferta: doc.no, cliente_no: no, caso_id: caso.id, ejecutar,
        ...(veh ? (veh.bc_ps ? { producto_servicio: veh.bc_ps } : { vehiculo: { modelo: veh.modelo || "", matricula: veh.matricula || "", bastidor: veh.bastidor || "" } }) : {}) };
      const { data, error } = await sb().functions.invoke("bc-oferta-cliente", { body });
      let res = data;
      if (error) { try { res = error.context && (await error.context.json()); } catch (e) {} if (!res) res = { error: error.message }; }
      return res || { error: "Sin respuesta" };
    };
    // 1) Si el cliente no está en BC, se da de alta (con sus vehículos y control de duplicados); 2) se lee la oferta y se enseña el resumen.
    const preparar = async (forzar) => {
      let no = bcNo, vlist = vs, alta = "";
      if (!no) {
        setSt({ cargando: "Dando de alta el cliente y su vehículo en BC…" });
        const res = await enviarABC(cli.id, !!forzar);
        if (res.duplicados) { setSt({ dup: res.duplicados }); return; }
        if (!res.ok) { setSt({ err: "No se pudo dar de alta el cliente en BC: " + (res.error || "error") }); return; }
        const { data } = await sb().from("crm_clientes").select("bc_no,vehiculos").eq("id", cli.id).single();
        no = (data && data.bc_no) || res.bc_no; vlist = lista(data && data.vehiculos);
        setBcNo(no); setVsBD(data && data.vehiculos);
        alta = `Cliente dado de alta en BC como ${no}.` + (res.vehiculos && res.vehiculos.length ? " " + res.vehiculos.join(" · ") + "." : "");
      }
      setSt({ cargando: "Leyendo la oferta en BC…", alta });
      const veh = vlist[vi] || vlist[0];
      const r = await llamar(false, no, veh);
      setSt(r.error ? { err: r.error, alta } : r.yaEstaba ? { ok: "La oferta ya está a nombre de este cliente." } : { plan: r.resumen, no, veh, alta });
    };
    const hacer = async () => {
      const { no, veh, alta } = st;
      setSt({ trabajando: true, alta });
      const r = await llamar(true, no, veh);
      if (r.error) { setSt({ err: r.error, alta }); return; }
      if (veh && !veh.bc_ps && r.vehiculo) { // el vehículo nuevo de BC queda en la ficha
        const { data } = await sb().from("crm_clientes").select("vehiculos").eq("id", cli.id).single();
        const nv = ((data && data.vehiculos) || []).map((v) => (mismoVeh(v, veh) ? { ...asVeh(v), bc_ps: r.vehiculo } : v));
        await sb().from("crm_clientes").update({ vehiculos: nv }).eq("id", cli.id);
      }
      const msg = { ok: (alta ? alta + " " : "") + `Hecho: ${doc.no} ya está a nombre de ${r.cliente}${r.vehiculo ? " con el vehículo " + r.vehiculo : ""}. ${(r.lineas || []).length} líneas · ${eur(r.totalDesp)}` + (r.cuadra ? " (igual que antes)." : ` (ANTES ${eur(r.totalAntes)}: revísala en BC).`), aviso: !r.cuadra };
      setSt(msg); onHecho && onHecho(msg);
    };
    const cajita = { background: CH.azul.bg, border: `1px solid ${CH.azul.bd}`, borderRadius: "10px", padding: "10px 12px", fontSize: "13px", margin: "6px 0" };
    if (st && st.ok) return h("div", { "data-crm-pasar-ok": "1", style: { ...cajita, background: st.aviso ? CH.ambar.bg : CH.verde.bg, borderColor: st.aviso ? CH.ambar.bd : CH.verde.bd } }, st.ok);
    const altaTxt = st && st.alta ? h("div", { style: { color: T.ok, marginBottom: "6px" } }, st.alta) : null;
    return h("div", { "data-crm-pasar": doc.no, style: cajita },
      st && st.dup ? h(React.Fragment, null,
          h("div", { style: { marginBottom: "6px" } }, "En BC ya hay clientes que coinciden con este (teléfono, email o NIF):"),
          st.dup.map((x) => h("div", { key: x.no, style: { fontSize: "12.5px" } }, h("b", { style: { fontFamily: "'JetBrains Mono', monospace" } }, x.no), ` · ${x.nombre || ""}`, [x.telefono, x.movil, x.email, x.ciudad].filter(Boolean).length ? " · " + [x.telefono, x.movil, x.email, x.ciudad].filter(Boolean).join(" · ") : "")),
          h("div", { style: { fontSize: "12.5px", color: T.inkSoft, margin: "6px 0 8px" } }, "Si es el mismo, vincúlalo desde su ficha («Ya existe en BC: vincular») y vuelve aquí. Si es otro, créalo igualmente."),
          h("div", { style: { display: "flex", gap: "8px", flexWrap: "wrap" } },
            onCliente ? h("button", { "data-crm-pasar-ficha": "1", onClick: () => onCliente(cli.id), style: btn(T, "p") }, "Abrir la ficha del cliente") : null,
            h("button", { "data-crm-pasar-forzar": "1", onClick: () => preparar(true), style: btn(T) }, "Es otro: crearlo igualmente"),
            h("button", { onClick: () => setSt(null), style: btn(T) }, "Cancelar")))
      : !st || st.err ? h(React.Fragment, null,
        altaTxt,
        h("div", { style: { marginBottom: "8px" } }, "Esta oferta está a nombre de ", h("b", null, doc.cliente_nombre || doc.cliente_no), ". Cuando el cliente acepte, revisa sus datos y su vehículo en la ficha y pásala a ", h("b", null, nombreCli(cli)), " sin cambiar su número",
          bcNo ? ": se cambian el cliente y el vehículo y se vuelven a escribir las mismas líneas." : ": primero se da de alta en BC con su vehículo, y luego se cambian el cliente y el vehículo de la oferta y se vuelven a escribir las mismas líneas."),
        vs.length > 1 ? h("div", { style: { display: "flex", gap: "6px", flexWrap: "wrap", marginBottom: "8px" } }, vs.map((v, i) => h("button", { key: i, onClick: () => setVi(i), style: i === vi ? btn(T, "p") : btn(T, "s") }, vehTxt(v)))) : null,
        !vs.length ? h("div", { style: { color: T.warn, marginBottom: "8px" } }, "La ficha del cliente no tiene vehículo: se cambiará solo el cliente (añade el vehículo en su ficha si quieres ponerlo también).") : null,
        h("button", { "data-crm-pasar-ver": "1", onClick: () => preparar(false), style: btn(T, "p") }, bcNo ? "Pasar al cliente real…" : "Dar de alta en BC y pasar al cliente real…"),
        st && st.err ? h("div", { style: { color: T.danger, marginTop: "6px" } }, st.err) : null)
      : st.cargando ? h(React.Fragment, null, altaTxt, h("span", { style: { color: T.inkSoft } }, st.cargando))
      : st.trabajando ? h(React.Fragment, null, altaTxt, h("span", { style: { color: T.inkSoft } }, "Cambiando el cliente y volviendo a escribir las líneas… (tarda unos segundos)"))
      : h(React.Fragment, null,
          altaTxt,
          h("div", { style: { marginBottom: "6px" } }, h("b", null, doc.no), `: ${st.plan.de} → `, h("b", null, st.plan.a), st.veh ? ` · vehículo ${vehTxt(st.veh)}${st.veh.bc_ps ? " (" + st.veh.bc_ps + ")" : " (se crea en BC)"}` : ""),
          h("div", { style: { fontSize: "12.5px", marginBottom: "6px" } }, st.plan.lineas.map((l) => h("div", { key: l.Line_No }, `${l.Quantity} × ${l.Description} · ${eur(l.Amount_Including_VAT)}`)), h("div", { style: { fontWeight: 700, marginTop: "2px" } }, `Total ${eur(st.plan.total)}`)),
          h("div", { style: { fontSize: "12px", color: T.inkSoft, marginBottom: "8px" } }, "Antes de tocar nada se guarda una copia de las líneas en la bitácora del caso."),
          h("div", { style: { display: "flex", gap: "8px" } }, h("button", { "data-crm-pasar-si": "1", onClick: hacer, style: btn(T, "p") }, "Sí, pasarla"), h("button", { onClick: () => setSt(null), style: btn(T) }, "Cancelar"))));
  }

  function CasoPanel({ T, F, caso, bcServ, vinculados, sugerencia, syncAhora, sincronizando, onRefresh, onClose, onSaved, onCliente }) {
    const [pasado, setPasado] = useState(null); // aviso de «Pasar al cliente real» hecho
    // Saldo a favor del cliente en BC (cobros o abonos sin aplicar, anticipos sin gastar, también si se traspasaron a otra ficha)
    const [saldoBC, setSaldoBC] = useState(null);
    const docClis = (bcServ || []).filter((x) => docsDeCaso(caso).flatMap((y) => [norm(y.oferta), norm(y.pedido)]).filter(Boolean).includes(norm(x.no))).map((x) => x.cliente_no);
    const cliKey = [...new Set([caso.cliente && caso.cliente.bc_no, ...docClis].filter(Boolean))].join(",");
    useEffect(() => { let vivo = true; setSaldoBC(null);
      if (!cliKey || !sb() || !sb().functions || caso.sin_bc) return;
      setSaldoBC({ cargando: true });
      sb().functions.invoke("bc-saldo", { body: { clientes: cliKey.split(",") } }).then(({ data, error }) => { if (vivo) setSaldoBC(error || !data || data.error ? { err: true } : data); }).catch(() => { if (vivo) setSaldoBC({ err: true }); });
      return () => { vivo = false; }; }, [cliKey, caso.sin_bc]);
    const favor = saldoBC && saldoBC.total > 0 ? Number(saldoBC.total) : 0;
    const [cobro, setCobro] = useState(null); // cobro sin documento de BC: { importe, metodo, concepto }
    const [altaMsg, setAltaMsg] = useState(null); // null | "trabajando" | { txt, dup }
    const [ofertaBC, setOfertaBC] = useState(false);
    const [ev, setEv] = useState([]);
    const [guardando, setGuardando] = useState(false); const [cuentaTrab, setCuentaTrab] = useState(0);
    const [msg, setMsg] = useState("");
    const [pend, setPend] = useState(null); // paso que necesita un dato (cita)
    const [citaTmp, setCitaTmp] = useState(""); const [mecTmp, setMecTmp] = useState(null);
    const [pasando, setPasando] = useState(false);
    const [cerrando, setCerrando] = useState(false); const [cambiando, setCambiando] = useState(false); const [standbyAbierto, setStandbyAbierto] = useState(false); const [envioPend, setEnvioPend] = useState(null);
    const [d, setD] = useState({});
    useEffect(() => { setD({ proxima_accion: caso.proxima_accion || "", responsable: caso.responsable || "", fecha_limite: toLocalInput(caso.fecha_limite), oferta_bc: caso.oferta_bc || "", pedido_bc: caso.pedido_bc || "", factura_bc: caso.factura_bc || "", senal_importe: caso.senal_importe ?? "",
      vehiculos_extra: Array.isArray(caso.vehiculos_extra) ? caso.vehiculos_extra : [],
      garantia_fabricante: caso.garantia_fabricante || "", garantia_reclamacion: caso.garantia_reclamacion || "", garantia_cubre: caso.garantia_cubre || "", garantia_no_cubre: caso.garantia_no_cubre || "", piezas_previstas: caso.piezas_previstas || "", cita_at: toLocalInput(caso.cita_at), horas_estimadas: caso.horas_estimadas != null ? String(caso.horas_estimadas) : "", vehiculo: caso.vehiculo || "", tipo: caso.tipo || "", canal: caso.canal || "", consulta: caso.consulta || "" }); }, [caso.id, caso.updated_at]);
    const cargarEv = async () => { const { data } = await sb().from("crm_eventos").select("*").eq("caso_id", caso.id).order("at", { ascending: false }).limit(300); setEv((data || []).filter((e) => !BITACORA.includes(e.tipo))); };
    useEffect(() => { cargarEv(); }, [caso.id, caso.updated_at]);

    const guardar = async (patch, texto) => {
      setGuardando(true); setMsg("");
      if (caso.standby_at && patch.estado && patch.estado !== caso.estado) patch = { ...patch, standby_at: null, standby_motivo: null }; // si avanza de paso, sale del standby
      const p = {}; Object.keys(patch).forEach((k) => { p[k] = patch[k] === NOW ? new Date().toISOString() : patch[k]; });
      const { data, error } = await sb().from("crm_casos").update(p).eq("id", caso.id).select("*, cliente:crm_clientes(*)").single();
      setGuardando(false);
      if (error) { setMsg("No se pudo guardar: " + error.message); return false; }
      onSaved(data); if (texto) setMsg(texto); return true;
    };
    const pasar = async () => {
      setPasando(true); setMsg("");
      try { const r = await pasarAGarantias(caso); onSaved(r.caso); abrirExpediente(r.gid); }
      catch (e) { setMsg("No se pudo pasar a Garantías: " + (e.message || e)); }
      setPasando(false);
    };
    const paso = async (s) => {
      if (s.to === "en_garantias") return pasar();
      if (s.to === "cita_asignada" && !pend) { setPend(s); setCitaTmp(d.cita_at || ""); return; }
      if (s.envio) { setEnvioPend(s); return; } // pide agencia, nº de seguimiento y dirección
      if (s.to === "concluido") { const { data: tp } = await sb().from("caso_trabajos").select("descripcion").eq("caso_id", caso.id).eq("anulado", false).is("hecho_at", null);
        if ((tp || []).length && !window.confirm(`Quedan ${tp.length} trabajo${tp.length > 1 ? "s" : ""} sin marcar como hecho${tp.length > 1 ? "s" : ""}: ${tp.map((x) => x.descripcion).join(" · ")}. ¿Concluir igualmente?`)) return; }
      const patch = { estado: s.to, recordar_at: null, ...(s.set || {}) };
      if (est(s.to).fin) patch.cerrado_at = NOW;
      if (s.to === "cita_asignada") patch.cita_at = fromLocalInput(citaTmp);
      if (await guardar(patch)) { if (s.to === "cita_asignada" && mecTmp) { await ponerMecanico({ caso_id: caso.id }, mecTmp); onRefresh && onRefresh(); } setPend(null); setMecTmp(null); }
    };
    const guardarDatos = () => {
      const p = {};
      const map = { proxima_accion: (v) => v || null, responsable: (v) => v || null, fecha_limite: fromLocalInput, oferta_bc: (v) => norm(v) || null, pedido_bc: (v) => norm(v) || null, factura_bc: (v) => norm(v) || null, senal_importe: (v) => (v === "" ? null : Number(String(v).replace(",", "."))),
        garantia_fabricante: (v) => v || null, garantia_reclamacion: (v) => v || null, garantia_cubre: (v) => v || null, garantia_no_cubre: (v) => v || null, piezas_previstas: (v) => v || null, cita_at: fromLocalInput, horas_estimadas: (v) => (v === "" || v == null ? null : Number(String(v).replace(",", "."))), vehiculo: (v) => v || null, tipo: (v) => v || null, canal: (v) => v || null, consulta: (v) => (String(v || "").trim() || null) };
      Object.keys(map).forEach((k) => { const v = map[k](d[k]); const old = caso[k] == null ? null : caso[k]; const same = /_at$|fecha_limite/.test(k) ? (v ? Math.floor(new Date(v).getTime() / 6e4) : null) === (old ? Math.floor(new Date(old).getTime() / 6e4) : null) : String(v ?? "") === String(old ?? ""); if (!same) p[k] = v; });
      const ex = (d.vehiculos_extra || []).map((x) => String(x || "").trim()).filter(Boolean);
      if (JSON.stringify(ex) !== JSON.stringify(Array.isArray(caso.vehiculos_extra) ? caso.vehiculos_extra : [])) p.vehiculos_extra = ex;
      if (!Object.keys(p).length) { setMsg("No hay cambios."); return; }
      const aGar = p.tipo && tieneGar(p.tipo) && !tieneGar(caso.tipo) && !est(caso.estado).fin;
      guardar(p, aGar ? "Guardado. Pasa el caso a Garantías con el botón de la caja Garantía." : "Guardado.");
    };
    const avisarAna = async () => {
      const cli = nombreCli(caso.cliente), docNo = caso.pedido_bc || caso.oferta_bc || "sin nº BC";
      const txt = `Hola Ana, ha llegado el comprobante de la señal de ${cli} (${docNo})` + (caso.senal_importe ? `: ${eur(caso.senal_importe)}` : "") + (caso.senal_comprobante_at ? `, recibido el ${fFecha(caso.senal_comprobante_at)}` : "") + ".";
      window.open(`https://wa.me/${ANA_TEL}?text=${encodeURIComponent(txt)}`, "_blank", "noopener");
      await guardar({ senal_aviso_at: NOW, ...(caso.estado === "comprobante_recibido" ? { estado: "contabilidad_avisada" } : {}) }, "WhatsApp a Ana abierto y aviso registrado.");
    };
    const cerrar = async (modo, mot, nota) => {
      const txt = `${mot}: ${nota}`;
      await sb().from("crm_eventos").insert({ tipo: "bitacora", detalle: { clase: "nota" }, texto: `${modo === "descartar" ? "Caso descartado" : "Caso cerrado sin completar"} · ${txt}`, caso_id: caso.id, cliente_id: caso.cliente_id });
      if (await guardar({ estado: modo === "descartar" ? "descartado" : "cerrado", cerrado_at: NOW, recordar_at: null, motivo_cierre: txt }, modo === "descartar" ? "Caso descartado." : "Caso cerrado.")) setCerrando(false);
    };
    const cambiarPaso = async (to, nota, cita) => {
      await sb().from("crm_eventos").insert({ tipo: "bitacora", detalle: { clase: "nota" }, texto: `Paso cambiado a mano: ${est(caso.estado).l} → ${est(to).l}` + (nota ? ` · ${nota}` : ""), caso_id: caso.id, cliente_id: caso.cliente_id });
      const p = { estado: to, recordar_at: null };
      if (est(caso.estado).fin) { p.cerrado_at = null; p.motivo_cierre = null; }
      if (cita) p.cita_at = cita;
      if (await guardar(p, `Caso llevado a "${est(to).l}".`)) setCambiando(false);
    };

    const s = est(caso.estado), fi = RECORRIDO.indexOf(s.f);
    const oferta = caso.oferta_bc && bcServ.find((x) => x.tipo === "oferta" && norm(x.no) === norm(caso.oferta_bc));
    // Saldo a favor en BC: se mira siempre que el cliente esté en BC; si lo hay, se descuenta de lo que queda por cobrar
    const saldoView = () => {
      if (!saldoBC) return null;
      if (saldoBC.cargando) return h("div", { "data-crm-saldo": "cargando", style: { fontSize: "12px", color: T.inkFaint, marginTop: "8px" } }, "Comprobando si el cliente tiene saldo a favor en BC…");
      if (saldoBC.err) return h("div", { "data-crm-saldo": "error", style: { fontSize: "12px", color: T.inkFaint, marginTop: "8px" } }, "No se pudo comprobar el saldo a favor en BC.");
      const xs = (saldoBC.items || []).filter((x) => x.tipo !== "anticipo_usado");
      if (!xs.length) return h("div", { "data-crm-saldo": "0", style: { fontSize: "12px", color: T.inkSoft, marginTop: "8px" } }, "Sin saldo a favor en BC.");
      const docAct = (bcServ || []).find((x) => norm(x.no) === norm(caso.pedido_bc)) || (bcServ || []).find((x) => norm(x.no) === norm(caso.oferta_bc));
      const otraFicha = xs.filter((x) => docAct && x.cliente !== docAct.cliente_no);
      const fd = (x) => (x ? String(x).slice(8, 10) + "/" + String(x).slice(5, 7) + "/" + String(x).slice(0, 4) : "");
      return h("div", { "data-crm-saldo": String(saldoBC.total), style: { marginTop: "10px", background: CH.ambar.bg, border: `1px solid ${CH.ambar.bd}`, borderRadius: "10px", padding: "10px 12px", fontSize: "13px" } },
        h("div", { style: { fontWeight: 800, fontSize: "15px", marginBottom: "4px" } }, `💶 SALDO A FAVOR EN BC: ${eur(saldoBC.total)}`),
        xs.map((x, i) => h("div", { key: i, style: { fontSize: "12.5px" } }, `${x.tipo === "anticipo" ? "Anticipo" : "Saldo"} ${x.doc} · ${fd(x.fecha)} · ${eur(x.importe)} · a nombre de `, h("b", null, `${x.nombre || x.cliente} (${x.cliente})`), x.via ? ` · ${x.via}` : "", h("div", { style: { color: T.inkSoft } }, x.nota))),
        h("div", { style: { fontSize: "12px", marginTop: "6px" } }, "Se descuenta de lo que queda por cobrar (recuadro Pagos). Confírmalo con contabilidad antes de facturar."),
        otraFicha.length ? h("div", { style: { fontSize: "12px", marginTop: "4px", color: T.danger, fontWeight: 700 } }, `Ojo: el saldo está a nombre de ${[...new Set(otraFicha.map((x) => x.nombre || x.cliente))].join(", ")} y el documento de este caso está a nombre de ${docAct.cliente_nombre || docAct.cliente_no}. Para descontarlo, el pedido y la factura tienen que ir al mismo cliente.`) : null);
    };
    const pedido = caso.pedido_bc && bcServ.find((x) => x.tipo === "pedido" && norm(x.no) === norm(caso.pedido_bc));
    // Trabajo cobrado sin documento de BC (sin oferta, pedido ni factura): p. ej. un test de estanqueidad en efectivo
    const METODOS = [["efectivo", "Efectivo"], ["tarjeta", "Tarjeta"], ["bizum", "Bizum"], ["transferencia", "Transferencia"]];
    const cobroSinBC = () => {
      if (caso.sin_bc && caso.pagado_at) return h(Box, { T }, h(Lbl, { T }, "Cobro sin documento de BC"),
        h("div", { "data-crm-cobrado-sinbc": "1", style: { padding: "9px 12px", borderRadius: "10px", background: "#DCFCE7", border: "1px solid #4ADE80", color: "#166534", display: "flex", justifyContent: "space-between", alignItems: "center", gap: "8px", flexWrap: "wrap" } },
          h("span", null, h("b", { style: { fontSize: "15px" } }, `✓ COBRADO ${caso.saldo_pagado != null ? eur(caso.saldo_pagado) : ""}`), ` · ${lbl(METODOS, caso.cobro_metodo || "efectivo").toLowerCase()} · ${fFechaHora(caso.pagado_at)}`,
            h("div", { style: { fontSize: "12px", fontWeight: 600 } }, (caso.cobro_concepto ? caso.cobro_concepto + " · " : "") + "sin oferta, pedido ni factura de BC")),
          h("button", { "data-crm-cobro-deshacer": "1", disabled: guardando, onClick: () => { if (window.confirm("¿Quitar el cobro registrado? Queda en el historial.")) guardar({ sin_bc: false, pagado_at: null, saldo_pagado: null, cobro_metodo: null, cobro_concepto: null }, "Se quita el cobro sin documento de BC."); }, style: { ...btn(T, "s"), padding: "3px 10px", fontSize: "12px" } }, "Deshacer")));
      if (!cobro) return h("button", { "data-crm-cobro-sinbc": "1", onClick: () => setCobro({ importe: "", metodo: "efectivo", concepto: lbl(TIPOS, caso.tipo) || "" }), style: { ...btn(T, "s"), alignSelf: "flex-start" } }, "💶 Registrar un cobro sin documento de BC (efectivo…)");
      const imp = Number(String(cobro.importe || "").replace(/\./g, (m, i, t) => (t.includes(",") ? "" : m)).replace(",", "."));
      return h(Box, { T }, h(Lbl, { T }, "Cobro sin documento de BC"),
        h("div", { style: { fontSize: "12.5px", color: T.inkSoft, marginBottom: "8px" } }, "Para trabajos que se cobran sin oferta, pedido ni factura de BC (p. ej. un test de estanqueidad en efectivo). Queda registrado como cobro del caso, marcado «sin documento de BC»."),
        h("div", { style: { display: "grid", gridTemplateColumns: "140px 1fr", gap: "8px", alignItems: "end" } },
          h(Field, { T, label: "Importe cobrado (€)" }, h("input", { "aria-label": "Importe cobrado", value: cobro.importe, inputMode: "decimal", onChange: (e) => setCobro({ ...cobro, importe: e.target.value }), style: { ...I, textAlign: "right" } })),
          h(Field, { T, label: "Concepto" }, h("input", { "aria-label": "Concepto del cobro", value: cobro.concepto, onChange: (e) => setCobro({ ...cobro, concepto: e.target.value }), placeholder: "p. ej. Test de estanqueidad", style: I }))),
        h("div", { style: { display: "flex", gap: "6px", flexWrap: "wrap", margin: "8px 0" } }, METODOS.map(([k, l]) => h("button", { key: k, "data-crm-cobro-metodo": k, onClick: () => setCobro({ ...cobro, metodo: k }), style: cobro.metodo === k ? btn(T, "p") : btn(T, "s") }, l))),
        h("div", { style: { display: "flex", gap: "8px" } },
          h("button", { "data-crm-cobro-ok": "1", disabled: guardando || !(imp > 0), onClick: async () => {
              const ok = await guardar({ sin_bc: true, pagado_at: NOW, saldo_pagado: Math.round(imp * 100) / 100, cobro_metodo: cobro.metodo, cobro_concepto: cobro.concepto.trim() || null },
                `Cobrado ${eur(imp)} en ${lbl(METODOS, cobro.metodo).toLowerCase()} sin documento de BC` + (cobro.concepto.trim() ? `: ${cobro.concepto.trim()}` : "") + ".");
              if (ok) { await sb().from("crm_eventos").insert({ tipo: "bitacora", detalle: { clase: "nota" }, texto: `💶 Cobrado ${eur(imp)} en ${lbl(METODOS, cobro.metodo).toLowerCase()} sin documento de BC` + (cobro.concepto.trim() ? ` (${cobro.concepto.trim()})` : ""), caso_id: caso.id, cliente_id: caso.cliente_id }); setCobro(null); cargarEv(); }
            }, style: btn(T, "p") }, "Registrar cobro"),
          h("button", { onClick: () => setCobro(null), style: btn(T) }, "Cancelar")));
    };
    const enBC = !!(caso.cliente && caso.cliente.bc_no);
    const propios = new Set([...claveDocs(caso), ...claveQuitados(caso)]);
    const docsCli = enBC ? bcServ.filter((x) => x.cliente_no === caso.cliente.bc_no && x.activo && !propios.has(x.tipo + ":" + norm(x.no)) && !(vinculados && vinculados.has(x.tipo + ":" + norm(x.no)))) : [];
    const docsOtros = docsCli.filter((x) => !(sugerencia && sugerencia.doc.no === x.no && sugerencia.tipo === x.tipo));
    const esExtra = (x) => (x.tipo === "oferta" ? !!(caso.oferta_bc || caso.pedido_bc) : !!caso.pedido_bc);
    const vincular = (x) => {
      if (esExtra(x)) return guardar({ docs_extra: [...docsExtra(caso), { [x.tipo]: x.no }] }, `${x.tipo === "oferta" ? "Oferta" : "Pedido"} ${x.no} añadido al caso como otro documento. Se cobra todo junto.`);
      const p = x.tipo === "oferta" ? { oferta_bc: x.no } : { pedido_bc: x.no };
      if (x.tipo === "oferta" && caso.estado === "presupuesto_por_hacer") p.estado = "presupuesto_hecho";
      guardar(p, `${x.tipo === "oferta" ? "Oferta" : "Pedido"} ${x.no} vinculado.` + (p.estado ? " Estado: Presupuesto hecho." : ""));
    };
    const altaDesdeCaso = async () => {
      setAltaMsg("trabajando");
      const res = await enviarABC(caso.cliente_id, false);
      if (res.duplicados) { setAltaMsg({ txt: "En BC ya hay clientes que coinciden. Revísalo en la ficha antes de crear otro.", dup: true }); return; }
      if (res.ok) { setAltaMsg({ txt: `Dado de alta en BC como ${res.bc_no}.` + (res.vehiculos && res.vehiculos.length ? " " + res.vehiculos.join(" · ") : "") }); onRefresh && onRefresh(); return; }
      setAltaMsg({ txt: "No se pudo: " + (res.error || "error"), err: true });
    };
    const verSenal = caso.rama === "A" || /senal|comprobante|contabilidad/.test(caso.estado) || caso.senal_comprobante_at || (caso.senal_importe != null && !caso.oferta_bc && !caso.pedido_bc);
    const verGar = /^garantia_|cobertura/.test(caso.estado) || !!caso.garantia_resultado; // casos antiguos con el flujo de garantía dentro de Casos
    const set = (k) => (e) => setD((x) => ({ ...x, [k]: e.target.value }));
    const I = inp(T);
    const docBox = (titulo, campo, doc) => h("div", { style: { padding: "6px 0", borderTop: `1px solid ${T.border}` } },
      h(Row, { T, k: titulo }, h("span", { style: { display: "inline-flex", gap: "6px", alignItems: "center" } },
        h("input", { value: d[campo] || "", onChange: set(campo), placeholder: "nº en BC", style: { ...I, width: "150px", padding: "5px 8px", fontFamily: "'JetBrains Mono', monospace", fontSize: "13px", textAlign: "right" } }),
        caso[campo] ? h("button", { "data-crm-quitar-principal": campo, disabled: guardando, title: "Quitar este documento del caso (en BC no se toca)", onClick: () => quitarPrincipal(campo), style: { ...btn(T, "s"), padding: "3px 9px", color: T.inkSoft } }, "×") : null)),
      doc ? h(React.Fragment, null,
        doc.cliente_no && (!caso.cliente || doc.cliente_no !== caso.cliente.bc_no) ? h(Row, { T, k: "A nombre de (en BC)" }, h(Chip, { c: "ambar" }, doc.cliente_nombre || doc.cliente_no)) : null,
        doc.tipo === "oferta" && doc.activo && caso.cliente && doc.cliente_no && doc.cliente_no !== caso.cliente.bc_no && !caso.pedido_bc
          && (doc.cliente_no === "C00074" || /clientes\s+varios/i.test(doc.cliente_nombre || "")) // solo ofertas hechas a «Clientes Varios»
          ? h(PasarClienteReal, { key: doc.no + (caso.cliente.bc_no || ""), T, caso, doc, onCliente, onHecho: async (m) => { setPasado(m); if (syncAhora) await syncAhora(); onRefresh && onRefresh(); } }) : null,
        pasado && doc.tipo === "oferta" ? h("div", { "data-crm-pasar-ok": "1", style: { background: pasado.aviso ? CH.ambar.bg : CH.verde.bg, border: `1px solid ${pasado.aviso ? CH.ambar.bd : CH.verde.bd}`, borderRadius: "10px", padding: "8px 12px", fontSize: "13px", margin: "6px 0" } }, pasado.ok) : null,
        h(Row, { T, k: "Estado en BC" }, doc.activo ? (doc.estado_lanzamiento && doc.tipo === "pedido" ? `${doc.estado || "—"} · ${doc.estado_lanzamiento}` : doc.estado || "—") : (doc.tipo === "oferta" && caso.pedido_bc ? h(Chip, { c: "verde" }, `Convertida en el pedido ${caso.pedido_bc}`) : doc.tipo === "pedido" && caso.factura_bc ? h(Chip, { c: "verde" }, `Facturado: ${caso.factura_bc}`) : h(Chip, null, "Ya no está en BC (convertido o registrado)"))),
        h(Row, { T, k: "Importe" }, `${eur(doc.importe)} · `, h("b", null, `${eur(doc.importe_iva)} IVA incl.`)),
        doc.visto_at ? h("div", { "data-crm-bc-hora": "1", style: { fontSize: "11.5px", color: T.inkSoft, textAlign: "right" } }, `Dato de BC de las ${new Date(doc.visto_at).toLocaleTimeString("es-ES", { hour: "2-digit", minute: "2-digit" })}${(Date.now() - new Date(doc.visto_at)) > 864e5 ? " del " + new Date(doc.visto_at).toLocaleDateString("es-ES") : ""}. Si la acabas de cambiar en BC, pulsa «↻ Actualizar desde BC».`) : null)
        : caso[campo] ? h("div", { style: { fontSize: "12px", color: T.warn, textAlign: "right" } }, "No encontrado en BC (se sincroniza cada 10 min)") : null);

    // Factura de servicio de BC (se vincula sola cuando el pedido se registra; también a mano)
    const [fac, setFac] = useState(null);
    useEffect(() => { let vivo = true; if (!caso.factura_bc) { setFac(null); return; }
      sb().from("bc_facturas_servicio").select("*").eq("no", norm(caso.factura_bc)).maybeSingle().then(({ data }) => { if (vivo) setFac(data || false); }); return () => { vivo = false; }; }, [caso.factura_bc, caso.updated_at]);
    const facturaBox = () => (caso.pedido_bc || caso.factura_bc) ? h("div", { "data-crm-factura": "1", style: { padding: "6px 0", borderTop: `1px solid ${T.border}` } },
      h(Row, { T, k: "Factura de servicio" }, h("span", { style: { display: "inline-flex", gap: "6px", alignItems: "center" } },
        h("input", { "data-crm-factura-no": "1", value: d.factura_bc || "", onChange: set("factura_bc"), placeholder: "se vincula sola", style: { ...I, width: "150px", padding: "5px 8px", fontFamily: "'JetBrains Mono', monospace", fontSize: "13px", textAlign: "right" } }),
        caso.factura_bc ? h("button", { "data-crm-quitar-principal": "factura_bc", disabled: guardando, title: "Quitar esta factura del caso (en BC no se toca)", onClick: () => quitarPrincipal("factura_bc"), style: { ...btn(T, "s"), padding: "3px 9px", color: T.inkSoft } }, "×") : null)),
      fac ? h(React.Fragment, null,
          h(Row, { T, k: "Fecha" }, fFecha(fac.fecha)),
          h(Row, { T, k: "Importe" }, h("b", null, `${eur(fac.importe_iva)} IVA incl.`)),
          h(Row, { T, k: "Cobro en BC" }, fac.cobrada ? h(Chip, { c: "verde" }, "✓ Cobrada")
            : esPeritaje(caso) && caso.franquicia != null ? h("span", { "data-crm-cobro-bc": "seguro", style: { display: "inline-flex", flexDirection: "column", alignItems: "flex-end", gap: "3px" } },
                h(Chip, { c: caso.franquicia_pagada_at ? "verde" : "ambar" }, caso.franquicia_pagada_at ? "✓ Cliente pagó la franquicia" : `Cliente: franquicia ${eur(caso.franquicia)} pendiente`),
                h(Chip, { c: caso.seguro_pagado_at ? "verde" : "ambar" }, caso.seguro_pagado_at ? "✓ Seguro pagado" : `Seguro: ${eur(Math.round((Number(fac.importe_iva) - Number(caso.franquicia)) * 100) / 100)} pendiente`),
                caso.franquicia_pagada_at && caso.seguro_pagado_at ? h("span", { style: { fontSize: "11.5px", fontWeight: 600, color: CH.ambar.fg } }, `En BC falta registrar el cobro (${eur(fac.pendiente)})`) : null)
            : caso.pagado_at ? h("span", { "data-crm-cobro-bc": "falta", style: { display: "inline-flex", flexDirection: "column", alignItems: "flex-end", gap: "3px" } },
                h(Chip, { c: "verde" }, "✓ Pagado por el cliente"),
                h("span", { style: { fontSize: "11.5px", fontWeight: 600, color: CH.ambar.fg, textAlign: "right" } }, `En BC falta registrar el cobro (${eur(fac.pendiente)})`))
            : h(Chip, { c: "ambar" }, `Pendiente de cobro ${eur(fac.pendiente)}`)))
        : caso.factura_bc ? h("div", { style: { fontSize: "12px", color: T.warn, textAlign: "right" } }, fac === false ? "No encontrada en BC (se sincroniza cada 10 min)" : "Buscando…")
        : pedido && pedido.activo === false ? h("div", { style: { fontSize: "12px", color: T.inkSoft, textAlign: "right" } }, "El pedido ya no está abierto en BC: la factura se vinculará sola en cuanto aparezca.")
        : h("div", { style: { fontSize: "12px", color: T.inkSoft, textAlign: "right" } }, "Se vinculará sola cuando el pedido se registre en BC.")) : null;
    // Otros documentos de BC del caso (p. ej. una oferta por cada vehículo): se suman y se cobra todo junto
    const extras = docsExtra(caso), multi = extras.length > 0;
    const facKey = extras.map((x) => x.factura).filter(Boolean).map(norm).join(",");
    const [facsExtra, setFacsExtra] = useState({});
    useEffect(() => { let vivo = true; if (!facKey) { setFacsExtra({}); return; }
      sb().from("bc_facturas_servicio").select("*").in("no", facKey.split(",")).then(({ data }) => { if (vivo) setFacsExtra(Object.fromEntries((data || []).map((x) => [norm(x.no), x]))); }); return () => { vivo = false; }; }, [facKey, caso.updated_at]);
    const bcDe = (tipo, no) => (no && (bcServ || []).find((x) => x.tipo === tipo && norm(x.no) === norm(no))) || null;
    const filasTotal = docsDeCaso(caso).map((x, i) => {
      const f = i === 0 && caso.factura_bc ? fac || null : x.factura ? facsExtra[norm(x.factura)] || null : null, pe = bcDe("pedido", x.pedido), of = bcDe("oferta", x.oferta);
      const imp = f && f.importe_iva != null ? Number(f.importe_iva) : pe && pe.importe_iva != null ? Number(pe.importe_iva) : of && of.importe_iva != null ? Number(of.importe_iva) : null;
      return { no: f ? f.no : pe ? pe.no : of ? of.no : x.factura || x.pedido || x.oferta, que: f ? "Factura" : pe ? "Pedido" : "Oferta", imp, soloOferta: !f && !pe };
    });
    const totalCaso = multi ? (filasTotal.every((r) => r.imp == null) ? null : Math.round(filasTotal.reduce((a, r) => a + (r.imp || 0), 0) * 100) / 100) : null;
    // Quitar del caso la oferta, el pedido o la factura principal. En BC no se toca nada; queda en docs_quitados para que la
    // vinculación automática no lo vuelva a poner. Si la casilla principal queda vacía, el primer documento añadido pasa a principal.
    const quitarPrincipal = (campo) => {
      const no = caso[campo], tipo = campo === "oferta_bc" ? "oferta" : campo === "pedido_bc" ? "pedido" : "factura";
      const nom = tipo === "oferta" ? "la oferta" : tipo === "pedido" ? "el pedido" : "la factura";
      const conFac = campo === "pedido_bc" && caso.factura_bc; // la factura de ese pedido se va con él
      if (!no || !window.confirm(`¿Quitar ${nom} ${no}${conFac ? ` y su factura ${caso.factura_bc}` : ""} de este caso?\n\nEn BC no se toca nada. Queda en el historial y no se volverá a vincular sola.`)) return;
      const at = new Date().toISOString();
      const p = { [campo]: null, docs_quitados: [...(Array.isArray(caso.docs_quitados) ? caso.docs_quitados : []), { tipo, no, at }, ...(conFac ? [{ tipo: "factura", no: caso.factura_bc, at }] : [])] };
      if (conFac) p.factura_bc = null;
      let txt = `${nom[0].toUpperCase() + nom.slice(1)} ${no}${conFac ? ` y su factura ${caso.factura_bc}` : ""} quitado del caso (en BC no se toca).`;
      const queda = { oferta_bc: caso.oferta_bc, pedido_bc: caso.pedido_bc, factura_bc: conFac ? null : caso.factura_bc, [campo]: null };
      if (!queda.oferta_bc && !queda.pedido_bc && !queda.factura_bc && extras.length) {
        const x = extras[0]; p.oferta_bc = x.oferta || null; p.pedido_bc = x.pedido || null; p.factura_bc = x.factura || null; p.docs_extra = extras.slice(1);
        txt += ` ${txtDoc(x)} pasa a ser el documento principal.`;
      }
      guardar(p, txt);
    };
    const quitarExtra = (i) => { const x = extras[i]; if (!window.confirm(`¿Quitar ${txtDoc(x)} de este caso? Queda en el historial.`)) return;
      guardar({ docs_extra: extras.filter((_, j) => j !== i) }, `Documento ${txtDoc(x)} quitado del caso.`); };
    // Quién paga cada documento añadido (casos de peritaje): la venta añadida, el cliente; lo demás, el seguro
    const peri = esPeritaje(caso);
    const pagaDe = (x) => x.paga || (x.aparte ? "cliente" : "seguro");
    const cambiarPaga = (i, v) => guardar({ docs_extra: extras.map((y, j) => (j === i ? { ...y, paga: v } : y)) }, `${txtDoc(extras[i])}: lo paga ${v === "cliente" ? "el cliente" : "el seguro"}.`);
    // Reparto del pago en casos de seguro: parte del cliente (franquicia + lo añadido que paga él) y parte del seguro.
    // «Pago completado» solo cuando las dos están pagadas.
    const r2 = (n) => Math.round(n * 100) / 100;
    const reparto = (c = caso, ex = extras) => {
      const doc = pedido || oferta;
      const principal = fac && fac.importe_iva != null ? Number(fac.importe_iva) : doc && doc.importe_iva != null ? Number(doc.importe_iva) : null;
      const partes = ex.map((x, i) => { const f = x.factura ? facsExtra[norm(x.factura)] : null, d0 = bcDe("pedido", x.pedido) || bcDe("oferta", x.oferta);
        return { i, no: txtDoc(x), paga: pagaDe(x), aparte: !!x.aparte, imp: f && f.importe_iva != null ? Number(f.importe_iva) : d0 && d0.importe_iva != null ? Number(d0.importe_iva) : null, cobradaBC: !!(f && f.cobrada), pagado_at: x.pagado_at || null }; });
      const fr = c.franquicia == null ? 0 : Number(c.franquicia);
      const cli = partes.filter((x) => x.paga === "cliente");
      const segExtra = partes.filter((x) => x.paga === "seguro" && x.imp != null).reduce((a, x) => a + x.imp, 0);
      const seguro = principal == null ? null : r2(principal + segExtra - fr);
      const cliente = r2(fr + cli.reduce((a, x) => a + (x.imp || 0), 0));
      const total = principal == null ? null : r2(principal + partes.reduce((a, x) => a + (x.imp || 0), 0));
      const tieneCli = fr > 0 || cli.length > 0;
      const cliPagado = (fr <= 0 || !!c.franquicia_pagada_at) && cli.every((x) => x.cobradaBC || x.pagado_at);
      return { principal, partes, seguro, cliente, total, tieneCli, cliPagado, segPagado: !!c.seguro_pagado_at };
    };
    const guardarPago = (p, texto, quitando) => {
      if (peri) { const R = reparto({ ...caso, ...p }, p.docs_extra || extras);
        if (R.cliPagado && R.segPagado) { if (!caso.pagado_at) { p = { ...p, pagado_at: new Date().toISOString(), saldo_pagado: R.total }; texto += " Pago completado: cliente y seguro pagados."; } }
        else if (quitando && caso.pagado_at) p = { ...p, pagado_at: null, saldo_pagado: null }; }
      return guardar(p, texto);
    };
    const marcarParte = (quien, v) => {
      const t = new Date().toISOString(), R = reparto(), p = {};
      if (quien === "cliente") {
        if (caso.franquicia != null && Number(caso.franquicia) > 0) p.franquicia_pagada_at = v ? caso.franquicia_pagada_at || t : null;
        if (extras.some((x) => pagaDe(x) === "cliente")) p.docs_extra = extras.map((x) => { if (pagaDe(x) !== "cliente") return x; const n = { ...x }; if (v) n.pagado_at = n.pagado_at || t; else delete n.pagado_at; return n; });
      } else p.seguro_pagado_at = v ? t : null;
      return guardarPago(p, v ? (quien === "cliente" ? `El cliente ha pagado su parte (${eur(R.cliente)}).` : `El seguro ha pagado (${R.seguro != null ? eur(R.seguro) : "su parte"}).`) : (quien === "cliente" ? "Quitada la marca de pago del cliente." : "Quitada la marca de pago del seguro."), !v);
    };
    const marcarPagadoExtra = (i, v) => guardarPago({ docs_extra: extras.map((y, j) => { if (j !== i) return y; const n = { ...y }; if (v) n.pagado_at = new Date().toISOString(); else delete n.pagado_at; return n; }) }, v ? `${txtDoc(extras[i])}: pago apuntado.` : `${txtDoc(extras[i])}: marca de pago quitada.`, !v);
    const mono = (t) => h("span", { style: { fontFamily: "'JetBrains Mono', monospace", fontSize: "13px" } }, t);
    const extrasBox = () => !multi ? null : h("div", { "data-crm-docs-extra": String(extras.length) },
      extras.map((x, i) => { const of = bcDe("oferta", x.oferta), pe = bcDe("pedido", x.pedido), f = x.factura ? facsExtra[norm(x.factura)] : null, doc = pe || of;
        return h("div", { key: i, "data-crm-doc-extra": x.oferta || x.pedido || x.factura, style: { padding: "6px 0", borderTop: `1px solid ${T.border}` } },
          h("div", { style: { display: "flex", justifyContent: "space-between", alignItems: "center" } }, h("span", { style: { display: "inline-flex", gap: "6px", alignItems: "center", flexWrap: "wrap" } }, h("span", { style: { fontSize: "12px", fontWeight: 800, color: T.inkSoft } }, `Documento ${i + 2} del caso`),
              x.aparte ? h("span", { "data-crm-doc-aparte": "1", title: "Pedido aparte de la oferta (la oferta seguía abierta en BC): algo vendido además de lo presupuestado" }, h(Chip, { c: "verde" }, "Venta añadida")) : null,
              peri ? h("span", { "data-crm-doc-paga": pagaDe(x), style: { display: "inline-flex", gap: "3px", alignItems: "center", fontSize: "12px", color: T.inkSoft } }, "Paga:",
                [["cliente", "Cliente"], ["seguro", "Seguro"]].map(([k, l]) => h("button", { key: k, "data-crm-doc-paga-set": k, disabled: guardando, onClick: () => pagaDe(x) !== k && cambiarPaga(i, k),
                  style: { ...(pagaDe(x) === k ? btn(T, "p") : btn(T, "s")), padding: "1px 8px", fontSize: "12px" } }, l))) : null),
            h("button", { "data-crm-doc-quitar": String(i), disabled: guardando, onClick: () => quitarExtra(i), title: "Quitar este documento del caso", style: { ...btn(T, "s"), padding: "1px 9px" } }, "×")),
          x.oferta ? h(Row, { T, k: "Oferta de servicio" }, mono(x.oferta)) : null,
          x.pedido ? h(Row, { T, k: "Pedido de servicio" }, mono(x.pedido)) : null,
          x.factura ? h(Row, { T, k: "Factura de servicio" }, mono(x.factura), f ? h("span", { style: { marginLeft: "6px" } }, f.cobrada ? h(Chip, { c: "verde" }, "✓ Cobrada") : h(Chip, { c: "ambar" }, `Pendiente ${eur(f.pendiente)}`)) : null) : null,
          doc && doc.cliente_no && (!caso.cliente || doc.cliente_no !== caso.cliente.bc_no) ? h(Row, { T, k: "A nombre de (en BC)" }, h(Chip, { c: "ambar" }, doc.cliente_nombre || doc.cliente_no)) : null,
          of && of.activo && !x.pedido && caso.cliente && of.cliente_no && of.cliente_no !== caso.cliente.bc_no && (of.cliente_no === "C00074" || /clientes\s+varios/i.test(of.cliente_nombre || ""))
            ? h(PasarClienteReal, { key: of.no + (caso.cliente.bc_no || ""), T, caso, doc: of, onCliente, onHecho: async (m) => { setPasado(m); if (syncAhora) await syncAhora(); onRefresh && onRefresh(); } }) : null,
          doc ? h(Row, { T, k: "Estado en BC" }, doc.activo ? doc.estado || "—" : x.factura ? h(Chip, { c: "verde" }, `Facturado: ${x.factura}`) : doc.tipo === "oferta" && x.pedido ? h(Chip, { c: "verde" }, `Convertida en el pedido ${x.pedido}`) : h(Chip, null, "Ya no está en BC (convertido o registrado)")) : null,
          f ? h(Row, { T, k: "Importe" }, h("b", null, `${eur(f.importe_iva)} IVA incl.`))
            : doc ? h(Row, { T, k: "Importe" }, `${eur(doc.importe)} · `, h("b", null, `${eur(doc.importe_iva)} IVA incl.`))
            : h("div", { style: { fontSize: "12px", color: T.warn, textAlign: "right" } }, "No encontrado en BC (se sincroniza cada 10 min)"));
      }),
      h("div", { "data-crm-total-caso": String(totalCaso), style: { marginTop: "6px", padding: "8px 12px", borderRadius: "10px", background: CH.azul.bg, border: `1px solid ${CH.azul.bd}`, fontSize: "13.5px", display: "flex", justifyContent: "space-between", gap: "8px", flexWrap: "wrap" } },
        h("span", null, h("b", null, `TOTAL DEL CASO · ${filasTotal.length} documentos`), h("span", { style: { fontSize: "12px", color: T.inkSoft, marginLeft: "6px" } }, peri && extras.some((x) => pagaDe(x) === "cliente") ? "el cliente y el seguro pagan cada uno su parte" : "se cobra todo junto")),
        h("b", null, totalCaso == null ? "—" : `${eur(totalCaso)} IVA incl.`)));
    // Vendido en la visita: lo pactado antes de la visita frente a lo facturado al final
    const [pactTxt, setPactTxt] = useState(""); const [nuevoItem, setNuevoItem] = useState({ descripcion: "", importe: "" });
    useEffect(() => { setPactTxt(caso.importe_pactado != null ? String(caso.importe_pactado).replace(".", ",") : ""); }, [caso.id, caso.importe_pactado]);
    const numEu = (t) => { const x = String(t ?? "").trim(); if (!x) return null; const n = Number(x.replace(/\./g, (m, i, s2) => (s2.includes(",") ? "" : m)).replace(",", ".")); return isNaN(n) ? null : Math.round(n * 100) / 100; };
    const vendidoBox = () => {
      const docFinal = fac || pedido || oferta; if (!docFinal && caso.importe_pactado == null) return null;
      const final = multi ? totalCaso : fac ? Number(fac.importe_iva) : docFinal && docFinal.importe_iva != null ? Number(docFinal.importe_iva) : null;
      const pact = caso.importe_pactado != null ? Number(caso.importe_pactado) : null;
      const dif = final != null && pact != null ? Math.round((final - pact) * 100) / 100 : null;
      const items = Array.isArray(caso.vendido_items) ? caso.vendido_items : [];
      const origen = caso.pactado_origen === "manual" ? "puesto a mano" : caso.pactado_origen === "cita" ? "foto automática del día de la cita" : caso.pactado_origen === "estado" ? "foto al dar la cita" : "";
      const guardarPact = () => { const v = numEu(pactTxt); if (v === (pact ?? null)) return; guardar({ importe_pactado: v, pactado_at: v == null ? null : NOW, pactado_origen: v == null ? null : "manual" }, v == null ? "Pactado quitado." : `Pactado antes de la visita: ${eur(v)}.`); };
      return h(Box, { T }, h("div", { "data-crm-vendido": "1" }, h(Lbl, { T }, "Vendido en la visita"),
        h(Row, { T, k: "Pactado antes de la visita" }, h("span", { style: { display: "inline-flex", gap: "6px", alignItems: "center" } },
          h("input", { "data-crm-pactado": "1", value: pactTxt, onChange: (e) => setPactTxt(e.target.value), onBlur: guardarPact, onKeyDown: (e) => { if (e.key === "Enter") e.currentTarget.blur(); }, placeholder: "€", inputMode: "decimal", style: { ...I, width: "110px", padding: "5px 8px", textAlign: "right" } }), "€")),
        pact != null ? h("div", { style: { fontSize: "11.5px", color: T.inkSoft, textAlign: "right" } }, [origen, caso.pactado_at ? fFechaHora(caso.pactado_at) : ""].filter(Boolean).join(" · "))
          : h("div", { style: { fontSize: "11.5px", color: T.inkSoft, textAlign: "right" } }, "Se guardará solo el día de la cita a primera hora (importe del pedido en ese momento). También puedes escribirlo."),
        final != null ? h(Row, { T, k: multi ? `Total del caso (${filasTotal.length} documentos)${filasTotal.some((r) => r.que !== "Factura") ? " · aún sin facturar todo" : " · facturado"}` : fac ? `Facturado (${fac.no})` : `${pedido ? "Pedido " + pedido.no : "Oferta " + (oferta ? oferta.no : "")} · aún sin facturar` }, h("b", null, `${eur(final)} IVA incl.`)) : null,
        dif != null ? h("div", { "data-crm-vendido-dif": dif > 0 ? "mas" : dif < 0 ? "menos" : "igual", style: { margin: "6px 0 2px", padding: "9px 12px", borderRadius: "10px", fontWeight: 800, fontSize: "15px", textAlign: "center",
            background: dif > 0 ? "#DCFCE7" : dif < 0 ? "#FEF3C7" : T.bg, color: dif > 0 ? "#166534" : dif < 0 ? "#92400E" : T.inkSoft, border: `1px solid ${dif > 0 ? "#4ADE80" : dif < 0 ? "#F59E0B" : T.border}` } },
            dif > 0 ? `+${eur(dif)} vendidos en la visita${pact > 0 ? ` (+${Math.round((dif / pact) * 100)} %)` : ""}` : dif < 0 ? `${eur(-dif)} menos de lo pactado` : "Sin ventas añadidas en la visita",
            !fac && dif !== 0 ? h("div", { style: { fontSize: "11.5px", fontWeight: 600 } }, "Provisional: se confirma con la factura") : null) : null,
        h("div", { style: { marginTop: "8px", fontSize: "12px", fontWeight: 800, color: T.inkSoft } }, "Qué se añadió (opcional)"),
        items.map((it, i) => h("div", { key: i, "data-crm-vendido-item": i, style: { display: "flex", justifyContent: "space-between", alignItems: "center", gap: "8px", fontSize: "13px", padding: "3px 0", borderBottom: `1px solid ${T.border}` } },
          h("span", null, it.descripcion), h("span", { style: { display: "inline-flex", gap: "8px", alignItems: "center" } }, it.importe != null ? h("b", null, eur(it.importe)) : null,
            h("button", { title: "Quitar", disabled: guardando, onClick: () => { if (window.confirm(`¿Quitar «${it.descripcion}»? Queda en el historial.`)) guardar({ vendido_items: items.filter((_, j) => j !== i) }, "Quitado de lo vendido en la visita."); }, style: { border: "none", background: "transparent", cursor: "pointer", color: T.danger, fontWeight: 800 } }, "×")))),
        h("div", { style: { display: "flex", gap: "6px", marginTop: "6px" } },
          h("input", { "data-crm-vendido-desc": "1", value: nuevoItem.descripcion, onChange: (e) => setNuevoItem((x) => ({ ...x, descripcion: e.target.value })), placeholder: "Ej.: batería de litio 150 Ah", style: { ...I, flex: 1, padding: "5px 8px" } }),
          h("input", { "data-crm-vendido-imp": "1", value: nuevoItem.importe, onChange: (e) => setNuevoItem((x) => ({ ...x, importe: e.target.value })), placeholder: "€", inputMode: "decimal", style: { ...I, width: "90px", padding: "5px 8px", textAlign: "right" } }),
          h("button", { "data-crm-vendido-add": "1", disabled: guardando || !nuevoItem.descripcion.trim(), onClick: async () => { const it = { descripcion: nuevoItem.descripcion.trim(), importe: numEu(nuevoItem.importe) };
              if (await guardar({ vendido_items: [...items, it] }, "Añadido a lo vendido en la visita.")) setNuevoItem({ descripcion: "", importe: "" }); }, style: { ...btn(T, "s"), padding: "5px 10px" } }, "Añadir"))));
    };
    return h(Drawer, { T, onClose, label: "Ficha del caso" },
      ofertaBC && window.AcllarOfertaBC ? ReactDOM.createPortal(h(window.AcllarOfertaBC, { T, F, caso, onClose: () => setOfertaBC(false), onHecho: async () => { if (syncAhora) await syncAhora(); onRefresh && onRefresh(); } }), document.body) : null,
      h("div", { style: { background: T.surface, padding: "18px 20px", borderBottom: `1px solid ${T.border}`, display: "flex", flexDirection: "column", gap: "6px" } },
        h("div", { style: { display: "flex", justifyContent: "space-between", alignItems: "center" } },
          h("span", { style: { fontSize: "12px", color: T.inkSoft, fontWeight: 700, textTransform: "uppercase", letterSpacing: ".06em" } }, `Caso · ${lblTipos(caso.tipo)}${caso.rama && caso.rama !== "garantia" ? " · rama " + caso.rama : ""}`),
          h("button", { onClick: onClose, "aria-label": "Cerrar", style: { border: "none", background: "transparent", cursor: "pointer", fontSize: "22px", color: T.inkSoft, lineHeight: 1 } }, "×")),
        h("div", { style: { display: "flex", alignItems: "center", flexWrap: "wrap", gap: "4px" } }, h("button", { onClick: () => onCliente(caso.cliente_id), style: { border: "none", background: "transparent", padding: 0, textAlign: "left", cursor: "pointer", fontFamily: F.display, fontSize: "24px", fontWeight: 800, color: T.ink } }, nombreCli(caso.cliente), " ", h("span", { style: { fontSize: "13px", color: T.rust, fontWeight: 700 } }, "ficha →")), h(ChipCli, { c: caso.cliente })),
        h("div", { style: { fontSize: "13.5px", color: T.inkSoft } }, `${vehsCaso(caso) || "Sin vehículo"} · entró por ${lbl(CANALES, caso.canal).toLowerCase()} el ${fFecha(caso.created_at)}`),
        caso.consulta ? h("div", { style: { fontSize: "13.5px", background: T.bg, borderRadius: "8px", padding: "8px 10px", marginTop: "4px", whiteSpace: "pre-wrap" } }, caso.consulta) : null),
      h("div", { style: { padding: "16px 20px 40px", display: "flex", flexDirection: "column", gap: "14px" } },
        h(Box, { T }, h(Lbl, { T }, "Recorrido"),
          s.gar ? null : h("div", { style: { display: "grid", gridTemplateColumns: "repeat(5, minmax(0,1fr))", gap: "4px", fontSize: "10.5px", fontWeight: 700, textAlign: "center" } },
            RECORRIDO.map((f, i) => { const done = s.f === "cerrado" || i < fi, cur = i === fi; return h("div", { key: f, style: { borderRadius: "6px", padding: "6px 2px", background: cur ? T.rust : done ? CH.verde.bg : T.bgAlt, color: cur ? "#fff" : done ? CH.verde.fg : T.inkSoft } }, ["Consulta", "Presup.", "Piezas", "Cita", "Retirar"][i]); })),
          h("div", { style: { marginTop: "12px", display: "flex", alignItems: "center", gap: "8px", flexWrap: "wrap" } }, h("span", { style: { fontSize: "12px", color: T.inkSoft } }, "Estado actual"), h(Chip, { c: s.c, style: { fontSize: "13px" } }, s.l), chipPlazo(plazo(caso)) ? h(Chip, { c: chipPlazo(plazo(caso)).c }, chipPlazo(plazo(caso)).t) : null),
          s.gar ? null : s.fin ? h("div", { style: { marginTop: "10px", display: "flex", gap: "8px", alignItems: "center", flexWrap: "wrap" } }, caso.estado === "recibida_cliente" && caso.enviado_at ? h("div", { style: { width: "100%" } }, h(EnvioInfo, { T, x: caso, cliente: caso.cliente, que: "la pieza que nos pediste" })) : null, caso.motivo_cierre ? h("div", { "data-crm-motivo": "1", style: { fontSize: "13px", background: T.bg, borderRadius: "8px", padding: "8px 10px", flex: "1 1 100%", whiteSpace: "pre-wrap" } }, h("b", null, "Motivo del cierre: "), caso.motivo_cierre) : null, cambiando ? h("div", { style: { flex: "1 1 100%" } }, h(CambioPaso, { T, caso, guardando, onConfirm: cambiarPaso, onCancel: () => setCambiando(false) }))
              : h("button", { "data-crm-reabrir": "1", onClick: () => setCambiando(true), disabled: guardando, style: btn(T) }, "Reabrir en un paso…"))
            : h("div", { style: { marginTop: "10px", display: "flex", flexDirection: "column", gap: "6px" } },
              enStandby(caso) ? h("div", { "data-crm-en-standby": "1", style: { background: T.bg, border: `1px dashed ${T.borderHi}`, borderRadius: "10px", padding: "10px 12px", display: "flex", gap: "10px", alignItems: "center", flexWrap: "wrap", fontSize: "13.5px" } },
                h("span", { style: { flex: "1 1 260px" } }, h("b", null, `⏸ En standby desde ${fFecha(caso.standby_at)}`), caso.standby_motivo ? ` · ${caso.standby_motivo}` : "", h("div", { style: { fontSize: "12px", color: T.inkSoft } }, "No aparece en las tareas ni da avisos. Al reactivarlo vuelve a este mismo paso con el plazo desde cero.")),
                h("button", { "data-crm-reactivar": "1", disabled: guardando, onClick: async () => { setGuardando(true); const { data, error } = await reactivarStandby(caso); setGuardando(false); if (error) { setMsg("No se pudo: " + error.message); return; } onSaved(data); setMsg("Reactivado: vuelve a sus tareas con el plazo desde cero."); }, style: btn(T, "p") }, "▶ Reactivar")) : null,
              h("div", { style: { fontSize: "12px", color: T.inkSoft, fontWeight: 700 } }, "Siguiente paso"),
              caso.estado === "comprobante_recibido" ? h("button", { onClick: avisarAna, disabled: guardando, style: btn(T, "wa") }, "💬 Avisar a Ana por WhatsApp") : null,
              s.sig.map((x, i) => h("button", { key: i, "data-crm-paso": x.to, disabled: guardando, onClick: () => paso(x), style: { ...btn(T, i === 0 && caso.estado !== "comprobante_recibido" ? "p" : undefined), textAlign: "left" } }, "→ " + x.l)),
              pend ? h("div", { style: { display: "flex", gap: "8px", alignItems: "flex-end", background: T.bg, borderRadius: "10px", padding: "10px", flexWrap: "wrap" } },
                h(Field, { T, label: "Fecha y hora de la cita", style: { flex: 1 } }, h("input", { type: "datetime-local", value: citaTmp, onChange: (e) => setCitaTmp(e.target.value), style: I })),
                h("div", { style: { flexBasis: "100%", order: -1 } }, h("div", { style: { fontSize: "12px", fontWeight: 800, color: T.inkSoft, marginBottom: "5px" } }, "Mecánico"), h(ElegirMecanico, { T, value: mecTmp, onChange: setMecTmp, compacto: true })),
                h("button", { disabled: !citaTmp || guardando, onClick: () => paso(pend), style: btn(T, "p") }, "Confirmar cita"), h("button", { onClick: () => setPend(null), style: btn(T) }, "Cancelar"),
                h("button", { "data-crm-cal": "1", onClick: () => { setPend(null); darCitaCal({ caso_id: caso.id }); }, style: btn(T, "s") }, "📅 Elegir hueco en el calendario")) : null,
              envioPend ? h(EnvioBox, { T, cliente: caso.cliente, inicial: envioPend.editar ? caso : null, cobro: !envioPend.editar, guardando, onCancel: () => setEnvioPend(null),
                onConfirm: async (datos) => { const p = envioPend.editar ? { ...datos, enviado_at: caso.enviado_at || datos.enviado_at } : { estado: envioPend.to, recordar_at: null, ...(envioPend.set || {}), ...datos };
                  if (await guardar(p, envioPend.editar ? "Datos del envío corregidos." : "Marcada como enviada. Avisa al cliente con los botones de abajo.")) setEnvioPend(null); } }) : null,
              ["pieza_enviada", "recibida_cliente"].includes(caso.estado) && caso.enviado_at && !envioPend ? h(EnvioInfo, { T, x: caso, cliente: caso.cliente, que: "la pieza que nos pediste",
                onAnotar: async (texto) => { await sb().from("crm_eventos").insert({ tipo: "bitacora", detalle: { clase: "respondi" }, texto, caso_id: caso.id, cliente_id: caso.cliente_id }); onSaved({ ...caso }); },
                onEditar: () => setEnvioPend({ editar: true }) }) : null,
              cambiando ? h(CambioPaso, { T, caso, guardando, onConfirm: cambiarPaso, onCancel: () => setCambiando(false) })
                : cerrando ? h(CierreBox, { T, que: "caso", guardando, onConfirm: cerrar, onCancel: () => setCerrando(false) })
                : standbyAbierto ? h(StandbyBox, { T, guardando, onCancel: () => setStandbyAbierto(false), onConfirm: async (mot) => { setGuardando(true); const { data, error } = await ponerStandby(caso, mot); setGuardando(false);
                    if (error) { setMsg("No se pudo: " + error.message); return; } setStandbyAbierto(false); onSaved(data); setMsg("Pasado a standby. Está en la pestaña ⏸ Standby."); } })
                : h("div", { style: { display: "flex", gap: "8px", flexWrap: "wrap", marginTop: "4px" } },
                  enStandby(caso) ? null : h("button", { "data-crm-standby": "1", onClick: () => setStandbyAbierto(true), style: { ...btn(T, "s"), color: T.inkSoft } }, "⏸ Pasar a standby…"),
                  h("button", { "data-crm-cambiar-paso": "1", onClick: () => setCambiando(true), style: { ...btn(T, "s"), color: T.inkSoft } }, "↺ Cambiar de paso (atrás o adelante)…"),
                  h("button", { "data-crm-descartar": "1", onClick: () => setCerrando(true), style: { ...btn(T, "s"), color: T.inkSoft } }, "✕ Descartar o cerrar sin completar…"))),
          msg ? h("div", { style: { marginTop: "8px", fontSize: "12.5px", color: /^No se|no lo aceptó/.test(msg) ? T.danger : T.ok } }, msg) : null),

        esPeritaje(caso) ? (() => { const doc = pedido || oferta; const total = fac && fac.importe_iva != null ? Number(fac.importe_iva) : doc && doc.importe_iva != null ? Number(doc.importe_iva) : null;
          const partes = reparto().partes;
          return h(SeguroCaso, { T, caso, total, totalDe: fac ? "factura " + fac.no : doc ? (pedido ? "pedido " : "oferta ") + doc.no : "", partes, marcarPagadoExtra, guardarPago, guardar, guardando }); })() : null,
        h(ExpedientesCaso, { T, caso, onPasar: pasar, pasando, onSaved }),
        h(CasoFotos, { T, caso }),
        h(Bitacora, { T, caso_id: caso.id, cliente_id: caso.cliente_id, recargar: caso.updated_at }),

        s.gar || s.fin || enStandby(caso) ? null : h(PlazoBox, { T, caso, guardar, guardando }),

        h(Box, { T }, h("div", { style: { display: "flex", justifyContent: "space-between", alignItems: "center" } }, h(Lbl, { T }, "Business Central"),
            h("button", { "data-crm-sync-caso": "1", onClick: syncAhora, disabled: sincronizando, title: "Traer ya de BC el importe y el estado de la oferta o el pedido, sin esperar a los 10 minutos", style: { ...btn(T, "s"), marginBottom: "8px" } }, sincronizando ? "Actualizando…" : "↻ Actualizar desde BC")),
          !enBC ? h("div", { "data-crm-sin-bc": "1", style: { background: CH.ambar.bg, border: `1px solid ${CH.ambar.bd}`, borderRadius: "10px", padding: "10px 12px", fontSize: "13px" } },
              h("div", { style: { marginBottom: "8px" } }, "Este cliente aún no está en BC. Dalo de alta para poder hacerle la oferta o el pedido de servicio (se crean también sus vehículos)."),
              altaMsg === "trabajando" ? h("span", { style: { color: T.inkSoft } }, "Creando en BC…")
                : h("div", { style: { display: "flex", gap: "8px", alignItems: "center", flexWrap: "wrap" } },
                  altaMsg && altaMsg.dup ? h("button", { onClick: () => onCliente(caso.cliente_id), style: btn(T, "p") }, "Revisar en la ficha del cliente") : h("button", { "data-crm-alta-caso": "1", onClick: altaDesdeCaso, style: btn(T, "p") }, "Dar de alta en BC"),
                  h("button", { "data-crm-ya-en-bc": "1", onClick: () => onCliente(caso.cliente_id), style: btn(T) }, "Ya existe en BC: vincular"),
                  altaMsg && altaMsg.txt ? h("span", { style: { fontSize: "12.5px", color: altaMsg.err || altaMsg.dup ? T.danger : T.ok } }, altaMsg.txt) : null,
                  caso.oferta_bc || caso.pedido_bc ? h("div", { style: { width: "100%" } }, caso.oferta_bc ? docBox("Oferta de servicio", "oferta_bc", oferta) : null, caso.pedido_bc ? docBox("Pedido de servicio", "pedido_bc", pedido) : null, facturaBox(), extrasBox()) : null,
                  h("div", { style: { width: "100%" } }, h(VincularDocBC, { T, caso, guardar, guardando, onCaso: (id) => abrirAbierto({ kind: "caso", id }) }))))
            : h(React.Fragment, null,
              sugerencia ? h("div", { "data-crm-sugerencia": "1", style: { background: CH.azul.bg, border: `1px solid ${CH.azul.bd}`, borderRadius: "10px", padding: "10px 12px", fontSize: "13px", marginBottom: "8px", display: "flex", justifyContent: "space-between", alignItems: "center", gap: "8px", flexWrap: "wrap" } },
                h("span", null, `Hay ${sugerencia.tipo === "oferta" ? "una oferta nueva" : "un pedido nuevo"} en BC de este cliente: `, h("b", { style: { fontFamily: "'JetBrains Mono', monospace" } }, sugerencia.doc.no), ` · ${eur(sugerencia.doc.importe_iva)}. ¿Es de este caso?`),
                h("button", { onClick: () => vincular(sugerencia.doc), disabled: guardando, style: btn(T, "p") }, "Sí, vincular")) : null,
              docBox("Oferta de servicio", "oferta_bc", oferta), docBox("Pedido de servicio", "pedido_bc", pedido), facturaBox(), extrasBox(),
              docsOtros.length ? h("div", { style: { marginTop: "8px" } }, h("div", { style: { fontSize: "12px", color: T.inkSoft, marginBottom: "4px" } }, caso.oferta_bc || caso.pedido_bc ? "Otros documentos abiertos de este cliente en BC · clic para añadirlo también a este caso (se suma y se cobra todo junto)" : "Otros documentos abiertos de este cliente en BC · clic para vincular"),
                h("div", { style: { display: "flex", flexWrap: "wrap", gap: "6px" } }, docsOtros.map((x) => h("button", { key: x.tipo + x.no, "data-crm-vincular": x.no, disabled: guardando, onClick: () => vincular(x), style: btn(T, "s") }, `${esExtra(x) ? "+ " : ""}${x.tipo === "oferta" ? "Oferta" : "Pedido"} ${x.no} · ${eur(x.importe_iva)}`))))
                : caso.sin_bc && !caso.oferta_bc && !caso.pedido_bc ? h("div", { style: { fontSize: "12.5px", color: T.inkSoft, marginTop: "6px" } }, "Trabajo cobrado sin documento de BC (ver «Cobro sin documento de BC»).")
                : !caso.oferta_bc && !caso.pedido_bc && !sugerencia ? h("div", { style: { fontSize: "12.5px", color: T.inkFaint, marginTop: "6px" } }, "Aún no hay ofertas ni pedidos abiertos de este cliente en BC. Cuando la crees en BC aparecerá aquí (o pulsa “Actualizar desde BC”).") : null,
              window.AcllarOfertaBC && !caso.pedido_bc && (!oferta || oferta.activo !== false) ? h("div", { style: { display: "flex", gap: "8px", flexWrap: "wrap", marginTop: "8px" } },
                h("button", { "data-crm-oferta-bc": caso.oferta_bc ? "editar" : "crear", onClick: () => setOfertaBC(true), style: btn(T, caso.oferta_bc ? "s" : "p") }, caso.oferta_bc ? "✎ Ver y editar las líneas de la oferta en BC" : "📄 Crear la oferta en BC pegando la lista de piezas")) : null,
              h(VincularDocBC, { T, caso, guardar, guardando, onCaso: (id) => abrirAbierto({ kind: "caso", id }) })),
          saldoView(),
          verGar ? h("label", { style: { display: "flex", gap: "8px", alignItems: "center", fontSize: "13px", marginTop: "6px" } }, h("input", { type: "checkbox", checked: !!caso.garantia_100, onChange: (e) => guardar({ garantia_100: e.target.checked }) }), "100 % garantía (sin pedido de servicio)") : null),

        s.gar ? null : vendidoBox(),
        // Señal 50 % (rama A) o, en cualquier caso con oferta o pedido de BC, «Pagos»: lo pagado a cuenta y lo que resta
        verSenal || pedido || oferta || multi ? h(Box, { T }, h(Lbl, { T }, verSenal ? "Señal 50 %" : "Pagos"),
          h(Row, { T, k: verSenal ? "Importe" : "Pagado a cuenta" }, h("input", { "data-crm-pagado": "1", value: d.senal_importe ?? "", onChange: set("senal_importe"), placeholder: "€", inputMode: "decimal", style: { ...I, width: "120px", padding: "5px 8px", textAlign: "right" } })),
          (() => { // Lo que falta: total del pedido de servicio (o de la oferta si aún no hay pedido) menos la señal que se está escribiendo
            const doc = pedido || oferta; const total = multi ? totalCaso : fac && fac.importe_iva != null ? Number(fac.importe_iva) : doc && doc.importe_iva != null ? Number(doc.importe_iva) : null;
            const txt = String(d.senal_importe ?? "").trim(); const senal = txt === "" ? null : Number(txt.replace(/\./g, (m, i, t) => (t.includes(",") ? "" : m)).replace(",", "."));
            if (peri && !verSenal) { if (caso.pagado_at) return null; const R = reparto();
              const parte = (k, l, imp, ok, extra) => h("div", { "data-crm-parte": k + ":" + (ok ? "pagado" : "pendiente"), style: { flex: "1 1 180px", padding: "9px 12px", borderRadius: "10px", textAlign: "center", fontWeight: 800, fontSize: "14.5px",
                  background: ok ? "#DCFCE7" : "#FEF3C7", color: ok ? "#166534" : "#92400E", border: `1px solid ${ok ? "#4ADE80" : "#F59E0B"}` } },
                `${ok ? "✓ " : ""}${l}: ${imp != null ? eur(imp) : "—"}`, h("div", { style: { fontSize: "11.5px", fontWeight: 600, marginTop: "2px" } }, ok ? "pagado" : extra || "pendiente"));
              return h("div", { "data-crm-reparto": "1", style: { display: "flex", gap: "8px", flexWrap: "wrap", margin: "6px 0 2px" } },
                R.tieneCli ? parte("cliente", "Cliente", R.cliente, R.cliPagado) : null,
                parte("seguro", `Seguro${caso.seguro_aseguradora ? " · " + caso.seguro_aseguradora : ""}`, R.seguro, R.segPagado, "pendiente · al terminar la reparación"));
            }
            if (total == null) return h("div", { "data-senal-resta": "sin", style: { fontSize: "12px", color: T.inkSoft, textAlign: "right", padding: "4px 0" } }, "Vincula el pedido de servicio para ver lo que falta por pagar.");
            const sn = senal == null || isNaN(senal) ? null : senal;
            const resta = sn == null && !favor ? null : Math.round((total - (sn || 0) - favor) * 100) / 100;
            return h(React.Fragment, null,
              multi ? h("div", { "data-crm-desglose": String(filasTotal.length) }, filasTotal.map((r, i) => h(Row, { key: i, T, k: `${r.que} ${r.no}` }, r.imp == null ? "—" : eur(r.imp))),
                  h(Row, { T, k: `Total del caso (${filasTotal.length} documentos, todo junto)` }, h("b", null, `${eur(total)} IVA incl.`)))
                : h(Row, { T, k: fac ? `Total de la factura ${fac.no}` : pedido ? `Total del pedido ${pedido.no}` : `Total de la oferta ${oferta.no}` }, h("b", null, `${eur(total)} IVA incl.`)),
              favor ? h(Row, { T, k: "Saldo a favor en BC" }, h("b", { "data-crm-favor": String(favor), style: { color: "#92400E" } }, `− ${eur(favor)}`)) : null,
              resta == null || caso.pagado_at ? null
                : h("div", { "data-senal-resta": resta > 0 ? "pendiente" : resta < 0 ? "exceso" : "pagado", style: { margin: "6px 0 2px", padding: "9px 12px", borderRadius: "10px", fontWeight: 800, fontSize: "15px", textAlign: "center",
                    background: resta > 0 ? "#FEF3C7" : resta < 0 ? "#FEE2E2" : "#DCFCE7", color: resta > 0 ? "#92400E" : resta < 0 ? "#B91C1C" : "#166534", border: `1px solid ${resta > 0 ? "#F59E0B" : resta < 0 ? "#F87171" : "#4ADE80"}` } },
                  resta > 0 ? `RESTA PAGAR ${eur(resta)}` : favor && resta < 0 ? `NADA QUE COBRAR: el saldo a favor lo cubre (sobran ${eur(-resta)})` : resta < 0 ? `${verSenal ? "La señal" : "Lo pagado"} supera el total en ${eur(-resta)}` : favor ? "NADA QUE COBRAR" : "PAGADO ENTERO",
                  favor && resta > 0 ? h("div", { style: { fontSize: "11.5px", fontWeight: 600, marginTop: "2px" } }, `descontado el saldo a favor de ${eur(favor)}`) : null,
                  (multi ? filasTotal.some((r) => r.soloOferta) : !pedido) && resta > 0 ? h("div", { style: { fontSize: "11.5px", fontWeight: 600, marginTop: "2px" } }, multi ? "Hay ofertas aún sin pasar a pedido: cambiará solo cuando pasen" : "Según la oferta: cambiará solo cuando pase a pedido") : null));
          })(),
          // Pago completado: al pulsarlo se entiende que el cliente ha pagado el saldo restante (total − señal / pagado a cuenta)
          (() => {
            const doc = pedido || oferta; const total = multi ? totalCaso : fac && fac.importe_iva != null ? Number(fac.importe_iva) : doc && doc.importe_iva != null ? Number(doc.importe_iva) : null;
            const txt = String(d.senal_importe ?? "").trim(); const senalNum = txt === "" ? null : Number(txt.replace(/\./g, (m, i, t) => (t.includes(",") ? "" : m)).replace(",", "."));
            const senal = senalNum != null && !isNaN(senalNum) ? senalNum : null;
            if (caso.pagado_at) return h(React.Fragment, null,
              caso.saldo_pagado != null ? h(Row, { T, k: "Saldo pagado" }, h("b", null, eur(caso.saldo_pagado)), h("span", { style: { color: T.inkSoft, fontSize: "12px", marginLeft: "6px" } }, fFechaHora(caso.pagado_at))) : null,
              h("div", { "data-crm-pagado-ok": "1", style: { margin: "6px 0 2px", padding: "9px 12px", borderRadius: "10px", background: "#DCFCE7", border: "1px solid #4ADE80", color: "#166534", display: "flex", justifyContent: "space-between", alignItems: "center", gap: "8px" } },
                h("span", { style: { fontWeight: 800, fontSize: "15px" } }, "✓ PAGO COMPLETADO", total != null ? h("span", { style: { fontWeight: 600, fontSize: "12px", marginLeft: "8px" } }, `total ${eur(total)}`) : null),
                h("button", { "data-crm-pagado-deshacer": "1", disabled: guardando, onClick: () => { if (window.confirm("¿Quitar la marca de pago completado? Queda en el historial.")) guardar({ pagado_at: null, saldo_pagado: null }, "Se quita la marca de pago completado."); }, style: { ...btn(T, "s"), padding: "3px 10px", fontSize: "12px" } }, "Deshacer")));
            if (peri && !verSenal) { const R = reparto();
              const boton = (k, l, ok) => ok ? h("button", { key: k, "data-crm-parte-quitar": k, disabled: guardando, title: "Pulsa para quitar la marca", onClick: () => { if (window.confirm(`¿Quitar la marca de pago ${k === "cliente" ? "del cliente" : "del seguro"}?`)) marcarParte(k, false); },
                  style: { ...btn(T, "s"), flex: "1 1 200px", borderColor: "#4ADE80", color: "#166534", fontWeight: 800 } }, `✓ ${k === "cliente" ? "Cliente pagado" : "Seguro pagado"} · quitar`)
                : h("button", { key: k, "data-crm-parte-pagar": k, disabled: guardando, onClick: () => { if (window.confirm(`¿Confirmas que ${l}?`)) marcarParte(k, true); },
                  style: { ...btn(T, "s"), flex: "1 1 200px", borderColor: "#4ADE80", color: "#166534", fontWeight: 800 } }, `✓ ${l[0].toUpperCase() + l.slice(1)}`);
              return h("div", { "data-crm-pago-partes": "1", style: { display: "flex", gap: "8px", flexWrap: "wrap", marginTop: "8px" } },
                R.tieneCli ? boton("cliente", `el cliente ha pagado su parte (${eur(R.cliente)})`, R.cliPagado) : null,
                boton("seguro", `el seguro ha pagado (${R.seguro != null ? eur(R.seguro) : "su parte"})`, R.segPagado),
                R.tieneCli && R.cliPagado && !R.segPagado ? h("div", { style: { flexBasis: "100%", fontSize: "12.5px", color: T.inkSoft, textAlign: "center" } }, "Cliente pagado · falta el seguro") : null);
            }
            const favorApl = total != null && favor ? Math.min(favor, Math.max(0, total - (senal || 0))) : 0;
            const saldo = total != null ? Math.max(0, Math.round((total - (senal || 0) - favorApl) * 100) / 100) : null;
            return h("button", { "data-crm-pago-completado": "1", disabled: guardando, onClick: () => {
                const q = total == null ? "¿Confirmas que el cliente ha pagado todo?"
                  : favorApl ? `¿Confirmas que el cliente ha pagado ${eur(saldo)}?\n\nTotal ${eur(total)}${senal ? ` − ${verSenal ? "señal" : "pagado a cuenta"} ${eur(senal)}` : ""} − saldo a favor en BC ${eur(favorApl)} = ${eur(saldo)}`
                  : senal ? `¿Confirmas que el cliente ha pagado el saldo restante de ${eur(saldo)}?\n\nTotal ${eur(total)} − ${verSenal ? "señal" : "pagado a cuenta"} ${eur(senal)} = ${eur(saldo)}`
                  : `¿Confirmas que el cliente ha pagado el total de ${eur(total)}?`;
                if (!window.confirm(q)) return;
                const patch = { pagado_at: NOW, saldo_pagado: saldo };
                if (senal !== (caso.senal_importe != null ? Number(caso.senal_importe) : null)) patch.senal_importe = senal; // la señal escrita y aún sin guardar, también
                guardar(patch, saldo != null ? `Pago completado: saldo restante de ${eur(saldo)} pagado.` + (favorApl ? ` (descontado el saldo a favor en BC de ${eur(favorApl)})` : "") : "Pago completado."); },
              style: { ...btn(T, "s"), width: "100%", marginTop: "8px", borderColor: "#4ADE80", color: "#166534", fontWeight: 800 } },
              saldo != null && (senal || favorApl) ? `✓ Pago completado (saldo restante ${eur(saldo)})` : "✓ Pago completado");
          })(),
          verSenal ? h(Row, { T, k: "Comprobante recibido" }, fFechaHora(caso.senal_comprobante_at)) : null,
          !verSenal ? null : h(Row, { T, k: "Aviso a contabilidad" }, caso.senal_aviso_at ? fFechaHora(caso.senal_aviso_at) : h("span", { style: { color: T.warn, fontWeight: 700 } }, "Pendiente")),
          verSenal && caso.senal_comprobante_at ? h("button", { onClick: avisarAna, disabled: guardando, style: { ...btn(T, "wa"), width: "100%", marginTop: "8px" } }, caso.senal_aviso_at ? "💬 Volver a avisar a Ana" : "💬 Avisar a Ana por WhatsApp") : null) : null,
        !s.gar && !verSenal && !pedido && !oferta && !fac && !multi && !caso.factura_bc && !caso.oferta_bc && !caso.pedido_bc ? cobroSinBC() : null,

        verGar ? h(Box, { T }, h(Lbl, { T }, "Garantía"),
          h("div", { style: { display: "grid", gridTemplateColumns: "1fr 1fr", gap: "8px" } },
            h(Field, { T, label: "Fabricante" }, h("input", { value: d.garantia_fabricante, onChange: set("garantia_fabricante"), placeholder: "Benimar, Roller Team…", style: I })),
            h(Field, { T, label: "Nº reclamación" }, h("input", { value: d.garantia_reclamacion, onChange: set("garantia_reclamacion"), style: I }))),
          h(Row, { T, k: "Último contacto con el fabricante" }, fFechaHora(caso.garantia_ultimo_contacto), " ", h("button", { onClick: () => guardar({ garantia_ultimo_contacto: NOW }, "Contacto con el fabricante registrado."), style: btn(T, "s") }, "Hablé hoy")),
          h(Row, { T, k: "Resultado" }, caso.garantia_resultado || "—"),
          (caso.garantia_resultado === "parcial" || d.garantia_cubre || d.garantia_no_cubre) ? h("div", { style: { display: "grid", gap: "8px", marginTop: "6px" } },
            h(Field, { T, label: "Qué cubre el fabricante" }, h("textarea", { rows: 2, value: d.garantia_cubre, onChange: set("garantia_cubre"), style: { ...I, resize: "vertical" } })),
            h(Field, { T, label: "Qué NO cubre (se cobra)" }, h("textarea", { rows: 2, value: d.garantia_no_cubre, onChange: set("garantia_no_cubre"), style: { ...I, resize: "vertical" } }))) : null) : null,

        h(Box, { T }, h(Lbl, { T }, "Datos del caso"),
          h("div", { "data-crm-datos-caso": "1", style: { display: "grid", gap: "10px" } },
            h("div", null, h("div", { style: { fontSize: "12px", fontWeight: 800, color: T.inkSoft, marginBottom: "5px" } }, "Tipo"), h(SegMulti, { T, opts: TIPOS, value: d.tipo, onChange: (v) => setD((x) => ({ ...x, tipo: v })) })),
            h("div", null, h("div", { style: { fontSize: "12px", fontWeight: 800, color: T.inkSoft, marginBottom: "5px" } }, "Canal de entrada"), h(Seg, { T, opts: CANALES, value: d.canal, onChange: (v) => setD((x) => ({ ...x, canal: v })) })),
            h(Field, { T, label: "Consulta" }, h("textarea", { rows: 3, value: d.consulta || "", onChange: set("consulta"), style: { ...I, resize: "vertical" } })),
            h(VehiculosCaso, { T, I, cliente: caso.cliente, principal: d.vehiculo || "", extra: d.vehiculos_extra || [],
              onChange: (pr, ex) => setD((x) => ({ ...x, vehiculo: pr, vehiculos_extra: ex })) }),
            (d.tipo || caso.tipo) !== caso.tipo ? h("div", { style: { fontSize: "12px", color: T.warn } }, "Pulsa “Guardar cambios” para aplicar el cambio de tipo. Queda registrado en el historial.") : null)),
        s.gar ? null : h(Box, { T }, h(Lbl, { T }, "Piezas y cita"),
          h("div", { style: { display: "grid", gridTemplateColumns: "1fr", gap: "8px" } },
            h("div", { style: { display: "grid", gridTemplateColumns: "1fr 1fr 0.8fr", gap: "8px" } },
              h(Field, { T, label: "Llegada prevista de piezas" }, h("input", { type: "date", value: d.piezas_previstas || "", onChange: set("piezas_previstas"), style: I })),
              h(Field, { T, label: "Cita" }, h("input", { type: "datetime-local", value: d.cita_at || "", onChange: set("cita_at"), style: I })),
              h(Field, { T, label: "Horas de trabajo estimadas" }, h("input", { type: "number", min: 0, step: 0.5, "data-crm-horas": "1", "aria-label": "Horas de trabajo estimadas", value: d.horas_estimadas, onChange: set("horas_estimadas"), placeholder: "p. ej. 3", style: I }))),
            h("div", { style: { fontSize: "12px", color: T.inkSoft } }, "Hasta 4 h: el mecánico puede hacer otra ese día · más de 4 h: ese día solo hace esta. Se copian a la cita del calendario."),
            h(CupoCaso, { T, caso, citaAt: fromLocalInput(d.cita_at), horas: d.horas_estimadas }),
            h(TrabajosCaso, { T, caso, onChanged: () => setCuentaTrab((n) => n + 1) }),
            h(MecanicoCita, { T, filtro: { caso_id: caso.id }, citaAt: caso.cita_at, cuenta: cuentaTrab }),
            h("div", { style: { display: "flex", gap: "8px", flexWrap: "wrap" } },
              caso.cita_at ? h("button", { "data-crm-vercal": "1", onClick: () => verCal(caso.cita_at), style: { ...btn(T, "s"), fontSize: "12.5px" } }, "📅 Ver la cita en el calendario") : null,
              h("button", { "data-crm-darcal": "1", onClick: () => darCitaCal({ caso_id: caso.id }, caso.cita_at), style: { ...btn(T, "s"), fontSize: "12.5px" } }, caso.cita_at ? "📅 Otra cita en el calendario" : "📅 Dar cita en el calendario")))),

        h("div", { style: { display: "flex", gap: "8px", alignItems: "center", position: "sticky", bottom: 0, background: T.bg, padding: "8px 0" } },
          h("button", { "data-crm-guardar": "1", onClick: guardarDatos, disabled: guardando, style: btn(T, "p") }, guardando ? "Guardando…" : "Guardar cambios"),
          h("span", { style: { fontSize: "12px", color: T.inkFaint } }, "Los pasos de estado se guardan solos al pulsarlos.")),

        h(Box, { T }, h(Lbl, { T }, "Cambios automáticos · estados y datos"),
          h(Historial, { T, eventos: ev }))));
  }

  // ---------- ficha del cliente ----------
  // Busca en BC el cliente que corresponde a una ficha del CRM: sugiere por NIF, teléfono, email o nombre, y permite buscar a mano.
  function BuscarEnBC({ T, c, onVincular, ocupado }) {
    const [sug, setSug] = useState(null); const [q, setQ] = useState(""); const [res, setRes] = useState([]);
    const t = useRef(null);
    useEffect(() => { (async () => {
      const conds = [];
      const telsC = telsDe(c).map((x) => digTel(x).slice(-9)).filter((x) => x.length >= 9);
      const tel = telsC[0] || "", em = String(c.email || "").trim().toLowerCase(), nif = String(c.nif || "").replace(/[\s.-]/g, "").toUpperCase();
      if (nif.length >= 8) conds.push(`nif.ilike.%${qSafe(nif)}%`);
      telsC.forEach((x) => conds.push(`tels.ilike.%${x}%`));
      if (em.includes("@")) conds.push(`email.ilike.${qSafe(em)}`);
      const nom = qSafe([c.nombre, c.apellidos].filter(Boolean).join(" ")); if (nom.length >= 4) conds.push(`nombre.ilike.%${nom}%`);
      if (!conds.length) { setSug([]); return; }
      const { data } = await sb().from("bc_clientes").select("no,nombre,nif,telefono,movil,tels,email,ciudad").or(conds.join(",")).limit(6);
      const puntos = (x) => (nif && String(x.nif || "").toUpperCase().includes(nif) ? 4 : 0) + (telsC.some((y) => String(x.tels || "").includes(y)) ? 2 : 0) + (em && String(x.email || "").toLowerCase() === em ? 2 : 0);
      setSug((data || []).map((x) => ({ ...x, puntos: puntos(x) })).sort((a, b) => b.puntos - a.puntos));
    })(); }, [c.id]);
    useEffect(() => { clearTimeout(t.current); const v = qSafe(q); if (v.length < 2) { setRes([]); return; }
      t.current = setTimeout(async () => { const { data } = await sb().from("bc_clientes").select("no,nombre,nif,telefono,movil,email,ciudad").or(`nombre.ilike.%${v}%,no.ilike.%${v}%,nif.ilike.%${v}%,email.ilike.%${v}%${v.replace(/\D/g, "").length >= 3 ? `,tels.ilike.%${v.replace(/\D/g, "")}%` : ""}`).limit(8); setRes(data || []); }, 300); }, [q]);
    const fila = (x, destacar) => h("div", { key: x.no, "data-bc-cand": x.no, style: { display: "flex", justifyContent: "space-between", gap: "8px", alignItems: "center", padding: "7px 0", borderTop: `1px solid ${CH.ambar.bd}`, fontSize: "13px" } },
      h("span", null, h("b", null, x.nombre), " ", h("span", { style: { fontFamily: "'JetBrains Mono', monospace", fontSize: "12px", color: T.inkSoft } }, x.no),
        destacar && x.puntos ? h(Chip, { c: "verde", style: { marginLeft: "6px" } }, x.puntos >= 4 ? "Mismo NIF" : "Mismo teléfono / email") : null,
        h("div", { style: { fontSize: "12px", color: T.inkSoft } }, [x.nif, ...telsDe(x), x.email, x.ciudad].filter(Boolean).join(" · "))),
      h("button", { "data-bc-vincular": x.no, disabled: ocupado, onClick: () => onVincular(x.no), style: btn(T, destacar && x.puntos ? "p" : "s") }, "Es este: vincular"));
    return h("div", { "data-crm-buscar-bc": "1" },
      h("div", { style: { fontSize: "13px", fontWeight: 700, marginBottom: "4px" } }, "¿Ya existe en BC? Vincúlalo (también se emparejan sus vehículos)"),
      sug == null ? h("div", { style: { fontSize: "12.5px", color: T.inkSoft } }, "Buscando coincidencias…")
        : sug.length ? sug.map((x) => fila(x, true)) : h("div", { style: { fontSize: "12.5px", color: T.inkSoft } }, "No hay coincidencias por NIF, teléfono, email ni nombre."),
      h("input", { type: "search", value: q, onChange: (e) => setQ(e.target.value), placeholder: "Buscar otro cliente en BC (nombre, nº C0…, NIF, teléfono)", "aria-label": "Buscar en BC", style: { ...inp(T), marginTop: "8px" } }),
      res.filter((x) => !(sug || []).some((y) => y.no === x.no)).map((x) => fila(x, false)));
  }
  function ClientePanel({ T, F, id, casos, bcServ, onClose, onCaso, onNueva, onChanged }) {
    const [c, setC] = useState(null); const [d, setD] = useState({}); const [msg, setMsg] = useState(""); const [ev, setEv] = useState([]);
    const [alta, setAlta] = useState(null); // null | "trabajando" | { duplicados } | { error }
    const [nv, setNv] = useState({ modelo: "", matricula: "", bastidor: "" });
    const [vMsg, setVMsg] = useState(""); const [vTrab, setVTrab] = useState(false);
    const [psBC, setPsBC] = useState([]); const [gars, setGars] = useState([]);
    const cargar = async () => {
      const { data } = await sb().from("crm_clientes").select("*").eq("id", id).maybeSingle(); setC(data);
      sb().from("garantias").select("id,numero,estado,fabricante,reclamacion_no,reclamaciones,vehiculo,created_at").eq("cliente_id", id).order("created_at", { ascending: false }).then((r) => setGars(r.data || []));
      if (data) setD({ nombre: data.nombre || "", apellidos: data.apellidos || "", telefono: data.telefono || "", movil: data.movil || "", email: data.email || "", nif: data.nif || "", direccion: data.direccion || "", cp: data.cp || "", ciudad: data.ciudad || "", provincia: data.provincia || "", notas: data.notas || "" });
      const e = await sb().from("crm_eventos").select("*").eq("cliente_id", id).order("at", { ascending: false }).limit(30); setEv(e.data || []);
      if (data && data.bc_no) { const ps = await sb().from("bc_productos_servicio").select("*").eq("cliente_no", data.bc_no).eq("activo", true); setPsBC(ps.data || []); } else setPsBC([]);
    };
    useEffect(() => { cargar(); }, [id]);
    if (!c) return h(Drawer, { T, onClose, width: 760, label: "Ficha del cliente" }, h("div", { style: { padding: "24px", color: T.inkSoft } }, "Cargando…"));
    const set = (k) => (e) => setD((x) => ({ ...x, [k]: e.target.value }));
    const guardar = async () => {
      const p = {}; Object.keys(d).forEach((k) => { const v = String(d[k] || "").trim() || null; if (v !== (c[k] || null)) p[k] = v; });
      if (!p.nombre && p.hasOwnProperty("nombre")) { setMsg("El nombre no puede quedar vacío."); return; }
      if (!Object.keys(p).length) { setMsg("No hay cambios."); return; }
      const { error } = await sb().from("crm_clientes").update(p).eq("id", c.id); if (error) { setMsg("No se pudo guardar: " + error.message); return; }
      if (c.bc_no && Object.keys(p).some((k) => k !== "notas")) {
        setMsg("Guardado en el CRM. Actualizando la ficha en BC…");
        const res = await enviarABC(c.id, false, "actualizar_cliente");
        setMsg(res.ok ? (res.sinCambios ? "Guardado. BC ya tenía esos datos." : `Guardado en el CRM y en BC (${(res.cambiados || []).join(", ")}).`) : "Guardado en el CRM, pero BC no lo aceptó: " + (res.error || "error"));
      } else setMsg("Guardado.");
      cargar(); onChanged && onChanged();
    };
    const setTipoCli = async (v) => { const { error } = await sb().from("crm_clientes").update({ tipo_cliente: v }).eq("id", c.id); setMsg(error ? "No se pudo guardar: " + error.message : `Marcado como ${lbl(TIPOS_CLI, v).toLowerCase()}.`); cargar(); onChanged && onChanged(); };
    const vehiculos = (Array.isArray(c.vehiculos) ? c.vehiculos : []).map(asVeh);
    const setVehiculos = async (lista) => { const { error } = await sb().from("crm_clientes").update({ vehiculos: lista }).eq("id", c.id); if (error) setVMsg("No se pudo guardar: " + error.message); await cargar(); return !error; };
    const sincVehiculos = async () => {
      if (!c.bc_no) return;
      setVTrab(true); setVMsg("Enviando a BC…");
      const res = await enviarABC(c.id, false);
      setVTrab(false); setVMsg(res.ok ? (res.vehiculos && res.vehiculos.length ? res.vehiculos.join(" · ") : "Nada pendiente de enviar.") : "No se pudo: " + (res.error || "error"));
      cargar(); onChanged && onChanged();
    };
    const addVeh = async () => {
      const v = { modelo: nv.modelo.trim(), matricula: normMat(nv.matricula), bastidor: normMat(nv.bastidor) };
      if (!v.modelo) { setVMsg("Pon al menos el modelo."); return; }
      if (vehiculos.some((x) => mismoVeh(x, v))) { setVMsg("Ese vehículo ya está en la ficha."); return; }
      Object.keys(v).forEach((k) => { if (!v[k]) delete v[k]; });
      if (await setVehiculos([...vehiculos, v])) { setNv({ modelo: "", matricula: "", bastidor: "" }); if (c.bc_no) await sincVehiculos(); else setVMsg("Guardado. Se creará en BC al dar de alta al cliente."); }
    };
    const forzarVeh = async (i) => { const l = vehiculos.slice(); l[i] = { ...l[i], forzar: true }; delete l[i].bc_error; if (await setVehiculos(l)) await sincVehiculos(); };
    const importarVeh = async (p) => { if (await setVehiculos([...vehiculos, vehDeBC(p)])) setVMsg(`Añadido ${p.descripcion || p.no} a la ficha.`); };
    const psSinFicha = psBC.filter((p) => !vehiculos.some((v) => v.bc_ps === p.no || (normMat(v.matricula) && normMat(v.matricula) === p.serie_norm)));
    const darAlta = async (forzar) => {
      setAlta("trabajando");
      try {
        const { data, error } = await sb().functions.invoke("crm-alta-bc", { body: { cliente_id: c.id, forzar: !!forzar } });
        let res = data;
        if (error) { try { res = error.context && (await error.context.json()); } catch (e) {} if (!res) res = { error: error.message }; }
        if (res && res.duplicados) { setAlta({ duplicados: res.duplicados }); return; }
        if (res && res.ok) { setAlta(null); setMsg(`Dado de alta en BC como ${res.bc_no}.` + (res.vehiculos && res.vehiculos.length ? " Vehículos: " + res.vehiculos.join(" · ") : "")); cargar(); onChanged && onChanged(); return; }
        setAlta({ error: (res && res.error) || "Error desconocido" });
      } catch (e) { setAlta({ error: String(e.message || e) }); }
    };
    // Vincula la ficha con un cliente que ya existe en BC y empareja sus vehículos con los productos de servicio de BC (por matrícula o bastidor)
    const vincular = async (no) => {
      setAlta("trabajando");
      const { error } = await sb().from("crm_clientes").update({ bc_no: no }).eq("id", c.id);
      if (error) { setAlta({ error: /duplicate|unique/i.test(error.message) ? "Ese cliente de BC ya está vinculado a otra ficha del CRM." : error.message }); return; }
      const ps = (await sb().from("bc_productos_servicio").select("*").eq("cliente_no", no).eq("activo", true)).data || [];
      const hechos = [];
      const lista = vehiculos.map((v) => {
        if (v.bc_ps) return v;
        const m = normMat(v.matricula), bs = normMat(v.bastidor);
        const p = ps.find((x) => (m && x.serie_norm === m) || (bs && normMat(x.alias || "").includes(bs)));
        if (!p) return v;
        hechos.push(`${v.modelo || p.descripcion} → ${p.no}`);
        const nv = { ...v, bc_ps: p.no }; delete nv.bc_error; delete nv.forzar; return nv;
      });
      if (hechos.length) await sb().from("crm_clientes").update({ vehiculos: lista }).eq("id", c.id);
      await sb().from("crm_eventos").insert({ tipo: "bitacora", detalle: { clase: "nota" }, texto: `Ficha vinculada al cliente de BC ${no}.` + (hechos.length ? " Vehículos: " + hechos.join(" · ") : ""), cliente_id: c.id });
      setAlta(null); setMsg(`Vinculado al cliente de BC ${no}.` + (hechos.length ? " Vehículo vinculado: " + hechos.join(" · ") + "." : vehiculos.length ? " Ningún vehículo coincide por matrícula o bastidor: revísalo abajo." : ""));
      cargar(); onChanged && onChanged();
    };
    // Documentos de BC del cliente que aún no están en ningún caso, y casos abiertos donde vincularlos
    const enCasos = new Set(casos.flatMap(claveDocs));
    const abiertos = casos.filter((x) => x.cliente_id === c.id && !est(x.estado).fin);
    const vincularDoc = async (doc, caso) => {
      const p = doc.tipo === "oferta" ? { oferta_bc: doc.no } : { pedido_bc: doc.no };
      if (doc.tipo === "oferta" && caso.estado === "presupuesto_por_hacer") p.estado = "presupuesto_hecho";
      const { error } = await sb().from("crm_casos").update(p).eq("id", caso.id);
      setMsg(error ? "No se pudo vincular: " + error.message : `${doc.tipo === "oferta" ? "Oferta" : "Pedido"} ${doc.no} vinculado al caso.`);
      onChanged && onChanged();
    };
    const susCasos = casos.filter((x) => x.cliente_id === c.id);
    const docs = c.bc_no ? bcServ.filter((x) => x.cliente_no === c.bc_no).sort((a, b) => String(b.fecha_pedido || "").localeCompare(String(a.fecha_pedido || ""))) : [];
    const I = inp(T);
    const th = { fontSize: "11px", letterSpacing: ".08em", textTransform: "uppercase", color: T.inkSoft, fontWeight: 700, padding: "8px", textAlign: "left", borderBottom: `1.5px solid ${T.border}` };
    const td = { padding: "9px 8px", borderBottom: `1px solid ${T.border}`, fontSize: "13.5px", whiteSpace: "nowrap" };
    return h(Drawer, { T, onClose, width: 760, label: "Ficha del cliente" },
      h("div", { style: { background: T.surface, padding: "18px 22px", borderBottom: `1px solid ${T.border}`, display: "flex", flexWrap: "wrap", gap: "10px", alignItems: "center" } },
        h("div", { style: { fontFamily: F.display, fontSize: "26px", fontWeight: 800 } }, nombreCli(c)),
        c.bc_no ? h(Chip, { c: "verde" }, "Cliente BC ", h("span", { style: { fontFamily: "'JetBrains Mono', monospace" } }, c.bc_no)) : h(Chip, { c: "ambar" }, "Pendiente de alta en BC"),
        h("div", { style: { marginLeft: "auto", display: "flex", gap: "8px" } }, h("button", { onClick: () => onNueva(c), style: btn(T, "p") }, "+ Nueva consulta"), h("button", { onClick: onClose, "aria-label": "Cerrar", style: { border: "none", background: "transparent", cursor: "pointer", fontSize: "22px", color: T.inkSoft } }, "×"))),
      h("div", { style: { padding: "16px 22px 40px", display: "flex", flexDirection: "column", gap: "14px" } },
        !c.bc_no ? h(Box, { T, tone: "ambar" }, h(Lbl, { T }, "Business Central"),
          h(BuscarEnBC, { T, c, onVincular: vincular, ocupado: alta === "trabajando" }),
          h("div", { style: { fontSize: "13px", margin: "12px 0 8px", paddingTop: "10px", borderTop: `1px solid ${CH.ambar.bd}` } }, h("b", null, "¿No existe en BC? "), "Se crea con la configuración habitual (GENERICO · NAC · CLIENTES, 30D, precios IVA incluido). Antes se comprueba que no exista ya."),
          alta === "trabajando" ? h("div", { style: { fontSize: "13px", color: T.inkSoft } }, "Comprobando y creando en BC…")
            : alta && alta.duplicados ? h("div", null, h("div", { style: { fontSize: "13px", fontWeight: 700, marginBottom: "6px", color: T.warn } }, "Ya hay clientes en BC que coinciden. ¿Es alguno de estos?"),
              alta.duplicados.map((x) => h("div", { key: x.no, style: { display: "flex", justifyContent: "space-between", gap: "8px", alignItems: "center", padding: "6px 0", borderTop: `1px solid ${T.border}`, fontSize: "13px" } },
                h("span", null, h("b", null, x.nombre), " ", h("span", { style: { fontFamily: "'JetBrains Mono', monospace", fontSize: "12px", color: T.inkSoft } }, x.no), h("div", { style: { fontSize: "12px", color: T.inkSoft } }, [x.telefono, x.email, x.ciudad].filter(Boolean).join(" · "))),
                h("button", { onClick: () => vincular(x.no), style: btn(T, "s") }, "Es este: vincular"))),
              h("div", { style: { display: "flex", gap: "8px", marginTop: "8px" } }, h("button", { onClick: () => darAlta(true), style: btn(T) }, "No es ninguno: crear cliente nuevo"), h("button", { onClick: () => setAlta(null), style: btn(T) }, "Cancelar")))
            : h("div", { style: { display: "flex", gap: "8px", alignItems: "center", flexWrap: "wrap" } }, h("button", { "data-crm-alta": "1", onClick: () => darAlta(false), style: btn(T, "p") }, "Dar de alta en BC"),
              alta && alta.error ? h("span", { style: { fontSize: "12.5px", color: T.danger } }, alta.error) : null)) : null,
        h("div", { style: { display: "flex", flexWrap: "wrap", gap: "14px", alignItems: "flex-start" } },
          h("div", { style: { flex: "1 1 300px", display: "flex", flexDirection: "column", gap: "14px" } },
            h(Box, { T }, h(Lbl, { T }, "Datos"),
              h("div", { "data-crm-tipo-cli": "1", style: { marginBottom: "10px" } }, h("div", { style: { fontSize: "12px", fontWeight: 800, color: T.inkSoft, marginBottom: "5px" } }, "Tipo de cliente"),
                h(Seg, { T, opts: TIPOS_CLI, value: c.tipo_cliente || "", onChange: setTipoCli }), !c.tipo_cliente ? h("div", { style: { fontSize: "12px", color: T.warn, marginTop: "4px" } }, "Sin marcar: ¿nos compró el vehículo?") : null),
              h("div", { style: { display: "grid", gridTemplateColumns: "1fr 1fr", gap: "8px" } },
                [["nombre", "Nombre"], ["apellidos", "Apellidos"], ["telefono", "Teléfono"], ["movil", "Móvil"], ["email", "Email", { gridColumn: "1 / -1" }], ["direccion", "Dirección"], ["ciudad", "Población"], ["provincia", "Provincia"], ["cp", "Código postal"], ["nif", "NIF (opcional)"]].map(([k, l, st]) =>
                  h(Field, { key: k, T, label: l, style: k === "direccion" ? { gridColumn: "1 / -1" } : st || null }, h("input", { "data-crm-cli-campo": k, value: d[k] || "", onChange: set(k), style: I }))),
                h(Field, { T, label: "Notas", style: { gridColumn: "1 / -1" } }, h("textarea", { rows: 2, value: d.notas || "", onChange: set("notas"), style: { ...I, resize: "vertical" } }))),
              h("div", { style: { display: "flex", gap: "8px", alignItems: "center", marginTop: "10px", flexWrap: "wrap" } }, h("button", { "data-crm-guardar-cli": "1", onClick: guardar, style: btn(T, "p") }, c.bc_no ? "Guardar datos (también en BC)" : "Guardar datos"), msg ? h("span", { style: { fontSize: "12.5px", color: /^No se|no lo aceptó/.test(msg) ? T.danger : T.ok } }, msg) : null)),
            h(Box, { T }, h("div", { style: { display: "flex", justifyContent: "space-between", alignItems: "center", gap: "8px" } }, h(Lbl, { T }, "Vehículos"), c && c.bc_no ? h(BotonSyncBC, { T, small: true, onDone: cargar }) : null),
              vehiculos.length ? vehiculos.map((v, i) => h("div", { key: i, "data-crm-veh": i, style: { padding: "7px 0", borderTop: i ? `1px solid ${T.border}` : "none", fontSize: "13.5px" } },
                h("div", { style: { display: "flex", justifyContent: "space-between", alignItems: "center", gap: "8px" } },
                  h("span", null, h("b", null, v.modelo || "(sin modelo)"), v.matricula ? h("span", { style: { fontFamily: "'JetBrains Mono', monospace", fontSize: "12.5px", marginLeft: "8px" } }, normMat(v.matricula)) : null),
                  h("button", { onClick: () => setVehiculos(vehiculos.filter((_, j) => j !== i)), title: "Solo lo quita del CRM; en BC no se toca", style: { ...btn(T, "s"), color: T.inkSoft } }, "Quitar de la ficha")),
                v.bastidor ? h("div", { style: { fontSize: "12px", color: T.inkSoft } }, "Bastidor: ", h("span", { style: { fontFamily: "'JetBrains Mono', monospace" } }, v.bastidor)) : null,
                h("div", { style: { marginTop: "3px", display: "flex", gap: "6px", alignItems: "center", flexWrap: "wrap" } },
                  v.bc_ps ? h(Chip, { c: "verde" }, "BC ", h("span", { style: { fontFamily: "'JetBrains Mono', monospace" } }, v.bc_ps))
                    : v.bc_error ? h(React.Fragment, null, h("span", { style: { fontSize: "12px", color: T.danger } }, v.bc_error), h("button", { onClick: () => forzarVeh(i), disabled: vTrab, style: btn(T, "s") }, "Crear igualmente"))
                    : c.bc_no ? h(React.Fragment, null, h(Chip, { c: "ambar" }, "Pendiente de BC"), h("button", { onClick: sincVehiculos, disabled: vTrab, style: btn(T, "s") }, "Enviar a BC"))
                    : h(Chip, { c: "ambar" }, "Se creará en BC al dar de alta al cliente"))))
                : h("div", { style: { fontSize: "13px", color: T.inkFaint } }, "Sin vehículos."),
              h("div", { style: { display: "grid", gridTemplateColumns: "1fr", gap: "6px", marginTop: "10px", background: T.bg, borderRadius: "10px", padding: "10px" } },
                h("input", { value: nv.modelo, onChange: (e) => setNv((x) => ({ ...x, modelo: e.target.value })), placeholder: "Modelo (p. ej. TESSORO 444)", "aria-label": "Modelo", style: I }),
                h("div", { style: { display: "grid", gridTemplateColumns: "1fr 1.4fr", gap: "6px" } },
                  h("input", { value: nv.matricula, onChange: (e) => setNv((x) => ({ ...x, matricula: e.target.value })), placeholder: "Matrícula", "aria-label": "Matrícula", style: I }),
                  h("input", { value: nv.bastidor, onChange: (e) => setNv((x) => ({ ...x, bastidor: e.target.value })), placeholder: "Bastidor (opcional)", "aria-label": "Bastidor", style: I })),
                h("button", { "data-crm-add-veh": "1", onClick: addVeh, disabled: vTrab, style: btn(T, "p") }, c.bc_no ? "Añadir vehículo (se crea también en BC)" : "Añadir vehículo")),
              vMsg ? h("div", { style: { fontSize: "12.5px", marginTop: "6px", color: /No se|No se pudo|ya está/.test(vMsg) ? T.danger : T.ok } }, vMsg) : null,
              psSinFicha.length ? h("div", { style: { marginTop: "10px" } }, h("div", { style: { fontSize: "12px", color: T.inkSoft, marginBottom: "4px" } }, "En BC tiene también estos vehículos:"),
                psSinFicha.map((p) => h("div", { key: p.no, style: { display: "flex", justifyContent: "space-between", alignItems: "center", gap: "8px", fontSize: "13px", padding: "4px 0" } },
                  h("span", null, h("b", null, p.descripcion || "—"), " ", h("span", { style: { fontFamily: "'JetBrains Mono', monospace", fontSize: "12px", color: T.inkSoft } }, [p.serie, p.no].filter(Boolean).join(" · "))),
                  h("button", { onClick: () => importarVeh(p), style: btn(T, "s") }, "Añadir a la ficha")))) : null)),
          h("div", { style: { flex: "999 1 360px", minWidth: 0, display: "flex", flexDirection: "column", gap: "14px" } },
            h(Box, { T }, h(Lbl, { T }, `Casos (${susCasos.length})`),
              susCasos.length ? susCasos.map((x) => h("button", { key: x.id, onClick: () => onCaso(x.id), style: { display: "flex", width: "100%", justifyContent: "space-between", gap: "8px", alignItems: "center", padding: "8px 0", border: "none", borderTop: `1px solid ${T.border}`, background: "transparent", cursor: "pointer", fontFamily: "inherit", color: T.ink, textAlign: "left" } },
                h("span", null, h("b", null, lblTipos(x.tipo)), h("div", { style: { fontSize: "12px", color: T.inkSoft } }, `${fFecha(x.created_at)} · ${vehsCaso(x) || "—"}`)), h(Chip, { c: est(x.estado).c }, est(x.estado).l)))
                : h("div", { style: { fontSize: "13px", color: T.inkFaint } }, "Sin casos abiertos.")),
            gars.length ? h(Box, { T, tone: "violeta" }, h(Lbl, { T }, `Garantías (${gars.length})`),
              gars.map((g) => h("button", { key: g.id, onClick: () => abrirExpediente(g.id), style: { display: "flex", width: "100%", justifyContent: "space-between", gap: "8px", alignItems: "center", padding: "8px 0", border: "none", borderTop: `1px solid ${T.border}`, background: "transparent", cursor: "pointer", fontFamily: "inherit", color: T.ink, textAlign: "left" } },
                h("span", null, h("b", { style: { fontFamily: "'JetBrains Mono', monospace" } }, g.numero), " ", g.fabricante || "", h("div", { style: { fontSize: "12px", color: T.inkSoft } }, `${fFecha(g.created_at)} · ${vehTxt(g.vehiculo) || "—"}${numsGestion(g).length ? " · nº " + numsGestion(g).join(", ") : ""}`)),
                h("span", { style: { fontSize: "12px", fontWeight: 800, color: T.rust } }, "abrir →")))) : null,
            h(Box, { T }, h(Lbl, { T }, "En Business Central"),
              !c.bc_no ? h("div", { style: { fontSize: "13px", color: T.inkFaint } }, "Aún no está en BC.")
                : docs.length ? h("div", { style: { overflowX: "auto" } }, h("table", { style: { width: "100%", borderCollapse: "collapse", minWidth: "460px" } },
                  h("thead", null, h("tr", null, ["Documento", "Nº", "Fecha", "Estado", "IVA incl.", "Caso"].map((x) => h("th", { key: x, style: th }, x)))),
                  h("tbody", null, docs.map((x) => h("tr", { key: x.tipo + x.no, style: { color: x.activo ? T.ink : T.inkSoft } },
                    h("td", { style: td }, x.tipo === "oferta" ? "Oferta" : "Pedido"), h("td", { style: { ...td, fontFamily: "'JetBrains Mono', monospace", fontSize: "12.5px" } }, x.no),
                    h("td", { style: td }, x.fecha_pedido ? fFecha(x.fecha_pedido) : "—"), h("td", { style: td }, x.activo ? x.estado || "—" : h(Chip, null, "Ya no está en BC")), h("td", { style: { ...td, textAlign: "right", fontWeight: 700 } }, eur(x.importe_iva)),
                    h("td", { style: td }, enCasos.has(x.tipo + ":" + String(x.no).toUpperCase()) ? h(Chip, { c: "verde" }, "Vinculado")
                      : !x.activo ? "—" : abiertos.filter((k) => !(x.tipo === "oferta" ? k.oferta_bc : k.pedido_bc)).map((k) => h("button", { key: k.id, "data-crm-doc-vincular": x.no, onClick: () => vincularDoc(x, k), title: k.consulta || "", style: { ...btn(T, "s"), display: "block", marginBottom: "4px" } }, `Vincular a: ${lbl(TIPOS, k.tipo)}${k.vehiculo ? " · " + k.vehiculo : ""}`))))))))
                : h("div", { style: { fontSize: "13px", color: T.inkFaint } }, "Sin ofertas ni pedidos de servicio abiertos.")),
            h(Box, { T }, h(Lbl, { T }, "Últimos movimientos"), h(Historial, { T, eventos: ev }))))));
  }

  // ---------- nueva consulta ----------
  function NuevaConsulta({ T, F, inicial, onClose, onCreated }) {
    const me = yo();
    const manana = new Date(Date.now() + 864e5); manana.setHours(13, 0, 0, 0);
    const [q, setQ] = useState(""); const [res, setRes] = useState([]);
    const [sel, setSel] = useState(inicial.cliente ? { tipo: "crm", c: inicial.cliente } : inicial.bc ? { tipo: "bc", bc: inicial.bc } : null);
    const [cli, setCli] = useState({ nombre: "", apellidos: "", telefono: "", email: "", nif: "", direccion: "", ciudad: "", provincia: "", cp: "" });
    const [veh, setVeh] = useState({ modelo: "", matricula: "", bastidor: "" });
    const [vehSels, setVehSels] = useState([]); // índices de los vehículos ya existentes elegidos (el primero es el principal)
    const vehSel = vehSels.length ? vehSels[0] : null;
    const setVehSel = (i) => setVehSels(i == null ? [] : [i]);
    const [otroVeh, setOtroVeh] = useState(false); // además de los elegidos, uno nuevo escrito a mano
    const [vehBC, setVehBC] = useState([]);
    const [k, setK] = useState({ canal: "telefono", tipo: inicial.tipo || "reparacion", consulta: "", proxima_accion: "Responder al cliente", responsable: "", fecha_limite: toLocalInput(manana.toISOString()) });
    const [err, setErr] = useState(""); const [guardando, setGuardando] = useState(false);
    const [tipoCli, setTipoCli] = useState(inicial.cliente && inicial.cliente.tipo_cliente ? inicial.cliente.tipo_cliente : "");
    useEffect(() => { if (sel && sel.tipo === "crm" && sel.c.tipo_cliente) setTipoCli(sel.c.tipo_cliente); }, [sel]);
    const t = useRef(null);
    useEffect(() => { clearTimeout(t.current); if (sel || qSafe(q).length < 2) { setRes([]); return; } t.current = setTimeout(async () => { try { setRes(await buscarClientes(q)); } catch (e) {} }, 300); }, [q, sel]);
    const noBC = sel ? (sel.tipo === "crm" ? sel.c.bc_no : sel.bc.no) : null;
    const cargarVehBC = async () => { if (!noBC) return; const r = await sb().from("bc_productos_servicio").select("*").eq("cliente_no", noBC).eq("activo", true); setVehBC(r.data || []); };
    useEffect(() => { setVehSel(null); setOtroVeh(false); setVehBC([]); cargarVehBC(); }, [sel]);
    // Aviso de duplicados: lo que ya hay abierto de este cliente o de este vehículo
    const [abCli, setAbCli] = useState([]); const [abVeh, setAbVeh] = useState([]);
    useEffect(() => { let vivo = true; setAbCli([]);
      (async () => { let id = sel && sel.tipo === "crm" ? sel.c.id : null;
        if (!id && sel && sel.tipo === "bc") { const r = await sb().from("crm_clientes").select("id").eq("bc_no", sel.bc.no).maybeSingle(); id = r.data && r.data.id; }
        if (id) { const xs = await abiertosDeCliente(id); if (vivo) setAbCli(xs); } })().catch(() => {});
      return () => { vivo = false; }; }, [sel]);
    const tv = useRef(null);
    const vehClaves = (() => { const v = vehSel != null ? (vehExistentes0()[vehSel] || {}) : veh; return [normMat(v.matricula), normMat(v.bastidor)].filter((x) => pareceVehiculo(x)); })();
    useEffect(() => { clearTimeout(tv.current); if (!vehClaves.length) { setAbVeh([]); return; }
      tv.current = setTimeout(async () => { const rs = await Promise.all(vehClaves.map(buscarVehiculo)); setAbVeh(rs.flatMap((r) => r.abiertos)); }, 400); }, [vehClaves.join("|")]);
    const abrirDesdeAqui = (x) => { onClose(); abrirAbierto(x); };
    function vehExistentes0() { const own = sel && sel.tipo === "crm" ? (sel.c.vehiculos || []).map(asVeh) : []; const extra = vehBC.filter((p) => !own.some((v) => v.bc_ps === p.no)).map(vehDeBC); return [...own, ...extra]; }
    const vehExistentes = (() => { const own = sel && sel.tipo === "crm" ? (sel.c.vehiculos || []).map(asVeh) : []; const extra = vehBC.filter((p) => !own.some((v) => v.bc_ps === p.no)).map(vehDeBC); return [...own, ...extra]; })();
    const setC = (f) => (e) => setCli((x) => ({ ...x, [f]: e.target.value }));
    const setKk = (f) => (e) => setK((x) => ({ ...x, [f]: e.target.value }));
    // Datos leídos de la foto del permiso o de la ficha técnica
    const fotoDoc = useRef(null); const [docLeido, setDocLeido] = useState(""); const [docSug, setDocSug] = useState([]);
    const usarDoc = (d) => {
      fotoDoc.current = d.file || null;
      if (d.modelo || d.matricula || d.bastidor) { setVehSel(null); setVeh({ modelo: d.modelo || "", matricula: d.matricula || "", bastidor: d.bastidor || "" }); }
      if (!sel) { setCli((x) => ({ ...x, nombre: d.nombre || x.nombre, apellidos: d.apellidos || x.apellidos })); setQ(d.matricula || d.bastidor || [d.nombre, d.apellidos].filter(Boolean).join(" ")); }
      setDocLeido(sel ? "Vehículo rellenado con lo leído (el cliente ya estaba elegido)." : "Rellenado con lo leído. Si ya es cliente, aparece abajo: elígelo. Si no, completa teléfono o email.");
      // Clientes que encajan con el documento: por matrícula o bastidor exactos y por nombre (sin tildes, en cualquier orden)
      setDocSug([]);
      if (!sel) (async () => { try {
        const r = await sb().rpc("buscar_cliente_doc", { p_nombre: [d.nombre, d.apellidos].filter(Boolean).join(" "), p_matricula: d.matricula || null, p_bastidor: d.bastidor || null });
        const xs = (r.data || []).filter((x) => x && x.fila); if (!xs.length) return;
        const top = Math.max(...xs.map((x) => x.puntos || 0));
        setDocSug(xs.filter((x) => x.puntos >= Math.max(40, top - 15)).map((x) => ({ k: (x.tipo === "crm" ? "crm:" + x.fila.id : "bc:" + x.fila.no), tipo: x.tipo, ...(x.tipo === "crm" ? { c: x.fila } : { bc: x.fila }),
          motivo: /vehiculo/.test(x.motivos || "") ? (/nombre/.test(x.motivos) ? "mismo vehículo y nombre" : "mismo vehículo") : x.puntos >= 55 ? "mismo nombre" : "nombre parecido" })));
      } catch (e) {} })();
    };
    // La foto del documento se guarda en el caso (o en la garantía) al crearlo
    const guardarFotoDoc = async (caso, gid) => { const f = fotoDoc.current; if (!f) return; try {
      const blob = await comprimirFoto(f); const path = `${gid || caso.id}/${Date.now()}-doc.jpg`;
      const up = await sb().storage.from(gid ? "garantias" : "casos").upload(path, blob, { contentType: "image/jpeg", upsert: false }); if (up.error) return;
      if (gid) await sb().from("garantia_fotos").insert({ garantia_id: gid, path, etiqueta: "cliente", nombre: "Permiso / ficha técnica" });
      else await sb().from("crm_caso_fotos").insert({ caso_id: caso.id, path, etiqueta: "cliente", nombre: "Permiso / ficha técnica" }); } catch (e) {} };
    const I = inp(T);
    const guardar = async () => {
      setErr("");
      if (!sel && !cli.nombre.trim()) { setErr("Falta el nombre del cliente."); return; }
      if (!sel && !cli.telefono.trim() && !cli.email.trim()) { setErr("Pon al menos teléfono o email."); return; }
      if (!k.consulta.trim()) { setErr("Escribe la consulta."); return; }
      if (!tipoCli) { setErr("Indica si es cliente propio (nos compró el vehículo) o externo."); return; }
      setGuardando(true);
      try {
        let cliente;
        if (sel && sel.tipo === "crm") cliente = sel.c;
        else if (sel && sel.tipo === "bc") {
          const ex = await sb().from("crm_clientes").select("*").eq("bc_no", sel.bc.no).maybeSingle();
          if (ex.data) cliente = ex.data;
          else { const b = sel.bc; const ins = await sb().from("crm_clientes").insert({ bc_no: b.no, nombre: b.nombre || "(sin nombre)", telefono: b.telefono, movil: b.movil || null, email: b.email, direccion: b.direccion, cp: b.cp, ciudad: b.ciudad, provincia: b.provincia, nif: b.nif }).select("*").single(); if (ins.error) throw ins.error; cliente = ins.data; }
        } else {
          const row = {}; Object.keys(cli).forEach((f) => { row[f] = cli[f].trim() || null; });
          const ins = await sb().from("crm_clientes").insert(row).select("*").single(); if (ins.error) throw ins.error; cliente = ins.data;
        }
        if (cliente.tipo_cliente !== tipoCli) { const up = await sb().from("crm_clientes").update({ tipo_cliente: tipoCli }).eq("id", cliente.id).select("*").single(); if (!up.error) cliente = up.data; }
        const elegidos = vehSels.map((i) => vehExistentes[i]).filter(Boolean);
        if ((!elegidos.length || otroVeh) && veh.modelo.trim()) { const nv = { modelo: veh.modelo.trim(), matricula: normMat(veh.matricula), bastidor: normMat(veh.bastidor) }; Object.keys(nv).forEach((f) => { if (!nv[f]) delete nv[f]; }); elegidos.push(nv); }
        const elegido = elegidos[0] || null;
        let nuevoVeh = false;
        if (elegidos.length) {
          const vs = (Array.isArray(cliente.vehiculos) ? cliente.vehiculos : []).map(asVeh);
          const faltan = elegidos.filter((e) => !vs.some((x) => mismoVeh(x, e)));
          if (faltan.length) { const up = await sb().from("crm_clientes").update({ vehiculos: [...vs, ...faltan] }).eq("id", cliente.id); if (up.error) throw up.error; nuevoVeh = faltan.some((e) => !e.bc_ps); }
        }
        if (nuevoVeh && cliente.bc_no) enviarABC(cliente.id, false).catch(() => {}); // crea el producto de servicio en BC en segundo plano
        const ins = await sb().from("crm_casos").insert({ cliente_id: cliente.id, vehiculo: elegido ? vehTxt(elegido) : null, vehiculos_extra: elegidos.slice(1).map((e) => vehTxt(e)).filter(Boolean), canal: k.canal, tipo: k.tipo || "otro", consulta: k.consulta.trim(), estado: "pendiente_respuesta", rama: tieneGar(k.tipo) ? "garantia" : null,
          proxima_accion: null, responsable: k.responsable || null, fecha_limite: null }).select("*, cliente:crm_clientes(*)").single();
        if (ins.error) throw ins.error;
        if (tieneGar(k.tipo)) { const r = await pasarAGarantias(ins.data); await guardarFotoDoc(ins.data, r.gid); onCreated(r.caso, r.gid); return; }
        await guardarFotoDoc(ins.data, null);
        onCreated(ins.data);
      } catch (e) { setErr("No se pudo guardar: " + (e.message || e)); setGuardando(false); }
    };
    return h("div", { role: "dialog", "aria-label": "Nueva consulta", style: { position: "fixed", inset: 0, zIndex: 1250, display: "flex", alignItems: "flex-start", justifyContent: "center", overflowY: "auto", padding: "30px 12px" } },
      h("div", { onClick: onClose, style: { position: "fixed", inset: 0, background: "rgba(15,27,46,.35)" } }),
      h("div", { style: { position: "relative", width: "min(680px, 100%)", background: T.surface, borderRadius: "16px", border: `1px solid ${T.border}`, boxShadow: "0 20px 50px rgba(15,27,46,.2)", padding: "22px", display: "flex", flexDirection: "column", gap: "14px", fontFamily: F.body, color: T.ink } },
        h("div", { style: { display: "flex", justifyContent: "space-between", alignItems: "center" } }, h("div", { style: { fontFamily: F.display, fontSize: "22px", fontWeight: 800 } }, tieneGar(k.tipo) ? "Nueva garantía" : "Nueva consulta"), h("button", { onClick: onClose, "aria-label": "Cerrar", style: { border: "none", background: "transparent", cursor: "pointer", fontSize: "22px", color: T.inkSoft } }, "×")),
        window.AcllarLeerDoc ? h(window.AcllarLeerDoc.LeerDocumento, { T, onUsar: usarDoc }) : null,
        docLeido ? h("div", { "data-crm-doc-leido": "1", style: { fontSize: "12.5px", color: "#15803D", marginTop: "-6px" } }, "✓ " + docLeido) : null,
        sel ? h("div", { style: { display: "flex", justifyContent: "space-between", alignItems: "center", gap: "8px", background: T.bg, borderRadius: "10px", padding: "10px 12px" } },
          h("span", null, h("span", { style: { fontSize: "12px", color: T.inkSoft } }, "Cliente: "), h("b", null, sel.tipo === "crm" ? nombreCli(sel.c) : sel.bc.nombre), " ", (sel.tipo === "crm" ? sel.c.bc_no : sel.bc.no) ? h("span", { style: { fontFamily: "'JetBrains Mono', monospace", fontSize: "12px", color: T.inkSoft } }, sel.tipo === "crm" ? sel.c.bc_no : sel.bc.no) : h(Chip, { c: "ambar" }, "sin alta en BC")),
          h("button", { onClick: () => setSel(null), style: btn(T, "s") }, "Cambiar"))
          : h(React.Fragment, null,
            docSug.length ? h("div", { "data-crm-doc-sug": String(docSug.length), style: { border: "2px solid #4ADE80", borderRadius: "10px", overflow: "hidden" } },
              h("div", { style: { fontSize: "11px", fontWeight: 800, letterSpacing: ".08em", textTransform: "uppercase", color: "#166534", background: "#DCFCE7", padding: "6px 12px" } }, `📄 Según el documento leído, puede ser${docSug.length > 1 ? " uno de estos" : ""}`),
              docSug.map((r) => h("div", { key: r.k, "data-crm-doc-sug-item": r.tipo === "crm" ? r.c.id : r.bc.no },
                h("div", { style: { fontSize: "11.5px", color: "#166534", fontWeight: 700, padding: "4px 12px 0" } }, r.motivo),
                h(ResultadoCliente, { T, r, cta: "Usar", onPick: (x) => setSel(x) })))) : null,
            h(Field, { T, label: "1 · Escribe el teléfono, el nombre o la matrícula: si ya es cliente, aparece aquí" }, h("input", { type: "search", value: q, onChange: (e) => setQ(e.target.value), autoFocus: true, style: { ...I, borderColor: T.rust } })),
            res.length ? h("div", { style: { border: `1px solid ${T.border}`, borderRadius: "10px", overflow: "hidden", marginTop: "-6px" } },
              h("div", { style: { fontSize: "11px", fontWeight: 800, letterSpacing: ".08em", textTransform: "uppercase", color: T.inkSoft, background: T.bg, padding: "6px 12px" } }, `Clientes que coinciden · ${res.length}`),
              res.map((r) => h(ResultadoCliente, { key: r.k, T, r, cta: "Usar", onPick: (x) => setSel(x) }))) : null,
            (res.abiertos || []).length ? h(YaAbiertos, { T, items: res.abiertos, titulo: "⚠ Abierto con este vehículo: revísalo antes de cargar otra consulta", onOpen: abrirDesdeAqui }) : null,
            qSafe(q).length >= 2 ? h("div", { style: { display: "flex", gap: "8px", alignItems: "center", fontSize: "12.5px", color: T.inkSoft, marginTop: "-4px" } }, "¿Lo acabas de dar de alta en BC y no aparece?",
              h(BotonSyncBC, { T, small: true, onDone: async () => { try { setRes(await buscarClientes(q)); } catch (e) {} } })) : null,
            h("div", { style: { fontSize: "12px", color: T.inkSoft, marginTop: "-6px" } }, "¿No aparece? Rellena sus datos y se crea como cliente nuevo. El alta en BC se hace después desde su ficha, con un botón."),
            h("div", { style: { display: "grid", gridTemplateColumns: "1fr 1fr", gap: "10px" } },
              [["nombre", "Nombre"], ["apellidos", "Apellidos"], ["telefono", "Teléfono"], ["email", "Email"]].map(([f, l]) => h(Field, { key: f, T, label: l }, h("input", { value: cli[f], onChange: setC(f), style: I }))),
              h(Field, { T, label: "Dirección" }, h("input", { value: cli.direccion, onChange: setC("direccion"), style: I })),
              h(Field, { T, label: "NIF (opcional)" }, h("input", { value: cli.nif, onChange: setC("nif"), style: I })),
              h(Field, { T, label: "Población" }, h("input", { value: cli.ciudad, onChange: setC("ciudad"), style: I })),
              h("div", { style: { display: "grid", gridTemplateColumns: "1fr 1fr", gap: "10px" } },
                h(Field, { T, label: "Provincia" }, h("input", { value: cli.provincia, onChange: setC("provincia"), style: I })),
                h(Field, { T, label: "C.P." }, h("input", { value: cli.cp, onChange: setC("cp"), style: I }))))),
        h("div", { "data-crm-nueva-tipocli": "1" }, h("div", { style: { fontSize: "12px", fontWeight: 800, color: T.inkSoft, marginBottom: "5px" } }, "Tipo de cliente"), h(Seg, { T, opts: TIPOS_CLI, value: tipoCli, onChange: setTipoCli })),
        h("div", null, h("div", { style: { fontSize: "12px", fontWeight: 800, color: T.inkSoft, marginBottom: "5px", display: "flex", gap: "10px", alignItems: "center", flexWrap: "wrap" } }, "Vehículo",
            noBC ? h("span", { style: { fontWeight: 600, display: "inline-flex", gap: "6px", alignItems: "center" } }, "¿Falta alguno que está en BC?", h(BotonSyncBC, { T, small: true, onDone: cargarVehBC })) : null),
          vehExistentes.length ? h("div", { style: { display: "flex", flexWrap: "wrap", gap: "6px", marginBottom: "8px" } },
            vehExistentes.map((v, i) => { const on = vehSels.includes(i); return h("button", { key: i, type: "button", "data-crm-nueva-veh": i, title: "Puedes elegir más de uno", onClick: () => setVehSels((xs) => (xs.includes(i) ? xs.filter((y) => y !== i) : [...xs, i])), style: { ...btn(T, "s"), background: on ? T.ink : T.surface, color: on ? T.bg : T.ink } }, (on ? "✓ " : "") + (vehTxt(v) || v.modelo)); }),
            h("button", { type: "button", "data-crm-nueva-veh-otro": "1", onClick: () => (vehSels.length ? setOtroVeh((o) => !o) : null), style: { ...btn(T, "s"), borderStyle: "dashed", background: !vehSels.length || otroVeh ? T.bgAlt : T.surface } }, vehSels.length ? (otroVeh ? "✓ Y otro vehículo nuevo" : "+ Y otro vehículo nuevo") : "Otro vehículo")) : null,
          vehExistentes.length > 1 ? h("div", { style: { fontSize: "11.5px", color: T.inkSoft, margin: "-4px 0 6px" } }, "Si la consulta es de varios vehículos, márcalos todos.") : null,
          vehSel == null || otroVeh ? h("div", { style: { display: "grid", gridTemplateColumns: "1.3fr 1fr 1.3fr", gap: "8px" } },
            h("input", { value: veh.modelo, onChange: (e) => setVeh((x) => ({ ...x, modelo: e.target.value })), placeholder: "Modelo", "aria-label": "Modelo", style: I }),
            h("input", { value: veh.matricula, onChange: (e) => setVeh((x) => ({ ...x, matricula: e.target.value })), placeholder: "Matrícula", "aria-label": "Matrícula", style: I }),
            h("input", { value: veh.bastidor, onChange: (e) => setVeh((x) => ({ ...x, bastidor: e.target.value })), placeholder: "Bastidor (opcional)", "aria-label": "Bastidor", style: I })) : null),
        abVeh.length ? h(YaAbiertos, { T, items: abVeh, titulo: "⚠ Ya hay algo abierto de este vehículo. Si es la misma consulta, ábrela en vez de cargar otra.", onOpen: abrirDesdeAqui })
          : abCli.length ? h(YaAbiertos, { T, items: abCli, titulo: `Este cliente ya tiene ${abCli.length === 1 ? "algo abierto" : abCli.length + " cosas abiertas"}: mira que no sea lo mismo`, onOpen: abrirDesdeAqui }) : null,
        h("div", null, h("div", { style: { fontSize: "12px", fontWeight: 800, color: T.inkSoft, marginBottom: "5px" } }, "Canal"), h(Seg, { T, opts: CANALES, value: k.canal, onChange: (v) => setK((x) => ({ ...x, canal: v })) })),
        h("div", null, h("div", { style: { fontSize: "12px", fontWeight: 800, color: T.inkSoft, marginBottom: "5px" } }, "Tipo"), h(SegMulti, { T, opts: TIPOS, value: k.tipo, onChange: (v) => setK((x) => ({ ...x, tipo: v })) })),
        h(Field, { T, label: tieneGar(k.tipo) ? "Qué problema tiene (lo que cuenta el cliente)" : "Consulta" }, h("textarea", { rows: 3, value: k.consulta, onChange: setKk("consulta"), placeholder: tieneGar(k.tipo) ? "p. ej. gotea la claraboya trasera cuando llueve" : "¿Qué necesita?", style: { ...I, resize: "vertical" } })),
        tieneGar(k.tipo) ? h("div", { style: { background: CH.violeta.bg, border: `1px solid ${CH.violeta.bd}`, borderRadius: "12px", padding: "10px 12px", fontSize: "13px" } }, "Al guardar se abre su expediente de garantía, donde se piden las fotos al cliente, se analiza, se tramita con el fabricante y se da cita. Queda también registrado como caso.")
        : h("div", { style: { background: T.bg, borderRadius: "12px", padding: "12px", display: "grid", gridTemplateColumns: "2fr 1fr 1.3fr", gap: "10px" } },
          h("div", { style: { fontSize: "13px", alignSelf: "center" } }, h("b", null, "Siguiente paso: responder al cliente"), h("div", { style: { fontSize: "12px", color: T.inkSoft } }, "Plazo automático de 48 h; luego cada paso pone el suyo.")),
          h(Field, { T, label: "Responsable" }, h("select", { value: k.responsable, onChange: setKk("responsable"), style: I }, h("option", { value: "" }, "—"), RESPONSABLES.map((r) => h("option", { key: r, value: r }, r)))),
          h("span", null)),
        err ? h("div", { style: { color: T.danger, fontSize: "13px" } }, err) : null,
        h("div", { style: { display: "flex", justifyContent: "flex-end", gap: "10px" } }, h("button", { onClick: onClose, style: btn(T) }, "Cancelar"), h("button", { "data-crm-guardar-consulta": "1", onClick: guardar, disabled: guardando, style: btn(T, "p") }, guardando ? "Guardando…" : tieneGar(k.tipo) ? "Guardar y pasar a Garantías" : "Guardar consulta"))));
  }

  window.AcllarCRM = CRMView;
  window.AcllarCRM._test = { E, PL, plazo, chipPlazo, textoEvento };
  // Piezas compartidas con taller-garantias.js
  window.AcllarCRM._ui = { telsDe, telMovil, comprimirFoto, fotosLigadas, MECANICOS_CAL, colorMec, ElegirMecanico, ponerMecanico, MecanicoCita, E, est, lblTipos, darCitaCal, verCal, numsGestion, EnvioBox, EnvioInfo, VisorFotos, NombreLink, CitasHoy, cmpTxt, ordenar, useOrden, ThOrd, AvisoOrden, ChipNueva, esNueva, SegMulti, tiposDe, difVeh, bastidorDeAlias, CeldaClave, ZonaFotos, CierreBox, NuevaConsulta, Bitacora, ClientePanel, ChipCli, TIPOS_CLI, BITACORA, CLASES, telWa, irA, yo, fLarga, enviarABC, h, CH, Chip, btn, inp, Lbl, Box, Row, Field, Seg, Drawer, sb, quien, fFecha, fFechaHora, toLocalInput, fromLocalInput, eur, nombreCli, normMat, asVeh, vehTxt, vehDeBC, mismoVeh, buscarClientes, ResultadoCliente, qSafe, horas, mismoDia, pad, TIPOS, lbl };
})();
