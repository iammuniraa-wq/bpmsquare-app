# production_plan
status: experimental
plain: Plan the factory's casting on a board: casting tables and hollow-core lines down the side, working days across, and the pieces of released drawings placed on them. The working week is then released to Dynamics 365 as production orders, one per planned piece.
rules:
- A piece can be planned only while its drawing revision is released and no approval on it is pending or rejected.
- A casting table takes the element types it lists and as many castings a day as it is set to (one by default); hours are information and never a limit.
- A hollow-core line is filled by length (125 m by default) and holds one thickness and one strand pattern a day; projects may share a line.
- Nothing is placed on a day that has passed, a closed day, or a day the mould is down; a cast piece never moves; a closed project takes nothing.
- Releasing marks the pieces released; while the production order call to Dynamics 365 is not connected they wait there, and the screen says so.
- Switched on per workspace by a platform admin; until then there is no menu item.
