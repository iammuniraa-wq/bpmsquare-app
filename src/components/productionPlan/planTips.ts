// The explanations behind the "i" of the plan screens: two short sentences at most (160 characters). The module's own tips live in
// src/lib/productionPlan/tips.ts; these belong to the plan screen's drawers and lines.

export const SCREEN_TIPS = {
  line: "One line holds one thickness and one strand pattern a day, up to its length. Projects can be mixed.",
  plant: "Casting tables, hollow-core lines, the days the plant works and the days it is closed. Change them here, nowhere else.",
  castsPerDay: "How many castings this mould takes in one day. One is usual; a table that is cast twice a day takes two.",
  accepts: "Element type codes this mould takes, such as IPL or SPL. Leave it empty to take any type.",
  d365Table: "The table (resource) this mould is in D365. Item requirements of the pieces planned here take it by themselves.",
  d365Bay: "The bay (resource group) the table stands in in D365. It is filled in from the table and can be changed.",
  link: "Says which D365 table each mould is, for a run of tables at once. Nothing is changed in D365.",
  loadD365: "Shows every D365 table and bed with its D365 name and bay. Tables D365 does not have are switched off, never deleted.",
  down: "Pieces planned on a mould while it is down are moved to other moulds as suggestions. Nothing moves until you accept.",
  active: "A mould that is off the board is not shown and takes nothing. Pieces already planned on it stay where they are.",
  range: "Makes one mould for every table in the range and every mould letter you list, for example tables 1 to 86 with moulds A and B.",
  closed: "Days the whole plant is closed, such as a public holiday. Nothing can be planned on them.",
  hollowTypes: "Element types that are hollow-core slabs, such as HC. Items of these types go on the hollow-core board.",
  names: "Shows the element number in every cell instead of only its colour. The wall then scrolls sideways on small screens.",
  castingDays: "How many days one group of pieces may be cast on. Fewer days need more moulds at once.",
} as const;
