-- Script 88 (sandbox «AC-LLAR Sandbox CRM»). Juntar apuntes seguidos del historial (Jose 26/12/2026)
-- Con el autoguardado de la ficha, corregir varias veces una misma casilla llenaría el historial. Si la misma persona vuelve a
-- cambiar el mismo dato de la misma oportunidad antes de 30 minutos, se actualiza su apunte: conserva la hora y el valor de
-- partida y queda el último valor. Solo afecta a los apuntes nuevos; no toca ni borra los que ya hay.

create or replace function public.ventas_historial_juntar() returns trigger
language plpgsql security definer set search_path to 'public' as $$
declare h public.ventas_historial;
begin
  -- Solo los datos sencillos que se guardan solos. Fase, vehículo, precios, señal, factura, responsable, etc.: un apunte por cambio.
  if new.campo not in ('autocaravana_interes_txt','canal_id','campana_id','horizonte_id','presupuesto_cliente','financiacion',
                       'entrega_usado','peticiones_especiales','observaciones') then
    return new;
  end if;
  -- El último apunte de ese dato en esa oportunidad
  select * into h from public.ventas_historial x
   where x.oportunidad_id = new.oportunidad_id and x.campo = new.campo
   order by x.fecha desc, x.id desc limit 1 for update;
  -- Se junta si es de la misma persona, de hace menos de 30 minutos y enlaza con este (nadie lo ha cambiado entre medias)
  if found and h.autor_email = new.autor_email and h.fecha > now() - interval '30 minutes'
     and h.valor_nuevo is not distinct from new.valor_anterior then
    update public.ventas_historial set valor_nuevo = new.valor_nuevo where id = h.id;
    return null;   -- no se añade otro apunte
  end if;
  return new;
end $$;
revoke all on function public.ventas_historial_juntar() from public, anon, authenticated;

create trigger ventas_historial_juntar before insert on public.ventas_historial
  for each row execute function public.ventas_historial_juntar();
