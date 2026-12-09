-- ======================================================================
-- CRM de ventas AC-LLAR · sql/ventas_sandbox_03_estado_vehiculo.sql
-- SOLO SANDBOX («AC-LLAR Sandbox CRM»), SQL Editor. Decisión de Jose 09/12/2026:
-- en «Estado del vehículo» se quitan «Indiferente» y «Desconocido».
--
-- Qué hace: los DESACTIVA (activo = false) en ventas_catalogo. No borra nada:
-- los catálogos no se borran, se desactivan, y así se conserva lo que ya los use.
-- Solo toca la tabla nueva ventas_catalogo; nada existente del cockpit.
-- En producción no hace falta: sql/ventas_catalogos_propuesta.sql ya no los carga.
-- ======================================================================

update public.ventas_catalogo
   set activo = false
 where lista = 'estado_vehiculo'
   and nombre in ('Indiferente', 'Desconocido');

-- Comprobación: deben salir 4 activos (Nuevo, Ocasión, Exalquiler, Gestión de venta)
select nombre, activo from public.ventas_catalogo where lista = 'estado_vehiculo' order by orden;
