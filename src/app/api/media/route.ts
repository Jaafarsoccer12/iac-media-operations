import { NextResponse } from "next/server";
import { getSessionContext } from "@/lib/auth";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { hasAccessRole, hasManagerAccess } from "@/lib/roles";

export const dynamic = "force-dynamic";

const acceptedTypes = new Set([
  "image/jpeg", "image/png", "image/webp", "image/gif", "video/mp4", "video/webm",
  "video/quicktime", "audio/mpeg", "audio/mp4", "application/pdf",
]);
const extensions: Record<string, string> = {
  "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp", "image/gif": "gif",
  "video/mp4": "mp4", "video/webm": "webm", "video/quicktime": "mov", "audio/mpeg": "mp3",
  "audio/mp4": "m4a", "application/pdf": "pdf",
};

export async function POST(request: Request) {
  const context = await getSessionContext();
  if (!context) return NextResponse.json({ error: "Sign in to upload media." }, { status: 401 });
  let form: FormData;
  try { form = await request.formData(); }
  catch { return NextResponse.json({ error: "Choose a media file to upload." }, { status: 400 }); }
  const kind = form.get("kind");
  const file = form.get("file");
  if ((kind !== "chat" && kind !== "asset" && kind !== "sop") || !(file instanceof File)) return NextResponse.json({ error: "Choose a valid media file." }, { status: 400 });
  if (kind === "asset" && !hasAccessRole(context.user.accessRoles, context.user.role, "Administrator")) return NextResponse.json({ error: "Only an administrator can change equipment photos." }, { status: 403 });
  if (kind === "sop" && !hasManagerAccess(context.user.accessRoles, context.user.role)) return NextResponse.json({ error: "Only the administrator or director can add SOP photos." }, { status: 403 });
  if (!acceptedTypes.has(file.type)) return NextResponse.json({ error: "Use an image, video, audio file, or PDF." }, { status: 400 });
  if ((kind === "asset" || kind === "sop") && !file.type.startsWith("image/")) return NextResponse.json({ error: "Equipment and SOP photos must be image files." }, { status: 400 });
  const maxBytes = context.mode === "demo" ? kind === "chat" ? 10 * 1024 * 1024 : 8 * 1024 * 1024 : kind === "asset" || kind === "sop" ? 15 * 1024 * 1024 : 50 * 1024 * 1024;
  if (file.size < 1 || file.size > maxBytes) return NextResponse.json({ error: `This file is too large. Maximum size: ${Math.round(maxBytes / 1024 / 1024)} MB.` }, { status: 400 });
  const bytes = Buffer.from(await file.arrayBuffer());

  if (context.mode === "demo") {
    const path = `data:${file.type};base64,${bytes.toString("base64")}`;
    return NextResponse.json({ path, url: path, name: file.name.slice(0, 180), mimeType: file.type, size: file.size });
  }

  const supabase = await createSupabaseServerClient();
  const folder = kind === "asset" ? "assets" : kind === "sop" ? "sops" : "chat";
  const path = `${context.user.id}/${folder}/${crypto.randomUUID()}.${extensions[file.type]}`;
  const { error: uploadError } = await supabase.storage.from("crew-media").upload(path, bytes, { contentType: file.type, upsert: false });
  if (uploadError) return NextResponse.json({ error: uploadError.message }, { status: 400 });
  const { data, error } = await supabase.storage.from("crew-media").createSignedUrl(path, 60 * 60);
  if (error || !data?.signedUrl) return NextResponse.json({ error: error?.message ?? "The upload link could not be created." }, { status: 503 });
  return NextResponse.json({ path, url: data.signedUrl, name: file.name.slice(0, 180), mimeType: file.type, size: file.size });
}
