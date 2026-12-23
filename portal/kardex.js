(function () {
    "use strict";
    const $ = id => document.getElementById(id);
    const section = $("kardexSection"), uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
    const examLabels = {ORD:"Ordinaria",EXT:"Extraordinaria",EQ:"Equivalencia",REV:"Revalidación"};
    const repeatLabels = {all:"Todas las calificaciones finales publicadas",latest:"Última calificación publicada de cada materia",best:"Mejor calificación publicada de cada materia"};
    const sheets = window.PortalKardexSheet, ordinals = ["", "1.er", "2.º", "3.er", "4.º", "5.º", "6.º", "7.º", "8.º"];
    let active=false, opened=false, recheck, generation=0, selection=0, pendingStudent, studentId, record, programs=[], offset=0, issuesOffset=0, dialog, dialogToken=0, dialogBusy=false, issuing=false, issueRequest, printTitle, oldTitle;
    let pane, paneRevision=0, individualReady=false;
    // record: historial para la boleta y sus datos. stage: kárdex de la etapa elegida. copy: última emisión.
    let stage, stageCode=null, copy, watermark=true, loading=false, stageFilter="", searchTimer;
    const controllers = new Set(), urls = new Set();
    const number = new Intl.NumberFormat("es-MX", {maximumFractionDigits:2});
    const api = () => window.PortalAuth.getClient();
    function node(tag, text, className) { const el=document.createElement(tag); if(text!==undefined&&text!==null)el.textContent=String(text);if(className)el.className=className;return el; }
    function button(text,action,className="back-link") { const el=node("button",text,className);el.type="button";el.addEventListener("click",action);return el; }
    function note(text,type="",target=$("kardexStatus")) { target.textContent=text;target.className="control-message"+(type?" "+type:""); }
    function date(value) { if(!value)return "Sin registrar";const d=new Date(value.length===10?value+"T12:00:00":value);return Number.isFinite(d.getTime())?new Intl.DateTimeFormat("es-MX",{dateStyle:"medium"}).format(d):"Sin registrar"; }
    function grade(value,scale="100",decimals=1) { return value===null||value===undefined?"Pendiente":scale==="10"?(decimals===1?window.PortalGradeScale.format(value):number.format(value/10)):number.format(value); }
    function cleanupPrint() { $("kardexPrintRoot")?.remove();$("kardexPageStyle")?.remove();document.body.classList.remove("kardex-printing");document.documentElement.classList.remove("kardex-sheet-printing");if(document.title===printTitle)document.title=oldTitle;printTitle=undefined;oldTitle=undefined; }
    function closeDialog(force=false) { if(!force&&(dialogBusy||dialog?.dataset.dirty&&!confirm("Hay cambios sin guardar. ¿Cerrar de todos modos?")))return;dialogToken++;dialogBusy=false;if(dialog){dialog.close();dialog.remove();dialog=undefined;} }
    function leave() {
        window.PortalGroupFinals?.leave();pane=undefined;paneRevision++;individualReady=false;
        $("groupFinalGrades").hidden=true;$("kardexIndividual").hidden=true;
        window.PortalReportCards?.clear();generation++;selection++;opened=false;issuing=loading=false;issueRequest=undefined;studentId=undefined;record=stage=copy=undefined;stageCode=null;watermark=true;clearTimeout(searchTimer);
        for(const c of controllers)c.abort();controllers.clear();closeDialog(true);cleanupPrint();
        for(const url of urls)URL.revokeObjectURL(url);urls.clear();
        section.hidden=true;$("kardexLookup").hidden=false;$("kardexWorkspace").hidden=true;$("kardexConfig").open=false;$("kardexOptions").open=false;
        for(const id of ["kardexStudents","kardexPreview","kardexIssues","kardexReasons","kardexStage"])$(id).replaceChildren();
        for(const id of ["kardexStudentName","kardexStudentMeta","kardexInitials","kardexSemesters","kardexAverage","kardexDoneFolio","kardexNotice","kardexSheetError"])$(id).textContent="";
        note("");note("","",$("kardexIssueStatus"));$("kardexSearch").value="";setFilter("");programs=[];showDocument("sheet");renderPanel();
    }
    function clear() { active=false;recheck=undefined;pendingStudent=undefined;leave(); }
    function denied(error) { if(error?.code!=="42501"&&![401,403].includes(error?.status))return false;const verify=recheck;clear();if(verify)void verify();return true; }
    function missing(error) { return ["PGRST202","42883","42P01"].includes(error?.code); }
    function errorText(error) { return ["22023","PT409","23505"].includes(error?.code)&&typeof error.message==="string"&&error.message.length<350?window.PortalTerms.seminarian(error.message):missing(error)?"El apartado Kardex necesita instalarse en Supabase. Contacta al responsable del portal.":"No se pudo confirmar la operación. Comprueba tu conexión y vuelve a consultar."; }
    async function rpc(name,args) {
        const c=new AbortController();controllers.add(c);
        try { const response=await api().rpc(name,args).retry(false).abortSignal(c.signal);if(response.error)throw {...response.error,status:response.status};if(!response.data||typeof response.data!=="object")throw new Error("Respuesta inválida");return response.data; }
        finally { controllers.delete(c); }
    }
    function read(resource,args={}) { return rpc("portal_kardex_read",{p_resource:resource,p_student:args.student??studentId??null,p_program:args.program??null,p_search:args.search||"",p_offset:args.offset||0,p_limit:args.limit||30,p_issue:args.issue||null}); }
    function readStage(resource,args={}) { return rpc("portal_kardex_stage_read",{p_resource:resource,p_student:args.student??null,p_stage:args.stage??null,p_search:args.search||"",p_offset:args.offset||0,p_limit:args.limit||30,p_semester:args.semester??null}); }
    async function saveStage(action,student,data) { const response=await rpc("portal_kardex_stage_save",{p_action:action,p_student:student,p_data:data});if(response.saved!==true)throw new Error("Guardado no confirmado"); }
    function page(data,limit=30) { if(!Array.isArray(data.items)||data.items.length>limit||typeof data.has_more!=="boolean")throw new Error("Lista inválida");return data; }
    async function list(resource,args={}) { return page(await read(resource,args),args.limit||30); }
    function validRecord(value) {
        return value&&uuid.test(value.student?.id)&&typeof value.student.full_name==="string"&&typeof value.institution?.name==="string"&&Array.isArray(value.rows)&&value.rows.length<=10000&&Array.isArray(value.curriculum)&&Array.isArray(value.final_reasons)&&typeof value.final_ready==="boolean"&&/^[a-f0-9]{32}$/.test(value.token)&&value.stats&&["enrollments","graded","pending","withdrawn","counted","missing_weights","plan_pending","unclassified"].every(k=>Number.isSafeInteger(value.stats[k])&&value.stats[k]>=0)&&(value.stats.average===null||typeof value.stats.average==="number"&&value.stats.average>=0&&value.stats.average<=100)&&value.method&&["100","10"].includes(value.method.display_scale)&&Object.hasOwn(repeatLabels,value.method.repeat_policy)&&value.rows.every(row=>uuid.test(row.enrollment_id)&&typeof row.code==="string"&&typeof row.name==="string"&&typeof row.period_name==="string"&&(row.score===null||typeof row.score==="number"&&row.score>=0&&row.score<=100));
    }
    async function loadPrograms() { const result=[];let from=0;for(let page=0;page<20;page++){const data=await list("programs",{program:null,offset:from,limit:100});if(!data.items.every(p=>uuid.test(p.id)&&typeof p.name==="string"&&typeof p.plan_name==="string"))throw new Error("Programa inválido");result.push(...data.items);from+=data.items.length;if(!data.has_more)return result;}throw new Error("Demasiados programas"); }
    function validStage(value,student) {
        return sheets.valid(value)&&value.student.id===student&&/^[a-f0-9]{32}$/.test(value.token)&&typeof value.ready==="boolean"&&Number.isInteger(value.missing)&&Array.isArray(value.checks)&&value.checks.every(c=>typeof c.key==="string"&&typeof c.label==="string"&&typeof c.ok==="boolean")&&Array.isArray(value.available)&&Array.isArray(value.pending)&&Array.isArray(value.empty_semesters)&&value.prior&&Number.isInteger(value.prior.revision)&&typeof value.prior.stages==="object"&&typeof value.prior.semesters==="object";
    }
    function initials(name) { return name.trim().split(/\s+/).slice(0,2).map(word=>word[0]||"").join("").toUpperCase(); }
    function yearLabel(item,semester) {
        if(!item)return "Sin etapa asignada";
        return item.code==="introductorio"||!semester?item.name:Math.ceil(semester/2)+".º de "+item.name;
    }
    function today() { return new Intl.DateTimeFormat("en-CA",{timeZone:"America/Matamoros",year:"numeric",month:"2-digit",day:"2-digit"}).format(new Date()); }
    function setFilter(code) { stageFilter=code;for(const item of $("kardexStages").children)item.setAttribute("aria-pressed",String(item.dataset.stage===code)); }
    function showDocument(kind) {
        $("kardexReportPane").hidden=kind!=="report";$("kardexSheetPane").hidden=kind!=="sheet";
        $("kardexShowReport").setAttribute("aria-pressed",String(kind==="report"));$("kardexShowSheet").setAttribute("aria-pressed",String(kind==="sheet"));
    }

    async function search(reset=true) {
        clearTimeout(searchTimer);if(!active||!opened)return;const g=generation,op=++selection;$("kardexMore").disabled=true;if(reset)offset=0;note("Buscando seminaristas…");
        const text=$("kardexSearch").value.trim(),from=offset;
        try {
            let data,status=true;
            try { data=page(await readStage("students",{stage:stageFilter||null,search:text,offset:from})); }
            catch(error){if(!missing(error))throw error;status=false;data=await list("students",{student:null,search:text,offset:from});}
            if(!active||!opened||g!==generation||op!==selection)return;
            $("kardexStages").hidden=!status;if(reset)$("kardexStudents").replaceChildren();
            for(const person of data.items){
                if(!uuid.test(person.id)||typeof person.full_name!=="string")throw new Error("Seminarista inválido");
                const li=node("li"),avatar=node("div",initials(person.full_name),"kx-initials"),info=node("div"),open=button("Ver kárdex",()=>void selectStudent(person.id),"kx-button");
                avatar.setAttribute("aria-hidden","true");open.setAttribute("aria-label","Ver kárdex de "+person.full_name);
                info.append(node("strong",person.full_name),node("p",[status&&yearLabel(person.stage,person.semester),person.student_number||"Sin matrícula",!person.active&&"Inactivo"].filter(Boolean).join(" · ")));
                li.append(avatar,info,node("span",!status?"":person.ready?"Listo para emitir":pendingLabel(person.missing),"kx-state"+(person.ready?" kx-ready":"")),open);$("kardexStudents").append(li);
            }
            offset=from+data.items.length;$("kardexMore").hidden=!data.has_more;note(offset?"":"No hay seminaristas que coincidan con la búsqueda.");
        } catch(error){if(active&&g===generation&&op===selection&&!denied(error))note(errorText(error),"error");}
        finally { if(g===generation&&op===selection)$("kardexMore").disabled=false; }
    }
    function pendingLabel(count) { return count===1?"Falta 1 dato":"Faltan "+count+" datos"; }
    async function selectStudent(id) {
        if(!active||!opened||!uuid.test(id)||issuing||issueRequest)return;
        studentId=id;stageCode=null;record=stage=copy=undefined;$("kardexWorkspace").hidden=true;$("kardexOptions").open=false;$("kardexDate").value=today();showDocument("sheet");note("","",$("kardexIssueStatus"));
        await loadRecord();
        if(active&&opened&&studentId===id&&!$("kardexWorkspace").hidden){$("kardexStudentName").focus({preventScroll:true});if(section.getBoundingClientRect().top<0)section.scrollIntoView({block:"start"});}
    }
    function syncIssue() {
        const pending=issuing||Boolean(issueRequest),locked=pending||loading;
        for(const id of ["kardexStage","kardexDate","kardexRefresh","kardexStudentData","kardexAcademicData","kardexStageYears","kardexPriorGrades","kardexSubjects","kardexFrequencies"])$(id).disabled=locked;
        for(const id of ["kardexPersonalData","kardexChooseOther","kardexInstitution","kardexPrograms"])$(id).disabled=pending;
        for(const item of $("kardexReasons").querySelectorAll("button"))item.disabled=locked;
        for(const id of ["kardexStageYears","kardexPriorGrades","kardexSubjects"])if(!stage?.stage)$(id).disabled=true;
        for(const id of ["kardexStudentData","kardexAcademicData"])if(!record)$(id).disabled=true;
        $("kardexIssue").textContent=issueRequest&&!issuing?"Comprobar / reintentar emisión":"Emitir kárdex";
        $("kardexIssue").disabled=issuing||loading||!issueRequest&&(!stage?.ready||!sheets.dateWords($("kardexDate").value));
    }
    // El panel tiene dos momentos: preparar la hoja o imprimir la copia recién emitida.
    function renderPanel() {
        const issued=Boolean(copy);
        for(const id of ["kardexSummary","kardexChecks","kardexIssue","kardexOptions","kardexPreviewLabel"])$(id).hidden=issued;
        for(const id of ["kardexDone","kardexPrintIssued"])$(id).hidden=!issued;
        $("kardexWatermark").checked=watermark;$("kardexWatermarkHelp").textContent=watermark?"Para hoja blanca o PDF":"Apagada: hoja con fondo impreso";
        if(issued){
            $("kardexDoneFolio").textContent="Folio "+copy.folio+" · "+date(copy.snapshot.document_date);
            $("kardexIssueHelp").textContent="Queda guardado en “Kárdex emitidos”.";
            sheets.preview($("kardexPreview"),copy.snapshot,{watermark});
        }else if(stage){
            const value=stage,code=value.stage?.code,all=window.PortalFormation?.stages||[];
            const options=value.current_stage?value.available:all;
            $("kardexStage").replaceChildren(...(code?[]:[new Option("Selecciona una etapa","")]),...options.map(s=>new Option(s.name,s.code)));$("kardexStage").value=code||"";
            $("kardexSemesters").textContent=code?value.stats.completed+" de "+value.stage.semesters:"—";$("kardexAverage").textContent=value.stats.average===null?"—":value.stats.average.toFixed(2);
            $("kardexChecksTitle").textContent=value.ready?"Todo listo para emitir":pendingLabel(value.missing);
            $("kardexReasons").replaceChildren(...value.checks.map(check=>{
                const li=node("li",undefined,check.ok?"":"kx-missing"),text=node("span",check.label);
                text.append(node("span",check.ok?": completo":": pendiente","kx-hidden"));if(check.detail)text.append(node("small",check.detail));li.append(text);
                if(!check.ok){const complete=button("Completar",()=>completeCheck(check),"kx-text");complete.setAttribute("aria-label","Completar "+check.label.toLowerCase());li.append(complete);}
                return li;
            }));
            const missingFrequency=value.subjects_without_frequency||0,notices=[value.in_progress&&"El "+ordinals[value.in_progress]+" semestre está en curso y no se incluye.",missingFrequency&&(missingFrequency===1?"Hay 1 materia sin frecuencia (FREC.).":"Hay "+missingFrequency+" materias sin frecuencia (FREC.).")].filter(Boolean);
            $("kardexNotice").textContent=notices.join(" ");$("kardexNotice").hidden=!notices.length;$("kardexFrequencies").hidden=!missingFrequency;
            $("kardexIssueHelp").textContent=value.ready?"Revisa la hoja antes de emitir.":"Completa los datos para poder emitir.";
            sheets.preview($("kardexPreview"),value,{watermark,date:$("kardexDate").value});
        }else{$("kardexPreview").replaceChildren();$("kardexIssueHelp").textContent="";}
        syncIssue();
    }
    async function loadRecord() {
        if(!active||!opened||!studentId)return;const g=generation,op=++selection,target=studentId,wanted=stageCode,first=$("kardexWorkspace").hidden;
        window.PortalReportCards?.clear();record=stage=undefined;issueRequest=undefined;loading=true;syncIssue();if(first){$("kardexPreview").replaceChildren();$("kardexIssues").replaceChildren();}note("Consultando datos del seminarista…");
        // La boleta sigue disponible aunque el kárdex nuevo todavía no esté instalado, y viceversa.
        const [academic,sheet]=await Promise.allSettled([read("record",{student:target}),readStage("record",{student:target,stage:wanted})]);
        if(!active||!opened||g!==generation||op!==selection)return;loading=false;syncIssue();
        for(const result of [academic,sheet])if(result.status==="rejected"&&denied(result.reason))return;
        const history=academic.status==="fulfilled"&&validRecord(academic.value)&&academic.value.student.id===target?academic.value:undefined;
        if(!history){note(errorText(academic.reason),"error");if(first){$("kardexLookup").hidden=false;$("kardexWorkspace").hidden=true;}return;}
        record=history;void window.PortalReportCards?.mount(history,recheck);
        if(sheet.status==="fulfilled"&&validStage(sheet.value,target))stage=sheet.value;
        $("kardexColumns").hidden=!stage;$("kardexSheetError").hidden=Boolean(stage);
        note(stage?"":missing(sheet.reason)?"El nuevo kárdex necesita instalarse en Supabase. Contacta al responsable del portal.":"No se pudo preparar el kárdex. Comprueba tu conexión y vuelve a abrir al seminarista.",stage?"":"error",$("kardexSheetError"));
        const person=history.student;$("kardexStudentName").textContent=person.full_name;$("kardexInitials").textContent=initials(person.full_name);
        // Al consultar otra etapa, el encabezado conserva la actual del seminarista.
        if(!stage||!wanted||stage.current_stage===wanted||first)$("kardexStudentMeta").textContent=[stage&&yearLabel(stage.stage,stage.current_semester),person.student_number||"Sin matrícula",!person.active&&"Inactivo"].filter(Boolean).join(" · ");
        $("kardexLookup").hidden=true;$("kardexWorkspace").hidden=false;note("");renderPanel();await loadIssues(true);
    }
    function issueTitle(item) {
        if(!item.sheet)return (item.program_name||"Historial general")+" · formato anterior";
        const done=item.completed,name=item.program_name||"Kárdex";
        if(done%2)return name+" · "+ordinals[done]+" semestre";
        return name===window.PortalFormation?.stages[0].name?name:name+" · "+ordinals[done/2]+" año";
    }
    async function loadIssues(reset=true) {
        if(!active||!opened||!studentId)return;const g=generation,op=selection,id=studentId;if(reset)issuesOffset=0;const from=issuesOffset;$("kardexIssuesMore").disabled=true;
        try {
            let data;try{data=page(await readStage("issues",{student:id,offset:from}));}catch(error){if(!missing(error))throw error;data=await list("issues",{student:id,offset:from});}
            if(!active||g!==generation||op!==selection)return;if(reset)$("kardexIssues").replaceChildren();
            for(const item of data.items){if(!uuid.test(item.id)||typeof item.folio!=="string")throw new Error("Documento inválido");const li=node("li"),info=node("div"),actions=node("div",undefined,"kx-actions"),title=issueTitle(item);info.append(node("strong",title),node("p",date(item.document_date||item.issued_at)+" · "+item.folio));
                for(const [text,action] of [["Ver",()=>void showIssue(item.id)],["Imprimir o PDF",()=>void exportIssue(item.id,"print")]]){const control=button(text,action,"kx-button");control.setAttribute("aria-label",text+": "+item.folio);actions.append(control);}
                li.append(info,actions);$("kardexIssues").append(li);}
            issuesOffset=from+data.items.length;$("kardexIssuesMore").hidden=!data.has_more;if(!issuesOffset)$("kardexIssues").append(node("li","Todavía no se ha emitido un kárdex para este seminarista.","kx-empty"));
        } catch(error){if(active&&g===generation&&op===selection&&!denied(error))note("No se pudieron consultar los documentos emitidos. Actualiza los datos antes de emitir otro.","error",$("kardexIssueStatus"));}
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
    // Formato anterior: se conserva para mostrar e imprimir las copias que ya se habían emitido.
    function paper(data,issued) {
        const el=node("article",undefined,"kardex-paper"),header=node("header",undefined,"kardex-paper-header"),logo=node("img");logo.src="../images/escudo_seminario_nuevo-Photoroom.png";logo.alt="Escudo del Seminario";logo.width=1050;logo.height=1280;
        const name=node("div"),folio=node("div",undefined,"kardex-paper-folio"),institution=data.institution,program=data.program,scale=data.method.display_scale;
        name.append(node("h2",institution.name),node("p",institution.campus),node("h3","KARDEX ACADÉMICO"),node("p",issued.kind==="final"?"Historial final institucional":"Historial parcial institucional","kardex-paper-label"));
        folio.append(node("strong",issued.folio),node("p",date(issued.issued_at)));header.append(logo,name,folio);el.append(header);
        const details=node("div",undefined,"kardex-paper-data");datum(details,"Seminarista",data.student.full_name);datum(details,"Matrícula",data.student.student_number);datum(details,"CURP",data.student.curp);datum(details,"Fecha de nacimiento",data.student.birth_date?date(data.student.birth_date):null);datum(details,"Ingreso",data.student.entered_on?date(data.student.entered_on):null);datum(details,"Egreso",data.student.completed_on?date(data.student.completed_on):null);datum(details,"Programa",program?.name||"Historial general del Seminario");datum(details,"Plan de estudios",program?.plan_name);datum(details,"Nivel / modalidad",[program?.education_level,program?.modality].filter(Boolean).join(" · "));datum(details,"CCT del plantel",institution.cct);datum(details,"RVOE del programa",program?.rvoe_number);datum(details,"Autoridad y fecha del RVOE",[program?.rvoe_authority,program?.rvoe_date?date(program.rvoe_date):null].filter(Boolean).join(" · "));if(institution.address)datum(details,"Domicilio del plantel",institution.address);if(institution.issue_place)datum(details,"Lugar de emisión",institution.issue_place);el.append(details);
        const summary=node("div",undefined,"kardex-summary");for(const [label,value] of [["Promedio · escala 0–"+scale,data.stats.average===null?"Sin calcular":grade(data.stats.average,scale,data.method.decimals??2)],["Finales publicadas",data.stats.graded],["Finales pendientes",data.stats.pending],["Créditos acreditados",data.stats.credits_earned===null?"Sin calcular":number.format(data.stats.credits_earned)]]){const item=node("div");item.append(node("span",label),node("strong",value));summary.append(item);}el.append(summary);
        const scroll=node("div",undefined,"kardex-table-scroll"),table=node("table",undefined,"kardex-table"),thead=node("thead"),head=node("tr");for(const title of ["Clave","Materia","Créditos / horas","Evaluación","Calificación","Situación / observaciones"])head.append(node("th",title));thead.append(head);table.append(thead);const tbody=node("tbody");let period;
        for(const row of data.rows){if(period!==row.period_id){period=row.period_id;const formation=data.formation_history?.find(r=>r.period_id===row.period_id);const tr=node("tr",undefined,"kardex-period-row"),th=node("th",row.period_name+(formation?" · "+formation.stage_name+" · Semestre "+formation.semester+" de "+formation.semesters:""));th.colSpan=6;tr.append(th);tbody.append(tr);}const tr=node("tr"),subject=node("td");subject.append(node("span",row.name));if(!program)subject.append(node("p",row.program_name||"Sin programa asignado","kardex-paper-notes"));
            const situation=row.score===null?(row.enrollment_active?"Calificación pendiente":"Baja sin calificación final"):row.passed===true?"Aprobada":row.passed===false?"No aprobada":"Criterio de aprobación sin configurar";
            tr.append(node("td",row.code),subject,node("td",(row.credits===null?"—":number.format(row.credits))+" / "+(row.hours===null?"—":number.format(row.hours))),node("td",examLabels[row.exam_type]||"Sin registrar"),node("td",grade(row.score,scale,data.method.decimals??2)+(row.score!==null&&!row.counted?" *":"")),node("td",[situation,row.notes].filter(Boolean).join(". ")));tbody.append(tr);}
        if(!data.rows.length){const tr=node("tr"),td=node("td","No hay inscripciones en el historial seleccionado.");td.colSpan=6;tr.append(td);tbody.append(tr);}table.append(tbody);scroll.append(table);el.append(scroll);
        const method=repeatLabels[data.method.repeat_policy]+". Promedio "+(data.method.weighted?"ponderado por créditos":"aritmético")+"; las calificaciones pendientes no se sustituyen por cero. Los créditos se acreditan una vez por materia y programa.";
        el.append(node("p",method+" * Las notas marcadas no participan en el promedio según la política de repeticiones elegida.","kardex-paper-notes"));
        if(data.method.weighted&&data.stats.missing_weights)el.append(node("p","No se calculó el promedio porque faltan créditos positivos en "+data.stats.missing_weights+" calificaciones que deben promediar.","kardex-paper-notes"));
        if(program)el.append(node("p","Plan: "+data.stats.plan_subjects+" materias · "+data.stats.plan_pending+" por acreditar · "+number.format(data.stats.plan_credits||0)+" créditos registrados.","kardex-paper-notes"));
        if(data.notes)el.append(node("p","Observaciones: "+data.notes,"kardex-paper-notes"));
        const signatures=signatureBlock(institution,issued.kind);
        el.append(signatures,node("p","Documento de control académico institucional. El folio es interno; este kardex no sustituye un certificado oficial ni acredita por sí mismo el reconocimiento de validez oficial.","kardex-paper-footer"));return el;
    }
    async function issue() {
        if(!active||!opened||issuing||!issueRequest&&!stage?.ready)return;const g=generation,op=selection,message=$("kardexIssueStatus");
        issueRequest||={p_student:studentId,p_stage:stage.stage.code,p_date:$("kardexDate").value,p_token:stage.token,p_request_id:crypto.randomUUID()};
        const current=()=>active&&g===generation&&op===selection;let changed=false;
        issuing=true;syncIssue();note("Guardando la emisión…","",message);
        try {
            const result=await rpc("portal_kardex_stage_issue",issueRequest);if(!current())return;
            if(result.saved!==true||!uuid.test(result.id)||typeof result.folio!=="string")throw new Error("Emisión no confirmada");
            issueRequest=undefined;note("Kárdex emitido con folio "+result.folio+".","success",message);
            try{const saved=await getIssue(result.id);if(!current())return;copy=saved;note("","",message);renderPanel();$("kardexPrintIssued").focus({preventScroll:true});}
            catch(error){if(!current()||denied(error))return;note("Kárdex emitido con folio "+result.folio+". Ábrelo en Kárdex emitidos para imprimirlo.","success",message);}
            await loadIssues();
        } catch(error){
            if(!current()||denied(error))return;
            if(["22023","PT409"].includes(error?.code)||missing(error)){issueRequest=undefined;changed=error.code==="PT409";note(changed?"Los datos cambiaron. La hoja ya se actualizó: revísala y vuelve a emitir.":errorText(error),"error",message);}
            else note("No se pudo confirmar la emisión. Pulsa Comprobar / reintentar: se conserva la misma solicitud y no se duplica el documento.","error",message);
        } finally { if(g===generation&&op===selection){issuing=false;syncIssue();if(changed)void loadRecord();} }
    }
    function newDialog(title,onSave,label="Guardar") {
        closeDialog(true);const token=dialogToken,g=generation;dialog=node("dialog",undefined,"management-dialog kardex-dialog");dialog.id="kardexDialog";dialog.setAttribute("aria-labelledby","kardexDialogTitle");const heading=node("div",undefined,"dialog-heading"),titleNode=node("h2",title);titleNode.id="kardexDialogTitle";const cancelTop=button("×",()=>closeDialog(),"dialog-close");cancelTop.setAttribute("aria-label","Cerrar formulario");heading.append(titleNode,cancelTop);
        const form=node("form"),fields=node("div",undefined,"kardex-dialog-fields"),message=node("p",undefined,"control-message"),actions=node("div",undefined,"dialog-actions"),save=node("button",label,"back-link control-create");save.type="submit";save.id="kardexSave";fields.id="kardexFields";message.id="kardexDialogMessage";message.setAttribute("role","status");const cancel=button(onSave?"Cancelar":"Cerrar",()=>closeDialog());if(onSave)actions.append(save);actions.append(cancel);form.append(fields,message,actions);dialog.append(heading,form);document.body.append(dialog);
        const live=()=>active&&opened&&g===generation&&token===dialogToken;
        form.addEventListener("submit",async event=>{event.preventDefault();if(!onSave||dialogBusy||!live()||!form.reportValidity())return;dialogBusy=true;for(const control of actions.querySelectorAll("button"))control.disabled=true;cancelTop.disabled=true;note("Guardando…","",message);
            try{await onSave({fields,form,message,live});if(!live())return;dialogBusy=false;closeDialog(true);
                // Mientras se vuelve a leer la ficha, no abrir formularios con datos anteriores.
                loading=Boolean(studentId);syncIssue();try{programs=await loadPrograms();}catch(error){if(denied(error))return;}
                if(active&&g===generation){if(studentId)await loadRecord();else note("Datos guardados.","success");}}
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
        const g=generation;try{const data=await read("settings",{program:null});if(!active||!opened||g!==generation)return;const row=data.institution;if(!row||typeof row.name!=="string")throw new Error("Plantel inválido");const d=newDialog("Datos del plantel",({form})=>write("institution_save",{...(Object.hasOwn(row,"kardex_prefect_name")?{kardex_prefect_name:row.kardex_prefect_name}:{}),...values(form),revision:row.revision}));for(const [key,label,max] of [["name","Nombre de la institución",200],["campus","Plantel / sede",160],["address","Domicilio",350],["cct","CCT (si corresponde)",40],["issue_place","Lugar de emisión",160],["rector_name","Nombre del rector",160],["prefect_name","Prefecto de Estudios · boletas",160],["officer_name","Responsable de Control Escolar",160]])field(d.fields,key,label,row[key],{max,required:key==="name"});
            if (Object.hasOwn(row,"secretary_general_name")) field(d.fields,"secretary_general_name","Secretario General · kárdex",row.secretary_general_name,{max:160,required:true});
            d.fields.append(node("p","Registra únicamente datos confirmados por el Seminario. El RVOE se configura por programa, en Programas y planes.","kardex-dialog-help"));}
        catch(error){if(active&&g===generation&&!denied(error))note(errorText(error),"error");}
    }
    function programDialog(row={}) {
        const d=newDialog(row.id?"Editar programa y plan":"Nuevo programa y plan",({form})=>write("program_save",{...values(form),pass_mark:70,display_scale:"10",...(row.id?{id:row.id}:{}),revision:row.revision||0}));
        field(d.fields,"formation_stage","Etapa formativa",row.formation_stage||"",{options:[["","Sin etapa vinculada"],...(window.PortalFormation?.stages||[]).map(s=>[s.code,s.name+" · "+s.semesters+" semestres"])]});
        for(const [key,label,max] of [["name","Nombre del programa",200],["plan_name","Nombre / versión del plan",160],["education_level","Nivel educativo",120],["modality","Modalidad",80],["rvoe_number","Número de RVOE (si existe)",120],["rvoe_authority","Autoridad que otorgó el RVOE",200]])field(d.fields,key,label,row[key],{max,required:["name","plan_name"].includes(key)});
        field(d.fields,"rvoe_date","Fecha del RVOE",row.rvoe_date,{type:"date"});field(d.fields,"repeat_policy","Materias repetidas en el promedio",row.repeat_policy||"all",{options:Object.entries(repeatLabels)});field(d.fields,"weighted","Ponderar el promedio por créditos",row.weighted,{type:"checkbox"});d.fields.append(node("p","Escala institucional: 0 a 10, un decimal y mínima aprobatoria 7.0.","kardex-dialog-help"));
    }
    async function programsDialog() {
        const g=generation;try{const result=await loadPrograms();if(!active||!opened||g!==generation)return;programs=result;const d=newDialog("Programas y planes",null);d.fields.classList.add("kardex-dialog-wide");d.fields.append(button("Nuevo programa",()=>programDialog(),"back-link control-create"));const ul=node("ul",undefined,"kardex-students kardex-dialog-wide");for(const p of programs){const li=node("li"),info=node("div"),actions=node("div",undefined,"kardex-actions");info.append(node("strong",p.name),node("p",p.plan_name));const stage=window.PortalFormation?.stages.find(s=>s.code===p.formation_stage);if(stage)info.append(node("p",stage.ecclesial_name+" · "+stage.semesters+" semestres"));actions.append(button("Editar programa",()=>programDialog(p)),button("Materias y créditos",()=>void curriculumDialog(p)));li.append(info,actions);ul.append(li);}if(!programs.length)ul.append(node("li","Registra el programa y su plan una vez; después podrás asignarlo a los seminaristas."));d.fields.append(ul);}
        catch(error){if(active&&g===generation&&!denied(error))note(errorText(error),"error");}
    }
    function studentDialog() { if(!record)return;const row=record.student;const d=newDialog("Datos del seminarista",({form})=>write("student_save",{...values(form),student_id:row.id,revision:row.revision}));field(d.fields,"student_number","Matrícula",row.student_number,{max:40});field(d.fields,"curp","CURP (si está disponible)",row.curp,{max:18});field(d.fields,"birth_date","Fecha de nacimiento",row.birth_date,{type:"date"});field(d.fields,"entered_on","Fecha de ingreso",row.entered_on,{type:"date"});field(d.fields,"completed_on","Fecha de egreso",row.completed_on,{type:"date"});d.fields.append(node("p","El nombre proviene de Personas. La matrícula identifica al seminarista en los documentos; la CURP solo se guarda si la conoces y confirmas.","kardex-dialog-help")); }
    function completeCheck(check) {
        if(check.key==="identity")studentDialog();else if(check.key==="origin")void originDialog();
        else if(check.key==="grades"&&stage?.stage)gradesDialog();else yearsDialog(check);
    }
    function guard() { const g=generation,op=selection,id=studentId;return ()=>active&&opened&&g===generation&&op===selection&&id===studentId; }
    async function originDialog() {
        const current=guard(),id=studentId;
        try{
            const data=await rpc("portal_student_record_read",{p_resource:"record",p_student:id});if(!current())return;if(data.student?.id!==id||typeof data.details!=="object"||typeof data.token!=="string")throw new Error("Expediente inválido");
            // Se envía el expediente completo para no borrar ningún otro dato al guardar.
            const d=newDialog("Parroquia y ciudad",async({form})=>{const result=await rpc("portal_student_record_save",{p_student:id,p_token:data.token,p_data:{full_name:data.student.full_name,curp:data.identity?.curp??null,birth_date:data.identity?.birth_date??null,details:{...data.details,...values(form)}}});if(result.saved!==true)throw new Error("Guardado no confirmado");});
            field(d.fields,"home_parish","Parroquia de origen",data.details.home_parish,{max:160,required:true});field(d.fields,"city","Ciudad",data.details.city,{max:100,required:true});field(d.fields,"state","Estado",data.details.state,{max:100});
            d.fields.append(node("p","Se guardan en su expediente personal.","kx-hint"));
        }catch(error){if(current()&&!denied(error))note(errorText(error),"error",$("kardexIssueStatus"));}
    }
    function yearsDialog(check) {
        if(!stage)return;const value=stage,id=studentId;check??=value.checks.find(c=>c.key==="stages");
        const goToStages=target=>{target.append(node("p",check.detail+".","kx-hint kx-warn"),button("Ir a Etapas y semestres",()=>{closeDialog(true);location.hash="etapas";}));};
        if(!value.stage){goToStages(newDialog("Etapa y semestre",null).fields);return;}
        const stages=window.PortalFormation?.stages||[],top=stages.findIndex(s=>s.code===value.stage.code),saved=value.prior.stages,skipped=new Map();
        const d=newDialog("Años de cada etapa",({form})=>{
            const entered=values(form),result={...saved,menor:entered.years_menor};
            for(const item of stages.slice(0,top+1))result[item.code]=skipped.get(item.code)?.checked?"none":entered["years_"+item.code];
            return saveStage("stages",id,{revision:value.prior.revision,title:entered.title,stages:result});
        });
        if(check?.formation)goToStages(d.fields);
        d.fields.append(node("p","Escribe solo los años que no están en el portal; los del portal se suman solos. Ejemplo: 2019-2022. Si hubo una pausa: 2019-2020, 2021-2023.","kx-hint"));
        const years=(code,label,optional)=>{
            const box=node("div",undefined,"kx-stage-years"),input=field(box,"years_"+code,label,saved[code]==="none"?"":saved[code],{max:80});input.placeholder="2019-2022";input.pattern="\\d{4}-\\d{4}( *, *\\d{4}-\\d{4})*";input.title="Escribe los años así: 2019-2022";
            if(optional){const none=field(box,"none_"+code,"No la cursó",saved[code]==="none",{type:"checkbox"});skipped.set(code,none);const sync=()=>{input.disabled=none.checked;};none.addEventListener("change",sync);sync();}
            const shown=value.years.find(y=>y.code===code)?.years.join(", ");box.append(node("small",shown?"En la hoja: "+shown:"Todavía sin años en la hoja"));d.fields.append(box);
        };
        stages.slice(0,top+1).forEach((item,i)=>years(item.code,item.name,i<top));years("menor","Seminario Menor (opcional)",false);
        field(d.fields,"title","Título antes del nombre",value.prior.title,{options:[["Sem.","Sem. (seminarista)"],["Diác.","Diác. (diácono)"],["","Sin título"]]});
    }
    function gradesDialog() {
        if(!stage?.stage)return;const value=stage,code=value.stage.code,d=newDialog("Calificaciones · "+value.stage.name,null),ul=node("ul",undefined,"kx-semesters");
        for(let n=1;n<=value.stage.semesters;n++){
            const portal=(value.semesters[n-1]?.rows||[]).filter(r=>!r.prior).length,prior=(value.prior.semesters[code+"-"+n]||[]).length,running=value.in_progress&&n>=value.in_progress;
            const li=node("li",undefined,value.empty_semesters.includes(n)?"kx-missing":""),info=node("div"),state=[portal&&portal+(portal===1?" materia del portal":" materias del portal"),prior&&prior+(prior===1?" materia capturada":" materias capturadas")].filter(Boolean).join(" · ");
            info.append(node("strong",ordinals[n]+" semestre"),node("small",state||(n===value.in_progress?"En curso":value.empty_semesters.includes(n)?"Falta capturar":"Sin cursar todavía")));li.append(info);
            if(prior||!portal&&!running){const edit=button(prior?"Editar":"Capturar",()=>void semesterDialog(n));edit.setAttribute("aria-label",(prior?"Editar ":"Capturar ")+ordinals[n]+" semestre");li.append(edit);}
            ul.append(li);
        }
        d.fields.append(node("p","Captura aquí solo los semestres que cursó antes de usar el portal. Las calificaciones del portal no se modifican.","kx-hint"),ul);
        if(value.pending.length){
            const list=node("ul",undefined,"kx-semesters");
            for(const item of value.pending){const li=node("li",undefined,"kx-missing"),info=node("div");info.append(node("strong",item.name),node("small",ordinals[item.semester]+" semestre · "+(item.reason==="pending"?"Falta publicar la final":"La final está justo debajo de 70 y se redondea a 70: revísala")));li.append(info);list.append(li);}
            d.fields.append(node("p","Estas finales se publican o corrigen en Por grupo:","kx-hint"),list,button("Ir a Por grupo",()=>{closeDialog(true);selectPane("group");}));
        }
    }
    function subjectCells(table,labels) {
        const head=node("thead"),line=node("tr"),body=node("tbody");for(const label of labels){const cell=node("th",label);cell.scope="col";line.append(cell);}head.append(line);table.append(head,body);return body;
    }
    function cellInput(line,label,type,value,options={}) {
        const cell=node("td"),input=node("input");cell.dataset.label=label;input.type=type;input.autocomplete="off";
        if(type==="number"){input.min="0";input.max=String(options.max);input.step=options.step;input.inputMode=options.step==="1"?"numeric":"decimal";}
        if(type==="text"){input.maxLength=160;input.required=true;}
        if(type==="checkbox")input.checked=Boolean(value);else input.value=value??"";
        cell.append(input);line.append(cell);return input;
    }
    const numeric=input=>input.value===""?null:Number(input.value);
    async function semesterDialog(semester) {
        if(!stage?.stage)return;const value=stage,id=studentId,code=value.stage.code,rows=[];let saved=value.prior.semesters[code+"-"+semester]||[],copied=false;
        if(!saved.length){
            const current=guard();
            try{const template=await readStage("template",{student:id,stage:code,semester});if(!current())return;if(Array.isArray(template.items)&&template.items.length<=30){saved=template.items;copied=saved.length>0;}}
            catch(error){if(!current()||denied(error))return;}
        }
        const d=newDialog(ordinals[semester]+" semestre · "+value.stage.name,()=>saveStage("semester",id,{revision:value.prior.revision,stage:code,semester,rows:rows.map(r=>({name:r.name.value.trim(),frequency:numeric(r.frequency),score:r.accredited.checked?null:numeric(r.score),accredited:r.accredited.checked}))}));
        d.fields.append(node("p",copied?"Ya se cargaron las materias registradas para este semestre. Revísalas y escribe las calificaciones de 0 a 100. Marca AC si solo se acredita.":"Escribe cada materia con su calificación de 0 a 100. FREC. son las horas por semana. Marca AC si solo se acredita.","kx-hint"));
        const table=node("table",undefined,"kx-rows"),body=subjectCells(table,["Asignatura","FREC.","CAL.","AC","Quitar"]),dirty=()=>{if(dialog)dialog.dataset.dirty="1";};
        const add=(item={})=>{
            const line=node("tr"),row={name:cellInput(line,"Asignatura","text",item.name),frequency:cellInput(line,"FREC.","number",item.frequency,{max:40,step:"0.5"}),score:cellInput(line,"CAL.","number",item.score,{max:100,step:"1"}),accredited:cellInput(line,"AC","checkbox",item.accredited)};
            const label=()=>{const name=row.name.value.trim()||"materia nueva";row.name.setAttribute("aria-label","Nombre de la asignatura");for(const [key,text] of [["frequency","Frecuencia de "],["score","Calificación de "],["accredited","Solo acreditada: "]])row[key].setAttribute("aria-label",text+name);remove.setAttribute("aria-label","Quitar "+name);};
            const sync=()=>{row.score.disabled=row.accredited.checked;row.score.required=!row.accredited.checked;if(row.accredited.checked)row.score.value="";};
            const cell=node("td"),remove=button("×",()=>{rows.splice(rows.indexOf(row),1);line.remove();dirty();},"kx-text");cell.append(remove);line.append(cell);
            row.name.addEventListener("input",label);row.accredited.addEventListener("change",sync);label();sync();rows.push(row);body.append(line);return row;
        };
        for(const item of saved)add(item);if(!saved.length)add();
        d.fields.append(table,button("Agregar materia",()=>{if(rows.length>=30){note("Puedes registrar hasta 30 materias.","error",d.message);return;}add().name.focus();dirty();}));table.addEventListener("input",dirty);
    }
    async function subjectsDialog() {
        if(!stage?.stage)return;const current=guard(),item=stage.stage;
        try{
            const data=await readStage("subjects",{stage:item.code});if(!current())return;if(!Array.isArray(data.items)||!data.items.every(s=>uuid.test(s.subject_id)&&typeof s.name==="string"&&Number.isInteger(s.revision)))throw new Error("Lista inválida");
            const rows=[],d=newDialog("Frecuencias · "+item.name,async()=>{const items=rows.filter(r=>numeric(r.frequency)!==r.data.frequency||r.accredited.checked!==r.data.accredited).map(r=>({subject_id:r.data.subject_id,revision:r.data.revision,frequency:numeric(r.frequency),accredited:r.accredited.checked}));if(items.length)await saveStage("subjects",null,{items});});
            d.fields.append(node("p","Horas por semana (FREC.) de cada materia del portal. Se guardan una vez y sirven para todos. Marca AC si la materia se acredita sin número. No cambia ninguna calificación.","kx-hint"));
            const table=node("table",undefined,"kx-rows"),body=subjectCells(table,["Asignatura","FREC.","AC"]);
            for(const subject of data.items){const line=node("tr"),name=node("td",subject.name);line.append(name);const row={data:subject,frequency:cellInput(line,"FREC.","number",subject.frequency,{max:40,step:"0.5"}),accredited:cellInput(line,"AC","checkbox",subject.accredited)};row.frequency.setAttribute("aria-label","Frecuencia de "+subject.name);row.accredited.setAttribute("aria-label","Solo acreditada: "+subject.name);rows.push(row);body.append(line);}
            if(rows.length)d.fields.append(table);else{d.fields.append(node("p","Todavía no hay materias del portal en esta etapa.","kx-hint"));d.save.disabled=true;}
            table.addEventListener("input",()=>{if(dialog)dialog.dataset.dirty="1";});
        }catch(error){if(current()&&!denied(error))note(errorText(error),"error",$("kardexIssueStatus"));}
    }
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
    function isSheet(snapshot) { return snapshot?.version===2; }
    async function getIssue(id) { const data=await read("issue",{issue:id});if(!uuid.test(data.id)||data.id!==id||typeof data.folio!=="string"||!(isSheet(data.snapshot)?sheets.valid(data.snapshot):validRecord(data.snapshot)))throw new Error("Documento inválido");return data; }
    function watermarkSwitch(change) {
        const label=node("label",undefined,"kx-toggle"),text=node("span"),help=node("small"),input=node("input");
        const draw=()=>{help.textContent=input.checked?"Para hoja blanca o PDF":"Apagada: hoja con fondo impreso";};
        input.type="checkbox";input.setAttribute("role","switch");input.checked=watermark;input.addEventListener("change",()=>{setWatermark(input.checked);draw();change();});
        text.append(node("strong","Marca de agua"),help);label.append(text,input);draw();return label;
    }
    function setWatermark(value) { watermark=value;renderPanel(); }
    async function showIssue(id) {
        const g=generation,op=selection;
        try{
            const data=await getIssue(id);if(!active||!opened||g!==generation||op!==selection)return;const d=newDialog(data.folio,null);
            if(isSheet(data.snapshot)){const target=node("div",undefined,"kardex-dialog-wide"),toggle=watermarkSwitch(()=>sheets.preview(target,data.snapshot,{watermark}));toggle.classList.add("kardex-dialog-wide");d.fields.append(toggle,target);sheets.preview(target,data.snapshot,{watermark});}
            else{d.fields.append(paper(data.snapshot,data));d.fields.firstChild.classList.add("kardex-dialog-wide");}
            d.actions.prepend(button("Imprimir o guardar PDF",()=>void exportIssue(id,"print"),"back-link control-create"),button("Descargar CSV",()=>void exportIssue(id,"csv")));
        }catch(error){if(active&&g===generation&&!denied(error))note(errorText(error),"error",$("kardexIssueStatus"));}
    }
    function csvCell(value) { let text=String(value??"").replace(/[\u0000-\u001f\u007f]/gu," ");if(/^[\s\uFEFF]*[=+@-]/u.test(text))text="'"+text;return '"'+text.replaceAll('"','""')+'"'; }
    function sheetRows(data) {
        const s=data.snapshot,average=s.stats.average===null?"Sin calcular":s.stats.average.toFixed(2),rows=[["Folio interno","Fecha","Matrícula","Seminarista","Etapa","Semestre","Asignatura","Frecuencia","Calificación","Promedio general"]];
        for(const semester of s.semesters)for(const r of semester.rows)rows.push([data.folio,s.document_date,s.student.student_number,s.student.full_name,s.stage.name,semester.semester,r.name,r.frequency,r.mark,average]);
        return rows;
    }
    // La hoja ocupa la página completa; por eso quita temporalmente los márgenes del formato anterior.
    async function printSheet(data,current) {
        cleanupPrint();const sheet=await sheets.printable(data.snapshot,{watermark});if(!current())return;
        const root=node("div"),style=node("style","@page { size: letter; margin: 0 !important; }");root.id="kardexPrintRoot";style.id="kardexPageStyle";root.append(sheet);document.head.append(style);document.body.append(root);
        document.body.classList.add("kardex-printing");document.documentElement.classList.add("kardex-sheet-printing");oldTitle=document.title;printTitle="Kardex-"+data.folio;document.title=printTitle;window.print();
    }
    async function exportIssue(id,format) {
        const g=generation,op=selection;try{const data=await getIssue(id);if(!active||!opened||g!==generation||op!==selection)return;if(format==="print"&&isSheet(data.snapshot))await printSheet(data,()=>active&&opened&&g===generation&&op===selection);
            else if(format==="print"){
                cleanupPrint();const root=node("div");root.id="kardexPrintRoot";root.append(paper(data.snapshot,data));document.body.append(root);document.body.classList.add("kardex-printing");oldTitle=document.title;printTitle="Kardex-"+data.folio;document.title=printTitle;
                try{await Promise.all([...root.querySelectorAll("img")].map(image=>image.complete?Promise.resolve():new Promise(resolve=>{image.onload=resolve;image.onerror=resolve;})));if(active&&g===generation)window.print();}finally{cleanupPrint();}
            }else{
                const snapshot=data.snapshot,s=snapshot.student,scale=snapshot.method?.display_scale;
                const rows=isSheet(snapshot)?sheetRows(data):[["Folio interno","Matrícula","Seminarista","CURP","Programa","Plan","Periodo","Etapa","Semestre de etapa","Clave","Materia","Créditos","Horas","Evaluación","Calificación","Escala","Observaciones","Promedio"]];
                if(!isSheet(snapshot))for(const r of snapshot.rows){const formation=snapshot.formation_history?.find(f=>f.period_id===r.period_id);rows.push([data.folio,s.student_number,s.full_name,s.curp,snapshot.program?.name||r.program_name||"Historial general",snapshot.program?.plan_name,r.period_name,formation?.stage_name,formation?formation.semester+" de "+formation.semesters:"",r.code,r.name,r.credits,r.hours,examLabels[r.exam_type]||"Sin registrar",r.score===null?"Pendiente":grade(r.score,scale,snapshot.method.decimals??2),scale,r.notes,snapshot.stats.average===null?"Sin calcular":grade(snapshot.stats.average,scale,snapshot.method.decimals??2)]);}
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
            }else if(studentId){$("kardexWorkspace").hidden=true;await loadRecord();}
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
    $("kardexSearchForm").addEventListener("submit",event=>{event.preventDefault();void search();});
    $("kardexSearch").addEventListener("input",()=>{clearTimeout(searchTimer);searchTimer=setTimeout(()=>void search(),300);});
    for(const item of $("kardexStages").children)item.addEventListener("click",()=>{setFilter(item.dataset.stage);void search();});
    $("kardexMore").addEventListener("click",()=>void search(false));$("kardexIssuesMore").addEventListener("click",()=>void loadIssues(false));
    $("kardexRefresh").addEventListener("click",()=>void loadRecord());
    $("kardexChooseOther").addEventListener("click",()=>{window.PortalReportCards?.clear();studentId=undefined;stageCode=null;record=stage=copy=undefined;loading=false;selection++;$("kardexWorkspace").hidden=true;$("kardexPreview").replaceChildren();$("kardexIssues").replaceChildren();$("kardexLookup").hidden=false;void search();});
    $("kardexShowReport").addEventListener("click",()=>showDocument("report"));$("kardexShowSheet").addEventListener("click",()=>showDocument("sheet"));
    $("kardexStage").addEventListener("change",()=>{stageCode=$("kardexStage").value||null;note("","",$("kardexIssueStatus"));void loadRecord();});
    $("kardexDate").addEventListener("change",renderPanel);$("kardexWatermark").addEventListener("change",()=>setWatermark($("kardexWatermark").checked));
    $("kardexInstitution").addEventListener("click",()=>void institutionDialog());$("kardexPrograms").addEventListener("click",()=>void programsDialog());
    $("kardexStageYears").addEventListener("click",()=>yearsDialog());$("kardexPriorGrades").addEventListener("click",gradesDialog);
    for(const id of ["kardexSubjects","kardexFrequencies"])$(id).addEventListener("click",()=>void subjectsDialog());
    $("kardexStudentData").addEventListener("click",studentDialog);$("kardexAcademicData").addEventListener("click",()=>void academicDialog());
    $("kardexPersonalData").addEventListener("click",()=>{if(active&&opened&&studentId)window.PortalPersonalRecord?.requestStudent(studentId);});
    $("kardexIssue").addEventListener("click",()=>void issue());$("kardexPrintIssued").addEventListener("click",()=>{if(copy)void exportIssue(copy.id,"print");});
    $("kardexBack").addEventListener("click",()=>{copy=undefined;note("","",$("kardexIssueStatus"));renderPanel();});
    $("kardexConfig").addEventListener("click",event=>{if(event.target.closest("button,a"))$("kardexConfig").open=false;});
    $("kardexConfig").addEventListener("keydown",event=>{if(event.key==="Escape"&&$("kardexConfig").open){$("kardexConfig").open=false;$("kardexConfig").firstElementChild.focus();}});
    document.addEventListener("click",event=>{if(!$("kardexConfig").contains(event.target))$("kardexConfig").open=false;});
    // Dejar que el navegador termine de componer la hoja antes de restaurar la página.
    window.addEventListener("afterprint",()=>{const printed=$("kardexPrintRoot");if(printed)setTimeout(()=>{if($("kardexPrintRoot")===printed)cleanupPrint();},0);});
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
