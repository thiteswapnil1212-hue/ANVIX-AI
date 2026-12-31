"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Trash2 } from "lucide-react";
import { useAuth } from "@/components/auth/AuthProvider";
import { getAuthHeaders } from "@/lib/api/auth-headers";
import { USE_OWN_KEY_STORAGE_KEY } from "@/lib/byok/client";
import { clearStoredAssistantSelection } from "@/lib/assistants";
import { clearStoredOpenRouterKey } from "@/lib/compare-client";
import { Button } from "@/components/ui/button";
import { TextInput } from "@/components/ui/text-input";

/**
 * Account deletion danger zone (Wave 2).
 *
 * Type-to-confirm: the button stays disabled until the input is
 * exactly `DELETE` (case-sensitive — the server enforces the same
 * rule and never deletes on a bare request). One click then calls
 * DELETE /api/account with the session token. On success the
 * local BYOK toggle and compare key are cleared, the session is
 * signed out, and the user lands on /auth with a plain note.
 *
 * What goes: chats, messages, documents, Spaces, scheduled tasks,
 * assistants, memories, API keys and usage history — everything,
 * immediately, with no undo. Comments the user left on OTHER
 * people's shares survive anonymised (the author becomes blank);
 * that is stated in the copy so it is not a surprise.
 *
 * ⚠️ FLAG: this is irreversible by design and was built because it
 * was in the approved features list — it needs Swapnil's explicit
 * word before it is ever pushed or deployed, and the live check
 * runs only on a throwaway account, never a real one, never in
 * this lane.
 */

const COMPARE_KEY_STORAGE = "anvix-openrouter-key";

export default function DeleteAccountSection() {
  const router = useRouter();
  const { signOut } = useAuth();
  const [confirmation, setConfirmation] = useState("");
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState("");
  const [deleted, setDeleted] = useState(false);

  const confirmed = confirmation === "DELETE";

  const deleteAccount = async () => {
    if (!confirmed || busy) return;
    setBusy(true);
    setStatus("");
    try {
      const headers = await getAuthHeaders();
      const response = await fetch("/api/account", {
        method: "DELETE",
        headers: { ...headers, "Content-Type": "application/json" },
        body: JSON.stringify({ confirmation }),
      });
      const data = (await response.json()) as { error?: string };
      if (!response.ok) {
        setStatus(
          data.error ?? "Account deletion did not complete. Try again."
        );
        return;
      }
      // The account is gone. Local keys are useless without it —
      // clear them instead of leaving them behind, then sign out
      // and leave Settings.
      try {
        window.localStorage.removeItem(USE_OWN_KEY_STORAGE_KEY);
        window.localStorage.removeItem(COMPARE_KEY_STORAGE);
        // Audit C3: scoped per-user keys too (bound user is this
        // account until signOut below unbinds).
        clearStoredOpenRouterKey();
        clearStoredAssistantSelection();
        window.localStorage.removeItem("anvix.generatedProject");
        window.localStorage.removeItem("anvix.agentPrompt");
        window.localStorage.removeItem("anvix.landingPrompt");
        window.sessionStorage.removeItem("anvix.generatedProject");
        window.sessionStorage.removeItem("anvix.generatePrefill");
      } catch {
        // Non-fatal: the keys are inert without the account.
      }
      setDeleted(true);
      await signOut();
      router.push("/auth?deleted=1");
    } catch {
      setStatus("Account deletion did not complete. Try again.");
    } finally {
      setBusy(false);
    }
  };

  if (deleted) {
    return (
      <p className="text-sm leading-6 text-zinc-400">
        Your account was deleted. You are being signed out.
      </p>
    );
  }

  return (
    <div className="space-y-4 rounded-card border border-red-500/30 bg-red-500/[0.04] p-5">
      <div className="flex items-start gap-3">
        <Trash2 className="mt-0.5 h-5 w-5 shrink-0 text-red-300" />
        <div>
          <h3 className="text-base font-semibold text-red-200">
            Delete your account
          </h3>
          <p className="mt-1 text-sm leading-6 text-zinc-400">
            This deletes your chats, messages, documents, Spaces,
            scheduled tasks, assistants, memories, API keys and usage
            history — everything, immediately, and it cannot be
            undone. Comments you left on other people&apos;s shares
            stay, with your name removed.
          </p>
        </div>
      </div>

      <div>
        <label
          htmlFor="delete-account-confirm"
          className="block text-xs font-medium text-zinc-300"
        >
          Type <span className="font-mono font-semibold text-red-200">DELETE</span> to
          confirm
        </label>
        <TextInput
          id="delete-account-confirm"
          value={confirmation}
          onChange={(event) => setConfirmation(event.target.value)}
          placeholder="DELETE"
          autoComplete="off"
          className="mt-2 max-w-xs border-red-500/30 focus:border-red-400/60"
        />
      </div>

      <Button variant="destructive"
        type="button"
        disabled={!confirmed || busy}
        onClick={() => void deleteAccount()}
        className="bg-red-600 text-sm text-white hover:bg-red-700"
      >
        {busy ? "Deleting…" : "Delete my account"}
      </Button>

      {status && (
        <p role="alert" aria-live="assertive" className="text-xs text-red-300">
          {status}
        </p>
      )}
    </div>
  );
}
