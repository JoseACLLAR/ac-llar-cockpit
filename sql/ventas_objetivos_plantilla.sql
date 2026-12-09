-- ======================================================================
-- CRM de ventas AC-LLAR · sql/ventas_objetivos_plantilla.sql
-- Plantilla de objetivos de dirección · temporada 2026/27 (1 sep 2026 – 31 ago 2027)
-- Dónde: SQL Editor del sandbox (y en producción cuando toque). Solo INSERT en ventas_objetivo.
--
-- Crea una fila por mes y tipo de vehículo con 0 unidades (toda la empresa).
-- Después, los números se ponen en Table Editor → ventas_objetivo → columna «unidades».
-- O bien edita aquí los números de la tabla de abajo antes de ejecutar.
-- Se puede ejecutar varias veces: no duplica ni pisa lo que ya esté puesto.
-- Para otra temporada, cambia el año de inicio (2026) en la línea marcada.
-- ======================================================================

insert into public.ventas_objetivo (mes, tipo_vehiculo_id, unidades)
select (make_date(2026, 9, 1) + (m.n || ' month')::interval)::date,   -- ← año de inicio de la temporada
       c.id,
       case c.nombre                       -- unidades por mes de cada tipo (cámbialas si quieres)
         when 'Nuevo'            then 0
         when 'Alquiler'         then 0
         when 'Ocasión'          then 0
         when 'Gestión de venta' then 0
         else 0 end
  from generate_series(0, 11) as m(n)
  cross join public.ventas_catalogo c
 where c.lista = 'estado_vehiculo' and c.activo
on conflict on constraint ventas_objetivo_unico do nothing;

-- Comprobación: 12 meses × tipos activos
select to_char(o.mes, 'YYYY-MM') as mes, c.nombre as tipo, o.unidades
  from public.ventas_objetivo o join public.ventas_catalogo c on c.id = o.tipo_vehiculo_id
 order by o.mes, c.orden;
