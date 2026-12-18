"""Pruebas de privacidad y aislamiento en PostgreSQL local, datos ficticios."""
import base64
import run_kardex_local as k
h=k.h

# Cuadros negros WebP de Chromium, solo el bloque VP8 sin el perfil de color.
PORTRAIT=(
    'UklGRlIBAABXRUJQVlA4IEYBAADQJACdASqQAZABPkkkkUaioiGhIAgAUAkJaW7hd2EbQAnsA99snIe+2TkPfbJy'
    'Hvtk5D32ych77ZOQ99snIe+2TkPfbJyHvtk5D32ych77ZOQ99snIe+2TkPfbJyHvtk5D32ych77ZOQ99snIe+2Tk'
    'PfbJyHvtk5D32ych77ZOQ99snIe+2TkPfbJyHvtk5D32ych77ZOQ99snIe+2TkPfbJyHvtk5D32ych77ZOQ99snI'
    'e+2TkPfbJyHvtk5D32ych77ZOQ99snIe+2TkPfbJyHvtk5D32ych77ZOQ99snIe+2TkPfbJyHvtk5D32ych77ZOQ'
    '99snIe+2TkPfbJyHvtk5D32ych77ZOQ99snIe+2TkPfbJyHvtk5D32ych77ZOQ99snIe+2TkPfbJwoAA/v/yX8AA'
    'AAAAAAAAAAAAAAAAAAAAAA=='
)
THUMB=(
    'UklGRkQAAABXRUJQVlA4IDgAAACwBACdASpgAGAAPkkkkUYioiGhIOgAUAkJaQAAB3ZVfL3GnvJvp06dOnTp03wA'
    'AP79NmgAAAAAAA=='
)

def save(actor,person,image_data=None,thumb=None):
    return h.actor(actor,'select public.portal_avatar_save('+','.join(h.quote(v) for v in (person,image_data,thumb))+')',commit=True)

def read(actor,kind,key):
    return h.actor(actor,f"select count(photo) from public.portal_avatar_read('{kind}',array['{key}']::uuid[])")

def members(actor,teachers=False):
    return h.actor(actor,f"select count(*) from public.portal_avatar_course('{h.L}',{str(teachers).lower()},0)")

def main():
    k.bootstrap()
    h.sql(f"""insert into public.teaching_assignments(professor_id,subject_id,period_id) values('{h.P}','{h.S2}','{h.T}');
    insert into public.learning_announcements(id,course_id,author_id,title,body,published,published_at)
    values('{h.uid(800)}','{h.L}','{h.P}','Aviso','Prueba',true,now());""")
    before=h.sql('select to_jsonb(g) from public.enrollment_grades g order by enrollment_id').stdout
    full,mini=PORTRAIT,THUMB
    h.test('no direct table access',h.actor(h.C,'select * from public.profile_photos'),error='42501')
    h.test('no anonymous reads',h.actor(None,"select * from public.portal_avatar_read('person','{}')",role='anon'),error='42501')
    h.test('own save',save(h.A,h.A,full,mini),'t')
    h.test('teacher save',save(h.P,h.P,full,mini),'t')
    h.test('replace',save(h.A,h.A,full,mini),'t')
    h.test('control cannot upload for someone else',save(h.C,h.A,full,mini),error='42501')
    h.test('other cannot delete',save(h.P,h.A),error='42501')
    h.test('inactive cannot upload',save(h.B,h.B,full,mini),error='42501')
    h.test('reject invalid thumbnail',save(h.A,h.A,full,full),error='22023')
    broken=bytearray(base64.b64decode(full))
    broken[20:23]=b'\xf0\xff\xff'
    h.test('reject invalid VP8 partition',save(h.A,h.A,base64.b64encode(broken).decode(),mini),error='22023')
    h.test('reject oversized',save(h.A,h.A,'A'*140000,mini),error='22023')
    h.test('own portrait',read(h.A,'portrait',h.A),1)
    h.test('no unrelated portrait',read(h.P,'portrait',h.A),0)
    h.test('control access',read(h.C,'portrait',h.A),1)
    h.test('no direct lookup by student',read(h.A,'person',h.P),0)
    h.test('assigned teacher',read(h.P,'enrollment',k.E2),1)
    h.test('other class',read(h.P,'enrollment',k.E3),0)
    h.test('course author',read(h.A,'author',h.uid(800)),1)
    h.test('enrolled sees directory',members(h.A),1)
    h.test('enrolled sees teacher',members(h.A,True),1)
    h.test('student cannot use staff route',h.actor(h.A,h.rquery('participants',h.L)),error='42501')
    h.sql(f"update public.enrollments set active=false where id='{k.E2}'")
    h.test('revoked enrollment',members(h.A),error='42501')
    h.test('revoked author access',read(h.A,'author',h.uid(800)),0)
    h.test('revoked roster photo',read(h.P,'enrollment',k.E2),0)
    h.test('moderation',save(h.C,h.A),'t')
    h.test('portrait removed',read(h.A,'portrait',h.A),0)
    h.test('thumbnail removed',read(h.A,'person',h.A),0)
    h.test('delete own',save(h.P,h.P),'t')
    h.check('grades preserved',before==h.sql('select to_jsonb(g) from public.enrollment_grades g order by enrollment_id').stdout)

if __name__=='__main__':
    try:main()
    finally:h.run('docker','rm','-f',h.NAME,check=False)
