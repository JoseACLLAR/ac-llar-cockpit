-- ======================================================================
-- CRM de ventas AC-LLAR · sql/ventas_sandbox_28_responsables.sql
-- SOLO SANDBOX («AC-LLAR Sandbox CRM»). Es la sección 14 de sql/ventas.sql.
--
-- Para qué (prueba de Jose 14/12/2026): el desplegable de responsable solo
-- ofrecía a quien ya tenía oportunidades, y se podía escribir a mano
-- cualquier email (también uno mal escrito, y la oportunidad «se perdía»).
--   * ventas_responsables(): lista de responsables posibles (admin y
--     comercial de perfiles + gestores activos). Solo LEE perfiles.
--   * Trigger nuevo: al dar de alta o cambiar el responsable, tiene que
--     estar en esa lista.
-- Qué toca: solo objetos nuevos ventas_. No cambia perfiles, mi_rol() ni
-- ninguna policy. Se puede ejecutar varias veces.
-- ======================================================================

-- ----------------------------------------------------------------------
-- 14. RESPONSABLES POSIBLES (Jose 14/12/2026)
-- Lista de personas que pueden ser responsables de una oportunidad: rol
-- admin o comercial en perfiles, y gestores activos del CRM (jefe de
-- ventas y gerente). Solo LEE perfiles (no lo modifica): los comerciales
-- no pueden leer perfiles directamente, por eso es SECURITY DEFINER y
-- devuelve solo email y nombre.
-- El responsable que se elige debe estar en esa lista (trigger aparte, que
-- solo se comprueba al dar de alta o al cambiar de responsable).
-- ----------------------------------------------------------------------

create or replace function public.ventas_responsables()
 returns table (email text, nombre text)
 language sql
 stable
 security definer
 set search_path to 'public'
as $$
  select x.email, max(x.nombre) as nombre
    from (
      select p.email, p.nombre from public.perfiles p
       where p.rol in ('admin','comercial')
      union all
      select g.email, g.nombre from public.ventas_gestor g where g.activo
    ) x
   where (select public.mi_rol()) in ('admin','comercial') or (select public.ventas_es_gestor())
   group by x.email
   order by 1
$$;

create or replace function public.ventas_oportunidad_resp_valida()
 returns trigger
 language plpgsql
 set search_path to 'public'
as $$
begin
  if new.responsable_email is not null
     and (tg_op = 'INSERT' or old.responsable_email is distinct from new.responsable_email)
     and not exists (select 1 from public.ventas_responsables() r where r.email = new.responsable_email) then
    raise exception 'El responsable % no es un usuario del CRM de ventas (comercial, jefe de ventas, gerente o admin)', new.responsable_email;
  end if;
  return new;
end $$;

-- Se ejecuta después de ventas_oportunidad_reglas (orden alfabético), que ya pasa el email a minúsculas.
drop trigger if exists ventas_oportunidad_resp_valida on public.ventas_oportunidad;
create trigger ventas_oportunidad_resp_valida before insert or update on public.ventas_oportunidad
  for each row execute function public.ventas_oportunidad_resp_valida();

revoke execute on function public.ventas_responsables(), public.ventas_oportunidad_resp_valida() from anon, public;
grant execute on function public.ventas_responsables() to authenticated;
