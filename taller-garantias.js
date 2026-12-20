// taller-garantias.js  ---  TALLER → Garantías
// Las garantías de clientes entran por TALLER → Casos y pasan aquí al marcarlas como garantía.
// Recorrido: consulta → info pedida (fotos a post-venta@) → análisis (qué cubre) → cliente informado
// → tramitada en la web del fabricante (código de garantía, horas solicitadas, piezas) → respuesta
// (horas aprobadas) → piezas → cita → reparación → entrega → cierre (piezas repuestas).
// Tablas: garantias / garantia_lineas / garantia_fotos; bitácora e historial en crm_eventos (garantia_id).
// Fotos: bucket privado "garantias". Nada se borra: las líneas y fotos se anulan.
// Se carga después de taller-crm.js y usa sus piezas (window.AcllarCRM._ui).
(function () {
  if (!window.React || !window.AcllarCRM || !window.AcllarCRM._ui) return;
  const U = window.AcllarCRM._ui;
  const { CeldaClave, ZonaFotos, h, CH, Chip, btn, inp, Lbl, Box, Field, Seg, Drawer, sb, quien, fFecha, fFechaHora, toLocalInput, fromLocalInput, nombreCli, normMat, vehTxt,
    horas, pad, mismoDia, CitasHoy, cmpTxt, ordenar, useOrden, ThOrd, AvisoOrden, ChipNueva, NombreLink, VisorFotos, EnvioBox, EnvioInfo, numsGestion, darCitaCal, verCal, ElegirMecanico, ponerMecanico, MecanicoCita, esNueva, SegMulti, tiposDe, TIPOS, CierreBox, NuevaConsulta, Bitacora, ClientePanel, ChipCli, BITACORA, telWa, irA, yo, fLarga, enviarABC, fotosLigadas } = U;
  const { useState, useEffect, useRef } = React;

  const POSVENTA = "post-venta@ac-llar.com";
  const FAB_GARANTIA = [["Benimar", "Benimar"], ["Roller Team", "Roller Team"], ["Otro", "Otro"]];
  const ETIQUETAS = [["cliente", "Enviada por el cliente"], ["antes", "Antes"], ["despues", "Después"], ["pieza", "Pieza cambiada"], ["otra", "Otra"]];
  const COBERTURA = [["cubre", "Cubre garantía"], ["no_cubre", "No cubre"], ["a_valorar", "A valorar"]];
  const COB_C = { cubre: "verde", no_cubre: "rojo", a_valorar: "ambar" };
  // ¿Quién responde de cada problema? Es el primer filtro de la garantía.
  const RESP_C = { nosotros: "azul", fabricante: "verde", empresa: "violeta", no_cubre: "rojo" };
  const fabDe = (g) => (g && g.fabricante && g.fabricante !== "Otro" ? g.fabricante : "Fabricante");
  const respOpts = (g) => [["nosotros", "AC·LLAR"], ["fabricante", fabDe(g)], ["empresa", "Otra empresa"], ["no_cubre", "Taller · se cobra"]];
  const respLbl = (k, g, emp) => (k === "nosotros" ? "AC·LLAR" : k === "fabricante" ? fabDe(g) : k === "empresa" ? emp || "Otra empresa" : k === "no_cubre" ? "Taller · se cobra" : "Sin decidir");
  const empresaDe = (p, g) => (p.responde === "fabricante" ? fabDe(g) : p.responde === "empresa" ? (String(p.empresa || "").trim() || "Otra empresa") : null);
  // Marcas de accesorios y chasis que suelen tener su propia garantía (para sugerir «Otra empresa»)
  const EMPRESAS = ["Thetford", "Dometic", "Truma", "Fiamma", "Thule", "Webasto", "Alde", "Remis", "Seitz", "Victron", "Telair", "Teleco", "Maxview", "Lippert", "Al-Ko", "Omnistor",
    "Eberspächer", "Vitrifrigo", "Isotherm", "Schaudt", "CBE", "Nordelettronica", "Votronic", "Büttner", "Ford", "Fiat", "Peugeot", "Citroën", "Mercedes", "Renault", "Iveco", "Volkswagen"];
  const sinTilde = (x) => String(x || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
  const detectarEmpresa = (txt) => { const t = sinTilde(txt); return EMPRESAS.find((e) => new RegExp(`(^|[^a-z0-9])${sinTilde(e).replace("-", "-?")}([^a-z0-9]|$)`).test(t)) || null; };
  // Nºs de gestión por empresa. Los expedientes antiguos sin «gestiones» cuentan sus números como del fabricante.
  const gestionesDe = (g) => { const gs = Array.isArray(g && g.gestiones) ? g.gestiones.filter((x) => x && x.empresa) : [];
    if (gs.length) return gs.map((x) => ({ empresa: x.empresa, nums: (x.nums || []).filter(Boolean) }));
    const n = numsGestion(g); return n.length ? [{ empresa: fabDe(g), nums: n }] : []; };
  const numsDe = (g, emp) => ((gestionesDe(g).find((x) => sinTilde(x.empresa) === sinTilde(emp)) || {}).nums || []);
  const patchGestiones = (gs) => { const lim = gs.map((x) => ({ empresa: x.empresa, nums: [...new Set((x.nums || []).map((y) => String(y).trim()).filter(Boolean))] })).filter((x) => x.nums.length);
    const todos = [...new Set(lim.flatMap((x) => x.nums))]; return { gestiones: lim, reclamaciones: todos, reclamacion_no: todos[0] || null }; };
  const conNums = (g, emp, nums) => { const gs = gestionesDe(g); const i = gs.findIndex((x) => sinTilde(x.empresa) === sinTilde(emp));
    if (i >= 0) gs[i] = { ...gs[i], nums }; else gs.push({ empresa: emp, nums }); return patchGestiones(gs); };
  // Empresas que responden (fabricante u otra) según los problemas, más las que ya tienen nº de gestión
  const empresasDe = (g, problemas) => { const out = []; const add = (e) => { if (e && !out.some((x) => sinTilde(x) === sinTilde(e))) out.push(e); };
    problemas.forEach((p) => add(empresaDe(p, g))); gestionesDe(g).forEach((x) => add(x.empresa)); return out; };

  // Separa la descripción en problemas: uno por línea o viñeta; las subviñetas se suman al anterior; los párrafos largos se parten en frases.
  // Los títulos tipo «FUERA DE GARANTÍA:» o «REPARACIÓN:» marcan lo que viene después como «No cubre». Sugiere la empresa si nombra una marca.
  const RUIDO_G = [/^(de|from|enviado|sent|para|to|asunto|subject|cc|fecha|date)\s*:/i, /^enviado desde mi/i, /^sent from my/i,
    /^(hola|buen(os|as)? (d[ií]as|tardes|noches)|buenas|saludos|un saludo|un cordial saludo|saludos cordiales|gracias|muchas gracias|atentamente|un abrazo)[\s,.!¡]*$/i];
  const VIN_G = /^\s*(?:[•·▪◦●○\-–—*]|o(?=\s)|\d{1,2}[.)]|[a-z][.)])\s*/i;
  function partirProblemas(texto, fab) {
    const out = []; let seccion = null; if (!texto) return out;
    String(texto).replace(/\r/g, "").replace(/\u00a0/g, " ").split("\n").forEach((l0) => {
      const crudo = l0.replace(/\t/g, " "); let l = crudo.trim(); if (!l || RUIDO_G.some((re) => re.test(l))) return;
      const sub = (/^\s*o\s/.test(crudo) || /^\s{2,}[•·▪◦●○\-–—*]/.test(crudo) || /^\s*[◦○]/.test(crudo)) && out.length > 0;
      const vin = VIN_G.test(l); if (vin) l = l.replace(VIN_G, "").trim(); if (!l) return;
      if (!vin && l.length <= 60 && /:$/.test(l)) { seccion = /fuera de garant|no cubre|cobrar|reparaci[oó]n|presupuesto/i.test(l) ? "no_cubre" : null; return; }
      if (sub) { const p = out[out.length - 1]; p.t = `${p.t.replace(/[.\s]+$/, "")}. ${l}`; if (!p.empresa) { const e = detectarEmpresa(l); if (e && sinTilde(e) !== sinTilde(fab)) { p.empresa = e; if (!p.responde) p.responde = "empresa"; } } return; }
      const frases = l.length > 160 ? l.split(/(?<=[.!?])\s+(?=[¿¡A-ZÁÉÍÓÚÑ0-9])/) : [l];
      frases.forEach((f) => { f = f.trim(); if (!f) return;
        const e = detectarEmpresa(f), otra = e && sinTilde(e) !== sinTilde(fab);
        const resp = seccion === "no_cubre" || /hay que cobrar|se cobra|cobrarlo|a cargo del cliente/i.test(f) ? "no_cubre" : otra ? "empresa" : null;
        out.push({ t: f, responde: resp, empresa: otra ? e : null }); });
    });
    return out;
  }
  const NOW = "__now__";
  // Estados. cli: solo para clientes · flota: solo para vehículos de alquiler · cita: pide fecha · codigo: pide el código de garantía
  const EST = {
    consulta: { l: "Consulta recibida", c: "ambar", f: 0, sig: [{ to: "esperando_info", l: "Información pedida al cliente (sin enviar mensaje)", set: { info_pedida_at: NOW }, cli: true }, { to: "analisis", l: "Ya tengo fotos y explicación: analizar" }] },
    esperando_info: { l: "Esperando información del cliente", c: "ambar", f: 0, sig: [{ to: "analisis", l: "Información recibida: analizar" }] },
    analisis: { l: "Análisis y respuesta al cliente", c: "violeta", f: 1, sig: [
      { to: "tramitada", l: "Tramitada con el fabricante", set: { tramitada_at: NOW }, codigo: true },
      { to: "cita_asignada", l: "Garantía de AC·LLAR (sin fabricante): dar cita", set: { resultado: "propia", resolucion_at: NOW }, cita: true, propia: true },
      { to: "cerrada", l: "No es garantía: cerrar" }] },
    tramitada: { l: "Tramitada · esperando respuesta", c: "azul", f: 2, sig: [
      { to: "aprobada", l: "Aprobada", set: { resultado: "aprobada", resolucion_at: NOW } },
      { to: "parcial", l: "Aprobada parcial", set: { resultado: "parcial", resolucion_at: NOW } },
      { to: "rechazada", l: "Rechazada", set: { resultado: "rechazada", resolucion_at: NOW } }] },
    aprobada: { l: "Aprobada · dar cita", c: "verde", f: 3, sig: [{ to: "cita_asignada", l: "Dar cita (cuando estén las piezas)", cita: true }, { to: "envio_pendiente", l: "📦 Enviar la pieza al cliente (sin cita)", cli: true }] },
    parcial: { l: "Aprobada parcial · dar cita", c: "violeta", f: 3, sig: [{ to: "cita_asignada", l: "Dar cita (cuando estén las piezas)", cita: true }, { to: "envio_pendiente", l: "📦 Enviar la pieza al cliente (sin cita)", cli: true }, { to: "cerrada", l: "No se repara: cerrar" }] },
    envio_pendiente: { l: "Envío · esperando la pieza", c: "azul", f: 3, sig: [{ to: "enviada", l: "📦 Pieza enviada al cliente", envio: true }, { to: "cita_asignada", l: "Al final viene al taller: dar cita", cita: true }] },
    enviada: { l: "Enviada al cliente", c: "verde", f: 3, sig: [{ to: "cerrada", l: "Le ha llegado: cerrar expediente" }] },
    rechazada: { l: "Rechazada por el fabricante", c: "rojo", f: 2, sig: [{ to: "cerrada", l: "Cerrar expediente" }] },
    cita_asignada: { l: "Cita asignada", c: "verde", f: 3, sig: [{ to: "cerrada", l: "Reparación terminada: cerrar expediente" }, { to: "cita_asignada", l: "Cambiar la cita", cita: true }] },
    abierta: { l: "Abierta", c: "ambar", chasis: true, sig: [{ to: "cita_pedida", l: "Cita pedida en el concesionario" }, { to: "cerrada", l: "Cerrar" }] },
    cita_pedida: { l: "Cita pedida", c: "azul", chasis: true, sig: [{ to: "en_concesionario", l: "Vehículo en el concesionario" }, { to: "cerrada", l: "Cerrar" }] },
    en_concesionario: { l: "En el concesionario", c: "violeta", chasis: true, sig: [{ to: "cerrada", l: "Vuelto · cerrar" }] },
    cerrada: { l: "Cerrada", c: "gris", fin: true, f: 4, sig: [] },
    descartada: { l: "Descartada", c: "gris", fin: true, f: 4, sig: [] },
  };
  const est = (k) => EST[k] || { l: k || "—", c: "gris", sig: [] };
  const FASES = ["Consulta", "Análisis y respuesta", "Fabricante / empresa", "Cita o envío", "Cerrado"];
  const CAMPOS = { reclamaciones: "Nºs de gestión del fabricante", envio_agencia: "Agencia del envío", envio_seguimiento: "Nº de seguimiento", envio_direccion: "Dirección de envío", enviado_at: "Enviada", estado: "Estado", fabricante: "Fabricante", descripcion: "Descripción", reclamacion_no: "Nº de gestión del fabricante", motivo_cierre: "Motivo del cierre", resultado: "Resultado", concesionario: "Concesionario", cita_at: "Cita",
    notas: "Notas", vehiculo: "Vehículo", tramitada_at: "Tramitada", resolucion_at: "Resolución", horas: "Horas", horas_aprobadas: "Horas aprobadas", mecanico: "Mecánico", fecha: "Fecha", hecho_at: "Resuelto", hecho_por: "Resuelto por",
    referencia: "Referencia", cantidad: "Cantidad", origen_pieza: "Origen", repuesto_recibido_at: "Recibida / repuesta", anulada: "Anulada", fecha_entrada: "Entrada", archivado: "Archivado",
    cobertura: "Cobertura", responde: "Quién responde", empresa: "Empresa", gestiones: "Nºs de gestión", info_pedida_at: "Información pedida", cliente_informado_at: "Cliente informado", presupuesto_caso_id: "Presupuesto en Casos", tipo: "Tipo", caso_id: "Caso" };
  const num = (v) => (v === "" || v == null ? null : Number(String(v).replace(",", ".")));
  const fmtH = (n) => `${Number(n || 0).toLocaleString("es-ES", { maximumFractionDigits: 2 })} h`;
  const vehLinea = (v) => { const x = v || {}; return [x.ac, x.modelo, x.matricula ? normMat(x.matricula) : null].filter(Boolean).join(" · ") || "—"; };
  const esCli = (g) => g.origen === "cliente";
  const pasoVisible = (g) => (x) => (!x.cli || esCli(g)) && (!x.flota || !esCli(g));

  // Cada problema lleva sus horas de resolución; las piezas cuelgan del problema.
  function totales(lineas) {
    const vivas = lineas.filter((l) => !l.anulada);
    const pr = vivas.filter((l) => l.tipo === "problema"), pz = vivas.filter((l) => l.tipo === "pieza");
    const tr = vivas.filter((l) => l.tipo === "trabajo"); // expedientes antiguos
    return { horas: [...pr, ...tr].reduce((a, l) => a + Number(l.horas || 0), 0),
      piezas: pz.reduce((a, l) => a + Number(l.cantidad || 0), 0), lineasPieza: pz.length,
      pendFab: pz.filter((l) => !l.repuesto_recibido_at && l.origen_pieza !== "stock").length, problemas: pr.length };
  }
  function aviso(g, t) {
    const hEst = horas(g.estado_at || g.created_at), d = Math.floor(hEst / 24), e = g.estado;
    if (e === "consulta" && esCli(g) && hEst > 24) return { t: `Sin pedir información ${Math.max(1, d)} d`, c: "rojo" };
    if (e === "esperando_info" && hEst > 120) return { t: `Cliente sin enviar info ${d} d`, c: "rojo" };
    if (e === "analisis" && hEst > 72) return { t: esCli(g) && !g.cliente_informado_at ? `Sin responder al cliente ${d} d` : `Sin tramitar ${d} d`, c: "rojo" };
    if (e === "tramitada" && hEst > 168) return { t: `Fabricante ${d} d sin respuesta`, c: "ambar" };
    if ((e === "aprobada" || e === "parcial") && hEst > 72) return { t: `Sin cita ni envío ${d} d`, c: "rojo" };
    if (e === "envio_pendiente" && hEst > 360) return { t: `Pieza sin llegar ${d} d: reclamar`, c: "ambar" };
    if (e === "enviada" && hEst > 168) return { t: `¿Le llegó la pieza? ${d} d`, c: "ambar" };
    if (e === "cita_asignada" && g.cita_at) {
      const hc = (new Date(g.cita_at) - Date.now()) / 36e5;
      if (t && t.pendFab && hc < 72) return { t: `Faltan ${t.pendFab} pieza${t.pendFab > 1 ? "s" : ""} para la cita`, c: "rojo" };
      if (hc < -24) return { t: "Cita pasada: ¿cerrar?", c: "ambar" };
    }
    if (e === "cita_pedida" && g.cita_at && new Date(g.cita_at) < new Date()) return { t: "Cita pasada", c: "ambar" };
    return null;
  }
  function textoEventoG(ev) {
    const d = ev.detalle || {};
    if (ev.tipo === "g_creado") return `Expediente ${d.numero} creado`;
    if (ev.tipo === "g_linea_alta") return d.linea === "problema" ? `Problema añadido: “${d.descripcion || ""}”${d.horas ? " · " + fmtH(d.horas) : ""}` : d.linea === "trabajo" ? `Trabajo: “${d.descripcion || ""}” · ${fmtH(d.horas)} solicitadas` : `Pieza: ${d.cantidad || 1} × ${d.referencia ? d.referencia + " " : ""}${d.descripcion || ""}`;
    if (ev.texto) return ev.texto;
    const pref = ev.tipo === "g_linea_cambio" ? `${d.linea === "problema" ? "Problema" : d.linea === "trabajo" ? "Trabajo" : "Pieza"} “${d.descripcion || ""}”: ` : "";
    const partes = Object.keys(d).filter((k) => ev.tipo !== "g_linea_cambio" || !["linea", "descripcion"].includes(k)).map((k) => {
      const v = d[k] || {};
      if (k === "estado") return `Estado: ${est(v.de).l} → ${est(v.a).l}`;
      if (k === "anulada") return v.a ? "anulado" : "reactivado";
      if (k === "repuesto_recibido_at") return v.a ? "pieza recibida / repuesta" : "desmarcada como recibida";
      if (k === "responde") return `Quién responde: ${v.de ? respLbl(v.de, null, d.empresa && d.empresa.de) : "—"} → ${v.a ? respLbl(v.a, null, d.empresa && d.empresa.a) : "—"}`;
      if (k === "empresa" && d.responde) return null;
      if (k === "origen_pieza") return `Origen de la pieza: ${ORIGEN_L[v.de] || "—"} → ${ORIGEN_L[v.a] || "—"}`;
      if (k === "gestiones") { const f = (x) => (x || []).map((y) => `${y.empresa}: ${(y.nums || []).join(", ") || "—"}`).join(" · ") || "—"; return `Nºs de gestión: ${f(v.de)} → ${f(v.a)}`; }
      if ((k === "reclamaciones" || k === "reclamacion_no") && d.gestiones) return null;
      if (k === "cobertura") return `Cobertura: ${(COBERTURA.find((x) => x[0] === v.de) || ["", "—"])[1]} → ${(COBERTURA.find((x) => x[0] === v.a) || ["", "—"])[1]}`;
      if (k === "vehiculo" && U.difVeh) { const t = U.difVeh(v.de, v.a); if (t) return "Vehículo · " + t; }
      if (k === "reclamaciones") { const de = v.de || [], a = v.a || []; const mas = a.filter((x) => !de.includes(x)), menos = de.filter((x) => !a.includes(x));
        return [mas.length ? `Nº de gestión añadido: ${mas.join(", ")}` : "", menos.length ? `Nº de gestión quitado: ${menos.join(", ")}` : ""].filter(Boolean).join(" · ") || "Nºs de gestión"; }
      if (k === "reclamacion_no" && d.reclamaciones) return null;
      const f = (x) => (x == null || x === "" ? "—" : typeof x === "object" ? vehLinea(x) : /_at$/.test(k) ? fFechaHora(x) : String(x));
      return `${CAMPOS[k] || k}: ${f(v.de)} → ${f(v.a)}`;
    });
    return pref + (partes.filter(Boolean).join(" · ") || "cambio");
  }
  const ORIGEN_L = { stock: "De stock", fabricante: "La manda quien responde", pedida: "Pedida por nosotros" };
  // Nºs de gestión de una empresa: puede haber varios (garantías tramitadas por separado). Se añaden y se quitan; queda en el historial.
  function NumsGestion({ T, g, upd, trab, siempre, empresa }) {
    const emp = empresa || fabDe(g);
    const nums = numsDe(g, emp); const [abierto, setAbierto] = useState(false); const [n, setN] = useState("");
    const guardar = async (nl, txt) => upd(conNums(g, emp, nl), txt);
    const add = async () => { const x = n.trim(); if (!x) return; if (nums.includes(x)) { setN(""); setAbierto(false); return; } if (await guardar([...nums, x], "Nº de gestión añadido.")) { setN(""); setAbierto(false); } };
    const quitar = (x) => { if (window.confirm(`¿Quitar el nº de gestión ${x}? Queda en el historial.`)) guardar(nums.filter((y) => y !== x), "Nº de gestión quitado."); };
    const mono = { fontFamily: "'JetBrains Mono', monospace" };
    return h("span", { "data-g-nums": "1", style: { display: "inline-flex", gap: "6px", flexWrap: "wrap", alignItems: "center" } },
      nums.map((x) => h(Chip, { key: x, c: "violeta" }, "Nº ", h("span", { style: mono }, x),
        h("button", { "data-g-num-quitar": x, onClick: () => quitar(x), disabled: trab, title: "Quitar este nº", style: { border: "none", background: "transparent", cursor: "pointer", color: "inherit", fontWeight: 800, marginLeft: "4px", padding: 0 } }, "×"))),
      abierto ? h("span", { style: { display: "inline-flex", gap: "4px" } },
        h("input", { "data-g-num-nuevo": "1", autoFocus: true, value: n, onChange: (e) => setN(e.target.value), onKeyDown: (e) => { if (e.key === "Enter") add(); if (e.key === "Escape") setAbierto(false); }, placeholder: `nº de ${emp}`,
          style: { ...inp(T), width: "170px", padding: "3px 8px", fontSize: "12.5px", ...mono } }),
        h("button", { "data-g-num-ok": "1", onClick: add, disabled: trab || !n.trim(), style: { ...btn(T, "p"), padding: "3px 10px", fontSize: "12px" } }, "Añadir"),
        h("button", { onClick: () => { setAbierto(false); setN(""); }, style: { ...btn(T, "s"), padding: "3px 8px", fontSize: "12px" } }, "×"))
        : nums.length || siempre ? h("button", { "data-g-num-add": emp, onClick: () => setAbierto(true), style: { ...btn(T, "s"), padding: "2px 9px", fontSize: "12px" } }, nums.length ? "＋ otro nº" : "＋ Añadir nº de gestión") : null);
  }
  async function comprimir(file) {
    try {
      const bmp = await createImageBitmap(file);
      const k = Math.min(1, 1600 / Math.max(bmp.width, bmp.height));
      const c = document.createElement("canvas"); c.width = Math.round(bmp.width * k); c.height = Math.round(bmp.height * k);
      c.getContext("2d").drawImage(bmp, 0, 0, c.width, c.height);
      return await new Promise((r) => c.toBlob((b) => r(b || file), "image/jpeg", 0.82));
    } catch (e) { return file; }
  }
  // Mensajes al cliente (se abren en WhatsApp o en el correo; quedan anotados en la bitácora)
  const nomPila = (c) => String((c && c.nombre) || "").trim().split(/\s+/)[0] || "";
  const vehCorto = (v) => [(v || {}).modelo, (v || {}).matricula ? normMat(v.matricula) : null].filter(Boolean).join(" · ") || "vehículo";
  const MSG = {
    pedir: (g) => `Hola ${nomPila(g.cliente)}, somos el taller de AC·LLAR. Para poder tramitar la garantía de tu ${vehCorto(g.vehiculo)}, envíanos por favor a ${POSVENTA} fotos de cada problema y una explicación detallada: qué ocurre, desde cuándo y dónde exactamente. Pon en el asunto: Garantía ${g.numero}${g.vehiculo && g.vehiculo.matricula ? " · " + normMat(g.vehiculo.matricula) : ""}. ¡Gracias!`,
    cobertura: (g, ls) => {
      const pr = ls.filter((l) => l.tipo === "problema" && !l.anulada);
      const lista = (xs) => xs.map((p) => "- " + p.descripcion).join("\n");
      const emps = empresasDe(g, pr).filter((e) => pr.some((p) => empresaDe(p, g) === e));
      const nos = pr.filter((p) => p.responde === "nosotros"), no = pr.filter((p) => p.responde === "no_cubre"), pend = pr.filter((p) => !p.responde);
      return `Hola ${nomPila(g.cliente)}, hemos revisado lo que nos enviaste de tu ${vehCorto(g.vehiculo)}.` +
        (nos.length ? `\n\nLo cubrimos nosotros en garantía:\n${lista(nos)}` : "") +
        emps.map((e) => `\n\nLo tramitamos en garantía con ${e}:\n${lista(pr.filter((p) => empresaDe(p, g) === e))}`).join("") +
        (no.length ? `\n\nNo entra en garantía:\n${lista(no)}` : "") + (pend.length ? `\n\nPendiente de valorar:\n${lista(pend)}` : "") +
        (emps.length ? `\n\nTe avisamos para darte cita en cuanto tengamos la respuesta de ${emps.join(" y ")} y las piezas.` : nos.length ? "\n\nTe avisamos para darte cita." : "") +
        (no.length ? " Si quieres que reparemos también lo que no entra en garantía, te preparamos un presupuesto." : "");
    },
    cita: (g) => { const d = new Date(g.cita_at); return `Hola ${nomPila(g.cliente)}, te confirmamos la cita en el taller de AC·LLAR para tu ${vehCorto(g.vehiculo)}: ${["domingo", "lunes", "martes", "miércoles", "jueves", "viernes", "sábado"][d.getDay()]} ${pad(d.getDate())}/${pad(d.getMonth() + 1)} a las ${pad(d.getHours())}:${pad(d.getMinutes())}.`; },
    recoger: (g) => `Hola ${nomPila(g.cliente)}, tu ${vehCorto(g.vehiculo)} ya está reparado y listo para recoger en el taller de AC·LLAR.`,
  };

  // =====================================================================
  const ESTADOS_G = Object.keys(EST);
  const ORDEN_G = (tot) => ({
    numero: (a, b) => cmpTxt(a.numero, b.numero),
    vehiculo: (a, b) => cmpTxt(vehLinea(a.vehiculo), vehLinea(b.vehiculo)),
    cliente: (a, b) => cmpTxt(esCli(a) ? nombreCli(a.cliente) : "~flota", esCli(b) ? nombreCli(b.cliente) : "~flota"),
    fabricante: (a, b) => cmpTxt(`${a.tipo === "chasis" ? "~" : ""}${a.fabricante || "~"}`, `${b.tipo === "chasis" ? "~" : ""}${b.fabricante || "~"}`),
    estado: (a, b) => ESTADOS_G.indexOf(a.estado) - ESTADOS_G.indexOf(b.estado),
    horas: (a, b) => ((tot[a.id] || {}).horas || 0) - ((tot[b.id] || {}).horas || 0),
    entrada: (a, b) => cmpTxt(a.fecha_entrada || a.created_at, b.fecha_entrada || b.created_at),
    cita: (a, b) => cmpTxt(a.cita_at || "9999", b.cita_at || "9999"),
  });
  const NOMBRES_G = { numero: ["nº (de menor a mayor)", "nº (de mayor a menor)"], vehiculo: ["vehículo (A-Z)", "vehículo (Z-A)"], cliente: ["cliente (A-Z)", "cliente (Z-A)"], fabricante: ["fabricante (A-Z)", "fabricante (Z-A)"],
    estado: ["estado (en el orden del recorrido)", "estado (al revés)"], horas: ["horas (de menos a más)", "horas (de más a menos)"], entrada: ["antigüedad (lo más antiguo primero)", "antigüedad (lo más reciente primero)"], cita: ["cita (la más próxima primero)", "cita (la más lejana primero)"] };
  function GarantiasView({ T, F, flota }) {
    const [lista, setLista] = useState([]); const [lineas, setLineas] = useState([]);
    const [cargando, setCargando] = useState(true); const [error, setError] = useState("");
    const [filtro, setFiltro] = useState("abiertas"); const [txt, setTxt] = useState("");
    const [abierta, setAbierta] = useState(() => { try { const x = localStorage.getItem("acllar_garantia_abrir"); if (x) localStorage.removeItem("acllar_garantia_abrir"); return x || null; } catch (e) { return null; } });
    const [nuevo, setNuevo] = useState(false); const [nueva, setNueva] = useState(false); const [fichaId, setFichaId] = useState(null);
    useEffect(() => { const f = (e) => { if (!e || e.detail !== "garantias") return; try { const x = localStorage.getItem("acllar_garantia_abrir"); if (x) { localStorage.removeItem("acllar_garantia_abrir"); setAbierta(x); } } catch (y) {} };
      window.addEventListener("acllar-taller-tab", f); return () => window.removeEventListener("acllar-taller-tab", f); }, []);
    const rol = window.acllarCloud && window.acllarCloud.rol ? window.acllarCloud.rol() : null;
    const sinAcceso = rol && !["admin", "taller", "comercial"].includes(rol);
    const cargar = async () => {
      if (!sb() || sinAcceso) { setCargando(false); return; }
      const [a, b] = await Promise.all([
        sb().from("garantias").select("*, cliente:crm_clientes(id,nombre,apellidos,bc_no,tipo_cliente), caso:crm_casos!garantias_caso_id_fkey(id,clave)").eq("archivado", false).order("created_at", { ascending: false }).limit(2000),
        sb().from("garantia_lineas").select("garantia_id,tipo,horas,horas_aprobadas,cantidad,origen_pieza,repuesto_recibido_at,anulada,responde,empresa").limit(20000),
      ]);
      if (a.error) { // por si la columna Clave no se pudiera leer: carga como antes, sin ella
        const r2 = await sb().from("garantias").select("*, cliente:crm_clientes(id,nombre,apellidos,bc_no,tipo_cliente)").eq("archivado", false).order("created_at", { ascending: false }).limit(2000);
        if (!r2.error) a.data = r2.data, a.error = null;
      }
      if (a.error) setError("No se pudieron cargar las garantías: " + a.error.message); else { setLista(a.data || []); setLineas(b.data || []); setError(""); }
      setCargando(false);
    };
    useEffect(() => { cargar(); const t = setInterval(cargar, 60000); return () => clearInterval(t); }, []);
    const [orden, setOrden] = useOrden("acllar_orden_garantias");
    if (sinAcceso) return h("div", { style: { background: T.surface, border: `1px dashed ${T.border}`, borderRadius: "14px", padding: "36px", textAlign: "center", color: T.inkSoft } }, "Tu cuenta no tiene acceso a Garantías.");

    const tot = {}; lista.forEach((g) => { tot[g.id] = totales(lineas.filter((l) => l.garantia_id === g.id)); });
    const q = txt.trim().toLowerCase();
    const visibles0 = lista.filter((g) => (filtro === "abiertas" ? !est(g.estado).fin : filtro === "cerradas" ? est(g.estado).fin : true))
      .filter((g) => !q || [g.numero, g.fabricante, g.descripcion, numsGestion(g).join(" "), gestionesDe(g).map((x) => x.empresa).join(" "), lineas.filter((l) => l.garantia_id === g.id && l.empresa).map((l) => l.empresa).join(" "), vehLinea(g.vehiculo), g.vehiculo && g.vehiculo.bastidor, g.cliente && nombreCli(g.cliente)].join(" ").toLowerCase().includes(q));
    const visibles = ordenar(visibles0, orden, ORDEN_G(tot));
    const cuenta = (xs) => lista.filter((g) => xs.includes(g.estado)).length;
    const kpis = [
      [cuenta(["consulta", "esperando_info", "analisis"]), "Consulta y análisis", "ambar"],
      [cuenta(["tramitada"]), "Esperando al fabricante", "azul"],
      [cuenta(["aprobada", "parcial"]), "Por dar cita", "ambar"],
      [cuenta(["cita_asignada"]), "Con cita", "verde"],
      [cuenta(["envio_pendiente", "enviada"]), "Envío de piezas", "azul"],
    ];
    const th = { fontSize: "11px", letterSpacing: ".08em", textTransform: "uppercase", color: T.inkSoft, fontWeight: 700, padding: "10px 12px", textAlign: "left", borderBottom: `1.5px solid ${T.border}` };
    const td = { padding: "11px 12px", borderBottom: `1px solid ${T.border}`, verticalAlign: "top", fontSize: "13.5px" };
    return h("div", { "data-garantias": "1", style: { fontFamily: F.body, color: T.ink, display: "flex", flexDirection: "column", gap: "16px" } },
      h("div", { style: { display: "flex", flexWrap: "wrap", gap: "12px", alignItems: "center" } },
        h("input", { type: "search", value: txt, onChange: (e) => setTxt(e.target.value), "aria-label": "Buscar garantía", placeholder: "Buscar por nº, nº de gestión, matrícula, bastidor, cliente, fabricante o empresa", style: { ...inp(T), flex: "1 1 420px", height: "46px", borderRadius: "12px" } }),
        h("button", { "data-g-nueva": "1", onClick: () => setNueva(true), style: { ...btn(T, "p"), height: "46px", padding: "0 20px", fontSize: "15px" } }, "+ Nueva garantía")),
      h("div", { style: { display: "flex", justifyContent: "space-between", gap: "10px", flexWrap: "wrap", alignItems: "center", marginTop: "-6px" } },
        h("span", { style: { fontSize: "12.5px", color: T.inkSoft } }, "Garantías de vehículos de clientes, propios o externos. Cada una queda también registrada como caso en Casos."),
        h("button", { "data-g-nuevo": "1", onClick: () => setNuevo(true), style: { border: "none", background: "transparent", color: T.inkSoft, fontSize: "12px", textDecoration: "underline", cursor: "pointer", fontFamily: "inherit" } }, "¿Es un vehículo de nuestra flota de alquiler?")),
      h("div", { style: { display: "flex", flexWrap: "wrap", gap: "10px" } }, kpis.map(([n, l, c]) => h("div", { key: l, style: { background: T.surface, border: `1px solid ${n ? CH[c].bd : T.border}`, borderRadius: "12px", padding: "10px 14px", minWidth: "150px" } },
        h("div", { style: { fontSize: "22px", fontWeight: 800, color: n ? CH[c].fg : T.inkFaint } }, n), h("div", { style: { fontSize: "12px", color: T.inkSoft, fontWeight: 700 } }, l)))),
      h(CitasHoy, { T, recargar: lista }),
      h(Seg, { T, opts: [["abiertas", "Abiertas"], ["cerradas", "Cerradas"], ["todas", "Todas"]], value: filtro, onChange: setFiltro }),
      h(AvisoOrden, { T, orden, setOrden, nombres: NOMBRES_G }),
      error ? h("div", { style: { color: T.danger, fontSize: "13px" } }, error) : null,
      cargando ? h("div", { style: { color: T.inkFaint, fontSize: "13px" } }, "Cargando…")
        : !visibles.length ? h("div", { style: { background: T.surface, border: `1px solid ${T.border}`, borderRadius: "14px", padding: "28px", textAlign: "center", color: T.inkSoft } }, lista.length ? "Ningún expediente con ese filtro." : "Todavía no hay expedientes.")
        : h("div", { style: { background: T.surface, border: `1px solid ${T.border}`, borderRadius: "14px", overflowX: "auto" } },
          h("table", { style: { width: "100%", borderCollapse: "collapse", minWidth: "1040px" } },
            h("thead", null, h("tr", null, [["Nº", "numero"], ["Vehículo", "vehiculo"], ["Cliente", "cliente"], ["Clave"], ["Quién responde · nº gestión", "fabricante"], ["Estado", "estado"], ["Horas", "horas"], ["Cita", "cita"], ["Entrada", "entrada"]].map(([x, k]) => h(ThOrd, { key: x, T, th, label: x, k, orden, setOrden })))),
            h("tbody", null, visibles.map((g) => { const t = tot[g.id], s = est(g.estado), av = aviso(g, t);
              return h("tr", { key: g.id, "data-g-fila": g.numero, className: "acl-fila" + (esNueva(g) ? " acl-es-nueva" : ""), onClick: () => setAbierta(g.id), style: { cursor: "pointer" } },
                h("td", { style: { ...td, fontFamily: "'JetBrains Mono', monospace", fontWeight: 700, whiteSpace: "nowrap" } }, esNueva(g) ? h("div", { style: { fontFamily: "inherit" } }, h(ChipNueva, { x: g })) : null, g.numero, g.tipo === "chasis" ? h("div", null, h(Chip, { c: "gris" }, "Chasis")) : null),
                h("td", { style: td }, h("b", null, vehLinea(g.vehiculo)), g.vehiculo && g.vehiculo.bastidor ? h("div", { style: { fontSize: "12px", color: T.inkSoft, fontFamily: "'JetBrains Mono', monospace" } }, g.vehiculo.bastidor) : null),
                h("td", { style: td }, esCli(g) ? h(React.Fragment, null, h(NombreLink, { c: g.cliente, onCliente: setFichaId }), h(ChipCli, { c: g.cliente })) : h(Chip, { c: "gris" }, "Flota alquiler")),
                h("td", { style: { ...td, maxWidth: "200px" } }, g.caso ? h(CeldaClave, { T, valor: g.caso.clave, tabla: "crm_casos", id: g.caso.id }) : h(CeldaClave, { T, valor: g.clave, tabla: "garantias", id: g.id })),
                h("td", { style: td }, (() => { const pr = lineas.filter((l) => l.garantia_id === g.id && l.tipo === "problema" && !l.anulada);
                  const emps = empresasDe(g, pr), nos = pr.some((l) => l.responde === "nosotros"), sinDec = pr.filter((l) => !l.responde).length;
                  if (!pr.length && !emps.length) return h("span", { style: { color: T.inkSoft } }, g.fabricante || "—");
                  return h("div", { "data-g-quien": g.numero, style: { display: "flex", flexDirection: "column", gap: "3px", alignItems: "flex-start" } },
                    nos ? h(Chip, { c: RESP_C.nosotros }, "AC·LLAR") : null,
                    emps.map((e) => h("div", { key: e }, h(Chip, { c: sinTilde(e) === sinTilde(fabDe(g)) ? RESP_C.fabricante : RESP_C.empresa }, e),
                      numsDe(g, e).map((n) => h("div", { key: n, style: { fontSize: "12px", fontFamily: "'JetBrains Mono', monospace", color: T.inkSoft } }, n)))),
                    sinDec ? h("span", { style: { fontSize: "12px", color: T.warn } }, `${sinDec} sin decidir`) : null); })()),
                h("td", { style: td }, h(Chip, { c: s.c }, s.l), av ? h("div", { style: { marginTop: "4px" } }, h(Chip, { c: av.c }, av.t)) : null),
                h("td", { style: { ...td, fontWeight: 700, whiteSpace: "nowrap" } }, fmtH(t.horas)),
                h("td", { "data-g-col-cita": g.numero, style: { ...td, whiteSpace: "nowrap" } }, g.cita_at ? (() => { const d = new Date(g.cita_at), pasada = d < new Date() && !mismoDia(d, new Date());
                  return h("div", { style: { color: pasada ? T.inkSoft : T.ink } }, h("b", null, `${["dom", "lun", "mar", "mié", "jue", "vie", "sáb"][d.getDay()]} ${d.getDate()}/${d.getMonth() + 1}`),
                    h("div", { style: { fontSize: "12.5px" } }, `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}${d.getFullYear() !== new Date().getFullYear() ? " · " + d.getFullYear() : ""}`)); })() : h("span", { style: { color: T.inkSoft } }, "—")),
                h("td", { style: td }, fFecha(g.fecha_entrada || g.created_at)));
            })))),
      nueva ? h(NuevaConsulta, { T, F, inicial: { tipo: "garantia" }, onClose: () => setNueva(false), onCreated: (c, gid) => { setNueva(false); cargar(); if (gid) setAbierta(gid); } }) : null,
      nuevo ? h(NuevoExpediente, { T, F, flota, onClose: () => setNuevo(false), onCreated: (g) => { setNuevo(false); cargar(); setAbierta(g.id); } }) : null,
      abierta ? h(Expediente, { T, F, id: abierta, onClose: () => { setAbierta(null); cargar(); }, onChanged: cargar }) : null,
      fichaId ? h(FichaCliente, { T, F, id: fichaId, onClose: () => setFichaId(null), onChanged: cargar }) : null);
  }

  // ---------- crear expediente (también se usa desde Casos) ----------
  async function crearExpediente({ tipo, origen, cliente, bc, vehiculo, fabricante, descripcion, caso_id }) {
    let clienteId = cliente ? cliente.id : null;
    if (!clienteId && bc) {
      const ex = await sb().from("crm_clientes").select("id").eq("bc_no", bc.no).maybeSingle();
      if (ex.data) clienteId = ex.data.id;
      else { const ins = await sb().from("crm_clientes").insert({ bc_no: bc.no, nombre: bc.nombre || "(sin nombre)", telefono: bc.telefono, movil: bc.movil || null, email: bc.email, direccion: bc.direccion, cp: bc.cp, ciudad: bc.ciudad, provincia: bc.provincia, nif: bc.nif }).select("id").single(); if (ins.error) throw ins.error; clienteId = ins.data.id; }
    }
    const estado = tipo === "chasis" ? "abierta" : origen === "flota" ? "analisis" : "consulta";
    const ins = await sb().from("garantias").insert({ tipo, origen, cliente_id: origen === "cliente" ? clienteId : null, caso_id: caso_id || null, vehiculo: vehiculo || {}, fabricante: fabricante || null, descripcion: descripcion || null, estado }).select("*").single();
    if (ins.error) throw ins.error;
    return ins.data;
  }
  window.AcllarGarantiasCrear = crearExpediente;

  function NuevoExpediente({ T, F, flota, onClose, onCreated }) {
    const tipo = "garantia";
    const [qf, setQf] = useState(""); const [ac, setAc] = useState(null);
    const [fab, setFab] = useState("Benimar"); const [desc, setDesc] = useState("");
    const [err, setErr] = useState(""); const [guardando, setGuardando] = useState(false);
    const I = inp(T);
    const flotaF = (flota || []).filter((v) => !qf.trim() || [v.id, v.model, v.plate, v.brand].join(" ").toLowerCase().includes(qf.trim().toLowerCase())).slice(0, 12);
    const guardar = async () => {
      setErr(""); if (!ac) { setErr("Elige el vehículo de la flota."); return; }
      setGuardando(true);
      try { onCreated(await crearExpediente({ tipo, origen: "flota", vehiculo: { ac: ac.id, modelo: [ac.brand, ac.model].filter(Boolean).join(" "), matricula: ac.plate || "", bastidor: ac.vin || "" }, fabricante: fab, descripcion: desc.trim() })); }
      catch (e) { setErr("No se pudo crear: " + (e.message || e)); setGuardando(false); }
    };
    return h("div", { role: "dialog", "aria-label": "Nuevo expediente", style: { position: "fixed", inset: 0, zIndex: 1250, display: "flex", alignItems: "flex-start", justifyContent: "center", overflowY: "auto", padding: "30px 12px" } },
      h("div", { onClick: onClose, style: { position: "fixed", inset: 0, background: "rgba(15,27,46,.35)" } }),
      h("div", { style: { position: "relative", width: "min(640px, 100%)", background: T.surface, borderRadius: "16px", border: `1px solid ${T.border}`, padding: "22px", display: "flex", flexDirection: "column", gap: "14px", fontFamily: F.body, color: T.ink } },
        h("div", { style: { display: "flex", justifyContent: "space-between", alignItems: "center" } }, h("div", { style: { fontFamily: F.display, fontSize: "22px", fontWeight: 800 } }, "Garantía de un vehículo de alquiler"), h("button", { onClick: onClose, "aria-label": "Cerrar", style: { border: "none", background: "transparent", cursor: "pointer", fontSize: "22px", color: T.inkSoft } }, "×")),
        h("div", { style: { fontSize: "12.5px", color: T.inkSoft } }, "Solo para vehículos de nuestra flota. Para un cliente usa “+ Nueva garantía”."),
        ac ? h("div", { style: { display: "flex", justifyContent: "space-between", alignItems: "center", background: T.bg, borderRadius: "10px", padding: "10px 12px" } }, h("b", null, `${ac.id} · ${[ac.brand, ac.model].filter(Boolean).join(" ")} · ${ac.plate || "sin matrícula"}`), h("button", { onClick: () => setAc(null), style: btn(T, "s") }, "Cambiar"))
          : h("div", null, h(Field, { T, label: "Vehículo de la flota" }, h("input", { value: qf, onChange: (e) => setQf(e.target.value), placeholder: (flota || []).length ? "AC-xxx, modelo o matrícula" : "La flota no está disponible en esta cuenta", style: I })),
            h("div", { style: { display: "flex", flexWrap: "wrap", gap: "6px", marginTop: "6px" } }, flotaF.map((v) => h("button", { key: v.id, onClick: () => setAc(v), style: btn(T, "s") }, `${v.id} · ${v.model || v.brand || ""} · ${v.plate || "—"}`)))),
        h("div", null, h("div", { style: { fontSize: "12px", fontWeight: 800, color: T.inkSoft, marginBottom: "5px" } }, "Fabricante"), h(Seg, { T, opts: FAB_GARANTIA, value: fab, onChange: setFab })),
        h(Field, { T, label: tipo === "chasis" ? "Qué hay que gestionar" : "Descripción general (opcional)" }, h("textarea", { rows: 2, value: desc, onChange: (e) => setDesc(e.target.value), style: { ...I, resize: "vertical" } })),
        err ? h("div", { style: { color: T.danger, fontSize: "13px" } }, err) : null,
        h("div", { style: { display: "flex", justifyContent: "flex-end", gap: "10px" } }, h("button", { onClick: onClose, style: btn(T) }, "Cancelar"), h("button", { "data-g-crear": "1", onClick: guardar, disabled: guardando, style: btn(T, "p") }, guardando ? "Creando…" : "Crear expediente"))));
  }

  // Ficha del cliente de Casos, abierta desde un expediente
  function FichaCliente({ T, F, id, onClose, onChanged }) {
    const [datos, setDatos] = useState(null);
    useEffect(() => { (async () => {
      const c = await sb().from("crm_clientes").select("bc_no").eq("id", id).maybeSingle();
      const [a, b] = await Promise.all([sb().from("crm_casos").select("*, cliente:crm_clientes(*)").eq("cliente_id", id).limit(200), c.data && c.data.bc_no ? sb().from("bc_servicio").select("*").eq("cliente_no", c.data.bc_no) : Promise.resolve({ data: [] })]);
      setDatos({ casos: a.data || [], bcServ: b.data || [] });
    })(); }, [id]);
    if (!datos) return null;
    return h(ClientePanel, { T, F, id, casos: datos.casos, bcServ: datos.bcServ, onClose: () => { onClose(); onChanged && onChanged(); },
      onCaso: (cid) => irA("clientes", { acllar_crm_abrir_caso: cid }), onNueva: () => irA("clientes", { acllar_crm_abrir_cliente: id }), onChanged });
  }

  // ---------- expediente ----------
  function Expediente({ T, F, id, onClose, onChanged }) {
    const [g, setG] = useState(null); const [ls, setLs] = useState([]); const [fotos, setFotos] = useState([]); const [fotosCaso, setFotosCaso] = useState([]); const [urls, setUrls] = useState({}); const [ev, setEv] = useState([]);
    const [d, setD] = useState({}); const [msg, setMsg] = useState(""); const [trab, setTrab] = useState(false); const [hojaTaller, setHojaTaller] = useState(null);
    const [nuevoProb, setNuevoProb] = useState(""); const [nuevoH, setNuevoH] = useState(""); const [verFoto, setVerFoto] = useState(null); const [etG, setEtG] = useState("");
    const [pend, setPend] = useState(null); const [citaTmp, setCitaTmp] = useState(""); const [mecTmp, setMecTmp] = useState(null); const [codTmp, setCodTmp] = useState({}); const [envioPend, setEnvioPend] = useState(null);
    const [cerrando, setCerrando] = useState(false);
    const [devolviendo, setDevolviendo] = useState(false); const [devMot, setDevMot] = useState(""); const [devTipo, setDevTipo] = useState(""); const [devuelta, setDevuelta] = useState(null);
    const [verFicha, setVerFicha] = useState(false); const [bitKey, setBitKey] = useState(0); const [alta, setAlta] = useState("");
    const I = inp(T);
    const cargar = async () => {
      const [a, b, c, e] = await Promise.all([
        sb().from("garantias").select("*, cliente:crm_clientes(*)").eq("id", id).maybeSingle(),
        sb().from("garantia_lineas").select("*").eq("garantia_id", id).order("orden").order("created_at"),
        sb().from("garantia_fotos").select("*").eq("garantia_id", id).eq("anulada", false).order("created_at"),
        sb().from("crm_eventos").select("*").eq("garantia_id", id).order("at", { ascending: false }).limit(300),
      ]);
      setG(a.data); setLs(b.data || []); setFotos(c.data || []); setEv((e.data || []).filter((x) => !BITACORA.includes(x.tipo)));
      if (a.data) {
        const x = a.data, v = x.vehiculo || {};
        setD({ tipo: x.tipo, fabricante: x.fabricante || "", descripcion: x.descripcion || "", reclamacion_no: x.reclamacion_no || "", concesionario: x.concesionario || "", cita_at: toLocalInput(x.cita_at), notas: x.notas || "", modelo: v.modelo || "", matricula: v.matricula || "", bastidor: v.bastidor || "" });
      }
      const paths = (c.data || []).map((f) => f.path).filter((p) => !urls[p]); const m = { ...urls };
      if (paths.length) { const s = await sb().storage.from("garantias").createSignedUrls(paths, 3600); (s.data || []).forEach((y) => { if (y.signedUrl) m[y.path] = y.signedUrl; }); }
      // Fotos compartidas con el caso de entrada y con el caso de presupuesto (mismo cliente y vehículo): se ven aquí sin subirlas otra vez
      if (a.data && fotosLigadas) { const x = a.data;
        const lig = await fotosLigadas({ casoIds: [x.caso_id, x.presupuesto_caso_id] });
        Object.assign(m, lig.urls);
        setFotosCaso(lig.fotos.map((f) => ({ ...f, _de: f.caso_id === x.presupuesto_caso_id ? "Caso de taller" : "Caso" }))); }
      setUrls(m);
    };
    useEffect(() => { cargar(); }, [id]);
    if (!g) return h(Drawer, { T, onClose, width: 900, label: "Expediente de garantía" }, h("div", { style: { padding: "24px", color: T.inkSoft } }, "Cargando…"));
    const s = est(g.estado), t = totales(ls), av = aviso(g, t), chasis = g.tipo === "chasis", cli = g.cliente;
    const anotar = async (clase, texto) => { await sb().from("crm_eventos").insert({ tipo: "bitacora", detalle: { clase }, texto, garantia_id: g.id, caso_id: g.caso_id || null, cliente_id: g.cliente_id || null }); setBitKey((k) => k + 1); };
    const upd = async (patch, texto) => {
      setTrab(true); setMsg("");
      const p = {}; Object.keys(patch).forEach((k) => { p[k] = patch[k] === NOW ? new Date().toISOString() : patch[k]; });
      const { error } = await sb().from("garantias").update(p).eq("id", g.id); setTrab(false);
      if (error) { setMsg("No se pudo guardar: " + error.message); return false; }
      if (texto) setMsg(texto); await cargar(); onChanged && onChanged(); return true;
    };
    const paso = async (x) => {
      if (x.envio) { setEnvioPend(x); return; } // pide agencia, nº de seguimiento y dirección
      if ((x.cita || x.codigo) && (!pend || pend.to !== x.to)) { setPend(x); setCitaTmp(d.cita_at || ""); setCodTmp({}); return; }
      const patch = { estado: x.to, ...(x.set || {}) };
      if (x.cita) { if (!citaTmp) { setMsg("Pon la fecha y hora de la cita."); return; } patch.cita_at = fromLocalInput(citaTmp); }
      if (x.codigo) { let gs = gestionesDe(g);
        Object.keys(codTmp).forEach((e) => { const v = String(codTmp[e] || "").trim(); if (!v) return; const i = gs.findIndex((y) => sinTilde(y.empresa) === sinTilde(e));
          if (i >= 0) gs[i] = { ...gs[i], nums: [...new Set([...gs[i].nums, v])] }; else gs.push({ empresa: e, nums: [v] }); });
        if (Object.values(codTmp).some((v) => String(v || "").trim())) Object.assign(patch, patchGestiones(gs)); }
      if (await upd(patch)) { if (x.propia) await anotar("nota", "Garantía cubierta por AC·LLAR: no se tramita con el fabricante."); if (x.cita && mecTmp && ponerMecanico) { await ponerMecanico({ garantia_id: g.id }, mecTmp);
        await sb().from("garantia_lineas").update({ mecanico: mecTmp }).eq("garantia_id", g.id).eq("tipo", "problema").eq("anulada", false).is("mecanico", null); await cargar(); } setPend(null); setMecTmp(null); }
    };
    // Abre WhatsApp o el correo con el mensaje, lo anota en la bitácora y avanza el estado
    const enviar = async (canal, texto, asunto, clase, resumen, patch) => {
      if (canal === "wa") { const tel = telWa(U.telMovil(cli)); if (!tel) { setMsg("El cliente no tiene teléfono en su ficha."); return; } window.open(`https://wa.me/${tel}?text=${encodeURIComponent(texto)}`, "_blank", "noopener"); }
      else { if (!cli || !cli.email) { setMsg("El cliente no tiene email en su ficha."); return; } window.open(`mailto:${cli.email}?subject=${encodeURIComponent(asunto)}&body=${encodeURIComponent(texto)}`, "_blank"); }
      await anotar(clase, `${resumen} por ${canal === "wa" ? "WhatsApp" : "email"}:\n${texto}`);
      if (patch) await upd(patch, "Mensaje abierto y anotado en la bitácora.");
      else setMsg("Mensaje abierto y anotado en la bitácora.");
    };
    const problemas = ls.filter((l) => l.tipo === "problema" && !l.anulada);
    const sinResp = problemas.filter((p) => !p.responde).length;
    const VistaPrevia = window.AcllarMontajes && window.AcllarMontajes.VistaPreviaHoja;
    const noCubre = problemas.filter((p) => p.responde === "no_cubre");
    const empresas = empresasDe(g, problemas), empresasProb = empresas.filter((e) => problemas.some((p) => empresaDe(p, g) === e));
    const decidido = problemas.length > 0 && !sinResp;
    const mecs = [...new Set(problemas.map((p) => p.mecanico || ""))];
    const mecComun = mecs.length === 1 && mecs[0] ? mecs[0] : null;   // si todos los problemas tienen el mismo mecánico
    const mecTodo = async (m) => {
      const otros = problemas.filter((p) => p.mecanico && p.mecanico !== m);
      if (otros.length && !window.confirm(`¿Poner ${m || "«sin asignar»"} en los ${problemas.length} problemas? Ahora hay ${otros.length} con otro mecánico (${[...new Set(otros.map((p) => p.mecanico))].join(", ")}).`)) return;
      setTrab(true);
      const { error } = await sb().from("garantia_lineas").update({ mecanico: m || null }).eq("garantia_id", g.id).eq("tipo", "problema").eq("anulada", false);
      if (!error && g.cita_at && ponerMecanico) await ponerMecanico({ garantia_id: g.id }, m || null);
      setTrab(false);
      if (error) { setMsg("No se pudo poner el mecánico: " + error.message); return; }
      setMsg(m ? `Todo el trabajo asignado a ${m}${g.cita_at ? " (también la cita del calendario)" : ""}.` : "Mecánico quitado de todo el trabajo.");
      await cargar(); onChanged && onChanged();
    };
    const faltaNum = s.f >= 2 && !s.fin ? empresasProb.filter((e) => !numsDe(g, e).length) : [];
    const botonesMsg = (tipo) => {
      const pares = [["wa", "💬 WhatsApp"], ["email", "✉ Email"]];
      if (tipo === "pedir") return pares.map(([c, l]) => h("button", { key: c, "data-g-msg": "pedir-" + c, disabled: trab, onClick: () => enviar(c, MSG.pedir(g), `Garantía ${g.numero} · fotos y explicación`, "pedi", "Le pedí fotos y explicación", g.estado === "consulta" ? { estado: "esperando_info", info_pedida_at: NOW } : { info_pedida_at: NOW }), style: btn(T, c === "wa" ? "wa" : undefined) }, `${l}: pedir fotos y explicación`));
      if (tipo === "cobertura") return pares.map(([c, l]) => h("button", { key: c, "data-g-msg": "cob-" + c, disabled: trab || !problemas.length || sinResp > 0, onClick: () => enviar(c, MSG.cobertura(g, ls), `Garantía ${g.numero} · qué cubre`, "respondi", "Le informé de qué cubre la garantía", { cliente_informado_at: NOW }), style: btn(T, c === "wa" ? "wa" : undefined) }, `${l}: informar qué cubre y qué no`));
      if (tipo === "cita") return g.cita_at ? pares.map(([c, l]) => h("button", { key: c, disabled: trab, onClick: () => enviar(c, MSG.cita(g), `Cita en el taller · ${g.numero}`, "respondi", "Le confirmé la cita"), style: btn(T, c === "wa" ? "wa" : undefined) }, `${l}: enviar la cita`)) : null;
      if (tipo === "telefono") return h("button", { key: "tel", disabled: trab, onClick: async () => { await anotar("respondi", "Le informé por teléfono de qué cubre la garantía y qué no."); await upd({ cliente_informado_at: NOW }, "Anotado en la bitácora."); }, style: btn(T, "s") }, "Se lo dije por teléfono");
      if (tipo === "recoger") return pares.map(([c, l]) => h("button", { key: c, disabled: trab, onClick: () => enviar(c, MSG.recoger(g), `Tu vehículo está listo · ${g.numero}`, "respondi", "Le avisé para recoger", { estado: "avisado" }), style: btn(T, c === "wa" ? "wa" : undefined) }, `${l}: avisar para recoger`));
      return null;
    };
    const guardarDatos = () => {
      const v = { ...(g.vehiculo || {}), modelo: d.modelo.trim(), matricula: normMat(d.matricula), bastidor: normMat(d.bastidor) };
      const p = {};
      [["fabricante", d.fabricante], ["descripcion", d.descripcion], ["concesionario", d.concesionario], ["notas", d.notas]].forEach(([k, x]) => { const y = String(x || "").trim() || null; if (y !== (g[k] || null)) p[k] = y; });
      const cita = fromLocalInput(d.cita_at); if ((cita ? Math.floor(new Date(cita) / 6e4) : null) !== (g.cita_at ? Math.floor(new Date(g.cita_at) / 6e4) : null)) p.cita_at = cita;
      if (JSON.stringify(v) !== JSON.stringify(g.vehiculo || {})) p.vehiculo = v;
      if (d.tipo !== g.tipo) { p.tipo = d.tipo; p.estado = d.tipo === "chasis" ? "abierta" : esCli(g) ? "consulta" : "analisis"; }
      if (!Object.keys(p).length) { setMsg("No hay cambios."); return; }
      upd(p, "Guardado.");
    };
    const addLinea = async (row) => { const { error } = await sb().from("garantia_lineas").insert({ garantia_id: g.id, orden: ls.length, ...row }); if (error) { setMsg("No se pudo añadir: " + error.message); return false; } await cargar(); onChanged && onChanged(); return true; };
    const updLinea = async (lid, patch) => { const { error } = await sb().from("garantia_lineas").update(patch).eq("id", lid); if (error) setMsg("No se pudo guardar: " + error.message); await cargar(); onChanged && onChanged(); };
    const subirFotos = async (files, lineaId, etiqueta) => {
      if (!files || !files.length) return;
      setTrab(true); setMsg(`Subiendo ${files.length} foto${files.length > 1 ? "s" : ""}…`);
      let ok = 0, fallo = "";
      for (const f of Array.from(files)) {
        const blob = await comprimir(f);
        const path = `${g.id}/${Date.now()}-${Math.random().toString(36).slice(2, 8)}.jpg`;
        const up = await sb().storage.from("garantias").upload(path, blob, { contentType: "image/jpeg", upsert: false });
        if (up.error) { fallo = up.error.message; continue; }
        const ins = await sb().from("garantia_fotos").insert({ garantia_id: g.id, linea_id: lineaId || null, path, etiqueta: etiqueta || "otra", nombre: f.name || null });
        if (!ins.error) ok++; else fallo = ins.error.message;
      }
      if (ok) await sb().from("crm_eventos").insert({ garantia_id: g.id, tipo: "g_foto", texto: `${ok} foto${ok > 1 ? "s" : ""} añadida${ok > 1 ? "s" : ""} (${(ETIQUETAS.find((x) => x[0] === etiqueta) || ["", "otra"])[1].toLowerCase()})` });
      setTrab(false); setMsg(fallo ? "No se pudo subir alguna foto: " + fallo : `${ok} foto${ok > 1 ? "s" : ""} subida${ok > 1 ? "s" : ""}.`); cargar();
    };
    const anularFoto = async (f) => {
      if (f._de && !window.confirm(`Esta foto está guardada en el ${f._de.toLowerCase()}. ¿Quitarla? Deja de verse en los dos sitios (queda en el historial).`)) return;
      await sb().from(f._de ? "crm_caso_fotos" : "garantia_fotos").update({ anulada: true }).eq("id", f.id);
      await sb().from("crm_eventos").insert({ garantia_id: g.id, tipo: "g_foto", texto: f._de ? `Foto retirada (era del ${f._de.toLowerCase()})` : "Foto retirada del expediente" });
      if (f._de) await sb().from("crm_eventos").insert({ tipo: "bitacora", detalle: { clase: "nota" }, texto: `Foto retirada (desde la garantía ${g.numero})`, caso_id: f.caso_id, cliente_id: g.cliente_id || null });
      setVerFoto(null); cargar(); };
    const fotosGen = [...fotos.filter((f) => !f.linea_id), ...fotosCaso].sort((a, b) => (a.created_at < b.created_at ? -1 : 1));
    const altaBC = async () => { setAlta("Comprobando y creando en BC…"); const r = await enviarABC(g.cliente_id, false); setAlta(r.duplicados ? "En BC ya hay clientes que coinciden: revísalo en la ficha." : r.ok ? `Dado de alta en BC como ${r.bc_no}.` : "No se pudo: " + (r.error || "error")); cargar(); };
    const crearPresupuesto = async () => {
      setTrab(true); setMsg("");
      const manana = new Date(Date.now() + 864e5); manana.setHours(13, 0, 0, 0);
      const ins = await sb().from("crm_casos").insert({ cliente_id: g.cliente_id, vehiculo: vehTxt(g.vehiculo) || null, canal: "otro", tipo: "reparacion", estado: "presupuesto_por_hacer",
        consulta: `Fuera de garantía (${g.numero}):\n` + (noCubre.length ? noCubre.map((p) => "- " + p.descripcion).join("\n") : g.descripcion || ""), proxima_accion: "Hacer presupuesto de lo no cubierto por la garantía", responsable: null, fecha_limite: manana.toISOString() }).select("id").single();
      if (ins.error) { setTrab(false); setMsg("No se pudo crear el caso: " + ins.error.message); return; }
      await upd({ presupuesto_caso_id: ins.data.id }, "Caso de presupuesto creado en Casos.");
      await anotar("nota", `Creado caso de presupuesto en Casos por lo que no cubre la garantía.`);
    };
    const cerrarSin = async (modo, mot, nota) => {
      const txt = `${mot}: ${nota}`;
      if (await upd({ estado: modo === "descartar" ? "descartada" : "cerrada", motivo_cierre: txt, recordar_at: null }, modo === "descartar" ? "Expediente descartado." : "Expediente cerrado.")) {
        await anotar("nota", `${modo === "descartar" ? "Expediente descartado" : "Expediente cerrado sin completar"} · ${txt}`);
        if (g.caso_id) await sb().from("crm_casos").update({ motivo_cierre: txt }).eq("id", g.caso_id);
        setCerrando(false);
      }
    };
    // Garantía mal cargada: vuelve a Casos como consulta normal. La garantía no se borra: queda descartada con el motivo.
    const devolver = async () => {
      const mot = devMot.trim(), tipos = tiposDe(devTipo).filter((x) => x !== "garantia");
      if (!mot || !tipos.length) return;
      setTrab(true); setMsg("");
      try {
        let casoId = g.caso_id;
        if (casoId) {
          const r = await sb().from("crm_casos").update({ estado: "pendiente_respuesta", tipo: tipos.join(","), rama: null, motivo_cierre: null, recordar_at: null }).eq("id", casoId);
          if (r.error) throw r.error;
        } else {
          const r = await sb().from("crm_casos").insert({ cliente_id: g.cliente_id, vehiculo: vehTxt(g.vehiculo) || null, canal: "otro", tipo: tipos.join(","), estado: "pendiente_respuesta",
            consulta: g.descripcion || `Devuelta desde la garantía ${g.numero}`, responsable: null }).select("id").single();
          if (r.error) throw r.error;
          casoId = r.data.id; await sb().from("garantias").update({ caso_id: casoId }).eq("id", g.id);
        }
        await anotar("nota", `No es garantía: devuelta a Casos (${tipos.map((k) => (TIPOS.find((t) => t[0] === k) || [k, k])[1]).join(" · ")}) · ${mot}`);
        await upd({ estado: "descartada", motivo_cierre: `Devuelta a Casos (mal cargada como garantía): ${mot}`, recordar_at: null }, "Devuelta a Casos: el caso está en Mis tareas como consulta pendiente de respuesta.");
        setDevolviendo(false); setDevMot(""); setDevuelta(casoId);
      } catch (e) { setTrab(false); setMsg("No se pudo devolver: " + (e.message || e)); }
    };
    const sig = s.sig.filter(pasoVisible(g)).filter((x) => !(g.estado === "analisis" && ((x.codigo && decidido && !empresas.length) || (x.propia && empresas.length))))
      .map((x) => (x.codigo ? { ...x, l: `Tramitada con ${empresasProb.join(" y ") || "el fabricante"}` } : x.propia ? { ...x, l: "Responde AC·LLAR (sin fabricante ni otra empresa): dar cita" } : x));
    const lblFase = (i) => { const done = s.fin || (s.f != null && i < s.f), cur = i === s.f; return h("div", { key: i, style: { borderRadius: "6px", padding: "6px 2px", background: cur ? T.rust : done ? CH.verde.bg : T.bgAlt, color: cur ? "#fff" : done ? CH.verde.fg : T.inkSoft } }, FASES[i]); };

    return h(Drawer, { T, onClose, width: 900, label: "Expediente de garantía" },
      h("div", { style: { background: T.surface, padding: "18px 22px", borderBottom: `1px solid ${T.border}`, display: "flex", flexDirection: "column", gap: "6px" } },
        h("div", { style: { display: "flex", justifyContent: "space-between", alignItems: "center", gap: "10px", flexWrap: "wrap" } },
          h("span", { style: { fontSize: "12px", color: T.inkSoft, fontWeight: 700, textTransform: "uppercase", letterSpacing: ".06em" } }, `Garantía · ${g.fabricante || "sin fabricante"} · ${esCli(g) ? (cli && cli.tipo_cliente === "propio" ? "Cliente propio" : cli && cli.tipo_cliente === "externo" ? "Cliente externo" : "Cliente") : "Vehículo de alquiler"}`),
          h("div", { style: { display: "flex", gap: "8px", alignItems: "center" } }, (empresasProb.length ? empresasProb : [null]).map((e) => h("button", { key: e || "-", "data-g-resumen": e || "1", onClick: () => abrirResumen(g, ls, [...fotos, ...fotosCaso], urls, t, e), style: btn(T) }, e ? `Resumen para ${e}` : "Resumen del expediente")), h("button", { onClick: onClose, "aria-label": "Cerrar", style: { border: "none", background: "transparent", cursor: "pointer", fontSize: "22px", color: T.inkSoft } }, "×"))),
        h("div", { style: { fontFamily: F.display, fontSize: "24px", fontWeight: 800 } }, h("span", { style: { fontFamily: "'JetBrains Mono', monospace" } }, g.numero), " · ", vehLinea(g.vehiculo)),
        h("div", { style: { display: "flex", gap: "8px", alignItems: "center", flexWrap: "wrap", fontSize: "13.5px", color: T.inkSoft } },
          gestionesDe(g).map((x) => h(Chip, { key: x.empresa, c: "violeta" }, `${x.empresa} · `, h("span", { style: { fontFamily: "'JetBrains Mono', monospace" } }, x.nums.join(", ")))),
          faltaNum.map((e) => h(Chip, { key: "f" + e, c: "rojo" }, `Falta el nº de gestión de ${e}`)),
          decidido && !empresas.length && problemas.some((p) => p.responde === "nosotros") ? h(Chip, { c: "azul" }, "Responde AC·LLAR · sin nº de gestión") : null,
          g.vehiculo && g.vehiculo.bastidor ? h("span", null, "Bastidor ", h("span", { style: { fontFamily: "'JetBrains Mono', monospace" } }, g.vehiculo.bastidor)) : null,
          h("span", null, `Entrada ${fFecha(g.fecha_entrada || g.created_at)}`), g.cita_at ? h("span", null, `· Cita ${fLarga(g.cita_at)}`) : null),
        g.cita_at && MecanicoCita ? h(MecanicoCita, { T, filtro: { garantia_id: g.id }, citaAt: g.cita_at }) : null,
        g.caso_id ? h("button", { onClick: () => irA("clientes", { acllar_crm_abrir_caso: g.caso_id }), style: { ...btn(T, "s"), alignSelf: "flex-start" } }, "Ver el caso de entrada en Casos →") : null),
      h("div", { style: { padding: "16px 22px 40px", display: "flex", flexDirection: "column", gap: "14px" } },
        // ---- estado y siguiente paso
        h(Box, { T }, h(Lbl, { T }, "Recorrido"),
          !chasis ? h("div", { style: { display: "grid", gridTemplateColumns: "repeat(5, minmax(0,1fr))", gap: "4px", fontSize: "10.5px", fontWeight: 700, textAlign: "center", marginBottom: "12px" } }, FASES.map((_, i) => lblFase(i))) : null,
          h("div", { style: { display: "flex", gap: "8px", alignItems: "center", flexWrap: "wrap" } }, h("span", { style: { fontSize: "12px", color: T.inkSoft } }, "Estado actual"), h(Chip, { c: s.c, style: { fontSize: "13px" } }, s.l), av ? h(Chip, { c: av.c }, av.t) : null),
          !s.fin ? h("div", { style: { display: "flex", flexDirection: "column", gap: "6px", marginTop: "10px" } },
            h("div", { style: { fontSize: "12px", color: T.inkSoft, fontWeight: 700 } }, "Siguiente paso"),
            esCli(g) && ["consulta", "esperando_info"].includes(g.estado) ? h("div", { style: { display: "flex", gap: "6px", flexWrap: "wrap" } }, botonesMsg("pedir")) : null,
            esCli(g) && g.estado === "analisis" ? h(React.Fragment, null,
              !problemas.length ? h("div", { style: { fontSize: "12.5px", color: T.warn } }, "Saca abajo los problemas de la descripción y marca en cada uno quién responde.")
                : sinResp ? h("div", { style: { fontSize: "12.5px", color: T.warn } }, `Falta decidir quién responde en ${sinResp} problema${sinResp > 1 ? "s" : ""}.`) : null,
              g.cliente_informado_at ? h("div", { style: { fontSize: "12.5px", color: T.ok } }, `✓ Cliente informado el ${fLarga(g.cliente_informado_at)}`) : null,
              h("div", { style: { display: "flex", gap: "6px", flexWrap: "wrap", alignItems: "center" } }, botonesMsg("cobertura"), botonesMsg("telefono"))) : null,
            esCli(g) && g.estado === "cita_asignada" ? h("div", { style: { display: "flex", gap: "6px", flexWrap: "wrap" } }, botonesMsg("cita")) : null,
            g.estado === "cita_asignada" && t.pendFab ? h("div", { style: { fontSize: "12.5px", color: T.warn } }, `Antes de la cita marca como recibidas las piezas del fabricante (faltan ${t.pendFab}).`) : null,
            sig.map((x, i) => h("button", { key: i, "data-g-paso": x.to, disabled: trab, onClick: () => paso(x), style: { ...btn(T, i === 0 && !(esCli(g) && ["consulta", "esperando_info"].includes(g.estado)) ? "p" : undefined), textAlign: "left" } }, "→ " + x.l)),
            pend ? h("div", { style: { display: "flex", gap: "8px", alignItems: "flex-end", background: T.bg, borderRadius: "10px", padding: "10px", flexWrap: "wrap" } },
              pend.codigo ? (empresasProb.length ? empresasProb : [fabDe(g)]).map((e) => h(Field, { key: e, T, label: `Nº de gestión de ${e}`, style: { flex: 1, minWidth: "200px" } },
                h("input", { "data-g-codigo": e, value: codTmp[e] || "", onChange: (ev) => { const v = ev.target.value; setCodTmp((x) => ({ ...x, [e]: v })); }, placeholder: numsDe(g, e).length ? `ya tiene ${numsDe(g, e).join(", ")}` : "p. ej. web0151292", style: { ...I, fontFamily: "'JetBrains Mono', monospace" } }))) : null,
              pend.cita && ElegirMecanico ? h("div", { style: { flexBasis: "100%" } }, h("div", { style: { fontSize: "12px", fontWeight: 800, color: T.inkSoft, marginBottom: "5px" } }, "Mecánico"), h(ElegirMecanico, { T, value: mecTmp, onChange: setMecTmp, compacto: true })) : null,
              pend.cita ? h(Field, { T, label: "Fecha y hora de la cita", style: { flex: 1 } }, h("input", { type: "datetime-local", "data-g-cita": "1", value: citaTmp, onChange: (e) => setCitaTmp(e.target.value), style: I })) : null,
              pend.cita && darCitaCal ? h("button", { "data-g-cal": "1", onClick: () => { setPend(null); darCitaCal({ garantia_id: g.id }, g.cita_at); }, style: btn(T, "s") }, "📅 Elegir hueco en el calendario") : null,
              h("button", { "data-g-confirmar": "1", disabled: trab || (pend.cita && !citaTmp), onClick: () => paso(pend), style: btn(T, "p") }, pend.codigo && !Object.values(codTmp).some((v) => String(v || "").trim()) ? "Confirmar sin nº (lo pongo luego)" : "Confirmar"), h("button", { onClick: () => setPend(null), style: btn(T) }, "Cancelar")) : null,
            envioPend ? h(EnvioBox, { T, cliente: cli, inicial: envioPend.editar ? g : null, guardando: trab, onCancel: () => setEnvioPend(null),
              onConfirm: async (datos) => { const p = envioPend.editar ? { ...datos, enviado_at: g.enviado_at || datos.enviado_at } : { estado: envioPend.to, ...(envioPend.set || {}), ...datos };
                if (await upd(p, envioPend.editar ? "Datos del envío corregidos." : "Marcada como enviada. Avisa al cliente con los botones de abajo.")) setEnvioPend(null); } }) : null,
            g.estado === "envio_pendiente" ? h("div", { style: { fontSize: "12.5px", color: T.inkSoft } }, "El cliente la instala él: cuando llegue la pieza, márcala como enviada.") : null,
            ["enviada", "cerrada"].includes(g.estado) && g.enviado_at && !envioPend ? h(EnvioInfo, { T, x: g, cliente: cli, que: `la pieza de tu ${vehCorto(g.vehiculo)} (garantía ${g.numero})`,
              onAnotar: async (texto) => { await anotar("respondi", texto); await cargar(); }, onEditar: g.estado === "enviada" ? () => setEnvioPend({ editar: true }) : null }) : null,
            pend && pend.codigo ? h("div", { style: { fontSize: "12px", color: T.inkSoft } }, "El seguimiento de la tramitación se lleva en la web de cada empresa. Aquí solo queda la fecha y su nº de gestión.") : null,
            pend && pend.cita ? h("div", { style: { fontSize: "12px", color: T.inkSoft } }, "Pon una fecha en la que sepas que las piezas ya habrán llegado.") : null,
            cerrando ? h(CierreBox, { T, que: "expediente", guardando: trab, onConfirm: cerrarSin, onCancel: () => setCerrando(false) })
              : devolviendo ? h("div", { "data-g-devolver-box": "1", style: { display: "flex", flexDirection: "column", gap: "8px", background: T.bg, border: `1px solid ${T.border}`, borderRadius: "10px", padding: "12px", marginTop: "4px" } },
                h("div", { style: { fontWeight: 800, fontSize: "14px" } }, "No es garantía: devolver a Casos"),
                h("div", { style: { fontSize: "12.5px", color: T.inkSoft } }, "El caso vuelve a Casos como consulta pendiente de respuesta. Este expediente no se borra: queda en Cerradas con el motivo."),
                h("div", null, h("div", { style: { fontSize: "12px", fontWeight: 800, color: T.inkSoft, marginBottom: "5px" } }, "¿Qué es en realidad?"), h(SegMulti, { T, opts: TIPOS.filter((x) => x[0] !== "garantia"), value: devTipo, onChange: setDevTipo })),
                h(Field, { T, label: "Motivo (queda en la bitácora)" }, h("textarea", { rows: 2, "data-g-devolver-motivo": "1", value: devMot, onChange: (e) => setDevMot(e.target.value), placeholder: "p. ej. se cargó como garantía pero es una reparación normal", style: { ...I, resize: "vertical" } })),
                h("div", { style: { display: "flex", gap: "8px" } }, h("button", { "data-g-devolver-ok": "1", disabled: trab || !devMot.trim() || !tiposDe(devTipo).length, onClick: devolver, style: btn(T, "p") }, "Devolver a Casos"), h("button", { onClick: () => setDevolviendo(false), style: btn(T) }, "Cancelar")))
              : h("div", { style: { display: "flex", gap: "8px", flexWrap: "wrap", marginTop: "4px" } },
                esCli(g) ? h("button", { "data-g-devolver": "1", onClick: () => { setDevolviendo(true); setDevTipo(""); }, style: { ...btn(T, "s"), color: T.inkSoft } }, "↩ No es garantía: devolver a Casos…") : null,
                h("button", { "data-g-descartar": "1", onClick: () => setCerrando(true), style: { ...btn(T, "s"), color: T.inkSoft } }, "✕ Descartar o cerrar sin completar…")))
            : h(React.Fragment, null, g.motivo_cierre ? h("div", { style: { fontSize: "13px", background: T.bg, borderRadius: "8px", padding: "8px 10px", marginTop: "10px", whiteSpace: "pre-wrap" } }, h("b", null, "Motivo del cierre: "), g.motivo_cierre) : null,
              (devuelta || /^Devuelta a Casos/.test(g.motivo_cierre || "")) && (devuelta || g.caso_id) ? h("button", { "data-g-ir-caso": "1", onClick: () => irA("clientes", { acllar_crm_abrir_caso: devuelta || g.caso_id }), style: { ...btn(T, "p"), marginTop: "10px", marginRight: "8px" } }, "Abrir el caso en Casos →") : null,
              h("button", { onClick: () => upd({ estado: chasis ? "abierta" : "analisis", motivo_cierre: null }, "Expediente reabierto."), style: { ...btn(T), marginTop: "10px" } }, "Reabrir")),
          msg ? h("div", { style: { marginTop: "8px", fontSize: "12.5px", color: /^No se|no tiene/.test(msg) ? T.danger : T.ok } }, msg) : null),

        // ---- cliente
        esCli(g) && cli ? h(Box, { T }, h("div", { style: { display: "flex", justifyContent: "space-between", alignItems: "center", gap: "8px" } }, h(Lbl, { T }, "Cliente"), h("button", { "data-g-ficha": "1", onClick: () => setVerFicha(true), style: { ...btn(T, "s"), marginBottom: "8px" } }, "Ver / editar ficha")),
          h("div", { style: { display: "flex", alignItems: "center", flexWrap: "wrap", gap: "6px" } }, h("b", { style: { fontSize: "16px" } }, nombreCli(cli)), h(ChipCli, { c: cli }),
            cli.bc_no ? h(Chip, { c: "verde" }, "BC ", h("span", { style: { fontFamily: "'JetBrains Mono', monospace" } }, cli.bc_no)) : h(Chip, { c: "ambar" }, "Pendiente de alta en BC")),
          h("div", { style: { display: "grid", gridTemplateColumns: "1fr 1fr", gap: "4px 16px", fontSize: "13px", marginTop: "8px" } },
            [["Teléfono", U.telsDe(cli).join(" · ")], ["Email", cli.email], ["Dirección", cli.direccion], ["Población", [cli.cp, cli.ciudad, cli.provincia].filter(Boolean).join(" · ")], ["NIF", cli.nif]].map(([k, v]) => h("div", { key: k }, h("span", { style: { color: T.inkSoft } }, k + ": "), v || "—"))),
          !cli.tipo_cliente ? h("div", { style: { fontSize: "12px", color: T.warn, marginTop: "6px" } }, "Falta marcar si es cliente propio o externo (en la ficha).") : null,
          !cli.bc_no ? h("div", { style: { display: "flex", gap: "8px", alignItems: "center", marginTop: "8px", flexWrap: "wrap" } }, h("button", { onClick: altaBC, style: btn(T, "p") }, "Dar de alta en BC (cliente y vehículo)"), alta ? h("span", { style: { fontSize: "12.5px", color: /No se|coinciden/.test(alta) ? T.danger : T.ok } }, alta) : null) : null) : null,

        // ---- bitácora
        h(Bitacora, { T, caso_id: g.caso_id || null, garantia_id: g.id, cliente_id: g.cliente_id || null, titulo: "Bitácora del expediente", recargar: bitKey }),

        // ---- fotos generales
        h(ZonaFotos, { T, disabled: trab, onAviso: setMsg, onFiles: (fs) => subirFotos(fs, null, etG || (s.f != null && s.f <= 1 ? "cliente" : "antes")) }, h(Box, { T }, h(Lbl, { T }, `Fotos y documentación (${fotosGen.length})`),
          h("div", { style: { fontSize: "12px", color: T.inkSoft, marginTop: "-4px", marginBottom: "6px" } }, `Las fotos que manda el cliente a ${POSVENTA}, fotos del taller, de la placa del bastidor, etc. Puedes arrastrarlas aquí desde el ordenador.`),
          h(Fotos, { T, fotos: fotosGen, urls, onVer: setVerFoto }),
          fotosCaso.length ? h("div", { style: { fontSize: "12px", color: T.inkSoft } }, "Las marcadas «Caso» vienen del caso de este vehículo: se comparten, no hace falta subirlas dos veces.") : null,
          h(SubirFotos, { T, trab, inicial: s.f != null && s.f <= 1 ? "cliente" : "antes", et: etG, setEt: setEtG, onFiles: (fs, et) => subirFotos(fs, null, et) }))),

        // ---- problemas
        !chasis ? h(Box, { T }, h("div", { style: { display: "flex", justifyContent: "space-between", alignItems: "center", gap: "8px", flexWrap: "wrap" } }, h(Lbl, { T }, `Problemas (${problemas.length})`),
            problemas.length ? h("button", { "data-g-hoja-taller": "1", title: "Hoja impresa para el mecánico: los problemas con casillas para marcar lo hecho, las horas y las piezas usadas", onClick: () => setHojaTaller(hojaTrabajoGarantia(g, problemas, ls, cli)), style: { ...btn(T), padding: "5px 12px" } }, "🖨 Hoja para el taller")
              : g.descripcion ? h("span", { style: { fontSize: "12px", color: T.inkSoft } }, "Para imprimir la hoja del taller, añade antes los problemas.") : null,
            hojaTaller && VistaPrevia ? h(VistaPrevia, { T, html: hojaTaller, titulo: `Hoja para el taller · ${g.numero}`, onClose: () => setHojaTaller(null) }) : null),
          h("div", { style: { fontSize: "12px", color: T.inkSoft, marginTop: "-4px", marginBottom: "8px" } }, "En cada problema: quién responde, las horas (y el mecánico) y las piezas usadas."),
          g.descripcion ? h(SepararProblemas, { T, g, problemas, trab, abiertoIni: !problemas.length && !s.fin, onAdd: async (rows) => {
            setTrab(true); const { error } = await sb().from("garantia_lineas").insert(rows.map((x, i) => ({ garantia_id: g.id, orden: ls.length + i, tipo: "problema", descripcion: x.t, responde: x.responde || null, empresa: x.responde === "empresa" ? x.empresa || null : null, mecanico: mecComun })));
            setTrab(false); if (error) { setMsg("No se pudieron añadir: " + error.message); return false; } setMsg(`${rows.length} problema${rows.length > 1 ? "s" : ""} añadido${rows.length > 1 ? "s" : ""}.`); await cargar(); onChanged && onChanged(); return true; } }) : null,
          problemas.length && ElegirMecanico ? h("div", { "data-g-mec-todo": "1", style: { display: "flex", gap: "8px", alignItems: "center", flexWrap: "wrap", background: T.surface, border: `1px solid ${T.border}`, borderRadius: "10px", padding: "8px 10px", marginBottom: "10px" } },
            h("span", { style: { fontSize: "12px", fontWeight: 800, color: T.inkSoft } }, "Mecánico de todo el trabajo"),
            h(ElegirMecanico, { T, value: mecComun, onChange: mecTodo, disabled: trab, compacto: true }),
            mecs.length > 1 ? h("span", { style: { fontSize: "12px", color: T.inkSoft } }, "· ahora hay varios (cada problema dice el suyo)") : null) : null,
          problemas.map((p, i) => h(Problema, { key: p.id, T, n: i + 1, p, g, ls, trab, addLinea, updLinea })),
          ls.some((l) => l.tipo === "problema" && l.anulada) ? h("div", { style: { fontSize: "12.5px", color: T.inkSoft, display: "flex", flexWrap: "wrap", gap: "6px", alignItems: "center" } }, "Anulados:",
            ls.filter((l) => l.tipo === "problema" && l.anulada).map((l) => h("button", { key: l.id, onClick: () => updLinea(l.id, { anulada: false }), title: "Reactivar", style: { ...btn(T, "s"), textDecoration: "line-through", color: T.inkSoft } }, l.descripcion || "(sin descripción)"))) : null,
          h("div", { style: { display: "grid", gridTemplateColumns: "1fr 110px auto", gap: "8px", marginTop: "10px" } },
            h("input", { value: nuevoProb, onChange: (e) => setNuevoProb(e.target.value), placeholder: "Nuevo problema (p. ej. Filtración en claraboya trasera)", "aria-label": "Nuevo problema", style: I }),
            h("input", { value: nuevoH, onChange: (e) => setNuevoH(e.target.value), inputMode: "decimal", placeholder: "Horas", "aria-label": "Horas del nuevo problema", style: I }),
            h("button", { "data-g-add-prob": "1", disabled: trab || !nuevoProb.trim(), onClick: async () => { if (await addLinea({ tipo: "problema", descripcion: nuevoProb.trim(), horas: num(nuevoH), mecanico: mecComun })) { setNuevoProb(""); setNuevoH(""); } }, style: btn(T, "p") }, "Añadir problema")),
          problemas.length ? h("div", { style: { display: "flex", gap: "22px", flexWrap: "wrap", marginTop: "12px", paddingTop: "10px", borderTop: `1px solid ${T.border}`, fontSize: "13.5px" } },
            h("span", null, "Total horas: ", h("b", null, fmtH(t.horas))),
            ...["nosotros", ...empresas, "no_cubre"].map((k) => { const ps = problemas.filter((p) => (k === "nosotros" || k === "no_cubre" ? p.responde === k : empresaDe(p, g) === k)); const hh = ps.reduce((a, p) => a + Number(p.horas || 0), 0);
              return ps.length && hh ? h("span", { key: k, style: { color: T.inkSoft } }, `${k === "nosotros" ? "Garantía AC·LLAR" : k === "no_cubre" ? "Taller (se cobra)" : "Garantía " + k}: `, h("b", null, fmtH(hh))) : null; }),
            h("span", null, "Piezas: ", h("b", null, t.piezas)),
            t.lineasPieza ? h("span", null, "Recibidas: ", h("b", { style: { color: t.pendFab ? CH.ambar.fg : CH.verde.fg } }, `${t.lineasPieza - t.pendFab}/${t.lineasPieza}`)) : null) : null) : null,

        // ---- quién responde y nº de gestión por empresa
        esCli(g) || problemas.length ? h(Box, { T }, h("div", { "data-g-gestion": "1" }, h(Lbl, { T }, "Quién responde y nº de gestión"),
          !problemas.length ? h("div", { style: { fontSize: "12.5px", color: T.inkSoft } }, "Se rellena al marcar en cada problema quién responde.") : null,
          sinResp ? h("div", { style: { fontSize: "12.5px", color: T.warn, marginBottom: "6px" } }, `Falta decidir quién responde en ${sinResp} problema${sinResp > 1 ? "s" : ""}.`) : null,
          problemas.some((p) => p.responde === "nosotros") ? h("div", { "data-g-resp": "nosotros", style: { display: "flex", gap: "8px", alignItems: "center", flexWrap: "wrap", padding: "6px 0", borderTop: `1px solid ${T.border}` } },
            h(Chip, { c: RESP_C.nosotros }, "AC·LLAR"), h("span", { style: { fontSize: "13px" } }, `${problemas.filter((p) => p.responde === "nosotros").length} problema(s) · sin nº de gestión`)) : null,
          empresas.map((e) => { const ps = problemas.filter((p) => empresaDe(p, g) === e);
            return h("div", { key: e, "data-g-resp": e, style: { display: "flex", gap: "8px", alignItems: "center", flexWrap: "wrap", padding: "6px 0", borderTop: `1px solid ${T.border}` } },
              h(Chip, { c: sinTilde(e) === sinTilde(fabDe(g)) ? RESP_C.fabricante : RESP_C.empresa }, e), h("span", { style: { fontSize: "13px" } }, ps.length ? `${ps.length} problema(s)` : "sin problemas marcados"),
              h(NumsGestion, { T, g, upd, trab, siempre: true, empresa: e })); }),
          noCubre.length ? h("div", { "data-g-resp": "no_cubre", style: { display: "flex", gap: "8px", alignItems: "center", padding: "6px 0", borderTop: `1px solid ${T.border}` } }, h(Chip, { c: RESP_C.no_cubre }, "Taller · se cobra"), h("span", { style: { fontSize: "13px" } }, `${noCubre.length} problema(s) · no es garantía, se presupuesta y se cobra (ver abajo)`)) : null)) : null,

        // ---- lo que no cubre
        esCli(g) && !chasis && (noCubre.length || g.estado === "rechazada" || g.presupuesto_caso_id) ? h(Box, { T, tone: "rojo" }, h(Lbl, { T }, "Trabajos de taller que se cobran (no son garantía)"),
          noCubre.length ? h("ul", { style: { margin: "0 0 8px", paddingLeft: "18px", fontSize: "13.5px" } }, noCubre.map((p) => h("li", { key: p.id }, p.descripcion))) : g.estado === "rechazada" ? h("div", { style: { fontSize: "13px", marginBottom: "8px" } }, "El fabricante ha rechazado la garantía.") : null,
          g.presupuesto_caso_id ? h("button", { onClick: () => irA("clientes", { acllar_crm_abrir_caso: g.presupuesto_caso_id }), style: btn(T) }, "Ver el caso de presupuesto en Casos →")
            : h(React.Fragment, null, h("div", { style: { fontSize: "12.5px", color: T.inkSoft, marginBottom: "6px" } }, "Si el cliente quiere repararlo igualmente, se lleva como un caso normal en Casos (presupuesto, pedido de servicio y señal si hace falta)."),
              h("button", { "data-g-presupuesto": "1", onClick: crearPresupuesto, disabled: trab, style: btn(T, "p") }, "Crear caso de presupuesto en Casos"))) : null,

        // ---- datos
        h(Box, { T }, h(Lbl, { T }, chasis ? "Gestión con el concesionario" : "Datos del expediente"),
          h("div", { style: { display: "grid", gridTemplateColumns: "1fr 1fr", gap: "8px" } },
            h(Field, { T, label: "Fabricante de la autocaravana" }, h("select", { value: d.fabricante, onChange: (e) => setD((x) => ({ ...x, fabricante: e.target.value })), style: I }, h("option", { value: "" }, "—"), FAB_GARANTIA.map(([k, l]) => h("option", { key: k, value: k }, l)))),
            chasis ? h(Field, { T, label: "Concesionario / taller oficial" }, h("input", { value: d.concesionario, onChange: (e) => setD((x) => ({ ...x, concesionario: e.target.value })), style: I })) : null,
            h(Field, { T, label: "Cita" }, h("input", { type: "datetime-local", value: d.cita_at || "", onChange: (e) => setD((x) => ({ ...x, cita_at: e.target.value })), style: I }),
              verCal && g.cita_at ? h("button", { type: "button", "data-g-vercal": "1", onClick: () => verCal(g.cita_at), style: { ...btn(T, "s"), fontSize: "12px", padding: "3px 9px", marginTop: "5px" } }, "📅 Ver en el calendario") : null),
            h(Field, { T, label: "Modelo" }, h("input", { value: d.modelo, onChange: (e) => setD((x) => ({ ...x, modelo: e.target.value })), style: I })),
            h(Field, { T, label: "Matrícula" }, h("input", { value: d.matricula, onChange: (e) => setD((x) => ({ ...x, matricula: e.target.value })), style: I })),
            h(Field, { T, label: "Bastidor", style: { gridColumn: "1 / -1" } }, h("input", { value: d.bastidor, onChange: (e) => setD((x) => ({ ...x, bastidor: e.target.value })), style: { ...I, fontFamily: "'JetBrains Mono', monospace" } })),
            h(Field, { T, label: chasis ? "Qué hay que gestionar" : "Descripción general (lo que cuenta el cliente)", style: { gridColumn: "1 / -1" } }, h("textarea", { rows: 3, value: d.descripcion, onChange: (e) => setD((x) => ({ ...x, descripcion: e.target.value })), style: { ...I, resize: "vertical" } })),
            h(Field, { T, label: "Notas internas", style: { gridColumn: "1 / -1" } }, h("textarea", { rows: 2, value: d.notas, onChange: (e) => setD((x) => ({ ...x, notas: e.target.value })), style: { ...I, resize: "vertical" } }))),
          h("button", { "data-g-guardar": "1", onClick: guardarDatos, disabled: trab, style: { ...btn(T, "p"), marginTop: "10px" } }, "Guardar datos")),

        h(Box, { T }, h(Lbl, { T }, "Cambios automáticos · estados, horas, piezas y fotos"),
          h("ol", { style: { listStyle: "none", margin: 0, padding: 0, display: "flex", flexDirection: "column", gap: "9px", fontSize: "13px" } },
            ev.map((e) => h("li", { key: e.id, style: { display: "grid", gridTemplateColumns: "84px 1fr", gap: "8px" } }, h("span", { style: { color: T.inkSoft } }, fFechaHora(e.at)), h("span", null, h("b", null, quien(e.autor)), " · ", textoEventoG(e))))))),
      h("datalist", { id: "acllar-empresas-garantia" }, EMPRESAS.map((e) => h("option", { key: e, value: e }))),
      verFicha && g.cliente_id ? h(FichaCliente, { T, F, id: g.cliente_id, onClose: () => setVerFicha(false), onChanged: cargar }) : null,
      verFoto ? h(VisorFotos, { T, lista: fotosGen, actual: verFoto, onCambiar: setVerFoto, onClose: () => setVerFoto(null), urlDe: (f) => urls[f.path],
        pie: (f) => `${(ETIQUETAS.find((x) => x[0] === f.etiqueta) || ["", "Foto"])[1]} · ${fLarga(f.created_at)} · ${quien(f.created_by)}${f._de ? " · del " + f._de.toLowerCase() : ""}`,
        acciones: (f) => [h("a", { key: "o", href: urls[f.path], target: "_blank", rel: "noopener", style: { ...btn(T), textDecoration: "none" } }, "Abrir original"), h("button", { key: "q", onClick: () => anularFoto(f), style: { ...btn(T), color: T.danger } }, f._de ? "Quitar foto" : "Quitar del expediente")] }) : null);
  }

  const Fotos = ({ T, fotos, urls, onVer }) => fotos.length ? h("div", { style: { display: "flex", flexWrap: "wrap", gap: "8px", margin: "6px 0" } }, fotos.map((f) => h("button", { key: f.id, onClick: () => onVer(f), title: f.etiqueta, style: { border: `1px solid ${T.border}`, borderRadius: "8px", padding: 0, background: T.bg, cursor: "pointer", position: "relative", width: "92px", height: "92px", overflow: "hidden" } },
    urls[f.path] ? h("img", { src: urls[f.path], alt: f.etiqueta || "foto", style: { width: "100%", height: "100%", objectFit: "cover", display: "block" } }) : null,
    f._de ? h("span", { "data-foto-de": f._de, style: { position: "absolute", left: 3, top: 3, fontSize: "10px", fontWeight: 800, background: "rgba(124,58,237,.9)", color: "#fff", borderRadius: "5px", padding: "1px 5px" } }, f._de) : null,
    h("span", { style: { position: "absolute", left: 3, bottom: 3, fontSize: "10px", fontWeight: 700, background: "rgba(15,27,46,.75)", color: "#fff", borderRadius: "5px", padding: "1px 5px" } }, (ETIQUETAS.find((x) => x[0] === f.etiqueta) || ["", "Foto"])[1])))) : null;
  function SubirFotos({ T, trab, onFiles, inicial, et: etP, setEt: setEtP }) {
    const [etL, setEtL] = useState(inicial || "antes"); const ref = useRef(null);
    const et = etP || etL, setEt = (v) => { setEtL(v); if (setEtP) setEtP(v); };
    return h("div", { style: { display: "flex", gap: "8px", alignItems: "center", flexWrap: "wrap", marginTop: "6px" } },
      h("select", { value: et, onChange: (e) => setEt(e.target.value), "aria-label": "Tipo de foto", style: { ...inp(T), width: "auto", padding: "6px 8px", fontSize: "13px" } }, ETIQUETAS.map(([k, l]) => h("option", { key: k, value: k }, l))),
      h("button", { disabled: trab, onClick: () => ref.current && ref.current.click(), style: btn(T, "s") }, "📷 Añadir fotos"),
      h("input", { ref, type: "file", accept: "image/*", multiple: true, style: { display: "none" }, onChange: (e) => { onFiles(e.target.files, et); e.target.value = ""; } }));
  }
  // Campo de horas que se guarda al salir de él
  function HorasCampo({ T, valor, onSave, disabled }) {
    const txt = (x) => (x == null ? "" : String(x).replace(".", ","));
    const [v, setV] = useState(txt(valor));
    useEffect(() => { setV(txt(valor)); }, [valor]);
    const guardar = () => { const n = num(v); if ((n == null ? null : n) !== (valor == null ? null : Number(valor))) onSave(n); };
    return h("span", { style: { display: "inline-flex", alignItems: "center", gap: "4px", fontSize: "12.5px", color: T.inkSoft } },
      h("input", { value: v, onChange: (e) => setV(e.target.value), onBlur: guardar, onKeyDown: (e) => { if (e.key === "Enter") e.target.blur(); }, disabled, inputMode: "decimal", placeholder: "0", "aria-label": "Horas de resolución",
        style: { ...inp(T), width: "64px", padding: "5px 7px", fontSize: "13px", textAlign: "right", fontWeight: 700 } }), "h");
  }

  // Campo de texto que se guarda al salir de él
  function TextoCampo({ T, valor, onSave, placeholder, lista, style, ...rest }) {
    const [v, setV] = useState(valor || "");
    useEffect(() => { setV(valor || ""); }, [valor]);
    return h("input", { ...rest, value: v, list: lista, placeholder, onChange: (e) => setV(e.target.value), onBlur: () => { if (v.trim() !== String(valor || "").trim()) onSave(v.trim() || null); }, onKeyDown: (e) => { if (e.key === "Enter") e.target.blur(); }, style: { ...inp(T), padding: "5px 8px", fontSize: "13px", ...(style || {}) } });
  }
  const BotonesResp = ({ T, g, value, onChange, pequeno }) => h("span", { style: { display: "inline-flex", gap: "5px", flexWrap: "wrap" } },
    respOpts(g).map(([k, l]) => { const on = value === k, c = CH[RESP_C[k]];
      return h("button", { key: k, type: "button", "data-resp": k, onClick: () => onChange(on ? null : k), style: { ...btn(T, "s"), padding: pequeno ? "2px 8px" : undefined, fontSize: pequeno ? "12px" : undefined, background: on ? c.bg : T.surface, borderColor: on ? c.bd : T.borderHi, color: on ? c.fg : T.ink, fontWeight: on ? 800 : 600 } }, l); }));

  function Problema({ T, n, p, g, ls, trab, addLinea, updLinea }) {
    const pz = ls.filter((l) => l.problema_id === p.id && l.tipo === "pieza");
    const tr = ls.filter((l) => l.problema_id === p.id && l.tipo === "trabajo" && !l.anulada); // expedientes antiguos
    const origenDef = p.responde === "nosotros" || p.responde === "no_cubre" ? "stock" : "fabricante";
    const [np, setNp] = useState({ referencia: "", descripcion: "", cantidad: "1", origen: "" });
    const I = { ...inp(T), padding: "7px 9px", fontSize: "13px" };
    const td = { padding: "6px 6px", borderBottom: `1px solid ${T.border}`, fontSize: "13px", verticalAlign: "middle" };
    const resp = empresaDe(p, g);
    const origenTxt = (o) => (o === "fabricante" ? `La manda ${resp || "quien responde"}` : ORIGEN_L[o] || "—");
    const lbl = { fontSize: "12px", fontWeight: 800, color: T.inkSoft };
    return h("div", { "data-g-problema": n, style: { border: `1px solid ${p.responde ? CH[RESP_C[p.responde]].bd : T.border}`, borderRadius: "12px", padding: "12px", marginBottom: "10px", background: T.bg } },
      h("div", { style: { display: "flex", justifyContent: "space-between", gap: "8px", alignItems: "center", flexWrap: "wrap" } },
        h("b", null, `${n}. ${p.descripcion || "(sin descripción)"}`),
        h("button", { onClick: () => { if (window.confirm("¿Anular este problema? Sus piezas dejarán de contar en el expediente (se puede reactivar).")) updLinea(p.id, { anulada: true }); }, title: "Anular este problema (queda en el historial)", style: { ...btn(T, "s"), color: T.inkSoft } }, "Anular")),
      tr.length ? h("div", { style: { fontSize: "12px", color: T.inkSoft, marginTop: "4px" } }, "Anotado antes: " + tr.map((l) => `${l.descripcion} (${fmtH(l.horas)})`).join(" · ")) : null,
      h("div", { "data-g-cob": n, style: { display: "flex", gap: "6px", alignItems: "center", flexWrap: "wrap", marginTop: "8px" } }, h("span", { style: lbl }, "¿Quién responde?"),
        h(BotonesResp, { T, g, value: p.responde, onChange: (v) => updLinea(p.id, { responde: v, empresa: v === "empresa" ? p.empresa || detectarEmpresa(p.descripcion) : null }) }),
        p.responde === "empresa" ? h(TextoCampo, { T, "data-g-empresa": n, valor: p.empresa, lista: "acllar-empresas-garantia", placeholder: "¿Qué empresa? (Thetford, Truma…)", onSave: (v) => updLinea(p.id, { empresa: v }), style: { width: "210px" } }) : null),
      h("div", { style: { display: "flex", gap: "10px", alignItems: "center", flexWrap: "wrap", marginTop: "8px" } }, h("span", { style: lbl }, "Horas"),
        h(HorasCampo, { T, valor: p.horas, onSave: (v) => updLinea(p.id, { horas: v }) }),
        ElegirMecanico && !p.hecho_at ? h(ElegirMecanico, { T, value: p.mecanico || null, onChange: (m) => updLinea(p.id, { mecanico: m || null }), compacto: true }) : null,
        p.hecho_at ? h("span", { "data-g-resuelto-ok": n, title: "Pulsa para desmarcar", onClick: () => { if (window.confirm("¿Desmarcar este problema como resuelto?")) updLinea(p.id, { hecho_at: null, hecho_por: null }); }, style: { cursor: "pointer" } },
            h(Chip, { c: "verde" }, `✓ Resuelto · ${(p.hecho_por || []).join(" y ") || p.mecanico || "—"} · ${fFecha(String(p.hecho_at).slice(0, 10))}`))
          : h("button", { "data-g-resuelto": n, title: p.mecanico ? `Marcar resuelto por ${p.mecanico}` : "Elige antes el mecánico que lo resolvió", onClick: () => { if (!p.mecanico) { window.alert("Elige antes el mecánico que lo resolvió."); return; } updLinea(p.id, { hecho_at: new Date().toISOString(), hecho_por: [p.mecanico] }); },
              style: { ...btn(T, "p"), fontSize: "11.5px", padding: "4px 10px", background: CH.verde.fg, borderColor: CH.verde.fg, opacity: p.mecanico ? 1 : 0.5 } }, "✓ RESUELTO")),
      pz.length ? h("table", { style: { width: "100%", borderCollapse: "collapse", marginTop: "8px" } }, h("tbody", null, pz.map((l) => h("tr", { key: l.id, style: { opacity: l.anulada ? 0.45 : 1, textDecoration: l.anulada ? "line-through" : "none" } },
        h("td", { style: { ...td, fontFamily: "'JetBrains Mono', monospace", fontSize: "12px", width: "110px" } }, l.referencia || "—"), h("td", { style: td }, l.descripcion), h("td", { style: { ...td, fontWeight: 700, width: "50px" } }, `× ${Number(l.cantidad || 1)}`),
        h("td", { style: { ...td, width: "150px" } }, h("select", { "aria-label": "Origen de la pieza", value: l.origen_pieza || "fabricante", disabled: l.anulada, onChange: (e) => updLinea(l.id, { origen_pieza: e.target.value }), style: { ...inp(T), padding: "3px 6px", fontSize: "12px" } },
          ["stock", "fabricante", "pedida"].map((o) => h("option", { key: o, value: o }, origenTxt(o))))),
        h("td", { style: { ...td, width: "130px" } }, l.origen_pieza === "stock" ? h("span", { style: { fontSize: "12px", color: T.inkSoft } }, "—") : h("label", { style: { display: "flex", gap: "5px", alignItems: "center", whiteSpace: "nowrap" } }, h("input", { type: "checkbox", checked: !!l.repuesto_recibido_at, disabled: l.anulada, onChange: (e) => updLinea(l.id, { repuesto_recibido_at: e.target.checked ? new Date().toISOString() : null }) }),
          l.repuesto_recibido_at ? `Recibida ${fFecha(l.repuesto_recibido_at)}` : "Recibida")),
        h("td", { style: { ...td, textAlign: "right", width: "80px" } }, h("button", { onClick: () => updLinea(l.id, { anulada: !l.anulada }), style: { ...btn(T, "s"), fontSize: "11.5px" } }, l.anulada ? "Reactivar" : "Anular")))))) : null,
      h("div", { style: { display: "grid", gridTemplateColumns: "1fr 2fr .5fr 1.3fr auto", gap: "6px", marginTop: "8px" } },
        h("input", { value: np.referencia, onChange: (e) => setNp((x) => ({ ...x, referencia: e.target.value })), placeholder: "Referencia", "aria-label": "Referencia", style: I }),
        h("input", { value: np.descripcion, onChange: (e) => setNp((x) => ({ ...x, descripcion: e.target.value })), placeholder: "Pieza usada o necesaria", "aria-label": "Pieza", style: I }),
        h("input", { value: np.cantidad, onChange: (e) => setNp((x) => ({ ...x, cantidad: e.target.value })), inputMode: "decimal", "aria-label": "Cantidad", style: I }),
        h("select", { "aria-label": "Origen de la nueva pieza", "data-g-origen-nueva": n, value: np.origen || origenDef, onChange: (e) => setNp((x) => ({ ...x, origen: e.target.value })), style: I }, ["stock", "fabricante", "pedida"].map((o) => h("option", { key: o, value: o }, origenTxt(o)))),
        h("button", { "data-g-add-pieza": n, disabled: trab || !np.descripcion.trim(), onClick: async () => { if (await addLinea({ tipo: "pieza", problema_id: p.id, referencia: np.referencia.trim() || null, descripcion: np.descripcion.trim(), cantidad: num(np.cantidad) || 1, origen_pieza: np.origen || origenDef })) setNp({ referencia: "", descripcion: "", cantidad: "1", origen: "" }); }, style: btn(T, "s") }, "Añadir pieza")));
  }

  // Propuesta de problemas sacada de la descripción: se revisa (quitar, unir, corregir, quién responde) y se añaden de una vez
  function SepararProblemas({ T, g, problemas, trab, abiertoIni, onAdd }) {
    const [abierto, setAbierto] = useState(!!abiertoIni); const [items, setItems] = useState(null);
    const ya = (t) => { const k = sinTilde(t).replace(/[^a-z0-9]+/g, " ").trim(); return k && problemas.some((p) => { const q = sinTilde(p.descripcion).replace(/[^a-z0-9]+/g, " ").trim(); return q === k || (k.length > 12 && q.includes(k)); }); };
    const preparar = () => setItems(partirProblemas(g.descripcion, fabDe(g)).map((x) => ({ ...x, ok: !ya(x.t), ya: ya(x.t) })));
    useEffect(() => { if (abierto) preparar(); }, [abierto, g.descripcion]);
    if (!abierto) return h("button", { "data-g-separar": "1", onClick: () => setAbierto(true), style: { ...btn(T, "s"), marginBottom: "10px" } }, "✂ Sacar los problemas de la descripción");
    if (!items) return null;
    const set = (i, patch) => setItems((xs) => xs.map((x, j) => (j === i ? { ...x, ...patch } : x)));
    const unir = (i) => setItems((xs) => { const a = xs[i - 1], b = xs[i]; const out = xs.slice(); out.splice(i - 1, 2, { ...a, t: `${a.t.replace(/[.\s]+$/, "")}. ${b.t}`, ok: a.ok || b.ok, responde: a.responde || b.responde, empresa: a.empresa || b.empresa }); return out; });
    const elegidos = items.filter((x) => x.ok && x.t.trim());
    const I = { ...inp(T), padding: "5px 8px", fontSize: "13px" };
    return h("div", { "data-g-propuesta": "1", style: { background: CH.azul.bg, border: `1px solid ${CH.azul.bd}`, borderRadius: "12px", padding: "12px", marginBottom: "12px" } },
      h("div", { style: { display: "flex", justifyContent: "space-between", alignItems: "center", gap: "8px", flexWrap: "wrap" } },
        h("b", { style: { fontSize: "14px" } }, `Problemas encontrados en la descripción (${items.length})`),
        h("button", { onClick: () => setAbierto(false), style: { ...btn(T, "s"), padding: "2px 9px" } }, "Cerrar")),
      h("div", { style: { fontSize: "12px", color: T.inkSoft, margin: "4px 0 8px" } }, "Revisa: quita lo que no sea un problema (notas, fechas…), une los que hablen de lo mismo y marca quién responde. Nada se guarda hasta pulsar «Añadir»."),
      items.length > 1 ? h("div", { style: { display: "flex", gap: "6px", alignItems: "center", flexWrap: "wrap", marginBottom: "8px", fontSize: "12px" } }, h("span", { style: { fontWeight: 800, color: T.inkSoft } }, "Marcar todos como:"),
        h(BotonesResp, { T, g, value: null, pequeno: true, onChange: (v) => setItems((xs) => xs.map((x) => (x.ok ? { ...x, responde: v, empresa: v === "empresa" ? x.empresa : x.empresa } : x))) })) : null,
      items.map((x, i) => h("div", { key: i, "data-g-prop": i, style: { display: "flex", flexDirection: "column", gap: "5px", padding: "8px 0", borderTop: `1px solid ${CH.azul.bd}`, opacity: x.ok ? 1 : 0.55 } },
        h("div", { style: { display: "flex", gap: "8px", alignItems: "flex-start" } },
          h("input", { type: "checkbox", "data-g-prop-ok": i, checked: x.ok, onChange: (e) => set(i, { ok: e.target.checked }), style: { marginTop: "8px" }, "aria-label": "Añadir este problema" }),
          h("textarea", { rows: Math.min(3, Math.ceil(x.t.length / 90)), value: x.t, onChange: (e) => set(i, { t: e.target.value }), style: { ...I, flex: 1, resize: "vertical" } }),
          i > 0 ? h("button", { "data-g-prop-unir": i, title: "Unir con el de arriba", onClick: () => unir(i), style: { ...btn(T, "s"), padding: "3px 8px", fontSize: "12px", whiteSpace: "nowrap" } }, "⤴ Unir") : null),
        x.ya ? h("div", { style: { fontSize: "11.5px", color: T.inkSoft, marginLeft: "24px" } }, "Ya está en la lista de problemas.") : null,
        h("div", { style: { display: "flex", gap: "6px", alignItems: "center", flexWrap: "wrap", marginLeft: "24px" } },
          h(BotonesResp, { T, g, value: x.responde, pequeno: true, onChange: (v) => set(i, { responde: v, empresa: v === "empresa" ? x.empresa || detectarEmpresa(x.t) : x.empresa }) }),
          x.responde === "empresa" ? h("input", { value: x.empresa || "", list: "acllar-empresas-garantia", onChange: (e) => set(i, { empresa: e.target.value }), placeholder: "¿Qué empresa?", style: { ...I, width: "170px", padding: "2px 8px" } }) : null))),
      h("div", { style: { display: "flex", gap: "8px", marginTop: "8px", alignItems: "center" } },
        h("button", { "data-g-prop-add": "1", disabled: trab || !elegidos.length, onClick: async () => { if (await onAdd(elegidos)) setAbierto(false); }, style: btn(T, "p") }, `Añadir ${elegidos.length} problema${elegidos.length === 1 ? "" : "s"}`),
        h("button", { onClick: preparar, style: btn(T, "s") }, "Volver a leer la descripción")));
  }

  // ---------- resumen imprimible para tramitar en la web del fabricante ----------
  function abrirResumen(g, ls, fotos, urls, t, empresa) {
    const esc = (s) => String(s == null ? "" : s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
    const v = g.vehiculo || {};
    const probs = ls.filter((l) => l.tipo === "problema" && !l.anulada && l.responde !== "no_cubre" && (!empresa || empresaDe(l, g) === empresa));
    const nH = (x) => Number(x || 0).toLocaleString("es-ES");
    const bloque = (p, i) => {
      const hp = Number(p.horas || 0) + ls.filter((l) => l.problema_id === p.id && l.tipo === "trabajo" && !l.anulada).reduce((a, l) => a + Number(l.horas || 0), 0);
      const pz = ls.filter((l) => l.problema_id === p.id && l.tipo === "pieza" && !l.anulada);
      const fs = fotos.filter((f) => f.linea_id === p.id && urls[f.path]);
      return `<section><h2>${i + 1}. ${esc(p.descripcion)}${!p.responde ? ' <span class="tag">sin decidir</span>' : ""} · ${nH(hp)} h</h2>
        ${pz.length ? `<table><tr><th>Referencia</th><th>Pieza</th><th>Cant.</th></tr>${pz.map((l) => `<tr><td class="m">${esc(l.referencia || "")}</td><td>${esc(l.descripcion)}</td><td>${esc(Number(l.cantidad || 1))}</td></tr>`).join("")}</table>` : ""}
        ${fs.length ? `<div class="fotos">${fs.map((f) => `<figure><img src="${urls[f.path]}"><figcaption>${esc((ETIQUETAS.find((x) => x[0] === f.etiqueta) || ["", ""])[1])}</figcaption></figure>`).join("")}</div>` : ""}</section>`;
    };
    const gen = fotos.filter((f) => !f.linea_id && urls[f.path]);
    const hSol = probs.reduce((a, p) => a + Number(p.horas || 0) + ls.filter((l) => l.problema_id === p.id && l.tipo === "trabajo" && !l.anulada).reduce((b, l) => b + Number(l.horas || 0), 0), 0);
    const nPz = probs.reduce((a, p) => a + ls.filter((l) => l.problema_id === p.id && l.tipo === "pieza" && !l.anulada).reduce((b, l) => b + Number(l.cantidad || 0), 0), 0);
    const html = `<!doctype html><html lang="es"><head><meta charset="utf-8"><title>${esc(g.numero)} · Resumen de garantía</title><style>
      body{font-family:system-ui,sans-serif;color:#0F1B2E;margin:24px;font-size:13px}h1{font-size:20px;margin:0 0 4px}h2{font-size:15px;margin:18px 0 6px}
      .meta{display:grid;grid-template-columns:repeat(2,1fr);gap:4px 20px;margin:10px 0 14px}.meta b{display:inline-block;min-width:130px;color:#5B6B82}
      table{width:100%;border-collapse:collapse;margin:6px 0}th,td{border-bottom:1px solid #E4E9F1;padding:5px 6px;text-align:left}th{font-size:11px;text-transform:uppercase;color:#5B6B82}
      .m{font-family:monospace}.tag{font-size:11px;background:#FEF1E1;color:#B45309;border-radius:5px;padding:1px 6px}.tot{display:flex;gap:30px;background:#F5F7FB;border-radius:8px;padding:10px 14px;margin:10px 0}.tot div{font-size:20px;font-weight:800}.tot span{display:block;font-size:11px;color:#5B6B82;font-weight:600}
      .fotos{display:flex;flex-wrap:wrap;gap:8px}figure{margin:0;width:31%}figure img{width:100%;border-radius:6px;border:1px solid #E4E9F1}figcaption{font-size:11px;color:#5B6B82}
      section{break-inside:avoid}.bar{margin-bottom:12px}@media print{.bar{display:none}}</style></head><body>
      <div class="bar"><button onclick="print()">Imprimir / guardar PDF</button></div>
      <h1>${esc(g.numero)} · Reclamación de garantía · ${esc(empresa || g.fabricante || "")}</h1>
      <div class="meta"><div><b>Nº de gestión</b> <span class="m">${esc((empresa ? numsDe(g, empresa) : numsGestion(g)).join(" · ") || "—")}</span></div><div><b>Entrada</b> ${esc(fFecha(g.fecha_entrada || g.created_at))}</div>
      <div><b>Vehículo</b> ${esc(v.modelo || "")}</div><div><b>Matrícula</b> <span class="m">${esc(v.matricula || "")}</span></div>
      <div><b>Bastidor</b> <span class="m">${esc(v.bastidor || "")}</span></div><div><b>${g.origen === "flota" ? "Flota" : "Cliente"}</b> ${esc(g.origen === "flota" ? v.ac || "" : nombreCli(g.cliente))}</div></div>
      ${g.descripcion && !empresa ? `<p>${esc(g.descripcion)}</p>` : ""}
      <div class="tot"><div>${esc(nH(hSol))} h<span>horas</span></div><div>${esc(nPz)}<span>piezas</span></div><div>${esc(probs.length)}<span>problemas</span></div></div>
      ${probs.map(bloque).join("")}
      ${gen.length ? `<section><h2>Fotos generales</h2><div class="fotos">${gen.map((f) => `<figure><img src="${urls[f.path]}"><figcaption>${esc((ETIQUETAS.find((x) => x[0] === f.etiqueta) || ["", ""])[1])}</figcaption></figure>`).join("")}</div></section>` : ""}
      <p style="color:#8B98AB;font-size:11px;margin-top:20px">AC·LLAR · generado ${esc(fFechaHora(new Date().toISOString()))} · ${empresa ? `solo los problemas de los que responde ${esc(empresa)}` : "no incluye los problemas que no cubre la garantía"}</p></body></html>`;
    const w = window.open("", "_blank");
    if (w) { w.document.open(); w.document.write(html); w.document.close(); }
  }

  // Hoja impresa para el mecánico: los problemas del expediente con casillas para marcar lo hecho, horas, mecánico y piezas usadas
  function hojaTrabajoGarantia(g, problemas, ls, cli) {
    const e = (x) => String(x == null ? "" : x).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
    const v = g.vehiculo || {};
    const quien = (p) => (p.responde === "nosotros" ? "Garantía AC·LLAR" : p.responde === "no_cubre" ? "Taller · se cobra" : p.responde ? "Garantía " + (empresaDe(p, g) || "") : "Sin decidir");
    const pzDe = (p) => ls.filter((l) => l.problema_id === p.id && l.tipo === "pieza" && !l.anulada);
    const box = `<span class="b"></span>`;
    const mecs = [...new Set(problemas.map((p) => p.mecanico).filter(Boolean))];
    const cita = g.cita_at ? new Date(g.cita_at) : null, p2 = (n) => String(n).padStart(2, "0");
    const citaTxt = cita ? `${["dom", "lun", "mar", "mié", "jue", "vie", "sáb"][cita.getDay()]} ${p2(cita.getDate())}/${p2(cita.getMonth() + 1)} · ${p2(cita.getHours())}:${p2(cita.getMinutes())}` : "—";
    const fila = (p, i) => { const pz = pzDe(p);
      return `<tr><td class="n">${i + 1}</td><td><b>${e(p.descripcion || "(sin descripción)")}</b><div class="q">${e(quien(p))}${p.horas ? " · previstas " + e(fmtH(p.horas)) : ""}${p.mecanico ? " · " + e(p.mecanico) : ""}</div>
        ${pz.length ? `<div class="pz">Piezas previstas: ${pz.map((l) => e(`${Number(l.cantidad || 1) !== 1 ? Number(l.cantidad) + " × " : ""}${l.descripcion || ""}${l.referencia ? " (" + l.referencia + ")" : ""}`)).join(" · ")}</div>` : ""}</td>
        <td class="c">${box} Hecho<br>${box} No se pudo</td><td class="h"></td><td class="m"></td><td class="o"></td></tr>`; };
    const html = `<!DOCTYPE html><html lang="es"><head><meta charset="utf-8"><title>Hoja de trabajo ${e(g.numero)}</title><style>
      @page { size: A4; margin: 12mm 10mm; } * { box-sizing: border-box; } body { font-family: Arial, Helvetica, sans-serif; font-size: 11px; color: #111; margin: 0; }
      .cab { display: flex; align-items: flex-end; gap: 14px; border-bottom: 2px solid #111; padding-bottom: 6px; margin-bottom: 6px; } .cab .logo { height: 34px; align-self: center; } .cab > div:nth-of-type(1) { flex: 1; }
      .cab h1 { font-size: 17px; margin: 0; } .dat { font-size: 11px; line-height: 1.5; } .fir { display: flex; gap: 24px; margin: 6px 0 8px; font-size: 11px; } .fir span { flex: 1; border-bottom: 1px solid #555; padding-bottom: 12px; }
      table { width: 100%; border-collapse: collapse; } th, td { border: 1px solid #999; padding: 4px 5px; vertical-align: top; } th { background: #eee; font-size: 9.5px; text-align: left; text-transform: uppercase; }
      tr { break-inside: avoid; } td.n { width: 22px; text-align: center; font-weight: 700; } td.c { width: 78px; font-size: 10px; line-height: 1.9; white-space: nowrap; } td.h { width: 52px; } td.m { width: 70px; } td.o { width: 30%; height: 46px; }
      .q { font-size: 9.5px; color: #444; margin-top: 2px; } .pz { font-size: 9.5px; margin-top: 2px; } .b { display: inline-block; width: 11px; height: 11px; border: 1.3px solid #111; vertical-align: -1px; margin-right: 3px; }
      h2 { font-size: 12px; margin: 12px 0 3px; text-transform: uppercase; letter-spacing: .04em; } .pie { margin-top: 10px; font-size: 9.5px; color: #555; } @media screen { body { padding: 12mm 10mm; } }
    </style></head><body>
      <div class="cab"><img class="logo" src="${e(new URL("logo-acllar-claim.svg", location.href).href)}" alt="AC·LLAR"><div><h1>Hoja de trabajo · ${e(g.numero)}</h1>
        <div class="dat">${e(v.modelo || "")} · Matrícula <b>${e(v.matricula || "—")}</b>${v.bastidor ? " · Bastidor " + e(v.bastidor) : ""}<br>${g.origen === "flota" ? "Flota " + e(v.ac || "") : "Cliente: <b>" + e(cli ? nombreCli(cli) : "—") + "</b>"} · Cita: <b>${e(citaTxt)}</b>${mecs.length ? " · Mecánico: <b>" + e(mecs.join(", ")) + "</b>" : ""}</div></div>
        <div class="dat" style="text-align:right">Impreso el ${e(fFecha(new Date().toISOString()))}<br>${problemas.length} problema${problemas.length > 1 ? "s" : ""}</div></div>
      <div class="fir"><span>Mecánico:</span><span>Fecha:</span><span>Firma:</span></div>
      <div style="font-size:10px;margin-bottom:4px">En cada problema marca si está hecho, apunta las horas que te ha llevado, quién lo hizo y las piezas que has usado (referencia y cantidad). Lo que encuentres de más, apúntalo abajo.</div>
      <table><thead><tr><th>Nº</th><th>Problema</th><th>Estado</th><th>Horas</th><th>Mecánico</th><th>Piezas usadas / observaciones</th></tr></thead><tbody>${problemas.map(fila).join("")}</tbody></table>
      <h2>Otros problemas encontrados</h2><table><tbody>${[1, 2, 3, 4].map(() => `<tr><td class="n"></td><td style="height:28px"></td><td class="h"></td><td class="m"></td><td class="o" style="height:28px"></td></tr>`).join("")}</tbody></table>
      <div class="pie">AC·LLAR · ${e(g.numero)} · al terminar, entrega la hoja al jefe de taller para apuntarlo en el cockpit.</div></body></html>`;
    return html;
  }

  window.AcllarGarantias = GarantiasView;
  window.AcllarGarantias.FichaCliente = FichaCliente;
  window.AcllarGarantias._test = { hojaTrabajoGarantia, EST, totales, aviso, textoEventoG, MSG, partirProblemas, detectarEmpresa, gestionesDe, conNums };
})();
