-- ======================================================================
-- CRM de ventas AC-LLAR · script SANDBOX 66 (= sección 52 de sql/ventas.sql)
-- SOLO SANDBOX, SQL Editor. 24/12/2026. Requiere los scripts anteriores (hasta 65).
-- ======================================================================
-- VARIOS RESPONSABLES POR OPORTUNIDAD (Jose 23/12/2026, aprobado en tarjeta):
--   · El principal sigue siendo ventas_oportunidad.responsable_email (listados, objetivos, agenda).
--   · Corresponsables en la tabla nueva ventas_oportunidad_responsable. Los añade o quita el jefe de ventas y
--     superiores (ventas_es_gestor()) o el administrador; un comercial no.
--   · Los corresponsables editan la oportunidad como el principal (ventas_puede_editar y policy nueva).
--   · Reparto de la comisión congelada y de la aportación a objetivos: a partes iguales; Dirección (gerente,
--     responsable del CRM, admin) puede poner otro % por persona. Vista ventas_comision_reparto.
--   · Con la oportunidad Facturada o Ganada, el reparto solo lo cambia Dirección.
-- Lo que se toca de lo existente (todo nuestro, prefijo ventas_): se sustituye ventas_puede_editar() y
-- ventas_comision_simular() por versiones que también aceptan al corresponsable; policies nuevas en
-- ventas_oportunidad y ventas_comision. La tabla ventas_comision y el congelado NO cambian.
-- Se puede repetir.
-- ======================================================================

create table if not exists public.ventas_oportunidad_responsable (
  oportunidad_id uuid not null references public.ventas_oportunidad(id) on delete cascade,
  email text not null,
  porcentaje numeric(5,2) check (porcentaje is null or (porcentaje >= 0 and porcentaje <= 100)),
  created_at timestamptz default now() not null,
  created_by text,
  constraint ventas_oportunidad_responsable_pkey primary key (oportunidad_id, email)
);
alter table public.ventas_oportunidad_responsable enable row level security;
revoke all on public.ventas_oportunidad_responsable from anon;
grant select, insert, update, delete on public.ventas_oportunidad_responsable to authenticated;

drop policy if exists "ventas_oportunidad_responsable leer" on public.ventas_oportunidad_responsable;
create policy "ventas_oportunidad_responsable leer" on public.ventas_oportunidad_responsable for select to authenticated
  using ((select public.mi_rol()) in ('admin','comercial'));
drop policy if exists "ventas_oportunidad_responsable crear" on public.ventas_oportunidad_responsable;
create policy "ventas_oportunidad_responsable crear" on public.ventas_oportunidad_responsable for insert to authenticated
  with check ((select public.mi_rol()) = 'admin' or (select public.ventas_es_gestor()));
drop policy if exists "ventas_oportunidad_responsable editar" on public.ventas_oportunidad_responsable;
create policy "ventas_oportunidad_responsable editar" on public.ventas_oportunidad_responsable for update to authenticated
  using ((select public.mi_rol()) = 'admin' or (select public.ventas_es_gestor()))
  with check ((select public.mi_rol()) = 'admin' or (select public.ventas_es_gestor()));
drop policy if exists "ventas_oportunidad_responsable borrar" on public.ventas_oportunidad_responsable;
create policy "ventas_oportunidad_responsable borrar" on public.ventas_oportunidad_responsable for delete to authenticated
  using ((select public.mi_rol()) = 'admin' or (select public.ventas_es_gestor()));

-- Reglas: email del CRM, distinto del principal; % solo Dirección; vendida (Facturada/Ganada) solo Dirección; historial
create or replace function public.ventas_oportunidad_responsable_reglas()
 returns trigger language plpgsql security definer set search_path to 'public'
as $$
declare r record; o public.ventas_oportunidad; f public.ventas_fase; dir boolean; e text := coalesce(public.ventas_email(), 'sistema');
begin
  r := case when tg_op = 'DELETE' then old else new end;
  select * into o from public.ventas_oportunidad where id = r.oportunidad_id;
  select * into f from public.ventas_fase where id = o.fase_id;
  dir := auth.uid() is null or coalesce((select public.mi_rol()) = 'admin', false) or coalesce(public.ventas_fija_objetivos(), false);
  if not dir and (f.clave = 'facturada' or f.tipo = 'ganada') then
    raise exception 'La oportunidad ya está facturada: el reparto entre responsables solo lo cambia Dirección';
  end if;
  if tg_op <> 'DELETE' then
    new.email := lower(trim(new.email));
    if new.email = lower(coalesce(o.responsable_email, '')) then
      raise exception 'Ya es el responsable principal de la oportunidad';
    end if;
    if not exists (select 1 from public.ventas_responsables() x where x.email = new.email) then
      raise exception '% no es un usuario del CRM de ventas', new.email;
    end if;
    if not dir and new.porcentaje is distinct from (case when tg_op = 'UPDATE' then old.porcentaje end) then
      raise exception 'El %% de reparto solo lo cambia Dirección (gerente, responsable del CRM o administrador)';
    end if;
    if tg_op = 'INSERT' then new.created_by := e; end if;
  end if;
  insert into public.ventas_historial (oportunidad_id, autor_email, campo, valor_anterior, valor_nuevo)
  values (r.oportunidad_id, e, 'corresponsable',
          case when tg_op <> 'INSERT' then old.email || coalesce(' (' || old.porcentaje || ' %)', '') end,
          case when tg_op <> 'DELETE' then new.email || coalesce(' (' || new.porcentaje || ' %)', '') end);
  return case when tg_op = 'DELETE' then old else new end;
end $$;
drop trigger if exists ventas_oportunidad_responsable_reglas on public.ventas_oportunidad_responsable;
create trigger ventas_oportunidad_responsable_reglas before insert or update or delete on public.ventas_oportunidad_responsable
  for each row execute function public.ventas_oportunidad_responsable_reglas();
revoke execute on function public.ventas_oportunidad_responsable_reglas() from public, anon;

-- ¿Es el usuario conectado corresponsable de la oportunidad?
create or replace function public.ventas_es_corresponsable(p_oportunidad uuid)
 returns boolean language sql stable security definer set search_path to 'public'
as $$
  select exists (select 1 from public.ventas_oportunidad_responsable r
                  where r.oportunidad_id = p_oportunidad and r.email = public.ventas_email())
$$;
revoke execute on function public.ventas_es_corresponsable(uuid) from public, anon;
grant execute on function public.ventas_es_corresponsable(uuid) to authenticated;

-- Editar: admin, el comercial responsable o un corresponsable (misma firma; la usan las policies de las tablas hijas)
create or replace function public.ventas_puede_editar(p_oportunidad uuid)
 returns boolean
 language sql
 stable
 set search_path to 'public'
as $$
  select exists (
    select 1 from public.ventas_oportunidad o
     where o.id = p_oportunidad
       and ((select public.mi_rol()) = 'admin'
            or ((select public.mi_rol()) = 'comercial'
                and (o.responsable_email = (select public.ventas_email()) or public.ventas_es_corresponsable(o.id)))))
$$;

drop policy if exists "ventas_oportunidad corresponsable editar" on public.ventas_oportunidad;
create policy "ventas_oportunidad corresponsable editar" on public.ventas_oportunidad for update to authenticated
  using ((select public.mi_rol()) = 'comercial' and public.ventas_es_corresponsable(id))
  with check ((select public.mi_rol()) = 'comercial');

-- Comisión congelada: el corresponsable también la ve (la restrictiva «visibles» sigue mandando)
drop policy if exists "ventas_comision corresponsable" on public.ventas_comision;
create policy "ventas_comision corresponsable" on public.ventas_comision for select to authenticated
  using ((select public.mi_rol()) = 'comercial' and public.ventas_es_corresponsable(oportunidad_id));

-- Comisión estimada: también el corresponsable (ve la total; la pantalla le muestra su parte)
create or replace function public.ventas_comision_simular(p_op uuid, p_precio_sin_iva numeric, p_vehiculo text)
 returns jsonb language plpgsql stable security definer set search_path to 'public'
as $$
declare resp text;
begin
  select responsable_email into resp from public.ventas_oportunidad where id = p_op;
  if auth.uid() is null or not (coalesce((select public.mi_rol()) = 'admin', false) or coalesce(public.ventas_fija_objetivos(), false)
                                or ((lower(resp) = public.ventas_email() or public.ventas_es_corresponsable(p_op)) and (select public.mi_rol()) = 'comercial')) then
    return jsonb_build_object('aplica', false, 'motivo', 'Solo los responsables de la oportunidad, y Dirección ven la comisión');
  end if;
  if not public.ventas_comisiones_visibles() then
    return jsonb_build_object('aplica', false, 'oculta', true, 'motivo', 'Comisiones en revisión: de momento solo las ve Dirección');
  end if;
  return public.ventas_comision_calc(p_op, p_precio_sin_iva, p_vehiculo);
end $$;

-- Reparto de cada oportunidad: principal + corresponsables. Sin % puestos: a partes iguales. Con % en los
-- corresponsables: el principal se queda con el resto hasta 100.
create or replace view public.ventas_oportunidad_reparto with (security_invoker = true) as
with c as (
  select r.oportunidad_id, count(*) as n, sum(r.porcentaje) as suma, bool_or(r.porcentaje is not null) as con_pct
    from public.ventas_oportunidad_responsable r group by r.oportunidad_id)
select o.id as oportunidad_id, lower(o.responsable_email) as email, true as principal,
       case when c.con_pct then greatest(0, 100 - coalesce(c.suma, 0)) else round(100.0 / (c.n + 1), 4) end as porcentaje
  from public.ventas_oportunidad o join c on c.oportunidad_id = o.id
union all
select r.oportunidad_id, r.email, false,
       case when c.con_pct then coalesce(r.porcentaje, 0) else round(100.0 / (c.n + 1), 4) end
  from public.ventas_oportunidad_responsable r join c on c.oportunidad_id = r.oportunidad_id;
revoke all on public.ventas_oportunidad_reparto from anon;
grant select on public.ventas_oportunidad_reparto to authenticated;

-- Comisión congelada repartida (solo las oportunidades con corresponsables; las demás, 100 % del principal)
create or replace view public.ventas_comision_reparto with (security_invoker = true) as
select k.oportunidad_id, k.fecha, k.vehiculo_bc_no, p.email, p.principal, p.porcentaje,
       round(k.comision_total * p.porcentaje / 100, 2) as importe
  from public.ventas_comision k
  join public.ventas_oportunidad_reparto p on p.oportunidad_id = k.oportunidad_id;
revoke all on public.ventas_comision_reparto from anon;
grant select on public.ventas_comision_reparto to authenticated;
