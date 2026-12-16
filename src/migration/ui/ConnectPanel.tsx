"use client";

import { useState } from "react";
import type { ProjectView, SourceType, SystemRole } from "../contract";
import { Button, Field, Input, SidePanel } from "../host/ui";
import { api, errorText, type TestAnswer } from "./api";
import { ROLE_LABEL, productLabel } from "./words";
import { TIPS } from "./tips";
import s from "./migration.module.css";

export const productOf = (view: ProjectView, role: SystemRole): SourceType =>
  view.systems.find((x) => x.role === role)?.product ?? (role === "source" ? view.project.source_type : view.project.target_type);

/** What must be filled in before a test makes sense; null when it can go. */
export function connectProblem(input: { url: string; directory_id: string; client_id: string; client_secret: string }, product: SourceType, hasSecret: boolean): string | null {
  const url = input.url.trim();
  if (!url) return product === "bc" ? "Enter the environment name." : "Enter the address.";
  if (product !== "bc" && !/^https:\/\/[^\s/]+/i.test(url)) return "The address starts with https://";
  if (!input.directory_id.trim()) return "Enter the directory ID.";
  if (!input.client_id.trim()) return "Enter the application ID.";
  if (!hasSecret && !input.client_secret) return "Enter the secret.";
  return null;
}

/** Connect one online system: address or environment, directory, application, secret, and one Test button whose answer shows in place. */
export default function ConnectPanel({ id, role, view, onClose, onChanged }: {
  id: string; role: SystemRole; view: ProjectView; onClose: () => void; onChanged: () => Promise<void>;
}) {
  const system = view.systems.find((x) => x.role === role) ?? null;
  const product = productOf(view, role);
  const bc = product === "bc";
  const [url, setUrl] = useState(system?.config.url ?? "");
  const [directory, setDirectory] = useState(system?.config.directory_id ?? "");
  const [client, setClient] = useState(system?.config.client_id ?? "");
  const [secret, setSecret] = useState("");
  const [busy, setBusy] = useState(false);
  const [answer, setAnswer] = useState<TestAnswer | null>(
    system && system.status !== "new" ? { ok: system.status === "ok", message: system.message ?? (system.status === "ok" ? "Connected." : "The last test failed.") } : null,
  );
  const hasSecret = !!system?.has_secret;

  const test = async () => {
    const input = { url: url.trim(), directory_id: directory.trim(), client_id: client.trim(), client_secret: secret };
    const problem = connectProblem(input, product, hasSecret);
    if (problem) { setAnswer({ ok: false, message: problem }); return; }
    setBusy(true);
    setAnswer(null);
    try {
      // A blank secret is left out, so the stored one is kept.
      await api.saveSystem(id, role, secret ? input : { url: input.url, directory_id: input.directory_id, client_id: input.client_id });
      const result = await api.testSystem(id, role);
      setAnswer({ ok: result.ok, message: result.message || (result.ok ? "Connected." : "The test failed.") });
      setSecret("");
      await onChanged();
    } catch (e) {
      setAnswer({ ok: false, message: errorText(e) });
    } finally {
      setBusy(false);
    }
  };

  return (
    <SidePanel
      title={`Connect ${productLabel(product, role)}`}
      subtitle={ROLE_LABEL[role]}
      onClose={onClose}
      footer={<Button variant="primary" loading={busy} onClick={() => void test()}>Test</Button>}
    >
      <form className={s.panel} onSubmit={(e) => { e.preventDefault(); void test(); }} noValidate>
        {bc
          ? <Field label="Environment" info={TIPS.environment}><Input value={url} autoComplete="off" spellCheck={false} onChange={(e) => setUrl(e.target.value)} /></Field>
          : <Field label="Address" info={TIPS.address}><Input value={url} type="url" inputMode="url" autoComplete="off" spellCheck={false} placeholder="https://" onChange={(e) => setUrl(e.target.value)} /></Field>}
        <Field label="Directory ID" info={TIPS.directory}><Input value={directory} autoComplete="off" spellCheck={false} onChange={(e) => setDirectory(e.target.value)} /></Field>
        <Field label="Application ID" info={TIPS.application}><Input value={client} autoComplete="off" spellCheck={false} onChange={(e) => setClient(e.target.value)} /></Field>
        <Field label="Secret" info={TIPS.secret} hint={hasSecret ? "Saved. Leave empty to keep it." : undefined}>
          <Input value={secret} type="password" autoComplete="new-password" onChange={(e) => setSecret(e.target.value)} />
        </Field>
        {/* Enter in a field runs the test; the visible button is the panel's footer. */}
        <button type="submit" hidden tabIndex={-1} aria-hidden="true" />
        <div aria-live="polite">
          {busy ? <div className={`${s.note} ${s.note_info}`}><span>Testing the connection…</span></div> : null}
          {!busy && answer ? (
            <div className={`${s.note} ${answer.ok ? s.note_ok : s.note_bad}`}><span><b>{answer.ok ? "Connected." : "Not connected."}</b> {answer.ok && answer.message === "Connected." ? "" : answer.message}</span></div>
          ) : null}
        </div>
      </form>
    </SidePanel>
  );
}
