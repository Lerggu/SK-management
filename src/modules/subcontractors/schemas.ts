import { z } from "zod";
import { optionalText, optionalUuid, text } from "@/platform/http/validation";

export const subcontractorSchema = z.object({
  name: text(160),
  businessId: optionalText(20),
  notes: optionalText(1000),
});
export type SubcontractorInput = z.input<typeof subcontractorSchema>;

export const linkSchema = z.object({ subcontractorId: optionalUuid() });
export type LinkInput = z.input<typeof linkSchema>;

export const reportDoneSchema = z.object({ note: optionalText(1000) });
export type ReportDoneInput = z.input<typeof reportDoneSchema>;
