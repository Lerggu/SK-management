# ADR 0039 — Subcontractor task list

- Status: Accepted (2026-12-11).
- **Background:** the role journeys (ADR 0037) left the subcontractor task list open: "there is no link between a takt activity and a subcontractor party yet". The owner said "aloita vaan" for the roadmap items awaiting a decision (2026-12-06) and "do everything automatically" (2026-12-11). Claude chose the model below and told the owner it would be used unless they objected.

## Decision

### Model (migration `20261211120000_subcontractor_tasks`)
- **`subcontractors`** is the company's register of subcontractor companies:
  - fields: name (unique among active ones, case-insensitively), business ID and notes;
  - row-level security applies (ADR 0022).
- **`company_memberships.subcontractor_id`** records the subcontractor that an external member with the Subcontractor role represents. One subcontractor can have several users.
- **`takt_activities.subcontractor_id`** names the subcontractor that does the activity. With it come the subcontractor's acknowledgements:
  - `sub_accepted_at`/`_by`;
  - `sub_done_reported_at`/`_by`;
  - `sub_done_note`.

  A CHECK enforces two rules: an acknowledgement needs an assigned subcontractor, and "done" needs "accepted" first.
- Composite foreign keys keep every link inside the company.

### Flow and access (no permission changes)
- **Register:** `takt.manage` keeps it. Viewing needs `takt.view` or `company.members.manage`.
- **Linking users:** `company.members.manage` links a Subcontractor-role member to a subcontractor.
- **Assigning activities:** on the activity page `takt.manage` names the subcontractor. A new subcontractor starts the acknowledgements over.
- **Portal (`portal.subcontractor`):** the "Omat tehtävät" section lists only the activities of the member's own subcontractor. It shows the planned dates (baseline, else the open version), the progress and the acknowledgements. The subcontractor can:
  - *Kuittaa vastaanotetuksi* (accept the activity);
  - *Ilmoita valmiiksi* (report it done, with an optional note). This also accepts the activity if it was not accepted yet.

  Another subcontractor's activity does not exist for the member (404).
- **Progress stays with the site:** reporting done does not change progress. The supervisor still records it as before, and sees the acknowledgement on the activity page.
- **Audit:**
  - `subcontractor.create|update|archive|link_member`;
  - `takt_activity.subcontractor|sub_accept|sub_done`.

## Consequences
- The two acknowledgements are the only takt writes open to external members. The external-boundary suite allows them for the Subcontractor role only, and every new method has a tenant-isolation case.
- The demo has Aliurakka Demo Oy, linked to `subcontractor@example.com`. It does the testing and commissioning activities (TS) of Data Hall A; one of them is reported done and one is accepted.
- **Not done:**
  - no notifications to the subcontractor when an activity is assigned;
  - no subcontractor-level view of crews or hours.
