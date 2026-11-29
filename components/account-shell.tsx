/**
 * The shell for the account pages.
 *
 * Sign-in, sign-up and account are the only pages that are not wrapped in
 * the site shell, because they are a form rather than site content. This
 * gives them the same measure, the same editorial voice and the same
 * hairline treatment.
 *
 * WHY THE CONSOLE'S COLOURS AND NOT THE SITE'S
 *
 * Because this shell sits inside the organisation shell, which is the
 * console's own surface — a near-black zinc panel. It used to set its
 * headings in `text-ink`, which is the marketing site's near-black ink,
 * so the title rendered at roughly the same value as the ground behind
 * it. The account pages had an invisible heading.
 *
 * So: zinc, like the shell it is drawn on.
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
      <p className="font-mono text-[11px] uppercase tracking-[0.16em] text-zinc-500">
        {eyebrow}
      </p>
      <h1 className="display mt-4 text-[34px] leading-[1.12] text-zinc-100 md:text-[42px]">
        {title}
      </h1>
      <p className="mt-5 text-[17px] leading-relaxed text-zinc-400">{body}</p>
      <div className="mt-9">{children}</div>
    </div>
  );
}
