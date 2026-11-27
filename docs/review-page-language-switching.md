# Review-page-only language switching

Initial implementation completed on 27 November 2026. Publication and deployment are tracked in Git and Vercel.

## Result

The application interface always uses English. Only review tag labels and CSV review suggestion content follow the review language selection. The existing review language pill remains in the review hero and is removed from other storefront headers. Its choices remain English, Hindi, and Gujarati with native names in the review selector.

No page redesign, route changes, full-page reload, database migration, template rewrites, or duplicated topic records are required. The existing `parts.jsx` banner spacing edit is included in `remove-language` at the user's request.

## Files

- `frontend/src/storefront/StoreView.jsx`: permanent English interface/content context; the review language is passed only to ReviewFlow and its selector.
- `frontend/src/storefront/useReviewLanguage.js` (new): store-specific review-content preference, scoped to browser session storage.
- `frontend/src/storefront/i18n.js`: English-only interface catalog and English content field lookup; native language names only in the review selector, English language names in account preferences.
- `frontend/src/storefront/reviewTagLabels.js` (new): centralized labels for all seeded cafe, salon, medical-clinic, and retail-store topics, plus value, consultation, and comfort. Existing database-provided labels take precedence for custom topics.
- `frontend/src/storefront/ReviewFlow.jsx`: normalized English selected keys, selected-language suggestions, English messages, content language attributes, stale-request protection, and preservation of manually written drafts during language changes.
- `frontend/src/pages/Extra.jsx`: embedded menus, offers, and contact widgets remain English even with a language query parameter or a non-English store default.
- `backend/routes_public.py`: additive English empty-result message for live suggestions and authenticated preview.
- `frontend/src/storefront/ReviewFlow.test.jsx`: updated English empty-result assertion and real interface translator in existing review tests.
- `frontend/src/storefront/StoreView.language.test.jsx` (new): integrated language switching, navigation, refresh, store isolation, manual draft preservation, and late-response tests.
- `frontend/src/storefront/i18n.test.js` (new): permanent English interface/content fields, language names, seeded topic coverage, custom labels, and unchanged normalized keys.
- `frontend/src/pages/Extra.language.test.jsx` (new): English-only menu, offers, and contact embeds.
- `backend/tests/test_review_cooldowns.py`: exact English/Hindi/Gujarati CSV content selection, regeneration, strict tags/rating, and no language fallback in live and preview requests.

## Language state

`useReviewLanguage` uses `amp_review_language_<store ID or slug>` in session storage. English is the initial review-content language when enabled; stores that enable only another supported language retain that restriction. The hook honors each store's enabled languages. Switching stores does not reuse another store's selection.

The old global `amp_lang_*` local-storage preference is neither read nor updated. Existing saved preferences cannot translate the interface after refresh. The storefront root remains `lang="en"`. Translated tag labels and generated suggestion text carry their own language attributes.

`makeT()` always returns English UI strings, including review instructions, rating descriptions, notifications, voice errors, form labels, and navigation. `tr()` selects an English translation or the original base field for products, catalogs, and offers. Store-authored base content and customer-written reviews are preserved as authored; this change does not machine-translate user data.

Topic selection stores normalized English keys, rather than translated labels or database IDs. Keys remain unchanged when tags are displayed in Hindi or Gujarati. Requests continue using the existing format, for example:

```json
{"rating":5,"language":"gu","topics":["haircut","staff","styling"],"session_id":"existing-session"}
```

Language changes preserve the rating, selected keys, store, session, and manually written review draft. Regeneration retains the selected language and keys. Changing language while a request is pending invalidates the old response; it cannot replace the newer language's results. Changing topic selection also invalidates suggestions generated for the previous selection.

Account language preferences remain profile data and do not control the application interface. Their option names are displayed in English. Review dictation continues using the review content language, while its interface text and error messages remain English.

## API and database

Existing endpoints are retained:

- `POST /api/public/stores/{slug}/suggestions`
- `POST /api/public/review-preview`

Both return an additional `message` field: `null` when suggestions exist, otherwise:

> No reviews available in this language for your selected topics. Try selecting different topics or another language.

The frontend displays the same English message. Existing exact `language` and `rating` filters, strict tag matching, scope rules, per-store cooldowns, and regeneration exclusions remain intact. There is no fallback to another review language. No database schema or CSV format changes were made.

## Verification

- Frontend: **45 tests passed across 9 suites**.
- Backend: **22 review/cooldown integration tests passed**, including the new multilingual CSV and empty-preview tests. Tests used disposable `rct_*` MongoDB databases and left application data unchanged.
- Frontend production build: **passed** with `CI=true`, including warnings-as-errors.
- Python syntax compilation: passed.
- `git diff --check`: passed.

The frontend suite also retains existing voice input, clipboard, Google review handoff, and cooldown dashboard regressions. New coverage verifies Gujarati to Hindi to English switching, original English API keys, unchanged rating/session, regeneration, English navigation and content on other pages, refresh behavior, per-store preferences, stale responses, custom and industry tag labels, manual draft preservation, and embedded widgets.

Commands, from the repository root (PowerShell):

```powershell
$env:RUN_REVIEW_DB_TESTS='1'
backend/.venv/Scripts/python.exe -m pytest backend/tests/test_review_cooldowns.py -q --tb=short
```

Commands, from `frontend`:

```powershell
$env:CI='true'
npm.cmd test -- --watchAll=false --runInBand
npm.cmd run build
```

Custom topics use their existing `labels` map. If a custom topic lacks a selected-language label and has no built-in mapping, its English label is shown rather than inventing a translation or altering its key. Initial validation used component tests and a production build; publication and deployment are handled separately.
