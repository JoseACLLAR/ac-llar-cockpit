-- ======================================================================
-- CRM de ventas AC-LLAR · script SANDBOX 91. SOLO SANDBOX: NUNCA EN PRODUCCIÓN.
-- Solicitudes de WhatsApp INVENTADAS para probar «Entradas». Requiere el script 90. Se puede repetir (no duplica).
-- Para quitarlas: delete from public.ventas_entrada where ref like 'prueba-wa-%' and oportunidad_id is null;
-- ======================================================================
insert into public.ventas_entrada (origen, ref, recibido_at, nombre, telefono, email, provincia, mensaje, leido, prioridad)
values
 ('whatsapp', 'prueba-wa-1', now() - interval '5 minutes', 'Raúl Prueba Cuatro', '+34600900104', 'raul.cuatro@ejemplo.test', 'Valencia',
  'El cliente está muy interesado en la Benimar Benivan 120 Up para viajar 3 personas. Daría una entrada al contado y financiaría el resto. Quiere verla esta tarde.', true, 5),
 ('whatsapp', 'prueba-wa-2', now() - interval '8 minutes', 'Lucía', '+34600900101', null, null,
  'La cliente pregunta si la autocaravana que vio en la web sigue disponible y pide que la llame un comercial.', true, 4),
 ('whatsapp', 'prueba-wa-3', now() - interval '70 minutes', null, '+34600900105', null, null,
  'El usuario pregunta si las autocaravanas llevan enganche de remolque.', true, 2)
on conflict (ref) do nothing;
