-- ======================================================================
-- CRM de ventas AC-LLAR · sql/ventas_sandbox_05_fases_objetivos.sql
-- SOLO SANDBOX («AC-LLAR Sandbox CRM»), SQL Editor. Propuesta v3 aprobada por Jose el 09/12/2026.
-- Ejecutar DESPUÉS de ventas_sandbox_04_actividades.sql. Se puede ejecutar más de una vez.
--
-- Qué hace:
--   * La fase solo cambia registrando una actividad (la base de datos rechaza el cambio directo).
--   * Criterio de cada fase; Compromiso de compra = señal; Aplazada pasa a 5 %.
--   * Compromiso de compra exige fecha de señal, marca y modelo exacto, tipo de vehículo y precio pactado.
--   * Acción nueva «Facturada» (→ Ganada) y «Dar por perdida» (→ Perdida) cierran la oportunidad.
--   * Próxima acción obligatoria al registrar una actividad (salvo si la cierra).
--   * Columnas nuevas: oportunidad (fecha_perdida, vehiculo_modelo_id, tipo_vehiculo_id, vehiculo_bc_no),
--     oferta (oferta_bc_no), actividad (fase_anterior_id, fase_nueva_id, datos_fase).
--   * Tabla nueva ventas_objetivo (objetivos de dirección por mes y tipo de vehículo).
--
-- Qué toca: SOLO objetos del CRM (ventas_*). Nada del cockpit existente.
-- AVISO: borra y vuelve a crear la vista ventas_oportunidad_resumen (es nuestra y no guarda datos;
--   hace falta porque cambian sus columnas). No se pierde ningún dato.
-- En producción no hace falta: sql/ventas.sql y sql/ventas_catalogos_propuesta.sql ya lo llevan.
-- ======================================================================

-- 1. Fases: criterio, marca de compromiso y Aplazada al 5 %
alter table public.ventas_fase add column if not exists criterio text;
alter table public.ventas_fase add column if not exists compromiso boolean default false not null;
update public.ventas_fase set criterio = 'Interés registrado, pendiente de valorar' where id = 1;
update public.ventas_fase set criterio = 'Posible compra; necesidades o viabilidad inciertas' where id = 2;
update public.ventas_fase set criterio = 'Intención y viabilidad razonables; necesidades conocidas' where id = 3;
update public.ventas_fase set criterio = 'Interés concreto en uno o varios vehículos; empieza a valorar condiciones económicas' where id = 4;
update public.ventas_fase set criterio = 'Alternativas reducidas; negocia precio, financiación, usado u otras condiciones' where id = 5;
update public.ventas_fase set criterio = 'Vehículo prácticamente decidido; últimas condiciones por formalizar' where id = 6;
update public.ventas_fase set criterio = 'El cliente ha dado señal; reserva o pedido formalizado' where id = 7;
update public.ventas_fase set criterio = 'Vehículo facturado' where id = 8;
update public.ventas_fase set criterio = 'Sin venta; motivo obligatorio' where id = 9;
update public.ventas_fase set criterio = 'Compra pospuesta; reactivación obligatoria' where id = 10;
update public.ventas_fase set compromiso = (id = 7);
update public.ventas_fase set probabilidad = 5 where id = 10;

-- 2. Acciones de cierre
alter table public.ventas_accion add column if not exists fase_destino_id smallint;
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'ventas_accion_fase_fkey') then
    alter table public.ventas_accion add constraint ventas_accion_fase_fkey
      foreign key (fase_destino_id) references public.ventas_fase(id);
  end if;
end $$;
insert into public.ventas_accion (nombre, orden, permitir_actividad, permitir_proxima_accion)
select 'Facturada', 11, true, true
 where not exists (select 1 from public.ventas_accion where nombre = 'Facturada');
update public.ventas_accion set fase_destino_id = 8 where nombre = 'Facturada';
update public.ventas_accion set fase_destino_id = 9 where nombre = 'Dar por perdida';
update public.ventas_accion set orden = 11 where nombre = 'Facturada';
update public.ventas_accion set orden = 12 where nombre = 'Reactivar más adelante';
update public.ventas_accion set orden = 13 where nombre = 'Dar por perdida';
update public.ventas_accion set orden = 14 where nombre = 'Otros';

-- 3. Oportunidad: vehículo del compromiso, tipo de vehículo, enlace BC y fecha de pérdida
alter table public.ventas_oportunidad add column if not exists vehiculo_modelo_id bigint;
alter table public.ventas_oportunidad add column if not exists tipo_vehiculo_id bigint;
alter table public.ventas_oportunidad add column if not exists vehiculo_bc_no text;
alter table public.ventas_oportunidad add column if not exists fecha_perdida date;
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'ventas_oportunidad_modelo_fkey') then
    alter table public.ventas_oportunidad add constraint ventas_oportunidad_modelo_fkey
      foreign key (vehiculo_modelo_id) references public.ventas_modelo(id);
  end if;
  if not exists (select 1 from pg_constraint where conname = 'ventas_oportunidad_tipoveh_fkey') then
    alter table public.ventas_oportunidad add constraint ventas_oportunidad_tipoveh_fkey
      foreign key (tipo_vehiculo_id) references public.ventas_catalogo(id);
  end if;
end $$;
-- Las perdidas de prueba ya existentes toman como fecha de pérdida la de su última modificación
update public.ventas_oportunidad o set fecha_perdida = o.updated_at::date
 where o.fase_id = 9 and o.fecha_perdida is null;

-- 4. Oferta: enlace preparado con la oferta de venta de BC
alter table public.ventas_oferta add column if not exists oferta_bc_no text;

-- 5. Actividad: cambio de fase y datos que pide la fase nueva
alter table public.ventas_actividad add column if not exists fase_anterior_id smallint;
alter table public.ventas_actividad add column if not exists fase_nueva_id smallint;
alter table public.ventas_actividad add column if not exists datos_fase jsonb;
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'ventas_actividad_fant_fkey') then
    alter table public.ventas_actividad add constraint ventas_actividad_fant_fkey
      foreign key (fase_anterior_id) references public.ventas_fase(id);
  end if;
  if not exists (select 1 from pg_constraint where conname = 'ventas_actividad_fnueva_fkey') then
    alter table public.ventas_actividad add constraint ventas_actividad_fnueva_fkey
      foreign key (fase_nueva_id) references public.ventas_fase(id);
  end if;
end $$;

-- 6. Funciones del CRM (sustituyen a las anteriores; los triggers ya existen y las siguen usando)
create or replace function public.ventas_oportunidad_reglas()
 returns trigger
 language plpgsql
 set search_path to 'public'
as $$
declare
  f record;
  v_bc text;
  entra boolean;
begin
  new.responsable_email := lower(nullif(trim(new.responsable_email), ''));

  -- La fase solo cambia registrando una actividad (Jose 09/12/2026). El alta puede fijar la fase inicial.
  if tg_op = 'UPDATE' and old.fase_id is distinct from new.fase_id
     and coalesce(current_setting('ventas.cambio_fase', true), '') <> 'actividad' then
    raise exception 'La fase solo se cambia registrando una actividad';
  end if;

  -- Cada id de catálogo debe ser de su lista
  if new.canal_id is not null and not public.ventas_catalogo_es(new.canal_id, 'canal') then
    raise exception 'canal_id no es de la lista canal'; end if;
  if new.campana_id is not null and not public.ventas_catalogo_es(new.campana_id, 'campana') then
    raise exception 'campana_id no es de la lista campana'; end if;
  if new.centro_origen_id is not null and not public.ventas_catalogo_es(new.centro_origen_id, 'centro') then
    raise exception 'centro_origen_id no es de la lista centro'; end if;
  if new.centro_responsable_id is not null and not public.ventas_catalogo_es(new.centro_responsable_id, 'centro') then
    raise exception 'centro_responsable_id no es de la lista centro'; end if;
  if new.horizonte_id is not null and not public.ventas_catalogo_es(new.horizonte_id, 'horizonte') then
    raise exception 'horizonte_id no es de la lista horizonte'; end if;
  if new.motivo_perdida_id is not null and not public.ventas_catalogo_es(new.motivo_perdida_id, 'motivo_perdida') then
    raise exception 'motivo_perdida_id no es de la lista motivo_perdida'; end if;
  if new.tipo_vehiculo_id is not null and not public.ventas_catalogo_es(new.tipo_vehiculo_id, 'estado_vehiculo') then
    raise exception 'tipo_vehiculo_id no es de la lista de tipos de vehículo'; end if;
  if new.accion_siguiente_id is not null and not exists (
       select 1 from public.ventas_accion a where a.id = new.accion_siguiente_id and a.permitir_proxima_accion) then
    raise exception 'La acción elegida no se permite como próxima acción'; end if;

  if new.anulada then return new; end if;   -- una anulada no se valida

  select * into f from public.ventas_fase where id = new.fase_id;
  entra := (tg_op = 'INSERT' or old.fase_id is distinct from new.fase_id);

  -- Al salir de Perdida se borra la fecha de pérdida
  if f.tipo <> 'perdida' then new.fecha_perdida := null; end if;

  -- 1. Activa: responsable, próxima acción y fecha (D-14)
  if f.tipo = 'abierta' and (new.responsable_email is null or new.accion_siguiente_id is null
                             or new.fecha_proxima_accion is null) then
    raise exception 'Oportunidad activa: faltan responsable, próxima acción o su fecha';
  end if;
  -- 2. Aplazada: fecha de reactivación (D-13)
  if f.tipo = 'aplazada' and new.fecha_reactivacion is null then
    raise exception 'Aplazada: falta la fecha de reactivación'; end if;
  -- 3. Perdida: motivo y fecha de pérdida (por defecto, hoy)
  if f.tipo = 'perdida' then
    if new.motivo_perdida_id is null then raise exception 'Perdida: falta el motivo de pérdida'; end if;
    if entra and new.fecha_perdida is null then new.fecha_perdida := current_date; end if;
  end if;
  -- 4. Ganada sin pasar por Compromiso (paga todo de golpe): cuenta como compromiso en la fecha de factura
  if f.tipo = 'ganada' and entra and new.fecha_compromiso is null then
    new.fecha_compromiso := new.fecha_real_factura;
  end if;
  -- 5. Compromiso de compra (y Ganada): señal, modelo exacto, tipo de vehículo y precio pactado (Jose 09/12/2026)
  if (f.compromiso or f.tipo = 'ganada') and entra then
    if new.fecha_compromiso is null and f.compromiso then
      raise exception 'Compromiso de compra: falta la fecha de la señal'; end if;
    if new.vehiculo_modelo_id is null then
      raise exception '%: falta la marca y el modelo exacto', f.nombre; end if;
    if new.tipo_vehiculo_id is null then
      raise exception '%: falta el tipo de vehículo', f.nombre; end if;
    if new.importe_compromiso is null then
      raise exception '%: falta el precio de venta pactado', f.nombre; end if;
  end if;
  -- 6. Ganada: factura real y ficha vinculada a un cliente que ya está en bc_clientes (D-13, D-55, D-56)
  if f.tipo = 'ganada' and entra then
    if new.fecha_real_factura is null then
      raise exception 'Ganada: falta la fecha real de factura'; end if;
    select fi.bc_no into v_bc from public.ventas_ficha fi where fi.id = new.ficha_id;
    if v_bc is null then
      raise exception 'Ganada: la ficha debe estar vinculada con un cliente de BC'; end if;
    if not exists (select 1 from public.bc_clientes b where b.no = v_bc) then   -- solo lectura
      raise exception 'Ganada: el cliente % aún no ha llegado de BC; espera a la sincronización', v_bc; end if;
  end if;
  return new;
end $$;

create or replace function public.ventas_oportunidad_traza()
 returns trigger
 language plpgsql
 security definer
 set search_path to 'public'
as $$
declare
  e text := coalesce(public.ventas_email(), 'sistema');
  o jsonb; n jsonb; c text;
begin
  if tg_op = 'INSERT' then
    insert into public.ventas_historial (oportunidad_id, autor_email, campo, valor_nuevo)
    values (new.id, e, 'alta', 'fase_id=' || new.fase_id || '; responsable=' || coalesce(new.responsable_email, ''));
    return null;
  end if;
  o := to_jsonb(old); n := to_jsonb(new);
  foreach c in array array[
    'fase_id','responsable_email','ficha_id','canal_id','campana_id','centro_origen_id',
    'centro_responsable_id','horizonte_id','peticiones_especiales','presupuesto_cliente',
    'financiacion','entrega_usado','fecha_reactivacion','importe_previsto','fecha_compromiso',
    'importe_compromiso','vehiculo_elegido_txt','fecha_prevista_factura','fecha_real_factura',
    'importe_final','motivo_perdida_id','anulada','observaciones',
    'fecha_perdida','vehiculo_modelo_id','tipo_vehiculo_id','vehiculo_bc_no']
  loop
    if o -> c is distinct from n -> c then
      insert into public.ventas_historial (oportunidad_id, autor_email, campo, valor_anterior, valor_nuevo)
      values (new.id, e, c, o ->> c, n ->> c);
    end if;
  end loop;
  return null;
end $$;

create or replace function public.ventas_actividad_antes()
 returns trigger
 language plpgsql
 set search_path to 'public'
as $$
declare
  e text := public.ventas_email();
  v_perdida bigint;
  a_hecha record; a_prox record; f_nueva record;
  v_fase_actual smallint;
begin
  if tg_op = 'INSERT' then
    -- Autor real: el usuario conectado. Solo admin puede indicar otro (migración del Excel).
    if e is not null and ((select public.mi_rol()) is distinct from 'admin' or new.autor_email is null) then
      new.autor_email := e;
    end if;
    new.autor_email := lower(new.autor_email);
    new.created_at := now();
    select o.fase_id into v_fase_actual from public.ventas_oportunidad o where o.id = new.oportunidad_id;
    new.fase_anterior_id := v_fase_actual;
  else
    -- Al editar no cambian la oportunidad, el autor, la fecha de registro ni el cambio de fase.
    new.oportunidad_id := old.oportunidad_id;
    new.autor_email := old.autor_email;
    new.created_at := old.created_at;
    new.fase_anterior_id := old.fase_anterior_id;
    new.fase_nueva_id := old.fase_nueva_id;
    new.datos_fase := old.datos_fase;
  end if;

  select * into a_hecha from public.ventas_accion a where a.id = new.accion_id;
  if not found or not a_hecha.permitir_actividad then
    raise exception 'La acción elegida no se permite como actividad'; end if;

  -- Acciones de cierre (Facturada → Ganada, Dar por perdida → Perdida): fijan la fase
  if tg_op = 'INSERT' then
    if a_hecha.fase_destino_id is not null then new.fase_nueva_id := a_hecha.fase_destino_id; end if;
    if new.fase_nueva_id is null then new.fase_nueva_id := new.fase_anterior_id; end if;
  end if;
  select * into f_nueva from public.ventas_fase where id = new.fase_nueva_id;

  -- Valoración del contacto (09/12/2026): intento = sin valoración.
  if not new.contacto_efectivo then new.valoracion := null; end if;
  if new.contacto_efectivo and new.valoracion is null then
    raise exception 'Indica cómo fue el contacto: positivo, indeterminado o negativo'; end if;
  -- «Sí, negativo» propone la próxima acción «Dar por perdida»
  if new.valoracion = 'negativo' and new.proxima_accion_id is null and f_nueva.tipo in ('abierta','aplazada') then
    select a.id into v_perdida from public.ventas_accion a where a.nombre = 'Dar por perdida' and a.activo;
    new.proxima_accion_id := v_perdida;
  end if;

  -- Próxima acción obligatoria (Jose 09/12/2026), salvo si la oportunidad queda Ganada o Perdida.
  if f_nueva.tipo in ('ganada','perdida') then
    null;
  elsif new.proxima_accion_id is null then
    if tg_op = 'INSERT' or old.proxima_accion_id is not null then
      raise exception 'Indica la próxima acción'; end if;
  else
    select * into a_prox from public.ventas_accion a where a.id = new.proxima_accion_id;
    if not found or not a_prox.permitir_proxima_accion then
      raise exception 'La acción elegida no se permite como próxima acción'; end if;
    -- Las acciones de cierre no piden fecha: se toma la de hoy para que salgan en la agenda
    if new.fecha_proxima_accion is null then
      if a_prox.fase_destino_id is not null then new.fecha_proxima_accion := now();
      else raise exception 'Indica la fecha de la próxima acción'; end if;
    end if;
  end if;
  return new;
end $$;

create or replace function public.ventas_actividad_despues()
 returns trigger
 language plpgsql
 security definer
 set search_path to 'public'
as $$
declare
  v_ultima boolean := true;
  txt text;
  d jsonb;
  cambia_fase boolean := false;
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
  else
    cambia_fase := new.fase_nueva_id is distinct from new.fase_anterior_id;
  end if;

  if cambia_fase then
    -- Cambio de fase desde la actividad (única vía permitida). Los datos que pide la fase llegan en datos_fase.
    d := coalesce(new.datos_fase, '{}'::jsonb);
    perform set_config('ventas.cambio_fase', 'actividad', true);
    update public.ventas_oportunidad o set
      fase_id              = new.fase_nueva_id,
      fecha_compromiso     = coalesce((d ->> 'fecha_compromiso')::date, o.fecha_compromiso),
      vehiculo_modelo_id   = coalesce((d ->> 'vehiculo_modelo_id')::bigint, o.vehiculo_modelo_id),
      tipo_vehiculo_id     = coalesce((d ->> 'tipo_vehiculo_id')::bigint, o.tipo_vehiculo_id),
      importe_compromiso   = coalesce((d ->> 'importe_compromiso')::numeric, o.importe_compromiso),
      vehiculo_elegido_txt = coalesce(d ->> 'vehiculo_elegido_txt', o.vehiculo_elegido_txt),
      fecha_real_factura   = coalesce((d ->> 'fecha_real_factura')::date, o.fecha_real_factura),
      importe_final        = coalesce((d ->> 'importe_final')::numeric, o.importe_final),
      fecha_perdida        = coalesce((d ->> 'fecha_perdida')::date, o.fecha_perdida),
      motivo_perdida_id    = coalesce((d ->> 'motivo_perdida_id')::bigint, o.motivo_perdida_id),
      fecha_reactivacion   = coalesce((d ->> 'fecha_reactivacion')::date, o.fecha_reactivacion),
      accion_siguiente_id  = case when v_ultima and new.proxima_accion_id is not null then new.proxima_accion_id else o.accion_siguiente_id end,
      fecha_proxima_accion = case when v_ultima and new.fecha_proxima_accion is not null then new.fecha_proxima_accion else o.fecha_proxima_accion end
     where o.id = new.oportunidad_id;
    perform set_config('ventas.cambio_fase', '', true);
  elsif v_ultima and (new.proxima_accion_id is not null or new.fecha_proxima_accion is not null) then
    update public.ventas_oportunidad o
       set accion_siguiente_id  = coalesce(new.proxima_accion_id, o.accion_siguiente_id),
           fecha_proxima_accion = coalesce(new.fecha_proxima_accion, o.fecha_proxima_accion)
     where o.id = new.oportunidad_id;
  end if;
  return null;
end $$;

-- 7. Vista resumen (AVISO: se borra y se vuelve a crear; no guarda datos)
drop view if exists public.ventas_oportunidad_resumen;
create view public.ventas_oportunidad_resumen with (security_invoker = true) as
select o.*,
       f.nombre       as fase_nombre,
       f.tipo         as fase_tipo,
       f.probabilidad as fase_probabilidad,
       -- Ponderado: precio pactado si lo hay, si no el importe previsto; abiertas y aplazadas (09/12/2026)
       case when f.tipo in ('abierta','aplazada') and not o.anulada
            then round(coalesce(o.importe_compromiso, o.importe_previsto, 0) * coalesce(f.probabilidad, 0) / 100, 2) end as valor_ponderado,
       (select max(a.fecha) from public.ventas_actividad a
         where a.oportunidad_id = o.id and a.contacto_efectivo)     as ultimo_contacto_efectivo,
       (select max(a.fecha) from public.ventas_actividad a
         where a.oportunidad_id = o.id and not a.contacto_efectivo) as ultimo_intento
  from public.ventas_oportunidad o
  join public.ventas_fase f on f.id = o.fase_id;
revoke all on public.ventas_oportunidad_resumen from anon;

-- 8. Objetivos de dirección
create table if not exists public.ventas_objetivo (
  id bigint generated by default as identity not null,
  mes date not null,                         -- primer día del mes
  tipo_vehiculo_id bigint not null,          -- lista «estado_vehiculo» (tipo de vehículo)
  centro_id bigint,                          -- vacío = toda la empresa (preparado para el futuro)
  responsable_email text,                    -- vacío = toda la empresa (preparado para el futuro)
  unidades integer default 0 not null,       -- nº de compromisos de compra previstos
  created_at timestamptz default now() not null,
  created_by text not null,
  updated_at timestamptz default now() not null,
  updated_by text not null,
  constraint ventas_objetivo_pkey primary key (id),
  constraint ventas_objetivo_mes_check check (extract(day from mes) = 1),
  constraint ventas_objetivo_unidades_check check (unidades >= 0),
  constraint ventas_objetivo_tipo_fkey foreign key (tipo_vehiculo_id) references public.ventas_catalogo(id),
  constraint ventas_objetivo_centro_fkey foreign key (centro_id) references public.ventas_catalogo(id),
  constraint ventas_objetivo_unico unique nulls not distinct (mes, tipo_vehiculo_id, centro_id, responsable_email)
);
create or replace trigger ventas_objetivo_sello before insert or update on public.ventas_objetivo
  for each row execute function public.ventas_sello();
alter table public.ventas_objetivo enable row level security;
do $$ begin
  if not exists (select 1 from pg_policies where tablename = 'ventas_objetivo' and policyname = 'ventas_objetivo leer') then
    execute $p$create policy "ventas_objetivo leer" on public.ventas_objetivo for select to authenticated
  using ((select public.mi_rol()) in ('admin','comercial'))$p$;
  end if;
  if not exists (select 1 from pg_policies where tablename = 'ventas_objetivo' and policyname = 'ventas_objetivo crear') then
    execute $p$create policy "ventas_objetivo crear" on public.ventas_objetivo for insert to authenticated
  with check ((select public.mi_rol()) in ('admin'))$p$;
  end if;
  if not exists (select 1 from pg_policies where tablename = 'ventas_objetivo' and policyname = 'ventas_objetivo editar') then
    execute $p$create policy "ventas_objetivo editar" on public.ventas_objetivo for update to authenticated
  using ((select public.mi_rol()) in ('admin')) with check ((select public.mi_rol()) in ('admin'))$p$;
  end if;
  if not exists (select 1 from pg_policies where tablename = 'ventas_objetivo' and policyname = 'ventas_objetivo gestor leer') then
    execute $p$create policy "ventas_objetivo gestor leer" on public.ventas_objetivo for select to authenticated
  using ((select public.ventas_es_gestor()))$p$;
  end if;
  if not exists (select 1 from pg_policies where tablename = 'ventas_objetivo' and policyname = 'ventas_objetivo gestor crear') then
    execute $p$create policy "ventas_objetivo gestor crear" on public.ventas_objetivo for insert to authenticated
  with check ((select public.ventas_es_gestor()))$p$;
  end if;
  if not exists (select 1 from pg_policies where tablename = 'ventas_objetivo' and policyname = 'ventas_objetivo gestor editar') then
    execute $p$create policy "ventas_objetivo gestor editar" on public.ventas_objetivo for update to authenticated
  using ((select public.ventas_es_gestor())) with check ((select public.ventas_es_gestor()))$p$;
  end if;
end $$;
revoke all on public.ventas_objetivo from anon;

-- 9. Comprobación: debe salir una fila con todo a true
select
  (select count(*) = 10 from public.ventas_fase where criterio is not null)            as fases_con_criterio,
  (select probabilidad = 5 from public.ventas_fase where id = 10)                       as aplazada_5,
  (select fase_destino_id = 8 from public.ventas_accion where nombre = 'Facturada')     as facturada_ok,
  (select fase_destino_id = 9 from public.ventas_accion where nombre = 'Dar por perdida') as perdida_ok,
  (select relrowsecurity from pg_class where relname = 'ventas_objetivo')               as objetivo_con_rls,
  (select count(*) = 6 from pg_policies where tablename = 'ventas_objetivo')            as objetivo_policies;
