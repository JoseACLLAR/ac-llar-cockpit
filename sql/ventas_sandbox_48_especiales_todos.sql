-- ======================================================================
-- CRM de ventas AC-LLAR · script SANDBOX 48 (= sección 34 de sql/ventas.sql)
-- SOLO SANDBOX, SQL Editor. 19/12/2026. Requiere los scripts 43 a 47.
-- ======================================================================
-- Liquidaciones especiales por vehículo para TODOS los tipos (Jose 19/12/2026):
--   Ocasión y nuevos: un % del margen que SUSTITUYE al ordinario (ocasión: el de los días; nuevos: el 8 %)
--                     si el precio llega a su precio objetivo (vacío = PVP de BC).
--   Alquiler:         un importe fijo en € que se SUMA a la comisión A + B + C del cuadro.
--   Vigencia por el mes de la factura (fecha de transmisión), igual que el resto.
-- Qué toca: solo objetos ventas_ (tabla de este CRM y funciones). Nada del cockpit. Repetible.

-- ---------------------------------------------------------------- 1. Importe en € (alquiler) y % opcional
alter table public.ventas_comision_especial add column if not exists importe numeric(10,2);   -- alquiler: € que se suman
alter table public.ventas_comision_especial alter column porcentaje drop not null;
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'ventas_comision_especial_valor') then
    alter table public.ventas_comision_especial
      add constraint ventas_comision_especial_valor check (porcentaje is not null or importe is not null) not valid;
  end if;
end $$;

-- ---------------------------------------------------------------- 2. Fórmula: el % especial también en nuevos
create or replace function public.ventas_comision_venta_formula(p_par jsonb, p_modalidad text, p_precio numeric, p_coste numeric,
  p_intereses numeric, p_dias int, p_objetivo numeric, p_especial jsonb, p_liquidacion numeric, p_gastos numeric)
 returns jsonb language plpgsql stable security definer set search_path to 'public'
as $$
declare margen numeric; pct numeric; pct_tramo numeric; origen text := 'ordinario'; com numeric; avisos text[] := '{}';
        tope numeric := coalesce((p_par ->> 'ocasion_tope_bajo_objetivo')::numeric, 0.08); esp_obj numeric;
begin
  if p_precio is null then return jsonb_build_object('aplica', false, 'motivo', 'Sin precio de venta'); end if;
  if p_modalidad in ('nuevo_pedido', 'nuevo_stock', 'ocasion') then
    if p_coste is null then return jsonb_build_object('aplica', false, 'motivo', 'Sin coste unitario en BC'); end if;
    margen := p_precio - p_coste - coalesce(p_intereses, 0);
    if p_modalidad = 'ocasion' then
      if p_dias is null then return jsonb_build_object('aplica', false, 'motivo', 'Sin fecha de compra del vehículo de ocasión'); end if;
      select porcentaje into pct_tramo from public.ventas_comision_ocasion_tramo
       where dias_desde <= p_dias and (dias_hasta is null or dias_hasta >= p_dias) order by dias_desde desc limit 1;
      pct_tramo := coalesce(pct_tramo, 0); pct := pct_tramo;
      esp_obj := coalesce((p_especial ->> 'precio_objetivo')::numeric, p_objetivo);
      if p_especial is not null and (p_especial ->> 'porcentaje') is not null and (esp_obj is null or p_precio >= esp_obj) then
        pct := (p_especial ->> 'porcentaje')::numeric; origen := 'especial';
      else
        if p_especial is not null then avisos := array_append(avisos, 'Liquidación especial sin aplicar: precio por debajo de su objetivo'); end if;
        if p_objetivo is not null and p_precio < p_objetivo and pct > tope then
          pct := tope; origen := 'tope';
          avisos := array_append(avisos, 'Por debajo del PVP: el % se limita al ' || replace(trim(trailing '.' from trim(trailing '0' from (tope * 100)::text)), '.', ',') || ' %');
        end if;
      end if;
    else
      pct := coalesce((p_par ->> 'comision_nuevo')::numeric, 0.08);
      -- Liquidación especial de un nuevo (Jose 19/12/2026): su % sustituye al ordinario si el precio llega a su objetivo
      esp_obj := coalesce((p_especial ->> 'precio_objetivo')::numeric, p_objetivo);
      if p_especial is not null and (p_especial ->> 'porcentaje') is not null then
        if esp_obj is null or p_precio >= esp_obj then
          pct := (p_especial ->> 'porcentaje')::numeric; origen := 'especial';
        else
          avisos := array_append(avisos, 'Liquidación especial sin aplicar: precio por debajo de su objetivo');
        end if;
      end if;
    end if;
  elsif p_modalidad = 'gestion' then
    if p_liquidacion is null then return jsonb_build_object('aplica', false, 'motivo', 'Falta la liquidación al propietario'); end if;
    margen := p_precio - p_liquidacion - coalesce(p_gastos, 0);
    pct := coalesce((p_par ->> 'comision_gestion')::numeric, 0.06);
  else
    return jsonb_build_object('aplica', false, 'motivo', 'Tipo de vehículo sin comisión definida');
  end if;
  if margen < 0 then avisos := array_append(avisos, 'Margen negativo: sin comisión'); end if;
  com := greatest(0, margen) * pct;
  return jsonb_build_object('aplica', true, 'modalidad', p_modalidad, 'precio_real', round(p_precio, 2),
    'coste', p_coste, 'intereses', round(coalesce(p_intereses, 0), 2), 'liquidacion', p_liquidacion, 'gastos', p_gastos,
    'margen', round(margen, 2), 'dias', p_dias, 'precio_objetivo', p_objetivo,
    'porcentaje', pct, 'porcentaje_tramo', pct_tramo, 'porcentaje_origen', origen, 'especial', p_especial,
    'comision_total', round(com, 2), 'rendimiento', round(margen - com, 2), 'avisos', to_jsonb(avisos));
end $$;

-- ---------------------------------------------------------------- 3. Comisión de una oportunidad: especial para nuevos
create or replace function public.ventas_comision_venta_calc(p_op uuid, p_precio numeric, p_vehiculo text)
 returns jsonb language plpgsql stable security definer set search_path to 'public'
as $$
declare
  o public.ventas_oportunidad; par jsonb := public.ventas_param(); veh text; d record; coste numeric; pvp numeric;
  modal text; iva_t numeric; precio numeric; origen text := 'oportunidad'; trans date; compra date; dias int; esp jsonb; r jsonb;
begin
  select * into o from public.ventas_oportunidad where id = p_op;
  if not found then return jsonb_build_object('aplica', false, 'motivo', 'Oportunidad no encontrada'); end if;
  veh := coalesce(o.vehiculo_bc_no, p_vehiculo);
  if veh is null then return jsonb_build_object('aplica', false, 'motivo', 'Sin vehículo'); end if;
  select vd.tipo, vd.precio_venta, vd.factura_compra_fecha, vd.fecha_stock, vd.intereses_cetelem into d
    from public.ventas_vehiculo_datos vd where vd.no = veh;
  select p.coste_unitario, p.precio_venta into coste, pvp from public.ventas_producto p where p.no = veh;
  pvp := coalesce(pvp, d.precio_venta);
  modal := public.ventas_comision_modalidad(d.tipo, d.factura_compra_fecha);
  iva_t := (par ->> 'iva')::numeric;
  trans := coalesce(o.fecha_real_factura, o.fecha_prevista_factura, current_date);
  precio := coalesce(p_precio, round(coalesce(o.importe_final, o.importe_compromiso, o.importe_previsto) / (1 + iva_t), 2));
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
    -- Simulación B + C + D (no se paga: la comisión total sigue siendo A)
    r := r || jsonb_build_object('simulacion_stock', public.ventas_nuevo_simular(veh, precio, least(trans, current_date)));
  end if;
  return r || jsonb_build_object('oportunidad', o.numero, 'responsable', o.responsable_email, 'vehiculo', veh,
    'vehiculo_candidato', o.vehiculo_bc_no is null, 'transmision', trans, 'fecha_compra', compra, 'pvp', pvp,
    'precio_real_origen', origen, 'incentivo_extra', 0, 'parametros', par,
    'tramos_ocasion', (select jsonb_agg(jsonb_build_object('desde', t.dias_desde, 'hasta', t.dias_hasta, 'pct', t.porcentaje) order by t.dias_desde)
                         from public.ventas_comision_ocasion_tramo t));
end $$;


-- ---------------------------------------------------------------- 4. Punto de entrada: alquiler + importe especial
create or replace function public.ventas_comision_calc(p_op uuid, p_precio numeric, p_vehiculo text)
 returns jsonb language plpgsql stable security definer set search_path to 'public'
as $$
declare veh text; t text; r jsonb; trans date; esp jsonb;
begin
  select coalesce(vehiculo_bc_no, p_vehiculo) into veh from public.ventas_oportunidad where id = p_op;
  select tipo into t from public.ventas_vehiculo_datos where no = veh;
  if lower(coalesce(t, '')) = 'alquiler' then
    r := public.ventas_comision_alq_calc(p_op, p_precio, p_vehiculo) || jsonb_build_object('modalidad', 'alquiler');
    if coalesce((r ->> 'aplica')::boolean, true) and r ? 'comision_total' then
      trans := coalesce((r ->> 'transmision')::date, current_date);
      select jsonb_build_object('id', e.id, 'importe', e.importe, 'desde', e.desde, 'hasta', e.hasta, 'motivo', e.motivo,
                                'autorizado_por', e.autorizado_por) into esp
        from public.ventas_comision_especial e
       where e.vehiculo_bc_no = veh and e.importe is not null and e.desde <= trans and (e.hasta is null or e.hasta >= trans)
       order by e.desde desc, e.id desc limit 1;
      if esp is not null then
        r := r || jsonb_build_object('especial', esp, 'especial_importe', (esp ->> 'importe')::numeric,
                                     'comision_total', round((r ->> 'comision_total')::numeric + (esp ->> 'importe')::numeric, 2),
                                     'neto_despues_comision', round((r ->> 'neto_despues_comision')::numeric - (esp ->> 'importe')::numeric, 2));
      end if;
    end if;
    return r;
  end if;
  return public.ventas_comision_venta_calc(p_op, p_precio, p_vehiculo);
end $$;

-- ---------------------------------------------------------------- 5. Permisos de ejecución (nunca anon)
revoke execute on function public.ventas_comision_venta_formula(jsonb, text, numeric, numeric, numeric, int, numeric, jsonb, numeric, numeric),
  public.ventas_comision_venta_calc(uuid, numeric, text), public.ventas_comision_calc(uuid, numeric, text) from public, anon;
