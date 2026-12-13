"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import AppShell from "@/components/layout/AppShell";
import PanelCard from "@/components/common/PanelCard";
import { Button } from "@/components/ui/button";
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
    "Everything ANVIX can do today — chat, create, and organise — free while we are in early access.",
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
  button: "Start using ANVIX",
  usage: "No payment, no card, no checkout",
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
    <AppShell description="One simple plan: free for everyone during early access.">
      <div className="mx-auto w-full max-w-7xl space-y-8 pb-10">
        {/* =========================================================
            HERO
        ========================================================= */}

        <section
          className="
            relative
            overflow-hidden
            rounded-card
            border
            border-line
            bg-surface
            px-6
            py-12
            text-center
            shadow-modal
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
              bg-primary/10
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
              bg-primary/10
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
                bg-primary/10
                px-3.5
                py-1.5
                shadow-card
              "
            >
              <Sparkles
                className="h-4 w-4 text-primary"
                strokeWidth={1.8}
              />

              <span
                className="
                  text-xs
                  font-semibold
                  uppercase
                  tracking-[0.18em]
                  text-primary
                "
              >
                One simple plan
              </span>
            </div>

            {/* H-05: the page's single, visible H1. */}

            <h1
              className="
                mt-6
                text-4xl
                font-semibold
                tracking-[-0.03em]
                text-white
                sm:text-6xl
              "
            >
              Free for everyone,
              <br />

              <span className="text-primary">
                for now.
              </span>
            </h1>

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
              There is only one plan during early access, and it
              costs nothing. Ask questions, create things, and keep
              your work organised — everything is included.
            </p>

            {/* Trust */}

            <div className="mt-7 flex flex-wrap justify-center gap-x-6 gap-y-3">
              <div className="flex items-center gap-2 text-xs text-zinc-400">
                <Check
                  className="h-4 w-4 text-primary"
                  strokeWidth={1.8}
                />
                No long-term commitment
              </div>

              <div className="flex items-center gap-2 text-xs text-zinc-400">
                <Check
                  className="h-4 w-4 text-primary"
                  strokeWidth={1.8}
                />
                Free during early access
              </div>

              <div className="flex items-center gap-2 text-xs text-zinc-400">
                <Check
                  className="h-4 w-4 text-primary"
                  strokeWidth={1.8}
                />
                Everything included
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

        <section className="grid gap-3 md:grid-cols-3">
          <div
            className="
              rounded-card
              border
              border-line
              bg-surface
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
                  bg-primary/10
                  text-primary
                "
              >
                <Zap className="h-4 w-4" strokeWidth={1.8} />
              </div>

              <div>
                <p className="text-xs font-medium text-zinc-300">
                  Ask, create, organise
                </p>

                <p className="mt-0.5 text-xs text-zinc-400">
                  Chat, images, small apps and more
                </p>
              </div>
            </div>
          </div>

          <div
            className="
              rounded-card
              border
              border-line
              bg-surface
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
                  bg-primary/10
                  text-primary
                "
              >
                <Users className="h-4 w-4" strokeWidth={1.8} />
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
                <p className="mt-0.5 text-xs text-zinc-400">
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
              rounded-card
              border
              border-line
              bg-surface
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
                  bg-primary/10
                  text-primary
                "
              >
                <Globe2 className="h-4 w-4" strokeWidth={1.8} />
              </div>

              <div>
                <p className="text-xs font-medium text-zinc-300">
                  Export anytime
                </p>

                <p className="mt-0.5 text-xs text-zinc-400">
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
<PanelCard as="article" className="group flex flex-col p-0 transition-all duration-300 ease-out hover:border-line-strong hover:shadow-popover sm:p-0 [&>div]:flex [&>div]:flex-1 [&>div]:flex-col">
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
                bg-primary/10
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
                  border-line-soft
                  bg-chat-canvas
                  text-zinc-400
                  transition-all
                  duration-300
                  group-hover:scale-105
                "
              >
                <Zap
                  className="h-5 w-5"
                  strokeWidth={1.8}
                />
              </div>

              {/* Eyebrow */}

              <p
                className="
                  mt-6
                  text-xs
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

                <p className="mt-2 text-xs text-zinc-400">
                  {plan.usage}
                </p>
              </div>

              {/* CTA */}

              <Button size="lg"
                type="button"
                onClick={handlePlanClick}
                className="mt-7 w-full gap-2 rounded-xl px-4 font-semibold hover:shadow-card active:scale-[0.99]"
              >
                {plan.button}

                <ArrowRight
                  className="
                    h-4
                    w-4
                    transition-transform
                    duration-200
                    group-hover/button:translate-x-0.5
                  "
                />
              </Button>

              {/* Divider */}

              <div className="my-7 h-px bg-fill-strong" />

              {/* Feature heading */}

              <div className="flex items-center justify-between">
                <p
                  className="
                    text-xs
                    font-semibold
                    uppercase
                    tracking-[0.15em]
                    text-zinc-400
                  "
                >
                  Everything included
                </p>

                <span className="text-xs text-zinc-400">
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
                        bg-fill-strong
                      "
                    >
                      <Check
                        className="h-2.5 w-2.5 text-zinc-400"
                        strokeWidth={1.8}
                      />
                    </span>

                    <span>{feature}</span>
                  </li>
                ))}
              </ul>
            </div>
          </PanelCard>
        </section>

        {/* =========================================================
            TRUST / SECURITY
        ========================================================= */}

        <section
          className="
            relative
            overflow-hidden
            rounded-card
            border
            border-line
            bg-surface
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
              bg-gold/10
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
                  border-gold/20
                  bg-gold/10
                "
              >
                <ShieldCheck
                  className="h-5 w-5 text-gold"
                  strokeWidth={1.8}
                />
              </div>

              <div>
                <p className="text-sm font-medium text-zinc-200">
                  Made for everyday use
                </p>

                <p className="mt-1 max-w-2xl text-xs leading-5 text-zinc-400">
                  Whether you are asking a question, planning your
                  week, learning something new, or making something
                  of your own, ANVIX is free while in early access.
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
            rounded-card
            border
            border-line
            bg-surface
            p-6
            sm:p-8
          "
        >
          <div className="max-w-2xl">
            <p
              className="
                text-xs
                font-semibold
                uppercase
                tracking-[0.16em]
                text-primary
              "
            >
              Questions
            </p>

            <h2 className="mt-2 text-2xl font-semibold text-white">
              Common questions
            </h2>

            <p className="mt-2 text-sm leading-6 text-zinc-400">
              A few things worth knowing about the free plan.
            </p>
          </div>

          <div className="mt-7 divide-y divide-line-soft">
            {faqs.map((faq, index) => {
              const open = openFaq === index;

              return (
                <div key={faq.question}>
                  <Button variant="ghost"
                    type="button"
                    onClick={() =>
                      setOpenFaq(open ? null : index)
                    }
                    className="h-auto w-full justify-between gap-4 whitespace-normal rounded-none px-0 py-4 text-left hover:bg-transparent"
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
                      strokeWidth={1.8}
                    />
                  </Button>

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
            rounded-card
            border
            border-primary/20
            bg-surface
            px-6
            py-10
            text-center
            shadow-modal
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
              bg-primary/10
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
                border-primary/20
                bg-primary/10
              "
            >
              <Sparkles
                className="h-5 w-5 text-primary"
                strokeWidth={1.8}
              />
            </div>

            <h2 className="mt-5 text-2xl font-semibold tracking-tight text-white">
              Start with a question.
            </h2>

            <p className="mx-auto mt-2 max-w-xl text-sm leading-6 text-zinc-400">
              Open ANVIX and ask for whatever you need today —
              an answer, a plan, or something made just for you.
            </p>

            <Button size="lg"
              type="button"
              onClick={() => router.push("/generate")}
              className="mt-6 gap-2 rounded-xl px-5 font-semibold hover:scale-[1.02] hover:shadow-card active:scale-[0.99]"
            >
              Start using ANVIX
              <ArrowRight className="h-4 w-4" strokeWidth={1.8} />
            </Button>
          </div>
        </section>
      </div>
    </AppShell>
  );
}