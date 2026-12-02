/**
 * Auto-title for a saved user prompt (Wave 2).
 *
 * Pure and import-free, so it is unit-testable under the plain
 * `node --test` runner (modules that import the Supabase client
 * cannot load there — extensionless imports do not resolve under
 * native ESM).
 *
 * The first 40 characters, trimmed at the last word boundary
 * inside them (a hard cut when the first word alone is longer).
 * Whitespace is collapsed first, so a multi-line prompt titles
 * cleanly.
 */
export function deriveTemplateTitle(prompt: string): string {
  const collapsed = prompt.replace(/\s+/g, " ").trim();
  if (collapsed.length <= 40) return collapsed;
  const cut = collapsed.slice(0, 40);
  const lastSpace = cut.lastIndexOf(" ");
  if (lastSpace > 0) return cut.slice(0, lastSpace);
  return cut;
}
