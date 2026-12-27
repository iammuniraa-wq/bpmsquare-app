import { describe, expect, it } from "vitest";
import { tipTextProblems } from "@/lib/infoTip";
import { PROFILE_PHOTO_TIPS } from "./profilePhotoTips";

describe("profile photo explanations fit behind an i", () => {
  it.each(Object.entries(PROFILE_PHOTO_TIPS))("%s", (_k, text) => {
    expect(tipTextProblems(text)).toEqual([]);
  });
});
