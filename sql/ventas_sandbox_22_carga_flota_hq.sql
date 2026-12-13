-- ======================================================================
-- CRM de ventas AC-LLAR · sql/ventas_sandbox_22_carga_flota_hq.sql
-- SOLO SANDBOX, SQL Editor. Ejecutar DESPUÉS del script 21. Repetible.
-- Qué hace (Jose 13/12/2026): carga la flota de HQ desde su exportación Excel «fleets.vehicles».
--   1. ventas_hq_vehiculo: columna nueva fuera_flota_desde. Los vehículos que dejan de venir de HQ NO se borran:
--      se marcan con la fecha (acordado 11/12) y dejan de estar a la venta en ventas_vehiculo_venta.
--   2. Tabla de paso ventas_hq_carga (cabeceras del Excel de HQ SIN «Arrendatario Actual», que es un dato de
--      cliente y no se carga) y función ventas_hq_importar_carga(). Después vacía la tabla de paso.
--   Los de propietario TRAVELEANDO no se cargan (Jose 13/12/2026).
--   Datos reales solo en el SANDBOX con OK de Jose; nunca al repo.
-- Qué toca: solo objetos ventas_ (nuestra tabla ventas_hq_vehiculo, nuestra vista ventas_vehiculo_venta, tabla y
--   función nuevas). Nada del cockpit, de hq_reservas ni de bc_*.
-- ======================================================================

alter table public.ventas_hq_vehiculo add column if not exists fuera_flota_desde date;

create or replace view public.ventas_vehiculo_venta with (security_invoker = true) as
select p.*, hq.codigo as hq_codigo, hq.estatus as hq_estatus, hq.fecha_entrada as hq_fecha_entrada,
       (select o.numero from public.ventas_oportunidad o join public.ventas_fase f on f.id = o.fase_id
         where o.vehiculo_bc_no = p.no and not o.anulada and (f.compromiso or f.tipo = 'ganada') limit 1) as comprometido_en
  from public.ventas_producto p
  left join lateral (
    select h.* from public.ventas_hq_vehiculo h
     where (p.codigo_ac is not null and h.codigo = p.codigo_ac)
        or (p.bastidor is not null and h.bastidor = p.bastidor)
        or (p.matricula is not null and h.matricula = p.matricula)
     limit 1) hq on true
 where not p.bloqueado
   and (case when p.no like 'MAN-%' then true   -- alta manual: a la venta mientras no esté de baja (Jose 13/12/2026)
             when lower(coalesce(p.tipo, '')) = 'alquiler'
             then hq.codigo is not null and lower(coalesce(hq.estatus, '')) <> 'vendida' and hq.fuera_flota_desde is null
             else coalesce(p.inventario, 0) >= 1 end);

create table if not exists public.ventas_hq_carga (
  "Identificador del Vehículo" text,
  "Año" text,
  "Nº Bastidor" text,
  "Matricula" text,
  "Estatus" text,
  "Tipo de Vehículo" text,
  "Disponible Desde" text,
  "Marca del Vehículo" text,
  "Modelo del Vehículo" text,
  "Clase del Vehículo" text,
  "Ubicación Actual" text,
  "Odómetro" text,
  "Nivel de Combustible" text,
  "¿Disponible?" text,
  "Fecha de entrada del Vehículo" text,
  "Última Actualización de Ubicación" text,
  "Casillero #" text,
  "Agente" text,
  "Propietario" text
);
alter table public.ventas_hq_carga enable row level security;
revoke all on public.ventas_hq_carga from anon;
drop policy if exists "ventas_hq_carga admin" on public.ventas_hq_carga;
create policy "ventas_hq_carga admin" on public.ventas_hq_carga for all to authenticated
  using ((select public.mi_rol()) in ('admin') or (select public.ventas_es_gestor()))
  with check ((select public.mi_rol()) in ('admin') or (select public.ventas_es_gestor()));

create or replace function public.ventas_hq_importar_carga()
 returns jsonb
 language plpgsql
 security definer
 set search_path to 'public'
as $$
declare total integer; n integer; fuera integer;
begin
  if public.ventas_email() is not null
     and (select public.mi_rol()) is distinct from 'admin' and not public.ventas_es_gestor() then
    raise exception 'Sin permiso';
  end if;
  select count(*) into total from public.ventas_hq_carga where coalesce(trim("Identificador del Vehículo"), '') <> '';
  if total = 0 then
    raise exception 'La tabla de paso ventas_hq_carga está vacía: pega antes el Excel de HQ';
  end if;
  insert into public.ventas_hq_vehiculo as h (codigo, matricula, bastidor, marca, modelo, fecha_entrada, estatus,
         fuera_flota_desde, sincronizado_at)
  select distinct on (trim("Identificador del Vehículo"))
         trim("Identificador del Vehículo"),
         nullif(trim("Matricula"), ''),
         nullif(trim("Nº Bastidor"), ''),
         nullif(trim("Marca del Vehículo"), ''),
         nullif(trim("Modelo del Vehículo"), ''),
         public.ventas_fecha("Fecha de entrada del Vehículo"),
         nullif(trim("Estatus"), ''),
         null, now()
    from public.ventas_hq_carga
   where coalesce(trim("Identificador del Vehículo"), '') <> ''
     and upper(coalesce("Propietario", '')) not like '%TRAVELEANDO%'   -- no son nuestros (Jose 13/12/2026)
   order by trim("Identificador del Vehículo")
  on conflict (codigo) do update set
         matricula = excluded.matricula, bastidor = excluded.bastidor, marca = excluded.marca, modelo = excluded.modelo,
         fecha_entrada = excluded.fecha_entrada, estatus = excluded.estatus, fuera_flota_desde = null, sincronizado_at = now();
  get diagnostics n = row_count;
  -- Los que ya no vienen: no se borran, se marcan con la fecha de hoy (si no lo estaban ya)
  update public.ventas_hq_vehiculo h set fuera_flota_desde = current_date
   where h.fuera_flota_desde is null
     and not exists (select 1 from public.ventas_hq_carga c where trim(c."Identificador del Vehículo") = h.codigo
                      and upper(coalesce(c."Propietario", '')) not like '%TRAVELEANDO%');
  get diagnostics fuera = row_count;
  delete from public.ventas_hq_carga;   -- la tabla de paso se queda vacía
  return jsonb_build_object('filas_excel', total, 'vehiculos_cargados', n, 'marcados_fuera_de_flota', fuera,
    'alquiler_bc_cruzados', (select count(*) from public.ventas_vehiculo_venta v
                              where lower(coalesce(v.tipo, '')) = 'alquiler' and v.hq_codigo is not null));
end $$;
revoke all on function public.ventas_hq_importar_carga() from public, anon;
grant execute on function public.ventas_hq_importar_carga() to authenticated;
