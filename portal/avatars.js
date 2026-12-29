(() => {
    "use strict";
    const $ = id => document.getElementById(id);
    const cache = new Map(), pending = new Map();
    let account, generation = 0, timer, editing = false;
    const camera = '<svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M4 6.5h3l2-3h6l2 3h3q2 0 2 2v10q0 2-2 2H4q-2 0-2-2v-10q0-2 2-2Z"/><circle cx="12" cy="13" r="4"/></svg>';
    async function rpc(name, args) {
        const {data,error} = await PortalAuth.getClient().rpc("portal_avatar_"+name,args).retry(false);
        if (error) throw error;
        return data;
    }
    function initials(name) {
        return name.trim().split(/\s+/).filter(w=>!/^(pbro|p|lic|dr|padre|fray)\.?$/i.test(w))
            .slice(0,2).map(w=>w[0]).join("").toLocaleUpperCase("es");
    }
    function paint(face, name, row) {
        face.classList.add("account-face");
        face.dataset.letters = initials(name);
        face.dataset.tone = String(row?.tone ?? 0);
        face.replaceChildren();
        if (row?.photo) {
            const img = new Image();
            img.alt = "";
            img.onerror = () => img.remove();
            img.src = "data:image/webp;base64," + row.photo;
            face.append(img);
        }
    }
    // Solo miniaturas visibles. El caché es de memoria y pertenece a una sesión.
    const actions = new WeakMap();
    const observer = new IntersectionObserver(entries => {
        for (const entry of entries) if (entry.isIntersecting) {
            observer.unobserve(entry.target);
            if (watched.delete(entry.target) && entry.target.isConnected) actions.get(entry.target)?.();
        }
    }, {rootMargin:"100px"});
    function lazy(target, task) {
        actions.set(target,task);
        observer.observe(target);
        // Los módulos reconstruyen listas al buscar y cambiar de página.
        watched.add(target);
    }
    const watched = new Set();
    new MutationObserver(() => {
        if (!watched.size) return;
        for (const el of watched) if (!el.isConnected) {
            observer.unobserve(el);
            watched.delete(el);
        }
    }).observe(document.body,{childList:true,subtree:true});
    function load(kind,id,callback) {
        const key=kind+":"+id, saved=cache.get(key);
        if (saved && saved.until>Date.now()) return callback(saved.row);
        if (!pending.has(kind)) pending.set(kind,new Map());
        const group=pending.get(kind);
        if (!group.has(id)) group.set(id,[]);
        group.get(id).push(callback);
        timer ??= setTimeout(flush,25);
    }
    function flush() {
        timer=undefined;
        const version=generation;
        for (const [kind,group] of pending) {
            const ids=[...group.keys()];
            while (ids.length) {
                const batch=ids.splice(0,40);
                rpc("read",{p_kind:kind,p_ids:batch}).then(rows=>{
                    if (generation!==version) return;
                    for (const row of rows) {
                        cache.set(kind+":"+row.ref,{row,until:Date.now()+60000});
                        if (cache.size>300) cache.delete(cache.keys().next().value);
                        for (const fn of group.get(row.ref)||[]) fn(row);
                    }
                }).catch(()=>{}); // Una foto no debe impedir el acceso ni la captura.
            }
        }
        pending.clear();
    }
    function faceFor(name) {
        const face=document.createElement("span");
        face.setAttribute("aria-hidden","true");
        paint(face,name);
        return face;
    }
    function attach(el,name) {
        const face=faceFor(name);
        const wrap=document.createElement("span");
        wrap.className="avatar-name";
        const text=document.createElement("span");
        text.textContent=name;
        wrap.append(face,text);
        el.replaceChildren(wrap);
        return face;
    }
    function bind(el,id,kind="person",mod=false) {
        const name=el.textContent,face=attach(el,name);
        if (!id) return;
        lazy(face,()=>load(kind,id,row=>{
            paint(face,name,row);
            if (mod && account?.role==="control_escolar" && row.photo && row.ref!==account.id) {
                const remove=document.createElement("button");
                remove.type="button";
                remove.className="avatar-remove";
                remove.textContent="Retirar foto";
                remove.onclick=async ()=>{
                    if (!confirm("¿Retirar la foto de "+name+"?")) return;
                    remove.disabled=true;
                    try {
                        await save(row.ref,null,null);
                        paint(face,name);
                        remove.remove();
                    } catch { remove.disabled=false; alert("No se pudo retirar la foto. Actualiza la página."); }
                };
                el.after(remove);
            }
        }));
    }
    function author(article,id) {
        lazy(article,()=>load("author",id,row=>{
            const by=document.createElement("div");
            by.className="avatar-author";
            paint(attach(by,row.display_name),row.display_name,row);
            article.firstElementChild.after(by);
        }));
    }
    async function course(id,teachers,offset=0) {
        const rows=await rpc("course",{p_course:id,p_teachers:teachers,p_offset:offset});
        return {items:rows.slice(0,teachers?100:30),has_more:!teachers && rows.length>30};
    }
    function teachers(section,id,ready) {
        lazy(section,async ()=>{
            try {
                const {items}=await course(id,true);
                if (!section.isConnected) return;
                const list=section.querySelector("ul");
                if (!list || !items.length) return;
                list.replaceChildren(...items.map(row=>{
                    const li=document.createElement("li");
                    paint(attach(li,row.name),row.name,row);
                    return li;
                }));
                ready?.([...list.children].map((host,i)=>({host,name:items[i].name})));
            } catch { /* Mantener los nombres originales. */ }
        });
    }
    async function save(id,image,thumb) {
        const version=generation;
        if (!await rpc("save",{p_person:id,p_image:image,p_thumb:thumb}) || version!==generation) throw Error();
        generation++;
        cache.clear();
        for (const el of document.querySelectorAll(".account-face[data-person]")) {
            if (el.dataset.person===id) paint(el,account.full_name,{photo:el.id==="workspaceAvatar"?thumb:image,tone:+el.dataset.tone});
        }
    }
    async function edit() {
        if (editing || !account) return;
        editing=true;
        const owner=account;
        try {
            const editor=await import("./avatar-editor.js?v=1");
            if (account===owner) await editor.open((image,thumb)=>{
                if (account!==owner) throw Error();
                return save(owner.id,image,thumb);
            });
        } catch { alert("No se pudo abrir el editor. Recarga el portal."); }
        finally {editing=false;}
    }
    function ownFace(face,header=false) {
        const {id,full_name}=account;
        face.dataset.person=id;
        paint(face,full_name);
        lazy(face,()=>load(header?"person":"portrait",id,row=>{
            if (face.dataset.person===id) paint(face,full_name,row);
        }));
        if (!header) {
            const button=document.createElement("button");
            button.type="button";
            button.setAttribute("aria-label","Cambiar foto de perfil");
            button.title="Cambiar foto de perfil";
            button.className="avatar-camera";
            button.innerHTML=camera;
            button.onclick=edit;
            const wrap=document.createElement("div");
            wrap.className="avatar-edit";
            face.replaceWith(wrap);
            wrap.append(face,button);
        }
    }
    function summary(person) {
        const box=$("avatarIdentity");
        box.querySelector(".avatar-edit,.account-face")?.remove();
        const face=faceFor(person.full_name);
        box.prepend(face);
        if (account?.id===person.id) ownFace(face);
        else lazy(face,()=>load("portrait",person.id,row=>paint(face,person.full_name,row)));
    }
    function show(profile) {
        account=profile;
        ownFace($("workspaceAvatar"),true);
        if (profile.role!=="student") {
            const slot=$("profilePhoto");
            const face=faceFor(profile.full_name);
            slot.replaceChildren(face);
            ownFace(face);
        }
    }
    function clear() {
        account=undefined;
        generation++;
        observer.disconnect();
        watched.clear();
        cache.clear();
        pending.clear();
        clearTimeout(timer);
        timer=undefined;
        $("avatarEditor")?.close();
        $("profilePhoto").replaceChildren();
        $("avatarIdentity").querySelector(".avatar-edit,.account-face")?.remove();
        const face=$("workspaceAvatar");
        face.classList.remove("account-face");
        delete face.dataset.person;
        delete face.dataset.letters;
        face.replaceChildren();
    }
    window.PortalAvatars={show,clear,summary,bind,author,teachers,course,
        participant(el,row){paint(attach(el,row.name),row.name,row);}};
})();
