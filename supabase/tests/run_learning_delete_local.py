#!/usr/bin/env python3
"""Eliminación en el aula: PostgreSQL desechable, sin Supabase ni datos reales."""
import json,time
import run_learning_local as h

M,M2,MO=h.uid(70),h.uid(71),h.uid(72)
T1,T2,T3=h.uid(73),h.uid(74),h.uid(75)
FREE,SUB,GRADED,FILE,LOOSE,SCHEME,EXEMPT,OTHER=[h.uid(n) for n in range(80,88)]
AN,GLOBAL,ANO=h.uid(90),h.uid(91),h.uid(92)

def rpc(kind,id,token=None,who=h.P,course=h.K,commit=False):
    args=','.join([h.quote(kind),h.quote(course),h.quote(id),h.quote(token)])
    return h.actor(who,f'select public.portal_learning_delete({args})',commit=commit)
def look(kind,id,**k):return json.loads(h.sql(rpc(kind,id,**k)).stdout)
def protected():
    tables=['learning_submissions','learning_submission_files','learning_submission_history','learning_grades','learning_grade_exemptions','learning_grading_schemes','enrollments','enrollment_grades','enrollment_grade_drafts','enrollment_grade_events','profiles','course_offerings']
    return h.sql('select '+"||".join(f"(select count(*)||md5(coalesce(jsonb_agg(to_jsonb(x) order by to_jsonb(x)::text)::text,'')) from public.{t} x)" for t in tables)).stdout

def main():
    h.run('docker','run','--rm','-d','--name',h.NAME,'--network','none','-e','POSTGRES_HOST_AUTH_METHOD=trust','postgres:17-bookworm')
    for _ in range(100):
        logs=h.run('docker','logs',h.NAME,check=False)
        if 'PostgreSQL init process complete' in logs.stdout+logs.stderr and h.run('docker','exec',h.NAME,'pg_isready','-U','postgres',check=False).returncode==0:break
        time.sleep(.2)
    else:raise AssertionError('Postgres did not start')
    h.sql(h.AUTH);h.sql(h.STORAGE)
    for p in sorted((h.ROOT/'supabase/migrations').glob('*.sql')):h.sql(p.read_text())
    for who,name,role,active in [(h.A,'Alumno','student',True),(h.P,'Profesor','professor',True),(h.P2,'Otro','professor',True),(h.C,'Control','control_escolar',True),(h.IC,'Inactivo','control_escolar',False)]:
        h.sql(f"insert into auth.users values('{who}','{who}@example.invalid');insert into public.profiles(id,full_name,role,active) values('{who}','{name}','{role}',{str(active).lower()})")
    path=lambda c,t,n:f'{c}/{t}/{h.uid(n)}/lectura.pdf'
    work=lambda t,n:f'{h.K}/{t}/{h.A}/{h.uid(n)}/trabajo.pdf'
    scheme=json.dumps({'categories':[],'items':[{'id':SCHEME,'category':'tasks','share':1}]})
    h.sql(f"""
insert into public.subjects(id,code,name) values('{h.S}','HIS','Historia'),('{h.S2}','FIL','Filosofía');
insert into public.academic_periods(id,name,starts_on,ends_on) values('{h.T}','Semestre','2026-08-01','2026-12-18');
insert into public.course_offerings(id,subject_id,period_id) values('{h.K}','{h.S}','{h.T}'),('{h.L}','{h.S2}','{h.T}');
insert into public.enrollments(id,student_id,subject_id,period_id) values('{h.EA}','{h.A}','{h.S}','{h.T}');
insert into public.enrollment_grades(enrollment_id,score,published) values('{h.EA}',85.5,true);
insert into public.teaching_assignments(id,professor_id,subject_id,period_id) values('{h.TA}','{h.P}','{h.S}','{h.T}');
insert into public.learning_modules(id,course_id,title,published) values('{M}','{h.K}','Syllabus',true),('{M2}','{h.K}','Otra',true),('{MO}','{h.L}','Ajena',true);
insert into public.learning_topics(id,course_id,module_id,title,published) values('{T1}','{h.K}','{M}','Uno',true),('{T2}','{h.K}','{M}','Dos',true),('{T3}','{h.K}','{M2}','Tres',true);
insert into public.learning_topic_progress(topic_id,student_id,completed) values('{T1}','{h.A}',true),('{T3}','{h.A}',true);
insert into public.learning_assignments(id,course_id,title,published) select x::uuid,'{h.K}','Tarea',true from unnest(array['{FREE}','{SUB}','{GRADED}','{FILE}','{LOOSE}','{SCHEME}','{EXEMPT}']) x;
insert into public.learning_assignments(id,course_id,title) values('{OTHER}','{h.L}','Ajena');
insert into public.learning_submissions(assignment_id,enrollment_id,body) values('{SUB}','{h.EA}','Trabajo');
insert into public.learning_grades(assignment_id,enrollment_id,score,graded_by) values('{GRADED}','{h.EA}',90,'{h.P}');
insert into public.learning_grade_exemptions values('{EXEMPT}','{h.EA}','Motivo de prueba','{h.P}');
insert into public.learning_submission_files(assignment_id,enrollment_id,object_path,name,size,mimetype,uploaded_by) values('{FILE}','{h.EA}','{work(FILE,40)}','t.pdf',5,'application/pdf','{h.A}');
insert into storage.objects(bucket_id,name,owner_id) values('portal-coursework','{work(LOOSE,41)}','{h.A}'),('portal-coursework','{work(FILE,40)}','{h.A}');
insert into public.learning_grading_schemes(course_id,published,updated_by) values('{h.K}','{scheme}','{h.P}');
insert into public.learning_announcements(id,course_id,author_id,title,body) values('{AN}','{h.K}','{h.P}','Aviso','x'),('{GLOBAL}',null,'{h.C}','Global','x'),('{ANO}','{h.L}','{h.C}','Ajeno','x');
insert into storage.objects(bucket_id,name,owner_id) select 'portal-content',x,'{h.P}' from unnest(array['{path(h.K,T1,50)}','{path(h.K,T1,51)}','{path(h.K,T3,52)}']) x;
insert into public.learning_content_files(course_id,topic_id,object_path,name,size,mimetype,uploaded_by) values('{h.K}','{T1}','{path(h.K,T1,50)}','a.pdf',5,'application/pdf','{h.P}'),('{h.K}','{T3}','{path(h.K,T3,52)}','b.pdf',5,'application/pdf','{h.P}');
""")
    before=protected()
    h.test('sin permiso anónimo',"select has_function_privilege('anon','public.portal_learning_delete(text,uuid,uuid,text)','EXECUTE') or has_function_privilege('anon','public.portal_learning_cleanup_ack()','EXECUTE')",'f')
    for who in [h.A,h.P2,h.IC,h.N]:
        h.test('no autorizado '+who[-2:],rpc('module',M,who=who),error='42501')
    for kind,id in [('module',MO),('assignment',OTHER),('announcement',ANO),('announcement',GLOBAL),('module',T1)]:
        h.test('no alcanza otro curso o tipo: '+kind,rpc(kind,id),error='22023')
    h.test('profesor no toca lo institucional',rpc('announcement',GLOBAL,course=None),error='42501')
    h.test('Control no usa lo institucional para borrar un curso',rpc('module',M,who=h.C,course=None),error='42501')
    for kind in ['event','enrollment','']:h.test('tipo inválido '+kind,rpc(kind,M),error='22023')
    for name,id in [('entrega',SUB),('calificación',GRADED),('archivo entregado',FILE),('archivo a medio subir',LOOSE),('criterio de evaluación',SCHEME),('exención',EXEMPT)]:
        info=look('assignment',id);h.check('avisa bloqueo por '+name,info['blocked'] is True)
        for who in [h.P,h.C]:h.test('ni con token se borra: '+name,rpc('assignment',id,info['token'],who=who),error='22023')
    info=look('module',M);h.check('vista previa cuenta sin borrar',(info['topics'],info['files'],info['blocked'],info['title'])==(2,1,False,'Syllabus'),info)
    h.test('la vista previa no modifica',"select count(*) from public.learning_topics",3)
    h.test('token incorrecto',rpc('module',M,'0'*32),error='PT409')
    h.sql(f"update public.learning_topics set title='Uno cambiado' where id='{T1}'")
    h.test('token viejo si cambió un contenido',rpc('module',M,info['token']),error='PT409')
    info=look('module',M);done=look('module',M,token=info['token'],commit=True)
    h.check('borra la unidad y devuelve sus archivos',done['deleted'] and done['paths']==[path(h.K,T1,50)],done)
    h.test('solo queda la otra unidad',f"select string_agg(title,',' order by title) from public.learning_modules where course_id='{h.K}'",'Otra')
    h.test('la otra unidad conserva contenido, avance y archivo',"select (select count(*) from public.learning_topics)||'/'||(select count(*) from public.learning_topic_progress)||'/'||(select count(*) from public.learning_content_files)",'1/1/1')
    h.test('repetir es seguro',rpc('module',M,info['token']),error='22023')
    h.test('en cola: registrado y subida suelta',"select count(*) from public.portal_file_cleanup",2)
    h.test('otro profesor no puede borrar la cola',h.actor(h.P2,'with d as (delete from storage.objects returning 1) select count(*) from d'),0)
    h.test('alumno no puede borrar contenido',h.actor(h.A,"with d as (delete from storage.objects where bucket_id='portal-content' returning 1) select count(*) from d"),0)
    h.test('no se quita de la cola lo que sigue guardado',h.actor(h.P,'select public.portal_learning_cleanup_ack()',commit=True),2)
    h.test('el profesor solo puede borrar esos dos archivos',h.actor(h.P,'with d as (delete from storage.objects returning 1) select count(*) from d',commit=True),2)
    h.test('cola vacía al confirmar',h.actor(h.P,'select public.portal_learning_cleanup_ack()',commit=True),0)
    h.test('alumno no confirma limpieza',h.actor(h.A,'select public.portal_learning_cleanup_ack()'),error='42501')
    for kind,id,who,course in [('topic',T3,h.C,h.K),('assignment',FREE,h.P,h.K),('announcement',AN,h.P,h.K),('announcement',GLOBAL,h.C,None)]:
        info=look(kind,id,who=who,course=course);h.check('se puede eliminar '+kind,not info['blocked'])
        h.check('eliminado '+kind,look(kind,id,who=who,course=course,token=info['token'],commit=True)['deleted'])
    h.test('Control limpia lo suyo',h.actor(h.C,"with d as (delete from storage.objects where bucket_id='portal-content' returning 1) select count(*) from d",commit=True),1)
    h.test('las tareas con trabajo siguen',f"select count(*) from public.learning_assignments where course_id='{h.K}'",6)
    h.test('los trabajos de alumnos siguen guardados',"select count(*) from storage.objects where bucket_id='portal-coursework'",2)
    h.test('queda bitácora de cada eliminación',"select count(*) from public.learning_audit where action like '%_delete'",5)
    h.check('entregas, calificaciones, inscripciones y personas idénticas',protected()==before)
    print(f'PASS {h.checks} comprobaciones de eliminación')

if __name__=='__main__':
    try:main()
    finally:h.run('docker','rm','-f',h.NAME,check=False)
