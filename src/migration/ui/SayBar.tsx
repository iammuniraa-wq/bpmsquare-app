"use client";

import { useState, type FormEvent } from "react";
import { InfoTip } from "../host/ui";
import { TIPS } from "./tips";
import s from "./building.module.css";

/** The bar to type an answer in your own words. The line under it is the screen's status line, drawn by the caller. */
export default function SayBar({ placeholder, disabled, busy, onSay }: {
  placeholder: string;
  disabled: boolean;
  busy: boolean;
  onSay: (text: string) => Promise<void>;
}) {
  const [text, setText] = useState("");
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const t = text.trim();
    if (!t || disabled || busy) return;
    setText("");
    await onSay(t.slice(0, 200));
  };
  return (
    <form className={s.say} onSubmit={(e) => void submit(e)}>
      <input
        className={s.sayInput} value={text} maxLength={200} autoComplete="off" spellCheck={false}
        aria-label="Say it in your own words" placeholder={placeholder} disabled={disabled}
        onChange={(e) => setText(e.target.value)}
      />
      <span className={s.sayTip}><InfoTip label="saying it in your own words" placement="above">{TIPS.sayBar}</InfoTip></span>
      <button type="submit" className={s.sayGo} disabled={disabled || busy || !text.trim()}>Tell it</button>
    </form>
  );
}
