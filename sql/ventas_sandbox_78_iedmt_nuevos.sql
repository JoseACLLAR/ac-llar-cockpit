-- ======================================================================
-- CRM de ventas AC-LLAR · script SANDBOX 78 (= sección 64 de sql/ventas.sql)
-- SOLO SANDBOX, SQL Editor. 24/12/2026. Requiere los scripts anteriores (hasta 77).
-- ======================================================================
-- IEDMT EN LA DETERMINACIÓN DEL PRECIO DE LAS AUTOCARAVANAS NUEVAS (Jose 24/12/2026):
--  · Base: total sin IVA tras accesorios y descuentos. Tipo: el de la comunidad autónoma del cliente (tabla
--    ventas_iedmt_ccaa, tramo de más emisiones). Reducción de autocaravana 30 % (parámetro iedmt_reduccion) y, con
--    familia numerosa, otro 50 % (AEAT: juntas se computa el 20 % de la base). Exento: 0.
--  · Línea propia al final, sin IVA. No entra en totales, margen, comisión ni precio de la oportunidad.
--  · Dos columnas nuevas en ventas_oportunidad (propia del CRM de ventas): iedmt_ccaa e iedmt_situacion.
-- Solo objetos del CRM de ventas. Nada del compañero. Se puede repetir.
-- ======================================================================

alter table public.ventas_oportunidad add column if not exists iedmt_ccaa text;        -- vacío = Comunitat Valenciana
alter table public.ventas_oportunidad add column if not exists iedmt_situacion text;   -- normal / familia_numerosa / exento
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'ventas_oportunidad_iedmt_sit_check') then
    alter table public.ventas_oportunidad add constraint ventas_oportunidad_iedmt_sit_check
      check (iedmt_situacion is null or iedmt_situacion in ('normal', 'familia_numerosa', 'exento'));
  end if;
end $$;

create or replace function public.ventas_precio_calculo_cerrar(p_conf uuid, p_dto_eur numeric, p_dto_pct numeric)
 returns jsonb language plpgsql security invoker set search_path to 'public'
as $$
declare c public.ventas_oferta_conf; op public.ventas_oportunidad; vd jsonb; t numeric; red numeric; bi numeric; imp numeric; sin_t numeric; base numeric; d_pct numeric; dto numeric; n int; tot numeric; promo numeric := 0; x record; i int := 0;
        iva_t numeric := coalesce((public.ventas_param() ->> 'iva')::numeric, 0.21);
begin
  select * into c from public.ventas_oferta_conf where id = p_conf;
  if not found then raise exception 'Cálculo no encontrado'; end if;
  if c.estado <> 'borrador' then raise exception 'Ese cálculo ya no se puede cambiar.'; end if;
  if coalesce(p_dto_eur, 0) < 0 or coalesce(p_dto_pct, 0) < 0 or coalesce(p_dto_pct, 0) >= 1 then raise exception 'Descuento no válido'; end if;
  select coalesce(sum(l.precio_con_iva * l.cantidad), 0) into base from public.ventas_oferta_conf_linea l
   where l.conf_id = p_conf and l.tipo in ('vehiculo', 'mano_obra', 'accesorio');
  delete from public.ventas_oferta_conf_linea where conf_id = p_conf and tipo in ('descuento', 'iedmt');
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
  -- 3º IEDMT de las autocaravanas NUEVAS (script 78, Jose 24/12/2026): sobre el total sin IVA ya con accesorios y
  -- descuentos; tipo de la comunidad autónoma del cliente al máximo de emisiones (tramo 4); reducción de autocaravana
  -- (30 %) y, si es familia numerosa, otro 50 % (juntas: se computa el 20 % de la base); exento = 0. Va SIN IVA al final:
  -- no es margen ni comisión, es un suplido que AC-LLAR liquida a Hacienda en nombre del cliente.
  select * into op from public.ventas_oportunidad where id = c.oportunidad_id;
  select l.detalle into vd from public.ventas_oferta_conf_linea l where l.conf_id = p_conf and l.tipo = 'vehiculo' limit 1;
  if coalesce(vd ->> 'modalidad', '') in ('nuevo_stock', 'nuevo_pedido') then
    select coalesce(sum(l.precio_sin_iva * l.cantidad), 0) into sin_t from public.ventas_oferta_conf_linea l
     where l.conf_id = p_conf and l.tipo not in ('texto', 'iedmt');
    select ic.tramo4 into t from public.ventas_iedmt_ccaa ic where ic.ccaa = coalesce(op.iedmt_ccaa, 'Comunitat Valenciana');
    t := coalesce(t, (public.ventas_param() ->> 'iedmt_tipo')::numeric, 0.16);
    red := coalesce((public.ventas_param() ->> 'iedmt_reduccion')::numeric, 0.30)
           + case when op.iedmt_situacion = 'familia_numerosa' then 0.50 else 0 end;
    bi := round(sin_t * greatest(0, 1 - red), 2);
    imp := case when op.iedmt_situacion = 'exento' then 0 else round(bi * t, 2) end;
    insert into public.ventas_oferta_conf_linea (conf_id, orden, tipo, bc_no, descripcion, cantidad, coste, coste_soportado,
                                                 precio_con_iva, precio_sin_iva, margen, detalle)
    values (p_conf, 950, 'iedmt', null, 'Impuesto de matriculación (IEDMT)', 1, 0, 0, imp, imp, 0,
            jsonb_build_object('base', sin_t, 'reduccion', red, 'base_imponible', bi, 'tipo', t,
                               'ccaa', coalesce(op.iedmt_ccaa, 'Comunitat Valenciana'), 'situacion', coalesce(op.iedmt_situacion, 'normal'), 'sin_iva', true));
  end if;
  -- Totales y precio de la oportunidad SIN el IEDMT (no es venta ni margen)
  update public.ventas_oferta_conf o set
    total_con_iva = (select sum(l.precio_con_iva * l.cantidad) from public.ventas_oferta_conf_linea l where l.conf_id = o.id and l.tipo not in ('texto', 'iedmt')),
    total_sin_iva = (select sum(l.precio_sin_iva * l.cantidad) from public.ventas_oferta_conf_linea l where l.conf_id = o.id and l.tipo not in ('texto', 'iedmt')),
    margen = (select sum(l.margen * l.cantidad) from public.ventas_oferta_conf_linea l where l.conf_id = o.id and l.tipo not in ('texto', 'iedmt'))
   where o.id = p_conf returning total_con_iva into tot;
  update public.ventas_oportunidad set importe_previsto = tot, precio_vehiculo_bc_no = c.vehiculo_bc_no,
         importe_compromiso = case when importe_compromiso is not null then tot end,
         dto_cliente_eur = nullif(p_dto_eur, 0), dto_cliente_pct = nullif(p_dto_pct, 0)
   where id = c.oportunidad_id and importe_final is null;
  get diagnostics n = row_count;
  if n = 0 then raise exception 'No puedes cambiar el precio de esta oportunidad (o ya está facturada).'; end if;
  return jsonb_build_object('id', p_conf, 'base_con_iva', base, 'promociones_cliente', promo, 'descuento', dto, 'total_con_iva', tot, 'iedmt', imp);
end $$;
revoke execute on function public.ventas_precio_calculo_cerrar(uuid, numeric, numeric) from public, anon;
grant execute on function public.ventas_precio_calculo_cerrar(uuid, numeric, numeric) to authenticated;
