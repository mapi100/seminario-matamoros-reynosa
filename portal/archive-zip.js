// Perfil ZIP sin compresión. Cada adjunto se procesa por separado para limitar la memoria.
(function () {
    "use strict";
    const encoder = new TextEncoder();
    const inventory = "Inventario.json";
    const maxFile = 128 * 1024 ** 2;
    const maxCount = 20000;
    const crcTable = Uint32Array.from({length:256}, (_, value) => {
        for (let i=0; i<8; i++) value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
        return value >>> 0;
    });
    function requireValid(test) {
        if (!test) throw new Error("Archivo incompleto, modificado o incompatible.");
    }
    function crc32(bytes) {
        let crc = 0xffffffff;
        for (const b of bytes) crc = crcTable[(crc ^ b) & 255] ^ (crc >>> 8);
        return (crc ^ 0xffffffff) >>> 0;
    }
    async function digest(bytes) {
        const hash = await crypto.subtle.digest("SHA-256",bytes);
        return Array.from(new Uint8Array(hash), x => x.toString(16).padStart(2,"0")).join("");
    }
    function validName(name) {
        return typeof name === "string" && name.length <= 220 &&
            name.split("/").every(p => /^[a-zA-Z0-9_-][a-zA-Z0-9_.-]*$/.test(p) && !p.endsWith("."));
    }
    function headers(entry, offset) {
        const name = encoder.encode(entry.name);
        const local = new Uint8Array(30 + name.length);
        const v = new DataView(local.buffer);
        v.setUint32(0,0x04034b50,true);
        v.setUint16(4,20,true);
        v.setUint16(6,0x800,true);
        v.setUint16(12,33,true);
        v.setUint32(14,entry.crc,true);
        v.setUint32(18,entry.size,true);
        v.setUint32(22,entry.size,true);
        v.setUint16(26,name.length,true);
        local.set(name,30);
        const central = new Uint8Array(46 + name.length);
        const c = new DataView(central.buffer);
        c.setUint32(0,0x02014b50,true);
        c.setUint16(4,20,true);
        central.set(local.subarray(4,30),6);
        c.setUint32(42,offset,true);
        central.set(name,46);
        return {local,central};
    }
    function directory(parts,offset) {
        const end = new DataView(new ArrayBuffer(22));
        end.setUint32(0,0x06054b50,true);
        end.setUint16(8,parts.length,true);
        end.setUint16(10,parts.length,true);
        end.setUint32(12,parts.reduce((n,p)=>n+p.length,0),true);
        end.setUint32(16,offset,true);
        return new Blob([...parts,end]);
    }
    async function bytes(blob) {
        return new Uint8Array(await blob.arrayBuffer());
    }
    function same(a,b) {
        requireValid(a.length===b.length && a.every((x,i)=>x===b[i]));
    }
    async function create(year, files, progress) {
        requireValid(files.length>0 && files.length<=maxCount);
        const contents=[], entries=[], names=new Set([inventory.toLowerCase()]);
        for (const file of files) {
            progress(entries.length,files.length);
            requireValid(validName(file.name) && !names.has(file.name.toLowerCase()));
            names.add(file.name.toLowerCase());
            const blob = new Blob([await file.read()]);
            requireValid(blob.size <= maxFile);
            const data = await bytes(blob);
            entries.push({name:file.name,group:file.group,size:blob.size,crc:crc32(data),sha256:await digest(data)});
            contents.push(blob);
        }
        const manifest=encoder.encode(JSON.stringify({format:"seminario-mr-1",year,entries},null,2));
        requireValid(manifest.length<=12*1024**2);
        const parts=[],central=[];
        let offset=0;
        function append(entry,blob) {
            const h=headers(entry,offset);
            parts.push(h.local,blob);
            central.push(h.central);
            offset+=h.local.length+entry.size;
            requireValid(offset<2**31);
        }
        append({name:inventory,size:manifest.length,crc:crc32(manifest)},manifest);
        entries.forEach((entry,i)=>append(entry,contents[i]));
        progress(files.length,files.length);
        return new Blob([...parts,directory(central,offset)],{type:"application/zip"});
    }

    // Solo leemos nuestro formato, sin extraer ni ejecutar el contenido del ZIP.
    async function verify(file, progress) {
        const first = new DataView(await file.slice(0,30).arrayBuffer());
        requireValid(first.getUint32(0,true)===0x04034b50);
        const size=first.getUint32(18,true), start=30+inventory.length;
        requireValid(size>0 && size<=12*1024**2);
        const raw=await bytes(file.slice(start,start+size));
        const {format,year,entries}=JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(raw));
        requireValid(format==="seminario-mr-1" && Number.isInteger(year) && year>=1900 && year<=9998 &&
            Array.isArray(entries) && entries.length>0 && entries.length<=maxCount);
        const central=[],names=new Set();
        let offset=0;
        async function check(entry) {
            const h=headers(entry,offset);
            same(h.local,await bytes(file.slice(offset,offset+h.local.length)));
            central.push(h.central);
            offset+=h.local.length;
            const data=await bytes(file.slice(offset,offset+entry.size));
            requireValid(data.length===entry.size && entry.crc===crc32(data));
            offset+=entry.size;
            names.add(entry.name.toLowerCase());
            return data;
        }
        await check({name:inventory,size,crc:crc32(raw)});
        for (const [index,e] of entries.entries()) {
            progress(index,entries.length);
            requireValid(validName(e.name) && !names.has(e.name.toLowerCase()) &&
                Number.isInteger(e.size) && e.size>=0 && e.size<=maxFile &&
                Number.isInteger(e.group) && e.group>=0 && e.group<=4);
            requireValid(await digest(await check(e))===e.sha256);
        }
        const expected=directory(central,offset);
        requireValid(file.size===offset+expected.size && names.has("abrir-archivo.html") && names.has("01-resumen/datos.json"));
        same(await bytes(expected),await bytes(file.slice(offset)));
        progress(entries.length,entries.length);
        return {year,entries,inventoryHash:await digest(raw)};
    }
    window.PortalArchiveZip=Object.freeze({create,verify});
})();
