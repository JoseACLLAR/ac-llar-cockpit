-- ======================================================================
-- CRM de ventas AC-LLAR · script SANDBOX 70 (= sección 56 de sql/ventas.sql)
-- SOLO SANDBOX, SQL Editor. 24/12/2026. Requiere los scripts anteriores (hasta 69).
-- ======================================================================
-- FLUJO NUEVO DE OFERTA, PARTE 1: CÁLCULO VIVO (plan revisado por Jose el 24/12/2026,
-- https://claude.ai/artifact/R2dJVc7V2vpcUk3GGXbjd3).
--  · Cada oportunidad tiene UN solo cálculo (el borrador de oferta), que se abre desde «Vehículo y precio».
--    Si hay varios borradores antiguos, el cálculo es el más reciente.
--  · Mano de obra del vehículo (Jose 24/12/2026): va como LÍNEA propia del producto BC «MOTALLER», que en el CRM se
--    llama «Mano de obra taller». Cantidad = horas; precio = tarifa hora al cliente (Parámetros, editable); coste =
--    coste hora (Parámetros, editable). Casilla «Se cobra», marcada por defecto: si se desmarca, el precio de la línea
--    es 0 (va incluida) y su coste sigue contando. Las horas siguen grabándose en la oportunidad (mo_horas_vehiculo,
--    mo_coste_hora) como hasta ahora, así que la comisión las sigue tratando como coste.
--  · La línea del vehículo ya no lleva dentro el coste de las horas (iría duplicado con la línea de mano de obra).
--
-- Solo toca objetos del CRM de ventas (prefijo ventas_): amplía la lista de tipos de línea de su propia tabla de
-- borradores y crea una función nueva. No toca tablas ni datos ajenos. Se puede repetir.
-- ======================================================================

-- ---------------------------------------------------------------- 1. Tipo de línea «mano_obra»
alter table public.ventas_oferta_conf_linea drop constraint if exists ventas_oferta_conf_linea_tipo_check;
alter table public.ventas_oferta_conf_linea add constraint ventas_oferta_conf_linea_tipo_check
  check (tipo in ('vehiculo', 'mano_obra', 'accesorio', 'texto', 'iedmt'));

-- ---------------------------------------------------------------- 2. Guardar el cálculo (vehículo + mano de obra taller)
-- Llama a ventas_oferta_borrador_guardar (script 62) para el vehículo y el precio, y después:
--   · saca de la línea del vehículo el coste de las horas;
--   · pone la línea «Mano de obra taller» (MOTALLER) si hay horas;
--   · recalcula los totales del borrador.
-- Sin p_conf, usa el borrador más reciente de la oportunidad (un solo cálculo por oportunidad).
-- Con permisos del usuario (security invoker): RLS de la oportunidad y de los borradores.
create or replace function public.ventas_oferta_calculo_guardar(p_op uuid, p_conf uuid, p_vehiculo text, p_precio_con_iva numeric,
                                                                p_horas numeric, p_coste_hora numeric, p_tarifa_hora numeric,
                                                                p_cobra_mo boolean, p_notas text)
 returns jsonb language plpgsql security invoker set search_path to 'public'
as $$
declare v_conf uuid := p_conf; g jsonb; l jsonb; v_hs numeric; v_ch numeric; v_tar numeric; v_cobra boolean; v_mo numeric; v_pr numeric;
begin
  if v_conf is null then
    select c.id into v_conf from public.ventas_oferta_conf c
     where c.oportunidad_id = p_op and c.estado = 'borrador' order by c.updated_at desc, c.created_at desc limit 1;
  end if;
  g := public.ventas_oferta_borrador_guardar(p_op, v_conf, p_vehiculo, p_precio_con_iva, p_horas, p_coste_hora, p_notas);
  v_conf := (g ->> 'id')::uuid;
  l := g -> 'linea';
  v_hs := coalesce((l ->> 'horas')::numeric, 0);
  v_ch := coalesce((l ->> 'coste_hora')::numeric, 0);
  v_mo := coalesce((l ->> 'mo_coste')::numeric, 0);
  v_cobra := coalesce(p_cobra_mo, true);
  v_tar := coalesce(p_tarifa_hora, (public.ventas_param() ->> 'mo_tarifa_hora')::numeric, 45);
  if v_hs < 0 or v_ch < 0 or v_tar < 0 then raise exception 'Horas, coste hora o tarifa hora no válidos'; end if;
  v_pr := case when v_cobra then v_tar else 0 end;
  -- La línea del vehículo, sin el coste de las horas (va en su propia línea)
  update public.ventas_oferta_conf_linea set
    coste_soportado = coste_soportado - v_mo, margen = margen + v_mo, horas = null, coste_hora = null,
    detalle = coalesce(detalle, '{}'::jsonb) || jsonb_build_object('mo_en_linea_propia', true)
   where conf_id = v_conf and tipo = 'vehiculo';
  delete from public.ventas_oferta_conf_linea where conf_id = v_conf and tipo = 'mano_obra';
  if v_hs > 0 then
    insert into public.ventas_oferta_conf_linea (conf_id, orden, tipo, bc_no, descripcion, cantidad, coste, horas, coste_hora,
                                                 coste_soportado, precio_con_iva, precio_sin_iva, margen, detalle)
    values (v_conf, 1, 'mano_obra', 'MOTALLER', 'Mano de obra taller', v_hs, v_ch, v_hs, v_ch,
            v_ch, round(v_pr * 1.21, 2), v_pr, v_pr - v_ch,
            jsonb_build_object('se_cobra', v_cobra, 'tarifa_hora', v_tar, 'coste_hora', v_ch, 'iva', 0.21));
  end if;
  update public.ventas_oferta_conf c set
    total_con_iva = (select sum(x.precio_con_iva * x.cantidad) from public.ventas_oferta_conf_linea x where x.conf_id = c.id),
    total_sin_iva = (select sum(x.precio_sin_iva * x.cantidad) from public.ventas_oferta_conf_linea x where x.conf_id = c.id),
    margen = (select sum(x.margen * x.cantidad) from public.ventas_oferta_conf_linea x where x.conf_id = c.id)
   where c.id = v_conf;
  return jsonb_build_object('id', v_conf, 'linea', l, 'mano_obra', jsonb_build_object('horas', v_hs, 'tarifa_hora', v_tar, 'coste_hora', v_ch, 'se_cobra', v_cobra));
end $$;
revoke execute on function public.ventas_oferta_calculo_guardar(uuid, uuid, text, numeric, numeric, numeric, numeric, boolean, text) from public, anon;
grant execute on function public.ventas_oferta_calculo_guardar(uuid, uuid, text, numeric, numeric, numeric, numeric, boolean, text) to authenticated;
