-- ======================================================================
-- CRM de ventas AC-LLAR · script SANDBOX 53 (= sección 39 de sql/ventas.sql)
-- SOLO SANDBOX, SQL Editor. 20/12/2026. Requiere los scripts anteriores (hasta 52).
-- ======================================================================
-- Revisión de Jose del 20/12/2026, tanda 7 (punto 12): una sola PRIORIDAD DE VENTA en Stock, en vez de los
-- subniveles 1.1–3.3, con 5 grados (decidido por Jose 20/12/2026 23:21):
--   1 Crítico     nuevos ya pagados y TODOS los de ocasión; alquiler desde el mes 30
--   2 Urgente     nuevo con la factura de compra vencida sin pagar o el pago definitivo en 60 días o menos
--                 (o ya pasado); alquiler meses 28–29
--   3 Prioritario nuevo en Cetelem o con el pago definitivo en 61–90 días; alquiler meses 22–27
--   4 Normal      nuevo con factura de compra sin vencer
--   5 Sin prisa   pedidos sin llegar (sin factura ni Cetelem), alquiler antes del mes 22, gestión de venta
-- Mes de alquiler = meses naturales desde la entrada en HQ (como el cuadro de precios).
-- Ya NO cuenta la fecha de entrada puesta a mano (regla del script 27): la columna queda sin uso.
-- Qué toca: 3 filas de parámetros y una vista nueva. Nada del cockpit. Repetible.

-- ---------------------------------------------------------------- 1. Parámetros (se cambian en Dirección)
insert into public.ventas_parametro (clave, valor, descripcion) values
  ('prioridad_alquiler_prioritario', 22, 'Prioridad de venta: mes de alquiler desde el que es «Prioritario»'),
  ('prioridad_alquiler_urgente',     28, 'Prioridad de venta: mes de alquiler desde el que es «Urgente»'),
  ('prioridad_alquiler_critico',     30, 'Prioridad de venta: mes de alquiler desde el que es «Crítico»')
on conflict (clave) do nothing;

-- ---------------------------------------------------------------- 2. Vista con el grado
create or replace view public.ventas_stock_grado with (security_invoker = true) as
with par as (select public.ventas_param() p),
sp as materialized (select * from public.ventas_stock_prioridad),
vc as materialized (select no, semaforo, dias_pago, pago_vigente from public.ventas_vehiculo_vencimiento),
x as (
  select sp.*, vc.semaforo, vc.dias_pago, vc.pago_vigente,
         lower(coalesce(sp.tipo, '')) as t2,
         case when sp.hq_fecha_entrada is not null
              then (extract(year from current_date)::int * 12 + extract(month from current_date)::int)
                 - (extract(year from sp.hq_fecha_entrada)::int * 12 + extract(month from sp.hq_fecha_entrada)::int) end as mes_alquiler,
         coalesce((par.p ->> 'prioridad_alquiler_prioritario')::int, 22) as m_pri,
         coalesce((par.p ->> 'prioridad_alquiler_urgente')::int, 28) as m_urg,
         coalesce((par.p ->> 'prioridad_alquiler_critico')::int, 30) as m_cri,
         coalesce((par.p ->> 'semaforo_urgente')::int, 60) as d_urg,
         coalesce((par.p ->> 'semaforo_preferente')::int, 90) as d_pri
    from sp
    left join vc on vc.no = sp.no
    cross join par),
g as (
  select x.*,
    case
      when t2 in ('ocasión','ocasion') then 1
      when t2 = 'nuevo' and pagado then 1
      when t2 = 'alquiler' and mes_alquiler >= m_cri then 1
      when t2 = 'nuevo' and dias_pago is not null and dias_pago <= d_urg then 2
      when t2 = 'nuevo' and factura_compra_vencimiento < current_date and not coalesce(en_cetelem, false) then 2
      when t2 = 'alquiler' and mes_alquiler >= m_urg then 2
      when t2 = 'nuevo' and (coalesce(en_cetelem, false) or (dias_pago is not null and dias_pago <= d_pri)) then 3
      when t2 = 'alquiler' and mes_alquiler >= m_pri then 3
      when t2 = 'nuevo' and factura_compra_fecha is not null then 4
      when t2 = 'nuevo' then 5
      when t2 = 'alquiler' and mes_alquiler is not null then 5
      when t2 like 'gesti%' then 5 end as grado
  from x)
select g.*,
  case grado when 1 then 'Crítico' when 2 then 'Urgente' when 3 then 'Prioritario' when 4 then 'Normal' when 5 then 'Sin prisa' end as grado_txt,
  case
    when grado is null then case when t2 = 'alquiler' then 'Alquiler sin fecha de entrada en HQ' else 'Sin datos para clasificar' end
    when t2 in ('ocasión','ocasion') then 'Ocasión: en stock desde ' || to_char(fecha_stock, 'DD/MM/YY')
    when t2 = 'nuevo' and grado = 1 then 'Nuevo pagado: dinero inmovilizado desde ' || to_char(coalesce(fecha_pagado, fecha_stock), 'DD/MM/YY')
    when t2 = 'alquiler' then 'Alquiler en el mes ' || mes_alquiler
    when t2 = 'nuevo' and dias_pago is not null and dias_pago < 0 then 'Pago definitivo al fabricante vencido hace ' || (-dias_pago) || ' días'
    when t2 = 'nuevo' and grado = 2 and dias_pago is not null and dias_pago <= d_urg then 'Pago definitivo al fabricante en ' || dias_pago || ' días'
    when t2 = 'nuevo' and grado = 2 then 'Factura de compra vencida sin pagar'
    when t2 = 'nuevo' and grado = 3 and coalesce(intereses_cetelem, 0) > 0 then 'Cetelem: ' || replace(to_char(intereses_cetelem, 'FM999G990D00'), ',', '.') || ' € de intereses'
    when t2 = 'nuevo' and grado = 3 and coalesce(en_cetelem, false) then 'En Cetelem (aún sin intereses)'
    when t2 = 'nuevo' and grado = 3 then 'Pago definitivo al fabricante en ' || dias_pago || ' días'
    when t2 = 'nuevo' and grado = 4 then 'Factura de compra sin vencer' || case when dias_pago is not null then ' · pago definitivo en ' || dias_pago || ' días' else '' end
    when t2 = 'nuevo' and grado = 5 then 'Pedido sin llegar (sin factura de compra)'
    when t2 like 'gesti%' then 'Gestión de venta (sin coste)' end as grado_motivo,
  -- Fecha para ordenar dentro del grado (la más antigua o la más cercana, primero)
  case
    when t2 = 'alquiler' then hq_fecha_entrada
    when t2 = 'nuevo' and grado = 1 then coalesce(fecha_pagado, fecha_stock)
    when t2 = 'nuevo' and grado in (2, 3, 4) then coalesce(pago_vigente, factura_compra_vencimiento, fecha_stock)
    else fecha_stock end as grado_fecha
  from g;
revoke all on public.ventas_stock_grado from anon;
grant select on public.ventas_stock_grado to authenticated;
