import type { Metadata } from "next";
import AppShell from "@/components/layout/AppShell";

export const metadata: Metadata = {
  title: "Privacy Policy",
  description: "How ANVIX AI handles your data.",
};

const sections: { heading: string; body: string[] }[] = [
  {
    heading: "1. The short version",
    body: [
      "ANVIX AI requires an account to use the app. When you sign up, your account (email, display name, sign-in provider, and sign-up date) is stored in our database (Supabase), and the chats and projects you create are synced there so they are available on your devices. We do not sell data, and we do not use advertising or analytics trackers. Your prompts are processed by an AI provider to generate the response you asked for.",
    ],
  },
  {
    heading: "2. Data stored with your account",
    body: [
      "Your chats, generated projects, and workspace settings are stored in our database (Supabase) under your account, so they are available on your devices. Your work itself lives in your account, not in your browser — the browser only caches static files so pages load faster (see §5). Anyone with access to a device where you are signed in can see your chats, so sign out on shared machines.",
    ],
  },
  {
    heading: "3. Prompts sent to AI providers",
    body: [
      "When you send a chat message or ask ANVIX to generate or build something, your prompt is sent through ANVIX's server API routes to an AI provider, which generates the response. Most requests go to Google's Gemini API. In Deep mode, your prompt can also go to Groq (GPT-OSS 120B) when Groq is configured, and the compare panel can send prompts to OpenRouter using your own OpenRouter key. Do not include passwords, API keys, personal data, or confidential code in prompts. Each provider's handling of API data is governed by its own terms and privacy policies.",
    ],
  },
  {
    heading: "4. Hosting and server logs",
    body: [
      "ANVIX is hosted on Vercel. Like any web host, Vercel processes standard request information (such as IP address, browser type, and timestamps) in server logs to operate and secure the service. Requests are associated with the account that made them.",
    ],
  },
  {
    heading: "5. Cookies",
    body: [
      "ANVIX does not set advertising or cross-site tracking cookies. The service worker used for the installable app caches static files on your device so pages load faster; you can clear it at any time through your browser's site-data controls.",
    ],
  },
  {
    heading: "6. Your controls",
    body: [
      "You can delete individual chats and projects inside the app, export a project as a ZIP from the workspace, and erase everything ANVIX stores for your account by deleting your chats and projects from the dashboard. Signing out does not delete your synced projects; delete them from the dashboard first if you want them removed from our database.",
    ],
  },
  {
    heading: "7. Changes to this policy",
    body: [
      "Accounts and cloud sync are required to use ANVIX. If ANVIX introduces analytics or payments, this policy will be updated before or alongside those features, and the changes will be posted on this page.",
    ],
  },
  {
    heading: "8. Contact",
    body: [
      "Privacy questions can be raised through the project's GitHub repository: github.com/thiteswapnil1212-hue/ANVIX-AI.",
    ],
  },
];

export default function PrivacyPage() {
  return (
    <AppShell>
      <div className="mx-auto w-full max-w-3xl px-5 py-14 sm:py-20">
        <p className="text-xs font-semibold uppercase tracking-[0.2em] text-gold">
          Legal
        </p>
        <h1 className="mt-3 text-3xl font-semibold tracking-tight text-white sm:text-4xl">
          Privacy Policy
        </h1>
        <p className="mt-3 text-sm text-zinc-400">
          Last updated: 30 November 2026
        </p>

        <div className="mt-10 space-y-9">
          {sections.map((section) => (
            <section key={section.heading}>
              <h2 className="text-lg font-semibold tracking-tight text-white">
                {section.heading}
              </h2>
              {section.body.map((paragraph) => (
                <p
                  key={paragraph.slice(0, 32)}
                  className="mt-2.5 text-sm leading-7 text-zinc-400"
                >
                  {paragraph}
                </p>
              ))}
            </section>
          ))}
        </div>
      </div>
    </AppShell>
  );
}
