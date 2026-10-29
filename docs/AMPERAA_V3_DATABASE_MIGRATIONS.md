# Amperaa v3 — Database Migrations

All migrations are additive and idempotent. Nothing is dropped and no IDs or passwords change.

## Backup before deploying
`mongodump --uri "$MONGO_URL" --db "$DB_NAME" --out backup-$(date +%F)`
Restore: `mongorestore --uri "$MONGO_URL" --drop backup-YYYY-MM-DD`

## v3_backfill (seed.migrate_v3, every startup)
- stores without `enabled_languages` → `[default_language or "en"]`
- stores without `show_amperaa_branding` → `true`
- stores without `timezone` → `"Asia/Kolkata"`
- review_templates: upsert 40 HI/GU templates by unique `hash` (`$setOnInsert`, so existing templates and cooldowns are untouched)
- markers stored in the `migrations` collection

## v3_demo_languages (once)
- demo store `amperaa-demo`: `$addToSet enabled_languages [en, hi, gu]`

## Seed behaviour change
- Startup no longer re-hashes existing users' passwords from env values. Accounts are created only if missing.

## Rollback
Code rollback is safe. The new fields are ignored by older code. To remove them: `$unset` enabled_languages/show_amperaa_branding/timezone and delete templates where language ∈ {hi, gu} and source = "global".
