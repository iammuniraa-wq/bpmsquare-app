import type { SayAction } from "./planStore";

export type Msg = { id: number; text: string; actions: SayAction[]; bad: boolean };

/** How long a message stays: long enough to read it, longer when it asks something or tells what went wrong. */
export const stayMs = (text: string, actions: number, bad: boolean): number => Math.max(actions || bad ? 14_000 : 6_000, 2_500 + text.length * 70);

/** The message line and the way back: what the screen says, and what Undo and Ctrl+Z undo. A holder of its own so the actions can use it freely. */
export class Voice {
  private timer: ReturnType<typeof setTimeout> | null = null;
  private n = 0;
  private backs: { back: () => Promise<void> | void }[] = [];
  constructor(private show: (m: Msg | null) => void) {}

  private put = (text: string, actions: SayAction[], bad: boolean): void => {
    if (this.timer) clearTimeout(this.timer);
    this.show({ id: ++this.n, text, actions, bad });
    this.timer = setTimeout(() => this.show(null), stayMs(text, actions.length, bad));
  };
  say = (text: string, actions: SayAction[] = []): void => this.put(text, actions, false);
  fail = (text: string): void => this.put(text, [], true);
  dismiss = (): void => { if (this.timer) clearTimeout(this.timer); this.show(null); };
  dispose = (): void => { if (this.timer) clearTimeout(this.timer); };

  undoable = (back: () => Promise<void> | void): SayAction => {
    const entry = { back };
    this.backs = [...this.backs.slice(-29), entry];
    return { label: "Undo", run: () => { this.backs = this.backs.filter((b) => b !== entry); this.say("Undone."); void back(); } };
  };
  undoLast = (): void => {
    const last = this.backs[this.backs.length - 1];
    if (!last) { this.say("Nothing to undo."); return; }
    this.backs = this.backs.slice(0, -1);
    this.say("Undone.");
    void last.back();
  };
}
