"""Última conexión: permisos, textos y conservación de datos en PostgreSQL local, datos ficticios."""
from datetime import datetime
from zoneinfo import ZoneInfo
import run_kardex_local as k
h=k.h
MIGRATION='20261229000000_last_seen.sql'
ZONE="'America/Matamoros'"
SNAPSHOT="""select jsonb_build_object(
 'grades',(select jsonb_agg(to_jsonb(g) order by enrollment_id) from public.enrollment_grades g),
 'drafts',(select jsonb_agg(to_jsonb(g) order by enrollment_id) from public.enrollment_grade_drafts g),
 'enrollments',(select jsonb_agg(to_jsonb(e) order by id) from public.enrollments e),
 'profiles',(select jsonb_agg(to_jsonb(p) order by id) from public.profiles p))"""

def touch(actor):
    return h.actor(actor,'select public.portal_last_seen_touch()',commit=True)

def read(actor,kind,key,field="coalesce(label,'-')"):
    return h.actor(actor,f"select {field} from public.portal_last_seen_read('{kind}',array['{key}']::uuid[])")

def course(actor,teachers=False,field="name||'|'||online||'|'||coalesce(label,'-')"):
    return h.actor(actor,f"select {field} from public.portal_last_seen_course('{h.L}',{str(teachers).lower()},0)")

def seen(expression):
    h.sql(f"insert into public.profile_last_seen values('{h.A}',{expression}) on conflict(profile_id) do update set seen_at=excluded.seen_at")

def local(day,time):
    return f"((now() at time zone {ZONE})::date-{day}+time '{time}') at time zone {ZONE}"

def main():
    k.bootstrap(before=MIGRATION)
    h.sql(f"insert into public.teaching_assignments(professor_id,subject_id,period_id) values('{h.P}','{h.S2}','{h.T}')")
    before=h.sql(SNAPSHOT).stdout
    source=(h.ROOT/'supabase/migrations'/MIGRATION).read_text()
    h.sql(source)
    h.check('migration preserves data',before==h.sql(SNAPSHOT).stdout)
    for who in (h.A,h.P,h.C):
        h.test('no direct table access',h.actor(who,'select * from public.profile_last_seen'),error='42501')
        h.test('no direct writes',h.actor(who,f"insert into public.profile_last_seen values('{who}',now())"),error='42501')
        h.test('label helper is private',h.actor(who,'select public._last_seen_label(now(),true)'),error='42501')
    h.test('anonymous cannot touch',h.actor(None,'select public.portal_last_seen_touch()',role='anon'),error='42501')
    h.test('anonymous cannot read',h.actor(None,"select * from public.portal_last_seen_read('person','{}')",role='anon'),error='42501')
    h.test('anonymous cannot read course',h.actor(None,f"select * from public.portal_last_seen_course('{h.L}',false,0)",role='anon'),error='42501')
    h.test('inactive cannot touch',touch(h.B),error='42501')
    h.test('no profile cannot touch',touch(h.N),error='42501')

    h.test('no record yet',read(h.C,'person',h.A),'-')
    h.test('touch',touch(h.A),'')
    h.test('touch only affects the caller','select profile_id from public.profile_last_seen',h.A)
    h.test('online',read(h.C,'person',h.A,'online'),'t')
    seen("now()-interval '10 seconds'")
    h.sql(touch(h.A))
    h.test('frequent touches do not rewrite',"select seen_at<now()-interval '9 seconds' from public.profile_last_seen",'t')
    seen("now()-interval '3 days'")
    h.sql(touch(h.A))
    h.test('one row, replaced',"select count(*)||'|'||bool_and(seen_at>now()-interval '1 minute') from public.profile_last_seen",'1|true')
    seen("now()-interval '151 seconds'")
    h.test('offline after 150 seconds',read(h.C,'person',h.A,'online'),'f')
    h.test('minutes for teacher',read(h.P,'enrollment',k.E2),'hace 2 min')

    hour=datetime.now(ZoneInfo('America/Matamoros')).hour
    seen("now()-interval '2 hours'")
    h.test('hours for teacher',read(h.P,'enrollment',k.E2),'hace 2 h' if hour>=2 else 'ayer')
    for day,time,exact,soft in ((1,'21:15','ayer, 9:15 p.m.','ayer'),(1,'00:05','ayer, 12:05 a.m.','ayer'),(12,'12:30',None,'hace 12 días'),(30,'08:42',None,'hace 30 días'),(31,'08:42',None,'hace más de un mes'),(800,'08:42',None,'hace más de un mes')):
        seen(local(day,time))
        if day==1 and hour<1:continue
        h.test(f'soft {day} {time}',read(h.P,'enrollment',k.E2),soft)
        if exact:h.test(f'exact {day} {time}',read(h.C,'person',h.A),exact)
    h.sql(f"update public.profile_last_seen set seen_at='2024-12-17 18:30-06'")
    h.test('exact other year',read(h.C,'person',h.A),'17 dic 2024, 6:30 p.m.')
    h.test('control sees exact in course',course(h.C),'Seminarista Alfa|false|17 dic 2024, 6:30 p.m.')
    h.test('teacher sees relative in course',course(h.P),'Seminarista Alfa|false|hace más de un mes')
    h.test('student sees relative in course',course(h.A),'Seminarista Alfa|false|hace más de un mes')
    h.test('student sees teacher',course(h.A,True),'Profesor|false|-')
    h.test('same people and order as directory',h.actor(h.A,f"select string_agg(name,',') from public.portal_avatar_course('{h.L}',false,0)"),'Seminarista Alfa')

    h.test('student cannot look up a person',read(h.A,'person',h.P),error='42501')
    h.test('student cannot look up an enrollment',read(h.A,'enrollment',k.E2),error='42501')
    h.test('teacher cannot look up a person',read(h.P,'person',h.A),error='42501')
    h.test('teacher cannot see another class',read(h.P,'enrollment',k.E3,'count(*)'),0)
    h.test('unknown kind',read(h.C,'email',h.A),error='22023')
    h.test('too many ids',h.actor(h.C,f"select * from public.portal_last_seen_read('person',array_fill('{h.A}'::uuid,array[101]))"),error='22023')
    h.sql(f"update public.enrollments set active=false where id='{k.E2}'")
    h.test('revoked student',course(h.A),error='42501')
    h.test('revoked enrollment hidden from teacher',read(h.P,'enrollment',k.E2,'count(*)'),0)
    h.sql(f"update public.enrollments set active=true where id='{k.E2}'")

    kept=h.sql('select * from public.profile_last_seen').stdout
    h.sql(source)
    h.check('migration is repeatable',kept==h.sql('select * from public.profile_last_seen').stdout)
    h.check('grades, enrollments and profiles preserved',before==h.sql(SNAPSHOT).stdout)

if __name__=='__main__':
    try:main()
    finally:h.run('docker','rm','-f',h.NAME,check=False)
