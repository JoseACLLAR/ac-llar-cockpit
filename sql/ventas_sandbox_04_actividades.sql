-- ======================================================================
-- CRM de ventas AC-LLAR · sql/ventas_sandbox_04_actividades.sql
-- SOLO SANDBOX («AC-LLAR Sandbox CRM»), SQL Editor. Cambios pedidos por Jose el 09/12/2026.
-- Ejecutar DESPUÉS de ventas_sandbox_03_cambios_catalogos.sql. Se puede ejecutar más de una vez.
--
-- Qué toca: SOLO objetos nuevos del CRM (ventas_actividad, ventas_accion, ventas_catalogo y
-- las funciones ventas_actividad_antes / ventas_actividad_despues). Nada del cockpit existente.
-- Avisos:
--   * Quita la columna «resultado_id» de ventas_actividad (se pierde el resultado de las
--     actividades de prueba ya registradas) y desactiva la lista «resultado_contacto».
--   * A las actividades de prueba ya registradas con contacto se les pone valoración
--     «indeterminado» (no se sabe cuál fue); las de intento quedan igual.
--
-- En producción no hace falta: sql/ventas.sql y sql/ventas_catalogos_propuesta.sql ya lo llevan.
-- ======================================================================

-- 1. Nueva acción «Dar por perdida» (vale como actividad y como próxima acción), antes de «Otros»
insert into public.ventas_accion (nombre, orden, permitir_actividad, permitir_proxima_accion)
select 'Dar por perdida', 12, true, true
 where not exists (select 1 from public.ventas_accion where nombre = 'Dar por perdida');
update public.ventas_accion set orden = 13 where nombre = 'Otros';

-- 2. Resultado: fuera (columna y lista)
alter table public.ventas_actividad drop column if exists resultado_id;
update public.ventas_catalogo set activo = false where lista = 'resultado_contacto';

-- 3. Valoración del contacto: positivo / indeterminado / negativo (intento = sin valoración)
alter table public.ventas_actividad add column if not exists valoracion text;
update public.ventas_actividad set valoracion = 'indeterminado' where contacto_efectivo and valoracion is null;
update public.ventas_actividad set valoracion = null where not contacto_efectivo and valoracion is not null;
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'ventas_actividad_valoracion_check') then
    alter table public.ventas_actividad add constraint ventas_actividad_valoracion_check check (
      (contacto_efectivo and valoracion in ('positivo','indeterminado','negativo'))
      or (not contacto_efectivo and valoracion is null));
  end if;
end $$;

-- 4. Funciones de actividad (sustituyen a las del 08/12; son del CRM, no del cockpit)
-- Antes de guardar (alta o edición): autor real, validaciones y regla «Sí, negativo».
create or replace function public.ventas_actividad_antes()
 returns trigger
 language plpgsql
 set search_path to 'public'
as $$
declare e text := public.ventas_email(); v_perdida bigint;
begin
  if tg_op = 'INSERT' then
    -- Autor real: el usuario conectado. Solo admin puede indicar otro (migración del Excel).
    if e is not null and ((select public.mi_rol()) is distinct from 'admin' or new.autor_email is null) then
      new.autor_email := e;
    end if;
    new.autor_email := lower(new.autor_email);
    new.created_at := now();
  else
    -- Al editar no cambian la oportunidad, el autor ni la fecha de registro.
    new.oportunidad_id := old.oportunidad_id;
    new.autor_email := old.autor_email;
    new.created_at := old.created_at;
  end if;
  -- Valoración del contacto (Jose 09/12/2026): intento = sin valoración.
  if not new.contacto_efectivo then new.valoracion := null; end if;
  if new.contacto_efectivo and new.valoracion is null then
    raise exception 'Indica cómo fue el contacto: positivo, indeterminado o negativo'; end if;
  -- «Sí, negativo» lleva aparejada la próxima acción «Dar por perdida»
  if new.valoracion = 'negativo' and new.proxima_accion_id is null then
    select a.id into v_perdida from public.ventas_accion a where a.nombre = 'Dar por perdida' and a.activo;
    if v_perdida is not null then
      new.proxima_accion_id := v_perdida;
      new.fecha_proxima_accion := coalesce(new.fecha_proxima_accion, now());
    end if;
  end if;
  if not exists (select 1 from public.ventas_accion a where a.id = new.accion_id and a.permitir_actividad) then
    raise exception 'La acción elegida no se permite como actividad'; end if;
  if new.proxima_accion_id is not null and not exists (
       select 1 from public.ventas_accion a where a.id = new.proxima_accion_id and a.permitir_proxima_accion) then
    raise exception 'La acción elegida no se permite como próxima acción'; end if;
  return new;
end $$;

-- Si la actividad indica próxima acción, se copia a la oportunidad, la registre quien la registre
-- (decisión de Jose 08/12/2026). El responsable NO cambia.
-- Solo se copia si es la actividad más reciente de la oportunidad (registrar o editar una antigua no
-- pisa la próxima acción vigente). Al editar, el cambio queda en ventas_historial (campo «actividad»).
create or replace function public.ventas_actividad_despues()
 returns trigger
 language plpgsql
 security definer
 set search_path to 'public'
as $$
declare
  v_ultima boolean := true;
  txt text;
begin
  -- Solo manda la actividad más reciente (por fecha): registrar o editar una antigua no pisa la vigente.
  select not exists (select 1 from public.ventas_actividad x
                      where x.oportunidad_id = new.oportunidad_id and x.id <> new.id
                        and (x.fecha, x.created_at) > (new.fecha, new.created_at)) into v_ultima;
  if tg_op = 'UPDATE' then
    if (old.proxima_accion_id is not distinct from new.proxima_accion_id
        and old.fecha_proxima_accion is not distinct from new.fecha_proxima_accion) then
      v_ultima := false;   -- no cambió la próxima acción: no se copia nada
    end if;
    txt := (select a.nombre from public.ventas_accion a where a.id = old.accion_id) || ' · ' ||
           case when old.contacto_efectivo then 'contacto ' || old.valoracion else 'intento' end ||
           coalesce(' · ' || old.comentario, '');
    insert into public.ventas_historial (oportunidad_id, autor_email, campo, valor_anterior, valor_nuevo)
    values (new.oportunidad_id, coalesce(public.ventas_email(), 'sistema'), 'actividad',
            to_char(old.fecha at time zone 'Europe/Madrid', 'DD/MM/YYYY HH24:MI') || ' ' || txt,
            to_char(new.fecha at time zone 'Europe/Madrid', 'DD/MM/YYYY HH24:MI') || ' ' ||
            (select a.nombre from public.ventas_accion a where a.id = new.accion_id) || ' · ' ||
            case when new.contacto_efectivo then 'contacto ' || new.valoracion else 'intento' end ||
            coalesce(' · ' || new.comentario, ''));
  end if;
  if v_ultima and (new.proxima_accion_id is not null or new.fecha_proxima_accion is not null) then
    update public.ventas_oportunidad o
       set accion_siguiente_id  = coalesce(new.proxima_accion_id, o.accion_siguiente_id),
           fecha_proxima_accion = coalesce(new.fecha_proxima_accion, o.fecha_proxima_accion)
     where o.id = new.oportunidad_id;
  end if;
  return null;
end $$;

-- 5. Los triggers ahora también actúan al EDITAR una actividad (se sustituyen, sin borrar nada)
create or replace trigger ventas_actividad_antes before insert or update on public.ventas_actividad
  for each row execute function public.ventas_actividad_antes();
create or replace trigger ventas_actividad_despues after insert or update on public.ventas_actividad
  for each row execute function public.ventas_actividad_despues();

-- 6. Permiso para editar actividades: el autor o admin, y los gestores del CRM
do $$ begin
  if not exists (select 1 from pg_policies where tablename = 'ventas_actividad' and policyname = 'ventas_actividad editar') then
    create policy "ventas_actividad editar" on public.ventas_actividad for update to authenticated
      using ((select public.mi_rol()) in ('admin')
             or ((select public.mi_rol()) in ('comercial') and autor_email = (select public.ventas_email())))
      with check ((select public.mi_rol()) in ('admin','comercial'));
  end if;
  if not exists (select 1 from pg_policies where tablename = 'ventas_actividad' and policyname = 'ventas_actividad gestor editar') then
    create policy "ventas_actividad gestor editar" on public.ventas_actividad for update to authenticated
      using ((select public.ventas_es_gestor())) with check ((select public.ventas_es_gestor()));
  end if;
end $$;

-- COMPROBACIÓN: acciones activas en orden y columnas de ventas_actividad
select nombre, orden from public.ventas_accion where activo order by orden;
select column_name from information_schema.columns
 where table_schema = 'public' and table_name = 'ventas_actividad' order by ordinal_position;
