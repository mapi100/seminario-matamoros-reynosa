-- Lista de finales ordinarias reprobadas por periodo para Control Escolar.
-- Solo instala funciones y permisos. Las notas y boletas vigentes se conservan.
begin;
select pg_catalog.pg_advisory_xact_lock(72643219);

create or replace function public._apply_final_grade_changes(
    p_snapshot jsonb, p_items jsonb, p_reason text
)
returns integer
language plpgsql volatile security definer set search_path = ''
as $$
declare
    v_actor uuid;
    v_item jsonb;
    v_course record;
    v_pending record;
    v_revision integer;
    v_course_state jsonb;
    v_saved jsonb;
    v_changed integer := 0;
    v_score numeric;
    v_reason text := btrim(coalesce(p_reason, ''));
begin
    v_actor := public._require_control_catalog_access();

    if p_items is null or jsonb_typeof(p_items) <> 'array' then
        raise exception using errcode = '22023', message = 'Selecciona las notas que vas a publicar.';
    end if;
    if jsonb_array_length(p_items) not between 1 and 500 or char_length(v_reason) > 1000 then
        raise exception using errcode = '22023', message = 'Selecciona entre 1 y 500 notas finales por publicación.';
    end if;

    for v_item in select value from jsonb_array_elements(p_items) loop
        if jsonb_typeof(v_item) <> 'object' or v_item - 'enrollment_id' - 'score' <> '{}'::jsonb
           or jsonb_typeof(v_item->'enrollment_id') is distinct from 'string'
           or (v_item->>'enrollment_id') !~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'
           or coalesce(jsonb_typeof(v_item->'score'), '') not in ('number', 'null') then
            raise exception using errcode = '22023', message = 'Revisa las inscripciones y las notas que vas a publicar.';
        end if;
        v_score := (v_item->>'score')::numeric;
        if v_score is not null and (v_score not between 0 and 100 or v_score <> trunc(v_score)) then
            raise exception using errcode = '22023', message = 'Escribe una calificación de 0 a 10 con un decimal.';
        end if;
    end loop;

    if (select count(distinct item->>'enrollment_id') from jsonb_array_elements(p_items) item)
        <> jsonb_array_length(p_items) then
        raise exception using errcode = '22023', message = 'Hay notas duplicadas en la selección.';
    end if;

    if exists (
        select 1 from jsonb_array_elements(p_items) item
        where not exists (
            select 1 from jsonb_array_elements(p_snapshot->'cells') cell
            where cell->>'enrollment_id' = item->>'enrollment_id' and (cell->>'editable')::boolean
        )
    ) then
        raise exception using errcode = '22023', message = 'Una inscripción no está activa o no pertenece al grupo seleccionado.';
    end if;

    -- La captura numérica conserva sus validaciones y auditoría.
    for v_course in
        select (cell->>'course_id')::uuid as id, jsonb_agg(item order by item->>'enrollment_id') as items
        from jsonb_array_elements(p_items) item
        join jsonb_array_elements(p_snapshot->'cells') cell on cell->>'enrollment_id' = item->>'enrollment_id'
        where item->>'score' is not null
          and (cell->>'score')::numeric is distinct from (item->>'score')::numeric
        group by 1
        order by 1
    loop
        v_course_state := public._school_finals_snapshot(v_course.id);
        v_saved := public.portal_school_finals_save(v_course.id, v_course_state->>'token', v_course.items, v_reason);
        v_changed := v_changed + (v_saved->>'changed')::integer;
    end loop;

    -- Una nota pendiente conserva su revisión y el historial. Un borrador
    -- docente con cambios sin publicar es independiente de la nota final.
    for v_pending in
        select (cell->>'enrollment_id')::uuid as enrollment_id,
               (cell->>'course_id')::uuid as course_id,
               (cell->>'score')::numeric as previous_final,
               d.score as previous_draft
        from jsonb_array_elements(p_items) item
        join jsonb_array_elements(p_snapshot->'cells') cell on cell->>'enrollment_id' = item->>'enrollment_id'
        left join public.enrollment_grade_drafts d on d.enrollment_id = (cell->>'enrollment_id')::uuid
        where item->'score' = 'null'::jsonb and cell->>'score' is not null
        order by (cell->>'enrollment_id')::uuid
    loop
        update public.enrollment_grades
        set score = null, published = false
        where enrollment_id = v_pending.enrollment_id;

        insert into public.enrollment_grade_drafts as d
            (enrollment_id, score, revision, needs_publication, updated_by)
        values (v_pending.enrollment_id, null, 1, false, v_actor)
        on conflict (enrollment_id) do update
        set revision = d.revision + 1,
            score = case when d.needs_publication then d.score end,
            updated_by = case when d.needs_publication then d.updated_by else excluded.updated_by end,
            updated_at = case when d.needs_publication then d.updated_at else now() end
        returning revision into v_revision;

        insert into public.enrollment_grade_events
            (enrollment_id, actor_id, assignment_id, action, old_draft_score, old_published_score, score, revision)
        values (v_pending.enrollment_id, v_actor, v_pending.course_id, 'unpublish',
                v_pending.previous_draft, v_pending.previous_final, null, v_revision);
        insert into public.learning_audit(actor_id, course_id, action, entity_id, details)
        values (v_actor, v_pending.course_id, 'school_final_unpublish', v_pending.enrollment_id,
                jsonb_build_object('before', v_pending.previous_final, 'after', null));
        v_changed := v_changed + 1;
    end loop;

    return v_changed;
end;
$$;

create or replace function public.portal_group_final_grades_save(
    p_period uuid, p_group text, p_token text, p_items jsonb, p_reason text, p_confirmed boolean
)
returns jsonb
language plpgsql volatile security definer set search_path = ''
as $$
declare
    v_snapshot jsonb;
    v_changed integer;
begin
    perform pg_catalog.pg_advisory_xact_lock(72643219);
    perform public._require_control_catalog_access();
    if p_confirmed is distinct from true then
        raise exception using errcode = '22023', message = 'Confirma la publicación de las notas finales.';
    end if;

    v_snapshot := public._group_final_grades_snapshot(p_period, p_group);
    if p_token is null or p_token is distinct from v_snapshot->>'token' then
        raise exception using errcode = 'PT409', message = 'El grupo o sus notas cambiaron. Actualiza y vuelve a revisar antes de publicar.';
    end if;

    v_changed := public._apply_final_grade_changes(v_snapshot, p_items, p_reason);
    return jsonb_build_object('saved', true, 'changed', v_changed,
                              'snapshot', public._group_final_grades_snapshot(p_period, p_group));
end;
$$;

create or replace function public._failed_final_grades_snapshot(p_period uuid)
returns jsonb
language sql volatile security definer set search_path = ''
as $$
    with failing as (
        select e.id as enrollment_id, p.id as student_id, p.full_name as student_name,
               k.student_number, c.id as course_id, s.name as subject_name,
               coalesce(m.group_code, case f.stage_code
                   when 'introductorio' then 'CI-' || f.semester
                   when 'filosofia' then ((f.semester + 1) / 2)::text || 'F-' || f.semester
                   when 'teologia' then ((f.semester + 1) / 2)::text || 'T-' || f.semester
               end) as group_code,
               g.score, x.extra_score, coalesce(x.observation, '') as observation,
               p.active and p.role = 'student' and coalesce(c.active, false) as editable,
               d.revision as draft_revision, x.revision as detail_revision
        from public.enrollments e
        join public.enrollment_grades g on g.enrollment_id = e.id and g.published and g.score < 70
        join public.profiles p on p.id = e.student_id
        join public.subjects s on s.id = e.subject_id
        left join public.kardex_students k on k.student_id = p.id
        left join public.course_offerings c on c.subject_id = e.subject_id and c.period_id = e.period_id
        left join public.course_formation_groups m on m.course_id = c.id
        left join public.student_formation_periods f on f.student_id = e.student_id and f.period_id = e.period_id
        left join public.enrollment_grade_drafts d on d.enrollment_id = e.id
        left join public.enrollment_final_details x on x.enrollment_id = e.id
        where e.period_id = p_period and e.active
    )
    select jsonb_build_object(
        'period_id', p_period,
        'cells', coalesce(jsonb_agg(to_jsonb(r) - 'draft_revision' - 'detail_revision'
                                   order by student_name, subject_name, enrollment_id), '[]'::jsonb),
        'token', md5(coalesce(jsonb_agg(to_jsonb(r) order by enrollment_id), '[]'::jsonb)::text)
    )
    from failing r;
$$;

create or replace function public.portal_failed_final_grades_read(p_period uuid default null)
returns jsonb
language plpgsql volatile security definer set search_path = ''
as $$
declare
    period uuid := p_period;
    periods jsonb;
    today date := (now() at time zone 'America/Matamoros')::date;
begin
    perform pg_catalog.pg_advisory_xact_lock_shared(72643219);
    perform public._require_control_catalog_access();
    select coalesce(jsonb_agg(jsonb_build_object('id', id, 'name', name) order by starts_on desc, id), '[]'::jsonb)
    into periods from public.academic_periods;

    if period is null then
        select id into period from public.academic_periods
        order by case when today between starts_on and ends_on then 0
                      when starts_on <= today then 1 else 2 end,
                 case when starts_on > today then starts_on end, starts_on desc, id
        limit 1;
    elsif not exists (select 1 from public.academic_periods where id = period) then
        raise exception using errcode = '22023', message = 'El periodo ya no está disponible.';
    end if;

    return jsonb_build_object('periods', periods, 'period_id', period,
                              'snapshot', public._failed_final_grades_snapshot(period));
end;
$$;

create or replace function public.portal_failed_final_grades_save(
    p_period uuid, p_token text, p_items jsonb, p_reason text, p_confirmed boolean
)
returns jsonb
language plpgsql volatile security definer set search_path = ''
as $$
declare
    v_snapshot jsonb;
    v_changed integer;
begin
    perform pg_catalog.pg_advisory_xact_lock(72643219);
    perform public._require_control_catalog_access();
    if p_confirmed is distinct from true then
        raise exception using errcode = '22023', message = 'Confirma la publicación de las notas finales.';
    end if;
    if p_period is null or not exists (select 1 from public.academic_periods where id = p_period) then
        raise exception using errcode = '22023', message = 'El periodo ya no está disponible.';
    end if;

    -- El editor individual también bloquea la inscripción antes de escribir.
    perform e.id from public.enrollments e join public.enrollment_grades g on g.enrollment_id = e.id
    where e.period_id = p_period and e.active and g.published and g.score < 70
    order by e.id for update of e;

    v_snapshot := public._failed_final_grades_snapshot(p_period);
    if p_token is null or p_token is distinct from v_snapshot->>'token' then
        raise exception using errcode = 'PT409', message = 'La lista de reprobados cambió. Actualiza antes de publicar.';
    end if;

    v_changed := public._apply_final_grade_changes(v_snapshot, p_items, p_reason);
    return jsonb_build_object('saved', true, 'changed', v_changed,
                              'snapshot', public._failed_final_grades_snapshot(p_period));
end;
$$;

create or replace function public.portal_failed_final_detail_save(
    p_period uuid, p_token text, p_enrollment uuid, p_extra_score integer, p_observation text
)
returns jsonb
language plpgsql volatile security definer set search_path = ''
as $$
declare
    v_snapshot jsonb;
begin
    perform pg_catalog.pg_advisory_xact_lock(72643219);
    perform public._require_control_catalog_access();
    if p_observation is null or char_length(p_observation) > 1000 or p_extra_score not between 0 and 100 then
        raise exception using errcode = '22023', message = 'Revisa la calificación y el límite de 1000 caracteres de la observación.';
    end if;

    perform e.id from public.enrollments e where e.id = p_enrollment and e.period_id = p_period for update of e;
    v_snapshot := public._failed_final_grades_snapshot(p_period);
    if p_token is null or p_token is distinct from v_snapshot->>'token' then
        raise exception using errcode = 'PT409', message = 'La lista de reprobados cambió. Actualiza antes de guardar.';
    end if;
    if not exists (select 1 from jsonb_array_elements(v_snapshot->'cells') cell
                   where cell->>'enrollment_id' = p_enrollment::text and (cell->>'editable')::boolean) then
        raise exception using errcode = '22023', message = 'Solo se pueden editar extraordinarios de inscripciones activas con una final ordinaria reprobada.';
    end if;

    if p_extra_score > 70 then p_extra_score := 70; end if;
    perform public._save_enrollment_final_detail(p_enrollment, true, p_extra_score::smallint, btrim(p_observation));
    return jsonb_build_object('saved', true, 'snapshot', public._failed_final_grades_snapshot(p_period));
end;
$$;

revoke all on function public._apply_final_grade_changes(jsonb,jsonb,text),
    public._failed_final_grades_snapshot(uuid) from public, anon, authenticated;
revoke all on function public.portal_failed_final_grades_read(uuid),
    public.portal_failed_final_grades_save(uuid,text,jsonb,text,boolean),
    public.portal_failed_final_detail_save(uuid,text,uuid,integer,text) from public, anon, authenticated;
grant execute on function public.portal_failed_final_grades_read(uuid),
    public.portal_failed_final_grades_save(uuid,text,jsonb,text,boolean),
    public.portal_failed_final_detail_save(uuid,text,uuid,integer,text) to authenticated;

notify pgrst, 'reload schema';
commit;
