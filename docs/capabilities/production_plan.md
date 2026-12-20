# production_plan
status: experimental
plain: Plan the factory's casting on a board: moulds down the side, working days across, and the pieces of released drawings placed on them. The week is then released to Dynamics 365 as production orders, one per planned piece.
rules:
- A piece can be planned only while its drawing revision is released and no approval on it is pending or rejected.
- A mould takes the element types it lists, and no more pieces a day than its hours allow.
- Releasing marks the pieces released; while the production order call to Dynamics 365 is not connected they wait there, and the screen says so.
- Switched on per workspace by a platform admin; until then there is no menu item.
