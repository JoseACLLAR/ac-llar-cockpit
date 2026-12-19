-- ======================================================================
-- CRM de ventas AC-LLAR · script SANDBOX 47 (= sección 33 de sql/ventas.sql)
-- SOLO SANDBOX, SQL Editor. 19/12/2026. Requiere los scripts 43 a 46.
-- ======================================================================
-- Correcciones de la prueba de Jose (19/12/2026):
--   1. Vencimientos de nuevos: solo los que siguen siendo nuestros. Fuera los que en BC tienen salida
--      (vendidos o consumidos en el ensamblado a alquiler) y los bloqueados. Columna nueva con_pedido_venta
--      (vendido con señal y pedido de venta, aún sin factura: se sigue debiendo al fabricante).
--   2. Liquidaciones especiales: «hasta» no puede ser anterior a «desde».
-- Qué toca: solo objetos ventas_ (vista y tabla de este CRM). Nada del cockpit. Repetible.

-- ---------------------------------------------------------------- 1. Vista de vencimientos
create or replace view public.ventas_vehiculo_vencimiento with (security_invoker = true) as
with par as (select public.ventas_param() p),
cap as (
  select distinct on (bastidor_norm) bastidor_norm, capital_pendiente, fin as capital_fecha
    from public.ventas_cetelem_movimiento
   where bastidor_norm is not null and capital_pendiente is not null
   order by bastidor_norm, fin desc, id desc),
base as (
  select d.no, d.marca, d.modelo, d.bastidor, d.pagado, d.fecha_pagado, d.intereses_cetelem,
         d.factura_compra_no, d.factura_compra_fecha, d.factura_compra_vencimiento as primer_vencimiento,
         fc.importe_con_iva as factura_importe,
         (d.factura_compra_fecha + make_interval(months => coalesce((par.p ->> 'pago_definitivo_meses')::int, 12)))::date as pago_definitivo,
         pr.estado as prorroga_estado, pr.fecha_solicitud as prorroga_solicitud, pr.fecha_concesion as prorroga_concesion, pr.nota as prorroga_nota,
         case when pr.estado = 'concedida'
              then (d.factura_compra_fecha + make_interval(months => coalesce((par.p ->> 'pago_definitivo_meses')::int, 12)
                                                                + coalesce(pr.meses, (par.p ->> 'prorroga_meses')::int, 4)))::date end as pago_prorrogado,
         cap.capital_pendiente as capital_cetelem, cap.capital_fecha,
         coalesce(vp.cant_pedido_venta, 0) > 0 as con_pedido_venta,
         par.p
    from public.ventas_vehiculo_datos d
    cross join par
    left join lateral (
      select f.importe_con_iva from public.ventas_bc_factura_compra f
       where f.vehiculo_bc_no = d.no and coalesce(f.factura_no, f.no) = d.factura_compra_no limit 1) fc on true
    left join public.ventas_vehiculo_prorroga pr on pr.vehiculo_bc_no = d.no
    left join cap on cap.bastidor_norm = public.ventas_norm(d.bastidor)
    left join public.ventas_producto vp on vp.no = d.no
   where lower(coalesce(d.tipo, '')) = 'nuevo'
     -- Solo los que siguen siendo nuestros: fuera los vendidos o consumidos en BC (salida) y los bloqueados
     and not coalesce(vp.con_salida, false) and not coalesce(vp.bloqueado, false))
select b.no, b.marca, b.modelo, b.bastidor, b.factura_compra_no, b.factura_compra_fecha, b.primer_vencimiento,
       b.pago_definitivo, b.prorroga_estado, b.prorroga_solicitud, b.prorroga_concesion, b.prorroga_nota, b.pago_prorrogado,
       coalesce(b.pago_prorrogado, b.pago_definitivo) as pago_vigente,
       coalesce(b.pago_prorrogado, b.pago_definitivo) - current_date as dias_pago,
       b.primer_vencimiento - current_date as dias_primer_vencimiento,
       b.pagado, b.fecha_pagado, b.intereses_cetelem,
       case when b.pagado then 0 else coalesce(b.capital_cetelem, b.factura_importe) end as capital_pendiente,
       case when b.capital_cetelem is not null then 'cetelem' when b.factura_importe is not null then 'factura' end as capital_origen,
       case
         when b.pagado then 'pagado'
         when b.factura_compra_fecha is null then 'pedido'
         when coalesce(b.pago_prorrogado, b.pago_definitivo) < current_date then 'vencido'
         when coalesce(b.pago_prorrogado, b.pago_definitivo) - current_date <= (b.p ->> 'semaforo_critico')::int then 'critico'
         when coalesce(b.pago_prorrogado, b.pago_definitivo) - current_date <= (b.p ->> 'semaforo_urgente')::int then 'urgente'
         when coalesce(b.pago_prorrogado, b.pago_definitivo) - current_date <= (b.p ->> 'semaforo_preferente')::int then 'preferente'
         when coalesce(b.pago_prorrogado, b.pago_definitivo) - current_date <= (b.p ->> 'semaforo_preventivo')::int then 'preventivo'
         when coalesce(b.intereses_cetelem, 0) > 0 or (b.primer_vencimiento is not null and b.primer_vencimiento < current_date) then 'financiado'
         else 'sin_vencer' end as semaforo
  , b.con_pedido_venta
  from base b;
revoke all on public.ventas_vehiculo_vencimiento from anon;
grant select on public.ventas_vehiculo_vencimiento to authenticated;

-- ---------------------------------------------------------------- 2. Fechas de las liquidaciones especiales
-- NOT VALID: no revisa las filas que ya hay (si hay alguna mal, quítala desde Dirección); sí las nuevas y los cambios.
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'ventas_comision_especial_fechas') then
    alter table public.ventas_comision_especial
      add constraint ventas_comision_especial_fechas check (hasta is null or hasta >= desde) not valid;
  end if;
end $$;
