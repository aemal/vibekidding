import { createHash, randomBytes, randomInt } from "node:crypto";
import { mkdirSync } from "node:fs";
import path from "node:path";
import Database from "better-sqlite3";
import { mailConfiguration, requireMailConfiguration, sendOtpMail, type SmtpFactory } from "./mail";
import type { StudioUser } from "./session";

const TTL = 10 * 60 * 1000;
type Challenge = { id: string; digest: string; expires_at: number; attempts: number; delivered: number };
type EmailAccount = { userId: string; username: string; email: string | null; email_verified_at: number | null };
export type AccountEmailStatus = { email: string | null; verified: boolean; verifiedAt: number | null; mailConfigured: boolean };

function database() {
  const root = path.resolve(process.env.VIBEKIDDING_V2_DATA_DIR || ".vibekidding-v2");
  mkdirSync(root, { recursive: true, mode: 0o700 });
  const db = new Database(path.join(root, "accounts.sqlite"));
  db.pragma("journal_mode = WAL");
  db.pragma("busy_timeout = 5000");
  db.exec(`CREATE TABLE IF NOT EXISTS accounts(id TEXT PRIMARY KEY,username TEXT NOT NULL UNIQUE,salt TEXT NOT NULL,password_hash TEXT NOT NULL,created_at INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS otp_challenges(email TEXT PRIMARY KEY,id TEXT NOT NULL,digest TEXT NOT NULL,expires_at INTEGER NOT NULL,attempts INTEGER NOT NULL,delivered INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS otp_requests(email TEXT NOT NULL,created_at INTEGER NOT NULL);
    CREATE INDEX IF NOT EXISTS otp_request_email_time ON otp_requests(email,created_at);
    CREATE TABLE IF NOT EXISTS account_email_challenges(user_id TEXT PRIMARY KEY,email TEXT NOT NULL,id TEXT NOT NULL,digest TEXT NOT NULL,expires_at INTEGER NOT NULL,attempts INTEGER NOT NULL,delivered INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS account_email_requests(user_id TEXT NOT NULL,created_at INTEGER NOT NULL);
    CREATE INDEX IF NOT EXISTS account_email_request_time ON account_email_requests(user_id,created_at);`);
  db.transaction(() => {
    const columns = db.prepare("PRAGMA table_info(accounts)").all() as { name: string }[];
    if (!columns.some(column => column.name === "email")) db.exec("ALTER TABLE accounts ADD COLUMN email TEXT");
    if (!columns.some(column => column.name === "email_verified_at")) db.exec("ALTER TABLE accounts ADD COLUMN email_verified_at INTEGER");
    db.exec("CREATE UNIQUE INDEX IF NOT EXISTS accounts_email ON accounts(email)");
  }).immediate();
  return db;
}
function withOtpDb<T>(work: (db: Database.Database) => T) {
  const db = database();
  try { return work(db); } finally { db.close(); }
}
export function normalizeEmail(value: unknown) {
  if (typeof value !== "string") throw new Error("Enter a valid email address.");
  const email = value.trim().toLowerCase();
  if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new Error("Enter a valid email address.");
  return email;
}
function invited(email: string) {
  return (process.env.VIBEKIDDING_INVITED_EMAILS || "").split(",").map(value => value.trim().toLowerCase()).includes(email);
}
function requireLinkInvitation(email: string) {
  if (process.env.VIBEKIDDING_PUBLIC_MODE === "1" && !invited(email))
    throw new Error("This email is not invited to this public studio. Ask the studio owner to add it to the invitation list first.");
}
const digest = (id: string, code: string) => createHash("sha256").update(id + ":" + code).digest("hex");
const linkDigest = (userId: string, id: string, code: string) => digest(`account-email:${userId}:${id}`, code);
function validateCode(code: unknown): asserts code is string {
  if (typeof code !== "string" || !/^\d{6}$/.test(code)) throw new Error("Enter the six-digit code from your email.");
}
function recordRequest(db: Database.Database, email: string, now: number, userId?: string) {
  db.prepare("DELETE FROM otp_requests WHERE created_at < ?").run(now - 3600000);
  const recent = db.prepare("SELECT COUNT(*) AS count, MAX(created_at) AS latest FROM otp_requests WHERE email=?").get(email) as { count: number; latest: number | null };
  if (recent.latest && now - recent.latest < 60000) throw new Error("Wait one minute before requesting another code.");
  if (recent.count >= 5) throw new Error("Too many code requests. Try again in an hour.");
  if (userId) {
    db.prepare("DELETE FROM account_email_requests WHERE created_at < ?").run(now - 3600000);
    const byAccount = db.prepare("SELECT COUNT(*) AS count, MAX(created_at) AS latest FROM account_email_requests WHERE user_id=?").get(userId) as { count: number; latest: number | null };
    if (byAccount.latest && now - byAccount.latest < 60000) throw new Error("Wait one minute before requesting another code.");
    if (byAccount.count >= 5) throw new Error("Too many code requests. Try again in an hour.");
    db.prepare("INSERT INTO account_email_requests VALUES(?,?)").run(userId, now);
  }
  db.prepare("INSERT INTO otp_requests VALUES(?,?)").run(email, now);
}
function account(db: Database.Database, userId: string): EmailAccount {
  const user = db.prepare("SELECT id AS userId,username,email,email_verified_at FROM accounts WHERE id=?").get(userId) as EmailAccount | undefined;
  if (!user) throw new Error("Sign in to the studio.");
  return user;
}
function emailAvailable(db: Database.Database, email: string, userId: string) {
  return !db.prepare("SELECT id FROM accounts WHERE email=? AND id<>?").get(email, userId);
}
function status(user: EmailAccount): AccountEmailStatus {
  return { email: user.email, verified: Boolean(user.email && user.email_verified_at), verifiedAt: user.email_verified_at, mailConfigured: mailConfiguration().configured };
}
export function accountEmailStatus(userId: string): AccountEmailStatus {
  return withOtpDb(db => status(account(db, userId)));
}

export async function requestEmailOtp(value: unknown, transport: typeof fetch = fetch, smtpFactory?: SmtpFactory) {
  const email = normalizeEmail(value);
  if (!invited(email)) throw new Error("This email is not invited to the studio.");
  requireMailConfiguration();
  const now = Date.now(), id = randomBytes(24).toString("hex"), code = String(randomInt(0, 1000000)).padStart(6, "0");
  withOtpDb(db => db.transaction(() => {
    recordRequest(db, email, now);
    db.prepare("INSERT INTO otp_challenges VALUES(?,?,?,?,0,0) ON CONFLICT(email) DO UPDATE SET id=excluded.id,digest=excluded.digest,expires_at=excluded.expires_at,attempts=0,delivered=0").run(email, id, digest(id, code), now + TTL);
  }).immediate());
  const sent = await sendOtpMail({ from: process.env.STUDIO_MAIL_FROM!, to: [email], subject: "Your VibeKidding sign-in code", text: `Your sign-in code is ${code}. It expires in 10 minutes. If you did not request it, ignore this email.` }, id, { fetcher: transport, smtpFactory });
  if (sent.error || !sent.providerId) {
    withOtpDb(db => db.prepare("DELETE FROM otp_challenges WHERE email=? AND id=?").run(email, id));
    throw new Error("The sign-in email could not be confirmed. Wait one minute and try again.");
  }
  withOtpDb(db => db.prepare("UPDATE otp_challenges SET delivered=1 WHERE email=? AND id=?").run(email, id));
  return { sent: true, expiresInSeconds: 600 };
}
export function verifyEmailOtp(value: unknown, code: unknown): StudioUser {
  const email = normalizeEmail(value);
  if (!invited(email)) throw new Error("This email is not invited to the studio.");
  validateCode(code);
  const result = withOtpDb(db => db.transaction(() => {
    const row = db.prepare("SELECT * FROM otp_challenges WHERE email=?").get(email) as Challenge | undefined;
    if (!row || !row.delivered || row.expires_at <= Date.now() || row.attempts >= 5) return null;
    db.prepare("UPDATE otp_challenges SET attempts=attempts+1 WHERE email=?").run(email);
    if (digest(row.id, code) !== row.digest) return null;
    db.prepare("DELETE FROM otp_challenges WHERE email=?").run(email);
    const found = db.prepare("SELECT id AS userId,username FROM accounts WHERE email=?").get(email) as StudioUser | undefined;
    if (found) {
      db.prepare("UPDATE accounts SET email_verified_at=? WHERE id=?").run(Date.now(), found.userId);
      return found;
    }
    const id = randomBytes(16).toString("hex");
    const username = (email.split("@")[0].replace(/[^a-z0-9_-]/g, "").slice(0, 20) || "member") + "-" + id.slice(0, 6);
    // OTP-only accounts receive an unknowable random password hash and remain separate from password accounts.
    db.prepare("INSERT INTO accounts(id,username,salt,password_hash,created_at,email,email_verified_at) VALUES(?,?,?,?,?,?,?)").run(id, username, randomBytes(16).toString("hex"), randomBytes(64).toString("hex"), Date.now(), email, Date.now());
    return { userId: id, username };
  }).immediate());
  if (!result) throw new Error("The code is invalid or expired. Request a new code.");
  return result;
}

export async function requestAccountEmail(userId: string, value: unknown, transport: typeof fetch = fetch, smtpFactory?: SmtpFactory) {
  const email = normalizeEmail(value);
  requireLinkInvitation(email);
  withOtpDb(db => {
    const user = account(db, userId);
    if (user.email === email && user.email_verified_at) throw new Error("This email is already verified for your account.");
    if (!emailAvailable(db, email, userId)) throw new Error("This email is already linked to another account. Sign in to that account instead.");
  });
  requireMailConfiguration();
  const now = Date.now(), id = randomBytes(24).toString("hex"), code = String(randomInt(0, 1000000)).padStart(6, "0");
  withOtpDb(db => db.transaction(() => {
    account(db, userId);
    if (!emailAvailable(db, email, userId)) throw new Error("This email is already linked to another account. Sign in to that account instead.");
    recordRequest(db, email, now, userId);
    db.prepare("INSERT INTO account_email_challenges VALUES(?,?,?,?,?,0,0) ON CONFLICT(user_id) DO UPDATE SET email=excluded.email,id=excluded.id,digest=excluded.digest,expires_at=excluded.expires_at,attempts=0,delivered=0").run(userId, email, id, linkDigest(userId, id, code), now + TTL);
  }).immediate());
  const sent = await sendOtpMail({ from: process.env.STUDIO_MAIL_FROM!, to: [email], subject: "Verify your VibeKidding account email", text: `Your email verification code is ${code}. It links this email to the VibeKidding account you are signed in to. It expires in 10 minutes. If you did not request it, ignore this email.` }, id, { fetcher: transport, smtpFactory });
  if (sent.error || !sent.providerId) {
    withOtpDb(db => db.prepare("DELETE FROM account_email_challenges WHERE user_id=? AND id=?").run(userId, id));
    throw new Error("The verification email could not be confirmed. Wait one minute and try again.");
  }
  withOtpDb(db => db.prepare("UPDATE account_email_challenges SET delivered=1 WHERE user_id=? AND id=?").run(userId, id));
  return { sent: true, expiresInSeconds: 600 };
}
export function verifyAccountEmail(userId: string, value: unknown, code: unknown): AccountEmailStatus {
  const email = normalizeEmail(value);
  requireLinkInvitation(email);
  validateCode(code);
  const result = withOtpDb(db => db.transaction(() => {
    account(db, userId);
    const row = db.prepare("SELECT * FROM account_email_challenges WHERE user_id=? AND email=?").get(userId, email) as Challenge | undefined;
    if (!row || !row.delivered || row.expires_at <= Date.now() || row.attempts >= 5) return null;
    db.prepare("UPDATE account_email_challenges SET attempts=attempts+1 WHERE user_id=?").run(userId);
    if (linkDigest(userId, row.id, code) !== row.digest) return null;
    db.prepare("DELETE FROM account_email_challenges WHERE user_id=?").run(userId);
    if (!emailAvailable(db, email, userId)) return { conflict: true } as const;
    db.prepare("UPDATE accounts SET email=?,email_verified_at=? WHERE id=?").run(email, Date.now(), userId);
    return { user: account(db, userId) } as const;
  }).immediate());
  if (!result) throw new Error("The code is invalid or expired. Request a new code.");
  if ("conflict" in result) throw new Error("This email is already linked to another account. Sign in to that account instead.");
  return status(result.user);
}
