"use client";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { Button, Input, Link } from "@heroui/react";
import { ArrowLeft, CircleCheck, LoaderCircle, Mail } from "lucide-react";
import type { AccountEmailStatus } from "@/lib/v2-auth/otp";
import { api } from "./api";
import "@/app/v2-theme.css";

export function VerifyEmail() {
  const [status, setStatus] = useState<AccountEmailStatus | null>(null);
  const [email, setEmail] = useState("");
  const [code, setCode] = useState("");
  const [sent, setSent] = useState(false);
  const [busy, setBusy] = useState(true);
  const [cooldown, setCooldown] = useState(0);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [dark, setDark] = useState(false);
  const mounted = useRef(true);
  useEffect(() => {
    let live = true;
    mounted.current = true;
    queueMicrotask(() => {
      if (!live) return;
      try { setDark(localStorage.getItem("vibekidding-v2-theme") === "dark"); } catch { /* Optional display preference. */ }
    });
    const controller = new AbortController();
    api<AccountEmailStatus>("/api/v2/account/email", { signal: controller.signal }).then(result => {
      if (!live) return;
      setStatus(result); setEmail(result.email || "");
    }).catch(reason => {
      if (live && !controller.signal.aborted) setError(reason instanceof Error ? reason.message : "Could not load your account email.");
    }).finally(() => { if (live) setBusy(false); });
    const timer = setInterval(() => setCooldown(current => Math.max(0, current - 1)), 1000);
    return () => { live = false; mounted.current = false; controller.abort(); clearInterval(timer); };
  }, []);
  async function sendCode() {
    if (busy || cooldown > 0) return;
    setBusy(true); setError(""); setNotice("");
    try {
      const result = await api<{ sent: boolean; expiresInSeconds: number }>("/api/v2/account/email", { method: "POST", body: JSON.stringify({ action: "request", email: email.trim() }) });
      if (!mounted.current) return;
      if (!result.sent) throw new Error("The verification email could not be confirmed.");
      setSent(true); setCode(""); setCooldown(60);
      setNotice(`Code sent. Check your inbox and spam folder. It expires in ${Math.ceil(result.expiresInSeconds / 60)} minutes.`);
    } catch (reason) {
      if (mounted.current) { setError(reason instanceof Error ? reason.message : "Could not send your verification code."); setCooldown(60); }
    } finally { if (mounted.current) setBusy(false); }
  }
  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!sent) { await sendCode(); return; }
    if (busy) return;
    setBusy(true); setError(""); setNotice("");
    try {
      const result = await api<AccountEmailStatus>("/api/v2/account/email", { method: "POST", body: JSON.stringify({ action: "verify", email: email.trim(), code }) });
      if (!mounted.current) return;
      setStatus(result); setCode(""); setSent(false); setEmail(result.email || "");
      setNotice("Email verified and linked to your existing account. Your projects and password are unchanged.");
    } catch (reason) { if (mounted.current) setError(reason instanceof Error ? reason.message : "Could not verify the email code."); }
    finally { if (mounted.current) setBusy(false); }
  }
  const alreadyVerified = Boolean(status?.verified && status.email === email.trim().toLowerCase());
  return <div className="v2-root" data-theme={dark ? "dark" : "light"}>
    <main className="v2-auth">
      <Link href="/studio" className="v2-auth-brand"><Mail size={24} /> VibeKidding</Link>
      <section className="v2-auth-card">
        <span className="v2-eyebrow">YOUR ACCOUNT, CONNECTED</span>
        <h1>Verify your email.</h1>
        <p>Link your email to the account you are using now. Your projects stay in the same workspace.</p>
        {busy && !status && <p role="status"><LoaderCircle className="v2-spin" size={18} /> Loading account…</p>}
        {status?.verified && <p style={{ marginTop: 16 }}><CircleCheck size={18} style={{ display: "inline", verticalAlign: "middle", color: "var(--accent)" }} /> Verified: <strong>{status.email}</strong></p>}
        {status && !status.mailConfigured && <p style={{ marginTop: 16 }}>Email sending is not configured on this studio yet. You can keep building while the studio owner connects a sender.</p>}
        {status && <form onSubmit={submit}>
          <label htmlFor="v2-account-email">Account email</label>
          <Input id="v2-account-email" type="email" autoComplete="email" inputMode="email" autoCapitalize="none" maxLength={254} required disabled={busy || sent} value={email} onChange={event => { setEmail(event.target.value); setNotice(""); setError(""); }} />
          {sent && <>
            <Button variant="ghost" isDisabled={busy} onPress={() => { setSent(false); setCode(""); setError(""); setNotice(""); }}>Use another email</Button>
            <label htmlFor="v2-account-email-code">Six-digit verification code</label>
            <Input id="v2-account-email-code" autoComplete="one-time-code" inputMode="numeric" pattern="[0-9]{6}" minLength={6} maxLength={6} required disabled={busy} value={code} onChange={event => setCode(event.target.value.replace(/\D/g, ""))} />
          </>}
          <Button type="submit" className="v2-primary" isDisabled={busy || alreadyVerified || (!sent && cooldown > 0) || !status.mailConfigured}>
            {busy ? <LoaderCircle className="v2-spin" size={18} /> : <Mail size={18} />}
            {busy ? "Please wait…" : sent ? "Verify and link email" : alreadyVerified ? "Email verified" : cooldown > 0 ? `Try again in ${cooldown}s` : "Send verification code"}
          </Button>
          {sent && <Button variant="ghost" isDisabled={busy || cooldown > 0} onPress={() => void sendCode()}>{cooldown > 0 ? `Resend in ${cooldown}s` : "Resend code"}</Button>}
        </form>}
        {notice && <p role="status" style={{ marginTop: 16 }}>{notice}</p>}
        {error && <p role="alert" className="v2-error" style={{ marginTop: 16 }}>{error}</p>}
        <Link href="/studio" style={{ marginTop: 24 }}><ArrowLeft size={16} /> Back to your studio</Link>
      </section>
    </main>
  </div>;
}
