import { NextResponse } from "next/server";

import { enforceRateLimit } from "@/lib/rate-limit";
import { getBearerToken, verifyAccessToken, serviceSupabase } from "@/lib/supabase/server";
import {
  addShareComment,
  findLiveShare,
  resolveShareCommentAuthor,
} from "@/lib/share/store";
import { isShareToken, validateCommentBody } from "@/lib/share/share";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Comment on a shared resource: POST /api/share/[token]/comments
 *
 * The share link IS the invite: anyone holding it may comment, but
 * only when the owner created the share with comment access
 * (permission = "comment"). A view-only share answers 403.
 *
 * The author is bound server-side (P2-15): when the request carries
 * a signed-in session, the name comes from that user's profile row —
 * never from the request body, which anyone could fill with the
 * owner's display name. Without a session the comment is explicitly
 * "Anonymous". A client-supplied `name` field is ignored entirely.
 */
export async function POST(
  req: Request,
  { params }: { params: Promise<{ token: string }> }
) {
  const { token } = await params;

  // Unauthenticated-by-design (the link is the invite), so this is
  // IP-keyed: cap comment spam per IP. 10/minute is far above legit
  // use on one shared link.
  const limited = await enforceRateLimit(req, "share-comment", 10, 60_000);
  if (limited) return limited;

  if (!isShareToken(token)) {
    return NextResponse.json({ error: "not_found" }, { status: 404 });
  }

  if (!serviceSupabase) {
    return NextResponse.json(
      { error: "sharing_unavailable" },
      { status: 503 }
    );
  }

  // The `name` field, if present, is deliberately ignored: the author
  // is resolved server-side from the session (P2-15).
  let body: { body?: unknown };
  try {
    body = (await req.json()) as { body?: unknown };
  } catch {
    return NextResponse.json(
      { error: "invalid_body", message: "Send a JSON body with a comment." },
      { status: 400 }
    );
  }

  const bodyError = validateCommentBody(body.body);
  if (bodyError) {
    return NextResponse.json({ error: "invalid_body", message: bodyError }, { status: 400 });
  }

  const lookup = await findLiveShare(serviceSupabase, token);
  if (lookup.status === "unavailable") {
    return NextResponse.json({ error: "sharing_unavailable" }, { status: 503 });
  }
  if (lookup.status === "not_found") {
    return NextResponse.json({ error: "not_found" }, { status: 404 });
  }
  if (lookup.status === "revoked_or_expired") {
    return NextResponse.json({ error: "revoked_or_expired" }, { status: 410 });
  }

  if (lookup.share.permission !== "comment") {
    return NextResponse.json(
      {
        error: "comments_disabled",
        message: "The owner shared this read-only; comments are off.",
      },
      { status: 403 }
    );
  }

  // Optional auth: a signed-in commenter is bound to their own
  // profile name; anyone else posts as "Anonymous" (P2-15). A bad or
  // missing token simply means anonymous — the link is the invite,
  // so this never 401s.
  const authorUserId = await verifyAccessToken(getBearerToken(req));
  const author = await resolveShareCommentAuthor(
    serviceSupabase,
    authorUserId
  );

  const comment = await addShareComment(serviceSupabase, {
    shareId: lookup.share.id,
    authorUserId: author.authorUserId,
    authorName: author.authorName,
    body: String(body.body),
  });

  if (!comment) {
    return NextResponse.json(
      { error: "sharing_unavailable", message: "Could not save the comment." },
      { status: 503 }
    );
  }

  return NextResponse.json({ comment }, { status: 201 });
}
