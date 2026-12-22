-- ======================================================================
-- CRM de ventas AC-LLAR · script SANDBOX 59 (= sección 45 de sql/ventas.sql)
-- SOLO SANDBOX, SQL Editor. 22/12/2026. Requiere los scripts anteriores (hasta 58).
-- ======================================================================
-- PARÁMETROS PARA LA CONFECCIÓN DE OFERTAS (Jose 22/12/2026), en la pestaña nueva «Parámetros»:
--   * mano de obra: tarifa por hora que se cobra al cliente (45 €) y coste por hora del taller (20 €), editables
--     también en cada oferta;
--   * IEDMT por comunidad autónoma (tabla nueva ventas_iedmt_ccaa): tipo por tramo de CO2; a un cliente de esa
--     comunidad se le aplica el suyo. Los vehículos de alquiler los paga AC-LLAR: siempre Comunitat Valenciana;
--   * promociones del fabricante (tabla nueva ventas_promocion): % o importe sobre la factura de compra y parte que
--     se repercute al cliente. Las mantienen Dirección (gerente, responsable del CRM o administrador).
-- Qué toca (todo nuestro, prefijo ventas_; nada del cockpit): 2 filas nuevas en ventas_parametro, 2 tablas nuevas
-- con RLS (leen admin, comerciales y gestores; escribe Dirección = ventas_fija_objetivos()) y su historial en
-- ventas_parametro_historial. No borra ni cambia datos. Se puede repetir.
-- Tipos de IEDMT 2026 tomados de guiafiscal.es (actualizado 11/11/2026; Ley 38/1992 art. 70 y art. 51 Ley 22/2009).
-- Navarra y País Vasco tienen régimen foral: quedan con los tipos estatales hasta que se confirmen.
-- ======================================================================

-- ---------------------------------------------------------------- 1. Mano de obra
insert into public.ventas_parametro (clave, valor, descripcion) values
  ('mo_tarifa_hora', 45, 'Mano de obra: precio por hora que se cobra al cliente'),
  ('mo_coste_hora',  20, 'Mano de obra: coste por hora del taller')
on conflict (clave) do nothing;

-- ---------------------------------------------------------------- 2. IEDMT por comunidad autónoma
create table if not exists public.ventas_iedmt_ccaa (
  ccaa text not null,                      -- nombre de la comunidad autónoma o ciudad autónoma
  tramo1 numeric(6,4) not null default 0,  -- hasta 120 g/km de CO2
  tramo2 numeric(6,4) not null,            -- más de 120 y menos de 160
  tramo3 numeric(6,4) not null,            -- de 160 a menos de 200
  tramo4 numeric(6,4) not null,            -- 200 g/km o más (autocaravanas, casi siempre)
  orden smallint not null default 100,
  nota text,
  updated_at timestamptz default now() not null,
  updated_by text,
  constraint ventas_iedmt_ccaa_pkey primary key (ccaa)
);
insert into public.ventas_iedmt_ccaa (ccaa, tramo1, tramo2, tramo3, tramo4, orden, nota) values
  ('Comunitat Valenciana',      0, 0.0475, 0.0975, 0.1600,  1, 'Por defecto. Alquiler: siempre esta (lo paga AC-LLAR)'),
  ('Andalucía',                 0, 0.0475, 0.0975, 0.1690, 10, null),
  ('Aragón',                    0, 0.0475, 0.0975, 0.1475, 10, null),
  ('Asturias',                  0, 0.0475, 0.0975, 0.1600, 10, null),
  ('Illes Balears',             0, 0.0475, 0.0975, 0.1600, 10, null),
  ('Canarias',                  0, 0.0375, 0.0875, 0.1375, 10, null),
  ('Cantabria',                 0, 0.0475, 0.0975, 0.1500, 10, null),
  ('Castilla-La Mancha',        0, 0.0475, 0.0975, 0.1475, 10, null),
  ('Castilla y León',           0, 0.0475, 0.0975, 0.1475, 10, null),
  ('Cataluña',                  0, 0.0475, 0.0975, 0.1600, 10, null),
  ('Extremadura',               0, 0.0475, 0.0975, 0.1475, 10, null),
  ('Galicia',                   0, 0.0475, 0.0975, 0.1475, 10, null),
  ('La Rioja',                  0, 0.0475, 0.0975, 0.1475, 10, null),
  ('Comunidad de Madrid',       0, 0.0475, 0.0975, 0.1475, 10, null),
  ('Región de Murcia',          0, 0.0475, 0.0975, 0.1590, 10, null),
  ('Navarra',                   0, 0.0475, 0.0975, 0.1475, 10, 'Régimen foral: tipos estatales, sin confirmar'),
  ('País Vasco',                0, 0.0475, 0.0975, 0.1475, 10, 'Régimen foral: tipos estatales, sin confirmar'),
  ('Ceuta',                     0, 0,      0,      0,      20, null),
  ('Melilla',                   0, 0,      0,      0,      20, null)
on conflict (ccaa) do nothing;

-- ---------------------------------------------------------------- 3. Promociones del fabricante
create table if not exists public.ventas_promocion (
  id bigint generated always as identity not null,
  nombre text not null,                    -- Alquiladores, Benidays, Feria Caravaning, Feria de Barcelona…
  tipo text not null default 'pct',        -- 'pct' = % sobre la factura de compra · 'importe' = euros fijos
  valor numeric(12,4),                     -- 0,03 = 3 % · o el importe; vacío = cifra por determinar
  repercusion numeric(6,4),                -- parte que se repercute al cliente (0,90 = 90 %); vacío = por determinar
  marcas text,                             -- marcas a las que aplica, separadas por «;» (vacío = todas)
  desde date,
  hasta date,
  activa boolean not null default true,
  nota text,
  updated_at timestamptz default now() not null,
  updated_by text,
  constraint ventas_promocion_pkey primary key (id),
  constraint ventas_promocion_nombre_key unique (nombre),
  constraint ventas_promocion_tipo_check check (tipo in ('pct', 'importe'))
);
insert into public.ventas_promocion (nombre, tipo, valor, repercusion, nota) values
  ('Alquiladores',       'pct', 0.03, null, '3 % sobre la factura de compra'),
  ('Benidays',           'pct', null, null, 'Cifra por determinar'),
  ('Feria Caravaning',   'pct', null, null, 'Cifra por determinar'),
  ('Feria de Barcelona', 'pct', null, null, 'Cifra por determinar')
on conflict (nombre) do nothing;

-- ---------------------------------------------------------------- 4. Permisos e historial
do $$ declare t text; begin
  foreach t in array array['ventas_iedmt_ccaa','ventas_promocion'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon', t);
    execute format('grant select, insert, update, delete on public.%I to authenticated', t);
    execute format('drop policy if exists "%s leer" on public.%I', t, t);
    execute format('create policy "%s leer" on public.%I for select to authenticated using ((select public.mi_rol()) in (''admin'',''comercial'') or (select public.ventas_es_gestor()))', t, t);
    execute format('drop policy if exists "%s direccion crear" on public.%I', t, t);
    execute format('create policy "%s direccion crear" on public.%I for insert to authenticated with check ((select public.ventas_fija_objetivos()))', t, t);
    execute format('drop policy if exists "%s direccion editar" on public.%I', t, t);
    execute format('create policy "%s direccion editar" on public.%I for update to authenticated using ((select public.ventas_fija_objetivos())) with check ((select public.ventas_fija_objetivos()))', t, t);
    execute format('drop policy if exists "%s direccion borrar" on public.%I', t, t);
    execute format('create policy "%s direccion borrar" on public.%I for delete to authenticated using ((select public.ventas_fija_objetivos()))', t, t);
  end loop;
end $$;

create or replace function public.ventas_parametro_traza2()
 returns trigger language plpgsql security definer set search_path to 'public'
as $$
declare o jsonb := case when tg_op <> 'INSERT' then to_jsonb(old) end; n jsonb;
begin
  if tg_op <> 'DELETE' then new.updated_at := now(); new.updated_by := public.ventas_email(); n := to_jsonb(new); end if;
  insert into public.ventas_parametro_historial (tabla, clave, autor_email, valor_anterior, valor_nuevo)
  values (tg_table_name, coalesce(n ->> 'ccaa', o ->> 'ccaa', n ->> 'nombre', o ->> 'nombre', '?'),
          coalesce(public.ventas_email(), 'sistema'),
          (o - 'updated_at' - 'updated_by')::text, (n - 'updated_at' - 'updated_by')::text);
  return case when tg_op = 'DELETE' then old else new end;
end $$;
revoke execute on function public.ventas_parametro_traza2() from public, anon;
do $$ declare t text; begin
  foreach t in array array['ventas_iedmt_ccaa','ventas_promocion'] loop
    execute format('drop trigger if exists %I on public.%I', t || '_traza', t);
    execute format('create trigger %I before insert or update or delete on public.%I for each row execute function public.ventas_parametro_traza2()', t || '_traza', t);
  end loop;
end $$;
