"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useState, useRef } from "react";
import { api } from "@/lib/api-client";
import { LanguageToggle } from "./language-toggle";
import { useSession } from "./providers";
import { PageState } from "./page-state";

const customerLinks = [
  { href: "/", key: "nav.home" },
  { href: "/create", key: "nav.create" },
  { href: "/ads", key: "nav.ads" },
  { href: "/business", key: "nav.business" },
  { href: "/account", key: "nav.account" },
];

export function Mark({ className = "" }: { className?: string }) {
  return (
    <Link href="/" className={`flex shrink-0 items-center gap-2 ${className}`}>
      <span aria-hidden className="grid h-9 w-9 place-items-center rounded-full border border-[var(--gold)] text-[var(--gold)] serif text-lg">
        A
      </span>
      <span className="serif text-xl tracking-wide">AdPilot</span>
    </Link>
  );
}

export function Shell({
  children,
  requireAuth = true,
  admin = false,
}: {
  children: React.ReactNode;
  requireAuth?: boolean;
  admin?: boolean;
}) {
  const { customer, loading, t, sessionFailed, language } = useSession();
  const [signingOut, setSigningOut] = useState(false);
  const [failed, setFailed] = useState(false);
  const activeLink = useRef<HTMLAnchorElement>(null);
  const pathname = usePathname();
  const router = useRouter();

  useEffect(() => {
    const link = activeLink.current;
    if (!link) return;
    const nav = link.parentElement;
    if (nav && nav.scrollWidth > nav.clientWidth) link.scrollIntoView({ inline: "nearest", block: "nearest" });
  }, [pathname, loading, language, customer]);

  useEffect(() => {
    if (loading || sessionFailed) return;
    if (requireAuth && !customer) router.replace("/login");
  }, [customer, loading, requireAuth, router, sessionFailed]);

  async function signOut() {
    if (signingOut) return;
    setSigningOut(true);
    setFailed(false);
    try {
      await api("/api/auth/logout", { method: "POST" });
      window.location.replace("/");
    } catch {
      setSigningOut(false);
      setFailed(true);
    }
  }

  if (sessionFailed) return <PageState error />;
  if (loading || (requireAuth && !customer)) {
    return (
      <div className="grid min-h-screen place-items-center text-[var(--muted)]"><PageState /></div>
    );
  }

  if (admin && customer && !customer.isAdmin) {
    return (
      <div className="mx-auto flex min-h-screen max-w-lg flex-col justify-center px-4">
        <p className="serif text-3xl">{t("admin.title")}</p>
        <p className="mt-4 text-[var(--danger)]">{t("admin.denied")}</p>
        <Link href="/" className="mt-6 text-[var(--gold)]">
          {t("admin.back")}
        </Link>
      </div>
    );
  }

  const links = admin
    ? [
        { href: "/admin", key: "admin.overview" },
        { href: "/admin/customers", key: "admin.customers" },
        { href: "/admin/businesses", key: "admin.businesses" },
        { href: "/admin/campaigns", key: "admin.campaigns" },
        { href: "/admin/knowledge", key: "admin.knowledge" },
        { href: "/admin/publishing", key: "admin.publishing" },
        { href: "/admin/settings", key: "admin.settings" },
        { href: "/admin/jobs", key: "admin.jobs" },
      ]
    : customerLinks;

  return (
    <div className="min-h-screen">
      <a href="#content" className="skip-link">{t("common.skip")}</a>
      <header className="sticky top-0 z-20 border-b border-[var(--line)] bg-[rgba(12,11,9,0.94)] backdrop-blur-xl">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-x-2 gap-y-1 px-4 py-2 sm:gap-x-4 sm:py-3">
          <Mark />
          <div className="flex items-center gap-1 sm:gap-5 min-[1050px]:order-2">
            <LanguageToggle compact />
            {customer?.isAdmin && (
              <Link href={admin ? "/" : "/admin"} className="hidden py-2 text-sm text-[var(--gold)] sm:inline">
                {t(admin ? "admin.back" : "nav.admin")}
              </Link>
            )}
            {customer && <button type="button" onClick={signOut} disabled={signingOut} className="hidden py-2 text-sm text-[var(--muted)] sm:inline">
              {t(signingOut ? "common.loading" : "nav.signOut")}
            </button>}
            <details className="relative sm:hidden" onKeyDown={(event) => {
              if (event.key === "Escape") {
                event.currentTarget.open = false;
                event.currentTarget.querySelector("summary")?.focus();
              }
            }} onBlur={(event) => {
              if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget)) event.currentTarget.open = false;
            }}>
              <summary className="grid size-10 cursor-pointer list-none place-items-center rounded-full border border-[var(--line)]" aria-label={t("nav.account")} title={t("nav.account")}>
                <svg width="20" height="20" viewBox="0 0 20 20" fill="currentColor" aria-hidden>
                  {[4,10,16].map(x => <circle key={x} cx={x} cy="10" r="1.6" />)}
                </svg>
              </summary>
              <div className="absolute end-0 top-full z-30 mt-2 grid w-48 rounded-2xl border border-[var(--line)] bg-[var(--surface)] p-2 text-sm shadow-xl">
                <Link className="rounded-xl px-3 py-3" href="/account">{t("nav.account")}</Link>
                {customer?.isAdmin && <Link className="rounded-xl px-3 py-3 text-[var(--gold)]" href={admin ? "/" : "/admin"}>{t(admin ? "admin.back" : "nav.admin")}</Link>}
                {customer && <button type="button" className="rounded-xl px-3 py-3 text-start" disabled={signingOut} onClick={signOut}>{t(signingOut ? "common.loading" : "nav.signOut")}</button>}
              </div>
            </details>
          </div>
          {admin && (
            <select aria-label={t("admin.title")} value={pathname} onChange={(event) => router.push(event.target.value)}
              className="my-1 min-h-11 w-full rounded-xl border border-[var(--line)] bg-[var(--surface)] px-3 text-[var(--gold)] lg:hidden">
              {links.map(link => <option key={link.href} value={link.href}>{t(link.key)}</option>)}
            </select>
          )}
          <nav className={`w-full min-w-0 gap-1 overflow-x-auto py-1 ${admin ? "order-3 hidden lg:flex" : "flex min-[1050px]:order-1 min-[1050px]:w-auto"}`} aria-label={t(admin ? "admin.title" : "common.navigation")}>
            {links.map((link) => {
              const active = pathname === link.href || (!admin && link.href !== "/" && pathname.startsWith(link.href + "/"));
              return (
                <Link key={link.href} href={link.href} ref={active ? activeLink : undefined}
                  aria-current={active ? "page" : undefined}
                  className={`inline-flex min-h-11 shrink-0 items-center justify-center rounded-full px-3 text-sm transition ${!admin && link.href === "/account" ? "max-sm:hidden" : ""} ${!admin ? "max-sm:grow max-sm:px-1 max-sm:text-[13px]" : ""} ${active
                    ? "bg-[var(--gold)] font-medium text-[var(--ink)]"
                    : "text-[var(--muted)] hover:bg-[var(--surface)] hover:text-[var(--cream)]"}`}>
                  {t(link.key)}
                </Link>
              );
            })}
          </nav>
        </div>
        {failed && <p role="alert" className="px-4 pb-3 text-center text-sm text-[var(--danger)]">{t("common.signOutFailed")}</p>}
      </header>
      <main id="content" tabIndex={-1} className="mx-auto w-full max-w-6xl px-4 py-8 md:py-10">{children}</main>
    </div>
  );
}
