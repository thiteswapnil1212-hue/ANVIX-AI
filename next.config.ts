import type { NextConfig } from "next";
import { withSerwist } from "@serwist/turbopack";

const securityHeaders = [
  {
    key: "Content-Security-Policy",
    value: [
      "default-src 'self'",
      // Next.js injects inline bootstrap scripts; Gemini calls are server-side.
      "script-src 'self' 'unsafe-inline'",
      "style-src 'self' 'unsafe-inline'",
      "img-src 'self' data: blob: https://image.pollinations.ai",
      "media-src 'self' blob:",
      "font-src 'self' data:",
      // Auth calls go to Supabase from the browser — allow only our
      // Supabase project origin. Gemini Live connects direct from the
      // browser (VoiceChatButton ai.live.connect, wss://) — allow only
      // the Gemini API origin, both schemes.
      "connect-src 'self' https://blhmsgqggprlujkjkyke.supabase.co https://generativelanguage.googleapis.com wss://generativelanguage.googleapis.com",
      "worker-src 'self' blob:",
      "frame-ancestors 'none'",
      "base-uri 'self'",
      "form-action 'self'",
    ].join("; "),
  },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  {
    key: "Permissions-Policy",
    value: "camera=(), microphone=(self), geolocation=()",
  },
];

const nextConfig: NextConfig = {
  experimental: {
    // Perf §3: tree-shake @base-ui/react imports (only the button
    // primitive is used). lucide-react is already on Next's built-in
    // auto-optimized list — do not list it here.
    optimizePackageImports: ["@base-ui/react"],
  },
  async headers() {
    return [
      {
        source: "/:path*",
        headers: securityHeaders,
      },
    ];
  },
};

export default withSerwist(nextConfig);
