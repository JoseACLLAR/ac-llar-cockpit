-- ======================================================================
-- CRM de ventas AC-LLAR · script SANDBOX 37 (= sección 22 de sql/ventas.sql)
-- 15/12/2026. Facturas de venta registradas de BC (Producción y Costa Blanca) con la app de solo lectura de Jose,
-- para que la fase Facturada se cierre con la factura real. Las trae la Edge Function ventas-bc-sync en la carga
-- diaria de las 05:00 UTC (con los vehículos y las compras). Solo las facturas que llevan una línea de autocaravana.
--   1. ventas_bc_factura (ya existía, nuestra): columnas nuevas empresa, factura_no (nº tal cual), pedido_no, vendedor.
--      «no» = empresa/nº de factura, porque los números se pueden repetir entre empresas. No se guarda el nombre del
--      cliente (está en la copia de clientes); solo su nº.
--   2. ventas_bc_sync_ventas(jsonb): la llama SOLO la Edge Function (service_role). Inserta o actualiza; no borra.
-- Qué toca: solo objetos ventas_. Nada del cockpit, de bc_* ni de BC. Repetible.
-- ======================================================================
alter table public.ventas_bc_factura add column if not exists empresa text;
alter table public.ventas_bc_factura add column if not exists factura_no text;   -- nº de factura de venta en BC
alter table public.ventas_bc_factura add column if not exists pedido_no text;    -- pedido de venta de origen
alter table public.ventas_bc_factura add column if not exists vendedor text;     -- código de vendedor de BC
create index if not exists ventas_bc_factura_vehiculo_idx on public.ventas_bc_factura (vehiculo_bc_no);

create or replace function public.ventas_bc_sync_ventas(p_filas jsonb)
 returns jsonb
 language plpgsql
 security definer
 set search_path to 'public'
as $$
declare n integer;
begin
  with x as (
    select trim(e ->> 'Empresa') as empresa,
           trim(e ->> 'number') as factura_no,
           nullif(trim(e ->> 'customerNumber'), '') as cliente_no,
           nullif(nullif(e ->> 'postingDate', ''), '0001-01-01')::date as fecha,
           nullif(nullif(e ->> 'dueDate', ''), '0001-01-01')::date as vencimiento,
           (e ->> 'totalAmountExcludingTax')::numeric as importe_sin_iva,
           (e ->> 'totalAmountIncludingTax')::numeric as importe_con_iva,
           (e ->> 'remainingAmount')::numeric as pendiente,
           nullif(trim(e ->> 'lineObjectNumber'), '') as vehiculo_bc_no,
           nullif(trim(e ->> 'orderNumber'), '') as pedido_no,
           nullif(trim(e ->> 'salesperson'), '') as vendedor
      from jsonb_array_elements(p_filas) e
     where coalesce(e ->> 'number', '') <> '' and coalesce(e ->> 'Empresa', '') <> '')
  insert into public.ventas_bc_factura as f (no, empresa, factura_no, cliente_no, cliente_nombre, fecha, vencimiento,
         importe_sin_iva, importe_con_iva, pendiente, vehiculo_bc_no, pedido_no, vendedor, sincronizado_at)
  select distinct on (x.empresa, x.factura_no)
         x.empresa || '/' || x.factura_no, x.empresa, x.factura_no, x.cliente_no, null, x.fecha, x.vencimiento,
         x.importe_sin_iva, x.importe_con_iva, x.pendiente, x.vehiculo_bc_no, x.pedido_no, x.vendedor, now()
    from x
   order by x.empresa, x.factura_no, x.vehiculo_bc_no
  on conflict (no) do update set
         cliente_no = excluded.cliente_no, fecha = excluded.fecha, vencimiento = excluded.vencimiento,
         importe_sin_iva = excluded.importe_sin_iva, importe_con_iva = excluded.importe_con_iva,
         pendiente = excluded.pendiente, vehiculo_bc_no = excluded.vehiculo_bc_no, pedido_no = excluded.pedido_no,
         vendedor = excluded.vendedor, sincronizado_at = now();
  get diagnostics n = row_count;
  insert into public.ventas_sync_estado as s (clave, ultimo_ok, ultimo_intento, ultimo_error, detalle)
  values ('bc_ventas', now(), now(), null, jsonb_build_object('facturas', n))
  on conflict (clave) do update set ultimo_ok = now(), ultimo_intento = now(), ultimo_error = null, detalle = excluded.detalle;
  return jsonb_build_object('facturas', n);
end $$;
revoke all on function public.ventas_bc_sync_ventas(jsonb) from public, anon, authenticated;
grant execute on function public.ventas_bc_sync_ventas(jsonb) to service_role;
