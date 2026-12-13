-- ======================================================================
-- CRM de ventas AC-LLAR · sql/ventas_sandbox_18_clientes_bc_prueba.sql
-- SOLO SANDBOX. NUNCA en producción. Repetible (no duplica).
-- EXCEPCIÓN a la regla de oro 4, autorizada por Jose solo para el sandbox: añade 3 clientes INVENTADOS a la
-- tabla bc_clientes del sandbox (vacía: allí no llega la sincronización de BC) para poder probar la vinculación
-- con BC, Facturada y Ganada. No cambia la tabla ni nada del cockpit; solo añade filas de prueba.
-- Crea también una factura de venta de prueba para cada uno (copia del CRM ventas_bc_factura).
-- Para buscarlos al vincular: nombre «Prueba BC» o teléfono 600 900 00x.
-- ======================================================================

insert into public.bc_clientes (no, nombre, tipo, nif, telefono, movil, email, ciudad, provincia, pais)
values
  ('CLI-PRUEBA-01', 'Prueba BC Uno',  'Particular', '00000001R', '600900001', null, 'prueba.bc1@ejemplo.test', 'Valencia',  'Valencia',  'ES'),
  ('CLI-PRUEBA-02', 'Prueba BC Dos',  'Particular', '00000002W', '600900002', null, 'prueba.bc2@ejemplo.test', 'Castellón', 'Castellón', 'ES'),
  ('CLI-PRUEBA-03', 'Prueba BC Tres', 'Empresa',    'B00000003', '600900003', null, 'prueba.bc3@ejemplo.test', 'Alicante',  'Alicante',  'ES')
on conflict (no) do nothing;

insert into public.ventas_bc_factura (no, cliente_no, cliente_nombre, fecha, vencimiento, importe_sin_iva, importe_con_iva, pendiente)
select 'FV-PRUEBA-' || c.no, c.no, c.nombre, current_date - 1, current_date + 29, 50000, 60500, 0
  from public.bc_clientes c
 where c.no like 'CLI-PRUEBA-%'
on conflict (no) do nothing;

select c.no, c.nombre, c.telefono, (select string_agg(f.no, ', ') from public.ventas_bc_factura f where f.cliente_no = c.no) as facturas
  from public.bc_clientes c where c.no like 'CLI-PRUEBA-%' order by c.no;
