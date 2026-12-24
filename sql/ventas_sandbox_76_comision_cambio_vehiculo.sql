-- ======================================================================
-- CRM de ventas AC-LLAR · script SANDBOX 76 (= sección 62 de sql/ventas.sql)
-- SOLO SANDBOX, SQL Editor. 24/12/2026. Requiere los scripts anteriores (hasta 75).
-- ======================================================================
-- Fallo visto por Jose (24/12/2026): al cambiar de vehículo, la comisión mezclaba el coste del vehículo nuevo con el precio
-- del vehículo anterior (guardado en el cálculo). Ahora el precio del cálculo solo vale si es del mismo vehículo; si no,
-- usa el PVP del nuevo hasta que se guarde el cálculo. Accesorios y descuentos del cálculo se mantienen.
-- Solo cambian dos funciones propias del CRM de ventas. Nada del compañero. Se puede repetir.
-- ======================================================================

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
    -- Script 72: descuento al cliente (línea propia del cálculo), en positivo
    -- Script 75 (Jose 24/12/2026): la parte del cliente de las promociones se toma de las promociones marcadas AHORA
    -- (si se quita una, la comisión lo nota sin esperar a guardar); de las líneas guardadas, solo el descuento al cliente
    'dto_sin_iva', coalesce((select sum(x.importe_cliente) from public.ventas_oportunidad_promocion x where x.oportunidad_id = o.id), 0)
                 + coalesce((select -sum(x.precio_sin_iva * x.cantidad) from public.ventas_oferta_conf_linea x
                             where x.tipo = 'descuento' and x.detalle ->> 'promocion' is null and x.conf_id = (select c.id from public.ventas_oferta_conf c
                               where c.oportunidad_id = o.id and c.estado = 'borrador' order by c.updated_at desc, c.created_at desc limit 1)), 0),
    'dto_con_iva', round(coalesce((select sum(x.importe_cliente) from public.ventas_oportunidad_promocion x where x.oportunidad_id = o.id), 0)
                       * (1 + coalesce((public.ventas_param() ->> 'iva')::numeric, 0.21)), 2)
                 + coalesce((select -sum(x.precio_con_iva * x.cantidad) from public.ventas_oferta_conf_linea x
                             where x.tipo = 'descuento' and x.detalle ->> 'promocion' is null and x.conf_id = (select c.id from public.ventas_oferta_conf c
                               where c.oportunidad_id = o.id and c.estado = 'borrador' order by c.updated_at desc, c.created_at desc limit 1)), 0),
    -- Script 76 (Jose 24/12/2026): el precio del vehículo del cálculo solo vale si es del MISMO vehículo; si se cambió de
    -- vehículo y aún no se guardó el cálculo, la comisión usa el PVP del nuevo (es el precio con el que entra en el cálculo)
    'hay_calculo', exists (select 1 from public.ventas_oferta_conf c where c.oportunidad_id = o.id and c.estado = 'borrador'),
    'precio_vehiculo_calculo', (select x.precio_sin_iva from public.ventas_oferta_conf_linea x
                             where x.tipo = 'vehiculo' and x.bc_no = coalesce(p_vehiculo, o.vehiculo_bc_no, x.bc_no) and x.conf_id = (select c.id from public.ventas_oferta_conf c
                               where c.oportunidad_id = o.id and c.estado = 'borrador' order by c.updated_at desc, c.created_at desc limit 1) limit 1),
    'promo_fabricante', coalesce((select sum(x.importe_fabricante) from public.ventas_oportunidad_promocion x where x.oportunidad_id = o.id), 0),
    'promo_cliente', coalesce((select sum(x.importe_cliente) from public.ventas_oportunidad_promocion x where x.oportunidad_id = o.id), 0),
    'promociones', coalesce((select jsonb_agg(jsonb_build_object('id', x.promocion_id, 'nombre', x.nombre, 'fabricante', x.importe_fabricante, 'cliente', x.importe_cliente) order by x.nombre)
                               from public.ventas_oportunidad_promocion x where x.oportunidad_id = o.id), '[]'::jsonb))
  from public.ventas_oportunidad o where o.id = p_op
$$;
revoke execute on function public.ventas_op_ajustes(uuid, text) from public, anon;
grant execute on function public.ventas_op_ajustes(uuid, text) to authenticated;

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
  aj := public.ventas_op_ajustes(p_op, veh);
  -- Script 72: el precio de la oportunidad es el total de la operación; la comisión toma el precio del VEHÍCULO de la línea
  -- del cálculo (sin factura todavía). Sin cálculo, como antes.
  precio := coalesce(p_precio,
                     case when o.importe_final is null then (aj ->> 'precio_vehiculo_calculo')::numeric end,
                     case when o.importe_final is null and coalesce((aj ->> 'hay_calculo')::boolean, false) then pvp end,   -- script 76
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
  if modal in ('ocasion', 'nuevo_stock', 'nuevo_pedido') and coste is not null then
    coste := coste - coalesce((aj ->> 'promo_fabricante')::numeric, 0) + coalesce((aj ->> 'mo_coste')::numeric, 0)
             - coalesce((aj ->> 'mo_cobrado')::numeric, 0)    -- script 71: lo cobrado al cliente suma al margen
             - coalesce((aj ->> 'acc_margen')::numeric, 0)    -- script 71: y el margen de los accesorios de la oferta
             + coalesce((aj ->> 'dto_sin_iva')::numeric, 0);  -- script 72: el descuento al cliente baja el margen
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
