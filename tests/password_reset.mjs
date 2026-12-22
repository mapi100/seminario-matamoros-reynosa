// Run with Node 24. Requests to Auth and PostgREST never leave this process.
import assert from "node:assert/strict";
import {createHandler} from "../supabase/functions/reset-password/index.ts";

const actor = "10000000-0000-4000-8000-000000000001";
const target = "10000000-0000-4000-8000-000000000002";
const valid = {target, role:"student", revision:2, verified:true, password:"pruebas1", action:"reset"};
const config = {SUPABASE_URL:"https://fixture.supabase.co", SUPABASE_SERVICE_ROLE_KEY:"fixture-service"};
const origin = "https://seminariomr.org";
let checks = 0;
async function scenario(status, changes = {}, options = {}) {
    const writes = [], logs = [];
    const body = {...valid, ...changes};
    const handler = createHandler({get:key=>config[key]}, async (url, args) => {
        const {pathname, searchParams} = new URL(url);
        if (pathname === "/auth/v1/user") {
            assert.equal(args.headers.Authorization,"Bearer fixture-token");
            return Response.json({id:actor,user_metadata:{role:"control_escolar"}},{status:options.login || 200});
        }
        assert.equal(args.headers.Authorization,"Bearer fixture-service");
        if (pathname === "/rest/v1/profiles") {
            assert.equal(searchParams.get("id"),"in.("+actor+","+target+")");
            return Response.json([
                {id:actor,role:"control_escolar",active:true,...options.actor},
                {id:target,role:"student",management_revision:2,active:true,...options.person}
            ]);
        }
        writes.push({pathname, method:args.method, data:JSON.parse(args.body)});
        if (options.timeout) throw Error(body.password);
        return Response.json({id:options.returnId || target}, {status:options.writeStatus || 200});
    });
    const original = console.info;
    console.info = item => logs.push(item);
    try {
        const result = await handler(new Request("https://fixture.invalid/reset-password", {
            method:"POST", headers:{"Content-Type":"application/json",Origin:origin,
                Authorization:"Bearer fixture-token", ...options.headers},
            body:JSON.stringify(body)
        }));
        assert.equal(result.status, status);
        assert.deepEqual(await result.json(), {ok:status===200});
    } finally { console.info = original; }
    const attempted = [200,422,429,502,503].includes(status) && body.action==="reset";
    assert.deepEqual(writes,attempted ? [{
        pathname:"/auth/v1/admin/users/"+target,method:"PUT",data:{password:body.password}
    }] : []);
    assert.equal(logs.length,attempted ? 2 : 0);
    if (attempted) {
        assert.ok(!logs.join("").includes(body.password));
        assert.ok(!logs.join("").includes("fixture-"));
        assert.deepEqual(JSON.parse(logs[1]), {
            action:"reset-password",actor_id:actor,target_id:target,
            outcome:status===200?"completed":status>=500?"unconfirmed":"rejected"
        });
    }
    checks++;
}

await scenario(403,{}, {headers:{Origin:"https://example.invalid"}});
await scenario(401,{}, {headers:{Authorization:""}});
await scenario(401,{}, {login:401});
await scenario(403,{}, {actor:{role:"professor"}});
await scenario(403,{}, {actor:{active:false}});
await scenario(403,{target:actor});
await scenario(409,{}, {person:{role:"control_escolar"}});
await scenario(409,{}, {person:{active:false}});
await scenario(409,{revision:1});
await scenario(400,{role:"control_escolar"});
await scenario(400,{verified:false});
await scenario(400,{email:"otro@example.invalid"});
await scenario(400,{target:"invalid"});
for (const password of ["sin numero","corta1","🙂🙂🙂🙂1","a".repeat(128)+"1",12345678])
    await scenario(400,{password});
await scenario(200,{action:"check", password:undefined, verified:undefined});
await scenario(200);
await scenario(200,{role:"professor"},{person:{role:"professor"}});
await scenario(422,{}, {writeStatus:422});
await scenario(429,{}, {writeStatus:429});
await scenario(502,{}, {returnId:actor});
await scenario(503,{}, {timeout:true});
console.log("PASS", checks, "reset-password scenarios");
