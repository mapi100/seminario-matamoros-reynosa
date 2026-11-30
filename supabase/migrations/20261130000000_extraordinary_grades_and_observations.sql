-- Guarda extraordinarios y observaciones aparte de las finales y boletas emitidas.
begin;

select pg_catalog.pg_advisory_xact_lock(72643219);

do $$
begin
    if to_regprocedure('public.portal_group_final_grades_read(uuid,text)') is null
       or to_regprocedure('public._gradebook_read_before_categories(uuid,text,integer,integer)') is null
       or to_regprocedure('public._report_card_preview(uuid,uuid,jsonb)') is null then
        raise exception 'Instala primero las actualizaciones de finales por grupo, calificaciones por categoría y boletas.';
    end if;
end;
$$;

create table if not exists public.enrollment_final_details (
    enrollment_id uuid primary key references public.enrollments(id) on delete cascade,
    extra_score smallint check (extra_score between 0 and 70),
    observation text not null default '' check (char_length(observation) <= 1000),
    revision integer not null check (revision > 0),
    updated_by uuid not null,
    updated_at timestamptz not null default now()
);
alter table public.enrollment_final_details enable row level security;
revoke all on public.enrollment_final_details from public, anon, authenticated;

create or replace function public._extraordinary_token(p_enrollment uuid)
returns text language sql stable set search_path = ''
as $$
    select md5(jsonb_build_array(g.score, d.revision, coalesce(f.revision, 0))::text)
    from public.enrollment_grades g
    left join public.enrollment_grade_drafts d using (enrollment_id)
    left join public.enrollment_final_details f using (enrollment_id)
    where g.enrollment_id = p_enrollment and g.published and g.score < 70
$$;

-- Un cambio del docente conserva la observación. En una materia aprobada o
-- pendiente se puede guardar una observación sin tocar un extraordinario anterior.
create or replace function public._save_enrollment_final_detail(
    p_enrollment uuid, p_set_extra boolean, p_score smallint, p_observation text
)
returns void language plpgsql volatile set search_path = ''
as $$
declare
    previous public.enrollment_final_details%rowtype;
    new_extra smallint;
    new_observation text;
begin
    select * into previous from public.enrollment_final_details where enrollment_id = p_enrollment;
    new_extra := case when p_set_extra then p_score else previous.extra_score end;
    new_observation := coalesce(p_observation, previous.observation, '');
    if new_extra is not distinct from previous.extra_score
       and new_observation = coalesce(previous.observation, '') then
        return;
    end if;
    insert into public.enrollment_final_details(enrollment_id, extra_score, observation, revision, updated_by)
    values (p_enrollment, new_extra, new_observation, 1, auth.uid())
    on conflict (enrollment_id) do update
    set extra_score = excluded.extra_score, observation = excluded.observation,
        revision = public.enrollment_final_details.revision + 1,
        updated_by = excluded.updated_by, updated_at = now();
end;
$$;

create or replace function public.portal_course_extraordinary_save(p_course uuid, p_items jsonb)
returns jsonb language plpgsql volatile security definer set search_path = ''
as $$
declare
    item jsonb;
    enrollment uuid;
    score numeric;
    token text;
    saved jsonb := '[]';
begin
    perform pg_catalog.pg_advisory_xact_lock(72643219);
    perform public._learning_require_course(p_course, true);
    if jsonb_typeof(p_items) is distinct from 'array' then
        raise exception using errcode = '22023', message = 'Selecciona los extraordinarios que vas a guardar.';
    end if;
    if jsonb_array_length(p_items) not between 1 and 100
       or (select count(distinct x->>'enrollment_id') from jsonb_array_elements(p_items) x) <> jsonb_array_length(p_items) then
        raise exception using errcode = '22023', message = 'Selecciona entre 1 y 100 inscripciones distintas.';
    end if;

    for item in select value from jsonb_array_elements(p_items) loop
        if jsonb_typeof(item) <> 'object' or item - 'enrollment_id' - 'score' - 'token' <> '{}'::jsonb
           or coalesce(item->>'enrollment_id', '') !~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'
           or coalesce(jsonb_typeof(item->'score'), '') not in ('number', 'null') then
            raise exception using errcode = '22023', message = 'Revisa los extraordinarios que vas a guardar.';
        end if;
        enrollment := (item->>'enrollment_id')::uuid;
        score := (item->>'score')::numeric;
        if score is not null and (score not between 0 and 100 or score <> trunc(score)) then
            raise exception using errcode = '22023', message = 'Escribe una calificación de 0 a 10 con un decimal.';
        end if;
        perform e.id
        from public.enrollments e
        join public.course_offerings c using (subject_id, period_id)
        join public.profiles p on p.id = e.student_id
        where e.id = enrollment and c.id = p_course and e.active and p.active and p.role = 'student'
        for share of e, p;
        if not found then
            raise exception using errcode = '42501', message = 'La inscripción no pertenece a esta clase activa.';
        end if;
        token := public._extraordinary_token(enrollment);
        if token is null or token is distinct from item->>'token' then
            raise exception using errcode = 'PT409', message = 'Las notas cambiaron. Actualiza antes de guardar los extraordinarios.';
        end if;

        if score > 70 then score := 70; end if;
        perform public._save_enrollment_final_detail(enrollment, true, score::smallint, null);
        saved := saved || jsonb_build_array(jsonb_build_object(
            'enrollment_id', enrollment, 'score', score, 'token', public._extraordinary_token(enrollment)
        ));
    end loop;
    return jsonb_build_object('saved', true, 'items', saved);
end;
$$;

create or replace function public.portal_group_final_detail_save(
    p_period uuid, p_group text, p_token text, p_enrollment uuid, p_extra_score integer, p_observation text
)
returns jsonb language plpgsql volatile security definer set search_path = ''
as $$
declare
    snapshot jsonb;
    cell jsonb;
    eligible boolean;
begin
    perform pg_catalog.pg_advisory_xact_lock(72643219);
    perform public._require_control_catalog_access();
    if p_observation is null or char_length(p_observation) > 1000 or p_extra_score not between 0 and 100 then
        raise exception using errcode = '22023', message = 'Revisa la calificación y el límite de 1000 caracteres de la observación.';
    end if;

    snapshot := public._group_final_grades_snapshot(p_period, p_group);
    if p_token is distinct from snapshot->>'token' then
        raise exception using errcode = 'PT409', message = 'El grupo o sus notas cambiaron. Actualiza antes de guardar.';
    end if;
    select value into cell from jsonb_array_elements(snapshot->'cells')
    where value->>'enrollment_id' = p_enrollment::text and (value->>'editable')::boolean;
    if not found then
        raise exception using errcode = '22023', message = 'La inscripción no se puede editar en este grupo.';
    end if;

    eligible := coalesce((cell->>'score')::numeric < 70, false);
    if not eligible and p_extra_score is not null then
        raise exception using errcode = '22023', message = 'El extraordinario requiere una final ordinaria reprobada.';
    end if;
    if p_extra_score > 70 then p_extra_score := 70; end if;
    perform public._save_enrollment_final_detail(p_enrollment, eligible, p_extra_score::smallint, btrim(p_observation));
    return jsonb_build_object('saved', true, 'snapshot', public._group_final_grades_snapshot(p_period, p_group));
end;
$$;

create or replace function public._group_final_grades_snapshot(p_period uuid, p_group text)
returns jsonb
language plpgsql volatile security definer set search_path = ''
as $$
declare
    v_stage text;
    v_semester integer;
    v_result jsonb;
    v_revisions jsonb;
begin
    if p_period is null or not exists (select 1 from public.academic_periods where id = p_period)
       or p_group is null or p_group !~ '^(CI-[12]|[1-3]F-[1-6]|[1-4]T-[1-8])$' then
        raise exception using errcode = '22023', message = 'Selecciona un periodo y un grupo válidos.';
    end if;

    v_stage := case when left(p_group, 2) = 'CI' then 'introductorio'
                    when substr(p_group, 2, 1) = 'F' then 'filosofia' else 'teologia' end;
    v_semester := right(p_group, 1)::integer;
    if v_stage <> 'introductorio' and left(p_group, 1) <> ((v_semester + 1) / 2)::text then
        raise exception using errcode = '22023', message = 'Selecciona un grupo válido.';
    end if;

    -- Las bajas de inscripción no cuentan como pendientes. Las cuentas y clases
    -- inactivas conservan sus finales visibles en los periodos históricos.
    with roster as (
        select p.id, p.full_name as name, k.student_number,
               p.active and p.role = 'student' as editable, f.revision
        from public.student_formation_periods f
        join public.profiles p on p.id = f.student_id
        left join public.kardex_students k on k.student_id = p.id
        where f.period_id = p_period and f.stage_code = v_stage and f.semester = v_semester
    ), courses as (
        select c.id, c.subject_id, s.name, c.active,
               v.published is not null as configured, v.revision as scheme_revision,
               g.revision as group_revision
        from public.course_formation_groups g
        join public.course_offerings c on c.id = g.course_id
        join public.subjects s on s.id = c.subject_id
        left join public.learning_grading_schemes v on v.course_id = c.id
        where c.period_id = p_period and g.group_code = p_group
    ), cells as (
        select e.id as enrollment_id, e.student_id, c.id as course_id,
               case when g.published then g.score end as score,
               r.editable and c.active as editable,
               coalesce(g.published, false) or c.configured as requires_reason,
               case when g.published and g.score < 70 then f.extra_score end as extra_score,
               coalesce(f.observation, '') as observation, f.revision as detail_revision,
               g.score as grade_revision_score, d.revision as draft_revision,
               d.score as draft_revision_score, d.needs_publication as draft_needs_publication
        from public.enrollments e
        join roster r on r.id = e.student_id
        join courses c on c.subject_id = e.subject_id
        left join public.enrollment_grades g on g.enrollment_id = e.id
        left join public.enrollment_grade_drafts d on d.enrollment_id = e.id
        left join public.enrollment_final_details f on f.enrollment_id = e.id
        where e.period_id = p_period and e.active
    )
    select jsonb_build_object(
        'period_id', p_period,
        'group_code', p_group,
        'students', (select coalesce(jsonb_agg(to_jsonb(r) - 'revision' order by r.name, r.id), '[]') from roster r),
        'courses', (select coalesce(jsonb_agg(jsonb_build_object('id', c.id, 'name', c.name, 'active', c.active)
                                            order by c.name, c.id), '[]') from courses c),
        'cells', (select coalesce(jsonb_agg(to_jsonb(x) - 'grade_revision_score' - 'draft_revision'
                                              - 'draft_revision_score' - 'draft_needs_publication' - 'detail_revision'
                                            order by x.enrollment_id), '[]') from cells x),
        'outside_count', (select count(*) from public.enrollments e join roster r on r.id = e.student_id
                          left join public.enrollment_final_details f on f.enrollment_id = e.id
        where e.period_id = p_period and e.active
                            and not exists (select 1 from courses c where c.subject_id = e.subject_id))
    ), jsonb_build_array(
        (select jsonb_agg(jsonb_build_array(id, revision) order by id) from roster),
        (select jsonb_agg(jsonb_build_array(id, group_revision, scheme_revision) order by id) from courses),
        (select jsonb_agg(jsonb_build_array(enrollment_id, grade_revision_score, draft_revision,
                                           draft_revision_score, draft_needs_publication, detail_revision) order by enrollment_id) from cells)
    )
    into v_result, v_revisions;

    if jsonb_array_length(v_result->'students') > 500 or jsonb_array_length(v_result->'courses') > 100
       or jsonb_array_length(v_result->'students') * jsonb_array_length(v_result->'courses') > 10000 then
        raise exception using errcode = '22023', message = 'El grupo es demasiado grande. Consulta las finales desde cada clase.';
    end if;
    return v_result || jsonb_build_object('token', md5(jsonb_build_array(v_result, v_revisions)::text));
end;
$$;

create or replace function public.portal_gradebook_read(p_course uuid,p_resource text default 'book',p_offset integer default 0,p_limit integer default 30)
returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare result jsonb;rows jsonb;mode text;
begin
 result:=public._gradebook_read_before_categories(p_course,p_resource,p_offset,p_limit);
 select published->>'entry_mode' into mode from public.learning_grading_schemes where course_id=p_course;
 if p_resource='book' then
  select coalesce(jsonb_agg(x||jsonb_build_object(
   'extra_score',case when (x->>'final_score')::numeric<70 then f.extra_score end,
   'extra_token',public._extraordinary_token((x->>'enrollment_id')::uuid),
   'category_grades',(select coalesce(jsonb_agg(jsonb_build_object('category',g.category,'score',g.score,'published_score',g.published_score,'revision',g.revision) order by g.category),'[]')
   from public.learning_category_grades g where g.course_id=p_course and g.enrollment_id=(x->>'enrollment_id')::uuid)) order by position),'[]') into rows from jsonb_array_elements(result->'students') with ordinality as roster(x,position)
  left join public.enrollment_final_details f on f.enrollment_id=(x->>'enrollment_id')::uuid;
  result:=jsonb_set(result,'{students}',rows);
 end if;
 return result||jsonb_build_object('entry_mode',coalesce(mode,'activities'));
end;$$;

create or replace function public._report_card_preview(p_student uuid,p_period uuid,p_options jsonb)
returns jsonb language plpgsql volatile security definer set search_path=''
as $$
declare record jsonb; formation jsonb; period public.academic_periods%rowtype;
    rows jsonb; result jsonb; reasons jsonb:='[]'; cycle text; rector text; prefect text;
    start_year integer; item jsonb;
begin
    if p_options is null or jsonb_typeof(p_options)<>'object' then raise exception using errcode='22023',message='Opciones inválidas'; end if;
    select * into period from public.academic_periods where id=p_period;
    if not found then raise exception using errcode='22023',message='Selecciona un periodo académico válido'; end if;
    record:=public._kardex_record(p_student,null);
    select f into formation from jsonb_array_elements(record->'formation_history') f where (f->>'period_id')::uuid=p_period;
    start_year:=extract(year from period.starts_on)::integer-case when extract(month from period.starts_on)<8 then 1 else 0 end;
    cycle:=public._kardex_text(coalesce(p_options->>'cycle',start_year::text||'-'||(start_year+1)::text),9);
    if cycle is null or cycle !~ '^[0-9]{4}-[0-9]{4}$' or right(cycle,4)::integer<>left(cycle,4)::integer+1 then
        raise exception using errcode='22023',message='El ciclo debe contener dos años consecutivos: 2025-2026'; end if;
    rector:=public._kardex_text(coalesce(p_options->>'rector_name',record->'institution'->>'rector_name'),160);
    prefect:=public._kardex_text(coalesce(p_options->>'prefect_name',record->'institution'->>'prefect_name'),160);
    select coalesce(jsonb_agg(jsonb_build_object('enrollment_id',r->'enrollment_id','code',r->'code','name',r->'name',
        'source_score',r->'score','score',round((r->>'score')::numeric/10,1))
        || case when round((r->>'score')::numeric/10,1) < 7 and f.extra_score is not null
                then jsonb_build_object('extra_score', round(f.extra_score::numeric/10,1)) else '{}'::jsonb end order by r->>'code',r->>'enrollment_id'),'[]')
    into rows from jsonb_array_elements(record->'rows') r
    left join public.enrollment_final_details f on f.enrollment_id=(r->>'enrollment_id')::uuid
    where (r->>'period_id')::uuid=p_period and (r->>'enrollment_active')::boolean is true;
    if jsonb_array_length(rows)=0 then reasons:=reasons||jsonb_build_array('No hay materias inscritas en este periodo.'); end if;
    if record->'student'->>'student_number' is null then reasons:=reasons||jsonb_build_array('Registra la matrícula del alumno en Datos del alumno.'); end if;
    if formation is null then reasons:=reasons||jsonb_build_array('Asigna la etapa y el semestre del alumno para este periodo.'); end if;
    if rector is null or prefect is null then reasons:=reasons||jsonb_build_array('Completa los nombres del Rector y del Prefecto de Estudios.'); end if;
    for item in select * from jsonb_array_elements(rows) loop
        if item->>'score' is null then reasons:=reasons||jsonb_build_array('Falta publicar la calificación final de '||(item->>'name')||'.');
        elsif (item->>'source_score')::numeric<70 and (item->>'score')::numeric>=7 then
            reasons:=reasons||jsonb_build_array('Revisa la calificación final de '||(item->>'name')||': su redondeo cruza la mínima aprobatoria.');
        end if;
    end loop;
    result:=jsonb_build_object('version',1,'scale',10,'decimals',1,'pass_mark',7,
        'institution',jsonb_build_object('name','SEMINARIO DE MATAMOROS-REYNOSA'),
        'student',jsonb_build_object('id',record->'student'->'id','full_name',record->'student'->'full_name','student_number',record->'student'->'student_number'),
        'period',jsonb_build_object('id',period.id,'name',period.name,'starts_on',period.starts_on,'ends_on',period.ends_on),
        'formation',formation,'cycle',cycle,'rector_name',rector,'prefect_name',prefect,'rows',rows,
        'ready',jsonb_array_length(reasons)=0,'reasons',reasons);
    -- Incluye el token del expediente: una modificación concurrente obliga a revisar.
    return result||jsonb_build_object('token',md5(result::text||(record->>'token')));
end;
$$;

revoke all on function public._extraordinary_token(uuid),
    public._save_enrollment_final_detail(uuid,boolean,smallint,text),
    public._group_final_grades_snapshot(uuid,text),
    public._report_card_preview(uuid,uuid,jsonb),
    public.portal_course_extraordinary_save(uuid,jsonb),
    public.portal_group_final_detail_save(uuid,text,text,uuid,integer,text)
from public, anon, authenticated;

grant execute on function public.portal_course_extraordinary_save(uuid,jsonb),
    public.portal_group_final_detail_save(uuid,text,text,uuid,integer,text) to authenticated;

notify pgrst, 'reload schema';
commit;
