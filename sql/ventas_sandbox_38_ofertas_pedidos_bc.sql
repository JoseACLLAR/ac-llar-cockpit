-- ======================================================================
-- CRM de ventas AC-LLAR · script SANDBOX 38 (= sección 23 de sql/ventas.sql)
-- 15/12/2026. Ofertas (salesQuotes) y pedidos de venta (salesOrders) ABIERTOS de BC, de Producción y Costa Blanca,
-- con la app de solo lectura de Jose. Solo los que llevan una línea de autocaravana. Los trae la Edge Function
-- ventas-bc-sync en la carga diaria de las 05:00 UTC. Son documentos vivos: cuando en BC se convierten (oferta →
-- pedido → factura) o se borran, dejan de llegar y aquí quedan con activo = false (no se borran: queda el rastro).
-- En el CRM se ven en la pestaña Ofertas de la oportunidad (los del cliente vinculado; primero los de su vehículo).
-- Qué toca: solo objetos nuevos ventas_. Nada del cockpit, de bc_* ni de BC. Repetible.
-- ======================================================================
create table if not exists public.ventas_bc_documento (
  tipo text not null,                    -- 'oferta' | 'pedido'
  empresa text not null,
  numero text not null,                  -- nº en BC
  cliente_no text,
  fecha date,                            -- fecha del documento / del pedido
  valida_hasta date,                     -- ofertas: validez
  estado_bc text,                        -- status de BC (Draft, Open, Released…)
  importe_sin_iva numeric(12,2),
  importe_con_iva numeric(12,2),
  vehiculo_bc_no text,                   -- la autocaravana de la línea
  vendedor text,
  activo boolean not null default true,  -- false = ya no está abierto en BC (convertido o borrado)
  modificado_bc timestamptz,
  visto_sync_at timestamptz,
  sincronizado_at timestamptz default now() not null,
  constraint ventas_bc_documento_pkey primary key (tipo, empresa, numero),
  constraint ventas_bc_documento_tipo_check check (tipo in ('oferta', 'pedido'))
);
create index if not exists ventas_bc_documento_cliente_idx on public.ventas_bc_documento (cliente_no);
create index if not exists ventas_bc_documento_vehiculo_idx on public.ventas_bc_documento (vehiculo_bc_no);
alter table public.ventas_bc_documento enable row level security;
revoke all on public.ventas_bc_documento from anon;
grant select on public.ventas_bc_documento to authenticated;
drop policy if exists "ventas_bc_documento leer" on public.ventas_bc_documento;
create policy "ventas_bc_documento leer" on public.ventas_bc_documento for select to authenticated
  using ((select public.mi_rol()) in ('admin','comercial') or (select public.ventas_es_gestor()));

-- Carga completa (los abiertos son pocos): inserta/actualiza lo que llega y desactiva lo que ya no está.
create or replace function public.ventas_bc_sync_documentos(p_filas jsonb)
 returns jsonb
 language plpgsql
 security definer
 set search_path to 'public'
as $$
declare n integer; nb integer; ahora timestamptz := now(); r jsonb;
begin
  if jsonb_typeof(p_filas) <> 'array' then raise exception 'Formato no válido'; end if;
  with x as (
    select trim(e ->> 'Tipo') as tipo, trim(e ->> 'Empresa') as empresa, trim(e ->> 'number') as numero,
           nullif(trim(e ->> 'customerNumber'), '') as cliente_no,
           nullif(nullif(coalesce(e ->> 'documentDate', e ->> 'orderDate'), ''), '0001-01-01')::date as fecha,
           nullif(nullif(e ->> 'validUntilDate', ''), '0001-01-01')::date as valida_hasta,
           nullif(trim(e ->> 'status'), '') as estado_bc,
           (e ->> 'totalAmountExcludingTax')::numeric as importe_sin_iva,
           (e ->> 'totalAmountIncludingTax')::numeric as importe_con_iva,
           nullif(trim(e ->> 'lineObjectNumber'), '') as vehiculo_bc_no,
           nullif(trim(e ->> 'salesperson'), '') as vendedor,
           nullif(e ->> 'lastModifiedDateTime', '')::timestamptz as modificado_bc
      from jsonb_array_elements(p_filas) e
     where coalesce(e ->> 'number', '') <> '' and e ->> 'Tipo' in ('oferta', 'pedido') and coalesce(e ->> 'Empresa', '') <> '')
  insert into public.ventas_bc_documento as d (tipo, empresa, numero, cliente_no, fecha, valida_hasta, estado_bc,
         importe_sin_iva, importe_con_iva, vehiculo_bc_no, vendedor, activo, modificado_bc, visto_sync_at, sincronizado_at)
  select distinct on (tipo, empresa, numero) tipo, empresa, numero, cliente_no, fecha, valida_hasta, estado_bc,
         importe_sin_iva, importe_con_iva, vehiculo_bc_no, vendedor, true, modificado_bc, ahora, ahora
    from x order by tipo, empresa, numero, vehiculo_bc_no
  on conflict (tipo, empresa, numero) do update set
         cliente_no = excluded.cliente_no, fecha = excluded.fecha, valida_hasta = excluded.valida_hasta,
         estado_bc = excluded.estado_bc, importe_sin_iva = excluded.importe_sin_iva, importe_con_iva = excluded.importe_con_iva,
         vehiculo_bc_no = excluded.vehiculo_bc_no, vendedor = excluded.vendedor, activo = true,
         modificado_bc = excluded.modificado_bc, visto_sync_at = ahora, sincronizado_at = ahora;
  get diagnostics n = row_count;
  update public.ventas_bc_documento set activo = false, sincronizado_at = ahora
   where activo and visto_sync_at is distinct from ahora;
  get diagnostics nb = row_count;
  r := jsonb_build_object('documentos', n, 'cerrados_en_bc', nb);
  insert into public.ventas_sync_estado as s (clave, ultimo_ok, ultimo_intento, ultimo_error, detalle)
  values ('bc_documentos', ahora, ahora, null, r)
  on conflict (clave) do update set ultimo_ok = ahora, ultimo_intento = ahora, ultimo_error = null, detalle = excluded.detalle;
  return r;
end $$;
revoke all on function public.ventas_bc_sync_documentos(jsonb) from public, anon, authenticated;
grant execute on function public.ventas_bc_sync_documentos(jsonb) to service_role;
