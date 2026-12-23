"""Kardex: SDK real y API simulada, sin estudiantes ni servicios reales."""
import asyncio,copy,hashlib,json,shutil,re,html,subprocess
from pathlib import Path
from playwright.async_api import async_playwright,expect
import portal_subjects as h

SAMPLE=json.loads((Path(__file__).parent/'fixtures/kardex.json').read_text())['record']
STUDENT=SAMPLE['student']['id'];PROGRAM=SAMPLE['program']['id']
checks=0

def stage_data():
    return {'stage_status':200,'current':'teologia','completed':4,'years':{},'portal':{},
        'personal':{'home_parish':'Parroquia San Ejemplo','city':'Reynosa, Tam.','phone':'8990000000'},'prior':{'revision':0,'title':'Sem.','stages':{},'semesters':{}},'subjects':[{'subject_id':'20000000-0000-4000-8000-000000000061','code':'T-1','name':'Mariología','semester':1,'frequency':3,'accredited':False,'revision':1},{'subject_id':'20000000-0000-4000-8000-000000000062','code':'T-2','name':'Síntesis','semester':1,'frequency':4,'accredited':False,'revision':1}]}

async def fixture(browser,role='control_escolar',mobile=False):
    context,page,state=await h.fixture(browser,profile={'full_name':'Control de prueba' if role=='control_escolar' else 'Usuario de prueba','role':role,'active':True},start='panel.html#inicio',mobile=mobile)
    record=copy.deepcopy(SAMPLE);record.pop('notes',None);record['method']['display_scale']='10';record['program']['display_scale']='10'
    record['institution'].update(kardex_prefect_name='Martín de prueba',secretary_general_name='Pbro. Mtro. Martín de Prueba',rector_name='Rector de prueba',officer_name='Responsable anterior')
    data={'record':record,'institution':record['institution'],'programs':[record['program']],'issues':{},'calls':[],'read_status':200,'write_status':200,'issue_status':200,'issue_started':asyncio.Event(),'gate':None,'read_started':asyncio.Event(),'errors':[],**stage_data()}
    complete(data)
    def project(program):
        result=copy.deepcopy(data['record'])
        if program is None:
            result['program']=None;result['method']={'repeat_policy':'all','weighted':False,'display_scale':'100'}
            for row in result['rows']:row['counted']=row['score'] is not None
            finals=[row['score'] for row in result['rows'] if row['score'] is not None];result['stats']['average']=sum(finals)/len(finals) if finals else None;result['stats']['counted']=len(finals);result['stats']['graded']=len(finals);result['stats']['enrollments']=len(result['rows']);result['final_ready']=False;result['final_reasons']=['Selecciona un programa para generar un kardex final']
        return result
    async def api_route(route):
        req=route.request
        if '/rpc/portal_kardex_' not in req.url and '/rpc/portal_student_record_' not in req.url:return await route.fallback()
        args=req.post_data_json;name=req.url.rsplit('/',1)[-1];data['calls'].append((name,copy.deepcopy(args)));headers={'Access-Control-Allow-Origin':'*','Content-Type':'application/json'}
        async def reply(status,value):return await route.fulfill(status=status,headers=headers,body=json.dumps(value))
        try:
            if name.startswith('portal_kardex_stage_') and data['stage_status']!=200:return await reply(data['stage_status'],{'code':'PGRST202','message':'Función no instalada'})
            if name=='portal_kardex_stage_read':
                if data['gate']:await data['gate'].wait()
                if data['read_status']!=200:return await reply(data['read_status'],{'code':'42501','message':'Fixture read error'})
                kind=args['p_resource']
                if kind=='record':return await reply(200,stage_record(data,args['p_stage']))
                if kind=='students':
                    live=stage_record(data);items=[{'id':STUDENT,'full_name':data['record']['student']['full_name'],'active':True,'student_number':data['record']['student']['student_number'],'stage':live['stage'],'semester':4,'completed':4,'missing':live['missing'],'ready':live['ready']},{'id':'20000000-0000-4000-8000-000000000002','full_name':'Alumno inactivo','active':False,'student_number':'MR-002','stage':{'code':'filosofia','name':'Filosofía','semesters':6},'semester':1,'completed':0,'missing':2,'ready':False}]
                    return await reply(200,{'has_more':False,'items':[i for i in items if (args['p_stage'] is None or i['stage']['code']==args['p_stage']) and args['p_search'].lower() in (i['full_name']+' '+(i['student_number'] or '')).lower()]})
                if kind=='issues':return await reply(200,{'has_more':False,'items':[{'id':i['id'],'folio':i['folio'],'kind':i['kind'],'issued_at':i['issued_at'],'program_name':(i['snapshot']['program'] or {}).get('name'),'sheet':i['snapshot'].get('version')==2,'completed':i['snapshot']['stats'].get('completed'),'document_date':i['snapshot'].get('document_date')} for i in data['issues'].values()]})
                if kind=='subjects':return await reply(200,{'items':data['subjects']})
                if kind=='template':return await reply(200,{'items':[{'name':'Pentateuco','frequency':3,'accredited':False},{'name':'Lectura','frequency':2,'accredited':True}]})
                raise AssertionError(kind)
            if name=='portal_kardex_stage_save':
                body=args['p_data']
                if args['p_action']=='subjects':
                    for item in body['items']:next(x for x in data['subjects'] if x['subject_id']==item['subject_id']).update(item)
                else:
                    assert body['revision']==data['prior']['revision'] and args['p_student']==STUDENT;data['prior']['revision']+=1
                    if args['p_action']=='stages':data['prior'].update(title=body['title'],stages={k:v for k,v in body['stages'].items() if v})
                    elif args['p_action']=='semester':data['prior']['semesters'][f"{body['stage']}-{body['semester']}"]=body['rows']
                    else:raise AssertionError(args['p_action'])
                return await reply(200,{'saved':True})
            if name=='portal_kardex_stage_issue':
                id=args['p_request_id'];live=stage_record(data,args['p_stage'])
                if id not in data['issues']:
                    if args['p_token']!=live['token']:return await reply(400,{'code':'PT409','message':'Las calificaciones o los datos cambiaron'})
                    assert live['ready'];snapshot={k:live[k] for k in ['version','student','institution','program','stage','years','semesters','rows','stats','token']};snapshot['document_date']=args['p_date']
                    data['issues'][id]={'id':id,'folio':'KDX-2026-000001','kind':'partial','issued_at':'2026-10-22T20:00:00+00:00','snapshot':copy.deepcopy(snapshot)}
                if data['issue_status']!=200:return await reply(data['issue_status'],{'code':'XX000','message':'Lost reply'})
                return await reply(200,{'saved':True,'id':id,'folio':data['issues'][id]['folio']})
            if name=='portal_student_record_read':return await reply(200,{'student':{'id':STUDENT,'full_name':data['record']['student']['full_name']},'identity':{'curp':None,'birth_date':data['record']['student']['birth_date']},'details':data['personal'],'token':'a'*32})
            if name=='portal_student_record_save':
                assert args['p_token']=='a'*32;data['personal'].update({k:v for k,v in args['p_data']['details'].items() if v});return await reply(200,{'saved':True})
            if name=='portal_kardex_read':
                data['read_started'].set()
                if data['gate']:await data['gate'].wait()
                if data['read_status']!=200:
                    if data['read_status']==403:state['profile']['active']=False
                    return await reply(data['read_status'],{'code':'42501' if data['read_status']==403 else 'PGRST202','message':'Fixture read error'})
                kind=args['p_resource'];items=[]
                if kind=='programs':items=copy.deepcopy(data['programs'])
                elif kind=='students':
                    items=[{'id':STUDENT,'full_name':data['record']['student']['full_name'],'active':True,'student_number':data['record']['student']['student_number'],'curp':data['record']['student']['curp'],'enrollments':4},{'id':'20000000-0000-4000-8000-000000000002','full_name':'Alumno inactivo','active':False,'student_number':'MR-002','curp':None,'enrollments':0}]
                    needle=args['p_search'].lower()
                    if needle:items=[s for s in items if needle in json.dumps(s,ensure_ascii=False).lower()]
                elif kind=='record':return await reply(200,project(args['p_program']))
                elif kind=='settings':return await reply(200,{'institution':data['institution']})
                elif kind=='curriculum':
                    items=[{**row,'included':True} for row in data['record']['curriculum']]
                    needle=args['p_search'].lower()
                    if needle:items=[row for row in items if needle in (row['code']+' '+row['name']).lower()]
                elif kind=='issues':items=[{'id':i['id'],'folio':i['folio'],'kind':i['kind'],'issued_at':i['issued_at'],'student_name':i['snapshot']['student']['full_name'],'program_name':i['snapshot']['program']['name'] if i['snapshot']['program'] else None} for i in data['issues'].values()]
                elif kind=='issue':return await reply(200,data['issues'][args['p_issue']])
                else:raise AssertionError(kind)
                start=args['p_offset'];end=start+args['p_limit'];return await reply(200,{'items':items[start:end],'has_more':len(items)>end})
            if name=='portal_kardex_write':
                if data['write_status']!=200:return await reply(data['write_status'],{'code':'PT409','message':'El expediente cambió; actualiza antes de guardar'})
                action=args['p_action'];body=args['p_data'];entity=body.get('id',STUDENT)
                if action=='student_save':
                    assert 'role' not in body and 'score' not in body;data['record']['student'].update({k:v for k,v in body.items() if k not in ['student_id','revision']});data['record']['student']['revision']+=1
                elif action=='institution_save':data['institution'].update(body);data['institution']['revision']+=1
                elif action=='program_save':
                    if 'id' in body:next(p for p in data['programs'] if p['id']==body['id']).update(body)
                    else:entity='20000000-0000-4000-8000-000000000090';data['programs'].append({**body,'id':entity})
                elif action=='curriculum_save':
                    assert len(body['items'])==2
                    for item in body['items']:assert 'score' not in item
                elif action=='academic_save':
                    for item in body['items']:
                        assert 'score' not in item;row=next(r for r in data['record']['rows'] if r['enrollment_id']==item['enrollment_id']);row.update(item);row['revision']+=1
                else:raise AssertionError(action)
                return await reply(200,{'saved':True,'id':entity})
            raise AssertionError(name)
        except Exception as error:
            if 'Target page, context or browser has been closed' not in str(error):data['errors'].append(str(error))
            await route.abort()
    data['project']=project
    await context.route(h.API+'/**',api_route)
    return context,page,state,data

def legacy_issue(data):
    id='30000000-0000-4000-8000-000000000001';snapshot=data['project'](PROGRAM);snapshot['notes']='Documento anterior'
    data['issues'][id]={'id':id,'folio':'KDX-2025-000009','kind':'partial','issued_at':'2025-10-22T20:00:00+00:00','snapshot':snapshot};snapshot['institution']['secretary_general_name']='Martín de prueba';return data['issues'][id]

def stage_record(data,code=None):
    """Respuesta de la etapa con las mismas reglas que PostgreSQL; solo datos ficticios."""
    code=code or data['current'];names={'introductorio':('Curso Introductorio',2),'filosofia':('Filosofía',6),'teologia':('Teología',8)};order=list(names)
    s=data['record']['student'];p=data['personal'];prior=data['prior'];rows=lambda n:[{'name':r['name'],'frequency':r['frequency'],'score':r['score'],'mark':'AC' if r['accredited'] else str(r['score']),'prior':True} for r in prior['semesters'].get(f'{code}-{n}',[])]+copy.deepcopy(data['portal'].get(f'{code}-{n}',[]))
    completed=data['completed'] if code==data['current'] else names[code][1]
    semesters=[{'semester':n,'rows':rows(n)} for n in range(1,completed+1)];flat=[r for x in semesters for r in x['rows']]
    empty=[x['semester'] for x in semesters if not x['rows']];pending=[{'name':r['name'],'semester':x['semester'],'period':'Semestre','reason':'pending'} for x in semesters for r in x['rows'] if r['mark'] is None]
    labels={'introductorio':'Propedéutica (Curso Introductorio)','filosofia':'Discipular (Filosofía)','teologia':'Configuradora (Teología)'}
    years=[{'code':c,'name':labels[c],'years':[y for y in (prior['stages'].get(c) or data['years'].get(c,'')).split(', ') if y]} for c in order[:order.index(code)+1] if prior['stages'].get(c)!='none']
    marks=[int(r['mark']) for r in flat if (r['mark'] or '').isdigit()]
    def check(key,label,lack):return {'key':key,'label':label,'ok':not lack,'detail':lack or None}
    checks=[check('identity','Matrícula, nacimiento e ingreso','' if s['student_number'] else 'Falta: matrícula'),check('origin','Parroquia y ciudad','' if p.get('home_parish') and p.get('city') else 'Falta: parroquia'),
        check('stages','Años de cada etapa','' if all(y['years'] for y in years) else 'Faltan los años de Filosofía'),check('grades','Calificaciones','. '.join([f'Falta capturar el {n}.º semestre' for n in empty]+[f'Sin publicar: {len(pending)} del 4.º semestre']*bool(pending)))]
    missing=sum(not c['ok'] for c in checks)
    result={'version':2,'student':{'id':STUDENT,'full_name':s['full_name'],'title':prior['title'],'student_number':s['student_number'],'birth_date':s['birth_date'],'entered_on':s['entered_on'],'parish':p.get('home_parish'),'city':p.get('city')},
        'institution':{'name':'SEMINARIO DE MATAMOROS','issue_place':'H. Matamoros, Tamaulipas','secretary_general_name':data['institution']['secretary_general_name']},'program':{'name':names[code][0]},
        'stage':{'code':code,'name':names[code][0],'semesters':names[code][1]},'years':years,'semesters':semesters,'rows':flat,'stats':{'completed':completed,'average':round(sum(marks)/len(marks),2) if marks and not empty and not pending else None}}
    token=hashlib.md5(json.dumps(result,sort_keys=True).encode()).hexdigest()
    return {**result,'token':token,'checks':checks,'missing':missing,'ready':not missing,'final':False,'available':[{'code':c,'name':names[c][0]} for c in order[:order.index(data['current'])+1]],'active':True,'current_stage':data['current'],
        'current_semester':data['completed']+1,'in_progress':data['completed']+1,'pending':pending,'empty_semesters':empty,'subjects_without_frequency':sum(x['frequency'] is None for x in data['subjects']),'prior':copy.deepcopy(prior)}

def prior_row(name,score=90,frequency=3,accredited=False):return {'name':name,'frequency':frequency,'score':None if accredited else score,'accredited':accredited}
def complete(data,completed=4,subjects=9,code='teologia'):
    data.update(current=code,completed=completed);data['prior'].update(stages={'introductorio':'2018-2019','filosofia':'2019-2022','teologia':'2022-2024'},semesters={f'{code}-{n}':[prior_row(f'Asignatura {n}.{i+1} (Tema de prueba)',80+n+i) for i in range(subjects)] for n in range(1,completed+1)})
    data['prior']['semesters'][f'{code}-{completed}'][-1]=prior_row('Lectura Teológica',accredited=True)

async def done(c,state,data,label):
    global checks
    assert not state['errors'],state['errors'];assert not state['route_errors'],state['route_errors'];assert not data['errors'],data['errors'];checks+=1;print('PASS '+label,flush=True);await c.close()

async def show_list(page):
    await page.evaluate('location.hash="kardex"');await expect(page.locator('#kardexStudents li')).to_have_count(2)
async def open_record(page):
    await show_list(page);await page.locator('#kardexStudents li').first.get_by_role('button',name='Ver kárdex').click();await expect(page.locator('#kardexPreview .kardex-sheet')).to_be_visible();await expect(page.locator('#kardexIssues li')).not_to_have_count(0)
async def emit(page):
    await page.locator('#kardexIssue').click();await expect(page.locator('#kardexDone')).to_be_visible()
async def option(page,selector):
    if not await page.locator('#kardexOptions').evaluate('d=>d.open'):await page.locator('#kardexOptions summary').click()
    await page.locator(selector).click()
async def config(page,selector):
    await page.locator('#kardexConfig summary').click();await page.locator(selector).click()
async def saved(page):
    await page.locator('#kardexSave').click();await expect(page.locator('#kardexDialog')).to_have_count(0)
SHEET_PROBLEMS='''root=>{const s=root.querySelector('.kardex-sheet'),box=s.getBoundingClientRect(),k=box.width/816,out=[];
 for(const e of s.querySelectorAll('.ks-fit')){const p=e.parentElement;if(e.offsetWidth>p.clientWidth+1)out.push('ancho: '+e.textContent);}
 const r=q=>s.querySelector(q)?.getBoundingClientRect();
 if(r('.ks-average').bottom>r('.ks-issued').top)out.push('promedio sobre la leyenda');
 if(r('.ks-issued').height/k>22)out.push('leyenda en dos líneas');
 if(r('.ks-data').bottom>r('.ks-issued').top)out.push('datos sobre la leyenda');
 if(r('.ks-signature').bottom>box.bottom)out.push('firma fuera');return out;}'''
async def pdf(c,page,path):
    """Usa la página real en modo impresión: mismas reglas que el botón de imprimir."""
    await page.pdf(path=str(path),prefer_css_page_size=True,print_background=True)
    text=subprocess.run(['pdftotext','-raw',str(path),'-'],check=True,capture_output=True,text=True).stdout
    info=subprocess.run(['pdfinfo',str(path)],check=True,capture_output=True,text=True).stdout
    return text,info

async def main():
    async with async_playwright() as p:
        browser=await p.chromium.launch(executable_path=shutil.which('chromium'),headless=True)
        c,page,state,data=await fixture(browser);await show_list(page)
        first=page.locator('#kardexStudents li').first;await expect(first).to_contain_text('2.º de Teología');await expect(first.locator('.kx-ready')).to_have_text('Listo para emitir');await expect(page.locator('#kardexStudents li').nth(1)).to_contain_text('Faltan 2 datos')
        await page.locator('#kardexSearch').fill('MR-001');await expect(page.locator('#kardexStudents li')).to_have_count(1)
        await page.locator('#kardexSearch').fill('');await expect(page.locator('#kardexStudents li')).to_have_count(2)
        await page.get_by_role('button',name='Filosofía',exact=True).click();await expect(page.locator('#kardexStudents li')).to_have_count(1);await expect(page.locator('#kardexStudents')).to_contain_text('Alumno inactivo')
        await done(c,state,data,'búsqueda, etapas y estado de cada seminarista')

        c,page,state,data=await fixture(browser);await open_record(page);sheet=page.locator('#kardexPreview .kardex-sheet')
        await expect(page.locator('#kardexStudentMeta')).to_have_text('3.º de Teología · MR-001')
        for text in ['SEMINARIO DE MATAMOROS','Secretaría General','Instituto de Teología','Sem. Seminarista Alfa','Parroquia San Ejemplo','Reynosa, Tam.','I DE TEOLOGÍA • PRIMER SEMESTRE','II DE TEOLOGÍA • CUARTO SEMESTRE','Pbro. Mtro. Martín de Prueba','Secretario General']:await expect(sheet).to_contain_text(text)
        await expect(sheet.locator('table')).to_have_count(4);await expect(sheet).not_to_contain_text('QUINTO');await expect(sheet).not_to_contain_text('Rector')
        marks=[80+n+i for n in range(1,5) for i in range(9)][:-1];await expect(sheet.locator('.ks-average span')).to_have_text(f'{sum(marks)/len(marks):.2f}');await expect(page.locator('#kardexAverage')).to_have_text(f'{sum(marks)/len(marks):.2f}');await expect(page.locator('#kardexSemesters')).to_have_text('4 de 8')
        await expect(sheet.locator('table').last).to_contain_text('AC');await expect(page.locator('#kardexNotice')).to_contain_text('5.º semestre está en curso')
        assert await page.locator('#kardexPreview').evaluate(SHEET_PROBLEMS)==[]
        await expect(sheet.locator('.ks-watermark')).to_have_attribute('aria-hidden','true');await page.locator('#kardexWatermark').uncheck();await expect(page.locator('#kardexPreview .ks-watermark')).to_have_count(0);await expect(page.locator('#kardexWatermarkHelp')).to_have_text('Apagada: hoja con fondo impreso')
        await done(c,state,data,'la hoja muestra solo semestres cursados, promedio sin AC y una sola firma')

        c,page,state,data=await fixture(browser);await open_record(page);await page.locator('#kardexOptions summary').click()
        for value,text in [('2027-06-30','a los treinta días del mes de junio de dos mil veintisiete.'),('2027-07-01','al primer día del mes de julio de dos mil veintisiete.'),('2031-05-21','a los veintiún días del mes de mayo de dos mil treinta y uno.'),('2034-01-31','a los treinta y un días del mes de enero de dos mil treinta y cuatro.')]:
            await page.locator('#kardexDate').fill(value);await expect(page.locator('#kardexPreview .ks-issued')).to_have_text('Se expide el presente certificado de estudios original, en H. Matamoros, Tamaulipas, '+text);assert await page.locator('#kardexPreview').evaluate(SHEET_PROBLEMS)==[]
        await page.locator('#kardexDate').fill('');await expect(page.locator('#kardexIssue')).to_be_disabled()
        await done(c,state,data,'la leyenda escribe la fecha en letra y cabe en un renglón')

        for role in ['student','professor']:
            c,page,state,data=await fixture(browser,role);await page.evaluate('location.hash="kardex"');await expect(page.locator('#kardexSection')).to_be_hidden();assert not data['calls'];await expect(page.locator('#workspaceNav [data-route=kardex]')).to_be_hidden()
            await done(c,state,data,role+' no abre el kárdex con un enlace directo')

        # Emitir, imprimir la copia guardada y comprobar el PDF de una página.
        c,page,state,data=await fixture(browser);await open_record(page);await page.locator('#kardexOptions summary').click();await page.locator('#kardexDate').fill('2027-06-30');await emit(page)
        call=next(a for n,a in data['calls'] if n=='portal_kardex_stage_issue');assert call['p_stage']=='teologia' and call['p_date']=='2027-06-30' and len(data['issues'])==1
        await expect(page.locator('#kardexDoneFolio')).to_contain_text('KDX-2026-000001');await expect(page.locator('#kardexIssue')).to_be_hidden();await expect(page.locator('#kardexIssues li')).to_have_count(1);await expect(page.locator('#kardexIssues')).to_contain_text('Teología · 2.º año')
        data['prior']['semesters']['teologia-1'][0]['score']=1
        await page.evaluate('()=>{window.print=()=>{window.__title=document.title;window.__printed=document.getElementById("kardexPrintRoot").innerText;}}');reads=len([a for n,a in data['calls'] if n=='portal_kardex_read' and a['p_resource']=='issue']);await page.locator('#kardexPrintIssued').click();await page.wait_for_function('window.__printed!==undefined')
        assert await page.evaluate('window.__title')=='Kardex-KDX-2026-000001' and len([a for n,a in data['calls'] if n=='portal_kardex_read' and a['p_resource']=='issue'])==reads+1
        text,info=await pdf(c,page,h.ARTIFACTS/'seminario-kardex-ejemplo.pdf');assert re.search(r'Pages:\s+1\b',info) and re.search(r'Page size:\s+612 x 792',info),info
        for value in ['PRIMER SEMESTRE','Asignatura 4.8','Promedio General','a los treinta días del mes de junio de dos mil veintisiete.','Secretario General','SEMINARIO DE MATAMOROS-REYNOSA']:assert value in text,value
        assert 'Panel' not in text and 'Emitir' not in text
        await page.evaluate('dispatchEvent(new Event("afterprint"))');await expect(page.locator('#kardexPrintRoot')).to_have_count(0);await expect(page.locator('#kardexPageStyle')).to_have_count(0);assert not await page.evaluate('document.documentElement.classList.contains("kardex-sheet-printing")')
        await page.locator('#kardexWatermark').uncheck();await page.evaluate('delete window.__printed');await page.locator('#kardexIssues').get_by_role('button',name='Imprimir o PDF').click();await page.wait_for_function('window.__printed!==undefined');text,info=await pdf(c,page,h.ARTIFACTS/'seminario-kardex-sin-marca.pdf');assert 'MATAMOROS-REYNOSA' not in text and re.search(r'Pages:\s+1\b',info)
        await page.evaluate('dispatchEvent(new Event("afterprint"))');await page.locator('#kardexBack').click();await expect(page.locator('#kardexIssue')).to_be_visible()
        await done(c,state,data,'emisión con folio, copia fija y PDF de una sola página carta')

        # Ocho semestres con nombres largos y muchas materias siguen cabiendo.
        for code,count,subjects in [('introductorio',2,14),('filosofia',6,12),('teologia',8,14)]:
            c,page,state,data=await fixture(browser);complete(data,count,subjects,code);data['prior']['semesters'][f'{code}-1'][0]['name']='Historia de la Iglesia Universal y Particular (Antigüedad, Medioevo, Modernidad y América Latina)';data['personal']['home_parish']='Nuestra Señora del Refugio de los Pecadores y San Juan Bautista';data['record']['student']['full_name']='María Fernanda de los Ángeles Apellido Compuesto de la Garza';data['record']['student']['birth_date']='2000-01-09'
            await open_record(page);assert await page.locator('#kardexPreview').evaluate(SHEET_PROBLEMS)==[],code;await expect(page.locator('#kardexPreview')).to_contain_text('09/01/2000');await emit(page);await page.evaluate('()=>{window.print=()=>{window.__printed=1}}');await page.locator('#kardexPrintIssued').click();await page.wait_for_function('window.__printed')
            text,info=await pdf(c,page,h.ARTIFACTS/f'seminario-kardex-{code}.pdf');assert re.search(r'Pages:\s+1\b',info) and f'Asignatura {count}.{subjects-1}' in text,(code,info)
            await done(c,state,data,f'{code} completo con {subjects} materias por semestre cabe en una hoja')

        # Completar datos desde la lista de pendientes.
        c,page,state,data=await fixture(browser);data['record']['student']['student_number']=None;data['personal'].pop('home_parish');data['prior']['stages'].pop('filosofia');data['prior']['semesters'].pop('teologia-1')
        await open_record(page);await expect(page.locator('#kardexChecksTitle')).to_have_text('Faltan 4 datos');await expect(page.locator('#kardexIssue')).to_be_disabled();await expect(page.locator('#kardexAverage')).to_have_text('—')
        await page.screenshot(path=str(h.ARTIFACTS/'seminario-kardex-pendiente.png'),full_page=True)
        await page.get_by_role('button',name='Completar matrícula, nacimiento e ingreso').click();await page.locator('#kx-student_number').fill('MR-2026-001');await saved(page);await expect(page.locator('#kardexChecksTitle')).to_have_text('Faltan 3 datos')
        await page.get_by_role('button',name='Completar parroquia y ciudad').click();await page.locator('#kx-home_parish').fill('San José');await saved(page);body=next(a for n,a in data['calls'] if n=='portal_student_record_save')['p_data'];assert body['details']=={'home_parish':'San José','city':'Reynosa, Tam.','state':'','phone':'8990000000'},body
        await page.get_by_role('button',name='Completar años de cada etapa').click();await page.locator('#kx-years_filosofia').fill('2019');await page.locator('#kardexSave').click();await expect(page.locator('#kardexDialog')).to_be_visible();await page.locator('#kx-years_filosofia').fill('2019-2022');await page.locator('#kx-none_introductorio').check();await saved(page);body=[a for n,a in data['calls'] if n=='portal_kardex_stage_save'][-1]['p_data'];assert body['stages']=={'introductorio':'none','filosofia':'2019-2022','teologia':'2022-2024','menor':''},body
        await expect(page.locator('#kardexPreview')).not_to_contain_text('Propedéutica');await expect(page.locator('#kardexChecksTitle')).to_have_text('Falta 1 dato')
        await page.get_by_role('button',name='Completar calificaciones').click();await page.get_by_role('button',name='Capturar 1.er semestre').click();await expect(page.locator('.kx-rows tbody tr')).to_have_count(2);await expect(page.locator('#kardexDialog')).to_contain_text('Ya se cargaron las materias')
        await page.locator('#kardexSave').click();await expect(page.locator('#kardexDialog')).to_be_visible();await page.get_by_label('Calificación de Pentateuco').fill('95');await expect(page.get_by_label('Calificación de Lectura')).to_be_disabled()
        await page.get_by_role('button',name='Agregar materia').click();await page.locator('.kx-rows tbody tr').last.locator('input').first.fill('Patrología');await page.get_by_label('Calificación de Patrología').fill('100')
        page.once('dialog',lambda d:d.dismiss());await page.locator('#kardexDialog .dialog-close').click();await expect(page.locator('#kardexDialog')).to_be_visible();await saved(page)
        body=[a for n,a in data['calls'] if n=='portal_kardex_stage_save'][-1]['p_data'];assert body['rows']==[prior_row('Pentateuco',95),prior_row('Lectura',frequency=2,accredited=True),prior_row('Patrología',100,None)],body
        await expect(page.locator('#kardexChecksTitle')).to_have_text('Todo listo para emitir');await expect(page.locator('#kardexIssue')).to_be_enabled();assert not [n for n,a in data['calls'] if 'grade' in n]
        await done(c,state,data,'los cuatro pendientes se completan sin tocar calificaciones del portal')

        c,page,state,data=await fixture(browser);data['portal']['teologia-4']=[{'name':'Mariología','code':'T-4','frequency':None,'score':None,'mark':None,'prior':False,'extra':False,'period_id':None,'period_name':'Semestre 4'}];data['prior']['semesters'].pop('teologia-4');data['subjects'][0]['frequency']=None
        await open_record(page);await expect(page.locator('#kardexReasons')).to_contain_text('Sin publicar: 1');await page.get_by_role('button',name='Completar calificaciones').click();await expect(page.locator('#kardexDialog')).to_contain_text('Falta publicar la final');await expect(page.get_by_role('button',name='Editar 4.º semestre')).to_have_count(0);await expect(page.get_by_role('button',name='Editar 1.er semestre')).to_have_count(1);await page.locator('#kardexDialog .dialog-close').click()
        await page.locator('#kardexFrequencies').click();await page.get_by_label('Frecuencia de Mariología').fill('3');await page.get_by_label('Solo acreditada: Síntesis').check();await saved(page);body=[a for n,a in data['calls'] if n=='portal_kardex_stage_save'][-1];assert body['p_student'] is None and [(i['frequency'],i['accredited']) for i in body['p_data']['items']]==[(3,False),(4,True)],body;await expect(page.locator('#kardexFrequencies')).to_be_hidden()
        await done(c,state,data,'las finales sin publicar se resuelven en Por grupo y las frecuencias se guardan aparte')

        c,page,state,data=await fixture(browser);await open_record(page);await page.locator('#kardexStage').select_option('filosofia');await expect(page.locator('#kardexPreview')).to_contain_text('Instituto de Filosofía');await expect(page.locator('#kardexSemesters')).to_have_text('6 de 6');await expect(page.locator('#kardexStudentMeta')).to_have_text('3.º de Teología · MR-001');await expect(page.locator('#kardexIssue')).to_be_disabled()
        await done(c,state,data,'se puede preparar el kárdex de una etapa anterior')

        c,page,state,data=await fixture(browser);await open_record(page);await page.locator('#kardexShowReport').click();await expect(page.locator('#kardexSheetPane')).to_be_hidden();await expect(page.locator('#reportCards')).to_be_visible();await page.locator('#kardexShowSheet').click();await expect(page.locator('#reportCards')).to_be_hidden()
        await done(c,state,data,'boleta semestral y kárdex se alternan en la misma ficha')

        c,page,state,data=await fixture(browser);await open_record(page);await config(page,'#kardexInstitution');await expect(page.locator('#kx-kardex_prefect_name')).to_have_count(0);await page.locator('#kx-secretary_general_name').fill('Secretario de prueba');await saved(page);await expect(page.locator('#kardexPreview')).to_contain_text('Secretario de prueba');assert data['institution']['kardex_prefect_name']=='Martín de prueba' and data['institution']['officer_name']=='Responsable anterior' and not data['institution']['cct']
        await config(page,'#kardexPrograms');await page.get_by_role('button',name='Nuevo programa',exact=True).click();await page.locator('#kx-name').fill('Formación teológica');await page.locator('#kx-plan_name').fill('Plan de prueba');await saved(page);assert data['programs'][-1]['pass_mark']==70 and data['programs'][-1]['display_scale']=='10' and data['programs'][-1]['rvoe_number']==''
        await config(page,'#kardexPrograms');await page.get_by_role('button',name='Materias y créditos',exact=True).first.click();await expect(page.locator('#kardexDialog input[type=number]')).to_have_count(4);await page.locator('#kardexDialog input[type=number]').first.fill('8');await saved(page)
        await option(page,'#kardexAcademicData');await expect(page.locator('#kardexDialog')).to_contain_text('Clasificar materias');await page.locator('[aria-label="Evaluación para filas sin tipo"]').select_option('EXT');await page.get_by_role('button',name='Aplicar a filas sin evaluación',exact=True).click();await saved(page);assert any(n=='portal_kardex_write' and a['p_action']=='academic_save' for n,a in data['calls'])
        await done(c,state,data,'configuración del plantel, programas y clasificación siguen disponibles')

        c,page,state,data=await fixture(browser);await open_record(page);data['issue_status']=500;await page.locator('#kardexIssue').click();await expect(page.locator('#kardexIssue')).to_have_text('Comprobar / reintentar emisión');await expect(page.locator('#kardexStage')).to_be_disabled();data['issue_status']=200;await emit(page);calls=[a for n,a in data['calls'] if n=='portal_kardex_stage_issue'];assert len(calls)==2 and calls[0]==calls[1] and len(data['issues'])==1
        await done(c,state,data,'una respuesta perdida se reintenta sin duplicar el folio')

        c,page,state,data=await fixture(browser);await open_record(page);data['issue_status']=500;await page.locator('#kardexIssue').click();await expect(page.locator('#kardexIssue')).to_have_text('Comprobar / reintentar emisión');await page.evaluate('location.hash="inicio"');data['issue_status']=200;await open_record(page);await expect(page.locator('#kardexStage')).to_be_enabled();await expect(page.locator('#kardexIssue')).to_have_text('Emitir kárdex');await expect(page.locator('#kardexIssues')).to_contain_text('KDX-2026-000001')
        await done(c,state,data,'al volver tras una emisión incierta se muestra la copia guardada')

        c,page,state,data=await fixture(browser);await open_record(page);data['prior']['semesters']['teologia-1'][0]['score']=70;await page.locator('#kardexIssue').click();await expect(page.locator('#kardexIssueStatus')).to_contain_text('Los datos cambiaron');await expect(page.locator('#kardexPreview table').first.locator('tbody tr').first).to_contain_text('70');assert not data['issues'];await emit(page)
        await done(c,state,data,'si una nota cambió, primero se vuelve a revisar la hoja')

        # Copias emitidas con el formato anterior.
        c,page,state,data=await fixture(browser);old=legacy_issue(data);await open_record(page);await expect(page.locator('#kardexIssues')).to_contain_text('formato anterior');await page.locator('#kardexIssues').get_by_role('button',name='Ver').click();dialog=page.locator('#kardexDialog');await expect(dialog).to_contain_text('KARDEX ACADÉMICO');await expect(dialog.locator('.kardex-signatures p')).to_have_text(['Martín de prueba','Prefecto de Estudios','Rector de prueba','Rector'])
        await page.locator('#kardexDialog .dialog-close').click();old['kind']='final';await page.locator('#kardexIssues').get_by_role('button',name='Ver').click();await expect(dialog.locator('.kardex-signatures p')).to_have_text(['Martín de prueba','Secretario General','Rector de prueba','Rector'])
        await page.locator('#kardexDialog .dialog-close').click();del old['snapshot']['institution']['kardex_prefect_name'],old['snapshot']['institution']['secretary_general_name'];await page.locator('#kardexIssues').get_by_role('button',name='Ver').click();await expect(dialog.locator('.kardex-signatures p')).to_have_text(['Responsable anterior','Control Escolar','Rector de prueba','Rector'])
        originals=copy.deepcopy(old['snapshot']['rows']);old['snapshot']['rows']=[]
        for n in range(120):
            row=copy.deepcopy(originals[n%4]);row.update(code=f'MAT-{n+1:03}',name=f'Materia de prueba {n+1:03}',period_id='20000000-0000-4000-8000-'+str(100+n//10).zfill(12),period_name=f'Periodo {n//10+1:02}');old['snapshot']['rows'].append(row)
        await page.evaluate('()=>{window.print=()=>{window.__html=document.getElementById("kardexPrintRoot").outerHTML;}}');await dialog.get_by_role('button',name='Imprimir o guardar PDF').click();await page.wait_for_function('window.__html');await expect(page.locator('#kardexPrintRoot')).to_have_count(0)
        markup=await page.evaluate('window.__html');links=await page.locator('link[rel=stylesheet]').evaluate_all('(links)=>links.map(link=>link.outerHTML).join("")');pdfpage=await c.new_page();await pdfpage.set_content('<html><head><base href="'+html.escape(h.BASE+'/portal/',quote=True)+'">'+links+'</head><body class="kardex-printing">'+markup+'</body></html>',wait_until='networkidle')
        text,info=await pdf(c,pdfpage,h.ARTIFACTS/'seminario-kardex-anterior-120-materias.pdf');assert 'Materia de prueba 120' in text and 'Control Escolar' in text and text.count('Evaluación')>=2 and len(text.split('\f'))>2;await pdfpage.close()
        await done(c,state,data,'los kardex anteriores conservan formato, firmas y varias páginas')

        c,page,state,data=await fixture(browser);await open_record(page);await emit(page);issue=next(iter(data['issues'].values()));issue['snapshot']['student']['full_name']='=2+3';issue['snapshot']['semesters'][0]['rows'][0]['name']='+cmd';await page.locator('#kardexIssues').get_by_role('button',name='Ver').click();await expect(page.locator('#kardexDialog .kardex-sheet')).to_be_visible()
        async with page.expect_download() as download_info:await page.locator('#kardexDialog').get_by_role('button',name='Descargar CSV',exact=True).click()
        text=Path(await (await download_info.value).path()).read_text(encoding='utf-8-sig');assert "'=2+3" in text and "'+cmd" in text and 'KDX-2026-000001' in text and len(text.splitlines())==37
        await done(c,state,data,'el CSV usa la copia emitida y neutraliza fórmulas')

        c,page,state,data=await fixture(browser);data['record']['student']['full_name']='<img src=x onerror=alert(1)>';data['prior']['semesters']['teologia-1'][0]['name']='<b>(<i>x</i>)</b>';await open_record(page);await expect(page.locator('#kardexPreview')).to_contain_text('<img');await expect(page.locator('#kardexPreview')).to_contain_text('<b>(<i>x</i>)</b>');await expect(page.locator('#kardexPreview img')).to_have_count(1);await expect(page.locator('#kardexPreview i')).to_have_count(0)
        await done(c,state,data,'los datos se muestran como texto, nunca como HTML')

        # Publicar antes de instalar el SQL no debe romper boletas ni la lista.
        c,page,state,data=await fixture(browser);data['stage_status']=404;await show_list(page);await expect(page.locator('#kardexStages')).to_be_hidden();await page.locator('#kardexStudents li').first.get_by_role('button',name='Ver kárdex').click();await expect(page.locator('#kardexSheetError')).to_contain_text('necesita instalarse en Supabase');await expect(page.locator('#kardexColumns')).to_be_hidden();await page.locator('#kardexShowReport').click();await expect(page.locator('#reportCards')).to_be_visible()
        await done(c,state,data,'sin la actualización de Supabase se avisa y las boletas siguen disponibles')

        c,page,state,data=await fixture(browser);await open_record(page);data['read_status']=403;await option(page,'#kardexRefresh');await expect(page.locator('.kardex-sheet')).to_have_count(0);await expect(page.locator('#kardexSection')).to_be_hidden()
        await done(c,state,data,'al retirar el acceso se borra la información privada de la pantalla')

        c,page,state,data=await fixture(browser);await open_record(page);data['gate']=asyncio.Event();data['read_started'].clear();await option(page,'#kardexRefresh');await data['read_started'].wait();await page.evaluate('location.hash="inicio"');data['gate'].set();await page.wait_for_timeout(100);await expect(page.locator('.kardex-sheet')).to_have_count(0)
        await done(c,state,data,'una respuesta tardía no restaura datos después de salir')

        for mobile,theme in [(False,'light'),(True,'light'),(False,'dark'),(True,'oled')]:
            c,page,state,data=await fixture(browser,mobile=mobile);await page.evaluate('t=>{document.documentElement.dataset.theme=t;document.documentElement.dataset.themeTone=t==="light"?"light":"dark"}',theme)
            name=f"{'movil' if mobile else 'pc'}-{theme}"
            await show_list(page);assert await page.evaluate('document.documentElement.scrollWidth<=innerWidth');await page.screenshot(path=str(h.ARTIFACTS/f'kardex-{name}-lista.png'),full_page=True)
            await open_record(page);await page.evaluate('document.fonts.ready');assert await page.evaluate('document.documentElement.scrollWidth<=innerWidth');assert await page.locator('#kardexPreview').evaluate(SHEET_PROBLEMS)==[]
            assert await page.locator('#kardexPreview td').first.evaluate('e=>getComputedStyle(e).color')=='rgb(17, 17, 17)'
            await page.screenshot(path=str(h.ARTIFACTS/f'kardex-{name}-ficha.png'),full_page=True)
            await option(page,'#kardexPriorGrades');await page.get_by_role('button',name='Editar 1.er semestre').click();await expect(page.locator('.kx-rows')).to_be_visible();assert await page.locator('#kardexDialog').evaluate('d=>d.scrollWidth<=d.clientWidth');await page.screenshot(path=str(h.ARTIFACTS/f'kardex-{name}-captura.png'));await page.locator('#kardexDialog .dialog-close').click()
            await option(page,'#kardexStageYears');await page.screenshot(path=str(h.ARTIFACTS/f'kardex-{name}-anios.png'));await page.locator('#kardexDialog .dialog-close').click()
            await emit(page);await page.screenshot(path=str(h.ARTIFACTS/f'kardex-{name}-emitido.png'),full_page=True)
            await done(c,state,data,f'presentación {name} sin desbordes')
        await browser.close();print(f'PASS {checks} escenarios del kárdex; API simulada')

if __name__=='__main__':
    h.prepare()
    try:asyncio.run(main())
    finally:h.server.shutdown();h.server.server_close();h.TEMP.cleanup()
