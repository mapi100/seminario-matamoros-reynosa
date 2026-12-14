"""Boletín y permisos en Chromium con datos y API simulados."""
import asyncio
import json
import shutil
from playwright.async_api import async_playwright, expect

import portal_subjects as h
import portal_people_activity as people
import portal_learning as learning


async def main():
    allowed = False
    data = dict(current='first', revision='initial', items=[
        dict(id='first', edition=None, published_at=None, book_id='e358a3990a')])

    async def api(route):
        nonlocal allowed
        req = route.request
        headers = {'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*',
                   'Access-Control-Allow-Methods': 'GET,POST,OPTIONS', 'Content-Type': 'application/json'}
        if req.method == 'OPTIONS':
            return await route.fulfill(status=204, headers=headers)
        name = req.url.split('/')[-1]
        args = req.post_data_json
        if name == 'portal_bulletin_permission':
            if args['p_enabled'] is not None:
                allowed = args['p_enabled']
            result = allowed
        elif name == 'portal_bulletin_can_edit':
            result = allowed
        elif name == 'portal_bulletin_current':
            result = next(x['book_id'] for x in data['items'] if x['id'] == data['current'])
        elif not allowed:
            return await route.fulfill(status=403, headers=headers, body='{"code":"42501"}')
        else:
            if name == 'portal_bulletins_publish':
                assert args['p_revision'] == data['revision']
                if 'p_restore' in args:
                    data['current'] = args['p_restore']
                else:
                    data['items'].insert(0, dict(id='second', book_id=args['p_book_id'],
                        edition=args['p_edition'], published_at='2026-12-13T18:00:00Z'))
                    data['current'] = 'second'
                data['revision'] += '1'
            result = data
        await route.fulfill(headers=headers, body=json.dumps(result))

    async with async_playwright() as tool:
        browser = await tool.chromium.launch(executable_path=shutil.which('chromium'))
        ctx, p, state, _ = await people.setup(browser)
        await ctx.route(h.API+'/rest/v1/rpc/portal_bulletin*', api)
        await p.locator('[data-route="personas"]').click()
        await p.get_by_text('Permisos del boletín', exact=True).first.click()
        switch = p.get_by_role('switch', name='Responsable del boletín')
        await switch.check()
        await p.locator('#bulletinPermissions').get_by_text('Guardar cambios').click()
        await expect(p.locator('#bulletinPermissions')).to_contain_text('Permiso guardado')
        await p.screenshot(path=h.ARTIFACTS/'permisos.png')
        await p.get_by_text('← Volver a Personas', exact=True).click()
        await expect(p.locator('#managementList')).to_be_visible()
        assert allowed and not state['errors']
        await ctx.close()
        print('PASS permiso en Personas', flush=True)

        for mobile in [False, True]:
            ctx, p, state, _ = await learning.fixture(browser, mobile=mobile)
            await ctx.route(h.API+'/rest/v1/rpc/portal_bulletin*', api)
            nav = p.locator('[data-route="boletin"]')
            await expect(nav).to_be_hidden()
            await p.goto(h.BASE+'/portal/panel.html#boletin')
            await expect(p.locator('#currentEdition')).to_have_text('Edición inicial')
            assert await p.locator('#currentEdition').evaluate('e=>e.parentElement.clientWidth>130')
            p.on('dialog', lambda dialog: dialog.accept())
            await p.locator('#editionMonth').click()
            await p.screenshot(path=h.ARTIFACTS/f'mes-{mobile}.png', full_page=True)
            assert await p.evaluate('document.documentElement.scrollWidth<=innerWidth')
            await p.locator('#monthOptions').get_by_text('Diciembre').click()
            await p.locator('#editionYear').select_option('2026')
            await p.locator('#editionUrl').fill('https://heyzine.com.example.org/flip-book/abc1234567.html')
            await p.get_by_text('Publicar boletín', exact=True).click()
            assert await p.locator('#editionUrl').evaluate('e=>!e.validity.valid')
            url = 'https://heyzine.com/flip-book/abc1234567.html#page/2'
            await p.locator('#editionUrl').fill(url)
            await p.evaluate('window.open = (url) => { window.preview = url; }')
            await p.locator('#previewEdition').click()
            assert await p.evaluate('window.preview') == url.replace('/2', '/1')
            await p.evaluate('''Object.defineProperty(document,'visibilityState',{configurable:true,value:'hidden'});
                document.dispatchEvent(new Event('visibilitychange'))''')
            await expect(p.locator('#editionUrl')).to_have_count(0)
            await p.evaluate('''Object.defineProperty(document,'visibilityState',{configurable:true,value:'visible'});
                document.dispatchEvent(new Event('visibilitychange'))''')
            await expect(p.locator('#editionUrl')).to_have_value(url)
            await p.get_by_text('Publicar boletín', exact=True).click()
            await expect(p.locator('#currentEdition')).to_have_text('Diciembre 2026')
            await p.screenshot(path=h.ARTIFACTS/f'boletin-{mobile}.png', full_page=True)
            public = await ctx.new_page()
            await public.goto(h.BASE+'/index.html',wait_until='domcontentloaded')
            await expect(public.locator('.nav-boletin')).to_have_attribute('href','https://heyzine.com/flip-book/abc1234567.html#page/1')
            await public.close()
            await p.locator('#bulletinHistory button').first.click()
            await expect(p.locator('#currentEdition')).to_have_text('Edición inicial')
            allowed = False
            await p.locator('#bulletinHistory button').first.click()
            await expect(p.locator('#bulletinPanel')).to_contain_text('Ya no tienes permiso')
            await expect(nav).to_be_hidden()
            assert not state['errors'], state['errors']
            await ctx.close()
            allowed = True
            data['items'] = data['items'][-1:]
            print('PASS publicación, historial, restauración, enlace público y revocación, móvil',mobile)
        await browser.close()


if __name__ == '__main__':
    h.prepare()
    try:
        asyncio.run(main())
    finally:
        h.server.shutdown()
        h.server.server_close()
        h.TEMP.cleanup()
