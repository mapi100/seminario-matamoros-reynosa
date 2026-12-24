(function () {
    "use strict";
    const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
    let generation=0,controller,dialog,context,host,source,busy=false,watched;
    const unsaved=window.PortalUnsavedGrades;
    const el=(tag,text,cls)=>{const n=document.createElement(tag);if(text!==undefined)n.textContent=text;if(cls)n.className=cls;return n;};
    const button=(text,run,cls='back-link')=>{const b=el('button',text,cls);b.type='button';b.addEventListener('click',run);return b;};
    function close(){if(dialog){dialog.close();dialog.remove();dialog=undefined;}}
    function clear(){unsaved.release(watched);watched=undefined;generation++;controller?.abort();controller=undefined;close();host?.classList.remove("school-finals");context=host=source=undefined;busy=false;}
    function message(text,error=false){if(!host)return;const n=host.querySelector('.school-final-status');if(n){n.textContent=text;n.className='school-final-status control-message'+(error?' error':'');}}
    function errorText(e){return ['22023','PT409'].includes(e?.code)?window.PortalTerms.seminarian(e.message):['PGRST202','42883','42P01'].includes(e?.code)?'Falta instalar la actualización de Control Escolar en Supabase.':'No se confirmó la respuesta. Actualiza para comprobar las notas antes de volver a publicar.';}
    async function rpc(name,args){controller=new AbortController();const r=await window.PortalAuth.getClient().rpc(name,args).retry(false).abortSignal(controller.signal);if(r.error)throw {...r.error,status:r.status};return r.data;}
    function valid(data){return data?.course?.id===context.courseId&&/^[a-f0-9]{32}$/.test(data.token)&&Array.isArray(data.students)&&data.students.length<=500&&data.students.every(s=>uuid.test(s.enrollment_id)&&typeof s.name==='string'&&[s.published_score,s.draft_score].every(x=>x===null||typeof x==='number'&&Number.isFinite(x)&&x>=0&&x<=100));}
    async function reload(notice=''){
        if(!host||!context)return;unsaved.release(watched);watched=undefined;const operation=++generation;controller?.abort();close();source=undefined;host.replaceChildren(el('p','Cargando seminaristas y finales…','school-final-status control-message'));
        try{const data=await rpc('portal_school_finals_read',{p_course:context.courseId});if(operation!==generation)return;if(!valid(data))throw new Error('Respuesta inválida');source=data;draw();message(notice);}
        catch(e){if(operation!==generation||context?.onUnauthorized(e))return;message(errorText(e),true);host.append(button('Actualizar',()=>void reload()));}
    }
    function normalizeFinal(input) {
        const value = input.value;
        if (/^(?:[1-9][0-9]|100)$/.test(value) && Number(value) > 10) {
            input.value = window.PortalGradeScale.format(Number(value));
        } else if (/^(?:[0-9]|10)$/.test(value)) {
            input.value = Number(value).toFixed(1);
        }
    }

    function draw() {
        const heading = el('div', undefined, 'school-final-heading');
        const title = el('div');
        title.append(el('h2', 'Capturar finales'), el('p', source.students.length + ' seminaristas · ' + source.course.period_name));
        heading.append(title, button('Actualizar notas', () => unsaved.leave(() => void reload(), 'actualizar')));
        const status = el('p', '', 'school-final-status control-message');
        status.setAttribute('role', 'status');
        host.replaceChildren(heading, el('p', 'Escribe la calificación final de cada seminarista, de 0 a 10. Ejemplo: 9.6'), status);
        if (!source.students.length) {
            message('No hay seminaristas activos inscritos en esta clase.');
            return;
        }

        const form = el('form', undefined, 'school-final-form');
        const scroll = el('div', undefined, 'learning-table-scroll school-final-scroll');
        const table = el('table', undefined, 'learning-grades-table');
        const headers = table.createTHead().insertRow();
        for (const label of ['Seminarista', 'Calificación final', 'Ya publicada']) {
            headers.append(el('th', label));
        }
        const body = table.createTBody();
        const inputs = [];
        for (const student of source.students) {
            const row = body.insertRow();
            const name = el('th', student.name);
            name.scope = 'row';
            window.PortalAvatars?.bind(name,student.enrollment_id,'enrollment');
            const cell = el('td');
            const input = el('input');
            input.type = 'number';
            input.min = '0';
            input.max = '100';
            input.step = '0.1';
            input.inputMode = 'decimal';
            input.placeholder = '—';
            input.addEventListener('blur', () => { normalizeFinal(input); mark(); });
            input.addEventListener('input', mark);
            input.setAttribute('aria-label', 'Calificación final de ' + student.name);
            const published = window.PortalGradeScale.format(student.published_score);
            input.value = published;
            cell.append(input);
            if (student.draft_score !== null && student.draft_score !== student.published_score) {
                cell.append(el('small', 'Borrador: ' + window.PortalGradeScale.format(student.draft_score)));
            }
            row.append(name, cell, el('td', published || 'Pendiente'));
            inputs.push({student, input, published});
        }
        // Una casilla vacía conserva la nota publicada; no cuenta como cambio.
        const changed = () => inputs.filter(({input, published}) => input.validity.badInput ||
            input.value !== '' && (published === '' || Number(input.value) !== Number(published)));
        function mark() {
            const pending = new Set(changed());
            for (const item of inputs) item.input.classList.toggle('grade-unsaved', pending.has(item));
        }
        scroll.append(table);
        const submit = el('button', 'Revisar y publicar finales', 'learning-button');
        submit.type = 'submit';
        const actions = el('div', undefined, 'course-final-actions');
        actions.append(el('p', 'Las casillas vacías conservan la calificación actual.'), submit);
        form.append(scroll, actions);
        host.append(form);

        watched = unsaved.open({
            key: 'finales/' + context.courseId, discard: 'sin publicar',
            count: () => changed().length,
            typed: () => changed().map(({student, input}) => [student.enrollment_id, input.value]),
            restore(values) {
                for (const [id, value] of values) {
                    const item = inputs.find(({student}) => student.enrollment_id === id);
                    if (item) item.input.value = value;
                }
                mark();
            },
            title: () => 'Tienes ' + changed().length + (changed().length === 1 ? ' final' : ' finales') + ' sin publicar',
            detail: () => 'Si continúas, se pierde lo que escribiste.'
        });

        form.addEventListener('submit', event => {
            event.preventDefault();
            if (busy || !form.reportValidity()) return;
            const changes = [];
            for (const {student, input} of inputs) {
                normalizeFinal(input);
                if (input.value === '') continue;
                let score;
                try {
                    score = window.PortalGradeScale.toWire(input.value, student.published_score);
                } catch (error) {
                    message(error.message, true);
                    input.focus();
                    return;
                }
                if (score !== student.published_score) {
                    changes.push({enrollment_id: student.enrollment_id, score, name: student.name, before: student.published_score});
                }
            }
            if (changes.length) review(changes);
            else message('No hay calificaciones nuevas o modificadas.');
        });
    }

    function review(changes) {
        close();
        const operation = generation, token = source.token, courseId = context.courseId;
        const d = el('dialog', undefined, 'learning-dialog school-final-dialog');
        dialog = d;
        const title = el('h2', 'Confirmar finales de ' + source.course.name);
        title.id = 'schoolFinalConfirmTitle';
        d.setAttribute('aria-labelledby', title.id);
        const list = el('ul', undefined, 'school-final-review final-check-list');
        for (const change of changes) {
            const row = el('li');
            row.append(el('strong', change.name), ' ', el('span', window.PortalGradeScale.describe(change.before, change.score)));
            list.append(row);
        }
        const status = el('p', '', 'control-message');
        status.setAttribute('role', 'status');
        let reloadOnClose = false;
        function dismiss() {
            if (busy) return;
            close();
            if (reloadOnClose) { unsaved.keep(); void reload(); }
        }
        const save = button('Publicar ' + changes.length + (changes.length === 1 ? ' final' : ' finales'), () => void publish(), 'learning-button');
        const cancel = button('Volver', dismiss);
        const actions = el('div');
        actions.append(cancel, save);
        d.append(title, el('p', source.course.period_name), list, el('p', 'Estas notas se publicarán en el historial y las boletas.'), status, actions);
        d.addEventListener('cancel', event => { event.preventDefault(); dismiss(); });
        document.body.append(d);
        d.showModal();
        cancel.focus();

        async function publish() {
            if (busy || reloadOnClose || generation !== operation) return;
            busy = true;
            save.disabled = cancel.disabled = true;
            status.textContent = 'Publicando finales…';
            try {
                const data = await rpc('portal_school_finals_save', {
                    p_course: courseId, p_token: token, p_reason: 'Captura directa de calificación final',
                    p_items: changes.map(({enrollment_id, score}) => ({enrollment_id, score}))
                });
                if (generation !== operation || dialog !== d) return;
                if (data?.saved !== true || !valid(data)) throw new Error('Sin confirmación');
                busy = false;
                close();
                unsaved.keep();
                await reload('Calificaciones finales publicadas. Ya están disponibles para sus boletas.');
            } catch (error) {
                if (generation !== operation || context?.onUnauthorized(error)) return;
                status.textContent = errorText(error);
                status.className = 'control-message error';
                reloadOnClose = true;
                cancel.textContent = 'Cerrar y actualizar';
            } finally {
                if (generation === operation && dialog === d) {
                    busy = false;
                    cancel.disabled = false;
                }
            }
        }
    }
    async function render(target,ctx){clear();host=target;host.classList.add("school-finals");context=ctx;await reload();}
    window.PortalSchoolFinals=Object.freeze({clear,render});
})();
