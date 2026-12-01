"""Extraordinarios, privacidad y emisión de boletas en PostgreSQL desechable."""
import json
import uuid

import run_group_final_grades_local as group
import run_people_activity_local as activity

h = group.h
fixture = group.fixture
q = h.quote
MIGRATION = h.ROOT / 'supabase/migrations/20261130000000_extraordinary_grades_and_observations.sql'
ASSIGNMENT = h.uid(253)


def snapshot():
    return group.read()['snapshot']


def school_save(enrollment, score, observation, *, token, actor=h.C):
    return h.actor(actor, 'select public.portal_group_final_detail_save(' +
                   ','.join(q(v) for v in (h.T, 'CI-1', token, enrollment, score, observation)) + ')', commit=True)


def teacher_save(items, actor=h.P, course=h.K):
    return h.actor(actor, f"select public.portal_course_extraordinary_save('{course}',{q(json.dumps(items))}::jsonb)", commit=True)


def read_book(actor=h.P, resource='book'):
    return json.loads(h.sql(h.actor(actor, f"select public.portal_gradebook_read('{h.K}','{resource}')")).stdout)


def report():
    return json.loads(h.sql(h.actor(h.C, f"select public.portal_report_card_read('preview','{h.A}','{h.T}','{{}}',null,0)")).stdout)


def expect_notice(unread, kind, actor):
    page = activity.read()
    latest = page['items'][0]
    h.check(f'{kind} identifica a {actor} y a la materia',
            page['unread'] == unread and latest['kind'] == kind and
            latest['actor_name'] == actor and latest['subject_name'] == 'Historia')
    h.check('el aviso solo contiene metadatos autorizados',
            set(latest) == {'id', 'kind', 'created_at', 'student_name', 'subject_name', 'period_name', 'read', 'actor_name'})


def main():
    fixture.bootstrap()
    h.sql(f"""
        update public.course_offerings set active = true where id = '{h.K}';
        update public.enrollments set active = true where id = '{h.EA}';
        insert into public.teaching_assignments(id,professor_id,subject_id,period_id,active)
        values ('{ASSIGNMENT}','{h.P}','{h.S}','{h.T}',true);
        insert into public.course_formation_groups(course_id,group_code) values ('{h.K}','CI-1'),('{h.L}','CI-1');
        insert into public.student_formation_periods(student_id,period_id,stage_code,semester,updated_by)
        values ('{h.A}','{h.T}','introductorio',1,'{h.C}');
        insert into public.kardex_students(student_id,student_number) values ('{h.A}','TEST-001');
        update public.kardex_institution set rector_name='Rector de prueba',prefect_name='Prefecto de prueba';
    """)
    before = report()
    h.check('la boleta sin extraordinarios conserva su formato', before['ready'] and
            all('extra_score' not in row for row in before['rows']))
    issue_id = uuid.uuid4()
    h.sql(h.actor(h.C, f"select public.portal_report_card_issue('{h.A}','{h.T}','{{}}',{q(before['token'])},'{issue_id}')", commit=True))
    protected = ['enrollment_grades', 'enrollment_grade_drafts', 'enrollment_grade_events',
                 'learning_final_calculations', 'report_card_issues']
    original = {table: group.saved_rows(table) for table in protected}
    h.sql(MIGRATION.read_text())
    h.check('reinstalar conserva datos académicos y boletas',
            original == {table: group.saved_rows(table) for table in protected})
    h.check('reinstalar no crea avisos históricos', activity.read()['unread'] == 0)
    for role in ['anon', 'authenticated']:
        h.test('la tabla privada no tiene acceso directo',
               f"select has_table_privilege('{role}','public.enrollment_final_details','SELECT,INSERT,UPDATE,DELETE')", 'f')
        h.test('escritor interno sin acceso directo',
               f"select has_function_privilege('{role}','public._save_enrollment_final_detail(uuid,boolean,smallint,text)','execute')", 'f')

    token = snapshot()['token']
    h.test('Control Escolar no puede registrar Extra en una materia aprobada',
           school_save(fixture.E2, 60, 'No aplicar', token=token), error='22023')
    h.test('un profesor no puede guardar observaciones',
           school_save(h.EA, None, 'Reservado', token=token, actor=h.P), error='42501')
    h.test('no escribe observaciones fuera de grupo o periodo',
           school_save(fixture.E3, None, 'Reservado', token=token), error='22023')

    cell = read_book()['students'][0]
    h.check('el docente ve solo el extraordinario aplicable a su materia',
            cell['final_score'] == 50 and cell['extra_score'] is None and cell['extra_token'] and 'observation' not in cell)
    item = {'enrollment_id': h.EA, 'score': 100, 'token': cell['extra_token']}
    h.test('un seminarista no puede editar el extraordinario', teacher_save([item], actor=h.A), error='42501')
    h.test('un profesor no asignado no puede editar otro curso', teacher_save([item], course=h.L), error='42501')
    h.test('una inscripción ajena revierte el resto del lote',
           teacher_save([item, {**item, 'enrollment_id': fixture.E2}]), error='42501')
    h.test('el lote rechazado deja la tabla vacía', 'select count(*) from public.enrollment_final_details', '0')
    h.check('el lote rechazado tampoco crea avisos', activity.read()['unread'] == 0)
    save = json.loads(h.sql(teacher_save([item])).stdout)
    h.check('el examen con 10 registra 7 como extraordinario', save['items'][0]['score'] == 70)
    expect_notice(1, 'extraordinary_published', 'Profesor')
    h.test('una captura obsoleta no reemplaza el extraordinario', teacher_save([item]), error='PT409')
    h.sql(teacher_save([{**item, 'score': 90, 'token': save['items'][0]['token']}]))
    h.check('repetir un extraordinario que sigue valiendo 7 no notifica', activity.read()['unread'] == 1)

    updated = snapshot()
    private_text = 'Aprobó el extraordinario en segunda oportunidad.'
    extra_report = report()
    h.sql(school_save(h.EA, 70, private_text, token=updated['token']))
    h.sql(school_save(fixture.E2, None, 'Observación de una materia aprobada.', token=snapshot()['token']))
    cells = {c['enrollment_id']: c for c in snapshot()['cells']}
    h.check('Control Escolar ve la ordinaria, el extra y su observación',
            cells[h.EA]['score'] == 50 and cells[h.EA]['extra_score'] == 70 and cells[h.EA]['observation'] == private_text)
    h.check('una materia aprobada admite observación sin extraordinario', cells[fixture.E2]['extra_score'] is None and
            cells[fixture.E2]['observation'].startswith('Observación'))
    h.check('cambiar solo observaciones no cambia la boleta ni su token', report() == extra_report)
    h.check('guardar solo observaciones no crea avisos', activity.read()['unread'] == 1)
    h.check('la boleta trae dos notas distintas y omite las observaciones',
            next(x for x in extra_report['rows'] if x['enrollment_id'] == h.EA)['extra_score'] == 7
            and next(x for x in extra_report['rows'] if x['enrollment_id'] == h.EA)['score'] == 5
            and private_text not in json.dumps(extra_report, ensure_ascii=False))
    h.check('el seminario solo expone las observaciones en la matriz autorizada',
            private_text not in json.dumps(read_book(), ensure_ascii=False) and 'extra_score' not in read_book(h.A, 'own'))

    cell = read_book()['students'][0]
    h.sql(teacher_save([{**item, 'score': 65, 'token': cell['extra_token']}]))
    expect_notice(2, 'extraordinary_corrected', 'Profesor')
    h.check('el docente puede corregir el extra y conserva la observación de Control Escolar',
            any(c['extra_score'] == 65 and c['observation'] == private_text for c in snapshot()['cells']))
    h.check('extraordinarios y observaciones dejan intactos las notas, borradores, auditoría de finales y folios',
            original == {table: group.saved_rows(table) for table in protected})

    h.sql(school_save(h.EA, None, private_text, token=snapshot()['token']))
    expect_notice(3, 'extraordinary_removed', 'Control Escolar')
    h.sql(school_save(h.EA, 70, private_text, token=snapshot()['token']))
    expect_notice(4, 'extraordinary_published', 'Control Escolar')
    h.sql(school_save(h.EA, 65, private_text, token=snapshot()['token']))
    expect_notice(5, 'extraordinary_corrected', 'Control Escolar')

    h.sql(group.publish([group.grade(h.EA, 80)], token=snapshot()['token']))
    expect_notice(6, 'final_corrected', 'Control Escolar')
    row = next(c for c in snapshot()['cells'] if c['enrollment_id'] == h.EA)
    h.check('una corrección aprobatoria oculta el extra y conserva el comentario',
            row['score'] == 80 and row['extra_score'] is None and row['observation'] == private_text)
    h.sql(school_save(h.EA, None, 'Observación revisada.', token=snapshot()['token']))
    h.test('editar una observación en aprobada conserva el extraordinario histórico',
           f"select extra_score from public.enrollment_final_details where enrollment_id='{h.EA}'", '65')
    h.check('la boleta actual solo muestra el extra cuando corresponde',
            all('extra_score' not in row for row in report()['rows']))
    h.check('la boleta emitida conserva su copia', group.saved_rows('report_card_issues') == original['report_card_issues'])

    print('PASS persistencia del extraordinario, permisos, privacidad y boletas históricas')


if __name__ == '__main__':
    try:
        main()
    finally:
        h.run('docker', 'rm', '-f', h.NAME, check=False)
