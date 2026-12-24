-- ======================================================================
-- CRM de ventas AC-LLAR · script SANDBOX 73 (= sección 59 de sql/ventas.sql)
-- SOLO SANDBOX, SQL Editor. 24/12/2026. Requiere los scripts anteriores (hasta 72).
-- ======================================================================
-- DETERMINACIÓN DEL PRECIO, TANDA 2: ALQUILER EN EL MISMO CUADRO (Jose 24/12/2026, documento «Determinación del precio»).
--  · Precio de partida = el precio del mes elegido en el cuadro de alquiler con «Usar» o «Traer precio» (IVA incl., ya lleva
--    el IEDMT). Encima, como en nuevos: mano de obra taller, accesorios y pack, y descuento al cliente en % y/o €.
--  · Sin margen del vehículo (coste y precio no son del mismo momento). Se ven el precio objetivo y el precio determinado.
--  · Comisión de alquiler: A y B como hasta ahora, sobre el neto del vehículo (sin el descuento).
--    Resultado de las líneas = margen de accesorios + margen de la mano de obra − descuento al cliente (sin IVA).
--    Exceso = (neto real − neto objetivo) + resultado de las líneas.  C = 8 % del exceso, también si es NEGATIVO:
--    entonces resta de A + B (Jose: «Si es negativo C resta del margen A y B»). A + B + C nunca baja de 0.
--  · Al elegir otro mes con «Usar», el cálculo guardado se rehace solo con ese precio (accesorios y descuento se mantienen).
--  · Tanda 3: el carrusel abierto desde una oportunidad calcula la comisión de cada mes con la misma fórmula que la ficha
--    (si se factura ese mes, sin accesorios ni descuentos). Antes daba A + incentivo del mes sin coeficiente ni C.
-- Solo funciones propias del CRM de ventas (nuevas versiones y una nueva). Nada del compañero. Se puede repetir.
-- ======================================================================

-- ---------------------------------------------------------------- 1. Línea del vehículo: también alquiler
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
    trans := coalesce(o.fecha_real_factura, o.fecha_prevista_factura, current_date);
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

-- ---------------------------------------------------------------- 2. «Usar» un mes del cuadro de alquiler
-- Guarda el mes elegido en la oportunidad y, si ya hay cálculo, lo rehace con ese precio (mano de obra, accesorios y
-- descuento se mantienen) para que el precio de la oportunidad siga siendo el total de la operación.
create or replace function public.ventas_precio_alquiler_usar(p_op uuid, p_vehiculo text, p_detalle jsonb, p_tipo_comprador text)
 returns jsonb language plpgsql security invoker set search_path to 'public'
as $$
declare o public.ventas_oportunidad; c public.ventas_oferta_conf; n int; tot numeric; precio numeric;
begin
  select * into o from public.ventas_oportunidad where id = p_op;
  if not found then raise exception 'Oportunidad no encontrada'; end if;
  if o.importe_final is not null then raise exception 'La oportunidad ya está facturada: el precio ya no se cambia.'; end if;
  if p_vehiculo is null or p_detalle is null or (p_detalle ->> 'total') is null then raise exception 'Falta el precio del mes'; end if;
  precio := round((p_detalle ->> 'total')::numeric, 2);
  select * into c from public.ventas_oferta_conf where oportunidad_id = p_op and estado = 'borrador'
   order by updated_at desc, created_at desc limit 1;
  update public.ventas_oportunidad set
         precio_detalle = p_detalle, precio_vehiculo_bc_no = p_vehiculo,
         tipo_comprador = case when p_tipo_comprador = 'exento' then 'exento' when p_tipo_comprador = 'particular' then null else tipo_comprador end,
         iedmt_liberty = coalesce(round((p_detalle ->> 'iedmt_efectivo')::numeric, 2), iedmt_liberty),
         iedmt_mes = coalesce((p_detalle ->> 'mes')::date, iedmt_mes),
         importe_previsto = case when c.id is null then precio else importe_previsto end,
         importe_compromiso = case when c.id is null and importe_compromiso is not null then precio else importe_compromiso end
   where id = p_op;
  get diagnostics n = row_count;
  if n = 0 then raise exception 'No puedes cambiar el precio de esta oportunidad.'; end if;
  if c.id is null then return jsonb_build_object('total_con_iva', precio, 'calculo', false); end if;
  perform public.ventas_precio_calculo_guardar(p_op, c.id, p_vehiculo, o.mo_horas_vehiculo, o.mo_coste_hora, o.mo_tarifa_hora, o.mo_cobra, c.notas);
  tot := (public.ventas_precio_calculo_cerrar(c.id, o.dto_cliente_eur, o.dto_cliente_pct) ->> 'total_con_iva')::numeric;
  return jsonb_build_object('total_con_iva', tot, 'calculo', true);
end $$;
revoke execute on function public.ventas_precio_alquiler_usar(uuid, text, jsonb, text) from public, anon;
grant execute on function public.ventas_precio_alquiler_usar(uuid, text, jsonb, text) to authenticated;

-- ---------------------------------------------------------------- 3. Comisión de alquiler con la C nueva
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
  trans := coalesce(o.fecha_real_factura, o.fecha_prevista_factura, current_date);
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

-- ---------------------------------------------------------------- 4. Carrusel con la misma comisión que la ficha (tanda 3)
-- Abierto desde una oportunidad, cada mes del cuadro muestra la comisión que daría la ficha si se factura ese mes al precio
-- del cuadro: tipo de comprador y exención de la oportunidad, precio objetivo fijado (si lo hay), B × coeficiente, C,
-- incentivo extraordinario y liquidación especial. Sin accesorios ni descuentos (esos se ven en el cálculo).
-- Mismos permisos que la comisión de la ficha. El cuadro sin oportunidad (Stock) no cambia.
create or replace function public.ventas_cuadro_alquiler_op(p_no text, p_op uuid)
 returns jsonb language plpgsql stable security definer set search_path to 'public'
as $$
declare
  cu jsonb := public.ventas_cuadro_alquiler(p_no); o public.ventas_oportunidad; par jsonb := public.ventas_param();
  v jsonb; ve boolean; m jsonb; r jsonb; t text; tc text; trans date; obj numeric; real_ jsonb; objc jsonb; abc jsonb;
  nr numeric; no_ numeric; c numeric; esp numeric; tot numeric; meses jsonb := '[]'::jsonb; mm jsonb;
begin
  if not coalesce((cu ->> 'ok')::boolean, false) then return cu; end if;
  select * into o from public.ventas_oportunidad where id = p_op;
  if not found then return cu; end if;
  ve := auth.uid() is not null and public.ventas_comisiones_visibles()
        and (coalesce((select public.mi_rol()) = 'admin', false) or coalesce(public.ventas_fija_objetivos(), false)
             or ((lower(o.responsable_email) = public.ventas_email() or public.ventas_es_corresponsable(p_op)) and (select public.mi_rol()) = 'comercial'));
  v := cu -> 'vehiculo';
  for m in select value from jsonb_array_elements(cu -> 'meses') loop
    mm := m;
    foreach t in array array['particular', 'exento'] loop
      r := m -> t;
      if not ve or (r ->> 'precio_sin_iva') is null then
        mm := jsonb_set(mm, array[t, 'comision'], 'null'::jsonb);
        continue;
      end if;
      tc := case when t = 'particular' then 'particular' else public.ventas_op_tipo_calculo('exento', o.exencion_confirmada) end;
      -- Fecha de la factura dentro de ese mes: la prevista si cae en él; el mes actual, hoy; si no, el último día del mes
      trans := case when o.fecha_prevista_factura is not null and date_trunc('month', o.fecha_prevista_factura) = date_trunc('month', (r ->> 'mes')::date)
                      then o.fecha_prevista_factura
                    when date_trunc('month', current_date) = date_trunc('month', (r ->> 'mes')::date) then current_date
                    else coalesce((r ->> 'transmision')::date, ((date_trunc('month', (r ->> 'mes')::date) + interval '1 month')::date - 1)) end;
      obj := coalesce(o.precio_objetivo, (public.ventas_alq_calculo(v, par, trans, tc) ->> 'precio_sin_iva')::numeric);
      real_ := public.ventas_alq_calculo(v, par, trans, tc, (r ->> 'precio_sin_iva')::numeric, trans);
      objc := public.ventas_alq_calculo(v, par, trans, tc, obj, trans);
      nr := (real_ ->> 'neto')::numeric; no_ := (objc ->> 'neto')::numeric;
      abc := public.ventas_comision_alq_abc(par, case when tc = 'particular' then 'particular' else 'exento' end, (real_ ->> 'n')::int, nr, no_);
      c := case when no_ > 0 then (nr - no_) * (par ->> 'comision_mejora')::numeric else 0 end;
      select e.importe into esp from public.ventas_comision_especial e
       where e.vehiculo_bc_no = p_no and e.importe is not null and e.desde <= trans and (e.hasta is null or e.hasta >= trans)
       order by e.desde desc, e.id desc limit 1;
      tot := round(greatest(0, (abc ->> 'a')::numeric + (abc ->> 'b')::numeric + c) + coalesce(o.incentivo_extra, 0) + coalesce(esp, 0), 2);
      mm := jsonb_set(mm, array[t, 'comision'], to_jsonb(tot));
    end loop;
    meses := meses || jsonb_build_array(mm);
  end loop;
  return cu || jsonb_build_object('meses', meses, 'comision_ficha', true, 'tipo_op', public.ventas_op_tipo_calculo(o.tipo_comprador, o.exencion_confirmada));
end $$;
revoke execute on function public.ventas_cuadro_alquiler_op(text, uuid) from public, anon;
grant execute on function public.ventas_cuadro_alquiler_op(text, uuid) to authenticated;
