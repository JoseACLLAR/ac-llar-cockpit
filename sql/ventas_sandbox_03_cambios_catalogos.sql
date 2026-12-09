-- ======================================================================
-- CRM de ventas AC-LLAR · sql/ventas_sandbox_03_cambios_catalogos.sql
-- SOLO SANDBOX («AC-LLAR Sandbox CRM»), SQL Editor. Cambios pedidos por Jose el 09/12/2026.
-- Se puede ejecutar más de una vez sin problema.
--
-- Qué toca: SOLO tablas nuevas del CRM (ventas_catalogo, ventas_accion, ventas_ficha).
-- Nada del cockpit existente. No borra filas: lo que sobra se DESACTIVA (activo = false),
-- así se conserva lo que ya lo use.
-- Excepción (avisada): la parte 5 quita la columna «observaciones» de ventas_ficha,
-- tabla nueva del CRM, por petición de Jose. Lo que hubiera escrito en esa columna se pierde.
--
-- En producción no hace falta este script: sql/ventas.sql y sql/ventas_catalogos_propuesta.sql
-- ya llevan estos cambios.
-- ======================================================================

-- 1. ESTADO DEL VEHÍCULO: fuera «Indiferente» y «Desconocido»; «Exalquiler» pasa a «Alquiler», detrás de Nuevo
update public.ventas_catalogo set activo = false
 where lista = 'estado_vehiculo' and nombre in ('Indiferente', 'Desconocido');
update public.ventas_catalogo set nombre = 'Alquiler'
 where lista = 'estado_vehiculo' and nombre = 'Exalquiler';
update public.ventas_catalogo c set orden = v.orden
  from (values ('Nuevo',1),('Alquiler',2),('Ocasión',3),('Gestión de venta',4)) as v(nombre, orden)
 where c.lista = 'estado_vehiculo' and c.nombre = v.nombre;

-- 2. RESULTADO DEL CONTACTO: se añade «Se lo está pensando» y se ordena según el proceso de venta
insert into public.ventas_catalogo (lista, nombre, orden)
select 'resultado_contacto', 'Se lo está pensando', 8
 where not exists (select 1 from public.ventas_catalogo where lista = 'resultado_contacto' and nombre = 'Se lo está pensando');
update public.ventas_catalogo c set orden = v.orden
  from (values ('Contactado',1),('No responde',2),('Solicita información',3),('Visita concertada',4),
               ('Pendiente valoración vehículo',5),('Pendiente financiación',6),('Solicita oferta',7),
               ('Se lo está pensando',8),('No interesado actualmente',9)) as v(nombre, orden)
 where c.lista = 'resultado_contacto' and c.nombre = v.nombre;

-- 3. ACCIONES: fuera «Preparar oferta», «Concertar prueba», «Realizar prueba», «Seguimiento oferta» y «Concertar visita»
--    («Realizar visita» ya existe); «Seguimiento de pedido» pasa a «Realizar pedido»
update public.ventas_accion set activo = false
 where nombre in ('Preparar oferta', 'Concertar prueba', 'Realizar prueba', 'Seguimiento oferta', 'Concertar visita');
update public.ventas_accion set nombre = 'Realizar pedido'
 where nombre = 'Seguimiento de pedido'
   and not exists (select 1 from public.ventas_accion where nombre = 'Realizar pedido');

-- 4. ACCIONES en orden lógico del proceso de venta (las desactivadas, al final)
update public.ventas_accion a set orden = v.orden
  from (values ('Llamar',1),('WhatsApp',2),('Correo electrónico',3),('Enviar información',4),
               ('Realizar visita',5),('Valorar vehículo usado',6),('Consultar financiación',7),
               ('Enviar oferta',8),('Esperar decisión',9),
               ('Realizar pedido',10),('Reactivar más adelante',11),('Otros',12)) as v(nombre, orden)
 where a.nombre = v.nombre;
update public.ventas_accion set orden = 90 + orden where not activo and orden < 90;

-- 5. FICHA: quitar la columna «observaciones», que ya no se usa (petición de Jose)
alter table public.ventas_ficha drop column if exists observaciones;

-- COMPROBACIÓN: revisa las tres listas
select 'estado' as lista, nombre, orden, activo from public.ventas_catalogo where lista = 'estado_vehiculo'
union all
select 'resultado', nombre, orden, activo from public.ventas_catalogo where lista = 'resultado_contacto'
union all
select 'accion', nombre, orden, activo from public.ventas_accion
order by 1, 4 desc, 3;
