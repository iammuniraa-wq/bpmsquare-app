// Which attribute names mean which title-block field. A starting set for the drawing standards we have seen named; slice 3 moves it to the
// Integration middleware's field mapping per drawing type (design section 5), because CAD standards differ per consultant.

export type TitleField = "drawing_no" | "revision" | "date" | "project" | "scale" | "title" | "sheet" | "drawn_by" | "checked_by";

export const TITLE_FIELD_LABEL: Record<TitleField, string> = {
  drawing_no: "Drawing number", revision: "Revision", date: "Date", project: "Project", scale: "Scale", title: "Title", sheet: "Sheet", drawn_by: "Drawn by", checked_by: "Checked by",
};

const RULES: [TitleField, RegExp][] = [
  ["drawing_no", /^(dwg|drg|drawing)(no|num|number|id|ref)?$/],
  ["revision", /^(rev|revision)(no|num|number|label)?$/],
  ["date", /^(issue|dwg|drawing|print|plot)?date$/],
  ["project", /^(project|proj|job)(name|title|no|number)?$/],
  ["scale", /^scales?$/],
  ["title", /^(dwg|drg|drawing)?(title|description|desc)$/],
  ["sheet", /^sheet(no|num|number|of)?$/],
  ["drawn_by", /^(drawn|drawnby|designer|designedby)$/],
  ["checked_by", /^(checked|chkd|checkedby|chkdby)$/],
];

/** The title field an attribute tag stands for, or null. Case, spaces, dashes and underscores do not matter. */
export function titleFieldOf(tag: string): TitleField | null {
  const k = tag.toLowerCase().replace(/[\s_\-.]+/g, "");
  for (const [field, re] of RULES) if (re.test(k)) return field;
  return null;
}
