-- Script 79 (sandbox) · Comisión de alquiler con el MES ELEGIDO en el carrusel (Jose 24/12/2026: «he cogido el mes objetivo y sigue saliendo mal»)
-- Fallo: la ficha calculaba la comisión (y el precio objetivo) con la fecha de hoy o la factura prevista, aunque el precio
-- se hubiera elegido con «Usar» en otro mes del carrusel; el carrusel sí usaba ese mes. Ahora los dos usan la misma fecha:
-- factura real; si no, la del mes elegido con «Usar» (la prevista si cae en ese mes, hoy si es el mes actual, si no la de
-- transmisión de ese mes); si no hay mes elegido, la prevista o hoy (como antes).
-- Crea una función nueva (ventas_alq_trans_op) y rehace dos funciones nuestras (ventas_oferta_vehiculo y
-- ventas_comision_alq_calc, copia literal del script 73 con solo esa línea cambiada). No toca tablas ni datos.

create or replace function public.ventas_alq_trans_op(p_op uuid, p_vehiculo text)
 returns date language sql stable security definer set search_path to 'public'
as $$
  select coalesce(o.fecha_real_factura,
           case when o.precio_vehiculo_bc_no = p_vehiculo and (o.precio_detalle ->> 'mes') is not null then
             case when o.fecha_prevista_factura is not null
                       and date_trunc('month', o.fecha_prevista_factura) = date_trunc('month', (o.precio_detalle ->> 'mes')::date) then o.fecha_prevista_factura
                  when date_trunc('month', current_date) = date_trunc('month', (o.precio_detalle ->> 'mes')::date) then current_date
                  else coalesce((o.precio_detalle ->> 'transmision')::date,
                                ((date_trunc('month', (o.precio_detalle ->> 'mes')::date) + interval '1 month')::date - 1)) end end,
           o.fecha_prevista_factura, current_date)
    from public.ventas_oportunidad o where o.id = p_op
$$;
revoke execute on function public.ventas_alq_trans_op(uuid, text) from public, anon, authenticated;   -- solo la usan las funciones de abajo

create or replace function public.ventas_oferta_vehiculo(p_op uuid, p_vehiculo text default null, p_precio_con_iva numeric default null,
                                                         p_horas numeric default null, p_coste_hora numeric default null)
 returns jsonb language plpgsql stable security definer set search_path to 'public'
as $$
declare
  o public.ventas_oportunidad; par jsonb := public.ventas_param(); iva_t numeric; veh text; d record; p record;
  modal text; rebu boolean; pvp_iva numeric; precio numeric; origen text; sin_iva numeric; aj jsonb;
  horas numeric; ch numeric; mo numeric; intereses numeric; pf numeric; pc numeric; soportado numeric; margen numeric;
  v jsonb; tipo text; trans date; obj numeric; obj_origen text; hay_calc boolean; det jsonb;
begin
  if not ((select public.mi_rol()) in ('admin','comercial') or public.ventas_es_gestor()) then
    raise exception 'Sin permiso'; end if;
  select * into o from public.ventas_oportunidad where id = p_op;
  if not found then return jsonb_build_object('aplica', false, 'motivo', 'Oportunidad no encontrada'); end if;
  veh := coalesce(p_vehiculo, o.vehiculo_bc_no, o.precio_vehiculo_bc_no);
  if veh is null then return jsonb_build_object('aplica', false, 'motivo', 'Elige antes el vehículo de la oportunidad (pestaña «Elección de vehículo»).'); end if;
  select vd.tipo, vd.precio_venta, vd.factura_compra_fecha, vd.intereses_cetelem into d from public.ventas_vehiculo_datos vd where vd.no = veh;
  select x.descripcion, x.marca, x.modelo, x.coste_unitario, x.precio_venta, x.empresa into p from public.ventas_producto x where x.no = veh;
  modal := public.ventas_comision_modalidad(d.tipo, d.factura_compra_fecha);
  if modal is null or modal not in ('ocasion', 'nuevo_stock', 'nuevo_pedido', 'alquiler') then
    return jsonb_build_object('aplica', false, 'vehiculo', veh, 'tipo', d.tipo,
      'motivo', 'De momento el cálculo es para nuevos, ocasión y alquiler. Gestión de venta llega en una parte posterior.');
  end if;
  iva_t := coalesce((par ->> 'iva')::numeric, 0.21);
  horas := coalesce(p_horas, o.mo_horas_vehiculo, 0);
  ch := coalesce(p_coste_hora, o.mo_coste_hora, (par ->> 'mo_coste_hora')::numeric, 20);
  mo := round(horas * ch, 2);

  -- Script 73: ALQUILER. Precio = el del mes elegido con «Usar» / «Traer precio» (precio_detalle). Sin margen del vehículo.
  if modal = 'alquiler' then
    det := case when o.precio_detalle is not null and (o.precio_detalle ->> 'total') is not null
                 and coalesce(o.precio_vehiculo_bc_no, veh) = veh then o.precio_detalle end;
    hay_calc := exists (select 1 from public.ventas_oferta_conf c where c.oportunidad_id = p_op and c.estado = 'borrador');
    if p_precio_con_iva is not null then precio := p_precio_con_iva; origen := 'escrito';
    elsif det is not null then precio := (det ->> 'total')::numeric; origen := 'mes';
    elsif not hay_calc and coalesce(o.importe_final, o.importe_compromiso, o.importe_previsto) is not null
          and coalesce(o.precio_vehiculo_bc_no, veh) = veh then
      precio := coalesce(o.importe_final, o.importe_compromiso, o.importe_previsto); origen := 'oportunidad';
    end if;
    if precio is null then
      return jsonb_build_object('aplica', false, 'vehiculo', veh, 'tipo', d.tipo, 'modalidad', modal,
        'motivo', 'Fija antes el precio del mes: «Traer precio» o «Ver cuadro / otro mes» y «Usar».');
    end if;
    sin_iva := case when origen = 'mes' and (det ->> 'precio_sin_iva') is not null then (det ->> 'precio_sin_iva')::numeric
                    else round(precio / (1 + iva_t), 2) end;
    -- Precio objetivo, como en la comisión: el fijado en Compromiso o el del mes de la factura prevista
    v := public.ventas_alq_vehiculo(veh);
    tipo := public.ventas_op_tipo_calculo(o.tipo_comprador, o.exencion_confirmada);
    trans := public.ventas_alq_trans_op(p_op, veh);   -- script 79: el mes elegido con «Usar»
    if o.precio_objetivo is not null then obj := o.precio_objetivo; obj_origen := 'fijado';
    else obj := (public.ventas_alq_calculo(v, par, trans, tipo) ->> 'precio_sin_iva')::numeric; obj_origen := 'calculado'; end if;
    return jsonb_build_object('aplica', true, 'vehiculo', veh, 'tipo', d.tipo, 'modalidad', modal, 'empresa', p.empresa,
      'descripcion', coalesce(p.descripcion, trim(coalesce(p.marca, '') || ' ' || coalesce(p.modelo, ''))), 'marca', p.marca, 'modelo', p.modelo,
      'rebu', false, 'iva', iva_t, 'coste_unitario', null, 'promo_fabricante', 0, 'promo_cliente', 0, 'promociones', '[]'::jsonb,
      'intereses', 0, 'horas', horas, 'coste_hora', ch, 'mo_coste', mo, 'coste_soportado', null,
      'pvp_con_iva', null, 'precio_con_iva', precio, 'precio_origen', origen, 'precio_sin_iva', sin_iva,
      'iva_importe', round(precio - sin_iva, 2), 'descuento_con_iva', null, 'margen', null, 'margen_pct', null,
      'mes', det ->> 'mes', 'mes_n', (det ->> 'n')::int, 'tipo_comprador', coalesce(det ->> 'tipo', tipo),
      'iedmt', coalesce((det ->> 'iedmt_efectivo')::numeric, o.iedmt_liberty),
      'precio_objetivo_sin_iva', round(obj, 2), 'precio_objetivo_con_iva', round(obj * (1 + iva_t), 2), 'precio_objetivo_origen', obj_origen,
      'precio_fijado', o.importe_final is not null, 'pactado', o.importe_compromiso is not null);
  end if;

  -- Nuevos y ocasión: como el script 72
  rebu := public.ventas_es_rebu(veh);
  pvp_iva := coalesce(p.precio_venta, d.precio_venta);
  if pvp_iva is not null and not rebu then pvp_iva := round(pvp_iva * (1 + iva_t), 2); end if;   -- REBU: el PVP ya es el precio final
  if p_precio_con_iva is not null then precio := p_precio_con_iva; origen := 'escrito';
  elsif pvp_iva is not null then precio := pvp_iva; origen := 'pvp';
  else precio := coalesce(o.importe_final, o.importe_compromiso, o.importe_previsto); origen := 'oportunidad'; end if;
  sin_iva := case when precio is null then null when rebu then public.ventas_precio_sin_iva(veh, precio) else round(precio / (1 + iva_t), 2) end;
  aj := public.ventas_op_ajustes(p_op, veh);
  intereses := case when modal like 'nuevo%' then coalesce(d.intereses_cetelem, 0) else 0 end;
  pf := coalesce((aj ->> 'promo_fabricante')::numeric, 0);
  pc := coalesce((aj ->> 'promo_cliente')::numeric, 0);
  soportado := case when p.coste_unitario is null then null else round(p.coste_unitario - pf + intereses + mo, 2) end;
  margen := case when sin_iva is null or soportado is null then null else round(sin_iva - soportado, 2) end;
  return jsonb_build_object('aplica', true, 'vehiculo', veh, 'tipo', d.tipo, 'modalidad', modal, 'empresa', p.empresa,
    'descripcion', coalesce(p.descripcion, trim(coalesce(p.marca, '') || ' ' || coalesce(p.modelo, ''))), 'marca', p.marca, 'modelo', p.modelo,
    'rebu', rebu, 'iva', iva_t,
    'coste_unitario', p.coste_unitario, 'promo_fabricante', pf, 'promo_cliente', pc, 'promociones', aj -> 'promociones',
    'intereses', intereses, 'horas', horas, 'coste_hora', ch, 'mo_coste', mo, 'coste_soportado', soportado,
    'pvp_con_iva', pvp_iva, 'precio_con_iva', precio, 'precio_origen', origen, 'precio_sin_iva', sin_iva,
    'iva_importe', case when precio is not null and sin_iva is not null then round(precio - sin_iva, 2) end,
    'descuento_con_iva', case when pvp_iva is not null and precio is not null then round(pvp_iva - precio, 2) end,
    'margen', margen, 'margen_pct', case when margen is not null and sin_iva > 0 then round(margen / sin_iva, 4) end,
    'precio_fijado', o.importe_final is not null, 'pactado', o.importe_compromiso is not null);
end $$;


create or replace function public.ventas_comision_alq_calc(p_op uuid, p_precio numeric, p_vehiculo text)
 returns jsonb language plpgsql stable security definer set search_path to 'public'
as $$
declare
  o public.ventas_oportunidad; v jsonb; par jsonb := public.ventas_param(); veh text;
  tipo text; tipo_tabla text; trans date; comp date; iva_t numeric; precio_real numeric; obj numeric; obj_origen text;
  real_ jsonb; objc jsonb; neto_r numeric; neto_o numeric; mes_b int; tramo numeric; cumpl numeric; coef numeric;
  a numeric; b numeric; c numeric; extra numeric; total numeric; abc jsonb; aj jsonb; lineas numeric; exceso numeric; origen text;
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
  trans := public.ventas_alq_trans_op(p_op, veh);   -- script 79: el mes elegido con «Usar»
  comp := coalesce(o.fecha_compromiso, current_date);
  aj := public.ventas_op_ajustes(p_op, veh);
  -- Script 73: el precio de la oportunidad es el total de la operación; A y B van sobre el precio del VEHÍCULO
  -- (la línea del cálculo, sin factura todavía). Sin cálculo, como antes.
  precio_real := coalesce(p_precio,
                          case when o.importe_final is null then (aj ->> 'precio_vehiculo_calculo')::numeric end,
                          round(coalesce(o.importe_final, o.importe_compromiso, o.importe_previsto) / (1 + iva_t), 2));
  origen := case when p_precio is not null then 'simulado'
                 when o.importe_final is null and (aj ->> 'precio_vehiculo_calculo') is not null then 'calculo'
                 when coalesce(o.importe_final, o.importe_compromiso, o.importe_previsto) is not null then 'oportunidad' else 'objetivo' end;
  if o.precio_objetivo is not null then obj := o.precio_objetivo; obj_origen := 'fijado';
  else obj := (public.ventas_alq_calculo(v, par, trans, tipo) ->> 'precio_sin_iva')::numeric; obj_origen := 'calculado';
  end if;
  precio_real := coalesce(precio_real, obj);   -- sin precio todavía: se simula al precio objetivo
  real_ := public.ventas_alq_calculo(v, par, trans, tipo, precio_real, trans);
  objc  := public.ventas_alq_calculo(v, par, trans, tipo, obj, trans);
  if not coalesce((real_ ->> 'ok')::boolean, false) then return jsonb_build_object('aplica', false, 'motivo', real_ ->> 'error'); end if;
  neto_r := (real_ ->> 'neto')::numeric; neto_o := (objc ->> 'neto')::numeric;
  mes_b := (real_ ->> 'n')::int;   -- mes de la factura para los dos tipos (Jose 19/12/2026)
  abc := public.ventas_comision_alq_abc(par, tipo_tabla, mes_b, neto_r, neto_o);
  tramo := (abc ->> 'tramo')::numeric; cumpl := (abc ->> 'cumplimiento')::numeric; coef := (abc ->> 'coeficiente')::numeric;
  a := (abc ->> 'a')::numeric; b := (abc ->> 'b')::numeric;
  -- Script 73 (Jose 24/12/2026): resultado de las líneas y C con signo
  lineas := round(coalesce((aj ->> 'acc_margen')::numeric, 0) + coalesce((aj ->> 'mo_cobrado')::numeric, 0)
                  - coalesce((aj ->> 'mo_coste')::numeric, 0) - coalesce((aj ->> 'dto_sin_iva')::numeric, 0), 2);
  exceso := case when neto_o > 0 then neto_r - neto_o else 0 end + lineas;
  c := exceso * (par ->> 'comision_mejora')::numeric;
  extra := coalesce(o.incentivo_extra, 0);
  total := greatest(0, a + b + c) + extra;     -- C negativa resta de A + B, sin bajar de 0
  return jsonb_build_object(
    'aplica', true, 'oportunidad', o.numero, 'responsable', o.responsable_email, 'vehiculo', veh,
    'vehiculo_candidato', o.vehiculo_bc_no is null,
    'tipo_comprador', tipo, 'mes_venta', (real_ ->> 'n')::int, 'mes_incentivo', mes_b, 'transmision', trans, 'compromiso', o.fecha_compromiso,
    'precio_objetivo', round(obj, 2), 'precio_objetivo_origen', obj_origen, 'precio_real', round(precio_real, 2),
    'precio_real_origen', origen,
    'iedmt_efectivo', (real_ ->> 'iedmt_efectivo')::numeric, 'iedmt_efectivo_objetivo', (objc ->> 'iedmt_efectivo')::numeric,
    'neto_objetivo', round(neto_o, 2), 'neto_real', round(neto_r, 2), 'cumplimiento', round(cumpl, 4),
    'comision_base', round(a, 2), 'incentivo_temporal', round(tramo, 2), 'coeficiente', coef,
    'incentivo_temporal_efectivo', round(b, 2),
    'resultado_lineas', lineas, 'exceso', round(exceso, 2), 'comision_mejora', round(c, 2),
    'acc_margen', coalesce((aj ->> 'acc_margen')::numeric, 0), 'mo_margen', round(coalesce((aj ->> 'mo_cobrado')::numeric, 0) - coalesce((aj ->> 'mo_coste')::numeric, 0), 2),
    'dto_sin_iva', coalesce((aj ->> 'dto_sin_iva')::numeric, 0),
    'incentivo_extra', round(extra, 2), 'incentivo_extra_motivo', o.incentivo_extra_motivo,
    'comision_total', round(total, 2), 'neto_despues_comision', round(neto_r + lineas - total, 2),
    'avisos', real_ -> 'avisos',
    'parametros', par,
    'tramos', (select jsonb_agg(to_jsonb(t) - 'id' - 'updated_at' - 'updated_by' order by t.tipo_comprador, t.mes_desde) from public.ventas_comision_tramo t),
    'coeficientes', (select jsonb_agg(jsonb_build_object('desde', k.cumplimiento_desde, 'coef', k.coeficiente) order by k.cumplimiento_desde) from public.ventas_comision_coef k));
end $$;
revoke execute on function public.ventas_comision_alq_calc(uuid, numeric, text) from public, anon;
