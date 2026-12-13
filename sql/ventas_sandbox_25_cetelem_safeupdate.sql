-- ======================================================================
-- CRM de ventas AC-LLAR · sql/ventas_sandbox_25_cetelem_safeupdate.sql
-- SOLO SANDBOX, SQL Editor. Ejecutar DESPUÉS del script 24. Repetible.
-- Qué arregla (13/12/2026): al subir un extracto de Cetelem desde la pantalla salía «UPDATE requires a WHERE clause».
--   Supabase tiene activo pg_safeupdate, que rechaza los UPDATE sin WHERE incluso en la tabla temporal de la carga.
--   Se añade «where true» a esos dos UPDATE. Nada más cambia.
-- Qué toca: solo nuestra función ventas_cetelem_cargar. Nada del cockpit ni de bc_*.
-- ======================================================================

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
       and m.inicio = t.inicio and m.fin = t.fin and m.motivo = t.motivo)
   where true;   -- pg_safeupdate de Supabase exige WHERE (13/12/2026)
  update ventas_tmp_cetelem t set primero = t.n = (
    select min(n) from ventas_tmp_cetelem u
     where u.factura = t.factura and coalesce(u.bastidor, '') = coalesce(t.bastidor, '')
       and u.inicio = t.inicio and u.fin = t.fin and u.motivo = t.motivo)
   where true;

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
