// Run with Node 24. Requests to Auth and PostgREST never leave this process.
import assert from "node:assert/strict";
import {createHandler} from "../supabase/functions/reset-password/index.ts";

const actor = "10000000-0000-4000-8000-000000000001";
const target = "10000000-0000-4000-8000-000000000002";
const valid = {target, role:"student", revision:2, verified:true, password:"pruebas1", action:"reset"};
const config = {SUPABASE_ANON_KEY:"fixture-public",SUPABASE_URL:"https://fixture.supabase.co", SUPABASE_SERVICE_ROLE_KEY:"fixture-service"};
const origin = "https://seminariomr.org";
let checks = 0;
async function scenario(status, changes = {}, options = {}) {
    const writes = [], logs = [];
    const body = {...valid, ...changes};
    const handler = createHandler({get:key=>({...config,...options.env})[key]}, async (url, args) => {
        const {pathname, searchParams} = new URL(url);
        if (!pathname.startsWith("/auth/v1/admin/")) {
            assert.equal(args.headers.Authorization,"Bearer fixture-token");
            assert.equal(args.headers.apikey,options.modern ? "sb_publishable_fixture" : "fixture-public");
        }
        if (pathname === "/auth/v1/user") {
            return Response.json({id:actor,user_metadata:{role:"control_escolar"}},{status:options.login || 200});
        }
        if (pathname === "/rest/v1/profiles") {
            assert.equal(searchParams.get("id"),"eq."+actor);
            return Response.json([{role:"control_escolar",active:true,...options.actor}],{status:options.profile || 200});
        }
        if (pathname === "/rest/v1/rpc/portal_people_by_role") {
            const query = JSON.parse(args.body);
            assert.equal(query.p_role,body.role);
            assert.equal(query.p_search,body.search || "");
            if (options.page && query.p_offset === 0) return Response.json({items:[{id:actor}],has_more:true});
            return Response.json({items:[{id:target,role:"student",management_revision:2,active:true,...options.person}]},
                {status:options.directory || 200});
        }
        assert.equal(args.headers.get("Authorization"),options.modern ? null : "Bearer fixture-service");
        assert.equal(args.headers.get("apikey"),options.modern ? "sb_secret_fixture" : "fixture-service");
        writes.push({pathname, method:args.method, data:JSON.parse(args.body)});
        if (options.timeout) throw Error(body.password);
        return Response.json({id:options.returnId || target}, {status:options.writeStatus || 200});
    });
    const errors = [];
    const onError = console.error;
    console.error = item => errors.push(JSON.parse(item));
    const original = console.info;
    console.info = item => logs.push(item);
    try {
        const result = await handler(new Request("https://fixture.invalid/reset-password", {
            method:"POST", headers:{"Content-Type":"application/json",Origin:origin,
                Authorization:"Bearer fixture-token", ...options.headers},
            body:JSON.stringify(body)
        }));
        assert.equal(result.status, status);
        const payload = await result.json();
        if (status === 503) {
            const code = options.code || "RP_SAVE";
            assert.deepEqual(payload,{ok:false,code});
            assert.deepEqual(errors,[{code,...(options.upstream ? {upstream:options.upstream} : {})}]);
        } else assert.deepEqual(payload,{ok:status===200});
    } finally { console.info = original; console.error = onError; }
    const attempted = !options.code && [200,422,429,502,503].includes(status) && body.action==="reset";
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
await scenario(503,{}, {returnId:actor,upstream:200});
await scenario(503,{}, {env:{SUPABASE_SERVICE_ROLE_KEY:undefined},code:"RP_CONFIG"});
await scenario(503,{}, {login:500,code:"RP_AUTH",upstream:500});
await scenario(503,{}, {profile:403,code:"RP_PROFILE",upstream:403});
await scenario(503,{}, {directory:404,code:"RP_PEOPLE",upstream:404});
await scenario(403,{}, {directory:403});
await scenario(409,{}, {person:{id:actor}});
await scenario(200,{search:"Seminarista"},{page:true});
await scenario(200,{}, {modern:true,env:{
    SUPABASE_PUBLISHABLE_KEYS:'{"default":"sb_publishable_fixture"}',
    SUPABASE_SECRET_KEYS:'{"default":"sb_secret_fixture"}'
}});
await scenario(503,{}, {timeout:true});
console.log("PASS", checks, "reset-password scenarios");
