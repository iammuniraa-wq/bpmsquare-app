// The dock's conversation is kept in this browser, per workspace, until the person starts a new chat or signs out.
export const DOCK_CHAT_KEY = "bpm-dock-chat-v1:";

/**
 * May the links in message `at` be pressed? Not on web text, and not from the first answer that quoted a tender's documents
 * onwards: a later answer can repeat what that one held, and it carries no mark of its own.
 */
export function mayLink(chat: readonly { web?: unknown; fromWeb?: boolean; bidText?: boolean }[], at: number): boolean {
  const m = chat[at];
  return !m?.web && !m?.fromWeb && !chat.slice(0, at + 1).some((x) => x.bidText);
}

/** Forget every saved dock conversation (called on sign-out so the next person on this browser starts blank). */
export function clearDockChats(): void {
  try {
    const gone: string[] = [];
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k && k.startsWith(DOCK_CHAT_KEY)) gone.push(k);
    }
    for (const k of gone) localStorage.removeItem(k);
  } catch { /* storage blocked: nothing was saved */ }
}
