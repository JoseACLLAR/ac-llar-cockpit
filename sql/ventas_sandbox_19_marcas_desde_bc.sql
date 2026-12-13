-- ======================================================================
-- CRM de ventas AC-LLAR · sql/ventas_sandbox_19_marcas_desde_bc.sql
-- SOLO SANDBOX, SQL Editor. Ejecutar DESPUÉS del script 18. Repetible.
-- Qué hace (Jose 13/12/2026): las marcas de los vehículos nuevos de BC que no están en la lista de marcas del CRM
--   se crean solas (antes solo se avisaba). Después entran sus modelos como hasta ahora.
-- Qué toca: SOLO nuestra función ventas_modelos_desde_bc (devuelve además «marcas_nuevas»). Nada del cockpit ni de bc_*.
-- ======================================================================

create or replace function public.ventas_modelos_desde_bc()
 returns jsonb
 language plpgsql
 security definer
 set search_path to 'public'
as $$
declare n integer := 0; m integer := 0; sin_marca jsonb;
begin
  if public.ventas_email() is not null
     and (select public.mi_rol()) is distinct from 'admin' and (select public.mi_rol()) is distinct from 'comercial'
     and not public.ventas_es_gestor() then
    raise exception 'Sin permiso';
  end if;
  -- Marcas nuevas de BC: se crean solas en la lista de marcas (Jose 13/12/2026). Una marca desactivada no se reactiva.
  insert into public.ventas_catalogo (lista, nombre, orden)
  select distinct on (public.ventas_clave(p.marca)) 'marca', trim(p.marca), 100
    from public.ventas_bc_producto p
   where lower(trim(coalesce(p.tipo, ''))) = 'nuevo' and public.ventas_clave(p.marca) is not null
     and not exists (select 1 from public.ventas_catalogo c
                      where c.lista = 'marca' and public.ventas_clave(c.nombre) = public.ventas_clave(p.marca))
   order by public.ventas_clave(p.marca), p.marca
  on conflict (lista, nombre) do nothing;
  get diagnostics m = row_count;
  insert into public.ventas_modelo (marca_id, nombre, orden, origen)
  select distinct on (c.id, public.ventas_clave(p.modelo)) c.id, trim(p.modelo), 100, 'bc'
    from public.ventas_bc_producto p
    join public.ventas_catalogo c on c.lista = 'marca' and public.ventas_clave(c.nombre) = public.ventas_clave(p.marca)
   where lower(trim(coalesce(p.tipo, ''))) = 'nuevo'
     and public.ventas_clave(p.modelo) is not null
     and not exists (select 1 from public.ventas_modelo m
                      where m.marca_id = c.id and public.ventas_clave(m.nombre) = public.ventas_clave(p.modelo))
   order by c.id, public.ventas_clave(p.modelo), p.modelo;
  get diagnostics n = row_count;
  select coalesce(jsonb_agg(distinct trim(p.marca)), '[]'::jsonb) into sin_marca
    from public.ventas_bc_producto p
   where lower(trim(coalesce(p.tipo, ''))) = 'nuevo' and public.ventas_clave(p.marca) is not null
     and not exists (select 1 from public.ventas_catalogo c
                      where c.lista = 'marca' and public.ventas_clave(c.nombre) = public.ventas_clave(p.marca));
  return jsonb_build_object('nuevos', n, 'marcas_nuevas', m, 'marcas_sin_catalogo', sin_marca);
end $$;

-- Prueba: carga ya mismo las marcas y modelos nuevos de BC
select public.ventas_modelos_desde_bc() as resultado;
