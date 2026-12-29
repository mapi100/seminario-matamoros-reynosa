-- Última conexión al portal. Una sola fecha por cuenta: cada visita reemplaza la anterior.
-- Transaccional y repetible. No lee ni modifica calificaciones, inscripciones ni expedientes.
begin;
create table if not exists public.profile_last_seen (
    profile_id uuid primary key references public.profiles(id) on delete cascade,
    seen_at timestamptz not null default now()
);
alter table public.profile_last_seen enable row level security;
revoke all on public.profile_last_seen from public, anon, authenticated;

-- El texto se arma aquí para que la hora exacta solo salga hacia Control Escolar.
create or replace function public._last_seen_label(p_seen timestamptz, p_exact boolean)
returns text language sql stable set search_path='' as $$
 select case
   when p_seen is null then null
   when not p_exact and t.age<interval '1 hour' then 'hace '||greatest(1,floor(extract(epoch from t.age)/60)::integer)||' min'
   when not p_exact and t.days<=0 then 'hace '||floor(extract(epoch from t.age)/3600)::integer||' h'
   when not p_exact and t.days=1 then 'ayer'
   when not p_exact and t.days<=30 then 'hace '||t.days||' días'
   when not p_exact then 'hace más de un mes'
   else case
       when t.days<=0 then 'hoy'
       when t.days=1 then 'ayer'
       else extract(day from t.seen)::integer||' '
         ||(array['ene','feb','mar','abr','may','jun','jul','ago','sep','oct','nov','dic'])[extract(month from t.seen)::integer]
         ||case when extract(year from t.seen)<>extract(year from t.today) then ' '||extract(year from t.seen)::integer else '' end
     end||', '||to_char(t.seen,'FMHH12:MI')||case when extract(hour from t.seen)<12 then ' a.m.' else ' p.m.' end
 end
 from (
   select now()-p_seen as age, p_seen at time zone 'America/Matamoros' as seen,
     now() at time zone 'America/Matamoros' as today,
     (now() at time zone 'America/Matamoros')::date-(p_seen at time zone 'America/Matamoros')::date as days
 ) t
$$;
revoke all on function public._last_seen_label(timestamptz,boolean) from public,anon,authenticated;

-- Solo registra a quien tiene la sesión. No recibe identificador ni fecha.
create or replace function public.portal_last_seen_touch()
returns void language plpgsql security definer set search_path='' as $$
declare actor public.profiles;
begin
 actor:=public._learning_require_actor();
 insert into public.profile_last_seen as s(profile_id,seen_at) values(actor.id,now())
 on conflict(profile_id) do update set seen_at=excluded.seen_at
 where s.seen_at<excluded.seen_at-interval '30 seconds';
end;
$$;

-- Personas: solo Control Escolar. Inscripción: el profesor del curso o Control Escolar.
create or replace function public.portal_last_seen_read(p_kind text,p_ids uuid[])
returns table(ref uuid,online boolean,label text)
language plpgsql security definer set search_path='' as $$
declare actor public.profiles;
begin
 actor:=public._learning_require_actor();
 if p_kind is null or p_kind not in ('person','enrollment') or p_ids is null or cardinality(p_ids)>100 then
   raise exception using errcode='22023',message='Consulta inválida';
 end if;
 if actor.role not in ('professor','control_escolar') or (p_kind='person' and actor.role<>'control_escolar') then
   raise exception using errcode='42501',message='Sin permiso';
 end if;
 return query
 with allowed as (
   select p.id as key,p.id from public.profiles p where p_kind='person' and p.id=any(p_ids)
   union all
   select e.id,e.student_id from public.enrollments e
   join public.course_offerings c on c.subject_id=e.subject_id and c.period_id=e.period_id
   where p_kind='enrollment' and e.id=any(p_ids) and e.active and public._learning_can_course(c.id)
 )
 select a.key,coalesce(s.seen_at>now()-interval '150 seconds',false),
   public._last_seen_label(s.seen_at,actor.role='control_escolar')
 from allowed a left join public.profile_last_seen s on s.profile_id=a.id;
end;
$$;

-- Mismos integrantes, orden y página que portal_avatar_course, sin identificadores.
create or replace function public.portal_last_seen_course(p_course uuid,p_teachers boolean,p_offset integer)
returns table(name text,online boolean,label text)
language plpgsql security definer set search_path='' as $$
declare exact boolean;
begin
 exact:=public._learning_require_course(p_course,false)='control_escolar';
 if p_teachers is null or p_offset is null or p_offset<0 then raise exception using errcode='22023',message='Página inválida';end if;
 return query
 with members as (
   select t.professor_id as id from public.teaching_assignments t
   join public.course_offerings c on c.subject_id=t.subject_id and c.period_id=t.period_id
   where c.id=p_course and p_teachers and t.active
   union all
   select e.student_id from public.enrollments e
   join public.course_offerings c on c.subject_id=e.subject_id and c.period_id=e.period_id
   where c.id=p_course and not p_teachers and e.active
 )
 select p.full_name::text,coalesce(s.seen_at>now()-interval '150 seconds',false),public._last_seen_label(s.seen_at,exact)
 from members m join public.profiles p on p.id=m.id
 left join public.profile_last_seen s on s.profile_id=p.id
 where p.active and ((p_teachers and p.role in ('professor','control_escolar')) or (not p_teachers and p.role='student'))
 order by lower(p.full_name),p.id offset p_offset limit case when p_teachers then 100 else 30 end;
end;
$$;
revoke all on function public.portal_last_seen_touch(),public.portal_last_seen_read(text,uuid[]),public.portal_last_seen_course(uuid,boolean,integer) from public,anon,authenticated;
grant execute on function public.portal_last_seen_touch(),public.portal_last_seen_read(text,uuid[]),public.portal_last_seen_course(uuid,boolean,integer) to authenticated;
notify pgrst,'reload schema';
commit;
