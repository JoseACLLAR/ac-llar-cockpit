-- ======================================================================
-- CRM de ventas AC-LLAR · script SANDBOX 55 (= sección 41 de sql/ventas.sql)
-- SOLO SANDBOX, SQL Editor. 21/12/2026. Requiere los scripts anteriores (hasta 54).
-- ======================================================================
-- REBU en ocasión (Jose 21/12/2026). Si la autocaravana de ocasión se compró a un PARTICULAR va por el régimen
-- especial de bienes usados: el IVA (21 %) solo grava el MARGEN (precio de venta − precio de compra), va incluido
-- en el precio y la factura no tiene por qué desglosarlo, pero el CRM sí lo desglosa. Comprada a una empresa:
-- IVA normal sobre todo el precio.
--   ¿Es REBU?  1) lo que haya puesto a mano un gestor o el admin (ventas_vehiculo_iva);
--              2) el régimen de IVA que trae BC en la línea de la factura de compra (si contiene «REBU»);
--              3) si BC no lo trae: factura de compra SIN IVA (con IVA = sin IVA) = REBU.
--              Solo para tipo Ocasión.
--   Precio sin IVA con REBU = mín(precio, compra) + máx(precio − compra, 0) ÷ 1,21
--   (ej.: compra 20.000, venta 25.445 → 20.000 + 5.445 ÷ 1,21 = 24.500; IVA del margen 945).
--   El PVP de BC de un REBU es ya el precio final (Jose 21/12/2026).
-- Qué toca: columnas nuevas en tablas del CRM, una tabla nueva, funciones nuevas y se sustituyen dos funciones
-- nuestras (importe de la factura y comisión de venta). Nada del cockpit. Repetible.

-- ---------------------------------------------------------------- 1. Régimen de IVA que trae BC
alter table public.ventas_bc_factura_compra add column if not exists regimen_iva text;  -- código de IVA de la línea (BC)
alter table public.ventas_bc_factura add column if not exists regimen_iva text;         -- código de IVA de la línea del vehículo

-- Lo escribe la Edge Function ventas-bc-sync. p_filas: [{"tabla":"compra"|"venta","no":"…","regimen":"…"}]
create or replace function public.ventas_bc_sync_regimen(p_filas jsonb)
 returns jsonb language plpgsql security definer set search_path to 'public'
as $$
declare n int := 0; m int;
begin
  update public.ventas_bc_factura_compra c set regimen_iva = x ->> 'regimen'
    from jsonb_array_elements(coalesce(p_filas, '[]'::jsonb)) x
   where x ->> 'tabla' = 'compra' and c.no = x ->> 'no' and c.regimen_iva is distinct from x ->> 'regimen';
  get diagnostics m = row_count; n := n + m;
  update public.ventas_bc_factura f set regimen_iva = x ->> 'regimen'
    from jsonb_array_elements(coalesce(p_filas, '[]'::jsonb)) x
   where x ->> 'tabla' = 'venta' and f.no = x ->> 'no' and f.regimen_iva is distinct from x ->> 'regimen';
  get diagnostics m = row_count; n := n + m;
  return jsonb_build_object('regimen_actualizados', n);
end $$;
revoke all on function public.ventas_bc_sync_regimen(jsonb) from public, anon, authenticated;
grant execute on function public.ventas_bc_sync_regimen(jsonb) to service_role;

-- ---------------------------------------------------------------- 2. Corrección a mano (gestores y admin)
create table if not exists public.ventas_vehiculo_iva (
  vehiculo_bc_no text not null,
  regimen text not null,                      -- rebu | general
  motivo text,
  updated_by text,
  updated_at timestamptz default now() not null,
  constraint ventas_vehiculo_iva_pkey primary key (vehiculo_bc_no),
  constraint ventas_vehiculo_iva_regimen_check check (regimen in ('rebu', 'general'))
);
alter table public.ventas_vehiculo_iva enable row level security;
drop policy if exists "ventas_vehiculo_iva leer" on public.ventas_vehiculo_iva;
create policy "ventas_vehiculo_iva leer" on public.ventas_vehiculo_iva for select to authenticated
  using ((select public.mi_rol()) in ('admin', 'comercial') or (select public.ventas_es_gestor()));
drop policy if exists "ventas_vehiculo_iva crear" on public.ventas_vehiculo_iva;
create policy "ventas_vehiculo_iva crear" on public.ventas_vehiculo_iva for insert to authenticated
  with check ((select public.mi_rol()) in ('admin') or (select public.ventas_es_gestor()));
drop policy if exists "ventas_vehiculo_iva editar" on public.ventas_vehiculo_iva;
create policy "ventas_vehiculo_iva editar" on public.ventas_vehiculo_iva for update to authenticated
  using ((select public.mi_rol()) in ('admin') or (select public.ventas_es_gestor()))
  with check ((select public.mi_rol()) in ('admin') or (select public.ventas_es_gestor()));
drop policy if exists "ventas_vehiculo_iva borrar" on public.ventas_vehiculo_iva;
create policy "ventas_vehiculo_iva borrar" on public.ventas_vehiculo_iva for delete to authenticated
  using ((select public.mi_rol()) in ('admin') or (select public.ventas_es_gestor()));
revoke all on public.ventas_vehiculo_iva from anon;
grant select, insert, update, delete on public.ventas_vehiculo_iva to authenticated;

-- ---------------------------------------------------------------- 3. ¿Es REBU? y desglose
-- Una fila por vehículo de ocasión: si es REBU, por qué, y el precio de compra que cuenta para el margen.
create or replace view public.ventas_vehiculo_rebu with (security_invoker = true) as
with compra as (
  select distinct on (c.vehiculo_bc_no) c.vehiculo_bc_no, c.no, c.importe_sin_iva, c.importe_con_iva, c.regimen_iva
    from public.ventas_bc_factura_compra c
   where c.vehiculo_bc_no is not null and not coalesce(c.interempresa, false)
   order by c.vehiculo_bc_no, c.fecha desc nulls last, c.no desc
)
select p.no,
       coalesce(m.regimen = 'rebu',
                case when c.regimen_iva is not null and c.regimen_iva <> '' then upper(c.regimen_iva) like '%REBU%' end,
                case when c.importe_sin_iva > 0 then c.importe_con_iva = c.importe_sin_iva end,
                false) as rebu,
       case when m.regimen is not null then 'manual'
            when c.regimen_iva is not null and c.regimen_iva <> '' then 'bc'
            when c.importe_sin_iva > 0 then 'compra_sin_iva'
            else 'sin_compra' end as origen,
       c.no as factura_compra, c.importe_sin_iva as compra, c.regimen_iva, m.motivo
  from public.ventas_bc_producto p
  left join compra c on c.vehiculo_bc_no = p.no
  left join public.ventas_vehiculo_iva m on m.vehiculo_bc_no = p.no
 where lower(coalesce(p.tipo, '')) like 'ocasi%';
grant select on public.ventas_vehiculo_rebu to authenticated;

create or replace function public.ventas_es_rebu(p_no text)
 returns boolean language sql stable security definer set search_path to 'public'
as $$ select coalesce((select r.rebu from public.ventas_vehiculo_rebu r where r.no = p_no), false) $$;

-- Desglose de un precio CON IVA (el que paga el cliente) para un vehículo
create or replace function public.ventas_iva_desglose(p_no text, p_precio_con_iva numeric)
 returns jsonb language plpgsql stable security definer set search_path to 'public'
as $$
declare iva_t numeric := coalesce((public.ventas_param() ->> 'iva')::numeric, 0.21); r record; mg numeric; sin numeric;
begin
  if p_precio_con_iva is null then return null; end if;
  select * into r from public.ventas_vehiculo_rebu v where v.no = p_no;
  if found and r.rebu and r.compra is not null then
    mg := greatest(p_precio_con_iva - r.compra, 0);
    sin := round(least(p_precio_con_iva, r.compra) + mg / (1 + iva_t), 2);
    return jsonb_build_object('rebu', true, 'origen', r.origen, 'compra', r.compra, 'precio_con_iva', p_precio_con_iva,
      'margen_con_iva', mg, 'margen_sin_iva', round(mg / (1 + iva_t), 2), 'iva', round(p_precio_con_iva - sin, 2), 'precio_sin_iva', sin);
  end if;
  sin := round(p_precio_con_iva / (1 + iva_t), 2);
  return jsonb_build_object('rebu', false, 'precio_con_iva', p_precio_con_iva, 'iva', round(p_precio_con_iva - sin, 2), 'precio_sin_iva', sin);
end $$;
create or replace function public.ventas_precio_sin_iva(p_no text, p_precio_con_iva numeric)
 returns numeric language sql stable security definer set search_path to 'public'
as $$ select (public.ventas_iva_desglose(p_no, p_precio_con_iva) ->> 'precio_sin_iva')::numeric $$;
revoke execute on function public.ventas_es_rebu(text), public.ventas_iva_desglose(text, numeric), public.ventas_precio_sin_iva(text, numeric) from public, anon;
grant execute on function public.ventas_es_rebu(text), public.ventas_iva_desglose(text, numeric), public.ventas_precio_sin_iva(text, numeric) to authenticated;

-- ---------------------------------------------------------------- 4. Importe de la factura de venta
-- General: línea del vehículo sin IVA × (1 + IVA) (Jose 20/12/2026). REBU: el total de la factura con IVA, porque BC
-- pone el vehículo a precio de compra y el margen (con su IVA) en otra línea.
create or replace function public.ventas_factura_importe_vehiculo(p_factura text)
 returns numeric language sql stable security definer set search_path to 'public'
as $$
  select case when f.vehiculo_bc_no is not null and public.ventas_es_rebu(f.vehiculo_bc_no)
              then f.importe_con_iva
              else round(coalesce(f.importe_vehiculo_sin_iva, f.importe_sin_iva)
                         * (1 + coalesce((public.ventas_param() ->> 'iva')::numeric, 0.21)), 2) end
    from public.ventas_bc_factura f where f.no = p_factura
$$;
revoke execute on function public.ventas_factura_importe_vehiculo(text) from public, anon;
grant execute on function public.ventas_factura_importe_vehiculo(text) to authenticated;

-- ---------------------------------------------------------------- 5. Comisión de venta: precio sin IVA con REBU
-- Igual que la sección 31 salvo dos líneas: el precio sin IVA y el PVP sin IVA de un REBU salen del desglose.
create or replace function public.ventas_comision_venta_calc(p_op uuid, p_precio numeric, p_vehiculo text)
 returns jsonb language plpgsql stable security definer set search_path to 'public'
as $$
declare
  o public.ventas_oportunidad; par jsonb := public.ventas_param(); veh text; d record; coste numeric; pvp numeric;
  modal text; iva_t numeric; precio numeric; origen text := 'oportunidad'; trans date; compra date; dias int; esp jsonb; r jsonb;
  rebu boolean;
begin
  select * into o from public.ventas_oportunidad where id = p_op;
  if not found then return jsonb_build_object('aplica', false, 'motivo', 'Oportunidad no encontrada'); end if;
  veh := coalesce(o.vehiculo_bc_no, p_vehiculo);
  if veh is null then return jsonb_build_object('aplica', false, 'motivo', 'Sin vehículo'); end if;
  select vd.tipo, vd.precio_venta, vd.factura_compra_fecha, vd.fecha_stock, vd.intereses_cetelem into d
    from public.ventas_vehiculo_datos vd where vd.no = veh;
  select p.coste_unitario, p.precio_venta into coste, pvp from public.ventas_producto p where p.no = veh;
  pvp := coalesce(pvp, d.precio_venta);
  rebu := public.ventas_es_rebu(veh);
  if rebu and pvp is not null then pvp := public.ventas_precio_sin_iva(veh, pvp); end if;  -- PVP de un REBU = precio final
  modal := public.ventas_comision_modalidad(d.tipo, d.factura_compra_fecha);
  iva_t := (par ->> 'iva')::numeric;
  trans := coalesce(o.fecha_real_factura, o.fecha_prevista_factura, current_date);
  precio := coalesce(p_precio,
                     case when rebu then public.ventas_precio_sin_iva(veh, coalesce(o.importe_final, o.importe_compromiso, o.importe_previsto))
                          else round(coalesce(o.importe_final, o.importe_compromiso, o.importe_previsto) / (1 + iva_t), 2) end);
  if p_precio is not null then origen := 'simulado'; elsif precio is null then precio := pvp; origen := 'pvp'; end if;
  compra := coalesce(d.factura_compra_fecha, d.fecha_stock);
  dias := case when compra is not null then trans - compra end;
  select jsonb_build_object('id', e.id, 'porcentaje', e.porcentaje, 'importe', e.importe, 'precio_objetivo', e.precio_objetivo, 'desde', e.desde,
                            'hasta', e.hasta, 'motivo', e.motivo, 'autorizado_por', e.autorizado_por) into esp
    from public.ventas_comision_especial e
   where e.vehiculo_bc_no = veh and e.desde <= trans and (e.hasta is null or e.hasta >= trans)
   order by e.desde desc, e.id desc limit 1;
  r := public.ventas_comision_venta_formula(par, modal, precio, coste, d.intereses_cetelem, dias,
                                            case when modal in ('ocasion', 'nuevo_stock', 'nuevo_pedido') then pvp end,
                                            case when modal in ('ocasion', 'nuevo_stock', 'nuevo_pedido') then esp end,
                                            o.gestion_liquidacion, o.gestion_gastos);
  if modal = 'nuevo_stock' and precio is not null then
    r := r || jsonb_build_object('simulacion_stock', public.ventas_nuevo_simular(veh, precio, least(trans, current_date)));
  end if;
  return r || jsonb_build_object('oportunidad', o.numero, 'responsable', o.responsable_email, 'vehiculo', veh,
    'vehiculo_candidato', o.vehiculo_bc_no is null, 'transmision', trans, 'fecha_compra', compra, 'pvp', pvp,
    'precio_real_origen', origen, 'incentivo_extra', 0, 'parametros', par, 'rebu', rebu,
    'tramos_ocasion', (select jsonb_agg(jsonb_build_object('desde', t.dias_desde, 'hasta', t.dias_hasta, 'pct', t.porcentaje) order by t.dias_desde)
                         from public.ventas_comision_ocasion_tramo t));
end $$;
revoke execute on function public.ventas_comision_venta_calc(uuid, numeric, text) from public, anon;
