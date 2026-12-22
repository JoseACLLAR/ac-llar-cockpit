-- ======================================================================
-- CRM de ventas AC-LLAR · script SANDBOX 60 (= sección 46 de sql/ventas.sql)
-- SOLO SANDBOX, SQL Editor. 22/12/2026. Requiere los scripts anteriores (hasta 59).
-- ======================================================================
-- AJUSTES DE LA VENTA EN LA OPORTUNIDAD (Jose 22/12/2026): un solo dato que usan la oferta, «Vehículo y precio»,
-- la ficha del vehículo y la comisión. Si se cambia en un sitio, cambia en todos.
--   * Horas de mano de obra del vehículo (preparación, sobre todo en ocasión): suben el coste a «coste por hora del
--     taller» (20 € en Parámetros; se puede cambiar en la oportunidad). No cambian el precio: bajan el margen.
--   * Promociones del fabricante aplicadas (tabla nueva ventas_oportunidad_promocion): el fabricante devuelve un % o
--     un importe de la factura de compra → baja el coste; la parte repercutida se descuenta al cliente en el precio.
--     Se guarda lo aplicado (importes del momento) para reclamarlo después al fabricante.
--   * El precio sigue siendo el de la oportunidad (previsto / pactado / factura). El descuento al cliente no se
--     guarda aparte: es PVP − precio.
-- Qué toca (todo nuestro): 2 columnas nuevas en ventas_oportunidad, 1 tabla nueva con RLS, 1 función nueva
-- (ventas_op_ajustes) y se sustituye ventas_comision_venta_calc (mismo nombre y parámetros) para que el margen de
-- nuevos y ocasión use el coste ajustado. Nada del cockpit. No borra datos. Se puede repetir.
-- ======================================================================

-- ---------------------------------------------------------------- 1. Horas del vehículo en la oportunidad
alter table public.ventas_oportunidad add column if not exists mo_horas_vehiculo numeric(6,2);   -- horas de preparación
alter table public.ventas_oportunidad add column if not exists mo_coste_hora numeric(8,2);       -- vacío = el de Parámetros

-- ---------------------------------------------------------------- 2. Promociones aplicadas a la oportunidad
create table if not exists public.ventas_oportunidad_promocion (
  oportunidad_id uuid not null,
  promocion_id bigint not null,
  nombre text not null,                    -- copia del nombre al aplicarla
  tipo text not null,                      -- 'pct' | 'importe'
  valor numeric(12,4) not null,            -- % (0,03) o importe, del momento
  repercusion numeric(6,4) not null default 0,
  base_compra numeric(12,2),               -- factura de compra sin IVA (o coste) sobre la que se calculó
  importe_fabricante numeric(12,2) not null,   -- lo que devuelve el fabricante (baja el coste)
  importe_cliente numeric(12,2) not null,      -- parte repercutida al cliente (sin IVA)
  vehiculo_bc_no text,
  created_at timestamptz not null default now(),
  created_by text,
  constraint ventas_oportunidad_promocion_pkey primary key (oportunidad_id, promocion_id),
  constraint ventas_op_promo_op_fkey foreign key (oportunidad_id) references public.ventas_oportunidad(id),
  constraint ventas_op_promo_promo_fkey foreign key (promocion_id) references public.ventas_promocion(id)
);
alter table public.ventas_oportunidad_promocion enable row level security;
revoke all on public.ventas_oportunidad_promocion from anon;
grant select, insert, delete on public.ventas_oportunidad_promocion to authenticated;
drop policy if exists "ventas_op_promo leer" on public.ventas_oportunidad_promocion;
create policy "ventas_op_promo leer" on public.ventas_oportunidad_promocion for select to authenticated
  using ((select public.mi_rol()) in ('admin','comercial') or (select public.ventas_es_gestor()));
drop policy if exists "ventas_op_promo crear" on public.ventas_oportunidad_promocion;
create policy "ventas_op_promo crear" on public.ventas_oportunidad_promocion for insert to authenticated
  with check (((select public.mi_rol()) in ('admin','comercial') and public.ventas_puede_editar(oportunidad_id)) or (select public.ventas_es_gestor()));
drop policy if exists "ventas_op_promo quitar" on public.ventas_oportunidad_promocion;
create policy "ventas_op_promo quitar" on public.ventas_oportunidad_promocion for delete to authenticated
  using (((select public.mi_rol()) in ('admin','comercial') and public.ventas_puede_editar(oportunidad_id)) or (select public.ventas_es_gestor()));

-- Al aplicar una promoción, los importes los calcula la base de datos con los datos de la promoción y del vehículo
create or replace function public.ventas_op_promo_antes()
 returns trigger language plpgsql security definer set search_path to 'public'
as $$
declare p public.ventas_promocion; veh text; base numeric;
begin
  select * into p from public.ventas_promocion where id = new.promocion_id;
  if not found then raise exception 'Promoción no encontrada'; end if;
  if not p.activa then raise exception 'La promoción % no está activa', p.nombre; end if;
  if p.valor is null then raise exception 'La promoción % aún no tiene cifra (Parámetros)', p.nombre; end if;
  if p.desde is not null and current_date < p.desde or p.hasta is not null and current_date > p.hasta then
    raise exception 'La promoción % no está vigente hoy', p.nombre; end if;
  select coalesce(o.vehiculo_bc_no, o.precio_vehiculo_bc_no) into veh from public.ventas_oportunidad o where o.id = new.oportunidad_id;
  if veh is null then raise exception 'Elige antes el vehículo de la oportunidad'; end if;
  if p.marcas is not null and trim(p.marcas) <> '' and not exists (
       select 1 from public.ventas_producto x, unnest(string_to_array(p.marcas, ';')) m
        where x.no = veh and lower(trim(x.marca)) = lower(trim(m))) then
    raise exception 'La promoción % no es de la marca de este vehículo', p.nombre; end if;
  select c.importe_sin_iva into base from public.ventas_bc_factura_compra c
   where c.vehiculo_bc_no = veh and not coalesce(c.interempresa, false) order by c.fecha, c.no limit 1;
  if base is null then select x.coste_unitario into base from public.ventas_producto x where x.no = veh; end if;
  new.nombre := p.nombre; new.tipo := p.tipo; new.valor := p.valor; new.repercusion := coalesce(p.repercusion, 0);
  new.vehiculo_bc_no := veh; new.base_compra := base;
  new.importe_fabricante := round(case when p.tipo = 'pct' then coalesce(base, 0) * p.valor else p.valor end, 2);
  new.importe_cliente := round(new.importe_fabricante * new.repercusion, 2);
  new.created_at := now(); new.created_by := coalesce(public.ventas_email(), 'sistema');
  return new;
end $$;
revoke execute on function public.ventas_op_promo_antes() from public, anon;
drop trigger if exists ventas_op_promo_antes on public.ventas_oportunidad_promocion;
create trigger ventas_op_promo_antes before insert on public.ventas_oportunidad_promocion
  for each row execute function public.ventas_op_promo_antes();

-- ---------------------------------------------------------------- 3. Ajustes de una oportunidad
create or replace function public.ventas_op_ajustes(p_op uuid, p_vehiculo text default null)
 returns jsonb language sql stable security definer set search_path to 'public'
as $$
  select jsonb_build_object(
    'horas', coalesce(o.mo_horas_vehiculo, 0),
    'coste_hora', coalesce(o.mo_coste_hora, (public.ventas_param() ->> 'mo_coste_hora')::numeric, 20),
    'mo_coste', round(coalesce(o.mo_horas_vehiculo, 0) * coalesce(o.mo_coste_hora, (public.ventas_param() ->> 'mo_coste_hora')::numeric, 20), 2),
    'promo_fabricante', coalesce((select sum(x.importe_fabricante) from public.ventas_oportunidad_promocion x where x.oportunidad_id = o.id), 0),
    'promo_cliente', coalesce((select sum(x.importe_cliente) from public.ventas_oportunidad_promocion x where x.oportunidad_id = o.id), 0),
    'promociones', coalesce((select jsonb_agg(jsonb_build_object('id', x.promocion_id, 'nombre', x.nombre, 'fabricante', x.importe_fabricante, 'cliente', x.importe_cliente) order by x.nombre)
                               from public.ventas_oportunidad_promocion x where x.oportunidad_id = o.id), '[]'::jsonb))
  from public.ventas_oportunidad o where o.id = p_op
$$;
revoke execute on function public.ventas_op_ajustes(uuid, text) from public, anon;
grant execute on function public.ventas_op_ajustes(uuid, text) to authenticated;

-- ---------------------------------------------------------------- 4. Margen de nuevos y ocasión con el coste ajustado
create or replace function public.ventas_comision_venta_calc(p_op uuid, p_precio numeric, p_vehiculo text)
 returns jsonb language plpgsql stable security definer set search_path to 'public'
as $$
declare
  o public.ventas_oportunidad; par jsonb := public.ventas_param(); veh text; d record; coste numeric; pvp numeric;
  modal text; iva_t numeric; precio numeric; origen text := 'oportunidad'; trans date; compra date; dias int; esp jsonb; r jsonb;
  rebu boolean; aj jsonb;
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
  -- Ajustes de la venta (script 60, Jose 22/12/2026): promociones del fabricante (bajan el coste) y horas de
  -- preparación del vehículo (suben el coste al coste por hora del taller). Mismo dato en oferta, precio y ficha.
  aj := public.ventas_op_ajustes(p_op, veh);
  if modal in ('ocasion', 'nuevo_stock', 'nuevo_pedido') and coste is not null then
    coste := coste - coalesce((aj ->> 'promo_fabricante')::numeric, 0) + coalesce((aj ->> 'mo_coste')::numeric, 0);
  end if;
  r := public.ventas_comision_venta_formula(par, modal, precio, coste, d.intereses_cetelem, dias,
                                            case when modal in ('ocasion', 'nuevo_stock', 'nuevo_pedido') then pvp end,
                                            case when modal in ('ocasion', 'nuevo_stock', 'nuevo_pedido') then esp end,
                                            o.gestion_liquidacion, o.gestion_gastos);
  if modal = 'nuevo_stock' and precio is not null then
    r := r || jsonb_build_object('simulacion_stock', public.ventas_nuevo_simular(veh, precio, least(trans, current_date)));
  end if;
  return r || jsonb_build_object('oportunidad', o.numero, 'responsable', o.responsable_email, 'vehiculo', veh,
    'vehiculo_candidato', o.vehiculo_bc_no is null, 'transmision', trans, 'fecha_compra', compra, 'pvp', pvp,
    'precio_real_origen', origen, 'incentivo_extra', 0, 'parametros', par, 'rebu', rebu, 'ajustes', aj,
    'tramos_ocasion', (select jsonb_agg(jsonb_build_object('desde', t.dias_desde, 'hasta', t.dias_hasta, 'pct', t.porcentaje) order by t.dias_desde)
                         from public.ventas_comision_ocasion_tramo t));
end $$;revoke execute on function public.ventas_comision_venta_calc(uuid, numeric, text) from public, anon;
