import Link from "next/link";
import { ArrowRight, Sparkles } from "lucide-react";

export default function Hero() {
  return (
    <section
      aria-labelledby="hero-title"
      className="
        relative
        min-h-[calc(100vh-64px)]
        overflow-hidden
        bg-[#09090B]
        px-5
        py-16
        sm:px-6
        sm:py-20
        lg:py-24
      "
    >
      {/* ================= BACKGROUND VIDEO (removed) ================= */}
      {/* The hero video played at 12% opacity under an 80% dark overlay —
          effectively invisible — while costing a full ~12 MB download and
          1080p decode on every landing-page visit. The gold glows and
          dark overlay below reproduce the same visible look. */}

      {/* Dark overlay */}

      <div
        aria-hidden="true"
        className="
          pointer-events-none
          absolute
          inset-0
          bg-[#09090B]/80
        "
      />

      {/* ================= GOLD GLOWS ================= */}

      <div
        aria-hidden="true"
        className="
          pointer-events-none
          absolute
          left-1/2
          top-[-220px]
          h-[520px]
          w-[520px]
          -translate-x-1/2
          rounded-full
          bg-primary/[0.09]
          blur-[150px]
        "
      />

      <div
        aria-hidden="true"
        className="
          pointer-events-none
          absolute
          bottom-[-220px]
          left-[8%]
          h-[380px]
          w-[380px]
          rounded-full
          bg-primary/[0.045]
          blur-[60px]
        "
      />

      <div
        aria-hidden="true"
        className="
          pointer-events-none
          absolute
          right-[-150px]
          top-[35%]
          h-[320px]
          w-[320px]
          rounded-full
          bg-primary/[0.035]
          blur-[60px]
        "
      />

      {/* ================= MAIN CONTENT ================= */}

      <div className="relative z-10 mx-auto max-w-6xl">

        {/* ================= BADGE ================= */}

        <div className="flex justify-center">
          <div
            className="
              inline-flex
              items-center
              gap-2
              rounded-full
              border
              border-primary/20
              bg-[#111113]/80
              px-4
              py-2
              text-xs
              font-medium
              text-zinc-300
              shadow-[0_0_30px_rgba(212,175,55,0.04)]
              transition-all
              duration-300
              hover:border-primary/40
              hover:bg-[#18181B]
            "
          >
            <span
              aria-hidden="true"
              className="
                relative
                flex
                h-1.5
                w-1.5
              "
            >
              <span
                className="
                  absolute
                  inline-flex
                  h-full
                  w-full
                  animate-ping
                  rounded-full
                  bg-primary
                  opacity-60
                "
              />

              <span
                className="
                  relative
                  inline-flex
                  h-1.5
                  w-1.5
                  rounded-full
                  bg-primary
                "
              />
            </span>

            AI Software Platform
          </div>
        </div>

        {/* ================= HERO TEXT ================= */}

        <div className="mx-auto mt-8 max-w-4xl text-center sm:mt-10">

          <h1
            id="hero-title"
            className="
              text-5xl
              font-semibold
              leading-tight
              tracking-[-0.035em]
              text-white
              sm:text-6xl
              lg:text-7xl
            "
          >
            Turn ideas into
            <br />

            {/* Q3 (gold highlight misalignment): this line was a gold
                gradient clipped to the text (bg-gradient-to-r +
                bg-clip-text). Live QA saw the gold block land offset
                from its glyphs after scrolling back up (cleared on
                reload) — a browser paint artifact: the gradient is a
                background layer whose position the browser owns, and
                there is no code-level position to correct (no
                scroll-linked effect exists in this component). A
                headless Chrome 159 repro (real wheel scrolling, pixel
                diff before/after) shows the text pixel-identical, so
                the artifact is GPU-compositor-only and cannot be
                verified fixed while the gradient stays. Per the fix
                plan's fallback the gradient is dropped: solid theme
                gold text cannot misalign with itself, and the look
                (gold second line) is unchanged. */}
            <span className="text-primary">working software.</span>
          </h1>

          <p
            className="
              mx-auto
              mt-6
              max-w-2xl
              text-base
              leading-7
              text-zinc-300
              sm:mt-7
              sm:text-lg
              sm:leading-8
            "
          >
            Build, explore, and ship software with an intelligent AI
            engineering workspace designed to turn your ideas into reality.
          </p>
        </div>

        {/* ================= CTA ================= */}

        <div
          className="
            mt-9
            flex
            flex-col
            items-center
            justify-center
            gap-3
            sm:mt-10
            sm:flex-row
          "
        >
          {/* PRIMARY CTA */}

          <Link
            href="/generate"
            className="
              group
              inline-flex
              w-full
              items-center
              justify-center
              gap-2
              rounded-xl
              bg-primary
              px-6
              py-3.5
              text-sm
              font-semibold
              text-[#09090B]
              shadow-[0_8px_30px_rgba(212,175,55,0.08)]
              transition-all
              duration-200
              hover:scale-[1.02]
              hover:bg-gold-hover
              hover:shadow-[0_12px_40px_rgba(212,175,55,0.18)]
              focus:outline-none
              focus:ring-2
              focus:ring-primary
              focus:ring-offset-2
              focus:ring-offset-[#09090B]
              sm:w-auto
            "
          >
            Start building

            <ArrowRight
              aria-hidden="true"
              className="
                h-4
                w-4
                transition-transform
                duration-200
                group-hover:translate-x-1
              "
            />
          </Link>

          {/* SECONDARY CTA */}

          <Link
            href="/chat"
            className="
              group
              inline-flex
              w-full
              items-center
              justify-center
              gap-2
              rounded-xl
              border
              border-zinc-800
              bg-[#111113]/90
              px-6
              py-3.5
              text-sm
              font-medium
              text-zinc-200
              transition-all
              duration-200
              hover:scale-[1.02]
              hover:border-zinc-700
              hover:bg-[#18181B]
              hover:text-white
              focus:outline-none
              focus:ring-2
              focus:ring-zinc-600
              focus:ring-offset-2
              focus:ring-offset-[#09090B]
              sm:w-auto
            "
          >
            <Sparkles
              aria-hidden="true"
              className="
                h-4
                w-4
                text-primary
                transition-transform
                duration-300
                group-hover:rotate-12
              "
            />

            Talk to ANVIX
          </Link>
        </div>

        {/* ================= BOTTOM STATEMENT ================= */}

        <div
          className="
            mx-auto
            mt-9
            flex
            max-w-3xl
            flex-col
            items-center
            justify-center
            gap-3
            text-center
            sm:flex-row
            sm:gap-8
          "
        >
          <Feature text="Generate software" />

          <Divider />

          <Feature text="Build with AI" />

          <Divider />

          <Feature text="Ship faster" />
        </div>
      </div>
    </section>
  );
}

/* ================= FEATURE ================= */

function Feature({ text }: { text: string }) {
  return (
    <div className="flex items-center gap-2 text-xs text-zinc-400">
      <span
        aria-hidden="true"
        className="
          h-1.5
          w-1.5
          rounded-full
          bg-primary
          shadow-[0_0_8px_rgba(212,175,55,0.4)]
        "
      />

      {text}
    </div>
  );
}

/* ================= DIVIDER ================= */

function Divider() {
  return (
    <div
      aria-hidden="true"
      className="hidden h-3 w-px bg-zinc-800 sm:block"
    />
  );
}
