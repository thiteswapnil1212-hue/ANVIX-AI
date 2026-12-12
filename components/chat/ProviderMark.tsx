// Inline-SVG provider marks for the Model Library (and anywhere else a
// provider needs a visual identity).
//
// No logo files ship in public/ and binary assets cannot be pushed, so
// these are hand-drawn, simplified geometric marks — NOT pixel-perfect
// trademark paths. Each mark pairs with the existing provider name text,
// so the goal is visual distinction per provider, not brand fidelity.
//
// Marks:
// - Google: simplified four-colour "G" (four arcs + blue bar).
// - OpenAI: double-hexagon knot outline (monochrome, near-white).
// - Anthropic: eight-ray starburst in Anthropic coral (#D97757).
// - DeepSeek: simplified whale silhouette in DeepSeek blue (#4D6BFE).
// - xAI: bold "X" in near-white.
// - Groq: lightning bolt in Groq orange (#F55036) — Groq's mark is
//   speed (fast inference), and a bolt reads as Groq at 24px where the
//   old monogram "G" was indistinguishable from Google's "G". Deliberately
//   NOT a letter: no other provider mark is a bolt, so it cannot be
//   confused with Google's four-colour "G" or xAI's "X".
// - All: neutral 2x2 grid of squares.
// - Unknown provider: gold monogram of its first letter (safe fallback).

type ProviderMarkProps = {
  provider: string;
  className?: string;
};

function GoogleMark() {
  return (
    <>
      <path
        d="M12 3.5 A8.5 8.5 0 0 1 20.5 12"
        fill="none"
        stroke="#4285F4"
        strokeWidth="3.2"
      />
      <path
        d="M3.5 12 A8.5 8.5 0 0 1 12 3.5"
        fill="none"
        stroke="#EA4335"
        strokeWidth="3.2"
      />
      <path
        d="M3.5 12 A8.5 8.5 0 0 0 12 20.5"
        fill="none"
        stroke="#FBBC05"
        strokeWidth="3.2"
      />
      <path
        d="M12 20.5 A8.5 8.5 0 0 0 20.5 12"
        fill="none"
        stroke="#34A853"
        strokeWidth="3.2"
      />
      <path
        d="M12 12 H19.5"
        fill="none"
        stroke="#4285F4"
        strokeWidth="3.2"
      />
    </>
  );
}

function OpenAiMark() {
  return (
    <>
      <polygon
        points="21,12 16.5,19.79 7.5,19.79 3,12 7.5,4.21 16.5,4.21"
        fill="none"
        stroke="#E4E4E7"
        strokeWidth="1.6"
        strokeLinejoin="round"
      />
      <polygon
        points="12,7.5 16.1,9.87 16.1,14.13 12,16.5 7.9,14.13 7.9,9.87"
        fill="none"
        stroke="#E4E4E7"
        strokeWidth="1.4"
        strokeLinejoin="round"
      />
    </>
  );
}

function AnthropicMark() {
  return (
    <g
      stroke="#D97757"
      strokeWidth="2.2"
      strokeLinecap="round"
    >
      <line x1="12" y1="3" x2="12" y2="21" />
      <line x1="3" y1="12" x2="21" y2="12" />
      <line x1="5.6" y1="5.6" x2="18.4" y2="18.4" />
      <line x1="18.4" y1="5.6" x2="5.6" y2="18.4" />
    </g>
  );
}

function DeepSeekMark() {
  return (
    <>
      <path
        d="M3.2 12.6 C3.2 9 6.8 6.4 11.4 6.4 C15.2 6.4 17.6 8.2 18.6 10.2 L21.2 8.6 L20.3 11.6 L21.6 13.8 L18.9 12.9 C17.9 15.4 15.2 17.6 11.4 17.6 C6.8 17.6 3.2 15.6 3.2 12.6 Z"
        fill="#4D6BFE"
      />
      <circle cx="8.2" cy="11.2" r="1.1" fill="#FFFFFF" />
    </>
  );
}

function XaiMark() {
  return (
    <g
      stroke="#E4E4E7"
      strokeWidth="2.6"
      strokeLinecap="round"
    >
      <line x1="5" y1="5" x2="19" y2="19" />
      <line x1="19" y1="5" x2="5" y2="19" />
    </g>
  );
}

function GroqMark() {
  return (
    <path
      d="M13 2.5 L4.5 13.5 H10 L9 21.5 L19.5 10.5 H14 Z"
      fill="#F55036"
      strokeLinejoin="round"
    />
  );
}

function AllMark() {
  return (
    <g fill="#A1A1AA">
      <rect x="4" y="4" width="7" height="7" rx="1.5" />
      <rect x="13" y="4" width="7" height="7" rx="1.5" />
      <rect x="4" y="13" width="7" height="7" rx="1.5" />
      <rect x="13" y="13" width="7" height="7" rx="1.5" />
    </g>
  );
}

export default function ProviderMark({
  provider,
  className = "h-6 w-6",
}: ProviderMarkProps) {
  const normalized = provider.toLowerCase();

  let mark: React.ReactNode;
  if (normalized === "all") {
    mark = <AllMark />;
  } else if (
    normalized.includes("gemini") ||
    normalized.includes("google")
  ) {
    mark = <GoogleMark />;
  } else if (
    normalized.includes("claude") ||
    normalized.includes("anthropic")
  ) {
    mark = <AnthropicMark />;
  } else if (normalized.includes("deepseek")) {
    mark = <DeepSeekMark />;
  } else if (normalized.includes("grok") || normalized.includes("xai")) {
    mark = <XaiMark />;
  } else if (
    normalized.includes("openai") ||
    normalized.includes("gpt")
  ) {
    mark = <OpenAiMark />;
  } else if (normalized.includes("groq")) {
    mark = <GroqMark />;
  } else {
    const initial = provider.charAt(0).toUpperCase() || "?";
    mark = (
      <text
        x="12"
        y="17"
        textAnchor="middle"
        fontSize="14"
        fontWeight="700"
        className="fill-gold"
        fontFamily="inherit"
      >
        {initial}
      </text>
    );
  }

  return (
    <svg
      viewBox="0 0 24 24"
      className={className}
      aria-hidden="true"
      focusable="false"
    >
      {mark}
    </svg>
  );
}
