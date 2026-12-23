-- Aplicar una sola vez después de 20261222000000_academic_archive.sql.
-- Permite eliminar anuncios, unidades, contenidos y tareas SIN trabajo de alumnos.
-- Instalarla no borra ni modifica ningún registro. Nunca elimina entregas,
-- adjuntos de alumnos, calificaciones ni criterios de evaluación.
begin;

create function public.portal_learning_delete(p_kind text,p_course uuid,p_id uuid,p_token text default null)
returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare actor public.profiles%rowtype; label text; topics uuid[]:='{}'; files jsonb:='[]'; blocked boolean:=false;
    snapshot jsonb; token text;
begin
    -- Mismo orden de bloqueo que entregas, calificaciones y Control Escolar.
    perform pg_catalog.pg_advisory_xact_lock(72643219);
    actor:=public._learning_require_actor();
    if p_kind is null or p_kind not in ('announcement','module','topic','assignment') or p_id is null then
        raise exception using errcode='22023',message='Solicitud de eliminación inválida'; end if;
    if p_course is null then
        if actor.role<>'control_escolar' or p_kind<>'announcement' then
            raise exception using errcode='42501',message='Solo Control Escolar administra la información institucional'; end if;
    else
        perform public._learning_require_course(p_course,true);
    end if;

    if p_kind='announcement' then
        select to_jsonb(n),n.title into snapshot,label from public.learning_announcements n
            where n.id=p_id and n.course_id is not distinct from p_course for update;
    elsif p_kind='assignment' then
        select to_jsonb(a),a.title into snapshot,label from public.learning_assignments a
            where a.id=p_id and a.course_id=p_course for update;
        blocked:=exists(select 1 from public.learning_submissions s where s.assignment_id=p_id)
            or exists(select 1 from public.learning_submission_files f where f.assignment_id=p_id)
            or exists(select 1 from public.learning_grades g where g.assignment_id=p_id)
            or exists(select 1 from public.learning_grade_exemptions x where x.assignment_id=p_id)
            -- Archivo que un alumno ya subió aunque todavía no haya terminado su entrega.
            or exists(select 1 from storage.objects o where o.bucket_id='portal-coursework'
                and lower(split_part(o.name,'/',1))=p_course::text and lower(split_part(o.name,'/',2))=p_id::text)
            -- Actividad usada por los criterios con los que se calcula el promedio.
            or exists(select 1 from public.learning_grading_schemes s where s.course_id=p_course
                and (coalesce(s.published->'items','[]'::jsonb) @> jsonb_build_array(jsonb_build_object('id',p_id))
                    or coalesce(s.draft->'items','[]'::jsonb) @> jsonb_build_array(jsonb_build_object('id',p_id))));
    else
        if p_kind='module' then
            select to_jsonb(m),m.title into snapshot,label from public.learning_modules m
                where m.id=p_id and m.course_id=p_course for update;
            perform t.id from public.learning_topics t where t.module_id=p_id and t.course_id=p_course order by t.id for update;
            select coalesce(array_agg(t.id order by t.id),'{}') into topics
                from public.learning_topics t where t.module_id=p_id and t.course_id=p_course;
            snapshot:=snapshot||jsonb_build_object('topics',(select coalesce(jsonb_agg(to_jsonb(t) order by t.id),'[]'::jsonb)
                from public.learning_topics t where t.id=any(topics)));
        else
            select to_jsonb(t),t.title into snapshot,label from public.learning_topics t
                where t.id=p_id and t.course_id=p_course for update;
            topics:=array[p_id];
        end if;
        select coalesce(jsonb_agg(f.object_path order by f.object_path),'[]'::jsonb) into files
            from public.learning_content_files f where f.topic_id=any(topics) and f.course_id=p_course;
    end if;
    if label is null then
        raise exception using errcode='22023',message='El elemento ya no existe. Actualiza el curso.'; end if;

    token:=md5((snapshot||jsonb_build_object('kind',p_kind,'files',files))::text);
    -- Sin token solo se consulta: primero se revisa y después se confirma.
    if p_token is null then
        return jsonb_build_object('id',p_id,'kind',p_kind,'title',label,'blocked',blocked,'token',token,
            'topics',cardinality(topics),'files',jsonb_array_length(files)); end if;
    if blocked then
        raise exception using errcode='22023',message='Esta tarea tiene entregas o calificaciones y no se puede eliminar. Puedes ocultarla.'; end if;
    if p_token<>token then
        raise exception using errcode='PT409',message='El elemento cambió. Actualiza el curso y revisa de nuevo.'; end if;

    if p_kind='announcement' then
        delete from public.learning_announcements where id=p_id;
    elsif p_kind='assignment' then
        delete from public.learning_assignments where id=p_id;
    else
        insert into public.portal_file_cleanup(bucket_id,object_path,deleted_course_id,requested_by)
            select o.bucket_id,o.name,p_course,actor.id from storage.objects o
            where o.bucket_id='portal-content' and lower(split_part(o.name,'/',1))=p_course::text
                and lower(split_part(o.name,'/',2))=any(topics::text[])
            on conflict(bucket_id,object_path) do nothing;
        delete from public.learning_content_files where topic_id=any(topics) and course_id=p_course;
        delete from public.learning_topic_progress where topic_id=any(topics);
        delete from public.learning_topics where id=any(topics) and course_id=p_course;
        if p_kind='module' then delete from public.learning_modules where id=p_id and course_id=p_course; end if;
    end if;
    insert into public.learning_audit(actor_id,course_id,action,entity_id,details)
        values(actor.id,p_course,p_kind||'_delete',p_id,jsonb_build_object('title',label,'topics',cardinality(topics),'files',jsonb_array_length(files)));
    return jsonb_build_object('id',p_id,'deleted',true,'paths',files);
end;
$$;

-- El profesor que eliminó un contenido puede retirar del almacenamiento solo
-- esos archivos, ya en cola y sin registro. Control Escolar conserva su permiso.
create or replace function public._portal_cleanup_authorized(p_path text,p_bucket text)
returns boolean language sql stable security definer set search_path=''
as $$ select exists(select 1 from public.portal_file_cleanup q join public.profiles p on p.id=auth.uid() and p.active
    where q.object_path=p_path and q.bucket_id=p_bucket and (p.role='control_escolar'
        or p.role='professor' and q.requested_by=p.id and q.bucket_id='portal-content'
            and not exists(select 1 from public.learning_content_files f where f.object_path=q.object_path))) $$;

-- Quita de la cola propia únicamente lo que ya no está en el almacenamiento.
create function public.portal_learning_cleanup_ack()
returns integer language plpgsql volatile security definer set search_path='' as $$
declare actor public.profiles%rowtype;
begin
    perform pg_catalog.pg_advisory_xact_lock(72643219);
    actor:=public._learning_require_actor();
    if actor.role not in ('professor','control_escolar') then raise exception using errcode='42501',message='Acceso no autorizado'; end if;
    delete from public.portal_file_cleanup q where q.requested_by=actor.id and q.bucket_id='portal-content'
        and not exists(select 1 from storage.objects o where o.bucket_id=q.bucket_id and o.name=q.object_path);
    return (select count(*)::integer from public.portal_file_cleanup q where q.requested_by=actor.id and q.bucket_id='portal-content');
end;
$$;
revoke all on function public.portal_learning_delete(text,uuid,uuid,text),public.portal_learning_cleanup_ack() from public,anon,authenticated;
grant execute on function public.portal_learning_delete(text,uuid,uuid,text),public.portal_learning_cleanup_ack() to authenticated;
notify pgrst, 'reload schema';
commit;
