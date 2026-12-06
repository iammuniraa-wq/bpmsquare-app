# BPMSquare — Agent Instructions

> **Read this file completely before writing any code.**
> It overrides any default behaviour. Non-compliance breaks production for real customers.

For full product context (data model, roadmap, design partner) see `PROJECT.md`.

---

## 0. TENANT ISOLATION — THE PROCESS EVERY BUILD MUST FOLLOW (no exceptions)

**Owner decision 2026-12-05, after a demo workspace's wrong mail password crashed the server process that BIM, a live
client, also runs on: "we keep tenants independent even on a shared deployment; things like this cannot happen."**

**RULE: ONE WORKSPACE'S BAD DATA, BAD PASSWORD, SLOW SYSTEM, HUGE FILE OR LARGE VOLUME MUST NEVER BREAK, DELAY,
STARVE OR EXPOSE ANOTHER WORKSPACE. A BUILD THAT CANNOT SHOW THIS IS NOT DONE.**

**1. OUTSIDE CONNECTIONS (mail, ERP, HTTP, SFTP, sockets, browsers):**
- **EVERY CONNECTION HAS AN `error` HANDLER, A TIME LIMIT, AND IS CLOSED ON THE FAILURE PATH.**
- **ONE HELPER PER KIND OF CONNECTION; NOTHING ELSE CREATES THAT CLIENT** (mail: `src/lib/mail/imapClient.ts`).
- **EVERY DOWNLOAD HAS A SIZE LIMIT; URLS A WORKSPACE TYPED GO THROUGH `fetchPublic()` AND `readBounded`.**

**2. SCHEDULED JOBS AND QUEUES:**
- **EACH WORKSPACE RUNS INSIDE ITS OWN `try/catch`, INCLUDING READING ITS SETTINGS.**
- **EACH WORKSPACE GETS A TIME LIMIT; THE ONE WAITING LONGEST GOES FIRST; THE ATTEMPT IS RECORDED BEFORE THE WORK.**
- **NO CROSS-WORKSPACE QUERY WITH A ROW LIMIT (or the 1000-row default): READ PER WORKSPACE, IN PAGES.**
- **A FAILED SETTINGS READ SKIPS THAT WORKSPACE. NEVER FALL BACK TO DEFAULTS WHERE THE JOB DELETES, BILLS OR SENDS.**

**3. FILES:**
- **EVERY UPLOADED OR RECEIVED FILE IS SIZE-CHECKED (compressed AND expanded) BEFORE ANY PARSER OPENS IT.**
- **A STORAGE PATH IS USED ONLY IF IT SITS INSIDE THE CALLER'S OWN WORKSPACE FOLDER, whatever the database row says.**
- **A TABLE HOLDING A STORAGE PATH HAS NO MEMBER WRITE POLICY; WRITES GO THROUGH THE SERVER.**

**4. SHARED PROCESS:**
- **NO TENANT DATA IN MODULE-LEVEL STATE; NO FIRE-AND-FORGET PROMISE WITHOUT A `catch`.**

**5. PROOF, BEFORE EVERY PUSH:**
- **A NEW CONNECTION, JOB OR FILE PARSER SHIPS WITH A TEST THAT BREAKS ONE WORKSPACE AND SHOWS ANOTHER STILL WORKS.**
- **THE COMMIT MESSAGE SAYS HOW RULES 1–4 WERE MET, OR WHY ONE DOES NOT APPLY.**
- **NEVER WEAKEN OR SKIP A GUARD TEST TO MAKE A BUILD PASS.**

**Honest limit:** a shared server cannot be fully isolated. These rules contain failures; only a separate deployment
and database separates two workspaces completely.

---

## 1. CRITICAL: Multi-tenant extension architecture

BPMSquare is a **multi-tenant SaaS**. Every tenant shares the same codebase and database.
**Never add tenant-specific logic to standard product files.**

### The rule — one sentence
> All tenant-specific behaviour lives in `src/extensions/<slug>/`, never in standard components or API routes.

### How it works

```
src/extensions/
  types.ts          ← extension point interface (the "BAdI definitions") — READ THIS FIRST
  registry.ts       ← slug → loader map; the ONLY file touched when adding a new tenant
  _base/index.ts    ← default no-op implementations (all tenants without an extension get this)
  vikas/index.tsx   ← Vikas Pioneers customisations (fields, signature, hooks, layout slots)
  <slug>/index.tsx  ← future tenant — one file, isolated, never touches standard code
```

### Before writing any code, ask yourself:
- Is this behaviour needed by **all tenants**? → standard product file is correct.
- Is this behaviour specific to **one tenant**? → it goes in `src/extensions/<slug>/index.tsx` only.
- Does the standard product need a new hook to support this? → add to `types.ts` + `_base/` first.

### Adding a new tenant with custom logic
1. Create `src/extensions/<slug>/index.tsx` implementing `TenantExtension` (import from `./types`)
2. Add one line to `src/extensions/registry.ts` — that is the only standard file you touch
3. Wire extension slots in the relevant server component via `getExtension(tenant.slug)`

### What is FORBIDDEN
```ts
// ❌ Never do this in standard product files
if (tenant.slug === "vikas") { ... }
if (tenant.name.includes("vikas")) { ... }
if (tenantSlug === "acme") { ... }
```

```ts
// ✅ Correct — extension resolves the right behaviour per tenant
const ext = await getExtension(tenant.slug);
ext.quoteSignatureSlot?.(ctx)
ext.extraCustomFields("asset")
```

---

## 2. Multi-tenancy rules

- Every DB table has `tenant_id`. RLS enforces isolation — never query without it.
- Always use `requireTenantUser()` from `src/lib/supabase-server.ts` at the top of API routes.
- Never use the Supabase service role key on the client side.
- Tenant configuration (feature flags, custom fields, tax, layouts) lives in `tenants.features`
  and `tenants.config` (JSONB). Types are in `src/lib/constants.ts → TenantFeatures / TenantConfig`.
- **Before writing or touching any query, mutation, new table, or cache that deals with
  tenant-scoped data, work through `MULTI_TENANT_GUARDRAILS.md` first.** It's a concrete
  checklist (not prose) written after a 2026-07-21 isolation audit — covers
  `createAdminSupabase()` usage, unverified foreign ids from request bodies, RLS on new
  tables, and cache keys. Tenant identity here is resolved per-request from the hostname,
  not a client-side switch, so getting this wrong is silent until it isn't.

@MULTI_TENANT_GUARDRAILS.md

---

## 2b. Tenant provisioning — follow the runbook, 100%

Whenever the task involves **provisioning a tenant for a new client** —
creating it, scoping its modules, wiring its domain, seeding its users, or
handing it over — **read and follow `TENANT_PROVISIONING.md` before doing
anything.** It is the single source of truth for that flow (owner decision
2026-08-17, written after the first single-module tenant exposed every gap
in the improvised process). Do not re-derive the steps from memory; if the
flow changes, update the runbook in the same piece of work.

---

## 3. Record identity — every record has a real ID

Every record this product creates — standard object or custom, and this
applies to every future object family too, not just the ten current ones —
gets a database-generated UUID (`id` column) the instant it's created. That
ID is the only reference contract that's ever safe to build on:

- **Create (Import)** never needs or accepts a client-supplied `id` — the ID
  doesn't exist yet. Creation resolves relationships by a business key
  instead (a name, a ref, an email) — see `REFERENCE_FIELDS` in
  `src/lib/import/registrySchema.ts` for the established pattern
  (`account_name`, `quote_ref`, ...).
- **Update, Delete, and any other API access** must always key off the real
  `id` — never a business key alone. A name/ref can collide, get renamed, or
  (critically in a multi-tenant system) coincidentally match a *different*
  tenant's differently-owned record; the UUID cannot. This is why Data
  Workbench's Update mode always requires a synthetic "Record ID" column
  (`ID_FIELD` in `DataWorkbenchClient.tsx`) that only an Export ever
  populates — a file for Update must come from a prior Export of real IDs,
  never be hand-typed from a business key.
- Every mutation query pairs the two: `.eq("id", x).eq("tenant_id",
  tenantId)`. The `tenant_id` filter is what stops a cross-tenant id from
  ever matching (see `MULTI_TENANT_GUARDRAILS.md`); matching by `id` rather
  than name/ref is what stops an update from silently landing on the wrong
  record when two records share a similar name.
- This also governs parent/child object families (e.g. Quote Lines, and any
  future one — account team, involved parties, ...): the child's own `id`
  is what its Update/Delete match on. A parent-referencing field like
  `quote_ref` is only ever used to *resolve the relationship at create
  time* — once a child record exists, its own ID is the contract, not the
  parent's ref.

---

## 3b. NEW OBJECT / NEW TABLE — wire every surface, not just the screen

> Owner instruction 2026-08-18, after employee custom fields shipped and were
> found to reach the app but not the API, MCP or half of Data Workbench.
> **Reaffirmed and expanded 2026-08-22 after the Products build: when the
> owner asks for a new object, executing this ENTIRE list is the task —
> without being asked for any individual step.** "Build X" always means
> "build X on every surface below." Work through it every single time a new
> object or a new tenant-scoped table is created — and again whenever an
> existing object gains a capability (a custom-data column, a new field
> family). An object that exists on one surface and is silently absent from
> the others is a defect, not a phase 2. If a point genuinely doesn't
> apply, say so explicitly in the PR/commit rather than leaving it
> unmentioned. The Products build (commit `ba5bcba`, 2026-08-22) is the
> reference implementation — when in doubt, mirror how products did it.

**1 — Database**
- [ ] `tenant_id uuid not null references tenants(id)` on the table.
- [ ] `enable row level security` **plus** an isolation policy, in the *same*
      tracked migration (`MULTI_TENANT_GUARDRAILS.md` has the template — and
      check the module's own convention first: WFM tables are select-only).
- [ ] `custom_data jsonb` if the object is user-facing at all — retrofitting
      it later means a second migration and a second round of wiring.
- [ ] The migration is a file in `supabase/migrations/`, numbered next, and
      added to PROJECT.md's operational ledger as **pending on both DBs**.
      Nothing auto-applies it (see that ledger); the owner runs it by hand.
- [ ] Because the owner applies SQL manually, **the code must degrade
      cleanly while the migration is pending** — a missing table (42P01)
      renders as an empty list / hidden module, never a crash.
- [ ] **Demo/sample data**: a `scripts/seed-<object>-demo.sql` seeding
      realistic rows for the `is_demo` tenant (idempotent, and it flips the
      module's feature flag on for demo tenants). Listed in the ledger next
      to its migration, marked "run AFTER <migration>".

**2 — Types & registry**
- [ ] Entity type in `src/lib/types.ts`.
- [ ] Business ref: table + prefix in `MASTER_REF_TABLES`
      (`src/lib/masterRef.ts`); the create route inserts via
      `insertWithMasterRef` so every record gets a `XXX-####` ref.
- [ ] `PilotObjectType` **and** the runtime `PILOT_OBJECT_TYPES` array in
      `src/lib/fieldRegistry.ts` — adding one without the other leaves the
      registry entry dead code (exactly the 2026-08-18 employee bug).
- [ ] `FIELD_REGISTRY` entry: sections + every standard field, with
      system-generated ids marked `locked/editable:false/exportOnly`.

**3 — Custom fields**
- [ ] `VALID_OBJECTS` in `src/app/api/settings/custom-fields/route.ts`.
- [ ] Tab in `src/app/(app)/settings/custom-fields/page.tsx`, carrying the
      `featureKey` of the module that owns the object.
- [ ] The object's PATCH route accepts a `cf_`-filtered `custom_data`.
- [ ] The detail screen mounts `ObjectSections` (exclude the keys the page
      hand-renders itself).

**3½ — App CRUD + screens** (mirror suppliers — the cleanest reference)
- [ ] `/api/<object>` (GET/POST) + `/api/<object>/[id]` (GET/PATCH/DELETE):
      `requireTenantUser()` first, explicit PATCH field allowlist,
      `diffForLog`/`logChange` on every mutation.
- [ ] List page (`requireWorkcenterView` + `requireFeature`, ListFilterBar,
      sortable columns, pager), detail page, create page. Routes in
      `ROUTES` (`src/lib/constants.ts`).
- [ ] Nav item in `NAV` (`constants.ts`) with `featureKey` +
      `workcenterKey`, placed in the section the owner's workcenter layout
      dictates; `WorkcenterKey` + catalog entry in `src/lib/workcenters.ts`
      so business roles can grant/deny it.
- [ ] Feature flag: `TenantFeatures` (`constants.ts`), a row in the admin
      `TenantEditor.tsx` FEATURES list, and `DEFAULT_FEATURES` in
      `NewTenantForm.tsx` (default **off** — modules are sold, not leaked).

**4 — Data Workbench — all three modes, not just import**
- [ ] `ImportObjectId` (`src/lib/import/types.ts`) + `REGISTRY_OBJECT_TYPE`
      / `REQUIRED_KEYS` / `OBJECT_META` (`registrySchema.ts`) +
      `OBJECT_ORDER` and its feature filter in `data-workbench/page.tsx`.
- [ ] Import route (`collectCustomData(values)` into the insert).
- [ ] Export route (`/api/export/<object>`), emitting the real `id` column.
- [ ] Update route (`/api/update/<object>`), matching on `id` only — never a
      business key (§3).
- [ ] The spec/template offers the tenant's `cf_` columns. For a static spec
      (users, employees) that means a `build…Spec(fieldConfig)` builder the
      DW page **and** the export/update routes all share — one source, or
      the three drift.
- [ ] Any mode you deliberately exclude is commented with why, in
      `DataWorkbenchClient.tsx`.

**5 — v1 API**
- [ ] `LIST_SOURCES` entry in `src/lib/api/listSources.ts` (field whitelist +
      tenant-scoped `load()`), which also makes it queryable by `/api/v1/ask`.
- [ ] `GET /api/v1/<object>` + `/[id]` routes via `authorizeApi` +
      `enrichedList`.
- [ ] Feature-flag check, so a tenant without the module gets 404, not data.
- [ ] `UNDOCUMENTED_ENDPOINTS` (or a full `EntityDef` in `API_ENTITIES`,
      which earns metadata + OpenAPI automatically).
- [ ] The `/api/v1` index listing, `SCOPABLE_OBJECTS` in `ApiKeysPanel.tsx`,
      and the endpoint table in Settings → General.
- [ ] **Personal or sensitive data → add it to `EXPLICIT_SCOPE_ONLY` in
      `api/v1/_auth.ts`.** Existing keys carry `objects: ["*"]`; without this
      a new endpoint silently widens every key already in the wild.
- [ ] **Internal-only columns stay internal**: any field that is margin,
      cost, or otherwise not for customers/integrations (like
      `products.cost_price`) is excluded from every API select — v1 routes
      AND the `LIST_SOURCES` load — with a comment saying it's deliberate.

**6 — MCP** — `list_<object>` / `get_<object>` in `mcp-server/mcp.json`, and
bump its `version`.

**7 — Cross-cutting app surfaces**
- [ ] Feature flag in `TenantFeatures` + the nav/workcenter gate (a tenant
      that didn't buy the module must not see the object anywhere).
- [ ] **An entry in `OBJECT_FEATURE` (`src/lib/objectFeatures.ts`)** — the one
      map that says which module owns which object. `authorizeApi()` reads it
      for every v1 endpoint and every Data Workbench route calls
      `assertObjectFeature()`, so this single line is what makes "must not see
      it anywhere" true on the API and bulk surfaces instead of only in the
      nav. `src/lib/objectFeatures.test.ts` fails the build if a new
      import/export/update route or v1 endpoint appears without one, and if a
      v1 route resolves its tenant any way other than `authorizeApi()`. Written
      2026-09-22 after snasquare — a tenant owning none of Cases, Contacts,
      Assets or Quotations — saw all four on its Account page, and the audit
      found the same hole on eleven v1 endpoints and forty-seven DW routes.
- [ ] Change history (`logChange` on create/update/delete) **and** the
      object's entry in the filter dropdown in
      `administration/change-history/ChangeHistoryClient.tsx`.
- [ ] Global search, if the object is something people look up by name:
      a `SEARCH_SPECS` spec in `src/lib/data/live.ts` **and**
      `SearchObjectType` + `SEARCH_OBJECTS` in `src/lib/globalSearch.ts`
      (featureKeys + workcenters on the spec, or search leaks the module).
- [ ] Advanced filtering / saved queries, if it has a list page.
- [ ] **Nova timeline** — `<NovaTimelineSlot objectType="…" objectId={id} />`
      before the closing tag of the detail page (it self-gates on Nova, so
      server pages need no theme logic), **plus** an entry in `OBJECTS` in
      `api/nova/comments/route.ts` (object_type → table) **and** in
      `LABEL`/`TABLE` in `api/nova/inbox/route.ts` **and** `ROUTE_FOR` in
      `NovaInbox.tsx` so a mention on it can be rendered AND clicked in the
      inbox. All four, or the object gets comments nobody can act on.
- [ ] ⌘K palette: a "New <object>" entry in `CREATE_ACTIONS`
      (`NovaPalette.tsx`), feature-gated like the nav item.

**7½ — Analytics & reporting**
- [ ] `AnalyticsMetricId` (`constants.ts`) + the totals count in
      `getAnalyticsDataLive` (`live.ts`, tolerating a missing table) + the
      matching key in `data/labels.ts`.
- [ ] Dashboard tile: `ANALYTICS_META` entry + a `renderWidget` case in
      `DashboardLayout.tsx`.
- [ ] Reports metric: `METRIC_META` in `ReportsClient.tsx` (feature +
      workcenter keys).

**7¾ — Cross-object integration** — an object that no other module can use
is a shelf ornament. Walk Sales (quotes/pipeline), Service, Marketing,
WFM and ask where this object plugs in; wire the touchpoints that make
sense now (e.g. products → a catalog tab in the quote form, with the
foreign id tenant-verified on the write routes per the guardrails) and
state the ones deliberately deferred in the commit.

**8 — Docs** — refresh the matching Drive guide in the same piece of work
(§9), and note in the commit which guide changed.

**9 — Prove it** — `npx tsc --noEmit` and `npx next build` both clean
before commit; the commit message reports the checklist including every
deliberate skip and the exact SQL files the owner must run.

---

## 3c. NEW OBJECT — ground rules for the experience (owner decision 2026-10-23)

> Owner, before the Sales Order build: "These rules apply when we build any new object." Section 3b says which
> surfaces to wire; this section says how the object must *feel* and *behave*. A design doc for a new object opens with
> "What is already there" (6c) and answers each rule below in one line; a rule that does not apply says why.

1. **Simple.** Few fields up front, sensible defaults, nothing the user does not need to decide.
2. **Ease of use.** The common path is a few taps; the same word means the same thing on every object (6b).
3. **Not crowded.** Labels, values and actions only; explanations behind the shared InfoTip. No running text.
4. **Collapsible and expandable.** Sections open and close and remember their state; long lists page; a big form or
   record splits into tabs (`useUrlTab`); a list shows a few rows plus "show all".
5. **Pricing choice.** Where an object carries prices, each document chooses **internal** pricing (the pricing engine and
   price lists, `priceDocumentLine`) or **external** pricing (entered by hand or supplied by the ERP, then read-only
   where the ERP owns it). One switch on the document, one line saying where each price came from.
6. **Documents and sending.** Every document object has a PDF and can be sent by email or WhatsApp from the record,
   through the existing senders (`resolveOutbound`, the WhatsApp identity), and logged. Related documents link both ways
   (quote to order, order to invoice), shown as one "Linked documents" strip.
7. **Document flow.** A record can be born from the places the business starts it: an incoming email (shared inbox), a
   lead, a deal, a standard quote or an earlier document. The source is stored (`source_*`) and shown.
8. **AI by default.** Assistant slider read access and the `create_record` confirm card (or a stated reason it is
   deferred in `src/lib/actions/registry.ts`), Talk to data (`LIST_SOURCES`), analytics tiles and reports, global search,
   ⌘K, briefing facts, guide-mode `data-guide` ids on every control. Not an afterthought phase.
9. **ERP integration.** Every object that has an ERP counterpart gets an entity row in the Integration middleware (Links,
   Mapping, Resync) and shows only the ERP id line on the record (`ExternalRecordSlot`). Replicated-in records are
   read-only here; records we send lock when the ERP accepts them. API and webhook only; no manual ERP steps.
10. **Change log.** Create, update and delete logged with `logChange`; the actor shown as the person's name; the object in
    the change-history filter; "via assistant / integration" where it applies.
11. **Types per object.** An object that businesses use in several ways has **document types** (for example several order
    types): each type carries its own numbering, default statuses, required fields, custom fields, **PDF design** and any
    other customer attribute that changes the behaviour. A type is data a workspace edits, never a code branch. Reuse the
    template mechanism of Standard Quote templates (`0054`) rather than inventing another.
12. **Show the data in a considered way.** The record page is not a column of stacked fields. It opens with a visual
    summary of what matters (state, progress, money, risk) that a person reads in seconds, and the detail sits behind it,
    expandable. Each new object proposes its visual and shows a mock-up before building (the Sales Order record
    page mock-up in `docs/design/sales-order.md` is the starting pattern).

**Definition of done for a new object:** the design doc answers all twelve, the 3b list is complete, and the screens are
checked at 375 px and on PC.

---

## 4. Do not hallucinate

Before writing ANY code, verify:
- **API routes** — only routes listed in `src/app/api/` exist. Do not invent paths.
- **DB columns** — check `src/lib/types.ts` for the actual column list before referencing a field.
- **Components** — confirm the file exists before importing it.
- **Extension points** — check `src/extensions/types.ts` before calling `ext.someMethod()`.
  If the method doesn't exist there yet, add it to `types.ts` + `_base/` first.

---

## 5. Project structure

```
src/
  app/              ← Next.js App Router pages and API routes
  components/       ← shared UI components (standard product only)
  extensions/       ← tenant extension layer (see section 1)
  lib/
    constants.ts    ← ALL magic strings, types, TenantFeatures, TenantConfig
    types.ts        ← DB entity types (Account, Contact, Asset, Quote, ...)
    tenant.ts       ← getTenant(), requireFeature(), Tenant type
    supabase-server.ts ← requireTenantUser(), createAdminSupabase(), checkAndDeductCredits()
    encryption.ts   ← AES-256-GCM field-level encryption for PII (server-only)
    data/live.ts    ← all Supabase read helpers (always decrypts PII before returning)
  extensions/       ← (see section 1)
```

---

## 6. Styling rules

- No hardcoded hex colours in components. Use CSS variables or the theme tokens defined in
  `src/app/globals.css` and Tailwind config.
- Dark sidebar gradient (all inner pages): `linear-gradient(180deg, #152233 0%, #0e1a28 100%)`
- Brand accent: configurable per tenant via `tenant.accent_color` — never hardcode `#F47C20`.

### 6b. Screen cleanliness — simple screens, explanations behind an "i" (owner decision 2026-10-20)

> Owner: "I don't want the screen filled with text. It has to be simple, with an 'i'
> for explanation. If a page is too big for the options, split it into multiple tabs.
> Check the layouts on PC and mobile." This applies to **every new or changed screen**,
> and is part of "done" for any UI work, the same as `tsc` and `next build`.

- **Show labels, values and actions — not paragraphs.** A screen carries no running
  explanatory text. What an option is for, how a rule works, why a number is what it is:
  that goes behind a small **"i"** icon next to the label (popover on desktop, tap-to-open
  bottom sheet on touch; keyboard- and screen-reader-accessible; two short sentences at
  most). Never print a hint line under every field.
- **What must stay visible** (never hide it behind an "i"): errors, blockers that stop a
  mistake ("no consent", "not ready to send"), the next step on an empty state, and
  anything the user must read before a destructive or outward-facing action.
- **Too many options → tabs.** More than about five option groups, more than roughly two
  screens of scroll, or two separate jobs on one page: split into 3–5 named tabs (use
  `useUrlTab` / `Tabs` from `src/components/ui`, so the tab survives a reload and a shared
  link). Do not invent a second tab pattern. Studio screens keep the left-panel layout; the
  panel's groups follow the same limits.
- **Check PC and mobile (375 px) before calling UI done**: one column under 900 px, the
  primary action in its one standard place (sticky bar on phones), tap targets at least
  44 px, no horizontal scroll, long lists show a few rows plus "show all".
- **One meaning per word.** Do not reuse a label for two different things (e.g. "Topic",
  "Engaged", "Quiet"), and use one vocabulary for "switched on" across screens.
- Use the shared **InfoTip** (`src/components/ui/InfoTip.tsx`) for every explanation: pass
  `info` to `Field`, `Card`, `OptionGroup`, `Opt`/`CheckOpt`, or `help` to the settings kit.
  The standard, the per-screen change list and the mock-up are in
  `docs/design/ux-simplification.md`. Do not hand-roll tooltips or add hint lines. Keep a
  screen's explanation texts in a `tips.ts` beside its lib and hold them to the limit
  (two sentences, 160 characters) with `tipTextProblems` in a test, as the newsletter and
  journey screens do.
- A new screen needs the how-to guide updated (`docs/guides/marketing-how-to.md` for the
  marketing screens) when its labels or tabs change; see section 9 for the Drive docs.

---

### 6c. Lean by default — one place, few options, nothing duplicated (owner decision 2026-10-22)

> Owner: "The Integration middleware is simple now. I need the same level of simplicity in the whole
> Settings tab: keep it simple, don't complicate, don't duplicate, keep it lean. It is a must to make
> the product easy to use and consistent across all objects. In marketing I see a lot of confusion."
> This is checked **before building anything**, not after. The Integration middleware page is the
> reference implementation; the audit and the cleanup list is `docs/design/settings-simplification.md`.

**Before you design or build any setting, screen or setup flow:**
1. **Look first.** Search `settingsMenu.ts`, the Settings pages, the object's own screens and the
   connector screens for something that already does the job. If it exists, extend it or point to it.
   A design doc for a new screen opens with "What is already there" (list the screens checked).
2. **One place per setting.** A setting lives on exactly one screen. Never repeat it on the object, in a
   connector, on a second Settings page or as a shortcut copy. Other places show the *result* (a status
   chip, an id line) and link to the one place.
3. **Few options, good defaults.** Show only what a user must decide. A default decides everything else;
   rarely-needed options sit behind one "More" or are not offered at all. If two options always move
   together, they are one option. Target: a settings panel fits on one phone screen without scrolling
   past about six controls; more than that is a smell and needs a reason in the design doc.
4. **One pattern per kind of thing.** A list of things = one table, a row opens a side panel (bottom sheet
   on phones), Save in the one standard place. A connection = a chip with Test / Edit / Disconnect. A
   choice that has a target = a two-column mapping. Do not invent a new layout for a thing that already
   has a pattern. Same word, same meaning, same place on every object (6b, "one meaning per word").
5. **No blocks per variant.** Do not build one card or section per activity, status, object or channel when
   a single table with a row each does it.
6. **Marketing setup is held to the same bar:** a studio or program asks for the minimum to start (a
   sensible default for everything else) and shows its next step; consent, topics, scoring and hand-over
   each have one home.
7. **Live clients are not an exception.** Owner decision 2026-10-22: simplifying a screen that Vikas or BIM use is fine; lean design wins over keeping an old layout. No flag or visual-parity sign-off is needed for a settings or setup cleanup. Keep every capability reachable (nothing is removed that a client depends on without a new home), and note in the commit which live-client screens changed.

**Definition of done for any settings/setup UI:** the design doc names what it replaced or reused, the
duplicate count is zero, the option count is justified, and `docs/design/settings-simplification.md` is
updated if the change adds, merges or removes a setting.

## 7. Security rules

- PII fields (phone, email, GSTIN on accounts; phone, email on contacts) are encrypted at rest
  via `src/lib/encryption.ts`. All writes must go through `encrypt()`, all reads through
  `decryptAccount()` / `decryptContact()`. Never store plaintext PII.
- Never expose `SUPABASE_SERVICE_ROLE_KEY` or `FIELD_ENCRYPTION_KEY` to the client bundle.
- `src/lib/encryption.ts` has `"server-only"` at the top — do not import it from client components.

---

## 8. What NOT to do

- Do not add `console.log` — use `console.error` only for genuine errors.
- Do not hardcode tenant slugs or names in standard product files (see section 1).
- Do not add npm packages without checking if the functionality already exists.
- Do not modify `tenants.config` shape without updating `TenantConfig` in `constants.ts`.
- Do not write comments explaining what code does — only add comments for non-obvious WHY.
- Do not create new API routes that duplicate existing ones.

---

## 9. Documentation maintenance — KEEP THE GOOGLE DRIVE DOCS CURRENT

There is a **user-facing documentation set** in Google Drive, folder
**"BPMSquare Documentation"**
(https://drive.google.com/drive/folders/1vogZwPOvllisA5enJUBdC_Ea1lUiLsz9):

- **BPMSquare — Sales Cloud Guide** — Accounts, Contacts, Quotations, Standard Quotes, Pipeline, Invoices
- **BPMSquare — Service Cloud Guide** — Cases, Inspection Reports, AMC, Work Orders, Dispatch, Technicians, master data
- **BPMSquare — Workforce Management (WFM) Guide** — punch app, roster, leave, overtime, monthly summary + setup
- **BPMSquare — Marketing Guide** — Campaigns, Segmentation, Leads, Partners
- **BPMSquare — Admin & Setup Guide** — tenancy, users/roles, settings, Data Workbench, change history, integrations
- **BPMSquare REST API — Integration Guide** — v1 API: scoped keys, enriched queries, OpenAPI, change feed, webhooks, `/ask`
- **How to Use BPMSquare.pptx** — overview deck

**The rule:** whenever a change ships that alters user-visible behaviour a guide
describes — a new/changed module, field, status flow, WFM/quote/marketing rule,
a new API endpoint or auth change, a settings/permission change — **update the
matching Drive doc in the same piece of work, and note it in the PR/commit.**
Docs drifting from the product is a defect, not a nice-to-have.

Mechanics / caveats when updating these:
- The Drive tools available here can **create** a doc and change its title/parent,
  but **cannot edit a doc's body in place**. To refresh a guide, regenerate its
  HTML and create a new revision, or hand the updated file to the user — do not
  silently let it go stale because in-place edit isn't available.
- The API guide has an always-current machine counterpart: `GET /api/v1/openapi.json`
  (generated from `src/lib/api/openapi.ts`) and the self-describing `GET /api/v1`
  index. When the API changes, those update automatically — the Drive API guide is
  the human-readable snapshot that still needs a manual refresh.
- Each guide carries a "Snapshot &lt;date&gt;" line — bump it when you refresh.

---

## 10. BPMSquare Nova — the Business OS. Rollout doctrine (owner decisions 2026-08-19)

The "2050" experience has a FINAL name: **BPMSquare Nova — the Business
OS** (owner decision 2026-08-19). Nova is the product's Lightning/Fiori —
an AI-first, keyboard-first, collaborative experience layer positioned
beyond "CRM". User-facing labels say Nova; the feature flag stays
`next_experience` and the theme value stays `nextgen2` (code-level names
are frozen so branding never causes churn). The candidate pillars, in intended order:
command palette (⌘K does everything), AI record creation (paste/forward
anything → drafted record, reusing the DW extraction engine), record
timeline + comments + inbox, feel layer (undo-toasts, optimistic saves,
skeletons, presence).

**The three unbreakable rules of this program:**

1. **Nothing experimental can reach an existing client.** Every Next
   Experience surface is gated on `features.next_experience` — a
   **platform-admin-only** flag (set in /admin/tenants, never by a
   workspace admin), default off, missing-key = false. The 3-layer theme
   option only appears in a tenant's Settings when the flag is on, and
   `useIsNextgen3Layer()` requires the flag too, so even a stale stored
   theme value renders as plain nextgen. New Next Experience code must
   hang off this same gate (or a narrower one) — never ungated.

2. **Step by step, confirmed before the next.** One capability at a time:
   build → demo tenant → the owner personally validates → only then the
   next piece. Never ship the whole remodel at once, and never widen the
   flag to a client tenant without the owner's explicit go.

3. **The bar is enterprise.** This will be presented to enterprises — every
   piece must hold a rich, modern, considered feel (SVG-only iconography,
   both color modes, mobile-fit, reduced-motion respected, real empty
   states). If a piece looks like "old CRM", it isn't done.

### 10a. Account 360 — the card contract (owner decision 2026-08-19)

Account 360 is a Nova side drawer holding everything about one account:
a health rating, what to do next, then one card per dimension, then the
tenant's own external sources. Its point is that **a card is data, not a
component** — `Account360Card` (`src/lib/account360/types.ts`) is the only
shape the drawer knows how to draw, so the renderer never grows a branch
per card.

Adding a **built-in** card:
1. Build it in `buildAccount360()` (`src/lib/account360/server.ts`) and add
   its id to `BUILTIN_CARD_IDS` — that array IS the default order.
2. Add it to `BUILTINS` in `settings/account-360/Account360Client.tsx` and
   to `CARD_IDS` in `api/settings/account-360/route.ts`, or a tenant can
   neither hide nor reorder it.

Adding an **external** source is not a code change at all — Settings →
Account 360 → Add a source (URL + optional auth header + JSON paths), held
in `config.account_360.sources`. Two rules that must not be relaxed:
- The URL is tenant-supplied and fetched by OUR server, so every fetch goes
  through `assertSafeSourceUrl()` (https only, no private/loopback/link-local
  address, DNS resolved and re-checked, redirects refused not followed). Any
  future server-side fetch of a tenant-supplied URL uses that same function.
- `auth_value` is a credential: admin-only on both GET and PUT of the
  settings route, and stripped in `redactTenantForRole()` so it never
  reaches a non-admin's client bundle. A blank value on save means
  "unchanged", never "clear".

The rating (`src/lib/account360/rating.ts`) is deliberately **not** an AI
call — a number a rep is told to act on has to be explainable and stable
across reloads, so it's a weighted rubric that returns its own working.
The same goes for the suggestions today. AI may later rewrite the
suggestion *text*, but never the score.
