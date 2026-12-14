-- Boletín público. Las tablas quedan privadas incluso para cuentas autenticadas.
begin;

create table if not exists public.bulletin_editors (
    student_id uuid primary key references public.profiles(id) on delete cascade,
    granted_by uuid not null,
    granted_at timestamptz not null default now()
);
create table if not exists public.bulletin_editions (
    id uuid primary key default gen_random_uuid(),
    edition date check (extract(day from edition) = 1),
    book_id text not null check (book_id ~ '^[a-zA-Z0-9_-]{6,64}$'),
    published_at timestamptz,
    published_by uuid,
    unique (edition, book_id)
);
create table if not exists public.bulletin_current (
    singleton boolean primary key default true check (singleton),
    edition_id uuid not null references public.bulletin_editions(id),
    revision uuid not null default gen_random_uuid(),
    changed_by uuid,
    changed_at timestamptz not null default now()
);
alter table public.bulletin_editors enable row level security;
alter table public.bulletin_editions enable row level security;
alter table public.bulletin_current enable row level security;
revoke all on public.bulletin_editors, public.bulletin_editions, public.bulletin_current from public, anon, authenticated;

-- Conservar la publicación anterior sin inventarle una fecha ni reemplazar una posterior.
insert into public.bulletin_editions(id,book_id)
values ('bdc8dec1-6871-4910-8802-464d4eb3a7a7','e358a3990a') on conflict do nothing;
insert into public.bulletin_current(edition_id)
values ('bdc8dec1-6871-4910-8802-464d4eb3a7a7') on conflict do nothing;

create or replace function public.portal_bulletin_current()
returns text language sql stable security definer set search_path = '' as $$
    select e.book_id from public.bulletin_current c join public.bulletin_editions e on e.id=c.edition_id;
$$;

create or replace function public.portal_bulletin_can_edit()
returns boolean language sql stable security definer set search_path = '' as $$
    select exists(select from public.bulletin_editors b join public.profiles p on p.id=b.student_id
                  where p.id=auth.uid() and p.active and p.role='student');
$$;

create or replace function public._bulletin_remove_editor()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
    delete from public.bulletin_editors where student_id=new.id;
    return new;
end;
$$;
drop trigger if exists bulletin_remove_editor on public.profiles;
create trigger bulletin_remove_editor after update of role, active on public.profiles
    for each row when (not new.active or new.role <> 'student')
    execute function public._bulletin_remove_editor();

-- Sin p_enabled consulta el estado. Solo Control Escolar puede leer permisos ajenos.
create or replace function public.portal_bulletin_permission(p_student uuid, p_enabled boolean default null)
returns boolean language plpgsql security definer set search_path = '' as $$
declare
    actor uuid := public._require_control_catalog_access();
begin
    perform from public.profiles where id=p_student and active and role='student' for update;
    if not found then raise exception 'Seminarista no disponible' using errcode='42501'; end if;
    if p_enabled then
        insert into public.bulletin_editors(student_id,granted_by) values(p_student,actor) on conflict do nothing;
    elsif not p_enabled then
        delete from public.bulletin_editors where student_id=p_student;
    end if;
    return exists(select from public.bulletin_editors where student_id=p_student);
end;
$$;

create or replace function public.portal_bulletins_read()
returns jsonb language plpgsql security definer set search_path = '' as $$
begin
    if not public.portal_bulletin_can_edit() then raise insufficient_privilege; end if;
    return (select jsonb_build_object('revision',c.revision,'current',c.edition_id,
        'items',(select jsonb_agg(jsonb_build_object('id',e.id,'edition',e.edition,
                  'book_id',e.book_id,'published_at',e.published_at)
                  order by e.edition desc nulls last, e.published_at desc)
                 from public.bulletin_editions e))
            from public.bulletin_current c);
end;
$$;

create or replace function public.portal_bulletins_publish(
    p_revision uuid, p_edition date default null, p_book_id text default null, p_restore uuid default null
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
    target uuid;
    latest public.bulletin_current%rowtype;
begin
    perform from public.profiles p join public.bulletin_editors b on p.id=b.student_id
        where p.id=auth.uid() and p.active and p.role='student' for share of p,b;
    if not found then raise insufficient_privilege; end if;
    select * into strict latest from public.bulletin_current for update;
    if p_revision is distinct from latest.revision then
        raise exception 'La publicación cambió' using errcode='PT409';
    end if;
    if p_restore is not null then
        select id into target from public.bulletin_editions where id=p_restore;
        if target is null or p_edition is not null or p_book_id is not null then
            raise exception 'Edición no válida' using errcode='22023';
        end if;
    else
        if p_edition is null or p_edition not between date '2000-01-01' and date '2100-12-01'
           or extract(day from p_edition) <> 1 or p_book_id is null
           or p_book_id !~ '^[a-zA-Z0-9_-]{6,64}$' then
            raise exception 'Edición o identificador no válido' using errcode='22023';
        end if;
        insert into public.bulletin_editions(edition,book_id,published_at,published_by)
            values(p_edition,p_book_id,now(),auth.uid()) on conflict do nothing returning id into target;
        if target is null then
            select id into strict target from public.bulletin_editions where edition=p_edition and book_id=p_book_id;
        end if;
    end if;
    update public.bulletin_current set edition_id=target,revision=gen_random_uuid(),
        changed_by=auth.uid(),changed_at=now() where singleton;
    return public.portal_bulletins_read();
end;
$$;

revoke all on function public._bulletin_remove_editor(), public.portal_bulletin_current(),
    public.portal_bulletin_can_edit(), public.portal_bulletin_permission(uuid,boolean),
    public.portal_bulletins_read(), public.portal_bulletins_publish(uuid,date,text,uuid) from public, anon, authenticated;
grant execute on function public.portal_bulletin_current() to anon, authenticated;
grant execute on function public.portal_bulletin_can_edit(), public.portal_bulletin_permission(uuid,boolean),
    public.portal_bulletins_read(), public.portal_bulletins_publish(uuid,date,text,uuid) to authenticated;
notify pgrst, 'reload schema';
commit;
