-- ======================================================================
-- CRM de ventas AC-LLAR · sql/ventas_sandbox_30_alta_a_su_nombre.sql
-- SOLO SANDBOX («AC-LLAR Sandbox CRM»). Actualiza la sección 16 de sql/ventas.sql.
--
-- Para qué (Jose 14/12/2026): un comercial no puede crear una oportunidad
-- a nombre de otro. Admin, jefe de ventas y gerente (gestores) sí.
-- Qué toca: solo la función nuestra ventas_oportunidad_resp_valida (script 28).
-- Requisito: haber ejecutado el 28. Se puede ejecutar varias veces.
-- ======================================================================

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
  -- Un comercial solo da de alta oportunidades a su nombre (Jose 14/12/2026). Admin y gestores, a nombre de cualquiera.
  if tg_op = 'INSERT' and new.responsable_email is distinct from public.ventas_email()
     and (select public.mi_rol()) is distinct from 'admin' and not public.ventas_es_gestor() then
    raise exception 'Solo puedes dar de alta oportunidades a tu nombre; para asignarla a otro comercial, pide al jefe de ventas que la reasigne';
  end if;
  return new;
end $$;
