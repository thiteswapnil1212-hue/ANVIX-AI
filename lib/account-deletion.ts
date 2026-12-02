/**
 * Account deletion — the confirmation gate (Wave 2).
 *
 * The server deletes an account only when the caller types the
 * exact string `DELETE`. Case-sensitive, no trimming, no
 * near-misses: "delete", " DELETE", "DELETE " and "DELETE\n" are
 * all rejected. The check is pure so it is unit-testable without
 * touching auth or the database.
 */
export function isValidDeleteConfirmation(
  confirmation: unknown
): boolean {
  return confirmation === "DELETE";
}
