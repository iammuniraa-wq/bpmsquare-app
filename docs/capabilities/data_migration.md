# data_migration
status: experimental
plain: Migration. Moves a company's data from an old Dynamics system (AX 2009, AX 2012, NAV, Business Central on-premises, GP or files) into Dynamics 365 Finance and Operations or Business Central, with a test run, matching totals and a sign-off before the final load.
rules:
- A platform admin switches it on in the tenant editor; with the flag off there is no menu entry, screen or scheduled work, and every migration address answers 404.
- Only a workspace admin can use it, even with the flag on.
- The records are a client's ledger in transit: they are not in the standard API, the MCP server, the Data Workbench, global search or Talk to data, and the AI assistant does not read them.
- Connection secrets and the bridge token are stored sealed or hashed and are never shown again; clearing a project removes the copied rows and secrets and keeps the runs and totals as proof.
- A final load needs a sign-off, and a sign-off needs a clean test run whose totals all match.
