"""Año de los folios: solo cambia esa expresión, en PostgreSQL local con datos ficticios."""
import json
import run_kardex_local as k
h=k.h
MIGRATION='20261229010000_folio_year.sql'
OLD="to_char(current_date,'YYYY')"
NEW="to_char(now() at time zone 'America/Matamoros','YYYY')"
FUNCTIONS=('portal_kardex_issue','portal_kardex_stage_issue','portal_report_card_issue')
CATALOG="""select jsonb_object_agg(p.oid::regprocedure::text,jsonb_build_object('body',pg_get_functiondef(p.oid),'acl',p.proacl::text,'owner',p.proowner))
 from pg_proc p where pronamespace='public'::regnamespace and prokind='f'"""
DATA="""select jsonb_build_object('grades',(select jsonb_agg(to_jsonb(g) order by enrollment_id) from public.enrollment_grades g),
 'drafts',(select jsonb_agg(to_jsonb(g) order by enrollment_id) from public.enrollment_grade_drafts g),
 'enrollments',(select jsonb_agg(to_jsonb(e) order by id) from public.enrollments e),
 'kardex',(select jsonb_agg(to_jsonb(i) order by id) from public.kardex_issues i),
 'boletas',(select jsonb_agg(to_jsonb(i) order by id) from public.report_card_issues i),
 'sequences',(select jsonb_agg(jsonb_build_object('n',sequencename,'v',last_value) order by sequencename) from pg_sequences where schemaname='public'))"""

def year(expression,moment):
    return expression.replace('now()',f"'{moment}'::timestamptz").replace('current_date',f"('{moment}'::timestamptz at time zone 'UTC')::date")

def main():
    k.bootstrap(before=MIGRATION)
    source=(h.ROOT/'supabase/migrations'/MIGRATION).read_text()
    before=json.loads(h.sql(CATALOG).stdout);data=h.sql(DATA).stdout
    h.sql(source)
    after=json.loads(h.sql(CATALOG).stdout)
    changed=[name for name in after if after[name]!=before.get(name)]
    h.check('only three functions changed',before.keys()==after.keys() and sorted(n.split('(')[0] for n in changed)==sorted(FUNCTIONS),changed)
    for name in changed:
        h.check('only the year expression changed: '+name,before[name]['body'].count(OLD)==1 and after[name]=={**before[name],'body':before[name]['body'].replace(OLD,NEW)})
    h.check('data, issued folios and numbering preserved',data==h.sql(DATA).stdout)
    h.sql(source)
    h.check('repeatable',after==json.loads(h.sql(CATALOG).stdout))
    for moment,old,new in (('2026-12-31 17:59-06','2026','2026'),('2026-12-31 19:00-06','2027','2026'),('2026-12-31 23:59-06','2027','2026'),('2027-01-01 00:00-06','2027','2027')):
        h.test('before '+moment,'select '+year(OLD,moment),old)
        h.test('after '+moment,'select '+year(NEW,moment),new)
    h.sql("create or replace function public.portal_kardex_stage_issue(p_student uuid,p_stage text,p_date text,p_token text,p_request_id uuid) returns jsonb language sql as 'select null::jsonb'")
    mixed=h.sql(CATALOG).stdout
    h.test('stops if a function is not the expected one',source,error='no es la esperada')
    h.check('nothing changes when it stops',mixed==h.sql(CATALOG).stdout)

if __name__=='__main__':
    try:main()
    finally:h.run('docker','rm','-f',h.NAME,check=False)
