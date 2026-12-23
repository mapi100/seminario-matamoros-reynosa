-- Kardex por etapa con el formato del Seminario (hoja carta, firma del Secretario General).
-- Aplicar una vez, después de 20261218000000_kardex_signatures.sql. Se puede repetir sin efecto.
-- Solo LEE las calificaciones finales publicadas y los extraordinarios. No modifica notas,
-- inscripciones, boletas ni kardex ya emitidos. Las materias cursadas antes de usar el
-- portal se guardan aparte y nunca se mezclan con las calificaciones oficiales.
begin;
select pg_catalog.pg_advisory_xact_lock(72643219);

do $$
begin
    if to_regclass('public.kardex_issues') is null or to_regclass('public.student_formation_periods') is null
       or to_regclass('public.student_personal_records') is null or to_regclass('public.enrollment_final_details') is null
       or not exists(select 1 from pg_catalog.pg_attribute where attrelid='public.kardex_institution'::regclass
           and attname='secretary_general_name' and not attisdropped) then
        raise exception 'Instala primero las actualizaciones anteriores de kardex, etapas, expediente y extraordinarios. No se aplicó ningún cambio.';
    end if;
end;
$$;

-- El cargo ya existía. Solo cambia el nombre si nadie lo ha personalizado.
alter table public.kardex_institution alter column secretary_general_name
    set default 'Pbro. Mtro. Martín Nicolás Hinojosa Torres';
update public.kardex_institution set secretary_general_name='Pbro. Mtro. Martín Nicolás Hinojosa Torres',revision=revision+1
where secretary_general_name='Pbro. Martín Nicolás Hinojosa Torres';

-- FREC. (horas por semana) y materias que se acreditan sin número (AC).
create table if not exists public.kardex_subject_settings (
    subject_id uuid primary key references public.subjects(id) on delete cascade,
    frequency numeric(4,1) check(frequency between 0 and 40),
    accredited boolean not null default false,
    revision integer not null default 1,
    updated_by uuid not null references public.profiles(id) on delete restrict,
    updated_at timestamptz not null default now()
);
-- Trayectoria anterior al portal: años de cada etapa y materias de semestres previos.
create table if not exists public.kardex_prior_records (
    student_id uuid primary key references public.profiles(id) on delete restrict,
    title text not null default 'Sem.' check(title in ('Sem.','Diác.','')),
    stages jsonb not null default '{}'::jsonb check(jsonb_typeof(stages)='object'),
    semesters jsonb not null default '{}'::jsonb check(jsonb_typeof(semesters)='object'),
    revision integer not null default 1,
    updated_by uuid not null references public.profiles(id) on delete restrict,
    updated_at timestamptz not null default now()
);
alter table public.kardex_subject_settings enable row level security;
alter table public.kardex_prior_records enable row level security;
revoke all on public.kardex_subject_settings,public.kardex_prior_records from public,anon,authenticated;

create or replace function public._kardex_semester_label(p_semester integer)
returns text language sql immutable set search_path=''
as $$ select (array['1.er','2.º','3.er','4.º','5.º','6.º','7.º','8.º'])[p_semester]||' semestre' $$;

-- {2017,2019,2020} -> ["2017-2018","2019-2021"]: une ciclos escolares consecutivos.
create or replace function public._kardex_year_ranges(p_starts integer[])
returns jsonb language sql immutable set search_path=''
as $$
    select coalesce(jsonb_agg(first||'-'||last+1 order by first),'[]'::jsonb) from (
        select min(y) as first,max(y) as last from (
            select y,y-row_number() over(order by y)::integer as island
            from (select distinct y from unnest(p_starts) y where y is not null) d) i
        group by island) r
$$;
create or replace function public._kardex_range_starts(p_value text)
returns integer[] language sql immutable set search_path=''
as $$
    select coalesce(array_agg(y),'{}') from regexp_matches(coalesce(p_value,''),'([0-9]{4})-([0-9]{4})','g') m
        cross join lateral generate_series(m[1]::integer,m[2]::integer-1) y
$$;

create or replace function public._kardex_current_stage(p_student uuid)
returns text language sql stable security definer set search_path=''
as $$
    select coalesce(
        (select f.stage_code from public.student_formation_periods f join public.academic_periods a on a.id=f.period_id
            where f.student_id=p_student
            order by a.starts_on<=(now() at time zone 'America/Matamoros')::date desc,
                case when a.starts_on<=(now() at time zone 'America/Matamoros')::date then a.starts_on end desc,a.starts_on,a.id limit 1),
        (select s.code from public.kardex_prior_records r cross join lateral jsonb_object_keys(r.semesters) k
            join public.formation_stages s on s.code=split_part(k,'-',1)
            where r.student_id=p_student order by s.position desc limit 1))
$$;

create or replace function public._kardex_stage_record(p_student uuid,p_stage text default null)
returns jsonb language plpgsql volatile security definer set search_path=''
as $$
declare
    today date:=(now() at time zone 'America/Matamoros')::date;
    person public.profiles%rowtype; school public.kardex_students%rowtype; prior public.kardex_prior_records%rowtype;
    stage public.formation_stages%rowtype; other public.formation_stages%rowtype;
    details jsonb; institution public.kardex_institution%rowtype;
    current_stage text; current_semester integer; top integer:=0; available jsonb:='[]'; years jsonb:='[]'; semesters jsonb:='[]';
    portal jsonb:='[]'; rows jsonb; flat jsonb:='[]'; starts integer[]; ranges jsonb; first_semester integer;
    missing_identity text[]:='{}'; missing_origin text[]:='{}'; missing_stage text[]:='{}'; missing_grades text[]:='{}';
    empty_semesters jsonb:='[]'; pending jsonb:='[]'; checks jsonb; total numeric; counted integer; lowest numeric;
    no_frequency integer:=0; in_progress integer; result jsonb; n integer; place text; prior_years text; unplaced text;
begin
    select * into person from public.profiles p where p.id=p_student and (p.role='student'
        or exists(select 1 from public.kardex_students k where k.student_id=p.id)
        or exists(select 1 from public.enrollments e where e.student_id=p.id)
        or exists(select 1 from public.kardex_issues i where i.student_id=p.id));
    if person.id is null then raise exception using errcode='22023',message='Seminarista no encontrado'; end if;
    if p_stage is not null and not exists(select 1 from public.formation_stages where code=p_stage) then
        raise exception using errcode='22023',message='Etapa inválida'; end if;
    select * into school from public.kardex_students where student_id=p_student;
    select * into prior from public.kardex_prior_records where student_id=p_student;
    select * into institution from public.kardex_institution where id;
    details:=coalesce((select r.details from public.student_personal_records r where r.student_id=p_student),'{}'::jsonb);

    current_stage:=public._kardex_current_stage(p_student);
    select * into stage from public.formation_stages where code=coalesce(p_stage,current_stage);
    select coalesce(jsonb_agg(jsonb_build_object('code',s.code,'name',s.name) order by s.position),'[]') into available
        from public.formation_stages s where s.position<=greatest(stage.position,
            (select c.position from public.formation_stages c where c.code=current_stage));

    if school.student_number is null then missing_identity:=missing_identity||'matrícula'::text; end if;
    if school.birth_date is null then missing_identity:=missing_identity||'fecha de nacimiento'::text; end if;
    if school.entered_on is null then missing_identity:=missing_identity||'fecha de ingreso'::text; end if;
    if not public._catalog_text_has_content(details->>'home_parish') then missing_origin:=missing_origin||'parroquia'::text; end if;
    if not public._catalog_text_has_content(details->>'city') then missing_origin:=missing_origin||'ciudad'::text; end if;
    place:=btrim(details->>'city');
    if place is not null and strpos(place,',')=0 and public._catalog_text_has_content(details->>'state') then
        place:=place||', '||case when lower(btrim(details->>'state')) ~ '^tam(ps|aulipas)?\.?$' then 'Tam.' else btrim(details->>'state') end;
    end if;

    if stage.code is null then
        missing_stage:=missing_stage||'Asigna su etapa y semestre'::text;
    else
        select f.semester into current_semester from public.student_formation_periods f
            join public.academic_periods a on a.id=f.period_id
            where f.student_id=p_student and f.stage_code=stage.code and a.starts_on<=today
            order by a.starts_on desc,a.id limit 1;
        select string_agg(distinct a.name,', ') into unplaced from public.enrollments e
            join public.academic_periods a on a.id=e.period_id
            left join public.enrollment_grades g on g.enrollment_id=e.id and g.published
            where e.student_id=p_student and a.starts_on<=today and (e.active or g.enrollment_id is not null)
                and not exists(select 1 from public.student_formation_periods f where f.student_id=p_student and f.period_id=e.period_id);
        if unplaced is not null then missing_stage:=missing_stage||('Asigna etapa y semestre en '||unplaced); end if;

        -- Años de cada etapa: lo registrado aparte se une con los periodos del portal.
        if prior.stages ? 'menor' then
            years:=years||jsonb_build_object('code','menor','name','Integradora (Seminario Menor)',
                'years',public._kardex_year_ranges(public._kardex_range_starts(prior.stages->>'menor')));
        end if;
        for other in select * from public.formation_stages s where s.position<=stage.position order by s.position loop
            prior_years:=prior.stages->>other.code;
            select array_agg(extract(year from a.starts_on)::integer-case when extract(month from a.starts_on)<8 then 1 else 0 end),min(f.semester)
                into starts,first_semester from public.student_formation_periods f join public.academic_periods a on a.id=f.period_id
                where f.student_id=p_student and f.stage_code=other.code and a.starts_on<=today;
            if prior_years='none' and starts is null then continue; end if;
            ranges:=public._kardex_year_ranges(starts||public._kardex_range_starts(prior_years));
            if prior_years is null and coalesce(first_semester,99)>2 then
                missing_stage:=missing_stage||('Faltan los años de '||other.name); end if;
            years:=years||jsonb_build_object('code',other.code,'name',case other.code when 'introductorio' then 'Propedéutica (Curso Introductorio)'
                when 'filosofia' then 'Discipular (Filosofía)' else 'Configuradora (Teología)' end,'years',ranges);
        end loop;

        -- Un semestre cuenta cuando terminó su periodo o cuando ya tiene todas sus finales.
        with places as (
            select f.period_id,f.semester,a.name as period_name,a.starts_on,a.ends_on
            from public.student_formation_periods f join public.academic_periods a on a.id=f.period_id
            where f.student_id=p_student and f.stage_code=stage.code and a.starts_on<=today
        ), source as (
            select e.id,e.subject_id,s.code,s.name,p.period_id,p.period_name,p.starts_on,p.ends_on,p.semester,
                g.score as ordinary,case when g.score<70 and d.extra_score>=70 then d.extra_score::numeric else round(g.score) end as score,
                coalesce(g.score<70 and d.extra_score>=70,false) as extra,
                c.frequency,coalesce(c.accredited,false) as accredited,c.subject_id is not null as configured
            from public.enrollments e join places p on p.period_id=e.period_id join public.subjects s on s.id=e.subject_id
            left join public.enrollment_grades g on g.enrollment_id=e.id and g.published
            left join public.enrollment_final_details d on d.enrollment_id=e.id
            left join public.kardex_subject_settings c on c.subject_id=e.subject_id
            where e.student_id=p_student and (e.active or g.enrollment_id is not null)
        ), closed as (
            select p.*,p.ends_on<today or coalesce((select bool_and(x.ordinary is not null) from source x where x.period_id=p.period_id),false) as done
            from places p
        ), chosen as (
            -- Una materia repetida aparece una vez, con su intento más reciente.
            select x.*,row_number() over(partition by x.subject_id order by x.ends_on desc,x.starts_on desc,x.id desc) as attempt
            from source x join closed c on c.period_id=x.period_id and c.done
        )
        select greatest(coalesce((select max(semester) from closed where done),0),coalesce((select max(semester)-1 from closed where not done),0)),
            (select min(semester) from closed where not done),
            coalesce((select jsonb_agg(to_jsonb(c)-'attempt'-'starts_on'-'ends_on' order by c.semester,c.code,c.id) from chosen c where c.attempt=1),'[]')
        into top,in_progress,portal;
        select greatest(top,coalesce(max(split_part(k,'-',2)::integer),0)) into top
            from jsonb_object_keys(coalesce(prior.semesters,'{}'::jsonb)) k where split_part(k,'-',1)=stage.code;

        for n in 1..top loop
            select coalesce(jsonb_agg(r order by origin,position),'[]') into rows from (
                select 0 as origin,ordinality as position,jsonb_build_object('name',x->'name','frequency',x->'frequency',
                    'score',x->'score','mark',case when (x->>'accredited')::boolean then 'AC' else x->>'score' end,'prior',true) as r
                from jsonb_array_elements(coalesce(prior.semesters->(stage.code||'-'||n),'[]'::jsonb)) with ordinality t(x,ordinality)
                union all
                select 1,ordinality,jsonb_build_object('name',x->'name','code',x->'code','frequency',x->'frequency','score',x->'score',
                    'mark',case when (x->>'accredited')::boolean and (x->>'score')::numeric>=70 then 'AC' else x->>'score' end,'prior',false,
                    'extra',x->'extra','subject_id',x->'subject_id','period_id',x->'period_id','period_name',x->'period_name')
                from jsonb_array_elements(portal) with ordinality t(x,ordinality) where (x->>'semester')::integer=n
            ) y;
            semesters:=semesters||jsonb_build_object('semester',n,'rows',rows);
            flat:=flat||rows;
            if jsonb_array_length(rows)=0 then
                empty_semesters:=empty_semesters||to_jsonb(n);
                missing_grades:=missing_grades||('Falta capturar el '||public._kardex_semester_label(n));
            end if;
        end loop;
        select coalesce(jsonb_agg(jsonb_build_object('name',x->'name','semester',x->'semester','period',x->'period_name',
                'reason',case when x->>'ordinary' is null then 'pending' else 'rounding' end) order by (x->>'semester')::integer,x->>'name'),'[]')
            into pending from jsonb_array_elements(portal) x
            where x->>'ordinary' is null or ((x->>'ordinary')::numeric<70 and (x->>'score')::numeric>=70 and not (x->>'extra')::boolean);
        select missing_grades||coalesce(array_agg(t order by s),'{}') into missing_grades from (
            select (p->>'semester')::integer as s,case p->>'reason' when 'pending' then 'Sin publicar' else 'Redondeo por revisar' end||': '
                ||count(*)||' del '||public._kardex_semester_label((p->>'semester')::integer) as t
            from jsonb_array_elements(pending) p group by p->>'semester',p->>'reason') g;
        if top=0 then missing_grades:=missing_grades||'Aún no termina un semestre de esta etapa'::text; end if;
        select count(distinct x->>'subject_id') into no_frequency from jsonb_array_elements(portal) x where not (x->>'configured')::boolean;
    end if;

    select sum((r->>'mark')::numeric),count(*),min((r->>'mark')::numeric) into total,counted,lowest
        from jsonb_array_elements(flat) r where r->>'mark' ~ '^[0-9]';
    checks:=jsonb_build_array(
        jsonb_build_object('key','identity','label','Matrícula, nacimiento e ingreso','ok',cardinality(missing_identity)=0,
            'detail',case when cardinality(missing_identity)>0 then 'Falta: '||array_to_string(missing_identity,', ') end),
        jsonb_build_object('key','origin','label','Parroquia y ciudad','ok',cardinality(missing_origin)=0,
            'detail',case when cardinality(missing_origin)>0 then 'Falta: '||array_to_string(missing_origin,', ') end),
        jsonb_build_object('key','stages','label','Años de cada etapa','ok',cardinality(missing_stage)=0,
            'detail',nullif(array_to_string(missing_stage,'. '),''),'formation',stage.code is null or unplaced is not null),
        jsonb_build_object('key','grades','label','Calificaciones','ok',stage.code is not null and cardinality(missing_grades)=0,
            'detail',case when stage.code is null then 'Primero asigna su etapa' else nullif(array_to_string(missing_grades,'. '),'') end));

    -- Solo esta parte se imprime y se congela al emitir. No incluye CURP, domicilio ni observaciones.
    result:=jsonb_build_object('version',2,
        'student',jsonb_build_object('id',person.id,'full_name',person.full_name,'title',coalesce(prior.title,'Sem.'),
            'student_number',school.student_number,'birth_date',school.birth_date,'entered_on',school.entered_on,
            'parish',nullif(btrim(details->>'home_parish'),''),'city',place),
        'institution',jsonb_build_object('name','SEMINARIO DE MATAMOROS','issue_place',coalesce(institution.issue_place,'H. Matamoros, Tamaulipas'),
            'secretary_general_name',institution.secretary_general_name),
        'program',jsonb_build_object('name',stage.name),
        'stage',case when stage.code is not null then jsonb_build_object('code',stage.code,'name',stage.name,'semesters',stage.semesters) end,
        'years',years,'semesters',semesters,'rows',flat,
        'stats',jsonb_build_object('completed',top,'average',case when counted>0 and jsonb_array_length(empty_semesters)=0
            and jsonb_array_length(pending)=0 then round(total/counted,2) end));
    n:=(select count(*) from jsonb_array_elements(checks) c where not (c->>'ok')::boolean);
    return result||jsonb_build_object('token',md5(result::text),'checks',checks,'missing',n,'ready',n=0,
        'final',n=0 and top=stage.semesters and coalesce(lowest,100)>=70,
        'available',available,'active',person.active,'current_stage',current_stage,'current_semester',current_semester,'in_progress',in_progress,
        'pending',pending,'empty_semesters',empty_semesters,'subjects_without_frequency',no_frequency,
        'prior',jsonb_build_object('revision',coalesce(prior.revision,0),'title',coalesce(prior.title,'Sem.'),
            'stages',coalesce(prior.stages,'{}'::jsonb),'semesters',coalesce(prior.semesters,'{}'::jsonb)));
end;
$$;

create or replace function public.portal_kardex_stage_read(p_resource text,p_student uuid default null,p_stage text default null,
    p_search text default '',p_offset integer default 0,p_limit integer default 30,p_semester integer default null)
returns jsonb language plpgsql volatile security definer set search_path=''
as $$
declare needle text:=lower(btrim(coalesce(p_search,''))); result jsonb;
begin
    perform public._require_control_catalog_access();
    if p_offset is null or p_offset<0 or p_offset>100000 or p_limit is null or p_limit not between 1 and 50 or char_length(needle)>160
        or (p_stage is not null and not exists(select 1 from public.formation_stages where code=p_stage)) then
        raise exception using errcode='22023',message='Consulta inválida'; end if;
    if p_resource='record' then return public._kardex_stage_record(p_student,p_stage);
    elsif p_resource='students' then
        with people as (
            select p.id,p.full_name,p.active,k.student_number from public.profiles p
            left join public.kardex_students k on k.student_id=p.id
            where (p.role='student' or k.student_id is not null or exists(select 1 from public.enrollments e where e.student_id=p.id)
                    or exists(select 1 from public.kardex_issues i where i.student_id=p.id))
                and (needle='' or strpos(lower(p.full_name||' '||coalesce(k.student_number,'')||' '||coalesce(k.curp,'')),needle)>0)
                and (p_stage is null or public._kardex_current_stage(p.id)=p_stage)
            order by p.full_name,p.id offset p_offset limit p_limit+1
        ), numbered as (select *,row_number() over(order by full_name,id) as n from people)
        select jsonb_build_object('has_more',(select count(*)>p_limit from people),'items',coalesce(jsonb_agg(jsonb_build_object(
            'id',x.id,'full_name',x.full_name,'active',x.active,'student_number',x.student_number,
            'stage',r->'stage','semester',r->'current_semester','completed',r->'stats'->'completed','missing',r->'missing','ready',r->'ready')
            order by x.n),'[]')) into result
        from numbered x cross join lateral public._kardex_stage_record(x.id,null) r where x.n<=p_limit;
        return result;
    elsif p_resource='issues' then
        select jsonb_build_object('has_more',count(*)>p_limit,'items',coalesce(jsonb_agg(to_jsonb(i)-'n' order by i.n) filter(where i.n<=p_limit),'[]')) into result from (
            select id,folio,kind,issued_at,snapshot->'program'->>'name' as program_name,coalesce(snapshot->'version'='2'::jsonb,false) as sheet,
                snapshot->'stats'->'completed' as completed,snapshot->>'document_date' as document_date,
                row_number() over(order by issued_at desc,id) as n
            from public.kardex_issues where student_id=p_student order by issued_at desc,id offset p_offset limit p_limit+1) i;
        return result;
    elsif p_resource='subjects' then
        -- Materias de la etapa que ya tienen alumnos: frecuencia y tipo de acreditación.
        if p_stage is null then raise exception using errcode='22023',message='Selecciona una etapa'; end if;
        select jsonb_build_object('items',coalesce(jsonb_agg(to_jsonb(s) order by s.semester,s.code,s.subject_id),'[]')) into result from (
            select x.id as subject_id,x.code,x.name,min(f.semester) as semester,c.frequency,coalesce(c.accredited,false) as accredited,
                coalesce(c.revision,0) as revision
            from public.enrollments e join public.student_formation_periods f on f.student_id=e.student_id and f.period_id=e.period_id and f.stage_code=p_stage
            join public.subjects x on x.id=e.subject_id left join public.kardex_subject_settings c on c.subject_id=x.id
            group by x.id,x.code,x.name,c.frequency,c.accredited,c.revision limit 300) s;
        return result;
    elsif p_resource='template' then
        -- Nombres y frecuencias ya capturados para otro seminarista. Nunca devuelve sus calificaciones.
        if p_stage is null or p_semester is null then raise exception using errcode='22023',message='Selecciona etapa y semestre'; end if;
        select jsonb_agg(jsonb_build_object('name',x->'name','frequency',x->'frequency','accredited',x->'accredited') order by n) into result
        from (select semesters->(p_stage||'-'||p_semester) as list from public.kardex_prior_records
              where student_id is distinct from p_student and semesters ? (p_stage||'-'||p_semester) order by updated_at desc,student_id limit 1) t
        cross join lateral jsonb_array_elements(t.list) with ordinality j(x,n);
        if result is null then
            select jsonb_agg(jsonb_build_object('name',s.name,'frequency',s.frequency,'accredited',s.accredited) order by s.code,s.name) into result from (
                select distinct x.code,x.name,c.frequency,coalesce(c.accredited,false) as accredited
                from public.enrollments e join public.student_formation_periods f on f.student_id=e.student_id and f.period_id=e.period_id
                    and f.stage_code=p_stage and f.semester=p_semester
                join public.subjects x on x.id=e.subject_id left join public.kardex_subject_settings c on c.subject_id=x.id
                where e.active limit 30) s;
        end if;
        return jsonb_build_object('items',coalesce(result,'[]'::jsonb));
    end if;
    raise exception using errcode='22023',message='Sección de kardex inválida';
end;
$$;

create or replace function public.portal_kardex_stage_save(p_action text,p_student uuid,p_data jsonb)
returns jsonb language plpgsql volatile security definer set search_path=''
as $$
declare actor uuid; previous public.kardex_prior_records%rowtype; item jsonb; clean jsonb; list jsonb; entry record;
    value text; code text; semester integer; max_semester integer; current_revision integer; frequency numeric; score numeric; names text[];
    last_end integer; pair text; first_year integer; end_year integer;
begin
    perform pg_catalog.pg_advisory_xact_lock(72643219);
    actor:=public._require_control_catalog_access();
    if p_data is null or jsonb_typeof(p_data)<>'object' then raise exception using errcode='22023',message='Datos inválidos'; end if;
    if p_action='subjects' then
        if jsonb_typeof(p_data->'items') is distinct from 'array' or jsonb_array_length(p_data->'items') not between 1 and 300 then
            raise exception using errcode='22023',message='Lista de materias inválida'; end if;
        for item in select x from jsonb_array_elements(p_data->'items') x loop
            if coalesce(jsonb_typeof(item->'frequency'),'null') not in ('number','null') or jsonb_typeof(item->'accredited') is distinct from 'boolean' then
                raise exception using errcode='22023',message='Revisa las frecuencias'; end if;
            frequency:=(item->>'frequency')::numeric;
            if frequency not between 0 and 40 or frequency*10<>trunc(frequency*10) then
                raise exception using errcode='22023',message='La frecuencia son horas por semana, de 0 a 40'; end if;
            perform id from public.subjects where id=(item->>'subject_id')::uuid for share;
            if not found then raise exception using errcode='22023',message='Materia no encontrada'; end if;
            select revision into current_revision from public.kardex_subject_settings where subject_id=(item->>'subject_id')::uuid for update;
            if coalesce(current_revision,0)<>coalesce((item->>'revision')::integer,-1) then
                raise exception using errcode='PT409',message='Las frecuencias cambiaron; actualiza antes de guardar'; end if;
            insert into public.kardex_subject_settings(subject_id,frequency,accredited,updated_by)
                values((item->>'subject_id')::uuid,frequency,(item->>'accredited')::boolean,actor)
            on conflict(subject_id) do update set frequency=excluded.frequency,accredited=excluded.accredited,updated_by=actor,
                updated_at=now(),revision=public.kardex_subject_settings.revision+1;
        end loop;
        insert into public.management_events(actor_id,action,entity_id,details) values(actor,'kardex_subjects_save',actor,'{}'::jsonb);
        return jsonb_build_object('saved',true);
    elsif p_action not in ('stages','semester') or p_action is null then
        raise exception using errcode='22023',message='Acción de kardex inválida';
    end if;

    perform p.id from public.profiles p where p.id=p_student and (p.role='student'
        or exists(select 1 from public.kardex_students where student_id=p.id)
        or exists(select 1 from public.enrollments where student_id=p.id)) for share;
    if not found then raise exception using errcode='22023',message='Seminarista no encontrado'; end if;
    select * into previous from public.kardex_prior_records where student_id=p_student for update;
    if coalesce(previous.revision,0)<>coalesce((p_data->>'revision')::integer,-1) then
        raise exception using errcode='PT409',message='La trayectoria cambió; actualiza antes de guardar'; end if;

    if p_action='stages' then
        if p_data->>'title' is null or p_data->>'title' not in ('Sem.','Diác.','') or jsonb_typeof(p_data->'stages') is distinct from 'object' then
            raise exception using errcode='22023',message='Revisa el título y los años de cada etapa'; end if;
        clean:='{}'::jsonb;
        for entry in select k as key,v from jsonb_each_text(p_data->'stages') e(k,v) loop
            if entry.key<>'menor' and not exists(select 1 from public.formation_stages s where s.code=entry.key) then
                raise exception using errcode='22023',message='Etapa inválida'; end if;
            value:=btrim(coalesce(entry.v,''));
            if value='' then continue; end if;
            if value='none' and entry.key<>'menor' then clean:=clean||jsonb_build_object(entry.key,'none'); continue; end if;
            if char_length(value)>80 or value !~ '^[0-9]{4}-[0-9]{4}( *, *[0-9]{4}-[0-9]{4})*$' then
                raise exception using errcode='22023',message='Escribe los años así: 2017-2018. Si hubo una pausa, sepáralos con coma: 2017-2018, 2019-2022'; end if;
            last_end:=0;
            foreach pair in array regexp_split_to_array(value,' *, *') loop
                first_year:=left(pair,4)::integer;end_year:=right(pair,4)::integer;
                if first_year<1950 or end_year>2100 or end_year<=first_year or end_year-first_year>12 or first_year<last_end then
                    raise exception using errcode='22023',message='Revisa el orden de los años: '||pair; end if;
                last_end:=end_year;
            end loop;
            clean:=clean||jsonb_build_object(entry.key,regexp_replace(value,' *, *',', ','g'));
        end loop;
        insert into public.kardex_prior_records(student_id,title,stages,updated_by) values(p_student,p_data->>'title',clean,actor)
        on conflict(student_id) do update set title=excluded.title,stages=excluded.stages,updated_by=actor,updated_at=now(),
            revision=public.kardex_prior_records.revision+1;
    else
        code:=p_data->>'stage';semester:=(p_data->>'semester')::integer;
        select s.semesters into max_semester from public.formation_stages s where s.code=p_data->>'stage';
        if max_semester is null or semester is null or semester not between 1 and max_semester then
            raise exception using errcode='22023',message='Selecciona una etapa y un semestre válidos'; end if;
        if jsonb_typeof(p_data->'rows') is distinct from 'array' or jsonb_array_length(p_data->'rows')>30 then
            raise exception using errcode='22023',message='Registra hasta 30 materias por semestre'; end if;
        list:='[]'::jsonb;names:='{}';
        for item in select x from jsonb_array_elements(p_data->'rows') x loop
            value:=public._kardex_text(item->>'name',160,true);
            if lower(value)=any(names) then raise exception using errcode='22023',message='Materia repetida: '||value; end if;
            names:=names||lower(value);
            if coalesce(jsonb_typeof(item->'frequency'),'null') not in ('number','null') or coalesce(jsonb_typeof(item->'score'),'null') not in ('number','null')
                or jsonb_typeof(item->'accredited') is distinct from 'boolean' then
                raise exception using errcode='22023',message='Revisa la fila de '||value; end if;
            frequency:=(item->>'frequency')::numeric;score:=(item->>'score')::numeric;
            if frequency not between 0 and 40 or frequency*10<>trunc(frequency*10) then
                raise exception using errcode='22023',message='La frecuencia de '||value||' son horas por semana, de 0 a 40'; end if;
            if (item->>'accredited')::boolean then
                if score is not null then raise exception using errcode='22023',message='Una materia acreditada (AC) no lleva número: '||value; end if;
            elsif score is null or score not between 0 and 100 or score<>trunc(score) then
                raise exception using errcode='22023',message='Escribe la calificación de '||value||' de 0 a 100, sin decimales'; end if;
            list:=list||jsonb_build_object('name',value,'frequency',frequency,'score',trunc(score),'accredited',(item->>'accredited')::boolean);
        end loop;
        clean:=coalesce(previous.semesters,'{}'::jsonb)-(code||'-'||semester);
        if jsonb_array_length(list)>0 then clean:=clean||jsonb_build_object(code||'-'||semester,list); end if;
        insert into public.kardex_prior_records(student_id,semesters,updated_by) values(p_student,clean,actor)
        on conflict(student_id) do update set semesters=excluded.semesters,updated_by=actor,updated_at=now(),
            revision=public.kardex_prior_records.revision+1;
    end if;
    insert into public.management_events(actor_id,action,entity_id,details)
        values(actor,'kardex_prior_save',p_student,jsonb_build_object('section',p_action));
    return jsonb_build_object('saved',true);
exception when invalid_text_representation or numeric_value_out_of_range or check_violation then
    raise exception using errcode='22023',message='Revisa los datos del formulario';
end;
$$;

create or replace function public.portal_kardex_stage_issue(p_student uuid,p_stage text,p_date text,p_token text,p_request_id uuid)
returns jsonb language plpgsql volatile security definer set search_path=''
as $$
declare actor uuid; record jsonb; fingerprint text; existing public.kardex_issues%rowtype; folio_value text; n text; day date; kind_value text;
    today date:=(now() at time zone 'America/Matamoros')::date;
begin
    perform pg_catalog.pg_advisory_xact_lock(72643219);
    actor:=public._require_control_catalog_access();
    if p_request_id is null or p_stage is null then raise exception using errcode='22023',message='Solicitud inválida'; end if;
    day:=public._kardex_date(p_date);
    fingerprint:=md5(jsonb_build_object('student',p_student,'stage',p_stage,'date',day,'token',p_token,'version',2)::text);
    select * into existing from public.kardex_issues where id=p_request_id;
    if found then
        if existing.issued_by<>actor or existing.request_hash<>fingerprint then raise exception using errcode='PT409',message='Esta solicitud ya fue utilizada para otro documento'; end if;
        return jsonb_build_object('saved',true,'id',existing.id,'folio',existing.folio);
    end if;
    if day is null or day not between today-366 and today+60 then
        raise exception using errcode='22023',message='Revisa la fecha del documento'; end if;
    perform e.id from public.enrollments e where e.student_id=p_student order by e.id for share;
    record:=public._kardex_stage_record(p_student,p_stage);
    if p_token is distinct from record->>'token' then raise exception using errcode='PT409',message='Las calificaciones o los datos cambiaron. Actualiza y revisa la hoja antes de emitir'; end if;
    if not (record->>'ready')::boolean then raise exception using errcode='22023',message='Completa los datos pendientes antes de emitir el kardex'; end if;
    kind_value:=case when (record->>'final')::boolean then 'final' else 'partial' end;
    n:=nextval('public.kardex_folio_seq')::text;
    folio_value:='KDX-'||to_char(current_date,'YYYY')||'-'||lpad(n,greatest(6,length(n)),'0');
    insert into public.kardex_issues(id,student_id,issued_by,folio,kind,request_hash,snapshot)
        values(p_request_id,p_student,actor,folio_value,kind_value,fingerprint,
            record-'checks'-'missing'-'ready'-'final'-'available'-'active'-'current_stage'-'current_semester'-'in_progress'-'pending'-'empty_semesters'
                -'subjects_without_frequency'-'prior'||jsonb_build_object('document_date',day));
    insert into public.management_events(actor_id,action,entity_id,details)
        values(actor,'kardex_issue',p_request_id,jsonb_build_object('folio',folio_value,'kind',kind_value,'stage',p_stage));
    return jsonb_build_object('saved',true,'id',p_request_id,'folio',folio_value);
end;
$$;

revoke all on function public._kardex_semester_label(integer),public._kardex_year_ranges(integer[]),public._kardex_range_starts(text),
    public._kardex_current_stage(uuid),public._kardex_stage_record(uuid,text),
    public.portal_kardex_stage_read(text,uuid,text,text,integer,integer,integer),public.portal_kardex_stage_save(text,uuid,jsonb),
    public.portal_kardex_stage_issue(uuid,text,text,text,uuid) from public,anon,authenticated;
grant execute on function public.portal_kardex_stage_read(text,uuid,text,text,integer,integer,integer),
    public.portal_kardex_stage_save(text,uuid,jsonb),public.portal_kardex_stage_issue(uuid,text,text,text,uuid) to authenticated;
notify pgrst,'reload schema';
commit;
