"use server";

import { cookies } from "next/headers";
import { revalidatePath } from "next/cache";
import { profileService, type ProfileInput } from "@/modules/identity/service";
import { formInput, runAction, type ActionState } from "@/app/_lib/action";
import { requireUserContext } from "@/app/_lib/context";
import { LOCALE_COOKIE } from "@/platform/i18n/config";

export async function updateProfileAction(_: ActionState | null, formData: FormData): Promise<ActionState> {
  const uctx = await requireUserContext();
  return runAction(formData, async () => {
    const { locale } = await profileService.updateProfile(uctx, formInput<ProfileInput>(formData));
    // The chosen language applies right away, as with the language switch in the menu.
    (await cookies()).set(LOCALE_COOKIE, locale, { path: "/", sameSite: "lax", maxAge: 60 * 60 * 24 * 365 });
    revalidatePath("/c", "layout");
  });
}
