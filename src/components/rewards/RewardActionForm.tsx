"use client";

import { startTransition, useActionState, useEffect, useId, useRef, useSyncExternalStore, type FormEvent, type ReactNode } from "react";
import { INITIAL_REWARD_RESULT, type RewardResult } from "@/lib/rewards";
import styles from "./rewards.module.css";

const subscribe = () => () => {};
const clientReady = () => true;
const serverReady = () => false;

export function RewardActionForm({
  action, children, label, confirmation, disabled = false, successLabel,
}: {
  action: (previous: RewardResult, form: FormData) => Promise<RewardResult>;
  children: ReactNode;
  label: string;
  confirmation: string;
  disabled?: boolean;
  successLabel?: string;
}) {
  const [result, dispatch, pending] = useActionState(action, INITIAL_REWARD_RESULT);
  const dialog = useRef<HTMLDialogElement>(null);
  const form = useRef<HTMLFormElement>(null);
  const confirmed = useRef<HTMLInputElement>(null);
  const heading = useId();
  const description = useId();
  const ready = useSyncExternalStore(subscribe, clientReady, serverReady);
  const completed = Boolean(successLabel) && result.status === "success";
  const blocked = !ready || pending || disabled || completed;

  useEffect(() => {
    if (result.status === "success") form.current?.reset();
  }, [result]);

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (blocked) return;
    if (confirmed.current?.value !== "yes") {
      dialog.current?.showModal();
      return;
    }
    const payload = new FormData(event.currentTarget);
    startTransition(() => dispatch(payload));
  }

  function confirm() {
    dialog.current?.close();
    if (!confirmed.current) return;
    confirmed.current.value = "yes";
    form.current?.requestSubmit();
    confirmed.current.value = "";
  }

  return (
    <>
      <form ref={form} action={dispatch} onSubmit={handleSubmit} className="space-y-3">
        <input type="hidden" name="confirmed" ref={confirmed} />
        {children}
        <button type="submit" className={styles.button} disabled={blocked}>
          {pending ? "Saving…" : completed ? successLabel : label}
        </button>
        <p aria-live="polite" role="status" className={result.status === "idle" ? "sr-only" : result.status === "error"
          ? "text-sm text-[var(--bu-danger)]" : "text-sm text-[var(--bu-success)]"}>
          {result.message}
        </p>
      </form>
      <dialog ref={dialog} className={styles.dialog} aria-labelledby={heading} aria-describedby={description}>
        <h2 id={heading} className="text-xl font-semibold">Confirm {label.toLowerCase()}</h2>
        <p id={description} className="mt-2 text-sm leading-relaxed text-ink-secondary">{confirmation}</p>
        <div className="mt-5 flex flex-wrap justify-end gap-2">
          <button type="button" autoFocus className={styles.secondary} onClick={() => dialog.current?.close()}>Cancel</button>
          <button type="button" className={styles.button} onClick={confirm}>Confirm</button>
        </div>
      </dialog>
    </>
  );
}
