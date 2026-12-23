#!/usr/bin/env python3
"""Contenido, anuncios y tareas de quien administra el curso. API simulada, sin datos reales."""
import asyncio, copy, shutil
from playwright.async_api import async_playwright, expect
import portal_subjects as h
import portal_learning as l
import portal_themes as themes

checks = 0
FILES = [{'id': 'aa000000-0000-4000-8000-000000000001', 'name': 'Programa.pdf', 'size': 2000, 'mimetype': 'application/pdf', 'object_path': f'{l.COURSE}/{l.TOPIC}/aa000000-0000-4000-8000-000000000009/programa.pdf'}]


def sample(role='professor'):
    data = l.sample_data(role); c = data['course']; base = c['assignments'][0]; unit = c['modules'][0]
    unit['topics'][0]['files'] = copy.deepcopy(FILES)
    unit['topics'] = unit['topics'][:1]
    c['modules'] = [unit, {'id': 'a3000000-0000-4000-8000-000000000009', 'title': 'Unidad guardada antes', 'position': 2, 'published': False, 'revision': 4,
        'topics': [{'id': 'a4000000-0000-4000-8000-000000000009', 'title': 'Lectura guardada antes', 'body': 'Texto', 'url': '', 'position': 1, 'published': False, 'revision': 2, 'files': []}]}]
    def task(n, title, category, needs, days, **more):
        return {**copy.deepcopy(base), 'id': f'a2000000-0000-4000-8000-{n:012d}', 'title': title, 'grading_category': category, 'requires_submission': needs, 'due_at': l.timestamp(days) if days else None, 'revision': 3, **more}
    c['assignments'] = [task(1, 'Ensayo', 'tasks', True, 7), task(2, 'Examen parcial', 'exams', False, 9), task(3, 'Participación antigua', 'participation', False, None),
        task(4, 'Reseña', 'projects', True, -3, allow_late=False), task(5, 'Tarea guardada antes', 'tasks', True, 5, published=False)]
    c['announcements'].append({**copy.deepcopy(c['announcements'][0]), 'id': 'a7000000-0000-4000-8000-000000000009', 'title': 'Aviso guardado antes', 'pinned': False, 'published': False, 'published_at': None})
    return data


async def open_page(browser, section, role='professor', mobile=False, data=None, theme=None):
    context, page, state, data = await l.fixture(browser, role=role, route=f'curso/{l.COURSE}/{section}', mobile=mobile, data=data or sample(role))
    data['removed'] = []
    async def storage(route):
        if route.request.method == 'DELETE':
            data['removed'] += route.request.post_data_json['prefixes']
            return await route.fulfill(status=200, headers={'Access-Control-Allow-Origin': '*', 'Content-Type': 'application/json'}, body='[]')
        if route.request.method == 'OPTIONS':
            return await route.fulfill(status=200, headers={'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*', 'Access-Control-Allow-Methods': 'DELETE,POST,GET'})
        await route.fallback()
    await context.route('**/storage/v1/object/portal-content', storage)
    return context, page, state, data


async def done(context, state, data, label):
    global checks
    assert not state['errors'], state['errors']; assert not state['route_errors'], state['route_errors']; assert not data['errors'], data['errors']
    checks += 1; print('PASS ' + label, flush=True); await context.close()


def act(page, text, name, box='article'):
    return page.locator(box).filter(has_text=text).get_by_role('button', name=name).first


async def confirm(page):
    await page.locator('#learningDialog').get_by_role('button', name='Eliminar', exact=True).click(); await expect(page.locator('#learningDialog')).to_have_count(0)


async def content(browser):
    c, page, state, data = await open_page(browser, 'contenido'); dialog = page.locator('#learningDialog'); name = data['course']['modules'][0]['title']
    toggle = page.locator('.staff-toggle').first; await toggle.click(); await expect(toggle).to_have_attribute('aria-expanded', 'false'); await expect(page.locator('.staff-row').first).to_be_hidden()
    await l.nav(page, 'tareas'); await l.nav(page, 'contenido'); await expect(page.locator('.staff-row').first).to_be_hidden(); await page.locator('.staff-toggle').first.click(); await expect(page.locator('.staff-row').first).to_be_visible()
    await act(page, name, 'Eliminar: ' + name, '.staff-unit').click(); await expect(dialog).to_contain_text('1 contenido'); await expect(dialog).to_contain_text('1 archivo adjunto'); await expect(dialog).to_contain_text('No se puede deshacer.')
    await dialog.get_by_role('button', name='Cancelar', exact=True).click(); assert len(data['deletes']) == 1 and len(data['course']['modules']) == 2
    await act(page, name, 'Eliminar: ' + name, '.staff-unit').click(); await confirm(page)
    await expect(page.locator('.staff-unit')).to_have_count(1); await expect(page.locator('#learningStatus')).to_contain_text('Se eliminó')
    assert data['removed'] == [FILES[0]['object_path']] and data['cleanup_acks'] == 1 and not data['writes'], data['removed']
    await done(c, state, data, 'unidad: plegar, cancelar y eliminar con sus archivos')

    c, page, state, data = await open_page(browser, 'contenido'); unit = data['course']['modules'][1]
    await act(page, unit['title'], 'Editar: ' + unit['title'], '.staff-unit').click(); await expect(page.locator('#learning-field-published')).to_have_count(0); await l.field(page, 'title', 'Unidad corregida'); await l.save_dialog(page)
    assert data['writes'][-1]['p_data']['published'] is False
    await act(page, 'Unidad corregida', 'Mostrar: Unidad corregida', '.staff-unit').click(); await expect(page.get_by_role('button', name='Mostrar: Unidad corregida', exact=True)).to_have_count(0)
    await page.get_by_role('button', name='Mostrar: Lectura guardada antes', exact=True).click(); await expect(page.get_by_role('button', name='Mostrar: Lectura guardada antes', exact=True)).to_have_count(0)
    topic = data['writes'][-1]; assert topic['p_action'] == 'topic_save' and topic['p_data']['module_id'] == unit['id'] and topic['p_data']['body'] == 'Texto' and topic['p_data']['published'] is True, topic
    await page.get_by_role('link', name='Lectura guardada antes', exact=True).click(); await page.locator('.staff-head').get_by_role('button', name='Eliminar').click(); await confirm(page)
    await expect(page.locator('.staff-head h2')).to_have_text('Contenido del curso'); assert page.url.endswith('/contenido')
    await done(c, state, data, 'lo oculto se conserva al editar, se muestra a pedido y un contenido se elimina desde su página')


async def announcements(browser):
    c, page, state, data = await open_page(browser, 'anuncios')
    await page.get_by_role('button', name='Nuevo anuncio', exact=True).click(); assert await page.locator('#learningDialog input[type=checkbox]').count() == 1; await expect(page.locator('#learningDialog').get_by_role('button', name='Eliminar anuncio')).to_have_count(0)
    await l.field(page, 'title', 'Aviso nuevo'); await l.field(page, 'body', 'Mensaje'); await l.save_dialog(page); assert data['writes'][-1]['p_data']['published'] is True
    await act(page, 'Aviso guardado antes', 'Editar').click(); await l.field(page, 'body', 'Corregido'); await l.save_dialog(page); assert data['writes'][-1]['p_data']['published'] is False
    await act(page, 'Aviso guardado antes', 'Mostrar').click(); await expect(page.get_by_role('button', name='Mostrar: Aviso guardado antes', exact=True)).to_have_count(0); assert data['writes'][-1]['p_data']['published'] is True and data['writes'][-1]['p_data']['body'] == 'Corregido'
    await act(page, 'Aviso nuevo', 'Editar').click(); await page.get_by_role('button', name='Eliminar anuncio', exact=True).click(); await confirm(page); await expect(page.locator('.staff-ann')).to_have_count(2)
    await done(c, state, data, 'anuncios: publicar al guardar, mostrar y eliminar')

    admin = sample('control_escolar'); admin['institutional_announcements'] = [{'id': 'a7000000-0000-4000-8000-000000000002', 'course_id': None, 'course_name': None, 'title': 'Aviso general', 'body': 'x', 'pinned': False, 'published': True, 'published_at': l.timestamp(), 'revision': 1}]
    c, page, state, data = await l.fixture(browser, role='control_escolar', data=admin); await page.locator('#learningAnnouncements').get_by_role('button', name='Eliminar anuncio', exact=True).click(); await confirm(page)
    await expect(page.locator('#learningAnnouncements')).not_to_contain_text('Aviso general'); assert data['deletes'][-1]['p_course'] is None
    await done(c, state, data, 'Control Escolar elimina un anuncio institucional')


async def tasks(browser):
    c, page, state, data = await open_page(browser, 'tareas'); kind = page.locator('#learning-field-grading_category'); late = page.locator('.staff-switches')
    await expect(page.locator('.staff-group')).to_have_text(['Próximas', 'Con fecha vencida'])
    await page.get_by_role('button', name='Nueva tarea', exact=True).click(); await expect(page.locator('#learning-field-requires_submission')).to_have_count(0); await expect(page.locator('#learning-field-published')).to_have_count(0)
    for value, needs in [('tasks', True), ('exams', False), ('projects', True), ('participation', True), ('practice', True)]:
        if not await page.locator('#learningDialog').count(): await page.get_by_role('button', name='Nueva tarea', exact=True).click()
        await kind.select_option(value); await (expect(late).to_be_visible() if needs else expect(late).to_be_hidden()); await l.field(page, 'title', 'Nueva ' + value); await l.save_dialog(page)
        sent = data['writes'][-1]['p_data']; assert sent['requires_submission'] is needs and sent['published'] is True and sent['grading_category'] == value, sent
    await act(page, 'Participación antigua', 'Editar').click(); await l.save_dialog(page); assert data['writes'][-1]['p_data']['requires_submission'] is False
    await act(page, 'Tarea guardada antes', 'Editar').click(); await l.save_dialog(page); assert data['writes'][-1]['p_data']['published'] is False
    await act(page, 'Tarea guardada antes', 'Mostrar').click(); await expect(page.get_by_role('button', name='Mostrar: Tarea guardada antes', exact=True)).to_have_count(0)
    await act(page, 'Nueva practice', 'Eliminar').click(); await confirm(page); await expect(page.locator('.staff-task').filter(has_text='Nueva practice')).to_have_count(0)
    await done(c, state, data, 'tareas: la entrega depende del tipo, sin borradores, y eliminar')

    data = sample(); data['protected'] = [l.ASSIGNMENT]; before = copy.deepcopy(data['course']['assignments'][0])
    c, page, state, data = await open_page(browser, 'tareas', data=data); await act(page, 'Ensayo', 'Eliminar').click(); dialog = page.locator('#learningDialog')
    await expect(dialog).to_contain_text('no se puede eliminar'); await expect(dialog.get_by_role('button', name='Eliminar', exact=True)).to_have_count(0)
    await dialog.get_by_role('button', name='Ocultar tarea', exact=True).click(); await expect(dialog).to_have_count(0); await expect(page.locator('.staff-task').filter(has_text='Ensayo')).to_contain_text('Oculta')
    now = data['course']['assignments'][0]; assert {k: v for k, v in now.items() if k not in ('published', 'revision')} == {k: v for k, v in before.items() if k not in ('published', 'revision')} and now['published'] is False, now
    assert all(d['p_token'] is None for d in data['deletes']); await act(page, 'Ensayo', 'Mostrar').click(); await expect(page.locator('.staff-task').filter(has_text='Ensayo')).not_to_contain_text('Oculta')
    await done(c, state, data, 'tarea con entregas: no se elimina, solo se oculta y se vuelve a mostrar')

    for status, code, text in [(404, 'PGRST202', 'no está activada'), (409, 'PT409', 'Algo cambió'), (500, 'XX000', 'No se pudo confirmar')]:
        c, page, state, data = await open_page(browser, 'tareas'); data['delete_error'] = (status, code); await act(page, 'Ensayo', 'Eliminar').click(); await expect(page.locator('#learningDialogMessage')).to_contain_text(text)
        await expect(page.locator('#learningDialog').get_by_role('button', name='Eliminar', exact=True)).to_be_disabled(); assert len(data['course']['assignments']) == 5; state['errors'].clear()
        await done(c, state, data, 'fallo ' + code + ' no elimina ni lo aparenta')


async def views(browser):
    c, page, state, data = await open_page(browser, 'contenido', role='student'); await expect(page.locator('.learning-outline')).to_be_visible(); await expect(page.locator('[data-staff],[class*=staff-]')).to_have_count(0); assert not data.get('deletes')
    await done(c, state, data, 'el alumno conserva su vista, sin controles')
    out = h.ARTIFACTS
    for mobile in [False, True]:
        c, page, state, data = await open_page(browser, 'contenido', mobile=mobile)
        await expect(page.get_by_role('button', name='Actualizar curso', exact=True)).to_have_count(1 if mobile else 0)
        for theme in ['light', 'dark', 'oled']:
            await themes.choose(page, theme)
            for section in ['contenido', 'contenido/' + l.TOPIC, 'anuncios', 'tareas', 'tareas/' + l.ASSIGNMENT]:
                await l.nav(page, section); await expect(page.locator('.staff-head')).to_be_visible(); await page.wait_for_timeout(60)
                assert await page.evaluate('document.documentElement.scrollWidth<=innerWidth'), (theme, section, mobile)
                cut = await page.evaluate("[...document.querySelectorAll('.staff-card :is(button,a,h3)')].filter(e=>{const a=e.getBoundingClientRect(),b=e.closest('.staff-card').getBoundingClientRect();return a.width&&(a.right>b.right+1||a.left<b.left-1)}).map(e=>e.textContent)")
                assert not cut, (theme, section, mobile, cut)
                selectors = [s for s in ['.staff-btn', '.staff-link', '.staff-pill', '.staff-head h2', '.staff-sub', '.staff-text', '.staff-day', '.staff-back'] if await page.locator(s).count()]
                await themes.contrast(page, selectors)
                await page.screenshot(path=str(out / f"docente-{'cel' if mobile else 'pc'}-{theme}-{section.replace('/', '_')[:12]}.png"), full_page=True)
            await l.nav(page, 'tareas'); await act(page, 'Ensayo', 'Editar').click(); await page.wait_for_timeout(60); await page.screenshot(path=str(out / f"docente-{'cel' if mobile else 'pc'}-{theme}-editar.png")); await page.keyboard.press('Escape')
            await act(page, 'Ensayo', 'Eliminar').click(); await expect(page.locator('#learningDialog .warn')).to_be_visible(); await page.screenshot(path=str(out / f"docente-{'cel' if mobile else 'pc'}-{theme}-eliminar.png")); await page.keyboard.press('Escape')
        await done(c, state, data, ('celular' if mobile else 'computadora') + ': tres temas sin desbordes')


async def main():
    async with async_playwright() as pw:
        browser = await pw.chromium.launch(executable_path=shutil.which('chromium'), headless=True)
        try:
            for part in [content, announcements, tasks, views]: await part(browser)
        finally: await browser.close()
    print(f'PASS {checks} comprobaciones del aula docente')


if __name__ == '__main__':
    h.prepare(); l.OUT = h.ARTIFACTS
    try: asyncio.run(main())
    finally: h.server.shutdown(); h.server.server_close(); h.TEMP.cleanup()
