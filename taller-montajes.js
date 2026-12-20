// taller-montajes.js  ---  TALLER → Expedientes vehículos nuevos
// Un expediente por vehículo vendido: cliente, vehículo (modelo, bastidor), lista de extras a montar,
// quién monta cada extra (colaboración), comprobaciones (mecánico, jefe de taller, comercial) con fecha y
// hora del servidor, limpieza y entrega. Todo cambio queda en la bitácora; nada se borra.
// Tablas: montajes / montaje_extras / montaje_comprobaciones; historial en crm_eventos (montaje_id).
// Factura de venta de BC: la función bc-sync abre o completa el expediente (por bastidor, o matrícula si es de la flota) y carga como extras lo que se cobra.
// Se carga después de taller-crm.js y usa sus piezas (window.AcllarCRM._ui).
(function () {
  if (!window.React || !window.AcllarCRM || !window.AcllarCRM._ui) return;
  const U = window.AcllarCRM._ui;
  const { h, CH, Chip, btn, inp, Lbl, Box, Field, Seg, Drawer, sb, quien, fFecha, fFechaHora, nombreCli, normMat,
    buscarClientes, ResultadoCliente, qSafe, pad, Bitacora, ChipCli, ChipNueva, NombreLink, esNueva, irA, yo, fLarga } = U;
  const { useState, useEffect, useRef } = React;

  const MECANICOS = ["Ali", "Carlos", "Hugo", "Nicolás", "Agente externo"];
  const COMERCIALES = ["Pablo", "Gonzalo", "Sebastián"];
  const EST = {
    senado: { l: "Señado · pendiente de pago", c: "ambar", f: 0 },
    pagado: { l: "Pagado · por montar", c: "azul", f: 1 },
    en_montaje: { l: "En montaje", c: "violeta", f: 1 },
    comp_mecanico: { l: "Comprobación del mecánico", c: "violeta", f: 2 },
    comp_jefe: { l: "Comprobación del jefe de taller", c: "violeta", f: 2 },
    comp_comercial: { l: "Comprobación del comercial", c: "violeta", f: 2 },
    limpieza: { l: "Limpieza interior y exterior", c: "azul", f: 3 },
    listo: { l: "Listo para entregar", c: "verde", f: 4 },
    entregado: { l: "Entregado", c: "gris", f: 5, fin: true },
    cancelado: { l: "Venta cancelada", c: "gris", fin: true },
    preparacion: { l: "En preparación · sin comprador", c: "azul", f: 0, vo: true },
    listo_venta: { l: "Listo para vender", c: "verde", f: 1, vo: true },
  };
  const est = (k) => EST[k] || { l: k || "—", c: "gris" };
  // ---- Vehículos de ocasión (tipo = 'ocasion'): mismo expediente, con preparación previa a la venta
  const esVO = (m) => !!m && m.tipo === "ocasion";
  const FASES_VO = ["Preparación", "Listo para vender", "Vendido", "Montaje", "Comprobaciones", "Limpieza", "Listo", "Entregado"];
  const FASE_VO = { preparacion: 0, listo_venta: 1, senado: 2, pagado: 3, en_montaje: 3, comp_mecanico: 4, comp_jefe: 4, comp_comercial: 4, limpieza: 5, listo: 6, entregado: 7 };
  const EST_VO = { senado: "Vendido · pendiente de pago", pagado: "Pagado · por montar y reparar", en_montaje: "Montaje de extras y reparaciones", cancelado: "Ya no se vende" };
  const estM = (m) => { const e = est(m && m.estado); if (!esVO(m)) return e; return { ...e, l: EST_VO[m.estado] || e.l, f: FASE_VO[m.estado] }; };
  const COLUMNAS_VO = [["preparacion", "En preparación"], ["listo_venta", "Listos para vender"], ["vendido", "Vendidos · montaje"], ["comp", "Comprobaciones"], ["limpieza", "Limpieza"], ["listo", "Listos para entregar"]];
  // Checklist de control de usados: los elementos del formulario de revisión de alquiler, por zonas
  const CHECK_VO = {"Frontal": [["E-CAP", "Capot"], ["E-PAR-D", "Paragolpes delantero"], ["E-PAR-FRO", "Parrilla frontal"], ["E-PBR", "Parabrisas"], ["E-VEN-CAB", "Ventanas cabina"], ["E-PER-TEC", "Perfiles capucha / frontales"], ["E-PIL-CAB", "Pilaretes cabina"], ["E-LUC-D", "Luces delanteras"], ["E-ESP-D", "Espejo retrovisor derecho"], ["E-ESP-I", "Espejo retrovisor izquierdo"], ["E-CAM-RET", "Cámara retrovisor"], ["E-PRU-DD", "Paso de rueda delantero derecho"], ["E-PRU-DI", "Paso de rueda delantero izquierdo"], ["E-BAJ-MOT", "Bajos del motor"]], "Lateral derecho": [["E-FAL-D", "Faldón lateral derecho"], ["E-PUE-D", "Puerta lateral derecha"], ["E-VEN-D", "Ventana lateral derecha"], ["E-GAL-D", "Gálibo derecho"], ["E-CER-AGU", "Cerradura depósito agua"], ["E-NEU-DD", "Neumático delantero derecho"], ["E-LLA-DD", "Llanta delantera derecha"], ["E-NEU-TD", "Neumático trasero derecho"], ["E-LLA-TD", "Llanta trasera derecha"], ["E-PRU-TD", "Paso de rueda trasero derecho"], ["E-FAL-PUE", "Faldón bajo puerta"], ["E-REJ-NEV", "Rejilla exterior nevera/calefacción"], ["E-DEP-AGR", "Aguas grises"], ["E-PLA-D", "Pared lateral derecha"]], "Lateral izquierdo": [["E-FAL-I", "Faldón lateral izquierdo"], ["E-PUE-I", "Puerta lateral izquierda"], ["E-VEN-I", "Ventana lateral izquierda"], ["E-GAL-I", "Gálibo izquierdo"], ["E-CER-GAS", "Cerradura depósito gas"], ["E-NEU-DI", "Neumático delantero izquierdo"], ["E-LLA-DI", "Llanta delantera izquierda"], ["E-NEU-TI", "Neumático trasero izquierdo"], ["E-LLA-TI", "Llanta trasera izquierda"], ["E-PRU-TI", "Paso de rueda trasero izquierdo"], ["E-PLA-I", "Pared lateral izquierda"]], "Superior": [["E-TEC", "Techo"], ["E-SOL", "Placa solar"], ["E-ANT", "Antena"], ["E-CLA", "Claraboya exterior"], ["E-TOL", "Toldo"], ["E-PER-TEC-SUP", "Perfiles techo"], ["E-ANG-D", "Ángulo derecho"], ["E-ANG-I", "Ángulo izquierdo"]], "Trasero": [["E-PAR-T", "Paragolpes trasero"], ["E-PUN-D", "Puntera trasera derecha"], ["E-PUN-I", "Puntera trasera izquierda"], ["E-PIL-D", "Pilar trasero derecho"], ["E-PIL-I", "Pilar trasero izquierdo"], ["E-PUE-MAL", "Puerta maletero"], ["E-PAD-MAL", "Pared maletero"], ["E-CER-MAL", "Cerradura maletero"], ["E-CER-WC", "Cerradura depósito WC"], ["E-LUC-T", "Luces traseras"], ["E-NER-CHA", "Nervios chasis"], ["E-ESC", "Escalón (eléctrico / manual)"], ["E-SUE-MAL", "Suelo fondo interior maletero"]], "Interior": [["I-MES", "Mesa"], ["I-OSC-PAR", "Oscurecedor parabrisas"], ["I-OSC-TEC", "Oscurecedor techo"], ["I-OSC-VEN", "Oscurecedor ventana lateral"], ["I-MOS-PUE", "Mosquitera puerta"], ["I-MOS-VEN", "Mosquitera ventana"], ["I-MOS-CLA", "Mosquitera claraboya"], ["I-LAM-CAM", "Lama de cama"], ["I-COL", "Colchón"], ["I-BOT-CAM", "Botón cama"], ["I-MAD-COM", "Madera bajo asiento comedor"], ["I-MAN-DOR", "Manija puerta dormitorio"], ["I-MAN-BAÑ", "Manija puerta baño"], ["I-MAN-CAS", "Manija puerta casa"], ["I-BOT-CAJ", "Botones/tiradores/bisagras"], ["I-CAJ-COC", "Cajón cocina"], ["I-BAL-NEV", "Balda nevera"], ["I-EST-NEV", "Estantes nevera"], ["I-CAJ-NEV", "Cajón nevera"], ["I-POR-TV", "Portatelevisores"], ["I-GRI-BAÑ", "Grifo baño"], ["I-GRI-DUC", "Grifo ducha"], ["I-GRI-COC", "Grifo cocina"], ["I-ESP-BAÑ", "Espejo baño"], ["I-MAM-BAÑ", "Mampara baño"], ["I-PLA-DUC", "Plato de ducha"], ["I-WC", "WC / inodoro"], ["I-DEP-WC", "Depósito WC (casete)"], ["I-LUZ-COC", "Luz cocina"], ["I-LUM", "Iluminación interior"], ["I-CEN", "Centralita"], ["I-TAB", "Errores del tablero"], ["I-ACE", "Aceite / revisiones pendientes"], ["I-TAP", "Tapicería / asientos cabina"], ["I-SUE", "Suelo / moqueta"], ["I-PAP", "Papelera"], ["I-GUI-CAM", "Guías cama"], ["I-ALF", "Alfombras"], ["I-TPL-ASI", "Tapa plástico bajo asiento"], ["I-COR", "Cortinas"], ["I-BAL-ARM", "Baldas armario"], ["I-EMB-MAD", "Embellecedores de madera"], ["I-CRI-COC", "Cristal cocina / pila"], ["I-FUE", "Fuegos / hornallas"], ["I-SAL", "Salpicadero"], ["I-MUE", "Muebles"]], "Sistemas": [["I-BAT-MOT", "Batería de motor (estado)"], ["I-BAT-CAS", "Batería de vivienda (estado)"], ["S-CAB", "Cableado (corrección)"], ["S-CAR-220", "Nivel de carga enchufado a 220 V"], ["S-CAR-MOT", "Nivel de carga con el motor en marcha"], ["S-CAR-SOL", "Nivel de carga con placas solares"], ["S-REG-SOL", "Regulador solar"], ["S-BOO", "Booster (configurado a litio si procede)"], ["I-INV", "Inversor"], ["I-TV", "Televisión"], ["S-ENC", "Enchufes USB y 220 V"], ["S-CAL", "Calefacción"], ["S-AGU-CAL", "Agua caliente (boiler y bomba de agua)"], ["S-NEV", "Nevera (enfría correctamente)"], ["S-AGR", "Aguas grises (desagua bien, sin fugas)"], ["S-AIR", "Aire acondicionado (si lo tiene)"]]};
  const CHECK_VO_N = Object.values(CHECK_VO).reduce((t, l) => t + l.length, 0);
  const NO_TRABAJA_VO = ["comp_mecanico", "comp_jefe", "comp_comercial", "limpieza", "listo"];
  const FASES = ["Señado", "Montaje", "Comprobaciones", "Limpieza", "Listo", "Entregado"];
  const COLUMNAS = [["senado", "Señados"], ["pagado", "Pagados · por montar"], ["en_montaje", "En montaje"], ["comp", "Comprobaciones"], ["limpieza", "Limpieza"], ["listo", "Listos para entregar"]];
  const COMP_TIPO = { mecanico: "Mecánico", jefe: "Jefe de taller", comercial: "Comercial" };
  // Estado de la pieza de cada extra (valores de la base de datos → lo que se ve). Los extras entran en SIN STOCK.
  // «no_necesita» solo para certificados (oficina), lavadero e incidencias sin pieza.
  const PIEZA = [["por_pedir", "SIN STOCK"], ["pedida", "YA PEDIDO"], ["recibida", "EN STOCK"], ["no_necesita", "—"]];
  const PIEZA_SEL = PIEZA.slice(0, 3);
  const CHECKLIST = [
    "Agua: bomba, depósitos y grifos sin fugas", "Boiler / agua caliente", "Gas: estanqueidad, cocina y horno", "Calefacción",
    "Nevera (12 V / 230 V / gas)", "Batería de servicio y cargador", "Instalación 12 V: luces y panel de control", "Instalación 230 V: enchufes y toma exterior",
    "Placa solar y regulador (si lleva)", "Ventanas, claraboyas y oscurecedores", "Puertas, cofres y cerraduras", "WC químico y aguas grises",
    "Toldo y accesorios exteriores (si lleva)", "Todos los extras montados funcionan"];
  const VUELVE_A_MONTAJE = ["comp_mecanico", "comp_jefe", "comp_comercial", "limpieza", "listo"];
  const CAMPOS = { estado: "Estado", comercial: "Comercial", mecanico: "Mecánico asignado", fecha_entrega: "Entrega comprometida", fecha_senal: "Señal", pagado_at: "Pagado", vehiculo: "Vehículo",
    notas: "Notas", limpieza_interior_at: "Limpieza interior", limpieza_exterior_at: "Limpieza exterior", limpieza_interior_por: "Limpieza interior por", limpieza_exterior_por: "Limpieza exterior por",
    entregado_at: "Entregado", motivo_cierre: "Motivo", montaje_sin_pagar: "Montaje sin pagar", cliente_id: "Cliente", descripcion: "Descripción", cantidad: "Cantidad", pieza: "Pieza", montado_at: "Montado",
    mecanicos: "Montado por", desmontado_at: "Desmontado", desmontado_por: "Desmontado por", horas_montaje: "Horas de montaje",
    factura_bc: "Factura de venta BC", pedido_venta_bc: "Pedido de venta BC", pedido_servicio_bc: "Pedido de servicio (accesorios)", factura_fecha: "Fecha de factura", factura_total: "Total factura", factura_pagada: "Factura pagada",
    de_serie: "De serie", errores_fabrica: "Errores de fábrica", codigo: "Código", bc_linea: "Línea BC" };
  const eur = (n) => (n == null || isNaN(n) ? "—" : Number(n).toLocaleString("es-ES", { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + " €");
  const vehTxt = (v) => { const x = v || {}; return [x.modelo, x.bastidor ? "Bastidor " + normMat(x.bastidor) : null, x.matricula ? normMat(x.matricula) : null].filter(Boolean).join(" · ") || "—"; };
  const hoyISO = () => { const d = new Date(); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
  const diasHasta = (f) => { if (!f) return null; const a = new Date(f + "T00:00:00"), b = new Date(hoyISO() + "T00:00:00"); return Math.round((a - b) / 864e5); };

  // Extras que se cumplimentan en LAVADERO (etapa de limpieza), no en taller: no cuentan para «Montaje terminado».
  // Según la factura vienen con códigos distintos (BLQ0002 / KIT2SALIDA, BLQ0004 / PACK1): se reconocen por el código o por la descripción.
  const LAVADERO = ["BLQ0002", "BLQ0004", "KIT2SALIDA", "PACK1"]; // placas de matrícula + kit emergencia + alfombrilla · calzos + cable de luz + adaptador + bote de químico
  const esLav = (x) => (!!x.codigo && LAVADERO.includes(String(x.codigo).toUpperCase().replace(/\s/g, "")))
    || /PLACAS[\s-]*MATR.*KIT\s*EMERG/i.test(x.descripcion || "") || /CALZOS.*CABLE\s*(DE\s*)?LUZ/i.test(x.descripcion || "");
  // Certificados (gas, homologación…): se hacen en OFICINA antes del montaje, no llevan pieza ni cuentan para el montaje.
  const esOfi = (x) => /^CERT/i.test(String(x.codigo || "").replace(/\s/g, "")) || /^CERTIFICADO\b/i.test(String(x.descripcion || "").trim());
  function progreso(xs) {
    const lav = xs.filter((x) => x.estado === "activo" && esLav(x));
    const act = xs.filter((x) => x.estado === "activo" && x.decision !== "tal_cual" && !esLav(x) && !esOfi(x)), mont = act.filter((x) => x.montado_at);
    const desm = xs.filter((x) => x.estado === "desmontar");
    return { total: act.length, montados: mont.length, desmontar: desm.length, pendientes: act.length - mont.length + desm.length,
      lavTotal: lav.length, lavPend: lav.filter((x) => !x.montado_at).length,
      porPedir: act.filter((x) => !x.montado_at && x.pieza === "por_pedir").length, pedidas: act.filter((x) => !x.montado_at && x.pieza === "pedida").length };
  }
  // Notas de errores que vinieron de fábrica y pueden retrasar el montaje (las ve el comercial; los cambios quedan en el historial).
  // Fotos de los errores de fábrica (bucket privado «montajes», tabla montaje_fotos; quitar = anular, queda en la bitácora).
  function FotosErrores({ T, m }) {
    const [fotos, setFotos] = useState([]); const [urls, setUrls] = useState({}); const [ver, setVer] = useState(null);
    const [trab, setTrab] = useState(false); const [msg, setMsg] = useState(""); const ref = useRef(null); const aviso = useRef("");
    const cargar = async () => {
      if (!sb()) return;
      const { data } = await sb().from("montaje_fotos").select("*").eq("montaje_id", m.id).eq("anulada", false).order("created_at");
      setFotos(data || []);
      const paths = (data || []).map((f) => f.path).filter((x) => !urls[x]); const u = { ...urls };
      if (paths.length) { const r = await sb().storage.from("montajes").createSignedUrls(paths, 3600); (r.data || []).forEach((y) => { if (y.signedUrl) u[y.path] = y.signedUrl; }); }
      setUrls(u);
    };
    useEffect(() => { cargar(); }, [m.id]);
    const subir = async (files) => {
      if (!files || !files.length) return;
      setTrab(true); setMsg(`Subiendo ${files.length} foto${files.length > 1 ? "s" : ""}…`);
      let ok = 0, fallo = "";
      for (const f of Array.from(files)) {
        const blob = U.comprimirFoto ? await U.comprimirFoto(f) : f;
        const path = `${m.id}/${Date.now()}-${Math.random().toString(36).slice(2, 8)}.jpg`;
        const up = await sb().storage.from("montajes").upload(path, blob, { contentType: "image/jpeg", upsert: false });
        if (up.error) { fallo = up.error.message; continue; }
        const ins = await sb().from("montaje_fotos").insert({ montaje_id: m.id, path, etiqueta: "error_fabrica", nombre: f.name || null, anulada: false });
        if (!ins.error) ok++; else fallo = ins.error.message;
      }
      if (ok) await anotar(m, `${ok} foto${ok > 1 ? "s" : ""} de errores de fábrica añadida${ok > 1 ? "s" : ""}`);
      setTrab(false); setMsg((fallo ? "No se pudo subir alguna foto: " + fallo : `${ok} foto${ok > 1 ? "s" : ""} subida${ok > 1 ? "s" : ""}.`) + (aviso.current ? " " + aviso.current : "")); aviso.current = ""; cargar();
    };
    const quitar = async (f) => {
      if (!window.confirm("¿Quitar esta foto? Deja de verse aquí (queda anotado en la bitácora).")) return;
      await sb().from("montaje_fotos").update({ anulada: true }).eq("id", f.id);
      await anotar(m, "Foto de errores de fábrica retirada"); setVer(null); cargar();
    };
    const Zona = U.ZonaFotos || ((p) => p.children);
    return h(Zona, { T, onFiles: subir, disabled: trab, onAviso: (t) => { aviso.current = t; setMsg(t); } },
      h("div", { "data-vn-fotos": String(fotos.length), style: { marginTop: "10px" } },
        fotos.length ? h("div", { style: { display: "flex", flexWrap: "wrap", gap: "8px", marginBottom: "6px" } }, fotos.map((f) => h("button", { key: f.id, "data-vn-foto": f.id, onClick: () => setVer(f), title: "Ver foto",
            style: { border: `1px solid ${T.border}`, borderRadius: "8px", padding: 0, background: T.bg, cursor: "pointer", width: "86px", height: "86px", overflow: "hidden" } },
            urls[f.path] ? h("img", { src: urls[f.path], alt: "Error de fábrica", style: { width: "100%", height: "100%", objectFit: "cover", display: "block" } }) : null))) : null,
        h("div", { style: { display: "flex", gap: "8px", alignItems: "center", flexWrap: "wrap" } },
          h("button", { "data-vn-fotos-add": "1", disabled: trab, onClick: () => ref.current && ref.current.click(), style: btn(T, "s") }, "📷 Añadir fotos"),
          h("span", { style: { fontSize: "12px", color: T.inkSoft } }, "o arrástralas aquí desde el ordenador."),
          h("input", { ref, type: "file", accept: "image/*", multiple: true, "data-vn-fotos-input": "1", style: { display: "none" }, onChange: (e) => { subir(e.target.files); e.target.value = ""; } })),
        msg ? h("div", { style: { marginTop: "6px", fontSize: "12.5px", color: /^No se/.test(msg) ? T.danger : T.ok } }, msg) : null,
        ver && U.VisorFotos ? h(U.VisorFotos, { T, lista: fotos, actual: ver, onCambiar: setVer, onClose: () => setVer(null), urlDe: (f) => urls[f.path],
          pie: (f) => `Error de fábrica · ${fFechaHora(f.created_at)}${f.created_by ? " · " + quien(f.created_by) : ""}`,
          acciones: (f) => [h("a", { key: "o", href: urls[f.path], target: "_blank", rel: "noopener", style: { ...btn(T), textDecoration: "none" } }, "Abrir original"), h("button", { key: "q", onClick: () => quitar(f), style: { ...btn(T), color: T.danger } }, "Quitar foto")] }) : null));
  }

  function ErroresFabrica({ T, m, upd, trab }) {
    const [txt, setTxt] = useState(m.errores_fabrica || "");
    useEffect(() => { setTxt(m.errores_fabrica || ""); }, [m.errores_fabrica]);
    const cambiado = txt.trim() !== String(m.errores_fabrica || "").trim();
    const hay = !!String(m.errores_fabrica || "").trim();
    return h(Box, { T, tone: hay ? "ambar" : null },
      h(Lbl, { T }, "Errores de fábrica (pueden retrasar el montaje)"),
      h("textarea", { "data-vn-errores": "1", "aria-label": "Errores de fábrica", rows: 3, value: txt, onChange: (e) => setTxt(e.target.value),
        placeholder: "p. ej. Ventana trasera rayada de fábrica: Benimar manda otra; falta el cableado del toldo", style: { ...inp(T), resize: "vertical" } }),
      h("div", { style: { display: "flex", justifyContent: "space-between", alignItems: "center", marginTop: "6px", gap: "8px" } },
        h("span", { style: { fontSize: "12px", color: T.inkSoft } }, hay && m.updated_at ? "El comercial lo ve en el expediente y en el tablero." : "Apunta aquí lo que venga mal de fábrica."),
        h("button", { "data-vn-errores-ok": "1", disabled: trab || !cambiado, onClick: () => upd({ errores_fabrica: txt.trim() || null }, "Errores de fábrica guardados."), style: btn(T, cambiado ? "p" : "s") }, "Guardar")),
      h(FotosErrores, { T, m }));
  }

  // Situación de la planificación del montaje con sus bloques del calendario (citas de taller con montaje_id)
  const POR_MONTAR = ["senado", "pagado", "en_montaje", "preparacion"];
  function planInfo(m, bloques) {
    const vivos = (bloques || []).filter((c) => c.montaje_id === m.id && c.tipo === "taller" && c.estado !== "anulada" && c.estado !== "no_presentado");
    const total = m.horas_montaje == null ? null : Number(m.horas_montaje);
    const resH = vivos.reduce((t, c) => t + (Number(c.horas_estimadas) || 0), 0), nec = total || null, res = Math.round(resH * 100) / 100; // en horas
    const ultima = vivos.map((c) => String(c.inicio)).sort().pop();
    const ultK = ultima ? (() => { const d = new Date(ultima); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; })() : null;
    return { porMontar: POR_MONTAR.includes(m.estado), total, nec, res, resH, faltan: nec ? Math.max(0, Math.round((nec - res) * 100) / 100) : null, tarde: !!(ultK && m.fecha_entrega && ultK >= m.fecha_entrega) };
  }
  function avisos(m, xs, bloques) {
    const out = [], p = progreso(xs);
    if (est(m.estado).fin) return out;
    if (bloques) { const pl = planInfo(m, bloques);
      if (pl.porMontar) {
        if (pl.total == null) { if (m.fecha_entrega) out.push({ c: "ambar", t: "⏱ Falta estimar horas" }); }
        else if (pl.faltan > 0) out.push({ c: m.estado === "senado" ? "gris" : "ambar", t: `📅 Faltan ${String(pl.faltan).replace(".", ",")} h por reservar` });
        else out.push({ c: "verde", t: "✓ Montaje planificado" });
        if (pl.tarde) out.push({ c: "rojo", t: "Montaje después de la entrega" });
      } }
    const d = diasHasta(m.fecha_entrega);
    if (d != null && m.estado !== "listo") { if (d < 0) out.push({ c: "rojo", t: `Entrega vencida hace ${-d} d` }); else if (d <= 5) out.push({ c: "ambar", t: d === 0 ? "Se entrega hoy" : `Entrega en ${d} d` }); }
    if (m.montaje_sin_pagar && !m.pagado_at) out.push({ c: "rojo", t: "Montando sin pagar" });
    if (String(m.errores_fabrica || "").trim()) out.push({ c: "ambar", t: "Errores de fábrica" });
    if (esVO(m)) { const rep = xs.filter((x) => x.clase !== "extra" && x.estado === "activo" && x.decision !== "tal_cual" && !x.montado_at).length;
      if (rep) out.push({ c: m.estado === "preparacion" ? "gris" : "ambar", t: `${rep} reparaci${rep > 1 ? "ones" : "ón"} pendiente${rep > 1 ? "s" : ""}` }); }
    if (p.porPedir) out.push({ c: m.estado === "senado" ? "gris" : "ambar", t: `${p.porPedir} sin stock (hay que pedir)` });
    if (p.pedidas && ["pagado", "en_montaje"].includes(m.estado)) out.push({ c: "ambar", t: `${p.pedidas} ya pedid${p.pedidas > 1 ? "as" : "a"}, sin llegar` });
    const nuevos = xs.filter((x) => x.estado === "activo" && !x.montado_at && esNuevo(m, x, xs)).length;
    if (nuevos && m.estado !== "senado") out.push({ c: "violeta", t: `${nuevos} extra${nuevos > 1 ? "s" : ""} añadido${nuevos > 1 ? "s" : ""} después` });
    if (p.desmontar) out.push({ c: "rojo", t: `${p.desmontar} por desmontar` });
    return out;
  }
  // Extra añadido después de abrir el expediente (más de 10 min después), para que no se escape.
  // Los que vienen de la factura de BC se comparan con la primera carga de la factura, no con la apertura del expediente.
  const esNuevo = (m, x, xs) => {
    const desdeBC = x.bc_linea && xs ? xs.filter((y) => y.bc_linea).map((y) => +new Date(y.created_at)) : [];
    const ref = desdeBC.length ? Math.min(...desdeBC) : +new Date(m.created_at);
    return +new Date(x.created_at) - ref > 6e5;
  };
  function textoEventoM(ev) {
    const d = ev.detalle || {};
    if (ev.tipo === "m_creado") return `Expediente ${d.numero} abierto`;
    if (ev.tipo === "m_extra_alta") return `${d.origen === "incidencia" ? "Incidencia añadida" : "Extra añadido"}: “${d.descripcion}”${Number(d.cantidad) > 1 ? " × " + d.cantidad : ""}`;
    if (ev.tipo === "m_comprobacion") return `Comprobación ${COMP_TIPO[d.tipo] ? COMP_TIPO[d.tipo].toLowerCase() : d.tipo}: ${d.resultado === "ok" ? "OK" : "con incidencias"} · hecha por ${d.hecho_por}${d.notas ? " · " + d.notas : ""}`;
    if (ev.texto) return ev.texto;
    const pref = ev.tipo === "m_extra_cambio" ? `Extra “${d.descripcion || ""}”: ` : "";
    const partes = Object.keys(d).filter((k) => !(ev.tipo === "m_extra_cambio" && k === "descripcion")).map((k) => {
      const v = d[k] || {};
      if (k === "estado" && ev.tipo === "m_estado") return `Estado: ${est(v.de).l} → ${est(v.a).l}`;
      if (k === "estado") return { quitado: "quitado de la lista", desmontar: "marcado para desmontar", desmontado: "desmontado", activo: "vuelve a la lista" }[v.a] || `estado ${v.a}`;
      if (k === "montado_at") return v.a ? "montado" : "desmarcado como montado";
      if (k === "mecanicos" || k === "desmontado_por") return `${CAMPOS[k]}: ${(v.a || []).join(", ") || "—"}`;
      if (k === "vehiculo" && U.difVeh) { const t = U.difVeh(v.de, v.a); if (t) return "Vehículo · " + t; }
      if (k === "pieza") return `Pieza: ${(PIEZA.find((p) => p[0] === v.a) || ["", v.a])[1]}`;
      const f = (x) => (x == null || x === "" ? "—" : typeof x === "object" ? vehTxt(x) : /_at$/.test(k) ? fFechaHora(x) : k === "fecha_entrega" || k === "fecha_senal" ? fFecha(x) : String(x));
      return `${CAMPOS[k] || k}: ${f(v.de)} → ${f(v.a)}`;
    });
    return pref + (partes.join(" · ") || "cambio");
  }
  const anotar = (m, texto) => sb().from("crm_eventos").insert({ tipo: "bitacora", detalle: { clase: "nota" }, texto, montaje_id: m.id, cliente_id: m.cliente_id || null });
  const Barra = ({ T, p, que }) => h("div", { title: `${p.montados} de ${p.total} ${que || "extras montados"}`, style: { display: "flex", alignItems: "center", gap: "8px" } },
    h("div", { style: { flex: 1, height: "8px", borderRadius: "5px", background: T.bgAlt || T.bg, border: `1px solid ${T.border}`, overflow: "hidden" } },
      h("div", { style: { width: `${p.total ? Math.round((p.montados / p.total) * 100) : 0}%`, height: "100%", background: p.total && p.montados === p.total ? CH.verde.fg : T.rust } })),
    h("span", { style: { fontSize: "12px", fontWeight: 800, whiteSpace: "nowrap" } }, p.total ? `${p.montados}/${p.total}` : "sin extras"));

  // Prioridad de cada vehículo (la misma tabla que usa el calendario para sugerir trabajos: clave "m:<id>")
  const PRIOS = [["urgente", "Urgente", "#DC2626"], ["alta", "Alta", "#E98300"], ["normal", "Normal", "#64748B"], ["baja", "Baja", "#A3ACB3"]];
  const prioIdx = (p) => Math.max(0, PRIOS.findIndex((x) => x[0] === (p || "normal")));
  // =====================================================================
  function MontajesView({ T, F, tipo = "nuevo" }) {
    const vo = tipo === "ocasion";
    const [lista, setLista] = useState([]); const [extras, setExtras] = useState([]); const [bloques, setBloques] = useState([]); const [checks, setChecks] = useState([]);
    const [cargando, setCargando] = useState(true); const [error, setError] = useState("");
    const [vista, setVista] = useState("curso"); const [txt, setTxt] = useState("");
    const [abierto, setAbierto] = useState(() => { try { const x = localStorage.getItem("acllar_montaje_abrir"); if (x) localStorage.removeItem("acllar_montaje_abrir"); return x || null; } catch (e) { return null; } });
    const [nuevo, setNuevo] = useState(false); const [fichaId, setFichaId] = useState(null);
    const [prios, setPrios] = useState({}); const [menuPrio, setMenuPrio] = useState(null);
    useEffect(() => { if (!menuPrio) return; const f = () => setMenuPrio(null); window.addEventListener("click", f); return () => window.removeEventListener("click", f); }, [menuPrio]);
    useEffect(() => { const f = (e) => { if (!e || e.detail !== (vo ? "ocasion" : "montajes")) return; try { const x = localStorage.getItem("acllar_montaje_abrir"); if (x) { localStorage.removeItem("acllar_montaje_abrir"); setAbierto(x); } } catch (y) {} };
      window.addEventListener("acllar-taller-tab", f); return () => window.removeEventListener("acllar-taller-tab", f); }, []);
    const rol = window.acllarCloud && window.acllarCloud.rol ? window.acllarCloud.rol() : null;
    const sinAcceso = rol && !["admin", "taller", "comercial"].includes(rol);
    const ponePrio = !rol || ["admin", "taller"].includes(rol);
    const prioDeM = (m) => prios["m:" + m.id] || "normal";
    const ponerPrio = async (m, p) => { setMenuPrio(null); const antes = prios["m:" + m.id]; setPrios((x) => ({ ...x, ["m:" + m.id]: p }));
      const { error } = await sb().from("taller_prioridades").upsert({ clave: "m:" + m.id, prioridad: p, updated_at: new Date().toISOString() });
      if (error) { setPrios((x) => ({ ...x, ["m:" + m.id]: antes })); setError("No se pudo guardar la prioridad: " + error.message); }
      else anotar(m, `Prioridad: ${(PRIOS.find((x) => x[0] === p) || ["", p])[1]}.`); };
    const cargar = async () => {
      if (!sb() || sinAcceso) { setCargando(false); return; }
      const [a, b, c, k, pr] = await Promise.all([
        sb().from("montajes").select("*, cliente:crm_clientes(id,nombre,apellidos,telefono,movil,tipo_cliente,bc_no)").eq("archivado", false).order("created_at", { ascending: false }).limit(2000),
        sb().from("montaje_extras").select("id,montaje_id,estado,montado_at,pieza,created_at,bc_linea").limit(20000),
        sb().from("citas").select("id,montaje_id,tipo,estado,inicio,horas_estimadas").not("montaje_id", "is", null).eq("tipo", "taller").limit(5000),
        vo ? sb().from("vo_checklist").select("montaje_id,codigo,resultado").limit(20000) : Promise.resolve({ data: [] }),
        sb().from("taller_prioridades").select("clave,prioridad").like("clave", "m:%"),
      ]);
      if (pr && !pr.error) setPrios(Object.fromEntries((pr.data || []).map((x) => [x.clave, x.prioridad])));
      if (a.error) setError("No se pudieron cargar los expedientes: " + a.error.message); else { setLista(a.data || []); setExtras(b.data || []); setBloques((c && c.data) || []); setChecks((k && k.data) || []); setError(""); }
      setCargando(false);
    };
    useEffect(() => { cargar(); const t = setInterval(cargar, 60000); return () => clearInterval(t); }, []);
    if (sinAcceso) return h("div", { style: { background: T.surface, border: `1px dashed ${T.border}`, borderRadius: "14px", padding: "36px", textAlign: "center", color: T.inkSoft } }, `Tu cuenta no tiene acceso a los expedientes de vehículos ${vo ? "de ocasión" : "nuevos"}.`);
    const q = txt.trim().toLowerCase();
    const filtrados = lista.filter((m) => (m.tipo || "nuevo") === tipo).filter((m) => !q || [m.numero, m.comercial, m.mecanico, vehTxt(m.vehiculo), m.vehiculo && m.vehiculo.bastidor, m.vehiculo && m.vehiculo.flota, m.cliente && nombreCli(m.cliente)].join(" ").toLowerCase().includes(q));
    const ex = (m) => extras.filter((x) => x.montaje_id === m.id);
    const enCurso = filtrados.filter((m) => !est(m.estado).fin);
    const col = (k) => enCurso.filter((m) => (k === "comp" ? m.estado.startsWith("comp_") : k === "vendido" ? ["senado", "pagado", "en_montaje"].includes(m.estado) : m.estado === k)).sort((a, b) => prioIdx(prioDeM(a)) - prioIdx(prioDeM(b)) || String(a.fecha_entrega || "9999").localeCompare(String(b.fecha_entrega || "9999")));
    const Tarjeta = (m) => { const xs = ex(m), av = avisos(m, xs, bloques), pl = planInfo(m, bloques);
      const p = esVO(m) && ["preparacion", "listo_venta"].includes(m.estado) ? progreso(xs.filter((x) => x.clase !== "extra")) : progreso(xs);
      const nChk = esVO(m) ? revisadosVO(checks.filter((c) => c.montaje_id === m.id), xs) : 0;
      return h("div", { key: m.id, "data-vn-card": m.numero, role: "button", tabIndex: 0, className: "acl-tarjeta" + (esNueva(m) ? " acl-es-nueva" : ""), onClick: () => setAbierto(m.id), onKeyDown: (e) => { if (e.key === "Enter") setAbierto(m.id); }, style: { textAlign: "left", cursor: "pointer", background: T.surface, border: `1px solid ${av.some((a) => a.c === "rojo") ? CH.rojo.bd : T.border}`, borderRadius: "12px", padding: "10px 12px", display: "flex", flexDirection: "column", gap: "6px", fontFamily: "inherit", color: T.ink, ...(["urgente", "alta"].includes(prioDeM(m)) ? { borderLeft: `4px solid ${PRIOS[prioIdx(prioDeM(m))][2]}` } : {}) } },
        esNueva(m) ? h("div", null, h(ChipNueva, { x: m, borde: 12 })) : null,
        h("div", { style: { display: "flex", justifyContent: "space-between", gap: "6px", alignItems: "center" } }, h("b", { style: { fontFamily: "'JetBrains Mono', monospace", fontSize: "12px" } }, m.numero, esVO(m) && (m.vehiculo || {}).flota ? " · " + m.vehiculo.flota : ""),
          h("span", { style: { display: "inline-flex", gap: "6px", alignItems: "center" } }, h("span", { style: { fontSize: "12px", color: T.inkSoft } }, m.comercial || ""), (() => { const pk = prioDeM(m), [, pl, pc] = PRIOS[prioIdx(pk)], marcada = pk !== "normal";
            return h("span", { style: { position: "relative" } },
              h("button", { "data-vn-prio": pk, "aria-label": `Prioridad: ${pl}`, title: ponePrio ? `Prioridad: ${pl} (pulsa para cambiarla)` : `Prioridad: ${pl}`, disabled: !ponePrio,
                onClick: (e) => { e.stopPropagation(); setMenuPrio(menuPrio === m.id ? null : m.id); }, onKeyDown: (e) => e.stopPropagation(),
                style: { border: `1px solid ${marcada ? pc : T.border}`, background: marcada ? pc : "transparent", color: marcada ? "#fff" : T.inkFaint, borderRadius: "6px", padding: "1px 6px", fontSize: "11.5px", fontWeight: 800, cursor: ponePrio ? "pointer" : "default", lineHeight: "16px" } },
                "⚑", marcada ? " " + pl : ""),
              menuPrio === m.id ? h("div", { "data-vn-prio-menu": m.numero, onClick: (e) => e.stopPropagation(), style: { position: "absolute", right: 0, top: "22px", zIndex: 20, background: T.surface, border: `1px solid ${T.border}`, borderRadius: "10px", boxShadow: "0 8px 24px rgba(15,27,46,.18)", padding: "6px", display: "flex", flexDirection: "column", gap: "4px", minWidth: "120px" } },
                PRIOS.map(([k, l, c]) => h("button", { key: k, "data-vn-prio-set": k, onClick: () => ponerPrio(m, k), style: { display: "flex", alignItems: "center", gap: "6px", border: "none", background: k === pk ? T.bg : "transparent", borderRadius: "6px", padding: "5px 8px", cursor: "pointer", fontSize: "12.5px", fontWeight: k === pk ? 800 : 600, color: T.ink, textAlign: "left" } },
                  h("span", { style: { color: c, fontSize: "14px" } }, "⚑"), l))) : null); })())),
        h("div", { style: { fontWeight: 800, fontSize: "14px" } }, (m.vehiculo || {}).modelo || "—"),
        h("div", { style: { fontSize: "12.5px", color: T.inkSoft } }, m.cliente ? h(NombreLink, { c: m.cliente, onCliente: setFichaId }) : esVO(m) ? ((m.vehiculo || {}).matricula || "—") : "—", (m.vehiculo || {}).bastidor ? h("span", { style: { fontFamily: "'JetBrains Mono', monospace" } }, " · …" + normMat(m.vehiculo.bastidor).slice(-6)) : null),
        m.estado === "en_montaje" || m.estado === "pagado" || p.total ? h(Barra, { T, p, que: esVO(m) && ["preparacion", "listo_venta"].includes(m.estado) ? "reparaciones hechas" : null }) : null,
        esVO(m) && ["preparacion", "listo_venta"].includes(m.estado) ? h("div", { "data-vo-card-check": `${nChk}/${CHECK_VO_N}`, style: { fontSize: "12px", color: nChk >= CHECK_VO_N ? CH.verde.fg : T.inkSoft } }, `Checklist ${nChk}/${CHECK_VO_N}`, m.km ? ` · ${Number(m.km).toLocaleString("es-ES")} km` : "") : null,
        h("div", { style: { fontSize: "12px", color: T.inkSoft } }, m.fecha_entrega ? `Entrega ${fFecha(m.fecha_entrega)}` : esVO(m) && !m.cliente_id ? "Sin comprador" : "Sin fecha de entrega", m.mecanico ? ` · ${m.mecanico}` : "",
          pl.porMontar && pl.nec ? h("span", { "data-vn-card-huecos": `${pl.res}/${pl.nec}` }, ` · Reservado ${String(pl.res).replace(".", ",")}/${String(pl.nec).replace(".", ",")} h`) : !pl.porMontar && pl.total ? ` · ${String(pl.total).replace(".", ",")} h de montaje` : ""),
        av.length ? h("div", { style: { display: "flex", flexWrap: "wrap", gap: "4px" } }, av.map((a, i) => h(Chip, { key: i, c: a.c }, a.t))) : null); };
    const th = { fontSize: "11px", letterSpacing: ".08em", textTransform: "uppercase", color: T.inkSoft, fontWeight: 700, padding: "10px 12px", textAlign: "left", borderBottom: `1.5px solid ${T.border}` };
    const td = { padding: "10px 12px", borderBottom: `1px solid ${T.border}`, fontSize: "13.5px", verticalAlign: "top" };
    const cerrados = filtrados.filter((m) => m.estado === (vista === "entregados" ? "entregado" : "cancelado"));
    return h("div", { "data-montajes": "1", style: { fontFamily: F.body, color: T.ink, display: "flex", flexDirection: "column", gap: "16px" } },
      h("div", { style: { display: "flex", flexWrap: "wrap", gap: "12px", alignItems: "center" } },
        h("input", { type: "search", value: txt, onChange: (e) => setTxt(e.target.value), "aria-label": "Buscar expediente", placeholder: "Buscar por nº, modelo, bastidor, cliente, comercial o mecánico", style: { ...inp(T), flex: "1 1 420px", height: "46px", borderRadius: "12px" } }),
        vo ? h("button", { "data-vo-nuevo": "1", onClick: () => setNuevo(true), style: { ...btn(T, "s"), height: "46px", padding: "0 18px" } }, "+ Vehículo de ocasión a mano")
          : h("button", { "data-vn-nuevo": "1", onClick: () => setNuevo(true), style: { ...btn(T, "p"), height: "46px", padding: "0 20px", fontSize: "15px" } }, "+ Nuevo vehículo vendido")),
      vo ? h("div", { style: { fontSize: "12.5px", color: T.inkSoft } }, "Se abren solos cuando en HQ el vehículo tiene un bloqueo con «VENTA» (p. ej. «PREPARACION PARA LA VENTA»), con los daños que trajo de alquiler sin reparar. Se revisa cada hora.") : null,
      h(Seg, { T, opts: [["curso", `En curso (${filtrados.filter((m) => !est(m.estado).fin).length})`], ["entregados", "Entregados"], ["cancelados", vo ? "Ya no se venden" : "Cancelados"]], value: vista, onChange: setVista }),
      error ? h("div", { style: { color: T.danger, fontSize: "13px" } }, error) : null,
      cargando ? h("div", { style: { color: T.inkFaint, fontSize: "13px" } }, "Cargando…")
        : vista === "curso" ? h("div", { style: { display: "grid", gridTemplateColumns: "repeat(6, minmax(190px, 1fr))", gap: "10px", overflowX: "auto", alignItems: "start" } },
          (vo ? COLUMNAS_VO : COLUMNAS).map(([k, l]) => { const xs = col(k); return h("div", { key: k, "data-vn-col": k, style: { background: T.bg, border: `1px solid ${T.border}`, borderRadius: "14px", padding: "10px", display: "flex", flexDirection: "column", gap: "8px", minHeight: "120px" } },
            h("div", { style: { fontSize: "11.5px", letterSpacing: ".06em", textTransform: "uppercase", fontWeight: 800, color: T.inkSoft, display: "flex", justifyContent: "space-between" } }, l, h("span", null, xs.length)),
            xs.map(Tarjeta)); }))
        : !cerrados.length ? h("div", { style: { background: T.surface, border: `1px solid ${T.border}`, borderRadius: "14px", padding: "28px", textAlign: "center", color: T.inkSoft } }, vista === "entregados" ? "Todavía no hay vehículos entregados." : vo ? "Ninguno." : "No hay ventas canceladas.")
        : h("div", { style: { background: T.surface, border: `1px solid ${T.border}`, borderRadius: "14px", overflowX: "auto" } }, h("table", { style: { width: "100%", borderCollapse: "collapse", minWidth: "800px" } },
          h("thead", null, h("tr", null, ["Nº", "Vehículo", "Cliente", "Comercial", vista === "entregados" ? "Entregado" : "Motivo"].map((x) => h("th", { key: x, style: th }, x)))),
          h("tbody", null, cerrados.map((m) => h("tr", { key: m.id, className: "acl-fila", onClick: () => setAbierto(m.id), style: { cursor: "pointer" } },
            h("td", { style: { ...td, fontFamily: "'JetBrains Mono', monospace", fontWeight: 700 } }, m.numero), h("td", { style: td }, vehTxt(m.vehiculo)), h("td", { style: td }, m.cliente ? h(NombreLink, { c: m.cliente, onCliente: setFichaId }) : "—"),
            h("td", { style: td }, m.comercial || "—"), h("td", { style: td }, vista === "entregados" ? fFecha(m.entregado_at) : m.motivo_cierre || "—")))))),
      nuevo ? h(vo ? NuevoVO : NuevoVN, { T, F, onClose: () => setNuevo(false), onCreated: (m) => { setNuevo(false); cargar(); setAbierto(m.id); } }) : null,
      abierto ? h(Expediente, { T, F, id: abierto, onClose: () => { setAbierto(null); cargar(); }, onChanged: cargar }) : null,
      fichaId && window.AcllarGarantias && window.AcllarGarantias.FichaCliente ? h(window.AcllarGarantias.FichaCliente, { T, F, id: fichaId, onClose: () => setFichaId(null), onChanged: cargar }) : null);
  }

  // ---------- alta ----------
  function NuevoVN({ T, F, onClose, onCreated }) {
    const [q, setQ] = useState(""); const [res, setRes] = useState([]); const [sel, setSel] = useState(null); const [nuevoCli, setNuevoCli] = useState(false);
    const [cli, setCli] = useState({ nombre: "", apellidos: "", telefono: "", email: "", nif: "", direccion: "", cp: "", ciudad: "", provincia: "" });
    const yoN = yo();
    const [d, setD] = useState({ modelo: "", bastidor: "", matricula: "", comercial: COMERCIALES.includes(yoN) ? yoN : "", fecha_senal: hoyISO(), fecha_entrega: "", extras: "" });
    const [err, setErr] = useState(""); const [guardando, setGuardando] = useState(false);
    const [fv, setFv] = useState(""); const [fvMsg, setFvMsg] = useState(""); const [fvTrab, setFvTrab] = useState(false);
    const desdeFactura = async () => {
      setFvTrab(true); setFvMsg("Leyendo la factura en BC…");
      const { data, error } = await sb().functions.invoke("bc-factura-venta", { body: { factura: fv } });
      let x = data; if (error) { try { x = error.context && (await error.context.json()); } catch (e) {} if (!x) x = { error: error.message }; }
      setFvTrab(false);
      if (!x || x.error || !x.ok || !x.montaje) { setFvMsg((x && x.error) || "No se pudo abrir el expediente desde la factura."); return; }
      onCreated({ id: x.montaje.id });
    };
    const t = useRef(null); const I = inp(T);
    useEffect(() => { clearTimeout(t.current); if (sel || qSafe(q).length < 2) { setRes([]); return; } t.current = setTimeout(async () => { try { setRes(await buscarClientes(q)); } catch (e) {} }, 300); }, [q, sel]);
    const setC = (k) => (e) => setCli((x) => ({ ...x, [k]: e.target.value }));
    const setDd = (k) => (e) => setD((x) => ({ ...x, [k]: e.target.value }));
    const guardar = async () => {
      setErr("");
      if (!sel && !(nuevoCli && cli.nombre.trim())) { setErr("Elige el cliente o rellena sus datos."); return; }
      if (!d.modelo.trim()) { setErr("Indica el modelo del vehículo."); return; }
      if (!d.comercial) { setErr("Indica el comercial."); return; }
      setGuardando(true);
      try {
        let clienteId;
        if (sel && sel.tipo === "crm") { clienteId = sel.c.id; if (!sel.c.tipo_cliente) await sb().from("crm_clientes").update({ tipo_cliente: "propio" }).eq("id", clienteId); }
        else if (sel && sel.tipo === "bc") {
          const ex = await sb().from("crm_clientes").select("id").eq("bc_no", sel.bc.no).maybeSingle();
          if (ex.data) clienteId = ex.data.id;
          else { const b = sel.bc; const ins = await sb().from("crm_clientes").insert({ bc_no: b.no, nombre: b.nombre || "(sin nombre)", telefono: b.telefono, movil: b.movil || null, email: b.email, direccion: b.direccion, cp: b.cp, ciudad: b.ciudad, provincia: b.provincia, nif: b.nif, tipo_cliente: "propio" }).select("id").single(); if (ins.error) throw ins.error; clienteId = ins.data.id; }
        } else {
          const ins = await sb().from("crm_clientes").insert({ ...Object.fromEntries(Object.entries(cli).map(([k, v]) => [k, String(v).trim() || null])), tipo_cliente: "propio",
            vehiculos: [{ modelo: d.modelo.trim(), matricula: normMat(d.matricula), bastidor: normMat(d.bastidor) }] }).select("id").single();
          if (ins.error) throw ins.error; clienteId = ins.data.id;
        }
        const m = await sb().from("montajes").insert({ cliente_id: clienteId, vehiculo: { modelo: d.modelo.trim(), bastidor: normMat(d.bastidor), matricula: normMat(d.matricula) }, comercial: d.comercial,
          fecha_senal: d.fecha_senal || null, fecha_entrega: d.fecha_entrega || null }).select("*").single();
        if (m.error) throw m.error;
        const lineas = d.extras.split("\n").map((x) => x.trim()).filter(Boolean);
        if (lineas.length) { const r = await sb().from("montaje_extras").insert(lineas.map((x, i) => ({ montaje_id: m.data.id, descripcion: x, orden: i, pieza: esOfi({ descripcion: x }) || esLav({ descripcion: x }) ? "no_necesita" : "por_pedir" }))); if (r.error) throw r.error; }
        onCreated(m.data);
      } catch (e) { setErr("No se pudo crear: " + (e.message || e)); setGuardando(false); }
    };
    const fila = (k, l, extra) => h(Field, { T, label: l, ...(extra || {}) }, h("input", { value: cli[k], onChange: setC(k), "aria-label": l, style: I }));
    return h("div", { role: "dialog", "aria-label": "Nuevo vehículo vendido", style: { position: "fixed", inset: 0, zIndex: 1250, display: "flex", alignItems: "flex-start", justifyContent: "center", overflowY: "auto", padding: "30px 12px" } },
      h("div", { onClick: onClose, style: { position: "fixed", inset: 0, background: "rgba(15,27,46,.35)" } }),
      h("div", { style: { position: "relative", width: "min(720px, 100%)", background: T.surface, borderRadius: "16px", border: `1px solid ${T.border}`, padding: "22px", display: "flex", flexDirection: "column", gap: "14px", fontFamily: F.body, color: T.ink } },
        h("div", { style: { display: "flex", justifyContent: "space-between", alignItems: "center" } }, h("div", { style: { fontFamily: F.display, fontSize: "22px", fontWeight: 800 } }, "Nuevo vehículo vendido"), h("button", { onClick: onClose, "aria-label": "Cerrar", style: { border: "none", background: "transparent", cursor: "pointer", fontSize: "22px", color: T.inkSoft } }, "×")),
        h("div", { "data-vn-desde-fv": "1", style: { background: CH.azul.bg, border: `1px solid ${CH.azul.bd}`, borderRadius: "12px", padding: "12px", display: "flex", flexDirection: "column", gap: "8px" } },
          h("div", { style: { fontWeight: 800, fontSize: "14px" } }, "¿Ya está facturado en BC? Ábrelo desde la factura de venta"),
          h("div", { style: { fontSize: "12.5px", color: T.inkSoft } }, "Toma de la factura el cliente, el modelo, el bastidor o la matrícula y los extras (sin los gastos de gestoría). Las facturas desde la FV26-0505 se cargan solas."),
          h("div", { style: { display: "flex", gap: "8px", alignItems: "center", flexWrap: "wrap" } },
            h("input", { "aria-label": "Nº de factura de venta", value: fv, onChange: (e) => setFv(e.target.value), onKeyDown: (e) => { if (e.key === "Enter" && fv.trim()) desdeFactura(); }, placeholder: "FV26-0498", style: { ...I, width: "170px", fontFamily: "'JetBrains Mono', monospace" } }),
            h("button", { "data-vn-fv-ok": "1", disabled: fvTrab || !fv.trim(), onClick: desdeFactura, style: btn(T, "p") }, fvTrab ? "Cargando…" : "Abrir expediente desde la factura")),
          fvMsg ? h("div", { style: { fontSize: "12.5px", color: /^Leyendo/.test(fvMsg) ? T.inkSoft : T.danger } }, fvMsg) : null),
        h("div", { style: { fontSize: "12.5px", color: T.inkSoft, textAlign: "center" } }, "— o, si aún no hay factura, rellénalo a mano —"),
        h(Lbl, { T }, "Cliente"),
        sel ? h("div", { style: { display: "flex", justifyContent: "space-between", alignItems: "center", background: T.bg, borderRadius: "10px", padding: "10px 12px" } }, h("b", null, sel.tipo === "crm" ? nombreCli(sel.c) : sel.bc.nombre), h("button", { onClick: () => setSel(null), style: btn(T, "s") }, "Cambiar"))
          : nuevoCli ? h("div", { style: { display: "grid", gridTemplateColumns: "1fr 1fr", gap: "8px" } }, fila("nombre", "Nombre"), fila("apellidos", "Apellidos"), fila("telefono", "Teléfono"), fila("email", "Email"), fila("nif", "NIF"), fila("direccion", "Dirección"), fila("cp", "CP"), fila("ciudad", "Población"), fila("provincia", "Provincia"),
            h("button", { onClick: () => setNuevoCli(false), style: { ...btn(T, "s"), alignSelf: "end" } }, "Buscar uno existente"))
          : h(React.Fragment, null, h("input", { type: "search", value: q, onChange: (e) => setQ(e.target.value), "aria-label": "Buscar cliente", placeholder: "Nombre, teléfono, email, NIF o matrícula (busca en el CRM y en BC)", style: I }),
            res.length ? h("div", { style: { border: `1px solid ${T.border}`, borderRadius: "10px", overflow: "hidden" } }, res.map((r) => h(ResultadoCliente, { key: r.k, T, r, cta: "Usar", onPick: setSel }))) : null,
            h("button", { "data-vn-cli-nuevo": "1", onClick: () => setNuevoCli(true), style: { ...btn(T, "s"), alignSelf: "flex-start" } }, "+ Cliente nuevo")),
        h(Lbl, { T }, "Vehículo"),
        h("div", { style: { display: "grid", gridTemplateColumns: "1.4fr 1.4fr 1fr", gap: "8px" } },
          h(Field, { T, label: "Modelo" }, h("input", { value: d.modelo, onChange: setDd("modelo"), "aria-label": "Modelo", placeholder: "p. ej. Benimar Tessoro 487", style: I })),
          h(Field, { T, label: "Bastidor" }, h("input", { value: d.bastidor, onChange: setDd("bastidor"), "aria-label": "Bastidor", style: { ...I, fontFamily: "'JetBrains Mono', monospace" } })),
          h(Field, { T, label: "Matrícula (si la tiene)" }, h("input", { value: d.matricula, onChange: setDd("matricula"), "aria-label": "Matrícula", style: I }))),
        h("div", { style: { display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: "8px" } },
          h(Field, { T, label: "Comercial" }, h("select", { value: d.comercial, onChange: setDd("comercial"), "aria-label": "Comercial", style: I }, h("option", { value: "" }, "—"), COMERCIALES.map((c) => h("option", { key: c, value: c }, c)))),
          h(Field, { T, label: "Fecha de la señal" }, h("input", { type: "date", value: d.fecha_senal, onChange: setDd("fecha_senal"), style: I })),
          h(Field, { T, label: "Entrega comprometida" }, h("input", { type: "date", value: d.fecha_entrega, onChange: setDd("fecha_entrega"), "aria-label": "Entrega comprometida", style: I }))),
        h(Field, { T, label: "Extras a montar (uno por línea; se pueden añadir o quitar después)" }, h("textarea", { rows: 5, value: d.extras, onChange: setDd("extras"), "aria-label": "Extras", placeholder: "Toldo Fiamma F45 4 m\nPlaca solar 150 W\nAntena TV", style: { ...I, resize: "vertical" } })),
        err ? h("div", { style: { color: T.danger, fontSize: "13px" } }, err) : null,
        h("div", { style: { display: "flex", justifyContent: "flex-end", gap: "10px" } }, h("button", { onClick: onClose, style: btn(T) }, "Cancelar"), h("button", { "data-vn-crear": "1", onClick: guardar, disabled: guardando, style: btn(T, "p") }, guardando ? "Creando…" : "Abrir expediente"))));
  }

  // =====================================================================
  // ---------- VEHÍCULOS DE OCASIÓN: alta a mano, venta, checklist de control y reparaciones ----------
  function NuevoVO({ T, F, onClose, onCreated }) {
    const [mat, setMat] = useState(""); const [err, setErr] = useState(""); const [trab, setTrab] = useState(false); const I = inp(T);
    const crear = async () => { setErr(""); setTrab(true);
      const { data, error } = await sb().rpc("vo_abrir", { p_matricula: mat });
      setTrab(false); if (error || !data) { setErr("No se pudo abrir: " + ((error && error.message) || "sin respuesta")); return; } onCreated({ id: data }); };
    return h("div", { role: "dialog", "aria-label": "Vehículo de ocasión a mano", style: { position: "fixed", inset: 0, zIndex: 1250, display: "flex", alignItems: "flex-start", justifyContent: "center", padding: "60px 12px" } },
      h("div", { onClick: onClose, style: { position: "fixed", inset: 0, background: "rgba(15,27,46,.35)" } }),
      h("div", { style: { position: "relative", width: "min(520px, 100%)", background: T.surface, borderRadius: "16px", border: `1px solid ${T.border}`, padding: "22px", display: "flex", flexDirection: "column", gap: "12px", fontFamily: F.body, color: T.ink } },
        h("div", { style: { fontFamily: F.display, fontSize: "20px", fontWeight: 800 } }, "Vehículo de ocasión a mano"),
        h("div", { style: { fontSize: "13px", color: T.inkSoft } }, "Normalmente se abren solos desde HQ. A mano: escribe la matrícula; si es de la flota, se toman el modelo, el bastidor, los km y los daños sin reparar de alquiler."),
        h("input", { "aria-label": "Matrícula", value: mat, onChange: (e) => setMat(e.target.value), onKeyDown: (e) => { if (e.key === "Enter" && mat.trim()) crear(); }, placeholder: "p. ej. 7958MRD", style: { ...I, fontFamily: "'JetBrains Mono', monospace" } }),
        err ? h("div", { style: { color: T.danger, fontSize: "13px" } }, err) : null,
        h("div", { style: { display: "flex", justifyContent: "flex-end", gap: "10px" } }, h("button", { onClick: onClose, style: btn(T) }, "Cancelar"),
          h("button", { "data-vo-crear": "1", disabled: trab || !mat.trim(), onClick: crear, style: btn(T, "p") }, trab ? "Abriendo…" : "Abrir expediente"))));
  }

  // Vendido: cliente, comercial, fechas y accesorios que pide el comprador
  function VendidoVO({ T, m, onDone, onCancel }) {
    const I = inp(T); const yoN = yo();
    const [q, setQ] = useState(""); const [res, setRes] = useState([]); const [sel, setSel] = useState(null); const [nuevoCli, setNuevoCli] = useState(false);
    const [cli, setCli] = useState({ nombre: "", apellidos: "", telefono: "", email: "", nif: "" });
    const [d, setD] = useState({ comercial: COMERCIALES.includes(yoN) ? yoN : "", fecha_senal: hoyISO(), fecha_entrega: m.fecha_entrega || "", extras: "" });
    const [err, setErr] = useState(""); const [trab, setTrab] = useState(false); const t = useRef(null);
    useEffect(() => { clearTimeout(t.current); if (sel || qSafe(q).length < 2) { setRes([]); return; } t.current = setTimeout(async () => { try { setRes(await buscarClientes(q)); } catch (e) {} }, 300); }, [q, sel]);
    const v = m.vehiculo || {};
    const guardar = async () => {
      setErr("");
      if (!sel && !(nuevoCli && cli.nombre.trim())) { setErr("Elige el comprador o rellena sus datos."); return; }
      if (!d.comercial) { setErr("Indica el comercial."); return; }
      setTrab(true);
      try {
        const vehCli = { modelo: v.modelo || "", matricula: v.matricula || "", bastidor: v.bastidor || "" };
        let clienteId;
        if (sel && sel.tipo === "crm") clienteId = sel.c.id;
        else if (sel && sel.tipo === "bc") {
          const ex = await sb().from("crm_clientes").select("id").eq("bc_no", sel.bc.no).maybeSingle();
          if (ex.data) clienteId = ex.data.id;
          else { const b = sel.bc; const ins = await sb().from("crm_clientes").insert({ bc_no: b.no, nombre: b.nombre || "(sin nombre)", telefono: b.telefono, movil: b.movil || null, email: b.email, direccion: b.direccion, cp: b.cp, ciudad: b.ciudad, provincia: b.provincia, nif: b.nif, tipo_cliente: "propio" }).select("id").single(); if (ins.error) throw ins.error; clienteId = ins.data.id; }
        } else {
          const ins = await sb().from("crm_clientes").insert({ ...Object.fromEntries(Object.entries(cli).map(([k, x]) => [k, String(x).trim() || null])), tipo_cliente: "propio", vehiculos: [vehCli] }).select("id").single();
          if (ins.error) throw ins.error; clienteId = ins.data.id;
        }
        if (sel) { const c = await sb().from("crm_clientes").select("vehiculos,tipo_cliente").eq("id", clienteId).maybeSingle(); const vs = (c.data && Array.isArray(c.data.vehiculos)) ? c.data.vehiculos : [];
          const patch = {}; if (!vs.some((x) => normMat(x.matricula || "") === normMat(vehCli.matricula) && vehCli.matricula)) patch.vehiculos = [...vs, vehCli]; if (c.data && !c.data.tipo_cliente) patch.tipo_cliente = "propio";
          if (Object.keys(patch).length) await sb().from("crm_clientes").update(patch).eq("id", clienteId); }
        const u = await sb().from("montajes").update({ cliente_id: clienteId, comercial: d.comercial, fecha_senal: d.fecha_senal || null, fecha_entrega: d.fecha_entrega || null, estado: "senado" }).eq("id", m.id);
        if (u.error) throw u.error;
        const lineas = d.extras.split("\n").map((x) => x.trim()).filter(Boolean);
        if (lineas.length) { const r = await sb().from("montaje_extras").insert(lineas.map((x, i) => ({ montaje_id: m.id, descripcion: x, clase: "extra", orden: 1000 + i, pieza: esOfi({ descripcion: x }) || esLav({ descripcion: x }) ? "no_necesita" : "por_pedir" }))); if (r.error) throw r.error; }
        await anotar({ ...m, cliente_id: clienteId }, `Vendido${lineas.length ? ` con ${lineas.length} accesorio${lineas.length > 1 ? "s" : ""}` : ""} · comercial ${d.comercial}${d.fecha_entrega ? " · entrega " + fFecha(d.fecha_entrega) : ""}.`);
        onDone();
      } catch (e) { setErr("No se pudo guardar: " + (e.message || e)); setTrab(false); }
    };
    const fila = (k, l) => h(Field, { T, label: l }, h("input", { value: cli[k], onChange: (e) => setCli((x) => ({ ...x, [k]: e.target.value })), "aria-label": l, style: I }));
    return h("div", { "data-vo-vendido": "1", style: { display: "flex", flexDirection: "column", gap: "10px", background: T.bg, padding: "12px", borderRadius: "10px" } },
      h(Lbl, { T }, "Comprador"),
      sel ? h("div", { style: { display: "flex", justifyContent: "space-between", alignItems: "center", background: T.surface, borderRadius: "10px", padding: "8px 12px" } }, h("b", null, sel.tipo === "crm" ? nombreCli(sel.c) : sel.bc.nombre), h("button", { onClick: () => setSel(null), style: btn(T, "s") }, "Cambiar"))
        : nuevoCli ? h("div", { style: { display: "grid", gridTemplateColumns: "1fr 1fr", gap: "8px" } }, fila("nombre", "Nombre"), fila("apellidos", "Apellidos"), fila("telefono", "Teléfono"), fila("email", "Email"), fila("nif", "NIF"),
            h("button", { onClick: () => setNuevoCli(false), style: { ...btn(T, "s"), alignSelf: "end" } }, "Buscar uno existente"))
        : h(React.Fragment, null, h("input", { type: "search", value: q, onChange: (e) => setQ(e.target.value), "aria-label": "Buscar comprador", placeholder: "Nombre, teléfono, email o NIF (CRM y BC)", style: I }),
            res.length ? h("div", { style: { border: `1px solid ${T.border}`, borderRadius: "10px", overflow: "hidden", background: T.surface } }, res.map((r) => h(ResultadoCliente, { key: r.k, T, r, cta: "Usar", onPick: setSel }))) : null,
            h("button", { "data-vo-cli-nuevo": "1", onClick: () => setNuevoCli(true), style: { ...btn(T, "s"), alignSelf: "flex-start" } }, "+ Cliente nuevo")),
      h("div", { style: { display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: "8px" } },
        h(Field, { T, label: "Comercial" }, h("select", { value: d.comercial, onChange: (e) => setD((x) => ({ ...x, comercial: e.target.value })), "aria-label": "Comercial", style: I }, h("option", { value: "" }, "—"), COMERCIALES.map((c) => h("option", { key: c, value: c }, c)))),
        h(Field, { T, label: "Fecha de la señal" }, h("input", { type: "date", value: d.fecha_senal, onChange: (e) => setD((x) => ({ ...x, fecha_senal: e.target.value })), style: I })),
        h(Field, { T, label: "Entrega comprometida" }, h("input", { type: "date", value: d.fecha_entrega, onChange: (e) => setD((x) => ({ ...x, fecha_entrega: e.target.value })), "aria-label": "Entrega comprometida", style: I }))),
      h(Field, { T, label: "Accesorios que pide el comprador (uno por línea; también llegan solos de la factura de BC)" }, h("textarea", { rows: 3, value: d.extras, onChange: (e) => setD((x) => ({ ...x, extras: e.target.value })), "aria-label": "Accesorios del comprador", placeholder: "Toldo Fiamma F45\nPlaca solar 150 W", style: { ...I, resize: "vertical" } })),
      err ? h("div", { style: { color: T.danger, fontSize: "13px" } }, err) : null,
      h("div", { style: { display: "flex", gap: "8px" } }, h("button", { "data-vo-vendido-ok": "1", disabled: trab, onClick: guardar, style: btn(T, "p") }, trab ? "Guardando…" : "Marcar como vendido"), h("button", { onClick: onCancel, style: btn(T) }, "Cancelar")));
  }

  // ---- VO · una sola sección «Revisión y reparaciones»: el formulario de revisión por zonas, y debajo de cada
  // elemento los daños que tiene (los de alquiler y los que se encuentren). Lo que no es de ningún elemento va a «Otros».
  const CODIGOS_VO = {}; Object.entries(CHECK_VO).forEach(([z, l]) => l.forEach(([c, n]) => { CODIGOS_VO[c] = { zona: z, nombre: n }; }));
  const normTxt = (s) => String(s || "").toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/\s+/g, " ").trim();
  const NOMBRE_A_COD = {}; Object.entries(CODIGOS_VO).forEach(([c, v]) => { const k = normTxt(v.nombre); if (!NOMBRE_A_COD[k]) NOMBRE_A_COD[k] = c; });
  // nombres antiguos (formulario de alquiler) de elementos que se han renombrado
  [["Batería de motor", "I-BAT-MOT"], ["Batería de casa", "I-BAT-CAS"], ["Televisor", "I-TV"]].forEach(([n, c]) => { NOMBRE_A_COD[normTxt(n)] = NOMBRE_A_COD[normTxt(n)] || c; });
  const codTrabajo = (x) => (x.codigo && CODIGOS_VO[x.codigo] ? x.codigo : NOMBRE_A_COD[normTxt(x.zona)] || null);
  const vivoT = (x) => x.clase !== "extra" && (x.estado === "activo" || x.estado === "desmontar");
  // Qué daño tiene exactamente (lo que se apuntó en alquiler): tipo, gravedad, cuándo, cómo se repara, piezas
  const REPARA_VO = { propio: "en el taller", "in-situ": "in situ", externo: "en taller externo" };
  const tipoDano = (x) => (x.detalle && x.detalle.tipo) || String(x.descripcion || "").split(" — ").slice(1).join(" — ") || x.descripcion;
  const detalleDano = (x) => { const d = x.detalle || {}; return [x.gravedad ? String(x.gravedad).toLowerCase() : null, d.ubicacion, d.notas, d.detectado ? "detectado el " + fFecha(String(d.detectado).slice(0, 10)) : null,
    d.reparacion ? "reparación " + (REPARA_VO[d.reparacion] || d.reparacion) : null, d.horas ? d.horas + " h" : null].filter(Boolean).join(" · "); };
  const piezasDano = (x) => ((x.detalle && x.detalle.piezas) || []).filter((q) => q.codigo || q.descripcion).map((q) => `${q.descripcion || ""}${q.codigo ? ` (${q.codigo})` : ""}`.trim()).join("; ");
  const fotosDano = (x, fotos) => (x.detalle && x.detalle.foto_key && fotos && fotos[x.detalle.foto_key]) || [];
  // Elementos revisados: con resultado apuntado, o con un daño registrado (ya se sabe cómo está)
  function revisadosVO(filas, xs) { const s = new Set((filas || []).map((f) => f.codigo)); (xs || []).forEach((x) => { if (vivoT(x)) { const c = codTrabajo(x); if (c) s.add(c); } }); return [...s].filter((c) => CODIGOS_VO[c]).length; }

  // Hoja imprimible para el mecánico: mismo listado, con casillas, los daños conocidos (con detalle y fotos) y lo ya hecho
  function hojaRevisionVO(m, filas, xs, fotos) {
    const e = (s) => String(s == null ? "" : s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
    const v = m.vehiculo || {}, de = (c) => (filas || []).find((f) => f.codigo === c);
    const vivos = (xs || []).filter(vivoT), porCod = {}; const otros = [];
    vivos.forEach((x) => { const c = codTrabajo(x); if (c) (porCod[c] = porCod[c] || []).push(x); else otros.push(x); });
    const box = (on) => `<span class="b">${on ? "✕" : ""}</span>`;
    const dano = (x) => { const fs = fotosDano(x, fotos).slice(0, 3), pz = piezasDano(x), dt = detalleDano(x);
      return `<tr class="d"><td colspan="4">↳ ${x.dano_ref ? "Daño de alquiler" : x.clase === "checklist" ? "Daño encontrado en la revisión" : "Reparación"}: <b>${e(codTrabajo(x) ? tipoDano(x) : x.descripcion)}</b>${dt ? `<div class="det">${e(dt)}</div>` : ""}${pz || x.pieza !== "no_necesita" ? `<div class="det">Pieza: ${e(pz || "—")}${x.pieza === "por_pedir" ? " · SIN STOCK" : x.pieza === "pedida" ? " · YA PEDIDA" : x.pieza === "recibida" ? " · EN STOCK" : ""}</div>` : ""}${fs.length ? `<div class="fot">${fs.map((u) => `<img src="${e(u)}">`).join("")}</div>` : ""}</td>
      <td class="op">${x.montado_at ? `✓ Reparado (${e((x.mecanicos || []).join(", "))} ${e(fFecha(String(x.montado_at).slice(0, 10)))})` : x.decision === "tal_cual" ? "Se vende así" : `${box(false)} Reparado &nbsp; ${box(false)} Ya no está &nbsp; ${box(false)} Se vende así`}</td></tr>`; };
    const zonas = Object.entries(CHECK_VO).map(([z, items]) => `<h2>${e(z)}</h2><table><thead><tr><th>Elemento</th><th class="c">OK</th><th class="c">Daño</th><th class="c">N/A</th><th>Qué le pasa / observaciones</th></tr></thead><tbody>${items.map(([c, n]) => { const f = de(c), ds = porCod[c] || [];
      const r = f ? f.resultado : ds.length ? "dano" : null;
      return `<tr><td>${e(n)}</td><td class="c">${box(r === "ok")}</td><td class="c">${box(r === "dano")}</td><td class="c">${box(r === "na")}</td><td class="obs">${ds.length ? `<b>Ahora tiene:</b> ${e(ds.map((x) => tipoDano(x) + (x.gravedad ? " (" + String(x.gravedad).toLowerCase() + ")" : "")).join(" + "))}` : f && f.nota && r === "dano" ? e(f.nota) : ""}</td></tr>${ds.map(dano).join("")}`; }).join("")}</tbody></table>`).join("");
    const otrosH = `<h2>Otros daños y reparaciones</h2><table><tbody>${otros.map(dano).join("")}${[1, 2, 3, 4].map(() => `<tr><td colspan="5" class="obs" style="height:22px"></td></tr>`).join("")}</tbody></table>`;
    const html = `<!DOCTYPE html><html lang="es"><head><meta charset="utf-8"><title>Revisión ${e(m.numero)}</title><style>
      @page { size: A4; margin: 12mm 10mm; } * { box-sizing: border-box; } body { font-family: Arial, Helvetica, sans-serif; font-size: 10.5px; color: #111; margin: 0; }
      .cab { display: flex; justify-content: space-between; align-items: flex-end; border-bottom: 2px solid #111; padding-bottom: 6px; margin-bottom: 6px; }
      .cab h1 { font-size: 17px; margin: 0; } .cab .dat { font-size: 11px; line-height: 1.5; } .fir { display: flex; gap: 24px; margin: 4px 0 8px; font-size: 11px; }
      .fir span { flex: 1; border-bottom: 1px solid #555; padding-bottom: 12px; } h2 { font-size: 12px; margin: 10px 0 3px; text-transform: uppercase; letter-spacing: .04em; break-after: avoid; }
      table { width: 100%; border-collapse: collapse; } th, td { border: 1px solid #999; padding: 3px 5px; vertical-align: middle; } th { background: #eee; font-size: 9.5px; text-align: left; }
      tr { break-inside: avoid; } .c { width: 34px; text-align: center; } .obs { width: 42%; } .b { display: inline-block; width: 12px; height: 12px; border: 1.3px solid #111; text-align: center; line-height: 11px; font-weight: 700; }
      tr.d td { background: #f6f6f6; font-size: 10px; } tr.d td.op { white-space: nowrap; } .det { font-size: 9.5px; color: #333; margin-top: 1px; } .fot img { height: 62px; margin: 3px 4px 0 0; border: 1px solid #bbb; border-radius: 2px; }
      @media screen { body { padding: 12mm 10mm; } } .pie { margin-top: 10px; font-size: 9.5px; color: #555; }
      .cab .logo{height:34px;width:auto;margin-right:14px;align-self:center} .cab > div:first-of-type{flex:1}
    </style></head><body>
      <div class="cab"><img class="logo" src="${e(new URL("logo-acllar-claim.svg", location.href).href)}" alt="AC·LLAR"><div><h1>Hoja de revisión · vehículo de ocasión ${e(m.numero)}</h1><div class="dat">${e(v.modelo || "")} · Matrícula <b>${e(v.matricula || "—")}</b> · ${e(v.flota || "")}${m.km ? " · " + Number(m.km).toLocaleString("es-ES") + " km" : ""}<br>Bastidor ${e(v.bastidor || "—")}</div></div>
        <div class="dat" style="text-align:right">Impreso el ${e(fFecha(hoyISO()))}<br>Revisados ${revisadosVO(filas, xs)} de ${CHECK_VO_N}</div></div>
      <div class="fir"><span>Mecánico:</span><span>Fecha:</span><span>Firma:</span></div>
      <div style="font-size:10px;margin-bottom:4px">Marca OK, Daño o N/A en cada elemento. En los daños ya registrados (fondo gris), marca si está reparado, si ya no está o si se vende así. Lo que encuentres de más, escríbelo en «Qué le pasa» o en «Otros».</div>
      ${zonas}${otrosH}<div class="pie">AC·LLAR · ${e(m.numero)} · lo marcado con ✕ o ✓ ya está apuntado en el cockpit.</div></body></html>`;
    window.__acllarUltimaHoja = html;
    return html;
  }
  // Vista previa antes de imprimir: la hoja tal cual saldrá, con «Imprimir» y «Cerrar»
  function VistaPreviaHoja({ T, html, titulo, onClose }) {
    const ref = useRef(null);
    useEffect(() => { const k = (e) => { if (e.key === "Escape") onClose(); }; window.addEventListener("keydown", k); return () => window.removeEventListener("keydown", k); }, []);
    const imprimir = () => { const w = ref.current && ref.current.contentWindow; if (w) { w.focus(); w.print(); } };
    return h("div", { role: "dialog", "aria-label": "Vista previa de impresión", "data-vo-previa": "1", style: { position: "fixed", inset: 0, zIndex: 1400, background: "#525659", display: "flex", flexDirection: "column", alignItems: "center" } },
      h("div", { style: { width: "100%", display: "flex", justifyContent: "space-between", alignItems: "center", gap: "12px", padding: "10px 18px", background: T.surface, borderBottom: `1px solid ${T.border}` } },
        h("b", { style: { fontSize: "15px" } }, "Vista previa · " + titulo),
        h("div", { style: { display: "flex", gap: "8px" } }, h("button", { "data-vo-previa-imprimir": "1", onClick: imprimir, style: btn(T, "p") }, "🖨 Imprimir"), h("button", { "data-vo-previa-cerrar": "1", onClick: onClose, style: btn(T) }, "Cerrar"))),
      h("div", { style: { flex: 1, width: "100%", overflow: "auto", display: "flex", justifyContent: "center", padding: "18px 0" } },
        h("iframe", { ref, title: "Hoja de revisión", srcDoc: html, style: { width: "210mm", minHeight: "100%", height: "calc(100vh - 100px)", border: "none", background: "#fff", boxShadow: "0 4px 24px rgba(0,0,0,.35)" } })));
  }

  function RevisionVO({ T, m, xs, editable, puede, fin, onChanged, volverSiHaceFalta }) {
    const I = inp(T);
    const [filas, setFilas] = useState(null); const [abiertas, setAbiertas] = useState({}); const [dano, setDano] = useState(null); const [txt, setTxt] = useState("");
    const [reparando, setReparando] = useState(null); const [nx, setNx] = useState(""); const [trab, setTrab] = useState(false); const [msg, setMsg] = useState("");
    const [fotos, setFotos] = useState({}); const [ver, setVer] = useState(null); const [previa, setPrevia] = useState(null);
    const cargar = async () => { const { data } = await sb().from("vo_checklist").select("*").eq("montaje_id", m.id); setFilas(data || []); };
    useEffect(() => { cargar(); (async () => { try { const { data } = await sb().rpc("vo_fotos", { p_montaje: m.id }); const o = {}; (data || []).forEach((r) => { o[r.foto_key] = Array.isArray(r.fotos) ? r.fotos : []; }); setFotos(o); } catch (e) {} })(); }, [m.id]);
    if (!filas) return h(Box, { T }, h(Lbl, { T }, "Revisión y reparaciones"), h("div", { style: { fontSize: "13px", color: T.inkFaint } }, "Cargando…"));
    const listo = async () => { await cargar(); onChanged && onChanged(); };
    const de = (c) => filas.find((f) => f.codigo === c);
    const vivos = xs.filter(vivoT), porCod = {}, otros = [];
    vivos.forEach((x) => { const c = codTrabajo(x); if (c) (porCod[c] = porCod[c] || []).push(x); else otros.push(x); });
    const quitados = xs.filter((x) => x.clase !== "extra" && x.estado === "quitado");
    const p = progreso(vivos), nRev = revisadosVO(filas, xs);
    const guardarFila = async (c, resultado, nota) => { const ya = de(c), info = CODIGOS_VO[c];
      const row = { montaje_id: m.id, codigo: c, nombre: info.nombre, zona: info.zona, resultado, nota: nota || null };
      const r = ya ? await sb().from("vo_checklist").update(row).eq("id", ya.id) : await sb().from("vo_checklist").insert(row);
      if (r.error) { setMsg("No se pudo guardar: " + r.error.message); return false; } return true; };
    const up = async (x, patch) => { const { error } = await sb().from("montaje_extras").update(patch).eq("id", x.id); if (error) setMsg("No se pudo guardar: " + error.message); };
    // OK o N/A en un elemento con daños sin reparar: esos daños ya no están (se quitan de la lista; quedan en el historial)
    const marcar = async (c, resultado) => { setMsg("");
      if (resultado === "dano") { setDano(c); setTxt(""); return; }
      const pend = (porCod[c] || []).filter((x) => !x.montado_at);
      if (pend.length && !window.confirm(`${CODIGOS_VO[c].nombre} tiene ${pend.length} daño${pend.length > 1 ? "s" : ""} sin reparar. ¿Marcarlo ${resultado === "ok" ? "OK" : "No aplica"} y quitar ${pend.length > 1 ? "esos daños" : "ese daño"} de la lista?`)) return;
      setTrab(true); for (const x of pend) await up(x, { estado: "quitado" }); await guardarFila(c, resultado); setTrab(false); await listo(); };
    const confirmarDano = async () => { const c = dano; if (!txt.trim()) return; setTrab(true); const info = CODIGOS_VO[c];
      const ins = await sb().from("montaje_extras").insert({ montaje_id: m.id, clase: "checklist", descripcion: `${info.nombre}: ${txt.trim()}`, codigo: c, zona: info.nombre, pieza: "no_necesita", orden: 500 + xs.length });
      if (ins.error) { setMsg("No se pudo añadir: " + ins.error.message); setTrab(false); return; }
      await guardarFila(c, "dano", txt.trim()); await volverSiHaceFalta(`se añadió la reparación “${info.nombre}: ${txt.trim()}”`); setDano(null); setTrab(false); await listo(); };
    const todoOk = async (z) => { setTrab(true); for (const [c] of CHECK_VO[z]) if (!de(c) && !(porCod[c] || []).length) await guardarFila(c, "ok"); setTrab(false); await listo(); };
    const addOtro = async () => { if (!nx.trim()) return; setTrab(true);
      const { error } = await sb().from("montaje_extras").insert({ montaje_id: m.id, clase: "dano", descripcion: nx.trim(), pieza: "no_necesita", orden: 800 + xs.length });
      setTrab(false); if (error) { setMsg("No se pudo añadir: " + error.message); return; } await volverSiHaceFalta(`se añadió la reparación “${nx.trim()}”`); setNx(""); await listo(); };
    const bOpt = (on, c) => ({ ...btn(T, "s"), padding: "2px 9px", fontSize: "11.5px", ...(on ? { background: c.bg, borderColor: c.bd, color: c.fg, fontWeight: 800 } : {}) });
    const origen = (x) => x.clase === "checklist" ? h(Chip, { c: "violeta" }, "Revisión") : x.dano_ref ? h(Chip, { c: x.estado_alquiler === "ASUMIDO" ? "ambar" : "azul" }, `Alquiler · ${String(x.estado_alquiler || "").toLowerCase()}`) : h(Chip, { c: "gris" }, "Añadido");
    // Un daño, con su decisión, su pieza y «reparado»
    const filaDano = (x) => h("div", { key: x.id, "data-vo-trabajo": x.descripcion, style: { margin: "2px 0 6px 18px", padding: "6px 8px", borderLeft: `3px solid ${x.montado_at ? CH.verde.bd : x.decision === "tal_cual" ? T.border : CH.rojo.bd}`, background: T.bg, borderRadius: "0 8px 8px 0", opacity: x.decision === "tal_cual" ? 0.6 : 1 } },
      h("div", { style: { display: "flex", gap: "8px", alignItems: "center", flexWrap: "wrap" } },
        h("span", { style: { flex: "1 1 220px", fontSize: "13px" } }, h("b", null, codTrabajo(x) ? tipoDano(x) : x.descripcion), " ", origen(x),
          detalleDano(x) ? h("div", { "data-vo-detalle": "1", style: { fontSize: "11.5px", color: T.inkSoft } }, detalleDano(x)) : null,
          piezasDano(x) ? h("div", { style: { fontSize: "11.5px", color: T.inkSoft } }, "Pieza: " + piezasDano(x)) : null,
          x.montado_at ? h("div", { style: { fontSize: "11.5px", color: CH.verde.fg } }, `Reparado por ${(x.mecanicos || []).join(", ") || "—"} · ${fLarga(x.montado_at)}`) : null,
          fotosDano(x, fotos).length ? h("div", { style: { display: "flex", gap: "4px", marginTop: "4px" } }, fotosDano(x, fotos).slice(0, 4).map((u, i) => h("img", { key: i, src: u, "data-vo-foto": "1", alt: "Foto del daño", onClick: () => setVer(u), style: { height: "54px", borderRadius: "6px", border: `1px solid ${T.border}`, cursor: "zoom-in" } }))) : null),
        x.montado_at || fin ? null : h("select", { "aria-label": `Decisión: ${x.descripcion}`, "data-vo-decision": x.descripcion, value: x.decision, onChange: async (e) => { await up(x, { decision: e.target.value }); await listo(); }, style: { ...I, width: "130px", padding: "3px 6px", fontSize: "12px" } },
          h("option", { value: "reparar" }, "Reparar"), h("option", { value: "tal_cual" }, "Se vende así")),
        x.montado_at || fin || x.decision === "tal_cual" ? null : h("select", { "aria-label": `Pieza: ${x.descripcion}`, value: x.pieza, onChange: async (e) => { await up(x, { pieza: e.target.value }); await listo(); }, style: { ...I, width: "125px", padding: "3px 6px", fontSize: "12px", borderColor: x.pieza === "por_pedir" ? CH.ambar.bd : x.pieza === "pedida" ? CH.azul.bd : x.pieza === "recibida" ? CH.verde.bd : T.borderHi } },
          h("option", { value: "no_necesita" }, "Sin pieza"), PIEZA_SEL.map(([k, l]) => h("option", { key: k, value: k }, l))),
        fin ? (x.montado_at ? h(Chip, { c: "verde" }, "✓ REPARADO") : null)
          : x.montado_at ? h("span", { "data-vo-reparado-ok": x.descripcion, title: "Pulsa para desmarcar", onClick: async () => { if (window.confirm(`¿Desmarcar “${x.descripcion}” como reparado?`)) { await up(x, { montado_at: null, mecanicos: null }); await listo(); } }, style: { cursor: "pointer" } }, h(Chip, { c: "verde" }, "✓ REPARADO"))
          : x.decision === "tal_cual" ? null
          : h("button", { "data-vo-reparado": x.descripcion, disabled: !puede, title: puede ? "Marcar como reparado (eliges quién)" : "Ahora no se puede marcar", onClick: () => setReparando(reparando === x.id ? null : x.id), style: { ...btn(T, "p"), fontSize: "11.5px", padding: "4px 10px", ...(puede ? { background: CH.verde.fg, borderColor: CH.verde.fg } : { opacity: 0.45 }) } }, "✓ REPARADO"),
        !fin && !x.montado_at ? h("button", { "data-vo-quitar": x.descripcion, title: "Ya no está o se cargó por error (queda en el historial)", onClick: async () => { if (window.confirm(`¿Quitar “${x.descripcion}” de la lista? Queda en el historial.`)) { await up(x, { estado: "quitado" }); await listo(); } }, style: { ...btn(T, "s"), fontSize: "11.5px", padding: "3px 8px", color: T.inkSoft } }, "Quitar") : null),
      reparando === x.id ? h(ElegirMecanicos, { T, inicial: m.mecanico ? [m.mecanico] : [], ok: "Marcar reparado", onOk: async (mecs) => { setReparando(null); await up(x, { montado_at: new Date().toISOString(), mecanicos: mecs }); await listo(); }, onCancel: () => setReparando(null) }) : null);
    const zonaH = (z, items) => { const hechos = items.filter(([c]) => de(c) || (porCod[c] || []).length).length; const ab = !!abiertas[z];
      const ds = items.reduce((t, [c]) => t.concat(porCod[c] || []), []), dPend = ds.filter((x) => !x.montado_at && x.decision !== "tal_cual").length;
      return h("div", { key: z, "data-vo-zona": z, style: { borderTop: `1px solid ${T.border}` } },
        h("button", { onClick: () => setAbiertas((a) => ({ ...a, [z]: !ab })), style: { width: "100%", display: "flex", gap: "10px", alignItems: "center", border: "none", background: "transparent", cursor: "pointer", padding: "9px 2px", fontFamily: "inherit", color: T.ink, fontSize: "13.5px", textAlign: "left" } },
          h("b", { style: { flex: 1 } }, (ab ? "▾ " : "▸ ") + z),
          ds.length ? h("span", { "data-vo-zona-danos": String(dPend), style: { fontSize: "12px", fontWeight: 700, color: dPend ? CH.rojo.fg : CH.verde.fg } }, dPend ? `${dPend} daño${dPend > 1 ? "s" : ""} por reparar` : "daños resueltos") : null,
          h("span", { style: { fontSize: "12.5px", fontWeight: 700, minWidth: "52px", textAlign: "right", color: hechos === items.length ? CH.verde.fg : T.inkSoft } }, `${hechos}/${items.length}`)),
        ab ? h("div", { style: { paddingBottom: "8px" } },
          editable && hechos < items.length ? h("button", { "data-vo-zona-ok": z, disabled: trab, onClick: () => todoOk(z), style: { ...btn(T, "s"), fontSize: "12px", marginBottom: "6px" } }, "✓ Lo que falta, todo OK") : null,
          items.map(([c, n]) => { const f = de(c), dsE = porCod[c] || [], r = f ? f.resultado : dsE.length ? "dano" : null;
            return h("div", { key: c, "data-vo-item": c },
              h("div", { style: { display: "flex", gap: "8px", alignItems: "center", flexWrap: "wrap", padding: "4px 0", fontSize: "13px" } },
                h("span", { style: { flex: "1 1 220px", fontWeight: dsE.length ? 700 : 400 } }, n),
                editable ? h(React.Fragment, null,
                  h("button", { "data-vo-ok": c, disabled: trab, onClick: () => marcar(c, "ok"), style: bOpt(r === "ok", CH.verde) }, "OK"),
                  h("button", { "data-vo-dano": c, disabled: trab, title: dsE.length ? "Añadir otro daño en este elemento" : "Tiene un daño", onClick: () => marcar(c, "dano"), style: bOpt(r === "dano", CH.rojo) }, dsE.length ? "+ Daño" : "Daño"),
                  h("button", { "data-vo-na": c, disabled: trab, onClick: () => marcar(c, "na"), style: bOpt(r === "na", CH.gris || CH.azul) }, "No aplica"))
                  : h(Chip, { c: r === "ok" ? "verde" : r === "dano" ? "rojo" : "gris" }, r === "ok" ? "OK" : r === "dano" ? "Daño" : r === "na" ? "No aplica" : "—")),
              dano === c ? h("div", { style: { display: "flex", gap: "6px", flexWrap: "wrap", alignItems: "center", margin: "0 0 6px 18px" } },
                h("input", { "data-vo-dano-txt": c, autoFocus: true, value: txt, onChange: (e) => setTxt(e.target.value), onKeyDown: (e) => { if (e.key === "Enter") confirmarDano(); }, placeholder: "Qué le pasa (p. ej. rayada, no cierra)", style: { ...I, flex: "1 1 240px", padding: "5px 8px" } }),
                h("button", { "data-vo-dano-ok": c, disabled: trab || !txt.trim(), onClick: confirmarDano, style: btn(T, "p") }, "Añadir"), h("button", { onClick: () => setDano(null), style: btn(T, "s") }, "×")) : null,
              dsE.map(filaDano)); })) : null); };
    return h(Box, { T }, h("div", { "data-vo-revision": `${nRev}/${CHECK_VO_N}`, "data-vo-trabajos": `${p.montados}/${p.total}` },
      h("div", { style: { display: "flex", justifyContent: "space-between", alignItems: "center", gap: "10px", flexWrap: "wrap" } },
        h(Lbl, { T }, "Revisión y reparaciones"),
        h("div", { style: { display: "flex", gap: "12px", alignItems: "center", flexWrap: "wrap" } },
          h("span", { style: { fontSize: "13px", fontWeight: 800, color: nRev >= CHECK_VO_N ? CH.verde.fg : T.warn } }, `${nRev} de ${CHECK_VO_N} revisados`),
          h("span", { style: { fontSize: "13px", fontWeight: 800, color: !p.pendientes ? CH.verde.fg : T.danger } }, `${p.montados} de ${p.total} reparaciones hechas`),
          h("button", { "data-vo-imprimir": "1", onClick: () => setPrevia(hojaRevisionVO(m, filas, xs, fotos)), style: { ...btn(T, "s"), padding: "5px 12px" } }, "🖨 IMPRIMIR hoja de revisión"))),
      previa ? h(VistaPreviaHoja, { T, html: previa, titulo: `Hoja de revisión ${m.numero}`, onClose: () => setPrevia(null) }) : null,
      ver ? h("div", { onClick: () => setVer(null), "data-vo-foto-grande": "1", style: { position: "fixed", inset: 0, zIndex: 1400, background: "rgba(0,0,0,.82)", display: "flex", alignItems: "center", justifyContent: "center", cursor: "zoom-out" } },
        h("img", { src: ver, alt: "Foto del daño", style: { maxWidth: "92vw", maxHeight: "92vh", borderRadius: "8px" } })) : null,
      h("div", { style: { fontSize: "12.5px", color: T.inkSoft, margin: "2px 0 6px" } }, "Formulario de revisión de alquiler por zonas. Debajo de cada elemento, sus daños: los que trajo de alquiler (también los asumidos, se reparan antes de vender) y los que se encuentren. Un elemento con daño registrado ya cuenta como revisado."),
      Object.entries(CHECK_VO).map(([z, items]) => zonaH(z, items)),
      h("div", { "data-vo-zona": "Otros", style: { borderTop: `1px solid ${T.border}`, paddingTop: "8px" } },
        h("b", { style: { fontSize: "13.5px" } }, `Otros daños y reparaciones${otros.length ? ` (${otros.length})` : ""}`),
        h("div", { style: { fontSize: "12px", color: T.inkSoft } }, "Lo que no es de ningún elemento del formulario (p. ej. cambiar neumáticos, revisión de gas, ITV)."),
        otros.map(filaDano),
        !fin ? h("div", { style: { display: "flex", gap: "6px", marginTop: "6px" } },
          h("input", { value: nx, onChange: (e) => setNx(e.target.value), onKeyDown: (e) => { if (e.key === "Enter") addOtro(); }, placeholder: "Otra reparación o revisión", "aria-label": "Nueva reparación", style: { ...I, flex: 1 } }),
          h("button", { "data-vo-add": "1", disabled: trab || !nx.trim(), onClick: addOtro, style: btn(T, "p") }, "Añadir")) : null),
      quitados.length ? h("div", { style: { marginTop: "8px", fontSize: "12.5px", color: T.inkSoft } }, h("b", null, "Quitados: "), quitados.map((x) => h("span", { key: x.id, style: { marginRight: "10px" } }, h("span", { style: { textDecoration: "line-through" } }, x.descripcion),
        !fin ? h("button", { onClick: async () => { await up(x, { estado: "activo" }); await listo(); }, style: { border: "none", background: "transparent", color: T.rust, cursor: "pointer", fontSize: "12px", fontWeight: 700 } }, "volver a poner") : null))) : null,
      msg ? h("div", { style: { marginTop: "6px", fontSize: "12.5px", color: T.danger } }, msg) : null));
  }

  // ---------- selector de mecánicos (varios a la vez) ----------
  function ElegirMecanicos({ T, inicial, onOk, onCancel, ok }) {
    const [sel, setSel] = useState(inicial && inicial.length ? inicial : []);
    const tog = (m) => setSel((xs) => (xs.includes(m) ? xs.filter((x) => x !== m) : [...xs, m]));
    return h("div", { "data-vn-mecs": "1", style: { display: "flex", gap: "6px", flexWrap: "wrap", alignItems: "center", background: T.bg, borderRadius: "10px", padding: "8px", marginTop: "6px" } },
      h("span", { style: { fontSize: "12px", fontWeight: 800, color: T.inkSoft } }, "¿Quién lo ha montado?"),
      MECANICOS.map((m) => h("button", { key: m, type: "button", "data-mec": m, onClick: () => tog(m), style: { ...btn(T, "s"), background: sel.includes(m) ? T.ink : T.surface, color: sel.includes(m) ? T.bg : T.ink } }, m)),
      h("button", { "data-vn-mecs-ok": "1", disabled: !sel.length, onClick: () => onOk(sel), style: btn(T, "p") }, ok || "Marcar montado"), h("button", { onClick: onCancel, style: btn(T, "s") }, "Cancelar"));
  }

  // ---------- comprobación ----------
  // Lo marcado se guarda como borrador en este navegador (por expediente y tipo) hasta confirmar: así no se pierde
  // si la ficha se recarga, se cierra o se refresca la página antes de pulsar «Todo OK» / «Hay incidencias».
  const claveBorrador = (m, tipo) => `acllar_vn_comp_${m.id}_${tipo}`;
  const leerBorrador = (m, tipo) => { try { return JSON.parse(localStorage.getItem(claveBorrador(m, tipo)) || "null"); } catch (e) { return null; } };
  function Comprobacion({ T, tipo, m, onHecho, trab }) {
    const yoN = yo();
    const b0 = leerBorrador(m, tipo) || {};
    const [por, setPor] = useState(b0.por || (tipo === "mecanico" ? (m.mecanico || "") : tipo === "jefe" ? (yoN || "Sebastián") : (m.comercial || yoN || "")));
    const [items, setItems] = useState(() => ({ ...Object.fromEntries(CHECKLIST.map((x) => [x, ""])), ...(b0.items || {}) }));
    const [notas, setNotas] = useState(b0.notas || "");
    useEffect(() => { try { if (Object.values(items).some(Boolean) || notas.trim()) localStorage.setItem(claveBorrador(m, tipo), JSON.stringify({ por, items, notas, at: Date.now() })); } catch (e) {} }, [por, items, notas]);
    const I = inp(T);
    const fallos = tipo === "mecanico" ? CHECKLIST.filter((x) => items[x] === "falla") : [];
    const faltan = tipo === "mecanico" ? CHECKLIST.filter((x) => !items[x]).length : 0;
    const opciones = tipo === "mecanico" ? MECANICOS : tipo === "comercial" ? COMERCIALES : ["Sebastián"];
    const enviar = async (resultado) => { const ok = await onHecho({ tipo, resultado, hecho_por: por, notas: notas.trim() || null, checklist: tipo === "mecanico" ? items : null, fallos });
      if (ok !== false) { try { localStorage.removeItem(claveBorrador(m, tipo)); } catch (e) {} } };
    return h("div", { "data-vn-comp": tipo, style: { background: T.bg, border: `1px solid ${T.border}`, borderRadius: "12px", padding: "12px", display: "flex", flexDirection: "column", gap: "10px" } },
      h(Field, { T, label: tipo === "mecanico" ? "Mecánico que hace la comprobación" : "Quién comprueba" }, h("select", { value: por, onChange: (e) => setPor(e.target.value), "aria-label": "Quién comprueba", style: { ...I, width: "auto" } }, h("option", { value: "" }, "—"), opciones.map((x) => h("option", { key: x, value: x }, x)))),
      tipo === "mecanico" ? h("div", { style: { display: "flex", flexDirection: "column", gap: "4px" } }, CHECKLIST.map((x, i) => h("div", { key: x, "data-check": i, style: { display: "flex", justifyContent: "space-between", gap: "8px", alignItems: "center", fontSize: "13px", padding: "3px 0", borderBottom: `1px solid ${T.border}` } },
        h("span", null, x), h("span", { style: { display: "flex", gap: "4px" } }, [["ok", "OK", "verde"], ["falla", "Falla", "rojo"], ["na", "No aplica", "gris"]].map(([k, l, c]) => h("button", { key: k, type: "button", "data-r": k, onClick: () => setItems((o) => ({ ...o, [x]: k })),
          style: { ...btn(T, "s"), fontSize: "11.5px", padding: "3px 8px", background: items[x] === k ? CH[c].bg : T.surface, borderColor: items[x] === k ? CH[c].bd : T.borderHi, color: items[x] === k ? CH[c].fg : T.ink, fontWeight: items[x] === k ? 800 : 600 } }, l)))))) : null,
      h(Field, { T, label: fallos.length || tipo !== "mecanico" ? "Notas / incidencias encontradas" : "Notas (opcional)" }, h("textarea", { rows: 2, "data-vn-comp-notas": "1", value: notas, onChange: (e) => setNotas(e.target.value), style: { ...I, resize: "vertical" } })),
      h("div", { style: { display: "flex", gap: "8px", flexWrap: "wrap", alignItems: "center" } },
        h("button", { "data-vn-comp-ok": "1", disabled: trab || !por || faltan > 0 || fallos.length > 0, onClick: () => enviar("ok"), style: btn(T, "p") }, "Todo OK"),
        h("button", { "data-vn-comp-inc": "1", disabled: trab || !por || faltan > 0 || (!fallos.length && !notas.trim()), onClick: () => enviar("incidencias"), style: { ...btn(T), color: CH.rojo.fg } }, "Hay incidencias: vuelve a montaje"),
        faltan ? h("span", { style: { fontSize: "12px", color: T.inkSoft } }, `Faltan ${faltan} puntos por revisar.`) : null),
      h("div", { style: { fontSize: "12px", color: T.inkSoft } }, "Lo que vas marcando se queda guardado en este ordenador hasta que confirmes. Al confirmar se guarda con la fecha y hora exactas del servidor y no se puede modificar."));
  }

  // ---------- expediente ----------
  // ---- Planificar montaje: las horas del montaje se reservan en el calendario como citas de taller (montaje_id),
  // que ocupan huecos de mecánico igual que cualquier cita. Nada se borra: un bloque que sobra se anula.
  const DIAS_C = ["dom", "lun", "mar", "mié", "jue", "vie", "sáb"];
  const num = (v) => { const x = Number(String(v == null ? "" : v).replace(",", ".")); return isNaN(x) ? null : x; };
  const fmtH = (x) => (Math.round(x * 100) / 100).toLocaleString("es-ES") + " h";
  const hhmm = (m) => `${pad(Math.floor(m / 60))}:${pad(m % 60)}`;
  const aMin = (t) => { const [a, b] = String(t || "0:0").split(":").map(Number); return a * 60 + (b || 0); };
  // ---- Proponer reparto: menos días posible, 1 día laborable de margen antes de la entrega (comprobaciones y limpieza)
  const MARGEN_DIAS = 1, BUSCAR_MAS_DIAS = 60;
  const addDia = (d, n) => { const x = new Date(d); x.setDate(x.getDate() + n); return x; };
  const labAntes = (C, d) => { let x = addDia(d, -1); while (!C.laborable(x)) x = addDia(x, -1); return x; };
  const labDespues = (C, d) => { let x = addDia(d, 1); while (!C.laborable(x)) x = addDia(x, 1); return x; };
  // Mejor tramo libre del mecánico ese día (su jornada menos sus citas), hasta maxMin minutos de trabajo
  function tramoLibre(C, mec, k, citas, maxMin) {
    const t = C.turnosDe(mec, k), ini = t[0][0], fin = t[t.length - 1][1];
    const ocup = citas.filter((c) => (c.mecanicos && c.mecanicos.length ? c.mecanicos : [c.mecanico]).includes(mec) && C.keyD(new Date(c.inicio)) === k).map((c) => {
      if (c.todo_dia) return [0, 24 * 60]; const a = new Date(c.inicio), b = new Date(c.fin);
      return [a.getHours() * 60 + a.getMinutes(), C.keyD(b) === k ? b.getHours() * 60 + b.getMinutes() : 24 * 60]; }).sort((x, y) => x[0] - y[0]);
    const huecos = []; let cur = ini;
    ocup.forEach(([a, b]) => { if (a > cur) huecos.push([cur, Math.min(a, fin)]); cur = Math.max(cur, b); });
    if (cur < fin) huecos.push([cur, fin]);
    let mejor = null;
    huecos.forEach(([a, b]) => { if (b <= a) return; let e = a; while (e < b && C.minTrabajo(mec, a, e, k) < maxMin) e += 15; const w = C.minTrabajo(mec, a, e, k);
      if (w >= 60 && (!mejor || w > mejor.min)) mejor = { a, b: e, min: w }; });
    return mejor;
  }
  // Accesorios que se facturan aparte: el comercial indica en qué pedido de servicio de BC están, para montarlos en este vehículo
  // Al guardar el número (y con «Actualizar desde el pedido») se leen sus líneas en BC (solo lectura) y se añaden como
  // accesorios a montar los productos que falten; además, el servidor lo revisa solo cada 10 minutos. Nunca se borra nada.
  // Vale un pedido u oferta de SERVICIO (PSERV26-0495) o un pedido de VENTA (PV26/01/442; también escrito PV26-01-442).
  const normPedidoAcc = (s) => { const x = String(s || "").trim().toUpperCase().replace(/\s+/g, ""); const k = x.match(/^PV(\d{2})[\/-](\d{2})[\/-](\d+)$/); return k ? `PV${k[1]}/${k[2]}/${k[3]}` : x; };
  const esPedidoVenta = (s) => /^PV\d{2}\/\d{2}\/\d+$/.test(normPedidoAcc(s));
  function PedidoAccesorios({ T, m, upd, trab, recargar }) {
    const I = inp(T); const [txt, setTxt] = useState(m.pedido_servicio_bc || ""); const [doc, setDoc] = useState(undefined);
    const [leyendo, setLeyendo] = useState(false); const [res, setRes] = useState(""); const [info, setInfo] = useState(null);
    const venta = esPedidoVenta(m.pedido_servicio_bc);
    useEffect(() => { setTxt(m.pedido_servicio_bc || ""); setRes(""); setInfo(null); }, [m.id, m.pedido_servicio_bc]);
    const traer = async () => {
      setLeyendo(true); setRes("");
      try {
        const { data, error } = await sb().functions.invoke("bc-pedido-accesorios", { body: { montaje_id: m.id } });
        const r = ((data && data.resultado) || [])[0];
        if (r && !r.error) setInfo(r);
        if (r && r.error === "es_el_del_vehiculo") setRes("Ese es el pedido de venta del propio vehículo: sus extras ya vienen de la factura. Escribe el pedido de los accesorios.");
        else if (error || !data || data.ok === false || (r && r.error)) setRes("No se pudo leer el pedido en BC. Prueba de nuevo en un rato.");
        else if (r && r.noExiste) setRes("No existe ese pedido de venta en BC (ni abierto ni facturado). Revisa el número.");
        else if (!r || !r.lineas) setRes("El pedido no tiene productos en BC (o ya se facturó).");
        else setRes(r.extras ? `${r.extras} accesorio${r.extras > 1 ? "s" : ""} añadido${r.extras > 1 ? "s" : ""} desde el pedido.` : "Al día: no hay accesorios nuevos en el pedido.");
        if (r && r.extras && recargar) await recargar();
      } catch (e) { setRes("No se pudo leer el pedido en BC."); }
      setLeyendo(false);
    };
    const guardar = async (v) => { const ok = await upd({ pedido_servicio_bc: v || null }, v ? `Accesorios: ${esPedidoVenta(v) ? "pedido de venta" : "pedido de servicio"} ${v}.` : "Pedido de accesorios quitado."); if (ok && v) await traer(); };
    useEffect(() => { let vivo = true; setDoc(undefined); if (!m.pedido_servicio_bc || esPedidoVenta(m.pedido_servicio_bc)) return;
      sb().from("bc_servicio").select("tipo,no,estado,cliente_nombre,importe_iva,activo").eq("no", m.pedido_servicio_bc).limit(1).then(({ data }) => { if (vivo) setDoc((data || [])[0] || null); });
      return () => { vivo = false; }; }, [m.pedido_servicio_bc]);
    const v = normPedidoAcc(txt), cambia = (v || null) !== (m.pedido_servicio_bc || null);
    return h("div", { "data-vn-pedido-acc": m.pedido_servicio_bc || "", style: { display: "flex", alignItems: "center", gap: "8px", flexWrap: "wrap", fontSize: "13.5px" } },
      h("span", { style: { color: T.inkSoft } }, "Accesorios en pedido (de servicio o de venta):"),
      h("input", { "aria-label": "Pedido de servicio de los accesorios", title: "Pedido u oferta de servicio (PSERV26-0495) o pedido de venta (PV26/01/442)", value: txt, onChange: (e) => setTxt(e.target.value), placeholder: "PSERV26-0495 o PV26/01/442", style: { ...I, width: "170px", padding: "6px 9px", fontFamily: "'JetBrains Mono', monospace", textTransform: "uppercase" } }),
      cambia ? h("button", { "data-vn-pedido-acc-ok": "1", disabled: trab || leyendo, onClick: () => guardar(v), style: { ...btn(T, "p"), padding: "6px 12px" } }, "Guardar") : null,
      !cambia && m.pedido_servicio_bc ? h("button", { "data-vn-pedido-acc-traer": "1", disabled: trab || leyendo, onClick: traer, title: "Lee el pedido en BC y añade los accesorios que falten (también se hace solo cada 10 minutos)", style: { ...btn(T), padding: "6px 12px" } }, leyendo ? "Leyendo BC…" : "↻ Actualizar desde el pedido") : null,
      !cambia && m.pedido_servicio_bc && venta ? h("span", { "data-vn-pedido-acc-venta": "1", style: { fontSize: "12.5px", color: T.inkSoft } }, info
          ? `Pedido de venta de ${info.cliente || "—"}${info.importe != null ? " · " + eur(info.importe) + " IVA incl." : ""}${info.abierto === false ? " · ya facturado" + (info.facturas && info.facturas.length ? " (" + info.facturas.join(", ") + ")" : "") : ""}`
          : "Pedido de venta · se revisa en BC cada 10 minutos")
      : !cambia && m.pedido_servicio_bc ? (doc === undefined ? h("span", { style: { color: T.inkFaint, fontSize: "12.5px" } }, "Comprobando en BC…")
        : doc ? h("span", { "data-vn-pedido-acc-bc": "1", style: { fontSize: "12.5px", color: T.inkSoft } }, `${doc.tipo === "oferta" ? "Oferta" : "Pedido"} de ${doc.cliente_nombre || "—"}${doc.importe_iva != null ? " · " + eur(doc.importe_iva) + " IVA incl." : ""}${doc.activo === false ? " · ya no está abierto en BC (¿facturado?)" : ""}`)
        : h(Chip, { c: "ambar" }, "No aparece en BC (revisa el número o espera a la próxima sincronización)")) : null,
      res ? h("span", { "data-vn-pedido-acc-res": "1", style: { fontSize: "12.5px", color: T.inkSoft, flexBasis: "100%" } }, res) : null);
  }
  // Horas que se pueden usar un día: [{ mec, a, b, horas }] (las libres de cada mecánico y del día, en horas enteras)
  function opcionesDia(C, k, info, citas) {
    if (!info || info.cerrado || !C.laborable(C.deKey(k))) return [];
    let cap = info.libres; const out = [];
    C.MEC_CUPO.forEach((mec) => { const pm = info.porMec[mec]; if (!pm || !pm.disponible) return; const lib = pm.cap - pm.usado; if (lib < 1) return;
      const tr = tramoLibre(C, mec, k, citas, lib * 60); if (tr) out.push({ k, mec, a: tr.a, b: tr.b, horas: tr.min / 60 }); });
    out.sort((x, y) => y.horas - x.horas);
    const ok = [];
    out.forEach((o) => { if (cap < 1) return; let x = { ...o };
      if (C.enteras(x.horas) > cap) x = recortar(C, x, cap);
      cap -= C.enteras(x.horas); ok.push(x); });
    return ok;
  }
  // Recorta un bloque para que su trabajo sea como mucho h horas
  const recortar = (C, o, h) => { if (o.horas <= h) return o; let e = o.a; while (C.minTrabajo(o.mec, o.a, e, o.k) < h * 60) e += 15; return { ...o, b: e, horas: h }; };
  async function proponerReparto(C, m, horasFalta) {
    const hoy = new Date(); hoy.setHours(0, 0, 0, 0);
    const desde = labDespues(C, hoy);
    let limite;
    if (m.fecha_entrega) { limite = C.deKey(m.fecha_entrega); for (let i = 0; i <= MARGEN_DIAS; i++) limite = labAntes(C, limite); }
    else limite = addDia(desde, BUSCAR_MAS_DIAS); // sin fecha de entrega (p. ej. preparación de un VO): lo antes posible
    const hasta = addDia(limite > desde ? limite : desde, BUSCAR_MAS_DIAS);
    const R = await C.cupoRango(C.keyD(desde), C.keyD(hasta));
    const { data } = await sb().from("citas").select("id,inicio,fin,todo_dia,mecanico,mecanicos,estado,tipo").eq("estado", "programada").gte("inicio", desde.toISOString()).lt("inicio", addDia(hasta, 1).toISOString()).limit(5000);
    const citas = data || [];
    const dias = []; for (let d = new Date(desde); d <= hasta; d = addDia(d, 1)) { if (!C.laborable(d)) continue; const k = C.keyD(d); const ops = opcionesDia(C, k, R.de(k), citas);
      if (ops.length) dias.push({ k, ops, horas: ops.reduce((t, o) => t + o.horas, 0), aTiempo: d <= limite }); }
    // Menos días posible: primero los días con más horas libres antes del límite; si no llega, los siguientes días por orden
    const antes = dias.filter((x) => x.aTiempo).sort((x, y) => y.horas - x.horas || x.k.localeCompare(y.k));
    const despues = dias.filter((x) => !x.aTiempo);
    const elegidos = []; let quedan = horasFalta;
    for (const x of [...antes, ...despues]) { if (quedan <= 0) break; elegidos.push(x); quedan -= x.horas; }
    // Bloques en orden de fecha; el último se recorta a lo que falte
    let falta = horasFalta; const filas = [];
    elegidos.sort((x, y) => x.k.localeCompare(y.k)).forEach((x) => x.ops.forEach((o) => { if (falta <= 0) return; const r = recortar(C, o, Math.min(o.horas, falta)); falta -= r.horas; filas.push(r); }));
    const ult = filas.length ? filas[filas.length - 1].k : null;
    const tarde = !!(ult && C.deKey(ult) > limite);
    let fechaPosible = null; if (ult) { let x = C.deKey(ult); for (let i = 0; i <= MARGEN_DIAS; i++) x = labDespues(C, x); fechaPosible = C.keyD(x); }
    return { filas, completo: falta <= 0, tarde, limite: C.keyD(limite), fechaPosible, sinEntrega: !m.fecha_entrega };
  }

  function PlanMontaje({ T, m, onChanged }) {
    const C = window.AcllarCalendario && window.AcllarCalendario.cupo;
    const I = inp(T);
    const [citas, setCitas] = useState(null); const [horas, setHoras] = useState(m.horas_montaje != null ? String(m.horas_montaje) : "");
    const [prop, setProp] = useState(null); const [f, setF] = useState(null); const [aviso, setAviso] = useState(null); const [motivo, setMotivo] = useState(""); const [trab, setTrab] = useState(false); const [msg, setMsg] = useState("");
    const cargar = async () => { const { data } = await sb().from("citas").select("id,inicio,fin,mecanico,estado,horas_estimadas,forzada_motivo,tipo").eq("montaje_id", m.id).eq("tipo", "taller").order("inicio"); setCitas(data || []); };
    useEffect(() => { cargar(); }, [m.id]);
    useEffect(() => { setHoras(m.horas_montaje != null ? String(m.horas_montaje) : ""); }, [m.horas_montaje]);
    if (!C) return null;
    const vivas = (citas || []).filter((c) => c.estado !== "anulada" && c.estado !== "no_presentado");
    const total = num(m.horas_montaje);
    const resH = vivas.reduce((t, c) => t + (Number(c.horas_estimadas) || 0), 0);
    const resHuecos = Math.round(resH * 100) / 100, necHuecos = total || null; // en horas
    const ultima = vivas.length ? C.keyD(new Date(vivas[vivas.length - 1].inicio)) : null;
    // Ya montado (comprobaciones, limpieza, listo o entregado): las horas quedan como referencia de lo que llevó; no se reservan huecos
    const montado = !["senado", "pagado", "en_montaje"].includes(m.estado) && !(esVO(m) && m.estado === "preparacion"); // una VO en preparación también se trabaja en bloques
    const hechas = (citas || []).filter((c) => c.estado === "realizada"), horasHechas = Math.round(hechas.reduce((t, c) => t + (Number(c.horas_estimadas) || 0), 0) * 100) / 100;
    const tarde = !montado && ultima && m.fecha_entrega && ultima >= m.fecha_entrega;
    const guardarHoras = async () => { const x = horas === "" ? null : num(horas); if (horas !== "" && (x == null || x < 0)) { setMsg("Horas no válidas."); return; }
      const { error } = await sb().from("montajes").update({ horas_montaje: x }).eq("id", m.id); if (error) { setMsg("No se pudo guardar: " + error.message); return; } setMsg("Horas guardadas."); onChanged && onChanged(); };
    // formulario de un bloque
    const nuevo = () => { const mec = m.mecanico && C.MEC_CUPO.includes(m.mecanico) ? m.mecanico : C.MEC_CUPO[0];
      const hoy = new Date(); let d = hoy; while (!C.laborable(d)) d = new Date(+d + 864e5); const b = C.bloquesDe(mec, d)[0];
      setF({ fecha: C.keyD(d), mecanico: mec, desde: hhmm(b[0]), hasta: hhmm(b[1]), horas: "" }); setAviso(null); setMotivo(""); setMsg(""); };
    const fijar = (patch) => { setAviso(null); setF((x) => ({ ...x, ...patch })); };
    const hTrab = f ? C.minTrabajo(f.mecanico, aMin(f.desde), aMin(f.hasta), f.fecha) / 60 : 0;
    const horasF = f ? Math.round(hTrab * 100) / 100 : 0; // las horas del bloque son siempre su duración de trabajo
    const reservar = async (forzado) => {
      setMsg(""); const a = C.conMin(C.deKey(f.fecha), aMin(f.desde)), b = C.conMin(C.deKey(f.fecha), aMin(f.hasta));
      if (!(b > a)) { setAviso({ txt: "La hora de fin tiene que ser posterior a la de inicio." }); return; }
      if (!(horasF > 0)) { setAviso({ txt: "Indica las horas de trabajo de este bloque." }); return; }
      const prueba = { tipo: "taller", mecanico: f.mecanico, estado: "programada", horas_estimadas: horasF };
      if (!forzado) {
        const info = (await C.cupoRango(f.fecha, f.fecha)).de(f.fecha); const r = C.comprobarCupo(info, prueba);
        const { data: sol } = await sb().from("citas").select("id,inicio,fin").contains("mecanicos", [f.mecanico]).eq("estado", "programada").lt("inicio", b.toISOString()).gt("fin", a.toISOString()).limit(5);
        const fuera = !C.enHorario(a, b, f.mecanico);
        if (!r.ok) { setAviso({ txt: r.txt, cupo: true, mecLibres: r.mecLibres || [] }); return; }
        if ((sol || []).length || fuera) { setAviso({ txt: [fuera ? `Fuera del horario de ${f.mecanico} (${C.txtTurnos(C.turnosDe(f.mecanico, f.fecha))}).` : null, (sol || []).length ? `${f.mecanico} ya tiene otra cita a esa hora (${sol.map((x) => `${hhmm(new Date(x.inicio).getHours() * 60 + new Date(x.inicio).getMinutes())}–${hhmm(new Date(x.fin).getHours() * 60 + new Date(x.fin).getMinutes())}`).join(", ")}).` : null].filter(Boolean).join(" "), solo: true }); return; }
      }
      setTrab(true);
      const v = m.vehiculo || {};
      const { error } = await sb().from("citas").insert({ tipo: "taller", montaje_id: m.id, mecanico: f.mecanico, inicio: a.toISOString(), fin: b.toISOString(), todo_dia: false, horas_estimadas: Math.round(horasF * 100) / 100,
        titulo: `🔧 Montaje ${m.numero}${v.modelo ? " · " + v.modelo : ""}`, vehiculo: v.modelo || v.matricula || v.bastidor ? { modelo: v.modelo || "", matricula: v.matricula || "", bastidor: v.bastidor || "" } : null,
        forzada_motivo: forzado === "cupo" ? motivo.trim() : null });
      setTrab(false);
      if (error) { setAviso({ txt: "No se pudo reservar: " + error.message }); return; }
      if (m.estado === "pagado") { await sb().from("montajes").update({ estado: "en_montaje" }).eq("id", m.id); await anotar(m, `Montaje empezado: bloque de trabajo de ${f.mecanico}.`); } // ya se está montando
      setF(null); setAviso(null); setMotivo(""); setMsg("Bloque de trabajo guardado en el calendario."); await cargar(); onChanged && onChanged();
    };
    const faltaH = total ? Math.max(0, Math.round((total - resH) * 100) / 100) : 0;
    const proponer = async () => { setMsg(""); setF(null);
      if (!m.fecha_entrega && !esVO(m)) { setMsg("Pon antes la fecha de entrega (en «Datos del expediente»)."); return; }
      setTrab(true); try { setProp(await proponerReparto(C, m, faltaH)); } catch (e) { setMsg("No se pudo calcular: " + (e.message || e)); } setTrab(false); };
    const reservarTodo = async () => {
      setTrab(true); setMsg(""); let n = 0; const v = m.vehiculo || {};
      for (const o of prop.filas) {
        const info = (await C.cupoRango(o.k, o.k)).de(o.k); const r = C.comprobarCupo(info, { tipo: "taller", mecanico: o.mec, estado: "programada", horas_estimadas: o.horas });
        if (!r.ok) { setMsg(`Reservados ${n} bloques. Se ha parado en ${DIAS_C[C.deKey(o.k).getDay()]} ${C.deKey(o.k).getDate()}/${C.deKey(o.k).getMonth() + 1} (${o.mec}): ${r.txt} Vuelve a «Proponer reparto».`); break; }
        const { error } = await sb().from("citas").insert({ tipo: "taller", montaje_id: m.id, mecanico: o.mec, inicio: C.conMin(C.deKey(o.k), o.a).toISOString(), fin: C.conMin(C.deKey(o.k), o.b).toISOString(), todo_dia: false,
          horas_estimadas: Math.round(o.horas * 100) / 100, titulo: `🔧 Montaje ${m.numero}${v.modelo ? " · " + v.modelo : ""}`, vehiculo: v.modelo || v.matricula || v.bastidor ? { modelo: v.modelo || "", matricula: v.matricula || "", bastidor: v.bastidor || "" } : null });
        if (error) { setMsg(`Reservados ${n} bloques. Error: ${error.message}`); break; } n++; }
      if (n === prop.filas.length) setMsg(`Reservados los ${n} bloques en el calendario.`);
      setProp(null); setTrab(false); await cargar(); onChanged && onChanged(); };
    const anular = async (c) => { if (!window.confirm("¿Anular este bloque del montaje? Queda en el historial y libera esas horas.")) return;
      const { error } = await sb().from("citas").update({ estado: "anulada" }).eq("id", c.id); if (error) setMsg("No se pudo anular: " + error.message); await cargar(); onChanged && onChanged(); };
    const lin = (c) => { const i = new Date(c.inicio), e = new Date(c.fin);
      return h("div", { key: c.id, "data-vn-bloque": c.id, style: { display: "flex", gap: "10px", alignItems: "center", fontSize: "13.5px", padding: "6px 0", borderBottom: `1px solid ${T.border}`, opacity: c.estado === "anulada" ? 0.5 : 1, textDecoration: c.estado === "anulada" ? "line-through" : "none" } },
        h("b", { style: { width: "92px" } }, `${DIAS_C[i.getDay()]} ${i.getDate()}/${i.getMonth() + 1}`),
        h("span", { style: { width: "110px" } }, `${hhmm(i.getHours() * 60 + i.getMinutes())}–${hhmm(e.getHours() * 60 + e.getMinutes())}`),
        h("span", { style: { width: "70px", fontWeight: 700 } }, c.mecanico || "—"),
        h("span", { style: { color: T.inkSoft, flex: 1 } }, `${fmtH(Number(c.horas_estimadas) || 0)}`, c.estado === "realizada" ? " · ✓ hecho" : c.estado === "anulada" ? " · anulado" : "", c.forzada_motivo ? ` · forzado: ${c.forzada_motivo}` : ""),
        c.estado === "programada" ? h("button", { "data-vn-bloque-anular": c.id, onClick: () => anular(c), style: { ...btn(T, "s"), padding: "2px 8px", fontSize: "12px", color: T.inkSoft } }, "Anular") : null); };
    const bq = f ? C.bloquesDe(f.mecanico, f.fecha) : [];
    return h(Box, { T }, h("div", { "data-vn-plan": "1" },
      h("div", { style: { display: "flex", justifyContent: "space-between", alignItems: "center", gap: "10px", flexWrap: "wrap" } }, h(Lbl, { T }, montado ? (esVO(m) ? "Horas de taller" : "Horas del montaje") : esVO(m) ? "Planificar taller · preparación y montaje" : "Planificar montaje · huecos del taller"),
        h("button", { onClick: () => irA("calendario", { acllar_cal_ir: vivas.length ? vivas[0].inicio : new Date().toISOString() }), style: { ...btn(T, "s"), padding: "3px 10px", fontSize: "12px" } }, "Ver calendario →")),
      h("div", { style: { display: "flex", gap: "10px", alignItems: "center", flexWrap: "wrap", marginBottom: "8px" } },
        h("label", { style: { fontSize: "13px", fontWeight: 700 } }, montado ? (esVO(m) ? "Horas que llevó" : "Horas que llevó el montaje") : esVO(m) ? "Horas de taller estimadas" : "Horas de montaje estimadas"),
        h("input", { type: "number", min: 0, step: 0.5, "aria-label": "Horas de montaje estimadas", "data-vn-horas": "1", value: horas, onChange: (e) => setHoras(e.target.value), placeholder: "p. ej. 24", style: { ...I, width: "90px" } }),
        String(horas) !== String(m.horas_montaje != null ? m.horas_montaje : "") ? h("button", { "data-vn-horas-ok": "1", onClick: guardarHoras, style: { ...btn(T, "s"), padding: "4px 10px" } }, "Guardar") : null,
        montado ? h("span", { "data-vn-plan-montado": "1", style: { fontSize: "12.5px", color: T.inkSoft } }, esVO(m) ? "Preparación hecha: quedan como referencia. Si el comprador pide accesorios, se vuelve a planificar." : "Ya montado: quedan como referencia para estimar los próximos. No ocupan huecos.")
        : total ? h("span", { "data-vn-plan-resumen": `${resHuecos}/${necHuecos}`, style: { fontSize: "13px", fontWeight: 700, color: resHuecos >= necHuecos ? T.ok : T.warn } },
          `Reservado: ${fmtH(resH)} de ${fmtH(total)}`) : h("span", { style: { fontSize: "12.5px", color: T.inkSoft } }, "Cada mecánico tiene 8 h de trabajo al día.")),
      !montado && total && resHuecos < necHuecos ? h("div", { style: { fontSize: "12.5px", color: T.warn, marginBottom: "6px" } }, `Faltan ${fmtH(necHuecos - resHuecos)} por reservar${m.fecha_entrega ? ` antes de la entrega (${fFecha(m.fecha_entrega)})` : ""}.`) : null,
      tarde ? h("div", { "data-vn-plan-tarde": "1", style: { fontSize: "12.5px", color: T.danger, marginBottom: "6px" } }, `⚠ Hay bloques el día de la entrega comprometida (${fFecha(m.fecha_entrega)}) o después.`) : null,
      hechas.length ? h("div", { "data-vn-horas-hechas": String(horasHechas), style: { fontSize: "13px", fontWeight: 700, marginBottom: "4px" } }, `Horas trabajadas: ${fmtH(horasHechas)}${total ? ` de ${fmtH(total)} estimadas` : ""} · ${hechas.length} bloque${hechas.length > 1 ? "s" : ""} hecho${hechas.length > 1 ? "s" : ""}`) : null,
      citas && citas.length ? h("div", null, citas.map(lin)) : citas && !montado ? h("div", { style: { fontSize: "12.5px", color: T.inkSoft } }, "Todavía no hay horas reservadas en el calendario.") : null,
      f ? h("div", { "data-vn-plan-form": "1", style: { marginTop: "10px", background: T.bg, borderRadius: "10px", padding: "10px", display: "flex", flexDirection: "column", gap: "8px" } },
        h("div", { style: { display: "flex", gap: "8px", alignItems: "flex-end", flexWrap: "wrap" } },
          h(Field, { T, label: "Día" }, h("input", { type: "date", "aria-label": "Día del bloque", value: f.fecha, onChange: (e) => fijar({ fecha: e.target.value }), style: { ...I, width: "auto" } })),
          h(Field, { T, label: "Mecánico" }, h("select", { "aria-label": "Mecánico del bloque", value: f.mecanico, onChange: (e) => { const mec = e.target.value; const b = C.bloquesDe(mec, f.fecha)[0]; fijar({ mecanico: mec, desde: hhmm(b[0]), hasta: hhmm(b[1]), horas: "" }); }, style: { ...I, width: "auto" } }, C.MEC_CUPO.map((x) => h("option", { key: x, value: x }, x)))),
          h(Field, { T, label: "Desde" }, h("input", { type: "time", step: 900, "aria-label": "Desde", value: f.desde, onChange: (e) => fijar({ desde: e.target.value, horas: "" }), style: { ...I, width: "auto" } })),
          h(Field, { T, label: "Hasta" }, h("input", { type: "time", step: 900, "aria-label": "Hasta", value: f.hasta, onChange: (e) => fijar({ hasta: e.target.value, horas: "" }), style: { ...I, width: "auto" } })),
          h(Field, { T, label: "Horas de trabajo" }, h("input", { type: "number", min: 0, step: 0.25, "aria-label": "Horas de trabajo del bloque", value: f.horas !== "" ? f.horas : String(Math.round(hTrab * 100) / 100),
            onChange: (e) => { const v = e.target.value, x = num(v); fijar(x > 0 && C.finParaHoras ? { horas: v, hasta: hhmm(C.finParaHoras(f.mecanico, aMin(f.desde), x, f.fecha)) } : { horas: v }); }, onBlur: () => fijar({ horas: "" }), style: { ...I, width: "80px" } }))),
        h("div", { style: { display: "flex", gap: "6px", flexWrap: "wrap" } },
          [["1", "Hueco 1", bq[0]], ["2", "Hueco 2", bq[1]], ["dia", "Día entero", [bq[0][0], bq[1][1]]]].map(([k, l, [a, b]]) =>
            h("button", { key: k, type: "button", "data-vn-hueco": k, onClick: () => fijar({ desde: hhmm(a), hasta: hhmm(b), horas: "" }), style: { ...btn(T, "s"), padding: "3px 10px", fontSize: "12px" } }, `${l} · ${C.txtTurnos([[a, b]])}`)),
          h("span", { style: { fontSize: "12px", color: T.inkSoft, alignSelf: "center" } }, `Horario de ${f.mecanico}: ${C.txtTurnos(C.turnosDe(f.mecanico, f.fecha))}`)),
        aviso ? h("div", { "data-vn-plan-aviso": aviso.cupo ? "cupo" : aviso.solo ? "aviso" : "error", style: { border: `1px solid ${aviso.cupo ? T.danger : T.warn}`, background: aviso.cupo ? "#FEF2F2" : "#FFFBEB", color: aviso.cupo ? "#991B1B" : "#92400E", borderRadius: "10px", padding: "8px 10px", fontSize: "13px", display: "flex", flexDirection: "column", gap: "6px" } },
          h("b", null, (aviso.cupo ? "⛔ " : "⚠ ") + aviso.txt),
          aviso.cupo && aviso.mecLibres.length ? h("div", { style: { display: "flex", gap: "6px", flexWrap: "wrap", alignItems: "center" } }, h("span", null, "Con hueco ese día:"), aviso.mecLibres.map((x) => h("button", { key: x, type: "button", onClick: () => { const b = C.bloquesDe(x)[0]; fijar({ mecanico: x, desde: hhmm(b[0]), hasta: hhmm(b[1]), horas: "" }); }, style: { ...btn(T, "s"), padding: "3px 10px", fontSize: "12px" } }, "Pasar a " + x))) : null,
          aviso.solo ? h("button", { "data-vn-plan-igual": "1", disabled: trab, onClick: () => reservar("aviso"), style: { ...btn(T, "s"), alignSelf: "flex-start" } }, "Reservar igualmente") : null,
          aviso.cupo && C.esAdmin() ? h("div", { style: { display: "flex", gap: "6px", alignItems: "center" } },
            h("input", { "aria-label": "Motivo para forzar", "data-vn-plan-motivo": "1", value: motivo, onChange: (e) => setMotivo(e.target.value), placeholder: "Motivo (queda anotado en la cita)", style: { ...I, flex: 1 } }),
            h("button", { "data-vn-plan-forzar": "1", disabled: trab || !motivo.trim(), onClick: () => reservar("cupo"), style: { ...btn(T, "s"), color: T.danger, borderColor: T.danger, whiteSpace: "nowrap" } }, "Forzar igualmente")) : null) : null,
        h("div", { style: { display: "flex", gap: "8px" } },
          h("button", { "data-vn-plan-reservar": "1", disabled: trab, onClick: () => reservar(false), style: btn(T, "p") }, trab ? "Reservando…" : `Reservar ${fmtH(horasF || 0)}`),
          h("button", { onClick: () => { setF(null); setAviso(null); }, style: btn(T) }, "Cancelar")))
        : prop ? h("div", { "data-vn-prop": String(prop.filas.length), style: { marginTop: "10px", background: T.bg, borderRadius: "10px", padding: "10px", display: "flex", flexDirection: "column", gap: "6px" } },
            h("b", { style: { fontSize: "13px" } }, `Propuesta: ${fmtH(prop.filas.reduce((t, o) => t + o.horas, 0))} en ${new Set(prop.filas.map((o) => o.k)).size} día${new Set(prop.filas.map((o) => o.k)).size > 1 ? "s" : ""} ${prop.sinEntrega ? " · sin fecha de entrega: lo antes posible" : ` · montaje terminado como tarde el ${fFecha(prop.limite)} (1 día de margen antes de la entrega)`}`),
            !prop.filas.length ? h("div", { style: { fontSize: "13px", color: T.danger } }, "No hay horas libres en los próximos dos meses.")
              : prop.filas.map((o, i) => { const d = C.deKey(o.k); return h("div", { key: i, "data-vn-prop-fila": `${o.k} ${o.mec}`, style: { display: "flex", gap: "10px", alignItems: "center", fontSize: "13.5px", color: C.deKey(o.k) > C.deKey(prop.limite) ? T.danger : T.ink } },
                  h("b", { style: { width: "92px" } }, `${DIAS_C[d.getDay()]} ${d.getDate()}/${d.getMonth() + 1}`), h("span", { style: { width: "110px" } }, `${hhmm(o.a)}–${hhmm(o.b)}`), h("span", { style: { width: "70px", fontWeight: 700 } }, o.mec),
                  h("span", { style: { flex: 1, color: T.inkSoft } }, `${fmtH(o.horas)}`),
                  h("button", { "aria-label": "Quitar de la propuesta", onClick: () => setProp((x) => ({ ...x, filas: x.filas.filter((_, j) => j !== i) })), style: { ...btn(T, "s"), padding: "1px 8px", fontSize: "12px" } }, "×")); }),
            prop.tarde ? h("div", { "data-vn-prop-tarde": "1", style: { fontSize: "12.5px", color: T.danger, fontWeight: 700 } }, `⚠ No cabe antes de la entrega (${fFecha(m.fecha_entrega)}). Con estos huecos, la primera fecha de entrega posible es el ${fFecha(prop.fechaPosible)}.`) : null,
            !prop.completo && prop.filas.length ? h("div", { style: { fontSize: "12.5px", color: T.danger } }, "Ni así se completan las horas en los próximos dos meses.") : null,
            h("div", { style: { display: "flex", gap: "8px" } },
              h("button", { "data-vn-prop-ok": "1", disabled: trab || !prop.filas.length, onClick: reservarTodo, style: btn(T, "p") }, trab ? "Reservando…" : `Reservar todo (${prop.filas.length} bloque${prop.filas.length > 1 ? "s" : ""})`),
              h("button", { onClick: () => setProp(null), style: btn(T) }, "Cancelar")))
        : montado ? null : h("div", { style: { display: "flex", gap: "8px", marginTop: "8px", flexWrap: "wrap" } },
            total && faltaH > 0 ? h("button", { "data-vn-proponer": "1", disabled: trab, onClick: proponer, style: btn(T, "p") }, trab ? "Calculando…" : `Proponer reparto (${fmtH(faltaH)})`) : null,
            h("button", { "data-vn-plan-nuevo": "1", onClick: () => { setProp(null); nuevo(); }, style: btn(T, "s") }, "+ Asignar bloque de trabajo")),
      msg ? h("div", { style: { marginTop: "6px", fontSize: "12.5px", color: /^No se|no válidas|Pon antes|parado|Error/.test(msg) ? T.danger : T.ok } }, msg) : null));
  }

  function Expediente({ T, F, id, onClose, onChanged }) {
    const [m, setM] = useState(null); const [xs, setXs] = useState([]); const [comps, setComps] = useState([]); const [ev, setEv] = useState([]);
    const [msg, setMsg] = useState(""); const [trab, setTrab] = useState(false); const [bitKey, setBitKey] = useState(0);
    const [montando, setMontando] = useState(null); const [desmontando, setDesmontando] = useState(null);
    const [nx, setNx] = useState({ descripcion: "", cantidad: "1", pieza: "por_pedir" });
    const [d, setD] = useState({}); const [panel, setPanel] = useState(null); const [motivo, setMotivo] = useState(""); const [destino, setDestino] = useState("");
    const [limp, setLimp] = useState({ interior: "", exterior: "" });
    const [lavPor, setLavPor] = useState({}); // extras de lavadero: { [id]: "quién" } mientras se marca
    const [nChk, setNChk] = useState(0); // VO: elementos del checklist de control ya revisados
    const I = inp(T);
    const cargar = async () => {
      const [a, b, c, e] = await Promise.all([
        sb().from("montajes").select("*, cliente:crm_clientes(*)").eq("id", id).maybeSingle(),
        sb().from("montaje_extras").select("*").eq("montaje_id", id).order("orden").order("created_at"),
        sb().from("montaje_comprobaciones").select("*").eq("montaje_id", id).order("at", { ascending: false }),
        sb().from("crm_eventos").select("*").eq("montaje_id", id).order("at", { ascending: false }).limit(400),
      ]);
      if (a.data && a.data.tipo === "ocasion") { const k = await sb().from("vo_checklist").select("codigo").eq("montaje_id", id); setNChk(revisadosVO(k.data || [], b.data || [])); }
      setM(a.data); setXs(b.data || []); setComps(c.data || []); setEv((e.data || []).filter((x) => x.tipo !== "bitacora" && x.tipo !== "nota")); setBitKey((k) => k + 1);
      if (a.data) { const v = a.data.vehiculo || {}; setD({ modelo: v.modelo || "", bastidor: v.bastidor || "", matricula: v.matricula || "", comercial: a.data.comercial || "", mecanico: a.data.mecanico || "", fecha_entrega: a.data.fecha_entrega || "", notas: a.data.notas || "" }); }
    };
    useEffect(() => { cargar(); }, [id]);
    if (!m) return h(Drawer, { T, onClose, width: 900, label: "Expediente vehículo" }, h("div", { style: { padding: "24px", color: T.inkSoft } }, "Cargando…"));
    const vo = esVO(m), s = estM(m), p = progreso(xs), av = avisos(m, xs);
    const pPrep = progreso(xs.filter((x) => x.clase !== "extra"));
    const puedeReparar = vo && !s.fin && !NO_TRABAJA_VO.includes(m.estado);
    const FS = vo ? FASES_VO : FASES;
    const puedeMontar = ["en_montaje"].includes(m.estado);
    const upd = async (patch, texto) => {
      setTrab(true); setMsg("");
      const { error } = await sb().from("montajes").update(patch).eq("id", m.id); setTrab(false);
      if (error) { setMsg("No se pudo guardar: " + error.message); return false; }
      if (texto) setMsg(texto); await cargar(); onChanged && onChanged(); return true;
    };
    const updX = async (xid, patch) => { const { error } = await sb().from("montaje_extras").update(patch).eq("id", xid); if (error) setMsg("No se pudo guardar: " + error.message); };
    // Un extra nuevo o por desmontar cuando ya se estaba comprobando o limpiando: vuelve a montaje
    const volverSiHaceFalta = async (porque) => { if (VUELVE_A_MONTAJE.includes(m.estado)) { await anotar(m, `Vuelve a montaje: ${porque}`); await sb().from("montajes").update({ estado: "en_montaje" }).eq("id", m.id); } };
    const addExtra = async () => {
      if (!nx.descripcion.trim()) return;
      setTrab(true);
      const { error } = await sb().from("montaje_extras").insert({ montaje_id: m.id, descripcion: nx.descripcion.trim(), cantidad: Number(String(nx.cantidad).replace(",", ".")) || 1, pieza: nx.pieza, orden: xs.length });
      if (error) setMsg("No se pudo añadir: " + error.message);
      else { await volverSiHaceFalta(`se añadió “${nx.descripcion.trim()}”`); setNx({ descripcion: "", cantidad: "1", pieza: "por_pedir" }); }
      setTrab(false); await cargar(); onChanged && onChanged();
    };
    const quitar = async (x) => {
      if (x.montado_at) { if (!window.confirm(`“${x.descripcion}” ya está montado. ¿Marcarlo para desmontar?`)) return; await updX(x.id, { estado: "desmontar" }); await volverSiHaceFalta(`hay que desmontar “${x.descripcion}”`); }
      else { if (!window.confirm(`¿Quitar “${x.descripcion}” de la lista? Queda en el historial.`)) return; await updX(x.id, { estado: "quitado" }); }
      await cargar(); onChanged && onChanged();
    };
    const reponer = async (x) => { await updX(x.id, { estado: "activo" }); await volverSiHaceFalta(`se vuelve a montar “${x.descripcion}”`); await cargar(); onChanged && onChanged(); };
    const marcarMontado = async (x, mecs) => { await updX(x.id, { montado_at: new Date().toISOString(), mecanicos: mecs }); setMontando(null); await cargar(); onChanged && onChanged(); };
    const desmarcar = async (x) => { if (!window.confirm(`¿Desmarcar “${x.descripcion}” como montado?`)) return; await updX(x.id, { montado_at: null, mecanicos: null }); await cargar(); onChanged && onChanged(); };
    const marcarDesmontado = async (x, mecs) => { await updX(x.id, { estado: "desmontado", desmontado_at: new Date().toISOString(), desmontado_por: mecs }); setDesmontando(null); await cargar(); onChanged && onChanged(); };
    const comprobar = async ({ tipo, resultado, hecho_por, notas, checklist, fallos }) => {
      setTrab(true); setMsg("");
      const r = await sb().from("montaje_comprobaciones").insert({ montaje_id: m.id, tipo, resultado, hecho_por, notas, checklist });
      if (r.error) { setTrab(false); setMsg("No se pudo guardar la comprobación: " + r.error.message + " (lo marcado sigue guardado aquí; vuelve a intentarlo)"); return false; }
      if (resultado === "ok") { await upd({ estado: tipo === "mecanico" ? "comp_jefe" : tipo === "jefe" ? "comp_comercial" : "limpieza" }, "Comprobación registrada."); return; }
      const inc = [...(fallos || []).map((f) => `Revisar: ${f}`), ...(notas && !(fallos || []).length ? [notas] : [])];
      if (inc.length) await sb().from("montaje_extras").insert(inc.map((t, i) => ({ montaje_id: m.id, descripcion: t, origen: "incidencia", orden: xs.length + i })));
      await upd({ estado: "en_montaje" }, "Incidencias registradas: vuelve a montaje.");
    };
    const limpiar = async (zona) => {
      const por = limp[zona].trim(); if (!por) { setMsg("Indica quién ha hecho la limpieza."); return; }
      const patch = zona === "interior" ? { limpieza_interior_at: new Date().toISOString(), limpieza_interior_por: por } : { limpieza_exterior_at: new Date().toISOString(), limpieza_exterior_por: por };
      const otra = zona === "interior" ? m.limpieza_exterior_at : m.limpieza_interior_at;
      if (otra && !p.lavPend) patch.estado = "listo";
      await upd(patch, otra ? (p.lavPend ? `Limpieza completa. Falta${p.lavPend > 1 ? "n" : ""} ${p.lavPend} cosa${p.lavPend > 1 ? "s" : ""} de lavadero.` : "Limpieza completa: listo para entregar.") : "Limpieza registrada.");
    };
    const guardarDatos = () => {
      const v = { ...(m.vehiculo || {}), modelo: d.modelo.trim(), bastidor: normMat(d.bastidor), matricula: normMat(d.matricula) };
      const patch = {};
      if (JSON.stringify(v) !== JSON.stringify(m.vehiculo || {})) patch.vehiculo = v;
      [["comercial", d.comercial], ["mecanico", d.mecanico], ["fecha_entrega", d.fecha_entrega], ["notas", d.notas]].forEach(([k, x]) => { const y = String(x || "").trim() || null; if (y !== (m[k] || null)) patch[k] = y; });
      if (!Object.keys(patch).length) { setMsg("No hay cambios."); return; }
      upd(patch, "Guardado.");
    };
    const activosTodos = xs.filter((x) => (x.estado === "activo" || x.estado === "desmontar") && (!vo || x.clase === "extra"));
    const activos = activosTodos.filter((x) => !(x.estado === "activo" && (esLav(x) || esOfi(x))));
    const deLavadero = activosTodos.filter((x) => x.estado === "activo" && esLav(x));
    const deOficina = activosTodos.filter((x) => x.estado === "activo" && esOfi(x));
    const marcarOfi = async (x) => { const yo = (window.acllarCloud && window.acllarCloud.usuario && window.acllarCloud.usuario()) || ""; const nom = (U.quien ? U.quien(yo) : String(yo).split("@")[0]) || "Oficina";
      await updX(x.id, { montado_at: new Date().toISOString(), mecanicos: [nom] }); await cargar(); onChanged && onChanged(); };
    const puedeLav = ["limpieza", "listo"].includes(m.estado);
    const marcarLav = async (x, por) => {
      await updX(x.id, { montado_at: new Date().toISOString(), mecanicos: [por] }); setLavPor((o) => ({ ...o, [x.id]: undefined }));
      const quedan = deLavadero.filter((y) => y.id !== x.id && !y.montado_at).length;
      if (m.estado === "limpieza" && !quedan && m.limpieza_interior_at && m.limpieza_exterior_at) await upd({ estado: "listo" }, "Lavadero completo: listo para entregar.");
      else { await cargar(); onChanged && onChanged(); }
    };
    const fuera = xs.filter((x) => (x.estado === "quitado" || x.estado === "desmontado") && (!vo || x.clase === "extra"));
    const td = { padding: "7px 6px", borderBottom: `1px solid ${T.border}`, fontSize: "13.5px", verticalAlign: "middle" };
    const fase = (i) => { const done = s.fin ? m.estado === "entregado" : s.f != null && i < s.f, cur = i === s.f && !s.fin; return h("div", { key: i, style: { borderRadius: "6px", padding: "6px 2px", background: cur ? T.rust : done ? CH.verde.bg : T.bgAlt || T.bg, color: cur ? "#fff" : done ? CH.verde.fg : T.inkSoft } }, FS[i]); };
    // VO: cancelar la venta devuelve el vehículo a la venta; los accesorios sin montar de ese comprador se quitan
    const cancelarVentaVO = async () => {
      await anotar(m, `Venta cancelada${m.cliente ? " (" + nombreCli(m.cliente) + ")" : ""}: ${motivo.trim()}. El vehículo vuelve a estar a la venta.`);
      const sinMontar = xs.filter((x) => x.clase === "extra" && x.estado === "activo" && !x.montado_at);
      for (const x of sinMontar) await sb().from("montaje_extras").update({ estado: "quitado" }).eq("id", x.id);
      if (await upd({ estado: pPrep.pendientes ? "preparacion" : "listo_venta", cliente_id: null, comercial: null, fecha_entrega: null, fecha_senal: null, pagado_at: null, montaje_sin_pagar: false }, "Venta cancelada: vuelve a estar a la venta.")) { setPanel(null); setMotivo(""); }
    };

    return h(Drawer, { T, onClose, width: 900, label: vo ? "Expediente vehículo de ocasión" : "Expediente vehículo nuevo" },
      h("div", { style: { background: T.surface, padding: "18px 22px", borderBottom: `1px solid ${T.border}`, display: "flex", flexDirection: "column", gap: "6px" } },
        h("div", { style: { display: "flex", justifyContent: "space-between", alignItems: "center", gap: "10px" } },
          h("span", { style: { fontSize: "12px", color: T.inkSoft, fontWeight: 700, textTransform: "uppercase", letterSpacing: ".06em" } }, vo ? `Vehículo de ocasión · ex flota de alquiler ${(m.vehiculo || {}).flota || ""}${m.km ? " · " + Number(m.km).toLocaleString("es-ES") + " km" : ""}${m.comercial ? " · comercial " + m.comercial : ""}${m.mecanico ? " · mecánico " + m.mecanico : ""}`
            : `${(m.vehiculo || {}).flota ? "Vehículo de la flota de alquiler (" + m.vehiculo.flota + ")" : "Vehículo nuevo"} · comercial ${m.comercial || "—"}${m.mecanico ? " · mecánico " + m.mecanico : ""}`),
          h("button", { onClick: onClose, "aria-label": "Cerrar", style: { border: "none", background: "transparent", cursor: "pointer", fontSize: "22px", color: T.inkSoft } }, "×")),
        h("div", { style: { fontFamily: F.display, fontSize: "24px", fontWeight: 800 } }, h("span", { style: { fontFamily: "'JetBrains Mono', monospace" } }, m.numero), " · ", (m.vehiculo || {}).modelo || "—"),
        h("div", { style: { fontSize: "13.5px", color: T.inkSoft, display: "flex", gap: "10px", flexWrap: "wrap", alignItems: "center" } },
          (m.vehiculo || {}).bastidor ? h("span", null, "Bastidor ", h("b", { style: { fontFamily: "'JetBrains Mono', monospace", color: T.ink } }, m.vehiculo.bastidor)) : h(Chip, { c: "ambar" }, "Falta el bastidor"),
          (m.vehiculo || {}).matricula ? h("span", null, "Matrícula ", h("b", { style: { color: T.ink } }, m.vehiculo.matricula)) : null,
          vo && !m.fecha_senal ? h("span", null, "Sin comprador") : h("span", null, `${vo ? "Vendido / señal" : "Señal"} ${fFecha(m.fecha_senal)}`), m.pagado_at ? h("span", null, `· Pagado ${fFecha(m.pagado_at)}`) : null,
          h("span", null, m.fecha_entrega ? `· Entrega comprometida ${fFecha(m.fecha_entrega)}` : vo && !m.fecha_senal ? "" : "· Sin fecha de entrega")),
        vo && m.hq_bloqueo && m.hq_bloqueo.descripcion ? h("div", { "data-vo-hq": "1", style: { fontSize: "12.5px", color: T.inkSoft } }, `En HQ: bloqueo «${m.hq_bloqueo.descripcion}» desde el ${fFecha(String(m.hq_bloqueo.inicio || "").slice(0, 10))}${m.hq_bloqueo.fin ? " hasta el " + fFecha(String(m.hq_bloqueo.fin).slice(0, 10)) : ""}.`) : null,
        m.factura_bc ? h("div", { "data-vn-factura": m.factura_bc, style: { fontSize: "13.5px", color: T.inkSoft, display: "flex", gap: "10px", flexWrap: "wrap", alignItems: "center" } },
          h("span", null, "Factura ", h("b", { style: { fontFamily: "'JetBrains Mono', monospace", color: T.ink } }, m.factura_bc), m.factura_fecha ? ` · ${fFecha(m.factura_fecha)}` : ""),
          m.factura_total != null ? h("span", null, `· ${eur(m.factura_total)} IVA incl.`) : null,
          h(Chip, { c: m.factura_pagada ? "verde" : "ambar" }, m.factura_pagada ? "Pagada en BC" : "Pendiente de pago en BC"),
          m.pedido_venta_bc ? h("span", null, "Pedido ", h("span", { style: { fontFamily: "'JetBrains Mono', monospace" } }, m.pedido_venta_bc)) : null)
          : vo && !m.cliente_id ? null : h("div", { style: { fontSize: "12.5px", color: T.inkFaint } }, "Sin factura de venta de BC todavía: se vinculará sola al registrarse en BC (por el bastidor o la matrícula)."),
        !vo ? h(PedidoAccesorios, { T, m, upd, trab, recargar: async () => { await cargar(); onChanged && onChanged(); } }) : null,
        m.cliente ? h("div", { style: { display: "flex", gap: "8px", alignItems: "center", flexWrap: "wrap", fontSize: "13.5px" } }, h("b", null, nombreCli(m.cliente)), h(ChipCli, { c: m.cliente }), U.telsDe(m.cliente).length ? h("span", { style: { color: T.inkSoft } }, U.telsDe(m.cliente).join(" · ")) : null,
          h("button", { onClick: () => irA("clientes", { acllar_crm_abrir_cliente: m.cliente_id }), style: btn(T, "s") }, "Ficha del cliente →")) : null),
      h("div", { style: { padding: "16px 22px 40px", display: "flex", flexDirection: "column", gap: "14px" } },
        // ---- recorrido y siguiente paso
        h(Box, { T }, h(Lbl, { T }, "Recorrido"),
          h("div", { style: { display: "grid", gridTemplateColumns: `repeat(${FS.length}, minmax(0,1fr))`, gap: "4px", fontSize: "10.5px", fontWeight: 700, textAlign: "center", marginBottom: "12px" } }, FS.map((_, i) => fase(i))),
          h("div", { style: { display: "flex", gap: "8px", alignItems: "center", flexWrap: "wrap" } }, h(Chip, { c: s.c, style: { fontSize: "13px" } }, s.l), av.map((a, i) => h(Chip, { key: i, c: a.c }, a.t))),
          !s.fin ? h("div", { style: { display: "flex", flexDirection: "column", gap: "8px", marginTop: "10px" } },
            vo && m.estado === "preparacion" ? h(React.Fragment, null,
              h("button", { "data-vo-listo": "1", disabled: trab || pPrep.pendientes > 0 || nChk < CHECK_VO_N, onClick: () => upd({ estado: "listo_venta" }, "Preparación terminada: listo para vender."), style: { ...btn(T, "p"), textAlign: "left" } }, "→ Preparación terminada: listo para vender"),
              pPrep.pendientes || nChk < CHECK_VO_N ? h("div", { style: { fontSize: "12.5px", color: T.inkSoft } }, [nChk < CHECK_VO_N ? `Checklist: faltan ${CHECK_VO_N - nChk} de ${CHECK_VO_N}` : null, pPrep.pendientes ? `${pPrep.pendientes} reparaci${pPrep.pendientes > 1 ? "ones" : "ón"} por hacer` : null].filter(Boolean).join(" · ") + ".") : null) : null,
            vo && ["preparacion", "listo_venta"].includes(m.estado) ? (panel === "vendido"
              ? h(VendidoVO, { T, m, onCancel: () => setPanel(null), onDone: async () => { setPanel(null); setMsg("Marcado como vendido."); await cargar(); onChanged && onChanged(); } })
              : h("button", { "data-vo-vender": "1", onClick: () => setPanel("vendido"), style: { ...btn(T, m.estado === "listo_venta" ? "p" : "s"), textAlign: "left", alignSelf: m.estado === "listo_venta" ? "stretch" : "flex-start" } }, m.estado === "listo_venta" ? "→ Vendido (hay comprador)" : "Vendido antes de terminar la preparación…")) : null,
            m.estado === "senado" ? h(React.Fragment, null,
              h("button", { "data-vn-pagado": "1", disabled: trab, onClick: () => upd({ estado: "pagado", pagado_at: new Date().toISOString() }, "Marcado como pagado: ya se puede montar."), style: { ...btn(T, "p"), textAlign: "left" } }, "→ Pagado (pago completo recibido)"),
              panel === "sinpagar" ? h("div", { style: { display: "flex", gap: "8px", alignItems: "flex-end", flexWrap: "wrap" } }, h(Field, { T, label: "Por qué se empieza sin estar pagado", style: { flex: 1 } }, h("input", { "data-vn-sinpagar-motivo": "1", value: motivo, onChange: (e) => setMotivo(e.target.value), style: I })),
                h("button", { "data-vn-sinpagar-ok": "1", disabled: !motivo.trim() || trab, onClick: async () => { await anotar(m, `Montaje autorizado sin estar pagado: ${motivo.trim()}`); if (await upd({ estado: "en_montaje", montaje_sin_pagar: true })) { setPanel(null); setMotivo(""); } }, style: btn(T, "p") }, "Empezar montaje"), h("button", { onClick: () => setPanel(null), style: btn(T) }, "Cancelar"))
                : h("button", { "data-vn-sinpagar": "1", onClick: () => setPanel("sinpagar"), style: { ...btn(T, "s"), alignSelf: "flex-start", color: T.inkSoft } }, "Empezar montaje sin estar pagado…")) : null,
            m.estado === "pagado" ? h("div", { style: { display: "flex", gap: "8px", alignItems: "flex-end", flexWrap: "wrap" } },
              h(Field, { T, label: "Mecánico asignado" }, h("select", { value: d.mecanico || "", onChange: (e) => setD((x) => ({ ...x, mecanico: e.target.value })), "aria-label": "Mecánico asignado", style: { ...I, width: "auto" } }, h("option", { value: "" }, "—"), MECANICOS.map((x) => h("option", { key: x, value: x }, x)))),
              h("button", { "data-vn-empezar": "1", disabled: trab, onClick: () => upd({ estado: "en_montaje", mecanico: d.mecanico || m.mecanico || null }, "Montaje empezado."), style: btn(T, "p") }, "→ Empezar montaje"),
              vo && !p.pendientes ? h("button", { "data-vo-nada": "1", disabled: trab, onClick: () => upd({ estado: "comp_mecanico" }, "Nada que montar ni reparar: falta la comprobación del mecánico."), style: btn(T, "s") }, "→ Nada que montar: comprobación del mecánico") : null) : null,
            m.estado === "en_montaje" ? h(React.Fragment, null,
              h("button", { "data-vn-fin-montaje": "1", disabled: trab || p.pendientes > 0, onClick: () => upd({ estado: "comp_mecanico" }, "Montaje terminado: falta la comprobación del mecánico."), style: { ...btn(T, "p"), textAlign: "left" } }, "→ Montaje terminado: comprobación del mecánico"),
              p.pendientes ? h("div", { style: { fontSize: "12.5px", color: T.inkSoft } }, vo ? `Quedan ${p.pendientes} trabajo${p.pendientes > 1 ? "s" : ""} (extras o reparaciones) por hacer.` : `Quedan ${p.pendientes} extra${p.pendientes > 1 ? "s" : ""} por montar o desmontar.`) : null) : null,
            m.estado === "comp_mecanico" ? h(Comprobacion, { T, tipo: "mecanico", m, trab, onHecho: comprobar }) : null,
            m.estado === "comp_jefe" ? h(Comprobacion, { T, tipo: "jefe", m, trab, onHecho: comprobar }) : null,
            m.estado === "comp_comercial" ? h(Comprobacion, { T, tipo: "comercial", m, trab, onHecho: comprobar }) : null,
            m.estado === "limpieza" ? h("div", { style: { display: "flex", flexDirection: "column", gap: "8px" } }, ["interior", "exterior"].map((z) => { const at = m[`limpieza_${z}_at`];
              return h("div", { key: z, "data-vn-limpieza": z, style: { display: "flex", gap: "8px", alignItems: "center", flexWrap: "wrap", fontSize: "13.5px" } }, h("b", { style: { width: "80px", textTransform: "capitalize" } }, z),
                at ? h("span", { style: { color: T.ok } }, `✓ ${m[`limpieza_${z}_por`]} · ${fLarga(at)}`)
                  : h(React.Fragment, null, h("input", { value: limp[z], onChange: (e) => setLimp((o) => ({ ...o, [z]: e.target.value })), placeholder: "Quién la ha hecho", "aria-label": `Limpieza ${z} por`, style: { ...I, width: "200px", padding: "6px 8px" } }),
                    h("button", { "data-vn-limpieza-ok": z, disabled: trab || !limp[z].trim(), onClick: () => limpiar(z), style: btn(T, "s") }, "Hecha"))); }),
              p.lavTotal ? h("div", { "data-vn-lav-pend": String(p.lavPend), style: { fontSize: "12.5px", color: p.lavPend ? T.warn : T.ok } }, p.lavPend ? `Además, en lavadero: ${p.lavPend} de ${p.lavTotal} por hacer (márcalos abajo, en «Se hacen en LAVADERO»).` : "✓ Lo de lavadero está hecho.") : null) : null,
            m.estado === "listo" ? h("button", { "data-vn-entregado": "1", disabled: trab, onClick: () => upd({ estado: "entregado", entregado_at: new Date().toISOString() }, "Vehículo entregado."), style: { ...btn(T, "p"), textAlign: "left" } }, "→ Entregado al cliente") : null,
            panel === "mover" ? h("div", { style: { display: "flex", gap: "8px", alignItems: "flex-end", flexWrap: "wrap", background: T.bg, padding: "10px", borderRadius: "10px" } },
              h(Field, { T, label: "Llevar al paso" }, h("select", { "data-vn-mover-destino": "1", value: destino, onChange: (e) => setDestino(e.target.value), style: { ...I, width: "auto" } }, h("option", { value: "" }, "Elige…"), Object.keys(EST).filter((k) => !EST[k].fin && k !== m.estado && (vo || !EST[k].vo)).map((k) => h("option", { key: k, value: k }, vo ? estM({ tipo: "ocasion", estado: k }).l : EST[k].l)))),
              h(Field, { T, label: "Por qué", style: { flex: 1 } }, h("input", { value: motivo, onChange: (e) => setMotivo(e.target.value), style: I })),
              h("button", { "data-vn-mover-ok": "1", disabled: !destino || trab, onClick: async () => { await anotar(m, `Paso cambiado a mano: ${s.l} → ${est(destino).l}${motivo.trim() ? " · " + motivo.trim() : ""}`); if (await upd({ estado: destino })) { setPanel(null); setMotivo(""); setDestino(""); } }, style: btn(T, "p") }, "Cambiar"), h("button", { onClick: () => setPanel(null), style: btn(T) }, "Cancelar"))
            : panel === "cancelar" ? h("div", { style: { display: "flex", gap: "8px", alignItems: "flex-end", flexWrap: "wrap", background: T.bg, padding: "10px", borderRadius: "10px" } },
              h(Field, { T, label: vo && !m.cliente_id ? "Por qué ya no se vende" : "Motivo de la cancelación", style: { flex: 1 } }, h("input", { "data-vn-cancelar-motivo": "1", value: motivo, onChange: (e) => setMotivo(e.target.value), style: I })),
              vo && m.cliente_id ? h("button", { "data-vo-cancelar-venta": "1", disabled: !motivo.trim() || trab, onClick: cancelarVentaVO, style: { ...btn(T), color: CH.rojo.fg } }, "Cancelar venta (vuelve a la venta)")
                : h("button", { "data-vn-cancelar-ok": "1", disabled: !motivo.trim() || trab, onClick: async () => { await anotar(m, vo ? `Ya no se vende: ${motivo.trim()}` : `Venta cancelada: ${motivo.trim()}`); if (await upd({ estado: "cancelado", motivo_cierre: motivo.trim() })) { setPanel(null); setMotivo(""); } }, style: { ...btn(T), color: CH.rojo.fg } }, vo ? "Ya no se vende" : "Cancelar venta"),
              h("button", { onClick: () => setPanel(null), style: btn(T) }, "Volver"))
            : panel === "vendido" ? null
            : h("div", { style: { display: "flex", gap: "8px", flexWrap: "wrap" } },
              h("button", { "data-vn-mover": "1", onClick: () => { setPanel("mover"); setMotivo(""); }, style: { ...btn(T, "s"), color: T.inkSoft } }, "↺ Cambiar de paso…"),
              h("button", { "data-vn-cancelar": "1", onClick: () => { setPanel("cancelar"); setMotivo(""); }, style: { ...btn(T, "s"), color: T.inkSoft } }, vo && !m.cliente_id ? "✕ Ya no se vende…" : "✕ Cancelar la venta…")))
            : h("div", { style: { marginTop: "10px", display: "flex", gap: "8px", alignItems: "center", flexWrap: "wrap" } }, m.estado === "entregado" ? h("span", { style: { fontSize: "13px" } }, `Entregado el ${fLarga(m.entregado_at)}.`) : h("span", { style: { fontSize: "13px" } }, `Motivo: ${m.motivo_cierre || "—"}`),
              h("button", { onClick: async () => { await anotar(m, "Expediente reabierto."); upd({ estado: vo && !m.cliente_id ? "preparacion" : m.pagado_at ? "en_montaje" : "senado", motivo_cierre: null }, "Reabierto."); }, style: btn(T, "s") }, "Reabrir")),
          msg ? h("div", { style: { marginTop: "8px", fontSize: "12.5px", color: /^No se|Indica/.test(msg) ? T.danger : T.ok } }, msg) : null),

        m.estado !== "cancelado" ? h(PlanMontaje, { T, m, onChanged: async () => { await cargar(); onChanged && onChanged(); } }) : null,

        vo ? h(RevisionVO, { T, m, xs, editable: !s.fin, puede: puedeReparar, fin: s.fin, volverSiHaceFalta, onChanged: async () => { await cargar(); onChanged && onChanged(); } }) : null,
        vo ? null : h(ErroresFabrica, { T, m, upd, trab }),

        // ---- extras
        h(Box, { T }, h("div", { style: { display: "flex", justifyContent: "space-between", alignItems: "center", gap: "10px" } }, h(Lbl, { T }, vo ? `Accesorios del comprador · a montar (${progreso(activosTodos).total})` : `Extras a montar (${p.total})`), h("div", { style: { width: "220px" } }, h(Barra, { T, p: vo ? progreso(activosTodos) : p }))),
          vo && !m.cliente_id ? h("div", { style: { fontSize: "12px", color: T.inkSoft, marginBottom: "6px" } }, "Los añade el comercial al marcarlo como vendido, o llegan solos de la factura de venta de BC.") : null,
          !puedeMontar && !s.fin && !(vo && !m.cliente_id) ? h("div", { style: { fontSize: "12px", color: T.inkSoft, marginBottom: "6px" } }, m.estado === "senado" ? "Se podrán marcar como montados cuando el vehículo esté pagado (o se autorice empezar sin pagar)." : m.estado === "pagado" ? "Pulsa “Empezar montaje” para ir marcando lo que se monta." : "Si añades o mandas desmontar algo, el expediente vuelve a montaje.") : null,
          activos.length ? h("table", { style: { width: "100%", borderCollapse: "collapse" } }, h("tbody", null, activos.map((x) => h(React.Fragment, { key: x.id },
            h("tr", { "data-vn-extra": x.descripcion },
              h("td", { style: { ...td, width: "34px" } }, x.estado === "desmontar" ? h("span", { title: "Por desmontar" }, "⤺")
                : h("input", { type: "checkbox", "aria-label": `Montado: ${x.descripcion}`, checked: !!x.montado_at, disabled: s.fin || (!puedeMontar && !x.montado_at), onChange: () => (x.montado_at ? desmarcar(x) : setMontando(x.id)) })),
              h("td", { style: td }, x.codigo ? h("span", { title: "Código de producto en BC", style: { fontFamily: "'JetBrains Mono', monospace", fontSize: "11.5px", color: T.inkSoft, marginRight: "6px" } }, x.codigo) : null,
                h("span", { style: { fontWeight: 700, textDecoration: x.estado === "desmontar" ? "line-through" : "none" } }, x.descripcion), Number(x.cantidad) > 1 ? ` × ${Number(x.cantidad)}` : "",
                x.origen === "incidencia" ? h(Chip, { c: "rojo", style: { marginLeft: "6px" } }, "Incidencia") : null,
                x.estado === "desmontar" ? h(Chip, { c: "rojo", style: { marginLeft: "6px" } }, "Desmontar") : null,
                esNuevo(m, x, xs) && x.origen !== "incidencia" ? h(Chip, { c: "violeta", style: { marginLeft: "6px" } }, `Añadido ${fFecha(x.created_at)} · ${quien(x.created_by)}`) : null,
                x.montado_at ? h("div", { style: { fontSize: "12px", color: T.inkSoft } }, `Montado por ${(x.mecanicos || []).join(", ") || "—"} · ${fLarga(x.montado_at)}`) : null),
              h("td", { style: { ...td, width: "150px" } }, x.montado_at || x.estado !== "activo" ? (x.pieza !== "no_necesita" ? h("span", { style: { fontSize: "12px", color: T.inkSoft } }, (PIEZA.find((q) => q[0] === x.pieza) || ["", ""])[1]) : null)
                : h("select", { value: x.pieza, disabled: s.fin, "aria-label": `Pieza: ${x.descripcion}`, "data-vn-pieza": x.descripcion, onChange: async (e) => { await updX(x.id, { pieza: e.target.value }); cargar(); onChanged && onChanged(); }, style: { ...I, padding: "4px 6px", fontSize: "12.5px", borderColor: x.pieza === "por_pedir" ? CH.ambar.bd : x.pieza === "pedida" ? CH.azul.bd : x.pieza === "recibida" ? CH.verde.bd : T.borderHi } }, (x.pieza === "no_necesita" ? PIEZA : PIEZA_SEL).map(([k, l]) => h("option", { key: k, value: k }, l)))),
              h("td", { style: { ...td, width: "250px", textAlign: "right", whiteSpace: "nowrap" } }, s.fin ? (x.montado_at ? h(Chip, { c: "verde" }, "✓ MONTADO") : null) : x.estado === "desmontar"
                ? h("button", { "data-vn-desmontado": x.descripcion, onClick: () => setDesmontando(x.id), style: { ...btn(T, "s"), fontSize: "11.5px" } }, "Desmontado")
                : h(React.Fragment, null,
                    x.montado_at ? h("span", { "data-vn-montado-ok": x.descripcion, title: "Pulsa para desmarcar", onClick: () => desmarcar(x), style: { cursor: "pointer", marginRight: "8px" } }, h(Chip, { c: "verde" }, "✓ MONTADO"))
                      : h("button", { "data-vn-ya-montado": x.descripcion, disabled: !puedeMontar, title: puedeMontar ? "Marcar como montado (eliges quién lo montó)" : "Se puede marcar cuando el expediente esté en montaje",
                          onClick: () => setMontando(montando === x.id ? null : x.id), style: { ...btn(T, "p"), fontSize: "11.5px", marginRight: "8px", ...(puedeMontar ? { background: CH.verde.fg, borderColor: CH.verde.fg } : { opacity: 0.45 }) } }, "✓ YA MONTADO"),
                    h("button", { "data-vn-quitar": x.descripcion, onClick: () => quitar(x), style: { ...btn(T, "s"), fontSize: "11.5px", color: T.inkSoft } }, "Quitar")))),
            montando === x.id ? h("tr", null, h("td", { colSpan: 4 }, h(ElegirMecanicos, { T, inicial: m.mecanico ? [m.mecanico] : [], onOk: (mecs) => marcarMontado(x, mecs), onCancel: () => setMontando(null) }))) : null,
            desmontando === x.id ? h("tr", null, h("td", { colSpan: 4 }, h(ElegirMecanicos, { T, inicial: m.mecanico ? [m.mecanico] : [], ok: "Marcar desmontado", onOk: (mecs) => marcarDesmontado(x, mecs), onCancel: () => setDesmontando(null) }))) : null)))) : h("div", { style: { fontSize: "13px", color: T.inkFaint } }, "Sin extras."),
          deOficina.length ? h("div", { "data-vn-oficina": String(deOficina.length), style: { marginTop: "12px", border: `1px dashed ${CH.violeta ? CH.violeta.bd : T.border}`, background: CH.violeta ? CH.violeta.bg : T.bg, borderRadius: "10px", padding: "8px 10px" } },
            h("div", { style: { fontSize: "12px", fontWeight: 800, letterSpacing: ".06em", textTransform: "uppercase", color: CH.violeta ? CH.violeta.fg : T.inkSoft, marginBottom: "4px" } }, `Se hacen en OFICINA, antes del montaje (${deOficina.filter((x) => x.montado_at).length}/${deOficina.length})`),
            h("div", { style: { fontSize: "12px", color: T.inkSoft, marginBottom: "4px" } }, "No llevan pieza ni cuentan para el montaje."),
            deOficina.map((x) => h("div", { key: x.id, "data-vn-ofi-extra": x.descripcion, style: { display: "flex", alignItems: "center", gap: "8px", flexWrap: "wrap", padding: "6px 0", borderTop: `1px solid ${CH.violeta ? CH.violeta.bd : T.border}` } },
              h("div", { style: { flex: "1 1 260px" } }, x.codigo ? h("span", { style: { fontFamily: "'JetBrains Mono', monospace", fontSize: "11.5px", color: T.inkSoft, marginRight: "6px" } }, x.codigo) : null,
                h("span", { style: { fontWeight: 700 } }, x.descripcion),
                x.montado_at ? h("div", { style: { fontSize: "12px", color: T.inkSoft } }, `Hecho por ${(x.mecanicos || []).join(", ") || "—"} · ${fLarga(x.montado_at)}`) : null),
              s.fin ? (x.montado_at ? h(Chip, { c: "verde" }, "✓ HECHO") : null)
                : x.montado_at ? h("span", { "data-vn-ofi-ok": x.descripcion, title: "Pulsa para desmarcar", onClick: () => desmarcar(x), style: { cursor: "pointer" } }, h(Chip, { c: "verde" }, "✓ HECHO EN OFICINA"))
                : h("button", { "data-vn-ofi-hecho": x.descripcion, disabled: trab, onClick: () => marcarOfi(x), style: { ...btn(T, "p"), fontSize: "11.5px", background: CH.verde.fg, borderColor: CH.verde.fg } }, "✓ HECHO EN OFICINA"),
              !s.fin ? h("button", { onClick: () => quitar(x), style: { ...btn(T, "s"), fontSize: "11.5px", color: T.inkSoft } }, "Quitar") : null))) : null,
          deLavadero.length ? h("div", { "data-vn-lavadero": String(deLavadero.length), style: { marginTop: "12px", border: `1px dashed ${CH.azul.bd}`, background: CH.azul.bg, borderRadius: "10px", padding: "8px 10px" } },
            h("div", { style: { fontSize: "12px", fontWeight: 800, letterSpacing: ".06em", textTransform: "uppercase", color: CH.azul.fg, marginBottom: "4px" } }, `Se hacen en LAVADERO, en la etapa de limpieza (${deLavadero.filter((x) => x.montado_at).length}/${deLavadero.length})`),
            !puedeLav && !s.fin ? h("div", { style: { fontSize: "12px", color: T.inkSoft, marginBottom: "4px" } }, "No cuentan para terminar el montaje: se marcan cuando el vehículo llegue a limpieza.") : null,
            deLavadero.map((x) => h("div", { key: x.id, "data-vn-lav-extra": x.descripcion, style: { display: "flex", alignItems: "center", gap: "8px", flexWrap: "wrap", padding: "6px 0", borderTop: `1px solid ${CH.azul.bd}` } },
              h("div", { style: { flex: "1 1 260px" } }, x.codigo ? h("span", { style: { fontFamily: "'JetBrains Mono', monospace", fontSize: "11.5px", color: T.inkSoft, marginRight: "6px" } }, x.codigo) : null,
                h("span", { style: { fontWeight: 700 } }, x.descripcion), Number(x.cantidad) > 1 ? ` × ${Number(x.cantidad)}` : "",
                x.montado_at ? h("div", { style: { fontSize: "12px", color: T.inkSoft } }, `Hecho por ${(x.mecanicos || []).join(", ") || "—"} · ${fLarga(x.montado_at)}`) : null),
              s.fin ? (x.montado_at ? h(Chip, { c: "verde" }, "✓ HECHO") : null)
                : x.montado_at ? h("span", { "data-vn-lav-ok": x.descripcion, title: "Pulsa para desmarcar", onClick: () => desmarcar(x), style: { cursor: "pointer" } }, h(Chip, { c: "verde" }, "✓ HECHO EN LAVADERO"))
                : lavPor[x.id] !== undefined ? h(React.Fragment, null,
                    h("input", { "aria-label": `Quién lo ha hecho: ${x.descripcion}`, value: lavPor[x.id], onChange: (e) => setLavPor((o) => ({ ...o, [x.id]: e.target.value })), placeholder: "Quién lo ha hecho", style: { ...I, width: "170px", padding: "5px 8px" } }),
                    h("button", { "data-vn-lav-si": x.descripcion, disabled: trab || !String(lavPor[x.id] || "").trim(), onClick: () => marcarLav(x, String(lavPor[x.id]).trim()), style: btn(T, "p") }, "OK"),
                    h("button", { onClick: () => setLavPor((o) => ({ ...o, [x.id]: undefined })), style: btn(T, "s") }, "×"))
                : h("button", { "data-vn-lav-hecho": x.descripcion, disabled: !puedeLav, title: puedeLav ? "Marcar como hecho en lavadero" : "Se marca en la etapa de limpieza",
                    onClick: () => setLavPor((o) => ({ ...o, [x.id]: (limp.interior || limp.exterior || m.limpieza_interior_por || m.limpieza_exterior_por || "") })), style: { ...btn(T, "p"), fontSize: "11.5px", ...(puedeLav ? { background: CH.verde.fg, borderColor: CH.verde.fg } : { opacity: 0.45 }) } }, "✓ HECHO"),
              !s.fin ? h("button", { onClick: () => quitar(x), style: { ...btn(T, "s"), fontSize: "11.5px", color: T.inkSoft } }, "Quitar") : null))) : null,
          m.de_serie ? h("div", { "data-vn-serie": "1", style: { marginTop: "10px", fontSize: "12.5px", color: T.inkSoft, background: T.bg, borderRadius: "8px", padding: "8px 10px" } },
            h("b", null, "De serie (según la factura, no se montan): "), String(m.de_serie).split("\n").map((l) => l.replace(/^SERIE:\s*/i, "").trim()).filter(Boolean).join(" · ")) : null,
          !s.fin ? h("div", { style: { display: "grid", gridTemplateColumns: "1fr 70px 150px auto", gap: "6px", marginTop: "10px" } },
            h("input", { value: nx.descripcion, onChange: (e) => setNx((o) => ({ ...o, descripcion: e.target.value })), onKeyDown: (e) => { if (e.key === "Enter") addExtra(); }, placeholder: "Nuevo extra (p. ej. Portabicis Thule)", "aria-label": "Nuevo extra", style: I }),
            h("input", { value: nx.cantidad, onChange: (e) => setNx((o) => ({ ...o, cantidad: e.target.value })), inputMode: "decimal", "aria-label": "Cantidad del extra", style: I }),
            h("select", { value: nx.pieza, onChange: (e) => setNx((o) => ({ ...o, pieza: e.target.value })), "aria-label": "Pieza del extra", style: I }, PIEZA_SEL.map(([k, l]) => h("option", { key: k, value: k }, l))),
            h("button", { "data-vn-add-extra": "1", disabled: trab || !nx.descripcion.trim(), onClick: addExtra, style: btn(T, "p") }, "Añadir")) : null,
          fuera.length ? h("div", { style: { marginTop: "10px", fontSize: "12.5px", color: T.inkSoft } }, h("b", null, "Quitados / desmontados: "),
            fuera.map((x) => h("span", { key: x.id, style: { marginRight: "10px" } }, h("span", { style: { textDecoration: "line-through" } }, x.descripcion), x.estado === "desmontado" ? ` (desmontado por ${(x.desmontado_por || []).join(", ")} · ${fFecha(x.desmontado_at)})` : "",
              !s.fin ? h("button", { onClick: () => reponer(x), style: { border: "none", background: "transparent", color: T.rust, cursor: "pointer", fontSize: "12px", fontWeight: 700 } }, "volver a poner") : null))) : null),

        // ---- comprobaciones
        comps.length ? h(Box, { T }, h(Lbl, { T }, "Comprobaciones"),
          comps.map((c) => h("div", { key: c.id, "data-vn-comprobacion": c.tipo, style: { borderTop: `1px solid ${T.border}`, padding: "8px 0", fontSize: "13.5px" } },
            h("div", { style: { display: "flex", gap: "8px", alignItems: "center", flexWrap: "wrap" } }, h("b", null, COMP_TIPO[c.tipo]), h(Chip, { c: c.resultado === "ok" ? "verde" : "rojo" }, c.resultado === "ok" ? "OK" : "Incidencias"),
              h("span", null, `Hecha por ${c.hecho_por} · ${fLarga(c.at)}`), h("span", { style: { fontSize: "12px", color: T.inkSoft } }, `registrada por ${quien(c.registrado_por)}`)),
            c.notas ? h("div", { style: { fontSize: "13px", marginTop: "4px" } }, c.notas) : null,
            c.checklist ? h("div", { style: { fontSize: "12px", color: T.inkSoft, marginTop: "4px" } }, Object.entries(c.checklist).filter(([, v]) => v === "falla").map(([k]) => "✗ " + k).join(" · ") || "Checklist completo sin fallos") : null))) : null,

        // ---- limpieza (si ya se hizo)
        m.limpieza_interior_at || m.limpieza_exterior_at ? h(Box, { T }, h(Lbl, { T }, "Limpieza"), ["interior", "exterior"].map((z) => h("div", { key: z, style: { fontSize: "13.5px" } }, h("b", { style: { textTransform: "capitalize" } }, z + ": "), m[`limpieza_${z}_at`] ? `${m[`limpieza_${z}_por`]} · ${fLarga(m[`limpieza_${z}_at`])}` : "pendiente"))) : null,

        // ---- bitácora
        h(Bitacora, { T, montaje_id: m.id, cliente_id: m.cliente_id || null, titulo: "Bitácora del expediente", recargar: bitKey }),

        // ---- datos
        h(Box, { T }, h(Lbl, { T }, "Datos del expediente"),
          h("div", { style: { display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: "8px" } },
            h(Field, { T, label: "Modelo" }, h("input", { value: d.modelo, onChange: (e) => setD((x) => ({ ...x, modelo: e.target.value })), style: I })),
            h(Field, { T, label: "Bastidor" }, h("input", { "data-vn-bastidor": "1", value: d.bastidor, onChange: (e) => setD((x) => ({ ...x, bastidor: e.target.value })), style: { ...I, fontFamily: "'JetBrains Mono', monospace" } })),
            h(Field, { T, label: "Matrícula" }, h("input", { value: d.matricula, onChange: (e) => setD((x) => ({ ...x, matricula: e.target.value })), style: I })),
            h(Field, { T, label: "Comercial" }, h("select", { value: d.comercial, onChange: (e) => setD((x) => ({ ...x, comercial: e.target.value })), style: I }, h("option", { value: "" }, "—"), COMERCIALES.map((c) => h("option", { key: c, value: c }, c)))),
            h(Field, { T, label: "Mecánico asignado" }, h("select", { value: d.mecanico, onChange: (e) => setD((x) => ({ ...x, mecanico: e.target.value })), style: I }, h("option", { value: "" }, "—"), MECANICOS.map((c) => h("option", { key: c, value: c }, c)))),
            h(Field, { T, label: "Entrega comprometida" }, h("input", { type: "date", value: d.fecha_entrega || "", onChange: (e) => setD((x) => ({ ...x, fecha_entrega: e.target.value })), style: I })),
            h(Field, { T, label: "Notas", style: { gridColumn: "1 / -1" } }, h("textarea", { rows: 2, value: d.notas, onChange: (e) => setD((x) => ({ ...x, notas: e.target.value })), style: { ...I, resize: "vertical" } }))),
          h("button", { "data-vn-guardar": "1", onClick: guardarDatos, disabled: trab, style: { ...btn(T, "p"), marginTop: "10px" } }, "Guardar datos")),

        h(Box, { T }, h(Lbl, { T }, "Cambios automáticos · estados, extras y comprobaciones"),
          h("ol", { style: { listStyle: "none", margin: 0, padding: 0, display: "flex", flexDirection: "column", gap: "9px", fontSize: "13px" } },
            ev.map((e) => h("li", { key: e.id, style: { display: "grid", gridTemplateColumns: "84px 1fr", gap: "8px" } }, h("span", { style: { color: T.inkSoft } }, fFechaHora(e.at)), h("span", null, h("b", null, quien(e.autor)), " · ", textoEventoM(e))))))));
  }

  window.AcllarMontajes = MontajesView;
  window.AcllarMontajes.VistaPreviaHoja = VistaPreviaHoja; // la usa también la hoja de trabajo de las garantías
  window.AcllarOcasion = (props) => h(MontajesView, { ...props, tipo: "ocasion" });
  window.AcllarMontajes._test = { EST, progreso, avisos, textoEventoM, opcionesDia, proponerReparto, planInfo };
})();
