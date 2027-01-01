"use client";
import React, { useEffect, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { DashboardIcon, OrdersIcon, InvoicesIcon } from "@/components/icons";
import { NAV_ITEMS } from "@/lib/constants";

const MOBILE_TABS = [
  { label: "Growth", href: "/growth", Icon: DashboardIcon },
  { label: "Dashboard", href: "/dashboard", Icon: DashboardIcon },
  { label: "Orders", href: "/orders", Icon: OrdersIcon },
  { label: "Invoices", href: "/invoices", Icon: InvoicesIcon },
];

export function MobileTabBar() {
  const pathname = usePathname();
  const [more, setMore] = useState(false);
  useEffect(() => {
    if (!more) return;
    const close = (event: KeyboardEvent) => { if (event.key === "Escape") setMore(false); };
    window.addEventListener("keydown", close);
    return () => window.removeEventListener("keydown", close);
  }, [more]);

  return <>
    {more && <div className="md:hidden fixed inset-0 z-40 bg-black/40" onClick={() => setMore(false)}>
      <nav id="mobile-more" aria-label="All admin pages" onClick={(e) => e.stopPropagation()}
        className="absolute bottom-[64px] left-2 right-2 max-h-[65vh] overflow-y-auto rounded-xl border border-[var(--border)] bg-[var(--surface)] p-3 shadow-xl">
        <div className="mb-2 flex items-center justify-between">
          <span className="font-semibold text-[var(--text)]">Admin pages</span>
          <button className="px-3 py-1 text-sm text-[var(--text)]" onClick={() => setMore(false)}>Close</button>
        </div>
        {NAV_ITEMS.map((item) => <Link key={item.href} href={item.href} onClick={() => setMore(false)}
          className="block rounded-lg px-3 py-2 text-sm text-[var(--text)] hover:bg-[var(--bg)]"
          aria-current={pathname === item.href ? "page" : undefined}>{item.label}</Link>)}
      </nav>
    </div>}
    <nav aria-label="Admin navigation" className="md:hidden fixed bottom-0 left-0 right-0 z-40 flex"
      style={{ background: "var(--sidebar-bg)", borderTop: "1px solid rgba(255,255,255,0.08)", height: 64, paddingBottom: "env(safe-area-inset-bottom)" }}>
      {MOBILE_TABS.map(({ label, href, Icon }) => {
        const active = pathname.startsWith(href);
        return <Link key={href} href={href} onClick={() => setMore(false)}
          aria-current={active ? "page" : undefined}
          className="flex-1 flex flex-col items-center justify-center gap-1 no-underline"
          style={{ color: active ? "var(--accent)" : "rgba(255,255,255,0.5)" }}>
          <Icon size={22} /><span className="text-[10px] font-medium">{label}</span>
        </Link>;
      })}
      <button type="button" aria-expanded={more} aria-controls="mobile-more" onClick={() => setMore(!more)}
        className="flex-1 flex flex-col items-center justify-center gap-1"
        style={{ color: more ? "var(--accent)" : "rgba(255,255,255,0.5)" }}>
        <svg width="22" height="22" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
          <circle cx="5" cy="12" r="2" /><circle cx="12" cy="12" r="2" /><circle cx="19" cy="12" r="2" />
        </svg>
        <span className="text-[10px] font-medium">More</span>
      </button>
    </nav>
  </>;
}
