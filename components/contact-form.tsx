"use client";

import { useState } from "react";

/**
 * The contact form.
 *
 * It posts to /api/contact, which writes to the platform database. There is
 * no third-party form service, so nothing about an enquiry is handed to a
 * company we do not work with, and the record survives a shared inbox.
 */
export function ContactForm() {
  const [state, setState] = useState<
    | { kind: "idle" }
    | { kind: "sending" }
    | { kind: "sent" }
    | { kind: "error"; message: string }
  >({ kind: "idle" });

  async function onSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = Object.fromEntries(new FormData(form).entries());

    setState({ kind: "sending" });

    try {
      const response = await fetch("/api/contact", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(data),
      });
      const body = (await response.json().catch(() => ({}))) as {
        error?: string;
      };

      if (!response.ok) {
        setState({
          kind: "error",
          message: body.error ?? "Something went wrong. Please try again.",
        });
        return;
      }

      setState({ kind: "sent" });
      form.reset();
    } catch {
      setState({
        kind: "error",
        message: "We could not reach the server. Please try again.",
      });
    }
  }

  if (state.kind === "sent") {
    return (
      <div className="rounded-[14px] border border-site-accent/30 bg-site-accent/[0.08] p-8">
        <p className="site-label text-site-accent">Received</p>
        <p className="mt-3 text-[17px] leading-relaxed text-site-ink">
          Thank you — that has landed in our database, not an inbox.
        </p>
        <p className="mt-3 text-[15px] leading-relaxed text-site-muted">
          Someone who actually works on this reads it. If you described a
          specific problem, expect an answer that addresses it rather than a
          brochure.
        </p>
      </div>
    );
  }

  return (
    <form onSubmit={onSubmit} className="site-panel p-7">
      <div className="grid gap-5 sm:grid-cols-2">
        <Field label="Your name" name="name" autoComplete="name" />
        <Field
          label="Email"
          name="email"
          type="email"
          required
          autoComplete="email"
        />
        <Field label="Company" name="company" autoComplete="organization" />
        <Field label="Phone" name="phone" type="tel" autoComplete="tel" />
        <Field
          label="Subscriber count"
          name="subscriberCount"
          placeholder="e.g. 1,200"
          className="sm:col-span-2"
        />
      </div>

      <div className="mt-5">
        <label className="site-label block" htmlFor="message">
          What is not working in your billing today?
        </label>
        <textarea
          id="message"
          name="message"
          required
          rows={6}
          maxLength={4000}
          placeholder="The disputed invoice. The paybill you reconcile by hand. The subscriber who says they paid."
          className="mt-2.5 w-full resize-y rounded-xl border border-site-hair bg-site-raised px-4 py-3 text-[15px] leading-relaxed text-site-ink focus-ring transition-colors duration-150 placeholder:text-site-faint focus:border-site-accent"
        />
      </div>

      {state.kind === "error" && (
        <p className="mt-5 rounded-xl border border-site-copper/30 bg-site-copper/[0.07] px-4 py-3 text-[14px] text-site-ink">
          {state.message}
        </p>
      )}

      <div className="mt-7 flex flex-wrap items-center gap-4">
        <button
          type="submit"
          disabled={state.kind === "sending"}
          className="rounded-xl bg-site-accent px-5 py-2.5 text-sm font-medium text-site-ground transition-colors duration-150 hover:bg-site-accentLight disabled:cursor-not-allowed disabled:opacity-60"
        >
          {state.kind === "sending" ? "Sending…" : "Send it"}
        </button>
        <p className="text-[13px] text-site-faint">
          No newsletter, no sequence, no sales call unless you ask.
        </p>
      </div>
    </form>
  );
}

function Field({
  label,
  name,
  type = "text",
  required = false,
  autoComplete,
  placeholder,
  className = "",
}: {
  label: string;
  name: string;
  type?: string;
  required?: boolean;
  autoComplete?: string;
  placeholder?: string;
  className?: string;
}) {
  return (
    <div className={className}>
      <label className="site-label block" htmlFor={name}>
        {label}
      </label>
      <input
        id={name}
        name={name}
        type={type}
        required={required}
        autoComplete={autoComplete}
        placeholder={placeholder}
        maxLength={200}
        className="mt-2.5 w-full rounded-xl border border-site-hair bg-site-raised px-4 py-2.5 text-[15px] text-site-ink focus-ring transition-colors duration-150 placeholder:text-site-faint focus:border-site-accent"
      />
    </div>
  );
}
