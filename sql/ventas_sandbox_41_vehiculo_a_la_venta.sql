-- ======================================================================
-- CRM de ventas AC-LLAR · script SANDBOX 41 (= sección 25 de sql/ventas.sql)
-- 15/12/2026. Jose probó a vender el AC-309 en HQ: la pantalla, sin recargar, le dejó elegirlo en una oportunidad.
-- Regla nueva en la base de datos: al PONER o CAMBIAR el vehículo de una oportunidad, el vehículo tiene que estar a la
-- venta (vista ventas_vehiculo_venta: no vendido, no dado de baja, no fuera de flota de HQ).
-- Excepciones: si la oportunidad está en Facturada o Ganada (el vehículo ya se ha vendido a este cliente y puede haber
-- salido del stock), y si el vehículo no cambia (las oportunidades que ya lo tienen no se tocan).
-- Qué toca: una función y un trigger NUEVOS en nuestra tabla ventas_oportunidad. No cambia el trigger de reglas existente
-- ni ningún dato. Repetible.
-- ======================================================================
create or replace function public.ventas_oportunidad_vehiculo_libre()
 returns trigger
 language plpgsql
 security definer
 set search_path to 'public'
as $$
declare f record;
begin
  if new.vehiculo_bc_no is null then return new; end if;
  if tg_op = 'UPDATE' and new.vehiculo_bc_no is not distinct from old.vehiculo_bc_no then return new; end if;
  select clave, tipo into f from public.ventas_fase where id = new.fase_id;
  if f.clave = 'facturada' or f.tipo = 'ganada' then return new; end if;
  if not exists (select 1 from public.ventas_vehiculo_venta v where v.no = new.vehiculo_bc_no) then
    raise exception 'El vehículo % ya no está a la venta (vendido, dado de baja o fuera de flota de HQ). Recarga la página y elige otro.',
      new.vehiculo_bc_no using errcode = 'P0001';
  end if;
  return new;
end $$;

drop trigger if exists ventas_oportunidad_vehiculo_libre on public.ventas_oportunidad;
create trigger ventas_oportunidad_vehiculo_libre
  before insert or update of vehiculo_bc_no on public.ventas_oportunidad
  for each row execute function public.ventas_oportunidad_vehiculo_libre();
