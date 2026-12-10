-- ======================================================================
-- CRM de ventas AC-LLAR · sql/ventas_sandbox_07_vehiculo_concreto.sql
-- SOLO SANDBOX («AC-LLAR Sandbox CRM»), SQL Editor. Ejecutar DESPUÉS de los scripts 05 y 06. Repetible.
-- Qué hace (Jose 10/12/2026):
--   * Tablas nuevas para las copias de BC y HQ (vacías): ventas_bc_producto, ventas_hq_vehiculo,
--     ventas_bc_factura, y la vista ventas_vehiculo_venta (vehículos a la venta).
--   * Oportunidad: importe de la señal (importe_senal) y factura de BC (factura_bc_no).
--     Oferta: vehículo concreto (vehiculo_bc_no).
--   * Compromiso de compra exige vehículo concreto de BC, precio pactado, fecha e importe de la señal;
--     marca, modelo y tipo salen del vehículo. Ganada exige la factura de venta de BC (fecha e importe salen de ella).
-- Qué toca: SOLO objetos del CRM (ventas_*). Nada del cockpit, nada de bc_* ni de HQ.
-- AVISO: borra y vuelve a crear nuestra vista ventas_oportunidad_resumen (no guarda datos).
-- Los datos de prueba inventados van aparte: ventas_sandbox_08_datos_prueba_vehiculos.sql.
-- En producción no hace falta: sql/ventas.sql ya lo lleva.
-- ======================================================================

-- 1. Copias de BC y HQ (vacías hasta que exista la sincronización)
-- Autocaravanas de BC: nuevas y de ocasión con inventario ≥ 1 y todas las de alquiler
create table if not exists public.ventas_bc_producto (
  no text not null,                     -- nº de producto de BC
  descripcion text,
  marca text,
  modelo text,
  tipo text,                            -- Nuevo, Alquiler, Ocasión, Gestión de venta (nombre de la lista «estado_vehiculo»)
  carroceria text,                      -- «tipo de chasis» en BC
  distribucion text,
  motor text,                           -- solo informativo
  bastidor text,
  matricula text,
  codigo_ac text,                       -- AC-XXX (alquiler), para cruzar con HQ
  inventario numeric(12,2),
  precio_venta numeric(12,2),
  bloqueado boolean default false not null,
  modificado_bc timestamptz,
  sincronizado_at timestamptz default now() not null,
  constraint ventas_bc_producto_pkey primary key (no)
);

-- Flota de alquiler de HQ (todas salvo «Vendida»)
create table if not exists public.ventas_hq_vehiculo (
  codigo text not null,                 -- AC-XXX
  matricula text,
  bastidor text,
  marca text,
  modelo text,
  fecha_entrada date,
  estatus text,
  sincronizado_at timestamptz default now() not null,
  constraint ventas_hq_vehiculo_pkey primary key (codigo)
);

-- Facturas de venta de vehículos de BC (cabecera; las líneas, cuando lleguen)
create table if not exists public.ventas_bc_factura (
  no text not null,
  cliente_no text,
  cliente_nombre text,
  fecha date,
  vencimiento date,
  importe_sin_iva numeric(12,2),
  importe_con_iva numeric(12,2),
  pendiente numeric(12,2),
  vehiculo_bc_no text,                  -- nº de producto de la línea del vehículo, si se puede
  sincronizado_at timestamptz default now() not null,
  constraint ventas_bc_factura_pkey primary key (no)
);
create index if not exists ventas_bc_factura_cliente_idx on public.ventas_bc_factura (cliente_no);

alter table public.ventas_bc_producto enable row level security;
alter table public.ventas_hq_vehiculo enable row level security;
alter table public.ventas_bc_factura  enable row level security;
do $$ begin if not exists (select 1 from pg_policies where tablename = 'ventas_bc_producto' and policyname = 'ventas_bc_producto leer') then
  execute $p$create policy "ventas_bc_producto leer" on public.ventas_bc_producto for select to authenticated
  using ((select public.mi_rol()) in ('admin','comercial') or (select public.ventas_es_gestor()))$p$; end if; end $$;
do $$ begin if not exists (select 1 from pg_policies where tablename = 'ventas_hq_vehiculo' and policyname = 'ventas_hq_vehiculo leer') then
  execute $p$create policy "ventas_hq_vehiculo leer" on public.ventas_hq_vehiculo for select to authenticated
  using ((select public.mi_rol()) in ('admin','comercial') or (select public.ventas_es_gestor()))$p$; end if; end $$;
do $$ begin if not exists (select 1 from pg_policies where tablename = 'ventas_bc_factura' and policyname = 'ventas_bc_factura leer') then
  execute $p$create policy "ventas_bc_factura leer" on public.ventas_bc_factura for select to authenticated
  using ((select public.mi_rol()) in ('admin','comercial') or (select public.ventas_es_gestor()))$p$; end if; end $$;

-- Vehículos a la venta: nuevos y ocasión con inventario; alquiler si en HQ no está «Vendida»
-- (cruce por código AC-XXX, bastidor o matrícula). Sin los ya comprometidos o vendidos en otra oportunidad.
create or replace view public.ventas_vehiculo_venta with (security_invoker = true) as
select p.*, hq.codigo as hq_codigo, hq.estatus as hq_estatus, hq.fecha_entrada as hq_fecha_entrada,
       (select o.numero from public.ventas_oportunidad o join public.ventas_fase f on f.id = o.fase_id
         where o.vehiculo_bc_no = p.no and not o.anulada and (f.compromiso or f.tipo = 'ganada') limit 1) as comprometido_en
  from public.ventas_bc_producto p
  left join lateral (
    select h.* from public.ventas_hq_vehiculo h
     where (p.codigo_ac is not null and h.codigo = p.codigo_ac)
        or (p.bastidor is not null and h.bastidor = p.bastidor)
        or (p.matricula is not null and h.matricula = p.matricula)
     limit 1) hq on true
 where not p.bloqueado
   and (case when lower(coalesce(p.tipo, '')) = 'alquiler'
             then hq.codigo is not null and lower(coalesce(hq.estatus, '')) <> 'vendida'
             else coalesce(p.inventario, 0) >= 1 end);

revoke all on public.ventas_bc_producto, public.ventas_hq_vehiculo, public.ventas_bc_factura,
              public.ventas_vehiculo_venta from anon;

-- 2. Columnas nuevas en tablas del CRM
alter table public.ventas_oportunidad add column if not exists importe_senal numeric(12,2);
alter table public.ventas_oportunidad add column if not exists factura_bc_no text;
alter table public.ventas_oferta add column if not exists vehiculo_bc_no text;

-- 2 bis. Vista resumen: se vuelve a crear para que incluya las columnas nuevas
-- (AVISO: borra y crea nuestra vista ventas_oportunidad_resumen; no guarda datos)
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

-- 3. Funciones del CRM (sustituyen a las anteriores)
create or replace function public.ventas_oportunidad_reglas()
 returns trigger
 language plpgsql
 set search_path to 'public'
as $$
declare
  f record;
  pr record;
  fa record;
  v_bc text;
  v_tipo bigint;
  entra boolean;
begin
  new.responsable_email := lower(nullif(trim(new.responsable_email), ''));

  -- La fase solo cambia registrando una actividad (Jose 09/12/2026). El alta puede fijar la fase inicial.
  if tg_op = 'UPDATE' and old.fase_id is distinct from new.fase_id
     and coalesce(current_setting('ventas.cambio_fase', true), '') <> 'actividad' then
    raise exception 'La fase solo se cambia registrando una actividad';
  end if;

  -- Reasignar el comercial responsable: solo admin y gestores del CRM (Jose 09/12/2026; jefe de ventas y
  -- gerente cuando exista su rol). Sin usuario conectado (SQL Editor, procesos) se permite.
  if tg_op = 'UPDATE' and old.responsable_email is distinct from new.responsable_email
     and public.ventas_email() is not null
     and (select public.mi_rol()) is distinct from 'admin' and not public.ventas_es_gestor() then
    raise exception 'Solo el jefe de ventas, el gerente o un administrador pueden cambiar el comercial responsable';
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
  select fi.bc_no into v_bc from public.ventas_ficha fi where fi.id = new.ficha_id;

  -- 4. Vehículo concreto (Jose 10/12/2026): marca, modelo y tipo salen del vehículo de BC; no se ponen a mano.
  if new.vehiculo_bc_no is not null and (tg_op = 'INSERT' or entra or old.vehiculo_bc_no is distinct from new.vehiculo_bc_no) then
    select * into pr from public.ventas_bc_producto p where p.no = new.vehiculo_bc_no;
    if not found then raise exception 'El vehículo % no está en la copia de BC', new.vehiculo_bc_no; end if;
    select c.id into v_tipo from public.ventas_catalogo c
     where c.lista = 'estado_vehiculo' and lower(c.nombre) = lower(trim(pr.tipo));
    if v_tipo is null then
      raise exception 'El tipo «%» del vehículo % no está en la lista de tipos de vehículo', pr.tipo, pr.no; end if;
    new.tipo_vehiculo_id := v_tipo;
    select m.id into new.vehiculo_modelo_id from public.ventas_modelo m join public.ventas_catalogo c on c.id = m.marca_id
     where lower(m.nombre) = lower(trim(pr.modelo)) and lower(c.nombre) = lower(trim(pr.marca)) limit 1;
  end if;
  -- 5. Factura de venta de BC: fecha e importe salen de ella; debe ser del cliente vinculado
  if new.factura_bc_no is not null and (tg_op = 'INSERT' or entra or old.factura_bc_no is distinct from new.factura_bc_no) then
    select * into fa from public.ventas_bc_factura x where x.no = new.factura_bc_no;
    if not found then raise exception 'La factura % no está en la copia de BC', new.factura_bc_no; end if;
    if fa.cliente_no is distinct from v_bc then
      raise exception 'La factura % es de otro cliente (%)', fa.no, fa.cliente_no; end if;
    new.fecha_real_factura := fa.fecha;
    new.importe_final := fa.importe_con_iva;   -- con o sin IVA: pendiente de decisión
  end if;
  -- 6. Ganada sin pasar por Compromiso (paga todo de golpe): cuenta como compromiso en la fecha de factura
  if f.tipo = 'ganada' and entra and new.fecha_compromiso is null then
    new.fecha_compromiso := new.fecha_real_factura;
  end if;
  -- 7. Compromiso de compra (y Ganada): vehículo concreto, precio pactado y, en Compromiso, fecha e importe de la señal
  if (f.compromiso or f.tipo = 'ganada') and entra then
    if new.vehiculo_bc_no is null then
      raise exception '%: elige el vehículo concreto (de los importados de BC)', f.nombre; end if;
    if new.importe_compromiso is null then
      raise exception '%: falta el precio de venta pactado', f.nombre; end if;
    if f.compromiso and new.fecha_compromiso is null then
      raise exception 'Compromiso de compra: falta la fecha de la señal'; end if;
    if f.compromiso and new.importe_senal is null then
      raise exception 'Compromiso de compra: falta el importe de la señal'; end if;
  end if;
  -- 7 bis. Corrección posterior (Jose 09/12/2026): quien puede editar la oportunidad; queda en ventas_historial;
  -- en Compromiso o Ganada no se pueden dejar vacíos.
  if tg_op = 'UPDATE' and not entra and (f.compromiso or f.tipo = 'ganada') then
    if (old.fecha_compromiso is not null and new.fecha_compromiso is null)
       or (old.vehiculo_bc_no is not null and new.vehiculo_bc_no is null)
       or (old.importe_senal is not null and new.importe_senal is null)
       or (old.importe_compromiso is not null and new.importe_compromiso is null) then
      raise exception '%: el vehículo, la señal y el precio pactado no se pueden dejar vacíos', f.nombre; end if;
    if f.tipo = 'ganada' and (new.factura_bc_no is null and old.factura_bc_no is not null) then
      raise exception 'Ganada: la factura no se puede quitar'; end if;
  end if;
  -- 8. Ganada: factura de BC y ficha vinculada a un cliente que ya está en bc_clientes (D-13, D-55, D-56)
  if f.tipo = 'ganada' and entra then
    if v_bc is null then
      raise exception 'Ganada: la ficha debe estar vinculada con un cliente de BC'; end if;
    if not exists (select 1 from public.bc_clientes b where b.no = v_bc) then   -- solo lectura
      raise exception 'Ganada: el cliente % aún no ha llegado de BC; espera a la sincronización', v_bc; end if;
    if new.factura_bc_no is null then
      raise exception 'Ganada: elige la factura de venta (de las importadas de BC)'; end if;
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
    'fecha_perdida','vehiculo_modelo_id','tipo_vehiculo_id','vehiculo_bc_no','importe_senal','factura_bc_no']
  loop
    if o -> c is distinct from n -> c then
      insert into public.ventas_historial (oportunidad_id, autor_email, campo, valor_anterior, valor_nuevo)
      values (new.id, e, c, o ->> c, n ->> c);
    end if;
  end loop;
  return null;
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
      vehiculo_bc_no       = coalesce(d ->> 'vehiculo_bc_no', o.vehiculo_bc_no),
      importe_senal        = coalesce((d ->> 'importe_senal')::numeric, o.importe_senal),
      factura_bc_no        = coalesce(d ->> 'factura_bc_no', o.factura_bc_no),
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

create or replace function public.ventas_oferta_valida()
 returns trigger
 language plpgsql
 set search_path to 'public'
as $$
begin
  if new.estado_vehiculo_id is not null and not public.ventas_catalogo_es(new.estado_vehiculo_id, 'estado_vehiculo') then
    raise exception 'estado_vehiculo_id no es de la lista estado_vehiculo'; end if;
  -- Vehículo concreto (Jose 10/12/2026): marca, modelo y tipo salen de él
  if new.vehiculo_bc_no is not null then
    select p.marca, p.modelo, c.id into new.marca, new.modelo, new.estado_vehiculo_id
      from public.ventas_bc_producto p
      left join public.ventas_catalogo c on c.lista = 'estado_vehiculo' and lower(c.nombre) = lower(trim(p.tipo))
     where p.no = new.vehiculo_bc_no;
    if not found then raise exception 'El vehículo % no está en la copia de BC', new.vehiculo_bc_no; end if;
  end if;
  return new;
end $$;

-- 4. Comprobación: una fila con todo a true
select
  (select count(*) = 3 from pg_class where relname in ('ventas_bc_producto','ventas_hq_vehiculo','ventas_bc_factura') and relrowsecurity) as copias_con_rls,
  (select count(*) = 3 from pg_policies where tablename in ('ventas_bc_producto','ventas_hq_vehiculo','ventas_bc_factura')) as copias_policies,
  exists (select 1 from information_schema.columns where table_name = 'ventas_oportunidad' and column_name = 'importe_senal') as senal_ok,
  exists (select 1 from information_schema.views where table_name = 'ventas_vehiculo_venta') as vista_ok;
