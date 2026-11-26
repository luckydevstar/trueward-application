# Trueward Guru

Job application tracking and tailored resume generation, in one app.

Two halves that meet at the resume document:

- **The tracker** — a spreadsheet-style grid of applications with resizable
  columns, inline row editing, a resume attached per row, bulk archive and
  delete, and a blocklist of companies that must never receive an application.
- **The builder** — candidate profiles and the tailored resumes generated from
  them, styled and exported to PDF.

## Stack

| Layer | Choice |
| --- | --- |
| Framework | Next.js 16 (App Router, Turbopack) |
| UI | Ant Design v6 |
| Database + auth | Supabase (Postgres, RLS, Supabase Auth) |
| File uploads | UploadThing |
| PDF | jsPDF, in the browser |

## Getting started

```bash
cp .env.example .env.local     # fill in Supabase + UploadThing values
npm install
npm run dev
```

Then apply the schema. In the Supabase dashboard, open the SQL editor and run
the four files in `supabase/schema/`, in order:

| | |
| --- | --- |
| `01_tables.sql` | Tables, enums and indexes |
| `02_functions.sql` | Identity, scope, bookkeeping and SSN |
| `03_rules.sql` | Duplicate applications, billing and the cooldown view |
| `04_policies.sql` | Row level security |

They are one schema split across four pastes, not a migration series — the SQL
editor will not take 37 KB at once. Order matters in one direction only:
policies name functions and functions name tables, so a part run too early fails
with "relation does not exist" rather than doing something subtly wrong.

Run them again, all four, whenever any of them changes. They *converge* an
existing database rather than rebuilding one: tables and columns are added if
missing, functions and policies are replaced, and nothing holding rows is
dropped. Applying the whole set twice in a row is part of the test suite.

They replaced a numbered migration series, for a reason worth keeping in mind:
applying an older migration after a newer one silently reverted policies the
newer one had tightened, because both created a policy of the same name and the
last one won. These four never overlap, so re-running them in order cannot
produce that.

If something is refused with "new row violates row-level security policy", run
`supabase/diagnose.sql` — it reads only, and prints which parts of the schema are
live, the policy that refused, and the team each account resolves to.

### The first account

There is no seeded login — nothing is hardcoded, and Supabase Auth holds the
password, so you choose it. Every account is created by the layer above it —
the super admin adds subadmins, a subadmin adds bidders — so the one account
nobody can create from the app is the first super admin:

```bash
npm run seed:user -- --email you@example.com
```

That creates the auth user, marks the address confirmed, makes it the super
admin, and prints the password. Omit `--password` and it generates a strong
one and shows it once. It's idempotent — run it again on the same email to
reset the password, which also makes it the way back in if you're locked out.

Requires `SUPABASE_SERVICE_ROLE_KEY`, and the schema must already be applied.

From there: sign in, add a subadmin on the Users page, and each subadmin adds
their own bidders.

> **Turn off public sign-up in Supabase** (Authentication → Sign In / Providers
> → "Allow new users to sign up"). The login page no longer offers it, but the
> Auth API still would to anyone holding the public anon key. A self-registered
> account has no team and reaches nothing — section 7b of the policy tests
> holds that — but there is no reason to let it exist.

### Scripts

| Command | What it does |
| --- | --- |
| `npm run dev` | Dev server |
| `npm run build` | Production build |
| `npm run typecheck` | `tsc --noEmit` |
| `npm run seed:user` | Creates/updates an account with a known password and role |
| `npm run test:rls` | Applies `supabase/schema/` twice to a throwaway Postgres and asserts the policies |
| `npm run render:fixture` | Renders the sample resume once per template into `fixtures/` |

`test:rls` needs `postgresql` on PATH (`brew install postgresql@16`).

## PDF export

**This is the part that was hard in the previous project, and the reason this
one is built the way it is.**

`trueward-resume` rendered resumes with headless Chromium
(`@sparticuz/chromium` + `playwright-core`). On a free serverless tier that
means shipping a ~50 MB browser into the function, forcing its binary past the
file tracer with `outputFileTracingIncludes`, and paying a cold boot on every
render. The failure modes were "Could not find Chromium" and timeouts.

Here, PDFs are drawn with jsPDF **in the user's browser**
(`src/lib/pdf/resume-pdf.ts`). Nothing runs on a server, so there is no function
size limit, no cold start, and nothing to time out. Text uses Helvetica — a PDF
base-14 font — so nothing is embedded and the output stays selectable.

The tradeoff is real: layout is manual coordinates, not CSS. No flexbox, no
`page-break-inside`, no widow control. Text flows through `Flow` cursors — a
column with its own vertical position *and page* — which is the entire
pagination strategy. A section heading is kept with the first two lines of what
follows it, so none is stranded at the foot of a page.

`npm run render:fixture` runs the same code under Node and writes one PDF per
template, so a layout change can be checked without clicking through the UI.

**One server path:** the Chrome extension's **Download & track** has no
browser page to draw in, so `src/lib/pdf/server.ts` runs the same renderer in
the function, reading the embedded fonts from `public/fonts/` on disk. Those
files reach the function only because `next.config.ts` lists the routes
that render (`/api/ext/apply`, `/api/ext/record`, `/api/resume-jobs/[id]/pdf`) in
`outputFileTracingIncludes` — a new route that renders must be added there.
It is still jsPDF, not a browser: no binary, no cold boot worth the name.

### Templates

`src/lib/pdf/templates.ts` holds the specs. A template is a choice of options
the renderer knows how to draw, not a palette: the accent is a separate
control, and every template can be drawn in any accent and any font. What a
spec chooses:

- **Header:** plain text, a full-width banner, a curved gradient panel (wave),
  a rounded card inside the margins, or split (name left, contact right). On
  top of that: the name in capitals or letterspaced or in the accent, the
  title's case, spacing and colour, a rule (single or double, ink or accent), a
  bar along the top, and an ornament.
- **Section headings:** a filled chip, a short bar, an inline hairline, a pale
  band, a hairline beneath, centred between hairlines, a solid band, a pale
  tab, a leading dash, a short underline, or the word alone. Their case,
  weight, colour and size are set by the template too.
- **Entries:** role first (company and place below); company first (role and
  dates on the second row); stacked (role, company, then dates and place); or
  dates and place in a left column.
- **Skills:** always by category, in one of five arrangements: inline
  ("Category: a, b, c"), a grid, tags beside the category, a " • " list per
  category, or columns under each category name. No template prints skills
  as one undivided list.
- **Layout:** one column, the section names in a left margin, or a timeline
  line with a dot at each heading. A template can also reorder the sections.
- **Icons:** small drawn icons beside the contact details and the dates and
  places. They're vector shapes, not glyphs, so the text an applicant-tracking
  system extracts has no stray symbols (`pdftotext` shows the details alone);
  the `>` and `//` marks some templates draw are shapes for the same reason.

Every template is one column, with no photo.

| Template | What sets it apart |
| --- | --- |
| Banner | Full-width colour block behind the name |
| Engineer | Hairlines beside headings, skills in a grid |
| Signal | Accent bar beside the name, tinted section strips |
| Wave | Deep gradient header panel curving into the page |
| Classic | Centred capitals over a double rule; headings centred between hairlines |
| Minimal | Quiet title-case headings over hairlines, company first |
| Scholar | Centred, contact icons, skills after experience |
| Counsel | Letterspaced name and title, formal headings |
| Elegant | Serif throughout, light large name, small letterspaced headings |
| Executive | Serif, gold title and ornament, gold-underlined headings |
| Banded | Serif capitals; sections open on a solid accent band |
| Clarity | Left-aligned, icons, company in the accent |
| Centered | Centred header, skills in columns, stacked entries |
| Topline | Accent bar along the top edge |
| Modern | Name and headings in the accent, skills as tags |
| Accent | Letterspaced accent title, small headings after a dash |
| Clinical | Centred name in the accent, accent rules |
| Split | Name left, contact stacked right, heavy rule |
| Consultant | Headings on pale tabs, dates in a column of their own |
| Margin | Section names in a left margin |
| Timeline | A line down the left with a dot at every section |
| Terminal | Dark rounded header card, code-style headings and tags |
| Prestige | Deep banner, gold letterspaced title, serif |

A template can name the header alignment it was designed in (`align`).
Picking it in the builder, or for a batch on the Jobs page, sets the header
toggle to that; the toggle still moves it afterwards.

Options added after the first four are all optional, and leaving one out keeps
the original behaviour, so Banner, Engineer, Signal and Wave draw exactly as
they did. `npm run render:fixture` renders every template (each in its own
alignment) so a change can be compared page by page.

Which templates and accents an account may use is set per account, on the Users
page, by whoever manages it — a subadmin for their bidders, the super admin for
a subadmin. Empty means everything.

**The builder remembers a style per profile**, per person, in this browser's
localStorage (`useProfileStyle` in `src/lib/profile-style.ts`): template,
accent, font and the rest. Switching candidate switches to theirs; one not
styled yet starts from the last style used on any profile. Each generation
also stores the style it was made in, and the builder keeps that in step as
you restyle an open one — so a resume downloaded from the Chrome extension,
rendered on the server from that row, looks like the builder's preview.

The builder also saves each profile's style to the person's account (their
Supabase user metadata, `resumeStyles`, keyed by profile — see
`src/lib/resume-style.ts`), a moment after it settles. That is the style the
server renders in when there is no builder page: the extension's pasted
resumes and its batches (`profileStyle()` in `src/lib/jobs/style.ts`, which
falls back to the style last used for the profile, then the default).

**Content markup.** Summary, bullets and project text may wrap words in
`<b>…</b>` (or `<strong>`) to set them in bold (`src/lib/document/rich.ts`);
anywhere else the markup is dropped rather than printed. The summary may run
to several paragraphs — line breaks in the string, or an array — and an
optional `projects` list (`name`, `role`, `url`, `period`, `technologies`,
`description`, `bullets`; common aliases such as `title`, `explanation`,
`tech` and `highlights` are read too) prints a Projects section after
Experience. Models aren't asked for projects; they come from pasted JSON.

This is enforced in the UI, not the database: it is a style guideline, and
treating a cosmetic field as a boundary would mean validating it on every write.
A stale choice — a saved resume or a remembered preference naming a template the
account no longer has — snaps to the first permitted one rather than rendering
something the picker cannot represent.

Text drawn on a filled panel picks its own colour: `prefersLightText` computes
WCAG relative luminance, so a pale accent gets dark text rather than
white-on-yellow. That is also why the sidebar's headings use the panel's text
colour rather than the accent — the accent *is* the fill there.

File **uploads** avoid the serverless path for the same reason — the browser
posts bytes straight to storage, so no request body crosses a function and
Vercel's 4.5 MB body limit never applies.

Uploads go to **UploadThing** with `awaitServerData: false` on the route. That
flag matters: by default the client waits for `onUploadComplete`'s return value,
which means waiting on a server-to-server callback from UploadThing back into
this app — a leg that cannot complete against a dev server on `localhost`, so
the upload control span forever even though the file had already landed. With it
off, the upload resolves as soon as the bytes are stored and the browser reads
the key and URL straight off the result.

## Request latency

**Measure in production before chasing this.** `next dev` compiles each route
the first time you visit it, and disables `<Link>` prefetching. Measured here:

| | |
| --- | --- |
| Dev, first visit to a route | 2.66 s |
| Dev, once compiled | ~40 ms |
| `next build && next start` | ~0.3 ms |

Clicking through a dashboard in dev pays that first-visit cost once per route,
which is most of what "slow transitions" usually is.

Beyond that, three things keep navigation cheap:

- **`getClaims()`, not `getUser()`.** Both verify the token rather than trusting
  the cookie, so it isn't a security trade — but with asymmetric signing keys
  `getClaims` checks the signature locally against a cached JWKS instead of
  calling the auth server. That call was on the critical path of every
  navigation, in both the proxy and `requireActor()`. On a project still using
  a legacy symmetric (HS256) secret it falls back to a round trip; enabling
  asymmetric signing keys in the Supabase dashboard is what unlocks the gain.
- **`cache()` on `requireActor()` and the server client**, so the layout and the
  page inside it share one call rather than repeating it. It's per-request, so
  it never leaks one user's actor into another's request the way a module-level
  singleton would.
- **`dashboard/loading.tsx`**, so a click paints immediately. Without it the App
  Router holds the old page on screen until the new one's data returns, which
  reads as a dead click and then a jump.

These pages stay server-rendered rather than moving to client-side fetching.
The data they need is behind RLS either way, so CSR would trade one server round
trip for a client one and give up the server-side gate — `loading.tsx` gets the
same perceived speed without that.

## Authorization

Three roles, one per layer:

- the **super admin** runs the platform: adds and manages subadmins, reviews
  every team's work, and corrects, removes or re-homes any team's profiles —
  and can assign any profile to themselves and work it like a bidder
- a **subadmin** runs one team: its candidate profiles, the bidders they add,
  and which bidder works which profile
- a **bidder** works the profiles assigned to them — tracks applications and
  builds resumes — and reads the profile itself, read-only

Records belong to a *team*, identified by a subadmin's id:

- a subadmin's team is their own id
- a bidder's team is the subadmin who created them
- a super admin has no team of their own, and reads every one of them

| Role | Reads | Writes | Manages accounts |
| --- | --- | --- | --- |
| `super_admin` | **every team's records** | any team's profiles and their attachments (edit, delete — not create); moves profiles and whole teams between subadmins; applications and resumes **for profiles assigned to themselves**, filed in the profile's team | subadmins: add, edit, reset password, remove |
| `subadmin` | everything in their own team | profiles, attachments, SSNs, assignments, blocklist, billing, any application or resume on the team | their own bidders |
| `bidder` | profiles assigned to them, their applications, applications and resumes on those profiles | applications and resumes, **for assigned profiles only** | — |

A subadmin never sees another subadmin's team or people. Nobody changes an
account's role: each layer creates exactly one, so there is nowhere to move an
account that would not also move it out of its manager's reach.

**`resume_builder` is retired.** It was a bidder that could also create
profiles, and creating profiles is the subadmin's job. Part 1 of the schema
converts every remaining one into a bidder *assigned to each profile they
created*, so nobody loses sight of a candidate, and a check constraint refuses
the value from then on. Postgres cannot drop an enum value, so the type keeps
it; nothing can hold it.

**Two team tests — one for reading, one for writing.** Every read policy
starts `in_team(team_id)`, which lets the super admin past the team check:

```sql
create or replace function public.in_team(target uuid)
returns boolean language sql stable as $$
  select coalesce(is_super_admin() or target = app_team_id(), false)
$$;
```

Every write policy starts `in_own_team(team_id)` instead — membership, with no
super-admin branch — and names the role allowed to write, usually
`is_subadmin()`. Profiles and their attachments are the one exception: their
update and delete policies also admit `is_super_admin()`, and a trigger
(`guard_profile_team()`) refuses any change of `team_id` outside the two move
functions, so a profile can never travel without its applications. A written row must belong to exactly one team, and a super
admin belongs to none; using `in_team()` in a `WITH CHECK` would let them stamp
rows into any team.

Resumes and applications use `works_in_team(team_id, profile_id)`, which is
`in_own_team()` plus one case: a super admin, for a profile assigned to
themselves, in that profile's team. That is how the super admin works a profile
like a bidder without being given a team — what they record lands in the
profile's team, so its subadmin sees it and the 14-day cooldown counts it. It
opens only that profile, and only their own rows on it.

The two structural things a super admin does — handing a
profile to another subadmin (`assign_profile_to_team()`) and moving a whole
team (`transfer_team()`) — are `SECURITY DEFINER` functions with their own
`is_super_admin()` guard.

> **Never write `team_id = app_team_id()` by hand.** Against a super admin's
> null team it is *unknown*, not false, which is exactly how super admins once
> came to see no records at all, silently. Use the helpers; every predicate in
> them is coalesced to false, so a guard written `if not is_super_admin()` in
> plpgsql cannot be skipped by a session with no `app_user` row.

**Removing a subadmin moves their team first.** Every `team_id` foreign key
cascades from the subadmin's account, so deleting one outright would delete
every profile, resume and application the team ever recorded. The Users page
asks which subadmin inherits the team and calls `transfer_team()` — profiles,
applications, resumes, attachments, the SSN audit trail, assignments, the
bidders themselves, a merged blocklist, and the calendar events and calendars
the old subadmin created in Trueward Calendar — and only then deletes the
account. A subadmin with an empty team can go without one.

**No account can rewrite itself.** There is no update policy on `app_user`;
every change goes through `src/app/dashboard/users/actions.ts` with the service
role, after the action's own checks. The old self-update policy pinned `id` and
`role` and nothing else, so any account could set its own `created_by_id` —
which *is* a bidder's team — and, with open sign-up, a stranger could join any
team whose subadmin id they knew. Changing your own email or password now also
asks for your current password; whoever manages an account resets it without.

All of this is enforced by RLS in Postgres. Application code does not filter by
team — if it did, that filter would be a second source of truth able to drift
from the policy. `src/lib/roles.ts` and `src/lib/scope.ts` mirror the rules
only so the UI can hide controls that would fail.

`npm run test:rls` covers team isolation, the super admin's read-only reach,
bidder scoping to assigned profiles, read-only profiles and attachments,
cross-team inserts and assignments, forged `created_by`, self-promotion and
self-transfer, the `resume_builder` migration, team transfer, and which
functions a browser session can call.

### Profile assignment

Candidate profiles are **opt-in** for bidders. Without a `profile_assignment`
row a bidder sees no profile at all, so a new candidate stays private to the
subadmin until deliberately routed. The subadmin assigns from the Profiles
page, to their own bidders only — the policy checks both ends, the profile and
the person, belong to the team. The super admin sees the assignments but
leaves them to the subadmin.

The super admin can also assign a profile **to themselves** (Profiles →
“Assigned to me”), in any team. It then opens in their resume builder and
Applications add bar like a bidder's. The subadmin sees a “Super admin” tag
on it but cannot remove it — that assignment is the super admin's to give up.
Handing the profile to another subadmin keeps it; the bidders' assignments are
dropped as before.

Unassigning takes the profile away entirely: the bidder no longer sees it or
its resumes, and can no longer change applications they recorded for it,
though those stay visible to them as history.

### Column widths, overflow and paging

Both grids — applications and profiles — have resizable columns whose widths
persist to localStorage. Two things had to be true for a drag to mean anything.

**The table layout.** rc-table chooses `table-layout: auto` when a table has
fixed columns and `scroll={{ x: "max-content" }}` — its own comment says the
width "should stretch out to fit content". Under `auto` a column's `width` is a
hint the browser may overrule, and a long value always did: the column held
itself open, the drag snapped back, and `ellipsis` never had anything to
truncate. Both grids now sum their column widths and pass that number, which
puts the layout in `fixed` and keeps horizontal scrolling for a grid wider than
the viewport.

**The min-width.** rc-table also styles that table `min-width: 100%`, so a
table narrower than its card stretches to fill it — and under `fixed` the
surplus goes back to the columns proportionally. The widths end up honoured
relative to each other and ignored absolutely, which looks exactly like the
first bug the moment you narrow enough columns. `EXACT_WIDTH_CLASS` in
`src/components/grid/resizable-title.tsx` overrides it, so a column dragged to
120px is 120px and the leftover space stays leftover space.

**Order and visibility** persist the same way (`useColumnLayout` in
`src/lib/column-layout.ts`): drag a header by the grip on its left, or use the
**Columns** menu — tick to show or hide, arrows to move, Reset to go back. The
grip is the only thing that starts a move, so clicking a title still sorts and
dragging its edge still resizes. A column added later appears after its
designed neighbour even in a rearranged layout. Hiding what you don't need is
also how the grid fits a half-width window.

**Adding an application** is a bar above the grid, not a row inside it. The
grid is wider than most windows, and a row that scrolled sideways with it put
half its fields out of reach in a narrow one; the bar wraps at any width and
doesn't care about column order. It keeps the profile after each add — the
next one is usually for the same candidate — and Enter in any text field adds.

Overflowing text then stays on one line and truncates, and **hovering a cell
scrolls it** so the hidden part can still be read — `Marquee`, in
`src/components/grid/marquee.tsx`. The scroll distance is
`calc(100cqw - 100%)`: inside a container-query container, `cqw` measures the
cell and `%` measures the text, so their difference is the overflow exactly. No
ref, no ResizeObserver, no measuring pass, and a column resize is picked up for
free. `min()` clamps it at zero so text that already fits doesn't drift right.
Reduced-motion keeps the ellipsis and leans on the `title` attribute.

Paging is antd's, top and bottom, with a size changer persisted per grid. The
grid passes **no `total`** — that was a bug. antd applies the column filters
(Profile, Status, Applier) itself and paginates the result, so a count supplied
from outside disagreed with it whenever a filter was on; antd reads "fewer rows
than total" as a server-paged table and stops slicing, which produced a pager
promising pages that weren't there. The page number is controlled only so
searching or switching views can return to page one, and it is fed from the
Table's own `onChange`, where antd also reports the reset it performs when a
filter or sort changes.

### Edits are local-first

Every write in the applications grid used to end in `router.refresh()`: the
page re-ran on the server — actor lookup, four queries, an RSC render — and the
cell showed the old value until all of that came back. A one-row status change
was paying for a whole page load, and felt like it.

Now a write updates a local overlay at once and the database in the
background, and where it needs something the database decides — a new row's
id — reads the row back from the same statement (`insert().select()`). Nothing
re-fetches the page. A refused write reverts the change and shows the error;
the revert restores only the fields that write touched, so a second patch to
the same row that succeeded in between is not undone with it.

The overlay (`src/lib/overlay.ts`) remembers which props value it was built on
and compares that to the current props *during render*: same reference, show
the overlay; different, the server has sent a fresh list and the overlay is
ignored. That is the whole mechanism — no effect copying props into state, no
frame of stale data, and the two pure functions are tested without a DOM.

### The 1,000-row cap

PostgREST answers at most 1,000 rows per request — Supabase's `db-max-rows` —
and it does so **silently**: 1,000 rows, a 200, and nothing to say the rest
exist. A query without an explicit `.range()` therefore looks like it worked.

That is how the grid came to show 1,000 of 1,682 applications. The missing
ones were not filtered or hidden; they were simply never asked for, and the
count in the pager agreed with the truncated list because it was counting what
had arrived.

`src/lib/fetch-all.ts` pages until a short page comes back. Two details are
load-bearing:

- **The sort needs a tiebreak.** `applied_at desc` alone is not a total order,
  so two applications recorded in the same second can swap places between
  requests and end up fetched twice or not at all. `id desc` settles it.
- **It stops on a short page, not on an expected total.** A table that grows
  mid-fetch would make a precomputed page count wrong; a short page cannot be.

This loads every application into the page payload, which is the right shape
while the grid searches, filters, sorts and paginates client-side — each of
those needs every row to be correct, and so does the duplicate-cooldown
warning. It stops being right somewhere in the low tens of thousands, where
the answer is server-side paging and a redesign of those four things rather
than a larger fetch.

Only `application` is anywhere near the cap; every other table in this app is
under a dozen rows.

### Archiving

An application carries `archived_at`: null while it is on the working list, a
timestamp once it is off. The grid is two views over the one already-loaded
list, so switching between Active and Archived is a filter, not a round trip.

**Archiving is not a soft delete.** An archived row is still a row — it still
belongs to its team, still counts in totals, and, most importantly, **still
holds its company closed for the 14-day duplicate cooldown**. That last part is
the reason the distinction is worth having: if archiving lifted the cooldown it
would be a one-click way around a rule the trigger otherwise enforces. Archiving
tidies a view; deleting retracts a record. The trigger's query has no
`archived_at` filter, and a test asserts it stays that way.

No new policy backs any of this. Archiving is an ordinary `update`, so it
inherits `application_update` — your own rows, or any of your team's if you are
an admin — and restoring is the same update with null. Bulk actions send one
`.in(…)` statement and let RLS filter it row by row.

Archived rows are read-only in the grid: edit, status and billing are all
disabled until the row is restored. The checkbox on a teammate's row is
disabled too, so "select all" cannot assemble a batch that RLS will then refuse
half of. Bulk actions run against the *visible* selection, so narrowing the
search narrows the action rather than silently taking rows that scrolled out of
view.

### Social Security numbers

Stored encrypted with `pgp_sym_encrypt`. The key is `APP_ENCRYPTION_KEY`, held
only in the server environment and never in the database, so a dump of
`candidate_profile` yields ciphertext alone.

Reading it takes three things at once: the subadmin role, a profile in their
own team, and the key. The super admin audits the log across every team but
does not decrypt. The reveal runs in a server action
(`src/app/dashboard/profiles/ssn-actions.ts`) and appends to `ssn_access_log`,
which has no update or delete policy — the trail cannot be edited from the app.
The plaintext never ships with the page; the field starts blank even when a
number is on file.

`reveal_ssn`, `store_ssn` and the two crypto helpers are revoked from `public`
*and* from `anon` and `authenticated` by name — Supabase's default privileges
grant each API role individually, and revoking from `public` alone left them
callable from any browser session. They are reachable only via the
service-role client, after the action's own checks. `supabase/diagnose.sql`
prints the live grants.

> Storing SSNs carries real obligations — retention limits, breach
> notification, and access review among them. The controls here are the
> technical half; the policy half is yours. If you don't need the full number,
> `maskSsn` in `src/lib/profile.ts` and a last-four column would remove the risk
> entirely.

## Generating resumes

The resume builder writes a resume's content itself, with **Claude through the
Anthropic API**, thinking before it writes. Whoever generates does two things
— picks a profile and a job — and the rest is the super admin's: the active
base prompt, the Claude model and its thinking effort. The flow end to end:

1. A subadmin adds a profile, then its **company context** — what each
   employer actually does. The profile form has a research prompt to copy,
   with the profile's employments, into any assistant with web search — the
   super admin's active one from the Generation page, or the built-in, which
   asks for verified company facts only. **Download JSON** on the profile
   page exports the profile document.
2. In the builder, a bidder picks an assigned profile (its employments,
   education and company context go to the model, never contact details),
   picks one of their jobs or pastes a new description — with the company,
   title and URL if known; it becomes a job — and presses **Generate**. Or
   generates a batch from the Jobs page. It runs in the background
   (`resume_job`), so the next job can be started straight away; up to 6 run
   at once per person, and they keep running if the page is left. Each
   appears under **Generations** by its job number; opening a ready one loads
   its JSON into the editor and the preview, and edits are saved back to it.
3. **Download & track** — the builder's main button, beside Save — takes the
   company, job title and job URL (from the job, editable), records the
   application under the job's number (the duplicate cooldown and the
   blocklist can refuse it, with the reason, and the download is then offered
   on its own), downloads the PDF and attaches it to the new row in
   Applications. **Download** alone saves the PDF without recording anything.
4. **Follow-up questions** — screening questions, short essays — are answered
   from the generated resume and the job by the same model, each in its own
   box with a copy button. They are logged (`source = 'followup'`) and count
   in Usage.
The answer lands in the same JSON editor pasted content always used, so
validation, the live preview, Save and Download are unchanged — and pasting
your own still works.

- **Claude, directly** (`src/lib/ai/anthropic.ts`, the official SDK). Set
  `ANTHROPIC_API_KEY` (server-only) in the deployment; without it Generate is
  off — in the builder, on the Jobs page and in the extension — and nothing
  else changes. Each call thinks first (adaptive thinking, at the chosen
  effort), answers in the resume schema through structured output, marks the
  base prompt and the candidate's profile for the prompt cache (a batch for
  one profile pays full price for them once), streams so a long think can't
  time out, and asks for Anthropic's server-side fallback, so a request
  Claude declines on policy grounds is re-run on its recommended substitute.
  Cost is worked out from the token counts and Anthropic's prices
  (`src/lib/ai/claude-models.ts`).
- **The resume model and effort** are the super admin's, on the **Generation**
  page: Claude Opus 5.5 (the default), Sonnet 5.5, Haiku 5.5 or Fable 5.1, at
  low, medium, high (the default), extra high or max effort. They live in
  `generation_setting.resume_model` and `resume_effort` (schema part 1); until
  part 1 is run again the defaults apply and saving says to run it.
- **Everything else goes through OpenRouter** — follow-up answers, the
  extension's job-page cleaning, the clock's assistant — with the model and
  reasoning in the Generation page's "Other AI features" card
  (`generation_setting.model`, default `openai/gpt-6-luna`) and
  `OPENROUTER_API_KEY`. `generateContent()` routes by the model id — a
  `claude-…` id to Anthropic, a `vendor/model` id to OpenRouter — so the model
  lab compares Claude with OpenRouter's models on the same profile and job.
- **Base prompts** are the super admin's too. Base prompts are a
  library (`generation_prompt`): add, edit, delete, and mark one **Active**;
  the built-in prompt (`src/lib/ai/resume-prompt.ts`) is shown read-only and
  is what runs when none is active.
- **Company research prompts** are a second library in the same table
  (`generation_prompt.kind = 'research'`, active one in
  `generation_setting.active_research_prompt_id`), managed the same way on the
  Generation page. Profile adders see only the active one, read on the server
  with the service role, beside the Company context field; the rest of the
  library stays the super admin's.
- **The response contract is the app's only addition.** After the base prompt, a fixed section
  describes the resume's shape, and the request uses strict structured output
  with the profile's employment ids as an enum — the model cannot answer with
  an employer that doesn't resolve. The answer is then validated against
  `resumeDocumentSchema`; if it fails (ordering, a multi-paragraph summary),
  the server shows the model its errors once and asks again.
- **What is sent**: the base prompt, the profile's employments and education,
  and the additional prompt. Not the candidate's name, email,
  phone or address — the model writes positioning, and identity is joined
  from the profile at render time.
- **Every generation is logged** (`resume_generation`): model, attempts,
  tokens, OpenRouter's reported cost, time, and whether it validated. The
  Generation page averages these per model over 30 days, with the projected
  cost at 5,000 resumes a month, so a model can be chosen on evidence.
- **A per-person cap** (`GENERATION_HOURLY_LIMIT`, default 60 an hour) stops a
  runaway loop or a borrowed session spending the balance.
- **Reasoning** is a setting too, because hidden reasoning tokens are billed as
  output and can triple a resume's cost. "Lowest" (the default) turns it off
  where a model allows and uses its cheapest effort where it doesn't — Claude
  Sonnet 5.5 and GPT-6.1 Sol always reason. What each model accepts comes from
  OpenRouter's model list (`src/lib/ai/models.ts`); requests use
  `require_parameters`, so sending something a model rejects (as `temperature`
  once was for Claude 5.5 and GPT-6) fails the call instead of being ignored.
- **Prompt caching**: the system prompt is the same on every call, so it is
  marked cacheable for Claude, which only caches what a request marks; OpenAI
  and DeepSeek cache a repeated prefix themselves. Cached input costs about a
  tenth.

### Jobs, numbers and the queue

`/dashboard/jobs` — the postings each person applies to. A job is a title,
company, link and description, typed in, pasted as rows copied from a
spreadsheet (**Paste from a spreadsheet**: a header row of Title, Company,
URL, JD is found by name, otherwise read in that order), or added from the
Chrome extension. Each person's list is their own (`job`, schema part 1).

**A job description is stored once, on its job.** A generation
(`resume_job.job_id`) and an application (`application.job_id`) point at the
job rather than carrying a copy, so a posting generated for three times and
applied to with two profiles is one row of text. Pasting a description that's
already on your list — in the builder, on the Jobs page, from the extension
— finds that job instead of adding another. Tracking a resume deletes the
job's other drafts for that profile (`prune_spent_drafts()`, part 3): the
regenerations nobody sent. A job with applications can't be deleted — its
description is the record of what was applied to — so it's archived instead,
which only takes it off the list. The calendar reads an interview's job
description through the application (the job's select policy lets anyone who
can read an application read its job).

**Numbers.** One counter (`record_no_seq`) numbers jobs and applications, shown
as J007 and A007 (`src/lib/numbers.ts`). An application made from a job takes
the job's number, and a second profile applying to the same job adds a part —
A007-2. One recorded straight into the grid takes the next number. Triggers
assign them (`assign_job_no()`, `assign_application_no()`, part 3), so nobody
picks their own, an edit can't change one, and an application can only take
the number of the person's own job. The grid, the Jobs page and the calendar
all search by number.

Tick jobs, pick the profile and template, and **Generate resumes**: one
`resume_job` per job, rendered later in the template and style chosen (the
builder's remembered style for that profile). As many as the 6-at-once limit allows start
immediately in `after()`; the rest are `queued`. Jobs already generated for
that profile are skipped unless **Regenerate** is ticked, and the hourly cap
counts the waiting ones too.

The queue needs no worker. pg_cron runs `resume_queue_tick()` every minute;
while something is waiting, it fails anything stuck past six minutes and
calls `/api/cron/resume-jobs` (address in `resume_queue_setting`) with a
secret only the database holds (`resume_queue_secret`, readable by no API
role). The route hands the secret straight back to `resume_queue_claim()`,
which checks it and moves the next jobs to `running` — fairly, at most six
per person and twelve in all — and runs them. A wrong secret claims nothing,
which is why the route sits outside the gate and sign-in. A builder run and
a batch share the same table and the same limit; the builder lists both, by
job number.

### Chrome extension

[trueward-extension](https://github.com/luckydevstar/trueward-extension) is a
side panel for applying: pick a profile and copy its contact details;
**Check** the posting in the tab (company, title, link and description read
off the page, with earlier bids to that company and the blocklist —
`/api/ext/check`; a page without a structured posting is cleaned by the
generation model, which picks the title, hiring company and the description's
lines out of the page text — `/api/ext/clean`, logged as source `clean`),
paste resume JSON, pick a template, and **Save PDF** downloads it named for
the profile (`/api/ext/resume`, kept as a ready generation for the job), and
**Done** records the bid with that PDF attached (`/api/ext/record`). The job
list, batch generation and screening questions are switched off in the panel
for now; their routes remain. It installs from
<https://extension.trueward.guru>, linked from the Jobs page. Its screens load
from that site on every open, so a push to its repo updates every installed
copy; see its README for how the installed half and the hosted half talk.

It talks to `/api/ext/*`. Those routes sit outside the cookie sign-in in
`src/proxy.ts` and authenticate themselves: the extension signs in with the
person's password (`/api/ext/login` proxies Supabase's password grant) and
sends the access token as a bearer token, and `src/lib/supabase/request.ts`
turns it into a Supabase client *as that person* — so RLS decides exactly as
it does on the site. Nothing there uses the service role except what the site
uses it for too: the generation log and the upload. Contact details go to
the panel, never to a model, and never the SSN.

**Download & track** records the application first (the cooldown and the
blocklist can refuse it, and the panel says why), then renders the PDF on the
server, uploads it to UploadThing and attaches it to the new row — the same
outcome as the builder's button, and the same number. A job already tracked
returns its file.

### Desktop clock

[trueward-clock](../trueward-clock) is an Electron clock with todos, notes and
alarms, and an assistant. It signs in with an admin's email and password
(`/api/clock/login`, then a bearer token) and asks `/api/clock/assistant`,
which answers with the
resume builder's model and reasoning (`generation_setting`) through
`completeText()`. The context is built in `src/lib/assistant.ts` with the
caller's own client — application counts and the recent ones, older ones
matching words in the question, `application_interviews()`, and the next two
weeks of calendar events — so the model sees only what the person could open.
The todos live on the desktop and come with the question. Each question is
logged in `resume_generation` as source `assistant`, with its own hourly
limit; the Usage page shows them under "All".

`/api/clock/*` is outside the device gate (`GATE_OPEN` in `src/proxy.ts`), so
the clock never needs approving in Trueward Auth. In exchange those routes
serve admins only — the super admin and subadmins — checked at sign-in, on
every renewal and on every question (`src/lib/clock.ts`); anyone else's
session is signed out on the spot with a 403. The data is no wider open for
it: the token is the admin's own and RLS still decides what it reads.

### Interviews

`/dashboard/interviews` is the sheet of them, all on one list, newest first,
one line a row: date, time, role, company, interviewer, location, handler
and status — pending, done, pass or fail — marked right there. The handler
is whoever booked it until someone else is picked from the dropdown, which
lists every account (`interview_handlers()`); handing it over doesn't change
who may change the event. Columns are dragged wider or narrower by their
header edge, remembered in this browser like the Applications grid's. A row opens its slot on the calendar; the calendar's **Open on the
Interviews page** comes back to the row (`?event=<id>`), scrolled to and lit.
The posting, the resume that was sent, the job description, and changing or
deleting the interview are in the menu at the end of each row. It reads
`application_interviews()` and writes the status on the calendar event
(`src/lib/interviews.ts`), so the calendar, the Applications grid and this
page are one record; the calendar's policy decides who may mark one — the
event's creator, or the super admin.

Interviews are calendar events of the **interview** type. In
[trueward-calendar](https://github.com/luckydevstar/trueward-calendar), an
event's type is chosen under its title, and an interview may be linked to an
application by its number (type A007); the event then shows that
application's resume, posting and job description. The **Interviews** column
in Applications lists each application's interviews from
`application_interviews()` (in the calendar's schema, which reads the
application under this app's own rules); the event's creator and the super
admin can change the status from there. On the calendar, a past event wears
its status as a label.

**Interviews that didn't come from an application** — one scheduled by
email, say — are added on this page with **Add interview** (subadmins and the
super admin, who use the calendar; bidders get no button). The form writes a
`calendar_event` straight from the browser, under the calendar's own
policies: a calendar (the one named for interviews, if any), the day and
times in the browser's zone, the company and role, and optionally the
candidate, the job link, a location or meeting link, notes, an application to
link, the interviewer, and the status. Because it *is* the event, the
calendar shows it at once, as an interview, with or without an application.

- Such a row shows its own company, role and candidate (the name is read
  under `candidate_profile`'s policies), its own job link, and no resume or
  job description. `application_interviews()` returns it to everyone who can
  use the calendar and to whoever may use its candidate's profile, so a
  bidder sees the ones booked for the profiles assigned to them. Linked
  interviews show their application as before.
- The event's creator and the super admin can change one (the same form,
  filled in) or delete it — which takes it off the calendar too. One with
  files attached is left for the calendar to delete, so the files go with it.
- The Applications grid lists only linked interviews; one booked on its own
  has no application to sit beside.
- The columns come with the calendar's `schema.sql`. Until it is run again
  the page lists linked interviews as before, and saving says to run it.

### Finance access

[Trueward Finance](https://github.com/luckydevstar/trueward-finance)
(`finance.trueward.guru`) tracks the team's money by member and month. Only
the super admin may open it until they turn on the **Finance** switch for an
account on the Users page (`app_user.finance_access`, schema part 1), which
gives read-only access to **their own part only**: their share of each
transaction they're in, their own totals and their own bar in the chart, never
another member's. The finance app's own policies enforce it. Whoever has
access sees a Finance link in the menu. The switch goes through the users
actions with the service role, like every other account change — `app_user`
still has no update policy.

### Usage

`/dashboard/usage` — what generation has cost, and who spent it, from the
generation log. A subadmin sees their own team by person and by profile; the
super admin sees every team by subadmin, by end user and by profile, with the
OpenRouter balance, and can include or isolate model-lab tests. Scope is RLS's
(`resume_generation_select`): the page filters by nothing but period. Rows are
aggregated on the server, so the browser gets totals rather than the log.

### Model lab

`/dashboard/generation/lab`, from the Generation page — super admin only, and
temporary scaffolding for choosing a model. Pick a candidate, edit the base
prompt if you want to try a variant (the saved one is untouched), put the job
in the additional prompt, tick up to eight models and run them all at once on
identical input. Each model's answer is shown as a readable resume beside the others, with
a PDF preview, and a table of tokens in, cached, out and reasoning, cost, time
and validity. Every run is kept (`resume_generation`, `source = 'lab'`, with
its output) and can be reopened; the page averages them per model and shows
the OpenRouter balance.

It runs through a route handler (`/api/generation-lab`) rather than a server
action, because Next.js runs a page's server actions one at a time — the
models would otherwise queue. It shares `generateContent()` with the builder,
so what it measures is what production does. Lab runs are excluded from the
Generation page's averages and from the hourly cap.

Both the builder's action and the lab's route read the profile through the
caller's own client, so RLS decides who may generate for which candidate.

## The resume document

`src/lib/document/schema.ts` splits a resume along the line that matters:

```
profile — who you are and where you worked. Set once. Never regenerated.
content — how you're positioned for one job. Regenerated per job description.
```

A model that only authors `content` is not *instructed* to leave your name,
employers, and dates alone — it cannot reach them. Employment facts are
referenced by `employmentId`, and an id that doesn't resolve is a hard
validation failure rather than an invented employer.

Experiences run most-recent-first, but the check only compares roles whose
periods **don't overlap**. Two jobs held at the same time — a permanent role and
a concurrent contract — have no canonical order, and which reads better depends
on the posting, so either arrangement is accepted. A genuinely reversed list is
still caught.

The two halves live in separate tables and are joined only at render time, so
regenerating positioning for a new job rewrites one row and cannot touch the
other.

The builder at `/dashboard/profiles/[id]` takes tailored content as JSON — paste
a model's output and it validates against the same schema the write path uses.
Download stays disabled until it parses.

## Device gate

Only browsers approved in **Trueward Auth** (`auth.trueward.guru`,
[trueward-auth](https://github.com/luckydevstar/trueward-auth)) reach this
site — not even its sign-in page. `src/proxy.ts` runs the gate
(`src/lib/gate.ts`) before anything else: an unapproved browser is sent to
`/access`, which shows its device code and a **Request access** form; API calls
and server actions get a 403. The super admin approves requests in the
console, per site.

The Chrome extension can't rely on its requests carrying the site's cookies,
so it reads this browser's `tw_device` cookie and sends it as the
`x-trueward-device` header, which the gate accepts in its place — the same
device, approved the same way.

`src/lib/gate.ts` and `src/app/access/` are identical copies in the
application, the calendar and
[trueward-finance](https://github.com/luckydevstar/trueward-finance) — change
all three. The schema and the reasoning
behind it are in trueward-auth's README. Off unless `GATE_ENABLED=true`; the
other variables are in `.env.example`.

## Deploying

Vercel, free tier, no special configuration — which is the whole point. There is
no browser binary to trace and no `serverExternalPackages`. Background
generation runs in the functions it started from, inside their 300-second
`maxDuration`.

The queue runner's address is `resume_queue_setting.endpoint`, set to the
production URL by schema part 1. A preview or a local copy calling the same
database would never be called — the queue only drains on production.

Set the environment variables from `.env.example` in the project settings, and
turn off public sign-up in Supabase Auth (see *The first account*).
`SUPABASE_SERVICE_ROLE_KEY`, `UPLOADTHING_TOKEN` and `APP_ENCRYPTION_KEY` must
not carry the `NEXT_PUBLIC_` prefix — that prefix is what inlines a value into
the browser bundle.
