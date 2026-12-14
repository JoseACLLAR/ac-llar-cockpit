-- ======================================================================
-- CRM de ventas AC-LLAR · sql/ventas_sandbox_34_programar_sync.sql
-- SANDBOX, SQL Editor. Ejecutar DESPUÉS del script 33. Repetible.
-- Qué hace (Jose 14/12/2026): ejecuta la Edge Function ventas-bc-sync UNA VEZ AL DÍA, a las 05:00 UTC
--   (06:00 en invierno y 07:00 en verano, hora de España), con pg_cron + pg_net.
-- La URL del proyecto y la clave x-guard NO van en este archivo (el repo es público): se guardan antes en el
--   Vault de Supabase con el PASO A, que se ejecuta aparte escribiendo los valores a mano y no se guarda en ningún sitio.
-- Qué toca: activa las extensiones pg_net y pg_cron EN EL SANDBOX (proyecto propio de Jose) y crea una tarea
--   programada con nombre propio «ventas-bc-sync-diario». Nada del cockpit, de bc_* ni de BC.
-- ======================================================================

-- PASO A (UNA SOLA VEZ, aparte, sin guardar la consulta). Sustituye lo que va entre < > y ejecútalo:
--   select vault.create_secret('<https://xxxx.supabase.co>', 'ventas_sync_url');
--   select vault.create_secret('<clave x-guard>', 'ventas_sync_guard');
-- Si ya existían y quieres cambiarlos: select vault.update_secret(id, '<nuevo valor>') con el id de vault.secrets.

-- PASO B: este script
create extension if not exists pg_net;
create extension if not exists pg_cron;

do $$
begin
  if (select count(*) from vault.decrypted_secrets where name in ('ventas_sync_url', 'ventas_sync_guard')) < 2 then
    raise exception 'Faltan los secretos ventas_sync_url y ventas_sync_guard en el Vault: ejecuta antes el PASO A';
  end if;
end $$;

select cron.schedule('ventas-bc-sync-diario', '0 5 * * *', $job$
  select net.http_post(
    url     := (select decrypted_secret from vault.decrypted_secrets where name = 'ventas_sync_url') || '/functions/v1/ventas-bc-sync',
    headers := jsonb_build_object('Content-Type', 'application/json',
                                  'x-guard', (select decrypted_secret from vault.decrypted_secrets where name = 'ventas_sync_guard')),
    body    := '{}'::jsonb,
    timeout_milliseconds := 150000)
$job$);

-- Comprobar: select jobname, schedule, active from cron.job where jobname = 'ventas-bc-sync-diario';
-- Resultado de cada ejecución: select * from ventas_sync_estado;  (ultimo_ok, ultimo_error)
-- Para pararla: select cron.unschedule('ventas-bc-sync-diario');
