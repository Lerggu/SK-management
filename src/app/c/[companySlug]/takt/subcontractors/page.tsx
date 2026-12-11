import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { subcontractorService } from "@/modules/subcontractors/service";
import { hasPermission } from "@/platform/authz";
import { ActionButton, ActionForm, SelectField, SubmitButton, TextField } from "@/ui/components/form";
import { EmptyState, PageHeader, Section } from "@/ui/components/page";
import { loadOr404, requireCompanyContext } from "@/app/_lib/context";
import { archiveSubcontractorAction, createSubcontractorAction, linkMemberAction, updateSubcontractorAction } from "./actions";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("subcontractors"))("title") };
}

/** Subcontractor register (ADR 0039): companies, their portal users and activity counts. */
export default async function SubcontractorsPage({ params }: { params: Promise<{ companySlug: string }> }) {
  const { companySlug } = await params;
  const ctx = await requireCompanyContext(companySlug);
  const t = await getTranslations("subcontractors");
  const list = await loadOr404(subcontractorService.list(ctx));
  const canEdit = hasPermission(ctx, "takt.manage") || [...ctx.projectGrants.values()].some((g) => g.has("takt.manage"));
  const canLink = hasPermission(ctx, "company.members.manage");
  const members = canLink ? await subcontractorService.linkableMembers(ctx) : [];
  const options = list.map((s) => ({ value: s.id, label: s.name }));
  return (
    <>
      <PageHeader title={t("title")} description={t("intro")} backHref={`/c/${companySlug}/takt`} backLabel={t("back")} />
      <div className="space-y-4">
        <Section title={t("register")}>
          {list.length === 0 ? (
            <EmptyState>{t("empty")}</EmptyState>
          ) : (
            <ul className="divide-y" data-testid="subcontractors">
              {list.map((s) => (
                <li key={s.id} className="py-3" data-subcontractor={s.name}>
                  <div className="flex flex-wrap items-baseline justify-between gap-2">
                    <p className="font-medium">
                      {s.name}
                      {s.businessId ? <span className="ml-2 text-sm text-muted-foreground">{s.businessId}</span> : null}
                    </p>
                    <span className="text-sm text-muted-foreground">{t("activityCount", { count: s.activityCount })}</span>
                  </div>
                  <p className="text-sm text-muted-foreground">{s.members.length ? s.members.map((m) => m.name ?? m.email).join(", ") : t("noMembers")}</p>
                  {canEdit && (
                    <details className="mt-2 rounded-lg border p-2">
                      <summary className="flex min-h-11 cursor-pointer items-center text-sm font-medium md:min-h-8">{t("edit")}</summary>
                      <ActionForm action={updateSubcontractorAction.bind(null, companySlug, s.id)} showSuccess className="mt-2 grid gap-2 sm:grid-cols-3">
                        <TextField name="name" label={t("name")} defaultValue={s.name} required />
                        <TextField name="businessId" label={t("businessId")} defaultValue={s.businessId} />
                        <TextField name="notes" label={t("notes")} defaultValue={s.notes} />
                        <SubmitButton className="sm:col-span-3">{t("save")}</SubmitButton>
                      </ActionForm>
                      <ActionButton action={archiveSubcontractorAction.bind(null, companySlug, s.id)} confirm={t("archiveConfirm")} className="mt-2">
                        {t("archive")}
                      </ActionButton>
                    </details>
                  )}
                </li>
              ))}
            </ul>
          )}
        </Section>

        {canEdit && (
          <Section title={t("new")}>
            <ActionForm action={createSubcontractorAction.bind(null, companySlug)} showSuccess className="grid max-w-2xl gap-2 sm:grid-cols-3" data-testid="subcontractor-form">
              <TextField name="name" label={t("name")} required />
              <TextField name="businessId" label={t("businessId")} />
              <TextField name="notes" label={t("notes")} />
              <SubmitButton className="sm:col-span-3">{t("create")}</SubmitButton>
            </ActionForm>
          </Section>
        )}

        {canLink && (
          <Section title={t("users")}>
            <p className="mb-3 text-sm text-muted-foreground">{t("usersHint")}</p>
            {members.length === 0 ? (
              <EmptyState>{t("noUsers")}</EmptyState>
            ) : (
              <ul className="divide-y" data-testid="subcontractor-users">
                {members.map((m) => (
                  <li key={m.membershipId} className="py-2" data-member={m.email}>
                    <ActionForm action={linkMemberAction.bind(null, companySlug, m.membershipId)} showSuccess className="grid gap-2 sm:grid-cols-[1fr_16rem_auto] sm:items-end">
                      <div className="text-sm">
                        <p className="font-medium">{m.name ?? m.email}</p>
                        <p className="text-muted-foreground">{[m.email, m.organization].filter(Boolean).join(" · ")}</p>
                      </div>
                      <SelectField name="subcontractorId" label={t("represents")} options={options} defaultValue={m.subcontractorId ?? ""} placeholder={t("none")} />
                      <SubmitButton variant="outline">{t("save")}</SubmitButton>
                    </ActionForm>
                  </li>
                ))}
              </ul>
            )}
          </Section>
        )}
      </div>
    </>
  );
}
