-- ======================================================================
-- CRM de ventas AC-LLAR · script SANDBOX 67 (= sección 53 de sql/ventas.sql)
-- SOLO SANDBOX, SQL Editor. 24/12/2026. Requiere los scripts anteriores (hasta 66).
-- ======================================================================
-- ---------------------------------------------------------------- Pack de accesorios en el borrador de oferta
-- (Jose 24/12/2026, parte 2 de la oferta). Sustituye las líneas «accesorio» de un borrador y recalcula sus totales.
-- Margen SOBRE VENTA (decisión de Jose 24/12/2026): precio sin IVA = coste ÷ (1 − %) + horas × tarifa (las horas sin margen);
-- coste = coste + horas × coste hora. IVA 21 %. Con permisos del usuario (security invoker): RLS de los borradores.
-- Solo crea una función nueva; no toca tablas ni datos de otros.
create or replace function public.ventas_oferta_borrador_accesorios(p_conf uuid, p_lineas jsonb)
 returns jsonb language plpgsql security invoker set search_path to 'public'
as $$
declare c public.ventas_oferta_conf; x jsonb; i int := 0;
        v_mat numeric; v_hs numeric; v_pct numeric; v_tar numeric; v_ch numeric; v_cant numeric; v_pr numeric; v_co numeric;
begin
  select * into c from public.ventas_oferta_conf where id = p_conf;
  if not found then raise exception 'Borrador no encontrado'; end if;
  if c.estado <> 'borrador' then raise exception 'Ese borrador ya no se puede cambiar.'; end if;
  if not (((select public.mi_rol()) in ('admin','comercial') and public.ventas_puede_editar(c.oportunidad_id)) or (select public.ventas_es_gestor())) then
    raise exception 'No puedes cambiar este borrador.'; end if;
  if p_lineas is not null and jsonb_typeof(p_lineas) <> 'array' then raise exception 'Líneas del pack no válidas'; end if;
  delete from public.ventas_oferta_conf_linea where conf_id = p_conf and tipo = 'accesorio';
  for x in select value from jsonb_array_elements(coalesce(p_lineas, '[]'::jsonb)) loop
    i := i + 1;
    v_mat := nullif(x ->> 'coste', '')::numeric; v_hs := coalesce(nullif(x ->> 'horas', '')::numeric, 0);
    v_pct := nullif(x ->> 'pct', '')::numeric; v_tar := nullif(x ->> 'tarifa_hora', '')::numeric;
    v_ch := nullif(x ->> 'coste_hora', '')::numeric; v_cant := coalesce(nullif(x ->> 'cantidad', '')::numeric, 1);
    if v_mat is null or v_mat < 0 or v_pct is null or v_pct < 0 or v_pct >= 1 or v_hs < 0
       or v_tar is null or v_tar < 0 or v_ch is null or v_ch < 0 or v_cant <= 0 then
      raise exception 'Línea % del pack sin datos válidos (coste, horas o %% de margen)', coalesce(nullif(x ->> 'bc_no', ''), i::text);
    end if;
    v_co := round(v_mat + v_hs * v_ch, 2);
    v_pr := round(v_mat / (1 - v_pct) + v_hs * v_tar, 2);
    insert into public.ventas_oferta_conf_linea (conf_id, orden, tipo, bc_no, descripcion, cantidad, coste, horas, coste_hora,
                                                 coste_soportado, precio_con_iva, precio_sin_iva, margen, detalle)
    values (p_conf, 100 + i, 'accesorio', left(nullif(x ->> 'bc_no', ''), 30), left(x ->> 'descripcion', 250), v_cant, v_mat, v_hs, v_ch,
            v_co, round(v_pr * 1.21, 2), v_pr, v_pr - v_co,
            jsonb_build_object('pct', v_pct, 'tarifa_hora', v_tar, 'coste_hora', v_ch, 'iva', 0.21, 'margen_sobre', 'venta'));
  end loop;
  update public.ventas_oferta_conf o set
    total_con_iva = (select sum(l.precio_con_iva * l.cantidad) from public.ventas_oferta_conf_linea l where l.conf_id = o.id),
    total_sin_iva = (select sum(l.precio_sin_iva * l.cantidad) from public.ventas_oferta_conf_linea l where l.conf_id = o.id),
    margen = (select sum(l.margen * l.cantidad) from public.ventas_oferta_conf_linea l where l.conf_id = o.id)
   where o.id = p_conf;
  return jsonb_build_object('id', p_conf, 'lineas', i);
end $$;
revoke execute on function public.ventas_oferta_borrador_accesorios(uuid, jsonb) from public, anon;
grant execute on function public.ventas_oferta_borrador_accesorios(uuid, jsonb) to authenticated;
