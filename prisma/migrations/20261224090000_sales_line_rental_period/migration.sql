-- Rental period on a sales document line (owner request 2026-12-24).
ALTER TABLE "sales_document_lines" ADD COLUMN "rental_start" DATE,
ADD COLUMN "rental_end" DATE;
