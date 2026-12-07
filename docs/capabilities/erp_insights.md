# erp_insights
status: live
plain: D365 insights. Production orders and project item requirements are read back from Finance & Operations into BPMSquare, read only, for the contract projects that are linked to an F&O project id. Home dashboard blocks show orders by status, late orders and what is requested against what is in production, and Talk to data answers questions about them. Only live data is copied: open orders, orders on live projects and finished orders of the last 12 months.
rules:
- It needs Contract projects and a connected Finance & Operations, and is switched on per workspace by the platform admin; with it off nothing changes on any screen.
- Nothing is ever written to the ERP. The data is a copy as of its last read, and every block and answer says when that was.
- The read is set up and run on the Integration middleware page (Links, Resync, schedule); no other screen has a sync setting.
- No cost, price or margin is read or stored; project finance owns money.
- A figure that has not been read yet says Not connected with one next step; it is never shown as 0.
