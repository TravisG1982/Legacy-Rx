import { useEffect, useRef, useState, type FormEvent } from "react";
import { MIN_PASSWORD_LENGTH, PasswordInput } from "@/features/auth/PasswordInput";
import { supabase } from "@/integrations/supabase/client";
import { updatePassword } from "@/integrations/supabase/update-password";

type PasswordField = "current" | "next" | "confirmation";
type Feedback = { kind: "error" | "success"; text: string };

export function AccountPasswordForm({ userId, email }: { userId: string; email: string }) {
  const attemptInProgress = useRef(false);
  const currentPasswordRow = useRef<HTMLDivElement>(null);
  const [visibleField, setVisibleField] = useState<PasswordField | null>(null);
  const [pending, setPending] = useState<"save" | "sign-in" | null>(null);
  const [feedback, setFeedback] = useState<Feedback | null>(null);
  const [needsCurrentPassword, setNeedsCurrentPassword] = useState(false);
  const [needsSignIn, setNeedsSignIn] = useState(false);

  useEffect(() => {
    if (needsCurrentPassword) currentPasswordRow.current?.querySelector("input")?.focus();
  }, [needsCurrentPassword]);

  function visibility(field: PasswordField) {
    return {
      disabled: pending !== null || needsSignIn,
      visible: visibleField === field,
      onVisibilityChange: (visible: boolean) => setVisibleField(visible ? field : null),
    };
  }

  function requestSignIn(form: HTMLFormElement) {
    form.reset();
    setNeedsSignIn(true);
    setFeedback({ kind: "error", text: "Sign in again to continue." });
  }

  async function changePassword(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (attemptInProgress.current || needsSignIn) return;
    const form = event.currentTarget;
    const data = new FormData(form);
    const password = data.get("new-password");
    const confirmation = data.get("confirm-password");
    const currentPassword = data.get("current-password");
    if (typeof password !== "string" || password.length < MIN_PASSWORD_LENGTH) {
      setFeedback({ kind: "error", text: `Use at least ${MIN_PASSWORD_LENGTH} characters.` });
      return;
    }
    if (password !== confirmation) {
      setFeedback({ kind: "error", text: "The two passwords must match." });
      return;
    }

    attemptInProgress.current = true;
    setVisibleField(null);
    setPending("save");
    setFeedback(null);
    try {
      const result = await updatePassword({
        userId,
        password,
        currentPassword: typeof currentPassword === "string" ? currentPassword : undefined,
      });
      switch (result) {
        case "saved":
          form.reset();
          setFeedback({ kind: "success", text: "Your password was saved." });
          break;
        case "sign-in-required":
          requestSignIn(form);
          break;
        case "current_password_required":
        case "current_password_mismatch":
          setNeedsCurrentPassword(true);
          setFeedback({
            kind: "error",
            text:
              result === "current_password_required"
                ? "Enter your current password to continue."
                : "The current password you entered is incorrect.",
          });
          break;
        case "same_password":
          setFeedback({
            kind: "error",
            text: "Choose a password different from your current one.",
          });
          break;
        case "weak_password":
          setFeedback({ kind: "error", text: "Choose a stronger password." });
          break;
      }
    } catch {
      setFeedback({ kind: "error", text: "Could not save your password. Please try again." });
    } finally {
      attemptInProgress.current = false;
      setPending(null);
    }
  }

  async function signInAgain() {
    if (attemptInProgress.current) return;
    attemptInProgress.current = true;
    setPending("sign-in");
    try {
      const { error } = await supabase.auth.signOut({ scope: "local" });
      if (error) throw error;
    } catch {
      setFeedback({ kind: "error", text: "Could not restart sign-in. Please try again." });
    } finally {
      attemptInProgress.current = false;
      setPending(null);
    }
  }

  return (
    <form method="post" className="max-w-md" onSubmit={(event) => void changePassword(event)}>
      <p className="lx-muted m-0 mb-5 text-sm">Manage the password for {email}.</p>
      <input type="text" name="username" autoComplete="username" value={email} readOnly hidden />
      {needsCurrentPassword && (
        <div ref={currentPasswordRow}>
          <PasswordInput
            id="settings-current-password"
            name="current-password"
            label="Current password"
            autoComplete="current-password"
            required
            {...visibility("current")}
          />
        </div>
      )}
      <PasswordInput
        id="settings-new-password"
        name="new-password"
        label="New password"
        autoComplete="new-password"
        minLength={MIN_PASSWORD_LENGTH}
        required
        {...visibility("next")}
      />
      <PasswordInput
        id="settings-confirm-password"
        name="confirm-password"
        label="Confirm new password"
        autoComplete="new-password"
        minLength={MIN_PASSWORD_LENGTH}
        required
        {...visibility("confirmation")}
      />
      <div className="min-h-10 text-sm">
        {feedback && (
          <p
            role={feedback.kind === "error" ? "alert" : "status"}
            className={feedback.kind === "error" ? "m-0 text-destructive" : "lx-muted m-0"}
          >
            {feedback.text}
          </p>
        )}
      </div>
      {needsSignIn ? (
        <button
          type="button"
          className="btn btn-primary min-w-44"
          disabled={pending !== null}
          onClick={() => void signInAgain()}
        >
          {pending === "sign-in" ? "Opening sign-in…" : "Sign in again"}
        </button>
      ) : (
        <button type="submit" className="btn btn-primary min-w-44" disabled={pending !== null}>
          {pending === "save" ? "Saving password…" : "Save password"}
        </button>
      )}
    </form>
  );
}
