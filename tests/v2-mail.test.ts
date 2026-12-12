import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { mailConfiguration, sendOtpMail, type SmtpFactory } from "../src/lib/v2-auth/mail";
import { requestEmailOtp, verifyEmailOtp } from "../src/lib/v2-auth/otp";

const smtpEnv = {
  VIBEKIDDING_MAIL_PROVIDER: "smtp", SMTP_HOST: "smtp.gmail.com", SMTP_USER: "owner@example.test",
  SMTP_PASSWORD: "private-app-password", STUDIO_MAIL_FROM: "Studio <owner@example.test>",
};
const payload = { from: smtpEnv.STUDIO_MAIL_FROM, to: ["parent@example.test"], subject: "Fixture", text: "No real message" };
const accepted = { messageId: "<fixture@vibekidding.local>", accepted: payload.to, rejected: [] };

test("mail diagnostics expose variable names and provider readiness without credentials or email addresses", () => {
  assert.deepEqual(mailConfiguration({}), { provider: "resend", configured: false, missing: ["STUDIO_MAIL_FROM", "RESEND_API_KEY"], errors: [], invitationConfigured: false });
  const ready = mailConfiguration({ ...smtpEnv, VIBEKIDDING_INVITED_EMAILS: payload.to.join(",") });
  assert.equal(ready.configured, true);
  assert.equal(ready.invitationConfigured, true);
  for (const secret of Object.values(smtpEnv).filter(value => value !== "smtp")) assert.equal(JSON.stringify(ready).includes(secret), false);
  assert.equal(mailConfiguration({ ...smtpEnv, SMTP_PORT: "25" }).configured, false);
  assert.equal(mailConfiguration({ ...smtpEnv, SMTP_PORT: "465", SMTP_SECURE: "false" }).configured, false);
  assert.equal(mailConfiguration({ ...smtpEnv, SMTP_PORT: "587", SMTP_SECURE: "true" }).configured, false);
  assert.equal(mailConfiguration({ ...smtpEnv, SMTP_HOST: "smtp.gmail.com\nprivate" }).configured, false);
  assert.equal(mailConfiguration({ ...smtpEnv, STUDIO_MAIL_FROM: "a@example.test\nBcc: other@example.test" }).configured, false);
  assert.equal(mailConfiguration({ VIBEKIDDING_MAIL_PROVIDER: "unexpected", STUDIO_MAIL_FROM: payload.from }).provider, null);
});

test("existing Resend setup uses the bounded injectable HTTP adapter", async () => {
  let calls = 0;
  const got = await sendOtpMail(payload, "fixture", {
    env: { RESEND_API_KEY: "synthetic-key", STUDIO_MAIL_FROM: payload.from },
    fetcher: async (url, init) => {
      calls++;
      assert.equal(url, "https://api.resend.com/emails");
      assert.equal(new Headers(init?.headers).get("Idempotency-Key"), "fixture");
      return Response.json({ id: "resend-fixture" });
    },
    smtpFactory: () => { throw new Error("must not create SMTP connection"); },
  });
  assert.deepEqual(got, { providerId: "resend-fixture", error: null });
  assert.equal(calls, 1);
});

test("Gmail and Workspace SMTP requires STARTTLS on 587 or TLS on 465 and closes every connection", async () => {
  for (const port of ["587", "465"]) {
    let closes = 0, calls = 0;
    const factory: SmtpFactory = options => {
      assert.equal(options.host, smtpEnv.SMTP_HOST);
      assert.equal(options.port, Number(port));
      assert.equal(options.secure, port === "465");
      assert.equal(options.requireTLS, port === "587");
      assert.equal(options.tls.rejectUnauthorized, true);
      assert.equal(options.tls.minVersion, "TLSv1.2");
      assert.equal(options.logger, false);
      assert.equal(options.debug, false);
      assert.equal(options.socketTimeout, 10000);
      assert.equal(options.auth.pass, smtpEnv.SMTP_PASSWORD);
      return {
        sendMail: async message => {
          calls++;
          assert.equal(message.disableFileAccess, true);
          assert.equal(message.disableUrlAccess, true);
          assert.equal(message.messageId, "<fixture@vibekidding.local>");
          assert.deepEqual(message.to, payload.to);
          return accepted;
        },
        close: () => { closes++; },
      };
    };
    assert.deepEqual(await sendOtpMail(payload, "fixture", { env: { ...smtpEnv, SMTP_PORT: port }, smtpFactory: factory }), { providerId: accepted.messageId, error: null });
    assert.equal(calls, 1);
    assert.equal(closes, 1);
  }
});

test("SMTP ambiguous acceptance, partial recipients and rejection do not confirm OTP delivery", async () => {
  for (const result of [{}, { ...accepted, accepted: [] }, { ...accepted, rejected: ["parent@example.test"] }, { ...accepted, messageId: "" }]) {
    let calls = 0, closes = 0;
    const got = await sendOtpMail(payload, "fixture", {
      env: smtpEnv,
      smtpFactory: () => ({ sendMail: async () => { calls++; return result; }, close: () => { closes++; } }),
    });
    assert.deepEqual(got, { providerId: null, error: "smtp_unconfirmed" });
    assert.equal(calls, 1);
    assert.equal(closes, 1);
  }
});

test("SMTP errors are redacted and never retried", async () => {
  let calls = 0, closes = 0;
  const got = await sendOtpMail(payload, "fixture", {
    env: smtpEnv,
    smtpFactory: () => ({ sendMail: async () => { calls++; throw new Error(`AUTH failure ${smtpEnv.SMTP_PASSWORD}`); }, close: () => { closes++; } }),
  });
  assert.deepEqual(got, { providerId: null, error: "smtp_unconfirmed" });
  assert.equal(JSON.stringify(got).includes(smtpEnv.SMTP_PASSWORD), false);
  assert.equal(calls, 1);
  assert.equal(closes, 1);
});

test("SMTP timeout closes the connection and late success cannot replace the result", async () => {
  let closes = 0, release!: (value: typeof accepted) => void;
  const result = await sendOtpMail(payload, "fixture", {
    env: smtpEnv, timeoutMs: 20,
    smtpFactory: () => ({ sendMail: () => new Promise(resolve => { release = resolve; }), close: () => { closes++; } }),
  });
  assert.deepEqual(result, { providerId: null, error: "smtp_unconfirmed" });
  assert.equal(closes, 1);
  release(accepted);
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(result, { providerId: null, error: "smtp_unconfirmed" });
});

test("invalid mail configuration and invalid limits never create a transport", async () => {
  const smtpFactory: SmtpFactory = () => { throw new Error("unexpected connection"); };
  await assert.rejects(sendOtpMail(payload, "fixture", { env: { VIBEKIDDING_MAIL_PROVIDER: "smtp" }, smtpFactory }), /Set STUDIO_MAIL_FROM, SMTP_HOST, SMTP_USER, SMTP_PASSWORD/);
  assert.deepEqual(await sendOtpMail(payload, "fixture", { env: smtpEnv, smtpFactory, timeoutMs: 10001 }), { providerId: null, error: "invalid_timeout" });
  assert.deepEqual(await sendOtpMail(payload, "bad id\r\n", { env: smtpEnv, smtpFactory }), { providerId: null, error: "invalid_message_id" });
});

test("OTP can use injected SMTP while preserving consumption and replay checks", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "v2-mail-"));
  const env = { ...smtpEnv, VIBEKIDDING_V2_DATA_DIR: root, VIBEKIDDING_INVITED_EMAILS: "parent@example.test" };
  const keys = [...Object.keys(env), "SMTP_PORT", "SMTP_SECURE"];
  const previous = keys.map(key => process.env[key]);
  let code = "";
  const factory: SmtpFactory = () => ({
    sendMail: async message => {
      code = message.text.match(/\b\d{6}\b/)![0];
      return { messageId: "smtp-fixture", accepted: message.to };
    }, close() {},
  });
  try {
    for (const [key, value] of Object.entries(env)) process.env[key] = value;
    delete process.env.SMTP_PORT;
    delete process.env.SMTP_SECURE;
    const neverFetch = (async () => { throw new Error("Resend should not be called"); }) as typeof fetch;
    assert.deepEqual(await requestEmailOtp("parent@example.test", neverFetch, factory), { sent: true, expiresInSeconds: 600 });
    const user = verifyEmailOtp("parent@example.test", code);
    assert.ok(user.userId);
    assert.throws(() => verifyEmailOtp("parent@example.test", code), /invalid or expired/);
  } finally {
    keys.forEach((key, index) => { if (previous[index] === undefined) delete process.env[key]; else process.env[key] = previous[index]; });
    await rm(root, { recursive: true, force: true });
  }
});
