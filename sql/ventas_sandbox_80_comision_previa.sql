-- Script 80 (sandbox) · Comisión al momento, sin guardar el cálculo (Jose 24/12/2026: «si quito descuentos no actualiza las comisiones»)
-- Solo crea una función nueva. No cambia tablas ni datos: hace el mismo guardado que «Guardar el cálculo» dentro de un
-- bloque que se deshace siempre al final, calcula la comisión con ventas_comision_simular y devuelve el resultado.
-- Vale para nuevos, ocasión y alquiler (usa las mismas funciones que el guardado). Permisos: los del usuario (security invoker).
create or replace function public.ventas_comision_previa(p_op uuid, p_estado jsonb)
 returns jsonb language plpgsql security invoker set search_path to 'public'
as $$
declare res jsonb; g jsonb; v_conf uuid;
begin
  if p_op is null or p_estado is null then raise exception 'Faltan datos'; end if;
  begin
    g := public.ventas_precio_calculo_guardar(p_op, nullif(p_estado ->> 'conf', '')::uuid, p_estado ->> 'vehiculo', 0,
           nullif(p_estado ->> 'coste_hora', '')::numeric, nullif(p_estado ->> 'tarifa_hora', '')::numeric,
           coalesce((p_estado ->> 'cobra_mo')::boolean, true), null);
    v_conf := (g ->> 'id')::uuid;
    perform public.ventas_oferta_borrador_accesorios(v_conf, coalesce(p_estado -> 'accesorios', '[]'::jsonb));
    if p_estado ? 'iedmt_ccaa' then
      update public.ventas_oportunidad set iedmt_ccaa = p_estado ->> 'iedmt_ccaa', iedmt_situacion = p_estado ->> 'iedmt_situacion'
       where id = p_op and (iedmt_ccaa is distinct from p_estado ->> 'iedmt_ccaa' or iedmt_situacion is distinct from p_estado ->> 'iedmt_situacion');
    end if;
    perform public.ventas_precio_calculo_cerrar(v_conf, nullif(p_estado ->> 'dto_eur', '')::numeric, nullif(p_estado ->> 'dto_pct', '')::numeric);
    res := public.ventas_comision_simular(p_op, null, null);
    -- Se deshace todo lo de este bloque (cálculo, precio de la oportunidad, historial): solo queda el resultado
    raise exception using errcode = 'VP080', message = 'previa';
  exception when sqlstate 'VP080' then
    null;
  end;
  return coalesce(res, '{}'::jsonb) || jsonb_build_object('previa', true);
end $$;
revoke execute on function public.ventas_comision_previa(uuid, jsonb) from public, anon;
grant execute on function public.ventas_comision_previa(uuid, jsonb) to authenticated;
