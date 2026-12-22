import type { CompanyInfo } from "@/lib/tenant";

// The one printed sheet of the Quality module (customer RFI, NCR): the company's letterhead, a title, labelled facts, text blocks, sign-off rows
// and evidence photos. A print page renders it; a headless browser turns that page into the PDF, so it stays light whatever the app's theme.

export type PrintBlock =
  | { kind: "facts"; rows: [string, string | null | undefined][] }
  | { kind: "text"; title: string; text: string | null | undefined }
  | { kind: "table"; title: string; head: string[]; rows: (string | null | undefined)[][] }
  | { kind: "photos"; title: string; urls: string[] };

export default function QualityPrint({ pdfHref, title, refNo, company, logoUrl, blocks }: {
  pdfHref: string; title: string; refNo: string; company: CompanyInfo; logoUrl: string | null; blocks: PrintBlock[];
}) {
  const logo = company.logo_url ?? logoUrl;
  return (
    <>
      <style>{`
        @font-face { font-family: "PrintSans"; src: url("/fonts/DejaVuSans.ttf") format("truetype"); font-weight: 400; font-display: block; }
        @font-face { font-family: "PrintSans"; src: url("/fonts/DejaVuSans-Bold.ttf") format("truetype"); font-weight: 700; font-display: block; }
        @media print {
          @page { size: A4 portrait; margin: 12mm 15mm; }
          body { -webkit-print-color-adjust: exact !important; print-color-adjust: exact !important; background: white !important; }
          .no-print { display: none !important; }
        }
        body { margin: 0; background: gainsboro; font-family: "PrintSans", system-ui, sans-serif; font-size: 12.5px; color: black; }
        .doc { background: white; max-width: 800px; margin: 0 auto; padding: 24px; }
        .doc table { border-collapse: collapse; width: 100%; margin-bottom: 14px; }
        .doc td, .doc th { vertical-align: top; text-align: left; border: 1px solid silver; padding: 5px 8px; white-space: pre-wrap; overflow-wrap: anywhere; }
        .doc th { background: whitesmoke; font-weight: 700; }
        .doc h2 { font-size: 13px; margin: 14px 0 6px; }
        .doc .head { display: flex; justify-content: space-between; gap: 16px; border-bottom: 2px solid black; padding-bottom: 10px; margin-bottom: 14px; }
        .doc .photos { display: flex; flex-wrap: wrap; gap: 8px; }
        .doc .photos img { width: 180px; height: 135px; object-fit: cover; border: 1px solid silver; break-inside: avoid; }
      `}</style>
      <div className="no-print" style={{ padding: "10px 24px", display: "flex", gap: 16, flexWrap: "wrap" }}>
        <a href={pdfHref}>Download PDF</a>
      </div>
      <div className="doc">
        <div className="head">
          <div>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            {logo && <img src={logo} alt="" style={{ maxHeight: 48, maxWidth: 200 }} />}
            <div style={{ fontWeight: 700, fontSize: 15 }}>{company.name}</div>
            <div>{company.address}</div>
            <div>{[company.email, ...(company.phones ?? []).map((p) => p.number)].filter(Boolean).join(" · ")}</div>
          </div>
          <div style={{ textAlign: "right" }}>
            <div style={{ fontWeight: 700, fontSize: 15 }}>{title}</div>
            <div>{refNo}</div>
          </div>
        </div>
        {blocks.map((b, i) => {
          if (b.kind === "facts") {
            return <table key={i}><tbody>{b.rows.map(([k, v]) => <tr key={k}><th style={{ width: "30%" }}>{k}</th><td>{v || "—"}</td></tr>)}</tbody></table>;
          }
          if (b.kind === "text") return b.text ? <div key={i}><h2>{b.title}</h2><table><tbody><tr><td>{b.text}</td></tr></tbody></table></div> : null;
          if (b.kind === "table") {
            return b.rows.length ? (
              <div key={i}><h2>{b.title}</h2>
                <table>
                  <thead><tr>{b.head.map((h) => <th key={h}>{h}</th>)}</tr></thead>
                  <tbody>{b.rows.map((r, n) => <tr key={n}>{r.map((v, m) => <td key={m}>{v || " "}</td>)}</tr>)}</tbody>
                </table>
              </div>
            ) : null;
          }
          return b.urls.length ? (
            // eslint-disable-next-line @next/next/no-img-element
            <div key={i}><h2>{b.title}</h2><div className="photos">{b.urls.map((u) => <img key={u} src={u} alt={b.title} />)}</div></div>
          ) : null;
        })}
      </div>
    </>
  );
}
