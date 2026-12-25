-- ======================================================================
-- CRM de ventas AC-LLAR · script SANDBOX 87 (= sección 73 de sql/ventas.sql).
-- SOLO SANDBOX, SQL Editor. 26/12/2026. Requiere el 86.
-- ======================================================================
-- GESTIÓN DE VENTA (Jose 25/12/2026 23:56, «MAN-0001 ya es un lío»): el «Precio propietario» MANDA el de la ficha del
-- vehículo (ventas_vehiculo_manual.liquidacion). El que quedó guardado en la oportunidad (gestion_liquidacion, del
-- script 81) solo se usa si el vehículo no tiene ninguno. Antes era al revés y un 0 de la oportunidad tapaba el
-- precio propietario del vehículo (margen de 37.190 € en MAN-0001).
-- Solo rehace ventas_oferta_vehiculo y ventas_comision_venta_calc (mismo contenido que el 86 con ese orden cambiado).
-- No toca tablas ni datos. Se puede repetir.
-- ======================================================================

create or replace function public.ventas_oferta_vehiculo(p_op uuid, p_vehiculo text default null, p_precio_con_iva numeric default null,
                                                         p_horas numeric default null, p_coste_hora numeric default null)
 returns jsonb language plpgsql stable security definer set search_path to 'public'
as $$
declare
  o public.ventas_oportunidad; par jsonb := public.ventas_param(); iva_t numeric; veh text; d record; p record;
  modal text; rebu boolean; pvp_iva numeric; precio numeric; origen text; sin_iva numeric; aj jsonb;
  horas numeric; ch numeric; mo numeric; intereses numeric; pf numeric; pc numeric; soportado numeric; margen numeric;
  v jsonb; tipo text; trans date; obj numeric; obj_origen text; hay_calc boolean; det jsonb; liq numeric; iva_mg numeric;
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
  if modal is null or modal not in ('ocasion', 'nuevo_stock', 'nuevo_pedido', 'alquiler', 'gestion') then
    return jsonb_build_object('aplica', false, 'vehiculo', veh, 'tipo', d.tipo,
      'motivo', 'Este tipo de vehículo no tiene cálculo del precio.');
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

  -- Nuevos, ocasión y (script 81) gestión de venta: como el script 72. En gestión el coste es la liquidación al
  -- propietario + los gastos directos (sin IVA, de la oportunidad); sin promociones ni intereses.
  rebu := public.ventas_es_rebu(veh);
  pvp_iva := coalesce(p.precio_venta, d.precio_venta);
  -- Script 83 (Jose 25/12/2026): en gestión de venta el vehículo NO lleva IVA; su precio de venta es el precio final
  if pvp_iva is not null and not rebu and modal <> 'gestion' then pvp_iva := round(pvp_iva * (1 + iva_t), 2); end if;   -- REBU: el PVP ya es el precio final
  -- Gestión (script 81): sin PVP no hay cálculo (el precio de la oportunidad es ya el total y no puede ser la partida)
  if modal = 'gestion' and pvp_iva is null and p_precio_con_iva is null then
    return jsonb_build_object('aplica', false, 'vehiculo', veh, 'tipo', d.tipo, 'modalidad', modal,
      'motivo', 'Pon antes el precio de venta del vehículo en su ficha: Stock › el vehículo › Precio de venta (sin IVA, es el precio final).');
  end if;
  if p_precio_con_iva is not null then precio := p_precio_con_iva; origen := 'escrito';
  elsif pvp_iva is not null then precio := pvp_iva; origen := 'pvp';
  else precio := coalesce(o.importe_final, o.importe_compromiso, o.importe_previsto); origen := 'oportunidad'; end if;
  sin_iva := case when precio is null then null when modal = 'gestion' then precio
                  when rebu then public.ventas_precio_sin_iva(veh, precio) else round(precio / (1 + iva_t), 2) end;
  -- Script 83: liquidación al propietario = la de la oportunidad o, si no, la de la ficha del vehículo (alta manual)
  liq := case when modal = 'gestion' then coalesce((select m.liquidacion from public.ventas_vehiculo_manual m where m.no = veh), o.gestion_liquidacion) end;
  aj := public.ventas_op_ajustes(p_op, veh);
  intereses := case when modal like 'nuevo%' then coalesce(d.intereses_cetelem, 0) else 0 end;
  pf := case when modal = 'gestion' then 0 else coalesce((aj ->> 'promo_fabricante')::numeric, 0) end;
  pc := case when modal = 'gestion' then 0 else coalesce((aj ->> 'promo_cliente')::numeric, 0) end;
  if modal = 'gestion' then
    -- Script 86: el margen (precio − propietario) lleva el IVA dentro; el IVA del margen es coste de la operación
    iva_mg := case when liq is null or sin_iva is null then null else round((sin_iva - liq) - (sin_iva - liq) / (1 + iva_t), 2) end;
    soportado := case when liq is null then null else round(liq + coalesce(iva_mg, 0) + coalesce(o.gestion_gastos, 0) + mo, 2) end;
  else
    soportado := case when p.coste_unitario is null then null else round(p.coste_unitario - pf + intereses + mo, 2) end;
  end if;
  margen := case when sin_iva is null or soportado is null then null else round(sin_iva - soportado, 2) end;
  return jsonb_build_object('aplica', true, 'vehiculo', veh, 'tipo', d.tipo, 'modalidad', modal, 'empresa', p.empresa,
    'descripcion', coalesce(p.descripcion, trim(coalesce(p.marca, '') || ' ' || coalesce(p.modelo, ''))), 'marca', p.marca, 'modelo', p.modelo,
    'rebu', rebu, 'iva', case when modal = 'gestion' then 0 else iva_t end, 'sin_iva_vehiculo', modal = 'gestion',
    'coste_unitario', case when modal = 'gestion' then null else p.coste_unitario end, 'promo_fabricante', pf,
    'liquidacion', liq, 'iva_margen', iva_mg, 'liquidacion_origen', case when modal = 'gestion' then case when (select m.liquidacion from public.ventas_vehiculo_manual m where m.no = veh) is not null then 'vehiculo' when liq is not null then 'oportunidad' end end, 'gastos', case when modal = 'gestion' then o.gestion_gastos end, 'promo_cliente', pc, 'promociones', aj -> 'promociones',
    'intereses', intereses, 'horas', horas, 'coste_hora', ch, 'mo_coste', mo, 'coste_soportado', soportado,
    'pvp_con_iva', pvp_iva, 'precio_con_iva', precio, 'precio_origen', origen, 'precio_sin_iva', sin_iva,
    'iva_importe', case when precio is not null and sin_iva is not null then round(precio - sin_iva, 2) end,
    'descuento_con_iva', case when pvp_iva is not null and precio is not null then round(pvp_iva - precio, 2) end,
    'margen', margen, 'margen_pct', case when margen is not null and sin_iva > 0 then round(margen / sin_iva, 4) end,
    'precio_fijado', o.importe_final is not null, 'pactado', o.importe_compromiso is not null);
end $$;

create or replace function public.ventas_comision_venta_calc(p_op uuid, p_precio numeric, p_vehiculo text)
 returns jsonb language plpgsql stable security definer set search_path to 'public'
as $$
declare
  o public.ventas_oportunidad; par jsonb := public.ventas_param(); veh text; d record; coste numeric; pvp numeric;
  modal text; iva_t numeric; precio numeric; origen text := 'oportunidad'; trans date; compra date; dias int; esp jsonb; r jsonb;
  rebu boolean; aj jsonb; g_liq numeric; g_ivam numeric; g_mi numeric; g_ma numeric; g_pa numeric; g_ci numeric; g_ca numeric;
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
                     case when modal = 'gestion' then coalesce(o.importe_final, o.importe_compromiso, o.importe_previsto)   -- script 83: sin IVA
                          when rebu then public.ventas_precio_sin_iva(veh, coalesce(o.importe_final, o.importe_compromiso, o.importe_previsto))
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
    -- Script 86 (Jose 25/12/2026, «pon todos los accesorios al 8 %»): aquí solo el margen del VEHÍCULO (promociones del
    -- fabricante y descuentos al cliente); accesorios y mano de obra van aparte, al 8 % de su margen (más abajo)
    coste := coste - coalesce((aj ->> 'promo_fabricante')::numeric, 0)
             + coalesce((aj ->> 'dto_sin_iva')::numeric, 0);  -- script 72: el descuento al cliente baja el margen
  end if;
  r := public.ventas_comision_venta_formula(par, modal, precio, coste, d.intereses_cetelem, dias,
                                            case when modal in ('ocasion', 'nuevo_stock', 'nuevo_pedido') then pvp end,
                                            case when modal in ('ocasion', 'nuevo_stock', 'nuevo_pedido') then esp end,
                                            coalesce((select m.liquidacion from public.ventas_vehiculo_manual m where m.no = veh), o.gestion_liquidacion),
                                            o.gestion_gastos);
  -- Script 86 (Jose 25/12/2026): gestión de venta. Margen de intermediación sin IVA = (precio − propietario) ÷ (1 + IVA)
  -- − gastos directos − descuentos al cliente sin IVA, al % de gestión; accesorios y mano de obra, al 8 % de su margen.
  if modal = 'gestion' and coalesce((r ->> 'aplica')::boolean, false) then
    g_liq := (r ->> 'liquidacion')::numeric;
    g_ivam := round((precio - g_liq) - (precio - g_liq) / (1 + iva_t), 2);
    g_mi := round(precio - g_liq - g_ivam - coalesce(o.gestion_gastos, 0) - coalesce((aj ->> 'dto_sin_iva')::numeric, 0), 2);
    g_ma := round(coalesce((aj ->> 'acc_margen')::numeric, 0) + coalesce((aj ->> 'mo_cobrado')::numeric, 0) - coalesce((aj ->> 'mo_coste')::numeric, 0), 2);
    g_pa := coalesce((par ->> 'comision_accesorios')::numeric, 0.08);
    g_ci := round(greatest(0, g_mi) * (r ->> 'porcentaje')::numeric, 2);
    g_ca := round(g_ma * g_pa, 2);
    r := r || jsonb_build_object('iva_margen', g_ivam, 'margen_intermediacion', g_mi, 'margen_accesorios', g_ma,
      'porcentaje_accesorios', g_pa, 'comision_intermediacion', g_ci, 'comision_accesorios', g_ca,
      'margen', round(g_mi + g_ma, 2), 'comision_total', greatest(0, round(g_ci + g_ca, 2)),
      'rendimiento', round(g_mi + g_ma - greatest(0, g_ci + g_ca), 2));
  end if;
  -- Script 86: nuevos y ocasión. Comisión del vehículo (fórmula de siempre) + 8 % del margen de accesorios y mano de obra
  if modal in ('ocasion', 'nuevo_stock', 'nuevo_pedido') and coalesce((r ->> 'aplica')::boolean, false) then
    g_ma := round(coalesce((aj ->> 'acc_margen')::numeric, 0) + coalesce((aj ->> 'mo_cobrado')::numeric, 0) - coalesce((aj ->> 'mo_coste')::numeric, 0), 2);
    g_pa := coalesce((par ->> 'comision_accesorios')::numeric, 0.08);
    g_ci := coalesce((r ->> 'comision_total')::numeric, 0);
    g_ca := round(g_ma * g_pa, 2);
    r := r || jsonb_build_object('margen_vehiculo', r -> 'margen', 'comision_vehiculo', g_ci, 'margen_accesorios', g_ma,
      'porcentaje_accesorios', g_pa, 'comision_accesorios', g_ca,
      'margen', round((r ->> 'margen')::numeric + g_ma, 2), 'comision_total', greatest(0, round(g_ci + g_ca, 2)),
      'rendimiento', round((r ->> 'margen')::numeric + g_ma - greatest(0, g_ci + g_ca), 2));
  end if;
  if modal = 'nuevo_stock' and precio is not null then
    r := r || jsonb_build_object('simulacion_stock', public.ventas_nuevo_simular(veh, precio, least(trans, current_date)));
  end if;
  return r || jsonb_build_object('oportunidad', o.numero, 'responsable', o.responsable_email, 'vehiculo', veh,
    'vehiculo_candidato', o.vehiculo_bc_no is null, 'transmision', trans, 'fecha_compra', compra, 'pvp', pvp,
    'precio_real_origen', origen, 'incentivo_extra', 0, 'gastos_directos', o.gestion_gastos,
    'liquidacion_vehiculo', (select m.liquidacion from public.ventas_vehiculo_manual m where m.no = veh), 'parametros', par, 'rebu', rebu, 'ajustes', aj,
    'tramos_ocasion', (select jsonb_agg(jsonb_build_object('desde', t.dias_desde, 'hasta', t.dias_hasta, 'pct', t.porcentaje) order by t.dias_desde)
                         from public.ventas_comision_ocasion_tramo t));
end $$;
revoke execute on function public.ventas_comision_venta_calc(uuid, numeric, text) from public, anon;
