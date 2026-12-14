-- ======================================================================
-- CRM de ventas AC-LLAR · script SANDBOX 36 (se añade a la sección 21 de sql/ventas.sql)
-- 14/12/2026 noche. Jose: los clientes de Producción y Costa Blanca son listas vinculadas (el mismo cliente con el
-- mismo nº en las dos empresas), así que en el CRM cada cliente sale UNA sola vez y se vincula solo por su nº.
-- La copia ventas_bc_cliente sigue guardando las dos filas (así se sabe en qué empresas está); el CRM lee la vista
-- nueva ventas_bc_cliente_unico: una fila por nº, con los datos de Producción si está allí, y la lista de empresas.
-- Qué toca: solo añade la vista (nuestra). No cambia datos.
-- ======================================================================
create or replace view public.ventas_bc_cliente_unico with (security_invoker = true) as
select distinct on (c.no)
       c.no, c.nombre, c.nif, c.telefono, c.movil, c.email, c.direccion, c.cp, c.ciudad, c.provincia,
       c.vendedor_bc, c.centro_resp_bc, c.bloqueado, c.privacidad, c.modificado_bc, c.baja, c.tels,
       (select array_agg(x.empresa order by x.empresa) from public.ventas_bc_cliente x where x.no = c.no and not x.baja) as empresas
  from public.ventas_bc_cliente c
 order by c.no, c.baja, (c.empresa ilike '%produc%') desc, c.empresa;
revoke all on public.ventas_bc_cliente_unico from anon;
grant select on public.ventas_bc_cliente_unico to authenticated;
