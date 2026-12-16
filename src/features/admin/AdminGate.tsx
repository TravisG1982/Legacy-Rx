import { useRouter, useRouterState } from "@tanstack/react-router";
import { useState } from "react";
import { Input } from "@/components/ui/input";
import { supabase } from "@/integrations/supabase/client";
import { AdminAccessFrame } from "./AdminAccessFrame";
import { isAdminSectionPath } from "./admin-navigation";
import type { AdminStatus } from "./admin-policy";

export function AdminGate({
  status,
  signingOut,
  signOutError,
  onSignOut,
}: {
  status: Exclude<AdminStatus, { state: "ready" }>;
  signingOut: boolean;
  signOutError: string | null;
  onSignOut: () => void;
}) {
  const router = useRouter();
  const pathname = useRouterState({ select: (state) => state.location.pathname });
  const authReturn = isAdminSectionPath(pathname) ? pathname : "/admin";
  const [enrollment, setEnrollment] = useState<{ factorId: string; qrCode: string }>();
  const [code, setCode] = useState("");
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const controlsDisabled = busy || signingOut;

  async function enroll() {
    setBusy(true);
    setMessage(null);
    try {
      // A reload can lose the one-time QR while leaving an unverified factor.
      // Remove incomplete setup attempts before creating a fresh factor.
      const { data: factors, error: factorsError } = await supabase.auth.mfa.listFactors();
      if (factorsError) throw factorsError;
      if (factors.totp.length > 0) {
        await router.invalidate();
        return;
      }
      for (const factor of factors.all.filter(
        (item) => item.factor_type === "totp" && item.status === "unverified",
      )) {
        const { error: removeError } = await supabase.auth.mfa.unenroll({ factorId: factor.id });
        if (removeError) throw removeError;
      }
      const { data, error } = await supabase.auth.mfa.enroll({
        factorType: "totp",
        friendlyName: "LegacyRX Admin",
      });
      if (error?.code === "mfa_factor_name_conflict") {
        const { data: currentFactors, error: listError } = await supabase.auth.mfa.listFactors();
        if (listError) throw listError;
        if (currentFactors.totp.length > 0) {
          await router.invalidate();
        } else {
          setMessage(
            "Authenticator setup has already started. Close any other setup tab and try again.",
          );
        }
        return;
      }
      if (error) throw error;
      setEnrollment({ factorId: data.id, qrCode: data.totp.qr_code });
    } catch {
      setMessage("Could not set up your authenticator. Please try again.");
    } finally {
      setBusy(false);
    }
  }

  async function verify() {
    setBusy(true);
    setMessage(null);
    try {
      let factorId = enrollment?.factorId;
      if (!factorId) {
        const { data, error } = await supabase.auth.mfa.listFactors();
        if (error) throw error;
        factorId = data.totp[0]?.id;
      }
      if (!factorId) {
        await router.invalidate();
        return;
      }
      const { error } = await supabase.auth.mfa.challengeAndVerify({ factorId, code });
      if (error?.code === "mfa_verification_failed") {
        setMessage("That code didn't match. Enter the current code from your authenticator app.");
        return;
      }
      if (error) throw error;
      await router.invalidate();
    } catch {
      setMessage("Could not verify the code. Please try again.");
    } finally {
      setBusy(false);
    }
  }

  const signOutFeedback = signOutError && (
    <p className="m-0 text-sm text-destructive" role="alert">
      {signOutError}
    </p>
  );
  const signOutLabel = signingOut ? "Signing out…" : "Sign out";

  if (status.state === "signed_out")
    return (
      <AdminAccessFrame
        title="Admin sign in"
        description="Sign in with your individual LegacyRX account to continue."
      >
        <a className="btn btn-primary" href={`/auth?next=${encodeURIComponent(authReturn)}`}>
          Sign in
        </a>
      </AdminAccessFrame>
    );
  if (status.state === "forbidden")
    return (
      <AdminAccessFrame title="Access unavailable" description="This account has no admin role.">
        {signOutFeedback}
        <button type="button" className="btn btn-ghost" disabled={signingOut} onClick={onSignOut}>
          {signOutLabel}
        </button>
      </AdminAccessFrame>
    );
  const needsSetup = !status.hasVerifiedAuthenticator && !enrollment;
  const feedback = message && (
    <p className="m-0 text-sm text-destructive" role="alert">
      {message}
    </p>
  );
  return (
    <AdminAccessFrame
      title={needsSetup ? "Set up your authenticator" : "Authenticator required"}
      description={
        needsSetup
          ? "Add LegacyRX Admin to your authenticator app to secure your admin sign-in."
          : enrollment
            ? "Scan the QR code with your authenticator app, then enter the code it generates."
            : "Enter the six-digit code from your existing authenticator app."
      }
    >
      {enrollment && (
        <img
          className="mx-auto size-44 rounded-lg border border-line bg-white p-2"
          src={enrollment.qrCode}
          alt="Authenticator setup QR code"
        />
      )}
      {needsSetup ? (
        <div className="grid gap-4">
          {feedback}
          <button
            type="button"
            className="btn btn-primary"
            disabled={controlsDisabled}
            onClick={() => void enroll()}
          >
            {busy ? "Preparing setup…" : "Set up authenticator"}
          </button>
        </div>
      ) : (
        <form
          className="grid gap-4"
          onSubmit={(event) => {
            event.preventDefault();
            if (!controlsDisabled && code.length === 6) void verify();
          }}
        >
          <div className="grid gap-2">
            <label htmlFor="admin-authenticator-code" className="text-sm font-semibold">
              Authenticator code
            </label>
            <Input
              id="admin-authenticator-code"
              type="text"
              className="h-12 bg-white font-mono tracking-widest md:text-base"
              placeholder="000000"
              value={code}
              onChange={(event) => setCode(event.target.value.replace(/\D/g, "").slice(0, 6))}
              inputMode="numeric"
              autoComplete="one-time-code"
              spellCheck={false}
              required
              readOnly={controlsDisabled}
            />
          </div>
          {feedback}
          <button
            type="submit"
            className="btn btn-primary"
            disabled={controlsDisabled || code.length !== 6}
          >
            Verify code
          </button>
        </form>
      )}
      <div className="flex flex-wrap items-center justify-end gap-x-4 border-t border-line pt-2">
        {status.hasVerifiedAuthenticator && !enrollment && (
          <p className="lx-muted m-0 mr-auto text-sm">
            If you can’t access your authenticator, contact your LegacyRX administrator.
          </p>
        )}
        <button
          type="button"
          className="lx-muted min-h-11 text-sm underline"
          disabled={controlsDisabled}
          onClick={onSignOut}
        >
          {signOutLabel}
        </button>
      </div>
      {signOutFeedback}
    </AdminAccessFrame>
  );
}
