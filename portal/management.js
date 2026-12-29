(function () {
    "use strict";
    const $=id=>document.getElementById(id);
    const section=$("managementSection"),list=$("managementList"),message=$("managementMessage"),dialog=$("managementDialog"),form=$("managementForm"),fields=$("managementFields"),formMessage=$("managementFormMessage"),save=$("managementSave");
    const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
    const labels={student:"Seminarista",professor:"Profesor",control_escolar:"Control Escolar"};
    const config={people:["Personas","","Invitar persona"],classes:["Clases","Una clase reúne una materia y un periodo académico.","Abrir clase"],enrollments:["Inscripciones","","Inscribir seminarista"],assignments:["Profesores asignados","","Asignar profesor"],events:["Actividad","Consulta tus avisos y el historial de cambios administrativos.",""]};
    const actions={student_number_saved:"Matrícula actualizada",student_file_uploaded:"Archivo del expediente agregado",student_file_removed:"Archivo del expediente retirado",formation_removed:"Etapa y semestre retirados del periodo",class_group_saved:"Curso de la clase actualizado",formation_saved:"Etapa y semestre actualizados",student_record_saved:"Expediente personal actualizado",student_record_reviewed:"Expediente personal revisado",class_create:"Clase abierta",class_state:"Estado de clase actualizado",enroll:"Seminarista inscrito",assign:"Profesor asignado",enrollment_state:"Inscripción actualizada",assignment_state:"Asignación actualizada",person_update:"Persona actualizada",person_invited:"Invitación enviada",subject_update:"Materia editada",period_update:"Periodo editado",period_state:"Estado del periodo actualizado",subject_created:"Materia creada",period_created:"Periodo creado",kardex_issue:"Kardex emitido",kardex_prior_save:"Trayectoria del kárdex actualizada",kardex_subjects_save:"Frecuencias del kárdex actualizadas",kardex_student_save:"Expediente actualizado",kardex_academic_save:"Materias de kardex clasificadas",kardex_program_save:"Programa de kardex actualizado",kardex_curriculum_save:"Plan de estudios actualizado",kardex_institution_save:"Datos de plantel actualizados",class_delete:"Clase eliminada",subject_delete:"Materia eliminada",period_delete:"Periodo eliminado"};
    let active=false,resource,version=0,controller,recheck,offset=0,busy=false,modalVersion=0,modalController,modalAction,modalBusy=false,uncertain=false,onSaved,returnFocus,requestId;
    const filters=$("peopleRoleFilters"),filterButtons=[...filters.querySelectorAll("[data-person-role]")];
    let personRole="",submittedSearch="";
    function selectRole(role) {
        personRole=role;
        for(const button of filterButtons)button.setAttribute("aria-pressed",String(button.dataset.personRole===role));
    }
    const dateFormat=new Intl.DateTimeFormat("es-MX",{dateStyle:"medium",timeStyle:"short"});
    function text(value,max=200){return typeof value==="string"&&value.trim()&&value.length<=max;}
    function element(tag,content,className){const node=document.createElement(tag);if(content!==undefined)node.textContent=content;if(className)node.className=className;return node;}
    function note(value,type="",target=message){target.textContent=value;target.className="control-message"+(type?" "+type:"");}
    function api(){return window.PortalAuth.getClient();}
    function cancelModal(){modalVersion++;modalController?.abort();modalController=undefined;modalBusy=false;uncertain=false;fields.replaceChildren();note("","",formMessage);save.disabled=false;form.setAttribute("aria-busy","false");for(const id of ["managementCancel","managementCancelBottom"])$(id).disabled=false;if(dialog.open)dialog.close();if(returnFocus?.isConnected)returnFocus.focus();returnFocus=undefined;}
    function leave(){window.PortalActivityNotices?.leave();filters.hidden=true;selectRole("");submittedSearch="";version++;controller?.abort();busy=false;resource=undefined;offset=0;list.replaceChildren();note("");section.hidden=true;cancelModal();}
    function clear(){active=false;recheck=undefined;leave();$("managementSearch").value="";}
    function forbidden(error){if(error?.code!=="42501"&&![401,403].includes(error?.status))return false;const verify=recheck;clear();if(verify)void verify();return true;}
    function validRow(row,kind){if(!row||!uuid.test(row.id))return false;if(kind==="people")return text(row.full_name,160)&&Object.hasOwn(labels,row.role)&&typeof row.active==="boolean"&&Number.isInteger(row.management_revision)&&row.management_revision>=0&&(row.email===null||text(row.email,320));if(kind==="classes")return uuid.test(row.subject_id)&&uuid.test(row.period_id)&&text(row.code,40)&&text(row.subject_name,160)&&text(row.period_name,120)&&typeof row.active==="boolean"&&Number.isSafeInteger(row.students)&&row.students>=0&&Number.isSafeInteger(row.professors)&&row.professors>=0;if(kind==="events")return text(row.action,80)&&text(row.actor_name,160)&&text(row.created_at,80)&&Number.isFinite(Date.parse(row.created_at));return uuid.test(row.person_id)&&uuid.test(row.class_id)&&text(row.full_name,160)&&text(row.subject_name,160)&&text(row.period_name,120)&&typeof row.active==="boolean";}
    function button(label,handler,accessibleName){
        const node=element("button",label,"back-link");
        node.type="button";
        if(accessibleName)node.setAttribute("aria-label",accessibleName);
        node.addEventListener("click",handler);
        return node;
    }
    function item(row,kind){
        const node=element("li",undefined,"management-row"),info=element("div"),buttons=element("div",undefined,"row-actions");
        if(kind==="people"){info.append(element("h3",row.full_name),element("p",labels[row.role]+" · "+(row.email||"Sin correo")));buttons.append(button("Editar",()=>openModal("person_update",row),"Editar persona"));
            if(row.role==="student" && row.active && window.PortalBulletins) buttons.append(button("Permisos del boletín",()=>window.PortalBulletins.permissions(row)));
            if(row.role==="student")buttons.append(button("Expediente",()=>window.PortalPersonalRecord?.requestStudent(row.id),"Expediente personal"),button("Ver kardex",()=>window.PortalKardex?.requestStudent(row.id)));}
        else if(kind==="classes"){const courseLabel=element("p");window.PortalCourseGroups?.bind(courseLabel,row.code,row.period_name);info.append(courseLabel,element("h3",row.subject_name),element("p",row.period_name),element("p",row.students+" seminaristas · "+row.professors+" profesores"));buttons.append(button("Curso / semestre",()=>window.PortalCourseGroups?.edit(row.id,()=>void load())));if(row.active){buttons.append(button("Entrar al curso",()=>{location.hash="curso/"+row.id+"/inicio";}),button("Inscribir",()=>openModal("enroll",row)),button("Asignar profesor",()=>openModal("assign",row)));}buttons.append(button(row.active?"Desactivar clase":"Reactivar clase",()=>openModal("class_state",row)),button("Eliminar clase",()=>window.PortalDeletion?.open("class",row.id,()=>void load())));}
        else if(kind==="events"){info.append(element("h3",actions[row.action]||"Cambio de administración"),element("p",row.actor_name+" · "+dateFormat.format(new Date(row.created_at))));}
        else{info.append(element("h3",row.full_name),element("p",row.subject_name+" · "+row.period_name));if(kind==="enrollments")info.append(element("p",typeof row.published_score==="number"&&Number.isFinite(row.published_score)&&row.published_score>=0&&row.published_score<=100?"Final publicada: "+window.PortalGradeScale.format(row.published_score)+" / 10":"Final pendiente"));buttons.append(button(row.active?"Dar de baja":"Reactivar",()=>openModal(kind==="enrollments"?"enrollment_state":"assignment_state",row)));}
        if(kind!=="events")info.append(element("span",row.active?"Activo":"Inactivo","status-pill"+(row.active?"":" inactive")));
        if(kind==="people") {
            window.PortalAvatars?.bind(info.firstElementChild,row.id,"person",true);
            window.PortalLastSeen?.person(info,info.querySelector("p"),row.id);
            window.PortalPasswords?.addReset(buttons,row);
        }
        if(kind==="enrollments") window.PortalAvatars?.bind(info.firstElementChild,row.person_id);
        node.append(info,buttons);return node;
    }
    async function read(kind,search="",from=0,limit=30,signal,role="") {
        const page={p_search:search,p_offset:from,p_limit:limit};
        let response;
        if(kind==="classes"||kind==="active_classes"){
            response=await api().rpc("portal_course_classes_read",{...page,p_active_only:kind==="active_classes"}).abortSignal(signal);
            if(["PGRST202","42883"].includes(response.error?.code))
                response=await api().rpc("portal_admin_read",{...page,p_resource:kind}).abortSignal(signal);
        }else if(kind==="people"&&role){
            response=await api().rpc("portal_people_by_role",{...page,p_role:role}).abortSignal(signal);
        }else{
            response=await api().rpc("portal_admin_read",{...page,p_resource:kind}).abortSignal(signal);
        }
        if(response.error)throw {...response.error,status:response.status};
        const data=response.data;
        if(!data||!Array.isArray(data.items)||data.items.length>limit||typeof data.has_more!=="boolean")throw new Error("Respuesta inválida");
        return data;
    }
    async function assignments(search,signal){const rows=[],ids=new Set();let more=true;while(more){if(rows.length>=10000)throw new Error("Lista demasiado grande");const page=await read("assignments",search,rows.length,100,signal);if(page.has_more&&!page.items.length||!page.items.every(row=>validRow(row,"assignments")&&!ids.has(row.id)))throw new Error("Página inválida");for(const row of page.items){if(ids.has(row.id))throw new Error("Asignación repetida");ids.add(row.id);rows.push(row);}more=page.has_more;}return rows;}
    function professorGroups(rows){
        const groups=new Map();for(const row of rows){if(!groups.has(row.person_id))groups.set(row.person_id,{name:row.full_name,rows:[]});groups.get(row.person_id).rows.push(row);}
        const nodes=[];for(const [id,group] of [...groups].sort((a,b)=>a[1].name.localeCompare(b[1].name,"es")||a[0].localeCompare(b[0]))){
            const li=element("li",undefined,"management-professor"),details=element("details"),summary=element("summary"),name=element("h3",group.name),count=element("span",group.rows.length+(group.rows.length===1?" clase":" clases"));window.PortalAvatars?.bind(name,id);summary.append(name,count);details.append(summary);
            const body=element("div",undefined,"management-professor-body");body.append(button("Asignar otra clase",()=>openModal("assign",{person_id:id,full_name:group.name})));
            const periods=new Map();for(const row of group.rows){if(!periods.has(row.period_name))periods.set(row.period_name,[]);periods.get(row.period_name).push(row);}
            for(const [period,classes] of periods){const section=element("section"),list=element("ul");section.append(element("h4",period));for(const row of classes){const item=element("li",undefined,"management-professor-class"),info=element("div");info.append(element("strong",row.subject_name),element("span",row.active?"Activa":"Inactiva","status-pill"+(row.active?"":" inactive")));const actions=element("div",undefined,"row-actions");actions.append(button(row.active?"Dar de baja":"Reactivar",()=>openModal("assignment_state",row)));if(row.active){const enter=element("a","Entrar al curso","back-link");enter.href="#curso/"+row.class_id+"/inicio";actions.append(enter);}item.append(info,actions);list.append(item);}section.append(list);body.append(section);}details.append(body);li.append(details);nodes.push(li);
        }return {nodes,count:groups.size};
    }
    async function load(reset=true) {
        if(!active||!resource)return;
        const kind=resource,role=personRole,operation=++version;
        controller?.abort();controller=new AbortController();
        busy=true;section.setAttribute("aria-busy","true");$("managementMore").disabled=true;
        if(reset){offset=0;list.replaceChildren();submittedSearch=$("managementSearch").value.trim();}
        const search=submittedSearch;
        note("Consultando…");
        try{
            if(kind==="assignments"){
                const rows=await assignments(search,controller.signal);
                if(!active||operation!==version||resource!==kind)return;
                const grouped=professorGroups(rows);
                list.replaceChildren(...grouped.nodes);offset=rows.length;$("managementMore").hidden=true;
                note(rows.length?grouped.count+(grouped.count===1?" profesor":" profesores")+" · "+rows.length+(rows.length===1?" asignación":" asignaciones")+
                    (search?(rows.length===1?" que coincide con la búsqueda.":" que coinciden con la búsqueda."):""):
                    "No hay profesores asignados que coincidan. Usa Asignar profesor para agregar una clase.");
                return;
            }
            const data=await read(kind,search,offset,30,controller.signal,role);
            if(!active||operation!==version||resource!==kind)return;
            if(!data.items.every(row=>validRow(row,kind)&&(!role||row.role===role)))throw new Error("Registro inválido");
            list.append(...data.items.map(row=>item(row,kind)));
            offset+=data.items.length;$("managementMore").hidden=!data.has_more;
            if(kind==="people"){
                note(offset?offset+(offset===1?" persona":" personas"):"No hay personas que coincidan con este filtro y búsqueda.");
            }else if(kind==="enrollments" && offset){
                note(offset+(offset===1?" inscripción":" inscripciones"));
            }else if(kind==="events"&&!offset){
                note("El historial aparecerá cuando Control Escolar realice cambios.");
            }else{
                note(offset?offset+(offset===1?" registro mostrado.":" registros mostrados."):"No hay registros que coincidan. Puedes crear uno con el botón de arriba.");
            }
        }catch(error){
            if(!active||operation!==version||forbidden(error))return;
            list.replaceChildren();offset=0;$("managementMore").hidden=true;
            const missing=["PGRST202","42883"].includes(error?.code);
            note(missing?(kind==="people"&&role?"Instala la actualización de filtros de Personas en Supabase.":
                "La administración todavía no está habilitada. Contacta al responsable del portal."):
                "No se pudo consultar la lista. Pulsa Actualizar para reintentar.","error");
        }finally{
            if(operation===version){busy=false;section.setAttribute("aria-busy","false");$("managementMore").disabled=false;}
        }
    }
    function openResource(kind) {
        if(!active||!Object.hasOwn(config,kind)||resource===kind)return;
        leave();resource=kind;section.hidden=false;
        const people=kind==="people",events=kind==="events";
        $("managementTitle").textContent=config[kind][0];
        $("managementDescription").textContent=config[kind][1];
        $("managementCreate").textContent=config[kind][2];
        $("managementCreate").hidden=events;
        $("managementCreate").disabled=people&&window.PORTAL_SUPABASE_CONFIG?.features?.invitations===false;
        if($("managementCreate").disabled)$("managementDescription").textContent="Envío de invitaciones pendiente de activación. Puedes administrar las cuentas existentes.";
        filters.hidden=!people;
        $("managementSearchForm").hidden=events;
        $("managementSearchForm").querySelector("label").textContent=({
            people:"Buscar personas", assignments:"Buscar profesor", enrollments:"Buscar inscripción"
        })[kind] || "Buscar en esta sección";
        $("managementSearch").placeholder=people?"Nombre o correo":"Nombre, materia o periodo";
        $("managementSearch").value="";
        if(events)window.PortalActivityNotices?.open();
        void load();
    }
    function field(name,label,type="text",value="",options){
        const id="admin-"+name;const labelNode=element("label",label);labelNode.htmlFor=id;
        const input=document.createElement(options?"select":"input");input.id=id;input.name=name;input.required=true;if(options){for(const [key,labelText] of options)input.append(new Option(labelText,key));}else{input.type=type;input.autocomplete="off";if(type==="text")input.maxLength=160;}
        input.value=String(value);fields.append(labelNode,input);return input;
    }
    function hidden(name,value){const input=document.createElement("input");input.type="hidden";input.name=name;input.value=String(value);fields.append(input);}
    function help(content){fields.append(element("p",content,"dialog-help"));}
    function lookup(name,label,kind,selected){
        if(kind==="active_classes"&&window.PortalCourseOrganizer){const operation=modalVersion;return window.PortalCourseOrganizer.mountPicker(fields,{name,selected,signal:modalController.signal,isAlive:()=>active&&operation===modalVersion,onDenied:forbidden});}

        const group=element("div",undefined,"lookup-group"),labelNode=element("label",label);const search=document.createElement("input");search.type="search";search.placeholder="Buscar por nombre";search.maxLength=160;search.autocomplete="off";search.setAttribute("aria-label","Buscar: "+label);const select=document.createElement("select");select.name=name;select.id="admin-"+name;select.required=true;labelNode.htmlFor=select.id;const status=element("p","","lookup-status");group.append(labelNode,search,select,status);fields.append(group);
        const dialogOperation=modalVersion;let sequence=0,timer;
        async function refresh(){const operation=++sequence;select.disabled=true;status.textContent="Buscando…";
            try{let data;if(kind==="subjects"||kind==="periods"){let query=api().from(kind==="subjects"?"subjects":"academic_periods").select(kind==="subjects"?"id, code, name, created_at":"id, name, starts_on, ends_on, created_at").order(kind==="subjects"?"code":"starts_on",{ascending:kind==="subjects"}).order("id",{ascending:true});if(search.value.trim())query=query.ilike("name","%"+search.value.trim()+"%");const response=await query.range(0,49).abortSignal(modalController.signal);if(response.error)throw {...response.error,status:response.status};if(!Array.isArray(response.data)||response.data.length>50)throw new Error("Lista inválida");data={items:response.data,has_more:response.data.length===50};}
                else data=await read(kind,search.value.trim(),0,50,modalController.signal);
                if(!active||dialogOperation!==modalVersion||operation!==sequence)return;
                if(!data.items.every(row=>uuid.test(row?.id)&&text(row.name||row.full_name||row.subject_name,160)))throw new Error("Lista inválida");
                select.replaceChildren(new Option("Selecciona una opción",""));for(const row of data.items){const labelText=kind==="subjects"?row.name:kind==="periods"?row.name:kind==="active_classes"?(window.PortalCourseGroups?.get(row.id)?.group_code||"Curso por asignar")+" · "+row.subject_name+" · "+row.period_name:row.full_name+(kind==="professors"?" ("+(labels[row.role]||"Profesor")+")":"")+(row.email?" · "+row.email:"");select.append(new Option(labelText,row.id));}
                if(selected&&!search.value){if(![...select.options].some(option=>option.value===selected.id))select.append(new Option(selected.label,selected.id));select.value=selected.id;}
                status.textContent=data.has_more?"Hay más resultados. Escribe un nombre más específico.":data.items.length?"Selecciona un resultado.":"No hay resultados. Revisa la búsqueda o registra primero los datos.";select.disabled=false;
            }catch(error){if(!active||dialogOperation!==modalVersion||operation!==sequence||forbidden(error))return;select.replaceChildren(new Option("No fue posible cargar la lista",""));status.textContent="Cierra el formulario y vuelve a intentarlo.";}}
        search.addEventListener("input",()=>{clearTimeout(timer);sequence++;select.disabled=true;timer=setTimeout(()=>void refresh(),250);});void refresh();return select;
    }
    function openModal(action,row={},callback){
        if(!active)return;cancelModal();returnFocus=document.activeElement;modalAction=action;onSaved=callback;modalController=new AbortController();requestId=crypto.randomUUID();
        const title={class_create:"Abrir clase",enroll:"Inscribir seminarista",assign:"Asignar profesor",person_update:"Editar persona",invite:"Invitar persona",subject_update:"Editar materia",period_update:"Editar periodo"};
        $("managementDialogTitle").textContent=title[action]||(row.active?"Desactivar registro":"Reactivar registro");save.textContent=action==="invite"?"Enviar invitación":"Guardar";
        if(action==="invite"){field("full_name","Nombre completo");field("email","Correo de acceso","email");field("role","Rol","text","student",Object.entries(labels));help("Usa un correo que la persona ya pueda recibir. La invitación permite crear su contraseña; no crea un buzón de correo. El rol Control Escolar concede administración de todo el portal.");}
        else if(action==="person_update"){hidden("id",row.id);hidden("revision",row.management_revision);field("full_name","Nombre completo","text",row.full_name);field("role","Rol","text",row.role,Object.entries(labels));field("active","Acceso","text",row.active,[["true","Activo"],["false","Inactivo"]]);help("Profesor y Control Escolar pueden impartir clases. Puedes cambiar entre ambos roles conservando sus asignaciones. Dar de baja mantiene el historial y bloquea el acceso.");}
        else if(action==="class_create"){lookup("subject_id","Materia","subjects");lookup("period_id","Periodo académico","periods",row.period_id?{id:row.period_id,label:row.period_name}:undefined);help("Después podrás asignar profesores e inscribir seminaristas. Se abre una clase por materia y periodo.");}
        else if(action==="enroll"||action==="assign"){if(row.fixed_class){hidden("class_id",row.id);const summary=element("div",undefined,"class-selection-summary");summary.append(element("strong","Clase seleccionada"),element("p",row.subject_name),element("p",(row.group_code?row.group_code+" · ":"")+row.period_name));fields.append(summary);}else lookup("class_id","Clase","active_classes",row.id?{id:row.id,label:row.subject_name+" · "+row.period_name}:undefined);lookup("person_id",action==="enroll"?"Seminarista":"Profesor",action==="enroll"?"students":"professors",action==="assign"&&row.person_id?{id:row.person_id,label:row.full_name}:undefined);if(action==="assign")help("También puedes seleccionar personal de Control Escolar: conservará su administración y podrá impartir esta clase.");}
        else if(action==="subject_update"){hidden("id",row.id);hidden("code",row.code);field("name","Nombre de la materia","text",row.name);}
        else if(action==="period_update"){hidden("id",row.id);field("name","Nombre del periodo","text",row.name).maxLength=120;field("starts_on","Fecha de inicio","date",row.starts_on);field("ends_on","Fecha de fin","date",row.ends_on);}
        else{hidden("id",row.id);hidden("active",!row.active);help((row.full_name||row.subject_name||"Este registro")+" cambiará a "+(row.active?"inactivo":"activo")+". Se conservarán las inscripciones y calificaciones existentes.");save.textContent=row.active?"Desactivar":"Reactivar";}
        dialog.showModal();fields.querySelector("input:not([type=hidden]),select")?.focus();
    }
    async function submit(){
        if(!active||modalBusy||uncertain||!dialog.open||!form.reportValidity())return;
        if([...fields.querySelectorAll("select[name]")].some(select=>select.disabled||!select.value)){note("Espera a que carguen las listas y selecciona una opción.","error",formMessage);return;}
        const data=Object.fromEntries(new FormData(form));for(const key of Object.keys(data))data[key]=data[key].trim();if(Object.hasOwn(data,"active"))data.active=data.active==="true";if(Object.hasOwn(data,"revision"))data.revision=Number(data.revision);
        if(Object.values(data).some(value=>typeof value==="string"&&(!value.trim()||/[\u0000-\u001f\u007f]/u.test(value)))){note("Revisa los campos; no pueden estar vacíos ni incluir saltos de línea.","error",formMessage);return;}
        if(modalAction==="period_update"&&data.ends_on<data.starts_on){note("La fecha de fin debe ser igual o posterior al inicio.","error",formMessage);return;}
        const operation=modalVersion,action=modalAction,callback=onSaved;modalBusy=true;save.disabled=true;form.setAttribute("aria-busy","true");for(const id of ["managementCancel","managementCancelBottom"])$(id).disabled=true;note("Guardando…","",formMessage);
        try{
            if(action==="invite"){const result=await api().functions.invoke("invite-person",{body:{email:data.email,full_name:data.full_name,role:data.role,request_id:requestId}});if(result.error)throw {code:"INVITE_ERROR",message:"No se pudo confirmar el envío. Comprueba la lista de personas antes de intentarlo otra vez."};if(result.data?.sent!==true)throw new Error("Envío no confirmado");}
            else{const response=await api().rpc("portal_admin_write",{p_action:action,p_data:data}).retry(false).abortSignal(modalController.signal);if(response.error)throw {...response.error,status:response.status};if(response.data?.saved!==true||!uuid.test(response.data.id))throw new Error("Operación no confirmada");}
            if(!active||operation!==modalVersion)return;cancelModal();if(callback)callback(data);if(resource)await load();if(["subject_update","period_update","class_create"].includes(action))window.dispatchEvent(new Event("portal-catalog-changed"));if(active){if(resource==="assignments"){if(!message.classList.contains("error"))note(message.textContent+" Cambios guardados.","success");}else note(action==="invite"?"Invitación enviada. La persona recibirá un enlace para crear su contraseña.":"Cambios guardados.","success");}
        }catch(error){if(!active||operation!==modalVersion||forbidden(error))return;if(["22023","PT409","23505"].includes(error?.code)){note(error.code==="22023"?(text(error.message,220)?window.PortalTerms.seminarian(error.message):"Revisa los datos del formulario."):"El registro ya existe o cambió. Actualiza la lista antes de continuar.","error",formMessage);}else{uncertain=true;note(action==="invite"?"No se pudo confirmar la invitación. Revisa la lista y contacta al responsable si el envío aún no está habilitado.":"No se pudo confirmar el cambio. Cierra y actualiza la lista antes de repetirlo.","error",formMessage);}}
        finally{if(operation===modalVersion){modalBusy=false;form.setAttribute("aria-busy","false");save.disabled=uncertain;for(const id of ["managementCancel","managementCancelBottom"])$(id).disabled=false;}}
    }
    form.addEventListener("submit",event=>{event.preventDefault();void submit();});dialog.addEventListener("cancel",event=>{event.preventDefault();if(!modalBusy)cancelModal();});for(const id of ["managementCancel","managementCancelBottom"])$(id).addEventListener("click",()=>{if(!modalBusy)cancelModal();});
    $("managementSearchForm").addEventListener("submit",event=>{event.preventDefault();void load();});$("managementRefresh").addEventListener("click",()=>void load());$("managementMore").addEventListener("click",()=>{if(!busy)void load(false);});$("managementCreate").addEventListener("click",()=>openModal({people:"invite",classes:"class_create",enrollments:"enroll",assignments:"assign"}[resource]));
    for(const button of filterButtons)button.addEventListener("click",()=>{
        const next=button.dataset.personRole;
        if(resource!=="people"||personRole===next)return;
        selectRole(next);
        void load();
    });
    window.PortalManagement=Object.freeze({clear,leave,show(verify){clear();active=true;recheck=verify;},openResource,editCatalog(kind,row,callback){openModal(kind==="subject"?"subject_update":"period_update",row,callback);},createClass(period,callback){if(active&&uuid.test(period?.id)&&text(period.name,120))openModal("class_create",{period_id:period.id,period_name:period.name},callback);},openClassAction(action,row,callback){if(!active||!["enroll","assign","class_state"].includes(action)||!uuid.test(row?.id)||!uuid.test(row.period_id)||!text(row.subject_name,160)||!text(row.period_name,120)||typeof row.active!=="boolean"||action!=="class_state"&&!row.active)return;openModal(action,{...row,fixed_class:true},callback);}});
})();
