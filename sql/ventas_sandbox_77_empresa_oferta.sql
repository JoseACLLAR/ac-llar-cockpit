-- ======================================================================
-- CRM de ventas AC-LLAR · script SANDBOX 77 (= sección 63 de sql/ventas.sql)
-- SOLO SANDBOX, SQL Editor. 24/12/2026. Requiere los scripts anteriores (hasta 76).
-- ======================================================================
-- DOCUMENTO DE LA OFERTA (Jose 24/12/2026):
--  · Tabla nueva ventas_empresa_doc: datos de la empresa que emite la oferta (LIBERTY ROAD / AC-LLAR Costa Blanca),
--    uno por empresa de BC. Se rellenan en Parámetros (solo Dirección); todos los usuarios del CRM los leen.
--  · Parámetro nuevo oferta_validez_dias = 30 (validez de la oferta; con campaña, hasta el fin de la campaña).
-- Solo objetos nuevos del CRM de ventas. Nada del compañero. Se puede repetir.
-- ======================================================================

create table if not exists public.ventas_empresa_doc (
  empresa text not null,              -- 'produccion' (LIBERTY ROAD, empresa AC-LLAR PRODUCCION de BC) o 'costa_blanca'
  razon_social text,
  nombre_comercial text,
  cif text,
  domicilio text,
  cp text,
  localidad text,
  provincia text,
  telefono text,
  email text,
  web text,
  registro text,                      -- datos del Registro Mercantil (pie del documento)
  updated_at timestamptz default now() not null,
  updated_by text,
  constraint ventas_empresa_doc_pkey primary key (empresa)
);
alter table public.ventas_empresa_doc enable row level security;
revoke all on public.ventas_empresa_doc from anon;
grant select, insert, update on public.ventas_empresa_doc to authenticated;
drop policy if exists "ventas_empresa_doc leer" on public.ventas_empresa_doc;
create policy "ventas_empresa_doc leer" on public.ventas_empresa_doc for select to authenticated
  using ((select public.mi_rol()) in ('admin','comercial') or (select public.ventas_es_gestor()));
drop policy if exists "ventas_empresa_doc crear" on public.ventas_empresa_doc;
create policy "ventas_empresa_doc crear" on public.ventas_empresa_doc for insert to authenticated
  with check ((select public.ventas_fija_objetivos()));
drop policy if exists "ventas_empresa_doc editar" on public.ventas_empresa_doc;
create policy "ventas_empresa_doc editar" on public.ventas_empresa_doc for update to authenticated
  using ((select public.ventas_fija_objetivos())) with check ((select public.ventas_fija_objetivos()));

insert into public.ventas_empresa_doc (empresa) values ('produccion'), ('costa_blanca')
on conflict (empresa) do nothing;

insert into public.ventas_parametro (clave, valor, descripcion)
values ('oferta_validez_dias', 30, 'Días de validez de la oferta (con campaña, hasta el fin de la campaña)')
on conflict (clave) do nothing;
