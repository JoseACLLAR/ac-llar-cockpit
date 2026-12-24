-- ======================================================================
-- CRM de ventas AC-LLAR · script SANDBOX 68 (= sección 54 de sql/ventas.sql)
-- SOLO SANDBOX, SQL Editor. 24/12/2026. Requiere los scripts anteriores (hasta 67).
-- ======================================================================
-- ---------------------------------------------------------------- Textos adicionales en el borrador de oferta
-- (Jose 24/12/2026). Los textos adicionales de BC (página CRM_TEXTOS, 387) van como comentario debajo de cada producto
-- que los tenga. Sustituye las líneas «texto» de un borrador. Cada texto se coloca con el mismo «orden» que su producto
-- (vehículo 0, accesorios 101, 102…) y detalle {padre, n}: al mostrarlo o enviarlo a BC se ordena por orden, producto
-- antes que texto y n. Sin precio: no cambia los totales. Con permisos del usuario (security invoker): RLS de los borradores.
-- Solo crea una función nueva; no toca tablas ni datos de otros.
create or replace function public.ventas_oferta_borrador_textos(p_conf uuid, p_lineas jsonb)
 returns jsonb language plpgsql security invoker set search_path to 'public'
as $$
declare c public.ventas_oferta_conf; x jsonb; i int := 0; v_padre text; v_txt text; v_orden int;
begin
  select * into c from public.ventas_oferta_conf where id = p_conf;
  if not found then raise exception 'Borrador no encontrado'; end if;
  if c.estado <> 'borrador' then raise exception 'Ese borrador ya no se puede cambiar.'; end if;
  if not (((select public.mi_rol()) in ('admin','comercial') and public.ventas_puede_editar(c.oportunidad_id)) or (select public.ventas_es_gestor())) then
    raise exception 'No puedes cambiar este borrador.'; end if;
  if p_lineas is not null and jsonb_typeof(p_lineas) <> 'array' then raise exception 'Textos no válidos'; end if;
  delete from public.ventas_oferta_conf_linea where conf_id = p_conf and tipo = 'texto';
  for x in select value from jsonb_array_elements(coalesce(p_lineas, '[]'::jsonb)) loop
    v_padre := nullif(trim(x ->> 'bc_no'), ''); v_txt := nullif(trim(x ->> 'texto'), '');
    if v_padre is null or v_txt is null then continue; end if;
    select l.orden into v_orden from public.ventas_oferta_conf_linea l
     where l.conf_id = p_conf and l.tipo in ('vehiculo', 'accesorio') and l.bc_no = v_padre order by l.orden limit 1;
    if v_orden is null then continue; end if;   -- su producto ya no está en el borrador
    i := i + 1;
    insert into public.ventas_oferta_conf_linea (conf_id, orden, tipo, bc_no, descripcion, cantidad, detalle)
    values (p_conf, v_orden, 'texto', left(v_padre, 30), left(v_txt, 250), 1, jsonb_build_object('padre', v_padre, 'n', i));
  end loop;
  return jsonb_build_object('id', p_conf, 'textos', i);
end $$;
revoke execute on function public.ventas_oferta_borrador_textos(uuid, jsonb) from public, anon;
grant execute on function public.ventas_oferta_borrador_textos(uuid, jsonb) to authenticated;
