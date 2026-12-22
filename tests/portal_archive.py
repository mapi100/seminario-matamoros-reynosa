"""Ciclo y adjuntos ficticios en Chromium, sin acceso a producción."""
import asyncio
import hashlib
import json
import shutil
import zipfile

from playwright.async_api import async_playwright, expect
import portal_subjects as h
import portal_workspace as w
import portal_report_print as reports
from portal_themes import choose

overview=dict(database=34000000,storage=4000000,today='2027-09-03',cycles=[
    dict(year=y,start=f'{y}-08-01',end=f'{y+1}-06-30',periods=[f'AGO-DIC {y}',f'ENE-JUN {y+1}'])
    for y in (2027,2026,2025)])
issue=reports.issued('1T-1',1)
issue['student']=h.UID
issue['snapshot'].pop('token')
issue['snapshot']['student']=dict(full_name='Manuel Ortiz Lara',student_number='SEM22014')
issue['snapshot']['rows']=[dict(name='Historia',score=8)]
enrollment=dict(id=w.EN,student=h.UID,name='Manuel Ortiz Lara',number='SEM22014',stage='Teología',semester=1,
                score=80,extra=None,code='HIS',subject='Historia',period='AGO-DIC 2026',course=w.CL,active=True)
data=dict(year=2026,created='2027-09-03',enrollments=[enrollment,dict(enrollment,id=w.A,student=w.A,score=None,
          name='Andrés García Ruiz',number='SEM24007')],courses=[dict(id=w.CL,name='Historia',period='AGO-DIC 2026',code='HIS')],
          teachers=[dict(id=w.P,name='Gabriel Ruiz',period='AGO-DIC 2026',subject='Historia',course=w.CL,active=True)],
          tasks=[dict(id=w.AS,name='Ensayo',instructions='Lectura',course=w.CL)],grades=[],categories=[],announcements=[],
          topics=[dict(course=w.CL,module='Unidad 1',title='Tema',text='</script><img src=x>')],submissions=[],
          files=[dict(bucket='portal-coursework',course=w.CL,enrollment=w.EN,task=w.AS,name='tarea.txt',path='tarea.txt',size=6)],
          reports=[issue],records=[dict(id=w.A,student=h.UID,name=enrollment['name'],number='SEM22014',folio='K-TEST',
          kind='partial',issued_at=issue['issued_at'],rows=[enrollment])])


async def views(p,name):
    for mode,width in [('light',1440),('light',390),('dark',360),('oled',320)]:
        await p.set_viewport_size(dict(width=width,height=850))
        await choose(p,mode)
        await p.evaluate('document.activeElement.blur();scrollTo(0,0)')
        await p.wait_for_timeout(220)
        assert await p.evaluate('document.documentElement.scrollWidth<=innerWidth'),(name,width)
        await p.screenshot(path=str(h.ARTIFACTS/f'{name}-{width}.png'),full_page=True)
    await p.set_viewport_size(dict(width=1440,height=900))
    await choose(p,'light')


async def main():
    async with async_playwright() as pw:
        browser=await pw.chromium.launch(executable_path=shutil.which('chromium'))
        c,p,state,_=await w.fixture(browser)
        p.set_default_timeout(6000)
        calls=[]
        async def rpc(route):
            year=route.request.post_data_json['p_year']
            calls.append(year)
            await route.fulfill(headers={'Access-Control-Allow-Origin':'*'},content_type='application/json',
                                body=json.dumps(data if year else overview))
        await c.route(h.API+'/rest/v1/rpc/portal_academic_archive',rpc)
        await c.route(h.API+'/storage/v1/object/portal-coursework/*',lambda r:r.fulfill(
            headers={'Access-Control-Allow-Origin':'*'},body='prueba'))
        await p.locator('#workspaceNav [data-route=respaldos]').click()
        await expect(p.locator('#cycles .cycle')).to_have_count(3)
        await views(p,'inicio')
        await p.locator('.cycle').nth(1).locator('button').click()
        await expect(p.locator('[data-download]')).to_be_visible()
        await views(p,'descarga')
        async with p.expect_download(timeout=10000) as event:
            await p.locator('[data-download]').click()
        download=await event.value
        path=h.ARTIFACTS/'ejemplo.zip'
        await download.save_as(path)
        with zipfile.ZipFile(path) as z:
            assert not z.testzip()
            index=json.loads(z.read('Inventario.json'))
            assert len(index['entries'])==len(z.namelist())-1
            for entry in index['entries']:
                assert hashlib.sha256(z.read(entry['name'])).hexdigest()==entry['sha256']
            assert len([name for name in z.namelist() if name.endswith('.pdf') and z.read(name).startswith(b'%PDF')])==2
            assert 'Pendiente' in z.read('02-Calificaciones/Finales.csv').decode()
            assert any(z.read(name)==b'prueba' for name in z.namelist())
            z.extractall(h.OUT/'visor')
        await p.locator('#archive input').set_input_files(path)
        await expect(p.locator('#archive .verified')).to_contain_text('Archivo verificado')
        await views(p,'verificacion')
        async with p.expect_download() as event:
            await p.locator('[data-report]').click()
        assert (await event.value).suggested_filename.endswith('.txt')
        await p.locator('#archive [data-back]').click()
        await expect(p.locator('.verified-local')).to_be_visible()
        bad=bytearray(path.read_bytes())
        bad[bad.index(b'prueba')] ^= 2
        await p.locator('#archive input').set_input_files(dict(name='incompleto.zip',mimeType='application/zip',buffer=bytes(bad)))
        await expect(p.locator('#archive [role=alert]')).to_contain_text('No se pudo verificar')
        assert calls==[None,2026,None],calls
        await p.locator('#archive [data-back]').click()
        data['files'][0]['size']=100
        await p.locator('.cycle').nth(1).locator('button').click()
        await p.locator('[data-download]').click()
        await expect(p.locator('#archive [role=alert]')).to_contain_text('No se guardó un ZIP parcial')
        await p.evaluate("location.hash='inicio'")
        await expect(p.locator('#archive')).to_be_empty()
        assert not state['errors'],state['errors']
        await c.close()
        print('PASS Descarga, PDF, adjunto, verificación, informe y rechazo de cambios',flush=True)

        # Sirve exclusivamente el directorio extraído en memoria del navegador.
        c=await browser.new_context(offline=True)
        p=await c.new_page()
        urls=[]
        async def extracted(route):
            name=route.request.url.removeprefix('https://archivo.invalid/')
            urls.append(name)
            await route.fulfill(path=h.OUT/'visor'/name)
        await c.route('**/*',extracted)
        await p.goto('https://archivo.invalid/ABRIR-ARCHIVO.html')
        await expect(p.locator('details')).to_have_count(2)
        await p.set_viewport_size(dict(width=390,height=844))
        await p.screenshot(path=str(h.ARTIFACTS/'historico.png'),full_page=True)
        await p.locator('input').fill('SEM22014')
        await p.locator('summary').click()
        await expect(p.locator('details')).to_contain_text('8.0')
        await p.get_by_role('button',name='Materias').click()
        await p.locator('summary').click()
        await expect(p.locator('details')).to_contain_text('</script>')
        assert len(urls)==1,urls
        await c.close()
        for role in ['student','professor']:
            c,p,state=await h.fixture(browser,profile=dict(full_name='Prueba',active=True,role=role),start='panel.html#respaldos')
            await expect(p.locator('#panelContent')).to_be_visible()
            await expect(p.locator('#archive')).to_be_hidden()
            assert not any('portal_academic_archive' in url for _,url in state['requests'])
            await c.close()
        await browser.close()
        print('PASS Visor autónomo, búsqueda, filtros y aislamiento de roles')


if __name__=='__main__':
    h.prepare()
    try: asyncio.run(main())
    finally: h.server.shutdown()
