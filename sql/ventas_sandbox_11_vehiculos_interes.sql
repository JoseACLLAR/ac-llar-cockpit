-- ======================================================================
-- CRM de ventas AC-LLAR · sql/ventas_sandbox_11_vehiculos_interes.sql
-- SOLO SANDBOX, SQL Editor. Ejecutar DESPUÉS de los scripts 09 y 10. Repetible.
-- Qué hace (Jose 11/12/2026):
--   * Interés: texto «Autocaravana que le interesa» (ventas_oportunidad.autocaravana_interes_txt) y lista nueva
--     «base» (chasis: Fiat, Ford…; valores propuestos por auditar).
--   * Vehículos de la oportunidad: nunca se borran; estado interés / elegido / descartado. Al elegir uno (en
--     Compromiso o antes) los demás quedan descartados. Un vehículo comprometido en otra oportunidad no se puede
--     elegir en ninguna fase. Al añadir un vehículo se marcan los intereses de sus datos de BC (tipo, marca, modelo,
--     carrocería, distribución y base), y se quedan aunque luego se descarte.
--   * Copia de BC: columnas nuevas con los campos de la ficha AC-LLAR de BC (chasis, destino previsto, financiación,
--     temporada, kilómetros, fecha de 1.ª matriculación, ubicación, URL de HQ).
-- Qué toca: SOLO objetos del CRM (ventas_*). Nada del cockpit, nada de bc_* ni de HQ.
-- AVISO (todo sobre objetos NUESTROS, sin borrar datos):
--   - cambia la restricción de listas de ventas_catalogo para admitir «base»;
--   - añade columnas a ventas_oportunidad, ventas_bc_producto, ventas_vehiculo y ventas_oportunidad_vehiculo;
--   - quita la policy de borrado de ventas_oportunidad_vehiculo (ya no se borra) y crea la de edición;
--   - borra y vuelve a crear nuestras vistas (no guardan datos) para que incluyan las columnas nuevas.
-- ======================================================================

-- 1. Lista «base» en los catálogos
alter table public.ventas_catalogo drop constraint if exists ventas_catalogo_lista_check;
alter table public.ventas_catalogo add constraint ventas_catalogo_lista_check check (lista in (
    'centro','marca','horizonte','canal','campana','estado_vehiculo',
    'carroceria','distribucion','motivo_perdida','base',
    'resultado_contacto'));   -- lista antigua que aún tiene filas en el sandbox (sin uso desde el 09/12)
insert into public.ventas_catalogo (lista, nombre, orden)
select 'base', v.nombre, v.orden from (values ('Fiat',1),('Ford',2),('Citroën',3),('Peugeot',4),('Mercedes-Benz',5),
  ('Renault',6)) as v(nombre, orden)
on conflict (lista, nombre) do nothing;
-- Jose 11/12: fuera Volkswagen e Iveco (por si ya se ejecutó una versión anterior de este script: se desactivan, no se borran)
update public.ventas_catalogo set activo = false where lista = 'base' and nombre in ('Volkswagen','Iveco');
create or replace function public.ventas_interes_valida()
 returns trigger
 language plpgsql
 set search_path to 'public'
as $$
begin
  if not exists (select 1 from public.ventas_catalogo c where c.id = new.catalogo_id
                  and c.lista in ('estado_vehiculo','carroceria','distribucion','marca','base')) then
    raise exception 'Interés no válido: solo tipo de vehículo, carrocería, distribución, marca o base';
  end if;
  return new;
end $$;

-- 2. Columnas nuevas
alter table public.ventas_oportunidad add column if not exists autocaravana_interes_txt text;
alter table public.ventas_bc_producto add column if not exists chasis text;
alter table public.ventas_bc_producto add column if not exists destino_previsto text;
alter table public.ventas_bc_producto add column if not exists financiacion text;
alter table public.ventas_bc_producto add column if not exists temporada text;
alter table public.ventas_bc_producto add column if not exists kilometros numeric(12,2);
alter table public.ventas_bc_producto add column if not exists fecha_matriculacion date;
alter table public.ventas_bc_producto add column if not exists ubicacion text;
alter table public.ventas_bc_producto add column if not exists url_hq text;
alter table public.ventas_vehiculo add column if not exists chasis text;
alter table public.ventas_oportunidad_vehiculo add column if not exists estado text default 'interes' not null;
alter table public.ventas_oportunidad_vehiculo add column if not exists estado_at timestamptz;
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'ventas_op_veh_estado_check') then
    alter table public.ventas_oportunidad_vehiculo add constraint ventas_op_veh_estado_check check (estado in ('interes','elegido','descartado'));
  end if;
end $$;

-- 3. Funciones del CRM que cambian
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
    'importe_compromiso','vehiculo_elegido_txt','autocaravana_interes_txt','fecha_prevista_factura','fecha_real_factura',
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
    new.distribucion := p.distribucion; new.motor := p.motor; new.chasis := p.chasis; new.bastidor := p.bastidor;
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

-- 4. Vehículos de la oportunidad: estados, sin borrado, intereses automáticos
-- Normaliza para comparar con los catálogos: sin acentos, mayúsculas, solo letras y números
create or replace function public.ventas_clave(p text)
 returns text
 language sql
 immutable
 set search_path to 'public'
as $$ select public.ventas_norm(translate(upper(coalesce(p, '')), 'ÁÉÍÓÚÜËÏÀÈÌÒÙÑÇ', 'AEIOUUEIAEIOUNC')) $$;

-- Valida el vehículo y el cambio de estado. «elegido» solo lo pone la oportunidad (su vehículo elegido).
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
    if not exists (select 1 from public.ventas_bc_producto p where p.no = new.vehiculo_bc_no) then
      raise exception 'El vehículo % no está en la copia de BC', new.vehiculo_bc_no; end if;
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

-- Historial, foto del vehículo y (al añadirlo) marcar los intereses que corresponden a sus datos de BC.
-- Los intereses marcados se quedan aunque luego se descarte el vehículo (Jose 11/12/2026).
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
    select new.oportunidad_id, m.id from public.ventas_modelo m join public.ventas_catalogo c on c.id = m.marca_id
     where m.activo and public.ventas_clave(m.nombre) = public.ventas_clave(p.modelo)
       and public.ventas_clave(c.nombre) = public.ventas_clave(p.marca)
    on conflict do nothing;
  elsif new.estado is distinct from old.estado then
    insert into public.ventas_historial (oportunidad_id, autor_email, campo, valor_anterior, valor_nuevo)
    values (new.oportunidad_id, e, 'vehiculo_estado', new.vehiculo_bc_no || ': ' || old.estado, new.vehiculo_bc_no || ': ' || new.estado);
  end if;
  return null;
end $$;

drop trigger if exists ventas_op_veh_antes on public.ventas_oportunidad_vehiculo;
create trigger ventas_op_veh_antes before insert or update or delete on public.ventas_oportunidad_vehiculo
  for each row execute function public.ventas_op_vehiculo_antes();
drop trigger if exists ventas_op_veh_despues on public.ventas_oportunidad_vehiculo;
create trigger ventas_op_veh_despues after insert or update on public.ventas_oportunidad_vehiculo
  for each row execute function public.ventas_op_vehiculo_despues();

-- Vehículo elegido de la oportunidad (en Compromiso o antes): pasa a «elegido» y los demás de la oportunidad
-- quedan «descartados», sin quitarse (rastro de con qué vehículos compitió; Jose 11/12/2026).
-- El vehículo de cada oferta entra en el interés si no estaba.
create or replace function public.ventas_vehiculo_al_interes()
 returns trigger
 language plpgsql
 security definer
 set search_path to 'public'
as $$
begin
  if tg_table_name = 'ventas_oferta' then
    if new.vehiculo_bc_no is not null and (tg_op = 'INSERT' or old.vehiculo_bc_no is distinct from new.vehiculo_bc_no) then
      insert into public.ventas_oportunidad_vehiculo (oportunidad_id, vehiculo_bc_no)
      values (new.oportunidad_id, new.vehiculo_bc_no) on conflict do nothing;
    end if;
    return null;
  end if;
  if new.vehiculo_bc_no is not null and (tg_op = 'INSERT' or old.vehiculo_bc_no is distinct from new.vehiculo_bc_no) then
    update public.ventas_oportunidad_vehiculo set estado = 'descartado'
     where oportunidad_id = new.id and vehiculo_bc_no <> new.vehiculo_bc_no and estado <> 'descartado';
    insert into public.ventas_oportunidad_vehiculo (oportunidad_id, vehiculo_bc_no, estado)
    values (new.id, new.vehiculo_bc_no, 'elegido')
    on conflict (oportunidad_id, vehiculo_bc_no) do update set estado = 'elegido';
  elsif new.vehiculo_bc_no is null and tg_op = 'UPDATE' and old.vehiculo_bc_no is not null then
    update public.ventas_oportunidad_vehiculo set estado = 'interes'
     where oportunidad_id = new.id and vehiculo_bc_no = old.vehiculo_bc_no and estado = 'elegido';
  end if;
  return null;
end $$;

drop trigger if exists ventas_oportunidad_veh_interes on public.ventas_oportunidad;
create trigger ventas_oportunidad_veh_interes after insert or update on public.ventas_oportunidad
  for each row execute function public.ventas_vehiculo_al_interes();
drop trigger if exists ventas_oferta_veh_interes on public.ventas_oferta;
create trigger ventas_oferta_veh_interes after insert or update on public.ventas_oferta
  for each row execute function public.ventas_vehiculo_al_interes();

-- Los vehículos ya elegidos (compromiso) pasan a «elegido» y los demás de esa oportunidad a «descartado»
update public.ventas_oportunidad_vehiculo ov set estado = 'descartado'
  from public.ventas_oportunidad o where o.id = ov.oportunidad_id and o.vehiculo_bc_no is not null
   and ov.vehiculo_bc_no <> o.vehiculo_bc_no and ov.estado = 'interes';
update public.ventas_oportunidad_vehiculo ov set estado = 'elegido'
  from public.ventas_oportunidad o where o.id = ov.oportunidad_id and ov.vehiculo_bc_no = o.vehiculo_bc_no and ov.estado <> 'elegido';

drop policy if exists "ventas_op_veh quitar" on public.ventas_oportunidad_vehiculo;
do $$ begin
  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'ventas_oportunidad_vehiculo' and policyname = 'ventas_op_veh editar') then
    create policy "ventas_op_veh editar" on public.ventas_oportunidad_vehiculo for update to authenticated
      using (((select public.mi_rol()) in ('admin','comercial') and public.ventas_puede_editar(oportunidad_id)) or (select public.ventas_es_gestor()))
      with check (((select public.mi_rol()) in ('admin','comercial') and public.ventas_puede_editar(oportunidad_id)) or (select public.ventas_es_gestor()));
  end if;
end $$;

-- 5. Vistas (se borran y se vuelven a crear con las columnas nuevas)
drop view if exists public.ventas_vehiculo_vendido, public.ventas_stock_prioridad, public.ventas_vehiculo_uso,
                    public.ventas_vehiculo_datos, public.ventas_vehiculo_venta, public.ventas_oportunidad_resumen;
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

create view public.ventas_vehiculo_venta with (security_invoker = true) as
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

create view public.ventas_vehiculo_datos with (security_invoker = true) as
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

create view public.ventas_stock_prioridad with (security_invoker = true) as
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
    where ov.vehiculo_bc_no = n.no and ov.estado <> 'descartado' and not o.anulada and f.tipo in ('abierta','aplazada')) as oportunidades_abiertas
  from n;

create view public.ventas_vehiculo_uso with (security_invoker = true) as
select ov.vehiculo_bc_no, ov.oportunidad_id, ov.estado, ov.estado_at, ov.created_at as desde, o.numero, o.responsable_email,
       f.nombre as fase_nombre, f.tipo as fase_tipo, o.anulada,
       (o.vehiculo_bc_no = ov.vehiculo_bc_no and not o.anulada and (f.compromiso or f.tipo = 'ganada')) as lo_compromete
  from public.ventas_oportunidad_vehiculo ov
  join public.ventas_oportunidad o on o.id = ov.oportunidad_id
  join public.ventas_fase f on f.id = o.fase_id;

create view public.ventas_vehiculo_vendido with (security_invoker = true) as
select d.no, d.marca, d.modelo, d.tipo, d.carroceria, d.distribucion, d.chasis, d.bastidor, d.matricula, d.codigo_ac,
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

revoke all on public.ventas_oportunidad_resumen, public.ventas_vehiculo_venta, public.ventas_vehiculo_datos,
              public.ventas_stock_prioridad, public.ventas_vehiculo_uso, public.ventas_vehiculo_vendido from anon;
revoke execute on function public.ventas_clave(text) from anon;

-- 6. Solo datos de prueba inventados (vehículos PRU-*): chasis y campos de la ficha de BC
update public.ventas_bc_producto p set chasis = v.chasis, destino_previsto = v.destino, financiacion = v.fin,
       temporada = '2026', kilometros = v.km
  from (values ('PRU-N001','FORD 170 CV AUTOMAT','VENTA','CETELEM',0),('PRU-N002','FIAT 140 CV','VENTA','CETELEM',0),
               ('PRU-N003','FIAT 180 CV AUTOMAT','VENTA','CETELEM',0),('PRU-N004','CITROEN 140 CV','VENTA','PROPIA',0),
               ('PRU-O001','FIAT 160 CV','VENTA','PROPIA',61000),('PRU-O002','FORD 130 CV','VENTA','PROPIA',88000),
               ('PRU-A001','FIAT 180 CV AUTOMAT','ALQUILER','PROPIA',28654),('PRU-A002','FIAT 140 CV','ALQUILER','PROPIA',35100),
               ('PRU-A003','FORD 170 CV AUTOMAT','ALQUILER','PROPIA',52300),('PRU-A004','FIAT 140 CV','ALQUILER','PROPIA',90000)
  ) as v(no, chasis, destino, fin, km)
 where p.no = v.no;
