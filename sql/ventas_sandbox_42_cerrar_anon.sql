-- ======================================================================
-- CRM de ventas AC-LLAR · script SANDBOX 42 (= sección 26 de sql/ventas.sql)
-- SOLO SANDBOX, SQL Editor. 17/12/2026.
-- ======================================================================
-- Cierra la ejecución de las funciones ventas_ al rol anon (auditoría 17/12/2026).
-- En Postgres las funciones nuevas se pueden ejecutar por PUBLIC, así que el «revoke ... from anon» de la sección 13
-- no bastaba: anon seguía pudiendo llamar, por ejemplo, a ventas_vehiculo_asegurar() (security definer, inserta en
-- ventas_vehiculo). Aquí se quita a PUBLIC y anon y se deja a authenticated (y service_role, que ya la tiene).
-- Qué toca: solo permisos de funciones ventas_. No cambia ninguna función, tabla, policy ni dato. Repetible.
revoke execute on function
  public.ventas_catalogo_es(bigint, text), public.ventas_cetelem_cargar(jsonb, boolean), public.ventas_clave(text),
  public.ventas_cliente_bc_existe(text, text), public.ventas_distribucion_clave(text), public.ventas_email(),
  public.ventas_es_gestor(), public.ventas_fecha(text), public.ventas_norm(text), public.ventas_num(text),
  public.ventas_puede_editar(uuid), public.ventas_vehiculo_asegurar(text)
  from public, anon;
grant execute on function
  public.ventas_catalogo_es(bigint, text), public.ventas_cetelem_cargar(jsonb, boolean), public.ventas_clave(text),
  public.ventas_cliente_bc_existe(text, text), public.ventas_distribucion_clave(text), public.ventas_email(),
  public.ventas_es_gestor(), public.ventas_fecha(text), public.ventas_norm(text), public.ventas_num(text),
  public.ventas_puede_editar(uuid), public.ventas_vehiculo_asegurar(text)
  to authenticated;
