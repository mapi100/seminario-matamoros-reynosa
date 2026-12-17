"""Pruebas de la foto en Chromium. Sesiones y RPC simuladas, sin cuentas reales."""
import asyncio, base64, json, os, shutil
from pathlib import Path
from playwright.async_api import async_playwright, expect
import portal_personal_record as k
import portal_learning as l
import portal_subjects as h
from portal_themes import choose, contrast

async def backend(page):
    state={'saved':[], 'reads':[], 'fail':False}
    async def route(r):
        headers={'Access-Control-Allow-Origin':'*','Access-Control-Allow-Headers':'*','Content-Type':'application/json'}
        if r.request.method=='OPTIONS':
            return await r.fulfill(status=204,headers=headers)
        data=r.request.post_data_json
        if r.request.url.endswith('_save'):
            if state['fail']:
                return await r.fulfill(status=403,headers=headers,body='{}')
            state['saved'].append(data)
            result=True
        elif r.request.url.endswith('_course'):
            result=[{'name':'Manuel Ortiz Lara','tone':6,'photo':None}]
        else:
            state['reads'].append(data)
            col='p_image' if data['p_kind']=='portrait' else 'p_thumb'
            photo=state['saved'][-1][col] if state['saved'] else None
            result=[{'ref':id,'display_name':'Manuel Ortiz Lara','tone':6,'photo':photo} for id in data['p_ids']]
        await r.fulfill(status=200,headers=headers,body=json.dumps(result))
    await page.route('**/rpc/portal_avatar_*',route)
    return state

async def test(browser):
    c,p,s,d=await k.fixture(browser)
    p.set_default_timeout(5000)
    state=await backend(p)
    d['row']['student']['full_name']='Manuel Ortiz Lara'
    s['profile']['full_name']='Manuel Ortiz Lara'
    await p.reload()
    await p.locator('#panelContent').wait_for()
    await k.open_record(p)
    face=p.locator('#mi-perfil .avatar-edit .account-face')
    await expect(face).to_have_attribute('data-letters','MO')
    await expect(face).to_have_attribute('data-tone','6')
    for mode in ['light','dark','oled']:
        await choose(p,mode)
        for tone in range(10):
            await face.evaluate('(el,n)=>el.dataset.tone=n',tone)
            await contrast(p,['#mi-perfil .account-face'])
        for width in [320,390,1370]:
            await p.set_viewport_size({'width':width,'height':800})
            assert await p.evaluate('document.documentElement.scrollWidth<=innerWidth')
    await p.locator('.avatar-camera').click()
    canvas=p.locator('#avatarEditor canvas')
    upload=p.locator('#avatarEditor input[type=file]')
    await upload.set_input_files({'name':'incorrecta.png','mimeType':'image/png','buffer':b'not an image'})
    await expect(p.locator('#avatarEditor [role=status]')).to_contain_text('No se pudo leer')
    await upload.set_input_files(h.ROOT/'images/seminario_altura.jpg')
    await expect(canvas).to_be_visible()
    # Gestos táctiles con dos punteros reales de Chromium a tamaño de celular.
    await p.set_viewport_size({'width':390,'height':844})
    touch=await c.new_cdp_session(p)
    await touch.send('Emulation.setTouchEmulationEnabled',{'enabled':True,'maxTouchPoints':2})
    box=await canvas.bounding_box()
    async def gesture(event,positions):
        points=[{'id':i,'x':box['x']+x,'y':box['y']+100} for i,x in enumerate(positions)]
        await touch.send('Input.dispatchTouchEvent',{'type':event,'touchPoints':points})
    await gesture('touchStart',[100,160])
    await gesture('touchMove',[70,190])
    await gesture('touchEnd',[])
    await expect(p.locator('#avatarEditor input[type=range]')).to_have_value('2')
    before=await canvas.evaluate('c=>c.toDataURL()')
    await gesture('touchStart',[110])
    await gesture('touchMove',[150])
    await gesture('touchEnd',[])
    assert before!=await canvas.evaluate('c=>c.toDataURL()')
    await touch.detach()
    print('PASS mobile pinch and drag',flush=True)
    await p.locator('#rotatePhoto').click()
    await p.locator('#avatarEditor input[type=range]').fill('1.7')
    await canvas.press('ArrowRight')
    assert before!=await canvas.evaluate('c=>c.toDataURL()')
    await p.locator('#cancelPhoto').click()
    assert not state['saved']
    print('PASS file validation, rotation, zoom, keyboard and cancel',flush=True)
    samples=[h.ROOT/'images'/f for f in ('seminario_altura.jpg','escudo-seminario-blanco.png','jesus_discipulos-100kb.webp')]
    samples.extend(Path(os.environ[key]) for key in ('HEIC_SAMPLE','AVIF_SAMPLE') if os.getenv(key))
    for photo in samples:
        await p.locator('.avatar-camera').click()
        if photo.suffix=='.png':
            # Simula un navegador que solo codifica PNG en canvas.
            await p.evaluate('''() => {const orig=HTMLCanvasElement.prototype.toBlob;
                window.restoreCanvas=()=>{HTMLCanvasElement.prototype.toBlob=orig};
                HTMLCanvasElement.prototype.toBlob=function(cb){orig.call(this,cb,"image/png")}}''')
        await upload.set_input_files(photo)
        await expect(canvas).to_be_visible(timeout=15000)
        await p.locator('#savePhoto').click()
        await expect(p.locator('#avatarEditor')).to_have_count(0)
        if photo.suffix=='.png':await p.evaluate('restoreCanvas()')
        result=state['saved'][-1]
        assert result['p_person']==h.UID
        for key,size,limit in [('p_image',400,100000),('p_thumb',96,10000)]:
            buf=base64.b64decode(result[key])
            assert buf[:4]==b'RIFF' and buf[8:16]==b'WEBPVP8 ' and len(buf)<=limit
            assert int.from_bytes(buf[26:28],'little')==int.from_bytes(buf[28:30],'little')==size
        await expect(face.locator('img')).to_be_visible()
        print('PASS',photo.name,len(base64.b64decode(result['p_image'])),len(base64.b64decode(result['p_thumb'])),flush=True)
    await p.reload()
    await expect(face.locator('img')).to_be_visible()
    await p.locator('.avatar-camera').click()
    p.on('dialog',lambda dialog:dialog.accept())
    state['fail']=True
    await p.locator('#dropPhoto').click()
    await expect(p.locator('#avatarEditor [role=status]')).to_contain_text('No se pudo confirmar')
    await expect(face.locator('img')).to_have_count(1)
    state['fail']=False
    await p.locator('#dropPhoto').click()
    await expect(face.locator('img')).to_have_count(0)
    assert state['saved'][-1]['p_thumb'] is None and state['saved'][-1]['p_image'] is None
    assert not s['errors'] and not d['errors'],(s['errors'],d['errors'])
    await c.close()
    print('PASS reload, failed removal and successful removal',flush=True)
    for role in ('professor','control_escolar'):
        c,p,s,d=await k.fixture(browser,role,mobile=True)
        state=await backend(p)
        await p.evaluate("location.hash='mi-perfil'")
        await p.locator('#profilePhoto .avatar-camera').click(timeout=5000)
        await p.locator('#avatarEditor input[type=file]').set_input_files(h.ROOT/'images/seminario_altura.jpg')
        await p.locator('#savePhoto').click(timeout=5000)
        await expect(p.locator('#profilePhoto img')).to_be_visible()
        assert state['saved'][-1]['p_person']==h.UID and not s['errors']
        await c.close()
        print('PASS mobile save',role,flush=True)
    c,p,s,d=await l.fixture(browser)
    await backend(p)
    await p.evaluate("location.hash='curso/"+l.COURSE+"/participantes'")
    await expect(p.locator('.learning-participants')).to_contain_text('Manuel Ortiz Lara')
    for mode in ['light','dark','oled']:
        await choose(p,mode)
        await contrast(p,['.learning-participants .avatar-name>span:last-child'])
    assert not any(a.get('p_resource') in ['participants','gradebook'] for a in d['calls'])
    assert not s['errors'] and not d['errors']
    await c.close()
    print('PASS student directory separate from teacher APIs',flush=True)
    c,p,s,d=await l.fixture(browser,role='professor',route='curso/'+l.COURSE+'/calificaciones')
    for mode in ['light','dark','oled']:
        await choose(p,mode)
        await p.get_by_text('Revisar / calificar',exact=True).first.click()
        await expect(p.locator('.weighted-dialog .account-face')).to_be_visible()
        await contrast(p,['.weighted-dialog .learning-files h4','.weighted-dialog .avatar-name>span:last-child'])
        await p.keyboard.press('Escape')
    assert not d['writes'] and not s['errors']
    print('PASS review dialog contrast without grade changes',flush=True)
    await c.close()

async def main():
    async with async_playwright() as pw:
        browser=await pw.chromium.launch(executable_path=shutil.which('chromium'))
        await test(browser)
        await browser.close()

if __name__=='__main__':
    h.prepare()
    try:asyncio.run(main())
    finally:h.server.shutdown();h.server.server_close();h.TEMP.cleanup()
