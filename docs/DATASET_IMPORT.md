# Incident CSV Import (for the dataset teammate)

The source dataset stays in Google Drive. **The importer never changes your CSV.** It reads the file, validates every row, and only writes to Supabase when you add `--commit`.

## Columns (header row; order doesn't matter; case-insensitive)

| Column | Required | Format / allowed values |
|---|:-:|---|
| `external_key` | ✅ | Your stable source ID, e.g. `inc_014`. Letters, digits and `_ . : - /`. Used for duplicate protection. |
| `category` | ✅ | `medical_attention`, `suspected_cruelty`, `abandonment_lost_found`. Also accepts the old labels and short forms: `Medical attention`/`medical`, `Suspected cruelty`/`cruelty`, `Abandonment`/`abandoned` (sets subtype abandonment), `Lost and found`/`lost & found`, `lost`, `found` |
| `incident_subtype` | | Only for abandonment_lost_found: `abandonment`, `lost`, `found`. Leave empty if the source doesn't say |
| `description` | ✅ | Free text |
| `title` | | Generated from category + locality if empty |
| `sub_category` | | Free text (e.g. `Hit and run`) |
| `animal_type` | | e.g. `Dog`, `Cat` |
| `animal_count` | | Whole number |
| `breed_or_appearance`, `injury_or_condition` | | Free text |
| `medical_attention_required` | | `Yes` / `No` / `Unsure` (empty means Unsure) |
| `location_text`, `area_locality`, `city` | | `city` defaults to Bengaluru |
| `latitude`, `longitude` | | Decimal degrees. **Both or neither.** Leave blank if unknown. Never geocode a locality name into a point. |
| `location_uncertainty_m` | | Whole metres around the given coordinates, when they're approximate (e.g. `800`). Ignored without coordinates |
| `location_precision` | | `Exact` / `Approximate` / `Unknown`. Without coordinates this becomes Approximate (if there's a locality) or Unknown. |
| `incident_date` | | `YYYY-MM-DD` (when it happened) |
| `incident_time` | | `HH:MM` 24h, IST |
| `reported_at` | | ISO 8601 with offset, e.g. `2026-11-25T16:37:00+05:30` (when it was reported) |
| `rescue_status` | | `Reported`, `Under review`, `Verified`, `Assigned`, `Attending`, `In progress`, `Rescued`, `Closed`, `Unknown` (legacy `Pending` becomes Reported). Empty means `Unknown`. |
| `verification_status` | | `Unverified` (default), `Reviewed`, `Verified`, `Flagged`, `Rejected` |
| `additional_information` | | Free text |
| `missing_information` | | `;`-separated list; the importer adds anything else it finds missing |
| `source_name` | | e.g. `WhatsApp: Hope for voiceless` |
| `source_message_refs` | | `;`-separated message refs / timestamps |
| `image_reference` | | Storage path or Drive reference |

Empty values, `NA`, `N/A`, `null`, `none`, `unknown` and `-` are stored as **missing**. Nothing is made up.

**Do not include reporter names or phone numbers in this CSV.** Contact details belong in `private_contacts` and are handled separately.

## Run it
```powershell
cd backend
npm run import:csv -- ..\data\incidents_clean.csv            # dry run: summary only
npm run import:csv -- ..\data\incidents_clean.csv --commit   # write new rows
npm run import:csv -- ..\data\incidents_clean.csv --commit --update-existing   # also update rows whose external_key exists
```
Rows whose `external_key` is already in the database are **skipped** unless you pass `--update-existing`, so running the import twice is safe.
Rejected rows go to `backend/import-reports/<file>-rejected-<time>.csv` (git-ignored), with the line number and reason for each.
Each committed import is recorded in `audit_logs` (`action = import.incidents_csv`).
