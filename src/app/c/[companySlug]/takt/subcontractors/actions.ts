"use server";

import { revalidatePath } from "next/cache";
import { subcontractorService, subcontractorTaskService } from "@/modules/subcontractors/service";
import type { SubcontractorInput } from "@/modules/subcontractors/schemas";
import { formInput, runAction, type ActionState } from "@/app/_lib/action";
import { requireCompanyContext } from "@/app/_lib/context";

const refresh = (slug: string) => {
  revalidatePath(`/c/${slug}/takt`, "layout");
  revalidatePath(`/c/${slug}/portal`, "layout");
};
const str = (formData: FormData, key: string) => {
  const v = formData.get(key);
  return typeof v === "string" ? v : "";
};

export async function createSubcontractorAction(slug: string, _: ActionState | null, formData: FormData): Promise<ActionState> {
  const ctx = await requireCompanyContext(slug);
  const r = await runAction(formData, () => subcontractorService.create(ctx, formInput<SubcontractorInput>(formData)).then(() => undefined));
  refresh(slug);
  return r;
}

export async function updateSubcontractorAction(slug: string, id: string, _: ActionState | null, formData: FormData): Promise<ActionState> {
  const ctx = await requireCompanyContext(slug);
  const r = await runAction(formData, () => subcontractorService.update(ctx, id, formInput<SubcontractorInput>(formData)).then(() => undefined));
  refresh(slug);
  return r;
}

export async function archiveSubcontractorAction(slug: string, id: string, _: ActionState | null, formData: FormData): Promise<ActionState> {
  const ctx = await requireCompanyContext(slug);
  const r = await runAction(formData, () => subcontractorService.archive(ctx, id).then(() => undefined));
  refresh(slug);
  return r;
}

export async function linkMemberAction(slug: string, membershipId: string, _: ActionState | null, formData: FormData): Promise<ActionState> {
  const ctx = await requireCompanyContext(slug);
  const r = await runAction(formData, () => subcontractorService.linkMember(ctx, membershipId, { subcontractorId: str(formData, "subcontractorId") }).then(() => undefined));
  refresh(slug);
  return r;
}

export async function assignActivityAction(slug: string, activityId: string, _: ActionState | null, formData: FormData): Promise<ActionState> {
  const ctx = await requireCompanyContext(slug);
  const r = await runAction(formData, () => subcontractorService.assignActivity(ctx, activityId, { subcontractorId: str(formData, "subcontractorId") }).then(() => undefined));
  refresh(slug);
  return r;
}

export async function acceptTaskAction(slug: string, activityId: string, _: ActionState | null, formData: FormData): Promise<ActionState> {
  const ctx = await requireCompanyContext(slug);
  const r = await runAction(formData, () => subcontractorTaskService.accept(ctx, activityId).then(() => undefined));
  refresh(slug);
  return r;
}

export async function reportTaskDoneAction(slug: string, activityId: string, _: ActionState | null, formData: FormData): Promise<ActionState> {
  const ctx = await requireCompanyContext(slug);
  const r = await runAction(formData, () => subcontractorTaskService.reportDone(ctx, activityId, { note: str(formData, "note") }).then(() => undefined));
  refresh(slug);
  return r;
}
