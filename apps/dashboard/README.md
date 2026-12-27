# wikimf Dashboard

React + TypeScript + Vite. The interface uses [Material Design 3](https://m3.material.io/) with the reading concepts from the [dashboard design](../../docs/wikimf-dashboard-ui-design-v0.1.md) and the [API contract](../../packages/contracts/api.md).

The [overview](../../docs/dashboard/overview-desktop.png) groups the current library totals with the last seven days of reading. Choose a day to see sessions started on that date. A session crossing midnight can contribute time to both days. On [small screens](../../docs/dashboard/overview-mobile.png), use the search button to focus the Library search field and More to reach statistics, achievements, and settings. Appearance follows the system until you select a theme.

The [achievements example](../../docs/dashboard/achievements-mobile.png) shows a reader with seven articles and 47 minutes of reading. Unfinished goals show both progress and the remaining amount. All examples use synthetic data.

## Finding the implementation

| Change | Where to start in `src/` |
| --- | --- |
| Routes and login screens | `App.tsx` |
| Shared session, display name, timezone and settings updates | `auth.ts` |
| Navigation and returning to a row | `Shell.tsx`, `usePagePosition.ts`, `navigation.css` |
| Overview, milestones, empty states and reading rows | `Overview.tsx`, `components.tsx`, `journal.css` |
| Library, activity and statistics | `Records.tsx` |
| Article details and reading state | `Article.tsx` |
| Account, reauthentication and device pairing | `Settings.tsx` |
| Recording, visibility, export and deletion | `Privacy.tsx` |
| Light and dark colors, shared controls and page layouts | `styles.css`, `screens.css` |
| API requests, loading and errors | `api.ts`, `hooks.ts` |
| Dates, durations and coverage | `format.ts`, `../scripts/format-check.mjs` |

## Local development

Run these commands from `apps/dashboard`.

```powershell
npm.cmd install --cache .npm-cache
npm.cmd run dev
npm.cmd run build
```

The development server proxies `/api` to `http://127.0.0.1:8000`. Production should serve the Dashboard and `/api/v1` on the same origin, with SPA fallback to `index.html`. `VITE_API_BASE_URL` can override the API base at build time. OAuth provider credentials belong only in the Backend.

No demo records are shown by the app. Personal requests use the HttpOnly cookie session, `credentials: include`, and the CSRF token from `/me`. Personal records live in component memory. The display name and privacy forms share a save lock. They send only changed fields and apply the returned profile. A manual reading state update also returns the full record. Restoring automatic state returns an acknowledgment, so the detail view reloads if a record remains. Tokens are never stored in URLs or browser storage. Only the selected light/dark theme is persisted.

Routes include `/app`, `/app/library`, `/app/activity`, `/app/stats`, `/app/articles/:id`, `/app/achievements`, account/privacy settings, `/link-device/:id`, and `/u/:userId`. `/home` is the OAuth callback landing alias. Library filters and Activity/Statistics periods are URL state. Public profiles have their own response type and do not fetch private APIs.

## Browser checks

With the dev server running and Google Chrome installed, run both checks.

```powershell
npm.cmd test
node scripts/heavy-user-smoke.mjs
```

To run either check in Playwright WebKit, install that browser once with `npx.cmd playwright install webkit`, then set `$env:DASHBOARD_BROWSER='webkit'` before running the commands above. To test a preview server, set `$env:DASHBOARD_URL='http://127.0.0.1:4173'`. The heavy-user test checks scroll position and keyboard focus when returning to a delayed list, including when the reader starts another action before the results arrive. It also checks that switching pages preserves the filters and shows the count for the current page.

The browser smoke uses synthetic API fixtures. Its checks share one session and run in order, with account deletion last. It checks search, chart navigation, date and timezone filters, keyboard focus, theme selection, 320px at 200% text size, 390px and desktop layouts. It also verifies CSRF propagation, manual/automatic state, deletion and reload, privacy edits during a pending save, display name updates, JSON download, device approval/revocation, public API separation and errors. Screenshots and its report are written to ignored `output/`. Live OAuth, Android, Chrome Extension and backend security need separate validation.
