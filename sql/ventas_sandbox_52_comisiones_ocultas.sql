-- ======================================================================
-- CRM de ventas AC-LLAR · script SANDBOX 52 (= sección 38 de sql/ventas.sql)
-- SOLO SANDBOX, SQL Editor. 20/12/2026. Requiere los scripts anteriores (hasta 51).
-- ======================================================================
-- Revisión de Jose del 20/12/2026, tanda 3:
--  11. Interruptor TEMPORAL: mientras Jose repasa las comisiones, los comerciales y el jefe de ventas no ven la
--      comisión estimada ni su desglose. Dirección (admin, gerente, responsable del CRM) la sigue viendo y la activa
--      con el parámetro «comisiones_visibles» (0 = ocultas, 1 = visibles). Empieza OCULTA.
--  16. «Recalcular» una comisión congelada (solo Dirección): antes vuelve a poner el importe final con la línea del
--      vehículo de la factura (script 51), por si la factura cambió o se cargó antes.
-- Qué toca: una fila de parámetro, una función nueva, una policy RESTRICTIVA nueva en ventas_comision (tabla de este
-- CRM) y nueva versión de ventas_comision_recalcular (nuestra). Nada del cockpit. Repetible.

-- ---------------------------------------------------------------- 1. Interruptor
insert into public.ventas_parametro (clave, valor, descripcion)
values ('comisiones_visibles', 0, 'Comisiones visibles para comerciales y jefe de ventas (1 = sí, 0 = solo Dirección)')
on conflict (clave) do nothing;

create or replace function public.ventas_comisiones_visibles()
 returns boolean language sql stable security definer set search_path to 'public'
as $$
  select coalesce(public.ventas_fija_objetivos(), false)
      or coalesce((select p.valor = 1 from public.ventas_parametro p where p.clave = 'comisiones_visibles'), true)
$$;
revoke execute on function public.ventas_comisiones_visibles() from public, anon;
grant execute on function public.ventas_comisiones_visibles() to authenticated;

-- Las comisiones congeladas: con el interruptor apagado, solo Dirección (se suma a las policies que ya hay)
drop policy if exists "ventas_comision visibles" on public.ventas_comision;
create policy "ventas_comision visibles" on public.ventas_comision as restrictive for select to authenticated
  using ((select public.ventas_comisiones_visibles()));

-- ---------------------------------------------------------------- 2. Recalcular (solo Dirección)
create or replace function public.ventas_comision_recalcular(p_op uuid)
 returns jsonb language plpgsql security definer set search_path to 'public'
as $$
declare d jsonb; o public.ventas_oportunidad; imp numeric;
begin
  if not coalesce(public.ventas_fija_objetivos(), false) then raise exception 'Solo Dirección puede recalcular una comisión'; end if;
  select * into o from public.ventas_oportunidad where id = p_op;
  if not found then raise exception 'No existe la oportunidad'; end if;
  -- Importe final = línea del vehículo de la factura × (1 + IVA) (Jose 20/12/2026)
  if o.factura_bc_no is not null then
    imp := public.ventas_factura_importe_vehiculo(o.factura_bc_no);
    if imp is not null and imp is distinct from o.importe_final then
      update public.ventas_oportunidad set importe_final = imp where id = p_op;
      insert into public.ventas_historial (oportunidad_id, autor_email, campo, valor_anterior, valor_nuevo)
      values (p_op, coalesce(public.ventas_email(), 'sistema'), 'importe_final_recalculado', o.importe_final::text, imp::text);
    end if;
  end if;
  d := public.ventas_comision_interna(p_op);
  if not coalesce((d ->> 'aplica')::boolean, false) then return d; end if;
  insert into public.ventas_comision (oportunidad_id, responsable_email, vehiculo_bc_no, fecha, comision_total, detalle, calculada_at)
  values (p_op, o.responsable_email, o.vehiculo_bc_no, (d ->> 'transmision')::date, (d ->> 'comision_total')::numeric, d, now())
  on conflict (oportunidad_id) do update set responsable_email = excluded.responsable_email, vehiculo_bc_no = excluded.vehiculo_bc_no,
    fecha = excluded.fecha, comision_total = excluded.comision_total, detalle = excluded.detalle, calculada_at = now();
  insert into public.ventas_historial (oportunidad_id, autor_email, campo, valor_nuevo)
  values (p_op, coalesce(public.ventas_email(), 'sistema'), 'comision_recalculada', d ->> 'comision_total');
  return d;
end $$;
revoke execute on function public.ventas_comision_recalcular(uuid) from public, anon;
grant execute on function public.ventas_comision_recalcular(uuid) to authenticated;

-- ---------------------------------------------------------------- 3. Simulación y cuadro: tampoco con el interruptor apagado
create or replace function public.ventas_comision_simular(p_op uuid, p_precio_sin_iva numeric, p_vehiculo text)
 returns jsonb language plpgsql stable security definer set search_path to 'public'
as $$
declare resp text;
begin
  select responsable_email into resp from public.ventas_oportunidad where id = p_op;
  if auth.uid() is null or not (coalesce((select public.mi_rol()) = 'admin', false) or (select public.ventas_es_gestor())
                                or (lower(resp) = public.ventas_email() and (select public.mi_rol()) = 'comercial')) then
    return jsonb_build_object('aplica', false, 'motivo', 'Solo el comercial responsable, los gestores y el admin ven la comisión');
  end if;
  if not public.ventas_comisiones_visibles() then
    return jsonb_build_object('aplica', false, 'oculta', true, 'motivo', 'Comisiones en revisión: de momento solo las ve Dirección');
  end if;
  return public.ventas_comision_calc(p_op, p_precio_sin_iva, p_vehiculo);
end $$;

-- Comisión estimada de cada mes del cuadro de alquiler: vacía si están ocultas
create or replace function public.ventas_comision_mes(p_par jsonb, p_calc jsonb)
 returns numeric language sql stable security definer set search_path to 'public'
as $$
  select case when public.ventas_comisiones_visibles() then
         round(coalesce((p_calc ->> 'neto')::numeric, 0) * (p_par ->> 'comision_base')::numeric
         + coalesce((select t.importe from public.ventas_comision_tramo t
                      where t.tipo_comprador = case when p_calc ->> 'tipo' = 'particular' then 'particular' else 'exento' end
                        and t.mes_desde <= (p_calc ->> 'n')::int and (t.mes_hasta is null or t.mes_hasta >= (p_calc ->> 'n')::int)
                      order by t.mes_desde desc limit 1), 0), 2) end
$$;
