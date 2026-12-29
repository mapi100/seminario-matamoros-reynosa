"""Última conexión en Chromium: tres roles, temas, fallos y actualización. Datos ficticios."""
import asyncio, json, os, re, shutil
from pathlib import Path
from urllib.parse import urlparse
from playwright.async_api import async_playwright, expect
import portal_learning as l
import portal_people_activity as people
from portal_themes import choose, contrast
h=l.h
checks=0
NAMES=['Andrés Prueba López','Bruno Ejemplo Díaz','Carlos Muestra Ruiz','Diego Ficticio Sáenz','Emilio Modelo Vega']
EXACT=['hoy, 8:42 a.m.','hoy, 8:42 a.m.','ayer, 9:15 p.m.','17 dic, 6:30 p.m.',None]
SOFT=['hace 1 min','hace 2 h','ayer','hace más de un mes',None]
IDS=[f'e0060000-0000-4000-8000-{n:012d}' for n in range(5)]
TEACHER='Pbro. Profesor de Prueba'

def ok(name):
    global checks
    checks+=1
    print('PASS',name,flush=True)

async def backend(context,role):
    state={'calls':[],'code':None,'status':200,'online':[True,False,False,False,False],'rename':False}
    async def route(r):
        path=urlparse(r.request.url).path.rsplit('/',1)[-1]
        args=r.request.post_data_json if r.request.method=='POST' else None
        ours=path.startswith('portal_last_seen_') or path in ('portal_avatar_course','portal_avatar_read') or (path=='portal_learning_read' and args and args.get('p_resource')=='participants')
        if not ours:return await r.fallback()
        headers={'Access-Control-Allow-Origin':'*','Access-Control-Allow-Headers':'*','Content-Type':'application/json'}
        if r.request.method=='OPTIONS':return await r.fulfill(status=204,headers=headers)
        if path=='portal_learning_read':
            body={'items':[{'enrollment_id':i,'name':n} for i,n in zip(IDS,NAMES)],'has_more':False}
        elif path=='portal_avatar_course':
            body=[{'name':n,'tone':i,'photo':None} for i,n in enumerate([TEACHER] if args['p_teachers'] else NAMES)]
        elif path=='portal_avatar_read':body=[]
        else:
            name=path.removeprefix('portal_last_seen_')
            state['calls'].append((name,args))
            if state['code']:return await r.fulfill(status=state['status'],headers=headers,body=json.dumps({'code':state['code'],'message':'Error de prueba'}))
            labels=EXACT if role=='control_escolar' else SOFT
            if name=='touch':return await r.fulfill(status=204,headers=headers)
            if name=='course' and args['p_teachers']:body=[{'name':TEACHER,'online':False,'label':'hace 35 min'}]
            elif name=='course':
                body=[{'name':n,'online':o,'label':t} for n,o,t in zip(NAMES,state['online'],labels)]
                if state['rename']:body[2]['name']='Otra Persona'
            else:
                body=[{'ref':i,'online':state['online'][n%5],'label':labels[n%5]} for n,i in enumerate(args['p_ids'])]
        await r.fulfill(status=200,headers=headers,body=json.dumps(body))
    await context.route(l.API+'/rest/v1/rpc/**' if hasattr(l,'API') else '**/rest/v1/rpc/**',route)
    return state

async def fits(page):
    assert await page.evaluate('document.documentElement.scrollWidth<=innerWidth+1')

async def shot(page,name,target):
    folder=os.environ.get('PORTAL_TEST_ARTIFACTS')
    if folder:await page.locator(target).first.screenshot(path=str(Path(folder)/(name+'.png')))

def count(state,name):return sum(call[0]==name for call in state['calls'])

async def participants(browser,role,mobile):
    data=l.sample_data(role)
    data['course']['instructors']=[{'name':TEACHER}]
    context,page,base,_=await l.fixture(browser,role=role,mobile=mobile,data=data)
    state=await backend(context,role)
    await page.evaluate("location.hash='curso/%s/participantes'"%l.COURSE)
    await page.reload()
    rows=page.locator('#learningContent ul.learning-participants>li')
    await expect(rows).to_have_count(5)
    labels=EXACT if role=='control_escolar' else SOFT
    await expect(rows.locator('.last-seen')).to_have_text(['En línea',*[t or 'Sin registro' for t in labels[1:]]])
    await expect(rows.locator('.avatar-name>span:last-child')).to_have_text(NAMES)
    await expect(page.locator('#learningContent .is-online')).to_have_count(1)
    if role=='student':
        await expect(page.locator('.course-instructors .last-seen')).to_have_text('hace 35 min')
        assert not count(state,'read'),'El seminarista no debe usar la consulta por identificador'
    else:
        assert not count(state,'course')
    assert count(state,'touch')>=1 and all(not args for name,args in state['calls'] if name=='touch')
    for mode in ['light','dark','oled']:
        await choose(page,mode)
        await contrast(page,['#learningContent .is-online .last-seen','#learningContent li:nth-child(2) .last-seen'])
        for width in ([320,390] if mobile else [768,1366]):
            await page.set_viewport_size({'width':width,'height':850})
            await fits(page)
        await shot(page,f'{role}-{"cel" if mobile else "pc"}-{mode}','#learningContent')
    assert not base['errors'],base['errors']
    await context.close()
    ok(f'{role} móvil={mobile}: Participantes, tres temas y anchos')

async def directory(browser,mobile):
    context,page,base,_=await people.setup(browser,mobile=mobile)
    state=await backend(context,'control_escolar')
    await page.evaluate("location.hash='personas'")
    await page.reload()
    rows=page.locator('#managementList>li')
    await expect(rows).to_have_count(30)
    await expect(rows.locator('p.last-seen')).to_have_count(30)
    await expect(rows.nth(0).locator('.last-seen')).to_have_text('En línea')
    await expect(rows.nth(3).locator('.last-seen')).to_have_text('17 dic, 6:30 p.m.')
    await expect(rows.nth(4).locator('.last-seen')).to_have_text('Sin registro')
    await expect(rows.nth(0).get_by_role('button',name='Editar')).to_be_visible()
    await page.locator('#managementMore').click()
    await expect(rows.locator('p.last-seen')).to_have_count(36 if await rows.count()==36 else await rows.count())
    assert max(len(args['p_ids']) for name,args in state['calls'] if name=='read')<=100
    for mode in ['light','dark','oled']:
        await choose(page,mode)
        green=await rows.nth(0).locator('.last-seen').evaluate('el=>getComputedStyle(el).color')
        assert green==('rgb(23, 105, 59)' if mode=='light' else 'rgb(127, 216, 162)'),green
        await contrast(page,['#managementList .last-seen.online','#managementList li:nth-child(2) .last-seen'])
        for width in ([320,390] if mobile else [768,1366]):
            await page.set_viewport_size({'width':width,'height':850})
            await fits(page)
    await shot(page,f'personas-{"cel" if mobile else "pc"}','#managementList')
    await context.close()
    ok(f'Control Escolar móvil={mobile}: Personas con día y hora')

async def failures(browser):
    for code,status in (('PGRST202',404),('42501',403),('XX000',500)):
        for role in ('student','professor'):
            context,page,base,_=await l.fixture(browser,role=role)
            state=await backend(context,role)
            state.update(code=code,status=status)
            await page.evaluate("location.hash='curso/%s/participantes'"%l.COURSE)
            await page.reload()
            await expect(page.locator('#learningContent ul.learning-participants>li')).to_have_count(5)
            await page.wait_for_timeout(300)
            await expect(page.locator('.last-seen')).to_have_count(0)
            await expect(page.locator('#panelContent')).to_be_visible()
            assert not base['errors'],base['errors']
            await context.close()
    ok('sin SQL, sin permiso o con error: la lista sigue normal')

async def mismatch(browser):
    context,page,base,_=await l.fixture(browser,role='student')
    state=await backend(context,'student')
    state['rename']=True
    await page.evaluate("location.hash='curso/%s/participantes'"%l.COURSE)
    await page.reload()
    await expect(page.locator('#learningContent ul.learning-participants>li')).to_have_count(5)
    await page.wait_for_timeout(300)
    await expect(page.locator('#learningContent ul.learning-participants .last-seen')).to_have_count(0)
    await context.close()
    ok('si la lista cambió, no se asigna la conexión a otra persona')

async def refresh(browser):
    context,page,base,_=await l.fixture(browser,role='professor')
    state=await backend(context,'professor')
    await page.evaluate("location.hash='curso/%s/participantes'"%l.COURSE)
    await page.clock.install()
    await page.reload()
    rows=page.locator('#learningContent ul.learning-participants>li')
    await page.clock.run_for(2000)
    await expect(rows.nth(0).locator('.last-seen')).to_have_text('En línea')
    state['online']=[False,True,False,False,False]
    touches=count(state,'touch')
    await page.clock.run_for(61000)
    await expect(rows.nth(1).locator('.last-seen')).to_have_text('En línea')
    await expect(rows.nth(0).locator('.last-seen')).to_have_text('hace 1 min')
    await expect(page.locator('#learningContent .last-seen')).to_have_count(5)
    await expect(page.locator('#learningContent .is-online')).to_have_count(1)
    assert count(state,'touch')==touches+1
    for _ in range(6):await page.clock.run_for(60000)
    idle=count(state,'touch')
    for _ in range(3):await page.clock.run_for(60000)
    assert count(state,'touch')==idle,'Una página olvidada no cuenta como conexión'
    await page.mouse.move(200,300)
    await page.clock.run_for(61000)
    for _ in range(40):
        if count(state,'touch')>idle:break
        await asyncio.sleep(.05)
    assert idle<count(state,'touch')<=idle+2,(idle,count(state,'touch'))
    await page.locator('#logoutButton').click()
    await expect(page).to_have_url(re.compile('index\\.html'))
    total=len(state['calls'])
    await page.clock.run_for(125000)
    assert len(state['calls'])==total,'No debe consultar después de cerrar sesión'
    assert not base['errors'],base['errors']
    await context.close()
    ok('se actualiza cada minuto, se detiene sin actividad y al cerrar sesión')

async def main():
    async with async_playwright() as pw:
        browser=await pw.chromium.launch(executable_path=shutil.which('chromium'),headless=True)
        await refresh(browser)
        for mobile in (False,True):
            for role in ('student','professor','control_escolar'):await participants(browser,role,mobile)
            await directory(browser,mobile)
        await failures(browser)
        await mismatch(browser)
        await browser.close()
    print('PASS',checks,'escenarios de última conexión')

if __name__=='__main__':
    h.prepare()
    try:asyncio.run(main())
    finally:h.server.shutdown();h.server.server_close();h.TEMP.cleanup()
