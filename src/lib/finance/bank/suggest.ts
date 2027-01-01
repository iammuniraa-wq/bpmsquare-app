// Match suggestions for a bank statement line (design 10). Pure. Same amount and sign, date within three days; a book line
// whose document reference appears in the statement text ranks first, then the nearest date.

export type BookLine = { id: string; entry_date: string; amount: number; ref: string | null; source_ref: string | null; description: string | null };
export type BankLine = { line_date: string; amount: number; description: string | null; reference: string | null };

const days = (a: string, b: string) => Math.abs(Date.parse(`${a}T00:00:00Z`) - Date.parse(`${b}T00:00:00Z`)) / 86400000;

export function suggest(line: BankLine, book: BookLine[], limit = 3): BookLine[] {
  const text = `${line.description ?? ""} ${line.reference ?? ""}`.toLowerCase();
  return book
    .filter((b) => Math.abs(b.amount - line.amount) < 0.0005 && days(b.entry_date, line.line_date) <= 3)
    .map((b) => {
      const refHit = [b.source_ref, b.ref].some((r) => !!r && r.length >= 3 && text.includes(r.toLowerCase()));
      return { b, score: (refHit ? 0 : 10) + days(b.entry_date, line.line_date) };
    })
    .sort((x, y) => x.score - y.score)
    .slice(0, limit)
    .map((x) => x.b);
}
