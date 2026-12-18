-- ======================================================================
-- CRM de ventas AC-LLAR · script SANDBOX 43 (= sección 27 de sql/ventas.sql)
-- SOLO SANDBOX, SQL Editor. 18/12/2026.
-- ======================================================================
-- Precios de alquiler: IEDMT que paga Liberty y casilla «el comprador no paga IEDMT» (Jose 18/12/2026).
-- · ventas_vehiculo_compra_origen: factura de compra ORIGINAL de cada vehículo (la del fabricante de la ACT de la que
--   sale un AC/CB al ensamblar), cruzada por bastidor. Su importe sin IVA × 11,2 % es uno de los dos topes del IEDMT.
-- · ventas_oportunidad: iedmt_no_paga (casilla), iedmt_liberty (IEDMT que pagaría Liberty con el precio elegido) e
--   iedmt_mes (mes del cuadro de ese precio). Para el margen; el IEDMT definitivo se fija al facturar
--   (si para entonces han pasado 2 años desde la 1.ª matriculación, es 0).
-- Qué toca: añade 3 columnas a ventas_oportunidad (tabla nuestra) y crea una vista nueva. Nada del cockpit. Repetible.
alter table public.ventas_oportunidad add column if not exists iedmt_no_paga boolean;
alter table public.ventas_oportunidad add column if not exists iedmt_liberty numeric(12,2);
alter table public.ventas_oportunidad add column if not exists iedmt_mes date;

create or replace view public.ventas_vehiculo_compra_origen with (security_invoker = true) as
select distinct on (p.no)
       p.no, f.empresa, coalesce(f.factura_no, f.no) as factura_no, f.fecha, f.importe_sin_iva,
       f.vehiculo_bc_no as producto_factura          -- la ACT original (o el propio vehículo si se compró ya así)
  from public.ventas_bc_producto p
  join public.ventas_bc_factura_compra f
    on f.vehiculo_bc_no = p.no
    or (p.bastidor is not null and public.ventas_norm(f.bastidor) = public.ventas_norm(p.bastidor))
 order by p.no, f.interempresa, f.fecha asc nulls last;   -- la del fabricante y la más antigua: la compra original
revoke all on public.ventas_vehiculo_compra_origen from anon;
grant select on public.ventas_vehiculo_compra_origen to authenticated;

-- Comprobación (debe salir el importe de la factura original de los AC; si sale vacío, esa factura es anterior a 2024
-- y hay que cargar compras más antiguas con la función: {"compras_desde":"2022-01-01"}):
-- select p.no, p.bastidor, c.factura_no, c.fecha, c.importe_sin_iva, c.producto_factura
--   from ventas_bc_producto p left join ventas_vehiculo_compra_origen c on c.no = p.no
--  where p.no in ('AC-281','AC-276');
