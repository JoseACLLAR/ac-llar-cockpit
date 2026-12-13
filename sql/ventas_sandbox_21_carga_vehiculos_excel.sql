-- ======================================================================
-- CRM de ventas AC-LLAR · sql/ventas_sandbox_21_carga_vehiculos_excel.sql
-- SOLO SANDBOX, SQL Editor. Ejecutar DESPUÉS del script 19. Repetible.
-- Qué hace (Jose 13/12/2026):
--   1. Equivalencias de distribución de BC con el catálogo (no se crean valores): Camas literas = Literas,
--      Cama techo = Cama basculante, Cama techo elevable = Otra (y Cama garaje = Cama transversal, como antes).
--   2. Tabla de paso ventas_bc_carga (columnas = cabeceras de la exportación «Vehiculos» de BC) y función
--      ventas_bc_importar_carga(), que pasa a ventas_bc_producto: nuevas y ocasión con inventario >= 1 y todas las
--      de alquiler. Después vacía la tabla de paso. Jose autorizó cargar en el SANDBOX los vehículos reales (solo
--      datos de vehículos, sin clientes). Los datos NUNCA van al repo ni a producción por esta vía.
-- Qué toca: solo objetos ventas_ (función nueva, nuestra ventas_op_vehiculo_despues, tabla y función nuevas).
--   Nada del cockpit ni de bc_*.
-- ======================================================================

-- 1. EQUIVALENCIAS DE DISTRIBUCIÓN
create or replace function public.ventas_distribucion_clave(p text)
 returns text
 language sql
 immutable
 set search_path to 'public'
as $$
  select case public.ventas_clave(p)
           when 'CAMAGARAJE'        then 'CAMATRANSVERSAL'
           when 'CAMASLITERAS'      then 'LITERAS'
           when 'CAMATECHO'         then 'CAMABASCULANTE'
           when 'CAMATECHOELEVABLE' then 'OTRA'
           else public.ventas_clave(p)
         end $$;

create or replace function public.ventas_op_vehiculo_despues()
 returns trigger
 language plpgsql
 security definer
 set search_path to 'public'
as $$
declare e text := coalesce(public.ventas_email(), 'sistema'); p record;
begin
  if tg_op = 'INSERT' then
    perform public.ventas_vehiculo_asegurar(new.vehiculo_bc_no);
    insert into public.ventas_historial (oportunidad_id, autor_email, campo, valor_nuevo)
    values (new.oportunidad_id, e, 'interes_vehiculo', new.vehiculo_bc_no || ' (' || new.estado || ')');
    select * into p from public.ventas_producto x where x.no = new.vehiculo_bc_no;
    insert into public.ventas_oportunidad_catalogo (oportunidad_id, catalogo_id)
    select new.oportunidad_id, c.id from public.ventas_catalogo c
     where c.activo and (
           (c.lista = 'estado_vehiculo' and public.ventas_clave(c.nombre) = public.ventas_clave(p.tipo))
        or (c.lista = 'marca'           and public.ventas_clave(c.nombre) = public.ventas_clave(p.marca))
        or (c.lista = 'carroceria'      and public.ventas_clave(c.nombre) = public.ventas_clave(p.carroceria))
        or (c.lista = 'distribucion'    and public.ventas_clave(c.nombre) = public.ventas_distribucion_clave(p.distribucion))   -- equivalencias de BC (Jose 11/12 y 13/12)
        or (c.lista = 'base'            and public.ventas_clave(c.nombre) = public.ventas_clave(split_part(trim(p.chasis), ' ', 1))))
    on conflict do nothing;
    insert into public.ventas_oportunidad_modelo (oportunidad_id, modelo_id)
    select new.oportunidad_id, x.id from (select public.ventas_modelo_de(p.marca, p.modelo) as id) x
     where x.id is not null and exists (select 1 from public.ventas_modelo m where m.id = x.id and m.activo)
    on conflict do nothing;
  elsif new.estado is distinct from old.estado then
    insert into public.ventas_historial (oportunidad_id, autor_email, campo, valor_anterior, valor_nuevo)
    values (new.oportunidad_id, e, 'vehiculo_estado', new.vehiculo_bc_no || ': ' || old.estado, new.vehiculo_bc_no || ': ' || new.estado);
  end if;
  return null;
end $$;


-- 2. TABLA DE PASO (solo sandbox). Todo texto: se convierte al importar.
create table if not exists public.ventas_bc_carga (
  "Nº" text,
  "Descripción" text,
  "Inventario" text,
  "L.M. de ensamblado" text,
  "Tiene comentarios" text,
  "Temporada" text,
  "Destino Previsto" text,
  "FEP" text,
  "Fecha Recepcion" text,
  "Pedido Compra" text,
  "Ofertas abiertas" text,
  "Cant. en pedidos compra" text,
  "Cant. en pedidos venta" text,
  "Marca" text,
  "Modelo" text,
  "Chasis" text,
  "Tipo" text,
  "Distribución" text,
  "Ubicación Actual" text,
  "Kilometros" text,
  "Fecha 1ª Matriculación" text,
  "Matrícula" text,
  "% Bfº bruto" text,
  "Precio venta" text,
  "Coste unitario" text,
  "Último coste directo" text,
  "Financiación" text,
  "Url HQ" text,
  "Grupo contable prod. gen." text,
  "No. Bastidor" text
);
alter table public.ventas_bc_carga enable row level security;
revoke all on public.ventas_bc_carga from anon;
drop policy if exists "ventas_bc_carga admin" on public.ventas_bc_carga;
create policy "ventas_bc_carga admin" on public.ventas_bc_carga for all to authenticated
  using ((select public.mi_rol()) in ('admin') or (select public.ventas_es_gestor()))
  with check ((select public.mi_rol()) in ('admin') or (select public.ventas_es_gestor()));

-- Número escrito como en España o con punto decimal: «62.900,50», «62900.5», «12.345» (miles), «-1»
create or replace function public.ventas_num(p text)
 returns numeric
 language plpgsql
 immutable
 set search_path to 'public'
as $$
declare t text := regexp_replace(coalesce(p, ''), '[^0-9,.\-]', '', 'g');
begin
  if t = '' or t = '-' then return null; end if;
  if t like '%,%' then t := replace(replace(t, '.', ''), ',', '.');
  elsif t ~ '^-?[0-9]{1,3}(\.[0-9]{3})+$' then t := replace(t, '.', '');
  end if;
  return t::numeric;
exception when others then return null;
end $$;

-- Fecha «2025-03-14», «2025-03-14 00:00:00», «14/03/2025», «14/03/25», «14-03-2025» o número de serie de Excel (45730)
create or replace function public.ventas_fecha(p text)
 returns date
 language plpgsql
 immutable
 set search_path to 'public'
as $$
declare t text := trim(coalesce(p, '')); d text;
begin
  if t = '' then return null; end if;
  if t ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}' then return left(t, 10)::date; end if;
  d := split_part(t, ' ', 1);
  if d ~ '^[0-9]{1,2}[/.-][0-9]{1,2}[/.-][0-9]{4}$' then return to_date(translate(d, '.-', '//'), 'DD/MM/YYYY'); end if;
  if d ~ '^[0-9]{1,2}[/.-][0-9]{1,2}[/.-][0-9]{2}$' then return to_date(translate(d, '.-', '//'), 'DD/MM/YY'); end if;
  if t ~ '^[0-9]{5}([.,][0-9]+)?$' then return date '1899-12-30' + split_part(replace(t, ',', '.'), '.', 1)::int; end if;
  return null;
exception when others then return null;
end $$;

create or replace function public.ventas_bc_importar_carga()
 returns jsonb
 language plpgsql
 security definer
 set search_path to 'public'
as $$
declare total integer; n integer; r jsonb;
begin
  if public.ventas_email() is not null
     and (select public.mi_rol()) is distinct from 'admin' and not public.ventas_es_gestor() then
    raise exception 'Sin permiso';
  end if;
  select count(*) into total from public.ventas_bc_carga;
  with x as (
    select trim("Nº") as no,
           nullif(trim("Descripción"), '') as descripcion,
           nullif(trim("Marca"), '') as marca,
           nullif(trim("Modelo"), '') as modelo,
           case upper(trim("Grupo contable prod. gen.")) when 'AC NUEVAS' then 'Nuevo' when 'AC ALQUILER' then 'Alquiler'
                when 'AC OCASION' then 'Ocasión' when 'AC OCASIÓN' then 'Ocasión' end as tipo,
           nullif(trim("Tipo"), '') as carroceria,
           nullif(trim("Distribución"), '') as distribucion,
           nullif(trim("Chasis"), '') as chasis,
           nullif(trim("Destino Previsto"), '') as destino_previsto,
           nullif(trim("Financiación"), '') as financiacion,
           nullif(trim("Temporada"), '') as temporada,
           public.ventas_num("Kilometros") as kilometros,
           public.ventas_fecha("Fecha 1ª Matriculación") as fecha_matriculacion,
           nullif(trim("Ubicación Actual"), '') as ubicacion,
           nullif(trim("Url HQ"), '') as url_hq,
           nullif(trim("No. Bastidor"), '') as bastidor,
           nullif(trim("Matrícula"), '') as matricula,
           public.ventas_num("Inventario") as inventario,
           public.ventas_num("Precio venta") as precio_venta
      from public.ventas_bc_carga
     where coalesce(trim("Nº"), '') <> ''
  )
  insert into public.ventas_bc_producto as p (no, descripcion, marca, modelo, tipo, carroceria, distribucion, chasis,
         destino_previsto, financiacion, temporada, kilometros, fecha_matriculacion, ubicacion, url_hq, bastidor, matricula,
         codigo_ac, inventario, precio_venta, bloqueado, sincronizado_at)
  select no, descripcion, marca, modelo, tipo, carroceria, distribucion, chasis, destino_previsto, financiacion, temporada,
         kilometros, fecha_matriculacion, ubicacion, url_hq, bastidor, matricula,
         case when no ~ '^(AC|CB)-' then no end,          -- CB- = alquiler de Costa Blanca (centro Alicante). Letras finales: tal cual
         inventario, precio_venta, false, now()
    from x
   where (tipo in ('Nuevo', 'Ocasión') and coalesce(inventario, 0) >= 1) or tipo = 'Alquiler'
  on conflict (no) do update set
         descripcion = excluded.descripcion, marca = excluded.marca, modelo = excluded.modelo, tipo = excluded.tipo,
         carroceria = excluded.carroceria, distribucion = excluded.distribucion, chasis = excluded.chasis,
         destino_previsto = excluded.destino_previsto, financiacion = excluded.financiacion, temporada = excluded.temporada,
         kilometros = excluded.kilometros, fecha_matriculacion = excluded.fecha_matriculacion, ubicacion = excluded.ubicacion,
         url_hq = excluded.url_hq, bastidor = excluded.bastidor, matricula = excluded.matricula, codigo_ac = excluded.codigo_ac,
         inventario = excluded.inventario, precio_venta = excluded.precio_venta, sincronizado_at = now();   -- primera_vez no se toca
  get diagnostics n = row_count;
  delete from public.ventas_bc_carga;   -- la tabla de paso se queda vacía
  r := public.ventas_modelos_desde_bc();
  return jsonb_build_object('filas_excel', total, 'vehiculos_cargados', n, 'modelos', r);
end $$;
revoke all on function public.ventas_bc_importar_carga() from public, anon;
grant execute on function public.ventas_bc_importar_carga() to authenticated;
