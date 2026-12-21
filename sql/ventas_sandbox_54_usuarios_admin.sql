-- ======================================================================
-- CRM de ventas · sandbox 54 · El administrador también asigna cargos (Jose 21/12/2026)
-- Bloque «Usuarios del CRM» en Dirección: hasta ahora solo un gestor (jefe, gerente,
-- responsable del CRM) podía dar o quitar cargos en ventas_gestor. Ahora también un
-- administrador (mi_rol() = 'admin').
-- Solo añade dos policies nuevas en la tabla del CRM ventas_gestor. No toca nada del cockpit.
-- Se puede ejecutar dos veces sin error.
-- ======================================================================

drop policy if exists "ventas_gestor admin crear" on public.ventas_gestor;
create policy "ventas_gestor admin crear" on public.ventas_gestor for insert to authenticated
  with check ((select public.mi_rol()) in ('admin'));

drop policy if exists "ventas_gestor admin editar" on public.ventas_gestor;
create policy "ventas_gestor admin editar" on public.ventas_gestor for update to authenticated
  using ((select public.mi_rol()) in ('admin')) with check ((select public.mi_rol()) in ('admin'));
