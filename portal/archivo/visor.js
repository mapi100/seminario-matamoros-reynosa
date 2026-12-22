// Visor local de solo lectura. No usa cuentas, red ni almacenamiento del navegador.
(function () {
    "use strict";
    const data=JSON.parse(document.getElementById("datos").textContent);
    const list=document.querySelector("article"), search=document.querySelector("input");
    const tabs=[...document.querySelectorAll("nav button")];
    let tab=0;
    const students=Array.from(new Map(data.enrollments.map(r=>[r.student,r])).values());
    const teachers=Array.from(new Map(data.teachers.map(r=>[r.id,r])).values());
    document.querySelector("h1").textContent="Ciclo escolar "+data.year+" – "+(data.year+1);
    const count=(n,one,many)=>n+" "+(n===1?one:many);
    document.querySelector("header p").textContent=[
        count(students.length,"seminarista","seminaristas"),count(teachers.length,"profesor","profesores"),
        count(data.courses.length,"clase","clases")
    ].join(" · ");
    const clean=t=>t.normalize("NFD").replace(/[\u0300-\u036f]/g,"").toLowerCase();
    function add(parent,tag,text) {
        const node=document.createElement(tag);
        node.textContent=text;
        parent.append(node);
        return node;
    }
    function link(parent,path,label) {
        const a=add(parent,"a",label);
        a.href="./"+path;
        a.download="";
    }
    function draw() {
        list.replaceChildren();
        const query=clean(search.value.trim());
        const items=[students,teachers,data.courses,data.documents][tab];
        for (const r of items) {
            const label=r.name||r.path;
            const sub=(tab===0?[r.number,r.stage,r.semester?"Semestre "+r.semester:""]:[r.code,r.period,r.folio]).filter(Boolean).join(" · ");
            if (!clean(label+" "+sub).includes(query)) continue;
            if (tab===3) {
                const row=add(list,"div","");
                link(row,r.path,label);
                add(row,"small",sub || r.path);
                continue;
            }
            const box=add(list,"details","");
            const summary=add(box,"summary","");
            add(summary,"span",label.trim().split(/\s+/).slice(0,2).map(s=>s[0]).join("").toUpperCase());
            const name=add(summary,"div","");
            add(name,"strong",label);
            add(name,"small",sub);
            add(summary,"b",tab===0?"Ver historial ›":"Consultar ›");
            if (tab===0) {
                for (const e of data.enrollments.filter(x=>x.student===r.student)) {
                    add(box,"h3",e.subject+" · "+e.period);
                    add(box,"p",(e.active?"Inscripción vigente":"Baja")+" · Final "+e.final+
                        (e.extraLabel?" · Extraordinario "+e.extraLabel:""));
                    if (e.observation) add(box,"p",e.observation);
                }
                for (const doc of data.documents.filter(x=>x.student===r.student)) link(box,doc.path,doc.name);
            } else if (tab===1) {
                for (const t of data.teachers.filter(x=>x.id===r.id))
                    add(box,"p",t.subject+" · "+t.period+(t.active?"":" · Asignación inactiva"));
            } else {
                add(box,"p",data.teachers.filter(t=>t.course===r.id).map(t=>t.name).join(", ")||"Sin docente asignado");
                if (r.syllabus) add(box,"p",r.syllabus);
                for (const t of data.topics.filter(t=>t.course===r.id)) {
                    add(box,"h3",t.module+" · "+t.title);
                    add(box,"p",[t.text,t.url].filter(Boolean).join("\n"));
                }
                for (const t of data.tasks.filter(t=>t.course===r.id)) {
                    add(box,"h3",t.name);
                    add(box,"p",t.instructions);
                }
                for (const f of data.files.filter(t=>t.course===r.id)) link(box,f.local,f.label);
            }
        }
        if (!list.childElementCount) add(list,"p","Sin resultados.");
    }
    tabs.forEach((button,index)=>button.onclick=()=>{
        tab=index;
        tabs.forEach(b=>b.setAttribute("aria-pressed",String(b===button)));
        search.value="";
        search.placeholder=["Buscar por nombre o matrícula","Buscar profesor","Buscar por materia o periodo","Buscar informe o folio"][index];
        draw();
    });
    search.oninput=draw;
    tabs[0].click();
})();
