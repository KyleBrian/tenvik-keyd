export function OperatorSignIn({ error }: { error?: string }) {
  return (
    <div className="space-y-5">
      {error ? (
        <p
          role="alert"
          className="rounded-xl border border-site-copper/30 bg-site-copper/[0.07] px-4 py-3 text-[14px] leading-relaxed text-site-ink"
        >
          {error}
        </p>
      ) : null}

      <a
        href="/auth/login"
        className="focus-ring flex w-full min-h-control items-center justify-center rounded-xl bg-site-accent px-4 text-sm font-medium text-site-ground transition-colors duration-150 hover:bg-site-accentLight [@media(pointer:coarse)]:min-h-control-touch"
      >
        Sign in to the console
      </a>

      <p className="text-center text-[13px] leading-relaxed text-site-faint">
        You will sign in with your Auth0 account. Your email must be verified.
      </p>
    </div>
  );
}
