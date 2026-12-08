-- ======================================================================
-- CRM de ventas AC-LLAR · sql/ventas_pruebas_sandbox.sql
-- Prueba de permisos y reglas · SOLO SANDBOX («AC-LLAR Sandbox CRM»)
-- Requisitos: haber ejecutado sql/ventas.sql y sql/ventas_catalogos_propuesta.sql.
--
-- Qué hace:
--  * Añade 5 usuarios INVENTADOS a perfiles del sandbox (admin, 2 comerciales, 2 taller)
--    y uno de ellos a ventas_gestor.
--    Es la única escritura fuera de ventas_ y solo en el sandbox. NUNCA en producción.
--  * Simula a cada usuario y crea datos de prueba inventados en las tablas ventas_
--    (se quedan como datos de demostración del sandbox).
--  * Muestra una tabla con cada prueba y si ha salido bien (ok = true).
-- Se puede ejecutar varias veces.
-- ======================================================================

insert into public.perfiles (email, rol, nombre) values
  ('admin.prueba@ejemplo.test', 'admin',     'Admin Prueba'),
  ('ana.prueba@ejemplo.test',   'comercial', 'Ana Prueba'),
  ('luis.prueba@ejemplo.test',  'comercial', 'Luis Prueba'),
  ('taller.prueba@ejemplo.test','taller',    'Taller Prueba'),
  ('gestor.prueba@ejemplo.test','taller',    'Gestor Prueba')
on conflict (email) do nothing;

-- Gestor del CRM inventado: rol taller en perfiles, pero en la lista ventas_gestor
insert into public.ventas_gestor (email, nombre) values ('gestor.prueba@ejemplo.test', 'Gestor Prueba')
on conflict (email) do nothing;

create temp table if not exists ventas_resultado (n serial, prueba text, ok boolean, detalle text);
truncate ventas_resultado;

do $$
declare
  r text[] := '{}';            -- prueba|ok|detalle
  v_ficha uuid; v_op uuid; v_n int; v_txt text; v_err text;
  v_llamar bigint; v_oferta bigint; v_feria bigint;

begin
  select id into v_llamar from public.ventas_accion where nombre = 'Llamar';
  select id into v_oferta from public.ventas_accion where nombre = 'Enviar oferta';
  select id into v_feria  from public.ventas_catalogo where lista = 'canal' and nombre = 'Feria';
  if v_llamar is null or v_oferta is null or v_feria is null then
    raise exception 'Faltan los catálogos: ejecuta antes sql/ventas_catalogos_propuesta.sql';
  end if;

  -- ---------- ANA (comercial) ----------
  perform set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000a1","email":"ana.prueba@ejemplo.test","role":"authenticated"}', true);
  set local role authenticated;

  insert into public.ventas_ficha (nombre, telefono, email)
  values ('Interesado Inventado', '+34 600 000 001', 'interesado@ejemplo.test') returning id into v_ficha;
  insert into public.ventas_oportunidad (ficha_id, responsable_email, accion_siguiente_id, fecha_proxima_accion, canal_id)
  values (v_ficha, 'ana.prueba@ejemplo.test', v_llamar, now() + interval '1 day', v_feria) returning id into v_op;
  r := array_append(r, '1. Comercial crea ficha y oportunidad|true|creada');

  begin
    insert into public.ventas_oportunidad (ficha_id, responsable_email) values (v_ficha, 'ana.prueba@ejemplo.test');
    r := array_append(r, '2. Oportunidad sin próxima acción se rechaza|false|se guardó');
  exception when others then
    r := array_append(r, '2. Oportunidad sin próxima acción se rechaza|true|' || sqlerrm);
  end;

  update public.ventas_oportunidad set observaciones = 'Primera nota' where id = v_op;
  update public.ventas_oportunidad set observaciones = 'Primera nota. Segunda nota' where id = v_op;

  begin
    update public.ventas_oportunidad set fase_id = 8, fecha_real_factura = current_date where id = v_op;
    r := array_append(r, '3. Ganada sin cliente de BC se rechaza|false|se guardó');
  exception when others then
    r := array_append(r, '3. Ganada sin cliente de BC se rechaza|true|' || sqlerrm);
  end;

  delete from public.ventas_oportunidad where id = v_op;
  get diagnostics v_n = row_count;
  r := array_append(r, '4. Comercial no puede borrar|' || (v_n = 0) || '|filas borradas: ' || v_n);

  -- ---------- LUIS (otro comercial) ----------
  perform set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000b2","email":"luis.prueba@ejemplo.test","role":"authenticated"}', true);

  select count(*) into v_n from public.ventas_oportunidad where id = v_op;
  r := array_append(r, '5. Otro comercial ve la oportunidad|' || (v_n = 1) || '|filas vistas: ' || v_n);

  update public.ventas_oportunidad set observaciones = 'Cambio de Luis' where id = v_op;
  get diagnostics v_n = row_count;
  r := array_append(r, '6. Otro comercial no puede editarla|' || (v_n = 0) || '|filas editadas: ' || v_n);

  insert into public.ventas_actividad (oportunidad_id, accion_id, contacto_efectivo, comentario, proxima_accion_id, fecha_proxima_accion)
  values (v_op, v_llamar, true, 'Llamada de prueba', v_oferta, now() + interval '3 day');
  select a.nombre into v_txt from public.ventas_oportunidad o join public.ventas_accion a on a.id = o.accion_siguiente_id where o.id = v_op;
  r := array_append(r, '7. Actividad de otro comercial cambia la próxima acción|' || (v_txt = 'Enviar oferta') || '|próxima acción: ' || coalesce(v_txt, '-'));

  select responsable_email into v_txt from public.ventas_oportunidad where id = v_op;
  r := array_append(r, '8. El responsable no cambia|' || (v_txt = 'ana.prueba@ejemplo.test') || '|responsable: ' || coalesce(v_txt, '-'));

  -- ---------- TALLER ----------
  perform set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000c3","email":"taller.prueba@ejemplo.test","role":"authenticated"}', true);
  select count(*) into v_n from public.ventas_oportunidad;
  r := array_append(r, '9. Rol taller no ve nada|' || (v_n = 0) || '|filas vistas: ' || v_n);

  -- ---------- SIN PERFIL ----------
  perform set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000d4","email":"nadie@ejemplo.test","role":"authenticated"}', true);
  select count(*) into v_n from public.ventas_ficha;
  r := array_append(r, '10. Usuario sin perfil no ve nada|' || (v_n = 0) || '|filas vistas: ' || v_n);

  -- ---------- ADMIN ----------
  perform set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000e5","email":"admin.prueba@ejemplo.test","role":"authenticated"}', true);
  update public.ventas_oportunidad set observaciones = 'Primera nota. Segunda nota. Nota del admin' where id = v_op;
  get diagnostics v_n = row_count;
  r := array_append(r, '11. Admin puede editar cualquier oportunidad|' || (v_n = 1) || '|filas editadas: ' || v_n);

  update public.ventas_oportunidad set responsable_email = 'luis.prueba@ejemplo.test' where id = v_op;
  get diagnostics v_n = row_count;
  r := array_append(r, '12. Reasignar responsable|' || (v_n = 1) || '|filas editadas: ' || v_n);

  select count(*) into v_n from public.ventas_historial where oportunidad_id = v_op and campo = 'observaciones';
  r := array_append(r, '13. Historial guarda cada cambio de observaciones|' || (v_n = 3) || '|cambios registrados: ' || v_n);

  -- ---------- GESTOR (rol taller + lista ventas_gestor) ----------
  perform set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000f6","email":"gestor.prueba@ejemplo.test","role":"authenticated"}', true);
  update public.ventas_oportunidad set observaciones = 'Primera nota. Segunda nota. Nota del admin. Nota del gestor' where id = v_op;
  get diagnostics v_n = row_count;
  r := array_append(r, '14. Gestor del CRM (rol taller) puede editar cualquier oportunidad|' || (v_n = 1) || '|filas editadas: ' || v_n);
  select count(*) into v_n from public.ventas_catalogo;
  r := array_append(r, '15. Gestor del CRM ve los catálogos|' || (v_n > 0) || '|filas vistas: ' || v_n);

  -- ---------- TALLER otra vez: sigue sin ver nada ----------
  perform set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000c3","email":"taller.prueba@ejemplo.test","role":"authenticated"}', true);
  select count(*) into v_n from public.ventas_oportunidad;
  r := array_append(r, '16. Taller que no es gestor sigue sin ver nada|' || (v_n = 0) || '|filas vistas: ' || v_n);

  reset role;
  perform set_config('request.jwt.claims', '', true);

  insert into ventas_resultado (prueba, ok, detalle)
  select split_part(x, '|', 1), split_part(x, '|', 2)::boolean, split_part(x, '|', 3) from unnest(r) x;
end $$;

select prueba, ok, detalle from ventas_resultado order by n;
