"""Actualización de firmas con calificaciones y copias previas en PostgreSQL desechable."""
import uuid
import run_kardex_local as k

h = k.h
MIGRATION = '20261218000000_kardex_signatures.sql'


def grades():
    return h.sql("""
        select to_jsonb(g) from public.enrollment_grades g order by enrollment_id;
        select to_jsonb(d) from public.enrollment_grade_drafts d order by enrollment_id;
    """).stdout


def issue():
    request = str(uuid.uuid4())
    h.sql(k.issue_query(k.read('record')['token'], req=request))
    return k.read('issue', issue=request)


def main():
    k.bootstrap(before=MIGRATION)
    k.save('student_save', {'student_id': h.A, 'student_number': 'MR-001', 'revision': 0})
    k.save('institution_save', {**k.read('settings')['institution'],
                                'rector_name': 'Rector de prueba', 'officer_name': 'Responsable anterior'})
    old = issue()
    previous = k.read('settings')['institution']
    before = grades()
    migration = (h.ROOT / 'supabase/migrations' / MIGRATION).read_text()
    h.sql(migration)
    current = k.read('settings')['institution']
    h.check('se conservan los nombres previos y la firma de boletas',
            all(current[key] == previous[key] for key in ('rector_name', 'officer_name', 'prefect_name')))
    h.check('ambos cargos inician con el nombre completo',
            current['kardex_prefect_name'] == current['secretary_general_name'] == 'Pbro. Martín Nicolás Hinojosa Torres')
    h.test('rechaza formulario anterior', k.query('institution_save', previous), error='PT409')
    h.test('docente sin acceso a firmas', k.query('institution_save', current, who=h.P), error='42501')
    h.test('rechaza firma vacía', k.query('institution_save', {**current, 'secretary_general_name': ' '}), error='22023')
    new = issue()
    h.check('la copia nueva incluye las firmas', new['snapshot']['institution']['secretary_general_name'] == current['secretary_general_name'])
    k.save('institution_save', {**current, 'kardex_prefect_name': 'Prefecto nuevo', 'secretary_general_name': 'Secretario nuevo'})
    h.sql(migration)
    institution = k.read('record')['institution']
    h.check('reinstalación conserva ambos nombres personalizados',
            institution['kardex_prefect_name'] == 'Prefecto nuevo' and institution['secretary_general_name'] == 'Secretario nuevo')
    for copy in (old, new):
        h.check('copia emitida intacta', k.read('issue', issue=copy['id']) == copy)
    h.check('calificaciones y borradores intactos', before and grades() == before)


if __name__ == '__main__':
    try:
        main()
    finally:
        h.run('docker', 'rm', '-f', h.NAME, check=False)
