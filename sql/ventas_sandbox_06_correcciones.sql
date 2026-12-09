-- ======================================================================
-- CRM de ventas AC-LLAR · sql/ventas_sandbox_06_correcciones.sql
-- SOLO SANDBOX («AC-LLAR Sandbox CRM»), SQL Editor. Ejecutar DESPUÉS del script 05. Repetible.
-- Qué hace: sustituye la función de reglas de la oportunidad (es del CRM) para que, en Compromiso
--   de compra o Ganada, los datos se puedan corregir pero no dejar vacíos. Quién corrige: quien puede
--   editar la oportunidad (responsable o admin, y gestores). Cada cambio queda en el historial.
--   Además, solo admin y gestores pueden cambiar el comercial responsable (Jose 09/12/2026).
-- No toca nada del cockpit. No borra nada.
-- En producción no hace falta: sql/ventas.sql ya lo lleva.
-- ======================================================================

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
  -- 5 bis. Corrección posterior (Jose 09/12/2026): en Compromiso o Ganada se pueden corregir los datos
  -- (quien puede editar la oportunidad; queda en ventas_historial), pero no dejarlos vacíos.
  if tg_op = 'UPDATE' and not entra and (f.compromiso or f.tipo = 'ganada') then
    if (old.fecha_compromiso is not null and new.fecha_compromiso is null)
       or (old.vehiculo_modelo_id is not null and new.vehiculo_modelo_id is null)
       or (old.tipo_vehiculo_id is not null and new.tipo_vehiculo_id is null)
       or (old.importe_compromiso is not null and new.importe_compromiso is null) then
      raise exception '%: la fecha de la señal, el modelo, el tipo y el precio pactado no se pueden dejar vacíos', f.nombre; end if;
    if f.tipo = 'ganada' and new.fecha_real_factura is null then
      raise exception 'Ganada: la fecha real de factura no se puede dejar vacía'; end if;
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
