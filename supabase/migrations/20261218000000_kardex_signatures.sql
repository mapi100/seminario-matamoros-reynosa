-- Firmas exclusivas del kardex. Las copias ya emitidas conservan su JSON original.
begin;
select pg_catalog.pg_advisory_xact_lock(72643219);
alter table public.kardex_institution
    add column if not exists kardex_prefect_name text not null default 'Pbro. Martín Nicolás Hinojosa Torres',
    add column if not exists secretary_general_name text not null default 'Pbro. Martín Nicolás Hinojosa Torres';

-- Conservar validaciones, control de revisión y guardado de los demás campos.
do $$
begin
    if to_regprocedure('public._kardex_write_before_signatures(text,jsonb)') is null then
        alter function public.portal_kardex_write(text,jsonb) rename to _kardex_write_before_signatures;
        update public.kardex_institution set revision=revision+1 where id;
    end if;
end;
$$;

create or replace function public.portal_kardex_write(p_action text,p_data jsonb)
returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare result jsonb;
begin
    perform pg_catalog.pg_advisory_xact_lock(72643219);
    perform public._require_control_catalog_access();
    result := public._kardex_write_before_signatures(p_action,p_data);
    if p_action='institution_save' and p_data ?| array['kardex_prefect_name','secretary_general_name'] then
        update public.kardex_institution set
            kardex_prefect_name = case when p_data ? 'kardex_prefect_name'
                then public._kardex_text(p_data->>'kardex_prefect_name',160,true) else kardex_prefect_name end,
            secretary_general_name = case when p_data ? 'secretary_general_name'
                then public._kardex_text(p_data->>'secretary_general_name',160,true) else secretary_general_name end
        where id;
    end if;
    return result;
end;
$$;
revoke all on function public._kardex_write_before_signatures(text,jsonb), public.portal_kardex_write(text,jsonb) from public,anon,authenticated;
grant execute on function public.portal_kardex_write(text,jsonb) to authenticated;
notify pgrst, 'reload schema';
commit;
