(function () {
    "use strict";
    const root=document.getElementById("archive");
    const groups=[
        ["Resumen del ciclo","Directorios, avisos y datos académicos"],
        ["Calificaciones e inscripciones","Finales, actividades y categorías publicadas"],
        ["Boletas y kardex","Boletas emitidas y extractos del ciclo en PDF"],
        ["Cursos y materias","Materiales, tareas y entregas"],
        ["Consulta sin internet","Visor local y recursos"]
    ];
    const icons={
        down:"M12 3v12m-5-5 5 5 5-5M4 16v4h16v-4",
        check:"M5 12l4 4L19 6",
        safe:"M12 2l8 3v6q0 7-8 11Q4 18 4 11V5ZM8 11l3 3 5-5",
        folder:"M2 5h8l2 2h10v13H2ZM2 10h20",
        drive:"M3 14l3-10h12l3 10v6H3ZM3 14h18M7 17h1m3 0h1",
        db:"M4 6a8 3 0 1 0 16 0a8 3 0 1 0 -16 0M4 6v12a8 3 0 0 0 16 0V6M4 12a8 3 0 0 0 16 0",
        right:"M9 6l6 6-6 6",back:"M20 12H4m6-6-6 6 6 6",
        lock:"M5 10h14v11H5ZM8 10V7a4 4 0 0 1 8 0m-4 11v3"
    };
    const icon=k=>'<svg aria-hidden="true" viewBox="0 0 24 24"><path d="'+icons[k]+'"/></svg>';
    const escape=s=>String(s).replaceAll("&","&amp;").replaceAll("<","&lt;").replaceAll(">","&gt;");
    const cycle=y=>y+" – "+(y+1);
    const size=n=>n>=1e9?(n/1e9).toFixed(2)+" GB":n>=1e6?+(n/1e6).toFixed(2)+" MB":Math.ceil(n/1000)+" KB";
    const tip=(k,t)=>'<div class="hint">'+icon(k)+'<div>'+t+'</div></div>';
    const back='<button type="button" class="link" data-back>'+icon("back")+'Volver a los ciclos</button>';
    const filePicker='<button type="button" class="outline" data-pick>'+icon("safe")+'Verificar respaldo</button>'+
        '<input type="file" hidden accept=".zip,application/zip" aria-label="Elegir ZIP del Seminario">';
    let actor,controller;
    const urls=new Set(), verifiedCycles=new Set();
    function clear() {
        controller?.abort();
        for (const url of urls) URL.revokeObjectURL(url);
        urls.clear();
        verifiedCycles.clear();
        actor=null;
        root.replaceChildren();
        root.hidden=true;
    }
    function start() {
        controller?.abort();
        controller=new AbortController();
        return controller.signal;
    }
    function display(title,html) {
        root.hidden=false;
        root.innerHTML='<h1 tabindex="-1">'+title+'</h1>'+html;
        root.querySelector("h1").focus({preventScroll:true});
        window.scrollTo(0,0);
        root.querySelector("[data-back]")?.addEventListener("click",home);
        const input=root.querySelector("input[type=file]");
        root.querySelector("[data-pick]")?.addEventListener("click",()=>input.click());
        input?.addEventListener("change",()=>{if(input.files[0]) void verify(input.files[0]);});
    }
    function problem(message) {
        display("Archivo y respaldos",back+'<article role="alert">'+message+'</article>'+filePicker);
    }
    async function access(signal) {
        const result=await window.PortalAuth.checkAccess();
        signal.throwIfAborted();
        if (result.status!=="authorized" || result.profile.role!=="control_escolar" || result.profile.id!==actor)
            throw new Error("Acceso");
    }
    async function read(year,signal) {
        const {data,error}=await window.PortalAuth.getClient().rpc("portal_academic_archive",{p_year:year}).abortSignal(signal);
        signal.throwIfAborted();
        if (error) throw error;
        return data;
    }
    function usage(k,title,n,limit) {
        const percent=n*100/limit;
        return '<article><div class="line"><span class="tile">'+icon(k)+'</span><b>'+title+'</b></div>'+
            '<div class="value"><strong>'+size(n)+'</strong> de '+size(limit)+'<em>'+Number(percent.toFixed(1))+' %</em></div>'+
            '<progress aria-label="'+title+'" value="'+Math.min(n,limit)+'" max="'+limit+'"></progress></article>';
    }
    async function home() {
        const signal=start();
        display("Archivo y respaldos",'<p role="status">Consultando el almacenamiento…</p>');
        try {
            const d=await read(null,signal);
            const today=d.today;
            display("Archivo y respaldos",'<div class="two">'+usage("db","Base de datos",d.database,5e8)+
                usage("drive","Archivos",d.storage,1e9)+'</div><small class="quota">Uso estimado del proyecto · Límites de referencia del plan Free</small>'+
                '<article><div class="spread"><h2>Ciclos escolares</h2>'+filePicker+'</div><div id="cycles"></div></article>'+
                tip("lock","<b>Solo Control Escolar</b><br>Descargar o verificar un archivo conserva todos los datos del portal."));
            const list=root.querySelector("#cycles");
            if (!d.cycles.length) list.textContent="Aún no hay periodos académicos.";
            for (const c of d.cycles) {
                const future=c.start>today, finished=c.end<today && today>=(c.year+1)+"-08-01";
                const row=document.createElement("div");
                row.className="cycle";
                row.innerHTML='<div><h3>'+cycle(c.year)+'</h3><small>'+escape(c.periods.join(" · "))+'</small></div>'+
                    '<span class="badge '+(finished?"gold":"")+'">'+(future?"Próximo":finished?"Finalizado":"En curso")+'</span>'+
                    '<button type="button" class="link">'+(finished?"Preparar archivo":"Ver avance")+icon("right")+'</button>';
                if (verifiedCycles.has(c.year)) {
                    const note=document.createElement("span");
                    note.className="verified-local";
                    note.textContent="Copia verificada en esta sesión";
                    row.firstElementChild.append(note);
                }
                row.querySelector("button").onclick=()=>prepare(c.year,finished);
                list.append(row);
            }
        } catch (err) {
            if (!signal.aborted) problem(["PGRST202","42883"].includes(err.code)?
                "Falta instalar la consulta de Archivo y respaldos en Supabase.":"No se pudo consultar el archivo. Revisa tu sesión y vuelve a intentarlo.");
        }
    }
    function groupList(files,verified=false) {
        return '<div class="cap">Contenido del ZIP<em>'+(verified?"Verificados":"Archivos")+'</em></div>'+
            groups.map(([label,detail],index)=>{
                const count=files.filter(f=>f.group===index).length;
                return '<div class="item"><span class="tile">'+icon("folder")+'</span><div><b>'+label+'</b><small>'+detail+
                    '</small></div><em>'+count+(verified?" / "+count:"")+'</em>'+(verified?icon("check"):"")+'</div>';
            }).join("");
    }
    function save(blob,name) {
        const url=URL.createObjectURL(blob);
        urls.add(url);
        const link=document.createElement("a");
        link.href=url;
        link.download=name;
        document.body.append(link);
        link.click();
        link.remove();
        setTimeout(()=>{URL.revokeObjectURL(url);urls.delete(url);},60000);
    }
    async function prepare(year,finished) {
        const signal=start();
        display("Preparar archivo",back+'<p role="status">Reuniendo datos del ciclo…</p>');
        try {
            const data=await read(year,signal);
            if (data.year!==year) throw new Error();
            const files=window.PortalArchiveFiles.plan(data,signal);
            const total=data.files.reduce((n,f)=>n+f.size,0);
            const stats=[["Seminaristas",new Set(data.enrollments.map(e=>e.student)).size],
                ["Profesores",new Set(data.teachers.map(t=>t.id)).size],["Clases",data.courses.length],
                ["Archivos sin inventario",files.length],["Peso de adjuntos",size(total)]];
            display("Preparar archivo",back+'<div class="cols"><article><div class="spread"><h2>Ciclo '+cycle(year)+
                '</h2><span class="badge">'+(finished?"Finalizado":"Corte parcial")+'</span></div>'+groupList(files)+
                '</article><aside><article><h2>Resumen de descarga</h2>'+stats.map(([l,n])=>'<div class="stat">'+l+'<em>'+n+'</em></div>').join("")+
                '<button type="button" data-download>'+icon("down")+'Descargar ZIP</button></article>'+
                tip("lock","Los expedientes personales quedan fuera. Guarda el ZIP en una unidad cifrada. El tamaño final incluye también los informes y el visor.")+'</aside></div>');
            root.querySelector("[data-download]").onclick=()=>download(year,files,signal);
        } catch {
            if (!signal.aborted) problem("No fue posible reunir los datos de este ciclo. No se generó ningún archivo.");
        }
    }
    function progress(title,signal) {
        display(title,'<article><p role="status"></p><progress aria-label="Avance"></progress><button type="button" data-back class="outline">Cancelar</button></article>');
        return (index,total)=>{
            signal.throwIfAborted();
            const bar=root.querySelector("progress");
            bar.max=total;
            bar.value=index;
            root.querySelector("p").textContent=index+" de "+total+" archivos · Mantén abierta esta pantalla.";
        };
    }
    async function download(year,files,signal) {
        const update=progress("Preparando ZIP",signal);
        try {
            await access(signal);
            const blob=await window.PortalArchiveZip.create(year,files,update);
            await access(signal);
            const name="Seminario-MR-"+year+"-"+(year+1)+".zip";
            verifiedCycles.delete(year);
            save(blob,name);
            display("ZIP preparado",back+'<article><h2>'+name+'</h2><p>'+size(blob.size)+
                ' · Elige la copia descargada para comprobar su integridad.</p>'+filePicker+'</article>'+
                tip("drive","Para consultar el ciclo sin internet, extrae todo el ZIP y abre <b>ABRIR-ARCHIVO.html</b>."));
        } catch {
            if (!signal.aborted) problem("La descarga se detuvo. Revisa el acceso a los adjuntos, la conexión y el espacio disponible. No se guardó un ZIP parcial.");
        }
    }
    async function verify(file) {
        const signal=start();
        const update=progress("Verificando respaldo",signal);
        try {
            await access(signal);
            const result=await window.PortalArchiveZip.verify(file,update);
            signal.throwIfAborted();
            const {year,entries,inventoryHash}=result;
            verifiedCycles.add(year);
            const date=new Date().toLocaleString("es-MX");
            display("Verificar respaldo",back+'<div class="cols"><article><h2>Ciclo '+cycle(year)+'</h2>'+groupList(entries,true)+
                '</article><aside><article class="verified"><div class="seal">'+icon("safe")+'</div><h2>Archivo verificado</h2><p>Los '+
                entries.length+' archivos coinciden con el inventario del ZIP.</p><b>'+escape(file.name)+'</b><small>'+size(file.size)+
                ' · '+date+'</small><button type="button" class="outline" data-report>'+icon("down")+'Descargar informe</button></article>'+
                tip("drive","Conserva una segunda copia cifrada en otro dispositivo.")+'</aside></div>');
            root.querySelector("[data-report]").onclick=()=>save(new Blob([
                "Seminario de Matamoros-Reynosa · Verificación local\n"+date+"\nCiclo "+cycle(year)+"\n"+
                entries.length+" archivos coinciden con el inventario.\nSHA-256 del inventario: "+inventoryHash+
                "\n\n"+entries.map(e=>e.sha256+"  "+e.name).join("\n")
            ],{type:"text/plain;charset=utf-8"}),"Verificacion-"+year+".txt");
        } catch {
            if (!signal.aborted) problem("No se pudo verificar la copia. Usa el ZIP original del portal y comprueba tu sesión. Conserva los originales.");
        }
    }
    window.PortalArchive=Object.freeze({clear,open(id){clear();actor=id;void home();}});
})();
