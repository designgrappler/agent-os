---
name: sync-vercel-env
description: Reads the local `.env` file, presents all keys found, lets you confirm an exclude list, then pushes the remaining keys to Vercel (Production + Preview) using the Vercel CLI.
whenToUse: When you need to sync local .env variables to Vercel after adding or changing environment variables locally. Run before deploying to ensure Vercel has the latest values.
---
# Sync Vercel Env
Reads the local `.env` file, presents all keys found, lets you confirm an exclude list, then pushes the remaining keys to Vercel (Production + Preview) using the Vercel CLI. Safe by default — never pushes access tokens, local-only vars, or anything you exclude.

## Trigger
Run `/sync-vercel-env` any time you want to sync local env vars to Vercel.

---

## Hard Constraints
- **Never push secrets that are local-only**: access tokens, personal API keys, and CLI credentials stay out of Vercel.
- **Always confirm before pushing**: show the final push list and wait for approval.
- **Overwrite-safe**: `vercel env add` with `--force` updates existing vars without error.
- **Zero assumptions**: if `.env` is missing or the Vercel CLI is not installed, stop and explain what's needed.

---

## Step 1 — Preflight Checks

Run both checks silently before asking anything.

```bash
# Check Vercel CLI is installed
vercel --version

# Check project is linked
cat .vercel/project.json 2>/dev/null || echo "NOT_LINKED"
```

If `vercel` is not installed: "Install the Vercel CLI first: `npm i -g vercel`, then run `vercel login` and `vercel link`."

If `NOT_LINKED`: "This project isn't linked to Vercel yet. Run `vercel link` in the project root first."

---

## Step 2 — Read `.env`

Read `.env` from the project root. Extract every non-comment, non-empty key.

Show the user:

```
Found X keys in .env:

  DATABASE_URL
  SUPABASE_URL
  SUPABASE_SERVICE_ROLE_KEY
  SUPABASE_ACCESS_TOKEN
  NODE_ENV
  PORT
  FRONTEND_URL
  ...

Default exclude list (local-only / CLI tokens / auto-set by Vercel):
  NODE_ENV, PORT, SUPABASE_ACCESS_TOKEN, [any key ending in _ACCESS_TOKEN or _CLI_TOKEN]

Anything else to exclude? (Enter key names separated by commas, or press Enter to accept defaults)
```

Wait for the user's response before continuing.

---

## Step 3 — Confirm Push List

Build the final push list by removing the exclude list from all keys found.

Show:

```
Will push these keys to Vercel (Production + Preview):

  ✓ DATABASE_URL
  ✓ SUPABASE_URL
  ✓ SUPABASE_SERVICE_ROLE_KEY

Excluded:
  ✗ NODE_ENV  (local-only)
  ✗ PORT  (local-only)
  ✗ SUPABASE_ACCESS_TOKEN  (CLI token — excluded)

Proceed? (yes / no)
```

Wait for confirmation. If the user says no, stop.

---

## Step 4 — Push to Vercel

For each key in the push list, read its value from `.env` and push via stdin — never log or echo the values in output:

```bash
# For each KEY in push list:
grep -m1 "^KEY=" .env | cut -d= -f2- | tr -d '\n' | vercel env add KEY production --force
grep -m1 "^KEY=" .env | cut -d= -f2- | tr -d '\n' | vercel env add KEY preview --force
```

**Notes:**
- `tr -d '\n'` strips the trailing newline that grep/cut add, preventing values stored with a `\n` suffix.
- `--force` updates existing vars atomically without a separate `rm` step (avoids the non-atomic delete-then-add race).
- Values containing `=` in the value portion are handled correctly by `cut -d= -f2-`.
- Quoted values (e.g. `KEY="some value"`) are not stripped of quotes by this approach — if your .env uses quotes, strip them manually or note the limitation.

Report progress as each key is pushed:
```
Pushing DATABASE_URL ... done
Pushing SUPABASE_URL ... done
Pushing SUPABASE_SERVICE_ROLE_KEY ... done
```

---

## Step 5 — Summary

```
## Vercel Env Sync Complete

Pushed to Production + Preview:
  ✓ DATABASE_URL
  ✓ SUPABASE_URL
  ✓ SUPABASE_SERVICE_ROLE_KEY

Excluded (not pushed):
  ✗ NODE_ENV, PORT, SUPABASE_ACCESS_TOKEN

Next: trigger a Vercel redeploy for the new values to take effect.
Run: `vercel redeploy` or trigger a redeploy from the Vercel dashboard.
```
