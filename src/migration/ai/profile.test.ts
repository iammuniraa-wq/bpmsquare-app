import { describe, expect, it } from "vitest";
import { mask, profileColumns, shape } from "./profile";

describe("column profiles for the AI", () => {
  it("masks names and long numbers but keeps short words", () => {
    expect(mask("P.O Box 7027 Dammam 31462")).toBe("P.O Box 7027 Dam••• 31•62");
    expect(mask("310548141400003")).toBe("31•••••••••••03");
    expect(mask("Mohammed Al-Herani")).toBe("Moh••••• Al-Her•••");
  });
  it("describes the shape of a value", () => {
    expect(shape("C-0001")).toBe("a - 9×4");
    expect(shape("310548141400003")).toBe("9×15");
  });
  it("sends a code list whole, everything else masked, and empty columns only by name", () => {
    const rows = Array.from({ length: 9 }, (_, i) => ({ Group: i < 7 ? "DOMESTIC" : "AFFILIATE", Name: `Company number ${i}`, Fax: null }));
    const { profiles, empty } = profileColumns(["Group", "Name", "Fax"], rows);
    expect(empty).toEqual(["Fax"]);
    expect(profiles[0]).toMatchObject({ column: "Group", filled: 9, distinct: 2, values: [{ v: "DOMESTIC", n: 7 }, { v: "AFFILIATE", n: 2 }], samples: [] });
    expect(profiles[1].values).toBeNull();
    expect(profiles[1].samples).toHaveLength(3);
    expect(profiles[1].samples[0]).toBe("Com•••• num••• 0");
  });
});
