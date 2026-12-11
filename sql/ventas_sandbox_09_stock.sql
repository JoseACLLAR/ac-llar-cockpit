-- ======================================================================
-- CRM de ventas AC-LLAR · sql/ventas_sandbox_09_stock.sql
-- SOLO SANDBOX («AC-LLAR Sandbox CRM»), SQL Editor. Ejecutar DESPUÉS de los scripts 05 a 08. Repetible.
-- Qué hace (bloque 2, Jose 11/12/2026):
--   * Stock a vender: vista de prioridad por coste (ventas_stock_prioridad), datos de cada vehículo
--     (ventas_vehiculo_datos), vehículos vendidos (ventas_vehiculo_vendido) y uso en oportunidades (ventas_vehiculo_uso).
--   * Tablas nuevas: ventas_vehiculo (fecha de entrada editable, pagado manual, foto del vehículo) y su historial,
--     ventas_bc_factura_compra (copia provisional de BC), ventas_oportunidad_vehiculo (vehículos concretos en el
--     interés), ventas_cetelem_archivo y ventas_cetelem_movimiento (extractos de Cetelem) y la función de carga
--     ventas_cetelem_cargar.
--   * Reglas: un vehículo solo puede estar comprometido en una oportunidad; la oferta exige cliente de BC.
-- Qué toca: SOLO objetos del CRM (ventas_*). Nada del cockpit, nada de bc_* ni de HQ.
-- AVISO: añade la columna primera_vez a NUESTRA tabla provisional ventas_bc_producto (no borra nada) y
-- sustituye nuestras funciones ventas_oportunidad_reglas y ventas_oferta_valida.
-- En producción no hace falta: sql/ventas.sql ya lo lleva.
-- ======================================================================

-- 1. Día en que el vehículo llegó a la copia de BC
alter table public.ventas_bc_producto add column if not exists primera_vez date default current_date;

-- 2. Reglas de la oportunidad (añade el bloqueo del vehículo comprometido)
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
  -- 7 ter. Un vehículo solo puede estar comprometido o vendido en una oportunidad (Jose 11/12/2026).
  -- Si esa oportunidad pasa a Perdida (señal devuelta), el vehículo queda libre.
  if (f.compromiso or f.tipo = 'ganada') and new.vehiculo_bc_no is not null
     and (entra or tg_op = 'INSERT' or old.vehiculo_bc_no is distinct from new.vehiculo_bc_no) then
    perform pg_advisory_xact_lock(hashtext('ventas_vehiculo:' || new.vehiculo_bc_no));
    select o2.numero into v_otra from public.ventas_oportunidad o2 join public.ventas_fase f2 on f2.id = o2.fase_id
     where o2.vehiculo_bc_no = new.vehiculo_bc_no and o2.id <> new.id and not o2.anulada
       and (f2.compromiso or f2.tipo = 'ganada') limit 1;
    if v_otra is not null then
      raise exception 'El vehículo % ya está comprometido en la oportunidad %', new.vehiculo_bc_no, v_otra; end if;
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

-- 3. Ofertas: exigen cliente de BC
create or replace function public.ventas_oferta_valida()
 returns trigger
 language plpgsql
 set search_path to 'public'
as $$
begin
  if new.estado_vehiculo_id is not null and not public.ventas_catalogo_es(new.estado_vehiculo_id, 'estado_vehiculo') then
    raise exception 'estado_vehiculo_id no es de la lista estado_vehiculo'; end if;
  -- Para registrar una oferta, la ficha debe estar vinculada con un cliente de BC (Jose 11/12/2026)
  if tg_op = 'INSERT' and not exists (
       select 1 from public.ventas_oportunidad o join public.ventas_ficha fi on fi.id = o.ficha_id
        where o.id = new.oportunidad_id and fi.bc_no is not null) then
    raise exception 'Para registrar una oferta, vincula antes la ficha con un cliente de BC'; end if;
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

-- 4. Stock a vender
-- ----------------------------------------------------------------------
-- 13. STOCK A VENDER (bloque 2, Jose 11/12/2026; D-58, D-59)
-- Prioridad de los vehículos a la venta por su coste en stock, vehículos concretos en el interés,
-- bloqueo del vehículo comprometido, vehículos vendidos y carga de los extractos de Cetelem.
-- Todo nuevo (ventas_*). No escribe en BC, HQ ni bc_*.
-- ----------------------------------------------------------------------

-- Normaliza bastidores, matrículas y nº de factura: mayúsculas, solo letras y números
create or replace function public.ventas_norm(p text)
 returns text
 language sql
 immutable
 set search_path to 'public'
as $$ select nullif(upper(regexp_replace(coalesce(p, ''), '[^A-Za-z0-9]', '', 'g')), '') $$;

-- Facturas de compra de vehículos de BC (copia provisional; la llenará la sincronización). Vencimiento = cuándo
-- empieza a costar dinero el vehículo nuevo.
create table if not exists public.ventas_bc_factura_compra (
  no text not null,                     -- nº de factura de compra en BC
  proveedor_no text,
  proveedor_nombre text,
  documento_externo text,               -- nº de factura del fabricante (el «invoice» de Cetelem), si se puede
  fecha date,
  vencimiento date,
  importe_sin_iva numeric(12,2),
  importe_con_iva numeric(12,2),
  pendiente numeric(12,2),              -- informativo: no fiable con póliza Cetelem (Jose 11/12/2026)
  vehiculo_bc_no text,                  -- nº de producto de la línea del vehículo
  bastidor text,
  sincronizado_at timestamptz default now() not null,
  constraint ventas_bc_factura_compra_pkey primary key (no)
);
create index if not exists ventas_bc_fcompra_veh_idx on public.ventas_bc_factura_compra (vehiculo_bc_no);

-- Lo que pone el CRM sobre cada vehículo concreto (nº de producto de BC). Guarda una foto de sus datos
-- porque un vehículo vendido puede desaparecer de la copia de BC y lo queremos conservar para analizar su venta.
create table if not exists public.ventas_vehiculo (
  vehiculo_bc_no text not null,
  marca text,
  modelo text,
  tipo text,
  carroceria text,
  distribucion text,
  motor text,
  bastidor text,
  matricula text,
  codigo_ac text,
  fecha_stock date,                     -- entrada en stock editable (Jose 11/12/2026); vacía = la calculada
  pagado_manual boolean default false not null,
  pagado_at timestamptz,
  pagado_por text,
  nota text,
  created_at timestamptz default now() not null,
  created_by text not null,
  updated_at timestamptz default now() not null,
  updated_by text not null,
  constraint ventas_vehiculo_pkey primary key (vehiculo_bc_no)
);

create table if not exists public.ventas_vehiculo_historial (
  id bigint generated always as identity not null,
  vehiculo_bc_no text not null,
  fecha timestamptz default now() not null,
  autor_email text not null,
  campo text not null,
  valor_anterior text,
  valor_nuevo text,
  constraint ventas_vehiculo_historial_pkey primary key (id)
);
create index if not exists ventas_veh_hist_idx on public.ventas_vehiculo_historial (vehiculo_bc_no, fecha);

-- Foto de los datos de BC y sello de quién marca «pagado»
create or replace function public.ventas_vehiculo_antes()
 returns trigger
 language plpgsql
 set search_path to 'public'
as $$
declare p record;
begin
  select * into p from public.ventas_bc_producto x where x.no = new.vehiculo_bc_no;
  if found then
    new.marca := p.marca; new.modelo := p.modelo; new.tipo := p.tipo; new.carroceria := p.carroceria;
    new.distribucion := p.distribucion; new.motor := p.motor; new.bastidor := p.bastidor;
    new.matricula := p.matricula; new.codigo_ac := p.codigo_ac;
  elsif tg_op = 'INSERT' then
    raise exception 'El vehículo % no está en la copia de BC', new.vehiculo_bc_no;
  end if;
  if tg_op = 'INSERT' and new.pagado_manual
     or tg_op = 'UPDATE' and new.pagado_manual is distinct from old.pagado_manual then
    new.pagado_at := case when new.pagado_manual then now() end;
    new.pagado_por := case when new.pagado_manual then coalesce(public.ventas_email(), 'sistema') end;
  end if;
  return new;
end $$;

create or replace function public.ventas_vehiculo_traza()
 returns trigger
 language plpgsql
 security definer
 set search_path to 'public'
as $$
declare e text := coalesce(public.ventas_email(), 'sistema'); o jsonb; n jsonb; c text;
begin
  o := case when tg_op = 'UPDATE' then to_jsonb(old) else '{}'::jsonb end; n := to_jsonb(new);
  foreach c in array array['fecha_stock','pagado_manual','nota'] loop
    if (o -> c is distinct from n -> c) and not (tg_op = 'INSERT' and coalesce(n ->> c, 'false') = 'false') then
      insert into public.ventas_vehiculo_historial (vehiculo_bc_no, autor_email, campo, valor_anterior, valor_nuevo)
      values (new.vehiculo_bc_no, e, c, o ->> c, n ->> c);
    end if;
  end loop;
  return null;
end $$;

drop trigger if exists ventas_vehiculo_antes on public.ventas_vehiculo;
create trigger ventas_vehiculo_antes before insert or update on public.ventas_vehiculo
  for each row execute function public.ventas_vehiculo_antes();
drop trigger if exists ventas_vehiculo_sello on public.ventas_vehiculo;
create trigger ventas_vehiculo_sello before insert or update on public.ventas_vehiculo
  for each row execute function public.ventas_sello();
drop trigger if exists ventas_vehiculo_traza on public.ventas_vehiculo;
create trigger ventas_vehiculo_traza after insert or update on public.ventas_vehiculo
  for each row execute function public.ventas_vehiculo_traza();

-- Crea (o refresca) la foto del vehículo. La usan los triggers de interés, oferta y oportunidad.
create or replace function public.ventas_vehiculo_asegurar(p_no text)
 returns void
 language plpgsql
 security definer
 set search_path to 'public'
as $$
begin
  if p_no is null or not exists (select 1 from public.ventas_bc_producto where no = p_no) then return; end if;
  insert into public.ventas_vehiculo (vehiculo_bc_no) values (p_no)
  on conflict (vehiculo_bc_no) do update set vehiculo_bc_no = excluded.vehiculo_bc_no;
end $$;

-- Vehículos concretos en el interés de la oportunidad (varios; Jose 11/12/2026)
create table if not exists public.ventas_oportunidad_vehiculo (
  oportunidad_id uuid not null,
  vehiculo_bc_no text not null,
  created_at timestamptz default now() not null,
  created_by text,
  constraint ventas_oportunidad_vehiculo_pkey primary key (oportunidad_id, vehiculo_bc_no),
  constraint ventas_op_veh_op_fkey foreign key (oportunidad_id) references public.ventas_oportunidad(id)
);
create index if not exists ventas_op_veh_veh_idx on public.ventas_oportunidad_vehiculo (vehiculo_bc_no);

create or replace function public.ventas_op_vehiculo_antes()
 returns trigger
 language plpgsql
 set search_path to 'public'
as $$
begin
  if not exists (select 1 from public.ventas_bc_producto p where p.no = new.vehiculo_bc_no) then
    raise exception 'El vehículo % no está en la copia de BC', new.vehiculo_bc_no; end if;
  new.created_at := now();
  new.created_by := coalesce(public.ventas_email(), 'sistema');
  return new;
end $$;

-- Historial (campo interes_vehiculo) y foto del vehículo
create or replace function public.ventas_op_vehiculo_despues()
 returns trigger
 language plpgsql
 security definer
 set search_path to 'public'
as $$
declare e text := coalesce(public.ventas_email(), 'sistema'); r record;
begin
  if tg_op = 'DELETE' then r := old; else r := new; end if;
  if tg_op = 'INSERT' then perform public.ventas_vehiculo_asegurar(new.vehiculo_bc_no); end if;
  insert into public.ventas_historial (oportunidad_id, autor_email, campo, valor_anterior, valor_nuevo)
  values (r.oportunidad_id, e, 'interes_vehiculo',
          case when tg_op = 'DELETE' then r.vehiculo_bc_no end,
          case when tg_op = 'INSERT' then r.vehiculo_bc_no end);
  return null;
end $$;

drop trigger if exists ventas_op_veh_antes on public.ventas_oportunidad_vehiculo;
create trigger ventas_op_veh_antes before insert on public.ventas_oportunidad_vehiculo
  for each row execute function public.ventas_op_vehiculo_antes();
drop trigger if exists ventas_op_veh_despues on public.ventas_oportunidad_vehiculo;
create trigger ventas_op_veh_despues after insert or delete on public.ventas_oportunidad_vehiculo
  for each row execute function public.ventas_op_vehiculo_despues();

-- El vehículo del compromiso / Ganada y el de cada oferta entran también en el interés (rastro completo).
create or replace function public.ventas_vehiculo_al_interes()
 returns trigger
 language plpgsql
 security definer
 set search_path to 'public'
as $$
declare v_op uuid;
begin
  if tg_table_name = 'ventas_oferta' then v_op := new.oportunidad_id; else v_op := new.id; end if;
  if new.vehiculo_bc_no is not null
     and (tg_op = 'INSERT' or old.vehiculo_bc_no is distinct from new.vehiculo_bc_no) then
    insert into public.ventas_oportunidad_vehiculo (oportunidad_id, vehiculo_bc_no)
    values (v_op, new.vehiculo_bc_no) on conflict do nothing;
  end if;
  return null;
end $$;

drop trigger if exists ventas_oportunidad_veh_interes on public.ventas_oportunidad;
create trigger ventas_oportunidad_veh_interes after insert or update on public.ventas_oportunidad
  for each row execute function public.ventas_vehiculo_al_interes();
drop trigger if exists ventas_oferta_veh_interes on public.ventas_oferta;
create trigger ventas_oferta_veh_interes after insert or update on public.ventas_oferta
  for each row execute function public.ventas_vehiculo_al_interes();

-- Extractos de Cetelem. Cada movimiento se guarda una sola vez aunque llegue en varios archivos
-- (mismo criterio que el Power Query de Jose). Si un movimiento ya cargado llega con otros importes,
-- la carga entera se rechaza para revisar el Excel (Jose 11/12/2026).
create table if not exists public.ventas_cetelem_archivo (
  id bigint generated always as identity not null,
  nombre text not null,
  filas integer not null,
  nuevos integer not null,
  repetidos integer not null,
  intereses_nuevos numeric(14,2) not null,
  cargado_at timestamptz default now() not null,
  cargado_por text not null,
  constraint ventas_cetelem_archivo_pkey primary key (id)
);

create table if not exists public.ventas_cetelem_movimiento (
  id bigint generated always as identity not null,
  archivo_id bigint not null,           -- archivo en el que llegó por primera vez
  fecha_financiacion date,              -- financial_date
  inicio date not null,                 -- start_date
  fin date not null,                    -- end_date
  factura text not null,                -- invoice (factura del fabricante)
  bastidor text,                        -- vin
  bastidor_norm text generated always as (public.ventas_norm(bastidor)) stored,
  matricula text,                       -- license
  marca text,                           -- brand
  modelo text,                          -- model
  concepto text,                        -- concept
  importe_inicial numeric(14,2),        -- initial_amount
  capital_pendiente numeric(14,2),      -- amount_outstanding
  dias integer,                         -- days
  intereses numeric(14,5),              -- charges
  tipo_interes numeric(8,4),            -- type (en %)
  abono numeric(14,2),                  -- repayment
  cliente text,                         -- client
  contrato text,                        -- contract_number
  motivo text not null,                 -- reason: Interés Normal / Abono Parcial / Abono Total Concesionario
  moneda text,
  condicion text,                       -- sale_condition
  pedido text,                          -- order_number
  ci_code text,
  constraint ventas_cetelem_movimiento_pkey primary key (id),
  constraint ventas_cetelem_mov_archivo_fkey foreign key (archivo_id) references public.ventas_cetelem_archivo(id)
);
create unique index if not exists ventas_cetelem_mov_clave on public.ventas_cetelem_movimiento
  (factura, coalesce(bastidor, ''), inicio, fin, motivo);
create index if not exists ventas_cetelem_mov_bastidor_idx on public.ventas_cetelem_movimiento (bastidor_norm);

-- Carga (o simula, p_guardar = false) los movimientos de uno o varios extractos de una vez.
-- p_movimientos: array JSON; cada elemento con «archivo» y las columnas de ventas_cetelem_movimiento.
-- Devuelve el resumen. Solo admin y gestores. SECURITY INVOKER: graba con los permisos de quien carga.
create or replace function public.ventas_cetelem_cargar(p_movimientos jsonb, p_guardar boolean default false)
 returns jsonb
 language plpgsql
 set search_path to 'public'
as $$
declare
  v_cambiados jsonb; v_res jsonb; v_arch jsonb; a record; v_id bigint;
begin
  if not ((select public.mi_rol()) = 'admin' or public.ventas_es_gestor()) then
    raise exception 'Solo administradores y gestores del CRM cargan los extractos de Cetelem'; end if;
  if jsonb_typeof(p_movimientos) is distinct from 'array' or jsonb_array_length(p_movimientos) = 0 then
    raise exception 'No hay movimientos que cargar'; end if;

  create temp table if not exists ventas_tmp_cetelem (
    n bigint, archivo text, fecha_financiacion date, inicio date, fin date, factura text, bastidor text,
    matricula text, marca text, modelo text, concepto text, importe_inicial numeric, capital_pendiente numeric,
    dias integer, intereses numeric, tipo_interes numeric, abono numeric, cliente text, contrato text,
    motivo text, moneda text, condicion text, pedido text, ci_code text, nuevo boolean, primero boolean
  ) on commit drop;
  truncate ventas_tmp_cetelem;

  insert into ventas_tmp_cetelem (n, archivo, fecha_financiacion, inicio, fin, factura, bastidor, matricula, marca,
    modelo, concepto, importe_inicial, capital_pendiente, dias, intereses, tipo_interes, abono, cliente, contrato,
    motivo, moneda, condicion, pedido, ci_code)
  select e.n, nullif(trim(x.archivo), ''), x.fecha_financiacion, x.inicio, x.fin, nullif(trim(x.factura), ''),
         nullif(trim(x.bastidor), ''), nullif(trim(x.matricula), ''), nullif(trim(x.marca), ''), nullif(trim(x.modelo), ''),
         nullif(trim(x.concepto), ''), round(x.importe_inicial, 2), round(x.capital_pendiente, 2), x.dias,
         round(x.intereses, 5), round(x.tipo_interes, 4), round(x.abono, 2), nullif(trim(x.cliente), ''),
         nullif(trim(x.contrato), ''), nullif(trim(x.motivo), ''), nullif(trim(x.moneda), ''),
         nullif(trim(x.condicion), ''), nullif(trim(x.pedido), ''), nullif(trim(x.ci_code), '')
    from jsonb_array_elements(p_movimientos) with ordinality as e(j, n)
    cross join lateral jsonb_to_record(e.j) as x(archivo text, fecha_financiacion date, inicio date, fin date,
      factura text, bastidor text, matricula text, marca text, modelo text, concepto text, importe_inicial numeric,
      capital_pendiente numeric, dias integer, intereses numeric, tipo_interes numeric, abono numeric, cliente text,
      contrato text, motivo text, moneda text, condicion text, pedido text, ci_code text);

  if exists (select 1 from ventas_tmp_cetelem where archivo is null or factura is null or inicio is null
                                                  or fin is null or motivo is null) then
    raise exception 'Hay filas sin archivo, factura, fechas de periodo o motivo: revisa el Excel'; end if;

  -- Movimientos repetidos con importes distintos (dentro de la carga o frente a lo ya cargado): no se graba nada
  with t as (
    select factura, coalesce(bastidor, '') b, inicio, fin, motivo,
           row(fecha_financiacion, importe_inicial, capital_pendiente, dias, intereses, tipo_interes, abono)::text v,
           archivo
      from ventas_tmp_cetelem
    union all
    select m.factura, coalesce(m.bastidor, ''), m.inicio, m.fin, m.motivo,
           row(m.fecha_financiacion, m.importe_inicial, m.capital_pendiente, m.dias, m.intereses, m.tipo_interes, m.abono)::text,
           '(ya cargado: ' || ca.nombre || ')'
      from public.ventas_cetelem_movimiento m join public.ventas_cetelem_archivo ca on ca.id = m.archivo_id
     where (m.factura, coalesce(m.bastidor, ''), m.inicio, m.fin, m.motivo) in
           (select factura, coalesce(bastidor, ''), inicio, fin, motivo from ventas_tmp_cetelem))
  select jsonb_agg(jsonb_build_object('factura', factura, 'bastidor', b, 'inicio', inicio, 'fin', fin,
                                      'motivo', motivo, 'archivos', archivos))
    into v_cambiados
    from (select factura, b, inicio, fin, motivo, string_agg(distinct archivo, ', ') archivos
            from t group by 1, 2, 3, 4, 5 having count(distinct v) > 1 limit 50) c;
  if v_cambiados is not null then
    return jsonb_build_object('ok', false, 'guardado', false, 'cambiados', v_cambiados,
      'mensaje', 'Hay movimientos ya cargados que llegan con importes distintos. No se ha grabado nada: revisa el Excel.');
  end if;

  -- Nuevos = no están en la base; «primero» = primera aparición dentro de esta carga
  update ventas_tmp_cetelem t set nuevo = not exists (
    select 1 from public.ventas_cetelem_movimiento m
     where m.factura = t.factura and coalesce(m.bastidor, '') = coalesce(t.bastidor, '')
       and m.inicio = t.inicio and m.fin = t.fin and m.motivo = t.motivo);
  update ventas_tmp_cetelem t set primero = t.n = (
    select min(n) from ventas_tmp_cetelem u
     where u.factura = t.factura and coalesce(u.bastidor, '') = coalesce(t.bastidor, '')
       and u.inicio = t.inicio and u.fin = t.fin and u.motivo = t.motivo);

  select jsonb_agg(jsonb_build_object('nombre', archivo, 'filas', filas, 'nuevos', nuevos,
                                      'repetidos', filas - nuevos, 'intereses_nuevos', intereses_nuevos) order by archivo)
    into v_arch
    from (select archivo, count(*) filas, count(*) filter (where nuevo and primero) nuevos,
                 round(coalesce(sum(intereses) filter (where nuevo and primero), 0), 2) intereses_nuevos
            from ventas_tmp_cetelem group by archivo) s;

  v_res := jsonb_build_object(
    'ok', true, 'guardado', p_guardar, 'archivos', v_arch,
    'filas', (select count(*) from ventas_tmp_cetelem),
    'nuevos', (select count(*) from ventas_tmp_cetelem where nuevo and primero),
    'repetidos', (select count(*) from ventas_tmp_cetelem where not (nuevo and primero)),
    'intereses_nuevos', (select round(coalesce(sum(intereses), 0), 2) from ventas_tmp_cetelem where nuevo and primero),
    'vehiculos_nuevos', (select count(distinct (factura, bastidor)) from ventas_tmp_cetelem t where nuevo and primero
                           and not exists (select 1 from public.ventas_cetelem_movimiento m
                                            where m.factura = t.factura and coalesce(m.bastidor, '') = coalesce(t.bastidor, ''))),
    'sin_cruce', (select coalesce(jsonb_agg(distinct jsonb_build_object('factura', factura, 'bastidor', bastidor,
                                                                        'marca', marca, 'modelo', modelo)), '[]'::jsonb)
                    from ventas_tmp_cetelem t
                   where not exists (select 1 from public.ventas_bc_producto p
                                      where public.ventas_norm(p.bastidor) = public.ventas_norm(t.bastidor))));

  if p_guardar then
    for a in select r.nombre as archivo, r.filas, r.nuevos, r.repetidos, r.intereses_nuevos
               from jsonb_to_recordset(v_arch) as r(nombre text, filas int, nuevos int, repetidos int, intereses_nuevos numeric) loop
      insert into public.ventas_cetelem_archivo (nombre, filas, nuevos, repetidos, intereses_nuevos, cargado_por)
      values (a.archivo, a.filas, a.nuevos, a.repetidos, a.intereses_nuevos, coalesce(public.ventas_email(), 'sistema'))
      returning id into v_id;
      insert into public.ventas_cetelem_movimiento (archivo_id, fecha_financiacion, inicio, fin, factura, bastidor,
        matricula, marca, modelo, concepto, importe_inicial, capital_pendiente, dias, intereses, tipo_interes, abono,
        cliente, contrato, motivo, moneda, condicion, pedido, ci_code)
      select v_id, fecha_financiacion, inicio, fin, factura, bastidor, matricula, marca, modelo, concepto,
             importe_inicial, capital_pendiente, dias, intereses, tipo_interes, abono, cliente, contrato, motivo,
             moneda, condicion, pedido, ci_code
        from ventas_tmp_cetelem where archivo = a.archivo and nuevo and primero;
    end loop;
  end if;
  return v_res;
end $$;

-- Datos de cada vehículo concreto: copia de BC (o la foto si ya no está), entrada en stock, pagado, Cetelem,
-- factura de compra y entrada en HQ.
create or replace view public.ventas_vehiculo_datos with (security_invoker = true) as
with cet as (
  select bastidor_norm,
         round(sum(intereses), 2)                                       as intereses,
         min(inicio) filter (where intereses > 0)                       as primer_interes,
         max(fin) filter (where intereses > 0)                          as ultimo_interes,
         min(inicio) filter (where motivo ilike 'abono total%')         as fecha_abono_total,
         min(fecha_financiacion)                                        as fecha_financiacion
    from public.ventas_cetelem_movimiento
   where bastidor_norm is not null
   group by bastidor_norm)
select b.no,
       coalesce(p.marca, v.marca) as marca, coalesce(p.modelo, v.modelo) as modelo, coalesce(p.tipo, v.tipo) as tipo,
       coalesce(p.carroceria, v.carroceria) as carroceria, coalesce(p.distribucion, v.distribucion) as distribucion,
       coalesce(p.motor, v.motor) as motor, coalesce(p.bastidor, v.bastidor) as bastidor,
       coalesce(p.matricula, v.matricula) as matricula, coalesce(p.codigo_ac, v.codigo_ac) as codigo_ac,
       p.no is not null as en_bc, p.inventario, p.precio_venta, p.primera_vez,
       v.fecha_stock as fecha_stock_manual,
       coalesce(v.fecha_stock, fc.fecha, cet.fecha_financiacion, p.primera_vez) as fecha_stock,
       coalesce(v.pagado_manual, false) or cet.fecha_abono_total is not null as pagado,
       case when coalesce(v.pagado_manual, false) then 'manual'
            when cet.fecha_abono_total is not null then 'cetelem' end as pagado_origen,
       coalesce(cet.fecha_abono_total, v.pagado_at::date) as fecha_pagado,
       v.nota,
       fc.no as factura_compra_no, fc.fecha as factura_compra_fecha, fc.vencimiento as factura_compra_vencimiento,
       fc.pendiente as factura_compra_pendiente,
       cet.bastidor_norm is not null as en_cetelem, cet.fecha_financiacion, cet.primer_interes, cet.ultimo_interes,
       cet.fecha_abono_total, coalesce(cet.intereses, 0) as intereses_cetelem,
       hq.codigo as hq_codigo, hq.estatus as hq_estatus, hq.fecha_entrada as hq_fecha_entrada,
       (hq.fecha_entrada + interval '23 months')::date as alquiler_optimo,
       (hq.fecha_entrada + interval '24 months')::date as alquiler_limite
  from (select no from public.ventas_bc_producto union select vehiculo_bc_no from public.ventas_vehiculo) b
  left join public.ventas_bc_producto p on p.no = b.no
  left join public.ventas_vehiculo v on v.vehiculo_bc_no = b.no
  left join lateral (
    select f.* from public.ventas_bc_factura_compra f
     where f.vehiculo_bc_no = b.no
        or (coalesce(p.bastidor, v.bastidor) is not null
            and public.ventas_norm(f.bastidor) = public.ventas_norm(coalesce(p.bastidor, v.bastidor)))
     order by f.fecha desc nulls last limit 1) fc on true
  left join cet on cet.bastidor_norm = public.ventas_norm(coalesce(p.bastidor, v.bastidor))
  left join lateral (
    select h.* from public.ventas_hq_vehiculo h
     where (coalesce(p.codigo_ac, v.codigo_ac) is not null and h.codigo = coalesce(p.codigo_ac, v.codigo_ac))
        or (coalesce(p.bastidor, v.bastidor) is not null
            and public.ventas_norm(h.bastidor) = public.ventas_norm(coalesce(p.bastidor, v.bastidor)))
        or (coalesce(p.matricula, v.matricula) is not null
            and public.ventas_norm(h.matricula) = public.ventas_norm(coalesce(p.matricula, v.matricula)))
     limit 1) hq on true;

-- Stock a vender por prioridad (D-58 adaptado, Jose 11/12/2026). Solo a la venta y sin compromiso.
-- nivel/grupo: 1.1 ocasión pagado · 1.2 nuevo pagado · 2.1 alquiler con 23 meses o más · 2.2 nuevo generando
-- intereses en Cetelem · 3.1 nuevo aún sin coste · 3.2 alquiler con menos de 23 meses · vacío = sin nivel.
-- Orden: nivel, grupo, fecha_clave (la más antigua o la más próxima primero).
create or replace view public.ventas_stock_prioridad with (security_invoker = true) as
with x as (
  select d.*, lower(coalesce(d.tipo, '')) as t
    from public.ventas_vehiculo_venta vv
    join public.ventas_vehiculo_datos d on d.no = vv.no
   where vv.comprometido_en is null),
n as (
  select x.*,
    case when t in ('ocasión','ocasion') and pagado then 1
         when t = 'nuevo' and pagado then 1
         when t = 'alquiler' and hq_fecha_entrada is not null and current_date >= alquiler_optimo then 2
         when t = 'nuevo' and primer_interes is not null and fecha_abono_total is null then 2
         when t = 'nuevo' and (factura_compra_vencimiento is not null or en_cetelem) then 3
         when t = 'alquiler' and hq_fecha_entrada is not null then 3 end as nivel,
    case when t in ('ocasión','ocasion') and pagado then 1
         when t = 'nuevo' and pagado then 2
         when t = 'alquiler' and hq_fecha_entrada is not null and current_date >= alquiler_optimo then 1
         when t = 'nuevo' and primer_interes is not null and fecha_abono_total is null then 2
         when t = 'nuevo' and (factura_compra_vencimiento is not null or en_cetelem) then 1
         when t = 'alquiler' and hq_fecha_entrada is not null then 2 end as grupo
    from x)
select n.*,
  case nivel * 10 + grupo
    when 11 then fecha_stock when 12 then fecha_stock
    when 21 then alquiler_optimo when 22 then primer_interes
    when 31 then factura_compra_vencimiento when 32 then alquiler_optimo end as fecha_clave,
  case nivel * 10 + grupo
    when 11 then 'Ocasión pagado' when 12 then 'Nuevo pagado'
    when 21 then case when current_date >= alquiler_limite then 'Alquiler: pasado de 2 años' else 'Alquiler: en su punto óptimo (23 meses)' end
    when 22 then 'Cetelem: generando intereses'
    when 31 then case when factura_compra_vencimiento is null then 'Cetelem: aún sin intereses' else 'Factura de compra sin vencer' end
    when 32 then 'Alquiler: menos de 23 meses'
    else case when t like 'gesti%' then 'Gestión de venta' when t = 'nuevo' then 'Nuevo sin factura de compra ni Cetelem'
              when t in ('ocasión','ocasion') then 'Ocasión sin marcar como pagado'
              when t = 'alquiler' then 'Alquiler sin fecha de entrada en HQ' else 'Sin datos para clasificar' end end as motivo,
  (select count(*) from public.ventas_oportunidad_vehiculo ov
     join public.ventas_oportunidad o on o.id = ov.oportunidad_id
     join public.ventas_fase f on f.id = o.fase_id
    where ov.vehiculo_bc_no = n.no and not o.anulada and f.tipo in ('abierta','aplazada')) as oportunidades_abiertas
  from n;

-- En qué oportunidades está cada vehículo concreto (aviso de cruce y bloqueo en color)
create or replace view public.ventas_vehiculo_uso with (security_invoker = true) as
select ov.vehiculo_bc_no, ov.oportunidad_id, ov.created_at as desde, o.numero, o.responsable_email,
       f.nombre as fase_nombre, f.tipo as fase_tipo, o.anulada,
       (o.vehiculo_bc_no = ov.vehiculo_bc_no and not o.anulada and (f.compromiso or f.tipo = 'ganada')) as lo_compromete
  from public.ventas_oportunidad_vehiculo ov
  join public.ventas_oportunidad o on o.id = ov.oportunidad_id
  join public.ventas_fase f on f.id = o.fase_id;

-- Vehículos comprometidos o vendidos, para analizar su proceso de venta
create or replace view public.ventas_vehiculo_vendido with (security_invoker = true) as
select d.no, d.marca, d.modelo, d.tipo, d.carroceria, d.distribucion, d.bastidor, d.matricula, d.codigo_ac,
       d.fecha_stock, d.intereses_cetelem, d.factura_compra_no, d.hq_fecha_entrada,
       o.id as oportunidad_id, o.numero, o.responsable_email, f.nombre as fase_nombre, f.tipo as fase_tipo,
       o.fecha_compromiso, o.importe_senal, o.importe_compromiso, o.factura_bc_no, o.fecha_real_factura, o.importe_final,
       coalesce(o.fecha_compromiso, o.fecha_real_factura) - d.fecha_stock as dias_en_stock,
       (select count(*) from public.ventas_oportunidad_vehiculo ov where ov.vehiculo_bc_no = d.no) as oportunidades_total,
       (select count(*) from public.ventas_oferta ofe where ofe.vehiculo_bc_no = d.no) as ofertas_total
  from public.ventas_oportunidad o
  join public.ventas_fase f on f.id = o.fase_id
  join public.ventas_vehiculo_datos d on d.no = o.vehiculo_bc_no
 where not o.anulada and (f.compromiso or f.tipo = 'ganada');

-- Seguridad: leen admin, comercial y gestores (también los intereses, Jose 11/12/2026).
-- Escriben: ventas_vehiculo y Cetelem, admin y gestores; interés de vehículos, quien puede editar la oportunidad.
alter table public.ventas_bc_factura_compra    enable row level security;
alter table public.ventas_vehiculo             enable row level security;
alter table public.ventas_vehiculo_historial   enable row level security;
alter table public.ventas_oportunidad_vehiculo enable row level security;
alter table public.ventas_cetelem_archivo      enable row level security;
alter table public.ventas_cetelem_movimiento   enable row level security;

do $$
declare r record;
begin
  for r in select * from (values
    ('ventas_bc_factura_compra', 'ventas_bc_factura_compra leer', 'select',
       'using ((select public.mi_rol()) in (''admin'',''comercial'') or (select public.ventas_es_gestor()))'),
    ('ventas_vehiculo', 'ventas_vehiculo leer', 'select',
       'using ((select public.mi_rol()) in (''admin'',''comercial'') or (select public.ventas_es_gestor()))'),
    ('ventas_vehiculo', 'ventas_vehiculo crear', 'insert',
       'with check ((select public.mi_rol()) in (''admin'') or (select public.ventas_es_gestor()))'),
    ('ventas_vehiculo', 'ventas_vehiculo editar', 'update',
       'using ((select public.mi_rol()) in (''admin'') or (select public.ventas_es_gestor())) with check ((select public.mi_rol()) in (''admin'') or (select public.ventas_es_gestor()))'),
    ('ventas_vehiculo_historial', 'ventas_vehiculo_historial leer', 'select',
       'using ((select public.mi_rol()) in (''admin'',''comercial'') or (select public.ventas_es_gestor()))'),
    ('ventas_oportunidad_vehiculo', 'ventas_op_veh leer', 'select',
       'using ((select public.mi_rol()) in (''admin'',''comercial'') or (select public.ventas_es_gestor()))'),
    ('ventas_oportunidad_vehiculo', 'ventas_op_veh crear', 'insert',
       'with check (((select public.mi_rol()) in (''admin'',''comercial'') and public.ventas_puede_editar(oportunidad_id)) or (select public.ventas_es_gestor()))'),
    ('ventas_oportunidad_vehiculo', 'ventas_op_veh quitar', 'delete',
       'using (((select public.mi_rol()) in (''admin'',''comercial'') and public.ventas_puede_editar(oportunidad_id)) or (select public.ventas_es_gestor()))'),
    ('ventas_cetelem_archivo', 'ventas_cetelem_archivo leer', 'select',
       'using ((select public.mi_rol()) in (''admin'',''comercial'') or (select public.ventas_es_gestor()))'),
    ('ventas_cetelem_archivo', 'ventas_cetelem_archivo crear', 'insert',
       'with check ((select public.mi_rol()) in (''admin'') or (select public.ventas_es_gestor()))'),
    ('ventas_cetelem_movimiento', 'ventas_cetelem_movimiento leer', 'select',
       'using ((select public.mi_rol()) in (''admin'',''comercial'') or (select public.ventas_es_gestor()))'),
    ('ventas_cetelem_movimiento', 'ventas_cetelem_movimiento crear', 'insert',
       'with check ((select public.mi_rol()) in (''admin'') or (select public.ventas_es_gestor()))')
  ) as t(tabla, nombre, accion, regla) loop
    if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = r.tabla and policyname = r.nombre) then
      execute format('create policy %I on public.%I for %s to authenticated %s', r.nombre, r.tabla, r.accion, r.regla);
    end if;
  end loop;
end $$;

revoke all on public.ventas_bc_factura_compra, public.ventas_vehiculo, public.ventas_vehiculo_historial,
              public.ventas_oportunidad_vehiculo, public.ventas_cetelem_archivo, public.ventas_cetelem_movimiento,
              public.ventas_vehiculo_datos, public.ventas_stock_prioridad, public.ventas_vehiculo_uso,
              public.ventas_vehiculo_vendido
  from anon;
revoke execute on function public.ventas_cetelem_cargar(jsonb, boolean), public.ventas_vehiculo_asegurar(text),
              public.ventas_norm(text)
  from anon;

-- Fin de la sección 13
