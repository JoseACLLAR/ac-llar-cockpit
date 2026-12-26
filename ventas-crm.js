// ventas-crm.js  ---  CRM de ventas AC-LLAR (autocaravanas). Versión 0.4 (12/12/2026, borrador para el sandbox): bloque 2, stock a vender; modelos de interés y cambios de vehículo.
// Módulo independiente: se carga antes que motor.js y expone window.AcllarVentas (un componente React).
// Recibe { T, F } (paleta y tipografías del cockpit), igual que window.AcllarCRM.
// Sin build ni JSX: React.createElement. Cliente Supabase: window.acllarCloud.sb (lo crea nube.js).
// localStorage: solo claves con prefijo acllar_ventas_.
// Tablas (sql/ventas.sql, bloque 1): ventas_fase, ventas_catalogo, ventas_modelo, ventas_accion,
//   ventas_ficha, ventas_oportunidad (+ vista ventas_oportunidad_resumen), ventas_oportunidad_catalogo,
//   ventas_oportunidad_modelo, ventas_actividad, ventas_oferta, ventas_historial, ventas_objetivo.
// Bloque 2 (stock): ventas_stock_prioridad, ventas_vehiculo_uso, ventas_vehiculo_vendido, ventas_vehiculo,
//   ventas_oportunidad_vehiculo, ventas_cetelem_archivo y la función ventas_cetelem_cargar. Usa window.XLSX (lo carga el cockpit).
// 12/12/2026 (script 12): ventas_modelos_desde_bc, ventas_modelo_fusionar, ventas_cambiar_vehiculo, ventas_quitar_eleccion.
// La fase SOLO cambia registrando una actividad (la base de datos lo impide por otra vía).
// Solo LEE bc_clientes (buscar coincidencias y mostrar datos del cliente vinculado). Nunca escribe en bc_*, crm_* ni BC.
// Los permisos reales los pone la base de datos (RLS). Ocultar botones aquí es solo comodidad.
(function () {
  if (!window.React) return;
  const h = React.createElement;
  const { useState, useEffect, useMemo, useRef } = React;

  // ================= utilidades =================
  const LS = "acllar_ventas_";
  const lsGet = (k, d) => { try { const v = localStorage.getItem(LS + k); return v == null ? d : JSON.parse(v); } catch (e) { return d; } };
  // Nombre y email de un responsable para los desplegables
  const nomPersona = (lista, e) => { const p = (lista || []).find((x) => x.email === e); return p && p.nombre ? p.nombre + " · " + e : e; };
  const lsSet = (k, v) => { try { localStorage.setItem(LS + k, JSON.stringify(v)); } catch (e) {} };
  const nube = () => window.acllarCloud || {};
  const sb = () => nube().sb;
  const pad = (n) => String(n).padStart(2, "0");
  const toLocalInput = (iso) => { if (!iso) return ""; const d = new Date(iso); if (isNaN(d)) return ""; return d.getFullYear() + "-" + pad(d.getMonth() + 1) + "-" + pad(d.getDate()) + "T" + pad(d.getHours()) + ":" + pad(d.getMinutes()); };
  const fromLocalInput = (v) => (v ? new Date(v).toISOString() : null);
  const hoyISO = () => { const d = new Date(); return d.getFullYear() + "-" + pad(d.getMonth() + 1) + "-" + pad(d.getDate()); };
  const iniDia = (d) => { const x = new Date(d || Date.now()); x.setHours(0, 0, 0, 0); return x; };
  const fFecha = (v) => { if (!v) return "—"; const d = new Date(String(v).length === 10 ? v + "T12:00:00" : v); return isNaN(d) ? "—" : d.toLocaleDateString("es-ES", { day: "2-digit", month: "short", year: "2-digit" }); };
  const fFechaHora = (v) => { if (!v) return "—"; const d = new Date(v); return isNaN(d) ? "—" : d.toLocaleDateString("es-ES", { day: "2-digit", month: "short" }) + " " + pad(d.getHours()) + ":" + pad(d.getMinutes()); };
  // Números en formato español SIEMPRE con punto de miles (toLocaleString no lo pone en cifras de 4 dígitos: 1400 → 1.400)
  const numES = (n, dec) => { const x = Number(n); if (!isFinite(x)) return "—"; const neg = x < 0; const [e, d] = Math.abs(x).toFixed(dec || 0).split(".");
    return (neg ? "−" : "") + e.replace(/\B(?=(\d{3})+(?!\d))/g, ".") + (d ? "," + d : ""); };
  // Importes (Jose 20/12/2026): número con punto de miles y 2 decimales; el símbolo € solo en los TOTALES (eurT)
  const eur = (n) => (n == null || n === "" ? "—" : numES(n, 2));
  const eurT = (n) => (n == null || n === "" ? "—" : numES(n, 2) + " €");
  const r2 = (n) => Math.round(Number(n) * 100) / 100; // precio a céntimos (Jose 20/12/2026: sin redondear a euros)
  const digitos = (s) => String(s || "").replace(/\D/g, "");
  const tel9 = (s) => { const d = digitos(s); return d.length >= 9 ? d.slice(-9) : d; };
  const corto = (email) => (email ? String(email).split("@")[0] : "—");
  const vacio = (v) => v === "" || v === undefined ? null : v;
  const likeSeguro = (s) => String(s || "").replace(/[\\%_]/g, (c) => "\\" + c);
  const norm = (s) => String(s || "").toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "");
  // Nº de oportunidad con el año delante (Jose 26/12/2026, script 94): 26-0006. «numero» sigue siendo la clave interna; aquí se
  // guarda el código de cada una y numOp / codOp lo enseñan (sin el script 94, el número de antes).
  const COD_OP = {};
  const guardaCod = (l) => { for (const x of l || []) if (x && x.numero != null && x.codigo) COD_OP[x.numero] = x.codigo; };
  const codOp = (n) => COD_OP[n] || String(n);
  const numOp = (n) => COD_OP[n] || "#" + n;
  // Los avisos de la base de datos nombran la oportunidad por su número interno: se cambia por su código
  const errTxt = (e) => errTxt0(e).replace(/(oportunidad )(\d+)(?![-\d])/gi, (t, a, n) => (COD_OP[n] ? a + COD_OP[n] : t));
  const errTxt0 = (e) => (e && (e.message || e.error_description || e.details || e.hint || (e.code ? "error " + e.code : ""))) || (e && typeof e === "object" ? "error sin detalle (¿falta ejecutar un script?)" : String(e || "Error"));
  const trozos = (arr, n) => { const r = []; for (let i = 0; i < arr.length; i += n) r.push(arr.slice(i, i + n)); return r; };
  async function q(p) { const { data, error } = await p; if (error) throw new Error(errTxt(error)); return data; }
  // Lee filas con .in() en trozos (las URL de PostgREST tienen límite).
  // Tiempos de la última carga (se ven al pie de Dirección, solo admin y gestores) para saber qué va lento
  const TIEMPOS = {};
  async function crono(k, pr) { const t0 = performance.now(); try { return await pr; } finally { TIEMPOS[k] = Math.round(performance.now() - t0); } }
  async function enTrozos(tabla, cols, campo, ids) {
    // Trozos en paralelo (Jose 21/12/2026: la carga iba lenta); cada trozo, una petición
    const partes = await Promise.all(trozos([...new Set(ids.filter((x) => x != null))], 150).map((t) => q(sb().from(tabla).select(cols).in(campo, t))));
    return partes.flat();
  }

  // Paleta por defecto (la clara del cockpit) por si el módulo se monta sin T/F.
  const T0 = { bg: "#F5F7FB", bgAlt: "#EAEFF6", surface: "#FFFFFF", ink: "#0F1B2E", inkSoft: "#5B6B82", inkFaint: "#8B98AB", rust: "#3B5BFF", rustDark: "#2A44D6", border: "#E4E9F1", borderHi: "#CBD5E6", warn: "#B45309", danger: "#DC2626", ok: "#2A5F2E" };
  const F0 = { display: "'Manrope', system-ui, sans-serif", body: "'Manrope', system-ui, sans-serif", mono: "'JetBrains Mono', ui-monospace, monospace" };

  // Colores corporativos AC-LLAR (Manual básico de marca, 1.4):
  //   principal  Pantone 144 C  #E98300 · secundario Pantone 432 C #37424A
  //   complementario Pantone 582 C #878800 · B/N Pantone Black C #1E1E1E
  // El naranja principal es el acento (botones, pestañas, selecciones). Sobre naranja se escribe en #1E1E1E,
  // porque el blanco no llega al contraste mínimo de lectura (2,7 frente a 6,1). En tema claro el texto
  // principal es el gris secundario #37424A. Fondos y bordes siguen el tema claro/oscuro del cockpit.
  const MARCA = { principal: "#E98300", secundario: "#37424A", complementario: "#878800", negro: "#1E1E1E" };
  // Tipografía (Manual de marca, 1.5): la corporativa es Trade Gothic LT, pero para la web el manual indica Arial.
  const FMARCA = { display: "Arial, Helvetica, sans-serif", body: "Arial, Helvetica, sans-serif", mono: "Arial, Helvetica, sans-serif" };
  const esOscuro = (T) => { const m = /^#?([0-9a-f]{6})$/i.exec(T.bg || ""); if (!m) return false; const n = parseInt(m[1], 16); return ((n >> 16) + ((n >> 8) & 255) + (n & 255)) / 3 < 100; };
  const conMarca = (T) => esOscuro(T)
    ? { ...T, rust: MARCA.principal, rustDark: "#C96F00", rustGlow: "#F5A040", onRust: MARCA.negro }
    : { ...T, ink: MARCA.secundario, rust: MARCA.principal, rustDark: "#C96F00", rustGlow: "#F5A040", onRust: MARCA.negro };

  // Colores de fase por tipo (fondo, borde, texto) — mismos tonos que los chips del taller.
  const CH = {
    gris: { bg: "#EDEFF3", bd: "#D5DAE3", fg: "#556274" }, azul: { bg: "#E9EEFC", bd: "#C9D4FB", fg: "#2A44D6" },
    ambar: { bg: "#FEF1E1", bd: "#F2C48D", fg: "#B45309" }, violeta: { bg: "#F2E9FB", bd: "#D8C3F5", fg: "#6D28D9" },
    verde: { bg: "#D7EFDA", bd: "#AED8B5", fg: "#1F5E2A" }, rojo: { bg: "#FDECEC", bd: "#F5B5B5", fg: "#B42318" },
  };
  // Fases de frío a caliente (Jose 09/12/2026): azules → amarillos → naranjas → coral (compromiso).
  // Cualificada en azul intenso, no verde, para no confundirla con Ganada (Jose 09/12/2026).
  // Ganada verde, Perdida gris oscuro, Aplazada gris claro.
  Object.assign(CH, {
    f1: { bg: "#DCEBFB", bd: "#C3DBF6", fg: "#1D4E89" }, f2: { bg: "#B9D8F7", bd: "#9CC6F1", fg: "#174A7C" },
    f3: { bg: "#8FBCEB", bd: "#6FA6E0", fg: "#0F3B66" }, f4: { bg: "#FCEFB4", bd: "#F3DE85", fg: "#7A5B00" },
    f5: { bg: "#FDD9A8", bd: "#F7C07A", fg: "#8A4B00" }, f6: { bg: "#F9B97A", bd: "#F09E4F", fg: "#6E3000" },
    f7: { bg: "#F4A08A", bd: "#EA8468", fg: "#6E1A05" }, fg: { bg: "#CDEBD0", bd: "#A9D8AF", fg: "#1F5E2A" },
    fp: { bg: "#5B6670", bd: "#4A545D", fg: "#FFFFFF" }, fa: { bg: "#E6E9ED", bd: "#D3D8DE", fg: "#556274" },
  });
  // v4 (13/12/2026): Facturada, más caliente que Compromiso (coral).
  CH.f8 = { bg: "#E8664A", bd: "#D9523A", fg: "#FFFFFF" };
  const COLOR_CLAVE = { nueva: "f1", cualificada: "f3", negociacion: "f4", acuerdo: "f5", compromiso: "f7", facturada: "f8" };
  const colorFase = (f) => !f ? "gris" : f.tipo === "ganada" ? "fg" : f.tipo === "perdida" ? "fp" : f.tipo === "aplazada" ? "fa"
    : COLOR_CLAVE[f.clave] || "f" + Math.min(7, Math.max(1, Number(f.orden) || 1));

  // Valores fijos de ventas_ficha (checks del SQL)
  const TIPOS_CLI = [["particular", "Particular"], ["empresa", "Empresa"], ["alquilador", "Alquilador"]];
  const ANTERIOR = [["desconocido", "Desconocido"], ["si", "Sí"], ["no_sin_referencias", "No, sin referencias"], ["no_recomendado", "No, recomendado"]];
  const PREFERENCIA = [["desconocido", "Desconocido"], ["telefono", "Teléfono"], ["whatsapp", "WhatsApp"], ["correo", "Correo"], ["indiferente", "Indiferente"]];
  const SINO = [["", "—"], ["true", "Sí"], ["false", "No"]];
  const ESTADOS_OFERTA = [["presentada", "Presentada"], ["aceptada", "Aceptada"], ["rechazada", "Rechazada"], ["sustituida", "Sustituida"]];
  const LISTAS_INTERES = [["estado_vehiculo", "Tipo de vehículo"], ["carroceria", "Carrocería"], ["distribucion", "Distribución"], ["marca", "Marca"], ["base", "Base (chasis)"]];
  const lbl = (arr, k) => (arr.find((x) => x[0] === k) || [k, k || "—"])[1];

  // ================= estilos =================
  const btn = (T, k) => ({
    cursor: "pointer", borderRadius: "9px", padding: "8px 14px", fontWeight: 700, fontSize: "13px", fontFamily: "inherit", whiteSpace: "nowrap",
    border: `1px solid ${k === "p" ? T.rust : k === "d" ? T.danger : T.border}`,
    background: k === "p" ? T.rust : T.surface, color: k === "p" ? (T.onRust || "#fff") : k === "d" ? T.danger : T.ink,
  });
  const inp = (T) => ({ width: "100%", padding: "8px 10px", borderRadius: "8px", border: `1px solid ${T.borderHi}`, background: T.surface, color: T.ink, fontSize: "14px", fontFamily: "inherit", minWidth: 0 });
  // Estilo común (rediseño parte 4, Jose 21/12/2026): tarjeta blanca de esquinas 16 px como la Agenda y la Ficha
  const caja = (T) => ({ background: T.surface, border: `1px solid ${esOscuro(T) ? T.border : R.borde}`, borderRadius: "16px", padding: "16px 18px" });

  const Chip = ({ c, children, title }) => { const k = CH[c] || CH.gris; return h("span", { title, style: { display: "inline-block", padding: "2px 9px", borderRadius: "999px", fontSize: "12px", fontWeight: 700, background: k.bg, border: `1px solid ${k.bd}`, color: k.fg, whiteSpace: "nowrap" } }, children); };
  // Jose 22/12/2026: el nombre de cada casilla en UNA línea, para que todas las casillas de una fila queden alineadas.
  // Grid reparte la fila con flex: cada casilla mide al menos su nombre (y «min»), crece para llenar la fila y, si no
  // caben, baja a la siguiente. Si el nombre no cabe ni en una fila entera, se corta con «…».
  const Lbl = ({ T, children }) => h("div", { style: { fontSize: "11.5px", fontWeight: 700, color: T.inkSoft, textTransform: "uppercase", letterSpacing: "0.05em", marginBottom: "4px", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" } }, children);
  const Field = ({ T, label, children, span, req }) => h("label", { style: { display: "block", gridColumn: span ? "span " + span : undefined, minWidth: 0 } }, h(Lbl, { T }, label, req ? h("span", { style: { color: T.danger } }, " *") : null), children);
  const Grid = ({ min, children }) => { const m = min || 170;
    return h("div", { style: { display: "flex", flexWrap: "wrap", gap: "12px", alignItems: "flex-start" } },
      React.Children.toArray(children).filter(Boolean).map((c, i) => { const p = (c && c.props) || {}; const sp = Number(p.span) || 1;
        const todo = p.style && p.style.gridColumn === "1 / -1";
        return h("div", { key: c.key != null ? c.key : i, style: { flex: todo ? "1 1 100%" : sp + " 1 " + (m * sp + 12 * (sp - 1)) + "px", minWidth: "min(100%, max-content)", maxWidth: "100%" } }, c); })); };
  const Titulo = ({ T, children, extra }) => h("div", { style: { display: "flex", alignItems: "center", justifyContent: "space-between", gap: "8px", marginBottom: "12px" } }, h("div", { style: { fontSize: "15px", fontWeight: 800, color: esOscuro(T) ? T.ink : MARCA.secundario } }, children), extra || null);
  const Aviso = ({ T, tipo, children }) => children ? h("div", { role: tipo === "error" ? "alert" : "status", style: { padding: "9px 12px", borderRadius: "9px", fontSize: "13px", background: tipo === "error" ? CH.rojo.bg : CH.verde.bg, color: tipo === "error" ? CH.rojo.fg : CH.verde.fg, border: `1px solid ${tipo === "error" ? CH.rojo.bd : CH.verde.bd}` } }, children) : null;

  // Campos de importe (Jose 20/12/2026): se ven con punto de miles y 2 decimales; al escribir valen «64.520,50», «64520,5»
  // o «64520.50»; lo que se guarda es el número (texto con punto decimal, como antes con type=number)
  const numDeTexto = (t) => {
    let x = String(t == null ? "" : t).replace(/[\s€]/g, "").replace(/−/g, "-");
    if (x === "") return "";
    if (x.includes(",")) x = x.replace(/\./g, "").replace(",", ".");
    else if (!/^-?\d+\.\d{1,2}$/.test(x)) x = x.replace(/\./g, "");
    return x;
  };
  function NumInp({ T, value, onChange, disabled, placeholder, dec, style, autoFocus, ...resto }) {
    const [foco, setFoco] = useState(false);
    const [txt, setTxt] = useState("");
    const d = dec == null ? 2 : dec;
    const vista = value == null || value === "" ? "" : isFinite(Number(value)) ? numES(value, d) : String(value);
    return h("input", { ...resto, type: "text", inputMode: "decimal", disabled, placeholder, autoFocus,
      value: foco ? txt : vista,
      onFocus: () => { setTxt(value == null || value === "" ? "" : isFinite(Number(value)) ? String(value).replace(".", ",") : String(value)); setFoco(true); },
      onBlur: () => setFoco(false),
      onChange: (e) => { setTxt(e.target.value); onChange(numDeTexto(e.target.value)); },
      style: { ...(style || inp(T)), textAlign: "right", fontVariantNumeric: "tabular-nums" } });
  }
  const Txt = ({ T, value, onChange, type, disabled, placeholder, list, rows, step, autoFocus, dec }) => type === "number" && !rows
    ? h(NumInp, { T, value, onChange, disabled, placeholder, autoFocus, dec })
    : rows
    ? h("textarea", { value: value == null ? "" : value, rows, disabled, placeholder, onChange: (e) => onChange(e.target.value), style: { ...inp(T), resize: "vertical" } })
    : h("input", { value: value == null ? "" : value, type: type || "text", disabled, placeholder, list, step, autoFocus, onChange: (e) => onChange(e.target.value), style: inp(T) });
  const Sel = ({ T, value, onChange, options, disabled, vacioTxt }) => h("select", { value: value == null ? "" : String(value), disabled, onChange: (e) => onChange(e.target.value === "" ? null : e.target.value), style: inp(T) },
    vacioTxt !== false ? h("option", { value: "" }, vacioTxt || "—") : null,
    options.map(([v, l]) => h("option", { key: v, value: String(v) }, l)));

  // ----- Que no se pierda lo escrito (Jose 26/12/2026) -----
  // Lo que ya existe y es sencillo se guarda solo (ficha); lo nuevo queda en borrador en este ordenador; lo delicado lleva
  // botón y avisa al salir. PEND: formularios con botón que tienen cambios sin guardar ahora mismo.
  const PEND = new Map(); let pendN = 0, abrirSalida = null;
  function usePend(hay, txt, guardar) {
    const id = useRef(0); if (!id.current) id.current = ++pendN;
    const g = useRef(null); g.current = guardar || null;
    useEffect(() => { if (hay) PEND.set(id.current, { txt, guardar: guardar ? () => g.current() : null }); else PEND.delete(id.current); return () => { PEND.delete(id.current); }; }, [hay, txt]);
  }
  // Hace la acción (cambiar de pestaña, cerrar…) o, si hay algo sin guardar, pregunta antes
  const salir = (accion) => { if (!PEND.size || !abrirSalida) accion(); else abrirSalida({ accion, items: [...PEND.values()] }); };
  // Esc cierra solo la ventana de más arriba, no todas las que haya abiertas
  const VENTANAS = [];
  function useEsc(onClose) {
    const f = useRef(null); f.current = onClose;
    useEffect(() => {
      const yo = {}; VENTANAS.push(yo);
      const t = (e) => { if (e.key === "Escape" && !e.defaultPrevented && VENTANAS[VENTANAS.length - 1] === yo) { e.preventDefault(); f.current(); } };
      window.addEventListener("keydown", t);
      return () => { window.removeEventListener("keydown", t); VENTANAS.splice(VENTANAS.indexOf(yo), 1); };
    }, []);
  }
  function GuardaSalida({ T }) {
    const [x, setX] = useState(null); const [ocup, setOcup] = useState(false);
    useEffect(() => {
      abrirSalida = setX;
      const f = (e) => { if (PEND.size) { e.preventDefault(); e.returnValue = ""; } };   // cerrar o recargar la página
      window.addEventListener("beforeunload", f);
      return () => { abrirSalida = null; window.removeEventListener("beforeunload", f); };
    }, []);
    return x ? h(PreguntaSalida, { T, x, ocup, setOcup, cerrar: () => setX(null) }) : null;
  }
  function PreguntaSalida({ T, x, ocup, setOcup, cerrar }) {
    useEsc(cerrar);
    const puede = x.items.every((i) => i.guardar);
    async function guardarYSeguir() {
      setOcup(true); let bien = true;
      try { for (const i of x.items) if (!(await i.guardar())) { bien = false; break; } } catch (e) { bien = false; }
      setOcup(false); cerrar(); if (bien) x.accion();   // si no se pudo, el motivo sale en su pantalla
    }
    return h("div", { "data-ventas-salida": "1", style: { position: "fixed", inset: 0, background: "rgba(55,66,74,.45)", zIndex: 1200, display: "flex", alignItems: "center", justifyContent: "center", padding: "16px" } },
      h("div", { role: "alertdialog", "aria-modal": "true", "aria-label": "Cambios sin guardar", style: { ...caja(T), width: "min(480px, 100%)", color: T.ink, boxShadow: "0 18px 50px rgba(0,0,0,.25)" } },
        h("div", { style: { fontSize: "17px", fontWeight: 800, marginBottom: "6px" } }, "Hay cambios sin guardar"),
        h("div", { style: { fontSize: "14px", marginBottom: "14px" } }, "En " + [...new Set(x.items.map((i) => i.txt))].join(" y en ") + ". Si sales ahora, se pierden."),
        h("div", { style: { display: "flex", gap: "8px", flexWrap: "wrap", justifyContent: "flex-end" } },
          h("button", { type: "button", "data-ventas-salida-perder": "1", disabled: ocup, onClick: () => { cerrar(); x.accion(); }, style: btn(T, "d") }, "Salir sin guardar"),
          h("button", { type: "button", "data-ventas-salida-seguir": "1", autoFocus: true, disabled: ocup, onClick: cerrar, style: btn(T, puede ? null : "p") }, "Seguir editando"),
          puede ? h("button", { type: "button", "data-ventas-salida-guardar": "1", disabled: ocup, onClick: guardarYSeguir, style: btn(T, "p") }, ocup ? "Guardando…" : "Guardar y seguir") : null)));
  }
  // Borradores de lo que aún no existe en la base: solo en este ordenador, por usuario, y caducan a las 24 horas (llevan
  // datos de clientes). Se guardan solos medio segundo después de escribir y al cerrar la ventana o la página.
  const BOR_H = 24 * 3600e3;
  function purgarBorradores() {
    try { for (const k of Object.keys(localStorage)) if (k.startsWith(LS + "bor:")) { const b = lsGet(k.slice(LS.length), null); if (!b || !(Date.now() - b.t < BOR_H)) localStorage.removeItem(k); } } catch (e) {}
  }
  const borrarBorrador = (k) => { try { localStorage.removeItem(LS + "bor:" + k); } catch (e) {} };
  // hay: el usuario ha escrito algo que merezca guardarse. Devuelve { previo, usar, tirar, fin }; fin() al guardar de verdad.
  function useBorrador(clave, valor, hay, restaurar) {
    const [previo, setPrevio] = useState(() => { const b = lsGet("bor:" + clave, null); return b && Date.now() - b.t < BOR_H ? b : null; });
    const u = useRef({}); u.current.valor = valor; u.current.hay = hay;
    const escribir = () => { if (u.current.hay && !u.current.fin) { lsSet("bor:" + clave, { t: Date.now(), v: u.current.valor }); u.current.escrito = true; } };
    const txt = hay ? JSON.stringify(valor) : "";
    useEffect(() => {
      if (!hay) { if (u.current.escrito) { borrarBorrador(clave); u.current.escrito = false; } return; }
      const t = setTimeout(escribir, 500); return () => clearTimeout(t);
    }, [txt]);
    useEffect(() => { window.addEventListener("pagehide", escribir); return () => { window.removeEventListener("pagehide", escribir); escribir(); }; }, []);
    return { previo, usar: () => { restaurar(previo.v); setPrevio(null); }, tirar: () => { if (!hay) borrarBorrador(clave); setPrevio(null); },
      fin: () => { u.current.fin = true; borrarBorrador(clave); } };
  }
  const AvisoBorrador = ({ T, b }) => b.previo ? h("div", { "data-ventas-borrador": "1", style: { border: `1px solid ${CH.ambar.bd}`, background: CH.ambar.bg, color: CH.ambar.fg, borderRadius: "10px", padding: "8px 12px", marginBottom: "14px", display: "flex", gap: "8px", alignItems: "center", flexWrap: "wrap", fontSize: "13px" } },
    h("span", { style: { flex: "1 1 220px" } }, h("b", null, "Lo dejaste a medias"), " (" + fFechaHora(b.previo.t) + ")."),
    h("button", { type: "button", "data-ventas-borrador-usar": "1", onClick: b.usar, style: { ...btn(T, "p"), padding: "4px 10px" } }, "Recuperar lo que estabas escribiendo"),
    h("button", { type: "button", "data-ventas-borrador-tirar": "1", onClick: b.tirar, style: { ...btn(T), padding: "4px 10px" } }, "Descartarlo")) : null;

  // Ventana modal y panel lateral
  // opaco: fondo liso que tapa lo de detrás (alta rápida, Jose 10/12/2026)
  // fijo: con formulario dentro; un clic fuera no la cierra (se perdería lo escrito)
  function Modal({ T, titulo, onClose, children, ancho, opaco, fijo }) {
    useEsc(onClose);
    return h("div", { onMouseDown: (e) => { if (!opaco && !fijo && e.target === e.currentTarget) onClose(); }, style: { position: "fixed", inset: 0, background: opaco ? T.bg : "rgba(15,27,46,.45)", zIndex: 1000, display: "flex", alignItems: "flex-start", justifyContent: "center", padding: "4vh 12px", overflowY: "auto" } },
      h("div", { role: "dialog", "aria-modal": "true", "aria-label": titulo, style: { ...caja(T), width: "min(" + (ancho || 620) + "px, 100%)", padding: "20px", boxShadow: "0 18px 50px rgba(0,0,0,.25)" } },
        h("div", { style: { display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: "14px" } },
          h("div", { style: { fontSize: "18px", fontWeight: 800, color: T.ink } }, titulo),
          h("button", { onClick: onClose, "aria-label": "Cerrar", style: { ...btn(T), padding: "4px 10px" } }, "✕")),
        children));
  }
  function Panel({ T, onClose, children }) {
    useEsc(onClose);
    return h("div", { onMouseDown: (e) => { if (e.target === e.currentTarget) onClose(); }, style: { position: "fixed", inset: 0, background: "rgba(15,27,46,.45)", zIndex: 900, display: "flex", justifyContent: "flex-end" } },
      h("div", { role: "dialog", "aria-modal": "true", style: { width: "100%", height: "100%", overflowY: "auto", background: T.bg, padding: "18px 20px 60px", boxShadow: "-10px 0 40px rgba(0,0,0,.2)" } }, children));
  }
  // Ventana de alta rápida y actividades (rediseño parte 3, Jose 21/12/2026).
  // No se cierra con un clic fuera (se perdería lo escrito); sí con ✕, Cancelar o Esc.
  function PanelLat({ T, titulo, sub, onClose, children, ancho, alto, pie }) {
    useEsc(onClose);
    // Jose 21/12/2026: centrado, con la página de detrás desenfocada bajo un velo gris corporativo (ni negro ni blanco)
    return h("div", { style: { position: "fixed", inset: 0, background: "rgba(55,66,74,.38)", backdropFilter: "blur(7px) saturate(.8)", WebkitBackdropFilter: "blur(7px) saturate(.8)", zIndex: 1000, display: "flex", alignItems: "center", justifyContent: "center", padding: alto ? "1.5vh 1vw" : "3vh 16px" } },
      h("div", { role: "dialog", "aria-modal": "true", "aria-label": titulo, "data-ventas-panel-lat": "1", style: { width: "min(" + (ancho || 680) + "px, 100%)", maxHeight: alto || "94vh", background: R.card, borderRadius: "18px", overflow: "hidden", display: "flex", flexDirection: "column", boxShadow: "0 24px 70px rgba(30,30,30,.28)", fontFamily: FMARCA.body, color: R.tx } },
        h("div", { style: { display: "flex", alignItems: "flex-start", gap: "12px", padding: "16px 20px 12px", borderBottom: "1px solid " + R.borde } },
          h("div", { style: { flex: 1, minWidth: 0 } },
            sub ? h("div", { style: { fontSize: "12.5px", color: R.suave, marginBottom: "2px" } }, sub) : null,
            h("div", { style: { fontSize: "19px", fontWeight: 800, color: R.tit } }, titulo)),
          h("button", { type: "button", onClick: onClose, "aria-label": "Cerrar", style: { border: "1px solid " + R.borde, background: R.card, borderRadius: "8px", padding: "4px 10px", cursor: "pointer", fontSize: "14px", color: R.tit } }, "✕")),
        h("div", { style: { flex: "1 1 auto", minHeight: 0, overflowY: "auto", padding: "16px 20px 0", display: "flex", flexDirection: "column" } }, children),
        // Pie fijo (botones siempre visibles aunque el contenido tenga scroll; Jose 24/12/2026)
        pie ? h("div", { style: { flex: "0 0 auto", padding: "10px 20px 12px", borderTop: "1px solid " + R.borde, background: R.card } }, pie) : null));
  }
  // Subtítulo del panel: «#128 · Nombre · Negociación 50 %»
  const subOp = (cat, o, nombre) => { const fa = cat.fase[o.fase_id] || {}; return [numOp(o.numero), nombre && nombre !== "—" ? nombre : null, (fa.nombre || "") + (fa.probabilidad != null && fa.tipo === "abierta" ? " " + Number(fa.probabilidad) + " %" : "")].filter(Boolean).join(" · "); };
  // Paso numerado dentro del panel: «1 · Qué has hecho»
  const Paso = ({ n, titulo, extra, children }) => h("div", { style: { display: "flex", flexDirection: "column", gap: "10px", paddingBottom: "16px", marginBottom: "16px", borderBottom: "1px solid " + R.linea } },
    h("div", { style: { display: "flex", alignItems: "center", gap: "8px" } },
      n ? h("span", { style: { width: "22px", height: "22px", borderRadius: "999px", background: MARCA.secundario, color: "#FFFFFF", fontSize: "12px", fontWeight: 800, display: "inline-flex", alignItems: "center", justifyContent: "center", flex: "0 0 auto" } }, n) : null,
      h("div", { style: { fontSize: "14.5px", fontWeight: 800, color: R.tit, flex: 1 } }, titulo), extra || null),
    children);
  // Chips de selección. opts: [[valor, texto, { c: color CH, peligro }]]. vacio: permite quitar la selección.
  function ChipsSel({ opts, value, onChange, vacio, attr }) {
    return h("div", { ...(attr || {}), style: { display: "flex", flexWrap: "wrap", gap: "6px" } },
      opts.map(([v, t, o]) => { o = o || {}; const sel = value != null && value !== "" && String(v) === String(value); const k = o.c ? CH[o.c] || CH.gris : null;
        const st = sel ? (k ? { background: k.bg, borderColor: k.fg, color: k.fg } : { background: R.sel, borderColor: MARCA.principal, color: R.tx })
          : o.peligro ? { background: R.card, borderColor: "#F4C7C3", color: "#B42318" } : { background: R.card, borderColor: R.borde, color: R.tit };
        return h("button", { key: v, type: "button", "aria-pressed": sel, onClick: () => onChange(sel && vacio ? null : v),
          style: { border: "1.5px solid", borderRadius: "999px", padding: "5px 12px", fontSize: "13px", fontWeight: sel ? 800 : 600, cursor: "pointer", fontFamily: FMARCA.body, ...st } }, (sel ? "✓ " : "") + t); }));
  }
  // Atajos de fecha para la próxima acción: Mañana, En 3 días… (a las 10:00)
  const ATAJOS = [["Hoy", 0], ["Mañana", 1], ["En 3 días", 3], ["En 1 semana", 7], ["En 2 semanas", 14], ["En 1 mes", 30]];
  function atajoFecha(dias, actual) {
    const d = new Date(); d.setDate(d.getDate() + dias);
    const a = actual ? new Date(actual) : null;
    if (a && !isNaN(a)) d.setHours(a.getHours(), a.getMinutes(), 0, 0);
    else if (dias === 0) d.setHours(Math.min(20, d.getHours() + 2), 0, 0, 0); else d.setHours(10, 0, 0, 0);
    return toLocalInput(d.toISOString());
  }
  const Atajos = ({ value, onChange }) => h("div", { style: { display: "flex", flexWrap: "wrap", gap: "6px" } },
    ATAJOS.map(([t, n]) => { const v = atajoFecha(n, value); const sel = !!value && String(value).slice(0, 10) === v.slice(0, 10);
      return h("button", { key: t, type: "button", onClick: () => onChange(v), style: { border: "1px solid " + (sel ? MARCA.principal : R.borde), background: sel ? R.sel : R.fondo, borderRadius: "8px", padding: "4px 10px", fontSize: "12.5px", fontWeight: 700, cursor: "pointer", color: R.tit, fontFamily: FMARCA.body } }, t); }));
  // Pie fijo del panel con los botones
  const PiePanel = ({ izq, children }) => h("div", { style: { position: "sticky", bottom: 0, marginTop: "auto", marginLeft: "-20px", marginRight: "-20px", padding: "12px 20px", background: R.card, borderTop: "1px solid " + R.borde, display: "flex", alignItems: "center", gap: "8px", flexWrap: "wrap", zIndex: 2 } },
    h("div", { style: { flex: 1, minWidth: "120px", fontSize: "12.5px", color: R.suave } }, izq || null), children);

  // ================= catálogos =================
  async function cargarCatalogos() {
    // Modelos de interés (Jose 12/12/2026): los nuevos de la copia de BC entran solos (marca + modelo sin repetir).
    const [modelosBC, fases, catal, modelos, acciones] = await Promise.all([
      q(sb().rpc("ventas_modelos_desde_bc")).catch(() => null), // sin script 12: sin carga
      q(sb().from("ventas_fase").select("*").order("orden")),
      q(sb().from("ventas_catalogo").select("*").order("lista").order("orden")),
      q(sb().from("ventas_modelo").select("*").order("orden")),
      q(sb().from("ventas_accion").select("*").order("orden")),
    ]);
    const idx = (arr) => Object.fromEntries(arr.map((x) => [x.id, x]));
    const porLista = {};
    for (const c of catal) (porLista[c.lista] = porLista[c.lista] || []).push(c);
    const abiertas = fases.filter((f) => f.tipo === "abierta" && f.activo);
    return {
      fases, fase: idx(fases), catal: idx(catal), porLista, modelos, modelo: idx(modelos), acciones, accion: idx(acciones), modelosBC,
      faseInicial: abiertas[0] || fases[0],
      // opciones activas (+ la actual aunque esté desactivada, para no perderla al editar)
      ops(lista, actual) { return (porLista[lista] || []).filter((c) => c.activo || String(c.id) === String(actual)).map((c) => [c.id, c.nombre]); },
      nom(id) { return id == null ? "—" : (this.catal[id] || {}).nombre || "#" + id; },
    };
  }

  // ================= carga de oportunidades =================
  // ~1.000 oportunidades/año: se cargan las no anuladas con sus fichas e intereses y se filtra en el navegador.
  async function cargarOportunidades() {
    const ops = await q(sb().from("ventas_oportunidad_resumen").select("*").eq("anulada", false).order("fecha_entrada", { ascending: false }).limit(3000));
    const ids = ops.map((o) => o.id);
    // Todo a la vez (Jose 21/12/2026: la carga iba lenta)
    const [fichas, icat, imod, iveh, vehs, corr] = await Promise.all([
      enTrozos("ventas_ficha", "*", "id", ops.map((o) => o.ficha_id)),
      enTrozos("ventas_oportunidad_catalogo", "oportunidad_id,catalogo_id", "oportunidad_id", ids),
      enTrozos("ventas_oportunidad_modelo", "oportunidad_id,modelo_id", "oportunidad_id", ids),
      // vehículos concretos del interés (script 09); si aún no existe la tabla, sin ellos
      enTrozos("ventas_oportunidad_vehiculo", "oportunidad_id,vehiculo_bc_no,estado", "oportunidad_id", ids).catch(() => []),
      leerProductos(ops.map((o) => o.vehiculo_bc_no).filter(Boolean)),
      enTrozos("ventas_oportunidad_responsable", "oportunidad_id,email,porcentaje", "oportunidad_id", ids).catch(() => []),   // script 66
      enTrozos("ventas_oportunidad", "numero,codigo", "id", ids).then(guardaCod).catch(() => {}),   // nº con el año (script 94)
    ]);
    const cliDe = await leerClientesBC(fichas);
    const intV = {};
    for (const r of iveh) if (r.estado !== "descartado") (intV[r.oportunidad_id] = intV[r.oportunidad_id] || []).push(r.vehiculo_bc_no);
    const vehIdx = Object.fromEntries(vehs.map((v) => [v.no, v]));
    const fichaIdx = Object.fromEntries(fichas.map((f) => [f.id, f]));
    const intC = {}, intM = {};
    for (const r of icat) (intC[r.oportunidad_id] = intC[r.oportunidad_id] || []).push(r.catalogo_id);
    for (const r of imod) (intM[r.oportunidad_id] = intM[r.oportunidad_id] || []).push(r.modelo_id);
    const corrDe = {}; for (const r of corr || []) (corrDe[r.oportunidad_id] = corrDe[r.oportunidad_id] || []).push(r);
    return ops.map((o) => { const fi = fichaIdx[o.ficha_id] || null; return { ...o, _corr: corrDe[o.id] || [], _ficha: fi, _bc: cliDe(fi, o.vehiculo_bc_no && vehIdx[o.vehiculo_bc_no] ? vehIdx[o.vehiculo_bc_no].empresa : null), _intC: intC[o.id] || [], _intM: intM[o.id] || [], _intV: intV[o.id] || [], _veh: o.vehiculo_bc_no ? vehIdx[o.vehiculo_bc_no] || null : null }; });
  }
  const nombreModelo = (cat, id) => { let m = cat.modelo[id]; if (m && m.fusionado_en && cat.modelo[m.fusionado_en]) m = cat.modelo[m.fusionado_en]; if (!m) return null; const marca = cat.nom(m.marca_id); return (marca && marca !== "—" && !/^otras$/i.test(marca) ? marca + " " : "") + m.nombre; };
  const nombreCli = (fi, bc) => (bc && bc.nombre) || (fi && (fi.nombre || fi.persona_contacto)) || (fi ? "(ficha sin nombre)" : "(anónimo)");
  const telCli = (fi, bc) => (bc && (bc.movil || bc.telefono)) || (fi && (fi.telefono || fi.telefono2)) || "";
  const mailCli = (fi, bc) => (bc && bc.email) || (fi && fi.email) || "";

  // Puede editar la oportunidad (refleja la policy; la base de datos decide de verdad)
  const textoProx = (cat, o) => [((cat.accion[o.accion_siguiente_id] || {}).nombre || ""), o.proxima_accion_nota || (o.accion_siguiente_id ? "" : "Sin próxima acción")].filter(Boolean).join(": ") + (o.fecha_proxima_accion ? " · " + fFechaHora(o.fecha_proxima_accion) : "");
  // Varios responsables (Jose 23/12/2026, script 66): el principal y los corresponsables; reparto a partes iguales
  // salvo que Dirección ponga % a los corresponsables (el principal se queda el resto hasta 100)
  const esMia = (o, yo) => !!o && !!yo && (o.responsable_email === yo || (o._corr || []).some((c) => c.email === yo));
  function cuotaDe(o, email) {
    const cs = (o && o._corr) || [];
    if (!cs.length) return o && o.responsable_email === email ? 1 : 0;
    const conPct = cs.some((c) => c.porcentaje != null);
    if (o.responsable_email === email) return conPct ? Math.max(0, 100 - cs.reduce((t, c) => t + Number(c.porcentaje || 0), 0)) / 100 : 1 / (cs.length + 1);
    const c = cs.find((x) => x.email === email); if (!c) return 0;
    return conPct ? Number(c.porcentaje || 0) / 100 : 1 / (cs.length + 1);
  }
  const puedeEditar = (ctx, o) => ctx.rol === "admin" || ctx.gestor || (ctx.rol === "comercial" && esMia(o, ctx.yo));

  // ================= agenda =================
  function clasificar(o, cat, ahora) {
    const f = cat.fase[o.fase_id] || {};
    // Aplazadas: todas, no solo las que ya toca reactivar (Jose 14/12/2026); las vencidas se destacan
    if (f.tipo === "aplazada") return "reactivar";
    if (f.tipo !== "abierta") return null;
    if (cat.faseInicial && o.fase_id === cat.faseInicial.id && !o.ultimo_contacto_efectivo && !o.ultimo_intento) return "nuevas";
    if (!o.fecha_proxima_accion) return "atrasadas";
    const t = new Date(o.fecha_proxima_accion), ini = iniDia(ahora), fin = new Date(ini.getTime() + 864e5);
    if (t < ini) return "atrasadas";
    if (t < fin) return "hoy";
    return "proximas";
  }
  // Orden D-42: próxima acción, fase (más avanzada antes) y horizonte (más cercano antes). Sin prioridad manual.
  function ordenarAgenda(lista, cat) {
    const horiz = (o) => (cat.catal[o.horizonte_id] || { orden: 999 }).orden;
    const fo = (o) => (cat.fase[o.fase_id] || { orden: 0 }).orden;
    const fecha = (o) => o.fecha_proxima_accion || (o.fecha_reactivacion ? o.fecha_reactivacion + "T00:00:00" : "") || o.fecha_entrada || "";
    return lista.slice().sort((a, b) => fecha(a).localeCompare(fecha(b)) || fo(b) - fo(a) || horiz(a) - horiz(b));
  }
  function textoBusqueda(o, cat) {
    const fi = o._ficha || {}, bc = o._bc || {};
    return norm([codOp(o.numero), fi.nombre, fi.persona_contacto, fi.email, fi.nif, fi.localidad, bc.nombre, bc.email, bc.nif, fi.bc_no,
      o.responsable_email, (cat.fase[o.fase_id] || {}).nombre, o.vehiculo_elegido_txt, o.observaciones,
      ...o._intC.map((id) => cat.nom(id)), ...o._intM.map((id) => (cat.modelo[id] || {}).nombre)].join(" ")) +
      " " + digitos(fi.telefono) + " " + digitos(fi.telefono2) + " " + digitos(bc.telefono) + " " + digitos(bc.movil);
  }
  function coincide(o, cat, texto) {
    const t = norm(texto).trim(); if (!t) return true;
    const base = textoBusqueda(o, cat);
    return t.split(/\s+/).every((p) => { const d = digitos(p); return d.length >= 3 && d.length === p.length ? base.includes(d) : base.includes(p); });
  }

  // Fila compacta (una línea): nº y cliente · fase · próxima acción y fecha · responsable · botón de actividad.
  function FilaOp({ ctx, o, onAbrir, onActividad, seccion, ancha }) {
    const { T, cat } = ctx;
    const f = cat.fase[o.fase_id];
    const atrasada = o.fecha_proxima_accion && new Date(o.fecha_proxima_accion) < iniDia();
    const intereses = [...o._intC.map((id) => cat.nom(id)), ...o._intM.map((id) => (cat.modelo[id] || {}).nombre)].filter(Boolean);
    const tel = telCli(o._ficha, o._bc);
    const detalle = [tel, cat.nom(o.canal_id) !== "—" ? cat.nom(o.canal_id) : null, o.centro_responsable_id ? cat.nom(o.centro_responsable_id) : null, intereses.slice(0, 3).join(", ")].filter(Boolean).join(" · ");
    const una = { overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", minWidth: 0 };
    const ms = marcaStock(ctx, o); // interesada en un vehículo del stock a vender: se marca, sin cambiar el orden (D-58)
    return h("div", { "data-ventas-op": o.numero, title: detalle, onClick: () => onAbrir(o.id),
      // Buscar (ancha; Jose 22/12/2026): el detalle va en su propia columna y la fila se reparte a lo ancho
      style: { display: "grid", gridTemplateColumns: ancha ? "minmax(0,1.15fr) minmax(0,1.6fr) 130px minmax(0,1fr) 110px 26px" : "minmax(0,1fr) 162px minmax(0,140px) 64px 26px", gap: ancha ? "14px" : "8px", alignItems: "center", padding: "4px 8px 4px 10px", borderTop: `1px solid ${T.border}`, cursor: "pointer", fontSize: "13px", lineHeight: "20px" } },
      h("div", { style: una },
        h("span", { style: { color: T.inkFaint, fontFamily: ctx.F.mono, fontSize: "11.5px", marginRight: "5px" } }, codOp(o.numero)),
        h("b", { style: { color: T.ink } }, nombreCli(o._ficha, o._bc)),
        ms ? h("span", { style: { marginLeft: "6px" }, title: "Interesada en un vehículo del stock a vender: " + textoVeh(ms) }, h(NivelChip, { s: ms, txt: nombreNivel(ms) + " " + codVeh(ms) })) : null,
        detalle && !ancha ? h("span", { style: { color: T.inkSoft, fontSize: "12px" } }, "  " + detalle) : null),
      ancha ? h("div", { style: { ...una, color: T.inkSoft, fontSize: "12px" } }, detalle) : null,
      h("div", { style: { ...una, textAlign: ancha ? "left" : "right" }, title: f ? f.nombre : "" }, h(Chip, { c: colorFase(f) }, f ? f.nombre : "—")),
      seccion === "reactivar"
        ? (!o.fecha_reactivacion || o.fecha_reactivacion <= hoyISO()
          ? h("div", { "data-ventas-reactivar-ya": "1", style: { ...una, color: T.danger, fontWeight: 700 } }, "Reactivar ya · ", fFecha(o.fecha_reactivacion))
          : h("div", { style: { ...una, color: T.ink } }, "Reactivar ", h("b", null, fFecha(o.fecha_reactivacion))))
        : h("div", { style: una },
          h("span", { style: { color: atrasada ? T.danger : T.inkSoft, fontWeight: atrasada ? 700 : 500, fontSize: "12px" } }, fFechaHora(o.fecha_proxima_accion) + " "),
          h("span", { style: { color: T.ink, fontWeight: 600 }, title: textoProx(cat, o) }, o.proxima_accion_nota || (cat.accion[o.accion_siguiente_id] || {}).nombre || "Sin acción")),
      h("div", { style: { ...una, color: T.inkSoft, fontSize: "12px" } }, corto(o.responsable_email)),
      h("button", { title: "Registrar actividad", "aria-label": "Registrar actividad", "data-ventas-act": o.numero, onClick: (e) => { e.stopPropagation(); onActividad(o); }, style: { ...btn(T), padding: "0", width: "26px", height: "24px", lineHeight: "22px", fontSize: "15px" } }, "+"));
  }

  // ================= objetivos y temporada =================
  // Temporada: 1 de septiembre a 31 de agosto. Se identifica por el año de inicio (2026 = 2026/27).
  const MESES = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"];
  const mesISO = (y, m) => { const d = new Date(y, m, 1); return d.getFullYear() + "-" + pad(d.getMonth() + 1) + "-01"; }; // m: 0-11, admite desbordes
  const mesDe = (iso) => (iso ? String(iso).slice(0, 7) + "-01" : null);
  const nombreMes = (iso) => { const [y, m] = iso.split("-").map(Number); return MESES[m - 1] + " " + y; };
  const tempDe = (iso) => { const [y, m] = String(iso).split("-").map(Number); return m >= 9 ? y : y - 1; };
  const tempTxt = (y) => y + "/" + String((y + 1) % 100).padStart(2, "0");
  const mesesTemp = (y) => Array.from({ length: 12 }, (_, i) => mesISO(y, 8 + i));
  const enTemp = (iso, y) => !!iso && tempDe(String(iso).slice(0, 10)) === y;
  // Conseguidos por mes y tipo: compromisos en el mes de su señal (o de la factura si se facturó sin señal),
  // menos las señales devueltas (Compromiso → Perdida) en el mes en que se pierden (Jose 09/12/2026).
  function conseguidosPorMes(ops, cat, peso) {
    const r = {}; const suma = (mes, t, n) => { if (!mes || !t) return; r[mes] = r[mes] || {}; r[mes][t] = (r[mes][t] || 0) + n; };
    for (const o of ops) {
      if (o.anulada || !o.fecha_compromiso) continue;
      const p = peso ? peso(o) : 1;   // aportación de cada responsable según el reparto (script 66)
      suma(mesDe(o.fecha_compromiso), o.tipo_vehiculo_id, p);
      if ((cat.fase[o.fase_id] || {}).tipo === "perdida") suma(mesDe(o.fecha_perdida || o.fecha_compromiso), o.tipo_vehiculo_id, -p);
    }
    return r;
  }

  function PanelAgenda({ ctx, opsFiltro, objetivos, errObj, soloTabla }) {
    const { T, cat, ops } = ctx;
    const hoy = hoyISO(), mesHoy = mesDe(hoy), tHoy = tempDe(hoy);
    const [temp, setTemp] = useState(tHoy);
    const [mesRes, setMesRes] = useState(() => { const [y, m] = hoy.split("-").map(Number); return mesISO(y, m - 2); });
    const [mesPlan, setMesPlan] = useState(() => { const [y, m] = hoy.split("-").map(Number); return mesISO(y, m); });
    // En juego: abiertas y aplazadas (con su %), según el filtro de responsable y centro
    const enJuego = opsFiltro.filter((o) => ["abierta", "aplazada"].includes((cat.fase[o.fase_id] || {}).tipo));
    const ponderado = enJuego.reduce((s, o) => s + Number(o.valor_ponderado || 0), 0);
    // Objetivos: de toda la empresa (centro y responsable vacíos)
    const obj = (objetivos || []).filter((x) => x.centro_id == null && !x.responsable_email);
    const plan = {}; for (const x of obj) { const m = mesDe(x.mes); plan[m] = plan[m] || {}; plan[m][x.tipo_vehiculo_id] = (plan[m][x.tipo_vehiculo_id] || 0) + Number(x.unidades || 0); }
    const cons = conseguidosPorMes(ops, cat);
    const meses = mesesTemp(temp);
    const hasta = meses.filter((m) => m <= mesHoy);
    const sum = (src, ms, t) => ms.reduce((s, m) => s + ((src[m] || {})[t] || 0), 0);
    const tipos = (cat.porLista.estado_vehiculo || []).filter((c) => c.activo || meses.some((m) => (plan[m] || {})[c.id] || (cons[m] || {})[c.id]));
    const filas = tipos.map((c) => ({ id: c.id, nombre: c.nombre,
      planT: sum(plan, meses, c.id), consT: sum(cons, meses, c.id),
      planH: sum(plan, hasta, c.id), consH: sum(cons, hasta, c.id),
      planM: sum(plan, [mesHoy], c.id), consM: sum(cons, [mesHoy], c.id),
      planR: sum(plan, [mesRes], c.id), consR: sum(cons, [mesRes], c.id), planP: sum(plan, [mesPlan], c.id) }))
      .filter((f) => f.planT || f.consT || f.planP || f.planR || f.consR);
    const tot = filas.reduce((a, f) => { for (const k of Object.keys(f)) if (typeof f[k] === "number" && k !== "id") a[k] = (a[k] || 0) + f[k]; return a; }, { nombre: "Total" });
    const pct = (n, d) => (d ? Math.round((n * 100) / d) + " %" : "—");
    const sg = (n) => (n > 0 ? "+" + n : n < 0 ? "−" + Math.abs(n) : "0");
    const saldo = (c, p) => { const d = c - p; return h("span", { style: { color: d >= 0 ? "#1F7A34" : "#C62828", fontWeight: 800 } }, sg(d) + " · " + (p ? sg(Math.round((d * 100) / p)) + " %" : "—")); };
    const temps = [...new Set([tHoy, tHoy + 1, ...obj.map((x) => tempDe(x.mes)), ...ops.filter((o) => o.fecha_compromiso).map((o) => tempDe(o.fecha_compromiso))])].sort();
    const mesesOpc = [...new Set([...mesesTemp(temp - 1), ...meses, ...mesesTemp(temp + 1)])].map((m) => [m, nombreMes(m)]);
    const selPeq = (val, onChange, options, k) => h("select", { "data-ventas-sel": k, value: String(val), onChange: (e) => onChange(e.target.value), style: { ...inp(T), width: "auto", padding: "3px 8px", fontSize: "13px" } }, options.map(([v, l]) => h("option", { key: v, value: String(v) }, l)));
    const th = (t, al) => h("th", { style: { fontSize: "11px", color: T.inkSoft, textTransform: "uppercase", fontWeight: 700, textAlign: al || "right", padding: "3px 8px", borderBottom: `1px solid ${T.border}`, position: "sticky", top: 0, zIndex: 1, background: T.surface, whiteSpace: "normal", verticalAlign: "bottom", lineHeight: 1.2 } }, t);
    const td = (c, al, bold) => h("td", { style: { textAlign: al || "right", padding: "3px 8px", whiteSpace: "nowrap", fontWeight: bold ? 800 : 400 } }, c);
    const fila = (f, total) => h("tr", { key: f.nombre, style: total ? { borderTop: `1px solid ${T.borderHi}` } : null },
      td(f.nombre, "left", true), td(f.planT, null, total), td(f.consT + " · " + pct(f.consT, f.planT), null, total),
      td(saldo(f.consH, f.planH)), td(saldo(f.consM, f.planM)), td(saldo(f.consR, f.planR)), td(f.planP, null, total));
    return h("div", { style: { display: "grid", gridTemplateColumns: soloTabla ? "minmax(0, 1fr)" : "minmax(200px, 260px) minmax(0, 1fr)", gap: "10px", marginBottom: "12px" } },
      soloTabla ? null : h("div", { "data-ventas-enjuego": "1", style: { ...caja(T), padding: "12px 14px" } },
        h(Lbl, { T }, "Operaciones en juego"),
        h("div", { style: { fontSize: "30px", fontWeight: 800, lineHeight: 1.1 } }, enJuego.length),
        h("div", { style: { fontSize: "12px", color: T.inkSoft } }, "abiertas y aplazadas"),
        h("div", { style: { fontSize: "22px", fontWeight: 800, color: MARCA.principal, marginTop: "6px" } }, eurT(ponderado)),
        h("div", { style: { fontSize: "12px", color: T.inkSoft } }, "valor ponderado (importe × probabilidad)")),
      h("div", { "data-ventas-objetivos": "1", style: { ...caja(T), padding: "10px 12px", overflowX: "auto" } },
        h("div", { style: { display: "flex", flexWrap: "wrap", alignItems: "center", gap: "8px", marginBottom: "6px" } },
          h("span", { style: { fontSize: "12px", fontWeight: 800, textTransform: "uppercase", letterSpacing: "0.06em" } }, "Objetivos de compromisos · empresa"),
          selPeq(temp, (v) => setTemp(Number(v)), temps.map((y) => [y, "Temporada " + tempTxt(y)]), "temp"),
          h("span", { style: { flex: 1 } }),
          h("span", { style: { fontSize: "12px", color: T.inkSoft } }, "Resultado de:"), selPeq(mesRes, setMesRes, mesesOpc, "res"),
          h("span", { style: { fontSize: "12px", color: T.inkSoft } }, "Planificado de:"), selPeq(mesPlan, setMesPlan, mesesOpc, "plan")),
        errObj ? h("div", { style: { fontSize: "12.5px", color: T.warn } }, "No se pudieron leer los objetivos (" + errObj + "). ¿Está ejecutado el script 05 en esta base de datos?")
          : !filas.length ? h("div", { style: { fontSize: "12.5px", color: T.inkSoft } }, "Sin objetivos para la temporada " + tempTxt(temp) + ". Los fija el gerente en Dirección (Objetivos de compromisos).")
            : h("table", { style: { borderCollapse: "collapse", width: "100%", fontSize: "13px" } },
              h("thead", null, h("tr", null, th("Tipo de vehículo", "left"), th("Planificados temporada"), th("Conseguidos temporada"), th(temp === tHoy ? "Saldo hasta hoy" : "Saldo temporada"), th("Saldo " + MESES[Number(mesHoy.slice(5, 7)) - 1]), th("Resultado " + nombreMes(mesRes).split(" ")[0]), th("Planificados " + nombreMes(mesPlan).split(" ")[0]))),
              h("tbody", null, filas.map((f) => fila(f)), filas.length > 1 ? fila(tot, true) : null)),
        h("div", { style: { fontSize: "11.5px", color: T.inkFaint, marginTop: "4px" } }, "Conseguido = Compromiso (señal) en su fecha, o la factura si pasó a Facturada sin señal; las señales devueltas se restan en el mes en que se pierden. Saldo = conseguidos − planificados (meses enteros).")));
  }

  // Cerradas de la temporada: compromisos (señal), ganadas (factura) y perdidas (fecha de pérdida)
  function CerradasTemporada({ ctx, opsFiltro, onAbrir }) {
    const { T, cat } = ctx;
    const tHoy = tempDe(hoyISO());
    const [temp, setTemp] = useState(tHoy);
    const [abierta, setAbierta] = useState(null);
    const listas = [
      ["compromisos", "Compromisos", "f7", opsFiltro.filter((o) => enTemp(o.fecha_compromiso, temp)), (o) => o.fecha_compromiso, (o) => o.importe_compromiso],
      ["ganadas", "Ganadas", "fg", opsFiltro.filter((o) => (cat.fase[o.fase_id] || {}).tipo === "ganada" && enTemp(o.fecha_real_factura, temp)), (o) => o.fecha_real_factura, (o) => o.importe_final != null ? o.importe_final : o.importe_compromiso],
      ["perdidas", "Perdidas", "fp", opsFiltro.filter((o) => (cat.fase[o.fase_id] || {}).tipo === "perdida" && enTemp(o.fecha_perdida, temp)), (o) => o.fecha_perdida, () => null],
    ];
    const temps = [...new Set([tHoy, ...opsFiltro.flatMap((o) => [o.fecha_compromiso, o.fecha_real_factura, o.fecha_perdida]).filter(Boolean).map((x) => tempDe(x))])].sort();
    const una = { overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", minWidth: 0 };
    const sel = listas.find((l) => l[0] === abierta);
    return h("section", { "data-ventas-cerradas": "1", style: { ...caja(T), padding: "8px 12px", marginTop: "10px" } },
      h("div", { style: { display: "flex", flexWrap: "wrap", alignItems: "center", gap: "12px" } },
        h("span", { style: { fontSize: "12px", fontWeight: 800, textTransform: "uppercase", letterSpacing: "0.06em" } }, "Cerradas de la temporada"),
        h("select", { value: String(temp), onChange: (e) => setTemp(Number(e.target.value)), style: { ...inp(T), width: "auto", padding: "3px 8px", fontSize: "13px" } }, temps.map((y) => h("option", { key: y, value: String(y) }, tempTxt(y)))),
        listas.map(([k, t, c, l]) => h("button", { key: k, "data-ventas-cerr": k, "aria-expanded": abierta === k, onClick: () => setAbierta(abierta === k ? null : k), style: { background: "transparent", border: "none", cursor: "pointer", fontFamily: "inherit", fontWeight: 800, fontSize: "13px", color: T.ink, display: "flex", alignItems: "center", gap: "6px" } },
          (abierta === k ? "▾ " : "▸ ") + t, h(Chip, { c }, String(l.length))))),
      sel ? (sel[3].length ? h("div", { style: { marginTop: "6px", maxHeight: "40vh", overflowY: "auto" } },
        sel[3].slice().sort((a, b) => String(sel[4](b)).localeCompare(String(sel[4](a)))).map((o) => h("div", { key: o.id, onClick: () => onAbrir(o.id), style: { display: "grid", gridTemplateColumns: "minmax(0,1.4fr) 110px minmax(0,1.4fr) 80px 90px 70px", gap: "8px", padding: "4px 4px", borderTop: `1px solid ${T.border}`, fontSize: "13px", cursor: "pointer", alignItems: "center" } },
          h("div", { style: una }, h("span", { style: { color: T.inkFaint, fontSize: "11.5px", marginRight: "5px" } }, codOp(o.numero)), h("b", null, nombreCli(o._ficha, o._bc)),
            sel[0] === "compromisos" && (cat.fase[o.fase_id] || {}).tipo !== "abierta" ? h("span", { style: { marginLeft: "6px" } }, h(Chip, { c: colorFase(cat.fase[o.fase_id]) }, (cat.fase[o.fase_id] || {}).nombre)) : null),
          h("div", { style: una }, sel[0] === "perdidas" ? cat.nom(o.motivo_perdida_id) : cat.nom(o.tipo_vehiculo_id)),
          h("div", { style: { ...una, color: T.inkSoft } }, o._veh ? textoVeh(o._veh) : [nombreModelo(cat, o.vehiculo_modelo_id), o.vehiculo_elegido_txt].filter(Boolean).join(" · ") || "—"),
          h("div", { style: una }, fFecha(sel[4](o))),
          h("div", { style: { ...una, textAlign: "right", fontWeight: 700 } }, sel[5](o) != null ? eurT(sel[5](o)) : ""),
          h("div", { style: { ...una, color: T.inkSoft, fontSize: "12px" } }, corto(o.responsable_email)))))
        : h("div", { style: { fontSize: "12.5px", color: T.inkFaint, marginTop: "6px" } }, "Ninguna en la temporada " + tempTxt(temp) + ".")) : null);
  }

  // ================= agenda rediseñada (Jose 16/12/2026: «Agenda elegida + objetivos y prioridad de venta») =================
  // Arriba: objetivo del mes del equipo (por tipo, «faltan N en X días», tu aportación informativa) y 4 cifras.
  // En medio: lista Atrasadas / Hoy / Próximos 7 días a la izquierda y vista previa de la oportunidad a la derecha.
  // Abajo: «Prioridad de venta» (4 vehículos que más urge vender) y las cerradas de la temporada.
  // Colores del rediseño. Tema oscuro (Jose 21/12/2026: textos que no se leían): se rellenan con los del tema del
  // cockpit en cada pintado (temaR, al principio de VentasView).
  const R_CLARO = { borde: "#E3E6EA", bordeHi: "#CBD2D9", linea: "#EEF0F3", suave: "#5B6670", fondo: "#F4F5F7", fila: "#FAFBFC", sel: "#FFF4E6", gris: "#E9EDF1",
    card: "#FFFFFF", tx: MARCA.negro, tit: MARCA.secundario, rojo: "#B42318", rojoBg: "#FDECEA", rojoBd: "#F4C7C3", ambarTxt: "#7A4A00" };
  const R = { ...R_CLARO };
  function temaR(T) {
    if (!esOscuro(T)) return Object.assign(R, R_CLARO);
    Object.assign(R, { borde: T.border, bordeHi: T.borderHi || T.border, linea: T.border, suave: T.inkSoft, fondo: T.bgAlt, fila: T.bgAlt, sel: T.brandSoft || "#4A3412",
      gris: T.border, card: T.surface, tx: T.ink, tit: T.ink, rojo: T.danger || "#F87171", rojoBg: "#3A1F1F", rojoBd: "#7A3030", ambarTxt: T.warn || "#F5B455" });
  }
  const tarjeta = (extra) => ({ background: R.card, border: `1px solid ${R.borde}`, borderRadius: "16px", ...extra });
  const DIAS_SEM = ["dom", "lun", "mar", "mié", "jue", "vie", "sáb"];
  // Fecha de la próxima acción en palabras: «Ayer», «Hace 3 días», «10:30», «jue 18»…
  function cuandoTxt(iso) {
    if (!iso) return "Sin fecha";
    const d = new Date(iso); if (isNaN(d)) return "—";
    const dias = Math.round((iniDia(d) - iniDia()) / 864e5);
    if (dias === 0) return d.getHours() || d.getMinutes() ? pad(d.getHours()) + ":" + pad(d.getMinutes()) : "Hoy";
    if (dias === -1) return "Ayer";
    if (dias < 0) return "Hace " + -dias + " días";
    if (dias === 1) return "Mañana" + (d.getHours() || d.getMinutes() ? " " + pad(d.getHours()) + ":" + pad(d.getMinutes()) : "");
    if (dias < 7) return DIAS_SEM[d.getDay()] + " " + d.getDate();
    return fFecha(iso);
  }
  const tipoAccion = (cat, o) => (cat.accion[o.accion_siguiente_id] || {}).nombre || "";

  // Banda superior: objetivo del mes (equipo, por tipo), tu aportación y cuatro cifras
  function CabeceraAgenda({ ctx, grupos, opsFiltro, objetivos, errObj, verDetalle, setVerDetalle }) {
    const { T, cat, ops, yo } = ctx;
    const hoy = hoyISO(), mes = mesDe(hoy), temp = tempDe(hoy);
    const obj = (objetivos || []).filter((x) => x.centro_id == null && !x.responsable_email);
    const plan = {}; for (const x of obj) { const m = mesDe(x.mes); plan[m] = plan[m] || {}; plan[m][x.tipo_vehiculo_id] = (plan[m][x.tipo_vehiculo_id] || 0) + Number(x.unidades || 0); }
    const cons = conseguidosPorMes(ops, cat);
    const mias = conseguidosPorMes(ops.filter((o) => esMia(o, yo)), cat, (o) => cuotaDe(o, yo));
    const sumMes = (src, m) => Object.values(src[m] || {}).reduce((s, n) => s + n, 0);
    const meses = mesesTemp(temp).filter((m) => m <= mes);
    const tipos = (cat.porLista.estado_vehiculo || []).filter((c) => (plan[mes] || {})[c.id] || (cons[mes] || {})[c.id]);
    const planMes = sumMes(plan, mes), consMes = sumMes(cons, mes), miasMes = sumMes(mias, mes);
    const planTemp = mesesTemp(temp).reduce((s, m) => s + sumMes(plan, m), 0), consTemp = meses.reduce((s, m) => s + sumMes(cons, m), 0);
    const fin = new Date(Number(mes.slice(0, 4)), Number(mes.slice(5, 7)), 0);
    const quedan = Math.max(0, Math.round((fin - iniDia()) / 864e5) + 1);
    const faltan = Math.max(0, planMes - consMes);
    const acuerdo = ops.filter((o) => esMia(o, yo) && (cat.fase[o.fase_id] || {}).clave === "acuerdo").length;
    const abiertas = opsFiltro.filter((o) => (cat.fase[o.fase_id] || {}).tipo === "abierta");
    const ponderado = opsFiltro.filter((o) => ["abierta", "aplazada"].includes((cat.fase[o.fase_id] || {}).tipo)).reduce((s, o) => s + Number(o.valor_ponderado || 0), 0);
    const lblR = (t) => h("div", { style: { fontSize: "12px", fontWeight: 700, color: R.suave, textTransform: "uppercase" } }, t);
    const cifra = (n, t, rojo, peq, k) => h("div", { "data-ventas-cifra": k, style: { ...tarjeta({ borderRadius: "14px", padding: "10px 14px" }), ...(rojo && n ? { background: R.rojoBg, borderColor: R.rojoBd } : null) } },
      h("div", { style: { fontSize: peq ? "19px" : "24px", fontWeight: 700, color: rojo && n ? R.rojo : R.tx, paddingTop: peq ? "3px" : 0, whiteSpace: "nowrap" } }, n),
      h("div", { style: { fontSize: "12px", color: R.suave } }, t));
    return h("div", { "data-ventas-cabecera": "1", style: { display: "flex", flexWrap: "wrap", gap: "12px", marginBottom: "12px" } },
      h("div", { "data-ventas-objetivo-mes": "1", style: { ...tarjeta({ padding: "14px 20px" }), flex: "2.2 1 640px", display: "flex", flexWrap: "wrap", gap: "20px", alignItems: "center", minWidth: 0 } },
        h("div", { style: { width: "190px" } },
          lblR("Objetivo " + MESES[Number(mes.slice(5, 7)) - 1]),
          errObj ? h("div", { style: { fontSize: "13px", color: T.warn, marginTop: "4px" } }, "No se pudieron leer los objetivos.")
            : !planMes ? h("div", { style: { fontSize: "13px", color: R.suave, marginTop: "6px" } }, "Sin objetivo para este mes. Lo fija el gerente en Dirección (Objetivos de compromisos).")
            : h(React.Fragment, null,
              h("div", { style: { fontSize: "34px", fontWeight: 700, marginTop: "2px", color: R.tx } }, consMes, h("span", { style: { fontSize: "18px", color: R.suave } }, " / " + planMes)),
              h("div", { style: { fontSize: "13px", color: R.suave } }, "compromisos del equipo"),
              h("div", { "data-ventas-faltan": "1", style: { fontSize: "13px", marginTop: "6px", color: faltan ? R.ambarTxt : "#1F7A34", fontWeight: 700 } },
                faltan ? "Faltan " + faltan + " en " + quedan + (quedan === 1 ? " día" : " días") : "Objetivo del mes cumplido"))),
        h("div", { style: { flex: "1 1 220px", display: "flex", flexDirection: "column", gap: "10px", minWidth: 0 } },
          tipos.length ? tipos.map((c) => { const p = (plan[mes] || {})[c.id] || 0, n = Math.max(0, (cons[mes] || {})[c.id] || 0), pc = p ? Math.min(100, Math.round((n * 100) / p)) : 100;
            return h("div", { key: c.id, style: { fontSize: "13px" } },
              h("div", { style: { display: "flex", justifyContent: "space-between" } }, h("span", null, c.nombre), h("b", null, n + " / " + p)),
              h("div", { style: { height: "10px", background: R.gris, borderRadius: "6px", marginTop: "5px", overflow: "hidden" } },
                h("div", { style: { width: pc + "%", height: "100%", background: pc >= 100 ? MARCA.secundario : MARCA.principal, borderRadius: "6px" } }))); })
            : h("div", { style: { fontSize: "13px", color: R.suave } }, "Sin datos por tipo de vehículo este mes."),
          h("button", { type: "button", "data-ventas-ver-objetivos": "1", "aria-expanded": verDetalle, onClick: () => setVerDetalle(!verDetalle), style: { alignSelf: "flex-start", background: "none", border: "none", padding: 0, cursor: "pointer", fontFamily: "inherit", fontSize: "12.5px", color: R.tit, textDecoration: "underline" } },
            verDetalle ? "Ocultar el detalle de objetivos" : "Ver el detalle de objetivos (temporada y saldos)")),
        h("div", { "data-ventas-aportacion": "1", style: { width: "180px", borderLeft: `1px solid ${R.linea}`, paddingLeft: "20px" } },
          lblR("Tu aportación"),
          h("div", { style: { fontSize: "28px", fontWeight: 700, marginTop: "2px", color: R.tx } }, String(Math.round(Math.max(0, miasMes) * 100) / 100).replace(".", ","), h("span", { style: { fontSize: "14px", color: R.suave, fontWeight: 400 } }, " de " + Math.max(0, consMes))),
          h("div", { style: { fontSize: "13px", color: R.suave } }, "Temporada: " + consTemp + (planTemp ? " / " + planTemp : "") + " equipo"),
          acuerdo ? h("div", { style: { fontSize: "13px", marginTop: "4px" } }, acuerdo + (acuerdo === 1 ? " tuya" : " tuyas") + " en " + ((cat.fases.find((f) => f.clave === "acuerdo") || {}).nombre || "Acuerdo verbal")) : null)),
      h("div", { style: { flex: "1 1 300px", display: "grid", gridTemplateColumns: "1fr 1fr", gap: "10px" } },
        cifra(grupos.atrasadas.length, "Atrasadas", true, false, "atrasadas"),
        cifra(grupos.hoy.length, "Para hoy", false, false, "hoy"),
        cifra(abiertas.length, "Abiertas", false, false, "abiertas"),
        cifra(eurT(ponderado), "Ponderado (importe × probabilidad)", false, true, "ponderado")));
  }

  // Lista de la izquierda: Nuevas sin atender, Atrasadas, Hoy, Próximos 7 días y Más adelante (o solo Aplazadas)
  function ListaAgenda({ ctx, grupos, sel, onSel, filtro, setFiltro, responsables, verAplazadas, setVerAplazadas }) {
    const { T, cat, yo, personas } = ctx;
    const fin7 = new Date(iniDia().getTime() + 8 * 864e5);
    const prox7 = grupos.proximas.filter((o) => new Date(o.fecha_proxima_accion) < fin7);
    const despues = grupos.proximas.filter((o) => new Date(o.fecha_proxima_accion) >= fin7);
    const [verDespues, setVerDespues] = useState(() => lsGet("ver_despues", false));
    useEffect(() => lsSet("ver_despues", verDespues), [verDespues]);
    const bloques = verAplazadas ? [["reactivar", "Aplazadas", grupos.reactivar, R.tit]]
      : [["nuevas", "Nuevas sin atender", grupos.nuevas, R.ambarTxt], ["atrasadas", "Atrasadas", grupos.atrasadas, R.rojo], ["hoy", "Hoy", grupos.hoy, R.tx], ["prox7", "Próximos 7 días", prox7, R.suave], ["despues", "Más adelante", despues, R.suave]];
    const chip = (on, txt, onClick, k) => h("button", { type: "button", "data-ventas-chip": k, "aria-pressed": on, onClick, style: { cursor: "pointer", padding: "6px 12px", borderRadius: "999px", fontSize: "13px", fontFamily: "inherit", border: `1px solid ${on ? MARCA.secundario : R.bordeHi}`, background: on ? MARCA.secundario : R.card, color: on ? "#FFFFFF" : R.tx } }, txt);
    const selPeq = (val, vacioTxt, onChange, options, k) => h("select", { "data-ventas-filtro": k, value: val || "", onChange: (e) => onChange(e.target.value), style: { cursor: "pointer", padding: "5px 8px", borderRadius: "999px", fontSize: "13px", fontFamily: "inherit", border: `1px solid ${val ? MARCA.secundario : R.bordeHi}`, background: R.card, color: R.tx, maxWidth: "120px" } },
      h("option", { value: "" }, vacioTxt), options.map(([v, l]) => h("option", { key: v, value: v }, l)));
    const otros = responsables.filter((e) => e !== yo);
    const fila = (o, id) => {
      const f = cat.fase[o.fase_id] || {};
      const activa = sel === o.id;
      const atrasada = id === "atrasadas";
      const ms = marcaStock(ctx, o);
      const cuando = id === "reactivar" ? (o.fecha_reactivacion ? (o.fecha_reactivacion <= hoyISO() ? "Reactivar ya" : fFecha(o.fecha_reactivacion)) : "Sin fecha")
        : id === "nuevas" && !o.fecha_proxima_accion ? "Nueva" : cuandoTxt(o.fecha_proxima_accion);
      const linea2 = [tipoAccion(cat, o), o.proxima_accion_nota].filter(Boolean).join(" · ") || (id === "reactivar" ? "Aplazada" : "Sin próxima acción");
      return h("button", { key: o.id, type: "button", "data-ventas-op": o.numero, "aria-pressed": activa, onClick: () => onSel(o.id), onDoubleClick: () => onSel(o.id, true),
        style: { display: "block", width: "100%", textAlign: "left", fontFamily: "inherit", cursor: "pointer", padding: "10px 16px 10px 12px", border: "none", borderBottom: `1px solid ${R.linea}`, borderLeft: `4px solid ${activa ? MARCA.principal : "transparent"}`, background: activa ? R.sel : R.card, fontSize: "13px", color: R.tx } },
        h("div", { style: { display: "flex", justifyContent: "space-between", gap: "10px" } },
          h("b", { style: { fontSize: "14px", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", minWidth: 0 } }, nombreCli(o._ficha, o._bc)),
          h("span", { style: { color: atrasada || cuando === "Reactivar ya" ? R.rojo : id === "hoy" ? R.ambarTxt : R.suave, fontWeight: 700, whiteSpace: "nowrap" } }, cuando)),
        h("div", { style: { display: "flex", alignItems: "center", gap: "8px", marginTop: "3px" } },
          h("span", { style: { flex: 1, color: R.suave, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", minWidth: 0 } }, linea2),
          ms ? h(NivelChip, { s: ms, txt: nombreNivel(ms) }) : null,
          h(Chip, { c: colorFase(f) }, f.nombre || "—")));
    };
    return h("div", { "data-ventas-lista": "1", style: { ...tarjeta({ overflow: "hidden" }), flex: "1 1 480px", minWidth: "320px", display: "flex", flexDirection: "column" } },
      h("div", { style: { display: "flex", flexWrap: "wrap", gap: "6px", padding: "12px 14px", borderBottom: `1px solid ${R.borde}` } },
        chip(filtro.resp === "__yo" || filtro.resp === yo, "Mías", () => setFiltro({ ...filtro, resp: "__yo" }), "mias"),
        chip(!filtro.resp, "Equipo", () => setFiltro({ ...filtro, resp: "" }), "equipo"),
        otros.length ? selPeq(filtro.resp && filtro.resp !== "__yo" && filtro.resp !== yo ? filtro.resp : "", "Comercial ▾", (v) => setFiltro({ ...filtro, resp: v }), otros.map((e) => [e, nomPersona(personas, e)]), "resp") : null,
        selPeq(filtro.centro ? String(filtro.centro) : "", "Centro ▾", (v) => setFiltro({ ...filtro, centro: v }), cat.ops("centro").map(([v, l]) => [String(v), l]), "centro"),
        chip(verAplazadas, "Aplazadas " + grupos.reactivar.length, () => setVerAplazadas(!verAplazadas), "aplazadas")),
      h("div", { style: { overflowY: "auto", maxHeight: "max(420px, calc(100vh - 330px))" } },
        bloques.map(([id, t, lista, color]) => {
          if (!lista.length && id !== "hoy" && !verAplazadas) return null;
          const plegado = id === "despues" && !verDespues;
          return h("div", { key: id, "data-ventas-bloque": id },
            h("div", { onClick: id === "despues" ? () => setVerDespues(!verDespues) : undefined, style: { display: "flex", alignItems: "center", gap: "8px", fontSize: "12px", fontWeight: 700, textTransform: "uppercase", color, padding: "12px 16px 4px", background: R.fila, borderBottom: `1px solid ${R.linea}`, cursor: id === "despues" ? "pointer" : "default" } },
              id === "despues" ? (plegado ? "▸ " : "▾ ") : null, t, h("span", { style: { color: R.suave, fontWeight: 400 } }, String(lista.length))),
            plegado ? null : lista.length ? lista.map((o) => fila(o, id))
              : h("div", { style: { padding: "10px 16px", color: T.inkFaint, fontSize: "13px" } }, id === "hoy" ? "Nada para hoy." : "Ninguna."));
        }),
        !verAplazadas && !grupos.nuevas.length && !grupos.atrasadas.length && !grupos.hoy.length && !grupos.proximas.length
          ? h("div", { style: { padding: "16px", color: R.suave, fontSize: "13px" } }, "No hay oportunidades pendientes con estos filtros.") : null));
  }

  // Vista previa de la oportunidad seleccionada (derecha)
  function VistaPrevia({ ctx, o, onFicha, onActividad }) {
    const { cat } = ctx;
    const [acts, setActs] = useState(null);
    const [docs, setDocs] = useState(null);
    useEffect(() => {
      if (!o) return; let vivo = true; setActs(null); setDocs(null);
      (async () => {
        try { const r = await q(sb().from("ventas_actividad").select("id,fecha,accion_id,comentario,fase_anterior_id,fase_nueva_id").eq("oportunidad_id", o.id).order("fecha", { ascending: false }).limit(3)); if (vivo) setActs(r); } catch (e) { if (vivo) setActs([]); }
        const conds = [];
        if (o.numero) conds.push("oportunidad_numero.eq." + Number(o.numero));
        if (o._ficha && o._ficha.bc_no) conds.push("cliente_no.eq." + JSON.stringify(o._ficha.bc_no));
        if (!conds.length) { if (vivo) setDocs([]); return; }
        try { const r = await q(sb().from("ventas_bc_documento").select("tipo,numero,fecha,importe_con_iva,oportunidad_numero").eq("activo", true).eq("tipo", "oferta").or(conds.join(",")).order("fecha", { ascending: false }).limit(20)); if (vivo) setDocs(r); } catch (e) { if (vivo) setDocs([]); }
      })();
      return () => { vivo = false; };
    }, [o && o.id]);
    if (!o) return h("div", { "data-ventas-previa": "0", style: { ...tarjeta({ padding: "40px 26px" }), flex: "1 1 480px", minWidth: 0, color: R.suave, fontSize: "14px", textAlign: "center" } }, "Elige una oportunidad de la lista para ver su resumen.");
    const f = cat.fase[o.fase_id] || {};
    const aplazada = f.tipo === "aplazada";
    const atrasada = o.fecha_proxima_accion && new Date(o.fecha_proxima_accion) < iniDia();
    const centro = o.centro_responsable_id ? cat.nom(o.centro_responsable_id) : null;
    const contacto = [telCli(o._ficha, o._bc), mailCli(o._ficha, o._bc)].filter(Boolean).join(" · ");
    const intereses = [...o._intC.map((id) => cat.nom(id)), ...o._intM.map((id) => nombreModelo(cat, id))].filter((x) => x && x !== "—");
    const veh = o._veh ? [[o._veh.marca, o._veh.modelo].filter(Boolean).join(" ") || o._veh.no, [codVeh(o._veh), o._veh.tipo].filter(Boolean).join(" · ")]
      : o.vehiculo_modelo_id ? [nombreModelo(cat, o.vehiculo_modelo_id), cat.nom(o.tipo_vehiculo_id) !== "—" ? cat.nom(o.tipo_vehiculo_id) : "sin unidad concreta"]
      : o._intV.length ? [o._intV.length + (o._intV.length === 1 ? " vehículo" : " vehículos") + " en estudio", o._intV.slice(0, 3).map((no) => codVeh((ctx.st && ctx.st.stockIdx[no]) || { no })).join(", ")]
      : [intereses.length ? "Busca: " + intereses.slice(0, 2).join(", ") : "Sin vehículo", intereses.length > 2 ? "y " + (intereses.length - 2) + " más" : "aún sin elegir"];
    const precio = o.importe_final != null ? [o.importe_final, "facturado"] : o.importe_compromiso != null ? [o.importe_compromiso, "pactado, IVA incl."] : o.importe_previsto != null ? [o.importe_previsto, "previsto, IVA incl."] : o.presupuesto_cliente != null ? [o.presupuesto_cliente, "presupuesto del cliente"] : null;
    const ofertas = docs || [];
    const ult = ofertas[0];
    const caja3 = (t, b, s, k) => h("div", { "data-ventas-previa-dato": k, style: { background: R.fondo, borderRadius: "12px", padding: "12px 14px", minWidth: 0 } },
      h("div", { style: { color: R.suave, fontSize: "12px" } }, t),
      h("b", { style: { display: "block", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" } }, b),
      h("div", { style: { color: R.suave, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" } }, s));
    const btnR = (prim) => ({ height: "42px", padding: prim ? "0 18px" : "0 14px", borderRadius: "10px", border: prim ? "0" : "1px solid " + R.bordeHi, background: prim ? MARCA.principal : R.card, color: prim ? MARCA.negro : R.tx, fontFamily: "inherit", fontSize: prim ? "15px" : "14px", fontWeight: prim ? 700 : 400, cursor: "pointer", whiteSpace: "nowrap" });
    return h("div", { "data-ventas-previa": o.numero, style: { ...tarjeta({ padding: "22px 26px" }), flex: "1 1 480px", minWidth: 0, display: "flex", flexDirection: "column", gap: "16px", alignSelf: "flex-start" } },
      h("div", { style: { display: "flex", flexWrap: "wrap", alignItems: "flex-start", gap: "14px" } },
        h("div", { style: { flex: 1, minWidth: "220px" } },
          h("div", { style: { fontSize: "13px", color: R.suave, display: "flex", flexWrap: "wrap", alignItems: "center", gap: "8px" } },
            [numOp(o.numero), centro, corto(o.responsable_email)].filter(Boolean).join(" · "),
            h(Chip, { c: colorFase(f) }, (f.nombre || "—") + (f.probabilidad != null && f.tipo === "abierta" ? " " + numES(f.probabilidad) + " %" : ""))),
          h("div", { style: { fontSize: "24px", fontWeight: 700, marginTop: "4px", color: R.tx } }, nombreCli(o._ficha, o._bc)),
          contacto ? h("div", { style: { fontSize: "14px", color: R.suave, marginTop: "4px" } }, contacto) : null),
        h("button", { type: "button", "data-ventas-abrir-ficha": o.numero, onClick: () => onFicha(o.id), style: btnR(false) }, "Abrir ficha completa")),
      h("div", { "data-ventas-proxima": "1", style: { border: `2px solid ${atrasada ? R.rojo : MARCA.principal}`, borderRadius: "14px", padding: "14px 18px", display: "flex", flexWrap: "wrap", alignItems: "center", gap: "14px" } },
        h("div", { style: { flex: 1, minWidth: "200px" } },
          h("div", { style: { fontSize: "12px", color: atrasada ? R.rojo : R.ambarTxt, fontWeight: 700, textTransform: "uppercase" } },
            aplazada ? "Reactivar " + fFecha(o.fecha_reactivacion) : [o.fecha_proxima_accion ? cuandoTxt(o.fecha_proxima_accion) + (atrasada ? "" : "") : "Sin próxima acción", tipoAccion(cat, o)].filter(Boolean).join(" · ")),
          h("div", { style: { fontSize: "18px", fontWeight: 700, marginTop: "4px" } }, o.proxima_accion_nota || (aplazada ? "Oportunidad aplazada" : "Registra lo que has hecho y la siguiente acción"))),
        h("button", { type: "button", "data-ventas-act": o.numero, onClick: () => onActividad(o), style: btnR(true) }, "Registrar actividad")),
      h("div", { style: { display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(160px, 1fr))", gap: "12px", fontSize: "14px" } },
        caja3("Vehículo", veh[0], veh[1], "vehiculo"),
        caja3("Precio", precio ? eurT(precio[0]) : "—", precio ? precio[1] : "sin precio todavía", "precio"),
        caja3("Ofertas BC", docs == null ? "…" : String(ofertas.length), ult ? "última " + ult.numero + " · " + fFecha(ult.fecha) : "ninguna enlazada", "ofertas")),
      o.peticiones_especiales || o.observaciones ? h("div", { style: { fontSize: "13.5px", color: R.tx, background: R.fila, border: `1px solid ${R.linea}`, borderRadius: "10px", padding: "8px 12px" } },
        o.peticiones_especiales ? h("div", null, h("b", null, "Pide: "), o.peticiones_especiales) : null,
        o.observaciones ? h("div", null, h("b", null, "Notas: "), o.observaciones) : null) : null,
      h("div", null,
        h("div", { style: { fontSize: "12px", fontWeight: 700, color: R.suave, textTransform: "uppercase", marginBottom: "4px" } }, "Últimas actividades"),
        acts == null ? h("div", { style: { fontSize: "13px", color: R.suave, padding: "8px 0" } }, "Cargando…")
          : !acts.length ? h("div", { style: { fontSize: "13px", color: R.suave, padding: "8px 0" } }, "Todavía no hay actividades.")
          : acts.map((a, i) => h("div", { key: a.id, style: { display: "flex", gap: "14px", padding: "10px 0", borderBottom: i < acts.length - 1 ? `1px solid ${R.linea}` : "none", fontSize: "14px" } },
            h("span", { style: { width: "70px", flexShrink: 0, color: R.suave } }, new Date(a.fecha).toLocaleDateString("es-ES", { day: "2-digit", month: "short" })),
            h("b", { style: { width: "96px", flexShrink: 0 } }, (cat.accion[a.accion_id] || {}).nombre || "Nota"),
            h("span", { style: { flex: 1, minWidth: 0 } }, a.comentario || "",
              a.fase_nueva_id && a.fase_anterior_id && a.fase_nueva_id !== a.fase_anterior_id ? h("span", { style: { color: R.suave } }, " → " + ((cat.fase[a.fase_nueva_id] || {}).nombre || "")) : null)))));
  }

  // Prioridad de venta: los 4 vehículos que más urge vender, con los clientes que los buscan
  function PrioridadVenta({ ctx, onVerStock, onNueva }) {
    const { cat, yo, ops } = ctx;
    const [verVeh, setVerVeh] = useState(null);
    if (ctx.stErr || !ctx.st || !ctx.st.stock.length) return null;
    const stock = ctx.st.stock;
    // Jose 24/12/2026: dos filas de 6 (antes 4); se completa con los siguientes grados
    const top = stock.filter((s) => s.nivel && s.nivel <= 2).slice(0, 12);
    const lista = top.length >= 12 ? top : [...top, ...stock.filter((s) => s.nivel && s.nivel > 2)].slice(0, 12);
    if (!lista.length) return null;
    const abiertas = ops.filter((o) => ["abierta", "aplazada"].includes((cat.fase[o.fase_id] || {}).tipo));
    const quien = (s) => {
      const modelo = norm([s.marca, s.modelo].filter(Boolean).join(" "));
      const encaja = (o) => o._intV.includes(s.no) || o.vehiculo_bc_no === s.no || (modelo && o._intM.some((id) => { const n = norm(nombreModelo(cat, id)); return n && (n === modelo || n === norm(s.modelo || "")); }));
      const todos = abiertas.filter(encaja);
      return { mias: todos.filter((o) => esMia(o, yo)).length, equipo: todos.length };
    };
    const porTipo = {}; for (const s of stock) { const t = s.tipo || "Otros"; porTipo[t] = (porTipo[t] || 0) + 1; }
    return h("div", { "data-ventas-prioridad": "1", style: { ...tarjeta({ padding: "14px 20px" }), display: "flex", flexDirection: "column", gap: "10px", marginTop: "12px" } },
      verVeh ? h(VehiculoDetalle, { ctx, s: verVeh, onClose: () => setVerVeh(null), onNueva }) : null,
      h("div", { style: { display: "flex", flexWrap: "wrap", alignItems: "center", gap: "12px", fontSize: "14px" } },
        h("b", null, "Prioridad de venta"),
        h("span", { style: { color: R.suave } }, "los que más cuestan cada día que siguen en stock"),
        h("span", { style: { flex: 1 } }),
        h("span", { style: { color: R.suave } }, Object.entries(porTipo).map(([t, n]) => t + " " + n).join(" · ")),
        h("button", { type: "button", "data-ventas-ver-stock": "1", onClick: onVerStock, style: { background: "none", border: "none", padding: 0, cursor: "pointer", fontFamily: "inherit", fontSize: "14px", color: R.tit, textDecoration: "underline" } }, "Ver todo el stock")),
      h("div", { style: { display: "grid", gridTemplateColumns: "repeat(6, minmax(0, 1fr))", gap: "10px" } },
        lista.map((s) => { const pl = precioLista(s); const c = quien(s); const urg = s.nivel === 1;
          return h("button", { key: s.no, type: "button", "data-ventas-prio": s.no, onClick: () => setVerVeh(s), style: { ...tarjeta({ borderRadius: "14px", padding: "12px 14px" }), textAlign: "left", fontFamily: "inherit", cursor: "pointer", fontSize: "13px", display: "flex", flexDirection: "column", gap: "4px", minWidth: 0, color: R.tx } },
            h("div", { style: { display: "flex", justifyContent: "space-between", gap: "8px" } }, h(NivelChip, { s }), h("b", null, pl ? eurT(pl.precio) : "—")),
            h("b", { style: { fontSize: "14px", marginTop: "4px", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" } }, [s.marca, s.modelo].filter(Boolean).join(" ") || s.no),
            h("span", { style: { color: R.suave } }, [codVeh(s), s.tipo].filter(Boolean).join(" · ")),
            h("span", { style: { color: urg ? R.rojo : R.ambarTxt, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }, title: ((s._grado && claveStock(s)) || {}).motivo || s.motivo || "" }, ((s._grado && claveStock(s)) || {}).motivo || s.motivo || GRADO_DESC[s.nivel || 0]),
            h("span", { style: { marginTop: "4px", color: c.mias ? R.tit : R.suave, fontWeight: c.mias ? 700 : 400 } },
              c.mias ? "★ " + (c.mias === 1 ? "1 cliente tuyo lo busca" : c.mias + " clientes tuyos lo buscan") : c.equipo ? (c.equipo === 1 ? "1 cliente del equipo" : c.equipo + " clientes del equipo") : "Sin clientes que encajen")); })));
  }

  // ================= vista principal =================
  function VentasView(props) {
    const T = conMarca(props.T || T0), F = FMARCA;
    temaR(T);
    const [cat, setCat] = useState(null);
    const [ops, setOps] = useState([]);
    const [err, setErr] = useState("");
    const [cargando, setCargando] = useState(true);
    const [yo, setYo] = useState("");
    const [rol, setRol] = useState(null);
    const [gestor, setGestor] = useState(false);
    const [vista, setVista] = useState(() => { const v = lsGet("vista", "agenda"); return v === "vendidos" || v === "objetivos" ? "agenda" : v; }); // «Vendidos» y «Objetivos» quitadas (Jose 21/12/2026: Vendidos ya está en Buscar; Objetivos, dentro de Dirección)
    const [filtro, setFiltro] = useState({ resp: "", centro: "", fase: "" }); // se lee por usuario al entrar (Jose 14/12/2026)
    const [personas, setPersonas] = useState([]);
    const [fijaObj, setFijaObj] = useState(false);
    const [verCom, setVerCom] = useState(true); // comisiones visibles (Jose 20/12/2026, script 52: interruptor de Dirección)
    const [texto, setTexto] = useState("");
    const [alta, setAlta] = useState(false);
    const [asignada, setAsignada] = useState("");
    const [entradas, setEntradas] = useState(null); // solicitudes de la web (script 84)
    const [errEnt, setErrEnt] = useState("");
    const [abierta, setAbierta] = useState(null);
    const [avisoAlta, setAvisoAlta] = useState(false);
    const [actDe, setActDe] = useState(null);
    const [objetivos, setObjetivos] = useState([]);
    const [errObj, setErrObj] = useState("");
    const [st, setSt] = useState(null);
    const [stErr, setStErr] = useState("");
    const [verDetalle, setVerDetalle] = useState(() => lsGet("ver_obj_detalle", false)); // detalle de objetivos (tabla de saldos)
    const [verAplazadas, setVerAplazadas] = useState(false);
    const [selId, setSelId] = useState(null); // oportunidad en la vista previa de la agenda

    const verRevisarRef = React.useRef(false); // admin o gestor: lista «Revisar» y errores de la sincronización
    async function recargarStock() {
      let st;
      try { st = await crono("stock_total", cargarStock(verRevisarRef.current)); setSt(st); setStErr(""); } catch (e) { setStErr("no se pudo leer (" + errTxt(e) + "). ¿Está ejecutado el script 09?"); return; }
      // «★ Vender primero» (simulación de los nuevos, script 46): llega después sin hacer esperar al stock
      // (Jose 21/12/2026: tardaba 8,4 s de los 9,5 s de la carga)
      crono("stock_prioridad_nuevos", leerSuave(sb().rpc("ventas_nuevo_prioridad"))).then((prio) => {
        if (!prio || !prio.length) return;
        const por = Object.fromEntries(prio.map((r) => [r.no, r]));
        setSt((act) => { if (act !== st) return act; const stock = st.stock.map((x) => (por[x.no] ? { ...x, prio: por[x.no] } : x));
          return { ...st, stock, stockIdx: Object.fromEntries(stock.map((x) => [x.no, x])) }; });
      });
    }

    // Pendientes y las descartadas en los últimos 30 días
    async function recargarEntradas() {
      try {
        const desde = new Date(Date.now() - 30 * 86400000).toISOString();
        setEntradas(await q(sb().from("ventas_entrada").select("*").or("estado.eq.pendiente,and(estado.eq.descartada,resuelta_at.gte." + desde + ")").order("recibido_at").limit(500)));
        setErrEnt("");
      } catch (e) { setErrEnt(errTxt(e)); }
    }
    useEffect(() => {
      if (cargando || !cat) return;
      recargarEntradas();
      const t = setInterval(() => { if (!document.hidden) recargarEntradas(); }, 120000);
      return () => clearInterval(t);
    }, [cargando]);
    const soltarEntrada = async (g) => { try { await q(sb().rpc("ventas_entrada_soltar", { p_ids: g.ids })); } catch (e) { /* caduca sola a los 15 minutos */ } recargarEntradas(); };

    // Oportunidades, objetivos y stock a la vez. Solo se esperan las dos primeras: el stock (lo más pesado) llega
    // después sin bloquear la agenda ni el guardado (Jose 21/12/2026: le costaba mucho recargar).
    async function recargar() {
      recargarStock();
      await Promise.all([
        crono("oportunidades", cargarOportunidades()).then((r) => { setOps(r); setErr(""); }).catch((e) => setErr("No se pudieron cargar las oportunidades: " + errTxt(e))),
        crono("objetivos", q(sb().from("ventas_objetivo").select("*").limit(5000))).then((r) => { setObjetivos(r); setErrObj(""); }).catch((e) => setErrObj(errTxt(e))),
      ]);
    }
    useEffect(() => {
      let vivo = true;
      (async () => {
        if (!sb()) { setErr("No hay conexión con la nube (window.acllarCloud.sb)."); setCargando(false); return; }
        try {
          const { data } = await sb().auth.getUser();
          const email = String((data && data.user && data.user.email) || (nube().usuario ? nube().usuario() : "") || "").toLowerCase();
          let r = nube().rol ? nube().rol() : null;
          if (!r) { try { r = await q(sb().rpc("mi_rol")); } catch (e) { r = null; } }
          const t0 = performance.now();
          const [g, c, fo, pe, vc] = await Promise.all([
            q(sb().rpc("ventas_es_gestor")).then((x) => !!x).catch(() => false),
            cargarCatalogos(),
            q(sb().rpc("ventas_fija_objetivos")).then((x) => !!x).catch(() => false),                  // script 29
            q(sb().rpc("ventas_responsables")).then((x) => x || []).catch(() => []),                   // script 28
            q(sb().rpc("ventas_comisiones_visibles")).then((x) => x !== false).catch(() => true),      // script 52
          ]);
          TIEMPOS.arranque = Math.round(performance.now() - t0);
          if (!vivo) return;
          setYo(email); setRol(r); setGestor(g); setCat(c); setPersonas(pe); setFijaObj(fo); setVerCom(vc || fo);
          verRevisarRef.current = r === "admin" || g;
          setFiltro(lsGet("filtro:" + email, { resp: "", centro: "", fase: "" }));
          await recargar();
        } catch (e) { if (vivo) setErr("No se pudo abrir el CRM de ventas: " + errTxt(e)); }
        if (vivo) setCargando(false);
      })();
      return () => { vivo = false; };
    }, []);
    useEffect(() => lsSet("vista", vista), [vista]);
    useEffect(() => { purgarBorradores(); }, []);
    useEffect(() => lsSet("ver_obj_detalle", verDetalle), [verDetalle]);
    useEffect(() => { if (yo) lsSet("filtro:" + yo, filtro); }, [filtro, yo]);

    const recargarCat = async () => setCat(await cargarCatalogos());
    // Dirección y Parámetros (Jose 22/12/2026): solo administrador, gerente y responsable del CRM; el jefe de ventas no
    const verDir = rol === "admin" || fijaObj;
    useEffect(() => { if (!cargando && !verDir && (vista === "direccion" || vista === "parametros")) setVista("agenda"); }, [cargando, verDir, vista]);
    const ctx = { T, F, cat, yo, rol, gestor, fijaObj, verCom, setVerCom, ops, personas, recargar, st, stErr, recargarStock, recargarCat };
    const responsables = useMemo(() => [...new Set([yo, ...personas.map((p) => p.email), ...ops.map((o) => o.responsable_email)].filter(Boolean))].sort(), [ops, yo, personas]);
    const filtradas = useMemo(() => ops.filter((o) =>
      (!filtro.resp || (filtro.resp === "__yo" ? esMia(o, yo) : esMia(o, filtro.resp))) &&
      (!filtro.centro || String(o.centro_responsable_id) === String(filtro.centro)) &&
      (vista !== "buscar" || !filtro.fase || String(o.fase_id) === String(filtro.fase)) &&
      (!cat || coincide(o, cat, texto))), [ops, filtro, texto, cat, vista, yo]);
    const grupos = useMemo(() => {
      const g = { nuevas: [], atrasadas: [], hoy: [], proximas: [], reactivar: [] };
      if (!cat) return g;
      const ahora = new Date();
      for (const o of filtradas) { const s = clasificar(o, cat, ahora); if (s) g[s].push(o); }
      for (const k of Object.keys(g)) g[k] = ordenarAgenda(g[k], cat);
      // Aplazadas por fecha de reactivación: primero las vencidas (las más antiguas arriba)
      g.reactivar.sort((a, b) => String(a.fecha_reactivacion || "").localeCompare(String(b.fecha_reactivacion || "")));
      return g;
    }, [filtradas, cat]);

    if (cargando) return h("div", { style: { padding: "40px", textAlign: "center", color: T.inkSoft, fontFamily: F.body } }, "Cargando CRM de ventas…");
    if (!cat) return h("div", { style: { fontFamily: F.body } }, h(Aviso, { T, tipo: "error" }, err || "Error desconocido"));

    const nEnt = agruparEntradas((entradas || []).filter((e) => e.estado === "pendiente")).length;
    const tabBtn = (id, l) => h("button", { key: id, role: "tab", "aria-selected": vista === id, onClick: () => (vista === id ? null : salir(() => setVista(id))), style: { ...btn(T, vista === id ? "p" : null), padding: "6px 12px" } }, l);
    const filtroSel = (val, vacioTxt, onChange, options) => h("div", { style: { width: "150px" } }, h(Sel, { T, value: val, vacioTxt, onChange, options }));
    return h("div", { style: { fontFamily: F.body, color: T.ink } },
      h(GuardaSalida, { T }),
      h("div", { style: { display: "flex", flexWrap: "wrap", alignItems: "center", gap: "8px", marginBottom: "10px" } },
        h("div", { style: { fontSize: "18px", fontWeight: 800, marginRight: "4px", borderLeft: `4px solid ${MARCA.principal}`, paddingLeft: "8px" } }, "Ventas"),
        h("div", { role: "tablist", style: { display: "flex", gap: "4px" } }, tabBtn("agenda", "Agenda"), tabBtn("entradas", "Entradas" + (nEnt ? " (" + nEnt + ")" : "")), tabBtn("buscar", "Buscar"), tabBtn("stock", "Stock"), verDir ? tabBtn("direccion", "Dirección") : null, verDir ? tabBtn("parametros", "Parámetros") : null),
        vista === "objetivos" || vista === "direccion" || vista === "parametros" || vista === "entradas" ? h("div", { style: { flex: 1 } }) : h("div", { style: { flex: "1 1 200px", minWidth: "160px" } }, h(Txt, { T, value: texto, onChange: setTexto, placeholder: vista === "buscar" ? "Buscar: nombre, teléfono, correo, modelo, nº…" : vista === "stock" ? "Buscar en el stock: marca, modelo, código, matrícula, bastidor…" : "Filtrar…" })),
        vista === "objetivos" || vista === "direccion" || vista === "parametros" || vista === "agenda" || vista === "stock" || vista === "entradas" ? null : filtroSel(filtro.resp, "Responsable: todos", (v) => setFiltro({ ...filtro, resp: v || "" }), [["__yo", "Mías"], ...responsables.map((e) => [e, nomPersona(personas, e)])]),
        vista === "objetivos" || vista === "direccion" || vista === "parametros" || vista === "agenda" || vista === "stock" || vista === "entradas" ? null : filtroSel(filtro.centro, "Centro: todos", (v) => setFiltro({ ...filtro, centro: v || "" }), cat.ops("centro")),
        vista === "buscar" ? filtroSel(filtro.fase, "Fase: todas", (v) => setFiltro({ ...filtro, fase: v || "" }), cat.fases.filter((f) => f.activo || ops.some((o) => String(o.fase_id) === String(f.id))).map((f) => [f.id, f.nombre])) : null, // solo fases en uso (Jose 21/12/2026)
        h("button", { "data-ventas-nueva": "1", onClick: () => setAlta({}), style: btn(T, "p") }, "+ Nueva oportunidad")),
      err ? h("div", { style: { marginBottom: "10px" } }, h(Aviso, { T, tipo: "error" }, err)) : null,
      // Aviso de filtro activo (Jose 14/12/2026: «se ha perdido la oportunidad»)
      (vista === "agenda" || vista === "buscar") && (filtro.resp || filtro.centro || texto.trim() || (vista === "buscar" && filtro.fase)) && ops.length > filtradas.length
        ? h("div", { "data-ventas-filtro-activo": "1", style: { display: "flex", flexWrap: "wrap", alignItems: "center", gap: "10px", marginBottom: "10px", padding: "8px 12px", borderRadius: "9px", background: CH.ambar.bg, border: `1px solid ${CH.ambar.bd}`, color: CH.ambar.fg, fontSize: "13px", fontWeight: 600 } },
          "Filtro activo: " + [filtro.resp ? "responsable " + (filtro.resp === "__yo" ? "mías" : nomPersona(personas, filtro.resp)) : null, filtro.centro ? "centro " + ((cat.catal[filtro.centro] || {}).nombre || filtro.centro) : null,
            vista === "buscar" && filtro.fase ? "fase " + ((cat.fase[filtro.fase] || {}).nombre || filtro.fase) : null, texto.trim() ? "texto «" + texto.trim() + "»" : null].filter(Boolean).join(", ") +
          ". Se ocultan " + (ops.length - filtradas.length) + " de " + ops.length + " oportunidades.",
          h("button", { "data-ventas-quitar-filtro": "1", onClick: () => { setFiltro({ resp: "", centro: "", fase: "" }); setTexto(""); }, style: { ...btn(T), padding: "4px 10px" } }, "Quitar filtros"))
        : null,
      vista === "agenda"
        ? (() => {
          // Seleccionada en la vista previa: la elegida si sigue en la lista; si no, la primera
          const enLista = verAplazadas ? grupos.reactivar : [...grupos.nuevas, ...grupos.atrasadas, ...grupos.hoy, ...grupos.proximas];
          const selOp = enLista.find((o) => o.id === selId) || enLista[0] || null;
          return h(React.Fragment, null,
            h(AvisoEntradas, { ctx, entradas, onVer: () => salir(() => setVista("entradas")) }),
            h(CabeceraAgenda, { ctx, grupos, opsFiltro: filtradas, objetivos, errObj, verDetalle, setVerDetalle }),
            verDetalle ? h(PanelAgenda, { ctx, opsFiltro: filtradas, objetivos, errObj, soloTabla: true }) : null,
            h("div", { style: { display: "flex", flexWrap: "wrap", gap: "20px", alignItems: "flex-start" } },
              h(ListaAgenda, { ctx, grupos, sel: selOp && selOp.id, onSel: (id, abrir) => { setSelId(id); if (abrir) setAbierta(id); }, filtro, setFiltro, responsables, verAplazadas, setVerAplazadas }),
              h(VistaPrevia, { ctx, o: selOp, onFicha: setAbierta, onActividad: setActDe })),
            // Prioridad de venta debajo (Jose 16/12/2026); la tabla completa del stock está en la pestaña Stock
            h(PrioridadVenta, { ctx, onVerStock: () => setVista("stock"), onNueva: (no) => setAlta({ veh: no }) }),
            h(CerradasTemporada, { ctx, opsFiltro: filtradas, onAbrir: setAbierta }));
        })()
        : vista === "entradas" ? h(Entradas, { ctx, asignada, entradas, err: errEnt, recargar: recargarEntradas, onCrear: (g, para) => { setAsignada(""); setAlta({ entrada: g, para }); }, onAbrir: setAbierta })
        : vista === "stock" ? h(StockPantalla, { ctx, texto, onAbrir: setAbierta, onNueva: (no) => setAlta({ veh: no }) })
        // «Objetivos» va dentro de Dirección (Jose 21/12/2026: pestaña quitada)
        : vista === "direccion" && verDir ? h("div", { style: { display: "flex", flexDirection: "column", gap: "18px" } },
          h("div", { "data-ventas-dir-objetivos": "1" }, h(Objetivos, { ctx, objetivos, onGuardado: recargar })),
          h(Direccion, { ctx, modo: "informes" }),
          h(UsuariosCRM, { ctx }),
          h("div", { "data-ventas-tiempos": "1", style: { fontSize: "12px", color: T.inkFaint } }, "Tiempos de la última carga (segundos): " +
            Object.entries(TIEMPOS).map(([k, v]) => k.replace(/_/g, " ") + " " + (v / 1000).toLocaleString("es-ES", { maximumFractionDigits: 1 })).join(" · ")))
        : vista === "parametros" && verDir ? h("div", { "data-ventas-parametros": "1", style: { display: "flex", flexDirection: "column", gap: "18px" } },
          h(Direccion, { ctx, modo: "parametros" }), h(EmpresasOferta, { ctx }))
        : h("section", { style: { ...caja(T), padding: 0, overflow: "hidden" } },
          h("div", { style: { padding: "6px 10px", fontSize: "12px", color: T.inkSoft } }, filtradas.length + " oportunidades (no se muestran las anuladas)"),
          filtradas.slice(0, 300).map((o) => h(FilaOp, { key: o.id, ctx, o, ancha: true, onAbrir: setAbierta, onActividad: setActDe })),
          filtradas.length > 300 ? h("div", { style: { padding: "6px 10px", fontSize: "12px", color: T.inkSoft } }, "Hay más resultados: afina la búsqueda.") : null),
      alta ? h(AltaRapida, { ctx, vehiculoInicial: alta.veh || null, entrada: alta.entrada || null, para: alta.para || null, onClose: () => { if (alta.entrada) soltarEntrada(alta.entrada); setAlta(false); }, onCreada: async (id, resp, numero) => {
        const ent = alta.entrada; let fallo = "";
        if (ent) { try { await q(sb().rpc("ventas_entrada_enlazar", { p_ids: ent.ids, p_op: id })); } catch (e) { fallo = errTxt(e); } recargarEntradas(); }
        setAlta(false); await recargar();
        // Asignada a otro (Jose 26/12/2026): se queda en Entradas para seguir repartiendo, sin abrir la ficha
        if (ent && !fallo && resp !== yo) return setAsignada("Oportunidad " + numOp(numero) + " creada a nombre de " + corto(resp) + ". Le saldrá en su agenda.");
        if (fallo) setErr("La oportunidad se ha creado, pero la solicitud sigue en Entradas (" + fallo + "). No crees otra: usa «Añadir a» esa oportunidad."); setAbierta(id); setAvisoAlta(true); } }) : null,
      // Aviso tras crear (Jose 23/12/2026)
      avisoAlta ? h(Modal, { T, titulo: "Oportunidad creada", ancho: 460, onClose: () => setAvisoAlta(false) },
        h("div", { "data-ventas-aviso-alta": "1", style: { fontSize: "14px", lineHeight: 1.5, color: T.ink, marginBottom: "16px" } },
          "Recuerda completar los datos de la oportunidad en la ficha que te aparece ahora, o si no puedes, no olvides hacerlo cuanto antes."),
        h("div", { style: { textAlign: "right" } }, h("button", { type: "button", autoFocus: true, onClick: () => setAvisoAlta(false), style: { ...btn(T, "p"), background: MARCA.principal, borderColor: MARCA.principal, color: MARCA.negro, fontWeight: 800 } }, "Entendido"))) : null,
      actDe ? h(PanelLat, { T, titulo: "Registrar actividad", sub: subOp(cat, actDe, nombreCli(actDe._ficha, actDe._bc)), onClose: () => setActDe(null) },
        h(ActividadForm, { ctx, op: actDe, onHecho: async () => { setActDe(null); await recargar(); }, onCancelar: () => setActDe(null), onCambioVeh: () => recargar(), onIrFicha: async () => { const id = actDe.id; setActDe(null); await recargar(); setAbierta(id); } })) : null,
      abierta ? h(Ficha, { ctx, id: abierta, onClose: () => { setAbierta(null); recargar(); } }) : null);
  }

  // ================= intereses (multiselección) =================
  function SelectorIntereses({ ctx, valC, valM, onC, onM, disabled }) {
    const { T, cat } = ctx;
    const marcasSel = valC.filter((id) => (cat.catal[id] || {}).lista === "marca");
    const toggle = (arr, id, set) => set(arr.includes(id) ? arr.filter((x) => x !== id) : [...arr, id]);
    const chipBtn = (on, txt, onClick, key) => h("button", { key, type: "button", disabled, "aria-pressed": on, onClick, style: { cursor: disabled ? "default" : "pointer", padding: "4px 10px", borderRadius: "999px", fontSize: "12.5px", fontWeight: 600, fontFamily: "inherit", border: `1px solid ${on ? T.rust : T.border}`, background: on ? T.rust : T.surface, color: on ? (T.onRust || "#fff") : T.inkSoft } }, txt);
    // Modelos: de las marcas elegidas; si no hay marca elegida, de todas
    const modelos = cat.modelos.filter((m) => (m.activo || valM.includes(m.id)) && (!marcasSel.length || marcasSel.includes(m.marca_id)));
    return h("div", { style: { display: "flex", flexDirection: "column", gap: "10px" } },
      LISTAS_INTERES.map(([lista, l]) => h("div", { key: lista },
        h(Lbl, { T }, l),
        h("div", { style: { display: "flex", flexWrap: "wrap", gap: "6px" } }, (cat.porLista[lista] || []).filter((c) => c.activo || valC.includes(c.id)).map((c) => chipBtn(valC.includes(c.id), c.nombre, () => toggle(valC, c.id, onC), c.id))))),
      h("div", null, h(Lbl, { T }, "Modelo" + (marcasSel.length ? " (de las marcas elegidas)" : "")),
        h("div", { style: { display: "flex", flexWrap: "wrap", gap: "6px", maxHeight: "150px", overflowY: "auto" } },
          modelos.map((m) => chipBtn(valM.includes(m.id), m.nombre + (marcasSel.length === 1 ? "" : " · " + cat.nom(m.marca_id)), () => toggle(valM, m.id, onM), m.id)))));
  }

  // ================= clientes de BC (copia mínima diaria propia, scripts 35-36; Jose 14/12/2026) =================
  // ventas_bc_cliente_unico: una fila por nº de cliente (Producción y Costa Blanca son listas vinculadas: el mismo
  // cliente con el mismo nº). Se busca y se vincula solo por el nº; los datos que se muestran en una oportunidad son
  // los de la empresa de su vehículo (Liberty Road/Producción o Costa Blanca) y, si no tiene vehículo, los de
  // Producción. En el sandbox se mira también bc_clientes (solo lectura), donde están los 3 clientes de prueba.
  const COLS_CLI = "no,nombre,telefono,movil,email,nif,direccion,cp,ciudad,provincia,bloqueado,baja,empresas";
  const COLS_CLI_EMP = "empresa,no,nombre,telefono,movil,email,nif,direccion,cp,ciudad,provincia,bloqueado,baja";
  const COLS_CLI_VIEJA = "no,nombre,telefono,movil,email,nif,direccion,cp,ciudad,provincia";
  const claveCli = (b) => b.no;
  async function leerClientesBC(fichas) {
    const nos = [...new Set(fichas.map((f) => f && f.bc_no).filter(Boolean))];
    let a = []; try { a = await enTrozos("ventas_bc_cliente", COLS_CLI_EMP, "no", nos); } catch (e) { a = []; }
    const faltan = nos.filter((n) => !a.some((b) => b.no === n));
    let v = []; if (faltan.length) { try { v = await enTrozos("bc_clientes", COLS_CLI_VIEJA, "no", faltan); } catch (e) { v = []; } }
    const porNo = {};
    for (const b of [...a, ...v]) (porNo[b.no] = porNo[b.no] || []).push(b);
    // (ficha, empresa del vehículo) → datos del cliente en esa empresa; si no, Producción; si no, cualquiera
    return (f, empresa) => {
      const rs = (f && f.bc_no && porNo[f.bc_no]) || []; const vivos = rs.filter((b) => !b.baja);
      return (empresa && vivos.find((b) => b.empresa === empresa)) || vivos.find((b) => /produc/i.test(b.empresa || "")) || vivos[0] || rs[0] || null;
    };
  }
  const empCli = (b) => (b && b.empresa ? " · datos de " + empCorta(b.empresa) : "") + (b && b.bloqueado ? " · bloqueado en BC" : "");
  // ================= búsqueda de coincidencias (antes de crear o para vincular con BC) =================
  // Patrón ILIKE por nombre que no distingue tildes ni ñ: cada vocal o n pasa a «_» (un carácter cualquiera).
  // Palabras de 3+ letras; todas deben aparecer, en cualquier orden.
  const palabrasNombre = (s) => norm(s).replace(/[^a-z0-9 ]/g, " ").split(/\s+/).filter((w) => w.length >= 3).slice(0, 4);
  const patronNombre = (w) => "%" + likeSeguro(w).replace(/[aeioun]/g, "_") + "%";
  async function buscarCoincidencias({ nombre, telefono, email, nif, soloBC }) {
    const t = tel9(telefono), e = String(email || "").trim().toLowerCase(), n = String(nif || "").trim().toUpperCase();
    const ws = palabrasNombre(nombre);
    const res = { fichas: [], bc: [] };
    const jobs = [];
    if (!soloBC) {
      if (t.length >= 6) jobs.push(q(sb().from("ventas_ficha").select("*").ilike("tels", "%" + t + "%").limit(8)).then((r) => res.fichas.push(...r)));
      if (e.includes("@")) jobs.push(q(sb().from("ventas_ficha").select("*").eq("email_norm", e.replace(/\s/g, "")).limit(8)).then((r) => res.fichas.push(...r)));
      if (ws.length) jobs.push(q(ws.reduce((qq, w) => qq.ilike("nombre", patronNombre(w)), sb().from("ventas_ficha").select("*")).limit(6)).then((r) => res.fichas.push(...r)));
    }
    // Clientes de BC: copia propia (ventas_bc_cliente) y, en el sandbox, bc_clientes. Solo lectura.
    for (const [tabla, cols, extra] of [["ventas_bc_cliente_unico", COLS_CLI, (qq) => qq.eq("baja", false)], ["bc_clientes", COLS_CLI_VIEJA, (qq) => qq]]) {
      if (t.length >= 6) jobs.push(q(extra(sb().from(tabla).select(cols)).ilike("tels", "%" + t + "%").limit(8)).then((r) => res.bc.push(...r)).catch(() => {}));
      if (e.includes("@")) jobs.push(q(extra(sb().from(tabla).select(cols)).ilike("email", likeSeguro(e)).limit(8)).then((r) => res.bc.push(...r)).catch(() => {}));
      if (n.length >= 5) jobs.push(q(extra(sb().from(tabla).select(cols)).eq("nif", n).limit(8)).then((r) => res.bc.push(...r)).catch(() => {}));
      if (ws.length) jobs.push(q(ws.reduce((qq, w) => qq.ilike("nombre", patronNombre(w)), extra(sb().from(tabla).select(cols))).limit(6)).then((r) => res.bc.push(...r)).catch(() => {}));
    }
    await Promise.all(jobs);
    const uniq = (arr, k) => { const s = new Set(); return arr.filter((x) => { const c = k(x); return s.has(c) ? false : (s.add(c), true); }); };
    return { fichas: uniq(res.fichas, (x) => x.id), bc: uniq(res.bc, claveCli) };
  }

  // ================= Entradas: solicitudes de la web y del chatbot de WhatsApp en una bandeja común (Jose 25/12/2026, scripts 84 y 90) =================
  // La Edge Function ventas-entrada-correo las lee del correo. La coge el primer comercial libre y queda a su nombre.
  const MOTIVOS_ENT = [["alquiler", "Alquiler"], ["taller", "Taller"], ["publicidad", "Publicidad"], ["otro", "Otro"]];
  const ORIGEN_ENT = { web: "Web", whatsapp: "WhatsApp" };
  const YCLOUD = "https://www.ycloud.com/console/#/app/inbox/chat"; // bandeja de conversaciones; se busca por teléfono
  const palabras = (s) => norm(s).replace(/[^a-z0-9]+/g, " ").trim();
  // Modelos del catálogo (marca y modelo seguidos) que aparecen en la dirección de la página de la web o en el resumen del
  // chatbot. Si uno está dentro de otro más largo, solo el largo. De la web, uno; del resumen pueden salir varios.
  function modelosDeEntrada(cat, e) {
    const items = e.items || [e], wa = items.filter((x) => x.origen === "whatsapp").map((x) => palabras(x.mensaje)).join(" | ");
    const t = " " + palabras(e.vehiculo_txt) + " | " + wa + " ";
    let hay = [];
    for (const m of cat.modelos) {
      if (!m.activo || m.fusionado_en) continue;
      const marca = palabras((cat.catal[m.marca_id] || {}).nombre), mod = palabras(m.nombre);
      if (!marca || !mod) continue;
      const k = " " + (mod.startsWith(marca + " ") ? mod : marca + " " + mod) + " ";
      if (t.includes(k)) hay.push({ id: m.id, k });
    }
    hay = hay.filter((x) => !hay.some((y) => y.k.length > x.k.length && y.k.includes(x.k)));
    return hay.map((x) => x.id);
  }
  function altaDeEntrada(cat, e) {
    const prov = palabras(e.provincia);
    const cual = /valencia/.test(prov) && !/comunidad|comunitat/.test(prov) ? "valencia" : /castell/.test(prov) ? "castell" : /alicante|alacant/.test(prov) ? "alicante" : null;
    const centro = cual ? cat.ops("centro").find(([, n]) => norm(n).includes(cual)) : null;
    const canal = cat.ops("canal").find(([, n]) => norm(n) === (e.origen === "whatsapp" ? "whatsapp ia" : "correo web"));
    return { nombre: e.nombre || "", telefono: e.telefono || "", email: e.email || "", canal_id: canal ? canal[0] : null, centro_id: centro ? centro[0] : null,
      autoTxt: [e.vehiculo_txt, e.mensaje].filter(Boolean).join("\n") };
  }
  const mismoCliente = (a, b) => (a.tel.length === 9 && a.tel === b.tel) || (!!a.mail && a.mail === b.mail);
  const claveEnt = (e) => ({ tel: tel9(e.telefono), mail: String(e.email || "").trim().toLowerCase() });
  // Varias solicitudes pendientes de la misma persona salen juntas; manda la más reciente y se leen todas
  function agruparEntradas(lista) {
    const gr = [];
    for (const e of lista) {
      const k = claveEnt(e), g = gr.find((x) => x.items.some((y) => mismoCliente(claveEnt(y), k)));
      if (g) g.items.push(e); else gr.push({ items: [e] });
    }
    return gr.map(({ items }) => {
      const ord = [...items].sort((a, b) => String(a.recibido_at).localeCompare(String(b.recibido_at)));
      const u = ord[ord.length - 1], de = (c) => u[c] || (ord.find((x) => x[c]) || {})[c] || null;
      const cogida = ord.find((x) => x.cogida_por && Date.now() - new Date(x.cogida_at).getTime() < 15 * 60000);
      return { ...u, ids: ord.map((x) => x.id), items: ord, origen: ord[0].origen, prioridad: Math.max(0, ...ord.map((x) => x.prioridad || 0)) || null, desde: ord[0].recibido_at, recibido_at: ord[0].recibido_at, cogida_por: cogida ? cogida.cogida_por : null,
        nombre: de("nombre"), telefono: de("telefono"), email: de("email"), provincia: de("provincia"), localidad: de("localidad"), cp: de("cp"), vehiculo_txt: de("vehiculo_txt"),
        mensaje: ord.map((x) => x.mensaje).filter(Boolean).join("\n\n") };
    }).sort((a, b) => String(a.desde).localeCompare(String(b.desde)));
  }
  function espera(iso) {
    const min = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 60000));
    return { txt: min < 60 ? min + " min" : min < 1440 ? Math.floor(min / 60) + " h" : Math.floor(min / 1440) + (min < 2880 ? " día" : " días"), c: min >= 120 ? "rojo" : min >= 30 ? "ambar" : "gris" };
  }
  // Aviso en la agenda (Jose 26/12/2026): si los comerciales no cogen una solicitud, tiene que asignarla el jefe de ventas
  function AvisoEntradas({ ctx, entradas, onVer }) {
    const jefe = ctx.rol === "admin" || ctx.gestor;
    const libres = agruparEntradas((entradas || []).filter((e) => e.estado === "pendiente")).filter((g) => !g.cogida_por); // de más antigua a más nueva
    if (!libres.length) return null;
    const tarde = libres.filter((g) => espera(g.desde).c === "rojo").length, c = CH[tarde ? "rojo" : "ambar"], uno = (n, a, b) => n + " " + (n === 1 ? a : b);
    const txt = jefe && tarde
      ? "Tienes que asignar " + uno(tarde, "solicitud", "solicitudes") + ": más de 2 horas sin que nadie la" + (tarde === 1 ? "" : "s") + " coja." + (libres.length > tarde ? " Hay " + uno(libres.length - tarde, "más reciente", "más recientes") + "." : "")
      : uno(libres.length, "solicitud nueva sin responsable", "solicitudes nuevas sin responsable") + (jefe ? ". Si nadie la" + (libres.length === 1 ? "" : "s") + " coge, tendrás que asignarla" + (libres.length === 1 ? "" : "s") + "." : ". La que cojas queda a tu nombre.");
    return h("div", { "data-ventas-aviso-entradas": tarde, role: "status", style: { display: "flex", flexWrap: "wrap", alignItems: "center", gap: "10px", marginBottom: "12px", padding: "10px 14px", borderRadius: "12px", background: c.bg, border: "1px solid " + c.bd, color: c.fg, fontSize: "14px", fontWeight: 700 } },
      h("div", { style: { flex: "1 1 260px" } }, txt, h("span", { style: { fontWeight: 400 } }, " La más antigua espera desde hace " + espera(libres[0].desde).txt + ".")),
      h("button", { type: "button", onClick: onVer, style: { ...btn(ctx.T, "p"), padding: "6px 14px" } }, jefe ? "Asignar" : "Ver solicitudes"));
  }
  function Entradas({ ctx, asignada, entradas, err, recargar, onCrear, onAbrir }) {
    const { T, cat, ops, yo } = ctx;
    const [sel, setSel] = useState(null);
    const [msg, setMsg] = useState("");
    const [ocupado, setOcupado] = useState(false);
    const [verDesc, setVerDesc] = useState(false);
    const jefe = ctx.rol === "admin" || ctx.gestor;
    const grupos = useMemo(() => agruparEntradas((entradas || []).filter((e) => e.estado === "pendiente")), [entradas]);
    const desc = (entradas || []).filter((e) => e.estado === "descartada").sort((a, b) => String(b.resuelta_at).localeCompare(String(a.resuelta_at)));
    const abiertasDe = (g) => { const k = claveEnt(g); return ops.filter((o) => ["abierta", "aplazada"].includes((cat.fase[o.fase_id] || {}).tipo) &&
      [{ tel: tel9(telCli(o._ficha, o._bc)), mail: String(mailCli(o._ficha, o._bc)).trim().toLowerCase() }, claveEnt(o._ficha || {})].some((x) => mismoCliente(x, k))); };
    async function hacer(fn) { setMsg(""); setOcupado(true); try { await fn(); } catch (e) { setMsg(errTxt(e)); } setOcupado(false); await recargar(); }
    const chico = (k) => ({ ...btn(T, k), padding: "6px 12px" });
    if (err) return h(Aviso, { T, tipo: "error" }, "No se pudieron leer las entradas (" + err + "). ¿Está ejecutado el script 84?");
    return h("div", { "data-ventas-entradas": "1", style: { display: "flex", flexDirection: "column", gap: "12px", maxWidth: "980px" } },
      h("div", { style: { fontSize: "13px", color: T.inkSoft } }, "Solicitudes que llegan por el formulario de la web y por el chatbot de WhatsApp. La que cojas queda a tu nombre."),
      h(Aviso, { T, tipo: "error" }, msg),
      asignada ? h("div", { "data-ventas-asignada": "1" }, h(Aviso, { T }, asignada)) : null,
      entradas && !grupos.length ? h("div", { style: { ...caja(T), color: T.inkSoft } }, "No hay solicitudes pendientes.") : null,
      grupos.map((g) => {
        const w = espera(g.desde), ab = abiertasDe(g), otro = g.cogida_por && g.cogida_por !== yo;
        return h("section", { key: g.id, "data-ventas-entrada": g.ids.join(","), style: { ...caja(T), display: "flex", flexDirection: "column", gap: "8px" } },
          h("div", { style: { display: "flex", flexWrap: "wrap", alignItems: "center", gap: "8px" } },
            h("div", { style: { fontWeight: 800, fontSize: "15px" } }, g.nombre || "(sin nombre)"),
            [...new Set(g.items.map((x) => x.origen))].map((o) => h(Chip, { key: o, c: o === "whatsapp" ? "verde" : "gris" }, ORIGEN_ENT[o] || o)),
            h(Chip, { c: w.c, title: "Recibida: " + fFechaHora(g.desde) }, "Esperando " + w.txt),
            g.de_vehiculo || g.vehiculo_txt ? h(Chip, { c: "azul" }, g.vehiculo_txt) : null,
            g.prioridad ? h(Chip, { c: "gris", title: "La que pone el chatbot: 5 es el interés más alto" }, "Prioridad " + g.prioridad) : null,
            g.ids.length > 1 ? h(Chip, { c: "gris" }, g.ids.length + " solicitudes") : null,
            !g.leido ? h(Chip, { c: "ambar" }, "Formato no reconocido: revisa el texto") : null,
            otro ? h(Chip, { c: "ambar" }, "La está atendiendo " + corto(g.cogida_por)) : null),
          h("div", { style: { fontSize: "13px", color: T.inkSoft } }, [g.telefono, g.email, [g.localidad, g.provincia].filter(Boolean).join(", ")].filter(Boolean).join(" · ") || "Sin datos de contacto"),
          h("div", { style: { fontSize: "13.5px", whiteSpace: "pre-wrap", overflowWrap: "anywhere", maxHeight: "180px", overflow: "auto" } }, g.mensaje || "(sin mensaje)"),
          ab.length ? h("div", { "data-ventas-entrada-ya": "1", style: { display: "flex", flexWrap: "wrap", alignItems: "center", gap: "8px", padding: "8px 10px", borderRadius: "10px", background: CH.ambar.bg, border: "1px solid " + CH.ambar.bd, color: CH.ambar.fg, fontSize: "13px" } },
            "Ya tiene una oportunidad abierta:",
            ab.map((o) => h(React.Fragment, { key: o.id },
              h("button", { type: "button", onClick: () => onAbrir(o.id), style: { ...chico(), padding: "3px 9px" } }, "Ver " + numOp(o.numero) + " · " + corto(o.responsable_email)),
              h("button", { type: "button", "data-ventas-entrada-anadir": o.numero, disabled: ocupado || otro, title: "Guarda el mensaje como actividad y pone «Contestar» como próxima acción. No cambia el responsable ni la fase.",
                onClick: () => hacer(async () => { await q(sb().rpc("ventas_entrada_anadir", { p_ids: g.ids, p_op: o.id })); await ctx.recargar(); }), style: { ...chico("p"), padding: "3px 9px" } }, "Añadir a " + numOp(o.numero))))) : null,
          h("div", { style: { display: "flex", flexWrap: "wrap", alignItems: "center", gap: "8px" } },
            h("button", { type: "button", "data-ventas-entrada-crear": "1", disabled: ocupado || otro, onClick: () => hacer(async () => { await q(sb().rpc("ventas_entrada_coger", { p_ids: g.ids })); onCrear(g); }), style: chico(ab.length ? null : "p") }, ab.length ? "Crear otra oportunidad" : "Crear oportunidad"),
            // El jefe elige comercial y se abre el alta ya a su nombre
            jefe && !otro ? h("div", { "data-ventas-entrada-asignar": "1", style: { width: "190px" } }, h(Sel, { T, value: "", vacioTxt: "Asignar a…", disabled: ocupado,
              onChange: (v) => { if (v) hacer(async () => { await q(sb().rpc("ventas_entrada_coger", { p_ids: g.ids })); onCrear(g, v); }); }, options: ctx.personas.filter((p) => p.email !== yo).map((p) => [p.email, p.nombre || corto(p.email)]) })) : null,
            sel === g.id
              ? h(React.Fragment, null, h("span", { style: { fontSize: "13px", color: T.inkSoft } }, "Motivo:"),
                MOTIVOS_ENT.map(([k, l]) => h("button", { key: k, type: "button", "data-ventas-entrada-motivo": k, disabled: ocupado || otro, onClick: () => { setSel(null); hacer(() => q(sb().rpc("ventas_entrada_descartar", { p_ids: g.ids, p_motivo: k }))); }, style: chico() }, l)),
                h("button", { type: "button", onClick: () => setSel(null), style: { ...chico(), border: 0, background: "none" } }, "Cancelar"))
              : h("button", { type: "button", "data-ventas-entrada-no": "1", disabled: ocupado || otro, onClick: () => setSel(g.id), style: chico() }, "No es venta"),
            g.items.some((x) => x.origen === "whatsapp") ? h("a", { href: YCLOUD, target: "_blank", rel: "noopener noreferrer", title: "Se abre YCloud; busca la conversación por el teléfono", style: { fontSize: "13px", fontWeight: 700, color: MARCA.principal } }, "Ver conversación en YCloud") : null));
      }),
      desc.length ? h("div", null,
        h("button", { type: "button", "data-ventas-entradas-desc": "1", onClick: () => setVerDesc(!verDesc), style: chico() }, (verDesc ? "Ocultar" : "Ver") + " las que no eran venta (" + desc.length + ")"),
        verDesc ? h("div", { style: { ...caja(T), marginTop: "8px", padding: "4px 14px" } }, desc.map((e) => h("div", { key: e.id, style: { display: "flex", flexWrap: "wrap", alignItems: "center", gap: "10px", padding: "8px 0", borderBottom: "1px solid " + T.border, fontSize: "13px" } },
          h("div", { style: { flex: 1, minWidth: "200px" } }, h("b", null, e.nombre || "(sin nombre)"), " · " + lbl(MOTIVOS_ENT, e.motivo) + " · " + corto(e.resuelta_por) + " · " + fFechaHora(e.resuelta_at),
            h("div", { style: { color: T.inkSoft, overflowWrap: "anywhere" } }, String(e.mensaje || "").slice(0, 160))),
          h("button", { type: "button", "data-ventas-entrada-recuperar": "1", disabled: ocupado, onClick: () => hacer(() => q(sb().rpc("ventas_entrada_recuperar", { p_id: e.id }))), style: chico() }, "Recuperar")))) : null) : null);
  }

  // ================= alta rápida =================
  function AltaRapida({ ctx, onClose, onCreada, vehiculoInicial, entrada, para }) { // para: comercial elegido por el jefe en «Asignar a…» · entrada: solicitud de la bandeja «Entradas»
    const { T, cat, yo, ops } = ctx;
    const [f, setF] = useState(() => ({
      nombre: "", telefono: "", email: "",
      canal_id: lsGet("ult_canal", null), campana_id: null, horizonte_id: null,
      centro_id: lsGet("ult_centro", null), peticiones: "", obs: "",
      accion_id: (cat.acciones.find((a) => a.activo && a.permitir_proxima_accion && /^llamad/i.test(a.nombre)) || {}).id || null,
      fecha: toLocalInput(new Date().toISOString()), prox_nota: "Contactar",
      ...(entrada ? altaDeEntrada(cat, entrada) : {}),
    }));
    const [resp, setResp] = useState(para || yo); // solo admin y gestores pueden cambiarlo, y solo desde Entradas (Jose 25/12/2026)
    const [intC, setIntC] = useState([]);
    const [intM, setIntM] = useState(() => { return entrada ? modelosDeEntrada(cat, entrada) : []; });
    const [intV, setIntV] = useState(() => (vehiculoInicial ? [vehiculoInicial] : []));
    const [verInt, setVerInt] = useState(!!vehiculoInicial || intM.length > 0);
    const [coinc, setCoinc] = useState({ fichas: [], bc: [] });
    const [elegido, setElegido] = useState(null); // {tipo:'ficha', ficha} | {tipo:'bc', bc}
    const [anonimo, setAnonimo] = useState(false);
    const [guardando, setGuardando] = useState(false);
    const [err, setErr] = useState("");
    const fichaCreada = useRef(null); // si falla la oportunidad, no repetir la ficha al reintentar
    const set = (k) => (v) => setF((x) => ({ ...x, [k]: v }));
    // Borrador (Jose 26/12/2026): si se cierra sin guardar, al volver se ofrece recuperarlo
    const borV = { f, intC, intM, intV, elegido, anonimo, resp };
    const borIni = useRef(null); if (borIni.current == null) borIni.current = JSON.stringify(borV);
    const bor = useBorrador("alta:" + yo + (entrada ? ":" + entrada.id : ""), borV, JSON.stringify(borV) !== borIni.current, (v) => {
      setF((x) => ({ ...x, ...v.f })); setIntC(v.intC || []); setIntM(v.intM || []); setIntV(v.intV || []); setElegido(v.elegido || null); setAnonimo(!!v.anonimo); if (v.resp && !para) setResp(v.resp);
      if ([v.intC, v.intM, v.intV].some((l) => l && l.length)) setVerInt(true); });

    // Busca duplicados por nombre, teléfono y correo mientras se escribe
    useEffect(() => {
      if (elegido) return;
      const t = setTimeout(async () => {
        try { setCoinc(await buscarCoincidencias({ nombre: f.nombre, telefono: f.telefono, email: f.email })); } catch (e) { /* sin coincidencias */ }
      }, 450);
      return () => clearTimeout(t);
    }, [f.nombre, f.telefono, f.email, elegido]);

    const abiertasDe = (fichaId) => ops.filter((o) => o.ficha_id === fichaId && ["abierta", "aplazada"].includes((cat.fase[o.fase_id] || {}).tipo));
    const hayContacto = f.nombre.trim() || f.telefono.trim() || f.email.trim();

    async function guardar() {
      setErr("");
      if (!elegido && !hayContacto && !anonimo) return setErr("Escribe nombre, teléfono o correo, o marca «Interesado anónimo».");
      if (!elegido && hayContacto && !f.nombre.trim()) return setErr("Falta el nombre (obligatorio en un interesado nuevo).");
      if (!f.canal_id) return setErr("Elige el canal de entrada.");
      if (!f.fecha || !String(f.prox_nota || "").trim()) return setErr("Indica la próxima acción: fecha y nota.");
      setGuardando(true);
      try {
        let fichaId = null;
        if (elegido && elegido.tipo === "ficha") fichaId = elegido.ficha.id;
        else if (elegido && elegido.tipo === "bc") {
          const ya = (await q(sb().from("ventas_ficha").select("id").eq("bc_no", elegido.bc.no)))[0];
          fichaId = ya ? ya.id : (fichaCreada.current || (await q(sb().from("ventas_ficha").insert({ bc_no: elegido.bc.no, vinculado_bc_at: new Date().toISOString(), vinculado_bc_por: yo }).select("id").single())).id);
        } else if (hayContacto) {
          fichaId = fichaCreada.current || (await q(sb().from("ventas_ficha").insert({ nombre: f.nombre.trim(), telefono: vacio(f.telefono.trim()), email: vacio(f.email.trim()),
            ...(entrada ? { provincia: vacio(entrada.provincia), localidad: vacio(entrada.localidad), cp: vacio(entrada.cp) } : {}) }).select("id").single())).id;
        }
        fichaCreada.current = fichaId;
        const op = await q(sb().from("ventas_oportunidad").insert({
          ficha_id: fichaId, canal_id: f.canal_id, campana_id: f.campana_id, horizonte_id: f.horizonte_id,
          centro_origen_id: f.centro_id, centro_responsable_id: f.centro_id, responsable_email: resp || yo, ...(entrada ? { fecha_entrada: entrada.recibido_at } : {}),
          fase_id: cat.faseInicial.id, peticiones_especiales: vacio(f.peticiones.trim()), observaciones: vacio(f.obs.trim()),
          autocaravana_interes_txt: vacio(String(f.autoTxt || "").trim()),
          vehiculo_modelo_id: intM.length === 1 ? intM[0] : null, // por defecto, el modelo que pidió el cliente (si eligió uno); se confirma en el compromiso
          accion_siguiente_id: f.accion_id || null, fecha_proxima_accion: fromLocalInput(f.fecha), proxima_accion_nota: String(f.prox_nota).trim(),
        }).select("id,numero").single());
        if (intC.length) await q(sb().from("ventas_oportunidad_catalogo").insert(intC.map((id) => ({ oportunidad_id: op.id, catalogo_id: id }))));
        if (intM.length) await q(sb().from("ventas_oportunidad_modelo").insert(intM.map((id) => ({ oportunidad_id: op.id, modelo_id: id }))));
        if (intV.length) await q(sb().from("ventas_oportunidad_vehiculo").insert(intV.map((no) => ({ oportunidad_id: op.id, vehiculo_bc_no: no }))));
        if (!entrada) { lsSet("ult_canal", f.canal_id); lsSet("ult_centro", f.centro_id); }
        bor.fin();
        onCreada(op.id, resp || yo, op.numero);
      } catch (e) { setErr(errTxt(e)); setGuardando(false); }
    }

    const filaCoinc = (key, titulo, sub, onUsar, nota) => h("div", { key, style: { display: "flex", alignItems: "center", gap: "10px", padding: "8px 10px", borderTop: `1px solid ${T.border}` } },
      h("div", { style: { flex: 1, minWidth: 0 } }, h("div", { style: { fontWeight: 700, fontSize: "13.5px" } }, titulo), h("div", { style: { fontSize: "12px", color: T.inkSoft } }, sub), nota ? h("div", { style: { fontSize: "12px", color: T.warn, fontWeight: 600 } }, nota) : null),
      h("button", { type: "button", onClick: onUsar, style: { ...btn(T), padding: "5px 10px" } }, "Usar este"));
    const nCoinc = coinc.fichas.length + coinc.bc.length;

    // Panel lateral (rediseño parte 3, Jose 21/12/2026): 1 Quién es · 2 Cómo llega · 3 Qué busca · 4 Próxima acción
    const lbl = (t, req) => h("div", { style: { fontSize: "12.5px", fontWeight: 700, color: R.tit, marginBottom: "4px" } }, t, req ? h("span", { style: { color: R.rojo } }, " *") : null);
    const chipsCat = (lista, k, req, vacio) => { const o = cat.ops(lista); return o.length <= 8 ? h(ChipsSel, { opts: o, value: f[k], onChange: set(k), vacio }) : h(Sel, { T, value: f[k], onChange: set(k), options: o }); };
    const nInt = intC.length + intM.length + intV.length;
    return h(PanelLat, { T, titulo: "Nueva oportunidad", sub: (entrada ? (entrada.origen === "whatsapp" ? "Solicitud de WhatsApp" : "Solicitud de la web") : "Alta rápida") + " · queda en " + cat.faseInicial.nombre + (resp === yo ? " a tu nombre" : " a nombre de " + corto(resp)), onClose },
      h(AvisoBorrador, { T, b: bor }),
      h(Paso, { n: 1, titulo: "Quién es" },
        elegido
          ? h("div", { style: { border: "1px solid " + R.borde, background: R.fondo, borderRadius: "12px", padding: "10px 12px", display: "flex", alignItems: "center", gap: "10px" } },
            h("div", { style: { flex: 1 } }, h("div", { style: { fontWeight: 700 } }, elegido.tipo === "bc" ? elegido.bc.nombre : nombreCli(elegido.ficha)),
              h("div", { style: { fontSize: "12px", color: T.inkSoft } }, elegido.tipo === "bc" ? "Cliente de BC " + elegido.bc.no + empCli(elegido.bc) + " · se enlaza sin copiar sus datos a la ficha" : "Ficha existente del CRM" + (elegido.ficha.bc_no ? " · BC " + elegido.ficha.bc_no : ""))),
            h("button", { type: "button", onClick: () => setElegido(null), style: btn(T) }, "Cambiar"))
          : h("div", { style: { display: "flex", flexDirection: "column", gap: "10px" } },
            h("div", null, lbl("Nombre"), h(Txt, { T, value: f.nombre, onChange: set("nombre"), autoFocus: true })),
            h(Grid, { min: 180 },
              h("div", null, lbl("Teléfono"), h(Txt, { T, value: f.telefono, onChange: set("telefono"), type: "tel" })),
              h("div", null, lbl("Correo"), h(Txt, { T, value: f.email, onChange: set("email"), type: "email" })))),
        !elegido && nCoinc ? h("div", { style: { border: `1px solid ${CH.ambar.bd}`, background: CH.ambar.bg, borderRadius: "10px", overflow: "hidden" } },
          h("div", { style: { padding: "8px 10px", fontWeight: 700, fontSize: "13px", color: CH.ambar.fg } }, "Posibles coincidencias: comprueba que no exista ya"),
          h("div", { style: { background: T.surface } },
            coinc.fichas.map((fi) => { const ab = abiertasDe(fi.id); return filaCoinc("f" + fi.id, nombreCli(fi) + " · ficha CRM", [fi.telefono, fi.email].filter(Boolean).join(" · "), () => setElegido({ tipo: "ficha", ficha: fi }), ab.length ? "Ya tiene " + ab.length + " oportunidad(es) abierta(s): " + ab.map((o) => numOp(o.numero)).join(", ") : null); }),
            coinc.bc.map((b) => filaCoinc("b" + claveCli(b), b.nombre + " · cliente BC " + b.no + empCli(b), [b.movil || b.telefono, b.email, b.ciudad].filter(Boolean).join(" · "), () => setElegido({ tipo: "bc", bc: b }))))) : null,
        !elegido && !hayContacto ? h("label", { style: { display: "flex", gap: "8px", alignItems: "center", fontSize: "13px", color: T.inkSoft } },
          h("input", { type: "checkbox", checked: anonimo, onChange: (e) => setAnonimo(e.target.checked) }), "Interesado anónimo (sin datos de contacto)") : null),
      h(Paso, { n: 2, titulo: "Cómo ha llegado" },
        h("div", null, lbl("Canal", true), chipsCat("canal", "canal_id", true, false)),
        h("div", null, lbl("Centro"), chipsCat("centro", "centro_id", false, true)),
        h(Grid, { min: 180 },
          h("div", null, lbl("Campaña"), h(Sel, { T, value: f.campana_id, onChange: set("campana_id"), options: cat.ops("campana") })),
          h("div", null, lbl("Horizonte de compra"), h(Sel, { T, value: f.horizonte_id, onChange: set("horizonte_id"), options: cat.ops("horizonte") })))),
      h(Paso, { n: 3, titulo: "Qué busca", extra: h("button", { type: "button", onClick: () => setVerInt(!verInt), style: { border: 0, background: "none", color: MARCA.principal, fontWeight: 700, cursor: "pointer", fontSize: "12.5px" } }, (verInt ? "Ocultar intereses" : "Añadir intereses") + (nInt ? " (" + nInt + ")" : "")) },
        // Jose 23/12/2026: «Texto solicitud» (antes «Autocaravana que le interesa»); en la ficha va en «Datos de la oportunidad»
        h("div", null, lbl("Texto solicitud"), h(Txt, { T, rows: 3, value: f.autoTxt || "", onChange: set("autoTxt"), placeholder: "Contenido del correo, WhatsApp, o breve explicación de lo dicho por teléfono o visita" })),
        verInt ? h("div", { style: { display: "flex", flexDirection: "column", gap: "10px" } },
          h("div", null, lbl("Filtro libre (preferencias del cliente)"), h(SelectorIntereses, { ctx, valC: intC, valM: intM, onC: setIntC, onM: setIntM })),
          h("div", null, lbl("Filtro sobre vehículos (BC / HQ)"), h(VehiculosInteres, { ctx, items: intV.map((no) => ({ vehiculo_bc_no: no, estado: "interes" })), onAdd: (no) => setIntV((x) => (x.includes(no) ? x : [...x, no])), onQuitar: (no) => setIntV((x) => x.filter((y) => y !== no)), opId: null }))) : null,
        // Peticiones especiales: fuera del alta rápida (Jose 23/12/2026); se rellenan en la ficha (pestaña Cliente)
        h("div", null, lbl("Observaciones"), h(Txt, { T, rows: 2, value: f.obs, onChange: set("obs"), placeholder: "Notas del comercial para más adelante" }))),
      h(Paso, { n: 4, titulo: "Próxima acción" },
        h("div", { "data-ventas-alta-prox-nota": "1" }, lbl("Qué hay que hacer", true), h(Txt, { T, value: f.prox_nota, onChange: set("prox_nota") })),
        h("div", null, lbl("Cuándo", true), h("div", { style: { display: "flex", flexDirection: "column", gap: "6px" } },
          h(Atajos, { value: f.fecha, onChange: set("fecha") }),
          h("div", { style: { maxWidth: "240px" } }, h(Txt, { T, type: "datetime-local", value: f.fecha, onChange: set("fecha") })))),
        h("div", null, lbl("Tipo (opcional)"), h(ChipsSel, { opts: cat.acciones.filter((a) => a.activo && a.permitir_proxima_accion).map((a) => [a.id, a.nombre]), value: f.accion_id, onChange: set("accion_id"), vacio: true }))),
      h(Aviso, { T, tipo: "error" }, err),
      entrada && (ctx.rol === "admin" || ctx.gestor) ? h("div", { "data-ventas-alta-resp": "1" }, lbl("Comercial responsable"),
        h(Sel, { T, value: resp, onChange: (v) => setResp(v || yo), options: [...new Set([yo, ...ctx.personas.map((p) => p.email)])].map((e) => [e, nomPersona(ctx.personas, e)]) })) : null,
      h(PiePanel, { izq: "Responsable: " + (corto(resp) || "—") + " · entrada: " + (entrada ? fFechaHora(entrada.recibido_at) : "ahora") },
        h("button", { type: "button", onClick: onClose, style: btn(T) }, "Cancelar"),
        h("button", { type: "button", "data-ventas-guardar-alta": "1", disabled: guardando, onClick: guardar, style: { ...btn(T, "p"), background: MARCA.principal, borderColor: MARCA.principal, color: MARCA.negro, fontWeight: 800 } }, guardando ? "Guardando…" : "Crear oportunidad")));
  }

  // ================= vehículo concreto y factura (copias de BC y HQ) =================
  // Vehículos a la venta: vista ventas_vehiculo_venta (nuevos y ocasión con inventario; alquiler no vendido en HQ).
  // Mientras no exista la sincronización real, en el sandbox hay datos de prueba inventados.
  const textoVeh = (p) => !p ? "—" : [[p.marca, p.modelo].filter(Boolean).join(" "), p.tipo, p.codigo_ac || p.matricula || p.no].filter(Boolean).join(" · ");
  const caractVeh = (p) => !p ? "" : [p.carroceria, p.distribucion, p.motor ? "motor " + p.motor : null, p.bastidor ? "bastidor " + p.bastidor : null, p.precio_venta != null ? "PVP " + eur(p.precio_venta) : null].filter(Boolean).join(" · ");
  async function leerProductos(nos) { try { return await enTrozos("ventas_producto", "*", "no", nos); } catch (e) { return []; } }
  function VehiculoSelector({ ctx, value, onChange, disabled, opNumero, interes }) {
    const { T } = ctx;
    const [lista, setLista] = useState(null);
    const [actual, setActual] = useState(null);
    const [texto, setTexto] = useState("");
    const [error, setError] = useState("");
    useEffect(() => { (async () => {
      try { setLista(await q(sb().from("ventas_vehiculo_venta").select("*").order("tipo").order("marca").order("modelo").limit(1000))); }
      catch (e) { setLista([]); setError("No se pudieron leer los vehículos (" + errTxt(e) + "). ¿Está ejecutado el script 07?"); }
    })(); }, []);
    useEffect(() => { (async () => { setActual(value ? (await leerProductos([value]))[0] || { no: value } : null); })(); }, [value]);
    const intV = interes || [];
    // Los de su interés van primero; si otra oportunidad ya los comprometió, salen bloqueados (Jose 11/12/2026)
    const deInteres = (lista || []).filter((p) => intV.includes(p.no));
    const libres = (lista || []).filter((p) => !intV.includes(p.no) && (String(p.no) === String(value) || !p.comprometido_en || p.comprometido_en === opNumero));
    const vis = libres.filter((p) => !texto.trim() || norm([p.no, p.marca, p.modelo, p.tipo, p.carroceria, p.distribucion, p.bastidor, p.matricula, p.codigo_ac].join(" ")).includes(norm(texto.trim())));
    const grupos = {}; for (const p of vis) (grupos[p.tipo || "Sin tipo"] = grupos[p.tipo || "Sin tipo"] || []).push(p);
    return h("div", { "data-ventas-vehiculo": "1", style: { display: "flex", flexDirection: "column", gap: "6px" } },
      !disabled ? h("div", { style: { display: "grid", gridTemplateColumns: "minmax(0,2fr) minmax(0,5fr)", gap: "6px" } },
        h(Txt, { T, value: texto, onChange: setTexto, placeholder: "Filtrar…" }),
        h("select", { value: value || "", onChange: (e) => onChange(e.target.value || null), style: inp(T) },
          h("option", { value: "" }, lista == null ? "Cargando vehículos…" : vis.length ? "Elige el vehículo (" + vis.length + ")" : "Ningún vehículo coincide"),
          value && !vis.some((p) => p.no === value) && !deInteres.some((p) => p.no === value) ? h("option", { value }, textoVeh(actual) + (lista && !lista.some((p) => p.no === value) ? " (actual · YA NO ESTÁ A LA VENTA)" : " (actual)")) : null,
          deInteres.length ? h("optgroup", { label: "De su interés" }, deInteres.map((p) => { const bloq = p.comprometido_en && p.comprometido_en !== opNumero && p.no !== value;
            return h("option", { key: "i" + p.no, value: p.no, disabled: !!bloq, style: bloq ? { color: "#9AA3AD" } : null }, textoVeh(p) + (bloq ? " · COMPROMETIDO en " + numOp(p.comprometido_en) : "")); })) : null,
          Object.keys(grupos).map((g) => h("optgroup", { key: g, label: g }, grupos[g].map((p) => h("option", { key: p.no, value: p.no }, textoVeh(p) + (p.distribucion ? " · " + p.distribucion : "")))))) ) : null,
      actual ? h("div", { style: { background: T.bgAlt, borderRadius: "9px", padding: "7px 10px", fontSize: "12.5px" } },
        h("b", null, textoVeh(actual)), h("div", { style: { color: T.inkSoft } }, caractVeh(actual) || "Sin características en la copia de BC")) : null,
      error ? h("div", { style: { fontSize: "12px", color: T.warn } }, error) : null);
  }
  // Facturas de venta de BC del cliente vinculado
  // Facturas reales de BC (script 37): «no» = empresa/nº; se enseña el nº tal cual, la empresa y la autocaravana.
  // Primero las de la autocaravana de la oportunidad.
  const facNo = (no) => String(no || "").split("/").pop();
  function FacturaSelector({ ctx, clienteNo, value, onChange, disabled, vehiculoNo, opId }) {
    const { T } = ctx;
    const [lista, setLista] = useState(null);
    const [usadas, setUsadas] = useState({}); // factura → nº de otra oportunidad que ya la tiene (Jose 20/12/2026: una factura, una oportunidad)
    useEffect(() => { (async () => {
      if (!clienteNo) { setLista([]); return; }
      let l = [];
      try { l = await q(sb().from("ventas_bc_factura").select("*").eq("cliente_no", clienteNo).order("fecha", { ascending: false }).limit(200)); } catch (e) { l = []; }
      const u = {};
      if (l.length) {
        try {
          const ops = await q(sb().from("ventas_oportunidad").select("id, numero, factura_bc_no").in("factura_bc_no", l.map((x) => x.no)).eq("anulada", false));
          (ops || []).forEach((x) => { if (x.id !== opId) u[x.factura_bc_no] = x.numero; });
        } catch (e) { /* sin lectura: lo frena la base */ }
      }
      setUsadas(u); setLista(l);
    })(); }, [clienteNo, opId]);
    const sel = (lista || []).find((x) => x.no === value);
    if (!clienteNo) return h("div", { style: { fontSize: "12.5px", color: T.danger } }, "La ficha debe estar vinculada con un cliente de BC para elegir la factura.");
    return h("div", { "data-ventas-factura": "1", style: { display: "flex", flexDirection: "column", gap: "6px" } },
      h("select", { disabled, value: value || "", onChange: (e) => onChange(e.target.value || null), style: inp(T) },
        h("option", { value: "" }, lista == null ? "Cargando facturas…" : lista.length ? "Elige la factura de venta" : "Sin facturas de este cliente en BC"),
        [...(lista || [])].sort((a, b) => (vehiculoNo ? (b.vehiculo_bc_no === vehiculoNo) - (a.vehiculo_bc_no === vehiculoNo) : 0))
          .map((x) => h("option", { key: x.no, value: x.no, disabled: usadas[x.no] != null && x.no !== value }, (usadas[x.no] != null ? "⛔ ya en la oportunidad " + codOp(usadas[x.no]) + " · " : "") + (vehiculoNo && x.vehiculo_bc_no === vehiculoNo ? "★ " : "") + facNo(x.factura_no || x.no) + " · " + fFecha(x.fecha) + " · " + eur(x.importe_con_iva) + (x.vehiculo_bc_no ? " · " + x.vehiculo_bc_no : "") + (x.empresa ? " · " + empCorta(x.empresa) : "")))),
      sel ? h("div", { style: { fontSize: "12.5px", color: T.inkSoft } }, "Fecha " + fFecha(sel.fecha) + " · importe con IVA " + eurT(sel.importe_con_iva) + " · sin IVA " + eur2(sel.importe_sin_iva)
        + (sel.importe_vehiculo_sin_iva != null && Number(sel.importe_vehiculo_sin_iva) !== Number(sel.importe_sin_iva) ? " · línea del vehículo sin IVA " + eur2(sel.importe_vehiculo_sin_iva) + " (accesorios aparte)" : "") + (sel.pendiente ? " · pendiente " + eur(sel.pendiente) : "")) : null);
  }

  // ================= stock a vender (bloque 2, Jose 11/12/2026) =================
  // Vista ventas_stock_prioridad: niveles D-58 adaptados. Vista ventas_vehiculo_uso: en qué oportunidades está
  // cada vehículo (aviso de cruce y bloqueo). Cetelem: extractos cargados con la librería XLSX del cockpit.
  // Prioridad de venta en 5 grados (Jose 20/12/2026, script 53): 1 Crítico … 5 Sin prisa. Sin el script 53, los niveles de antes.
  const NIV = { 1: { bg: "#8E1B1B", bd: "#6F1010", fg: "#FFFFFF" }, 2: { bg: "#E53935", bd: "#C62828", fg: "#FFFFFF" }, 3: { bg: "#E98300", bd: "#C96F00", fg: "#1E1E1E" }, 4: { bg: "#F2D24B", bd: "#E0BE2F", fg: "#1E1E1E" }, 5: { bg: "#E6E9ED", bd: "#C9D0D8", fg: "#37424A" }, 0: { bg: "#FFFFFF", bd: "#D3D8DE", fg: "#8A94A3" } };
  const NIV_ANT = { 1: NIV[1], 2: NIV[3], 3: NIV[4], 0: NIV[0] };
  const GRADO = { 1: "Crítico", 2: "Urgente", 3: "Prioritario", 4: "Normal", 5: "Sin prisa", 0: "Sin datos" };
  const GRADO_DESC = {};
  // Textos de cada grado con los meses de alquiler de Parámetros (Jose 23/12/2026: antes eran fijos 22/28/30 aunque se cambiaran)
  function ponGradoDesc(m) {
    const pri = m.pri ?? 22, urg = m.urg ?? 28, cri = m.cri ?? 30, nor = m.nor;
    const tramo = (a, b) => (b - 1 > a ? "meses " + a + "–" + (b - 1) : "mes " + a);
    Object.assign(GRADO_DESC, { 1: "pagados, ocasión y alquiler desde el mes " + cri, 2: "pago al fabricante en 60 días o menos, factura vencida, alquiler " + tramo(urg, cri),
      3: "Cetelem, pago en 61–90 días, alquiler " + tramo(pri, urg), 4: "factura de compra sin vencer" + (nor != null && nor < pri ? ", alquiler " + tramo(nor, pri) : ""),
      5: "pedidos sin llegar, alquiler antes del mes " + (nor != null && nor < pri ? nor : pri) + ", gestión de venta", 0: "revisar" });
  }
  ponGradoDesc({});
  const nombreNivel = (s) => (s && s._grado ? GRADO[s.nivel || 0] : s && s.nivel ? "N" + s.nivel : "—");
  const NivelChip = ({ s, txt }) => { const k = ((s && s._grado) ? NIV : NIV_ANT)[(s && s.nivel) || 0] || NIV[0]; return h("span", { style: { display: "inline-block", minWidth: "34px", textAlign: "center", padding: "1px 6px", borderRadius: "5px", fontSize: "11.5px", fontWeight: 800, background: k.bg, color: k.fg, border: `1px solid ${k.bd}`, whiteSpace: "nowrap" } }, txt || (s && s._grado ? GRADO[s.nivel || 0] : s && s.nivel ? s.nivel + "." + s.grupo : "—")); };
  const codVeh = (p) => (p && (p.codigo_ac || p.hq_codigo || p.matricula || p.no)) || "—";
  const eur2 = eur;
  const diasEntre = (a, b) => Math.round((new Date(b + "T12:00:00") - new Date(a + "T12:00:00")) / 86400000);
  // Stock (Jose 23/12/2026): motivo, fecha clave y días según el tipo de vehículo. null = como antes.
  const fechaMas = (iso, meses) => { const [y, m, d] = String(iso).slice(0, 10).split("-").map(Number); const x = new Date(Date.UTC(y, m - 1 + meses, d));
    return x.getUTCFullYear() + "-" + pad(x.getUTCMonth() + 1) + "-" + pad(x.getUTCDate()); };
  function claveStock(s) {
    const t = String(s.tipo || "").toLowerCase(), hoy = hoyISO(), d10 = (v) => (v ? String(v).slice(0, 10) : null);
    const cuenta = (fecha, pasado) => { const n = diasEntre(hoy, fecha); return n >= 0 ? { txt: "Faltan " + n, rojo: false } : { txt: pasado + " " + (-n), rojo: true }; };
    if (t === "alquiler" && s.hq_fecha_entrada) {
      const f2 = fechaMas(s.hq_fecha_entrada, 24);   // 2 años desde la puesta en alquiler (entrada en HQ)
      return { motivo: s.grado_motivo || s.motivo, fecha: "2 años: " + fFecha(f2), dias: cuenta(f2, "Sobrepasado") };
    }
    if (t !== "nuevo") return null;
    if (s.pagado) { const fp = d10(s.fecha_pagado) || d10(s.grado_fecha);
      return { motivo: "Pagado", fecha: fp ? "pagado " + fFecha(fp) : "—", dias: fp ? { txt: String(Math.max(0, diasEntre(fp, hoy))), rojo: true } : null }; }
    if (s.en_cetelem) { const pv = d10(s.pago_vigente);
      return { motivo: s.primer_interes ? "Generando intereses desde " + fFecha(s.primer_interes) : "En Cetelem, aún sin intereses",
        fecha: pv ? "Pago def. " + fFecha(pv) : null, dias: pv ? cuenta(pv, "Vencido") : null }; }
    if (s.factura_compra_vencimiento) { const fv = d10(s.factura_compra_vencimiento);
      return { motivo: fv < hoy ? "Factura de compra vencida sin pagar" : "Factura de compra sin vencer", fecha: "Vencimiento " + fFecha(fv), dias: cuenta(fv, "Excedidos") }; }
    if (!s.factura_compra_fecha) {   // pedido sin llegar: fecha prometida del proveedor y días que faltan (negativos si ya pasó)
      const pc = s.pedido_compra, fp = pc && d10(pc.fecha_prometida);
      if (fp) { const n = diasEntre(hoy, fp);
        return { motivo: "Pedido sin llegar" + (pc.proveedor ? " (" + pc.proveedor + ")" : "") + " · pedido de compra " + pc.numero,
          fecha: "Prometida " + fFecha(fp), dias: { txt: String(n), rojo: n < 0 } }; }
      const fc = d10(s.grado_fecha);   // sin fecha prometida: la de creación del vehículo, como antes
      return { motivo: s.grado_motivo || s.motivo, fecha: fc ? "desde " + fFecha(fc) : "—", dias: fc ? { txt: String(diasEntre(fc, hoy)), rojo: false } : null };
    }
    return null;
  }
  // Empresa de BC donde está la unidad (script 31): nombre corto para la lista
  // Ubicación = ciudad del cockpit (Jose 20/12/2026): BC trae la dirección completa de la base; Quart de Poblet = Valencia
  const ciudadDe = (u) => {
    const t = String(u || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
    if (!t.trim()) return null;
    if (/castell/.test(t)) return "Castellón";
    if (/\bonil\b/.test(t)) return "Onil";
    if (/alicante|alacant/.test(t)) return "Alicante";
    if (/valencia|quart de poblet/.test(t)) return "Valencia";
    return null;
  };
  const ubicTxt = (u) => { const c = ciudadDe(u); return c || (u ? u + " (ciudad sin reconocer)" : null); };
  const empCorta = (e) => (!e ? "" : /costa\s*blanca/i.test(e) ? "Costa Blanca" : /producci/i.test(e) ? "Liberty Road" : e); // Jose 20/12/2026: la empresa se llama Liberty Road, SL
  // Lecturas que pueden fallar si aún no está ejecutado su script: no bloquean la pantalla
  const leerSuave = async (pr) => { try { return await q(pr); } catch (e) { return null; } };
  async function cargarStock(verRevisar) {
    const [stock, uso, emp, sync, revisar, parAlq, venc, pedCompra] = await Promise.all([
      crono("stock_vista", (async () => { const g = await leerSuave(sb().from("ventas_stock_grado").select("*").limit(2000));   // script 53
        return g || q(sb().from("ventas_stock_prioridad").select("*").limit(2000)); })()),
      crono("stock_uso", q(sb().from("ventas_vehiculo_uso").select("*").limit(10000))),
      leerSuave(sb().from("ventas_bc_producto").select("no,empresa,fecha_matriculacion").limit(5000)),                  // script 31
      leerSuave(sb().from("ventas_sync_estado").select("*")),                                       // script 31
      verRevisar ? leerSuave(sb().from("ventas_vehiculo_revisar").select("*").limit(500)) : null,  // script 31
      leerSuave(sb().from("ventas_parametro").select("clave,valor").in("clave", ["prioridad_alquiler_normal", "prioridad_alquiler_prioritario", "prioridad_alquiler_urgente", "prioridad_alquiler_critico", "presupuesto_alrededor_pct"])),
      crono("stock_vencimientos", leerSuave(sb().from("ventas_vehiculo_vencimiento").select("no,semaforo,dias_pago,pago_vigente,prorroga_estado").limit(2000))),  // script 45
      leerSuave(sb().from("ventas_bc_pedido_compra").select("vehiculo_bc_no,numero,proveedor,fecha_prometida").eq("activo", true).limit(2000)),  // script 69
    ]);
    { const m = Object.fromEntries((parAlq || []).map((r) => [r.clave.replace("prioridad_alquiler_", ""), Number(r.valor)]));
      ponGradoDesc({ pri: m.prioritario, urg: m.urgente, cri: m.critico, nor: m.normal });
      var alrededorPct = (parAlq || []).filter((r) => r.clave === "presupuesto_alrededor_pct").map((r) => Number(r.valor))[0]; }
    for (const x of stock) if ("grado" in x) { x._grado = true; x.nivel = x.grado || 0; x.grupo = null; x.motivo = x.grado_motivo; x.fecha_clave = x.grado_fecha; }
    // Fecha prometida por el proveedor (pedido de compra abierto en BC, script 69): la más cercana de sus pedidos.
    // En «Sin prisa» manda el orden (Jose 23/12/2026); sin ella, la fecha de creación del vehículo como antes.
    { const pp = {};
      for (const r of pedCompra || []) { const a = pp[r.vehiculo_bc_no]; if (!a || (r.fecha_prometida && (!a.fecha_prometida || r.fecha_prometida < a.fecha_prometida))) pp[r.vehiculo_bc_no] = r; }
      for (const x of stock) if (pp[x.no]) { x.pedido_compra = pp[x.no]; if (x._grado && x.nivel === 5 && pp[x.no].fecha_prometida) x.fecha_clave = pp[x.no].fecha_prometida; } }
    const alqNos = stock.filter(esAlquiler).map((x) => x.no);
    // La simulación de prioridad de los nuevos (script 46) tarda varios segundos: se pide aparte, después (recargarStock)
    const [plAlq, rebu] = await Promise.all([
      alqNos.length ? crono("stock_precio_alquiler", leerSuave(sb().rpc("ventas_precio_lista_alquiler", { p_nos: alqNos }))) : null, // script 43
      crono("stock_rebu", leerSuave(sb().from("ventas_vehiculo_rebu").select("*").limit(2000))),       // script 55
    ]);
    const vencPor = Object.fromEntries((venc || []).map((r) => [r.no, r]));
    for (const x of stock) if (vencPor[x.no]) x.venc = vencPor[x.no];
    const rebuPor = Object.fromEntries((rebu || []).map((r) => [r.no, r]));
    for (const x of stock) if (rebuPor[x.no]) x.rebu = rebuPor[x.no];
    // Precio de lista de los de alquiler (particular, mes actual), calculado en la base de datos (script 43)
    const plPor = Object.fromEntries((plAlq || []).map((r) => [r.no, r]));
    for (const x of stock) if (plPor[x.no]) x.alq = plPor[x.no];
    const empPor = Object.fromEntries((emp || []).map((r) => [r.no, r]));
    for (const s of stock) { const e = empPor[s.no] || {}; s.empresa = s.empresa || e.empresa || null; if (s.fecha_matriculacion == null) s.fecha_matriculacion = e.fecha_matriculacion || null; }
    const orden = (s) => [s.nivel || 9, s.grupo || 9, s.fecha_clave || "9999-12-31", s.no].join("|");
    stock.sort((a, b) => (orden(a) < orden(b) ? -1 : 1));
    const usoPor = {};
    for (const u of uso) (usoPor[u.vehiculo_bc_no] = usoPor[u.vehiculo_bc_no] || []).push(u);
    return { stock, stockIdx: Object.fromEntries(stock.map((s) => [s.no, s])), uso, usoPor, sync: sync || [], revisar: revisar || [], alrededorPct: alrededorPct == null || isNaN(alrededorPct) ? null : alrededorPct };
  }
  // Otras oportunidades con el vehículo: la que lo compromete (bloquea) y las abiertas (aviso de cruce)
  function cruceVeh(ctx, no, opId) {
    const us = ((ctx.st && ctx.st.usoPor[no]) || []).filter((u) => u.oportunidad_id !== opId && !u.anulada);
    return { compromete: us.find((u) => u.lo_compromete) || null, abiertas: us.filter((u) => u.estado !== "descartado" && ["abierta", "aplazada"].includes(u.fase_tipo)) };
  }
  // Marca de la agenda: el vehículo de su interés con más prioridad
  function marcaStock(ctx, o) {
    if (!ctx.st || !o._intV || !o._intV.length) return null;
    const cand = o._intV.map((no) => ctx.st.stockIdx[no]).filter((s) => s && s.nivel);
    cand.sort((a, b) => a.nivel - b.nivel || a.grupo - b.grupo);
    return cand[0] || null;
  }

  // Vehículos concretos del interés (Jose 11/12/2026). Se buscan con filtros sacados de lo importado (más de 100
  // vehículos: sin desplegable). Nunca se quitan: interés → elegido / descartado. Al añadir uno, la base de datos marca
  // los intereses de sus datos (tipo, marca, modelo, carrocería, distribución y base).
  // items: [{ vehiculo_bc_no, estado }]. onAdd(no) · onEstado(no, estado) · onElegir(no) (solo en la ficha).
  const baseDe = (p) => (p && p.chasis ? String(p.chasis).trim().split(/\s+/)[0] : "");
  const FACETAS = [["tipo", "Tipo", (p) => p.tipo], ["marca", "Marca", (p) => p.marca], ["modelo", "Modelo", (p) => p.modelo],
    ["carroceria", "Carrocería", (p) => p.carroceria], ["base", "Base (chasis)", baseDe], ["distribucion", "Distribución", (p) => p.distribucion]];
  const ESTADO_VEH = { interes: ["En estudio", "azul"], elegido: ["Elegido", "verde"], descartado: ["Descartado", "gris"] };
  // Valores del vehículo que no están en los catálogos del CRM (no se pueden marcar como interés)
  function sinCatalogo(cat, p) {
    // Equivalencias de distribución de BC (Jose 11/12 y 13/12/2026); igual que ventas_distribucion_clave en la base de datos
    const EQUIV = { camagaraje: "camatransversal", camasliteras: "literas", camatecho: "camabasculante", camatechoelevable: "otra" };
    const clave = (s) => { const k = norm(s).replace(/[^a-z0-9]/g, ""); return EQUIV[k] || k; };
    const tiene = (lista, v) => !v || (cat.porLista[lista] || []).some((c) => clave(c.nombre) === clave(v));
    const out = [];
    if (!tiene("estado_vehiculo", p.tipo)) out.push(p.tipo + " (tipo)");
    if (!tiene("marca", p.marca)) out.push(p.marca + " (marca)");
    if (!tiene("carroceria", p.carroceria)) out.push(p.carroceria + " (carrocería)");
    if (!tiene("distribucion", p.distribucion)) out.push(p.distribucion + " (distribución)");
    if (!tiene("base", baseDe(p))) out.push(baseDe(p) + " (base)");
    if (p.modelo && !cat.modelos.some((m) => (m.activo || m.fusionado_en) && clave(m.nombre) === clave(p.modelo))) out.push(p.modelo + " (modelo)");
    return out;
  }
  // onQuitarEleccion(estado): quita el elegido (Jose 12/12/2026) y lo deja «interes» (En estudio) o «descartado».
  // comprometido: en Compromiso, Facturada o Ganada el elegido no se quita (solo se cambia, con motivo).
  function VehiculosInteres({ ctx, items, onAdd, onEstado, onElegir, onQuitar, onQuitarEleccion, comprometido, opId, disabled }) {
    const { T, cat } = ctx;
    const [quitando, setQuitando] = useState(false);
    const [lista, setLista] = useState(null);
    const [datos, setDatos] = useState({});
    const [buscar, setBuscar] = useState(false);
    const [fil, setFil] = useState({});
    const [texto, setTexto] = useState("");
    const [pres, setPres] = useState({ cifra: "", modo: "hasta" });   // filtro por presupuesto (Jose 23/12/2026)
    useEffect(() => { (async () => {
      try { setLista(await q(sb().from("ventas_vehiculo_venta").select("*").order("marca").order("modelo").limit(2000))); } catch (e) { setLista([]); }
    })(); }, []);
    const nos = items.map((x) => x.vehiculo_bc_no);
    useEffect(() => { (async () => {
      const faltan = nos.filter((no) => !datos[no] && !(lista || []).some((p) => p.no === no));
      if (!faltan.length) return;
      const r = await leerProductos(faltan); setDatos((d) => ({ ...d, ...Object.fromEntries(r.map((p) => [p.no, p])) }));
    })(); }, [nos.join("|"), lista]);
    const prod = (no) => (lista || []).find((p) => p.no === no) || datos[no] || { no };
    // Ya no está a la venta (vendido, baja o fuera de flota de HQ): no se puede elegir (Jose 15/12/2026)
    const fueraVenta = (no) => lista != null && !(lista || []).some((p) => p.no === no);
    const desc0 = (e) => e === "descartado";
    // Filtros: cada faceta cuenta con los demás filtros aplicados
    // Presupuesto: PVP IVA incluido sin IEDMT (nuevos y ocasión) o precio del mes en curso (alquiler), como en Stock.
    // Hasta / Desde incluyen la cifra; Alrededor = ± el % de Parámetros (5 % si no está).
    const cifra = pres.cifra === "" || pres.cifra == null || isNaN(Number(pres.cifra)) ? null : Number(pres.cifra), pctAl = ctx.st && ctx.st.alrededorPct != null ? ctx.st.alrededorPct : 0.05;
    const pvpDe = (p) => { const pl = precioLista((ctx.st && ctx.st.stockIdx[p.no]) || p); return pl ? pl.precio : null; };
    const pasaPres = (p) => { if (cifra == null || !(cifra > 0)) return true; const v = pvpDe(p); if (v == null) return false;
      return pres.modo === "hasta" ? v <= cifra + 0.005 : pres.modo === "desde" ? v >= cifra - 0.005 : v >= cifra * (1 - pctAl) - 0.005 && v <= cifra * (1 + pctAl) + 0.005; };
    const pasa = (p, salvo) => pasaPres(p) && FACETAS.every(([k, , f]) => k === salvo || !fil[k] || f(p) === fil[k]) &&
      (!texto.trim() || norm([p.no, p.marca, p.modelo, p.tipo, p.carroceria, p.distribucion, p.chasis, p.bastidor, p.matricula, p.codigo_ac].join(" ")).includes(norm(texto.trim())));
    const base = (lista || []).filter((p) => !nos.includes(p.no));
    const res = base.filter((p) => pasa(p));
    const chip = (on, txt, onClick, key) => h("button", { key, type: "button", "aria-pressed": on, onClick, style: { cursor: "pointer", padding: "2px 9px", borderRadius: "999px", fontSize: "12px", fontFamily: "inherit", border: `1px solid ${on ? MARCA.principal : T.border}`, background: on ? MARCA.principal : T.surface, color: on ? MARCA.negro : T.inkSoft, fontWeight: on ? 700 : 500 } }, txt);
    const ordenEst = { elegido: 0, interes: 1, descartado: 2 };
    const orden = items.slice().sort((a, b) => ordenEst[a.estado || "interes"] - ordenEst[b.estado || "interes"]);
    return h("div", { "data-ventas-veh-interes": "1", style: { display: "flex", flexDirection: "column", gap: "6px" } },
      orden.map((it) => {
        const no = it.vehiculo_bc_no, est = it.estado || "interes", p = prod(no), c = cruceVeh(ctx, no, opId), s = ctx.st && ctx.st.stockIdx[no];
        const bloq = !!c.compromete && est !== "elegido";
        const fuera = fueraVenta(no) && !desc0(est);
        const desc = est === "descartado";
        const faltan = sinCatalogo(cat, p).filter((x) => !/^(undefined|null| )/.test(x));
        return h("div", { key: no, "data-ventas-veh-chip": no, "data-estado": est, style: { display: "flex", alignItems: "flex-start", gap: "8px", padding: "6px 8px", borderRadius: "9px", border: `1px solid ${est === "elegido" ? CH.verde.bd : T.border}`, background: bloq || desc ? R.linea : est === "elegido" ? CH.verde.bg : T.surface } },
          s && s.nivel && !desc ? h(NivelChip, { s }) : null,
          h("div", { style: { flex: 1, minWidth: 0, fontSize: "12.5px" } },
            h("div", { style: { display: "flex", gap: "6px", alignItems: "center", flexWrap: "wrap" } },
              h(Chip, { c: ESTADO_VEH[est][1] }, ESTADO_VEH[est][0]),
              h("b", { style: { color: bloq || desc ? "#6B7480" : T.ink, textDecoration: bloq ? "line-through" : "none" } }, textoVeh(p))),
            h("div", { style: { color: T.inkSoft } }, [p.carroceria, p.distribucion, p.chasis].filter(Boolean).join(" · ")),
            fuera ? h("div", { "data-ventas-veh-fuera": no, style: { color: CH.rojo.fg, fontWeight: 700 } }, "Ya no está a la venta (vendido, dado de baja o fuera de flota)" + (est === "elegido" ? ": quita la elección o cambia de vehículo" : ": no se puede elegir")) : null,
            bloq ? h("div", { style: { color: CH.rojo.fg, fontWeight: 700 } }, "Comprometido en la oportunidad " + numOp(c.compromete.numero) + " (" + corto(c.compromete.responsable_email) + "): no se puede elegir")
              : c.abiertas.length && !desc ? h("div", { style: { color: T.warn, fontWeight: 600 } }, "También en " + c.abiertas.map((u) => numOp(u.numero) + " (" + corto(u.responsable_email) + ", " + u.fase_nombre + ")").join(", ")) : null,
            faltan.length && !desc ? h("div", { style: { color: T.inkFaint, fontSize: "11.5px" } }, "No está en los catálogos del CRM (no se marca como interés): " + faltan.join(", ")) : null),
          !disabled ? h("div", { style: { display: "flex", flexDirection: "column", gap: "4px" } },
            onQuitarEleccion && est === "elegido" && !comprometido && !quitando ? h("button", { type: "button", "data-ventas-veh-quitar-eleccion": no, onClick: () => setQuitando(true), style: { ...btn(T), padding: "1px 8px", fontSize: "12px" } }, "Quitar elección") : null,
            onQuitarEleccion && est === "elegido" && !comprometido && quitando ? h("div", { "data-ventas-veh-quitar-opciones": no, style: { display: "flex", flexDirection: "column", gap: "4px", alignItems: "stretch" } },
              h("span", { style: { fontSize: "11px", color: T.inkSoft } }, "¿Cómo queda?"),
              h("button", { type: "button", "data-ventas-veh-quitar-a": "interes", onClick: () => { setQuitando(false); onQuitarEleccion("interes"); }, style: { ...btn(T), padding: "1px 8px", fontSize: "12px" } }, "En estudio"),
              h("button", { type: "button", "data-ventas-veh-quitar-a": "descartado", onClick: () => { setQuitando(false); onQuitarEleccion("descartado"); }, style: { ...btn(T), padding: "1px 8px", fontSize: "12px" } }, "Descartado"),
              h("button", { type: "button", onClick: () => setQuitando(false), style: { ...btn(T), padding: "1px 8px", fontSize: "12px", color: T.inkSoft } }, "Cancelar")) : null,
            onElegir && est !== "elegido" && !c.compromete && !fueraVenta(no) ? h("button", { type: "button", "data-ventas-veh-elegir": no, onClick: () => onElegir(no), style: { ...btn(T), padding: "1px 8px", fontSize: "12px" } }, "Elegir") : null,
            onEstado && est === "interes" ? h("button", { type: "button", "data-ventas-veh-descartar": no, onClick: () => onEstado(no, "descartado"), style: { ...btn(T), padding: "1px 8px", fontSize: "12px" } }, "Descartar") : null,
            onEstado && est === "descartado" ? h("button", { type: "button", onClick: () => onEstado(no, "interes"), style: { ...btn(T), padding: "1px 8px", fontSize: "12px" } }, "Recuperar") : null,
            onQuitar ? h("button", { type: "button", "aria-label": "Quitar", title: "Quitar (aún no está guardado)", onClick: () => onQuitar(no), style: { ...btn(T), padding: "1px 8px", fontSize: "12px" } }, "✕") : null) : null);
      }),
      !disabled ? (buscar
        ? h("div", { "data-ventas-buscador": "1", style: { border: `1px solid ${T.border}`, borderRadius: "10px", padding: "8px", display: "flex", flexDirection: "column", gap: "6px", background: T.bgAlt } },
          h("div", { style: { display: "flex", gap: "6px", alignItems: "center" } },
            h("div", { style: { flex: 1 } }, h(Txt, { T, value: texto, onChange: setTexto, placeholder: "Código, bastidor, matrícula…" })),
            h("button", { type: "button", onClick: () => { setFil({}); setTexto(""); setPres({ cifra: "", modo: "hasta" }); }, style: { ...btn(T), padding: "5px 10px" } }, "Limpiar"),
            h("button", { type: "button", onClick: () => setBuscar(false), style: { ...btn(T), padding: "5px 10px" } }, "Cerrar")),
          h("div", { "data-ventas-filtro-presupuesto": "1", style: { display: "flex", flexWrap: "wrap", gap: "6px", alignItems: "center" } },
            h("span", { style: { fontSize: "11px", fontWeight: 700, color: T.inkSoft, width: "86px", textTransform: "uppercase" } }, "Presupuesto"),
            h("div", { style: { width: "130px" } }, h(Txt, { T, type: "number", value: pres.cifra, onChange: (v) => setPres({ ...pres, cifra: v }), placeholder: "€ IVA incl." })),
            [["hasta", "Hasta"], ["desde", "Desde"], ["alrededor", "Alrededor (± " + String(Math.round(pctAl * 1000) / 10).replace(".", ",") + " %)"]].map(([k, l]) => chip(pres.modo === k, l, () => setPres({ ...pres, modo: k }), k)),
            h("span", { style: { fontSize: "11px", color: T.inkFaint } }, "PVP con IVA, sin IEDMT; alquiler: precio de este mes")),
          lista == null ? h("div", { style: { fontSize: "12px", color: T.inkSoft } }, "Cargando vehículos…") :
            FACETAS.map(([k, l, f]) => {
              const cuenta = {}; for (const p of base.filter((x) => pasa(x, k))) { const v = f(p); if (v) cuenta[v] = (cuenta[v] || 0) + 1; }
              const vals = Object.keys(cuenta).sort((a, b) => a.localeCompare(b, "es"));
              if (!vals.length) return null;
              return h("div", { key: k, style: { display: "flex", flexWrap: "wrap", gap: "4px", alignItems: "center" } },
                h("span", { style: { fontSize: "11px", fontWeight: 700, color: T.inkSoft, width: "86px", textTransform: "uppercase" } }, l),
                vals.map((v) => chip(fil[k] === v, v + " (" + cuenta[v] + ")", () => setFil({ ...fil, [k]: fil[k] === v ? null : v }), v)));
            }),
          h("div", { style: { maxHeight: "220px", overflowY: "auto", background: T.surface, borderRadius: "8px" } },
            res.slice(0, 60).map((p) => { const c = cruceVeh(ctx, p.no, opId);
              return h("div", { key: p.no, "data-ventas-buscador-fila": p.no, style: { display: "flex", alignItems: "center", gap: "8px", padding: "4px 8px", borderTop: `1px solid ${T.border}`, fontSize: "12.5px" } },
                h("div", { style: { flex: 1, minWidth: 0 } }, h("b", null, textoVeh(p)), h("span", { style: { color: T.inkSoft } }, " · " + [p.carroceria, p.distribucion, p.chasis].filter(Boolean).join(" · ")),
                  c.compromete ? h("span", { style: { color: CH.rojo.fg, fontWeight: 700 } }, " · comprometido en " + numOp(c.compromete.numero)) : c.abiertas.length ? h("span", { style: { color: T.warn } }, " · en " + c.abiertas.length + " oportunidad(es)") : null),
                h("button", { type: "button", "data-ventas-buscador-add": p.no, onClick: () => onAdd(p.no), style: { ...btn(T), padding: "1px 8px", fontSize: "12px" } }, "+ Añadir"));
            }),
            res.length > 60 ? h("div", { style: { padding: "4px 8px", fontSize: "12px", color: T.inkSoft } }, res.length + " vehículos: afina con los filtros.") : null,
            lista && !res.length ? h("div", { style: { padding: "6px 8px", fontSize: "12px", color: T.inkFaint } }, "Ningún vehículo con estos filtros.") : null))
        : h("button", { type: "button", "data-ventas-buscar-veh": "1", onClick: () => setBuscar(true), style: { ...btn(T), alignSelf: "flex-start", padding: "5px 10px" } }, "+ Filtro sobre vehículos")) : null,
      !items.length && disabled ? h("div", { style: { fontSize: "12.5px", color: T.inkFaint } }, "Sin vehículos concretos.") : null);
  }
  // Bloque de la agenda
  // ----- Vehículos dados de alta a mano (Jose 13/12/2026) -----
  // Gestión de venta (no están en BC ni en HQ) y cualquier vehículo concreto que no llegue de BC o HQ. Código MAN-0001…
  // Los dan de alta todos; editan quien lo dio de alta, admin y gestores. Nunca se borran: baja con motivo.
  const esManual = (no) => /^MAN-/.test(String(no || ""));
  const puedeEditarManual = (ctx, m) => !!m && (ctx.rol === "admin" || ctx.gestor || (ctx.rol === "comercial" && m.created_by === ctx.yo));
  const CAMPOS_MANUAL = ["tipo", "marca", "modelo", "carroceria", "distribucion", "chasis", "bastidor", "matricula", "codigo_ac", "kilometros", "fecha_matriculacion", "ubicacion", "precio_venta", "temporada", "fecha_entrada", "propietario_ficha_id", "nota", "liquidacion"];

  // Propietario (Gestión de venta): una ficha del CRM; si no existe (puede no haber sido nunca cliente), se crea aquí.
  function PropietarioSel({ ctx, value, onChange }) {
    const { T } = ctx;
    const [actual, setActual] = useState(null);
    const [txt, setTxt] = useState("");
    const [res, setRes] = useState([]);
    const [nueva, setNueva] = useState(null); // { nombre, telefono, email }
    const [err, setErr] = useState("");
    useEffect(() => { (async () => { setActual(value ? await q(sb().from("ventas_ficha").select("id,nombre,telefono,email,bc_no").eq("id", value).maybeSingle()) : null); })(); }, [value]);
    useEffect(() => {
      const t = txt.trim(); if (t.length < 3) { setRes([]); return; }
      const id = setTimeout(async () => {
        try { const d = t.replace(/\D/g, ""); setRes(await q(sb().from("ventas_ficha").select("id,nombre,telefono,email,bc_no").or("nombre.ilike.%" + t.replace(/[,()%]/g, " ") + "%" + (d.length >= 6 ? ",tels.ilike.%" + d + "%" : "")).limit(8))); } catch (e) { setRes([]); }
      }, 300);
      return () => clearTimeout(id);
    }, [txt]);
    async function crear() {
      setErr("");
      if (!nueva || !nueva.nombre.trim()) return setErr("Falta el nombre del propietario.");
      try {
        const r = await q(sb().from("ventas_ficha").insert({ nombre: nueva.nombre.trim(), telefono: nueva.telefono.trim() || null, email: nueva.email.trim() || null }).select("id").single());
        setNueva(null); setTxt(""); onChange(r.id);
      } catch (e) { setErr(errTxt(e)); }
    }
    if (actual) return h("div", { "data-ventas-propietario": actual.id, style: { display: "flex", gap: "8px", alignItems: "center", padding: "8px 10px", border: `1px solid ${T.border}`, borderRadius: "9px", fontSize: "13px" } },
      h("div", { style: { flex: 1 } }, h("b", null, actual.nombre || "(sin nombre)"), " ", h("span", { style: { color: T.inkSoft } }, [actual.telefono, actual.email, actual.bc_no ? "BC " + actual.bc_no : null].filter(Boolean).join(" · "))),
      h("button", { type: "button", onClick: () => onChange(null), style: { ...btn(T), padding: "2px 8px", fontSize: "12px" } }, "Cambiar"));
    return h("div", { style: { display: "flex", flexDirection: "column", gap: "6px" } },
      nueva ? h("div", { "data-ventas-propietario-nuevo": "1", style: { border: `1px solid ${T.border}`, borderRadius: "9px", padding: "8px", display: "flex", flexDirection: "column", gap: "6px" } },
        h("div", { style: { fontSize: "12px", color: T.inkSoft } }, "Ficha nueva del propietario (no hace falta que sea cliente de BC)."),
        h(Grid, { min: 150 },
          h(Field, { T, label: "Nombre", req: true }, h(Txt, { T, value: nueva.nombre, onChange: (v) => setNueva({ ...nueva, nombre: v }) })),
          h(Field, { T, label: "Teléfono" }, h(Txt, { T, type: "tel", value: nueva.telefono, onChange: (v) => setNueva({ ...nueva, telefono: v }) })),
          h(Field, { T, label: "Correo" }, h(Txt, { T, type: "email", value: nueva.email, onChange: (v) => setNueva({ ...nueva, email: v }) }))),
        err ? h(Aviso, { T, tipo: "error" }, err) : null,
        h("div", { style: { display: "flex", gap: "6px" } }, h("button", { type: "button", "data-ventas-propietario-crear": "1", onClick: crear, style: btn(T, "p") }, "Crear ficha"), h("button", { type: "button", onClick: () => setNueva(null), style: btn(T) }, "Cancelar")))
        : h(React.Fragment, null,
          h("div", { style: { display: "flex", gap: "6px" } },
            h("div", { style: { flex: 1 } }, h(Txt, { T, value: txt, onChange: setTxt, placeholder: "Buscar ficha: nombre o teléfono…" })),
            h("button", { type: "button", "data-ventas-propietario-nueva": "1", onClick: () => setNueva({ nombre: txt.replace(/[0-9+]/g, "").trim(), telefono: txt.replace(/[^0-9+]/g, ""), email: "" }), style: btn(T) }, "+ Ficha nueva")),
          res.map((f) => h("button", { type: "button", key: f.id, onClick: () => { setTxt(""); onChange(f.id); }, style: { ...btn(T), textAlign: "left", fontWeight: 500 } }, h("b", null, f.nombre || "(sin nombre)"), " · " + [f.telefono, f.email, f.bc_no ? "BC " + f.bc_no : null].filter(Boolean).join(" · ")))));
  }

  function VehiculoManualForm({ ctx, inicial, onClose, onGuardado }) {
    const { T, cat } = ctx;
    const [f, setF] = useState(() => Object.fromEntries(CAMPOS_MANUAL.map((k) => [k, inicial && inicial[k] != null ? String(inicial[k]) : k === "fecha_entrada" ? hoyISO() : ""])));
    const [err, setErr] = useState("");
    const [guardando, setGuardando] = useState(false);
    const set = (k) => (v) => setF((x) => ({ ...x, [k]: v == null ? "" : v }));
    const borIni = useRef(null); if (borIni.current == null) borIni.current = JSON.stringify(f);
    const bor = useBorrador("veh:" + ctx.yo + ":" + (inicial ? inicial.no : "nuevo"), f, JSON.stringify(f) !== borIni.current, (v) => setF((x) => ({ ...x, ...v })));
    const esGdV = /^gesti/i.test(norm(f.tipo));
    const lista = (l) => (cat.porLista[l] || []).filter((c) => c.activo).map((c) => c.nombre);
    const marcaCat = (cat.porLista.marca || []).find((c) => norm(c.nombre) === norm(f.marca));
    const modelos = cat.modelos.filter((m) => m.activo && !m.fusionado_en && (!marcaCat || m.marca_id === marcaCat.id)).map((m) => m.nombre);
    const dl = (id, vals) => h("datalist", { id }, [...new Set(vals)].map((v) => h("option", { key: v, value: v })));
    async function guardar() {
      setErr("");
      if (!f.tipo || !f.marca.trim() || !f.modelo.trim()) return setErr("Faltan el tipo, la marca o el modelo.");
      if (!f.bastidor.trim() && !f.matricula.trim()) return setErr("Indica el bastidor o la matrícula (sirven para no duplicarlo).");
      if (esGdV && !f.propietario_ficha_id) return setErr("Gestión de venta: indica el propietario.");
      const datos = Object.fromEntries(CAMPOS_MANUAL.map((k) => [k, f[k] === "" ? null : ["kilometros", "precio_venta", "liquidacion"].includes(k) ? Number(String(f[k]).replace(",", ".")) : f[k]]));
      if (!esGdV) { datos.propietario_ficha_id = null; delete datos.liquidacion; }   // script 83: liquidación solo en gestión de venta
      setGuardando(true);
      try {
        const r = inicial
          ? await q(sb().from("ventas_vehiculo_manual").update(datos).eq("no", inicial.no).select("no"))
          : await q(sb().from("ventas_vehiculo_manual").insert(datos).select("no"));
        if (!r || !r.length) throw new Error("No tienes permiso para editar este vehículo (solo quien lo dio de alta, un administrador o un gestor).");
        bor.fin(); await ctx.recargarStock(); onGuardado && onGuardado(r[0].no);
      } catch (e) { setErr(errTxt(e)); }
      setGuardando(false);
    }
    return h(Modal, { T, titulo: inicial ? "Editar vehículo " + inicial.no : "Vehículo a mano", onClose, ancho: 760, fijo: true },
      h("div", { "data-ventas-veh-manual-form": "1", style: { display: "flex", flexDirection: "column", gap: "12px" } },
        h(AvisoBorrador, { T, b: bor }),
        !inicial ? h("div", { style: { fontSize: "12.5px", color: T.inkSoft } }, "Para los de Gestión de venta y para cualquier vehículo que no llegue de BC o HQ. Se le da un código MAN-…; si después llega de BC, un administrador lo pasa a BC con sus oportunidades.") : null,
        dl("vm-marca", lista("marca")), dl("vm-modelo", modelos), dl("vm-carroceria", lista("carroceria")), dl("vm-distribucion", lista("distribucion")),
        h(Grid, { min: 170 },
          h(Field, { T, label: "Tipo", req: true }, h(Sel, { T, value: f.tipo, onChange: set("tipo"), vacioTxt: "Elige…", options: lista("estado_vehiculo").map((n) => [n, n]) })),
          h(Field, { T, label: "Marca", req: true }, h("input", { list: "vm-marca", value: f.marca, onChange: (e) => set("marca")(e.target.value), style: inp(T) })),
          h(Field, { T, label: "Modelo", req: true }, h("input", { list: "vm-modelo", value: f.modelo, onChange: (e) => set("modelo")(e.target.value), style: inp(T) })),
          h(Field, { T, label: "Carrocería" }, h("input", { list: "vm-carroceria", value: f.carroceria, onChange: (e) => set("carroceria")(e.target.value), style: inp(T) })),
          h(Field, { T, label: "Distribución" }, h("input", { list: "vm-distribucion", value: f.distribucion, onChange: (e) => set("distribucion")(e.target.value), style: inp(T) })),
          h(Field, { T, label: "Chasis (base, CV, cambio)" }, h(Txt, { T, value: f.chasis, onChange: set("chasis"), placeholder: "FIAT 140 CV" })),
          h(Field, { T, label: "Bastidor" }, h("span", { "data-ventas-vm-bastidor": "1" }, h(Txt, { T, value: f.bastidor, onChange: set("bastidor") }))),
          h(Field, { T, label: "Matrícula" }, h(Txt, { T, value: f.matricula, onChange: set("matricula") })),
          h(Field, { T, label: "Código AC (alquiler)" }, h(Txt, { T, value: f.codigo_ac, onChange: set("codigo_ac") })),
          h(Field, { T, label: "Kilómetros" }, h(Txt, { T, type: "number", dec: 0, value: f.kilometros, onChange: set("kilometros") })),
          h(Field, { T, label: "1.ª matriculación" }, h(Txt, { T, type: "date", value: f.fecha_matriculacion, onChange: set("fecha_matriculacion") })),
          h(Field, { T, label: "Ubicación" }, h(Txt, { T, value: f.ubicacion, onChange: set("ubicacion") })),
          h(Field, { T, label: esGdV ? "Precio de venta (€, sin IVA: es el precio final)" : "Precio de venta (€)" }, h(Txt, { T, type: "number", value: f.precio_venta, onChange: set("precio_venta") })),
          // Jose 25/12/2026 (script 83): en gestión de venta, lo que hay que liquidar al propietario
          esGdV ? h(Field, { T, label: "Precio propietario (€, sin IVA)" }, h("span", { "data-ventas-vm-liquidacion": "1" }, h(Txt, { T, type: "number", value: f.liquidacion, onChange: set("liquidacion") }))) : null,
          h(Field, { T, label: "Temporada" }, h(Txt, { T, value: f.temporada, onChange: set("temporada") })),
          h(Field, { T, label: "Entrada en stock" }, h(Txt, { T, type: "date", value: f.fecha_entrada, onChange: set("fecha_entrada") }))),
        esGdV ? h("div", null, h(Lbl, { T }, "Propietario (Gestión de venta)", h("span", { style: { color: T.danger } }, " *")), h(PropietarioSel, { ctx, value: f.propietario_ficha_id || null, onChange: set("propietario_ficha_id") })) : null,
        h(Field, { T, label: "Nota" }, h(Txt, { T, rows: 2, value: f.nota, onChange: set("nota") })),
        h("div", { style: { fontSize: "12px", color: T.inkFaint } }, "Bastidor o matrícula obligatorio: si ya existe en BC, HQ u otro vehículo a mano, no deja grabarlo."),
        err ? h(Aviso, { T, tipo: "error" }, err) : null,
        h("div", { style: { display: "flex", justifyContent: "flex-end", gap: "8px" } },
          h("button", { type: "button", onClick: onClose, style: btn(T) }, "Cancelar"),
          h("button", { type: "button", "data-ventas-vm-guardar": "1", disabled: guardando, onClick: guardar, style: btn(T, "p") }, guardando ? "Guardando…" : inicial ? "Guardar cambios" : "Dar de alta"))));
  }

  // Manuales que ya han llegado de BC: un admin o gestor los pasa a BC (oportunidades, intereses y ofertas)
  function ManualesCoinciden({ ctx }) {
    const { T } = ctx;
    const [lista, setLista] = useState([]);
    const [conf, setConf] = useState(null);
    const [err, setErr] = useState(""); const [ok, setOk] = useState("");
    async function cargar() { try { setLista(await q(sb().from("ventas_vehiculo_manual_coincide").select("*"))); } catch (e) { setLista([]); } }
    useEffect(() => { cargar(); }, [ctx.st]);
    if (!lista.length) return null;
    const puede = ctx.rol === "admin" || ctx.gestor;
    async function pasar(r) {
      setErr(""); setOk("");
      try { const n = await q(sb().rpc("ventas_vehiculo_pasar_a_bc", { p_manual: r.no, p_bc: r.bc_no })); setConf(null); setOk(r.no + " pasado a BC " + r.bc_no + " (" + n + " oportunidades)."); await ctx.recargarStock(); await ctx.recargar(); await cargar(); }
      catch (e) { setErr(errTxt(e)); }
    }
    return h("section", { "data-ventas-manual-coincide": "1", style: { ...caja(T), border: `1px solid ${CH.ambar.bd}`, background: CH.ambar.bg } },
      h(Titulo, { T }, "Vehículos a mano que ya han llegado de BC (" + lista.length + ")"),
      h("div", { style: { fontSize: "12px", color: T.inkSoft, marginBottom: "6px" } }, "Mismo bastidor, matrícula o código AC. Al pasarlo a BC, sus oportunidades, intereses y ofertas pasan al vehículo de BC y el de alta manual sale del stock (no se borra)."),
      err ? h(Aviso, { T, tipo: "error" }, err) : null, ok ? h(Aviso, { T }, ok) : null,
      lista.map((r) => h("div", { key: r.no + r.bc_no, "data-ventas-coincide": r.no, style: { display: "flex", gap: "8px", alignItems: "center", flexWrap: "wrap", padding: "6px 0", borderTop: `1px solid ${CH.ambar.bd}`, fontSize: "12.5px" } },
        h("div", { style: { flex: 1, minWidth: "260px" } }, h("b", null, r.no), " " + r.marca + " " + r.modelo + "  →  ", h("b", null, "BC " + r.bc_no), " " + [r.bc_marca, r.bc_modelo].filter(Boolean).join(" ") + " · coincide por " + r.coincide_por),
        !puede ? h("span", { style: { color: T.inkFaint } }, "Lo pasa un administrador")
          : conf === r.no ? h(React.Fragment, null, h("button", { type: "button", "data-ventas-pasar-ok": r.no, onClick: () => pasar(r), style: btn(T, "p") }, "Confirmar"), h("button", { type: "button", onClick: () => setConf(null), style: btn(T) }, "No"))
          : h("button", { type: "button", "data-ventas-pasar": r.no, onClick: () => setConf(r.no), style: btn(T) }, "Pasar a BC"))));
  }

  // Precio de venta de los de ALQUILER y comisiones (Jose 19/12/2026, script 43): TODO el cálculo está en la base de
  // datos (ventas_cuadro_alquiler, ventas_precio_lista_alquiler, ventas_comision_simular). Aquí solo se pide y se pinta.
  //   referencia = PVP BC sin IVA × 1,112 × (1 − 1 % × mes natural desde la entrada en HQ), una sola curva
  //   S = IEDMT de referencia = 11,2 % × mín(compra original, referencia); particular: 40 % de S al cumplir 2 años,
  //   +10 %/mes hasta el 100 % en el mes 30; comprador exento: 90 % de S (100 % en el 30). Parámetros: ventas_parametro.
  // Precio de lista (Stock y «Traer precio») = el del mes ACTUAL para particular.
  const IVA = 0.21;
  const esAlquiler = (x) => String((x && x.tipo) || "").toLowerCase() === "alquiler";
  const NOTA_PVP = "PVP sin IEDMT, transporte ni extras";
  const TIPO_COMPRADOR = { particular: "Particular", exento: "Comprador exento" };
  const mesCorto = (iso) => (iso ? new Date(String(iso).slice(0, 10) + "T12:00:00").toLocaleDateString("es-ES", { month: "short", year: "2-digit" }) : "");
  const mesISOhoy = () => hoyISO().slice(0, 8) + "01";
  // REBU (Jose 21/12/2026): ocasión comprada a un particular. El IVA solo grava el margen (precio − compra) y va
  // incluido en el precio; el PVP de BC de un REBU ya es el precio final. rb = fila de ventas_vehiculo_rebu (script 55).
  const esRebu = (rb) => !!(rb && rb.rebu && rb.compra != null);
  function desgloseIva(rb, conIva) {
    if (conIva == null || conIva === "" || !isFinite(Number(conIva))) return null;
    const p = Number(conIva);
    if (!esRebu(rb)) { const sin = r2(p / (1 + IVA)); return { rebu: false, precio_con_iva: p, precio_sin_iva: sin, iva: r2(p - sin) }; }
    const c = Number(rb.compra), mg = Math.max(p - c, 0), sin = r2(Math.min(p, c) + mg / (1 + IVA));
    return { rebu: true, compra: c, precio_con_iva: p, margen_con_iva: r2(mg), margen_sin_iva: r2(mg / (1 + IVA)), iva: r2(p - sin), precio_sin_iva: sin };
  }
  const REBU_ORIGEN = { bc: "régimen de IVA de la factura de compra en BC", compra_sin_iva: "factura de compra sin IVA (particular)", manual: "puesto a mano" };
  function precioLista(x) {
    if (!x || x.precio_venta == null || !Number(x.precio_venta)) return null;
    if (esAlquiler(x)) return x.alq ? { precio: Number(x.alq.total), txt: "particular, mes " + x.alq.n + " (" + mesCorto(mesISOhoy()) + ")", iedmt: Number(x.alq.iedmt_efectivo), mes: mesISOhoy(), n: x.alq.n } : null;
    // Jose 25/12/2026: en gestión de venta el vehículo no lleva IVA (su precio es el final)
    if (/gesti/i.test(String(x.tipo || ""))) return { precio: Number(x.precio_venta), txt: "precio de venta, sin IVA (gestión de venta)", etq: "Precio (sin IVA)", sinIva: true };
    if (esRebu(x.rebu)) return { precio: Number(x.precio_venta), txt: "PVP de BC, ya es el precio final (REBU: IVA solo del margen; " + NOTA_PVP + ")", etq: "PVP (REBU)", rebu: true };
    return { precio: Number(x.precio_venta) * (1 + IVA), txt: "PVP + IVA (" + NOTA_PVP + ")", etq: "PVP + IVA" };
  }
  // Etiqueta del momento de venta de un alquiler (Stock y cuadro): objetivo 24, salida prioritaria 28-29, límite 30
  function chipMesAlquiler(n, par) {
    if (n == null) return null;
    const obj = Number((par && par.mes_objetivo) || 24), max = Number((par && par.mes_maximo) || 30);
    if (n > max) return h(Chip, { c: "rojo" }, "Excedido (mes " + n + ")");
    if (n === max) return h(Chip, { c: "rojo" }, "Liquidar (mes " + n + ")");
    if (n >= max - 2) return h(Chip, { c: "ambar" }, "Salida prioritaria (mes " + n + ")");
    if (n >= obj) return h(Chip, { c: "verde" }, "Objetivo alcanzado (mes " + n + ")");
    return h("span", { style: { fontSize: "11px", color: "#6B7280" } }, "mes " + n + " · faltan " + (obj - n) + " para el " + obj);
  }

  // Cuadro de precios de un vehículo de alquiler (Jose 19/12/2026): del mes 0 al 30 (o al actual + 3), con scroll al
  // mes actual. Vista Particular / Comprador exento / Comparativa; resumida por defecto y «Ver detalle fiscal».
  // Resaltados: cumplimiento fiscal, mes 24 (objetivo), 25-27, 28-29 (salida prioritaria), 30 (límite) y mes actual.
  // Con onUsarPrecio (abierto desde una oportunidad), cada columna tiene «Usar».
  function CuadroAlquiler({ ctx, no, tipo, onTipo, onUsarPrecio, opId }) {
    const { T } = ctx;
    const [d, setD] = useState(null);
    const [err, setErr] = useState("");
    const [vistaLocal, setVistaLocal] = useState(tipo === "exento" ? "exento" : "particular");
    const [detalle, setDetalle] = useState(() => lsGet("cuadro_detalle", false));
    useEffect(() => lsSet("cuadro_detalle", detalle), [detalle]);
    // Script 73 (tanda 3): desde una oportunidad, la comisión de cada mes es la de la ficha (si se factura ese mes)
    useEffect(() => { setD(null);
      const sinOp = () => q(sb().rpc("ventas_cuadro_alquiler", { p_no: no }));
      (opId ? q(sb().rpc("ventas_cuadro_alquiler_op", { p_no: no, p_op: opId })).catch((e) => (/ventas_cuadro_alquiler_op|function|schema cache/i.test(errTxt(e)) ? sinOp() : Promise.reject(e))) : sinOp())
        .then(setD).catch((e) => setErr(errTxt(e))); }, [no, opId]);
    // El scroll se coloca en el mes actual al abrir y al cambiar de vista
    const scRef = React.useRef(null);
    useEffect(() => { const el = scRef.current; if (!el) return; const sp = el.querySelector("[data-ventas-mes-actual]"), td = sp && sp.closest("td"); if (td) el.scrollLeft = Math.max(0, td.offsetLeft - el.clientWidth / 2); }, [d, vistaLocal, detalle]);
    const vista = vistaLocal;
    const cambiarVista = (v) => { setVistaLocal(v); if (onTipo && v !== "comparativa") onTipo(v); };
    if (err) return h(Aviso, { T, tipo: "error" }, "No se pudo calcular el cuadro: " + err + " (¿está ejecutado el script 43?)");
    if (!d) return h("div", { style: { fontSize: "12.5px", color: T.inkSoft } }, "Calculando precios…");
    if (!d.ok) return h("div", { style: { fontSize: "12.5px", color: CH.rojo.fg } }, d.error || "No se puede calcular el precio.");
    const par = d.param || {}, v = d.vehiculo || {}, meses = d.meses || [];
    const obj = Number(par.mes_objetivo || 24), max = Number(par.mes_maximo || 30);
    const mesFiscal = d.fin_fiscal ? String(d.fin_fiscal).slice(0, 8) + "01" : null;
    const p0 = meses[0] && meses[0].particular;
    const fondo = (n, mes) => n === obj ? "#FCE6CC" : n > obj && n < max - 2 ? "#FFF6DB" : n >= max - 2 && n < max ? "#FDECEC" : n >= max ? "#F9D6D6" : "transparent";
    const celda = (m, cont, extra) => {
      const r = m.particular; const actual = r.n === d.mes_actual;
      return h("td", { style: { padding: "4px 6px", textAlign: "right", whiteSpace: "nowrap", background: fondo(r.n), borderBottom: `1px solid ${T.border}`,
        ...(actual ? { borderLeft: `2px dashed ${T.borderHi}`, borderRight: `2px dashed ${T.borderHi}` } : {}), ...(extra || {}) } }, cont);
    };
    const cab = (t, sub) => h("td", { style: { color: sub ? T.inkFaint : T.inkSoft, padding: "4px 6px", position: "sticky", left: 0, background: R.card, zIndex: 1, whiteSpace: "nowrap", borderRight: `1px solid ${T.border}`, borderBottom: `1px solid ${T.border}`, fontSize: sub ? "11.5px" : "12.5px", paddingLeft: sub ? "14px" : "6px" } }, t);
    const pct = (x) => (x == null ? "—" : Math.round(Number(x) * 1000) / 10 + " %");
    const marca = (m) => {
      const r = m.particular, t = [];
      if (r.n === d.mes_actual) t.push("actual");
      if (mesFiscal && r.mes === mesFiscal) t.push("2 años " + fFecha(d.fin_fiscal));
      if (r.n === obj) t.push("objetivo"); else if (r.n === max) t.push("límite"); else if (r.n >= max - 2 && r.n < max) t.push("salida prioritaria");
      return t.join(" · ");
    };
    const fila = (titulo, f, opts) => h("tr", null, cab(titulo, opts && opts.sub), ...meses.map((m) => celda(m, f(m), opts && opts.estilo ? opts.estilo(m) : null)));
    const usar = (m, t) => {
      const r = m[t];
      if (!onUsarPrecio || r.total == null) return null;
      const txt = TIPO_COMPRADOR[t].toLowerCase() + ", " + mesCorto(r.mes) + " (mes " + r.n + ")";
      return h("button", { type: "button", "data-ventas-veh-usar": t + "-" + r.n, onClick: () => onUsarPrecio(r2(Number(r.total)), txt, { iedmt: Number(r.iedmt_efectivo), mes: r.mes, tipo: t, detalle: r }),
        style: { ...btn(T), padding: "1px 8px", fontSize: "11.5px" } }, "Usar");
    };
    const filasTipo = (t, pref) => {
      const P = (s) => (pref ? pref + " · " : "") + s;
      const res = [
        fila(P("IEDMT que paga Liberty"), (m) => eur(m[t].iedmt_efectivo), { estilo: () => ({ color: T.inkSoft }) }),
        fila(P("Descuento"), (m) => Number(m[t].descuento) ? "−" + eur(m[t].descuento) + " (" + pct(m[t].pct_descuento) + ")" : "—", { estilo: () => ({ color: T.inkSoft }) }),
        fila(P("Precio sin IVA"), (m) => eur(m[t].precio_sin_iva)),
        fila(P("IVA " + pct(par.iva)), (m) => eur(m[t].iva), { estilo: () => ({ color: T.inkSoft }) }),
        fila(P("Total, IVA incl."), (m) => h("b", null, eurT(m[t].total))),
        fila(P("Neto Liberty"), (m) => eur(m[t].neto), { estilo: () => ({ color: T.inkSoft }) }),
        // Comisión estimada del comercial si vende ese mes al precio del cuadro (A + B, sin mejora ni extra; script 43)
        ...(ctx.verCom && meses.length && meses[0][t].comision !== undefined ? [fila(P(d.comision_ficha ? "Comisión" : "Comisión comercial estimada"), (m) => m[t].comision == null ? "—" : h("span", { style: { color: MARCA.principal, fontWeight: 700 } }, eur(m[t].comision)))] : []),
      ];
      if (detalle) res.push(fila(P("Neto − compra original"), (m) => m[t].dif_compra == null ? "—" : eur(m[t].dif_compra), { sub: true, estilo: () => ({ color: T.inkFaint }) }));
      if (onUsarPrecio) res.push(fila(pref ? "Usar " + pref.toLowerCase() : "", (m) => usar(m, t)));
      return res;
    };
    const comunes = [
      fila("Mes", (m) => h("span", { "data-ventas-mes-actual": m.particular.n === d.mes_actual ? "1" : null }, mesCorto(m.particular.mes),
        h("div", { style: { fontSize: "11px", color: m.particular.n === obj ? MARCA.principal : T.inkFaint } }, "mes " + m.particular.n),
        h("div", { style: { fontSize: "10.5px", color: T.inkSoft, minHeight: "13px" } }, marca(m))), { estilo: () => ({ color: T.inkSoft, verticalAlign: "top" }) }),
      fila("Depreciación", (m) => "−" + pct(m.particular.depreciacion), { estilo: () => ({ color: T.inkSoft }) }),
      ...(detalle ? [
        fila("Precio de referencia", (m) => eur(m.particular.referencia), { sub: true }),
        fila("IEDMT sobre compra", (m) => m.particular.iedmt_sobre_compra == null ? "—" : eur(m.particular.iedmt_sobre_compra), { sub: true, estilo: () => ({ color: T.inkFaint }) }),
        fila("IEDMT sobre venta", (m) => eur(m.particular.iedmt_sobre_venta), { sub: true, estilo: () => ({ color: T.inkFaint }) }),
        fila("IEDMT de referencia (S)", (m) => eur(m.particular.iedmt_referencia), { sub: true }),
        fila("Alternativa", (m) => m.particular.alternativa === "compra" ? "renuncia (compra)" : "valor de venta", { sub: true, estilo: () => ({ color: T.inkFaint }) }),
      ] : []),
    ];
    const boton = (k, txt) => h("button", { type: "button", "data-ventas-cuadro-vista": k, onClick: () => cambiarVista(k), style: { ...btn(T, vista === k ? "p" : undefined), padding: "2px 10px", fontSize: "12px" } }, txt);
    const quedan = (n) => (d.mes_actual >= n ? "alcanzado" : n - d.mes_actual === 1 ? "falta 1 mes" : "faltan " + (n - d.mes_actual) + " meses");
    return h("div", { "data-ventas-veh-depreciacion": no, style: { border: `1px solid ${T.border}`, borderRadius: "10px", padding: "8px 10px" } },
      h("div", { style: { display: "flex", gap: "8px", alignItems: "center", flexWrap: "wrap", marginBottom: "6px" } },
        h("div", { style: { fontSize: "11px", fontWeight: 800, color: T.inkSoft, textTransform: "uppercase" } }, "Precio de venta de alquiler"),
        chipMesAlquiler(d.mes_actual, par),
        h("span", { style: { flex: 1 } }),
        boton("particular", "Particular"), boton("exento", "Comprador exento"), boton("comparativa", "Comparativa"),
        h("button", { type: "button", "data-ventas-cuadro-detalle": "1", onClick: () => setDetalle(!detalle), style: { ...btn(T), padding: "2px 10px", fontSize: "12px" } }, detalle ? "Ocultar detalle fiscal" : "Ver detalle fiscal")),
      h("div", { style: { fontSize: "12px", color: T.inkSoft, marginBottom: "6px", lineHeight: 1.5 } },
        "Referencia al inicio (" + v.origen_entrada + ", " + fFecha(v.entrada) + "): PVP BC sin IVA " + eur(v.pvp) + " × (1 + IEDMT " + pct(Number(par.iedmt_tipo) * (1 - Number(par.iedmt_reduccion))) + ") = ",
        h("b", { style: { color: T.ink } }, eur(p0 && p0.referencia)), " · −" + pct(par.depreciacion_mes) + " por mes natural. ",
        "2 años de la 1.ª matriculación (" + fFecha(v.matriculacion) + "): " + fFecha(d.fin_fiscal) + ". ",
        "Mes " + obj + ": " + quedan(obj) + " · mes " + max + ": " + quedan(max) + ". ",
        v.compra != null ? "Compra original " + (v.compra_factura || "") + (v.compra_producto && v.compra_producto !== no ? " (" + v.compra_producto + ")" : "") + ": " + eur(v.compra) + "."
          : h("span", { style: { color: CH.rojo.fg } }, "Sin factura de compra original en BC: el IEDMT se calcula solo sobre el precio.")),
      h("div", { style: { fontSize: "11.5px", color: T.inkFaint, marginBottom: "6px" } },
        "S = IEDMT de referencia (lo que pagaría Liberty vendiendo a un particular antes de los 2 años). Particular: " + pct(par.particular_pct_inicial) + " de S al cumplir 2 años, hasta " + pct(par.particular_pct_final) + " en el mes " + par.particular_mes_fin +
        ". Comprador exento: " + pct(par.exento_pct) + " de S (" + pct(par.particular_pct_final) + " en el mes " + par.particular_mes_fin + "). Desde los 2 años, el descuento es comercial. La exención del comprador la confirma un gestor."),
      h("div", { ref: scRef, "data-ventas-cuadro-scroll": no, style: { overflowX: "auto" } }, h("table", { style: { borderCollapse: "collapse", fontSize: "12.5px" } },
        h("tbody", null, ...comunes,
          ...(vista === "comparativa" ? [...filasTipo("particular", "Particular"), ...filasTipo("exento", "Exento")] : filasTipo(vista))))));
  }

  // Precio objetivo de la oportunidad (alquiler, Jose 19/12/2026): lo fija la base de datos al pasar a Compromiso con el
  // precio del mes del compromiso para su tipo de comprador. Solo un gestor o admin lo cambia, con motivo (historial).
  // Incentivo extraordinario: solo Dirección (gerente, responsable del CRM, admin), con motivo.
  function PrecioObjetivoOp({ ctx, o, cu, tipoC, recargar, setErr }) {
    const { T } = ctx;
    const [ed, setEd] = useState(null);     // { valor, motivo } cambiando el objetivo (IVA incl. en pantalla)
    const [ex, setEx] = useState(null);     // { valor, motivo } incentivo extraordinario
    const esGestor = ctx.rol === "admin" || ctx.gestor;
    const ivaT = cu && cu.param ? Number(cu.param.iva) : IVA;
    async function guardar(cambios, cerrar) {
      setErr("");
      try { const r = await q(sb().from("ventas_oportunidad").update(cambios).eq("id", o.id).select("id")); if (!r || !r.length) throw new Error("Sin permiso para cambiarlo."); cerrar(null); await recargar(); }
      catch (e) { setErr(errTxt(e)); }
    }
    const fila = { fontSize: "12px", color: T.inkSoft, marginTop: "6px", display: "flex", gap: "6px", alignItems: "center", flexWrap: "wrap" };
    const inpS = { ...inp(T), width: "120px", padding: "2px 6px" };
    return h("div", { "data-ventas-precio-objetivo": o.id },
      h("div", { style: fila },
        h("span", { style: { fontWeight: 700, color: T.ink } }, "Precio objetivo:"),
        o.precio_objetivo != null
          ? h("span", null, h("b", { style: { color: T.ink } }, eurT(Number(o.precio_objetivo) * (1 + ivaT))), " IVA incl. (" + eur(o.precio_objetivo) + " sin IVA) · " + (o.precio_objetivo_mes ? "precio de " + mesCorto(o.precio_objetivo_mes) + " (mes de la factura)" : "") + (o.precio_objetivo_motivo ? " · cambiado: " + o.precio_objetivo_motivo : ""))
          : h("span", null, "se fija al pasar a Compromiso con el precio del mes de la factura prevista (" + TIPO_COMPRADOR[tipoC].toLowerCase() + "); al facturar se ajusta al mes real"),
        o.precio_objetivo != null && esGestor && !ed ? h("button", { type: "button", "data-ventas-objetivo-cambiar": "1", onClick: () => setEd({ valor: String(Math.round(Number(o.precio_objetivo) * (1 + ivaT))), motivo: "" }), style: { ...btn(T), padding: "1px 8px", fontSize: "12px" } }, "Cambiar") : null),
      ed ? h("div", { style: { ...fila, background: T.bgAlt, borderRadius: "8px", padding: "4px 8px" } },
        "Nuevo objetivo IVA incl. (€)", h(NumInp, { T, "data-ventas-objetivo-valor": "1", value: ed.valor, onChange: (v) => setEd({ ...ed, valor: v }), style: inpS }),
        "Motivo", h("input", { "data-ventas-objetivo-motivo": "1", value: ed.motivo, onChange: (e) => setEd({ ...ed, motivo: e.target.value }), style: { ...inpS, width: "220px" }, placeholder: "Descuento autorizado por…" }),
        h("button", { type: "button", "data-ventas-objetivo-ok": "1", onClick: () => { const n = Number(String(ed.valor).replace(",", ".")); if (!n || !ed.motivo.trim()) return setErr("Indica el objetivo y el motivo."); guardar({ precio_objetivo: Math.round(n / (1 + ivaT) * 100) / 100, precio_objetivo_motivo: ed.motivo.trim() }, setEd); }, style: { ...btn(T, "p"), padding: "1px 10px", fontSize: "12px" } }, "Guardar"),
        h("button", { type: "button", onClick: () => setEd(null), style: { ...btn(T), padding: "1px 10px", fontSize: "12px" } }, "Cancelar")) : null,
      // Jose 24/12/2026: el incentivo extraordinario sale de la ficha; solo estará en Dirección
      false ? h("div", { style: fila },
        h("span", { style: { fontWeight: 700, color: T.ink } }, "Incentivo extraordinario:"),
        o.incentivo_extra != null ? h("span", null, eur(o.incentivo_extra) + (o.incentivo_extra_motivo ? " · " + o.incentivo_extra_motivo : "")) : h("span", null, "ninguno"),
        ctx.fijaObj && !ex ? h("button", { type: "button", "data-ventas-extra-cambiar": "1", onClick: () => setEx({ valor: o.incentivo_extra != null ? String(o.incentivo_extra) : "", motivo: o.incentivo_extra_motivo || "" }), style: { ...btn(T), padding: "1px 8px", fontSize: "12px" } }, o.incentivo_extra != null ? "Cambiar" : "Poner") : null) : null,
      ex ? h("div", { style: { ...fila, background: T.bgAlt, borderRadius: "8px", padding: "4px 8px" } },
        "Importe (€)", h(NumInp, { T, "data-ventas-extra-valor": "1", value: ex.valor, onChange: (v) => setEx({ ...ex, valor: v }), style: inpS }),
        "Motivo", h("input", { "data-ventas-extra-motivo": "1", value: ex.motivo, onChange: (e) => setEx({ ...ex, motivo: e.target.value }), style: { ...inpS, width: "220px" }, placeholder: "Venta anticipada rentable, liquidación…" }),
        h("button", { type: "button", "data-ventas-extra-ok": "1", onClick: () => { const n = ex.valor === "" ? null : Number(String(ex.valor).replace(",", ".")); if (n && !ex.motivo.trim()) return setErr("Indica el motivo del incentivo."); guardar({ incentivo_extra: n, incentivo_extra_motivo: n ? ex.motivo.trim() : null }, setEx); }, style: { ...btn(T, "p"), padding: "1px 10px", fontSize: "12px" } }, "Guardar"),
        h("button", { type: "button", onClick: () => setEx(null), style: { ...btn(T), padding: "1px 10px", fontSize: "12px" } }, "Cancelar")) : null);
  }

  // Comisión del comercial en la oportunidad (alquiler, Jose 19/12/2026; cálculo en la BD, ventas_comision_simular):
  // A = 0,30 % del neto real; B = incentivo del mes × coeficiente de cumplimiento; C = 8 % de la mejora sobre el objetivo.
  // La ven el comercial responsable, los gestores y el admin. Al facturar se congela (ventas_comision).
  const MODALIDAD_COM = { nuevo_pedido: "Nuevo bajo pedido", nuevo_stock: "Nuevo en stock", ocasion: "Ocasión", gestion: "Gestión de venta", alquiler: "Alquiler" };
  // Ajustes de la venta (Jose 22/12/2026, script 60): un solo dato para la oferta, «Vehículo y precio», la ficha y la
  // comisión. Horas de preparación del vehículo (coste a 20 €/h: bajan el margen, no cambian el precio) y promociones
  // del fabricante (bajan el coste; la parte repercutida se descuenta al cliente bajando el precio previsto).
  function AjustesVenta({ ctx, o, op, so, dis, sv, pl, onCambio, tipoCli, enCalc }) {
    const { T } = ctx;
    const [promos, setPromos] = useState(null); const [apl, setApl] = useState([]); const [par, setPar] = useState({});
    const [preg, setPreg] = useState(null); const [err, setErr] = useState(""); const [ocup, setOcup] = useState(false);
    const [aviso, setAviso] = useState(""); const sincro = useRef("");
    async function cargar() {
      try {
        const [p, a, pr] = await Promise.all([q(sb().from("ventas_promocion").select("*").eq("activa", true).order("nombre")),
          q(sb().from("ventas_oportunidad_promocion").select("*").eq("oportunidad_id", o.id)),
          q(sb().from("ventas_parametro").select("clave,valor").in("clave", ["mo_coste_hora", "mo_tarifa_hora"]))]);
        setPromos(p); setApl(a); setPar(Object.fromEntries((pr || []).map((x) => [x.clave, Number(x.valor)])));
      } catch (e) { setPromos(false); }
    }
    useEffect(() => { cargar(); }, [o.id]);
    // Promociones de un tipo de cliente (script 63; Jose 22/12/2026): a un alquilador le sale ya marcada la de
    // alquiladores; si la ficha deja de ser de alquilador, se quita. Una vez por oportunidad y tipo de cliente.
    useEffect(() => {
      if (!promos || dis || !/^nuevo/i.test(String((sv && sv.tipo) || ""))) return;
      const k = o.id + "|" + (tipoCli || "") + "|" + promos.length; if (sincro.current === k) return; sincro.current = k;
      const porId = Object.fromEntries(promos.map((p) => [p.id, p]));
      const sobra = apl.find((a) => porId[a.promocion_id] && porId[a.promocion_id].tipo_cliente && porId[a.promocion_id].tipo_cliente !== tipoCli);
      const falta = promos.find((p) => p.tipo_cliente && p.tipo_cliente === tipoCli && p.valor != null && !apl.some((a) => a.promocion_id === p.id));
      if (sobra) { setAviso("Quitada «" + sobra.nombre + "»: el cliente ya no es de tipo " + PROMO_TCLI[porId[sobra.promocion_id].tipo_cliente] + "."); quitar(sobra); }
      // Si se quitó a mano para esta oportunidad y este tipo de cliente, no se vuelve a marcar (Jose 24/12/2026)
      else if (falta && lsGet("promo_quitada_" + o.id + "_" + falta.id, null) === tipoCli) return;
      else if (falta) { setAviso("Marcada «" + falta.nombre + "» porque el cliente es de tipo " + PROMO_TCLI[falta.tipo_cliente] + "."); aplicar(falta); }
    }, [promos, apl, tipoCli, dis]);
    if (promos === false) return h("div", { style: { fontSize: "11.5px", color: T.inkFaint, marginTop: "6px" } }, "Ajustes de la venta: falta ejecutar los scripts 59 y 60.");
    if (!promos) return null;
    const nuevo = /^nuevo/i.test(String((sv && sv.tipo) || ""));
    const costeH = op.mo_coste_hora !== "" && op.mo_coste_hora != null ? Number(String(op.mo_coste_hora).replace(",", ".")) : (par.mo_coste_hora != null ? par.mo_coste_hora : 20);
    const horas = Number(String(op.mo_horas_vehiculo || 0).replace(",", ".")) || 0;
    // Con precio pactado (Compromiso) solo Dirección lo cambia: a los demás no se les pregunta
    const pactado = o.importe_compromiso != null;
    const precioAct = pactado && !ctx.fijaObj ? null : pactado ? (op.importe_compromiso !== "" && op.importe_compromiso != null ? Number(op.importe_compromiso) : null) : op.importe_previsto !== "" && op.importe_previsto != null ? Number(op.importe_previsto) : null;
    async function aplicar(p) {
      setErr(""); setOcup(true);
      try {
        await q(sb().from("ventas_oportunidad_promocion").insert({ oportunidad_id: o.id, promocion_id: p.id, nombre: p.nombre, tipo: p.tipo, valor: p.valor || 0, importe_fabricante: 0, importe_cliente: 0 }));
        const a = await q(sb().from("ventas_oportunidad_promocion").select("*").eq("oportunidad_id", o.id).eq("promocion_id", p.id).maybeSingle());
        await cargar(); onCambio && onCambio();
        if (!enCalc && a && Number(a.importe_cliente) > 0 && precioAct != null) setPreg({ tipo: "bajar", nombre: p.nombre, imp: r2(Number(a.importe_cliente) * (1 + IVA)) });
      } catch (e) { setErr(errTxt(e)); }
      setOcup(false);
    }
    async function quitar(a) {
      setErr(""); setOcup(true);
      try {
        await q(sb().from("ventas_oportunidad_promocion").delete().eq("oportunidad_id", o.id).eq("promocion_id", a.promocion_id));
        await cargar(); onCambio && onCambio();
        if (!enCalc && Number(a.importe_cliente) > 0 && precioAct != null) setPreg({ tipo: "subir", nombre: a.nombre, imp: r2(Number(a.importe_cliente) * (1 + IVA)) });
      } catch (e) { setErr(errTxt(e)); }
      setOcup(false);
    }
    const fila = { fontSize: "12px", color: T.inkSoft, display: "flex", gap: "6px", alignItems: "center", flexWrap: "wrap", marginTop: "4px" };
    const pctS2 = (v) => (Math.round(Number(v) * 1000) / 10).toLocaleString("es-ES") + " %";
    const aplId = new Set(apl.map((a) => a.promocion_id));
    const cliente = apl.reduce((t, a) => t + Number(a.importe_cliente || 0), 0), fabricante = apl.reduce((t, a) => t + Number(a.importe_fabricante || 0), 0);
    const precioVer = pactado ? (o.importe_compromiso != null ? Number(op.importe_compromiso || o.importe_compromiso) : null) : precioAct;
    const dto = pl && precioVer != null ? r2(pl.precio - precioVer) : null;
    const listaPromos = () => (
        h("div", { style: { ...fila, alignItems: "flex-start" } },
        h("span", { style: { paddingTop: "2px" } }, "Promociones del fabricante:"),
        h("div", { style: { display: "flex", flexDirection: "column", gap: "3px" } },
          ...apl.map((a) => { const pr = promos.find((p) => p.id === a.promocion_id); const oblig = !!(pr && pr.tipo_cliente && pr.tipo_cliente === tipoCli);
            return h("div", { key: "a" + a.promocion_id, style: { display: "flex", gap: "6px", alignItems: "center", flexWrap: "wrap" } },
              h("b", { style: { color: T.ink } }, "✓ " + a.nombre),
              (a.tipo === "pct" ? pctS2(a.valor) + " de " + eurT(a.base_compra) : "importe fijo") + " → se reclaman al fabricante " + eurT(a.importe_fabricante) + " · al cliente " + eurT(a.importe_cliente) + " (" + pctS2(a.repercusion) + ")",
              // Jose 24/12/2026: la de alquiladores sale sola, pero se puede quitar sin cambiar el tipo de cliente
              oblig ? h("span", { style: { color: T.inkFaint } }, "(sale sola con un cliente " + PROMO_TCLI[pr.tipo_cliente].toLowerCase() + ")") : null,
              h("button", { type: "button", disabled: dis || ocup, "data-ventas-promo-quitar": a.promocion_id, onClick: () => { setAviso(""); if (oblig) lsSet("promo_quitada_" + o.id + "_" + a.promocion_id, tipoCli); quitar(a); }, style: { ...btn(T), padding: "0 8px", fontSize: "11.5px" } }, "Quitar")); }),
          (() => { if (!nuevo) return null; const libres = promos.filter((p) => !aplId.has(p.id));
            if (!libres.length) return apl.length ? null : h("span", { style: { color: T.inkFaint } }, "No hay promociones activas (Parámetros).");
            return h("select", { "data-ventas-promo-elegir": "1", disabled: dis || ocup, value: "", onChange: (e) => { const p = libres.find((x) => String(x.id) === e.target.value); if (p) { setAviso(""); aplicar(p); } }, style: { ...inp(T), width: "auto", maxWidth: "100%", padding: "2px 6px" } },
              h("option", { value: "" }, apl.length ? "Añadir otra promoción…" : "Elegir promoción…"),
              libres.map((p) => { const bloq = p.tipo_cliente && p.tipo_cliente !== tipoCli;
                return h("option", { key: p.id, value: p.id, disabled: p.valor == null || bloq },
                  p.nombre + (p.clase === "rappel" ? " (rappel)" : "") + " · " + (p.valor == null ? "cifra por determinar" : p.tipo === "pct" ? pctS2(p.valor) + " s/ compra" + (p.repercusion != null ? ", " + pctS2(p.repercusion) + " al cliente" : "") : eurT(p.valor))
                  + (bloq ? " · solo clientes de tipo " + PROMO_TCLI[p.tipo_cliente] : "")); })); })(),
          aviso ? h("span", { "data-ventas-promo-aviso": "1", style: { color: CH.ambar.fg } }, aviso) : null)));
    // Dentro del cálculo (Jose 24/12/2026): solo las promociones del fabricante
    if (enCalc) return h("div", { "data-ventas-ajustes-venta": o.id, style: { fontSize: "12.5px" } },
      h("div", { style: { fontSize: "12.5px", color: R.tit } }, "Promociones del fabricante"),
      err ? h("div", { style: { color: CH.rojo.fg, marginTop: "4px" } }, err) : null,
      !nuevo ? h("div", { style: { color: apl.length ? CH.ambar.fg : T.inkFaint } }, apl.length ? "Solo proceden en vehículos nuevos: quita las que siguen marcadas de un vehículo anterior." : "Solo en vehículos nuevos.") : null,
      nuevo || apl.length ? listaPromos() : null,
      h("div", { style: { fontSize: "11.5px", color: T.inkFaint, marginTop: "4px" } }, "Bajan el coste (se reclaman al fabricante). La parte para el cliente se descuenta sola del precio."));
    return h("div", { "data-ventas-ajustes-venta": o.id, style: { marginTop: "8px", border: `1px solid ${T.border}`, borderRadius: "10px", padding: "6px 10px", fontSize: "12.5px" } },
      h("div", { style: { fontWeight: 800, color: T.ink } }, "Ajustes de la venta"),
      h("div", { style: { fontSize: "11.5px", color: T.inkFaint } }, "Los mismos datos que usan la oferta, la ficha del vehículo y la comisión."),
      err ? h("div", { style: { color: CH.rojo.fg, marginTop: "4px" } }, err) : null,
      // Mano de obra taller (Jose 24/12/2026): las horas se ponen SOLO en el cálculo de la oferta; aquí solo se ven
      h("div", { style: fila, "data-ventas-mo-resumen": "1" },
        "Mano de obra taller:",
        horas ? h("b", { style: { color: T.ink } }, numES(horas, 2) + " h") : h("span", { style: { color: T.inkFaint } }, "sin horas"),
        horas ? h("span", null, o.mo_cobra === false ? "· no se cobra (incluida) · coste " + eurT(r2(horas * costeH))
          : "· se cobra a " + eur2(o.mo_tarifa_hora != null ? Number(o.mo_tarifa_hora) : par.mo_tarifa_hora != null ? par.mo_tarifa_hora : 45) + "/h · coste " + eurT(r2(horas * costeH))) : null,
        h("span", { style: { color: T.inkFaint } }, "(se cambia en el «Cálculo del precio», más abajo)")),
      nuevo || apl.length ? listaPromos() : null,
      preg ? h("div", { "data-ventas-promo-preg": "1", style: { ...fila, background: T.bgAlt, borderRadius: "8px", padding: "4px 8px" } },
        (preg.tipo === "bajar" ? "¿Bajar" : "¿Subir") + " el precio previsto " + eurT(preg.imp) + " IVA incl. (parte de «" + preg.nombre + "» " + (preg.tipo === "bajar" ? "que se descuenta" : "que ya no se descuenta") + " al cliente)?",
        h("button", { type: "button", "data-ventas-promo-precio-si": "1", onClick: () => { const nv2 = String(r2(precioAct + (preg.tipo === "bajar" ? -preg.imp : preg.imp))); so("importe_previsto")(nv2); if (pactado) so("importe_compromiso")(nv2); setPreg(null); }, style: { ...btn(T, "p"), padding: "1px 10px", fontSize: "12px" } }, "Sí"),
        h("button", { type: "button", onClick: () => setPreg(null), style: { ...btn(T), padding: "1px 10px", fontSize: "12px" } }, "No"),
        h("span", { style: { color: T.inkFaint } }, "Luego pulsa «Guardar cambios».")) : null,
      dto != null ? h("div", { style: { ...fila, marginTop: "6px" } }, "Descuento al cliente sobre el PVP: ", h("b", { style: { color: T.ink } }, eurT(dto) + " IVA incl."),
        cliente ? h("span", null, "· de ello promociones " + eurT(r2(cliente * (1 + IVA)))) : null,
        fabricante ? h("span", null, "· el fabricante devuelve " + eurT(fabricante) + " (baja el coste)") : null) : null);
  }

  function ComisionOp({ ctx, o, nv, previa }) {
    const { T } = ctx;
    const ve = ctx.verCom && (ctx.rol === "admin" || ctx.fijaObj || (ctx.rol === "comercial" && String(o.responsable_email || "").toLowerCase() === String(ctx.yo || "").toLowerCase()));
    const [recalc, setRecalc] = useState(false);
    // «Recalcular» una comisión congelada (Jose 20/12/2026; solo Dirección): vuelve a poner el importe de la factura
    async function recalcular() {
      setErr(""); setRecalc(true);
      try { await q(sb().rpc("ventas_comision_recalcular", { p_op: o.id })); await calcular(sim); } catch (e) { setErr(errTxt(e)); }
      setRecalc(false);
    }
    const [abierto, setAbierto] = useState(() => lsGet("comision_abierta", false));
    const [sim, setSim] = useState("");        // precio a simular, IVA incl.
    const [r, setR] = useState(null);
    const [cong, setCong] = useState(null);
    const [des, setDes] = useState(null);      // desglose del IVA de un REBU
    const [err, setErr] = useState("");
    useEffect(() => lsSet("comision_abierta", abierto), [abierto]);
    async function calcular(precioIva) {
      setErr("");
      try {
        const iva = (r && r.parametros && Number(r.parametros.iva)) || IVA;
        const conIva = precioIva ? Number(String(precioIva).replace(",", ".")) : null;
        let p = conIva ? Math.round(conIva / (1 + iva) * 100) / 100 : null;
        const veh = nv || o.vehiculo_bc_no;
        // REBU (script 55): el precio sin IVA lo da la base (IVA solo del margen)
        if (conIva && veh) { const ps = await leerSuave(sb().rpc("ventas_precio_sin_iva", { p_no: veh, p_precio_con_iva: conIva })); if (ps != null) p = Number(ps); }
        const res = await q(sb().rpc("ventas_comision_simular", { p_op: o.id, p_precio_sin_iva: p, p_vehiculo: nv || null }));
        setR(res);
        const conRef = conIva || (o.importe_final != null ? Number(o.importe_final) : o.importe_compromiso != null ? Number(o.importe_compromiso) : o.importe_previsto != null ? Number(o.importe_previsto) : null);
        setDes(res && res.rebu && veh && conRef ? await leerSuave(sb().rpc("ventas_iva_desglose", { p_no: veh, p_precio_con_iva: conRef })) : null);
        const c = await leerSuave(sb().from("ventas_comision").select("*").eq("oportunidad_id", o.id).maybeSingle());
        setCong(c || null);
      } catch (e) { setErr(errTxt(e)); }
    }
    useEffect(() => { if (ve) calcular(sim); }, [o.id, o.updated_at, nv]);
    if (!ve) return null;
    const x = cong && !sim ? cong.detalle : !sim && previa ? previa : r;   // previa: con lo que hay en pantalla, sin guardar (script 80)
    const linea = (t, v, b) => h("div", { style: { display: "flex", justifyContent: "space-between", gap: "10px", padding: "1px 0", fontWeight: b ? 800 : 400, color: b ? T.ink : T.inkSoft } }, h("span", null, t), h("span", { style: { fontVariantNumeric: "tabular-nums" } }, v));
    const pct = (v) => (v == null ? "—" : (Math.round(Number(v) * 1000) / 10).toLocaleString("es-ES") + " %");
    return h("div", { "data-ventas-comision": o.id, style: { marginTop: "8px", border: `1px solid ${T.border}`, borderRadius: "10px", padding: "6px 10px", fontSize: "12.5px" } },
      h("div", { style: { display: "flex", gap: "8px", alignItems: "center", flexWrap: "wrap" } },
        h("button", { type: "button", "data-ventas-comision-ver": "1", onClick: () => setAbierto(!abierto), style: { background: "none", border: "none", padding: 0, cursor: "pointer", fontWeight: 800, color: T.ink, fontFamily: "inherit", fontSize: "12.5px" } }, (abierto ? "▾ " : "▸ ") + "Comisión comercial"),
        x && x.aplica ? h("b", { style: { color: MARCA.principal } }, eurT(x.comision_total)) : null,
        cong ? h(Chip, { c: "verde" }, "Congelada al facturar " + fFecha(cong.calculada_at)) : null,
        cong && ctx.fijaObj ? h("button", { type: "button", "data-ventas-comision-recalcular": "1", disabled: recalc, onClick: recalcular, title: "Vuelve a calcularla con la factura y los parámetros de hoy (solo Dirección)", style: { ...btn(T), padding: "1px 10px", fontSize: "12px" } }, recalc ? "Recalculando…" : "Recalcular") : null),
      abierto ? h("div", { style: { marginTop: "6px" } },
        h("div", { style: { display: "flex", gap: "6px", alignItems: "center", flexWrap: "wrap", marginBottom: "6px", color: T.inkSoft } },
          "Simular precio IVA incl. (€):",
          h(NumInp, { T, "data-ventas-comision-sim": "1", value: sim, onChange: setSim, placeholder: "el pactado", style: { ...inp(T), width: "120px", padding: "2px 6px" } }),
          h("button", { type: "button", "data-ventas-comision-calc": "1", onClick: () => calcular(sim), style: { ...btn(T), padding: "1px 10px", fontSize: "12px" } }, "Calcular"),
          sim ? h("button", { type: "button", onClick: () => { setSim(""); calcular(""); }, style: { ...btn(T), padding: "1px 10px", fontSize: "12px" } }, "Quitar") : null),
        err ? h("div", { style: { color: CH.rojo.fg } }, err) : null,
        !x ? h("div", { style: { color: T.inkFaint } }, "Calculando…")
          : !x.aplica ? h("div", { style: { color: T.inkFaint } }, x.motivo || "No aplica")
          : x.modalidad && x.modalidad !== "alquiler" ? h("div", { style: { maxWidth: "460px" } },
            x.vehiculo_candidato ? h("div", { style: { color: CH.ambar.fg, marginBottom: "4px" } }, "Simulada con " + (nv || "el vehículo de interés") + ": aún no está elegido en la oportunidad.") : null,
            linea("Tipo de venta", MODALIDAD_COM[x.modalidad] || x.modalidad),
            x.rebu ? linea("Régimen de IVA", "REBU: IVA solo del margen") : null,
            // Jose 24/12/2026: con cálculo del precio, la comisión se explica sin IVA: margen del vehículo + margen de accesorios y
            // mano de obra − descuentos al cliente (la parte del cliente de las promociones incluida). El total con IVA no entra.
            ...(() => {
              const aj = x.ajustes || {}, n = (k) => Number(aj[k]) || 0;
              const conCalc = !sim && aj.precio_vehiculo_calculo != null;
              if (!conCalc) return [
                x.rebu && des && des.rebu && !(cong && !sim) ? linea("Precio IVA incl. · compra", eur2(des.precio_con_iva) + " · " + eur2(des.compra)) : null,
                x.rebu && des && des.rebu && !(cong && !sim) ? linea("IVA del margen (" + eur2(des.margen_con_iva) + " ÷ 1,21)", eur2(des.iva)) : null,
                linea("Precio sin IVA" + (sim ? " (simulado)" : x.precio_real_origen === "pvp" ? " (PVP de BC, sin precio todavía)" : ""), eur2(x.precio_real)),
                x.modalidad === "gestion" ? linea("Precio propietario", eur2(x.liquidacion)) : linea("Coste unitario en BC", eur2(x.coste)),
                x.modalidad === "gestion" ? linea("Gastos directos", eur2(x.gastos)) : Number(x.intereses) ? linea("Intereses de Cetelem acumulados", eur2(x.intereses)) : null,
                linea(x.modalidad === "gestion" ? "Margen de intermediación" : "Margen actualizado", eur2(x.margen))];
              const pf = n("promo_fabricante"), moc = n("mo_coste"), mob = n("mo_cobrado"), accm = n("acc_margen"), dto = n("dto_sin_iva");
              // Script 86 (Jose 25/12/2026): gestión de venta. Precio y precio propietario sin IVA (entre particulares); la
              // diferencia es nuestro margen con el IVA dentro. Intermediación al % de gestión; accesorios y M.O. al 8 %.
              if (x.modalidad === "gestion") { const gd = Number(x.gastos_directos) || 0;
                return [
                  linea("Precio de venta (sin IVA, entre particulares)", eur2(x.precio_real)),
                  linea("− Precio propietario", eur2(x.liquidacion)),
                  x.iva_margen != null ? linea("− IVA de nuestro margen (" + eur2(r2(Number(x.precio_real) - Number(x.liquidacion || 0))) + " ÷ 1,21)", eur2(x.iva_margen)) : null,
                  gd ? linea("− Gastos directos", eur2(gd)) : null,
                  dto ? linea("− Descuentos al cliente sin IVA", eur2(dto)) : null,
                  linea("= Margen de intermediación sin IVA", eur2(x.margen_intermediacion), true),
                  linea("× " + pct(x.porcentaje) + " (gestión de venta)", eur2(x.comision_intermediacion)),
                  linea("Margen de accesorios y mano de obra sin IVA", eur2(x.margen_accesorios), true),
                  linea("× " + pct(x.porcentaje_accesorios), eur2(x.comision_accesorios))]; }
              // Script 86 (Jose 25/12/2026): comisión del vehículo (su %) + 8 % del margen de accesorios y mano de obra
              if (x.margen_vehiculo != null) {
                const cBC = r2(Number(x.coste) + pf - dto);      // coste de BC sin los ajustes
                return [
                  linea("Precio del vehículo sin IVA" + (x.rebu ? " (REBU: sin el IVA del margen)" : ""), eur2(x.precio_real)),
                  linea("− Coste unitario en BC", eur2(cBC)),
                  pf ? linea("+ Promociones del fabricante (bajan el coste)", eur2(pf)) : null,
                  Number(x.intereses) ? linea("− Intereses de Cetelem acumulados", eur2(x.intereses)) : null,
                  dto ? linea("− Descuentos al cliente sin IVA (con la parte del cliente de las promociones)", eur2(dto)) : null,
                  linea("= Margen del vehículo sin IVA", eur2(x.margen_vehiculo), true),
                  linea("× " + pct(x.porcentaje) + (x.porcentaje_origen === "especial" ? " (liquidación especial)" : x.porcentaje_origen === "tope" ? " (limitado por vender bajo el PVP)" : ""), eur2(x.comision_vehiculo)),
                  linea("Margen de accesorios y mano de obra sin IVA", eur2(x.margen_accesorios), true),
                  linea("× " + pct(x.porcentaje_accesorios), eur2(x.comision_accesorios))];
              }
              const cBC = r2(Number(x.coste) + pf - moc + mob + accm - dto);      // coste de BC sin los ajustes
              const vehM = r2(Number(x.precio_real) - cBC + pf - moc - Number(x.intereses || 0));
              return [
                linea("Precio del vehículo sin IVA" + (x.rebu ? " (REBU: sin el IVA del margen)" : ""), eur2(x.precio_real)),
                linea("− Coste unitario en BC", eur2(cBC)),
                pf ? linea("+ Promociones del fabricante (bajan el coste)", eur2(pf)) : null,
                Number(x.intereses) ? linea("− Intereses de Cetelem acumulados", eur2(x.intereses)) : null,
                moc ? linea("− Mano de obra del vehículo (coste)", eur2(moc)) : null,
                linea("= Margen del vehículo sin IVA", eur2(vehM), true),
                linea("+ Margen de accesorios y mano de obra sin IVA", eur2(r2(accm + mob))),
                dto ? linea("− Descuentos al cliente sin IVA (con la parte del cliente de las promociones)", eur2(dto)) : null,
                linea("= Margen para la comisión", eur2(x.margen), true)];
            })(),
            x.modalidad === "ocasion" ? linea("Días desde la compra (" + fFecha(x.fecha_compra) + ")", String(x.dias)) : null,
            x.modalidad === "ocasion" ? linea("PVP de BC (objetivo" + (x.rebu ? ", sin IVA del margen" : "") + ")", eur2(x.precio_objetivo)) : null,
            (x.modalidad === "gestion" && x.margen_intermediacion != null) || x.margen_vehiculo != null ? null : linea("Porcentaje" + (x.porcentaje_origen === "especial" ? " (liquidación especial)" : x.porcentaje_origen === "tope" ? " (limitado por vender bajo el PVP; tramo " + pct(x.porcentaje_tramo) + ")" : ""), pct(x.porcentaje)),
            linea("Comisión estimada", eurT(x.comision_total), true),
            linea("Rendimiento después de comisión", eur2(x.rendimiento)),
            (x.avisos || []).length ? h("div", { style: { color: CH.ambar.fg, marginTop: "4px" } }, x.avisos.join(" · ")) : null,
            x.simulacion_stock && x.simulacion_stock.aplica ? h("div", { "data-ventas-sim-stock": "1", style: { marginTop: "8px", borderTop: `1px dashed ${T.border}`, paddingTop: "6px" } },
              h("div", { style: { fontWeight: 700, color: T.ink, marginBottom: "2px" } }, "Simulación nuevo en stock (todavía no se paga)"),
              linea("B · Compensación por prioridad", eur2(x.simulacion_stock.b)),
              linea("C · Parte del ahorro", eur2(x.simulacion_stock.c)),
              linea("D · Evitar el pago definitivo" + (x.simulacion_stock.dias_pago != null ? " (" + x.simulacion_stock.dias_pago + " días)" : ""), eur2(x.simulacion_stock.d)),
              linea("Comisión total simulada", eurT(x.simulacion_stock.total), true),
              x.simulacion_stock.alternativa ? linea("Frente a " + x.simulacion_stock.alternativa + ": mejora para AC-LLAR", eur2(x.simulacion_stock.mejora)) : null,
              (x.simulacion_stock.avisos || []).length ? h("div", { style: { color: T.inkFaint, marginTop: "2px" } }, x.simulacion_stock.avisos.join(" · ")) : null) : null)
          : h("div", { style: { maxWidth: "460px" } },
            x.vehiculo_candidato ? h("div", { style: { color: CH.ambar.fg, marginBottom: "4px" } }, "Simulada con " + (nv || "el vehículo de interés") + ": aún no está elegido en la oportunidad.") : null,
            linea("Tipo de comprador", x.tipo_comprador === "particular" ? "Particular" : x.tipo_comprador === "exento" ? "Comprador exento" : "Exento sin confirmar"),
            linea("Mes de la factura (incentivo)", x.mes_venta),
            linea("Precio objetivo sin IVA" + (x.precio_objetivo_origen === "calculado" ? " (aún sin fijar)" : ""), eur2(x.precio_objetivo)),
            linea("Precio real sin IVA" + (sim ? " (simulado)" : ""), eur2(x.precio_real)),
            linea("IEDMT efectivo (" + fFecha(x.transmision) + ")", eur2(x.iedmt_efectivo)),
            linea("Neto objetivo", eur2(x.neto_objetivo)),
            linea("Neto real", eur2(x.neto_real)),
            linea("Cumplimiento", pct(x.cumplimiento)),
            linea("A · Comisión base", eur2(x.comision_base)),
            linea("B · Incentivo del mes " + eur2(x.incentivo_temporal) + " × " + pct(x.coeficiente), eur2(x.incentivo_temporal_efectivo)),
            // Script 73 (Jose 24/12/2026): C = 8 % de (neto real − neto objetivo + resultado de las líneas), también negativa
            x.resultado_lineas != null ? linea("Resultado de las líneas (accesorios " + eur2(x.acc_margen) + " + mano de obra " + eur2(x.mo_margen) + " − descuento " + eur2(x.dto_sin_iva) + ")", eur2(x.resultado_lineas)) : null,
            x.exceso != null ? linea("Exceso (neto real − neto objetivo + líneas)", eur2(x.exceso)) : null,
            linea("C · Mejora sobre el objetivo" + (Number(x.comision_mejora) < 0 ? " (negativa: resta de A + B, sin bajar de 0)" : ""), eur2(x.comision_mejora)),
            // Jose 24/12/2026: el incentivo extraordinario no se ve en la ficha (solo Dirección)
            null,
            Number(x.especial_importe) ? linea("Liquidación especial del vehículo" + (x.especial && x.especial.motivo ? " · " + x.especial.motivo : ""), eur2(x.especial_importe)) : null,
            linea("Comisión total estimada", eurT(x.comision_total), true),
            linea("Neto Liberty después de comisiones", eur2(x.neto_despues_comision)),
            (x.avisos || []).length ? h("div", { style: { color: CH.ambar.fg, marginTop: "4px" } }, x.avisos.join(" · ")) : null)) : null);
  }

  // Ventana del vehículo al pulsarlo en «Stock a vender» (Jose 13/12/2026). Consulta: identificación, ficha de BC,
  // factura de compra y Cetelem. Editables (admin y gestores): fecha de entrada en stock, pagado a mano y nota.
  // Sustituye a la lista «Fecha de entrada y pagado» de la pestaña Stock.
  // Semáforo financiero de los nuevos (Jose 19/12/2026, script 45): días hasta el pago definitivo a Cetelem/proveedor
  const SEMAFORO = {
    vencido: ["rojo", "Pago vencido"], critico: ["rojo", "Crítico"], urgente: ["rojo", "Urgente"], preferente: ["ambar", "Preferente"],
    preventivo: ["ambar", "Preventivo"], financiado: ["gris", "Financiado"], sin_vencer: ["verde", "Sin vencer"], pedido: ["gris", "Pedido"], pagado: ["verde", "Pagado"],
  };
  function chipSemaforo(v) {
    if (!v || !SEMAFORO[v.semaforo]) return null;
    const [c, t] = SEMAFORO[v.semaforo];
    const conDias = ["vencido", "critico", "urgente", "preferente", "preventivo"].includes(v.semaforo);
    return h("span", { "data-ventas-semaforo": v.semaforo, title: v.pago_vigente ? "Pago definitivo: " + fFecha(v.pago_vigente) + (v.prorroga_estado === "concedida" ? " (con prórroga)" : "") : "" },
      h(Chip, { c }, t + (conDias && v.dias_pago != null ? " · " + (v.dias_pago < 0 ? "hace " + -v.dias_pago : v.dias_pago) + " d" : "")));
  }
  // Vencimientos y prórroga de un nuevo, en la ventana del vehículo. La prórroga la apuntan admin y gestores.
  function VencimientoVeh({ ctx, no }) {
    const { T } = ctx;
    const puede = ctx.rol === "admin" || ctx.gestor;
    const [v, setV] = useState(undefined); const [ed, setEd] = useState(null); const [err, setErr] = useState("");
    async function cargar() { setV((await leerSuave(sb().from("ventas_vehiculo_vencimiento").select("*").eq("no", no).maybeSingle())) || null); }
    useEffect(() => { cargar(); }, [no]);
    async function guardar(borrar) {
      setErr("");
      try {
        if (borrar) await q(sb().from("ventas_vehiculo_prorroga").delete().eq("vehiculo_bc_no", no).select("vehiculo_bc_no"));
        else {
          if (ed.estado === "concedida" && !ed.fecha_concesion) throw new Error("Indica la fecha de concesión.");
          await q(sb().from("ventas_vehiculo_prorroga").upsert({ vehiculo_bc_no: no, estado: ed.estado, fecha_solicitud: ed.fecha_solicitud || null, fecha_concesion: ed.fecha_concesion || null, nota: ed.nota || null }).select("vehiculo_bc_no"));
        }
        setEd(null); await cargar(); if (ctx.recargarStock) ctx.recargarStock();
      } catch (e) { setErr(errTxt(e)); }
    }
    if (!v) return null;
    const fila = (l, x) => h("div", { style: { display: "grid", gridTemplateColumns: "150px 1fr", gap: "8px", padding: "3px 0", borderBottom: `1px solid ${T.border}`, fontSize: "12.5px" } }, h("span", { style: { color: T.inkSoft } }, l), h("span", null, x == null || x === "" ? "—" : x));
    const PR = { solicitada: "Solicitada (no cambia el vencimiento)", concedida: "Concedida", denegada: "Denegada" };
    return h("div", { "data-ventas-vencimiento": no, style: { minWidth: 0 } },
      h("div", { style: { fontSize: "11px", fontWeight: 800, color: T.inkSoft, textTransform: "uppercase", margin: "4px 0 4px", display: "flex", gap: "8px", alignItems: "center" } }, "Vencimientos", chipSemaforo(v)),
      fila("Primer vencimiento", v.primer_vencimiento ? fFecha(v.primer_vencimiento) + (v.dias_primer_vencimiento != null && v.dias_primer_vencimiento >= 0 ? " · quedan " + v.dias_primer_vencimiento + " d" : "") : null),
      fila("Pago definitivo", v.pago_definitivo ? fFecha(v.pago_definitivo) + " (factura + 12 meses)" : null),
      fila("Prórroga", v.prorroga_estado ? PR[v.prorroga_estado] + (v.prorroga_estado === "concedida" ? " el " + fFecha(v.prorroga_concesion) + " → pago el " + fFecha(v.pago_prorrogado) : "") + (v.prorroga_nota ? " · " + v.prorroga_nota : "") : "Sin prórroga"),
      fila("Capital pendiente", v.capital_pendiente != null ? eurT(v.capital_pendiente) + (v.capital_origen === "cetelem" ? " (Cetelem)" : " (factura con IVA)") : null),
      err ? h("div", { style: { color: CH.rojo.fg, fontSize: "12px" } }, err) : null,
      puede && !v.pagado && v.factura_compra_fecha && !ed ? h("button", { type: "button", "data-ventas-prorroga": no, onClick: () => setEd({ estado: v.prorroga_estado || "solicitada", fecha_solicitud: v.prorroga_solicitud || hoyISO(), fecha_concesion: v.prorroga_concesion || "", nota: v.prorroga_nota || "" }), style: { ...btn(T), padding: "1px 10px", fontSize: "12px", marginTop: "4px" } }, v.prorroga_estado ? "Cambiar prórroga" : "Apuntar prórroga") : null,
      ed ? h("div", { style: { display: "flex", gap: "6px", flexWrap: "wrap", alignItems: "center", fontSize: "12px", marginTop: "6px", background: T.bgAlt, borderRadius: "8px", padding: "6px 8px" } },
        h("select", { "data-ventas-prorroga-estado": "1", value: ed.estado, onChange: (e) => setEd({ ...ed, estado: e.target.value }), style: { ...inp(T), width: "auto", padding: "2px 6px" } },
          h("option", { value: "solicitada" }, "Solicitada"), h("option", { value: "concedida" }, "Concedida"), h("option", { value: "denegada" }, "Denegada")),
        "Solicitud", h("input", { type: "date", value: ed.fecha_solicitud, onChange: (e) => setEd({ ...ed, fecha_solicitud: e.target.value }), style: { ...inp(T), width: "auto", padding: "2px 6px" } }),
        ed.estado === "concedida" ? h(React.Fragment, null, "Concesión", h("input", { type: "date", "data-ventas-prorroga-concesion": "1", value: ed.fecha_concesion, onChange: (e) => setEd({ ...ed, fecha_concesion: e.target.value }), style: { ...inp(T), width: "auto", padding: "2px 6px" } })) : null,
        h("input", { value: ed.nota, onChange: (e) => setEd({ ...ed, nota: e.target.value }), placeholder: "Nota", style: { ...inp(T), width: "160px", padding: "2px 6px" } }),
        h("button", { type: "button", "data-ventas-prorroga-ok": "1", onClick: () => guardar(false), style: { ...btn(T, "p"), padding: "1px 10px", fontSize: "12px" } }, "Guardar"),
        v.prorroga_estado ? h("button", { type: "button", onClick: () => guardar(true), style: { ...btn(T), padding: "1px 10px", fontSize: "12px" } }, "Quitar") : null,
        h("button", { type: "button", onClick: () => setEd(null), style: { ...btn(T), padding: "1px 10px", fontSize: "12px" } }, "Cancelar")) : null);
  }

  // Bloque «Venta» en la ficha del vehículo (Jose 20/12/2026): a quién se ha comprometido o vendido, importes, fechas,
  // comercial, margen y comisión (esta solo si las comisiones están visibles para quien mira), y si ya se entregó.
  // Sale de las oportunidades en Compromiso, Facturada o Ganada con este vehículo, y de las facturas de venta de BC.
  function VentaVeh({ ctx, no, coste, intereses, tipo, rb }) {
    const { T } = ctx;
    const cat = ctx.cat;
    // Se leen de la base al abrir (la lista cargada al entrar en el CRM puede estar atrasada si la fase cambió en la ficha)
    const [ops, setOps] = useState([]);
    const [facts, setFacts] = useState([]);
    const [com, setCom] = useState({});
    useEffect(() => { (async () => {
      const vend = (o) => { const f = cat.fase[o.fase_id] || {}; return f.compromiso || f.clave === "facturada" || f.tipo === "ganada"; };
      let ops = (await leerSuave(sb().from("ventas_oportunidad_resumen").select("*").eq("vehiculo_bc_no", no).eq("anulada", false)) || []).filter(vend);
      const base = ops.length ? await leerSuave(sb().from("ventas_oportunidad").select("id, iedmt_liberty").in("id", ops.map((o) => o.id))) : [];
      const enCtx = Object.fromEntries((ctx.ops || []).map((o) => [o.id, o]));
      const faltan = ops.filter((o) => !enCtx[o.id] && o.ficha_id);
      const fichas = faltan.length ? await leerSuave(sb().from("ventas_ficha").select("*").in("id", faltan.map((o) => o.ficha_id))) || [] : [];
      let cliDe = null; try { if (fichas.length) cliDe = await leerClientesBC(fichas); } catch (e) { cliDe = null; }
      ops = ops.map((o) => { const c = enCtx[o.id]; const fi = c ? c._ficha : fichas.find((x) => x.id === o.ficha_id) || null;
        return { ...o, ...((base || []).find((x) => x.id === o.id) || {}), _ficha: fi, _bc: c ? c._bc : cliDe && fi ? cliDe(fi, null) : null }; });
      setOps(ops);
      const fs = await leerSuave(sb().from("ventas_bc_factura").select("*").eq("vehiculo_bc_no", no).order("fecha", { ascending: false }).limit(20));
      const nums = ops.map((o) => o.factura_bc_no).filter(Boolean).filter((n) => !(fs || []).some((f) => f.no === n));
      const extra = nums.length ? await leerSuave(sb().from("ventas_bc_factura").select("*").in("no", nums)) : [];
      setFacts([...(fs || []), ...(extra || [])]);
      if (!ctx.verCom) return setCom({});
      const c = {};
      for (const o of ops) {
        const ve = ctx.rol === "admin" || ctx.fijaObj || String(o.responsable_email || "").toLowerCase() === String(ctx.yo || "").toLowerCase();
        if (!ve) continue;
        const cg = await leerSuave(sb().from("ventas_comision").select("comision_total, calculada_at").eq("oportunidad_id", o.id).maybeSingle());
        if (cg) { c[o.id] = { total: cg.comision_total, cong: cg.calculada_at }; continue; }
        try { const r = await q(sb().rpc("ventas_comision_simular", { p_op: o.id, p_precio_sin_iva: null, p_vehiculo: null })); if (r && r.aplica) c[o.id] = { total: r.comision_total }; } catch (e) { /* sin comisión */ }
      }
      setCom(c);
    })(); }, [no]);
    const usadas = new Set(ops.map((o) => o.factura_bc_no).filter(Boolean));
    const sueltas = facts.filter((f) => !usadas.has(f.no) && f.vehiculo_bc_no === no);
    if (!ops.length && !sueltas.length) return h("div", { "data-ventas-veh-venta": "no", style: { fontSize: "12.5px", color: T.inkFaint } }, "Venta: sin compromiso ni factura de venta.");
    const fila = (l, v) => h("div", { style: { display: "grid", gridTemplateColumns: "150px 1fr", gap: "8px", padding: "3px 0", borderBottom: `1px solid ${T.border}`, fontSize: "12.5px" } },
      h("span", { style: { color: T.inkSoft } }, l), h("span", { style: { color: v == null || v === "" ? T.inkFaint : T.ink } }, v == null || v === "" ? "—" : v));
    const tit = (t) => h("div", { style: { fontSize: "11px", fontWeight: 800, color: T.inkSoft, textTransform: "uppercase", margin: "4px 0 4px" } }, t);
    const pct = (a, b) => (Math.round(a / b * 1000) / 10).toLocaleString("es-ES") + " %";
    const esAlq = String(tipo || "").toLowerCase() === "alquiler";
    return h("div", { "data-ventas-veh-venta": "si", style: { display: "flex", flexDirection: "column", gap: "8px" } },
      ops.map((o) => {
        const f = cat.fase[o.fase_id] || {};
        const fac = o.factura_bc_no ? facts.find((x) => x.no === o.factura_bc_no) : null;
        const conIva = o.importe_final != null ? Number(o.importe_final) : o.importe_compromiso != null ? Number(o.importe_compromiso) : null;
        // REBU: la línea del vehículo de la factura es el precio de compra; el precio sin IVA sale del desglose
        const dg = esRebu(rb) && conIva != null ? desgloseIva(rb, conIva) : null;
        const sinIva = dg ? dg.precio_sin_iva : fac && fac.importe_vehiculo_sin_iva != null ? Number(fac.importe_vehiculo_sin_iva) : conIva != null ? Math.round(conIva / (1 + IVA) * 100) / 100 : null;
        const iedmt = esAlq && Number(o.iedmt_liberty) ? Number(o.iedmt_liberty) : 0;
        const mg = sinIva != null && coste != null ? sinIva - Number(coste || 0) - Number(intereses || 0) - iedmt : null;
        const c = com[o.id];
        const ganada = f.tipo === "ganada";
        return h("div", { key: o.id, "data-ventas-veh-venta-op": o.numero, style: { border: `1px solid ${T.border}`, borderRadius: "10px", padding: "6px 10px" } },
          h(Grid, { min: 320 },
            h("div", { style: { minWidth: 0 } }, tit("Venta · oportunidad " + numOp(o.numero) + " · " + (f.nombre || "")),
              fila("Cliente", nombreCli(o._ficha, o._bc)),
              fila("Comercial", nomPersona(ctx.personas, o.responsable_email)),
              fila("Señal", o.fecha_compromiso ? fFecha(o.fecha_compromiso) + (o.importe_senal != null ? " · " + eur2(o.importe_senal) : "") : null),
              fila("Factura de venta", o.factura_bc_no ? o.factura_bc_no + (o.fecha_real_factura ? " · " + fFecha(o.fecha_real_factura) : "") : o.fecha_prevista_factura ? "Prevista el " + fFecha(o.fecha_prevista_factura) : null),
              fila("Entregada (Ganada)", ganada ? "✔ Sí" + (o.fecha_entrega ? ", el " + fFecha(o.fecha_entrega) : "") : "No")),
            h("div", { style: { minWidth: 0 } }, tit("Importes"),
              fila(o.importe_final != null ? "Precio (factura), IVA incl." : "Precio pactado, IVA incl.", conIva != null ? eurT(conIva) : null),
              dg ? fila("Régimen de IVA", "REBU: IVA solo del margen") : null,
              dg ? fila("Margen IVA incl.", numES(dg.margen_con_iva, 2) + " (precio − compra " + numES(dg.compra, 2) + ")") : null,
              dg ? fila("IVA del margen", numES(dg.iva, 2)) : null,
              fila("Precio sin IVA", sinIva != null ? numES(sinIva, 2) : null),
              !dg && fac && Number(fac.importe_con_iva) && Math.abs(Number(fac.importe_con_iva) - Number(conIva || 0)) > 0.5 ? fila("Total de la factura", eurT(fac.importe_con_iva) + " (con accesorios u otras líneas)") : null,
              fila("Coste unitario", coste != null ? numES(coste, 2) : null),
              Number(intereses) ? fila("Intereses Cetelem", numES(intereses, 2)) : null,
              iedmt ? fila("IEDMT (Liberty)", numES(iedmt, 2)) : null,
              fila("Margen de la venta", mg != null ? eur2(mg) : null),
              mg != null && sinIva ? fila("% beneficio", pct(mg, sinIva) + " sobre el precio de venta") : null,
              c ? fila("Comisión comercial", h("span", null, h("b", null, eurT(c.total)), c.cong ? " · congelada el " + fFecha(c.cong) : " · estimada")) : null)));
      }),
      sueltas.map((fc) => h("div", { key: fc.no, "data-ventas-veh-venta-factura": fc.no, style: { border: `1px dashed ${T.border}`, borderRadius: "10px", padding: "6px 10px" } },
        tit("Factura de venta en BC sin oportunidad en el CRM"),
        fila("Factura", fc.no + " · " + fFecha(fc.fecha)),
        fila("Cliente", fc.cliente_no ? "Cliente BC " + fc.cliente_no : null),
        esRebu(rb) ? (() => { const d = desgloseIva(rb, Number(fc.importe_con_iva)); return d ? h(React.Fragment, null,
          fila("Régimen de IVA", "REBU: IVA solo del margen"), fila("IVA del margen", numES(d.iva, 2)), fila("Precio sin IVA", numES(d.precio_sin_iva, 2))) : null; })()
          : fila("Importe vehículo sin IVA", fc.importe_vehiculo_sin_iva != null ? numES(fc.importe_vehiculo_sin_iva, 2) : null),
        fila("Total factura", eurT(fc.importe_con_iva)))));
  }

  function VehiculoDetalle({ ctx, s, onClose, onNueva, onUsarPrecio, tipoComprador, onTipoComprador, opId }) {
    const { T, F } = ctx;
    const puede = ctx.rol === "admin" || ctx.gestor;
    const [p, setP] = useState(null);
    const [hist, setHist] = useState([]);
    const [fecha, setFecha] = useState(s.fecha_stock_manual || "");
    const [nota, setNota] = useState("");
    const [err, setErr] = useState("");
    const [ok, setOk] = useState("");
    const [man, setMan] = useState(null);      // vehículo dado de alta a mano (Jose 13/12/2026)
    const [prop, setProp] = useState(null);    // su propietario (Gestión de venta)
    const [editarMan, setEditarMan] = useState(false);
    const [baja, setBaja] = useState(null);    // motivo de baja en curso
    const [ret, setRet] = useState(null);      // { motivo, nota } al retirarlo del stock (script 93)
    const [retOcup, setRetOcup] = useState(false);
    usePend(!!ret && !!(ret.motivo || ret.nota), "la retirada del stock");
    async function retirar() {
      if (!ret.motivo) return setErr("Elige el motivo.");
      if (ret.motivo === "otro" && !ret.nota.trim()) return setErr("Escribe el motivo.");
      setErr(""); setRetOcup(true);
      try { await q(sb().rpc("ventas_vehiculo_retirar", { p_no: s.no, p_motivo: ret.motivo, p_nota: vacio(ret.nota.trim()) })); await ctx.recargarStock(); onClose(); }
      catch (e) { setErr(errTxt(e)); setRetOcup(false); }
    }
    const [liq, setLiq] = useState(null);      // liquidación de la factura de compra en BC (script 49)
    const [rb, setRb] = useState(s.rebu || null);  // REBU (script 55)
    const leerRebu = async () => { const r = await leerSuave(sb().from("ventas_vehiculo_rebu").select("*").eq("no", s.no).limit(1)); setRb(r && r[0] ? r[0] : null); };
    useEffect(() => { leerRebu(); }, [s.no]);
    async function cambiarRegimen(v) {
      setErr(""); setOk("");
      try {
        if (!v) await q(sb().from("ventas_vehiculo_iva").delete().eq("vehiculo_bc_no", s.no).select("vehiculo_bc_no"));
        else { const r = await q(sb().from("ventas_vehiculo_iva").upsert({ vehiculo_bc_no: s.no, regimen: v, motivo: "Puesto a mano en la ficha del vehículo" }, { onConflict: "vehiculo_bc_no" }).select("vehiculo_bc_no")); if (!r || !r.length) throw new Error("No tienes permiso para cambiarlo."); }
        await leerRebu(); await ctx.recargarStock(); setOk("Régimen de IVA guardado.");
      } catch (e) { setErr(errTxt(e)); }
    }
    useEffect(() => { (async () => { const r = await leerSuave(sb().from("ventas_vehiculo_datos")
      .select("factura_compra_liquidacion, factura_compra_fecha_liquidacion, factura_compra_banco_liquidacion, factura_compra_pendiente").eq("no", s.no).limit(1));
      setLiq(r && r[0] ? r[0] : null); })(); }, [s.no]);
    async function cargarManual() {
      if (!esManual(s.no)) return;
      try {
        const m = await q(sb().from("ventas_vehiculo_manual").select("*").eq("no", s.no).single()); setMan(m);
        setProp(m.propietario_ficha_id ? await q(sb().from("ventas_ficha").select("id,nombre,telefono,email").eq("id", m.propietario_ficha_id).maybeSingle()) : null);
        setP((await leerProductos([s.no]))[0] || {});
      } catch (e) { setErr(errTxt(e)); }
    }
    async function darBaja() {
      if (!baja || !baja.trim()) return setErr("Indica el motivo de la baja.");
      setErr("");
      try { const r = await q(sb().from("ventas_vehiculo_manual").update({ baja: true, baja_motivo: baja.trim() }).eq("no", s.no).select("no")); if (!r || !r.length) throw new Error("No tienes permiso para darlo de baja."); await ctx.recargarStock(); onClose(); }
      catch (e) { setErr(errTxt(e)); }
    }
    useEffect(() => { cargarManual(); }, [s.no]);
    useEffect(() => { (async () => {
      setP((await leerProductos([s.no]))[0] || {});
      try {
        const v = await q(sb().from("ventas_vehiculo").select("nota").eq("vehiculo_bc_no", s.no).maybeSingle());
        setNota((v && v.nota) || "");
        setHist(await q(sb().from("ventas_vehiculo_historial").select("*").eq("vehiculo_bc_no", s.no).order("fecha", { ascending: false }).limit(50)));
      } catch (e) { setHist([]); }
    })(); }, [s.no]);
    async function guardar(cambios, msg) {
      setErr(""); setOk("");
      try {
        await q(sb().from("ventas_vehiculo").upsert({ vehiculo_bc_no: s.no, ...cambios }, { onConflict: "vehiculo_bc_no" }));
        await ctx.recargarStock(); setOk(msg);
        setHist(await q(sb().from("ventas_vehiculo_historial").select("*").eq("vehiculo_bc_no", s.no).order("fecha", { ascending: false }).limit(50)));
      } catch (e) { setErr(errTxt(e)); }
    }
    const x = { ...(p || {}), ...s }; // datos de la copia de BC + los calculados del stock
    const fila = (l, v, mono) => h("div", { style: { display: "grid", gridTemplateColumns: "150px 1fr", gap: "8px", padding: "3px 0", borderBottom: `1px solid ${T.border}`, fontSize: "12.5px" } },
      h("span", { style: { color: T.inkSoft } }, l), h("span", { style: { fontFamily: mono ? F.mono : "inherit", color: v == null || v === "" ? T.inkFaint : T.ink } }, v == null || v === "" ? "—" : v));
    const bloque = (titulo, ...hijos) => h("div", { style: { minWidth: 0 } }, h("div", { style: { fontSize: "11px", fontWeight: 800, color: T.inkSoft, textTransform: "uppercase", margin: "4px 0 4px" } }, titulo), ...hijos);
    const actual = (ctx.st && ctx.st.stockIdx[s.no]) || s;
    const km = x.kilometros != null ? numES(x.kilometros, 0) + " km" : null;
    // Pagado (Jose 20/12/2026): ocasión 0 € (entrega en pago); alquiler pagado salvo renting; nuevos desde BC y Cetelem
    const tipoV = String(actual.tipo || x.tipo || "").toLowerCase();
    const esNuevoV = tipoV === "nuevo";
    const lq = liq && liq.factura_compra_liquidacion;
    const pagadoTxt = /ocasi/.test(tipoV) ? h("span", { "data-ventas-pagado-ocasion": "1" }, "✔ 0 € · entrega en pago de vehículo comprado")
      : tipoV === "alquiler" ? (actual.pagado_origen === "renting"
          ? h("span", { "data-ventas-pagado-alq": "renting", style: { color: CH.ambar.fg } }, "Renting: hay que liquidarlo en BC antes de venderla")
          : h("span", { "data-ventas-pagado-alq": "si" }, "✔ Pagado"))
      : actual.pagado_origen === "cetelem" ? "✔ Abono total en Cetelem el " + fFecha(actual.fecha_pagado)
      : actual.pagado_origen === "bc_confirming" ? h("span", { "data-ventas-pagado-bc": "confirming" }, "✔ Pagada con confirming, vencido el " + fFecha(actual.fecha_pagado))
      : actual.pagado_origen === "bc_banco" ? h("span", { "data-ventas-pagado-bc": "banco" }, "✔ Pagada por banco el " + fFecha(actual.fecha_pagado) + (liq && liq.factura_compra_banco_liquidacion ? " (" + liq.factura_compra_banco_liquidacion + ")" : ""))
      : esNuevoV ? h("span", { "data-ventas-pagado-bc": lq || "sin_dato" },
          !lq ? (actual.factura_compra_no || x.factura_compra_no ? "No pagado (BC aún no ha dicho si la factura está liquidada)" : "No pagado (sin factura de compra)")
          : lq === "abierta" ? "No pagado: factura pendiente en BC" + (Number(liq.factura_compra_pendiente) ? " · quedan " + eur2(liq.factura_compra_pendiente) : "")
          : lq === "confirming" ? "No pagado aún: confirming que vence el " + fFecha(liq.factura_compra_fecha_liquidacion)
          : lq === "abonada" ? "No pagado: factura anulada con un abono en BC (falta la buena)"
          : lq === "sin_pago" ? "No pagado: factura cerrada en BC sin pago encontrado. Revísalo en BC."
          : "Financiada por Cetelem (la póliza la pagó el " + fFecha(liq.factura_compra_fecha_liquidacion) + "); pagada con el abono total")
      : actual.pagado ? "✔ Pagado" : "—";
    return h(Modal, { T, titulo: [x.marca, x.modelo].filter(Boolean).join(" ") || s.no, onClose, ancho: 1080 },
      h("div", { "data-ventas-veh-detalle": s.no, style: { display: "flex", flexDirection: "column", gap: "10px" } },
        h("div", { style: { display: "flex", gap: "8px", alignItems: "center", flexWrap: "wrap" } },
          h(NivelChip, { s: actual }), h("span", { style: { fontSize: "13px", color: T.inkSoft } }, actual.motivo || ""),
          actual.dias_para_pagar != null && actual.nivel === 2 && actual.grupo === 2 ? h(Chip, { c: actual.dias_para_pagar <= 30 ? "rojo" : "ambar" }, "Pagar antes del " + fFecha(actual.fecha_limite_pago) + " · quedan " + actual.dias_para_pagar) : null,
          h("span", { style: { flex: 1 } }),
          man && puedeEditarManual(ctx, man) ? h("button", { type: "button", "data-ventas-vm-editar": s.no, onClick: () => setEditarMan(true), style: btn(T) }, "Editar datos") : null,
          man && puedeEditarManual(ctx, man) && baja == null ? h("button", { type: "button", "data-ventas-vm-baja": s.no, onClick: () => setBaja(""), style: btn(T) }, "Dar de baja") : null,
          // Retirar del stock (Jose 26/12/2026): administrador, jefe de ventas y gerente; solo los que están a la venta
          puede && !esManual(s.no) && ctx.st && ctx.st.stockIdx[s.no] && !ret ? h("button", { type: "button", "data-ventas-retirar": s.no, onClick: () => { setErr(""); setRet({ motivo: "", nota: "" }); }, style: btn(T) }, "Retirar del stock") : null,
          onNueva ? h("button", { type: "button", onClick: () => { onClose(); onNueva(s.no); }, style: btn(T) }, "+ Oportunidad") : null),
        editarMan ? h(VehiculoManualForm, { ctx, inicial: man, onClose: () => setEditarMan(false), onGuardado: () => { setEditarMan(false); cargarManual(); } }) : null,
        man ? h("div", { "data-ventas-vm-info": "1", style: { fontSize: "12.5px", color: T.inkSoft, background: T.bgAlt, borderRadius: "9px", padding: "8px 10px" } },
          h(Chip, { c: "gris" }, "Alta manual"), " por " + corto(man.created_by) + " el " + fFecha(man.created_at) + ".",
          prop ? h("span", null, " Propietario: ", h("b", { style: { color: T.ink } }, prop.nombre || "(sin nombre)"), " " + [prop.telefono, prop.email].filter(Boolean).join(" · ")) : null,
          man && man.liquidacion != null ? h("span", { "data-ventas-veh-liquidacion": "1" }, " Precio propietario: ", h("b", { style: { color: T.ink } }, eur2(man.liquidacion))) : null) : null,
        baja != null ? h("div", { "data-ventas-vm-baja-form": "1", style: { border: `1px solid ${CH.ambar.bd}`, background: CH.ambar.bg, borderRadius: "10px", padding: "8px", display: "flex", gap: "6px", alignItems: "flex-end", flexWrap: "wrap" } },
          h("div", { style: { flex: "1 1 260px" } }, h(Field, { T, label: "Motivo de la baja (no se borra; sale del stock)" }, h(Txt, { T, value: baja, onChange: setBaja, placeholder: "El propietario lo retira, error de alta…" }))),
          h("button", { type: "button", "data-ventas-vm-baja-ok": "1", onClick: darBaja, style: btn(T, "p") }, "Dar de baja"), h("button", { type: "button", onClick: () => setBaja(null), style: btn(T) }, "Cancelar")) : null,
        ret ? h("div", { "data-ventas-retirar-form": "1", style: { border: `1px solid ${CH.ambar.bd}`, background: CH.ambar.bg, borderRadius: "10px", padding: "10px 12px", display: "flex", flexDirection: "column", gap: "8px", fontSize: "13px", color: CH.ambar.fg } },
          h("b", null, "Retirar del stock"),
          h("div", null, "No se borra nada ni se cambia BC o HQ. Deja de salir en Stock y nadie lo puede elegir hasta que lo recuperes en Stock › «Retirados del stock»."),
          (() => { const ab = cruceVeh(ctx, s.no, null).abiertas; return ab.length ? h("div", { "data-ventas-retirar-ops": "1", style: { fontWeight: 700 } }, "Está en " + ab.length + (ab.length === 1 ? " oportunidad abierta: " : " oportunidades abiertas: ") + ab.map((u) => numOp(u.numero) + " (" + corto(u.responsable_email) + ", " + u.fase_nombre + ")").join(", ") + ". Avisa a su comercial: no se cambian solas.") : null; })(),
          h(ChipsSel, { attr: { "data-ventas-retirar-motivo": "1" }, opts: MOTIVOS_RETIRO, value: ret.motivo, onChange: (v) => setRet({ ...ret, motivo: v }) }),
          h(Field, { T, label: ret.motivo === "otro" ? "Motivo" : "Nota (opcional)" }, h("span", { "data-ventas-retirar-nota": "1" }, h(Txt, { T, value: ret.nota, onChange: (v) => setRet({ ...ret, nota: v || "" }) }))),
          h("div", { style: { display: "flex", gap: "8px" } },
            h("button", { type: "button", "data-ventas-retirar-ok": "1", disabled: retOcup, onClick: retirar, style: btn(T, "p") }, retOcup ? "Retirando…" : "Retirar del stock"),
            h("button", { type: "button", disabled: retOcup, onClick: () => { setRet(null); setErr(""); }, style: btn(T) }, "Cancelar")),
          h(Aviso, { T, tipo: "error" }, err)) : null,
        esAlquiler(x)
          ? h(CuadroAlquiler, { ctx, no: s.no, tipo: tipoComprador, onTipo: onTipoComprador, opId,
              onUsarPrecio: onUsarPrecio ? (precio, txt, ex) => { onUsarPrecio(precio, txt, ex); onClose(); } : null })
          : (() => {
            const pl = precioLista({ ...x, rebu: rb });
            return pl && onUsarPrecio ? h("div", { style: { border: `1px solid ${T.border}`, borderRadius: "10px", padding: "8px 10px", fontSize: "12.5px", display: "flex", gap: "8px", alignItems: "center", flexWrap: "wrap" } },
              "Precio de lista, IVA incl.: ", h("b", null, eurT(pl.precio)), h("span", { style: { color: T.inkSoft } }, "(" + (pl.rebu ? "REBU, PVP de BC = precio final; " : "") + NOTA_PVP + ")"),
              h("button", { type: "button", "data-ventas-veh-usar": pl.etq, onClick: () => { onUsarPrecio(r2(pl.precio), pl.etq, null); onClose(); }, style: { ...btn(T), padding: "1px 8px", fontSize: "11.5px" } }, "Usar")) : null;
          })(),
        h(Grid, { min: 320 },
          bloque("Vehículo",
            fila(esManual(x.no) ? "Código (alta manual)" : "Código BC", x.no, true), fila("Código HQ / matrícula", [x.codigo_ac || x.hq_codigo, x.matricula].filter(Boolean).join(" · "), true), fila("Bastidor", x.bastidor, true),
            fila("Tipo", x.tipo), fila("Carrocería", x.carroceria), fila("Distribución", x.distribucion), fila("Chasis", x.chasis),
            fila("1.ª matriculación", x.fecha_matriculacion ? fFecha(x.fecha_matriculacion) : null), fila("Kilómetros", km), fila("Ubicación", ubicTxt(x.ubicacion)),
            fila("Empresa (BC)", empCorta(x.empresa) || null),
            fila(esRebu(rb) ? "PVP (BC), precio final" : "Precio de venta (BC)", x.precio_venta != null ? eur(x.precio_venta) : null),
            fila("Pedidos (BC)", x.cant_pedido_venta != null || x.cant_pedido_compra != null ? "de venta " + Number(x.cant_pedido_venta || 0) + " · de compra " + Number(x.cant_pedido_compra || 0) : null),
            x.url_hq ? fila("HQ", h("a", { href: x.url_hq, target: "_blank", rel: "noopener" }, "Abrir en HQ")) : null,
            x.hq_fecha_entrada ? fila("Alquiler: entrada en HQ", fFecha(x.hq_fecha_entrada) + " · óptimo " + fFecha(x.alquiler_optimo) + " · límite " + fFecha(x.alquiler_limite)) : null),
          bloque("Coste",
            fila("Coste unitario (BC)", x.coste_unitario != null && Number(x.coste_unitario) ? eur(x.coste_unitario) : null),
            // Jose 20/12/2026: coste unitario + intereses de Cetelem acumulados; margen = PVP de BC sin IVA − los dos costes;
            // % de beneficio sobre el precio de venta
            Number(x.intereses_cetelem) ? fila("Intereses acumulados", eur2(x.intereses_cetelem) + (x.primer_interes ? " · del " + fFecha(x.primer_interes) + " al " + fFecha(x.ultimo_interes) : "")) : null,
            rb ? fila("Régimen de IVA", h("span", { style: { display: "inline-flex", gap: "6px", alignItems: "center", flexWrap: "wrap" } },
              h("b", null, esRebu(rb) ? "REBU (IVA solo del margen)" : rb.rebu ? "REBU, sin factura de compra: se calcula como general" : "General (IVA de todo el precio)"),
              h("span", { style: { color: T.inkFaint } }, rb.origen === "sin_compra" ? "sin factura de compra" : REBU_ORIGEN[rb.origen] || ""),
              puede ? h("div", { "data-ventas-veh-regimen": s.no, style: { width: "150px" } }, h(Sel, { T, value: rb.origen === "manual" ? (rb.rebu ? "rebu" : "general") : null, vacioTxt: "Automático", onChange: cambiarRegimen, options: [["rebu", "REBU"], ["general", "General"]] })) : null)) : null,
            tipoV !== "alquiler" && Number(x.precio_venta) && x.coste_unitario != null ? (() => {
              // REBU: el PVP de BC ya lleva el IVA del margen; se quita antes de calcular el margen (Jose 21/12/2026)
              const dg = esRebu(rb) ? desgloseIva(rb, Number(x.precio_venta)) : null;
              const pv = dg ? dg.precio_sin_iva : Number(x.precio_venta), mg = pv - Number(x.coste_unitario || 0) - Number(x.intereses_cetelem || 0);
              return h(React.Fragment, null,
                dg ? fila("IVA del margen", eur2(dg.iva) + " (margen IVA incl. " + eur2(dg.margen_con_iva) + " ÷ 1,21) · PVP sin IVA " + eur2(pv)) : null,
                fila("Margen", eur2(mg)), fila("% beneficio", (Math.round(mg / pv * 1000) / 10).toLocaleString("es-ES") + " % sobre el precio de venta"));
            })() : null,
            fila("Factura de compra", x.factura_compra_no ? x.factura_compra_no + " · " + fFecha(x.factura_compra_fecha) : null, true),
            fila("Vencimiento factura", x.factura_compra_vencimiento ? fFecha(x.factura_compra_vencimiento) : null),
            fila("Entrada en stock", actual.fecha_stock ? fFecha(actual.fecha_stock) : null),
            fila("Pagado", pagadoTxt),
            esNuevoV ? fila("Cetelem", x.en_cetelem ? "Financiado el " + fFecha(x.fecha_financiacion) : "No está en los extractos") : null,
            x.en_cetelem ? fila("Abono total", x.fecha_abono_total ? fFecha(x.fecha_abono_total) : "Todavía no") : null,
            x.fecha_limite_pago ? fila("Último día para pagar", fFecha(x.fecha_limite_pago) + " (factura de compra + 1 año)") : null),
          /nuevo/i.test(String(x.tipo || "")) ? h(VencimientoVeh, { ctx, no: s.no }) : null),
        h(VentaVeh, { ctx, no: s.no, coste: x.coste_unitario != null ? Number(x.coste_unitario) : null, intereses: Number(x.intereses_cetelem || 0), tipo: actual.tipo || x.tipo, rb }),
        // Jose 20/12/2026: sin bloque «Entrada en stock y pagado» (nada se mete a mano; todo sale de BC, HQ y Cetelem)
        err && !ret ? h(Aviso, { T, tipo: "error" }, err) : null,
        nota ? h("div", { style: { fontSize: "12.5px", color: T.inkSoft } }, h("b", null, "Nota: "), nota) : null,
        hist.length ? h("div", null, h("div", { style: { fontSize: "11px", fontWeight: 800, color: T.inkSoft, textTransform: "uppercase", marginBottom: "4px" } }, "Cambios"),
          hist.map((r) => h("div", { key: r.id, style: { fontSize: "12px", color: T.inkSoft } }, fFechaHora(r.fecha) + " · " + corto(r.autor_email) + " · " + ({ fecha_stock: "Entrada en stock", pagado_manual: "Pagado", nota: "Nota", alta_manual: "Alta manual", fecha_entrada: "Entrada en stock", propietario_ficha_id: "Propietario", baja: "Baja", baja_motivo: "Motivo de baja", sustituido_por: "Pasado a BC", retirado: "Retirado del stock", recuperado: "Recuperado" }[r.campo] || r.campo) + ": " + (r.valor_anterior || "—") + " → " + (r.valor_nuevo || "—")))) : null));
  }

  // Fecha y hora de los datos de BC (Jose 14/12/2026): a la vista de todos. Si la última sincronización falló,
  // el detalle del error solo lo ven admin y gestores (jefe de ventas, gerente, Jose).
  const SYNC_NOMBRE = { bc_productos: "vehículos", bc_compras: "facturas de compra", bc_ventas: "facturas de venta", bc_clientes: "clientes", bc_documentos: "ofertas y pedidos", hq_flota: "flota de HQ" };
  function SyncBC({ ctx }) {
    const { T } = ctx;
    const ver = ctx.rol === "admin" || ctx.gestor;
    const filas = ((ctx.st && ctx.st.sync) || []).filter((r) => SYNC_NOMBRE[r.clave]);
    // Botón «Actualizar vehículos» (Jose 19/12/2026): la misma carga que la diaria, a mano; solo admin y gestores.
    const [act, setAct] = useState(null);   // null | "…" | { ok, txt }
    async function actualizar() {
      setAct("…");
      try {
        const r = await q(sb().functions.invoke("ventas-bc-sync", { body: { vehiculos: true } }));
        if (!r || !r.ok) throw new Error((r && r.error) || "BC no ha respondido");
        if (ctx.recargarStock) await ctx.recargarStock();
        setAct({ ok: true, txt: "Actualizado: " + (r.leidos_bc || 0) + " vehículos leídos de BC" });
      } catch (e) { setAct({ ok: false, txt: "No se pudo actualizar: " + errTxt(e) }); }
    }
    const boton = ver ? h("button", { type: "button", "data-ventas-actualizar-vehiculos": "1", disabled: act === "…", onClick: actualizar, title: "Lee ahora de BC y HQ los vehículos, facturas, ofertas y flota (tarda 2-3 minutos)",
      style: { ...btn(T), padding: "1px 8px", fontSize: "11.5px" } }, act === "…" ? "Actualizando… (2-3 min)" : "Actualizar vehículos desde BC y HQ") : null;
    const aviso = act && act !== "…" ? h(Chip, { c: act.ok ? "verde" : "rojo" }, act.txt) : null;
    if (!filas.length) return ver ? h("span", { style: { display: "inline-flex", gap: "6px", alignItems: "center", marginLeft: "8px" } }, boton, aviso) : null;
    const fallo = (r) => r.ultimo_error && (!r.ultimo_ok || new Date(r.ultimo_intento) > new Date(r.ultimo_ok));
    const prod = filas.find((r) => r.clave === "bc_productos") || filas[0];
    const malas = filas.filter(fallo);
    const bloq = prod.detalle && Number(prod.detalle.bloqueados_por_no_llegar);
    return h("span", { "data-ventas-sync-bc": "1", style: { display: "inline-flex", gap: "6px", alignItems: "center", flexWrap: "wrap", fontSize: "12px", color: T.inkSoft, marginLeft: "8px" } },
      h("span", { title: filas.map((r) => "BC " + SYNC_NOMBRE[r.clave] + ": " + fFechaHora(r.ultimo_ok)).join(" · ") }, "Datos de BC: " + fFechaHora(prod.ultimo_ok)),
      malas.length ? (ver
        ? h(Chip, { c: "rojo" }, malas.map((r) => "Falló " + SYNC_NOMBRE[r.clave] + " " + fFechaHora(r.ultimo_intento) + ": " + String(r.ultimo_error).slice(0, 160)).join(" · "))
        : h(Chip, { c: "ambar" }, "Última actualización con incidencias")) : null,
      ver && bloq ? h(Chip, { c: "ambar" }, bloq + " dejaron de llegar de BC") : null, boton, aviso);
  }

  // Productos nuevos de BC que no entran a la venta porque no tienen temporada: los revisan admin y gestores
  function RevisarBC({ ctx }) {
    const { T } = ctx;
    const [abierto, setAbierto] = useState(() => lsGet("ver_revisar_bc", true));
    useEffect(() => lsSet("ver_revisar_bc", abierto), [abierto]);
    if (!(ctx.rol === "admin" || ctx.gestor) || !ctx.st) return null;
    const lista = ctx.st.revisar || [];
    const td = (c, st) => h("td", { style: { padding: "3px 6px", borderBottom: `1px solid ${T.border}`, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis", ...st } }, c);
    return h("section", { "data-ventas-revisar-bc": "1", style: { ...caja(T), padding: "6px 10px" } },
      h("button", { onClick: () => setAbierto(!abierto), "aria-expanded": abierto, style: { display: "flex", alignItems: "center", gap: "8px", background: "transparent", border: "none", cursor: "pointer", fontFamily: "inherit", padding: 0 } },
        h("span", { style: { color: T.inkSoft, width: "10px", fontSize: "11px" } }, abierto ? "▾" : "▸"),
        h("span", { style: { fontWeight: 800, color: T.ink, fontSize: "13px" } }, "Revisar en BC"),
        h(Chip, { c: lista.length ? "ambar" : "gris" }, String(lista.length)),
        h("span", { style: { fontSize: "12px", color: T.inkSoft } }, "Solo admin y gestores")),
      abierto ? (lista.length
        ? h("div", { style: { maxHeight: "272px", overflowY: "auto", marginTop: "6px" } },
          h("table", { style: { width: "100%", borderCollapse: "collapse", fontSize: "12.5px", tableLayout: "fixed" } },
            h("colgroup", null, ["120px", null, "110px", "90px", "110px", null].map((w, i) => h("col", { key: i, style: w ? { width: w } : null }))),
            h("thead", null, h("tr", null, ["Código BC", "Vehículo", "Empresa", "Ped. compra", "Modificado BC", "Motivo"].map((t) => h("th", { key: t, style: { textAlign: "left", fontSize: "11px", color: T.inkSoft, fontWeight: 700, padding: "4px 6px", borderBottom: `1px solid ${T.border}`, position: "sticky", top: 0, zIndex: 1, background: T.surface } }, t)))),
            h("tbody", null, lista.map((r) => h("tr", { key: r.no + "|" + r.motivo, "data-ventas-revisar": r.no },
              td(r.no, { fontFamily: ctx.F.mono }), td([r.marca, r.modelo].filter(Boolean).join(" ") || r.descripcion || "—"), td(empCorta(r.empresa) || "—"),
              td(r.cant_pedido_compra != null ? String(Number(r.cant_pedido_compra)) : "—"), td(r.modificado_bc ? fFecha(r.modificado_bc) : "—"), td(r.motivo, { color: T.inkSoft }))))))
        : h("div", { style: { fontSize: "12px", color: T.inkFaint, padding: "4px 0 2px 18px" } }, "Nada que revisar: los nuevos de BC tienen temporada y no hay bastidores repetidos.")) : null);
  }

  function StockVender({ ctx, texto, onAbrir, onNueva }) {
    const { T } = ctx;
    const [abierto, setAbierto] = useState(() => lsGet("ver_stock", true));
    const [fNivel, setFNivel] = useState("");
    const [fTipo, setFTipo] = useState("");
    const [verOps, setVerOps] = useState(null);
    const [verVeh, setVerVeh] = useState(null); // vehículo abierto en su ventana (Jose 13/12/2026)
    // Fila de títulos fija al bajar (Jose 21/12/2026): se calcula a mano con la posición en pantalla, sin depender de «sticky»
    const cabRef = useRef(null), listaRef = useRef(null);
    const [fija, setFija] = useState(null); // { left, width } mientras la fila de títulos ha salido por arriba
    useEffect(() => {
      const f = () => {
        const c = cabRef.current, l = listaRef.current;
        if (!c || !l) { setFija(null); return; }
        const rc = c.getBoundingClientRect(), rl = l.getBoundingClientRect();
        const nueva = rc.top < 0 && rl.bottom > rc.height + 20 ? { left: Math.round(rc.left), width: Math.round(rc.width) } : null;
        setFija((x) => (!x && !nueva) || (x && nueva && x.left === nueva.left && x.width === nueva.width) ? x : nueva);
      };
      window.addEventListener("scroll", f, true); window.addEventListener("resize", f); f();
      return () => { window.removeEventListener("scroll", f, true); window.removeEventListener("resize", f); };
    }, []);
    useEffect(() => lsSet("ver_stock", abierto), [abierto]);
    if (ctx.stErr) return h("section", { style: { ...caja(T), padding: "8px 12px", marginBottom: "10px" } }, h(Aviso, { T, tipo: "error" }, "Stock a vender: " + ctx.stErr));
    if (!ctx.st) return h("section", { "data-ventas-stock-cargando": "1", style: { ...caja(T), fontSize: "13px", color: T.inkSoft } }, "Cargando el stock…");
    const tipos = [...new Set(ctx.st.stock.map((s) => s.tipo).filter(Boolean))];
    // Buscador de la barra de arriba en Stock (Jose 23/12/2026): marca, modelo, código, matrícula, nº, bastidor… Cada palabra debe aparecer.
    const palabras = norm(texto).split(/\s+/).filter(Boolean);
    const casa = (s) => { if (!palabras.length) return true;
      const t = norm([s.marca, s.modelo, s.no, s.codigo_ac, s.hq_codigo, s.matricula, s.bastidor, s.descripcion, s.tipo, s.carroceria, s.distribucion, s.ubicacion].filter(Boolean).join(" "));
      return palabras.every((p) => t.includes(p)); };
    const lista = ctx.st.stock.filter((s) => (!fNivel || String(s.nivel || 0) === fNivel) && (!fTipo || s.tipo === fTipo) && casa(s));
    const pill = (on, txt, onClick) => h("button", { type: "button", onClick, "aria-pressed": on, style: { cursor: "pointer", padding: "4px 12px", borderRadius: "999px", fontSize: "12.5px", fontFamily: "inherit", border: `1px solid ${on ? MARCA.secundario : R.bordeHi}`, background: on ? MARCA.secundario : R.card, color: on ? "#FFFFFF" : R.tx } }, txt);
    const th = (t, r) => h("th", { style: { textAlign: r ? "right" : "left", fontSize: "11px", color: R.suave, fontWeight: 700, textTransform: "uppercase", letterSpacing: ".4px", padding: "8px 8px", borderBottom: `1px solid ${R.borde}`, background: R.fila, whiteSpace: "nowrap" } }, t);
    const td = (c, st) => h("td", { style: { padding: "7px 8px", borderBottom: `1px solid ${R.linea}`, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis", ...st } }, c);
    // Un bloque por grupo de prioridad (nivel): se ven 10 vehículos y el resto con scroll dentro del grupo
    const colg = h("colgroup", null, ["92px", "250px", "100px", "110px", "130px", null, "158px", "130px", "92px", "58px", "122px"].map((w, i) => h("col", { key: i, style: w ? { width: w } : null })));
    const cabecera = () => { const f = th;
      return h("thead", null, h("tr", null, f(ctx.st.stock.some((x) => x._grado) ? "Prioridad" : "Nivel"), f("Vehículo"), f("Código"), f("Tipo"), f(h("span", { title: "Alquiler: precio del mes actual para particular (cuadro de precios). Nuevos y ocasión: " + NOTA_PVP + "." }, "Precio IVA incl. ⓘ"), 1), f("Motivo"), f("Fecha clave"), f("Días", 1), f(h("span", { title: "Intereses de Cetelem acumulados" }, "Intereses"), 1), f("Oport.", 1), f(""))); };
    const grupos = [];
    let filas = null;
    for (const s of lista) {
      const g = s._grado ? GRADO[s.nivel || 0] + " · " + GRADO_DESC[s.nivel || 0]
        : s.nivel ? "Nivel " + s.nivel + (s.nivel === 1 ? " · pagados" : s.nivel === 2 ? " · generando coste" : " · aún sin coste") : "Sin nivel · revisar";
      if (!grupos.length || grupos[grupos.length - 1].g !== g) { filas = []; grupos.push({ g, filas, n: 0, niv: s._grado ? s.nivel || 0 : null }); }
      grupos[grupos.length - 1].n++;
      const dias = s.fecha_clave ? diasEntre(s.fecha_clave, hoyISO()) : null;
      const cuentaAtras = s.nivel === 2 && s.grupo === 2 && s.dias_para_pagar != null;
      const cl = s._grado ? claveStock(s) : null;
      const atrasPago = s._grado && [2, 3, 4].includes(s.nivel) && String(s.tipo || "").toLowerCase() === "nuevo" && s.dias_pago != null;
      const usos = ((ctx.st.usoPor[s.no]) || []).filter((u) => !u.anulada && u.estado !== "descartado" && ["abierta", "aplazada"].includes(u.fase_tipo));
      filas.push(h("tr", { key: s.no, "data-ventas-stock": s.no },
        td(h(NivelChip, { s })),
        td(h("button", { type: "button", "data-ventas-stock-ver": s.no, title: "Ver los datos del vehículo", onClick: () => setVerVeh(s), style: { background: "none", border: "none", padding: 0, cursor: "pointer", fontFamily: "inherit", fontSize: "inherit", fontWeight: 700, color: T.ink, textDecoration: "underline", textDecorationColor: T.borderHi, textUnderlineOffset: "3px", maxWidth: "100%", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" } }, [s.marca, s.modelo].filter(Boolean).join(" ") || s.no), { maxWidth: "260px", overflow: "hidden", textOverflow: "ellipsis" }),
        td(esManual(s.no) ? h("span", { title: "Alta manual" }, codVeh(s), " ", h(Chip, { c: "gris" }, "M"))
          : /costa\s*blanca/i.test(s.empresa || "") ? h("span", { title: "Empresa de BC: " + s.empresa }, codVeh(s), " ", h(Chip, { c: "gris" }, "CB")) : codVeh(s), { color: T.inkSoft }),
        td(s.alq && !s._grado ? h("span", null, s.tipo || "—", " ", chipMesAlquiler(s.alq.n, { mes_objetivo: s.alq.mes_objetivo, mes_maximo: s.alq.mes_maximo }))
          : s.venc ? h("span", null, s.tipo || "—", " ", s._grado ? null : chipSemaforo(s.venc), s.prio && s.prio.activo ? h("span", { "data-ventas-vender-primero": s.no, title: "Simulación: comisión " + eur2(s.prio.total) + " al PVP (ordinaria " + eur2(s.prio.a) + ")" }, " ", h(Chip, { c: "verde" }, "★ Vender primero")) : null) : (s.tipo || "—")),
        (() => { const pl = precioLista(s); return h("td", { title: pl ? pl.txt : "", style: { padding: "7px 8px", borderBottom: `1px solid ${R.linea}`, whiteSpace: "nowrap", textAlign: "right", fontVariantNumeric: "tabular-nums" } }, pl ? eurT(pl.precio) : "—"); })(),
        td(h("span", { title: (cl && cl.motivo) || s.motivo || "" }, (cl && cl.motivo) || s.motivo), { color: T.inkSoft, overflow: "hidden", textOverflow: "ellipsis" }),
        cl && cl.fecha ? td(cl.fecha) : td(atrasPago ? "pago definitivo " + fFecha(s.pago_vigente) : s._grado ? (String(s.tipo || "").toLowerCase() === "alquiler" ? "entrada HQ " : "desde ") + fFecha(s.fecha_clave)
          : s.nivel === 1 ? "en stock " + fFecha(s.fecha_clave) : cuentaAtras ? "pagar antes del " + fFecha(s.fecha_limite_pago) : fFecha(s.fecha_clave)),
        cl && cl.dias ? td(cl.dias.txt, { textAlign: "right", color: cl.dias.rojo ? CH.rojo.fg : T.ink, fontWeight: cl.dias.rojo ? 700 : 400 })
        : atrasPago ? td(s.dias_pago < 0 ? "vencido " + (-s.dias_pago) : "quedan " + s.dias_pago, { textAlign: "right", color: s.dias_pago <= 60 ? CH.rojo.fg : T.ink, fontWeight: s.dias_pago <= 60 ? 700 : 400 })
        : s._grado ? td(dias == null ? "—" : String(dias), { textAlign: "right" })
        : cuentaAtras
          // Cetelem (Jose 12/12/2026): cuenta atrás hasta el último día para pagar (un año desde la factura de compra)
          ? td(s.dias_para_pagar < 0 ? "vencido " + (-s.dias_para_pagar) : "quedan " + s.dias_para_pagar, { textAlign: "right", color: s.dias_para_pagar <= 30 ? CH.rojo.fg : T.ink, fontWeight: s.dias_para_pagar <= 30 ? 700 : 400 })
          : td(dias == null ? "—" : (dias > 0 ? "+" : "") + dias, { textAlign: "right", color: dias > 0 && s.nivel === 2 ? CH.rojo.fg : T.ink, fontWeight: dias > 0 && s.nivel === 2 ? 700 : 400 }),
        td(Number(s.intereses_cetelem) ? eur2(s.intereses_cetelem) : "—", { textAlign: "right" }),
        td(usos.length ? h("button", { type: "button", onClick: () => setVerOps(verOps === s.no ? null : s.no), style: { background: "none", border: "none", cursor: "pointer", color: MARCA.principal, fontWeight: 800, textDecoration: "underline", fontFamily: "inherit" } }, String(usos.length)) : "0", { textAlign: "right" }),
        td(h("button", { type: "button", title: "Nueva oportunidad con este vehículo", "data-ventas-stock-nueva": s.no, onClick: () => onNueva(s.no), style: { ...btn(T), padding: "1px 8px", fontSize: "12px" } }, "+ Oportunidad"), { textAlign: "right" })));
      if (verOps === s.no) filas.push(h("tr", { key: s.no + "-ops" }, h("td", { colSpan: 11, style: { padding: "4px 6px 8px 46px", background: T.bgAlt } },
        usos.map((u) => h("div", { key: u.oportunidad_id, onClick: () => onAbrir(u.oportunidad_id), style: { cursor: "pointer", fontSize: "12.5px", padding: "2px 0" } },
          h("b", null, numOp(u.numero)), " · " + corto(u.responsable_email) + " · " + u.fase_nombre)))));
    }
    // Sin overflow oculto: si no, la fila de títulos no puede quedarse fija al bajar (Jose 21/12/2026)
    return h("section", { "data-ventas-stock-bloque": "1", style: { ...caja(T), padding: 0, marginBottom: "10px" } },
      verVeh ? h(VehiculoDetalle, { ctx, s: verVeh, onClose: () => setVerVeh(null), onNueva }) : null,
      h("div", { style: { display: "flex", flexWrap: "wrap", alignItems: "center", gap: "8px", padding: "12px 16px" } },
        h("button", { onClick: () => setAbierto(!abierto), "aria-expanded": abierto, style: { display: "flex", alignItems: "center", gap: "8px", background: "transparent", border: "none", cursor: "pointer", fontFamily: "inherit", padding: 0 } },
          h("span", { style: { color: T.inkSoft, width: "10px", fontSize: "11px" } }, abierto ? "▾" : "▸"),
          h("span", { style: { fontWeight: 800, color: R.tit, fontSize: "15px" } }, "Stock a vender"),
          h(Chip, { c: "gris" }, String(ctx.st.stock.length))),
        h(SyncBC, { ctx }),
        abierto ? h(React.Fragment, null,
          h("span", { style: { fontSize: "12px", color: T.inkSoft, marginLeft: "8px" } }, ctx.st.stock.some((x) => x._grado) ? "Prioridad" : "Nivel"),
          pill(!fNivel, "Todos", () => setFNivel("")), (ctx.st.stock.some((x) => x._grado) ? ["1", "2", "3", "4", "5", "0"] : ["1", "2", "3", "0"]).map((n) => h(React.Fragment, { key: n },
            pill(fNivel === n, ctx.st.stock.some((x) => x._grado) ? GRADO[n] : n === "0" ? "Sin nivel" : n, () => setFNivel(n)))),
          h("span", { style: { fontSize: "12px", color: T.inkSoft, marginLeft: "8px" } }, "Tipo"),
          pill(!fTipo, "Todos", () => setFTipo("")), tipos.map((t) => h(React.Fragment, { key: t }, pill(fTipo === t, t, () => setFTipo(t))))) : null),
      abierto ? h("div", { ref: listaRef },
        // Una sola cabecera de columnas; cada grupo de prioridad es una sección como en la Agenda (rediseño parte 4)
        // Fila de títulos fija arriba al bajar por la página (Jose 21/12/2026: «bloquea esa fila»)
        lista.length ? h("div", { ref: cabRef, style: { visibility: fija ? "hidden" : "visible" } }, h("table", { style: { width: "100%", borderCollapse: "collapse", fontSize: "12.5px", tableLayout: "fixed", borderTop: `1px solid ${R.borde}` } }, colg,
          cabecera())) : null,
        lista.length && fija ? h("div", { "data-ventas-stock-cabecera": "1", style: { position: "fixed", top: 0, left: fija.left + "px", width: fija.width + "px", zIndex: 50, background: R.fila, boxShadow: "0 3px 8px rgba(30,30,30,.12)" } }, h("table", { style: { width: "100%", borderCollapse: "collapse", fontSize: "12.5px", tableLayout: "fixed", borderTop: `1px solid ${R.borde}` } }, colg,
          cabecera())) : null,
        lista.length ? grupos.map((gr) => h("div", { key: gr.g, "data-ventas-stock-grupo": gr.g },
          h("div", { style: { padding: "12px 16px 6px", fontSize: "11.5px", fontWeight: 800, textTransform: "uppercase", letterSpacing: ".5px", color: gr.niv === 1 || gr.niv === 2 ? R.rojo : gr.niv === 3 ? R.ambarTxt : R.suave, display: "flex", gap: "8px", alignItems: "baseline" } },
            gr.g.split(" · ")[0], h("span", { style: { fontWeight: 600, textTransform: "none", letterSpacing: 0, color: R.suave } }, gr.g.split(" · ").slice(1).join(" · ")), h("span", { style: { color: R.suave } }, gr.n)),
          // Sin scroll dentro de cada grupo (Jose 21/12/2026): se baja con la página y la fila de títulos de arriba queda fija
          h("div", { "data-ventas-stock-scroll": "1" },
            h("table", { style: { width: "100%", borderCollapse: "collapse", fontSize: "12.5px", tableLayout: "fixed" } }, colg,
              h("tbody", null, gr.filas)))))
          : h("div", { style: { padding: "0 10px 8px 28px", color: T.inkFaint, fontSize: "12px" } }, "Ningún vehículo a la venta con estos filtros.")) : null);
  }

  // ----- Extractos de Cetelem -----
  const CET_COLS = { financial_date: "fecha_financiacion", start_date: "inicio", end_date: "fin", invoice: "factura", vin: "bastidor", license: "matricula", brand: "marca", model: "modelo", concept: "concepto", initial_amount: "importe_inicial", amount_outstanding: "capital_pendiente", days: "dias", charges: "intereses", type: "tipo_interes", repayment: "abono", client: "cliente", contract_number: "contrato", reason: "motivo", currency: "moneda", sale_condition: "condicion", order_number: "pedido", ci_code: "ci_code" };
  const CET_FECHAS = { fecha_financiacion: 1, inicio: 1, fin: 1 };
  const CET_NUMS = { importe_inicial: 1, capital_pendiente: 1, dias: 1, intereses: 1, tipo_interes: 1, abono: 1 };
  function cetFecha(v) {
    if (v == null || v === "") return null;
    if (typeof v === "number") { const d = window.XLSX.SSF.parse_date_code(v); return d ? d.y + "-" + pad(d.m) + "-" + pad(d.d) : null; }
    if (v instanceof Date) return v.getFullYear() + "-" + pad(v.getMonth() + 1) + "-" + pad(v.getDate());
    const m = String(v).trim().match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})/); if (m) return m[3] + "-" + pad(m[2]) + "-" + pad(m[1]);
    const m2 = String(v).trim().match(/^(\d{4})-(\d{2})-(\d{2})/); if (m2) return m2[0];
    throw new Error("Fecha no reconocida: " + v);
  }
  function cetNum(v) { if (v == null || v === "") return null; if (typeof v === "number") return v; const n = Number(String(v).trim().replace(/\./g, "").replace(",", ".")); return isNaN(n) ? null : n; }
  // Lee un extracto (.xls antiguo o .xlsx): primera hoja, fila 1 = cabeceras de Cetelem
  async function leerExtracto(file) {
    if (!window.XLSX) throw new Error("Falta la librería XLSX (la carga el cockpit).");
    const wb = window.XLSX.read(new Uint8Array(await file.arrayBuffer()), { type: "array" });
    const filas = window.XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { header: 1, raw: true, defval: null });
    const cab = (filas[0] || []).map((x) => String(x == null ? "" : x).trim().toLowerCase());
    const falta = ["invoice", "vin", "start_date", "end_date", "charges", "reason"].filter((c) => !cab.includes(c));
    if (falta.length) throw new Error(file.name + ": no parece un extracto de Cetelem (faltan las columnas " + falta.join(", ") + ")");
    const out = [];
    for (const f of filas.slice(1)) {
      const o = { archivo: file.name };
      cab.forEach((c, i) => { const k = CET_COLS[c]; if (!k) return; const v = f[i]; o[k] = CET_FECHAS[k] ? cetFecha(v) : CET_NUMS[k] ? cetNum(v) : (v == null ? null : String(v).trim() || null); });
      if (o.factura) out.push(o);
    }
    return out;
  }
  function CetelemCarga({ ctx, onCargado }) {
    const { T } = ctx;
    const [movs, setMovs] = useState(null);
    const [res, setRes] = useState(null);
    const [err, setErr] = useState("");
    const [ocupado, setOcupado] = useState(false);
    const [archivos, setArchivos] = useState([]);
    const inputRef = useRef(null);
    async function verArchivos() { try { setArchivos(await q(sb().from("ventas_cetelem_archivo").select("*").order("cargado_at", { ascending: false }).limit(100))); } catch (e) { setErr(errTxt(e)); } }
    useEffect(() => { verArchivos(); }, []);
    async function elegir(files) {
      setErr(""); setRes(null); setMovs(null);
      if (!files || !files.length) return;
      setOcupado(true);
      try {
        let todos = [];
        for (const f of files) todos = todos.concat(await leerExtracto(f));
        if (!todos.length) throw new Error("Los archivos no tienen movimientos.");
        const r = await q(sb().rpc("ventas_cetelem_cargar", { p_movimientos: todos, p_guardar: false }));
        setMovs(todos); setRes(r);
      } catch (e) { setErr(errTxt(e)); }
      setOcupado(false);
    }
    async function grabar() {
      setErr(""); setOcupado(true);
      try {
        const r = await q(sb().rpc("ventas_cetelem_cargar", { p_movimientos: movs, p_guardar: true }));
        setRes(r); setMovs(null); if (inputRef.current) inputRef.current.value = "";
        await verArchivos(); if (r.ok) onCargado && onCargado();
      } catch (e) { setErr(errTxt(e)); }
      setOcupado(false);
    }
    return h("div", { "data-ventas-cetelem": "1", style: { display: "flex", flexDirection: "column", gap: "10px" } },
      h("div", { style: { fontSize: "12.5px", color: T.inkSoft } }, "Sube uno o varios extractos tal como vienen de Cetelem (.xls o .xlsx), en cualquier orden. Cada movimiento se guarda una sola vez aunque venga en varios archivos. Si un movimiento ya cargado llega con importes distintos, no se graba nada."),
      h("input", { ref: inputRef, type: "file", multiple: true, accept: ".xls,.xlsx", disabled: ocupado, onChange: (e) => elegir([...e.target.files]) }),
      ocupado ? h("div", { style: { fontSize: "12.5px", color: T.inkSoft } }, "Procesando…") : null,
      h(Aviso, { T, tipo: "error" }, err),
      res && !res.ok ? h("div", { role: "alert", style: { ...caja(T), borderColor: CH.rojo.bd, background: CH.rojo.bg, color: CH.rojo.fg, fontSize: "13px" } },
        h("b", null, res.mensaje),
        (res.cambiados || []).map((c, i) => h("div", { key: i }, [c.factura, c.bastidor, fFecha(c.inicio) + "–" + fFecha(c.fin), c.motivo, c.archivos].join(" · ")))) : null,
      res && res.ok ? h("div", { "data-ventas-cetelem-res": res.guardado ? "guardado" : "previo", style: { ...caja(T), background: res.guardado ? CH.verde.bg : T.bgAlt, fontSize: "13px" } },
        h("div", { style: { fontWeight: 800, marginBottom: "6px" } }, res.guardado ? "Carga grabada" : "Resumen antes de grabar"),
        h("div", null, "Movimientos leídos: " + res.filas + " · nuevos: " + res.nuevos + " · ya cargados: " + res.repetidos + " · vehículos nuevos: " + res.vehiculos_nuevos + " · intereses nuevos: " + eur2(res.intereses_nuevos)),
        (res.archivos || []).map((a) => h("div", { key: a.nombre, style: { color: T.inkSoft } }, a.nombre + ": " + a.filas + " filas, " + a.nuevos + " nuevas, " + eur2(a.intereses_nuevos))),
        (res.sin_cruce || []).length ? h("div", { style: { color: T.warn, marginTop: "6px" } }, res.sin_cruce.length + " vehículo(s) sin cruce con la copia de BC (por bastidor). Se guardan igual y cruzarán cuando llegue el vehículo: " + res.sin_cruce.slice(0, 8).map((x) => [x.marca, x.modelo, x.bastidor].filter(Boolean).join(" ")).join("; ") + (res.sin_cruce.length > 8 ? "…" : "")) : null,
        !res.guardado ? h("div", { style: { display: "flex", gap: "8px", justifyContent: "flex-end", marginTop: "8px" } },
          h("button", { type: "button", onClick: () => { setRes(null); setMovs(null); if (inputRef.current) inputRef.current.value = ""; }, style: btn(T) }, "Cancelar"),
          h("button", { type: "button", "data-ventas-cetelem-grabar": "1", disabled: ocupado || !res.nuevos, onClick: grabar, style: btn(T, "p") }, res.nuevos ? "Grabar " + res.nuevos + " movimientos nuevos" : "Nada nuevo que grabar")) : null) : null,
      h(Titulo, { T }, "Archivos cargados"),
      archivos.length ? h("div", { style: { maxHeight: "220px", overflowY: "auto" } }, archivos.map((a) => h("div", { key: a.id, style: { display: "grid", gridTemplateColumns: "130px minmax(0,1fr) 90px 90px 110px", gap: "8px", fontSize: "12.5px", padding: "3px 0", borderTop: `1px solid ${T.border}` } },
        h("span", { style: { color: T.inkSoft } }, fFechaHora(a.cargado_at)), h("span", { style: { overflow: "hidden", textOverflow: "ellipsis" } }, a.nombre + " · " + corto(a.cargado_por)),
        h("span", null, a.filas + " filas"), h("span", null, a.nuevos + " nuevas"), h("span", { style: { textAlign: "right" } }, eur2(a.intereses_nuevos)))))
        : h("div", { style: { fontSize: "12.5px", color: T.inkFaint } }, "Ninguno todavía."));
  }

  // Pantalla «Stock» (admin y gestores): fecha de entrada editable, pagado y carga de Cetelem
  // ----- Modelos de interés (Jose 12/12/2026) -----
  // Los nuevos de BC entran solos (marca + modelo sin repetir); alquiler y ocasión no, porque son unidades concretas.
  // Alta a mano para modelos que aún no están en stock (pedidos o sin pedir). Los obsoletos o con errores se
  // desactivan; los duplicados se fusionan con el bueno (sus intereses pasan al bueno). Nunca se borran.
  function ModelosInteres({ ctx }) {
    const { T, cat } = ctx;
    const puede = ctx.rol === "admin" || ctx.gestor;
    const [err, setErr] = useState("");
    const [ok, setOk] = useState("");
    const [txt, setTxt] = useState("");
    const [verInactivos, setVerInactivos] = useState(false);
    const [nuevo, setNuevo] = useState({ marca_id: null, nombre: "", nota: "" });
    const [fusion, setFusion] = useState(null); // { de, en }
    const [abierto, setAbierto] = useState(() => lsGet("ver_modelos", false));
    useEffect(() => lsSet("ver_modelos", abierto), [abierto]);
    async function accion(fn, msg) {
      setErr(""); setOk("");
      try { await fn(); await ctx.recargarCat(); setOk(msg); } catch (e) { setErr(errTxt(e)); }
    }
    const crear = () => {
      if (!nuevo.marca_id || !nuevo.nombre.trim()) return setErr("Elige la marca y escribe el modelo.");
      const clave = (x) => norm(x).replace(/[^a-z0-9]/g, "");
      const ya = cat.modelos.find((m) => String(m.marca_id) === String(nuevo.marca_id) && clave(m.nombre) === clave(nuevo.nombre));
      if (ya) return setErr("Ya existe: " + ya.nombre + (ya.activo ? "" : " (desactivado: reactívalo)"));
      accion(async () => { await q(sb().from("ventas_modelo").insert({ marca_id: Number(nuevo.marca_id), nombre: nuevo.nombre.trim(), nota: nuevo.nota.trim() || null, origen: "manual", orden: 100 })); setNuevo({ marca_id: nuevo.marca_id, nombre: "", nota: "" }); }, "Modelo añadido.");
    };
    const activar = (m, v) => accion(() => q(sb().from("ventas_modelo").update({ activo: v }).eq("id", m.id)), v ? "Modelo reactivado." : "Modelo desactivado (deja de salir en Interés).");
    const fusionar = () => {
      if (!fusion || !fusion.en) return setErr("Elige el modelo bueno.");
      accion(async () => { await q(sb().rpc("ventas_modelo_fusionar", { p_de: fusion.de, p_en: Number(fusion.en) })); setFusion(null); }, "Modelos fusionados: los intereses pasan al bueno.");
    };
    const activos = cat.modelos.filter((m) => m.activo && !m.fusionado_en);
    const lista = cat.modelos
      .filter((m) => verInactivos || (m.activo && !m.fusionado_en))
      .filter((m) => !txt.trim() || norm(cat.nom(m.marca_id) + " " + m.nombre + " " + (m.nota || "")).includes(norm(txt.trim())))
      .sort((a, b) => cat.nom(a.marca_id).localeCompare(cat.nom(b.marca_id), "es") || a.nombre.localeCompare(b.nombre, "es"));
    const sinMarca = (cat.modelosBC && cat.modelosBC.marcas_sin_catalogo) || [];
    const th = (t) => h("th", { style: { textAlign: "left", fontSize: "11px", color: T.inkSoft, padding: "4px 6px", borderBottom: `1px solid ${T.border}`, position: "sticky", top: 0, background: T.surface, zIndex: 1 } }, t);
    const td = (c, st) => h("td", { style: { padding: "3px 6px", borderBottom: `1px solid ${T.border}`, ...st } }, c);
    const mini = (txt2, onClick, extra) => h("button", { type: "button", onClick, style: { ...btn(T), padding: "1px 8px", fontSize: "12px", ...extra } }, txt2);
    return h("section", { "data-ventas-modelos": "1", style: caja(T) },
      h("button", { type: "button", onClick: () => setAbierto(!abierto), "aria-expanded": abierto, style: { display: "flex", alignItems: "center", gap: "8px", background: "transparent", border: "none", cursor: "pointer", fontFamily: "inherit", padding: 0 } },
        h("span", { style: { color: T.inkSoft, width: "10px", fontSize: "11px" } }, abierto ? "▾" : "▸"),
        h("span", { style: { fontWeight: 800, color: T.ink, fontSize: "14px" } }, "Modelos de interés"),
        h(Chip, { c: "gris" }, String(activos.length))),
      abierto ? h("div", { style: { display: "flex", flexDirection: "column", gap: "8px", marginTop: "8px" } },
        h("div", { style: { fontSize: "12px", color: T.inkSoft } }, "Son los modelos que se marcan en «Interés del cliente». Los nuevos de BC entran solos (marca y modelo, sin repetir); alquiler y ocasión no, porque son unidades concretas. Añade a mano los que aún no están en stock (pedidos o sin pedir). Los obsoletos o con errores se desactivan; si hay un duplicado mal escrito, fusiónalo con el bueno. Nunca se borran."),
        sinMarca.length ? h(Aviso, { T, tipo: "error" }, "Marcas de vehículos nuevos de BC que no han podido entrar en la lista de marcas: " + sinMarca.join(", ")) : null,
        err ? h(Aviso, { T, tipo: "error" }, err) : null, ok ? h(Aviso, { T }, ok) : null,
        puede ? h("div", { "data-ventas-modelo-alta": "1", style: { display: "flex", flexWrap: "wrap", gap: "6px", alignItems: "flex-end" } },
          h("div", { style: { width: "170px" } }, h(Lbl, { T }, "Marca"), h(Sel, { T, value: nuevo.marca_id, vacioTxt: "Marca…", onChange: (v) => setNuevo({ ...nuevo, marca_id: v }), options: cat.ops("marca") })),
          h("div", { style: { flex: "1 1 180px" } }, h(Lbl, { T }, "Modelo nuevo"), h(Txt, { T, value: nuevo.nombre, onChange: (v) => setNuevo({ ...nuevo, nombre: v }), placeholder: "Nombre del modelo" })),
          h("div", { style: { flex: "1 1 180px" } }, h(Lbl, { T }, "Nota (opcional)"), h(Txt, { T, value: nuevo.nota, onChange: (v) => setNuevo({ ...nuevo, nota: v }), placeholder: "Pedido, sin pedir, llega en…" })),
          h("button", { type: "button", "data-ventas-modelo-crear": "1", onClick: crear, style: btn(T, "p") }, "Añadir modelo")) : h("div", { style: { fontSize: "12px", color: T.inkFaint } }, "Solo un administrador o un gestor del CRM puede añadir, desactivar o fusionar modelos."),
        h("div", { style: { display: "flex", gap: "10px", alignItems: "center" } },
          h("div", { style: { width: "260px" } }, h(Txt, { T, value: txt, onChange: setTxt, placeholder: "Filtrar modelos…" })),
          h("label", { style: { fontSize: "12px", color: T.inkSoft, display: "flex", gap: "6px", alignItems: "center" } }, h("input", { type: "checkbox", checked: verInactivos, onChange: (e) => setVerInactivos(e.target.checked) }), "Ver también desactivados y fusionados")),
        h("div", { style: { maxHeight: "360px", overflowY: "auto" } }, h("table", { style: { width: "100%", borderCollapse: "collapse", fontSize: "12.5px" } },
          h("thead", null, h("tr", null, th("Marca"), th("Modelo"), th("Origen"), th("Nota"), th("Estado"), th(""))),
          h("tbody", null, lista.map((m) => h("tr", { key: m.id, "data-ventas-modelo": m.id },
            td(cat.nom(m.marca_id)),
            td(h("b", { style: { color: m.activo ? T.ink : T.inkFaint } }, m.nombre)),
            td(h(Chip, { c: m.origen === "bc" ? "azul" : "gris" }, m.origen === "bc" ? "BC (nuevo)" : "Manual")),
            td(m.nota || "", { color: T.inkSoft }),
            td(m.fusionado_en ? "Fusionado en " + (nombreModelo(cat, m.fusionado_en) || "#" + m.fusionado_en) : m.activo ? "Activo" : "Desactivado", { color: m.activo ? T.ink : T.inkSoft }),
            td(!puede || m.fusionado_en ? null
              : fusion && fusion.de === m.id
                ? h("div", { "data-ventas-modelo-fusion": m.id, style: { display: "flex", gap: "4px", alignItems: "center" } },
                  h("div", { style: { width: "220px" } }, h(Sel, { T, value: fusion.en, vacioTxt: "Fusionar con…", onChange: (v) => setFusion({ ...fusion, en: v }),
                    options: activos.filter((x) => x.id !== m.id).sort((a, b) => (a.marca_id === m.marca_id ? 0 : 1) - (b.marca_id === m.marca_id ? 0 : 1) || a.nombre.localeCompare(b.nombre, "es")).map((x) => [x.id, nombreModelo(cat, x.id)]) })),
                  mini("Fusionar", fusionar), mini("Cancelar", () => setFusion(null)))
                : h("div", { style: { display: "flex", gap: "4px", justifyContent: "flex-end" } },
                  m.activo ? mini("Desactivar", () => activar(m, false)) : mini("Reactivar", () => activar(m, true)),
                  m.activo ? mini("Fusionar con…", () => setFusion({ de: m.id, en: null })) : null), { whiteSpace: "nowrap", textAlign: "right" }))))))) : null);
  }

  // Pestaña Stock: lista a vender (cada vehículo abre su ventana con entrada en stock y pagado; Jose 13/12/2026),
  // modelos de interés y carga de extractos de Cetelem.
  // ================= Retirar del stock y traer pedidos de BC (Jose 26/12/2026, script 93) =================
  // Retirar: marca propia del CRM; no borra nada ni toca BC o HQ, y las cargas diarias no lo devuelven.
  const MOTIVOS_RETIRO = [["comprometido_fuera", "Comprometido fuera del CRM"], ["pedido_anulado", "Pedido de compra anulado"], ["error", "Error"], ["otro", "Otro"]];
  function RetiradosStock({ ctx }) {
    const { T } = ctx, puede = ctx.rol === "admin" || ctx.gestor;
    const [filas, setFilas] = useState([]);
    const [abierto, setAbierto] = useState(false);
    const [err, setErr] = useState(""), [ocup, setOcup] = useState("");
    useEffect(() => { let vivo = true; (async () => {
      const r = (await leerSuave(sb().from("ventas_vehiculo_retirado").select("*").is("recuperado_at", null).order("retirado_at", { ascending: false }).limit(500))) || [];
      const p = Object.fromEntries((r.length ? await leerProductos(r.map((x) => x.vehiculo_bc_no)) : []).map((x) => [x.no, x]));
      if (vivo) setFilas(r.map((x) => ({ ...x, p: p[x.vehiculo_bc_no] || { no: x.vehiculo_bc_no } })));
    })(); return () => { vivo = false; }; }, [ctx.st]);
    async function recuperar(no) {
      setErr(""); setOcup(no);
      try { await q(sb().rpc("ventas_vehiculo_recuperar", { p_no: no })); await ctx.recargarStock(); } catch (e) { setErr(errTxt(e)); }
      setOcup("");
    }
    if (!filas.length) return null;
    return h("section", { "data-ventas-retirados": "1", style: { ...caja(T), padding: "6px 10px" } },
      h("button", { type: "button", onClick: () => setAbierto(!abierto), "aria-expanded": abierto, style: { display: "flex", alignItems: "center", gap: "8px", background: "transparent", border: "none", cursor: "pointer", fontFamily: "inherit", padding: 0 } },
        h("span", { style: { color: T.inkSoft, width: "10px", fontSize: "11px" } }, abierto ? "▾" : "▸"),
        h("span", { style: { fontWeight: 800, color: T.ink, fontSize: "13px" } }, "Retirados del stock"), h(Chip, { c: "gris" }, String(filas.length))),
      abierto ? h("div", { style: { marginTop: "6px" } }, h(Aviso, { T, tipo: "error" }, err),
        filas.map((r) => h("div", { key: r.id, "data-ventas-retirado": r.vehiculo_bc_no, style: { display: "flex", gap: "10px", alignItems: "center", padding: "7px 0", borderTop: `1px solid ${T.border}`, fontSize: "13px" } },
          h("div", { style: { flex: 1, minWidth: 0 } }, h("b", null, textoVeh(r.p)),
            h("div", { style: { fontSize: "12px", color: T.inkSoft } }, lbl(MOTIVOS_RETIRO, r.motivo) + (r.nota ? ": " + r.nota : "") + " · " + corto(r.retirado_por) + ", " + fFechaHora(r.retirado_at) + (r.p.con_salida ? " · en BC ya consta su salida" : ""))),
          puede ? h("button", { type: "button", "data-ventas-recuperar": r.vehiculo_bc_no, disabled: !!ocup, onClick: () => recuperar(r.vehiculo_bc_no), style: { ...btn(T), padding: "5px 10px" } }, ocup === r.vehiculo_bc_no ? "Recuperando…" : "Recuperar") : null))) : null);
  }

  // Pedidos de venta abiertos en BC sin oportunidad: lista y, al elegir uno, repaso antes de crear. Solo lee BC.
  function TraerPedidosBC({ ctx, onClose, onAbrir }) {
    const { T } = ctx;
    const [lista, setLista] = useState(null), [err, setErr] = useState("");
    const [ped, setPed] = useState(null), [hecho, setHecho] = useState(null), [ocup, setOcup] = useState(false), [txt, setTxt] = useState("");
    async function cargar() {
      try { setLista(await q(sb().from("ventas_bc_pedido_pendiente").select("*").order("fecha", { ascending: false }).limit(500))); }
      catch (e) { setLista([]); setErr(errTxt(e) + " (¿está ejecutado el script 93?)"); }
    }
    useEffect(() => { cargar(); }, []);
    async function listo(r, p) { setPed(null); await Promise.all([cargar(), ctx.recargar()]); setHecho({ ...r, pedido: p.numero }); }
    async function enlazar(p) {
      if (!window.confirm("¿Enlazar el pedido " + p.numero + " con la oportunidad " + numOp(p.comprometido_en) + "? No cambia su precio, su señal ni su fase.")) return;
      setErr(""); setOcup(true);
      try { await listo(await q(sb().rpc("ventas_pedido_bc_traer", { p_empresa: p.empresa, p_numero: p.numero, p_datos: { oportunidad_id: p.comprometido_id } })), p); } catch (e) { setErr(errTxt(e)); }
      setOcup(false);
    }
    const pal = norm(txt).split(/\s+/).filter(Boolean);
    const vis = (lista || []).filter((p) => { const t = norm([p.numero, p.cliente_nombre, p.cliente_no, p.vehiculo_bc_no, p.codigo_ac, p.matricula, p.marca, p.modelo, p.tipo].filter(Boolean).join(" ")); return pal.every((x) => t.includes(x)); });
    return h(Modal, { T, titulo: ped ? "Traer el pedido " + ped.numero : "Traer pedido de BC", onClose: () => salir(onClose), ancho: 860, fijo: true },
      ped ? h(PedidoBCForm, { key: ped.empresa + ped.numero, ctx, p: ped, onVolver: () => salir(() => setPed(null)), onHecho: (r) => listo(r, ped) })
      : h("div", { "data-ventas-pedidos-bc": "1" },
        h("div", { style: { fontSize: "13px", color: T.inkSoft, marginBottom: "10px" } }, "Pedidos de venta abiertos en BC que aún no tienen oportunidad. Se leen de la copia diaria: si acabas de hacer uno, pulsa antes «Actualizar vehículos desde BC y HQ». Aquí no se cambia nada en BC."),
        hecho ? h("div", { "data-ventas-pedido-hecho": "1", style: { display: "flex", gap: "10px", alignItems: "center", flexWrap: "wrap", border: `1px solid ${CH.verde.bd}`, background: CH.verde.bg, color: CH.verde.fg, borderRadius: "10px", padding: "8px 12px", marginBottom: "10px", fontSize: "13px" } },
          h("b", null, "Pedido " + hecho.pedido + " en la oportunidad " + numOp(hecho.numero) + "."), h("button", { type: "button", onClick: () => onAbrir(hecho.id), style: { ...btn(T), padding: "3px 10px" } }, "Abrir la oportunidad")) : null,
        h(Aviso, { T, tipo: "error" }, err),
        lista == null ? h("div", { style: { fontSize: "13px", color: T.inkSoft } }, "Cargando…")
        : !lista.length ? (err ? null : h("div", { style: { fontSize: "13px", color: T.inkSoft } }, "No queda ningún pedido de BC sin oportunidad."))
        : h(React.Fragment, null,
          h("div", { style: { display: "flex", gap: "10px", alignItems: "center", marginBottom: "6px" } }, h("div", { "data-ventas-pedidos-filtro": "1", style: { flex: 1 } }, h(Txt, { T, value: txt, onChange: (v) => setTxt(v || ""), placeholder: "Filtrar por cliente, vehículo o nº de pedido" })), h("span", { style: { fontSize: "12.5px", color: T.inkSoft } }, vis.length + (vis.length === 1 ? " pedido" : " pedidos"))),
          h("div", { style: { maxHeight: "60vh", overflowY: "auto" } }, vis.map((p) => h("div", { key: p.empresa + p.numero, "data-ventas-pedido": p.numero, style: { display: "flex", gap: "12px", alignItems: "center", padding: "9px 0", borderTop: `1px solid ${T.border}`, fontSize: "13px" } },
            h("div", { style: { flex: 1, minWidth: 0 } },
              h("div", null, h("b", null, p.cliente_nombre || p.cliente_no || "Sin cliente"), " · " + p.numero + " · " + fFecha(p.fecha) + " · " + empCorta(p.empresa)),
              h("div", { style: { color: T.inkSoft } }, p.vehiculo_existe ? textoVeh({ ...p, no: p.vehiculo_bc_no }) : "Vehículo " + (p.vehiculo_bc_no || "sin nº")),
              h("div", { style: { display: "flex", gap: "6px", flexWrap: "wrap", marginTop: "3px" } },
                p.varios ? h(Chip, { c: "ambar" }, "Clientes varios: hay que indicar quién es") : null,
                p.con_salida ? h(Chip, { c: "ambar" }, "En BC ya consta su salida") : null,
                p.retirado ? h(Chip, { c: "gris" }, "Retirado del stock") : null,
                p.comprometido_en ? h(Chip, { c: "azul" }, "Vehículo comprometido en " + numOp(p.comprometido_en)) : null,
                !p.vehiculo_existe ? h(Chip, { c: "rojo" }, "El vehículo no está en la copia de BC: no se puede traer") : null)),
            h("b", { style: { whiteSpace: "nowrap" } }, eurT(p.importe_con_iva)),
            !p.vehiculo_existe ? null : p.comprometido_en ? h("button", { type: "button", "data-ventas-pedido-enlazar": p.numero, disabled: ocup, onClick: () => enlazar(p), style: { ...btn(T), padding: "5px 10px" } }, "Enlazar con " + numOp(p.comprometido_en))
              : h("button", { type: "button", "data-ventas-pedido-traer": p.numero, onClick: () => { setErr(""); setHecho(null); setPed(p); }, style: { ...btn(T, "p"), padding: "5px 14px" } }, "Traer")))))));
  }

  function PedidoBCForm({ ctx, p, onVolver, onHecho }) {
    const { T, cat, ops } = ctx;
    const manana = () => { const d = new Date(); d.setDate(d.getDate() + 1); d.setHours(10, 0, 0, 0); return toLocalInput(d.toISOString()); };
    const [f, setF] = useState(() => ({ nombre: "", telefono: "", email: "", op: "", responsable: "", canal_id: null, centro_id: null, observaciones: "",
      importe: p.importe_con_iva == null ? "" : String(p.importe_con_iva), importe_senal: "", fecha_compromiso: p.fecha || hoyISO(), prox_fecha: manana(), prox_nota: "Seguimiento del pedido" }));
    const [quien, setQuien] = useState(null);   // { tipo: ficha | bc, id, nombre }: elegido entre las coincidencias
    const [coinc, setCoinc] = useState({ fichas: [], bc: [] });
    const [err, setErr] = useState(""), [ocup, setOcup] = useState(false);
    const ini = useRef(JSON.stringify(f));
    const set = (k) => (v) => setF((x) => ({ ...x, [k]: v == null ? "" : v }));
    usePend(JSON.stringify(f) !== ini.current || !!quien, "el pedido que estás trayendo");
    // «Clientes varios»: se busca lo que se escribe. Los demás: fichas del CRM sin vincular con el teléfono o el correo de ese cliente de BC.
    useEffect(() => {
      if (quien || (!p.varios && p.ficha_id)) return;
      let vivo = true;
      const t = setTimeout(async () => { try {
        const r = await buscarCoincidencias(p.varios ? { nombre: f.nombre, telefono: f.telefono, email: f.email } : { telefono: p.cliente_telefono, email: p.cliente_email });
        if (vivo) setCoinc(p.varios ? { fichas: r.fichas, bc: r.bc.filter((b) => b.no !== p.cliente_no) } : { fichas: r.fichas.filter((x) => !x.bc_no), bc: [] });
      } catch (e) { /* sin coincidencias */ } }, 450);
      return () => { vivo = false; clearTimeout(t); };
    }, [f.nombre, f.telefono, f.email, quien]);
    // Oportunidades abiertas que pueden ser esta venta: del mismo cliente, con este vehículo o con el nº puesto en BC
    const fichaSel = quien && quien.tipo === "ficha" ? quien.id : !p.varios ? p.ficha_id : null, bcSel = p.varios ? (quien && quien.tipo === "bc" ? quien.id : null) : p.cliente_no;
    const cand = (ops || []).filter((o) => { const fa = cat.fase[o.fase_id] || {}, bc = o._ficha && o._ficha.bc_no;
      if (!["abierta", "aplazada"].includes(fa.tipo) || fa.compromiso) return false;
      if (!p.varios && bc ? bc !== p.cliente_no : !p.varios && p.ficha_id && o.ficha_id) return false;   // es de otro cliente
      return (fichaSel && o.ficha_id === fichaSel) || (bcSel && bc === bcSel) || (!p.varios && coinc.fichas.some((x) => x.id === o.ficha_id))
        || o.vehiculo_bc_no === p.vehiculo_bc_no || (o._intV || []).includes(p.vehiculo_bc_no) || (p.op_referida && String(o.numero) === String(p.op_referida)); });
    const opSel = cand.find((o) => o.id === f.op) || null;
    async function guardar() {
      const n = (v) => { const x = Number(String(v).replace(",", ".")); return v === "" || v == null || isNaN(x) ? null : x; };
      if (cand.length && !f.op) return setErr("Elige si es una de las oportunidades que ya hay o una nueva.");
      if (!opSel && p.varios && !quien && !f.nombre.trim()) return setErr("El pedido está a «Clientes varios»: indica quién es el cliente.");
      if (!(n(f.importe) > 0)) return setErr("Falta el precio total de la operación.");
      if (n(f.importe_senal) == null || n(f.importe_senal) < 0) return setErr("Falta el importe de la señal (pon 0 si no hay).");
      if (!f.fecha_compromiso) return setErr("Falta la fecha del compromiso.");
      if (!opSel && !f.responsable) return setErr("Elige el comercial.");
      if (!opSel && !f.canal_id) return setErr("Elige el canal de entrada.");
      if (!f.prox_fecha || !f.prox_nota.trim()) return setErr("Indica la próxima acción: fecha y nota.");
      const datos = { importe: n(f.importe), importe_senal: n(f.importe_senal), fecha_compromiso: f.fecha_compromiso, prox_fecha: fromLocalInput(f.prox_fecha), prox_nota: f.prox_nota.trim() };
      if (opSel) datos.oportunidad_id = opSel.id;
      else Object.assign(datos, { responsable: f.responsable, canal_id: f.canal_id, centro_id: f.centro_id || null, observaciones: vacio(f.observaciones.trim()) });
      if (!opSel || !opSel.ficha_id) {
        if (quien) datos[quien.tipo === "ficha" ? "ficha_id" : "cliente_no"] = quien.id;
        else if (p.varios && f.nombre.trim()) datos.nuevo = { nombre: f.nombre.trim(), telefono: f.telefono.trim(), email: f.email.trim() };
      }
      setErr(""); setOcup(true);
      try { const r = await q(sb().rpc("ventas_pedido_bc_traer", { p_empresa: p.empresa, p_numero: p.numero, p_datos: datos })); if (!r || !r.id) throw new Error("No se ha creado"); onHecho(r); }
      catch (e) { setErr(errTxt(e)); setOcup(false); }
    }
    const paso = (t, ...hijos) => h("div", { style: { borderTop: `1px solid ${T.border}`, padding: "12px 0", display: "flex", flexDirection: "column", gap: "8px" } }, h("div", { style: { fontWeight: 800, fontSize: "14px" } }, t), ...hijos);
    const suave = (t) => h("div", { style: { fontSize: "12.5px", color: T.inkSoft } }, t);
    const ambar = (t) => h("div", { style: { fontSize: "12.5px", border: `1px solid ${CH.ambar.bd}`, background: CH.ambar.bg, color: CH.ambar.fg, borderRadius: "8px", padding: "6px 10px" } }, t);
    const usar = (k, nom, sub, x) => h("div", { key: k, style: { display: "flex", gap: "10px", alignItems: "center", fontSize: "13px" } }, h("div", { style: { flex: 1 } }, h("b", null, nom), " ", h("span", { style: { color: T.inkSoft } }, sub)),
      h("button", { type: "button", "data-ventas-pedido-usar": k, onClick: () => { setQuien({ ...x, nombre: nom }); set("op")(""); }, style: { ...btn(T), padding: "3px 10px" } }, "Es este"));
    const datosDe = (x) => [x.movil || x.telefono, x.email].filter(Boolean).join(" · ");
    const parecidos = !quien && (coinc.fichas.length || coinc.bc.length) ? h("div", { "data-ventas-pedido-coinc": "1", style: { display: "flex", flexDirection: "column", gap: "6px" } },
      suave(p.varios ? "Se parecen a estos: comprueba que no sea ninguno." : "En el CRM hay una ficha sin vincular con el mismo teléfono o correo. Si es este cliente, elígela y se vincula; si no, se crea una ficha."),
      coinc.fichas.map((x) => usar("f" + x.id, nombreCli(x), "ficha del CRM · " + datosDe(x), { tipo: "ficha", id: x.id })), coinc.bc.map((b) => usar("b" + b.no, b.nombre, "cliente de BC " + b.no + " · " + datosDe(b), { tipo: "bc", id: b.no }))) : null;
    const elegido = quien ? h("div", { style: { display: "flex", gap: "10px", alignItems: "center", fontSize: "13px" } }, h("b", null, quien.nombre), h("button", { type: "button", onClick: () => { setQuien(null); set("op")(""); }, style: { ...btn(T), padding: "3px 10px" } }, p.varios ? "Cambiar" : "No es este")) : null;
    return h("div", { "data-ventas-pedido-form": p.numero },
      h("div", { style: { fontSize: "13px", paddingBottom: "12px" } }, h("b", null, textoVeh({ ...p, no: p.vehiculo_bc_no })), h("div", { style: { color: T.inkSoft } }, [fFecha(p.fecha), empCorta(p.empresa), p.estado_bc ? "estado en BC: " + p.estado_bc : null].filter(Boolean).join(" · "))),
      p.con_salida ? h("div", { style: { marginBottom: "12px" } }, ambar("En BC este vehículo ya consta como entregado. Tráelo solo si la venta sigue sin factura.")) : null,
      paso("Cliente",
        p.varios ? h(React.Fragment, null, suave("En BC el pedido está a «" + (p.cliente_nombre || "sin cliente") + "». Indica quién es:"),
          quien ? elegido : h(Grid, { min: 180 }, h(Field, { T, label: "Nombre", req: true }, h("span", { "data-ventas-pedido-nombre": "1" }, h(Txt, { T, value: f.nombre, onChange: set("nombre") }))), h(Field, { T, label: "Teléfono" }, h(Txt, { T, type: "tel", value: f.telefono, onChange: set("telefono") })), h(Field, { T, label: "Correo" }, h(Txt, { T, type: "email", value: f.email, onChange: set("email") }))),
          parecidos)
        : h(React.Fragment, null, h("div", { style: { fontSize: "13px" } }, h("b", null, p.cliente_nombre || p.cliente_no), h("span", { style: { color: T.inkSoft } }, " · BC " + p.cliente_no + (p.ficha_id ? " · ya tiene ficha en el CRM" : quien || opSel ? "" : " · se crea su ficha, vinculada con BC"))),
          quien ? h("div", { style: { display: "flex", gap: "8px", alignItems: "center" } }, suave("Se vincula la ficha:"), elegido) : opSel ? null : parecidos)),
      cand.length ? paso("¿Ya estaba en el CRM?", h(ChipsSel, { attr: { "data-ventas-pedido-op": "1" }, opts: [...cand.map((o) => [o.id, numOp(o.numero) + " · " + nombreCli(o._ficha, o._bc) + " · " + (cat.fase[o.fase_id] || {}).nombre + " · " + corto(o.responsable_email)]), ["nueva", "No, crear una nueva"]], value: f.op, onChange: set("op") }),
        opSel ? suave("Pasa a Compromiso con este vehículo y este precio. Siguen su comercial y su historial." + (!p.varios && opSel._ficha && !opSel._ficha.bc_no ? " Su cliente (" + nombreCli(opSel._ficha) + ") queda vinculado con el cliente " + p.cliente_no + " de BC: comprueba que es el mismo." : "")) : null) : null,
      paso("Compromiso", h(Grid, { min: 180 },
        h(Field, { T, label: "Precio total, IVA incluido (€)", req: true }, h("span", { "data-ventas-pedido-importe": "1" }, h(Txt, { T, type: "number", value: f.importe, onChange: set("importe") }))),
        h(Field, { T, label: "Señal (€)", req: true }, h("span", { "data-ventas-pedido-senal": "1" }, h(Txt, { T, type: "number", value: f.importe_senal, onChange: set("importe_senal"), placeholder: "0 si no hay" }))),
        h(Field, { T, label: "Fecha del compromiso", req: true }, h(Txt, { T, type: "date", value: f.fecha_compromiso, onChange: set("fecha_compromiso") }))),
        suave("El precio es el total del pedido con todas sus líneas (vehículo, accesorios y, si lo lleva, el impuesto de matriculación). La fecha es la del pedido y decide en qué mes cuenta para los objetivos.")),
      opSel ? null : paso("Oportunidad", h(Grid, { min: 180 },
        h(Field, { T, label: "Comercial", req: true }, h("span", { "data-ventas-pedido-resp": "1" }, h(Sel, { T, value: f.responsable, onChange: set("responsable"), options: ctx.personas.map((x) => [x.email, x.nombre || corto(x.email)]) }))),
        h(Field, { T, label: "Canal", req: true }, h("span", { "data-ventas-pedido-canal": "1" }, h(Sel, { T, value: f.canal_id, onChange: set("canal_id"), options: cat.ops("canal") }))),
        h(Field, { T, label: "Centro" }, h(Sel, { T, value: f.centro_id, onChange: set("centro_id"), options: cat.ops("centro") }))),
        h(Field, { T, label: "Observaciones" }, h(Txt, { T, rows: 2, value: f.observaciones, onChange: set("observaciones") }))),
      paso("Próxima acción", h(Grid, { min: 220 }, h(Field, { T, label: "Qué hay que hacer", req: true }, h(Txt, { T, value: f.prox_nota, onChange: set("prox_nota") })), h(Field, { T, label: "Cuándo", req: true }, h(Txt, { T, type: "datetime-local", value: f.prox_fecha, onChange: set("prox_fecha") })))),
      h(Aviso, { T, tipo: "error" }, err),
      h("div", { style: { display: "flex", gap: "8px", justifyContent: "flex-end" } }, h("button", { type: "button", disabled: ocup, onClick: onVolver, style: btn(T) }, "Volver a la lista"),
        h("button", { type: "button", "data-ventas-pedido-ok": "1", disabled: ocup, onClick: guardar, style: btn(T, "p") }, ocup ? "Guardando…" : opSel ? "Pasar " + numOp(opSel.numero) + " a Compromiso" : "Crear la oportunidad")));
  }

  function StockPantalla({ ctx, texto, onAbrir, onNueva }) {
    const { T } = ctx;
    const puede = ctx.rol === "admin" || ctx.gestor;
    const [alta, setAlta] = useState(false);
    const [ok, setOk] = useState("");
    const [traer, setTraer] = useState(false);
    return h("div", { style: { display: "flex", flexDirection: "column", gap: "12px" } },
      traer ? h(TraerPedidosBC, { ctx, onClose: () => setTraer(false), onAbrir: (id) => { setTraer(false); onAbrir(id); } }) : null,
      h("div", { style: { display: "flex", gap: "8px", alignItems: "center", flexWrap: "wrap" } },
        puede ? h("button", { type: "button", "data-ventas-traer-pedidos": "1", onClick: () => setTraer(true), title: "Pedidos de venta abiertos en BC que aún no tienen oportunidad", style: btn(T) }, "Traer pedido de BC") : null,
        h("button", { type: "button", "data-ventas-vm-nuevo": "1", onClick: () => { setOk(""); setAlta(true); }, style: btn(T, "p") }, "+ Vehículo a mano"),
        h("span", { style: { fontSize: "12px", color: T.inkSoft } }, "Gestión de venta y vehículos que no llegan de BC o HQ."),
        ok ? h(Chip, { c: "verde" }, ok) : null),
      alta ? h(VehiculoManualForm, { ctx, onClose: () => setAlta(false), onGuardado: (no) => { setAlta(false); setOk("Dado de alta " + no); } }) : null,
      h(ManualesCoinciden, { ctx }),
      h(StockVender, { ctx, texto, onAbrir, onNueva }),
      h(RetiradosStock, { ctx }),
      h(RevisarBC, { ctx }),
      h(ModelosInteres, { ctx }),
      h("section", { style: caja(T) }, h(Titulo, { T }, "Extractos de Cetelem"),
        puede ? h(CetelemCarga, { ctx, onCargado: ctx.recargarStock }) : h("div", { style: { fontSize: "12.5px", color: T.inkSoft } }, "Solo administradores y gestores cargan los extractos.")));
  }

  // ================= pantalla Objetivos (Jose 14/12/2026) =================
  // Nº de compromisos por mes y tipo de vehículo, de toda la empresa (centro y comercial: pendiente de decisión).
  // Ven todos; cambian solo el gerente, el responsable del CRM y admin (ventas_fija_objetivos, script 29).
  // Se edita en la tabla o se sube un Excel con la misma forma; las dos cosas guardan con ventas_objetivos_guardar.
  // Pestaña «Dirección» (Jose 19/12/2026): parámetros de precios de alquiler y comisiones, tramos de incentivo por mes,
  // coeficientes de cumplimiento, comisiones congeladas al facturar (totales por comercial y mes, Excel) e historial de
  // cambios. La ven admin y gestores; solo Dirección (admin, gerente, responsable del CRM) cambia valores (RLS en la BD).
  const PARAM_PCT = ["presupuesto_alrededor_pct", "ahorro_participacion", "interes_bancario_anual", "coste_capital_anual", "tesoreria_120", "tesoreria_90", "tesoreria_60", "tesoreria_30", "tesoreria_limite", "iedmt_tipo", "iedmt_reduccion", "iva", "depreciacion_mes", "exento_pct", "particular_pct_inicial", "particular_pct_final", "comision_base", "comision_mejora",
    "comision_nuevo", "comision_gestion", "ocasion_tope_bajo_objetivo"];
  const PARAM_ORDEN = [
    ["Mano de obra en las ofertas (editable en cada oferta)", ["mo_tarifa_hora", "mo_coste_hora"]],
    ["Filtro por presupuesto (Interés y alta rápida)", ["presupuesto_alrededor_pct"]],
    ["Precio de alquiler", ["iedmt_tipo", "iedmt_reduccion", "iva", "depreciacion_mes", "exencion_meses", "mes_objetivo", "mes_maximo"]],
    ["Reparto del ahorro fiscal (S)", ["particular_pct_inicial", "particular_pct_final", "particular_mes_inicio", "particular_mes_fin", "exento_pct"]],
    ["Comisión de alquiler", ["comision_base", "comision_mejora"]],
    ["Comisión de nuevos, ocasión y gestión", ["comision_nuevo", "ocasion_tope_bajo_objetivo", "comision_gestion"]],
    ["Comparador: comisión actual de alquiler", ["comparador_alquiler_fijo", "comparador_alquiler_mes"]],
    ["Nuevos en stock (simulación): ahorro y tesorería", ["ahorro_participacion", "interes_bancario_anual", "coste_capital_anual", "horizonte_meses", "tesoreria_120", "tesoreria_90", "tesoreria_60", "tesoreria_30", "tesoreria_limite"]],
    ["Vencimientos de nuevos y semáforo", ["pago_definitivo_meses", "prorroga_meses", "semaforo_critico", "semaforo_urgente", "semaforo_preferente", "semaforo_preventivo"]],
    ["Prioridad de venta en Stock (alquiler: mes desde el que sube de grado)", ["prioridad_alquiler_normal", "prioridad_alquiler_prioritario", "prioridad_alquiler_urgente", "prioridad_alquiler_critico"]],
  ];
  const PARAM_TXT = {
    mo_tarifa_hora: "Precio por hora que se cobra al cliente", mo_coste_hora: "Coste por hora del taller",
    iedmt_tipo: "Tipo del IEDMT (Comunidad Valenciana)", iedmt_reduccion: "Reducción del IEDMT (vehículo de alquiler)", iva: "IVA",
    depreciacion_mes: "Depreciación por mes natural", exencion_meses: "Meses hasta cumplir la exención (2 años)", mes_objetivo: "Mes objetivo de venta",
    mes_maximo: "Mes máximo de venta", particular_pct_inicial: "Particular: % de S al cumplir 2 años", particular_pct_final: "Particular: % de S al final",
    particular_mes_inicio: "Particular: mes en que empieza el descuento", particular_mes_fin: "Particular: mes en que llega al final", exento_pct: "Comprador exento: % de S (mínimo)",
    comision_base: "A · Comisión base sobre el neto real", comision_mejora: "C · Comisión sobre la mejora del neto objetivo",
    comision_nuevo: "Nuevos: % del margen actualizado", ocasion_tope_bajo_objetivo: "Ocasión: % máximo vendiendo bajo el PVP",
    comision_gestion: "Gestión de venta: % del margen de intermediación", ahorro_participacion: "C · Parte del ahorro para el comercial", interes_bancario_anual: "Interés anual de la financiación", coste_capital_anual: "Coste anual del capital propio",
    horizonte_meses: "Meses hasta vender la siguiente unidad", tesoreria_120: "D · % del capital con 91-120 días", tesoreria_90: "D · % con 61-90 días", tesoreria_60: "D · % con 31-60 días",
    tesoreria_30: "D · % con 0-30 días", tesoreria_limite: "D · máximo sobre el ahorro que queda",
    pago_definitivo_meses: "Pago definitivo: meses desde la factura de compra", prorroga_meses: "Meses que añade una prórroga concedida",
    semaforo_critico: "Crítico: hasta N días del pago", semaforo_urgente: "Urgente: hasta N días", semaforo_preferente: "Preferente: hasta N días", semaforo_preventivo: "Preventivo: hasta N días",
    comparador_alquiler_fijo: "Fijo por venta", comparador_alquiler_mes: "Por cada mes de adelanto según el cuadro",
  };
  // Comparador histórico (Jose 19/12/2026, script 44): facturas de venta de BC con el sistema actual y el propuesto.
  function ComparadorComisiones({ ctx, cmp, setCmp, desde, setDesde, hasta, setHasta, bloque, th, td, setErr }) {
    const { T } = ctx;
    const [ocupado, setOcupado] = useState(false);
    async function comparar() {
      setErr(""); setOcupado(true);
      try { setCmp(await q(sb().rpc("ventas_comision_comparar", { p_desde: desde, p_hasta: hasta }))); } catch (e) { setErr(errTxt(e) + " (¿está ejecutado el script 44?)"); }
      setOcupado(false);
    }
    const filas = (cmp && cmp.filas) || [];
    const grupo = (m) => (m === "nuevo_pedido" || m === "nuevo_stock" ? "nuevo" : m);
    const G = { nuevo: "Nuevos", ocasion: "Ocasión", alquiler: "Alquiler", gestion: "Gestión de venta", otro: "Otros" };
    const res = {};
    for (const f of filas) {
      const g = grupo(f.modalidad); const x = res[g] || (res[g] = { n: 0, actual: 0, nAct: 0, prop: 0, nProp: 0, precio: 0 });
      x.n++; x.precio += Number(f.precio || 0);
      if (f.comision_actual != null) { x.actual += Number(f.comision_actual); x.nAct++; }
      if (f.comision_propuesta != null) { x.prop += Number(f.comision_propuesta); x.nProp++; }
    }
    function exportar() {
      if (!window.XLSX) return setErr("Falta la librería XLSX (la carga el cockpit).");
      const a = [["Factura", "Fecha", "Vehículo", "Marca", "Modelo", "Tipo", "Precio sin IVA", "Coste BC", "Intereses Cetelem", "Margen", "Días (ocasión)", "Mes (alquiler)", "Meses de adelanto", "%", "Comisión actual", "Comisión propuesta", "Diferencia", "Rendimiento propuesto", "Sin cálculo porque"]];
      for (const f of filas) a.push([f.factura, f.fecha, f.vehiculo, f.marca, f.modelo, MODALIDAD_COM[f.modalidad] || f.modalidad, f.precio, f.coste, f.intereses, f.margen, f.dias, f.mes, f.adelanto, f.porcentaje,
        f.comision_actual, f.comision_propuesta, f.comision_actual != null && f.comision_propuesta != null ? Math.round((f.comision_propuesta - f.comision_actual) * 100) / 100 : "", f.rendimiento, f.motivo || ""]);
      const ws = window.XLSX.utils.aoa_to_sheet(a); const wb = window.XLSX.utils.book_new();
      window.XLSX.utils.book_append_sheet(wb, ws, "Comparador"); window.XLSX.writeFile(wb, "comparador_comisiones_" + desde + "_" + hasta + ".xlsx");
    }
    return bloque("Comparador histórico: sistema actual frente al propuesto",
      h("div", { style: { fontSize: "12px", color: T.inkSoft, marginBottom: "6px", lineHeight: 1.5 } },
        "Facturas de venta de BC con autocaravana. Actual: nuevos y ocasión, 8 % del margen sin intereses; alquiler, fijo + importe por mes de adelanto (el precio de venta corresponde a un mes anterior del cuadro de hoy, como particular); gestión, sin dato. ",
        "Aproximaciones: importe de la factura entera (puede llevar extras), coste unitario de BC de hoy, todos los intereses de Cetelem del bastidor y alquiler como particular. No incluye cambios de comportamiento."),
      h("div", { style: { display: "flex", gap: "8px", alignItems: "center", flexWrap: "wrap", marginBottom: "8px", fontSize: "12.5px", color: T.inkSoft } },
        "Desde", h("input", { type: "date", "data-ventas-cmp-desde": "1", value: desde, onChange: (e) => setDesde(e.target.value), style: { ...inp(T), width: "auto", padding: "2px 6px" } }),
        "hasta", h("input", { type: "date", value: hasta, onChange: (e) => setHasta(e.target.value), style: { ...inp(T), width: "auto", padding: "2px 6px" } }),
        h("button", { type: "button", "data-ventas-cmp-ir": "1", disabled: ocupado, onClick: comparar, style: { ...btn(T, "p"), padding: "2px 12px" } }, ocupado ? "Calculando…" : "Comparar"),
        h("span", { style: { flex: 1 } }),
        filas.length ? h("button", { type: "button", onClick: exportar, style: { ...btn(T), padding: "2px 10px" } }, "Descargar Excel") : null),
      !cmp ? null : !filas.length ? h("div", { style: { fontSize: "12.5px", color: T.inkFaint } }, "No hay facturas con autocaravana en esas fechas.")
        : h("div", { "data-ventas-cmp": "1" },
          h("table", { style: { borderCollapse: "collapse", marginBottom: "10px" } },
            h("thead", null, h("tr", null, th("Tipo"), th("Ventas", "right"), th("Facturado sin IVA", "right"), th("Comisión actual", "right"), th("Comisión propuesta", "right"), th("Diferencia", "right"))),
            h("tbody", null, ...Object.entries(res).map(([g, x]) => h("tr", { key: g },
              td(G[g] || g), td(x.n, "right"), td(eur(x.precio), "right"),
              td(x.nAct ? eur2(x.actual) + (x.nAct < x.n ? " (" + x.nAct + ")" : "") : "—", "right"),
              td(x.nProp ? eur2(x.prop) + (x.nProp < x.n ? " (" + x.nProp + ")" : "") : "—", "right"),
              td(x.nAct && x.nProp ? h("b", { style: { color: x.prop - x.actual > 0 ? CH.rojo.fg : CH.verde.fg } }, (x.prop - x.actual > 0 ? "+" : "") + eur2(x.prop - x.actual)) : "—", "right"))))),
          h("div", { style: { maxHeight: "320px", overflow: "auto" } }, h("table", { style: { borderCollapse: "collapse", width: "100%" } },
            h("thead", null, h("tr", null, th("Fecha"), th("Factura"), th("Vehículo"), th("Tipo"), th("Precio sin IVA", "right"), th("Margen", "right"), th("Días/mes", "right"), th("%", "right"), th("Actual", "right"), th("Propuesta", "right"), th(""))),
            h("tbody", null, ...filas.map((f, i) => h("tr", { key: i },
              td(fFecha(f.fecha)), td(f.factura), td(f.vehiculo + (f.modelo ? " · " + f.modelo : "")), td(MODALIDAD_COM[f.modalidad] || f.modalidad),
              td(eur(f.precio), "right"), td(f.margen == null ? "—" : eur(f.margen), "right"), td(f.dias != null ? f.dias + " d" : f.mes != null ? "mes " + f.mes + (Number(f.adelanto) ? " · " + f.adelanto + " de adelanto" : "") : "—", "right"),
              td(f.porcentaje == null ? "—" : (Math.round(Number(f.porcentaje) * 1000) / 10).toLocaleString("es-ES") + " %", "right"),
              td(f.comision_actual == null ? "—" : eur2(f.comision_actual), "right"), td(f.comision_propuesta == null ? "—" : h("b", null, eur2(f.comision_propuesta)), "right"),
              td(f.motivo || "", "left", { color: T.inkFaint }))))))));
  }

  // IEDMT por comunidad autónoma (script 59). Dirección edita los tipos; cada fila se guarda sola.
  const pctS = (v) => (v == null ? "" : String(Math.round(Number(v) * 100000) / 1000).replace(".", ","));
  const numS = (s) => { const n = Number(String(s).replace(",", ".")); return s === "" || s == null || isNaN(n) ? null : n; };
  function IedmtCcaa({ ctx, th, td, setErr, setMsg, onCambio }) {
    const { T, fijaObj } = ctx;
    const [filas, setFilas] = useState(null); const [ed, setEd] = useState({});   // "ccaa|tramoN" → texto
    async function cargar() { try { setFilas(await q(sb().from("ventas_iedmt_ccaa").select("*").order("orden").order("ccaa"))); } catch (e) { setFilas([]); setErr(errTxt(e) + " (¿falta ejecutar el script 59?)"); } }
    useEffect(() => { cargar(); }, []);
    usePend(Object.keys(ed).length > 0, "los tipos del IEDMT");
    async function guardar(r) {
      setErr(""); setMsg("");
      const cambio = {};
      for (const k of ["tramo1", "tramo2", "tramo3", "tramo4"]) { const t = ed[r.ccaa + "|" + k]; if (t === undefined) continue; const n = numS(t); if (n == null || n < 0 || n > 50) return setErr("Tipo no válido en " + r.ccaa); cambio[k] = n / 100; }
      if (ed[r.ccaa + "|nota"] !== undefined) cambio.nota = ed[r.ccaa + "|nota"].trim() || null;
      try { await q(sb().from("ventas_iedmt_ccaa").update(cambio).eq("ccaa", r.ccaa)); setEd((x) => Object.fromEntries(Object.entries(x).filter(([k]) => !k.startsWith(r.ccaa + "|")))); setMsg("IEDMT de " + r.ccaa + " guardado."); cargar(); onCambio && onCambio(); }
      catch (e) { setErr(errTxt(e)); }
    }
    if (!filas) return h("div", { style: { fontSize: "12.5px", color: T.inkFaint } }, "Cargando…");
    if (!filas.length) return h("div", { style: { fontSize: "12.5px", color: T.inkFaint } }, "Falta ejecutar el script 59.");
    const celda = (r, k, w) => fijaObj
      ? h("input", { "data-ventas-iedmt": r.ccaa + "|" + k, value: ed[r.ccaa + "|" + k] !== undefined ? ed[r.ccaa + "|" + k] : k === "nota" ? (r.nota || "") : pctS(r[k]),
          onChange: (e) => setEd({ ...ed, [r.ccaa + "|" + k]: e.target.value }),
          style: { ...inp(T), width: w || "62px", padding: "2px 6px", textAlign: k === "nota" ? "left" : "right", ...(ed[r.ccaa + "|" + k] !== undefined ? { background: CH.ambar.bg, borderColor: CH.ambar.bd, color: "#1E1E1E", fontWeight: 700 } : {}) } })
      : k === "nota" ? (r.nota || "") : pctS(r[k]) + " %";
    return h("div", null,
      h("div", { style: { fontSize: "12px", color: T.inkSoft, marginBottom: "6px" } }, "Tipo según las emisiones de CO2 (las autocaravanas suelen ir en el último tramo). En la oferta de un nuevo se aplica el de la comunidad del cliente, y se puede cambiar o marcar exento. El alquiler lo paga AC-LLAR: siempre Comunitat Valenciana. Fuente: ",
        h("a", { href: "https://guiafiscal.es/calculadoras/impuesto-matriculacion/", target: "_blank", rel: "noopener", style: { color: T.inkSoft } }, "guiafiscal.es"), " (actualizado 11/11/2026)."),
      h("div", { style: { overflowX: "auto" } }, h("table", { style: { borderCollapse: "collapse" } },
        h("thead", null, h("tr", null, th("Comunidad"), th("Hasta 120 g", "right"), th("120–160 g", "right"), th("160–200 g", "right"), th("200 g o más", "right"), th("Nota"), fijaObj ? th("") : null)),
        h("tbody", null, ...filas.map((r) => { const sucio = Object.keys(ed).some((k) => k.startsWith(r.ccaa + "|"));
          return h("tr", { key: r.ccaa }, td(h("b", null, r.ccaa)), td(celda(r, "tramo1"), "right"), td(celda(r, "tramo2"), "right"), td(celda(r, "tramo3"), "right"), td(celda(r, "tramo4"), "right"),
            td(celda(r, "nota", "260px"), "left", { color: T.inkSoft, whiteSpace: "normal" }),
            fijaObj ? td(sucio ? h("button", { type: "button", onClick: () => guardar(r), style: { ...btn(T, "p"), padding: "0 8px", fontSize: "12px" } }, "Guardar") : null) : null); })))));
  }

  // Promociones del fabricante (script 59): % o importe sobre la factura de compra y parte repercutida al cliente.
  const PROMO_TCLI = { "": "cualquiera", particular: "Particular", empresa: "Empresa", alquilador: "Alquilador" };   // script 63
  // Incentivo extraordinario por oportunidad (Jose 24/12/2026): sale de la ficha y solo está en Dirección. Lo suma la
  // comisión de alquiler (ventas_comision_alq_calc); queda en el historial de la oportunidad. Solo Dirección lo cambia.
  function IncentivoExtraDir({ ctx, th, td, setErr, setMsg }) {
    const { T, fijaObj, personas } = ctx;
    const [filas, setFilas] = useState(null); const [ed, setEd] = useState(null);   // { id, numero, valor, motivo }
    const [num, setNum] = useState("");
    usePend(!!ed, "el incentivo extraordinario");
    const cols = "id,numero,vehiculo_bc_no,responsable_email,incentivo_extra,incentivo_extra_motivo";
    async function cargar() { try { setFilas(await q(sb().from("ventas_oportunidad").select(cols).not("incentivo_extra", "is", null).order("numero", { ascending: false }))); } catch (e) { setFilas([]); setErr(errTxt(e)); } }
    useEffect(() => { cargar(); }, []);
    async function buscar() {
      setErr(""); const n = Number(String(num).replace(/\D/g, ""));
      if (!n) return setErr("Escribe el nº de la oportunidad.");
      try { const r = await q(sb().from("ventas_oportunidad").select(cols).eq("numero", n).limit(1));
        if (!r.length) return setErr("No hay ninguna oportunidad con el nº " + n + ".");
        const x = r[0]; setEd({ id: x.id, numero: x.numero, valor: x.incentivo_extra != null ? String(x.incentivo_extra) : "", motivo: x.incentivo_extra_motivo || "" }); setNum("");
      } catch (e) { setErr(errTxt(e)); }
    }
    async function guardar() {
      setErr(""); setMsg("");
      const v = ed.valor === "" ? null : Number(String(ed.valor).replace(",", "."));
      if (ed.valor !== "" && !isFinite(v)) return setErr("Importe no válido.");
      if (v && !ed.motivo.trim()) return setErr("Indica el motivo del incentivo.");
      try { const r = await q(sb().from("ventas_oportunidad").update({ incentivo_extra: v, incentivo_extra_motivo: v ? ed.motivo.trim() : null }).eq("id", ed.id).select("id"));
        if (!r || !r.length) throw new Error("Sin permiso para cambiarlo.");
        setMsg("Incentivo de la oportunidad " + numOp(ed.numero) + (v ? " guardado." : " quitado.")); setEd(null); cargar();
      } catch (e) { setErr(errTxt(e)); }
    }
    const inpS = { ...inp(T), padding: "2px 6px" };
    return h("div", { "data-ventas-dir-incentivo": "1" },
      h("div", { style: { fontSize: "12px", color: T.inkSoft, marginBottom: "6px" } }, "Importe en € que se suma a la comisión de alquiler de una oportunidad concreta, con su motivo. Queda en el historial de la oportunidad."),
      filas === null ? h("div", { style: { fontSize: "12.5px", color: T.inkFaint } }, "Cargando…")
      : !filas.length ? h("div", { style: { fontSize: "12.5px", color: T.inkFaint, marginBottom: "6px" } }, "Ninguna oportunidad con incentivo extraordinario.")
      : h("table", { style: { borderCollapse: "collapse", marginBottom: "6px" } },
          h("thead", null, h("tr", null, th("Oportunidad"), th("Vehículo"), th("Comercial"), th("Incentivo", "right"), th("Motivo"), fijaObj ? th("") : null)),
          h("tbody", null, ...filas.map((x) => h("tr", { key: x.id },
            td(numOp(x.numero)), td(x.vehiculo_bc_no || "—"), td(nomPersona(personas, x.responsable_email)), td(eur2(x.incentivo_extra), "right"),
            td(x.incentivo_extra_motivo || "—", "left", { whiteSpace: "normal", maxWidth: "280px" }),
            fijaObj ? td(h("button", { type: "button", onClick: () => setEd({ id: x.id, numero: x.numero, valor: String(x.incentivo_extra), motivo: x.incentivo_extra_motivo || "" }), style: { ...btn(T), padding: "0 8px", fontSize: "12px" } }, "Cambiar")) : null)))),
      !fijaObj ? null : ed ? h("div", { style: { display: "flex", gap: "8px", alignItems: "center", flexWrap: "wrap", fontSize: "12.5px", background: T.bgAlt, borderRadius: "8px", padding: "6px 8px" } },
          h("b", null, numOp(ed.numero)), "Importe (€)", h(NumInp, { T, "data-ventas-dir-inc-valor": "1", value: ed.valor, onChange: (v) => setEd({ ...ed, valor: v }), placeholder: "vacío = quitar", style: { ...inpS, width: "110px" } }),
          "Motivo", h("input", { "data-ventas-dir-inc-motivo": "1", value: ed.motivo, onChange: (e) => setEd({ ...ed, motivo: e.target.value }), style: { ...inpS, width: "280px" } }),
          h("button", { type: "button", "data-ventas-dir-inc-ok": "1", onClick: guardar, style: { ...btn(T, "p"), padding: "1px 10px", fontSize: "12px" } }, "Guardar"),
          h("button", { type: "button", onClick: () => setEd(null), style: { ...btn(T), padding: "1px 10px", fontSize: "12px" } }, "Cancelar"))
        : h("div", { style: { display: "flex", gap: "8px", alignItems: "center", flexWrap: "wrap", fontSize: "12.5px" } },
          "Oportunidad nº", h("input", { "data-ventas-dir-inc-num": "1", value: num, onChange: (e) => setNum(e.target.value), onKeyDown: (e) => { if (e.key === "Enter") buscar(); }, style: { ...inpS, width: "90px" } }),
          h("button", { type: "button", "data-ventas-dir-inc-buscar": "1", onClick: buscar, style: { ...btn(T), padding: "1px 10px", fontSize: "12px" } }, "Poner o cambiar incentivo")));
  }

  function Promociones({ ctx, th, td, setErr, setMsg, onCambio }) {
    const { T, fijaObj } = ctx;
    const [filas, setFilas] = useState(null); const [ed, setEd] = useState(null);   // fila en edición (o nueva: id null)
    usePend(!!ed, "la promoción que estás editando");
    async function cargar() { try { setFilas(await q(sb().from("ventas_promocion").select("*").order("activa", { ascending: false }).order("nombre"))); } catch (e) { setFilas([]); setErr(errTxt(e) + " (¿falta ejecutar el script 59?)"); } }
    useEffect(() => { cargar(); }, []);
    const aForm = (r) => ({ id: r.id || null, nombre: r.nombre || "", clase: r.clase || "campana", tipo_cliente: r.tipo_cliente || "", tipo: r.tipo || "pct", valor: r.valor == null ? "" : r.tipo === "importe" ? String(Number(r.valor)).replace(".", ",") : pctS(r.valor),
      repercusion: r.repercusion == null ? "" : pctS(r.repercusion), marcas: r.marcas || "", desde: r.desde || "", hasta: r.hasta || "", activa: r.activa !== false, nota: r.nota || "" });
    async function guardar() {
      setErr(""); setMsg("");
      if (!ed.nombre.trim()) return setErr("Pon el nombre de la promoción.");
      const v = ed.valor === "" ? null : numS(ed.valor), rp = ed.repercusion === "" ? null : numS(ed.repercusion);
      if (ed.valor !== "" && v == null) return setErr("Valor no válido."); if (ed.repercusion !== "" && (rp == null || rp < 0 || rp > 100)) return setErr("La parte repercutida va de 0 a 100 %.");
      if (ed.desde && ed.hasta && ed.hasta < ed.desde) return setErr("«Hasta» no puede ser anterior a «desde».");
      const fila = { nombre: ed.nombre.trim(), ...(filas.length && "clase" in filas[0] ? { clase: ed.clase } : {}), ...(filas.length && "tipo_cliente" in filas[0] ? { tipo_cliente: ed.tipo_cliente || null } : {}), tipo: ed.tipo, valor: v == null ? null : ed.tipo === "pct" ? v / 100 : v, repercusion: rp == null ? null : rp / 100,
        marcas: ed.marcas.trim() || null, desde: ed.desde || null, hasta: ed.hasta || null, activa: ed.activa, nota: ed.nota.trim() || null };
      try { await q(ed.id ? sb().from("ventas_promocion").update(fila).eq("id", ed.id) : sb().from("ventas_promocion").insert(fila)); setEd(null); setMsg("Promoción guardada."); cargar(); onCambio && onCambio(); }
      catch (e) { setErr(errTxt(e)); }
    }
    if (!filas) return h("div", { style: { fontSize: "12.5px", color: T.inkFaint } }, "Cargando…");
    const i = (k, w, extra) => h("input", { "data-ventas-promo": k, value: ed[k], onChange: (e) => setEd({ ...ed, [k]: e.target.value }), style: { ...inp(T), width: w, padding: "2px 6px" }, ...(extra || {}) });
    const valorTxt = (r) => r.valor == null ? h("span", { style: { color: T.warn } }, "por determinar") : r.tipo === "importe" ? eurT(r.valor) : pctS(r.valor) + " % s/ factura de compra";
    return h("div", null,
      h("div", { style: { fontSize: "12px", color: T.inkSoft, marginBottom: "6px" } }, "El fabricante devuelve el % (o el importe) sobre la factura de compra, al final de la campaña o del año: baja el coste del vehículo. Al fabricante se le reclama todo; al cliente solo se le descuenta la parte repercutida. Campaña: Alquiladores, Benidays, ferias… Rappel por objetivos: normalmente 1,5–2 %, distinto por marca (pon la marca)."),
      h("div", { style: { overflowX: "auto" } }, h("table", { style: { borderCollapse: "collapse" } },
        h("thead", null, h("tr", null, th("Promoción"), th("Clase"), th("Solo para clientes"), th("Valor"), th("Repercutido al cliente", "right"), th("Marcas"), th("Vigencia"), th("Activa"), th("Nota"), fijaObj ? th("") : null)),
        h("tbody", null, ...filas.filter((r) => !ed || ed.id !== r.id).map((r) => h("tr", { key: r.id, style: r.activa ? null : { opacity: 0.55 } },
          td(h("b", null, r.nombre)), td(r.clase === "rappel" ? "Rappel por objetivos" : "Campaña"), td(r.tipo_cliente ? h("b", null, PROMO_TCLI[r.tipo_cliente]) : "cualquiera"), td(valorTxt(r)), td(r.repercusion == null ? h("span", { style: { color: T.warn } }, "por determinar") : pctS(r.repercusion) + " %", "right"),
          td(r.marcas || "todas"), td(r.desde || r.hasta ? [r.desde ? "desde " + fFecha(r.desde) : null, r.hasta ? "hasta " + fFecha(r.hasta) : null].filter(Boolean).join(" ") : "siempre"),
          td(r.activa ? "Sí" : "No"), td(r.nota || "", "left", { color: T.inkSoft, whiteSpace: "normal", maxWidth: "240px" }),
          fijaObj ? td(!ed ? h("button", { type: "button", "data-ventas-promo-editar": r.id, onClick: () => setEd(aForm(r)), style: { ...btn(T), padding: "0 8px", fontSize: "12px" } }, "Editar") : null) : null)),
          ed ? h("tr", { key: "ed" },
            td(i("nombre", "150px")),
            td(h("select", { "data-ventas-promo": "clase", value: ed.clase, onChange: (e) => setEd({ ...ed, clase: e.target.value }), style: { ...inp(T), width: "auto", padding: "2px 6px" } }, h("option", { value: "campana" }, "Campaña"), h("option", { value: "rappel" }, "Rappel por objetivos"))),
            td(h("select", { "data-ventas-promo": "tipo_cliente", value: ed.tipo_cliente, onChange: (e) => setEd({ ...ed, tipo_cliente: e.target.value }), style: { ...inp(T), width: "auto", padding: "2px 6px" } }, Object.entries(PROMO_TCLI).map(([v, t]) => h("option", { key: v, value: v }, t)))),
            td(h("span", null, h("select", { value: ed.tipo, onChange: (e) => setEd({ ...ed, tipo: e.target.value }), style: { ...inp(T), width: "auto", padding: "2px 6px", marginRight: "4px" } }, h("option", { value: "pct" }, "% s/ compra"), h("option", { value: "importe" }, "Importe €")), i("valor", "80px", { placeholder: ed.tipo === "pct" ? "3" : "1.000" }))),
            td(h("span", null, i("repercusion", "60px", { placeholder: "90" }), " %"), "right"),
            td(i("marcas", "150px", { placeholder: "vacío = todas" })),
            td(h("span", null, i("desde", "130px", { type: "date" }), " ", i("hasta", "130px", { type: "date" }))),
            td(h("input", { type: "checkbox", checked: ed.activa, onChange: (e) => setEd({ ...ed, activa: e.target.checked }) })),
            td(i("nota", "200px")),
            td(h("span", null, h("button", { type: "button", "data-ventas-promo-ok": "1", onClick: guardar, style: { ...btn(T, "p"), padding: "0 8px", fontSize: "12px" } }, "Guardar"),
              h("button", { type: "button", onClick: () => setEd(null), style: { ...btn(T), padding: "0 8px", fontSize: "12px", marginLeft: "4px" } }, "✕")))) : null))),
      fijaObj && !ed ? h("button", { type: "button", "data-ventas-promo-nueva": "1", onClick: () => setEd(aForm({})), style: { ...btn(T), marginTop: "6px", padding: "1px 10px", fontSize: "12px" } }, "+ Nueva promoción") : null);
  }

  // Dirección (informes: comisiones, prioridad, tesorería, comparador) y Parámetros (Jose 22/12/2026: pantalla propia con
  // todos los valores que se pueden cambiar: los de Dirección + mano de obra, IEDMT por comunidad y promociones).
  function Direccion({ ctx, modo }) {
    const esPar = modo === "parametros";
    const { T, fijaObj, personas, verCom } = ctx;
    const [par, setPar] = useState(null); const [tramos, setTramos] = useState([]); const [coefs, setCoefs] = useState([]);
    const [comis, setComis] = useState([]); const [hist, setHist] = useState([]);
    const [tramosOc, setTramosOc] = useState([]); const [especiales, setEspeciales] = useState([]); const [vencs, setVencs] = useState([]); const [prio, setPrio] = useState([]);
    const [nuevoO, setNuevoO] = useState(null); const [nuevoE, setNuevoE] = useState(null);
    const [vehOc, setVehOc] = useState([]); const [fVenc, setFVenc] = useState(""); const [fSem, setFSem] = useState("");
    const [cmp, setCmp] = useState(null); const [cmpDesde, setCmpDesde] = useState("2024-01-01"); const [cmpHasta, setCmpHasta] = useState(() => hoyISO());
    const [bor, setBor] = useState({});      // cambios sin guardar: "p:clave" | "t:id:campo" | "c:id:campo" → texto
    const [nuevoT, setNuevoT] = useState(null); const [nuevoC, setNuevoC] = useState(null);
    const [desde, setDesde] = useState(() => hoyISO().slice(0, 4) + "-01"); const [hasta, setHasta] = useState(() => hoyISO().slice(0, 7));
    const [err, setErr] = useState(""); const [msg, setMsg] = useState(""); const [ocupado, setOcupado] = useState(false);
    const [reparto, setReparto] = useState([]);   // comisión repartida entre responsables (script 66)
    usePend(Object.keys(bor).length > 0 || !!(nuevoO || nuevoE || nuevoT || nuevoC), esPar ? "Parámetros" : "Dirección");
    async function cargar(limpiar) {   // solo «Guardar» limpia lo escrito: guardar una promoción o un tipo no borra lo demás
      setErr("");
      try {
        const [p, t, c, k, hh, to, es, vv, rep] = await Promise.all([
          q(sb().from("ventas_parametro").select("*").order("clave")),
          q(sb().from("ventas_comision_tramo").select("*").order("tipo_comprador").order("mes_desde")),
          q(sb().from("ventas_comision_coef").select("*").order("cumplimiento_desde", { ascending: false })),
          q(sb().from("ventas_comision").select("*").order("fecha", { ascending: false }).limit(1000)),
          q(sb().from("ventas_parametro_historial").select("*").order("fecha", { ascending: false }).limit(60)),
          leerSuave(sb().from("ventas_comision_ocasion_tramo").select("*").order("dias_desde")),
          leerSuave(sb().from("ventas_comision_especial").select("*").order("desde", { ascending: false })),
          leerSuave(sb().from("ventas_vehiculo_vencimiento").select("*").neq("semaforo", "pagado").order("dias_pago", { ascending: true })),
          leerSuave(sb().from("ventas_comision_reparto").select("oportunidad_id,email,porcentaje").limit(5000)),   // script 66
        ]);
        setVencs(vv || []);
        setPrio((await leerSuave(sb().rpc("ventas_nuevo_prioridad"))) || []);
        // Vehículos de ocasión a la venta para las liquidaciones especiales (PVP y días desde la compra)
        const oc = (await leerSuave(sb().from("ventas_vehiculo_venta").select("no, marca, modelo, precio_venta, tipo").order("tipo").order("no").limit(2000))) || [];
        const nosOc = oc.filter((x) => tipoEsp(x.tipo) === "ocasion").map((x) => x.no);
        const dd = nosOc.length ? ((await leerSuave(sb().from("ventas_vehiculo_datos").select("no, factura_compra_fecha, fecha_stock").in("no", nosOc))) || []) : [];
        const hoyMs = new Date(hoyISO() + "T00:00:00").getTime();
        setVehOc(oc.map((x) => { const d = dd.find((y) => y.no === x.no) || {}; const c = d.factura_compra_fecha || d.fecha_stock;
          return { ...x, dias: c ? Math.round((hoyMs - new Date(String(c).slice(0, 10) + "T00:00:00").getTime()) / 86400000) : null }; }));
        setPar(p || []); setTramos(t || []); setCoefs(c || []); setComis(k || []); setReparto(rep || []); setHist(hh || []); if (limpiar === true) setBor({});
        setTramosOc(to || []); setEspeciales(es || []);
      } catch (e) { setErr(errTxt(e) + " (¿están ejecutado el script 43?)"); }
    }
    useEffect(() => { cargar(); }, []);
    const num = (s) => { const n = Number(String(s).replace(",", ".")); return s === "" || s == null || isNaN(n) ? null : n; };
    const esPct = (k) => PARAM_PCT.includes(k);
    const verPar = (k, v) => (v == null ? "" : esPct(k) ? String(Math.round(Number(v) * 100000) / 1000) : String(Number(v)));
    const pctTxt = (v) => (v == null ? "—" : (Math.round(Number(v) * 1000) / 10).toLocaleString("es-ES") + " %");
    const nCambios = Object.keys(bor).length;
    // Tipo de liquidación especial según el tipo de vehículo: ocasión y nuevo con %, alquiler con € (Jose 19/12/2026)
    const tipoEsp = (t) => { const x = String(t || "").toLowerCase(); return x.startsWith("ocasi") ? "ocasion" : x === "nuevo" ? "nuevo" : x === "alquiler" ? "alquiler" : "otro"; };
    // % ordinario de ocasión según los días desde la compra (tramos de Dirección)
    const pctOcasion = (dias) => { if (dias == null) return null; const t = tramosOc.filter((r) => r.dias_desde <= dias && (r.dias_hasta == null || r.dias_hasta >= dias)).sort((a, b) => b.dias_desde - a.dias_desde)[0]; return t ? Number(t.porcentaje) : null; };
    // Fecha «hasta» de una liquidación especial: plazo en meses desde «desde», u otra fecha elegida
    const hastaEsp = (e) => { if (!e.plazo) return ""; if (e.plazo === "otra") return e.hasta || "";
      const d = new Date((e.desde || hoyISO()) + "T00:00:00"); d.setMonth(d.getMonth() + Number(e.plazo)); d.setDate(d.getDate() - 1);
      return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0"); };
    // El historial guarda la fila entera (JSON): se enseña solo el valor que importa
    const valHist = (t) => {
      if (t == null || t === "") return "—";
      let d; try { d = JSON.parse(t); } catch (e) { return String(t).slice(0, 60); }
      if (!d || typeof d !== "object") return String(t).slice(0, 60);
      if (d.valor != null) return esPct(d.clave) ? pctTxt(d.valor) : String(d.valor);
      if (d.importe != null) return "meses " + d.mes_desde + (d.mes_hasta == null ? " en adelante" : "–" + d.mes_hasta) + ": " + eur(d.importe);
      if (d.coeficiente != null) return "desde " + pctTxt(d.cumplimiento_desde) + " → " + d.coeficiente;
      if (d.dias_desde != null) return "días " + d.dias_desde + (d.dias_hasta == null ? " en adelante" : "–" + d.dias_hasta) + ": " + pctTxt(d.porcentaje);
      if (d.vehiculo_bc_no) return d.vehiculo_bc_no + ": " + (d.importe != null ? "+" + eur2(d.importe) : pctTxt(d.porcentaje)) + " · " + (d.motivo || "");
      return String(t).slice(0, 60);
    };
    async function guardar() {
      setErr(""); setMsg(""); setOcupado(true);
      try {
        const yoE = ctx.yo || null;
        for (const [key, txt] of Object.entries(bor)) {
          const [tipo, id, campo] = key.split(":");
          const n = num(txt);
          if (tipo === "p") {
            if (n == null) throw new Error("Valor vacío en " + (PARAM_TXT[id] || id));
            const r = await q(sb().from("ventas_parametro").update({ valor: esPct(id) ? n / 100 : n, updated_at: new Date().toISOString(), updated_by: yoE }).eq("clave", id).select("clave"));
            if (!r || !r.length) throw new Error("Sin permiso para cambiar parámetros (solo Dirección).");
          } else {
            const tabla = tipo === "t" ? "ventas_comision_tramo" : tipo === "o" ? "ventas_comision_ocasion_tramo" : "ventas_comision_coef";
            const val = campo === "cumplimiento_desde" || campo === "porcentaje" ? (n == null ? null : n / 100) : n;
            if (val == null && campo !== "mes_hasta" && campo !== "dias_hasta") throw new Error("Hay un valor vacío en la tabla.");
            const r = await q(sb().from(tabla).update({ [campo]: val, updated_at: new Date().toISOString(), updated_by: yoE }).eq("id", id).select("id"));
            if (!r || !r.length) throw new Error("Sin permiso para cambiarlo (solo Dirección).");
          }
        }
        setMsg("Guardado. Se aplica a los cálculos desde ahora; las comisiones ya congeladas no cambian."); await cargar(true); if (ctx.recargarStock) ctx.recargarStock();
      } catch (e) { setErr(errTxt(e)); }
      setOcupado(false);
    }
    async function insertar(tabla, fila, limpiar) {
      setErr(""); setMsg("");
      try { await q(sb().from(tabla).insert({ ...fila, updated_by: ctx.yo || null })); limpiar(null); await cargar(); } catch (e) { setErr(errTxt(e)); }
    }
    async function borrar(tabla, id) {
      setErr(""); setMsg("");
      try { const r = await q(sb().from(tabla).delete().eq("id", id).select("id")); if (!r || !r.length) throw new Error("Sin permiso para borrarlo."); await cargar(); } catch (e) { setErr(errTxt(e)); }
    }
    const inpS = (w) => ({ ...inp(T), width: w || "90px", padding: "2px 6px", textAlign: "right" });
    const celdaEd = (key, valorOrig, w) => fijaObj
      ? h("input", { "data-ventas-dir": key, value: bor[key] !== undefined ? bor[key] : valorOrig, onChange: (e) => setBor({ ...bor, [key]: e.target.value }),
          style: { ...inpS(w), ...(bor[key] !== undefined ? { background: CH.ambar.bg, borderColor: CH.ambar.bd, color: "#1E1E1E", fontWeight: 700 } : {}) } })
      : h("span", null, valorOrig === "" ? "—" : valorOrig);
    const th = (t, al) => h("th", { style: { textAlign: al || "left", fontSize: "11.5px", color: T.inkSoft, fontWeight: 700, padding: "4px 8px", borderBottom: `1px solid ${T.border}`, position: "sticky", top: 0, zIndex: 1, background: T.surface, whiteSpace: "nowrap" } }, t);
    const td = (c, al, st) => h("td", { style: { textAlign: al || "left", padding: "6px 8px", borderBottom: `1px solid ${R.linea}`, fontSize: "12.5px", whiteSpace: "nowrap", ...(st || {}) } }, c);
    const bloque = (titulo, ...hijos) => h("section", { style: { ...caja(T), marginBottom: "10px" } },
      h("div", { style: { fontSize: "15px", fontWeight: 800, color: esOscuro(T) ? T.ink : MARCA.secundario, marginBottom: "8px" } }, titulo), ...hijos);
    if (err && !par) return h(Aviso, { T, tipo: "error" }, err);
    if (!par) return h("div", { style: { color: T.inkSoft, padding: "20px" } }, "Cargando Dirección…");
    const pIdx = Object.fromEntries(par.map((p) => [p.clave, p]));
    const sinOrden = par.filter((p) => p.clave !== "comisiones_visibles" && !PARAM_ORDEN.some(([, ks]) => ks.includes(p.clave)));
    // Comisiones congeladas en el periodo
    const enPer = comis.filter((c) => { const m = String(c.fecha || c.calculada_at || "").slice(0, 7); return m >= desde && m <= hasta; });
    const det = (c, k) => Number((c.detalle || {})[k] || 0);
    // Totales por comercial y tipo de venta (alquiler, nuevos, ocasión, gestión)
    const grupoCom = (c) => { const m = (c.detalle || {}).modalidad || "alquiler"; return m === "nuevo_pedido" || m === "nuevo_stock" ? "nuevo" : m; };
    const vacio = () => ({ n: 0, alquiler: 0, nuevo: 0, ocasion: 0, gestion: 0, x: 0, t: 0 });
    const porCom = {};
    const repDe = {}; for (const r of reparto) (repDe[r.oportunidad_id] = repDe[r.oportunidad_id] || []).push(r);
    const partes = (c) => (repDe[c.oportunidad_id] && repDe[c.oportunidad_id].length ? repDe[c.oportunidad_id].map((r) => [r.email, Number(r.porcentaje) / 100]) : [[c.responsable_email || "—", 1]]);
    for (const c of enPer) for (const [e, f] of partes(c)) {
      const x = porCom[e] || (porCom[e] = vacio()); const g = grupoCom(c);
      x.n += f; x[g] = (x[g] || 0) + f * (Number(c.comision_total || 0) - det(c, "incentivo_extra")); x.x += f * det(c, "incentivo_extra"); x.t += f * Number(c.comision_total || 0);
    }
    const tot = Object.values(porCom).reduce((s, x) => { const r = { ...s }; for (const k of Object.keys(r)) r[k] += x[k] || 0; return r; }, vacio());
    function exportar() {
      if (!window.XLSX) return setErr("Falta la librería XLSX (la carga el cockpit).");
      const filas = [["Fecha factura", "Comercial", "Vehículo", "Tipo de venta", "Comprador (alquiler)", "Mes (alquiler)", "Días (ocasión)", "Precio real sin IVA", "Coste / liquidación", "Margen o neto real", "Neto objetivo (alquiler)", "Cumplimiento", "%", "A base (alquiler)", "B incentivo mes", "C mejora", "Extra", "Comisión total", "Congelada"]];
      for (const c of enPer) { const d = c.detalle || {}; const m = d.modalidad || "alquiler";
        filas.push([c.fecha, nomPersona(personas, c.responsable_email), c.vehiculo_bc_no, MODALIDAD_COM[m] || m, d.tipo_comprador || "", d.mes_venta ?? "", d.dias ?? "", d.precio_real,
          m === "gestion" ? d.liquidacion : d.coste ?? "", m === "alquiler" ? d.neto_real : d.margen, d.neto_objetivo ?? "", d.cumplimiento ?? "", d.porcentaje ?? "",
          d.comision_base ?? "", d.incentivo_temporal_efectivo ?? "", d.comision_mejora ?? "", d.incentivo_extra || 0, c.comision_total, String(c.calculada_at || "").slice(0, 10)]); }
      const ws = window.XLSX.utils.aoa_to_sheet(filas); const wb = window.XLSX.utils.book_new();
      window.XLSX.utils.book_append_sheet(wb, ws, "Comisiones"); window.XLSX.writeFile(wb, "comisiones_" + desde + "_" + hasta + ".xlsx");
    }
    const tramosDe = (t) => tramos.filter((r) => r.tipo_comprador === t);
    const tablaTramos = (t) => h("div", { style: { flex: "1 1 300px" } },
      h("div", { style: { fontWeight: 700, fontSize: "12.5px", marginBottom: "4px" } }, TIPO_COMPRADOR[t]),
      h("table", { style: { borderCollapse: "collapse" } },
        h("thead", null, h("tr", null, th("Desde mes", "right"), th("Hasta mes", "right"), th("Importe (€)", "right"), fijaObj ? th("") : null)),
        h("tbody", null, ...tramosDe(t).map((r) => h("tr", { key: r.id },
          td(celdaEd("t:" + r.id + ":mes_desde", String(r.mes_desde), "60px"), "right"),
          td(celdaEd("t:" + r.id + ":mes_hasta", r.mes_hasta == null ? "" : String(r.mes_hasta), "60px"), "right"),
          td(celdaEd("t:" + r.id + ":importe", String(Number(r.importe)), "80px"), "right"),
          fijaObj ? td(h("button", { type: "button", "data-ventas-dir-borrar-tramo": r.id, onClick: () => borrar("ventas_comision_tramo", r.id), style: { ...btn(T), padding: "0 8px", fontSize: "12px" } }, "Quitar")) : null)),
          fijaObj ? (nuevoT && nuevoT.tipo === t
            ? h("tr", null,
              td(h("input", { value: nuevoT.desde, onChange: (e) => setNuevoT({ ...nuevoT, desde: e.target.value }), style: inpS("60px") }), "right"),
              td(h("input", { value: nuevoT.hasta, onChange: (e) => setNuevoT({ ...nuevoT, hasta: e.target.value }), style: inpS("60px"), placeholder: "sin fin" }), "right"),
              td(h("input", { value: nuevoT.importe, onChange: (e) => setNuevoT({ ...nuevoT, importe: e.target.value }), style: inpS("80px") }), "right"),
              td(h("span", null,
                h("button", { type: "button", "data-ventas-dir-tramo-ok": t, onClick: () => { const d0 = num(nuevoT.desde), im = num(nuevoT.importe); if (d0 == null || im == null) return setErr("Indica el mes desde y el importe."); insertar("ventas_comision_tramo", { tipo_comprador: t, mes_desde: d0, mes_hasta: num(nuevoT.hasta), importe: im }, setNuevoT); }, style: { ...btn(T, "p"), padding: "0 8px", fontSize: "12px" } }, "Añadir"),
                h("button", { type: "button", onClick: () => setNuevoT(null), style: { ...btn(T), padding: "0 8px", fontSize: "12px", marginLeft: "4px" } }, "✕"))))
            : h("tr", null, h("td", { colSpan: 4, style: { padding: "4px 8px" } }, h("button", { type: "button", "data-ventas-dir-tramo-nuevo": t, onClick: () => setNuevoT({ tipo: t, desde: "", hasta: "", importe: "" }), style: { ...btn(T), padding: "1px 10px", fontSize: "12px" } }, "+ Tramo")))) : null)));
    // Parámetros por materias con títulos (Jose 24/12/2026)
    const grupoPar = (titulos) => PARAM_ORDEN.filter(([t]) => titulos.includes(t));
    const tablasPar = (grp) => (
        h("div", { style: { display: "flex", gap: "16px", flexWrap: "wrap" } },
          ...grp.map(([tit, ks]) => h("div", { key: tit, style: { flex: "1 1 320px" } },
            h("div", { style: { fontWeight: 700, fontSize: "12.5px", marginBottom: "4px" } }, tit),
            h("table", { style: { borderCollapse: "collapse", width: "100%" } }, h("tbody", null, ...ks.filter((k) => pIdx[k]).map((k) => h("tr", { key: k },
              td(h("span", { title: pIdx[k].descripcion || k }, PARAM_TXT[k] || pIdx[k].descripcion || k), "left", { whiteSpace: "normal" }),
              td(h("span", null, celdaEd("p:" + k, verPar(k, pIdx[k].valor)), esPct(k) ? " %" : k.startsWith("comparador_") ? " €" : k.startsWith("mo_") ? " €/h" : k.startsWith("semaforo_") ? " días" : k.includes("mes") ? " meses" : ""), "right")))))))));
    const tituloPar = (t) => h("h3", { "data-ventas-par-materia": t, style: { fontSize: "17px", fontWeight: 800, color: T.ink, margin: "16px 0 8px", paddingBottom: "4px", borderBottom: "2px solid " + MARCA.principal } }, t);
    return h("div", { "data-ventas-direccion": esPar ? "parametros" : "informes" },
      !esPar ? null : h("div", { style: { display: "flex", gap: "8px", alignItems: "center", flexWrap: "wrap", marginBottom: "10px" } },
        h("div", { style: { fontSize: "13px", color: T.inkSoft, flex: 1 } }, fijaObj ? "Puedes cambiar los valores (Dirección). Los cambios quedan en el historial y se aplican a los cálculos desde ese momento; las comisiones congeladas al facturar no cambian."
          : "Solo consulta: los valores los cambia Dirección (gerente, responsable del CRM o administrador)."),
        fijaObj && nCambios ? h("button", { type: "button", "data-ventas-dir-guardar": "1", disabled: ocupado, onClick: guardar, style: btn(T, "p") }, "Guardar " + nCambios + (nCambios === 1 ? " cambio" : " cambios")) : null,
        fijaObj && nCambios ? h("button", { type: "button", onClick: () => setBor({}), style: btn(T) }, "Descartar") : null),
      err ? h("div", { style: { marginBottom: "8px" } }, h(Aviso, { T, tipo: "error" }, err)) : null,
      msg ? h("div", { style: { marginBottom: "8px" } }, h(Aviso, { T, tipo: "ok" }, msg)) : null,
      // Interruptor temporal de comisiones (Jose 20/12/2026, script 52)
      esPar ? null : (() => {
        const pv = (par || []).find((x) => x.clave === "comisiones_visibles");
        if (!pv) return null;
        const vis = Number(pv.valor) === 1;
        return h("div", { "data-ventas-dir-comvis": vis ? "1" : "0", style: { display: "flex", gap: "10px", alignItems: "center", flexWrap: "wrap", marginBottom: "10px", padding: "8px 10px", borderRadius: "10px", border: `1px solid ${vis ? T.border : CH.ambar.bd}`, background: vis ? T.surface : CH.ambar.bg, fontSize: "13px", color: "#1E1E1E" } },
          h("b", null, vis ? "Comisiones visibles para comerciales y jefe de ventas" : "Comisiones ocultas: solo las ve Dirección"),
          fijaObj ? h("button", { type: "button", "data-ventas-dir-comvis-cambiar": "1", disabled: ocupado, onClick: async () => {
            setErr(""); setOcupado(true);
            try { await q(sb().from("ventas_parametro").update({ valor: vis ? 0 : 1 }).eq("clave", "comisiones_visibles")); await cargar(); setMsg(vis ? "Comisiones ocultas para comerciales y jefe de ventas." : "Comisiones visibles para todos."); }
            catch (e) { setErr(errTxt(e)); }
            setOcupado(false);
          }, style: btn(T) }, vis ? "Ocultarlas" : "Mostrarlas") : null);
      })(),
      !verCom && !esPar ? h("div", { style: { fontSize: "12.5px", color: T.inkFaint, marginBottom: "10px" } }, "Las comisiones están en revisión: de momento solo las ve Dirección.") : null,
      esPar ? null : !verCom ? null : bloque("Comisiones de alquiler congeladas al facturar",
        h("div", { style: { display: "flex", gap: "8px", alignItems: "center", flexWrap: "wrap", marginBottom: "6px", fontSize: "12.5px", color: T.inkSoft } },
          "Desde", h(MesAnoSel, { T, valor: desde, onCambio: setDesde, dataKey: "desde" }),
          "hasta", h(MesAnoSel, { T, valor: hasta, onCambio: setHasta, dataKey: "hasta" }),
          h("span", { style: { flex: 1 } }),
          h("button", { type: "button", "data-ventas-dir-excel": "1", onClick: exportar, disabled: !enPer.length, style: { ...btn(T), padding: "2px 10px" } }, "Descargar Excel")),
        !enPer.length ? h("div", { style: { fontSize: "12.5px", color: T.inkFaint } }, "No hay comisiones congeladas en el periodo (se congelan al pasar la oportunidad a Facturada).")
          : h("div", { style: { overflowX: "auto" } }, h("table", { style: { borderCollapse: "collapse", minWidth: "640px" } },
            h("thead", null, h("tr", null, th("Comercial"), th("Ventas", "right"), th("Alquiler", "right"), th("Nuevos", "right"), th("Ocasión", "right"), th("Gestión", "right"), th("Extra", "right"), th("Total", "right"))),
            h("tbody", null, ...Object.entries(porCom).sort((a, b) => b[1].t - a[1].t).map(([e, x]) => h("tr", { key: e },
              td(nomPersona(personas, e)), td(String(Math.round(x.n * 100) / 100).replace(".", ","), "right"), td(eur2(x.alquiler), "right"), td(eur2(x.nuevo), "right"), td(eur2(x.ocasion), "right"), td(eur2(x.gestion), "right"), td(eur2(x.x), "right"), td(h("b", null, eur2(x.t)), "right"))),
              h("tr", null, td(h("b", null, "Total")), td(h("b", null, String(Math.round(tot.n * 100) / 100).replace(".", ",")), "right"), td(eur2(tot.alquiler), "right"), td(eur2(tot.nuevo), "right"), td(eur2(tot.ocasion), "right"), td(eur2(tot.gestion), "right"), td(eur2(tot.x), "right"),
                td(h("b", { style: { color: MARCA.principal } }, eurT(tot.t)), "right")))))),
      esPar ? null : !verCom ? null : bloque("Nuevos en stock · prioridad de venta (simulación al PVP, hoy)",
        h("div", { style: { fontSize: "12px", color: T.inkSoft, marginBottom: "6px" } }, "Unidades equivalentes = misma marca, modelo y distribución. Comisión ordinaria A (8 % del margen) + B compensación + C ahorro + D tesorería. B, C y D aún no se pagan."),
        !prio.length ? h("div", { style: { fontSize: "12.5px", color: T.inkFaint } }, "No hay grupos de nuevos equivalentes en stock.")
          : h("div", { style: { overflowX: "auto" } }, h("table", { "data-ventas-dir-prio": "1", style: { borderCollapse: "collapse", width: "100%" } },
            h("thead", null, h("tr", null, th("Grupo"), th("Unidad"), th("Semáforo"), th("A", "right"), th("B", "right"), th("C", "right"), th("D", "right"), th("Total", "right"), th("Mejora AC-LLAR", "right"), th(""))),
            h("tbody", null, ...prio.map((r) => h("tr", { key: r.no },
              td(r.grupo, "left", { whiteSpace: "normal", maxWidth: "220px" }), td(r.no), td(chipSemaforo({ semaforo: r.semaforo, dias_pago: r.dias_pago })),
              td(eur2(r.a), "right"), td(eur2(r.b), "right"), td(eur2(r.c), "right"), td(eur2(r.d), "right"), td(h("b", null, eurT(r.total)), "right"),
              td(r.mejora == null ? "—" : eur2(r.mejora), "right", { color: Number(r.mejora) > 0 ? CH.verde.fg : T.inkSoft }),
              td(r.activo ? h(Chip, { c: "verde" }, "Vender primero") : "", "left"))))))),
      esPar ? null : bloque("Tesorería · vencimientos de nuevos sin pagar",
        (() => {
          const orden = ["vencido", "critico", "urgente", "preferente", "preventivo", "financiado", "sin_vencer", "pedido"];
          const g = {}; for (const v of vencs) { const x = g[v.semaforo] || (g[v.semaforo] = { n: 0, cap: 0 }); x.n++; x.cap += Number(v.capital_pendiente || 0); }
          return h("div", { style: { display: "flex", gap: "6px", flexWrap: "wrap", marginBottom: "8px", alignItems: "center" } },
            ...orden.filter((k) => g[k]).map((k) => h("button", { key: k, type: "button", "data-ventas-dir-venc-sem": k, title: "Filtrar por este semáforo",
              onClick: () => setFSem(fSem === k ? "" : k),
              style: { fontSize: "12.5px", background: "none", border: fSem === k ? "2px solid " + MARCA.principal : "2px solid transparent", borderRadius: "14px", padding: "1px 4px", cursor: "pointer", color: T.ink } },
              chipSemaforo({ semaforo: k }), " " + g[k].n + (g[k].cap ? " · " + eur(g[k].cap) : ""))),
            h("input", { "data-ventas-dir-venc-buscar": "1", value: fVenc, onChange: (e) => setFVenc(e.target.value), placeholder: "Buscar vehículo, marca, modelo…", style: { ...inp(T), width: "220px", padding: "2px 8px", marginLeft: "auto" } }),
            fSem || fVenc ? h("button", { type: "button", onClick: () => { setFSem(""); setFVenc(""); }, style: { ...btn(T), padding: "1px 10px", fontSize: "12px" } }, "Quitar filtro") : null);
        })(),
        (() => {
          const t = fVenc.trim().toLowerCase();
          const lista = vencs.filter((v) => (!fSem || v.semaforo === fSem) && (!t || [v.no, v.marca, v.modelo, v.bastidor, v.factura_compra_no].some((x) => String(x || "").toLowerCase().includes(t))));
          return !vencs.length ? h("div", { style: { fontSize: "12.5px", color: T.inkFaint } }, "Ningún nuevo pendiente de pago.")
          : !lista.length ? h("div", { style: { fontSize: "12.5px", color: T.inkFaint } }, "Ninguno con ese filtro.")
          : h("div", { style: { maxHeight: "300px", overflow: "auto" } }, h("table", { "data-ventas-dir-venc": "1", style: { borderCollapse: "collapse", width: "100%" } },
            h("thead", null, h("tr", null, th("Vehículo"), th("Semáforo"), th("Factura compra"), th("Primer vto."), th("Pago definitivo"), th("Prórroga"), th("Capital pendiente", "right"), th("Intereses", "right"))),
            h("tbody", null, ...lista.map((v) => h("tr", { key: v.no },
              td(h("span", null, v.no + (v.modelo ? " · " + [v.marca, v.modelo].filter(Boolean).join(" ") : ""), v.con_pedido_venta ? h("span", { style: { marginLeft: "6px" } }, h(Chip, { c: "violeta" }, "Vendido con pedido")) : null)), td(chipSemaforo(v)), td(v.factura_compra_fecha ? fFecha(v.factura_compra_fecha) : "—"),
              td(v.primer_vencimiento ? fFecha(v.primer_vencimiento) : "—"), td(v.pago_vigente ? fFecha(v.pago_vigente) : "—"),
              td(v.prorroga_estado || "—", "left", { color: T.inkSoft }), td(v.capital_pendiente != null ? eur(v.capital_pendiente) : "—", "right"), td(Number(v.intereses_cetelem) ? eur2(v.intereses_cetelem) : "—", "right"))))));
        })(),
        h("div", { style: { fontSize: "11.5px", color: T.inkFaint, marginTop: "4px" } }, "Solo nuevos que siguen siendo nuestros (sin venta ni consumo en BC). Pagado = abono total en Cetelem, o factura de compra pagada por banco o confirming vencido en BC. La prórroga se apunta en la ventana del vehículo (Stock). Primer vencimiento = vencimiento de la factura de compra en BC; pago definitivo = factura + 12 meses (+4 con prórroga concedida).")),
      esPar ? tituloPar("Precios y ofertas") : null,
      !esPar ? null : bloque("Mano de obra y filtro por presupuesto", tablasPar(grupoPar(["Mano de obra en las ofertas (editable en cada oferta)", "Filtro por presupuesto (Interés y alta rápida)"]))),
      !esPar ? null : bloque("Precio de alquiler y reparto del ahorro fiscal", tablasPar(grupoPar(["Precio de alquiler", "Reparto del ahorro fiscal (S)"])),
        h("div", { style: { fontSize: "11.5px", color: T.inkFaint, marginTop: "6px" } }, "IEDMT efectivo de alquiler = " + pctTxt(Number((pIdx.iedmt_tipo || {}).valor) * (1 - Number((pIdx.iedmt_reduccion || {}).valor))) + " (tipo × (1 − reducción)).")),
      !esPar ? null : bloque("IEDMT por comunidad autónoma (ofertas de nuevos)", h(IedmtCcaa, { ctx, th, td, setErr, setMsg, onCambio: cargar })),
      !esPar ? null : bloque("Promociones del fabricante", h(Promociones, { ctx, th, td, setErr, setMsg, onCambio: cargar })),
      esPar ? tituloPar("Comisiones") : null,
      !esPar ? null : bloque("Porcentajes de comisión", tablasPar(grupoPar(["Comisión de alquiler", "Comisión de nuevos, ocasión y gestión", "Comparador: comisión actual de alquiler"]))),
      !esPar ? null : bloque("Alquiler · B incentivo por mes de factura",
        h("div", { style: { fontSize: "12px", color: T.inkSoft, marginBottom: "6px" } }, "Mes que cuenta: el de la factura, para los dos tipos de comprador. Se multiplica por el coeficiente de cumplimiento."),
        h("div", { style: { display: "flex", gap: "16px", flexWrap: "wrap" } }, tablaTramos("particular"), tablaTramos("exento"))),
      !esPar ? null : bloque("Alquiler · coeficiente de cumplimiento (neto real / neto objetivo)",
        h("table", { style: { borderCollapse: "collapse" } },
          h("thead", null, h("tr", null, th("Cumplimiento desde (%)", "right"), th("Coeficiente", "right"), fijaObj ? th("") : null)),
          h("tbody", null, ...coefs.map((r) => h("tr", { key: r.id },
            td(celdaEd("c:" + r.id + ":cumplimiento_desde", String(Math.round(Number(r.cumplimiento_desde) * 10000) / 100), "70px"), "right"),
            td(celdaEd("c:" + r.id + ":coeficiente", String(Number(r.coeficiente)), "70px"), "right"),
            fijaObj ? td(h("button", { type: "button", onClick: () => borrar("ventas_comision_coef", r.id), style: { ...btn(T), padding: "0 8px", fontSize: "12px" } }, "Quitar")) : null)),
            fijaObj ? (nuevoC
              ? h("tr", null,
                td(h("input", { value: nuevoC.desde, onChange: (e) => setNuevoC({ ...nuevoC, desde: e.target.value }), style: inpS("70px") }), "right"),
                td(h("input", { value: nuevoC.coef, onChange: (e) => setNuevoC({ ...nuevoC, coef: e.target.value }), style: inpS("70px") }), "right"),
                td(h("span", null,
                  h("button", { type: "button", onClick: () => { const d0 = num(nuevoC.desde), cf = num(nuevoC.coef); if (d0 == null || cf == null) return setErr("Indica el cumplimiento y el coeficiente."); insertar("ventas_comision_coef", { cumplimiento_desde: d0 / 100, coeficiente: cf }, setNuevoC); }, style: { ...btn(T, "p"), padding: "0 8px", fontSize: "12px" } }, "Añadir"),
                  h("button", { type: "button", onClick: () => setNuevoC(null), style: { ...btn(T), padding: "0 8px", fontSize: "12px", marginLeft: "4px" } }, "✕"))))
              : h("tr", null, h("td", { colSpan: 3, style: { padding: "4px 8px" } }, h("button", { type: "button", onClick: () => setNuevoC({ desde: "", coef: "" }), style: { ...btn(T), padding: "1px 10px", fontSize: "12px" } }, "+ Escalón")))) : null)),
        h("div", { style: { fontSize: "11.5px", color: T.inkFaint, marginTop: "4px" } }, "Por debajo del escalón más bajo, el coeficiente es 0.")),
      !esPar ? null : bloque("Ocasión · % del margen por días desde la compra",
        h("div", { style: { fontSize: "12px", color: T.inkSoft, marginBottom: "6px" } }, "Vendiendo por debajo del PVP de BC, el % no pasa del tope de los parámetros (salvo liquidación especial)."),
        h("table", { style: { borderCollapse: "collapse" } },
          h("thead", null, h("tr", null, th("Desde día", "right"), th("Hasta día", "right"), th("% del margen", "right"), fijaObj ? th("") : null)),
          h("tbody", null, ...tramosOc.map((r) => h("tr", { key: r.id },
            td(celdaEd("o:" + r.id + ":dias_desde", String(r.dias_desde), "60px"), "right"),
            td(celdaEd("o:" + r.id + ":dias_hasta", r.dias_hasta == null ? "" : String(r.dias_hasta), "60px"), "right"),
            td(h("span", null, celdaEd("o:" + r.id + ":porcentaje", String(Math.round(Number(r.porcentaje) * 10000) / 100), "60px"), " %"), "right"),
            fijaObj ? td(h("button", { type: "button", onClick: () => borrar("ventas_comision_ocasion_tramo", r.id), style: { ...btn(T), padding: "0 8px", fontSize: "12px" } }, "Quitar")) : null)),
            fijaObj ? (nuevoO
              ? h("tr", null,
                td(h("input", { value: nuevoO.desde, onChange: (e) => setNuevoO({ ...nuevoO, desde: e.target.value }), style: inpS("60px") }), "right"),
                td(h("input", { value: nuevoO.hasta, onChange: (e) => setNuevoO({ ...nuevoO, hasta: e.target.value }), style: inpS("60px"), placeholder: "sin fin" }), "right"),
                td(h("input", { value: nuevoO.pct, onChange: (e) => setNuevoO({ ...nuevoO, pct: e.target.value }), style: inpS("60px") }), "right"),
                td(h("span", null,
                  h("button", { type: "button", onClick: () => { const d0 = num(nuevoO.desde), pc = num(nuevoO.pct); if (d0 == null || pc == null) return setErr("Indica el día desde y el %."); insertar("ventas_comision_ocasion_tramo", { dias_desde: d0, dias_hasta: num(nuevoO.hasta), porcentaje: pc / 100 }, setNuevoO); }, style: { ...btn(T, "p"), padding: "0 8px", fontSize: "12px" } }, "Añadir"),
                  h("button", { type: "button", onClick: () => setNuevoO(null), style: { ...btn(T), padding: "0 8px", fontSize: "12px", marginLeft: "4px" } }, "✕"))))
              : h("tr", null, h("td", { colSpan: 4, style: { padding: "4px 8px" } }, h("button", { type: "button", "data-ventas-dir-ocasion-nuevo": "1", onClick: () => setNuevoO({ desde: "", hasta: "", pct: "" }), style: { ...btn(T), padding: "1px 10px", fontSize: "12px" } }, "+ Tramo")))) : null))),
      !esPar ? null : bloque("Liquidaciones especiales por vehículo",
        h("div", { style: { fontSize: "12px", color: T.inkSoft, marginBottom: "6px" } }, "Ocasión y nuevos: su % del margen sustituye al ordinario (no se suma) si el precio llega a su precio objetivo (vacío = PVP de BC). Alquiler: un importe en € que se suma a la comisión del cuadro. Cuenta el mes de la factura."),
        !especiales.length && !nuevoE ? h("div", { style: { fontSize: "12.5px", color: T.inkFaint, marginBottom: "4px" } }, "Ninguna.") : null,
        especiales.length || nuevoE ? h("div", { style: { overflowX: "auto" } }, h("table", { style: { borderCollapse: "collapse" } },
          h("thead", null, h("tr", null, th("Vehículo"), th("% o importe", "right"), th("Precio objetivo sin IVA", "right"), th("Desde"), th("Hasta"), th("Motivo"), th("Autoriza"), fijaObj ? th("") : null)),
          h("tbody", null, ...especiales.map((r) => h("tr", { key: r.id },
            td(r.vehiculo_bc_no), td(r.importe != null ? "+" + eur2(r.importe) : pctTxt(r.porcentaje), "right"), td(r.importe != null && r.porcentaje == null ? "—" : r.precio_objetivo == null ? "PVP" : eur2(r.precio_objetivo), "right"), td(fFecha(r.desde)), td(r.hasta ? fFecha(r.hasta) : "—"),
            td(r.motivo, "left", { whiteSpace: "normal", maxWidth: "260px" }), td(nomPersona(personas, r.autorizado_por)),
            fijaObj ? td(h("button", { type: "button", onClick: () => borrar("ventas_comision_especial", r.id), style: { ...btn(T), padding: "0 8px", fontSize: "12px" } }, "Quitar")) : null)),
            nuevoE ? h("tr", null,
              td(h("select", { "data-ventas-dir-esp-veh": "1", value: nuevoE.veh, style: { ...inp(T), width: "220px", padding: "2px 6px" },
                onChange: (e) => { const v = vehOc.find((x) => x.no === e.target.value); const te = v ? tipoEsp(v.tipo) : "";
                  const st = !v ? null : te === "ocasion" ? pctOcasion(v.dias) : te === "nuevo" ? Number((pIdx.comision_nuevo || {}).valor || 0.08) : null;
                  setNuevoE({ ...nuevoE, veh: e.target.value, tipo: te, obj: v && te !== "alquiler" && v.precio_venta != null ? String(Number(v.precio_venta)) : "", pctStd: st, dias: v ? v.dias : null, pct: "", imp: "" }); } },
                h("option", { value: "" }, vehOc.length ? "Elige vehículo…" : "No hay vehículos a la venta"),
                ...[["Nuevo", "nuevo"], ["Ocasión", "ocasion"], ["Alquiler", "alquiler"]].map(([tit, te]) => {
                  const xs = vehOc.filter((v) => tipoEsp(v.tipo) === te);
                  return xs.length ? h("optgroup", { key: te, label: tit }, ...xs.map((v) => h("option", { key: v.no, value: v.no }, v.no + " · " + [v.marca, v.modelo].filter(Boolean).join(" ") + (v.precio_venta != null ? " · " + eur(v.precio_venta) : "")))) : null;
                }).filter(Boolean))),
              td(nuevoE.tipo === "alquiler"
                ? h("span", null, "+ ", h("input", { "data-ventas-dir-esp-imp": "1", value: nuevoE.imp, onChange: (e) => setNuevoE({ ...nuevoE, imp: e.target.value }), style: inpS("70px") }), " €",
                    h("div", { style: { fontSize: "11px", color: T.inkSoft, textAlign: "right" } }, "se suma a A + B + C"))
                : h("span", null, h("input", { "data-ventas-dir-esp-pct": "1", value: nuevoE.pct, onChange: (e) => setNuevoE({ ...nuevoE, pct: e.target.value }), style: inpS("50px") }), " %",
                    nuevoE.veh ? h("div", { style: { fontSize: "11px", color: T.inkSoft, textAlign: "right" } }, "estándar: " + (nuevoE.pctStd == null ? "—" : pctTxt(nuevoE.pctStd)) + (nuevoE.tipo === "ocasion" ? (nuevoE.dias != null ? " (" + nuevoE.dias + " días)" : " (sin fecha de compra)") : "")) : null), "right"),
              td(nuevoE.tipo === "alquiler" ? h("span", { style: { color: T.inkFaint } }, "—")
                : h("span", null, h("input", { "data-ventas-dir-esp-obj": "1", value: nuevoE.obj, onChange: (e) => setNuevoE({ ...nuevoE, obj: e.target.value }), style: inpS("100px"), placeholder: "PVP" }),
                    nuevoE.veh ? h("div", { style: { fontSize: "11px", color: T.inkSoft, textAlign: "right" } }, "PVP de BC sin IVA") : null), "right"),
              td(h("input", { type: "date", value: nuevoE.desde, onChange: (e) => setNuevoE({ ...nuevoE, desde: e.target.value }), style: { ...inp(T), width: "auto", padding: "2px 6px" } })),
              td(h("span", null,
                h("select", { "data-ventas-dir-esp-hasta": "1", value: nuevoE.plazo, style: { ...inp(T), width: "auto", padding: "2px 6px" },
                  onChange: (e) => setNuevoE({ ...nuevoE, plazo: e.target.value, hasta: e.target.value === "otra" ? (nuevoE.hasta || nuevoE.desde) : "" }) },
                  ...[["", "Sin fecha de fin"], ["1", "1 mes"], ["2", "2 meses"], ["3", "3 meses"], ["6", "6 meses"], ["otra", "Otra fecha…"]].map(([v, t]) => h("option", { key: v, value: v }, t))),
                nuevoE.plazo === "otra" ? h("input", { type: "date", min: nuevoE.desde, value: nuevoE.hasta, onChange: (e) => setNuevoE({ ...nuevoE, hasta: e.target.value }), style: { ...inp(T), width: "auto", padding: "2px 6px", marginLeft: "4px" } })
                  : nuevoE.plazo ? h("span", { style: { fontSize: "11.5px", color: T.inkSoft, marginLeft: "6px" } }, "hasta " + fFecha(hastaEsp(nuevoE))) : null)),
              td(h("input", { value: nuevoE.motivo, onChange: (e) => setNuevoE({ ...nuevoE, motivo: e.target.value }), style: { ...inpS("200px"), textAlign: "left" }, placeholder: "Más de 180 días en stock…" })),
              td(""),
              td(h("span", null,
                h("button", { type: "button", "data-ventas-dir-esp-ok": "1", onClick: () => { const alq = nuevoE.tipo === "alquiler"; const pc = alq ? null : num(nuevoE.pct); const im = alq ? num(nuevoE.imp) : null;
                  if (!nuevoE.veh || (alq ? im == null : pc == null) || !nuevoE.motivo.trim()) return setErr(alq ? "Elige el vehículo e indica el importe y el motivo." : "Elige el vehículo e indica el % y el motivo.");
                  const hs = hastaEsp(nuevoE); if (hs && hs < (nuevoE.desde || hoyISO())) return setErr("La fecha «hasta» no puede ser anterior a «desde».");
                  insertar("ventas_comision_especial", { vehiculo_bc_no: nuevoE.veh, porcentaje: alq ? null : pc / 100, importe: im, precio_objetivo: alq ? null : num(nuevoE.obj), desde: nuevoE.desde || hoyISO(), hasta: hs || null, motivo: nuevoE.motivo.trim() }, setNuevoE); },
                  style: { ...btn(T, "p"), padding: "0 8px", fontSize: "12px" } }, "Añadir"),
                h("button", { type: "button", onClick: () => setNuevoE(null), style: { ...btn(T), padding: "0 8px", fontSize: "12px", marginLeft: "4px" } }, "✕")))) : null))) : null,
        fijaObj && !nuevoE ? h("button", { type: "button", "data-ventas-dir-esp-nueva": "1", onClick: () => setNuevoE({ veh: "", tipo: "", pct: "", imp: "", obj: "", desde: hoyISO(), hasta: "", plazo: "", motivo: "", pctStd: null, dias: null }), style: { ...btn(T), padding: "1px 10px", fontSize: "12px", marginTop: "4px" } }, "+ Liquidación especial") : null),
      esPar ? tituloPar("Stock y tesorería") : null,
      !esPar ? null : bloque("Simulación, vencimientos y prioridad de venta", tablasPar(grupoPar(["Nuevos en stock (simulación): ahorro y tesorería", "Vencimientos de nuevos y semáforo", "Prioridad de venta en Stock (alquiler: mes desde el que sube de grado)"]))),
      esPar && sinOrden.length ? bloque("Otros parámetros", tablasPar([["Otros", sinOrden.map((p) => p.clave)]])) : null,
      esPar ? tituloPar("Historial") : null,
      !esPar ? null : bloque("Historial de cambios",
        !hist.length ? h("div", { style: { fontSize: "12.5px", color: T.inkFaint } }, "Sin cambios todavía.")
          : h("div", { style: { maxHeight: "260px", overflowY: "auto" } }, h("table", { style: { borderCollapse: "collapse", width: "100%" } },
            h("thead", null, h("tr", null, th("Fecha"), th("Quién"), th("Tabla"), th("Clave"), th("Antes"), th("Después"))),
            h("tbody", null, ...hist.map((r) => h("tr", { key: r.id },
              td(fFecha(r.fecha) + " " + String(r.fecha || "").slice(11, 16)), td(nomPersona(personas, r.autor_email)), td(String(r.tabla || "").replace("ventas_", "")), td(r.clave),
              td(valHist(r.valor_anterior), "left", { color: T.inkSoft }), td(valHist(r.valor_nuevo)))))))),
      esPar || !verCom ? null : h(ComparadorComisiones, { ctx, cmp, setCmp, desde: cmpDesde, setDesde: setCmpDesde, hasta: cmpHasta, setHasta: setCmpHasta, bloque, th, td, setErr }),
      esPar || !verCom ? null : bloque("Alquiler · incentivo extraordinario por oportunidad", h(IncentivoExtraDir, { ctx, th, td, setErr, setMsg })),
      // Barra fija abajo mientras haya cambios sin guardar (el botón de arriba queda lejos)
      fijaObj && nCambios ? h("div", { "data-ventas-dir-barra": "1", style: { position: "sticky", bottom: 0, zIndex: 5, display: "flex", gap: "8px", alignItems: "center", padding: "8px 12px", marginTop: "8px",
          background: CH.ambar.bg, border: `1px solid ${CH.ambar.bd}`, borderRadius: "10px", color: "#1E1E1E", fontSize: "13px" } },
        h("b", null, nCambios + (nCambios === 1 ? " cambio sin guardar" : " cambios sin guardar")), h("span", { style: { flex: 1 } }),
        h("button", { type: "button", "data-ventas-dir-guardar-abajo": "1", disabled: ocupado, onClick: guardar, style: btn(T, "p") }, ocupado ? "Guardando…" : "Guardar"),
        h("button", { type: "button", onClick: () => setBor({}), style: { ...btn(T), color: "#1E1E1E", background: "#fff" } }, "Descartar")) : null);
  }

  // Desplegables de mes y año (valor "AAAA-MM")
  function MesAnoSel({ T, valor, onCambio, dataKey }) {
    const [a, m] = String(valor || hoyISO().slice(0, 7)).split("-");
    const ano0 = Number(hoyISO().slice(0, 4));
    const anos = []; for (let x = ano0 + 1; x >= 2022; x--) anos.push(String(x));
    const meses = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"];
    const st = { ...inp(T), width: "auto", padding: "2px 6px" };
    return h("span", { style: { display: "inline-flex", gap: "4px" } },
      h("select", { "data-ventas-dir-mes": dataKey, value: m, onChange: (e) => onCambio(a + "-" + e.target.value), style: st },
        ...meses.map((t, i) => h("option", { key: i, value: String(i + 1).padStart(2, "0") }, t))),
      h("select", { "data-ventas-dir-ano": dataKey, value: a, onChange: (e) => onCambio(e.target.value + "-" + m), style: st },
        ...anos.map((x) => h("option", { key: x, value: x }, x))));
  }

  // ================= usuarios del CRM (Dirección) =================
  // Jose 21/12/2026: ver a todos con su rol y cargo y darlos de alta o editarlos.
  // - Rol del cockpit (tabla perfiles, del cockpit): solo lo cambia un admin, con el permiso que ya da el cockpit al admin.
  // - Cargo del CRM (ventas_gestor, nuestra): jefe de ventas, gerente o responsable del CRM. No se borra: se desactiva.
  // - Cuenta para entrar (alta, contraseña, desactivar): Edge Function ventas-usuarios, solo administrador (Jose 21/12/2026).
  const ROLES_COCKPIT = [["comercial", "Comercial"], ["admin", "Administrador"], ["taller", "Taller"], ["alquiler", "Alquiler"]];
  // El cockpit puede tener más roles (limpieza, lavadero…). Aquí no se asignan, pero se enseñan tal cual: si no, el
  // desplegable marcaría otro y parecería que la cuenta tiene un rol que no tiene.
  const rolesPara = (r) => (!r || ROLES_COCKPIT.some(([v]) => v === r) ? ROLES_COCKPIT : [[r, r.charAt(0).toUpperCase() + r.slice(1) + " (otra app)"], ...ROLES_COCKPIT]);
  const CARGOS = [["jefe_ventas", "Jefe de ventas"], ["gerente", "Gerente"], ["responsable_crm", "Responsable del CRM"]];
  function UsuariosCRM({ ctx }) {
    const { T, rol, gestor, yo } = ctx;
    const esAdmin = rol === "admin";
    const [perf, setPerf] = useState(null), [gest, setGest] = useState([]), [resp, setResp] = useState([]);
    const [err, setErr] = useState(""), [msg, setMsg] = useState(""), [ocupado, setOcupado] = useState(false);
    const [nuevo, setNuevo] = useState({ email: "", nombre: "", rol: "comercial", cargo: "", password: "" });
    const [cuentas, setCuentas] = useState(null); // cuentas de Auth (solo admin); "x" si la función no está desplegada
    const [pwDe, setPwDe] = useState(null), [pw, setPw] = useState("");
    usePend(!!(nuevo.email || nuevo.nombre || nuevo.password || pw), "Usuarios del CRM");
    const [quitar, setQuitar] = useState(null); // correo pendiente de confirmar «Quitar» (filas sin cuenta, Jose 21/12/2026)
    async function fn(body) {
      const { data, error } = await sb().functions.invoke("ventas-usuarios", { body });
      if (error) { let m = error.message; try { const j = error.context && (await error.context.json()); if (j && j.error) m = j.error; } catch (e) { /* sin detalle */ } throw new Error(m); }
      if (data && data.ok === false) throw new Error(data.error || "Error");
      return data;
    }
    async function cargar() {
      setErr("");
      if (esAdmin) { try { setCuentas((await fn({ accion: "listar" })).cuentas || []); } catch (e) { setCuentas("x"); } }
      const [p, g, r] = await Promise.all([
        leerSuave(sb().from("perfiles").select("*")),
        leerSuave(sb().from("ventas_gestor").select("*").order("email")),
        leerSuave(sb().rpc("ventas_responsables")),
      ]);
      setPerf(p || []); setGest(g || []); setResp(r || []);
    }
    useEffect(() => { cargar(); }, []);
    const ctas = Array.isArray(cuentas) ? cuentas : [];
    const correos = [...new Set([...(perf || []).map((x) => x.email), ...gest.map((x) => x.email), ...resp.map((x) => x.email), ...ctas.map((x) => x.email)].filter(Boolean).map((e) => String(e).toLowerCase()))].sort();
    const filas0 = correos.map((e) => {
      const p = (perf || []).find((x) => String(x.email).toLowerCase() === e), g = gest.find((x) => x.email === e), r = resp.find((x) => x.email === e);
      return { email: e, nombre: (g && g.nombre) || (p && p.nombre) || (r && r.nombre) || "", rol: p ? p.rol : null, cargo: g && g.activo ? g.cargo || "jefe_ventas" : null, g, cta: ctas.find((x) => x.email === e) || null, enPerf: !!p };
    });
    // Sin cuenta, sin rol y sin cargo activo: ya no pinta nada en la lista
    const filas = filas0.filter((u) => u.cta || u.enPerf || u.cargo || !Array.isArray(cuentas));
    // Quitar una fila sin cuenta: borra su rol en perfiles (permiso de admin del cockpit) y desactiva su cargo. No toca oportunidades.
    const quitarFila = (u) => hacer(async () => {
      if (u.enPerf) await q(sb().from("perfiles").delete().eq("email", u.email));
      if (u.g && u.g.activo) await q(sb().from("ventas_gestor").update({ activo: false }).eq("email", u.email));
    }, u.email + " quitado de la lista. Sus oportunidades, si tenía, siguen igual.").then(() => setQuitar(null));
    async function hacer(fn, ok) {
      setOcupado(true); setErr(""); setMsg("");
      try { await fn(); setMsg(ok); await cargar(); } catch (e) { setErr(errTxt(e)); } finally { setOcupado(false); }
    }
    const ponRol = (email, nuevoRol) => hacer(async () => {
      const r = await q(sb().from("perfiles").update({ rol: nuevoRol }).eq("email", email).select("email"));
      if (!r || !r.length) await q(sb().from("perfiles").insert({ email, rol: nuevoRol }));
    }, email + ": rol del cockpit cambiado a " + lbl(ROLES_COCKPIT, nuevoRol) + ".");
    const ponCargo = (email, nombre, cargo, g) => hacer(async () => {
      if (!cargo) { if (g) await q(sb().from("ventas_gestor").update({ activo: false }).eq("email", email)); return; }
      if (g) await q(sb().from("ventas_gestor").update({ cargo, activo: true, nombre: vacio(nombre) || g.nombre || null }).eq("email", email));
      else await q(sb().from("ventas_gestor").insert({ email, nombre: vacio(nombre), cargo, activo: true, created_by: yo }));
    }, email + (cargo ? ": cargo " + lbl(CARGOS, cargo) + "." : ": sin cargo en el CRM."));
    async function alta() {
      const email = String(nuevo.email || "").trim().toLowerCase();
      if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return setErr("Escribe un correo válido.");
      // Si ya está en la lista con otro rol, el alta se lo cambiaría sin avisar
      const ya = (perf || []).find((x) => String(x.email).toLowerCase() === email);
      if (esAdmin && ya && ya.rol && ya.rol !== nuevo.rol) return setErr(email + " ya está en el cockpit con el rol " + lbl(rolesPara(ya.rol), ya.rol) + ". Cámbialo en su fila si de verdad quieres cambiarlo.");
      const conCuenta = esAdmin && Array.isArray(cuentas) && nuevo.password;
      if (conCuenta && nuevo.password.length < 8) return setErr("La contraseña necesita al menos 8 caracteres.");
      await hacer(async () => {
        if (conCuenta) await fn({ accion: "crear", email, password: nuevo.password, rol: nuevo.rol, nombre: nuevo.nombre.trim() });
        if (esAdmin) {
          const r = await q(sb().from("perfiles").update({ rol: nuevo.rol, ...(nuevo.nombre.trim() ? { nombre: nuevo.nombre.trim() } : {}) }).eq("email", email).select("email"));
          if (!r || !r.length) await q(sb().from("perfiles").insert({ email, rol: nuevo.rol, ...(nuevo.nombre.trim() ? { nombre: nuevo.nombre.trim() } : {}) }));
        }
        if (nuevo.cargo && (gestor || esAdmin)) {
          const g = gest.find((x) => x.email === email);
          if (g) await q(sb().from("ventas_gestor").update({ cargo: nuevo.cargo, activo: true, nombre: vacio(nuevo.nombre.trim()) || g.nombre }).eq("email", email));
          else await q(sb().from("ventas_gestor").insert({ email, nombre: vacio(nuevo.nombre.trim()), cargo: nuevo.cargo, activo: true, created_by: yo }));
        }
      }, conCuenta ? email + ": cuenta creada. Pásale su correo y la contraseña." : email + " guardado." + (ctas.some((x) => x.email === email) ? "" : " Aún no tiene cuenta para entrar: añádela con una contraseña."));
      setNuevo({ email: "", nombre: "", rol: "comercial", cargo: "", password: "" });
    }
    const th = (t) => h("th", { style: { textAlign: "left", fontSize: "11px", color: R.suave, fontWeight: 700, textTransform: "uppercase", letterSpacing: ".4px", padding: "8px", borderBottom: `1px solid ${R.borde}`, background: R.fila } }, t);
    const td = (c, st) => h("td", { style: { padding: "7px 8px", borderBottom: `1px solid ${R.linea}`, fontSize: "13px", ...st } }, c);
    const selS = { ...inp(T), width: "auto", padding: "4px 8px", fontSize: "13px" };
    return h("section", { "data-ventas-usuarios": "1", style: { ...caja(T), marginBottom: "10px" } },
      h(Titulo, { T }, "Usuarios del CRM"),
      h("div", { style: { fontSize: "12.5px", color: R.suave, marginBottom: "10px" } },
        "Rol del cockpit: comercial (ve todo, edita lo suyo) o administrador (todo)" + (esAdmin ? "; lo cambias tú como administrador." : "; solo lo cambia un administrador.") +
        " Cargo del CRM (columna de la derecha, desplegable): jefe de ventas y gerente llevan rol comercial más el cargo; gerente y responsable del CRM fijan objetivos" + (gestor || esAdmin ? "." : " (lo cambian un administrador, jefe, gerente o responsable del CRM).")),
      perf == null ? h("div", { style: { color: T.inkSoft } }, "Cargando…") :
      h("div", { style: { overflowX: "auto" } }, h("table", { style: { width: "100%", borderCollapse: "collapse" } },
        h("thead", null, h("tr", null, th("Nombre"), th("Correo"), th("Rol del cockpit"), th("Cargo en el CRM"), Array.isArray(cuentas) ? th("Cuenta") : null, Array.isArray(cuentas) ? th("") : null)),
        h("tbody", null, filas.map((u) => h("tr", { key: u.email },
          td(u.nombre || "—", { fontWeight: 700 }),
          td(u.email, { color: R.suave }),
          td(esAdmin ? h("select", { disabled: ocupado || u.email === yo, value: u.rol || "", onChange: (e) => e.target.value && ponRol(u.email, e.target.value), style: selS, title: u.email === yo ? "Tu propio rol no se cambia desde aquí" : "" },
              u.rol ? null : h("option", { value: "" }, "Sin rol"), rolesPara(u.rol).map(([v, l]) => h("option", { key: v, value: v }, l)))
            : u.rol ? lbl(rolesPara(u.rol), u.rol) : "—"),
          td(gestor || esAdmin ? h("select", { disabled: ocupado, value: u.cargo || "", onChange: (e) => ponCargo(u.email, u.nombre, e.target.value || null, u.g), style: selS },
              h("option", { value: "" }, "Sin cargo"), CARGOS.map(([v, l]) => h("option", { key: v, value: v }, l)))
            : u.cargo ? lbl(CARGOS, u.cargo) : "—"),
          Array.isArray(cuentas) ? td(!u.cta ? h("span", { style: { color: R.ambarTxt, fontWeight: 700 } }, "Sin cuenta")
            : u.cta.desactivada ? h("span", { style: { color: R.rojo, fontWeight: 700 } }, "Desactivada")
            : h("span", null, "Activa", h("span", { style: { color: R.suave, fontSize: "12px" } }, " · " + (u.cta.ultimo_login ? "último acceso " + fFechaHora(u.cta.ultimo_login) : "nunca ha entrado")))) : null,
          Array.isArray(cuentas) ? td(!u.cta && esAdmin && u.email !== yo && rolesPara(u.rol) === ROLES_COCKPIT ? (quitar === u.email
              ? h("span", { style: { display: "inline-flex", gap: "6px", alignItems: "center" } }, "¿Quitar?",
                h("button", { type: "button", disabled: ocupado, onClick: () => quitarFila(u), style: { ...btn(T, "d"), padding: "4px 10px" } }, "Sí, quitar"),
                h("button", { type: "button", onClick: () => setQuitar(null), style: { ...btn(T), padding: "4px 10px" } }, "No"))
              : h("button", { type: "button", "data-ventas-usu-quitar": u.email, disabled: ocupado, onClick: () => setQuitar(u.email), style: { ...btn(T, "d"), padding: "4px 10px" } }, "Quitar"))
            : u.cta && u.email !== yo ? (pwDe === u.cta.id
              ? h("span", { style: { display: "inline-flex", gap: "6px" } },
                h("input", { type: "text", value: pw, onChange: (e) => setPw(e.target.value), placeholder: "Nueva (mín. 8)", autoComplete: "new-password", style: { ...selS, width: "150px" } }),
                h("button", { type: "button", disabled: ocupado || pw.length < 8, onClick: () => hacer(() => fn({ accion: "password", id: u.cta.id, password: pw }), "Contraseña de " + u.email + " cambiada. Pásasela a esa persona.").then(() => { setPwDe(null); setPw(""); }), style: { ...btn(T, "p"), padding: "4px 10px" } }, "Guardar"),
                h("button", { type: "button", onClick: () => { setPwDe(null); setPw(""); }, style: { ...btn(T), padding: "4px 10px" } }, "✕"))
              : h("span", { style: { display: "inline-flex", gap: "6px" } },
                h("button", { type: "button", disabled: ocupado, onClick: () => { setPwDe(u.cta.id); setPw(""); }, style: { ...btn(T), padding: "4px 10px" } }, "Contraseña"),
                h("button", { type: "button", disabled: ocupado, onClick: () => hacer(() => fn({ accion: u.cta.desactivada ? "activar" : "desactivar", id: u.cta.id }), u.email + (u.cta.desactivada ? ": puede volver a entrar." : ": ya no puede entrar (no se borra nada).")), style: { ...btn(T, u.cta.desactivada ? null : "d"), padding: "4px 10px" } }, u.cta.desactivada ? "Activar" : "Desactivar"))) : null, { whiteSpace: "nowrap" }) : null))))),
      esAdmin || gestor ? h("div", { style: { marginTop: "14px", display: "flex", flexWrap: "wrap", gap: "8px", alignItems: "flex-end" } },
        h("div", { style: { flex: "1 1 220px" } }, h(Lbl, { T }, "Correo"), h(Txt, { T, value: nuevo.email, onChange: (v) => setNuevo({ ...nuevo, email: v }), placeholder: "nombre@ac-llar.com" })),
        h("div", { style: { flex: "1 1 180px" } }, h(Lbl, { T }, "Nombre"), h(Txt, { T, value: nuevo.nombre, onChange: (v) => setNuevo({ ...nuevo, nombre: v }) })),
        esAdmin ? h("div", null, h(Lbl, { T }, "Rol"), h("select", { value: nuevo.rol, onChange: (e) => setNuevo({ ...nuevo, rol: e.target.value }), style: { ...selS, padding: "8px" } }, ROLES_COCKPIT.map(([v, l]) => h("option", { key: v, value: v }, l)))) : null,
        esAdmin && Array.isArray(cuentas) ? h("div", { style: { flex: "0 1 170px" } }, h(Lbl, { T }, "Contraseña (cuenta nueva)"), h(Txt, { T, value: nuevo.password, onChange: (v) => setNuevo({ ...nuevo, password: v }), placeholder: "mín. 8; vacía = sin cuenta" })) : null,
        gestor || esAdmin ? h("div", null, h(Lbl, { T }, "Cargo"), h("select", { value: nuevo.cargo, onChange: (e) => setNuevo({ ...nuevo, cargo: e.target.value }), style: { ...selS, padding: "8px" } }, h("option", { value: "" }, "Sin cargo"), CARGOS.map(([v, l]) => h("option", { key: v, value: v }, l)))) : null,
        h("button", { type: "button", disabled: ocupado, onClick: alta, style: btn(T, "p") }, "Añadir o actualizar")) : null,
      h("div", { style: { marginTop: "8px" } }, h(Aviso, { T, tipo: "error" }, err), msg ? h(Aviso, { T }, msg) : null),
      esAdmin && cuentas === "x" ? h("div", { style: { marginTop: "12px", fontSize: "12.5px", color: R.ambarTxt, background: R.sel, borderRadius: "10px", padding: "10px 12px" } },
        h("b", null, "Cuentas para entrar: "), "falta desplegar la función «ventas-usuarios» en Supabase (Edge Functions). Hasta entonces, el alta y las contraseñas se hacen en Supabase › Authentication › Users.") : null,
      !esAdmin ? h("div", { style: { marginTop: "12px", fontSize: "12.5px", color: R.suave } }, "Las cuentas para entrar (alta, contraseña, desactivar) las gestiona un administrador.") : null);
  }

  function Objetivos({ ctx, objetivos, onGuardado }) {
    const { T, cat, fijaObj } = ctx;
    const [temp, setTemp] = useState(() => tempDe(hoyISO()));
    const [borrador, setBorrador] = useState({});   // clave mes|tipo → unidades (texto) cambiadas sin guardar
    const [msg, setMsg] = useState(""); const [err, setErr] = useState(""); const [ocupado, setOcupado] = useState(false);
    const [hist, setHist] = useState([]);
    const fileRef = useRef(null);
    const tipos = cat.ops("estado_vehiculo");
    const meses = mesesTemp(temp);
    const k = (mes, t) => mes + "|" + t;
    const base = useMemo(() => {
      const r = {};
      for (const o of objetivos || []) if (o.centro_id == null && !o.responsable_email) r[k(String(o.mes).slice(0, 10), o.tipo_vehiculo_id)] = o.unidades;
      return r;
    }, [objetivos]);
    const valor = (mes, t) => (k(mes, t) in borrador ? borrador[k(mes, t)] : base[k(mes, t)] != null ? String(base[k(mes, t)]) : "");
    // Cambia si el número es distinto del guardado (un 0 o vacío en una casilla sin objetivo no es cambio)
    const cambiada = (mes, t) => { if (!(k(mes, t) in borrador)) return false; const v = String(borrador[k(mes, t)]).trim(), b = base[k(mes, t)];
      return b == null ? v !== "" && Number(v) !== 0 : v === "" || Number(v) !== Number(b); };
    const nCambios = Object.keys(borrador).filter((x) => { const [m, t] = x.split("|"); return cambiada(m, t); }).length;
    const num = (v) => (v === "" || v == null ? 0 : Number(v) || 0);
    usePend(nCambios > 0, "los objetivos");

    async function cargarHist() {
      try { setHist(await q(sb().from("ventas_objetivo_historial").select("*").order("fecha", { ascending: false }).limit(30))); } catch (e) { setHist([]); }
    }
    useEffect(() => { cargarHist(); }, []);
    useEffect(() => { setBorrador({}); setMsg(""); setErr(""); }, [temp]);

    const poner = (mes, t, v) => { setMsg(""); setBorrador((b) => ({ ...b, [k(mes, t)]: v })); };
    function copiarAnterior() {
      const nb = { ...borrador }; let n = 0;
      for (const mes of meses) for (const [t] of tipos) {
        const ant = base[k(mesISO(Number(mes.slice(0, 4)) - 1, Number(mes.slice(5, 7)) - 1), t)];
        if (ant != null) { nb[k(mes, t)] = String(ant); n++; }
      }
      setBorrador(nb); setMsg(n ? "Copiados los valores de " + tempTxt(temp - 1) + ". Revisa y pulsa Guardar." : "La temporada " + tempTxt(temp - 1) + " no tiene objetivos.");
    }
    async function guardar() {
      setErr(""); setMsg("");
      const filas = [];
      for (const x of Object.keys(borrador)) {
        const [mes, t] = x.split("|"); if (!cambiada(mes, t)) continue;
        const v = String(borrador[x]).trim() === "" ? "0" : String(borrador[x]).trim();
        if (!/^\d+$/.test(v)) return setErr("En " + nombreMes(mes) + " hay un valor que no es un número entero: «" + borrador[x] + "».");
        filas.push({ mes, tipo_vehiculo_id: Number(t), unidades: Number(v) });
      }
      if (!filas.length) return setMsg("No hay cambios que guardar.");
      setOcupado(true);
      try {
        const n = await q(sb().rpc("ventas_objetivos_guardar", { p_filas: filas }));
        setBorrador({}); await onGuardado(); await cargarHist();
        setMsg("Guardado: " + n + " casilla" + (n === 1 ? "" : "s") + " cambiada" + (n === 1 ? "" : "s") + ".");
      } catch (e) { setErr(errTxt(e)); }
      setOcupado(false);
    }
    // Excel: una hoja con «Mes» (AAAA-MM) y una columna por tipo de vehículo
    function descargar() {
      if (!window.XLSX) return setErr("Falta la librería XLSX (la carga el cockpit).");
      const filas = [["Mes", ...tipos.map(([, n]) => n)], ...meses.map((mes) => [mes.slice(0, 7), ...tipos.map(([t]) => num(valor(mes, t)))])];
      const ws = window.XLSX.utils.aoa_to_sheet(filas); ws["!cols"] = [{ wch: 10 }, ...tipos.map(() => ({ wch: 16 }))];
      const wb = window.XLSX.utils.book_new(); window.XLSX.utils.book_append_sheet(wb, ws, "Objetivos " + tempTxt(temp).replace("/", "-"));
      window.XLSX.writeFile(wb, "objetivos_ventas_" + tempTxt(temp).replace("/", "-") + ".xlsx");
    }
    async function subir(file) {
      setErr(""); setMsg("");
      try {
        if (!window.XLSX) throw new Error("Falta la librería XLSX (la carga el cockpit).");
        const wb = window.XLSX.read(new Uint8Array(await file.arrayBuffer()), { type: "array" });
        const filas = window.XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { header: 1, raw: true, defval: null });
        if (!filas.length) throw new Error("El Excel está vacío.");
        const nrm = (s) => norm(String(s == null ? "" : s).trim());
        const cab = filas[0].map(nrm);
        if (cab[0] !== "mes") throw new Error("La primera columna debe llamarse «Mes». Descarga la plantilla y rellénala.");
        const col = {}; tipos.forEach(([t, n]) => { const i = cab.indexOf(nrm(n)); if (i > 0) col[t] = i; });
        if (!Object.keys(col).length) throw new Error("No encuentro ninguna columna de tipo de vehículo (" + tipos.map(([, n]) => n).join(", ") + ").");
        const nb = { ...borrador }; const fuera = []; const malos = [];
        for (const f of filas.slice(1)) {
          if (!f || f[0] == null || String(f[0]).trim() === "") continue;
          let mes = null; const v0 = f[0];
          if (typeof v0 === "number") { const d = window.XLSX.SSF.parse_date_code(v0); if (d) mes = d.y + "-" + pad(d.m) + "-01"; }
          else { const m = String(v0).trim().match(/^(\d{4})[-\/](\d{1,2})/) || String(v0).trim().match(/^(\d{1,2})[-\/](\d{4})/); if (m) mes = m[1].length === 4 ? m[1] + "-" + pad(m[2]) + "-01" : m[2] + "-" + pad(m[1]) + "-01"; }
          if (!mes) { malos.push(String(v0)); continue; }
          if (!meses.includes(mes)) { fuera.push(mes.slice(0, 7)); continue; }
          for (const [t, i] of Object.entries(col)) {
            const v = f[i] == null ? "" : String(f[i]).trim();
            if (v !== "" && !/^\d+$/.test(v)) { malos.push(mes.slice(0, 7) + ": «" + v + "»"); continue; }
            nb[k(mes, t)] = v === "" ? "0" : v;
          }
        }
        setBorrador(nb);
        const avisos = [];
        if (fuera.length) avisos.push("Meses fuera de la temporada " + tempTxt(temp) + " (no se cargan): " + fuera.join(", "));
        if (malos.length) avisos.push("Valores no válidos (no se cargan): " + malos.slice(0, 8).join(", ") + (malos.length > 8 ? "…" : ""));
        setMsg("Excel leído. Las casillas que cambian están marcadas en naranja: revisa y pulsa Guardar." + (avisos.length ? " " + avisos.join(". ") + "." : ""));
      } catch (e) { setErr(errTxt(e)); }
      if (fileRef.current) fileRef.current.value = "";
    }

    const nomTipo = (t) => (tipos.find(([id]) => String(id) === String(t)) || [null, "?"])[1];
    const th = (txt, extra) => h("th", { style: { textAlign: extra === "l" ? "left" : "right", fontSize: "11.5px", color: T.inkSoft, padding: "6px 8px", borderBottom: `1px solid ${T.border}`, position: "sticky", top: 0, zIndex: 1, background: T.surface, textTransform: "uppercase", letterSpacing: "0.04em" } }, txt);
    const td = (cont, extra) => h("td", { style: { padding: "3px 8px", borderBottom: `1px solid ${T.border}`, textAlign: "right", fontWeight: extra ? 700 : 400 } }, cont);
    const totTipo = (t) => meses.reduce((s, mes) => s + num(valor(mes, t)), 0);
    const totMes = (mes) => tipos.reduce((s, [t]) => s + num(valor(mes, t)), 0);
    return h("div", { "data-ventas-objetivos-pantalla": "1", style: { display: "flex", flexDirection: "column", gap: "10px" } },
      h("section", { style: caja(T) },
        h(Titulo, { T, extra: h("div", { style: { display: "flex", alignItems: "center", gap: "6px" } },
          h("button", { onClick: () => (nCambios ? salir(() => setTemp(temp - 1)) : setTemp(temp - 1)), style: btn(T), "aria-label": "Temporada anterior" }, "←"),
          h("div", { style: { fontWeight: 800, fontSize: "16px", minWidth: "80px", textAlign: "center" } }, tempTxt(temp)),
          h("button", { onClick: () => (nCambios ? salir(() => setTemp(temp + 1)) : setTemp(temp + 1)), style: btn(T), "aria-label": "Temporada siguiente" }, "→")) },
          "Objetivos de compromisos · toda la empresa"),
        h("div", { style: { fontSize: "12.5px", color: T.inkSoft, marginBottom: "10px" } },
          "Nº de compromisos de compra por mes y tipo de vehículo. Temporada del 1 de septiembre al 31 de agosto. ",
          fijaObj ? "Escribe los números y pulsa Guardar, o sube un Excel con la plantilla." : "Solo el gerente y el responsable del CRM pueden cambiarlos."),
        h("div", { style: { overflowX: "auto" } },
          h("table", { style: { borderCollapse: "collapse", width: "100%", fontSize: "13.5px" } },
            h("thead", null, h("tr", null, th("Mes", "l"), ...tipos.map(([, n]) => th(n)), th("Total"))),
            h("tbody", null,
              meses.map((mes) => h("tr", { key: mes },
                h("td", { style: { padding: "3px 8px", borderBottom: `1px solid ${T.border}`, textTransform: "capitalize", whiteSpace: "nowrap" } }, nombreMes(mes)),
                ...tipos.map(([t]) => td(fijaObj
                  ? h("input", { "data-ventas-obj": mes + "|" + t, inputMode: "numeric", value: valor(mes, t), disabled: ocupado, onChange: (e) => poner(mes, t, e.target.value.replace(/[^\d]/g, "")),
                      style: { ...inp(T), width: "72px", textAlign: "right", padding: "5px 8px", background: cambiada(mes, t) ? CH.ambar.bg : T.surface, borderColor: cambiada(mes, t) ? CH.ambar.bd : T.borderHi } })
                  : (valor(mes, t) === "" ? h("span", { style: { color: T.inkFaint } }, "—") : valor(mes, t)))),
                td(totMes(mes), true))),
              h("tr", null, h("td", { style: { padding: "6px 8px", fontWeight: 800 } }, "Total temporada"), ...tipos.map(([t]) => td(totTipo(t), true)), td(meses.reduce((s, mes) => s + totMes(mes), 0), true))))),
        h("div", { style: { display: "flex", flexWrap: "wrap", gap: "8px", marginTop: "12px", alignItems: "center" } },
          fijaObj ? h("button", { "data-ventas-obj-guardar": "1", onClick: guardar, disabled: ocupado || !nCambios, style: { ...btn(T, "p"), opacity: nCambios ? 1 : 0.5 } }, ocupado ? "Guardando…" : "Guardar" + (nCambios ? " (" + nCambios + ")" : "")) : null,
          fijaObj && nCambios ? h("button", { onClick: () => { setBorrador({}); setMsg(""); }, disabled: ocupado, style: btn(T) }, "Descartar cambios") : null,
          fijaObj ? h("button", { onClick: copiarAnterior, disabled: ocupado, style: btn(T) }, "Copiar temporada anterior") : null,
          h("button", { onClick: descargar, style: btn(T) }, fijaObj ? "Descargar plantilla Excel" : "Descargar Excel"),
          fijaObj ? h("label", { style: { ...btn(T), cursor: "pointer" } }, "Subir Excel",
            h("input", { ref: fileRef, type: "file", accept: ".xlsx,.xls", style: { display: "none" }, onChange: (e) => e.target.files[0] && subir(e.target.files[0]) })) : null),
        msg ? h("div", { style: { marginTop: "10px" } }, h(Aviso, { T }, msg)) : null,
        err ? h("div", { style: { marginTop: "10px" } }, h(Aviso, { T, tipo: "error" }, err)) : null),
      h("section", { style: caja(T) },
        h(Titulo, { T }, "Últimos cambios"),
        !hist.length ? h("div", { style: { fontSize: "12.5px", color: T.inkSoft } }, "Sin cambios registrados.")
          : h("div", { style: { display: "flex", flexDirection: "column", gap: "3px", fontSize: "12.5px" } },
            hist.map((x) => h("div", { key: x.id }, fFechaHora(x.fecha) + " · " + corto(x.autor_email) + " · " + nombreMes(String(x.mes).slice(0, 10)) + " · " + nomTipo(x.tipo_vehiculo_id) + ": " +
              (x.valor_anterior == null ? "alta con " + x.valor_nuevo : x.valor_anterior + " → " + x.valor_nuevo))))));
  }


  // ================= actividad (seguimiento) =================
  // v4 (Jose 12/12/2026): actividad = fecha, nota obligatoria y tipo opcional, sin valoración.
  // Próxima acción = fecha + nota (tipo opcional); una sola por oportunidad. Orientativa por fase:
  const PROX_ORIENTATIVA = { nueva: "contactar", cualificada: "oferta o visita", negociacion: "volver a llamar en la fecha acordada",
    acuerdo: "comprobar la señal", compromiso: "pedido y cobro total", facturada: "matricular y entregar", aplazada: "reactivar" };
  const puedeEditarAct = (ctx, a) => ctx.rol === "admin" || ctx.gestor || (ctx.rol === "comercial" && a.autor_email === ctx.yo);

  // Registrar una actividad nueva o, si llega «act», editarla.
  // La fase de la oportunidad SOLO cambia aquí (Jose 09/12/2026). Al registrar se elige la fase en que queda
  // (también Ganada y Perdida) y se piden los datos de la fase nueva.
  // Vehículos de la oportunidad desde la ventana de actividad (Jose 12/12/2026: en una visita puede cambiar de idea).
  // Se guardan al momento, igual que en la ficha. Comprometido (Compromiso, Facturada o Ganada): cambiar exige motivo.
  function VehiculosOp({ ctx, opId, onCambio }) {
    const { T, cat } = ctx;
    const [o, setO] = useState(null);
    const [vehs, setVehs] = useState([]);
    const [err, setErr] = useState("");
    const [cambio, setCambio] = useState(null); // { no, motivo }
    const [abierto, setAbierto] = useState(false);
    async function cargar() {
      try {
        setO(await q(sb().from("ventas_oportunidad").select("id,numero,fase_id,vehiculo_bc_no,responsable_email").eq("id", opId).single()));
        setVehs(await q(sb().from("ventas_oportunidad_vehiculo").select("vehiculo_bc_no,estado,created_at").eq("oportunidad_id", opId).order("created_at")));
      } catch (e) { setErr(errTxt(e)); }
    }
    useEffect(() => { cargar(); }, [opId]);
    if (!o) return null;
    const fa = cat.fase[o.fase_id] || {};
    const comprometido = !!(fa.compromiso || fa.tipo === "ganada");
    async function hacer(fn) { setErr(""); try { await fn(); await cargar(); if (ctx.recargarStock) ctx.recargarStock(); if (onCambio) onCambio(); } catch (e) { setErr(errTxt(e)); } }
    const elegir = (no) => comprometido && o.vehiculo_bc_no ? setCambio({ no, motivo: "" })
      : hacer(() => q(sb().from("ventas_oportunidad").update({ vehiculo_bc_no: no }).eq("id", opId)));
    const elegido = vehs.find((v) => v.estado === "elegido");
    return h("div", { "data-ventas-act-vehiculos": "1", style: { border: `1px solid ${T.border}`, borderRadius: "10px", padding: "8px 10px" } },
      h("button", { type: "button", onClick: () => setAbierto(!abierto), "aria-expanded": abierto, style: { display: "flex", alignItems: "center", gap: "8px", background: "transparent", border: "none", cursor: "pointer", fontFamily: "inherit", padding: 0, width: "100%" } },
        h("span", { style: { color: T.inkSoft, width: "10px", fontSize: "11px" } }, abierto ? "▾" : "▸"),
        h("span", { style: { fontWeight: 800, fontSize: "13px", color: T.ink } }, "Vehículos"),
        h("span", { style: { fontSize: "12px", color: T.inkSoft, textAlign: "left" } }, elegido ? "Elegido: " + elegido.vehiculo_bc_no : vehs.filter((v) => v.estado === "interes").length + " en estudio"),
        h("span", { style: { flex: 1 } }),
        h("span", { style: { fontSize: "11.5px", color: T.inkFaint } }, "Los cambios se guardan al momento")),
      abierto ? h("div", { style: { display: "flex", flexDirection: "column", gap: "8px", marginTop: "8px" } },
        err ? h(Aviso, { T, tipo: "error" }, err) : null,
        cambio ? h("div", { "data-ventas-cambio-veh": "1", style: { border: `1px solid ${CH.ambar.bd}`, background: CH.ambar.bg, borderRadius: "10px", padding: "8px", display: "flex", flexDirection: "column", gap: "6px", fontSize: "12.5px" } },
          h("div", null, "Cambiar el vehículo comprometido ", h("b", null, o.vehiculo_bc_no), " por ", h("b", null, cambio.no), ". El anterior queda descartado y vuelve a Stock."),
          h(Field, { T, label: "Motivo del cambio (obligatorio)" }, h("span", { "data-ventas-motivo-veh": "1" }, h(Txt, { T, value: cambio.motivo, onChange: (v) => setCambio((x) => ({ ...x, motivo: v })), placeholder: "Por qué cambia de vehículo" }))),
          h("div", { style: { display: "flex", gap: "6px" } },
            h("button", { type: "button", "data-ventas-cambio-veh-ok": "1", style: btn(T, "p"), onClick: () => {
              if (!String(cambio.motivo || "").trim()) return setErr("Indica el motivo del cambio de vehículo.");
              hacer(async () => { await q(sb().rpc("ventas_cambiar_vehiculo", { p_oportunidad: opId, p_vehiculo: cambio.no, p_motivo: cambio.motivo.trim() })); setCambio(null); });
            } }, "Cambiar vehículo"),
            h("button", { type: "button", onClick: () => setCambio(null), style: btn(T) }, "Cancelar"))) : null,
        h(VehiculosInteres, { ctx, disabled: !puedeEditar(ctx, o), items: vehs, opId, comprometido,
          onAdd: (no) => hacer(() => q(sb().from("ventas_oportunidad_vehiculo").insert({ oportunidad_id: opId, vehiculo_bc_no: no }))),
          onEstado: (no, estado) => hacer(() => q(sb().from("ventas_oportunidad_vehiculo").update({ estado }).eq("oportunidad_id", opId).eq("vehiculo_bc_no", no))),
          onElegir: elegir,
          onQuitarEleccion: (estado) => hacer(() => q(sb().rpc("ventas_quitar_eleccion", { p_oportunidad: opId, p_estado: estado }))) })) : null);
  }

  function ActividadForm({ ctx, op, act, onHecho, onCancelar, onCambioVeh, onIrFicha }) {
    const { T, cat } = ctx;
    const faseAct = cat.fase[op.fase_id] || {};
    // Precio fijado en la ficha y su vehículo, leídos al abrir (Jose 20/12/2026: en Compromiso el precio no se teclea)
    const [fresco, setFresco] = useState(null);
    const [precioFac, setPrecioFac] = useState(null); // precio de la factura elegida: línea del vehículo × (1 + IVA)
    useEffect(() => { (async () => {
      const r = await leerSuave(sb().from("ventas_oportunidad").select("importe_previsto, precio_vehiculo_bc_no, vehiculo_bc_no").eq("id", op.id).maybeSingle());
      setFresco(r || {});
      if (r && r.precio_vehiculo_bc_no && !op.vehiculo_bc_no) setDat((x) => (x.vehiculo_bc_no ? x : { ...x, vehiculo_bc_no: r.precio_vehiculo_bc_no }));
    })(); }, [op.id]);
    const [f, setF] = useState(() => act
      ? { accion_id: act.accion_id, comentario: act.comentario || "", fecha: toLocalInput(act.fecha), prox_id: act.proxima_accion_id, prox_fecha: toLocalInput(act.fecha_proxima_accion), prox_nota: act.proxima_nota || "" }
      : { accion_id: null, comentario: "", fecha: toLocalInput(new Date().toISOString()), prox_id: null, prox_fecha: "", prox_nota: "" });
    const [fase, setFase] = useState(""); // obligatorio pronunciarse: mantener o cambiar (Jose 10/12/2026)
    const [dat, setDat] = useState(() => ({
      importe_compromiso: op.importe_compromiso == null ? "" : String(op.importe_compromiso),
      vehiculo_bc_no: op.vehiculo_bc_no || null, fecha_compromiso: op.fecha_compromiso || hoyISO(), importe_senal: op.importe_senal == null ? "" : String(op.importe_senal),
      factura_bc_no: op.factura_bc_no || null, fecha_entrega: hoyISO(),
      fecha_perdida: hoyISO(), motivo_perdida_id: null, fecha_reactivacion: op.fecha_reactivacion || "",
    }));
    const [err, setErr] = useState("");
    const [aviso, setAviso] = useState(false); // aviso de «guardar sin cambiar la fase»
    const [verHora, setVerHora] = useState(false); // «ahora · cambiar hora»
    const [guardando, setGuardando] = useState(false);
    const selFase = useRef(null);
    const set = (k) => (v) => { setAviso(false); setF((x) => ({ ...x, [k]: v == null ? "" : v })); };
    const sd = (k) => (v) => setDat((x) => ({ ...x, [k]: v == null ? "" : v }));
    const borIni = useRef(null); if (borIni.current == null) borIni.current = JSON.stringify(f);
    const bor = useBorrador((act ? "acted:" + act.id : "act:" + op.id) + ":" + ctx.yo, { f, fase, dat }, JSON.stringify(f) !== borIni.current || !!fase, (v) => {
      setF((x) => ({ ...x, ...v.f, ...(act ? {} : { fecha: v.f.fecha || x.fecha }) })); setDat((x) => ({ ...x, ...v.dat }));
      if (!act && v.fase && cat.fase[v.fase]) setFase(String(v.fase)); });
    const faseNueva = (fase ? cat.fase[fase] : null) || faseAct;
    const cl = faseNueva.clave || "";
    const cambia = !act && String(faseNueva.id) !== String(op.fase_id);
    const cierra = ["ganada", "perdida"].includes(faseNueva.tipo) && !act;
    const yaComprometido = !!(faseAct.compromiso || faseAct.tipo === "ganada");
    // Lo que pide cada fase (v4, Jose 12/12/2026 y 13/12/2026)
    const pideVeh = cambia && (cl === "compromiso" || cl === "facturada" || faseNueva.tipo === "ganada") && !yaComprometido;
    const pideSenal = cambia && cl === "compromiso";
    const pideFactura = cambia && (cl === "facturada" || (faseNueva.tipo === "ganada" && !op.factura_bc_no));
    const pideEntrega = cambia && faseNueva.tipo === "ganada";
    const orient = PROX_ORIENTATIVA[cl] || "";
    useEffect(() => { (async () => {
      setPrecioFac(null);
      if (!dat.factura_bc_no) return;
      const v = await leerSuave(sb().rpc("ventas_factura_importe_vehiculo", { p_factura: dat.factura_bc_no }));
      setPrecioFac(v == null ? null : Number(v));
    })(); }, [dat.factura_bc_no]);
    const vehPrecio = fresco ? (fresco.precio_vehiculo_bc_no || fresco.vehiculo_bc_no || null) : null;
    const precioFijado = fresco && fresco.importe_previsto != null ? Number(fresco.importe_previsto) : null;
    const otroVeh = pideVeh && !pideFactura && vehPrecio && dat.vehiculo_bc_no && dat.vehiculo_bc_no !== vehPrecio;
    // Jose 20/12/2026: el vehículo elegido en la actividad pasa a la ficha como elegido y allí se fija su precio
    async function irFichaConVeh() {
      setErr("");
      try {
        if (!yaComprometido && dat.vehiculo_bc_no) await q(sb().from("ventas_oportunidad").update({ vehiculo_bc_no: dat.vehiculo_bc_no }).eq("id", op.id));
        if (ctx.recargarStock) ctx.recargarStock().catch(() => {});
        onIrFicha();
      } catch (e) { setErr(errTxt(e)); }
    }

    function datosFase() {
      const d = {}, n = (v) => (v === "" || v == null ? null : Number(String(v).replace(",", ".")));
      if (pideVeh) { d.vehiculo_bc_no = dat.vehiculo_bc_no || null; d.importe_compromiso = pideFactura ? precioFac : precioFijado; }
      if (pideSenal) { d.fecha_compromiso = dat.fecha_compromiso || null; d.importe_senal = n(dat.importe_senal); }
      if (pideFactura) d.factura_bc_no = dat.factura_bc_no || null;
      if (pideEntrega) d.fecha_entrega = dat.fecha_entrega || null;
      if (faseNueva.tipo === "perdida") { d.fecha_perdida = dat.fecha_perdida || null; d.motivo_perdida_id = dat.motivo_perdida_id ? Number(dat.motivo_perdida_id) : null; }
      if (faseNueva.tipo === "aplazada") d.fecha_reactivacion = dat.fecha_reactivacion || null;
      return Object.fromEntries(Object.entries(d).filter(([, v]) => v != null));
    }
    async function guardar(confirmado) {
      setErr("");
      if (!String(f.comentario || "").trim()) return setErr("Escribe la nota: qué ha pasado.");
      if (!act && !fase) { if (selFase.current) selFase.current.focus(); return setErr("Indica si la oportunidad sigue en " + (faseAct.nombre || "su fase") + " o cambia de fase."); }
      const proxObligatoria = !cierra && !(act && !act.fecha_proxima_accion);
      if (proxObligatoria && (!f.prox_fecha || !String(f.prox_nota || "").trim())) return setErr("Indica la próxima acción: fecha y nota.");
      if (!cierra && (f.prox_fecha || String(f.prox_nota || "").trim() || f.prox_id) && (!f.prox_fecha || !String(f.prox_nota || "").trim())) return setErr("La próxima acción necesita fecha y nota.");
      if (cambia) {
        if (pideVeh && !dat.vehiculo_bc_no) return setErr("Elige el vehículo concreto.");
        if (otroVeh) return setErr("Has cambiado de vehículo: elígelo en la ficha y fija allí su precio («Usar» o «Traer precio») antes de pasar de fase.");
        if (pideVeh && !pideFactura && precioFijado == null) return setErr("Falta el precio: fíjalo en la ficha («Cálculo de la oferta» en nuevos y ocasión; «Usar» o «Traer precio» en alquiler).");
        if (pideVeh && pideFactura && dat.factura_bc_no && precioFac == null) return setErr("No encuentro el importe de la factura. Vuelve a elegirla.");
        if (pideSenal && !dat.fecha_compromiso) return setErr("Falta la fecha de la señal.");
        if (pideSenal && (dat.importe_senal === "" || dat.importe_senal == null)) return setErr("Falta el importe de la señal.");
        if (pideFactura && !dat.factura_bc_no) return setErr("Elige la factura de venta de BC.");
        if (pideEntrega && !dat.fecha_entrega) return setErr("Falta la fecha de entrega.");
        if (faseNueva.tipo === "perdida" && !dat.motivo_perdida_id) return setErr("Falta el motivo de pérdida.");
        if (faseNueva.tipo === "aplazada" && !dat.fecha_reactivacion) return setErr("Falta la fecha de reactivación.");
      }
      if (!act && !cambia && !confirmado && !fase) { setAviso(true); return; }
      setAviso(false);
      setGuardando(true);
      const conProx = !cierra && !!f.prox_fecha;
      const fila = {
        accion_id: f.accion_id ? Number(f.accion_id) : null,
        comentario: String(f.comentario || "").trim(), fecha: fromLocalInput(f.fecha) || new Date().toISOString(),
        proxima_accion_id: conProx && f.prox_id ? Number(f.prox_id) : null, fecha_proxima_accion: conProx ? fromLocalInput(f.prox_fecha) : null,
        proxima_nota: conProx ? vacio(String(f.prox_nota || "").trim()) : null,
      };
      try {
        if (act) {
          const r = await q(sb().from("ventas_actividad").update(fila).eq("id", act.id).select("id"));
          if (!r || !r.length) throw new Error("No tienes permiso para editar esta actividad (solo su autor o un administrador).");
        } else await q(sb().from("ventas_actividad").insert({ ...fila, oportunidad_id: op.id, autor_email: ctx.yo, fase_nueva_id: Number(faseNueva.id), datos_fase: cambia ? datosFase() : null }));
        bor.fin(); onHecho();
      } catch (e) { setErr(errTxt(e)); setGuardando(false); }
    }
    const nota = (t) => h("div", { style: { fontSize: "12px", color: T.inkSoft, marginTop: "3px" } }, t);
    // Fases elegibles: todas las activas (también Ganada y Perdida: v4, ya no hay acciones de cierre) y la actual.
    // Facturada o Ganada (Jose 20/12/2026): solo «sigue» o, desde Facturada, Ganada; Dirección, cualquiera
    const vendidaAct = (faseAct.clave === "facturada" || faseAct.tipo === "ganada") && !ctx.fijaObj;
    const fasesSel = cat.fases.filter((x) => (x.activo || String(x.id) === String(op.fase_id))
        && (!vendidaAct || String(x.id) === String(op.fase_id) || (faseAct.clave === "facturada" && x.tipo === "ganada")))
      .map((x) => [x.id, (String(x.id) === String(op.fase_id) ? "Sigue en " : "→ ") + x.nombre + (x.probabilidad != null ? " (" + Number(x.probabilidad) + " %)" : "")]);
    const sinBC = pideFactura && op._ficha !== undefined && !(op._ficha && op._ficha.bc_no);
    const tipos = (k) => cat.acciones.filter((a) => (a.activo && a[k]) || String(a.id) === String(k === "permitir_actividad" ? f.accion_id : f.prox_id)).map((a) => [a.id, a.nombre]);

    // ---- Diseño en panel lateral (rediseño parte 3, Jose 21/12/2026): 1 Qué has hecho · 2 ¿Cambia la fase? · 3 Próxima acción
    const pideAlgo = cambia && (pideVeh || pideSenal || pideFactura || pideEntrega || faseNueva.tipo === "perdida" || faseNueva.tipo === "aplazada");
    const faltan = !cambia ? [] : [
      pideVeh && !dat.vehiculo_bc_no ? "el vehículo concreto" : null,
      otroVeh ? "fijar en la ficha el precio del vehículo nuevo" : pideVeh && !pideFactura && precioFijado == null ? "el precio fijado en la ficha" : null,
      pideSenal && !dat.fecha_compromiso ? "la fecha de la señal" : null,
      pideSenal && (dat.importe_senal === "" || dat.importe_senal == null) ? "el importe de la señal" : null,
      sinBC ? "vincular la ficha con un cliente de BC" : pideFactura && !dat.factura_bc_no ? "la factura de venta de BC" : null,
      pideEntrega && !dat.fecha_entrega ? "la fecha de entrega" : null,
      faseNueva.tipo === "perdida" && !dat.motivo_perdida_id ? "el motivo de pérdida" : null,
      faseNueva.tipo === "aplazada" && !dat.fecha_reactivacion ? "la fecha de reactivación" : null,
    ].filter(Boolean);
    const optFase = fasesSel.map(([v]) => { const x = cat.fase[v] || {}; const actual = String(v) === String(op.fase_id);
      return [v, actual ? "Sigue en " + x.nombre : x.tipo === "aplazada" ? "Aplazar" : x.tipo === "perdida" ? "Dar por perdida" : x.nombre + (x.probabilidad != null && x.tipo === "abierta" ? " " + Number(x.probabilidad) + " %" : ""),
        { c: actual ? "gris" : colorFase(x), peligro: x.tipo === "perdida" }]; });
    const lblCampo = (t, req) => h("div", { style: { fontSize: "12.5px", fontWeight: 700, color: R.tit, marginBottom: "4px" } }, t, req ? h("span", { style: { color: R.rojo } }, " *") : null);
    const bloqueFase = act
      ? (act.fase_nueva_id && act.fase_anterior_id && act.fase_nueva_id !== act.fase_anterior_id
        ? h("div", { style: { fontSize: "12.5px", color: T.inkSoft } }, "Esta actividad cambió la fase: ", h(Chip, { c: colorFase(cat.fase[act.fase_anterior_id]) }, (cat.fase[act.fase_anterior_id] || {}).nombre), " → ", h(Chip, { c: colorFase(cat.fase[act.fase_nueva_id]) }, (cat.fase[act.fase_nueva_id] || {}).nombre), ". El cambio de fase no se edita.")
        : null)
      : h(Paso, { n: 2, titulo: "¿Cambia la fase?" },
        h("div", { ref: selFase, tabIndex: -1, style: { outline: "none" } },
          h(ChipsSel, { attr: { "data-ventas-fase": "1" }, opts: optFase, value: fase, onChange: (v) => { setAviso(false); setFase(v == null ? "" : String(v)); } })),
        !fase ? h("div", { style: { fontSize: "12px", color: R.suave } }, "Elige siempre una: si sigue en ", h("b", null, faseAct.nombre || "su fase"), " o pasa a otra.") : null,
        faseNueva.criterio && fase ? h("div", { style: { fontSize: "12px", color: R.suave } }, h("b", null, "Criterio de " + faseNueva.nombre + ": "), faseNueva.criterio) : null,
        pideAlgo ? h("div", { "data-ventas-bloque-fase": "1", style: { border: `1.5px solid ${MARCA.principal}`, background: "#FFFBF5", borderRadius: "12px", padding: "12px 14px", display: "flex", flexDirection: "column", gap: "12px" } },
          h("div", { style: { fontSize: "13.5px", fontWeight: 800, color: R.ambarTxt } }, (faseNueva.tipo === "perdida" ? "Para darla por perdida" : faseNueva.tipo === "aplazada" ? "Para aplazarla" : "Para pasar a " + faseNueva.nombre) + " hace falta:"),
          pideVeh ? h("div", null, lblCampo("Vehículo concreto", true),
            h(VehiculoSelector, { ctx, value: dat.vehiculo_bc_no, onChange: sd("vehiculo_bc_no"), opNumero: op.numero, interes: op._intV }),
            otroVeh ? h("div", { "data-ventas-otro-veh": "1", style: { marginTop: "6px", fontSize: "12.5px", border: `1px solid ${CH.ambar.bd}`, background: CH.ambar.bg, borderRadius: "8px", padding: "6px 8px", display: "flex", gap: "8px", alignItems: "center", flexWrap: "wrap" } },
              "El precio está fijado para " + vehPrecio + ". Para cambiar de vehículo, elígelo en la ficha y fija allí su precio.",
              onIrFicha ? h("button", { type: "button", "data-ventas-ir-ficha": "1", onClick: irFichaConVeh, style: { ...btn(T), padding: "1px 10px", fontSize: "12px" } }, "Elegirlo y fijar su precio en la ficha") : null) : null) : null,
          pideVeh ? h("div", { "data-ventas-precio": "1" }, lblCampo("Precio de venta pactado, IVA incluido"),
            h("div", { style: { fontSize: "13.5px", fontWeight: 700 } }, pideFactura ? (precioFac != null ? eurT(precioFac) : "Sale de la factura")
              : otroVeh ? "—" : precioFijado != null ? eurT(precioFijado) : "Sin precio: fíjalo en la ficha"),
            h("div", { style: { fontSize: "12px", color: R.suave } }, pideFactura ? "Línea del vehículo sin IVA × 1,21" : "El fijado en la ficha; aquí no se teclea")) : null,
          pideSenal || pideEntrega || (cambia && (faseNueva.tipo === "perdida" || faseNueva.tipo === "aplazada")) ? h(Grid, { min: 170 },
            pideSenal ? h("div", null, lblCampo("Fecha de la señal", true), h(Txt, { T, type: "date", value: dat.fecha_compromiso, onChange: sd("fecha_compromiso") })) : null,
            pideSenal ? h("div", { "data-ventas-senal": "1" }, lblCampo("Importe de la señal (€)", true), h(Txt, { T, type: "number", value: dat.importe_senal, onChange: sd("importe_senal") })) : null,
            pideEntrega ? h("div", { "data-ventas-entrega": "1" }, lblCampo("Fecha de entrega", true), h(Txt, { T, type: "date", value: dat.fecha_entrega, onChange: sd("fecha_entrega") })) : null,
            faseNueva.tipo === "perdida" ? h("div", null, lblCampo("Fecha de pérdida", true), h(Txt, { T, type: "date", value: dat.fecha_perdida, onChange: sd("fecha_perdida") })) : null,
            faseNueva.tipo === "perdida" ? h("div", null, lblCampo("Motivo de pérdida", true), h(Sel, { T, value: dat.motivo_perdida_id, onChange: sd("motivo_perdida_id"), options: cat.ops("motivo_perdida", dat.motivo_perdida_id) })) : null,
            faseNueva.tipo === "aplazada" ? h("div", null, lblCampo("Fecha de reactivación", true), h(Txt, { T, type: "date", value: dat.fecha_reactivacion, onChange: sd("fecha_reactivacion") })) : null) : null,
          pideFactura ? h("div", null, lblCampo("Factura de venta (BC)", true),
            h(FacturaSelector, { ctx, opId: op.id, clienteNo: op._ficha && op._ficha.bc_no, vehiculoNo: dat.vehiculo_bc_no || op.vehiculo_bc_no, value: dat.factura_bc_no, onChange: sd("factura_bc_no") }),
            nota("Solo se emite con el pago total. La fecha y el importe salen de la factura de BC.")) : null,
          sinBC ? h(Aviso, { T, tipo: "error" }, "Para pasar a " + faseNueva.nombre + " la ficha debe estar vinculada con un cliente de BC (pestaña Cliente de la ficha).") : null,
          h("div", { "data-ventas-faltan": "1", style: { display: "flex", flexDirection: "column", gap: "2px", fontSize: "12.5px" } },
            faltan.length ? faltan.map((t) => h("div", { key: t, style: { color: R.rojo, fontWeight: 600 } }, "● Falta " + t))
              : h("div", { style: { color: "#1F5E2A", fontWeight: 700 } }, "✓ Está todo"))) : null);

    const tiposAct = tipos("permitir_actividad"), tiposProx = tipos("permitir_proxima_accion");
    const destino = act ? null : !fase ? null : cambia ? faseNueva : null;
    const txtBoton = guardando ? "Guardando…" : act ? "Guardar cambios" : !destino ? "Guardar actividad"
      : faseNueva.tipo === "perdida" ? "Guardar y dar por perdida" : faseNueva.tipo === "aplazada" ? "Guardar y aplazar" : "Guardar y pasar a " + faseNueva.nombre;
    const fechaD = f.fecha ? new Date(f.fecha) : null;
    const haceRato = fechaD && !isNaN(fechaD) && Math.abs(Date.now() - fechaD.getTime()) > 3600e3;
    return h("div", { style: { display: "flex", flexDirection: "column", flex: 1 } },
      h(AvisoBorrador, { T, b: bor }),
      !act ? h("div", { "data-ventas-tenias": "1", style: { background: R.sel, border: "1px solid #F2C48D", borderRadius: "12px", padding: "10px 12px", marginBottom: "16px", fontSize: "13px" } },
        h("span", { style: { fontWeight: 800, color: R.ambarTxt } }, "Tenías: "), textoProx(cat, op)) : null,
      h(Paso, { n: act ? null : 1, titulo: "Qué has hecho", extra: h("div", { style: { fontSize: "12.5px", color: R.suave } },
          verHora || act || haceRato ? h(Txt, { T, type: "datetime-local", value: f.fecha, onChange: set("fecha") })
            : h("span", null, "ahora · ", h("button", { type: "button", onClick: () => setVerHora(true), style: { border: 0, background: "none", color: MARCA.principal, fontWeight: 700, cursor: "pointer", padding: 0, fontSize: "12.5px" } }, "cambiar hora"))) },
        h(ChipsSel, { attr: { "data-ventas-act-tipo": "1" }, opts: tiposAct, value: f.accion_id, onChange: set("accion_id"), vacio: true }),
        h("div", { "data-ventas-act-nota": "1" }, lblCampo("Nota: qué ha pasado", true), h(Txt, { T, rows: 3, value: f.comentario, onChange: set("comentario"), placeholder: "Lo que ha pasado en la llamada, la visita…" })),
        op.id ? h("details", { style: { fontSize: "12.5px" } }, h("summary", { style: { cursor: "pointer", color: R.suave, fontWeight: 700 } }, "Vehículos que le interesan"),
          h("div", { style: { marginTop: "8px" } }, h(VehiculosOp, { ctx, opId: op.id, onCambio: onCambioVeh }))) : null),
      bloqueFase,
      cierra ? h("div", { style: { fontSize: "12.5px", color: T.inkSoft, marginBottom: "16px" } }, "La oportunidad queda ", h(Chip, { c: colorFase(faseNueva) }, faseNueva.nombre), ": no hace falta próxima acción.")
        : h("div", { "data-ventas-prox-bloque": "1" }, h(Paso, { n: act ? null : 3, titulo: "Próxima acción" },
          h("div", { "data-ventas-prox-nota": "1" }, lblCampo("Qué hay que hacer", !(act && !act.fecha_proxima_accion)), h(Txt, { T, value: f.prox_nota, onChange: set("prox_nota"), placeholder: orient ? "Por ejemplo: " + orient : "Qué hay que hacer" })),
          h("div", null, lblCampo("Cuándo", !(act && !act.fecha_proxima_accion)),
            h("div", { style: { display: "flex", flexDirection: "column", gap: "6px" } },
              h(Atajos, { value: f.prox_fecha, onChange: set("prox_fecha") }),
              h("div", { "data-ventas-prox-fecha": "1", style: { maxWidth: "240px" } }, h(Txt, { T, type: "datetime-local", value: f.prox_fecha, onChange: set("prox_fecha") })))),
          h("div", null, lblCampo("Tipo (opcional)"), h(ChipsSel, { attr: { "data-ventas-prox": "1" }, opts: tiposProx, value: f.prox_id, onChange: set("prox_id"), vacio: true })),
          h("div", { style: { fontSize: "12px", color: T.inkFaint } }, (orient ? "Orientativa en " + faseNueva.nombre + ": " + orient + ". " : "") + "Sustituye a la próxima acción anterior; el responsable no cambia."))),
      h(Aviso, { T, tipo: "error" }, err),
      aviso ? h("div", { "data-ventas-aviso-fase": "1", role: "alert", style: { border: `2px solid ${MARCA.principal}`, borderRadius: "12px", padding: "10px 12px", marginTop: "8px", display: "flex", flexWrap: "wrap", alignItems: "center", gap: "8px" } },
        h("div", { style: { flex: "1 1 260px", fontSize: "13.5px" } }, h("b", null, "Guardas sin cambiar la fase. "), "La oportunidad sigue en ", h(Chip, { c: colorFase(faseAct) }, faseAct.nombre || "—"), ". ¿Es correcto?"),
        h("button", { type: "button", onClick: () => { setAviso(false); if (selFase.current) selFase.current.focus(); }, style: btn(T) }, "Cambiar fase"),
        h("button", { type: "button", "data-ventas-confirmar-fase": "1", onClick: () => guardar(true), style: btn(T, "p") }, "Sí, guardar")) : null,
      h(PiePanel, { izq: destino ? h("span", null, h(Chip, { c: colorFase(faseAct) }, faseAct.nombre), " → ", h(Chip, { c: colorFase(faseNueva) }, faseNueva.nombre)) : null },
        onCancelar ? h("button", { type: "button", onClick: onCancelar, style: btn(T) }, "Cancelar") : null,
        h("button", { type: "button", "data-ventas-guardar-act": "1", disabled: guardando, onClick: () => guardar(false), style: { ...btn(T, "p"), background: MARCA.principal, borderColor: MARCA.principal, color: MARCA.negro, fontWeight: 800 } }, txtBoton)));
  }

  // ================= ficha de la oportunidad =================
  // Editables en la ficha. La fase, la próxima acción y los datos de compromiso y cierre cambian solo con una actividad.
  const CAMPOS_OP = ["autocaravana_interes_txt", "responsable_email", "centro_responsable_id", "centro_origen_id", "canal_id", "campana_id", "horizonte_id", "fecha_entrada",
    "presupuesto_cliente", "financiacion", "entrega_usado", "peticiones_especiales", "observaciones",
    "importe_previsto", "fecha_prevista_factura", "fecha_reactivacion",
    // Corrección de datos ya registrados (Jose 09/12/2026): quien puede editar la oportunidad; queda en el historial.
    // Marca, modelo y tipo salen del vehículo de BC; fecha e importe de factura, de la factura de BC (Jose 10/12/2026).
    "vehiculo_bc_no", "fecha_compromiso", "importe_compromiso", "importe_senal", "factura_bc_no", "fecha_entrega", "fecha_perdida", "motivo_perdida_id",
    // IEDMT de alquiler (Jose 18/12/2026, script 43): casilla «no paga» y el IEDMT que pagaría Liberty con el precio elegido
    "iedmt_no_paga", "iedmt_liberty", "iedmt_mes",
    // Precios y comisiones de alquiler (Jose 19/12/2026, script 43). La exención la confirma un gestor (lo comprueba la BD).
    "tipo_comprador", "exencion_confirmada", "alquiler_puente",
    // Gestión de venta (Jose 19/12/2026, script 44): liquidación al propietario y gastos directos, sin IVA
    "gestion_liquidacion", "gestion_gastos",
    // Vehículo para el que se fijó el precio previsto (Jose 20/12/2026, script 51): Compromiso exige el mismo
    "precio_vehiculo_bc_no",
    // Ajustes de la venta (Jose 22/12/2026, script 60): horas de preparación del vehículo y su coste por hora
    "mo_horas_vehiculo", "mo_coste_hora"];
  const CAMPOS_FICHA = ["tipo_cliente", "nombre", "persona_contacto", "telefono", "telefono2", "email", "nif", "localidad", "provincia", "cp", "cliente_anterior", "preferencia_contacto"]; // ventas_ficha.observaciones: sin uso en pantalla (decisión de Jose 09/12)
  // Se guardan solos al salir de la casilla (Jose 26/12/2026). El resto (precio, vehículo, señal, factura, fechas, centros,
  // responsable, tipo de cliente…) sigue con «Guardar cambios»: afecta a comisiones, objetivos o promociones.
  const AUTO_OP = ["autocaravana_interes_txt", "canal_id", "campana_id", "horizonte_id", "presupuesto_cliente", "financiacion", "entrega_usado", "peticiones_especiales", "observaciones"];
  const AUTO_FICHA = CAMPOS_FICHA.filter((k) => k !== "tipo_cliente");
  const NOMBRES_FICHA = { tipo_cliente: "Tipo de cliente", nombre: "Nombre", persona_contacto: "Persona de contacto", telefono: "Teléfono", telefono2: "Teléfono 2", email: "Correo", nif: "NIF", localidad: "Localidad", provincia: "Provincia", cp: "CP", cliente_anterior: "Cliente anterior", preferencia_contacto: "Prefiere contacto por" };
  const NUM = ["presupuesto_cliente", "importe_previsto", "importe_compromiso", "importe_final", "importe_senal", "iedmt_liberty", "gestion_liquidacion", "gestion_gastos", "mo_horas_vehiculo", "mo_coste_hora"];
  const IDS = ["fase_id", "vehiculo_modelo_id", "tipo_vehiculo_id", "centro_responsable_id", "centro_origen_id", "canal_id", "campana_id", "horizonte_id", "accion_siguiente_id", "motivo_perdida_id"];
  const BOOL = ["financiacion", "entrega_usado", "iedmt_no_paga", "exencion_confirmada", "alquiler_puente"];
  const TS = ["fecha_entrada", "fecha_proxima_accion"];
  // Valor del formulario → valor para la base de datos
  function aBD(k, v) {
    if (v === "" || v == null) return null;
    if (NUM.includes(k)) { const n = Number(String(v).replace(",", ".")); return isNaN(n) ? null : n; }
    if (IDS.includes(k)) return Number(v);
    if (BOOL.includes(k)) return v === true || v === "true";
    if (TS.includes(k)) return fromLocalInput(v);
    if (typeof v === "string") return v.trim() === "" ? null : v.trim();
    return v;
  }
  function aForm(k, v) {
    if (v == null) return "";
    if (TS.includes(k)) return toLocalInput(v);
    if (BOOL.includes(k)) return String(v);
    return String(v);
  }
  const igual = (a, b) => (a == null ? null : String(a)) === (b == null ? null : String(b));

  const NOMBRES_CAMPO = {
    alta: "Alta", fase_id: "Fase", responsable_email: "Responsable", ficha_id: "Cliente", canal_id: "Canal", campana_id: "Campaña", centro_origen_id: "Centro de origen",
    centro_responsable_id: "Centro responsable", horizonte_id: "Horizonte", peticiones_especiales: "Peticiones especiales", presupuesto_cliente: "Presupuesto del cliente",
    financiacion: "Financiación", entrega_usado: "Entrega usado", fecha_reactivacion: "Fecha de reactivación", importe_previsto: "Precio de venta previsto",
    fecha_compromiso: "Fecha de la señal", importe_compromiso: "Precio pactado", vehiculo_elegido_txt: "Detalle del vehículo",
    vehiculo_modelo_id: "Modelo (del vehículo)", tipo_vehiculo_id: "Tipo de vehículo", vehiculo_bc_no: "Vehículo (BC)", fecha_perdida: "Fecha de pérdida",
    importe_senal: "Importe de la señal", factura_bc_no: "Factura de venta (BC)", fecha_entrega: "Fecha de entrega",
    fecha_prevista_factura: "Fecha prevista de factura", fecha_real_factura: "Fecha real de factura", importe_final: "Importe final",
    motivo_perdida_id: "Motivo de pérdida", anulada: "Anulada", observaciones: "Observaciones", interes: "Interés", interes_modelo: "Interés (modelo)", interes_vehiculo: "Interés (vehículo concreto)", vehiculo_estado: "Vehículo (estado)", motivo_cambio_vehiculo: "Motivo del cambio de vehículo", autocaravana_interes_txt: "Autocaravana que le interesa", actividad: "Actividad editada", pedido_bc: "Pedido de BC enlazado",
  };
  function valorLegible(cat, campo, v) {
    if (v == null || v === "") return "—";
    if (campo === "fase_id") return (cat.fase[v] || {}).nombre || v;
    if (campo === "vehiculo_modelo_id") return nombreModelo(cat, Number(v)) || v;
    if (campo === "tipo_vehiculo_id") return cat.nom(Number(v));
    if (IDS.includes(campo)) return campo === "accion_siguiente_id" ? (cat.accion[v] || {}).nombre || v : cat.nom(Number(v));
    if (campo === "financiacion" || campo === "entrega_usado" || campo === "anulada") return v === "true" ? "Sí" : v === "false" ? "No" : v;
    return v;
  }

  function Ficha({ ctx, id, onClose }) {
    const { T, F, cat, yo } = ctx;
    const [d, setD] = useState(null); // datos cargados
    const [precioPreg, setPrecioPreg] = useState(null);
    const [vtTick, setVtTick] = useState(0); const [vtMsg, setVtMsg] = useState("");   // «Volver a la determinación del precio» desde una oferta: rehacer el cálculo en pantalla
    const [ajTick, setAjTick] = useState(0);   // ajustes de la venta cambiados: recalcular la comisión // { nv, precio, txt }: precio pendiente de confirmar (Jose 15/12/2026)
    const [verVehPrecio, setVerVehPrecio] = useState(false); // ventana del vehículo con el cuadro de precios
    const [datosVeh, setDatosVeh] = useState({});            // datos de precio de vehículos que no están en la lista de stock
    const [cuadroOp, setCuadroOp] = useState({});            // cuadro de precios de alquiler de cada vehículo (script 43)
    const [precioDet, setPrecioDet] = useState(null);        // detalle del mes elegido con «Usar» / «Traer precio» (se guarda en precio_detalle)
    const [op, setOp] = useState({});
    const [fi, setFi] = useState({});
    const [err, setErr] = useState("");
    const [ok, setOk] = useState("");
    const [guardando, setGuardando] = useState(false);
    const [pest, setPest] = useState("actividad");
    const [docsBC, setDocsBC] = useState(null); // ofertas abiertas de BC enlazadas (tarjeta «Ofertas BC»)
    const [nuevaAct, setNuevaAct] = useState(false);
    const [cambioVeh, setCambioVeh] = useState(null); // { no, motivo, donde }: cambio del vehículo comprometido pendiente de motivo
    // Autoguardado de los datos sencillos (Jose 26/12/2026)
    const [auto, setAuto] = useState(null);                  // { e: "guardando" | "ok" | "mal", t, msg }
    const [choques, setChoques] = useState([]);              // otro usuario cambió la misma casilla: { tabla, k, suyo }
    const autoRef = useRef(null), autoCola = useRef(Promise.resolve(true)), autoN = useRef(0), autoRes = useRef("ok"), sucioRef = useRef({ op: {}, fi: {} });
    const autoguardar = () => (autoCola.current = autoCola.current.then(() => (autoRef.current ? autoRef.current() : true)));
    // Desplegables: al elegir. Las casillas de texto, al salir de ellas (onBlur del contenedor)
    useEffect(() => {
      const a = document.activeElement;
      if (a && (a.tagName === "TEXTAREA" || (a.tagName === "INPUT" && a.type !== "checkbox"))) return;
      autoguardar();
    }, [op, fi]);
    // Aviso de cambios sin guardar (Jose 20/12/2026): al salir de la ficha o registrar una actividad
    const [avisoSalir, setAvisoSalir] = useState(null);       // { accion, txt }
    const hayCambiosRef = useRef(false);
    const pedirRef = useRef(null);
    const cerrar = () => (pedirRef.current ? pedirRef.current(() => salir(onClose), "salir de la ficha") : onClose());
    // Pestañas: dejar «Determinación del precio» con el cálculo sin guardar lo perdería
    const irPest = (k) => { if (k !== pest) salir(() => { setPest(k); if (k === "historial") refrescarHist(); }); };
    async function refrescarHist() { await autoCola.current; const r = await leerSuave(sb().from("ventas_historial").select("*").eq("oportunidad_id", id).order("fecha", { ascending: false }).limit(300)); if (r) setD((x) => (x ? { ...x, hist: r } : x)); }
    useEffect(() => {
      const f = (e) => { if (hayCambiosRef.current) { e.preventDefault(); e.returnValue = ""; } };
      window.addEventListener("beforeunload", f); return () => window.removeEventListener("beforeunload", f);
    }, []);

    // todo === true: tras «Guardar cambios», deja las casillas como en la base. Si no, respeta lo que se está escribiendo.
    async function cargar(todo) {
      try {
        await autoCola.current; const n0 = autoN.current;
        // La vista resumen no trae las columnas añadidas después de crearla (tipo de comprador, IEDMT, precio objetivo…):
        // se leen de la tabla y se juntan (Jose 20/12/2026)
        const [res, base] = await Promise.all([q(sb().from("ventas_oportunidad_resumen").select("*").eq("id", id).single()),
          leerSuave(sb().from("ventas_oportunidad").select("*").eq("id", id).maybeSingle())]);
        const o = { ...(base || {}), ...res }; guardaCod([o]);
        let iveh = [];
        try { iveh = await q(sb().from("ventas_oportunidad_vehiculo").select("vehiculo_bc_no,estado,created_at").eq("oportunidad_id", id).order("created_at")); } catch (e) { iveh = []; }
        const [ficha, icat, imod, acts, ofs, hist] = await Promise.all([
          o.ficha_id ? q(sb().from("ventas_ficha").select("*").eq("id", o.ficha_id).single()) : Promise.resolve(null),
          q(sb().from("ventas_oportunidad_catalogo").select("catalogo_id").eq("oportunidad_id", id)),
          q(sb().from("ventas_oportunidad_modelo").select("modelo_id").eq("oportunidad_id", id)),
          q(sb().from("ventas_actividad").select("*").eq("oportunidad_id", id).order("fecha", { ascending: false })),
          q(sb().from("ventas_oferta").select("*").eq("oportunidad_id", id).order("fecha", { ascending: false })),
          q(sb().from("ventas_historial").select("*").eq("oportunidad_id", id).order("fecha", { ascending: false }).limit(300)),
        ]);
        let bc = null;
        if (ficha && ficha.bc_no) {
          try {
            const empV = o.vehiculo_bc_no ? ((await leerProductos([o.vehiculo_bc_no]))[0] || {}).empresa : null;   // empresa del vehículo
            bc = (await leerClientesBC([ficha]))(ficha, empV);
          } catch (e) { bc = null; }
        }
        if (n0 !== autoN.current) return cargar(todo);   // mientras se leía se guardó una casilla: se vuelve a leer
        const su = todo === true ? { op: {}, fi: {} } : sucioRef.current;
        setD({ o, ficha, bc, intC: icat.map((r) => r.catalogo_id), intM: imod.map((r) => r.modelo_id), intV: iveh.map((r) => r.vehiculo_bc_no), vehs: iveh, acts, ofs, hist });
        setOp((x) => Object.fromEntries(CAMPOS_OP.map((k) => [k, k in su.op ? x[k] : aForm(k, o[k])])));
        setFi((x) => Object.fromEntries(CAMPOS_FICHA.map((k) => [k, k in su.fi ? x[k] : aForm(k, ficha ? ficha[k] : (k === "tipo_cliente" ? "particular" : k === "cliente_anterior" || k === "preferencia_contacto" ? "desconocido" : null))])));
      } catch (e) { setErr("No se pudo cargar la oportunidad: " + errTxt(e)); }
    }
    useEffect(() => { if (!d) return; (async () => {
      const conds = [];
      if (d.o.numero) conds.push("oportunidad_numero.eq." + Number(d.o.numero));
      if (d.ficha && d.ficha.bc_no) conds.push("cliente_no.eq." + JSON.stringify(d.ficha.bc_no));
      if (!conds.length) return setDocsBC([]);
      try { setDocsBC(await q(sb().from("ventas_bc_documento").select("numero,fecha,importe_con_iva").eq("activo", true).eq("tipo", "oferta").or(conds.join(",")).order("fecha", { ascending: false }).limit(20))); } catch (e) { setDocsBC([]); }
    })(); }, [d && d.o.id, d && d.ficha && d.ficha.bc_no]);
    useEffect(() => { cargar(); if (ctx.recargarStock) ctx.recargarStock().catch(() => {}); }, [id]);   // stock al día al abrir (Jose 15/12/2026)

    if (!d) return h(Panel, { T, onClose: cerrar }, err ? h(Aviso, { T, tipo: "error" }, err) : h("div", { style: { padding: "40px", color: T.inkSoft } }, "Cargando…"));
    const o = d.o;
    const editable = puedeEditar(ctx, o);
    const so = (k) => (v) => { setOk(""); setOp((x) => ({ ...x, [k]: v == null ? "" : v })); };
    const sf = (k) => (v) => { setOk(""); setFi((x) => ({ ...x, [k]: v == null ? "" : v })); };
    const cambiosOp = Object.fromEntries(CAMPOS_OP.filter((k) => !igual(aBD(k, op[k]), o[k] == null ? null : (TS.includes(k) ? fromLocalInput(toLocalInput(o[k])) : o[k]))).map((k) => [k, aBD(k, op[k])]));
    const cambiosFi = Object.fromEntries(CAMPOS_FICHA.filter((k) => !igual(aBD(k, fi[k]), d.ficha ? d.ficha[k] : (k === "tipo_cliente" ? "particular" : k === "cliente_anterior" || k === "preferencia_contacto" ? "desconocido" : null))).map((k) => [k, aBD(k, fi[k])]));
    const hayCambios = Object.keys(cambiosOp).length + Object.keys(cambiosFi).length > 0 || !!precioDet;
    hayCambiosRef.current = hayCambios;
    sucioRef.current = { op: cambiosOp, fi: cambiosFi };
    const enChoque = (tabla, k) => choques.some((c) => c.tabla === tabla && c.k === k);
    // Lo que no se guarda solo: datos delicados y, si la oportunidad aún no tiene ficha, los del cliente (hay que crearla)
    const conBoton = [...Object.keys(cambiosOp).filter((k) => !AUTO_OP.includes(k)).map((k) => NOMBRES_CAMPO[k] || k), ...Object.keys(cambiosFi).filter((k) => !d.ficha || !AUTO_FICHA.includes(k)).map((k) => NOMBRES_FICHA[k]), ...(precioDet ? ["Precio"] : [])];
    // Guarda las casillas sencillas cambiadas. Devuelve true si no queda nada pendiente en la ficha.
    autoRef.current = async () => {
      const tandas = [["ventas_oportunidad", o.id, cambiosOp, AUTO_OP, o, "o"], d.ficha ? ["ventas_ficha", d.ficha.id, cambiosFi, AUTO_FICHA, d.ficha, "ficha"] : null].filter(Boolean)
        .map(([t, idF, cam, lista, base, en]) => [t, idF, Object.fromEntries(Object.entries(cam).filter(([k]) => lista.includes(k) && !enChoque(t, k))), base, en]).filter(([, , cam]) => Object.keys(cam).length);
      if (!tandas.length) { autoRes.current = choques.length ? "choque" : "ok"; return !conBoton.length && !choques.length; }
      autoN.current++; setAuto({ e: "guardando" }); let nuevos = [];
      try {
        for (const [t, idF, cam, base, en] of tandas) {
          if ("nombre" in cam && !cam.nombre && !bcManda && !d.ficha.crm_cliente_id) throw new Error("el nombre es obligatorio");
          // ¿Lo ha cambiado otro mientras la ficha estaba abierta? No se pisa: se pregunta
          const hoy = await q(sb().from(t).select(Object.keys(cam).join(",")).eq("id", idF).single());
          const ch = Object.keys(cam).filter((k) => !igual(hoy[k], base[k]) && !igual(hoy[k], cam[k]));
          const va = Object.fromEntries(Object.entries(cam).filter(([k]) => !ch.includes(k)));
          if (Object.keys(va).length) { const r = await q(sb().from(t).update(va).eq("id", idF).select("id")); if (!r || !r.length) throw new Error("no tienes permiso para cambiarlo"); }
          setD((x) => ({ ...x, [en]: { ...x[en], ...va, ...Object.fromEntries(ch.map((k) => [k, hoy[k]])) } }));
          nuevos = [...nuevos, ...ch.map((k) => ({ tabla: t, k, suyo: hoy[k] }))];
        }
        if (nuevos.length) setChoques((c) => [...c, ...nuevos.filter((n) => !c.some((x) => x.tabla === n.tabla && x.k === n.k))]);
        autoRes.current = nuevos.length || choques.length ? "choque" : "ok";
        setAuto({ e: "ok", t: new Date().toISOString() }); autoN.current++;
        await new Promise((r) => setTimeout(r, 30));   // que la pantalla tenga ya lo guardado antes del siguiente de la cola
        return !conBoton.length && !choques.length && !nuevos.length;
      } catch (e) { autoRes.current = "mal"; setAuto({ e: "mal", msg: errTxt(e) }); autoN.current++; return false; }
    };
    const resolver = (c, mio) => { if (!mio) (c.tabla === "ventas_ficha" ? setFi : setOp)((x) => ({ ...x, [c.k]: aForm(c.k, c.suyo) })); setChoques((l) => l.filter((x) => x !== c)); if (mio) setTimeout(autoguardar, 50); };
    const pedir = async (accion, txt) => {
      let limpio = !hayCambiosRef.current;
      if (!limpio) { limpio = await autoguardar(); if (limpio) hayCambiosRef.current = false; }
      if (limpio) { setAvisoSalir(null); accion(); } else setAvisoSalir({ accion, txt });
    };
    pedirRef.current = pedir;
    const bcManda = !!(d.ficha && d.ficha.bc_no);

    async function guardar() {
      setErr(""); setOk("");
      if (!d.ficha && Object.keys(cambiosFi).length && !String(fi.nombre || "").trim()) return setErr("Para crear la ficha del cliente hace falta el nombre.");
      if (d.ficha && !bcManda && !d.ficha.crm_cliente_id && "nombre" in cambiosFi && !cambiosFi.nombre) return setErr("El nombre es obligatorio mientras la ficha no esté vinculada con BC.");
      setGuardando(true);
      try {
        // Primero lo sencillo, por su vía (comprueba si otro lo ha cambiado); aquí solo va lo que lleva botón
        await autoguardar();
        if (autoRes.current === "choque") throw new Error("Otra persona ha cambiado un dato que tú también has tocado. Elige arriba con cuál te quedas y vuelve a guardar.");
        if (autoRes.current === "mal") throw new Error("No se pudieron guardar los cambios. El motivo sale arriba.");
        let fichaNueva = null;
        const fiB = d.ficha ? Object.fromEntries(Object.entries(cambiosFi).filter(([k]) => !AUTO_FICHA.includes(k))) : cambiosFi;
        if (Object.keys(fiB).length) {
          if (d.ficha) await q(sb().from("ventas_ficha").update(fiB).eq("id", d.ficha.id));
          else fichaNueva = (await q(sb().from("ventas_ficha").insert(Object.fromEntries(CAMPOS_FICHA.map((k) => [k, aBD(k, fi[k])]).filter(([, v]) => v != null))).select("id").single())).id;
        }
        const cambios = Object.fromEntries(Object.entries(cambiosOp).filter(([k]) => !AUTO_OP.includes(k)));
        if (fichaNueva) cambios.ficha_id = fichaNueva;
        if (precioDet) cambios.precio_detalle = precioDet;
        if (Object.keys(cambios).length) {
          const r = await q(sb().from("ventas_oportunidad").update(cambios).eq("id", o.id).select("id"));
          if (!r || !r.length) throw new Error("No tienes permiso para editar esta oportunidad (solo su responsable o un administrador).");
        }
        setPrecioDet(null); setChoques([]); setAuto(null); await cargar(true); setOk("Cambios guardados.");
        setGuardando(false); return true;
      } catch (e) { setErr(errTxt(e)); }
      setGuardando(false); return false;
    }

    // Vehículos concretos: se añaden, se descartan o recuperan, y se elige uno (nunca se quitan; Jose 11/12/2026)
    async function vehAccion(fn) { setErr(""); try { await fn(); await cargar(); if (ctx.recargarStock) ctx.recargarStock(); } catch (e) { setErr(errTxt(e)); } }
    const vehAnadir = (no) => vehAccion(() => q(sb().from("ventas_oportunidad_vehiculo").insert({ oportunidad_id: o.id, vehiculo_bc_no: no })));
    const vehEstado = (no, estado) => vehAccion(() => q(sb().from("ventas_oportunidad_vehiculo").update({ estado }).eq("oportunidad_id", o.id).eq("vehiculo_bc_no", no)));
    // Comprometido (Compromiso, Facturada o Ganada): el vehículo se cambia con motivo obligatorio (Jose 12/12/2026)
    const faV = cat.fase[o.fase_id] || {};
    const vehComprometido = !!(faV.compromiso || faV.tipo === "ganada") && !!o.vehiculo_bc_no;
    const vehElegir = (no) => vehComprometido ? setCambioVeh({ no, motivo: "", donde: "interes" })
      : vehAccion(() => q(sb().from("ventas_oportunidad").update({ vehiculo_bc_no: no }).eq("id", o.id)));
    const vehQuitarEleccion = (estado) => vehAccion(() => q(sb().rpc("ventas_quitar_eleccion", { p_oportunidad: o.id, p_estado: estado })));
    async function confirmarCambioVeh() {
      if (!cambioVeh || !String(cambioVeh.motivo || "").trim()) return setErr("Indica el motivo del cambio de vehículo.");
      await vehAccion(() => q(sb().rpc("ventas_cambiar_vehiculo", { p_oportunidad: o.id, p_vehiculo: cambioVeh.no, p_motivo: cambioVeh.motivo.trim() })));
      setCambioVeh(null); setOk("Vehículo cambiado. El motivo queda en el historial.");
    }
    const cajaCambioVeh = (donde) => cambioVeh && cambioVeh.donde === donde ? h("div", { "data-ventas-cambio-veh": "1", style: { border: `1px solid ${CH.ambar.bd}`, background: CH.ambar.bg, borderRadius: "10px", padding: "8px", display: "flex", flexDirection: "column", gap: "6px", fontSize: "12.5px" } },
      h("div", null, "Cambiar el vehículo comprometido ", h("b", null, o.vehiculo_bc_no), " por ", h("b", null, cambioVeh.no), ". El anterior queda descartado y vuelve a Stock."),
      h(Field, { T, label: "Motivo del cambio (obligatorio)" }, h("span", { "data-ventas-motivo-veh": "1" }, h(Txt, { T, value: cambioVeh.motivo, onChange: (v) => setCambioVeh((x) => ({ ...x, motivo: v })), placeholder: "Por qué cambia de vehículo" }))),
      h("div", { style: { display: "flex", gap: "6px" } },
        h("button", { type: "button", "data-ventas-cambio-veh-ok": "1", onClick: confirmarCambioVeh, style: btn(T, "p") }, "Cambiar vehículo"),
        h("button", { type: "button", onClick: () => setCambioVeh(null), style: btn(T) }, "Cancelar"))) : null;
    async function toggleInteres(tabla, campo, arr, nuevo) {
      setErr("");
      const add = nuevo.filter((x) => !arr.includes(x)), del = arr.filter((x) => !nuevo.includes(x));
      try {
        for (const v of add) await q(sb().from(tabla).insert({ oportunidad_id: o.id, [campo]: v }));
        for (const v of del) await q(sb().from(tabla).delete().eq("oportunidad_id", o.id).eq(campo, v));
        await cargar();
        if (tabla === "ventas_oportunidad_vehiculo" && ctx.recargarStock) ctx.recargarStock();
      } catch (e) { setErr(errTxt(e)); }
    }

    // Tras facturar, todo bloqueado salvo la entrega (→ Ganada) por actividad; cambian solo admin, gerente y
    // responsable del CRM (Jose 20/12/2026; lo impide también la base, script 51)
    const vendida = faV.clave === "facturada" || faV.tipo === "ganada";
    const dis = !editable || (vendida && !ctx.fijaObj);
    const puedeReasignar = ctx.rol === "admin" || ctx.gestor; // jefe de ventas y gerente: van en ventas_gestor (script sandbox 20)
    // Responsables posibles: usuarios del CRM (script 28); si aún no está, los de las oportunidades
    const responsables = [...new Set([o.responsable_email, ...(ctx.personas.length ? ctx.personas.map((p) => p.email) : [yo, ...ctx.ops.map((x) => x.responsable_email)])].filter(Boolean))].sort();
    const fa = cat.fase[o.fase_id] || {};
    const ck = CH[colorFase(fa)] || CH.gris;
    const desdeH = d.hist.find((r) => r.campo === "fase_id" && String(r.valor_nuevo) === String(o.fase_id)) || d.hist.find((r) => r.campo === "alta");
    const desde = fa.clave === "facturada" && o.fecha_real_factura ? fFecha(o.fecha_real_factura) + " (factura)" : fa.compromiso && o.fecha_compromiso ? fFecha(o.fecha_compromiso) + " (señal)"
      : fa.tipo === "ganada" && (o.fecha_entrega || o.fecha_real_factura) ? (o.fecha_entrega ? fFecha(o.fecha_entrega) + " (entrega)" : fFecha(o.fecha_real_factura) + " (factura)")
      : fa.tipo === "perdida" && o.fecha_perdida ? fFecha(o.fecha_perdida) : desdeH ? fFecha(desdeH.fecha) : null;
    const escalera = cat.fases.filter((x) => x.activo && (x.tipo === "abierta" || x.tipo === "ganada"));
    const corta = (n) => String(n);
    const atrasada = fa.tipo === "abierta" && o.fecha_proxima_accion && new Date(o.fecha_proxima_accion) < iniDia();
    const ro = (label, valor, extra) => h("div", { style: { minWidth: 0 } }, h(Lbl, { T }, label), h("div", { style: { ...inp(T), background: T.bgAlt, minHeight: "36px" } }, valor == null || valor === "" ? h("span", { style: { color: T.inkFaint } }, "—") : valor, extra || null));
    const col = (titulo, ...hijos) => h("div", { style: { ...caja(T), display: "flex", flexDirection: "column", gap: "10px", minWidth: 0 } }, h(Titulo, { T }, titulo), ...hijos);
    const hayCompromiso = o.fecha_compromiso || o.vehiculo_bc_no || o.importe_compromiso != null;
    const conFactura = fa.clave === "facturada" || fa.tipo === "ganada";

    const barraAviso = avisoSalir ? h("div", { "data-ventas-aviso-sin-guardar": "1", style: { border: `1px solid ${CH.ambar.bd}`, background: CH.ambar.bg, color: CH.ambar.fg, borderRadius: "10px", padding: "8px 12px", flex: "1 1 100%", display: "flex", gap: "8px", alignItems: "center", flexWrap: "wrap", fontSize: "13px" } },
      h("b", null, "Tienes cambios sin guardar."), h("span", null, "¿Qué hago antes de " + avisoSalir.txt + "?"), h("span", { style: { flex: 1 } }),
      h("button", { type: "button", "data-ventas-aviso-guardar": "1", disabled: guardando, onClick: async () => { const a = avisoSalir.accion; if (await guardar()) { setAvisoSalir(null); hayCambiosRef.current = false; a(); } else setAvisoSalir(null); }, style: btn(T, "p") }, "Guardar y seguir"),
      h("button", { type: "button", "data-ventas-aviso-descartar": "1", onClick: () => { const a = avisoSalir.accion; setAvisoSalir(null); hayCambiosRef.current = false; setPrecioDet(null); setChoques([]); setAuto(null);
        setOp(Object.fromEntries(CAMPOS_OP.map((k) => [k, aForm(k, o[k])])));
        setFi(Object.fromEntries(CAMPOS_FICHA.map((k) => [k, aForm(k, d.ficha ? d.ficha[k] : (k === "tipo_cliente" ? "particular" : k === "cliente_anterior" || k === "preferencia_contacto" ? "desconocido" : null))])));
        a(); }, style: btn(T) }, "Descartar cambios"),
      h("button", { type: "button", "data-ventas-aviso-cancelar": "1", onClick: () => setAvisoSalir(null), style: btn(T) }, "Seguir editando")) : null;
    // Ficha A (Jose 16/12/2026): cabecera de resumen, pasos de fase, 4 tarjetas clave y pestañas
    const ultBC = (docsBC || [])[0];
    const precioT = o.importe_final != null ? [o.importe_final, "facturado"] : o.importe_compromiso != null ? [o.importe_compromiso, "pactado, IVA incl."] : o.importe_previsto != null ? [o.importe_previsto, "total de la operación, IVA incluido"] : null;
    const vehT = o._veh || (o.vehiculo_bc_no && ctx.st && ctx.st.stockIdx[o.vehiculo_bc_no]) || null;
    const elegido = (d.vehs || []).find((r) => r.estado === "elegido");
    const enEstudio = (d.vehs || []).filter((r) => r.estado !== "descartado");
    const vehTxt = o.vehiculo_bc_no ? [vehT ? [vehT.marca, vehT.modelo].filter(Boolean).join(" ") || o.vehiculo_bc_no : o.vehiculo_bc_no, [vehT ? codVeh(vehT) : null, vehT ? vehT.tipo : null, fa.compromiso || fa.tipo === "ganada" ? "comprometido" : "elegido"].filter(Boolean).join(" · ")]
      : elegido ? [elegido.vehiculo_bc_no, "elegido"] : enEstudio.length ? [enEstudio.length + (enEstudio.length === 1 ? " vehículo" : " vehículos") + " en estudio", enEstudio.slice(0, 3).map((r) => r.vehiculo_bc_no).join(", ")]
      : o.vehiculo_modelo_id ? [nombreModelo(cat, o.vehiculo_modelo_id), "modelo, sin unidad concreta"] : ["Sin vehículo", "aún sin elegir"];
    const tarj = (t, b, sub, k, naranja, onClick) => h(onClick ? "button" : "div", { type: onClick ? "button" : undefined, onClick, "data-ventas-ficha-tarjeta": k,
      style: { background: naranja ? R.sel : R.fondo, border: "none", borderRadius: "12px", padding: "14px 16px", minWidth: 0, textAlign: "left", fontFamily: "inherit", color: R.tx, cursor: onClick ? "pointer" : "default" } },
      h("div", { style: { fontSize: "12px", color: naranja ? R.ambarTxt : R.suave, fontWeight: 700, textTransform: "uppercase" } }, t),
      h("div", { style: { fontSize: "17px", fontWeight: 700, marginTop: "6px", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" } }, b),
      h("div", { style: { fontSize: "13px", color: atrasada && k === "proxima" ? R.rojo : R.suave, marginTop: "4px", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" } }, sub));
    const proxTarj = fa.tipo === "aplazada" ? ["Reactivar " + fFecha(o.fecha_reactivacion), "oportunidad aplazada"]
      : ["ganada", "perdida"].includes(fa.tipo) ? ["Cerrada", "sin próxima acción"]
      : [o.proxima_accion_nota || (o.fecha_proxima_accion ? "Sin nota" : "Sin próxima acción"), [o.fecha_proxima_accion ? fFechaHora(o.fecha_proxima_accion) : null, (cat.accion[o.accion_siguiente_id] || {}).nombre, atrasada ? "atrasada" : null].filter(Boolean).join(" · ") || "se fija registrando una actividad"];
    const ordenFase = fa.orden || 0;
    const vehElegido = o.vehiculo_bc_no || ((d.vehs || []).find((r) => r.estado === "elegido") || {}).vehiculo_bc_no || null;
    const PEST = [["actividad", "Actividad (" + d.acts.length + ")"], ["interes", "Elección de vehículo"], ["vehiculo", "Determinación del precio"], ["ofertas", "Ofertas (" + d.ofs.length + ")"], ["cliente", "Cliente"], ["datos", "Datos de la oportunidad"], ["historial", "Historial (" + d.hist.length + ")"]];
    const panelPest = (...hijos) => h("div", { "data-ventas-pest-cont": pest, style: { ...tarjeta({ padding: "18px 24px" }), display: "flex", flexDirection: "column", gap: "12px", minWidth: 0 } }, ...hijos);
    const btnF = (prim) => ({ height: "44px", padding: prim ? "0 20px" : "0 18px", borderRadius: "10px", border: prim ? "0" : "1px solid " + R.bordeHi, background: prim ? MARCA.principal : R.card, color: prim ? MARCA.negro : R.tx, fontFamily: "inherit", fontSize: prim ? "15px" : "14px", fontWeight: prim ? 700 : 400, cursor: "pointer", whiteSpace: "nowrap" });
    const meta = [numOp(o.numero), o.centro_responsable_id ? cat.nom(o.centro_responsable_id) : null, o.canal_id && cat.nom(o.canal_id) !== "—" ? cat.nom(o.canal_id) : null, o.fecha_entrada ? "entrada " + fFecha(o.fecha_entrada) : null].filter(Boolean).join(" · ");
    const subNombre = [d.ficha && d.ficha.bc_no ? "Cliente BC " + d.ficha.bc_no : "Sin vincular con BC", telCli(d.ficha, d.bc), mailCli(d.ficha, d.bc), "responsable " + (nomPersona(ctx.personas, o.responsable_email) || "—").split(" · ")[0]].filter(Boolean).join(" · ");
    return h(Panel, { T, onClose: cerrar },
      h("div", { onBlur: () => setTimeout(autoguardar, 0), style: { maxWidth: pest === "vehiculo" ? "1880px" : "1440px", margin: "0 auto", fontFamily: F.body, color: R.tx, display: "flex", flexDirection: "column", gap: "16px" } },   // Jose 24/12/2026: más ancho para la rejilla de accesorios
      // Cabecera
      h("div", { style: { display: "flex", flexWrap: "wrap", alignItems: "center", gap: "14px", position: "sticky", top: "-18px", background: T.bg, padding: "8px 0", zIndex: 2 } },
        h("button", { onClick: cerrar, "aria-label": "Volver a la agenda", style: { background: "none", border: "none", padding: 0, cursor: "pointer", fontFamily: "inherit", fontSize: "14px", color: R.tit } }, "← Volver"),
        h("span", { style: { fontSize: "14px", color: R.suave } }, meta),
        conBoton.length ? h(Chip, { c: "ambar" }, "Sin guardar: " + conBoton.slice(0, 3).join(", ") + (conBoton.length > 3 ? "…" : "")) : null,
        auto ? h("span", { "data-ventas-auto": auto.e, style: { fontSize: "13px", fontWeight: 600, color: auto.e === "mal" ? R.rojo : R.suave } }, auto.e === "guardando" ? "Guardando…" : auto.e === "ok" ? "✓ Guardado " + fFechaHora(auto.t).slice(-5) : "No se pudo guardar: " + auto.msg + ". Lo escrito sigue en pantalla. ",
          auto.e === "mal" ? h("button", { type: "button", onClick: autoguardar, style: { ...btn(T), padding: "2px 8px", fontSize: "12px" } }, "Reintentar") : null) : null,
        h("div", { style: { flex: 1 } }),
        !editable ? h("span", { style: { fontSize: "12px", color: T.warn, fontWeight: 600 } }, "Solo lectura: no eres el responsable (puedes registrar actividades)") : null,
        h("button", { "data-ventas-guardar-ficha": "1", disabled: !hayCambios || guardando, onClick: guardar, style: { ...btnF(false), opacity: hayCambios ? 1 : 0.5, cursor: hayCambios ? "pointer" : "default" } }, guardando ? "Guardando…" : "Guardar cambios"),
        h("button", { "data-ventas-banner-act": "1", onClick: () => pedir(() => salir(() => { setPest("actividad"); setNuevaAct(true); }), "registrar la actividad"), style: btnF(true) }, "+ Registrar actividad"),
        choques.map((c) => h("div", { key: c.tabla + c.k, "data-ventas-choque": c.k, style: { border: `1px solid ${CH.ambar.bd}`, background: CH.ambar.bg, color: CH.ambar.fg, borderRadius: "10px", padding: "8px 12px", flex: "1 1 100%", display: "flex", gap: "8px", alignItems: "center", flexWrap: "wrap", fontSize: "13px" } },
          h("span", { style: { flex: "1 1 300px" } }, "Otra persona ha cambiado «" + (c.tabla === "ventas_ficha" ? NOMBRES_FICHA[c.k] : NOMBRES_CAMPO[c.k] || c.k) + "» mientras lo editabas. Ha puesto: ", h("b", null, String(valorLegible(cat, c.k, c.suyo == null ? null : String(c.suyo))).slice(0, 200))),
          h("button", { type: "button", onClick: () => resolver(c, true), style: btn(T, "p") }, "Dejar lo mío"),
          h("button", { type: "button", onClick: () => resolver(c, false), style: btn(T) }, "Usar lo suyo"))),
        barraAviso),
      // Resumen: nombre, fase en pasos y 4 tarjetas clave (la fase solo se cambia registrando una actividad)
      h("div", { "data-ventas-fase-banner": "1", style: { ...tarjeta({ padding: "22px 26px" }), display: "flex", flexDirection: "column", gap: "18px" } },
        h("div", { style: { display: "flex", flexWrap: "wrap", alignItems: "flex-end", gap: "24px" } },
          h("div", { style: { flex: 1, minWidth: "260px" } },
            h("div", { style: { fontSize: "30px", fontWeight: 700, letterSpacing: "-0.3px" } }, nombreCli(d.ficha, d.bc)),
            h("div", { style: { fontSize: "14px", color: R.suave, marginTop: "6px" } }, subNombre)),
          o.valor_ponderado != null ? h("div", { style: { textAlign: "right" } },
            h("div", { style: { fontSize: "12px", color: R.suave, textTransform: "uppercase", letterSpacing: ".6px" } }, "Valor ponderado"),
            h("div", { style: { fontSize: "28px", fontWeight: 800, color: R.tit } }, eurT(o.valor_ponderado))) : null),
        h("div", null,
          h("div", { "data-ventas-pasos": "1", style: { display: "flex", flexWrap: "wrap", gap: "6px", fontSize: "13px" } },
            escalera.map((x) => { const act = x.id === o.fase_id, pasada = !act && (x.orden || 0) < ordenFase && fa.tipo !== "perdida";
              return h("span", { key: x.id, "aria-current": act ? "step" : undefined, style: act ? { padding: "6px 14px", borderRadius: "999px", background: MARCA.secundario, color: "#FFFFFF", fontWeight: 700 }
                : pasada ? { padding: "6px 12px", borderRadius: "999px", background: R.gris, color: R.suave } : { padding: "6px 12px", borderRadius: "999px", border: "1px dashed " + R.bordeHi, color: R.suave } },
                x.nombre + (act && x.probabilidad != null ? " · " + numES(x.probabilidad) + " %" : "")); }),
            ["perdida", "aplazada"].includes(fa.tipo) ? h("span", { style: { padding: "6px 14px", borderRadius: "999px", background: fa.tipo === "perdida" ? CH.fp.bg : CH.fa.bg, color: fa.tipo === "perdida" ? CH.fp.fg : CH.fa.fg, fontWeight: 700 } }, fa.nombre) : null),
          h("div", { style: { fontSize: "12px", color: R.suave, marginTop: "6px" } }, [desde ? "En " + fa.nombre + " desde el " + desde : null, "la fase solo se cambia registrando una actividad"].filter(Boolean).join(" · "))),
        h("div", { style: { display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(210px, 1fr))", gap: "14px" } },
          tarj("Próxima acción", proxTarj[0], proxTarj[1], "proxima", true),
          tarj("Vehículo", vehTxt[0], vehTxt[1], "vehiculo", false, () => setPest("vehiculo")),
          tarj(precioT ? "Precio" : "Precio previsto", precioT ? eurT(precioT[0]) : "—", precioT ? precioT[1] : "sin precio todavía", "precio", false, () => setPest("vehiculo")),
          tarj("Ofertas BC", docsBC == null ? "…" : docsBC.length + (docsBC.length === 1 ? " abierta" : " abiertas"), ultBC ? "última " + ultBC.numero + (ultBC.importe_con_iva != null ? " · " + eurT(ultBC.importe_con_iva) : "") + " · " + fFecha(ultBC.fecha) : "ninguna enlazada", "ofertas", false, () => setPest("ofertas")))),
      err ? h("div", { style: {} }, h(Aviso, { T, tipo: "error" }, err)) : null,
      ok ? h("div", { style: {} }, h(Aviso, { T, tipo: "ok" }, ok)) : null,
      vendida ? h("div", { "data-ventas-vendida": "1", style: {} }, h(Aviso, { T },
        (faV.tipo === "ganada" ? "Ganada: " : "Facturada: ") + "la oportunidad está cerrada. " + (faV.tipo === "ganada" ? "" : "Solo se puede registrar la entrega (actividad → Ganada). ")
        + (ctx.fijaObj ? "Tú puedes corregirla (gerente, responsable del CRM o administrador)." : "Para corregir algo, el gerente, el responsable del CRM o un administrador."))) : null,
      // Pestañas
      h("div", { role: "tablist", style: { display: "flex", flexWrap: "wrap", gap: "4px", borderBottom: `1px solid ${R.borde}` } },
        // Jose 24/12/2026: a «Determinación del precio» solo se entra con el vehículo elegido en «Elección de vehículo»
        PEST.map(([k, l]) => h("button", { key: k, role: "tab", "aria-selected": pest === k, "data-ventas-pest": k, disabled: k === "vehiculo" && !vehElegido,
          title: k === "vehiculo" && !vehElegido ? "Elige antes el vehículo en «Elección de vehículo»" : undefined, onClick: () => irPest(k),
          style: { padding: "12px 18px", fontSize: "15px", fontFamily: "inherit", background: "none", border: "none", borderBottom: `3px solid ${pest === k ? MARCA.principal : "transparent"}`, marginBottom: "-1px", fontWeight: pest === k ? 700 : 400, color: pest === k ? R.tx : R.suave, cursor: k === "vehiculo" && !vehElegido ? "not-allowed" : "pointer", opacity: k === "vehiculo" && !vehElegido ? 0.45 : 1 } }, l))),
      pest === "actividad" ? panelPest(h(BloqueActividades, { ctx, sinBoton: true, o: { ...o, _intC: d.intC, _intM: d.intM, _intV: d.intV, _ficha: d.ficha, _bc: d.bc }, acts: d.acts, nueva: nuevaAct, setNueva: (v) => (v ? pedir(() => setNuevaAct(true), "registrar la actividad") : setNuevaAct(false)), onHecho: cargar }))
      : pest === "interes" ? panelPest(
          // Jose 23/12/2026: primero «Filtro libre» (preferencias, aunque no las tengamos) y después «Filtro sobre vehículos»
          h("div", { style: { marginBottom: "12px" } }, h(Lbl, { T }, "Filtro libre (preferencias del cliente)"),
            h(SelectorIntereses, { ctx, disabled: dis, valC: d.intC, valM: d.intM, onC: (v) => toggleInteres("ventas_oportunidad_catalogo", "catalogo_id", d.intC, v), onM: (v) => toggleInteres("ventas_oportunidad_modelo", "modelo_id", d.intM, v) })),
          h("div", { style: { marginBottom: "10px" } }, h(Lbl, { T }, "Filtro sobre vehículos (BC / HQ)"),
            cajaCambioVeh("interes"),
            h(VehiculosInteres, { ctx, disabled: dis, items: d.vehs, opId: o.id, onAdd: vehAnadir, onEstado: vehEstado, onElegir: vehElegir, onQuitarEleccion: vehQuitarEleccion, comprometido: !!(fa.compromiso || fa.tipo === "ganada") }))
          // Jose 24/12/2026: quitados el selector «Vehículo concreto» y el «Tipo» de la ficha; el vehículo se elige con los filtros de arriba
          )
      : pest === "vehiculo" && !vehElegido ? panelPest(h(Aviso, { T }, "Elige antes el vehículo en la pestaña «Elección de vehículo»."),
          h("button", { type: "button", onClick: () => setPest("interes"), style: btn(T, "p") }, "Ir a Elección de vehículo"))
      : pest === "vehiculo" ? panelPest(
          (() => {
            // Precio de venta previsto junto al vehículo (Jose 15/12/2026): se PROPONE el precio del mes con un botón.
            const vs = d.vehs || [];
            const nv = op.vehiculo_bc_no || (vs.find((r) => r.estado === "elegido") || {}).vehiculo_bc_no
              || (vs.filter((r) => r.estado !== "descartado").length === 1 ? vs.find((r) => r.estado !== "descartado").vehiculo_bc_no : null);
            const enStock = nv && ctx.st ? ctx.st.stockIdx[nv] : null;
            if (nv && !enStock && datosVeh[nv] === undefined) {
              setDatosVeh((x) => ({ ...x, [nv]: null }));
              q(sb().from("ventas_vehiculo_datos").select("*").eq("no", nv).maybeSingle()).then((r) => setDatosVeh((x) => ({ ...x, [nv]: r || false }))).catch(() => {});
            }
            const sv = enStock || (nv && datosVeh[nv]) || null;
            const alq = !!(sv && esAlquiler(sv));
            // Script 73 (Jose 24/12/2026): el cálculo aplica también a alquiler, con el precio del mes elegido como partida
            const gest = !!(sv && /gesti/i.test(String(sv.tipo || "")));
            const calcAp = !!(nv && sv);   // el cálculo de la oferta aplica (script 81: también gestión de venta)
            if (nv && alq && cuadroOp[nv] === undefined) {
              setCuadroOp((x) => ({ ...x, [nv]: null }));
              q(sb().rpc("ventas_cuadro_alquiler", { p_no: nv })).then((r) => setCuadroOp((x) => ({ ...x, [nv]: r || false }))).catch(() => setCuadroOp((x) => ({ ...x, [nv]: false })));
            }
            const tipoC = op.tipo_comprador === "exento" ? "exento" : "particular";
            const cu = alq && cuadroOp[nv] && cuadroOp[nv].ok ? cuadroOp[nv] : null;
            const mAct = cu ? (cu.meses[cu.mes_actual] || {})[tipoC] : null;
            const pl = alq ? (mAct && mAct.total != null ? { precio: Number(mAct.total), txt: TIPO_COMPRADOR[tipoC].toLowerCase() + ", " + mesCorto(mAct.mes) + " (mes " + mAct.n + ")", iedmt: Number(mAct.iedmt_efectivo), mes: mAct.mes, detalle: mAct } : null)
              : (sv ? precioLista(sv) : null);
            const pmR = pl ? r2(pl.precio) : null;
            const fila = { fontSize: "12px", color: T.inkSoft, marginTop: "3px", display: "flex", gap: "6px", alignItems: "center", flexWrap: "wrap" };
            const pq = precioPreg && precioPreg.nv === nv ? precioPreg : null;
            const esGestor = ctx.rol === "admin" || ctx.gestor;
            // Alquiler (script 73): precio del vehículo = el del mes elegido (precio_detalle); el de la oportunidad es el total
            const vehPrAct = alq && o.precio_detalle && o.precio_detalle.total != null && (o.precio_vehiculo_bc_no || nv) === nv ? r2(Number(o.precio_detalle.total)) : null;
            const usarAlq = async (x) => {
              setErr("");
              const det = x.detalle || { total: x.precio, mes: x.mes || null, iedmt_efectivo: x.iedmt != null ? x.iedmt : null, tipo: tipoC };
              try {
                await q(sb().rpc("ventas_precio_alquiler_usar", { p_op: o.id, p_vehiculo: nv, p_detalle: det, p_tipo_comprador: tipoC }));
                setPrecioPreg(null); await cargar(); setAjTick((t) => t + 1);
              } catch (e) { setErr(/ventas_precio_alquiler_usar|function|schema cache/i.test(errTxt(e)) ? "Falta ejecutar el script 73 en Supabase." : errTxt(e)); }
            };
            return h("div", { "data-ventas-precio-previsto": "1" },
              verVehPrecio && sv ? h(VehiculoDetalle, { ctx, s: sv, opId: o.id, onClose: () => setVerVehPrecio(false), tipoComprador: tipoC, onTipoComprador: dis ? null : (v) => so("tipo_comprador")(v === "exento" ? "exento" : ""),
                onUsarPrecio: calcAp && !alq ? null : (precio, txt, ex) => setPrecioPreg({ nv, precio, txt, iedmt: ex ? ex.iedmt : null, mes: ex ? ex.mes : null, detalle: ex ? ex.detalle : null }) }) : null,
              alq ? h("div", { "data-ventas-comprador-op": nv, style: { ...fila, marginTop: 0, marginBottom: "6px" } },
                h("span", { style: { fontWeight: 700, color: T.ink } }, "Comprador:"),
                h("select", { "data-ventas-tipo-comprador": nv, disabled: dis, value: tipoC, onChange: (e) => so("tipo_comprador")(e.target.value === "exento" ? "exento" : ""), style: { ...inp(T), width: "auto", padding: "2px 6px" } },
                  h("option", { value: "particular" }, "Particular"), h("option", { value: "exento" }, "Comprador exento (mantiene la exención)")),
                tipoC === "exento" ? h("label", { style: { display: "flex", gap: "4px", alignItems: "center" }, title: "Solo un gestor o un administrador" },
                  h("input", { type: "checkbox", "data-ventas-exencion-ok": nv, disabled: dis || !esGestor, checked: op.exencion_confirmada === "true", onChange: (e) => so("exencion_confirmada")(String(e.target.checked)) }),
                  "Exención confirmada (gestor)") : null,
                tipoC === "exento" && op.exencion_confirmada !== "true" ? h(Chip, { c: "ambar" }, "Sin confirmar: se calcula como si Liberty pagara el IEDMT") : null,
                // Jose 24/12/2026: quitado «Alquiler puente»
                null) : null,
              // Un solo precio (Jose 22/12/2026): ya no hay «Precio pactado» en la ficha. Desde Compromiso, este precio es el
              // pactado (importe_compromiso, que siguen usando objetivos, ponderado y comisión) y solo Dirección lo corrige.
              // Nuevos y ocasión (Jose 24/12/2026): precio y descuento al cliente son UN MISMO dato aquí y en el cálculo de la
              // oferta (el cálculo abre siempre con este precio). Sin «Traer precio», que lo machacaba; alquiler y gestión, igual.
              // Jose 24/12/2026: en nuevos y ocasión el precio se compone en el cálculo de abajo; arriba solo el vehículo
              calcAp ? h("div", { "data-ventas-precio-cab": nv, style: { display: "flex", gap: "14px", alignItems: "baseline", flexWrap: "wrap", padding: "8px 12px", border: "1px solid " + T.border, borderRadius: "10px", background: T.bgAlt, fontSize: "13px" } },
                h("b", { style: { color: T.ink, fontSize: "14px" } }, codVeh(sv)),
                h("span", null, [sv.marca, sv.modelo].filter(Boolean).join(" ") || sv.descripcion || nv),
                sv.tipo ? h(Chip, { c: "gris" }, sv.tipo) : null,
                !alq && pmR != null ? h("span", null, gest ? "Precio de venta: " : "PVP de BC: ", h("b", { style: { color: T.ink } }, eurT(pmR)), gest ? " sin IVA (precio final)" : " IVA incl.") : null,
                alq ? h("span", { "data-ventas-precio-det": nv }, "Precio determinado: ", vehPrAct != null
                  ? h(React.Fragment, null, h("b", { style: { color: T.ink } }, eurT(vehPrAct)), " IVA incl." + (o.precio_detalle && o.precio_detalle.mes ? " · " + mesCorto(o.precio_detalle.mes) + (o.precio_detalle.n != null ? " (mes " + o.precio_detalle.n + ")" : "") : "") + (o.precio_detalle && o.precio_detalle.tipo ? " · " + (o.precio_detalle.tipo === "particular" ? "particular" : "exento") : ""))
                  : h("span", { style: { color: CH.ambar.fg } }, "sin fijar: tráelo o elige otro mes en el cuadro")) : null,
                h("button", { type: "button", "data-ventas-ver-cuadro": nv, onClick: () => setVerVehPrecio(true), style: { ...btn(T), padding: "1px 8px", fontSize: "12px", marginLeft: "auto" } }, alq ? "Ver cuadro / otro mes" : "Ver ficha"),
                // Jose 24/12/2026: nota con la fórmula
                h("div", { "data-ventas-nota-margen": "1", style: { flexBasis: "100%", fontSize: "11.5px", color: T.inkFaint } },
                  "Todos los márgenes se calculan sobre venta: % = margen ÷ precio sin IVA. Precio sin IVA de un accesorio = coste ÷ (1 − %) + horas × tarifa hora; su coste = coste + horas × coste hora (tarifa y coste hora de Parámetros)."))
              : null,
              calcAp && (alq || o.importe_compromiso == null) ? null : (() => { const pactado = o.importe_compromiso != null; const bloq = dis || (pactado && !ctx.fijaObj);
                return h(Field, { T, label: pactado ? "Precio de venta pactado, IVA incl. (€)" : "Precio de venta previsto, IVA incl. (€)" },
                  h("span", { "data-ventas-precio-ficha": "1" }, h(Txt, { T, disabled: bloq, type: "number", value: pactado ? op.importe_compromiso : op.importe_previsto,
                    onChange: (v) => { so("importe_previsto")(v); so("precio_vehiculo_bc_no")(nv || ""); if (pactado) so("importe_compromiso")(v); } }),
                    pactado ? h("div", { style: { fontSize: "11.5px", color: T.inkFaint, marginTop: "2px" } }, "Fijado al pasar a Compromiso." + (ctx.fijaObj ? " Lo puedes corregir (Dirección)." : " Solo Dirección lo corrige."))
                    : false && calcAp && pmR != null ? h("div", { "data-ventas-dto-ficha": nv, style: { ...fila, marginTop: "4px" } },
                        "PVP " + eurT(pmR) + " · descuento al cliente, IVA incl.:",
                        h(NumInp, { T, disabled: bloq, value: op.importe_previsto === "" || op.importe_previsto == null ? "" : String(r2(pmR - Number(op.importe_previsto))),
                          onChange: (v) => { const dd = v === "" || v == null ? 0 : Number(String(v).replace(",", ".")); so("importe_previsto")(String(r2(pmR - (isFinite(dd) ? dd : 0)))); so("precio_vehiculo_bc_no")(nv || ""); },
                          style: { ...inp(T), width: "110px", padding: "2px 6px" } }),
                        h("span", { style: { color: T.inkFaint } }, "(es el mismo dato que en el «Cálculo de la oferta»)")) : null)); })(),
              pq
                // Jose 15/12/2026: el botón trae el precio y PREGUNTA antes de ponerlo, diciendo de qué mes es
                ? h("div", { "data-ventas-precio-preg": nv, style: { ...fila, background: T.bgAlt, borderRadius: "8px", padding: "4px 8px" } },
                  alq ? "¿Usar " + eurT(pq.precio) + " (" + codVeh(sv) + ", " + pq.txt + ") como precio del vehículo? Se guarda ya y, si hay cálculo, se rehace con este precio."
                    : "¿Añadir " + eurT(pq.precio) + " (" + codVeh(sv) + ", " + pq.txt + ") como precio de venta previsto?",
                  h("button", { type: "button", "data-ventas-precio-si": nv, onClick: () => {
                    if (alq) return usarAlq(pq);
                    so("importe_previsto")(String(pq.precio)); so("precio_vehiculo_bc_no")(nv || ""); if (o.importe_compromiso != null) so("importe_compromiso")(String(pq.precio));
                    if (pq.iedmt != null) { so("iedmt_liberty")(String(Math.round(pq.iedmt * 100) / 100)); so("iedmt_mes")(pq.mes); }
                    if (pq.detalle) setPrecioDet(pq.detalle);
                    setPrecioPreg(null); }, style: { ...btn(T, "p"), padding: "1px 10px", fontSize: "12px" } }, "Sí"),
                  h("button", { type: "button", onClick: () => setPrecioPreg(null), style: { ...btn(T), padding: "1px 10px", fontSize: "12px" } }, "No"))
                : pmR != null && !dis && (o.importe_compromiso == null || ctx.fijaObj || alq) && (!calcAp || alq) ? h("div", { style: fila },
                  codVeh(sv) + " · " + pl.txt + ": ", h("b", { style: { color: T.ink } }, eurT(pmR)),
                  Number(alq ? vehPrAct : op.importe_previsto) !== pmR ? h("button", { type: "button", "data-ventas-usar-precio": nv, onClick: () => setPrecioPreg({ nv, precio: pmR, txt: pl.txt, iedmt: pl.iedmt != null ? pl.iedmt : null, mes: pl.mes || null, detalle: pl.detalle || null }), style: { ...btn(T), padding: "1px 8px", fontSize: "12px" } }, "Traer precio") : h("span", null, "✓ es el actual"),
                  alq ? null : h("button", { type: "button", "data-ventas-ver-cuadro": nv, onClick: () => setVerVehPrecio(true), style: { ...btn(T), padding: "1px 8px", fontSize: "12px" } }, "Ver ficha"))
                : null,
              alq ? h("div", { "data-ventas-iedmt-op": nv, style: { ...fila, marginTop: "6px" } },
                h("span", null, "IEDMT que pagaría Liberty vendiendo este mes: ", h("b", { style: { color: T.ink } }, mAct ? eur(mAct.iedmt_efectivo) : "…")),
                op.iedmt_liberty !== "" && op.iedmt_liberty != null ? h("span", null, "· guardado con el precio: " + eur(Number(op.iedmt_liberty)) + (op.iedmt_mes ? " (" + mesCorto(op.iedmt_mes) + ")" : "")) : null,
                cu && cu.vehiculo && cu.vehiculo.compra == null ? h("span", { style: { color: CH.rojo.fg } }, "· sin factura de compra original en BC") : null) : null,
              alq ? h(PrecioObjetivoOp, { ctx, o, cu, tipoC, recargar: cargar, setErr }) : null,
              // Gestión de venta: datos para el margen de intermediación (script 44)
              gest && !calcAp ? h(Grid, { min: 160 },
                h(Field, { T, label: "Precio propietario, sin IVA (€)" }, h(Txt, { T, disabled: dis, type: "number", value: op.gestion_liquidacion, onChange: so("gestion_liquidacion") })),
                h(Field, { T, label: "Gastos directos, sin IVA (€)" }, h(Txt, { T, disabled: dis, type: "number", value: op.gestion_gastos, onChange: so("gestion_gastos") }))) : null,

              calcAp ? h("div", { style: { fontWeight: 800, color: T.ink, fontSize: "14px", marginTop: "10px" } }, "Cálculo del precio") : null,
              calcAp ? h(CalculoOfertaOp, { ctx, o, vtTick, vtMsg, prov: (d.bc && d.bc.provincia) || (d.ficha && d.ficha.provincia) || null, enLinea: true, ajTick, onHecho: () => { cargar(); setAjTick((x) => x + 1); },
                promosEl: alq || gest ? null : h(AjustesVenta, { ctx, o, op, so, dis, sv, pl, enCalc: true, tipoCli: d.ficha ? d.ficha.tipo_cliente : "particular", onCambio: () => setAjTick((x) => x + 1) }),
                comEl: h(ComisionOp, { key: "com" + ajTick, ctx, o, nv, recargar: cargar, setErr }) }) : null,
              nv && !calcAp ? h(ComisionOp, { key: "com" + ajTick, ctx, o, nv, recargar: cargar, setErr }) : null,
              calcAp ? null : h("div", { style: { fontSize: "11.5px", color: T.inkFaint, marginTop: "2px" } }, "El valor de la oportunidad usa el precio pactado si lo hay; si no, este. Si cambias el tipo de comprador, vuelve a traer el precio."));
          })())
      : pest === "ofertas" ? panelPest(h(BloqueOfertas, { ctx, o: { ...o, _intV: d.intV, _ficha: d.ficha, _bc: d.bc }, ofs: d.ofs, onHecho: cargar, irCalculo: (msg) => { setVtMsg(msg || ""); setVtTick((x) => x + 1); setPest("vehiculo"); } }))
      : pest === "cliente" ? h(BloqueCliente, { ctx, d, fi, sf, op, so, editable, bcManda, recargar: cargar, setErr, pendFi: Object.keys(cambiosFi).length > 0 })
      : pest === "datos" ? panelPest(
          // Jose 24/12/2026: señal, factura y entrega salen de «Determinación del precio»
          hayCompromiso || fa.compromiso || fa.tipo === "ganada" ? h(React.Fragment, null,
            h(Grid, { min: 110 },
              // Señal (Jose 23/12/2026): no editable; solo se ve si se registró en el Compromiso
              o.importe_senal != null || (fa.compromiso && o.fecha_compromiso) ? h(Field, { T, label: "Fecha señal" }, h("div", { "data-ventas-senal-ro": "1", style: { ...inp(T), background: T.bgAlt } }, fFecha(o.fecha_compromiso))) : null,
              o.importe_senal != null ? h(Field, { T, label: "Importe señal" }, h("div", { style: { ...inp(T), background: T.bgAlt, textAlign: "right" } }, eur2(o.importe_senal))) : null))
            : h("div", { style: { fontSize: "12.5px", color: T.inkFaint } }, "Sin compromiso todavía. La señal se registra al pasar a Compromiso desde una actividad."),
          // Script 82: recibos de la señal y de las entregas a cuenta
          hayCompromiso || fa.compromiso || fa.tipo === "ganada" ? h(RecibosOp, { ctx, o, ofs: d.ofs, fi: d.ficha, bc: d.bc, puede: !dis, enCompromiso: fa.clave === "compromiso" }) : null,
          // Jose 23/12/2026: fecha prevista editable hasta que se emita la factura; después, factura y fecha sin editar
          !o.factura_bc_no ? h(Field, { T, label: "Fecha prevista factura" }, h(Txt, { T, disabled: dis, type: "date", value: op.fecha_prevista_factura, onChange: so("fecha_prevista_factura") })) : null,
          h("div", null, h(Lbl, { T }, "Factura de venta (BC)"),
            conFactura && (!o.factura_bc_no || ctx.rol === "admin") ? h(FacturaSelector, { ctx, opId: id, disabled: dis, clienteNo: d.ficha && d.ficha.bc_no, vehiculoNo: op.vehiculo_bc_no, value: op.factura_bc_no || null, onChange: so("factura_bc_no") }) : null,
            h("div", { "data-ventas-factura-ro": "1", style: { ...inp(T), background: T.bgAlt, marginTop: conFactura && (!o.factura_bc_no || ctx.rol === "admin") ? "6px" : 0 } },
              o.factura_bc_no || o.fecha_real_factura ? [o.factura_bc_no ? facNo(o.factura_bc_no) : "—", fFecha(o.fecha_real_factura), eur(o.importe_final)].join(" · ") : h("span", { style: { color: T.inkFaint } }, "Se elige al pasar a Facturada desde una actividad"))),
          fa.tipo === "ganada" ? h(Field, { T, label: "Fecha de entrega (matriculada y entregada)" }, h(Txt, { T, disabled: dis, type: "date", value: op.fecha_entrega, onChange: so("fecha_entrega") })) : null,
          (hayCompromiso || ["ganada", "perdida"].includes(fa.tipo)) && editable ? h("div", { style: { fontSize: "11.5px", color: T.inkFaint } }, "Corregir estos datos queda registrado en el historial.") : null,
          !bcManda && fa.tipo === "abierta" && fa.clave !== "facturada" ? h("div", { style: { fontSize: "12px", color: T.warn } }, "Para pasar a Facturada la ficha debe estar vinculada con BC (bloque Cliente).") : null,
          // Pérdida (Jose 24/12/2026): aquí, porque a «Determinación del precio» no se entra sin vehículo
          fa.tipo === "perdida" || o.motivo_perdida_id ? h(Grid, { min: 110 },
            h(Field, { T, label: "Fecha de pérdida" }, h(Txt, { T, disabled: dis, type: "date", value: op.fecha_perdida, onChange: so("fecha_perdida") })),
            h(Field, { T, label: "Motivo de pérdida" }, h(Sel, { T, disabled: dis, value: op.motivo_perdida_id, onChange: so("motivo_perdida_id"), options: cat.ops("motivo_perdida", op.motivo_perdida_id) }))) : null,
          // Jose 23/12/2026: el texto de la solicitud pasa de Interés a Datos de la oportunidad
          h(Field, { T, label: "Texto solicitud" }, h(Txt, { T, disabled: dis, rows: 3, value: op.autocaravana_interes_txt, onChange: so("autocaravana_interes_txt"), placeholder: "Contenido del correo, WhatsApp, o breve explicación de lo dicho por teléfono o visita" })),
          fa.tipo === "aplazada" ? h(Field, { T, label: "Fecha de reactivación", req: true }, h(Txt, { T, disabled: dis, type: "date", value: op.fecha_reactivacion, onChange: so("fecha_reactivacion") })) : null,
          h(Field, { T, label: "Responsable" + (puedeReasignar ? "" : " (lo cambia jefe de ventas, gerente o admin)") }, h(Sel, { T, disabled: dis || !puedeReasignar, value: op.responsable_email, vacioTxt: false, onChange: so("responsable_email"), options: responsables.map((e) => [e, nomPersona(ctx.personas, e)]) })),
          h(Corresponsables, { ctx, o, principal: op.responsable_email, onCambio: cargar }),
          h(Grid, { min: 110 },
            h(Field, { T, label: "Centro responsable" }, h(Sel, { T, disabled: dis, value: op.centro_responsable_id, onChange: so("centro_responsable_id"), options: cat.ops("centro", op.centro_responsable_id) })),
            h(Field, { T, label: "Centro de origen" }, h(Sel, { T, disabled: dis, value: op.centro_origen_id, onChange: so("centro_origen_id"), options: cat.ops("centro", op.centro_origen_id) })),
            h(Field, { T, label: "Canal" }, h(Sel, { T, disabled: dis, value: op.canal_id, onChange: so("canal_id"), options: cat.ops("canal", op.canal_id) })),
            h(Field, { T, label: "Campaña" }, h(Sel, { T, disabled: dis, value: op.campana_id, onChange: so("campana_id"), options: cat.ops("campana", op.campana_id) })),
            h(Field, { T, label: "Horizonte" }, h(Sel, { T, disabled: dis, value: op.horizonte_id, onChange: so("horizonte_id"), options: cat.ops("horizonte", op.horizonte_id) })),
            h(Field, { T, label: "Fecha de entrada" }, h(Txt, { T, disabled: dis, type: "datetime-local", value: op.fecha_entrada, onChange: so("fecha_entrada") }))),
          h(Field, { T, label: "Observaciones (notas del comercial)" }, h(Txt, { T, disabled: dis, rows: 3, value: op.observaciones, onChange: so("observaciones") })))
      : panelPest(h(BloqueHistorial, { ctx, hist: d.hist }))));
  }

  // Corresponsables (Jose 23/12/2026, script 66): los añade o quita el jefe de ventas y superiores; el % lo cambia
  // Dirección (gerente, responsable del CRM, admin). Sin % puestos, reparto a partes iguales.
  function Corresponsables({ ctx, o, principal, onCambio }) {
    const { T } = ctx;
    const [lista, setLista] = useState(null);
    const [nuevo, setNuevo] = useState("");
    const [pcts, setPcts] = useState(null);
    const [err, setErr] = useState("");
    const nomC = (e) => ((ctx.personas || []).find((p) => p.email === e) || {}).nombre || corto(e);
    const puede = ctx.rol === "admin" || ctx.gestor, dir = ctx.rol === "admin" || ctx.fijaObj;
    async function leer() { const r = await leerSuave(sb().from("ventas_oportunidad_responsable").select("*").eq("oportunidad_id", o.id).order("created_at")); setLista(r); }
    useEffect(() => { leer(); }, [o.id]);
    if (lista == null) return null;   // sin script 66 no sale nada
    const tmp = { responsable_email: principal, _corr: lista };
    const pctTxt = (e) => String(Math.round(cuotaDe(tmp, e) * 1000) / 10).replace(".", ",") + " %";
    async function hacer(fn) { setErr(""); try { await fn(); await leer(); setNuevo(""); setPcts(null); if (onCambio) await onCambio(); if (ctx.recargar) ctx.recargar(); } catch (e) { setErr(errTxt(e)); } }
    const candidatos = (ctx.personas || []).map((p) => p.email).filter((e) => e && e !== principal && !lista.some((c) => c.email === e));
    async function guardarPcts() {
      const vals = lista.map((c) => [c.email, pcts[c.email] === "" || pcts[c.email] == null ? null : Number(String(pcts[c.email]).replace(",", "."))]);
      const todos = vals.every(([, v]) => v != null), ninguno = vals.every(([, v]) => v == null);
      if (!todos && !ninguno) throw new Error("Pon el % de todos los corresponsables, o de ninguno (a partes iguales).");
      if (todos && vals.reduce((t, [, v]) => t + v, 0) > 100) throw new Error("Los corresponsables suman más del 100 %.");
      for (const [e, v] of vals) await q(sb().from("ventas_oportunidad_responsable").update({ porcentaje: v }).eq("oportunidad_id", o.id).eq("email", e).select("email"));
    }
    return h("div", { "data-ventas-corresponsables": "1", style: { margin: "4px 0 12px" } },
      h(Lbl, { T }, "Corresponsables (comisión y aportación a objetivos repartidas)"),
      h("div", { style: { display: "flex", flexWrap: "wrap", gap: "6px", alignItems: "center", fontSize: "12.5px" } },
        lista.length ? h(Chip, { c: "azul", title: "Responsable principal" }, nomC(principal) + " · " + pctTxt(principal)) : null,
        lista.map((c) => h("span", { key: c.email, style: { display: "inline-flex", alignItems: "center", gap: "4px" } },
          h(Chip, { c: "gris" }, nomC(c.email) + " · " + pctTxt(c.email)),
          pcts ? h("input", { value: pcts[c.email] ?? "", onChange: (e) => setPcts({ ...pcts, [c.email]: e.target.value }), placeholder: "%", style: { ...inp(T), width: "60px", padding: "2px 6px" } }) : null,
          puede && !pcts ? h("button", { type: "button", "aria-label": "Quitar", onClick: () => hacer(() => q(sb().from("ventas_oportunidad_responsable").delete().eq("oportunidad_id", o.id).eq("email", c.email).select("email"))), style: { ...btn(T), padding: "0 6px", fontSize: "12px" } }, "✕") : null)),
        !lista.length ? h("span", { style: { color: T.inkFaint } }, "Ninguno: todo para el responsable.") : null,
        puede && !pcts && candidatos.length ? h("span", { style: { display: "inline-flex", gap: "4px", alignItems: "center" } },
          h("select", { value: nuevo, onChange: (e) => setNuevo(e.target.value), style: { ...inp(T), width: "auto", padding: "2px 6px" } },
            h("option", { value: "" }, "Añadir corresponsable…"), candidatos.map((e) => h("option", { key: e, value: e }, nomC(e)))),
          nuevo ? h("button", { type: "button", "data-ventas-corresp-add": "1", onClick: () => hacer(() => q(sb().from("ventas_oportunidad_responsable").insert({ oportunidad_id: o.id, email: nuevo }).select("email"))), style: { ...btn(T, "p"), padding: "1px 8px", fontSize: "12px" } }, "Añadir") : null) : null,
        dir && lista.length && !pcts ? h("button", { type: "button", onClick: () => setPcts(Object.fromEntries(lista.map((c) => [c.email, c.porcentaje == null ? "" : String(Number(c.porcentaje))]))), style: { ...btn(T), padding: "1px 8px", fontSize: "12px" } }, "Cambiar %") : null,
        pcts ? h(React.Fragment, null,
          h("button", { type: "button", onClick: () => hacer(guardarPcts), style: { ...btn(T, "p"), padding: "1px 8px", fontSize: "12px" } }, "Guardar %"),
          h("button", { type: "button", onClick: () => setPcts(null), style: { ...btn(T), padding: "1px 8px", fontSize: "12px" } }, "Cancelar"),
          h("span", { style: { fontSize: "11.5px", color: T.inkFaint } }, "Vacío en todos = a partes iguales; el principal se queda el resto")) : null),
      err ? h(Aviso, { T, tipo: "error" }, err) : null);
  }

  // ----- Alta y cambio de clientes en BC (Jose 26/12/2026) -----
  // Siempre con botón, en Liberty (Costa Blanca se sincroniza sola en BC). Lo escribe la Edge Function ventas-bc-escribe, de
  // momento solo en el entorno CRM-PRUEBAS: ahí el cliente creado NO se vincula con la ficha (su nº no es el del BC real).
  const CAMPOS_BC = [["displayName", "Nombre o razón social", 2], ["taxRegistrationNumber", "NIF"], ["country", "País (2 letras)"], ["addressLine1", "Dirección", 2], ["postalCode", "CP"], ["city", "Población"], ["state", "Provincia"], ["phoneNumber", "Teléfono"], ["email", "Correo", 2]];
  const nomBC = (k) => (CAMPOS_BC.find((x) => x[0] === k) || [k, k])[1];
  // Lo que la ficha del CRM puede aportar a BC (Jose 26/12/2026: al vincular, «yo tengo más datos ahora de los que hay en BC»)
  const fichaABC = (fi) => ({ displayName: String(fi.nombre || "").trim(), taxRegistrationNumber: String(fi.nif || "").toUpperCase().replace(/[^A-Z0-9]/g, ""), postalCode: String(fi.cp || "").trim(), city: String(fi.localidad || "").trim(), state: String(fi.provincia || "").trim(), phoneNumber: String(fi.telefono || "").trim(), email: String(fi.email || "").trim().toLowerCase() });
  const mismoBC = (k, a, b) => { const n = (v) => (k === "phoneNumber" ? String(v || "").replace(/\D/g, "").slice(-9) : String(v || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(k === "taxRegistrationNumber" ? /[^a-z0-9]/g : /\s+/g, k === "taxRegistrationNumber" ? "" : " ").trim()); return n(a) === n(b); };
  // Compara la ficha con BC: lo que en BC está vacío y lo que es distinto. El teléfono que ya está como móvil en BC no cuenta.
  function compararBC(fi, datos, movil) {
    const x = fichaABC(fi), ks = Object.keys(x).filter((k) => x[k] && !mismoBC(k, x[k], datos[k]) && !(k === "phoneNumber" && movil && mismoBC(k, x[k], movil)));
    return { x, faltan: ks.filter((k) => !String(datos[k] || "").trim()), distintos: ks.filter((k) => String(datos[k] || "").trim()) };
  }
  async function escribirBC(cuerpo) {
    const { data, error } = await sb().functions.invoke("ventas-bc-escribe", { body: cuerpo });
    if (error) throw new Error(/404|not found|Failed to send/i.test(String(error.message)) ? "Falta desplegar la función «ventas-bc-escribe» en Supabase (Edge Functions)." : errTxt(error));
    if (!data) throw new Error("BC no contestó");
    if (!data.ok && !data.duplicados) throw new Error(data.error === "Acción no válida" ? "La función «ventas-bc-escribe» de Supabase es la antigua: falta desplegar la nueva." : data.error || "BC no contestó");
    return data;
  }
  function ClienteBC({ ctx, d, modo, onClose, onHecho, onVincular }) {   // modo: "alta" | "cambio"
    const { T } = ctx, alta = modo === "alta", o = d.o, fi = d.ficha;
    const [f, setF] = useState(() => (alta ? { ...fichaABC(fi), country: "ES", addressLine1: "" } : null));
    const [cmp, setCmp] = useState(null);       // cambio: qué tiene la ficha que en BC falta o es distinto
    const [bc, setBc] = useState(null);         // lo que hay ahora en BC (cambio)
    const [paso, setPaso] = useState("datos");  // datos → revisar → hecho
    const [dup, setDup] = useState(null), [res, setRes] = useState(null), [err, setErr] = useState(""), [ocup, setOcup] = useState(false), [toc, setToc] = useState(false);
    useEffect(() => { if (!alta) (async () => {
      try { const r = await escribirBC({ accion: "cliente_leer", oportunidad_id: o.id }); const c = compararBC(fi, r.datos, d.bc && d.bc.movil); setBc(r); setCmp(c); setF({ ...r.datos, ...Object.fromEntries(c.faltan.map((k) => [k, c.x[k]])) }); } catch (e) { setErr(errTxt(e)); }
    })(); }, []);
    usePend(toc && paso !== "hecho", alta ? "el alta del cliente en BC" : "los datos del cliente en BC");
    const cerrar = () => (paso === "hecho" ? onHecho(res) : salir(onClose));
    const set = (k) => (v) => { setToc(true); setDup(null); setErr(""); setF((x) => ({ ...x, [k]: v == null ? "" : v })); };
    const cambios = !alta && f && bc ? CAMPOS_BC.map(([k]) => k).filter((k) => String(f[k] || "").trim() !== String(bc.datos[k] || "").trim()) : [];
    function revisar() {
      setErr("");
      if (!String(f.displayName || "").trim()) return setErr("Falta el nombre.");
      if (!String(f.taxRegistrationNumber || "").trim() && (alta || bc.datos.taxRegistrationNumber)) return setErr(alta ? "Falta el NIF: sin él no se crea el cliente en BC." : "El NIF no se puede dejar vacío.");
      if (!alta && !cambios.length) return setErr("No has cambiado nada.");
      setPaso("revisar");
    }
    async function enviar(forzar) {
      setOcup(true); setErr("");
      try {
        const r = await escribirBC(alta ? { accion: "cliente_alta", oportunidad_id: o.id, datos: f, forzar: !!forzar }
          : { accion: "cliente_cambio", oportunidad_id: o.id, etag: bc.etag, datos: Object.fromEntries(cambios.map((k) => [k, f[k]])) });
        if (r.duplicados) setDup(r); else { setRes(r); setPaso("hecho"); }
      } catch (e) { setErr(errTxt(e)); }
      setOcup(false);
    }
    const fila = (k, a, b) => h("div", { key: k, style: { display: "grid", gridTemplateColumns: "150px 1fr" + (alta ? "" : " 1fr"), gap: "10px", padding: "6px 0", borderTop: `1px solid ${T.border}`, fontSize: "13.5px" } },
      h("span", { style: { color: T.inkSoft } }, nomBC(k)), alta ? null : h("span", { style: { textDecoration: "line-through", color: T.inkSoft } }, a || "(vacío)"), h("b", null, b || "(vacío)"));
    const pie = (...b) => h("div", { style: { display: "flex", gap: "8px", justifyContent: "flex-end", flexWrap: "wrap", marginTop: "14px" } }, ...b);
    return h(Modal, { T, titulo: alta ? "Crear cliente en BC" : "Cambiar cliente en BC", onClose: cerrar, ancho: 680, fijo: true },
      h("div", { "data-ventas-cliente-bc": paso },
        h(Aviso, { T, tipo: "error" }, err),
        !f ? (err ? null : h("div", { style: { padding: "20px 0", color: T.inkSoft } }, "Leyendo el cliente en BC…"))
        : paso === "datos" ? h(React.Fragment, null,
          h("div", { style: { fontSize: "13px", color: T.inkSoft, marginBottom: "10px" } }, alta ? "Se crea en Liberty. Antes de crearlo se comprueba que no exista ya por NIF, correo o teléfono." : "Cliente " + bc.numero + " en " + empCorta(bc.empresa) + (bc.pruebas ? " (" + bc.entorno + ")" : "") + ". Solo se envía lo que cambies. Taller y Alquiler usan este mismo cliente."),
          bc && bc.bloqueado ? h(Aviso, { T, tipo: "error" }, "Este cliente está bloqueado en BC (" + bc.bloqueado + ").") : null,
          cmp && cmp.faltan.length ? h("div", { "data-ventas-cbc-faltan": "1", style: { border: `1px solid ${CH.ambar.bd}`, background: CH.ambar.bg, color: CH.ambar.fg, borderRadius: "10px", padding: "8px 12px", marginBottom: "10px", fontSize: "13px" } }, "En BC estaba vacío y lo he rellenado con la ficha: " + cmp.faltan.map(nomBC).join(", ") + ". Si algo no debe ir, bórralo.") : null,
          h(Grid, { min: 140 }, CAMPOS_BC.map(([k, l, span]) => h(Field, { key: k, T, label: l, span, req: k === "displayName" || k === "taxRegistrationNumber" }, h("span", { "data-ventas-cbc": k }, h(Txt, { T, value: f[k], onChange: set(k) }),
            cmp && cmp.distintos.includes(k) && !mismoBC(k, f[k], cmp.x[k]) ? h("span", { style: { display: "flex", gap: "6px", alignItems: "center", flexWrap: "wrap", fontSize: "12px", color: T.inkSoft, marginTop: "4px" } }, "En la ficha: " + cmp.x[k],
              h("button", { type: "button", "data-ventas-cbc-usar": k, onClick: (e) => { e.preventDefault(); set(k)(cmp.x[k]); }, style: { ...btn(T), padding: "1px 8px", fontSize: "12px" } }, "Poner este")) : null)))),
          pie(h("button", { type: "button", onClick: cerrar, style: btn(T) }, "Cancelar"), h("button", { type: "button", "data-ventas-cbc-revisar": "1", onClick: revisar, style: btn(T, "p") }, "Revisar")))
        : paso === "revisar" ? h(React.Fragment, null,
          h("div", { style: { fontWeight: 700, marginBottom: "6px" } }, alta ? "Se va a crear este cliente en BC:" : "Se va a cambiar esto en BC:"),
          alta ? CAMPOS_BC.filter(([k]) => String(f[k] || "").trim()).map(([k]) => fila(k, "", f[k])) : cambios.map((k) => fila(k, bc.datos[k], f[k])),
          alta ? h("div", { "data-ventas-cbc-contable": "1", style: { fontSize: "13px", color: T.inkSoft, borderTop: `1px solid ${T.border}`, paddingTop: "8px" } }, "Además se pone: grupo de negocio GENERICO, IVA NAC, grupo de cliente CLIENTES, pago 0D, forma de pago INDETERMI, precios con IVA incluido.") : null,
          alta && String(f.country || "").trim() && String(f.country).trim().toUpperCase() !== "ES" ? h(Aviso, { T, tipo: "error" }, "Es un cliente extranjero y se crea con el IVA nacional (NAC). Revísalo en BC.") : null,
          dup ? h("div", { "data-ventas-cbc-dup": dup.bloquea ? "nif" : "otro", style: { border: `1px solid ${CH.ambar.bd}`, background: CH.ambar.bg, color: CH.ambar.fg, borderRadius: "10px", padding: "10px 12px", marginTop: "12px", fontSize: "13px" } },
            h("b", null, dup.error), dup.duplicados.slice(0, 6).map((x) => h("div", { key: x.no, style: { display: "flex", gap: "8px", alignItems: "center", marginTop: "8px" } },
              h("span", { style: { flex: 1 } }, h("b", null, x.nombre), " · BC " + x.no + " · mismo " + x.por.join(" y ") + (x.ciudad ? " · " + x.ciudad : "")),
              alta ? h("button", { type: "button", onClick: () => { onClose(); onVincular(x); }, style: { ...btn(T), padding: "4px 10px" } }, "Es este: vincular") : null))) : null,
          pie(h("button", { type: "button", disabled: ocup, onClick: () => { setPaso("datos"); setDup(null); }, style: btn(T) }, "Volver"),
            dup && dup.bloquea ? null : h("button", { type: "button", "data-ventas-cbc-enviar": "1", disabled: ocup, onClick: () => enviar(!!dup), style: btn(T, "p") }, ocup ? "Enviando a BC…" : dup ? "No es ninguno: crear de todos modos" : alta ? "Crear en BC" : "Cambiar en BC")))
        : h(React.Fragment, null,
          h(Aviso, { T }, (alta ? "Cliente creado en BC con el nº " : "Cliente cambiado en BC: nº ") + res.numero + " (" + empCorta(res.empresa) + (res.pruebas ? ", entorno " + res.entorno : "") + ")."),
          res.pruebas ? h("div", { style: { fontSize: "13px", marginTop: "8px" } }, alta ? "Es una prueba: la ficha no se vincula con este número, porque en el BC real puede ser de otro cliente." : "Es una prueba: solo ha cambiado en " + res.entorno + ". La ficha sigue enseñando los datos del BC real.") : null,
          Object.entries(res.otras || {}).map(([e, si]) => h("div", { key: e, style: { fontSize: "13px", marginTop: "6px" } }, empCorta(e) + ": " + (si ? "ya está también." : si === false ? "aún no ha llegado; lo hará con la sincronización de BC." : "no se ha podido comprobar."))),
          (res.distinto || []).length ? h("div", { style: { fontSize: "13px", marginTop: "6px" } }, "BC lo ha guardado distinto: " + res.distinto.map((x) => nomBC(x.campo) + " «" + (x.bc || "vacío") + "»").join(", ") + ".") : null,
          res.aviso ? h(Aviso, { T, tipo: "error" }, res.aviso) : null,
          pie(h("button", { type: "button", "data-ventas-cbc-cerrar": "1", onClick: cerrar, style: btn(T, "p") }, "Cerrar")))));
  }

  // ----- Cambiar el cliente de la oportunidad (Jose 26/12/2026, script 89) -----
  // Hasta Compromiso, quien puede editarla; desde Compromiso, solo jefe de ventas, gerente o administrador; con factura, nadie.
  function noCambiaCli(ctx, o) {
    const f = ctx.cat.fase[o.fase_id] || {};
    if (o.factura_bc_no || f.clave === "facturada" || f.tipo === "ganada") return "Con factura, el cliente ya no se puede cambiar.";
    if (f.compromiso && ctx.rol !== "admin" && !ctx.gestor) return "Desde Compromiso, el cliente solo lo cambian el jefe de ventas, el gerente o un administrador.";
    return "";
  }
  function CambiarCliente({ ctx, d, onClose, onHecho }) {
    const { T, cat, yo, ops } = ctx, o = d.o;
    const [txt, setTxt] = useState(""), [nuevo, setNuevo] = useState(null);   // nuevo: { nombre, telefono, email }
    const [res, setRes] = useState(null), [eleg, setEleg] = useState(null);   // eleg: { tipo: ficha | bc | nuevo, … }
    const [recibos, setRecibos] = useState(0), [err, setErr] = useState(""), [ocup, setOcup] = useState(false);
    const creada = useRef(null);   // si falla el cambio, no repetir la ficha al reintentar
    usePend(!!eleg || !!(nuevo && (nuevo.nombre || nuevo.telefono || nuevo.email)), "el cambio de cliente");
    useEffect(() => { leerSuave(sb().from("ventas_recibo").select("id,anulado_at").eq("oportunidad_id", o.id)).then((l) => setRecibos((l || []).filter((x) => !x.anulado_at).length)); }, []);
    // Busca por nombre, teléfono, correo, NIF o nº de BC; con «Cliente nuevo», avisa de los que se parecen
    const clave = nuevo ? [nuevo.nombre, nuevo.telefono, nuevo.email].join("|") : txt.trim();
    useEffect(() => {
      if (nuevo ? !clave.replace(/\|/g, "").trim() : clave.length < 3) { setRes(null); return; }
      let vivo = true;
      const t = setTimeout(async () => {
        try {
          let c = nuevo;
          if (!nuevo) { const dig = clave.replace(/\D/g, ""), nif = clave.toUpperCase().replace(/[^A-Z0-9]/g, ""); c = clave.includes("@") ? { email: clave } : /^[+\d\s.()-]+$/.test(clave) && dig.length >= 6 ? { telefono: clave } : dig.length >= 5 ? { nif } : { nombre: clave }; }
          const r = await buscarCoincidencias(c);
          if (!nuevo) {
            if (c.nif) r.fichas.push(...await q(sb().from("ventas_ficha").select("*").eq("nif", c.nif).limit(8)));
            if (/^[A-Z0-9-]{3,20}$/i.test(clave)) r.bc.push(...(await leerSuave(sb().from("ventas_bc_cliente_unico").select(COLS_CLI).eq("no", clave.toUpperCase()).limit(1)) || []));
          }
          // Los clientes de BC que ya tienen ficha salen una sola vez, y todas las fichas con el nombre que tenga BC
          const nos = [...new Set(r.bc.map((b) => b.no))]; if (nos.length) r.fichas.push(...await q(sb().from("ventas_ficha").select("*").in("bc_no", nos)));
          const uniq = (l, k) => { const s = new Set(); return l.filter((x) => (s.has(k(x)) ? false : (s.add(k(x)), true))); };
          const fichas = uniq(r.fichas, (x) => x.id).filter((x) => x.id !== o.ficha_id), con = new Set(r.fichas.map((x) => x.bc_no).filter(Boolean)), de = await leerClientesBC(fichas);
          if (vivo) setRes({ fichas: fichas.map((ficha) => ({ ficha, bc: de(ficha) })), bc: uniq(r.bc, claveCli).filter((b) => !con.has(b.no)) });
        } catch (e) { if (vivo) setErr(errTxt(e)); }
      }, 400);
      return () => { vivo = false; clearTimeout(t); };
    }, [clave, !!nuevo]);
    const abiertasDe = (id) => (ops || []).filter((x) => x.ficha_id === id && x.id !== o.id && ["abierta", "aplazada"].includes((cat.fase[x.fase_id] || {}).tipo));
    async function confirmar() {
      setErr(""); setOcup(true);
      try {
        let id = eleg.tipo === "ficha" ? eleg.ficha.id : creada.current;
        if (!id && eleg.tipo === "bc") {
          const ya = (await q(sb().from("ventas_ficha").select("id").eq("bc_no", eleg.bc.no)))[0];
          id = ya ? ya.id : (await q(sb().from("ventas_ficha").insert({ bc_no: eleg.bc.no, vinculado_bc_at: new Date().toISOString(), vinculado_bc_por: yo }).select("id").single())).id;
        } else if (!id) id = (await q(sb().from("ventas_ficha").insert({ nombre: nuevo.nombre.trim(), telefono: vacio(nuevo.telefono.trim()), email: vacio(nuevo.email.trim()) }).select("id").single())).id;
        if (eleg.tipo !== "ficha") creada.current = id;
        // Solo si nadie lo ha cambiado mientras tanto
        const r = await q(sb().from("ventas_oportunidad").update({ ficha_id: id }).eq("id", o.id).eq("ficha_id", o.ficha_id).select("id"));
        if (!r || !r.length) throw new Error("No se ha cambiado: otra persona ha cambiado el cliente mientras tanto o no tienes permiso. Cierra y vuelve a abrir la oportunidad.");
        onHecho();
      } catch (e) { setErr(errTxt(e)); setOcup(false); }
    }
    const elegir = (x) => { creada.current = null; setErr(""); setEleg(x); };
    const fila = (k, nom, sub, nota, x) => h("div", { key: k, "data-ventas-cc-fila": k, style: { display: "flex", gap: "10px", alignItems: "center", padding: "8px 0", borderTop: `1px solid ${T.border}`, fontSize: "13px" } },
      h("div", { style: { flex: 1, minWidth: 0 } }, h("b", null, nom), h("div", { style: { fontSize: "12px", color: T.inkSoft } }, sub), nota ? h("div", { style: { fontSize: "12px", color: T.warn, fontWeight: 600 } }, nota) : null),
      h("button", { type: "button", onClick: () => elegir(x), style: { ...btn(T), padding: "5px 10px" } }, "Elegir"));
    const lista = !res ? null : res.fichas.length + res.bc.length ? h("div", { style: { marginTop: "10px" } },
      nuevo ? h("div", { style: { fontSize: "13px", fontWeight: 700, color: T.warn, marginBottom: "6px" } }, "Se parecen a estos: comprueba que no sea ninguno.") : null,
      res.fichas.map(({ ficha, bc }) => { const ab = abiertasDe(ficha.id); return fila("f" + ficha.id, nombreCli(ficha, bc), ["ficha del CRM", ficha.bc_no ? "BC " + ficha.bc_no : null, telCli(ficha, bc), mailCli(ficha, bc)].filter(Boolean).join(" · "), ab.length ? "Tiene " + ab.length + (ab.length === 1 ? " oportunidad abierta: " : " oportunidades abiertas: ") + ab.map((x) => numOp(x.numero)).join(", ") : null, { tipo: "ficha", ficha, nombre: nombreCli(ficha, bc), tcli: ficha.tipo_cliente }); }),
      res.bc.map((b) => fila("b" + b.no, b.nombre, ["cliente de BC " + b.no, b.movil || b.telefono, b.email, b.nif, b.ciudad].filter(Boolean).join(" · "), null, { tipo: "bc", bc: b, nombre: b.nombre, tcli: "particular" })))
      : nuevo ? null : h("div", { style: { fontSize: "13px", color: T.inkSoft, marginTop: "10px" } }, "Sin resultados.");
    const nomT = (k) => (TIPOS_CLI.find((x) => x[0] === k) || [k, k])[1];
    const avisos = eleg ? [
      d.ofs.length ? "Tiene " + d.ofs.length + (d.ofs.length === 1 ? " oferta hecha" : " ofertas hechas") + " al cliente anterior. No se cambian: revísalas." : null,
      recibos ? "Tiene " + recibos + (recibos === 1 ? " recibo" : " recibos") + " a nombre del cliente anterior. No se cambian: si hace falta, anúlalos y emite otros." : null,
      d.ficha && eleg.tcli !== d.ficha.tipo_cliente ? "El tipo de cliente pasa de «" + nomT(d.ficha.tipo_cliente) + "» a «" + nomT(eleg.tcli) + "»: revisa las promociones y el precio." : null,
    ].filter(Boolean) : [];
    const pie = (...b) => h("div", { style: { display: "flex", gap: "8px", justifyContent: "flex-end", flexWrap: "wrap", marginTop: "14px" } }, ...b);
    return h(Modal, { T, titulo: "Cambiar el cliente de la oportunidad " + numOp(o.numero), onClose: () => salir(onClose), ancho: 640, fijo: true },
      h("div", { "data-ventas-cambiar-cli": "1" },
        h(Aviso, { T, tipo: "error" }, err),
        eleg ? h(React.Fragment, null,
          h("div", { style: { fontSize: "14px", display: "grid", gridTemplateColumns: "80px 1fr", gap: "6px 10px" } },
            h("span", { style: { color: T.inkSoft } }, "Ahora"), h("span", null, nombreCli(d.ficha, d.bc)), h("span", { style: { color: T.inkSoft } }, "Pasa a"), h("b", null, eleg.nombre + (eleg.tipo === "nuevo" ? " (cliente nuevo)" : ""))),
          avisos.length ? h("ul", { "data-ventas-cc-avisos": "1", style: { border: `1px solid ${CH.ambar.bd}`, background: CH.ambar.bg, color: CH.ambar.fg, borderRadius: "10px", padding: "10px 12px 10px 28px", margin: "12px 0 0", fontSize: "13px" } }, avisos.map((a) => h("li", { key: a }, a))) : null,
          h("div", { style: { fontSize: "12.5px", color: T.inkSoft, marginTop: "10px" } }, "La ficha anterior no se borra y el cambio queda en el historial. Las actividades, el vehículo y el precio siguen en esta oportunidad."),
          pie(h("button", { type: "button", disabled: ocup, onClick: () => { setEleg(null); setErr(""); }, style: btn(T) }, "Volver"), h("button", { type: "button", "data-ventas-cc-confirmar": "1", disabled: ocup, onClick: confirmar, style: btn(T, "p") }, ocup ? "Cambiando…" : "Cambiar cliente")))
        : nuevo ? h(React.Fragment, null,
          h(Grid, { min: 160 }, h(Field, { T, label: "Nombre", req: true, span: 2 }, h(Txt, { T, value: nuevo.nombre, onChange: (v) => setNuevo({ ...nuevo, nombre: v || "" }) })),
            h(Field, { T, label: "Teléfono" }, h(Txt, { T, type: "tel", value: nuevo.telefono, onChange: (v) => setNuevo({ ...nuevo, telefono: v || "" }) })),
            h(Field, { T, label: "Correo" }, h(Txt, { T, type: "email", value: nuevo.email, onChange: (v) => setNuevo({ ...nuevo, email: v || "" }) }))),
          lista,
          pie(h("button", { type: "button", onClick: () => { setNuevo(null); setErr(""); }, style: btn(T) }, "Volver a buscar"),
            h("button", { type: "button", "data-ventas-cc-nuevo-ok": "1", onClick: () => (nuevo.nombre.trim() ? elegir({ tipo: "nuevo", nombre: nuevo.nombre.trim(), tcli: "particular" }) : setErr("Falta el nombre.")), style: btn(T, "p") }, "Usar este cliente nuevo")))
        : h(React.Fragment, null,
          h(Field, { T, label: "Buscar otro cliente" }, h("span", { "data-ventas-cc-buscar": "1" }, h(Txt, { T, value: txt, onChange: (v) => setTxt(v || ""), autoFocus: true, placeholder: "Nombre, teléfono, correo, NIF o nº de BC" }))),
          lista,
          pie(h("button", { type: "button", onClick: () => salir(onClose), style: btn(T) }, "Cancelar"),
            h("button", { type: "button", "data-ventas-cc-nuevo": "1", onClick: () => { const t = txt.trim(), tel = /^[+\d\s.()-]+$/.test(t); setNuevo({ nombre: t && !tel && !t.includes("@") && !/\d/.test(t) ? t : "", telefono: tel ? t : "", email: t.includes("@") ? t : "" }); }, style: btn(T) }, "+ Cliente nuevo")))));
  }

  function BloqueCliente({ ctx, d, fi, sf, op, so, editable, bcManda, recargar, setErr, pendFi }) {
    const { T, yo } = ctx;
    const [cambiaCli, setCambiaCli] = useState(false);
    const noCambia = d.ficha ? noCambiaCli(ctx, d.o) : "";
    const [busq, setBusq] = useState(null);
    const [buscando, setBuscando] = useState(false);
    const [confirmar, setConfirmar] = useState(null);
    async function buscarBC() {
      setBuscando(true); setErr("");
      try { setBusq((await buscarCoincidencias({ telefono: [fi.telefono, fi.telefono2].filter(Boolean)[0], email: fi.email, nif: fi.nif, soloBC: true })).bc); }
      catch (e) { setErr(errTxt(e)); }
      setBuscando(false);
    }
    // Copia de clientes de BC al momento (Jose 15/12/2026): el cliente vinculado, o los dados de alta en BC desde ayer
    const [trayendo, setTrayendo] = useState("");
    async function traerBC(cuerpo, txt) {
      setTrayendo(txt); setErr("");
      try {
        const r = await q(sb().functions.invoke("ventas-bc-sync", { body: cuerpo }));
        if (!r || !r.ok) throw new Error((r && r.error) || "BC no ha respondido");
        if (cuerpo.cliente) await recargar(); else await buscarBC();
      } catch (e) { setErr("No se pudo consultar BC: " + errTxt(e)); }
      setTrayendo("");
    }
    async function vincular(b) {
      setErr("");
      try {
        await q(sb().from("ventas_ficha").update({ bc_no: b.no, vinculado_bc_at: new Date().toISOString(), vinculado_bc_por: yo }).eq("id", d.ficha.id));
        setConfirmar(null); setBusq(null); await recargar();
      } catch (e) {
        if (!/ventas_ficha_bc_(no_)?key/.test(errTxt(e))) return setErr(errTxt(e));
        // El cliente ya tiene su ficha en el CRM (un cliente = una ficha con todas sus oportunidades; Jose 15/12/2026):
        // se ofrece pasar ESTA oportunidad a esa ficha. La ficha de ahora no se borra; el cambio queda en el historial.
        try { const ya = (await q(sb().from("ventas_ficha").select("id,nombre,bc_no").eq("bc_no", b.no)))[0]; setConflicto(ya ? { b, ficha: ya } : null); setConfirmar(null); }
        catch (e2) { setErr(errTxt(e2)); }
      }
    }
    const [conflicto, setConflicto] = useState(null);
    async function pasarAFicha() {
      setErr("");
      try {
        const r = await q(sb().from("ventas_oportunidad").update({ ficha_id: conflicto.ficha.id }).eq("id", d.o.id).select("id"));
        if (!r || !r.length) throw new Error("No tienes permiso para cambiar la ficha de esta oportunidad.");
        // Lo que esta ficha sabe y la otra tiene vacío se copia allí, para que no se quede en una ficha que ya no se ve
        const CAM = ["telefono", "telefono2", "email", "nif", "localidad", "provincia", "cp", "persona_contacto"], vieja = d.ficha;
        let fallo = "";
        try {
          const des = (await q(sb().from("ventas_ficha").select(["id", ...CAM].join(",")).eq("id", conflicto.ficha.id)))[0];
          const mas = des ? Object.fromEntries(CAM.filter((k) => vieja[k] && !des[k]).map((k) => [k, vieja[k]])) : {};
          if (Object.keys(mas).length) { const u = await q(sb().from("ventas_ficha").update(mas).eq("id", des.id).select("id")); if (!u || !u.length) throw new Error("sin permiso en esa ficha"); }
        } catch (e) { fallo = "La oportunidad ya está en su ficha, pero no se pudieron copiar los datos de la anterior: " + errTxt(e); }
        setConflicto(null); setBusq(null); await recargar(); if (fallo) setErr(fallo);
      } catch (e) { setErr(errTxt(e)); }
    }
    // Alta y cambio en BC (Jose 26/12/2026). Último alta hecha desde esta ficha: en pruebas, el cliente que se puede cambiar
    const [enBC, setEnBC] = useState(null), [altaBC, setAltaBC] = useState(null);
    const fichaId = d.ficha && d.ficha.id;
    async function leerAlta() {
      if (!fichaId) return setAltaBC(null);
      const l = await leerSuave(sb().from("ventas_bc_envio").select("documento_no,entorno,created_at,created_by").eq("accion", "cliente").eq("ok", true).eq("peticion->>tipo", "alta").eq("peticion->>ficha_id", fichaId).order("created_at", { ascending: false }).limit(1));
      setAltaBC((l && l[0]) || null);
    }
    useEffect(() => { leerAlta(); }, [fichaId]);
    const altaPrueba = altaBC && !/^production$/i.test(altaBC.entorno) ? altaBC : null;
    const hechoBC = async (r) => { setEnBC(null); await leerAlta(); if (r && !r.pruebas) { await recargar(); await traerBC({ cliente: r.numero }, "uno"); } };
    const enBCfalta = d.bc && d.ficha ? compararBC(d.ficha, { displayName: d.bc.nombre, taxRegistrationNumber: d.bc.nif, postalCode: d.bc.cp, city: d.bc.ciudad, state: d.bc.provincia, phoneNumber: d.bc.telefono, email: d.bc.email }, d.bc.movil).faltan : [];
    const ver = (k) => !bcManda || !!fi[k]; // vinculada con BC: solo se muestran los datos propios que tengan valor
    const disF = bcManda; // vinculada con BC: los datos propios quedan como histórico (D-57)
    return h("div", { style: caja(T) },
      h("div", { style: { display: "flex", gap: "10px", alignItems: "flex-start", justifyContent: "space-between", flexWrap: "wrap" } }, h(Titulo, { T }, "Cliente"),
        !d.ficha || !editable || d.o.anulada ? null : noCambia ? h("span", { "data-ventas-cc-no": "1", style: { fontSize: "12px", color: T.inkFaint } }, noCambia)
          : h("button", { type: "button", "data-ventas-cc-abrir": "1", onClick: () => (pendFi ? setErr("Guarda antes los cambios de los datos del cliente.") : (setErr(""), setCambiaCli(true))), style: { ...btn(T), padding: "4px 12px", fontSize: "13px" } }, "Cambiar cliente")),
      cambiaCli ? h(CambiarCliente, { ctx, d, onClose: () => setCambiaCli(false), onHecho: async () => { setCambiaCli(false); setBusq(null); setConfirmar(null); setConflicto(null); await recargar(); } }) : null,
      d.bc ? h("div", { style: { background: T.bgAlt, borderRadius: "10px", padding: "10px 12px", marginBottom: "12px", fontSize: "13px" } },
        h("div", { style: { fontWeight: 800 } }, d.bc.nombre, h("span", { style: { color: T.inkSoft, fontWeight: 600 } }, " · BC " + d.bc.no + empCli(d.bc))),
        h("div", { style: { color: T.inkSoft } }, [d.bc.movil, d.bc.telefono, d.bc.email, d.bc.nif].filter(Boolean).join(" · ")),
        h("div", { style: { color: T.inkSoft } }, [d.bc.direccion, d.bc.cp, d.bc.ciudad, d.bc.provincia].filter(Boolean).join(", ")),
        h("div", { style: { color: T.inkFaint, fontSize: "12px", marginTop: "4px", display: "flex", gap: "8px", alignItems: "center", flexWrap: "wrap" } },
          "Vinculado por " + (d.ficha.vinculado_bc_por || "—") + " el " + fFecha(d.ficha.vinculado_bc_at) + ". Mandan los datos de BC.",
          h("button", { type: "button", "data-ventas-actualizar-bc": "1", disabled: !!trayendo, onClick: () => traerBC({ cliente: d.ficha.bc_no }, "uno"), style: { ...btn(T), padding: "1px 8px", fontSize: "12px" } }, trayendo === "uno" ? "Consultando BC…" : "Actualizar desde BC")))
        : bcManda ? h("div", { style: { marginBottom: "12px", display: "flex", gap: "8px", alignItems: "center", flexWrap: "wrap" } }, h(Aviso, { T, tipo: "error" }, "Vinculada con BC " + d.ficha.bc_no + ", pero ese cliente aún no está en la copia de clientes de BC (se actualiza cada día a primera hora)."),
          h("button", { type: "button", disabled: !!trayendo, onClick: () => traerBC({ cliente: d.ficha.bc_no }, "uno"), style: btn(T) }, trayendo === "uno" ? "Consultando BC…" : "Actualizar desde BC")) : null,
      h(Grid, { min: 110 },
        h(Field, { T, label: "Tipo de cliente" }, h(Sel, { T, vacioTxt: false, value: fi.tipo_cliente, onChange: sf("tipo_cliente"), options: TIPOS_CLI })),
        ver("nombre") ? h(Field, { T, label: bcManda ? "Nombre (histórico)" : "Nombre", req: !bcManda }, h(Txt, { T, disabled: disF, value: fi.nombre, onChange: sf("nombre") })) : null,
        fi.tipo_cliente !== "particular" ? h(Field, { T, label: "Persona de contacto" }, h(Txt, { T, value: fi.persona_contacto, onChange: sf("persona_contacto") })) : null,
        ver("telefono") ? h(Field, { T, label: "Teléfono" }, h(Txt, { T, disabled: disF, type: "tel", value: fi.telefono, onChange: sf("telefono") })) : null,
        ver("telefono2") ? h(Field, { T, label: "Teléfono 2" }, h(Txt, { T, disabled: disF, type: "tel", value: fi.telefono2, onChange: sf("telefono2") })) : null,
        ver("email") ? h(Field, { T, label: "Correo" }, h(Txt, { T, disabled: disF, type: "email", value: fi.email, onChange: sf("email") })) : null,
        ver("nif") ? h(Field, { T, label: "NIF" }, h(Txt, { T, disabled: disF, value: fi.nif, onChange: sf("nif") })) : null,
        ver("localidad") ? h(Field, { T, label: "Localidad" }, h(Txt, { T, disabled: disF, value: fi.localidad, onChange: sf("localidad") })) : null,
        ver("provincia") ? h(Field, { T, label: "Provincia" }, h(Txt, { T, disabled: disF, value: fi.provincia, onChange: sf("provincia") })) : null,
        ver("cp") ? h(Field, { T, label: "CP" }, h(Txt, { T, disabled: disF, value: fi.cp, onChange: sf("cp") })) : null,
        h(Field, { T, label: "Cliente anterior" }, h(Sel, { T, vacioTxt: false, value: fi.cliente_anterior, onChange: sf("cliente_anterior"), options: ANTERIOR })),
        h(Field, { T, label: "Prefiere contacto por" }, h(Sel, { T, vacioTxt: false, value: fi.preferencia_contacto, onChange: sf("preferencia_contacto"), options: PREFERENCIA })),
        // Financiación y entrega de usado: de Datos de la oportunidad a Cliente (Jose 23/12/2026). El campo «Presupuesto»
        // se quita (Jose 24/12/2026: ya lo cubre el filtro de presupuesto de Interés); la columna sigue en la tabla.
        h(Field, { T, label: "Financiación" }, h(Sel, { T, disabled: !editable, vacioTxt: false, value: op.financiacion, onChange: so("financiacion"), options: SINO })),
        h(Field, { T, label: "Entrega usado" }, h(Sel, { T, disabled: !editable, vacioTxt: false, value: op.entrega_usado, onChange: so("entrega_usado"), options: SINO })),
        h(Field, { T, label: "Peticiones especiales (lo que pide el cliente)", span: 2 }, h(Txt, { T, disabled: !editable, rows: 3, value: op.peticiones_especiales, onChange: so("peticiones_especiales") }))),
      d.ficha && editable && bcManda ? h("div", { "data-ventas-bc-completar": "1", style: { marginTop: "12px", borderTop: `1px solid ${T.border}`, paddingTop: "12px", display: "flex", gap: "8px", alignItems: "center", flexWrap: "wrap" } },
        h("button", { type: "button", "data-ventas-cbc-cambiar": "1", onClick: () => setEnBC("cambio"), style: btn(T, enBCfalta.length ? "p" : undefined) }, enBCfalta.length ? "Llevar a BC los datos que faltan (pruebas)" : "Cambiar sus datos en BC (pruebas)"),
        h("span", { style: { fontSize: "12px", color: T.inkSoft } }, enBCfalta.length ? "La ficha tiene datos que en BC están vacíos: " + enBCfalta.map(nomBC).join(", ") + ". Se revisa todo antes de enviar." : "Se revisa todo antes de enviar.")) : null,
      d.ficha && editable && !bcManda ? h("div", { "data-ventas-bc-cliente": "1", style: { marginTop: "12px", borderTop: `1px solid ${T.border}`, paddingTop: "12px", display: "flex", gap: "8px", alignItems: "center", flexWrap: "wrap" } },
        altaPrueba ? h(React.Fragment, null, h(Chip, { c: "ambar" }, "PRUEBA: creado en " + altaPrueba.entorno + " con el nº " + altaPrueba.documento_no),
          h("button", { type: "button", "data-ventas-cbc-cambiar": "1", onClick: () => setEnBC("cambio"), style: btn(T) }, "Cambiar sus datos en BC (pruebas)"))
          : h(React.Fragment, null, h("button", { type: "button", "data-ventas-cbc-crear": "1", onClick: () => setEnBC("alta"), style: btn(T) }, "Crear en BC (pruebas)"),
            h("span", { style: { fontSize: "12px", color: T.inkFaint } }, "Si el cliente no existe todavía en BC. Se revisa todo antes de enviar."))) : null,
      enBC ? h(ClienteBC, { ctx, d, modo: enBC, onClose: () => setEnBC(null), onHecho: hechoBC, onVincular: (x) => { setBusq([x]); setConfirmar(claveCli(x)); } }) : null,
      !d.ficha ? h("div", { style: { fontSize: "12px", color: T.inkFaint, marginTop: "8px" } }, "Oportunidad sin ficha (anónima). Si rellenas el nombre y guardas, se crea la ficha.") : null,
      d.ficha && !bcManda ? h("div", { style: { marginTop: "12px", borderTop: `1px solid ${T.border}`, paddingTop: "12px" } },
        h("div", { style: { display: "flex", alignItems: "center", gap: "8px", flexWrap: "wrap" } },
          h("button", { "data-ventas-buscar-bc": "1", onClick: buscarBC, disabled: buscando, style: btn(T) }, buscando ? "Buscando…" : "Buscar en BC para vincular"),
          h("span", { style: { fontSize: "12px", color: T.inkFaint } }, "Por teléfono, correo o NIF. Nunca se vincula solo: confirma tú. Obligatorio para Ganada.")),
        busq ? (busq.length ? busq.map((b) => h("div", { key: claveCli(b), style: { display: "flex", alignItems: "center", gap: "8px", padding: "8px 0", borderTop: `1px solid ${T.border}`, marginTop: "8px", fontSize: "13px" } },
          h("div", { style: { flex: 1 } }, h("b", null, b.nombre), " · BC " + b.no + empCli(b), h("div", { style: { color: T.inkSoft, fontSize: "12px" } }, [b.movil || b.telefono, b.email, b.nif, b.ciudad].filter(Boolean).join(" · "))),
          confirmar === claveCli(b)
            ? h(React.Fragment, null, h("button", { onClick: () => vincular(b), style: btn(T, "p") }, "Confirmar vínculo"), h("button", { onClick: () => setConfirmar(null), style: btn(T) }, "No"))
            : h("button", { onClick: () => setConfirmar(claveCli(b)), style: btn(T) }, "Es este")))
          : h("div", { style: { fontSize: "13px", color: T.inkSoft, marginTop: "8px" } }, "Sin coincidencias en BC.")) : null,
        conflicto ? h("div", { "data-ventas-ficha-existente": "1", style: { border: `1px solid ${CH.ambar.bd}`, background: CH.ambar.bg, borderRadius: "10px", padding: "8px 10px", marginTop: "8px", fontSize: "13px", display: "flex", gap: "8px", alignItems: "center", flexWrap: "wrap" } },
          h("div", { style: { flex: 1, minWidth: "240px" } }, "El cliente BC " + conflicto.b.no + " (" + (conflicto.b.nombre || "") + ") ya tiene su ficha en el CRM. Un cliente puede tener varias oportunidades, todas en esa ficha. ¿Pasamos esta oportunidad a su ficha? La ficha actual no se borra y el cambio queda en el historial."),
          h("button", { type: "button", "data-ventas-pasar-ficha": "1", onClick: pasarAFicha, style: btn(T, "p") }, "Pasar a su ficha"),
          h("button", { type: "button", onClick: () => setConflicto(null), style: btn(T) }, "Cancelar")) : null,
        busq ? h("div", { style: { display: "flex", gap: "8px", alignItems: "center", flexWrap: "wrap", marginTop: "8px" } },
          h("button", { type: "button", "data-ventas-traer-bc-hoy": "1", disabled: !!trayendo, onClick: () => traerBC({ recientes: true }, "hoy"), style: btn(T) }, trayendo === "hoy" ? "Consultando BC…" : "Traer de BC los clientes de hoy"),
          h("span", { style: { fontSize: "12px", color: T.inkFaint } }, "La copia de clientes se actualiza sola cada día a primera hora; si lo acabáis de dar de alta en BC, pulsa aquí y se vuelve a buscar.")) : null) : null);
  }

  function BloqueActividades({ ctx, o, acts, onHecho, nueva, setNueva, sinBoton }) {
    const { T, cat } = ctx;
    const [editando, setEditando] = useState(null);
    // Alta y edición en ventana emergente (Jose 12/12/2026: desplegada abajo se veía poco)
    const actEd = editando ? acts.find((a) => a.id === editando) : null;
    return h("div", null,
      sinBoton ? null : h("button", { "data-ventas-nueva-act": "1", onClick: () => { setNueva(true); setEditando(null); }, style: { ...btn(T, "p"), marginBottom: "12px" } }, "+ Registrar actividad"),
      nueva ? h(PanelLat, { T, titulo: "Registrar actividad", sub: subOp(cat, o, nombreCli(o._ficha, o._bc)), onClose: () => setNueva(false) },
        h(ActividadForm, { ctx, op: o, onHecho: () => { setNueva(false); onHecho(); }, onCancelar: () => setNueva(false), onCambioVeh: onHecho, onIrFicha: () => { setNueva(false); onHecho(); } })) : null,
      actEd ? h(PanelLat, { T, titulo: "Editar actividad", sub: subOp(cat, o, nombreCli(o._ficha, o._bc)), onClose: () => setEditando(null) },
        h("div", { style: { fontSize: "12px", color: T.inkSoft, marginBottom: "12px" } }, "Actividad de " + corto(actEd.autor_email) + " · registrada el " + fFechaHora(actEd.created_at)),
        h(ActividadForm, { ctx, op: o, act: actEd, onHecho: () => { setEditando(null); onHecho(); }, onCancelar: () => setEditando(null), onCambioVeh: onHecho })) : null,
      acts.length ? acts.map((a) => {
        const editable = puedeEditarAct(ctx, a);
        return h("div", { key: a.id, "data-ventas-act-fila": "1", onClick: editable ? () => { setEditando(a.id); setNueva(false); } : undefined, title: editable ? "Pulsa para editar" : "Solo su autor o un administrador puede editarla",
          style: sinBoton ? { display: "grid", gridTemplateColumns: "120px 120px minmax(0,1fr) 140px", gap: "16px", padding: "14px 0", borderBottom: `1px solid ${R.linea}`, fontSize: "14px", cursor: editable ? "pointer" : "default" }
            : { display: "grid", gridTemplateColumns: "120px 1fr auto", gap: "10px", padding: "9px 4px", borderTop: `1px solid ${T.border}`, fontSize: "13px", cursor: editable ? "pointer" : "default" } },
          sinBoton ? h("span", { style: { color: R.suave } }, fFechaHora(a.fecha)) : h("div", { style: { color: T.inkSoft } }, fFechaHora(a.fecha), h("div", { style: { fontSize: "12px" } }, corto(a.autor_email))),
          sinBoton ? h("b", null, (cat.accion[a.accion_id] || {}).nombre || "Actividad") : null,
          h("div", null,
            h("div", null, sinBoton ? null : h("b", null, (cat.accion[a.accion_id] || {}).nombre || "Actividad"), a.valoracion ? h("span", { style: { fontSize: "12px", color: T.inkFaint } }, " (" + (a.contacto_efectivo ? "contacto " + a.valoracion : "intento") + ")") : null,
              a.fase_nueva_id && a.fase_anterior_id && a.fase_nueva_id !== a.fase_anterior_id ? h("span", { style: { fontSize: "12px", color: T.inkSoft } }, "  fase: ", h(Chip, { c: colorFase(cat.fase[a.fase_anterior_id]) }, (cat.fase[a.fase_anterior_id] || {}).nombre), " → ", h(Chip, { c: colorFase(cat.fase[a.fase_nueva_id]) }, (cat.fase[a.fase_nueva_id] || {}).nombre)) : null),
            a.comentario ? h("div", { style: { color: T.ink, whiteSpace: "pre-wrap", marginTop: "2px" } }, a.comentario) : null,
            a.proxima_accion_id || a.fecha_proxima_accion ? h("div", { style: { color: T.inkFaint, fontSize: "12px", marginTop: "2px" } }, "→ " + fFechaHora(a.fecha_proxima_accion) + " · " + [(cat.accion[a.proxima_accion_id] || {}).nombre, a.proxima_nota].filter(Boolean).join(": ")) : null),
          sinBoton ? h("span", { style: { color: R.suave, textAlign: "right" } }, (nomPersona(ctx.personas, a.autor_email) || "—").split(" · ")[0], editable ? h("div", { style: { fontSize: "12px", color: T.inkFaint } }, "✎ Editar") : null)
            : editable ? h("span", { style: { color: T.inkFaint, fontSize: "12px", alignSelf: "center" } }, "✎ Editar") : h("span"));
      })
        : h("div", { style: { color: T.inkFaint, fontSize: "13px" } }, "Sin actividades todavía."));
  }

  // Oferta (o pedido) de BC leída al momento con la Edge Function ventas-bc-escribe (acción «leer», solo lectura):
  // cabecera y todas las líneas, para verla desde el CRM (Jose 22/12/2026). «Todos los campos» = lo que da la API.
  function VerDocBC({ T, numero, empresa, tipo, onClose }) {
    const [d, setD] = useState(null), [err, setErr] = useState("");
    useEffect(() => { (async () => {
      try {
        const { data, error } = await sb().functions.invoke("ventas-bc-escribe", { body: { accion: "leer", numero, empresa: empresa || undefined, tipo: tipo || "oferta" } });
        if (error) throw new Error(errTxt(error));
        if (!data || !data.ok) throw new Error((data && data.error) || "BC no contestó");
        setD(data);
      } catch (e) { setErr(errTxt(e)); }
    })(); }, [numero, empresa, tipo]);
    const c = (d && d.cabecera) || {};
    const fila = (k, v) => v == null || v === "" ? null : h("div", { key: k, style: { display: "flex", gap: "8px", fontSize: "13px", padding: "2px 0" } }, h("span", { style: { color: R.suave, minWidth: "150px" } }, k), h("b", { style: { color: R.tit, overflowWrap: "anywhere" } }, String(v)));
    const n2 = (v) => v == null || v === "" ? "" : numES(v, 2);
    const td = { padding: "5px 6px", borderBottom: "1px solid " + R.linea, fontSize: "12.5px", verticalAlign: "top" };
    const th = { ...td, fontWeight: 800, color: R.suave, textAlign: "left", fontSize: "11px", textTransform: "uppercase" };
    const num = { textAlign: "right", fontVariantNumeric: "tabular-nums", whiteSpace: "nowrap" };
    return h(PanelLat, { T, ancho: 1040, titulo: (tipo === "pedido" ? "Pedido " : "Oferta ") + numero + " en BC", sub: d ? d.entorno + " · " + empCorta(d.empresa) : "Leyendo de BC…", onClose },
      h(Aviso, { T, tipo: "error" }, err),
      !d && !err ? h("div", { style: { color: R.suave, fontSize: "13px", padding: "10px 0" } }, "Leyendo la oferta de Business Central…") : null,
      d ? h("div", { "data-ventas-doc-bc": numero, style: { display: "flex", flexDirection: "column", gap: "14px", paddingBottom: "18px" } },
        h("div", { style: { display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(300px, 1fr))", gap: "0 24px" } },
          [fila("Cliente", [c.customerNumber, c.customerName].filter(Boolean).join(" · ")), fila("Fecha", c.documentDate ? fFecha(c.documentDate) : null), fila("Válida hasta", c.validUntilDate && c.validUntilDate !== "0001-01-01" ? fFecha(c.validUntilDate) : null),
           fila("Nº documento externo", c.externalDocumentNumber), fila("Vendedor", c.salesperson), fila("Estado", c.status), fila("Precios con IVA", c.pricesIncludeTax == null ? null : c.pricesIncludeTax ? "Sí" : "No"),
           fila("Forma / términos de pago", [c.paymentTermsCode, c.paymentMethodCode].filter(Boolean).join(" · ")), fila("Envío a", [c.shipToName, c.shipToCity].filter(Boolean).join(" · ")),
           fila("Descuento factura", c.discountAmount ? eurT(c.discountAmount) : null), fila("Total sin IVA", c.totalAmountExcludingTax != null ? eurT(c.totalAmountExcludingTax) : null),
           fila("IVA", c.totalTaxAmount != null ? eurT(c.totalTaxAmount) : null), fila("Total con IVA", c.totalAmountIncludingTax != null ? eurT(c.totalAmountIncludingTax) : null)]),
        h("div", { style: { overflowX: "auto" } }, h("table", { style: { width: "100%", borderCollapse: "collapse", color: R.tx } },
          h("thead", null, h("tr", null, ["Tipo", "Nº", "Descripción", "Cant.", "Precio unidad", "Dto. %", "Importe sin IVA", "IVA", "Importe con IVA"].map((x, i) => h("th", { key: x, style: { ...th, ...(i >= 3 ? { textAlign: "right" } : {}) } }, x)))),
          h("tbody", null, (d.lineas || []).map((l, i) => h("tr", { key: l.id || i, style: l.lineType === "Comment" ? { color: R.suave } : null },
            h("td", { style: td }, ({ Item: "Producto", Comment: "Comentario", Account: "Cuenta", Resource: "Recurso", "Fixed Asset": "Inmovilizado", Charge: "Cargo" })[l.lineType] || l.lineType || ""),
            h("td", { style: td }, l.lineObjectNumber || ""),
            h("td", { style: td }, [l.description, l.description2].filter(Boolean).join(" ")),
            h("td", { style: { ...td, ...num } }, l.lineType === "Comment" ? "" : n2(l.quantity)),
            h("td", { style: { ...td, ...num } }, l.lineType === "Comment" ? "" : n2(l.unitPrice)),
            h("td", { style: { ...td, ...num } }, l.discountPercent ? n2(l.discountPercent) : ""),
            h("td", { style: { ...td, ...num } }, l.lineType === "Comment" ? "" : n2(l.amountExcludingTax != null ? l.amountExcludingTax : l.netAmount)),
            h("td", { style: { ...td, ...num } }, l.lineType === "Comment" ? "" : [l.taxCode, l.taxPercent != null ? n2(l.taxPercent) + " %" : null].filter(Boolean).join(" · ")),
            h("td", { style: { ...td, ...num } }, l.lineType === "Comment" ? "" : n2(l.amountIncludingTax != null ? l.amountIncludingTax : l.netAmountIncludingTax))))))),
        h("details", null, h("summary", { style: { cursor: "pointer", fontSize: "12.5px", color: R.suave } }, "Todos los campos que da BC (técnico)"),
          h("pre", { style: { fontSize: "11px", background: R.fondo, color: R.tx, padding: "10px", borderRadius: "8px", overflowX: "auto", maxHeight: "360px" } }, JSON.stringify({ cabecera: d.cabecera, lineas: d.lineas }, null, 2)))) : null);
  }

  // «Confeccionar oferta», parte 1 (Jose 22/12/2026; script 62): la línea del vehículo calculada al momento como en la
  // oferta 2180 de BC, guardada como BORRADOR en el CRM (todavía no va a BC). Precio, descuento, horas y coste hora son
  // los mismos datos de «Vehículo y precio»: al guardar se graban en la oportunidad. El margen se calcula, no se escribe.
  // Pack de accesorios de BC (parte 2, Jose 22/12/2026): la lista de ensamblado del producto ficticio AC-000 con la
  // ficha de cada artículo. De momento solo se LEE y se enseña con su cálculo, para comprobar los campos de BC
  // («Precio coste Oferta», «Horas M.O.», «% margen»). Precio = material × (1 + % margen) + horas × tarifa;
  // coste = material + horas × coste hora (parámetros de mano de obra).
  const PACK_BC = "AC-000";
  // Campo de la ficha de producto de BC: primero el nombre exacto conocido (Jose 24/12: Precio_oferta = precio coste oferta,
  // Horas_M_O, Profit_Percent = % margen); si no está, el primer campo NUMÉRICO cuyo nombre encaje.
  const campoBC = (o, exacto, re) => {
    if (!o) return null;
    if (exacto in o) return { k: exacto, v: o[exacto] };
    const k = Object.keys(o).find((x) => re.test(x) && o[x] !== null && o[x] !== "" && isFinite(Number(o[x])));
    return k ? { k, v: o[k] } : null;
  };
  // Línea de accesorio (Jose 24/12/2026): margen SOBRE VENTA. Precio sin IVA = coste ÷ (1 − %) + horas × tarifa (sin margen);
  // coste = coste + horas × coste hora. Por unidad; se multiplica por la cantidad. El script 67 lo recalcula igual al guardar.
  // Mano de obra (Jose 24/12/2026): casilla «se cobra» por línea; si se cobra, a la tarifa de Parámetros (editable en la línea).
  // El coste de las horas siempre cuenta. En la cuenta, material y mano de obra van cada uno en su parte.
  const tarAcc = (a, tarifa) => (a.rep === false ? 0 : a.tar != null ? a.tar : tarifa);
  // Mano de obra del vehículo (Jose 24/12/2026): una línea más de accesorios, producto BC MOTALLER, por defecto
  const MO_NO = "MOTALLER", MO_DESC = "Puesta a punto vehículo y gastos de entrega";
  const lineaMo = (hs, rep, tar) => ({ no: MO_NO, desc: MO_DESC, cant: 1, mat: 0, hs: Number(hs) || 0, pct: 0, rep: rep !== false, tar: tar != null ? Number(tar) : null });
  const esMo = (a) => a && a.no === MO_NO;
  // Las líneas nuevas (pack AC-000 o búsqueda) van antes de la de MOTALLER
  const antesMo = (ls, nuevas) => { const mo = (ls || []).filter(esMo); return [...(ls || []).filter((a) => !esMo(a)), ...nuevas, ...mo]; };
  const calcAcc = (a, tarifa, cHora) => {
    const tar = a.regalo ? 0 : tarAcc(a, tarifa);
    // Regalo (Jose 24/12/2026, script 72): precio 0; su coste resta margen
    const ok = a.mat != null && (a.regalo || (a.pct != null && a.pct >= 0 && a.pct < 1)) && tar >= 0;
    const hs = a.hs || 0, cant = a.cant || 1;
    const cMat = a.mat == null ? null : r2(a.mat * cant), cMo = r2(hs * cHora * cant);
    const pMat = !ok ? null : a.regalo ? 0 : r2(r2(a.mat / (1 - a.pct)) * cant), pMo = r2(hs * tar * cant);
    const coste = cMat == null ? null : r2(cMat + cMo);
    const pu = !ok ? null : a.regalo ? 0 : r2(a.mat / (1 - a.pct) + hs * tar);
    const precio = ok ? r2(pu * cant) : null;
    return { ok, coste, precio, con: ok ? r2(r2(pu * 1.21) * cant) : null, margen: ok ? r2(precio - coste) : null, cMat, cMo, pMat, pMo };
  };
  // Pack de accesorios: lee de BC la lista de ensamblado del producto ficticio del pack (ventas-bc-sync, app de lectura)
  // y deja las líneas editables (coste, horas, % margen) para el borrador. Controlado por ConfOferta.
  // Filas de comentario (textos adicionales de BC) debajo de un producto en las tablas de la oferta
  function filaTextos(ls, cols, k) {
    return (ls || []).map((t, j) => h("tr", { key: k + "-" + j, "data-ventas-texto": "1" },
      h("td", { style: { padding: "0 6px" } }, ""),
      h("td", { colSpan: cols - 1, style: { padding: "1px 6px 2px", fontSize: "12px", fontStyle: "italic", color: R.suave } }, t)));
  }

  function PackBC({ ctx, empresa, lineas, setLineas, tarifa, cHora, textos, onQuitarMo }) {
    const { T } = ctx;
    const [err, setErr] = useState(""); const [ocup, setOcup] = useState(false); const [info, setInfo] = useState(null);
    const [busca, setBusca] = useState(""); const [res, setRes] = useState(null); const [buscando, setBuscando] = useState(false);
    const n = (x) => (x == null || x === "" || !isFinite(Number(x)) ? null : Number(x));
    const pctDe = (v) => { const pm = n(v); return pm == null ? null : pm > 1 ? pm / 100 : pm; };
    async function buscar() {
      setErr(""); setBuscando(true);
      try {
        const r = await sb().functions.invoke("ventas-bc-sync", { body: { buscar_producto: busca.trim(), empresa } });
        if (r.error) throw new Error("La función ventas-bc-sync no contestó bien: hay que desplegar la versión nueva (" + errTxt(r.error) + ").");
        if (!r.data || !r.data.ok) throw new Error((r.data && r.data.error) || "BC no contestó");
        setRes(r.data.productos || []);
      } catch (e) { setErr(errTxt(e)); }
      setBuscando(false);
    }
    const [elige, setElige] = useState(null);   // líneas del pack AC-000 para elegir una a una
    const anadir = (p) => setLineas(antesMo(lineas, [{ no: p.No, desc: p.Description || "", cant: 1, mat: n(p.Precio_oferta), hs: n(p.Horas_M_O) || 0, pct: pctDe(p.Profit_Percent), rep: true, tar: null }]));
    // Jose 25/12/2026: «debería dejar introducir accesorio de la AC-000»: elegir del pack uno a uno (elegir = true)
    async function traer(elegir) {
      setErr(""); setOcup(true);
      try {
        const res = await sb().functions.invoke("ventas-bc-sync", { body: { pack: PACK_BC } });
        if (res.error) throw new Error("La función ventas-bc-sync no contestó bien (" + errTxt(res.error) + ").");
        if (!res.data || !res.data.ok) throw new Error((res.data && res.data.error) || "BC no contestó");
        const emps = Object.entries(res.data.empresas || {});
        const [eSel, dat] = emps.find(([e, d]) => e === empresa && d.lineas && d.lineas.length) || emps.find(([, d]) => d.lineas && d.lineas.length) || emps[0] || [];
        if (!dat) throw new Error("BC no devuelve empresas.");
        if (dat.error) throw new Error(empCorta(eSel) + ": " + dat.error);
        if (dat.error_productos) throw new Error("Fichas de producto: " + dat.error_productos);
        const prod = Object.fromEntries((dat.productos || []).map((p) => [p.No, p]));
        let kC = null, kH = null, kM = null;
        const ls = (dat.lineas || []).map((ln) => {
          const p = prod[ln.No];
          const c = campoBC(p, "Precio_oferta", /coste.*oferta|cost.*offer/i), hh = campoBC(p, "Horas_M_O", /horas|hours/i), m = campoBC(p, "Profit_Percent", /margen|margin|profit_percent/i);
          if (c) kC = c.k; if (hh) kH = hh.k; if (m) kM = m.k;
          const pm = m ? n(m.v) : null;
          return { no: ln.No || "", desc: ln.Description || (p && p.Description) || "", cant: n(ln.Quantity_per) != null ? n(ln.Quantity_per) : 1,
            mat: c ? n(c.v) : null, hs: hh ? n(hh.v) || 0 : 0, pct: pm == null ? null : pm > 1 ? pm / 100 : pm, rep: true, tar: null };
        });
        if (!ls.length) throw new Error("BC no devuelve líneas del pack de accesorios.");
        if (elegir === true) setElige(ls);
        else { setLineas([...ls, ...(lineas || []).filter(esMo)]); setInfo({ empresa: eSel, kC, kH, kM }); }
      } catch (e) { setErr(errTxt(e)); }
      setOcup(false);
    }
    const cambia = (i, k) => (v) => setLineas(lineas.map((x, j) => (j === i ? { ...x, [k]: k === "rep" || k === "regalo" ? !!v : v == null || v === "" ? null : k === "pct" ? Number(v) / 100 : Number(v) } : x)));
    const th = (t, al) => h("th", { style: { textAlign: al || "right", padding: "5px 6px", fontSize: "11.5px", color: R.suave, borderBottom: "1px solid " + R.borde, whiteSpace: "nowrap" } }, t);
    const td = (v, al) => h("td", { style: { textAlign: al || "right", padding: "3px 6px", fontVariantNumeric: "tabular-nums", whiteSpace: "nowrap" } }, v);
    const ni = { ...inp(T), width: "84px", padding: "2px 6px", fontSize: "12.5px" };
    const filas = (lineas || []).map((a) => ({ a, c: calcAcc(a, tarifa, cHora) }));
    const suma = (k) => r2(filas.reduce((t, f) => t + (f.c.ok ? f.c[k] || 0 : 0), 0));
    const malas = filas.filter((f) => !f.c.ok).length;
    const pctTxt = (m, pr) => (m == null || !pr ? "—" : (Math.round(m / pr * 1000) / 10).toLocaleString("es-ES") + " %");
    return h("div", { "data-ventas-pack-bc": "1", style: { border: "1px solid " + R.borde, borderRadius: "10px", padding: "10px 12px" } },
      h("div", { style: { display: "flex", gap: "10px", alignItems: "center", flexWrap: "wrap" } },
        h("b", { style: { color: R.tit } }, "Accesorios y mano de obra"),
        h("button", { type: "button", "data-ventas-pack-traer": "1", disabled: ocup, onClick: () => traer(false), style: { ...btn(T), padding: "2px 10px", fontSize: "12px" } }, ocup ? "Leyendo BC…" : (lineas || []).some((a) => !esMo(a)) ? "Volver a leer el pack de BC" : "Añadir el pack (leer de BC)"),
        h("button", { type: "button", "data-ventas-pack-elegir": "1", disabled: ocup, onClick: () => traer(true), style: { ...btn(T), padding: "2px 10px", fontSize: "12px" } }, "Elegir accesorios del pack"),
        (lineas || []).some((a) => !esMo(a)) ? h("button", { type: "button", "data-ventas-pack-quitar": "1", onClick: () => setLineas((lineas || []).filter(esMo)), style: { ...btn(T), padding: "2px 10px", fontSize: "12px" } }, "Quitar los accesorios") : null,
        h("span", { style: { fontSize: "11.5px", color: R.suave } }, "% = margen sobre venta. Las horas se cuestan y se repercuten a la tarifa de Parámetros." + (info ? " Leído de " + empCorta(info.empresa) + "." : ""))),
      err ? h("div", { style: { color: CH.rojo.fg, marginTop: "6px", fontSize: "12.5px" } }, err) : null,
      elige ? h("div", { "data-ventas-pack-elige": "1", style: { marginTop: "6px", border: "1px solid " + R.borde, borderRadius: "8px", maxHeight: "220px", overflowY: "auto" } },
        h("div", { style: { display: "flex", justifyContent: "space-between", alignItems: "center", padding: "4px 8px", fontSize: "12px", color: R.suave } },
          "Pack " + PACK_BC + ": pulsa «Añadir» en los que quieras", h("button", { type: "button", onClick: () => setElige(null), style: { ...btn(T), padding: "1px 8px", fontSize: "11.5px" } }, "Cerrar")),
        h("table", { style: { width: "100%", borderCollapse: "collapse", fontSize: "12.5px" } }, h("tbody", null, ...elige.map((a, i) => {
          const ya = (lineas || []).some((x) => x.no && x.no === a.no);
          return h("tr", { key: i }, td(a.no || "—", "left"), td(a.desc || "—", "left"), td(a.mat == null ? "—" : "coste " + eur2(a.mat)), td(a.hs ? numES(a.hs, 2) + " h" : "—"),
            td(h("button", { type: "button", "data-ventas-pack-elige-anadir": a.no, onClick: () => setLineas(antesMo(lineas, [{ ...a }])), style: { ...btn(T), padding: "1px 8px", fontSize: "11.5px" } }, ya ? "Añadir otra" : "Añadir"))); })))) : null,
      !lineas || !lineas.length ? h("div", { style: { color: R.suave, marginTop: "6px", fontSize: "12.5px" } }, "Sin accesorios ni mano de obra.")
      : h("div", { style: { overflowX: "auto", marginTop: "6px" } }, h("table", { "data-ventas-pack-lineas": "1", style: { width: "100%", borderCollapse: "collapse", fontSize: "12.5px" } },
          h("thead", null, h("tr", null, th("Nº", "left"), th("Descripción", "left"), th("Cant."), th("Precio coste oferta"), th("Regalo"), th("%"), th("Horas"), th("Repercute M.O."), th("€/h cliente"), th("Coste"), th("Precio IVA incl."), th("Precio sin IVA"), th("Margen"), th("% total"), th(""))),
          h("tbody", null, ...filas.flatMap(({ a, c }, i) => [h("tr", { key: i, style: { background: c.ok ? "transparent" : CH.rojo.bg } },
            td(a.no || "—", "left"), td(a.desc || "—", "left"),
            // Jose 25/12/2026: la puesta a punto (MOTALLER) se trata como mano de obra: sin unidades, coste de oferta ni %
            td(esMo(a) ? "" : h(NumInp, { T, "data-ventas-pack-cant": i, value: a.cant == null ? "" : a.cant, onChange: (v) => cambia(i, "cant")(v == null || v === "" || Number(v) <= 0 ? 1 : v), style: { ...ni, width: "56px" } })),
            td(esMo(a) ? "" : h(NumInp, { T, value: a.mat == null ? "" : a.mat, onChange: cambia(i, "mat"), style: ni })),
            td(h("input", { type: "checkbox", "data-ventas-pack-regalo": i, checked: !!a.regalo, title: "Regalo: precio 0, su coste resta margen", onChange: (e) => cambia(i, "regalo")(e.target.checked) }), "center"),
            td(esMo(a) ? "" : a.regalo ? "—" : h(NumInp, { T, value: a.pct == null ? "" : r2(a.pct * 100), onChange: cambia(i, "pct"), style: { ...ni, width: "60px" } })),
            td(h(NumInp, { T, value: a.hs == null ? "" : a.hs, onChange: cambia(i, "hs"), style: { ...ni, width: "60px" } })),
            td(a.hs ? h("input", { type: "checkbox", checked: a.rep !== false, title: "¿Se repercute la mano de obra al cliente?", onChange: (e) => cambia(i, "rep")(e.target.checked) }) : "—", "center"),
            td(a.hs && a.rep !== false ? h(NumInp, { T, value: a.tar != null ? a.tar : tarifa, onChange: cambia(i, "tar"), style: { ...ni, width: "64px" } }) : "—"),
            td(c.coste == null ? "—" : eur2(c.coste)), td(c.con == null ? "—" : eur2(c.con)), td(c.precio == null ? "—" : eur2(c.precio)), td(c.margen == null ? "—" : eur2(c.margen)), td(pctTxt(c.margen, c.precio)),
            td(h("button", { type: "button", title: "Quitar esta línea", onClick: () => { if (esMo(a) && onQuitarMo) onQuitarMo(); setLineas(lineas.filter((_, j) => j !== i)); }, style: { ...btn(T), padding: "0 7px", fontSize: "12px" } }, "✕"))),
            ...filaTextos(textos && textos[a.no], 15, "t" + i)]),
            h("tr", null, td(""), td(h("b", null, "Total accesorios y mano de obra"), "left"), td(""), td(""), td(""), td(""), td(""), td(""), td(""), td(h("b", null, eur2(suma("coste")))), td(h("b", null, eur2(suma("con")))), td(h("b", null, eur2(suma("precio")))), td(h("b", null, eur2(suma("margen")))), td(h("b", null, pctTxt(suma("margen"), suma("precio")))), td(""))))),
      malas ? h("div", { style: { color: CH.rojo.fg, marginTop: "6px", fontSize: "12px" } }, malas + " línea(s) sin coste o con % de margen no válido: complétalas o quítalas (no se pueden guardar así).") : null,
      // Añadir accesorios de BC (por nº o descripción), en la empresa del vehículo
      h("div", { "data-ventas-pack-buscar": "1", style: { display: "flex", gap: "8px", alignItems: "center", flexWrap: "wrap", marginTop: "8px" } },
        h("span", { style: { fontSize: "12.5px", color: R.tit, fontWeight: 700 } }, "Añadir accesorio de BC:"),
        h("input", { value: busca, onChange: (e) => setBusca(e.target.value), onKeyDown: (e) => { if (e.key === "Enter" && busca.trim().length >= 2) buscar(); }, placeholder: "Nº o parte de la descripción", style: { ...inp(T), width: "260px", padding: "3px 8px" } }),
        h("button", { type: "button", disabled: buscando || busca.trim().length < 2, onClick: buscar, style: { ...btn(T), padding: "2px 10px", fontSize: "12px" } }, buscando ? "Buscando…" : "Buscar"),
        res ? h("button", { type: "button", onClick: () => setRes(null), style: { ...btn(T), padding: "2px 10px", fontSize: "12px" } }, "Cerrar resultados") : null),
      res ? (res.length ? h("div", { style: { maxHeight: "200px", overflowY: "auto", marginTop: "6px", border: "1px solid " + R.borde, borderRadius: "8px" } },
          h("table", { style: { width: "100%", borderCollapse: "collapse", fontSize: "12.5px" } }, h("tbody", null, ...res.map((p) => h("tr", { key: p.No },
            td(p.No, "left"), td(p.Description || "—", "left"), td(p.Precio_oferta == null ? "—" : "coste " + eur2(p.Precio_oferta)), td(p.Horas_M_O ? numES(p.Horas_M_O, 2) + " h" : "—"),
            td(p.Profit_Percent == null ? "—" : numES(p.Profit_Percent, 1) + " %"),
            td(h("button", { type: "button", onClick: () => anadir(p), style: { ...btn(T, "p"), padding: "1px 10px", fontSize: "12px" } }, "Añadir")))))))
        : h("div", { style: { fontSize: "12.5px", color: R.suave, marginTop: "6px" } }, "No hay productos en BC con ese nº o descripción.")) : null);
  }

  // Comunidad autónoma por provincia, para el IEDMT de los nuevos (Jose 24/12/2026, script 78)
  const PROV_CCAA = (() => { const m = {}; const add = (cc, ps) => ps.split(",").forEach((p) => { m[norm(p)] = cc; });
    add("Comunitat Valenciana", "Valencia,València,Alicante,Alacant,Castellón,Castelló,Castellon"); add("Andalucía", "Almería,Cádiz,Córdoba,Granada,Huelva,Jaén,Málaga,Sevilla");
    add("Aragón", "Huesca,Teruel,Zaragoza"); add("Asturias", "Asturias,Oviedo"); add("Illes Balears", "Baleares,Illes Balears,Islas Baleares,Mallorca");
    add("Canarias", "Las Palmas,Santa Cruz de Tenerife,Tenerife"); add("Cantabria", "Cantabria,Santander"); add("Castilla-La Mancha", "Albacete,Ciudad Real,Cuenca,Guadalajara,Toledo");
    add("Castilla y León", "Ávila,Burgos,León,Palencia,Salamanca,Segovia,Soria,Valladolid,Zamora"); add("Cataluña", "Barcelona,Girona,Gerona,Lleida,Lérida,Tarragona");
    add("Extremadura", "Badajoz,Cáceres"); add("Galicia", "A Coruña,La Coruña,Coruña,Lugo,Ourense,Orense,Pontevedra"); add("La Rioja", "La Rioja,Rioja,Logroño");
    add("Comunidad de Madrid", "Madrid"); add("Región de Murcia", "Murcia"); add("Navarra", "Navarra,Nafarroa"); add("País Vasco", "Álava,Araba,Bizkaia,Vizcaya,Gipuzkoa,Guipúzcoa");
    add("Ceuta", "Ceuta"); add("Melilla", "Melilla"); return m; })();
  const ccaaDe = (prov) => PROV_CCAA[norm(prov || "")] || null;
  const IEDMT_SIT = [["normal", "Normal"], ["familia_numerosa", "Familia numerosa (−50 % más en la base)"], ["exento", "Exento"]];

  const VENTAS_VER = "26/12 16:00";   // se sube en cada entrega para saber qué versión tiene abierta el navegador
  function ConfOferta({ ctx, o, conf, onClose, onHecho, enLinea, ajTick, promosEl, comEl, prov, aviso }) {
    const { T } = ctx;
    // Jose 24/12/2026: si cambia el vehículo de la oportunidad, manda el nuevo (cabecera con su precio de BC); el resto se mantiene
    const veh = o.vehiculo_bc_no || (conf && conf.vehiculo_bc_no) || o.precio_vehiculo_bc_no || null;
    const vehCambiado = !!(conf && conf.vehiculo_bc_no && veh && conf.vehiculo_bc_no !== veh);
    const [precio, setPrecio] = useState("");
    // Jose 24/12/2026: la mano de obra del vehículo va como línea MOTALLER en accesorios; el vehículo ya no lleva horas
    const [horas, setHoras] = useState("0");
    const moQuitadoK = "mo_quitado_" + (conf ? conf.id : "op" + o.id);
    const [ch, setCh] = useState(o.mo_coste_hora == null ? "" : String(o.mo_coste_hora));
    const [notas, setNotas] = useState((conf && conf.notas) || "");
    const [l, setL] = useState(null);
    const [err, setErr] = useState("");
    const [ocup, setOcup] = useState(false);
    const [listo, setListo] = useState(false);
    const [okG, setOkG] = useState(aviso || "");
    const [previa, setPrevia] = useState(null); const [previaEst, setPreviaEst] = useState("");
    const prevBase = useRef(null), prevN = useRef(0), prevFalta = useRef(false);
    // Descuento al cliente (Jose 24/12/2026, script 72): línea propia, en € y/o en % (el % sobre el total antes de descuentos)
    const [dtoE, setDtoE] = useState(o.dto_cliente_eur == null ? "" : String(o.dto_cliente_eur));
    const [dtoP, setDtoP] = useState(o.dto_cliente_pct == null ? "" : String(r2(Number(o.dto_cliente_pct) * 100)));
    // IEDMT de los nuevos (script 78): comunidad del cliente (por su provincia si no se eligió) y situación
    const [iCcaa, setICcaa] = useState(o.iedmt_ccaa || ccaaDe(prov) || "Comunitat Valenciana");
    const [iSit, setISit] = useState(o.iedmt_situacion || "normal");
    // Gestión de venta (script 81): liquidación al propietario y gastos directos, sin IVA; se guardan con el cálculo
    const [gLiq, setGLiq] = useState(o.gestion_liquidacion == null ? "" : String(o.gestion_liquidacion));
    const [gGas, setGGas] = useState(o.gestion_gastos == null ? "" : String(o.gestion_gastos));
    // Script 83: si la oportunidad no tiene liquidación propia, la de la ficha del vehículo (alta manual)
    const liqVeh = l && l.liquidacion_origen === "vehiculo" && l.liquidacion != null ? Number(l.liquidacion) : null;
    // Script 87 (Jose 25/12/2026): manda el precio propietario de la ficha del vehículo; el de la oportunidad, solo si el vehículo no tiene
    useEffect(() => { if (liqVeh != null) setGLiq(String(liqVeh)); }, [liqVeh]);
    const [iTab, setITab] = useState(null); const [iRed, setIRed] = useState(0.30);
    useEffect(() => { (async () => {
      const [t, p] = await Promise.all([leerSuave(sb().from("ventas_iedmt_ccaa").select("ccaa,tramo4,orden").order("orden").order("ccaa")), leerSuave(sb().from("ventas_parametro").select("valor").eq("clave", "iedmt_reduccion").maybeSingle())]);
      setITab(t || []); if (p && isFinite(Number(p.valor))) setIRed(Number(p.valor));
    })(); }, []);
    const [pack, setPack] = useState([]);                       // líneas del pack de accesorios (script 67)
    const [mo, setMo] = useState({ tarifa: 45, coste: 20 });    // tarifa y coste hora de Parámetros
    // Mano de obra taller del vehículo (Jose 24/12/2026, script 70): línea propia del producto BC MOTALLER, a la tarifa
    // al cliente y al coste hora de Parámetros (editables). «Se cobra» marcada por defecto: sube el total del cliente.
    const [tarMo, setTarMo] = useState("");                     // "" = la tarifa de Parámetros
    const [cobraMo, setCobraMo] = useState(true);
    const [textos, setTextos] = useState({});                   // textos adicionales de BC por nº de producto (script 68)
    const [txtErr, setTxtErr] = useState(""); const [txtOcup, setTxtOcup] = useState(false);
    const txtVistos = useRef(new Set());                        // nº ya leídos (con o sin textos)
    const num = (v) => (v === "" || v == null ? null : Number(String(v).replace(",", ".")));
    async function calcular(pr, hs, c) {
      try {
        const r = await q(sb().rpc("ventas_oferta_vehiculo", { p_op: o.id, p_vehiculo: veh, p_precio_con_iva: num(pr), p_horas: num(hs), p_coste_hora: num(c) }));
        setL(r); return r;
      } catch (e) { setErr(/ventas_oferta_vehiculo|function|schema cache/i.test(errTxt(e)) ? "Falta ejecutar el script 62 en Supabase." : errTxt(e)); setL(false); return null; }
    }
    // Al abrir: el precio de la oportunidad (o el PVP si no tiene), o el del borrador guardado
    useEffect(() => { (async () => {
      let pr0 = "";
      try {
        const pr = await leerSuave(sb().from("ventas_parametro").select("clave,valor").in("clave", ["mo_tarifa_hora", "mo_coste_hora"]));
        const m = Object.fromEntries((pr || []).map((x) => [x.clave, Number(x.valor)]));
        setMo({ tarifa: isFinite(m.mo_tarifa_hora) ? m.mo_tarifa_hora : 45, coste: isFinite(m.mo_coste_hora) ? m.mo_coste_hora : 20 });
      } catch (e) {}
      if (conf) {
        try {
          const acc = await q(sb().from("ventas_oferta_conf_linea").select("bc_no,descripcion,cantidad,coste,horas,detalle,orden").eq("conf_id", conf.id).eq("tipo", "accesorio").order("orden"));
          const tx = await leerSuave(sb().from("ventas_oferta_conf_linea").select("bc_no,descripcion,detalle").eq("conf_id", conf.id).eq("tipo", "texto"));
          if (tx && tx.length) {
            const m = {};
            [...tx].sort((a, b) => Number((a.detalle || {}).n || 0) - Number((b.detalle || {}).n || 0)).forEach((x) => { (m[x.bc_no] = m[x.bc_no] || []).push(x.descripcion || ""); });
            Object.keys(m).forEach((k) => txtVistos.current.add(k)); setTextos(m);
          }
          setPack((acc || []).map((x) => ({ no: x.bc_no || "", desc: x.descripcion || "", cant: Number(x.cantidad) || 1, mat: x.coste == null ? null : Number(x.coste),
            hs: Number(x.horas) || 0, pct: x.detalle && x.detalle.pct != null ? Number(x.detalle.pct) : null,
            regalo: !!(x.detalle && x.detalle.regalo),
            rep: !(Number(x.horas) > 0 && x.detalle && Number(x.detalle.tarifa_hora) === 0), tar: x.detalle && Number(x.detalle.tarifa_hora) > 0 ? Number(x.detalle.tarifa_hora) : null })));
        } catch (e) {}
      }
      // Mano de obra del vehículo como línea MOTALLER de accesorios (Jose 24/12/2026): sale por defecto (se puede quitar).
      // Un cálculo antiguo con su línea «Mano de obra taller» la pasa a accesorios con las mismas horas.
      let moVieja = null;
      if (conf) { try { const lm = await leerSuave(sb().from("ventas_oferta_conf_linea").select("horas,cantidad,detalle").eq("conf_id", conf.id).eq("tipo", "mano_obra"));
        const x = lm && lm[0]; if (x) moVieja = lineaMo(x.horas != null ? x.horas : x.cantidad, !(x.detalle && x.detalle.se_cobra === false), x.detalle && Number(x.detalle.tarifa_hora) > 0 ? x.detalle.tarifa_hora : null); } catch (e) {} }
      if (!conf && Number(o.mo_horas_vehiculo) > 0) moVieja = lineaMo(o.mo_horas_vehiculo, o.mo_cobra !== false, o.mo_tarifa_hora);
      setPack((ls) => ls.some(esMo) ? ls : moVieja ? [...ls, moVieja] : lsGet(moQuitadoK, false) ? ls : [...ls, lineaMo(0, true, null)]);
      const r = await calcular(pr0, horas, ch);
      if (r && r.aplica && r.precio_con_iva != null) setPrecio(String(r.precio_con_iva));
      setListo(true);
    })(); }, []);
    useEffect(() => { if (!listo) return; const t = setTimeout(() => calcular(precio, horas, ch), 350); return () => clearTimeout(t); }, [precio, horas, ch]);
    // Promociones cambiadas más arriba: se recalcula sin perder lo que no se ha guardado
    useEffect(() => { if (listo) calcular(precio, horas, ch); }, [ajTick]);
    // Textos adicionales de BC del vehículo y de cada accesorio (Jose 24/12/2026): se leen solos al aparecer un producto nuevo
    async function leerTextos(todos) {
      if (!l || !l.aplica) return;
      if (todos) txtVistos.current = new Set();
      const nos = [...new Set([l.vehiculo, ...pack.map((a) => a.no)].filter(Boolean))].filter((n) => !txtVistos.current.has(n));
      if (!nos.length) return;
      nos.forEach((n) => txtVistos.current.add(n));
      setTxtErr(""); setTxtOcup(true);
      try {
        const r = await sb().functions.invoke("ventas-bc-sync", { body: { textos: nos, empresa: l.empresa } });
        if (r.error) throw new Error("la función ventas-bc-sync no contestó bien: hay que desplegar la versión nueva (" + errTxt(r.error) + ")");
        if (!r.data || !r.data.ok) throw new Error((r.data && r.data.error) || "BC no contestó");
        const nuevos = r.data.textos || {};
        setTextos((t) => { const m = todos ? {} : { ...t }; nos.forEach((n) => { if (nuevos[n] && nuevos[n].length) m[n] = nuevos[n]; else delete m[n]; }); return m; });
      } catch (e) { nos.forEach((n) => txtVistos.current.delete(n)); setTxtErr("No se pudieron leer los textos adicionales de BC: " + errTxt(e)); }
      setTxtOcup(false);
    }
    const clavePack = pack.map((a) => a.no).join("|");
    useEffect(() => { if (listo) leerTextos(false); }, [listo, l && l.vehiculo, clavePack]);
    // Jose 24/12/2026: el vehículo de ALQUILER trae como comentario (sin importe) todo lo que se le ensambló al meterlo en
    // alquiler: la lista de ensamblado de BC del propio vehículo (ventas-bc-sync, app de lectura). Va al cálculo y a la oferta.
    const [ens, setEns] = useState(null); const [ensErr, setEnsErr] = useState("");
    useEffect(() => { if (!listo || !l || !l.aplica || l.modalidad !== "alquiler" || !l.vehiculo) { setEns(null); return; }
      let vivo = true; setEnsErr("");
      (async () => {
        try {
          const r = await sb().functions.invoke("ventas-bc-sync", { body: { pack: l.vehiculo } });
          if (r.error) throw new Error("la función ventas-bc-sync no contestó bien (" + errTxt(r.error) + ")");
          if (!r.data || !r.data.ok) throw new Error((r.data && r.data.error) || "BC no contestó");
          const emps = Object.entries(r.data.empresas || {});
          const [, dat] = emps.find(([e, d]) => e === l.empresa && d.lineas && d.lineas.length) || emps.find(([, d]) => d.lineas && d.lineas.length) || [];
          const prod = Object.fromEntries(((dat && dat.productos) || []).map((p) => [p.No, p]));
          const ls = ((dat && dat.lineas) || []).map((ln) => { const q = Number(ln.Quantity_per); const d = ln.Description || (prod[ln.No] && prod[ln.No].Description) || ln.No || "";
            return d ? "· " + d + (isFinite(q) && q && q !== 1 ? " (" + String(q).replace(".", ",") + " ud)" : "") : null; }).filter(Boolean);
          if (vivo) setEns(ls.length ? ["Equipamiento del vehículo:", ...ls] : []);
        } catch (e) { if (vivo) { setEns([]); setEnsErr("No se pudo leer de BC el equipamiento ensamblado del vehículo: " + errTxt(e)); } }
      })();
      return () => { vivo = false; };
    }, [listo, l && l.vehiculo, l && l.modalidad]);
    // Textos de BC + equipamiento ensamblado (alquiler), por nº de producto
    // Lo guardado ya puede llevar el equipamiento (una o varias veces): se quita y se pone una sola vez, al final
    const txtAll = (() => {
      if (!l || !ens || !ens.length) return textos;
      const quitar = new Set(ens), base = (textos[l.vehiculo] || []).filter((t) => !quitar.has(t));
      return { ...textos, [l.vehiculo]: [...base, ...ens] };
    })();
    // Lo que se guarda, en un objeto: lo usa también la comisión al momento (script 80)
    const accPayload = () => pack.map((a) => ({ bc_no: a.no, descripcion: a.desc, cantidad: a.cant || 1, coste: a.mat, horas: a.hs || 0, pct: a.pct, regalo: !!a.regalo, tarifa_hora: a.regalo ? 0 : tarAcc(a, mo.tarifa), coste_hora: mo.coste }));
    async function guardar(paraOferta) {   // paraOferta: devuelve el id del cálculo y no avisa todavía
      setErr(""); setOcup(true);
      try {
        if (packMal) throw new Error("Hay líneas del pack sin coste o con % de margen no válido: complétalas o quítalas.");
        if (esG) {
          // Script 83: la liquidación sale de la ficha del vehículo; solo se guarda en la oportunidad si aquí se cambia
          const liqBase = o.gestion_liquidacion != null ? Number(o.gestion_liquidacion) : liqVeh, cam = {};
          if (num(gLiq) == null) throw new Error("Pon el precio propietario (sin IVA).");
          if (liqVeh == null && num(gLiq) !== liqBase) cam.gestion_liquidacion = num(gLiq);
          if (num(gGas) !== (o.gestion_gastos == null ? null : Number(o.gestion_gastos))) cam.gestion_gastos = num(gGas);
          if (Object.keys(cam).length) await q(sb().from("ventas_oportunidad").update(cam).eq("id", o.id));
        }
        let g;
        try {
          // Script 72: el vehículo va al PVP; el descuento es una línea propia y el total pasa a ser el precio de la oportunidad
          g = await q(sb().rpc("ventas_precio_calculo_guardar", { p_op: o.id, p_conf: conf ? conf.id : null, p_vehiculo: l.vehiculo, p_horas: 0, p_coste_hora: num(ch), p_tarifa_hora: moV.tar, p_cobra_mo: cobraMo, p_notas: notas }));
        } catch (e1) {
          throw new Error(/ventas_precio_calculo_guardar|function|schema cache/i.test(errTxt(e1)) ? "Falta ejecutar el script 72 en Supabase." : errTxt(e1));
        }
        const idConf = (g && g.id) || (conf && conf.id);
        try {
          await q(sb().rpc("ventas_oferta_borrador_accesorios", { p_conf: idConf, p_lineas: accPayload() }));
        } catch (e2) {
          onHecho();
          throw new Error(/ventas_oferta_borrador_accesorios|function|schema cache/i.test(errTxt(e2)) ? "El vehículo se guardó, pero el pack no: falta ejecutar el script 67 en Supabase." : "El vehículo se guardó, pero el pack no: " + errTxt(e2));
        }
        try {
          const lt = [...new Set([l.vehiculo, ...pack.map((a) => a.no)].filter(Boolean))].flatMap((n) => (txtAll[n] || []).map((t) => ({ bc_no: n, texto: t })));
          await q(sb().rpc("ventas_oferta_borrador_textos", { p_conf: idConf, p_lineas: lt }));
        } catch (e3) {
          onHecho();
          throw new Error(/ventas_oferta_borrador_textos|function|schema cache/i.test(errTxt(e3)) ? "El vehículo y el pack se guardaron, pero los textos adicionales no: falta ejecutar el script 68 en Supabase." : "El vehículo y el pack se guardaron, pero los textos adicionales no: " + errTxt(e3));
        }
        // Descuento al cliente y cierre: el total pasa a ser el precio de la oportunidad (IVA incluido)
        try {
          if (esNuevoV && (iCcaa !== o.iedmt_ccaa || iSit !== (o.iedmt_situacion || "normal"))) {
            try { await q(sb().from("ventas_oportunidad").update({ iedmt_ccaa: iCcaa, iedmt_situacion: iSit }).eq("id", o.id)); }
            catch (e4) { throw new Error(/iedmt_/i.test(errTxt(e4)) ? "Falta ejecutar el script 78 en Supabase (IEDMT)." : errTxt(e4)); }
          }
          await q(sb().rpc("ventas_precio_calculo_cerrar", { p_conf: idConf, p_dto_eur: num(dtoE), p_dto_pct: num(dtoP) == null ? null : num(dtoP) / 100 }));
        } catch (e4) { onHecho(); throw new Error("Se guardó el cálculo, pero no el descuento ni el precio de la oportunidad: " + errTxt(e4)); }
        prevBase.current = prevClave; setPrevia(null); tocado.current = false; baseG.current = claveG;
        if (paraOferta) { setOcup(false); return idConf; }
        onHecho(); if (!enLinea) onClose(); else setOkG("Cálculo guardado: el total, IVA incluido, es ahora el precio de la oportunidad.");
      } catch (e) { setErr(errTxt(e)); }
      setOcup(false); return false;
    }
    // «Pasar a oferta» (script 74): guarda el cálculo y hace una copia fija como oferta en la pestaña Ofertas
    async function aOferta() {
      const ok = await guardar(true);
      if (!ok) return;
      setOcup(true); setErr("");
      try {
        const r = await q(sb().rpc("ventas_precio_a_oferta", { p_conf: ok }));
        setOkG("Oferta creada en la pestaña Ofertas con " + eurT(r && r.total_con_iva) + " IVA incl. (el cálculo sigue abierto para hacer otra).");
        onHecho();
      } catch (e) { setErr(/ventas_precio_a_oferta|function|schema cache/i.test(errTxt(e)) ? "Falta ejecutar el script 74 en Supabase." : errTxt(e)); }
      setOcup(false);
    }
    const pct = (v) => (v == null ? "—" : (Math.round(Number(v) * 1000) / 10).toLocaleString("es-ES") + " %");
    const accC = pack.map((a) => calcAcc(a, mo.tarifa, mo.coste));
    // Vehículo sin el coste de las horas (van en la línea «Mano de obra taller»)
    const vMo = l && l.aplica ? Number(l.mo_coste) || 0 : 0;
    const esG = !!(l && l.aplica && l.modalidad === "gestion");
    // Script 86: el margen (precio − propietario) lleva el IVA dentro
    const gIvaM = esG && num(gLiq) != null && l.precio_sin_iva != null ? r2((Number(l.precio_sin_iva) - num(gLiq)) - (Number(l.precio_sin_iva) - num(gLiq)) / (1 + IVA)) : null;
    const vSop = esG ? (num(gLiq) == null ? null : r2(num(gLiq) + (gIvaM || 0) + (num(gGas) || 0)))
      : l && l.aplica && l.coste_soportado != null ? r2(Number(l.coste_soportado) - vMo) : null;
    const vMar = esG ? (vSop == null || l.precio_sin_iva == null ? null : r2(Number(l.precio_sin_iva) - vSop))
      : l && l.aplica && l.margen != null ? r2(Number(l.margen) + vMo) : null;
    const moV = (() => {
      const hs = l && l.aplica ? Number(l.horas) || 0 : 0, chv = l && l.aplica ? Number(l.coste_hora) || 0 : 0;
      const tar = num(tarMo) != null ? num(tarMo) : mo.tarifa, pu = cobraMo ? tar : 0;
      return { hs, ch: chv, tar, coste: r2(hs * chv), sin: r2(hs * pu), con: r2(hs * r2(pu * 1.21)), margen: r2(hs * (pu - chv)) };
    })();
    const packMal = accC.some((c) => !c.ok);
    // Jose 24/12/2026 («si quito descuentos no actualiza las comisiones»): la comisión se recalcula al momento con lo que
    // hay en pantalla, sin guardar (script 80: guarda dentro de un bloque que se deshace siempre y devuelve la comisión)
    const prevEstado = l && l.aplica ? { conf: conf ? conf.id : null, vehiculo: l.vehiculo, coste_hora: num(ch), tarifa_hora: moV.tar, cobra_mo: cobraMo,
      accesorios: accPayload(), dto_eur: num(dtoE), dto_pct: num(dtoP) == null ? null : num(dtoP) / 100,
      ...(/^nuevo/.test(String(l.modalidad || "")) ? { iedmt_ccaa: iCcaa, iedmt_situacion: iSit } : {}),
      ...(l.modalidad === "gestion" ? { gestion_liquidacion: num(gLiq), gestion_gastos: num(gGas) } : {}) } : null;
    const prevClave = prevEstado ? JSON.stringify(prevEstado) : "";
    useEffect(() => {
      if (!comEl || !listo || !prevEstado || packMal || prevFalta.current) return;
      if (prevBase.current == null) { prevBase.current = prevClave; return; }   // al abrir: lo guardado, ya lo calcula la ficha
      if (prevClave === prevBase.current) { setPrevia(null); return; }
      const n = ++prevN.current; setPreviaEst("calc");
      const t = setTimeout(async () => {
        try { const r = await q(sb().rpc("ventas_comision_previa", { p_op: o.id, p_estado: prevEstado })); if (n === prevN.current) { setPrevia(r); setPreviaEst(""); } }
        catch (e) { if (n !== prevN.current) return; if (/ventas_comision_previa|schema cache|function/i.test(errTxt(e))) { prevFalta.current = true; setPreviaEst("falta"); } else setPreviaEst("err:" + errTxt(e)); setPrevia(null); }
      }, 700);
      return () => clearTimeout(t);
    }, [prevClave, listo, packMal]);
    // Aviso al salir con el cálculo sin guardar (Jose 26/12/2026). «Sin guardar» = tocado por el usuario y distinto de lo que había:
    // lo que se rellena solo al abrir no cuenta
    const tocado = useRef(false), baseG = useRef("");
    const claveG = JSON.stringify([accPayload(), num(ch), moV.tar, cobraMo, num(dtoE), num(dtoP), iCcaa, iSit, num(gLiq), num(gGas), notas]);
    if (!tocado.current) baseG.current = claveG;
    const sinGuardar = listo && !!(l && l.aplica) && !l.precio_fijado && claveG !== baseG.current;
    const tocar = { onKeyDownCapture: () => { tocado.current = true; }, onPointerDownCapture: () => { tocado.current = true; }, onPasteCapture: () => { tocado.current = true; } };
    usePend(sinGuardar, "la determinación del precio", async () => { const r = await guardar(true); if (r) onHecho(); return !!r; });
    const sumA = (k) => r2(accC.reduce((t, c) => t + (c.ok ? c[k] || 0 : 0), 0));
    const acc = { coste: sumA("coste"), sin: sumA("precio"), margen: sumA("margen"), cMat: sumA("cMat"), cMo: sumA("cMo"), pMat: sumA("pMat"), pMo: sumA("pMo") };
    const fijo = !!(l && l.precio_fijado);
    // Total antes de descuentos (IVA incl.), descuento y total de la operación (como el script 72)
    const accCon = r2(accC.reduce((t, c) => t + (c.ok ? c.con || 0 : 0), 0));
    const baseCon = l && l.aplica ? r2(Number(l.precio_con_iva) + moV.con + accCon) : 0;
    // Script 74 (Jose 24/12/2026): primero los descuentos del proveedor (parte del cliente de cada promoción del fabricante),
    // después los del cliente (% sobre el total ya restada la promoción y luego €)
    const promCli = (l && l.aplica ? l.promociones || [] : []).filter((p) => Number(p.cliente) > 0).map((p) => ({ ...p, con: r2(Number(p.cliente) * 1.21), sin: r2(Number(p.cliente)) }));
    const pCon = r2(promCli.reduce((t, p) => t + p.con, 0)), pSin = r2(promCli.reduce((t, p) => t + p.sin, 0));
    // Jose 24/12/2026: el % se aplica después de restar la promoción
    const dPct = num(dtoP) != null ? r2((baseCon - pCon) * num(dtoP) / 100) : 0, dEur = num(dtoE) || 0;
    const dCon = r2(dPct + dEur), dSin = r2(dCon / 1.21);
    const dtoMal = num(dtoP) != null && (num(dtoP) < 0 || num(dtoP) >= 100) || dEur < 0 || dCon + pCon > baseCon;
    const totCon = r2(baseCon - pCon - dCon);
    const totSin = l && l.aplica ? r2(Number(l.precio_sin_iva) + moV.sin + acc.sin - pSin - dSin) : 0;
    // IEDMT (nuevos): sobre el total sin IVA final; reducción de autocaravana y, con familia numerosa, otro 50 %
    const esNuevoV = !!(l && l.aplica && /^nuevo/.test(String(l.modalidad || "")));
    const iTipo = (() => { const x = (iTab || []).find((t) => t.ccaa === iCcaa); return x ? Number(x.tramo4) : 0.16; })();
    const iRedT = iRed + (iSit === "familia_numerosa" ? 0.5 : 0);
    const iBase = r2(totSin * Math.max(0, 1 - iRedT));
    const iImp = iSit === "exento" ? 0 : r2(iBase * iTipo);
    // Alquiler (script 73): sin margen del vehículo; el resultado de las líneas entra en la mejora (C) de la comisión
    const esA = !!(l && l.aplica && l.modalidad === "alquiler");
    const marTot = l && l.aplica ? r2((esA ? 0 : vMar) + moV.margen + acc.margen - pSin - dSin) : 0;
    const dto = l && l.pvp_con_iva != null && num(precio) != null ? r2(Number(l.pvp_con_iva) - num(precio)) : null;
    const th = (t, al) => h("th", { style: { textAlign: al || "right", padding: "6px 6px", fontSize: "11.5px", fontWeight: 700, color: R.suave, borderBottom: "1px solid " + R.borde, whiteSpace: "nowrap" } }, t);
    const td = (v, b, al) => h("td", { style: { textAlign: al || "right", padding: "7px 6px", fontVariantNumeric: "tabular-nums", fontWeight: b ? 800 : 400, color: b ? R.tit : R.tx, whiteSpace: al ? "normal" : "nowrap" } }, v);
    const fila = (t, v, o2) => h("div", { style: { display: "flex", justifyContent: "space-between", gap: "12px", padding: "2px 0", fontWeight: o2 && o2.b ? 800 : 400, color: o2 && o2.b ? R.tit : R.tx, borderTop: o2 && o2.linea ? "1px solid " + R.borde : "none", marginTop: o2 && o2.linea ? "3px" : 0, paddingTop: o2 && o2.linea ? "5px" : "2px" } },
      h("span", null, t), h("span", { style: { fontVariantNumeric: "tabular-nums" } }, v));
    const inpP = { ...inp(T), width: "120px", padding: "3px 8px" };
    const pie = h("div", { style: { display: "flex", gap: "8px", justifyContent: "flex-end", alignItems: "center", flexWrap: "wrap" } },
      h("span", { style: { fontSize: "11.5px", color: okG ? CH.verde.fg : R.suave, marginRight: "auto" } }, okG || "«Guardar el cálculo» guarda este cálculo de trabajo (uno por oportunidad) y pone su total como precio de la oportunidad. «Pasar a oferta» crea la oferta en la pestaña Ofertas (no cambia aunque luego toques el cálculo); allí se van acumulando hasta que se acepta una. Nada se envía a BC."),
      enLinea ? null : h("button", { type: "button", onClick: onClose, style: btn(T) }, "Cancelar"),
      l && l.aplica && !fijo ? h("button", { type: "button", "data-ventas-conf-guardar": "1", disabled: ocup || dtoMal, onClick: () => guardar(), style: { ...btn(T, "p"), opacity: ocup || dtoMal ? 0.6 : 1 } }, ocup ? "Guardando…" : "Guardar el cálculo") : null,
      // Jose 24/12/2026: aquí se hace la foto fija que pasa a Ofertas (se guarda antes el cálculo)
      l && l.aplica && !fijo && enLinea ? h("button", { type: "button", "data-ventas-conf-a-oferta": "1", disabled: ocup || dtoMal, onClick: aOferta, style: { ...btn(T), opacity: ocup || dtoMal ? 0.6 : 1 } }, "Pasar a oferta") : null);
    // Ventana casi a pantalla completa y pie fijo con «Guardar» (Jose 24/12/2026)
    const cuerpo = (
      h("div", { "data-ventas-conf-oferta": o.id, style: { display: "flex", flexDirection: "column", gap: "14px", paddingBottom: enLinea ? 0 : "16px", fontSize: "13px" } },
        err ? h(Aviso, { T, tipo: "error" }, err) : null,
        aviso ? h("div", { "data-ventas-conf-aviso": "1", ref: (el) => { if (el && !el._v) { el._v = 1; try { el.scrollIntoView({ block: "center" }); } catch (e) {} } } }, h(Aviso, { T, tipo: "ok" }, aviso)) : null,
        vehCambiado ? h(Aviso, { T }, "Has cambiado de vehículo: el cálculo era del " + conf.vehiculo_bc_no + " y ahora es del " + veh + ". Arriba ya sale el precio de BC del nuevo; los accesorios, la mano de obra y los descuentos se mantienen (revísalos). Pulsa «Guardar el cálculo» para quedártelo.") : null,
        !veh ? h(Aviso, { T }, "Elige antes el vehículo de la oportunidad (pestaña «Elección de vehículo»).")
        : l === null ? h("div", { style: { color: R.suave } }, "Calculando…")
        : l === false ? null
        : !l.aplica ? h(Aviso, { T }, l.motivo)
        : h(React.Fragment, null,
          // Líneas de la oferta, como en BC
          h("div", { style: { overflowX: "auto", border: "1px solid " + R.borde, borderRadius: "10px" } },
            h("table", { "data-ventas-conf-lineas": "1", style: { width: "100%", borderCollapse: "collapse", fontSize: "12.5px" } },
              h("thead", null, h("tr", null, th("Nº", "left"), th("Descripción", "left"), th("Coste"), th("Promociones"), th("Intereses"), th("Coste soportado"), th("PVP IVA incl."), th("Descuento"), th("Precio IVA incl."), th("Precio sin IVA"), th("Margen"), th("%"))),
              h("tbody", null, h("tr", null,
                td(h("span", { style: { whiteSpace: "nowrap" } }, l.vehiculo), false, "left"), td((l.descripcion || "—") + (esA ? " · precio del mes" + (l.mes ? " " + mesCorto(l.mes) : "") : ""), false, "left"),
                td(eur2(l.coste_unitario)), td(Number(l.promo_fabricante) ? "− " + eur2(l.promo_fabricante) : "—"), td(Number(l.intereses) ? eur2(l.intereses) : "—"),
                td(eur2(vSop), true),
                td(eur2(l.pvp_con_iva)), td(Number(l.descuento_con_iva) ? eur2(l.descuento_con_iva) : "—"), td(eur2(l.precio_con_iva), true), td(eur2(l.precio_sin_iva)),
                td(h("span", { style: { color: vMar < 0 ? CH.rojo.fg : R.tit } }, eur2(vMar)), true), td(pct(vMar != null && Number(l.precio_sin_iva) > 0 ? vMar / Number(l.precio_sin_iva) : null))),
                ...filaTextos(txtAll[l.vehiculo], 12, "tv"),
                // Mano de obra taller (MOTALLER): cantidad = horas
                moV.hs > 0 ? h("tr", { "data-ventas-conf-mo": "1" },
                  td(h("span", { style: { whiteSpace: "nowrap" } }, "MOTALLER"), false, "left"), td("Mano de obra taller · " + numES(moV.hs, 2) + " h × " + eur2(moV.ch) + " de coste" + (cobraMo ? " · " + eur2(moV.tar) + "/h al cliente" : " · incluida, no se cobra"), false, "left"),
                  td(eur2(moV.coste)), td("—"), td("—"), td(eur2(moV.coste), true),
                  td("—"), td("—"), td(eur2(moV.con), true), td(eur2(moV.sin)),
                  td(h("span", { style: { color: moV.margen < 0 ? CH.rojo.fg : R.tit } }, eur2(moV.margen)), true), td(pct(moV.sin > 0 ? moV.margen / moV.sin : null))) : null,
                ...promCli.map((p) => h("tr", { key: "pc" + p.id, "data-ventas-conf-promo-fila": p.id },
                  td("", false, "left"), td("Promoción " + p.nombre + " (parte del cliente)", false, "left"),
                  td("—"), td("—"), td("—"), td("—"), td("—"), td("—"), td("− " + eur2(p.con), true), td("− " + eur2(p.sin)),
                  td(h("span", { style: { color: CH.rojo.fg } }, "− " + eur2(p.sin)), true), td("—"))),
                // Descuento al cliente: línea propia (va después del pack en la oferta)
                dCon ? h("tr", { "data-ventas-conf-dto-fila": "1" },
                  td("", false, "left"), td("Descuento al cliente" + (dPct ? " · " + numES(num(dtoP), 2) + " %" : "") + (dPct && dEur ? " + " : dEur ? " · " : "") + (dEur ? eur2(dEur) : ""), false, "left"),
                  td("—"), td("—"), td("—"), td("—"), td("—"), td("—"), td("− " + eur2(dCon), true), td("− " + eur2(dSin)),
                  td(h("span", { style: { color: CH.rojo.fg } }, "− " + eur2(dSin)), true), td("—")) : null))),
          h(PackBC, { ctx, empresa: l.empresa, lineas: pack, setLineas: setPack, tarifa: mo.tarifa, cHora: mo.coste, textos, onQuitarMo: () => lsSet(moQuitadoK, true) }),
          h("div", { "data-ventas-conf-textos": "1", style: { display: "flex", gap: "10px", alignItems: "center", flexWrap: "wrap", fontSize: "12px", color: R.suave, marginTop: "-6px" } },
            h("span", null, txtOcup ? "Leyendo los textos adicionales de BC…" : "Textos adicionales de BC: " + (Object.values(txtAll).reduce((t, v) => t + v.length, 0) || "ninguno") + (ens && ens.length ? ", con el equipamiento ensamblado del vehículo" : "") + " (van como comentario debajo de su producto)."),
            h("button", { type: "button", disabled: txtOcup, onClick: () => leerTextos(true), style: { ...btn(T), padding: "1px 8px", fontSize: "11.5px" } }, "Volver a leer los textos"),
            txtErr ? h("span", { style: { color: CH.rojo.fg } }, txtErr) : null, ensErr ? h("span", { style: { color: CH.rojo.fg } }, ensErr) : null),
          // Jose 24/12/2026: dos columnas, a la izquierda los descuentos (primero los del proveedor, después los del cliente)
          // y a la derecha la determinación del precio
          h("div", { style: { display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(380px, 1fr))", gap: "18px" } },
            h("div", { "data-ventas-conf-descuentos": "1", style: { display: "flex", flexDirection: "column", gap: "8px" } },
              h("div", { style: { fontWeight: 800, color: R.tit, fontSize: "14px" } }, "Descuentos"),
              // Jose 25/12/2026: en gestión de venta no hay descuentos del proveedor (si los hay, se baja el precio propietario)
              esG ? null : h("div", { style: { fontWeight: 700, color: R.tit } }, "1. Del proveedor, sobre el precio de compra"),
              esG ? null : promosEl || h(React.Fragment, null,
                (l.promociones || []).length ? (l.promociones || []).map((p) => h("div", { key: p.id, style: { fontSize: "12.5px" } }, h("b", null, p.nombre), " · se reclaman " + eurT(p.fabricante) + " · al cliente " + eurT(p.cliente)))
                  : h("div", { style: { fontSize: "12.5px", color: R.suave } }, esA ? "En alquiler no hay." : esG ? "En gestión de venta no hay." : "Ninguna aplicada.")),
              !esG && promCli.length ? h("div", { "data-ventas-conf-promo-cli": "1", style: { fontSize: "11.5px", color: R.suave } },
                "Parte para el cliente, que se aplica sola en el precio: " + promCli.map((p) => p.nombre + " " + eurT(p.sin) + " + IVA = " + eurT(p.con)).join(" · ") + ".") : null,
              esG ? h("div", { "data-ventas-conf-gestion": "1", style: { border: "1px solid " + R.borde, borderRadius: "8px", padding: "6px 8px", marginBottom: "4px" } },
                h("div", { style: { fontWeight: 700, color: R.tit } }, "Gestión de venta (sin IVA, entre particulares)"),
                h("div", { style: { display: "flex", gap: "8px", alignItems: "center", flexWrap: "wrap", marginTop: "4px" } },
                  "Precio propietario", h(NumInp, { T, "data-ventas-conf-liq": "1", disabled: fijo || liqVeh != null, value: gLiq, onChange: setGLiq, placeholder: "—", style: { ...inpP, width: "110px" } }), "€"),
                h("div", { style: { display: "flex", gap: "8px", alignItems: "center", flexWrap: "wrap", marginTop: "4px" } },
                  "Gastos directos", h(NumInp, { T, "data-ventas-conf-gas": "1", disabled: fijo, value: gGas, onChange: setGGas, placeholder: "0", style: { ...inpP, width: "110px" } }), "€"),
                num(gLiq) == null ? h("div", { style: { fontSize: "11.5px", color: CH.ambar.fg } }, "Sin precio propietario no hay margen ni comisión. Se pone en la ficha del vehículo (Stock).")
                  : liqVeh != null ? h("div", { "data-ventas-conf-liq-veh": "1", style: { fontSize: "11.5px", color: R.suave } }, "De la ficha del vehículo: se cambia en «Ver ficha» › «Editar datos».") : null) : null,
              h("div", { style: { fontWeight: 700, color: R.tit, marginTop: "6px" } }, esG ? "Al cliente, sobre el precio de venta" : "2. Al cliente, sobre el precio de venta"),
              h("div", { style: { display: "flex", gap: "8px", alignItems: "center", flexWrap: "wrap" } },
                h(NumInp, { T, "data-ventas-conf-dto-pct": "1", disabled: fijo, value: dtoP, onChange: setDtoP, placeholder: "0", style: { ...inpP, width: "70px" } }), (pCon ? "% sobre el total ya restada la promoción" : "% sobre el total antes de descuentos"),
                dPct ? h("span", { style: { color: R.suave } }, "(" + eur2(dPct) + ")") : null),
              h("div", { style: { display: "flex", gap: "8px", alignItems: "center", flexWrap: "wrap" } },
                h(NumInp, { T, "data-ventas-conf-dto": "1", disabled: fijo, value: dtoE, onChange: setDtoE, placeholder: "0", style: inpP }), "€, IVA incl. (se resta después del %)"),
              dtoMal ? h("div", { style: { fontSize: "11.5px", color: CH.rojo.fg } }, "Descuento no válido: el % va de 0 a 100 y los descuentos no pueden pasar del total.") : null,
              // Jose 24/12/2026: hasta la factura se puede volver al cálculo; en Compromiso cambia también el precio pactado
              fijo ? h("div", { style: { fontSize: "11.5px", color: CH.ambar.fg } }, "Facturada: el cálculo ya no se cambia.")
                : l.pactado ? h("div", { style: { fontSize: "11.5px", color: CH.ambar.fg } }, "En Compromiso: al guardar, el total pasa a ser también el precio pactado.") : null,
              h("div", { style: { fontWeight: 800, color: R.tit, marginTop: "6px" } }, "Notas del cálculo"),
              h(Txt, { T, rows: 2, value: notas, onChange: setNotas, placeholder: "Opcional: para ti o el jefe de ventas (no va al cliente)" }),
              // Jose 24/12/2026: la comisión, a la izquierda, sobre el precio y el margen finales (sin IVA); se recalcula al guardar
              comEl ? h("div", { "data-ventas-conf-comision": "1", style: { marginTop: "10px", borderTop: "1px solid " + R.borde, paddingTop: "8px" } },
                h("div", { style: { fontWeight: 800, color: R.tit, fontSize: "14px", marginBottom: "2px" } }, "Comisión"),
                h("div", { "data-ventas-conf-com-nota": previa ? "previa" : previaEst || "guardada", style: { fontSize: "11.5px", color: previa || previaEst === "calc" ? CH.ambar.fg : R.suave, marginBottom: "4px" } },
                  previaEst === "calc" ? "Recalculando con lo que ves en pantalla…"
                    : previa ? "Recalculada con lo que ves en pantalla, SIN GUARDAR. Pulsa «Guardar el cálculo» para que quede."
                    : previaEst === "falta" ? "Para que se recalcule al momento falta ejecutar el script 80. Mientras, pulsa «Guardar el cálculo» para recalcular la comisión."
                    : previaEst.indexOf("err:") === 0 ? "No se pudo recalcular sin guardar (" + previaEst.slice(4) + "). Pulsa «Guardar el cálculo» para recalcularla."
                    : "Sobre el margen final sin IVA de la determinación del precio. Cambia al momento al tocar líneas o descuentos."),
                React.cloneElement(comEl, { previa })) : null),
            // La cuenta, paso a paso
            h("div", { "data-ventas-conf-cuenta": "1", style: { background: R.fondo || T.bgAlt, border: "1px solid " + R.borde, borderRadius: "10px", padding: "10px 14px", alignSelf: "start" } },
              h("div", { style: { fontWeight: 800, color: R.tit, marginBottom: "4px", fontSize: "14px" } }, "Determinación del precio"),
              esA ? h(React.Fragment, null,
                fila("Precio objetivo IVA incl." + (l.precio_objetivo_origen === "calculado" ? " (aún sin fijar)" : ""), eurT(l.precio_objetivo_con_iva)),
                fila("= Precio determinado del vehículo IVA incl." + (l.mes_n != null ? " (mes " + l.mes_n + ")" : ""), eurT(l.precio_con_iva), { b: true, linea: true }),
                fila("IVA", eur2(l.iva_importe)),
                fila("Precio sin IVA (lleva el IEDMT" + (l.iedmt != null ? " de " + eur2(l.iedmt) : "") + ")", eur2(l.precio_sin_iva)),
                h("div", { style: { fontSize: "11.5px", color: R.suave } }, "En alquiler no hay margen del vehículo: el coste y el precio no son del mismo momento.")) : h(React.Fragment, null,
              esG ? fila("Precio propietario", eur2(num(gLiq))) : fila("Coste unitario en BC", eur2(l.coste_unitario)),
              esG && gIvaM != null ? fila("+ IVA de nuestro margen", eur2(gIvaM)) : null,
              esG ? fila("+ Gastos directos", eur2(num(gGas) || 0)) : null,
              Number(l.promo_fabricante) ? fila("− Promociones del fabricante", eur2(l.promo_fabricante)) : null,
              Number(l.intereses) ? fila("+ Intereses Cetelem acumulados", eur2(l.intereses)) : null,
              fila("= Coste soportado", eur2(vSop), { b: true, linea: true }),
              h("div", { style: { height: "8px" } }),
              fila(esG ? "Precio de venta (sin IVA, precio final)" : l.rebu ? "PVP de BC (REBU, precio final)" : "PVP de BC + IVA", eur2(l.pvp_con_iva)),
              fila("= Precio del vehículo IVA incl.", eurT(l.precio_con_iva), { b: true, linea: true }),
              fila(l.rebu ? "IVA del margen (REBU)" : "IVA", eur2(l.iva_importe)),
              fila("Precio sin IVA", eur2(l.precio_sin_iva)),
              h("div", { style: { height: "8px" } }),
              fila(esG ? "Margen de intermediación" : pack.length || moV.hs ? "Margen del vehículo" : "Margen (calculado)", eurT(vMar), { b: true, linea: true }),
              fila("% sobre el precio sin IVA", pct(vMar != null && Number(l.precio_sin_iva) > 0 ? vMar / Number(l.precio_sin_iva) : null))),
              moV.hs ? h(React.Fragment, null,
                h("div", { style: { height: "8px" } }),
                h("div", { style: { fontWeight: 800, color: R.tit, marginBottom: "2px" } }, "Mano de obra taller"),
                fila("Coste (" + numES(moV.hs, 2) + " h × " + eur2(moV.ch) + ")", eur2(moV.coste)),
                fila(cobraMo ? "Precio sin IVA (" + numES(moV.hs, 2) + " h × " + eur2(moV.tar) + ")" : "Precio (incluida, no se cobra)", eur2(moV.sin)),
                fila("Margen de la mano de obra", eur2(moV.margen), { b: true })) : null,
              h(React.Fragment, null,
                h("div", { style: { height: "8px" } }),
                pack.length ? h(React.Fragment, null,
                h("div", { style: { fontWeight: 800, color: R.tit, marginBottom: "2px" } }, "Accesorios y mano de obra"),
                fila("Coste del material", eur2(acc.cMat)),
                acc.cMo ? fila("+ Coste de la mano de obra", eur2(acc.cMo)) : null,
                fila("= Coste", eur2(acc.coste), { linea: true }),
                fila("Precio del material (con margen)", eur2(acc.pMat)),
                acc.pMo ? fila("+ Mano de obra repercutida al cliente", eur2(acc.pMo)) : null,
                fila("= Precio sin IVA", eur2(acc.sin), { linea: true }),
                fila("Margen de accesorios y mano de obra", eur2(acc.margen), { b: true })) : null,
                h("div", { style: { height: "8px" } }),
                fila("Total antes de descuentos IVA incl.", eur2(baseCon), { linea: true }),
                ...promCli.map((p) => fila("− Promoción " + p.nombre + " al cliente" + (Number(p.fabricante) > 0 ? " (" + numES(Number(p.cliente) / Number(p.fabricante) * 100, 0) + " %)" : ""), eur2(p.con))),
                dPct ? fila("− Descuento " + numES(num(dtoP), 2) + " %", eur2(dPct)) : null,
                dEur ? fila("− Descuento en €", eur2(dEur)) : null,
                fila("= Total de la operación IVA incl.", eurT(totCon), { b: true, linea: true }),
                fila("Total sin IVA", eur2(totSin)),
                // Jose 24/12/2026: en REBU, dos IVA: el del margen del vehículo y el normal de accesorios y mano de obra
                l.rebu ? h(React.Fragment, null,
                  fila("IVA del margen del vehículo (REBU)", eur2(l.iva_importe)),
                  fila("IVA 21 % de accesorios y mano de obra (menos descuentos)", eur2(r2(totCon - totSin - Number(l.iva_importe || 0))))) :
                fila("IVA (21 %)", eur2(r2(totCon - totSin))),
                esA ? fila("Resultado de las líneas (mano de obra + accesorios − descuento)", eurT(marTot), { b: true, linea: true })
                  : fila("Margen total" + (dCon ? " (con el descuento)" : ""), eurT(marTot), { b: true, linea: true }),
                esA ? h("div", { style: { fontSize: "11.5px", color: R.suave } }, "Suma (o resta, si es negativo) en la mejora C de la comisión: 8 % de (exceso sobre el neto objetivo + este resultado).")
                  : fila("% sobre el total sin IVA", pct(totSin > 0 ? marTot / totSin : null)),
                h("div", { style: { fontSize: "11.5px", color: R.suave, marginTop: "4px" } }, "El total, IVA incluido, es el precio de la oportunidad al guardar."),
                // Jose 24/12/2026: IEDMT de las nuevas, al final y sin IVA; no es margen ni comisión (lo liquidamos en nombre del cliente)
                esNuevoV ? h("div", { "data-ventas-conf-iedmt": "1", style: { marginTop: "10px", borderTop: "1px solid " + R.borde, paddingTop: "8px" } },
                  h("div", { style: { fontWeight: 800, color: R.tit, marginBottom: "4px" } }, "Impuesto de matriculación (IEDMT)"),
                  h("div", { style: { display: "flex", gap: "8px", flexWrap: "wrap", alignItems: "center", marginBottom: "6px" } },
                    h("select", { "data-ventas-iedmt-ccaa": "1", disabled: fijo, value: iCcaa, onChange: (e) => setICcaa(e.target.value), style: { ...inp(T), width: "auto", padding: "2px 6px" } },
                      ...((iTab && iTab.length ? iTab : [{ ccaa: iCcaa }]).map((t) => h("option", { key: t.ccaa, value: t.ccaa }, t.ccaa)))),
                    h("select", { "data-ventas-iedmt-sit": "1", disabled: fijo, value: iSit, onChange: (e) => setISit(e.target.value), style: { ...inp(T), width: "auto", padding: "2px 6px" } },
                      ...IEDMT_SIT.map(([k, t]) => h("option", { key: k, value: k }, t)))),
                  iSit === "exento" ? fila("Exento", eur2(0)) : h(React.Fragment, null,
                    fila("Total sin IVA (con accesorios y descuentos)", eur2(totSin)),
                    fila("− Reducción " + numES(iRedT * 100, 0) + " % (autocaravana" + (iSit === "familia_numerosa" ? " + familia numerosa" : "") + ")", eur2(r2(totSin - iBase))),
                    fila("= Base imponible", eur2(iBase)),
                    fila("× Tipo " + numES(iTipo * 100, 2) + " % (" + iCcaa + ", máximo de emisiones)", eur2(iImp))),
                  fila("= IEDMT", eurT(iImp), { b: true, linea: true }),
                  fila("Total a pagar por el cliente (IVA incl. + IEDMT)", eurT(r2(totCon + iImp)), { b: true }),
                  h("div", { style: { fontSize: "11.5px", color: R.suave, marginTop: "2px" } }, "No entra en el margen, la comisión ni el precio de la oportunidad: lo paga el cliente y AC-LLAR lo liquida a Hacienda en su nombre. Se guarda con «Guardar el cálculo».")) : null),
))),
));
    // En la pestaña «Determinación del precio» (Jose 24/12/2026) el cálculo va dentro de la pestaña, sin ventana
    if (enLinea) return h("div", { ...tocar, "data-ventas-conf-enlinea": "1", style: { display: "flex", flexDirection: "column", gap: "12px" } }, cuerpo,
      h("div", { "data-ventas-version": VENTAS_VER, style: { fontSize: "10.5px", color: R.suave, textAlign: "right" } }, "Versión del CRM de ventas: " + VENTAS_VER),
      l && l.aplica ? h("div", { style: { borderTop: "1px solid " + R.borde, paddingTop: "10px" } }, sinGuardar ? h("div", { "data-ventas-conf-sin-guardar": "1", style: { textAlign: "right", marginBottom: "6px" } }, h(Chip, { c: "ambar" }, "Cálculo sin guardar")) : null, pie) : null);
    return h(PanelLat, { T, titulo: "Cálculo de la oferta", sub: numOp(o.numero) + (veh ? " · " + veh : ""), ancho: 2400, alto: "97vh", pie, onClose: () => salir(onClose) }, h("div", tocar, cuerpo));
  }

  // Cálculo vivo de la oferta en «Vehículo y precio» (flujo nuevo, parte 1; Jose 24/12/2026, script 70): un solo cálculo por
  // oportunidad (el borrador más reciente). Aquí se ve el resumen y se abre la ventana del cálculo.
  function CalculoOfertaOp({ ctx, o, onHecho, enLinea, ajTick, promosEl, comEl, prov, vtTick, vtMsg }) {
    const { T } = ctx;
    const [c, setC] = useState(undefined);       // undefined = cargando; null = sin cálculo; false = sin script 62
    const [abrir, setAbrir] = useState(false);
    async function cargar() {
      try { const r = await q(sb().from("ventas_oferta_conf").select("*").eq("oportunidad_id", o.id).eq("estado", "borrador").order("updated_at", { ascending: false }).limit(1)); setC(r[0] || null); }
      catch (e) { setC(false); }
    }
    useEffect(() => { if (vtTick) setC(undefined); cargar(); }, [o.id, vtTick]);
    if (c === undefined) return h("div", { style: { color: T.inkFaint, fontSize: "12.5px" } }, "Cargando el cálculo…");
    if (c === false) return h(Aviso, { T }, "Falta ejecutar el script 62 en Supabase.");
    // Jose 24/12/2026: el cálculo se compone dentro de la pestaña (la key lo rehace al guardar el primero)
    if (enLinea) return h(ConfOferta, { key: (c ? c.id : "nuevo") + "|" + (o.vehiculo_bc_no || "") + "|" + (vtTick || 0), ctx, o, conf: c, aviso: vtTick ? vtMsg : "", enLinea: true, ajTick, promosEl, comEl, prov, onClose: () => {}, onHecho: () => { cargar(); if (onHecho) onHecho(); } });
    return h("div", { "data-ventas-calculo-op": o.id, style: { border: "1px solid " + T.border, borderRadius: "10px", padding: "10px 12px", marginTop: "6px", display: "flex", gap: "12px", alignItems: "center", flexWrap: "wrap", fontSize: "13px" } },
      abrir ? h(ConfOferta, { ctx, o, conf: c, onClose: () => setAbrir(false), onHecho: () => { cargar(); if (onHecho) onHecho(); } }) : null,
      h("b", { style: { color: T.ink } }, "Cálculo de la oferta"),
      c ? h(React.Fragment, null,
          h("span", null, eurT(c.total_con_iva) + " IVA incl."),
          h("span", { style: { color: T.inkSoft } }, "margen " + eur2(c.margen)),
          h("span", { style: { color: T.inkFaint, fontSize: "12px" } }, "guardado " + fFechaHora(c.updated_at) + " · " + corto(c.updated_by)))
        : h("span", { style: { color: T.inkFaint } }, "Todavía sin hacer: vehículo, mano de obra taller, pack y accesorios, con su margen."),
      h("button", { type: "button", "data-ventas-calculo-abrir": "1", onClick: () => setAbrir(true), style: { ...btn(T, "p"), marginLeft: "auto" } }, c ? "Abrir el cálculo" : "Hacer el cálculo"));
  }

  // Logo de AC-LLAR para el documento de la oferta (archivo «ACLLAR LOGO CON CLAIM.png» de la marca)
  const LOGO_ACLLAR = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAxAAAADaCAYAAAA2YqSyAAAACXBIWXMAABJ0AAASdAHeZh94AAABOWlDQ1BQaG90b3Nob3AgSUNDIHByb2ZpbGUAAHjarZGxSsNQFIa/G0XFoVYI4uBwJ1FQbNXBjElbiiBYq0OSrUlDldIk3NyqfQhHtw4u7j6Bk6PgoPgEvoHi1MEhSHASwW/6zs/hcOAHo2LXnYZRhkGsVbvpSNfz5ewTM0wBQCfMUrvVOgCIkzjiJwI+XxEAz5t23WnwN+bDVGlgAmx3oywEUQH6FzrVIMaAGfRTDeIOMNVJuwbiASj1cn8BSkHub0BJuZ4P4gMwe67ngzEHmEHuK4Cpo0sNUEvSkTrrnWpZtSxL2t0kiOTxKNPRIJP7cZioNFEdHXWB/D8AFvPFdtORa1XL2lvnn3E9X+b2foQAxNJjkRWEQ3X+3YWx8/tc3Bgvw+EtTE+KbPcKbjZg4brIVqtQ3oL78RfCs0/+HAmzJwAAACBjSFJNAAB6JQAAgIMAAPn/AACA6AAAUggAARVYAAA6lwAAF2/XWh+QAAAz5klEQVR42uydvXbbuNaGd741/eF06oYpVIfu3JkuXUW+AstXYLtSabtUZeUKrFxBlMql6c5dmFrFaDp1h+cK8hWEJjTNXwkgQfJ51vI6Z2ZsEtwANvYLYAMffv36JQAAAAAAAFX4P0wAAAAAAAAICAAAAAAAQEAAAAAAAAACAgAAAAAAEBAAAAAAAICAAAAAAAAABAQAAAAAAAACAgAAAAAAEBAAAAAAAICAAAAAAAAABAQAAAAAACAgAAAAAAAAAQEAAAAAAICAAAAAAACAvfmjKwX98OHD4CtrPR85IuKJiC8if4mIm/jJI1D/uxGRf1L/LhzPthHdAKCb/Pr1CyMAAEDzcXlXBqChCoj1fOSJyIUSDZ6h12wSP/8k/3k8227oJgAICAAAAAREN0TDVEQcC4oUikgkIi/qf0PEBQACAgAAEBAIiPaFw1R+rzZ0haS42ChhEdC1ABAQAACAgEBAmBUOt1Kcy9A1IiUuQom3RYVCzgUAAgIAABAQCIiDhIOvhIM/oDa3UT+7FYtwPNuGdEUABAQAACAgEBD5wsFRwuGaJvgvofr5qURFgEkAEBAAAICAGLyAUAnS36Rf25VMsVE/oYj8L/HPEasWAAgIAABAQPReQKhch0eanVZCifMtIolXL5LCQ4TTogABAQAAgIDoqHh4lPhYVmiPN8JCfl+sFykhIiIibJ8CBAQAAAACAvEAOkRHJL9XOdL/DeEBCAgAAEBAICAQD1CLm/Fsu8AMgIAAAIA+83+YAPEA2ggwAQAAAPQdViDMiYdrEXmgiQ2GaDzb/okZoElYgQAAgDZgBcKMePARD4MjwAQAAACAgIB9xIMjHNU6RF4wAQAAACAgYB9uhUvihkiACQAAAGAIkAOhEXXL9A+a1eAg/2EgqO2Jrvr5S95OFvjpdiGJ+0Xk943qocQXHIaHloccCAAAaIM/MIFWyHsYJoFFAe5UmlsBW+kIgi0WC44SBZ9FxFM/dXBSosJPPX/XdkIR+b7PPSJdv2BTs7DzNT92M55tl9iiu7bouH9djmfbzQDaVl1CiSdn/v3n8Wwb2WCfoU3oICD0dSzXgo4F7WBT/kOTW+j+I29n2PsUJHwWkUkDr9sNyNfr+SgSkZWIfOVSwr3seGtgYmCJLTptC900md8YichiAG1Lh88W+X2xaygi/4hI0OcJLgREv7jFBIPFimBPiVi3wVd6PRINjohci8iVxCsHbeBIfG/MdD0fbUTknllfAGt8hN/wK08sFBA2sxv//JSwCETku8Qr5hvMpA+SqPUxwQSDJLJolsPv+ftMBQZ3IvK3mgRwLCmWKyKP6/no7/V8hG8BGJ5/9TC5tnp7EJG/1/PRj/V8dK0mjAABYUUA4lsUeECzBBaV5aSltt/Zfruej2wTDllC4tt6PnpWK0wAMAz/6tLnjYiyBxH573o+esS+CAhbFC4Mk5eBt8NOtn216vAs3Tly2ReRH6xGAOBfQQtTiVclEBIIiFb5hAkGy8qSgNhtKRg+6VJlrecjZz0fPUo3c5YciVcj7uh2AI36jbYC+ROs34iQ+LGej64xBQKirYEdhsfGoqQsf2Dv3Us8SLzqMO14u7tVIggA8K+gJ4Z7UFtFiecQEADGCSwqS2szVR3Kg3iW/iQmThERAL33r+RBNC/Y/laXAgMCAsAYQ89/sOHdVUXOo/TvVJOpurMCAPCvoAdHRJ4REQgIAJMElgTHrrSbDGx1DpDa29rXQPuRgQ7AqP9oO4AnDwIRgYDoMREmGBzkP9jz/qLB35P42L4+8419uwC99W8EsYgIBESPecEEgyOwqCxtz1A5FjvZhwG0RVe6eaoUQBdo2796TBC0KiKYoEFAGGWFCRCNLeJThveo/AB/IO3xmmRLAPwraMcVEQ6sQECYQW1lCbDEoLCivi3If9hh4z7doc3KP9AtAbT6V1sCd/Ig2mXCJZ4ICJPcY4LBQP6DveXYDfxT6c4t0zoHOZfuCYB/Be0wQYOAMMN4tg2ErUxDIbCoLLbMTNmWBzHUnAByIQD651/Jg2gfdz0f3WEGBIQpLkUkxAy9h/wHi8uith24Db82VMIy/bNpuBxTAg0A/CsY4QIT/OYPTKCP8WwbreejS4lvvGUQ7y+BJYGyK3Zt07HlPogmnPxG4hXH72r1sayuJiLyWUQmDfiGiYgs6aYAB/lX2wJ2T/q5y+F+PNve1awbR9nDlXiVqAm/KhKvQkzHsy3+FQFhRESE6/nooxIRHhbpHeQ/2F+eicFnRyJyU3cAGc+2KxFZreejGxG5FrNbjT4jIAB6519JpP7tTyP5PZG3FJFLNUlz1UC9XeBfY9jCZKhxj2fbIyGxuo8EDCi5uG0n8apBxDH0+FBEjg6ZfVK+4U5ETsXcBZQTtjEB9M6/+lRJoW9djWfbUxG5EbOX+/ocVoGAaKJB34nIR9RqryD/we4ymRr0IxE51bX6pLY9nRJsAFiLdX3Iwm1VNsZdCzE7QSNidpUbAQH/NubNeLa9FJE/JU6yXhlu2GCWwJKBxBU7jylte9bO1AB7rpbNdfqGUMytUrLdAaB/gToCorpvNTlBg38VciCabNCRxCsRy1QAaDoQvJL2E7rDhGgKReR/Gb/zV8IOjtiZP0L+g/3lMtFugiqJ0nuykHhPrdsBOwAMBVv9K4FrDRGxno/uxUy+GUIOAdFq496I4SMe1/PRY8PiYaMEwk+JZ+rDQ2dt1UzQTlB8Uh23LUEUWNSEdA4kocaA013PR24bQsvgrOG9QT8QreejrwYGOQY4ADv860bjBAH9up5/vVvPRyYmaJz1fOSplQ4EBPSL9Xx0LSLTBl61EpHvEs/Sbgw4gCDxHlnPR/9t0ax9zX/4IiKPGp/nSfP3H4iYmXXfGFx92LE0ICCEAQ7AGv/6oLFf+w34pD5xr3l82+HKwO/9Igein+JhKmavXQ8kzuf4czzbno9n22UTM87qpmOnRdMGltSvK3pnVFaaA/62ltmdLta5wdVIRwCgdoCu8XGRSuq1VdwMgZWh53pDNywCop/iwYTajiSeKf04nm1PlWiIGv68NjtsX/MfwtSZ2l0e4EwIl6ZWnQLL2wnAUPAN9Gud/fsTVVQdA+Pbjr8QEIB4KBcO90o4XLYcRH9u8d2BRVV9YuC7fuoUej26h6Cp9v4PHgygd/5151d1TkQwMVAfExNBLgIC+iIePAPiYamEw10Lqw22Oc6+5j/8NCSQ2qgrz8Azww4LVE5sAWjXdwUG/IijxnuozgYTICAgXzw8a3Z6R2rFIbLoG50WixBYYgdX9M58BCL/nputs67bCF61tw9b2j8ANOJfdYqH5CEguscPn9pqXUAMXsQhIPojHnQET5GI3Kgch9CyT23TYfY1/yH9XWFP6gsAoG2/FSSERKTZv7K62D7O0A2AgEA8JIPHIwMnRvTBYQY9tUN6QNO5TatPeRAMcADDQKd/fSnxt7YInSGwwQQICPgtHlyN4uF+PNseWTTLnsWkxXf3Nf/hxbBQ8hoW09CS/QF6gk7/GhocR8iDqGkvTICAgDhYckTkm4ZOEYnI+Xi2vbP8e/2WixBYYgdXDOQ/7DBwOVGT9cYAAQCH+FfdAXlgeBxBQDA+ICCgtnh41uA8QhE5Hc+2qw58dpsCoq/5D1FOnkuo8R3s0wWArqDTv4bpAxjUOBLhX6Ev/IEJBikeAolXHqKOfDr3P+gfMMKC7/U0vcOn11ZDrf58wBIAvfevE/xr47gGnhkO3aisQAxPPCzVKUtRh77ba7EIQ8l/MPK9Fmw/AwDoo3911bZWKMfE7d3R0I2KgBieeLgcsFPfh8CSNuCKwfyHBGHP6g8AoMy/eqJ3nzz+lTgCAQG9EQ+LDooHkXb3efY1/yE3YVp976Yn9QcA0LR/zR03DBxUgX8tj6FcMbOLIRy6bREQwxAPl+PZ9qajZpi0+O7AIjvoXIING/xun54MAJbTRP4D/rUdpoae+7+hG5Yk6mGIh2WHZw7cFovQ1/yHsgHsp+Z69Cy82Rw01Ku83/axsfw+GQDT/vWlwn/X9T53PR+59LnCOOrK0OODodsXAWHvwPxNQ/B831XxYMCpd9ZBGEgkf2n4u31hubcvvmkiIheqTp2c34lEZCUiXw1s2QBoQgibHDd0+0JPuGk5jwcxdwfE4Mc0tjDZ6cyeNYiHpe0XxFWA/AczQqpwgFOrBVFP6hE0CYf1fPS3xBMbk5JB2ZF428Dzej565iQusByt7bPCaqtuUY1/zfZZUzG3fSns0DH4CIiBiYdDFfOyownTpgNnbUF2h4XUpqLjC3tSj3CYT3LW89Gj7L8i6ishcYc1wVJ0+tfScUP5X/yrefHwOJD4AAFBgx9NReQH4uF34CLkP5gYIIIWvt9R4hi61wefRc8s3q0SIgC2odO/VvWbOgWEp/oqPiue8PhmWDzYFh8gIAbe6O80NfiwJysPup16Z2cYWsh/MPX9Pj29czxrbntTRARYNvZ60mz+g6kA1B94Pbrr+ehBRP4W8yc3RuPZdkXvIYnahuDwQfTM8IUictoj83xu8d2DzX/YMZ5tg/V8pPO9JyKyoNd3xjc9iJmz06fr+ejneLalLUDv/GuNQwMCzd9xIvHBBV3krz3zpHwR+Uv9r9tgeZd0GwRE64pZ4n3FOgbpjYic9iWpRwmrSYtFCCwyh879uVFNYRRqDCJ9en1n+p8vItcGX3G7no9WHD0JPfOvYQ2hsVGnlTn4V5mKuWRnE3yh28SwhamdAXoicb6DjuAsEpHznp0IcC3mjl6rwtDzH0wIKUeJZrCfW8PPdxp4B8CQ/KtHVTbCkokPBESb4uFB4pUHXQHyaZ8u6VJ7UtsOLgJLbOFIO/kPpoSUjwfoRP9rop6mJH6CBW1dZxts1b9yXHIj3GMCBEQrzmo9H/0QvVsDLnsoHp5bLkaf8x9Cw79fBueV289Fg++aYm7okX8NWvavCAjD4oHVh7eQA9FMYHwt8ay6o7kxLxsO7h2Dr/AlvnLeabm6AouajtaAu+6twGqf7kb0JagxwA0vqCpr3wtMDj3wr5u624gNHVQBZgjxVQiIpoWDJ/EpSyYG5dv1fMQ+Yv2Q//D+76aayuCu5yOXWRyr8Xr6LgBb/atv4ffAbyKJd3tEmOItbGEyIxwcdbfDDzp15whsaUPSbv7Djp8WD9qgt801HdC7WB1abOuOBf6VPAj76dVWcQSE3Y5pKvFlJqwOdI/B3//QgKBimd1eHEwAA0G3fw0b/rumvgvxwKVxubCFSZ9wmEi8XcnFGp0lsKgsugPtvQaq8Wwbaj6v3KOZAUCP/Gt0wAx1YPF3DZlI4uPxA0yRDysQhwuHqTpd6RviofP0Nf8hPHD/ZqixLB7Hd1pLiAlgIOj0r3sHmcovh5Z+15D94CniAQFhSjQ46/noej0f/S0ij8Ksal8IbGlfmtvUod/FfRADQAUz0dD6Gwxu/PbEjvwHI8K9hVymPnE/nm2PyHlAQJhwPO56PnqUOMeB7Ur9os/5D4cOcLoDPZbZEdHaAyeAlvzroe2YCZr2WYrIx/Fse4cpqkMORDXh4EucFE3HJHBqAivyH3YYOK+cfmQv30Vk0tC7vmJu6Lp/1bDVJTDwfQuquZRIRFbCBXF7wwpEsXDY5Tc8E/T0nr7mP+haWQk1lok8CHtZSTPbmDZsE4Ae+NeDg3/lnyNLv6/XAmI8214iHhAQJoQD+Q3DIrCk7TliV/6DKfswyFmIyoP40sCrbrA2tOBfPbEr/8GEf3XIg6iEy70ZCAhTwsHFIoOhz/kPui6C071CQx6EvSLiTszmJwScrQ498a+6An/yINrhChMgIBAOYMMgYGNgrevbdAeUHs3Oai7FzFamSETOMS/0xL+Glj3H1Hf2lcl6PiLmQ0AgHGBv+pr/EOnaZ65WaDaWfidoRrWbSwPi4fTAO0kAbPE7oa62bODOAa9DdbIUkdMKP0tD75/SLfZjkKcwreejqcSnKiEaQIT8hzrPm2r8Xp/LeqwWEav1fHQk8SESzoGP20h8s2uIZaEl/+qJ3vwHE/5Vl8Bx1/OR25EE4X+qjAPr+WhjKNi/EpE7ekh9BrUCwYoDZAU25D+09jyf5me9iAhF5OOBwdJCRLicCfCvxZAHUeyLNmJmss9Rk8pQk0GsQLDiAAUEFpVF977V2/V8dGux7dmn242BOxKRU3ViyZVUvydiKZyxDv31N4/qYlmbv3fZszr8YkgYXfXQVgiIA4WDL/GN0R5VDTn0Nf+hC/g0v399lWPCT+ncIqaeFaiyTiSekDnJ6E+hxCctRdQs4G/4Xo0+aKW2MrmaH+2xpRYBkRQO3BwNVQgsabNGAsgu9FWcdjyASZxroJsPBgbxSJitg275GU/05j90gS7lQdThq4rvdHMhdu1IsJ5e5UCs5yNvPR89CzdHQzX6nP/QFeinAICf4bursjT03ClHug5QQKznI2c9Hz2IyA8CEqhBYFFZhpoP8IlmCAD4V767CmrSz5iIoKsMSECopclnEbmmOqEm5D/w3QCAn+krXk+/66uh517QVQYiIFSuw7OQJA37EVjSjp0Bt2FHTQIAAJjwr54ML//hXwGhxpdeofLmNgYe7XKk6wAExHo+moieC45gmJD/YA8+zREA8C98fw2+GHouqxB9FhBqRuGR6oMDCCwqy9DvQ9Dx/RFNGgDwr4P5/qUpwcWqeE8FhFqO+yasPMBhkP/Qo+/nluNMsAkA/rWX32/4OOkruk0PBYRwozToIbBIEHsDrwvyIMwQYQIYMgPPf9jRyzwIhaltTNMe22yYAkKd0XtNtcGBkP9gH9gBAPAr2KEyauU5NPR4Ys0+CQjhjF7Qw8qispxQHSKi5z6ISHehGpyFcmgCAPhX7FAbkqkREFQoNAb5D/ahww6hgXJ5DX2/1/N2DoB/bQ+vx9+2EjPbNV112id0XUCo7UsuVQYaCCxp046Q/5B01jb276bK9BdNAECrf/WElb3eCymVTL0y9HiSqfsgIAi0QBOhcjg49f4NciZm3E863BYCmhTgT0AJqj7b495UG7J0YgsBgYCAFrApqGJ/rl57bLoYhBhcXY1oUoA/gb4LKnUoiqmx/Zam030BAaAD8h/6O8CZEBBuAzN3U0ODakiTAvwJDERQfTX03AlHumbzByaAgRHYUAhD+Q9BCwLpQvTNnrvr+cjd94jd8WwbrOcjE994a6rdqHZw1dd2DtCSf/VEf/7DSkR+NvwpOme/ey2oxrPtcj0fPRiod0fiSZ4FPQsBAcOl7/kPX8az7arhgfqT6N1+48tht4uGBoSZv56P/PFsayIovxYziZ4h3R0GjAn/et/0qt56PjrR+S0G/ZgtfBEzW46uEBDvYQsTDAmbHOdJT75P94rHJ0tt8E13Mp3aGnXbkXoB6BK6/WvU0pZA3e/0e17vS0PP5UjXjguIDdUFPQqqdDvyoKXVlcAyu3w39J2OEhGeJvEwEZFvAxHLAF33r6uejFmf+lzpavurqbriHrIUXdrChICAXgRVhvIfWhFH49k21Jx34K3nI2dfMaTyICIxsy3IE5Hn9Xx0P55tFwfU/a3EW5dMsbJoq16XcSw5+tKGrZedsYWh/Ie2Jp90j1n+APrtVxGZGHju5JAcPQQEQHfpe/5Dm+Io0PxNvhw2i7QSQycbqcDkYT0fXan3fC/bU6xEgy8in9XA5hiuj+90d32C0YJynEr7kx9dskVv/Ot4to3W89FG9OWZOev5yOvzCW3j2Xal2WZJrkTkBtfYPQGB6oOuBthptOc/tJwY96J50D45UEB8NSggdrgSryJcqxWYTY6P8qTZ23AjaW+7BUAf/eum5VnnQLM/86X/hyx8FTP5ZVO1Ah3RzTqUA8GyEWgIcm3B1/y8tsVRYJN9lJhq2l+4qtzpH6fhcrB9CYZO3/yr7rFrCBfsLQw91xEz26MQEAAWE9hQiD7lP6QCdp14Gi7uuR9oO7+nq8NQ6Vn+w47QcoFlHWoSZWno8dxMjYCAAUH+Q/cGuYNE1ni2Xcrwtj0uWamFgdM7/6ryFXSOX46u0+Qsx9TN1K4lBwogIAAaILCoLCbOJw96aGMdDnpos/GsPsDQ6Vv+g83+1WoMb2XlSFcEBAwE8h+6Z+ODAwG1ChEMpI3fs/oAoH17qC3+46fm530aSHv4Yui5U90XiyIgDMKSEfRgEDAxwNkijkJLhdaN6F3+t5GNmEsaBOhKjOCK/qM7bTkSWfcYNpR4amnQ/08RENAkkXIEu58Qk5gPbG3JfzAkgq0QR2r2e2ObvdT+4b6f233OyUsAvc0vM3FQhTuEGXTlF1eGHn+FgADTrETkUkT+HM+2f45n29PEz9F4tv0gIkcqyNlgrn4OAIYGuMiyC4ECG+2ltjIte9q+L/t8KRRADXTnP4SWCXMr/WsHMLWNyVnPR1MEBJhgISIfx7Pt+Xi2XRY5ovFsG45n28V4tv0o8U2bCAl92JT/oHuACyyz9U9b7TWebS+lf/kQCyWOAKC/+WX/ChrLxyMrURMsoaHHD3oVAgFhppMfjWfbm32SGsezbaCEBCeq9G8Q0D3AvfTc1rrtdS792Ta4HM+2N3RvAGP5D7b5V93l8QfUREytQnhDzs9FQOgXD6c6thSMZ9s7FfBEmHX/+iD/oTkMnFeu1W7j2TYaz7ZH0v3tTJdqRQUAzAXDgWXfqLs87lBOElIrtaZigcEe6YqA0BusHukMWMez7UqJCOj+AKB7gNtYuvddd5k8A4PJpXQzsTqSeIJiSdcGeEPf8x92CcHW+1eLMeU3p+v5yEFAwN7BnMS5CyacRiD9P0XGFOQ/dN/mJ4b61ULiwwvCjrTllcQ5VQHdGuAd/kD8q25/dTKgNvLF4LOvERCwL5cmZytUsEPg0O1BQPcA9zIQm/sG+1WotjTZfFfERuJVB45qBcig5/c/mPb7/lDaicpJNRUTDHIbEwLicFYNzQqy57ke5D+046R1l8tZz0ee4TIvRGR3cMHGlvYr8cQEqw4ADQfBFvc53eXyBrb95quh57pDPNIVAXE4X5p4iVLPS8zdyQBb9wC32eeEr4aDX6sDhIz+FY1n2zt1Atq5mLt8qIhI9fEjlU9FfwcoZyjbQ3dxQNQ1/2qR/ZZibpJocKsQf3So4oP1fGRbsTYNz1R8F65Pr4pNW3w2ovdY3o3ltr8Xvcl5YZOFV4cXrERE1vPRRAUovphJOAxUW11xIVw/g74W+vvQbPEiIv8MqC3diN4tW1HLtglasJ8ncDAffv361Y2Cfvgg6/nItsIumj6LfT0f/VdEHJpuKX+yZxwM9D9PDd6eiPwnZyByCwKd3YBp+yoSAADUoCvxtC7+6Fh5N6I/WeoQ2pjlDmVYF8DsZSPEA5ggcavpCmsAAMBQ6VoOxIbyWHv6jk0EmAAAAAAAAWFd8MyeZdoJAAAAAALCbgjYoQoBJgAAAABAQBAYQiWRSf4DAAAAAAJCROKz2sWiuxAMXRAGiEwAAAAABIRGvlpUFreFd57QbAsh/wEAAAAAAfEbdXHbypLitBHMezTbQgJMAAAAAICASHMp+q9z34dJky9Tt+I6NNtcyH8AAAAAQEC8RwWJpxaICEcF9U1xQZMtJMAEAAAAAAiIPBERKhERtlyUqyZesp6PXGl4xaODkP8AAAAAgIAoFhHj2fZIRG6kvVuq/fV8dN3Aex5prqUEmAAAAADALB9+/frVjYJ++FD6O2o70WcR8aXZE5IiETk1dTO1EigPNNdCdmISAAAAoFG6Ek8jIMqDbkfiE4vclJj4JNmJyJ4clqAcKhERaRYPUzl89SEUO5LOTfJ9PNsucGEAAACAgEBA7CUg9gzWXRGZSpzXsI+YCEXkfDzbbiwQD4HEd2asOJkIAAAAAAGBgDArJBwVuE/2+PNIRC7Hs+3qwPffish1G+8HAAAAAAQEAmK/QP5R4hWJfViJyE3d1Qi16nAr++VwRGIwFwMAAAAAEBAICLMiQiTe1vRVRIKswD6Rq/FZ4hUP94B3HSEeAAAAABAQCIgWBYQK8n+oIF8HG/l95Kwn+m6WviGJGAAAAAABYZo/qPJKnIvID03Bviv6j5hdIR4AAAAAoAlYgajIej7ylIiwjVAMHB8LMHSO/TNP3t6/Er4GTzdYBgAA0rACAZmMZ9twPR9dil03QiMeAMzhSHwpJQC8F9dOSlwzDgEMiP/DBLVExFJELsWOS9kQDwAA0AYPIvKc+PEwCQACAspFxGnLIgLxAAAAAAAIiA6JiFBEPkp823PTLMaz7RHiAQAAAADagByI/UVEJCKn6uK3B9F3HGseG4lvmA6wPoB5XoOnQEQ+YAkAAIC3sAJxuJBYSrwacS9mtjXthMNHxAMAAAAAtA0rEHpERCQid+v5aCHxbdJXcnhSWSAiX5VAAQAAAABAQPRUSCxFZLmej1wlJk6UmHBL/jxUPy8iEoxn2w0WBQAAAAAExHDExEZEFupHRESUqEgLiQ1iAQAAAAAQEJAnKhAL0CjH/pkvby9EiyS++Ck44Jmeeqaj8Znpcm7UM0PN3x4c8swK73TUO73UtwSvwdNGw/NdiVc3d7YP1bOjPZ7jy9tJjWDfOsywdajqb9Owrfeyh0lba+hfB9WNxX7JS/mQvfpmTls+qK6aqIOUDQqf3YYv0+j7Qp3lVHUzSfyr1b7PL2g7Rn1XH/jQlau3P3zgMBTozcA5EZFvSQf7Gjx9rPi3U3l7G3rwGjydFrznQfK3z0Ui8uU1eLqrWfaiZ25E5OY1eFrVeOadxHlDToPPDNQzw5IB+7mKrROD562IXBcULRCRy6KB6dg/e04FCqevwVOgnv8gItOcurx5DZ6WFQfMh9QAvHe7qGDrpYjc6xyMK9p6qWwStWXrPQPKx7I+KyKLssBY1ctt4l/dF9VpRnuX1+DpQ86zqpD5Pp0+RLXlRym+MX6hyhK1UAd57SvrHXn2mirbF9nry2vwtMgpw2OqHS9eg6ebirb4lvITeWV0VF8s8gOhqtegwnt/5bRDT7UdP8cO51WFhGo7tzl9/F9hospcyXd1JZ7WBacwATRP2oG6yplV4STDKecNGt+kOPfGEZHbY//shxoAqoiXsme6IvJNvb80CDz2z34oJ+7oeGbi28ue6YvID/VNugLa55KANvleb4/A8u+Cwc4Rkcey71Hv/VEgHpLt4llT/U33+WYNtp6KyHOVtm3C1nt811R9V2mf3ee7LJk8eazhQ6q2Zb/ktddV7dVEHVR8R9JejxXs9VDgH18yfFBVvJKxK9kfy/yAp2z2sGfbuSupb1c9v4pdd22nrA9PdI4TCAgAOAg1axWWOOqqDv0lx9HWcXievF3VyHK4k7LfSQdv6m+K+Cb1TiubHvtn1xUGmTrf/qgpsK3zLY4KkKoGHxdqgK7y+w95z1X//ptUv7PGLxFtjwa/WZetPUnNqjdh6z2Co7r9q+532SAeJnv0zYmmtuzJ21XfvMC+bh18q2kGr+o7VKBdx17TnOA8HfR7FcWUmxYuOasHzzX9+HWFsSFvUqiKn7mt8F3PNdqOo/q6K4CAALCAtCM+qeBEHSmZEUosyyYJJV7a/aCWgs/l/Z0lEzXzmhssZTzzKPHM0wxR9FgQzE7l/UxSsHumiPwpIjcZ5bwteGbWt69E5GOinJcZz3w4pCIz9iaLxPfC/Jn4lvR7XSmfQf83MEj8/+Xue9RzlxmDXd7gfC3vZzLT5bzPCEr8nG9Ov2eZeNbHjGfV+eY6tl6kbJK2taeEZZO2rvNNTkZQGUm81a2of3kNzowGqj53P5uMur9P/QQl3xikfMhRxjc+VGzLaXt9lMQBJglBXCRIHvaoA79mHaTfsVHlTNvLz+grocRboIp82XU60FXbbzZ7TFj5JWPWbsLGy/O5OT5lH587TdRJ0mdltZlpiUB6zBAP9ynftaorTIYISdQA7fCSGiD8PRx6mLEH9zZn0IkSA8rq2D/bZMzCXOQMEtPUYL3JeGZw7J+dSrws7KYCrGXGt7wL9F+Dp/PE8yIRWahyfssI2rKeeVX0TPXc5bF/Fqa+3T/2z7wDkvzS3/Jmn7D6lmXC5snyVg1sd8HMKvXcSxVsJOvnU84z0va5TO7jV8+7O/bPotQAf5vRLi7SwcVr8HSZClru1DcnA8erY/9scUASctrWb/ZzW2TrOlyn+mGk+ldY0r929bA07azUzHMywD1JleNryd72SeobN2pSI+lDwoxvdI/9s2mynargMN2Wz5PvV+3v5tg/k5SfvcoIDg+tg8971EGk/MSiYjvP8uM7X/Yjo5/fZAT/09RYEpSU8VPGmFXmU5YpP5DnU9xj/2xSJ68tMRG2SbWZywwbeDljmZcxjqb94EZEzjPyP6bH/tmN6QMUugQrEADtEOwxI+QVPUMNrNPU72Q6PDUwLiuW4XNGgJz1zChjtukiw4lPJGP2MCdwWWXMMJ0UBCnpWSWp+O0X+1Ri4gSP5LcsCoKw5Lc4NZbyTwsG21VZPar3OCnxucwp50Lezlj6Gcv36X/+kvOsZaqdOlJvD3aZre8LbL1qw9Z7cJHRZ8OK/cuXbnBxgA/5nPHN6bacFwzfy9tZej9nK8rVAXUwqWmLnThZVGznkhZbe/jxl4o+tKhtBRkTS2lReFPRp9TtOzsBtcmxQdVnZ00y5Ym/mwpjMAICAJolKw+iZAtRltN/KRnIyo4c/F7ROfol4qcowPIrfMeyZFbne0nwuptZSv77TcmKwndNgZifYfOib/laEhxlsSj5lv9VeMZJSTn2qcd0UJTHl8TvrEp+t46tVzXbTVO2riOKstrtssbEg3QkmdovaV9F3+iX1OPXEj9b+DxVB84hdVCTm5I2Nslo55sD/XhQpz9nbZfNGEvSPuVLSX9c7SFiCgVnSrxIaqKiSju8L2g7G8nYskb0goAAsIFaTr1CIO+WDCz7BjjpwXVzoDDyagazmwpFTT8zLBFwQUXxVEZ6mf9nye+He7xXR9Dq1QyCftYc7D8X2Hol8ezhn6/B0/kB5+h3xdamAmvJ6XueWExG/w+LgsGMPftO6qCDWn09o5180l0HFSZ/khMMy5rtvMyPR2XBc1YeRMnhEVVsXMtuB/atSEM7dKXeJJOW9/YZciAA2iOdB3FyyCCs9t3fJfZpBxrK6O4RzH+R9zkTyXKeJma4quQebPYo588Kf3NvIDAv+5Z9glrtgeoeNi9rB9fH/tnXvOdqunyrrkgM1R54awNttbVjofqs09OAxd0jKNuk/s5N1HfdPrcsarsZdbAxaIv7Cm3i8tg/u1HfqcuP7yYNpimfEFYUtkFGOT8mgnLP9kvXVPk+JCbFXEIQBARAVwlKnHZR8BMUOMqqA463x++UDhJVLthKbC0oLGvOyVNZnNQ1fp0L9HQFR6/BU5QKauXYP3MsTMzblLTNr/I+3+b52D87NXgz7j6BaNrWnk0399bts7ru0mhZQLxU+Jsoww+tsrZrlfWdXUJ/l+ogZ+vVIX58Z/dpymcuKvrTlwLbbir68b8s6WthxXp2pfpRrwgIAGjUkUXqtBi3QoBTyaFXcIpTibeb+Hs6x39M2yWRDP5Z9t9zGjRUjQcHtZJzYohGe6ZtGFZom5u00EkHW8f+2Ure7td2JL506abgdBlttq4YCASpNtS5gEAlf3+W9ycZdYX/7PE3PyU7Odkbeh0o/5gsz74+0a8hSoI9yumq8l1IR5KPlTi8UOV2iVIQEAA2E0i1ZeW9HboacK4lPoGi7uD3n6YMkbjHYdphUVglqA1bHlCdGvciFHGpBtn0tzwc+2efpTxZ9ND2UuUbOhkEJPrsRQ8CGR1t/T8FfWkQdZDwj3uJGDUpsEl8i3Psn7nprUcZeW9hnRVSNWFx0SU/ribWLoQkaQQEQIcoXVbOSP6q7NBVkLWPcNA5+FcZqOveutrlQDFq+f27QORQsRSpc/GzbqL1JV6NuJf4ZCMT39zLi53Ubeu3wvaJKn4o6nsdJISMjvYeyPsJq2VG303/TVWB8yAaLlds0La+KrNHF6sPpzABtEtQYaCs7dCP/TPv2D/7UTAIriR//2uTDnwiIn/niIdIft9w2ycB0Rteg6foNXg6KqijW4lzIxigKwSKx/7ZswponBxfcYmlhlMHqt/8KBAPK6l3GESV+yCqXCCXLudUlXNS4MdXltX1g2RPfoj8viE8pFcgIABsDcA28jZh1c246KiWQ1eDTpZjjJRT/KhuaP7e5rerQedbxkAdqUHxo7rVNKClWN+O70TkSPK33z3XOOpyiIGrp4R0lo2Wqi+cVjmgAPpRB8o/Pkt2ntV9wo/X8Y9BRt9M45f8TbqcdxLfNu9kBOGXCT/+05J6dtQt09c59jl/DZ4+qhvuI3pGPmxhAmifQIqXldMOPawgHtLOfCXxnvSNJU58qgadNPtueYmELR+V29tr8HRqQESEInKUs/3DUSLiSFdexGvw9KEngauT02cDMZxHAv/WgVtQB5dN+00ltrP840qVJ9qzz6TzILzkKXB1t8sm+vo7P67plDsTPMr7lZJI2XVFb0BAAHSJrDyIZSK48BL/LfciN/W7WTP6lwfMmmkfONUg9ZjhwA+5ZCwUEuCs4DV4WqgTmr7J+xnOb0pERFjqt00y+uxCzYCCIT+UEVQ6NgTBCT8uGv14WhQlxxtffm8v8jJ+N6+cnsRbvdJ+/NRW0asEzyRj7DjFJ9WHLUwA7ZN20l7O/y906BIvybqaBx0Tx7Y+5gw6QdcrsuJe/94LHSVyT+X9apkrHT5ly0B7mWa0h5ueiQcdwf8/pvpSQR3ctWSv6wwxc65x61RRHkSd48K7Jh4ceb9agnhAQAB0PthKDrJe4sIkv4ZDv0j988LAft2DjnVVqw9Zg7XuQcdrqPrSA4/TUoBVRNiGgFGD8mnG913osHVGrlAX+ZyeIDB0h0ab7DMJ8VeDfeXCsjq4Sv3zveatNWGBr0z7zSDHj3sZfuTc8u1205R/jhAPh8EWJgA7CCR7WfmkhkNPB1RfNJRrUzcwV0l1yXJ/TQiZ9KCz0SRyQql5Ydixf/aYstk+QiY8NCA3vb866/brBsVxpI5yfdQg7tK2dhsQX6aZpIPFHvq2dID2qcLfuFl+qOyCwwLfmJwtD1MrPL4tdaByH9K+a6G5T4bH/lmUeI+fY4ui/Ie0zcIOrCCnx9Il4gEBAdAH0nkQnhIQXirYzguYnAyHriO42pS8J89R+zkDsltFEO1Bepbzrwp/My351n3s40vxvmE/IyhugjDZlrIukMoRWJNEGe93QYIKyjxV1/clz1qlBIQkEzcPsLVbISCbqncHGWK2VbK2u/VhG19O26vrQ9yCut8k//uxf+aX2M1P+aNNQX9suw7e+UdDQW6QFK85J6QV2SHtX793oB26HSyz1bCFCcAO0s76JONG0DoDm5ZBJ2MwTW6vKhqwqwbJunIs0u/wSoK3dBk3ew7UP2sKF69FAVFUR3n16KQDMHUE4g8VmE+lJKchy66abF1lJvskFUS6FvV5p+H3/dXSd9Zqe8q/uAV+KKwpJE9K2pHNQa4pXkpEVtbvVPavltLFMiMgAKA0UN/I21m2ug59H2dZ1aGmRcSkYPBPB5Nlt2af6CinCjCilNApGow/l3yj6LZNzve+NNTEXkq+P0tgJe0XJYK49MzdVZGoVJcFmhDZkwqBaLo9rizq9lFGmd2SbzokCHJLbPVgyLdF6aC/pE1MSur9e9W2rL7LL3helPM3puqgjM0egsLT0Jc+ZQjyoIY/qSLmP7Xc34I6dssSsoCAALCVtIO7quHQ0wOPkxHMpwP9qgFDesAuSoJNl/lrSTn9oqBJbaOpWs5VSVmKAsuvewZHYeqbcu2uAo9JSwFt+j2TvIvdcoLJVeKbl6nAy5HsM+t33Or45gxbu+pYxjweM8RsaNGkQVZZpiWi7vmAYNTPCo4T91AYESc5/euq4HcvSv42qy3nvX8qb1d63rSBnDq41lgHdUmXxy26gFG1/4c9216yD/tSPf8hS3j5JZMIjxUmV5oW7GXC8xkBgYAA6AovBYNyUf5D1gqGiMhDevA59s9ctQXlsUa50gGjf+yfPSYHDHW752MqCInk7YV4ecHjt3QAcOyf+cf+2Q+pd+RnOtC4TgeYORdGBQfue76vYvcMmzeWxKfes8ywu59jn3Q9pr/xS0YQ96YeVVvLCky/a7Z1uo6dnIDFxqNR0/3hNqvNqu/JuuisTjAq6WBT1f8POXx7x8U+PiSn3vxU21tVbMtuhUmSLw3XwaEiOa+feqpvHbJqFKQmAZyc/1al3ToSXxSpw4+b4nuG6HlMCx/Vbv4WtjyVQhI1gD0Ee/63ZID0LcOp78SFIxWWbdNBbeIkneRgNVVB4y5I8ST7IqasZy3k7SyfJyJ/q2dFSji5BcV0cwbfQF1gNkkFmLeJYMrPsdshg/7y2D+7Sti2it2zgnLT3CvbOKlyRmX2SYvX1+Dp7tg/+5z6rolqE0HBs4JDkpgzbJ1Vx1ltcWFpgvKXDKGT/J7SPlsUjKZuHRYRmartQ2FGPwtrvOslVb++Cmh3kyCfROTn7i4F1e+/yNvVqGRZKvuQnLZcxYfktb28Oriq6jcNtImHAj9e5h/rTFhNKk5mvZuwOvbPlvL+4I9kHXjSfJ5Pme+4TfcH1Q6LfBbkwAoEgD0ObjdA1Hbo6u9X8n5mbhdw+xmD4KW8X9b1cp69yHi2I7+XvtMDxbLgLPV7yZ4d9eR9omuUEeAXDZ6Xkn3qi58zOFxq2taSZcs8u2cG5Q21ryyxVGafvID/NKce854Visi5IVuXtcUbS/t8oL4nr07SbWeRMZnglkwq5D07+XdLVZ9VWebU+636mWR8611G2ffyIQVtOcuHFLa9gjpwC+ogrFEHddvEosSPp/3jZcZEUBXBo2PCqsiPJ+szq77aCNbPJfuAkSyfFcj7I3RPBBAQAJYSHODQ5TV4ulQBelTyjiMVGIZVnXri2UVEEs8aXhY8J1LByqJCkPIxK4jIS8JMPHtV8uyNaLzdVYmQ0wr1tJH48qJlG41LvfdUyo+sLS1nwtZVvmUpmi5tqmHrSAmgS8snDpY5oijdZ0+VEAqrBjVqUuGyxEbnr8HTZZ26UQH85R7fWqXfS5kPSdjtvEJbXpW1PZN1sGebqOJri/y4V7EfZX1vWKUt1PC1C1XOxZ5CR6ddw4KJj2SfuFFt9Xtduw4JtjAB2MW9ZCT01pmtVttLFhLPAp7I7xmrUOJz8JPO81Lez2iVPXupnv0p8bcbiY9HXNYYfG7UtoZdOR31n7+LyCr1zUfyfkar6NnniaTlT4m/DSXeWlEl6N0NNlVtE4rIqdqv7KeCilBEXireKHtT9VsTwXlQo5yBiHxUIuwkNSi+KNuHFdtaJCKXaotbuk1EiTax0dlJumLrOiIisf3uU6JOQhH5ntp+9SUV2EQVnh2k+lmU6GfJvz+tWeZA4m0gJykb/swLLF+Dp7x+/+/fVW0vqo5Xat/6pwPbcrIO0n4zXQdpPx1VbF9hDfvm+dqXjD51Ke9vWa7Cqbxf+akjJHe+1lXt4FOifb1k1OVpxXedZvhiLf1YtYejDN+xSZQ5yhkD9r3Dppd8+PXrF1YAAAAAAIBKsIUJAAAAAAAQEAAAAAAAgIAAAAAAAAAEBAAAAAAAICAAAAAAAAABAQAAAAAACAgAAAAAAAAEBAAAAAAAICAAAAAAAAABAQAAAAAACAgAAAAAAEBAAAAAAAAAAgIAAAAAAOAd/z8AP9JZKJl9eZwAAAAASUVORK5CYII=";
  const escH = (v) => String(v == null ? "" : v).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");

  // Líneas de la oferta tal como las ve el cliente (Jose 24/12/2026): sin margen y con cada descuento por separado
  function lineasCliente(ls) {
    const prod = (ls || []).filter((x) => x.tipo !== "texto");
    const txt = (no) => (ls || []).filter((x) => x.tipo === "texto" && x.bc_no === no).sort((a, b) => Number((a.detalle || {}).n || 0) - Number((b.detalle || {}).n || 0)).map((t) => t.descripcion || "");
    const vistos = new Set(); const out = [];
    prod.forEach((x) => {
      const cant = Number(x.cantidad) || 1, con = r2(Number(x.precio_con_iva) * cant), d = x.detalle || {};
      if (x.tipo === "descuento" && d.promocion == null && (Number(d.pct) > 0 && Number(d.eur) > 0)) {
        // el descuento al cliente se guarda junto (% y €): al cliente se le enseñan los dos
        out.push({ tipo: "descuento", desc: "Descuento " + numES(Number(d.pct) * 100, 2) + " %", cant: null, con: -r2(Number(d.dto_pct_eur)) });
        out.push({ tipo: "descuento", desc: "Descuento", cant: null, con: -r2(Number(d.eur)) });
      } else if (x.tipo === "descuento") {
        out.push({ tipo: "descuento", desc: d.promocion != null ? String(x.descripcion || "").replace(/ \(parte del cliente\)$/, "") : Number(d.pct) > 0 ? "Descuento " + numES(Number(d.pct) * 100, 2) + " %" : "Descuento", cant: null, con });
      } else if (x.tipo === "iedmt") {
        // Jose 24/12/2026: en la oferta, el tipo, la reducción, el beneficio fiscal y el importe a pagar
        const det = d.situacion === "exento" ? "Exento" : ["tipo " + numES(Number(d.tipo) * 100, 2) + " %" + (d.ccaa ? " (" + d.ccaa + ")" : ""),
          "reducción del " + numES((Number(d.reduccion) - (d.situacion === "familia_numerosa" ? 0.5 : 0)) * 100, 0) + " % por autocaravana",
          d.situacion === "familia_numerosa" ? "beneficio fiscal de familia numerosa: otro 50 %" : null,
          "base imponible " + eur2(d.base_imponible)].filter(Boolean).join(" · ");
        out.push({ tipo: "iedmt", desc: "Impuesto de matriculación (IEDMT)", detalle: det, cant: null, con, det: d });
      } else {
        const t = x.bc_no && !vistos.has(x.bc_no) ? txt(x.bc_no) : []; if (x.bc_no) vistos.add(x.bc_no);
        out.push({ tipo: x.tipo, no: x.bc_no, desc: x.descripcion || "", cant, con, regalo: !!d.regalo, textos: t });
      }
    });
    return out;
  }

  // Documento para el cliente (imprimir o guardar en PDF desde la ventana de impresión del navegador)
  // Cabecera del vehículo de la oferta (Jose 24/12/2026): los datos que tiene el CRM
  const VEH_CAMPOS = [["marca", "Marca"], ["modelo", "Modelo"], ["carroceria", "Tipo"], ["distribucion", "Distribución"], ["chasis", "Chasis y motor"],
    ["motor", "Motor"], ["bastidor", "Bastidor"], ["matricula", "Matrícula"], ["fecha_matriculacion", "1.ª matriculación"], ["kilometros", "Kilómetros"]];
  const vehCampos = (v) => VEH_CAMPOS.map(([k, t]) => [t, v && v[k] != null && String(v[k]).trim() !== ""
    ? (k === "kilometros" ? numES(v[k], 0) + " km" : k === "fecha_matriculacion" ? fFecha(v[k]) : String(v[k])) : null]).filter((x) => x[1] && !(x[0] === "Kilómetros" && x[1] === "0 km"));
  // Empresa que emite la oferta: la del vehículo en BC (Jose 24/12/2026; datos en Parámetros, script 77)
  const claveEmpresa = (emp) => (/costa/i.test(String(emp || "")) ? "costa_blanca" : "produccion");
  const EMPRESAS_DOC = [["produccion", "LIBERTY ROAD (AC-LLAR PRODUCCION en BC)"], ["costa_blanca", "AC-LLAR Costa Blanca"]];
  // Datos del cliente para el documento: los de BC si está vinculado y, si faltan, los de la ficha
  const datosCliente = (fi, bc) => {
    fi = fi || {}; bc = bc || {};
    const loc = [bc.cp || fi.cp, bc.ciudad || fi.localidad].filter(Boolean).join(" "), prov = bc.provincia || fi.provincia;
    return { nombre: nombreCli(fi, bc), nif: bc.nif || fi.nif, contacto: fi.persona_contacto && fi.persona_contacto !== (bc.nombre || fi.nombre) ? fi.persona_contacto : null,
      direccion: bc.direccion || null, localidad: [loc, prov && prov !== (bc.ciudad || fi.localidad) ? "(" + prov + ")" : null].filter(Boolean).join(" ") || null,
      telefono: telCli(fi, bc) || null, email: mailCli(fi, bc) || null, bc: fi.bc_no || null };
  };
  // Condiciones generales de la oferta (Jose 24/12/2026)
  function condicionesOferta({ fecha, dias, campanas, nuevo }) {
    const f0 = new Date(String(fecha || hoyISO()).slice(0, 10) + "T12:00:00"); const fin = new Date(f0); fin.setDate(fin.getDate() + (Number(dias) || 30));
    const camp = (campanas || []).filter((c) => c.hasta);
    const out = [];
    if (camp.length) {
      const hasta = camp.map((c) => c.hasta).sort()[0];
      out.push("Oferta sujeta a " + (camp.length > 1 ? "las campañas " : "la campaña ") + camp.map((c) => "«" + c.nombre + "»").join(", ") + ": es válida hasta el fin de la campaña, el " + fFecha(hasta) + ".");
    } else out.push("Oferta válida durante " + (Number(dias) || 30) + " días desde su fecha, hasta el " + fFecha(fin.toISOString().slice(0, 10)) + ".");
    out.push("La oferta se refiere a un vehículo concreto de nuestro stock. Mientras no se formalice la reserva, no podemos garantizar que siga disponible, ya que podría venderse a otro cliente.");
    if (nuevo) out.push("El Impuesto Especial sobre Determinados Medios de Transporte (impuesto de matriculación) es una estimación provisional: su importe definitivo lo confirmará su comercial antes de la firma.");
    return out;
  }
  const nomComercial = (ctx, e) => { const p = (ctx.personas || []).find((x) => x.email === e); return p && p.nombre ? p.nombre : ""; };

  function imprimirOferta({ ctx, o, of, conf, ls, num, veh: vd, separado, emp, conds }) {
    const w = window.open("", "_blank");
    if (!w) { window.alert("El navegador ha bloqueado la ventana nueva: permite las ventanas emergentes para el cockpit y vuelve a pulsar."); return; }
    const fi = o._ficha || {}, bc = o._bc || {};
    const veh = (ls || []).find((x) => x.tipo === "vehiculo"); const rebu = !!(veh && veh.detalle && veh.detalle.rebu);
    const lc = lineasCliente(ls), prods = lc.filter((x) => x.tipo !== "descuento" && x.tipo !== "iedmt"), dtos = lc.filter((x) => x.tipo === "descuento"), ied = lc.find((x) => x.tipo === "iedmt");
    const totOf = r2(prods.reduce((t, x) => t + (x.regalo ? 0 : Number(x.con) || 0), 0));
    const filas = prods.map((x) => "<tr><td>" + escH(x.desc) + (x.textos && x.textos.length ? "<div class='tx'>" + x.textos.map(escH).join("<br>") + "</div>" : "") + "</td><td class='n'>" + escH(numES(x.cant, Number.isInteger(x.cant) ? 0 : 2)) + "</td><td class='n'>" + escH(x.regalo ? "Regalo" : separado ? eur2(x.con) : "") + "</td></tr>").join("")
      + "<tr class='to'><td colspan='2'>Total oferta</td><td class='n'>" + escH(eur2(totOf)) + "</td></tr>"
      + dtos.map((x) => "<tr class='dto'><td colspan='2'>" + escH(x.desc) + "</td><td class='n'>" + escH(eur2(x.con)) + "</td></tr>").join("");
    const vc = vehCampos(vd); const com = nomComercial(ctx, o.responsable_email);
    const tot = Number(conf.total_con_iva), sin = Number(conf.total_sin_iva);
    const dc = datosCliente(fi, bc); const cli = [dc.nombre];
    const cliL = [dc.nif ? "NIF " + dc.nif : null, dc.contacto ? "Contacto: " + dc.contacto : null, dc.direccion, dc.localidad, dc.telefono ? "Tel. " + dc.telefono : null, dc.email].filter(Boolean);
    const e = emp || {}; const empL = [e.cif ? "CIF " + e.cif : null, e.domicilio, [e.cp, e.localidad].filter(Boolean).join(" ") + (e.provincia ? " (" + e.provincia + ")" : ""), e.telefono ? "Tel. " + e.telefono : null, e.email, e.web].filter((x) => x && String(x).trim());
    const html = "<!DOCTYPE html><html lang='es'><head><meta charset='utf-8'><title>" + escH("Oferta " + num + " · " + (cli[0] || "")) + "</title><style>"
      + "@page{size:A4;margin:16mm 14mm}body{font-family:Arial,Helvetica,sans-serif;color:#1E1E1E;font-size:12.5px;margin:0}"
      + ".bar{display:flex;justify-content:space-between;align-items:flex-end;border-bottom:3px solid #E98300;padding-bottom:10px;margin-bottom:18px}"
      + ".bar img{height:58px}.bar .r{text-align:right;color:#37424A}.bar .r b{font-size:20px;color:#1E1E1E;display:block}"
      + ".cli{background:#F4F5F7;border-radius:8px;padding:10px 14px;margin-bottom:16px;line-height:1.5}.cli b{font-size:14px}"
      + "table{width:100%;border-collapse:collapse}th{text-align:left;font-size:11px;color:#37424A;text-transform:uppercase;border-bottom:1px solid #C9CED4;padding:6px 8px}"
      + "td{padding:7px 8px;border-bottom:1px solid #EEF0F2;vertical-align:top}.n{text-align:right;white-space:nowrap}th.n{text-align:right}"
      + ".tx{color:#5A646C;font-size:11.5px;margin-top:3px}.dto td{color:#B25E00}.to td{font-weight:bold;border-top:1px solid #37424A}"
      + ".emp{font-size:10.5px;color:#37424A;margin-top:6px;line-height:1.45}.emp b{font-size:11.5px;color:#1E1E1E}.et{display:block;font-size:10px;color:#5A646C;text-transform:uppercase}"
      + ".cond{margin-top:18px;font-size:11px;color:#37424A;line-height:1.5}.cond ul{margin:4px 0 0 16px;padding:0}"
      + ".veh{display:grid;grid-template-columns:repeat(3,1fr);gap:4px 16px;border:1px solid #C9CED4;border-radius:8px;padding:10px 14px;margin-bottom:16px}.veh span{color:#5A646C;font-size:10.5px;display:block;text-transform:uppercase}"
      + ".tot{margin-left:auto;margin-top:12px;width:440px}.tot td{border:0;padding:4px 8px}.tot .g td{font-size:16px;font-weight:bold;border-top:2px solid #1E1E1E;padding-top:8px}"
      + ".nota{margin-top:18px;color:#37424A;font-size:11.5px;line-height:1.5}.pie{margin-top:28px;font-size:10.5px;color:#5A646C;border-top:1px solid #C9CED4;padding-top:8px}"
      + ".acc{position:fixed;top:10px;right:10px}.acc button{background:#E98300;color:#1E1E1E;border:0;border-radius:8px;padding:8px 16px;font-weight:bold;cursor:pointer}@media print{.acc{display:none}}"
      + "</style></head><body><div class='acc'><button id='imp'>Imprimir o guardar en PDF</button></div>"
      + "<div class='bar'><div><img src='" + LOGO_ACLLAR + "' alt='AC-LLAR'>" + (e.razon_social ? "<div class='emp'><b>" + escH(e.razon_social) + "</b><br>" + empL.map(escH).join(" · ") + "</div>" : "") + "</div><div class='r'><b>Oferta nº " + escH(num) + "</b>" + escH(fFecha(of.fecha)) + (o.numero ? " · Oportunidad nº " + escH(codOp(o.numero)) : "") + (com ? "<br>Comercial: " + escH(com) : "") + "</div></div>"
      + "<div class='cli'><span class='et'>Cliente</span><b>" + escH(dc.nombre || "") + "</b><br>" + cliL.map(escH).join(" · ") + "</div>"
      + (vc.length ? "<div class='veh'>" + vc.map(([t, v]) => "<div><span>" + escH(t) + "</span>" + escH(v) + "</div>").join("") + "</div>" : "")
      + "<table><thead><tr><th>Descripción</th><th class='n'>Cant.</th><th class='n'>Importe IVA incl.</th></tr></thead><tbody>" + filas + "</tbody></table>"
      + "<table class='tot'>" + (rebu ? "" : "<tr><td>Base imponible</td><td class='n'>" + escH(eur2(sin)) + "</td></tr><tr><td>IVA</td><td class='n'>" + escH(eur2(r2(tot - sin))) + "</td></tr>")
      + "<tr class='g'><td>Total IVA incluido</td><td class='n'>" + escH(eurT(tot)) + "</td></tr>"
      + (ied ? "<tr><td>" + escH(ied.desc) + "<div class='tx'>" + escH(ied.detalle || "") + "</div></td><td class='n'>" + escH(eur2(ied.con)) + "</td></tr><tr class='g'><td>Total a pagar</td><td class='n'>" + escH(eurT(r2(tot + Number(ied.con || 0)))) + "</td></tr>" : "")
      + "</table>"
      + (rebu ? "<div class='nota'>Vehículo en régimen especial de bienes usados (REBU).</div>" : "")
      + (veh && veh.detalle && veh.detalle.modalidad === "gestion" ? "<div class='nota'>Vehículo en gestión de venta por cuenta de su propietario: su precio no lleva IVA.</div>" : "")
      + (of.condiciones ? "<div class='nota'><b>Condiciones:</b> " + escH(of.condiciones).replace(/\n/g, "<br>") + "</div>" : "")
      + ((conds || []).length ? "<div class='cond'><b>Condiciones</b><ul>" + conds.map((c) => "<li>" + escH(c) + "</li>").join("") + "</ul></div>" : "")
      + "<div class='pie'>" + escH([e.razon_social || "AC-LLAR · vacaciones en autocaravana", e.registro].filter(Boolean).join(" · ")) + "</div></body></html>";
    w.document.open(); w.document.write(html); w.document.close();
    const b = w.document.getElementById("imp"); if (b) b.addEventListener("click", () => w.print());
  }

  // ---------------------------------------------------------------------------------------------------------------
  // Recibos de la señal y de las entregas a cuenta (Jose 24/12/2026; script 82): uno por cobro, en Compromiso y con la
  // oferta aceptada; nº propio; se anulan sin borrar. Pendiente de decisión: formato del nº y texto legal.
  // ---------------------------------------------------------------------------------------------------------------
  function eurLetras(v) {
    const U = ["cero", "uno", "dos", "tres", "cuatro", "cinco", "seis", "siete", "ocho", "nueve", "diez", "once", "doce", "trece", "catorce", "quince",
      "dieciséis", "diecisiete", "dieciocho", "diecinueve", "veinte", "veintiuno", "veintidós", "veintitrés", "veinticuatro", "veinticinco", "veintiséis",
      "veintisiete", "veintiocho", "veintinueve"];
    const D = ["", "", "", "treinta", "cuarenta", "cincuenta", "sesenta", "setenta", "ochenta", "noventa"];
    const C = ["", "ciento", "doscientos", "trescientos", "cuatrocientos", "quinientos", "seiscientos", "setecientos", "ochocientos", "novecientos"];
    const menos100 = (n) => n < 30 ? U[n] : D[Math.floor(n / 10)] + (n % 10 ? " y " + U[n % 10] : "");
    const menos1000 = (n) => n === 100 ? "cien" : n < 100 ? menos100(n) : C[Math.floor(n / 100)] + (n % 100 ? " " + menos100(n % 100) : "");
    const apoc = (t) => t.replace(/veintiuno$/, "veintiún").replace(/uno$/, "un");
    const ent = (n) => {
      if (n === 0) return "cero";
      const mill = Math.floor(n / 1e6), mil = Math.floor((n % 1e6) / 1000), r = n % 1000; const p = [];
      if (mill) p.push(mill === 1 ? "un millón" : apoc(ent(mill)) + " millones");
      if (mil) p.push(mil === 1 ? "mil" : apoc(menos1000(mil)) + " mil");
      if (r) p.push(menos1000(r));
      return p.join(" ");
    };
    const c = Math.round(Math.abs(Number(v) || 0) * 100), e = Math.floor(c / 100), ct = c % 100;
    const fe = apoc(ent(e));
    return fe + (e === 1 ? " euro" : e && e % 1e6 === 0 ? " de euros" : " euros") + (ct ? " con " + apoc(ent(ct)) + (ct === 1 ? " céntimo" : " céntimos") : "");
  }

  // Condiciones legales del recibo (Jose 25/12/2026: «paga de señal, efectos del incumplimiento y condiciones de
  // devolución»). PENDIENTE DE DECISIÓN de Jose y de su asesoría: tipo de arras, plazo y casos de devolución.
  const RECIBO_PLAZO_DIAS = 30;
  function condicionesRecibo(r, d) {
    const senal = Number(d.entregado_antes || 0) === 0 ? Number(r.importe || 0) : null;
    return [
      "Señal y arras. La primera cantidad entregada (" + (senal != null ? eur2(senal) + " €" : "la del recibo de la señal") + ") se entrega en concepto de señal y arras penitenciales "
        + "(artículo 1454 del Código Civil) para reservar el vehículo descrito, que deja de ofrecerse a otros clientes. Las entregas a cuenta posteriores son pagos a cuenta del precio.",
      "Formalización. La compraventa debe formalizarse, con el pago del resto del precio, en un plazo de " + RECIBO_PLAZO_DIAS + " días desde la fecha del primer recibo, salvo que se acuerde otra fecha por escrito. "
        + "Todas las cantidades entregadas se descontarán del precio en la factura de venta.",
      "Desistimiento del cliente. Si el cliente desiste de la compra o no la formaliza en el plazo por causa que no sea imputable al vendedor, perderá la señal. "
        + "Las entregas a cuenta posteriores a la señal se le devolverán en un plazo máximo de 14 días.",
      "Incumplimiento del vendedor. Si el vendedor no puede entregar el vehículo o desiste de la venta por causa imputable a él, devolverá al cliente el doble de la señal "
        + "y el resto de cantidades entregadas, en un plazo máximo de 14 días.",
      "Devolución íntegra. Se devolverán todas las cantidades entregadas, sin penalización, si la venta no puede realizarse por causa ajena a ambas partes "
        + "(por ejemplo, si el vehículo sufre un daño antes de la entrega o no puede matricularse).",
      "Las devoluciones se harán por el mismo medio de pago utilizado o por transferencia a la cuenta que indique el cliente. Este recibo justifica el pago y no es una factura."];
  }

  function imprimirRecibo({ r, o }) {
    const w = window.open("", "_blank");
    if (!w) { window.alert("El navegador ha bloqueado la ventana nueva: permite las ventanas emergentes para el cockpit y vuelve a pulsar."); return; }
    const d = r.datos || {}, dc = d.cliente || {}, e = d.empresa_doc || {}, vc = d.vehiculo || [];
    const lc = lineasCliente(d.lineas || []), prods = lc.filter((x) => x.tipo !== "descuento" && x.tipo !== "iedmt"), dtos = lc.filter((x) => x.tipo === "descuento"), ied = lc.find((x) => x.tipo === "iedmt");
    const totOf = r2(prods.reduce((t, x) => t + (x.regalo ? 0 : Number(x.con) || 0), 0));
    const veh = (d.lineas || []).find((x) => x.tipo === "vehiculo"); const rebu = !!(veh && veh.detalle && veh.detalle.rebu);
    const anul = r.estado === "anulado";
    const cliL = [dc.nif ? "NIF " + dc.nif : null, dc.contacto ? "Contacto: " + dc.contacto : null, dc.direccion, dc.localidad, dc.telefono ? "Tel. " + dc.telefono : null, dc.email].filter(Boolean);
    const empL = [e.cif ? "CIF " + e.cif : null, e.domicilio, [e.cp, e.localidad].filter(Boolean).join(" ") + (e.provincia ? " (" + e.provincia + ")" : ""), e.telefono ? "Tel. " + e.telefono : null, e.email, e.web].filter((x) => x && String(x).trim());
    const filas = prods.map((x) => "<tr><td>" + escH(x.desc) + (x.textos && x.textos.length ? "<div class='tx'>" + x.textos.map(escH).join("<br>") + "</div>" : "") + "</td><td class='n'>" + escH(numES(x.cant, Number.isInteger(x.cant) ? 0 : 2)) + "</td><td class='n'>" + (x.regalo ? "Regalo" : escH(eur2(x.con))) + "</td></tr>").join("")
      + "<tr class='to'><td colspan='2'>Total oferta</td><td class='n'>" + escH(eur2(totOf)) + "</td></tr>"
      + dtos.map((x) => "<tr class='dto'><td colspan='2'>" + escH(x.desc) + "</td><td class='n'>" + escH(eur2(x.con)) + "</td></tr>").join("")
      + "<tr class='to'><td colspan='2'>Total IVA incluido</td><td class='n'>" + escH(eur2(d.total_con_iva)) + "</td></tr>"
      + (ied ? "<tr><td colspan='2'>" + escH(ied.desc) + "<div class='tx'>" + escH(ied.detalle || "") + "</div></td><td class='n'>" + escH(eur2(ied.con)) + "</td></tr><tr class='to'><td colspan='2'>Total a pagar</td><td class='n'>" + escH(eur2(d.total_a_pagar)) + "</td></tr>" : "");
    const nomCli = dc.nombre || "el cliente";
    const html = "<!DOCTYPE html><html lang='es'><head><meta charset='utf-8'><title>" + escH("Recibo " + r.numero + " · " + nomCli) + "</title><style>"
      + "@page{size:A4;margin:16mm 14mm}body{font-family:Arial,Helvetica,sans-serif;color:#1E1E1E;font-size:12.5px;margin:0;position:relative}"
      + ".bar{display:flex;justify-content:space-between;align-items:flex-end;border-bottom:3px solid #E98300;padding-bottom:10px;margin-bottom:18px}"
      + ".bar img{height:58px}.bar .r{text-align:right;color:#37424A}.bar .r b{font-size:20px;color:#1E1E1E;display:block}"
      + ".cli{background:#F4F5F7;border-radius:8px;padding:10px 14px;margin-bottom:16px;line-height:1.5}.cli b{font-size:14px}"
      + ".rec{border:2px solid #1E1E1E;border-radius:8px;padding:12px 16px;margin-bottom:16px;line-height:1.6;font-size:13.5px}.rec .imp{font-size:22px;font-weight:bold}"
      + "table{width:100%;border-collapse:collapse}th{text-align:left;font-size:11px;color:#37424A;text-transform:uppercase;border-bottom:1px solid #C9CED4;padding:6px 8px}"
      + "td{padding:6px 8px;border-bottom:1px solid #EEF0F2;vertical-align:top}.n{text-align:right;white-space:nowrap}th.n{text-align:right}"
      + ".tx{color:#5A646C;font-size:11.5px;margin-top:3px}.dto td{color:#B25E00}.to td{font-weight:bold;border-top:1px solid #37424A}"
      + ".emp{font-size:10.5px;color:#37424A;margin-top:6px;line-height:1.45}.emp b{font-size:11.5px;color:#1E1E1E}.et{display:block;font-size:10px;color:#5A646C;text-transform:uppercase}"
      + ".veh{display:grid;grid-template-columns:repeat(3,1fr);gap:4px 16px;border:1px solid #C9CED4;border-radius:8px;padding:10px 14px;margin-bottom:16px}.veh span{color:#5A646C;font-size:10.5px;display:block;text-transform:uppercase}"
      + ".cob{margin-left:auto;margin-top:12px;width:440px}.cob td{border:0;padding:4px 8px}.cob .g td{font-size:15px;font-weight:bold;border-top:2px solid #1E1E1E}"
      + ".firma{display:flex;justify-content:space-between;margin-top:40px;font-size:11.5px;color:#37424A}.firma div{width:45%;border-top:1px solid #37424A;padding-top:6px}"
      + ".cond{margin-top:16px;font-size:10.5px;color:#37424A;line-height:1.45}.cond ol{margin:4px 0 0 16px;padding:0}.cond li{margin-bottom:3px}"
      + ".nota{margin-top:14px;color:#37424A;font-size:11.5px;line-height:1.5}.pie{margin-top:28px;font-size:10.5px;color:#5A646C;border-top:1px solid #C9CED4;padding-top:8px}"
      + ".anul{position:fixed;top:40%;left:0;right:0;text-align:center;font-size:90px;color:rgba(200,0,0,.18);transform:rotate(-20deg);font-weight:bold}"
      + ".acc{position:fixed;top:10px;right:10px}.acc button{background:#E98300;color:#1E1E1E;border:0;border-radius:8px;padding:8px 16px;font-weight:bold;cursor:pointer}@media print{.acc{display:none}}"
      + "</style></head><body><div class='acc'><button id='imp'>Imprimir o guardar en PDF</button></div>" + (anul ? "<div class='anul'>ANULADO</div>" : "")
      + "<div class='bar'><div><img src='" + LOGO_ACLLAR + "' alt='AC-LLAR'>" + (e.razon_social ? "<div class='emp'><b>" + escH(e.razon_social) + "</b><br>" + empL.map(escH).join(" · ") + "</div>" : "") + "</div>"
      + "<div class='r'><b>Recibo nº " + escH(r.numero) + "</b>" + escH(fFecha(r.fecha)) + "<br>Oportunidad nº " + escH(codOp(d.oportunidad || o.numero)) + (d.oferta_num ? " · oferta nº " + escH(d.oferta_num) : "") + (d.comercial ? "<br>Comercial: " + escH(d.comercial) : "") + "</div></div>"
      + "<div class='cli'><span class='et'>Cliente</span><b>" + escH(dc.nombre || "") + "</b><br>" + cliL.map(escH).join(" · ") + "</div>"
      + "<div class='rec'>" + escH((e.razon_social || "AC-LLAR") + " ha recibido de " + nomCli + " la cantidad de ") + "<span class='imp'>" + escH(eur2(r.importe)) + " €</span><br>"
      + "(" + escH(eurLetras(r.importe)) + "), en concepto de <b>" + escH(String(r.concepto || "").toLowerCase()) + "</b> para la compra del vehículo y los productos de la oferta nº " + escH(d.oferta_num || "") + " que se detallan abajo"
      + (r.forma_pago ? ", mediante " + escH(r.forma_pago) : "") + ".</div>"
      + (vc.length ? "<div class='veh'>" + vc.map(([t, v]) => "<div><span>" + escH(t) + "</span>" + escH(v) + "</div>").join("") + "</div>" : "")
      + "<table><thead><tr><th>Descripción</th><th class='n'>Cant.</th><th class='n'>Importe IVA incl.</th></tr></thead><tbody>" + filas + "</tbody></table>"
      + "<table class='cob'><tr><td>Entregado antes de este recibo</td><td class='n'>" + escH(eur2(d.entregado_antes)) + "</td></tr>"
      + "<tr><td>Este recibo</td><td class='n'>" + escH(eur2(r.importe)) + "</td></tr>"
      + "<tr class='g'><td>Total entregado</td><td class='n'>" + escH(eur2(d.entregado_total)) + "</td></tr>"
      + "<tr><td>Pendiente de pago</td><td class='n'>" + escH(eur2(d.pendiente)) + "</td></tr></table>"
      + (rebu ? "<div class='nota'>Vehículo en régimen especial de bienes usados (REBU).</div>" : "")
      + (veh && veh.detalle && veh.detalle.modalidad === "gestion" ? "<div class='nota'>Vehículo en gestión de venta por cuenta de su propietario: su precio no lleva IVA.</div>" : "")
      + (r.notas ? "<div class='nota'><b>Observaciones:</b> " + escH(r.notas).replace(/\n/g, "<br>") + "</div>" : "")
      + "<div class='cond'><b>Condiciones</b><ol>" + condicionesRecibo(r, d).map((c) => "<li>" + escH(c) + "</li>").join("") + "</ol></div>"
      + (anul ? "<div class='nota' style='color:#B00000'><b>Recibo anulado</b> el " + escH(fFechaHora(r.anulado_at)) + ": " + escH(r.anulado_motivo || "") + "</div>" : "")
      + "<div class='firma'><div>Recibí: " + escH(e.razon_social || "AC-LLAR") + "</div><div>El cliente: " + escH(nomCli) + "</div></div>"
      + "<div class='pie'>" + escH([e.razon_social || "AC-LLAR · vacaciones en autocaravana", e.registro].filter(Boolean).join(" · ")) + "</div></body></html>";
    w.document.open(); w.document.write(html); w.document.close();
    const b = w.document.getElementById("imp"); if (b) b.addEventListener("click", () => w.print());
  }

  function RecibosOp({ ctx, o, ofs, fi, bc, puede, enCompromiso }) {
    const { T } = ctx;
    const [ls, setLs] = useState(undefined); const [err, setErr] = useState(""); const [ok, setOk] = useState("");
    const acept = (ofs || []).filter((x) => x.estado === "aceptada");
    const ordOf = [...(ofs || [])].sort((a, b) => String(a.created_at || a.fecha || "").localeCompare(String(b.created_at || b.fecha || "")));
    const numOf = (of) => codOp(o.numero) + "-" + String(ordOf.findIndex((x) => x.id === of.id) + 1).padStart(2, "0");
    const [f, setF] = useState({ oferta: "", fecha: hoyISO(), importe: "", forma: "", notas: "" });
    const [anu, setAnu] = useState(null); const [ocup, setOcup] = useState(false);
    usePend(!!(f.importe || f.notas), "el recibo que estás haciendo");
    const num = (v) => (v === "" || v == null ? null : Number(String(v).replace(",", ".")));
    const set = (k) => (v) => setF((x) => ({ ...x, [k]: v }));
    async function cargar() {
      try { setLs(await q(sb().from("ventas_recibo").select("*").eq("oportunidad_id", o.id).order("anio").order("n"))); }
      catch (e) { setLs(/ventas_recibo|does not exist|schema cache/i.test(errTxt(e)) ? false : []); if (!/ventas_recibo|does not exist|schema cache/i.test(errTxt(e))) setErr(errTxt(e)); }
    }
    useEffect(() => { cargar(); }, [o.id]);
    const ofSel = acept.length === 1 ? acept[0] : acept.find((x) => x.id === f.oferta) || null;
    const cobrado = r2((ls || []).filter((x) => x.estado === "emitido").reduce((t, x) => t + Number(x.importe || 0), 0));
    async function emitir() {
      setErr(""); setOk("");
      const imp = num(f.importe);
      if (!ofSel) return setErr(acept.length ? "Elige la oferta aceptada." : "Primero marca como aceptada la oferta en la pestaña Ofertas.");
      if (!(imp > 0)) return setErr("Pon el importe cobrado.");
      setOcup(true);
      try {
        const conf = await q(sb().from("ventas_oferta_conf").select("vehiculo_bc_no").eq("oferta_id", ofSel.id).eq("estado", "enviada").limit(1));
        const no = (conf[0] && conf[0].vehiculo_bc_no) || ofSel.vehiculo_bc_no || o.vehiculo_bc_no;
        let vd = null;
        if (no) { const [a, b] = await Promise.all([leerSuave(sb().from("ventas_vehiculo_datos").select("*").eq("no", no).maybeSingle()), leerSuave(sb().from("ventas_producto").select("*").eq("no", no).maybeSingle())]);
          vd = { ...(b || {}) }; Object.entries(a || {}).forEach(([k, v]) => { if (v != null && String(v).trim() !== "") vd[k] = v; }); }
        const r = await q(sb().rpc("ventas_recibo_emitir", { p_op: o.id, p_oferta: ofSel.id, p_importe: imp, p_fecha: f.fecha || null, p_forma_pago: f.forma || null, p_notas: f.notas || null,
          p_datos: { cliente: datosCliente(fi, bc), vehiculo: vehCampos(vd), oferta_num: numOf(ofSel), comercial: nomComercial(ctx, o.responsable_email) || null } }));
        setF((x) => ({ ...x, importe: "", forma: "", notas: "" })); setOk("Emitido el recibo nº " + (r && r.numero) + ". Púlsalo en «Imprimir» para darlo al cliente.");
        await cargar();
      } catch (e) { setErr(errTxt(e)); }
      setOcup(false);
    }
    async function anular() {
      setErr(""); setOk(""); setOcup(true);
      try { await q(sb().rpc("ventas_recibo_anular", { p_recibo: anu.id, p_motivo: anu.motivo || "" })); setAnu(null); await cargar(); } catch (e) { setErr(errTxt(e)); }
      setOcup(false);
    }
    if (ls === false) return h(Aviso, { T }, "Recibos de la señal: falta ejecutar el script 82 en Supabase.");
    const inpP = { ...inp(T), padding: "4px 8px" };
    return h("div", { "data-ventas-recibos": o.id, style: { border: "1px solid " + T.border, borderRadius: "10px", padding: "10px 12px", marginTop: "10px", display: "flex", flexDirection: "column", gap: "8px", fontSize: "13px" } },
      h("div", { style: { display: "flex", gap: "10px", alignItems: "baseline", flexWrap: "wrap" } },
        h("b", { style: { color: T.ink, fontSize: "14px" } }, "Recibos de la señal y entregas a cuenta"),
        ls && ls.length ? h("span", { style: { color: T.inkSoft } }, "cobrado " + eur2(cobrado)) : null),
      err ? h(Aviso, { T, tipo: "error" }, err) : null, ok ? h(Aviso, { T, tipo: "ok" }, ok) : null,
      ls === undefined ? h("div", { style: { color: T.inkFaint } }, "Cargando…")
        : !ls.length ? h("div", { style: { color: T.inkFaint, fontSize: "12.5px" } }, "Ningún recibo todavía.")
        : h("table", { style: { width: "100%", borderCollapse: "collapse" } },
            h("thead", null, h("tr", null, ...["Nº", "Fecha", "Concepto", "Importe", "Estado", ""].map((t, i) => h("th", { key: i, style: { textAlign: i === 3 ? "right" : "left", fontSize: "11.5px", color: T.inkSoft, padding: "4px 6px", borderBottom: "1px solid " + T.border } }, t)))),
            h("tbody", null, ...ls.map((r) => h("tr", { key: r.id, "data-ventas-recibo": r.numero, style: { color: r.estado === "anulado" ? T.inkFaint : undefined } },
              h("td", { style: { padding: "4px 6px", fontWeight: 700 } }, r.numero),
              h("td", { style: { padding: "4px 6px" } }, fFecha(r.fecha)),
              h("td", { style: { padding: "4px 6px" } }, r.concepto + (r.forma_pago ? " · " + r.forma_pago : "")),
              h("td", { style: { padding: "4px 6px", textAlign: "right", textDecoration: r.estado === "anulado" ? "line-through" : "none" } }, eur2(r.importe)),
              h("td", { style: { padding: "4px 6px" } }, r.estado === "anulado" ? h("span", { title: (r.anulado_motivo || "") + " · " + corto(r.anulado_por || "") }, "Anulado " + fFecha(String(r.anulado_at || "").slice(0, 10))) : "Emitido"),
              h("td", { style: { padding: "4px 6px", textAlign: "right", whiteSpace: "nowrap" } },
                h("button", { type: "button", "data-ventas-recibo-imprimir": r.numero, onClick: () => imprimirRecibo({ r, o }), style: btn(T) }, "Imprimir"),
                puede && r.estado === "emitido" ? h("button", { type: "button", "data-ventas-recibo-anular": r.numero, onClick: () => setAnu({ id: r.id, numero: r.numero, motivo: "" }), style: { ...btn(T), marginLeft: "6px" } }, "Anular") : null))))),
      anu ? h("div", { "data-ventas-recibo-anulando": anu.numero, style: { display: "flex", gap: "8px", alignItems: "center", flexWrap: "wrap" } },
        "Anular el recibo nº " + anu.numero + " (no se borra). Motivo:",
        h("input", { "data-ventas-recibo-motivo": "1", value: anu.motivo, onChange: (e) => setAnu({ ...anu, motivo: e.target.value }), style: { ...inpP, flex: "1 1 220px" } }),
        h("button", { type: "button", "data-ventas-recibo-anular-ok": "1", disabled: ocup, onClick: anular, style: btn(T, "p") }, "Anular"),
        h("button", { type: "button", onClick: () => setAnu(null), style: btn(T) }, "Cancelar")) : null,
      !enCompromiso ? h("div", { style: { fontSize: "12px", color: T.inkFaint } }, "Los recibos se emiten en Compromiso.")
        : !puede ? null
        : !acept.length ? h("div", { style: { fontSize: "12.5px", color: CH.ambar.fg } }, "Para emitir un recibo, marca antes como «Aceptada» la oferta en la pestaña Ofertas.")
        : h("div", { "data-ventas-recibo-nuevo": "1", style: { display: "flex", gap: "8px", alignItems: "center", flexWrap: "wrap", borderTop: "1px dashed " + T.border, paddingTop: "8px" } },
            h("b", null, (ls || []).some((x) => x.estado === "emitido") ? "Nueva entrega a cuenta" : "Recibo de la señal"),
            acept.length > 1 ? h("select", { "data-ventas-recibo-oferta": "1", value: f.oferta, onChange: (e) => set("oferta")(e.target.value), style: inpP },
              h("option", { value: "" }, "Oferta aceptada…"), ...acept.map((x) => h("option", { key: x.id, value: x.id }, "Oferta nº " + numOf(x) + " · " + eurT(x.importe)))) : h("span", { style: { color: T.inkSoft } }, "oferta nº " + numOf(acept[0])),
            h("input", { type: "date", "data-ventas-recibo-fecha": "1", value: f.fecha, onChange: (e) => set("fecha")(e.target.value), style: inpP }),
            h(NumInp, { T, "data-ventas-recibo-importe": "1", value: f.importe, onChange: set("importe"), placeholder: "Importe €", style: { ...inpP, width: "110px" } }),
            h("input", { "data-ventas-recibo-forma": "1", value: f.forma, onChange: (e) => set("forma")(e.target.value), placeholder: "Forma de pago (transferencia, tarjeta…)", style: { ...inpP, width: "230px" } }),
            h("input", { "data-ventas-recibo-notas": "1", value: f.notas, onChange: (e) => set("notas")(e.target.value), placeholder: "Observaciones (opcional)", style: { ...inpP, flex: "1 1 200px" } }),
            h("button", { type: "button", "data-ventas-recibo-emitir": "1", disabled: ocup, onClick: emitir, style: btn(T, "p") }, ocup ? "Emitiendo…" : "Emitir recibo")));
  }

  // Ver una oferta hecha con «Pasar a oferta» (Jose 24/12/2026): tal como la ve el cliente (sin margen, cada descuento
  // por separado), para imprimir o guardar en PDF, y «Volver a la determinación del precio» para hacer otra a partir de ella
  function VerOfertaCalculo({ ctx, o, of, conf, num, onClose, onVuelta }) {
    const { T } = ctx;
    const [ls, setLs] = useState(null); const [err, setErr] = useState(""); const [ocup, setOcup] = useState(false);
    const [vd, setVd] = useState(null);
    const [separado, setSeparado] = useState(() => lsGet("oferta_importes_separados", true));
    useEffect(() => lsSet("oferta_importes_separados", separado), [separado]);
    useEffect(() => { (async () => {
      try { setLs(await q(sb().from("ventas_oferta_conf_linea").select("*").eq("conf_id", conf.id).order("orden"))); } catch (e) { setErr(errTxt(e)); }
      const no = conf.vehiculo_bc_no; if (!no) return;
      const [a, b] = await Promise.all([leerSuave(sb().from("ventas_vehiculo_datos").select("*").eq("no", no).maybeSingle()), leerSuave(sb().from("ventas_producto").select("*").eq("no", no).maybeSingle())]);
      const m = { ...(b || {}) }; Object.entries(a || {}).forEach(([k, v]) => { if (v != null && String(v).trim() !== "") m[k] = v; }); setVd(m);
    })(); }, [conf.id]);
    const [extra, setExtra] = useState({ emp: null, dias: 30, camp: [] });
    useEffect(() => { if (!ls) return; (async () => {
      const vl = ls.find((x) => x.tipo === "vehiculo"); const empBC = (vl && vl.detalle && vl.detalle.empresa) || (vd && vd.empresa) || null;
      const ids = [...new Set(ls.filter((x) => x.tipo === "descuento" && x.detalle && x.detalle.promocion != null).map((x) => x.detalle.promocion))];
      const [em, pa, pr] = await Promise.all([leerSuave(sb().from("ventas_empresa_doc").select("*").eq("empresa", claveEmpresa(empBC)).maybeSingle()),
        leerSuave(sb().from("ventas_parametro").select("valor").eq("clave", "oferta_validez_dias").maybeSingle()),
        ids.length ? leerSuave(sb().from("ventas_promocion").select("id,nombre,hasta").in("id", ids)) : Promise.resolve([])]);
      setExtra({ emp: em || null, dias: pa && Number(pa.valor) > 0 ? Number(pa.valor) : 30, camp: pr || [] });
    })(); }, [ls, vd && vd.empresa]);
    const nuevoV = /^nuevo/i.test(String((vd && vd.tipo) || ""));
    const conds = condicionesOferta({ fecha: of.fecha, dias: extra.dias, campanas: extra.camp, nuevo: nuevoV });
    const th = (t, al) => h("th", { style: { textAlign: al || "right", padding: "5px 8px", fontSize: "11.5px", color: R.suave, borderBottom: "1px solid " + R.borde, whiteSpace: "nowrap" } }, t);
    const td = (v, al, b, col) => h("td", { style: { textAlign: al || "right", padding: "4px 8px", fontVariantNumeric: "tabular-nums", fontWeight: b ? 800 : 400, whiteSpace: al === "left" ? "normal" : "nowrap", color: col || undefined } }, v);
    const veh = (ls || []).find((x) => x.tipo === "vehiculo"); const rebu = !!(veh && veh.detalle && veh.detalle.rebu);
    const tot = Number(conf.total_con_iva), sin = Number(conf.total_sin_iva);
    // Vuelve a cargar en el cálculo de trabajo el vehículo, los accesorios, los textos, la mano de obra y los descuentos
    // de esta oferta. La oferta no cambia.
    async function volver() {
      // Jose 24/12/2026: la vuelta trae también el VEHÍCULO de la oferta (p. ej. volver a una de ocasión desde una nueva)
      const vehAnt = o.vehiculo_bc_no || null, vehOp = conf.vehiculo_bc_no || vehAnt, cambiaVeh = !!(vehOp && vehAnt && vehOp !== vehAnt);
      if (!window.confirm("¿Cargar esta oferta en «Determinación del precio»? Sustituye lo que haya ahora en el cálculo de trabajo (vehículo, accesorios, mano de obra, descuentos y promociones). La oferta no cambia."
        + (cambiaVeh ? " Ojo: la oferta es del " + vehOp + " y la oportunidad tiene ahora elegido el " + vehAnt + ": el vehículo elegido pasa a ser el " + vehOp + " (el " + vehAnt + " queda descartado y vuelve a Stock)." : ""))) return;
      setErr(""); setOcup(true);
      async function ponVeh(no) {   // elige el vehículo en la oportunidad; si está comprometido, con motivo en el historial
        try { await q(sb().from("ventas_oportunidad").update({ vehiculo_bc_no: no }).eq("id", o.id)); }
        catch (e) { if (!/motivo/i.test(errTxt(e))) throw e;
          await q(sb().rpc("ventas_cambiar_vehiculo", { p_oportunidad: o.id, p_vehiculo: no, p_motivo: "Vuelta a la oferta nº " + (num || "") + " desde el CRM" })); }
      }
      let vehCambiado = false;
      try {
        if (cambiaVeh) { await ponVeh(vehOp); vehCambiado = true; }
        const bor = await q(sb().from("ventas_oferta_conf").select("id").eq("oportunidad_id", o.id).eq("estado", "borrador").order("updated_at", { ascending: false }).limit(1));
        const par = await leerSuave(sb().from("ventas_parametro").select("clave,valor").in("clave", ["mo_tarifa_hora", "mo_coste_hora"]));
        const pm = Object.fromEntries((par || []).map((x) => [x.clave, Number(x.valor)]));
        const g = await q(sb().rpc("ventas_precio_calculo_guardar", { p_op: o.id, p_conf: bor[0] ? bor[0].id : null, p_vehiculo: vehOp, p_horas: 0,
          p_coste_hora: isFinite(pm.mo_coste_hora) ? pm.mo_coste_hora : 20, p_tarifa_hora: isFinite(pm.mo_tarifa_hora) ? pm.mo_tarifa_hora : 45, p_cobra_mo: true, p_notas: conf.notas || "" }));
        const id = g && g.id;
        const acc = (ls || []).filter((x) => x.tipo === "accesorio").map((x) => { const d = x.detalle || {};
          return { bc_no: x.bc_no, descripcion: x.descripcion, cantidad: x.cantidad, coste: x.coste, horas: x.horas, pct: d.pct, regalo: !!d.regalo, tarifa_hora: d.tarifa_hora, coste_hora: d.coste_hora }; });
        await q(sb().rpc("ventas_oferta_borrador_accesorios", { p_conf: id, p_lineas: acc }));
        const tx = (ls || []).filter((x) => x.tipo === "texto").sort((a, b) => Number((a.detalle || {}).n || 0) - Number((b.detalle || {}).n || 0)).map((x) => ({ bc_no: x.bc_no, texto: x.descripcion || "" }));
        await q(sb().rpc("ventas_oferta_borrador_textos", { p_conf: id, p_lineas: tx }));
        // Jose 24/12/2026: «que traiga las de la oferta». Las promociones con parte del cliente pasan a ser las de la oferta;
        // las que solo son del fabricante (no salen en la oferta) se quedan como estén.
        const idsOf = [...new Set((ls || []).filter((x) => x.tipo === "descuento" && (x.detalle || {}).promocion != null).map((x) => String(x.detalle.promocion)))];
        const act = (await leerSuave(sb().from("ventas_oportunidad_promocion").select("*").eq("oportunidad_id", o.id))) || [];
        for (const a of act) if (Number(a.importe_cliente) > 0 && !idsOf.includes(String(a.promocion_id)))
          await q(sb().from("ventas_oportunidad_promocion").delete().eq("oportunidad_id", o.id).eq("promocion_id", a.promocion_id));
        const faltan = idsOf.filter((id) => !act.some((a) => String(a.promocion_id) === id));
        const noPromo = [];
        if (faltan.length) {
          const cat = (await leerSuave(sb().from("ventas_promocion").select("*").in("id", faltan))) || [];
          for (const id of faltan) { const p = cat.find((x) => String(x.id) === id);
            const ln = (ls || []).find((x) => x.tipo === "descuento" && String((x.detalle || {}).promocion) === id);
            if (!p) { noPromo.push(ln ? ln.descripcion : id); continue; }
            try { await q(sb().from("ventas_oportunidad_promocion").insert({ oportunidad_id: o.id, promocion_id: p.id, nombre: p.nombre, tipo: p.tipo, valor: p.valor || 0, importe_fabricante: 0, importe_cliente: 0 })); }
            catch (e) { noPromo.push(p.nombre + " (" + errTxt(e) + ")"); } }
        }
        const dc = (ls || []).find((x) => x.tipo === "descuento" && (x.detalle || {}).promocion == null) || {}; const dd = dc.detalle || {};
        await q(sb().rpc("ventas_precio_calculo_cerrar", { p_conf: id, p_dto_eur: Number(dd.eur) > 0 ? Number(dd.eur) : null, p_dto_pct: Number(dd.pct) > 0 ? Number(dd.pct) : null }));
        if (ctx.recargarStock && cambiaVeh) ctx.recargarStock().catch(() => {});
        if (onVuelta) onVuelta((cambiaVeh ? " Vehículo elegido: " + vehOp + "." : "") + (noPromo.length ? " No se ha podido recuperar: " + noPromo.join(", ") + "." : ""));
      } catch (e) {
        let t = errTxt(e);
        if (vehCambiado) { try { await ponVeh(vehAnt); t += " Se ha dejado el vehículo que había (" + vehAnt + ")."; } catch (e2) { t += " Ojo: el vehículo elegido ha quedado en " + vehOp + "."; } }
        setErr("No se ha podido volver a esta oferta: " + t);
      }
      setOcup(false);
    }
    const pie = h("div", { style: { display: "flex", gap: "8px", justifyContent: "flex-end", flexWrap: "wrap", alignItems: "center" } },
      err ? h("div", { style: { flex: "1 1 100%" } }, h(Aviso, { T, tipo: "error" }, err)) : null,
      h("button", { type: "button", "data-ventas-oferta-volver": of.id, disabled: ocup || !ls, onClick: volver, style: { ...btn(T), opacity: ocup || !ls ? 0.6 : 1 } }, ocup ? "Cargando…" : "Volver a la determinación del precio"),
      h("button", { type: "button", "data-ventas-oferta-imprimir": of.id, disabled: !ls, onClick: () => imprimirOferta({ ctx, o, of, conf, ls, num, veh: vd, separado, emp: extra.emp, conds }), style: btn(T, "p") }, "Imprimir o guardar en PDF"));
    const lc = ls ? lineasCliente(ls) : [], prods = lc.filter((x) => x.tipo !== "descuento" && x.tipo !== "iedmt"), dtos = lc.filter((x) => x.tipo === "descuento"), ied = lc.find((x) => x.tipo === "iedmt");
    const totOf = r2(prods.reduce((t, x) => t + (x.regalo ? 0 : Number(x.con) || 0), 0));
    const vc = vehCampos(vd); const com = nomComercial(ctx, o.responsable_email);
    return h(PanelLat, { T, titulo: "Oferta nº " + num + " · " + fFecha(of.fecha), sub: ["Oportunidad nº " + codOp(o.numero), com ? "comercial " + com : null, of.vehiculo_bc_no, eurT(of.importe) + " IVA incl.", "estado: " + (of.estado || "—")].filter(Boolean).join(" · "), ancho: 1000, pie, onClose },
      h("div", { "data-ventas-ver-oferta": of.id, style: { display: "flex", flexDirection: "column", gap: "10px", fontSize: "13px" } },
        err ? h(Aviso, { T, tipo: "error" }, err) : null,
        h("div", { style: { fontSize: "12px", color: R.suave } }, "Así la ve el cliente. No cambia aunque luego toques el cálculo. Para enviarla por correo, guárdala en PDF y adjúntala."),
        vc.length ? h("div", { "data-ventas-oferta-veh": "1", style: { display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(180px, 1fr))", gap: "4px 14px", border: "1px solid " + R.borde, borderRadius: "8px", padding: "8px 12px" } },
          ...vc.map(([t, v]) => h("div", { key: t }, h("div", { style: { fontSize: "10.5px", color: R.suave, textTransform: "uppercase" } }, t), v))) : null,
        h("label", { style: { display: "flex", gap: "6px", alignItems: "center", fontSize: "12.5px" } },
          h("input", { type: "checkbox", "data-ventas-oferta-separado": "1", checked: !!separado, onChange: (e) => setSeparado(e.target.checked) }),
          "Ver por separado el importe de la autocaravana y de cada accesorio (si no, solo sale el «Total oferta»; los descuentos se ven siempre)"),
        !ls ? h("div", { style: { color: R.suave } }, "Cargando…") : h("div", { style: { overflowX: "auto" } }, h("table", { style: { width: "100%", borderCollapse: "collapse" } },
          h("thead", null, h("tr", null, th("Descripción", "left"), th("Cant."), th("Importe IVA incl."))),
          h("tbody", null, ...prods.map((x, i) => h("tr", { key: "p" + i }, td(h(React.Fragment, null, x.desc, ...(x.textos || []).map((t, k) => h("div", { key: k, style: { fontSize: "12px", color: R.suave } }, t))), "left"),
                td(numES(x.cant, Number.isInteger(x.cant) ? 0 : 2)), td(x.regalo ? "Regalo" : separado ? eur2(x.con) : ""))),
            h("tr", { style: { borderTop: "1px solid " + R.borde } }, td("Total oferta", "left", true), td(""), td(eur2(totOf), null, true)),
            ...dtos.map((x, i) => h("tr", { key: "d" + i }, td(x.desc, "left", false, CH.ambar.fg), td(""), td(eur2(x.con), null, false, CH.ambar.fg))),
            rebu ? null : h("tr", { style: { borderTop: "1px solid " + R.borde } }, td("Base imponible", "left"), td(""), td(eur2(sin))),
            rebu ? null : h("tr", null, td("IVA", "left"), td(""), td(eur2(r2(tot - sin)))),
            h("tr", { style: { borderTop: "1px solid " + R.borde } }, td("Total IVA incluido", "left", true), td(""), td(eurT(tot), null, true)),
            ied ? h("tr", null, td(h(React.Fragment, null, ied.desc, h("div", { style: { fontSize: "12px", color: R.suave } }, ied.detalle)), "left"), td(""), td(eur2(ied.con))) : null,
            ied ? h("tr", { style: { borderTop: "1px solid " + R.borde } }, td("Total a pagar", "left", true), td(""), td(eurT(r2(tot + Number(ied.con || 0))), null, true)) : null))),
        rebu ? h("div", { style: { fontSize: "12px", color: R.suave } }, "Vehículo en régimen especial de bienes usados (REBU).") : null,
        veh && veh.detalle && veh.detalle.modalidad === "gestion" ? h("div", { style: { fontSize: "12px", color: R.suave } }, "Vehículo en gestión de venta por cuenta de su propietario: su precio no lleva IVA.") : null,
        of.condiciones ? h("div", { style: { fontSize: "12.5px" } }, h("b", null, "Condiciones: "), of.condiciones) : null,
        h("div", { "data-ventas-oferta-conds": "1", style: { fontSize: "12px", color: R.suave } }, h("b", null, "Condiciones generales"),
          h("ul", { style: { margin: "4px 0 0 18px", padding: 0 } }, ...conds.map((c, i) => h("li", { key: i }, c)))),
        !extra.emp || !extra.emp.razon_social ? h("div", { style: { fontSize: "12px", color: CH.ambar.fg } }, "Faltan los datos de la empresa que emite la oferta: Dirección los rellena en Parámetros › «Datos de la empresa en las ofertas».") : null));
  }

  // Datos de la empresa que emite las ofertas (Jose 24/12/2026, script 77): los rellena Dirección en Parámetros
  function EmpresasOferta({ ctx }) {
    const { T } = ctx;
    const [ls, setLs] = useState(null); const [ed, setEd] = useState({}); const [err, setErr] = useState(""); const [msg, setMsg] = useState("");
    usePend(Object.values(ed).some(Boolean), "los datos de la empresa");
    async function cargar() { try { setLs(await q(sb().from("ventas_empresa_doc").select("*"))); } catch (e) { setLs(false); } }
    useEffect(() => { cargar(); }, []);
    if (ls === false) return h("div", { style: { ...caja(T), fontSize: "12.5px", color: T.inkFaint } }, "Datos de la empresa en las ofertas: falta ejecutar el script 77.");
    if (!ls) return null;
    const CAMPOS = [["razon_social", "Razón social"], ["nombre_comercial", "Nombre comercial"], ["cif", "CIF"], ["domicilio", "Domicilio"], ["cp", "CP"], ["localidad", "Localidad"],
      ["provincia", "Provincia"], ["telefono", "Teléfono"], ["email", "Correo"], ["web", "Web"], ["registro", "Registro Mercantil"]];
    const val = (k, c) => (ed[k] && ed[k][c] != null ? ed[k][c] : ((ls.find((x) => x.empresa === k) || {})[c] || ""));
    async function guardar(k) {
      setErr(""); setMsg("");
      try { await q(sb().from("ventas_empresa_doc").upsert({ empresa: k, ...Object.fromEntries(CAMPOS.map(([c]) => [c, vacio(String(val(k, c)).trim())])), updated_at: new Date().toISOString(), updated_by: ctx.yo || null })); setEd((x) => ({ ...x, [k]: undefined })); await cargar(); setMsg("Guardado."); }
      catch (e) { setErr(errTxt(e)); }
    }
    return h("div", { "data-ventas-empresas-oferta": "1", style: { ...caja(T), display: "flex", flexDirection: "column", gap: "10px" } },
      h("div", { style: { fontSize: "15px", color: R.tit, fontWeight: 700 } }, "Datos de la empresa en las ofertas"),
      h("div", { style: { fontSize: "12px", color: T.inkFaint } }, "Salen en la cabecera y el pie de la oferta. La empresa es la del vehículo en BC. Solo los cambia Dirección."),
      err ? h(Aviso, { T, tipo: "error" }, err) : null, msg ? h(Aviso, { T, tipo: "ok" }, msg) : null,
      ...EMPRESAS_DOC.map(([k, t]) => h("div", { key: k, style: { borderTop: "1px solid " + T.border, paddingTop: "8px" } },
        h("b", null, t),
        h(Grid, { min: 200 }, ...CAMPOS.map(([c, l]) => h(Field, { T, key: c, label: l }, h(Txt, { T, disabled: !ctx.fijaObj, value: val(k, c), onChange: (v) => setEd((x) => ({ ...x, [k]: { ...(x[k] || {}), [c]: v } })) })))),
        ctx.fijaObj && ed[k] ? h("div", { style: { marginTop: "6px" } }, h("button", { type: "button", "data-ventas-empresa-guardar": k, onClick: () => guardar(k), style: btn(T, "p") }, "Guardar")) : null)));
  }

  function BloqueOfertas({ ctx, o, ofs, onHecho, irCalculo }) {
    const { T, cat } = ctx;
    const vacia = { fecha: hoyISO(), vehiculo_bc_no: o.vehiculo_bc_no || null, presupuesto_bc: "", importe: "", condiciones: "", estado: "presentada" };
    const [f, setF] = useState(null);
    usePend(!!f, "la oferta que estás registrando");
    const [err, setErr] = useState("");
    const set = (k) => (v) => setF((x) => ({ ...x, [k]: v }));
    // Ofertas y pedidos abiertos en BC (script 38; copia diaria): los del cliente vinculado y los de las autocaravanas
    // de la oportunidad (elegida y de interés), aunque estén a otro cliente («Clientes varios»; Jose 15/12/2026).
    // Primero los de su vehículo.
    const clienteBC = o._ficha && o._ficha.bc_no;
    const vehsOp = [...new Set([o.vehiculo_bc_no, ...(o._intV || [])].filter(Boolean))];
    const [docs, setDocs] = useState(null);
    const [nomCli, setNomCli] = useState({});
    const [pedOp, setPedOp] = useState([]);   // pedidos traídos de BC a esta oportunidad (script 93)
    useEffect(() => { leerSuave(sb().from("ventas_bc_pedido_op").select("empresa,numero").eq("oportunidad_id", o.id)).then((r) => setPedOp(r || [])); }, [o.id]);
    useEffect(() => { (async () => {
      const conds = [];
      if (o.numero) conds.push("oportunidad_numero.eq." + Number(o.numero));   // nº de oportunidad en «Nº documento externo» (script 39)
      if (clienteBC) conds.push("cliente_no.eq." + JSON.stringify(clienteBC));
      if (vehsOp.length) conds.push("vehiculo_bc_no.in.(" + vehsOp.map((v) => JSON.stringify(v)).join(",") + ")");
      if (!conds.length) { setDocs([]); return; }
      try {
        const r = await q(sb().from("ventas_bc_documento").select("*").eq("activo", true).or(conds.join(",")).order("fecha", { ascending: false }).limit(80));
        setDocs(r);
        const otros = [...new Set(r.map((x) => x.cliente_no).filter((c) => c && c !== clienteBC))];
        if (otros.length) { try { setNomCli(Object.fromEntries((await q(sb().from("ventas_bc_cliente_unico").select("no,nombre").in("no", otros))).map((c) => [c.no, c.nombre]))); } catch (e) { setNomCli({}); } }
      } catch (e) { setDocs([]); }
    })(); }, [clienteBC, vehsOp.join("|")]);
    // Escritura en BC (regla 4, Jose 21/12/2026): Edge Function ventas-bc-escribe, de momento contra el entorno de
    // PRUEBAS de BC. Cada envío queda en ventas_bc_envio (script 57). Puede enviar el responsable, un gestor o el admin.
    const puedeBC = !!clienteBC && (ctx.rol === "admin" || ctx.gestor || String(o.responsable_email || "").toLowerCase() === String(ctx.yo || "").toLowerCase());
    const [envios, setEnvios] = useState(null);   // null = cargando o sin script 57
    const [okBC, setOkBC] = useState("");
    const [enviando, setEnviando] = useState("");
    const [verDoc, setVerDoc] = useState(null);   // { numero, empresa, tipo }
    const [numVer, setNumVer] = useState("");
    // Borradores confeccionados en el CRM (script 62)
    const [confs, setConfs] = useState(null);     // null = sin script 62
    const [verConf, setVerConf] = useState(null); // { conf } o { conf: null } para uno nuevo
    const [verOf, setVerOf] = useState(null);     // { of, conf }: oferta hecha con «Pasar a oferta» (Jose 24/12/2026)
    // Nº de oferta (Jose 24/12/2026): nº de oportunidad - orden de la oferta en la oportunidad (la más antigua, 1)
    const ordOf = [...(ofs || [])].sort((a, b) => String(a.created_at || a.fecha || "").localeCompare(String(b.created_at || b.fecha || "")));
    const numOf = (of) => codOp(o.numero) + "-" + String(ordOf.findIndex((x) => x.id === of.id) + 1).padStart(2, "0");
    async function cargarConfs() {
      try { setConfs(await q(sb().from("ventas_oferta_conf").select("*").eq("oportunidad_id", o.id).neq("estado", "anulada").order("updated_at", { ascending: false }))); }
      catch (e) { setConfs(null); }
    }
    useEffect(() => { cargarConfs(); }, [o.id]);
    async function borrarConf(c) {
      if (!window.confirm("¿Borrar este borrador de oferta? No afecta a BC ni a la oportunidad.")) return;
      setErr("");
      try { await q(sb().from("ventas_oferta_conf").delete().eq("id", c.id)); cargarConfs(); } catch (e) { setErr(errTxt(e)); }
    }
    async function cargarEnvios() {
      try { setEnvios(await q(sb().from("ventas_bc_envio").select("id,accion,entorno,empresa,documento_tipo,documento_no,ok,error,created_by,created_at,peticion").eq("oportunidad_id", o.id).order("created_at", { ascending: false }).limit(30))); }
      catch (e) { setEnvios(null); }
    }
    useEffect(() => { cargarEnvios(); }, [o.id]);
    async function enviarBC(cuerpo) {
      const { data, error } = await sb().functions.invoke("ventas-bc-escribe", { body: cuerpo });
      if (error) throw new Error(/404|not found|Failed to send/i.test(String(error.message)) ? "Falta desplegar la función «ventas-bc-escribe» en Supabase (Edge Functions)." : errTxt(error));
      if (!data || !data.ok) throw new Error((data && data.error) || "BC no contestó");
      return data;
    }
    // Crea la oferta en BC y la registra aquí con su nº de BC (importe = el total que calcula BC)
    async function crearEnBC() {
      setErr(""); setOkBC("");
      if (!f.vehiculo_bc_no) return setErr("Elige el vehículo concreto: la oferta es siempre sobre un vehículo concreto.");
      const precio = Number(String(f.importe).replace(",", "."));
      if (!(precio > 0)) return setErr("Pon el importe con IVA: es el precio que irá en la oferta de BC.");
      if (!window.confirm("¿Crear la oferta en BC (entorno de pruebas) para el cliente " + clienteBC + ", vehículo " + f.vehiculo_bc_no + ", " + eurT(precio) + " IVA incl.?")) return;
      setEnviando("oferta");
      try {
        const r = await enviarBC({ accion: "oferta", oportunidad_id: o.id, vehiculo_bc_no: f.vehiculo_bc_no, precio_con_iva: precio, condiciones: f.condiciones });
        const importe = r.total_con_iva != null ? Number(r.total_con_iva) : precio;
        try { await q(sb().from("ventas_oferta").insert({ oportunidad_id: o.id, fecha: f.fecha || hoyISO(), vehiculo_bc_no: f.vehiculo_bc_no, marca: "-", modelo: "-", presupuesto_bc: r.numero, oferta_bc_no: r.numero, importe, condiciones: vacio(f.condiciones.trim()), estado: f.estado })); }
        catch (e2) { throw new Error("La oferta " + r.numero + " SÍ se creó en BC (" + r.entorno + "), pero no se pudo guardar aquí: " + errTxt(e2) + ". No la crees otra vez: corrige el problema y regístrala con «Guardar oferta» poniendo " + r.numero + " en «Nº presupuesto BC»."); }
        setOkBC("Oferta " + r.numero + " creada en BC (" + r.entorno + ", " + empCorta(r.empresa) + "): " + eurT(importe) + " IVA incl." + (Math.abs(importe - precio) > 1 ? " Ojo: BC calcula " + eurT(importe) + " y tú pusiste " + eurT(precio) + "." : ""));
        setF(null); cargarEnvios(); onHecho();
      } catch (e) { setErr(errTxt(e)); cargarEnvios(); }
      setEnviando("");
    }
    async function pasarAPedido(of) {
      setErr(""); setOkBC("");
      if (!window.confirm("¿Pasar a pedido en BC (entorno de pruebas) la oferta " + of.oferta_bc_no + "? En BC la oferta desaparece y queda el pedido.")) return;
      setEnviando(of.id);
      try {
        const r = await enviarBC({ accion: "pedido", oportunidad_id: o.id, oferta_bc_no: of.oferta_bc_no, oferta_id: of.id });
        await q(sb().from("ventas_oferta").update({ estado: "aceptada" }).eq("id", of.id));
        setOkBC("Pedido " + (r.pedido || "(sin nº)") + " creado en BC (" + r.entorno + ") desde la oferta " + of.oferta_bc_no + ". La oferta queda como aceptada.");
        cargarEnvios(); onHecho();
      } catch (e) { setErr(errTxt(e)); cargarEnvios(); }
      setEnviando("");
    }
    const pedidoDe = (no) => (envios || []).find((x) => x.accion === "pedido" && x.ok && x.peticion && x.peticion.oferta === no);
    const peso = (x) => (String(x.oportunidad_numero) === String(o.numero) ? 2 : 0) + (o.vehiculo_bc_no && x.vehiculo_bc_no === o.vehiculo_bc_no ? 1 : 0);
    const docsOrd = [...(docs || [])].sort((a, b) => peso(b) - peso(a));
    // Ofertas de BC de OTRO cliente (Jose 22/12/2026): no se registran salvo que sean a «Clientes varios»; si es de
    // otro cliente de verdad, primero se cambia el cliente de la ficha.
    const esVarios = (dc) => /varios/i.test(String(nomCli[dc.cliente_no] || ""));
    const deOtro = (dc) => !!(dc && dc.cliente_no && dc.cliente_no !== clienteBC && !esVarios(dc));
    const desdeBC = (dc) => setF({ ...vacia, fecha: dc.fecha || hoyISO(), vehiculo_bc_no: dc.vehiculo_bc_no || vacia.vehiculo_bc_no, presupuesto_bc: dc.numero, importe: dc.importe_con_iva != null ? String(dc.importe_con_iva) : "" });
    async function guardar() {
      setErr("");
      if (!f.vehiculo_bc_no) return setErr("Elige el vehículo concreto: la oferta es siempre sobre un vehículo concreto.");
      const dcOtro = (docs || []).find((dc) => dc.tipo === "oferta" && dc.numero === String(f.presupuesto_bc || "").trim() && deOtro(dc));
      if (dcOtro) return setErr("La oferta " + dcOtro.numero + " de BC es de otro cliente (" + (nomCli[dcOtro.cliente_no] || dcOtro.cliente_no) + "). Solo se pueden registrar ofertas de este cliente o de «Clientes varios»: si el cliente es otro, cámbialo antes en la ficha.");
      try {
        // marca, modelo y tipo los pone la base de datos a partir del vehículo de BC
        await q(sb().from("ventas_oferta").insert({ oportunidad_id: o.id, fecha: f.fecha || hoyISO(), vehiculo_bc_no: f.vehiculo_bc_no, marca: "-", modelo: "-", presupuesto_bc: vacio(f.presupuesto_bc.trim()), importe: aBD("importe_final", f.importe), condiciones: vacio(f.condiciones.trim()), estado: f.estado }));
        setF(null); onHecho();
      } catch (e) { setErr(errTxt(e)); }
    }
    async function cambiarEstado(of, estado) {
      setErr("");
      try { await q(sb().from("ventas_oferta").update({ estado }).eq("id", of.id)); onHecho(); } catch (e) { setErr(errTxt(e)); }
    }
    return h("div", null,
      verDoc ? h(VerDocBC, { T, ...verDoc, onClose: () => setVerDoc(null) }) : null,
      verConf ? h(ConfOferta, { ctx, o, conf: verConf.conf, onClose: () => setVerConf(null), onHecho: () => { cargarConfs(); onHecho(); } }) : null,
      verOf ? h(VerOfertaCalculo, { ctx, o, of: verOf.of, conf: verOf.conf, num: numOf(verOf.of), onClose: () => setVerOf(null), onVuelta: async (extraMsg) => { setVerOf(null); cargarConfs(); try { await onHecho(); } catch (e) {} if (irCalculo) irCalculo("Cargada la oferta nº " + numOf(verOf.of) + " en el cálculo: revísalo y pulsa «Pasar a oferta» si quieres una oferta nueva." + (extraMsg || "")); } }) : null,
      h(Aviso, { T, tipo: "error" }, err),
      // Jose 24/12/2026: en Ofertas no se calcula nada; el cálculo está en «Determinación del precio»
      false && confs != null ? h("div", { "data-ventas-confs": "1", style: { ...caja(T), marginBottom: "12px", padding: "10px 12px" } },
        h("div", { style: { display: "flex", alignItems: "center", gap: "10px", flexWrap: "wrap", marginBottom: confs.length ? "6px" : 0 } },
          h("div", { style: { fontWeight: 800, color: T.ink, flex: 1 } }, "Cálculo de la oferta", h("span", { style: { fontWeight: 400, color: T.inkFaint, fontSize: "12px" } }, " · uno por oportunidad; también se abre desde «Determinación del precio». Todavía no se envía a BC")),
          confs.some((c) => c.estado === "borrador") ? null : h("button", { type: "button", "data-ventas-conf-nueva": "1", onClick: () => setVerConf({ conf: null }), style: btn(T, "p") }, "Hacer el cálculo")),
        confs.map((c, i) => h("div", { key: c.id, style: { display: "flex", flexWrap: "wrap", alignItems: "center", gap: "10px", padding: "6px 0", borderTop: `1px solid ${T.border}`, fontSize: "13px" } },
          h(Chip, { c: c.estado === "enviada" ? "verde" : "gris" }, c.estado === "enviada" ? "Enviada" : c.id === (confs.find((x) => x.estado === "borrador") || {}).id ? "Cálculo actual" : "Borrador antiguo"),
          h("span", { style: { color: T.inkSoft } }, fFechaHora(c.updated_at) + " · " + corto(c.updated_by)),
          h("b", null, c.vehiculo_bc_no),
          h("span", null, eurT(c.total_con_iva) + " IVA incl."),
          h("span", { style: { color: T.inkSoft } }, "margen " + eur2(c.margen)),
          c.notas ? h("span", { style: { color: T.inkFaint, fontSize: "12px", flex: "1 1 100%" } }, c.notas) : null,
          h("span", { style: { marginLeft: "auto", display: "flex", gap: "6px" } },
            h("button", { type: "button", "data-ventas-conf-abrir": c.id, onClick: () => setVerConf({ conf: c }), style: { ...btn(T), padding: "3px 10px", fontSize: "12px" } }, c.estado === "borrador" ? "Abrir" : "Ver"),
            c.estado === "borrador" ? h("button", { type: "button", onClick: () => borrarConf(c), style: { ...btn(T), padding: "3px 10px", fontSize: "12px" } }, "Borrar") : null)))) : null,
      okBC ? h("div", { style: { marginBottom: "10px" } }, h(Aviso, { T, tipo: "ok" }, okBC)) : null,
      f ? h("div", { style: { ...caja(T), background: T.bgAlt, marginBottom: "12px", display: "flex", flexDirection: "column", gap: "10px" } },
        h(Grid, { min: 160 },
          h(Field, { T, label: "Fecha" }, h(Txt, { T, type: "date", value: f.fecha, onChange: set("fecha") })),
          h("div", { style: { gridColumn: "1 / -1" } }, h(Lbl, { T }, "Vehículo concreto", h("span", { style: { color: T.danger } }, " *")), h(VehiculoSelector, { ctx, value: f.vehiculo_bc_no, onChange: set("vehiculo_bc_no"), opNumero: o.numero, interes: o._intV })),
          h(Field, { T, label: "Nº presupuesto BC" }, h("input", { list: "ventas-bc-ofertas", value: f.presupuesto_bc || "", onChange: (e) => set("presupuesto_bc")(e.target.value), style: inp(T) }),
            h("datalist", { id: "ventas-bc-ofertas" }, docsOrd.filter((dc) => dc.tipo === "oferta" && !deOtro(dc)).map((dc) => h("option", { key: dc.empresa + dc.numero, value: dc.numero }, fFecha(dc.fecha) + " · " + eur(dc.importe_con_iva) + " · " + (dc.vehiculo_bc_no || ""))))),
          h(Field, { T, label: "Importe, IVA incl. (€)" }, h(Txt, { T, type: "number", value: f.importe, onChange: set("importe") })),
          h(Field, { T, label: "Condiciones", span: 2 }, h(Txt, { T, rows: 2, value: f.condiciones, onChange: set("condiciones") }))),
        h("div", { style: { fontSize: "12px", color: T.inkFaint } }, "Importe con IVA incluido. El nº de presupuesto BC se puede elegir de las ofertas abiertas del cliente en BC (abajo) o escribir a mano."),
        h("div", { style: { display: "flex", gap: "8px", justifyContent: "flex-end" } }, h("button", { onClick: () => setF(null), style: btn(T) }, "Cancelar"),
          h("button", { onClick: guardar, style: btn(T, "p") }, "Guardar oferta")))
        // «+ Nueva oferta» quitado (Jose 22/12/2026): las ofertas se hacen con «Confeccionar oferta»; este formulario
        // queda solo para registrar una oferta que ya existe en BC («Registrar como oferta» en la lista de abajo).
        : o._ficha && o._ficha.bc_no ? null
          : h("div", { "data-ventas-oferta-sin-bc": "1", style: { fontSize: "12.5px", color: T.warn, fontWeight: 600, marginBottom: "12px" } }, "Para registrar una oferta, vincula antes la ficha con un cliente de BC (bloque Cliente)."),
      clienteBC || vehsOp.length ? h("div", { "data-ventas-docs-bc": "1", style: { ...caja(T), background: T.bgAlt, marginBottom: "12px", padding: "8px 12px" } },
        h("div", { style: { fontSize: "11px", fontWeight: 800, color: T.inkSoft, textTransform: "uppercase", marginBottom: "4px" } }, "Abiertos en BC para esta oportunidad, su cliente o sus autocaravanas (copia de cada día)"),
        h("div", { style: { fontSize: "12px", color: T.inkFaint, marginBottom: "4px" } }, "Para enlazar una oferta de BC hecha a «Clientes varios», escribe en BC, en «Nº documento externo», el nº de esta oportunidad: " + codOp(o.numero) + "."),
        docs == null ? h("div", { style: { fontSize: "12.5px", color: T.inkFaint } }, "Cargando…")
        : docsOrd.length ? docsOrd.map((dc) => h("div", { key: dc.tipo + dc.empresa + dc.numero, style: { display: "flex", flexWrap: "wrap", gap: "8px", alignItems: "center", fontSize: "12.5px", padding: "3px 0" } },
          h(Chip, { c: dc.tipo === "pedido" ? "verde" : "azul" }, dc.tipo === "pedido" ? "Pedido" : "Oferta"),
          h("b", null, (o.vehiculo_bc_no && dc.vehiculo_bc_no === o.vehiculo_bc_no ? "★ " : "") + dc.numero),
          String(dc.oportunidad_numero) === String(o.numero) || (dc.tipo === "pedido" && pedOp.some((x) => x.numero === dc.numero && x.empresa === dc.empresa)) ? h(Chip, { c: "verde" }, "de esta oportunidad") : null,
          h("span", { style: { color: T.inkSoft } }, [fFecha(dc.fecha), eurT(dc.importe_con_iva) + " IVA incl.", dc.vehiculo_bc_no, empCorta(dc.empresa), dc.tipo === "oferta" && dc.valida_hasta ? "válida hasta " + fFecha(dc.valida_hasta) : null,
            dc.cliente_no && dc.cliente_no !== clienteBC ? "a " + (nomCli[dc.cliente_no] || "cliente " + dc.cliente_no) : null].filter(Boolean).join(" · ")),
          dc.tipo === "oferta" && !f && clienteBC && !ofs.some((x) => x.presupuesto_bc === dc.numero)
            ? (deOtro(dc) ? h("span", { "data-ventas-oferta-otro-cliente": dc.numero, style: { fontSize: "11.5px", color: T.inkFaint } }, "de otro cliente: no se puede registrar aquí")
              : h("button", { type: "button", onClick: () => desdeBC(dc), style: { ...btn(T), padding: "1px 8px", fontSize: "12px" } }, "Registrar como oferta")) : null))
          : h("div", { style: { fontSize: "12.5px", color: T.inkFaint } }, "Ninguna oferta ni pedido abierto de este cliente ni de sus autocaravanas.")) : null,
      ofs.length ? ofs.map((of) => h("div", { key: of.id, style: { display: "flex", flexWrap: "wrap", alignItems: "center", gap: "10px", padding: "9px 0", borderTop: `1px solid ${T.border}`, fontSize: "13px" } },
        h("div", { style: { width: "90px", color: T.inkSoft } }, h("b", { style: { color: T.ink } }, "Nº " + numOf(of)), h("br"), fFecha(of.fecha)),
        h("div", { style: { flex: 1, minWidth: "180px" } }, h("b", null, of.marca + " " + of.modelo), of.vehiculo_bc_no ? " · " + of.vehiculo_bc_no : "", of.estado_vehiculo_id ? " · " + cat.nom(of.estado_vehiculo_id) : "", of.presupuesto_bc ? " · Presup. " + of.presupuesto_bc : "",
          of.condiciones ? h("div", { style: { color: T.inkSoft, fontSize: "12px" } }, of.condiciones) : null),
        h("div", { style: { fontWeight: 700 } }, eurT(of.importe)),
        (() => { const fc = (confs || []).find((c) => c.oferta_id === of.id); return fc ? h("button", { type: "button", "data-ventas-ver-oferta-calc": of.id, onClick: () => setVerOf({ of, conf: fc }), style: { ...btn(T), padding: "3px 10px", fontSize: "12px" } }, "Ver") : null; })(),
        (of.oferta_bc_no || of.presupuesto_bc) && envios != null ? h("button", { type: "button", "data-ventas-ver-bc": "1", onClick: () => setVerDoc({ numero: of.oferta_bc_no || of.presupuesto_bc, tipo: "oferta", empresa: ((envios || []).find((x) => x.accion === "oferta" && x.ok && x.documento_no === (of.oferta_bc_no || of.presupuesto_bc)) || {}).empresa }), style: { ...btn(T), padding: "3px 10px", fontSize: "12px" } }, "Ver en BC") : null,
        of.oferta_bc_no && puedeBC && envios != null ? (pedidoDe(of.oferta_bc_no)
          ? h(Chip, { c: "verde" }, "Pedido BC " + (pedidoDe(of.oferta_bc_no).documento_no || ""))
          : h("button", { "data-ventas-pedido-bc": "1", disabled: !!enviando, onClick: () => pasarAPedido(of), style: { ...btn(T), padding: "3px 10px", fontSize: "12px", opacity: enviando ? 0.6 : 1 } }, enviando === of.id ? "Pasando…" : "Pasar a pedido en BC")) : null,
        h("div", { style: { width: "140px" } }, h(Sel, { T, vacioTxt: false, value: of.estado, onChange: (v) => cambiarEstado(of, v), options: ESTADOS_OFERTA }))))
        : h("div", { style: { color: T.inkFaint, fontSize: "13px" } }, "Sin ofertas. Una oferta no es una fase: no cambia la fase de la oportunidad."),
      envios && envios.length ? h("div", { "data-ventas-envios-bc": "1", style: { ...caja(T), background: T.bgAlt, marginTop: "12px", padding: "8px 12px" } },
        h("div", { style: { fontSize: "11px", fontWeight: 800, color: T.inkSoft, textTransform: "uppercase", marginBottom: "4px" } }, "Enviado a BC desde el CRM"),
        envios.map((x) => h("div", { key: x.id, style: { display: "flex", flexWrap: "wrap", gap: "8px", alignItems: "center", fontSize: "12.5px", padding: "3px 0" } },
          h(Chip, { c: x.ok ? "verde" : "rojo" }, x.ok ? "OK" : "Error"),
          h("span", { style: { color: T.inkSoft } }, fFechaHora(x.created_at)),
          h("b", null, (x.accion === "pedido" ? "Pedido" : x.accion === "oferta" ? "Oferta" : x.accion) + (x.documento_no ? " " + x.documento_no : "")),
          h("span", { style: { color: T.inkSoft } }, [x.entorno, x.empresa ? empCorta(x.empresa) : null, corto(x.created_by)].filter(Boolean).join(" · ")),
          x.ok && x.documento_no && (x.accion === "oferta" || x.accion === "pedido") ? h("button", { type: "button", onClick: () => setVerDoc({ numero: x.documento_no, empresa: x.empresa, tipo: x.accion }), style: { ...btn(T), padding: "1px 8px", fontSize: "12px" } }, "Ver") : null,
          x.error ? h("span", { style: { color: T.danger, flex: "1 1 100%" } }, x.error) : null))) : null,
      envios != null ? h("form", { "data-ventas-ver-num-bc": "1", onSubmit: (e) => { e.preventDefault(); if (numVer.trim()) setVerDoc({ numero: numVer.trim(), tipo: "oferta" }); }, style: { display: "flex", gap: "8px", alignItems: "center", marginTop: "10px", fontSize: "12.5px", color: T.inkSoft, flexWrap: "wrap" } },
        "Ver una oferta de BC (entorno de pruebas) por su nº:",
        h("input", { value: numVer, onChange: (e) => setNumVer(e.target.value), placeholder: "nº oferta", style: { ...inp(T), width: "140px", padding: "4px 8px" } }),
        h("button", { type: "submit", style: { ...btn(T), padding: "3px 10px", fontSize: "12px" } }, "Ver")) : null);
  }

  function BloqueHistorial({ ctx, hist }) {
    const { T, cat } = ctx;
    // Cambios de cliente (Jose 26/12/2026): el historial guarda el id de la ficha; aquí se enseña el nombre
    const [nomFi, setNomFi] = useState({});
    const idsFi = [...new Set(hist.filter((r) => r.campo === "ficha_id").flatMap((r) => [r.valor_anterior, r.valor_nuevo]).filter(Boolean))].join(",");
    useEffect(() => { if (idsFi) (async () => {
      const fs = await leerSuave(sb().from("ventas_ficha").select("id,nombre,persona_contacto,bc_no").in("id", idsFi.split(","))) || [];
      const de = await leerClientesBC(fs); setNomFi(Object.fromEntries(fs.map((f) => [f.id, nombreCli(f, de(f)) + (f.bc_no ? " (BC " + f.bc_no + ")" : "")])));
    })().catch(() => {}); }, [idsFi]);
    const legible = (campo, v) => (campo === "ficha_id" && v ? nomFi[v] || "otra ficha" : valorLegible(cat, campo, v));
    if (!hist.length) return h("div", { style: { color: T.inkFaint, fontSize: "13px" } }, "Sin cambios registrados.");
    return h("div", null, hist.map((r) => h("div", { key: r.id, style: { display: "grid", gridTemplateColumns: "120px 160px 1fr", gap: "10px", padding: "7px 0", borderTop: `1px solid ${T.border}`, fontSize: "13px" } },
      h("div", { style: { color: T.inkSoft } }, fFechaHora(r.fecha), h("div", { style: { fontSize: "12px" } }, corto(r.autor_email))),
      h("div", { style: { fontWeight: 700 } }, NOMBRES_CAMPO[r.campo] || r.campo),
      h("div", { style: { minWidth: 0, overflowWrap: "anywhere" } }, r.campo === "alta" ? r.valor_nuevo
        : h(React.Fragment, null, h("span", { style: { color: T.inkFaint, textDecoration: "line-through" } }, legible(r.campo, r.valor_anterior)), "  →  ", h("span", null, legible(r.campo, r.valor_nuevo)))))));
  }

  window.AcllarVentas = VentasView;
  window.AcllarVentas._test = { clasificar, ordenarAgenda, coincide, aBD, aForm, tel9, conseguidosPorMes, tempDe };
})();
