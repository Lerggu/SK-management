import type { Metadata } from "next";
import { getFormatter, getTranslations } from "next-intl/server";
import { profileService } from "@/modules/identity/service";
import { findExternalSignInUser } from "@/modules/identity/email-sign-in";
import { ActionForm, SelectField, SubmitButton, TextField } from "@/ui/components/form";
import { PageHeader } from "@/ui/components/page";
import { getLocale, requireCompanyContext, requireUserContext } from "@/app/_lib/context";
import { updateProfileAction } from "./actions";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("profile"))("title") };
}

/** "Oma profiili": the person edits the details given at registration (ADR 0030). */
export default async function ProfilePage({ params }: { params: Promise<{ companySlug: string }> }) {
  const { companySlug } = await params;
  await requireCompanyContext(companySlug);
  const uctx = await requireUserContext();
  const [t, tw, format, profile, locale, external] = await Promise.all([
    getTranslations("profile"),
    getTranslations("welcome"),
    getFormatter(),
    profileService.getProfile(uctx),
    getLocale(),
    findExternalSignInUser(uctx.user.email),
  ]);
  return (
    <>
      <PageHeader
        title={t("title")}
        description={
          <>
            <p>{t("intro", { email: profile.email })}</p>
            {profile.registeredAt && <p>{t("registered", { date: format.dateTime(profile.registeredAt, { dateStyle: "medium", timeZone: "Europe/Helsinki" }) })}</p>}
          </>
        }
      />
      <div className="max-w-xl rounded-xl border bg-card p-4 md:p-5">
        <ActionForm action={updateProfileAction} showSuccess data-testid="profile-form">
          <TextField name="name" label={tw("name")} defaultValue={profile.name} required autoComplete="name" />
          <TextField name="phone" label={tw("phone")} defaultValue={profile.phone} type="tel" inputMode="tel" autoComplete="tel" hint={tw("phoneHint")} />
          <TextField name="organization" label={external ? t("organizationExternal") : tw("organization")} defaultValue={profile.organization} required={Boolean(external)} autoComplete="organization" />
          <TextField name="jobTitle" label={tw("jobTitle")} defaultValue={profile.jobTitle} autoComplete="organization-title" />
          <SelectField name="locale" label={tw("language")} defaultValue={profile.locale ?? locale} options={[{ value: "fi", label: "Suomi" }, { value: "en", label: "English" }]} />
          <SubmitButton className="w-full sm:w-auto">{t("submit")}</SubmitButton>
        </ActionForm>
      </div>
    </>
  );
}
