// The lens loads on demand, so three.js never enters the first bundle: the board asks for it by name only when it is needed.

type Target = { itemId: string; pieceNo?: number | null; entryId?: string | null; suggestionKey?: string | null };

export const showLensFor = (l: Target, x: number, y: number): void => { void import("./Lens").then((m) => m.showLens(l, x, y)); };
export const hideLensNow = (): void => { void import("./Lens").then((m) => m.hideLens()); };
