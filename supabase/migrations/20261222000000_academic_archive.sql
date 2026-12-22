-- Archivo académico de consulta. Repetible. No emite documentos ni escribe en tablas.
begin;

-- Las políticas del aula pueden excluir clases cerradas y bajas. Solo para
-- Control activo y objetos académicos que siguen vinculados a un registro.
create or replace function public._archive_file_readable(bucket text, path text)
returns boolean language sql stable security definer set search_path = '' as $$
    select exists (select from public.profiles where id=auth.uid() and active and role='control_escolar')
       and case bucket
           when 'portal-coursework' then exists(select from public.learning_submission_files where object_path=path)
           when 'portal-content' then exists(select from public.learning_content_files where object_path=path)
           else false end;
$$;
revoke all on function public._archive_file_readable(text,text) from public,anon,authenticated;
grant execute on function public._archive_file_readable(text,text) to authenticated;
drop policy if exists "Control reads registered archive attachments" on storage.objects;
create policy "Control reads registered archive attachments" on storage.objects for select to authenticated
    using (bucket_id in ('portal-coursework','portal-content') and public._archive_file_readable(bucket_id,name));

create or replace function public.portal_academic_archive(p_year integer default null)
returns jsonb language plpgsql stable security definer set search_path = ''
as $$
declare
    result jsonb;
    periods uuid[];
    courses uuid[];
    first_day date;
    last_day date;
begin
    if not exists(select from public.profiles where id=auth.uid() and active and role='control_escolar') then
        raise exception using errcode='42501', message='Se requiere Control Escolar activo';
    end if;
    if p_year is null then
        return jsonb_build_object(
            'database',pg_database_size(current_database()),
            'storage',(select coalesce(sum((metadata->>'size')::bigint),0) from storage.objects),
            'today',(now() at time zone 'America/Matamoros')::date,
            'cycles',array(select jsonb_build_object('year',y,'start',min(starts_on),'end',max(ends_on),
                    'periods',jsonb_agg(name order by starts_on,name))
                from (select name,starts_on,ends_on,extract(year from starts_on - interval '7 months')::integer y
                      from public.academic_periods) a group by y order by y desc)
        );
    end if;
    if p_year not between 1900 and 9998 then raise exception using errcode='22023',message='Ciclo inválido'; end if;
    first_day:=make_date(p_year,8,1);
    last_day:=make_date(p_year+1,8,1);
    periods:=array(select id from public.academic_periods where starts_on>=first_day and starts_on<last_day);
    if cardinality(periods)=0 then raise exception using errcode='22023',message='No existe ese ciclo'; end if;
    courses:=array(select id from public.course_offerings where period_id=any(periods));

    select jsonb_build_object(
        'year',p_year,'created',now(),
        'periods',array(select jsonb_build_object('id',id,'name',name,'start',starts_on,'end',ends_on,'active',active)
                         from public.academic_periods where id=any(periods) order by starts_on,id),
        'courses',array(select jsonb_build_object('id',c.id,'code',s.code,'name',s.name,'period',a.name,
                    'active',c.active,'syllabus',l.syllabus,'scheme',w.published)
            from public.course_offerings c join public.subjects s on s.id=c.subject_id
            join public.academic_periods a on a.id=c.period_id
            left join public.learning_course_settings l on l.course_id=c.id
            left join public.learning_grading_schemes w on w.course_id=c.id
            where c.id=any(courses) order by a.starts_on,s.name,c.id),
        'teachers',array(select jsonb_build_object('id',t.professor_id,'name',p.full_name,
                    'course',c.id,'subject',s.name,'period',a.name,'active',t.active)
            from public.teaching_assignments t join public.profiles p on p.id=t.professor_id
            join public.subjects s on s.id=t.subject_id join public.academic_periods a on a.id=t.period_id
            left join public.course_offerings c on c.subject_id=t.subject_id and c.period_id=t.period_id
            where t.period_id=any(periods) order by p.full_name,a.starts_on,s.name),
        'enrollments',array(select jsonb_build_object('id',e.id,'student',e.student_id,'name',p.full_name,
                    'number',k.student_number,'active',e.active,'course',c.id,'subject',s.name,'code',s.code,
                    'period',a.name,'stage',f.name,'semester',sf.semester,
                    'score',case when g.published then g.score end,'extra',case when g.published and g.score<70 then d.extra_score end,
                    'observation',case when g.published then d.observation end)
            from public.enrollments e join public.profiles p on p.id=e.student_id
            join public.subjects s on s.id=e.subject_id join public.academic_periods a on a.id=e.period_id
            left join public.course_offerings c on c.subject_id=e.subject_id and c.period_id=e.period_id
            left join public.kardex_students k on k.student_id=e.student_id
            left join public.enrollment_grades g on g.enrollment_id=e.id
            left join public.enrollment_final_details d on d.enrollment_id=e.id
            left join public.student_formation_periods sf on sf.student_id=e.student_id and sf.period_id=e.period_id
            left join public.formation_stages f on f.code=sf.stage_code
            where e.period_id=any(periods) order by p.full_name,a.starts_on,s.name,e.id),
        'categories',array(select jsonb_build_object('enrollment',enrollment_id,'category',category,'score',published_score)
            from public.learning_category_grades where course_id=any(courses) and published_score is not null),
        'announcements',array(select jsonb_build_object('course',course_id,'title',title,'text',body,'date',published_at)
            from public.learning_announcements where published and (course_id=any(courses) or
                (course_id is null and (published_at at time zone 'America/Matamoros')::date>=first_day
                and (published_at at time zone 'America/Matamoros')::date<last_day)) order by published_at),
        'topics',array(select jsonb_build_object('course',t.course_id,'module',m.title,'title',t.title,
                    'text',t.body,'url',t.url,'id',t.id,'published',t.published and m.published)
            from public.learning_topics t join public.learning_modules m on m.id=t.module_id
            where t.course_id=any(courses) order by m.position,t.position),
        'tasks',array(select jsonb_build_object('course',course_id,'id',id,'name',title,'instructions',instructions,
                    'due',due_at,'published',published) from public.learning_assignments where course_id=any(courses)),
        'submissions',array(select jsonb_build_object('task',v.assignment_id,'enrollment',v.enrollment_id,
                    'text',v.body,'url',v.url,'date',v.submitted_at,'late',v.late)
            from public.learning_submissions v join public.learning_assignments a on a.id=v.assignment_id
            where a.course_id=any(courses)),
        'grades',array(select jsonb_build_object('task',v.assignment_id,'enrollment',v.enrollment_id,
                    'score',v.published_score,'feedback',v.published_feedback)
            from public.learning_grades v join public.learning_assignments a on a.id=v.assignment_id
            where a.course_id=any(courses) and v.published_score is not null),
        'files',array(select jsonb_build_object('bucket','portal-content','course',course_id,'topic',topic_id,
                    'path',object_path,'name',name,'size',size) from public.learning_content_files where course_id=any(courses)
            union all select jsonb_build_object('bucket','portal-coursework','course',a.course_id,'task',a.id,
                    'enrollment',v.enrollment_id,'path',v.object_path,'name',v.name,'size',v.size)
            from public.learning_submission_files v join public.learning_assignments a on a.id=v.assignment_id
            where a.course_id=any(courses)),
        'reports',array(select jsonb_build_object('id',id,'folio',folio,'issued_at',issued_at,'student',student_id,
                    'snapshot',jsonb_set(snapshot - 'token','{student}',jsonb_build_object('full_name',snapshot#>>'{student,full_name}',
                                      'student_number',snapshot#>>'{student,student_number}')))
            from public.report_card_issues where period_id=any(periods) order by issued_at,id),
        -- Solo las filas del ciclo de cada kardex emitido. Sin expediente ni CURP.
        'records',array(select jsonb_build_object('id',k.id,'student',k.student_id,'folio',k.folio,
                    'issued_at',k.issued_at,'kind',k.kind,'name',k.snapshot#>>'{student,full_name}',
                    'number',k.snapshot#>>'{student,student_number}','rows',r.items)
            from public.kardex_issues k cross join lateral (
                select jsonb_agg(jsonb_build_object('period',x->>'period_name','subject',x->>'name',
                    'code',x->>'code','score',x->'score') order by n) items
                from jsonb_array_elements(k.snapshot->'rows') with ordinality as t(x,n)
                where (x->>'period_id')::uuid=any(periods)) r
            where r.items is not null order by k.issued_at,k.id)
    ) into result;
    return result;
end;
$$;
revoke all on function public.portal_academic_archive(integer) from public,anon,authenticated;
grant execute on function public.portal_academic_archive(integer) to authenticated;
notify pgrst, 'reload schema';
commit;
