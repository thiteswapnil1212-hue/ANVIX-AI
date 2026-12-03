/**
 * P8 (pictorial): initials monogram for the account identity — the
 * sidebar bottom account row and the header "Account" button. Pure
 * and import-free, shared so both places derive initials the same
 * way instead of drifting into two local implementations.
 *
 * Rules: a display name monograms from its first two words
 * ("Swapnil Thite" -> "ST", "Swapnil" -> "S"); an email monograms
 * from its local part, never the domain ("swapnil.thite@x" -> "ST",
 * "thiteswapnil1212@x" -> "T"). Empty input falls back to "?" so
 * the circle is never blank.
 */
export function accountInitials(value: string | null | undefined): string {
  const raw = (value ?? "").trim();
  if (!raw) return "?";

  const source = raw.includes("@") ? raw.slice(0, raw.indexOf("@")) : raw;
  const parts = source.split(/[\s._\-+]+/).filter(Boolean);
  if (parts.length === 0) return "?";

  const first = parts[0].charAt(0);
  const second = parts.length > 1 ? parts[1].charAt(0) : "";
  return (first + second).toUpperCase();
}
