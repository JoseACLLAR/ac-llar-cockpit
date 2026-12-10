-- ======================================================================
-- CRM de ventas AC-LLAR · sql/ventas_sandbox_08_datos_prueba_vehiculos.sql
-- SOLO SANDBOX. Datos INVENTADOS para probar el vehículo concreto y la factura mientras no exista
-- la sincronización real con BC y HQ. NUNCA en producción.
-- Ejecutar después del script 07. Repetible (no duplica).
-- Escribe solo en las copias del CRM (ventas_bc_producto, ventas_hq_vehiculo, ventas_bc_factura).
-- ======================================================================

-- Autocaravanas inventadas: 4 nuevas y 2 de ocasión con inventario; 4 de alquiler con inventario 0
insert into public.ventas_bc_producto (no, descripcion, marca, modelo, tipo, carroceria, distribucion, motor, bastidor, matricula, codigo_ac, inventario, precio_venta)
values
  ('PRU-N001', 'Benimar Tessoro 463 (prueba)',   'Benimar',     'Tessoro 463', 'Nuevo',    'Perfilada', 'Cama central',   '140 CV', 'ZFAPRUEBA00000001', null,       null,     1, 62900),
  ('PRU-N002', 'Benimar Tessoro 481 (prueba)',   'Benimar',     'Tessoro 481', 'Nuevo',    'Perfilada', 'Camas gemelas',  '140 CV', 'ZFAPRUEBA00000002', null,       null,     1, 64900),
  ('PRU-N003', 'Roller Team Kronos (prueba)',    'Roller Team', 'Kronos 284',  'Nuevo',    'Capuchina', 'Literas',        '120 CV', 'ZFAPRUEBA00000003', null,       null,     1, 55900),
  ('PRU-N004', 'Benimar Mileo (prueba, sin stock)','Benimar',   'Mileo 231',   'Nuevo',    'Perfilada', 'Cama francesa',  '140 CV', 'ZFAPRUEBA00000004', null,       null,     0, 59900),
  ('PRU-O001', 'Ocasión Integral (prueba)',      'Benimar',     'Amphitryon',  'Ocasión',  'Integral',  'Cama central',   '160 CV', 'ZFAPRUEBA00000005', '0000PRU', null,     1, 48000),
  ('PRU-O002', 'Ocasión Camper (prueba)',        'Otras',       'Camper 600',  'Ocasión',  'Camper',    'Cama transversal','130 CV','ZFAPRUEBA00000006', '0001PRU', null,     1, 39500),
  ('PRU-A001', 'Alquiler AC-901 (prueba)',       'Benimar',     'Tessoro 463', 'Alquiler', 'Perfilada', 'Cama central',   '140 CV', 'ZFAPRUEBA00000007', '0002PRU', 'AC-901', 0, 51000),
  ('PRU-A002', 'Alquiler AC-902 (prueba)',       'Benimar',     'Tessoro 481', 'Alquiler', 'Perfilada', 'Camas gemelas',  '140 CV', 'ZFAPRUEBA00000008', '0003PRU', 'AC-902', 0, 52000),
  ('PRU-A003', 'Alquiler AC-903 (prueba)',       'Roller Team', 'Kronos 284',  'Alquiler', 'Capuchina', 'Literas',        '120 CV', 'ZFAPRUEBA00000009', '0004PRU', 'AC-903', 0, 44000),
  ('PRU-A004', 'Alquiler AC-904 (prueba, vendida en HQ)','Benimar','Tessoro 463','Alquiler','Perfilada','Cama central',  '140 CV', 'ZFAPRUEBA00000010', '0005PRU', 'AC-904', 0, 50000)
on conflict (no) do nothing;

-- Flota de HQ inventada (AC-903 sin código en BC: cruza por bastidor; AC-904 vendida: no sale)
insert into public.ventas_hq_vehiculo (codigo, matricula, bastidor, marca, modelo, fecha_entrada, estatus)
values
  ('AC-901', '0002PRU', 'ZFAPRUEBA00000007', 'Benimar',     'Tessoro 463', date '2024-11-15', 'Disponible'),
  ('AC-902', '0003PRU', 'ZFAPRUEBA00000008', 'Benimar',     'Tessoro 481', date '2025-03-01', 'En alquiler'),
  ('AC-903', '0004PRU', 'ZFAPRUEBA00000009', 'Roller Team', 'Kronos 284',  date '2024-06-20', 'Disponible'),
  ('AC-904', '0005PRU', 'ZFAPRUEBA00000010', 'Benimar',     'Tessoro 463', date '2023-10-10', 'Vendida')
on conflict (codigo) do nothing;

-- Facturas inventadas: una por cada ficha del CRM ya vinculada con BC (para poder probar «Facturada»)
insert into public.ventas_bc_factura (no, cliente_no, cliente_nombre, fecha, vencimiento, importe_sin_iva, importe_con_iva, pendiente)
select 'FV-PRUEBA-' || lpad(row_number() over (order by fi.bc_no)::text, 3, '0'), fi.bc_no, 'Cliente de prueba',
       current_date - 1, current_date + 29, 50000, 60500, 0
  from (select distinct bc_no from public.ventas_ficha where bc_no is not null) fi
on conflict (no) do nothing;

-- Comprobación
select (select count(*) from public.ventas_bc_producto where no like 'PRU-%') as productos_prueba,
       (select count(*) from public.ventas_vehiculo_venta where no like 'PRU-%') as a_la_venta,   -- deben salir 8
       (select count(*) from public.ventas_bc_factura where no like 'FV-PRUEBA-%') as facturas_prueba;
