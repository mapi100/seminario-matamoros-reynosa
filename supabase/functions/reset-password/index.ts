// Only Supabase Auth can change credentials. Never log request bodies, tokens or Auth responses.
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
type Env = { get: (name: string) => string | undefined };

function defaultKey(env: Env, name: string, prefix: string) {
    try {
        const value = JSON.parse(env.get(name) || "{}").default;
        if (typeof value === "string" && value.startsWith(prefix)) return value;
    } catch { /* Fall back to legacy keys without logging secrets. */ }
}

export function createHandler(env: Env, send = fetch) {
    const origin = env.get("PORTAL_ORIGIN") || "https://seminariomr.org";
    const base = env.get("SUPABASE_URL");
    const publicKey = defaultKey(env, "SUPABASE_PUBLISHABLE_KEYS", "sb_publishable_") || env.get("SUPABASE_ANON_KEY");
    const key = defaultKey(env, "SUPABASE_SECRET_KEYS", "sb_secret_") || env.get("SUPABASE_SERVICE_ROLE_KEY");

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
        let stage = "CONFIG";
        function failure(upstream?: number) {
            const code = "RP_" + stage;
            console.error(JSON.stringify({code, upstream}));
            return Response.json({ok:false, code}, {status:503, headers});
        }
        if (!key || !publicKey || !base) return failure();
        if (!request.headers.get("Content-Type")?.startsWith("application/json")) return reply(400);
        const body = await request.json().catch(() => null);
        if (!body || typeof body.target !== "string" || !uuid.test(body.target) ||
            !["student","professor"].includes(body.role) || !Number.isSafeInteger(body.revision) ||
            body.revision < 0 || !["check","reset"].includes(body.action)) return reply(400);
        const reset = body.action === "reset";
        const fields = ["target","role","revision","action","search"];
        if (body.search !== undefined && (typeof body.search !== "string" || body.search.length > 160)) return reply(400);
        if (reset) {
            fields.push("verified","password");
            if (body.verified !== true || typeof body.password !== "string" ||
                body.password.length > 128 || [...body.password].length < 8 ||
                !/[0-9]/.test(body.password)) return reply(400);
        }
        if (Object.keys(body).some(name => !fields.includes(name))) return reply(400);

        const session = {apikey: publicKey, Authorization: token};
        let audit: ((outcome: string) => void) | undefined;
        try {
            stage = "AUTH";
            const auth = await send(base + "/auth/v1/user", {
                headers: session, signal: AbortSignal.timeout(8000)
            });
            if (!auth.ok) return [401,403].includes(auth.status) ? reply(401) : failure(auth.status);
            const actor = (await auth.json()).id;
            if (typeof actor !== "string" || !uuid.test(actor) || actor === body.target) return reply(403);

            stage = "PROFILE";
            const profile = await send(base + "/rest/v1/profiles?select=role,active&id=eq." + actor, {
                headers: session, signal: AbortSignal.timeout(8000)
            });
            if (!profile.ok) return failure(profile.status);
            const [caller] = await profile.json();
            if (caller?.active !== true || caller.role !== "control_escolar") return reply(403);

            // Personas checks auth.uid() and the active role again in SQL.
            // Search only narrows results. Always verify UUID, role and revision.
            stage = "PEOPLE";
            let target;
            for (let offset = 0; offset <= 100000; offset += 100) {
                const directory = await send(base + "/rest/v1/rpc/portal_people_by_role", {
                    method:"POST", headers:{...session, "Content-Type":"application/json"},
                    body:JSON.stringify({p_role:body.role, p_search:body.search || "", p_offset:offset, p_limit:100}),
                    signal:AbortSignal.timeout(8000)
                });
                if (!directory.ok) return directory.status === 403 ? reply(403) : failure(directory.status);
                const page = await directory.json();
                target = page.items.find((row: {id:string}) => row.id === body.target);
                if (target || !page.has_more || !page.items.length) break;
            }
            if (target?.active !== true || target.role !== body.role ||
                target.management_revision !== body.revision) return reply(409);
            if (!reset) return reply(200);

            audit = outcome => console.info(JSON.stringify({
                action:"reset-password", actor_id:actor, target_id:body.target, outcome
            }));
            audit("requested");
            stage = "SAVE";
            const service = new Headers({"Content-Type":"application/json", apikey:key});
            if (!key.startsWith("sb_secret_")) service.set("Authorization", "Bearer " + key);
            const result = await send(base + "/auth/v1/admin/users/" + body.target, {
                method: "PUT", headers: service,
                body: JSON.stringify({password: body.password}), signal: AbortSignal.timeout(10000)
            });
            if ([400,422,429].includes(result.status)) {
                audit("rejected");
                return reply(result.status === 429 ? 429 : 422);
            }
            if (!result.ok || (await result.json()).id !== body.target) {
                audit("unconfirmed");
                return failure(result.status);
            }
            audit("completed");
            return reply(200);
        } catch {
            audit?.("unconfirmed");
            return failure();
        }
    };
}

if (typeof Deno !== "undefined") Deno.serve(createHandler(Deno.env));
