-- ======================================================================
-- CRM de ventas AC-LLAR · sql/ventas_sandbox_33_rotulo_factura_vencida.sql
-- SANDBOX, SQL Editor. Ejecutar DESPUÉS del script 32. Repetible. Igual que la sección 20 de sql/ventas.sql.
-- Qué cambia (Jose 14/12/2026): un nuevo con factura de compra VENCIDA y sin pagar (ni Cetelem ni casilla manual)
--   sigue en el nivel 3.1, pero el motivo dice «Factura de compra vencida (sin pagar)» en vez de «sin vencer».
--   Una factura vencida NO se da por pagada. Mismas columnas; solo cambia el texto del motivo.
-- Qué toca: solo nuestra vista ventas_stock_prioridad.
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
         when t = 'nuevo' and (factura_compra_vencimiento is not null or en_cetelem or fecha_stock_manual is not null) then 3   -- entrada a mano: Jose 13/12/2026
         when t = 'alquiler' and hq_fecha_entrada is not null then 3
         when t like 'gesti%' then 3 end as nivel,   -- Gestión de venta: 3.3, sin coste (Jose 13/12/2026)
    case when t in ('ocasión','ocasion') and pagado then 1
         when t = 'nuevo' and pagado then 2
         when t = 'alquiler' and hq_fecha_entrada is not null and current_date >= alquiler_optimo then 1
         when t = 'nuevo' and primer_interes is not null and fecha_abono_total is null then 2
         when t = 'nuevo' and (factura_compra_vencimiento is not null or en_cetelem or fecha_stock_manual is not null) then 1
         when t = 'alquiler' and hq_fecha_entrada is not null then 2
         when t like 'gesti%' then 3 end as grupo
    from x)
select n.*,
  case nivel * 10 + grupo
    when 11 then fecha_stock when 12 then fecha_stock
    when 21 then alquiler_optimo when 22 then coalesce(lp.fecha_limite_pago, primer_interes)
    when 31 then coalesce(factura_compra_vencimiento, fecha_stock_manual) when 32 then alquiler_optimo when 33 then fecha_stock end as fecha_clave,
  case nivel * 10 + grupo
    when 11 then 'Ocasión pagado' when 12 then 'Nuevo pagado'
    when 21 then case when current_date >= alquiler_limite then 'Alquiler: pasado de 2 años' else 'Alquiler: en su punto óptimo (23 meses)' end
    when 22 then 'Cetelem: generando intereses'
    when 31 then case when factura_compra_vencimiento < current_date then 'Factura de compra vencida (sin pagar)'   -- Jose 14/12/2026
                     when factura_compra_vencimiento is not null then 'Factura de compra sin vencer' when en_cetelem then 'Cetelem: aún sin intereses' else 'Nuevo: entrada en stock puesta a mano' end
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
