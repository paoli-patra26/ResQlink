# ResQLink Extraction Summary

**Source Batch:** `WhatsApp Chat - data` (`_chat.txt`, 81 lines; 23 media files inspected: 22 images, 1 video)  
**Export Forward Timestamp:** `2026-11-30T21:24:37+05:30` (all messages forwarded by `Tanvi` into group `"data"`)

## Extracted Record Counts

| Deliverable / Table | Count | Notes |
| :--- | :---: | :--- |
| `incidents.csv` | 13 | 1 `Suspected cruelty`, 4 `Medical attention`, 8 `Abandonment / Lost & Found` |
| `incident_media.csv` | 23 | 17 `High`, 1 `Medium`, 5 `Unmatched` (all 23 files retained) |
| `community_posts.csv` | 2 | 1 `Feeder` group offer, 1 `Blood Donor` request (cat `Grey`) |
| `help_replies.csv` | 0 | Export contained forwarded posts only; no replies present |
| `adoption_listings.csv` | 8 | 5 `Adoption`, 2 `Fostering`, 1 `Rehoming` (`Kaashi`) |
| `facilities.csv` | 3 | `Petsfirst` (Kalyan Nagar), `NextDoorVets` (Kasavanahalli), `Friend For Animal Trust` |
| `rescuers.csv` | 2 | `Rashmi Mohan` (Ramamurthy Nagar), `Suraj Singh` (Ramamurthy Nagar / Facebook) |
| `private_contacts` (SQL seed only) | 13 | Isolated in `private_contacts` table; excluded from public CSVs |

## Media Matching Breakdown (`media_matching_report.csv`)

- **High (17):** Explicitly attached to messages or self-contained posters/screenshots (`00000019`–`00000024`, `00000026`, `00000027`, `00000029`, `00000032`, `00000033`, `00000035`, `00000036`, `00000039`–`00000042`).
- **Medium (1):** `00000025-PHOTO-2026-11-30-21-24-37.jpg` — sent immediately after Kalu's video (`00000024`), visually consistent with Kalu (thin black Indie dog with upright ears), but lacks an explicit caption.
- **Unmatched (5):**
  - `00000030`, `00000031`, `00000037`, `00000038`: Four photos of the same brown-and-white dog wearing an e-collar inside a blue wire cage, with no accompanying text or identifier in `_chat.txt`.
  - `00000034`: Graphic injury photo (tan Indie dog with severe open front-left leg fracture and exposed bone) with no text caption, location, or contact. Flagged `contains_sensitive_content = TRUE`.

## Key Highlights

- **Cross-source consolidation:** `inc_002` (Male Golden Retriever at Ramamurthy Nagar Police Station) was consolidated from `_chat.txt:9-11`, `00000026`, and `00000042`. `adopt_007` (Roxy) was consolidated from two distinct posters (`00000035` and `00000039`) sharing the same contact (`+91 7899769788`).
- **Non-Bengaluru case preserved:** `inc_007` (Hari, missing since August) is located in **Puttaparthy** and tagged accordingly without altering or fabricating Bengaluru coordinates.
