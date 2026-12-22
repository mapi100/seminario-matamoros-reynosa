"""Archivo anual. PostgreSQL desechable, sin red ni cuentas reales."""
import json
import run_kardex_local as k
h=k.h


def main():
    k.bootstrap()
    migration=next((h.ROOT/'supabase/migrations').glob('*academic_archive.sql'))
    h.sql(migration.read_text())
    query='select public.portal_academic_archive(2024)'
    for who in [h.A,h.P,h.IC,h.N]:
        h.test('Solo Control activo',h.actor(who,query),error='42501')
    h.test('Sin acceso anónimo',h.actor(None,query,role='anon'),error='42501')
    h.test('Sin ciclos inventados',h.actor(h.C,'select public.portal_academic_archive(2030)'),error='22023')
    h.sql(f"""
        insert into public.teaching_assignments(professor_id,subject_id,period_id) values('{h.P}','{h.S}','{h.T}');
        insert into public.learning_assignments(id,course_id,title) values('{h.uid(810)}','{h.K}','Lectura');
        insert into public.learning_submission_files(assignment_id,enrollment_id,object_path,name,size,mimetype,uploaded_by)
        values('{h.uid(810)}','{h.EA}','registrado.txt','tarea.txt',6,'text/plain','{h.A}');
        insert into storage.objects(bucket_id,name,metadata) values
        ('portal-coursework','registrado.txt','{{"size":6}}'),('portal-coursework','otro.txt','{{"size":10}}');
        insert into public.report_card_issues(id,student_id,period_id,issued_by,folio,request_hash,snapshot) values
        ('{h.uid(815)}','{h.A}','{h.T}','{h.C}','B1','prueba',
          '{{"token":"SENSIBLE","student":{{"curp":"CONFIDENCIAL","full_name":"Alfa"}},"rows":[{{"name":"Historia","score":5}}]}}');
        insert into public.kardex_issues(id,student_id,issued_by,folio,kind,request_hash,snapshot) values
        ('{h.uid(814)}','{h.A}','{h.C}','K1','partial','prueba',
          '{{"student":{{"curp":"CONFIDENCIAL","full_name":"Alfa"}},"rows":[{{"period_id":"{h.T}","name":"Historia","score":50}},{{"period_id":"{k.T3}","name":"OTROCICLO"}}]}}');
    """)
    h.test('Control solo accede al adjunto registrado',h.actor(h.C,'select count(*) from storage.objects'),1)
    h.test('Profesor sin acceso a cursos ajenos',h.actor(h.P,'select count(*) from storage.objects'),0)
    h.test('No incluye expedientes',h.actor(h.C,"select public._archive_file_readable('portal-personal','registrado.txt')"),'f')
    overview=json.loads(h.sql(h.actor(h.C,'select public.portal_academic_archive()')).stdout)
    h.check('Medición y años',overview['storage']==16 and [r['year'] for r in overview['cycles']]==[2026,2025,2024])
    before=h.sql('select jsonb_agg(g order by enrollment_id) from public.enrollment_grades g').stdout
    result=h.sql(h.actor(h.C,query)).stdout
    data=json.loads(result)
    report=data['reports'][0]['snapshot']
    h.check('Boleta sin datos personales adicionales ni token',report['student']==dict(full_name='Alfa',student_number=None)
            and 'token' not in report and report['rows']==[dict(name='Historia',score=5)])
    h.check('Kardex filtrado',len(data['records'])==1 and 'CONFIDENCIAL' not in result and 'OTROCICLO' not in result)
    h.check('Sin pérdida de bajas ni mezcla de ciclos',sorted(r['score'] for r in data['enrollments'])==[50,80])
    h.check('Clases y archivos',len(data['files'])==1 and len(data['teachers'])==1 and len(data['courses'])==2)
    pending=json.loads(h.sql(h.actor(h.C,'select public.portal_academic_archive(2026)')).stdout)
    h.check('Pendiente sin cero ni borrador',pending['enrollments'][0]['score'] is None)
    h.check('Notas intactas',before==h.sql('select jsonb_agg(g order by enrollment_id) from public.enrollment_grades g').stdout)


if __name__=='__main__':
    try:main()
    finally:h.run('docker','rm','-f',h.NAME,check=False)
