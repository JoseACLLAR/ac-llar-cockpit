-- ======================================================================
-- CRM de ventas AC-LLAR · script SANDBOX 71 (= sección 57 de sql/ventas.sql)
-- SOLO SANDBOX, SQL Editor. 24/12/2026. Requiere los scripts anteriores (hasta 70).
-- ======================================================================
-- COMISIÓN SOBRE EL MARGEN TOTAL DE LA OFERTA (Jose 24/12/2026, tarjeta: «vehículo, mano de obra y accesorios»).
-- Mano de obra taller: «SI NO SE COBRAN ES UN COSTE QUE MINORA EL MARGEN Y EN CONSECUENCIA MINORA LA COMISION. SI SE
-- COBRAN AUMENTA EL MARGEN Y AUMENTA LA COMISION».
--  · La oportunidad guarda si la mano de obra taller se cobra (mo_cobra; vacío = sí, como sale en el cálculo) y la
--    tarifa hora al cliente (mo_tarifa_hora; vacío = la de Parámetros). Las graba «Guardar el cálculo».
--  · ventas_op_ajustes devuelve además lo cobrado (horas × tarifa, sin IVA, si se cobra) y el margen de los accesorios
--    (pack y accesorios de BC) del cálculo de la oferta de la oportunidad (el borrador más reciente).
--  · La comisión de nuevos y ocasión usa el margen total: margen = precio del vehículo − (coste − promociones + horas ×
--    coste hora − horas × tarifa cobrada − margen de los accesorios). Es la misma función del script 60 con ese cambio.
-- Solo toca objetos del CRM de ventas: dos columnas opcionales nuevas en su propia tabla de oportunidades y tres
-- funciones propias. Nada del compañero. Se puede repetir.
-- ======================================================================

-- ---------------------------------------------------------------- 1. Datos en la oportunidad
alter table public.ventas_oportunidad add column if not exists mo_cobra boolean;              -- vacío = se cobra
alter table public.ventas_oportunidad add column if not exists mo_tarifa_hora numeric(8,2);   -- vacío = la de Parámetros

-- ---------------------------------------------------------------- 2. Ajustes de una oportunidad (+ lo cobrado)
create or replace function public.ventas_op_ajustes(p_op uuid, p_vehiculo text default null)
 returns jsonb language sql stable security definer set search_path to 'public'
as $$
  select jsonb_build_object(
    'horas', coalesce(o.mo_horas_vehiculo, 0),
    'coste_hora', coalesce(o.mo_coste_hora, (public.ventas_param() ->> 'mo_coste_hora')::numeric, 20),
    'mo_coste', round(coalesce(o.mo_horas_vehiculo, 0) * coalesce(o.mo_coste_hora, (public.ventas_param() ->> 'mo_coste_hora')::numeric, 20), 2),
    'mo_cobra', coalesce(o.mo_cobra, true),
    'tarifa_hora', coalesce(o.mo_tarifa_hora, (public.ventas_param() ->> 'mo_tarifa_hora')::numeric, 45),
    'mo_cobrado', case when coalesce(o.mo_cobra, true)
                       then round(coalesce(o.mo_horas_vehiculo, 0) * coalesce(o.mo_tarifa_hora, (public.ventas_param() ->> 'mo_tarifa_hora')::numeric, 45), 2)
                       else 0 end,
    'acc_margen', coalesce((select sum(x.margen * x.cantidad) from public.ventas_oferta_conf_linea x
                             where x.tipo = 'accesorio' and x.conf_id = (select c.id from public.ventas_oferta_conf c
                               where c.oportunidad_id = o.id and c.estado = 'borrador' order by c.updated_at desc, c.created_at desc limit 1)), 0),
    'promo_fabricante', coalesce((select sum(x.importe_fabricante) from public.ventas_oportunidad_promocion x where x.oportunidad_id = o.id), 0),
    'promo_cliente', coalesce((select sum(x.importe_cliente) from public.ventas_oportunidad_promocion x where x.oportunidad_id = o.id), 0),
    'promociones', coalesce((select jsonb_agg(jsonb_build_object('id', x.promocion_id, 'nombre', x.nombre, 'fabricante', x.importe_fabricante, 'cliente', x.importe_cliente) order by x.nombre)
                               from public.ventas_oportunidad_promocion x where x.oportunidad_id = o.id), '[]'::jsonb))
  from public.ventas_oportunidad o where o.id = p_op
$$;
revoke execute on function public.ventas_op_ajustes(uuid, text) from public, anon;
grant execute on function public.ventas_op_ajustes(uuid, text) to authenticated;

-- ---------------------------------------------------------------- 3. Comisión de nuevos y ocasión con lo cobrado
create or replace function public.ventas_comision_venta_calc(p_op uuid, p_precio numeric, p_vehiculo text)
 returns jsonb language plpgsql stable security definer set search_path to 'public'
as $$
declare
  o public.ventas_oportunidad; par jsonb := public.ventas_param(); veh text; d record; coste numeric; pvp numeric;
  modal text; iva_t numeric; precio numeric; origen text := 'oportunidad'; trans date; compra date; dias int; esp jsonb; r jsonb;
  rebu boolean; aj jsonb;
begin
  select * into o from public.ventas_oportunidad where id = p_op;
  if not found then return jsonb_build_object('aplica', false, 'motivo', 'Oportunidad no encontrada'); end if;
  veh := coalesce(o.vehiculo_bc_no, p_vehiculo);
  if veh is null then return jsonb_build_object('aplica', false, 'motivo', 'Sin vehículo'); end if;
  select vd.tipo, vd.precio_venta, vd.factura_compra_fecha, vd.fecha_stock, vd.intereses_cetelem into d
    from public.ventas_vehiculo_datos vd where vd.no = veh;
  select p.coste_unitario, p.precio_venta into coste, pvp from public.ventas_producto p where p.no = veh;
  pvp := coalesce(pvp, d.precio_venta);
  rebu := public.ventas_es_rebu(veh);
  if rebu and pvp is not null then pvp := public.ventas_precio_sin_iva(veh, pvp); end if;  -- PVP de un REBU = precio final
  modal := public.ventas_comision_modalidad(d.tipo, d.factura_compra_fecha);
  iva_t := (par ->> 'iva')::numeric;
  trans := coalesce(o.fecha_real_factura, o.fecha_prevista_factura, current_date);
  precio := coalesce(p_precio,
                     case when rebu then public.ventas_precio_sin_iva(veh, coalesce(o.importe_final, o.importe_compromiso, o.importe_previsto))
                          else round(coalesce(o.importe_final, o.importe_compromiso, o.importe_previsto) / (1 + iva_t), 2) end);
  if p_precio is not null then origen := 'simulado'; elsif precio is null then precio := pvp; origen := 'pvp'; end if;
  compra := coalesce(d.factura_compra_fecha, d.fecha_stock);
  dias := case when compra is not null then trans - compra end;
  select jsonb_build_object('id', e.id, 'porcentaje', e.porcentaje, 'importe', e.importe, 'precio_objetivo', e.precio_objetivo, 'desde', e.desde,
                            'hasta', e.hasta, 'motivo', e.motivo, 'autorizado_por', e.autorizado_por) into esp
    from public.ventas_comision_especial e
   where e.vehiculo_bc_no = veh and e.desde <= trans and (e.hasta is null or e.hasta >= trans)
   order by e.desde desc, e.id desc limit 1;
  -- Ajustes de la venta (script 60, Jose 22/12/2026): promociones del fabricante (bajan el coste) y horas de
  -- preparación del vehículo (suben el coste al coste por hora del taller). Mismo dato en oferta, precio y ficha.
  -- Script 71 (Jose 24/12/2026): margen TOTAL de la oferta. Si la mano de obra taller se cobra, lo cobrado (sin IVA) sube
  -- el margen; el margen del pack y los accesorios del cálculo también suma.
  aj := public.ventas_op_ajustes(p_op, veh);
  if modal in ('ocasion', 'nuevo_stock', 'nuevo_pedido') and coste is not null then
    coste := coste - coalesce((aj ->> 'promo_fabricante')::numeric, 0) + coalesce((aj ->> 'mo_coste')::numeric, 0)
             - coalesce((aj ->> 'mo_cobrado')::numeric, 0)    -- script 71: lo cobrado al cliente suma al margen
             - coalesce((aj ->> 'acc_margen')::numeric, 0);   -- script 71: y el margen de los accesorios de la oferta
  end if;
  r := public.ventas_comision_venta_formula(par, modal, precio, coste, d.intereses_cetelem, dias,
                                            case when modal in ('ocasion', 'nuevo_stock', 'nuevo_pedido') then pvp end,
                                            case when modal in ('ocasion', 'nuevo_stock', 'nuevo_pedido') then esp end,
                                            o.gestion_liquidacion, o.gestion_gastos);
  if modal = 'nuevo_stock' and precio is not null then
    r := r || jsonb_build_object('simulacion_stock', public.ventas_nuevo_simular(veh, precio, least(trans, current_date)));
  end if;
  return r || jsonb_build_object('oportunidad', o.numero, 'responsable', o.responsable_email, 'vehiculo', veh,
    'vehiculo_candidato', o.vehiculo_bc_no is null, 'transmision', trans, 'fecha_compra', compra, 'pvp', pvp,
    'precio_real_origen', origen, 'incentivo_extra', 0, 'parametros', par, 'rebu', rebu, 'ajustes', aj,
    'tramos_ocasion', (select jsonb_agg(jsonb_build_object('desde', t.dias_desde, 'hasta', t.dias_hasta, 'pct', t.porcentaje) order by t.dias_desde)
                         from public.ventas_comision_ocasion_tramo t));
end $$;
revoke execute on function public.ventas_comision_venta_calc(uuid, numeric, text) from public, anon;

-- ---------------------------------------------------------------- 4. Guardar el cálculo (script 70) + «Se cobra» en la oportunidad
create or replace function public.ventas_oferta_calculo_guardar(p_op uuid, p_conf uuid, p_vehiculo text, p_precio_con_iva numeric,
                                                                p_horas numeric, p_coste_hora numeric, p_tarifa_hora numeric,
                                                                p_cobra_mo boolean, p_notas text)
 returns jsonb language plpgsql security invoker set search_path to 'public'
as $$
declare v_conf uuid := p_conf; g jsonb; l jsonb; v_hs numeric; v_ch numeric; v_tar numeric; v_cobra boolean; v_mo numeric; v_pr numeric;
begin
  if v_conf is null then
    select c.id into v_conf from public.ventas_oferta_conf c
     where c.oportunidad_id = p_op and c.estado = 'borrador' order by c.updated_at desc, c.created_at desc limit 1;
  end if;
  g := public.ventas_oferta_borrador_guardar(p_op, v_conf, p_vehiculo, p_precio_con_iva, p_horas, p_coste_hora, p_notas);
  v_conf := (g ->> 'id')::uuid;
  l := g -> 'linea';
  v_hs := coalesce((l ->> 'horas')::numeric, 0);
  v_ch := coalesce((l ->> 'coste_hora')::numeric, 0);
  v_mo := coalesce((l ->> 'mo_coste')::numeric, 0);
  v_cobra := coalesce(p_cobra_mo, true);
  v_tar := coalesce(p_tarifa_hora, (public.ventas_param() ->> 'mo_tarifa_hora')::numeric, 45);
  if v_hs < 0 or v_ch < 0 or v_tar < 0 then raise exception 'Horas, coste hora o tarifa hora no válidos'; end if;
  v_pr := case when v_cobra then v_tar else 0 end;
  -- Script 71: «Se cobra» y la tarifa quedan también en la oportunidad (los usa la comisión)
  if exists (select 1 from public.ventas_oportunidad o where o.id = p_op
              and (o.mo_cobra is distinct from v_cobra or o.mo_tarifa_hora is distinct from p_tarifa_hora)) then
    update public.ventas_oportunidad set mo_cobra = v_cobra, mo_tarifa_hora = p_tarifa_hora where id = p_op;
    if not found then raise exception 'No puedes cambiar la mano de obra de esta oportunidad.'; end if;
  end if;
  -- La línea del vehículo, sin el coste de las horas (va en su propia línea)
  update public.ventas_oferta_conf_linea set
    coste_soportado = coste_soportado - v_mo, margen = margen + v_mo, horas = null, coste_hora = null,
    detalle = coalesce(detalle, '{}'::jsonb) || jsonb_build_object('mo_en_linea_propia', true)
   where conf_id = v_conf and tipo = 'vehiculo';
  delete from public.ventas_oferta_conf_linea where conf_id = v_conf and tipo = 'mano_obra';
  if v_hs > 0 then
    insert into public.ventas_oferta_conf_linea (conf_id, orden, tipo, bc_no, descripcion, cantidad, coste, horas, coste_hora,
                                                 coste_soportado, precio_con_iva, precio_sin_iva, margen, detalle)
    values (v_conf, 1, 'mano_obra', 'MOTALLER', 'Mano de obra taller', v_hs, v_ch, v_hs, v_ch,
            v_ch, round(v_pr * 1.21, 2), v_pr, v_pr - v_ch,
            jsonb_build_object('se_cobra', v_cobra, 'tarifa_hora', v_tar, 'coste_hora', v_ch, 'iva', 0.21));
  end if;
  update public.ventas_oferta_conf c set
    total_con_iva = (select sum(x.precio_con_iva * x.cantidad) from public.ventas_oferta_conf_linea x where x.conf_id = c.id),
    total_sin_iva = (select sum(x.precio_sin_iva * x.cantidad) from public.ventas_oferta_conf_linea x where x.conf_id = c.id),
    margen = (select sum(x.margen * x.cantidad) from public.ventas_oferta_conf_linea x where x.conf_id = c.id)
   where c.id = v_conf;
  return jsonb_build_object('id', v_conf, 'linea', l, 'mano_obra', jsonb_build_object('horas', v_hs, 'tarifa_hora', v_tar, 'coste_hora', v_ch, 'se_cobra', v_cobra));
end $$;
revoke execute on function public.ventas_oferta_calculo_guardar(uuid, uuid, text, numeric, numeric, numeric, numeric, boolean, text) from public, anon;
grant execute on function public.ventas_oferta_calculo_guardar(uuid, uuid, text, numeric, numeric, numeric, numeric, boolean, text) to authenticated;
