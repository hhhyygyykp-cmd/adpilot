"use client";

import { localize } from "@/lib/i18n";
import { useEffect, useRef, useState } from "react";
import type { ChatMessage } from "@/lib/types";
import { useSession } from "./providers";

export function ChatThread({
  messages,
  onSend,
  allowPhoto,
  onSkip,
  onSkipRemaining,
  disabled,
  showSkip,
  showSkipRemaining,
}: {
  messages: ChatMessage[];
  onSend: (text: string, photo?: File) => Promise<void>;
  allowPhoto?: boolean;
  onSkip?: () => Promise<void>;
  onSkipRemaining?: () => Promise<void>;
  disabled?: boolean;
  showSkip?: boolean;
  showSkipRemaining?: boolean;
}) {
  const { t, language } = useSession();
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [photo, setPhoto] = useState<File>();
  const [error, setError] = useState("");
  const thread = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const list = thread.current;
    if (list) list.scrollTop = list.scrollHeight;
  }, [messages.length]);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (!text.trim() || busy) return;
    setBusy(true);
    setError("");
    try {
      await onSend(text.trim(), photo);
      setText("");
      setPhoto(undefined);
    } catch (err) {
      setError(err instanceof Error ? err.message : t("common.error"));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="panel grain overflow-hidden rounded-3xl">
      <div ref={thread} role="log" aria-live="polite" className="max-h-[52dvh] space-y-3 overflow-y-auto p-5 md:p-7">
        {messages.length === 0 && !disabled && (
          <p className="text-sm leading-relaxed text-[var(--muted)]">
            {localize(language, "What would you like to advertise? Start with a sentence about your product or service.", "ماذا تريد أن تعلن اليوم؟ ابدأ بوصف منتجك أو خدمتك بجملة واحدة.")}
          </p>
        )}
        {messages.map((item) => (
          <div
            key={item.id}
            className={`max-w-[85%] rounded-2xl px-4 py-3 text-sm leading-6 ${
              item.role === "agent"
                ? "bg-[var(--surface-2)] text-[var(--cream)]"
                : "ms-auto bg-[var(--gold)] text-[var(--ink)]"
            }`}
          >
            <p dir="auto" className="whitespace-pre-wrap">{item.text}</p>
          </div>
        ))}
      </div>
      <form onSubmit={submit} className="border-t border-[var(--line)] p-4">
        <textarea
          dir="auto" aria-label={t("create.placeholder")}
          value={text}
          onChange={(event) => setText(event.target.value)}
          placeholder={t("create.placeholder")}
          rows={3}
          disabled={disabled || busy}
          className="w-full resize-none rounded-2xl border border-[var(--line)] bg-black/20 px-4 py-3 outline-none focus:border-[var(--gold)]"
        />
        {allowPhoto && !disabled ? (
          <div className="mt-2 flex flex-wrap items-center gap-2 text-sm">
            <label className="cursor-pointer rounded-full px-4 py-2 text-[var(--gold)] focus-within:ring-2 focus-within:ring-[var(--gold)]">
              {t("create.uploadProductPhoto")}
              <input
                type="file"
                className="sr-only"
                accept="image/jpeg,image/png,image/webp,image/gif"
                disabled={busy}
                onChange={(event) => {
                  if (event.target.files?.[0]) setPhoto(event.target.files[0]);
                  event.target.value = "";
                }}
              />
            </label>
            {photo ? (
              <button type="button" disabled={busy} onClick={() => setPhoto(undefined)} className="break-all text-[var(--muted)]">
                {photo.name} ×
              </button>
            ) : null}
          </div>
        ) : null}
        {error ? <p role="alert" className="mt-2 text-sm text-[var(--danger)]">{error}</p> : null}
        <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
          <div className="flex gap-2">
            {showSkip && onSkip ? (
              <button
                type="button"
                disabled={busy || disabled}
                onClick={async () => {
                  setBusy(true);
                  try {
                    await onSkip();
                  } catch (err) {
                    setError(err instanceof Error ? err.message : t("common.error"));
                  } finally {
                    setBusy(false);
                  }
                }}
                className="rounded-full px-4 py-2 text-sm text-[var(--muted)]"
              >
                {t("create.skip")}
              </button>
            ) : null}
            {showSkipRemaining && onSkipRemaining ? (
              <button
                type="button"
                disabled={busy || disabled}
                onClick={async () => {
                  setBusy(true);
                  try {
                    await onSkipRemaining();
                  } catch (err) {
                    setError(err instanceof Error ? err.message : t("common.error"));
                  } finally {
                    setBusy(false);
                  }
                }}
                className="rounded-full px-4 py-2 text-sm text-[var(--muted)]"
              >
                {t("business.skipRemaining")}
              </button>
            ) : null}
          </div>
          <button
            type="submit"
            disabled={busy || disabled || !text.trim()}
            className="rounded-full bg-[var(--gold)] px-5 py-2 text-sm font-medium text-[var(--ink)] disabled:opacity-40"
          >
            {t(busy ? "common.loading" : "create.send")}
          </button>
        </div>
      </form>
    </div>
  );
}
