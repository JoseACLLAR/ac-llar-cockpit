-- ======================================================================
-- CRM de ventas AC-LLAR · script SANDBOX 63 (= sección 49 de sql/ventas.sql)
-- SOLO SANDBOX, SQL Editor. 22/12/2026. Requiere los scripts anteriores (hasta 62).
-- ======================================================================
-- PROMOCIONES SOLO PARA UN TIPO DE CLIENTE (Jose 22/12/2026): «Alquiladores» solo se puede aplicar si la ficha del
-- cliente es de tipo «Alquilador» (ventas_ficha.tipo_cliente), y a un alquilador le sale ya marcada.
--   · Columna nueva ventas_promocion.tipo_cliente: vacío = cualquier cliente; 'alquilador' (o 'empresa', 'particular').
--   · La promoción «Alquiladores» queda con tipo_cliente = 'alquilador' (solo si aún no tiene valor; dato nuestro).
--   · El trigger de ventas_oportunidad_promocion lo comprueba.
-- Todo nuestro (prefijo ventas_). No toca tablas ajenas. Se puede repetir.
-- ======================================================================
alter table public.ventas_promocion add column if not exists tipo_cliente text;
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'ventas_promocion_tipo_cliente_check') then
    alter table public.ventas_promocion add constraint ventas_promocion_tipo_cliente_check check (tipo_cliente in ('particular', 'empresa', 'alquilador'));
  end if;
end $$;
update public.ventas_promocion set tipo_cliente = 'alquilador' where lower(nombre) like 'alquilador%' and tipo_cliente is null;

create or replace function public.ventas_op_promo_antes()
 returns trigger language plpgsql security definer set search_path to 'public'
as $$
declare p public.ventas_promocion; veh text; base numeric;
begin
  select * into p from public.ventas_promocion where id = new.promocion_id;
  if not found then raise exception 'Promoción no encontrada'; end if;
  if not p.activa then raise exception 'La promoción % no está activa', p.nombre; end if;
  if p.valor is null then raise exception 'La promoción % aún no tiene cifra (Parámetros)', p.nombre; end if;
  if p.desde is not null and current_date < p.desde or p.hasta is not null and current_date > p.hasta then
    raise exception 'La promoción % no está vigente hoy', p.nombre; end if;
  select coalesce(o.vehiculo_bc_no, o.precio_vehiculo_bc_no) into veh from public.ventas_oportunidad o where o.id = new.oportunidad_id;
  -- Solo para un tipo de cliente (script 63): p. ej. «Alquiladores» exige que la ficha sea de un alquilador
  if p.tipo_cliente is not null and not exists (
       select 1 from public.ventas_oportunidad o join public.ventas_ficha fi on fi.id = o.ficha_id
        where o.id = new.oportunidad_id and fi.tipo_cliente = p.tipo_cliente) then
    raise exception 'La promoción % es solo para clientes de tipo «%»: cambia antes el tipo de cliente en la ficha', p.nombre, initcap(p.tipo_cliente); end if;
  if veh is null then raise exception 'Elige antes el vehículo de la oportunidad'; end if;
  if p.marcas is not null and trim(p.marcas) <> '' and not exists (
       select 1 from public.ventas_producto x, unnest(string_to_array(p.marcas, ';')) m
        where x.no = veh and lower(trim(x.marca)) = lower(trim(m))) then
    raise exception 'La promoción % no es de la marca de este vehículo', p.nombre; end if;
  select c.importe_sin_iva into base from public.ventas_bc_factura_compra c
   where c.vehiculo_bc_no = veh and not coalesce(c.interempresa, false) order by c.fecha, c.no limit 1;
  if base is null then select x.coste_unitario into base from public.ventas_producto x where x.no = veh; end if;
  new.nombre := p.nombre; new.tipo := p.tipo; new.valor := p.valor; new.repercusion := coalesce(p.repercusion, 0);
  new.vehiculo_bc_no := veh; new.base_compra := base;
  new.importe_fabricante := round(case when p.tipo = 'pct' then coalesce(base, 0) * p.valor else p.valor end, 2);
  new.importe_cliente := round(new.importe_fabricante * new.repercusion, 2);
  new.created_at := now(); new.created_by := coalesce(public.ventas_email(), 'sistema');
  return new;
end $$;

revoke execute on function public.ventas_op_promo_antes() from public, anon;
