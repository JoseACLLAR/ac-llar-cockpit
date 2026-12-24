-- ======================================================================
-- CRM de ventas AC-LLAR · script SANDBOX 72 (= sección 58 de sql/ventas.sql)
-- SOLO SANDBOX, SQL Editor. 24/12/2026. Requiere los scripts anteriores (hasta 71).
-- ======================================================================
-- DETERMINACIÓN DEL PRECIO, TANDA 1: NUEVOS Y OCASIÓN (Jose 24/12/2026, respuestas al documento «Determinación del precio»).
--  · La línea del vehículo va siempre al PVP de BC. El descuento al cliente es una LÍNEA PROPIA del cálculo, en € y/o en %
--    (el % sobre el total antes de descuentos: vehículo + mano de obra taller + accesorios; después se restan los €).
--  · El precio de la oportunidad (importe_previsto) pasa a ser el TOTAL de la operación, IVA incluido.
--  · La comisión de nuevos y ocasión toma el precio del vehículo de la línea del cálculo y resta del margen el descuento
--    al cliente (sin IVA). Sigue sumando la mano de obra cobrada y el margen de los accesorios.
--  · Accesorio «Regalo»: precio 0; su coste resta margen.
--  · Hasta la factura se puede volver al cálculo; en Compromiso el total recalculado es también el precio pactado.
-- Solo toca objetos del CRM de ventas: dos columnas opcionales en su tabla de oportunidades, un tipo de línea más en su
-- tabla de líneas y funciones propias. Nada del compañero. Se puede repetir.
-- ======================================================================

-- ---------------------------------------------------------------- 1. Datos nuevos
alter table public.ventas_oportunidad add column if not exists dto_cliente_eur numeric(12,2);   -- descuento al cliente en €, IVA incl.
alter table public.ventas_oportunidad add column if not exists dto_cliente_pct numeric(7,4);    -- descuento al cliente en % (0,05 = 5 %)
alter table public.ventas_oferta_conf_linea drop constraint if exists ventas_oferta_conf_linea_tipo_check;
alter table public.ventas_oferta_conf_linea add constraint ventas_oferta_conf_linea_tipo_check
  check (tipo in ('vehiculo', 'mano_obra', 'accesorio', 'texto', 'iedmt', 'descuento'));

-- ---------------------------------------------------------------- 2. Línea del vehículo siempre al PVP
create or replace function public.ventas_oferta_vehiculo(p_op uuid, p_vehiculo text default null, p_precio_con_iva numeric default null,
                                                         p_horas numeric default null, p_coste_hora numeric default null)
 returns jsonb language plpgsql stable security definer set search_path to 'public'
as $$
declare
  o public.ventas_oportunidad; par jsonb := public.ventas_param(); iva_t numeric; veh text; d record; p record;
  modal text; rebu boolean; pvp_iva numeric; precio numeric; origen text; sin_iva numeric; aj jsonb;
  horas numeric; ch numeric; mo numeric; intereses numeric; pf numeric; pc numeric; soportado numeric; margen numeric;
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
  if modal is null or modal not in ('ocasion', 'nuevo_stock', 'nuevo_pedido') then
    return jsonb_build_object('aplica', false, 'vehiculo', veh, 'tipo', d.tipo,
      'motivo', 'De momento la oferta confeccionada es para nuevos y ocasión. Alquiler (con su IEDMT) y gestión de venta llegan en una parte posterior.');
  end if;
  iva_t := coalesce((par ->> 'iva')::numeric, 0.21);
  rebu := public.ventas_es_rebu(veh);
  pvp_iva := coalesce(p.precio_venta, d.precio_venta);
  if pvp_iva is not null and not rebu then pvp_iva := round(pvp_iva * (1 + iva_t), 2); end if;   -- REBU: el PVP ya es el precio final
  -- Script 72 (Jose 24/12/2026): la línea del vehículo va SIEMPRE al PVP de BC. El descuento al cliente es una línea propia
  -- y el precio de la oportunidad es el total de la operación (ya no es el precio del vehículo).
  if p_precio_con_iva is not null then precio := p_precio_con_iva; origen := 'escrito';
  elsif pvp_iva is not null then precio := pvp_iva; origen := 'pvp';
  else precio := coalesce(o.importe_final, o.importe_compromiso, o.importe_previsto); origen := 'oportunidad'; end if;
  sin_iva := case when precio is null then null when rebu then public.ventas_precio_sin_iva(veh, precio) else round(precio / (1 + iva_t), 2) end;
  aj := public.ventas_op_ajustes(p_op, veh);
  horas := coalesce(p_horas, o.mo_horas_vehiculo, 0);
  ch := coalesce(p_coste_hora, o.mo_coste_hora, (par ->> 'mo_coste_hora')::numeric, 20);
  mo := round(horas * ch, 2);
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

-- ---------------------------------------------------------------- 3. Accesorios con «Regalo»
create or replace function public.ventas_oferta_borrador_accesorios(p_conf uuid, p_lineas jsonb)
 returns jsonb language plpgsql security invoker set search_path to 'public'
as $$
declare c public.ventas_oferta_conf; x jsonb; i int := 0;
        v_mat numeric; v_hs numeric; v_pct numeric; v_tar numeric; v_ch numeric; v_cant numeric; v_pr numeric; v_co numeric; v_reg boolean;
begin
  select * into c from public.ventas_oferta_conf where id = p_conf;
  if not found then raise exception 'Borrador no encontrado'; end if;
  if c.estado <> 'borrador' then raise exception 'Ese borrador ya no se puede cambiar.'; end if;
  if not (((select public.mi_rol()) in ('admin','comercial') and public.ventas_puede_editar(c.oportunidad_id)) or (select public.ventas_es_gestor())) then
    raise exception 'No puedes cambiar este borrador.'; end if;
  if p_lineas is not null and jsonb_typeof(p_lineas) <> 'array' then raise exception 'Líneas del pack no válidas'; end if;
  delete from public.ventas_oferta_conf_linea where conf_id = p_conf and tipo = 'accesorio';
  for x in select value from jsonb_array_elements(coalesce(p_lineas, '[]'::jsonb)) loop
    i := i + 1;
    v_mat := nullif(x ->> 'coste', '')::numeric; v_hs := coalesce(nullif(x ->> 'horas', '')::numeric, 0);
    v_pct := nullif(x ->> 'pct', '')::numeric; v_tar := nullif(x ->> 'tarifa_hora', '')::numeric;
    v_ch := nullif(x ->> 'coste_hora', '')::numeric; v_cant := coalesce(nullif(x ->> 'cantidad', '')::numeric, 1);
    v_reg := coalesce((x ->> 'regalo')::boolean, false);   -- script 72: regalo = precio 0, su coste resta margen
    if v_reg then v_pct := coalesce(v_pct, 0); v_tar := coalesce(v_tar, 0); end if;
    if v_mat is null or v_mat < 0 or v_pct is null or v_pct < 0 or v_pct >= 1 or v_hs < 0
       or v_tar is null or v_tar < 0 or v_ch is null or v_ch < 0 or v_cant <= 0 then
      raise exception 'Línea % del pack sin datos válidos (coste, horas o %% de margen)', coalesce(nullif(x ->> 'bc_no', ''), i::text);
    end if;
    v_co := round(v_mat + v_hs * v_ch, 2);
    v_pr := case when v_reg then 0 else round(v_mat / (1 - v_pct) + v_hs * v_tar, 2) end;
    insert into public.ventas_oferta_conf_linea (conf_id, orden, tipo, bc_no, descripcion, cantidad, coste, horas, coste_hora,
                                                 coste_soportado, precio_con_iva, precio_sin_iva, margen, detalle)
    values (p_conf, 100 + i, 'accesorio', left(nullif(x ->> 'bc_no', ''), 30), left(x ->> 'descripcion', 250), v_cant, v_mat, v_hs, v_ch,
            v_co, round(v_pr * 1.21, 2), v_pr, v_pr - v_co,
            jsonb_build_object('pct', v_pct, 'tarifa_hora', v_tar, 'coste_hora', v_ch, 'iva', 0.21, 'margen_sobre', 'venta', 'regalo', v_reg));
  end loop;
  update public.ventas_oferta_conf o set
    total_con_iva = (select sum(l.precio_con_iva * l.cantidad) from public.ventas_oferta_conf_linea l where l.conf_id = o.id),
    total_sin_iva = (select sum(l.precio_sin_iva * l.cantidad) from public.ventas_oferta_conf_linea l where l.conf_id = o.id),
    margen = (select sum(l.margen * l.cantidad) from public.ventas_oferta_conf_linea l where l.conf_id = o.id)
   where o.id = p_conf;
  return jsonb_build_object('id', p_conf, 'lineas', i);
end $$;

-- ---------------------------------------------------------------- 4. Guardar y cerrar el cálculo
create or replace function public.ventas_precio_calculo_guardar(p_op uuid, p_conf uuid, p_vehiculo text, p_horas numeric,
                                                                p_coste_hora numeric, p_tarifa_hora numeric, p_cobra_mo boolean, p_notas text)
 returns jsonb language plpgsql security invoker set search_path to 'public'
as $$
declare o public.ventas_oportunidad; v_conf uuid := p_conf; l jsonb; n int; v_hs numeric; v_ch numeric; v_tar numeric; v_cobra boolean;
        v_mo numeric; v_pr numeric;
begin
  select * into o from public.ventas_oportunidad where id = p_op;
  if not found then raise exception 'Oportunidad no encontrada'; end if;
  if p_vehiculo is null then raise exception 'Falta el vehículo'; end if;
  -- Jose 24/12/2026: hasta la factura se puede volver al cálculo (también en Compromiso)
  if o.importe_final is not null then
    raise exception 'La oportunidad ya está facturada: el cálculo ya no se cambia.'; end if;
  v_cobra := coalesce(p_cobra_mo, true);
  v_tar := coalesce(p_tarifa_hora, (public.ventas_param() ->> 'mo_tarifa_hora')::numeric, 45);
  if coalesce(p_horas, 0) < 0 or coalesce(p_coste_hora, 0) < 0 or v_tar < 0 then raise exception 'Horas, coste hora o tarifa hora no válidos'; end if;
  if p_horas is distinct from o.mo_horas_vehiculo or p_coste_hora is distinct from o.mo_coste_hora
     or o.mo_cobra is distinct from v_cobra or o.mo_tarifa_hora is distinct from p_tarifa_hora then
    update public.ventas_oportunidad set mo_horas_vehiculo = p_horas, mo_coste_hora = p_coste_hora, mo_cobra = v_cobra, mo_tarifa_hora = p_tarifa_hora
     where id = p_op;
    get diagnostics n = row_count;
    if n = 0 then raise exception 'No puedes cambiar el cálculo de esta oportunidad.'; end if;
  end if;
  l := public.ventas_oferta_vehiculo(p_op, p_vehiculo, null, p_horas, p_coste_hora);   -- vehículo al PVP de BC
  if not coalesce((l ->> 'aplica')::boolean, false) then raise exception '%', l ->> 'motivo'; end if;
  if v_conf is null then
    select c.id into v_conf from public.ventas_oferta_conf c
     where c.oportunidad_id = p_op and c.estado = 'borrador' order by c.updated_at desc, c.created_at desc limit 1;
  end if;
  if v_conf is null then
    insert into public.ventas_oferta_conf (oportunidad_id, vehiculo_bc_no, notas) values (p_op, p_vehiculo, nullif(trim(p_notas), '')) returning id into v_conf;
  else
    update public.ventas_oferta_conf set vehiculo_bc_no = p_vehiculo, notas = nullif(trim(p_notas), '')
     where id = v_conf and oportunidad_id = p_op and estado = 'borrador';
    get diagnostics n = row_count;
    if n = 0 then raise exception 'Ese cálculo ya no se puede cambiar.'; end if;
  end if;
  v_hs := coalesce((l ->> 'horas')::numeric, 0); v_ch := coalesce((l ->> 'coste_hora')::numeric, 0); v_mo := coalesce((l ->> 'mo_coste')::numeric, 0);
  v_pr := case when v_cobra then v_tar else 0 end;
  -- Línea del vehículo (sin el coste de las horas, que va en «Mano de obra taller»)
  delete from public.ventas_oferta_conf_linea where conf_id = v_conf and tipo in ('vehiculo', 'mano_obra');
  insert into public.ventas_oferta_conf_linea (conf_id, orden, tipo, bc_no, descripcion, cantidad, coste, promo_fabricante, intereses, horas,
                                               coste_hora, coste_soportado, pvp_con_iva, precio_con_iva, precio_sin_iva, margen, detalle)
  values (v_conf, 0, 'vehiculo', p_vehiculo, l ->> 'descripcion', 1, (l ->> 'coste_unitario')::numeric, (l ->> 'promo_fabricante')::numeric,
          (l ->> 'intereses')::numeric, null, null, (l ->> 'coste_soportado')::numeric - v_mo,
          (l ->> 'pvp_con_iva')::numeric, (l ->> 'precio_con_iva')::numeric, (l ->> 'precio_sin_iva')::numeric, (l ->> 'margen')::numeric + v_mo,
          l || jsonb_build_object('mo_en_linea_propia', true));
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
  return jsonb_build_object('id', v_conf, 'linea', l);
end $$;
revoke execute on function public.ventas_precio_calculo_guardar(uuid, uuid, text, numeric, numeric, numeric, boolean, text) from public, anon;
grant execute on function public.ventas_precio_calculo_guardar(uuid, uuid, text, numeric, numeric, numeric, boolean, text) to authenticated;

-- Descuento al cliente y cierre del cálculo: se llama la última (después del pack y los textos). El % va sobre el total antes
-- de descuentos (vehículo + mano de obra + accesorios) y después se restan los €. El total pasa a ser el precio de la oportunidad.
create or replace function public.ventas_precio_calculo_cerrar(p_conf uuid, p_dto_eur numeric, p_dto_pct numeric)
 returns jsonb language plpgsql security invoker set search_path to 'public'
as $$
declare c public.ventas_oferta_conf; base numeric; d_pct numeric; dto numeric; n int; tot numeric;
begin
  select * into c from public.ventas_oferta_conf where id = p_conf;
  if not found then raise exception 'Cálculo no encontrado'; end if;
  if c.estado <> 'borrador' then raise exception 'Ese cálculo ya no se puede cambiar.'; end if;
  if coalesce(p_dto_eur, 0) < 0 or coalesce(p_dto_pct, 0) < 0 or coalesce(p_dto_pct, 0) >= 1 then raise exception 'Descuento no válido'; end if;
  select coalesce(sum(x.precio_con_iva * x.cantidad), 0) into base from public.ventas_oferta_conf_linea x
   where x.conf_id = p_conf and x.tipo in ('vehiculo', 'mano_obra', 'accesorio');
  d_pct := round(base * coalesce(p_dto_pct, 0), 2);
  dto := d_pct + coalesce(p_dto_eur, 0);
  if dto > base then raise exception 'El descuento (%) es mayor que el total (%)', dto, base; end if;
  delete from public.ventas_oferta_conf_linea where conf_id = p_conf and tipo = 'descuento';
  if dto > 0 then
    insert into public.ventas_oferta_conf_linea (conf_id, orden, tipo, bc_no, descripcion, cantidad, coste, coste_soportado,
                                                 precio_con_iva, precio_sin_iva, margen, detalle)
    values (p_conf, 900, 'descuento', null, 'Descuento al cliente', 1, 0, 0, -dto, -round(dto / 1.21, 2), -round(dto / 1.21, 2),
            jsonb_build_object('eur', p_dto_eur, 'pct', p_dto_pct, 'base_con_iva', base, 'dto_pct_eur', d_pct, 'iva', 0.21));
  end if;
  update public.ventas_oferta_conf o set
    total_con_iva = (select sum(l.precio_con_iva * l.cantidad) from public.ventas_oferta_conf_linea l where l.conf_id = o.id and l.tipo <> 'texto'),
    total_sin_iva = (select sum(l.precio_sin_iva * l.cantidad) from public.ventas_oferta_conf_linea l where l.conf_id = o.id and l.tipo <> 'texto'),
    margen = (select sum(l.margen * l.cantidad) from public.ventas_oferta_conf_linea l where l.conf_id = o.id and l.tipo <> 'texto')
   where o.id = p_conf returning total_con_iva into tot;
  -- Precio de la oportunidad = total de la operación, IVA incluido (Jose 24/12/2026)
  -- En Compromiso el total recalculado pasa también a ser el precio pactado (hasta la factura se puede volver al cálculo)
  update public.ventas_oportunidad set importe_previsto = tot, precio_vehiculo_bc_no = c.vehiculo_bc_no,
         importe_compromiso = case when importe_compromiso is not null then tot end,
         dto_cliente_eur = nullif(p_dto_eur, 0), dto_cliente_pct = nullif(p_dto_pct, 0)
   where id = c.oportunidad_id and importe_final is null;
  get diagnostics n = row_count;
  if n = 0 then raise exception 'No puedes cambiar el precio de esta oportunidad (o ya está facturada).'; end if;
  return jsonb_build_object('id', p_conf, 'base_con_iva', base, 'descuento', dto, 'total_con_iva', tot);
end $$;
revoke execute on function public.ventas_precio_calculo_cerrar(uuid, numeric, numeric) from public, anon;
grant execute on function public.ventas_precio_calculo_cerrar(uuid, numeric, numeric) to authenticated;

-- ---------------------------------------------------------------- 5. Ajustes (+ descuento y precio del vehículo del cálculo)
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
    'dto_sin_iva', coalesce((select -sum(x.precio_sin_iva * x.cantidad) from public.ventas_oferta_conf_linea x
                             where x.tipo = 'descuento' and x.conf_id = (select c.id from public.ventas_oferta_conf c
                               where c.oportunidad_id = o.id and c.estado = 'borrador' order by c.updated_at desc, c.created_at desc limit 1)), 0),
    'dto_con_iva', coalesce((select -sum(x.precio_con_iva * x.cantidad) from public.ventas_oferta_conf_linea x
                             where x.tipo = 'descuento' and x.conf_id = (select c.id from public.ventas_oferta_conf c
                               where c.oportunidad_id = o.id and c.estado = 'borrador' order by c.updated_at desc, c.created_at desc limit 1)), 0),
    'precio_vehiculo_calculo', (select x.precio_sin_iva from public.ventas_oferta_conf_linea x
                             where x.tipo = 'vehiculo' and x.conf_id = (select c.id from public.ventas_oferta_conf c
                               where c.oportunidad_id = o.id and c.estado = 'borrador' order by c.updated_at desc, c.created_at desc limit 1) limit 1),
    'promo_fabricante', coalesce((select sum(x.importe_fabricante) from public.ventas_oportunidad_promocion x where x.oportunidad_id = o.id), 0),
    'promo_cliente', coalesce((select sum(x.importe_cliente) from public.ventas_oportunidad_promocion x where x.oportunidad_id = o.id), 0),
    'promociones', coalesce((select jsonb_agg(jsonb_build_object('id', x.promocion_id, 'nombre', x.nombre, 'fabricante', x.importe_fabricante, 'cliente', x.importe_cliente) order by x.nombre)
                               from public.ventas_oportunidad_promocion x where x.oportunidad_id = o.id), '[]'::jsonb))
  from public.ventas_oportunidad o where o.id = p_op
$$;
revoke execute on function public.ventas_op_ajustes(uuid, text) from public, anon;
grant execute on function public.ventas_op_ajustes(uuid, text) to authenticated;

-- ---------------------------------------------------------------- 6. Comisión de nuevos y ocasión con el descuento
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
