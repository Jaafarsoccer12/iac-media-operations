import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import type { User } from "@supabase/supabase-js";
import { getSessionContext } from "@/lib/auth";
import { hasSupabaseAdminConfig, createSupabaseAdminClient } from "@/lib/supabase/admin";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { createDemoTeamAccount, listDemoTeamAccounts, resetDemoTeamPassword, setDemoTeamPassword, updateDemoTeamAccount } from "@/lib/store";
import type { AppRole } from "@/lib/types";
import { hasAccessRole, hasManagerAccess, primaryAccessRole } from "@/lib/roles";

export const dynamic = "force-dynamic";

const roleSchema = z.enum(["Administrator", "Director", "Videographer", "Video Switcher Operator", "Camera Operator", "PTZ Camera Operator", "Audio Operator", "Equipment Manager", "Video Operator", "Photography"]);
const envelopeSchema = z.object({ action: z.string(), payload: z.record(z.string(), z.unknown()).default({}) });
const usernameSchema = z.string().trim().min(3).max(32).regex(/^[a-zA-Z0-9][a-zA-Z0-9._-]*$/).transform((value) => value.toLowerCase());
const avatarSchema = z.string().trim().max(400_000).refine((value) => !value || /^https?:\/\/[^\s]+$/i.test(value) || /^data:image\/jpeg;base64,[A-Za-z0-9+/]+={0,2}$/.test(value), "Choose a JPEG photo or use a secure image link.").default("");
const accessRolesSchema = z.array(roleSchema).min(1).max(10);
const customAccessRolesSchema = z.array(z.string().trim().min(2).max(80)).max(30).default([]).refine((roles) => new Set(roles).size === roles.length, "Choose each custom role once.");
const inviteSchema = z.object({ fullName: z.string().trim().min(1).max(120), email: z.email().trim().max(254), username: usernameSchema, jobTitle: z.string().trim().max(240).default(""), avatarUrl: avatarSchema, accessRoles: accessRolesSchema, customAccessRoles: customAccessRolesSchema });
const demoInviteSchema = z.object({ fullName: z.string().trim().min(1).max(120), username: usernameSchema.optional(), jobTitle: z.string().trim().max(240).default(""), avatarUrl: avatarSchema, accessRoles: accessRolesSchema });
const updateSchema = z.object({ memberId: z.uuid(), fullName: z.string().trim().min(1).max(120), email: z.email().trim().max(254), username: usernameSchema, jobTitle: z.string().trim().max(240).default(""), avatarUrl: avatarSchema, accessRoles: accessRolesSchema, customAccessRoles: customAccessRolesSchema, active: z.boolean() });
const demoUpdateSchema = z.object({ memberId: z.string().min(1), fullName: z.string().trim().min(1).max(120), username: usernameSchema, jobTitle: z.string().trim().max(240).default(""), avatarUrl: avatarSchema, accessRoles: accessRolesSchema, active: z.boolean() });
const resetSchema = z.object({ memberId: z.uuid() });
const setPasswordSchema = z.object({ memberId: z.string().min(1), password: z.string().min(4).max(128), confirmPassword: z.string().min(4).max(128) }).refine((value) => value.password === value.confirmPassword, { message: "The passwords do not match.", path: ["confirmPassword"] });

function redirectUrl(request: NextRequest) {
  const baseUrl = process.env.NEXT_PUBLIC_SITE_URL?.trim() || request.nextUrl.origin;
  const target = new URL("/auth/callback", baseUrl);
  target.searchParams.set("next", "/set-password");
  return target.toString();
}

async function writeAudit(actorId: string, action: string, memberId: string, metadata: Record<string, unknown> = {}) {
  const admin = createSupabaseAdminClient();
  const { error } = await admin.from("audit_logs").insert({ actor_id: actorId, action, target_type: "profile", target_id: memberId, metadata });
  if (error) throw new Error("The account changed, but its audit entry could not be saved. Contact the system administrator.");
}

async function listMembers() {
  const admin = createSupabaseAdminClient();
  const profilesResult = await admin.from("profiles").select("id,full_name,username,avatar_url,job_title,role,access_roles,custom_access_roles,active,qualification_status,created_at").order("full_name");
  if (profilesResult.error) {
    const message = profilesResult.error.message.toLowerCase();
    if (profilesResult.error.code === "42501") {
      throw new Error("Cloudflare is using a public Supabase key for team accounts. Set the encrypted SUPABASE_SERVICE_ROLE_KEY to this project's Supabase Secret key (sb_secret_…). A Publishable key (sb_publishable_…) cannot manage accounts.");
    }
    if (/invalid jwt|jwt expired|unauthori[sz]ed|api key/.test(message)) {
      throw new Error("Supabase rejected the account-management server key. Confirm it is encrypted in the Worker and matches the configured Supabase project.");
    }
    if (["42703", "PGRST204", "PGRST205"].includes(profilesResult.error.code ?? "")) {
      throw new Error("Team account fields are missing. Apply Supabase migrations 202610260005 and 202610260006.");
    }
    throw new Error("Team profiles could not be loaded. Check the server key and team-account database setup.");
  }

  const authUsers: User[] = [];
  for (let page = 1; page <= 200; page += 1) {
    const { data, error } = await admin.auth.admin.listUsers({ page, perPage: 1000 });
    if (error) throw new Error("Sign-in accounts could not be loaded.");
    authUsers.push(...data.users);
    if (data.users.length < 1000) break;
  }
  const byId = new Map(authUsers.map((authUser) => [authUser.id, authUser]));
  return (profilesResult.data ?? []).map((profile) => {
    const authUser = byId.get(profile.id);
    return {
      id: profile.id,
      fullName: profile.full_name,
      email: authUser?.email ?? "",
      username: profile.username ?? "",
      jobTitle: profile.job_title ?? "",
      avatarUrl: profile.avatar_url ?? "",
      role: profile.role as AppRole,
      accessRoles: (profile.access_roles as AppRole[] | null) ?? [profile.role as AppRole],
      customAccessRoles: (profile.custom_access_roles as string[] | null) ?? [],
      active: profile.active,
      qualification: profile.qualification_status,
      createdAt: authUser?.created_at ?? profile.created_at,
      lastSignInAt: authUser?.last_sign_in_at ?? null,
      emailConfirmed: Boolean(authUser?.email_confirmed_at),
    };
  });
}

export async function GET() {
  const context = await getSessionContext();
  if (!context) return NextResponse.json({ error: "Sign in to manage team accounts." }, { status: 401 });
  if (!hasManagerAccess(context.user.accessRoles, context.user.role)) return NextResponse.json({ error: "Only an administrator or director can manage sign-in accounts." }, { status: 403 });
  if (context.mode === "demo") return NextResponse.json({ ready: true, reason: "local-accounts", members: await listDemoTeamAccounts() });
  if (!hasSupabaseAdminConfig()) return NextResponse.json({ ready: false, reason: "server-key-missing", members: [] });
  try {
    return NextResponse.json({ ready: true, members: await listMembers() });
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "Team accounts could not be loaded." }, { status: 503 });
  }
}

export async function POST(request: NextRequest) {
  const context = await getSessionContext();
  if (!context) return NextResponse.json({ error: "Your session has expired. Sign in again." }, { status: 401 });
  const isAdministrator = hasAccessRole(context.user.accessRoles, context.user.role, "Administrator");
  if (!isAdministrator && !hasAccessRole(context.user.accessRoles, context.user.role, "Director")) return NextResponse.json({ error: "Only an administrator or director can manage sign-in accounts." }, { status: 403 });

  const parsed = envelopeSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "The account request could not be understood." }, { status: 400 });
  if (["team_reset_password", "team_set_password", "team_activate_invitation"].includes(parsed.data.action) && !isAdministrator) return NextResponse.json({ error: "Only an administrator can manage a team member's sign-in." }, { status: 403 });

  if (parsed.data.action === "team_update_roles") {
    const values = z.object({ memberId: z.uuid(), accessRoles: accessRolesSchema }).safeParse(parsed.data.payload);
    if (!values.success) return NextResponse.json({ error: values.error.issues.map((issue) => issue.message).join(" ") }, { status: 400 });
    if (!isAdministrator && values.data.accessRoles.includes("Administrator")) return NextResponse.json({ error: "Only an administrator can grant administrator access." }, { status: 403 });
    try {
      if (context.mode === "demo") {
        const current = (await listDemoTeamAccounts()).find((member) => member.id === values.data.memberId);
        if (!current) return NextResponse.json({ error: "That team member could not be found." }, { status: 404 });
        if (!isAdministrator && (current.accessRoles ?? [current.role]).includes("Administrator")) return NextResponse.json({ error: "Only an administrator can edit an administrator account." }, { status: 403 });
        const role = primaryAccessRole(values.data.accessRoles, "Videographer");
        await updateDemoTeamAccount({ memberId: current.id, fullName: current.fullName, username: current.username, jobTitle: current.jobTitle, avatarUrl: current.avatarUrl ?? "", accessRoles: values.data.accessRoles, active: current.active }, context.user.id);
        return NextResponse.json({ ok: true, role });
      }
      const supabase = await createSupabaseServerClient();
      const { error } = await supabase.rpc("admin_update_profile_roles", { p_member_id: values.data.memberId, p_access_roles: values.data.accessRoles });
      if (error) throw new Error(error.message);
      return NextResponse.json({ ok: true });
    } catch (error) {
      return NextResponse.json({ error: error instanceof Error ? error.message : "App access roles could not be updated." }, { status: 400 });
    }
  }

  if (context.mode === "demo") {
    try {
      if (parsed.data.action === "team_invite") {
        const values = demoInviteSchema.safeParse(parsed.data.payload);
        if (!values.success) return NextResponse.json({ error: values.error.issues.map((issue) => issue.message).join(" ") }, { status: 400 });
        if (!isAdministrator && values.data.accessRoles.includes("Administrator")) return NextResponse.json({ error: "Only an administrator can grant administrator access." }, { status: 403 });
        const account = await createDemoTeamAccount(values.data, context.user.id);
        return NextResponse.json({ ok: true, ...account });
      }
      if (parsed.data.action === "team_update_member") {
        const values = demoUpdateSchema.safeParse(parsed.data.payload);
        if (!values.success) return NextResponse.json({ error: values.error.issues.map((issue) => issue.message).join(" ") }, { status: 400 });
        const current = (await listDemoTeamAccounts()).find((member) => member.id === values.data.memberId);
        if (!current) return NextResponse.json({ error: "That team member could not be found." }, { status: 404 });
        if (!isAdministrator && ((current.accessRoles ?? [current.role]).includes("Administrator") || values.data.accessRoles.includes("Administrator"))) return NextResponse.json({ error: "Only an administrator can change an administrator account or grant administrator access." }, { status: 403 });
        return NextResponse.json(await updateDemoTeamAccount(values.data, context.user.id));
      }
      if (parsed.data.action === "team_reset_password") {
        const values = z.object({ memberId: z.string().min(1) }).safeParse(parsed.data.payload);
        if (!values.success) return NextResponse.json({ error: "Choose a valid team account." }, { status: 400 });
        const current = (await listDemoTeamAccounts()).find((member) => member.id === values.data.memberId);
        if (!current) return NextResponse.json({ error: "That team member could not be found." }, { status: 404 });
        if (!isAdministrator && (current.accessRoles ?? [current.role]).includes("Administrator")) return NextResponse.json({ error: "Only an administrator can reset an administrator account's password." }, { status: 403 });
        return NextResponse.json({ ok: true, ...(await resetDemoTeamPassword(values.data.memberId, context.user.id)) });
      }
      if (parsed.data.action === "team_set_password") {
        const values = setPasswordSchema.safeParse(parsed.data.payload);
        if (!values.success) return NextResponse.json({ error: values.error.issues.map((issue) => issue.message).join(" ") }, { status: 400 });
        const result = await setDemoTeamPassword(values.data.memberId, values.data.password, context.user.id);
        return NextResponse.json({ ok: true, username: result.username });
      }
      return NextResponse.json({ error: "That account action is not available." }, { status: 400 });
    } catch (error) {
      return NextResponse.json({ error: error instanceof Error ? error.message : "The account could not be updated." }, { status: 400 });
    }
  }
  if (!hasSupabaseAdminConfig()) return NextResponse.json({ error: "Account invitations need the server-side Supabase service key. Add it to the server environment and restart the app." }, { status: 503 });
  const admin = createSupabaseAdminClient();

  try {
    if (parsed.data.action === "team_invite") {
      const values = inviteSchema.safeParse(parsed.data.payload);
      if (!values.success) return NextResponse.json({ error: values.error.issues.map((issue) => issue.message).join(" ") }, { status: 400 });
      if (!isAdministrator && values.data.accessRoles.includes("Administrator")) return NextResponse.json({ error: "Only an administrator can grant administrator access." }, { status: 403 });
      const customRolesResult = values.data.customAccessRoles.length ? await admin.from("app_access_role_definitions").select("id,template_role,active").in("id", values.data.customAccessRoles) : { data: [], error: null };
      if (customRolesResult.error || (customRolesResult.data ?? []).length !== values.data.customAccessRoles.length || (customRolesResult.data ?? []).some((role) => !role.active)) return NextResponse.json({ error: "One of those custom access roles is unavailable. Refresh and choose active roles." }, { status: 400 });
      const effectiveRoles = [...new Set([...values.data.accessRoles, ...(customRolesResult.data ?? []).map((role) => role.template_role as AppRole)])];
      const email = values.data.email.toLowerCase();
      const authAvatarUrl = values.data.avatarUrl.startsWith("data:") ? "" : values.data.avatarUrl;
      const { data, error } = await admin.auth.admin.inviteUserByEmail(email, {
        data: { full_name: values.data.fullName, username: values.data.username, job_title: values.data.jobTitle, avatar_url: authAvatarUrl },
        redirectTo: redirectUrl(request),
      });
      if (error || !data.user) {
        const alreadyRegistered = /already|registered|exists/i.test(error?.message ?? "");
        return NextResponse.json({ error: alreadyRegistered ? "That email already has an account. Find it in the team list and update its access." : "The invitation could not be sent. Check the email address and Supabase email delivery settings." }, { status: alreadyRegistered ? 409 : 502 });
      }
      const primaryRole = primaryAccessRole(effectiveRoles, "Videographer");
      const { error: profileError } = await admin.from("profiles").upsert({ id: data.user.id, full_name: values.data.fullName, username: values.data.username, avatar_url: values.data.avatarUrl, job_title: values.data.jobTitle, role: primaryRole, access_roles: effectiveRoles, custom_access_roles: values.data.customAccessRoles, active: true }, { onConflict: "id" });
      if (profileError) {
        await admin.auth.admin.deleteUser(data.user.id);
        return NextResponse.json({ error: "The invite could not be linked to a team profile. Apply the latest account migration and try again." }, { status: 503 });
      }
      await writeAudit(context.user.id, "Invited team member", data.user.id, { email, access_roles: effectiveRoles, custom_access_roles: values.data.customAccessRoles, role: primaryRole, job_title: values.data.jobTitle });
      return NextResponse.json({ ok: true, id: data.user.id });
    }

    if (parsed.data.action === "team_update_member") {
      const values = updateSchema.safeParse(parsed.data.payload);
      if (!values.success) return NextResponse.json({ error: values.error.issues.map((issue) => issue.message).join(" ") }, { status: 400 });
      const memberId = values.data.memberId;
      const { data: current, error: currentError } = await admin.from("profiles").select("id,role,access_roles,custom_access_roles,active").eq("id", memberId).maybeSingle();
      if (currentError || !current) return NextResponse.json({ error: "That team member could not be found." }, { status: 404 });
      const currentRoles = (current.access_roles as AppRole[] | null) ?? [current.role as AppRole];
      const previousCustomRoles = (current.custom_access_roles as string[] | null) ?? [];
      if (!isAdministrator && (currentRoles.includes("Administrator") || values.data.accessRoles.includes("Administrator"))) return NextResponse.json({ error: "Only an administrator can change an administrator account or grant administrator access." }, { status: 403 });
      const customRolesResult = values.data.customAccessRoles.length ? await admin.from("app_access_role_definitions").select("id,template_role,active").in("id", values.data.customAccessRoles) : { data: [], error: null };
      if (customRolesResult.error || (customRolesResult.data ?? []).length !== values.data.customAccessRoles.length || (customRolesResult.data ?? []).some((role) => !role.active && !previousCustomRoles.includes(role.id))) return NextResponse.json({ error: "One of those custom access roles is unavailable. Refresh and choose active roles." }, { status: 400 });
      const effectiveRoles = [...new Set([...values.data.accessRoles, ...(customRolesResult.data ?? []).map((role) => role.template_role as AppRole)])];
      const nextRole = primaryAccessRole(effectiveRoles, "Videographer");
      const removesAdmin = currentRoles.includes("Administrator") && current.active && (!values.data.accessRoles.includes("Administrator") || !values.data.active);
      if (removesAdmin) {
        const { count, error } = await admin.from("profiles").select("id", { count: "exact", head: true }).contains("access_roles", ["Administrator"]).eq("active", true);
        if (error) throw new Error("Administrator access could not be checked.");
        if ((count ?? 0) <= 1) return NextResponse.json({ error: "Keep at least one active administrator so the team does not lose account control." }, { status: 409 });
      }
      const authAvatarUrl = values.data.avatarUrl.startsWith("data:") ? "" : values.data.avatarUrl;
      const { data: authResult, error: authError } = await admin.auth.admin.updateUserById(memberId, { email: values.data.email.trim().toLowerCase(), user_metadata: { full_name: values.data.fullName, username: values.data.username, job_title: values.data.jobTitle, avatar_url: authAvatarUrl } });
      if (authError || !authResult.user) return NextResponse.json({ error: "The sign-in email could not be updated. The person may need to confirm the new address." }, { status: 502 });
      const { error: profileError } = await admin.from("profiles").update({ full_name: values.data.fullName, username: values.data.username, avatar_url: values.data.avatarUrl, job_title: values.data.jobTitle, role: nextRole, access_roles: effectiveRoles, custom_access_roles: values.data.customAccessRoles, active: values.data.active }).eq("id", memberId);
      if (profileError) throw new Error("The sign-in email was updated, but the team profile could not be saved. Apply the latest account migration.");
      await writeAudit(context.user.id, "Updated team account", memberId, { email: values.data.email.trim().toLowerCase(), access_roles: effectiveRoles, custom_access_roles: values.data.customAccessRoles, role: nextRole, active: values.data.active, job_title: values.data.jobTitle });
      return NextResponse.json({ ok: true });
    }

    if (parsed.data.action === "team_reset_password") {
      const values = resetSchema.safeParse(parsed.data.payload);
      if (!values.success) return NextResponse.json({ error: "Choose a valid team account." }, { status: 400 });
      const { data: member, error: memberError } = await admin.from("profiles").select("id,active,role,access_roles").eq("id", values.data.memberId).maybeSingle();
      if (memberError || !member) return NextResponse.json({ error: "That team member could not be found." }, { status: 404 });
      if (!isAdministrator && (((member.access_roles as AppRole[] | null) ?? [member.role as AppRole]).includes("Administrator"))) return NextResponse.json({ error: "Only an administrator can reset an administrator account's password." }, { status: 403 });
      if (!member.active) return NextResponse.json({ error: "Enable this account before sending a password setup link." }, { status: 409 });
      const users = await admin.auth.admin.getUserById(values.data.memberId);
      const email = users.data.user?.email;
      if (users.error || !email) return NextResponse.json({ error: "This account does not have a sign-in email." }, { status: 404 });
      const supabase = await createSupabaseServerClient();
      const { error } = await supabase.auth.resetPasswordForEmail(email, { redirectTo: redirectUrl(request) });
      if (error) return NextResponse.json({ error: "The password setup email could not be sent. Check Supabase email delivery settings." }, { status: 502 });
      await writeAudit(context.user.id, "Sent password setup link", values.data.memberId, { email });
      return NextResponse.json({ ok: true });
    }

    if (parsed.data.action === "team_set_password") {
      const values = setPasswordSchema.safeParse(parsed.data.payload);
      if (!values.success) return NextResponse.json({ error: values.error.issues.map((issue) => issue.message).join(" ") }, { status: 400 });
      const { data: member, error: memberError } = await admin.from("profiles").select("id,active").eq("id", values.data.memberId).maybeSingle();
      if (memberError || !member) return NextResponse.json({ error: "That team member could not be found." }, { status: 404 });
      if (!member.active) return NextResponse.json({ error: "Enable this account before setting its password." }, { status: 409 });
      const { error } = await admin.auth.admin.updateUserById(values.data.memberId, { password: values.data.password, email_confirm: true });
      if (error) return NextResponse.json({ error: "The password could not be saved. Use at least 4 characters and try again." }, { status: 400 });
      await writeAudit(context.user.id, "Set team account password", values.data.memberId);
      return NextResponse.json({ ok: true });
    }

    if (parsed.data.action === "team_activate_invitation") {
      const values = z.object({ memberId: z.uuid() }).safeParse(parsed.data.payload);
      if (!values.success) return NextResponse.json({ error: "Choose a valid team account." }, { status: 400 });
      const { data: member, error: memberError } = await admin.from("profiles").select("id,active").eq("id", values.data.memberId).maybeSingle();
      if (memberError || !member) return NextResponse.json({ error: "That team member could not be found." }, { status: 404 });
      if (!member.active) return NextResponse.json({ error: "Enable this account before activating its invitation." }, { status: 409 });
      const { data: authResult, error: authError } = await admin.auth.admin.updateUserById(values.data.memberId, { email_confirm: true });
      if (authError || !authResult.user) return NextResponse.json({ error: "The invitation could not be activated. Try again or reset the member's password." }, { status: 502 });
      await writeAudit(context.user.id, "Activated team member invitation", values.data.memberId);
      return NextResponse.json({ ok: true });
    }

    return NextResponse.json({ error: "That account action is not available." }, { status: 400 });
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "The account could not be updated." }, { status: 503 });
  }
}
