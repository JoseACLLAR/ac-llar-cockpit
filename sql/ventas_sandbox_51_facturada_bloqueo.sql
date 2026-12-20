-- ======================================================================
-- CRM de ventas AC-LLAR · script SANDBOX 51 (= sección 37 de sql/ventas.sql)
-- SOLO SANDBOX, SQL Editor. 20/12/2026. Requiere los scripts anteriores (hasta 50).
-- ======================================================================
-- Revisión de Jose del 20/12/2026, tanda 2:
--   7. Tras FACTURAR la oportunidad queda bloqueada: solo se puede registrar la entrega y pasar a Ganada (y anotar
--      actividades). Lo demás solo lo cambian admin, gerente y responsable del CRM (ventas_fija_objetivos()).
--      Ganada: bloqueada igual. También quedan bloqueados sus intereses, vehículos y ofertas.
--   4. Precio fijo: el precio previsto se guarda junto con el vehículo para el que se fijó (precio_vehiculo_bc_no),
--      para exigir en Compromiso que sea el mismo vehículo (la pantalla lo controla).
--  15. Precio de la factura = solo la línea del VEHÍCULO (sin IVA) × (1 + IVA): los accesorios no descuadran el
--      cálculo hasta que las ofertas lleven accesorios. Si la línea aún no se ha leído, el total sin IVA × (1 + IVA).
-- Qué toca: columnas nuevas en ventas_oportunidad y ventas_bc_factura (tablas de este CRM), funciones y triggers
-- NUEVOS, y nueva versión de ventas_bc_sync_ventas (nuestra). Nada del cockpit, bc_* ni BC. Repetible.

-- ---------------------------------------------------------------- 1. Columnas
alter table public.ventas_oportunidad add column if not exists precio_vehiculo_bc_no text;   -- vehículo del precio previsto
alter table public.ventas_bc_factura add column if not exists importe_vehiculo_sin_iva numeric(12,2); -- línea del vehículo

-- ---------------------------------------------------------------- 2. Carga de facturas de venta con la línea del vehículo
create or replace function public.ventas_bc_sync_ventas(p_filas jsonb)
 returns jsonb
 language plpgsql
 security definer
 set search_path to 'public'
as $$
declare n integer;
begin
  with x as (
    select trim(e ->> 'Empresa') as empresa,
           trim(e ->> 'number') as factura_no,
           nullif(trim(e ->> 'customerNumber'), '') as cliente_no,
           nullif(nullif(e ->> 'postingDate', ''), '0001-01-01')::date as fecha,
           nullif(nullif(e ->> 'dueDate', ''), '0001-01-01')::date as vencimiento,
           (e ->> 'totalAmountExcludingTax')::numeric as importe_sin_iva,
           (e ->> 'totalAmountIncludingTax')::numeric as importe_con_iva,
           (e ->> 'remainingAmount')::numeric as pendiente,
           nullif(trim(e ->> 'lineObjectNumber'), '') as vehiculo_bc_no,
           nullif(e ->> 'vehiculoImporte', '')::numeric as importe_vehiculo,
           nullif(trim(e ->> 'orderNumber'), '') as pedido_no,
           nullif(trim(e ->> 'salesperson'), '') as vendedor
      from jsonb_array_elements(p_filas) e
     where coalesce(e ->> 'number', '') <> '' and coalesce(e ->> 'Empresa', '') <> '')
  insert into public.ventas_bc_factura as f (no, empresa, factura_no, cliente_no, cliente_nombre, fecha, vencimiento,
         importe_sin_iva, importe_con_iva, pendiente, vehiculo_bc_no, importe_vehiculo_sin_iva, pedido_no, vendedor, sincronizado_at)
  select distinct on (x.empresa, x.factura_no)
         x.empresa || '/' || x.factura_no, x.empresa, x.factura_no, x.cliente_no, null, x.fecha, x.vencimiento,
         x.importe_sin_iva, x.importe_con_iva, x.pendiente, x.vehiculo_bc_no, x.importe_vehiculo, x.pedido_no, x.vendedor, now()
    from x
   order by x.empresa, x.factura_no, x.vehiculo_bc_no
  on conflict (no) do update set
         cliente_no = excluded.cliente_no, fecha = excluded.fecha, vencimiento = excluded.vencimiento,
         importe_sin_iva = excluded.importe_sin_iva, importe_con_iva = excluded.importe_con_iva,
         pendiente = excluded.pendiente, vehiculo_bc_no = excluded.vehiculo_bc_no,
         importe_vehiculo_sin_iva = coalesce(excluded.importe_vehiculo_sin_iva, f.importe_vehiculo_sin_iva),
         pedido_no = excluded.pedido_no, vendedor = excluded.vendedor, sincronizado_at = now();
  get diagnostics n = row_count;
  insert into public.ventas_sync_estado as s (clave, ultimo_ok, ultimo_intento, ultimo_error, detalle)
  values ('bc_ventas', now(), now(), null, jsonb_build_object('facturas', n))
  on conflict (clave) do update set ultimo_ok = now(), ultimo_intento = now(), ultimo_error = null, detalle = excluded.detalle;
  return jsonb_build_object('facturas', n);
end $$;
revoke all on function public.ventas_bc_sync_ventas(jsonb) from public, anon, authenticated;
grant execute on function public.ventas_bc_sync_ventas(jsonb) to service_role;

-- ---------------------------------------------------------------- 3. Importe de la factura = línea del vehículo × (1 + IVA)
-- Se ejecuta DESPUÉS de ventas_oportunidad_reglas (orden alfabético), que pone el total con IVA, y lo sustituye.
create or replace function public.ventas_factura_importe_vehiculo(p_factura text)
 returns numeric language sql stable security definer set search_path to 'public'
as $$
  select round(coalesce(f.importe_vehiculo_sin_iva, f.importe_sin_iva)
               * (1 + coalesce((public.ventas_param() ->> 'iva')::numeric, 0.21)), 2)
    from public.ventas_bc_factura f where f.no = p_factura
$$;
revoke execute on function public.ventas_factura_importe_vehiculo(text) from public, anon;
grant execute on function public.ventas_factura_importe_vehiculo(text) to authenticated;

create or replace function public.ventas_oportunidad_zf_importe_factura()
 returns trigger language plpgsql security definer set search_path to 'public'
as $$
declare imp numeric;
begin
  if new.factura_bc_no is not null
     and (tg_op = 'INSERT' or old.factura_bc_no is distinct from new.factura_bc_no) then
    imp := public.ventas_factura_importe_vehiculo(new.factura_bc_no);
    if imp is not null then
      new.importe_final := imp;
      -- Ganada o Facturada sin compromiso previo: el precio pactado es el de la factura
      if new.importe_compromiso is null or (tg_op = 'UPDATE' and old.importe_compromiso is null) then
        new.importe_compromiso := imp;
      end if;
    end if;
  end if;
  return new;
end $$;
drop trigger if exists ventas_oportunidad_zf_importe_factura on public.ventas_oportunidad;
create trigger ventas_oportunidad_zf_importe_factura before insert or update on public.ventas_oportunidad
  for each row execute function public.ventas_oportunidad_zf_importe_factura();
revoke execute on function public.ventas_oportunidad_zf_importe_factura() from public, anon;

-- ---------------------------------------------------------------- 4. Bloqueo tras facturar
-- ¿Fase cerrada por venta? Facturada (clave) o Ganada (tipo)
create or replace function public.ventas_fase_vendida(p_fase smallint)
 returns boolean language sql stable security definer set search_path to 'public'
as $$
  select coalesce((select f.clave = 'facturada' or f.tipo = 'ganada' from public.ventas_fase f where f.id = p_fase), false)
$$;
-- Quién puede cambiar una vendida: admin, gerente y responsable del CRM; y los procesos del sistema (sin usuario)
create or replace function public.ventas_puede_cambiar_vendida()
 returns boolean language sql stable security definer set search_path to 'public'
as $$
  select public.ventas_email() is null or coalesce(public.ventas_fija_objetivos(), false)
$$;
revoke execute on function public.ventas_fase_vendida(smallint), public.ventas_puede_cambiar_vendida() from public, anon;
grant execute on function public.ventas_fase_vendida(smallint), public.ventas_puede_cambiar_vendida() to authenticated;

-- Oportunidad: se ejecuta la PRIMERA (nombre «aa»), así compara solo lo que pide el usuario.
-- Permitido en Facturada: pasar a Ganada con su fecha de entrega y la próxima acción. En Ganada: nada más.
create or replace function public.ventas_oportunidad_aa_vendida()
 returns trigger language plpgsql security definer set search_path to 'public'
as $$
declare libres text[] := array['fase_id','fecha_entrega','fecha_proxima_accion','proxima_accion_nota','accion_siguiente_id',
                               'updated_at','updated_by'];
        fn public.ventas_fase;
begin
  if not public.ventas_fase_vendida(old.fase_id) or public.ventas_puede_cambiar_vendida() then return new; end if;
  if (to_jsonb(new) - libres) is distinct from (to_jsonb(old) - libres) then
    raise exception 'La oportunidad % ya está facturada: solo se puede registrar la entrega (Ganada). Para cambiar algo, el gerente, el responsable del CRM o un administrador.', old.numero;
  end if;
  if new.fase_id is distinct from old.fase_id then
    select * into fn from public.ventas_fase where id = new.fase_id;
    if not (fn.tipo = 'ganada' and (select f.clave from public.ventas_fase f where f.id = old.fase_id) = 'facturada') then
      raise exception 'La oportunidad % ya está facturada: solo puede pasar a Ganada.', old.numero;
    end if;
  end if;
  if new.fecha_entrega is distinct from old.fecha_entrega and new.fase_id = old.fase_id then
    raise exception 'La fecha de entrega se pone al pasar a Ganada (actividad).';
  end if;
  return new;
end $$;
drop trigger if exists ventas_oportunidad_aa_vendida on public.ventas_oportunidad;
create trigger ventas_oportunidad_aa_vendida before update on public.ventas_oportunidad
  for each row execute function public.ventas_oportunidad_aa_vendida();
revoke execute on function public.ventas_oportunidad_aa_vendida() from public, anon;

-- Intereses, vehículos y ofertas de una oportunidad vendida: bloqueados (salvo los cambios que hacen nuestros
-- propios triggers, pg_trigger_depth() > 1, y los que tienen permiso)
create or replace function public.ventas_hijo_vendida()
 returns trigger language plpgsql security definer set search_path to 'public'
as $$
declare v_op uuid; v_num bigint; v_fase smallint;
begin
  if pg_trigger_depth() > 1 or public.ventas_puede_cambiar_vendida() then
    return case when tg_op = 'DELETE' then old else new end;
  end if;
  v_op := case when tg_op = 'DELETE' then old.oportunidad_id else new.oportunidad_id end;
  select o.numero, o.fase_id into v_num, v_fase from public.ventas_oportunidad o where o.id = v_op;
  if public.ventas_fase_vendida(v_fase) then
    raise exception 'La oportunidad % ya está facturada: no se pueden cambiar sus intereses, vehículos ni ofertas.', v_num;
  end if;
  if tg_op = 'UPDATE' and old.oportunidad_id is distinct from new.oportunidad_id then
    select o.fase_id into v_fase from public.ventas_oportunidad o where o.id = old.oportunidad_id;
    if public.ventas_fase_vendida(v_fase) then raise exception 'Esa oportunidad ya está facturada.'; end if;
  end if;
  return case when tg_op = 'DELETE' then old else new end;
end $$;
revoke execute on function public.ventas_hijo_vendida() from public, anon;
drop trigger if exists ventas_op_cat_vendida on public.ventas_oportunidad_catalogo;
create trigger ventas_op_cat_vendida before insert or update or delete on public.ventas_oportunidad_catalogo
  for each row execute function public.ventas_hijo_vendida();
drop trigger if exists ventas_op_mod_vendida on public.ventas_oportunidad_modelo;
create trigger ventas_op_mod_vendida before insert or update or delete on public.ventas_oportunidad_modelo
  for each row execute function public.ventas_hijo_vendida();
drop trigger if exists ventas_op_veh_vendida on public.ventas_oportunidad_vehiculo;
create trigger ventas_op_veh_vendida before insert or update or delete on public.ventas_oportunidad_vehiculo
  for each row execute function public.ventas_hijo_vendida();
drop trigger if exists ventas_oferta_vendida on public.ventas_oferta;
create trigger ventas_oferta_vendida before insert or update or delete on public.ventas_oferta
  for each row execute function public.ventas_hijo_vendida();

-- Después de ejecutarlo: volver a cargar las facturas de venta desde 2024 para leer la línea del vehículo
-- (PowerShell, con la Edge Function ya desplegada): carga normal con el cuerpo {"ventas_desde":"2024-01-01"}
-- Las oportunidades ya facturadas mantienen su importe hasta que el gerente/responsable lo recalcule.
