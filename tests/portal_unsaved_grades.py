"""Notas sin guardar y revisión de finales, con SDK real y API simulada.

La API aplica las mismas reglas que PostgreSQL: token por alumno, motivo de
10 caracteres, borradores privados y final intacta si nadie la publica.
"""
import asyncio,copy,hashlib,json,re,shutil
from playwright.async_api import async_playwright,expect
import portal_category_grades as g
import portal_school_workflow as w
l=g.l;h=g.h
WEIGHTS={'tasks':30,'exams':50,'participation':20}
HEADERS={'Access-Control-Allow-Origin':'*','Access-Control-Allow-Headers':'*','Access-Control-Allow-Methods':'POST,OPTIONS','Content-Type':'application/json'}
NAMES=['Ana Prueba López','Bruno Ejemplo Díaz','Carlos Muestra Ruiz','Diego Ficticio Sáenz']
checks=0
def eid(n):return l.ENROLLMENT[:-1]+str(n)
def average(marks):
 return None if any(marks.get(c) is None for c in WEIGHTS) else round(sum(marks[c]*v for c,v in WEIGHTS.items())/100,2)
class Book:
 """Copia mínima de las reglas del servidor."""
 def __init__(self,rows):
  self.rows=[{'id':eid(i+1),'name':NAMES[i],'score':dict(r[0]),'published':dict(r[1]),'final':r[2],'extra':None} for i,r in enumerate(rows)]
  self.writes=[];self.extras=[];self.status=200;self.lost=False;self.reads=0;self.offline=False
 def token(self,r):return hashlib.md5(json.dumps([r['score'],r['published'],r['final']],sort_keys=True).encode()).hexdigest()
 def extra_token(self,r):return hashlib.md5(json.dumps([r['final'],r['extra']]).encode()).hexdigest() if r['final'] is not None and r['final']<70 else None
 def row(self,name):return next(r for r in self.rows if r['name'].startswith(name))
 def read(self,base):
  students=[]
  for r in self.rows:
   summary={'configured':True,'entry_mode':'categories','average':average(r['published']),'categories':[],'coverage':0,'ready':False,'reasons':[],'token':self.token(r),'items':[]}
   students.append({'enrollment_id':r['id'],'name':r['name'],'final_score':r['final'],'grades':[],'exemptions':[],'summary':summary,'draft_summary':summary,
    'extra_score':r['extra'],'extra_token':self.extra_token(r),
    'category_grades':[{'category':c,'score':r['score'].get(c),'published_score':r['published'].get(c),'revision':1} for c in WEIGHTS if c in r['score']]})
  return {**base,'students':students}
 def write(self,data):
  if self.status!=200:return self.status,{'code':'XX000','message':'Fallo simulado'}
  rows={r['id']:r for r in self.rows}
  for s in data['students']:
   r=rows[s['id']]
   if s['token']!=self.token(r):return 409,{'code':'PT409','message':'Las notas o los porcentajes cambiaron.'}
   if data['publish']:
    calc=average(s['marks']);new=s['override'] if s.get('override') is not None else calc
    if calc is None:return 400,{'code':'22023','message':'Completa todas las categorías con peso antes de publicar la final'}
    if (new!=calc or r['final'] is not None and r['final']!=new) and len(data['reason'])<10:return 400,{'code':'22023','message':'Explica el ajuste o corrección de la nota final con al menos 10 caracteres.'}
  for s in data['students']:
   r=rows[s['id']];r['score']=dict(s['marks'])
   if data['publish']:r['published']=dict(s['marks']);r['final']=s['override'] if s.get('override') is not None else average(s['marks'])
  return 200,{'saved':True,'id':l.COURSE}
def full(a,b=None,c=None):return dict(zip(WEIGHTS,[a,b if b is not None else a,c if c is not None else a]))
async def book(browser,rows,mobile=False,theme='light'):
 c,p,s,d,state=await g.fixture(browser,configured=True,mobile=mobile,theme=theme)
 b=Book(rows)
 async def api(route):
  req=route.request;name=req.url.rsplit('/',1)[-1]
  if name not in ['portal_gradebook_read','portal_gradebook_write','portal_course_extraordinary_save']:return await route.fallback()
  if req.method=='OPTIONS':return await route.fulfill(status=204,headers=HEADERS)
  if b.offline:return await route.abort()
  args=req.post_data_json
  if name=='portal_gradebook_read':b.reads+=1;return await route.fulfill(status=200,headers=HEADERS,json=b.read(state['book']))
  if name=='portal_course_extraordinary_save':
   b.extras.append(copy.deepcopy(args));out=[]
   for item in args['p_items']:
    r=next(r for r in b.rows if r['id']==item['enrollment_id']);assert item['token']==b.extra_token(r)
    r['extra']=item['score'] and min(item['score'],70);out.append({'enrollment_id':r['id'],'score':r['extra'],'token':b.extra_token(r)})
   return await route.fulfill(status=200,headers=HEADERS,json={'saved':True,'items':out})
  assert args['p_action']=='category_marks_save',args
  b.writes.append(copy.deepcopy(args['p_data']));status,body=b.write(args['p_data'])
  if b.lost:b.lost=False;return await route.abort()
  await route.fulfill(status=status,headers=HEADERS,json=body)
 await c.route(h.API+'/**',api)
 await p.get_by_role('button',name='Actualizar libro',exact=True).click();await expect(p.locator('.category-table tbody tr')).to_have_count(len(rows))
 return c,p,s,d,b
def cell(p,name,label):return p.get_by_role('spinbutton',name=label+' de '+next(n for n in NAMES if n.startswith(name)),exact=True)
def tab(p,name):return p.locator('#learningCourseNav').get_by_role('link',name=name,exact=True)
def leaving(p):return p.locator('.unsaved-dialog')
async def visibility(p,value):
 await p.evaluate("v=>{Object.defineProperty(document,'visibilityState',{configurable:true,get:()=>v});document.dispatchEvent(new Event('visibilitychange'))}",value)
async def away(p,action=None):
 await visibility(p,'hidden');await expect(p.locator('#panelContent')).to_be_hidden();await expect(p.locator('.category-table,.school-final-form')).to_have_count(0)
 if action:await action()
 await visibility(p,'visible');await expect(p.locator('#panelContent')).to_be_visible()
async def done(c,s,d,label):
 global checks
 assert not s['errors'],s['errors'];assert not s['route_errors'],s['route_errors'];assert not d['errors'],d['errors'];checks+=1;print('PASS '+label,flush=True);await c.close()
EMPTY=({},{},None)

async def leaving_the_course(b):
 for mobile,theme in [(False,'light'),(True,'dark')]:
  c,p,s,d,k=await book(b,[EMPTY,EMPTY],mobile,theme);before=copy.deepcopy(k.rows)
  await cell(p,'Ana','Tareas').fill('8');await cell(p,'Ana','Exámenes').fill('9');await cell(p,'Bruno','Tareas').fill('0')
  await expect(p.locator('.category-note')).to_have_text('3 notas sin guardar');await expect(p.locator('.grade-unsaved')).to_have_count(3)
  await tab(p,'Tareas').click();await expect(leaving(p)).to_contain_text('Tienes 3 notas sin guardar');assert p.url.endswith('/calificaciones')
  await p.screenshot(path=str(h.ARTIFACTS/f'sin-guardar-{theme}.png'))
  await p.keyboard.press('Escape');await expect(leaving(p)).to_have_count(0);await expect(cell(p,'Bruno','Tareas')).to_have_value('0')
  # Enlaces, menú y botón Atrás pasan por la misma pregunta.
  await p.evaluate("location.hash='inicio'");await expect(leaving(p)).to_be_visible();await p.get_by_role('button',name='Seguir aquí').click();assert p.url.endswith('/calificaciones')
  for _ in range(6):
   if await leaving(p).count():break
   await p.go_back(wait_until='commit');await p.wait_for_timeout(150)
  await expect(leaving(p)).to_be_visible();await p.get_by_role('button',name='Seguir aquí').click();assert p.url.endswith('/calificaciones')
  await expect(cell(p,'Ana','Exámenes')).to_have_value('9')
  assert not k.writes and k.rows==before
  await tab(p,'Tareas').click();await p.get_by_role('button',name='Guardar y salir').click();await expect(tab(p,'Tareas')).to_have_attribute('aria-current','page')
  assert len(k.writes)==1 and k.writes[0]['publish'] is False and len(k.writes[0]['students'])==2
  assert k.row('Ana')['score']=={'tasks':80,'exams':90,'participation':None} and k.row('Bruno')['score']['tasks']==0
  assert all(r['final'] is None and not r['published'] for r in k.rows)
  await tab(p,'Calificaciones').click();await expect(cell(p,'Ana','Tareas')).to_have_value('8.0');await expect(p.locator('.category-note')).to_have_text('')
  # Reescribir el mismo valor no es un cambio; borrar una nota sí.
  await cell(p,'Ana','Tareas').fill('8');await expect(p.locator('.grade-unsaved')).to_have_count(0);await cell(p,'Ana','Tareas').fill('');await expect(p.locator('.category-note')).to_have_text('1 nota sin guardar')
  await tab(p,'Tareas').click();await p.get_by_role('button',name='Salir sin guardar').click();await expect(tab(p,'Tareas')).to_have_attribute('aria-current','page');assert len(k.writes)==1
  await tab(p,'Calificaciones').click();await expect(cell(p,'Ana','Tareas')).to_have_value('8.0')
  assert await p.evaluate('document.documentElement.scrollWidth<=innerWidth+1')
  await done(c,s,d,f'{theme}: salir pregunta, guarda solo borradores o descarta; sin cambios no pregunta')

async def hidden_tab(b):
 c,p,s,d,k=await book(b,[EMPTY,EMPTY]);await cell(p,'Ana','Tareas').fill('8.5');await cell(p,'Bruno','Exámenes').fill('7')
 for _ in range(2):
  await away(p);await expect(cell(p,'Ana','Tareas')).to_have_value('8.5');await expect(cell(p,'Bruno','Exámenes')).to_have_value('7');await expect(p.locator('.category-note')).to_have_text('2 notas sin guardar')
 # Lo que otra persona guardó mientras tanto se lee de nuevo; solo vuelve lo escrito aquí.
 async def other():k.row('Ana')['score']=full(60)
 await away(p,other);await expect(cell(p,'Ana','Tareas')).to_have_value('8.5');await expect(cell(p,'Ana','Exámenes')).to_have_value('6.0')
 assert not k.writes
 assert await p.evaluate("JSON.stringify([{...localStorage},{...sessionStorage}]).includes('8.5')") is False
 await p.get_by_role('button',name='Guardar borrador',exact=True).click();await expect(p.locator('.category-note')).to_contain_text('Borrador guardado')
 assert k.row('Ana')['score']=={'tasks':85,'exams':60,'participation':60}
 # Otra cuenta en el mismo navegador nunca recibe lo escrito por la anterior.
 await cell(p,'Ana','Tareas').fill('3')
 async def account(route):
  user='user' if '/auth/v1/user' in route.request.url else 'profile'
  if route.request.method=='OPTIONS':return await route.fulfill(status=204,headers=HEADERS)
  await route.fulfill(status=200,headers=HEADERS,json={**h.USER,'id':'99999999-9999-4999-8999-999999999999'} if user=='user' else {'full_name':'Otra persona de prueba','role':'professor','active':True})
 pattern=re.compile(r'/(auth/v1/user|rest/v1/profiles)');await c.route(pattern,account)
 await visibility(p,'hidden');await visibility(p,'visible');await expect(p.locator('#profileName')).to_have_text('Otra persona de prueba')
 await expect(cell(p,'Ana','Tareas')).to_have_value('8.5');await expect(p.locator('.grade-unsaved')).to_have_count(0)
 # La API simulada de materias solo conoce a la primera cuenta.
 s['route_errors'][:]=[e for e in s['route_errors'] if '99999999-9999' not in e]
 assert len(k.writes)==1
 await done(c,s,d,'Cambiar de pestaña conserva lo escrito en memoria, sin escribir ni pasar a otra cuenta')

async def other_exits(b):
 c,p,s,d,k=await book(b,[EMPTY]);await cell(p,'Ana','Tareas').fill('8')
 await p.get_by_role('button',name='Configurar evaluación',exact=True).click();await expect(leaving(p)).to_be_visible();await p.get_by_role('button',name='Guardar y continuar').click()
 await expect(p.locator('.category-dialog')).to_contain_text('Configurar evaluación por categorías');await expect(cell(p,'Ana','Tareas')).to_have_value('8.0');await p.keyboard.press('Escape')
 await cell(p,'Ana','Tareas').fill('9');reads=k.reads;await p.get_by_role('button',name='Actualizar libro',exact=True).click();await p.get_by_role('button',name='Actualizar sin guardar').click();await expect(cell(p,'Ana','Tareas')).to_have_value('8.0');assert k.reads==reads+1
 assert await p.evaluate("()=>{const e=new Event('beforeunload',{cancelable:true});window.dispatchEvent(e);return e.defaultPrevented}") is False
 await cell(p,'Ana','Tareas').fill('9');assert await p.evaluate("()=>{const e=new Event('beforeunload',{cancelable:true});window.dispatchEvent(e);return e.defaultPrevented}")
 await cell(p,'Ana','Exámenes').fill('11');await tab(p,'Tareas').click();await p.get_by_role('button',name='Guardar y salir').click();await expect(leaving(p)).to_contain_text('Introduce notas de 0 a 10');assert len(k.writes)==1
 await p.keyboard.press('Escape');await p.locator('#logoutButton').click();await expect(leaving(p)).to_be_visible();await p.get_by_role('button',name='Seguir aquí').click();await expect(cell(p,'Ana','Exámenes')).to_have_value('11')
 await p.locator('#logoutButton').click();await p.get_by_role('button',name='Salir sin guardar').click();await expect(p.locator('#loginForm')).to_be_visible();assert len(k.writes)==1
 await done(c,s,d,'Configurar, actualizar, recargar y cerrar sesión avisan; una nota inválida no se guarda')

async def failures(b):
 c,p,s,d,k=await book(b,[EMPTY]);save=p.get_by_role('button',name='Guardar borrador',exact=True);note=p.locator('.category-note')
 await cell(p,'Ana','Tareas').fill('8');k.offline=True;await save.click();await expect(note).to_contain_text('Tus notas siguen aquí');await expect(cell(p,'Ana','Tareas')).to_have_value('8');await expect(save).to_be_enabled()
 await tab(p,'Tareas').click();await p.get_by_role('button',name='Guardar y salir').click();await expect(leaving(p)).to_contain_text('inténtalo de nuevo');assert p.url.endswith('/calificaciones');await p.keyboard.press('Escape')
 k.offline=False;assert not k.writes;await save.click();await expect(note).to_contain_text('Borrador guardado')
 # El servidor guardó pero la respuesta se perdió: el segundo intento relee, no duplica.
 await cell(p,'Ana','Tareas').fill('7');k.lost=True;await save.click();await expect(note).to_contain_text('Tus notas siguen aquí');assert k.row('Ana')['score']['tasks']==70
 await save.click();await expect(note).to_contain_text('ya se actualizaron');await expect(cell(p,'Ana','Tareas')).to_have_value('7.0');await expect(p.locator('.grade-unsaved')).to_have_count(0)
 # Otra persona cambió otra categoría: su nota se respeta y la mía sigue pendiente.
 await cell(p,'Ana','Tareas').fill('9');k.row('Ana')['score']['exams']=60;await save.click();await expect(note).to_contain_text('1 nota sin guardar');await expect(cell(p,'Ana','Exámenes')).to_have_value('6.0');await expect(cell(p,'Ana','Tareas')).to_have_value('9')
 await save.click();await expect(note).to_contain_text('Borrador guardado');assert k.row('Ana')['score']=={'tasks':90,'exams':60,'participation':None} and k.row('Ana')['final'] is None
 await done(c,s,d,'Sin internet, respuesta perdida o conflicto: nada se pierde ni se escribe dos veces')

async def publishing(b):
 ana=(full(80,90,100),full(80,90,100),95);bruno=(full(70),full(70),70);carlos=(full(90),full(90),90);diego=({},{},88)
 for mobile,theme in [(False,'dark'),(True,'light')]:
  c,p,s,d,k=await book(b,[ana,bruno,carlos,diego],mobile,theme);start=copy.deepcopy(k.rows);dialog=p.locator('.final-check');publish=dialog.locator('button[type=submit]');openit=p.get_by_role('button',name='Publicar finales',exact=True)
  await openit.click();await expect(dialog).to_contain_text('No hay finales nuevas');await expect(dialog).to_contain_text('No cambian (4)');await expect(publish).to_be_disabled();await dialog.get_by_role('button',name='Volver').click();assert not k.writes
  await cell(p,'Bruno','Exámenes').fill('8');await openit.click()
  await expect(dialog.locator('ul').nth(0)).to_contain_text('Sube de 7.0 a 7.5');await expect(dialog.locator('ul').nth(1)).to_contain_text('Se queda en 9.5');await expect(dialog.locator('ul').nth(1)).to_contain_text('Se queda en 8.8');await expect(publish).to_have_text('Publicar 1 final');await expect(publish).to_be_disabled()
  await dialog.locator('textarea').fill('Corregí el examen');await expect(publish).to_be_enabled();await dialog.screenshot(path=str(h.ARTIFACTS/f'publicar-{theme}.png'))
  assert await dialog.evaluate('d=>d.scrollWidth<=d.clientWidth+1')
  # Quitar y volver a poner; cambiar a Ana exige pedirlo.
  await dialog.get_by_role('button',name='Quitar la final de Bruno').click();await expect(publish).to_be_disabled();await expect(dialog).to_contain_text('Se queda en 7.0')
  await dialog.get_by_role('button',name='Cambiar la final de Ana').click();await expect(dialog).to_contain_text('Baja de 9.5 a 8.9');await dialog.get_by_role('button',name='Quitar la final de Ana').click();await expect(dialog).to_contain_text('Se queda en 9.5')
  await dialog.get_by_role('button',name='Volver').click();await openit.click();await dialog.locator('textarea').fill('Corregí el examen');await publish.click()
  await expect(p.locator('.category-note')).to_have_text('✓ Final publicada. Ya está en la boleta.')
  assert len(k.writes)==1 and [x['id'] for x in k.writes[0]['students']]==[k.row('Bruno')['id']] and k.writes[0]['students'][0]['override'] is None
  assert k.row('Bruno')['final']==75 and [r for r in k.rows if r['name']!=NAMES[1]]==[r for r in start if r['name']!=NAMES[1]]
  # Un ajuste a mano se conserva en la siguiente publicación.
  await cell(p,'Carlos','Tareas').fill('8');await openit.click();await dialog.get_by_role('button',name='Cambiar la final de Carlos').click();await p.get_by_role('spinbutton',name='Final de '+NAMES[2],exact=True).fill('9.2');await expect(dialog).to_contain_text('Sube de 9.0 a 9.2');await dialog.locator('textarea').fill('Participó en el retiro');await publish.click();await expect(p.locator('.category-note')).to_contain_text('Final publicada')
  assert k.row('Carlos')['final']==92 and k.writes[1]['students'][0]['override']==92
  await openit.click();await expect(dialog).to_contain_text('No cambian (4)');await dialog.get_by_role('button',name='Volver').click()
  assert k.row('Ana')['final']==95 and k.row('Diego')['final']==88 and len(k.writes)==2
  await done(c,s,d,f'{theme}: publica solo lo que cambia; las finales escritas directamente se conservan')
 # Una final con centésimas históricas no se reescribe por redondeo.
 c,p,s,d,k=await book(b,[(full(88.95),full(88.95),88.95),(full(90),{},None)]);await p.get_by_role('button',name='Publicar finales',exact=True).click();dialog=p.locator('.final-check')
 await expect(dialog.locator('ul').nth(0)).to_contain_text('Primera final: 9.0');await expect(dialog.locator('textarea')).to_be_hidden();await dialog.get_by_role('button',name='Cambiar la final de Bruno').click();await dialog.locator('button[type=submit]').click();await expect(p.locator('.category-note')).to_contain_text('Final publicada')
 assert k.row('Ana')['final']==88.95 and k.row('Bruno')['final']==90 and k.writes[0]['reason']=='' and k.writes[0]['students'][0]['override'] is None
 k.lost=True;await cell(p,'Bruno','Tareas').fill('8');await p.get_by_role('button',name='Publicar finales',exact=True).click();await dialog.locator('textarea').fill('Corrección de tareas');await dialog.locator('button[type=submit]').click()
 await expect(dialog).to_contain_text('No se confirmó');await expect(dialog.locator('button[type=submit]')).to_be_disabled();await p.keyboard.press('Escape');await expect(cell(p,'Bruno','Tareas')).to_have_value('8.0');await expect(p.locator('.grade-unsaved')).to_have_count(0);assert len(k.writes)==2 and k.row('Bruno')['final']==87
 await done(c,s,d,'Primera final sin motivo; centésimas intactas; respuesta perdida se comprueba sin reenviar')

async def extraordinary(b):
 c,p,s,d,k=await book(b,[(full(50),full(50),50),(full(80),{},None)]);extra=p.get_by_role('spinbutton',name='Nota del examen extraordinario de '+NAMES[0])
 await extra.fill('6.5');await cell(p,'Bruno','Tareas').fill('9');await expect(p.locator('.category-note')).to_have_text('1 nota y 1 extraordinario sin guardar')
 await tab(p,'Tareas').click();await expect(leaving(p)).to_contain_text('Guardar extraordinarios');await expect(p.get_by_role('button',name='Guardar y salir')).to_have_count(0);await p.get_by_role('button',name='Seguir aquí').click()
 await p.get_by_role('button',name='Guardar borrador',exact=True).click();await expect(p.locator('.category-note')).to_contain_text('Borrador guardado');await expect(p.locator('.category-note')).to_contain_text('1 extraordinario sin guardar');await expect(extra).to_have_value('6.5');assert not k.extras
 await away(p);await expect(extra).to_have_value('6.5')
 await p.get_by_role('button',name='Publicar finales',exact=True).click();await p.locator('.final-check button[type=submit]').click();await expect(p.locator('.category-note')).to_contain_text('Final publicada');await expect(extra).to_have_value('6.5');assert not k.extras and k.row('Ana')['final']==50
 await p.get_by_role('button',name='Guardar extraordinarios').click();await expect(p.get_by_text('Extraordinarios guardados.')).to_be_visible();await expect(p.locator('.grade-unsaved')).to_have_count(0)
 assert k.extras==[{'p_course':l.COURSE,'p_items':[{'enrollment_id':eid(1),'score':65,'token':k.extras[0]['p_items'][0]['token']}]}] and k.row('Ana')['extra']==65 and k.row('Ana')['final']==50
 await tab(p,'Tareas').click();await expect(tab(p,'Tareas')).to_have_attribute('aria-current','page')
 await done(c,s,d,'Un extraordinario escrito se conserva y solo se registra con su propio botón')

async def direct_finals(b):
 for role,mobile in [('professor',False),('professor',True),('control_escolar',False)]:
  c,p,s,d,board,extra=await w.fixture(b,mobile=mobile,role=role)
  await p.evaluate("location.hash='curso/"+l.COURSE+"/finales'");inputs=p.locator('#learningContent input[type=number]');await expect(inputs).to_have_count(2);old=copy.deepcopy(extra['school']['students'])
  await expect(p.locator('#learningContent')).to_contain_text('de 0 a 10. Ejemplo: 9.6');await expect(p.locator('#learningContent')).not_to_contain_text('96 para')
  assert await p.locator('.school-final-form thead tr').inner_text()=='Seminarista\tCalificación final\tYa publicada'
  await tab(p,'Tareas').click();await expect(leaving(p)).to_have_count(0);await tab(p,'Calificación final').click();await expect(inputs).to_have_count(2)
  await inputs.nth(0).fill('96');await inputs.nth(1).fill('8');await expect(p.locator('.grade-unsaved')).to_have_count(2)
  await tab(p,'Tareas').click();await expect(leaving(p)).to_contain_text('Tienes 2 finales sin publicar');await expect(p.get_by_role('button',name='Guardar y salir')).to_have_count(0);await p.get_by_role('button',name='Seguir aquí').click();await expect(inputs.nth(0)).to_have_value('9.6')
  await away(p);await expect(inputs.nth(0)).to_have_value('9.6');await expect(inputs.nth(1)).to_have_value('8.0');assert not extra['writes'] and extra['school']['students']==old
  await p.get_by_role('button',name='Revisar y publicar finales').click();rows=p.locator('.school-final-review li');await expect(rows.nth(0)).to_contain_text('Primera final: 9.6');await expect(rows.nth(1)).to_contain_text('Baja de 8.5 a 8.0')
  await p.screenshot(path=str(h.ARTIFACTS/f'finales-confirmar-{role}-{mobile}.png'));extra['write_status']=500;await p.get_by_role('button',name='Publicar 2 finales').click();await p.get_by_role('button',name='Cerrar y actualizar').click();await expect(inputs.nth(0)).to_have_value('9.6');assert extra['school']['students']==old
  extra['write_status']=200;await inputs.nth(1).fill('');await p.get_by_role('button',name='Revisar y publicar finales').click();await p.get_by_role('button',name='Publicar 1 final').click();await expect(p.locator('.school-final-status')).to_contain_text('publicadas')
  assert extra['writes'][-1]['p_items']==[{'enrollment_id':l.ENROLLMENT,'score':96}] and extra['school']['students'][1]==old[1]
  await tab(p,'Tareas').click();await expect(tab(p,'Tareas')).to_have_attribute('aria-current','page')
  await tab(p,'Calificación final').click();await inputs.nth(0).fill('5');await tab(p,'Tareas').click();await p.get_by_role('button',name='Salir sin publicar').click();await expect(tab(p,'Tareas')).to_have_attribute('aria-current','page');assert len(extra['writes'])==2
  await done(c,s,d,f'{role} móvil={mobile}: finales directas claras, conservadas y publicadas solo al confirmar')

async def main():
 async with async_playwright() as pw:
  b=await pw.chromium.launch(executable_path=shutil.which('chromium'),headless=True)
  for scenario in [leaving_the_course,hidden_tab,other_exits,failures,publishing,extraordinary,direct_finals]:await scenario(b)
  await b.close()
 print('PASS',checks,'escenarios de notas sin guardar')
if __name__=='__main__':
 h.prepare()
 try:asyncio.run(main())
 finally:h.server.shutdown();h.server.server_close();h.TEMP.cleanup()
