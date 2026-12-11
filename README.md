# IP Portfolio Management

A local workspace for trademark registrations, domains and IP operations. Track assets across jurisdictions and Nice classes, follow up on renewal dates and disputes, and audit changes through archival. Demo mode uses original Synthetic Demo Data and reserved test domains.

![IP portfolio overview with synthetic records](docs/screenshots/dashboard.jpg)

## Quick start

Use Node.js 24.24 or a newer security-patched Node.js 24 release, Python 3.12 or later for XLSX, and a current browser.

```sh
node --env-file-if-exists=.env backend/app/server.mjs
```

Open [http://127.0.0.1:4312](http://127.0.0.1:4312), select **Editor** and enter the demo workspace. The first run creates `data/portfolio-demo.sqlite` with 14 trademark records, seven domains and synthetic follow-up tasks. The interface offers English, Simplified Chinese and Traditional Chinese.

Copy [the environment example](.env.example) to a local `.env` file to change the port or run in private mode. Set `DEMO_MODE=false` and choose a local administrator username and password of at least 12 characters for the initial private database. Remove the bootstrap password from `.env` afterward. Each SQLite data file is bound to its original mode.

| Role | Workspace permissions |
| --- | --- |
| Viewer | Read assets, deadlines and record history, and export a portfolio |
| Editor | Viewer permissions plus asset changes, deadline tasks and imports |
| Administrator | Editor permissions plus archive/restore, global audit, rule configuration and account provisioning |

## Portfolio walkthrough

1. Review registration counts, filings, expiries, opposition and disputes on **Overview**. Select a jurisdiction or Nice class to open a filtered register.
2. Open **Trademarks** or **Domains**. Filter the directory or create an asset. Open a record, edit its details or change its status, and check the actor and previous state in the history. Administrators can archive assets and restore them from their audit entry.
3. Open **Deadlines**. Select a calendar date, or filter the queue for upcoming and overdue work. Create, complete and reopen a reminder or dispute task. Administrators can change planning offsets and timezone in **Settings**.
4. In **Import / Export**, download a CSV template, populate a synthetic file and preview it. Inspect ready, duplicate and invalid rows before committing the valid subset. Export active records by asset type as CSV or XLSX.
5. Enter as a demo administrator to inspect before/after snapshots in the **Audit trail**.

[Deadline calendar screenshot](docs/screenshots/calendar.jpg) · [Mobile screenshot](docs/screenshots/mobile.jpg)

## Architecture

```mermaid
flowchart LR
    UI["Browser UI"] --> API["Loopback HTTP API"]
    API --> Roles["Sessions and role checks"]
    API --> Assets["Asset and task validation"]
    API --> Exchange["CSV or bounded XLSX"]
    Exchange --> Preview["Import preview and duplicate checks"]
    Preview --> Assets
    Assets --> SQL[("SQLite assets, history and audit")]
    API --> Schedule["Deadline planning"]
    SQL --> Schedule
    Schedule --> API
```

The server owns validation and authorization. SQLite transactions write changes and their before/after audit snapshots. Revision checks protect changes from stale editors. Deadline suggestions derive from recorded expiry dates, a configurable timezone and different calendar-day offsets for trademark and domain work. Manual tasks and completion records persist independently of the deadline view.

Spreadsheet imports check headers, fields and duplicate records. Previews expire after 15 minutes, are bound to the initiating account and are revalidated in a transaction. A stale import rolls back as a unit.

## Build and tests

Browser assets are served directly. No npm packages are required for the application or core tests.

```sh
node tools/check.mjs
node --test tests/*.test.mjs
```

GitHub Actions is configured for macOS and Linux. The optional Playwright scenarios use an isolated, in-memory demo database and require a free loopback port 4312.

```sh
npm install --prefix .local/browser --no-package-lock playwright-core@1.66.0
export PLAYWRIGHT_BROWSERS_PATH="$PWD/.local/browser/browsers"
node .local/browser/node_modules/playwright-core/cli.js install --only-shell chromium
PLAYWRIGHT_MODULE="$PWD/.local/browser/node_modules/playwright-core/index.mjs" node tools/browser.mjs
```

Set `CAPTURE_BROWSER_SCREENSHOTS=true` to regenerate synthetic screenshots.

## Scope and limitations

- A deadline is a planning record based on user-entered dates and rules. Verify registry deadlines, grace periods and registrar settings independently. The workspace has no registry integrations, DNS lookups or outbound reminders.
- Imports support UTF-8 CSV and the first worksheet of XLSX, up to 8 MiB and 500 data rows. Formulas, external workbook links, macros and embedded objects are rejected. Preserve leading zeroes by storing reference numbers as text. XLSX export writes literal cells, and CSV export neutralizes formula-leading values.
- Local file permissions protect SQLite. The application does not encrypt it at rest or provide remote multi-tenant operation. The audit trail is append-only through the application API. A local user with filesystem privileges can edit the database directly.
- Validation messages, CSV headers and user-provided values keep their original language.

See [LICENSE](LICENSE), [third-party notices](THIRD_PARTY_NOTICES.md), [CHANGELOG.md](CHANGELOG.md) and [development progress](docs/PROGRESS.md).
