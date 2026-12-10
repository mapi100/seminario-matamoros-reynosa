"""Reprobados en Chromium con datos ficticios y descarga de Excel comprobable."""
import asyncio
import json
import shutil
from pathlib import Path
from urllib.parse import urlparse

from openpyxl import load_workbook
from playwright.async_api import async_playwright, expect

import portal_group_final_grades as group

portal = group.portal

INITIAL_ROWS = [
    (0, 0, 'Seminarista Alfa', 'CI-1', 'Catecismo I', 64, None, True),
    (1, 1, '=2+3', '1F-1', 'Introducción a la Biblia', 58, 70, True),
    (2, 0, 'Seminarista Alfa', '1F-1', 'Introducción a la Biblia', 65, 62, True),
    (3, 2, 'Seminarista histórico', None, 'Materia histórica', 69.95, None, False),
]


async def fixture(browser, mobile=False):
    context, page, state, _, _ = await group.fixture(browser, mobile=mobile)
    rows = [
        {'enrollment_id': group.ENROLLMENTS[i], 'student_id': group.STUDENTS[j],
         'student_name': name, 'student_number': '000' + str(j + 1), 'group_code': code,
         'course_id': group.COURSES[i % 2], 'subject_name': subject, 'score': score,
         'extra_score': extra, 'observation': 'Acta anterior' if extra else '', 'editable': editable}
        for i, j, name, code, subject, score, extra, editable in INITIAL_ROWS
    ]
    token = 'f' * 32
    calls = []

    async def api(route):
        name = urlparse(route.request.url).path.rsplit('/', 1)[-1]
        if name not in ['portal_failed_final_grades_read', 'portal_failed_final_grades_save',
                         'portal_failed_final_detail_save']:
            return await route.fallback()
        headers = {'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*',
                   'Access-Control-Allow-Methods': 'POST,OPTIONS', 'Content-Type': 'application/json'}
        if route.request.method == 'OPTIONS':
            return await route.fulfill(status=204, headers=headers)
        args = route.request.post_data_json
        calls.append((name, args))
        period = args['p_period'] or group.PERIOD
        snapshot = {'period_id': period, 'token': token, 'cells': rows if period == group.PERIOD else []}
        result = {'snapshot': snapshot}
        if name.endswith('_save'):
            assert args['p_token'] == token and period == group.PERIOD
            result['saved'] = True
            if name.endswith('_detail_save'):
                row = next(row for row in rows if row['enrollment_id'] == args['p_enrollment'])
                assert row['editable']
                row.update(extra_score=min(args['p_extra_score'], 70), observation=args['p_observation'])
            else:
                assert args['p_confirmed'] and len(args['p_reason']) >= 10
                for item in args['p_items']:
                    row = next(row for row in rows if row['enrollment_id'] == item['enrollment_id'])
                    assert row['editable']
                    if item['score'] is None or item['score'] >= 70:
                        rows.remove(row)
                    else:
                        row['score'] = item['score']
                result['changed'] = len(args['p_items'])
        else:
            result.update(periods=[{'id': group.PERIOD, 'name': 'AGO-DIC 2026'},
                                   {'id': group.OTHER_PERIOD, 'name': 'ENE-MAY 2027'}], period_id=period)
        await route.fulfill(status=200, headers=headers, body=json.dumps(result))

    await context.route(portal.API + '/**', api)
    await page.evaluate("location.hash = 'kardex'")
    await expect(page.locator("#groupFinalTable tbody tr")).to_have_count(3)
    await page.get_by_role('button', name='Reprobados', exact=True).click()
    await expect(page.locator('#groupFinalTable tbody tr')).to_have_count(4)
    return context, page, state, calls


async def main():
    async with async_playwright() as pw:
        browser = await pw.chromium.launch(executable_path=shutil.which('chromium'), headless=True)
        context, page, state, calls = await fixture(browser)
        rows = page.locator('#groupFinalTable tbody tr')
        status = page.locator('#failedGradesStatus')
        period = page.locator('#groupFinalPeriod')
        group_filter = page.locator('#groupFinalGroup')
        await expect(page.locator('#kardexFailed')).to_have_attribute('aria-pressed', 'true')
        await expect(page.locator('#groupFinalSummary strong')).to_have_text(['3', '4', '3'])
        await expect(rows.last).to_contain_text('6.995')
        await expect(rows.last).to_contain_text('Sin grupo')
        await expect(rows.last).to_contain_text('Solo lectura')
        await status.select_option('outstanding')
        await expect(rows).to_have_count(3)
        await group_filter.select_option('CI-1')
        await expect(rows).to_have_count(1)
        async with page.expect_download() as pending:
            await page.get_by_role('button', name='Descargar Excel', exact=True).click()
        download = await pending.value
        assert download.suggested_filename == 'Reprobados_AGO-DIC_2026.xlsx'
        with Path(await download.path()).open("rb") as file:
            workbook = load_workbook(file)
        assert list(workbook['Reprobados'].values)[2:] == [
            ('Seminarista Alfa', '0001', 'CI-1', 'Catecismo I', 6.4, None, 'Sin extraordinario', None)
        ]
        workbook.close()
        await rows.first.get_by_role('button', name='Editar extraordinario de Seminarista Alfa en Catecismo I').click()
        await page.get_by_role('spinbutton', name='Extraordinario', exact=True).fill('9.5')
        await expect(page.locator('#groupFinalDetailHint')).to_have_text('Se registrará 7.0')
        await page.locator('#groupFinalDetailNote').fill('Acreditó en acta')
        await page.get_by_role('button', name='Guardar cambios', exact=True).click()
        await expect(rows).to_have_count(0)
        await expect(page.locator('#groupFinalGroup')).to_have_value('CI-1')
        await status.select_option('')
        await expect(rows.first).to_contain_text('Acreditada en extra')
        await expect(rows.first).to_contain_text('6.4')
        await expect(rows.first).to_contain_text('7.0')
        await page.get_by_role('button', name='Editar finales').click()
        await rows.first.get_by_role('textbox', name='Final de Seminarista Alfa en Catecismo I').fill('7.5')
        await page.get_by_role('button', name='Revisar y publicar').click()
        dialog = page.locator('.group-finals-dialog')
        await dialog.get_by_role('textbox', name='Motivo de la captura o corrección').fill('Corrección de acta revisada')
        await dialog.get_by_role('checkbox').check()
        await dialog.get_by_role('button', name='Publicar 1 final').click()
        await expect(page.locator('#groupFinalStatus')).to_have_text('Calificación final publicada.')
        await expect(rows).to_have_count(0)
        assert calls[-1][1]['p_items'] == [{'enrollment_id': group.ENROLLMENTS[0], 'score': 75}]
        await group_filter.select_option('')
        await expect(rows).to_have_count(3)
        await period.select_option(group.OTHER_PERIOD)
        await expect(rows).to_have_count(0)
        await expect(page.get_by_role('button', name='Descargar Excel', exact=True)).to_be_disabled()
        await page.get_by_role('button', name='Por grupo', exact=True).click()
        await expect(page.locator('#groupFinalPeriod')).to_have_value(group.OTHER_PERIOD)
        assert not state['errors'] and not state['route_errors'], state
        await context.close()
        print('PASS filtros, descarga Excel, extraordinario, corrección de final y navegación por periodo', flush=True)

        context, page, state, _ = await fixture(browser, mobile=True)
        await expect(page.locator('#groupFinalTable tbody tr')).to_have_count(4)
        assert await page.evaluate('document.documentElement.scrollWidth <= innerWidth')
        await page.get_by_role('button', name='Editar finales').click()
        await page.get_by_role('textbox', name='Final de Seminarista Alfa en Catecismo I').fill('8')
        page.once('dialog', lambda d: d.dismiss())
        await page.get_by_role('button', name='Por grupo', exact=True).click()
        await expect(page.locator('#kardexFailed')).to_have_attribute('aria-pressed', 'true')
        page.once('dialog', lambda d: d.accept())
        await page.get_by_role('button', name='Por grupo', exact=True).click()
        await expect(page.locator('#kardexByGroup')).to_have_attribute('aria-pressed', 'true')
        assert not state['errors'] and not state['route_errors'], state
        await context.close()
        print('PASS móvil, navegación protegida hasta confirmar el descarte', flush=True)


if __name__ == '__main__':
    portal.prepare()
    try:
        asyncio.run(main())
    finally:
        portal.server.shutdown()
        portal.server.server_close()
        portal.TEMP.cleanup()
