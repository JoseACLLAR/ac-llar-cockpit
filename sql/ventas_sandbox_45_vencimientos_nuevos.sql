-- ======================================================================
-- CRM de ventas AC-LLAR · script SANDBOX 45 (= sección 31 de sql/ventas.sql)
-- SOLO SANDBOX, SQL Editor. 19/12/2026. Requiere los scripts 43 y 44.
-- ======================================================================
-- Vencimientos de los vehículos NUEVOS y semáforo de prioridad financiera (Jose 19/12/2026).
--   Primer vencimiento   = fecha de vencimiento de la factura de compra de BC (dueDate).
--   Pago definitivo      = fecha de la factura de compra + 12 meses.
--   Con prórroga CONCEDIDA (se apunta a mano): + 4 meses más (16). Solicitada o denegada no cambia nada.
--   Capital pendiente    = el del último movimiento de Cetelem del bastidor; si no hay, el importe de la factura con IVA.
--   Semáforo (días hasta el pago definitivo vigente): crítico ≤30 · urgente 31-60 · preferente 61-90 · preventivo 91-120;
--   después: financiado (ya genera intereses o pasó el primer vencimiento) · sin vencer · pedido (sin factura) ·
--   pagado (abono total en Cetelem o marcado a mano) · vencido (pasó el pago definitivo sin pagar).
-- Qué toca: una tabla nueva (prórrogas), una vista nueva, parámetros nuevos. Nada del cockpit. Repetible.

-- ---------------------------------------------------------------- 1. Parámetros
insert into public.ventas_parametro (clave, valor, descripcion) values
  ('pago_definitivo_meses', 12,  'Nuevos: meses desde la factura de compra hasta el pago definitivo'),
  ('prorroga_meses',        4,   'Nuevos: meses que añade una prórroga concedida'),
  ('semaforo_critico',      30,  'Semáforo: días hasta el pago definitivo para «crítico»'),
  ('semaforo_urgente',      60,  'Semáforo: días para «urgente»'),
  ('semaforo_preferente',   90,  'Semáforo: días para «preferente»'),
  ('semaforo_preventivo',   120, 'Semáforo: días para «preventivo»')
on conflict (clave) do nothing;

-- ---------------------------------------------------------------- 2. Prórrogas (a mano; admin y gestores)
create table if not exists public.ventas_vehiculo_prorroga (
  vehiculo_bc_no text not null,
  estado text not null default 'solicitada',     -- solicitada | concedida | denegada
  fecha_solicitud date default current_date,
  fecha_concesion date,
  meses int,                                     -- vacío = el parámetro prorroga_meses
  nota text,
  updated_at timestamptz default now() not null,
  updated_by text,
  constraint ventas_vehiculo_prorroga_pkey primary key (vehiculo_bc_no),
  constraint ventas_vehiculo_prorroga_estado check (estado in ('solicitada', 'concedida', 'denegada')),
  constraint ventas_vehiculo_prorroga_concesion check (estado <> 'concedida' or fecha_concesion is not null)
);
alter table public.ventas_vehiculo_prorroga enable row level security;
revoke all on public.ventas_vehiculo_prorroga from anon;
grant select, insert, update, delete on public.ventas_vehiculo_prorroga to authenticated;
drop policy if exists "ventas_vehiculo_prorroga leer" on public.ventas_vehiculo_prorroga;
create policy "ventas_vehiculo_prorroga leer" on public.ventas_vehiculo_prorroga for select to authenticated
  using ((select public.mi_rol()) in ('admin','comercial') or (select public.ventas_es_gestor()));
drop policy if exists "ventas_vehiculo_prorroga gestion" on public.ventas_vehiculo_prorroga;
create policy "ventas_vehiculo_prorroga gestion" on public.ventas_vehiculo_prorroga for all to authenticated
  using ((select public.mi_rol()) = 'admin' or (select public.ventas_es_gestor()))
  with check ((select public.mi_rol()) = 'admin' or (select public.ventas_es_gestor()));
drop trigger if exists ventas_vehiculo_prorroga_traza on public.ventas_vehiculo_prorroga;
create trigger ventas_vehiculo_prorroga_traza before insert or update or delete on public.ventas_vehiculo_prorroga
  for each row execute function public.ventas_parametro_traza();

-- ---------------------------------------------------------------- 3. Vista de vencimientos (solo nuevos)
create or replace view public.ventas_vehiculo_vencimiento with (security_invoker = true) as
with par as (select public.ventas_param() p),
cap as (
  select distinct on (bastidor_norm) bastidor_norm, capital_pendiente, fin as capital_fecha
    from public.ventas_cetelem_movimiento
   where bastidor_norm is not null and capital_pendiente is not null
   order by bastidor_norm, fin desc, id desc),
base as (
  select d.no, d.marca, d.modelo, d.bastidor, d.pagado, d.fecha_pagado, d.intereses_cetelem,
         d.factura_compra_no, d.factura_compra_fecha, d.factura_compra_vencimiento as primer_vencimiento,
         fc.importe_con_iva as factura_importe,
         (d.factura_compra_fecha + make_interval(months => coalesce((par.p ->> 'pago_definitivo_meses')::int, 12)))::date as pago_definitivo,
         pr.estado as prorroga_estado, pr.fecha_solicitud as prorroga_solicitud, pr.fecha_concesion as prorroga_concesion, pr.nota as prorroga_nota,
         case when pr.estado = 'concedida'
              then (d.factura_compra_fecha + make_interval(months => coalesce((par.p ->> 'pago_definitivo_meses')::int, 12)
                                                                + coalesce(pr.meses, (par.p ->> 'prorroga_meses')::int, 4)))::date end as pago_prorrogado,
         cap.capital_pendiente as capital_cetelem, cap.capital_fecha,
         par.p
    from public.ventas_vehiculo_datos d
    cross join par
    left join lateral (
      select f.importe_con_iva from public.ventas_bc_factura_compra f
       where f.vehiculo_bc_no = d.no and coalesce(f.factura_no, f.no) = d.factura_compra_no limit 1) fc on true
    left join public.ventas_vehiculo_prorroga pr on pr.vehiculo_bc_no = d.no
    left join cap on cap.bastidor_norm = public.ventas_norm(d.bastidor)
   where lower(coalesce(d.tipo, '')) = 'nuevo')
select b.no, b.marca, b.modelo, b.bastidor, b.factura_compra_no, b.factura_compra_fecha, b.primer_vencimiento,
       b.pago_definitivo, b.prorroga_estado, b.prorroga_solicitud, b.prorroga_concesion, b.prorroga_nota, b.pago_prorrogado,
       coalesce(b.pago_prorrogado, b.pago_definitivo) as pago_vigente,
       coalesce(b.pago_prorrogado, b.pago_definitivo) - current_date as dias_pago,
       b.primer_vencimiento - current_date as dias_primer_vencimiento,
       b.pagado, b.fecha_pagado, b.intereses_cetelem,
       case when b.pagado then 0 else coalesce(b.capital_cetelem, b.factura_importe) end as capital_pendiente,
       case when b.capital_cetelem is not null then 'cetelem' when b.factura_importe is not null then 'factura' end as capital_origen,
       case
         when b.pagado then 'pagado'
         when b.factura_compra_fecha is null then 'pedido'
         when coalesce(b.pago_prorrogado, b.pago_definitivo) < current_date then 'vencido'
         when coalesce(b.pago_prorrogado, b.pago_definitivo) - current_date <= (b.p ->> 'semaforo_critico')::int then 'critico'
         when coalesce(b.pago_prorrogado, b.pago_definitivo) - current_date <= (b.p ->> 'semaforo_urgente')::int then 'urgente'
         when coalesce(b.pago_prorrogado, b.pago_definitivo) - current_date <= (b.p ->> 'semaforo_preferente')::int then 'preferente'
         when coalesce(b.pago_prorrogado, b.pago_definitivo) - current_date <= (b.p ->> 'semaforo_preventivo')::int then 'preventivo'
         when coalesce(b.intereses_cetelem, 0) > 0 or (b.primer_vencimiento is not null and b.primer_vencimiento < current_date) then 'financiado'
         else 'sin_vencer' end as semaforo
  from base b;
revoke all on public.ventas_vehiculo_vencimiento from anon;
grant select on public.ventas_vehiculo_vencimiento to authenticated;

-- Defaults de los parámetros nuevos si alguien borra la fila
create or replace function public.ventas_param()
 returns jsonb language sql stable security definer set search_path to 'public'
as $$
  select '{"iedmt_tipo":0.16,"iedmt_reduccion":0.30,"iva":0.21,"depreciacion_mes":0.01,"exencion_meses":24,
           "mes_objetivo":24,"mes_maximo":30,"exento_pct":0.90,"particular_pct_inicial":0.40,"particular_pct_final":1,
           "particular_mes_inicio":24,"particular_mes_fin":30,"comision_base":0.003,"comision_mejora":0.08,
           "comision_nuevo":0.08,"comision_gestion":0.06,"ocasion_tope_bajo_objetivo":0.08,
           "comparador_alquiler_fijo":100,"comparador_alquiler_mes":50,
           "pago_definitivo_meses":12,"prorroga_meses":4,"semaforo_critico":30,"semaforo_urgente":60,
           "semaforo_preferente":90,"semaforo_preventivo":120}'::jsonb
         || coalesce((select jsonb_object_agg(clave, valor) from public.ventas_parametro), '{}'::jsonb)
$$;
