// c14nLite: a small XML parser plus Canonical XML 1.1 (http://www.w3.org/2006/12/xml-c14n11) for whole documents and
// for documents with elements removed (the invoice-hash subset). It covers what UBL invoices contain -- elements,
// attributes, namespaces, text, character and the five predefined entity references -- and THROWS on anything else
// (DOCTYPE, CDATA, comments, processing instructions) rather than guessing how ZATCA would canonicalise it.

export class XmlError extends Error {}

export type XText = { kind: "text"; text: string };
export type XAttr = { qname: string; value: string };
export type XElement = {
  kind: "element";
  qname: string;
  prefix: string;
  local: string;
  /** Resolved namespace URI ("" for none). */
  ns: string;
  /** Regular attributes in source order (namespace declarations are kept apart in `nsDecls`). */
  attrs: XAttr[];
  /** Namespace declarations made on this element, prefix ("" for the default) -> URI, in source order. */
  nsDecls: [string, string][];
  children: XNode[];
};
export type XNode = XElement | XText;

const XML_NS = "http://www.w3.org/XML/1998/namespace";
const NAME = /^[A-Za-z_][\w.\-]*(?::[A-Za-z_][\w.\-]*)?/;

function decodeEntities(s: string): string {
  return s.replace(/&(#x[0-9a-fA-F]+|#[0-9]+|[A-Za-z]+);|&/g, (m, body: string | undefined) => {
    if (body === undefined) throw new XmlError("Bare '&' in XML text");
    if (body[0] === "#") {
      const cp = body[1] === "x" ? parseInt(body.slice(2), 16) : parseInt(body.slice(1), 10);
      if (!Number.isFinite(cp) || cp > 0x10ffff) throw new XmlError(`Bad character reference ${m}`);
      return String.fromCodePoint(cp);
    }
    switch (body) {
      case "lt": return "<";
      case "gt": return ">";
      case "amp": return "&";
      case "quot": return "\"";
      case "apos": return "'";
      default: throw new XmlError(`Unknown entity ${m}`);
    }
  });
}

const splitQName = (q: string): [string, string] => {
  const i = q.indexOf(":");
  return i < 0 ? ["", q] : [q.slice(0, i), q.slice(i + 1)];
};

/** Parses a document into its root element. Line endings are normalised to LF as an XML processor does. */
export function parseXml(source: string): XElement {
  const src = source.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n");
  let p = 0;
  const fail = (msg: string): never => {
    throw new XmlError(`${msg} at offset ${p}`);
  };
  const skipWs = () => {
    while (p < src.length && /[ \t\n]/.test(src[p])) p++;
  };

  if (src.startsWith("<?xml", p)) {
    const end = src.indexOf("?>", p);
    if (end < 0) fail("Unterminated XML declaration");
    p = end + 2;
  }
  skipWs();

  const scopes: Map<string, string>[] = [new Map([["xml", XML_NS], ["", ""]])];
  const lookup = (prefix: string): string => {
    for (let i = scopes.length - 1; i >= 0; i--) {
      const v = scopes[i].get(prefix);
      if (v !== undefined) return v;
    }
    return fail(`Undeclared namespace prefix '${prefix}'`);
  };

  const checkMarkup = () => {
    if (src.startsWith("<!--", p)) fail("Comments are not supported");
    if (src.startsWith("<![CDATA[", p)) fail("CDATA sections are not supported");
    if (src.startsWith("<!", p)) fail("DOCTYPE and declarations are not supported");
    if (src.startsWith("<?", p)) fail("Processing instructions are not supported");
  };

  const parseElement = (): XElement => {
    checkMarkup();
    if (src[p] !== "<") fail("Expected '<'");
    p++;
    const nameMatch = NAME.exec(src.slice(p, p + 200));
    if (!nameMatch) return fail("Bad element name");
    const qname = nameMatch[0];
    p += qname.length;
    const rawAttrs: XAttr[] = [];
    for (;;) {
      const before = p;
      skipWs();
      if (src.startsWith("/>", p) || src[p] === ">") break;
      if (p === before) fail("Expected whitespace before attribute");
      const am = NAME.exec(src.slice(p, p + 200));
      if (!am) fail("Bad attribute name");
      const an = am![0];
      p += an.length;
      skipWs();
      if (src[p] !== "=") fail("Expected '='");
      p++;
      skipWs();
      const quote = src[p];
      if (quote !== "\"" && quote !== "'") fail("Expected a quoted attribute value");
      const end = src.indexOf(quote, p + 1);
      if (end < 0) fail("Unterminated attribute value");
      const raw = src.slice(p + 1, end);
      if (raw.includes("<")) fail("'<' in attribute value");
      // Attribute-value normalisation (XML 1.0 3.3.3): literal whitespace becomes a space, character references stay.
      rawAttrs.push({ qname: an, value: decodeEntities(raw.replace(/[\t\n]/g, " ")) });
      p = end + 1;
    }
    const scope = new Map<string, string>();
    const nsDecls: [string, string][] = [];
    const attrs: XAttr[] = [];
    for (const a of rawAttrs) {
      if (a.qname === "xmlns") {
        scope.set("", a.value);
        nsDecls.push(["", a.value]);
      } else if (a.qname.startsWith("xmlns:")) {
        scope.set(a.qname.slice(6), a.value);
        nsDecls.push([a.qname.slice(6), a.value]);
      } else attrs.push(a);
    }
    scopes.push(scope);
    const [prefix, local] = splitQName(qname);
    const el: XElement = { kind: "element", qname, prefix, local, ns: lookup(prefix), attrs, nsDecls, children: [] };
    for (const a of attrs) {
      const [ap] = splitQName(a.qname);
      if (ap) lookup(ap);
    }
    if (src.startsWith("/>", p)) {
      p += 2;
      scopes.pop();
      return el;
    }
    p++;
    for (;;) {
      if (p >= src.length) fail(`Unterminated element <${qname}>`);
      if (src.startsWith("</", p)) {
        p += 2;
        if (!src.startsWith(qname, p)) fail(`Mismatched end tag for <${qname}>`);
        p += qname.length;
        skipWs();
        if (src[p] !== ">") fail("Expected '>'");
        p++;
        scopes.pop();
        return el;
      }
      if (src[p] === "<") {
        el.children.push(parseElement());
        continue;
      }
      const next = src.indexOf("<", p);
      const raw = src.slice(p, next < 0 ? src.length : next);
      if (raw.includes("]]>")) fail("']]>' in text");
      el.children.push({ kind: "text", text: decodeEntities(raw) });
      p += raw.length;
    }
  };

  const root = parseElement();
  skipWs();
  if (p < src.length) {
    checkMarkup();
    fail("Content after the root element");
  }
  return root;
}

export function escapeText(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/\r/g, "&#xD;");
}

export function escapeAttr(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/"/g, "&quot;")
    .replace(/\t/g, "&#x9;")
    .replace(/\n/g, "&#xA;")
    .replace(/\r/g, "&#xD;");
}

const cmp = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

/**
 * Canonical XML 1.1 of `root` and everything under it, with any element for which `omit` returns true left out
 * (with its subtree). Inclusive canonicalisation: a namespace declaration is written where it first applies and again
 * only where it changes; the parsed tree always holds the whole document, so the root starts with an empty context.
 */
export function canonicalize(root: XElement, omit?: (el: XElement) => boolean): string {
  const out: string[] = [];
  const walk = (el: XElement, rendered: Map<string, string>) => {
    const inScope = new Map(rendered);
    const decls: [string, string][] = [];
    for (const [prefix, uri] of el.nsDecls) {
      const current = rendered.get(prefix) ?? "";
      if (current !== uri) decls.push([prefix, uri]);
      inScope.set(prefix, uri);
    }
    decls.sort((a, b) => cmp(a[0], b[0]));
    const nsOf = (q: string) => {
      const [pfx] = splitQName(q);
      if (!pfx) return "";
      if (pfx === "xml") return XML_NS;
      return inScope.get(pfx) ?? "";
    };
    const attrs = el.attrs
      .map((a) => ({ ...a, ns: nsOf(a.qname), local: splitQName(a.qname)[1] }))
      .sort((a, b) => cmp(a.ns, b.ns) || cmp(a.local, b.local));
    out.push(`<${el.qname}`);
    for (const [prefix, uri] of decls) out.push(prefix ? ` xmlns:${prefix}="${escapeAttr(uri)}"` : ` xmlns="${escapeAttr(uri)}"`);
    for (const a of attrs) out.push(` ${a.qname}="${escapeAttr(a.value)}"`);
    out.push(">");
    for (const c of el.children) {
      if (c.kind === "text") out.push(escapeText(c.text));
      else if (!omit?.(c)) walk(c, inScope);
    }
    out.push(`</${el.qname}>`);
  };
  if (omit?.(root)) return "";
  walk(root, new Map([["", ""]]));
  return out.join("");
}

export function c14nLite(xml: string, omit?: (el: XElement) => boolean): string {
  return canonicalize(parseXml(xml), omit);
}

/** The concatenated text of an element (its XPath string value). */
export function textOf(el: XElement): string {
  return el.children.map((c) => (c.kind === "text" ? c.text : textOf(c))).join("");
}

export function findFirst(el: XElement, pred: (e: XElement) => boolean): XElement | null {
  if (pred(el)) return el;
  for (const c of el.children) {
    if (c.kind === "element") {
      const f = findFirst(c, pred);
      if (f) return f;
    }
  }
  return null;
}
