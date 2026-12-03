"""Publicación por materia en PostgreSQL desechable, con usuarios ficticios.

Opcional: CSV de etiquetas con columnas periodo,grupo,materia (sin datos personales).
"""
import csv
import json
import sys
from pathlib import Path

import run_kardex_local as k

h = k.h


def run(catalog):
    k.bootstrap()
    setup = []
    cases = []
    periods = {}
    for index, row in enumerate(catalog):
        term = row['periodo']
        if term not in periods:
            periods[term] = h.uid(50000 + len(periods))
            setup.append(f"insert into public.academic_periods(id,name,starts_on,ends_on) values ('{periods[term]}',{h.quote(term)},'2026-01-01','2026-06-30')")
        period = periods[term]
        subject, course, assignment, enrollment = [h.uid(10000 + 4 * index + n) for n in range(4)]
        name = h.quote(row['materia'])
        setup.extend([
            f"insert into public.subjects(id,code,name) values ('{subject}','TEST-{index}',{name})",
            f"insert into public.course_offerings(id,subject_id,period_id) values ('{course}','{subject}','{period}')",
            f"insert into public.course_formation_groups(course_id,group_code) values ('{course}',{h.quote(row['grupo'])})",
            f"insert into public.teaching_assignments(id,professor_id,subject_id,period_id) values ('{assignment}','{h.P}','{subject}','{period}')",
            f"insert into public.enrollments(id,student_id,subject_id,period_id) values ('{enrollment}','{h.A}','{subject}','{period}')",
        ])
        cases.append(f"('{course}'::uuid,'{assignment}'::uuid,'{enrollment}'::uuid,{name})")
    h.sql(";\n".join(setup))
    # Un curso ponderado y los demás sin configurar deben admitir la misma captura.
    first_course = h.uid(10001)
    scheme = {'entry_mode': 'categories', 'items': [], 'categories': [
        {'code': code, 'mode': 'equal', 'weight': 100 if code == 'exams' else 0}
        for code in ['tasks', 'exams', 'projects', 'participation']
    ]}
    payload = h.quote(json.dumps({'schema': scheme, 'revision': 0, 'confirmed': True}))
    h.sql(h.actor(h.P, f"select public.portal_gradebook_write('{first_course}','category_scheme_publish',{payload}::jsonb)", commit=True))
    for who, score in [(h.P, 83), (h.C, 91)]:
        h.sql(h.actor(who, f"""
            do $$ declare row record; roster jsonb; result jsonb; begin
            for row in select * from (values {','.join(cases)}) as x(course,assignment,enrollment,name)
            loop
                assert (public.portal_learning_read('course',row.course,0,100)->>'can_manage')::boolean;
                roster := public.portal_school_finals_read(row.course);
                assert roster#>>'{{course,name}}' = row.name;
                assert jsonb_array_length(roster->'students')=1;
                assert (roster#>>'{{students,0,enrollment_id}}')::uuid=row.enrollment;
                result := public.portal_school_finals_save(row.course,roster->>'token',
                    jsonb_build_array(jsonb_build_object('enrollment_id',row.enrollment,'score',{score})),
                    'Captura directa de calificación final');
                assert (result->>'changed')::int=1;
                assert (result#>>'{{students,0,published_score}}')::numeric={score};
                if auth.uid()='{h.P}'::uuid then
                    assert (select published_score={score} from public.get_teaching_grade(row.assignment,row.enrollment));
                end if;
            end loop; end $$""", commit=True))
        kind = 'final_published' if who == h.P else 'final_corrected'
        h.test(f"{len(cases)} clases, {kind} con autor correcto",
               f"select count(*) from public.control_activity_notices where kind='{kind}' and actor_id='{who}'", len(cases))

    for who, course in [(h.P, h.L), (h.A, first_course)]:
        h.test('lectura fuera de permisos', h.actor(who, f"select public.portal_school_finals_read('{course}')"), error='42501')
        h.test('publicación fuera de permisos', h.actor(who, f"select public.portal_school_finals_save('{course}','x','[]')"), error='42501')
    h.sql(f"update public.academic_periods set active=false where id='{next(iter(periods.values()))}'")
    h.test('periodo inactivo para profesor', h.actor(h.P, f"select public.portal_school_finals_read('{first_course}')"), error='42501')
    h.test('Control Escolar conserva el historial', h.actor(h.C, f"select public.portal_school_finals_read('{first_course}')#>>'{{students,0,published_score}}'"), '91.00')


if __name__ == '__main__':
    if len(sys.argv) > 1:
        with Path(sys.argv[1]).open() as source:
            rows = list(csv.DictReader(source))
    else:
        rows = [dict(periodo='Semestre de prueba', grupo='CI-1', materia='Materia de prueba')]
    try:
        run(rows)
    finally:
        h.run('docker', 'rm', '-f', h.NAME, check=False)
