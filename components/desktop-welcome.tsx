import { TenvikMark } from "@/components/site";

export function DesktopWelcome() {
  return (
    <main className="site-grain relative min-h-svh overflow-hidden bg-site-ground text-site-ink">
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_at_78%_18%,rgba(114,230,188,.11),transparent_38%)]"
      />
      <div className="relative mx-auto flex min-h-svh w-full max-w-6xl flex-col px-gutter py-7 sm:py-9">
        <header className="flex items-center gap-3">
          <TenvikMark className="h-9 w-9 rounded-[9px]" />
          <span className="text-lg font-semibold tracking-tight">Tenvik</span>
          <span className="ml-auto rounded-full border border-site-hair px-3 py-1 font-mono text-[10px] uppercase tracking-[0.14em] text-site-faint">
            Desktop
          </span>
        </header>

        <div className="grid flex-1 items-center gap-12 py-14 lg:grid-cols-[1.1fr_.9fr] lg:gap-20">
          <section className="max-w-2xl">
            <p className="site-label">Your ISP, all in one place</p>
            <h1 className="display mt-5 max-w-[12ch] text-[42px] leading-[1.04] text-site-ink sm:text-[54px] lg:text-[62px]">
              Run your network. Run your business.
            </h1>
            <p className="mt-6 max-w-[48ch] text-base leading-relaxed text-site-muted sm:text-lg">
              Subscribers, billing, payments and network operations — together
              in one workspace, wherever you work.
            </p>
            <div className="mt-9 flex flex-wrap items-center gap-3 text-sm text-site-faint">
              <span className="flex items-center gap-2">
                <span aria-hidden="true" className="h-1.5 w-1.5 rounded-full bg-site-accent" />
                One account across your devices
              </span>
              <span aria-hidden="true" className="hidden h-1 w-1 rounded-full bg-site-faint sm:block" />
              <span>Built for everyday ISP operations</span>
            </div>
          </section>

          <section
            aria-labelledby="desktop-welcome-title"
            className="rounded-[22px] border border-site-hair bg-site-panel/90 p-6 shadow-site sm:p-8"
          >
            <p className="site-label">Welcome to Tenvik</p>
            <h2
              id="desktop-welcome-title"
              className="display mt-3 text-[27px] leading-tight text-site-ink sm:text-[31px]"
            >
              Let&apos;s get you set up.
            </h2>
            <p className="mt-3 text-sm leading-relaxed text-site-muted">
              Create your operator account to start, or sign in if your team
              already uses Tenvik.
            </p>

            <div className="mt-8 space-y-3">
              <a
                href="/auth/login?screen_hint=signup&returnTo=%2Fdesktop"
                className="focus-ring flex min-h-12 w-full items-center justify-center rounded-xl bg-site-accent px-5 text-sm font-semibold text-site-ground transition-colors hover:bg-site-accentLight"
              >
                Get started — create an account
              </a>
              <a
                href="/auth/login?returnTo=%2Fdesktop"
                className="focus-ring flex min-h-12 w-full items-center justify-center rounded-xl border border-site-hair bg-transparent px-5 text-sm font-semibold text-site-ink transition-colors hover:bg-site-raised"
              >
                Sign in
              </a>
            </div>

            <p className="mt-6 border-t border-site-hair pt-5 text-xs leading-relaxed text-site-faint">
              Your account belongs to you. Your workspace controls what
              each team member can access.
            </p>
          </section>
        </div>

        <footer className="flex flex-col gap-2 border-t border-site-hair pt-5 text-xs text-site-faint sm:flex-row sm:items-center sm:justify-between">
          <span>© {new Date().getFullYear()} Tenvik</span>
          <nav aria-label="Legal" className="flex items-center gap-4">
            <a href="/privacy" className="transition-colors hover:text-site-ink">
              Privacy notice
            </a>
            <a href="/terms" className="transition-colors hover:text-site-ink">
              Terms
            </a>
          </nav>
          <span>One platform for your ISP operations.</span>
        </footer>
      </div>
    </main>
  );
}