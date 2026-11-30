/**
 * Normalize Vietnamese text for accent-insensitive search:
 * "GS.TSKH Nguyễn Đình Đức" -> "gs.tskh nguyen dinh duc"
 * "Đặng Khánh Linh" -> "dang khanh linh"
 */
export function normalizeVietnamese(input: string | null | undefined): string {
  if (!input) return '';
  return String(input)
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[đĐ]/g, (ch) => (ch === 'Đ' ? 'D' : 'd'))
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Checks whether all space-separated tokens of `query` appear in any of the `fields`
 * (accent-insensitive & case-insensitive).
 */
export function matchesVietnameseQuery(query: string, fields: Array<string | null | undefined>): boolean {
  const normQ = normalizeVietnamese(query);
  if (!normQ) return true;
  const haystack = normalizeVietnamese(fields.filter(Boolean).join(' '));
  if (!haystack) return false;
  const tokens = normQ.split(' ').filter(Boolean);
  return tokens.every((tok) => haystack.includes(tok));
}
