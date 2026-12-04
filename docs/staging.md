# A staging Supabase project

Production is the only database today, so every database change and every preview deployment risks real
data. A second Supabase project ("staging") gives a safe place to try migrations and click through the app.

> This describes the setup. The staging project has not been created yet.

## 1. Create it

1. In the Supabase dashboard create a project named e.g. `canteen-staging`.
2. In **Authentication**, keep email sign-ups enabled (the app uses account requests, see the README).
3. Copy the project's URL, publishable key and database connection string. Keep the connection string out of git.

## 2. Load the schema

Use the connection string explicitly, so nothing is "linked" and a later command cannot hit production by accident:

```powershell
npx supabase db push --db-url "postgresql://postgres:<password>@db.<staging-ref>.supabase.co:5432/postgres"
```

Always run a new migration on staging first and look at the result before pushing it to production.

## 3. Create a test admin

Sign up once from the staging app's sign-in screen, then activate that account in the SQL Editor
(from the README):

```sql
update public.app_members
set role = 'admin', active = true
where lower(email) = lower('YOUR_TEST_EMAIL');
```

Add menus and meat options from **Menu items** and **Manage**. A seed script is not included yet.

## 4. Keep previews away from production (Vercel)

In **Project -> Settings -> Environment Variables** set `VITE_SUPABASE_URL` and `VITE_SUPABASE_PUBLISHABLE_KEY`
for the **Preview** environment to the staging values, and leave the **Production** values as they are.
Without this, preview deployments of a pull request talk to the production database.

## Checklist for a database change

1. Write the migration in `supabase/migrations/`.
2. Push it to staging, then exercise the affected screens on a preview deployment.
3. Merge, then push the same migration to production.
