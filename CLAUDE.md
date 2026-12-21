# PRAISE: guide for developers and AI assistants

PRAISE (Program on Awards and Incentives for Service Excellence) is the awards and incentives
system of DOH-MTRC (Malinao Treatment and Rehabilitation Center). It handles nominations,
Secretariat validation, Committee screening, endorsement, Chief of Hospital (COH) approval,
conferment records and reports.

**Read this file before changing anything.** Many behaviours that look like bugs are rules the
client decided on purpose (see "Client rules"). Do not "fix" them without written approval from
the client (the MTRC PRAISE Secretariat / Chief of Hospital).

Background documents:
- `PRAISE_PROCESS_FLOW.md`: full process flow, awards, tables and page status. Keep it in step
  with this file. If the two ever disagree, this file wins and the other should be fixed.
- `backend/MIGRATION_README.md`: how PRAISE was merged into the EMIS database, and how to roll back.

## Stack

- **Frontend** (`frontend/`): React 19 + Vite, JavaScript (no TypeScript), **Ant Design v6**
  (`antd`, `@ant-design/icons`), react-router-dom. No Tailwind or other UI libraries.
  Folders: `src/pages`, `src/components`, `src/layouts`, `src/hooks`, `src/services/api.js`
  (all API calls), `src/utils`, `src/config/navigation.js` (menu + permissions per page).
- **Backend** (`backend/`): Node + Express 5 + mysql2, CommonJS. REST/JSON under `/api`.
  `server.js` → `routes/api.js` (every route, with its permission check) → `services/*.js`
  (all business logic and SQL). Live updates use one WebSocket per tab at `/api/ws`
  (`services/realtime.js`): the bell's unread count, plus a `changed` message naming the kinds of
  data (topics) after every successful write (`CHANGE_TOPICS` in `routes/api.js`). Pages reload
  through `useApi(load, { live: [...topics] })`. The message carries topic names only, never data.
  New write routes need an entry in `CHANGE_TOPICS`; new pages should pass `live` (but not on a
  form being edited, such as the nomination draft).
- **Database**: MySQL, one database (`DB_NAME`, normally `emis`). PRAISE's own tables are the
  `praise_*` tables. Everything else (`users`, `reference_sections`, PDS, IPCR tables) belongs to
  EMIS.

## Running it

```bash
# backend (copy .env.example to .env and fill it in first)
cd backend && npm install && npm run dev        # http://127.0.0.1:5050
# frontend (copy .env.example to .env; leave VITE_API_URL empty to use the Vite proxy)
cd frontend && npm install && npm run dev       # http://<this-pc-ip>:5173
npm run lint                                    # in frontend/, run before committing
```

Backend scripts (`backend/package.json`): `setup-db` (create/update `praise_*` tables and seed
starting data, safe to re-run), `backup-db` (mysqldump into `backend/backups/`), `migrate`,
`rollback`, `seed-ipcr-sample` (fake ratings for testing; `-- --remove` deletes them),
`seed-test-flow`, `export-deploy-sql`.

## Hard rules: do not break these

1. **Never write to EMIS tables.** PRAISE only reads `users`, `reference_sections`, PDS and IPCR
   data. It writes only to `praise_*` tables. Profile pictures are also EMIS's: PRAISE reads the
   file named in `users.photo` from EMIS's uploads folder (`EMIS_UPLOAD_DIR` in `backend/.env`,
   `services/profilePhotos.js`) and never saves pictures of its own.
2. **Do not drop or modify the old separate `praise` schema.** It is the rollback source for the
   EMIS migration and is kept on purpose as a safety net.
3. **Back up before any database change**: `npm run backup-db`. Never run `rollback`, `DROP`,
   `TRUNCATE` or bulk `DELETE` on the live server without a fresh backup and approval.
4. **Every route needs a permission check** (`requirePermission(...)` in `routes/api.js`), and the
   service must re-check ownership/role where it matters (e.g. only the creator edits a draft).
   Hiding a button in the frontend is not security.
5. **Never put secrets in `VITE_*` variables** (they are sent to the browser). The built-in Admin
   account lives only in `backend/.env`. Never commit `.env`, `backend/uploads/` or
   `backend/backups/`.
6. **LAN only.** The system runs on a server inside the center and is not exposed to the internet.
   Do not add features that need internet access (cloud services, external email, CDNs). Use
   local alternatives (in-app notifications, backups to an external drive or NAS).
7. **Use Ant Design** components and theme tokens for UI. Match the style of existing pages.
   The look copies EMIS (green gradient sidebar card, floating header card, one white card per
   page, emerald `#065f46`, DM Sans at 14px). The font is bundled (`@fontsource-variable/dm-sans`
   in `main.jsx`), not loaded from Google Fonts, so it works on the LAN without internet.
   There is a night mode (moon/sun button in the header, remembered per browser). In CSS, use the
   `--p-*` colour variables from `src/theme.css` for backgrounds, text and borders instead of
   fixed greys/whites, so new styles work in both modes.

## Client rules (settled, do not change without client approval)

### Process and statuses
`praise_nominations.status`:
`draft → submitted → validated → shortlisted → endorsed → awarded`, with side exits
`disqualified`, `closed` (auto-closed duplicate) and `not_selected`.
- The **nominator is the signed-in employee**, set automatically (no nominator section on the
  form). Only the Secretariat can encode a nomination on behalf of a private person or
  organization (`cleanNominator` in `services/nominations.js`; decided 2026-12-01).
- Only the **Secretariat** validates or disqualifies (reasons: `incomplete_documents`,
  `misrepresentation`, `special_favor`).
- Only the **Committee** screens. Only the **COH** selects winners. Only the **Secretariat**
  records the conferment date.
- Treat `closed` like `disqualified` in counts.
- **Nominators get no notifications** (client request, 2026-12-15): not when their nomination is
  validated, disqualified, auto-closed or wins. They see the status on the Nominations page.
  Notifications go to the Secretariat, Committee, Chairperson and COH, plus the awardees themselves
  (`services/notifications.js`).

### Eligibility (`services/eligibility.js`)
- Individual nominees: 3+ years of DOH service (from PDS work experience), Very Satisfactory or
  better on the last 2 rating periods, no offense or pending case (PDS Q35a, Q35b, Q36).
  **Dangal is exempt from the 3-year rule.**
- Only Permanent and COS employees can be nominated (each award has its own rule:
  `applies_to`). Dangal level (I: SG 1–11, II: SG 12+) is set automatically from salary grade.
- **A check the records cannot answer does not block the nomination.** It is flagged for the
  Secretariat to verify. The local EMIS data is incomplete (many employees have no PDS or IPCR
  yet), so do not turn these "verify" flags into hard blocks.
- Previous winners of the same award wait 3 years (counted from the end of the cycle they won).
- Group/section nominees: all current members are included; individual checks do not apply.
  Section nominations need a **DPCR or OPCR** (either one).
- Required documents (nomination form, plus IPCR for an individual or DPCR/OPCR for a section) are
  not enforced by the system. Nominators attach documents per criterion and **pick each
  document's type** from a dropdown when attaching it (required, even on a draft; they can change
  it while it is a draft). The Secretariat sees the type **read-only** in the Validation checklist
  and cannot change it (client request, 2026-12-14; replaces the 2026-12-01 rule).
- **Nomination form PDF**: the Validation drawer's "Nomination form" button shows the official
  MTRC form for the award, filled in from the nomination (`services/nominationForm.js`, pdf-lib,
  letterhead in `backend/assets/nomination-letterhead.pdf`). Built on request, never saved. The
  nominator's name and e-signature are read from EMIS (`users`, `user_signatures`: newest active,
  unrevoked version); no signature on file leaves the line blank. Do not write EMIS's
  `signature_usage_log`. Each time a form with an e-signature is viewed or downloaded, PRAISE adds a
  row to its own `praise_signature_audit` (who signed, which signature version and image hash, who
  opened it, when, from which computer), shown read-only in System Settings > E-signature Audit
  Trail (permission `signature_audit`; client request, 2026-12-14). Rows are never changed or deleted.
- Supporting documents are **PDF only** (max 15 MB each; client request, 2026-12-14). JPG/PNG
  and Excel are no longer accepted; files uploaded before then can still be viewed.
- Validation: the Secretariat can validate once **every document is ticked Verified**. Document
  types are not checked at validation (client decision, 2026-12-01); a missing type only shows as
  a reminder in the Validation drawer.

### Duplicate nominations
- Duplicates are **allowed** (any nominator, any award). Nominators must not be able to see that
  someone is already nominated. Do not add a "one award per employee per cycle" check.
- When the Secretariat validates one, the nominee's other draft/submitted nominations for the
  **same award** in that cycle are auto-closed (`closeDuplicateNominations`).
- Nominations for a **different award** are not auto-closed. The Secretariat disqualifies them
  by hand (an employee can receive only one award).

### Committee
- Fixed seats: 1 Chairperson, 3 Secretariat, 5 Members.
- **The Chairperson has the same access as the Secretariat** (client request, 2026-12-15): the
  Chairperson seat and the Secretariat seats get the Secretariat access role automatically while the
  seat is active (`SEAT_ROLES` in `services/access.js`); Members get the Committee role. The
  Chairperson still does not rate in screening.
- **Conflict of interest is per award** (client request, 2026-12-14; replaces the old relief
  rule). A member who is nominated, or whose section is nominated, is **excluded from that award
  only**: they cannot validate or score its nominations, and their scores in it do not count
  (`listAwardConflicts` / `hasAwardConflict` in `services/nominations.js`). They keep their seat
  and role, take part in every other award, and **nobody replaces them**. The exclusion lifts when
  that nomination is disqualified or closed. Do not bring back relief or alternate members.
- `status = 'relieved'` only remains on records from before 2026-12-14. Those can be reinstated by
  hand on the Committee page (`reinstateMember`); there is no Relieve action any more.

### Screening (`services/screening.js`)
- Official rating matrix: each criterion rated **0–4**, weights **20 / 30 / 30 / 20**. Weights
  lock once scoring starts. Scores are visible only to the Secretariat. Members give ratings
  only, **no remarks** (client request, 2026-12-15; older remarks stay in the table, unused).
- **Only the 5 Members rate.** The Chairperson and the 3 Secretariat seats view the screening
  but cannot rate; ratings from those seats never count (`RATING_ROLES` in
  `services/screening.js`; client request, 2026-12-14).
- Dangal Level I and Level II are ranked **separately** (one shortlist per level).
- Active committee members see each screened nominee's justifications and **supporting
  documents** (PDF viewer in the rating dialog), except in an award they are excluded from
  (`canViewAsCommittee` in `services/nominations.js`), and the filled-in **Nomination form** PDF
  (button at the bottom left of the rating dialog; client request, 2026-12-15). They still
  cannot open the full nomination.

- **Rating form** (client request, 2026-12-21): once every Member who can rate has rated every nominee
  of an award (or it is finalized), the Secretariat can view the official MTRC rating form (averages
  per criterion and total; Remarks left blank), choose its signatories from the active Members and
  the Chairperson (the Secretariat seats do not sign; suggested: whoever rated, and the Chairperson) and send it for signature
  (`services/ratingForm.js`, `components/RatingFormPanel.jsx`). Each signatory is notified and
  **signs personally** with their EMIS e-signature; nobody signs for them. Someone excluded from the
  award cannot sign its form. Signatories see the averages on the form they were sent, an exception
  to "scores are visible only to the Secretariat"; they still do not see individual ratings.
  Sending freezes the numbers and **locks those ratings** until the Secretariat recalls the form,
  which voids its signatures. Signing is not required before finalizing, but **an award
  cannot be endorsed to the COH until every signatory has signed** its rating form, for every level
  (`listUnsignedForms`; client request, 2026-12-21). A fully signed form cannot be recalled while its
  award is endorsed; take back the endorsement first. Every signing, view and
  download is in the E-signature Audit Trail.

### COH approval (`pages/CohApproval.jsx`, `services/awarding.js`)
- The COH has a separate module and logs in personally. The Secretariat does not decide for them.
- The COH picks **one winner per award** overall (not per Dangal level) from the endorsed list.
  Endorsed nominees not picked become `not_selected`.
- **Change of mind** (client request, 2026-12-14): the COH can change a pick (award winner or
  COH Choice) with a "Change selection" button **until the Secretariat records the conferment
  date or any release** (`isConferred` in `services/awarding.js`). An award goes back to
  `endorsed` so the COH picks again (`reopenAward`); a COH Choice is replaced in place.
- **Winners on the Dashboard** (client request, 2026-12-14): winners do **not** appear on the
  Dashboard (Hall of Fame) when the COH picks them. The Secretariat shows them with the "Show
  winners on Dashboard" button on Endorsement and Conferment (and can hide them again):
  `praise_award_cycles.winners_shown_at`, `setWinnersShown` in `services/awarding.js`.
- **COH Choice** award: COH picks one section (any), one **permanent** employee and one **COS**
  employee (each with 3+ years in the center; need not have been nominated), and one **committee**
  of the center (name typed in, no member list; client request, 2026-12-14). `choice_type`
  `employee` is the permanent pick; `cos` and `committee` are the others. It has **its own page** (`pages/CohChoice.jsx`,
  permissions `coh_choice` / `coh_choice.decide`, COH-only), separate from COH Approval, which is
  only for picking award winners (client request, 2026-12-14). COH Choice gets a **certificate only**, no plaque
  and no cash grant (`certificate_released_on` on `praise_coh_choices`).
- **COH Choice form** (client request, 2026-12-21): the same official sheet as the rating form, with a
  yellow header, listing only the awardee the COH picked. The COH **gives no ratings**, so the score
  columns stay blank. One form for each pick: Permanent, COS, Section and Committee. The
  COH signs each personally with their EMIS e-signature (not even the Admin can sign for them), which
  sends it to the Secretariat, who open it on Endorsement and Conferment. Changing a pick voids that
  pick's signed form only, and the COH signs a new one (`services/cohChoiceForm.js`,
  `praise_coh_choice_forms`, `components/CohChoiceForms.jsx`).
- The "only permanent employees" rule for national DOH awards still applies.

### Cycles
- Cycles are **manual**. No schedulers, no auto-open, auto-close or auto-extend based on dates.
  The Secretariat/Admin must be able to extend a nomination window by editing the cycle.
- Cycles have **their own module, Award Cycles** (`pages/AwardCycles.jsx`, permission
  `award_cycles`), moved out of System Settings > General (2026-12-14). System Settings > General
  now holds only the branding (logos and texts).
- Only one cycle is open at a time. The "Start Next Cycle" button only pre-fills the form
  (dates +1 year) and saves nothing until Save is clicked. Keep it.

### Deferred features (do not build unless asked)
- Awarding/ceremony program page.
- Employees page (spec item 4).
- Loyalty Incentive and other incentives (phase 2).

## Working conventions

- Keep code simple and consistent with nearby files. Put business logic in `backend/services/`,
  not in routes or React components.
- New pages: add the route in `App.jsx`, and the menu entry with its permission keys
  (`key` and `features`) in `frontend/src/config/navigation.js`. Then protect the backend routes
  with the same keys via `requirePermission`. Check `backend/services/access.js` for special
  role rules (e.g. COH-only features).
- Database changes: add them to `backend/sql/praise_schema.sql` **and** to `scripts/setup-db.js`
  using `CREATE TABLE IF NOT EXISTS` / additive `ALTER`s, so re-running is safe. Never write
  migrations that delete data.
- Work on a git branch, not directly on `main`. Test the full flow (nominate → validate → screen
  → endorse → COH → records) on a local test database. `npm run seed-test-flow` adds marked test
  nominations at every stage (`-- --remove` deletes them). Never test on the live server.
- If a requested change conflicts with a rule in this file, stop and ask the Secretariat before
  changing it, then update this file.
