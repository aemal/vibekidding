import nodemailer from "nodemailer";
import { submitMail, type MailPayload } from "../studio/mail-provider";

type Environment = Record<string, string | undefined>;
export type MailConfiguration = {
  provider: "resend" | "smtp" | null;
  configured: boolean;
  missing: string[];
  errors: string[];
  invitationConfigured: boolean;
};
export type MailResult = { providerId: string | null; error: string | null };
export type SmtpOptions = {
  host: string;
  port: number;
  secure: boolean;
  requireTLS: boolean;
  auth: { user: string; pass: string };
  connectionTimeout: number;
  greetingTimeout: number;
  socketTimeout: number;
  tls: { minVersion: "TLSv1.2"; rejectUnauthorized: true };
  logger: false;
  debug: false;
};
export type SmtpTransport = {
  sendMail(message: MailPayload & { messageId: string; disableFileAccess: true; disableUrlAccess: true }): Promise<{
    messageId?: string;
    accepted?: Array<string | { address: string }>;
    rejected?: Array<string | { address: string }>;
  }>;
  close(): void;
};
export type SmtpFactory = (options: SmtpOptions) => SmtpTransport;
const createSmtp: SmtpFactory = options => nodemailer.createTransport(options);

// Suitable for setup screens: names and booleans only, never environment values.
export function mailConfiguration(env: Environment = process.env): MailConfiguration {
  const selected = (env.VIBEKIDDING_MAIL_PROVIDER || "resend").trim().toLowerCase();
  const provider = selected === "smtp" || selected === "resend" ? selected : null;
  const missing: string[] = [];
  const errors: string[] = [];
  const require = (name: string) => { if (!env[name]?.trim()) missing.push(name); };
  if (!provider) errors.push("Choose resend or smtp for VIBEKIDDING_MAIL_PROVIDER.");
  require("STUDIO_MAIL_FROM");
  if (env.STUDIO_MAIL_FROM && /[\r\n]/.test(env.STUDIO_MAIL_FROM)) errors.push("STUDIO_MAIL_FROM must be a single line.");
  if (provider === "resend") require("RESEND_API_KEY");
  if (provider === "smtp") {
    for (const name of ["SMTP_HOST", "SMTP_USER", "SMTP_PASSWORD"]) require(name);
    if (env.SMTP_HOST && (!/^[a-zA-Z0-9.-]+$/.test(env.SMTP_HOST) || env.SMTP_HOST.startsWith(".")))
      errors.push("SMTP_HOST must be a hostname without a URL, port or whitespace.");
    const port = env.SMTP_PORT || "587";
    if (port !== "465" && port !== "587") errors.push("SMTP_PORT must be 465 or 587.");
    const secure = env.SMTP_SECURE || (port === "465" ? "true" : "false");
    if (secure !== "true" && secure !== "false") errors.push("SMTP_SECURE must be true or false.");
    if ((port === "465" && secure !== "true") || (port === "587" && secure !== "false"))
      errors.push("Use SMTP_SECURE=true for 465 or SMTP_SECURE=false for 587 with required STARTTLS.");
    if (env.SMTP_USER && /[\r\n]/.test(env.SMTP_USER)) errors.push("SMTP_USER must be a single line.");
  }
  return {
    provider,
    configured: provider !== null && missing.length === 0 && errors.length === 0,
    missing,
    errors,
    invitationConfigured: Boolean(env.VIBEKIDDING_INVITED_EMAILS?.split(",").some(value => value.trim())),
  };
}

export function requireMailConfiguration(env: Environment = process.env): MailConfiguration {
  const config = mailConfiguration(env);
  if (!config.configured) {
    const detail = [...(config.missing.length ? [`Set ${config.missing.join(", ")}.`] : []), ...config.errors].join(" ");
    throw new Error(`Email sign-in is not configured on this server. ${detail}`);
  }
  return config;
}

// One attempt only. SMTP acceptance is not evidence that a message reached the inbox.
export async function sendOtpMail(
  payload: MailPayload,
  id: string,
  options: { env?: Environment; fetcher?: typeof fetch; smtpFactory?: SmtpFactory; timeoutMs?: number } = {},
): Promise<MailResult> {
  const env = options.env || process.env;
  const config = requireMailConfiguration(env);
  const timeoutMs = options.timeoutMs ?? 10000;
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 10000)
    return { providerId: null, error: "invalid_timeout" };
  if (!/^[a-zA-Z0-9_-]{1,200}$/.test(id)) return { providerId: null, error: "invalid_message_id" };
  if (config.provider === "resend")
    return submitMail(payload, id, env.RESEND_API_KEY!, options.fetcher || fetch, timeoutMs);

  let transport: SmtpTransport | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let timedOut = false;
  const failed = (): MailResult => ({ providerId: null, error: "smtp_unconfirmed" });
  try {
    const port = Number(env.SMTP_PORT || "587");
    transport = (options.smtpFactory || createSmtp)({
      host: env.SMTP_HOST!, port, secure: port === 465, requireTLS: port === 587,
      auth: { user: env.SMTP_USER!, pass: env.SMTP_PASSWORD! },
      connectionTimeout: timeoutMs, greetingTimeout: timeoutMs, socketTimeout: timeoutMs,
      tls: { minVersion: "TLSv1.2", rejectUnauthorized: true }, logger: false, debug: false,
    });
    const stopped = new Promise<MailResult>(resolve => {
      timer = setTimeout(() => { timedOut = true; resolve(failed()); }, timeoutMs);
    });
    const attempt = async (): Promise<MailResult> => {
      try {
        const result = await transport!.sendMail({
          ...payload, messageId: `<${id}@vibekidding.local>`, disableFileAccess: true, disableUrlAccess: true,
        });
        if (timedOut || typeof result.messageId !== "string" || !result.messageId || result.messageId.length > 512 || result.rejected?.length)
          return failed();
        const accepted = new Set((result.accepted || []).map(value => (typeof value === "string" ? value : value.address).toLowerCase()));
        if (!payload.to.length || !payload.to.every(value => accepted.has(value.toLowerCase()))) return failed();
        return { providerId: result.messageId, error: null };
      } catch { return failed(); }
    };
    return await Promise.race([attempt(), stopped]);
  } catch { return failed(); }
  finally {
    clearTimeout(timer);
    // Closing a failed transport prevents a timeout from leaving a live connection behind.
    try { transport?.close(); } catch { /* Do not expose provider errors or change the recorded result. */ }
  }
}
