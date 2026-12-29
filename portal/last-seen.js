/* Última conexión en Personas y Participantes. Si falla, la lista queda como siempre. */
(() => {
    "use strict";
    const EVERY=60000, IDLE=300000;
    let account, timer, queued, missing=false, generation=0, touched=0;
    let people=[], courses=[];

    async function rpc(name,args) {
        const {data,error}=await window.PortalAuth.getClient().rpc("portal_last_seen_"+name,args).retry(false);
        if (error) {
            // Aún no existe en la base de datos: no insistir hasta recargar.
            if (["PGRST202","42883"].includes(error.code)) missing=true;
            throw error;
        }
        return data;
    }
    const shown=el=>el.isConnected && el.getClientRects().length>0;
    function paint(host,row,after) {
        let mark=host.querySelector(":scope .last-seen");
        if (!mark) {
            mark=document.createElement(after?"p":"span");
            if (after) after.after(mark); else host.append(mark);
        }
        host.classList.add("has-last-seen");
        const online=row.online===true, text=online?"En línea":typeof row.label==="string" && row.label?row.label:"Sin registro";
        host.classList.toggle("is-online",online);
        mark.className="last-seen"+(online?" online":"");
        mark.title="Última conexión";
        mark.innerHTML=online?"":'<svg viewBox="0 0 24 24" role="img" aria-label="Última conexión:"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg>';
        mark.append(text);
    }
    async function readPeople(items) {
        const version=generation;
        for (const kind of ["person","enrollment"]) {
            const group=items.filter(item=>item.kind===kind);
            while (group.length && !missing) {
                const batch=group.splice(0,100);
                try {
                    const rows=await rpc("read",{p_kind:kind,p_ids:[...new Set(batch.map(item=>item.id))]});
                    if (version!==generation) return;
                    const found=new Map(rows.map(row=>[row.ref,row]));
                    for (const item of batch) if (item.host.isConnected && found.has(item.id)) paint(item.host,found.get(item.id),item.after);
                } catch { if (version!==generation) return; }
            }
        }
    }
    async function readCourse(item) {
        const version=generation;
        try {
            const rows=await rpc("course",{p_course:item.id,p_teachers:item.teachers,p_offset:item.offset});
            if (version!==generation) return;
            // Ambas listas vienen en el mismo orden. Si alguien cambió, no se asigna a otra persona.
            if (rows.length!==item.entries.length || rows.some((row,i)=>row.name!==item.entries[i].name)) return;
            rows.forEach((row,i)=>{ if (item.entries[i].host.isConnected) paint(item.entries[i].host,row); });
        } catch { /* La lista ya es útil sin este dato. */ }
    }
    function add(item) {
        if (!account || missing || !item.id) return;
        people.push(item);
        queued ??= setTimeout(()=>{
            queued=undefined;
            void readPeople(people.filter(entry=>!entry.asked && (entry.asked=true)));
        },30);
    }
    function course(id,teachers,offset,entries) {
        if (!account || missing || !entries.length) return;
        const item={id,teachers,offset,entries};
        courses.push(item);
        void readCourse(item);
    }
    async function touch() {
        if (missing) return;
        try { await rpc("touch"); } catch { /* No debe interrumpir el uso del portal. */ }
    }
    async function tick() {
        if (!account || missing || document.visibilityState==="hidden") return;
        const version=generation;
        // Una página abierta y olvidada deja de contar como "En línea".
        if (Date.now()-touched<IDLE) await touch();
        if (version!==generation) return;
        people=people.filter(item=>item.host.isConnected);
        courses=courses.filter(item=>item.entries.some(entry=>entry.host.isConnected));
        void readPeople(people.filter(item=>shown(item.host)));
        for (const item of courses) if (item.entries.some(entry=>shown(entry.host))) void readCourse(item);
    }
    for (const type of ["pointerdown","pointermove","keydown","wheel","touchmove","scroll"])
        addEventListener(type,()=>{ touched=Date.now(); },{passive:true,capture:true});

    function clear() {
        account=undefined;
        generation++;
        clearInterval(timer);
        clearTimeout(queued);
        queued=undefined;
        people=[];
        courses=[];
    }
    function show(profile) {
        clear();
        account=profile;
        touched=Date.now();
        void touch();
        timer=setInterval(()=>void tick(),EVERY);
    }
    window.PortalLastSeen=Object.freeze({show,clear,course,
        person(host,after,id){ add({kind:"person",host,after,id}); },
        enrollment(host,id){ add({kind:"enrollment",host,id}); }});
})();
