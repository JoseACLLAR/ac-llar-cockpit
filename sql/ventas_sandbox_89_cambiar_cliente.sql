-- Script 89 (sandbox) · Cambiar el cliente de una oportunidad = sección 75 de sql/ventas.sql
-- Solo crea objetos nuevos: 1 función y 1 disparador en ventas_oportunidad (tabla del CRM). No cambia ni borra datos.

-- ============================================================================
-- 75. Cambiar el cliente de una oportunidad (Jose 26/12/2026)
-- Hasta Compromiso, quien puede editar la oportunidad. Desde Compromiso, solo administrador, jefe de ventas, gerente o
-- responsable del CRM (ventas_gestor). Con factura, nadie. Excepción: enlazar la oportunidad con la ficha que ese MISMO cliente
-- ya tenía (la de ahora no está vinculada con BC y coincide el NIF, el correo o el teléfono) no es cambiar de cliente.
-- El cambio queda en ventas_historial (campo ficha_id), que ya lo apunta el disparador ventas_oportunidad_traza.
-- ============================================================================
create or replace function public.ventas_oportunidad_cliente_reglas() returns trigger
language plpgsql security definer set search_path to 'public' as $$
declare f public.ventas_fase; a public.ventas_ficha; b public.ventas_ficha; t text;
begin
  if old.ficha_id is null or new.ficha_id is not distinct from old.ficha_id or public.ventas_email() is null then
    return new;   -- poner cliente a una anónima, sin cambio, o procesos sin usuario conectado
  end if;
  if new.ficha_id is null then raise exception 'La oportunidad no se puede quedar sin cliente: elige otro'; end if;
  select * into f from public.ventas_fase where id = old.fase_id;
  if old.factura_bc_no is not null or f.clave = 'facturada' or f.tipo = 'ganada' then
    raise exception 'La oportunidad ya tiene factura: no se puede cambiar el cliente'; end if;
  if not coalesce(f.compromiso, false) or (select public.mi_rol()) in ('admin') or public.ventas_es_gestor() then return new; end if;
  -- ¿Es el mismo cliente, que ya tenía ficha?
  select * into a from public.ventas_ficha where id = old.ficha_id;
  select * into b from public.ventas_ficha where id = new.ficha_id;
  t := right(regexp_replace(coalesce(a.telefono, ''), '\D', '', 'g'), 9);
  if a.bc_no is null and b.bc_no is not null and exists (
       select 1 from public.ventas_bc_cliente c where c.no = b.bc_no
          and ((nullif(trim(a.nif), '') is not null and regexp_replace(upper(a.nif), '[^A-Z0-9]', '', 'g') = regexp_replace(upper(coalesce(c.nif, '')), '[^A-Z0-9]', '', 'g'))
            or (a.email_norm is not null and a.email_norm = lower(trim(coalesce(c.email, ''))))
            or (length(t) = 9 and c.tels like '%' || t || '%'))) then
    return new; end if;
  raise exception 'Desde Compromiso, el cliente solo lo puede cambiar el jefe de ventas, el gerente o un administrador';
end $$;
revoke all on function public.ventas_oportunidad_cliente_reglas() from public, anon, authenticated;

create trigger ventas_oportunidad_cliente_reglas before update of ficha_id on public.ventas_oportunidad
  for each row execute function public.ventas_oportunidad_cliente_reglas();
