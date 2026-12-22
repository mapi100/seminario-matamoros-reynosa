(function () {
    "use strict";
    const base=new URL(".",document.currentScript.src);
    const grade=value=>window.PortalGradeScale.format(value)||"Pendiente";
    const safe=name=>String(name||"archivo").normalize("NFD").replace(/[\u0300-\u036f]/g,"")
        .replace(/[^A-Za-z0-9_-]+/g,"_").slice(0,50);
    const status=active=>active?"Vigente":"Baja";
    function csv(rows) {
        function cell(value) {
            let text=String(value??"");
            if (/^\s*[=+@\-]/.test(text)) text="'"+text;
            return '"'+text.replaceAll('"','""')+'"';
        }
        return "\uFEFF"+rows.map(row=>row.map(cell).join(",")).join("\r\n");
    }
    async function resource(path,signal) {
        const res=await fetch(new URL(path,base),{signal});
        if (!res.ok) throw new Error("Recurso no disponible");
        return res;
    }
    function dataURL(blob) {
        return new Promise((resolve,reject)=>{
            const reader=new FileReader();
            reader.onload=()=>resolve(reader.result);
            reader.onerror=()=>reject(reader.error);
            reader.readAsDataURL(blob);
        });
    }
    async function recordPDF(record,year) {
        await window.PortalReportPDF.load();
        const doc=new window.jspdf.jsPDF({unit:"pt",format:"letter",compress:true,putOnlyUsedFonts:true});
        doc.addFileToVFS("LiberationSans.ttf",window.PortalReportPDFAssets.regular);
        doc.addFont("LiberationSans.ttf","ReportSans","normal");
        doc.setFont("ReportSans","normal");
        let y=46;
        function line(text,size=11) {
            doc.setFontSize(size);
            for (const part of doc.splitTextToSize(text,515)) {
                if (y>742) { doc.addPage(); y=46; }
                doc.text(part,46,y);
                y+=size+6;
            }
        }
        line("Seminario Diocesano San José · Matamoros-Reynosa",15);
        line("Kardex · Extracto del ciclo "+year+" – "+(year+1),19);
        line("Copia de consulta sin validez oficial. Solo incluye las materias de este ciclo.");
        y+=16;
        line([record.name,record.number].filter(Boolean).join(" · "),14);
        line([record.folio,record.kind==="final"?"Final":"Parcial",new Date(record.issued_at)
            .toLocaleDateString("es-MX",{timeZone:"America/Matamoros"})].join(" · "));
        y+=12;
        line("Periodo   /   Materia   /   Calificación sobre 10",12);
        for (const r of record.rows) line([r.period,r.code+" · "+r.subject,grade(r.score)].join("   /   "));
        return doc.output("blob");
    }

    function plan(d,signal) {
        const files=[],documents=[];
        const add=(group,name,read)=>files.push({group,name,read});
        const sheet=(group,path,label,rows)=>{
            add(group,path,()=>csv(rows));
            documents.push({name:label,path});
        };
        const enrolled=new Map(d.enrollments.map(r=>[r.id,r]));
        const tasks=new Map(d.tasks.map(r=>[r.id,r]));
        const courses=new Map(d.courses.map((r,i)=>[r.id,(i+1)+"-"+safe(r.name)+"-"+safe(r.period)]));
        const students=[...new Map(d.enrollments.map(r=>[r.student,r])).values()];
        const enrollment=e=>[e.number,e.name,e.period,e.code,e.subject];
        const headers=["Matrícula","Seminarista","Periodo","Código","Materia"];
        add(0,"01-Resumen/Datos.json",()=>JSON.stringify(d,null,2));
        add(0,"01-Resumen/LEEME.txt",()=>[
            "Seminario de Matamoros-Reynosa · "+d.year+"-"+(d.year+1),"Corte: "+d.created,
            "Extrae la carpeta completa y abre ABRIR-ARCHIVO.html sin conexión.",
            "El ZIP contiene información confidencial. Guárdalo en una unidad cifrada.",
            "Los CSV se abren en Excel como UTF-8 con separador coma. Las notas visibles están sobre 10.",
            "Datos.json conserva los valores de origen, con calificaciones académicas sobre 100 y boletas sobre 10.",
            "Solo notas publicadas. Pendiente no equivale a cero. Los kardex son extractos de documentos emitidos.",
            "Sin expedientes personales, credenciales ni borradores de notas. Los enlaces externos requieren conexión.",
            "El inventario no se cuenta a sí mismo. Este archivo de consulta no restaura Supabase."
        ].join("\r\n"));
        sheet(0,"01-Resumen/Seminaristas.csv","Directorio de seminaristas",
            [["Matrícula","Nombre"],...students.map(r=>[r.number,r.name])]);
        sheet(0,"01-Resumen/Docentes.csv","Asignaciones docentes",
            [["Profesor","Periodo","Materia","Estado"],...d.teachers.map(r=>[r.name,r.period,r.subject,status(r.active)])]);
        sheet(0,"01-Resumen/Avisos.csv","Anuncios publicados",
            [["Fecha","Clase","Título","Texto"],...d.announcements.map(r=>[r.date,courses.get(r.course)||"General",r.title,r.text])]);
        sheet(1,"02-Calificaciones/Finales.csv","Inscripciones y finales",
            [[...headers,"Etapa","Semestre","Inscripción","Final / 10","Extra / 10","Observación"],
                ...d.enrollments.map(r=>[...enrollment(r),r.stage,r.semester,status(r.active),grade(r.score),
                    r.extra==null?"":grade(r.extra),r.observation])]);
        sheet(1,"02-Calificaciones/Categorias.csv","Calificaciones por categoría",
            [[...headers,"Categoría","Nota / 10"],...d.categories.map(r=>[...enrollment(enrolled.get(r.enrollment)),
                ({tasks:"Tareas",exams:"Exámenes",participation:"Participación",projects:"Proyectos"})[r.category]||r.category,grade(r.score)])]);
        sheet(1,"02-Calificaciones/Actividades.csv","Calificaciones de actividades",
            [[...headers,"Actividad","Nota / 10","Comentarios"],...d.grades.map(r=>[...enrollment(enrolled.get(r.enrollment)),
                tasks.get(r.task).name,grade(r.score),r.feedback])]);

        for (const [kind,issues] of [["Boleta",d.reports],["Kardex",d.records]]) {
            for (const r of issues) {
                const person=r.snapshot?.student?.full_name||r.name;
                const path="03-Documentos/"+kind+"-"+safe(person)+"-"+safe(r.folio)+"-"+r.id+".pdf";
                documents.push({path,student:r.student,folio:r.folio,name:kind+" · "+person+" · "+r.folio});
                add(2,path,()=>kind==="Boleta"?window.PortalReportPDF.pdf(r):recordPDF(r,d.year));
            }
        }
        sheet(3,"04-Cursos/Temas.csv","Material didáctico",
            [["Clase","Módulo","Tema","Texto","Enlace","Publicado"],...d.topics.map(t=>[courses.get(t.course),t.module,t.title,t.text,t.url,t.published?"Sí":"No"])]);
        sheet(3,"04-Cursos/Tareas.csv","Tareas asignadas",
            [["Clase","Tarea","Instrucciones","Fecha límite","Publicada"],...d.tasks.map(t=>[courses.get(t.course),t.name,t.instructions,t.due,t.published?"Sí":"No"])]);
        sheet(3,"04-Cursos/Entregas.csv","Entregas",
            [[...headers,"Actividad","Fecha","Texto","Enlace"],...d.submissions.map(r=>[...enrollment(enrolled.get(r.enrollment)),
                tasks.get(r.task).name,r.date,r.text,r.url])]);
        const attachments=d.files.map((f,index)=>{
            const ext=f.path.split(".").pop().toLowerCase();
            if (!["pdf","doc","docx","ppt","pptx","xls","xlsx","rtf","txt","jpg","jpeg","png","webp","zip"].includes(ext)
                || !["portal-coursework","portal-content"].includes(f.bucket) || !courses.has(f.course)) throw new Error("Adjunto inválido");
            const label=f.enrollment?enrolled.get(f.enrollment).name+" · "+tasks.get(f.task).name+" · "+f.name:f.name;
            const local="04-Cursos/"+courses.get(f.course)+"/"+(f.enrollment?"Entregas":"Material")+"/"+
                (index+1)+"-"+safe(label)+"."+ext;
            add(3,local,async()=>{
                signal.throwIfAborted();
                const result=await window.PortalAuth.getClient().storage.from(f.bucket).download(f.path,{}, {signal});
                if (result.error || result.data?.size!==f.size) throw new Error("Adjunto incompleto");
                return result.data;
            });
            return {course:f.course,label,local};
        });
        sheet(3,"04-Cursos/Adjuntos.csv","Índice de adjuntos",
            [["Nombre","Ruta"],...attachments.map(f=>[f.label,f.local])]);

        const view={year:d.year,courses:d.courses,teachers:d.teachers,tasks:d.tasks,topics:d.topics,documents,files:attachments,
            enrollments:d.enrollments.map(e=>({...e,final:grade(e.score),extraLabel:e.extra==null?"":grade(e.extra)}))};
        add(4,"ABRIR-ARCHIVO.html",async()=>{
            const template=await (await resource("archivo/visor.html",signal)).text();
            if (!template.includes("ARCHIVE_DATA")) throw new Error("Visor incompleto");
            const campus=await dataURL(await (await resource("../images/seminario_altura.jpg",signal)).blob());
            const logo=await dataURL(await (await resource("../apple-touch-icon.png",signal)).blob());
            const style=(await (await resource("archivo/visor.css",signal)).text()).replace("campus.jpg",campus);
            const source=await (await resource("archivo/visor.js",signal)).text();
            const css=await dataURL(new Blob([style],{type:"text/css;charset=utf-8"}));
            const js=await dataURL(new Blob([source],{type:"text/javascript;charset=utf-8"}));
            return template.replace("ARCHIVE_STYLE",css).replace("ARCHIVE_SCRIPT",js).replace("ARCHIVE_LOGO",logo)
                .replace("ARCHIVE_DATA",()=>JSON.stringify(view).replaceAll("<","\\u003c"));
        });
        return files;
    }
    window.PortalArchiveFiles=Object.freeze({plan});
})();
