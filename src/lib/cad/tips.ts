// The explanations the Extraction tab keeps behind an "i" (bpmsquarecore 6b). One place, so tips.test.ts holds every text to the InfoTip
// limit: two sentences, 160 characters. The screen never prints these as running text.

export const CAD_TIPS = {
  tab: "Everything the drawing file holds, read as stored. Nothing here is sent to the ERP; that is a later step.",
  reader: "A DXF is read by our own reader inside the app. The file stays private and is not sent to any other service.",
  size: "Reading happens in one request, so a DXF must be small enough to read within it. A larger file is kept as it is.",
  coverage: "Every entity placed in model space or on a sheet is counted once: read, counted only, or not read with the reason.",
  countedOnly: "Counted only means recognised but with no text or quantity to extract, such as a hatch or a spline.",
  notRead: "Entities this reader cannot use, each with the reason and the handles to find them. Nothing is skipped silently.",
  units: "Quantities in metres use the unit the file states. When it states none, millimetres are assumed and every quantity is marked low confidence.",
  confidence: "High means read exactly as stored. Medium or low says why, for example assumed units or a polyline that was closed by its end points.",
  source: "The handle is the entity's number in the drawing, with the layer and the sheet it sits on. Use it to find the item in your CAD program.",
  search: "Looks in names, values, layers, handles and sheets. The counts on each group follow the search.",
  readAgain: "Reading the same file again gives the same result and writes nothing. A different file replaces the earlier reading.",
  sheets: "Model space and each paper layout, with paper size and the scale of each viewport.",
  title: "Fields found in a title block that carries attributes, such as drawing number, revision, date and scale.",
  layers: "Each layer with its state and how many entities sit on it. A hidden or frozen layer can hold elements nobody sees.",
  blocks: "Each block placed in the drawing and how many times. Element tags are usually blocks with attributes.",
  attributes: "Values typed into a block, such as mark, type, pieces and weight. This is where an AutoCAD drawing usually keeps element data.",
  text: "Notes and tags as plain text, with formatting codes removed. The raw text is kept when it differs.",
  dimensions: "Each dimension with its measured value and any text typed over it. The override is what the drawer wanted to show.",
  tables: "Tables stored as one table entity. A table that was exploded into lines and text is listed under Not read.",
  xrefs: "External references name another drawing file. That file must be supplied too before its content can be read.",
  drawing: "The drawing drawn from the file itself. Click a shape to see the rows read from it; click a row's Show to find it on the drawing.",
  viewerKeys: "Drag to move, Ctrl and wheel or the buttons to zoom, 0 to fit. With the drawing focused: arrows move, plus and minus zoom, [ and ] step through shapes.",
  layerList: "Each layer with its colour and how many shapes it holds. Layers that are off or frozen in the file start hidden.",
  sheetPick: "Model is the drawing itself. A sheet shows its own frame, title block and viewport outlines; the model seen through a viewport is shown under Model.",
  simplified: "Very large drawings are drawn up to a fixed number of shapes so they stay smooth. Everything read lists every row regardless.",
  selection: "The shape you picked and the rows read from it. Pick again, or clear it, to see everything.",
  geometry: "Lengths and areas summed per layer, and each closed polyline. Plan geometry gives footprint, not volume.",
} as const;

export type CadTipKey = keyof typeof CAD_TIPS;
