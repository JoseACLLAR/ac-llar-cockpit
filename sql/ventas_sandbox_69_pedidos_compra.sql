-- ======================================================================
-- CRM de ventas AC-LLAR · script SANDBOX 69 (= sección 55 de sql/ventas.sql)
-- SOLO SANDBOX, SQL Editor. 24/12/2026. Requiere los scripts anteriores (hasta 68).
-- ======================================================================
-- ---------------------------------------------------------------- Pedidos de compra abiertos de las autocaravanas
-- (Jose 23-24/12/2026). En la prioridad «Sin prisa» (nuevos pedidos sin llegar), la fecha clave es la fecha prometida
-- por el proveedor, que está en el pedido de compra de BC, y los días son los que faltan (negativos si ya pasó). Si
-- no la hay, la fecha de creación del vehículo, como antes. La Edge Function ventas-bc-sync lee en la carga diaria
-- (solo GET, API v2.0 purchaseOrders) las líneas de autocaravana de los pedidos de compra abiertos y las pasa aquí.
-- BC da en la línea la «Fecha recepción esperada» (expectedReceiptDate), que BC calcula a partir de la prometida.
-- Documentos vivos: lo que deja de llegar (recibido, facturado o borrado en BC) queda con activo = false (no se borra).
-- Qué toca: solo objetos nuevos ventas_. Nada del cockpit, de bc_* ni de BC. Repetible.
create table if not exists public.ventas_bc_pedido_compra (
  empresa text not null,
  numero text not null,                  -- nº del pedido de compra en BC
  vehiculo_bc_no text not null,          -- la autocaravana de la línea
  proveedor text,
  fecha_pedido date,
  fecha_prometida date,                  -- fecha de recepción esperada de la línea (o la solicitada de la cabecera)
  pendiente numeric(12,2),               -- cantidad aún sin recibir
  activo boolean not null default true,  -- false = ya no está abierto en BC
  visto_sync_at timestamptz,
  sincronizado_at timestamptz default now() not null,
  constraint ventas_bc_pedido_compra_pkey primary key (empresa, numero, vehiculo_bc_no)
);
create index if not exists ventas_bc_pedido_compra_vehiculo_idx on public.ventas_bc_pedido_compra (vehiculo_bc_no);
alter table public.ventas_bc_pedido_compra enable row level security;
revoke all on public.ventas_bc_pedido_compra from anon;
grant select on public.ventas_bc_pedido_compra to authenticated;
drop policy if exists "ventas_bc_pedido_compra leer" on public.ventas_bc_pedido_compra;
create policy "ventas_bc_pedido_compra leer" on public.ventas_bc_pedido_compra for select to authenticated
  using ((select public.mi_rol()) in ('admin','comercial') or (select public.ventas_es_gestor()));

-- Carga completa (los abiertos son pocos): inserta/actualiza lo que llega y desactiva lo que ya no está.
create or replace function public.ventas_bc_sync_pedidos_compra(p_filas jsonb)
 returns jsonb language plpgsql security definer set search_path to 'public'
as $$
declare n integer; nb integer; ahora timestamptz := now(); r jsonb;
begin
  if jsonb_typeof(p_filas) <> 'array' then raise exception 'Formato no válido'; end if;
  with x as (
    select trim(e ->> 'Empresa') as empresa, trim(e ->> 'number') as numero, trim(e ->> 'lineObjectNumber') as vehiculo_bc_no,
           nullif(trim(e ->> 'vendorName'), '') as proveedor,
           nullif(nullif(e ->> 'orderDate', ''), '0001-01-01')::date as fecha_pedido,
           nullif(nullif(e ->> 'fechaPrometida', ''), '0001-01-01')::date as fecha_prometida,
           nullif(e ->> 'pendiente', '')::numeric as pendiente
      from jsonb_array_elements(p_filas) e
     where coalesce(e ->> 'number', '') <> '' and coalesce(e ->> 'Empresa', '') <> '' and coalesce(e ->> 'lineObjectNumber', '') <> '')
  insert into public.ventas_bc_pedido_compra as d (empresa, numero, vehiculo_bc_no, proveedor, fecha_pedido, fecha_prometida, pendiente,
         activo, visto_sync_at, sincronizado_at)
  select distinct on (empresa, numero, vehiculo_bc_no) empresa, numero, vehiculo_bc_no, proveedor, fecha_pedido, fecha_prometida, pendiente,
         true, ahora, ahora
    from x order by empresa, numero, vehiculo_bc_no, fecha_prometida nulls last
  on conflict (empresa, numero, vehiculo_bc_no) do update set
         proveedor = excluded.proveedor, fecha_pedido = excluded.fecha_pedido, fecha_prometida = excluded.fecha_prometida,
         pendiente = excluded.pendiente, activo = true, visto_sync_at = ahora, sincronizado_at = ahora;
  get diagnostics n = row_count;
  update public.ventas_bc_pedido_compra set activo = false, sincronizado_at = ahora
   where activo and visto_sync_at is distinct from ahora;
  get diagnostics nb = row_count;
  r := jsonb_build_object('lineas', n, 'cerradas_en_bc', nb);
  insert into public.ventas_sync_estado as s (clave, ultimo_ok, ultimo_intento, ultimo_error, detalle)
  values ('bc_pedidos_compra', ahora, ahora, null, r)
  on conflict (clave) do update set ultimo_ok = ahora, ultimo_intento = ahora, ultimo_error = null, detalle = excluded.detalle;
  return r;
end $$;
revoke all on function public.ventas_bc_sync_pedidos_compra(jsonb) from public, anon, authenticated;
grant execute on function public.ventas_bc_sync_pedidos_compra(jsonb) to service_role;
