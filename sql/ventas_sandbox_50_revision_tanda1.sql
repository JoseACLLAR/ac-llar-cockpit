-- ======================================================================
-- CRM de ventas AC-LLAR · script SANDBOX 50 (= sección 36 de sql/ventas.sql)
-- SOLO SANDBOX, SQL Editor. 20/12/2026. Requiere los scripts anteriores (hasta 49).
-- ======================================================================
-- Revisión de Jose del 20/12/2026, tanda 1:
--   1. Una factura de venta de BC solo puede estar en UNA oportunidad (no anulada).
--   2. Alquiler: siempre pagado salvo renting (alguna factura de su bastidor «sin pago» en BC, p. ej. CB-006: FC26-0027 con Camper Ibérica).
--      El «pagado manual» deja de contar también en alquiler.
-- Qué toca: función y trigger NUEVOS sobre ventas_oportunidad (tabla de este CRM) y nueva versión de la vista
-- ventas_vehiculo_datos (mismas columnas). Nada del cockpit. Repetible.

-- ---------------------------------------------------------------- 1. Factura de venta única
create or replace function public.ventas_oportunidad_factura_unica()
 returns trigger language plpgsql security definer set search_path to 'public'
as $$
declare otra bigint;
begin
  if new.factura_bc_no is not null and not new.anulada
     and (tg_op = 'INSERT' or old.factura_bc_no is distinct from new.factura_bc_no or old.anulada) then
    select o.numero into otra from public.ventas_oportunidad o
     where o.factura_bc_no = new.factura_bc_no and o.id <> new.id and not o.anulada limit 1;
    if found then
      raise exception 'La factura % ya está en la oportunidad %', regexp_replace(new.factura_bc_no, '^.*/', ''), otra;
    end if;
  end if;
  return new;
end $$;
drop trigger if exists ventas_oportunidad_factura_unica on public.ventas_oportunidad;
create trigger ventas_oportunidad_factura_unica before insert or update on public.ventas_oportunidad
  for each row execute function public.ventas_oportunidad_factura_unica();
revoke execute on function public.ventas_oportunidad_factura_unica() from public, anon;

-- ---------------------------------------------------------------- 2. Vista de datos del vehículo: alquiler pagado salvo renting
create or replace view public.ventas_vehiculo_datos with (security_invoker = true) as
with cet as (
  select bastidor_norm,
         round(sum(intereses), 2)                                       as intereses,
         min(inicio) filter (where intereses > 0)                       as primer_interes,
         max(fin) filter (where intereses > 0)                          as ultimo_interes,
         min(inicio) filter (where motivo ilike 'abono total%')         as fecha_abono_total,
         min(fecha_financiacion)                                        as fecha_financiacion
    from public.ventas_cetelem_movimiento
   where bastidor_norm is not null
   group by bastidor_norm)
select b.no,
       coalesce(p.marca, v.marca) as marca, coalesce(p.modelo, v.modelo) as modelo, coalesce(p.tipo, v.tipo) as tipo,
       coalesce(p.carroceria, v.carroceria) as carroceria, coalesce(p.distribucion, v.distribucion) as distribucion,
       coalesce(p.motor, v.motor) as motor, coalesce(p.chasis, v.chasis) as chasis, coalesce(p.bastidor, v.bastidor) as bastidor,
       coalesce(p.matricula, v.matricula) as matricula, coalesce(p.codigo_ac, v.codigo_ac) as codigo_ac,
       p.no is not null as en_bc, p.inventario, p.precio_venta, p.primera_vez,
       v.fecha_stock as fecha_stock_manual,
       -- Alquiler: la entrada es la puesta en alquiler de HQ (Jose 11/12 y 13/12/2026)
       coalesce(v.fecha_stock,
                case when lower(coalesce(p.tipo, v.tipo, '')) = 'alquiler' then hq.fecha_entrada end,
                fc.fecha, cet.fecha_financiacion, p.primera_vez) as fecha_stock,
       -- Ocasión: siempre pagado, porque entra a cambio de una venta nuestra (Jose 13/12/2026)
       -- Nuevos (Jose 19/12/2026): pagado = abono total en Cetelem, o factura de compra liquidada en BC por BANCO
       -- (si la liquida una póliza, la deuda pasa a Cetelem: financiado). Sin «pagado manual» para los nuevos.
       -- Alquiler (Jose 20/12/2026): siempre pagado salvo RENTING (su factura original queda «sin pago» en BC hasta liquidarlo)
       lower(coalesce(p.tipo, v.tipo, '')) in ('ocasión','ocasion')
         or (lower(coalesce(p.tipo, v.tipo, '')) = 'alquiler' and rent.factura_no is null)
         or (coalesce(v.pagado_manual, false) and lower(coalesce(p.tipo, v.tipo, '')) not in ('nuevo', 'alquiler'))
         or cet.fecha_abono_total is not null
         or (fc.liquidacion_tipo = 'banco' and cet.bastidor_norm is null)
         or (fc.liquidacion_tipo = 'confirming' and fc.fecha_liquidacion <= current_date and cet.bastidor_norm is null) as pagado,
       case when lower(coalesce(p.tipo, v.tipo, '')) in ('ocasión','ocasion') then 'ocasion'
            when lower(coalesce(p.tipo, v.tipo, '')) = 'alquiler' and rent.factura_no is not null then 'renting'
            when lower(coalesce(p.tipo, v.tipo, '')) = 'alquiler' then 'alquiler'
            when cet.fecha_abono_total is not null then 'cetelem'
            when fc.liquidacion_tipo = 'banco' and cet.bastidor_norm is null then 'bc_banco'
            when fc.liquidacion_tipo = 'confirming' and fc.fecha_liquidacion <= current_date and cet.bastidor_norm is null then 'bc_confirming'
            when coalesce(v.pagado_manual, false) and lower(coalesce(p.tipo, v.tipo, '')) not in ('nuevo', 'alquiler') then 'manual' end as pagado_origen,
       coalesce(cet.fecha_abono_total,
                case when fc.liquidacion_tipo in ('banco', 'confirming') and fc.fecha_liquidacion <= current_date and cet.bastidor_norm is null then fc.fecha_liquidacion end,
                case when lower(coalesce(p.tipo, v.tipo, '')) not in ('nuevo', 'alquiler') then v.pagado_at::date end) as fecha_pagado,
       v.nota,
       coalesce(fc.factura_no, fc.no) as factura_compra_no, fc.fecha as factura_compra_fecha, fc.vencimiento as factura_compra_vencimiento,
       fc.pendiente as factura_compra_pendiente,
       cet.bastidor_norm is not null as en_cetelem, cet.fecha_financiacion, cet.primer_interes, cet.ultimo_interes,
       cet.fecha_abono_total, coalesce(cet.intereses, 0) as intereses_cetelem,
       hq.codigo as hq_codigo, hq.estatus as hq_estatus, hq.fecha_entrada as hq_fecha_entrada,
       (hq.fecha_entrada + interval '23 months')::date as alquiler_optimo,
       (hq.fecha_entrada + interval '24 months')::date as alquiler_limite,
       -- Liquidación de la factura de compra en BC (script 49)
       fc.liquidacion_tipo as factura_compra_liquidacion, fc.fecha_liquidacion as factura_compra_fecha_liquidacion,
       fc.liquidacion_banco as factura_compra_banco_liquidacion
  from (select no from public.ventas_producto union select vehiculo_bc_no from public.ventas_vehiculo) b
  left join public.ventas_producto p on p.no = b.no
  left join public.ventas_vehiculo v on v.vehiculo_bc_no = b.no
  left join lateral (
    select f.* from public.ventas_bc_factura_compra f
     where f.vehiculo_bc_no = b.no
        -- Por bastidor solo si NO es nuevo (alquiler: la factura es de la ACT original). Un nuevo solo tiene la suya:
        -- en BC hay bastidores repetidos entre unidades (Jose 20/12/2026: ACT27RTKR267TL02 cogía la factura de otra).
        or (lower(coalesce(p.tipo, v.tipo, '')) <> 'nuevo' and coalesce(p.bastidor, v.bastidor) is not null
            and public.ventas_norm(f.bastidor) = public.ventas_norm(coalesce(p.bastidor, v.bastidor)))
     order by (f.vehiculo_bc_no = b.no) desc, (f.liquidacion_tipo is not distinct from 'abonada'), f.interempresa, f.fecha desc nulls last limit 1) fc on true   -- la suya, no anulada; luego la del fabricante
  left join cet on cet.bastidor_norm = public.ventas_norm(coalesce(p.bastidor, v.bastidor))
  -- Renting (Jose 20/12/2026): alguna factura de compra de su bastidor sigue «sin pago» en BC (p. ej. CB-006: FC26-0026
  -- pagada por banco y FC26-0027, el renting con Camper Ibérica, sin pagar hasta liquidarlo)
  left join lateral (
    select coalesce(f.factura_no, f.no) as factura_no from public.ventas_bc_factura_compra f
     where lower(coalesce(p.tipo, v.tipo, '')) = 'alquiler' and f.liquidacion_tipo = 'sin_pago'
       and coalesce(p.bastidor, v.bastidor) is not null
       and public.ventas_norm(f.bastidor) = public.ventas_norm(coalesce(p.bastidor, v.bastidor))
     limit 1) rent on true
  left join lateral (
    select h.* from public.ventas_hq_vehiculo h
     where (coalesce(p.codigo_ac, v.codigo_ac) is not null and h.codigo = coalesce(p.codigo_ac, v.codigo_ac))
        or (coalesce(p.bastidor, v.bastidor) is not null
            and public.ventas_norm(h.bastidor) = public.ventas_norm(coalesce(p.bastidor, v.bastidor)))
        or (coalesce(p.matricula, v.matricula) is not null
            and public.ventas_norm(h.matricula) = public.ventas_norm(coalesce(p.matricula, v.matricula)))
     limit 1) hq on true;

-- Comprobación: facturas que ya están en más de una oportunidad (corregir a mano antes de tocarlas)
-- select factura_bc_no, array_agg(numero) from public.ventas_oportunidad
--  where factura_bc_no is not null and not anulada group by 1 having count(*) > 1;
-- Alquileres en renting:
-- select no, pagado, pagado_origen, factura_compra_no from public.ventas_vehiculo_datos where pagado_origen = 'renting';
