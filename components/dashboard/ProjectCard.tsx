
import Link from "next/link";
import {
  ArrowRight,
  Sparkles,
  Clock3,
} from "lucide-react";

interface ProjectCardProps {
  title: string;
  description: string;
  updatedAt: string;
  href: string;
  accent: string;
}

export default function ProjectCard({
  title,
  description,
  updatedAt,
  href,
  accent,
}: ProjectCardProps) {
  return (
    <article className="group relative flex h-full min-w-0 flex-col py-4">
      {/* Header */}
      <div className="flex min-w-0 items-start justify-between gap-3">
        <div className="flex min-w-0 items-center gap-3">
          <div
            aria-hidden="true"
            className="
              flex h-11 w-11 shrink-0 items-center justify-center
              rounded-xl border border-gold/20
              bg-gold/10 text-gold
              transition-[border-color,background-color,box-shadow]
              duration-300
              group-hover:border-gold/20
              group-hover:bg-gold/10
              group-
              motion-reduce:transition-none
            "
          >
            <Sparkles
              className="
                h-5 w-5
                transition-transform duration-300
                group-hover:rotate-12
                motion-reduce:transition-none
              "
              strokeWidth={1.8}
            />
          </div>

          <div className="min-w-0">
            <h3
              className="
                truncate text-base font-semibold
                tracking-tight text-zinc-100
                transition-colors duration-200
                group-hover:text-white
              "
              title={title}
            >
              {title}
            </h3>

            <div className="mt-1.5 flex min-w-0 items-center gap-1.5 text-xs text-zinc-400">
              <Clock3
                className="h-4 w-4 shrink-0"
                aria-hidden="true"
              />
              <time className="truncate" title={updatedAt}>
                {updatedAt}
              </time>
            </div>
          </div>
        </div>

        <span
          className="
            max-w-[45%] shrink-0 truncate
            rounded-full border border-line-soft
            bg-fill-soft px-2.5 py-1
            text-xs font-medium tracking-wide
            text-zinc-400
            transition-colors duration-300
            group-hover:border-gold/20
            group-hover:text-gold
            sm:text-xs
            motion-reduce:transition-none
          "
          title={accent}
        >
          {accent}
        </span>
      </div>

      {/* Description */}
      <p
        className="
          mt-5 line-clamp-3 min-h-[3.75rem]
          text-sm leading-5
          text-zinc-400
          transition-colors duration-300
          group-hover:text-zinc-300
          motion-reduce:transition-none
        "
      >
        {description}
      </p>

      {/* Footer */}
      <div className="mt-auto pt-6">
        <div
          aria-hidden="true"
          className="
            mb-4 h-px w-full
            bg-gradient-to-r from-white/[0.08]
            via-white/[0.04] to-transparent
          "
        />

        <Link
          href={href}
          aria-label={`Open workspace: ${title}`}
          className="
            inline-flex min-h-11 w-full items-center
            justify-between gap-3 rounded-xl
            border border-line
            bg-fill-soft px-3.5 py-2.5
            text-sm font-medium text-zinc-300
            transition-[border-color,background-color,color]
            duration-200
            hover:border-gold/20
            hover:bg-gold/10
            hover:text-gold
            focus-visible:outline-none
            focus-visible:ring-2
            focus-visible:ring-gold/70
            focus-visible:ring-offset-2
            focus-visible:ring-offset-surface
            motion-reduce:transition-none
          "
        >
          <span>Open workspace</span>

          <span
            aria-hidden="true"
            className="
              flex h-7 w-7 shrink-0 items-center justify-center
              rounded-lg border border-line-soft
              bg-fill-soft
              transition-[transform,border-color,background-color]
              duration-200
              group-hover:translate-x-0.5
              group-hover:border-gold/20
              group-hover:bg-gold/10
              motion-reduce:transition-none
            "
          >
            <ArrowRight className="h-4 w-4" />
          </span>
        </Link>
      </div>

    </article>
  );
}