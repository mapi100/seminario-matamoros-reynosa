-- El año de los folios de kardex y boletas usa la hora de Matamoros, no la universal.
-- Transaccional y repetible. Solo cambia esa expresión en las funciones instaladas.
-- No modifica folios emitidos, la numeración, calificaciones ni expedientes.
begin;
do $$
declare
    item text;
    target regprocedure;
    body text;
    old_year constant text := 'to_char(current_date,''YYYY'')';
    new_year constant text := 'to_char(now() at time zone ''America/Matamoros'',''YYYY'')';
begin
    foreach item in array array[
        'public.portal_kardex_issue(uuid,uuid,text,text,uuid,text)',
        'public.portal_kardex_stage_issue(uuid,text,text,text,uuid)',
        'public.portal_report_card_issue(uuid,uuid,jsonb,text,uuid)'
    ] loop
        target := to_regprocedure(item);
        if target is null then raise exception 'Falta la función %. No se cambió nada.', item; end if;
        body := pg_get_functiondef(target);
        if strpos(body, old_year) > 0 then
            execute replace(body, old_year, new_year);
        elsif strpos(body, new_year) = 0 then
            raise exception 'La función % no es la esperada. No se cambió nada.', item;
        end if;
    end loop;
end;
$$;
notify pgrst, 'reload schema';
commit;
