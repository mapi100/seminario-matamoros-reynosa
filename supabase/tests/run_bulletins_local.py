"""Prueba en PostgreSQL desechable, sin red."""
import json
import run_kardex_local as fixture

h = fixture.h
permission = f"select public.portal_bulletin_permission('{h.A}',"
read = 'select public.portal_bulletins_read()'
current = h.actor(None, 'select public.portal_bulletin_current()', 'anon')
migration = h.ROOT/'supabase/migrations/20261214000000_bulletins.sql'


def publish(rev, args):
    return f"select public.portal_bulletins_publish('{rev}',{args})"


def main():
    fixture.bootstrap()
    h.test('Enlace inicial', current, 'e358a3990a')
    for actor in [h.A, h.P, h.IC]:
        h.test('No puede conceder permisos', h.actor(actor, permission+'true)'), error='42501')
    for actor in [h.A, h.P, h.C, None]:
        h.test('Historial privado', h.actor(actor, read, 'authenticated' if actor else 'anon'), error='42501')
    h.test('Sin escritura directa', h.actor(h.A, 'delete from public.bulletin_current'), error='42501')
    h.test('Sin acceso a profesor', h.actor(h.C, permission.replace(h.A, h.P)+'true)'), error='42501')
    h.test('Permiso', h.actor(h.C, permission+'true)', commit=True), 't')
    state = json.loads(h.sql(h.actor(h.A, read)).stdout)
    rev = state['revision']
    h.test('Rechaza URL arbitraria', h.actor(h.A, publish(rev, "'2026-12-01','https://example.org'")), error='22023')
    create = publish(rev, "'2026-12-01','abc1234567'")
    h.sql(h.actor(h.A, create, commit=True))
    h.test('Conflicto', h.actor(h.A, create), error='PT409')
    h.sql(migration.read_text())
    h.test('Reinstalar conserva la edición', current, 'abc1234567')
    updated = json.loads(h.sql(h.actor(h.A, read)).stdout)
    h.check('Conserva historial', len(updated['items']) == 2)
    restore = publish(updated['revision'], f"p_restore=>'{state['current']}'")
    h.sql(h.actor(h.A, restore, commit=True))
    h.test('Restaurar', current, 'e358a3990a')
    h.test('Revocar', h.actor(h.C, permission+'false)', commit=True), 'f')
    h.test('Revocación inmediata', h.actor(h.A, create), error='42501')
    h.sql(h.actor(h.C, permission+'true)', commit=True))
    h.sql(f"update public.profiles set active=false where id='{h.A}'; update public.profiles set active=true where id='{h.A}';")
    h.test('No recupera permiso al reactivarse', h.actor(h.A, read), error='42501')


if __name__ == '__main__':
    try:
        main()
    finally:
        h.run('docker', 'rm', '-f', h.NAME, check=False)
