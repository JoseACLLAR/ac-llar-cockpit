-- ======================================================================
-- CRM de ventas AC-LLAR · sql/ventas_sandbox_13_cuenta_atras_cetelem.sql
-- SOLO SANDBOX, SQL Editor. Ejecutar DESPUÉS del script 12. Repetible.
-- Qué hace (Jose 12/12/2026): en el stock a vender, los nuevos que generan intereses en Cetelem tienen como fecha
-- clave el último día para pagar: un año desde la fecha de la factura de compra de BC (si no está, desde la fecha
-- de financiación del extracto de Cetelem). Columnas nuevas al final de la vista: fecha_limite_pago y
-- dias_para_pagar (cuenta atrás; negativo = pasado).
-- Qué toca: SOLO nuestra vista ventas_stock_prioridad (no guarda datos). Nada del cockpit, de bc_* ni de HQ.
-- ======================================================================

-- Stock a vender por prioridad (D-58 adaptado, Jose 11/12/2026). Solo a la venta y sin compromiso.
-- nivel/grupo: 1.1 ocasión pagado · 1.2 nuevo pagado · 2.1 alquiler con 23 meses o más · 2.2 nuevo generando
-- intereses en Cetelem · 3.1 nuevo aún sin coste · 3.2 alquiler con menos de 23 meses · vacío = sin nivel.
-- Orden: nivel, grupo, fecha_clave (la más antigua o la más próxima primero).
create or replace view public.ventas_stock_prioridad with (security_invoker = true) as
with x as (
  select d.*, lower(coalesce(d.tipo, '')) as t
    from public.ventas_vehiculo_venta vv
    join public.ventas_vehiculo_datos d on d.no = vv.no
   where vv.comprometido_en is null),
n as (
  select x.*,
    case when t in ('ocasión','ocasion') and pagado then 1
         when t = 'nuevo' and pagado then 1
         when t = 'alquiler' and hq_fecha_entrada is not null and current_date >= alquiler_optimo then 2
         when t = 'nuevo' and primer_interes is not null and fecha_abono_total is null then 2
         when t = 'nuevo' and (factura_compra_vencimiento is not null or en_cetelem) then 3
         when t = 'alquiler' and hq_fecha_entrada is not null then 3 end as nivel,
    case when t in ('ocasión','ocasion') and pagado then 1
         when t = 'nuevo' and pagado then 2
         when t = 'alquiler' and hq_fecha_entrada is not null and current_date >= alquiler_optimo then 1
         when t = 'nuevo' and primer_interes is not null and fecha_abono_total is null then 2
         when t = 'nuevo' and (factura_compra_vencimiento is not null or en_cetelem) then 1
         when t = 'alquiler' and hq_fecha_entrada is not null then 2 end as grupo
    from x)
select n.*,
  case nivel * 10 + grupo
    when 11 then fecha_stock when 12 then fecha_stock
    when 21 then alquiler_optimo when 22 then coalesce(lp.fecha_limite_pago, primer_interes)
    when 31 then factura_compra_vencimiento when 32 then alquiler_optimo end as fecha_clave,
  case nivel * 10 + grupo
    when 11 then 'Ocasión pagado' when 12 then 'Nuevo pagado'
    when 21 then case when current_date >= alquiler_limite then 'Alquiler: pasado de 2 años' else 'Alquiler: en su punto óptimo (23 meses)' end
    when 22 then 'Cetelem: generando intereses'
    when 31 then case when factura_compra_vencimiento is null then 'Cetelem: aún sin intereses' else 'Factura de compra sin vencer' end
    when 32 then 'Alquiler: menos de 23 meses'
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

revoke all on public.ventas_stock_prioridad from anon;
