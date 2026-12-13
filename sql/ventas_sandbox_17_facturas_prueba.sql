-- ======================================================================
-- CRM de ventas AC-LLAR · sql/ventas_sandbox_17_facturas_prueba.sql
-- SOLO SANDBOX. Datos INVENTADOS para probar «Facturada» mientras no exista la sincronización real con BC.
-- NUNCA en producción. Repetible (no duplica).
-- Crea una factura de venta de prueba para cada ficha del CRM vinculada con BC que aún no tenga ninguna
-- (el script 08 solo las creó para las fichas que ya estaban vinculadas el 10/12).
-- Escribe solo en la copia del CRM ventas_bc_factura. No toca bc_clientes ni nada del cockpit.
-- ======================================================================

insert into public.ventas_bc_factura (no, cliente_no, cliente_nombre, fecha, vencimiento, importe_sin_iva, importe_con_iva, pendiente)
select 'FV-PRUEBA-' || fi.bc_no, fi.bc_no, 'Cliente de prueba', current_date - 1, current_date + 29, 50000, 60500, 0
  from (select distinct bc_no from public.ventas_ficha where bc_no is not null) fi
 where not exists (select 1 from public.ventas_bc_factura f where f.cliente_no = fi.bc_no)
on conflict (no) do nothing;

-- Comprobación: fichas vinculadas con BC y sus facturas de prueba
select fi.nombre as ficha, fi.bc_no as cliente_bc,
       (select string_agg(f.no, ', ') from public.ventas_bc_factura f where f.cliente_no = fi.bc_no) as facturas,
       (select count(*) from public.bc_clientes) as clientes_bc_en_sandbox
  from public.ventas_ficha fi
 where fi.bc_no is not null
 order by fi.nombre;
