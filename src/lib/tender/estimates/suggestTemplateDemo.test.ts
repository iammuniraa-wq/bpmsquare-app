import { describe, expect, it } from "vitest";
import { suggestTemplate } from "./rules";
import { EXCAVATION_STARTER, CONCRETE_WORKS_STARTER, BLOCKWORK_PLASTER_STARTER } from "@/lib/estimator/starterTemplatesCivil";
import { WASTEWATER_PLANT_STARTER } from "@/lib/estimator/starterTemplatesWastewater";

const list = [EXCAVATION_STARTER, CONCRETE_WORKS_STARTER, BLOCKWORK_PLASTER_STARTER, WASTEWATER_PLANT_STARTER].map((t) => ({
  id: t.name, name: t.name, trade: t.trade, keywords: t.keywords, inputs: t.inputs,
}));

describe("the template suggested for the demo BOQ lines", () => {
  it.each([
    ["Excavation, all soils", "M3", EXCAVATION_STARTER.name],
    ["Soil replacement", "M3", WASTEWATER_PLANT_STARTER.name],
    ["HDPE membrane 2.0 mm", "M2", WASTEWATER_PLANT_STARTER.name],
    ["Water-tightness test, tanks", "EA", WASTEWATER_PLANT_STARTER.name],
  ])("%s (%s)", (line, unit, expected) => {
    expect(suggestTemplate(list, line, unit)).toBe(expected);
  });
});
