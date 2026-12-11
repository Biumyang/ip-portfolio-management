# Development progress

| Stage | Record |
| --- | --- |
| 2026-12-10 · Architecture | Started with original SQLite entity and audit models. Planning dates derive from user-entered expiries and distinct configurable lead times. CSV and XLSX use a dry-run validation step before transactional import. The project has its own runtime and data. |
| 2026-12-10 · Core workflow | Implemented trademark and domain records, manual status changes and history, a calendar with configurable planning reminders, dashboard distributions, CSV and XLSX preview and export, role checks, and recoverable asset archiving. |
| 2026-12-10 · Local acceptance checkpoint | Eleven automated checks passed. In the desktop browser, verified CSV preview and selective import, a status change with visible history, custom calendar reminders, completion and the Simplified Chinese interface. Saved [dashboard](screenshots/dashboard.jpg) and [calendar](screenshots/calendar.jpg) screenshots. |
| 2026-12-11 · Release verification | All 11 tests passed with Node.js 24.24.0 and Python 3.14.11. Verified XLSX export and duplicate preview over loopback HTTP, and the Simplified Chinese portfolio and calendar at 390 CSS pixels in the in-app browser. Added [mobile screenshot](screenshots/mobile.jpg), English docs and CI. |
