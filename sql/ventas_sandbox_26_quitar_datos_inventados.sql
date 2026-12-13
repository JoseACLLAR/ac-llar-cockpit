-- ======================================================================
-- CRM de ventas AC-LLAR · sql/ventas_sandbox_26_quitar_datos_inventados.sql
-- SOLO SANDBOX, SQL Editor. Repetible. NUNCA en producción.
-- Qué hace (Jose 13/12/2026): quita los datos inventados de los scripts 08, 10 y 17 ahora que hay datos reales de BC y HQ.
--   · Vehículos PRU- de ventas_bc_producto · AC-901 a AC-904 de ventas_hq_vehiculo
--   · Facturas de compra FC-PRUEBA- · Extracto Cetelem «PRUEBA-inventado.xlsx» y sus movimientos
--   · Facturas de venta FV-PRUEBA- que no use ninguna oportunidad
--   · Datos de vehículo (ventas_vehiculo) de los PRU- que no use ninguna oportunidad
-- Las oportunidades de prueba NO se tocan: si usan un vehículo PRU-, se quedan con su foto del vehículo.
-- NO toca bc_clientes (los 3 clientes inventados del script 18 son la excepción a la regla 4: se decide aparte).
-- Qué toca: solo tablas ventas_. Nada del cockpit ni de bc_*.
-- ======================================================================

-- 0. Antes de borrar: oportunidades de prueba que usan vehículos o facturas inventados (solo para verlo)
select o.numero, o.vehiculo_bc_no, o.factura_bc_no, f.nombre as fase
  from public.ventas_oportunidad o join public.ventas_fase f on f.id = o.fase_id
 where o.vehiculo_bc_no like 'PRU-%' or o.factura_bc_no like 'FV-PRUEBA-%'
    or exists (select 1 from public.ventas_oportunidad_vehiculo ov where ov.oportunidad_id = o.id and ov.vehiculo_bc_no like 'PRU-%')
 order by o.numero;

-- 1. Cetelem inventado
delete from public.ventas_cetelem_movimiento
 where archivo_id in (select id from public.ventas_cetelem_archivo where nombre = 'PRUEBA-inventado.xlsx');
delete from public.ventas_cetelem_archivo where nombre = 'PRUEBA-inventado.xlsx';

-- 2. Facturas de compra inventadas
delete from public.ventas_bc_factura_compra where no like 'FC-PRUEBA-%';

-- 3. Flota HQ inventada
delete from public.ventas_hq_vehiculo where codigo in ('AC-901', 'AC-902', 'AC-903', 'AC-904');

-- 4. Facturas de venta inventadas que no usa ninguna oportunidad
delete from public.ventas_bc_factura fa
 where fa.no like 'FV-PRUEBA-%'
   and not exists (select 1 from public.ventas_oportunidad o where o.factura_bc_no = fa.no);

-- 5. Datos de vehículo de los PRU- que no usa ninguna oportunidad
delete from public.ventas_vehiculo v
 where v.vehiculo_bc_no like 'PRU-%'
   and not exists (select 1 from public.ventas_oportunidad o where o.vehiculo_bc_no = v.vehiculo_bc_no)
   and not exists (select 1 from public.ventas_oportunidad_vehiculo ov where ov.vehiculo_bc_no = v.vehiculo_bc_no);

-- 6. Vehículos inventados de BC
delete from public.ventas_bc_producto where no like 'PRU-%';

-- Comprobación: todo a 0 salvo lo que usen oportunidades de prueba
select (select count(*) from public.ventas_bc_producto where no like 'PRU-%')                 as vehiculos_pru,
       (select count(*) from public.ventas_hq_vehiculo where codigo in ('AC-901','AC-902','AC-903','AC-904')) as hq_inventados,
       (select count(*) from public.ventas_bc_factura_compra where no like 'FC-PRUEBA-%')     as facturas_compra_prueba,
       (select count(*) from public.ventas_cetelem_archivo where nombre = 'PRUEBA-inventado.xlsx') as cetelem_prueba,
       (select count(*) from public.ventas_bc_factura where no like 'FV-PRUEBA-%')           as facturas_venta_prueba_en_uso;
