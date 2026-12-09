# Local setup and deployment

## Local app

1. Install Node.js and npm dependencies.
2. Create `.env.local` from `.env.example` and set the project's URL and publishable key.
3. Start the dev server with `npm run dev`.

## Local Supabase

Install Docker Desktop and the official Supabase CLI, then run `supabase start` and `supabase db reset`. Review migrations before applying them to any hosted project.

For the hosted project, create the first user in Supabase Authentication, copy its user UUID, then run this once in the SQL Editor as the project owner:

```sql
insert into public.app_members (user_id, display_name, role, active)
values ('AUTH_USER_UUID', 'Canteen administrator', 'admin', true);
```

Keep public sign-up disabled. Provision each staff account in Auth and add its UUID to `app_members` with the smallest role it needs. Never put a service-role key in this frontend.

## Static hosting

Build with `npm run build`; the output is `dist/`. Cloudflare Pages is the suggested public static host for this Vite app: connect the GitHub repository, set the build command to `npm run build`, the output directory to `dist`, and add the two `VITE_SUPABASE_*` build variables. Add a Pages `_redirects` rule of `/* /index.html 200` so client-side routes load. This app serves static assets; Cloudflare documents static asset requests as free and unlimited on its free and paid plans. Recheck current [Pages limits](https://developers.cloudflare.com/pages/platform/limits/) before launch.

Vercel's Hobby plan is free for personal and non-commercial use only under its current [terms](https://vercel.com/legal/terms); use a paid Vercel plan if this app supports a commercial canteen operation. No server secret belongs in frontend build variables.

Supabase Free currently includes 500 MB of database storage, 1 GB of file storage, and 5 GB of egress; projects with low activity can be paused after seven days. It does not provide downloadable database backups. Check the current [billing limits](https://supabase.com/docs/guides/platform/billing-on-supabase) and [production checklist](https://supabase.com/docs/guides/deployment/going-into-prod), and arrange periodic independent exports before storing live operational data. Free hosting keeps service cost at zero while usage remains within provider quotas, but it does not provide a durability or uptime guarantee.

## Migrations to apply before deploying the app

Apply these (in order) to the live database **before** deploying the matching app version, because the app reads the new columns:

1. `20261209100000_stock_view_created_at.sql` – adds `created_at` to `v_stock_by_batch` (oldest-first waste).
2. `20261209110000_post_close_waste.sql` – `counts_as_waste` on post-close stock-out reasons.
3. `20261209120000_front_can_reopen_today.sql` – Front can reopen today's closing.
4. `20261209130000_security_hardening_and_waste_reasons.sql` – waste insert guard, role check in `close_canteen_day`, new waste reasons.
5. `20261209140000_correct_batch_menu.sql` – `correct_production_batch` can also change the menu (batch dialog).
6. `20261209150000_rename_menu_item.sql` – Front and Admin can rename a menu (`rename_menu_item`).

Also check Auth settings in the Supabase dashboard: email confirmation is now on in `supabase/config.toml`; turn it on for the live project too. `public/_headers` (Cloudflare) and `vercel.json` carry the same security headers; keep them in step.
