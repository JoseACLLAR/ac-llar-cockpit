-- ======================================================================
-- CRM de ventas AC-LLAR · sql/ventas_sandbox_15_vehiculos_manuales.sql
-- SOLO SANDBOX, SQL Editor. Ejecutar DESPUÉS del script 14. Repetible.
-- Qué hace (Jose 13/12/2026, propuesta PROPUESTA_vehiculos_manuales_2026-12-13.md aprobada):
--   * Tabla nueva ventas_vehiculo_manual: vehículos dados de alta a mano (Gestión de venta y cualquiera que no llegue
--     de BC o HQ). Código MAN-0001… Los dan de alta todos los roles del CRM; editan quien lo dio de alta, admin y
--     gestores. Nunca se borran (baja con motivo). Gestión de venta exige propietario (ficha del CRM).
--   * No deja duplicar: mismo bastidor o matrícula en BC, HQ u otro manual.
--   * Vista nueva ventas_producto (BC + manuales). Las reglas y vistas del CRM pasan a leer de ella.
--   * Gestión de venta entra en el nivel 3.3 («sin coste»), por fecha de entrada.
--   * Vista ventas_vehiculo_manual_coincide y función ventas_vehiculo_pasar_a_bc: si luego llega de BC el mismo
--     vehículo, un admin o gestor lo pasa a BC (oportunidades, intereses y ofertas) y el manual queda «sustituido».
-- Incluye también lo del script 14 (ocasión siempre pagado).
-- Qué toca: SOLO objetos del CRM (ventas_*). Sustituye nuestras funciones ventas_oportunidad_reglas,
--   ventas_oferta_valida, ventas_vehiculo_antes, ventas_vehiculo_asegurar, ventas_op_vehiculo_antes,
--   ventas_op_vehiculo_despues y ventas_quitar_eleccion, y nuestras vistas ventas_vehiculo_venta,
--   ventas_vehiculo_datos y ventas_stock_prioridad (mismas columnas). Nada del cockpit, de bc_* ni de HQ.
-- ======================================================================

-- 1. Tabla de vehículos manuales y vista ventas_producto
-- Vehículos dados de alta a mano (Jose 13/12/2026): «Gestión de venta» (no están en BC ni en HQ) y cualquier vehículo
-- concreto que no llegue de BC o HQ. Código automático MAN-0001… Nunca se borran: se dan de baja con motivo.
-- Si luego llega de BC el mismo vehículo, un admin lo pasa a BC (ventas_vehiculo_pasar_a_bc) y queda «sustituido».
create sequence if not exists public.ventas_vehiculo_manual_seq;
create table if not exists public.ventas_vehiculo_manual (
  no text default ('MAN-' || lpad(nextval('public.ventas_vehiculo_manual_seq')::text, 4, '0')) not null,
  tipo text not null,                   -- nombre de la lista «estado_vehiculo» (Nuevo, Alquiler, Ocasión, Gestión de venta)
  marca text not null,
  modelo text not null,
  carroceria text,
  distribucion text,
  chasis text,                          -- base, potencia y cambio (p. ej. FIAT 140 CV)
  bastidor text,
  matricula text,
  codigo_ac text,
  kilometros numeric(12,2),
  fecha_matriculacion date,
  ubicacion text,
  precio_venta numeric(12,2),
  temporada text,
  fecha_entrada date default current_date not null,   -- entrada en stock (editable)
  propietario_ficha_id uuid,            -- Gestión de venta: ficha del CRM del propietario (obligatoria)
  nota text,
  baja boolean default false not null,
  baja_at timestamptz,
  baja_por text,
  baja_motivo text,
  sustituido_por text,                  -- nº de producto de BC cuando un admin lo pasa a BC
  sustituido_at timestamptz,
  sustituido_quien text,
  created_at timestamptz default now() not null,
  created_by text not null,
  updated_at timestamptz default now() not null,
  updated_by text not null,
  constraint ventas_vehiculo_manual_pkey primary key (no),
  constraint ventas_veh_manual_ident_check check (coalesce(bastidor, matricula) is not null),
  constraint ventas_veh_manual_prop_fkey foreign key (propietario_ficha_id) references public.ventas_ficha(id)
);
create index if not exists ventas_veh_manual_prop_idx on public.ventas_vehiculo_manual (propietario_ficha_id);

-- Todos los vehículos que usa el CRM: la copia de BC más los dados de alta a mano (no se les ve diferencia salvo el
-- código MAN-…). Mismas columnas y en el mismo orden que ventas_bc_producto (se construye leyendo sus columnas, porque
-- la copia de BC es provisional y puede cambiar). Los manuales dados de baja o pasados a BC salen como «bloqueado».
do $$
declare c record; lista text := ''; expr text;
  mapa jsonb := jsonb_build_object(
    'no', 'm.no', 'descripcion', '''Alta manual''', 'marca', 'm.marca', 'modelo', 'm.modelo', 'tipo', 'm.tipo',
    'carroceria', 'm.carroceria', 'distribucion', 'm.distribucion', 'chasis', 'm.chasis', 'temporada', 'm.temporada',
    'kilometros', 'm.kilometros', 'fecha_matriculacion', 'm.fecha_matriculacion', 'ubicacion', 'm.ubicacion',
    'bastidor', 'm.bastidor', 'matricula', 'm.matricula', 'codigo_ac', 'm.codigo_ac', 'inventario', '1',
    'precio_venta', 'm.precio_venta', 'bloqueado', '(m.baja or m.sustituido_por is not null)',
    'primera_vez', 'm.fecha_entrada', 'sincronizado_at', 'm.updated_at');
begin
  for c in select a.attname, format_type(a.atttypid, a.atttypmod) as tipo
             from pg_attribute a where a.attrelid = 'public.ventas_bc_producto'::regclass and a.attnum > 0 and not a.attisdropped
            order by a.attnum loop
    expr := coalesce(mapa ->> c.attname, 'null');
    lista := lista || case when lista = '' then '' else ', ' end || format('(%s)::%s as %I', expr, c.tipo, c.attname);
  end loop;
  execute 'create or replace view public.ventas_producto with (security_invoker = true) as '
       || 'select p.* from public.ventas_bc_producto p union all select ' || lista || ' from public.ventas_vehiculo_manual m';
end $$;

-- 2. Vistas que pasan a leer ventas_producto
create or replace view public.ventas_vehiculo_venta with (security_invoker = true) as
select p.*, hq.codigo as hq_codigo, hq.estatus as hq_estatus, hq.fecha_entrada as hq_fecha_entrada,
       (select o.numero from public.ventas_oportunidad o join public.ventas_fase f on f.id = o.fase_id
         where o.vehiculo_bc_no = p.no and not o.anulada and (f.compromiso or f.tipo = 'ganada') limit 1) as comprometido_en
  from public.ventas_producto p
  left join lateral (
    select h.* from public.ventas_hq_vehiculo h
     where (p.codigo_ac is not null and h.codigo = p.codigo_ac)
        or (p.bastidor is not null and h.bastidor = p.bastidor)
        or (p.matricula is not null and h.matricula = p.matricula)
     limit 1) hq on true
 where not p.bloqueado
   and (case when p.no like 'MAN-%' then true   -- alta manual: a la venta mientras no esté de baja (Jose 13/12/2026)
             when lower(coalesce(p.tipo, '')) = 'alquiler'
             then hq.codigo is not null and lower(coalesce(hq.estatus, '')) <> 'vendida'
             else coalesce(p.inventario, 0) >= 1 end);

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
       coalesce(p.motor, v.motor) as motor, coalesce(p.chasis, v.chasis) as chasis, coalesce(p.bastidor, v.bastidor) as bastidor,
       coalesce(p.matricula, v.matricula) as matricula, coalesce(p.codigo_ac, v.codigo_ac) as codigo_ac,
       p.no is not null as en_bc, p.inventario, p.precio_venta, p.primera_vez,
       v.fecha_stock as fecha_stock_manual,
       coalesce(v.fecha_stock, fc.fecha, cet.fecha_financiacion, p.primera_vez) as fecha_stock,
       -- Ocasión: siempre pagado, porque entra a cambio de una venta nuestra (Jose 13/12/2026)
       lower(coalesce(p.tipo, v.tipo, '')) in ('ocasión','ocasion')
         or coalesce(v.pagado_manual, false) or cet.fecha_abono_total is not null as pagado,
       case when lower(coalesce(p.tipo, v.tipo, '')) in ('ocasión','ocasion') then 'ocasion'
            when coalesce(v.pagado_manual, false) then 'manual'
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
  from (select no from public.ventas_producto union select vehiculo_bc_no from public.ventas_vehiculo) b
  left join public.ventas_producto p on p.no = b.no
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
         when t = 'alquiler' and hq_fecha_entrada is not null then 3
         when t like 'gesti%' then 3 end as nivel,   -- Gestión de venta: 3.3, sin coste (Jose 13/12/2026)
    case when t in ('ocasión','ocasion') and pagado then 1
         when t = 'nuevo' and pagado then 2
         when t = 'alquiler' and hq_fecha_entrada is not null and current_date >= alquiler_optimo then 1
         when t = 'nuevo' and primer_interes is not null and fecha_abono_total is null then 2
         when t = 'nuevo' and (factura_compra_vencimiento is not null or en_cetelem) then 1
         when t = 'alquiler' and hq_fecha_entrada is not null then 2
         when t like 'gesti%' then 3 end as grupo
    from x)
select n.*,
  case nivel * 10 + grupo
    when 11 then fecha_stock when 12 then fecha_stock
    when 21 then alquiler_optimo when 22 then coalesce(lp.fecha_limite_pago, primer_interes)
    when 31 then factura_compra_vencimiento when 32 then alquiler_optimo when 33 then fecha_stock end as fecha_clave,
  case nivel * 10 + grupo
    when 11 then 'Ocasión pagado' when 12 then 'Nuevo pagado'
    when 21 then case when current_date >= alquiler_limite then 'Alquiler: pasado de 2 años' else 'Alquiler: en su punto óptimo (23 meses)' end
    when 22 then 'Cetelem: generando intereses'
    when 31 then case when factura_compra_vencimiento is null then 'Cetelem: aún sin intereses' else 'Factura de compra sin vencer' end
    when 32 then 'Alquiler: menos de 23 meses'
    when 33 then 'Gestión de venta (sin coste)'
    else case when t like 'gesti%' then 'Gestión de venta' when t = 'nuevo' then 'Nuevo sin factura de compra ni Cetelem'
              when t in ('ocasión','ocasion') then 'Ocasión sin marcar como pagado'
              when t = 'alquiler' then 'Alquiler sin fecha de entrada en HQ' else 'Sin datos para clasificar' end end as motivo,
  (select count(*) from public.ventas_oportunidad_vehiculo ov
     join public.ventas_oportunidad o on o.id = ov.oportunidad_id
     join public.ventas_fase f on f.id = o.fase_id
    where ov.vehiculo_bc_no = n.no and ov.estado <> 'descartado' and not o.anulada and f.tipo in ('abierta','aplazada')) as oportunidades_abiertas,
  -- Cetelem (Jose 12/12/2026): el plazo de intereses acaba al año de la factura de compra (si no, de la financiación de
  -- Cetelem) y entonces hay que pagar. Cuenta atrás: días que quedan (negativo = pasado).
  lp.fecha_limite_pago,
  lp.fecha_limite_pago - current_date as dias_para_pagar
  from n
  cross join lateral (
    select case when n.t = 'nuevo' and n.en_cetelem and not n.pagado
                then (coalesce(n.factura_compra_fecha, n.fecha_financiacion) + interval '1 year')::date end as fecha_limite_pago) lp;

-- 3. Funciones que pasan a leer ventas_producto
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
  -- 7 quater. Cambiar el vehículo ya comprometido (Compromiso o Ganada) exige motivo, que queda en el historial
  -- (Jose 12/12/2026). Llega por ventas_cambiar_vehiculo(). Sin usuario conectado (SQL Editor, procesos) se permite.
  if tg_op = 'UPDATE' and old.vehiculo_bc_no is not null and new.vehiculo_bc_no is not null
     and new.vehiculo_bc_no is distinct from old.vehiculo_bc_no
     and public.ventas_email() is not null
     and exists (select 1 from public.ventas_fase f0 where f0.id = old.fase_id and (f0.compromiso or f0.tipo = 'ganada'))
     and coalesce(trim(current_setting('ventas.motivo_vehiculo', true)), '') = '' then
    raise exception 'Para cambiar el vehículo comprometido indica el motivo';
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
      from public.ventas_producto p
      left join public.ventas_catalogo c on c.lista = 'estado_vehiculo' and lower(c.nombre) = lower(trim(p.tipo))
     where p.no = new.vehiculo_bc_no;
    if not found then raise exception 'El vehículo % no está entre los vehículos (BC o alta manual)', new.vehiculo_bc_no; end if;
  end if;
  return new;
end $$;

create or replace function public.ventas_vehiculo_antes()
 returns trigger
 language plpgsql
 set search_path to 'public'
as $$
declare p record;
begin
  select * into p from public.ventas_producto x where x.no = new.vehiculo_bc_no;
  if found then
    new.marca := p.marca; new.modelo := p.modelo; new.tipo := p.tipo; new.carroceria := p.carroceria;
    new.distribucion := p.distribucion; new.motor := p.motor; new.chasis := p.chasis; new.bastidor := p.bastidor;
    new.matricula := p.matricula; new.codigo_ac := p.codigo_ac;
  elsif tg_op = 'INSERT' then
    raise exception 'El vehículo % no está entre los vehículos (BC o alta manual)', new.vehiculo_bc_no;
  end if;
  if tg_op = 'INSERT' and new.pagado_manual
     or tg_op = 'UPDATE' and new.pagado_manual is distinct from old.pagado_manual then
    new.pagado_at := case when new.pagado_manual then now() end;
    new.pagado_por := case when new.pagado_manual then coalesce(public.ventas_email(), 'sistema') end;
  end if;
  return new;
end $$;

create or replace function public.ventas_vehiculo_asegurar(p_no text)
 returns void
 language plpgsql
 security definer
 set search_path to 'public'
as $$
begin
  if p_no is null or not exists (select 1 from public.ventas_producto where no = p_no) then return; end if;
  insert into public.ventas_vehiculo (vehiculo_bc_no) values (p_no)
  on conflict (vehiculo_bc_no) do update set vehiculo_bc_no = excluded.vehiculo_bc_no;
end $$;

create or replace function public.ventas_op_vehiculo_antes()
 returns trigger
 language plpgsql
 set search_path to 'public'
as $$
declare v_elegido text;
begin
  if tg_op = 'DELETE' then
    raise exception 'Los vehículos de una oportunidad no se borran: se marcan como descartados'; end if;
  select o.vehiculo_bc_no into v_elegido from public.ventas_oportunidad o where o.id = new.oportunidad_id;
  if tg_op = 'INSERT' then
    if not exists (select 1 from public.ventas_producto p where p.no = new.vehiculo_bc_no) then
      raise exception 'El vehículo % no está entre los vehículos (BC o alta manual)', new.vehiculo_bc_no; end if;
    new.created_at := now();
    new.created_by := coalesce(public.ventas_email(), 'sistema');
  else
    new.oportunidad_id := old.oportunidad_id; new.vehiculo_bc_no := old.vehiculo_bc_no;
    new.created_at := old.created_at; new.created_by := old.created_by;
  end if;
  if new.estado = 'elegido' and v_elegido is distinct from new.vehiculo_bc_no then
    raise exception 'Para elegir el vehículo % usa «Elegir» (pasa a ser el vehículo de la oportunidad)', new.vehiculo_bc_no; end if;
  if new.estado <> 'elegido' and v_elegido = new.vehiculo_bc_no then
    raise exception 'El vehículo % es el elegido de la oportunidad: elige otro antes de descartarlo', new.vehiculo_bc_no; end if;
  if tg_op = 'INSERT' or new.estado is distinct from old.estado then new.estado_at := now(); end if;
  return new;
end $$;

create or replace function public.ventas_op_vehiculo_despues()
 returns trigger
 language plpgsql
 security definer
 set search_path to 'public'
as $$
declare e text := coalesce(public.ventas_email(), 'sistema'); p record;
begin
  if tg_op = 'INSERT' then
    perform public.ventas_vehiculo_asegurar(new.vehiculo_bc_no);
    insert into public.ventas_historial (oportunidad_id, autor_email, campo, valor_nuevo)
    values (new.oportunidad_id, e, 'interes_vehiculo', new.vehiculo_bc_no || ' (' || new.estado || ')');
    select * into p from public.ventas_producto x where x.no = new.vehiculo_bc_no;
    insert into public.ventas_oportunidad_catalogo (oportunidad_id, catalogo_id)
    select new.oportunidad_id, c.id from public.ventas_catalogo c
     where c.activo and (
           (c.lista = 'estado_vehiculo' and public.ventas_clave(c.nombre) = public.ventas_clave(p.tipo))
        or (c.lista = 'marca'           and public.ventas_clave(c.nombre) = public.ventas_clave(p.marca))
        or (c.lista = 'carroceria'      and public.ventas_clave(c.nombre) = public.ventas_clave(p.carroceria))
        or (c.lista = 'distribucion'    and public.ventas_clave(c.nombre) = replace(public.ventas_clave(p.distribucion), 'CAMAGARAJE', 'CAMATRANSVERSAL'))   -- Jose 11/12: cama garaje = cama transversal
        or (c.lista = 'base'            and public.ventas_clave(c.nombre) = public.ventas_clave(split_part(trim(p.chasis), ' ', 1))))
    on conflict do nothing;
    insert into public.ventas_oportunidad_modelo (oportunidad_id, modelo_id)
    select new.oportunidad_id, x.id from (select public.ventas_modelo_de(p.marca, p.modelo) as id) x
     where x.id is not null and exists (select 1 from public.ventas_modelo m where m.id = x.id and m.activo)
    on conflict do nothing;
  elsif new.estado is distinct from old.estado then
    insert into public.ventas_historial (oportunidad_id, autor_email, campo, valor_anterior, valor_nuevo)
    values (new.oportunidad_id, e, 'vehiculo_estado', new.vehiculo_bc_no || ': ' || old.estado, new.vehiculo_bc_no || ': ' || new.estado);
  end if;
  return null;
end $$;

create or replace function public.ventas_quitar_eleccion(p_oportunidad uuid, p_estado text)
 returns void
 language plpgsql
 set search_path to 'public'
as $$
declare v_no text; v_mod bigint; v_derivado bigint;
begin
  if p_estado not in ('interes','descartado') then raise exception 'Estado no válido: interes o descartado'; end if;
  select o.vehiculo_bc_no, o.vehiculo_modelo_id into v_no, v_mod from public.ventas_oportunidad o where o.id = p_oportunidad;
  if v_no is null then raise exception 'La oportunidad no tiene vehículo elegido'; end if;
  if exists (select 1 from public.ventas_oportunidad o join public.ventas_fase f on f.id = o.fase_id
              where o.id = p_oportunidad and (f.compromiso or f.tipo = 'ganada')) then
    raise exception 'En Compromiso o Ganada el vehículo no se puede quitar: elige otro (con motivo)'; end if;
  select public.ventas_modelo_de(p.marca, p.modelo) into v_derivado from public.ventas_producto p where p.no = v_no;
  update public.ventas_oportunidad
     set vehiculo_bc_no = null,
         vehiculo_modelo_id = case when vehiculo_modelo_id is not distinct from v_derivado then null else vehiculo_modelo_id end
   where id = p_oportunidad;
  if not found then raise exception 'No tienes permiso para editar esta oportunidad'; end if;
  if p_estado = 'descartado' then
    update public.ventas_oportunidad_vehiculo set estado = 'descartado'
     where oportunidad_id = p_oportunidad and vehiculo_bc_no = v_no;
  end if;
end $$;

-- 4. Triggers, duplicados, «Pasar a BC» y permisos
-- ----------------------------------------------------------------------
-- 15. VEHÍCULOS DADOS DE ALTA A MANO (Jose 13/12/2026)
-- Tabla ventas_vehiculo_manual (sección 12) y vista ventas_producto (BC + manuales, mismas columnas que la copia de
-- BC). Todo el CRM lee los vehículos de ventas_producto. Los dan de alta todos los roles del CRM; editan quien lo dio
-- de alta, admin y gestores; nunca se borran (baja con motivo). Si luego llega de BC el mismo vehículo (bastidor,
-- matrícula o código AC), aparece en ventas_vehiculo_manual_coincide y un admin o gestor lo pasa a BC.
-- ----------------------------------------------------------------------

create or replace function public.ventas_vehiculo_manual_antes()
 returns trigger
 language plpgsql
 security definer
 set search_path to 'public'
as $$
declare v_tipo text; v_otro text;
begin
  if tg_op = 'DELETE' then
    raise exception 'Los vehículos dados de alta a mano no se borran: dalo de baja con un motivo'; end if;
  new.marca := nullif(trim(new.marca), ''); new.modelo := nullif(trim(new.modelo), '');
  new.bastidor := nullif(upper(trim(new.bastidor)), ''); new.matricula := nullif(upper(trim(new.matricula)), '');
  new.codigo_ac := nullif(upper(trim(new.codigo_ac)), '');
  if new.marca is null or new.modelo is null then raise exception 'Faltan la marca o el modelo'; end if;
  if new.bastidor is null and new.matricula is null then raise exception 'Indica el bastidor o la matrícula'; end if;
  select c.nombre into v_tipo from public.ventas_catalogo c
   where c.lista = 'estado_vehiculo' and public.ventas_clave(c.nombre) = public.ventas_clave(new.tipo);
  if v_tipo is null then raise exception 'Tipo «%» no válido: Nuevo, Alquiler, Ocasión o Gestión de venta', new.tipo; end if;
  new.tipo := v_tipo;
  if public.ventas_clave(v_tipo) like 'GESTION%' and new.propietario_ficha_id is null then
    raise exception 'Gestión de venta: indica el propietario (ficha del CRM)'; end if;
  if tg_op = 'UPDATE' then
    new.no := old.no;
    -- «Sustituido por BC» solo lo pone ventas_vehiculo_pasar_a_bc
    if (new.sustituido_por is distinct from old.sustituido_por or new.sustituido_at is distinct from old.sustituido_at)
       and coalesce(current_setting('ventas.pasar_bc', true), '') <> '1' then
      raise exception 'Para pasar el vehículo a BC usa «Pasar a BC»'; end if;
  end if;
  -- Baja: motivo obligatorio; quién y cuándo
  if new.baja and (tg_op = 'INSERT' or not old.baja) then
    if coalesce(trim(new.baja_motivo), '') = '' then raise exception 'Para dar de baja el vehículo indica el motivo'; end if;
    new.baja_at := now(); new.baja_por := coalesce(public.ventas_email(), 'sistema');
  elsif not new.baja then
    new.baja_at := null; new.baja_por := null;
  end if;
  -- Duplicados: mismo bastidor o matrícula en BC, en HQ o en otro manual activo
  if not new.baja and new.sustituido_por is null
     and (tg_op = 'INSERT' or new.bastidor is distinct from old.bastidor or new.matricula is distinct from old.matricula
          or (old.baja and not new.baja)) then
    select 'BC ' || p.no || ' (' || coalesce(p.marca, '') || ' ' || coalesce(p.modelo, '') || ')' into v_otro
      from public.ventas_bc_producto p
     where (new.bastidor is not null and public.ventas_norm(p.bastidor) = public.ventas_norm(new.bastidor))
        or (new.matricula is not null and public.ventas_norm(p.matricula) = public.ventas_norm(new.matricula)) limit 1;
    if v_otro is null then
      select 'HQ ' || h.codigo || ' (' || coalesce(h.marca, '') || ' ' || coalesce(h.modelo, '') || ')' into v_otro
        from public.ventas_hq_vehiculo h
       where (new.bastidor is not null and public.ventas_norm(h.bastidor) = public.ventas_norm(new.bastidor))
          or (new.matricula is not null and public.ventas_norm(h.matricula) = public.ventas_norm(new.matricula)) limit 1;
    end if;
    if v_otro is null then
      select m.no || ' (' || m.marca || ' ' || m.modelo || ')' into v_otro
        from public.ventas_vehiculo_manual m
       where m.no <> coalesce(new.no, '') and not m.baja and m.sustituido_por is null
         and ((new.bastidor is not null and public.ventas_norm(m.bastidor) = public.ventas_norm(new.bastidor))
           or (new.matricula is not null and public.ventas_norm(m.matricula) = public.ventas_norm(new.matricula))) limit 1;
    end if;
    if v_otro is not null then
      raise exception 'Ese vehículo ya existe (mismo bastidor o matrícula): %', v_otro; end if;
  end if;
  return new;
end $$;

create or replace function public.ventas_vehiculo_manual_traza()
 returns trigger
 language plpgsql
 security definer
 set search_path to 'public'
as $$
declare e text := coalesce(public.ventas_email(), 'sistema'); o jsonb; n jsonb; c text;
begin
  if tg_op = 'INSERT' then
    insert into public.ventas_vehiculo_historial (vehiculo_bc_no, autor_email, campo, valor_nuevo)
    values (new.no, e, 'alta_manual', new.tipo || ' · ' || new.marca || ' ' || new.modelo);
    return null;
  end if;
  o := to_jsonb(old); n := to_jsonb(new);
  foreach c in array array['tipo','marca','modelo','carroceria','distribucion','chasis','bastidor','matricula','codigo_ac',
    'kilometros','fecha_matriculacion','ubicacion','precio_venta','temporada','fecha_entrada','propietario_ficha_id','nota',
    'baja','baja_motivo','sustituido_por'] loop
    if o -> c is distinct from n -> c then
      insert into public.ventas_vehiculo_historial (vehiculo_bc_no, autor_email, campo, valor_anterior, valor_nuevo)
      values (new.no, e, c, o ->> c, n ->> c);
    end if;
  end loop;
  return null;
end $$;

drop trigger if exists ventas_veh_manual_antes on public.ventas_vehiculo_manual;
create trigger ventas_veh_manual_antes before insert or update or delete on public.ventas_vehiculo_manual
  for each row execute function public.ventas_vehiculo_manual_antes();
drop trigger if exists ventas_veh_manual_sello on public.ventas_vehiculo_manual;
create trigger ventas_veh_manual_sello before insert or update on public.ventas_vehiculo_manual
  for each row execute function public.ventas_sello();
drop trigger if exists ventas_veh_manual_traza on public.ventas_vehiculo_manual;
create trigger ventas_veh_manual_traza after insert or update on public.ventas_vehiculo_manual
  for each row execute function public.ventas_vehiculo_manual_traza();

-- Manuales que ya han llegado de BC (mismo bastidor, matrícula o código AC): para «Pasar a BC»
create or replace view public.ventas_vehiculo_manual_coincide with (security_invoker = true) as
select m.no, m.tipo, m.marca, m.modelo, m.bastidor, m.matricula, m.codigo_ac,
       p.no as bc_no, p.marca as bc_marca, p.modelo as bc_modelo, p.tipo as bc_tipo, p.bastidor as bc_bastidor,
       p.matricula as bc_matricula,
       case when public.ventas_norm(p.bastidor) = public.ventas_norm(m.bastidor) then 'bastidor'
            when public.ventas_norm(p.matricula) = public.ventas_norm(m.matricula) then 'matrícula'
            else 'código AC' end as coincide_por
  from public.ventas_vehiculo_manual m
  join public.ventas_bc_producto p
    on (m.bastidor is not null and public.ventas_norm(p.bastidor) = public.ventas_norm(m.bastidor))
    or (m.matricula is not null and public.ventas_norm(p.matricula) = public.ventas_norm(m.matricula))
    or (m.codigo_ac is not null and public.ventas_norm(p.codigo_ac) = public.ventas_norm(m.codigo_ac))
 where not m.baja and m.sustituido_por is null;

-- Pasa un vehículo manual a su vehículo de BC: oportunidades (elegido, con motivo), intereses y ofertas pasan al de
-- BC; el manual queda «sustituido» (sale del stock) y descartado en las oportunidades, sin borrar nada. Solo admin y
-- gestores (Jose 13/12/2026).
create or replace function public.ventas_vehiculo_pasar_a_bc(p_manual text, p_bc text)
 returns integer
 language plpgsql
 security definer
 set search_path to 'public'
as $$
declare m record; r record; n integer := 0;
begin
  if (select public.mi_rol()) is distinct from 'admin' and not public.ventas_es_gestor() then
    raise exception 'Solo un administrador o un gestor del CRM puede pasar un vehículo a BC'; end if;
  select * into m from public.ventas_vehiculo_manual where no = p_manual;
  if not found then raise exception 'El vehículo % no existe', p_manual; end if;
  if m.sustituido_por is not null then raise exception 'El vehículo % ya se pasó a BC %', p_manual, m.sustituido_por; end if;
  if not exists (select 1 from public.ventas_bc_producto where no = p_bc) then
    raise exception 'El vehículo % no está en la copia de BC', p_bc; end if;
  perform set_config('ventas.motivo_vehiculo', 'Alta manual ' || p_manual || ' pasada a BC ' || p_bc, true);
  perform set_config('ventas.pasar_bc', '1', true);
  -- 1. Oportunidades con el manual elegido: pasan al de BC (el manual queda descartado)
  for r in select id from public.ventas_oportunidad where vehiculo_bc_no = p_manual loop
    update public.ventas_oportunidad set vehiculo_bc_no = p_bc where id = r.id;
    n := n + 1;
  end loop;
  -- 2. Intereses: el de BC entra con el mismo estado; el manual queda descartado
  for r in select * from public.ventas_oportunidad_vehiculo where vehiculo_bc_no = p_manual and estado <> 'elegido' loop
    if not exists (select 1 from public.ventas_oportunidad_vehiculo x where x.oportunidad_id = r.oportunidad_id and x.vehiculo_bc_no = p_bc) then
      insert into public.ventas_oportunidad_vehiculo (oportunidad_id, vehiculo_bc_no, estado) values (r.oportunidad_id, p_bc, r.estado);
    end if;
    if r.estado <> 'descartado' then
      update public.ventas_oportunidad_vehiculo set estado = 'descartado'
       where oportunidad_id = r.oportunidad_id and vehiculo_bc_no = p_manual;
    end if;
    n := n + 1;
  end loop;
  -- 3. Ofertas
  update public.ventas_oferta set vehiculo_bc_no = p_bc where vehiculo_bc_no = p_manual;
  -- 4. Entrada en stock y nota del CRM, si el de BC no las tiene
  perform public.ventas_vehiculo_asegurar(p_bc);
  update public.ventas_vehiculo b
     set fecha_stock = coalesce(b.fecha_stock, (select v.fecha_stock from public.ventas_vehiculo v where v.vehiculo_bc_no = p_manual), m.fecha_entrada),
         nota = coalesce(b.nota, (select v.nota from public.ventas_vehiculo v where v.vehiculo_bc_no = p_manual), m.nota)
   where b.vehiculo_bc_no = p_bc;
  -- 5. El manual queda sustituido (sale del stock)
  update public.ventas_vehiculo_manual
     set sustituido_por = p_bc, sustituido_at = now(), sustituido_quien = coalesce(public.ventas_email(), 'sistema')
   where no = p_manual;
  perform set_config('ventas.pasar_bc', '', true);
  perform set_config('ventas.motivo_vehiculo', '', true);
  return n;
end $$;

alter table public.ventas_vehiculo_manual enable row level security;
drop policy if exists "ventas_vehiculo_manual leer" on public.ventas_vehiculo_manual;
create policy "ventas_vehiculo_manual leer" on public.ventas_vehiculo_manual for select to authenticated
  using ((select public.mi_rol()) in ('admin','comercial') or (select public.ventas_es_gestor()));
drop policy if exists "ventas_vehiculo_manual crear" on public.ventas_vehiculo_manual;
create policy "ventas_vehiculo_manual crear" on public.ventas_vehiculo_manual for insert to authenticated
  with check ((select public.mi_rol()) in ('admin','comercial') or (select public.ventas_es_gestor()));
drop policy if exists "ventas_vehiculo_manual editar" on public.ventas_vehiculo_manual;
create policy "ventas_vehiculo_manual editar" on public.ventas_vehiculo_manual for update to authenticated
  using ((select public.mi_rol()) = 'admin' or (select public.ventas_es_gestor())
         or ((select public.mi_rol()) = 'comercial' and created_by = (select public.ventas_email())))
  with check ((select public.mi_rol()) = 'admin' or (select public.ventas_es_gestor())
         or ((select public.mi_rol()) = 'comercial' and created_by = (select public.ventas_email())));
-- Sin policy de borrado: no se borran

revoke all on public.ventas_vehiculo_manual, public.ventas_producto, public.ventas_vehiculo_manual_coincide from anon;
revoke all on sequence public.ventas_vehiculo_manual_seq from anon;
grant usage on sequence public.ventas_vehiculo_manual_seq to authenticated;
revoke execute on function public.ventas_vehiculo_pasar_a_bc(text, text) from anon, public;
grant execute on function public.ventas_vehiculo_pasar_a_bc(text, text) to authenticated;

-- Fin de la sección 15
