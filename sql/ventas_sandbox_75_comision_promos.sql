-- ======================================================================
-- CRM de ventas AC-LLAR · script SANDBOX 75 (= sección 61 de sql/ventas.sql)
-- SOLO SANDBOX, SQL Editor. 24/12/2026. Requiere los scripts anteriores (hasta 74).
-- ======================================================================
-- Fallo visto por Jose (24/12/2026): al quitar una promoción del proveedor (p. ej. en un vehículo de ocasión), la comisión
-- seguía restando su parte del cliente, porque la tomaba de las líneas del cálculo guardado. Ahora la toma de las
-- promociones marcadas en ese momento. Solo cambia una función propia del CRM de ventas (ventas_op_ajustes).
-- Nada del compañero. Se puede repetir.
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

