import Link from "next/link";
import { ArrowRight, ArrowUpRight } from "lucide-react";

// H-21/H-22 (UI/UX audit): the old hero was the stock SaaS scaffold —
// badge pill with a fake-live ping dot, centred huge headline, two
// CTAs, a 3-item feature strip — and every word was software-
// engineering framing ("Turn ideas into working software", "ship
// software") on a product for people of all ages and professions.
// The hero is now left-aligned and organised around what anyone can
// actually do here (ask / create / organise), with example asks a
// visitor can recognise as their own. No fake screenshot, mockup, or
// staged conversation: the examples are labelled as examples and
// link into the real chat.
const exampleAsks = [
  "Explain this topic to me like I'm new to it",
  "Help me plan a birthday party on a small budget",
  "Write a polite message I can send today",
  "Make a simple page for my small shop",
  "Turn my notes into a clear summary",
];

export default function Hero() {
  return (
    <section
      aria-labelledby="hero-title"
      className="relative overflow-hidden px-5 py-16 sm:px-6 sm:py-20 lg:py-24"
    >
      {/* Gold glow — kept from the previous hero; the old background
          video was removed earlier (invisible under its overlay, yet
          costing a ~12 MB download on every visit). */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute left-[-180px] top-[-220px] h-[520px] w-[520px] rounded-full bg-gold/10 blur-[150px]"
      />
      <div
        aria-hidden="true"
        className="pointer-events-none absolute bottom-[-240px] right-[-120px] h-[380px] w-[380px] rounded-full bg-gold/10 blur-[120px]"
      />

      <div className="relative z-10 mx-auto grid max-w-6xl gap-12 lg:grid-cols-[1.15fr_0.85fr] lg:items-center lg:gap-16">
        <div>
          <p className="text-xs font-semibold uppercase tracking-[0.2em] text-gold">
            ANVIX — your AI helper
          </p>

          <h1
            id="hero-title"
            className="mt-5 text-5xl font-semibold leading-tight tracking-[-0.035em] text-white sm:text-6xl lg:text-7xl"
          >
            Ask anything.
            <br />
            {/* Solid theme gold, never a background-clipped gradient:
                that paint layer landed offset from its glyphs after
                scrolling (Q3 live QA); solid text cannot misalign
                with itself. */}
            <span className="text-primary">Make something real.</span>
          </h1>

          <p className="mt-6 max-w-xl text-base leading-7 text-zinc-300 sm:text-lg sm:leading-8">
            ANVIX is for everyone — whatever your age or work. Ask
            questions, learn something new, plan your day, write a
            message, create an image, or build a small app or page of
            your own. Just say what you need, in your own words.
          </p>

          <div className="mt-9 flex flex-col gap-3 sm:flex-row">
            <Link
              href="/chat"
              className="group inline-flex items-center justify-center gap-2 rounded-input bg-gold px-6 py-3.5 text-sm font-semibold text-black shadow-card transition-colors duration-200 hover:bg-gold-hover focus:outline-none focus:ring-2 focus:ring-gold focus:ring-offset-2 focus:ring-offset-background"
            >
              Start a conversation
              <ArrowRight
                aria-hidden="true"
                className="h-4 w-4 transition-transform duration-200 group-hover:translate-x-1"
                strokeWidth={1.8}
              />
            </Link>

            <Link
              href="/generate"
              className="inline-flex items-center justify-center gap-2 rounded-input border border-line bg-fill-soft px-6 py-3.5 text-sm font-medium text-zinc-200 transition-colors duration-200 hover:border-line-strong hover:bg-fill hover:text-white focus:outline-none focus:ring-2 focus:ring-line-strong focus:ring-offset-2 focus:ring-offset-background"
            >
              Create something
            </Link>
          </div>

          <p className="mt-6 text-sm text-zinc-400">
            Free during early access — no payment needed to start.
          </p>
        </div>

        {/* Example asks: plain text rows into the real chat, not a
            staged conversation or product mockup. */}
        <div className="rounded-card border border-line bg-surface/80 p-5 shadow-card sm:p-6">
          <h2 className="text-sm font-semibold text-zinc-100">
            Things you could ask today
          </h2>
          <p className="mt-1 text-sm leading-6 text-zinc-400">
            Pick one to open the chat, or bring your own question.
          </p>

          <ul className="mt-4 divide-y divide-line-soft">
            {exampleAsks.map((ask) => (
              <li key={ask}>
                <Link
                  href="/chat"
                  className="group flex items-center justify-between gap-3 py-3 text-sm text-zinc-300 transition-colors hover:text-white focus:outline-none focus-visible:ring-2 focus-visible:ring-gold"
                >
                  <span>“{ask}”</span>
                  <ArrowUpRight
                    aria-hidden="true"
                    className="h-4 w-4 shrink-0 text-gold/70 transition-transform duration-200 group-hover:-translate-y-0.5 group-hover:translate-x-0.5"
                    strokeWidth={1.8}
                  />
                </Link>
              </li>
            ))}
          </ul>
        </div>
      </div>
    </section>
  );
}
