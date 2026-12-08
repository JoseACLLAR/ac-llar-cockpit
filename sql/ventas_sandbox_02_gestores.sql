-- ======================================================================
-- CRM de ventas AC-LLAR · sql/ventas_sandbox_02_gestores.sql
-- SOLO SANDBOX: añade la sección 10 (gestores del CRM) al sandbox, donde
-- sql/ventas.sql ya se ejecutó antes de este cambio. Es idéntica a la
-- sección 10 de sql/ventas.sql. Solo CREATE de objetos ventas_ nuevos.
-- ======================================================================


-- ----------------------------------------------------------------------
-- 10. GESTORES DEL CRM (decisión de Jose 08/12/2026)
-- Control total del CRM de ventas para las personas de esta lista, sin
-- depender de su rol en perfiles (p. ej. Jose tiene rol taller en producción)
-- y sin tocar perfiles ni mi_rol(). Las policies de abajo son ADICIONALES:
-- en Postgres las policies permisivas se suman (OR) a las de la sección 9.
-- Los emails NO van en este archivo (repositorio público): se dan de alta
-- aparte, al aplicar en cada entorno, con un INSERT en ventas_gestor.
-- No se borra a nadie: se desactiva con activo = false.
-- ----------------------------------------------------------------------

create table public.ventas_gestor (
  email text not null,
  nombre text,
  activo boolean default true not null,
  created_at timestamptz default now() not null,
  created_by text,
  constraint ventas_gestor_pkey primary key (email),
  constraint ventas_gestor_email_check check (email = lower(trim(email)))
);

-- ¿El usuario conectado es gestor activo del CRM?
-- SECURITY DEFINER para poder leer la lista sin depender de sus propias policies.
create function public.ventas_es_gestor()
 returns boolean
 language sql
 stable
 security definer
 set search_path to 'public'
as $$
  select auth.uid() is not null and exists (
    select 1 from public.ventas_gestor g
     where g.activo and g.email = lower(auth.jwt() ->> 'email'))
$$;

alter table public.ventas_gestor enable row level security;

create policy "ventas_fase gestor leer" on public.ventas_fase for select to authenticated
  using ((select public.ventas_es_gestor()));
create policy "ventas_fase gestor crear" on public.ventas_fase for insert to authenticated
  with check ((select public.ventas_es_gestor()));
create policy "ventas_fase gestor editar" on public.ventas_fase for update to authenticated
  using ((select public.ventas_es_gestor())) with check ((select public.ventas_es_gestor()));

create policy "ventas_catalogo gestor leer" on public.ventas_catalogo for select to authenticated
  using ((select public.ventas_es_gestor()));
create policy "ventas_catalogo gestor crear" on public.ventas_catalogo for insert to authenticated
  with check ((select public.ventas_es_gestor()));
create policy "ventas_catalogo gestor editar" on public.ventas_catalogo for update to authenticated
  using ((select public.ventas_es_gestor())) with check ((select public.ventas_es_gestor()));

create policy "ventas_modelo gestor leer" on public.ventas_modelo for select to authenticated
  using ((select public.ventas_es_gestor()));
create policy "ventas_modelo gestor crear" on public.ventas_modelo for insert to authenticated
  with check ((select public.ventas_es_gestor()));
create policy "ventas_modelo gestor editar" on public.ventas_modelo for update to authenticated
  using ((select public.ventas_es_gestor())) with check ((select public.ventas_es_gestor()));

create policy "ventas_accion gestor leer" on public.ventas_accion for select to authenticated
  using ((select public.ventas_es_gestor()));
create policy "ventas_accion gestor crear" on public.ventas_accion for insert to authenticated
  with check ((select public.ventas_es_gestor()));
create policy "ventas_accion gestor editar" on public.ventas_accion for update to authenticated
  using ((select public.ventas_es_gestor())) with check ((select public.ventas_es_gestor()));

create policy "ventas_ficha gestor leer" on public.ventas_ficha for select to authenticated
  using ((select public.ventas_es_gestor()));
create policy "ventas_ficha gestor crear" on public.ventas_ficha for insert to authenticated
  with check ((select public.ventas_es_gestor()));
create policy "ventas_ficha gestor editar" on public.ventas_ficha for update to authenticated
  using ((select public.ventas_es_gestor())) with check ((select public.ventas_es_gestor()));

create policy "ventas_oportunidad gestor leer" on public.ventas_oportunidad for select to authenticated
  using ((select public.ventas_es_gestor()));
create policy "ventas_oportunidad gestor crear" on public.ventas_oportunidad for insert to authenticated
  with check ((select public.ventas_es_gestor()));
create policy "ventas_oportunidad gestor editar" on public.ventas_oportunidad for update to authenticated
  using ((select public.ventas_es_gestor())) with check ((select public.ventas_es_gestor()));

create policy "ventas_oferta gestor leer" on public.ventas_oferta for select to authenticated
  using ((select public.ventas_es_gestor()));
create policy "ventas_oferta gestor crear" on public.ventas_oferta for insert to authenticated
  with check ((select public.ventas_es_gestor()));
create policy "ventas_oferta gestor editar" on public.ventas_oferta for update to authenticated
  using ((select public.ventas_es_gestor())) with check ((select public.ventas_es_gestor()));

create policy "ventas_oportunidad_catalogo gestor leer" on public.ventas_oportunidad_catalogo for select to authenticated
  using ((select public.ventas_es_gestor()));
create policy "ventas_oportunidad_catalogo gestor crear" on public.ventas_oportunidad_catalogo for insert to authenticated
  with check ((select public.ventas_es_gestor()));
create policy "ventas_oportunidad_catalogo gestor quitar" on public.ventas_oportunidad_catalogo for delete to authenticated
  using ((select public.ventas_es_gestor()));

create policy "ventas_oportunidad_modelo gestor leer" on public.ventas_oportunidad_modelo for select to authenticated
  using ((select public.ventas_es_gestor()));
create policy "ventas_oportunidad_modelo gestor crear" on public.ventas_oportunidad_modelo for insert to authenticated
  with check ((select public.ventas_es_gestor()));
create policy "ventas_oportunidad_modelo gestor quitar" on public.ventas_oportunidad_modelo for delete to authenticated
  using ((select public.ventas_es_gestor()));

create policy "ventas_historial gestor leer" on public.ventas_historial for select to authenticated
  using ((select public.ventas_es_gestor()));

create policy "ventas_actividad gestor leer" on public.ventas_actividad for select to authenticated
  using ((select public.ventas_es_gestor()));
create policy "ventas_actividad gestor crear" on public.ventas_actividad for insert to authenticated
  with check ((select public.ventas_es_gestor()));

create policy "ventas_gestor gestor leer" on public.ventas_gestor for select to authenticated
  using ((select public.ventas_es_gestor()));
create policy "ventas_gestor gestor crear" on public.ventas_gestor for insert to authenticated
  with check ((select public.ventas_es_gestor()));
create policy "ventas_gestor gestor editar" on public.ventas_gestor for update to authenticated
  using ((select public.ventas_es_gestor())) with check ((select public.ventas_es_gestor()));

-- Lectura de la lista también para admin del cockpit
create policy "ventas_gestor admin leer" on public.ventas_gestor for select to authenticated
  using ((select public.mi_rol()) in ('admin'));

revoke all on public.ventas_gestor from anon;
revoke execute on function public.ventas_es_gestor() from anon;

-- Fin de la sección 10
