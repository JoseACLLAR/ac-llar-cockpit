-- ======================================================================
-- CRM de ventas AC-LLAR · script SANDBOX 92. SQL Editor. 26/12/2026. Repetible.
-- Requiere el script 90, la Edge Function ventas-entrada-correo desplegada con sus secretos y el PASO A del script 34
-- (URL y clave x-guard en el Vault; aquí no van porque el repo es público).
-- ======================================================================
-- Qué hace (Jose 25/12/2026): lee cada 5 minutos los buzones de la web y del chatbot y guarda las solicitudes nuevas en
-- la bandeja «Entradas». Solo crea una tarea con nombre propio. Nada del cockpit.
-- ======================================================================
do $$
begin
  if (select count(*) from vault.decrypted_secrets where name in ('ventas_sync_url', 'ventas_sync_guard')) < 2 then
    raise exception 'Faltan los secretos ventas_sync_url y ventas_sync_guard en el Vault: ejecuta antes el PASO A del script 34';
  end if;
end $$;

select cron.schedule('ventas-entrada-correo-5min', '*/5 * * * *', $job$
  select net.http_post(
    url     := (select decrypted_secret from vault.decrypted_secrets where name = 'ventas_sync_url') || '/functions/v1/ventas-entrada-correo',
    headers := jsonb_build_object('Content-Type', 'application/json',
                                  'x-guard', (select decrypted_secret from vault.decrypted_secrets where name = 'ventas_sync_guard')),
    body    := '{}'::jsonb,
    timeout_milliseconds := 60000)
$job$);

-- Resultado de cada lectura: select * from public.ventas_sync_estado where clave in ('correo_web', 'correo_whatsapp');
-- Para pararla: select cron.unschedule('ventas-entrada-correo-5min');
