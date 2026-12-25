-- ======================================================================
-- CRM de ventas AC-LLAR · script SANDBOX 90 (= sección 72 de sql/ventas.sql)
-- SOLO SANDBOX, SQL Editor. 26/12/2026. Requiere el script 84.
-- ======================================================================
-- WHATSAPP DEL CHATBOT EN «ENTRADAS» (Jose 25/12/2026: «lo podríamos meter en este paquete»):
--  · El chatbot de WhatsApp avisa por correo a otro buzón, con teléfono, nombre, procedencia y un resumen de la
--    conversación. La misma Edge Function (ventas-entrada-correo) lee los dos buzones y guarda aquí las de venta.
--  · Misma bandeja común y mismas reglas que las de la web. Las de alquiler y taller las aparta la Edge Function.
-- Solo toca objetos propios del script 84 (tabla ventas_entrada y dos de sus funciones). Se puede repetir.
-- ======================================================================

alter table public.ventas_entrada add column if not exists prioridad smallint;   -- la que pone el chatbot (5 = más interés)

-- 1. CARGA CON ORIGEN (solo service_role). Cada origen lleva su propio estado de lectura en ventas_sync_estado.
create or replace function public.ventas_entradas_cargar(p_filas jsonb, p_origen text)
 returns jsonb language plpgsql security definer set search_path to 'public'
as $$
declare n int; v_leidos int := jsonb_array_length(coalesce(p_filas, '[]'::jsonb)); v_clave text;
begin
  v_clave := case p_origen when 'web' then 'correo_web' when 'whatsapp' then 'correo_whatsapp' end;
  if v_clave is null then raise exception 'Origen de entrada desconocido: %', p_origen; end if;
  insert into public.ventas_entrada (origen, ref, recibido_at, pagina, de_vehiculo, vehiculo_txt, nombre, telefono, email, provincia,
                                     localidad, cp, mensaje, leido, prioridad)
  select p_origen, e ->> 'ref', (e ->> 'recibido_at')::timestamptz, left(e ->> 'pagina', 500), coalesce((e ->> 'de_vehiculo')::boolean, false),
         left(e ->> 'vehiculo_txt', 200), left(e ->> 'nombre', 200), left(e ->> 'telefono', 60), left(e ->> 'email', 200),
         left(e ->> 'provincia', 100), left(e ->> 'localidad', 100), left(e ->> 'cp', 20), left(e ->> 'mensaje', 8000),
         coalesce((e ->> 'leido')::boolean, false), case when e ->> 'prioridad' ~ '^\d{1,2}$' then (e ->> 'prioridad')::smallint end
    from jsonb_array_elements(coalesce(p_filas, '[]'::jsonb)) e
   where nullif(trim(e ->> 'ref'), '') is not null and (e ->> 'recibido_at') is not null
  on conflict (ref) do nothing;
  get diagnostics n = row_count;
  insert into public.ventas_sync_estado as s (clave, ultimo_ok, ultimo_intento, ultimo_error, detalle)
  values (v_clave, now(), now(), null, jsonb_build_object('leidos', v_leidos, 'nuevos', n))
  on conflict (clave) do update set ultimo_ok = now(), ultimo_intento = now(), ultimo_error = null, detalle = excluded.detalle;
  return jsonb_build_object('leidos', v_leidos, 'nuevos', n);
end $$;
revoke execute on function public.ventas_entradas_cargar(jsonb, text) from public, anon, authenticated;
grant execute on function public.ventas_entradas_cargar(jsonb, text) to service_role;

-- 2. AÑADIR a una oportunidad abierta: el texto de la actividad dice por dónde llegó cada solicitud.
create or replace function public.ventas_entrada_anadir(p_ids uuid[], p_op uuid)
 returns void language plpgsql security definer set search_path to 'public'
as $$
declare txt text; v_nota text;
begin
  perform public.ventas_entrada_coger(p_ids);
  if not exists (select 1 from public.ventas_oportunidad o join public.ventas_fase f on f.id = o.fase_id
                  where o.id = p_op and not o.anulada and f.tipo in ('abierta', 'aplazada')) then
    raise exception 'Esa oportunidad ya no está abierta'; end if;
  select string_agg(case e.origen when 'whatsapp' then 'WhatsApp, resumen del chatbot (' else 'Solicitud por la web (' end
                    || to_char(e.recibido_at at time zone 'Europe/Madrid', 'DD/MM/YYYY HH24:MI') || ')'
                    || coalesce(' · ' || e.vehiculo_txt, '') || ': ' || coalesce(nullif(trim(e.mensaje), ''), '(sin mensaje)'),
                    E'\n\n' order by e.recibido_at),
         case (array_agg(e.origen order by e.recibido_at desc))[1] when 'whatsapp' then 'Contestar el WhatsApp' else 'Contestar la solicitud de la web' end
    into txt, v_nota
    from public.ventas_entrada e where e.id = any(p_ids);
  insert into public.ventas_actividad (oportunidad_id, autor_email, comentario, fecha_proxima_accion, proxima_nota)
  values (p_op, public.ventas_email(), txt, now(), v_nota);
  perform public.ventas_entrada_enlazar(p_ids, p_op);
end $$;
revoke execute on function public.ventas_entrada_anadir(uuid[], uuid) from public, anon;
grant execute on function public.ventas_entrada_anadir(uuid[], uuid) to authenticated;
