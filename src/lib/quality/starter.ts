import type { QualityStage, TemplateDef, TemplateItem } from "./types";

// The precast starter set: a workspace loads it once and edits it as its own data. Nothing here names a client, a supplier or a person.
// The forms state no dimensional tolerances, so dimension controls are OK / Not OK; a workspace turns an item into a measured one in the editor.

export type StarterTemplate = { key: string; name: string; code: string; stage: QualityStage; product_group: string | null; definition: TemplateDef };

type Extra = Partial<TemplateItem>;
const slug = (label: string): string => label.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 40);
const item = (label: string, kind: TemplateItem["kind"], extra: Extra = {}): TemplateItem => ({ id: slug(label), label, kind, ...extra });
/** OK / Not OK asked once per piece. */
const piece = (label: string, extra: Extra = {}): TemplateItem => item(label, "ok", { per: "subject", required: true, ...extra });
const ok = (label: string, extra: Extra = {}): TemplateItem => item(label, "ok", extra);
const txt = (label: string, extra: Extra = {}): TemplateItem => item(label, "text", extra);
const num = (label: string, unit?: string, extra: Extra = {}): TemplateItem => item(label, "number", { ...(unit ? { unit } : {}), ...extra });
const date = (label: string, extra: Extra = {}): TemplateItem => item(label, "date", extra);
const time = (label: string, extra: Extra = {}): TemplateItem => item(label, "time", extra);
const pick = (label: string, options: string[], extra: Extra = {}): TemplateItem => item(label, "choice", { options, ...extra });
const role = (label: string, external?: boolean) => ({ id: slug(label), label, ...(external ? { external: true } : {}) });

export const PRECAST_STARTER: { templates: StarterTemplate[]; ncrChain: { label: string }[] } = {
  templates: [
  {
    key: "precast_pre_pour", name: "Precast element: pre-pour", code: "QCF-11", stage: "pre_pour", product_group: "precast",
    definition: {
      sections: [
        { id: "mould", title: "Mould", items: [piece("Mould / shutter condition"), piece("Mould width"), piece("Mould height"), piece("Mould thickness"), piece("Squareness")] },
        { id: "details", title: "Details", items: [piece("Openings"), piece("Chamfers (top / bottom)"), piece("Grooves"), piece("Deep recess"), piece("MEP / embeds / electrical boxes / conduits")] },
        { id: "steel", title: "Steel and fixings", items: [piece("Rebar / wire mesh condition"), piece("Rebar spacers / cover"), piece("Lifting / fixing sockets / hooks"), piece("Dowel bars"), piece("Loop bars / wire loop"), piece("Grout pipe / holes"), piece("Corbel")] },
      ],
      signoffs: [role("Production supervisor"), role("Pre-pour QC engineer")],
    },
  },
  {
    key: "precast_demould", name: "Precast element: demould", code: "QCF-11", stage: "demould", product_group: "precast",
    definition: {
      sections: [
        { id: "surface", title: "Surface", items: [piece("Cracks", { hint: "OK means none found." }), piece("Pinholes", { hint: "OK means none found." }), piece("Honeycomb", { hint: "OK means none found." }), piece("Broken edges", { hint: "OK means none found." }), piece("Trowel finishing")] },
        { id: "handling", title: "Handling", items: [piece("Lifting devices"), piece("Element ID"), piece("Transfer to stockyard")] },
      ],
      signoffs: [role("Production supervisor"), role("Post-pour QC engineer")],
    },
  },
  {
    key: "hcs_bed_stressing", name: "Hollow core: bed and stressing", code: "QCF-12", stage: "pre_pour", product_group: "hollow_core",
    definition: {
      sections: [
        { id: "bed", title: "Bed", items: [ok("Cleanliness"), ok("Release agent"), pick("Thickness", ["150 mm", "200 mm", "250 mm", "300 mm", "350 mm"]), txt("Concrete cover"), txt("Section")] },
        { id: "strand", title: "Strand", items: [txt("Concrete strength class"), txt("Source of the strand"), txt("Strand diameter"), txt("Standard specification"), txt("Coil no."), txt("LRPC grade"), num("Modulus of elasticity", "kN/mm²"), ok("Strand condition"), txt("Type of strand"), pick("Stressing device type", ["Single", "Multi"]), txt("Type of machine"), num("Length of bed", "m"), date("Date of stressing"), time("Start"), time("Finish")] },
        { id: "stressing", title: "Stressing", repeat: { label: "Strand", min: 1, max: 60, start: 12 }, items: [num("Required elongation", "mm", { required: true }), num("Initial prestress", "kN", { required: true }), num("Final stress", "kN", { required: true }), num("Actual final elongation", "mm", { required: true })] },
      ],
      signoffs: [role("HCS production foreman"), role("QC inspector")],
    },
  },
  {
    key: "hcs_casting_curing", name: "Hollow core: casting and curing", code: "QCF-12", stage: "casting", product_group: "hollow_core",
    definition: {
      sections: [
        { id: "casting", title: "Casting", items: [date("Date of casting"), time("Start"), time("Finish"), num("Ambient temperature", "°C"), num("Concrete temperature", "°C"), txt("Mix reference"), num("Required strength after 28 days", "N/mm²"), num("Required strength at transfer of stress", "N/mm²"), num("Cube strength 1"), num("Cube strength 2"), num("Rebound hammer: start of bed"), num("Rebound hammer: middle of bed"), num("Rebound hammer: end of bed")] },
        { id: "curing", title: "Curing", items: [item("Curing temperature", "measure", { unit: "°C", required: true, bound: { mode: "range", min: 40, max: 70 } }), date("Curing date"), time("Curing start"), time("Curing finish")] },
        { id: "release", title: "De-stressing, cutting, demoulding", items: [date("De-stressing date"), time("De-stressing start"), time("De-stressing finish"), date("Cutting date"), time("Cutting start"), time("Cutting finish"), date("Demoulding date"), time("Demoulding start"), time("Demoulding finish")] },
      ],
      signoffs: [role("Lab technician")],
    },
  },
  {
    key: "hcs_stockyard", name: "Hollow core: stockyard inspection", code: "QCF-12", stage: "before_delivery", product_group: "hollow_core",
    definition: {
      sections: [
        { id: "element", title: "Element", items: [piece("Element ID"), piece("Dimensions"), piece("Strand slippage"), piece("Honeycomb"), piece("Broken edges"), piece("Cracks")] },
        { id: "finish", title: "Finish", items: [piece("Surface finishing"), piece("Block-out and recess quality"), piece("Strand touch-ups"), piece("Bottom timber support"), piece("End caps (if required)"), piece("Condition of element")] },
      ],
      signoffs: [role("Stockyard supervisor"), role("QC inspector")],
    },
  },
  {
    key: "beam_stressing", name: "Prestressed beam: stressing sheet", code: "QCF-13", stage: "stressing", product_group: "precast",
    definition: {
      sections: [
        { id: "sequence", title: "Sequence", items: [date("Wires laid on"), date("Stressed on"), date("Concrete cast on"), date("Detensioned")] },
        { id: "steel", title: "Steel and concrete", items: [txt("Type of prestressing steel"), txt("Strength class"), txt("Nominal diameter"), txt("Specification"), num("Concrete strength class", "MPa"), { ...num("Required cylinder strength at transfer", "MPa"), id: "transfer_required" }, item("Achieved cylinder strength at transfer", "measure", { unit: "MPa", required: true, bound: { mode: "range", minFrom: "transfer_required" } })] },
        { id: "jack", title: "Jack", items: [txt("Stressing jack"), txt("Serial no."), txt("Pump unit serial no."), date("Last inspection of jack")] },
        { id: "force", title: "Force and elongation", items: [num("Effective strand length L", "m"), num("Straightening force Pstr", "kN"), num("Final force PF", "kN"), num("Strand area Ap", "mm²"), num("Modulus Es", "N/mm²"), { ...num("Required elongation", "mm", { required: true, hint: "(PF − Pstr) × L ÷ (Ap × Es). Type the result in millimetres." }), id: "required_elongation" }] },
        { id: "wires", title: "Wires", repeat: { label: "Wire", min: 1, max: 60, start: 25 }, items: [num("Measured after straightening", "mm"), { ...item("Measured after final stressing", "measure", { unit: "mm", required: true, bound: { mode: "nominal", nominalFrom: "required_elongation", tol: 15, tolKind: "pct" } }), id: "final_elongation" }], rules: [{ kind: "mean_within", item: "final_elongation", nominalFrom: "required_elongation", pct: 5 }] },
      ],
      signoffs: [role("QC engineer")],
    },
  },
  {
    key: "daily_lab", name: "Daily laboratory concrete checklist", code: "QCF-04", stage: "casting", product_group: null,
    definition: {
      sections: [
        { id: "pours", title: "Pours", repeat: { label: "Pour", min: 1, max: 40, start: 1 }, items: [txt("Project no."), txt("Client / project"), txt("Table / bed no."), pick("Shift", ["Day", "Night"]), time("Time"), num("Slump", "mm"), num("Concrete temperature, 1st layer", "°C"), num("Concrete temperature, 2nd layer", "°C"), num("Air temperature", "°C"), txt("Mix type"), txt("Mix reference"), num("No. of cylinders / cubes"), txt("Element number"), txt("Remarks")] },
      ],
      signoffs: [role("Lab technician")],
    },
  },
  {
    key: "before_delivery", name: "Control before delivery", code: "QCF-07", stage: "before_delivery", product_group: "precast",
    definition: {
      sections: [
        { id: "element", title: "Element", items: [date("Casting date"), piece("Condition of element"), piece("Length"), piece("Width"), piece("Thickness"), piece("Squareness"), piece("Openings"), piece("Chamfers"), piece("Grooves")] },
        { id: "fixings", title: "Fixings", items: [piece("Lifting / fixing / anchors"), piece("Dowel bars"), piece("Grout pipe / hole"), piece("Recess"), piece("Loop bars"), piece("Position of electrical boxes"), piece("Conduit pipes")] },
        { id: "finish", title: "Finish", items: [piece("Edge / crack control"), piece("Type and degree of finish"), piece("Finish of returns")] },
        { id: "load", title: "Load", items: [txt("Type of trailer"), ok("Dunnage / support / chain / belt"), ok("Max. height allowed"), num("Approx. total weight of load", "t"), ok("Water / curing compound"), txt("Others")] },
      ],
      signoffs: [role("Quality control")],
    },
  },
  {
    key: "material_in", name: "Purchased material inspection", code: "QCF-19", stage: "material_in", product_group: null,
    definition: {
      sections: [
        { id: "delivery", title: "Delivery", items: [txt("Supplier"), txt("Location"), txt("Code"), txt("Trailer"), txt("Plate no."), txt("Driver name"), txt("Driver mobile"), txt("Delivery note no."), pick("Material", ["Steel", "Prestress strands", "Cement", "Fine aggregate", "Coarse aggregate", "Other"])] },
        { id: "items", title: "Items", repeat: { label: "Item", min: 1, max: 30, start: 1 }, items: [txt("Material description", { required: true }), ok("MTC / MSDS"), ok("Consignment note"), txt("Other documents"), num("Quantity received"), txt("Remarks")] },
        { id: "result", title: "Result", items: [ok("Inspection result", { na: false, hint: "OK = accepted, Not OK = rejected." }), ok("Laboratory test result"), txt("Reasons for rejection"), txt("Disposition of rejected shipment")] },
      ],
      signoffs: [role("Store"), role("QC inspector")],
    },
  },
  {
    key: "site_receiving", name: "Material receiving inspection at site", code: "QCF-23", stage: "at_site", product_group: null,
    definition: {
      sections: [
        { id: "inspection", title: "Inspection", items: [ok("Received as per request / delivery order"), ok("Identification correct as per layout drawing"), ok("Dimensions (L × W × T)"), ok("Surface finish"), ok("Lifting, fixing and other embedments in position"), ok("No damage during transportation"), ok("Others", { required: false })] },
      ],
      signoffs: [role("Site representative"), role("Main contractor", true), role("Consultant", true)],
    },
  },
  ],
  ncrChain: [{ label: "Responsible department manager" }, { label: "QA/QC manager" }, { label: "Cost control manager" }, { label: "CEO" }],
};

/** The starter templates a workspace does not have yet, as rows to insert. */
export function starterRows(tenantId: string, userId: string, existingKeys: ReadonlySet<string>) {
  return PRECAST_STARTER.templates
    .filter((t) => !existingKeys.has(t.key))
    .map((t) => ({ tenant_id: tenantId, created_by: userId, name: t.name, code: t.code, stage: t.stage, product_group: t.product_group, definition: t.definition, starter_key: t.key }));
}
