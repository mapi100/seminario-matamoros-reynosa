"""Ciclo de inactivar/reactivar un periodo en PostgreSQL desechable."""
import json
import uuid

import run_content_files_local as files
import run_extraordinary_grades_local as extraordinary
import run_kardex_local as fixture

h = fixture.h
q = h.quote
MIGRATION = h.ROOT / 'supabase/migrations/20261201010000_academic_period_activation.sql'
CURRENT_COURSE = h.uid(273)
STAFF_ASSIGNMENT = h.uid(274)
CURRENT_ASSIGNMENT = h.uid(275)


def change(active, *, who=h.C, period=h.T, role='authenticated'):
    value = 'null' if active is None else str(active).lower()
    return h.actor(who, f'select public.portal_set_academic_period_active({q(period)},{value})', role=role, commit=True)


def record_state():
    tables = (
        'subjects', 'course_offerings', 'teaching_assignments', 'student_formation_periods',
        'course_formation_groups', 'enrollments', 'enrollment_grades', 'enrollment_grade_drafts',
        'enrollment_grade_events', 'enrollment_final_details', 'learning_final_calculations',
        'learning_grading_schemes', 'learning_category_grades', 'learning_announcements',
        'learning_assignments', 'learning_modules', 'learning_topics', 'learning_content_files',
        'learning_submissions', 'learning_grades', 'learning_events', 'report_card_issues',
        'control_activity_notices'
    )
    names = ['public.' + table for table in tables] + ['storage.objects']
    fields = ','.join(
        f"{q(name)}, (select jsonb_agg(to_jsonb(r) order by to_jsonb(r)::text) from {name} r)" for name in names
    )
    return json.loads(h.sql(f'select jsonb_build_object({fields})').stdout)


def main():
    fixture.bootstrap()
    h.sql(f"""
        update public.academic_periods set name='ENE-MAY 2027',starts_on='2027-01-11',ends_on='2027-05-28' where id='{h.T}';
        update public.academic_periods set name='AGO-DIC 2026',starts_on='2026-08-10',ends_on='2026-12-04' where id='{fixture.T2}';
        update public.course_offerings set active=true where id='{h.K}';
        insert into public.course_offerings(id,subject_id,period_id) values('{CURRENT_COURSE}','{h.S}','{fixture.T2}');
        update public.enrollments set active=true where id='{h.EA}';
        insert into public.teaching_assignments(id,professor_id,subject_id,period_id) values
            ('{h.TA}','{h.P}','{h.S}','{h.T}'),
            ('{CURRENT_ASSIGNMENT}','{h.P}','{h.S}','{fixture.T2}'),
            ('{STAFF_ASSIGNMENT}','{h.C}','{h.S}','{h.T}');
        insert into public.course_formation_groups(course_id,group_code) values('{h.K}','CI-1'),('{h.L}','CI-1');
        insert into public.student_formation_periods(student_id,period_id,stage_code,semester,updated_by)
        values('{h.A}','{h.T}','introductorio',1,'{h.C}');
        insert into public.kardex_students(student_id,student_number) values('{h.A}','TEST-001');
        update public.kardex_institution set rector_name='Rector de prueba',prefect_name='Prefecto de prueba';
    """)
    module = h.write(h.P, 'module_save', h.K, {'title': 'Unidad de prueba', 'published': True})
    topic = h.write(h.P, 'topic_save', h.K, {'module_id': module['id'], 'title': 'Tema de prueba', 'published': True})
    task = h.write(h.P, 'assignment_save', h.K, {'title': 'Tarea de prueba', 'due_at': h.FUTURE, 'published': True})
    h.write(h.P, 'announcement_save', h.K, {'title': 'Aviso de prueba', 'published': True})
    h.write(h.P, 'event_save', h.K, {'title': 'Calendario de prueba', 'starts_at': h.FUTURE})
    h.write(h.A, 'submit', h.K, {'assignment_id': task['id'], 'body': 'Entrega del seminarista de prueba'})
    grade = h.write(h.P, 'grade_save', h.K, {'assignment_id': task['id'], 'enrollment_id': h.EA, 'score': 90, 'revision': 0})
    h.write(h.P, 'grade_publish', h.K, {'assignment_id': task['id'], 'enrollment_id': h.EA, 'revision': grade['revision']})
    h.sql(h.actor(h.P, f"select public.save_teaching_grade('{h.TA}','{h.EA}',53,0)", commit=True))
    path = f"{h.K}/{topic['id']}/{uuid.uuid4()}/lectura.pdf"
    h.sql(files.blob(path))
    h.sql(files.content('attach', {'object_path': path, 'name': 'Lectura de prueba.pdf'}, topic=topic['id']))
    book = extraordinary.read_book()
    token = book['students'][0]['extra_token']
    h.sql(extraordinary.teacher_save([{'enrollment_id': h.EA, 'score': 65, 'token': token}]))

    preview = extraordinary.report()
    h.check('boleta lista con calificación ordinaria y extraordinario', preview['ready'] and any(
        row.get('extra_score') == 6.5 for row in preview['rows']))
    h.sql(h.actor(h.C, f"select public.portal_report_card_issue('{h.A}','{h.T}','{{}}',{q(preview['token'])},'{uuid.uuid4()}')", commit=True))
    baseline = record_state()
    original_periods = h.sql("select jsonb_agg(to_jsonb(a) order by a.id)::text from public.academic_periods a").stdout
    initial_course = h.read(h.P, 'course', h.K)

    for who in [h.P, h.A, h.IC, h.N]:
        h.test('el cambio de estado requiere Control Escolar activo', change(False, who=who), error='42501')
    h.test('el RPC no está disponible a anónimos', change(False, who=None, role='anon'), error='42501')
    h.test('el estado no se puede modificar por DML directo',
           h.actor(h.C, f"update public.academic_periods set active=false where id='{h.T}'", commit=True), error='42501')
    h.test('un estado nulo se rechaza', change(None), error='22023')
    h.test('no se crea un periodo inexistente', change(False, period=h.ZERO), error='22023')

    h.check('inactivación solicitada y confirmada', json.loads(h.sql(change(False)).stdout) ==
            {'id': h.T, 'active': False, 'saved': True})
    h.sql(change(False))
    h.test('inactivación idempotente en el historial',
           f"select count(*) from public.management_events where action='period_state' and entity_id='{h.T}'", '1')
    h.check('inactivar conserva clases, inscritos, notas, archivos, avisos y boletas', record_state() == baseline)
    h.test('Control Escolar ve el periodo inactivo', h.actor(h.C, f"select active from public.academic_periods where id='{h.T}'"), 'f')
    h.test('en Mis cursos solo aparecen las asignaciones de periodos activos',
           h.actor(h.P, f"select id from public.teaching_assignments where professor_id='{h.P}'"), CURRENT_ASSIGNMENT)
    h.test('el profesor no ve metadatos del periodo inactivo',
           h.actor(h.P, f"select count(*) from public.academic_periods where id='{h.T}'"), '0')
    h.test('Control Escolar conserva sus asignaciones docentes en el periodo inactivo',
           h.actor(h.C, f"select id from public.teaching_assignments where professor_id='{h.C}'"), STAFF_ASSIGNMENT)
    professor_dashboard = h.read(h.P, 'dashboard', limit=1)
    h.check('el filtro se aplica antes del límite de cursos y también en avisos, tareas y calendario',
            [course['id'] for course in professor_dashboard['courses']] == [CURRENT_COURSE] and
            not professor_dashboard['has_more_courses'] and
            not any(item.get('course_id') == h.K for key in ('announcements', 'work', 'events') for item in professor_dashboard[key]))
    for who in [h.A, h.C]:
        h.check('el seminarista y Control Escolar conservan acceso al curso', h.read(who, 'course', h.K)['course']['id'] == h.K)
    h.check('la boleta de Control Escolar conserva datos y folio', extraordinary.report() == preview)

    for query in [
        f"select public.portal_learning_read('course','{h.K}')",
        f"select public.portal_gradebook_read('{h.K}','book')",
        f"select public.get_teaching_roster('{h.TA}')",
        f"select public.get_teaching_grade('{h.TA}','{h.EA}')",
        f"select public.publish_teaching_grade('{h.TA}','{h.EA}',1)"
    ]:
        h.test('el profesor tampoco puede abrir datos del curso por liga o acceso directo',
               h.actor(h.P, query), error='42501')
    h.test('el archivo queda oculto para el profesor', files.count_objects(h.P), '0')
    h.test('la lectura publicada sigue visible para el seminarista', files.count_objects(h.A), '1')
    h.deny('una pestaña docente antigua no puede guardar cambios en un curso inactivo', h.P, 'module_save',
           h.K, {'title': 'Cambio de prueba', 'published': False})
    h.sql(MIGRATION.read_text())
    h.test('reinstalar conserva el estado inactivo', h.actor(h.C, f"select active from public.academic_periods where id='{h.T}'"), 'f')
    h.check('reinstalar tampoco altera el contenido previo', record_state() == baseline)

    h.check('activación solicitada y confirmada', json.loads(h.sql(change(True)).stdout) ==
            {'id': h.T, 'active': True, 'saved': True})
    h.check('los periodos recuperan sus mismos registros',
            h.sql("select jsonb_agg(to_jsonb(a) order by a.id)::text from public.academic_periods a").stdout == original_periods)
    h.check('las clases y el contenido permanecen idénticos tras el ciclo', record_state() == baseline)
    h.check('el profesor vuelve a ver el curso completo', h.read(h.P, 'course', h.K) == initial_course)
    h.test('el archivo vuelve a estar disponible al profesor', files.count_objects(h.P), '1')
    h.test('el borrador de final vuelve a estar disponible',
           h.actor(h.P, f"select draft_score from public.get_teaching_grade('{h.TA}','{h.EA}')"), '53.00')


if __name__ == '__main__':
    try:
        main()
    finally:
        h.run('docker', 'rm', '-f', h.NAME, check=False)
