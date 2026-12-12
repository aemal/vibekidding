"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { Button, Link } from "@heroui/react";
import { ArrowLeft, CircleCheck, Folder, Moon, RefreshCw, ShieldCheck, Sun, Users } from "lucide-react";
import type { AdminDashboard } from "@/lib/v2-admin/dashboard";
import { api } from "./api";
import "@/app/v2-theme.css";
import "@/app/control-panel/control-panel.css";

type Tab = "Overview" | "Accounts" | "Projects" | "Setup";
export function AdminPanel() {
  const [data, setData] = useState<AdminDashboard | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(true);
  const [tab, setTab] = useState<Tab>("Overview");
  const [dark, setDark] = useState(false);
  const request = useRef(0);
  const controller = useRef<AbortController | null>(null);
  const load = useCallback(async () => {
    const epoch = ++request.current;
    controller.current?.abort();
    const next = new AbortController(); controller.current = next;
    setBusy(true); setError(""); setData(null);
    try {
      const result = await api<AdminDashboard>("/api/v2/admin", { signal: next.signal });
      if (epoch === request.current) setData(result);
    } catch (reason) {
      if (epoch === request.current && !next.signal.aborted) setError(reason instanceof Error ? reason.message : "Could not open the control panel.");
    } finally { if (epoch === request.current) setBusy(false); }
  }, []);
  useEffect(() => {
    let live = true;
    const requestRef = request, controllerRef = controller;
    void Promise.resolve().then(() => {
      if (!live) return;
      try { setDark(localStorage.getItem("vibekidding-v2-theme") === "dark"); } catch { /* Optional display preference. */ }
      void load();
    });
    const visible = () => { if (!document.hidden) void load(); };
    document.addEventListener("visibilitychange", visible);
    return () => { live = false; requestRef.current++; controllerRef.current?.abort(); document.removeEventListener("visibilitychange", visible); };
  }, [load]);
  async function pause(userId: string, paused: boolean) {
    const epoch = ++request.current;
    controller.current?.abort();
    setBusy(true); setError("");
    try {
      await api("/api/v2/admin", { method: "POST", body: JSON.stringify({ userId, paused }) });
      if (epoch === request.current) await load();
    } catch (reason) {
      if (epoch === request.current) { setData(null); setBusy(false); setError(reason instanceof Error ? reason.message : "Could not update this account."); }
    }
  }
  function toggleTheme() {
    setDark(current => {
      try { localStorage.setItem("vibekidding-v2-theme", current ? "light" : "dark"); } catch { /* Optional display preference. */ }
      return !current;
    });
  }
  return <div className="v2-root v2-control" data-theme={dark ? "dark" : "light"}>
    <header className="v2-control-header">
      <Link href="/studio"><ArrowLeft size={17} /> Back to studio</Link>
      <div><Button variant="ghost" isIconOnly aria-label={dark ? "Use light theme" : "Use dark theme"} onPress={toggleTheme}>{dark ? <Sun size={19} /> : <Moon size={19} />}</Button><Button variant="secondary" onPress={() => void load()} isDisabled={busy}><RefreshCw size={17} /> Refresh</Button></div>
    </header>
    <main className="v2-control-main">
      <div className="v2-control-title"><span>YOUR STUDIO, IN VIEW</span><h1>Control panel</h1><p>Accounts, projects and the connections that keep this studio running.</p></div>
      {error && <section className="v2-control-notice" role="alert"><strong>Control panel unavailable</strong><p>{error}</p><Link href="/studio">Open the studio to sign in</Link></section>}
      {busy && <p role="status">Checking the studio…</p>}
      {data && <>
        <p className="v2-control-identity">Signed in as <strong>{data.viewer.username}</strong> · {data.viewer.access === "local" ? "Local single-account access" : "Configured operator"}</p>
        <div className="v2-control-tabs" role="group" aria-label="Control panel sections">{(["Overview", "Accounts", "Projects", "Setup"] as Tab[]).map(name => <Button key={name} variant={tab === name ? "primary" : "ghost"} aria-pressed={tab === name} onPress={() => setTab(name)}>{name}</Button>)}</div>
        <section aria-label={tab}>
          {tab === "Overview" && <>
            <div className="v2-control-stats"><article><Users size={24} /><strong>{data.accounts.length}</strong><span>Accounts</span></article><article><Folder size={24} /><strong>{data.projects.length}</strong><span>Projects</span></article><article><CircleCheck size={24} /><strong>{data.projects.filter(project => project.deployed).length}</strong><span>Published projects</span></article><article><ShieldCheck size={24} /><strong>{data.accounts.filter(account => account.paused).length}</strong><span>Accounts paused</span></article></div>
            <div className="v2-control-notice"><h2>Pause new activity when you need a moment.</h2><p>The Accounts tab lets an operator pause new builds, revisions, settings changes and voice starts. Browsing and source downloads remain available. A pause does not stop a request already running or shut down a published application.</p><p>Phone push alerts and automatic suspicious-activity detection are planned. This panel does not claim to monitor everything a child does.</p></div>
          </>}
          {tab === "Accounts" && <><h2>Studio accounts</h2><p className="v2-control-help">The same account shares its projects across devices. API keys and session tokens are never displayed here.</p><div className="v2-control-list">{data.accounts.map(account => <article key={account.id} className="v2-control-account"><div><h3>{account.username} <span className={account.paused ? "v2-control-badge paused" : "v2-control-badge"}>{account.paused ? "New activity paused" : "Active"}</span></h3><p>{account.email ? `${account.email} · ${account.emailVerified ? "Verified email" : "Verification required"}` : "No verified parent email"}</p><p>{account.activeSessions} active session{account.activeSessions === 1 ? "" : "s"} · {data.projects.filter(project => project.ownerUsername === account.username).length} projects</p><p>{account.providerError ? "AI settings unavailable" : account.provider ? `${account.provider === "openai" ? "OpenAI" : "Anthropic"} · ${account.model || "No model selected"}` : "No coding provider selected"} · Voice {account.voiceConfigured ? "configured" : "not configured"}</p></div><Button variant={account.paused ? "primary" : "secondary"} isDisabled={busy} onPress={() => void pause(account.id, !account.paused)}>{account.paused ? "Resume activity" : "Pause new activity"}</Button></article>)}</div></>}
          {tab === "Projects" && <><h2>Projects across this studio</h2><p className="v2-control-help">Names and deployment state only. Conversations, source and application data stay in their project workspace.</p><div className="v2-control-list">{data.projects.map(project => <article key={project.id}><h3>{project.name}</h3><p>Owner: {project.ownerUsername} · {project.status} · {project.deployed ? "Published" : "Not published"}</p><p>Updated {new Date(project.updatedAt).toLocaleString()}</p></article>)}{!data.projects.length && <p>No projects yet. Start with an idea in the studio.</p>}</div></>}
          {tab === "Setup" && <><h2>Connections and setup</h2><p className="v2-control-help">Configuration checks describe this server now. A configured service still needs a real end-to-end test.</p><div className="v2-control-list">{data.checks.map(check => <article key={check.id}><div className="v2-control-check-title"><h3>{check.label}</h3><span className={`v2-control-badge ${check.status === "ready" ? "" : "paused"}`}>{check.status === "ready" ? "Configured" : check.status === "needed" ? "Setup needed" : "Unavailable"}</span></div><p>{check.detail}</p></article>)}</div></>}
        </section>
        <p className="v2-control-updated">Checked {new Date(data.checkedAt).toLocaleString()}. Up to 200 accounts and 1,000 project summaries are shown.</p>
      </>}
    </main>
  </div>;
}
