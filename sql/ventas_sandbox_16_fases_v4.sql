-- ======================================================================
-- CRM de ventas AC-LLAR · sql/ventas_sandbox_16_fases_v4.sql
-- SOLO SANDBOX, SQL Editor. Ejecutar DESPUÉS del script 15. Repetible.
-- Qué hace (v4 de fases, Jose 12/12/2026; aplicada 13/12/2026, PROPUESTA_fases_v4_2026-12-12.md):
--   * Fases: Nueva 5, Cualificada 25, Negociación 50, Acuerdo verbal 75 (nueva), Compromiso 90, Facturada 95 (nueva),
--     Ganada 100 (matriculada y entregada), Perdida 0, Aplazada 5. En exploración, Negociación II y III quedan
--     desactivadas (no se borran: las actividades antiguas conservan su nombre).
--   * Oportunidades de prueba que estaban en ellas (Jose 13/12/2026): En exploración → Cualificada;
--     Negociación I, II y III → Negociación; Compromiso de compra → Compromiso (cambia solo el nombre).
--   * Facturada exige vehículo, precio pactado y factura de venta de BC (solo se emite con el pago total); la señal no.
--     Ganada pide además la fecha de entrega (por defecto, hoy).
--   * Actividad: nota obligatoria, tipo opcional, sin valoración. Próxima acción = fecha + nota (tipo opcional).
--   * Tipos: Llamada, WhatsApp, Correo, Visita, Oferta, Financiación, Otros. Las demás acciones quedan desactivadas.
-- Qué toca: SOLO objetos del CRM (ventas_*): columnas nuevas en ventas_fase, ventas_oportunidad y ventas_actividad;
--   quita la regla de valoración de ventas_actividad; sustituye nuestras funciones ventas_oportunidad_reglas,
--   ventas_oportunidad_traza, ventas_actividad_antes, ventas_actividad_despues y ventas_quitar_eleccion.
--   AVISO: borra y vuelve a crear nuestra vista ventas_oportunidad_resumen (no guarda datos).
--   Nada del cockpit, de bc_* ni de HQ.
-- ======================================================================

-- 1. Columnas nuevas
alter table public.ventas_fase add column if not exists clave text;
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'ventas_fase_clave_key') then
    alter table public.ventas_fase add constraint ventas_fase_clave_key unique (clave);
  end if;
end $$;
alter table public.ventas_oportunidad add column if not exists proxima_accion_nota text;
alter table public.ventas_oportunidad add column if not exists fecha_entrega date;
alter table public.ventas_actividad alter column accion_id drop not null;
alter table public.ventas_actividad alter column contacto_efectivo set default true;
alter table public.ventas_actividad drop constraint if exists ventas_actividad_valoracion_check;
alter table public.ventas_actividad add column if not exists proxima_nota text;

-- 2. Fases v4 (mismos id que en sql/ventas.sql)
update public.ventas_fase set clave = null, activo = false, orden = 90 + id where id in (2, 5, 6);
update public.ventas_fase set nombre = 'Nueva',       orden = 1, probabilidad = 5,  tipo = 'abierta',  compromiso = false, clave = 'nueva',       activo = true, criterio = 'Entra el contacto' where id = 1;
update public.ventas_fase set nombre = 'Cualificada', orden = 2, probabilidad = 25, tipo = 'abierta',  compromiso = false, clave = 'cualificada', activo = true, criterio = 'Interés real: tipo, plazo y viabilidad (la financiación se puede mirar aquí)' where id = 3;
update public.ventas_fase set nombre = 'Negociación', orden = 3, probabilidad = 50, tipo = 'abierta',  compromiso = false, clave = 'negociacion', activo = true, criterio = 'Se habla de condiciones: precio, usado, financiación. No exige vehículo concreto' where id = 4;
update public.ventas_fase set nombre = 'Compromiso',  orden = 5, probabilidad = 90, tipo = 'abierta',  compromiso = true,  clave = 'compromiso',  activo = true, criterio = 'Señal cobrada; se fija el vehículo concreto (puede cambiar después)' where id = 7;
update public.ventas_fase set nombre = 'Ganada',      orden = 7, probabilidad = 100, tipo = 'ganada',  compromiso = false, clave = 'ganada',      activo = true, criterio = 'Matriculada y entregada' where id = 8;
update public.ventas_fase set nombre = 'Perdida',     orden = 8, probabilidad = 0,  tipo = 'perdida',  compromiso = false, clave = 'perdida',     activo = true, criterio = 'Sin venta; motivo obligatorio' where id = 9;
update public.ventas_fase set nombre = 'Aplazada',    orden = 9, probabilidad = 5,  tipo = 'aplazada', compromiso = false, clave = 'aplazada',    activo = true, criterio = 'Compra pospuesta; fecha de reactivación obligatoria' where id = 10;
insert into public.ventas_fase (id, nombre, orden, probabilidad, tipo, compromiso, clave, criterio) values
  (11, 'Acuerdo verbal', 4, 75, 'abierta', false, 'acuerdo',   'Ha aceptado de palabra; falta la señal'),
  (12, 'Facturada',      6, 95, 'abierta', true,  'facturada', 'Pago completo y factura de venta de BC (van juntos)')
on conflict (id) do update set nombre = excluded.nombre, orden = excluded.orden, probabilidad = excluded.probabilidad,
  tipo = excluded.tipo, compromiso = excluded.compromiso, clave = excluded.clave, criterio = excluded.criterio, activo = true;

-- 3. Tipos de actividad y próxima acción (7). Las demás acciones se desactivan; ninguna cierra ya la oportunidad.
update public.ventas_accion set nombre = 'Llamada'      where nombre = 'Llamar';
update public.ventas_accion set nombre = 'Correo'       where nombre = 'Correo electrónico';
update public.ventas_accion set nombre = 'Visita'       where nombre = 'Realizar visita';
update public.ventas_accion set nombre = 'Oferta'       where nombre = 'Enviar oferta';
update public.ventas_accion set nombre = 'Financiación' where nombre = 'Consultar financiación';
insert into public.ventas_accion (nombre, orden, permitir_actividad, permitir_proxima_accion) values
  ('Llamada',1,true,true),('WhatsApp',2,true,true),('Correo',3,true,true),('Visita',4,true,true),
  ('Oferta',5,true,true),('Financiación',6,true,true),('Otros',7,true,true)
on conflict (nombre) do nothing;
update public.ventas_accion a set orden = v.orden, activo = true, permitir_actividad = true, permitir_proxima_accion = true, fase_destino_id = null
  from (values ('Llamada',1),('WhatsApp',2),('Correo',3),('Visita',4),('Oferta',5),('Financiación',6),('Otros',7)) as v(nombre, orden)
 where a.nombre = v.nombre;
update public.ventas_accion set activo = false, fase_destino_id = null, orden = 100 + orden
 where nombre not in ('Llamada','WhatsApp','Correo','Visita','Oferta','Financiación','Otros') and activo;

-- 4. Reglas de la oportunidad y de la actividad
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
    if v_bc is null then
      raise exception 'Para elegir la factura de venta, la ficha debe estar vinculada con un cliente de BC'; end if;
    if fa.cliente_no is distinct from v_bc then
      raise exception 'La factura % es de otro cliente (%)', fa.no, fa.cliente_no; end if;
    new.fecha_real_factura := fa.fecha;
    new.importe_final := fa.importe_con_iva;   -- con o sin IVA: pendiente de decisión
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
  -- vinculada a un cliente que ya está en bc_clientes (D-13, D-55, D-56)
  if (f.clave = 'facturada' or f.tipo = 'ganada') and entra then
    if v_bc is null then
      raise exception '%: la ficha debe estar vinculada con un cliente de BC', f.nombre; end if;
    if not exists (select 1 from public.bc_clientes b where b.no = v_bc) then   -- solo lectura
      raise exception '%: el cliente % aún no ha llegado de BC; espera a la sincronización', f.nombre, v_bc; end if;
    if new.factura_bc_no is null then
      raise exception '%: elige la factura de venta (de las importadas de BC)', f.nombre; end if;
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
    'fecha_perdida','vehiculo_modelo_id','tipo_vehiculo_id','vehiculo_bc_no','importe_senal','factura_bc_no','fecha_entrega']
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

create or replace function public.ventas_actividad_antes()
 returns trigger
 language plpgsql
 set search_path to 'public'
as $$
declare
  e text := public.ventas_email();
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
    if new.fase_nueva_id is null then new.fase_nueva_id := new.fase_anterior_id; end if;
  else
    -- Al editar no cambian la oportunidad, el autor, la fecha de registro ni el cambio de fase.
    new.oportunidad_id := old.oportunidad_id;
    new.autor_email := old.autor_email;
    new.created_at := old.created_at;
    new.fase_anterior_id := old.fase_anterior_id;
    new.fase_nueva_id := old.fase_nueva_id;
    new.datos_fase := old.datos_fase;
  end if;

  -- Tipo (opcional en la v4): si se indica, debe valer como actividad
  if new.accion_id is not null then
    select * into a_hecha from public.ventas_accion a where a.id = new.accion_id;
    if not found or not a_hecha.permitir_actividad then
      raise exception 'El tipo elegido no se permite como actividad'; end if;
  end if;
  -- Nota de lo que ha pasado: obligatoria (v4)
  new.comentario := nullif(trim(new.comentario), '');
  if new.comentario is null then raise exception 'Escribe la nota de la actividad (qué ha pasado)'; end if;

  select * into f_nueva from public.ventas_fase where id = new.fase_nueva_id;

  -- Próxima acción = fecha + nota (tipo opcional), obligatoria salvo si la oportunidad queda Ganada o Perdida.
  new.proxima_nota := nullif(trim(new.proxima_nota), '');
  if f_nueva.tipo in ('ganada','perdida') then
    new.proxima_accion_id := null; new.fecha_proxima_accion := null; new.proxima_nota := null;
  elsif new.fecha_proxima_accion is null and new.proxima_nota is null and new.proxima_accion_id is null then
    if tg_op = 'INSERT' or old.fecha_proxima_accion is not null then
      raise exception 'Indica la próxima acción: fecha y nota'; end if;
  else
    if new.fecha_proxima_accion is null then raise exception 'Indica la fecha de la próxima acción'; end if;
    if new.proxima_nota is null then raise exception 'Escribe la nota de la próxima acción'; end if;
    if new.proxima_accion_id is not null then
      select * into a_prox from public.ventas_accion a where a.id = new.proxima_accion_id;
      if not found or not a_prox.permitir_proxima_accion then
        raise exception 'El tipo elegido no se permite como próxima acción'; end if;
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
  d jsonb;
  cambia_fase boolean := false;
begin
  -- Solo manda la actividad más reciente (por fecha): registrar o editar una antigua no pisa la vigente.
  select not exists (select 1 from public.ventas_actividad x
                      where x.oportunidad_id = new.oportunidad_id and x.id <> new.id
                        and (x.fecha, x.created_at) > (new.fecha, new.created_at)) into v_ultima;
  if tg_op = 'UPDATE' then
    if (old.proxima_accion_id is not distinct from new.proxima_accion_id
        and old.fecha_proxima_accion is not distinct from new.fecha_proxima_accion
        and old.proxima_nota is not distinct from new.proxima_nota) then
      v_ultima := false;   -- no cambió la próxima acción: no se copia nada
    end if;
    insert into public.ventas_historial (oportunidad_id, autor_email, campo, valor_anterior, valor_nuevo)
    values (new.oportunidad_id, coalesce(public.ventas_email(), 'sistema'), 'actividad',
            to_char(old.fecha at time zone 'Europe/Madrid', 'DD/MM/YYYY HH24:MI') || ' ' ||
            coalesce((select a.nombre from public.ventas_accion a where a.id = old.accion_id), 'Actividad') ||
            coalesce(' · ' || old.comentario, ''),
            to_char(new.fecha at time zone 'Europe/Madrid', 'DD/MM/YYYY HH24:MI') || ' ' ||
            coalesce((select a.nombre from public.ventas_accion a where a.id = new.accion_id), 'Actividad') ||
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
      fecha_entrega        = coalesce((d ->> 'fecha_entrega')::date, o.fecha_entrega),
      fecha_perdida        = coalesce((d ->> 'fecha_perdida')::date, o.fecha_perdida),
      motivo_perdida_id    = coalesce((d ->> 'motivo_perdida_id')::bigint, o.motivo_perdida_id),
      fecha_reactivacion   = coalesce((d ->> 'fecha_reactivacion')::date, o.fecha_reactivacion),
      accion_siguiente_id  = case when v_ultima and new.fecha_proxima_accion is not null then new.proxima_accion_id else o.accion_siguiente_id end,
      fecha_proxima_accion = case when v_ultima and new.fecha_proxima_accion is not null then new.fecha_proxima_accion else o.fecha_proxima_accion end,
      proxima_accion_nota  = case when v_ultima and new.fecha_proxima_accion is not null then new.proxima_nota else o.proxima_accion_nota end
     where o.id = new.oportunidad_id;
    perform set_config('ventas.cambio_fase', '', true);
  elsif v_ultima and new.fecha_proxima_accion is not null then
    -- Una sola próxima acción por oportunidad: la nueva sustituye a la anterior entera (fecha, nota y tipo)
    update public.ventas_oportunidad o
       set accion_siguiente_id  = new.proxima_accion_id,
           fecha_proxima_accion = new.fecha_proxima_accion,
           proxima_accion_nota  = new.proxima_nota
     where o.id = new.oportunidad_id;
  end if;
  return null;
end $$;

-- Quitar elección: mismo comportamiento, texto con la fase Facturada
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
    raise exception 'En Compromiso, Facturada o Ganada el vehículo no se puede quitar: elige otro (con motivo)'; end if;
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

-- 5. Oportunidades de prueba a la v4 (Jose 13/12/2026: todo son datos de prueba)
do $$
begin
  perform set_config('ventas.cambio_fase', 'actividad', true);
  -- Próxima acción con nota: la de antes, con el nombre de su acción
  update public.ventas_oportunidad o
     set proxima_accion_nota = coalesce((select a.nombre from public.ventas_accion a where a.id = o.accion_siguiente_id), 'Seguimiento'),
         fecha_proxima_accion = coalesce(o.fecha_proxima_accion, now())
   where o.proxima_accion_nota is null
     and exists (select 1 from public.ventas_fase f where f.id = o.fase_id and f.tipo = 'abierta');
  update public.ventas_oportunidad set fase_id = 3 where fase_id = 2;
  update public.ventas_oportunidad set fase_id = 4 where fase_id in (5, 6);
  perform set_config('ventas.cambio_fase', '', true);
end $$;

-- 6. Vista resumen: se vuelve a crear para que incluya las columnas nuevas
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

select f.id, f.nombre, f.probabilidad, f.activo, (select count(*) from public.ventas_oportunidad o where o.fase_id = f.id) as oportunidades
  from public.ventas_fase f order by f.activo desc, f.orden;
