-- ======================================================================
-- CRM de ventas AC-LLAR · sql/ventas_sandbox_12_modelos_cambio_vehiculo.sql
-- SOLO SANDBOX, SQL Editor. Ejecutar DESPUÉS del script 11. Repetible.
-- Qué hace (Jose 12/12/2026):
--   * Modelos de interés (ventas_modelo): los NUEVOS de la copia de BC entran solos (marca + modelo sin repetir);
--     alquiler y ocasión no. Alta a mano para modelos que aún no están en stock (pedidos o sin pedir).
--     Los obsoletos o con errores se desactivan y los duplicados se fusionan con el bueno (sus intereses pasan al
--     bueno). Nunca se borran. Un modelo desactivado o fusionado no vuelve a entrar desde BC.
--   * Cambiar el vehículo ya comprometido (Compromiso o Ganada) exige motivo, que queda en el historial.
--   * Quitar la elección del vehículo antes de Compromiso: vuelve a «En estudio» o pasa a «Descartado».
-- Qué toca: SOLO objetos del CRM (ventas_*). Nada del cockpit, nada de bc_* ni de HQ.
-- AVISO (todo sobre objetos NUESTROS, sin borrar datos):
--   - añade columnas a ventas_modelo (origen, fusionado_en, nota, created_at, created_by); los modelos que ya
--     tienes quedan como «manual»;
--   - sustituye nuestras funciones ventas_oportunidad_reglas, ventas_oportunidad_traza y ventas_op_vehiculo_despues;
--   - crea funciones nuevas: ventas_modelo_de, ventas_modelos_desde_bc, ventas_modelo_fusionar,
--     ventas_cambiar_vehiculo y ventas_quitar_eleccion.
-- ======================================================================

-- 1. Columnas nuevas de ventas_modelo
alter table public.ventas_modelo add column if not exists origen text default 'manual' not null;
alter table public.ventas_modelo add column if not exists fusionado_en bigint;
alter table public.ventas_modelo add column if not exists nota text;
alter table public.ventas_modelo add column if not exists created_at timestamptz default now();
alter table public.ventas_modelo add column if not exists created_by text default lower((auth.jwt() ->> 'email'::text));
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'ventas_modelo_origen_check') then
    alter table public.ventas_modelo add constraint ventas_modelo_origen_check check (origen in ('manual','bc'));
  end if;
  if not exists (select 1 from pg_constraint where conname = 'ventas_modelo_fusion_fkey') then
    alter table public.ventas_modelo add constraint ventas_modelo_fusion_fkey foreign key (fusionado_en) references public.ventas_modelo(id);
  end if;
end $$;

-- 2. Funciones nuevas
-- ----------------------------------------------------------------------
-- 14. MODELOS DE INTERÉS Y CAMBIOS DE VEHÍCULO (Jose 12/12/2026)
-- * Modelos (ventas_modelo): los NUEVOS de BC entran solos (marca + modelo sin repetir). Alquiler y ocasión no
--   (son unidades concretas). Alta a mano para modelos que aún no están en stock (pedidos o sin pedir).
--   Los obsoletos o con errores se desactivan; los duplicados se fusionan con el bueno. Nunca se borran.
-- * Cambiar el vehículo ya comprometido exige motivo (queda en el historial).
-- * Quitar la elección del vehículo (antes de Compromiso): vuelve a «En estudio» o pasa a «Descartado».
-- Todo nuevo o nuestro (ventas_*). No escribe en BC, HQ ni bc_*.
-- ----------------------------------------------------------------------

-- Modelo del catálogo para una marca y un modelo de BC (sin acentos, mayúsculas ni signos). Si el que coincide está
-- fusionado, devuelve el bueno. Prefiere los activos.
create or replace function public.ventas_modelo_de(p_marca text, p_modelo text)
 returns bigint
 language sql
 stable
 security definer
 set search_path to 'public'
as $$
  select coalesce(m.fusionado_en, m.id)
    from public.ventas_modelo m join public.ventas_catalogo c on c.id = m.marca_id and c.lista = 'marca'
   where public.ventas_clave(c.nombre) = public.ventas_clave(p_marca)
     and public.ventas_clave(m.nombre) = public.ventas_clave(p_modelo)
     and public.ventas_clave(p_modelo) is not null
   order by (m.fusionado_en is null and m.activo) desc, m.activo desc, m.id
   limit 1
$$;

-- Añade al catálogo los modelos de los vehículos NUEVOS de la copia de BC que aún no están (ni activos ni
-- desactivados: un modelo desactivado o fusionado no vuelve a aparecer). La pantalla la llama al cargar.
-- Devuelve cuántos ha añadido y las marcas de BC que no están en la lista de marcas (no se crean solas).
create or replace function public.ventas_modelos_desde_bc()
 returns jsonb
 language plpgsql
 security definer
 set search_path to 'public'
as $$
declare n integer := 0; sin_marca jsonb;
begin
  if public.ventas_email() is not null
     and (select public.mi_rol()) is distinct from 'admin' and (select public.mi_rol()) is distinct from 'comercial'
     and not public.ventas_es_gestor() then
    raise exception 'Sin permiso';
  end if;
  insert into public.ventas_modelo (marca_id, nombre, orden, origen)
  select distinct on (c.id, public.ventas_clave(p.modelo)) c.id, trim(p.modelo), 100, 'bc'
    from public.ventas_bc_producto p
    join public.ventas_catalogo c on c.lista = 'marca' and public.ventas_clave(c.nombre) = public.ventas_clave(p.marca)
   where lower(trim(coalesce(p.tipo, ''))) = 'nuevo'
     and public.ventas_clave(p.modelo) is not null
     and not exists (select 1 from public.ventas_modelo m
                      where m.marca_id = c.id and public.ventas_clave(m.nombre) = public.ventas_clave(p.modelo))
   order by c.id, public.ventas_clave(p.modelo), p.modelo;
  get diagnostics n = row_count;
  select coalesce(jsonb_agg(distinct trim(p.marca)), '[]'::jsonb) into sin_marca
    from public.ventas_bc_producto p
   where lower(trim(coalesce(p.tipo, ''))) = 'nuevo' and public.ventas_clave(p.marca) is not null
     and not exists (select 1 from public.ventas_catalogo c
                      where c.lista = 'marca' and public.ventas_clave(c.nombre) = public.ventas_clave(p.marca));
  return jsonb_build_object('nuevos', n, 'marcas_sin_catalogo', sin_marca);
end $$;

-- Fusiona un modelo duplicado o mal escrito con el bueno: los intereses de las oportunidades pasan al bueno
-- (queda en el historial de cada una) y el duplicado se desactiva apuntando al bueno. Solo admin y gestores.
create or replace function public.ventas_modelo_fusionar(p_de bigint, p_en bigint)
 returns integer
 language plpgsql
 security definer
 set search_path to 'public'
as $$
declare n integer := 0;
begin
  if (select public.mi_rol()) is distinct from 'admin' and not public.ventas_es_gestor() then
    raise exception 'Solo un administrador o un gestor del CRM puede fusionar modelos'; end if;
  if p_de is null or p_en is null or p_de = p_en then raise exception 'Elige dos modelos distintos'; end if;
  if not exists (select 1 from public.ventas_modelo where id = p_de) then raise exception 'El modelo % no existe', p_de; end if;
  if not exists (select 1 from public.ventas_modelo where id = p_en and activo and fusionado_en is null) then
    raise exception 'El modelo bueno debe estar activo'; end if;
  insert into public.ventas_oportunidad_modelo (oportunidad_id, modelo_id)
  select om.oportunidad_id, p_en from public.ventas_oportunidad_modelo om where om.modelo_id = p_de
  on conflict do nothing;
  delete from public.ventas_oportunidad_modelo where modelo_id = p_de;   -- solo nuestro interés: el historial lo registra
  get diagnostics n = row_count;
  update public.ventas_modelo set fusionado_en = p_en where fusionado_en = p_de;
  update public.ventas_modelo set activo = false, fusionado_en = p_en where id = p_de;
  return n;
end $$;

-- Cambia el vehículo de la oportunidad con motivo (obligatorio si ya estaba comprometido). Respeta los permisos de
-- edición (RLS) y todas las reglas de la oportunidad.
create or replace function public.ventas_cambiar_vehiculo(p_oportunidad uuid, p_vehiculo text, p_motivo text)
 returns void
 language plpgsql
 set search_path to 'public'
as $$
begin
  if coalesce(trim(p_motivo), '') = '' then raise exception 'Indica el motivo del cambio de vehículo'; end if;
  perform set_config('ventas.motivo_vehiculo', trim(p_motivo), true);
  update public.ventas_oportunidad set vehiculo_bc_no = p_vehiculo where id = p_oportunidad;
  if not found then raise exception 'No tienes permiso para editar esta oportunidad'; end if;
  perform set_config('ventas.motivo_vehiculo', '', true);
end $$;

-- Quita la elección del vehículo (solo antes de Compromiso: en Compromiso o Ganada se cambia, no se vacía).
-- p_estado: 'interes' (vuelve a «En estudio») o 'descartado'.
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
  select public.ventas_modelo_de(p.marca, p.modelo) into v_derivado from public.ventas_bc_producto p where p.no = v_no;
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

revoke execute on function public.ventas_modelo_de(text, text), public.ventas_modelos_desde_bc(),
              public.ventas_modelo_fusionar(bigint, bigint), public.ventas_cambiar_vehiculo(uuid, text, text),
              public.ventas_quitar_eleccion(uuid, text)
  from anon, public;
grant execute on function public.ventas_modelo_de(text, text), public.ventas_modelos_desde_bc(),
              public.ventas_modelo_fusionar(bigint, bigint), public.ventas_cambiar_vehiculo(uuid, text, text),
              public.ventas_quitar_eleccion(uuid, text)
  to authenticated;

-- Fin de la sección 14

-- 3. Reglas de la oportunidad (añade la regla 7 quater: motivo al cambiar el vehículo comprometido; el modelo sale de ventas_modelo_de)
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

-- 4. Historial de la oportunidad (añade el motivo del cambio de vehículo)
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
    'importe_compromiso','vehiculo_elegido_txt','autocaravana_interes_txt','fecha_prevista_factura','fecha_real_factura',
    'importe_final','motivo_perdida_id','anulada','observaciones',
    'fecha_perdida','vehiculo_modelo_id','tipo_vehiculo_id','vehiculo_bc_no','importe_senal','factura_bc_no']
  loop
    if o -> c is distinct from n -> c then
      insert into public.ventas_historial (oportunidad_id, autor_email, campo, valor_anterior, valor_nuevo)
      values (new.id, e, c, o ->> c, n ->> c);
    end if;
  end loop;
  -- Motivo del cambio de vehículo comprometido (Jose 12/12/2026)
  if old.vehiculo_bc_no is distinct from new.vehiculo_bc_no
     and coalesce(trim(current_setting('ventas.motivo_vehiculo', true)), '') <> '' then
    insert into public.ventas_historial (oportunidad_id, autor_email, campo, valor_anterior, valor_nuevo)
    values (new.id, e, 'motivo_cambio_vehiculo', old.vehiculo_bc_no, trim(current_setting('ventas.motivo_vehiculo', true)));
  end if;
  return null;
end $$;

-- 5. Vehículo añadido al interés: marca el modelo con ventas_modelo_de (sigue las fusiones; solo activos)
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
    select * into p from public.ventas_bc_producto x where x.no = new.vehiculo_bc_no;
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

-- 6. Primera carga de modelos desde los nuevos de BC (la pantalla lo repite al cargar)
select public.ventas_modelos_desde_bc() as resultado;
