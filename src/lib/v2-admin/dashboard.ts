import path from "node:path";
import Database from "better-sqlite3";
import { localTestAccessEnabled, requireV2Session, sameOriginMutation, type StudioUser } from "../v2-auth/session";
import { dataRoot, listProjects } from "../v2/store";
import { providerMetadata } from "../v2-providers/store";
import { isAccountPaused } from "./controls";
import { mailConfiguration } from "../v2-auth/mail";

export type AdminAccount = {
  id: string; username: string; email: string | null; emailVerified: boolean; createdAt: number; activeSessions: number; paused: boolean;
  provider: string | null; model: string | null; voiceConfigured: boolean; providerError: boolean;
};
export type AdminProject = { id: string; ownerUsername: string; name: string; status: string; updatedAt: string; deployed: boolean };
export type SetupCheck = { id: string; label: string; status: "ready" | "needed" | "unavailable"; detail: string };
export type AdminDashboard = {
  viewer: { username: string; access: "configured" | "local" };
  accounts: AdminAccount[]; projects: AdminProject[]; checks: SetupCheck[]; checkedAt: string;
};

function withAccountDb<T>(work: (db: Database.Database) => T) {
  const db = new Database(path.join(dataRoot(), "accounts.sqlite"), { readonly: true });
  try { return work(db); } finally { db.close(); }
}
export function accountExists(userId: string) {
  return withAccountDb(db => !!db.prepare("SELECT id FROM accounts WHERE id=?").get(userId));
}
export async function authorizeAdmin(request: Request, mutation = false): Promise<
  { response: Response } | { session: StudioUser; access: "configured" | "local" }
> {
  const headers = { "Cache-Control": "no-store" };
  if ((mutation || request.headers.has("origin") || request.headers.get("sec-fetch-site") === "cross-site") && !sameOriginMutation(request)) {
    return { response: Response.json({ error: "Request origin does not match the studio." }, { status: 403, headers }) };
  }
  const session = await requireV2Session(request);
  if (!session) return { response: Response.json({ error: "Sign in to the studio first." }, { status: 401, headers }) };
  const configured = (process.env.VIBEKIDDING_ADMIN_USERNAMES || "").split(",").map(name => name.trim().toLowerCase()).filter(Boolean);
  if (configured.includes(session.username.toLowerCase())) return { session, access: "configured" };
  // An explicit operator list takes precedence over the local single-account convenience.
  if (!configured.length && localTestAccessEnabled(request)) {
    const accounts = withAccountDb(db => db.prepare("SELECT id FROM accounts LIMIT 2").all()) as { id: string }[];
    if (accounts.length === 1 && accounts[0].id === session.userId) return { session, access: "local" };
  }
  return { response: Response.json({ error: "This account does not have control panel access. Configure its username in VIBEKIDDING_ADMIN_USERNAMES on the server." }, { status: 403, headers }) };
}

export async function adminDashboard(viewer: StudioUser, access: "configured" | "local", transport: typeof fetch = fetch): Promise<AdminDashboard> {
  const accounts = withAccountDb(db => {
    const columns = db.prepare("PRAGMA table_info(accounts)").all() as { name: string }[];
    const hasEmail = columns.some(column => column.name === "email");
    const hasVerified = columns.some(column => column.name === "email_verified_at");
    return db.prepare(`SELECT id, username, ${hasEmail ? "email" : "NULL AS email"}, ${hasVerified ? "email_verified_at" : "NULL"} AS emailVerifiedAt, created_at AS createdAt,
      (SELECT count(*) FROM sessions WHERE user_id=accounts.id AND expires_at>?) AS activeSessions
      FROM accounts ORDER BY created_at DESC LIMIT 200`).all(Date.now());
  }) as (Omit<AdminAccount, "provider" | "model" | "voiceConfigured" | "providerError" | "paused" | "emailVerified"> & { emailVerifiedAt: number | null })[];
  const summaries = await Promise.all(accounts.map(async account => {
    let provider: string | null = null, model: string | null = null, voiceConfigured = false, providerError = false;
    try {
      const settings = await providerMetadata(account.id);
      provider = settings.selectedProvider;
      model = settings.providers.find(item => item.provider === provider)?.model || null;
      voiceConfigured = settings.voice.configured && !!settings.voice.agentId;
    } catch { providerError = true; }
    const projects = (await listProjects(account.id)).slice(0, 500).map(project => ({
      id: project.id, ownerUsername: account.username, name: project.name, status: project.status,
      updatedAt: project.updatedAt, deployed: !!project.deployedVersionId,
    }));
    const { emailVerifiedAt, ...summary } = account;
    return { account: { ...summary, emailVerified: !!account.email && !!emailVerifiedAt, provider, model, voiceConfigured, providerError, paused: isAccountPaused(account.id) }, projects };
  }));
  const checks: SetupCheck[] = [];
  const controller = process.env.VIBEKIDDING_CONTROLLER_URL, token = process.env.VIBEKIDDING_CONTROLLER_TOKEN;
  if (controller && token) {
    try {
      const response = await transport(new URL("/status", controller), { headers: { authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(6000), cache: "no-store" });
      const result = await response.json().catch(() => null);
      const ready = response.ok && result?.ready === true;
      checks.push({ id: "controller", label: "Build and deployment engine", status: ready ? "ready" : "unavailable", detail: ready ? "Controller accepted the Docker engine check." : "The controller could not confirm Docker readiness." });
    } catch { checks.push({ id: "controller", label: "Build and deployment engine", status: "unavailable", detail: "The controller could not be reached. Check the running Docker services." }); }
  } else checks.push({ id: "controller", label: "Build and deployment engine", status: "needed", detail: "Configure the controller URL and token on the studio server." });
  const mail = mailConfiguration();
  checks.push({ id: "mail", label: "Optional email sign-in sender", status: mail.configured ? "ready" : "needed", detail: mail.configured ? `${mail.provider === "smtp" ? "SMTP" : "Resend"} sender configuration is present. Real inbox delivery still needs verification.` : "Email sign-in is optional for local use. Configure a sender when you are ready to invite families." });
  const invitations = (process.env.VIBEKIDDING_INVITED_EMAILS || "").split(",").filter(value => value.trim()).length;
  checks.push({ id: "invitations", label: "Family invitations", status: invitations ? "ready" : "needed", detail: invitations ? `${invitations} email address${invitations === 1 ? " is" : "es are"} invited.` : "Add parent email addresses to the server invitation list." });
  const runtime = process.env.VIBEKIDDING_RUNTIME_ORIGIN;
  checks.push({ id: "runtime", label: "Published app address", status: runtime ? "ready" : "needed", detail: runtime ? "A runtime origin is configured. Test a published app from the devices you will use." : "Configure a separate application runtime origin before public hosting." });
  checks.push({ id: "access", label: "Operator access", status: "ready", detail: access === "local" ? "Single-account local testing is active. Configure operator usernames before public hosting." : "This account is on the configured operator list." });
  return { viewer: { username: viewer.username, access }, accounts: summaries.map(item => item.account), projects: summaries.flatMap(item => item.projects).slice(0, 1000), checks, checkedAt: new Date().toISOString() };
}
