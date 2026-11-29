import { redirect } from "next/navigation";

export const dynamic = "force-dynamic";

/**
 * The website sign-in.
 *
 * THERE IS ONE SIGN-IN
 *
 * The account layer is the platform's own: an identity, one password,
 * one session. The operator console, the organisation home and the
 * account settings all use it, so there is nothing to choose between
 * here.
 *
 * So this page sends you to the sign-in form rather than offering a
 * second one. It used to be a third-party widget with its own session,
 * its own credential store and its own idea of who you were — and the
 * platform stitched the two together by matching email addresses.
 */
export default function SignInPage() {
  redirect("/login");
}
