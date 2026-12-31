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

The development server proxies `/api` to `http://127.0.0.1:8000`. Production serves the Dashboard and `/api/v1` on the same origin. Serve `privacy.html` at `/privacy` and use `index.html` as the SPA fallback. `VITE_API_BASE_URL` can override the API base at build time.

The sign-in button starts YurufuwaSystem OIDC at `/api/v1/auth/oidc/start`. The backend holds the Wikimf client secret and processes the callback. The common account manages display names and linked providers. The Dashboard displays the label returned by `/me`. Logout and account deletion affect Wikimf only. The LAN build retains its own test-login flow.

No demo records are shown by the app. Personal requests use the HttpOnly cookie session, `credentials: include`, and the CSRF token from `/me`. Personal records live in component memory. The privacy form sends only changed fields and applies the returned settings. A manual reading state update also returns the full record. Restoring automatic state returns an acknowledgment, so the detail view reloads if a record remains. Tokens are never stored in URLs or browser storage. Only the selected light/dark theme is persisted.

Routes include `/app`, `/app/library`, `/app/activity`, `/app/stats`, `/app/articles/:id`, `/app/achievements`, account/privacy settings, `/link-device/:id`, and `/u/:userId`. `/home` is a login landing alias. Library filters and Activity/Statistics periods are URL state. Public profiles have their own response type and do not fetch private APIs.

## Browser checks

Use a current browser with CSS container queries for the full responsive layout.
The build retains traditional max-width media queries for basic navigation in older
viewers. The CSS target does not guarantee compatibility with older JavaScript engines.

For privacy settings, also check an interrupted PATCH. Compare the server's current
visibility with the selected draft, including any previously enabled sharing options.
Rechecking is read-only. Recovery requires a fresh confirmation or an explicit save.
Switching accounts or completing reauthentication must never submit the draft.

Ship the API and Dashboard from the same Web release. If switching separately,
update the API first, then reload the Dashboard. Older clients still work but
cannot guard against concurrent visibility changes. An older API may reject
`visibility_limit` with 422. Never retry without the check. A 409 means the
update was refused. Read the current settings and review the preview again.

With the dev server running and Google Chrome installed, run both checks.

```powershell
npm.cmd test
node scripts/heavy-user-smoke.mjs
```

To run either check in Playwright WebKit, install that browser once with `npx.cmd playwright install webkit`, then set `$env:DASHBOARD_BROWSER='webkit'` before running the commands above. To test a preview server, set `$env:DASHBOARD_URL='http://127.0.0.1:4173'`. The heavy-user test checks scroll position and keyboard focus when returning to a delayed list, including when the reader starts another action before the results arrive. It also checks that switching pages preserves the filters and shows the count for the current page.

The browser smoke uses synthetic API fixtures. Its checks share one session and run in order, with account deletion last. It checks search, chart navigation, date and timezone filters, keyboard focus, theme selection, 320px at 200% text size, 390px and desktop layouts. It also verifies CSRF propagation, manual/automatic state, deletion and reload, privacy edits during a pending save, OIDC login and reauthentication redirects, common account labels, JSON download, device approval/revocation, public API separation and errors. Screenshots and its report are written to ignored `output/`. Live OIDC, Android, Chrome Extension and backend security need separate validation.
