-- El periodo conserva todas sus relaciones. El estado controla el acceso docente.
begin;

select pg_catalog.pg_advisory_xact_lock(72643219);

alter table public.academic_periods
    add column if not exists active boolean not null default true;

create or replace function public.portal_set_academic_period_active(p_period uuid, p_active boolean)
returns jsonb
language plpgsql volatile security definer set search_path = ''
as $$
declare
    actor uuid;
    previous boolean;
begin
    perform pg_catalog.pg_advisory_xact_lock(72643219);
    actor := public._require_control_catalog_access();
    if p_period is null or p_active is null then
        raise exception using errcode = '22023', message = 'Selecciona un periodo y un estado válidos.';
    end if;

    select a.active into previous from public.academic_periods a where a.id = p_period for update;
    if not found then
        raise exception using errcode = '22023', message = 'El periodo ya no está disponible.';
    end if;

    if previous is distinct from p_active then
        update public.academic_periods set active = p_active where id = p_period;
        insert into public.management_events(actor_id, action, entity_id, details)
        values (actor, 'period_state', p_period, jsonb_build_object(
            'before', jsonb_build_object('active', previous), 'after', jsonb_build_object('active', p_active)
        ));
    end if;
    return jsonb_build_object('id', p_period, 'active', p_active, 'saved', true);
end;
$$;

-- Este predicado ya protege las tarjetas y el listado por asignación.
-- Control Escolar y los seminaristas conservan sus permisos actuales.
create or replace function public._portal_class_active(p_subject uuid, p_period uuid)
returns boolean
language sql stable security definer set search_path = ''
as $$
    select exists (
        select 1 from public.course_offerings c
        join public.academic_periods a on a.id = c.period_id
        where c.subject_id = p_subject and c.period_id = p_period and c.active
          and (a.active or not exists (
              select 1 from public.profiles p where p.id = (select auth.uid()) and p.role = 'professor'
          ))
    )
$$;

-- El inicio y el calendario usan esta función antes de paginar sus clases y tareas.
create or replace function public._learning_can_course(p_course uuid)
returns boolean
language sql stable security definer set search_path = ''
as $$
    select exists (
        select 1 from public.course_offerings c
        join public.academic_periods a on a.id = c.period_id
        join public.profiles p on p.id = auth.uid()
        where c.id = p_course and c.active and p.active and (
            p.role = 'control_escolar'
            or p.role = 'professor' and a.active and exists (
                select 1 from public.teaching_assignments t
                where t.professor_id = p.id and t.subject_id = c.subject_id and t.period_id = c.period_id and t.active
            )
            or p.role = 'student' and exists (
                select 1 from public.enrollments e
                where e.student_id = p.id and e.subject_id = c.subject_id and e.period_id = c.period_id and e.active
            )
        )
    )
$$;

-- Una liga guardada al curso debe aplicar el mismo estado que Mis cursos.
create or replace function public._learning_require_course(p_course uuid, p_manage boolean default false)
returns text
language plpgsql volatile security definer set search_path = ''
as $$
declare
    person public.profiles%rowtype;
    course public.course_offerings%rowtype;
begin
    person := public._learning_require_actor();
    select c.* into course from public.course_offerings c where c.id = p_course and c.active for share of c;
    if not found then
        raise exception using errcode = '42501', message = 'No tienes acceso a este curso';
    end if;
    if person.role = 'control_escolar' then return person.role; end if;
    if person.role = 'professor' then
        perform t.id from public.teaching_assignments t
        join public.academic_periods a on a.id = t.period_id
        where t.professor_id = person.id and t.subject_id = course.subject_id
          and t.period_id = course.period_id and t.active and a.active
        for share of t, a;
        if found then return person.role; end if;
    elsif person.role = 'student' and not p_manage then
        perform e.id from public.enrollments e where e.student_id = person.id
            and e.subject_id = course.subject_id and e.period_id = course.period_id and e.active for share of e;
        if found then return person.role; end if;
    end if;
    raise exception using errcode = '42501', message = 'No tienes permiso para esta sección del curso';
end;
$$;

-- Conserva la autorización para la captura que abre el listado de seminaristas.
create or replace function public._lock_teaching_grade(p_assignment_id uuid, p_enrollment_id uuid)
returns void
language plpgsql volatile security definer set search_path = ''
as $$
begin
    perform e.id
    from public.enrollments e
    join public.teaching_assignments t
      on t.subject_id = e.subject_id and t.period_id = e.period_id
    join public.course_offerings c on c.subject_id=e.subject_id and c.period_id=e.period_id
    join public.academic_periods a on a.id = t.period_id
    join public.profiles teacher on teacher.id = t.professor_id
    join public.profiles student on student.id = e.student_id
    where e.id = p_enrollment_id and t.id = p_assignment_id
      and t.professor_id = auth.uid() and t.active and e.active and c.active
      and teacher.active and (teacher.role = 'control_escolar' or teacher.role = 'professor' and a.active)
      and student.active = true and student.role = 'student'
    for update of e
    for share of t, teacher, student, c, a;
    if not found then
        raise exception using errcode = '42501', message = 'No tienes acceso a esta calificación';
    end if;
end;
$$;
revoke all privileges on function public._lock_teaching_grade(uuid, uuid)
    from public, anon, authenticated;

create or replace function public.get_teaching_grade(p_assignment_id uuid, p_enrollment_id uuid)
returns table (
    enrollment_id uuid, published_score numeric, draft_score numeric,
    revision integer, has_unpublished_changes boolean
)
language plpgsql stable security definer set search_path = ''
as $$
begin
    if not exists (
        select 1 from public.enrollments e
        join public.teaching_assignments t
          on t.subject_id = e.subject_id and t.period_id = e.period_id
        join public.course_offerings c on c.subject_id=e.subject_id and c.period_id=e.period_id
        join public.academic_periods a on a.id = t.period_id
        join public.profiles teacher on teacher.id = t.professor_id
        join public.profiles student on student.id = e.student_id
        where e.id = p_enrollment_id and t.id = p_assignment_id
          and t.professor_id = auth.uid() and t.active and e.active and c.active
          and teacher.active and (teacher.role = 'control_escolar' or teacher.role = 'professor' and a.active)
          and student.active = true and student.role = 'student'
    ) then
        raise exception using errcode = '42501', message = 'No tienes acceso a esta calificación';
    end if;
    return query
        select e.id,
               case when g.published then g.score else null end,
               coalesce(d.score, case when g.published = false then g.score else null end),
               coalesce(d.revision, 0),
               coalesce(d.needs_publication, false)
        from public.enrollments e
        left join public.enrollment_grades g on g.enrollment_id = e.id
        left join public.enrollment_grade_drafts d on d.enrollment_id = e.id
        where e.id = p_enrollment_id;
end;
$$;

revoke all on function public.portal_set_academic_period_active(uuid, boolean),
    public._learning_can_course(uuid), public._learning_require_course(uuid, boolean)
from public, anon, authenticated;
grant execute on function public.portal_set_academic_period_active(uuid, boolean) to authenticated;

notify pgrst, 'reload schema';
commit;
