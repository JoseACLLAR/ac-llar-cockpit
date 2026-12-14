-- ======================================================================
-- CRM de ventas AC-LLAR · script SANDBOX 39 (se añade a la sección 23 de sql/ventas.sql)
-- 15/12/2026. Jose decidió: muchas ofertas de BC se hacen a «Clientes varios». Para enlazarlas con su oportunidad,
-- el comercial escribe el nº de oportunidad del CRM en el campo «Nº documento externo» de la oferta (o del pedido)
-- en BC, por ejemplo 123, #123 o CRM 123. La sincronización lo lee y la enlaza sola; las que no lo lleven se siguen
-- viendo por su autocaravana.
-- Qué toca: dos columnas nuevas en nuestra tabla ventas_bc_documento y se rehace nuestra función de carga.
-- Repetible. No cambia datos (se rellenan en la próxima carga).
-- ======================================================================
alter table public.ventas_bc_documento add column if not exists referencia text;            -- «Nº documento externo» de BC
alter table public.ventas_bc_documento add column if not exists oportunidad_numero bigint;  -- nº de oportunidad del CRM leído de la referencia
create index if not exists ventas_bc_documento_oportunidad_idx on public.ventas_bc_documento (oportunidad_numero);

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
           nullif(e ->> 'lastModifiedDateTime', '')::timestamptz as modificado_bc,
           nullif(trim(e ->> 'externalDocumentNumber'), '') as referencia
      from jsonb_array_elements(p_filas) e
     where coalesce(e ->> 'number', '') <> '' and e ->> 'Tipo' in ('oferta', 'pedido') and coalesce(e ->> 'Empresa', '') <> '')
  insert into public.ventas_bc_documento as d (tipo, empresa, numero, cliente_no, fecha, valida_hasta, estado_bc,
         importe_sin_iva, importe_con_iva, vehiculo_bc_no, vendedor, activo, modificado_bc, visto_sync_at, sincronizado_at,
         referencia, oportunidad_numero)
  select distinct on (x.tipo, x.empresa, x.numero) x.tipo, x.empresa, x.numero, x.cliente_no, x.fecha, x.valida_hasta, x.estado_bc,
         x.importe_sin_iva, x.importe_con_iva, x.vehiculo_bc_no, x.vendedor, true, x.modificado_bc, ahora, ahora,
         x.referencia, o.numero
    from x
    left join public.ventas_oportunidad o
      on o.numero = nullif(substring(x.referencia from '(?i)^\s*(?:CRM|OP|OPORTUNIDAD)?[\s#:.-]*(\d{1,9})\s*$'), '')::bigint
   order by x.tipo, x.empresa, x.numero, x.vehiculo_bc_no
  on conflict (tipo, empresa, numero) do update set
         cliente_no = excluded.cliente_no, fecha = excluded.fecha, valida_hasta = excluded.valida_hasta,
         estado_bc = excluded.estado_bc, importe_sin_iva = excluded.importe_sin_iva, importe_con_iva = excluded.importe_con_iva,
         vehiculo_bc_no = excluded.vehiculo_bc_no, vendedor = excluded.vendedor, activo = true,
         modificado_bc = excluded.modificado_bc, visto_sync_at = ahora, sincronizado_at = ahora,
         referencia = excluded.referencia, oportunidad_numero = excluded.oportunidad_numero;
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
