"""Consulta y corrección de reprobados en PostgreSQL desechable."""
import json

import run_kardex_local as fixture

h = fixture.h
q = h.quote
READ = 'public.portal_failed_final_grades_read'
SAVE = 'public.portal_failed_final_grades_save'
DETAIL = 'public.portal_failed_final_detail_save'
MIGRATION = h.ROOT / 'supabase/migrations/20261210000000_failed_final_grades.sql'


def read(period=h.T):
    result = h.sql(h.actor(h.C, f'select {READ}({q(period)})'))
    return json.loads(result.stdout)


def publish(token, items, who=h.C, reason='Acta ordinaria revisada'):
    values = [q(h.T), q(token), q(json.dumps(items)) + '::jsonb', q(reason), 'true']
    return h.actor(who, f"select {SAVE}({','.join(values)})", commit=True)


def detail(token, enrollment, score, who=h.C):
    return h.actor(who, f"select {DETAIL}('{h.T}',{q(token)},'{enrollment}',{score},'Acta revisada')", commit=True)


def grade(enrollment_id, score):
    return {'enrollment_id': enrollment_id, 'score': score}


def main():
    fixture.bootstrap()
    archived = h.uid(901)
    unclassified = h.uid(902)
    unclassified_subject = h.uid(903)
    unclassified_course = h.uid(904)
    h.sql(f"""
        update public.course_offerings set active=true where id='{h.K}';
        update public.enrollments set active=true where id='{h.EA}';
        update public.enrollment_grades set score=69.95 where enrollment_id='{h.EA}';
        update public.enrollment_grades set score=60 where enrollment_id='{fixture.E2}';
        update public.enrollment_grades set score=30 where enrollment_id='{fixture.E4}';
        insert into public.course_formation_groups(course_id,group_code) values ('{h.K}','CI-1'),('{h.L}','1T-1');
        insert into public.subjects(id,code,name) values ('{unclassified_subject}','TEST-SG','Materia sin grupo');
        insert into public.course_offerings(id,subject_id,period_id) values ('{unclassified_course}','{unclassified_subject}','{h.T}');
        insert into public.enrollments(id,student_id,subject_id,period_id,active) values
           ('{archived}','{h.B}','{h.S2}','{h.T}',true),
           ('{unclassified}','{h.A}','{unclassified_subject}','{h.T}',true);
        insert into public.enrollment_grades(enrollment_id,score,published) values
           ('{archived}',0,true),('{unclassified}',59,true);
    """)
    data = read()['snapshot']
    rows = {r['enrollment_id']: r for r in data['cells']}
    h.check('lista global incluye varios grupos, históricos y sin grupo', set(rows) == {h.EA, fixture.E2, archived, unclassified})
    h.check('grupo y estado de la inscripción correctos', rows[h.EA]['group_code'] == 'CI-1'
            and rows[fixture.E2]['group_code'] == '1T-1'
            and rows[archived]['score'] == 0 and not rows[archived]['editable']
            and rows[unclassified]['group_code'] is None)
    h.check('una final de 69.95 mantiene su estado reprobado', rows[h.EA]['score'] == 69.95)
    h.check('otro periodo y borrador quedan fuera de los resultados', not read(fixture.T2)['snapshot']['cells']
            and not read(fixture.T3)['snapshot']['cells'])

    for actor in [h.A, h.P, h.IC, h.N]:
        h.test('solo Control Escolar activo consulta', h.actor(actor, f'select {READ}()'), error='42501')
        h.test('solo Control Escolar activo publica', publish(data['token'], [grade(h.EA, 76)], who=actor), error='42501')
        h.test('solo Control Escolar activo guarda un extraordinario', detail(data['token'], h.EA, 70, who=actor), error='42501')
    for function in [f'{READ}(uuid)', f'{SAVE}(uuid,text,jsonb,text,boolean)',
                     f'{DETAIL}(uuid,text,uuid,integer,text)', 'public._failed_final_grades_snapshot(uuid)',
                     'public._apply_final_grade_changes(jsonb,jsonb,text)']:
        h.test('RPC sin acceso anónimo', f"select has_function_privilege('anon',{q(function)},'execute')", 'f')
    h.test('ayudante de escritura privado',
           "select has_function_privilege('authenticated','public._apply_final_grade_changes(jsonb,jsonb,text)','execute')", 'f')
    h.test('lote con fila de otro periodo es atómico',
           publish(data['token'], [grade(h.EA, 75), grade(fixture.E3, 50)]), error='22023')
    h.test('las filas de solo lectura bloquean cambios',
           publish(data['token'], [grade(archived, 70)]), error='22023')
    h.test('solo un extraordinario de una fila reprobada editable',
           detail(data['token'], archived, 70), error='22023')
    h.test('la corrección pide el mismo motivo que Por grupo',
           publish(data['token'], [grade(h.EA, 75)], reason=''), error='22023')

    saved = json.loads(h.sql(detail(data['token'], h.EA, 98)).stdout)
    extra = next(r for r in saved['snapshot']['cells'] if r['enrollment_id'] == h.EA)
    h.check('extraordinario guarda tope 7.0, observación y nota ordinaria intacta',
            extra['extra_score'] == 70 and extra['observation'] == 'Acta revisada' and extra['score'] == 69.95)
    h.test('conflicto de edición detectado', publish(data['token'], [grade(h.EA, 75)]), error='PT409')
    changes = [grade(h.EA, 75), grade(fixture.E2, 67), grade(unclassified, None)]
    result = json.loads(h.sql(publish(saved['snapshot']['token'], changes)).stdout)
    remaining = {r['enrollment_id']: r for r in result['snapshot']['cells']}
    h.check('lote entre grupos publica, conserva otra reprobada y permite dejar una final pendiente',
            result['changed'] == 3 and set(remaining) == {fixture.E2, archived} and remaining[fixture.E2]['score'] == 67)
    h.test('extraordinario y observación conservados en el historial al corregir la ordinaria',
           f"select extra_score || ' ' || observation from public.enrollment_final_details where enrollment_id='{h.EA}'",
           '70 Acta revisada')
    h.test('avisos incluyen autor para correcciones, pendientes y extraordinario',
           f"select count(*) from public.control_activity_notices where actor_id='{h.C}'", 4)
    h.sql(MIGRATION.read_text())
    h.check('reinstalar conserva resultados y notas', read()['snapshot'] == result['snapshot'])


if __name__ == '__main__':
    try:
        main()
    finally:
        h.run('docker','rm','-f',h.NAME,check=False)
