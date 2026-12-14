-- ======================================================================
-- CRM de ventas AC-LLAR · sql/ventas_sandbox_31_sync_vehiculos_bc.sql
-- SANDBOX, SQL Editor. Ejecutar DESPUÉS del script 30. Repetible. Igual que la sección 18 de sql/ventas.sql.
-- 14/12/2026 tarde: lee las dos empresas de BC (Producción y Costa Blanca) y guarda en qué empresa está cada unidad.
-- Si ya ejecutaste una versión anterior de este script, vuelve a ejecutarlo entero: es repetible.
-- Qué hace (Jose 14/12/2026, arquitectura propia con su app de Entra «CRM ventas - lectura BC», solo lectura):
--   1. Columnas nuevas en nuestra copia ventas_bc_producto: grupo contable, precio de oferta, coste unitario, último
--      coste directo, cantidad en pedidos de venta y de compra, «con salida» (venta o consumo en los movimientos) y
--      fecha de la última sincronización. Las ven todos los roles del CRM (Jose 14/12/2026).
--   2. Nueva regla «a la venta» en ventas_vehiculo_venta:
--      - Alquiler: igual que antes (lo decide HQ).
--      - Alta manual (MAN-): igual que antes.
--      - Nuevo y ocasión: ni bloqueado, ni con salida, ni con pedido de venta (= unidad comprometida), y además con
--        inventario >= 1 o, si aún no ha llegado (inventario 0), con la Temporada rellena en BC.
--   3. Vista ventas_vehiculo_revisar: nuevos sin inventario, sin salida, sin pedido de venta y SIN temporada en BC
--      (Jose 14/12/2026: no se deduce del nº; quedan para revisar en BC).
--   4. Función ventas_bc_sync_productos(jsonb): la llama SOLO la Edge Function ventas-bc-sync (service_role).
--      Inserta o actualiza; NUNCA borra (las oportunidades siguen pudiendo avanzar con su vehículo). Los que dejan
--      de llegar de BC se marcan como bloqueados. primera_vez no se toca.
--   5. Tabla ventas_sync_estado: cuándo fue la última sincronización y si dio error.
-- Qué toca: solo objetos ventas_. Nada del cockpit, de bc_* ni de BC (la función de BC solo hace GET).
-- ======================================================================

-- 1. COLUMNAS NUEVAS
alter table public.ventas_bc_producto add column if not exists grupo_contable text;              -- «Grupo contable prod. gen.» tal cual
alter table public.ventas_bc_producto add column if not exists precio_oferta numeric(12,2);      -- «Precio_oferta» de BC
alter table public.ventas_bc_producto add column if not exists coste_unitario numeric(12,2);     -- «Unit_Cost»
alter table public.ventas_bc_producto add column if not exists ultimo_coste_directo numeric(12,2); -- «Last_Direct_Cost»
alter table public.ventas_bc_producto add column if not exists cant_pedido_venta numeric(12,2);  -- > 0 = unidad comprometida
alter table public.ventas_bc_producto add column if not exists cant_pedido_compra numeric(12,2);
alter table public.ventas_bc_producto add column if not exists con_salida boolean default false not null; -- vendida o consumida
alter table public.ventas_bc_producto add column if not exists visto_sync_at timestamptz;        -- última vez que llegó de BC
alter table public.ventas_bc_producto add column if not exists empresa text;                     -- empresa de BC donde está la unidad

-- ventas_producto (BC + altas manuales) se rehace con las columnas nuevas al final (los manuales las llevan vacías)
do $$
declare c record; lista text := ''; expr text;
  mapa jsonb := jsonb_build_object(
    'no', 'm.no', 'descripcion', '''Alta manual''', 'marca', 'm.marca', 'modelo', 'm.modelo', 'tipo', 'm.tipo',
    'carroceria', 'm.carroceria', 'distribucion', 'm.distribucion', 'chasis', 'm.chasis', 'temporada', 'm.temporada',
    'kilometros', 'm.kilometros', 'fecha_matriculacion', 'm.fecha_matriculacion', 'ubicacion', 'm.ubicacion',
    'bastidor', 'm.bastidor', 'matricula', 'm.matricula', 'codigo_ac', 'm.codigo_ac', 'inventario', '1',
    'precio_venta', 'm.precio_venta', 'bloqueado', '(m.baja or m.sustituido_por is not null)',
    'primera_vez', 'm.fecha_entrada', 'sincronizado_at', 'm.updated_at', 'con_salida', 'false');
begin
  for c in select a.attname, format_type(a.atttypid, a.atttypmod) as tipo
             from pg_attribute a where a.attrelid = 'public.ventas_bc_producto'::regclass and a.attnum > 0 and not a.attisdropped
            order by a.attnum loop
    expr := coalesce(mapa ->> c.attname, 'null');
    lista := lista || case when lista = '' then '' else ', ' end || format('(%s)::%s as %I', expr, c.tipo, c.attname);
  end loop;
  execute 'create or replace view public.ventas_producto with (security_invoker = true) as '
       || 'select p.* from public.ventas_bc_producto p union all select ' || lista || ' from public.ventas_vehiculo_manual m';
end $$;

-- 2. VEHÍCULOS A LA VENTA (regla nueva). Se rehace con las mismas columnas que ya tiene, en el mismo orden, y las
-- nuevas al final (así no hay que borrar las vistas que dependen de ella).
do $$
declare c record; lista text := ''; extra text := '';
  especiales jsonb := jsonb_build_object(
    'hq_codigo', 'hq.codigo', 'hq_estatus', 'hq.estatus', 'hq_fecha_entrada', 'hq.fecha_entrada',
    'comprometido_en', '(select o.numero from public.ventas_oportunidad o join public.ventas_fase f on f.id = o.fase_id'
      || ' where o.vehiculo_bc_no = p.no and not o.anulada and (f.compromiso or f.tipo = ''ganada'') limit 1)');
begin
  for c in select a.attname from pg_attribute a
            where a.attrelid = 'public.ventas_vehiculo_venta'::regclass and a.attnum > 0 and not a.attisdropped
            order by a.attnum loop
    lista := lista || case when lista = '' then '' else ', ' end
          || coalesce(especiales ->> c.attname, 'p.' || quote_ident(c.attname)) || ' as ' || quote_ident(c.attname);
  end loop;
  for c in select a.attname from pg_attribute a
            where a.attrelid = 'public.ventas_producto'::regclass and a.attnum > 0 and not a.attisdropped
              and a.attname not in (select b.attname from pg_attribute b
                                     where b.attrelid = 'public.ventas_vehiculo_venta'::regclass and b.attnum > 0)
            order by a.attnum loop
    extra := extra || ', p.' || quote_ident(c.attname);
  end loop;
  execute 'create or replace view public.ventas_vehiculo_venta with (security_invoker = true) as select ' || lista || extra || $v$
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
             -- Nuevo y ocasión (Jose 14/12/2026): sin salida, sin pedido de venta, y en stock o con temporada
             else not p.con_salida and coalesce(p.cant_pedido_venta, 0) <= 0
                  and (coalesce(p.inventario, 0) >= 1 or nullif(trim(p.temporada), '') is not null) end)$v$;
end $$;

-- 3. PARA REVISAR EN BC: nuevos sin inventario, sin salida ni pedido de venta y sin temporada
create or replace view public.ventas_vehiculo_revisar with (security_invoker = true) as
select p.no, p.descripcion, p.marca, p.modelo, p.tipo, p.grupo_contable, p.inventario, p.cant_pedido_compra,
       p.precio_venta, p.modificado_bc, p.primera_vez,
       'Sin temporada en BC: rellénala en BC o bloquea el producto' as motivo, p.empresa
  from public.ventas_bc_producto p
 where not p.bloqueado and lower(coalesce(p.tipo, '')) = 'nuevo'
   and not p.con_salida and coalesce(p.cant_pedido_venta, 0) <= 0
   and coalesce(p.inventario, 0) < 1 and nullif(trim(p.temporada), '') is null;
revoke all on public.ventas_vehiculo_revisar from anon;
grant select on public.ventas_vehiculo_revisar to authenticated;

-- 4. ESTADO DE LAS SINCRONIZACIONES
create table if not exists public.ventas_sync_estado (
  clave text not null,                  -- p. ej. 'bc_productos'
  ultimo_ok timestamptz,
  ultimo_intento timestamptz,
  ultimo_error text,
  detalle jsonb,
  constraint ventas_sync_estado_pkey primary key (clave)
);
alter table public.ventas_sync_estado enable row level security;
revoke all on public.ventas_sync_estado from anon;
drop policy if exists "ventas_sync_estado leer" on public.ventas_sync_estado;
create policy "ventas_sync_estado leer" on public.ventas_sync_estado for select to authenticated
  using ((select public.mi_rol()) in ('admin','comercial') or (select public.ventas_es_gestor()));

-- 5. CARGA DESDE LA EDGE FUNCTION ventas-bc-sync. p_filas: lista de autocaravanas tal como llegan de la página
-- Ficha_producto de BC (nombres de BC) + «Con_salida» calculado por la función. Solo la ejecuta service_role.
create or replace function public.ventas_bc_sync_productos(p_filas jsonb)
 returns jsonb
 language plpgsql
 security definer
 set search_path to 'public'
as $$
declare n integer; nb integer; r jsonb; ahora timestamptz := now();
begin
  if jsonb_typeof(p_filas) <> 'array' or jsonb_array_length(p_filas) = 0 then
    raise exception 'La sincronización no ha traído vehículos: no se cambia nada';
  end if;
  with x as (
    select trim(e ->> 'No') as no,
           nullif(trim(e ->> 'Description'), '') as descripcion,
           nullif(trim(e ->> 'Marca'), '') as marca,
           nullif(trim(e ->> 'Modelo'), '') as modelo,
           case upper(trim(e ->> 'Gen_Prod_Posting_Group')) when 'AC NUEVAS' then 'Nuevo' when 'AC ALQUILER' then 'Alquiler'
                when 'AC OCASION' then 'Ocasión' when 'AC OCASIÓN' then 'Ocasión' end as tipo,
           nullif(trim(e ->> 'Gen_Prod_Posting_Group'), '') as grupo_contable,
           nullif(trim(e ->> 'Tipo'), '') as carroceria,
           nullif(trim(e ->> 'Distribucion'), '') as distribucion,
           nullif(trim(e ->> 'Chasis'), '') as chasis,
           nullif(trim(e ->> 'DestinoPrevisto'), '') as destino_previsto,
           nullif(trim(e ->> 'Financiacion'), '') as financiacion,
           nullif(trim(e ->> 'Temporada'), '') as temporada,
           (e ->> 'Kilometros')::numeric as kilometros,
           nullif(nullif(e ->> 'Primera_matriculacion', ''), '0001-01-01')::date as fecha_matriculacion,   -- BC: 0001-01-01 = vacía
           nullif(trim(e ->> 'Ubicacion_Actual'), '') as ubicacion,
           nullif(trim(e ->> 'Url_HQ'), '') as url_hq,
           nullif(trim(e ->> 'No_Bastidor'), '') as bastidor,
           nullif(trim(e ->> 'Matricula'), '') as matricula,
           (e ->> 'Inventory')::numeric as inventario,
           (e ->> 'Unit_Price')::numeric as precio_venta,
           (e ->> 'Precio_oferta')::numeric as precio_oferta,
           (e ->> 'Unit_Cost')::numeric as coste_unitario,
           (e ->> 'Last_Direct_Cost')::numeric as ultimo_coste_directo,
           (e ->> 'Qty_on_Sales_Order')::numeric as cant_pedido_venta,
           (e ->> 'Qty_on_Purch_Order')::numeric as cant_pedido_compra,
           coalesce((e ->> 'Con_salida')::boolean, false) as con_salida,
           (coalesce(e ->> 'Blocked', 'false') = 'true' or coalesce(e ->> 'Sales_Blocked', 'false') = 'true') as bloqueado,
           nullif(nullif(e ->> 'Last_Date_Modified', ''), '0001-01-01')::date::timestamptz as modificado_bc,
           nullif(trim(e ->> 'Empresa'), '') as empresa
      from jsonb_array_elements(p_filas) e
     where coalesce(trim(e ->> 'No'), '') <> ''
  )
  insert into public.ventas_bc_producto as p (no, descripcion, marca, modelo, tipo, grupo_contable, carroceria, distribucion,
         chasis, destino_previsto, financiacion, temporada, kilometros, fecha_matriculacion, ubicacion, url_hq, bastidor,
         matricula, codigo_ac, inventario, precio_venta, precio_oferta, coste_unitario, ultimo_coste_directo,
         cant_pedido_venta, cant_pedido_compra, con_salida, bloqueado, modificado_bc, empresa, sincronizado_at, visto_sync_at)
  select no, descripcion, marca, modelo, tipo, grupo_contable, carroceria, distribucion, chasis, destino_previsto,
         financiacion, temporada, kilometros, fecha_matriculacion, ubicacion, url_hq, bastidor, matricula,
         case when no ~ '^(AC|CB)-' then no end,          -- CB- = alquiler de Costa Blanca (centro Alicante)
         inventario, precio_venta, precio_oferta, coste_unitario, ultimo_coste_directo, cant_pedido_venta,
         cant_pedido_compra, con_salida, bloqueado, modificado_bc, empresa, ahora, ahora
    from x
  on conflict (no) do update set
         descripcion = excluded.descripcion, marca = excluded.marca, modelo = excluded.modelo, tipo = excluded.tipo,
         grupo_contable = excluded.grupo_contable, carroceria = excluded.carroceria, distribucion = excluded.distribucion,
         chasis = excluded.chasis, destino_previsto = excluded.destino_previsto, financiacion = excluded.financiacion,
         temporada = excluded.temporada, kilometros = excluded.kilometros, fecha_matriculacion = excluded.fecha_matriculacion,
         ubicacion = excluded.ubicacion, url_hq = excluded.url_hq, bastidor = excluded.bastidor,
         matricula = excluded.matricula, codigo_ac = excluded.codigo_ac, inventario = excluded.inventario,
         precio_venta = excluded.precio_venta, precio_oferta = excluded.precio_oferta,
         coste_unitario = excluded.coste_unitario, ultimo_coste_directo = excluded.ultimo_coste_directo,
         cant_pedido_venta = excluded.cant_pedido_venta, cant_pedido_compra = excluded.cant_pedido_compra,
         con_salida = excluded.con_salida, bloqueado = excluded.bloqueado, modificado_bc = excluded.modificado_bc,
         empresa = excluded.empresa,
         sincronizado_at = ahora, visto_sync_at = ahora;   -- primera_vez no se toca
  get diagnostics n = row_count;
  -- Los que ya no llegan de BC (borrados o sin la marca «Caravana»): no se borran, se bloquean
  update public.ventas_bc_producto set bloqueado = true, sincronizado_at = ahora
   where not bloqueado and visto_sync_at is distinct from ahora;
  get diagnostics nb = row_count;
  r := public.ventas_modelos_desde_bc();
  insert into public.ventas_sync_estado as s (clave, ultimo_ok, ultimo_intento, ultimo_error, detalle)
  values ('bc_productos', ahora, ahora, null, jsonb_build_object('vehiculos', n, 'bloqueados_por_no_llegar', nb, 'modelos', r))
  on conflict (clave) do update set ultimo_ok = ahora, ultimo_intento = ahora, ultimo_error = null, detalle = excluded.detalle;
  return jsonb_build_object('vehiculos', n, 'bloqueados_por_no_llegar', nb, 'modelos', r);
end $$;

-- Si la Edge Function falla, deja constancia del error (sin tocar los vehículos)
create or replace function public.ventas_sync_error(p_clave text, p_error text)
 returns void
 language sql
 security definer
 set search_path to 'public'
as $$
  insert into public.ventas_sync_estado as s (clave, ultimo_intento, ultimo_error)
  values (p_clave, now(), left(p_error, 2000))
  on conflict (clave) do update set ultimo_intento = now(), ultimo_error = excluded.ultimo_error $$;

revoke all on function public.ventas_bc_sync_productos(jsonb), public.ventas_sync_error(text, text) from public, anon, authenticated;
grant execute on function public.ventas_bc_sync_productos(jsonb), public.ventas_sync_error(text, text) to service_role;
