-- ======================================================================
-- CRM de ventas AC-LLAR · script SANDBOX 35 (= sección 21 de sql/ventas.sql)
-- 14/12/2026 noche. Copia mínima diaria de los clientes de BC (Jose decidió: copia mínima y no solo consulta al
-- momento, para que la Agenda, la búsqueda y el cuadro de mando no dependan de BC). De las DOS empresas
-- (Producción y Costa Blanca tienen clientes propios). Solo los campos que usa el CRM. La carga la hace la Edge
-- Function ventas-bc-sync (solo lectura de BC) llamada con {"partes":["clientes"]}.
--
-- Qué toca (todo nuestro, prefijo ventas_; nada del compañero):
--   * tabla nueva ventas_bc_cliente (+ RLS de solo lectura para admin, comercial y gestores);
--   * ventas_ficha: columna nueva bc_empresa; el índice único pasa de (bc_no) a (empresa, bc_no), porque el mismo
--     nº de cliente puede existir en las dos empresas;
--   * función nueva ventas_cliente_bc_existe() y la regla 8 de ventas_oportunidad_reglas() la usa en vez de leer
--     bc_clientes (en tu proyecto propio no existirá bc_clientes; en el sandbox se sigue mirando por los 3 de prueba);
--   * funciones de carga ventas_bc_sync_clientes() y ventas_bc_sync_clientes_cierre() (solo service_role);
--   * PARTE FINAL: tarea programada ventas-bc-clientes-diario a las 05:15 UTC (usa los secretos del Vault del 34).
-- No borra ningún dato. Se puede repetir.
-- ======================================================================

-- 1. COPIA DE CLIENTES DE BC
create table if not exists public.ventas_bc_cliente (
  empresa text not null,                 -- empresa de BC (AC-LLAR PRODUCCION / AC-LLAR Costa Blanca S.L.)
  no text not null,                      -- nº de cliente en BC
  nombre text,                           -- Name + Name_2
  nif text,                              -- VAT_Registration_No
  telefono text,                         -- Phone_No
  movil text,                            -- MobilePhoneNo
  email text,                            -- E_Mail
  direccion text,
  cp text,
  ciudad text,
  provincia text,                        -- County
  vendedor_bc text,                      -- Salesperson_Code
  centro_resp_bc text,                   -- Responsibility_Center
  bloqueado boolean not null default false,   -- Blocked distinto de vacío
  privacidad boolean not null default false,  -- Privacy_Blocked: solo se guarda el nº, sin datos personales
  modificado_bc date,
  baja boolean not null default false,   -- ya no llega de BC (no se borra)
  sincronizado_at timestamptz,
  visto_sync_at timestamptz,
  tels text generated always as (
    regexp_replace(coalesce(telefono, ''), '\D', '', 'g') || '|' || regexp_replace(coalesce(movil, ''), '\D', '', 'g')) stored,
  constraint ventas_bc_cliente_pkey primary key (empresa, no)
);
create index if not exists ventas_bc_cliente_no_idx on public.ventas_bc_cliente (no);
create index if not exists ventas_bc_cliente_nif_idx on public.ventas_bc_cliente (nif);
create index if not exists ventas_bc_cliente_email_idx on public.ventas_bc_cliente (lower(email));
alter table public.ventas_bc_cliente enable row level security;
revoke all on public.ventas_bc_cliente from anon;
grant select on public.ventas_bc_cliente to authenticated;
drop policy if exists "ventas_bc_cliente leer" on public.ventas_bc_cliente;
create policy "ventas_bc_cliente leer" on public.ventas_bc_cliente for select to authenticated
  using ((select public.mi_rol()) in ('admin','comercial') or (select public.ventas_es_gestor()));

-- 2. FICHA: empresa del cliente de BC vinculado
alter table public.ventas_ficha add column if not exists bc_empresa text;
drop index if exists public.ventas_ficha_bc_no_key;
create unique index if not exists ventas_ficha_bc_key on public.ventas_ficha (coalesce(bc_empresa, ''), bc_no) where bc_no is not null;

-- 3. ¿EXISTE EL CLIENTE EN BC? En la copia propia; en el sandbox, también en bc_clientes (3 clientes de prueba).
create or replace function public.ventas_cliente_bc_existe(p_no text, p_empresa text)
 returns boolean
 language plpgsql
 stable
 set search_path to 'public'
as $$
declare r boolean;
begin
  if exists (select 1 from public.ventas_bc_cliente b
              where b.no = p_no and not b.baja and (p_empresa is null or b.empresa = p_empresa)) then
    return true;
  end if;
  if to_regclass('public.bc_clientes') is not null then   -- solo lectura; no existirá en el proyecto propio
    execute 'select exists (select 1 from public.bc_clientes where no = $1)' into r using p_no;
    return coalesce(r, false);
  end if;
  return false;
end $$;

-- 4. REGLA 8 DEL TRIGGER DE OPORTUNIDAD: cliente en la copia propia (resto de la función, igual que estaba)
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
  v_bc_emp text;
  v_tipo bigint;
  v_otra bigint;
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

  -- 1. Activa: responsable y próxima acción con fecha y nota; el tipo es opcional (v4, 13/12/2026)
  new.proxima_accion_nota := nullif(trim(new.proxima_accion_nota), '');
  if f.tipo = 'abierta' and (new.responsable_email is null or new.fecha_proxima_accion is null
                             or new.proxima_accion_nota is null) then
    raise exception 'Oportunidad activa: faltan responsable, fecha o nota de la próxima acción';
  end if;
  -- 2. Aplazada: fecha de reactivación (D-13)
  if f.tipo = 'aplazada' and new.fecha_reactivacion is null then
    raise exception 'Aplazada: falta la fecha de reactivación'; end if;
  -- 3. Perdida: motivo y fecha de pérdida (por defecto, hoy)
  if f.tipo = 'perdida' then
    if new.motivo_perdida_id is null then raise exception 'Perdida: falta el motivo de pérdida'; end if;
    if entra and new.fecha_perdida is null then new.fecha_perdida := current_date; end if;
  end if;
  select fi.bc_no, fi.bc_empresa into v_bc, v_bc_emp from public.ventas_ficha fi where fi.id = new.ficha_id;

  -- 4. Vehículo concreto (Jose 10/12/2026): marca, modelo y tipo salen del vehículo de BC; no se ponen a mano.
  if new.vehiculo_bc_no is not null and (tg_op = 'INSERT' or entra or old.vehiculo_bc_no is distinct from new.vehiculo_bc_no) then
    select * into pr from public.ventas_producto p where p.no = new.vehiculo_bc_no;
    if not found then raise exception 'El vehículo % no está entre los vehículos (BC o alta manual)', new.vehiculo_bc_no; end if;
    select c.id into v_tipo from public.ventas_catalogo c
     where c.lista = 'estado_vehiculo' and lower(c.nombre) = lower(trim(pr.tipo));
    if v_tipo is null then
      raise exception 'El tipo «%» del vehículo % no está en la lista de tipos de vehículo', pr.tipo, pr.no; end if;
    new.tipo_vehiculo_id := v_tipo;
    new.vehiculo_modelo_id := public.ventas_modelo_de(pr.marca, pr.modelo);   -- sigue las fusiones (Jose 12/12/2026)
  end if;
  -- 5. Factura de venta de BC: fecha e importe salen de ella; debe ser del cliente vinculado
  if new.factura_bc_no is not null and (tg_op = 'INSERT' or entra or old.factura_bc_no is distinct from new.factura_bc_no) then
    select * into fa from public.ventas_bc_factura x where x.no = new.factura_bc_no;
    if not found then raise exception 'La factura % no está en la copia de BC', new.factura_bc_no; end if;
    if v_bc is null then
      raise exception 'Para elegir la factura de venta, la ficha debe estar vinculada con un cliente de BC'; end if;
    if fa.cliente_no is distinct from v_bc then
      raise exception 'La factura % es de otro cliente (%)', fa.no, fa.cliente_no; end if;
    new.fecha_real_factura := fa.fecha;
    new.importe_final := fa.importe_con_iva;   -- con IVA (Jose 13/12/2026: precio pactado y ofertas, IVA incluido siempre)
  end if;
  -- 6. Facturada o Ganada sin pasar por Compromiso (paga todo de golpe): cuenta como compromiso en la fecha de factura
  if (f.clave = 'facturada' or f.tipo = 'ganada') and entra and new.fecha_compromiso is null then
    new.fecha_compromiso := new.fecha_real_factura;
  end if;
  -- Ganada = matriculada y entregada (v4): fecha de entrega, por defecto hoy
  if f.tipo = 'ganada' and entra and new.fecha_entrega is null then new.fecha_entrega := current_date; end if;
  -- 7. Compromiso, Facturada y Ganada: vehículo concreto y precio pactado; solo Compromiso pide la señal (v4)
  if (f.compromiso or f.tipo = 'ganada') and entra then
    if new.vehiculo_bc_no is null then
      raise exception '%: elige el vehículo concreto (de BC o de alta manual)', f.nombre; end if;
    if new.importe_compromiso is null then
      raise exception '%: falta el precio de venta pactado', f.nombre; end if;
    if f.clave = 'compromiso' and new.fecha_compromiso is null then
      raise exception 'Compromiso: falta la fecha de la señal'; end if;
    if f.clave = 'compromiso' and new.importe_senal is null then
      raise exception 'Compromiso: falta el importe de la señal'; end if;
  end if;
  -- 7 ter. Un vehículo solo puede estar comprometido o vendido en una oportunidad (Jose 11/12/2026).
  -- Si esa oportunidad pasa a Perdida (señal devuelta), el vehículo queda libre.
  -- (Jose 11/12/2026) Tampoco se puede elegir en ninguna fase un vehículo ya comprometido en otra oportunidad.
  if new.vehiculo_bc_no is not null
     and (((f.compromiso or f.tipo = 'ganada') and entra) or tg_op = 'INSERT' or old.vehiculo_bc_no is distinct from new.vehiculo_bc_no) then
    perform pg_advisory_xact_lock(hashtext('ventas_vehiculo:' || new.vehiculo_bc_no));
    select o2.numero into v_otra from public.ventas_oportunidad o2 join public.ventas_fase f2 on f2.id = o2.fase_id
     where o2.vehiculo_bc_no = new.vehiculo_bc_no and o2.id <> new.id and not o2.anulada
       and (f2.compromiso or f2.tipo = 'ganada') limit 1;
    if v_otra is not null then
      raise exception 'El vehículo % ya está comprometido en la oportunidad %', new.vehiculo_bc_no, v_otra; end if;
  end if;
  -- 7 quater. Cambiar el vehículo ya comprometido (Compromiso, Facturada o Ganada) exige motivo, que queda en el historial
  -- (Jose 12/12/2026). Llega por ventas_cambiar_vehiculo(). Sin usuario conectado (SQL Editor, procesos) se permite.
  if tg_op = 'UPDATE' and old.vehiculo_bc_no is not null and new.vehiculo_bc_no is not null
     and new.vehiculo_bc_no is distinct from old.vehiculo_bc_no
     and public.ventas_email() is not null
     and exists (select 1 from public.ventas_fase f0 where f0.id = old.fase_id and (f0.compromiso or f0.tipo = 'ganada'))
     and coalesce(trim(current_setting('ventas.motivo_vehiculo', true)), '') = '' then
    raise exception 'Para cambiar el vehículo comprometido indica el motivo';
  end if;
  -- 7 bis. Corrección posterior (Jose 09/12/2026): quien puede editar la oportunidad; queda en ventas_historial;
  -- en Compromiso, Facturada o Ganada no se pueden dejar vacíos.
  if tg_op = 'UPDATE' and not entra and (f.compromiso or f.tipo = 'ganada') then
    if (old.fecha_compromiso is not null and new.fecha_compromiso is null)
       or (old.vehiculo_bc_no is not null and new.vehiculo_bc_no is null)
       or (old.importe_senal is not null and new.importe_senal is null)
       or (old.importe_compromiso is not null and new.importe_compromiso is null) then
      raise exception '%: el vehículo, la señal y el precio pactado no se pueden dejar vacíos', f.nombre; end if;
    if (f.clave = 'facturada' or f.tipo = 'ganada') and (new.factura_bc_no is null and old.factura_bc_no is not null) then
      raise exception '%: la factura no se puede quitar', f.nombre; end if;
  end if;
  -- 8. Facturada y Ganada: factura de venta de BC (solo se emite con el pago total; Jose 13/12/2026) y ficha
  -- vinculada a un cliente que ya está en la copia de clientes de BC (D-13, D-55, D-56; sección 21)
  if (f.clave = 'facturada' or f.tipo = 'ganada') and entra then
    if v_bc is null then
      raise exception '%: la ficha debe estar vinculada con un cliente de BC', f.nombre; end if;
    if not public.ventas_cliente_bc_existe(v_bc, v_bc_emp) then
      raise exception '%: el cliente % aún no ha llegado de BC; espera a la sincronización', f.nombre, v_bc; end if;
    if new.factura_bc_no is null then
      raise exception '%: elige la factura de venta (de las importadas de BC)', f.nombre; end if;
  end if;
  return new;
end $$;

-- 5. CARGA (la llama la Edge Function por trozos; solo service_role)
create or replace function public.ventas_bc_sync_clientes(p_empresa text, p_filas jsonb, p_ahora timestamptz)
 returns integer
 language plpgsql
 security definer
 set search_path to 'public'
as $$
declare n integer;
begin
  with x as (
    select trim(e ->> 'No') as no,
           coalesce((e ->> 'Privacy_Blocked')::boolean, false) as priv,
           nullif(trim(concat_ws(' ', nullif(trim(e ->> 'Name'), ''), nullif(trim(e ->> 'Name_2'), ''))), '') as nombre,
           nullif(upper(regexp_replace(e ->> 'VAT_Registration_No', '[\s.-]', '', 'g')), '') as nif,
           nullif(trim(e ->> 'Phone_No'), '') as telefono,
           nullif(trim(e ->> 'MobilePhoneNo'), '') as movil,
           nullif(lower(trim(e ->> 'E_Mail')), '') as email,
           nullif(trim(concat_ws(' ', nullif(trim(e ->> 'Address'), ''), nullif(trim(e ->> 'Address_2'), ''))), '') as direccion,
           nullif(trim(e ->> 'Post_Code'), '') as cp,
           nullif(trim(e ->> 'City'), '') as ciudad,
           nullif(trim(e ->> 'County'), '') as provincia,
           nullif(trim(e ->> 'Salesperson_Code'), '') as vendedor_bc,
           nullif(trim(e ->> 'Responsibility_Center'), '') as centro_resp_bc,
           coalesce(nullif(trim(e ->> 'Blocked'), ''), '_blank_') <> '_blank_' as bloqueado,
           nullif(nullif(e ->> 'Last_Date_Modified', ''), '0001-01-01')::date as modificado_bc
      from jsonb_array_elements(p_filas) e
     where nullif(trim(e ->> 'No'), '') is not null)
  insert into public.ventas_bc_cliente as c (empresa, no, nombre, nif, telefono, movil, email, direccion, cp, ciudad, provincia,
         vendedor_bc, centro_resp_bc, bloqueado, privacidad, modificado_bc, baja, sincronizado_at, visto_sync_at)
  select p_empresa, no,
         case when priv then null else nombre end, case when priv then null else nif end,
         case when priv then null else telefono end, case when priv then null else movil end,
         case when priv then null else email end, case when priv then null else direccion end,
         case when priv then null else cp end, case when priv then null else ciudad end,
         case when priv then null else provincia end,
         vendedor_bc, centro_resp_bc, bloqueado, priv, modificado_bc, false, p_ahora, p_ahora
    from x
  on conflict (empresa, no) do update set
         nombre = excluded.nombre, nif = excluded.nif, telefono = excluded.telefono, movil = excluded.movil,
         email = excluded.email, direccion = excluded.direccion, cp = excluded.cp, ciudad = excluded.ciudad,
         provincia = excluded.provincia, vendedor_bc = excluded.vendedor_bc, centro_resp_bc = excluded.centro_resp_bc,
         bloqueado = excluded.bloqueado, privacidad = excluded.privacidad, modificado_bc = excluded.modificado_bc,
         baja = false, visto_sync_at = excluded.visto_sync_at,
         sincronizado_at = case when (c.nombre, c.nif, c.telefono, c.movil, c.email, c.direccion, c.cp, c.ciudad, c.provincia,
                                      c.bloqueado, c.privacidad, c.baja)
                                     is distinct from (excluded.nombre, excluded.nif, excluded.telefono, excluded.movil,
                                      excluded.email, excluded.direccion, excluded.cp, excluded.ciudad, excluded.provincia,
                                      excluded.bloqueado, excluded.privacidad, false)
                                then excluded.sincronizado_at else c.sincronizado_at end;
  get diagnostics n = row_count;
  return n;
end $$;

-- Al acabar: los de esas empresas que no han llegado en esta carga quedan de baja (no se borran). Si de una empresa
-- no ha llegado ninguno, no se toca (sería un fallo de lectura, no que BC se haya quedado sin clientes).
create or replace function public.ventas_bc_sync_clientes_cierre(p_empresas text[], p_ahora timestamptz, p_detalle jsonb)
 returns jsonb
 language plpgsql
 security definer
 set search_path to 'public'
as $$
declare nb integer := 0; n integer; e text; det jsonb := coalesce(p_detalle, '{}'::jsonb);
begin
  foreach e in array p_empresas loop
    if exists (select 1 from public.ventas_bc_cliente where empresa = e and visto_sync_at = p_ahora) then
      update public.ventas_bc_cliente set baja = true, sincronizado_at = p_ahora
       where empresa = e and not baja and visto_sync_at is distinct from p_ahora;
      get diagnostics n = row_count; nb := nb + n;
    end if;
  end loop;
  det := det || jsonb_build_object('de_baja_por_no_llegar', nb);
  insert into public.ventas_sync_estado as s (clave, ultimo_ok, ultimo_intento, ultimo_error, detalle)
  values ('bc_clientes', now(), now(), null, det)
  on conflict (clave) do update set ultimo_ok = now(), ultimo_intento = now(), ultimo_error = null, detalle = excluded.detalle;
  return det;
end $$;

revoke all on function public.ventas_bc_sync_clientes(text, jsonb, timestamptz),
                       public.ventas_bc_sync_clientes_cierre(text[], timestamptz, jsonb) from public, anon, authenticated;
grant execute on function public.ventas_bc_sync_clientes(text, jsonb, timestamptz),
                          public.ventas_bc_sync_clientes_cierre(text[], timestamptz, jsonb) to service_role;

-- 6. PROGRAMACIÓN: cada día a las 05:15 UTC (después de vehículos y compras de las 05:00). Usa los secretos del
--    Vault que creaste para el script 34 (ventas_sync_url y ventas_sync_guard).
create extension if not exists pg_net;
create extension if not exists pg_cron;
select cron.schedule('ventas-bc-clientes-diario', '15 5 * * *', $job$
  select net.http_post(
    url     := (select decrypted_secret from vault.decrypted_secrets where name = 'ventas_sync_url') || '/functions/v1/ventas-bc-sync',
    headers := jsonb_build_object('Content-Type', 'application/json',
                                  'x-guard', (select decrypted_secret from vault.decrypted_secrets where name = 'ventas_sync_guard')),
    body    := '{"partes":["clientes"]}'::jsonb,
    timeout_milliseconds := 150000)
$job$);
-- Comprobar: select jobname, schedule, active from cron.job;   ·   Resultado: select * from ventas_sync_estado;
