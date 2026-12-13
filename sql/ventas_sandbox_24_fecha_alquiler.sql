-- ======================================================================
-- CRM de ventas AC-LLAR · sql/ventas_sandbox_24_fecha_alquiler.sql
-- SOLO SANDBOX, SQL Editor. Ejecutar DESPUÉS del script 23. Repetible.
-- Qué arregla (Jose 13/12/2026):
--   1. En los de alquiler, la «entrada en stock» es la fecha de entrada en HQ (puesta en alquiler), no el día de la
--      carga. Si alguien la ha puesto a mano, manda la manual.
--   2. ventas_fecha entiende más formatos al pegar desde Excel (14/03/25, 14-03-2025, número de serie de Excel).
-- Qué toca: solo nuestra vista ventas_vehiculo_datos (mismas columnas) y nuestra función ventas_fecha.
-- ======================================================================

-- Fecha «2025-03-14», «2025-03-14 00:00:00», «14/03/2025», «14/03/25», «14-03-2025» o número de serie de Excel (45730)
create or replace function public.ventas_fecha(p text)
 returns date
 language plpgsql
 immutable
 set search_path to 'public'
as $$
declare t text := trim(coalesce(p, '')); d text;
begin
  if t = '' then return null; end if;
  if t ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}' then return left(t, 10)::date; end if;
  d := split_part(t, ' ', 1);
  if d ~ '^[0-9]{1,2}[/.-][0-9]{1,2}[/.-][0-9]{4}$' then return to_date(translate(d, '.-', '//'), 'DD/MM/YYYY'); end if;
  if d ~ '^[0-9]{1,2}[/.-][0-9]{1,2}[/.-][0-9]{2}$' then return to_date(translate(d, '.-', '//'), 'DD/MM/YY'); end if;
  if t ~ '^[0-9]{5}([.,][0-9]+)?$' then return date '1899-12-30' + split_part(replace(t, ',', '.'), '.', 1)::int; end if;
  return null;
exception when others then return null;
end $$;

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
       lower(coalesce(p.tipo, v.tipo, '')) in ('ocasión','ocasion')
         or coalesce(v.pagado_manual, false) or cet.fecha_abono_total is not null as pagado,
       case when lower(coalesce(p.tipo, v.tipo, '')) in ('ocasión','ocasion') then 'ocasion'
            when coalesce(v.pagado_manual, false) then 'manual'
            when cet.fecha_abono_total is not null then 'cetelem' end as pagado_origen,
       coalesce(cet.fecha_abono_total, v.pagado_at::date) as fecha_pagado,
       v.nota,
       fc.no as factura_compra_no, fc.fecha as factura_compra_fecha, fc.vencimiento as factura_compra_vencimiento,
       fc.pendiente as factura_compra_pendiente,
       cet.bastidor_norm is not null as en_cetelem, cet.fecha_financiacion, cet.primer_interes, cet.ultimo_interes,
       cet.fecha_abono_total, coalesce(cet.intereses, 0) as intereses_cetelem,
       hq.codigo as hq_codigo, hq.estatus as hq_estatus, hq.fecha_entrada as hq_fecha_entrada,
       (hq.fecha_entrada + interval '23 months')::date as alquiler_optimo,
       (hq.fecha_entrada + interval '24 months')::date as alquiler_limite
  from (select no from public.ventas_producto union select vehiculo_bc_no from public.ventas_vehiculo) b
  left join public.ventas_producto p on p.no = b.no
  left join public.ventas_vehiculo v on v.vehiculo_bc_no = b.no
  left join lateral (
    select f.* from public.ventas_bc_factura_compra f
     where f.vehiculo_bc_no = b.no
        or (coalesce(p.bastidor, v.bastidor) is not null
            and public.ventas_norm(f.bastidor) = public.ventas_norm(coalesce(p.bastidor, v.bastidor)))
     order by f.fecha desc nulls last limit 1) fc on true
  left join cet on cet.bastidor_norm = public.ventas_norm(coalesce(p.bastidor, v.bastidor))
  left join lateral (
    select h.* from public.ventas_hq_vehiculo h
     where (coalesce(p.codigo_ac, v.codigo_ac) is not null and h.codigo = coalesce(p.codigo_ac, v.codigo_ac))
        or (coalesce(p.bastidor, v.bastidor) is not null
            and public.ventas_norm(h.bastidor) = public.ventas_norm(coalesce(p.bastidor, v.bastidor)))
        or (coalesce(p.matricula, v.matricula) is not null
            and public.ventas_norm(h.matricula) = public.ventas_norm(coalesce(p.matricula, v.matricula)))
     limit 1) hq on true;
