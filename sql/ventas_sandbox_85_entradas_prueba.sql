-- ======================================================================
-- CRM de ventas AC-LLAR · script SANDBOX 85. SOLO SANDBOX: NUNCA EN PRODUCCIÓN.
-- Solicitudes INVENTADAS para probar la pantalla «Entradas» sin conectar el correo. Requiere el script 84.
-- Se puede repetir (no duplica). Para quitarlas: delete from public.ventas_entrada where ref like 'prueba-%' and oportunidad_id is null;
-- ======================================================================
insert into public.ventas_entrada (ref, recibido_at, pagina, de_vehiculo, vehiculo_txt, nombre, telefono, email, provincia, localidad, cp, mensaje, leido)
values
 ('prueba-1', now() - interval '10 minutes', 'https://ejemplo.test/venta/benimar-tessoro-496-peugeot-140cv-t2024/', true, 'Benimar Tessoro 496 Peugeot 140cv T2024',
  'Lucía Prueba Uno', '600900101', 'lucia.uno@ejemplo.test', 'Valencia', 'Paterna', '46980', 'Hola, ¿sigue disponible? Me gustaría verla este sábado.', true),
 ('prueba-2', now() - interval '50 minutes', 'https://ejemplo.test/contacto.html', false, null,
  'Marcos Prueba Dos', '600900102', 'marcos.dos@ejemplo.test', 'Castelló', 'Nules', '12520', 'Busco una de ocasión con cama central, automática y con pocos kilómetros.', true),
 ('prueba-3', now() - interval '40 minutes', 'https://ejemplo.test/contacto.html', false, null,
  'Marcos Prueba Dos', '600900102', 'marcos.dos@ejemplo.test', 'Castelló', 'Nules', '12520', 'Se me olvidó decir que entregaría la mía.', true),
 ('prueba-4', now() - interval '3 hours', 'https://ejemplo.test/contacto.html', false, null,
  'Elena Prueba Tres', '600900103', 'elena.tres@ejemplo.test', 'Alicante', 'Elche', '03201', 'Quiero cambiar dos ventanas de mi autocaravana. ¿Hacéis ese trabajo?', true),
 ('prueba-5', now() - interval '26 hours', null, false, null, null, null, null, null, null, null,
  'Correo con un formato que el CRM no reconoce (ejemplo inventado).', false)
on conflict (ref) do nothing;
