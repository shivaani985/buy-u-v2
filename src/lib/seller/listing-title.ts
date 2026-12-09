export const LISTING_TITLE_ERROR = "Enter a listing title between 5 and 100 characters.";

export function normalizeListingTitle(value: string): string | null {
  const title = value.trim();
  // PostgreSQL char_length counts Unicode code points, including astral characters once.
  const length = Array.from(title).length;
  return length >= 5 && length <= 100 ? title : null;
}
