"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import AppShell from "@/components/layout/AppShell";
import { useAuth } from "@/components/auth/AuthProvider";
import {
  ArrowRight,
  Check,
  ChevronDown,
  Globe2,
  Sparkles,
  ShieldCheck,
  Users,
  Zap,
} from "lucide-react";

const plan = {
  name: "Free during early access",
  price: "Free",
  description:
    "Everything you need to turn ideas into intelligent products.",
  eyebrow: "For everyone",
  features: [
    "AI chat",
    "AI-generated projects",
    "Core AI models",
    "Advanced AI agents",
    "Workspace agent",
    "Project export (ZIP)",
    "Account cloud sync",
  ],
  button: "Start Building",
  usage: "Perfect for getting started",
};

const faqs = [
  {
    question: "Is anything paid right now?",
    answer:
      "No. Early access is free — there is a single free plan and no checkout. Paid tiers will arrive later, and this page will be updated when they do.",
  },
  {
    question: "Does the plan change what I can use?",
    answer:
      "Not during early access. Every plan includes the same features today; there is a single free plan until paid plans arrive.",
  },
  {
    question: "Do I get all future ANVIX improvements?",
    answer:
      "ANVIX is under active development, so features may change, be added, or be removed. This page will be updated when paid plans or new limits arrive.",
  },
];

export default function PricingPage() {
  const router = useRouter();
  const { user, loading: authLoading } = useAuth();

  function handlePlanClick() {
    // Early access: everything is free for now and there is no checkout,
    // so the plan goes straight into the product.
    router.push("/generate");
  }
  const [openFaq, setOpenFaq] = useState<number | null>(null);

  return (
    <AppShell
      title="Plans & Possibilities"
      description="Choose the power that matches your ambition."
    >
      <div className="mx-auto w-full max-w-7xl space-y-8 pb-10">
        {/* =========================================================
            HERO
        ========================================================= */}

        <section
          className="
            relative
            overflow-hidden
            rounded-[32px]
            border
            border-zinc-800/80
            bg-[#0F0F11]
            px-6
            py-12
            text-center
            shadow-[0_20px_70px_rgba(0,0,0,0.25)]
            sm:px-10
            sm:py-16
          "
        >
          {/* Background glow */}

          <div
            aria-hidden="true"
            className="
              pointer-events-none
              absolute
              left-1/2
              top-[-180px]
              h-[420px]
              w-[420px]
              -translate-x-1/2
              rounded-full
              bg-primary/[0.09]
              blur-[120px]
            "
          />

          <div
            aria-hidden="true"
            className="
              pointer-events-none
              absolute
              bottom-[-180px]
              left-1/2
              h-[280px]
              w-[280px]
              -translate-x-1/2
              rounded-full
              bg-primary/[0.035]
              blur-[100px]
            "
          />

          <div className="relative mx-auto max-w-4xl">
            {/* Badge */}

            <div
              className="
                mx-auto
                inline-flex
                items-center
                gap-2
                rounded-full
                border
                border-primary/20
                bg-primary/[0.06]
                px-3.5
                py-1.5
                shadow-[0_0_30px_rgba(212,175,55,0.04)]
              "
            >
              <Sparkles
                className="h-3.5 w-3.5 text-primary"
                strokeWidth={1.8}
              />

              <span
                className="
                  text-[10px]
                  font-semibold
                  uppercase
                  tracking-[0.18em]
                  text-primary
                "
              >
                Choose your power
              </span>
            </div>

            {/* Heading — h2, not h1: AppShell already renders the
                page's single h1 ("Plans & Possibilities", sr-only). */}

            <h2
              className="
                mt-6
                text-4xl
                font-semibold
                tracking-[-0.03em]
                text-white
                sm:text-6xl
              "
            >
              Build faster.
              <br />

              <span className="text-primary">
                Think bigger.
              </span>
            </h2>

            <p
              className="
                mx-auto
                mt-5
                max-w-2xl
                text-sm
                leading-7
                text-zinc-400
                sm:text-base
              "
            >
              Start small, build without friction, and grow
              with ANVIX as new plans and features arrive.
            </p>

            {/* Trust */}

            <div className="mt-7 flex flex-wrap justify-center gap-x-6 gap-y-3">
              <div className="flex items-center gap-2 text-xs text-zinc-400">
                <Check
                  className="h-3.5 w-3.5 text-primary"
                  strokeWidth={2.2}
                />
                No long-term commitment
              </div>

              <div className="flex items-center gap-2 text-xs text-zinc-400">
                <Check
                  className="h-3.5 w-3.5 text-primary"
                  strokeWidth={2.2}
                />
                Free during early access
              </div>

              <div className="flex items-center gap-2 text-xs text-zinc-400">
                <Check
                  className="h-3.5 w-3.5 text-primary"
                  strokeWidth={2.2}
                />
                Built around your workflow
              </div>
            </div>

            <p className="mt-5 text-xs text-zinc-400">
              Early access — everything is free for now. No payment needed.
            </p>
          </div>
        </section>

        {/* =========================================================
            VALUE STRIP
        ========================================================= */}

        <section className="grid gap-3 sm:grid-cols-3">
          <div
            className="
              rounded-2xl
              border
              border-zinc-800
              bg-[#111111]
              px-4
              py-4
            "
          >
            <div className="flex items-center gap-3">
              <div
                className="
                  flex
                  h-9
                  w-9
                  items-center
                  justify-center
                  rounded-xl
                  bg-primary/[0.07]
                  text-primary
                "
              >
                <Zap className="h-4 w-4" />
              </div>

              <div>
                <p className="text-xs font-medium text-zinc-300">
                  AI-first workflow
                </p>

                <p className="mt-0.5 text-[10px] text-zinc-400">
                  From idea to execution
                </p>
              </div>
            </div>
          </div>

          <div
            className="
              rounded-2xl
              border
              border-zinc-800
              bg-[#111111]
              px-4
              py-4
            "
          >
            <div className="flex items-center gap-3">
              <div
                className="
                  flex
                  h-9
                  w-9
                  items-center
                  justify-center
                  rounded-xl
                  bg-primary/[0.07]
                  text-primary
                "
              >
                <Users className="h-4 w-4" />
              </div>

              <div>
                <p className="text-xs font-medium text-zinc-300">
                  Your work, anywhere
                </p>

                {/* F-P2-5: the old copy said "Sign in to sync projects
                    to your account" even while signed in. Signed-in
                    users get the statement of fact; signed-out
                    visitors keep the sign-in prompt. While the
                    session check is pending, the line states the
                    product capability ("Projects sync to your
                    account") rather than either personal state, so
                    first paint never claims the wrong one. */}
                <p className="mt-0.5 text-[10px] text-zinc-400">
                  {user
                    ? "Your projects sync to your account"
                    : authLoading
                      ? "Projects sync to your account"
                      : "Sign in to sync projects to your account"}
                </p>
              </div>
            </div>
          </div>

          <div
            className="
              rounded-2xl
              border
              border-zinc-800
              bg-[#111111]
              px-4
              py-4
            "
          >
            <div className="flex items-center gap-3">
              <div
                className="
                  flex
                  h-9
                  w-9
                  items-center
                  justify-center
                  rounded-xl
                  bg-primary/[0.07]
                  text-primary
                "
              >
                <Globe2 className="h-4 w-4" />
              </div>

              <div>
                <p className="text-xs font-medium text-zinc-300">
                  Export anytime
                </p>

                <p className="mt-0.5 text-[10px] text-zinc-400">
                  Download any project as a ZIP
                </p>
              </div>
            </div>
          </div>
        </section>

        {/* =========================================================
            PLAN — one honest plan during early access.
            Paid tiers do not exist yet, so there is nothing to
            compare: a single free plan until they do.
        ========================================================= */}

        <section className="mx-auto max-w-xl">
          <article
            className="
              group
              relative
              flex
              flex-col
              overflow-hidden
              rounded-[28px]
              border
              border-zinc-800
              bg-[#111113]
              transition-all
              duration-300
              ease-out
              hover:border-zinc-700
              hover:shadow-[0_18px_45px_rgba(0,0,0,0.25)]
            "
          >
            {/* =================================================
                CARD GLOW
            ================================================= */}

            <div
              aria-hidden="true"
              className="
                pointer-events-none
                absolute
                left-1/2
                top-[-100px]
                h-56
                w-56
                -translate-x-1/2
                rounded-full
                bg-primary/[0.04]
                opacity-0
                blur-[90px]
                transition-opacity
                duration-500
                group-hover:opacity-100
              "
            />

            {/* =================================================
                CARD CONTENT
            ================================================= */}

            <div className="relative z-10 flex flex-1 flex-col p-6 sm:p-7">
              {/* Icon */}

              <div
                className="
                  flex
                  h-11
                  w-11
                  items-center
                  justify-center
                  rounded-xl
                  border
                  border-zinc-800
                  bg-[#0D0D0F]
                  text-zinc-400
                  transition-all
                  duration-300
                  group-hover:scale-105
                "
              >
                <Zap
                  className="h-5 w-5"
                  strokeWidth={1.7}
                />
              </div>

              {/* Eyebrow */}

              <p
                className="
                  mt-6
                  text-[10px]
                  font-semibold
                  uppercase
                  tracking-[0.15em]
                  text-zinc-400
                "
              >
                {plan.eyebrow}
              </p>

              {/* Name */}

              <div className="mt-1.5">
                <h2 className="text-2xl font-semibold tracking-tight text-white">
                  {plan.name}
                </h2>

                <p className="mt-2 text-sm leading-6 text-zinc-400">
                  {plan.description}
                </p>
              </div>

              {/* Price */}

              <div className="mt-7">
                <div className="flex items-end gap-1.5">
                  <span className="text-4xl font-semibold tracking-tight text-white">
                    {plan.price}
                  </span>
                </div>

                <p className="mt-2 text-[10px] text-zinc-400">
                  {plan.usage}
                </p>
              </div>

              {/* CTA */}

              <button
                type="button"
                onClick={handlePlanClick}
                className="
                  mt-7
                  flex
                  w-full
                  items-center
                  justify-center
                  gap-2
                  rounded-xl
                  bg-primary
                  px-4
                  py-3.5
                  text-sm
                  font-semibold
                  text-black
                  transition-all
                  duration-200
                  hover:bg-gold-hover
                  hover:shadow-[0_10px_30px_rgba(212,175,55,0.18)]
                  active:scale-[0.99]
                "
              >
                {plan.button}

                <ArrowRight
                  className="
                    h-4
                    w-4
                    transition-transform
                    duration-200
                    group-hover:translate-x-0.5
                  "
                />
              </button>

              {/* Divider */}

              <div className="my-7 h-px bg-zinc-800/80" />

              {/* Feature heading */}

              <div className="flex items-center justify-between">
                <p
                  className="
                    text-[10px]
                    font-semibold
                    uppercase
                    tracking-[0.15em]
                    text-zinc-400
                  "
                >
                  Everything included
                </p>

                <span className="text-[10px] text-zinc-400">
                  {plan.features.length} features
                </span>
              </div>

              {/* Features */}

              <ul className="mt-4 space-y-3.5">
                {plan.features.map((feature) => (
                  <li
                    key={feature}
                    className="
                      flex
                      items-start
                      gap-3
                      text-sm
                      text-zinc-300
                    "
                  >
                    <span
                      className="
                        mt-0.5
                        flex
                        h-4
                        w-4
                        shrink-0
                        items-center
                        justify-center
                        rounded-full
                        bg-zinc-800
                      "
                    >
                      <Check
                        className="h-2.5 w-2.5 text-zinc-400"
                        strokeWidth={2.2}
                      />
                    </span>

                    <span>{feature}</span>
                  </li>
                ))}
              </ul>
            </div>
          </article>
        </section>

        {/* =========================================================
            TRUST / SECURITY
        ========================================================= */}

        <section
          className="
            relative
            overflow-hidden
            rounded-3xl
            border
            border-zinc-800
            bg-[#111113]
            px-5
            py-6
            sm:px-7
          "
        >
          <div
            aria-hidden="true"
            className="
              pointer-events-none
              absolute
              right-0
              top-0
              h-32
              w-32
              rounded-full
              bg-emerald-400/[0.025]
              blur-3xl
            "
          />

          <div className="relative flex flex-col gap-5 lg:flex-row lg:items-center lg:justify-between">
            <div className="flex items-start gap-4">
              <div
                className="
                  flex
                  h-11
                  w-11
                  shrink-0
                  items-center
                  justify-center
                  rounded-xl
                  border
                  border-emerald-500/15
                  bg-emerald-500/[0.05]
                "
              >
                <ShieldCheck
                  className="h-5 w-5 text-emerald-400"
                  strokeWidth={1.8}
                />
              </div>

              <div>
                <p className="text-sm font-medium text-zinc-200">
                  Built for real AI workflows
                </p>

                <p className="mt-1 max-w-2xl text-xs leading-5 text-zinc-400">
                  From solo experimentation to larger
                  deployments, ANVIX is designed to grow
                  with how you build.
                </p>
              </div>
            </div>
          </div>
        </section>

        {/* =========================================================
            FAQ
        ========================================================= */}

        <section
          className="
            rounded-3xl
            border
            border-zinc-800
            bg-[#111113]
            p-6
            sm:p-8
          "
        >
          <div className="max-w-2xl">
            <p
              className="
                text-[10px]
                font-semibold
                uppercase
                tracking-[0.16em]
                text-primary
              "
            >
              Questions
            </p>

            <h2 className="mt-2 text-2xl font-semibold text-white">
              Still deciding?
            </h2>

            <p className="mt-2 text-sm leading-6 text-zinc-400">
              A few things worth knowing before you start.
            </p>
          </div>

          <div className="mt-7 divide-y divide-zinc-800/80">
            {faqs.map((faq, index) => {
              const open = openFaq === index;

              return (
                <div key={faq.question}>
                  <button
                    type="button"
                    onClick={() =>
                      setOpenFaq(open ? null : index)
                    }
                    className="
                      flex
                      w-full
                      items-center
                      justify-between
                      gap-4
                      py-4
                      text-left
                    "
                  >
                    <span className="text-sm font-medium text-zinc-300">
                      {faq.question}
                    </span>

                    <ChevronDown
                      className={`
                        h-4
                        w-4
                        shrink-0
                        text-zinc-400
                        transition-transform
                        duration-200

                        ${open ? "rotate-180" : ""}
                      `}
                    />
                  </button>

                  <div
                    className={`
                      grid
                      transition-all
                      duration-200
                      ${
                        open
                          ? "grid-rows-[1fr] pb-4"
                          : "grid-rows-[0fr]"
                      }
                    `}
                  >
                    <div className="overflow-hidden">
                      <p className="max-w-2xl text-sm leading-6 text-zinc-400">
                        {faq.answer}
                      </p>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </section>

        {/* =========================================================
            FINAL CTA
        ========================================================= */}

        <section
          className="
            relative
            overflow-hidden
            rounded-[32px]
            border
            border-primary/15
            bg-[#111113]
            px-6
            py-10
            text-center
            shadow-[0_20px_70px_rgba(0,0,0,0.20)]
            sm:px-10
            sm:py-12
          "
        >
          <div
            aria-hidden="true"
            className="
              pointer-events-none
              absolute
              left-1/2
              top-1/2
              h-48
              w-48
              -translate-x-1/2
              -translate-y-1/2
              rounded-full
              bg-primary/[0.06]
              blur-[80px]
            "
          />

          <div className="relative">
            <div
              className="
                mx-auto
                flex
                h-11
                w-11
                items-center
                justify-center
                rounded-xl
                border
                border-primary/15
                bg-primary/[0.07]
              "
            >
              <Sparkles
                className="h-5 w-5 text-primary"
                strokeWidth={1.7}
              />
            </div>

            <h2 className="mt-5 text-2xl font-semibold text-white sm:text-3xl">
              Your next build starts here.
            </h2>

            <p className="mx-auto mt-2 max-w-xl text-sm leading-6 text-zinc-400">
              Open your workspace, and let ANVIX turn your
              next idea into something real.
            </p>

            <button
              type="button"
              onClick={() => router.push("/generate")}
              className="
                mt-6
                inline-flex
                items-center
                gap-2
                rounded-xl
                bg-primary
                px-5
                py-3
                text-sm
                font-semibold
                text-black

                transition-all
                duration-200

                hover:scale-[1.02]
                hover:bg-gold-hover
                hover:shadow-[0_10px_30px_rgba(212,175,55,0.16)]

                active:scale-[0.99]
              "
            >
              Start Building
              <ArrowRight className="h-4 w-4" />
            </button>
          </div>
        </section>
      </div>
    </AppShell>
  );
}