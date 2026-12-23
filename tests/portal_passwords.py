"""Cambios voluntarios y recuperación asistida con Auth y Functions simulados."""
import asyncio
import json
import shutil
from playwright.async_api import async_playwright, expect
import portal_subjects as h
import portal_people_activity as people


async def reply(route, body, status=200):
    await route.fulfill(status=status, headers={'Access-Control-Allow-Origin': '*',
                        'Content-Type': 'application/json'}, body=json.dumps(body))


async def views(page, name):
    for width, height, theme in [(390, 844, 'light'), (1440, 900, 'light'), (360, 720, 'dark'),
                                 (320, 650, 'oled'), (1366, 768, 'dark'), (1440, 900, 'oled')]:
        await page.set_viewport_size(dict(width=width, height=height))
        await page.evaluate("""mode=>window.dispatchEvent(new StorageEvent('storage',
            {key:'seminario.portal.theme',newValue:mode}))""", theme)
        await page.wait_for_timeout(100)
        assert await page.evaluate('document.documentElement.scrollWidth <= innerWidth'), (width,name)
        if name == 'ayuda':
            lines = await page.locator('#loginMessage').evaluate("""node=>{
                const range=document.createRange();range.selectNodeContents(node);
                return range.getClientRects().length;
            }""")
            assert lines == 2, (width, lines)
        else:
            assert await page.locator('.pwd').evaluate('d=>d.scrollWidth<=d.clientWidth')
        await page.screenshot(path=str(h.ARTIFACTS/f'{name}-{width}-{theme}.png'), animations='disabled')


async def fill(page, password, repeat=None):
    await page.locator('#pwdNew').fill(password)
    await page.locator('#pwdRepeat').fill(repeat or password)
    await page.locator('.pwd-save').click()


async def main():
    async with async_playwright() as pw:
        browser = await pw.chromium.launch(executable_path=shutil.which('chromium'))
        c,p,state = await h.fixture(browser, session=False, start='index.html')
        await expect(p.locator('#email')).to_be_enabled()
        await p.locator('#forgotPassword').click()
        await views(p,'ayuda')
        await p.locator('#password').fill('corta')
        assert await p.locator('#password').evaluate('node=>node.checkValidity()')
        assert not any('/recover' in url for _,url in state['requests'])
        await c.close()
        print('PASS Two lines on mobile and desktop, old password allowed',flush=True)

        c,p,state,_ = await people.setup(browser)
        p.set_default_timeout(5000)
        calls=[]
        ready=False
        async def reset(route):
            calls.append(route.request.post_data_json)
            if len(calls)==2:
                return await reply(route, {'ok':False,'code':'RP_PEOPLE'}, 503)
            await reply(route, {'ok':ready}, 200 if ready else 404)
        await c.route(h.API+'/functions/v1/reset-password', reset)
        await p.evaluate("location.hash='personas'")
        buttons=p.locator('#managementList .password-access')
        await expect(buttons).to_have_count(30)
        await buttons.first.click()
        await expect(p.locator('.pwd')).to_contain_text('no está disponible')
        await expect(p.locator('#pwdNew')).to_be_hidden()
        await p.keyboard.press('Escape')
        await expect(p.locator('.pwd')).to_have_count(0)
        await buttons.first.click()
        await expect(p.locator('.pwd')).to_contain_text('RP_PEOPLE')
        await expect(p.locator('#pwdNew')).to_be_hidden()
        await p.keyboard.press('Escape')
        await expect(p.locator('.pwd')).to_have_count(0)
        ready=True
        await buttons.first.click()
        await expect(p.locator('#pwdNew')).to_be_visible()
        await fill(p,'pruebas1')
        assert all(req['action']=='check' and 'password' not in req for req in calls)
        await p.locator('.pwd-check input').check()
        for invalid in ['prueba1','sin numero']:
            await fill(p,invalid)
        await fill(p,'pruebas1','pruebas2')
        await expect(p.locator('.pwd-note')).to_contain_text('no coinciden')
        assert len(calls)==3
        await p.locator('#pwdRepeat').fill('pruebas1')
        await views(p,'restablecer')
        await p.locator('.pwd-save').click()
        await expect(p.locator('.pwd-success')).to_be_visible()
        assert len(calls)==4 and calls[-1]==dict(calls[-2], action='reset', password='pruebas1',verified=True)
        await p.locator('.pwd button').click()
        filters=p.locator('#peopleRoleFilters')
        await filters.get_by_role('button',name='Profesores',exact=True).click()
        await expect(buttons).to_have_count(1)
        await filters.get_by_role('button',name='Control Escolar',exact=True).click()
        await expect(buttons).to_have_count(0)
        assert not state['errors'],state['errors']
        await c.close()
        print('PASS Permission preflight, password rules, identity, active roles and one write',flush=True)

        for role in ['student','professor','control_escolar']:
            c,p,state=await h.fixture(browser,profile=dict(full_name='Pbro. Nombre Apellido de Prueba',role=role,active=True),start='panel.html#mi-perfil')
            p.set_default_timeout(5000)
            writes=[]
            async def update(route):
                if route.request.method!='PUT':return await route.fallback()
                writes.append(route.request.post_data_json)
                await reply(route,h.USER)
            async def login(route):
                if route.request.post_data_json['password']=='corta':return await reply(route,h.SESSION)
                await reply(route,{'code':400,'error_code':'invalid_credentials','msg':'Invalid credentials'},400)
            await c.route(h.API+'/auth/v1/user',update)
            await c.route(h.API+'/auth/v1/token*',login)
            await c.route(h.API+'/auth/v1/logout*',lambda route:reply(route,{}))
            btn=p.locator('#mi-perfil .password-access')
            await expect(btn).to_have_text('Cambiar mi contraseña')
            if role!='student':
                await expect(p.locator('.dashboard-heading')).to_be_hidden()
                for width,height,theme in [(1440,900,'light'),(390,844,'light'),(1440,900,'dark'),(390,844,'oled')]:
                    await p.set_viewport_size(dict(width=width,height=height));await p.evaluate("mode=>window.dispatchEvent(new StorageEvent('storage',{key:'seminario.portal.theme',newValue:mode}))",theme);await p.wait_for_timeout(150)
                    assert await p.evaluate('document.documentElement.scrollWidth<=innerWidth')
                    await p.screenshot(path=str(h.ARTIFACTS/f'perfil-{role}-{width}-{theme}.png'),animations='disabled')
                gap=await p.evaluate("document.querySelector('#profileName').getBoundingClientRect().left-document.querySelector('#profilePhoto').getBoundingClientRect().right");assert gap<30,gap
                await p.locator('#panelMain').focus();await p.keyboard.press('Shift');assert await p.locator('#panelMain').evaluate("n=>getComputedStyle(n).outlineStyle")=='none'
                await p.set_viewport_size(dict(width=1440,height=900))
            await btn.click()
            await p.locator('#pwdCurrent').fill('erronea')
            await fill(p,'pruebas1')
            await expect(p.locator('.pwd-note')).to_contain_text('incorrecta')
            assert not writes
            await p.locator('#pwdCurrent').fill('corta')
            await p.locator('[aria-controls=pwdCurrent]').click()
            await expect(p.locator('#pwdCurrent')).to_have_attribute('type','text')
            await p.keyboard.press('Escape')
            await expect(p.locator('.pwd')).to_have_count(0)
            await btn.click()
            await expect(p.locator('#pwdCurrent')).to_have_value('')
            await p.locator('#pwdCurrent').fill('corta')
            if role!='student':await views(p,'cambiar-'+role)
            await fill(p,'pruebas1')
            await expect(p.locator('.pwd-success')).to_be_visible()
            assert writes==[dict(password='pruebas1', current_password='corta')]
            assert not state['errors'],state['errors']
            assert await p.evaluate("""!JSON.stringify(localStorage).includes('pruebas1')""")
            await c.close()
            print('PASS Personal change',role,flush=True)
        await browser.close()


if __name__ == '__main__':
    h.prepare()
    try: asyncio.run(main())
    finally: h.server.shutdown()
