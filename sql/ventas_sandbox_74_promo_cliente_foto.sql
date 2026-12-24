-- ======================================================================
-- CRM de ventas AC-LLAR · script SANDBOX 74 (= sección 60 de sql/ventas.sql)
-- SOLO SANDBOX, SQL Editor. 24/12/2026. Requiere los scripts anteriores (hasta 73).
-- ======================================================================
-- DETERMINACIÓN DEL PRECIO, REVISIÓN DE JOSE (24/12/2026 16:51):
--  · La parte de cada promoción del fabricante que se repercute al cliente (p. ej. 90 %) se aplica sola en el cálculo, como
--    línea de descuento propia «Promoción X (parte del cliente)», y se ve cómo baja el precio final y el margen (y la comisión).
--    Orden: primero los descuentos del proveedor (promociones), después los del cliente (% sobre el total ya restada la
--    promoción, y luego €). Ya no hay que meter a mano la parte del cliente en el descuento.
--  · Al cambiar de vehículo el cálculo NO empieza de cero: al guardar cambia la línea del vehículo (precio de BC del nuevo)
--    y se mantienen accesorios, mano de obra y descuentos (ventas_precio_calculo_guardar ya lo hace así, script 72).
--  · «Pasar a oferta»: foto fija del cálculo guardado. Crea la oferta (pestaña Ofertas, estado «presentada») y una copia
--    del cálculo con todas sus líneas (estado «enviada»), que ya no cambia. El cálculo sigue abierto para otra oferta.
-- Solo funciones propias del CRM de ventas (una nueva versión y una nueva). Nada del compañero. Se puede repetir.
-- ======================================================================

-- ---------------------------------------------------------------- 1. Cierre del cálculo con la parte del cliente de las promociones
create or replace function public.ventas_precio_calculo_cerrar(p_conf uuid, p_dto_eur numeric, p_dto_pct numeric)
 returns jsonb language plpgsql security invoker set search_path to 'public'
as $$
declare c public.ventas_oferta_conf; base numeric; d_pct numeric; dto numeric; n int; tot numeric; promo numeric := 0; x record; i int := 0;
        iva_t numeric := coalesce((public.ventas_param() ->> 'iva')::numeric, 0.21);
begin
  select * into c from public.ventas_oferta_conf where id = p_conf;
  if not found then raise exception 'Cálculo no encontrado'; end if;
  if c.estado <> 'borrador' then raise exception 'Ese cálculo ya no se puede cambiar.'; end if;
  if coalesce(p_dto_eur, 0) < 0 or coalesce(p_dto_pct, 0) < 0 or coalesce(p_dto_pct, 0) >= 1 then raise exception 'Descuento no válido'; end if;
  select coalesce(sum(l.precio_con_iva * l.cantidad), 0) into base from public.ventas_oferta_conf_linea l
   where l.conf_id = p_conf and l.tipo in ('vehiculo', 'mano_obra', 'accesorio');
  delete from public.ventas_oferta_conf_linea where conf_id = p_conf and tipo = 'descuento';
  -- 1º descuentos del proveedor: parte del cliente de cada promoción del fabricante (script 74)
  for x in select p.promocion_id, p.nombre, p.importe_cliente, p.repercusion from public.ventas_oportunidad_promocion p
            where p.oportunidad_id = c.oportunidad_id and coalesce(p.importe_cliente, 0) > 0 order by p.nombre loop
    i := i + 1;
    promo := promo + round(x.importe_cliente * (1 + iva_t), 2);
    insert into public.ventas_oferta_conf_linea (conf_id, orden, tipo, bc_no, descripcion, cantidad, coste, coste_soportado,
                                                 precio_con_iva, precio_sin_iva, margen, detalle)
    values (p_conf, 880 + i, 'descuento', null, 'Promoción ' || x.nombre || ' (parte del cliente)', 1, 0, 0,
            -round(x.importe_cliente * (1 + iva_t), 2), -round(x.importe_cliente, 2), -round(x.importe_cliente, 2),
            jsonb_build_object('promocion', x.promocion_id, 'repercusion', x.repercusion, 'iva', iva_t));
  end loop;
  -- 2º descuentos al cliente (Jose 24/12/2026): el % sobre el total ya restada la promoción y después los €
  d_pct := round((base - promo) * coalesce(p_dto_pct, 0), 2);
  dto := d_pct + coalesce(p_dto_eur, 0);
  if dto + promo > base then raise exception 'Los descuentos (%) son mayores que el total (%)', dto + promo, base; end if;
  if dto > 0 then
    insert into public.ventas_oferta_conf_linea (conf_id, orden, tipo, bc_no, descripcion, cantidad, coste, coste_soportado,
                                                 precio_con_iva, precio_sin_iva, margen, detalle)
    values (p_conf, 900, 'descuento', null, 'Descuento al cliente', 1, 0, 0, -dto, -round(dto / (1 + iva_t), 2), -round(dto / (1 + iva_t), 2),
            jsonb_build_object('eur', p_dto_eur, 'pct', p_dto_pct, 'base_con_iva', base, 'base_pct', base - promo, 'dto_pct_eur', d_pct, 'iva', iva_t));
  end if;
  update public.ventas_oferta_conf o set
    total_con_iva = (select sum(l.precio_con_iva * l.cantidad) from public.ventas_oferta_conf_linea l where l.conf_id = o.id and l.tipo <> 'texto'),
    total_sin_iva = (select sum(l.precio_sin_iva * l.cantidad) from public.ventas_oferta_conf_linea l where l.conf_id = o.id and l.tipo <> 'texto'),
    margen = (select sum(l.margen * l.cantidad) from public.ventas_oferta_conf_linea l where l.conf_id = o.id and l.tipo <> 'texto')
   where o.id = p_conf returning total_con_iva into tot;
  update public.ventas_oportunidad set importe_previsto = tot, precio_vehiculo_bc_no = c.vehiculo_bc_no,
         importe_compromiso = case when importe_compromiso is not null then tot end,
         dto_cliente_eur = nullif(p_dto_eur, 0), dto_cliente_pct = nullif(p_dto_pct, 0)
   where id = c.oportunidad_id and importe_final is null;
  get diagnostics n = row_count;
  if n = 0 then raise exception 'No puedes cambiar el precio de esta oportunidad (o ya está facturada).'; end if;
  return jsonb_build_object('id', p_conf, 'base_con_iva', base, 'promociones_cliente', promo, 'descuento', dto, 'total_con_iva', tot);
end $$;
revoke execute on function public.ventas_precio_calculo_cerrar(uuid, numeric, numeric) from public, anon;
grant execute on function public.ventas_precio_calculo_cerrar(uuid, numeric, numeric) to authenticated;

-- ---------------------------------------------------------------- 2. «Pasar a oferta»: foto fija del cálculo
create or replace function public.ventas_precio_a_oferta(p_conf uuid)
 returns jsonb language plpgsql security invoker set search_path to 'public'
as $$
declare c public.ventas_oferta_conf; p record; v_of uuid; v_foto uuid; nl int;
begin
  select * into c from public.ventas_oferta_conf where id = p_conf;
  if not found then raise exception 'Cálculo no encontrado'; end if;
  if c.estado <> 'borrador' then raise exception 'Solo se pasa a oferta el cálculo abierto.'; end if;
  if c.total_con_iva is null then raise exception 'Guarda antes el cálculo.'; end if;
  select x.marca, x.modelo into p from public.ventas_producto x where x.no = c.vehiculo_bc_no;
  insert into public.ventas_oferta (oportunidad_id, fecha, marca, modelo, vehiculo_bc_no, importe, condiciones, estado)
  values (c.oportunidad_id, current_date, coalesce(nullif(trim(p.marca), ''), '-'), coalesce(nullif(trim(p.modelo), ''), '-'),
          c.vehiculo_bc_no, c.total_con_iva, c.notas, 'presentada')
  returning id into v_of;
  insert into public.ventas_oferta_conf (oportunidad_id, vehiculo_bc_no, estado, notas, total_con_iva, total_sin_iva, margen, oferta_id)
  values (c.oportunidad_id, c.vehiculo_bc_no, 'borrador', c.notas, c.total_con_iva, c.total_sin_iva, c.margen, v_of)
  returning id into v_foto;   -- se crea abierta para copiar las líneas y se cierra («enviada») al final
  insert into public.ventas_oferta_conf_linea (conf_id, orden, tipo, bc_no, descripcion, cantidad, coste, promo_fabricante, intereses, horas,
                                               coste_hora, coste_soportado, pvp_con_iva, precio_con_iva, precio_sin_iva, margen, detalle)
  select v_foto, l.orden, l.tipo, l.bc_no, l.descripcion, l.cantidad, l.coste, l.promo_fabricante, l.intereses, l.horas,
         l.coste_hora, l.coste_soportado, l.pvp_con_iva, l.precio_con_iva, l.precio_sin_iva, l.margen, l.detalle
    from public.ventas_oferta_conf_linea l where l.conf_id = p_conf;
  get diagnostics nl = row_count;
  update public.ventas_oferta_conf set estado = 'enviada' where id = v_foto;
  update public.ventas_oferta_conf set updated_at = now() where id = p_conf;   -- el cálculo abierto sigue siendo el más reciente
  return jsonb_build_object('oferta', v_of, 'foto', v_foto, 'lineas', nl, 'total_con_iva', c.total_con_iva);
end $$;
revoke execute on function public.ventas_precio_a_oferta(uuid) from public, anon;
grant execute on function public.ventas_precio_a_oferta(uuid) to authenticated;
