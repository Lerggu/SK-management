# ADR 0030 — Personal extra permissions and the registration form

- Status: Accepted (owner request, 2026-11-18).
- The owner asked for three things:
  - extra permissions defined per user, including for external users who have registered;
  - a registration form for invited people, if one did not exist (it did not).

## Decision

### Personal extra permissions (`membership_permissions`)
- **What:** capabilities given to one member on top of their roles.
  - Managed in *Asetukset → Käyttäjät → henkilö → Lisäoikeudet*.
  - Needs `company.roles.manage`.
  - Audited as `membership.permissions_update`.
- **Resolution:** `resolvePermissions` adds the extras like a role. Every check uses them, including:
  - the request context;
  - notification recipients (deviations, serious incidents);
  - the last-admin rule.
- **External members:** never receive sensitive or company-wide capabilities. This is enforced twice: by the service when saving, and by `resolvePermissions`.
  - The page offers external members only allowed ones.
  - Portal capabilities stay with external roles, so they are never extras.
  - Extras never make a member external and never widen project access.
- **Members list:**
  - external users are marked;
  - the details they gave at registration (organisation, title, phone) are shown;
  - the number of extra permissions is shown.

### Registration form (`/welcome`)
- **When:** an invited person who has not registered is sent to the form on their first sign-in. This happens on `/`, the company picker and every company page.
- **Fields:**
  - name (prefilled);
  - phone (optional, format checked);
  - organisation (required for external users: "the company you represent");
  - job title;
  - language;
  - acceptance of a short notice on how their data is used (required).
- **Validation:** all errors are reported together.
- **Storage:** stored on the user (`phone`, `organization`, `job_title`, `registered_at`, `privacy_accepted_at`).
- **Audit:** `user.register`, with the phone masked.
- **Existing users:** people who had already signed in, or had an active membership, were marked registered by the migration, so the form is only for new invitees. Seeded demo users are registered.

### Addendum 2026-11-18: invitation with projects, portal guard
- **Projects in the invitation:** the invite form can choose projects (optional). The person is added to them in the same transaction, with an external role if one was chosen (otherwise the first role); each assignment is audited as `project_member.assign`. Only open projects of the company in which the inviter has `project.members.manage` are offered and accepted.
- **No projects flag:** an external member with no projects gets a "Ei projekteja" badge on the members page, and the empty portal tells the person to ask the inviter for access.
- **Portal guard:** external members are kept in the portal by a client-side guard on the browser's real path, plus a page-level redirect on the dashboard. The earlier layout `redirect()` relied on the request path header, which is stale during a redirect chain (registration → `/` → dashboard → portal) and is not re-run on client-side navigation; that left new external users on a blank page. Services still enforce access on the server.

### Addendum 2026-12-06: "Oma profiili"
- **Where:** `/c/<yritys>/profile`, opened from the name at the bottom of the sidebar (desktop) or *Lisää → Oma profiili* (phones). External members may open it too (`profile` is an allowed external section).
- **What:** the same fields as the registration form (name, phone, organisation, job title, language). The privacy notice is not asked again; `registered_at` and `privacy_accepted_at` stay unchanged. The e-mail address (sign-in identity) is shown but cannot be changed.
- **Rules:** `profileService.updateProfile` uses the registration schema without the acceptance; external users still cannot leave the organisation empty. Only a registered person can edit (`profile.notRegistered` otherwise). A changed language also sets the language cookie.
- **Audit:** `user.profile_update` with only the changed fields; the phone is masked. Saving unchanged details writes no event.

## Consequences
- **The data notice is a short summary.** A full privacy notice document from the company can be linked from it later.
- **The profile can be edited afterwards** on the "Oma profiili" page (addendum 2026-12-06).
