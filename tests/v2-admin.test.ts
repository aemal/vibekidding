import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm, readFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import Database from "better-sqlite3";
import { setupAccount, newSession, endSession } from "../src/lib/v2-auth/session";
import { createProject } from "../src/lib/v2/store";
import { updateProvider } from "../src/lib/v2-providers/store";
import { adminDashboard, authorizeAdmin } from "../src/lib/v2-admin/dashboard";
import { isAccountPaused } from "../src/lib/v2-admin/controls";
import { GET, POST } from "../src/app/api/v2/admin/route";

test("V2 admin permits configured operators or the sole loopback test account and rejects foreign accounts/origins", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "v2-admin-"));
  const env = { VIBEKIDDING_V2_DATA_DIR: root, VIBEKIDDING_PUBLIC_MODE: "0", VIBEKIDDING_LOCAL_TEST_ACCESS: "1", PUBLIC_ORIGIN: "http://localhost:3230", VIBEKIDDING_ADMIN_USERNAMES: "", VIBEKIDDING_CONTROLLER_URL: "", VIBEKIDDING_CONTROLLER_TOKEN: "" };
  const prior = Object.fromEntries(Object.keys(env).map(key => [key, process.env[key]]));
  Object.assign(process.env, env);
  try {
    const operator = await setupAccount("operator", "fixture password"), token = newSession(operator);
    const request = (session = token, method = "GET", body?: unknown, origin = "http://localhost:3230", host = "localhost:3230") => new Request(`http://${host}/api/v2/admin`, {
      method, headers: { cookie: `vk_studio_session=${session}`, host, origin, "content-type": "application/json" }, ...(body ? { body: JSON.stringify(body) } : {}),
    });
    assert.equal((await GET(request("a".repeat(64)))).status, 401);
    assert.equal((await GET(request())).status, 200);
    assert.equal((await GET(request(token, "GET", undefined, "http://foreign.test"))).status, 403);
    assert.equal((await GET(request(token, "GET", undefined, "http://other.test", "other.test"))).status, 403);
    process.env.VIBEKIDDING_PUBLIC_MODE = "1";
    assert.equal((await GET(request())).status, 403);
    process.env.VIBEKIDDING_PUBLIC_MODE = "0";
    process.env.VIBEKIDDING_ADMIN_USERNAMES = "different";
    assert.equal((await GET(request())).status, 403);
    process.env.VIBEKIDDING_ADMIN_USERNAMES = "";
    const db = new Database(path.join(root, "accounts.sqlite"));
    db.prepare("INSERT INTO accounts VALUES (?, ?, ?, ?, ?)").run("second-account", "member", "not-returned-salt", "not-returned-hash", Date.now()); db.close();
    const memberToken = newSession({ userId: "second-account", username: "member" });
    assert.equal((await GET(request())).status, 403, "multiple accounts disable automatic local operator access");
    process.env.VIBEKIDDING_ADMIN_USERNAMES = "OPERATOR";
    assert.equal((await GET(request())).status, 200);
    assert.equal((await GET(request(memberToken))).status, 403);
    assert.equal((await POST(request(memberToken, "POST", { userId: operator.userId, paused: true }))).status, 403);
    assert.equal((await POST(request(token, "POST", { userId: "second-account", paused: true }, "http://foreign.test"))).status, 403);
    assert.equal((await POST(request(token, "POST", { userId: "missing-account", paused: true }))).status, 404);
    assert.equal((await POST(request(token, "POST", { userId: "second-account", paused: "yes" }))).status, 400);
    assert.equal((await POST(request(token, "POST", { userId: "second-account", paused: true, extra: "ignored?" }))).status, 400);
    assert.equal((await POST(request(token, "POST", { userId: "second-account", paused: true }))).status, 200);
    assert.equal(isAccountPaused("second-account"), true);
    assert.equal(isAccountPaused(operator.userId), false);
    const state = await (await GET(request())).json();
    assert.equal(state.accounts.find((account: { id: string }) => account.id === "second-account").paused, true);
    assert.equal((await POST(request(token, "POST", { userId: operator.userId, paused: true }))).status, 200);
    assert.equal(isAccountPaused(operator.userId), true);
    assert.equal((await POST(request(token, "POST", { userId: operator.userId, paused: false }))).status, 200, "a paused operator can resume through its independent admin route");
    const controls = new Database(path.join(root, "admin-controls.sqlite"), { readonly: true });
    assert.equal((controls.prepare("SELECT count(*) AS total FROM control_events").get() as { total: number }).total, 3); controls.close();
    endSession(request());
    assert.equal((await GET(request())).status, 401);
  } finally {
    for (const [key, value] of Object.entries(prior)) { if (value === undefined) delete process.env[key]; else process.env[key] = value; }
    await rm(root, { recursive: true, force: true });
  }
});

test("dashboard limits itself to account/project summaries and redacted setup checks", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "v2-admin-data-"));
  const env = { VIBEKIDDING_V2_DATA_DIR: root, VIBEKIDDING_PUBLIC_MODE: "0", VIBEKIDDING_ADMIN_USERNAMES: "operator", VIBEKIDDING_CONTROLLER_URL: "http://controller:4000", VIBEKIDDING_CONTROLLER_TOKEN: "private-controller-token", VIBEKIDDING_INVITED_EMAILS: "invited-private@example.test", VIBEKIDDING_MAIL_PROVIDER: "resend", RESEND_API_KEY: "private-mail-key", STUDIO_MAIL_FROM: "private-sender@example.test", VIBEKIDDING_RUNTIME_ORIGIN: "http://apps.localhost:3230" };
  const prior = Object.fromEntries(Object.keys(env).map(key => [key, process.env[key]])); Object.assign(process.env, env);
  try {
    const operator = await setupAccount("operator", "private-password"), token = newSession(operator);
    await createProject(operator.userId, "Visible project name", "PRIVATE prompt which must not appear");
    await updateProvider(operator.userId, { provider: "openai", apiKey: "private-openai-key" });
    await updateProvider(operator.userId, { provider: "elevenlabs", apiKey: "private-voice-key", agentId: "private-agent-id" });
    const data = await adminDashboard(operator, "configured", (async (_url, init) => {
      assert.equal(new Headers(init?.headers).get("authorization"), "Bearer private-controller-token");
      return Response.json({ ready: true, secret: "must-not-be-reflected" });
    }) as typeof fetch);
    assert.equal(data.accounts[0].activeSessions, 1);
    assert.equal(data.accounts[0].voiceConfigured, true);
    assert.equal(data.projects[0].name, "Visible project name");
    assert.equal(data.checks.find(check => check.id === "controller")?.status, "ready");
    const unavailable = await adminDashboard(operator, "configured", async () => Response.json({ ready: false }));
    assert.equal(unavailable.checks.find(check => check.id === "controller")?.status, "unavailable");
    const text = JSON.stringify(data);
    for (const secret of [token, "private-openai-key", "private-controller-token", "private-mail-key", "private-voice-key", "private-agent-id", "private-sender@example.test", "invited-private@example.test", "PRIVATE prompt", "password_hash", "salt", "must-not-be-reflected"]) assert.ok(!text.includes(secret), `must not disclose ${secret}`);
    assert.ok(!(await readFile(path.join(root, "providers", operator.userId + ".json"), "utf8")).includes("private-openai-key"));
    const denied = await authorizeAdmin(new Request("http://localhost:3230/api/v2/admin", { headers: { cookie: `vk_studio_session=${token}`, origin: "http://foreign.test" } }));
    assert.ok("response" in denied);
  } finally {
    for (const [key, value] of Object.entries(prior)) { if (value === undefined) delete process.env[key]; else process.env[key] = value; }
    await rm(root, { recursive: true, force: true });
  }
});
