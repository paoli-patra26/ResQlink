# ResQLink Data Quality Report

**Source Batch:** `WhatsApp Chat - data`  
**Verification Status:** All extracted records default to `Unverified` pending human review.

---

## 1. Missing Media & Omitted Files

- **`00000028` (`video omitted` at `_chat.txt:67`):** Referenced in `inc_009` (abandoned male dog in Shanti Layout, Ramamurthy Nagar near BBMP Hospital). The video file was not included in the WhatsApp export.
- **`video omitted` at `_chat.txt:50`:** Referenced in `inc_006` (forceful removal/abduction of a dog family). No video file or location was included.

## 2. Potential Duplicates (Not Automatically Merged)

- **`adopt_004` (`_chat.txt:41-43`) vs. `adopt_005` (`00000033`):** Both describe a ~2-month-old female Indie pup bitten/attacked by another dog needing foster/adoption. However, `_chat.txt:41-43` lists `9821622633` while `00000033` lists `9738989815`, and neither gives a locality. Kept separate and flagged for review.

## 3. Contradictions & Discrepancies

- **Kalu (`inc_008`) last-seen date:** `_chat.txt:62` states *"missing since 10th Nov"*, whereas poster `00000023` states *"LAST SEEN: 16th November (Approx. 8:00–8:30 AM)"*. Recorded `2026-11-16T08:15:00+05:30` from the poster and flagged for review.
- **Chutki (`adopt_002`, `00000020`) gender typo:** Poster shows the female symbol (`♀`) and text *"change her life"*, but the label reads `"male"` (likely a cropped `"Fe"`). Recorded as `Female` and flagged for review.
- **Grey (`post_002`, `_chat.txt:25-40`) urgency date:** Blood transfusion was needed *"immediately today \*NOW\* 28/11/26"*, while the message was forwarded on `30/11/26`. Flagged to verify whether the need is still active.

## 4. Insufficient / Sparse Records Flagged for Review

- **`inc_003` (`_chat.txt:12`):** `"Hosakote onee more case"` — no species, condition, exact address, or contact. Defaulted to `Medical attention` for triage; marked `Insufficient` and `flag_for_review = TRUE`.
- **`inc_001` (Begur):** Missing exact street/landmark, photo, and specific medical symptoms.
- **`inc_004` (Sharada Nagar, Yelahanka):** Missing contact info, exact count, and photos.
- **`inc_006` (Abducted dog family):** Missing location, contact, and omitted video.
- **`inc_011` (Dasarahalli dog with jar on head):** Needs exact street beyond utility pole `129/FC/BN/B6/5` and reporter phone.
- **Facilities (`fac_001`–`fac_003`):** Extracted from mentions/posters only; addresses, hours, and coordinates are not fabricated and remain `NULL` (`completeness_status = Insufficient`).

## 5. Privacy & Sensitive Content Flags

- **PII in images (`contains_pii = TRUE`):** 12 poster images (`00000019`–`00000021`, `00000023`, `00000027`, `00000032`, `00000033`, `00000035`, `00000039`–`00000041`) display phone numbers directly in the artwork. Under the RLS policy in `supabase_schema.sql`, `incident_media` rows with `contains_pii = TRUE` are blocked from public `anon` reads until redacted or approved.
- **Graphic injury (`contains_sensitive_content = TRUE`):** `00000034` shows an exposed bone fracture and is marked sensitive.
