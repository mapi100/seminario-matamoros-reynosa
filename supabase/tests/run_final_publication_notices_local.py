"""Verifica casos de notificaciones en PostgreSQL desechable con datos ficticios."""
import json

import run_group_final_grades_local as group
import run_people_activity_local as activity

fixture = activity.fixture
h = activity.h
q = h.quote
second = h.uid(161)


def write_book(action, payload):
    args = ','.join([q(h.L), q(action), q(json.dumps(payload)) + '::jsonb'])
    h.sql(h.actor(h.P, f'select public.portal_gradebook_write({args})', commit=True))


def publish_category(enrollment, score, *, publish=True, reason=''):
    book = json.loads(h.sql(h.actor(h.P, f"select public.portal_gradebook_read('{h.L}','book')")).stdout)
    student = next(x for x in book['students'] if x['enrollment_id'] == enrollment)
    write_book('category_marks_save', {'publish': publish, 'confirmed': publish, 'reason': reason, 'students': [
        {'id': enrollment, 'token': student['summary']['token'], 'marks': {'exams': score}}
    ]})


def assert_notice(previous_count, label, *, kind=None, actor=None, subject=None):
    results = activity.read()
    expected_count = previous_count + (actor is not None)
    assert results['unread'] == expected_count, (label, results)
    if actor is not None:
        item = results['items'][0]
        assert (item['kind'], item['actor_name'], item['subject_name']) == (kind, actor, subject), item
        print(f'{label}: aviso con autor {actor} y materia {subject}', flush=True)
    else:
        print(f'{label}: sin aviso', flush=True)
    return expected_count


def main():
    fixture.bootstrap()
    h.sql(f"""
        update public.course_offerings set active=true where id='{h.K}';
        update public.enrollments set active=true where id='{h.EA}';
        update public.profiles set active=true where id='{h.B}';
        insert into public.course_formation_groups(course_id,group_code) values('{h.K}','CI-1');
        insert into public.student_formation_periods(student_id,period_id,stage_code,semester,updated_by)
        values('{h.A}','{h.T}','introductorio',1,'{h.C}');
        insert into public.teaching_assignments(id,professor_id,subject_id,period_id)
        values('{h.uid(91)}','{h.P}','{h.S2}','{h.T}');
        delete from public.enrollment_grade_drafts where enrollment_id='{fixture.E2}';
        delete from public.enrollment_grades where enrollment_id in ('{fixture.E2}','{h.EA}');
        insert into public.enrollments(id,student_id,subject_id,period_id) values('{second}','{h.B}','{h.S2}','{h.T}');
        insert into public.enrollment_grades(enrollment_id,score,published) values('{second}', 78, false);
    """)
    h.check('instalar sobre calificaciones existentes no genera avisos históricos', activity.read()['unread'] == 0)
    h.test('helper de avisos privado',
           "select has_function_privilege('authenticated','public._record_control_grade_notice(uuid,text)','execute')", 'f')
    schema = {'entry_mode': 'categories', 'categories': [
        {'code': code, 'weight': weight, 'mode': 'equal'}
        for code, weight in [('tasks', 0), ('exams', 100), ('projects', 0), ('participation', 0)]
    ], 'items': []}
    write_book('category_scheme_publish', {'schema': schema, 'revision': 0, 'confirmed': True})

    publish_category(fixture.E2, 80, publish=False)
    count = assert_notice(0, 'Profesor guarda borrador')
    h.test('borrador no publica una final', f"select count(*) from public.enrollment_grades where enrollment_id='{fixture.E2}' and published", '0')

    publish_category(fixture.E2, 80)
    h.test('primera final publicada en la ruta real del profesor', f"select score from public.enrollment_grades where enrollment_id='{fixture.E2}' and published", '80.00')
    count = assert_notice(count, 'Profesor publica final por primera vez (fila nueva)',
                          kind='final_published', actor='Profesor', subject='Filosofía')

    publish_category(second, 85)
    h.test('final anterior sin publicar pasó a publicada', f"select score from public.enrollment_grades where enrollment_id='{second}' and published", '85.00')
    count = assert_notice(count, 'Profesor publica final por primera vez (fila previa sin publicar)',
                          kind='final_published', actor='Profesor', subject='Filosofía')

    publish_category(fixture.E2, 83, reason='Corrección ficticia de la nota del examen')
    count = assert_notice(count, 'Profesor corrige final publicada',
                          kind='final_corrected', actor='Profesor', subject='Filosofía')

    publish_category(fixture.E2, 83)
    count = assert_notice(count, 'Profesor vuelve a publicar el mismo importe')

    activity.school_save(h.EA, 90, commit=False)
    assert_notice(count, 'Primera publicación revertida')
    activity.school_save(h.EA, 90)
    h.test('primera nota de Control Escolar publicada', f"select score from public.enrollment_grades where enrollment_id='{h.EA}' and published", '90.00')
    count = assert_notice(count, 'Control Escolar publica final por primera vez',
                          kind='final_published', actor='Control Escolar', subject='Historia')

    activity.school_save(h.EA, 85)
    count = assert_notice(count, 'Control Escolar corrige final publicada',
                          kind='final_corrected', actor='Control Escolar', subject='Historia')
    token = group.read()['snapshot']['token']
    h.sql(group.publish([group.grade(h.EA, None)], token=token, reason=''))
    count = assert_notice(count, 'Control Escolar devuelve una final a pendiente',
                          kind='final_pending', actor='Control Escolar', subject='Historia')
    activity.school_save(h.EA, 87)
    assert_notice(count, 'Control Escolar vuelve a publicar una final pendiente',
                  kind='final_published', actor='Control Escolar', subject='Historia')

    activity.mark(notice=activity.read()['items'][0]['id'])
    before = activity.read()
    h.sql((activity.MIGRATIONS / '20261201000000_final_publication_and_extraordinary_notices.sql').read_text())
    h.check('reinstalar conserva avisos y lecturas sin crear duplicados', activity.read() == before)

if __name__ == '__main__':
    try:
        main()
    finally:
        h.run('docker', 'rm', '-f', h.NAME, check=False)
