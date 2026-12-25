-- ======================================================================
-- CRM de ventas AC-LLAR · script SANDBOX 84 (= sección 70 de sql/ventas.sql)
-- SOLO SANDBOX, SQL Editor. 25/12/2026. Requiere los scripts anteriores.
-- ======================================================================
-- ENTRADAS: SOLICITUDES DE LA WEB EN UNA BANDEJA COMÚN (Jose 25/12/2026, tarjeta: «Bandeja común»):
--  · El formulario de la web llega por correo al buzón de ventas. La Edge Function ventas-entrada-correo lo lee (solo
--    lectura) y guarda cada solicitud aquí. Pantalla «Entradas» del CRM.
--  · La coge el primer comercial libre y la oportunidad queda a su nombre; jefe, gerente y admin pueden crearla a
--    nombre de otro. Las altas las hace siempre una persona: NO se toca ninguna regla ni trigger existente.
--  · «No es venta» la descarta con motivo, sin borrar; se puede recuperar.
--  · Si el cliente ya tiene una oportunidad abierta, el mensaje se añade como actividad de esa oportunidad.
-- La tabla solo se lee desde la pantalla; se escribe con funciones. No se guarda la IP del visitante.
-- PENDIENTE DE DECISIÓN de Jose: cuánto tiempo se guardan los datos de las que no son venta (hoy no se borra nada).
-- Solo objetos nuevos del CRM de ventas. Nada del compañero. Se puede repetir.
-- ======================================================================

create table if not exists public.ventas_entrada (
  id uuid default gen_random_uuid() not null,
  origen text default 'web' not null,
  ref text not null,                       -- identificador del correo: evita guardar dos veces el mismo
  recibido_at timestamptz not null,
  pagina text,                             -- página de la web desde la que se envió
  de_vehiculo boolean default false not null,  -- viene de la página de un vehículo en venta
  vehiculo_txt text,                       -- modelo que miraba, sacado de la dirección de la página
  nombre text,
  telefono text,
  email text,
  provincia text,
  localidad text,
  cp text,
  mensaje text,
  leido boolean default true not null,     -- falso: el formato no se reconoció y «mensaje» lleva el texto completo
  estado text default 'pendiente' not null,
  cogida_por text,                         -- quién la tiene abierta ahora (caduca a los 15 minutos)
  cogida_at timestamptz,
  oportunidad_id uuid,
  motivo text,                             -- por qué no es venta
  resuelta_por text,
  resuelta_at timestamptz,
  created_at timestamptz default now() not null,
  constraint ventas_entrada_pkey primary key (id),
  constraint ventas_entrada_ref_key unique (ref),
  constraint ventas_entrada_op_fkey foreign key (oportunidad_id) references public.ventas_oportunidad(id),
  constraint ventas_entrada_estado_check check (estado in ('pendiente', 'oportunidad', 'descartada')),
  constraint ventas_entrada_motivo_check check (motivo in ('alquiler', 'taller', 'publicidad', 'otro')),
  constraint ventas_entrada_cierre_check check ((estado = 'oportunidad') = (oportunidad_id is not null)
                                                and (estado = 'descartada') = (motivo is not null))
);
create index if not exists ventas_entrada_estado_idx on public.ventas_entrada (estado, recibido_at);
alter table public.ventas_entrada enable row level security;
revoke all on public.ventas_entrada from anon, authenticated;
grant select on public.ventas_entrada to authenticated;
drop policy if exists "ventas_entrada leer" on public.ventas_entrada;
create policy "ventas_entrada leer" on public.ventas_entrada for select to authenticated
  using ((select public.mi_rol()) in ('admin','comercial') or (select public.ventas_es_gestor()));

-- 1. CARGA DESDE LA EDGE FUNCTION (solo service_role). Inserta las nuevas; las que ya están no se tocan.
create or replace function public.ventas_entradas_cargar(p_filas jsonb)
 returns jsonb language plpgsql security definer set search_path to 'public'
as $$
declare n int;
begin
  insert into public.ventas_entrada (ref, recibido_at, pagina, de_vehiculo, vehiculo_txt, nombre, telefono, email, provincia,
                                     localidad, cp, mensaje, leido)
  select e ->> 'ref', (e ->> 'recibido_at')::timestamptz, left(e ->> 'pagina', 500), coalesce((e ->> 'de_vehiculo')::boolean, false),
         left(e ->> 'vehiculo_txt', 200), left(e ->> 'nombre', 200), left(e ->> 'telefono', 60), left(e ->> 'email', 200),
         left(e ->> 'provincia', 100), left(e ->> 'localidad', 100), left(e ->> 'cp', 20), left(e ->> 'mensaje', 8000),
         coalesce((e ->> 'leido')::boolean, false)
    from jsonb_array_elements(coalesce(p_filas, '[]'::jsonb)) e
   where nullif(trim(e ->> 'ref'), '') is not null and (e ->> 'recibido_at') is not null
  on conflict (ref) do nothing;
  get diagnostics n = row_count;
  insert into public.ventas_sync_estado as s (clave, ultimo_ok, ultimo_intento, ultimo_error, detalle)
  values ('correo_web', now(), now(), null, jsonb_build_object('leidos', jsonb_array_length(coalesce(p_filas, '[]'::jsonb)), 'nuevos', n))
  on conflict (clave) do update set ultimo_ok = now(), ultimo_intento = now(), ultimo_error = null, detalle = excluded.detalle;
  return jsonb_build_object('leidos', jsonb_array_length(coalesce(p_filas, '[]'::jsonb)), 'nuevos', n);
end $$;
revoke execute on function public.ventas_entradas_cargar(jsonb) from public, anon, authenticated;
grant execute on function public.ventas_entradas_cargar(jsonb) to service_role;

-- 2. COGER: mientras alguien la atiende, nadie más puede (evita dos oportunidades de la misma solicitud).
create or replace function public.ventas_entrada_coger(p_ids uuid[])
 returns void language plpgsql security definer set search_path to 'public'
as $$
declare yo text := public.ventas_email(); r record; n int := 0;
begin
  if auth.uid() is null or yo is null
     or not (coalesce((select public.mi_rol()) in ('admin', 'comercial'), false) or public.ventas_es_gestor()) then
    raise exception 'No tienes permiso para atender entradas'; end if;
  for r in select * from public.ventas_entrada where id = any(p_ids) order by id for update loop
    n := n + 1;
    if r.estado <> 'pendiente' then
      raise exception 'Esta solicitud ya la ha atendido %', coalesce(r.resuelta_por, 'otra persona'); end if;
    if r.cogida_por is distinct from yo and r.cogida_por is not null and r.cogida_at > now() - interval '15 minutes' then
      raise exception 'Esta solicitud la está atendiendo %', r.cogida_por; end if;
  end loop;
  if n = 0 or n <> (select count(distinct x) from unnest(p_ids) x) then raise exception 'Solicitud no encontrada'; end if;
  update public.ventas_entrada set cogida_por = yo, cogida_at = now() where id = any(p_ids);
end $$;

-- 3. SOLTAR: se cierra el alta sin guardar.
create or replace function public.ventas_entrada_soltar(p_ids uuid[])
 returns void language sql security definer set search_path to 'public'
as $$
  update public.ventas_entrada set cogida_por = null, cogida_at = null
   where id = any(p_ids) and estado = 'pendiente' and cogida_por = public.ventas_email() $$;

-- 4. ENLAZAR con la oportunidad recién creada.
create or replace function public.ventas_entrada_enlazar(p_ids uuid[], p_op uuid)
 returns void language plpgsql security definer set search_path to 'public'
as $$
begin
  perform public.ventas_entrada_coger(p_ids);
  if not exists (select 1 from public.ventas_oportunidad where id = p_op and not anulada) then
    raise exception 'Oportunidad no encontrada'; end if;
  update public.ventas_entrada set estado = 'oportunidad', oportunidad_id = p_op, resuelta_por = public.ventas_email(),
         resuelta_at = now(), cogida_por = null, cogida_at = null
   where id = any(p_ids);
end $$;

-- 5. AÑADIR a una oportunidad que ya está abierta: una actividad con el mensaje y «Contestar» como próxima acción.
--    El responsable y la fase no cambian.
create or replace function public.ventas_entrada_anadir(p_ids uuid[], p_op uuid)
 returns void language plpgsql security definer set search_path to 'public'
as $$
declare txt text;
begin
  perform public.ventas_entrada_coger(p_ids);
  if not exists (select 1 from public.ventas_oportunidad o join public.ventas_fase f on f.id = o.fase_id
                  where o.id = p_op and not o.anulada and f.tipo in ('abierta', 'aplazada')) then
    raise exception 'Esa oportunidad ya no está abierta'; end if;
  select string_agg('Solicitud por la web (' || to_char(e.recibido_at at time zone 'Europe/Madrid', 'DD/MM/YYYY HH24:MI') || ')'
                    || coalesce(' · ' || e.vehiculo_txt, '') || ': ' || coalesce(nullif(trim(e.mensaje), ''), '(sin mensaje)'),
                    E'\n\n' order by e.recibido_at) into txt
    from public.ventas_entrada e where e.id = any(p_ids);
  insert into public.ventas_actividad (oportunidad_id, autor_email, comentario, fecha_proxima_accion, proxima_nota)
  values (p_op, public.ventas_email(), txt, now(), 'Contestar la solicitud de la web');
  perform public.ventas_entrada_enlazar(p_ids, p_op);
end $$;

-- 6. NO ES VENTA, y recuperar si fue un error.
create or replace function public.ventas_entrada_descartar(p_ids uuid[], p_motivo text)
 returns void language plpgsql security definer set search_path to 'public'
as $$
begin
  perform public.ventas_entrada_coger(p_ids);
  if p_motivo is null or p_motivo not in ('alquiler', 'taller', 'publicidad', 'otro') then raise exception 'Elige el motivo'; end if;
  update public.ventas_entrada set estado = 'descartada', motivo = p_motivo, resuelta_por = public.ventas_email(),
         resuelta_at = now(), cogida_por = null, cogida_at = null
   where id = any(p_ids);
end $$;

create or replace function public.ventas_entrada_recuperar(p_id uuid)
 returns void language plpgsql security definer set search_path to 'public'
as $$
begin
  if auth.uid() is null
     or not (coalesce((select public.mi_rol()) in ('admin', 'comercial'), false) or public.ventas_es_gestor()) then
    raise exception 'No tienes permiso para atender entradas'; end if;
  update public.ventas_entrada set estado = 'pendiente', motivo = null, resuelta_por = null, resuelta_at = null
   where id = p_id and estado = 'descartada';
  if not found then raise exception 'Solo se recupera una solicitud descartada'; end if;
end $$;

revoke execute on function public.ventas_entrada_coger(uuid[]), public.ventas_entrada_soltar(uuid[]),
  public.ventas_entrada_enlazar(uuid[], uuid), public.ventas_entrada_anadir(uuid[], uuid),
  public.ventas_entrada_descartar(uuid[], text), public.ventas_entrada_recuperar(uuid) from public, anon;
grant execute on function public.ventas_entrada_coger(uuid[]), public.ventas_entrada_soltar(uuid[]),
  public.ventas_entrada_enlazar(uuid[], uuid), public.ventas_entrada_anadir(uuid[], uuid),
  public.ventas_entrada_descartar(uuid[], text), public.ventas_entrada_recuperar(uuid) to authenticated;
