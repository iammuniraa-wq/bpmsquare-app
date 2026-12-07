"use client";

import { useEffect, useState } from "react";
import { viewOf, type DtsBundle } from "@/lib/home/dts";
import DrawingToSiteHome from "./DrawingToSiteHome";
import { HomeFilter } from "./HomeFilterLink";

// The drawing-to-site home with its project filter held in the browser: the page arrives with every project's figures, so choosing a project
// swaps the view instantly. Back and forward follow the address.

export default function DrawingToSiteHomeClient({ bundle }: { bundle: DtsBundle }) {
  const [pid, setPid] = useState<string | null>(bundle.initial);
  useEffect(() => {
    const back = () => setPid(new URL(window.location.href).searchParams.get("project"));
    window.addEventListener("popstate", back);
    return () => window.removeEventListener("popstate", back);
  }, []);
  return (
    <HomeFilter.Provider value={setPid}>
      <DrawingToSiteHome d={viewOf(bundle, pid)} />
    </HomeFilter.Provider>
  );
}
