import { getSessionContext } from "@/lib/auth";
import { permissions } from "../../../../mixer/policy.mjs";
import { getCloudflareContext } from "@opennextjs/cloudflare";

type MixerBinding = {
  idFromName(name:string):unknown;
  get(id:unknown):{fetch(url:string,init:RequestInit):Promise<Response>};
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
  const rights = permissions(roles);
  if (!rights.includes("status")) return Response.json({ error: "Mixer access denied" }, { status: 403 });
  const url = "wss://media.imamalicenter.org/api/mixer/monitor";
  const input = await request.json().catch(() => null);
  if (input?.nonce === undefined) return Response.json({ url, rights });
  if (typeof input.nonce !== "string" || !/^[0-9a-f-]{36}$/.test(input.nonce)) {
    return Response.json({ error: "Invalid challenge" }, { status: 400 });
  }
  // Only an internal Worker binding can issue sessions. No public route forwards /issue.
  const { IAC_MIXER: hub } = getCloudflareContext().env as CloudflareEnv & {IAC_MIXER:MixerBinding};
  const response = await hub.get(hub.idFromName("iac-dlz")).fetch("https://mixer.internal/issue", {
    method: "POST",
    body: JSON.stringify({nonce:input.nonce,uid:user.id,name:user.fullName,roles})
  });
  if (!response.ok) return Response.json({error:"Mixer unavailable"}, {status:503});
  return Response.json({ticket:await response.json(),rights});
}
