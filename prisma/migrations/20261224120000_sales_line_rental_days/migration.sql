-- Rental days as a billing multiplier (owner decision 2026-12-24): the quantity stays the
-- number of items and the unit price is the daily rent, so the amount of a rental line is
-- quantity × rental days × unit price. Lines saved before this keep NULL and their amounts.
ALTER TABLE "sales_document_lines" ADD COLUMN "rental_days" INTEGER;

ALTER TABLE sales_document_lines
  ADD CONSTRAINT sales_document_lines_rental_days CHECK (
    rental_days IS NULL OR (rental_start IS NOT NULL AND rental_end IS NOT NULL AND rental_days = (rental_end - rental_start) + 1 AND rental_days > 0)
  );

ALTER TABLE sales_document_lines DROP CONSTRAINT sales_document_lines_amount;
ALTER TABLE sales_document_lines
  ADD CONSTRAINT sales_document_lines_amount CHECK (amount = round(quantity * COALESCE(rental_days, 1) * unit_price * (1 - discount_pct / 100), 2));
