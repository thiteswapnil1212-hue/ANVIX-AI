"use client";

import Image from "next/image";
import Link from "next/link";
import { useEffect, useState } from "react";
import InstallPrompt from "@/components/pwa/InstallPrompt";

/**
 * Landing footer (Q1 P1) + install strip.
 *
 * The landing had no <footer> anywhere: /terms and /privacy were
 * reachable only from the auth Sign Up form. The footer links them
 * here, plus GitHub — which points at the project's GitHub
 * repository, the contact destination named in app/terms and
 * app/privacy ("Questions ... can be raised through the project's
 * GitHub repository: github.com/thiteswapnil1212-hue/ANVIX-AI").
 * There is no contact email or /contact page in the codebase, so
 * none is invented here. The link is labelled "GitHub", not
 * "Contact" (audit A5 item 23): "Contact" promised a contact page
 * or email that does not exist.
 *
 * Install strip: <InstallPrompt quiet /> renders nothing until the
 * browser offers installation, so the old page-level <section>
 * wrapper left an empty padded void at the bottom of the page. The
 * wrapper now lives here and renders only when the install prompt
 * can actually show. InstallPrompt exposes no state of its own, so
 * this component listens for the same `beforeinstallprompt` signal
 * InstallPrompt itself listens for — and hides the strip again once
 * the app is installed. This listener must call preventDefault():
 * it fires before InstallPrompt mounts (InstallPrompt only renders
 * once canInstall is true), so without it the browser would show
 * its own install UI. InstallPrompt's own behaviour is untouched,
 * including its non-quiet use on /settings.
 */
export default function Footer() {
  const [canInstall, setCanInstall] = useState(false);

  useEffect(() => {
    // Already installed (standalone / home-screen launch): no strip.
    if (
      typeof window !== "undefined" &&
      window.matchMedia("(display-mode: standalone)").matches
    ) {
      return;
    }
    const onBeforeInstallPrompt = (event: Event) => {
      event.preventDefault();
      setCanInstall(true);
    };
    const onAppInstalled = () => setCanInstall(false);
    window.addEventListener("beforeinstallprompt", onBeforeInstallPrompt);
    window.addEventListener("appinstalled", onAppInstalled);
    return () => {
      window.removeEventListener(
        "beforeinstallprompt",
        onBeforeInstallPrompt
      );
      window.removeEventListener("appinstalled", onAppInstalled);
    };
  }, []);

  return (
    <>
      {canInstall && (
        <section
          aria-label="Install ANVIX"
          className="mx-auto max-w-6xl px-4 pb-16 sm:px-6 lg:pb-20"
        >
          <InstallPrompt quiet />
        </section>
      )}

      <footer className="border-t border-white/[0.07] bg-[#09090B]">
        <div className="mx-auto flex w-full max-w-6xl flex-col gap-6 px-4 py-10 sm:px-6 md:flex-row md:items-center md:justify-between">
          {/* Brand — same wordmark as the Navbar */}
          <Link
            href="/"
            aria-label="ANVIX AI home"
            className="flex shrink-0 items-center gap-2.5 rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#D4AF37]/70"
          >
            <Image
              src="/logo.png"
              alt=""
              width={32}
              height={32}
              className="h-8 w-8 object-contain"
            />
            <span className="text-[15px] font-semibold tracking-tight text-white">
              ANVIX <span className="text-[#D4AF37]">AI</span>
            </span>
          </Link>

          {/* Legal + contact */}
          <nav
            aria-label="Footer"
            className="flex flex-wrap items-center gap-x-6 gap-y-2"
          >
            <Link
              href="/terms"
              className="text-sm text-zinc-400 transition hover:text-[#D4AF37]"
            >
              Terms of Service
            </Link>
            <Link
              href="/privacy"
              className="text-sm text-zinc-400 transition hover:text-[#D4AF37]"
            >
              Privacy Policy
            </Link>
            <a
              href="https://github.com/thiteswapnil1212-hue/ANVIX-AI"
              target="_blank"
              rel="noreferrer"
              className="text-sm text-zinc-400 transition hover:text-[#D4AF37]"
            >
              GitHub
            </a>
          </nav>

          <p className="text-xs text-zinc-500">
            © {new Date().getFullYear()} ANVIX AI
          </p>
        </div>
      </footer>
    </>
  );
}
