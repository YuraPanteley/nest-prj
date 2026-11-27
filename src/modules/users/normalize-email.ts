/** One normalization for every place that stores or looks up an email. */
export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}
