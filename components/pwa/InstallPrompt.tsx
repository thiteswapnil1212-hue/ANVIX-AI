"use client";

import { useEffect, useState } from "react";
import { Download, MoreVertical, Share, X } from "lucide-react";
import { Button } from "@/components/ui/button";

/**
 * "Install ANVIX" button, shown only when the browser offers installation.
 *
 * The `beforeinstallprompt` event fires only on installable browsers that
 * have not installed the app yet (Chrome/Edge on desktop + Android; iOS
 * Safari never fires it — on iOS the user installs via Share → Add to
 * Home Screen, which this component says in its hint). When the event
 * never fires, the button simply never appears — no fake install button.
 *
 * `quiet` is for surfaces like the home page: when the browser is not
 * offering installation (yet), render nothing instead of the hint
 * paragraph, so the page stays clean until the button can actually
 * appear.
 */
interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
}

export default function InstallPrompt({ quiet = false }: { quiet?: boolean }) {
  const [deferredPrompt, setDeferredPrompt] =
    useState<BeforeInstallPromptEvent | null>(null);
  const [installed, setInstalled] = useState(
    () =>
      typeof window !== "undefined" &&
      window.matchMedia("(display-mode: standalone)").matches
  );
  const [installing, setInstalling] = useState(false);

  useEffect(() => {
    if (installed) return;
    const onBeforeInstallPrompt = (event: Event) => {
      event.preventDefault();
      setDeferredPrompt(event as BeforeInstallPromptEvent);
    };
    const onAppInstalled = () => {
      setInstalled(true);
      setDeferredPrompt(null);
    };

    window.addEventListener("beforeinstallprompt", onBeforeInstallPrompt);
    window.addEventListener("appinstalled", onAppInstalled);
    return () => {
      window.removeEventListener("beforeinstallprompt", onBeforeInstallPrompt);
      window.removeEventListener("appinstalled", onAppInstalled);
    };
  }, [installed]);

  if (installed) {
    if (quiet) return null;
    return (
      <p className="text-xs leading-5 text-zinc-400">
        ANVIX is installed on this device.
      </p>
    );
  }

  if (!deferredPrompt) {
    if (quiet) return null;
    return (
      <p className="text-xs leading-5 text-zinc-400">
        Your browser will offer installation when ANVIX is installable here.
        On iPhone/iPad, use Share → Add to Home Screen instead.
      </p>
    );
  }

  const install = async () => {
    setInstalling(true);
    try {
      await deferredPrompt.prompt();
      await deferredPrompt.userChoice;
    } finally {
      setDeferredPrompt(null);
      setInstalling(false);
    }
  };

  return (
    <div className="flex flex-wrap items-center gap-3">
      <Button
        type="button"
        onClick={() => void install()}
        disabled={installing}
       
      >
        <Download className="h-4 w-4" />
        {installing ? "Installing…" : "Install ANVIX"}
      </Button>
      <p className="text-xs leading-5 text-zinc-400">
        Adds ANVIX to your home screen for full-screen, app-like use.
      </p>
    </div>
  );
}

/**
 * Install-intent banner for arrivals from the portfolio apps store
 * (?install=1). Mounted in the root layout. ALWAYS shows on
 * ?install=1 (dismissible): real Install button when the browser
 * offers the prompt, visual Chrome-menu / iOS Share steps when it
 * has not fired yet — so Install never just looks like "open".
 */
export function InstallIntentBanner() {
  const [intent, setIntent] = useState(false);
  const [isIos, setIsIos] = useState(false);
  const [dismissed, setDismissed] = useState(false);
  const [installed, setInstalled] = useState(false);
  const [deferred, setDeferred] =
    useState<BeforeInstallPromptEvent | null>(null);

  useEffect(() => {
    if (typeof window === "undefined") return;
    if (new URLSearchParams(window.location.search).get("install") !== "1")
      return;
    if (
      window.matchMedia("(display-mode: standalone)").matches ||
      (window.navigator as Navigator & { standalone?: boolean }).standalone
    ) {
      setInstalled(true);
      return;
    }
    setIntent(true);
    setIsIos(/iphone|ipad|ipod/i.test(window.navigator.userAgent));
    const onPrompt = (e: Event) => {
      e.preventDefault();
      setDeferred(e as BeforeInstallPromptEvent);
    };
    const onInstalled = () => {
      setDeferred(null);
      setInstalled(true);
    };
    window.addEventListener("beforeinstallprompt", onPrompt);
    window.addEventListener("appinstalled", onInstalled);
    return () => {
      window.removeEventListener("beforeinstallprompt", onPrompt);
      window.removeEventListener("appinstalled", onInstalled);
    };
  }, []);

  if (!intent || dismissed || installed) return null;

  return (
    <div
      role="region"
      aria-label="Install ANVIX"
      className="fixed inset-x-0 bottom-0 z-50 border-t border-white/10 bg-[#09090B]/95 px-4 pb-[calc(0.75rem+env(safe-area-inset-bottom,0px))] pt-3 backdrop-blur"
    >
      <div className="mx-auto flex max-w-md items-start gap-3">
        <div className="min-w-0 flex-1">
          <p className="text-sm font-semibold text-white">Install ANVIX</p>
          {deferred ? (
            <p className="mt-0.5 text-xs leading-snug text-zinc-400">
              Free app, straight to your home screen. Tap Install, then
              confirm in the popup.
            </p>
          ) : isIos ? (
            <p className="mt-0.5 flex items-start gap-1.5 text-xs leading-snug text-zinc-400">
              <Share size={14} aria-hidden className="mt-0.5 shrink-0 text-gold" />
              Tap Share at the bottom of Safari, then
              &ldquo;Add to Home Screen&rdquo;.
            </p>
          ) : (
            <p className="mt-0.5 flex items-start gap-1.5 text-xs leading-snug text-zinc-400">
              <MoreVertical size={14} aria-hidden className="mt-0.5 shrink-0 text-gold" />
              Tap the Chrome menu (top-right), then
              &ldquo;Install app&rdquo; / &ldquo;Add to Home screen&rdquo;.
            </p>
          )}
        </div>
        {deferred && (
          <button
            type="button"
            onClick={() => {
              const evt = deferred;
              void (async () => {
                try {
                  await evt.prompt();
                  const choice = await evt.userChoice;
                  if (choice.outcome === "accepted") setInstalled(true);
                } catch {
                  // Steps above still guide install.
                }
              })();
            }}
            className="inline-flex min-h-[48px] shrink-0 items-center gap-2 rounded-full bg-gold px-6 text-sm font-semibold text-black active:scale-[.98]"
          >
            <Download size={18} aria-hidden /> Install
          </button>
        )}
        <button
          type="button"
          aria-label="Dismiss install banner"
          onClick={() => setDismissed(true)}
          className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-zinc-400"
        >
          <X size={18} aria-hidden />
        </button>
      </div>
    </div>
  );
}
