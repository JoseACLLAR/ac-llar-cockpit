-- ======================================================================
-- CRM de ventas AC-LLAR · sql/ventas_sandbox_10_datos_prueba_stock.sql
-- SOLO SANDBOX, SQL Editor. Ejecutar DESPUÉS del script 09 (y del 08, que crea los vehículos PRU-*). Repetible.
-- Datos INVENTADOS para ver cada nivel del stock a vender:
--   PRU-O001 ocasión pagado (manual) ........................ nivel 1.1
--   PRU-N003 nuevo con «Abono Total» en Cetelem (pagado) .... nivel 1.2
--   AC-901 / AC-903 alquiler pasados de 2 años .............. nivel 2.1
--   PRU-N001 nuevo generando intereses en Cetelem ........... nivel 2.2
--   PRU-N002 nuevo con factura de compra sin vencer ......... nivel 3.1
--   AC-902 alquiler con menos de 23 meses ................... nivel 3.2
--   PRU-O002 ocasión sin marcar como pagado ................. sin nivel
-- El archivo de Cetelem inventado se llama «PRUEBA-inventado.xlsx». Los extractos reales se cargan desde la pantalla.
-- ======================================================================

-- Facturas de compra (copia provisional de BC)
insert into public.ventas_bc_factura_compra (no, proveedor_no, proveedor_nombre, documento_externo, fecha, vencimiento,
                                             importe_sin_iva, importe_con_iva, pendiente, vehiculo_bc_no, bastidor)
values ('FC-PRUEBA-001', 'PROV-PRU', 'Fabricante de prueba', 'EAPRUEBA001', '2026-04-20', '2026-07-01', 50000, 60500, 0, 'PRU-N001', 'ZFAPRUEBA00000001'),
       ('FC-PRUEBA-002', 'PROV-PRU', 'Fabricante de prueba', 'EAPRUEBA002', '2026-11-15', '2027-01-15', 52000, 62920, 62920, 'PRU-N002', 'ZFAPRUEBA00000002'),
       ('FC-PRUEBA-003', 'PROV-PRU', 'Fabricante de prueba', 'EAPRUEBA003', '2026-02-10', '2026-04-10', 48000, 58080, 0, 'PRU-N003', 'ZFAPRUEBA00000003')
on conflict (no) do nothing;

-- Ocasión PRU-O001 marcado como pagado, con su entrada en stock
insert into public.ventas_vehiculo (vehiculo_bc_no, fecha_stock, pagado_manual, nota)
values ('PRU-O001', '2026-03-14', true, 'Prueba: pagado a mano')
on conflict (vehiculo_bc_no) do nothing;

-- Movimientos de Cetelem inventados
insert into public.ventas_cetelem_archivo (nombre, filas, nuevos, repetidos, intereses_nuevos, cargado_por)
select 'PRUEBA-inventado.xlsx', 9, 9, 0, 0, 'sistema'
 where not exists (select 1 from public.ventas_cetelem_archivo where nombre = 'PRUEBA-inventado.xlsx');

insert into public.ventas_cetelem_movimiento (archivo_id, fecha_financiacion, inicio, fin, factura, bastidor, marca, modelo,
       importe_inicial, capital_pendiente, dias, intereses, tipo_interes, abono, cliente, motivo, moneda, condicion)
select a.id, m.ff::date, m.ini::date, m.fin::date, m.fac, m.vin, m.marca, m.modelo, m.imp, m.pend, m.dias, m.int, m.tipo,
       m.abono, 'EMPRESA DE PRUEBA', m.motivo, '€', 'S4'
  from public.ventas_cetelem_archivo a,
  (values
    ('2026-05-10','2026-07-01','2026-07-31','EAPRUEBA001','ZFAPRUEBA00000001','Dethleffs','Trend T 7057 EB',50000,50000,31,210.50,4.889,0,'Interés Normal Concesionario'),
    ('2026-05-10','2026-08-01','2026-08-31','EAPRUEBA001','ZFAPRUEBA00000001','Dethleffs','Trend T 7057 EB',50000,50000,31,210.50,4.889,0,'Interés Normal Concesionario'),
    ('2026-05-10','2026-09-01','2026-09-30','EAPRUEBA001','ZFAPRUEBA00000001','Dethleffs','Trend T 7057 EB',50000,50000,30,203.71,4.889,0,'Interés Normal Concesionario'),
    ('2026-05-10','2026-10-01','2026-10-31','EAPRUEBA001','ZFAPRUEBA00000001','Dethleffs','Trend T 7057 EB',50000,50000,31,210.50,4.889,0,'Interés Normal Concesionario'),
    ('2026-05-10','2026-11-01','2026-11-30','EAPRUEBA001','ZFAPRUEBA00000001','Dethleffs','Trend T 7057 EB',50000,50000,30,203.71,4.889,0,'Interés Normal Concesionario'),
    ('2026-02-15','2026-04-10','2026-04-30','EAPRUEBA003','ZFAPRUEBA00000003','Adria','Coral Supreme 670 SL',48000,48000,21,100.67,3.645,0,'Interés Normal Concesionario'),
    ('2026-02-15','2026-05-01','2026-05-31','EAPRUEBA003','ZFAPRUEBA00000003','Adria','Coral Supreme 670 SL',48000,48000,31,148.61,3.645,0,'Interés Normal Concesionario'),
    ('2026-02-15','2026-06-01','2026-06-19','EAPRUEBA003','ZFAPRUEBA00000003','Adria','Coral Supreme 670 SL',48000,48000,19,91.08,3.645,0,'Interés Normal Concesionario'),
    ('2026-02-15','2026-06-20','2026-06-20','EAPRUEBA003','ZFAPRUEBA00000003','Adria','Coral Supreme 670 SL',48000,0,0,0,0,48000,'Abono Total Concesionario')
  ) as m(ff, ini, fin, fac, vin, marca, modelo, imp, pend, dias, int, tipo, abono, motivo)
 where a.nombre = 'PRUEBA-inventado.xlsx'
on conflict do nothing;

update public.ventas_cetelem_archivo a
   set intereses_nuevos = (select round(sum(intereses), 2) from public.ventas_cetelem_movimiento m where m.archivo_id = a.id)
 where a.nombre = 'PRUEBA-inventado.xlsx';

-- Comprobación: debe salir un vehículo en cada nivel indicado arriba
select nivel, grupo, no, tipo, motivo, fecha_clave, intereses_cetelem, oportunidades_abiertas
  from public.ventas_stock_prioridad order by nivel nulls last, grupo, fecha_clave nulls last;
