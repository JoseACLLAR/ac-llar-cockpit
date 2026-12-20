-- ======================================================================
-- CRM de ventas AC-LLAR · script SANDBOX 49 (= sección 35 de sql/ventas.sql)
-- SOLO SANDBOX, SQL Editor. 20/12/2026. Requiere los scripts anteriores (hasta 48).
-- ======================================================================
-- «Pagado» automático de los NUEVOS desde BC (Jose 19-20/12/2026). Sustituye al «pagado manual» en los nuevos.
--   La carga diaria lee de BC (solo GET) los movimientos de proveedor de cada factura de compra de autocaravana:
--   si está abierta, cuánto queda; si está liquidada, con qué pagos y desde qué banco / cuenta contable.
--   · Liquidada por BANCO (p. ej. B060, cuenta 572…)          → pagado, con la fecha del pago.
--   · Liquidada por PÓLIZA (cuenta 520… «Deuda Pólizas», B140) → financiado: la deuda pasa a Cetelem y solo queda
--     pagado con el abono total del extracto de Cetelem (aunque el extracto aún no esté cargado).
--   · Liquidada con CONFIRMING (cuenta 5200006)                  → pagado cuando vence el confirming («VTO.» del asiento).
--   · Mezcla de los dos → «mixta»: cuenta como póliza (no pagado) hasta el abono total.
--   El «pagado manual» deja de contar para los nuevos (sigue para gestión de venta y altas manuales).
-- Qué toca: columnas nuevas en ventas_bc_factura_compra (tabla de este CRM), función nueva de carga (solo service_role),
-- nueva versión de la vista ventas_vehiculo_datos (mismas columnas + 3 al final) y de ventas_vehiculo_revisar
-- (mismas columnas; añade los bastidores repetidos). Nada del cockpit. Repetible.

-- ---------------------------------------------------------------- 1. Columnas de la liquidación
alter table public.ventas_bc_factura_compra add column if not exists liquidacion_tipo text;      -- abierta | banco | poliza | confirming | mixta | abonada | sin_pago
alter table public.ventas_bc_factura_compra add column if not exists fecha_liquidacion date;
alter table public.ventas_bc_factura_compra add column if not exists liquidacion_banco text;     -- banco(s) del pago, p. ej. B060
alter table public.ventas_bc_factura_compra add column if not exists liquidacion_detalle jsonb;  -- pagos: documento, fecha, importe, banco, cuenta
alter table public.ventas_bc_factura_compra add column if not exists liquidacion_leida_at timestamptz;

-- ---------------------------------------------------------------- 2. Carga desde la Edge Function (solo service_role)
-- p_filas: [{empresa, factura_no, abierta, pendiente, pagos: [{documento, fecha, importe, banco, cuenta}]}]
create or replace function public.ventas_bc_sync_liquidaciones(p_filas jsonb)
 returns jsonb language plpgsql security definer set search_path to 'public'
as $$
declare e jsonb; tipo text; n_banco int := 0; n_poliza int := 0; n_abierta int := 0; n_mixta int := 0; n_sin int := 0; n_abonada int := 0; n int;
        pol int; ban int; conf int; n_conf int := 0;
begin
  for e in select * from jsonb_array_elements(coalesce(p_filas, '[]'::jsonb)) loop
    if coalesce((e ->> 'abierta')::boolean, true) then
      tipo := 'abierta';
    else
      -- Póliza = banco de las pólizas Cetelem (B140 Benimar, B150 Trigano; Jose 20/12/2026) o cuenta contable 520…
      -- («Deuda Pólizas Crédito Dispuesto»), por si se abre otra póliza
      -- Confirming = cuenta 5200006 (Jose 20/12/2026): pagado al vencimiento del confirming.
      -- Póliza = bancos de las pólizas Cetelem o cualquier otra cuenta 520…. Banco = pago con banco identificado que no es
      -- póliza. Un pago sin banco identificado no cuenta como banco.
      select count(*) filter (where coalesce(x ->> 'cuenta', '') <> '5200006'
                                and (coalesce(x ->> 'cuenta', '') like '520%' or coalesce(x ->> 'banco', '') in ('B140', 'B150'))),
             count(*) filter (where nullif(x ->> 'banco', '') is not null and coalesce(x ->> 'cuenta', '') not like '520%'
                                and coalesce(x ->> 'banco', '') not in ('B140', 'B150')),
             count(*) filter (where coalesce(x ->> 'cuenta', '') = '5200006')
        into pol, ban, conf from jsonb_array_elements(coalesce(e -> 'pagos', '[]'::jsonb)) x;
      -- Cerrada solo con abonos = factura anulada (abonada); cerrada sin pago identificado = sin_pago. Ninguna es pagada.
      tipo := case when pol > 0 and (ban > 0 or conf > 0) then 'mixta' when pol > 0 then 'poliza'
                   when conf > 0 then 'confirming' when ban > 0 then 'banco'
                   when jsonb_array_length(coalesce(e -> 'abonos', '[]'::jsonb)) > 0 and jsonb_array_length(coalesce(e -> 'pagos', '[]'::jsonb)) = 0 then 'abonada'
                   else 'sin_pago' end;
    end if;
    update public.ventas_bc_factura_compra f
       set liquidacion_tipo = tipo,
           pendiente = case when tipo = 'abierta' then nullif(e ->> 'pendiente', '')::numeric else 0 end,
           -- Confirming: la fecha que cuenta es la de su vencimiento (si no viene, la del pago)
           fecha_liquidacion = case when tipo = 'abierta' then null
                                    else (select max(coalesce(case when tipo = 'confirming' then nullif(x ->> 'vto', '')::date end, (x ->> 'fecha')::date))
                                            from jsonb_array_elements(coalesce(e -> 'pagos', '[]'::jsonb)) x) end,
           liquidacion_banco = case when tipo = 'abierta' then null
                                    else (select string_agg(distinct x ->> 'banco', ', ') from jsonb_array_elements(coalesce(e -> 'pagos', '[]'::jsonb)) x) end,
           liquidacion_detalle = case when tipo = 'abierta' then null else jsonb_build_object('pagos', e -> 'pagos', 'abonos', e -> 'abonos') end,
           liquidacion_leida_at = now()
     where f.empresa = e ->> 'empresa' and f.factura_no = e ->> 'factura_no';
    get diagnostics n = row_count;
    if n > 0 then
      if tipo = 'abierta' then n_abierta := n_abierta + 1; elsif tipo = 'banco' then n_banco := n_banco + 1;
      elsif tipo = 'poliza' then n_poliza := n_poliza + 1; elsif tipo = 'mixta' then n_mixta := n_mixta + 1;
      elsif tipo = 'abonada' then n_abonada := n_abonada + 1; elsif tipo = 'confirming' then n_conf := n_conf + 1;
      else n_sin := n_sin + 1; end if;
    end if;
  end loop;
  return jsonb_build_object('abiertas', n_abierta, 'banco', n_banco, 'poliza', n_poliza, 'mixta', n_mixta, 'sin_pago', n_sin, 'abonada', n_abonada, 'confirming', n_conf);
end $$;
revoke all on function public.ventas_bc_sync_liquidaciones(jsonb) from public, anon, authenticated;
grant execute on function public.ventas_bc_sync_liquidaciones(jsonb) to service_role;

-- Primera versión (19/12): daba por pagada por banco una factura cerrada sin pago (factura pasada a efecto/cartera).
-- Se borra lo leído para que la próxima carga lo vuelva a leer con la regla corregida (solo afecta a esta tabla del CRM).
update public.ventas_bc_factura_compra
   set liquidacion_tipo = null, fecha_liquidacion = null, liquidacion_banco = null, liquidacion_detalle = null, liquidacion_leida_at = null
 where liquidacion_tipo is not null and liquidacion_leida_at < '2026-12-20 03:00+01';

-- ---------------------------------------------------------------- 3. Vista de datos del vehículo: «pagado» de los nuevos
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
       lower(coalesce(p.tipo, v.tipo, '')) in ('ocasión','ocasion')
         or (coalesce(v.pagado_manual, false) and lower(coalesce(p.tipo, v.tipo, '')) <> 'nuevo')
         or cet.fecha_abono_total is not null
         or (fc.liquidacion_tipo = 'banco' and cet.bastidor_norm is null)
         or (fc.liquidacion_tipo = 'confirming' and fc.fecha_liquidacion <= current_date and cet.bastidor_norm is null) as pagado,
       case when lower(coalesce(p.tipo, v.tipo, '')) in ('ocasión','ocasion') then 'ocasion'
            when cet.fecha_abono_total is not null then 'cetelem'
            when fc.liquidacion_tipo = 'banco' and cet.bastidor_norm is null then 'bc_banco'
            when fc.liquidacion_tipo = 'confirming' and fc.fecha_liquidacion <= current_date and cet.bastidor_norm is null then 'bc_confirming'
            when coalesce(v.pagado_manual, false) and lower(coalesce(p.tipo, v.tipo, '')) <> 'nuevo' then 'manual' end as pagado_origen,
       coalesce(cet.fecha_abono_total,
                case when fc.liquidacion_tipo in ('banco', 'confirming') and fc.fecha_liquidacion <= current_date and cet.bastidor_norm is null then fc.fecha_liquidacion end,
                case when lower(coalesce(p.tipo, v.tipo, '')) <> 'nuevo' then v.pagado_at::date end) as fecha_pagado,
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
  left join lateral (
    select h.* from public.ventas_hq_vehiculo h
     where (coalesce(p.codigo_ac, v.codigo_ac) is not null and h.codigo = coalesce(p.codigo_ac, v.codigo_ac))
        or (coalesce(p.bastidor, v.bastidor) is not null
            and public.ventas_norm(h.bastidor) = public.ventas_norm(coalesce(p.bastidor, v.bastidor)))
        or (coalesce(p.matricula, v.matricula) is not null
            and public.ventas_norm(h.matricula) = public.ventas_norm(coalesce(p.matricula, v.matricula)))
     limit 1) hq on true;

-- ---------------------------------------------------------------- 4. «Revisar en BC»: también bastidores repetidos
create or replace view public.ventas_vehiculo_revisar with (security_invoker = true) as
select p.no, p.descripcion, p.marca, p.modelo, p.tipo, p.grupo_contable, p.inventario, p.cant_pedido_compra,
       p.precio_venta, p.modificado_bc, p.primera_vez,
       'Sin temporada en BC: rellénala en BC o bloquea el producto' as motivo, p.empresa
  from public.ventas_bc_producto p
 where not p.bloqueado and lower(coalesce(p.tipo, '')) = 'nuevo'
   and not p.con_salida and coalesce(p.cant_pedido_venta, 0) <= 0
   and coalesce(p.inventario, 0) < 1 and nullif(trim(p.temporada), '') is null
union all
-- Bastidor repetido entre unidades vivas (sin salida ni bloqueo): error al dar de alta copiando otro vehículo
-- (Jose 20/12/2026). Hasta corregirlo en BC, Cetelem y la factura pueden cruzarse con la unidad equivocada.
select p.no, p.descripcion, p.marca, p.modelo, p.tipo, p.grupo_contable, p.inventario, p.cant_pedido_compra,
       p.precio_venta, p.modificado_bc, p.primera_vez,
       'Bastidor repetido con ' || r.otros || ': corrígelo en BC' as motivo, p.empresa
  from public.ventas_bc_producto p
  join lateral (
    select string_agg(o.no, ', ' order by o.no) as otros from public.ventas_bc_producto o
     where o.no <> p.no and not o.bloqueado and not o.con_salida
       and public.ventas_norm(o.bastidor) = public.ventas_norm(p.bastidor)) r on r.otros is not null
 where not p.bloqueado and not p.con_salida and nullif(trim(p.bastidor), '') is not null;
revoke all on public.ventas_vehiculo_revisar from anon;
grant select on public.ventas_vehiculo_revisar to authenticated;
