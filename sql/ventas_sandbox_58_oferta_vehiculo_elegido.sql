-- ======================================================================
-- CRM de ventas AC-LLAR · script SANDBOX 58 (= sección 44 de sql/ventas.sql)
-- SOLO SANDBOX, SQL Editor. 21/12/2026. Requiere los scripts anteriores (hasta 57).
-- ======================================================================
-- ARREGLO: guardar una oferta del vehículo ELEGIDO de la oportunidad fallaba con
-- «El vehículo … es el elegido de la oportunidad: elige otro antes de descartarlo».
-- Al guardar una oferta, su vehículo se añade al interés de la oportunidad «si no estaba»; pero la comprobación
-- de antes de insertar saltaba aunque ya estuviera (como elegido). Ahora solo se intenta añadir si no está.
-- Se sustituye una función nuestra (ventas_vehiculo_al_interes, mismo nombre). Nada del cockpit. Repetible.
-- ======================================================================

create or replace function public.ventas_vehiculo_al_interes()
 returns trigger
 language plpgsql
 security definer
 set search_path to 'public'
as $$
begin
  if tg_table_name = 'ventas_oferta' then
    if new.vehiculo_bc_no is not null and (tg_op = 'INSERT' or old.vehiculo_bc_no is distinct from new.vehiculo_bc_no) then
      -- Solo si no está ya: el «on conflict do nothing» no basta, porque la regla de antes de insertar salta antes del
      -- conflicto y, si es el vehículo elegido, daba «elige otro antes de descartarlo» (Jose 21/12/2026).
      insert into public.ventas_oportunidad_vehiculo (oportunidad_id, vehiculo_bc_no)
      select new.oportunidad_id, new.vehiculo_bc_no
       where not exists (select 1 from public.ventas_oportunidad_vehiculo x
                          where x.oportunidad_id = new.oportunidad_id and x.vehiculo_bc_no = new.vehiculo_bc_no)
      on conflict do nothing;
    end if;
    return null;
  end if;
  if new.vehiculo_bc_no is not null and (tg_op = 'INSERT' or old.vehiculo_bc_no is distinct from new.vehiculo_bc_no) then
    update public.ventas_oportunidad_vehiculo set estado = 'descartado'
     where oportunidad_id = new.id and vehiculo_bc_no <> new.vehiculo_bc_no and estado <> 'descartado';
    insert into public.ventas_oportunidad_vehiculo (oportunidad_id, vehiculo_bc_no, estado)
    values (new.id, new.vehiculo_bc_no, 'elegido')
    on conflict (oportunidad_id, vehiculo_bc_no) do update set estado = 'elegido';
  elsif new.vehiculo_bc_no is null and tg_op = 'UPDATE' and old.vehiculo_bc_no is not null then
    update public.ventas_oportunidad_vehiculo set estado = 'interes'
     where oportunidad_id = new.id and vehiculo_bc_no = old.vehiculo_bc_no and estado = 'elegido';
  end if;
  return null;
end $$;
