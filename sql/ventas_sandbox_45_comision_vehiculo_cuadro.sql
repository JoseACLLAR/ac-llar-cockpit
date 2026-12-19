-- ======================================================================
-- CRM de ventas AC-LLAR · script SANDBOX 45 (= sección 29 de sql/ventas.sql)
-- SOLO SANDBOX, SQL Editor. 19/12/2026. Requiere el script 44.
-- ======================================================================
-- 1. Comisión con el vehículo candidato: si la oportunidad aún no tiene vehículo elegido (solo de interés), la
--    comisión se simula con el que se está mirando (ventas_comision_simular con p_vehiculo).
-- 2. Cuadro de precios con la comisión estimada de cada mes (al precio del cuadro: A + B, sin mejora), para ver en
--    qué mes le conviene cerrar al comercial (prompt de comisiones, apartados 10 y 13).
-- Qué toca: funciones nuevas ventas_ y nueva versión de ventas_cuadro_alquiler (script 44, nuestra). Repetible.

create or replace function public.ventas_comision_calc(p_op uuid, p_precio numeric, p_vehiculo text)
 returns jsonb language plpgsql stable security definer set search_path to 'public'
as $$
declare
  o public.ventas_oportunidad; v jsonb; par jsonb := public.ventas_param(); veh text;
  tipo text; tipo_tabla text; trans date; comp date; iva_t numeric; precio_real numeric; obj numeric; obj_origen text;
  real_ jsonb; objc jsonb; neto_r numeric; neto_o numeric; mes_b int; tramo numeric; cumpl numeric; coef numeric;
  a numeric; b numeric; c numeric; extra numeric; total numeric;
begin
  select * into o from public.ventas_oportunidad where id = p_op;
  if not found then return jsonb_build_object('aplica', false, 'motivo', 'Oportunidad no encontrada'); end if;
  veh := coalesce(o.vehiculo_bc_no, p_vehiculo);
  if veh is null then return jsonb_build_object('aplica', false, 'motivo', 'Sin vehículo'); end if;
  v := public.ventas_alq_vehiculo(veh);
  if v is null or not coalesce((v ->> 'alquiler')::boolean, false) then
    return jsonb_build_object('aplica', false, 'motivo', 'Solo vehículos de alquiler');
  end if;
  tipo := public.ventas_op_tipo_calculo(o.tipo_comprador, o.exencion_confirmada);
  tipo_tabla := case when tipo = 'particular' then 'particular' else 'exento' end;
  iva_t := (par ->> 'iva')::numeric;
  trans := coalesce(o.fecha_real_factura, o.fecha_prevista_factura, current_date);
  comp := coalesce(o.fecha_compromiso, current_date);
  precio_real := coalesce(p_precio, round(coalesce(o.importe_final, o.importe_compromiso, o.importe_previsto) / (1 + iva_t), 2));
  if o.precio_objetivo is not null then obj := o.precio_objetivo; obj_origen := 'fijado';
  else obj := (public.ventas_alq_calculo(v, par, comp, tipo) ->> 'precio_sin_iva')::numeric; obj_origen := 'calculado';
  end if;
  precio_real := coalesce(precio_real, obj);   -- sin precio todavía: se simula al precio objetivo
  real_ := public.ventas_alq_calculo(v, par, trans, tipo, precio_real, trans);
  objc  := public.ventas_alq_calculo(v, par, trans, tipo, obj, trans);
  if not coalesce((real_ ->> 'ok')::boolean, false) then return jsonb_build_object('aplica', false, 'motivo', real_ ->> 'error'); end if;
  neto_r := (real_ ->> 'neto')::numeric; neto_o := (objc ->> 'neto')::numeric;
  mes_b := case when tipo_tabla = 'particular' then (real_ ->> 'n')::int
                else public.ventas_meses_naturales((v ->> 'entrada')::date, comp) end;
  select importe into tramo from public.ventas_comision_tramo
   where tipo_comprador = tipo_tabla and mes_desde <= mes_b and (mes_hasta is null or mes_hasta >= mes_b)
   order by mes_desde desc limit 1;
  tramo := coalesce(tramo, 0);
  cumpl := case when neto_o > 0 then neto_r / neto_o end;
  select coeficiente into coef from public.ventas_comision_coef
   where cumpl is not null and cumplimiento_desde <= cumpl order by cumplimiento_desde desc limit 1;
  coef := coalesce(coef, 0);
  a := neto_r * (par ->> 'comision_base')::numeric;
  b := tramo * coef;
  c := case when neto_o > 0 then greatest(0, neto_r - neto_o) * (par ->> 'comision_mejora')::numeric else 0 end;
  extra := coalesce(o.incentivo_extra, 0);
  total := a + b + c + extra;
  return jsonb_build_object(
    'aplica', true, 'oportunidad', o.numero, 'responsable', o.responsable_email, 'vehiculo', veh,
    'vehiculo_candidato', o.vehiculo_bc_no is null,
    'tipo_comprador', tipo, 'mes_venta', (real_ ->> 'n')::int, 'mes_incentivo', mes_b, 'transmision', trans, 'compromiso', o.fecha_compromiso,
    'precio_objetivo', round(obj, 2), 'precio_objetivo_origen', obj_origen, 'precio_real', round(precio_real, 2),
    'precio_real_origen', case when p_precio is not null then 'simulado' when coalesce(o.importe_final, o.importe_compromiso, o.importe_previsto) is not null then 'oportunidad' else 'objetivo' end,
    'iedmt_efectivo', (real_ ->> 'iedmt_efectivo')::numeric, 'iedmt_efectivo_objetivo', (objc ->> 'iedmt_efectivo')::numeric,
    'neto_objetivo', round(neto_o, 2), 'neto_real', round(neto_r, 2), 'cumplimiento', round(cumpl, 4),
    'comision_base', round(a, 2), 'incentivo_temporal', round(tramo, 2), 'coeficiente', coef,
    'incentivo_temporal_efectivo', round(b, 2), 'comision_mejora', round(c, 2),
    'incentivo_extra', round(extra, 2), 'incentivo_extra_motivo', o.incentivo_extra_motivo,
    'comision_total', round(total, 2), 'neto_despues_comision', round(neto_r - total, 2),
    'avisos', real_ -> 'avisos',
    'parametros', par,
    'tramos', (select jsonb_agg(to_jsonb(t) - 'id' - 'updated_at' - 'updated_by' order by t.tipo_comprador, t.mes_desde) from public.ventas_comision_tramo t),
    'coeficientes', (select jsonb_agg(jsonb_build_object('desde', k.cumplimiento_desde, 'coef', k.coeficiente) order by k.cumplimiento_desde) from public.ventas_comision_coef k));
end $$;

-- La versión del script 44 pasa a usar esta (mismo resultado cuando hay vehículo elegido)
create or replace function public.ventas_comision_interna(p_op uuid, p_precio numeric default null)
 returns jsonb language sql stable security definer set search_path to 'public'
as $$ select public.ventas_comision_calc(p_op, p_precio, null) $$;

-- Simulación con vehículo candidato (3 parámetros, sin valores por defecto para no chocar con la de 2)
create or replace function public.ventas_comision_simular(p_op uuid, p_precio_sin_iva numeric, p_vehiculo text)
 returns jsonb language plpgsql stable security definer set search_path to 'public'
as $$
declare resp text;
begin
  select responsable_email into resp from public.ventas_oportunidad where id = p_op;
  if auth.uid() is null or not (coalesce((select public.mi_rol()) = 'admin', false) or (select public.ventas_es_gestor())
                                or (lower(resp) = public.ventas_email() and (select public.mi_rol()) = 'comercial')) then
    return jsonb_build_object('aplica', false, 'motivo', 'Solo el comercial responsable, los gestores y el admin ven la comisión');
  end if;
  return public.ventas_comision_calc(p_op, p_precio_sin_iva, p_vehiculo);
end $$;

-- Comisión estimada de un mes al precio del cuadro (A + B; sin mejora ni extraordinario)
create or replace function public.ventas_comision_mes(p_par jsonb, p_calc jsonb)
 returns numeric language sql stable security definer set search_path to 'public'
as $$
  select round(coalesce((p_calc ->> 'neto')::numeric, 0) * (p_par ->> 'comision_base')::numeric
         + coalesce((select t.importe from public.ventas_comision_tramo t
                      where t.tipo_comprador = case when p_calc ->> 'tipo' = 'particular' then 'particular' else 'exento' end
                        and t.mes_desde <= (p_calc ->> 'n')::int and (t.mes_hasta is null or t.mes_hasta >= (p_calc ->> 'n')::int)
                      order by t.mes_desde desc limit 1), 0), 2)
$$;

create or replace function public.ventas_cuadro_alquiler(p_no text)
 returns jsonb language plpgsql stable security definer set search_path to 'public'
as $$
declare
  v jsonb := public.ventas_alq_vehiculo(p_no); par jsonb := public.ventas_param();
  entrada date; n_hoy int; hasta int; i int; mes date; meses jsonb := '[]'::jsonb; rp jsonb; re jsonb;
begin
  if auth.uid() is null or not ((select public.mi_rol()) in ('admin','comercial') or (select public.ventas_es_gestor())) then
    raise exception 'No autorizado';
  end if;
  if v is null then return jsonb_build_object('ok', false, 'error', 'Vehículo no encontrado'); end if;
  entrada := (v ->> 'entrada')::date;
  if entrada is null or (v ->> 'pvp') is null then
    return jsonb_build_object('ok', false, 'vehiculo', v, 'error', case when entrada is null then 'Sin fecha de entrada en HQ ni en stock' else 'Sin PVP de BC' end);
  end if;
  n_hoy := public.ventas_meses_naturales(entrada, current_date);
  hasta := greatest((par ->> 'mes_maximo')::int, n_hoy + 3);
  for i in 0..hasta loop
    mes := (date_trunc('month', entrada) + make_interval(months => i))::date;
    rp := public.ventas_alq_calculo(v, par, mes, 'particular');
    re := public.ventas_alq_calculo(v, par, mes, 'exento');
    meses := meses || jsonb_build_object(
      'particular', rp || jsonb_build_object('comision', public.ventas_comision_mes(par, rp)),
      'exento', re || jsonb_build_object('comision', public.ventas_comision_mes(par, re)));
  end loop;
  return jsonb_build_object('ok', true, 'vehiculo', v, 'param', par, 'mes_actual', n_hoy,
    'fin_fiscal', ((v ->> 'matriculacion')::date + make_interval(months => (par ->> 'exencion_meses')::int))::date,
    'meses', meses);
end $$;

revoke execute on function public.ventas_comision_calc(uuid, numeric, text), public.ventas_comision_simular(uuid, numeric, text),
  public.ventas_comision_mes(jsonb, jsonb), public.ventas_comision_interna(uuid, numeric), public.ventas_cuadro_alquiler(text) from public, anon;
grant execute on function public.ventas_comision_simular(uuid, numeric, text), public.ventas_cuadro_alquiler(text) to authenticated;
