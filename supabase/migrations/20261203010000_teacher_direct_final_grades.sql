-- Acceso docente a la captura directa de su propia clase.
begin;
select pg_catalog.pg_advisory_xact_lock(72643219);

create or replace function public._school_finals_snapshot(p_course uuid)
returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare result jsonb; students jsonb; c public.course_offerings%rowtype;
begin
 perform public._learning_require_course(p_course,true);
 select * into c from public.course_offerings where id=p_course;
 select coalesce(jsonb_agg(to_jsonb(x) order by x.name,x.enrollment_id),'[]') into students from (
  select e.id enrollment_id,p.id student_id,p.full_name name,k.student_number,
   case when g.published then g.score end published_score,coalesce(d.score,case when not g.published then g.score end) draft_score,coalesce(d.revision,0) revision,
   public._grading_calculate(p_course,e.id) calculation
  from public.enrollments e join public.profiles p on p.id=e.student_id
  left join public.kardex_students k on k.student_id=p.id
  left join public.enrollment_grades g on g.enrollment_id=e.id
  left join public.enrollment_grade_drafts d on d.enrollment_id=e.id
  where e.subject_id=c.subject_id and e.period_id=c.period_id and e.active and p.active and p.role='student'
 ) x;
 if jsonb_array_length(students)>500 then raise exception using errcode='22023',message='La clase supera el límite de 500 alumnos';end if;
 result:=jsonb_build_object('course',(select jsonb_build_object('id',c.id,'name',s.name,'period_name',p.name) from public.subjects s join public.academic_periods p on p.id=c.period_id where s.id=c.subject_id),'students',students);
 return result||jsonb_build_object('token',md5(result::text));
end;$$;
revoke all on function public._school_finals_snapshot(uuid) from public,anon,authenticated;

create or replace function public.portal_school_finals_save(p_course uuid,p_token text,p_items jsonb,p_reason text default '')
returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare actor uuid := auth.uid(); actor_role text; assignment uuid; state jsonb; r jsonb; before_row jsonb; eid uuid; score numeric; rev integer;
 reason text:=btrim(coalesce(p_reason,'')); changed integer:=0; audit_snapshot jsonb;
begin
 perform pg_catalog.pg_advisory_xact_lock(72643219);
 actor_role := public._learning_require_course(p_course,true);
 select t.id into assignment from public.course_offerings c join public.teaching_assignments t
   on t.subject_id=c.subject_id and t.period_id=c.period_id
   where c.id=p_course and t.professor_id=actor and t.active;
 -- El editor individual también bloquea la inscripción antes de escribir.
 perform e.id from public.enrollments e join public.course_offerings c
   on c.subject_id=e.subject_id and c.period_id=e.period_id
   where c.id=p_course and e.active order by e.id for update of e;
 state:=public._school_finals_snapshot(p_course);
 if p_token is null or p_token is distinct from state->>'token' then raise exception using errcode='PT409',message='Las notas o alumnos cambiaron. Actualiza y revisa antes de publicar.';end if;
 if p_items is null or jsonb_typeof(p_items)<>'array' or jsonb_array_length(p_items) not between 1 and 500
  or char_length(reason)>1000 then raise exception using errcode='22023',message='Selecciona entre 1 y 500 calificaciones finales';end if;
 if (select count(distinct x->>'enrollment_id') from jsonb_array_elements(p_items) x)<>jsonb_array_length(p_items) then
  raise exception using errcode='22023',message='Hay alumnos duplicados';end if;
 -- Validar el lote completo antes de escribir una sola nota.
 for r in select value from jsonb_array_elements(p_items) loop
  if jsonb_typeof(r)<>'object' or (r-'enrollment_id'-'score')<>'{}'::jsonb or jsonb_typeof(r->'score') is distinct from 'number' then
   raise exception using errcode='22023',message='Calificación final inválida';end if;
  eid:=(r->>'enrollment_id')::uuid;score:=(r->>'score')::numeric;
  if score is null or score not between 0 and 100 or score<>round(score,2) then raise exception using errcode='22023',message='La calificación final debe estar entre 0 y 10';end if;
  select x into before_row from jsonb_array_elements(state->'students') x where x->>'enrollment_id'=eid::text;
  if before_row is null then raise exception using errcode='42501',message='El alumno no pertenece a esta clase activa';end if;
  if ((before_row->>'published_score')::numeric is not null and score<>(before_row->>'published_score')::numeric
      or coalesce((before_row->'calculation'->>'configured')::boolean,false)) and char_length(reason)<10 then
   raise exception using errcode='22023',message='Explica la captura/corrección con al menos 10 caracteres';end if;
 end loop;
 for r in select value from jsonb_array_elements(p_items) loop
  eid:=(r->>'enrollment_id')::uuid;score:=(r->>'score')::numeric;
  select x into before_row from jsonb_array_elements(state->'students') x where x->>'enrollment_id'=eid::text;
  if score is not distinct from (before_row->>'published_score')::numeric then continue;end if;
  rev:=(before_row->>'revision')::integer+1;
  audit_snapshot:=jsonb_build_object('source',case actor_role when 'professor' then 'professor_manual' else 'control_escolar_manual' end,'score',score,'before',before_row,'reason',reason,'course_id',p_course);
  insert into public.learning_final_calculations(enrollment_id,snapshot,reason,actor_id,created_at) values(eid,audit_snapshot,reason,actor,now())
   on conflict(enrollment_id)do update set snapshot=excluded.snapshot,reason=excluded.reason,actor_id=excluded.actor_id,created_at=excluded.created_at;
  insert into public.enrollment_grades(enrollment_id,score,published)values(eid,score,true)
   on conflict(enrollment_id)do update set score=excluded.score,published=true;
  insert into public.enrollment_grade_drafts(enrollment_id,score,revision,needs_publication,updated_by)values(eid,score,rev,false,actor)
   on conflict(enrollment_id)do update set score=excluded.score,revision=excluded.revision,needs_publication=false,updated_by=excluded.updated_by,updated_at=now();
  insert into public.enrollment_grade_events(enrollment_id,actor_id,assignment_id,action,old_draft_score,old_published_score,score,revision)
   values(eid,actor,coalesce(assignment,p_course),'publish',(before_row->>'draft_score')::numeric,(before_row->>'published_score')::numeric,score,rev);
  insert into public.learning_audit(actor_id,course_id,action,entity_id,details)values(actor,p_course,'school_final_publish',eid,audit_snapshot);
  changed:=changed+1;
 end loop;
 return public._school_finals_snapshot(p_course)||jsonb_build_object('saved',true,'changed',changed);
exception when invalid_text_representation or numeric_value_out_of_range then raise exception using errcode='22023',message='Revisa alumnos y calificaciones finales';
end;$$;

notify pgrst, 'reload schema';
commit;
