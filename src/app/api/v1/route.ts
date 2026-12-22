import { jsonOk, resolveTenantFromBearer, ERR_401_TENANT } from "./_auth";

export async function GET(req: Request) {
  // The index is behind the key like every other v1 route. It exposes no tenant
  // data, but /api/v1 is exempt from the middleware session gate, and an
  // exemption should not quietly add a new unauthenticated public surface.
  const tenantId = await resolveTenantFromBearer(req);
  if (!tenantId) return ERR_401_TENANT();

  return jsonOk({
    name: "BPMSquare REST API",
    version: "1.0",
    generated_at: new Date().toISOString(),
    authentication:
      "Bearer token — a per-tenant API key. Two kinds: the tenant's full-access key (Settings → API keys & developer), or a scoped key you mint there (read-only vs write, and per-object). Every endpoint resolves the tenant from the key; there is no global/shared key. Treat any key like a password — scoped keys can be revoked individually.",
    start_here: {
      openapi: "GET /api/v1/openapi.json — OpenAPI 3.0 spec (import into Postman/Insomnia/SAP CPI or run codegen)",
      metadata: "GET /api/v1/metadata — every documented entity",
      quotation_fields: "GET /api/v1/metadata/quotations — every quotation field, its type, allowed values and whether it is writable",
      changes: "GET /api/v1/changes?since=<cursor> — the change feed; poll to sync only what changed",
    },
    endpoints: {
      "GET /api/v1":                      "This index",
      "GET /api/v1/openapi.json":         "OpenAPI 3.0 spec for the whole API",
      "GET /api/v1/metadata":             "List documented entities",
      "GET /api/v1/metadata/:entity":     "Full field-level metadata for one entity",
      "GET /api/v1/changes":              "Change feed (CDC): ?since=<cursor>&object_type=&limit=",
      "POST /api/v1/ask":                 "Natural-language query: { object, question } compiled to the safe query engine",
      "POST /api/v1/price":               "PricingEngine: price a document against the tenant's published config, full waterfall trace",
      "GET /api/v1/quotations":           "List quotations (filters: status, account_id)",
      "POST /api/v1/quotations":          "Create a quotation, with its lines",
      "GET /api/v1/quotations/:id":       "Quotation detail with lines, account, contact and totals",
      "PATCH /api/v1/quotations/:id":     "Update a quotation and/or replace its lines",
      "DELETE /api/v1/quotations/:id":    "Delete a quotation",
      "GET /api/v1/accounts":             "List all accounts",
      "GET /api/v1/accounts/:id":         "Account detail with contacts, cases, quotes, work orders",
      "GET /api/v1/cases":                "List all service cases",
      "GET /api/v1/employees":            "List staff records (scope must name \"employees\" explicitly)",
      "GET /api/v1/employees/:id":        "Employee detail",
      "GET /api/v1/inventory":            "List inventory stock items",
      "GET /api/v1/inventory/:id":        "Inventory item detail with transaction history",
      "GET /api/v1/invoices":             "List invoices",
      "GET /api/v1/invoices/:id":         "Invoice detail with line items and payments",
      "GET /api/v1/products":             "List products (sellable catalog; list price, tax, category)",
      "GET /api/v1/products/:id":         "Product detail",
      "GET /api/v1/drawings":             "List drawings with their released revision (needs a key scoped to \"drawings\"): number, title, type, revision label, release date, where filed · filters: ?type=, ?opportunity_id=, ?project_id=, ?released=true",
      "GET /api/v1/drawings/:id":         "One drawing with its released revision. No file, no fingerprint, no draft or review state",
      "GET /api/v1/opportunities":        "List deals (pipeline) · filters: ?stage=, ?outcome=, ?account_id=, ?owner_id=",
      "GET /api/v1/opportunities/:id":    "Deal detail with its lines and linked quotes",
      "GET /api/v1/rfqs":                 "List RFQs (needs a key scoped to \"rfqs\") · filters: ?status=, ?origin_type=, ?origin_id=",
      "GET /api/v1/estimates":            "List project estimates (needs a key scoped to \"estimates\"): customer, template, status and the quoted price. No costs or margin · filters: ?status=, ?account_id=",
      "GET /api/v1/estimates/:id":        "One estimate: the same customer-safe fields, never costs or the bill of materials",
      "GET /api/v1/tenders":              "List tenders (needs a key scoped to \"tenders\"): tender number, issuer, portal, bid end date, guarantee, go / no-go, stage, amount · filters: ?stage=, ?outcome=, ?decision=, ?portal=, ?closing=<days>",
      "GET /api/v1/tenders/:id":          "One tender with its BOQ summary (lines, priced, amount, file)",
      "GET /api/v1/tenders/:id/boq":      "The tender's Bill of quantities, one row per line: item number, cost code, description (the line name), details, the client's own other columns (client_columns), unit, quantity, our unit rate and amount, where the rate came from and its status. No cost, markup or supplier name",
      "GET /api/v1/contract-projects":    "The contract projects, header only (reference, name, status, source, customer, contract value, end date) with a link to each project's elements. Needs a key that names the Contract projects scope, and the Buildings add-on. No budget, margin or cost",
      "GET /api/v1/contract-projects/:id/elements": "The elements of a contract project, one row per budget line that is an element or sits in a building: building code, element type, element code, client quantity, model quantity, the quantity the budget carries. Needs a key that names the Contract projects scope, and the Buildings add-on. No cost, unit cost or margin",
      "GET /api/v1/tenders/:id/wbs":      "The tender's WBS, one row per item in tree order: code, name, parent, owner name, lines and client amount rolled up the tree, and its parts (a BOQ line's share with its quantity and client amount). BOQ rows carry wbs_code (a split line is 2.1:60;2.2:15;2.3:25). No cost or margin",
      "GET /api/v1/rfqs/:id":             "RFQ with lines, suppliers and their quoted prices, and awards",
      "GET /api/v1/standard-quotes":      "List standard quotes (scope \"standard_quotes\"): customer, status, validity, discount/tax/shipping and totals · filters: ?status=, ?account_id=, ?opportunity_id=",
      "GET /api/v1/sales-orders":         "List sales orders (scope \"sales_orders\"): customer, type, status, pricing mode, totals, requested / expected delivery · filters: ?status=, ?account_id=, ?source_id=",
      "GET /api/v1/sales-orders/:id":     "One sales order with its lines (price, discount, tax, printed text, confirmed quantity and date and where the answer came from), notes and terms. No creator, cancellation note or contact details",
      "GET /api/v1/site-expenses":        "List site expenses (needs a key scoped to \"site_expenses\"): project, date, amount, currency, vendor, status, ERP state · filters: ?status=, ?project_id=. No photos or people",
      "GET /api/v1/site-expenses/:id":    "One site expense: the same header fields plus the VAT, the project-currency amount and the posted amount",
      "GET /api/v1/quality-checks": "List quality checks (needs a key scoped to \"quality_checks\")",
      "GET /api/v1/quality-checks/{id}": "One quality check",
      "GET /api/v1/quality-ncrs": "List NCRs (needs a key scoped to \"quality_ncrs\")",
      "GET /api/v1/quality-ncrs/{id}": "One NCR",
      "GET /api/v1/quality-tests": "List test samples (needs a key scoped to \"quality_tests\")",
      "GET /api/v1/quality-tests/{id}": "One test sample",
      "GET /api/v1/site-receipts":        "List site receipts (needs a key scoped to \"site_receipts\"): project, delivery note, outcome, received time, ERP state · filters: ?outcome=, ?project_id=. No photos or people",
      "GET /api/v1/site-receipts/:id":    "One site receipt with its items (expected, received, accepted, rejected, condition, reason)",
      "GET /api/v1/standard-quotes/:id":  "One standard quote with its lines, introduction, notes and terms. No line margin flags, supplier links or contact details",
      "GET /api/v1/abm-programs":         "List ABM programs: goal, window, status, how many companies are targeted · filters: ?status=, ?kind=",
      "GET /api/v1/abm-programs/:id":     "One ABM program with its funnel counts by company (reached, engaged, in a deal, won) and the money linked",
      "GET /api/v1/abm-programs/:id/targets": "The companies of one program (needs a key scoped to \"abm_targets\"): tier, progress, next step",
      "GET /api/v1/abm-targets":          "List ABM target accounts (needs a key scoped to \"abm_targets\") · filters: ?progress=, ?tier=, ?program_id=",
      "GET /api/v1/abm-targets/:id":      "One target account with its buying group by contact id and role only: no names, contact details or notes",
      "GET /api/v1/projects":             "List workforce projects and sub-projects (project costing) · filters: ?status=, ?level=, ?parent_id=, ?account_id=",
      "GET /api/v1/projects/:id":         "Project detail — parent, level, sub-projects, linked sites/employees/shifts",
      "GET /api/v1/projects/:id/hours":   "Worked hours for a project and everything beneath it, for a period (?from=&to=) — the feed to invoice from",
      "GET /api/v1/projects/:id/invoices": "Invoices raised from this project's hours — period, hours and amount billed",
      "GET /api/v1/project-hours":         "Worked hours by project, one row per work session (last 12 months) with bill rate, billable amount and invoiced flag · filters: ?project_id=, ?account_id=, plus the enriched query layer (group_by=project.name&aggregates=sum:hours) · employee columns need the employees scope",
      "POST /api/v1/projects/:id/invoices": "Raise a draft invoice for a period { from, to, granularity?, top_up?, dry_run? } — dry_run previews the lines without writing",
      "GET /api/v1/purchase-orders":      "List purchase orders",
      "GET /api/v1/purchase-orders/:id":  "Purchase order detail with line items",
    },
    conventions: {
      errors: "422 for validation failures, with a per-field `details` array. 404 for a record or related id not in your tenant. 400 for malformed JSON.",
      totals: "Monetary totals are always calculated server-side. Sending `total` or a line `amount` is rejected.",
      children: "Child arrays (e.g. quotation `lines`) are replaced wholesale on PATCH. Omit the key to leave them unchanged.",
      unknown_fields: "Rejected with 422 rather than ignored, so typos in bulk loads fail loudly.",
    },
    query: {
      description: "List endpoints accept an enriched query layer (currently live on GET /api/v1/quotations; rolling out to the rest). Every referenced field is validated against the entity's metadata, so a typo is a 422, not a silent full scan.",
      select:    "?select=ref,total,account.name — projection; dotted paths for nested fields.",
      filter:    "?filter=status:eq:draft;total:gte:50000;account.name:like:pump — ;-separated field:op:value (AND). ops: eq ne gt gte lt lte like in isnull (in=comma list; isnull=true|false).",
      sort:      "?sort=-total,ref — multi-key; leading - is descending.",
      paginate:  "?page=1&limit=50 — limit clamped to 200; meta.total and _links.next/prev are returned.",
      aggregate: "?aggregate=count,sum:total,avg:total — inline aggregates over the FILTERED set, returned in meta.aggregates. (Most CRM REST APIs make you pull every row and total client-side.)",
      example:   "GET /api/v1/quotations?filter=status:eq:draft;total:gte:50000&select=ref,total,account.name&sort=-total&aggregate=sum:total",
    },
    access_control:
      "Scoped API keys are live. A key carries a scope: read and/or write, and either all objects or a named subset (quotations, accounts, cases, inventory, invoices, purchase-orders). A read-only key gets 403 on any write; a key scoped to a subset gets 403 on any object outside it. \"employees\" (staff personal data) and \"tenders\" (bids and the rates we bid) are objects the all-objects wildcard does NOT cover — a key must name them explicitly. Mint and revoke keys in Settings → API keys & developer.",
    webhooks:
      "Live (push). Register an endpoint in Settings → API keys & developer; every create/update/delete is delivered as a signed batch (HMAC-SHA256, header X-BPMSquare-Signature) with the same event shape as GET /api/v1/changes. Only events after registration are sent; the /changes feed remains the pull-based backfill.",
    ask: {
      description: "Live. POST a plain-English question and the object to run it over; it is compiled to the same validated query engine (never to SQL) and executed with your read scope. The response echoes the exact `compiled` query string it ran, so you can lift it into a normal request.",
      example: 'POST /api/v1/ask  { "object": "quotations", "question": "top 5 draft quotes over 50,000 by value" }',
    },
    coming_soon: [
      "Write endpoints for cases, accounts and invoices — the metadata/validation structure is in place, each needs its own entity definition",
    ],
  });
}

export async function OPTIONS() {
  return new Response(null, {
    headers: {
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Methods": "GET, OPTIONS",
      "Access-Control-Allow-Headers": "Authorization, Content-Type",
    },
  });
}
