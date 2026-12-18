// El archivo original nunca sale del dispositivo. El mismo lienzo alimenta la vista y el guardado.
let encoder;
async function encode(canvas,limit) {
    for (const quality of [86,75,60,43,28]) {
        let blob=await new Promise(resolve=>canvas.toBlob(resolve,"image/webp",quality/100));
        const header=blob && new Uint8Array(await blob.slice(12,16).arrayBuffer());
        if (blob?.type!=="image/webp" || String.fromCharCode(...header)!=="VP8 ") {
            // Safari y navegadores que generan PNG o WebP extendido.
            const {default:init}=await import("./vendor/avatar/webp_enc.js");
            const {defaultOptions}=await import("./vendor/avatar/meta.js");
            encoder ??= init();
            const {width,height}=canvas, pixels=canvas.getContext("2d").getImageData(0,0,width,height);
            const bytes=(await encoder).encode(pixels.data,width,height,{...defaultOptions,quality});
            if (!bytes) throw Error();
            blob=new Blob([bytes],{type:"image/webp"});
        }
        if (blob.size<=limit) {
            const data=new Uint8Array(await blob.arrayBuffer());
            let value="";
            for(let i=0;i<data.length;i+=4096) value+=String.fromCharCode(...data.subarray(i,i+4096));
            return btoa(value);
        }
    }
    throw Error();
}
async function decode(file) {
    if (file.size>25*1024*1024 || !file.size) throw Error();
    const head=new Uint8Array(await file.slice(0,32).arrayBuffer());
    const magic=String.fromCharCode(...head);
    const heic=/ftyp(?:heic|heix|hevc|hevx|mif1|msf1)/.test(magic);
    if (!heic && !(head[0]===255&&head[1]===216) && !magic.startsWith("\x89PNG") &&
        !/^RIFF[\s\S]{4}WEBP|ftypavi[fs]/.test(magic)) throw Error();
    let bitmap;
    try { bitmap=await createImageBitmap(file,{imageOrientation:"from-image"}); }
    catch (error) {
        if (!heic) throw error;
        const {heicTo}=await import("./vendor/avatar/heic-to.js");
        bitmap=await heicTo({blob:file,type:"bitmap"});
    }
    if (!bitmap.width || !bitmap.height || bitmap.width*bitmap.height>64000000) {
        bitmap.close();
        throw Error();
    }
    return bitmap;
}

export async function open(save) {
    const dialog=document.createElement("dialog");
    dialog.id="avatarEditor";
    dialog.setAttribute("aria-labelledby","photoTitle");
    dialog.innerHTML=`
        <h2 id="photoTitle">Foto de perfil</h2>
        <input hidden type="file" accept="image/jpeg,image/png,image/webp,image/avif,image/heic,image/heif,.heic,.heif">
        <div class="photo-tools"><button id="choosePhoto">Elegir foto</button><button id="dropPhoto">Eliminar foto</button></div>
        <section hidden>
            <canvas width="400" height="400" tabindex="0" aria-label="Encuadre de la foto. Usa las flechas para moverla."></canvas>
            <p>Arrastra la foto para centrarla en el círculo.</p>
            <div class="photo-tools"><label>Zoom <input type="range" min="1" max="5" step="0.01" value="1"></label>
            <button id="rotatePhoto">Girar 90°</button></div>
        </section>
        <p role="status" aria-live="polite">Hasta 25 MB. La foto se verá en tus cursos y anuncios, y en Control Escolar.</p>
        <div class="photo-tools"><button id="cancelPhoto">Cancelar</button><button id="savePhoto" disabled>Guardar foto</button></div>`;
    const find=s=>dialog.querySelector(s);
    const canvas=find("canvas"), file=find("input"), zoom=find('[type="range"]');
    const ctx=canvas.getContext("2d",{alpha:false}),status=find('[role="status"]');
    const drop=find("#dropPhoto"),submit=find("#savePhoto");
    drop.hidden=!document.querySelector("#mi-perfil .avatar-edit img");
    let picture, turns=0, x=0, y=0, busy=false;
    const pointers=new Map();
    function lock(value) {
        busy=value;
        for(const el of dialog.querySelectorAll("button,input")) el.disabled=value;
        submit.disabled=value||!picture;
    }
    function draw() {
        const scale=400/Math.min(picture.width,picture.height)*Number(zoom.value);
        const bound=dimension=>Math.max(0,(dimension*scale-400)/2);
        const maxX=bound(turns%2?picture.height:picture.width);
        const maxY=bound(turns%2?picture.width:picture.height);
        x=Math.max(-maxX,Math.min(x,maxX));
        y=Math.max(-maxY,Math.min(y,maxY));
        ctx.fillStyle="#fff";
        ctx.fillRect(0,0,400,400);
        ctx.save();
        ctx.translate(200+x,200+y);
        ctx.rotate(turns*Math.PI/2);
        ctx.scale(scale,scale);
        ctx.imageSmoothingQuality="high";
        ctx.drawImage(picture,-picture.width/2,-picture.height/2);
        ctx.restore();
    }
    find("#choosePhoto").onclick=()=>file.click();
    file.onchange=async ()=>{
        const selected=file.files[0];
        if (!selected) return;
        file.value="";
        lock(true);
        status.textContent="Preparando foto…";
        try {
            const image=await decode(selected);
            if (!dialog.open) { image.close();return; }
            picture?.close();
            picture=image;
            turns=x=y=0;
            zoom.value=1;
            draw();
            find("section").hidden=false;
            status.textContent="";
        } catch {
            status.textContent="No se pudo leer la foto. Prueba con un JPG o PNG de hasta 25 MB.";
        } finally {lock(false);}
    };
    zoom.oninput=draw;
    find("#rotatePhoto").onclick=()=>{turns++;[x,y]=[-y,x];draw();};
    canvas.onkeydown=e=>{
        const delta={ArrowUp:[0,-8],ArrowDown:[0,8],ArrowLeft:[-8,0],ArrowRight:[8,0]}[e.key];
        if (busy || !delta) return;
        e.preventDefault();x+=delta[0];y+=delta[1];draw();
    };
    canvas.onpointerdown=e=>{
        if (busy || pointers.size>=2) return;
        canvas.setPointerCapture(e.pointerId);
        pointers.set(e.pointerId,e);
    };
    canvas.onlostpointercapture=e=>pointers.delete(e.pointerId);
    canvas.onpointermove=e=>{
        const prev=pointers.get(e.pointerId);
        if (!prev || busy) return;
        pointers.set(e.pointerId,e);
        const factor=400/canvas.clientWidth/pointers.size;
        x+=(e.clientX-prev.clientX)*factor;
        y+=(e.clientY-prev.clientY)*factor;
        if (pointers.size===2) {
            const other=[...pointers.values()].find(p=>p.pointerId!==e.pointerId);
            const distance=p=>Math.hypot(other.clientX-p.clientX,other.clientY-p.clientY);
            zoom.value=Number(zoom.value)*distance(e)/Math.max(1,distance(prev));
        }
        draw();
    };
    async function commit(remove) {
        if (busy || (remove && !confirm("¿Eliminar tu foto y volver a las iniciales?"))) return;
        lock(true);
        status.textContent="Guardando…";
        try {
            let image=null,thumb=null;
            if (!remove) {
                const small=document.createElement("canvas");
                small.width=small.height=96;
                const c=small.getContext("2d",{alpha:false});
                c.imageSmoothingQuality="high";
                c.drawImage(canvas,0,0,96,96);
                [image,thumb]=await Promise.all([encode(canvas,100000),encode(small,10000)]);
            }
            if (!dialog.open) return;
            await save(image,thumb);
            dialog.close();
        } catch {
            status.textContent="No se pudo confirmar el cambio. Revisa la conexión y vuelve a intentarlo.";
            lock(false);
        }
    }
    submit.onclick=()=>commit(false);
    drop.onclick=()=>commit(true);
    find("#cancelPhoto").onclick=()=>dialog.close();
    dialog.oncancel=e=>{if(busy)e.preventDefault();};
    document.body.append(dialog);
    dialog.showModal();
    await new Promise(resolve=>dialog.onclose=resolve);
    picture?.close();
    dialog.remove();
}
