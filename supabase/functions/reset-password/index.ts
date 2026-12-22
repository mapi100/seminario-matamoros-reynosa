// Only Supabase Auth can change credentials. Never log request bodies, tokens or Auth responses.
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
type Env = { get: (name: string) => string | undefined };

export function createHandler(env: Env, send = fetch) {
    const origin = env.get("PORTAL_ORIGIN") || "https://seminariomr.org";
    const base = env.get("SUPABASE_URL");
    const key = env.get("SUPABASE_SERVICE_ROLE_KEY");

    return async (request: Request) => {
        const headers = {
            "Access-Control-Allow-Origin": origin,
            "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
            "Access-Control-Allow-Methods": "POST, OPTIONS",
            "Cache-Control": "no-store",
            "Vary": "Origin"
        };
        const reply = (status: number) => Response.json({ok: status === 200}, {status, headers});
        if (request.headers.get("Origin") !== origin) return reply(403);
        if (request.method === "OPTIONS") return new Response(null, {status: 204, headers});
        if (request.method !== "POST") return reply(405);
        const token = request.headers.get("Authorization") || "";
        if (!/^Bearer \S+$/i.test(token)) return reply(401);
        if (!key || !base) return reply(503);
        if (!request.headers.get("Content-Type")?.startsWith("application/json")) return reply(400);
        const body = await request.json().catch(() => null);
        if (!body || typeof body.target !== "string" || !uuid.test(body.target) ||
            !["student","professor"].includes(body.role) || !Number.isSafeInteger(body.revision) ||
            body.revision < 0 || !["check","reset"].includes(body.action)) return reply(400);
        const reset = body.action === "reset";
        const fields = ["target","role","revision","action"];
        if (reset) {
            fields.push("verified","password");
            if (body.verified !== true || typeof body.password !== "string" ||
                body.password.length > 128 || [...body.password].length < 8 ||
                !/[0-9]/.test(body.password)) return reply(400);
        }
        if (Object.keys(body).some(name => !fields.includes(name))) return reply(400);

        const service = {apikey: key, Authorization: "Bearer " + key};
        let audit: ((outcome: string) => void) | undefined;
        try {
            const auth = await send(base + "/auth/v1/user", {
                headers: {apikey: key, Authorization: token}, signal: AbortSignal.timeout(8000)
            });
            if (!auth.ok) return reply(auth.status >= 500 ? 503 : 401);
            const actor = (await auth.json()).id;
            if (typeof actor !== "string" || !uuid.test(actor) || actor === body.target) return reply(403);
            const profiles = await send(base + "/rest/v1/profiles?select=id,active,role,management_revision&id=in.(" +
                actor + "," + body.target + ")", {headers: service, signal: AbortSignal.timeout(8000)});
            if (!profiles.ok) return reply(503);
            const rows = await profiles.json();
            const caller = rows.find((row: {id: string}) => row.id === actor);
            const target = rows.find((row: {id: string}) => row.id === body.target);
            if (caller?.active !== true || caller.role !== "control_escolar") return reply(403);
            if (target?.active !== true || target.role !== body.role ||
                target.management_revision !== body.revision) return reply(409);
            if (!reset) return reply(200);

            audit = outcome => console.info(JSON.stringify({
                action:"reset-password", actor_id:actor, target_id:body.target, outcome
            }));
            audit("requested");
            const result = await send(base + "/auth/v1/admin/users/" + body.target, {
                method: "PUT", headers: {...service, "Content-Type":"application/json"},
                body: JSON.stringify({password: body.password}), signal: AbortSignal.timeout(10000)
            });
            if ([400,422,429].includes(result.status)) {
                audit("rejected");
                return reply(result.status === 429 ? 429 : 422);
            }
            if (!result.ok || (await result.json()).id !== body.target) {
                audit("unconfirmed");
                return reply(502);
            }
            audit("completed");
            return reply(200);
        } catch {
            audit?.("unconfirmed");
            return reply(503);
        }
    };
}

if (typeof Deno !== "undefined") Deno.serve(createHandler(Deno.env));
