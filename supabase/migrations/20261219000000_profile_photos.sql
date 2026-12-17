-- Fotos opcionales. Una sola fila privada por cuenta, sin originales ni URLs públicas.
begin;
create table if not exists public.profile_photos (
    profile_id uuid primary key references public.profiles(id) on delete cascade,
    portrait bytea not null check (octet_length(portrait) between 30 and 100000),
    thumbnail bytea not null check (octet_length(thumbnail) between 30 and 10000)
);
alter table public.profile_photos enable row level security;
revoke all on public.profile_photos from public, anon, authenticated;

-- Verifica el contenedor, la cabecera y las dimensiones de un único cuadro VP8.
-- La validación SQL no decodifica los píxeles.
create or replace function public._avatar_webp(data bytea, pixels integer)
returns boolean language sql immutable strict set search_path='' as $$
 select case when octet_length(data)<30 then false else
   substring(data from 1 for 4)=decode('52494646','hex')
   and substring(data from 9 for 8)=decode('5745425056503820','hex')
   and substring(data from 24 for 3)=decode('9d012a','hex')
   and get_byte(data,4)+256*get_byte(data,5)+65536*get_byte(data,6)=octet_length(data)-8
   and get_byte(data,7)=0 and get_byte(data,19)=0
   and get_byte(data,16)+256*get_byte(data,17)+65536*get_byte(data,18)+mod(get_byte(data,16),2)=octet_length(data)-20
   and (get_byte(data,20) & 17)=16
   and ((get_byte(data,20)+256*get_byte(data,21)+65536*get_byte(data,22)) >> 5)
       between 1 and octet_length(data)-31
   and get_byte(data,26)+256*get_byte(data,27)=pixels
   and get_byte(data,28)+256*get_byte(data,29)=pixels end
$$;
revoke all on function public._avatar_webp(bytea,integer) from public,anon,authenticated;

create or replace function public.portal_avatar_save(p_person uuid,p_image text,p_thumb text)
returns boolean language plpgsql security definer set search_path='' as $$
declare actor public.profiles; portrait_data bytea; thumb_data bytea;
begin
 actor:=public._learning_require_actor();
 if p_person is null or (actor.id<>p_person and actor.role<>'control_escolar') then
   raise exception using errcode='42501',message='Sin permiso';
 end if;
 if p_image is null and p_thumb is null then
   delete from public.profile_photos where profile_id=p_person;
   return true;
 end if;
 if actor.id<>p_person then raise exception using errcode='42501',message='Solo puedes subir tu propia foto'; end if;
 if p_image is null or p_thumb is null or length(p_image)>133336 or length(p_thumb)>13336 then
   raise exception using errcode='22023',message='Tamaño incorrecto';
 end if;
 portrait_data:=decode(p_image,'base64');
 thumb_data:=decode(p_thumb,'base64');
 if not public._avatar_webp(portrait_data,400) or not public._avatar_webp(thumb_data,96) then
   raise exception using errcode='22023',message='Formato incorrecto';
 end if;
 insert into public.profile_photos values(p_person,portrait_data,thumb_data)
 on conflict(profile_id) do update set portrait=excluded.portrait,thumbnail=excluded.thumbnail;
 return true;
end;
$$;

-- La consulta por inscripción se limita a los docentes asignados y Control Escolar.
-- Los autores se resuelven por anuncio, sin divulgar sus identificadores.
create or replace function public.portal_avatar_read(p_kind text,p_ids uuid[])
returns table(ref uuid,display_name text,tone integer,photo text)
language plpgsql security definer set search_path='' as $$
declare actor public.profiles;
begin
 actor:=public._learning_require_actor();
 if cardinality(p_ids)>40 or (p_kind='portrait' and cardinality(p_ids)<>1) then
   raise exception using errcode='22023',message='Límite de fotos excedido';
 end if;
 return query
 with allowed as (
   select p.id as key,p.id from public.profiles p
   where p_kind in ('person','portrait') and p.id=any(p_ids)
     and (p.id=actor.id or actor.role='control_escolar')
   union all
   select e.id,e.student_id from public.enrollments e
   join public.course_offerings c on c.subject_id=e.subject_id and c.period_id=e.period_id
   where p_kind='enrollment' and e.id=any(p_ids) and e.active
     and actor.role in ('professor','control_escolar') and public._learning_can_course(c.id)
   union all
   select a.id,a.author_id from public.learning_announcements a
   where p_kind='author' and a.id=any(p_ids)
     and (a.published or a.author_id=actor.id or actor.role='control_escolar')
     and (a.course_id is null or public._learning_can_course(a.course_id))
 )
 select a.key,p.full_name::text,abs(hashtext(p.id::text)%10),
   replace(encode(case when p_kind='portrait' then f.portrait else f.thumbnail end,'base64'),chr(10),'')
 from allowed a join public.profiles p on p.id=a.id
 left join public.profile_photos f on f.profile_id=p.id
 where p.active or actor.role='control_escolar';
end;
$$;

-- Directorio mínimo separado de las consultas académicas. Sin UUID de persona ni inscripción.
create or replace function public.portal_avatar_course(p_course uuid,p_teachers boolean,p_offset integer)
returns table(name text,tone integer,photo text)
language plpgsql security definer set search_path='' as $$
begin
 perform public._learning_require_course(p_course,false);
 if p_offset is null or p_offset<0 then raise exception using errcode='22023',message='Página inválida';end if;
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
 select p.full_name::text,abs(hashtext(p.id::text)%10),replace(encode(f.thumbnail,'base64'),chr(10),'')
 from members m join public.profiles p on p.id=m.id
 left join public.profile_photos f on f.profile_id=p.id
 where p.active and ((p_teachers and p.role in ('professor','control_escolar')) or (not p_teachers and p.role='student'))
 order by lower(p.full_name),p.id offset p_offset limit case when p_teachers then 100 else 31 end;
end;
$$;
revoke all on function public.portal_avatar_save(uuid,text,text),public.portal_avatar_read(text,uuid[]),public.portal_avatar_course(uuid,boolean,integer) from public,anon,authenticated;
grant execute on function public.portal_avatar_save(uuid,text,text),public.portal_avatar_read(text,uuid[]),public.portal_avatar_course(uuid,boolean,integer) to authenticated;
notify pgrst,'reload schema';
commit;
