import { NativeAppSignIn } from "@/components/native-app-signin";

export function OperatorSignIn({
  error,
  next,
  selectAccount = false,
}: {
  error?: string;
  next?: string | null;
  selectAccount?: boolean;
}) {
  return (
    <div className="space-y-5">
      <NativeAppSignIn selectAccount={selectAccount} next={next} />
      {error ? (
        <p
          role="alert"
          className="rounded-xl border border-site-copper/30 bg-site-copper/[0.07] px-4 py-3 text-[14px] leading-relaxed text-site-ink"
        >
          {error}
        </p>
      ) : null}

      <p className="text-center text-[13px] leading-relaxed text-site-faint">
        You will sign in with your Auth0 account. Your email must be verified.
      </p>
    </div>
  );
}
