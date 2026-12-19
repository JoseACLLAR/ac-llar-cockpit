-- ======================================================================
-- CRM de ventas AC-LLAR · script SANDBOX 46 (= sección 32 de sql/ventas.sql)
-- SOLO SANDBOX, SQL Editor. 19/12/2026. Requiere los scripts 43, 44 y 45.
-- ======================================================================
-- NUEVOS EN STOCK: compensación por prioridad (B), incentivo por ahorro (C) e incentivo por tesorería (D).
-- SOLO SIMULACIÓN (especificación de Jose 19/12/2026): la comisión que se congela al facturar sigue siendo A (8 % del
-- margen). B, C y D se calculan y se enseñan aparte hasta que Dirección apruebe activarlos.
--
-- Unidades equivalentes: mismo tipo Nuevo, marca, modelo y distribución (Jose 19/12), a la venta y con factura de compra.
-- Para la unidad U que se vende a un precio P en una fecha t0, contra cada alternativa equivalente X:
--   Escenario 1: vender U ahora y X dentro del horizonte (5 meses).  Escenario 2: vender X ahora y U dentro del horizonte.
--   Costes futuros de la unidad que espera, en ese horizonte:
--     intereses bancarios (tipo anual) sobre el capital pendiente entre el primer vencimiento y el pago definitivo;
--       reducen su margen futuro (y su comisión futura);
--     coste del capital propio (tipo anual) desde el pago definitivo (o desde ya si está pagada); NO reduce el margen.
--   Mejora = R1 − R2 (rendimiento conjunto con comisiones ordinarias). Se compara con la alternativa más desfavorable.
--   B = máx(0, mejor comisión ordinaria de las alternativas − A), solo si la mejora es mayor que B; si no, B = C = D = 0.
--   C = 25 % × (mejora − B).
--   D = mín(capital pendiente × % por días al pago definitivo, 50 % × (mejora − B − C)), solo si U no está pagada, no ha
--       vencido, el pago definitivo cae dentro del horizonte y el precio llega al PVP de BC.
--   Meses: completos según el calendario (del 19 de un mes al 19 del siguiente = 1) más días / 30.
-- Qué toca: funciones nuevas ventas_, parámetros nuevos y nueva versión de ventas_comision_venta_calc (script 44).

-- ---------------------------------------------------------------- 1. Parámetros (valores iniciales de simulación)
insert into public.ventas_parametro (clave, valor, descripcion) values
  ('ahorro_participacion',   0.25,   'Nuevos en stock (simulación): parte del ahorro para el comercial (C)'),
  ('interes_bancario_anual', 0.06,   'Nuevos en stock (simulación): tipo anual de la financiación'),
  ('coste_capital_anual',    0.06,   'Nuevos en stock (simulación): coste anual del capital propio'),
  ('horizonte_meses',        5,      'Nuevos en stock (simulación): meses estimados hasta vender la siguiente unidad'),
  ('tesoreria_120',          0.001,  'D: % del capital pendiente con 91-120 días al pago definitivo'),
  ('tesoreria_90',           0.002,  'D: % con 61-90 días'),
  ('tesoreria_60',           0.0035, 'D: % con 31-60 días'),
  ('tesoreria_30',           0.005,  'D: % con 0-30 días'),
  ('tesoreria_limite',       0.50,   'D: máximo, como parte del ahorro que queda tras B y C')
on conflict (clave) do nothing;

-- ---------------------------------------------------------------- 2. Ayudas
create or replace function public.ventas_meses_entre(p_desde date, p_hasta date)
 returns numeric language sql immutable set search_path to 'public'
as $$
  select case when p_desde is null or p_hasta is null or p_hasta <= p_desde then 0
              else extract(year from age(p_hasta, p_desde)) * 12 + extract(month from age(p_hasta, p_desde))
                   + extract(day from age(p_hasta, p_desde)) / 30.0 end
$$;

-- Datos de un nuevo para la simulación (jsonb)
create or replace function public.ventas_nuevo_datos(p_no text)
 returns jsonb language sql stable security definer set search_path to 'public'
as $$
  select jsonb_build_object('no', d.no, 'marca', d.marca, 'modelo', d.modelo, 'distribucion', d.distribucion,
           'grupo', lower(coalesce(d.marca, '')) || '|' || lower(coalesce(d.modelo, '')) || '|' || lower(coalesce(d.distribucion, '')),
           'pvp', p.precio_venta, 'coste', p.coste_unitario, 'intereses', coalesce(d.intereses_cetelem, 0),
           'factura_compra', d.factura_compra_fecha, 'primer_vencimiento', v.primer_vencimiento, 'pago_vigente', v.pago_vigente,
           'pagado', coalesce(d.pagado, false), 'capital', v.capital_pendiente, 'semaforo', v.semaforo)
    from public.ventas_vehiculo_datos d
    left join public.ventas_producto p on p.no = d.no
    left join public.ventas_vehiculo_vencimiento v on v.no = d.no
   where d.no = p_no and lower(coalesce(d.tipo, '')) = 'nuevo'
$$;

-- Costes futuros de una unidad que espera de t0 a t1
create or replace function public.ventas_nuevo_coste_futuro(p_u jsonb, p_par jsonb, p_t0 date, p_t1 date)
 returns jsonb language plpgsql immutable set search_path to 'public'
as $$
declare pv date := (p_u ->> 'pago_vigente')::date; v1 date := (p_u ->> 'primer_vencimiento')::date;
        cap numeric := coalesce((p_u ->> 'capital')::numeric, 0); banco numeric := 0; propio numeric := 0; mb numeric := 0; mp numeric := 0;
begin
  if coalesce((p_u ->> 'pagado')::boolean, false) then
    mp := public.ventas_meses_entre(p_t0, p_t1);
    propio := coalesce((p_u ->> 'coste')::numeric, 0) * (p_par ->> 'coste_capital_anual')::numeric / 12 * mp;
  else
    mb := public.ventas_meses_entre(greatest(p_t0, coalesce(v1, p_t0)), least(p_t1, coalesce(pv, p_t1)));
    banco := cap * (p_par ->> 'interes_bancario_anual')::numeric / 12 * mb;
    if pv is not null then
      mp := public.ventas_meses_entre(greatest(p_t0, pv), p_t1);
      propio := cap * (p_par ->> 'coste_capital_anual')::numeric / 12 * mp;
    end if;
  end if;
  return jsonb_build_object('banco', round(banco, 2), 'propio', round(propio, 2), 'meses_banco', round(mb, 2), 'meses_propio', round(mp, 2));
end $$;

-- ---------------------------------------------------------------- 3. Simulación de una unidad
create or replace function public.ventas_nuevo_simular(p_no text, p_precio numeric, p_fecha date default current_date)
 returns jsonb language plpgsql stable security definer set search_path to 'public'
as $$
declare
  par jsonb := public.ventas_param(); u jsonb; x jsonb; pct numeric; t0 date := coalesce(p_fecha, current_date); t1 date;
  m_u numeric; a numeric; fu jsonb; fx jsonb; m_x numeric; p_x numeric; r1 numeric; r2 numeric; mej numeric;
  mejora numeric := null; peor text; b_pot numeric := 0; alts jsonb := '[]'::jsonb; b numeric := 0; c numeric := 0; d numeric := 0;
  disp numeric := 0; dias int; pct_t numeric := 0; d_pot numeric := 0; d_lim numeric := 0; avisos text[] := '{}'; activo boolean := false;
begin
  u := public.ventas_nuevo_datos(p_no);
  if u is null then return jsonb_build_object('aplica', false, 'motivo', 'No es un nuevo'); end if;
  if u ->> 'factura_compra' is null then return jsonb_build_object('aplica', false, 'motivo', 'Bajo pedido: sin complementos'); end if;
  if u ->> 'coste' is null or p_precio is null then return jsonb_build_object('aplica', false, 'motivo', 'Sin coste en BC o sin precio'); end if;
  pct := coalesce((par ->> 'comision_nuevo')::numeric, 0.08);
  t1 := (t0 + make_interval(months => coalesce((par ->> 'horizonte_meses')::int, 5)))::date;
  m_u := p_precio - (u ->> 'coste')::numeric - (u ->> 'intereses')::numeric;
  a := greatest(0, m_u) * pct;
  fu := public.ventas_nuevo_coste_futuro(u, par, t0, t1);
  for x in
    select public.ventas_nuevo_datos(s.no) from public.ventas_stock_prioridad s
     where s.no <> p_no and lower(coalesce(s.tipo, '')) = 'nuevo' and s.factura_compra_fecha is not null
  loop
    continue when x is null or x ->> 'grupo' <> u ->> 'grupo' or x ->> 'coste' is null;
    -- misma rebaja sobre el PVP que la unidad vendida
    p_x := case when coalesce((u ->> 'pvp')::numeric, 0) > 0 and coalesce((x ->> 'pvp')::numeric, 0) > 0
                then p_precio * (x ->> 'pvp')::numeric / (u ->> 'pvp')::numeric else p_precio end;
    m_x := p_x - (x ->> 'coste')::numeric - (x ->> 'intereses')::numeric;
    fx := public.ventas_nuevo_coste_futuro(x, par, t0, t1);
    r1 := (m_u - greatest(0, m_u) * pct)
        + (m_x - (fx ->> 'banco')::numeric - greatest(0, m_x - (fx ->> 'banco')::numeric) * pct) - (fx ->> 'propio')::numeric;
    r2 := (m_x - greatest(0, m_x) * pct)
        + (m_u - (fu ->> 'banco')::numeric - greatest(0, m_u - (fu ->> 'banco')::numeric) * pct) - (fu ->> 'propio')::numeric;
    mej := r1 - r2;
    b_pot := greatest(b_pot, greatest(0, m_x) * pct - a);
    if mejora is null or mej < mejora then mejora := mej; peor := x ->> 'no'; end if;
    alts := alts || jsonb_build_array(jsonb_build_object('no', x ->> 'no', 'semaforo', x ->> 'semaforo', 'precio', round(p_x, 2),
              'margen', round(m_x, 2), 'comision_ordinaria', round(greatest(0, m_x) * pct, 2),
              'coste_futuro', fx, 'mejora', round(mej, 2)));
  end loop;
  if mejora is null then
    avisos := array_append(avisos, 'Sin unidades equivalentes a la venta: solo comisión ordinaria');
  elsif mejora <= b_pot then
    avisos := array_append(avisos, 'Vender esta unidad no mejora lo suficiente a la alternativa: sin complementos');
  else
    activo := true;
    b := b_pot; disp := mejora - b;
    c := disp * coalesce((par ->> 'ahorro_participacion')::numeric, 0.25);
    dias := (u ->> 'pago_vigente')::date - t0;
    if coalesce((u ->> 'pagado')::boolean, false) or coalesce((u ->> 'capital')::numeric, 0) <= 0 then
      avisos := array_append(avisos, 'D: sin capital pendiente');
    elsif dias is null or dias < 0 then
      avisos := array_append(avisos, 'D: el pago definitivo ya ha vencido (solo con campaña autorizada)');
    elsif (u ->> 'pago_vigente')::date > t1 then
      avisos := array_append(avisos, 'D: el pago definitivo cae fuera del horizonte');
    elsif (u ->> 'pvp') is not null and p_precio < (u ->> 'pvp')::numeric then
      avisos := array_append(avisos, 'D: el precio no llega al PVP de BC');
    else
      pct_t := case when dias <= 30 then (par ->> 'tesoreria_30')::numeric when dias <= 60 then (par ->> 'tesoreria_60')::numeric
                    when dias <= 90 then (par ->> 'tesoreria_90')::numeric when dias <= 120 then (par ->> 'tesoreria_120')::numeric else 0 end;
      d_pot := (u ->> 'capital')::numeric * pct_t;
      d_lim := greatest(0, disp - c) * coalesce((par ->> 'tesoreria_limite')::numeric, 0.5);
      d := least(d_pot, d_lim);
    end if;
    if (u ->> 'pvp') is not null and p_precio < (u ->> 'pvp')::numeric then
      avisos := array_append(avisos, 'Precio por debajo del PVP de BC: los complementos no se activarían');
      b := 0; c := 0; d := 0; activo := false;
    end if;
  end if;
  return jsonb_build_object('aplica', true, 'simulacion', true, 'no', p_no, 'fecha', t0, 'horizonte_hasta', t1, 'precio', round(p_precio, 2),
    'margen', round(m_u, 2), 'a', round(a, 2), 'b', round(b, 2), 'c', round(c, 2), 'd', round(d, 2), 'total', round(a + b + c + d, 2),
    'activo', activo, 'mejora', round(mejora, 2), 'mejora_final', round(coalesce(mejora, 0) - b - c - d, 2), 'alternativa', peor,
    'compensacion_potencial', round(b_pot, 2), 'ahorro_disponible', round(disp, 2), 'dias_pago', dias, 'pct_tesoreria', pct_t,
    'tesoreria_potencial', round(d_pot, 2), 'tesoreria_limite', round(d_lim, 2), 'capital_pendiente', (u ->> 'capital')::numeric,
    'coste_futuro', fu, 'semaforo', u ->> 'semaforo', 'alternativas', alts, 'avisos', to_jsonb(avisos));
end $$;

-- Prioridad de venta de todos los nuevos en stock con equivalentes (simulación al PVP de BC, hoy)
create or replace function public.ventas_nuevo_prioridad()
 returns jsonb language sql stable security definer set search_path to 'public'
as $$
  select coalesce(jsonb_agg(r order by r ->> 'grupo', (r ->> 'mejora')::numeric desc nulls last), '[]'::jsonb)
    from (select public.ventas_nuevo_simular(s.no, p.precio_venta) || jsonb_build_object('grupo', d.grupo_txt, 'marca', d.marca, 'modelo', d.modelo,
                                                                                    'distribucion', d.distribucion) as r
            from public.ventas_stock_prioridad s
            join public.ventas_producto p on p.no = s.no
            cross join lateral (select s.marca, s.modelo, s.distribucion,
                                       concat_ws(' · ', s.marca, s.modelo, s.distribucion) as grupo_txt) d
           where lower(coalesce(s.tipo, '')) = 'nuevo' and s.factura_compra_fecha is not null and p.precio_venta is not null) z
   where coalesce((r ->> 'aplica')::boolean, false) and jsonb_array_length(r -> 'alternativas') > 0
$$;

-- ---------------------------------------------------------------- 4. La comisión de la oportunidad lleva la simulación
create or replace function public.ventas_comision_venta_calc(p_op uuid, p_precio numeric, p_vehiculo text)
 returns jsonb language plpgsql stable security definer set search_path to 'public'
as $$
declare
  o public.ventas_oportunidad; par jsonb := public.ventas_param(); veh text; d record; coste numeric; pvp numeric;
  modal text; iva_t numeric; precio numeric; origen text := 'oportunidad'; trans date; compra date; dias int; esp jsonb; r jsonb;
begin
  select * into o from public.ventas_oportunidad where id = p_op;
  if not found then return jsonb_build_object('aplica', false, 'motivo', 'Oportunidad no encontrada'); end if;
  veh := coalesce(o.vehiculo_bc_no, p_vehiculo);
  if veh is null then return jsonb_build_object('aplica', false, 'motivo', 'Sin vehículo'); end if;
  select vd.tipo, vd.precio_venta, vd.factura_compra_fecha, vd.fecha_stock, vd.intereses_cetelem into d
    from public.ventas_vehiculo_datos vd where vd.no = veh;
  select p.coste_unitario, p.precio_venta into coste, pvp from public.ventas_producto p where p.no = veh;
  pvp := coalesce(pvp, d.precio_venta);
  modal := public.ventas_comision_modalidad(d.tipo, d.factura_compra_fecha);
  iva_t := (par ->> 'iva')::numeric;
  trans := coalesce(o.fecha_real_factura, o.fecha_prevista_factura, current_date);
  precio := coalesce(p_precio, round(coalesce(o.importe_final, o.importe_compromiso, o.importe_previsto) / (1 + iva_t), 2));
  if p_precio is not null then origen := 'simulado'; elsif precio is null then precio := pvp; origen := 'pvp'; end if;
  compra := coalesce(d.factura_compra_fecha, d.fecha_stock);
  dias := case when compra is not null then trans - compra end;
  select jsonb_build_object('id', e.id, 'porcentaje', e.porcentaje, 'precio_objetivo', e.precio_objetivo, 'desde', e.desde,
                            'hasta', e.hasta, 'motivo', e.motivo, 'autorizado_por', e.autorizado_por) into esp
    from public.ventas_comision_especial e
   where e.vehiculo_bc_no = veh and e.desde <= trans and (e.hasta is null or e.hasta >= trans)
   order by e.desde desc, e.id desc limit 1;
  r := public.ventas_comision_venta_formula(par, modal, precio, coste, d.intereses_cetelem, dias,
                                            case when modal = 'ocasion' then pvp end, case when modal = 'ocasion' then esp end,
                                            o.gestion_liquidacion, o.gestion_gastos);
  if modal = 'nuevo_stock' and precio is not null then
    -- Simulación B + C + D (no se paga: la comisión total sigue siendo A)
    r := r || jsonb_build_object('simulacion_stock', public.ventas_nuevo_simular(veh, precio, least(trans, current_date)));
  end if;
  return r || jsonb_build_object('oportunidad', o.numero, 'responsable', o.responsable_email, 'vehiculo', veh,
    'vehiculo_candidato', o.vehiculo_bc_no is null, 'transmision', trans, 'fecha_compra', compra, 'pvp', pvp,
    'precio_real_origen', origen, 'incentivo_extra', 0, 'parametros', par,
    'tramos_ocasion', (select jsonb_agg(jsonb_build_object('desde', t.dias_desde, 'hasta', t.dias_hasta, 'pct', t.porcentaje) order by t.dias_desde)
                         from public.ventas_comision_ocasion_tramo t));
end $$;

-- ---------------------------------------------------------------- 5. Permisos de ejecución (nunca anon)
revoke execute on function public.ventas_meses_entre(date, date), public.ventas_nuevo_datos(text),
  public.ventas_nuevo_coste_futuro(jsonb, jsonb, date, date), public.ventas_nuevo_simular(text, numeric, date),
  public.ventas_nuevo_prioridad(), public.ventas_comision_venta_calc(uuid, numeric, text) from public, anon;
grant execute on function public.ventas_nuevo_simular(text, numeric, date), public.ventas_nuevo_prioridad() to authenticated;
