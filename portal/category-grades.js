(function () {
    'use strict';
    const codes=['tasks','exams','projects','participation'],labels={tasks:'Tareas',exams:'Exámenes',projects:'Proyectos',participation:'Participación'};
    let state,version=0,dialog,busy=false,controller;
    const unsaved=window.PortalUnsavedGrades;
    const el=(tag,value,cls)=>{const n=document.createElement(tag);if(value!==undefined)n.textContent=value;if(cls)n.className=cls;return n;};
    const button=(label,action,primary=false)=>{const b=el('button',label,'learning-button'+(primary?'':' secondary'));b.type='button';b.addEventListener('click',action);return b;};
    const format=value=>typeof value==='number'?window.PortalGradeScale.format(value):'Pendiente';
    function close(force=false){if(busy&&!force)return;if(dialog){dialog.close();dialog.remove();dialog=undefined;}}
    function clear(){version++;controller?.abort();close(true);if(state?.unsaved)unsaved.release(state.unsaved);state?.target.classList.remove("category-book");state=undefined;busy=false;}
    function note(message,kind=''){if(!state)return;state.status.textContent=message;state.status.className='learning-status category-note'+(kind?' '+kind:'');}
    function errorText(e){if(e?.code==='PT409')return 'Las notas o los porcentajes cambiaron. Cierra y actualiza el libro antes de continuar.';if(['PGRST202','42883','42P01'].includes(e?.code)||e?.message==='Acción inválida')return 'Falta instalar la actualización de captura por categorías en Supabase.';if(e?.code==='22023')return window.PortalTerms.seminarian(e.message);return 'No se confirmó la respuesta. Cierra y actualiza el libro para comprobar el resultado antes de volver a guardar.';}
    async function write(action,data){controller=new AbortController();const timer=setTimeout(()=>controller.abort(),25000);try{const r=await window.PortalAuth.getClient().rpc('portal_gradebook_write',{p_course:state.ctx.courseId,p_action:action,p_data:data}).retry(false).abortSignal(controller.signal);if(r.error)throw {...r.error,status:r.status};if(r.data?.saved!==true)throw Error('Sin confirmación');return r.data;}finally{clearTimeout(timer);}}
    function modal(title){
        close();const d=el('dialog',undefined,'learning-dialog category-dialog'),h=el('h2',title);h.id='categoryDialogTitle';d.setAttribute('aria-labelledby',h.id);d.append(h);document.body.append(d);dialog=d;
        const form=el('form'),fields=el('div'),status=el('p','','learning-status'),actions=el('div',undefined,'category-actions');status.setAttribute('role','status');form.append(fields,status,actions);d.append(form);
        d.addEventListener('cancel',e=>{e.preventDefault();close();});return {d,form,fields,status,actions};
    }
    function number(label,value,grade=true){const i=el('input');i.type='number';i.min='0';i.max=grade?'10':'100';i.step=grade?'0.1':'0.01';i.value=value??'';i.inputMode='decimal';i.setAttribute('aria-label',label);return i;}
    function checkbox(label){const l=el('label',undefined,'category-confirm'),i=el('input');i.type='checkbox';l.append(i,el('span',label));return {label:l,input:i};}
    async function submit(form,action,payload){
        if(busy||form.locked||!form.form.reportValidity())return;const v=version;busy=true;for(const b of form.actions.querySelectorAll('button'))b.disabled=true;form.status.textContent='Guardando…';
        try{await write(action,payload);if(v!==version)return;busy=false;close();await state.ctx.refresh();}
        catch(e){if(v!==version||state?.ctx.onUnauthorized(e))return;form.locked=e?.code!=='22023';form.status.textContent=errorText(e);form.status.className='learning-status error';if(!form.locked)form.actions.querySelector('button').disabled=false;const cancel=form.actions.querySelector('[data-cancel]');if(cancel)cancel.disabled=false;/* Un conflicto o respuesta incierta requiere releer, sin reenvío. */}
        finally{if(v===version)busy=false;}
    }
    function configuration(){
        const {data}=state,existing=data.published,source=existing||data.draft;
        const form=modal('Configurar evaluación por categorías'),weights={},grid=el('div',undefined,'category-weight-grid'),total=el('p','','weighted-total');
        form.fields.append(el('p','Reparte el 100 % entre las categorías que uses. Una categoría en 0 % no se califica ni cuenta. No necesitas crear tareas ni actividades.'));
        if(existing?.entry_mode!=='categories'&&existing)form.fields.append(el('p','Al confirmar se usará una nota por categoría. Las actividades y sus notas se conservarán; las finales y boletas ya emitidas no cambian.','learning-status'));
        for(const [idx,code] of codes.entries()){const label=el('label',labels[code]),n=number('Porcentaje de '+labels[code],source?.categories?.find(c=>c.code===code)?.weight??[30,50,20,0][idx],false);n.required=true;label.append(n);grid.append(label);weights[code]=n;}
        const reasonLabel=el('label','Motivo del cambio (si modificas criterios publicados)'),reason=el('textarea');reason.rows=2;reason.maxLength=1000;reasonLabel.append(reason);
        const confirm=checkbox('He revisado los porcentajes y confirmo esta forma de evaluación.'),save=button('Guardar porcentajes',()=>{},true),cancel=button('Cancelar',()=>close());cancel.dataset.cancel='true';save.type='submit';
        form.fields.append(grid,total,reasonLabel,confirm.label);form.actions.append(save,cancel);
        function sync(){const sum=codes.reduce((a,c)=>a+Math.round(Number(weights[c].value)*100),0)/100;total.textContent='Total: '+sum+' % de 100 %';total.classList.toggle('invalid',sum!==100);save.disabled=Boolean(form.locked)||busy||sum!==100||!confirm.input.checked||codes.some(c=>weights[c].value===''||!weights[c].checkValidity());}
        form.form.addEventListener('input',sync);form.form.addEventListener('change',sync);
        form.form.addEventListener('submit',e=>{e.preventDefault();if(save.disabled||busy)return;const schema={entry_mode:'categories',categories:codes.map(code=>({code,weight:Number(weights[code].value),mode:'equal'})),items:[]};void submit(form,'category_scheme_publish',{schema,revision:data.revision,confirmed:confirm.input.checked,reason:reason.value.trim()});});
        sync();form.d.showModal();weights.tasks.focus();
    }
    function enabled(){return codes.filter(c=>state.data.published?.categories.find(x=>x.code===c)?.weight>0);}
    function marks(row){const out={};for(const c of enabled()){const i=row.inputs[c];if(i.value!==''&&!i.checkValidity())throw Error('Introduce notas de 0 a 10, con un decimal.');out[c]=i.value===''?null:window.PortalGradeScale.toWire(i.value,row.original[c]);}return out;}
    function average(m){if(!enabled().length||enabled().some(c=>m[c]===null))return null;return Math.round(enabled().reduce((n,c)=>n+Math.round(m[c]*100)*Math.round(state.data.published.categories.find(x=>x.code===c).weight*100),0)/10000)/100;}
    const plural=(count,one,many)=>count+' '+(count===1?one:many);
    function changedInputs(){
        if(!state)return [];
        return state.rows.flatMap(row=>enabled().map(code=>({row,code,input:row.inputs[code]}))).filter(({input})=>{
            const before=input.dataset.original;
            return input.validity.badInput||(input.value===''||before===''?input.value!==before:Number(input.value)!==Number(before));
        });
    }
    function unsavedText(){
        const notes=changedInputs().length,extras=state.extras.pending().length;
        return [notes&&plural(notes,'nota','notas'),extras&&plural(extras,'extraordinario','extraordinarios')].filter(Boolean).join(' y ')+' sin guardar';
    }
    function mark(){
        if(!state)return;
        const changed=new Set(changedInputs().map(item=>item.input)),extras=new Set(state.extras.pending().map(([,input])=>input));
        for(const input of state.target.querySelectorAll('.category-table input'))input.classList.toggle('grade-unsaved',changed.has(input)||extras.has(input));
        if(changed.size||extras.size)note(unsavedText(),'pending');
        else if(state.status.classList.contains('pending'))note('');
    }
    // Vuelve a leer el libro y coloca otra vez lo que siga sin guardar.
    async function reread(message='',kind=''){
        const {ctx}=state;unsaved.keep();await ctx.refresh();
        if(!state)return;
        if(message&&!state.unsaved?.count())note(message,kind);
        else if(message)note(message+' '+unsavedText()+'.','pending');
    }
    function editing(){
        const watched={
            key:'calificaciones/'+state.ctx.courseId,offset:state.ctx.offset,discard:'sin guardar',
            count:()=>changedInputs().length+state.extras.pending().length,
            typed:()=>[...changedInputs().map(({row,code,input})=>[row.student.enrollment_id,code,input.value]),...state.extras.pending().map(([id,input])=>[id,'extra',input.value])],
            restore(values){
                for(const [id,code,text] of values){
                    if(code==='extra'){state.extras.restore(id,text);continue;}
                    const input=state.rows.find(row=>row.student.enrollment_id===id)?.inputs[code];
                    if(!input||text!==''&&input.value!==''&&Number(text)===Number(input.value))continue;
                    input.value=text;input.dispatchEvent(new Event('input'));
                }
            },
            title:()=>'Tienes '+unsavedText(),
            detail:()=>state.extras.pending().length?'Los extraordinarios no tienen borrador: al guardarlos llegan a la boleta. Para conservarlos, quédate y pulsa «Guardar extraordinarios».'
                :'Si las guardas, quedan como borrador. Los seminaristas no las ven hasta que las publiques.',
            // Guardar al salir solo crea borradores; un extraordinario nunca se registra de paso.
            save:()=>state.extras.pending().length?undefined:async()=>{
                try{await saveDraft();return true;}
                catch(error){
                    if(state?.ctx.onUnauthorized(error))return false;
                    if(error?.code==='PT409'){await reread(conflict);return false;}
                    throw Error(draftError(error));
                }
            }
        };
        state.unsaved=unsaved.open(watched);
    }
    const conflict='Las notas cambiaron en otro lugar y ya se actualizaron. Revísalas y vuelve a guardar.';
    function draftError(error){
        if(error instanceof RangeError)return error.message;
        if(['22023','PGRST202','42883','42P01'].includes(error?.code))return errorText(error);
        return 'No se confirmó si se guardaron. Tus notas siguen aquí: revisa tu internet e inténtalo de nuevo.';
    }
    async function saveDraft(){
        if(busy)throw new RangeError('Espera a que termine de guardar.');
        const students=[];
        for(const row of state.rows){
            let m;
            try{m=marks(row);}catch(error){throw new RangeError(error.message);}
            if(enabled().some(c=>m[c]!==row.original[c]))students.push({id:row.student.enrollment_id,token:row.student.summary.token,marks:m});
        }
        if(!students.length)return false;
        const current=version,controls=[...state.target.querySelectorAll('.category-table input,button')].filter(control=>!control.disabled);
        busy=true;for(const control of controls)control.disabled=true;
        try{await write('category_marks_save',{publish:false,students});return true;}
        finally{if(current===version){busy=false;for(const control of controls)control.disabled=false;}}
    }
    async function draft(){
        if(busy)return;const current=version;
        try{
            const saving=saveDraft();if(busy)note('Guardando…');
            if(!await saving){if(!state.unsaved.count())note('No hay notas nuevas para guardar.');return;}
            if(current===version)await reread('✓ Borrador guardado. Los seminaristas todavía no ven estas notas.','success');
        }catch(error){
            if(current!==version||state?.ctx.onUnauthorized(error))return;
            if(error?.code==='PT409')await reread(conflict,'error');
            else note(draftError(error),'error');
        }
    }
    // Separa las finales que cambian de las que se quedan. Una final escrita
    // directamente se conserva hasta que el profesor pida cambiarla.
    function classify(){
        const change=[],keep=[],missing=[];
        for(const row of state.rows){
            const m=marks(row),student=row.student,published=student.final_score;
            const last=Object.fromEntries(enabled().map(c=>[c,student.category_grades?.find(x=>x.category===c)?.published_score??null]));
            const item={student,marks:m,average:average(m),published};
            if(item.average===null)(published===null?missing:keep).push(item);
            else if(published===null)change.push(item);
            else if(published===item.average)(enabled().every(c=>m[c]===last[c])?keep:change).push(item);
            else (published===average(last)?change:keep).push(item);
        }
        return {change,keep,missing};
    }
    function review(){
        if(busy)return;let groups;
        try{groups=classify();}catch(e){note(e.message,'error');return;}
        const {change,keep,missing}=groups,form=modal('Publicar finales');form.d.classList.add('final-check');
        const list=el('div',undefined,'final-check-groups'),reasonLabel=el('label','Motivo del cambio (al menos 10 letras)'),reason=el('textarea');
        reason.rows=2;reason.maxLength=1000;reason.placeholder='Ejemplo: corregí el examen';reasonLabel.append(reason);
        const save=button('Publicar',()=>{},true),cancel=button('Volver',dismiss);save.type='submit';
        form.fields.append(list,el('p','Estas notas llegan a la boleta y al historial.','learning-meta'),reasonLabel);form.actions.append(save,cancel);
        form.d.addEventListener('cancel',event=>{event.stopImmediatePropagation();event.preventDefault();dismiss();},true);
        function dismiss(){if(busy)return;const again=form.locked;close();if(again)void reread();}
        const target=item=>item.adjust?window.PortalGradeScale.toWire(item.adjust.value,item.average):item.average;
        function valid(item){
            if(!item.adjust)return true;
            if(!item.adjust.checkValidity())return false;
            try{target(item);return true;}catch{return false;}
        }
        function words(item){
            if(!valid(item))return 'Escribe una nota de 0 a 10';
            const text=window.PortalGradeScale.describe(item.published,target(item));
            return text.startsWith('Se queda')?text+'. Se publican sus notas nuevas':text;
        }
        const needsReason=()=>change.some(item=>valid(item)&&(target(item)!==item.average||item.published!==null&&item.published!==target(item)));
        function sync(){
            reasonLabel.hidden=!needsReason();
            save.textContent='Publicar '+plural(change.length,'final','finales');
            save.disabled=busy||Boolean(form.locked)||!change.length||!change.every(valid)||needsReason()&&reason.value.trim().length<10;
        }
        function rowButton(label,item,action){const b=button(label,action);b.classList.add('compact');b.setAttribute('aria-label',label+' la final de '+item.student.name);return b;}
        function edit(item){
            item.adjust=number('Final de '+item.student.name,format(item.average));item.adjust.required=true;
            draw();item.adjust.focus();item.adjust.select();
        }
        function group(title,items,fill){
            if(!items.length)return;
            const rows=el('ul');
            for(const item of items){const row=el('li');row.append(el('strong',item.student.name));fill(item,row);rows.append(row);}
            list.append(el('h3',title+' ('+items.length+')'),rows);
        }
        function draw(){
            list.replaceChildren();
            group('Van a cambiar',change,(item,row)=>{
                const text=el('span',words(item)),actions=el('span',undefined,'final-check-actions');text.setAttribute('aria-live','polite');
                if(item.adjust){item.adjust.oninput=()=>{text.textContent=words(item);sync();};actions.append(item.adjust);}
                else actions.append(rowButton('Cambiar',item,()=>edit(item)));
                actions.append(rowButton('Quitar',item,()=>{delete item.adjust;change.splice(change.indexOf(item),1);keep.push(item);draw();}));
                row.append(text,actions);
            });
            group('No cambian',keep,(item,row)=>{
                row.append(el('span',item.published===null?'Sigue sin publicar':'Se queda en '+format(item.published)));
                if(item.average===null||item.average===item.published)return;
                const actions=el('span',undefined,'final-check-actions');
                actions.append(rowButton('Cambiar',item,()=>{keep.splice(keep.indexOf(item),1);change.push(item);edit(item);}));row.append(actions);
            });
            group('Les faltan notas',missing,(item,row)=>row.append(el('span','No se publican todavía')));
            if(!change.length)list.prepend(el('p','No hay finales nuevas para publicar.'));
            sync();
        }
        reason.addEventListener('input',sync);
        form.form.addEventListener('submit',async event=>{
            event.preventDefault();sync();if(save.disabled||busy)return;
            const current=version,count=change.length,students=change.map(item=>({
                id:item.student.enrollment_id,token:item.student.summary.token,marks:item.marks,override:target(item)===item.average?null:target(item)
            }));
            const controls=[...form.d.querySelectorAll('button,input,textarea')];
            busy=true;for(const control of controls)control.disabled=true;
            form.status.className='learning-status';form.status.textContent='Publicando…';
            try{
                await write('category_marks_save',{publish:true,confirmed:true,reason:needsReason()?reason.value.trim():'',students});
                if(current!==version)return;busy=false;close();
                await reread('✓ '+(count===1?'Final publicada. Ya está en la boleta.':count+' finales publicadas. Ya están en la boleta.'),'success');
            }catch(error){
                if(current!==version||state?.ctx.onUnauthorized(error))return;
                busy=false;
                // Un conflicto o respuesta incierta requiere releer, sin reenvío.
                form.locked=error?.code!=='22023';
                form.status.className='learning-status error';
                form.status.textContent=error?.code==='22023'?errorText(error):error?.code==='PT409'?'Las notas cambiaron en otro lugar. Actualiza y revisa antes de publicar.':'No se confirmó si se publicaron. Actualiza para comprobarlo.';
                if(form.locked){cancel.textContent='Cerrar y actualizar';cancel.disabled=false;cancel.focus();}
                else{for(const control of controls)control.disabled=false;sync();}
            }
        });
        draw();form.d.showModal();
    }
    function render(target,data,ctx){
        clear();
        const keptOffset=unsaved.keptOffset('calificaciones/'+ctx.courseId);
        if(keptOffset!==undefined&&keptOffset!==ctx.offset){void ctx.refresh(keptOffset);return;}
        target.classList.add("category-book");state={target,data,ctx,rows:[]};const heading=el('div',undefined,'weighted-toolbar');heading.append(el('h2','Calificaciones por categoría'),button('Configurar evaluación',()=>beforeSetup(configuration),true),button('Actualizar libro',()=>unsaved.leave(()=>ctx.refresh(),'actualizar')),button('Exportar seminaristas mostrados',ctx.exportCSV));
        const status=el('p','','learning-status category-note');status.setAttribute('role','status');state.status=status;target.replaceChildren(heading);
        const extras = state.extras = window.PortalExtraordinaryGrades.course(ctx, data.students, mark);
        if(!data.published){
            target.append(el('p','Configura los porcentajes para capturar una nota de Tareas, Exámenes, Proyectos y Participación por seminarista. No se requieren actividades.'));
            if(!extras.hasEligible)return;
        }else{
            target.append(el('p',enabled().map(c=>labels[c]+': '+data.published.categories.find(x=>x.code===c).weight+' %').join(' · ')),el('p','Escribe de 0 a 10. Vacío es pendiente. Los seminaristas no ven estas notas hasta que las publiques.'));
        }
        const scroll=el('div',undefined,'learning-table-scroll category-scroll');scroll.tabIndex=0;scroll.setAttribute('aria-label','Calificaciones por categoría; desplázate para ver las columnas');
        const table=el('table',undefined,'learning-grades-table category-table'),head=el('thead'),hr=el('tr'),body=el('tbody');
        const headings=['Seminarista',...(data.published?[...enabled().map(c=>labels[c]),'Final calculada']:[]),'Final publicada'];
        if(extras.available)headings.push('Extraordinario');
        for(const label of headings){const th=el('th',label);th.scope='col';hr.append(th);}
        head.append(hr);table.append(head,body);scroll.append(table);target.append(scroll);
        for(const student of data.students){
            const tr=el('tr'),name=el('th',student.name);name.scope='row';tr.append(name);
            if(data.published){
                const row={student,inputs:{},original:{}};
                for(const c of enabled()){
                    const td=el('td');
                    const old=student.category_grades?.find(x=>x.category===c);row.original[c]=old?.score??null;
                    const i=number(labels[c]+' de '+student.name,row.original[c]===null?'':window.PortalGradeScale.format(row.original[c]));
                    i.dataset.category=c;i.dataset.enrollment=student.enrollment_id;i.dataset.original=i.value;td.append(i);tr.append(td);row.inputs[c]=i;
                }
                row.calculated=el('td','Pendiente','category-calculated');row.calculated.setAttribute('aria-live','polite');
                tr.append(row.calculated);state.rows.push(row);
                function sync(){try{row.calculated.textContent=format(average(marks(row)));}catch{row.calculated.textContent='Revisa las notas';}mark();}
                for(const i of Object.values(row.inputs))i.addEventListener('input',sync);try{row.calculated.textContent=format(average(marks(row)));}catch{row.calculated.textContent='Revisa las notas';}
            }
            const final=el('td',format(student.final_score));tr.append(final);extras.addCell(tr, final, student);body.append(tr);
        }
        const actions=el('div',undefined,'category-actions');target.append(status,actions);
        if(data.published)actions.append(button('Guardar borrador',draft),button('Publicar finales',review,true));
        if(!data.students.length){actions.querySelectorAll('button').forEach(b=>b.disabled=true);target.append(el('p','No hay seminaristas activos inscritos.'));}
        extras.addActions(scroll, actions);
        const pagination=el('div',undefined,'category-actions');if(ctx.offset)pagination.append(button('Anterior',()=>unsaved.leave(()=>ctx.refresh(ctx.offset-30),'continuar')));pagination.append(el('p','Seminaristas '+(data.students.length?ctx.offset+1:0)+'–'+(ctx.offset+data.students.length)));if(data.has_more)pagination.append(button('Siguiente',()=>unsaved.leave(()=>ctx.refresh(ctx.offset+30),'continuar')));target.append(pagination);
        const advanced=el('details'),summary=el('summary','Más opciones');advanced.append(summary,el('p','Si necesitas evaluar actividades individuales, puedes conservarlas y usar el libro por actividades.'),button('Evaluar mediante actividades',()=>beforeSetup(ctx.configureActivities)));target.append(advanced);
        editing();
    }
    // Cambiar la forma de evaluar vuelve a leer el libro; antes se resuelven las notas escritas.
    function beforeSetup(action){
        if(!state.unsaved?.count()){action();return;}
        const {ctx}=state;unsaved.leave(async()=>{await ctx.refresh();if(state)action();},'continuar');
    }
    function configureExisting(target,data,ctx){clear();const status=el('p','','learning-status');target.prepend(status);state={target,data,ctx,status,rows:[]};configuration();}
    window.PortalCategoryGrades=Object.freeze({clear,render,configureExisting});
})();
