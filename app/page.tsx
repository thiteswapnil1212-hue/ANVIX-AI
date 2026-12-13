import Link from "next/link";
import { ArrowRight, FolderOpen, MessagesSquare, WandSparkles } from "lucide-react";
import Navbar from "@/components/layout/Navbar";
import Hero from "@/features/landing/Hero";
import PromptEditor from "@/components/ai/PromptEditor";
import BackgroundGlow from "@/components/background/BackgroundGlow";
import Footer from "@/components/layout/Footer";

// H-21/H-22 (UI/UX audit): the landing used to run the stock SaaS
// scaffold beat for beat (badge pill → headline → CTAs → 3-icon strip
// → "01/02/03" grid → footer) in software-engineering language. It is
// now organised around what ANVIX actually does for anyone — ask,
// create, organise — each section linking to the real place in the
// product where that happens. No fake screenshots or mockups.
const waysToUse = [
  {
    title: "Ask and learn",
    icon: MessagesSquare,
    href: "/chat",
    linkLabel: "Open the chat",
    description:
      "Ask questions in your own words and get clear answers — homework help, a tricky topic explained simply, ideas for a gift, or a second opinion before you decide. ANVIX can also look things up and help you research a topic.",
  },
  {
    title: "Create things",
    icon: WandSparkles,
    href: "/generate",
    linkLabel: "Start creating",
    description:
      "Describe what you want and ANVIX helps you make it: a letter or message, a plan for your week, an image, or even a small app or web page of your own — no technical knowledge needed.",
  },
  {
    title: "Keep it organised",
    icon: FolderOpen,
    href: "/assistants",
    linkLabel: "Meet your assistants",
    description:
      "Save your conversations, documents, and projects in one place, and use ready-made assistants for everyday tasks — so the helpful things you made are easy to find again.",
  },
];

export default function Home() {
  return (
    <main className="relative isolate min-h-screen overflow-x-clip bg-background text-white selection:bg-gold/20 selection:text-white">
      <BackgroundGlow />
      <Navbar />

      <div className="relative z-10">
        <Hero />

        {/* What ANVIX does — real capability sections, not template
            filler. */}
        <section
          aria-labelledby="ways-heading"
          className="mx-auto w-full max-w-6xl px-5 pb-20 sm:px-6 lg:pb-24"
        >
          <h2
            id="ways-heading"
            className="max-w-2xl text-2xl font-semibold tracking-[-0.035em] text-white sm:text-3xl"
          >
            One helper for everyday things
          </h2>
          <p className="mt-3 max-w-2xl text-sm leading-6 text-zinc-400 sm:text-base sm:leading-7">
            You do not need to be technical, and there is nothing to
            install or set up. Start with whichever of these sounds
            useful today.
          </p>

          <div className="mt-10 grid gap-4 lg:grid-cols-3">
            {waysToUse.map((way) => (
              <article
                key={way.title}
                className="flex flex-col rounded-card border border-line bg-surface/80 p-6 shadow-card transition-colors duration-300 hover:border-line-strong"
              >
                <span
                  aria-hidden="true"
                  className="flex h-10 w-10 items-center justify-center rounded-chip border border-gold/20 bg-gold/10 text-gold"
                >
                  <way.icon className="h-5 w-5" strokeWidth={1.8} />
                </span>

                <h3 className="mt-5 text-base font-semibold tracking-tight text-zinc-100">
                  {way.title}
                </h3>
                <p className="mt-2 flex-1 text-sm leading-6 text-zinc-400">
                  {way.description}
                </p>

                <Link
                  href={way.href}
                  className="group mt-5 inline-flex items-center gap-2 text-sm font-medium text-gold transition-colors hover:text-gold-hover focus:outline-none focus-visible:ring-2 focus-visible:ring-gold"
                >
                  {way.linkLabel}
                  <ArrowRight
                    aria-hidden="true"
                    className="h-4 w-4 transition-transform duration-200 group-hover:translate-x-1"
                    strokeWidth={1.8}
                  />
                </Link>
              </article>
            ))}
          </div>
        </section>

        {/* Try making something right here. */}
        <section
          id="ai-workspace"
          aria-labelledby="workspace-heading"
          className="mx-auto w-full max-w-6xl scroll-mt-24 px-5 pb-24 sm:px-6 lg:pb-32"
        >
          <div className="mb-8 max-w-2xl sm:mb-10">
            <h2
              id="workspace-heading"
              className="text-balance text-2xl font-semibold tracking-[-0.04em] text-white sm:text-3xl md:text-4xl"
            >
              What would you like to make?
            </h2>
            <p className="mt-4 max-w-xl text-sm leading-6 text-zinc-400 sm:text-base sm:leading-7">
              Describe it in plain words — a page for your shop, a
              tracker for your household expenses, a quiz for your
              class — and ANVIX will build a first version you can
              change.
            </p>
          </div>

          <div className="relative mx-auto max-w-5xl">
            <div
              aria-hidden="true"
              className="pointer-events-none absolute -inset-3 -z-10 rounded-card bg-gold/10 blur-2xl sm:-inset-5 sm:blur-3xl"
            />
            <div className="relative overflow-hidden rounded-card border border-line bg-surface/95 shadow-modal">
              <div
                aria-hidden="true"
                className="h-px bg-gradient-to-r from-transparent via-gold/40 to-transparent"
              />
              <div className="p-3 sm:p-5">
                <PromptEditor />
              </div>
            </div>
          </div>
        </section>

        {/* Footer — also owns the install strip: the section wrapper
            renders only when the browser can actually offer
            installation, so no empty void sits at the page bottom. */}
        <Footer />
      </div>
    </main>
  );
}
