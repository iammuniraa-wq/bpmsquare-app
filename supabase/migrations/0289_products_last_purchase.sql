-- 0289: the last purchase price of a product, beside its cost.
--
-- The Dynamics 365 product sync now sets products.cost_price to what the item is issued from stock at (the cost F&O puts on a production
-- order) and keeps the newest purchase price apart, in these two columns. An estimate uses the cost and only warns when the last purchase is
-- more than 5% above it (src/lib/estimator/productRates.ts).
--
-- Internal like cost_price: not in any v1 or MCP select, and stripped from the change feed (src/lib/api/changeFeedScope.ts). No new table,
-- RLS unchanged. Additive and idempotent; hand-applied by the owner. The code works without it: the sync then keeps no purchase price and the
-- estimate shows no warning.

alter table products add column if not exists last_purchase_price numeric(14,4);
alter table products add column if not exists last_purchase_on date;

comment on column products.last_purchase_price is 'Newest purchase price in the product''s own unit, from the ERP. Internal: never sent to customers or integrations.';
comment on column products.last_purchase_on is 'Date of that purchase (requested delivery date of the order line).';
