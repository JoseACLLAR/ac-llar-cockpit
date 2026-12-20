// taller-fuera.js  ---  TALLER → Fuera del taller
// Vehículos (de la flota de alquiler o de clientes) que están ahora en un taller externo: Villena Motor, Nemesio Fiat,
// Ferto Silla, Ferto Torrent, Talleres Romisa, Ford (u otro). Por qué fue, estado actual y último contacto.
// Cada contacto con el taller queda en el historial (crm_eventos con fuera_id; el trigger fuera_contacto actualiza
// el «último contacto» y el estado actual). Aviso a los 5 días sin contacto. Nada se borra: «Ha vuelto» o «Anular».
// Si se enlaza un caso o una garantía, su bitácora recoge la salida, los contactos y la vuelta.
// Tabla: vehiculos_fuera. Se carga después de taller-crm.js y usa sus piezas (window.AcllarCRM._ui).
(function () {
  if (!window.React || !window.AcllarCRM || !window.AcllarCRM._ui) return;
  const U = window.AcllarCRM._ui;
  const { h, CH, Chip, btn, inp, Lbl, Box, Field, Seg, Drawer, sb, quien, fFecha, fFechaHora, nombreCli, normMat, asVeh, vehTxt, vehDeBC,
    buscarClientes, ResultadoCliente, qSafe, NombreLink, ChipNueva, esNueva, toLocalInput, fromLocalInput } = U;
  const { useState, useEffect, useRef } = React;

  const TALLERES = ["Villena Motor", "Nemesio Fiat", "Ferto Silla", "Ferto Torrent", "Talleres Romisa", "Ford"];
  const VIAS = [["telefono", "Teléfono"], ["whatsapp", "WhatsApp"], ["email", "Email"], ["persona", "En persona"]];
  const viaLbl = (k) => (VIAS.find((x) => x[0] === k) || [k, k || ""])[1];
  const DIAS_AVISO = 5;
  const CASO_FIN = ["retirado", "retiradas", "concluido", "descartado", "cerrado", "rechazado", "sin_respuesta", "recibida_cliente", "en_garantias"];
  const GAR_FIN = ["cerrada", "descartada", "rechazada", "recibida_cliente"];
  const CAMPOS = { taller: "Taller", salida: "Salió", prevista: "Vuelta prevista", motivo: "Por qué fue", estado_actual: "Estado actual", caso_id: "Caso", garantia_id: "Garantía", vehiculo: "Vehículo", ac: "Flota", cliente_id: "Cliente", origen: "Tipo", vuelto_at: "Volvió", nota_cierre: "Nota" };

  const hoyISO = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };
  const dias = (x) => { if (!x) return null; const d = new Date(String(x).length <= 10 ? x + "T00:00:00" : x); const a = new Date(); a.setHours(0, 0, 0, 0); const b = new Date(d); b.setHours(0, 0, 0, 0); return Math.round((a - b) / 864e5); };
  const sinContacto = (f) => dias(f.ultimo_contacto_at || f.salida);
  const conAviso = (f) => f.estado === "fuera" && sinContacto(f) >= DIAS_AVISO;
  const nDias = (n) => (n === 0 ? "hoy" : n === 1 ? "1 día" : `${n} días`);
  const vehDe = (f) => { const v = f.vehiculo || {}; return [f.ac, v.modelo, v.matricula ? normMat(v.matricula) : null].filter(Boolean).join(" · ") || "Vehículo"; };
  const quienEs = (f) => (f.origen === "flota" ? "Flota de alquiler" : f.cliente ? nombreCli(f.cliente) : f.origen === "cliente" ? "Cliente" : "Otro");
  const SEL = "*, cliente:crm_clientes(id,nombre,apellidos,telefono,movil,bc_no), caso:crm_casos(id,tipo,consulta,estado,created_at), garantia:garantias(id,numero,estado)";

  // ---------- elegir taller ----------
  function ElegirTaller({ T, value, onChange }) {
    const otro = value && !TALLERES.includes(value);
    const [libre, setLibre] = useState(otro);
    return h("div", { style: { display: "flex", flexWrap: "wrap", gap: "6px", alignItems: "center" } },
      TALLERES.map((t) => h("button", { key: t, type: "button", "data-fuera-taller": t, onClick: () => { setLibre(false); onChange(t); }, style: value === t ? btn(T, "p") : btn(T, "s") }, t)),
      h("button", { type: "button", "data-fuera-taller-otro": "1", onClick: () => { setLibre(true); if (!otro) onChange(""); }, style: libre ? btn(T, "p") : btn(T, "s") }, "Otro…"),
      libre ? h("input", { "aria-label": "Otro taller", value: otro ? value : "", onChange: (e) => onChange(e.target.value), placeholder: "Nombre del taller", style: { ...inp(T), width: "220px" } }) : null);
  }

  // ---------- casos y garantías abiertos del cliente ----------
  function useAbiertos(clienteId) {
    const [x, setX] = useState({ casos: [], gars: [] });
    useEffect(() => { let vivo = true; if (!clienteId) { setX({ casos: [], gars: [] }); return; }
      Promise.all([sb().from("crm_casos").select("id,tipo,consulta,estado,created_at").eq("cliente_id", clienteId).eq("archivado", false).order("created_at", { ascending: false }).limit(30),
        sb().from("garantias").select("id,numero,estado,descripcion").eq("cliente_id", clienteId).order("created_at", { ascending: false }).limit(30)])
        .then(([a, b]) => { if (vivo) setX({ casos: (a.data || []).filter((c) => !CASO_FIN.includes(c.estado)), gars: (b.data || []).filter((g) => !GAR_FIN.includes(g.estado)) }); });
      return () => { vivo = false; }; }, [clienteId]);
    return x;
  }
  const casoTxt = (c) => `Caso del ${fFecha(c.created_at)} · ${String(c.consulta || c.tipo || "").split("\n")[0].slice(0, 60)}`;
  function ElegirEnlace({ T, ab, casoId, garId, onChange }) {
    if (!ab.casos.length && !ab.gars.length) return null;
    const val = garId ? "g:" + garId : casoId ? "c:" + casoId : "";
    return h(Field, { T, label: "Enlazar con un caso o una garantía abiertos (su bitácora recogerá la salida, los contactos y la vuelta)" },
      h("select", { "data-fuera-enlace": "1", value: val, onChange: (e) => { const v = e.target.value; onChange(v.startsWith("c:") ? v.slice(2) : null, v.startsWith("g:") ? v.slice(2) : null); }, style: inp(T) },
        h("option", { value: "" }, "— Sin enlazar —"),
        ab.gars.map((g) => h("option", { key: g.id, value: "g:" + g.id }, `Garantía ${g.numero}${g.descripcion ? " · " + String(g.descripcion).split("\n")[0].slice(0, 50) : ""}`)),
        ab.casos.map((c) => h("option", { key: c.id, value: "c:" + c.id }, casoTxt(c)))));
  }

  // ---------- formulario de contacto ----------
  function Contacto({ T, f, inicial, onGuardar, guardando, onChange }) {
    const [c, setC] = useState({ via: "telefono", con: "", dicho: "", cuando: toLocalInput ? toLocalInput(new Date()) : "" });
    const set = (k) => (e) => setC((x) => ({ ...x, [k]: e.target.value }));
    useEffect(() => { if (onChange) onChange(c); }, [c]);
    const I = inp(T);
    return h("div", { "data-fuera-contacto": "1", style: { display: "flex", flexDirection: "column", gap: "8px" } },
      h(Seg, { T, opts: VIAS, value: c.via, onChange: (v) => setC((x) => ({ ...x, via: v })) }),
      h("div", { style: { display: "grid", gridTemplateColumns: "1fr 210px", gap: "8px" } },
        h(Field, { T, label: "Con quién hablaste" }, h("input", { "aria-label": "Con quién", value: c.con, onChange: set("con"), placeholder: "p. ej. Juan, recepción", style: I })),
        h(Field, { T, label: "Cuándo" }, h("input", { type: "datetime-local", "aria-label": "Cuándo", value: c.cuando, onChange: set("cuando"), style: I }))),
      h(Field, { T, label: "Qué te dijeron (pasa a ser el estado actual del vehículo)" }, h("textarea", { "aria-label": "Qué te dijeron", rows: 2, value: c.dicho, onChange: set("dicho"), placeholder: "p. ej. Esperando la pieza; desmontado; listo para recoger el martes", style: { ...I, resize: "vertical" } })),
      onChange ? null : h("div", { style: { display: "flex", justifyContent: "flex-end" } },
        h("button", { "data-fuera-contacto-ok": "1", disabled: guardando || !c.dicho.trim(), onClick: async () => { if (await onGuardar(c)) setC((x) => ({ ...x, con: "", dicho: "", cuando: toLocalInput ? toLocalInput(new Date()) : "" })); }, style: btn(T, "p") }, guardando ? "Guardando…" : "Apuntar contacto")));
  }
  // Inserta el contacto: el trigger actualiza el «último contacto» y, si es el más reciente, el estado actual del vehículo.
  const apuntarContacto = (f, c) => {
    const cuando = c.cuando && fromLocalInput ? fromLocalInput(c.cuando) : null;
    const texto = `${f.taller} · ${viaLbl(c.via)}${c.con.trim() ? " con " + c.con.trim() : ""}: ${c.dicho.trim()}`;
    return sb().from("crm_eventos").insert({ fuera_id: f.id, cliente_id: f.cliente_id || null, caso_id: f.caso_id || null, garantia_id: f.garantia_id || null, tipo: "bitacora", texto,
      detalle: { clase: "nota", contacto: true, via: c.via, con: c.con.trim(), dicho: c.dicho.trim(), estado: c.dicho.trim(), cuando } }); // lo que te dijeron es el estado actual
  };

  // =====================================================================
  function FueraView({ T, F, flota }) {
    const [lista, setLista] = useState([]); const [cargando, setCargando] = useState(true); const [error, setError] = useState("");
    const [vista, setVista] = useState("fuera"); const [taller, setTaller] = useState(""); const [txt, setTxt] = useState("");
    const [abierto, setAbierto] = useState(null); const [nuevo, setNuevo] = useState(false); const [fichaId, setFichaId] = useState(null);
    const [hecho, setHecho] = useState(null); // { f, txt } tras «YA VOLVIÓ», con opción de deshacer
    const yaVolvio = async (e, f) => { e.stopPropagation();
      const { error } = await sb().from("vehiculos_fuera").update({ estado: "vuelto", vuelto_at: hoyISO() }).eq("id", f.id);
      setHecho(error ? { txt: "No se pudo marcar: " + error.message, err: true } : { f, txt: `${vehDe(f)} ha vuelto de ${f.taller} (hoy). Pasa a «Vueltos».` }); cargar(); };
    const deshacer = async () => { const f = hecho && hecho.f; if (!f) return;
      const { error } = await sb().from("vehiculos_fuera").update({ estado: "fuera", vuelto_at: null }).eq("id", f.id);
      setHecho(error ? { txt: "No se pudo deshacer: " + error.message, err: true } : null); cargar(); };
    const rol = window.acllarCloud && window.acllarCloud.rol ? window.acllarCloud.rol() : null;
    const sinAcceso = rol && !["admin", "taller"].includes(rol);
    const cargar = async () => {
      if (!sb() || sinAcceso) { setCargando(false); return; }
      const { data, error } = await sb().from("vehiculos_fuera").select(SEL).order("salida", { ascending: true }).limit(2000);
      if (error) setError("No se pudo cargar la lista: " + error.message); else { setLista(data || []); setError(""); }
      setCargando(false);
    };
    useEffect(() => { cargar(); const t = setInterval(cargar, 60000); return () => clearInterval(t); }, []);
    if (sinAcceso) return h("div", { style: { background: T.surface, border: `1px dashed ${T.border}`, borderRadius: "14px", padding: "36px", textAlign: "center", color: T.inkSoft } }, "Tu cuenta no tiene acceso a esta pestaña.");
    const est = vista === "fuera" ? "fuera" : vista === "vueltos" ? "vuelto" : "anulado";
    const q = txt.trim().toLowerCase();
    const base = lista.filter((f) => f.estado === est && (!q || [vehDe(f), f.vehiculo && f.vehiculo.bastidor, f.taller, f.motivo, f.estado_actual, quienEs(f)].join(" ").toLowerCase().includes(q)));
    const filas = base.filter((f) => !taller || f.taller === taller)
      .sort((a, b) => est === "fuera" ? (conAviso(b) - conAviso(a)) || String(a.salida).localeCompare(String(b.salida)) : String(b.vuelto_at || b.updated_at).localeCompare(String(a.vuelto_at || a.updated_at)));
    const fuera = lista.filter((f) => f.estado === "fuera");
    const avisos = fuera.filter(conAviso).length;
    const talleresVista = [...new Set([...TALLERES.filter((t) => base.some((f) => f.taller === t)), ...base.map((f) => f.taller)])];
    const th = { fontSize: "11px", letterSpacing: ".08em", textTransform: "uppercase", color: T.inkSoft, fontWeight: 700, padding: "10px 12px", textAlign: "left", borderBottom: `1.5px solid ${T.border}` };
    const td = { padding: "10px 12px", borderBottom: `1px solid ${T.border}`, fontSize: "13.5px", verticalAlign: "top" };
    const corto = (s, n) => { const x = String(s || ""); return x.length > n ? x.slice(0, n) + "…" : x || "—"; };
    return h("div", { "data-fuera": "1", style: { fontFamily: F.body, color: T.ink, display: "flex", flexDirection: "column", gap: "16px" } },
      h("div", { style: { display: "flex", flexWrap: "wrap", gap: "12px", alignItems: "center" } },
        h("input", { type: "search", value: txt, onChange: (e) => setTxt(e.target.value), "aria-label": "Buscar vehículo fuera", placeholder: "Buscar por AC-xxx, matrícula, modelo, cliente, taller o motivo", style: { ...inp(T), flex: "1 1 420px", height: "46px", borderRadius: "12px" } }),
        h("button", { "data-fuera-nuevo": "1", onClick: () => setNuevo(true), style: { ...btn(T, "p"), height: "46px", padding: "0 20px", fontSize: "15px" } }, "+ Vehículo fuera")),
      h("div", { style: { display: "flex", flexWrap: "wrap", gap: "10px", alignItems: "center", justifyContent: "space-between" } },
        h(Seg, { T, opts: [["fuera", `Fuera ahora (${fuera.length})`], ["vueltos", "Vueltos"], ["anulados", "Anulados"]], value: vista, onChange: (v) => { setVista(v); setTaller(""); } }),
        vista === "fuera" && avisos ? h(Chip, { c: "ambar" }, `${avisos} sin contacto hace ${DIAS_AVISO} días o más`) : null),
      talleresVista.length > 1 ? h("div", { "data-fuera-filtro": "1", style: { display: "flex", flexWrap: "wrap", gap: "6px" } },
        h("button", { onClick: () => setTaller(""), style: !taller ? btn(T, "p") : btn(T, "s") }, `Todos (${base.length})`),
        talleresVista.map((t) => h("button", { key: t, "data-fuera-filtro-taller": t, onClick: () => setTaller(t), style: taller === t ? btn(T, "p") : btn(T, "s") }, `${t} (${base.filter((f) => f.taller === t).length})`))) : null,
      error ? h("div", { style: { color: T.danger, fontSize: "13px" } }, error) : null,
      hecho ? h("div", { "data-fuera-hecho": "1", style: { display: "flex", gap: "10px", alignItems: "center", flexWrap: "wrap", background: hecho.err ? CH.rojo.bg : CH.verde.bg, border: `1px solid ${hecho.err ? CH.rojo.bd : CH.verde.bd}`, borderRadius: "10px", padding: "8px 12px", fontSize: "13.5px" } },
        h("span", null, hecho.txt), hecho.f ? h("button", { "data-fuera-deshacer": "1", onClick: deshacer, style: btn(T, "s") }, "Deshacer") : null,
        h("button", { onClick: () => setHecho(null), "aria-label": "Cerrar aviso", style: { marginLeft: "auto", border: "none", background: "transparent", cursor: "pointer", fontSize: "18px", color: T.inkSoft } }, "×")) : null,
      cargando ? h("div", { style: { color: T.inkFaint, fontSize: "13px" } }, "Cargando…")
        : !filas.length ? h("div", { style: { background: T.surface, border: `1px solid ${T.border}`, borderRadius: "14px", padding: "28px", textAlign: "center", color: T.inkSoft } },
            vista === "fuera" ? "No hay ningún vehículo fuera del taller. Pulsa «+ Vehículo fuera» cuando salga uno." : vista === "vueltos" ? "Todavía no ha vuelto ninguno." : "No hay registros anulados.")
        : h("div", { style: { background: T.surface, border: `1px solid ${T.border}`, borderRadius: "14px", overflowX: "auto" } }, h("table", { style: { width: "100%", borderCollapse: "collapse", minWidth: "1080px" } },
          h("thead", null, h("tr", null, ["Vehículo", "Taller", vista === "fuera" ? "Fuera desde" : "Salió → volvió", "Por qué fue", "Estado actual", "Último contacto", ...(vista === "fuera" ? [""] : [])].map((x) => h("th", { key: x, style: th }, x)))),
          h("tbody", null, filas.map((f) => { const av = conAviso(f), sc = sinContacto(f);
            return h("tr", { key: f.id, "data-fuera-fila": vehDe(f), className: "acl-fila" + (esNueva(f) ? " acl-es-nueva" : ""), onClick: () => setAbierto(f.id), style: { cursor: "pointer", background: av ? CH.ambar.bg : undefined } },
              h("td", { style: { ...td, position: "relative" } }, esNueva(f) ? h(ChipNueva, { x: f }) : null, h("div", { style: { fontWeight: 800 } }, vehDe(f)),
                h("div", { style: { fontSize: "12.5px", color: T.inkSoft } }, f.origen === "cliente" && f.cliente ? h(NombreLink, { c: f.cliente, onCliente: setFichaId }) : quienEs(f),
                  f.garantia ? ` · Garantía ${f.garantia.numero}` : f.caso ? " · con caso" : "")),
              h("td", { style: td }, h(Chip, { c: "azul" }, f.taller)),
              h("td", { style: td }, vista === "fuera" ? h(React.Fragment, null, fFecha(f.salida), h("div", { style: { fontSize: "12px", color: T.inkSoft } }, nDias(dias(f.salida)), f.prevista ? ` · vuelta prevista ${fFecha(f.prevista)}` : ""))
                : `${fFecha(f.salida)} → ${f.vuelto_at ? fFecha(f.vuelto_at) : "—"}`),
              h("td", { style: { ...td, maxWidth: "220px" } }, corto(f.motivo, 110)),
              h("td", { style: { ...td, maxWidth: "220px" } }, corto(f.estado_actual, 110)),
              h("td", { style: { ...td, maxWidth: "260px" } }, f.ultimo_contacto_at ? h(React.Fragment, null,
                  h("div", { style: { fontWeight: 700 } }, fFechaHora(f.ultimo_contacto_at), h("span", { style: { fontWeight: 400, color: T.inkSoft } }, ` · ${viaLbl(f.ultimo_contacto_via)}${f.ultimo_contacto_con ? " con " + f.ultimo_contacto_con : ""}`)),
                  h("div", { style: { fontSize: "12.5px" } }, corto(f.ultimo_contacto_txt, 100)))
                  : h("span", { style: { color: T.inkSoft } }, "Sin contactos todavía"),
                av ? h("div", { style: { marginTop: "4px" } }, h(Chip, { c: "ambar" }, `${sc} días sin contacto`)) : null),
              vista === "fuera" ? h("td", { style: { ...td, verticalAlign: "middle", whiteSpace: "nowrap" } },
                h("button", { "data-fuera-ya-volvio": vehDe(f), onClick: (e) => yaVolvio(e, f), title: "Marcar que ha vuelto hoy (se puede deshacer)", style: { ...btn(T, "p"), background: CH.verde.fg, borderColor: CH.verde.fg, fontSize: "12.5px" } }, "✓ YA VOLVIÓ")) : null); })))),
      nuevo ? h(NuevoFuera, { T, F, flota, onClose: () => setNuevo(false), onCreated: (f) => { setNuevo(false); cargar(); setAbierto(f.id); } }) : null,
      abierto ? h(FichaFuera, { T, F, id: abierto, onClose: () => { setAbierto(null); cargar(); }, onChanged: cargar, onCliente: setFichaId }) : null,
      fichaId && window.AcllarGarantias && window.AcllarGarantias.FichaCliente ? h(window.AcllarGarantias.FichaCliente, { T, F, id: fichaId, onClose: () => setFichaId(null), onChanged: cargar }) : null);
  }

  // ---------- alta ----------
  function NuevoFuera({ T, F, flota, onClose, onCreated }) {
    const [origen, setOrigen] = useState("flota");
    const [qf, setQf] = useState(""); const [ac, setAc] = useState(null);
    const [q, setQ] = useState(""); const [res, setRes] = useState([]); const [sel, setSel] = useState(null);
    const [vi, setVi] = useState(-1);
    const [v, setV] = useState({ modelo: "", matricula: "", bastidor: "" });
    const [d, setD] = useState({ taller: "", salida: hoyISO(), prevista: "", motivo: "" });
    const [enl, setEnl] = useState({ caso_id: null, garantia_id: null });
    const [cont, setCont] = useState(null); // datos del primer contacto (opcional)
    const [err, setErr] = useState(""); const [guardando, setGuardando] = useState(false);
    const t = useRef(null); const I = inp(T);
    useEffect(() => { clearTimeout(t.current); if (sel || origen !== "cliente" || qSafe(q).length < 2) { setRes([]); return; } t.current = setTimeout(async () => { try { setRes(await buscarClientes(q)); } catch (e) {} }, 300); }, [q, sel, origen]);
    const cliCRM = sel && sel.tipo === "crm" ? sel.c : null;
    const ab = useAbiertos(cliCRM && cliCRM.id);
    // Vehículos del cliente: los de su ficha del CRM y los que tiene en BC (productos de servicio), como en Casos y Garantías
    const noBC = sel ? (sel.tipo === "crm" ? sel.c.bc_no : sel.bc.no) : null;
    const [vehBC, setVehBC] = useState([]);
    useEffect(() => { let vivo = true; setVehBC([]); if (!noBC) return;
      sb().from("bc_productos_servicio").select("*").eq("cliente_no", noBC).eq("activo", true).then(({ data }) => { if (vivo) setVehBC(data || []); }); return () => { vivo = false; }; }, [noBC]);
    const own = cliCRM ? (cliCRM.vehiculos || []).map(asVeh).filter((x) => x.modelo || x.matricula) : [];
    const vsCli = [...own, ...vehBC.filter((p) => !own.some((v) => v.bc_ps === p.no || (normMat(v.matricula) && normMat(v.matricula) === normMat(p.serie)))).map(vehDeBC)];
    useEffect(() => { setEnl({ caso_id: null, garantia_id: null }); setVi(-1); }, [sel]);
    useEffect(() => { setVi(vsCli.length === 1 ? 0 : -1); }, [sel, vsCli.length]); // con un solo vehículo, ya elegido
    const flotaF = (flota || []).filter((x) => !qf.trim() || [x.id, x.model, x.plate, x.brand].join(" ").toLowerCase().includes(qf.trim().toLowerCase())).slice(0, 12);
    const setDd = (k) => (e) => setD((x) => ({ ...x, [k]: e.target.value }));
    const setVv = (k) => (e) => setV((x) => ({ ...x, [k]: e.target.value }));
    const guardar = async () => {
      setErr("");
      if (!d.taller.trim()) { setErr("Elige el taller."); return; }
      let row = { origen, taller: d.taller.trim(), salida: d.salida || hoyISO(), prevista: d.prevista || null, motivo: d.motivo.trim() || null, caso_id: enl.caso_id, garantia_id: enl.garantia_id };
      setGuardando(true);
      try {
        if (origen === "flota") {
          if (!ac) throw new Error("Elige el vehículo de la flota.");
          row = { ...row, ac: ac.id, vehiculo: { modelo: [ac.brand, ac.model].filter(Boolean).join(" "), matricula: normMat(ac.plate || ""), bastidor: normMat(ac.vin || "") } };
        } else if (origen === "cliente") {
          if (!sel) throw new Error("Elige el cliente.");
          let clienteId;
          if (sel.tipo === "crm") clienteId = sel.c.id;
          else { const ex = await sb().from("crm_clientes").select("id").eq("bc_no", sel.bc.no).maybeSingle();
            if (ex.data) clienteId = ex.data.id;
            else { const b = sel.bc; const ins = await sb().from("crm_clientes").insert({ bc_no: b.no, nombre: b.nombre || "(sin nombre)", telefono: b.telefono, movil: b.movil || null, email: b.email, direccion: b.direccion, cp: b.cp, ciudad: b.ciudad, provincia: b.provincia, nif: b.nif }).select("id").single(); if (ins.error) throw ins.error; clienteId = ins.data.id; } }
          const veh = vi >= 0 && vsCli[vi] ? vsCli[vi] : v;
          if (!String(veh.modelo || "").trim() && !String(veh.matricula || "").trim()) throw new Error("Indica el vehículo (modelo o matrícula).");
          row = { ...row, cliente_id: clienteId, vehiculo: { modelo: String(veh.modelo || "").trim(), matricula: normMat(veh.matricula), bastidor: normMat(veh.bastidor), ...(veh.bc_ps ? { bc_ps: veh.bc_ps } : {}) } };
        } else {
          if (!v.modelo.trim() && !v.matricula.trim()) throw new Error("Indica el vehículo (modelo o matrícula).");
          row = { ...row, vehiculo: { modelo: v.modelo.trim(), matricula: normMat(v.matricula), bastidor: normMat(v.bastidor) } };
        }
        const r = await sb().from("vehiculos_fuera").insert(row).select("*").single();
        if (r.error) throw r.error;
        if (cont && cont.dicho.trim()) { const c = await apuntarContacto(r.data, cont); if (c.error) throw c.error; }
        onCreated(r.data);
      } catch (e) { setErr("No se pudo guardar: " + (e.message || e)); setGuardando(false); }
    };
    return h("div", { role: "dialog", "aria-label": "Vehículo fuera del taller", style: { position: "fixed", inset: 0, zIndex: 1250, display: "flex", alignItems: "flex-start", justifyContent: "center", overflowY: "auto", padding: "30px 12px" } },
      h("div", { onClick: onClose, style: { position: "fixed", inset: 0, background: "rgba(15,27,46,.35)" } }),
      h("div", { style: { position: "relative", width: "min(760px, 100%)", background: T.surface, borderRadius: "16px", border: `1px solid ${T.border}`, padding: "22px", display: "flex", flexDirection: "column", gap: "14px", fontFamily: F.body, color: T.ink } },
        h("div", { style: { display: "flex", justifyContent: "space-between", alignItems: "center" } }, h("div", { style: { fontFamily: F.display, fontSize: "22px", fontWeight: 800 } }, "Vehículo fuera del taller"), h("button", { onClick: onClose, "aria-label": "Cerrar", style: { border: "none", background: "transparent", cursor: "pointer", fontSize: "22px", color: T.inkSoft } }, "×")),
        h(Lbl, { T }, "Vehículo"),
        h(Seg, { T, opts: [["flota", "De la flota de alquiler"], ["cliente", "De un cliente"], ["otro", "Otro"]], value: origen, onChange: (o) => { setOrigen(o); setSel(null); setAc(null); } }),
        origen === "flota" ? (ac ? h("div", { style: { display: "flex", justifyContent: "space-between", alignItems: "center", background: T.bg, borderRadius: "10px", padding: "10px 12px" } }, h("b", null, `${ac.id} · ${[ac.brand, ac.model].filter(Boolean).join(" ")} · ${ac.plate || "—"}`), h("button", { onClick: () => setAc(null), style: btn(T, "s") }, "Cambiar"))
            : h("div", null, h("input", { "aria-label": "Buscar en la flota", value: qf, onChange: (e) => setQf(e.target.value), placeholder: (flota || []).length ? "AC-xxx, modelo o matrícula" : "La flota no está disponible en esta cuenta: usa «Otro»", style: I }),
              h("div", { style: { display: "flex", flexWrap: "wrap", gap: "6px", marginTop: "6px" } }, flotaF.map((x) => h("button", { key: x.id, "data-fuera-ac": x.id, onClick: () => setAc(x), style: btn(T, "s") }, `${x.id} · ${x.model || x.brand || ""} · ${x.plate || "—"}`)))))
        : origen === "cliente" ? h(React.Fragment, null,
            sel ? h("div", { style: { display: "flex", justifyContent: "space-between", alignItems: "center", background: T.bg, borderRadius: "10px", padding: "10px 12px" } }, h("b", null, sel.tipo === "crm" ? nombreCli(sel.c) : sel.bc.nombre), h("button", { onClick: () => setSel(null), style: btn(T, "s") }, "Cambiar"))
              : h(React.Fragment, null, h("input", { type: "search", value: q, onChange: (e) => setQ(e.target.value), "aria-label": "Buscar cliente", placeholder: "Nombre, teléfono, email, NIF o matrícula (busca en el CRM y en BC)", style: I }),
                res.length ? h("div", { style: { border: `1px solid ${T.border}`, borderRadius: "10px", overflow: "hidden" } }, res.map((r) => h(ResultadoCliente, { key: r.k, T, r, cta: "Usar", onPick: setSel }))) : null),
            sel && vsCli.length ? h("div", { style: { fontSize: "12px", fontWeight: 800, color: T.inkSoft } }, "Vehículos de este cliente") : null,
            sel && vsCli.length ? h("div", { style: { display: "flex", flexWrap: "wrap", gap: "6px" } }, vsCli.map((x, i) => h("button", { key: i, "data-fuera-vehcli": i, onClick: () => setVi(i), style: vi === i ? btn(T, "p") : btn(T, "s") }, vehTxt(x))),
              h("button", { onClick: () => setVi(-1), style: vi === -1 ? btn(T, "p") : btn(T, "s") }, "Otro vehículo")) : null,
            sel && (vi === -1 || !vsCli.length) ? h("div", { style: { display: "grid", gridTemplateColumns: "1.4fr 1fr 1.4fr", gap: "8px" } },
              h(Field, { T, label: "Modelo" }, h("input", { "aria-label": "Modelo", value: v.modelo, onChange: setVv("modelo"), style: I })),
              h(Field, { T, label: "Matrícula" }, h("input", { "aria-label": "Matrícula", value: v.matricula, onChange: setVv("matricula"), style: I })),
              h(Field, { T, label: "Bastidor" }, h("input", { "aria-label": "Bastidor", value: v.bastidor, onChange: setVv("bastidor"), style: { ...I, fontFamily: "'JetBrains Mono', monospace" } }))) : null,
            h(ElegirEnlace, { T, ab, casoId: enl.caso_id, garId: enl.garantia_id, onChange: (c, g) => setEnl({ caso_id: c, garantia_id: g }) }))
        : h("div", { style: { display: "grid", gridTemplateColumns: "1.4fr 1fr 1.4fr", gap: "8px" } },
            h(Field, { T, label: "Modelo" }, h("input", { "aria-label": "Modelo", value: v.modelo, onChange: setVv("modelo"), style: I })),
            h(Field, { T, label: "Matrícula" }, h("input", { "aria-label": "Matrícula", value: v.matricula, onChange: setVv("matricula"), style: I })),
            h(Field, { T, label: "Bastidor" }, h("input", { "aria-label": "Bastidor", value: v.bastidor, onChange: setVv("bastidor"), style: { ...I, fontFamily: "'JetBrains Mono', monospace" } }))),
        h(Lbl, { T }, "Taller"),
        h(ElegirTaller, { T, value: d.taller, onChange: (x) => setD((y) => ({ ...y, taller: x })) }),
        h("div", { style: { display: "grid", gridTemplateColumns: "1fr 1fr", gap: "8px" } },
          h(Field, { T, label: "Fecha en que salió" }, h("input", { type: "date", "aria-label": "Fecha en que salió", value: d.salida, onChange: setDd("salida"), style: I })),
          h(Field, { T, label: "Vuelta prevista (si te la han dicho)" }, h("input", { type: "date", "aria-label": "Vuelta prevista", value: d.prevista, onChange: setDd("prevista"), style: I }))),
        h(Field, { T, label: "Por qué fue" }, h("textarea", { "aria-label": "Por qué fue", rows: 3, value: d.motivo, onChange: setDd("motivo"), placeholder: "p. ej. Ruido en el embrague; revisión del motor; chapa del lateral", style: { ...I, resize: "vertical" } })),
        cont ? h("div", { style: { border: `1px solid ${T.border}`, borderRadius: "12px", padding: "12px", display: "flex", flexDirection: "column", gap: "8px" } },
            h("div", { style: { display: "flex", justifyContent: "space-between", alignItems: "center" } }, h(Lbl, { T }, "Último contacto"), h("button", { onClick: () => setCont(null), style: btn(T, "s") }, "Quitar")),
            h(Contacto, { T, onChange: setCont }))
          : h("button", { "data-fuera-con-contacto": "1", onClick: () => setCont({ via: "telefono", con: "", dicho: "", cuando: "" }), style: { ...btn(T, "s"), alignSelf: "flex-start" } }, "+ Apuntar ya el último contacto con el taller"),
        err ? h("div", { style: { color: T.danger, fontSize: "13px" } }, err) : null,
        h("div", { style: { display: "flex", justifyContent: "flex-end", gap: "10px" } }, h("button", { onClick: onClose, style: btn(T) }, "Cancelar"), h("button", { "data-fuera-crear": "1", onClick: guardar, disabled: guardando, style: btn(T, "p") }, guardando ? "Guardando…" : "Guardar"))));
  }

  // ---------- ficha ----------
  function textoEv(ev) {
    const d = ev.detalle || {};
    if (ev.tipo === "f_cambio") return Object.keys(d).map((k) => { const x = d[k] || {}; const f = (y) => (y == null || y === "" ? "—" : k === "vehiculo" ? vehTxt(y) : /salida|prevista|vuelto_at/.test(k) ? fFecha(y) : /_id$/.test(k) ? (y ? "enlazado" : "—") : String(y));
      return `${CAMPOS[k] || k}: ${f(x.de)} → ${f(x.a)}`; }).join(" · ");
    return ev.texto || ev.tipo;
  }
  function FichaFuera({ T, F, id, onClose, onChanged, onCliente }) {
    const [f, setF] = useState(null); const [ev, setEv] = useState([]); const [msg, setMsg] = useState(""); const [trab, setTrab] = useState(false);
    const [d, setD] = useState({}); const [panel, setPanel] = useState(null); const [edita, setEdita] = useState(null); const [txt, setTxt] = useState(""); const [cierre, setCierre] = useState({ fecha: hoyISO(), nota: "" });
    const I = inp(T);
    const cargar = async () => {
      const [a, b] = await Promise.all([sb().from("vehiculos_fuera").select(SEL).eq("id", id).maybeSingle(), sb().from("crm_eventos").select("*").eq("fuera_id", id).order("at", { ascending: false }).limit(300)]);
      setF(a.data); setEv(b.data || []);
      if (a.data) setD({ taller: a.data.taller || "", salida: a.data.salida || "", prevista: a.data.prevista || "", motivo: a.data.motivo || "", estado_actual: a.data.estado_actual || "", caso_id: a.data.caso_id, garantia_id: a.data.garantia_id });
    };
    useEffect(() => { cargar(); }, [id]);
    const ab = useAbiertos(f && f.cliente_id);
    if (!f) return h(Drawer, { T, onClose, width: 860, label: "Vehículo fuera del taller" }, h("div", { style: { padding: "24px", color: T.inkSoft } }, "Cargando…"));
    const upd = async (patch, texto) => {
      setTrab(true); setMsg("");
      const { error } = await sb().from("vehiculos_fuera").update(patch).eq("id", f.id); setTrab(false);
      if (error) { setMsg("No se pudo guardar: " + error.message); return false; }
      setMsg(texto || "Guardado."); setPanel(null); setEdita(null); await cargar(); onChanged && onChanged(); return true;
    };
    const guardarDatos = () => {
      const p = {}; ["taller", "salida", "prevista"].forEach((k) => { const v = String(d[k] || "").trim() || null; if (v !== (f[k] || null)) p[k] = v; });
      if ((d.caso_id || null) !== (f.caso_id || null)) p.caso_id = d.caso_id || null;
      if ((d.garantia_id || null) !== (f.garantia_id || null)) p.garantia_id = d.garantia_id || null;
      if (!p.hasOwnProperty("taller") || p.taller) { if (!Object.keys(p).length) { setMsg("No hay cambios."); return; } upd(p, "Datos guardados."); } else setMsg("El taller no puede quedar vacío.");
    };
    const contacto = async (c) => { setTrab(true); setMsg(""); const { error } = await apuntarContacto(f, c); setTrab(false);
      if (error) { setMsg("No se pudo apuntar: " + error.message); return false; } setMsg("Contacto apuntado."); await cargar(); onChanged && onChanged(); return true; };
    const set = (k) => (e) => setD((x) => ({ ...x, [k]: e.target.value }));
    const av = conAviso(f), sc = sinContacto(f);
    const mismo = (x) => String(x || "").trim().replace(/\s+/g, " ").toUpperCase();
    // Recuadro de arriba («Por qué fue» / «Estado actual»): se lee y, con «Editar», se cambia ahí mismo
    const recuadro = (k, titulo, tone, pie) => h(Box, { T, tone },
      h("div", { style: { display: "flex", justifyContent: "space-between", alignItems: "center", gap: "8px" } }, h(Lbl, { T }, titulo),
        edita === k ? null : h("button", { "data-fuera-editar": k, onClick: () => { setEdita(k); setTxt(f[k] || ""); }, style: btn(T, "s") }, "Editar")),
      edita === k ? h("div", { style: { display: "flex", flexDirection: "column", gap: "6px" } },
          h("textarea", { "aria-label": "Editar " + titulo.toLowerCase(), rows: 3, value: txt, onChange: (e) => setTxt(e.target.value), style: { ...I, resize: "vertical" } }),
          h("div", { style: { display: "flex", gap: "6px", justifyContent: "flex-end" } }, h("button", { onClick: () => setEdita(null), style: btn(T, "s") }, "Cancelar"),
            h("button", { "data-fuera-editar-ok": k, disabled: trab, onClick: () => { const v = txt.trim() || null; if (v === (f[k] || null)) { setEdita(null); return; } upd({ [k]: v }, titulo + " guardado."); }, style: btn(T, "p") }, "Guardar")))
        : h("div", { [k === "motivo" ? "data-fuera-motivo" : "data-fuera-estado"]: "1", style: { fontSize: "14px", whiteSpace: "pre-wrap" } }, f[k] || "—"),
      edita === k ? null : pie);
    const fuera = f.estado === "fuera";
    return h(Drawer, { T, onClose, width: 860, label: "Vehículo fuera del taller" },
      h("div", { style: { background: T.surface, padding: "18px 22px", borderBottom: `1px solid ${T.border}`, display: "flex", flexDirection: "column", gap: "6px" } },
        h("div", { style: { display: "flex", justifyContent: "space-between", alignItems: "center", gap: "10px" } },
          h("span", { style: { fontSize: "12px", color: T.inkSoft, fontWeight: 700, textTransform: "uppercase", letterSpacing: ".06em" } }, f.origen === "flota" ? "Vehículo de la flota de alquiler" : f.origen === "cliente" ? "Vehículo de cliente" : "Vehículo"),
          h("button", { onClick: onClose, "aria-label": "Cerrar", style: { border: "none", background: "transparent", cursor: "pointer", fontSize: "22px", color: T.inkSoft } }, "×")),
        h("div", { style: { fontFamily: F.display, fontSize: "24px", fontWeight: 800 } }, vehDe(f)),
        h("div", { style: { fontSize: "13.5px", color: T.inkSoft, display: "flex", gap: "8px", flexWrap: "wrap", alignItems: "center" } },
          h(Chip, { c: "azul" }, f.taller),
          f.estado === "fuera" ? h(Chip, { c: av ? "ambar" : "gris" }, `Fuera desde ${fFecha(f.salida)} · ${nDias(dias(f.salida))}`) : f.estado === "vuelto" ? h(Chip, { c: "verde" }, `Volvió el ${fFecha(f.vuelto_at)}`) : h(Chip, { c: "gris" }, "Anulado"),
          av ? h(Chip, { c: "ambar" }, `${sc} días sin contacto`) : null,
          f.cliente ? h("span", null, "Cliente: ", h(NombreLink, { c: f.cliente, onCliente })) : null,
          f.garantia ? h("button", { onClick: () => U.irA("garantias", { acllar_garantia_abrir: f.garantia.id }), style: btn(T, "s") }, `Garantía ${f.garantia.numero} →`) : null,
          f.caso ? h("button", { onClick: () => U.irA("clientes", { acllar_crm_abrir_caso: f.caso.id }), style: btn(T, "s") }, "Caso →") : null,
          f.vehiculo && f.vehiculo.bastidor ? h("span", { style: { fontFamily: "'JetBrains Mono', monospace", fontSize: "12px" } }, "Bastidor " + f.vehiculo.bastidor) : null)),
      h("div", { style: { padding: "18px 22px", display: "flex", flexDirection: "column", gap: "14px" } },
        msg ? h("div", { "data-fuera-msg": "1", style: { fontSize: "13px", color: /No se pudo|no puede/.test(msg) ? T.danger : T.ok } }, msg) : null,
        h("div", { style: { display: "grid", gridTemplateColumns: "1fr 1fr", gap: "12px" } },
          recuadro("motivo", "Por qué fue", null, null),
          recuadro("estado_actual", "Estado actual", av ? "ambar" : null,
            h("div", { style: { marginTop: "10px", fontSize: "12.5px", color: T.inkSoft } }, f.ultimo_contacto_at ? h(React.Fragment, null, h("b", { style: { color: T.ink } }, "Último contacto: "), `${fFechaHora(f.ultimo_contacto_at)} · ${viaLbl(f.ultimo_contacto_via)}${f.ultimo_contacto_con ? " con " + f.ultimo_contacto_con : ""}`,
              f.ultimo_contacto_txt && mismo(f.ultimo_contacto_txt) !== mismo(f.estado_actual) ? h("div", { "data-fuera-ultimo": "1", style: { color: T.ink, marginTop: "2px" } }, f.ultimo_contacto_txt) : null) : "Aún no hay contactos apuntados."))),
        fuera ? h(Box, { T }, h(Lbl, { T }, "Nuevo contacto con el taller"), h(Contacto, { key: ev.length, T, f, onGuardar: contacto, guardando: trab })) : null,
        h(Box, { T }, h(Lbl, { T }, "Datos"),
          h("div", { style: { display: "flex", flexDirection: "column", gap: "10px" } },
            h(ElegirTaller, { T, value: d.taller, onChange: (x) => setD((y) => ({ ...y, taller: x })) }),
            h("div", { style: { display: "grid", gridTemplateColumns: "1fr 1fr", gap: "8px" } },
              h(Field, { T, label: "Fecha en que salió" }, h("input", { type: "date", value: d.salida || "", onChange: set("salida"), style: I })),
              h(Field, { T, label: "Vuelta prevista" }, h("input", { type: "date", value: d.prevista || "", onChange: set("prevista"), style: I }))),
            f.cliente_id ? h(ElegirEnlace, { T, ab: { casos: [...ab.casos, ...(f.caso && !ab.casos.some((c) => c.id === f.caso.id) ? [f.caso] : [])], gars: [...ab.gars, ...(f.garantia && !ab.gars.some((g) => g.id === f.garantia.id) ? [f.garantia] : [])] }, casoId: d.caso_id, garId: d.garantia_id, onChange: (c, g) => setD((x) => ({ ...x, caso_id: c, garantia_id: g })) }) : null,
            h("div", { style: { display: "flex", justifyContent: "flex-end" } }, h("button", { "data-fuera-guardar": "1", onClick: guardarDatos, disabled: trab, style: btn(T, "p") }, "Guardar datos")))),
        h(Box, { T }, h(Lbl, { T }, fuera ? "Cuando vuelva" : "Cierre"),
          fuera ? (panel === "vuelto" ? h("div", { style: { display: "flex", flexDirection: "column", gap: "8px" } },
                h("div", { style: { display: "grid", gridTemplateColumns: "200px 1fr", gap: "8px" } },
                  h(Field, { T, label: "Fecha en que volvió" }, h("input", { type: "date", "aria-label": "Fecha en que volvió", value: cierre.fecha, onChange: (e) => setCierre((x) => ({ ...x, fecha: e.target.value })), style: I })),
                  h(Field, { T, label: "Nota (opcional)" }, h("input", { "aria-label": "Nota de la vuelta", value: cierre.nota, onChange: (e) => setCierre((x) => ({ ...x, nota: e.target.value })), placeholder: "p. ej. Embrague cambiado, factura 123", style: I }))),
                h("div", { style: { display: "flex", gap: "8px" } }, h("button", { "data-fuera-vuelto-ok": "1", disabled: trab, onClick: () => upd({ estado: "vuelto", vuelto_at: cierre.fecha || hoyISO(), nota_cierre: cierre.nota.trim() || null }, "Marcado como vuelto al taller."), style: btn(T, "p") }, "Confirmar vuelta"), h("button", { onClick: () => setPanel(null), style: btn(T) }, "Cancelar")))
              : panel === "anular" ? h("div", { style: { display: "flex", flexDirection: "column", gap: "8px" } },
                h(Field, { T, label: "Por qué se anula (obligatorio)" }, h("input", { "aria-label": "Motivo de anular", value: cierre.nota, onChange: (e) => setCierre((x) => ({ ...x, nota: e.target.value })), placeholder: "p. ej. Cargado por error; vehículo repetido", style: I })),
                h("div", { style: { display: "flex", gap: "8px" } }, h("button", { "data-fuera-anular-ok": "1", disabled: trab || !cierre.nota.trim(), onClick: () => upd({ estado: "anulado", nota_cierre: cierre.nota.trim() }, "Registro anulado."), style: { ...btn(T), color: T.danger } }, "Anular"), h("button", { onClick: () => setPanel(null), style: btn(T) }, "Cancelar")))
              : h("div", { style: { display: "flex", gap: "8px", flexWrap: "wrap" } },
                  h("button", { "data-fuera-vuelto": "1", onClick: () => { setCierre({ fecha: hoyISO(), nota: "" }); setPanel("vuelto"); }, style: btn(T, "p") }, "✓ Ha vuelto al taller"),
                  h("button", { "data-fuera-anular": "1", onClick: () => { setCierre({ fecha: hoyISO(), nota: "" }); setPanel("anular"); }, style: btn(T) }, "Anular (cargado por error)…")))
            : h("div", { style: { display: "flex", gap: "10px", alignItems: "center", flexWrap: "wrap" } },
                h("span", { style: { fontSize: "13.5px" } }, f.estado === "vuelto" ? `Volvió el ${fFecha(f.vuelto_at)}` : "Anulado", f.nota_cierre ? ` · ${f.nota_cierre}` : ""),
                h("button", { "data-fuera-reabrir": "1", disabled: trab, onClick: () => upd({ estado: "fuera", vuelto_at: null }, "Reabierto: sigue fuera."), style: btn(T, "s") }, "Reabrir (sigue fuera)"))),
        h(Box, { T }, h(Lbl, { T }, "Historial"),
          !ev.length ? h("div", { style: { color: T.inkFaint, fontSize: "13px" } }, "Sin movimientos.")
            : h("div", { "data-fuera-hist": "1", style: { display: "flex", flexDirection: "column", gap: "8px" } }, ev.map((e) => { const dd = e.detalle || {};
                return h("div", { key: e.id, style: { display: "grid", gridTemplateColumns: "120px 1fr", gap: "10px", fontSize: "13px", borderTop: `1px solid ${T.border}`, paddingTop: "6px" } },
                  h("div", { style: { color: T.inkSoft } }, fFechaHora(dd.contacto && dd.cuando ? dd.cuando : e.at)),
                  h("div", null, h("b", null, quien(e.autor)), dd.contacto ? h(Chip, { c: "azul" }, viaLbl(dd.via)) : null, " · ", textoEv(e))); })))));
  }

  window.AcllarFuera = FueraView;
  window.AcllarFuera._test = { conAviso, sinContacto, dias, TALLERES };
})();
