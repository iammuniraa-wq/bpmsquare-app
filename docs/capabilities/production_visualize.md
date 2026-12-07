# production_visualize
status: experimental
plain: See the production orders read back from Dynamics 365 Finance & Operations: a list to pick an order, a picture of the chosen order with its exact D365 status and route jobs, and an optional 3D shop floor of the casting beds.
rules:
- Read only: nothing here is written back to Dynamics 365.
- The data is a copy as of the last read on the Integration middleware page, and every screen says when that was.
- The status shown is the word Dynamics 365 holds for the order, not a renamed one.
- Switched on per workspace by a platform admin; until then there is no menu item.
