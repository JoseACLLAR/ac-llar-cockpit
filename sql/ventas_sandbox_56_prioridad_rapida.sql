-- ======================================================================
-- CRM de ventas AC-LLAR · script SANDBOX 56 (= sección 42 de sql/ventas.sql)
-- SOLO SANDBOX, SQL Editor. 21/12/2026. Requiere los scripts anteriores (hasta 55).
-- ======================================================================
-- Prioridad de venta de los nuevos («★ Vender primero», script 46) MÁS RÁPIDA (Jose 21/12/2026: tardaba 8,4 s).
-- Antes, cada unidad pedía sus datos y los de todas las demás uno a uno (ventas_nuevo_datos), y cada petición
-- recalculaba entera la vista ventas_vehiculo_datos: con N nuevos, N × N cálculos. Ahora los datos de todos se leen
-- UNA vez (ventas_nuevo_datos_lote) y la simulación se hace en memoria (ventas_nuevo_simular_nucleo).
-- Mismo resultado y mismas fórmulas. Se sustituyen dos funciones nuestras (ventas_nuevo_simular y
-- ventas_nuevo_prioridad, mismos nombres y parámetros) y se añaden dos nuevas. Nada del cockpit. Repetible.

-- ---------------------------------------------------------------- 1. Datos de varios nuevos de una vez
-- Lo mismo que ventas_nuevo_datos(no), pero para una lista (las vistas se calculan una sola vez).
create or replace function public.ventas_nuevo_datos_lote(p_nos text[])
 returns setof jsonb language sql stable security definer set search_path to 'public'
as $$
  with d as materialized (
    select * from public.ventas_vehiculo_datos where no = any(p_nos) and lower(coalesce(tipo, '')) = 'nuevo'),
  v as materialized (
    select no, primer_vencimiento, pago_vigente, capital_pendiente, semaforo from public.ventas_vehiculo_vencimiento where no = any(p_nos))
  select jsonb_build_object('no', d.no, 'marca', d.marca, 'modelo', d.modelo, 'distribucion', d.distribucion,
           'grupo', lower(coalesce(d.marca, '')) || '|' || lower(coalesce(d.modelo, '')) || '|' || lower(coalesce(d.distribucion, '')),
           'pvp', p.precio_venta, 'coste', p.coste_unitario, 'intereses', coalesce(d.intereses_cetelem, 0),
           'factura_compra', d.factura_compra_fecha, 'primer_vencimiento', v.primer_vencimiento, 'pago_vigente', v.pago_vigente,
           'pagado', coalesce(d.pagado, false), 'capital', v.capital_pendiente, 'semaforo', v.semaforo)
    from d
    left join public.ventas_producto p on p.no = d.no
    left join v on v.no = d.no
$$;

-- ---------------------------------------------------------------- 2. Simulación en memoria (fórmulas del script 46, sin cambios)
-- u = datos de la unidad vendida; p_cands = datos de las otras unidades nuevas a la venta con factura de compra.
create or replace function public.ventas_nuevo_simular_nucleo(u jsonb, p_precio numeric, p_fecha date, par jsonb, p_cands jsonb[])
 returns jsonb language plpgsql immutable set search_path to 'public'
as $$
declare
  p_no text := u ->> 'no'; x jsonb; pct numeric; t0 date := coalesce(p_fecha, current_date); t1 date;
  m_u numeric; a numeric; fu jsonb; fx jsonb; m_x numeric; p_x numeric; r1 numeric; r2 numeric; mej numeric;
  mejora numeric := null; peor text; b_pot numeric := 0; alts jsonb := '[]'::jsonb; b numeric := 0; c numeric := 0; d numeric := 0;
  disp numeric := 0; dias int; pct_t numeric := 0; d_pot numeric := 0; d_lim numeric := 0; avisos text[] := '{}'; activo boolean := false;
begin
  if u is null then return jsonb_build_object('aplica', false, 'motivo', 'No es un nuevo'); end if;
  if u ->> 'factura_compra' is null then return jsonb_build_object('aplica', false, 'motivo', 'Bajo pedido: sin complementos'); end if;
  if u ->> 'coste' is null or p_precio is null then return jsonb_build_object('aplica', false, 'motivo', 'Sin coste en BC o sin precio'); end if;
  pct := coalesce((par ->> 'comision_nuevo')::numeric, 0.08);
  t1 := (t0 + make_interval(months => coalesce((par ->> 'horizonte_meses')::int, 5)))::date;
  m_u := p_precio - (u ->> 'coste')::numeric - (u ->> 'intereses')::numeric;
  a := greatest(0, m_u) * pct;
  fu := public.ventas_nuevo_coste_futuro(u, par, t0, t1);
  foreach x in array coalesce(p_cands, '{}'::jsonb[])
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


-- ---------------------------------------------------------------- 3. Simulación de una unidad (misma firma que antes)
create or replace function public.ventas_nuevo_simular(p_no text, p_precio numeric, p_fecha date default current_date)
 returns jsonb language plpgsql stable security definer set search_path to 'public'
as $$
declare nos text[]; todos jsonb[]; u jsonb; cands jsonb[];
begin
  select array_agg(s.no) into nos from public.ventas_stock_prioridad s
   where s.no <> p_no and lower(coalesce(s.tipo, '')) = 'nuevo' and s.factura_compra_fecha is not null;
  select array_agg(x) into todos from public.ventas_nuevo_datos_lote(coalesce(nos, '{}') || p_no) x;
  select x into u from unnest(todos) x where x ->> 'no' = p_no limit 1;
  select array_agg(x) into cands from unnest(todos) x where x ->> 'no' <> p_no;
  return public.ventas_nuevo_simular_nucleo(u, p_precio, p_fecha, public.ventas_param(), cands);
end $$;

-- ---------------------------------------------------------------- 4. Prioridad de todos los nuevos en stock (misma salida)
create or replace function public.ventas_nuevo_prioridad()
 returns jsonb language plpgsql stable security definer set search_path to 'public'
as $$
declare par jsonb := public.ventas_param(); filas jsonb[]; todos jsonb[]; f jsonb; u jsonb; cands jsonb[]; r jsonb; res jsonb[] := '{}';
begin
  -- nuevos a la venta con factura de compra (los candidatos) y, de ellos, los que tienen PVP (los que se simulan)
  select array_agg(jsonb_build_object('no', s.no, 'marca', s.marca, 'modelo', s.modelo, 'distribucion', s.distribucion, 'pvp', p.precio_venta))
    into filas
    from public.ventas_stock_prioridad s
    left join public.ventas_producto p on p.no = s.no
   where lower(coalesce(s.tipo, '')) = 'nuevo' and s.factura_compra_fecha is not null;
  if filas is null then return '[]'::jsonb; end if;
  select array_agg(x) into todos from public.ventas_nuevo_datos_lote((select array_agg(e ->> 'no') from unnest(filas) e)) x;
  foreach f in array filas loop
    continue when f ->> 'pvp' is null;
    select x into u from unnest(todos) x where x ->> 'no' = f ->> 'no' limit 1;
    select array_agg(x) into cands from unnest(todos) x where x ->> 'no' <> f ->> 'no';
    r := public.ventas_nuevo_simular_nucleo(u, (f ->> 'pvp')::numeric, current_date, par, cands)
         || jsonb_build_object('grupo', concat_ws(' · ', f ->> 'marca', f ->> 'modelo', f ->> 'distribucion'),
                               'marca', f ->> 'marca', 'modelo', f ->> 'modelo', 'distribucion', f ->> 'distribucion');
    if coalesce((r ->> 'aplica')::boolean, false) and jsonb_array_length(r -> 'alternativas') > 0 then res := res || r; end if;
  end loop;
  return coalesce((select jsonb_agg(x order by x ->> 'grupo', (x ->> 'mejora')::numeric desc nulls last) from unnest(res) x), '[]'::jsonb);
end $$;

revoke execute on function public.ventas_nuevo_datos_lote(text[]), public.ventas_nuevo_simular_nucleo(jsonb, numeric, date, jsonb, jsonb[]),
  public.ventas_nuevo_simular(text, numeric, date), public.ventas_nuevo_prioridad() from public, anon;
grant execute on function public.ventas_nuevo_simular(text, numeric, date), public.ventas_nuevo_prioridad() to authenticated;
