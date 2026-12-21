"use client";

import { useCallback, useState } from "react";
import { useSearchParams } from "next/navigation";
import BuildingScreen from "./BuildingScreen";
import ProjectScreen from "./ProjectScreen";
import s from "./building.module.css";

/**
 * The project's address. The building is the screen; "Old view" in its menu (`?view=old`) opens the one before it, which also opens
 * by itself while the database update the building needs has not been run.
 */
export default function ProjectEntry({ id }: { id: string }) {
  const old = useSearchParams().get("view") === "old";
  const [update, setUpdate] = useState<string | null>(null);
  const needs = useCallback((code: string) => setUpdate(code), []);
  if (old) return <ProjectScreen id={id} />;
  if (update) {
    return (
      <>
        <p className={s.oldNote} role="status">A database update is needed ({update}).</p>
        <ProjectScreen id={id} />
      </>
    );
  }
  return <BuildingScreen id={id} onNeedsUpdate={needs} />;
}
