-- ======================================================================
-- CRM de ventas AC-LLAR · script SANDBOX 40 (= sección 24 de sql/ventas.sql)
-- 15/12/2026. Flota de alquiler desde la API de HQ, con la conexión PROPIA de solo lectura de Jose (usuario de HQ
-- «CRM» con el rol «CRM lectura», que solo puede ver vehículos). Sustituye a la carga manual del Excel (script 22),
-- que se puede seguir usando si hace falta.
-- La Edge Function ventas-bc-sync lee GET /fleets/vehicles y pasa la lista a ventas_hq_sync_flota(), que:
--   · actualiza nuestra tabla ventas_hq_vehiculo por código (AC-xxx = vehicle_key de HQ);
--   · no carga los de propietario TRAVELEANDO (Jose 13/12/2026; en la API es el campo f305);
--   · los que dejan de llegar NO se borran: se marcan con fuera_flota_desde (como en el script 22).
-- Qué toca: solo objetos ventas_ (dos columnas nuevas en nuestra tabla ventas_hq_vehiculo y una función nueva).
-- Nada del cockpit, de hq_* ni de bc_*. No escribe en HQ. Repetible.
-- ======================================================================
alter table public.ventas_hq_vehiculo add column if not exists propietario text;            -- f305 de HQ
alter table public.ventas_hq_vehiculo add column if not exists fecha_salida_prevista date;  -- vehicle_exit_date de HQ
alter table public.ventas_hq_vehiculo add column if not exists fecha_compra date;           -- f228 de HQ («fecha de compra»; según Jose llega de BC por una integración)

create or replace function public.ventas_hq_sync_flota(p_filas jsonb)
 returns jsonb
 language plpgsql
 security definer
 set search_path to 'public'
as $$
declare n integer; fuera integer; excl integer; ahora timestamptz := now(); r jsonb;
begin
  if jsonb_typeof(p_filas) <> 'array' or jsonb_array_length(p_filas) = 0 then
    raise exception 'HQ no ha devuelto vehículos: no se cambia nada';
  end if;
  create temp table if not exists ventas_hq_tmp (codigo text, matricula text, bastidor text, marca text, modelo text,
    fecha_entrada date, fecha_salida_prevista date, estatus text, propietario text, fecha_compra date) on commit drop;
  delete from ventas_hq_tmp where true;   -- «where true»: el sandbox tiene pg_safeupdate
  insert into ventas_hq_tmp
  select trim(e ->> 'codigo'),
         nullif(trim(e ->> 'matricula'), ''),
         nullif(trim(e ->> 'bastidor'), ''),
         nullif(trim(e ->> 'marca'), ''),
         nullif(trim(e ->> 'modelo'), ''),
         nullif(left(e ->> 'fecha_entrada', 10), '')::date,
         nullif(left(e ->> 'fecha_salida', 10), '')::date,
         nullif(trim(e ->> 'estatus'), ''),
         nullif(trim(e ->> 'propietario'), ''),
         nullif(left(e ->> 'fecha_compra', 10), '')::date
    from jsonb_array_elements(p_filas) e
   where coalesce(trim(e ->> 'codigo'), '') <> '';
  select count(*) into excl from ventas_hq_tmp where upper(coalesce(propietario, '')) like '%TRAVELEANDO%';
  insert into public.ventas_hq_vehiculo as h (codigo, matricula, bastidor, marca, modelo, fecha_entrada, estatus,
         propietario, fecha_salida_prevista, fecha_compra, fuera_flota_desde, sincronizado_at)
  select distinct on (codigo) codigo, matricula, bastidor, marca, modelo, fecha_entrada, estatus,
         propietario, fecha_salida_prevista, fecha_compra, null, ahora
    from ventas_hq_tmp
   where upper(coalesce(propietario, '')) not like '%TRAVELEANDO%'   -- no son nuestros (Jose 13/12/2026)
   order by codigo
  on conflict (codigo) do update set
         matricula = excluded.matricula, bastidor = excluded.bastidor, marca = excluded.marca, modelo = excluded.modelo,
         fecha_entrada = excluded.fecha_entrada, estatus = excluded.estatus, propietario = excluded.propietario,
         fecha_salida_prevista = excluded.fecha_salida_prevista, fecha_compra = excluded.fecha_compra, fuera_flota_desde = null, sincronizado_at = ahora;
  get diagnostics n = row_count;
  -- Los que ya no vienen (o ahora son de TRAVELEANDO): no se borran, se marcan con la fecha de hoy
  update public.ventas_hq_vehiculo h set fuera_flota_desde = current_date
   where h.fuera_flota_desde is null and h.sincronizado_at is distinct from ahora;
  get diagnostics fuera = row_count;
  r := jsonb_build_object('leidos_hq', (select count(*) from ventas_hq_tmp), 'cargados', n, 'traveleando_no_cargados', excl,
    'marcados_fuera_de_flota', fuera,
    'alquiler_bc_cruzados', (select count(*) from public.ventas_vehiculo_venta v
                              where lower(coalesce(v.tipo, '')) = 'alquiler' and v.hq_codigo is not null));
  insert into public.ventas_sync_estado as s (clave, ultimo_ok, ultimo_intento, ultimo_error, detalle)
  values ('hq_flota', ahora, ahora, null, r)
  on conflict (clave) do update set ultimo_ok = ahora, ultimo_intento = ahora, ultimo_error = null, detalle = excluded.detalle;
  return r;
end $$;
revoke all on function public.ventas_hq_sync_flota(jsonb) from public, anon, authenticated;
grant execute on function public.ventas_hq_sync_flota(jsonb) to service_role;
