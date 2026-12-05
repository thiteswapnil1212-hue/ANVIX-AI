import type { Metadata } from "next";
import Image from "next/image";
import Link from "next/link";
import { ArrowLeft } from "lucide-react";

export const metadata: Metadata = {
  title: "Page Not Found | ANVIX AI",
  description:
    "This page does not exist on ANVIX AI. Head back home to keep building.",
};

// Branded 404 (Q3 Pages): /projects and every other unmatched route
// used to show the raw unbranded Next.js 404. This renders inside
// the root layout, so it inherits the dark theme and fonts — the
// gold + black styling here matches the rest of the app.
export default function NotFound() {
  return (
    <main className="relative flex min-h-screen flex-col items-center justify-center overflow-hidden bg-[#09090B] px-4 py-16 text-center text-white">
      {/* Subtle gold atmosphere, same as AppShell */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 overflow-hidden"
      >
        <div className="absolute inset-0 bg-[radial-gradient(ellipse_at_top,rgba(212,175,55,0.08),transparent_55%)]" />
      </div>

      <div className="relative">
        <Link
          href="/"
          aria-label="ANVIX AI home"
          className="inline-flex items-center gap-2.5"
        >
          <Image
            src="/logo.png"
            alt=""
            width={40}
            height={40}
            className="h-10 w-10 object-contain"
          />
          <span className="text-[17px] font-semibold tracking-tight text-white">
            ANVIX <span className="text-[#D4AF37]">AI</span>
          </span>
        </Link>

        <p className="mt-10 text-sm font-semibold uppercase tracking-[0.22em] text-[#D4AF37]">
          404
        </p>

        <h1 className="mx-auto mt-4 max-w-md text-4xl font-semibold tracking-[-0.03em] text-white sm:text-5xl">
          This page{" "}
          <span className="bg-gradient-to-r from-[#D4AF37] via-[#E4C766] to-[#D4AF37] bg-clip-text text-transparent">
            doesn&apos;t exist.
          </span>
        </h1>

        <p className="mx-auto mt-5 max-w-md text-sm leading-7 text-zinc-500 sm:text-base">
          The link you followed may be broken, or the page may have
          moved. Head back home to keep building.
        </p>

        <Link
          href="/"
          className="mt-8 inline-flex items-center gap-2 rounded-xl bg-[#D4AF37] px-5 py-3 text-sm font-semibold text-black transition hover:bg-[#E2C259]"
        >
          <ArrowLeft className="h-4 w-4" aria-hidden="true" />
          Back to home
        </Link>
      </div>
    </main>
  );
}
