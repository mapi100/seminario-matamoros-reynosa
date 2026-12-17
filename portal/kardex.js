(function () {
    "use strict";
    const $ = id => document.getElementById(id);
    const section = $("kardexSection"), uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
    const examLabels = {ORD:"Ordinaria",EXT:"Extraordinaria",EQ:"Equivalencia",REV:"Revalidación"};
    const repeatLabels = {all:"Todas las calificaciones finales publicadas",latest:"Última calificación publicada de cada materia",best:"Mejor calificación publicada de cada materia"};
    let active=false, opened=false, recheck, generation=0, selection=0, pendingStudent, studentId, programId=null, record, programs=[], offset=0, issuesOffset=0, dialog, dialogToken=0, dialogBusy=false, issuing=false, issueRequest, printTitle, oldTitle;
    let pane, paneRevision=0, individualReady=false;
    const controllers = new Set(), urls = new Set();
    const number = new Intl.NumberFormat("es-MX", {maximumFractionDigits:2});
    const api = () => window.PortalAuth.getClient();
    function node(tag, text, className) { const el=document.createElement(tag); if(text!==undefined&&text!==null)el.textContent=String(text);if(className)el.className=className;return el; }
    function button(text,action,className="back-link") { const el=node("button",text,className);el.type="button";el.addEventListener("click",action);return el; }
    function note(text,type="",target=$("kardexStatus")) { target.textContent=text;target.className="control-message"+(type?" "+type:""); }
    function date(value) { if(!value)return "Sin registrar";const d=new Date(value.length===10?value+"T12:00:00":value);return Number.isFinite(d.getTime())?new Intl.DateTimeFormat("es-MX",{dateStyle:"medium"}).format(d):"Sin registrar"; }
    function grade(value,scale="100",decimals=1) { return value===null||value===undefined?"Pendiente":scale==="10"?(decimals===1?window.PortalGradeScale.format(value):number.format(value/10)):number.format(value); }
    function cleanupPrint() { $("kardexPrintRoot")?.remove();document.body.classList.remove("kardex-printing");if(document.title===printTitle)document.title=oldTitle;printTitle=undefined;oldTitle=undefined; }
    function closeDialog(force=false) { if(dialogBusy&&!force)return;dialogToken++;dialogBusy=false;if(dialog){dialog.close();dialog.remove();dialog=undefined;} }
    function leave() {
        window.PortalGroupFinals?.leave();pane=undefined;paneRevision++;individualReady=false;
        $("groupFinalGrades").hidden=true;$("kardexIndividual").hidden=true;
        window.PortalReportCards?.clear();generation++;selection++;opened=false;issuing=false;issueRequest=undefined;studentId=undefined;programId=null;record=undefined;
        for(const c of controllers)c.abort();controllers.clear();closeDialog(true);cleanupPrint();
        for(const url of urls)URL.revokeObjectURL(url);urls.clear();
        section.hidden=true;$("kardexLookup").hidden=false;$("kardexWorkspace").hidden=true;
        for(const id of ["kardexStudents","kardexPreview","kardexIssues","kardexReasons"])$(id).replaceChildren();
        note("");note("","",$("kardexIssueStatus"));$("kardexSearch").value="";$("kardexStudentName").textContent="";$("kardexStudentMeta").textContent="";programs=[];$("kardexIssue").textContent="Emitir kardex";syncIssue();
    }
    function clear() { active=false;recheck=undefined;pendingStudent=undefined;leave(); }
    function denied(error) { if(error?.code!=="42501"&&![401,403].includes(error?.status))return false;const verify=recheck;clear();if(verify)void verify();return true; }
    function errorText(error) { return ["22023","PT409","23505"].includes(error?.code)&&typeof error.message==="string"&&error.message.length<350?window.PortalTerms.seminarian(error.message):["PGRST202","42883","42P01"].includes(error?.code)?"El apartado Kardex necesita instalarse en Supabase. Contacta al responsable del portal.":"No se pudo confirmar la operación. Comprueba tu conexión y vuelve a consultar."; }
    async function rpc(name,args) {
        const c=new AbortController();controllers.add(c);
        try { const response=await api().rpc(name,args).retry(false).abortSignal(c.signal);if(response.error)throw {...response.error,status:response.status};if(!response.data||typeof response.data!=="object")throw new Error("Respuesta inválida");return response.data; }
        finally { controllers.delete(c); }
    }
    function read(resource,args={}) { return rpc("portal_kardex_read",{p_resource:resource,p_student:args.student??studentId??null,p_program:args.program===undefined?programId:args.program,p_search:args.search||"",p_offset:args.offset||0,p_limit:args.limit||30,p_issue:args.issue||null}); }
    async function list(resource,args={}) { const data=await read(resource,args);if(!Array.isArray(data.items)||data.items.length>(args.limit||30)||typeof data.has_more!=="boolean")throw new Error("Lista inválida");return data; }
    function validRecord(value) {
        return value&&uuid.test(value.student?.id)&&typeof value.student.full_name==="string"&&typeof value.institution?.name==="string"&&Array.isArray(value.rows)&&value.rows.length<=10000&&Array.isArray(value.curriculum)&&Array.isArray(value.final_reasons)&&typeof value.final_ready==="boolean"&&/^[a-f0-9]{32}$/.test(value.token)&&value.stats&&["enrollments","graded","pending","withdrawn","counted","missing_weights","plan_pending","unclassified"].every(k=>Number.isSafeInteger(value.stats[k])&&value.stats[k]>=0)&&(value.stats.average===null||typeof value.stats.average==="number"&&value.stats.average>=0&&value.stats.average<=100)&&value.method&&["100","10"].includes(value.method.display_scale)&&Object.hasOwn(repeatLabels,value.method.repeat_policy)&&value.rows.every(row=>uuid.test(row.enrollment_id)&&typeof row.code==="string"&&typeof row.name==="string"&&typeof row.period_name==="string"&&(row.score===null||typeof row.score==="number"&&row.score>=0&&row.score<=100));
    }
    async function loadPrograms() { const result=[];let from=0;for(let page=0;page<20;page++){const data=await list("programs",{program:null,offset:from,limit:100});if(!data.items.every(p=>uuid.test(p.id)&&typeof p.name==="string"&&typeof p.plan_name==="string"))throw new Error("Programa inválido");result.push(...data.items);from+=data.items.length;if(!data.has_more)return result;}throw new Error("Demasiados programas"); }
    async function search(reset=true) {
        if(!active||!opened)return;const g=generation,op=++selection;$("kardexMore").disabled=true;if(reset){offset=0;$("kardexStudents").replaceChildren();}note("Buscando seminaristas…");
        try { const data=await list("students",{student:null,program:null,search:$("kardexSearch").value.trim(),offset});if(!active||!opened||g!==generation||op!==selection)return;
            for(const person of data.items){if(!uuid.test(person.id)||typeof person.full_name!=="string")throw new Error("Seminarista inválido");const li=node("li"),info=node("div");info.append(node("strong",person.full_name),node("p",(person.student_number||"Matrícula pendiente")+" · "+(person.active?"Activo":"Inactivo · historial disponible")));li.append(info,button("Ver historial",()=>void selectStudent(person.id)));$("kardexStudents").append(li);}
            offset+=data.items.length;$("kardexMore").hidden=!data.has_more;note(offset?offset+" seminaristas mostrados.":"No hay seminaristas que coincidan con la búsqueda.");
        } catch(error){if(active&&g===generation&&op===selection&&!denied(error))note(errorText(error),"error");}
        finally { if(g===generation&&op===selection)$("kardexMore").disabled=false; }
    }
    async function selectStudent(id) {
        if(!active||!opened||!uuid.test(id))return;studentId=id;programId=null;$("kardexProgram").value="";await loadRecord();
    }
    function syncIssue() {
        const locked=issuing||Boolean(issueRequest);
        $("kardexKind").disabled=locked;$("kardexNotes").disabled=locked;
        for(const id of ["kardexProgram","kardexRefresh","kardexStudentData","kardexPersonalData","kardexAcademicData","kardexChooseOther","kardexInstitution","kardexPrograms"])$(id).disabled=locked;
        $("kardexIssue").disabled=issuing||!record||!record.student.student_number||!record.stats.graded||($("kardexKind").value==="final"&&!record.final_ready); }
    async function loadRecord() {
        if(!active||!opened||!studentId)return;const g=generation,op=++selection,target=studentId,selectedProgram=programId;window.PortalReportCards?.clear();record=undefined;issueRequest=undefined;$("kardexPreview").replaceChildren();$("kardexIssues").replaceChildren();$("kardexWorkspace").hidden=true;syncIssue();note("Consultando historial completo…");
        try { const data=await read("record",{student:target,program:selectedProgram});if(!active||!opened||g!==generation||op!==selection)return;if(!validRecord(data)||data.student.id!==target)throw new Error("Kardex inválido");record=data;void window.PortalReportCards?.mount(data,recheck);
            $("kardexStudentName").textContent=data.student.full_name;$("kardexStudentMeta").textContent=(data.student.student_number||"Registra la matrícula para emitir")+" · "+(data.student.active?"Seminarista activo":"Seminarista inactivo: historial conservado");
            $("kardexProgram").replaceChildren(new Option("Historial general: todos los programas",""),...programs.map(p=>new Option(p.name+" · "+p.plan_name,p.id)));$("kardexProgram").value=selectedProgram||"";
            $("kardexKind").querySelector('[value="final"]').disabled=!data.final_ready;if(!data.final_ready)$("kardexKind").value="partial";
            $("kardexPreview").append(paper(data));$("kardexReasons").replaceChildren(...data.final_reasons.map(text=>node("li",window.PortalTerms.seminarian(text))));$("kardexRequirements").hidden=data.final_ready;
            $("kardexLookup").hidden=true;$("kardexWorkspace").hidden=false;$("kardexNotes").value="";note("","",$("kardexIssueStatus"));
            note(data.stats.unclassified?data.stats.unclassified+" inscripciones todavía no tienen programa. Usa Clasificar materias para organizarlas.":"Historial actualizado.",data.stats.unclassified?"":"success");syncIssue();await loadIssues(true);
        } catch(error){if(active&&g===generation&&op===selection&&!denied(error)){note(errorText(error),"error");$("kardexLookup").hidden=false;}}
    }
    async function loadIssues(reset=true) {
        if(!active||!opened||!studentId)return;const g=generation,op=selection,id=studentId;if(reset){issuesOffset=0;$("kardexIssues").replaceChildren();}$("kardexIssuesMore").disabled=true;
        try { const data=await list("issues",{student:id,program:null,offset:issuesOffset});if(!active||g!==generation||op!==selection)return;
            for(const item of data.items){if(!uuid.test(item.id)||typeof item.folio!=="string")throw new Error("Documento inválido");const li=node("li"),info=node("div"),actions=node("div",undefined,"kardex-actions");info.append(node("strong",item.folio),node("p",(item.kind==="final"?"Final":"Parcial")+" · "+date(item.issued_at)+" · "+(item.program_name||"Historial general")));actions.append(button("Ver documento",()=>void showIssue(item.id)),button("Imprimir / Guardar PDF",()=>void exportIssue(item.id,"print")),button("Descargar CSV",()=>void exportIssue(item.id,"csv")));li.append(info,actions);$("kardexIssues").append(li);}
            issuesOffset+=data.items.length;$("kardexIssuesMore").hidden=!data.has_more;if(!issuesOffset)$("kardexIssues").append(node("li","Todavía no se ha emitido un kardex para este seminarista."));
        } catch(error){if(active&&g===generation&&!denied(error))note("No se pudieron consultar los documentos emitidos. Actualiza el historial antes de emitir otro.","error",$("kardexIssueStatus"));}
        finally { if(g===generation)$("kardexIssuesMore").disabled=false; }
    }
    function datum(target,label,value) { const p=node("p");p.append(node("strong",label),node("span",value===null||value===undefined||value===""?"Sin registrar":value));target.append(p); }
    function signatureBlock(institution,kind) {
        // Las copias históricas no incluyen los nuevos campos. Usar solo sus datos originales.
        let signer = ["Control Escolar",institution.officer_name];
        if (Object.hasOwn(institution,"kardex_prefect_name")) {
            signer = kind === "final"
                ? ["Secretario General",institution.secretary_general_name]
                : ["Prefecto de Estudios",institution.kardex_prefect_name];
        }
        const signatures=node("div",undefined,"kardex-signatures");
        for (const [title,person] of [signer,["Rector",institution.rector_name]]) {
            const box=node("div");
            box.append(node("p",person||"Nombre y firma"),node("p",title));
            signatures.append(box);
        }
        return signatures;
    }
    function paper(data,issued) {
        const el=node("article",undefined,"kardex-paper"),header=node("header",undefined,"kardex-paper-header"),logo=node("img");logo.src="../images/escudo_seminario_nuevo-Photoroom.png";logo.alt="Escudo del Seminario";logo.width=1050;logo.height=1280;
        const name=node("div"),folio=node("div",undefined,"kardex-paper-folio"),institution=data.institution,program=data.program,scale=data.method.display_scale;
        name.append(node("h2",institution.name),node("p",institution.campus),node("h3","KARDEX ACADÉMICO"),node("p",issued?(issued.kind==="final"?"Historial final institucional":"Historial parcial institucional"):"VISTA PREVIA · SIN EMITIR","kardex-paper-label"));
        folio.append(node("strong",issued?.folio||"Folio pendiente de emisión"),node("p",issued?date(issued.issued_at):"Documento en preparación"));header.append(logo,name,folio);el.append(header);
        const details=node("div",undefined,"kardex-paper-data");datum(details,"Seminarista",data.student.full_name);datum(details,"Matrícula",data.student.student_number);datum(details,"CURP",data.student.curp);datum(details,"Fecha de nacimiento",data.student.birth_date?date(data.student.birth_date):null);datum(details,"Ingreso",data.student.entered_on?date(data.student.entered_on):null);datum(details,"Egreso",data.student.completed_on?date(data.student.completed_on):null);datum(details,"Programa",program?.name||"Historial general del Seminario");datum(details,"Plan de estudios",program?.plan_name);datum(details,"Nivel / modalidad",[program?.education_level,program?.modality].filter(Boolean).join(" · "));datum(details,"CCT del plantel",institution.cct);datum(details,"RVOE del programa",program?.rvoe_number);datum(details,"Autoridad y fecha del RVOE",[program?.rvoe_authority,program?.rvoe_date?date(program.rvoe_date):null].filter(Boolean).join(" · "));if(institution.address)datum(details,"Domicilio del plantel",institution.address);if(institution.issue_place)datum(details,"Lugar de emisión",institution.issue_place);el.append(details);
        const summary=node("div",undefined,"kardex-summary");for(const [label,value] of [["Promedio · escala 0–"+scale,data.stats.average===null?"Sin calcular":grade(data.stats.average,scale,issued?(data.method.decimals??2):1)],["Finales publicadas",data.stats.graded],["Finales pendientes",data.stats.pending],["Créditos acreditados",data.stats.credits_earned===null?"Sin calcular":number.format(data.stats.credits_earned)]]){const item=node("div");item.append(node("span",label),node("strong",value));summary.append(item);}el.append(summary);
        const scroll=node("div",undefined,"kardex-table-scroll"),table=node("table",undefined,"kardex-table"),thead=node("thead"),head=node("tr");for(const title of ["Clave","Materia","Créditos / horas","Evaluación","Calificación","Situación / observaciones"])head.append(node("th",title));thead.append(head);table.append(thead);const tbody=node("tbody");let period;
        for(const row of data.rows){if(period!==row.period_id){period=row.period_id;const formation=data.formation_history?.find(r=>r.period_id===row.period_id);const tr=node("tr",undefined,"kardex-period-row"),th=node("th",row.period_name+(formation?" · "+formation.stage_name+" · Semestre "+formation.semester+" de "+formation.semesters:""));th.colSpan=6;tr.append(th);tbody.append(tr);}const tr=node("tr"),subject=node("td");subject.append(node("span",row.name));if(!program)subject.append(node("p",row.program_name||"Sin programa asignado","kardex-paper-notes"));
            const situation=row.score===null?(row.enrollment_active?"Calificación pendiente":"Baja sin calificación final"):row.passed===true?"Aprobada":row.passed===false?"No aprobada":"Criterio de aprobación sin configurar";
            tr.append(node("td",row.code),subject,node("td",(row.credits===null?"—":number.format(row.credits))+" / "+(row.hours===null?"—":number.format(row.hours))),node("td",examLabels[row.exam_type]||"Sin registrar"),node("td",grade(row.score,scale,issued?(data.method.decimals??2):1)+(row.score!==null&&!row.counted?" *":"")),node("td",[situation,row.notes].filter(Boolean).join(". ")));tbody.append(tr);}
        if(!data.rows.length){const tr=node("tr"),td=node("td","No hay inscripciones en el historial seleccionado.");td.colSpan=6;tr.append(td);tbody.append(tr);}table.append(tbody);scroll.append(table);el.append(scroll);
        const method=repeatLabels[data.method.repeat_policy]+". Promedio "+(data.method.weighted?"ponderado por créditos":"aritmético")+"; las calificaciones pendientes no se sustituyen por cero. Los créditos se acreditan una vez por materia y programa.";
        el.append(node("p",method+" * Las notas marcadas no participan en el promedio según la política de repeticiones elegida.","kardex-paper-notes"));
        if(data.method.weighted&&data.stats.missing_weights)el.append(node("p","No se calculó el promedio porque faltan créditos positivos en "+data.stats.missing_weights+" calificaciones que deben promediar.","kardex-paper-notes"));
        if(program)el.append(node("p","Plan: "+data.stats.plan_subjects+" materias · "+data.stats.plan_pending+" por acreditar · "+number.format(data.stats.plan_credits||0)+" créditos registrados.","kardex-paper-notes"));
        if(data.notes)el.append(node("p","Observaciones: "+data.notes,"kardex-paper-notes"));
        const signatures=signatureBlock(institution,issued?.kind ?? $("kardexKind").value);
        el.append(signatures,node("p","Documento de control académico institucional. El folio es interno; este kardex no sustituye un certificado oficial ni acredita por sí mismo el reconocimiento de validez oficial.","kardex-paper-footer"));return el;
    }
    async function issue() {
        if(!active||!opened||issuing||!record)return;const g=generation,op=selection;
        if(!issueRequest)issueRequest={p_student:studentId,p_program:programId,p_kind:$("kardexKind").value,p_token:record.token,p_request_id:crypto.randomUUID(),p_notes:$("kardexNotes").value.trim()};
        issuing=true;syncIssue();$("kardexKind").disabled=true;$("kardexNotes").disabled=true;note("Guardando la emisión…","",$("kardexIssueStatus"));
        try { const result=await rpc("portal_kardex_issue",issueRequest);if(!active||g!==generation||op!==selection)return;if(result.saved!==true||!uuid.test(result.id)||typeof result.folio!=="string")throw new Error("Emisión no confirmada");issueRequest=undefined;$("kardexIssue").textContent="Emitir kardex";note("Kardex emitido: "+result.folio+". Puedes imprimirlo o descargar su CSV en Kardex emitidos.","success",$("kardexIssueStatus"));await loadIssues();await showIssue(result.id); }
        catch(error){if(!active||g!==generation||op!==selection||denied(error))return;if(["22023","PT409"].includes(error?.code)){issueRequest=undefined;note(errorText(error),"error",$("kardexIssueStatus"));}else{$("kardexIssue").textContent="Comprobar / reintentar emisión";note("No se pudo confirmar la emisión. Pulsa Comprobar / reintentar: se conserva la misma solicitud para evitar documentos duplicados. También puedes consultar Kardex emitidos.","error",$("kardexIssueStatus"));}}
        finally { if(g===generation&&op===selection){issuing=false;$("kardexKind").disabled=Boolean(issueRequest);$("kardexNotes").disabled=Boolean(issueRequest);syncIssue();} }
    }
    function newDialog(title,onSave,label="Guardar") {
        closeDialog(true);const token=dialogToken,g=generation;dialog=node("dialog",undefined,"management-dialog kardex-dialog");dialog.id="kardexDialog";dialog.setAttribute("aria-labelledby","kardexDialogTitle");const heading=node("div",undefined,"dialog-heading"),titleNode=node("h2",title);titleNode.id="kardexDialogTitle";const cancelTop=button("×",()=>closeDialog(),"dialog-close");cancelTop.setAttribute("aria-label","Cerrar formulario");heading.append(titleNode,cancelTop);
        const form=node("form"),fields=node("div",undefined,"kardex-dialog-fields"),message=node("p",undefined,"control-message"),actions=node("div",undefined,"dialog-actions"),save=node("button",label,"back-link control-create");save.type="submit";save.id="kardexSave";fields.id="kardexFields";message.id="kardexDialogMessage";message.setAttribute("role","status");const cancel=button(onSave?"Cancelar":"Cerrar",()=>closeDialog());if(onSave)actions.append(save);actions.append(cancel);form.append(fields,message,actions);dialog.append(heading,form);document.body.append(dialog);
        const live=()=>active&&opened&&g===generation&&token===dialogToken;
        form.addEventListener("submit",async event=>{event.preventDefault();if(!onSave||dialogBusy||!live()||!form.reportValidity())return;dialogBusy=true;for(const control of actions.querySelectorAll("button"))control.disabled=true;cancelTop.disabled=true;note("Guardando…","",message);
            try{await onSave({fields,form,message,live});if(!live())return;dialogBusy=false;closeDialog();programs=await loadPrograms();if(active&&g===generation){if(studentId)await loadRecord();else note("Datos guardados.","success");}}
            catch(error){if(live()&&!denied(error))note(errorText(error),"error",message);}
            finally{if(live()){dialogBusy=false;for(const control of actions.querySelectorAll("button"))control.disabled=false;cancelTop.disabled=false;}}
        });dialog.addEventListener("cancel",event=>{event.preventDefault();closeDialog();});dialog.showModal();return {fields,form,message,actions,save,live};
    }
    function field(target,name,label,value="",options={}) {
        const group=node("label",label);group.htmlFor="kx-"+name;const input=document.createElement(options.options?"select":"input");input.id="kx-"+name;input.name=name;
        if(options.options){for(const [key,text] of options.options)input.append(new Option(text,key));}else{input.type=options.type||"text";input.autocomplete="off";if(input.type==="text")input.maxLength=options.max||160;if(input.type==="number"){input.min=String(options.min??0);input.max=String(options.max??9999);input.step="0.01";}}
        if(input.type==="checkbox")input.checked=Boolean(value);else input.value=value??"";input.required=Boolean(options.required);group.append(input);target.append(group);return input;
    }
    function values(form) { const data={};for(const field of form.querySelectorAll("input[name],select[name]"))data[field.name]=field.type==="checkbox"?field.checked:field.type==="number"?field.value===""?null:Number(field.value):field.value.trim();return data; }
    async function write(action,data) { const response=await rpc("portal_kardex_write",{p_action:action,p_data:data});if(response.saved!==true||!uuid.test(response.id))throw new Error("Guardado no confirmado");return response; }
    async function institutionDialog() {
        const g=generation;try{const data=await read("settings",{program:null});if(!active||!opened||g!==generation)return;const row=data.institution;if(!row||typeof row.name!=="string")throw new Error("Plantel inválido");const d=newDialog("Datos del plantel",({form})=>write("institution_save",{...values(form),revision:row.revision}));for(const [key,label,max] of [["name","Nombre de la institución",200],["campus","Plantel / sede",160],["address","Domicilio",350],["cct","CCT (si corresponde)",40],["issue_place","Lugar de emisión",160],["rector_name","Nombre del rector",160],["prefect_name","Prefecto de Estudios · boletas",160],["officer_name","Responsable de Control Escolar",160]])field(d.fields,key,label,row[key],{max,required:key==="name"});
            if (Object.hasOwn(row,"kardex_prefect_name")) {
                field(d.fields,"kardex_prefect_name","Prefecto de Estudios · kardex parcial",row.kardex_prefect_name,{max:160,required:true});
                field(d.fields,"secretary_general_name","Secretario General · kardex final",row.secretary_general_name,{max:160,required:true});
            }
            d.fields.append(node("p","Registra únicamente datos confirmados por el Seminario. El RVOE se configura por programa, en Programas y planes.","kardex-dialog-help"));}
        catch(error){if(active&&g===generation&&!denied(error))note(errorText(error),"error");}
    }
    function programDialog(row={}) {
        const d=newDialog(row.id?"Editar programa y plan":"Nuevo programa y plan",({form})=>write("program_save",{...values(form),pass_mark:70,display_scale:"10",...(row.id?{id:row.id}:{}),revision:row.revision||0}));
        field(d.fields,"formation_stage","Etapa formativa",row.formation_stage||"",{options:[["","Sin etapa vinculada"],...(window.PortalFormation?.stages||[]).map(s=>[s.code,s.name+" · "+s.semesters+" semestres"])]});
        for(const [key,label,max] of [["name","Nombre del programa",200],["plan_name","Nombre / versión del plan",160],["education_level","Nivel educativo",120],["modality","Modalidad",80],["rvoe_number","Número de RVOE (si existe)",120],["rvoe_authority","Autoridad que otorgó el RVOE",200]])field(d.fields,key,label,row[key],{max,required:["name","plan_name"].includes(key)});
        field(d.fields,"rvoe_date","Fecha del RVOE",row.rvoe_date,{type:"date"});field(d.fields,"repeat_policy","Materias repetidas en el promedio",row.repeat_policy||"all",{options:Object.entries(repeatLabels)});field(d.fields,"weighted","Ponderar el promedio por créditos",row.weighted,{type:"checkbox"});d.fields.append(node("p","Escala institucional: 0 a 10, un decimal y mínima aprobatoria 7.0. Un kardex final requiere el plan completo.","kardex-dialog-help"));
    }
    async function programsDialog() {
        const g=generation;try{const result=await loadPrograms();if(!active||!opened||g!==generation)return;programs=result;const d=newDialog("Programas y planes",null);d.fields.classList.add("kardex-dialog-wide");d.fields.append(button("Nuevo programa",()=>programDialog(),"back-link control-create"));const ul=node("ul",undefined,"kardex-students kardex-dialog-wide");for(const p of programs){const li=node("li"),info=node("div"),actions=node("div",undefined,"kardex-actions");info.append(node("strong",p.name),node("p",p.plan_name));const stage=window.PortalFormation?.stages.find(s=>s.code===p.formation_stage);if(stage)info.append(node("p",stage.ecclesial_name+" · "+stage.semesters+" semestres"));actions.append(button("Editar programa",()=>programDialog(p)),button("Materias y créditos",()=>void curriculumDialog(p)));li.append(info,actions);ul.append(li);}if(!programs.length)ul.append(node("li","Registra el programa y su plan una vez; después podrás asignarlo a los seminaristas."));d.fields.append(ul);}
        catch(error){if(active&&g===generation&&!denied(error))note(errorText(error),"error");}
    }
    function studentDialog() { if(!record)return;const row=record.student;const d=newDialog("Datos del seminarista",({form})=>write("student_save",{...values(form),student_id:row.id,revision:row.revision}));field(d.fields,"student_number","Matrícula",row.student_number,{max:40});field(d.fields,"curp","CURP (si está disponible)",row.curp,{max:18});field(d.fields,"birth_date","Fecha de nacimiento",row.birth_date,{type:"date"});field(d.fields,"entered_on","Fecha de ingreso",row.entered_on,{type:"date"});field(d.fields,"completed_on","Fecha de egreso",row.completed_on,{type:"date"});d.fields.append(node("p","El nombre proviene de Personas. La matrícula identifica al seminarista en los documentos; la CURP solo se guarda si la conoces y confirmas.","kardex-dialog-help")); }
    async function curriculumDialog(program) {
        let rows=[],from=0,dirty=false;const d=newDialog("Materias y créditos · "+program.name,()=>write("curriculum_save",{program_id:program.id,items:rows.map(r=>({subject_id:r.data.subject_id,revision:r.data.revision,included:r.included.checked,credits:r.credits.value===""?null:Number(r.credits.value),hours:r.hours.value===""?null:Number(r.hours.value),term:r.term.value.trim()}))}));
        const controls=node("div",undefined,"kardex-actions kardex-dialog-wide"),searchInput=node("input");searchInput.type="search";searchInput.placeholder="Buscar materia por código o nombre";searchInput.setAttribute("aria-label","Buscar materia del plan");const next=button("Siguiente página",()=>void loadPage(from+50)),prev=button("Página anterior",()=>void loadPage(Math.max(0,from-50)));controls.append(searchInput,button("Buscar materias",()=>void loadPage(0)),prev,next);d.fields.append(node("p","Marca las materias que integran el plan. Los créditos no se duplican cuando el seminarista repite una materia. Guarda esta página antes de cambiar de búsqueda o página.","kardex-dialog-help"),controls);
        const target=node("div",undefined,"kardex-table-scroll kardex-dialog-wide");d.fields.append(target);
        async function loadPage(offset){if(!d.live())return;if(dirty&&!confirm("Hay cambios sin guardar en esta página. ¿Deseas descartarlos?"))return;d.save.disabled=true;try{const data=await list("curriculum",{program:program.id,search:searchInput.value.trim(),offset,limit:50});if(!d.live())return;from=offset;rows=[];dirty=false;target.replaceChildren();const table=node("table",undefined,"kardex-table kardex-edit-table"),head=node("tr");for(const label of ["En plan","Materia","Créditos","Horas","Semestre / etapa"])head.append(node("th",label));table.append(head);for(const item of data.items){const tr=node("tr"),included=node("input"),credits=node("input"),hours=node("input"),formationStage=window.PortalFormation?.stages.find(s=>s.code===program.formation_stage),term=node(formationStage?"select":"input");included.type="checkbox";included.checked=item.included;included.setAttribute("aria-label","Incluir "+item.code);for(const input of [credits,hours]){input.type="number";input.min="0";input.max="9999";input.step="0.01";}credits.value=item.credits??"";hours.value=item.hours??"";credits.setAttribute("aria-label","Créditos de "+item.code);hours.setAttribute("aria-label","Horas de "+item.code);if(formationStage){term.append(new Option("Selecciona semestre",""));for(let n=1;n<=formationStage.semesters;n++)term.append(new Option("Semestre "+n+" de "+formationStage.semesters,String(n)));if(item.term&&!Array.from(term.options).some(o=>o.value===item.term))term.append(new Option("Por clasificar: "+item.term,item.term));term.required=included.checked;included.addEventListener("change",()=>{term.required=included.checked;});}else{term.type="text";term.maxLength=60;}term.value=item.term||"";term.setAttribute("aria-label","Semestre de "+item.code);for(const value of [included,item.code+" · "+item.name,credits,hours,term]){const td=node("td");td.append(value instanceof Node?value:node("span",value));tr.append(td);}table.append(tr);rows.push({data:item,included,credits,hours,term});}target.append(table);prev.disabled=from===0;next.disabled=!data.has_more;note(rows.length?rows.length+" materias mostradas. Guarda los cambios de esta página.":"No hay materias que coincidan.","",d.message);d.save.disabled=!rows.length;}
            catch(error){if(d.live()&&!denied(error))note(errorText(error),"error",d.message);}}
        target.addEventListener("input",()=>{dirty=true;});void loadPage(0);
    }
    async function academicDialog() {
        const g=generation,op=selection,id=studentId;try{const source=await read("record",{student:id,program:null});if(!active||g!==generation||op!==selection||id!==studentId||!validRecord(source))return;const rows=[];const d=newDialog("Clasificar materias del seminarista",()=>write("academic_save",{student_id:id,items:rows.map(r=>({enrollment_id:r.data.enrollment_id,revision:r.data.revision,program_id:r.program.value||null,exam_type:r.exam.value||null,notes:r.notes.value.trim()}))}));
            d.fields.append(node("p","Asigna el programa y el tipo de evaluación a cada inscripción. Esta pantalla no cambia las calificaciones publicadas. Si una materia pertenece a otro programa, asígnala al programa correspondiente.","kardex-dialog-help"));
            const bulk=node("div",undefined,"kardex-actions kardex-dialog-wide"),bulkProgram=node("select"),bulkExam=node("select");bulkProgram.setAttribute("aria-label","Programa para filas sin clasificar");bulkProgram.append(new Option("Selecciona programa",""),...programs.map(p=>new Option(p.name+" · "+p.plan_name,p.id)));bulkExam.setAttribute("aria-label","Evaluación para filas sin tipo");bulkExam.append(new Option("Selecciona evaluación",""),...Object.entries(examLabels).map(([key,label])=>new Option(label,key)));bulk.append(bulkProgram,button("Aplicar a filas sin programa",()=>{if(bulkProgram.value)for(const row of rows)if(!row.program.value)row.program.value=bulkProgram.value;}),bulkExam,button("Aplicar a filas sin evaluación",()=>{if(bulkExam.value)for(const row of rows)if(!row.exam.value)row.exam.value=bulkExam.value;}));d.fields.append(bulk);
            const scroll=node("div",undefined,"kardex-table-scroll kardex-dialog-wide"),table=node("table",undefined,"kardex-table kardex-edit-table"),head=node("tr");for(const label of ["Periodo / materia","Final publicada","Programa","Evaluación","Observaciones"])head.append(node("th",label));table.append(head);
            // Solo se editan lotes de hasta 100 filas; el historial y el PDF siguen completos.
            let page=0;const pager=node("div",undefined,"kardex-actions kardex-dialog-wide"),pageText=node("span");
            function draw(){rows.length=0;table.replaceChildren(head);for(const item of source.rows.slice(page*100,(page+1)*100)){const tr=node("tr"),program=node("select"),exam=node("select"),notes=node("input");program.append(new Option("Sin clasificar",""),...programs.map(p=>new Option(p.name+" · "+p.plan_name,p.id)));program.value=item.program_id||"";program.setAttribute("aria-label","Programa de "+item.code+" · "+item.period_name);exam.append(new Option("Sin registrar",""),...Object.entries(examLabels).map(([key,label])=>new Option(label,key)));exam.value=item.exam_type||"";exam.setAttribute("aria-label","Evaluación de "+item.code+" · "+item.period_name);notes.type="text";notes.maxLength=200;notes.value=item.notes||"";notes.setAttribute("aria-label","Observaciones de "+item.code);for(const value of [item.period_name+" · "+item.code+" · "+item.name,grade(item.score),program,exam,notes]){const td=node("td");td.append(value instanceof Node?value:node("span",value));tr.append(td);}table.append(tr);rows.push({data:item,program,exam,notes});}pageText.textContent="Página "+(page+1)+" de "+Math.max(1,Math.ceil(source.rows.length/100));prev.disabled=page===0;next.disabled=(page+1)*100>=source.rows.length;d.save.disabled=!rows.length;}
            const prev=button("Anterior",()=>{if(confirm("Guarda los cambios de esta página antes de salir. ¿Descartar y cambiar de página?")){page--;draw();}}),next=button("Siguiente",()=>{if(confirm("Guarda los cambios de esta página antes de salir. ¿Descartar y cambiar de página?")){page++;draw();}});pager.append(prev,pageText,next);scroll.append(table);d.fields.append(scroll,pager);draw();
        }catch(error){if(active&&g===generation&&!denied(error))note(errorText(error),"error");}
    }
    async function getIssue(id) { const data=await read("issue",{issue:id,program:null});if(!uuid.test(data.id)||data.id!==id||typeof data.folio!=="string"||!validRecord(data.snapshot))throw new Error("Documento inválido");return data; }
    async function showIssue(id) { const g=generation,op=selection;try{const data=await getIssue(id);if(!active||!opened||g!==generation||op!==selection)return;const d=newDialog(data.folio,null);d.fields.append(paper(data.snapshot,data));d.fields.firstChild.classList.add("kardex-dialog-wide");d.actions.prepend(button("Imprimir / Guardar PDF",()=>void exportIssue(id,"print"),"back-link control-create"),button("Descargar CSV",()=>void exportIssue(id,"csv")));}catch(error){if(active&&g===generation&&!denied(error))note(errorText(error),"error",$("kardexIssueStatus"));} }
    function csvCell(value) { let text=String(value??"").replace(/[\u0000-\u001f\u007f]/gu," ");if(/^[\s\uFEFF]*[=+@-]/u.test(text))text="'"+text;return '"'+text.replaceAll('"','""')+'"'; }
    async function exportIssue(id,format) {
        const g=generation,op=selection;try{const data=await getIssue(id);if(!active||!opened||g!==generation||op!==selection)return;if(format==="print"){
                cleanupPrint();const root=node("div");root.id="kardexPrintRoot";root.append(paper(data.snapshot,data));document.body.append(root);document.body.classList.add("kardex-printing");oldTitle=document.title;printTitle="Kardex-"+data.folio;document.title=printTitle;
                try{await Promise.all([...root.querySelectorAll("img")].map(image=>image.complete?Promise.resolve():new Promise(resolve=>{image.onload=resolve;image.onerror=resolve;})));if(active&&g===generation)window.print();}finally{cleanupPrint();}
            }else{
                const snapshot=data.snapshot,s=snapshot.student,scale=snapshot.method.display_scale;
                const rows=[["Folio interno","Matrícula","Seminarista","CURP","Programa","Plan","Periodo","Etapa","Semestre de etapa","Clave","Materia","Créditos","Horas","Evaluación","Calificación","Escala","Observaciones","Promedio"]];
                for(const r of snapshot.rows){const formation=snapshot.formation_history?.find(f=>f.period_id===r.period_id);rows.push([data.folio,s.student_number,s.full_name,s.curp,snapshot.program?.name||r.program_name||"Historial general",snapshot.program?.plan_name,r.period_name,formation?.stage_name,formation?formation.semester+" de "+formation.semesters:"",r.code,r.name,r.credits,r.hours,examLabels[r.exam_type]||"Sin registrar",r.score===null?"Pendiente":grade(r.score,scale,snapshot.method.decimals??2),scale,r.notes,snapshot.stats.average===null?"Sin calcular":grade(snapshot.stats.average,scale,snapshot.method.decimals??2)]);}
                const url=URL.createObjectURL(new Blob(['\uFEFF'+rows.map(row=>row.map(csvCell).join(",")).join("\r\n")],{type:"text/csv;charset=utf-8"}));urls.add(url);const a=node("a");a.href=url;a.download=data.folio.replace(/[^A-Za-z0-9_-]/g,"-")+".csv";document.body.append(a);a.click();a.remove();setTimeout(()=>{URL.revokeObjectURL(url);urls.delete(url);},1000);
            }
        }catch(error){if(active&&g===generation&&!denied(error))note(errorText(error),"error",$("kardexIssueStatus"));}
    }
    async function openIndividual() {
        const g=generation, operation=paneRevision;
        const current=()=>active&&opened&&pane==="student"&&g===generation&&operation===paneRevision;
        note("Preparando Kardex…");
        try {
            const result=await loadPrograms();
            if(!current())return;
            programs=result;
            individualReady=true;
            if(pendingStudent){
                const target=pendingStudent;pendingStudent=undefined;
                await selectStudent(target);
            }else if(studentId)await loadRecord();
            else await search();
        }catch(error){if(current()&&!denied(error))note(errorText(error),"error");}
    }
    function usesFinals(view) { return view === "group" || view === "failed"; }

    function selectPane(next, automatic=false) {
        if (!active || !opened || pane === next || (usesFinals(next) && !window.PortalGroupFinals)) return;
        if (usesFinals(pane) && !window.PortalGroupFinals.canLeave()) return;
        const period = usesFinals(pane) ? window.PortalGroupFinals.period() : null;
        pane = next; paneRevision++; individualReady = false;
        $("kardexByGroup").setAttribute("aria-pressed", String(next === "group"));
        $("kardexByStudent").setAttribute("aria-pressed", String(next === "student"));
        $("kardexFailed").setAttribute("aria-pressed", String(next === "failed"));
        $("groupFinalGrades").hidden = !usesFinals(next);
        $("kardexIndividual").hidden = next !== "student";
        if (usesFinals(next)) {
            window.PortalGroupFinals.open({
                view: next, period, onDenied: denied,
                onUnavailable: automatic ? () => selectPane("student") : undefined
            });
        } else {
            window.PortalGroupFinals?.leave();
            void openIndividual();
        }
    }
    function openRoute() {
        if(!active||opened)return;
        opened=true;section.hidden=false;
        selectPane(pendingStudent||!window.PortalGroupFinals?"student":"group",true);
    }
    $("kardexByGroup").addEventListener("click",()=>selectPane("group"));
    $("kardexByStudent").addEventListener("click",()=>selectPane("student"));
    $("kardexFailed").addEventListener("click",()=>selectPane("failed"));
    $("kardexSearchForm").addEventListener("submit",event=>{event.preventDefault();void search();});$("kardexMore").addEventListener("click",()=>void search(false));$("kardexIssuesMore").addEventListener("click",()=>void loadIssues(false));$("kardexRefresh").addEventListener("click",()=>void loadRecord());$("kardexChooseOther").addEventListener("click",()=>{window.PortalReportCards?.clear();studentId=undefined;record=undefined;selection++;$("kardexWorkspace").hidden=true;$("kardexLookup").hidden=false;void search();});$("kardexProgram").addEventListener("change",()=>{programId=$("kardexProgram").value||null;void loadRecord();});$("kardexInstitution").addEventListener("click",()=>void institutionDialog());$("kardexPrograms").addEventListener("click",()=>void programsDialog());$("kardexStudentData").addEventListener("click",studentDialog);$("kardexPersonalData").addEventListener("click",()=>{if(active&&opened&&studentId)window.PortalPersonalRecord?.requestStudent(studentId);});$("kardexAcademicData").addEventListener("click",()=>void academicDialog());$("kardexIssue").addEventListener("click",()=>void issue());
    $("kardexKind").addEventListener("change",()=>{
        syncIssue();
        if (record) $("kardexPreview").querySelector(".kardex-signatures")?.replaceWith(
            signatureBlock(record.institution,$("kardexKind").value)
        );
    });
    window.addEventListener("afterprint",cleanupPrint);
    window.PortalKardex=Object.freeze({clear,leave,openRoute,show(verify){clear();active=true;recheck=verify;},
        canNavigate(route){return route==="kardex"||!usesFinals(pane)||window.PortalGroupFinals.canLeave();},
        requestStudent(id){
            if(!active||!uuid.test(id))return;
            if(!opened){pendingStudent=id;location.hash="kardex";return;}
            if(pane==="student"&&individualReady){void selectStudent(id);return;}
            pendingStudent=id;selectPane("student");
            if(pane!=="student")pendingStudent=undefined;
        }
    });
})();
