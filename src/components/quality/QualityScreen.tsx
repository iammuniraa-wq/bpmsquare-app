"use client";

import { useState } from "react";
import { useSearchParams } from "next/navigation";
import Button from "@/components/ui/Button";
import { HeaderActions } from "@/components/ui/HeaderActions";
import MoreMenu from "@/components/ui/MoreMenu";
import Tabs from "@/components/ui/Tabs";
import { useUrlTab } from "@/components/ui/useUrlTab";
import ChecksTab from "./ChecksTab";
import NcrsTab from "./NcrsTab";
import NewCheckPanel, { type NewCheckPreset } from "./NewCheckPanel";
import RaiseNcrPanel, { type RaisePreset } from "./RaiseNcrPanel";
import SamplePanel from "./SamplePanel";
import TemplatesTab from "./TemplatesTab";
import TestsTab from "./TestsTab";
import TodayTab from "./TodayTab";
import css from "./Quality.module.css";

const TABS = ["today", "checks", "tests", "ncrs", "templates"] as const;
const LABEL: Record<(typeof TABS)[number], string> = { today: "Today", checks: "Checks", tests: "Tests", ncrs: "NCRs", templates: "Templates" };

export default function QualityScreen({ canEdit }: { canEdit: boolean }) {
  const params = useSearchParams();
  const [tab, setTab] = useUrlTab(TABS);
  const asked = canEdit ? params.get("new") : null;
  const [creating, setCreating] = useState<NewCheckPreset | null>(asked === "check" ? {} : null);
  const [raising, setRaising] = useState<RaisePreset | null>(asked === "ncr" ? {} : null);
  // `id: null` is a new sample.
  const [sample, setSample] = useState<{ id: string | null } | null>(asked === "sample" ? { id: null } : params.get("sample") ? { id: params.get("sample") } : null);
  const [version, setVersion] = useState(0);
  return (
    <div className={`${css.stack} bpm-tap`}>
      {canEdit && (
        <HeaderActions>
          <Button variant="primary" onClick={() => setCreating({})} data-guide="quality.header.new_check">New check</Button>
          <MoreMenu items={[
            { label: "New test sample", onSelect: () => setSample({ id: null }) },
            { label: "Raise NCR", onSelect: () => setRaising({}) },
          ]} />
        </HeaderActions>
      )}
      <Tabs value={tab} onChange={setTab} label="Quality" tabs={TABS.map((id) => ({ id, label: LABEL[id], guide: `quality.tab.${id}` }))} />
      {tab === "today" && <TodayTab key={version} onNewCheck={(p) => setCreating(p ?? {})} onSample={(id) => setSample({ id })} />}
      {tab === "checks" && <ChecksTab canEdit={canEdit} onNewCheck={() => setCreating({})} />}
      {tab === "tests" && <TestsTab canEdit={canEdit} version={version} onOpen={(id) => setSample({ id })} onNew={() => setSample({ id: null })} />}
      {tab === "ncrs" && <NcrsTab canEdit={canEdit} onRaise={() => setRaising({})} />}
      {tab === "templates" && <TemplatesTab />}
      {creating && <NewCheckPanel preset={creating} onClose={() => setCreating(null)} />}
      {sample && <SamplePanel key={sample.id ?? "new"} id={sample.id} onClose={() => setSample(null)} onChanged={() => setVersion((v) => v + 1)} onRaise={(p) => { setSample(null); setRaising(p); }} />}
      {raising && <RaiseNcrPanel preset={raising} onClose={() => setRaising(null)} />}
    </div>
  );
}
