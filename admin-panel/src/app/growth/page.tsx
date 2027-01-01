"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { PageHeader } from "@/components/layout/PageHeader";
import { calculatePrice, TEMPLATES, WORKFLOWS, type GrowthTask, type TemplateId } from "@/lib/growth-workflows";
import type { GrowthState } from "@/lib/growth-runner";

const API = (path: string) => (process.env.NEXT_PUBLIC_BASE_PATH ?? "") + path;
const aud = (n: number | null) => n === null ? "Not recorded" : new Intl.NumberFormat("en-AU", { style: "currency", currency: "AUD", maximumFractionDigits: 0 }).format(n);
const audPrecise = (n: number) => new Intl.NumberFormat("en-AU", { style: "currency", currency: "AUD" }).format(n);
const dateTime = (s: string) => new Intl.DateTimeFormat("en-AU", { timeZone: "Australia/Sydney", dateStyle: "medium", timeStyle: "short" }).format(new Date(s));
const panel = "rounded-xl border border-[var(--border)] bg-[var(--surface)] p-5";
const field = "w-full rounded-lg border border-[var(--border)] bg-[var(--bg)] px-3 py-2 text-sm text-[var(--text)]";
const button = "rounded-lg border border-[var(--border)] px-3 py-2 text-sm font-medium text-[var(--text)] hover:border-[var(--accent)] disabled:opacity-50";
const accent = "rounded-lg bg-[var(--accent)] px-4 py-2 text-sm font-semibold text-black disabled:opacity-50";
type Filter = "all" | "handled" | "snoozed" | GrowthTask["workflow"];

export default function GrowthPage() {
  const [state, setState] = useState<GrowthState | null>(null);
  const [nowMs, setNowMs] = useState(0);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const [filter, setFilter] = useState<Filter>("all");
  const [limit, setLimit] = useState(30);
  const [template, setTemplate] = useState<TemplateId>("inbound");
  const [business, setBusiness] = useState("");
  const [target, setTarget] = useState("10000");
  const active = useRef(false);
  const targetEdited = useRef(false);

  const load = useCallback(async () => {
    const res = await fetch(API("/api/growth"), { cache: "no-store" });
    if (res.redirected || !res.headers.get("content-type")?.includes("application/json")) throw new Error("Your session may have expired. Sign in again.");
    if (!res.ok) throw new Error("Growth storage is unavailable. Check the D1 migration.");
    const data = await res.json() as GrowthState;
    setState(data);
    setNowMs(Date.now());
    if (!targetEdited.current) setTarget(String(data.target));
    return data;
  }, []);

  const refresh = useCallback(async () => {
    const res = await fetch(API("/api/growth/refresh"), { method: "POST" });
    if (res.redirected || !res.headers.get("content-type")?.includes("application/json")) throw new Error("Your session may have expired. Sign in again.");
    const result = await res.json() as { outcome: string; error?: string };
    if (!res.ok || result.outcome === "failed") throw new Error(result.error || "Refresh failed.");
    return result.outcome;
  }, []);

  useEffect(() => {
    let disposed = false;
    async function tick(checkSources: boolean) {
      if (disposed || active.current || document.visibilityState === "hidden") return;
      active.current = true;
      try {
        const data = await load();
        const age = data.snapshot ? Date.now() - Date.parse(data.snapshot.generatedAt) : Infinity;
        const lastAttempt = data.lastAttemptAt ? Date.now() - Date.parse(data.lastAttemptAt) : Infinity;
        if (checkSources && age > 15 * 60000 && lastAttempt > 5 * 60000 && !data.running) {
          await refresh();
          await load();
        }
        if (!disposed) setError("");
      } catch (e) { if (!disposed) setError(e instanceof Error ? e.message : "Could not load Growth OS."); }
      finally { active.current = false; }
    }
    void tick(true);
    const timer = window.setInterval(() => void tick(true), 60000);
    const focus = () => { if (document.visibilityState === "visible") void tick(true); };
    window.addEventListener("focus", focus);
    document.addEventListener("visibilitychange", focus);
    return () => { disposed = true; clearInterval(timer); window.removeEventListener("focus", focus); document.removeEventListener("visibilitychange", focus); };
  }, [load, refresh]);

  async function manualRefresh() {
    setBusy(true); setNotice("");
    try {
      const outcome = await refresh();
      await load();
      setError("");
      setNotice(outcome === "cooldown" ? "Recently refreshed. Try again after five minutes." : outcome === "busy" ? "A refresh is already running." : "Live data refreshed.");
    } catch (e) { setError(e instanceof Error ? e.message : "Refresh failed."); }
    finally { setBusy(false); }
  }
  async function patch(body: Record<string, unknown>) {
    setBusy(true); setNotice("");
    try {
      const res = await fetch(API("/api/growth"), { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      if (res.redirected || !res.headers.get("content-type")?.includes("application/json")) throw new Error("Your session may have expired. Sign in again.");
      const data = await res.json() as { error?: string };
      if (!res.ok) throw new Error(data.error || "Could not save.");
      if (body.action === "target") targetEdited.current = false;
      await load(); setError(""); setNotice("Saved to Growth OS.");
    } catch (e) { setError(e instanceof Error ? e.message : "Could not save."); }
    finally { setBusy(false); }
  }

  const tasks = state?.snapshot?.tasks ?? [];
  const taskStates = useMemo(() => new Map((state?.taskStates ?? []).map((s) => [s.task_key, s])), [state?.taskStates]);
  function taskStatus(id: string) {
    const s = taskStates.get(id);
    if (s?.state === "handled") return "handled";
    if (s?.state === "snoozed" && s.until_at && Date.parse(s.until_at) > nowMs) return "snoozed";
    return "open";
  }
  const shown = tasks.filter((t) => {
    const status = taskStatus(t.id);
    return filter === "handled" || filter === "snoozed" ? status === filter : status === "open" && (filter === "all" || t.workflow === filter);
  });
  const metrics = state?.snapshot?.metrics;
  const openCount = tasks.filter((t) => taskStatus(t.id) === "open").length;
  const draft = TEMPLATES[template].body.replaceAll("{Business}", business.trim().slice(0, 100) || "[Business name]");
  async function copyDraft() {
    try { await navigator.clipboard.writeText("Subject: " + TEMPLATES[template].subject + "\n\n" + draft); setNotice("Template copied. Check permission and details before sending."); }
    catch { setError("Clipboard unavailable. Select and copy the draft below."); }
  }

  return <div className="space-y-6">
    <PageHeader title="Growth OS" actions={<button className={accent} onClick={manualRefresh} disabled={busy}>Refresh data</button>} />
    <p className="text-sm text-[var(--text-muted)]">Live profit signals, internal action queues and reusable drafts. No customer messages are sent automatically.</p>
    {error && <p role="alert" className="rounded-lg border border-red-400 bg-red-50 p-3 text-sm text-red-900">{error}</p>}
    {notice && <p role="status" className="rounded-lg border border-[var(--border)] p-3 text-sm text-[var(--text)]">{notice}</p>}
    <div className={panel}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div><h2 className="font-semibold text-[var(--text)]">Refresh status</h2>
          <p className="mt-1 text-sm text-[var(--text-muted)]">{state?.snapshot ? "Last successful refresh: " + dateTime(state.snapshot.generatedAt) + " Sydney" : "No successful snapshot yet."}</p>
          <p className="text-xs text-[var(--text-muted)]">Scheduled refresh: {state?.scheduleEnabled ? "enabled" : "disabled"} · every 2 hours, 7am–8pm Sydney. Open pages check for updates every minute.</p>
        </div>
        {state?.running && <span className="text-sm">Refreshing…</span>}
      </div>
      {state?.error && <p role="alert" className="mt-3 text-sm text-red-700">Latest refresh failed: {state.error} Previous data is retained.</p>}
    </div>
    <section>
      <h2 className="mb-3 text-lg font-semibold text-[var(--text)]">Last 30 days</h2>
      <div className="grid gap-3" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(145px, 1fr))" }}>
        {[
          ["New leads", metrics ? String(metrics.newLeads) : "Not loaded"],
          ["Quotes created", metrics ? String(metrics.quotes) : "Not loaded"],
          ["Orders placed", metrics ? String(metrics.placedOrders) : "Not loaded"],
          ["Quoted value ex GST", metrics ? aud(metrics.quoteValue) : "Not loaded"],
          ["Placed order value ex GST", metrics ? aud(metrics.orderRevenue) : "Not loaded"],
          ["Projected contribution", metrics ? aud(metrics.projectedContribution) : "Not loaded"],
          ["Monthly target", state ? aud(state.target) : "Not loaded"],
        ].map(([label, value]) => <div key={label} className={panel}><p className="text-xs text-[var(--text-muted)]">{label}</p><p className="mt-2 text-xl font-semibold text-[var(--text)]">{value}</p></div>)}
      </div>
      {metrics?.projectedContribution !== null && metrics?.projectedContribution !== undefined && state && <div className="mt-3">
        <div className="h-2 overflow-hidden rounded-full bg-[var(--border)]"><div className="h-full bg-[var(--accent)]" style={{ width: Math.min(100, Math.max(0, metrics.projectedContribution / state.target * 100)) + "%" }} /></div>
        <p className="mt-1 text-xs text-[var(--text-muted)]">{Math.round(metrics.projectedContribution / state.target * 100)}% of the monthly contribution target, projected.</p>
      </div>}
      <p className="mt-2 text-xs text-[var(--text-muted)]">Projected contribution excludes unrecorded costs, refunds, overhead and acquisition costs. It is not realised net profit. {metrics ? metrics.unknownCostOrders + " orders lack complete recorded costs." : ""} Counts use creation or placement dates, not a conversion cohort.</p>
    </section>
    <section className={panel}>
      <h2 className="font-semibold text-[var(--text)]">Lead sources</h2>
      {state?.snapshot?.channels.length ? <div className="mt-3 space-y-2">{state.snapshot.channels.map((c) => <div key={c.name} className="flex justify-between text-sm"><span className="text-[var(--text)]">{c.name}</span><span>{c.leads}</span></div>)}</div> : <p className="mt-2 text-sm text-[var(--text-muted)]">No recent source data recorded.</p>}
      {Boolean(metrics?.unattributedLeads) && <p className="mt-2 text-xs text-[var(--text-muted)]">Unattributed leads need source tracking, not guessed attribution.</p>}
    </section>
    <section className={panel}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div><h2 className="text-lg font-semibold text-[var(--text)]">Action queue</h2><p className="text-sm text-[var(--text-muted)]">{openCount} open in the current snapshot. Handling a task does not change Airtable.</p></div>
        <select aria-label="Filter action queue" className={field + " max-w-xs"} value={filter} onChange={(e) => { setFilter(e.target.value as Filter); setLimit(30); }}>
          <option value="all">All open</option>
          {WORKFLOWS.map((w) => <option key={w.id} value={w.id}>{w.title}</option>)}
          <option value="snoozed">Snoozed</option><option value="handled">Handled</option>
        </select>
      </div>
      <div className="mt-4 space-y-3">
        {shown.slice(0, limit).map((t) => <article key={t.id} className="rounded-lg border border-[var(--border)] p-4">
          <div className="flex flex-wrap items-center gap-2"><span className="text-xs font-semibold uppercase text-[var(--text-muted)]">{WORKFLOWS.find((w) => w.id === t.workflow)?.title}</span>{t.priority === "high" && <span className="rounded bg-amber-100 px-2 py-0.5 text-xs text-amber-900">Priority</span>}</div>
          <h3 className="mt-1 font-semibold text-[var(--text)]">{t.title}</h3><p className="mt-1 text-sm text-[var(--text-muted)]">{t.detail}</p>
          <div className="mt-3 flex flex-wrap gap-2">
            <a className={button} href={t.sourceUrl} target="_blank" rel="noreferrer">Open source ↗</a>
            {t.template && <button className={button} onClick={() => { setTemplate(t.template!); setBusiness(t.business || ""); document.getElementById("growth-templates")?.scrollIntoView({ behavior: "smooth" }); }}>Prepare draft</button>}
            {taskStatus(t.id) === "open" ? <>
              <button className={button} disabled={busy} onClick={() => void patch({ action: "handled", taskId: t.id })}>Mark handled</button>
              <button className={button} disabled={busy} onClick={() => void patch({ action: "snooze", days: 1, taskId: t.id })}>Snooze 1 day</button>
            </> : <button className={button} disabled={busy} onClick={() => void patch({ action: "reopen", taskId: t.id })}>Reopen</button>}
          </div>
        </article>)}
        {!shown.length && <p className="text-sm text-[var(--text-muted)]">No matching tasks in this snapshot.</p>}
        {shown.length > limit && <button className={button} onClick={() => setLimit(limit + 30)}>Show more</button>}
        {state?.snapshot && state.snapshot.totalTasks > tasks.length && <p className="text-sm text-amber-800">Only the first {tasks.length} of {state.snapshot.totalTasks} tasks are shown. Review the source tables for the remainder.</p>}
      </div>
    </section>
    <section id="growth-templates" className={panel}>
      <h2 className="text-lg font-semibold text-[var(--text)]">Draft templates</h2>
      <p className="mt-1 text-sm text-[var(--text-muted)]">Copy only after checking the request, consent and suppression status. Nothing is sent from here.</p>
      <div className="mt-3 grid gap-3 sm:grid-cols-2">
        <select aria-label="Template" className={field} value={template} onChange={(e) => setTemplate(e.target.value as TemplateId)}>
          {(Object.keys(TEMPLATES) as TemplateId[]).map((id) => <option key={id} value={id}>{TEMPLATES[id].title}</option>)}
        </select>
        <input className={field} value={business} maxLength={100} onChange={(e) => setBusiness(e.target.value)} placeholder="Business name" aria-label="Business name" />
      </div>
      <div className="mt-4 rounded-lg border border-[var(--border)] p-4">
        <p className="text-sm font-semibold text-[var(--text)]">Subject: {TEMPLATES[template].subject}</p>
        <pre className="mt-3 whitespace-pre-wrap font-sans text-sm text-[var(--text)]">{draft}</pre>
      </div>
      <button className={accent + " mt-3"} onClick={() => void copyDraft()}>Copy draft</button>
    </section>
    <PriceCalculator />
    <section className={panel}>
      <h2 className="font-semibold text-[var(--text)]">Workflow rules</h2>
      <div className="mt-3 grid gap-3 md:grid-cols-2">
        {WORKFLOWS.map((w) => <div key={w.id} className="rounded-lg border border-[var(--border)] p-3"><h3 className="font-medium text-[var(--text)]">{w.title}</h3><p className="mt-1 text-xs text-[var(--text-muted)]">{w.trigger} → {w.outcome}</p></div>)}
      </div>
      <div className="mt-5 flex flex-wrap items-end gap-2">
        <label className="text-sm">Monthly contribution target (AUD)<input className={field + " mt-1"} type="number" min="1" max="10000000" value={target} onChange={(e) => { targetEdited.current = true; setTarget(e.target.value); }} /></label>
        <button className={button} disabled={busy} onClick={() => void patch({ action: "target", target: Number(target) })}>Save target</button>
      </div>
    </section>
  </div>;
}

function PriceCalculator() {
  const [qty, setQty] = useState("");
  const [unit, setUnit] = useState("");
  const [extra, setExtra] = useState("");
  const [margin, setMargin] = useState("30");
  const result = [qty, unit, extra, margin].every((v) => v.trim() !== "") ? calculatePrice(Number(qty), Number(unit), Number(extra), Number(margin)) : null;
  return <section className={panel}>
    <h2 className="text-lg font-semibold text-[var(--text)]">Quote margin calculator</h2>
    <p className="mt-1 text-sm text-[var(--text-muted)]">Enter confirmed ex-GST costs. Include decoration, freight and fees in unit or extra costs, not both.</p>
    <div className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
      {[["Quantity", qty, setQty], ["Cost per unit (AUD)", unit, setUnit], ["Extra costs (AUD)", extra, setExtra], ["Target margin (%)", margin, setMargin]].map(([label, value, setter]) =>
        <label key={label as string} className="text-sm">{label as string}<input className={field + " mt-1"} type="number" min="0" step="any" value={value as string} onChange={(e) => (setter as (v: string) => void)(e.target.value)} /></label>)}
    </div>
    {result && <p className="mt-4 text-sm text-[var(--text)]">Suggested ex-GST unit price: <strong>{audPrecise(result.unitPrice)}</strong> · Revenue {audPrecise(result.revenue)} · Contribution {audPrecise(result.contribution)}</p>}
    <p className="mt-2 text-xs text-[var(--text-muted)]">Estimate only. It does not create or send a quote.</p>
  </section>;
}
