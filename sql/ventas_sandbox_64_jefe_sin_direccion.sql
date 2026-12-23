-- ======================================================================
-- CRM de ventas AC-LLAR · script SANDBOX 64 (= sección 50 de sql/ventas.sql)
-- SOLO SANDBOX, SQL Editor. 23/12/2026. Requiere los scripts anteriores (hasta 63).
-- ======================================================================
-- EL JEFE DE VENTAS SIN LOS DATOS DE DIRECCIÓN Y PARÁMETROS (Jose 23/12/2026). Antes solo se le ocultaron los menús;
-- ahora también los datos que solo se ven o cambian allí quedan para «Dirección» = administrador del cockpit,
-- gerente y responsable del CRM (ventas_fija_objetivos(); el admin pasa por sus propias policies o por mi_rol()):
--   1. Cargos del CRM (ventas_gestor): ponerlos o quitarlos, solo Dirección (antes cualquier gestor).
--   2. Comisiones congeladas (ventas_comision): todas, solo Dirección. El jefe ve las suyas como cualquier comercial.
--   3. Comisión estimada de una oportunidad (ventas_comision_simular): de otros, solo Dirección.
--   4. Comparador de comisiones (ventas_comision_comparar): solo Dirección.
--   5. Historial de parámetros (ventas_parametro_historial) y de objetivos (ventas_objetivo_historial): solo Dirección.
--   6. Tablas de comisiones (tramos, coeficientes, tramos de ocasión, liquidaciones especiales): leerlas, solo
--      Dirección. Los cálculos de comisión de la ficha no las leen directamente (van por funciones), así que siguen.
--   7. Lista de cargos (ventas_gestor): leerla, solo Dirección.
-- Lo mismo vale para los comerciales, que tampoco ven esos menús (el jefe entra con el rol comercial).
-- No cambia: leer parámetros, promociones e IEDMT por comunidad (los usan los cálculos de la ficha y de la oferta),
-- objetivos (banda de la Agenda), stock, prioridad y vencimientos (pantalla Stock), ni lo que el jefe hace con
-- oportunidades y actividades.
-- Todo es nuestro (prefijo ventas_). Se puede repetir.
-- ======================================================================

-- 1. Cargos del CRM
drop policy if exists "ventas_gestor gestor crear" on public.ventas_gestor;
drop policy if exists "ventas_gestor gestor editar" on public.ventas_gestor;
drop policy if exists "ventas_gestor direccion crear" on public.ventas_gestor;
create policy "ventas_gestor direccion crear" on public.ventas_gestor for insert to authenticated
  with check ((select public.ventas_fija_objetivos()));
drop policy if exists "ventas_gestor direccion editar" on public.ventas_gestor;
create policy "ventas_gestor direccion editar" on public.ventas_gestor for update to authenticated
  using ((select public.ventas_fija_objetivos())) with check ((select public.ventas_fija_objetivos()));

-- 2. Comisiones congeladas: todas, solo Dirección
drop policy if exists "ventas_comision todas" on public.ventas_comision;
create policy "ventas_comision todas" on public.ventas_comision for select to authenticated
  using ((select public.mi_rol()) = 'admin' or (select public.ventas_fija_objetivos()));

-- 5. Historial de parámetros
drop policy if exists "ventas_parametro_historial leer" on public.ventas_parametro_historial;
create policy "ventas_parametro_historial leer" on public.ventas_parametro_historial for select to authenticated
  using ((select public.mi_rol()) = 'admin' or (select public.ventas_fija_objetivos()));

drop policy if exists "ventas_objetivo_historial leer" on public.ventas_objetivo_historial;
drop policy if exists "ventas_objetivo_historial gestor leer" on public.ventas_objetivo_historial;
drop policy if exists "ventas_objetivo_historial direccion leer" on public.ventas_objetivo_historial;
create policy "ventas_objetivo_historial direccion leer" on public.ventas_objetivo_historial for select to authenticated
  using ((select public.mi_rol()) = 'admin' or (select public.ventas_fija_objetivos()));

-- 6. Tablas de comisiones: leer, solo Dirección (escribir ya lo era)
do $$
declare t text;
begin
  foreach t in array array['ventas_comision_tramo','ventas_comision_coef','ventas_comision_ocasion_tramo','ventas_comision_especial'] loop
    execute format('drop policy if exists "%s leer" on public.%I', t, t);
    execute format('create policy "%s leer" on public.%I for select to authenticated using ((select public.mi_rol()) = ''admin'' or (select public.ventas_fija_objetivos()))', t, t);
  end loop;
end $$;

-- 7. Lista de cargos: leer, solo Dirección (ventas_es_gestor() y ventas_fija_objetivos() la leen por su cuenta)
drop policy if exists "ventas_gestor gestor leer" on public.ventas_gestor;
drop policy if exists "ventas_gestor direccion leer" on public.ventas_gestor;
create policy "ventas_gestor direccion leer" on public.ventas_gestor for select to authenticated
  using ((select public.ventas_fija_objetivos()));

-- 3. Comisión estimada de una oportunidad
create or replace function public.ventas_comision_simular(p_op uuid, p_precio_sin_iva numeric, p_vehiculo text)
 returns jsonb language plpgsql stable security definer set search_path to 'public'
as $$
declare resp text;
begin
  select responsable_email into resp from public.ventas_oportunidad where id = p_op;
  if auth.uid() is null or not (coalesce((select public.mi_rol()) = 'admin', false) or coalesce(public.ventas_fija_objetivos(), false)
                                or (lower(resp) = public.ventas_email() and (select public.mi_rol()) = 'comercial')) then
    return jsonb_build_object('aplica', false, 'motivo', 'Solo el comercial responsable, y Dirección ven la comisión');
  end if;
  if not public.ventas_comisiones_visibles() then
    return jsonb_build_object('aplica', false, 'oculta', true, 'motivo', 'Comisiones en revisión: de momento solo las ve Dirección');
  end if;
  return public.ventas_comision_calc(p_op, p_precio_sin_iva, p_vehiculo);
end $$;

-- 4. Comparador de comisiones
create or replace function public.ventas_comision_comparar(p_desde date, p_hasta date)
 returns jsonb language plpgsql stable security definer set search_path to 'public'
as $$
declare par jsonb := public.ventas_param(); f record; modal text; r jsonb; act numeric; filas jsonb := '[]'::jsonb;
        v jsonb; real_ jsonb; objp numeric; objc jsonb; abc jsonb; dias int; esp jsonb; n_v int; m_eq int; k int; pk numeric;
begin
  if auth.uid() is not null and not (coalesce((select public.mi_rol()) = 'admin', false) or coalesce(public.ventas_fija_objetivos(), false)) then
    raise exception 'Solo Dirección (administrador, gerente y responsable del CRM) puede usar el comparador';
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
