-- ======================================================================
-- CRM de ventas AC-LLAR · sql/ventas_sandbox_23_stock_rapido.sql
-- SOLO SANDBOX, SQL Editor. Ejecutar DESPUÉS del script 22. Repetible.
-- Qué arregla (13/12/2026): con el stock real, «Stock a vender» daba «canceling statement due to statement timeout».
--   La vista ventas_stock_prioridad recalculaba ventas_vehiculo_datos entero por cada vehículo (115 × 115 veces).
--   Ahora cada vista se calcula una sola vez. Mismo resultado y mismas columnas; ventas_vehiculo_vendido, igual.
-- Qué toca: solo nuestras vistas ventas_stock_prioridad y ventas_vehiculo_vendido. Nada del cockpit ni de bc_*.
-- ======================================================================

create or replace view public.ventas_stock_prioridad with (security_invoker = true) as
-- «materialized»: cada vista se calcula una sola vez. Sin esto, con el stock real (115 vehículos) Postgres recalculaba
-- ventas_vehiculo_datos entero por cada vehículo a la venta y la pantalla daba «statement timeout» (13/12/2026).
with vv as materialized (
  select no from public.ventas_vehiculo_venta where comprometido_en is null),
dd as materialized (
  select * from public.ventas_vehiculo_datos),
x as (
  select d.*, lower(coalesce(d.tipo, '')) as t
    from vv
    join dd d on d.no = vv.no),
n as (
  select x.*,
    case when t in ('ocasión','ocasion') and pagado then 1
         when t = 'nuevo' and pagado then 1
         when t = 'alquiler' and hq_fecha_entrada is not null and current_date >= alquiler_optimo then 2
         when t = 'nuevo' and primer_interes is not null and fecha_abono_total is null then 2
         when t = 'nuevo' and (factura_compra_vencimiento is not null or en_cetelem) then 3
         when t = 'alquiler' and hq_fecha_entrada is not null then 3
         when t like 'gesti%' then 3 end as nivel,   -- Gestión de venta: 3.3, sin coste (Jose 13/12/2026)
    case when t in ('ocasión','ocasion') and pagado then 1
         when t = 'nuevo' and pagado then 2
         when t = 'alquiler' and hq_fecha_entrada is not null and current_date >= alquiler_optimo then 1
         when t = 'nuevo' and primer_interes is not null and fecha_abono_total is null then 2
         when t = 'nuevo' and (factura_compra_vencimiento is not null or en_cetelem) then 1
         when t = 'alquiler' and hq_fecha_entrada is not null then 2
         when t like 'gesti%' then 3 end as grupo
    from x)
select n.*,
  case nivel * 10 + grupo
    when 11 then fecha_stock when 12 then fecha_stock
    when 21 then alquiler_optimo when 22 then coalesce(lp.fecha_limite_pago, primer_interes)
    when 31 then factura_compra_vencimiento when 32 then alquiler_optimo when 33 then fecha_stock end as fecha_clave,
  case nivel * 10 + grupo
    when 11 then 'Ocasión pagado' when 12 then 'Nuevo pagado'
    when 21 then case when current_date >= alquiler_limite then 'Alquiler: pasado de 2 años' else 'Alquiler: en su punto óptimo (23 meses)' end
    when 22 then 'Cetelem: generando intereses'
    when 31 then case when factura_compra_vencimiento is null then 'Cetelem: aún sin intereses' else 'Factura de compra sin vencer' end
    when 32 then 'Alquiler: menos de 23 meses'
    when 33 then 'Gestión de venta (sin coste)'
    else case when t like 'gesti%' then 'Gestión de venta' when t = 'nuevo' then 'Nuevo sin factura de compra ni Cetelem'
              when t in ('ocasión','ocasion') then 'Ocasión sin marcar como pagado'
              when t = 'alquiler' then 'Alquiler sin fecha de entrada en HQ' else 'Sin datos para clasificar' end end as motivo,
  (select count(*) from public.ventas_oportunidad_vehiculo ov
     join public.ventas_oportunidad o on o.id = ov.oportunidad_id
     join public.ventas_fase f on f.id = o.fase_id
    where ov.vehiculo_bc_no = n.no and ov.estado <> 'descartado' and not o.anulada and f.tipo in ('abierta','aplazada')) as oportunidades_abiertas,
  -- Cetelem (Jose 12/12/2026): el plazo de intereses acaba al año de la factura de compra (si no, de la financiación de
  -- Cetelem) y entonces hay que pagar. Cuenta atrás: días que quedan (negativo = pasado).
  lp.fecha_limite_pago,
  lp.fecha_limite_pago - current_date as dias_para_pagar
  from n
  cross join lateral (
    select case when n.t = 'nuevo' and n.en_cetelem and not n.pagado
                then (coalesce(n.factura_compra_fecha, n.fecha_financiacion) + interval '1 year')::date end as fecha_limite_pago) lp;

create or replace view public.ventas_vehiculo_vendido with (security_invoker = true) as
select d.no, d.marca, d.modelo, d.tipo, d.carroceria, d.distribucion, d.chasis, d.bastidor, d.matricula, d.codigo_ac,
       d.fecha_stock, d.intereses_cetelem, d.factura_compra_no, d.hq_fecha_entrada,
       o.id as oportunidad_id, o.numero, o.responsable_email, f.nombre as fase_nombre, f.tipo as fase_tipo,
       o.fecha_compromiso, o.importe_senal, o.importe_compromiso, o.factura_bc_no, o.fecha_real_factura, o.importe_final,
       coalesce(o.fecha_compromiso, o.fecha_real_factura) - d.fecha_stock as dias_en_stock,
       (select count(*) from public.ventas_oportunidad_vehiculo ov where ov.vehiculo_bc_no = d.no) as oportunidades_total,
       (select count(*) from public.ventas_oferta ofe where ofe.vehiculo_bc_no = d.no) as ofertas_total
  from public.ventas_oportunidad o
  join public.ventas_fase f on f.id = o.fase_id
  join (select * from public.ventas_vehiculo_datos offset 0) d on d.no = o.vehiculo_bc_no   -- offset 0: se calcula una vez (13/12/2026)
 where not o.anulada and (f.compromiso or f.tipo = 'ganada');
