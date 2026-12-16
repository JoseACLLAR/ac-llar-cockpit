// finanzas-cfo.js  ---  Cuadro de mando del director financiero AC-LLAR. Versión 0.2 (16/12/2026): pestaña «Evolución» con la comparación de años (finanzas_evolucion).
// Módulo independiente del CRM de ventas: expone window.AcllarFinanzas (un componente React) y NO se carga en el cockpit.
// Recibe { T, F } (paleta y tipografías), igual que window.AcllarVentas. Sin build ni JSX: React.createElement.
// Cliente Supabase: window.acllarCloud.sb (lo crea la página que lo monta).
// Datos: solo lectura, mediante las funciones public.finanzas_* del proyecto «AC-LLAR Sandbox CRM». Cada función
// comprueba en la base de datos que el usuario está en finanzas.acceso (Jose y Enrique); si no, devuelve «No autorizado».
// Ocultar la pestaña en la página es solo comodidad: el permiso real lo pone la base de datos.
(function () {
  if (!window.React) return;
  const h = React.createElement;
  const { useState, useEffect } = React;

  const sb = () => (window.acllarCloud || {}).sb;
  const pad = (n) => String(n).padStart(2, "0");
  const hoyISO = () => { const d = new Date(); return d.getFullYear() + "-" + pad(d.getMonth() + 1) + "-" + pad(d.getDate()); };
  const fFecha = (v) => { if (!v) return "—"; const d = new Date(String(v).length === 10 ? v + "T12:00:00" : v); return isNaN(d) ? "—" : d.toLocaleDateString("es-ES", { day: "2-digit", month: "2-digit", year: "numeric" }); };
  const fFechaHora = (v) => { if (!v) return "—"; const d = new Date(v); return isNaN(d) ? "—" : d.toLocaleDateString("es-ES", { day: "2-digit", month: "2-digit", year: "numeric" }) + " " + pad(d.getHours()) + ":" + pad(d.getMinutes()); };
  // Importes siempre con dos decimales (formato es-ES).
  const num = (n) => (n == null || n === "" || isNaN(Number(n)) ? "—" : Number(n).toLocaleString("es-ES", { minimumFractionDigits: 2, maximumFractionDigits: 2 }));
  const conUnidad = (v, u) => (v == null ? "—" : u === "€" ? num(v) + " €" : u === "%" ? num(v) + " %" : u === "veces" ? num(v) + " veces" : u === "días" ? num(v) + " días" : num(v));
  const errTxt = (e) => (e && (e.message || e.details || e.hint)) || String(e || "Error");
  async function rpc(nombre, args) { const { data, error } = await sb().rpc(nombre, args || {}); if (error) throw new Error(errTxt(error)); return data || []; }
  const suma = (arr, f) => arr.reduce((s, x) => s + (Number(f(x)) || 0), 0);

  const EMPRESAS = [["AC-LLAR PRODUCCION", "AC-LLAR"], ["AC-LLAR Costa Blanca S.L.", "Costa Blanca (75 %)"], ["AGREGADO", "Agregado (sin eliminaciones)"]];
  // Colores de marca (Manual básico de marca): principal #E98300, secundario #37424A.
  const MARCA = { principal: "#E98300", secundario: "#37424A", negro: "#1E1E1E" };
  const esOscuro = (T) => { const m = /^#?([0-9a-f]{6})$/i.exec(T.bg || ""); if (!m) return false; const n = parseInt(m[1], 16); return ((n >> 16) + ((n >> 8) & 255) + (n & 255)) / 3 < 100; };
  const conMarca = (T) => ({ ...T, ink: esOscuro(T) ? T.ink : MARCA.secundario, rust: MARCA.principal, onRust: MARCA.negro });
  // KPI en los que bajar es mejorar (para el color de la variación).
  const MEJOR_BAJO = new Set([21, 22, 23, 25, 26, 31, 40, 60, 62]);
  const GRUPOS_KPI = [
    ["Resultados (acumulado del año)", 10, 19], ["Tesorería y deuda", 20, 29], ["Circulante y liquidez", 30, 39],
    ["Solvencia", 40, 49], ["Rentabilidad (12 meses)", 50, 59], ["Ciclo de caja", 60, 69],
  ];
  const SECCIONES = [["Activo no corriente", "A"], ["Activo corriente", "A"], ["Patrimonio neto", "P"], ["Pasivo no corriente", "P"], ["Pasivo corriente", "P"], ["Sin clasificar", "A"]];

  // ================= estilos =================
  const caja = (T) => ({ background: T.surface, border: `1px solid ${T.border}`, borderRadius: "14px", padding: "16px" });
  const btn = (T, activo) => ({ cursor: "pointer", borderRadius: "9px", padding: "8px 14px", fontWeight: 700, fontSize: "13px", fontFamily: "inherit", whiteSpace: "nowrap", minHeight: "36px",
    border: `1px solid ${activo ? T.rust : T.border}`, background: activo ? T.rust : T.surface, color: activo ? T.onRust : T.ink });
  const inp = (T) => ({ padding: "8px 10px", borderRadius: "8px", border: `1px solid ${T.borderHi}`, background: T.surface, color: T.ink, fontSize: "14px", fontFamily: "inherit" });
  const th = (T, der) => ({ textAlign: der ? "right" : "left", padding: "8px 10px", fontSize: "12px", fontWeight: 800, color: T.inkSoft, borderBottom: `1px solid ${T.borderHi}`, whiteSpace: "nowrap", position: "sticky", top: 0, background: T.surface });
  const td = (T, der, extra) => ({ textAlign: der ? "right" : "left", padding: "7px 10px", fontSize: "13.5px", borderBottom: `1px solid ${T.border}`, fontVariantNumeric: "tabular-nums", whiteSpace: der ? "nowrap" : "normal", ...(extra || {}) });
  const varColor = (T, d, bajoMejor) => (d == null || Math.abs(d) < 0.005 ? T.inkSoft : (d > 0) !== !!bajoMejor ? T.ok : T.danger);

  // ================= piezas =================
  function Variacion({ T, v, v1, u, bajoMejor }) {
    if (v == null || v1 == null) return h("span", { style: { color: T.inkFaint } }, "—");
    const d = Number(v) - Number(v1);
    const txt = u === "€" ? (d >= 0 ? "+" : "") + num(d) + " €" + (Number(v1) !== 0 ? " (" + (d >= 0 ? "+" : "") + num((d / Math.abs(Number(v1))) * 100) + " %)" : "")
      : u === "%" ? (d >= 0 ? "+" : "") + num(d) + " p.p." : (d >= 0 ? "+" : "") + num(d) + (u ? " " + u : "");
    return h("span", { style: { color: varColor(T, d, bajoMejor), fontWeight: 700 } }, txt);
  }

  function Kpis({ T, filas }) {
    return h("div", { style: { display: "flex", flexDirection: "column", gap: "18px" } },
      GRUPOS_KPI.map(([titulo, a, b]) => {
        const g = filas.filter((k) => k.orden >= a && k.orden <= b);
        if (!g.length) return null;
        return h("section", { key: titulo },
          h("h3", { style: { margin: "0 0 8px", fontSize: "14px", fontWeight: 800, color: T.inkSoft, textTransform: "uppercase", letterSpacing: ".06em" } }, titulo),
          h("div", { style: { display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(240px, 1fr))", gap: "12px" } },
            g.map((k) => h("div", { key: k.orden, title: k.nota || "", style: { ...caja(T), padding: "14px 16px", display: "flex", flexDirection: "column", gap: "6px" } },
              h("div", { style: { fontSize: "13px", fontWeight: 700, color: T.inkSoft } }, k.kpi),
              h("div", { style: { fontSize: "22px", fontWeight: 800, color: T.ink, fontVariantNumeric: "tabular-nums" } }, conUnidad(k.valor, k.unidad)),
              h("div", { style: { fontSize: "12.5px", color: T.inkSoft } }, "Hace un año: ", conUnidad(k.valor_n1, k.unidad)),
              h("div", { style: { fontSize: "12.5px" } }, h(Variacion, { T, v: k.valor, v1: k.valor_n1, u: k.unidad, bajoMejor: MEJOR_BAJO.has(k.orden) })),
              k.nota ? h("div", { style: { fontSize: "11.5px", color: T.inkFaint, lineHeight: 1.35 } }, k.nota) : null))));
      }));
  }

  // Tabla de la cuenta de resultados: epígrafes con sus líneas y subtotales.
  function Pyg({ T, filas, onDetalle }) {
    const [abiertos, setAbiertos] = useState({});
    const det = filas.filter((x) => x.tipo === "detalle");
    const ordenes = [...new Set(filas.map((x) => x.orden))].sort((a, b) => a - b);
    const filasTabla = [];
    ordenes.forEach((o) => {
      const tot = filas.find((x) => x.tipo === "total" && x.orden === o);
      if (tot) { filasTabla.push({ clase: "total", texto: tot.epigrafe, a: tot.importe, b: tot.importe_n1, orden: o }); return; }
      const lineas = det.filter((x) => x.orden === o);
      if (!lineas.length) return;
      filasTabla.push({ clase: "epigrafe", texto: lineas[0].epigrafe, a: suma(lineas, (x) => x.importe), b: suma(lineas, (x) => x.importe_n1), orden: o, n: lineas.filter((x) => x.linea_cfo).length });
      if (abiertos[o]) lineas.filter((x) => x.linea_cfo).forEach((x) => filasTabla.push({ clase: "linea", texto: x.linea_cfo, a: x.importe, b: x.importe_n1, orden: o }));
    });
    return h("div", { style: { overflowX: "auto" } },
      h("table", { style: { width: "100%", borderCollapse: "collapse", minWidth: "720px" } },
        h("thead", null, h("tr", null, h("th", { style: th(T) }, "Concepto"), h("th", { style: th(T, true) }, "Acumulado"), h("th", { style: th(T, true) }, "Mismo periodo N-1"), h("th", { style: th(T, true) }, "Variación"), h("th", { style: th(T) }, ""))),
        h("tbody", null, filasTabla.map((f, i) => {
          const esTot = f.clase === "total";
          const estilo = esTot ? { fontWeight: 800, background: T.bgAlt } : f.clase === "linea" ? { color: T.inkSoft, paddingLeft: "30px" } : { fontWeight: 600 };
          return h("tr", { key: i },
            h("td", { style: td(T, false, estilo) },
              f.clase === "epigrafe" && f.n ? h("button", { type: "button", onClick: () => setAbiertos({ ...abiertos, [f.orden]: !abiertos[f.orden] }), "aria-label": abiertos[f.orden] ? "Plegar" : "Desplegar", style: { border: 0, background: "none", cursor: "pointer", color: T.inkSoft, fontSize: "12px", marginRight: "6px", padding: 0, width: "16px" } }, abiertos[f.orden] ? "▾" : "▸") : f.clase === "epigrafe" ? h("span", { style: { display: "inline-block", width: "22px" } }) : null,
              f.texto),
            h("td", { style: td(T, true, esTot ? { fontWeight: 800, background: T.bgAlt } : {}) }, num(f.a)),
            h("td", { style: td(T, true, esTot ? { fontWeight: 800, background: T.bgAlt } : { color: T.inkSoft }) }, num(f.b)),
            h("td", { style: td(T, true, esTot ? { background: T.bgAlt } : {}) }, h(Variacion, { T, v: f.a, v1: f.b, u: "€" })),
            h("td", { style: td(T, false, esTot ? { background: T.bgAlt } : {}) }, f.clase === "epigrafe" ? h("button", { type: "button", onClick: () => onDetalle(f.orden, f.texto), style: { ...btn(T), padding: "3px 9px", minHeight: "26px", fontSize: "12px" } }, "Cuentas") : null));
        }))));
  }

  // Tabla del balance: secciones, epígrafes con líneas y totales de activo y de patrimonio neto y pasivo.
  function Balance({ T, filas, fecha, onDetalle }) {
    const [abiertos, setAbiertos] = useState({});
    const anio = Number(String(fecha).slice(0, 4)) - 1;
    const filasTabla = [];
    const total = (lado, col) => suma(filas.filter((x) => (SECCIONES.find((s) => s[0] === x.seccion) || [, "A"])[1] === lado), (x) => x[col]);
    SECCIONES.forEach(([sec, lado], idx) => {
      const fs = filas.filter((x) => x.seccion === sec);
      if (fs.length) {
        filasTabla.push({ clase: "seccion", texto: sec, a: suma(fs, (x) => x.importe), b: suma(fs, (x) => x.importe_cierre_anterior) });
        const ords = [...new Set(fs.map((x) => x.orden))].sort((a, b) => a - b);
        ords.forEach((o) => {
          const ls = fs.filter((x) => x.orden === o);
          const conLinea = ls.filter((x) => x.linea_cfo);
          filasTabla.push({ clase: "epigrafe", texto: ls[0].epigrafe, a: suma(ls, (x) => x.importe), b: suma(ls, (x) => x.importe_cierre_anterior), orden: o, n: conLinea.length });
          if (abiertos[o]) conLinea.forEach((x) => filasTabla.push({ clase: "linea", texto: x.linea_cfo, a: x.importe, b: x.importe_cierre_anterior }));
        });
      }
      if (sec === "Activo corriente") filasTabla.push({ clase: "total", texto: "TOTAL ACTIVO", a: total("A", "importe"), b: total("A", "importe_cierre_anterior") });
      if (sec === "Pasivo corriente") filasTabla.push({ clase: "total", texto: "TOTAL PATRIMONIO NETO Y PASIVO", a: total("P", "importe"), b: total("P", "importe_cierre_anterior") });
    });
    const descuadre = Math.abs(total("A", "importe") - total("P", "importe"));
    return h("div", null,
      descuadre >= 0.01 ? h("div", { style: { ...caja(T), borderColor: T.danger, color: T.danger, marginBottom: "10px", fontWeight: 700 } }, "El balance no cuadra: diferencia de " + num(descuadre) + " €.") : null,
      h("div", { style: { overflowX: "auto" } },
        h("table", { style: { width: "100%", borderCollapse: "collapse", minWidth: "720px" } },
          h("thead", null, h("tr", null, h("th", { style: th(T) }, "Concepto"), h("th", { style: th(T, true) }, "A " + fFecha(fecha)), h("th", { style: th(T, true) }, "A 31/12/" + anio), h("th", { style: th(T, true) }, "Variación"), h("th", { style: th(T) }, ""))),
          h("tbody", null, filasTabla.map((f, i) => {
            const fuerte = f.clase === "total" || f.clase === "seccion";
            const fondo = f.clase === "total" ? { background: T.bgAlt } : {};
            const estilo = f.clase === "total" ? { fontWeight: 800, ...fondo } : f.clase === "seccion" ? { fontWeight: 800, textTransform: "uppercase", fontSize: "12.5px", letterSpacing: ".04em", paddingTop: "14px" } : f.clase === "linea" ? { color: T.inkSoft, paddingLeft: "30px" } : {};
            return h("tr", { key: i },
              h("td", { style: td(T, false, estilo) },
                f.clase === "epigrafe" && f.n ? h("button", { type: "button", onClick: () => setAbiertos({ ...abiertos, [f.orden]: !abiertos[f.orden] }), "aria-label": abiertos[f.orden] ? "Plegar" : "Desplegar", style: { border: 0, background: "none", cursor: "pointer", color: T.inkSoft, fontSize: "12px", marginRight: "6px", padding: 0, width: "16px" } }, abiertos[f.orden] ? "▾" : "▸") : f.clase === "epigrafe" ? h("span", { style: { display: "inline-block", width: "22px" } }) : null,
                f.texto),
              h("td", { style: td(T, true, fuerte ? { fontWeight: 800, ...fondo } : {}) }, num(f.a)),
              h("td", { style: td(T, true, fuerte ? { fontWeight: 800, ...fondo } : { color: T.inkSoft }) }, num(f.b)),
              h("td", { style: td(T, true, fondo) }, h(Variacion, { T, v: f.a, v1: f.b, u: "€" })),
              h("td", { style: td(T, false, fondo) }, f.clase === "epigrafe" ? h("button", { type: "button", onClick: () => onDetalle(f.orden, f.texto), style: { ...btn(T), padding: "3px 9px", minHeight: "26px", fontSize: "12px" } }, "Cuentas") : null));
          })))));
  }

  // Ventana de desglose: epígrafe → cuentas → movimientos de BC.
  function Detalle({ T, empresa, orden, titulo, desde, hasta, cerrar }) {
    const [cuentas, setCuentas] = useState(null);
    const [movs, setMovs] = useState(null);
    const [cuenta, setCuenta] = useState(null);
    const [err, setErr] = useState("");
    const esPyg = orden >= 1000;
    useEffect(() => { rpc("finanzas_detalle_cuentas", { p_empresa: empresa, p_orden: orden, p_desde: desde, p_hasta: hasta }).then(setCuentas).catch((e) => setErr(errTxt(e))); }, []);
    const verMovs = (c) => {
      setCuenta(c); setMovs(null);
      rpc("finanzas_movimientos", { p_empresa: c.empresa, p_cuenta: c.cuenta, p_desde: esPyg ? desde : "2000-01-01", p_hasta: hasta }).then(setMovs).catch((e) => setErr(errTxt(e)));
    };
    const cuerpo = cuenta
      ? (movs == null ? h("p", null, "Cargando movimientos…") : h("div", null,
          h("p", { style: { margin: "0 0 8px", fontSize: "13px", color: T.inkSoft } }, movs.length >= 5000 ? "Se muestran los 5.000 primeros movimientos." : movs.length + " movimientos" + (esPyg ? "" : " hasta " + fFecha(hasta)) + "."),
          h("div", { style: { overflow: "auto", maxHeight: "60vh" } },
            h("table", { style: { width: "100%", borderCollapse: "collapse" } },
              h("thead", null, h("tr", null, ["Fecha", "Documento", "Descripción", "Debe", "Haber"].map((t, i) => h("th", { key: t, style: th(T, i >= 3) }, t)))),
              h("tbody", null, movs.map((m, i) => h("tr", { key: i },
                h("td", { style: td(T) }, fFecha(m.fecha)), h("td", { style: td(T) }, m.documento), h("td", { style: td(T) }, m.descripcion),
                h("td", { style: td(T, true) }, num(m.debe)), h("td", { style: td(T, true) }, num(m.haber))))),
              h("tfoot", null, h("tr", null, h("td", { colSpan: 3, style: td(T, false, { fontWeight: 800 }) }, "Total"),
                h("td", { style: td(T, true, { fontWeight: 800 }) }, num(suma(movs, (m) => m.debe))), h("td", { style: td(T, true, { fontWeight: 800 }) }, num(suma(movs, (m) => m.haber)))))))))
      : (cuentas == null ? h("p", null, "Cargando cuentas…") : h("div", { style: { overflow: "auto", maxHeight: "60vh" } },
          h("table", { style: { width: "100%", borderCollapse: "collapse" } },
            h("thead", null, h("tr", null, ["Cuenta", "Nombre", "Empresa", "Importe"].map((t, i) => h("th", { key: t, style: th(T, i === 3) }, t)))),
            h("tbody", null, cuentas.map((c, i) => h("tr", { key: i },
              h("td", { style: td(T) }, h("button", { type: "button", onClick: () => verMovs(c), style: { border: 0, background: "none", color: T.rust, cursor: "pointer", fontWeight: 700, padding: 0, fontFamily: "inherit", fontSize: "13.5px", textDecoration: "underline" } }, c.cuenta)),
              h("td", { style: td(T) }, c.nombre), h("td", { style: td(T, false, { color: T.inkSoft }) }, c.empresa === "AC-LLAR PRODUCCION" ? "AC-LLAR" : "Costa Blanca"),
              h("td", { style: td(T, true) }, num(c.importe))))),
            h("tfoot", null, h("tr", null, h("td", { colSpan: 3, style: td(T, false, { fontWeight: 800 }) }, "Total"), h("td", { style: td(T, true, { fontWeight: 800 }) }, num(suma(cuentas, (c) => c.importe))))))));
    return h("div", { role: "dialog", "aria-modal": "true", "aria-label": titulo, onClick: (e) => { if (e.target === e.currentTarget) cerrar(); }, style: { position: "fixed", inset: 0, background: "rgba(15,27,46,.45)", display: "flex", alignItems: "flex-start", justifyContent: "center", padding: "5vh 16px", zIndex: 50 } },
      h("div", { style: { ...caja(T), width: "min(980px, 100%)", maxHeight: "90vh", overflow: "hidden", display: "flex", flexDirection: "column", gap: "10px" } },
        h("div", { style: { display: "flex", alignItems: "center", gap: "10px", flexWrap: "wrap" } },
          cuenta ? h("button", { type: "button", onClick: () => setCuenta(null), style: btn(T) }, "← Cuentas") : null,
          h("div", { style: { fontWeight: 800, fontSize: "15px", flex: 1 } }, cuenta ? cuenta.cuenta + " · " + (cuenta.nombre || "") : titulo),
          h("button", { type: "button", onClick: cerrar, style: btn(T) }, "Cerrar")),
        h("div", { style: { fontSize: "12.5px", color: T.inkSoft } }, esPyg ? "Del " + fFecha(desde) + " al " + fFecha(hasta) + ", sin asientos de regularización." : "Saldos a " + fFecha(hasta) + "."),
        err ? h("div", { style: { color: T.danger, fontWeight: 700 } }, err) : cuerpo));
  }

  // ================= vista principal =================

  // ================= evolución (comparación con años anteriores) =================
  // Datos: public.finanzas_evolucion(p_empresa) — filas 'anual' (2021 → hoy) y 'mensual' (año actual y dos anteriores).
  const MESES = ["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sep", "oct", "nov", "dic"];
  const nN = (v) => (v == null || v === "" ? null : Number(v));
  const kEur = (v) => { const a = Math.abs(v); return a >= 1e6 ? (v / 1e6).toLocaleString("es-ES", { maximumFractionDigits: 1 }) + " M€" : (Math.round(v / 1e3) || 0).toLocaleString("es-ES") + " k€"; };
  const niceMax = (v) => { if (!(v > 0)) return 1; const p = Math.pow(10, Math.floor(Math.log10(v))); const f = v / p; return (f <= 1 ? 1 : f <= 2 ? 2 : f <= 2.5 ? 2.5 : f <= 5 ? 5 : 10) * p; };
  const tope = (v) => { const st = niceMax(Math.max(v, 1) / 4); return Math.ceil(v / st) * st || st; };
  const ticks = (lo, hi, n) => { const s = niceMax((hi - lo) / n); const out = []; for (let t = Math.ceil(lo / s) * s; t <= hi + 1e-9; t += s) out.push(t); return out; };

  // Lienzo SVG común: eje Y con rejilla y etiquetas, eje X por categorías.
  function Lienzo({ T, alto, lo, hi, cats, etiqueta, children, aria }) {
    const W = 640, H = alto || 260, m = { t: 14, r: 10, b: 26, l: 62 };
    const y = (v) => m.t + (H - m.t - m.b) * (1 - (v - lo) / (hi - lo || 1));
    const paso = (W - m.l - m.r) / cats.length;
    const x = (i) => m.l + paso * i + paso / 2;
    return h("svg", { viewBox: `0 0 ${W} ${H}`, width: "100%", role: "img", "aria-label": aria, style: { display: "block", maxHeight: H + 60 + "px" } },
      ticks(lo, hi, 4).map((t) => h("g", { key: "t" + t },
        h("line", { x1: m.l, x2: W - m.r, y1: y(t), y2: y(t), stroke: T.border, strokeWidth: t === 0 ? 1.5 : 1 }),
        h("text", { x: m.l - 8, y: y(t), dy: "0.35em", textAnchor: "end", fontSize: 11, fill: T.inkSoft }, kEur(t)))),
      cats.map((c, i) => h("text", { key: "c" + i, x: x(i), y: H - 8, textAnchor: "middle", fontSize: 11, fill: T.inkSoft }, etiqueta ? etiqueta(c) : c)),
      children({ x, y, paso, W, H, m }));
  }

  function Leyenda({ T, items }) {
    return h("div", { style: { display: "flex", gap: "14px", flexWrap: "wrap", fontSize: "12px", color: T.inkSoft, margin: "6px 0 4px" } },
      items.map(([c, t]) => h("span", { key: t, style: { display: "inline-flex", alignItems: "center", gap: "6px" } },
        h("i", { style: { width: "10px", height: "10px", borderRadius: "2px", background: c, display: "inline-block" } }), t)));
  }

  function Grafico({ T, titulo, texto, leyenda, children }) {
    return h("div", { style: { ...caja(T), display: "flex", flexDirection: "column", gap: "4px", minWidth: 0 } },
      h("div", { style: { fontSize: "15px", fontWeight: 800 } }, titulo),
      h("div", { style: { fontSize: "12.5px", color: T.inkSoft, lineHeight: 1.45 } }, texto),
      leyenda ? h(Leyenda, { T, items: leyenda }) : null,
      children);
  }

  function Tarjeta({ T, titulo, valor, cmp, texto }) {
    return h("div", { style: { ...caja(T), display: "flex", flexDirection: "column", gap: "4px", minWidth: 0 } },
      h("div", { style: { fontSize: "12px", fontWeight: 800, color: T.inkSoft, textTransform: "uppercase", letterSpacing: ".04em" } }, titulo),
      h("div", { style: { fontSize: "22px", fontWeight: 800, fontVariantNumeric: "tabular-nums" } }, valor),
      h("div", { style: { fontSize: "12.5px" } }, cmp),
      h("div", { style: { fontSize: "12px", color: T.inkSoft, lineHeight: 1.45 } }, texto));
  }

  function Evolucion({ T, filas }) {
    const anual = filas.filter((r) => r.tipo === "anual").map((r) => ({ ...r, anio: Number(r.anio) }));
    const mensual = filas.filter((r) => r.tipo === "mensual").map((r) => ({ anio: Number(r.anio), mes: Number(r.mes), ventas: nN(r.ventas) || 0, resultado: nN(r.resultado) || 0 }));
    if (!anual.length) return h("div", { style: { color: T.inkSoft } }, "Sin datos para esta sociedad.");
    const act = anual[anual.length - 1], ant = anual.find((r) => r.anio === act.anio - 1) || {};
    const C1 = T.rust, C2 = MARCA.secundario, C3 = "#8A9AA6", MUTED = T.border;
    const fy = String(act.fecha || "");
    const diaMes = fy.slice(8, 10) + "/" + fy.slice(5, 7);
    const deudaNeta = (r) => (nN(r.deuda_financiera) == null ? null : nN(r.deuda_financiera) - (nN(r.tesoreria) || 0));
    const fondoMan = (r) => (nN(r.activo_corriente) == null ? null : nN(r.activo_corriente) - (nN(r.pasivo_corriente) || 0));

    const tarjetas = [
      ["Cifra de negocio", act.ventas_ytd, ant.ventas_ytd, "€", false, "Ventas del 1 de enero a hoy frente al mismo periodo del año anterior."],
      ["EBITDA", act.ebitda_ytd, ant.ebitda_ytd, "€", false, "Lo que deja la actividad antes de amortizaciones, intereses e impuestos."],
      ["Resultado", act.resultado_ytd, ant.resultado_ytd, "€", false, "Beneficio o pérdida acumulados. Los ajustes de cierre (amortizaciones, impuesto) suelen entrar en diciembre."],
      ["Tesorería", act.tesoreria, ant.tesoreria, "€", false, "Caja y bancos hoy frente al cierre del año anterior."],
      ["Deuda financiera neta", deudaNeta(act), deudaNeta(ant), "€", true, "Préstamos, pólizas, Cetelem, confirming y leasing menos la caja, frente al cierre anterior."],
      ["Fondo de maniobra", fondoMan(act), fondoMan(ant), "€", false, "Activo corriente menos pasivo corriente: el colchón para pagar las deudas a menos de un año."],
    ];

    // 1. Ventas por año
    const maxV = tope(Math.max(...anual.map((r) => Math.max(nN(r.ventas) || 0, nN(r.ventas_ytd) || 0))) * 1.08);
    const gVentas = h(Lienzo, { T, lo: 0, hi: maxV, cats: anual.map((r) => String(r.anio)), aria: "Ventas por año: año completo y hasta la misma fecha" },
      ({ x, y, paso }) => anual.map((r, i) => {
        const bw = paso * 0.7, full = nN(r.ventas) || 0, ytd = nN(r.ventas_ytd) || 0;
        return h("g", { key: r.anio },
          h("title", null, r.anio + "\nHasta el " + diaMes + ": " + num(ytd) + " €\nAño completo: " + num(full) + " €"),
          h("rect", { x: x(i) - bw / 2, width: bw, y: y(full), height: y(0) - y(full), rx: 3, fill: MUTED }),
          h("rect", { x: x(i) - bw * 0.3, width: bw * 0.6, y: y(ytd), height: y(0) - y(ytd), rx: 3, fill: C1 }),
          h("text", { x: x(i), y: y(Math.max(full, ytd)) - 5, textAnchor: "middle", fontSize: 11, fontWeight: 700, fill: T.ink }, kEur(ytd)));
      }));

    // 2. EBITDA y resultado por año
    const vals2 = anual.flatMap((r) => [nN(r.ebitda) || 0, nN(r.resultado) || 0]);
    const mn2 = Math.min(...vals2, 0), hi2 = tope(Math.max(...vals2, 0) * 1.08), st2 = niceMax(hi2 / 4), lo2 = mn2 < 0 ? -Math.ceil(-mn2 * 1.1 / st2) * st2 : 0;
    const gRdo = h(Lienzo, { T, lo: lo2, hi: hi2, cats: anual.map((r) => String(r.anio)), aria: "EBITDA y resultado de cada año" },
      ({ x, y, paso }) => anual.map((r, i) => {
        const bw = paso * 0.32, e = nN(r.ebitda) || 0, res = nN(r.resultado) || 0;
        return h("g", { key: r.anio },
          h("title", null, r.anio + (r.anio === act.anio ? " (hasta hoy)" : "") + "\nEBITDA: " + num(e) + " €\nResultado: " + num(res) + " €"),
          h("rect", { x: x(i) - bw - 1, width: bw, y: y(Math.max(0, e)), height: Math.abs(y(e) - y(0)), rx: 3, fill: C1 }),
          h("rect", { x: x(i) + 1, width: bw, y: y(Math.max(0, res)), height: Math.abs(y(res) - y(0)), rx: 3, fill: res < 0 ? T.danger : C2 }));
      }));

    // 3. Ventas mes a mes (tres años)
    const anios = [...new Set(mensual.map((r) => r.anio))].sort();
    const colAnio = (a) => (a === anios[anios.length - 1] ? C1 : a === anios[anios.length - 2] ? C2 : C3);
    const maxM = tope(Math.max(...mensual.map((r) => r.ventas), 1) * 1.05);
    const gMes = h(Lienzo, { T, lo: 0, hi: maxM, cats: MESES, aria: "Ventas de cada mes, año actual y dos anteriores" },
      ({ x, y }) => anios.map((a) => {
        const s = mensual.filter((r) => r.anio === a);
        const d = s.map((r, i) => (i ? "L" : "M") + x(r.mes - 1) + " " + y(r.ventas)).join(" ");
        const actual = a === anios[anios.length - 1];
        return h("g", { key: a },
          h("path", { d, fill: "none", stroke: colAnio(a), strokeWidth: actual ? 3 : 2, strokeLinejoin: "round" }),
          s.map((r) => h("circle", { key: r.mes, cx: x(r.mes - 1), cy: y(r.ventas), r: actual ? 4 : 3, fill: colAnio(a) },
            h("title", null, MESES[r.mes - 1] + " " + a + "\nVentas: " + num(r.ventas) + " €\nResultado del mes: " + num(r.resultado) + " €"))));
      }));

    // 4. Patrimonio neto, deuda y caja al cierre de cada año
    const series4 = [["patrimonio_neto", "Patrimonio neto", C1], ["deuda_financiera", "Deuda financiera", C2], ["tesoreria", "Tesorería", C3]];
    const maxB = tope(Math.max(...anual.flatMap((r) => series4.map(([k]) => nN(r[k]) || 0))) * 1.05);
    const gBal = h(Lienzo, { T, lo: 0, hi: maxB, cats: anual.map((r) => String(r.anio)), aria: "Patrimonio neto, deuda financiera y tesorería al cierre de cada año" },
      ({ x, y }) => series4.map(([k, t, c]) => h("g", { key: k },
        h("path", { d: anual.map((r, i) => (i ? "L" : "M") + x(i) + " " + y(nN(r[k]) || 0)).join(" "), fill: "none", stroke: c, strokeWidth: 2.5, strokeLinejoin: "round" }),
        anual.map((r, i) => h("circle", { key: i, cx: x(i), cy: y(nN(r[k]) || 0), r: 3.5, fill: c },
          h("title", null, t + " a " + fFecha(r.fecha) + ": " + num(nN(r[k]) || 0) + " €"))))));

    const rejilla = { display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 420px), 1fr))", gap: "14px" };
    return h("div", { style: { display: "flex", flexDirection: "column", gap: "14px" } },
      h("div", { style: { display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(240px, 1fr))", gap: "12px" } },
        tarjetas.map(([t, v, v1, u, bajo, txt]) => h(Tarjeta, { key: t, T, titulo: t, valor: v == null ? "—" : num(v) + " €",
          cmp: h("span", null, h(Variacion, { T, v, v1, u, bajoMejor: bajo }), h("span", { style: { color: T.inkSoft } }, " vs " + (t.startsWith("Cifra") || t === "EBITDA" || t === "Resultado" ? "mismo día de " + (act.anio - 1) : "cierre " + (act.anio - 1)))),
          texto: txt }))),
      h("div", { style: rejilla },
        h(Grafico, { T, titulo: "Ventas de los últimos años", texto: "Barra gris: año completo. Barra naranja: lo vendido hasta el " + diaMes + " de cada año. Comparar las naranjas dice si este año vamos por delante o por detrás.", leyenda: [[C1, "Hasta el " + diaMes], [MUTED, "Año completo"]] }, gVentas),
        h(Grafico, { T, titulo: "EBITDA y resultado por año", texto: "Rentabilidad de cada ejercicio (el actual, hasta hoy). Si el EBITDA sube y el resultado no, pesan las amortizaciones y los intereses.", leyenda: [[C1, "EBITDA"], [C2, "Resultado"], [T.danger, "Pérdida"]] }, gRdo)),
      h("div", { style: rejilla },
      h(Grafico, { T, titulo: "Ventas mes a mes", texto: "Una línea por año: muestra la temporada y si algún mes se ha quedado corto. Pasa el ratón por un punto para ver también el resultado del mes.", leyenda: anios.map((a) => [colAnio(a), String(a)]) }, gMes),
      h(Grafico, { T, titulo: "Fondos propios, deuda y caja al cierre de cada año", texto: "Cómo ha cambiado la forma de financiarse. Lo sano es que el patrimonio neto crezca más deprisa que la deuda. El año en curso, a hoy.", leyenda: series4.map(([, t, c]) => [c, t]) }, gBal)));
  }

  function FinanzasView({ T: T0, F }) {
    const T = conMarca(T0 || {});
    const [permiso, setPermiso] = useState(null);
    const [empresa, setEmpresa] = useState("AC-LLAR PRODUCCION");
    const [fecha, setFecha] = useState(hoyISO());
    const [vista, setVista] = useState("resumen");
    const [datos, setDatos] = useState({});
    const [carga, setCarga] = useState([]);
    const [err, setErr] = useState("");
    const [cargando, setCargando] = useState(false);
    const [detalle, setDetalle] = useState(null);
    const desde = String(fecha).slice(0, 4) + "-01-01";

    useEffect(() => { rpc("finanzas_puede_ver").then((v) => setPermiso(v === true)).catch(() => setPermiso(false)); }, []);
    useEffect(() => { if (permiso) rpc("finanzas_estado_carga").then(setCarga).catch(() => {}); }, [permiso]);
    useEffect(() => {
      if (!permiso || !fecha) return;
      setErr(""); setCargando(true);
      const p = vista === "resumen" ? rpc("finanzas_kpi", { p_empresa: empresa, p_fecha: fecha })
        : vista === "pyg" ? rpc("finanzas_pyg", { p_empresa: empresa, p_desde: desde, p_hasta: fecha })
        : vista === "evolucion" ? rpc("finanzas_evolucion", { p_empresa: empresa })
        : rpc("finanzas_balance", { p_empresa: empresa, p_fecha: fecha });
      p.then((d) => setDatos({ ...datos, [vista]: d })).catch((e) => setErr(errTxt(e))).finally(() => setCargando(false));
    }, [permiso, empresa, fecha, vista]);

    if (permiso === null) return h("div", { style: { color: T.inkSoft, fontFamily: F && F.body } }, "Comprobando acceso…");
    if (!permiso) return h("div", { style: { ...caja(T), fontFamily: F && F.body } }, "No tienes acceso al módulo de Finanzas.");

    const filas = datos[vista];
    const ultimo = carga.reduce((m, c) => (!m || (c.ultima_carga && c.ultima_carga > m) ? c.ultima_carga : m), null);
    return h("div", { style: { fontFamily: F && F.body, color: T.ink, display: "flex", flexDirection: "column", gap: "14px" } },
      h("div", { style: { display: "flex", flexWrap: "wrap", alignItems: "flex-end", gap: "12px" } },
        h("div", null,
          h("h1", { style: { margin: 0, fontSize: "22px", fontWeight: 800 } }, "Finanzas"),
          h("div", { style: { fontSize: "12.5px", color: T.inkSoft, marginTop: "3px" } }, "Datos de Business Central · última carga " + fFechaHora(ultimo))),
        h("div", { style: { flex: 1 } }),
        h("label", { style: { display: "flex", flexDirection: "column", gap: "4px", fontSize: "12px", fontWeight: 700, color: T.inkSoft } }, "Sociedad",
          h("select", { value: empresa, onChange: (e) => setEmpresa(e.target.value), style: inp(T) }, EMPRESAS.map(([v, t]) => h("option", { key: v, value: v }, t)))),
        h("label", { style: { display: "flex", flexDirection: "column", gap: "4px", fontSize: "12px", fontWeight: 700, color: T.inkSoft } }, "Fecha",
          h("input", { type: "date", value: fecha, max: hoyISO(), onChange: (e) => e.target.value && setFecha(e.target.value), style: inp(T) }))),
      h("div", { role: "tablist", style: { display: "flex", gap: "8px", flexWrap: "wrap" } },
        [["resumen", "Indicadores"], ["pyg", "Cuenta de resultados"], ["balance", "Balance"], ["evolucion", "Evolución"]].map(([k, t]) =>
          h("button", { key: k, type: "button", role: "tab", "aria-selected": vista === k, onClick: () => setVista(k), style: btn(T, vista === k) }, t))),
      h("div", { style: { fontSize: "12.5px", color: T.inkSoft } },
        vista === "resumen" ? "Indicadores a " + fFecha(fecha) + ", frente al mismo día del año anterior. Pasa el ratón por una tarjeta para ver cómo se calcula."
          : vista === "pyg" ? "Del " + fFecha(desde) + " al " + fFecha(fecha) + ", frente al mismo periodo del año anterior. Sin asientos de regularización."
          : vista === "evolucion" ? "Comparación con los años anteriores desde 2021, siempre hasta hoy (el selector de fecha no se aplica aquí)."
          : "Saldos a " + fFecha(fecha) + " frente al cierre del ejercicio anterior. Cetelem va separado de las pólizas y el renting de Camper Ibérica figura como deuda."),
      empresa === "AGREGADO" ? h("div", { style: { fontSize: "12.5px", color: T.warn, fontWeight: 700 } }, "Agregado: suma de las dos sociedades sin eliminar operaciones entre ellas ni la participación del 75 %.") : null,
      err ? h("div", { style: { ...caja(T), color: T.danger, fontWeight: 700 } }, err) : null,
      cargando && !filas ? h("div", { style: { color: T.inkSoft } }, "Cargando…") : null,
      filas ? h("div", { style: { ...caja(T), opacity: cargando ? 0.55 : 1 } },
        vista === "resumen" ? h(Kpis, { T, filas })
          : vista === "evolucion" ? h(Evolucion, { T, filas })
          : vista === "pyg" ? h(Pyg, { T, filas, onDetalle: (orden, titulo) => setDetalle({ orden, titulo }) })
          : h(Balance, { T, filas, fecha, onDetalle: (orden, titulo) => setDetalle({ orden, titulo }) })) : null,
      detalle ? h(Detalle, { T, empresa, orden: detalle.orden, titulo: detalle.titulo, desde, hasta: fecha, cerrar: () => setDetalle(null) }) : null);
  }

  window.AcllarFinanzas = FinanzasView;
})();
