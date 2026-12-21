import { getSessionContext } from "@/lib/auth";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { getCloudflareContext } from "@opennextjs/cloudflare";

type MixerBinding = {
  idFromName(name: string): unknown;
  get(id: unknown): { fetch(url: string, init: RequestInit): Promise<Response> };
};

export async function POST(request: Request) {
  const origin = process.env.NEXT_PUBLIC_SITE_URL || "https://media.imamalicenter.org";
  if (
    !origin ||
    request.headers.get("origin") !== new URL(origin).origin ||
    request.headers.get("content-type") !== "application/json"
  ) {
    return Response.json({ error: "Site origin required" }, { status: 403 });
  }
  const session = await getSessionContext();
  if (!session || session.mode !== "supabase") {
    return Response.json({ error: "Sign in with an active IAC account" }, { status: 401 });
  }
  const { user } = session;
  const roles =
    user.id === process.env.MIXER_CMO_USER_ID ? ["Administrator"] : (user.accessRoles ?? [user.role]);
  const input = await request.json().catch(() => null);
  if (!input || typeof input !== "object")
    return Response.json({ error: "JSON object required" }, { status: 400 });
  const { IAC_MIXER: hub } = getCloudflareContext().env as CloudflareEnv & { IAC_MIXER: MixerBinding };
  const send = (path: string, body: object) =>
    hub
      .get(hub.idFromName("iac-dlz"))
      .fetch("https://mixer.internal/" + path, {
        method: "POST",
        body: JSON.stringify({ uid: user.id, roles, ...body }),
      });
  if (input.action === "access" || input.action === "grant") {
    const denied = () =>
      Response.json({ error: "Administrator access required or account protected" }, { status: 403 });
    if (!roles.includes("Administrator")) return denied();
    if (input.action === "access") return send("manage", {});
    const target = input.target;
    if (
      typeof target !== "string" ||
      !/^[0-9a-f-]{36}$/.test(target) ||
      target === user.id ||
      target === process.env.MIXER_CMO_USER_ID
    )
      return denied();
    const db = await createSupabaseServerClient();
    const { data: p, error } = await db
      .from("profiles")
      .select("id,role,access_roles,active")
      .eq("id", target)
      .single();
    if (error || !p?.active || p.role === "Administrator" || p.access_roles?.includes("Administrator"))
      return denied();
    return send("manage", { target, grant: input.grant });
  }
  if (input.nonce === undefined) {
    const res = await send("access", {});
    const access = (await res.json()) as { rights: string[] };
    if (!access.rights.includes("status"))
      return Response.json({ error: "Mixer access denied" }, { status: 403 });
    return Response.json({ url: "wss://media.imamalicenter.org/api/mixer/monitor", rights: access.rights });
  }
  if (typeof input.nonce !== "string" || !/^[0-9a-f-]{36}$/.test(input.nonce))
    return Response.json({ error: "Invalid challenge" }, { status: 400 });
  const response = await hub.get(hub.idFromName("iac-dlz")).fetch("https://mixer.internal/issue", {
    method: "POST",
    body: JSON.stringify({ nonce: input.nonce, uid: user.id, name: user.fullName, roles }),
  });
  if (!response.ok) return Response.json({ error: "Mixer unavailable" }, { status: 503 });
  return Response.json({ ticket: await response.json() });
}
