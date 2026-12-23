#!/usr/bin/env python3
"""Kardex por etapa: PostgreSQL desechable, datos ficticios y calificaciones intactas."""
import json,time,uuid
from datetime import date,timedelta
import run_learning_local as h

MIGRATION='20261224000000_kardex_stage_certificate.sql'
TODAY=date.today()
def day(n):return (TODAY+timedelta(days=n)).isoformat()
# P1 y P2 ya terminaron; P3 está en curso; P4 todavía no empieza.
P=[h.uid(200+n) for n in range(5)]
SUB=[h.uid(220+n) for n in range(8)]
EN=[h.uid(240+n) for n in range(12)]
D=h.uid(260)

def read(resource,who=h.C,student=h.A,stage=None,search='',offset=0,limit=30,semester=None):
    args=','.join([h.quote(resource),h.quote(student),h.quote(stage),h.quote(search),str(offset),str(limit),str(semester or 'null')])
    return h.actor(who,f'select public.portal_kardex_stage_read({args})')
def look(*a,**k):return json.loads(h.sql(read(*a,**k)).stdout)
def write(action,data,who=h.C,student=h.A):
    return h.actor(who,f"select public.portal_kardex_stage_save({h.quote(action)},{h.quote(student)},{h.quote(json.dumps(data))}::jsonb)",commit=True)
def issue(token,stage='teologia',when=None,req=None,who=h.C,student=h.A):
    return h.actor(who,'select public.portal_kardex_stage_issue('+','.join(map(h.quote,[student,stage,when or TODAY.isoformat(),token,req or str(uuid.uuid4())]))+')',commit=True)
def legacy(name,*args):return json.loads(h.sql(h.actor(h.C,f"select public.{name}({','.join(args)})",commit=True)).stdout)
def protected():
    tables=['profiles','enrollments','enrollment_grades','enrollment_grade_drafts','enrollment_grade_events','enrollment_final_details','report_card_issues','kardex_issues',
        'kardex_students','student_personal_records','student_formation_periods','kardex_programs','kardex_plan_subjects','kardex_enrollment_details','academic_periods','subjects']
    return {t:h.sql(f"select count(*)||':'||md5(coalesce(jsonb_agg(to_jsonb(x) order by to_jsonb(x)::text)::text,'')) from public.{t} x").stdout for t in tables}
def item(record,key):return next(c for c in record['checks'] if c['key']==key)
def row(name,score=90,frequency=3,accredited=False):return {'name':name,'score':score,'frequency':frequency,'accredited':accredited}

def main():
    h.run('docker','run','--rm','-d','--name',h.NAME,'--network','none','-e','POSTGRES_HOST_AUTH_METHOD=trust','postgres:17-bookworm')
    for _ in range(100):
        logs=h.run('docker','logs',h.NAME,check=False)
        if 'PostgreSQL init process complete' in logs.stdout+logs.stderr and h.run('docker','exec',h.NAME,'pg_isready','-U','postgres',check=False).returncode==0:break
        time.sleep(.2)
    else:raise AssertionError('Postgres did not start')
    h.sql(h.AUTH);h.sql(h.STORAGE)
    migration=(h.ROOT/'supabase/migrations'/MIGRATION).read_text()
    for p in sorted((h.ROOT/'supabase/migrations').glob('*.sql')):
        if p.name>=MIGRATION:break
        h.sql(p.read_text())
    for who,name,role,active in [(h.A,'Seminarista Alfa','student',True),(h.B,'Seminarista Beta','student',True),(D,'Seminarista Delta','student',True),(h.P,'Profesor','professor',True),(h.C,'Control','control_escolar',True),(h.IC,'Inactivo','control_escolar',False)]:
        h.sql(f"insert into auth.users values('{who}','{who}@example.invalid');insert into public.profiles(id,full_name,role,active) values('{who}','{name}','{role}',{str(active).lower()})")
    names=['Alfa I','Beta I','Gamma I','Lectura','Alfa II','Beta II','En curso','Fuera']
    h.sql(f"""
insert into public.subjects(id,code,name) values {','.join(f"('{s}','T-{i+1}','{names[i]}')" for i,s in enumerate(SUB))};
insert into public.academic_periods(id,name,starts_on,ends_on) values('{P[0]}','P1','{day(-420)}','{day(-300)}'),('{P[1]}','P2','{day(-240)}','{day(-120)}'),('{P[2]}','P3','{day(-60)}','{day(60)}'),('{P[3]}','P4','{day(90)}','{day(200)}'),('{P[4]}','P0','{day(-600)}','{day(-480)}');
insert into public.student_formation_periods(student_id,period_id,stage_code,semester,updated_by) values('{h.A}','{P[0]}','teologia',3,'{h.C}'),('{h.A}','{P[1]}','teologia',4,'{h.C}'),('{h.A}','{P[2]}','teologia',5,'{h.C}'),('{h.A}','{P[3]}','teologia',6,'{h.C}'),('{h.B}','{P[2]}','introductorio',1,'{h.C}');
insert into public.enrollments(id,student_id,subject_id,period_id,active) values
 ('{EN[0]}','{h.A}','{SUB[0]}','{P[0]}',true),('{EN[1]}','{h.A}','{SUB[1]}','{P[0]}',false),('{EN[2]}','{h.A}','{SUB[2]}','{P[0]}',true),('{EN[3]}','{h.A}','{SUB[3]}','{P[0]}',true),
 ('{EN[4]}','{h.A}','{SUB[4]}','{P[1]}',true),('{EN[5]}','{h.A}','{SUB[0]}','{P[1]}',true),('{EN[6]}','{h.A}','{SUB[5]}','{P[1]}',false),
 ('{EN[7]}','{h.A}','{SUB[6]}','{P[2]}',true),('{EN[8]}','{h.A}','{SUB[7]}','{P[2]}',true),('{EN[9]}','{h.B}','{SUB[6]}','{P[2]}',true);
insert into public.enrollment_grades(enrollment_id,score,published) values('{EN[0]}',50,true),('{EN[1]}',87.5,true),('{EN[2]}',55,true),('{EN[3]}',95,true),('{EN[4]}',100,false),('{EN[5]}',92.4,true),('{EN[7]}',99,true);
insert into public.enrollment_final_details(enrollment_id,extra_score,observation,revision,updated_by) values('{EN[2]}',70,'Privada',1,'{h.C}');
insert into public.enrollment_grade_drafts(enrollment_id,score,revision,updated_by) values('{EN[4]}',12,1,'{h.P}');
insert into public.kardex_students(student_id,student_number,curp) values('{h.A}','MR-1','XEXX000101HTSXXX01');
""")
    record=legacy('portal_kardex_read',"'record'",f"'{h.A}'")
    old=legacy('portal_kardex_issue',f"'{h.A}'",'null',"'partial'",f"'{record['token']}'",f"'{uuid.uuid4()}'","'Copia anterior'")
    previous=legacy('portal_kardex_read',"'issue'",'null','null',"''",'0','30',f"'{old['id']}'")
    before=protected()
    settings=legacy('portal_kardex_read',"'settings'")['institution']
    h.sql(migration);h.sql(migration)
    h.check('instalar dos veces no toca datos existentes',protected()==before)
    after=legacy('portal_kardex_read',"'settings'")['institution']
    h.check('solo se actualiza el nombre del Secretario General',after=={**settings,'secretary_general_name':'Pbro. Mtro. Martín Nicolás Hinojosa Torres','revision':settings['revision']+1},after)

    for who in [h.A,h.P,h.IC,h.N]:
        for resource in ['record','students','issues','subjects','template']:
            h.test(f'sin acceso {who[-2:]} {resource}',read(resource,who=who,stage='teologia',semester=1),error='42501')
        h.test('no guarda '+who[-2:],write('stages',{'revision':0,'title':'Sem.','stages':{}},who),error='42501')
        h.test('no emite '+who[-2:],issue('x',who=who),error='42501')
    for table in ['kardex_subject_settings','kardex_prior_records']:
        h.test('RLS '+table,f"select relrowsecurity from pg_class where oid='public.{table}'::regclass",'t')
        for role in ['anon','authenticated']:h.test(f'tabla privada {role} {table}',f"select has_table_privilege('{role}','public.{table}','SELECT,INSERT,UPDATE,DELETE')",'f')
    for sig in ['portal_kardex_stage_read(text,uuid,text,text,integer,integer,integer)','portal_kardex_stage_save(text,uuid,jsonb)','portal_kardex_stage_issue(uuid,text,text,text,uuid)']:
        h.test('sin anónimos '+sig,f"select has_function_privilege('anon','public.{sig}','EXECUTE')",'f')
    for sig in ['_kardex_stage_record(uuid,text)','_kardex_current_stage(uuid)']:
        h.test('función interna '+sig,f"select has_function_privilege('authenticated','public.{sig}','EXECUTE')",'f')

    r=look('record')
    h.check('usa la etapa y el semestre actuales',r['stage']['code']=='teologia' and r['current_semester']==5 and r['in_progress']==5,r)
    h.check('muestra solo semestres terminados',r['stats']['completed']==4 and [s['semester'] for s in r['semesters']]==[1,2,3,4],r['semesters'])
    h.check('señala los semestres anteriores al portal',r['empty_semesters']==[1,2])
    s3={x['name']:x['mark'] for x in r['semesters'][2]['rows']}
    h.check('redondea igual que la boleta, conserva bajas calificadas y aplica extraordinario',s3=={'Beta I':'88','Gamma I':'70','Lectura':'95'},s3)
    s4={x['name']:x['mark'] for x in r['semesters'][3]['rows']}
    h.check('materia repetida aparece una vez con su último intento; borradores no se leen',s4=={'Alfa I':'92','Alfa II':None},s4)
    h.check('sin publicar queda pendiente, nunca en cero',[p['name'] for p in r['pending']]==['Alfa II'] and r['stats']['average'] is None,r['pending'])
    h.check('cuatro grupos de datos pendientes',r['missing']==4 and not r['ready'],r['checks'])
    h.check('pide solo lo que falta',item(r,'identity')['detail']=='Falta: fecha de nacimiento, fecha de ingreso',r['checks'])
    text=json.dumps(r,ensure_ascii=False)
    h.check('no expone CURP ni observaciones','XEXX' not in text and 'Privada' not in text)
    h.test('no emite incompleto',issue(r['token']),error='22023')
    h.check('leer no modifica nada',protected()=={**before})

    # Completar datos con las funciones que ya existían.
    legacy('portal_kardex_write',"'student_save'",h.quote(json.dumps({'student_id':h.A,'student_number':'MR-1','curp':'XEXX000101HTSXXX01','birth_date':'2000-01-01','entered_on':'2019-08-15','completed_on':'','revision':1}))+'::jsonb')
    h.sql(f"insert into public.student_personal_records(student_id,details,updated_by) values('{h.A}','{{\"home_parish\":\"San Ejemplo\",\"city\":\"Reynosa\",\"state\":\"Tamaulipas\",\"phone\":\"8991234567\"}}','{h.C}')")
    r=look('record');h.check('ciudad abreviada como en el formato',r['student']['city']=='Reynosa, Tam.' and r['student']['parish']=='San Ejemplo' and '8991234567' not in json.dumps(r))
    grades={t:v for t,v in protected().items()}

    good={'revision':0,'title':'Diác.','stages':{'menor':'2012-2013','introductorio':'2013-2014','filosofia':'2014-2016,2017-2018','teologia':''}}
    for bad in ['2012','2014-2013','2012-2013;2014-2015','2015-2016, 2013-2014','abc','1200-1201']:
        h.test('rechaza años '+bad,write('stages',{**good,'stages':{'introductorio':bad}}),error='22023')
    h.test('rechaza etapa desconocida',write('stages',{**good,'stages':{'otra':'2012-2013'}}),error='22023')
    h.test('rechaza título desconocido',write('stages',{**good,'title':'Rey'}),error='22023')
    h.sql(write('stages',good));h.test('revisión anterior no sobrescribe',write('stages',good),error='PT409')
    r=look('record');h.check('falta la etapa actual si no empezó en el portal',item(r,'stages')['detail']=='Faltan los años de Teología',r['checks'])
    start=lambda n:(lambda d:d.year-(d.month<8))(TODAY+timedelta(days=n))
    first=start(-420);h.sql(write('stages',{**good,'revision':1,'stages':{**good['stages'],'teologia':f'{first-1}-{first}'}}))
    r=look('record');h.check('los años del portal se unen a los anteriores',r['years'][-1]['years']==[f'{first-1}-{start(-60)+1}'],r['years'])
    h.check('respeta pausas y Seminario Menor',r['years'][0]['years']==['2012-2013'] and r['years'][2]['years']==['2014-2016','2017-2018'] and r['student']['title']=='Diác.',r['years'])

    base={'stage':'teologia','semester':1,'rows':[row('Pentateuco',100),row('Lectura Teológica',None,2,True),row('Trabajo',80,None)]}
    for name,rows in [('nota fuera de escala',[row('X',101)]),('nota con decimal',[row('X',85.5)]),('sin nota',[row('X',None)]),('AC con número',[row('X',90,2,True)]),('repetida',[row('X'),row('x')]),('sin nombre',[row(' ')]),('frecuencia inválida',[row('X',90,99)]),('texto como nota',[row('X','90')])]:
        h.test('rechaza '+name,write('semester',{**base,'revision':2,'rows':rows}),error='22023')
    h.test('rechaza semestre inexistente',write('semester',{**base,'revision':2,'semester':9}),error='22023')
    h.test('rechaza acción desconocida',write('grades',{**base,'revision':2}),error='22023')
    h.sql(write('semester',{**base,'revision':2}));h.sql(write('semester',{**base,'revision':3,'semester':2,'rows':[row('Mariología',90)]}))
    r=look('record');h.check('capturar otro semestre conserva el anterior',[len(s['rows']) for s in r['semesters']]==[3,1,3,2] and r['empty_semesters']==[])
    h.check('AC se muestra sin número',[x['mark'] for x in r['semesters'][0]['rows']]==['100','AC','80'])
    template=look('template',student=h.B,stage='teologia',semester=1)['items']
    h.check('la plantilla ofrece materias y nunca notas ajenas',[t['name'] for t in template]==['Pentateuco','Lectura Teológica','Trabajo'] and all('score' not in t for t in template),template)
    h.check('la plantilla usa las clases del portal si no hay captura',[t['name'] for t in look('template',student=h.B,stage='teologia',semester=3)['items']]==['Alfa I','Gamma I','Lectura'])

    subjects=look('subjects',stage='teologia')['items'];h.check('frecuencias por materia',len(subjects)==8-0 and all(s['revision']==0 for s in subjects),subjects)
    lecture=next(s for s in subjects if s['name']=='Lectura')
    config={'items':[{'subject_id':lecture['subject_id'],'frequency':2,'accredited':True,'revision':0}]}
    h.test('rechaza frecuencia',write('subjects',{'items':[{**config['items'][0],'frequency':41}]},student=None),error='22023')
    h.sql(write('subjects',config,student=None));h.test('conflicto de frecuencias',write('subjects',config,student=None),error='PT409')
    r=look('record');lec=next(x for x in r['semesters'][2]['rows'] if x['name']=='Lectura')
    h.check('AC y frecuencia desde el catálogo',lec['mark']=='AC' and lec['frequency']==2 and r['subjects_without_frequency']==4,(lec,r['subjects_without_frequency']))
    h.check('solo falta publicar una final',r['missing']==1 and item(r,'grades')['detail']=='Sin publicar: 1 del 4.º semestre',r['checks'])

    now=protected();changed={t for t in now if now[t]!=grades[t]}
    h.check('completar el kardex no cambia ninguna tabla académica',not changed,changed)
    h.sql(f"update public.enrollment_grades set published=true where enrollment_id='{EN[4]}'")
    r=look('record');h.check('promedio simple sin AC',r['ready'] and r['stats']['average']==round((100+80+90+88+70+92+100)/7,2),r['stats'])
    h.check('una etapa incompleta es parcial',not r['final'])
    grades=protected()
    stale=r['token'];h.sql(f"update public.enrollment_grades set score=70 where enrollment_id='{EN[4]}'")
    h.test('una nota corregida obliga a revisar de nuevo',issue(stale),error='PT409')
    h.sql(f"update public.enrollment_grades set score=69.6 where enrollment_id='{EN[4]}'")
    r=look('record');h.check('avisa si el redondeo cruza la mínima',not r['ready'] and r['pending'][0]['reason']=='rounding',r['pending'])
    h.sql(f"update public.enrollment_grades set score=100 where enrollment_id='{EN[4]}'")
    r=look('record');h.check('la nota original vuelve al mismo resultado',r['token']==stale)
    for when in ['',day(61),day(-367),'ayer']:h.test('rechaza fecha '+repr(when),issue(r['token'],when=when or ' '),error='22023')
    req=str(uuid.uuid4());folio=json.loads(h.sql(issue(r['token'],req=req)).stdout)['folio']
    h.check('repetir la solicitud devuelve el mismo folio',json.loads(h.sql(issue(r['token'],req=req)).stdout)['folio']==folio)
    h.test('una solicitud no cambia de contenido',issue(r['token'],req=req,when=day(1)),error='PT409')
    h.test('un solo documento nuevo','select count(*) from public.kardex_issues',2)
    copy=legacy('portal_kardex_read',"'issue'",'null','null',"''",'0','30',f"'{req}'")
    h.check('la copia guarda hoja, fecha y firma',copy['snapshot']['version']==2 and copy['kind']=='partial' and copy['snapshot']['document_date']==TODAY.isoformat() and copy['snapshot']['institution']['secretary_general_name'].startswith('Pbro. Mtro.'),copy)
    h.check('la copia no guarda datos de trabajo',not {'prior','checks','pending','active'}&set(copy['snapshot']))
    listed=look('issues');h.check('lista ambos formatos',[(i['sheet'],i['completed']) for i in listed['items']]==[(True,4),(False,None)],listed)
    now=protected();changed={t for t in now if now[t]!=grades[t]}
    h.check('emitir solo agrega el documento',changed=={'kardex_issues'},changed)
    h.check('el kardex anterior queda idéntico',legacy('portal_kardex_read',"'issue'",'null','null',"''",'0','30',f"'{old['id']}'")==previous)
    h.sql(f"update public.enrollment_grades set score=60 where enrollment_id='{EN[4]}'")
    h.check('una corrección posterior no altera la copia',legacy('portal_kardex_read',"'issue'",'null','null',"''",'0','30',f"'{req}'")==copy)

    b=look('record',student=h.B);h.check('primer semestre en curso no se emite',b['stats']['completed']==0 and not b['ready'] and b['in_progress']==1,b['checks'])
    d=look('record',student=D);h.check('sin etapa no falla',d['stage'] is None and d['missing']>=3 and item(d,'stages')['formation'],d)
    people=look('students',student=None);h.check('lista con estado',[(p['full_name'],p['ready'],p['missing']>0) for p in people['items']]==[('Seminarista Alfa',True,False),('Seminarista Beta',False,True),('Seminarista Delta',False,True)],people)
    h.check('filtra por etapa actual',[p['full_name'] for p in look('students',student=None,stage='introductorio')['items']]==['Seminarista Beta'])
    h.check('busca por matrícula y pagina',len(look('students',student=None,search='mr-1')['items'])==1 and look('students',student=None,limit=2)['has_more'])
    previous_stage=look('record',stage='filosofia');h.check('se puede consultar una etapa anterior',previous_stage['stage']['code']=='filosofia' and [y['code'] for y in previous_stage['years']]==['menor','introductorio','filosofia'],previous_stage['years'])
    for n in range(1,7):h.sql(write('semester',{'stage':'filosofia','semester':n,'revision':3+n,'rows':[row(f'Materia {n}',90)]}))
    done=look('record',stage='filosofia');h.check('etapa completa y aprobada es final',done['ready'] and done['final'] and done['stats']['average']==90,done['checks'])
    # El archivo anual sigue leyendo las filas de los kardex nuevos.
    year=(lambda x:x.year-(x.month<8))(TODAY+timedelta(days=-240))
    archive=legacy('portal_academic_archive',str(year));h.check('el archivo académico incluye el extracto nuevo',any(k['folio']==folio and k['rows'] for k in archive['records']),archive['records'])
    h.sql(f"insert into public.enrollments(id,student_id,subject_id,period_id) values('{EN[10]}','{h.A}','{SUB[7]}','{P[4]}')")
    r=look('record');h.check('detecta un periodo sin etapa asignada',item(r,'stages')['detail']=='Asigna etapa y semestre en P0' and item(r,'stages')['formation'],r['checks'])
    print(f'PASS {h.checks} comprobaciones del kardex por etapa; datos ficticios',flush=True)

if __name__=='__main__':
    try:main()
    finally:h.run('docker','rm','-f',h.NAME,check=False)
