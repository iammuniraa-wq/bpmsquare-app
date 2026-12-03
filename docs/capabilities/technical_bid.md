# technical_bid
status: experimental
plain: The technical bid on a tender. The team says what the client asks for (technical, commercial or both), lists the requirements with owners and due dates, splits the client's documents into work, and checks the technical envelope before it is sent.
rules:
- It exists only inside GCC tender deals and needs that module; with it switched on, a tender where nobody has chosen the kind of bid behaves as before.
- A simple bid shows requirements and submission; a complex one adds the bid breakdown, schedule and resources and internal review.
- AI reading of the client's documents is off for each tender until the deal owner or a workspace admin allows it, needs the AI assistant and counts against its monthly allowance. It only suggests; a person accepts.
- Drawings, pictures and files that are too big are listed but not read, and a file that cannot be read is shown as such.
- Sending a technical bid is blocked while a mandatory requirement is open or attached files were not checked for prices, unless the deal owner or a workspace admin records why.
- Reading from outside is through a key that names tenders: requirements, bid actions, document details, schedule, reviews and readiness. The files themselves and internal amounts are never given out.
- There is no assembled technical bid PDF, no zip expansion or scanning of images, no automatic comparison of change requests, no Primavera file import and no per-type template yet.
- There is no screen to set up custom fields, and nothing from it appears in global search, record comments or analytics tiles.
- The flag is set by a platform admin; a workspace without it sees nothing new.
