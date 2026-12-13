-- ======================================================================
-- CRM de ventas AC-LLAR · sql/ventas_sandbox_20_usuarios_prueba_roles.sql
-- SOLO SANDBOX («AC-LLAR Sandbox CRM»). NUNCA en producción.
--
-- Para qué: dar permisos a los usuarios de prueba que Jose crea a mano en
-- Authentication → Add user (con Auto Confirm):
--   comercial1.prueba@ac-llar.test  → comercial
--   comercial2.prueba@ac-llar.test  → comercial
--   jefe.prueba@ac-llar.test        → jefe de ventas
--   gerente.prueba@ac-llar.test     → gerente
-- Todos los emails son inventados (dominio .test, que no existe).
--
-- Cómo se modelan jefe de ventas y gerente (propuesta 13/12/2026):
--   * En perfiles llevan el rol 'comercial', que ya existe: NO se cambia la
--     restricción de valores de rol de perfiles ni la función mi_rol().
--   * Además van en la lista ventas_gestor (sección 10 de sql/ventas.sql),
--     que ya les da control total del CRM de ventas: editar todas las
--     oportunidades, reasignar el responsable, editar actividades ajenas,
--     catálogos, modelos y objetivos.
--
-- Qué toca: solo DATOS de prueba (INSERT) en perfiles y ventas_gestor del
-- sandbox. Ninguna tabla, columna, función, policy ni restricción cambia.
-- Se puede ejecutar varias veces (on conflict do nothing).
-- ======================================================================

insert into public.perfiles (email, rol, nombre) values
  ('comercial1.prueba@ac-llar.test', 'comercial', 'Comercial Uno (prueba)'),
  ('comercial2.prueba@ac-llar.test', 'comercial', 'Comercial Dos (prueba)'),
  ('jefe.prueba@ac-llar.test',       'comercial', 'Jefe de ventas (prueba)'),
  ('gerente.prueba@ac-llar.test',    'comercial', 'Gerente (prueba)')
on conflict (email) do nothing;

insert into public.ventas_gestor (email, nombre) values
  ('jefe.prueba@ac-llar.test',    'Jefe de ventas (prueba)'),
  ('gerente.prueba@ac-llar.test', 'Gerente (prueba)')
on conflict (email) do nothing;

-- Comprobación: deben salir las 4 filas, y «gestor» = true solo en jefe y gerente.
select p.email, p.rol, p.nombre,
       exists (select 1 from public.ventas_gestor g where g.email = p.email and g.activo) as gestor
  from public.perfiles p
 where p.email like '%.prueba@ac-llar.test'
 order by p.email;
