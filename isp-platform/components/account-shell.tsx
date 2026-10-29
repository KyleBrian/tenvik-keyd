/**
 * The shell for the account pages.
 *
 * Sign-in, sign-up and account are the only pages that are not wrapped in
 * the site shell, because they render Clerk's own full-height component
 * rather than site content. This gives them the same measure, the same
 * editorial voice and the same hairline treatment.
 */
export function AccountShell({
  eyebrow,
  title,
  body,
  children,
}: {
  eyebrow: string;
  title: string;
  body: string;
  children: React.ReactNode;
}) {
  return (
    <div className="mx-auto max-w-2xl px-6 py-20 md:py-24">
      <p className="eyebrow">{eyebrow}</p>
      <h1 className="display mt-4 text-[34px] leading-[1.12] text-ink md:text-[42px]">
        {title}
      </h1>
      <p className="mt-5 text-[17px] leading-relaxed text-ink-muted">{body}</p>
      <div className="mt-9">{children}</div>
    </div>
  );
}
