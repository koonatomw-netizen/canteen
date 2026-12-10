# Try the app locally without Supabase or Docker

```powershell
npm install
npm run demo
```

Open <http://127.0.0.1:5199> and sign in. `npm run demo` starts a small fake of the Supabase API
(`scripts/demo-backend.cjs`, port 54321) and the Vite dev server (port 5199) together. Press Ctrl+C to stop both.

| Role | Email | Password |
|---|---|---|
| Admin | `admin@example.test` | `Test-1234` |
| Front | `front@example.test` | `Test-1234` |
| Kitchen | `kitchen@example.test` | `Test-1234` |
| Auditor (read only) | `auditor@example.test` | `Test-1234` |
| Manager | `manager@example.test` | `Test-1234` |
| Co-living | `coliving@example.test` | `Test-1234` |

These accounts exist only inside the fake backend. They do not work against any real project.

## What it is good for

Checking how screens look and behave on a desktop, tablet and phone (use the browser's device mode):
layout, the menu picker with 100 sample menus, quick-pick buttons, the "Made today" panel, the unclosed-days
reminder, dark mode and Thai.

## What it does not do

- **Data:** menus, meat options and one week of sample batches are generated at start-up. Recording or
  correcting a production batch, closing and reopening a day, their activity log, and the housekeeping schedule are remembered until the
  backend restarts. Anything else you save is accepted and forgotten, so most other pages stay empty.
- **No security or rules:** it does not enforce permissions (RLS), stock rules or database triggers.
  A change that passes here can still be rejected by the real database.
- **Local only:** it listens on `127.0.0.1`. Never point it at, or copy its keys into, a real project.

Use a staging project (see `docs/staging.md`) to check anything that depends on the database.

## Ports

`DEMO_APP_PORT` (default 5199) and `DEMO_BACKEND_PORT` (default 54321) change the ports.
