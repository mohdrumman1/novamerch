# NovaMerch Growth OS

## What this delivers

The Growth OS is an internal, permission-first work queue and reporting page at
`/admin/growth`. It reads the existing Leads and Operations Airtable bases,
generates actionable tasks, and stores only the resulting snapshot, task
decisions and target in the existing Cloudflare D1 binding. No customer messages,
advertisements, orders, invoices or CRM records are created by this feature.

The default target is A$10,000 in monthly **contribution**. This is not net
profit: overhead, acquisition cost, tax and any missing direct costs still need
to be accounted for. The target is editable in the admin panel. If any placed
order lacks a complete recorded cost, the aggregate contribution is shown as
not recorded rather than treated as zero.

## Automatic workflows

| Workflow | Trigger | Internal action | Human step |
|---|---|---|---|
| Enquiry triage | New, replied, mockup/quote requested, or a recent timestamped website enquiry | Prioritise a review task and offer an enquiry draft | Check the actual request and permission; reply if appropriate |
| Quote follow-up | Sent quote created at least 4 days ago, with no non-cancelled linked order | Queue a check-in draft | Verify the last conversation and that follow-up is appropriate |
| Invoice review | Sent/overdue invoice past due without a recorded full payment | Flag payment verification | Check the bank before requesting payment |
| Supplier reconciliation | Linked supplier record has no projected AUD cost, or Paid conflicts with a positive pending balance | Flag the discrepancy | Reconcile supplier invoice, freight and payments |
| Delivery check | Shipment marked delayed/exception or past its recorded ETA | Flag tracking review | Check carrier information and update the customer if needed |
| Repeat business | Completed order with a recorded delivered shipment at least 90 days old | Prepare one reorder review per order | Check recent contact and consent before any outreach |

Do Not Contact, suppressed, lost and not-interested leads are excluded from
enquiry tasks. An existing lead can submit another request without changing its
sales stage: the workflow reads the timestamp in the existing intake note to
create a fresh task. It does not retain the note or its contents in the snapshot.
A task can be marked handled, snoozed for one day, or reopened. These actions
only change Growth OS state; they do not update Airtable. The queue is capped
at 300 displayed tasks, with an explicit warning when more exist.

Templates cover requested enquiries, quote check-ins, club season packs, trade
workwear and reorders. They are editable as source code in
`admin-panel/src/lib/growth-workflows.ts`. The UI creates a personalised
copyable draft; it never sends or enrolls a recipient. A public address is not
consent. No cold outreach, paid ads, automated spending or supplier commitments
are enabled.

## Refresh and reporting

The Cloudflare scheduled handler refreshes every two hours during 7am–8pm
Sydney time. Cron expressions are UTC; the handler checks Sydney local time
(including daylight saving). The production schedule is configured on;
staging has no cron and the flag is off. Refreshes read Airtable in pages,
throttle requests per base and use a D1 lease and five-minute cooldown to
prevent overlapping runs. A failed refresh keeps the last successful snapshot
and displays the failure. A missing binding or source is never interpreted as
zero sales.

The Growth OS page checks D1 every minute while visible and refreshes from
Airtable if the snapshot is over 15 minutes old. Other operational admin pages
refresh their Airtable data every five minutes while visible and on returning
to the tab. A refresh does not overwrite edits while a write is in flight;
failed table reads preserve the last loaded data. These intervals are not
real-time push. Keep an eye on Airtable API allowances and rate limits,
especially with multiple open admin tabs.

The 30-day view uses lead creation, quote creation and order placement dates.
It is not a cohort conversion rate. Order revenue is based on ex-GST line
items, and projected contribution deducts recorded goods and transport costs.
Supplier projected costs must exclude the separately recorded order transport
cost, consistent with the existing admin calculator. Reconcile actual costs
before using a projection as a profit figure. Quote totals and values are not
cash received. The price calculator uses margin on ex-GST selling price, not
markup, and requires explicit costs; it is not a binding quote.

## Install and verify

Work from a clean checkout at the patch's base commit, or resolve any conflicts
against the current main branch. Review the diff first. Recommended Node 24.

1. In the repository root, apply the supplied mail-format patch:
   `git am /path/to/novamerch-growth-os.patch`
   Alternatively use `git am --abort` if a conflict occurs; do not force-push.
2. In `admin-panel`, run `npm ci`, `npm test`,
   `npx tsc --noEmit --incremental false` and
   `npx opennextjs-cloudflare build`. Run `npm run test:smoke`
   after the build for local HTTP checks. A safe bundle check is
   `npx wrangler deploy --dry-run --env=""`.
3. Confirm the Worker has its existing `DB` D1 binding and the
   `AIRTABLE_API_KEY` secret with read access to both configured bases.
   Confirm `AIRTABLE_LEADS_BASE_ID` and `AIRTABLE_OPERATIONS_BASE_ID`
   point to the intended bases. Never put the key in source control or chat.
   Existing admin login and session secrets remain required.
4. Check migration status with
   `npx wrangler d1 migrations list DB --remote --env=""`.
   With the owner's production rollout approval, apply pending migrations
   using `npx wrangler d1 migrations apply DB --remote --env=""`, then
   deploy the built Worker through the existing Cloudflare release process
   (`npm run deploy` if that is the approved production path). Review all
   pending migrations first. Staging explicitly has no production routes or
   Airtable IDs. Before a staging deploy, configure separate staging base IDs,
   a read-only Airtable token for those bases, and unique admin secrets.
   Check the dry run for the staging Worker name, staging D1 and no production
   route. Never reuse production credentials for staging.
5. Sign in to `/admin/growth`, refresh once, confirm source and date, inspect
   a task link, test snooze/reopen, and compare counts and costs with Airtable.
   Check the next scheduled Worker event and the displayed refresh timestamp.
   The production flag `GROWTH_SCHEDULE_ENABLED` must be `true`.
   Set it to `false` and deploy to stop scheduled refreshes; manual refresh
   remains available. Remove the cron from Wrangler if the trigger itself
   should be disabled. Existing snapshot and task history remain in D1.

The automated test suite exercises rules, missing costs, duplicate suppression,
source pagination, D1 persistence, cooldown, failure retention and timezone
handling using synthetic records and a local SQLite database. The HTTP smoke
test uses local-only credentials to check authentication, the page, missing
bindings and cross-origin rejection. No production credentials are required.
Live bindings and actual scheduled execution must be verified after an
approved deployment.

## Review notes

The admin dependency audit initially reported a critical Next.js advisory and
several build-tool advisories. The admin now pins Next.js, its ESLint config,
OpenNext and Wrangler to tested versions. Targeted overrides address vulnerable
transitive packages. In particular, the glob override crosses a major version;
re-run the OpenNext build and Wrangler dry run when changing these tools, and
remove the override when upstream versions include the fix. Run `npm audit`
again at release time: advisory results change.

The review also checked repeat enquiries, suppressed leads, duplicate and
converted quotes, missing costs, partial deliveries, Sydney date boundaries,
concurrent refreshes, failed source reads, audit-log rollback, CSRF and expired
sessions. Tests cannot establish that production bindings or permissions work.
