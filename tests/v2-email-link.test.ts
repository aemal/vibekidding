import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import Database from "better-sqlite3";
import { accountEmailStatus, requestAccountEmail, requestEmailOtp, verifyAccountEmail, verifyEmailOtp } from "../src/lib/v2-auth/otp";
import { checkPassword, newSession, requireV2Session, setupAccount } from "../src/lib/v2-auth/session";
import { createProject, getProject } from "../src/lib/v2/store";
import { GET, POST } from "../src/app/api/v2/account/email/route";

async function fixture(work: (state: { root: string; user: { userId: string; username: string }; other: { userId: string; username: string }; db: Database.Database; send: typeof fetch; codes: Record<string, string>; clearRequests(): void }) => Promise<void>) {
  const root = await mkdtemp(path.join(os.tmpdir(), "v2-email-link-"));
  const env = { VIBEKIDDING_V2_DATA_DIR: root, VIBEKIDDING_PUBLIC_MODE: "0", VIBEKIDDING_MAIL_PROVIDER: "resend", RESEND_API_KEY: "synthetic-key", STUDIO_MAIL_FROM: "Studio <owner@example.test>", VIBEKIDDING_INVITED_EMAILS: "" };
  const keys = Object.keys(env), previous = keys.map(key => process.env[key]);
  let db: Database.Database | undefined;
  try {
    Object.assign(process.env, env);
    const user = await setupAccount("parent-owner", "fixture password only");
    const other = { userId: "other-owner", username: "other-owner" };
    accountEmailStatus(user.userId);
    db = new Database(path.join(root, "accounts.sqlite"));
    db.prepare("INSERT INTO accounts(id,username,salt,password_hash,created_at) SELECT ?,?,salt,password_hash,created_at FROM accounts WHERE id=?").run(other.userId, other.username, user.userId);
    const codes: Record<string, string> = {};
    const send = (async (_url, init) => {
      const payload = JSON.parse(init?.body as string);
      codes[payload.to[0]] = payload.text.match(/\b\d{6}\b/)[0];
      return Response.json({ id: "fixture-message" });
    }) as typeof fetch;
    await work({ root, user, other, db, send, codes, clearRequests: () => { db!.exec("DELETE FROM otp_requests; DELETE FROM account_email_requests"); } });
  } finally {
    db?.close();
    keys.forEach((key, index) => { if (previous[index] === undefined) delete process.env[key]; else process.env[key] = previous[index]; });
    await rm(root, { recursive: true, force: true });
  }
}

test("email verification links the existing password account without moving projects or changing sessions", async () => {
  await fixture(async ({ user, db, send, codes }) => {
    const project = await createProject(user.userId, "Existing family app", "Keep this project", user.username);
    const token = newSession(user);
    const before = db.prepare("SELECT salt,password_hash FROM accounts WHERE id=?").get(user.userId);
    assert.deepEqual(accountEmailStatus(user.userId), { email: null, verified: false, verifiedAt: null, mailConfigured: true });
    assert.deepEqual(await requestAccountEmail(user.userId, " Parent@Example.Test ", send), { sent: true, expiresInSeconds: 600 });
    const row = db.prepare("SELECT digest,delivered FROM account_email_challenges WHERE user_id=?").get(user.userId) as { digest: string; delivered: number };
    assert.notEqual(row.digest, codes["parent@example.test"]);
    assert.equal(row.delivered, 1);
    const status = verifyAccountEmail(user.userId, "parent@example.test", codes["parent@example.test"]);
    assert.equal(status.email, "parent@example.test");
    assert.equal(status.verified, true);
    assert.ok(status.verifiedAt);
    assert.deepEqual(await checkPassword(user.username, "fixture password only"), user);
    assert.deepEqual(db.prepare("SELECT salt,password_hash FROM accounts WHERE id=?").get(user.userId), before);
    assert.deepEqual(await requireV2Session(new Request("http://localhost", { headers: { cookie: `vk_studio_session=${token}` } })), user);
    assert.equal((await getProject(project.id, user.userId))?.id, project.id);
    assert.equal((db.prepare("SELECT COUNT(*) AS count FROM accounts").get() as { count: number }).count, 2);
    assert.throws(() => verifyAccountEmail(user.userId, "parent@example.test", codes["parent@example.test"]), /invalid or expired/);
    await assert.rejects(requestEmailOtp("parent@example.test", send), /not invited/);
    await assert.rejects(requestAccountEmail(user.userId, "parent@example.test", send), /already verified/);
  });
});

test("codes cannot cross email-login, account-link purposes or authenticated accounts", async () => {
  await fixture(async ({ user, other, send, codes }) => {
    process.env.VIBEKIDDING_INVITED_EMAILS = "login@example.test,link@example.test";
    await requestEmailOtp("login@example.test", send);
    assert.throws(() => verifyAccountEmail(user.userId, "login@example.test", codes["login@example.test"]), /invalid or expired/);
    await requestAccountEmail(user.userId, "link@example.test", send);
    assert.throws(() => verifyEmailOtp("link@example.test", codes["link@example.test"]), /invalid or expired/);
    assert.throws(() => verifyAccountEmail(other.userId, "link@example.test", codes["link@example.test"]), /invalid or expired/);
    assert.equal(verifyAccountEmail(user.userId, "link@example.test", codes["link@example.test"]).verified, true);
    assert.equal(accountEmailStatus(other.userId).email, null);
  });
});

test("one email cannot attach to two accounts, including a conflict after sending the code", async () => {
  await fixture(async ({ user, other, send, codes, clearRequests }) => {
    await requestAccountEmail(user.userId, "shared@example.test", send);
    const first = codes["shared@example.test"];
    clearRequests();
    await requestAccountEmail(other.userId, "shared@example.test", send);
    verifyAccountEmail(other.userId, "shared@example.test", codes["shared@example.test"]);
    assert.throws(() => verifyAccountEmail(user.userId, "shared@example.test", first), /already linked to another account/);
    assert.equal(accountEmailStatus(user.userId).email, null);
    await assert.rejects(requestAccountEmail(user.userId, "shared@example.test", send), /already linked to another account/);
    clearRequests();
    await requestAccountEmail(user.userId, "own@example.test", send);
    verifyAccountEmail(user.userId, "own@example.test", codes["own@example.test"]);
    assert.equal(accountEmailStatus(other.userId).email, "shared@example.test");
  });
});

test("link codes require confirmed provider acceptance and obey attempt, expiry and per-account request limits", async () => {
  await fixture(async ({ user, db, send, codes, clearRequests }) => {
    await assert.rejects(requestAccountEmail(user.userId, "fail@example.test", (async () => new Response("failed", { status: 503 })) as typeof fetch), /could not be confirmed/);
    assert.equal(db.prepare("SELECT * FROM account_email_challenges WHERE user_id=?").get(user.userId), undefined);
    clearRequests();
    let release!: (response: Response) => void;
    const pending = requestAccountEmail(user.userId, "pending@example.test", (async (_url, init) => {
      const body = JSON.parse(init?.body as string); codes["pending@example.test"] = body.text.match(/\b\d{6}\b/)[0];
      return new Promise(resolve => { release = resolve; });
    }) as typeof fetch);
    assert.throws(() => verifyAccountEmail(user.userId, "pending@example.test", codes["pending@example.test"]), /invalid or expired/);
    release(Response.json({ id: "fixture-id" }));
    await pending;
    const real = codes["pending@example.test"];
    for (let attempt = 0; attempt < 5; attempt++) assert.throws(() => verifyAccountEmail(user.userId, "pending@example.test", real === "000000" ? "111111" : "000000"), /invalid or expired/);
    assert.throws(() => verifyAccountEmail(user.userId, "pending@example.test", real), /invalid or expired/);
    clearRequests();
    await requestAccountEmail(user.userId, "expiry@example.test", send);
    db.prepare("UPDATE account_email_challenges SET expires_at=0 WHERE user_id=?").run(user.userId);
    assert.throws(() => verifyAccountEmail(user.userId, "expiry@example.test", codes["expiry@example.test"]), /invalid or expired/);
    await assert.rejects(requestAccountEmail(user.userId, "different@example.test", send), /one minute/);
    clearRequests();
    const insert = db.prepare("INSERT INTO account_email_requests VALUES(?,?)");
    for (let index = 0; index < 5; index++) insert.run(user.userId, Date.now() - 120000 - index);
    await assert.rejects(requestAccountEmail(user.userId, "another@example.test", send), /in an hour/);
  });
});

test("account email routes require the current session, matching origin and supported fields", async () => {
  await fixture(async ({ user, other, db, send, codes }) => {
    const token = newSession(user), otherToken = newSession(other);
    const request = (body?: unknown, cookie?: string, origin = "http://localhost:3230") => new Request("http://localhost:3230/api/v2/account/email", {
      method: body === undefined ? "GET" : "POST", headers: { host: "localhost:3230", origin, "content-type": "application/json", ...(cookie ? { cookie: `vk_studio_session=${cookie}` } : {}) }, ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    assert.equal((await GET(request())).status, 401);
    assert.equal((await POST(request({ action: "request", email: "parent@example.test" }, token, "https://foreign.example"))).status, 403);
    assert.equal((await POST(request({ action: "request", email: "parent@example.test", userId: other.userId }, token))).status, 400);
    assert.equal((await GET(request(undefined, token))).headers.get("cache-control"), "no-store");
    await requestAccountEmail(user.userId, "parent@example.test", send);
    assert.equal((await POST(request({ action: "verify", email: "parent@example.test", code: codes["parent@example.test"] }, otherToken))).status, 400);
    const verified = await POST(request({ action: "verify", email: "parent@example.test", code: codes["parent@example.test"] }, token));
    assert.equal(verified.status, 200);
    assert.equal((await verified.json()).verified, true);
    assert.equal((await (await GET(request(undefined, otherToken))).json()).email, null);
    delete process.env.RESEND_API_KEY;
    const missing = await POST(request({ action: "request", email: "other-email@example.test" }, token));
    assert.equal(missing.status, 400);
    assert.match((await missing.json()).error, /Set RESEND_API_KEY/);
    assert.equal(db.prepare("SELECT * FROM account_email_challenges WHERE user_id=?").get(user.userId), undefined);
  });
});

test("public email linking requires invitations at request and verification, preserving the old address on revocation", async () => {
  await fixture(async ({ user, send, codes, clearRequests }) => {
    process.env.VIBEKIDDING_PUBLIC_MODE = "1";
    await assert.rejects(requestAccountEmail(user.userId, "not-invited@example.test", send), /invitation list first/);
    process.env.VIBEKIDDING_INVITED_EMAILS = "invited@example.test";
    await requestAccountEmail(user.userId, "invited@example.test", send);
    process.env.VIBEKIDDING_INVITED_EMAILS = "";
    assert.throws(() => verifyAccountEmail(user.userId, "invited@example.test", codes["invited@example.test"]), /invitation list first/);
    assert.equal(accountEmailStatus(user.userId).email, null);
    process.env.VIBEKIDDING_INVITED_EMAILS = "invited@example.test";
    assert.equal(verifyAccountEmail(user.userId, "invited@example.test", codes["invited@example.test"]).verified, true);
    clearRequests();
    process.env.VIBEKIDDING_PUBLIC_MODE = "0";
    await requestAccountEmail(user.userId, "local-owner@example.test", send);
    assert.equal(verifyAccountEmail(user.userId, "local-owner@example.test", codes["local-owner@example.test"]).verified, true);
  });
});
