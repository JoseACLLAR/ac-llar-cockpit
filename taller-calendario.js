// taller-calendario.js  ---  TALLER → Calendario
// Calendario propio del taller (sustituye a Google Calendar). Cada cita queda ligada a cliente, caso o garantía,
// vehículo y mecánico (un color por mecánico). Vistas Día (una columna por mecánico), Semana, Mes y Agenda.
// Crear arrastrando, mover arrastrando, estirar para cambiar la duración. Nada se borra: realizada / no se presentó / anulada.
// Tabla citas (Supabase). Los triggers anotan cada cambio en la bitácora del caso y mantienen cita_at del caso/garantía.
// Se carga después de taller-crm.js y taller-garantias.js y usa sus piezas (window.AcllarCRM._ui).
(function () {
  if (!window.React || !window.AcllarCRM || !window.AcllarCRM._ui) return;
  const U = window.AcllarCRM._ui;
  const { h, Chip, btn, inp, Lbl, Box, Field, Seg, Drawer, sb, quien, nombreCli, normMat, asVeh, vehTxt, buscarClientes, ResultadoCliente, qSafe, irA, telWa, telMovil, telsDe, pad, fFechaHora, lblTipos } = U;
  const { useState, useEffect, useRef, useMemo } = React;

  // ---------- configuración ----------
  const MECANICOS = U.MECANICOS_CAL || [["Ali", "#2563EB"], ["Carlos", "#16A34A"], ["Hugo", "#EA580C"], ["Nicolás", "#9333EA"], ["Agente externo", "#0E7490"]];
  const SIN_MEC = "#64748B";
  // Calendario único de la empresa: lo ven todos los roles. Citas: crean y cambian admin, taller y comercial (Alquiler solo mira).
  // Vacaciones: solo el administrador. Salidas y devoluciones de alquiler: copia de solo lectura de HQ (tabla hq_reservas).
  const rolCal = () => (window.acllarCloud && window.acllarCloud.rol ? window.acllarCloud.rol() : null);
  const puedeCitas = () => { const r = rolCal(); return !r || ["admin", "taller", "comercial"].includes(r); };
  const esAdminCal = () => { const r = rolCal(); return !r || r === "admin"; };
  // Organizar el trabajo interno (bloques, prioridades, sugerencias) es cosa del taller: los comerciales solo ven las citas
  const organizaTaller = () => { const r = rolCal(); return !r || ["admin", "taller"].includes(r); };
  const CAPAS = [["salidas", "Salidas alquiler", "#15803D", "#F0FDF4"], ["devol", "Devoluciones alquiler", "#C2410C", "#FFF7ED"], ["citas", "Citas de taller", "#2563EB", "#EFF6FF"],
    ["entregas", "Entrega de vehículos de venta", "#0E7490", "#ECFEFF"], ["vac", "Vacaciones y ausencias", "#7E22CE", "#FAF5FF"]];
  const capaC = (k) => CAPAS.find((x) => x[0] === k) || CAPAS[0];
  const SEDES_BASE = ["Valencia", "Onil", "Castellón", "Alicante"];
  const vehRes = (r) => r.codigo || r.matricula || "sin vehículo";
  // Alquiler se entera enseguida de los daños reparados desde el calendario (si no, los ve en el siguiente repaso, ≤ 1 min)
  const avisarAlquiler = () => { try { if (window.acllarCloud && window.acllarCloud.sincronizar) setTimeout(() => window.acllarCloud.sincronizar(), 500); } catch (e) {} try { const ch = sb().channel("cockpit-sync"); const env = () => ch.send({ type: "broadcast", event: "kv", payload: { key: "ac-cockpit-data-v1", by: "calendario" } });
    if (ch.state === "joined") env(); else ch.subscribe((st) => { if (st === "SUBSCRIBED") env(); }); } catch (e) {} };
  // ---------- Cupos del taller (horas por mecánico y día) ----------
  // Cada mecánico tiene sus horas de trabajo del día (8 h: Carlos 6–14; Ali y Hugo 8–14 y 15–17). Cada cita ocupa sus horas
  // de trabajo, en horas enteras hacia arriba y como mínimo 1 h (1,5 h ocupa 2 h). Cita sin estimar = 1 h.
  // Solo cuentan los mecánicos de MEC_CUPO (Nicolás es ayudante y el agente externo no cuenta; sus citas no ocupan huecos).
  // Un mecánico de vacaciones, licencia, baja o ausencia no tiene horas. Cada 5 salidas de alquiler en Valencia restan 4 h al día.
  const MEC_CUPO = ["Ali", "Carlos", "Hugo"];
  const HUECOS_MEC = 2, HORAS_CORTA = 4, SALIDAS_POR_HUECO = 5, HORAS_POR_SALIDAS = 4, SEDES_TALLER = ["Valencia"];
  const TIPOS_AUS = [["vacaciones", "Vacaciones", "🏖"], ["licencia", "Licencia", "📄"], ["baja", "Baja", "🩹"], ["ausencia", "Ausencia", "⛔"], ["horario", "Horario provisional", "🕕"]];
  const tipoAus = (v) => TIPOS_AUS.find((x) => x[0] === (v && v.tipo)) || TIPOS_AUS[0];
  const sinAc = (x) => String(x || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().trim();
  const esDe = (persona, m) => { const p = sinAc(persona), q = sinAc(m); return p === q || p.split(/\s+/)[0] === q; };
  // «Horario provisional» (tipo horario, en la tabla de vacaciones): unas fechas en que un mecánico trabaja con otro horario.
  // No es una ausencia: al contrario, ese mecánico trabaja esos días aunque tenga una licencia o vacaciones apuntadas.
  const esHorario = (v) => !!v && v.tipo === "horario";
  const horarioTempDe = (vacs, m, k) => (vacs || []).find((v) => esHorario(v) && !v.anulada && v.desde <= k && v.hasta >= k && esDe(v.persona, m) && Array.isArray(v.turnos) && v.turnos.length) || null;
  const ausenciaDe = (vacs, m, k) => (horarioTempDe(vacs, m, k) ? null : (vacs || []).find((v) => !esHorario(v) && !v.anulada && v.desde <= k && v.hasta >= k && esDe(v.persona, m)) || null);
  // Horarios provisionales conocidos (se van guardando al cargar vacaciones), para turnosDe(m, día)
  const H_TEMP = {};
  const fijarTemp = (vs) => { (vs || []).forEach((v) => { if (esHorario(v)) { if (v.anulada) delete H_TEMP[v.id]; else H_TEMP[v.id] = v; } }); };
  const cuentaCupo = (c) => ["taller", "garantia"].includes(c.tipo) && (c.estado || "programada") === "programada";
  // Una cita puede tener varios mecánicos: cada uno ocupa sus huecos (mecanico = el primero)
  const mecsDe = (c) => (c && Array.isArray(c.mecanicos) && c.mecanicos.length ? c.mecanicos : c && c.mecanico ? [c.mecanico] : []);
  const horasDeMec = (c, m) => (c.inicio && c.fin && !c.__sinFechas ? horasCita(m || null, new Date(c.inicio), new Date(c.fin), !!c.todo_dia) : Number(c.horas_estimadas) || 0);
  const enteras = (x) => Math.max(1, Math.ceil((Number(x) || 0) - 1e-6)); // horas enteras hacia arriba, mínimo 1
  const huecosMec = (c, m) => enteras(horasDeMec(c, m)); // horas que ocupa la cita a ese mecánico
  // Horas que ocupa la cita en total: las de cada mecánico que cuenta; sin mecánico, las suyas
  const huecosDe = (c) => { if (!cuentaCupo(c)) return 0; const ms = mecsDe(c); if (!ms.length) return enteras(horasDeMec(c, null));
    return ms.filter((m) => MEC_CUPO.includes(m)).reduce((t, m) => t + huecosMec(c, m), 0); };
  const horasJornada = (m, dia) => Math.round(turnosDe(m, dia).reduce((t, [a, b]) => t + (b - a), 0) / 60); // 8 h
  // Bloqueo de todo el día (o de 8 h o más): sin mecánico = taller cerrado (festivo); con mecánico = ese mecánico no está
  const bloqueoDia = (citas, k, m) => (citas || []).find((c) => c.tipo === "bloqueo" && (c.estado || "programada") === "programada" && keyD(new Date(c.inicio)) === k
    && (c.todo_dia || new Date(c.fin) - new Date(c.inicio) >= 8 * 3600e3) && (m ? c.mecanico === m : !c.mecanico)) || null;
  function cupoDia(k, citas, vacs, reservas, excluirId) {
    const cerrado = bloqueoDia(citas, k, null);
    const disp = cerrado ? [] : MEC_CUPO.filter((m) => !ausenciaDe(vacs, m, k) && !bloqueoDia(citas, k, m));
    const salidas = (reservas || []).filter((r) => r.activo !== false && r.salida_at && keyD(new Date(r.salida_at)) === k && SEDES_TALLER.includes(r.sede_salida)).length;
    const alq = Math.floor(salidas / SALIDAS_POR_HUECO) * HORAS_POR_SALIDAS; // horas que restan las salidas de alquiler
    const cap = Math.max(0, disp.reduce((t, m) => t + horasJornada(m, k), 0) - alq);
    const porMec = Object.fromEntries(MEC_CUPO.map((m) => [m, { disponible: disp.includes(m), cap: horasJornada(m, k), usado: 0, horas: 0, aus: ausenciaDe(vacs, m, k) || (bloqueoDia(citas, k, m) ? { tipo: "ausencia" } : cerrado ? { tipo: "ausencia" } : null) }]));
    let usado = 0;
    (citas || []).filter((c) => c.id !== excluirId && keyD(new Date(c.inicio)) === k).forEach((c) => { if (!cuentaCupo(c)) return; const ms = mecsDe(c);
      if (!ms.length) { usado += huecosDe(c); return; } ms.forEach((m) => { if (!porMec[m]) return; const n = huecosMec(c, m); usado += n; porMec[m].usado += n; porMec[m].horas += horasDeMec(c, m); }); });
    return { k, cap, usado, libres: cap - usado, disp, salidas, alq, porMec, cerrado: !!cerrado };
  }
  // ¿Cabe la cita? → { ok, txt, mecLibres }
  function comprobarCupo(info, c) {
    const n = huecosDe(c); if (!n || !info) return { ok: true, n };
    if (info.cerrado) return { ok: false, n, dia: true, txt: "Taller cerrado ese día (bloqueo de todo el día).", mecLibres: [] };
    const ms = mecsDe(c).filter((m) => MEC_CUPO.includes(m)), n1 = ms.length ? huecosMec(c, ms[0]) : n;
    const libresPara = info.disp.filter((m) => !ms.includes(m) && info.porMec[m].usado + n1 <= info.porMec[m].cap);
    for (const m of ms) { const pm = info.porMec[m], nm = huecosMec(c, m);
      if (!pm.disponible) return { ok: false, n, mec: m, txt: `${m} no está ese día (${tipoAus(pm.aus)[1].toLowerCase()}).`, mecLibres: info.usado + n <= info.cap ? libresPara : [] };
      if (pm.usado + nm > pm.cap) return { ok: false, n, mec: m, txt: `${m} no tiene horas: ya tiene ${pm.usado} de ${pm.cap} h ocupadas y esta cita ocupa ${nm} h.`, mecLibres: info.usado + n <= info.cap ? libresPara : [] }; }
    if (info.usado + n > info.cap) return { ok: false, n, dia: true, txt: `Día completo: ${info.usado} de ${info.cap} h ocupadas${info.alq ? ` (las ${info.salidas} salidas de alquiler restan ${info.alq} h)` : ""}${MEC_CUPO.length - info.disp.length ? ` · faltan ${MEC_CUPO.filter((m) => !info.disp.includes(m)).join(", ")}` : ""}.`, mecLibres: [] };
    if (!ms.length && !mecsDe(c).length && !libresPara.length) return { ok: false, n, dia: true, txt: "Ningún mecánico tiene horas para una cita así ese día.", mecLibres: [] };
    return { ok: true, n, mecLibres: libresPara };
  }
  // ¿Se puede MOVER (o cambiar de mecánico) una cita ya dada? Única condición: que ningún mecánico pase de sus horas del día
  // (8 h). Mover no añade trabajo, así que no mira el total del día. (Si el mecánico no está o el taller cierra, tampoco.)
  const fH = (x) => String(Math.round(x * 100) / 100).replace(".", ",");
  // «orig» es la cita tal como estaba: solo se frena lo que AUMENTA la carga de un mecánico por encima de sus horas.
  // Mover o acortar sin añadir horas nunca se frena, aunque ese día ya estuviera pasado (p. ej. por una cita forzada).
  function comprobarMover(info, c, orig) {
    if (!cuentaCupo(c) || !info) return { ok: true };
    const mismoDia = orig && cuentaCupo(orig) && orig.inicio && keyD(new Date(orig.inicio)) === info.k;
    const antesDe = (m) => (mismoDia && mecsDe(orig).includes(m) ? huecosMec(orig, m) : 0);
    if (info.cerrado && !mismoDia) return { ok: false, txt: "Taller cerrado ese día (bloqueo de todo el día)." };
    for (const m of mecsDe(c).filter((x) => MEC_CUPO.includes(x))) { const pm = info.porMec[m], hm2 = huecosMec(c, m), antes = pm.usado + antesDe(m), despues = pm.usado + hm2;
      if (!pm.disponible && !antesDe(m)) return { ok: false, mec: m, txt: `${m} no está ese día (${tipoAus(pm.aus)[1].toLowerCase()}).` };
      if (despues > pm.cap && despues > antes) return { ok: false, mec: m, txt: `${m} pasaría de ${pm.cap} h ese día: ya tiene ${fH(pm.usado)} h y esta cita ocupa ${fH(hm2)} h.` }; }
    return { ok: true };
  }
  // Carga lo necesario para calcular los cupos entre dos días (ambos incluidos)
  async function cupoRango(desdeK, hastaK) {
    const a = deKey(desdeK), b = addD(deKey(hastaK), 1);
    const [c, v, r] = await Promise.all([
      sb().from("citas").select("id,inicio,fin,todo_dia,tipo,mecanico,mecanicos,estado,horas_estimadas").gte("inicio", a.toISOString()).lt("inicio", b.toISOString()).limit(2000),
      sb().from("vacaciones").select("*").eq("anulada", false).lte("desde", hastaK).gte("hasta", desdeK).limit(500),
      sb().from("hq_reservas").select("id,salida_at,sede_salida,activo").eq("activo", true).gte("salida_at", a.toISOString()).lt("salida_at", b.toISOString()).limit(3000)]);
    const C = (c && c.data) || [], V = (v && v.data) || [], R = (r && r.data) || []; fijarTemp(V);
    return { de: (k, excl) => cupoDia(k, C, V, R, excl) };
  }
  const resumenCupo = (i) => i.cerrado ? "Taller cerrado (bloqueo de todo el día)" : `${i.libres > 0 ? i.libres : 0} de ${i.cap} h libres${i.alq ? ` · ${i.salidas} salidas de alquiler (−${i.alq} h)` : ""}${MEC_CUPO.length - i.disp.length ? ` · faltan ${MEC_CUPO.filter((m) => !i.disp.includes(m)).map((m) => `${m} (${tipoAus(i.porMec[m].aus)[1].toLowerCase()})`).join(", ")}` : ""}`;
  const colorMec = (m) => (MECANICOS.find((x) => x[0] === m) || [null, SIN_MEC])[1];
  const TIPOS = [["taller", "Cita de taller", "🔧"], ["garantia", "Garantía", "🛡"], ["recogida", "Recogida / entrega", "🚐"], ["entrega_vn", "Entrega vehículo nuevo", "🔑"], ["llamada", "Llamada", "📞"], ["bloqueo", "Bloqueo / cerrado", "⛔"], ["otro", "Otro", "•"]];
  const tipoL = (k) => (TIPOS.find((t) => t[0] === k) || [k, k || "—", "•"]);
  const ESTADOS = { programada: ["Programada", "azul"], realizada: ["Realizada", "verde"], no_presentado: ["No se presentó", "rojo"], anulada: ["Anulada", "gris"] };
  const H0 = 6, H1 = 19, PX = 48, SNAP = 15, GUT = 52;           // cuadrícula de 6:00 a 19:00, 48 px por hora
  const TURNOS = [[8 * 60, 14 * 60], [15 * 60, 17 * 60]];          // horario general del taller, lunes a viernes
  // Horario de cada mecánico (lunes a viernes). Quien no aparece aquí hace el general (8–14 y 15–17).
  const HORARIOS = { Carlos: [[6 * 60, 14 * 60]] };
  const TURNOS_TODOS = [[6 * 60, 14 * 60], [15 * 60, 17 * 60]];    // cuando no hay mecánico: cualquiera de los horarios
  // dia (Date o "aaaa-mm-dd"), si se da: aplica el horario provisional del mecánico para ese día, si lo tiene
  const COMIDA = [14 * 60, 15 * 60]; // franja de comida: no se trabaja (ya está fuera de todos los turnos)
  // Quita la comida de unos tramos (p. ej. un horario provisional de 8 a 17 pasa a 8–14 y 15–17)
  const sinComida = (t) => t.flatMap(([a, b]) => (b <= COMIDA[0] || a >= COMIDA[1] ? [[a, b]] : [[a, COMIDA[0]], [COMIDA[1], b]].filter(([x, y]) => y > x)));
  const turnosDe = (m, dia) => { if (m && dia) { const k = typeof dia === "string" ? dia : keyD(dia);
      const t = Object.values(H_TEMP).find((v) => !v.anulada && v.desde <= k && v.hasta >= k && esDe(v.persona, m) && Array.isArray(v.turnos) && v.turnos.length); if (t) return sinComida(t.turnos); }
    return m ? HORARIOS[m] || TURNOS : TURNOS_TODOS; };
  // Minutos de trabajo del mecánico entre a y b (minutos del día), descontando la parada de mediodía
  const minTrabajo = (m, a, b, dia) => turnosDe(m, dia).reduce((t, [x, y]) => t + Math.max(0, Math.min(b, y) - Math.max(a, x)), 0);
  // Horas de trabajo de una cita = su duración dentro del horario del mecánico (sin la parada de mediodía).
  // Todo el día = la jornada entera. Si no cae nada dentro del horario, la duración tal cual. (Igual que cita_horas_trabajo en la base de datos.)
  const horasCita = (m, ini, fin, todo) => { if (todo) return minTrabajo(m, 0, 24 * 60, ini) / 60; const a = ini.getHours() * 60 + ini.getMinutes();
    const b = fin.toDateString() !== ini.toDateString() ? 24 * 60 : fin.getHours() * 60 + fin.getMinutes(); const w = minTrabajo(m, a, b, ini);
    return Math.round((w > 0 ? w : Math.max(0, (fin - ini) / 60000)) / 60 * 100) / 100; };
  // Minuto de fin para que una cita que empieza en a (minutos del día) tenga h horas de trabajo (salta la parada; tope: fin de la jornada)
  const finParaHoras = (m, a, h, dia) => { const t = turnosDe(m, dia), tope = t[t.length - 1][1]; if (!(h > 0)) return a + 120; if (a >= tope) return Math.min(24 * 60 - 15, a + Math.round(h * 60));
    let e = a; while (e < tope && minTrabajo(m, a, e, dia) < h * 60) e += SNAP; return e; };
  // Los dos huecos del día de un mecánico: la jornada partida por la mitad de las horas de trabajo (Carlos 6–10 y 10–14; Ali y Hugo 8–12 y 12–17)
  const bloquesDe = (m, dia) => { const t = turnosDe(m || "Ali", dia), ini = t[0][0], fin = t[t.length - 1][1], mitad = minTrabajo(m || "Ali", ini, fin, dia) / 2;
    let corte = ini; while (corte < fin && minTrabajo(m || "Ali", ini, corte, dia) < mitad) corte += SNAP; return [[ini, corte], [corte, fin]]; };
  const DUR_DEF = 120;                                             // duración por defecto: 2 horas
  const DIAS = ["domingo", "lunes", "martes", "miércoles", "jueves", "viernes", "sábado"];
  const DIAS_C = ["dom", "lun", "mar", "mié", "jue", "vie", "sáb"];
  const MESES = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"];

  // ---------- fechas ----------
  const d0 = (d) => { const x = new Date(d); x.setHours(0, 0, 0, 0); return x; };
  const addD = (d, n) => { const x = new Date(d); x.setDate(x.getDate() + n); return x; };
  const lunes = (d) => { const x = d0(d); return addD(x, -((x.getDay() + 6) % 7)); };
  const mismo = (a, b) => a && b && a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
  const keyD = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  const deKey = (k) => { const [y, m, dd] = String(k).split("-").map(Number); return new Date(y, m - 1, dd); };
  const hm = (d) => `${d.getHours()}:${pad(d.getMinutes())}`;
  const minDe = (d) => d.getHours() * 60 + d.getMinutes();
  const conMin = (dia, m) => { const x = d0(dia); x.setMinutes(m); return x; };
  const laborable = (d) => d.getDay() >= 1 && d.getDay() <= 5;
  // Dentro del horario: empieza y acaba dentro de la jornada del mecánico (la parada de mediodía puede quedar en medio)
  const enHorario = (ini, fin, mec) => { if (!laborable(ini) || !mismo(ini, new Date(fin - 1))) return false; const a = minDe(ini), b = minDe(new Date(fin)) || 24 * 60, t = turnosDe(mec, ini);
    return b > a && t.some(([x, y]) => a >= x && a < y) && t.some(([x, y]) => b > x && b <= y); };
  const txtTurnos = (t) => t.map(([a, b]) => `${a / 60 | 0}${a % 60 ? ":" + pad(a % 60) : ""}–${b / 60 | 0}${b % 60 ? ":" + pad(b % 60) : ""}`).join(" y ");
  const txtHora = (m) => `${Math.floor(m / 60)}:${pad(m % 60)}`;
  const fCorta = (d) => `${DIAS_C[d.getDay()]} ${d.getDate()}/${d.getMonth() + 1}`;

  // ---------- textos de una cita ----------
  const nomCita = (c) => (c.cliente ? nombreCli(c.cliente) : c.titulo || tipoL(c.tipo)[1]);
  const vehCita = (c) => (c.vehiculo ? vehTxt(c.vehiculo) : "");
  const horaCita = (c) => (c.todo_dia ? "Todo el día" : `${hm(new Date(c.inicio))}–${hm(new Date(c.fin))}`);
  const resumenCita = (c) => [horaCita(c), nomCita(c), vehCita(c), mecsDe(c).join(" + ") || "Sin mecánico", tipoL(c.tipo)[1], c.garantia ? c.garantia.numero : "", c.titulo && c.cliente ? c.titulo : ""].filter(Boolean).join(" · ");
  const nomPila = (c) => String((c && c.nombre) || "").trim().split(/\s+/)[0] || "";
  const msgRecordatorio = (c) => { const d = new Date(c.inicio); const v = c.vehiculo ? asVeh(c.vehiculo) : null;
    return `Hola ${nomPila(c.cliente)}, te recordamos tu cita en el taller de AC·LLAR${v && v.modelo ? " para tu " + [v.modelo, v.matricula ? normMat(v.matricula) : null].filter(Boolean).join(" · ") : ""}: ${DIAS[d.getDay()]} ${pad(d.getDate())}/${pad(d.getMonth() + 1)}${c.todo_dia ? "" : " a las " + hm(d)}. Si no puedes venir, avísanos por aquí. ¡Gracias!`; };

  // ---------- «Trabajo a realizar»: el texto de la consulta en puntos, sin perder nada ----------
  // Quita solo el ruido (saludos, despedidas, cabeceras de email, «Enviado desde mi…»), separa por líneas y viñetas
  // y parte los párrafos largos en frases. No resume ni reescribe: cada dato del texto original queda en algún punto.
  const RUIDO = [/^(de|from|enviado|sent|para|to|asunto|subject|cc|fecha|date)\s*:/i, /^enviado desde mi/i, /^sent from my/i, /^-{2,}\s*(mensaje|original|forwarded)/i,
    /^(hola|buen(os|as)? (d[ií]as|tardes|noches)|buenas|saludos|un saludo|un cordial saludo|saludos cordiales|gracias|muchas gracias|mil gracias|atentamente|un abrazo|quedo a la espera\.?|quedo atent[oa]\.?)[\s,.!¡]*$/i];
  const VINETA = /^\s*(?:[•·▪◦●○\-–—*]|o(?=\s)|\d{1,2}[.)]|[a-z][.)])\s*/i;
  function aItems(texto) {
    const out = []; if (!texto) return out;
    const lineas = String(texto).replace(/\r/g, "").replace(/\u00a0/g, " ").split("\n");
    lineas.forEach((l0) => {
      const crudo = l0.replace(/\t/g, " "); let l = crudo.trim(); if (!l) return;
      if (RUIDO.some((re) => re.test(l))) return;
      l = l.replace(/^(?:(?:hola\b|buen(?:os|as)? (?:d[ií]as|tardes|noches)\b|buenas(?=\s*[,.!])|qu[eé] tal(?=\s*[,.!?]))[\s,.!?¡]*)+/i, "").trim(); if (!l) return;
      const sub = /^\s*o\s/.test(crudo) || /^\s{2,}[•·▪◦●○\-–—*]/.test(crudo) || /^\s*[◦○]/.test(crudo);
      const vin = VINETA.test(l); if (vin) l = l.replace(VINETA, "").trim(); if (!l) return;
      if (!vin && l.length <= 60 && /:$/.test(l)) { out.push({ t: l.replace(/:$/, ""), cab: true }); return; }
      const frases = !vin && l.length > 160 ? l.split(/(?<=[.!?])\s+(?=[¿¡A-ZÁÉÍÓÚÑ0-9])/) : [l];
      frases.forEach((f) => { f = f.trim(); if (f) out.push({ t: f, sub: sub && out.length > 0 }); });
    });
    return out;
  }

  // Reparto en carriles de las citas que se solapan dentro de una columna
  function carriles(lista) {
    const xs = lista.slice().sort((a, b) => a._s - b._s || b._e - a._e);
    let grupo = [], fin = -1;
    const cerrar = () => { const ends = []; grupo.forEach((e) => { let l = ends.findIndex((x) => x <= e._s); if (l < 0) { l = ends.length; ends.push(e._e); } else ends[l] = e._e; e._l = l; }); grupo.forEach((e) => { e._n = ends.length; }); };
    xs.forEach((e) => { if (grupo.length && e._s >= fin) { cerrar(); grupo = []; fin = -1; } grupo.push(e); fin = Math.max(fin, e._e); });
    if (grupo.length) cerrar();
    return xs;
  }

  // ---------- estilos de una cita ----------
  const estiloCita = (c) => {
    const ms = mecsDe(c), col = c.tipo === "bloqueo" ? "#475569" : colorMec(c.mecanico);
    const s = { background: ms.length > 1 && c.tipo !== "bloqueo" ? `linear-gradient(90deg, ${ms.map((m, i) => `${colorMec(m)} ${(i * 100) / ms.length}% ${((i + 1) * 100) / ms.length}%`).join(", ")})` : col, color: "#fff", borderLeft: `4px solid rgba(0,0,0,.25)` };
    if (c.tipo === "bloqueo") s.background = `repeating-linear-gradient(45deg, #64748B, #64748B 6px, #475569 6px, #475569 12px)`;
    if (c.estado === "realizada") { s.opacity = 0.55; }
    if (c.estado === "no_presentado") { s.background = `repeating-linear-gradient(45deg, ${col}, ${col} 6px, #B91C1C 6px, #B91C1C 9px)`; }
    if (c.estado === "anulada") { s.opacity = 0.4; s.textDecoration = "line-through"; s.background = "#94A3B8"; }
    return s;
  };
  const marca = (c) => (c.estado === "realizada" ? "✓ " : c.estado === "no_presentado" ? "✗ " : c.estado === "anulada" ? "Anulada · " : "");

  // =====================================================================
  //  Cuadrícula de horas (vistas Día y Semana)
  // =====================================================================
  function Cuadricula({ T, cols, citas, colDe, onCrear, onMover, onEstirar, onAbrir, ro }) {
    const ref = useRef(null);
    const [drag, setDrag] = useState(null); const dragR = useRef(null);
    const alto = (H1 - H0) * PX;
    const snapM = (y, modo) => { const m = H0 * 60 + (y / PX) * 60; const f = modo === "ceil" ? Math.ceil : modo === "round" ? Math.round : Math.floor; return Math.max(H0 * 60, Math.min(H1 * 60, f(m / SNAP) * SNAP)); };
    const pos = (e) => { const r = ref.current.getBoundingClientRect(); const ancho = (r.width - GUT) / cols.length; const ci = Math.max(0, Math.min(cols.length - 1, Math.floor((e.clientX - r.left - GUT) / ancho))); return { ci, y: Math.max(0, Math.min(alto, e.clientY - r.top)) }; };
    const set = (x) => { dragR.current = x; setDrag(x); };
    useEffect(() => {
      if (!drag) return;
      const mover = (e) => { const d = dragR.current; if (!d) return; const p = pos(e);
        if (d.modo === "crear") set({ ...d, m1: Math.max(d.m0 + SNAP, snapM(p.y, "ceil")), movido: d.movido || Math.abs(p.y - d.y0) > 4 });
        else if (d.modo === "mover") { const dm = Math.round(((p.y - d.y0) / PX) * 60 / SNAP) * SNAP; set({ ...d, dm, ci: p.ci, movido: d.movido || Math.abs(p.y - d.y0) > 4 || p.ci !== d.ci0 }); }
        else if (d.modo === "estirar") set({ ...d, m1: Math.max(d.s + SNAP, snapM(p.y, "round")), movido: true }); };
      const soltar = () => { const d = dragR.current; set(null); if (!d) return;
        if (d.modo === "crear") onCrear(cols[d.ci], d.m0, d.movido ? d.m1 : d.m0 + DUR_DEF);
        else if (d.modo === "mover") { if (!d.movido) onAbrir(d.c); else onMover(d.c, cols[d.ci], d.s + d.dm, cols[d.ci0]); }
        else if (d.modo === "estirar") onEstirar(d.c, d.m1); };
      window.addEventListener("pointermove", mover); window.addEventListener("pointerup", soltar);
      return () => { window.removeEventListener("pointermove", mover); window.removeEventListener("pointerup", soltar); };
    }, [!!drag]);
    const ahora = new Date();
    const porCol = cols.map(() => []);
    citas.forEach((c) => { if (c.todo_dia) return; const i = new Date(c.inicio), f = new Date(c.fin);
      const s = minDe(i), e = mismo(i, f) ? minDe(f) : 24 * 60; [].concat(colDe(c)).forEach((ci) => { if (ci >= 0) porCol[ci].push({ ...c, _s: s, _e: Math.max(e, s + SNAP) }); }); });
    const ancho = `calc((100% - ${GUT}px) / ${cols.length})`;
    const izq = (ci) => `calc(${GUT}px + (100% - ${GUT}px) * ${ci} / ${cols.length})`;
    const topDe = (m) => ((Math.max(m, H0 * 60) - H0 * 60) / 60) * PX;
    const bloque = (c, ci, s, e, fantasma) => {
      const top = topDe(s), hgt = Math.max(16, topDe(Math.min(e, H1 * 60)) - top);
      const w = `calc((100% - ${GUT}px) / ${cols.length} / ${c._n || 1} - 3px)`;
      const left = `calc(${GUT}px + (100% - ${GUT}px) * ${ci} / ${cols.length} + (100% - ${GUT}px) / ${cols.length} / ${c._n || 1} * ${c._l || 0} + 1px)`;
      return h("div", { key: (fantasma ? "f-" : "") + c.id, "data-cal-cita": fantasma ? undefined : c.id, title: resumenCita(c),
        onPointerDown: fantasma || ro ? undefined : (e) => { if (e.button !== 0) return; e.preventDefault(); e.stopPropagation(); const p = pos(e); set({ modo: "mover", c, s: c._s, dm: 0, ci0: ci, ci, y0: p.y, movido: false }); },
        onClick: ro && !fantasma ? () => onAbrir(c) : undefined,
        style: { position: "absolute", top: top + "px", height: hgt + "px", left, width: w, borderRadius: "7px", padding: "2px 6px", boxSizing: "border-box", overflow: "hidden", fontSize: "11.5px", lineHeight: 1.25, cursor: "grab", userSelect: "none", zIndex: fantasma ? 5 : 2,
          boxShadow: fantasma ? "0 6px 18px rgba(15,27,46,.35)" : "0 1px 2px rgba(15,27,46,.2)", ...estiloCita(c), ...(fantasma ? { opacity: 0.85 } : drag && drag.c && drag.c.id === c.id && drag.movido ? { opacity: 0.25 } : {}) } },
        h("div", { style: { fontWeight: 800, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" } }, marca(c), txtHora(s), " ", nomCita(c)),
        hgt > 30 ? h("div", { style: { whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis", opacity: 0.95 } }, [vehCita(c), c.garantia && c.garantia.numero].filter(Boolean).join(" · ") || tipoL(c.tipo)[1]) : null,
        hgt > 46 && mecsDe(c).length ? h("div", { style: { fontSize: "10.5px", opacity: 0.9 } }, mecsDe(c).join(" + ")) : null,
        fantasma || ro ? null : h("div", { "data-cal-estirar": c.id, onPointerDown: (e) => { if (e.button !== 0) return; e.preventDefault(); e.stopPropagation(); set({ modo: "estirar", c, s: c._s, m1: c._e }); },
          style: { position: "absolute", left: 0, right: 0, bottom: 0, height: "7px", cursor: "ns-resize" } }));
    };
    let fantasma = null;
    if (drag && drag.modo === "mover" && drag.movido) { const c = drag.c; const dur = c._e - c._s; fantasma = bloque({ ...c, _n: 1, _l: 0 }, drag.ci, c._s + drag.dm, c._s + drag.dm + dur, true); }
    if (drag && drag.modo === "estirar") { const c = drag.c; fantasma = bloque({ ...c }, cols.findIndex((x, i) => porCol[i].some((y) => y.id === c.id)), c._s, drag.m1, true); }
    return h("div", { style: { position: "relative" } },
      h("div", { ref, "data-cal-grid": "1", style: { position: "relative", height: alto + "px", userSelect: "none", touchAction: "none" } },
        // franjas de horario y líneas de hora
        cols.map((col, ci) => h("div", { key: "bg" + ci, "data-cal-col": ci, onPointerDown: (e) => { if (e.button !== 0 || ro) return; e.preventDefault(); const p = pos(e); const m0 = snapM(p.y); set({ modo: "crear", ci: p.ci, m0, m1: m0 + SNAP, y0: p.y, movido: false }); },
          style: { position: "absolute", top: 0, bottom: 0, left: izq(ci), width: ancho, borderLeft: `1px solid ${T.border}`, cursor: ro ? "default" : "cell", background: laborable(col.dia) ? "#EDF0F5" : "#E4E8EF" } },
          laborable(col.dia) ? turnosDe(col.mec, col.dia).map(([a, b]) => h("div", { key: a, "data-cal-turno": `${a}-${b}`, style: { position: "absolute", left: 0, right: 0, top: topDe(a) + "px", height: topDe(b) - topDe(a) + "px", background: T.surface } })) : null)),
        Array.from({ length: H1 - H0 + 1 }, (_, i) => h("div", { key: "h" + i, style: { position: "absolute", left: 0, right: 0, top: i * PX + "px", borderTop: `1px solid ${i === 0 ? "transparent" : T.border}`, pointerEvents: "none" } },
          h("span", { style: { position: "absolute", left: "6px", top: "-8px", fontSize: "11px", color: T.inkSoft, background: T.surface, padding: "0 3px" } }, i === 0 ? "" : `${H0 + i}:00`))),
        Array.from({ length: H1 - H0 }, (_, i) => h("div", { key: "m" + i, style: { position: "absolute", left: GUT + "px", right: 0, top: i * PX + PX / 2 + "px", borderTop: `1px dashed ${T.border}`, opacity: 0.6, pointerEvents: "none" } })),
        // ahora
        cols.map((col, ci) => mismo(col.dia, ahora) && minDe(ahora) >= H0 * 60 && minDe(ahora) <= H1 * 60 ? h("div", { key: "now" + ci, style: { position: "absolute", left: izq(ci), width: ancho, top: topDe(minDe(ahora)) + "px", borderTop: "2px solid #DC2626", zIndex: 4, pointerEvents: "none" } },
          h("span", { style: { position: "absolute", left: "-5px", top: "-6px", width: "10px", height: "10px", borderRadius: "50%", background: "#DC2626" } })) : null),
        // citas
        porCol.map((lista, ci) => carriles(lista).map((c) => bloque(c, ci, c._s, c._e))),
        // franja de comida (14:00–15:00): nadie trabaja; va por encima de las citas, que quedan partidas (13–17 = 13–14 y 15–17)
        cols.map((col, ci) => laborable(col.dia) && COMIDA[1] > H0 * 60 && COMIDA[0] < H1 * 60 ? h("div", { key: "comida" + ci, "data-cal-comida": ci, title: "Comida (14:00–15:00): no se trabaja. Las horas de las citas no cuentan esta franja.",
          style: { position: "absolute", left: izq(ci), width: ancho, top: topDe(COMIDA[0]) + "px", height: topDe(COMIDA[1]) - topDe(COMIDA[0]) + "px", zIndex: 3, pointerEvents: "none", boxSizing: "border-box",
            background: "repeating-linear-gradient(135deg, rgba(228,232,239,.94) 0 7px, rgba(214,219,228,.94) 7px 14px)", borderTop: `1px solid ${T.border}`, borderBottom: `1px solid ${T.border}`,
            display: "flex", alignItems: "center", justifyContent: "center", fontSize: "11px", fontWeight: 800, color: T.inkSoft, letterSpacing: ".04em" } }, "🍽 COMIDA") : null),
        fantasma,
        drag && drag.modo === "crear" ? h("div", { style: { position: "absolute", left: izq(drag.ci), width: ancho, top: topDe(drag.m0) + "px", height: topDe(drag.m1) - topDe(drag.m0) + "px", background: "rgba(59,91,255,.18)", border: `2px solid ${T.rust}`, borderRadius: "7px", boxSizing: "border-box", zIndex: 6, pointerEvents: "none", fontSize: "11.5px", fontWeight: 800, color: T.rust, padding: "2px 6px" } },
          `${txtHora(drag.m0)}–${txtHora(drag.movido ? drag.m1 : drag.m0 + DUR_DEF)}`) : null));
  }

  // Marca de un día (entrega, vacaciones, salida o devolución de alquiler): { k, dia, orden, txt, corto, title, color, bg, attr, onClick }
  const Extra = ({ x, corto, ancho }) => h("button", { key: x.k, ...(x.attr || {}), title: x.title, onClick: x.onClick,
    style: { border: `1px ${x.solido ? "solid" : "dashed"} ${x.color}`, background: x.bg, color: x.color, borderRadius: "6px", padding: corto ? "1px 5px" : "2px 6px", fontSize: corto ? "11px" : "11.5px", fontWeight: 800, textAlign: "left", cursor: "pointer", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis", maxWidth: ancho || "100%" } }, corto ? x.corto || x.txt : x.txt);
  // Fila de citas de todo el día y marcas del día. En la vista Día (columnas = mecánicos) las marcas van en una sola franja.
  function FilaTodoDia({ T, cols, citas, extras, colDe, onAbrir, unaFila }) {
    const colEx = (x) => cols.findIndex((c) => keyD(c.dia) === x.dia);
    const hay = citas.some((c) => c.todo_dia && colDe(c) >= 0) || extras.some((x) => colEx(x) >= 0);
    if (!hay) return null;
    const exDia = unaFila ? extras.filter((x) => colEx(x) >= 0) : [];
    return h("div", { style: { borderBottom: `1px solid ${T.border}`, background: T.surface } },
      unaFila && exDia.length ? h("div", { "data-cal-franja": "1", style: { display: "grid", gridTemplateColumns: `${GUT}px 1fr`, borderBottom: `1px solid ${T.border}` } },
        h("div", { style: { fontSize: "10.5px", color: T.inkSoft, padding: "4px", alignSelf: "center" } }, "Del día"),
        h("div", { style: { display: "flex", flexWrap: "wrap", gap: "3px", padding: "3px", borderLeft: `1px solid ${T.border}` } }, exDia.map((x) => h(Extra, { key: x.k, x, ancho: "320px" })))) : null,
      h("div", { style: { display: "grid", gridTemplateColumns: `${GUT}px repeat(${cols.length}, 1fr)` } },
        h("div", { style: { fontSize: "10.5px", color: T.inkSoft, padding: "4px", alignSelf: "center" } }, "Todo el día"),
        cols.map((col, ci) => h("div", { key: ci, style: { borderLeft: `1px solid ${T.border}`, padding: "3px", display: "flex", flexDirection: "column", gap: "2px", minWidth: 0 } },
          citas.filter((c) => c.todo_dia && colDe(c) === ci).map((c) => h("button", { key: c.id, "data-cal-cita": c.id, title: resumenCita(c), onClick: () => onAbrir(c), style: { border: "none", borderRadius: "6px", padding: "2px 6px", fontSize: "11.5px", fontWeight: 700, textAlign: "left", cursor: "pointer", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis", ...estiloCita(c) } }, marca(c), nomCita(c))),
          unaFila ? null : extras.filter((x) => colEx(x) === ci).map((x) => h(Extra, { key: x.k, x }))))));
  }

  // =====================================================================
  //  Vista Mes
  // =====================================================================
  function VistaMes({ T, fecha, citas, extras, onDia, onAbrir, onNueva, onMoverDia, ro, cupoChip }) {
    const ini = lunes(new Date(fecha.getFullYear(), fecha.getMonth(), 1));
    const dias = Array.from({ length: 42 }, (_, i) => addD(ini, i));
    const hoy = new Date();
    const [sobre, setSobre] = useState(null);
    return h("div", { "data-cal-mes": "1", style: { border: `1px solid ${T.border}`, borderRadius: "12px", overflow: "hidden", background: T.surface } },
      h("div", { style: { display: "grid", gridTemplateColumns: "repeat(7, 1fr)", borderBottom: `1px solid ${T.border}` } }, ["lun", "mar", "mié", "jue", "vie", "sáb", "dom"].map((d) => h("div", { key: d, style: { padding: "6px", fontSize: "11px", fontWeight: 800, color: T.inkSoft, textTransform: "uppercase", textAlign: "center" } }, d))),
      h("div", { style: { display: "grid", gridTemplateColumns: "repeat(7, 1fr)", gridAutoRows: "minmax(108px, auto)" } },
        dias.map((d) => { const k = keyD(d); const xs = citas.filter((c) => mismo(new Date(c.inicio), d)).sort((a, b) => (b.todo_dia - a.todo_dia) || new Date(a.inicio) - new Date(b.inicio));
          const en = extras.filter((x) => x.dia === k); const otros = d.getMonth() !== fecha.getMonth(); const MAX = 5; const todos = [...en.map((x) => ({ _ex: x })), ...xs];
          return h("div", { key: k, "data-cal-dia": k, onDoubleClick: (e) => { if (e.target === e.currentTarget && !ro) onNueva(d); },
            onDragOver: (e) => { e.preventDefault(); setSobre(k); }, onDragLeave: () => setSobre((s) => (s === k ? null : s)), onDrop: (e) => { e.preventDefault(); setSobre(null); const id = e.dataTransfer.getData("text/plain"); if (id) onMoverDia(id, d); },
            style: { borderRight: `1px solid ${T.border}`, borderBottom: `1px solid ${T.border}`, padding: "4px", display: "flex", flexDirection: "column", gap: "2px", minWidth: 0, background: sobre === k ? "#EEF2FF" : !laborable(d) ? "#F5F7FB" : T.surface, opacity: otros ? 0.55 : 1 } },
            h("div", { style: { display: "flex", alignItems: "center", justifyContent: "space-between", gap: "4px" } },
              h("button", { onClick: () => onDia(d), style: { border: "none", cursor: "pointer", fontSize: "12px", fontWeight: 800, borderRadius: "50%", width: "24px", height: "24px", background: mismo(d, hoy) ? T.rust : "transparent", color: mismo(d, hoy) ? "#fff" : T.ink } }, d.getDate()),
              cupoChip && !otros && d.getDay() > 0 && d.getDay() < 6 ? cupoChip(d) : null),
            todos.slice(0, MAX).map((x) => x._ex
              ? h(Extra, { key: x._ex.k, x: x._ex, corto: true })
              : h("div", { key: x.id, "data-cal-cita": x.id, draggable: !ro, onDragStart: (e) => e.dataTransfer.setData("text/plain", x.id), onClick: () => onAbrir(x), title: resumenCita(x),
                  style: { display: "flex", gap: "4px", alignItems: "center", borderRadius: "5px", padding: "1px 5px", fontSize: "11px", cursor: "pointer", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis", ...(x.todo_dia ? estiloCita(x) : { color: T.ink, opacity: x.estado === "anulada" ? 0.45 : 1, textDecoration: x.estado === "anulada" ? "line-through" : "none" }) } },
                  x.todo_dia ? null : h("span", { style: { width: "8px", height: "8px", borderRadius: "50%", background: x.tipo === "bloqueo" ? "#475569" : colorMec(x.mecanico), flex: "0 0 auto" } }),
                  h("span", { style: { overflow: "hidden", textOverflow: "ellipsis" } }, marca(x), x.todo_dia ? "" : hm(new Date(x.inicio)) + " ", h("b", null, nomCita(x))))),
            todos.length > MAX ? h("button", { onClick: () => onDia(d), style: { border: "none", background: "transparent", color: T.inkSoft, fontSize: "11px", fontWeight: 800, textAlign: "left", cursor: "pointer", padding: "0 4px" } }, `+${todos.length - MAX} más`) : null); })));
  }

  // =====================================================================
  //  Vista Agenda (lista) — también para los resultados del buscador
  // =====================================================================
  function VistaAgenda({ T, citas, extras, onAbrir, vacio, desde }) {
    const grupos = {};
    citas.forEach((c) => { const k = keyD(new Date(c.inicio)); (grupos[k] = grupos[k] || { c: [], e: [] }).c.push(c); });
    (extras || []).forEach((x) => { if (desde && x.dia < desde) return; (grupos[x.dia] = grupos[x.dia] || { c: [], e: [] }).e.push(x); });
    const ks = Object.keys(grupos).sort();
    if (!ks.length) return h("div", { style: { padding: "40px", textAlign: "center", color: T.inkSoft, border: `1px dashed ${T.border}`, borderRadius: "12px", background: T.surface } }, vacio || "No hay citas.");
    const hoy = new Date();
    return h("div", { "data-cal-agenda": "1", style: { border: `1px solid ${T.border}`, borderRadius: "12px", background: T.surface, overflow: "hidden" } },
      ks.map((k) => { const d = deKey(k); const g = grupos[k];
        return h("div", { key: k, style: { display: "grid", gridTemplateColumns: "130px 1fr", borderTop: `1px solid ${T.border}` } },
          h("div", { style: { padding: "10px 12px", fontWeight: 800, fontSize: "13px", color: mismo(d, hoy) ? T.rust : T.ink } }, `${DIAS[d.getDay()]} ${d.getDate()}`, h("div", { style: { fontSize: "11.5px", color: T.inkSoft, fontWeight: 600 } }, `${MESES[d.getMonth()]} ${d.getFullYear()}`)),
          h("div", null,
            g.e.map((x) => h("button", { key: x.k, ...(x.attr || {}), title: x.title, onClick: x.onClick, style: { display: "flex", width: "100%", gap: "10px", alignItems: "center", padding: "7px 12px", border: "none", borderBottom: `1px solid ${T.border}`, background: x.bg, cursor: "pointer", textAlign: "left", fontSize: "13px", color: x.color, fontWeight: 700 } }, x.largo || x.txt)),
            g.c.sort((a, b) => (b.todo_dia - a.todo_dia) || new Date(a.inicio) - new Date(b.inicio)).map((c) => h("button", { key: c.id, "data-cal-cita": c.id, onClick: () => onAbrir(c),
              style: { display: "grid", gridTemplateColumns: "110px 14px 1fr auto", width: "100%", gap: "10px", alignItems: "center", padding: "8px 12px", border: "none", borderBottom: `1px solid ${T.border}`, background: "transparent", cursor: "pointer", textAlign: "left", fontSize: "13px", color: T.ink, opacity: c.estado === "anulada" ? 0.5 : 1 } },
              h("span", { style: { fontWeight: 700 } }, horaCita(c)),
              h("span", { style: { width: "12px", height: "12px", borderRadius: "50%", background: c.tipo === "bloqueo" ? "#475569" : colorMec(c.mecanico) } }),
              h("span", { style: { minWidth: 0 } }, h("b", { style: { textDecoration: c.estado === "anulada" ? "line-through" : "none" } }, nomCita(c)), " ", h("span", { style: { color: T.inkSoft } }, [vehCita(c), c.garantia && c.garantia.numero, tipoL(c.tipo)[1], c.mecanico || "sin mecánico"].filter(Boolean).join(" · "))),
              ESTADOS[c.estado] && c.estado !== "programada" ? h(Chip, { c: ESTADOS[c.estado][1] }, ESTADOS[c.estado][0]) : h("span"))))); }));
  }

  // =====================================================================
  //  Mini calendario
  // =====================================================================
  function MiniMes({ T, fecha, onElegir, marcados }) {
    const [ver, setVer] = useState(() => new Date(fecha.getFullYear(), fecha.getMonth(), 1));
    useEffect(() => { setVer(new Date(fecha.getFullYear(), fecha.getMonth(), 1)); }, [fecha.getFullYear(), fecha.getMonth()]);
    const ini = lunes(ver); const hoy = new Date();
    return h("div", { style: { fontSize: "12px" } },
      h("div", { style: { display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "4px" } },
        h("b", null, `${MESES[ver.getMonth()].charAt(0).toUpperCase() + MESES[ver.getMonth()].slice(1)} ${ver.getFullYear()}`),
        h("span", null, h("button", { onClick: () => setVer(new Date(ver.getFullYear(), ver.getMonth() - 1, 1)), "aria-label": "Mes anterior", style: { border: "none", background: "transparent", cursor: "pointer", fontSize: "15px" } }, "‹"),
          h("button", { onClick: () => setVer(new Date(ver.getFullYear(), ver.getMonth() + 1, 1)), "aria-label": "Mes siguiente", style: { border: "none", background: "transparent", cursor: "pointer", fontSize: "15px" } }, "›"))),
      h("div", { style: { display: "grid", gridTemplateColumns: "repeat(7, 1fr)", textAlign: "center", gap: "1px" } },
        ["L", "M", "X", "J", "V", "S", "D"].map((x) => h("div", { key: x, style: { color: T.inkSoft, fontWeight: 800, fontSize: "10.5px" } }, x)),
        Array.from({ length: 42 }, (_, i) => { const d = addD(ini, i); const sel = mismo(d, fecha); const esHoy = mismo(d, hoy);
          return h("button", { key: i, onClick: () => onElegir(d), style: { border: "none", cursor: "pointer", borderRadius: "50%", width: "24px", height: "24px", margin: "0 auto", fontSize: "11.5px", position: "relative",
            background: sel ? T.ink : esHoy ? T.rust : "transparent", color: sel || esHoy ? "#fff" : d.getMonth() !== ver.getMonth() ? T.inkFaint || "#94A3B8" : T.ink, fontWeight: sel || esHoy ? 800 : 500 } }, d.getDate(),
            marcados && marcados.has(keyD(d)) && !sel && !esHoy ? h("span", { style: { position: "absolute", bottom: "1px", left: "50%", marginLeft: "-2px", width: "4px", height: "4px", borderRadius: "50%", background: T.rust } }) : null); })));
  }

  // =====================================================================
  //  Editor de cita (nueva o cambiar)
  // =====================================================================
  // ---------- Bloque de trabajo: horas de un mecánico en un vehículo (montaje nuevo, preparación de ocasión, reparación de alquiler) ----------
  // Es una cita sin cliente: solo deja constancia de quién trabajó cuántas horas en qué vehículo. Por defecto completa las 8 h del mecánico.
  const POR_MONTAR_B = ["senado", "pagado", "en_montaje", "preparacion"];
  const tituloBloque = (t) => t.kind === "alquiler" ? `🚐 Alquiler ${t.vehiculo_id}${t.danos && t.danos.length ? " · " + t.danos.map((x) => x.txt).join(" · ") : ""}`.slice(0, 200)
    : `${t.vo ? "🧰 Preparación" : "🔧 Montaje"} ${t.numero}${t.modelo ? " · " + t.modelo : ""}`;
  // Prioridad de cada trabajo (la pones tú): manda en las sugerencias de bloques
  const PRIORIDADES = [["urgente", "Urgente", "#DC2626"], ["alta", "Alta", "#E98300"], ["normal", "Normal", "#64748B"], ["baja", "Baja", "#A3ACB3"]];
  const prioRango = (p) => Math.max(0, PRIORIDADES.findIndex((x) => x[0] === (p || "normal")));
  const prioDe = (p) => PRIORIDADES.find((x) => x[0] === (p || "normal")) || PRIORIDADES[2];
  // Orden de sugerencia: prioridad → la fecha que aprieta (salida de alquiler / entrega del VN) → alquiler, VN, VO
  const ordenarTrabajos = (xs) => [...xs].sort((a, b) => prioRango(a.prioridad) - prioRango(b.prioridad)
    || (a.aprieta || "9999").localeCompare(b.aprieta || "9999") || ((a.kind === "alquiler" ? 0 : a.vo ? 2 : 1) - (b.kind === "alquiler" ? 0 : b.vo ? 2 : 1)));
  async function trabajosAbiertos() {
    const [mo, da, ve, pr] = await Promise.all([
      sb().from("montajes").select("id,numero,tipo,estado,vehiculo,horas_montaje,mecanico,fecha_entrega").eq("archivado", false).in("estado", POR_MONTAR_B).order("numero"),
      sb().from("cockpit_items").select("id, veh:data->>vehicleId, des:data->>description, zona:data->>zona, tip:data->>tipoDano, st:data->>state, rep:data->>repair, hist:data->>historicalBaseline").eq("doc", "ac-cockpit-data-v1").eq("col", "damages").eq("deleted", false).not("data->>state", "in", "(REPARADO,ASUMIDO)"),
      sb().from("cockpit_items").select("id, plate:data->>plate, model:data->>model, reservas:data->reservas, prox:data->>nextRentalDate").eq("doc", "ac-cockpit-data-v1").eq("col", "vehicles").eq("deleted", false),
      sb().from("taller_prioridades").select("clave,prioridad")]);
    const prio = Object.fromEntries((pr.data || []).map((x) => [x.clave, x.prioridad])), hoyK = keyD(new Date());
    const salidaDe = (v) => { let best = null; ((v && v.reservas) || []).forEach((r) => { const x = r && r.salida ? String(r.salida).slice(0, 10) : ""; if (x && x >= hoyK && (!best || x < best)) best = x; }); return best || (v && v.prox ? String(v.prox).slice(0, 10) : null); };
    const veh = Object.fromEntries((ve.data || []).map((v) => [v.id.replace(/^i:/, ""), v]));
    const porVeh = {}; (da.data || []).forEach((d) => { if (d.rep === "REPARADO" || d.hist === "true" || !d.veh) return; (porVeh[d.veh] = porVeh[d.veh] || []).push({ id: d.id.replace(/^i:/, ""), txt: d.des || [d.zona, d.tip].filter(Boolean).join(" — ") || "Daño" }); });
    const out = (mo.data || []).map((m) => { const v = m.vehiculo || {}; const vo = m.tipo === "ocasion";
      return { key: "m:" + m.id, kind: "montaje", id: m.id, vo, numero: m.numero, estado: m.estado, modelo: v.modelo || "", matricula: v.matricula || "", horas: m.horas_montaje, mecanico: m.mecanico, vehiculo: v,
        prioridad: prio["m:" + m.id] || "normal", aprieta: m.fecha_entrega ? String(m.fecha_entrega).slice(0, 10) : null,
        lbl: `${m.numero}${v.modelo ? " · " + v.modelo : ""}${v.matricula ? " · " + v.matricula : ""}` }; });
    Object.keys(porVeh).sort().forEach((id) => { const v = veh[id] || {}; out.push({ key: "a:" + id, kind: "alquiler", vehiculo_id: id, matricula: v.plate || null, modelo: v.model || "", danosTodos: porVeh[id],
      prioridad: prio["a:" + id] || "normal", aprieta: salidaDe(v),
      lbl: `${id}${v.plate ? " · " + v.plate : ""} · ${porVeh[id].length} daño${porVeh[id].length > 1 ? "s" : ""} pendiente${porVeh[id].length > 1 ? "s" : ""}` }); });
    return out;
  }
  function BloqueTrabajo({ T, F, inicial, onClose, onSaved }) {
    const I = inp(T);
    const [lista, setLista] = useState(null); const [sel, setSel] = useState(inicial.trabajo || ""); const [danos, setDanos] = useState(null);
    const [mecs, setMecs] = useState(inicial.mecanico && MEC_CUPO.includes(inicial.mecanico) ? [inicial.mecanico] : []);
    const [fecha, setFecha] = useState(inicial.fecha || keyD(new Date())); const [desde, setDesde] = useState(inicial.desde || "");
    const [horas, setHoras] = useState(""); const [info, setInfo] = useState(null); const desdeTocado = useRef(!!inicial.desde);
    const [err, setErr] = useState(""); const [trab, setTrab] = useState(false); const [forzar, setForzar] = useState(null);
    useEffect(() => { let vivo = true; trabajosAbiertos().then((l) => { if (vivo) setLista(l); }).catch((e) => { if (vivo) { setLista([]); setErr("No se pudo cargar la lista: " + (e.message || e)); } }); return () => { vivo = false; }; }, []);
    const t = lista && lista.find((x) => x.key === sel);
    useEffect(() => { if (t && t.kind === "alquiler") setDanos(new Set(t.danosTodos.map((x) => x.id))); else setDanos(null);
      if (t && t.kind === "montaje" && !mecs.length && t.mecanico && MEC_CUPO.includes(t.mecanico)) setMecs([t.mecanico]); }, [sel, lista && lista.length]);
    // horas libres del mecánico ese día y hora a la que acaba su última cita
    useEffect(() => { let vivo = true; setInfo(null); if (!mecs.length) return;
      (async () => { const m = mecs[0], a = deKey(fecha), b = new Date(+a + 864e5);
        const [cu, cs] = await Promise.all([cupoRango(fecha, fecha), sb().from("citas").select("inicio,fin,mecanicos,mecanico,estado").eq("estado", "programada").gte("inicio", a.toISOString()).lt("inicio", b.toISOString())]);
        if (!vivo) return; const pm = cu.de(fecha).porMec[m] || { cap: 8, usado: 0 };
        const fins = (cs.data || []).filter((c) => mecsDe(c).includes(m)).map((c) => { const f = new Date(c.fin); return f.getHours() * 60 + f.getMinutes(); });
        const ahora = new Date(); const minAhora = keyD(ahora) === fecha ? Math.ceil((ahora.getHours() * 60 + ahora.getMinutes()) / 15) * 15 : 0;
        const turnos = turnosDe(m, fecha), finDia = turnos[turnos.length - 1][1]; let ini = Math.max(turnos[0][0], minAhora, ...fins);
        const enPausa = turnos.find((tq, i) => i && ini < tq[0] && ini >= turnos[i - 1][1]); if (enPausa) ini = enPausa[0]; // si cae en la parada de mediodía, después
        const libre = Math.max(0, pm.cap - pm.usado);
        const a0 = desdeTocado.current && desde ? aMinB(desde) : ini; const cabe = a0 < finDia ? minTrabajo(m, a0, finDia, fecha) / 60 : 0;
        setInfo({ libre, cap: pm.cap, usado: pm.usado, cabe });
        if (!desdeTocado.current) setDesde(`${pad(Math.floor(Math.min(ini, finDia) / 60))}:${pad(Math.min(ini, finDia) % 60)}`);
        setHoras(cabe > 0 ? String(Math.max(0.25, Math.min(libre, Math.floor(cabe * 4) / 4)) || 1) : ""); })().catch(() => {});
      return () => { vivo = false; }; }, [mecs.join(), fecha]);
    const hs = Number(String(horas).replace(",", "."));
    const a = desde ? aMinB(desde) : null; const e = a != null && hs > 0 && mecs.length ? finParaHoras(mecs[0], a, hs, fecha) : null;
    const hm = (x) => `${pad(Math.floor(x / 60))}:${pad(x % 60)}`;
    const guardar = async (motivo) => {
      setErr(""); if (!t) { setErr("Elige el vehículo."); return; } if (!mecs.length) { setErr("Elige el mecánico."); return; }
      if (!(hs > 0) || a == null || !(e > a)) { setErr("Revisa la hora de inicio y las horas."); return; }
      if (!enHorario(conMin(deKey(fecha), a), conMin(deKey(fecha), e), mecs[0]) || minTrabajo(mecs[0], a, e, fecha) / 60 < hs - 0.01) { setErr(`Fuera del horario de ${mecs[0]} (${txtTurnos(turnosDe(mecs[0], fecha))}). Cambia la hora o las horas.`); return; }
      const ds = t.kind === "alquiler" ? t.danosTodos.filter((x) => danos && danos.has(x.id)) : null;
      if (t.kind === "alquiler" && !ds.length) { setErr("Marca al menos un daño."); return; }
      const ini = conMin(deKey(fecha), a), fin = conMin(deKey(fecha), e);
      const cita = { tipo: "taller", estado: "programada", todo_dia: false, mecanico: mecs[0], mecanicos: mecs, inicio: ini.toISOString(), fin: fin.toISOString(), horas_estimadas: Math.round(horasCita(mecs[0], ini, fin, false) * 100) / 100 || hs,
        titulo: tituloBloque({ ...t, danos: ds }), forzada_motivo: motivo || null };
      if (t.kind === "montaje") { cita.montaje_id = t.id; const v = t.vehiculo || {}; cita.vehiculo = v.modelo || v.matricula || v.bastidor ? { modelo: v.modelo || "", matricula: v.matricula || "", bastidor: v.bastidor || "" } : null; }
      else { cita.alquiler = { vehiculo_id: t.vehiculo_id, matricula: t.matricula, danos: ds }; cita.vehiculo = { modelo: [t.vehiculo_id, t.modelo].filter(Boolean).join(" · "), matricula: t.matricula || "", bastidor: "" }; }
      if (!motivo) { const r = comprobarCupo((await cupoRango(fecha, fecha)).de(fecha), cita);
        if (!r.ok) { if (esAdminCal()) setForzar({ txt: r.txt, motivo: "" }); else setErr(r.txt); return; } }
      setTrab(true);
      const { data, error } = await sb().from("citas").insert(cita).select().single();
      if (error) { setTrab(false); setErr("No se pudo guardar: " + error.message); return; }
      // el vehículo pasa a «en montaje» si estaba pagado y por montar (señado necesita autorización: no se toca)
      if (t.kind === "montaje" && t.estado === "pagado") { await sb().from("montajes").update({ estado: "en_montaje" }).eq("id", t.id);
        await sb().from("crm_eventos").insert({ tipo: "bitacora", montaje_id: t.id, detalle: { clase: "nota" }, texto: `Montaje empezado: bloque de trabajo de ${mecs.join(" y ")} el ${fCorta(ini)}.` }).then(() => {}, () => {}); }
      setTrab(false); onSaved(data);
    };
    const grupo = (titulo, xs) => xs.length ? h("optgroup", { label: titulo }, ordenarTrabajos(xs).map((x) => h("option", { key: x.key, value: x.key }, (x.prioridad && x.prioridad !== "normal" ? `[${prioDe(x.prioridad)[1]}] ` : "") + x.lbl))) : null;
    return h("div", { role: "dialog", "aria-label": "Bloque de trabajo", "data-cal-bloque": "1", style: { position: "fixed", inset: 0, zIndex: 1260, display: "flex", alignItems: "flex-start", justifyContent: "center", overflowY: "auto", padding: "30px 12px" } },
      h("div", { onClick: onClose, style: { position: "fixed", inset: 0, background: "rgba(15,27,46,.35)" } }),
      h("div", { style: { position: "relative", width: "min(600px, 100%)", background: T.surface, borderRadius: "16px", border: `1px solid ${T.border}`, padding: "22px", display: "flex", flexDirection: "column", gap: "12px", fontFamily: F.body, color: T.ink } },
        h("div", { style: { display: "flex", justifyContent: "space-between", alignItems: "center" } }, h("div", { style: { fontFamily: F.display, fontSize: "21px", fontWeight: 800 } }, "Bloque de trabajo"),
          h("button", { onClick: onClose, "aria-label": "Cerrar", style: { border: "none", background: "transparent", cursor: "pointer", fontSize: "22px", color: T.inkSoft } }, "×")),
        h("div", { style: { fontSize: "13px", color: T.inkSoft } }, "Horas de un mecánico en un vehículo: montaje nuevo, preparación de ocasión o reparación de alquiler. Queda en el calendario y cuenta para sus 8 h."),
        h(Field, { T, label: "Vehículo" }, lista == null ? h("div", { style: { fontSize: "13px", color: T.inkSoft } }, "Cargando…")
          : h("select", { "aria-label": "Vehículo del bloque", "data-cal-bloque-veh": "1", value: sel, onChange: (ev) => setSel(ev.target.value), style: I }, h("option", { value: "" }, "— Elige —"),
              grupo("Vehículos nuevos (montaje)", lista.filter((x) => x.kind === "montaje" && !x.vo)), grupo("Vehículos de ocasión (preparación)", lista.filter((x) => x.kind === "montaje" && x.vo)), grupo("Alquiler (daños por reparar)", lista.filter((x) => x.kind === "alquiler")))),
        t && t.kind === "alquiler" && danos ? h("div", { style: { display: "flex", flexDirection: "column", gap: "2px" } }, t.danosTodos.map((x) => h("label", { key: x.id, style: { display: "flex", gap: "8px", alignItems: "center", fontSize: "13.5px", cursor: "pointer" } },
          h("input", { type: "checkbox", "data-cal-bloque-dano": x.id, checked: danos.has(x.id), onChange: (ev) => setDanos((s0) => { const n = new Set(s0); if (ev.target.checked) n.add(x.id); else n.delete(x.id); return n; }) }), x.txt))) : null,
        t && t.kind === "montaje" && t.estado === "senado" ? h("div", { style: { fontSize: "12.5px", color: T.warn } }, "Está señado, sin pagar: el bloque se guarda, pero el expediente no pasa a «En montaje» (necesita la autorización de montar sin pagar).") : null,
        h(Field, { T, label: "Mecánico" }, h("div", { style: { display: "flex", gap: "6px", flexWrap: "wrap" } }, MECANICOS.filter(([m]) => m !== "Agente externo").map(([m, col]) => h("button", { key: m, type: "button", "data-cal-bloque-mec": m,
          onClick: () => { setHoras(""); setMecs((x) => (x.includes(m) ? x.filter((y) => y !== m) : [...x, m])); }, style: { ...btn(T, mecs.includes(m) ? "p" : "s"), ...(mecs.includes(m) ? { background: col, borderColor: col } : {}) } }, m)))),
        h("div", { style: { display: "flex", gap: "10px", alignItems: "flex-end", flexWrap: "wrap" } },
          h(Field, { T, label: "Día" }, h("input", { type: "date", "aria-label": "Día del bloque", value: fecha, onChange: (ev) => { setHoras(""); setFecha(ev.target.value); }, style: { ...I, width: "auto" } })),
          h(Field, { T, label: "Empieza" }, h("input", { type: "time", step: 900, "aria-label": "Empieza", value: desde, onChange: (ev) => { desdeTocado.current = true; setDesde(ev.target.value); }, style: { ...I, width: "auto" } })),
          h(Field, { T, label: "Horas de trabajo" }, h("input", { type: "number", min: 0.25, step: 0.25, "aria-label": "Horas del bloque", value: horas, onChange: (ev) => setHoras(ev.target.value), style: { ...I, width: "90px" } })),
          e && e > a ? h("div", { style: { fontSize: "13px", paddingBottom: "9px" } }, `hasta las ${hm(e)}`) : null),
        info ? h("div", { "data-cal-bloque-info": "1", style: { fontSize: "12.5px", color: info.libre > 0 ? T.inkSoft : T.danger } }, `${mecs[0]} tiene ${info.usado} de ${info.cap} h ocupadas ese día: le quedan ${info.libre} h${info.cabe < info.libre ? ` (desde esa hora, ${String(Math.round(info.cabe * 100) / 100).replace(".", ",")} h de su horario)` : ""}.`,
          info.libre > 0 && info.cabe > 0 ? h("button", { type: "button", "data-cal-bloque-completar": "1", onClick: () => setHoras(String(Math.min(info.libre, Math.floor(info.cabe * 4) / 4))), style: { ...btn(T, "s"), padding: "2px 8px", fontSize: "12px", marginLeft: "8px" } }, `Completar sus ${info.cap} h`) : null) : null,
        forzar ? h("div", { style: { background: T.bg, borderRadius: "10px", padding: "10px", display: "flex", flexDirection: "column", gap: "6px" } }, h("div", { style: { fontSize: "13px", color: T.danger, fontWeight: 600 } }, forzar.txt),
          h("input", { "aria-label": "Motivo para forzar", placeholder: "Motivo para crearlo igualmente", value: forzar.motivo, onChange: (ev) => setForzar({ ...forzar, motivo: ev.target.value }), style: I }),
          h("button", { disabled: !forzar.motivo.trim() || trab, onClick: () => guardar(forzar.motivo.trim()), style: btn(T, "p") }, "Crear igualmente")) : null,
        err ? h("div", { "data-cal-bloque-err": "1", style: { color: T.danger, fontSize: "13px", fontWeight: 600 } }, err) : null,
        h("div", { style: { display: "flex", justifyContent: "flex-end", gap: "8px" } }, h("button", { onClick: onClose, style: btn(T) }, "Cancelar"),
          h("button", { "data-cal-bloque-ok": "1", disabled: trab || !t, onClick: () => guardar(), style: btn(T, "p") }, trab ? "Guardando…" : "Guardar bloque"))));
  }
  function Prioridades({ T, F, onClose }) {
    const [lista, setLista] = useState(null); const [msg, setMsg] = useState(""); const [filtro, setFiltro] = useState("todos");
    const cargarP = () => trabajosAbiertos().then((l) => setLista(ordenarTrabajos(l))).catch((e) => { setLista([]); setMsg("No se pudo cargar: " + (e.message || e)); });
    useEffect(() => { cargarP(); }, []);
    const poner = async (t, p) => { setMsg(""); const { error } = await sb().from("taller_prioridades").upsert({ clave: t.key, prioridad: p, updated_at: new Date().toISOString() });
      if (error) { setMsg("No se pudo guardar: " + error.message); return; } setLista((xs) => ordenarTrabajos(xs.map((x) => (x.key === t.key ? { ...x, prioridad: p } : x)))); };
    const grupos = [["todos", "Todos"], ["alquiler", "Alquiler"], ["vn", "Vehículos nuevos"], ["vo", "Ocasión"]];
    const ver = (lista || []).filter((x) => filtro === "todos" || (filtro === "alquiler" ? x.kind === "alquiler" : filtro === "vo" ? x.vo : x.kind === "montaje" && !x.vo));
    const fc = (k) => { if (!k) return ""; const [y, m, d] = k.split("-"); return `${d}/${m}`; };
    return h("div", { role: "dialog", "aria-label": "Prioridades del taller", "data-cal-prioridades": "1", style: { position: "fixed", inset: 0, zIndex: 1260, display: "flex", alignItems: "flex-start", justifyContent: "center", overflowY: "auto", padding: "30px 12px" } },
      h("div", { onClick: onClose, style: { position: "fixed", inset: 0, background: "rgba(15,27,46,.35)" } }),
      h("div", { style: { position: "relative", width: "min(760px, 100%)", background: T.surface, borderRadius: "16px", border: `1px solid ${T.border}`, padding: "22px", display: "flex", flexDirection: "column", gap: "10px", fontFamily: F.body, color: T.ink } },
        h("div", { style: { display: "flex", justifyContent: "space-between", alignItems: "center" } }, h("div", { style: { fontFamily: F.display, fontSize: "21px", fontWeight: 800 } }, "Prioridades del taller"),
          h("button", { onClick: onClose, "aria-label": "Cerrar", style: { border: "none", background: "transparent", cursor: "pointer", fontSize: "22px", color: T.inkSoft } }, "×")),
        h("div", { style: { fontSize: "13px", color: T.inkSoft } }, "Las sugerencias de bloques de trabajo siguen este orden: prioridad y, a igual prioridad, la fecha que aprieta (próxima salida de alquiler o entrega del vehículo nuevo)."),
        h(Seg, { T, opts: grupos, value: filtro, onChange: setFiltro }),
        msg ? h("div", { style: { color: T.danger, fontSize: "13px" } }, msg) : null,
        lista == null ? h("div", { style: { color: T.inkSoft } }, "Cargando…") : !ver.length ? h("div", { style: { color: T.inkSoft } }, "No hay trabajos abiertos.")
        : ver.map((t) => h("div", { key: t.key, "data-cal-prio-fila": t.key, style: { display: "flex", alignItems: "center", gap: "10px", flexWrap: "wrap", padding: "8px 0", borderTop: `1px solid ${T.border}` } },
            h("div", { style: { flex: "1 1 260px", minWidth: 0 } }, h("div", { style: { fontWeight: 700, fontSize: "14px" } }, `${t.kind === "alquiler" ? "🚐" : t.vo ? "🧰" : "🔧"} ${t.lbl}`),
              h("div", { style: { fontSize: "12px", color: T.inkSoft } }, t.kind === "alquiler" ? `Alquiler${t.aprieta ? " · próxima salida " + fc(t.aprieta) : ""}` : `${t.vo ? "Ocasión" : "Vehículo nuevo"}${t.aprieta ? " · entrega " + fc(t.aprieta) : ""}${t.horas ? " · " + String(t.horas).replace(".", ",") + " h estimadas" : ""}`)),
            h("div", { style: { display: "flex", gap: "4px" } }, PRIORIDADES.map(([k, l, col]) => h("button", { key: k, "data-cal-prio": k, onClick: () => poner(t, k),
              style: { cursor: "pointer", padding: "5px 10px", borderRadius: "999px", fontSize: "12px", fontWeight: 700, fontFamily: F.body, border: `1px solid ${(t.prioridad || "normal") === k ? col : T.border}`, background: (t.prioridad || "normal") === k ? col : T.surface, color: (t.prioridad || "normal") === k ? "#fff" : T.inkSoft } }, l)))))));
  }
  // Sugerencias para llenar la jornada: a cada mecánico con horas libres, el trabajo más prioritario (sin repetir si hay donde elegir)
  function sugerir(info, trabajos) {
    if (!info || info.cerrado || !trabajos || !trabajos.length) return [];
    const orden = ordenarTrabajos(trabajos), usados = new Set(), out = [];
    MEC_CUPO.forEach((m) => { const pm = info.porMec[m]; if (!pm || !pm.disponible) return; const libre = pm.cap - pm.usado; if (libre < 1) return;
      const t = orden.find((x) => !usados.has(x.key) && x.kind === "montaje" && x.mecanico === m) || orden.find((x) => !usados.has(x.key)) || orden[0];
      usados.add(t.key); out.push({ mec: m, libre, t }); });
    return out;
  }
  const aMinB = (s0) => { const [x, y] = String(s0 || "0:0").split(":").map(Number); return (x || 0) * 60 + (y || 0); };
  function Editor({ T, F, inicial, onClose, onSaved, onBloque }) {
    const I = inp(T);
    const ini = new Date(inicial.inicio), fin = new Date(inicial.fin);
    const [d, setD] = useState({ tipo: inicial.tipo || "taller", fecha: keyD(ini), desde: `${pad(ini.getHours())}:${pad(ini.getMinutes())}`, hasta: `${pad(fin.getHours())}:${pad(fin.getMinutes())}`,
      todo_dia: !!inicial.todo_dia, mecanico: inicial.mecanico || "", extra: (inicial.mecanicos || []).filter((m) => m && m !== inicial.mecanico), titulo: inicial.titulo || "", notas: inicial.notas || "" });
    const mecsD = [d.mecanico, ...(d.extra || [])].filter(Boolean);
    // Varios mecánicos: el primero que se pulsa es el principal; pulsar uno marcado lo quita
    const tocarMec = (k) => setD((x) => { const l = [x.mecanico, ...(x.extra || [])].filter(Boolean); if (!k) return { ...x, mecanico: "", extra: [] };
      const n = l.includes(k) ? l.filter((m) => m !== k) : [...l, k]; return { ...x, mecanico: n[0] || "", extra: n.slice(1) }; });
    const cambiarMec = (de, a) => setD((x) => { const l = [x.mecanico, ...(x.extra || [])].filter(Boolean); const n = (de && l.includes(de) ? l.map((m) => (m === de ? a : m)) : [a, ...l]).filter((m, i, z) => z.indexOf(m) === i); return { ...x, mecanico: n[0] || "", extra: n.slice(1) }; });
    const [horasTxt, setHorasTxt] = useState(null); // lo que se está escribiendo en «Horas de trabajo»; null = mostrar las de la duración
    const tocado = useRef(false); // el usuario ya eligió horario: no se cambia solo con las horas del caso o de la garantía
    const [cupo, setCupo] = useState(null); const [sugDias, setSugDias] = useState([]); const [forzar, setForzar] = useState(null); // forzar = { motivo }
    const [cli, setCli] = useState(inicial.cliente || null);           // cliente del CRM
    const [selBC, setSelBC] = useState(null);                           // cliente elegido de BC (se crea en el CRM al guardar)
    const [nuevo, setNuevo] = useState(null);                           // { nombre, apellidos, telefono }
    const [q, setQ] = useState(""); const [res, setRes] = useState([]); const t = useRef(null);
    const [abiertos, setAbiertos] = useState({ casos: [], garantias: [] });
    const [link, setLink] = useState(inicial.garantia_id ? "g:" + inicial.garantia_id : inicial.caso_id ? "c:" + inicial.caso_id : "");
    const [veh, setVeh] = useState(inicial.vehiculo ? JSON.stringify(asVeh(inicial.vehiculo)) : "");
    const [vehOtro, setVehOtro] = useState({ modelo: "", matricula: "" });
    const [pasar, setPasar] = useState(true);
    const [solapes, setSolapes] = useState([]);
    const [err, setErr] = useState(""); const [guardando, setGuardando] = useState(false);
    const setK = (k) => (e) => setD((x) => ({ ...x, [k]: e && e.target ? (e.target.type === "checkbox" ? e.target.checked : e.target.value) : e }));
    useEffect(() => { clearTimeout(t.current); if (cli || selBC || nuevo || qSafe(q).length < 2) { setRes([]); return; } t.current = setTimeout(async () => { try { setRes(await buscarClientes(q)); } catch (e) {} }, 300); }, [q, cli, selBC, nuevo]);
    // Casos y garantías abiertos del cliente, para vincular la cita
    useEffect(() => { let vivo = true; if (!cli) { setAbiertos({ casos: [], garantias: [] }); return; }
      Promise.all([sb().from("crm_casos").select("id,estado,tipo,consulta,vehiculo,archivado,created_at,horas_estimadas").eq("cliente_id", cli.id).eq("archivado", false).order("created_at", { ascending: false }).limit(30),
        sb().from("garantias").select("id,numero,estado,vehiculo,caso_id,archivado,created_at").eq("cliente_id", cli.id).eq("archivado", false).order("created_at", { ascending: false }).limit(30)])
        .then(([a, b]) => { if (!vivo) return; const finC = (e) => { const x = U.est ? U.est(e) : null; return x && x.fin; }; const EG = (window.AcllarGarantias && window.AcllarGarantias._test && window.AcllarGarantias._test.EST) || {};
          setAbiertos({ casos: (a.data || []).filter((k) => !finC(k.estado) && k.estado !== "en_garantias" || ("c:" + k.id) === link), garantias: (b.data || []).filter((g) => !(EG[g.estado] || {}).fin && !["cerrada", "descartada"].includes(g.estado) || ("g:" + g.id) === link) }); });
      return () => { vivo = false; }; }, [cli && cli.id]);
    const casoSel = link.startsWith("c:") ? abiertos.casos.find((k) => "c:" + k.id === link) : null;
    const garSel = link.startsWith("g:") ? abiertos.garantias.find((g) => "g:" + g.id === link) : null;
    // Opciones de vehículo: los de la ficha del cliente y el del caso/garantía
    const opcVeh = useMemo(() => { const xs = []; const add = (v) => { if (!v) return; const o = asVeh(v); if (!o.modelo && !o.matricula) return; const s = JSON.stringify({ modelo: o.modelo || "", matricula: o.matricula || "", bastidor: o.bastidor || "" }); if (!xs.some((x) => x[0] === s)) xs.push([s, vehTxt(o)]); };
      if (garSel) add(garSel.vehiculo); if (casoSel) add(casoSel.vehiculo); ((cli && cli.vehiculos) || []).forEach(add); if (inicial.vehiculo) add(inicial.vehiculo); return xs; }, [cli, casoSel, garSel]);
    useEffect(() => { if (veh && veh !== "__otro" && !opcVeh.some((o) => o[0] === veh) && opcVeh.length) setVeh(opcVeh[0][0]); else if (!veh && opcVeh.length) setVeh(opcVeh[0][0]); }, [opcVeh.map((o) => o[0]).join("|")]);
    useEffect(() => { if (garSel) setD((x) => ({ ...x, tipo: x.tipo === "taller" ? "garantia" : x.tipo })); }, [garSel && garSel.id]);
    // ¿se puede pasar el caso / la garantía a "cita"?
    const opcCita = (() => { if (garSel) { const EG = (window.AcllarGarantias && window.AcllarGarantias._test && window.AcllarGarantias._test.EST) || {}; const s = ((EG[garSel.estado] || {}).sig || []).find((x) => x.to === "cita_asignada" && garSel.estado !== "cita_asignada"); return s ? { tabla: "garantias", id: garSel.id, s, l: "Pasar el expediente a «Cita asignada»" } : null; }
      if (casoSel && U.est) { const s = (U.est(casoSel.estado).sig || []).find((x) => x.to === "cita_asignada"); return s ? { tabla: "crm_casos", id: casoSel.id, s, l: `Pasar el caso a «${U.est("cita_asignada").l}»` } : null; } return null; })();
    // Rango elegido
    const rango = () => { const base = deKey(d.fecha); if (d.todo_dia) return [base, addD(base, 1)]; const [h1, m1] = d.desde.split(":").map(Number); const [h2, m2] = d.hasta.split(":").map(Number); return [conMin(base, h1 * 60 + m1), conMin(base, h2 * 60 + m2)]; };
    // Avisos: el mecánico ya tiene otra cita a esa hora
    useEffect(() => { let vivo = true; const [a, b] = rango(); if (!mecsD.length || !(b > a)) { setSolapes([]); return; }
      sb().from("citas").select("id,inicio,fin,todo_dia,titulo,cliente_id,estado,mecanico,mecanicos").overlaps("mecanicos", mecsD).eq("estado", "programada").lt("inicio", b.toISOString()).gte("fin", a.toISOString()).limit(10)
        .then(({ data }) => { if (vivo) setSolapes((data || []).filter((x) => x.id !== inicial.id && new Date(x.fin) > a && new Date(x.inicio) < b)); });
      return () => { vivo = false; }; }, [mecsD.join(), d.fecha, d.desde, d.hasta, d.todo_dia]);
    // Cupos del día elegido
    const cuenta = ["taller", "garantia"].includes(d.tipo);
    const horasD = (() => { const [a, b] = rango(); return b > a ? horasCita(d.mecanico || null, a, b, d.todo_dia) : 0; })();
    const citaPrueba = (() => { const [a, b] = rango(); return { tipo: d.tipo, mecanico: d.mecanico || null, mecanicos: mecsD, estado: "programada", horas_estimadas: horasD, inicio: a.toISOString(), fin: (b > a ? b : a).toISOString(), todo_dia: d.todo_dia }; })();
    const aHM = (t) => `${pad(Math.floor(t / 60))}:${pad(t % 60)}`;
    // Escribir horas mueve la hora de fin (desde + horas de trabajo, saltando la parada de mediodía)
    const fijarHoras = (txt, auto) => { if (!auto) { tocado.current = true; setHorasTxt(txt); } const h0 = Number(String(txt).replace(",", ".")); if (!(h0 > 0)) return;
      setD((x) => { const [h1, m1] = x.desde.split(":").map(Number); return { ...x, todo_dia: false, hasta: aHM(finParaHoras(x.mecanico || null, h1 * 60 + m1, h0, x.fecha)) }; }); };
    useEffect(() => { let vivo = true; if (!cuenta || !d.fecha) { setCupo(null); setSugDias([]); return; }
      const hasta = keyD(addD(deKey(d.fecha), 28));
      cupoRango(d.fecha, hasta).then((R) => { if (!vivo) return; const info = R.de(d.fecha, inicial.id); setCupo(info);
        const res = (inicial.id ? comprobarMover : comprobarCupo)(info, citaPrueba, inicial); const xs = [];
        if (!res.ok) for (let i = 1; i <= 28 && xs.length < 5; i++) { const dd = addD(deKey(d.fecha), i); if (dd.getDay() === 0 || dd.getDay() === 6) continue; const k = keyD(dd); const r2 = comprobarCupo(R.de(k, inicial.id), citaPrueba); if (r2.ok || (r2.mecLibres || []).length) xs.push([k, R.de(k, inicial.id)]); }
        setSugDias(xs); });
      return () => { vivo = false; }; }, [d.fecha, mecsD.join(), d.tipo, horasD, cuenta]);
    const chequeo = cuenta && cupo ? (inicial.id ? comprobarMover : comprobarCupo)(cupo, citaPrueba, inicial) : { ok: true }; // una cita ya dada se mueve con la regla de las 8 h
    // Horas del caso vinculado (si la cita aún no tiene)
    useEffect(() => { if (!inicial.id && !tocado.current && casoSel && Number(casoSel.horas_estimadas) > 0) fijarHoras(casoSel.horas_estimadas, true); }, [casoSel && casoSel.id]);
    // Horas de una garantía: suma de las horas de sus problemas
    useEffect(() => { let vivo = true; if (!garSel || inicial.id || tocado.current) return;
      sb().from("garantia_lineas").select("horas,anulada,tipo").eq("garantia_id", garSel.id).then(({ data }) => { if (!vivo) return; const t = (data || []).filter((x) => !x.anulada && x.horas != null).reduce((s2, x) => s2 + Number(x.horas || 0), 0); if (t > 0 && !tocado.current) fijarHoras(Math.round(t * 100) / 100, true); });
      return () => { vivo = false; }; }, [garSel && garSel.id]);
    const durar = (min) => { tocado.current = true; setHorasTxt(null); const [h1, m1] = d.desde.split(":").map(Number); const t2 = Math.min(23 * 60 + 45, h1 * 60 + m1 + min); setD((x) => ({ ...x, todo_dia: false, hasta: `${pad(Math.floor(t2 / 60))}:${pad(t2 % 60)}` })); };
    const franja = (a, b) => { tocado.current = true; setHorasTxt(null); setD((x) => ({ ...x, todo_dia: false, desde: `${pad(Math.floor(a / 60))}:${pad(a % 60)}`, hasta: `${pad(Math.floor(b / 60))}:${pad(b % 60)}` })); };
    const guardar = async () => {
      setErr(""); const [a, b] = rango();
      if (!(b > a)) { setErr("La hora de fin tiene que ser posterior a la de inicio."); return; }
      let motivoForzada = null;
      if (cuenta) { const info = (await cupoRango(d.fecha, d.fecha)).de(d.fecha, inicial.id); const r0 = (inicial.id ? comprobarMover : comprobarCupo)(info, citaPrueba, inicial); setCupo(info);
        if (!r0.ok) { if (!esAdminCal()) { setErr(r0.txt + " Elige otro mecánico u otro día."); return; }
          if (!forzar || !forzar.motivo.trim()) { setForzar({ motivo: forzar ? forzar.motivo : "" }); setErr(r0.txt + " Para guardarla igualmente, escribe el motivo y pulsa «Forzar igualmente»."); return; }
          motivoForzada = forzar.motivo.trim(); } }
      if (d.tipo !== "bloqueo" && !cli && !selBC && !(nuevo && nuevo.nombre.trim()) && !d.titulo.trim()) { setErr("Elige el cliente o escribe un título para la cita."); return; }
      setGuardando(true);
      try {
        let clienteId = cli ? cli.id : null;
        if (!clienteId && selBC) { const ex = await sb().from("crm_clientes").select("id").eq("bc_no", selBC.no).maybeSingle();
          if (ex.data) clienteId = ex.data.id; else { const ins = await sb().from("crm_clientes").insert({ bc_no: selBC.no, nombre: selBC.nombre || "(sin nombre)", telefono: selBC.telefono, movil: selBC.movil || null, email: selBC.email, direccion: selBC.direccion, cp: selBC.cp, ciudad: selBC.ciudad, provincia: selBC.provincia, nif: selBC.nif }).select("id").single(); if (ins.error) throw ins.error; clienteId = ins.data.id; } }
        if (!clienteId && nuevo && nuevo.nombre.trim()) { const ins = await sb().from("crm_clientes").insert({ nombre: nuevo.nombre.trim(), apellidos: nuevo.apellidos.trim() || null, telefono: nuevo.telefono.trim() || null, vehiculos: vehOtro.modelo.trim() ? [{ modelo: vehOtro.modelo.trim(), matricula: normMat(vehOtro.matricula) }] : [] }).select("id").single(); if (ins.error) throw ins.error; clienteId = ins.data.id; }
        let vehiculo = null;
        if (veh === "__otro" || (!veh && vehOtro.modelo.trim())) { if (vehOtro.modelo.trim() || vehOtro.matricula.trim()) vehiculo = { modelo: vehOtro.modelo.trim(), matricula: normMat(vehOtro.matricula) }; }
        else if (veh) vehiculo = JSON.parse(veh);
        const row = { inicio: a.toISOString(), fin: b.toISOString(), todo_dia: d.todo_dia, tipo: d.tipo, mecanico: d.mecanico || null, mecanicos: mecsD, titulo: d.titulo.trim() || null, notas: d.notas.trim() || null,
          horas_estimadas: cuenta ? citaPrueba.horas_estimadas : null, forzada_motivo: motivoForzada || (inicial.id && chequeo.ok ? null : inicial.forzada_motivo || null),
          cliente_id: d.tipo === "bloqueo" ? null : clienteId, caso_id: garSel ? garSel.caso_id || null : casoSel ? casoSel.id : null, garantia_id: garSel ? garSel.id : null, vehiculo: d.tipo === "bloqueo" ? null : vehiculo };
        const r = inicial.id ? await sb().from("citas").update(row).eq("id", inicial.id).select("*").single() : await sb().from("citas").insert(row).select("*").single();
        if (r.error) throw r.error;
        if (casoSel && cuenta && citaPrueba.horas_estimadas != null && Number(casoSel.horas_estimadas) !== citaPrueba.horas_estimadas) await sb().from("crm_casos").update({ horas_estimadas: citaPrueba.horas_estimadas }).eq("id", casoSel.id);
        if (opcCita && pasar) { const p = await sb().from(opcCita.tabla).update({ estado: "cita_asignada", ...(opcCita.s.set || {}) }).eq("id", opcCita.id); if (p.error) throw p.error; }
        onSaved(r.data);
      } catch (e) { setErr("No se pudo guardar: " + (e.message || e)); setGuardando(false); }
    };
    const [a0, b0] = rango(); const fuera = !d.todo_dia && b0 > a0 && !enHorario(a0, b0, d.mecanico);
    const bq = bloquesDe(d.mecanico, d.fecha); const tTxt = (a, b) => txtTurnos([[a, b]]);
    const nombreSel = cli ? nombreCli(cli) : selBC ? selBC.nombre : null;
    return h("div", { role: "dialog", "aria-label": inicial.id ? "Cambiar cita" : "Nueva cita", style: { position: "fixed", inset: 0, zIndex: 1260, display: "flex", alignItems: "flex-start", justifyContent: "center", overflowY: "auto", padding: "30px 12px" } },
      h("div", { onClick: onClose, style: { position: "fixed", inset: 0, background: "rgba(15,27,46,.35)" } }),
      h("div", { style: { position: "relative", width: "min(720px, 100%)", background: T.surface, borderRadius: "16px", border: `1px solid ${T.border}`, padding: "22px", display: "flex", flexDirection: "column", gap: "14px", fontFamily: F.body, color: T.ink } },
        h("div", { style: { display: "flex", justifyContent: "space-between", alignItems: "center" } }, h("div", { style: { fontFamily: F.display, fontSize: "22px", fontWeight: 800 } }, inicial.id ? "Cambiar cita" : "Nueva cita"),
          h("button", { onClick: onClose, "aria-label": "Cerrar", style: { border: "none", background: "transparent", cursor: "pointer", fontSize: "22px", color: T.inkSoft } }, "×")),
        !inicial.id && onBloque ? h("button", { "data-cal-a-bloque": "1", onClick: () => onBloque({ fecha: d.fecha, desde: d.desde, mecanico: d.mecanico }), style: { ...btn(T, "s"), textAlign: "left", padding: "9px 12px" } },
          h("b", null, "🔧 Bloque de trabajo"), h("span", { style: { color: T.inkSoft, fontWeight: 500 } }, " · montaje nuevo, preparación de ocasión o reparación de alquiler (sin cliente)")) : null,
        h(Seg, { T, opts: TIPOS.map((x) => [x[0], `${x[2]} ${x[1]}`]), value: d.tipo, onChange: setK("tipo") }),
        // cuándo
        h("div", { style: { display: "grid", gridTemplateColumns: "1.3fr 1fr 1fr auto", gap: "8px", alignItems: "end" } },
          h(Field, { T, label: "Día" }, h("input", { type: "date", "aria-label": "Día", value: d.fecha, onChange: setK("fecha"), style: I })),
          h(Field, { T, label: "Desde" }, h("input", { type: "time", step: 900, "aria-label": "Desde", value: d.desde, disabled: d.todo_dia, onChange: (e) => { tocado.current = true; setHorasTxt(null); const v = e.target.value; setD((x) => { const [h1, m1] = x.desde.split(":").map(Number), [h2, m2] = x.hasta.split(":").map(Number), [h3, m3] = v.split(":").map(Number); const dur = Math.max(SNAP, h2 * 60 + m2 - h1 * 60 - m1); const t2 = Math.min(23 * 60 + 45, h3 * 60 + m3 + dur); return { ...x, desde: v, hasta: `${pad(Math.floor(t2 / 60))}:${pad(t2 % 60)}` }; }); }, style: I })),
          h(Field, { T, label: "Hasta" }, h("input", { type: "time", step: 900, "aria-label": "Hasta", value: d.hasta, disabled: d.todo_dia, onChange: (e) => { tocado.current = true; setHorasTxt(null); setK("hasta")(e); }, style: I })),
          h("label", { style: { display: "flex", gap: "6px", alignItems: "center", fontSize: "13px", paddingBottom: "10px", whiteSpace: "nowrap" } }, h("input", { type: "checkbox", "aria-label": "Todo el día", checked: d.todo_dia, onChange: setK("todo_dia") }), "Todo el día")),
        d.todo_dia ? null : h("div", { style: { display: "flex", gap: "6px", flexWrap: "wrap" } },
          [[30, "30 min"], [60, "1 h"], [120, "2 h"], [180, "3 h"], [240, "4 h"]].map(([m, l]) => h("button", { key: m, type: "button", onClick: () => durar(m), style: { ...btn(T, "s"), padding: "3px 10px", fontSize: "12px" } }, l)),
          [["1", "Hueco 1 · " + tTxt(bq[0][0], bq[0][1]), bq[0]], ["2", "Hueco 2 · " + tTxt(bq[1][0], bq[1][1]), bq[1]], ["dia", "Día entero " + tTxt(bq[0][0], bq[1][1]), [bq[0][0], bq[1][1]]]].map(([k, l, [a, b]]) =>
            h("button", { key: k, type: "button", "data-cal-hueco": k, onClick: () => franja(a, b), style: { ...btn(T, "s"), padding: "3px 10px", fontSize: "12px" } }, l))),
        fuera ? h("div", { "data-cal-fuera": "1", style: { fontSize: "12.5px", color: T.warn } }, `Fuera del horario ${d.mecanico ? "de " + d.mecanico : "del taller"} (${txtTurnos(turnosDe(d.mecanico || null, d.fecha))}).`) : null,
        // mecánico
        h("div", null, h(Lbl, { T }, "Mecánico"),
          h("div", { style: { display: "flex", gap: "6px", flexWrap: "wrap" } },
            [["", "Sin asignar", SIN_MEC], ...MECANICOS.map((m) => [m[0], m[0], m[1]])].map(([k, l, c]) => { const on = k ? mecsD.includes(k) : !mecsD.length;
              return h("button", { key: l, type: "button", "data-cal-mec": l, "aria-pressed": on, onClick: () => tocarMec(k), style: { display: "inline-flex", alignItems: "center", gap: "6px", padding: "5px 11px", borderRadius: "999px", cursor: "pointer", fontSize: "13px", fontWeight: 700, border: `2px solid ${c}`, background: on ? c : T.surface, color: on ? "#fff" : T.ink } },
                h("span", { style: { width: "9px", height: "9px", borderRadius: "50%", background: on ? "#fff" : c } }), l); })),
          h("div", { style: { fontSize: "12px", color: T.inkSoft, marginTop: "4px" } }, mecsD.length > 1 ? `${mecsD.join(" y ")} a la vez: cada uno ocupa su hueco.` : "Si trabajan dos a la vez, marca los dos."),
          solapes.length ? h("div", { "data-cal-solape": "1", style: { fontSize: "12.5px", color: T.warn, marginTop: "6px" } }, `${[...new Set(solapes.flatMap((x) => mecsDe(x).filter((m) => mecsD.includes(m))))].join(" y ")} ya ${solapes.length === 1 ? "tiene" : "tienen"} ${solapes.length === 1 ? "una cita" : solapes.length + " citas"} a esa hora: ${solapes.map((x) => horaCita(x)).join(", ")}. Puedes guardarla igualmente.`) : null),
        // horas estimadas y cupo del día
        cuenta ? h("div", { "data-cal-cupo": cupo ? String(cupo.libres) : "", style: { display: "flex", flexDirection: "column", gap: "8px", background: T.bg, borderRadius: "12px", padding: "10px 12px" } },
          h("div", { style: { display: "flex", gap: "10px", alignItems: "center", flexWrap: "wrap" } },
            h("label", { style: { fontSize: "13px", fontWeight: 700 } }, "Horas de trabajo estimadas"),
            h("input", { type: "number", min: 0, step: 0.25, "aria-label": "Horas de trabajo estimadas", "data-cal-horas": String(horasD), value: horasTxt != null ? horasTxt : String(horasD), disabled: d.todo_dia,
              onChange: (e) => fijarHoras(e.target.value), onBlur: () => setHorasTxt(null), style: { ...I, width: "90px" } }),
            h("span", { style: { fontSize: "12px", color: T.inkSoft } }, `Ocupa ${huecosDe(citaPrueba) || enteras(citaPrueba.horas_estimadas)} h del día${mecsD.length > 1 ? " a cada mecánico" : ""} (horas enteras, mínimo 1).`)),
          h("div", { "data-cal-horas-nota": "1", style: { fontSize: "12px", color: T.inkSoft, marginTop: "-4px" } }, (() => { const [a, b] = rango(); const am = minDe(a), bm = d.todo_dia ? 24 * 60 : minDe(b) || 24 * 60, t = turnosDe(d.mecanico || null, d.fecha);
            const pausa = !d.todo_dia && t.length > 1 && t.slice(1).some(([x]) => am < x && bm > x);
            return d.todo_dia ? `Todo el día = la jornada de ${d.mecanico || "taller"} (${txtTurnos(t)}).` : `Van juntas con el horario: cambiar las horas mueve la hora de fin y al revés${pausa ? " · no cuenta la parada de mediodía" : ""}.`; })()),
          cupo ? h("div", { style: { fontSize: "12.5px", color: T.inkSoft } }, h("b", { style: { color: cupo.libres > 0 ? T.ok : T.danger } }, `${DIAS_C[deKey(d.fecha).getDay()]} ${deKey(d.fecha).getDate()}/${deKey(d.fecha).getMonth() + 1}: `), resumenCupo(cupo),
            " · ", MEC_CUPO.map((m) => { const pm = cupo.porMec[m]; return `${m} ${pm.disponible ? `${Math.max(0, pm.cap - pm.usado)}/${pm.cap} h` : "✕"}`; }).join(" · ")) : null,
          !chequeo.ok ? h("div", { "data-cal-cupo-aviso": chequeo.dia ? "dia" : "mec", style: { border: `1px solid ${T.danger}`, background: "#FEF2F2", color: "#991B1B", borderRadius: "10px", padding: "8px 10px", fontSize: "13px", display: "flex", flexDirection: "column", gap: "6px" } },
            h("b", null, "⛔ " + chequeo.txt),
            (chequeo.mecLibres || []).length ? h("div", { style: { display: "flex", gap: "6px", flexWrap: "wrap", alignItems: "center" } }, h("span", null, "Con hueco ese día:"),
              chequeo.mecLibres.map((m) => h("button", { key: m, type: "button", "data-cal-cupo-mec": m, onClick: () => cambiarMec(chequeo.mec, m), style: { ...btn(T, "s"), padding: "3px 10px", fontSize: "12px" } }, (chequeo.mec ? `${chequeo.mec} → ` : "Pasar a ") + m))) : null,
            sugDias.length ? h("div", { style: { display: "flex", gap: "6px", flexWrap: "wrap", alignItems: "center" } }, h("span", null, "Próximos días con hueco:"),
              sugDias.map(([k, i]) => h("button", { key: k, type: "button", "data-cal-cupo-dia": k, onClick: () => setD((x) => ({ ...x, fecha: k })), style: { ...btn(T, "s"), padding: "3px 10px", fontSize: "12px" } }, `${DIAS_C[deKey(k).getDay()]} ${deKey(k).getDate()}/${deKey(k).getMonth() + 1} (${Math.max(0, i.libres)} libres)`))) : null,
            esAdminCal() ? (forzar ? h("div", { style: { display: "flex", gap: "6px", alignItems: "center" } },
                h("input", { "aria-label": "Motivo para forzar", "data-cal-forzar-motivo": "1", value: forzar.motivo, onChange: (e) => setForzar({ motivo: e.target.value }), placeholder: "Motivo (queda anotado en la cita)", style: { ...I, flex: 1 } }),
                h("button", { type: "button", "data-cal-forzar": "1", disabled: guardando || !forzar.motivo.trim(), onClick: guardar, style: { ...btn(T, "s"), color: T.danger, borderColor: T.danger, whiteSpace: "nowrap" } }, "Forzar igualmente"))
              : h("button", { type: "button", "data-cal-forzar-abrir": "1", onClick: () => setForzar({ motivo: "" }), style: { ...btn(T, "s"), alignSelf: "flex-start", padding: "3px 10px", fontSize: "12px", color: T.danger } }, "Forzar igualmente…")) : null) : null) : null,
        // cliente
        d.tipo === "bloqueo" ? null : h("div", null, h(Lbl, { T }, "Cliente"),
          nombreSel ? h("div", { "data-cal-cliente": "1", style: { display: "flex", justifyContent: "space-between", alignItems: "center", background: T.bg, borderRadius: "10px", padding: "10px 12px" } },
              h("span", null, h("b", null, nombreSel), " ", h("span", { style: { color: T.inkSoft, fontSize: "12.5px" } }, [...telsDe(cli || selBC), (cli || selBC).ciudad].filter(Boolean).join(" · ")), selBC ? h("span", { style: { fontSize: "12px", color: T.inkSoft } }, " · se añade al CRM al guardar") : null),
              h("button", { type: "button", onClick: () => { setCli(null); setSelBC(null); setLink(""); setVeh(""); }, style: { ...btn(T, "s"), padding: "3px 10px", fontSize: "12px" } }, "Cambiar"))
            : nuevo ? h("div", { style: { display: "grid", gridTemplateColumns: "1fr 1fr 1fr auto", gap: "8px", alignItems: "end" } },
                h(Field, { T, label: "Nombre" }, h("input", { "aria-label": "Nombre", value: nuevo.nombre, onChange: (e) => setNuevo((x) => ({ ...x, nombre: e.target.value })), style: I })),
                h(Field, { T, label: "Apellidos" }, h("input", { "aria-label": "Apellidos", value: nuevo.apellidos, onChange: (e) => setNuevo((x) => ({ ...x, apellidos: e.target.value })), style: I })),
                h(Field, { T, label: "Teléfono" }, h("input", { "aria-label": "Teléfono", value: nuevo.telefono, onChange: (e) => setNuevo((x) => ({ ...x, telefono: e.target.value })), style: I })),
                h("button", { type: "button", onClick: () => setNuevo(null), style: { ...btn(T, "s"), marginBottom: "2px" } }, "Buscar"))
            : h(React.Fragment, null,
                h("input", { type: "search", "data-cal-buscar-cli": "1", "aria-label": "Buscar cliente", value: q, onChange: (e) => setQ(e.target.value), placeholder: "Nombre, teléfono, email, NIF, matrícula o bastidor (CRM y BC)", style: I }),
                res.length ? h("div", { style: { border: `1px solid ${T.border}`, borderRadius: "10px", overflow: "hidden", marginTop: "6px", maxHeight: "260px", overflowY: "auto" } }, res.map((r) => h(ResultadoCliente, { key: r.k, T, r, cta: "Elegir", onPick: (x) => { setQ(""); if (x.tipo === "crm") setCli(x.c); else setSelBC(x.bc); } }))) : null,
                h("button", { type: "button", "data-cal-cli-nuevo": "1", onClick: () => setNuevo({ nombre: "", apellidos: "", telefono: "" }), style: { ...btn(T, "s"), marginTop: "6px", fontSize: "12.5px" } }, "+ Cliente nuevo"))),
        // vincular a caso / garantía
        cli && d.tipo !== "bloqueo" ? h("div", null, h(Lbl, { T }, "Vincular a"),
          h("div", { style: { display: "flex", flexDirection: "column", gap: "4px" } },
            [["", "Sin caso (solo la cita)"], ...abiertos.casos.map((k) => ["c:" + k.id, `Caso · ${lblTipos(k.tipo)} · ${(U.est ? U.est(k.estado).l : k.estado)}${k.consulta ? " · " + String(k.consulta).slice(0, 70) : ""}`]),
              ...abiertos.garantias.map((g) => ["g:" + g.id, `Garantía ${g.numero} · ${((window.AcllarGarantias && window.AcllarGarantias._test && window.AcllarGarantias._test.EST[g.estado]) || { l: g.estado }).l} · ${vehTxt(g.vehiculo)}`])]
              .map(([k, l]) => h("label", { key: k || "no", "data-cal-link": k || "ninguno", style: { display: "flex", gap: "8px", alignItems: "flex-start", fontSize: "13px", padding: "6px 8px", borderRadius: "8px", background: link === k ? "#EEF2FF" : "transparent", cursor: "pointer" } },
                h("input", { type: "radio", name: "cal-link", checked: link === k, onChange: () => setLink(k) }), l))),
          opcCita ? h("label", { "data-cal-pasar": "1", style: { display: "flex", gap: "8px", alignItems: "center", fontSize: "13px", marginTop: "6px", fontWeight: 700 } }, h("input", { type: "checkbox", checked: pasar, onChange: (e) => setPasar(e.target.checked) }), opcCita.l) : null) : null,
        // vehículo
        d.tipo === "bloqueo" ? null : h("div", null, h(Lbl, { T }, "Vehículo"),
          opcVeh.length ? h("select", { "aria-label": "Vehículo", value: veh, onChange: (e) => setVeh(e.target.value), style: I }, opcVeh.map(([k, l]) => h("option", { key: k, value: k }, l)), h("option", { value: "__otro" }, "Otro vehículo…"), h("option", { value: "" }, "— sin vehículo")) : null,
          !opcVeh.length || veh === "__otro" ? h("div", { style: { display: "grid", gridTemplateColumns: "2fr 1fr", gap: "8px", marginTop: opcVeh.length ? "6px" : 0 } },
            h("input", { "aria-label": "Modelo", placeholder: "Modelo", value: vehOtro.modelo, onChange: (e) => setVehOtro((x) => ({ ...x, modelo: e.target.value })), style: I }),
            h("input", { "aria-label": "Matrícula", placeholder: "Matrícula", value: vehOtro.matricula, onChange: (e) => setVehOtro((x) => ({ ...x, matricula: e.target.value })), style: I })) : null),
        h("div", { style: { display: "grid", gridTemplateColumns: "1fr", gap: "8px" } },
          h(Field, { T, label: d.tipo === "bloqueo" ? "Motivo (p. ej. Festivo, Formación…)" : "Título (opcional)" }, h("input", { "aria-label": "Título", value: d.titulo, onChange: setK("titulo"), placeholder: d.tipo === "bloqueo" ? "Festivo" : "Qué se va a hacer", style: I })),
          h(Field, { T, label: "Notas" }, h("textarea", { rows: 3, "aria-label": "Notas", value: d.notas, onChange: setK("notas"), style: { ...I, resize: "vertical" } }))),
        err ? h("div", { style: { color: T.danger, fontSize: "13px" } }, err) : null,
        h("div", { style: { display: "flex", justifyContent: "flex-end", gap: "10px" } }, h("button", { onClick: onClose, style: btn(T) }, "Cancelar"),
          h("button", { "data-cal-guardar": "1", onClick: guardar, disabled: guardando, style: btn(T, "p") }, guardando ? "Guardando…" : inicial.id ? "Guardar cambios" : "Crear cita"))));
  }

  // Resumen del trabajo a realizar en la cita
  const COB = { cubre: ["Cubre", "verde"], no_cubre: ["No cubre (se cobra)", "rojo"], a_valorar: ["A valorar", "ambar"] };
  function ListaItems({ T, items }) {
    return h("ul", { style: { margin: 0, paddingLeft: "18px", display: "flex", flexDirection: "column", gap: "4px", fontSize: "13.5px", lineHeight: 1.4 } },
      items.map((x, i) => x.cab ? h("li", { key: i, style: { listStyle: "none", marginLeft: "-18px", marginTop: i ? "6px" : 0, fontWeight: 800, fontSize: "12px", color: T.inkSoft, textTransform: "uppercase", letterSpacing: ".04em" } }, x.t)
        : h("li", { key: i, style: { marginLeft: x.sub ? "18px" : 0, listStyle: x.sub ? "circle" : "disc", color: x.sub ? T.inkSoft : T.ink } }, x.t)));
  }
  function Trabajo({ T, c, lineas }) {
    const items = c.caso ? aItems(c.caso.consulta) : c.garantia ? aItems(c.garantia.descripcion) : [];
    const problemas = (lineas || []).filter((l) => l.tipo === "problema");
    const piezasDe = (p) => (lineas || []).filter((l) => l.tipo === "pieza" && l.problema_id === p.id);
    const notas = aItems(c.notas);
    const [verTexto, setVerTexto] = useState(false);
    if (!items.length && !problemas.length && !notas.length && !c.titulo) return null;
    return h(Box, { T }, h("div", { "data-cal-trabajo": "1" }, h(Lbl, { T }, "Trabajo a realizar"),
      c.caso ? h("div", { style: { fontSize: "12.5px", color: T.inkSoft, marginBottom: "6px" } }, lblTipos(c.caso.tipo) + (c.garantia ? ` + garantía ${c.garantia.numero}` : ""), c.caso.piezas_previstas ? ` · piezas previstas para el ${U.fFecha ? U.fFecha(c.caso.piezas_previstas) : c.caso.piezas_previstas}` : "") : null,
      c.titulo && !items.some((x) => x.t === c.titulo) ? h("div", { style: { fontWeight: 700, fontSize: "13.5px", marginBottom: "6px" } }, c.titulo) : null,
      problemas.length ? h("ol", { "data-cal-problemas": "1", style: { margin: "0 0 4px", paddingLeft: "20px", display: "flex", flexDirection: "column", gap: "6px", fontSize: "13.5px", lineHeight: 1.4 } },
        problemas.map((p) => { const fab = c.garantia && c.garantia.fabricante && c.garantia.fabricante !== "Otro" ? c.garantia.fabricante : "Fabricante";
          const cob = p._caso ? (c.garantia ? [`Caso · ${lblTipos(c.caso && c.caso.tipo)}`, "gris"] : null) : p.responde ? { nosotros: ["Responde AC·LLAR", "azul"], fabricante: [`Responde ${fab}`, "verde"], empresa: [`Responde ${p.empresa || "otra empresa"}`, "violeta"], no_cubre: ["Taller · se cobra", "rojo"] }[p.responde] : COB[p.cobertura]; const pz = [...(p.referencia || p.cantidad ? [p] : []), ...piezasDe(p)];
          return h("li", { key: p.id, "data-cal-problema": p.descripcion }, h("span", { style: { fontWeight: 700, textDecoration: p.hecho_at ? "line-through" : "none" } }, p.descripcion), " ",
            p.mecanico ? h("span", { style: { display: "inline-flex", alignItems: "center", gap: "4px", fontSize: "12px", fontWeight: 800, color: colorMec(p.mecanico), marginRight: "6px" } }, h("span", { style: { width: "8px", height: "8px", borderRadius: "50%", background: colorMec(p.mecanico) } }), p.mecanico) : null,
            p.hecho_at ? h(Chip, { c: "verde" }, `✓ ${(p.hecho_por || []).join(" y ") || "hecho"}`) : null, " ",
            cob ? h(Chip, { c: cob[1] }, cob[0]) : null, p.horas ? h("span", { style: { color: T.inkSoft, fontSize: "12.5px" } }, ` · ${String(p.horas).replace(".", ",")} h`) : null,
            pz.map((x) => h("div", { key: x.id, style: { fontSize: "12.5px", color: T.inkSoft } }, "Pieza: ", [x.cantidad ? x.cantidad + " ×" : "", x.tipo === "pieza" ? x.descripcion : "", x.referencia ? "ref. " + x.referencia : ""].filter(Boolean).join(" "), x.origen_pieza === "stock" ? " · de stock" : x.repuesto_recibido_at ? " · ✓ recibida" : " · pendiente de recibir"))); })) : null,
      items.length ? (problemas.length
        ? h("div", { style: { marginTop: "6px" } }, h("button", { "data-cal-ver-texto": "1", onClick: () => setVerTexto((v) => !v), style: { border: "none", background: "transparent", color: T.rust, fontWeight: 800, cursor: "pointer", padding: 0, fontSize: "12.5px" } }, verTexto ? "▾ Lo que contó el cliente" : "▸ Ver lo que contó el cliente (punto por punto)"),
            verTexto ? h("div", { style: { marginTop: "6px" } }, h(ListaItems, { T, items })) : null)
        : h(ListaItems, { T, items })) : null,
      notas.length ? h("div", { style: { marginTop: "8px" } }, h("div", { style: { fontSize: "12px", fontWeight: 800, color: T.inkSoft, marginBottom: "4px" } }, "Notas de la cita"), h(ListaItems, { T, items: notas })) : null));
  }

  // =====================================================================
  //  Ficha de una cita
  // =====================================================================
  function Detalle({ T, F, cita, onClose, onEditar, onDuplicar, onCambiado, onCliente, ro }) {
    const [msg, setMsg] = useState(""); const [trab, setTrab] = useState(false); const [hist, setHist] = useState([]); const [lineas, setLineas] = useState([]);
    const c = cita;
    useEffect(() => { let vivo = true;
      // Una misma cita puede llevar un caso y una garantía del mismo vehículo: se ven los trabajos de los dos
      Promise.all([c.garantia_id ? sb().from("garantia_lineas").select("*").eq("garantia_id", c.garantia_id).eq("anulada", false).order("orden") : { data: [] },
        c.caso_id ? sb().from("caso_trabajos").select("*").eq("caso_id", c.caso_id).eq("anulado", false).order("orden") : { data: [] }])
        .then(([g, k]) => { if (vivo) setLineas([...(g.data || []), ...(k.data || []).map((t) => ({ ...t, tipo: "problema", _caso: true }))]); });
      return () => { vivo = false; }; }, [c.garantia_id, c.caso_id]);
    useEffect(() => { let vivo = true; sb().from("crm_eventos").select("*").eq("detalle->>cita_id", c.id).order("at", { ascending: false }).limit(30).then(({ data }) => { if (vivo) setHist(data || []); }); return () => { vivo = false; }; }, [c.id, c.updated_at]);
    const [preg, setPreg] = useState(false); // bloque de alquiler: «¿Quedó reparado?»
    const upd = async (p, txt) => { setTrab(true); setMsg(""); const r = await sb().from("citas").update(p).eq("id", c.id); setTrab(false); if (r.error) { setMsg("No se pudo guardar: " + r.error.message); return false; } setMsg(txt || "Guardado."); onCambiado(); return true; };
    const avisar = async (canal) => {
      const texto = msgRecordatorio(c); const cl = c.cliente || {};
      if (canal === "wa") { const tel = telWa(telMovil(cl)); if (!tel) { setMsg("El cliente no tiene teléfono en su ficha."); return; } window.open(`https://wa.me/${tel}?text=${encodeURIComponent(texto)}`, "_blank", "noopener"); }
      else { if (!cl.email) { setMsg("El cliente no tiene email en su ficha."); return; } window.open(`mailto:${cl.email}?subject=${encodeURIComponent("Recordatorio de cita · AC·LLAR")}&body=${encodeURIComponent(texto)}`, "_blank"); }
      if (c.caso_id || c.garantia_id || c.cliente_id) await sb().from("crm_eventos").insert({ tipo: "bitacora", detalle: { clase: "respondi" }, texto: `Recordatorio de la cita por ${canal === "wa" ? "WhatsApp" : "email"}:\n${texto}`, caso_id: c.caso_id || null, garantia_id: c.garantia_id || null, cliente_id: c.cliente_id || null });
      await upd({ aviso_cliente_at: new Date().toISOString() }, "Mensaje abierto y anotado en la bitácora.");
    };
    const e = ESTADOS[c.estado] || ESTADOS.programada;
    const linea = (k, v) => v ? h("div", { style: { display: "grid", gridTemplateColumns: "110px 1fr", gap: "10px", fontSize: "13.5px", padding: "4px 0" } }, h("span", { style: { color: T.inkSoft } }, k), h("span", null, v)) : null;
    const link = (txt, onClick, data) => h("button", { "data-cal-ir": data, onClick, style: { border: "none", background: "transparent", color: T.rust, fontWeight: 800, cursor: "pointer", padding: 0, textAlign: "left", fontSize: "13.5px", textDecoration: "underline" } }, txt);
    const ini = new Date(c.inicio);
    return h(Drawer, { T, onClose, label: "Cita", width: 520 },
      h("div", { style: { background: T.surface, padding: "18px 20px", borderBottom: `1px solid ${T.border}`, display: "flex", flexDirection: "column", gap: "6px" } },
        h("div", { style: { display: "flex", justifyContent: "space-between", alignItems: "center" } },
          h("span", { style: { display: "inline-flex", gap: "8px", alignItems: "center", fontSize: "12px", fontWeight: 800, color: T.inkSoft, textTransform: "uppercase", letterSpacing: ".06em" } }, h("span", { style: { width: "12px", height: "12px", borderRadius: "50%", background: c.tipo === "bloqueo" ? "#475569" : colorMec(c.mecanico) } }), `${tipoL(c.tipo)[2]} ${tipoL(c.tipo)[1]}`),
          h("button", { onClick: onClose, "aria-label": "Cerrar", style: { border: "none", background: "transparent", cursor: "pointer", fontSize: "22px", color: T.inkSoft } }, "×")),
        h("div", { style: { fontFamily: F.display, fontSize: "22px", fontWeight: 800 } }, nomCita(c)),
        h("div", { style: { fontSize: "14px" } }, `${DIAS[ini.getDay()]} ${ini.getDate()} de ${MESES[ini.getMonth()]} · ${horaCita(c)}`),
        h("div", { style: { display: "flex", gap: "6px", flexWrap: "wrap" } }, h(Chip, { c: e[1] }, e[0]), c.aviso_cliente_at ? h(Chip, { c: "verde" }, "Cliente avisado " + fFechaHora(c.aviso_cliente_at)) : null)),
      h("div", { style: { padding: "16px 20px", display: "flex", flexDirection: "column", gap: "12px" } },
        h(Trabajo, { T, c, lineas }),
        h(Box, { T },
          h("div", { "data-cal-det-mec": "1", style: { padding: "4px 0 8px" } }, h("div", { style: { fontSize: "12px", fontWeight: 800, color: T.inkSoft, marginBottom: "6px" } }, "Mecánicos (pulsa para asignar o quitar; pueden ser varios)"),
            !ro ? h("div", { style: { display: "flex", gap: "6px", flexWrap: "wrap" } }, MECANICOS.map(([m, col]) => { const on = mecsDe(c).includes(m);
                return h("button", { key: m, type: "button", "data-cal-det-mec-btn": m, "aria-pressed": on, disabled: trab, onClick: async () => { const l = on ? mecsDe(c).filter((x) => x !== m) : [...mecsDe(c), m]; const patch = { mecanicos: l, mecanico: l[0] || null };
                  if (!on && cuentaCupo(c)) { const k = keyD(new Date(c.inicio)); const r = comprobarMover((await cupoRango(k, k)).de(k, c.id), { ...c, ...patch }, c);
                    if (!r.ok) { if (!esAdminCal()) { window.alert(r.txt + " No se ha añadido."); return; }
                      const mot = window.prompt(r.txt + "\n\nPara añadirlo igualmente, escribe el motivo (queda anotado en la cita):", ""); if (!mot || !mot.trim()) return; patch.forzada_motivo = mot.trim(); } }
                  upd(patch, l.length ? `Mecánicos: ${l.join(" y ")}.` : "Sin mecánico."); },
                  style: { display: "inline-flex", alignItems: "center", gap: "5px", padding: "3px 10px", borderRadius: "999px", cursor: "pointer", fontSize: "12.5px", fontWeight: 700, border: `2px solid ${col}`, background: on ? col : T.surface, color: on ? "#fff" : T.ink } },
                  h("span", { style: { width: "8px", height: "8px", borderRadius: "50%", background: on ? "#fff" : col } }), m); }))
              : h("span", { style: { fontWeight: 700 } }, mecsDe(c).join(" y ") || "Sin asignar")),
          cuentaCupo(c) ? linea("Trabajo estimado", c.horas_estimadas != null ? `${String(c.horas_estimadas).replace(".", ",")} h · ocupa ${huecosDe(c)} h del día${mecsDe(c).length > 1 ? " (entre sus mecánicos)" : ""}` : "Sin estimar (cuenta como 1 h)") : null,
          c.forzada_motivo ? linea("Forzada", h("span", { "data-cal-forzada": "1", style: { color: T.danger } }, "⚠ Día o mecánico completo · " + c.forzada_motivo)) : null,
          c.cliente && ro ? linea("Cliente", nombreCli(c.cliente)) : null,
          c.cliente && !ro ? linea("Cliente", h("span", null, link(nombreCli(c.cliente), () => onCliente(c.cliente.id), "cliente"), telsDe(c.cliente).length ? h("span", { style: { color: T.inkSoft } }, " · " + telsDe(c.cliente).join(" · ")) : null)) : null,
          linea("Vehículo", vehCita(c) + (c.vehiculo && asVeh(c.vehiculo).bastidor ? " · bastidor " + asVeh(c.vehiculo).bastidor : "")),
          c.caso && !ro ? linea("Caso", link(`${lblTipos(c.caso.tipo)} · ${U.est ? U.est(c.caso.estado).l : c.caso.estado} →`, () => irA("clientes", { acllar_crm_abrir_caso: c.caso.id }), "caso")) : null,
          c.garantia && !ro ? linea("Garantía", link(`${c.garantia.numero} →`, () => irA("garantias", { acllar_garantia_abrir: c.garantia.id }), "garantia")) : null,
          c.alquiler ? linea("Reparación de alquiler", h("span", { "data-cal-alquiler": c.alquiler.vehiculo_id }, h("b", null, c.alquiler.vehiculo_id), ((c.alquiler.danos || []).length ? " · " + c.alquiler.danos.map((x) => x.txt).join(" · ") : ""),
            h("div", { style: { fontSize: "12px", color: T.inkSoft, marginTop: "2px" } }, c.alquiler.reparado ? "Reparado: los daños constan como reparados en Alquiler."
              : c.estado === "realizada" ? h(React.Fragment, null, "Horas registradas; la reparación sigue pendiente. ", !ro ? h("button", { "data-cal-alq-reparado": "1", disabled: trab, onClick: async () => { if (await upd({ alquiler: { ...c.alquiler, reparado: true } }, "Daños reparados en Alquiler.")) avisarAlquiler(); }, style: { ...btn(T, "s"), padding: "2px 8px", fontSize: "12px" } }, "Ya quedó reparado") : null)
              : "Al marcarlo «Realizado» se registran las horas y te pregunta si quedó reparado."))) : null,
          c.montaje_id && !ro ? linea(/VO-\d/.test(c.titulo || "") ? "Vehículo de ocasión" : "Vehículo nuevo", link("Abrir expediente →", () => irA(/VO-\d/.test(c.titulo || "") ? "ocasion" : "montajes", { acllar_montaje_abrir: c.montaje_id }), "montaje")) : null,
          null),
        c.cliente && c.estado === "programada" && !ro ? h(Box, { T }, h(Lbl, { T }, "Recordar la cita al cliente"),
          h("div", { style: { display: "flex", gap: "8px" } }, h("button", { "data-cal-wa": "1", disabled: trab, onClick: () => avisar("wa"), style: { ...btn(T, "wa"), flex: 1 } }, "💬 WhatsApp"), h("button", { "data-cal-mail": "1", disabled: trab, onClick: () => avisar("mail"), style: { ...btn(T, "s"), flex: 1 } }, "✉ Email"))) : null,
        ro ? h("div", { style: { fontSize: "12.5px", color: T.inkSoft } }, "Las citas de taller las gestionan el taller y los comerciales.") : h("div", { style: { display: "flex", gap: "8px", flexWrap: "wrap" } },
          h("button", { "data-cal-editar": "1", onClick: onEditar, style: btn(T, "p") }, "✎ Cambiar"),
          h("button", { "data-cal-duplicar": "1", onClick: onDuplicar, style: btn(T, "s") }, "⧉ Duplicar"),
          c.estado === "programada" ? h(React.Fragment, null,
            c.alquiler ? (preg ? h("span", { "data-cal-alq-preg": "1", style: { display: "inline-flex", gap: "6px", alignItems: "center", flexWrap: "wrap", background: T.bg, borderRadius: "10px", padding: "4px 8px" } }, h("b", { style: { fontSize: "13px" } }, "¿Quedó reparado?"),
                h("button", { "data-cal-alq-si": "1", disabled: trab, onClick: async () => { setPreg(false); if (await upd({ estado: "realizada", alquiler: { ...c.alquiler, reparado: true } }, "Hecho: horas registradas y daños reparados en Alquiler.")) avisarAlquiler(); }, style: btn(T, "p") }, "Sí"),
                h("button", { "data-cal-alq-no": "1", disabled: trab, onClick: async () => { setPreg(false); await upd({ estado: "realizada" }, "Horas registradas. La reparación sigue pendiente: asigna otro bloque cuando toque."); }, style: btn(T, "s") }, "No, sigue"),
                h("button", { onClick: () => setPreg(false), style: { ...btn(T), padding: "2px 8px" } }, "×"))
              : h("button", { "data-cal-estado": "realizada", disabled: trab, onClick: () => setPreg(true), style: btn(T, "s") }, "✓ Realizado"))
            : h("button", { "data-cal-estado": "realizada", disabled: trab, onClick: () => upd({ estado: "realizada" }, "Marcada como realizada."), style: btn(T, "s") }, c.montaje_id ? "✓ Realizado" : "✓ Realizada"),
            h("button", { "data-cal-estado": "no_presentado", disabled: trab, onClick: () => upd({ estado: "no_presentado" }, "Anotado: no se presentó."), style: btn(T, "s") }, "✗ No se presentó"),
            h("button", { "data-cal-estado": "anulada", disabled: trab, onClick: () => { if (window.confirm("¿Anular esta cita? No se borra: queda anulada en el historial.")) upd({ estado: "anulada" }, "Cita anulada."); }, style: { ...btn(T, "s"), color: T.danger } }, "Anular"))
            : h("button", { "data-cal-estado": "programada", disabled: trab, onClick: () => upd({ estado: "programada" }, "Cita reactivada."), style: btn(T, "s") }, "↺ Volver a programada")),
        msg ? h("div", { style: { fontSize: "13px", color: /No se pudo|no tiene/.test(msg) ? T.danger : T.ok || "#15803D" } }, msg) : null,
        hist.length ? h(Box, { T }, h(Lbl, { T }, "Historial de la cita"), hist.map((x) => h("div", { key: x.id, style: { fontSize: "12.5px", padding: "3px 0", borderTop: `1px solid ${T.border}` } }, h("span", { style: { color: T.inkSoft } }, `${fFechaHora(x.at)} · ${quien(x.autor)} · `), x.texto))) : null,
        h("div", { style: { fontSize: "11.5px", color: T.inkSoft } }, `Creada ${fFechaHora(c.created_at)} por ${quien(c.created_by)}${c.updated_at && c.updated_at !== c.created_at ? ` · último cambio ${fFechaHora(c.updated_at)} por ${quien(c.updated_by)}` : ""}`)));
  }

  // =====================================================================
  //  Ficha breve (reserva de HQ, entrega o vacaciones) y editor de vacaciones
  // =====================================================================
  function Info({ T, F, titulo, color, lineas, pie, acciones, onClose }) {
    return h(Drawer, { T, onClose, label: titulo, width: 460 },
      h("div", { style: { background: T.surface, padding: "18px 20px", borderBottom: `1px solid ${T.border}`, borderTop: `5px solid ${color || T.rust}`, display: "flex", justifyContent: "space-between", alignItems: "center" } },
        h("div", { style: { fontFamily: F.display, fontSize: "20px", fontWeight: 800 } }, titulo),
        h("button", { onClick: onClose, "aria-label": "Cerrar", style: { border: "none", background: "transparent", cursor: "pointer", fontSize: "22px", color: T.inkSoft } }, "×")),
      h("div", { "data-cal-info": "1", style: { padding: "16px 20px", display: "flex", flexDirection: "column", gap: "4px" } },
        lineas.filter((x) => x && x[1]).map(([k, v]) => h("div", { key: k, style: { display: "grid", gridTemplateColumns: "130px 1fr", gap: "10px", fontSize: "13.5px", padding: "4px 0", borderBottom: `1px solid ${T.border}` } }, h("span", { style: { color: T.inkSoft } }, k), h("span", { style: { fontWeight: 600 } }, v))),
        acciones || null,
        pie ? h("div", { style: { fontSize: "12px", color: T.inkSoft, marginTop: "8px" } }, pie) : null));
  }
  function VacEditor({ T, F, inicial, personas, onClose, onSaved }) {
    const I = inp(T);
    const [d, setD] = useState({ tipo: inicial.tipo || "vacaciones", persona: inicial.persona || "", desde: inicial.desde || keyD(new Date()), hasta: inicial.hasta || inicial.desde || keyD(new Date()), nota: inicial.nota || "" });
    // Horario provisional: uno o dos tramos (p. ej. 06:00–14:00, o 08:00–14:00 y 15:00–17:00)
    const hmT = (x) => (x == null ? "" : `${pad(Math.floor(x / 60))}:${pad(x % 60)}`), mT = (t) => { const k = String(t || "").match(/^(\d{1,2}):(\d{2})$/); return k ? Number(k[1]) * 60 + Number(k[2]) : null; };
    const t0 = Array.isArray(inicial.turnos) ? inicial.turnos : [[6 * 60, 14 * 60]];
    const [tr, setTr] = useState({ a1: hmT(t0[0] && t0[0][0]), b1: hmT(t0[0] && t0[0][1]), a2: hmT(t0[1] && t0[1][0]), b2: hmT(t0[1] && t0[1][1]) });
    const esHor = d.tipo === "horario";
    const [err, setErr] = useState(""); const [g, setG] = useState(false);
    const setK = (k) => (e) => setD((x) => ({ ...x, [k]: e.target.value, ...(k === "desde" && x.hasta < e.target.value ? { hasta: e.target.value } : {}) }));
    const guardar = async (extra) => {
      setErr(""); if (!d.persona.trim()) { setErr("Escribe quién está de vacaciones."); return; } if (d.hasta < d.desde) { setErr("La fecha final no puede ser anterior a la inicial."); return; }
      let turnos = null;
      if (esHor && !(extra && extra.anulada)) { const a1 = mT(tr.a1), b1 = mT(tr.b1), a2 = mT(tr.a2), b2 = mT(tr.b2);
        if (a1 == null || b1 == null || b1 <= a1) { setErr("Escribe el horario: de qué hora a qué hora (p. ej. 06:00 a 14:00)."); return; }
        turnos = [[a1, b1]]; if (tr.a2 || tr.b2) { if (a2 == null || b2 == null || b2 <= a2 || a2 < b1) { setErr("El segundo tramo tiene que ir después del primero (p. ej. 15:00 a 17:00)."); return; } turnos.push([a2, b2]); } }
      setG(true); const row = { tipo: d.tipo, persona: d.persona.trim(), desde: d.desde, hasta: d.hasta, nota: d.nota.trim() || null, anulada: false, ...(esHor ? { turnos } : { turnos: null }), ...(extra || {}) };
      if (esHor && extra && extra.anulada) delete row.turnos;
      const r = inicial.id ? await sb().from("vacaciones").update(row).eq("id", inicial.id) : await sb().from("vacaciones").insert(row);
      setG(false); if (r.error) { setErr("No se pudo guardar: " + r.error.message); return; } if (inicial.id && extra && extra.anulada) delete H_TEMP[inicial.id]; onSaved(extra && extra.anulada ? `${tipoAus(row)[1]} anulada${row.tipo === "vacaciones" ? "s" : ""}.` : inicial.id ? "Guardado." : `${tipoAus(row)[1]} de ${row.persona} apuntada${row.tipo === "vacaciones" ? "s" : ""}.`);
    };
    return h("div", { role: "dialog", "aria-label": "Vacaciones", style: { position: "fixed", inset: 0, zIndex: 1260, display: "flex", alignItems: "flex-start", justifyContent: "center", padding: "60px 12px" } },
      h("div", { onClick: onClose, style: { position: "fixed", inset: 0, background: "rgba(15,27,46,.35)" } }),
      h("div", { style: { position: "relative", width: "min(480px, 100%)", background: T.surface, borderRadius: "16px", border: `1px solid ${T.border}`, borderTop: "5px solid #7E22CE", padding: "22px", display: "flex", flexDirection: "column", gap: "12px", fontFamily: F.body, color: T.ink } },
        h("div", { style: { fontFamily: F.display, fontSize: "22px", fontWeight: 800 } }, inicial.id ? (esHor ? "Horario provisional" : "Vacaciones y ausencias") : "Apuntar vacaciones, ausencia u horario"),
        h(Seg, { T, opts: TIPOS_AUS.map((x) => [x[0], `${x[2]} ${x[1]}`]), value: d.tipo, onChange: (v) => setD((x) => ({ ...x, tipo: v && v.target ? v.target.value : v })) }),
        esHor ? h("div", { style: { fontSize: "12px", color: T.inkSoft } }, "Esos días trabaja con este horario (aunque tenga licencia o vacaciones apuntadas). Al acabar, vuelve solo a su horario normal.")
          : MEC_CUPO.some((m) => esDe(d.persona, m)) ? h("div", { style: { fontSize: "12px", color: T.inkSoft } }, "Es mecánico: esos días no tendrá horas para citas de taller.") : null,
        h(Field, { T, label: "Persona" }, h("input", { "aria-label": "Persona", list: "cal-personas", value: d.persona, onChange: setK("persona"), placeholder: "Nombre", style: I }),
          h("datalist", { id: "cal-personas" }, personas.map((x) => h("option", { key: x, value: x })))),
        h("div", { style: { display: "grid", gridTemplateColumns: "1fr 1fr", gap: "8px" } },
          h(Field, { T, label: "Desde" }, h("input", { type: "date", "aria-label": "Desde", value: d.desde, onChange: setK("desde"), style: I })),
          h(Field, { T, label: "Hasta (incluido)" }, h("input", { type: "date", "aria-label": "Hasta", value: d.hasta, min: d.desde, onChange: setK("hasta"), style: I }))),
        esHor ? h("div", { "data-cal-vac-horario": "1", style: { display: "grid", gridTemplateColumns: "1fr 1fr", gap: "8px" } },
          [["a1", "Entra"], ["b1", "Sale"], ["a2", "Vuelve (opcional)"], ["b2", "Sale (opcional)"]].map(([k, l]) => h(Field, { key: k, T, label: l }, h("input", { type: "time", step: 900, "aria-label": l, value: tr[k], onChange: (e) => setTr((x) => ({ ...x, [k]: e.target.value })), style: I })))) : null,
        h(Field, { T, label: "Nota (opcional)" }, h("input", { "aria-label": "Nota", value: d.nota, onChange: setK("nota"), style: I })),
        err ? h("div", { style: { color: T.danger, fontSize: "13px" } }, err) : null,
        h("div", { style: { display: "flex", justifyContent: "space-between", gap: "10px" } },
          inicial.id ? h("button", { "data-cal-vac-anular": "1", disabled: g, onClick: () => { if (window.confirm("¿Anular estas vacaciones? No se borran: quedan anuladas.")) guardar({ anulada: true }); }, style: { ...btn(T, "s"), color: T.danger } }, "Anular") : h("span"),
          h("span", { style: { display: "flex", gap: "8px" } }, h("button", { onClick: onClose, style: btn(T) }, "Cancelar"),
            h("button", { "data-cal-vac-guardar": "1", disabled: g, onClick: () => guardar(), style: btn(T, "p") }, g ? "Guardando…" : "Guardar")))));
  }

  // =====================================================================
  //  Pantalla principal
  // =====================================================================
  function Calendario({ T, F }) {
    const lsGet = (k) => { try { const x = localStorage.getItem(k); return x; } catch (e) { return null; } };
    const lsSet = (k, v) => { try { if (v == null) localStorage.removeItem(k); else localStorage.setItem(k, v); } catch (e) {} };
    const [vista, setVista] = useState(() => { const x = lsGet("acllar_cal_vista"); return ["dia", "semana", "mes", "agenda"].includes(x) ? x : "semana"; });
    const [fecha, setFecha] = useState(() => { const x = lsGet("acllar_cal_ir"); if (x) { lsSet("acllar_cal_ir", null); const d = new Date(x); if (!isNaN(d)) return d0(d); } return d0(new Date()); });
    const [ocultos, setOcultos] = useState(() => { try { return new Set(JSON.parse(lsGet("acllar_cal_ocultos") || "[]")); } catch (e) { return new Set(); } });
    const [verAnuladas, setVerAnuladas] = useState(false);
    const [citas, setCitas] = useState([]); const [entregas, setEntregas] = useState([]); const [cargando, setCargando] = useState(true); const [err, setErr] = useState("");
    const [reservas, setReservas] = useState([]); const [vacs, setVacs] = useState([]);
    const [info, setInfo] = useState(null); const [vacEd, setVacEd] = useState(null);
    const ro = !puedeCitas(); const admin = esAdminCal(); const jefe = organizaTaller();
    const [capas, setCapas] = useState(() => { const def = Object.fromEntries(CAPAS.map((c) => [c[0], true])); try { return { ...def, ...JSON.parse(lsGet("acllar_cal_capas") || "{}") }; } catch (e) { return def; } });
    const [sedesOff, setSedesOff] = useState(() => { try { return new Set(JSON.parse(lsGet("acllar_cal_sedes_ocultas") || "[]")); } catch (e) { return new Set(); } });
    useEffect(() => { lsSet("acllar_cal_capas", JSON.stringify(capas)); }, [capas]);
    useEffect(() => { lsSet("acllar_cal_sedes_ocultas", JSON.stringify([...sedesOff])); }, [sedesOff]);
    const [q, setQ] = useState(""); const [busq, setBusq] = useState(null);
    const [editor, setEditor] = useState(null); const [bloque, setBloque] = useState(null); const [abierta, setAbierta] = useState(null);
    const [prioAbierto, setPrioAbierto] = useState(false); const [trabajos, setTrabajos] = useState(null); const [verSug, setVerSug] = useState(true);
    const [recargaT, setRecargaT] = useState(0);
    useEffect(() => { if (ro || !jefe || vista !== "dia") return; let vivo = true; trabajosAbiertos().then((l) => { if (vivo) setTrabajos(l); }).catch(() => {}); return () => { vivo = false; }; }, [vista, recargaT]); const [fichaId, setFichaId] = useState(null);
    const [colocar, setColocar] = useState(null);       // cita a colocar que viene de un caso o una garantía
    const [aviso, setAviso] = useState("");
    useEffect(() => { if (!aviso || /No se pudo/.test(aviso)) return; const t = setTimeout(() => setAviso(""), 5000); return () => clearTimeout(t); }, [aviso]);
    useEffect(() => { lsSet("acllar_cal_vista", vista); }, [vista]);
    useEffect(() => { lsSet("acllar_cal_ocultos", JSON.stringify([...ocultos])); }, [ocultos]);
    // Viene de un caso o de una garantía: «Dar cita en el calendario»
    const leerColocar = async () => { const x = lsGet("acllar_cal_colocar"); if (!x) return; lsSet("acllar_cal_colocar", null);
      try { const o = JSON.parse(x); let cli = null, txt = "";
        if (o.garantia_id) { const g = await sb().from("garantias").select("id,numero,cliente_id,caso_id,vehiculo,cita_at").eq("id", o.garantia_id).maybeSingle(); if (g.data) { o.caso_id = g.data.caso_id; o.vehiculo = g.data.vehiculo; o.cliente_id = g.data.cliente_id; txt = "Garantía " + g.data.numero; if (g.data.cita_at) setFecha(d0(new Date(g.data.cita_at))); } }
        else if (o.caso_id) { const k = await sb().from("crm_casos").select("id,cliente_id,vehiculo,tipo,cita_at").eq("id", o.caso_id).maybeSingle(); if (k.data) { o.cliente_id = k.data.cliente_id; o.vehiculo = k.data.vehiculo ? { modelo: k.data.vehiculo } : null; txt = "Caso · " + lblTipos(k.data.tipo); if (k.data.cita_at) setFecha(d0(new Date(k.data.cita_at))); } }
        if (o.cliente_id) { const c = await sb().from("crm_clientes").select("*").eq("id", o.cliente_id).maybeSingle(); cli = c.data; }
        setColocar({ ...o, cliente: cli, txt }); if (vista === "mes" || vista === "agenda") setVista("semana"); } catch (e) {} };
    useEffect(() => { leerColocar(); const f = (e) => { if (e && e.detail === "calendario") { leerColocar(); const x = lsGet("acllar_cal_ir"); if (x) { lsSet("acllar_cal_ir", null); const d = new Date(x); if (!isNaN(d)) setFecha(d0(d)); } } };
      window.addEventListener("acllar-taller-tab", f); return () => window.removeEventListener("acllar-taller-tab", f); }, []);
    // Rango visible
    const rango = () => {
      if (vista === "dia") return [d0(fecha), addD(d0(fecha), 1)];
      if (vista === "semana") return [lunes(fecha), addD(lunes(fecha), 7)];
      if (vista === "mes") { const a = lunes(new Date(fecha.getFullYear(), fecha.getMonth(), 1)); return [a, addD(a, 42)]; }
      return [d0(fecha), addD(d0(fecha), 60)];
    };
    const completar = async (xs) => {
      const ids = (k) => [...new Set(xs.map((x) => x[k]).filter(Boolean))];
      if (ro) { const n = ids("cliente_id").length ? await sb().rpc("cal_nombres", { p_ids: ids("cliente_id") }) : { data: [] }; const N = Object.fromEntries(((n && n.data) || []).map((x) => [x.id, x]));
        return xs.map((x) => ({ ...x, estado: x.estado || "programada", cliente: N[x.cliente_id] || null, caso: null, garantia: null })); }
      const [cl, ca, ga] = await Promise.all([
        ids("cliente_id").length ? sb().from("crm_clientes").select("id,nombre,apellidos,telefono,movil,email,ciudad,vehiculos,bc_no").in("id", ids("cliente_id")) : { data: [] },
        ids("caso_id").length ? sb().from("crm_casos").select("id,estado,tipo,consulta,vehiculo,piezas_previstas").in("id", ids("caso_id")) : { data: [] },
        ids("garantia_id").length ? sb().from("garantias").select("id,numero,estado,vehiculo,descripcion,tipo,fabricante").in("id", ids("garantia_id")) : { data: [] }]);
      const m = (r) => Object.fromEntries((r.data || []).map((x) => [x.id, x]));
      const C = m(cl), K = m(ca), G = m(ga);
      return xs.map((x) => ({ ...x, estado: x.estado || "programada", cliente: C[x.cliente_id] || null, caso: K[x.caso_id] || null, garantia: G[x.garantia_id] || null }));
    };
    const cargar = async () => {
      setCargando(true); setErr("");
      try {
        const [a, b] = rango();
        const r = await sb().from("citas").select("*").lt("inicio", b.toISOString()).gte("fin", a.toISOString()).order("inicio").limit(1500);
        if (r.error) throw r.error;
        const m = await sb().rpc("cal_entregas", { p_desde: keyD(a), p_hasta: keyD(b) });
        const ents = (m && Array.isArray(m.data) ? m.data : []);
        const cids = [...new Set(ents.map((x) => x.cliente_id).filter(Boolean))];
        const cl = cids.length ? await sb().rpc("cal_nombres", { p_ids: cids }) : { data: [] };
        const A = a.toISOString(), B = b.toISOString();
        const [hq, va] = await Promise.all([
          sb().from("hq_reservas").select("*").eq("activo", true).or(`and(salida_at.gte.${A},salida_at.lt.${B}),and(devolucion_at.gte.${A},devolucion_at.lt.${B})`).limit(3000),
          sb().from("vacaciones").select("*").eq("anulada", false).lte("desde", keyD(addD(b, -1))).gte("hasta", keyD(a)).limit(500)]);
        setReservas((hq && hq.data) || []); fijarTemp((va && va.data) || []); setVacs((va && va.data) || []);
        setEntregas(ents.map((x) => ({ ...x, cliente: ((cl && cl.data) || []).find((y) => y.id === x.cliente_id) || null })));
        setCitas(await completar(r.data || []));
      } catch (e) { setErr("No se pudo cargar el calendario: " + (e.message || e)); }
      setCargando(false);
    };
    useEffect(() => { cargar(); }, [vista, keyD(fecha)]);
    useEffect(() => { const t = setInterval(() => { if (!editor && !document.hidden) cargar(); }, 60000); return () => clearInterval(t); }, [vista, keyD(fecha), !!editor]);
    // Buscador (en todas las citas del último medio año y el próximo)
    useEffect(() => { let vivo = true; const s = qSafe(q).toLowerCase(); if (s.length < 2) { setBusq(null); return; }
      const t = setTimeout(async () => { const a = addD(new Date(), -180), b = addD(new Date(), 365);
        const r = await sb().from("citas").select("*").gte("inicio", a.toISOString()).lt("inicio", b.toISOString()).order("inicio").limit(2000);
        const xs = await completar(r.data || []); if (!vivo) return;
        const n = (x) => String(x || "").toLowerCase(); const sm = normMat(s).toLowerCase();
        setBusq(xs.filter((c) => [nombreCli(c.cliente), c.cliente && telsDe(c.cliente).join(" "), c.titulo, c.notas, vehCita(c), c.vehiculo && asVeh(c.vehiculo).bastidor, c.garantia && c.garantia.numero, c.mecanico, tipoL(c.tipo)[1]].some((x) => n(x).includes(s) || (sm.length >= 4 && normMat(x).toLowerCase().includes(sm))))); }, 300);
      return () => { vivo = false; clearTimeout(t); }; }, [q]);
    // Atajos de teclado (como Google): t hoy · d día · s semana · m mes · a agenda · ← →
    const mover = (n) => setFecha((f) => vista === "dia" ? addD(f, n) : vista === "semana" ? addD(f, 7 * n) : vista === "mes" ? new Date(f.getFullYear(), f.getMonth() + n, 1) : addD(f, 30 * n));
    useEffect(() => { const f = (e) => { const tg = e.target && e.target.tagName; if (/INPUT|TEXTAREA|SELECT/.test(tg) || e.ctrlKey || e.metaKey || e.altKey || editor || abierta) return;
        const k = e.key.toLowerCase(); if (k === "t") setFecha(d0(new Date())); else if (k === "d") setVista("dia"); else if (k === "s" || k === "w") setVista("semana"); else if (k === "m") setVista("mes"); else if (k === "a") setVista("agenda");
        else if (e.key === "ArrowLeft") mover(-1); else if (e.key === "ArrowRight") mover(1); else if ((k === "c" || k === "n") && !ro) nueva(); else return; e.preventDefault(); };
      window.addEventListener("keydown", f); return () => window.removeEventListener("keydown", f); }, [vista, editor, abierta, colocar]);
    // Filtros
    const visible = (c) => (verAnuladas || c.estado !== "anulada") && (mecsDe(c).length ? mecsDe(c).some((m) => !ocultos.has(m)) : !ocultos.has("__sin"));
    const vis = capas.citas ? citas.filter(visible) : [];
    const togCapa = (k) => setCapas((c) => ({ ...c, [k]: !c[k] }));
    const togSede = (k) => setSedesOff((s) => { const n = new Set(s); if (n.has(k)) n.delete(k); else n.add(k); return n; });
    const sedes = useMemo(() => [...new Set([...SEDES_BASE, ...reservas.flatMap((r) => [r.sede_salida, r.sede_devolucion]).filter(Boolean)])], [reservas]);
    const fDM = (x) => { const d = typeof x === "string" && x.length === 10 ? deKey(x) : new Date(x); return `${DIAS_C[d.getDay()]} ${d.getDate()}/${d.getMonth() + 1}`; };
    const abrirReserva = (r, que) => setInfo({ titulo: `${que === "salida" ? "↗ Salida" : "↙ Devolución"} · ${vehRes(r)}`, color: capaC(que === "salida" ? "salidas" : "devol")[2],
      lineas: [["Reserva", r.numero], ["Cliente", r.cliente], ["Vehículo", r.vehiculo || (r.matricula ? r.matricula : "Sin vehículo asignado todavía")], ["Clase", r.clase],
        ["Salida", r.salida_at ? `${fDM(r.salida_at)} · ${hm(new Date(r.salida_at))} · ${r.sede_salida || ""}` : null], ["Devolución", r.devolucion_at ? `${fDM(r.devolucion_at)} · ${hm(new Date(r.devolucion_at))} · ${r.sede_devolucion || ""}` : null],
        ["Estado en HQ", { open: "Confirmada", rental: "En alquiler", completed: "Terminada" }[r.estado] || r.estado]],
      pie: "Dato de HQ (solo lectura, se actualiza cada 10 minutos). Para cambiar la reserva, hazlo en HQ." });
    const abrirEnt = (m) => ro ? setInfo({ titulo: `🔑 Entrega ${m.numero}`, color: capaC("entregas")[2], lineas: [["Cliente", m.cliente ? nombreCli(m.cliente) : null], ["Vehículo", vehTxt(m.vehiculo)], ["Entrega comprometida", fDM(m.fecha_entrega)]], pie: "Expediente de vehículo nuevo (lo llevan el taller y los comerciales)." }) : abrirEntrega(m);
    const abrirVac = (v) => admin ? setVacEd(v) : setInfo({ titulo: `${tipoAus(v)[2]} ${tipoAus(v)[1]} · ${v.persona}`, color: capaC("vac")[2], lineas: [["Persona", v.persona], ["Desde", fDM(v.desde)], ["Hasta (incluido)", fDM(v.hasta)], ["Nota", v.nota]] });
    const extras = useMemo(() => { const xs = []; const sedeOk = (x) => !sedesOff.has(x || "—");
      if (capas.vac) vacs.forEach((v) => { for (let d = deKey(v.desde), n = 0; keyD(d) <= v.hasta && n < 400; d = addD(d, 1), n++) { const [, , col, bg] = capaC("vac");
        const [, tl, ti] = tipoAus(v); const hTxt = esHorario(v) && Array.isArray(v.turnos) ? " " + txtTurnos(v.turnos) : "";
        xs.push({ k: "v" + v.id + keyD(d), dia: keyD(d), orden: -3, txt: `${ti} ${v.persona}${hTxt}`, largo: `${ti} ${tl} · ${v.persona}${hTxt}${v.nota ? " · " + v.nota : ""}`, title: `${tl} de ${v.persona}: del ${fDM(v.desde)} al ${fDM(v.hasta)}${v.nota ? " · " + v.nota : ""}`, color: col, bg, solido: true, attr: { "data-cal-vac": v.id }, onClick: () => abrirVac(v) }); } });
      if (capas.entregas) entregas.forEach((m) => { const [, , col, bg] = capaC("entregas");
        xs.push({ k: "e" + m.id, dia: m.fecha_entrega, orden: -2, txt: `🔑 Entrega ${m.numero} · ${m.cliente ? nombreCli(m.cliente) : ""}`, corto: `🔑 ${m.numero}`, largo: `🔑 Entrega comprometida ${m.numero} · ${m.cliente ? nombreCli(m.cliente) : ""} · ${vehTxt(m.vehiculo)}`, title: `Entrega comprometida · ${m.numero} · ${vehTxt(m.vehiculo)}`, color: col, bg, attr: { "data-cal-entrega": m.id }, onClick: () => abrirEnt(m) }); });
      reservas.forEach((r) => {
        [["salidas", "salida", r.salida_at, r.sede_salida, "↗"], ["devol", "devolucion", r.devolucion_at, r.sede_devolucion, "↙"]].forEach(([capa, que, at, sede, ic]) => {
          if (!capas[capa] || !at || !sedeOk(sede)) return; const d = new Date(at); const [, , col, bg] = capaC(capa);
          xs.push({ k: que[0] + r.id, dia: keyD(d), orden: minDe(d), txt: `${ic} ${hm(d)} ${vehRes(r)} · ${sede || ""}`, corto: `${ic} ${hm(d)} ${vehRes(r)}`,
            largo: `${ic} ${hm(d)} · ${que === "salida" ? "Salida" : "Devolución"} ${vehRes(r)} · ${sede || ""} · ${r.cliente || ""} · ${r.numero}`, title: `${que === "salida" ? "Salida" : "Devolución"} · ${r.numero} · ${r.cliente || ""} · ${r.vehiculo || "sin vehículo"} · ${sede || ""}`,
            color: col, bg, attr: { [que === "salida" ? "data-cal-salida" : "data-cal-devol"]: r.id }, onClick: () => abrirReserva(r, que === "salida" ? "salida" : "devol") }); }); });
      return xs.sort((a, b) => a.orden - b.orden); }, [reservas, vacs, entregas, capas, sedesOff, ro, admin]);
    const cupoDe = (d) => cupoDia(keyD(d), citas, vacs, reservas);
    const CupoChip = ({ d, corto }) => { if (!laborable(d) && ![1, 2, 3, 4, 5].includes(d.getDay())) return null; const i = cupoDe(d); const col = i.libres <= 0 ? T.danger : i.libres <= 4 ? T.warn : T.ok;
      return h("div", { "data-cal-cupo-dia": keyD(d), title: resumenCupo(i), style: { fontSize: "10.5px", fontWeight: 800, color: col, marginTop: "2px", whiteSpace: "nowrap" } }, i.libres <= 0 ? "COMPLETO" : corto ? `${i.libres} h libres` : `${i.libres} de ${i.cap} h libres`); };
    const personas = useMemo(() => [...new Set([...MECANICOS.map((m) => m[0]).filter((x) => x !== "Agente externo"), ...vacs.map((v) => v.persona)])], [vacs]);
    const togMec = (k) => setOcultos((s) => { const n = new Set(s); if (n.has(k)) n.delete(k); else n.add(k); return n; });
    // Acciones
    const base = (ini, fin, extra) => ({ inicio: ini.toISOString(), fin: fin.toISOString(), tipo: colocar && colocar.garantia_id ? "garantia" : "taller", ...(colocar ? { cliente: colocar.cliente, caso_id: colocar.caso_id, garantia_id: colocar.garantia_id, vehiculo: colocar.vehiculo } : {}), ...(extra || {}) });
    const nueva = (dia, m0, m1, extra) => { const d = dia || (vista === "dia" ? fecha : laborable(new Date()) ? new Date() : fecha); const a = m0 != null ? m0 : 8 * 60; setEditor(base(conMin(d, a), conMin(d, m1 != null ? m1 : a + DUR_DEF), extra)); };
    const guardarRapido = async (c, patch, txt) => {
      const antes = citas; setCitas((xs) => xs.map((x) => (x.id === c.id ? { ...x, ...patch } : x)));
      const r = await sb().from("citas").update(patch).eq("id", c.id);
      if (r.error) { setCitas(antes); setAviso("No se pudo mover: " + r.error.message); } else { setAviso(txt); cargar(); }
    };
    // Antes de mover a otro día o mecánico: ¿cabe? (el administrador puede forzar con motivo)
    const cabe = async (c, patch) => { const n = { ...c, ...patch }; const k = keyD(new Date(n.inicio));
      n.horas_estimadas = horasCita(n.mecanico || null, new Date(n.inicio), new Date(n.fin), !!n.todo_dia); // las horas siguen al horario
      if (!cuentaCupo(n)) return true;
      const r = comprobarMover((await cupoRango(k, k)).de(k, c.id), n, c); if (r.ok) return true; // mover: solo cuenta no pasar de 8 h por mecánico
      if (!admin) { window.alert(r.txt + " No se ha movido."); return false; }
      const mot = window.prompt(r.txt + "\n\nPara moverla igualmente, escribe el motivo (queda anotado en la cita):", ""); if (!mot || !mot.trim()) return false; patch.forzada_motivo = mot.trim(); return true; };
    const onMover = async (c, col, m, origen) => { const dur = new Date(c.fin) - new Date(c.inicio); const ini = conMin(col.dia, Math.max(0, m)); const patch = { inicio: ini.toISOString(), fin: new Date(+ini + dur).toISOString() };
      const finConHoras = (mec) => { if (c.todo_dia) return; const h0 = horasDeMec(c, mecsDe(c)[0] || null); if (!(h0 > 0)) return; const a = ini.getHours() * 60 + ini.getMinutes(); const e = finParaHoras(mec || null, a, h0, ini); if (e > a) patch.fin = conMin(col.dia, e).toISOString(); };
      // Vista Día: pasar la cita de la columna de un mecánico a la de otro cambia ese mecánico (los demás se quedan)
      if (col.mec !== undefined && origen && origen.mec !== undefined && (col.mec || null) !== (origen.mec || null)) { const cur = mecsDe(c);
        const l = origen.mec ? cur.map((x) => (x === origen.mec ? col.mec : x)).filter(Boolean) : col.mec ? [col.mec, ...cur] : cur;
        patch.mecanicos = l.filter((x, i) => l.indexOf(x) === i); patch.mecanico = patch.mecanicos[0] || null; }
      finConHoras(patch.mecanico !== undefined ? patch.mecanico : mecsDe(c)[0]); if (!(await cabe(c, patch))) { cargar(); return; } guardarRapido(c, patch, `Cita movida a ${fCorta(ini)} ${hm(ini)}${col.mec !== undefined ? " · " + (col.mec || "sin mecánico") : ""}.`); };
    const onEstirar = async (c, m1) => { const ini = new Date(c.inicio); const fin = conMin(ini, m1); const patch = { fin: fin.toISOString() }; if (!(await cabe(c, patch))) { cargar(); return; } guardarRapido(c, patch, `Cita hasta las ${hm(fin)}.`); };
    const onMoverDia = async (id, dia) => { const c = citas.find((x) => x.id === id); if (!c) return; const i = new Date(c.inicio); if (mismo(i, dia)) return; const dur = new Date(c.fin) - i; const ini = conMin(dia, minDe(i));
      const patch = { inicio: ini.toISOString(), fin: new Date(+ini + dur).toISOString() }; if (!(await cabe(c, patch))) return; guardarRapido(c, patch, `Cita movida al ${fCorta(ini)}.`); };
    const abrirEntrega = (m) => irA(/^VO-/.test(String(m.numero || "")) ? "ocasion" : "montajes", { acllar_montaje_abrir: m.id });
    // Columnas
    const mecsVis = [...MECANICOS.map((m) => m[0]), null].filter((m) => !ocultos.has(m || "__sin"));
    let cols = [], colDe = () => -1;
    if (vista === "dia") { cols = mecsVis.map((m) => ({ dia: fecha, mec: m, label: m || "Sin asignar", color: m ? colorMec(m) : SIN_MEC }));
      colDe = (c) => { if (!mismo(new Date(c.inicio), fecha)) return -1; const ms = mecsDe(c); return ms.length ? ms.map((m) => cols.findIndex((x) => x.mec === m)) : cols.findIndex((x) => x.mec === null); }; }
    if (vista === "semana") { const l = lunes(fecha); const dias = Array.from({ length: 7 }, (_, i) => addD(l, i)).filter((d, i) => i < 5 || vis.some((c) => mismo(new Date(c.inicio), d)) || extras.some((x) => x.dia === keyD(d)));
      cols = dias.map((d) => ({ dia: d, label: `${DIAS_C[d.getDay()]} ${d.getDate()}` })); colDe = (c) => cols.findIndex((x) => mismo(x.dia, new Date(c.inicio))); }
    const titulo = vista === "dia" ? `${DIAS[fecha.getDay()]} ${fecha.getDate()} de ${MESES[fecha.getMonth()]} de ${fecha.getFullYear()}`
      : vista === "semana" ? (() => { const a = lunes(fecha), b = addD(a, 6); return a.getMonth() === b.getMonth() ? `${a.getDate()} – ${b.getDate()} de ${MESES[a.getMonth()]} ${a.getFullYear()}` : `${a.getDate()} ${MESES[a.getMonth()].slice(0, 3)} – ${b.getDate()} ${MESES[b.getMonth()].slice(0, 3)} ${b.getFullYear()}`; })()
      : vista === "mes" ? `${MESES[fecha.getMonth()]} ${fecha.getFullYear()}` : `Desde el ${fecha.getDate()} de ${MESES[fecha.getMonth()]}`;
    const marcados = useMemo(() => new Set(citas.filter((c) => c.estado === "programada").map((c) => keyD(new Date(c.inicio)))), [citas]);
    // Resumen del día (vista día): cuántas citas tiene cada mecánico
    const cuenta = (m) => vis.filter((c) => mismo(new Date(c.inicio), fecha) && (m ? mecsDe(c).includes(m) : !mecsDe(c).length) && c.estado === "programada").length;
    const B = (on) => ({ ...btn(T, on ? "p" : "s"), padding: "6px 12px", fontSize: "13px" });
    return h("div", { "data-cal": "1", style: { fontFamily: F.body, color: T.ink } },
      // barra superior
      h("div", { style: { display: "flex", gap: "8px", alignItems: "center", flexWrap: "wrap", marginBottom: "12px" } },
        h("button", { "data-cal-hoy": "1", onClick: () => setFecha(d0(new Date())), style: B(false) }, "Hoy"),
        h("button", { "aria-label": "Anterior", "data-cal-prev": "1", onClick: () => mover(-1), style: { ...B(false), padding: "6px 10px" } }, "‹"),
        h("button", { "aria-label": "Siguiente", "data-cal-next": "1", onClick: () => mover(1), style: { ...B(false), padding: "6px 10px" } }, "›"),
        h("div", { "data-cal-titulo": "1", style: { fontFamily: F.display, fontSize: "20px", fontWeight: 800, marginRight: "auto", marginLeft: "6px" } }, titulo.charAt(0).toUpperCase() + titulo.slice(1), cargando ? h("span", { style: { fontSize: "12px", color: T.inkSoft, fontWeight: 600, marginLeft: "8px", textTransform: "none" } }, "cargando…") : null),
        h("input", { type: "search", "data-cal-buscar": "1", "aria-label": "Buscar citas", value: q, onChange: (e) => setQ(e.target.value), placeholder: "Buscar cliente, matrícula, nº…", style: { ...inp(T), width: "220px", padding: "7px 10px" } }),
        h("div", { style: { display: "flex", gap: "2px", background: T.bg, borderRadius: "10px", padding: "3px" } },
          [["dia", "Día"], ["semana", "Semana"], ["mes", "Mes"], ["agenda", "Agenda"]].map(([k, l]) => h("button", { key: k, "data-cal-vista": k, onClick: () => setVista(k), style: { border: "none", borderRadius: "8px", padding: "6px 12px", cursor: "pointer", fontSize: "13px", fontWeight: 800, background: vista === k ? T.surface : "transparent", color: vista === k ? T.ink : T.inkSoft, boxShadow: vista === k ? "0 1px 3px rgba(15,27,46,.15)" : "none" } }, l))),
        admin ? h("button", { "data-cal-vac-nueva": "1", onClick: () => setVacEd({ desde: keyD(vista === "dia" ? fecha : new Date()) }), style: { ...btn(T, "s"), padding: "7px 12px", color: "#7E22CE", borderColor: "#C4B5FD" } }, "+ Vacaciones / ausencia") : null,
        ro || !jefe ? null : h("button", { "data-cal-prioridades-btn": "1", onClick: () => setPrioAbierto(true), title: "Prioridad de cada vehículo por montar, preparar o reparar", style: { ...btn(T, "s"), padding: "7px 14px" } }, "⚑ Prioridades"),
        ro || !jefe ? null : h("button", { "data-cal-bloque-nuevo": "1", onClick: () => { const d = vista === "dia" ? fecha : new Date(); setBloque({ fecha: keyD(laborable(d) ? d : fecha) }); }, style: { ...btn(T, "s"), padding: "7px 14px" } }, "🔧 Bloque de trabajo"),
        ro ? null : h("button", { "data-cal-nueva": "1", onClick: () => nueva(), style: { ...btn(T, "p"), padding: "7px 14px" } }, "+ Nueva cita")),
      colocar ? h("div", { "data-cal-colocar": "1", style: { display: "flex", gap: "10px", alignItems: "center", justifyContent: "space-between", background: "#EEF2FF", border: `1px solid ${T.rust}`, borderRadius: "10px", padding: "9px 12px", marginBottom: "10px", fontSize: "13.5px" } },
        h("span", null, "📅 Dando cita a ", h("b", null, colocar.cliente ? nombreCli(colocar.cliente) : "—"), colocar.txt ? ` (${colocar.txt})` : "", ": arrastra sobre el hueco del calendario o pulsa «+ Nueva cita»."),
        h("button", { onClick: () => setColocar(null), style: { ...btn(T, "s"), padding: "3px 10px", fontSize: "12px" } }, "Cancelar")) : null,
      aviso ? h("div", { "data-cal-aviso": "1", onClick: () => setAviso(""), style: { position: "fixed", left: "50%", bottom: "24px", transform: "translateX(-50%)", zIndex: 1300, fontSize: "13.5px", fontWeight: 700, color: "#fff", background: /No se pudo/.test(aviso) ? "#B91C1C" : "#0F1B2E", borderRadius: "10px", padding: "10px 16px", boxShadow: "0 8px 24px rgba(15,27,46,.3)", cursor: "pointer" } }, aviso) : null,
      err ? h("div", { style: { color: T.danger, fontSize: "13px", marginBottom: "8px" } }, err) : null,
      h("div", { style: { display: "grid", gridTemplateColumns: "210px 1fr", gap: "16px", alignItems: "start" } },
        // lateral: mini calendario y mecánicos
        h("div", { style: { display: "flex", flexDirection: "column", gap: "16px", position: "sticky", top: "60px" } },
          h("div", { style: { background: T.surface, border: `1px solid ${T.border}`, borderRadius: "12px", padding: "10px" } }, h(MiniMes, { T, fecha, marcados, onElegir: (d) => { setFecha(d0(d)); setQ(""); } })),
          h("div", { "data-cal-capas": "1", style: { background: T.surface, border: `1px solid ${T.border}`, borderRadius: "12px", padding: "10px" } }, h(Lbl, { T }, "Mostrar"),
            CAPAS.map(([k, l, c]) => h("label", { key: k, "data-cal-capa": k, style: { display: "flex", alignItems: "center", gap: "8px", fontSize: "13px", padding: "3px 0", cursor: "pointer" } },
              h("input", { type: "checkbox", checked: !!capas[k], onChange: () => togCapa(k), style: { accentColor: c, width: "16px", height: "16px" } }),
              h("span", { style: { width: "12px", height: "12px", borderRadius: "3px", background: c } }), h("span", { style: { flex: 1 } }, l))),
            capas.salidas || capas.devol ? h("div", { style: { marginTop: "8px", paddingTop: "8px", borderTop: `1px solid ${T.border}` } },
              h("div", { style: { fontSize: "11px", fontWeight: 800, color: T.inkSoft, textTransform: "uppercase", letterSpacing: ".06em", marginBottom: "4px" } }, "Sedes (alquiler)"),
              sedes.map((sd) => h("label", { key: sd, "data-cal-sede": sd, style: { display: "flex", alignItems: "center", gap: "8px", fontSize: "13px", padding: "2px 0", cursor: "pointer" } },
                h("input", { type: "checkbox", checked: !sedesOff.has(sd), onChange: () => togSede(sd), style: { width: "15px", height: "15px" } }), sd))) : null),
          capas.citas ? h("div", { style: { background: T.surface, border: `1px solid ${T.border}`, borderRadius: "12px", padding: "10px" } }, h(Lbl, { T }, "Mecánicos"),
            [...MECANICOS, [null, SIN_MEC]].map(([m, c]) => { const k = m || "__sin"; const on = !ocultos.has(k);
              return h("label", { key: k, "data-cal-filtro": m || "Sin asignar", style: { display: "flex", alignItems: "center", gap: "8px", fontSize: "13px", padding: "3px 0", cursor: "pointer" } },
                h("input", { type: "checkbox", checked: on, onChange: () => togMec(k), style: { accentColor: c, width: "16px", height: "16px" } }),
                h("span", { style: { width: "12px", height: "12px", borderRadius: "3px", background: c } }), h("span", { style: { flex: 1 } }, m || "Sin asignar"),
                vista === "dia" ? h("span", { style: { fontSize: "11.5px", color: T.inkSoft } }, cuenta(m) || "") : null); }),
            h("label", { style: { display: "flex", alignItems: "center", gap: "8px", fontSize: "12.5px", paddingTop: "8px", marginTop: "6px", borderTop: `1px solid ${T.border}`, color: T.inkSoft } }, h("input", { type: "checkbox", "data-cal-anuladas": "1", checked: verAnuladas, onChange: (e) => setVerAnuladas(e.target.checked) }), "Ver citas anuladas")) : null,
          ro ? null : h("div", { style: { fontSize: "11.5px", color: T.inkSoft, lineHeight: 1.5 } }, "Arrastra en un hueco para crear una cita; arrastra una cita para moverla y su borde inferior para cambiar la duración. Teclas: T hoy · D día · S semana · M mes · A agenda · ← →")),
        // vista
        h("div", { style: { minWidth: 0 } },
          busq ? h("div", null, h("div", { style: { fontSize: "13px", color: T.inkSoft, marginBottom: "8px" } }, `${busq.length} cita${busq.length === 1 ? "" : "s"} encontrada${busq.length === 1 ? "" : "s"} para «${q}» `, h("button", { onClick: () => setQ(""), style: { ...btn(T, "s"), padding: "2px 9px", fontSize: "12px" } }, "Quitar búsqueda")),
              h(VistaAgenda, { T, citas: busq, extras: [], onAbrir: setAbierta, vacio: "Ninguna cita coincide con la búsqueda." }))
          : vista === "mes" ? h(VistaMes, { T, fecha, citas: vis, extras, ro, cupoChip: capas.citas ? (d) => h(CupoChip, { d, corto: true }) : null, onDia: (d) => { setFecha(d0(d)); setVista("dia"); }, onAbrir: setAbierta, onNueva: (d) => nueva(d), onMoverDia })
          : vista === "agenda" ? h(VistaAgenda, { T, citas: vis.filter((c) => new Date(c.fin) >= d0(fecha)), extras, desde: keyD(fecha), onAbrir: setAbierta, vacio: "No hay nada en los próximos 60 días con los filtros elegidos." })
          : h("div", { style: { border: `1px solid ${T.border}`, borderRadius: "12px", overflow: "hidden", background: T.surface } },
              h("div", { style: { display: "grid", gridTemplateColumns: `${GUT}px repeat(${cols.length}, 1fr)`, borderBottom: `1px solid ${T.border}`, position: "sticky", top: 0, background: T.surface, zIndex: 8 } },
                h("div"),
                cols.map((c, i) => vista === "dia"
                  ? h("div", { key: i, "data-cal-colhead": c.label, style: { padding: "8px 6px", textAlign: "center", borderLeft: `1px solid ${T.border}`, fontSize: "13px", fontWeight: 800, color: c.color, borderBottom: `3px solid ${c.color}` } }, c.label)
                  : h("button", { key: i, onClick: () => { setFecha(d0(c.dia)); setVista("dia"); }, title: "Ver el día por mecánico", style: { padding: "6px", textAlign: "center", border: "none", borderLeft: `1px solid ${T.border}`, background: "transparent", cursor: "pointer", fontFamily: "inherit" } },
                      h("div", { style: { fontSize: "11px", fontWeight: 800, color: mismo(c.dia, new Date()) ? T.rust : T.inkSoft, textTransform: "uppercase" } }, DIAS_C[c.dia.getDay()]),
                      h("div", { style: { fontSize: "20px", fontWeight: 800, color: mismo(c.dia, new Date()) ? T.rust : T.ink } }, c.dia.getDate()),
                      capas.citas ? h(CupoChip, { d: c.dia }) : null))),
              vista === "dia" && capas.citas ? h("div", { "data-cal-cupo-hoy": "1", style: { fontSize: "12.5px", padding: "6px 10px", borderBottom: `1px solid ${T.border}`, background: T.bg } }, h("b", null, "Horas para citas: "), resumenCupo(cupoDe(fecha)), " · ", MEC_CUPO.map((m) => { const pm = cupoDe(fecha).porMec[m]; return `${m} ${pm.disponible ? `${pm.usado}/${pm.cap} h` : "✕"}`; }).join(" · ")) : null,
              vista === "dia" && capas.citas && !ro && jefe && verSug && keyD(fecha) >= keyD(new Date()) && laborable(fecha) ? (() => { const sg = sugerir(cupoDe(fecha), trabajos);
                if (!sg.length) return null; const pr = (t) => prioDe(t.prioridad);
                return h("div", { "data-cal-sugerencias": "1", style: { padding: "8px 10px", borderBottom: `1px solid ${T.border}`, background: T.brandSoft || T.bg, display: "flex", flexDirection: "column", gap: "6px" } },
                  h("div", { style: { display: "flex", justifyContent: "space-between", alignItems: "center", gap: "8px" } }, h("b", { style: { fontSize: "12.5px" } }, "💡 Sugerencias para completar la jornada"),
                    h("button", { onClick: () => setVerSug(false), style: { ...btn(T), padding: "1px 8px", fontSize: "12px" } }, "Ocultar")),
                  sg.map((x) => h("div", { key: x.mec, "data-cal-sug": x.mec, style: { display: "flex", alignItems: "center", gap: "8px", flexWrap: "wrap", fontSize: "13px" } },
                    h("span", { style: { fontWeight: 700, minWidth: "130px" } }, `${x.mec} · ${x.libre} h libres`), "→",
                    h("span", { style: { flex: "1 1 240px" } }, `${x.t.kind === "alquiler" ? "🚐" : x.t.vo ? "🧰" : "🔧"} ${x.t.lbl} `, h("span", { style: { fontSize: "11px", fontWeight: 700, color: "#fff", background: pr(x.t)[2], borderRadius: "999px", padding: "1px 7px" } }, pr(x.t)[1])),
                    h("button", { "data-cal-sug-asignar": x.mec, onClick: () => setBloque({ fecha: keyD(fecha), mecanico: x.mec, trabajo: x.t.key }), style: { ...btn(T, "p"), padding: "4px 10px", fontSize: "12.5px" } }, "Asignar bloque"))));
              })() : null,
              h(FilaTodoDia, { T, cols, citas: vis, extras, colDe, onAbrir: setAbierta, unaFila: vista === "dia" }),
              h("div", { "data-cal-scroll": "1", style: { maxHeight: "calc(100vh - 230px)", minHeight: "420px", overflowY: "auto" } },
                h(Cuadricula, { T, cols, citas: vis, colDe, ro, onAbrir: setAbierta, onMover, onEstirar, onCrear: (col, m0, m1) => nueva(col.dia, m0, m1, col.mec !== undefined ? { mecanico: col.mec } : undefined) }))))),
      prioAbierto ? h(Prioridades, { T, F, onClose: () => { setPrioAbierto(false); setRecargaT((x) => x + 1); } }) : null,
      bloque ? h(BloqueTrabajo, { T, F, inicial: bloque, onClose: () => setBloque(null), onSaved: (c) => { setBloque(null); setRecargaT((x) => x + 1); setAviso(`Bloque de trabajo guardado: ${fCorta(new Date(c.inicio))} · ${mecsDe(c).join(" y ")} · ${String(c.horas_estimadas).replace(".", ",")} h.`); cargar(); } }) : null,
      editor ? h(Editor, { T, F, inicial: editor, onBloque: jefe ? (b) => { setEditor(null); setBloque(b); } : null, onClose: () => setEditor(null), onSaved: (c) => { setEditor(null); setColocar(null); setAviso(editor.id ? "Cita guardada." : `Cita creada: ${fCorta(new Date(c.inicio))} ${c.todo_dia ? "" : hm(new Date(c.inicio))}.`); setFecha(d0(new Date(c.inicio))); cargar(); } }) : null,
      info ? h(Info, { T, F, ...info, onClose: () => setInfo(null) }) : null,
      vacEd ? h(VacEditor, { T, F, inicial: vacEd, personas, onClose: () => setVacEd(null), onSaved: (m) => { setVacEd(null); setAviso(m); cargar(); } }) : null,
      abierta ? h(Detalle, { T, F, ro, cita: citas.find((x) => x.id === abierta.id) || (busq || []).find((x) => x.id === abierta.id) || abierta, onClose: () => setAbierta(null), onCambiado: cargar, onCliente: (id) => setFichaId(id),
        onEditar: () => { const c = citas.find((x) => x.id === abierta.id) || abierta; setAbierta(null); setEditor({ ...c }); },
        onDuplicar: () => { const c = citas.find((x) => x.id === abierta.id) || abierta; setAbierta(null); const dur = new Date(c.fin) - new Date(c.inicio); const ini = addD(new Date(c.inicio), 7);
          setEditor({ ...c, id: undefined, estado: undefined, aviso_cliente_at: undefined, inicio: ini.toISOString(), fin: new Date(+ini + dur).toISOString() }); } }) : null,
      fichaId && window.AcllarGarantias && window.AcllarGarantias.FichaCliente ? h(window.AcllarGarantias.FichaCliente, { T, F, id: fichaId, onClose: () => setFichaId(null), onChanged: cargar }) : null);
  }

  // ---------- Aviso de cierre: a partir de las 16:00, lo que acabó y sigue sin cerrar ----------
  // Para que las horas registradas sean las reales: hay que decir a qué hora terminó cada trabajo (o que no se hizo).
  // Lo de días anteriores sin cerrar sale siempre. Solo se puede posponer 30 minutos.
  const HORA_AVISO = 16, SNOOZE_K = "acllar_cierre_pospuesto";
  function AvisoCierre({ T, F }) {
    const [pend, setPend] = useState([]); const [abierto, setAbierto] = useState(false); const [tick, setTick] = useState(0);
    const [fines, setFines] = useState({}); const [rep2, setRep2] = useState({}); const [trab, setTrab] = useState(null); const [err, setErr] = useState("");
    const [ctx, setCtx] = useState({}); const [verQue, setVerQue] = useState({});
    const admin = esAdminCal();
    const cargarP = async () => { if (!admin) return; const ahora = new Date(), hoyK = keyD(ahora);
      const { data } = await sb().from("citas").select("*").eq("estado", "programada").in("tipo", ["taller", "garantia"]).lt("fin", ahora.toISOString()).gte("fin", new Date(Date.now() - 60 * 864e5).toISOString()).order("inicio");
      const xs = (data || []).filter((c) => !c.todo_dia && (keyD(new Date(c.inicio)) < hoyK || ahora.getHours() >= HORA_AVISO)); setPend(xs); if (!xs.length) setAbierto(false);
      // para acordarse de qué era: cliente, caso / garantía / expediente
      const uniq = (a) => [...new Set(a.filter(Boolean))];
      const kIds = uniq(xs.map((c) => c.caso_id)), gIds = uniq(xs.map((c) => c.garantia_id)), mIds = uniq(xs.map((c) => c.montaje_id)), cIds = uniq(xs.map((c) => c.cliente_id));
      const [k, g, m, cl] = await Promise.all([kIds.length ? sb().from("crm_casos").select("id,tipo,estado,consulta,vehiculo,cliente_id").in("id", kIds) : { data: [] },
        gIds.length ? sb().from("garantias").select("id,numero,descripcion,vehiculo,cliente_id").in("id", gIds) : { data: [] },
        mIds.length ? sb().from("montajes").select("id,numero,tipo,vehiculo").in("id", mIds) : { data: [] },
        cIds.length ? sb().from("crm_clientes").select("id,nombre,apellidos").in("id", cIds) : { data: [] }]);
      const by = (r) => Object.fromEntries((r.data || []).map((x) => [x.id, x]));
      setCtx({ k: by(k), g: by(g), m: by(m), cl: by(cl) }); };
    useEffect(() => { cargarP(); const t = setInterval(() => { cargarP(); setTick((x) => x + 1); }, 60000); return () => clearInterval(t); }, []);
    if (!admin || !pend.length) return null;
    let pospuesto = 0; try { pospuesto = Number(localStorage.getItem(SNOOZE_K)) || 0; } catch (e) {}
    const hmD = (d) => `${pad(d.getHours())}:${pad(d.getMinutes())}`, fc = (d) => `${pad(d.getDate())}/${pad(d.getMonth() + 1)}`;
    const fH = (x) => String(Math.round(x * 100) / 100).replace(".", ",");
    const cerrar = async (c, estado) => { setErr(""); const ini = new Date(c.inicio), fin0 = new Date(c.fin); const p = { estado };
      if (estado === "realizada") { const t0 = fines[c.id] || hmD(fin0); const [hh, mm] = t0.split(":").map(Number); const fin = new Date(ini); fin.setHours(hh || 0, mm || 0, 0, 0);
        if (!(fin > ini)) { setErr("La hora de fin tiene que ser posterior al inicio."); return; }
        if (+fin !== +fin0) { p.fin = fin.toISOString(); p.horas_previstas = c.horas_previstas != null ? c.horas_previstas : c.horas_estimadas; p.horas_estimadas = Math.round(horasCita(mecsDe(c)[0] || c.mecanico || null, ini, fin, false) * 100) / 100 || Math.round((fin - ini) / 36e3) / 100; }
        if (c.alquiler && rep2[c.id]) p.alquiler = { ...c.alquiler, reparado: true }; }
      setTrab(c.id); const { error } = await sb().from("citas").update(p).eq("id", c.id); setTrab(null);
      if (error) { setErr("No se pudo guardar: " + error.message); return; }
      if (p.alquiler) avisarAlquiler(); setPend((xs) => xs.filter((x) => x.id !== c.id)); };
    const banner = Date.now() > pospuesto ? h("div", { "data-cal-aviso-cierre": String(pend.length), style: { position: "fixed", left: "50%", top: "10px", transform: "translateX(-50%)", zIndex: 1400, background: "#DC2626", color: "#fff", borderRadius: "14px", padding: "12px 16px", boxShadow: "0 10px 30px rgba(220,38,38,.45)", display: "flex", alignItems: "center", gap: "12px", flexWrap: "wrap", fontFamily: F.body, maxWidth: "calc(100vw - 20px)", animation: "acllarLatido 1.6s ease-in-out infinite" } },
        h("style", null, "@keyframes acllarLatido{0%,100%{box-shadow:0 10px 30px rgba(220,38,38,.45)}50%{box-shadow:0 0 0 6px rgba(220,38,38,.25),0 10px 30px rgba(220,38,38,.6)}}"),
        h("div", null, h("div", { style: { fontWeight: 800, fontSize: "15px" } }, `⏱ ${pend.length} trabajo${pend.length > 1 ? "s" : ""} sin cerrar`), h("div", { style: { fontSize: "12.5px", opacity: 0.95 } }, "Define cuánto duró cada uno para que cuenten las horas reales.")),
        h("button", { "data-cal-aviso-abrir": "1", onClick: () => setAbierto(true), style: { cursor: "pointer", border: "none", borderRadius: "10px", padding: "8px 14px", background: "#fff", color: "#B91C1C", fontWeight: 800, fontSize: "14px", fontFamily: F.body } }, "Cerrar ahora"),
        h("button", { "data-cal-aviso-posponer": "1", onClick: () => { try { localStorage.setItem(SNOOZE_K, String(Date.now() + 30 * 60000)); } catch (e) {} setTick((x) => x + 1); }, style: { cursor: "pointer", border: "1px solid rgba(255,255,255,.6)", borderRadius: "10px", padding: "7px 10px", background: "transparent", color: "#fff", fontWeight: 700, fontSize: "12.5px", fontFamily: F.body } }, "En 30 min")) : null;
    const lista = abierto ? h("div", { role: "dialog", "aria-label": "Cerrar trabajos", "data-cal-cierre": "1", style: { position: "fixed", inset: 0, zIndex: 1410, display: "flex", alignItems: "flex-start", justifyContent: "center", overflowY: "auto", padding: "30px 12px" } },
        h("div", { onClick: () => setAbierto(false), style: { position: "fixed", inset: 0, background: "rgba(15,27,46,.45)" } }),
        h("div", { style: { position: "relative", width: "min(820px, 100%)", background: T.surface, borderRadius: "16px", borderTop: "5px solid #DC2626", padding: "20px", display: "flex", flexDirection: "column", gap: "10px", fontFamily: F.body, color: T.ink } },
          h("div", { style: { display: "flex", justifyContent: "space-between", alignItems: "center" } }, h("div", { style: { fontFamily: F.display, fontSize: "20px", fontWeight: 800 } }, "¿Cuánto duró cada trabajo?"),
            h("button", { onClick: () => setAbierto(false), "aria-label": "Cerrar", style: { border: "none", background: "transparent", cursor: "pointer", fontSize: "22px", color: T.inkSoft } }, "×")),
          h("div", { style: { fontSize: "13px", color: T.inkSoft } }, "Pon la hora a la que terminó de verdad (viene la prevista) y pulsa «Hecho». Si no se llegó a hacer, «No se hizo»."),
          err ? h("div", { style: { color: T.danger, fontSize: "13px", fontWeight: 600 } }, err) : null,
          pend.map((c) => { const ini = new Date(c.inicio), fin0 = new Date(c.fin), t0 = fines[c.id] || hmD(fin0); const [hh, mm] = t0.split(":").map(Number); const fn = new Date(ini); fn.setHours(hh || 0, mm || 0, 0, 0);
            const hReal = fn > ini ? horasCita(mecsDe(c)[0] || c.mecanico || null, ini, fn, false) : 0, cliente = c.caso_id || c.garantia_id;
            return h("div", { key: c.id, "data-cal-cierre-fila": c.id, style: { borderTop: `1px solid ${T.border}`, paddingTop: "10px", display: "flex", gap: "10px", alignItems: "center", flexWrap: "wrap" } },
              h("div", { style: { flex: "1 1 260px", minWidth: 0 } }, h("div", { style: { fontWeight: 700, fontSize: "14px", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" } }, (c.titulo || "Cita").split("\n")[0]),
                h("div", { style: { fontSize: "12.5px", color: T.inkSoft } }, `${fc(ini)} · ${mecsDe(c).join(" y ") || "sin mecánico"} · previsto ${hmD(ini)}–${hmD(fin0)} (${fH(Number(c.horas_estimadas) || 0)} h)`),
                (() => { const K = (ctx.k || {})[c.caso_id], G = (ctx.g || {})[c.garantia_id], M = (ctx.m || {})[c.montaje_id], CL = (ctx.cl || {})[c.cliente_id || (K && K.cliente_id) || (G && G.cliente_id)];
                  const veh = c.vehiculo ? vehTxt(c.vehiculo) : K && K.vehiculo ? K.vehiculo : G && G.vehiculo ? vehTxt(G.vehiculo) : M && M.vehiculo ? vehTxt(M.vehiculo) : "";
                  const que = K ? K.consulta : G ? G.descripcion : c.alquiler ? (c.alquiler.danos || []).map((x) => "- " + x.txt).join("\n") : c.notas || "";
                  const ir = K ? ["Abrir caso →", () => { setAbierto(false); irA("clientes", { acllar_crm_abrir_caso: K.id }); }] : G ? [`Abrir garantía ${G.numero} →`, () => { setAbierto(false); irA("garantias", { acllar_garantia_abrir: G.id }); }]
                    : M ? [`Abrir expediente ${M.numero} →`, () => { setAbierto(false); irA(M.tipo === "ocasion" ? "ocasion" : "montajes", { acllar_montaje_abrir: M.id }); }] : null;
                  const abierto2 = !!verQue[c.id];
                  return h("div", { style: { marginTop: "3px" } },
                    h("div", { style: { fontSize: "12.5px" } }, [CL ? nombreCli(CL) : null, veh].filter(Boolean).join(" · "),
                      que ? h("button", { "data-cal-cierre-ver": c.id, onClick: () => setVerQue((x) => ({ ...x, [c.id]: !abierto2 })), style: { border: "none", background: "transparent", color: T.brandInk || T.rust, cursor: "pointer", fontWeight: 700, fontSize: "12.5px", padding: "0 0 0 8px", fontFamily: F.body } }, abierto2 ? "Ocultar ▴" : "Ver qué era ▾") : null,
                      ir ? h("button", { "data-cal-cierre-ir": c.id, onClick: ir[1], style: { border: "none", background: "transparent", color: T.brandInk || T.rust, cursor: "pointer", fontWeight: 700, fontSize: "12.5px", padding: "0 0 0 8px", fontFamily: F.body } }, ir[0]) : null),
                    abierto2 && que ? h("div", { "data-cal-cierre-que": c.id, style: { marginTop: "4px", fontSize: "12.5px", whiteSpace: "pre-wrap", background: T.bg, borderRadius: "8px", padding: "6px 8px", maxHeight: "140px", overflowY: "auto" } }, que) : null); })()),
              h("label", { style: { display: "flex", alignItems: "center", gap: "6px", fontSize: "13px" } }, "Terminó a las", h("input", { type: "time", step: 900, "aria-label": "Terminó a las", value: t0, onChange: (ev) => setFines((x) => ({ ...x, [c.id]: ev.target.value })), style: { ...inp(T), width: "auto", padding: "6px 8px" } })),
              h("span", { style: { fontSize: "12.5px", fontWeight: 700, minWidth: "52px" } }, hReal > 0 ? `${fH(hReal)} h` : "—"),
              c.alquiler ? h("label", { style: { display: "flex", alignItems: "center", gap: "5px", fontSize: "12.5px" } }, h("input", { type: "checkbox", "data-cal-cierre-reparado": c.id, checked: !!rep2[c.id], onChange: (ev) => setRep2((x) => ({ ...x, [c.id]: ev.target.checked })) }), "Quedó reparado") : null,
              h("button", { "data-cal-cierre-hecho": c.id, disabled: trab === c.id, onClick: () => cerrar(c, "realizada"), style: btn(T, "p") }, "✓ Hecho"),
              cliente ? h("button", { "data-cal-cierre-novino": c.id, disabled: trab === c.id, onClick: () => cerrar(c, "no_presentado"), style: btn(T, "s") }, "No vino") : null,
              h("button", { "data-cal-cierre-no": c.id, disabled: trab === c.id, onClick: () => cerrar(c, "anulada"), style: btn(T, "s") }, "No se hizo")); }))) : null;
    return h(React.Fragment, null, banner, lista);
  }
  window.AcllarCalendario = Calendario;
  window.AcllarCalendario.AvisoCierre = AvisoCierre;
  window.AcllarCalendario.cupo = { mecsDe, horasCita, finParaHoras, cupoRango, comprobarCupo, comprobarMover, resumenCupo, keyD, deKey, huecosDe, enteras, horasJornada, MEC_CUPO, HUECOS_MEC, HORAS_CORTA, turnosDe, bloquesDe, minTrabajo, txtTurnos, enHorario, conMin, laborable, esAdmin: esAdminCal };
  window.AcllarCalendario._test = { aItems, carriles, enHorario, msgRecordatorio, MECANICOS, colorMec, bloquesDe, minTrabajo, turnosDe, horasCita, finParaHoras };
})();
