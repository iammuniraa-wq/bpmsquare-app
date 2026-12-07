// Limits of the in-request read. A DXF is text and the reader is linear: the 12 MB and 24 MB shop drawings of a precast client read in about a
// second each. The cap exists for the serverless request (memory and the 60 s limit), not for the parser; the upload limit is 50 MB. A larger
// file is stored and shown as "too large to read here".
export const MAX_READ_BYTES = 40 * 1024 * 1024;

/** Rows kept per list; what does not fit is counted as not read ("row limit"), never dropped silently. */
export const ROW_LIMITS = { text: 10_000, attribute: 10_000, dimension: 5_000, geometry: 5_000, block: 3_000, table: 500, sheet: 1_000, layer: 2_000, title: 1_000, xref: 500, not_read: 3_000 } as const;
/** Individual closed polylines listed as rows (the per-layer totals always include all of them). */
export const MAX_CLOSED_POLYLINE_ROWS = 3_000;
/** Text rows kept from block definitions (standard bar-shape blocks hold hundreds each). Past it they are counted, so the text of the sheet itself never loses its place in the list. */
export const MAX_BLOCK_TEXT_ROWS = 3_000;
export const INSERT_BATCH = 500;
export const MAX_ITEM_PAGE = 200;

/** Drawable primitives kept per drawing (lines, polylines, circles, arcs and text, block inserts expanded). Past it the drawing is "simplified": the rest is not drawn, and the screen says so. */
export const MAX_DRAW_PRIMS = 200_000;
/** Nested block inserts followed before the expansion stops (a block that places itself ends here). */
export const MAX_INSERT_DEPTH = 8;
/** Copies placed by one INSERT array (columns x rows). */
export const MAX_ARRAY_COPIES = 10_000;
