-- ======================================================================
-- CRM de ventas AC-LLAR · sql/ventas_sandbox_32_sync_compras_bc.sql
-- SANDBOX, SQL Editor. Ejecutar DESPUÉS del script 31. Repetible. Igual que la sección 19 de sql/ventas.sql.
-- Qué hace (Jose 14/12/2026): las facturas de compra de las autocaravanas llegan de BC (Producción y Costa Blanca)
--   con la Edge Function ventas-bc-sync, para que las nuevas tengan fecha de compra, vencimiento y nivel en el Stock.
--   1. Columnas nuevas en ventas_bc_factura_compra: empresa, nº de factura tal cual y «interempresa» (compra de una
--      empresa del grupo a la otra). Cada fila es UNA línea de vehículo de una factura: «no» = empresa/factura/producto,
--      porque los números de factura se pueden repetir entre empresas y una factura puede llevar varios vehículos.
--   2. ventas_vehiculo_datos: muestra el nº de factura tal cual y, si un vehículo tiene varias facturas de compra, usa
--      primero la del fabricante (no la interna entre empresas). Mismas columnas.
--   3. Función ventas_bc_sync_compras(jsonb): la llama SOLO la Edge Function (service_role). Inserta o actualiza; no borra.
-- Qué toca: solo objetos ventas_. Nada del cockpit, de bc_* ni de BC.
-- ======================================================================

-- 1. COLUMNAS NUEVAS
alter table public.ventas_bc_factura_compra add column if not exists empresa text;
alter table public.ventas_bc_factura_compra add column if not exists factura_no text;          -- nº de factura de compra en BC
alter table public.ventas_bc_factura_compra add column if not exists interempresa boolean default false not null;

-- 2. DATOS DE CADA VEHÍCULO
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
       coalesce(fc.factura_no, fc.no) as factura_compra_no, fc.fecha as factura_compra_fecha, fc.vencimiento as factura_compra_vencimiento,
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
     order by f.interempresa, f.fecha desc nulls last limit 1) fc on true   -- primero la del fabricante, no la interna entre empresas
  left join cet on cet.bastidor_norm = public.ventas_norm(coalesce(p.bastidor, v.bastidor))
  left join lateral (
    select h.* from public.ventas_hq_vehiculo h
     where (coalesce(p.codigo_ac, v.codigo_ac) is not null and h.codigo = coalesce(p.codigo_ac, v.codigo_ac))
        or (coalesce(p.bastidor, v.bastidor) is not null
            and public.ventas_norm(h.bastidor) = public.ventas_norm(coalesce(p.bastidor, v.bastidor)))
        or (coalesce(p.matricula, v.matricula) is not null
            and public.ventas_norm(h.matricula) = public.ventas_norm(coalesce(p.matricula, v.matricula)))
     limit 1) hq on true;

-- 3. CARGA DESDE LA EDGE FUNCTION. p_filas: una fila por línea de autocaravana de una factura de compra registrada:
-- Empresa, number, postingDate, dueDate, vendorInvoiceNumber, vendorNumber, vendorName, Interempresa,
-- lineObjectNumber, amountExcludingTax, amountIncludingTax (de la línea del vehículo).
create or replace function public.ventas_bc_sync_compras(p_filas jsonb)
 returns jsonb
 language plpgsql
 security definer
 set search_path to 'public'
as $$
declare n integer;
begin
  if jsonb_typeof(p_filas) <> 'array' then raise exception 'Formato incorrecto'; end if;
  with x as (
    select e ->> 'Empresa' as empresa, e ->> 'number' as factura_no, e ->> 'lineObjectNumber' as vehiculo_bc_no,
           nullif(trim(e ->> 'vendorNumber'), '') as proveedor_no, nullif(trim(e ->> 'vendorName'), '') as proveedor_nombre,
           nullif(trim(e ->> 'vendorInvoiceNumber'), '') as documento_externo,
           nullif(nullif(e ->> 'postingDate', ''), '0001-01-01')::date as fecha,
           nullif(nullif(e ->> 'dueDate', ''), '0001-01-01')::date as vencimiento,
           (e ->> 'amountExcludingTax')::numeric as importe_sin_iva,
           (e ->> 'amountIncludingTax')::numeric as importe_con_iva,
           coalesce((e ->> 'Interempresa')::boolean, false) as interempresa
      from jsonb_array_elements(p_filas) e
     where coalesce(e ->> 'number', '') <> '' and coalesce(e ->> 'lineObjectNumber', '') <> '')
  insert into public.ventas_bc_factura_compra as f (no, empresa, factura_no, proveedor_no, proveedor_nombre, documento_externo,
         fecha, vencimiento, importe_sin_iva, importe_con_iva, pendiente, vehiculo_bc_no, bastidor, interempresa, sincronizado_at)
  select distinct on (x.empresa, x.factura_no, x.vehiculo_bc_no)
         x.empresa || '/' || x.factura_no || '/' || x.vehiculo_bc_no, x.empresa, x.factura_no, x.proveedor_no,
         x.proveedor_nombre, x.documento_externo, x.fecha, x.vencimiento, x.importe_sin_iva, x.importe_con_iva, null,
         x.vehiculo_bc_no, p.bastidor, x.interempresa, now()
    from x left join public.ventas_bc_producto p on p.no = x.vehiculo_bc_no
  on conflict (no) do update set
         proveedor_no = excluded.proveedor_no, proveedor_nombre = excluded.proveedor_nombre,
         documento_externo = excluded.documento_externo, fecha = excluded.fecha, vencimiento = excluded.vencimiento,
         importe_sin_iva = excluded.importe_sin_iva, importe_con_iva = excluded.importe_con_iva,
         bastidor = excluded.bastidor, interempresa = excluded.interempresa, sincronizado_at = now();
  get diagnostics n = row_count;
  insert into public.ventas_sync_estado as s (clave, ultimo_ok, ultimo_intento, ultimo_error, detalle)
  values ('bc_compras', now(), now(), null, jsonb_build_object('lineas_vehiculo', n))
  on conflict (clave) do update set ultimo_ok = now(), ultimo_intento = now(), ultimo_error = null, detalle = excluded.detalle;
  return jsonb_build_object('lineas_vehiculo', n);
end $$;
revoke all on function public.ventas_bc_sync_compras(jsonb) from public, anon, authenticated;
grant execute on function public.ventas_bc_sync_compras(jsonb) to service_role;
