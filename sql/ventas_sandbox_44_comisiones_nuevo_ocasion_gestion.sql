-- ======================================================================
-- CRM de ventas AC-LLAR · script SANDBOX 44 (= sección 30 de sql/ventas.sql)
-- SOLO SANDBOX, SQL Editor. 19/12/2026. Requiere el script 43.
-- ======================================================================
-- Comisiones de NUEVOS, OCASIÓN y GESTIÓN DE VENTA, paso 1 (Jose 19/12/2026), y comparador histórico.
-- Todo el cálculo en la base de datos (las mismas funciones para la ficha, la congelación al facturar y el comparador).
--
--   Nuevo (bajo pedido o en stock): A = 8 % × máx(0, margen actualizado)
--       margen actualizado = precio sin IVA − coste unitario de BC − intereses de Cetelem acumulados
--       (los intereses NO están en el coste de BC: se cargan en el CRM; Jose 19/12)
--       Pendiente (paso 4, solo simulación): B compensación por prioridad, C ahorro, D tesorería.
--   Ocasión: % del margen según los días desde la compra (12 % hasta 30 días … 6 % desde 181).
--       Objetivo = PVP de BC (sin IVA). Por debajo del objetivo, el % no pasa del 8 %.
--       Liquidación especial por vehículo (solo Dirección, con motivo y vigencia): su % SUSTITUYE al ordinario
--       si el precio llega a su precio objetivo.
--   Gestión de venta: 6 % × máx(0, precio sin IVA − liquidación al propietario − gastos directos).
--       La liquidación y los gastos se apuntan en la oportunidad (sin IVA).
--   Alquiler: sin cambios (script 43).
-- Parámetros editables en la pestaña Dirección; al facturar se congela la comisión con los parámetros de ese momento.
-- Qué toca: tablas y funciones nuevas ventas_, 2 columnas en ventas_oportunidad (nuestra) y nuevas versiones de
-- funciones nuestras del script 43 (ventas_comision_calc, ventas_parametro_traza). Nada del cockpit. Repetible.

-- ---------------------------------------------------------------- 1. Parámetros nuevos
insert into public.ventas_parametro (clave, valor, descripcion) values
  ('comision_nuevo',             0.08, 'Nuevos: % del margen actualizado'),
  ('comision_gestion',           0.06, 'Gestión de venta: % del margen de intermediación'),
  ('ocasion_tope_bajo_objetivo', 0.08, 'Ocasión: % máximo si se vende por debajo del PVP'),
  ('comparador_alquiler_fijo',   100,  'Comparador: comisión actual de alquiler, fijo por venta (€)'),
  ('comparador_alquiler_mes',    50,   'Comparador: comisión actual de alquiler, € por mes de adelanto')
on conflict (clave) do nothing;

-- ---------------------------------------------------------------- 2. Tramos de ocasión por días desde la compra
create table if not exists public.ventas_comision_ocasion_tramo (
  id bigint generated always as identity not null,
  dias_desde int not null,
  dias_hasta int,                       -- vacío = en adelante
  porcentaje numeric(6,4) not null,
  updated_at timestamptz default now() not null,
  updated_by text,
  constraint ventas_comision_ocasion_tramo_pkey primary key (id)
);
-- Liquidación especial de un vehículo de ocasión (sustituye al % ordinario, no se suma)
create table if not exists public.ventas_comision_especial (
  id bigint generated always as identity not null,
  vehiculo_bc_no text not null,
  porcentaje numeric(6,4) not null,
  precio_objetivo numeric(12,2),        -- sin IVA; vacío = el PVP de BC
  desde date default current_date not null,
  hasta date,
  motivo text not null,
  autorizado_por text default public.ventas_email(),
  updated_at timestamptz default now() not null,
  updated_by text,
  constraint ventas_comision_especial_pkey primary key (id),
  constraint ventas_comision_especial_motivo check (length(trim(motivo)) > 0)
);
create index if not exists ventas_comision_especial_veh_idx on public.ventas_comision_especial (vehiculo_bc_no);
do $$ declare t text; begin
  foreach t in array array['ventas_comision_ocasion_tramo','ventas_comision_especial'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon', t);
    execute format('grant select, insert, update, delete on public.%I to authenticated', t);
    execute format('drop policy if exists "%s leer" on public.%I', t, t);
    execute format('create policy "%s leer" on public.%I for select to authenticated using ((select public.mi_rol()) in (''admin'',''comercial'') or (select public.ventas_es_gestor()))', t, t);
    execute format('drop policy if exists "%s direccion crear" on public.%I', t, t);
    execute format('create policy "%s direccion crear" on public.%I for insert to authenticated with check ((select public.ventas_fija_objetivos()))', t, t);
    execute format('drop policy if exists "%s direccion editar" on public.%I', t, t);
    execute format('create policy "%s direccion editar" on public.%I for update to authenticated using ((select public.ventas_fija_objetivos())) with check ((select public.ventas_fija_objetivos()))', t, t);
    execute format('drop policy if exists "%s direccion borrar" on public.%I', t, t);
    execute format('create policy "%s direccion borrar" on public.%I for delete to authenticated using ((select public.ventas_fija_objetivos()))', t, t);
    execute format('drop trigger if exists %I on public.%I', t || '_traza', t);
    execute format('create trigger %I before insert or update or delete on public.%I for each row execute function public.ventas_parametro_traza()', t || '_traza', t);
  end loop;
end $$;
insert into public.ventas_comision_ocasion_tramo (dias_desde, dias_hasta, porcentaje)
select * from (values (0, 30, 0.12), (31, 60, 0.11), (61, 90, 0.10), (91, 120, 0.09), (121, 150, 0.08), (151, 180, 0.07), (181, null::int, 0.06)) v
 where not exists (select 1 from public.ventas_comision_ocasion_tramo);

-- Historial: también nombra los tramos de ocasión y las liquidaciones especiales
create or replace function public.ventas_parametro_traza()
 returns trigger language plpgsql security definer set search_path to 'public'
as $$
declare o jsonb := case when tg_op <> 'INSERT' then to_jsonb(old) end; n jsonb := case when tg_op <> 'DELETE' then to_jsonb(new) end;
begin
  if tg_op = 'UPDATE' then
    new.updated_at := now(); new.updated_by := public.ventas_email();
    n := to_jsonb(new);
  end if;
  insert into public.ventas_parametro_historial (tabla, clave, autor_email, valor_anterior, valor_nuevo)
  values (tg_table_name,
          coalesce(n ->> 'clave', o ->> 'clave', n ->> 'tipo_comprador' || ' ' || (n ->> 'mes_desde'), o ->> 'tipo_comprador' || ' ' || (o ->> 'mes_desde'),
                   n ->> 'cumplimiento_desde', o ->> 'cumplimiento_desde', 'días ' || (n ->> 'dias_desde'), 'días ' || (o ->> 'dias_desde'),
                   n ->> 'vehiculo_bc_no', o ->> 'vehiculo_bc_no', '?'),
          coalesce(public.ventas_email(), 'sistema'),
          (o - 'updated_at' - 'updated_by')::text, (n - 'updated_at' - 'updated_by')::text);
  return case when tg_op = 'DELETE' then old else new end;
end $$;

-- ---------------------------------------------------------------- 3. Gestión de venta: datos en la oportunidad
alter table public.ventas_oportunidad add column if not exists gestion_liquidacion numeric(12,2);  -- al propietario, sin IVA
alter table public.ventas_oportunidad add column if not exists gestion_gastos numeric(12,2);       -- gastos directos, sin IVA

create or replace function public.ventas_oportunidad_gestion_traza()
 returns trigger language plpgsql security definer set search_path to 'public'
as $$
declare e text := coalesce(public.ventas_email(), 'sistema'); c text;
        o jsonb := case when tg_op = 'UPDATE' then to_jsonb(old) else '{}'::jsonb end; n jsonb := to_jsonb(new);
begin
  foreach c in array array['gestion_liquidacion','gestion_gastos'] loop
    if (o -> c) is distinct from (n -> c) and not (tg_op = 'INSERT' and n -> c = 'null'::jsonb) then
      insert into public.ventas_historial (oportunidad_id, autor_email, campo, valor_anterior, valor_nuevo)
      values (new.id, e, c, o ->> c, n ->> c);
    end if;
  end loop;
  return null;
end $$;
drop trigger if exists ventas_oportunidad_gestion_traza on public.ventas_oportunidad;
create trigger ventas_oportunidad_gestion_traza after insert or update on public.ventas_oportunidad
  for each row execute function public.ventas_oportunidad_gestion_traza();

-- ---------------------------------------------------------------- 4. Fórmula (una sola vez)
-- p_modalidad: nuevo_pedido | nuevo_stock | ocasion | gestion. Importes sin IVA.
create or replace function public.ventas_comision_venta_formula(p_par jsonb, p_modalidad text, p_precio numeric, p_coste numeric,
  p_intereses numeric, p_dias int, p_objetivo numeric, p_especial jsonb, p_liquidacion numeric, p_gastos numeric)
 returns jsonb language plpgsql stable security definer set search_path to 'public'
as $$
declare margen numeric; pct numeric; pct_tramo numeric; origen text := 'ordinario'; com numeric; avisos text[] := '{}';
        tope numeric := coalesce((p_par ->> 'ocasion_tope_bajo_objetivo')::numeric, 0.08); esp_obj numeric;
begin
  if p_precio is null then return jsonb_build_object('aplica', false, 'motivo', 'Sin precio de venta'); end if;
  if p_modalidad in ('nuevo_pedido', 'nuevo_stock', 'ocasion') then
    if p_coste is null then return jsonb_build_object('aplica', false, 'motivo', 'Sin coste unitario en BC'); end if;
    margen := p_precio - p_coste - coalesce(p_intereses, 0);
    if p_modalidad = 'ocasion' then
      if p_dias is null then return jsonb_build_object('aplica', false, 'motivo', 'Sin fecha de compra del vehículo de ocasión'); end if;
      select porcentaje into pct_tramo from public.ventas_comision_ocasion_tramo
       where dias_desde <= p_dias and (dias_hasta is null or dias_hasta >= p_dias) order by dias_desde desc limit 1;
      pct_tramo := coalesce(pct_tramo, 0); pct := pct_tramo;
      esp_obj := coalesce((p_especial ->> 'precio_objetivo')::numeric, p_objetivo);
      if p_especial is not null and (esp_obj is null or p_precio >= esp_obj) then
        pct := (p_especial ->> 'porcentaje')::numeric; origen := 'especial';
      else
        if p_especial is not null then avisos := array_append(avisos, 'Liquidación especial sin aplicar: precio por debajo de su objetivo'); end if;
        if p_objetivo is not null and p_precio < p_objetivo and pct > tope then
          pct := tope; origen := 'tope';
          avisos := array_append(avisos, 'Por debajo del PVP: el % se limita al ' || replace(trim(trailing '.' from trim(trailing '0' from (tope * 100)::text)), '.', ',') || ' %');
        end if;
      end if;
    else
      pct := coalesce((p_par ->> 'comision_nuevo')::numeric, 0.08);
    end if;
  elsif p_modalidad = 'gestion' then
    if p_liquidacion is null then return jsonb_build_object('aplica', false, 'motivo', 'Falta la liquidación al propietario'); end if;
    margen := p_precio - p_liquidacion - coalesce(p_gastos, 0);
    pct := coalesce((p_par ->> 'comision_gestion')::numeric, 0.06);
  else
    return jsonb_build_object('aplica', false, 'motivo', 'Tipo de vehículo sin comisión definida');
  end if;
  if margen < 0 then avisos := array_append(avisos, 'Margen negativo: sin comisión'); end if;
  com := greatest(0, margen) * pct;
  return jsonb_build_object('aplica', true, 'modalidad', p_modalidad, 'precio_real', round(p_precio, 2),
    'coste', p_coste, 'intereses', round(coalesce(p_intereses, 0), 2), 'liquidacion', p_liquidacion, 'gastos', p_gastos,
    'margen', round(margen, 2), 'dias', p_dias, 'precio_objetivo', p_objetivo,
    'porcentaje', pct, 'porcentaje_tramo', pct_tramo, 'porcentaje_origen', origen, 'especial', p_especial,
    'comision_total', round(com, 2), 'rendimiento', round(margen - com, 2), 'avisos', to_jsonb(avisos));
end $$;

-- Modalidad de un vehículo (nuevo bajo pedido si aún no tiene factura de compra)
create or replace function public.ventas_comision_modalidad(p_tipo text, p_factura_compra date)
 returns text language sql immutable set search_path to 'public'
as $$
  select case lower(coalesce(p_tipo, ''))
           when 'nuevo' then case when p_factura_compra is null then 'nuevo_pedido' else 'nuevo_stock' end
           when 'ocasión' then 'ocasion' when 'ocasion' then 'ocasion'
           when 'gestión de venta' then 'gestion' when 'gestion de venta' then 'gestion'
           when 'alquiler' then 'alquiler' end
$$;

-- ---------------------------------------------------------------- 5. Comisión de una oportunidad (no alquiler)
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
  return r || jsonb_build_object('oportunidad', o.numero, 'responsable', o.responsable_email, 'vehiculo', veh,
    'vehiculo_candidato', o.vehiculo_bc_no is null, 'transmision', trans, 'fecha_compra', compra, 'pvp', pvp,
    'precio_real_origen', origen, 'incentivo_extra', 0, 'parametros', par,
    'tramos_ocasion', (select jsonb_agg(jsonb_build_object('desde', t.dias_desde, 'hasta', t.dias_hasta, 'pct', t.porcentaje) order by t.dias_desde)
                         from public.ventas_comision_ocasion_tramo t));
end $$;

-- Punto de entrada único: alquiler (script 43) o el resto
create or replace function public.ventas_comision_calc(p_op uuid, p_precio numeric, p_vehiculo text)
 returns jsonb language plpgsql stable security definer set search_path to 'public'
as $$
declare veh text; t text;
begin
  select coalesce(vehiculo_bc_no, p_vehiculo) into veh from public.ventas_oportunidad where id = p_op;
  select tipo into t from public.ventas_vehiculo_datos where no = veh;
  if lower(coalesce(t, '')) = 'alquiler' then
    return public.ventas_comision_alq_calc(p_op, p_precio, p_vehiculo) || jsonb_build_object('modalidad', 'alquiler');
  end if;
  return public.ventas_comision_venta_calc(p_op, p_precio, p_vehiculo);
end $$;

-- ---------------------------------------------------------------- 6. Comparador histórico (solo admin y gestores)
-- Facturas de venta de BC con autocaravana entre dos fechas: comisión con el sistema ACTUAL y con el PROPUESTO.
-- Actual (Jose 19/12/2026): nuevo y ocasión, 8 % del margen sin intereses; alquiler, 100 € fijos + 50 € por mes de
-- adelanto: el precio de venta corresponde a un mes anterior del cuadro (particular) y cada mes de diferencia con el
-- mes de la factura cuenta (vender en diciembre al precio de octubre = 2 meses = 100 + 100 €); gestión, sin dato.
-- Aproximaciones: el importe es el de la factura entera (puede llevar extras), el coste es el coste unitario de BC de hoy
-- y los intereses son todos los de Cetelem del bastidor; alquiler se calcula como particular.
create or replace function public.ventas_comision_comparar(p_desde date, p_hasta date)
 returns jsonb language plpgsql stable security definer set search_path to 'public'
as $$
declare par jsonb := public.ventas_param(); f record; modal text; r jsonb; act numeric; filas jsonb := '[]'::jsonb;
        v jsonb; real_ jsonb; objp numeric; objc jsonb; abc jsonb; dias int; esp jsonb; n_v int; m_eq int; k int; pk numeric;
begin
  if auth.uid() is not null and not (coalesce((select public.mi_rol()) = 'admin', false) or coalesce(public.ventas_es_gestor(), false)) then
    raise exception 'Solo el administrador y los gestores pueden usar el comparador';
  end if;
  for f in
    select b.no as factura, b.fecha, b.importe_sin_iva as precio, b.vehiculo_bc_no as veh, vd.tipo, vd.marca, vd.modelo,
           vd.factura_compra_fecha, vd.fecha_stock, vd.intereses_cetelem, p.coste_unitario, coalesce(p.precio_venta, vd.precio_venta) as pvp
      from public.ventas_bc_factura b
      left join public.ventas_vehiculo_datos vd on vd.no = b.vehiculo_bc_no
      left join public.ventas_producto p on p.no = b.vehiculo_bc_no
     where b.vehiculo_bc_no is not null and b.fecha between p_desde and p_hasta
     order by b.fecha
  loop
    modal := public.ventas_comision_modalidad(f.tipo, f.factura_compra_fecha);
    act := null; r := null;
    if modal = 'alquiler' then
      v := public.ventas_alq_vehiculo(f.veh);
      real_ := public.ventas_alq_calculo(v, par, f.fecha, 'particular', f.precio, f.fecha);
      if coalesce((real_ ->> 'ok')::boolean, false) then
        objp := (public.ventas_alq_calculo(v, par, f.fecha, 'particular') ->> 'precio_sin_iva')::numeric;
        objc := public.ventas_alq_calculo(v, par, f.fecha, 'particular', objp, f.fecha);
        abc := public.ventas_comision_alq_abc(par, 'particular', (real_ ->> 'n')::int, (real_ ->> 'neto')::numeric, (objc ->> 'neto')::numeric);
        r := jsonb_build_object('aplica', true, 'modalidad', 'alquiler', 'margen', null, 'mes', (real_ ->> 'n')::int,
               'comision_total', round((abc ->> 'a')::numeric + (abc ->> 'b')::numeric + (abc ->> 'c')::numeric, 2),
               'rendimiento', round((real_ ->> 'neto')::numeric - ((abc ->> 'a')::numeric + (abc ->> 'b')::numeric + (abc ->> 'c')::numeric), 2));
        -- Sistema actual: mes del cuadro al que corresponde el precio (el último cuyo precio es >= el de venta)
        n_v := (real_ ->> 'n')::int; m_eq := -1; k := 0;
        while k <= n_v loop
          pk := (public.ventas_alq_calculo(v, par, ((v ->> 'entrada')::date + make_interval(months => k))::date, 'particular') ->> 'precio_sin_iva')::numeric;
          exit when pk is null or pk < f.precio;
          m_eq := k; k := k + 1;
        end loop;
        k := greatest(0, n_v - greatest(m_eq, 0));   -- meses de adelanto (precio por encima del mes 0: todos)
        act := coalesce((par ->> 'comparador_alquiler_fijo')::numeric, 100) + coalesce((par ->> 'comparador_alquiler_mes')::numeric, 50) * k;
        r := r || jsonb_build_object('adelanto', k);
      else
        r := jsonb_build_object('aplica', false, 'modalidad', 'alquiler', 'motivo', real_ ->> 'error');
      end if;
    else
      dias := case when coalesce(f.factura_compra_fecha, f.fecha_stock) is not null then f.fecha - coalesce(f.factura_compra_fecha, f.fecha_stock) end;
      esp := null;
      if modal = 'ocasion' then
        select jsonb_build_object('porcentaje', e.porcentaje, 'precio_objetivo', e.precio_objetivo) into esp
          from public.ventas_comision_especial e
         where e.vehiculo_bc_no = f.veh and e.desde <= f.fecha and (e.hasta is null or e.hasta >= f.fecha)
         order by e.desde desc, e.id desc limit 1;
      end if;
      r := public.ventas_comision_venta_formula(par, modal, f.precio, f.coste_unitario, f.intereses_cetelem, dias,
                                                case when modal = 'ocasion' then f.pvp end, esp, null, null);
      if modal in ('nuevo_pedido', 'nuevo_stock', 'ocasion') and f.coste_unitario is not null then
        act := round(greatest(0, f.precio - f.coste_unitario) * 0.08, 2);   -- sistema actual: 8 % del margen siempre
      end if;
    end if;
    filas := filas || jsonb_build_array(jsonb_build_object('factura', f.factura, 'fecha', f.fecha, 'vehiculo', f.veh,
      'marca', f.marca, 'modelo', f.modelo, 'modalidad', coalesce(modal, 'otro'), 'precio', f.precio, 'coste', f.coste_unitario,
      'intereses', f.intereses_cetelem, 'comision_actual', act,
      'comision_propuesta', case when coalesce((r ->> 'aplica')::boolean, false) then (r ->> 'comision_total')::numeric end,
      'margen', r -> 'margen', 'rendimiento', r -> 'rendimiento', 'porcentaje', r -> 'porcentaje', 'dias', r -> 'dias',
      'mes', r -> 'mes', 'adelanto', r -> 'adelanto', 'motivo', case when not coalesce((r ->> 'aplica')::boolean, false) then r ->> 'motivo' end));
  end loop;
  return jsonb_build_object('desde', p_desde, 'hasta', p_hasta, 'parametros', par, 'filas', filas);
end $$;

-- ---------------------------------------------------------------- 7. Permisos de ejecución (nunca anon)
revoke execute on function public.ventas_comision_venta_formula(jsonb, text, numeric, numeric, numeric, int, numeric, jsonb, numeric, numeric),
  public.ventas_comision_modalidad(text, date), public.ventas_comision_venta_calc(uuid, numeric, text),
  public.ventas_comision_calc(uuid, numeric, text), public.ventas_comision_comparar(date, date),
  public.ventas_oportunidad_gestion_traza(), public.ventas_parametro_traza() from public, anon;
grant execute on function public.ventas_comision_comparar(date, date), public.ventas_comision_modalidad(text, date) to authenticated;
