(function () {
    "use strict";
    const $ = id => document.getElementById(id);
    const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
    const section = $("personalRecordSection"), form = $("personalForm");
    const groups = [
        {title:"Identificación",help:"Usa el nombre que aparece en tus documentos. La CURP y el nacimiento se comparten con tu kardex; no se validan ante RENAPO desde el portal.",fields:[
            ["full_name","Nombre completo",160,"text","name"], ["curp","CURP",18,"text","off"], ["birth_date","Fecha de nacimiento",10,"date","bday"],
            ["birth_place","Lugar de nacimiento (como aparece en la ficha)",160], ["birth_country","País de nacimiento",100], ["birth_state","Estado de nacimiento",100], ["birth_city","Municipio / ciudad de nacimiento",100],
            ["nationality","Nacionalidad",100]]},
        {title:"Contacto",help:"El correo de acceso identifica tu cuenta y se muestra como referencia. Un correo de contacto adicional no cambia tu cuenta ni tu contraseña.",fields:[
            ["home_phone","Teléfono de casa",80], ["social_profiles","Facebook y otras redes sociales",500], ["phone","Teléfono personal con lada",40,"tel","tel"], ["alternate_phone","Teléfono alternativo (opcional)",40,"tel"], ["contact_email","Correo de contacto adicional (opcional)",320,"email"]]},
        {title:"Domicilio",help:"Registra el domicilio donde pueden localizar a tu familia o a ti fuera del Seminario.",fields:[
            ["street","Calle",180,"text","address-line1"], ["exterior_number","Número exterior",20], ["interior_number","Número interior (opcional)",20],
            ["neighborhood","Colonia / localidad",100,"text","address-line2"], ["postal_code","Código postal",16,"text","postal-code"],
            ["city","Municipio / ciudad",100,"text","address-level2"], ["state","Estado / provincia",100,"text","address-level1"], ["country","País",100,"text","country-name"]]},
        {title:"Familia y emergencias",help:"Indica a quién debemos contactar en caso de emergencia. Los datos de madre y padre son opcionales; el contacto de emergencia puede ser otra persona de confianza.",fields:[
            ["emergency_name","Nombre del contacto de emergencia",160], ["emergency_relationship","Parentesco / relación",80], ["emergency_phone","Teléfono de emergencia con lada",40,"tel"],
            ["mother_name","Nombre de la madre o tutora (opcional)",160], ["mother_phone","Teléfono de la madre (opcional)",40,"tel"],
            ["father_name","Nombre del padre o tutor (opcional)",160], ["father_phone","Teléfono del padre (opcional)",40,"tel"]]},
        {title:"Formación previa",help:"Esta información ayuda a Control Escolar a completar tu expediente. Las materias, programas y calificaciones oficiales se administran por separado.",fields:[
            ["registration_course","Curso indicado en la ficha de inscripción",80], ["home_zone","Zona pastoral",160], ["home_deanery","Decanato indicado en la ficha",200], ["home_diocese","Diócesis de origen",160], ["home_parish","Parroquia de origen",160], ["previous_school","Escuela de procedencia",200],
            ["previous_level","Último nivel de estudios",80], ["previous_qualification","Certificado / título obtenido (si corresponde)",160], ["previous_graduation_year","Año de egreso (si corresponde)",4]]},
        {title:"Datos escolares",help:"Estos datos se consultan desde tus inscripciones y el kardex. Control Escolar administra la matrícula, el ingreso, el egreso y la clasificación de las materias.",fields:[]},
        {title:"Seguro médico",help:"Información de cobertura. Puedes adjuntar la constancia en Archivos.",fields:[["medical_coverage","¿Cuentas con seguridad médica?",80],["medical_provider","Tipo de seguro o institución",160]]},
        {title:"Archivos",help:"Guarda tus boletas de sacramentos, certificados de formación previa y seguro médico como PDF privados.",fields:[],files:true}
    ];
    let profile, recheck, opened=false, generation=0, operation=0, currentRoute, target, record, tab=0, offset=0, pendingTarget;
    let filesHost;
    let dirty=false, saving=false, uncertain=false, staleDraft=false, baseline, resume;
    const controllers = new Set(), inputs = new Map(), panels = [], tabs = [];
    const create = (tag,text,className) => {const n=document.createElement(tag);if(text!==undefined&&text!==null)n.textContent=String(text);if(className)n.className=className;return n;};
    const control = () => profile?.role === "control_escolar";
    const fmtDate = value => value ? new Intl.DateTimeFormat("es-MX",{dateStyle:"medium"}).format(new Date(value.length===10?value+"T12:00:00":value)) : "Sin registrar";
    const student = () => profile?.role === "student";
    const picker = $("studentPicker");
    const pickerLabel = picker.querySelector("summary");
    const pending = $("personalPending");
    const studentHelp = [
        "Usa tu nombre oficial.",
        "El correo adicional no modifica tu acceso.",
        "Domicilio fuera del Seminario.",
        "El contacto puede ser cualquier persona de confianza.",
        "",
        "Administrados por Control Escolar.",
        "Adjunta tu constancia en Archivos.",
        "Hasta 10 PDF de 5 MB cada uno."
    ];
    const studentLabels = {
        birth_place:"Lugar de nacimiento", birth_city:"Municipio o ciudad de nacimiento",
        social_profiles:"Redes sociales", phone:"Celular con lada", contact_email:"Correo adicional (opcional)",
        emergency_name:"Contacto de emergencia", emergency_phone:"Teléfono con lada", emergency_relationship:"Parentesco o relación",
        registration_course:"Curso de inscripción", home_deanery:"Decanato",
        medical_coverage:"¿Tienes seguro médico?", medical_provider:"Institución o tipo de seguro",
        previous_qualification:"Certificado o título (si aplica)", previous_graduation_year:"Año de egreso (si aplica)"
    };
    let successTimer;
    function note(text,type="") {
        clearTimeout(successTimer);
        $("personalStatus").textContent=text;
        $("personalStatus").className="control-message"+(type?" "+type:"");
        if (student() && type==="success") successTimer=setTimeout(()=>note(""),4000);
    }
    function pendingLabel() {
        pending.querySelector("summary").textContent = student()
            ? (pending.open ? "Ocultar pendientes" : "Ver pendientes")
            : "Ver datos sugeridos pendientes";
    }
    pending.addEventListener("toggle",pendingLabel);

    function setupView() {
        const compact = student();
        $("studentDetails").hidden = !compact;
        $("studentSections").hidden = !compact;
        $("personalReload").querySelector("span").textContent = compact ? "Recargar" : "Actualizar datos";
        $("personalRecordTitle").textContent = compact ? "Datos personales" : "Expedientes de seminaristas";
        $("personalPrevious").textContent = compact ? "← Anterior" : "Anterior";
        $("personalNext").textContent = compact ? "Siguiente →" : "Siguiente sección";
        pendingLabel();
    }
    function resetSummary() {
        // El expediente de Control Escolar mantiene el resumen dentro de su editor.
        if ($("personalSummary").parentElement !== $("personalEditor")) {
            $("personalEditor").prepend($("personalSummary"));
        }
        pending.open=false;
        picker.open=false;
    }
    function renderSummary() {
        const {student:person,school,review,completion} = record;
        const number = school.student_number || "Matrícula pendiente";
        $("personalStudentName").textContent = person.full_name;
        window.PortalAvatars?.summary(person);
        $("personalActive").hidden = !student();
        $("personalActive").textContent = person.active ? "Activo" : "Inactivo";
        $("personalAccount").textContent = (student() ? "Seminarista" : person.active ? "Seminarista activo" : "Seminarista inactivo · expediente conservado") + " · " + number;
        const state = $("personalReviewState");
        const reviewed = "Revisado por Control Escolar" + (review.reviewer ? " · " + review.reviewer : "") + " · " + fmtDate(review.reviewed_at);
        state.textContent = review.reviewed ? (student() ? "Revisado" : reviewed)
            : record.updated_at ? (student() ? "Pendiente de revisión" : "Pendiente de revisión por Control Escolar") : "Por completar";
        state.classList.toggle("reviewed",review.reviewed);
        state.title = student() && review.reviewed ? reviewed : "";
        $("personalProgressText").textContent = student() ? completion.completed+" de 9 datos básicos" : "Datos básicos guardados: "+completion.completed+" de 9";
        $("personalProgress").value=completion.completed;
        $("personalMissing").replaceChildren(...completion.missing.map(label=>create("li",label)));
        pending.hidden = student() && !completion.missing.length;
        if(!completion.missing.length)$("personalMissing").append(create("li","Los datos básicos sugeridos están capturados."));
        if (student()) $("studentDetails").before($("personalSummary"));
    }
    function button(text,action,className="back-link") {const n=create("button",text,className);n.type="button";n.addEventListener("click",action);return n;}
    function payload() {
        const values={full_name:"",curp:"",birth_date:"",details:{}};
        for (const [key,input] of inputs) {
            const value=input.value.trim();
            if (Object.hasOwn(values,key) && key!=="details") values[key]=value;
            else values.details[key]=value;
        }
        return values;
    }
    function remember() {
        if (!profile || !opened || !target || !record) return;
        resume={user:profile.id,role:profile.role,target,route:currentRoute,tab,token:record.token,values:dirty?payload():null};
    }
    function leave(preserve=false) {
        window.PortalPersonalFiles?.clear();filesHost=undefined;
        resetSummary();
        for (const detail of $("studentDetails").querySelectorAll("details")) detail.open=false;
        $("studentDetails").hidden=true;
        $("personalReviewState").removeAttribute("title");
        if (preserve) remember(); else resume=undefined;
        generation++;operation++;for(const c of controllers)c.abort();controllers.clear();
        opened=false;target=undefined;record=undefined;dirty=false;saving=false;uncertain=false;staleDraft=false;baseline=undefined;
        inputs.clear();panels.length=0;tabs.length=0;section.hidden=true;$("personalEditor").hidden=true;$("personalLookup").hidden=true;
        for(const id of ["personalGroups","personalTabs","personalStudents","personalMissing"])$(id).replaceChildren();
        for(const id of ["personalStudentName","personalAccount","personalActive","personalReviewState","personalProgressText"])$(id).textContent="";
        $("personalProgress").value=0;$("personalSearch").value="";note("");sync();
    }
    function clear(discard=false) {leave(!discard);profile=undefined;recheck=undefined;pendingTarget=undefined;if(discard)resume=undefined;}
    function forbidden(error) {
        if(error?.code!=="42501"&&![401,403].includes(error?.status))return false;
        const verify=recheck;clear(true);if(verify)void verify();return true;
    }
    function errorText(error) {
        if(["22023","PT409"].includes(error?.code)&&typeof error.message==="string"&&error.message.length<350)return window.PortalTerms.seminarian(error.message);
        if(["PGRST202","42883","42P01"].includes(error?.code))return "El expediente personal necesita instalarse en Supabase. Contacta al responsable del portal.";
        return "No se pudo consultar el expediente. Comprueba tu conexión y pulsa "+(student()?"Recargar.":"Actualizar datos.");
    }
    async function rpc(name,args) {
        const c=new AbortController();controllers.add(c);
        try {const result=await window.PortalAuth.getClient().rpc(name,args).retry(false).abortSignal(c.signal);if(result.error)throw {...result.error,status:result.status};if(!result.data||typeof result.data!=="object")throw new Error("Respuesta inválida");return result.data;}
        finally {controllers.delete(c);}
    }
    function valid(data,id) {
        return data?.student?.id===id&&uuid.test(id)&&typeof data.student.full_name==="string"&&typeof data.student.active==="boolean"&&data.identity&&data.details&&typeof data.details==="object"&&!Array.isArray(data.details)&&data.school&&Array.isArray(data.school.programs)&&/^[a-f0-9]{32}$/.test(data.token)&&Number.isSafeInteger(data.revision)&&data.revision>=0&&typeof data.review?.reviewed==="boolean"&&typeof data.can_review==="boolean"&&Array.isArray(data.completion?.missing)&&Number.isInteger(data.completion.completed)&&data.completion.total===9;
    }
    function acceptDiscard() {
        if(saving||window.PortalPersonalFiles?.isBusy()){note("Espera a que termine el guardado.");return false;}
        return !dirty||confirm("Tienes cambios sin guardar en el expediente. ¿Deseas descartarlos?");
    }
    function sync() {
        const fileBusy=window.PortalPersonalFiles?.isBusy();
        const locked=saving||fileBusy||uncertain||staleDraft;
        $("personalSave").disabled=locked||!record;$("personalSave").textContent=saving?"Guardando…":control()?"Guardar expediente":"Guardar";
        $("personalReload").disabled=saving||fileBusy;$("personalChooseOther").disabled=saving||fileBusy;$("personalMarkReviewed").disabled=saving||fileBusy||dirty||uncertain||staleDraft||!record||record.review.reviewed;
        $("personalDirty").textContent=uncertain?"Guardado sin confirmar":dirty?"Cambios sin guardar":student()?"✓ Guardado":"Datos guardados";
        $("personalDirty").classList.toggle("dirty",dirty||uncertain);
        $("personalDirty").parentElement.hidden=student() && !dirty && !uncertain && (groups[tab].files || !groups[tab].fields.length);
        $("personalSave").hidden=Boolean(groups[tab].files) || (student() && !groups[tab].fields.length && !dirty);
        for(const input of inputs.values())input.disabled=saving;
        form.setAttribute("aria-busy",String(saving));
    }
    function age() {
        const value=inputs.get("birth_date")?.value,output=$("personalAge");if(!output)return;
        const today=record?.identity.age_as_of;
        if(!value||!today||value>today){output.textContent="Se calcula con la fecha de nacimiento";return;}
        const [by,bm,bd]=value.split("-").map(Number),[ty,tm,td]=today.split("-").map(Number);
        output.textContent=(ty-by-(tm<bm||tm===bm&&td<bd?1:0))+" años"+(student()?"":" · al "+fmtDate(today));
    }
    function selectTab(index,focus=false) {
        tab=Math.max(0,Math.min(groups.length-1,index));
        for(let i=0;i<tabs.length;i++){const selected=i===tab;tabs[i].setAttribute("aria-selected",String(selected));tabs[i].tabIndex=selected?0:-1;panels[i].hidden=!selected;}
        $("personalPrevious").hidden=tab===0;$("personalNext").hidden=tab===groups.length-1;
        picker.open=false;
        if (student()) {
            $("studentStep").textContent="Sección "+(tab+1)+" de "+groups.length;
            pickerLabel.textContent=groups[tab].title;
            for (const [i,choice] of Array.from($("studentChoices").children).entries()) {
                choice.setAttribute("aria-current",String(i===tab));
            }
        }
        $("personalSaveHelp").textContent=groups[tab]?.files?"Los PDF se guardan con Subir PDF. Los datos de otras secciones se guardan por separado.":"Puedes completar la información poco a poco.";
        if(groups[tab]?.files&&filesHost)window.PortalPersonalFiles?.mount(filesHost,{compact:student(),studentId:target,onBusy:sync,onForbidden:()=>forbidden({code:"42501"})});
        sync();
        if(focus) {
            if (!student()) return tabs[tab]?.focus();
            const destination = pickerLabel.getClientRects().length ? pickerLabel : tabs[tab];
            destination.focus({preventScroll:true});
            destination.scrollIntoView({block:"center",inline:"nearest"});
        }
    }
    function addField(container,definition) {
        const [key,label,max,type="text",autocomplete="off"]=definition;
        const group=create("label",student() ? (studentLabels[key] || label) : label,"personal-field"),id="personal-"+key;group.htmlFor=id;
        const input=create("input");input.id=id;input.name=key;input.autocomplete=autocomplete;input.type=type;input.maxLength=max;
        if(key==="full_name")input.required=true;
        if(key==="birth_date"){input.max=record.identity.age_as_of;input.min=String(Number(record.identity.age_as_of.slice(0,4))-120)+record.identity.age_as_of.slice(4);}
        if(key==="curp"){input.pattern="[A-Z][AEIOUX][A-Z]{2}[0-9]{6}[HM][A-Z]{5}[A-Z0-9][0-9]";input.spellcheck=false;input.autocapitalize="characters";input.addEventListener("input",()=>{input.value=input.value.toUpperCase();});}
        if(key==="previous_graduation_year"){input.inputMode="numeric";input.pattern="[0-9]{4}";}
        input.value=key==="full_name"?record.student.full_name:key==="curp"||key==="birth_date"?record.identity[key]||"":record.details[key]||"";
        group.append(input);container.append(group);inputs.set(key,input);
        if(key==="curp" && student())input.placeholder="Puedes completarla después";
        else if(key==="curp")group.append(create("small","Si todavía no la conoces, puedes dejarla pendiente y completar los demás datos."));
    }
    function readonly(container,label,value,id) {
        const group=create("div",undefined,"personal-field");group.append(create("span",label));const out=create("output",value||"Sin registrar");if(id)out.id=id;group.append(out);container.append(group);return out;
    }
    function render() {
        window.PortalPersonalFiles?.clear();filesHost=undefined;
        inputs.clear();panels.length=0;tabs.length=0;$("personalTabs").replaceChildren();$("personalGroups").replaceChildren();
        renderSummary();
        for(let i=0;i<groups.length;i++) {
            const group=groups[i],t=button(group.title,()=>selectTab(i)),panel=create("fieldset",undefined,"personal-tabpanel"),fields=create("div",undefined,"personal-fields");
            t.id="personalTab"+i;t.setAttribute("role","tab");t.setAttribute("aria-controls","personalPanel"+i);
            panel.id="personalPanel"+i;panel.setAttribute("role","tabpanel");panel.setAttribute("aria-labelledby",t.id);panel.append(create("legend",group.title),create("p",student()?studentHelp[i]:group.help,"personal-group-help"),fields);
            for(const field of group.fields)addField(fields,field);
            if(group.files){filesHost=create("div",undefined,"personal-files-host");fields.append(filesHost);}
            if(i===0)readonly(fields,student()?"Edad":"Edad calculada",null,"personalAge");
            if(i===1)readonly(fields,student()?"Correo de acceso":"Correo de acceso · no se modifica aquí",record.student.login_email);
            if(group.title==="Datos escolares"){readonly(fields,"Matrícula",record.school.student_number);if(control())fields.append(button("Editar matrícula",()=>void editNumber()));readonly(fields,"Fecha de ingreso",fmtDate(record.school.entered_on));readonly(fields,"Fecha de egreso",fmtDate(record.school.completed_on));readonly(fields,student()?"Inscripciones":"Inscripciones en el historial",String(record.school.enrollments));
                const trajectory=create("div",undefined,"personal-readonly");trajectory.append(create("strong","Etapas y semestres por periodo"));for(const r of record.school.formation_history||[])trajectory.append(create("p",r.period_name+" · "+r.stage_name+" · Semestre "+r.semester+" de "+r.semesters));if(!record.school.formation_history?.length)trajectory.append(create("p","Control Escolar todavía no ha asignado tu etapa y semestre."));fields.append(trajectory);
                const programs=create("div",undefined,"personal-readonly");programs.append(create("strong",student() && record.school.programs.length===1?"Programa":"Programas vinculados"));for(const p of record.school.programs)programs.append(create("p",p.name+" · "+p.plan_name));if(!record.school.programs.length)programs.append(create("p","Control Escolar todavía no ha clasificado tus inscripciones por programa."));fields.append(programs);
                if(control())fields.append(button("Abrir kardex de este seminarista",()=>window.PortalKardex?.requestStudent(target)));else fields.append(button("Mis cursos →",()=>{location.hash="mis-materias";}));}
            tabs.push(t);panels.push(panel);$("personalTabs").append(t);$("personalGroups").append(panel);
        }
        baseline=JSON.stringify(payload());dirty=false;uncertain=false;staleDraft=false;$("personalReviewTools").hidden=!control();$("personalEditor").hidden=false;$("personalLookup").hidden=true;$("personalChooseOther").hidden=!control();age();selectTab(tab);
    }
    async function load(id,restore,reloading=false) {
        resetSummary();
        if(!profile||!opened||!uuid.test(id))return;window.PortalPersonalFiles?.clear();filesHost=undefined;const g=generation,op=++operation;target=id;record=undefined;dirty=false;uncertain=false;staleDraft=false;inputs.clear();panels.length=0;tabs.length=0;$("personalGroups").replaceChildren();$("personalTabs").replaceChildren();$("personalEditor").hidden=true;note("Consultando expediente…");sync();
        try {const data=await rpc("portal_student_record_read",{p_resource:"record",p_student:id});if(!profile||!opened||g!==generation||op!==operation)return;if(!valid(data,id)||data.can_review!==control())throw new Error("Expediente inválido");record=data;render();
            if(restore?.values){for(const [key,input] of inputs)input.value=Object.hasOwn(restore.values,key)?restore.values[key]:restore.values.details[key]||"";dirty=JSON.stringify(payload())!==baseline;staleDraft=dirty&&restore.token!==record.token;tab=restore.tab;selectTab(tab);age();sync();note(staleDraft?"Tu borrador se conservó, pero el expediente cambió. Copia los cambios que necesites y actualiza antes de guardar.":dirty?"Se conservaron tus cambios sin guardar al volver al portal.":"El expediente ya contiene los datos de tu borrador.",staleDraft?"error":"");}
            else if (student() && !reloading) note("");
            else note("Expediente actualizado.","success");
            resume=undefined;
        } catch(error){if(profile&&g===generation&&op===operation&&!forbidden(error))note(errorText(error),"error");}
    }
    async function search(reset=true) {
        if(!profile||!opened||!control())return;const g=generation,op=++operation;if(reset){offset=0;$("personalStudents").replaceChildren();}$("personalMore").disabled=true;note("Buscando seminaristas…");
        try {const data=await rpc("portal_student_record_read",{p_resource:"students",p_search:$("personalSearch").value.trim(),p_offset:offset,p_limit:30});if(!profile||!opened||g!==generation||op!==operation)return;if(!Array.isArray(data.items)||data.items.length>30||typeof data.has_more!=="boolean")throw new Error("Lista inválida");
            for(const p of data.items){if(!uuid.test(p.id)||typeof p.full_name!=="string")throw new Error("Seminarista inválido");const li=create("li"),info=create("div");info.append(create("strong",p.full_name),create("p",(p.student_number||"Matrícula pendiente")+" · "+(p.active?"Activo":"Inactivo")));li.append(info,button("Abrir expediente",()=>{if(acceptDiscard()){tab=0;void load(p.id);}}));$("personalStudents").append(li);}
            offset+=data.items.length;$("personalMore").hidden=!data.has_more;note(offset?offset+" seminaristas mostrados.":"No hay seminaristas que coincidan.");
        } catch(error){if(profile&&g===generation&&op===operation&&!forbidden(error))note(errorText(error),"error");}
        finally {if(g===generation&&op===operation)$("personalMore").disabled=false;}
    }
    function validation() {
        for(const [key,input] of inputs)if(!input.checkValidity()){selectTab(groups.findIndex(group=>group.fields.some(field=>field[0]===key)));input.reportValidity();return false;}
        return true;
    }
    async function editNumber() {
        if(!control()||!record||!acceptDiscard())return;
        const number=prompt("Matrícula de "+record.student.full_name+". Deja vacío si está pendiente.",record.school.student_number||"");
        if(number===null)return;if(number.trim().length>40){note("La matrícula admite hasta 40 caracteres.","error");return;}
        const g=generation,op=operation,id=target;saving=true;sync();note("Guardando matrícula…");
        try {const data=await rpc("portal_student_number_save",{p_student:id,p_token:record.token,p_number:number.trim()});
            if(!profile||g!==generation||op!==operation)return;if(data.saved!==true||!valid(data,id)||data.can_review!==true)throw new Error("Guardado sin confirmar");record=data;render();note("Matrícula guardada y vinculada al kardex.","success");
        }catch(error){if(profile&&g===generation&&op===operation&&!forbidden(error)){uncertain=true;note(["22023","PT409"].includes(error?.code)?window.PortalTerms.seminarian(error.message):"No se confirmó el cambio. Actualiza para comprobar la matrícula antes de repetir.","error");}}
        finally{if(g===generation&&op===operation){saving=false;sync();}}
    }
    async function mutate(review=false) {
        if(!profile||!opened||!record||saving||window.PortalPersonalFiles?.isBusy()||uncertain||staleDraft||review&&!control()||!review&&!validation())return;
        if(review&&dirty){note("Guarda tus cambios antes de marcar el expediente como revisado.","error");return;}
        const g=generation,op=operation,id=target;const args={p_student:id,p_token:record.token};if(!review)args.p_data=payload();saving=true;sync();note(review?"Registrando revisión…":"Guardando datos…");
        try {const data=await rpc(review?"portal_student_record_review":"portal_student_record_save",args);if(!profile||!opened||g!==generation||op!==operation)return;if(data.saved!==true||!valid(data,id)||data.can_review!==control())throw new Error("Guardado sin confirmar");record=data;render();
            window.dispatchEvent(new CustomEvent("portal-personal-updated",{detail:{id:target,full_name:data.student.full_name}}));note(student()?"Datos guardados.":review?"Control Escolar marcó los datos actuales como revisados.":"Datos guardados y vinculados a tu expediente y kardex. Los documentos ya emitidos conservan su contenido original.","success");
        } catch(error){if(!profile||g!==generation||op!==operation||forbidden(error))return;if(["22023","PT409"].includes(error?.code)){if(error.code==="PT409")staleDraft=true;note(errorText(error),"error");if(error.code==="22023"&&/CURP|nacimiento|fecha/i.test(error.message))selectTab(0);}else{uncertain=true;note(student()?"No se pudo confirmar el guardado. Tus campos se conservan. Pulsa Recargar antes de repetir.":"No se pudo confirmar el guardado. Tus campos se conservan. Pulsa Actualizar datos para comprobar lo que quedó guardado antes de repetir la operación.","error");}}
        finally {if(g===generation&&op===operation){saving=false;sync();}}
    }
    function navigate(route) {
        const allowed=profile&&(profile.role==="student"&&route==="mi-perfil"||control()&&route==="expedientes");
        if(!allowed){if(opened)leave();return;}
        if(opened)return;opened=true;currentRoute=route;section.hidden=false;setupView();
        $("personalRecordIntro").textContent=control()?"Consulta y revisa el expediente vinculado a cada seminarista, sus inscripciones y su kardex.":"Completa tus datos por secciones. Puedes guardar aunque falte información.";
        const restore=resume?.route===route?resume:undefined;tab=restore?.tab||0;
        if(control()) {if(pendingTarget||restore?.target){const id=pendingTarget||restore.target;pendingTarget=undefined;void load(id,restore?.target===id?restore:undefined);}else{$("personalLookup").hidden=false;$("personalChooseOther").hidden=true;void search();}}
        else void load(profile.id,restore);
    }
    groups.forEach((group,index)=>{
        $("studentChoices").append(button(group.title,()=>selectTab(index,true),"student-choice"));
    });
    picker.addEventListener("keydown",event=>{
        if (event.key==="Escape" && picker.open) {
            picker.open=false;
            pickerLabel.focus();
        }
    });
    for (const event of ["pointerdown","focusin"]) {
        document.addEventListener(event,e=>{if(picker.open && !picker.contains(e.target)) picker.open=false;});
    }
    form.addEventListener("input",()=>{if(!record)return;dirty=JSON.stringify(payload())!==baseline;age();sync();});
    form.addEventListener("submit",event=>{event.preventDefault();void mutate();});
    $("personalMarkReviewed").addEventListener("click",()=>void mutate(true));
    $("personalPrevious").addEventListener("click",()=>selectTab(tab-1,true));$("personalNext").addEventListener("click",()=>selectTab(tab+1,true));
    $("personalTabs").addEventListener("keydown",event=>{if(!["ArrowLeft","ArrowRight","Home","End"].includes(event.key))return;event.preventDefault();selectTab(event.key==="Home"?0:event.key==="End"?groups.length-1:tab+(event.key==="ArrowRight"?1:-1),true);});
    $("personalSearchForm").addEventListener("submit",event=>{event.preventDefault();void search();});$("personalMore").addEventListener("click",()=>void search(false));
    $("personalReload").addEventListener("click",()=>{if(!acceptDiscard())return;resume=undefined;if(target)void load(target,undefined,true);else void search();});
    $("personalChooseOther").addEventListener("click",()=>{if(!acceptDiscard())return;window.PortalPersonalFiles?.clear();filesHost=undefined;operation++;record=undefined;target=undefined;dirty=false;inputs.clear();$("personalGroups").replaceChildren();$("personalEditor").hidden=true;$("personalLookup").hidden=false;$("personalChooseOther").hidden=true;void search();});
    window.addEventListener("beforeunload",event=>{if(opened&&(dirty||saving||window.PortalPersonalFiles?.isBusy())){event.preventDefault();event.returnValue="";}});
    window.PortalPersonalRecord=Object.freeze({clear,navigate,discardDraft(){resume=undefined;},canNavigate(route){return !opened||route===currentRoute||acceptDiscard();},show(value,verify){clear();if(resume&&(resume.user!==value.id||resume.role!==value.role))resume=undefined;profile=["student","control_escolar"].includes(value.role)?value:undefined;recheck=verify;$("personalProfileLink").textContent=value.role==="student"?"Mis datos personales":value.role==="professor"?"Mi perfil":"Ver mi perfil";if(!profile)resume=undefined;},requestStudent(id){if(!control()||!uuid.test(id)||!acceptDiscard())return;if(opened){tab=0;void load(id);}else{pendingTarget=id;location.hash="expedientes";}}});
})();
