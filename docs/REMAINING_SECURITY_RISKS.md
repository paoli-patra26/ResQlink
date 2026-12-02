# ResQLink Remaining Security Risks & External Dependencies

## 1. Unresolved Application Risks
- **EXIF / GPS Metadata Stripping:** `uploadImage()` validates magic bytes and renames files, but does not re-encode images on the server to strip EXIF/GPS metadata. *(Mitigation: add `sharp` re-encoding or strip EXIF in frontend before upload.)*
- **Malware Scanning:** Uploaded images are not scanned by an antivirus/malware engine (e.g., ClamAV or Cloudmersive).
- **In-Memory Rate Limiting:** `express-rate-limit` and `toolLimiter.js` use in-memory stores. Running multiple backend instances requires configuring a shared Redis store (`rate-limit-redis`).
- **Admin MFA on Existing MCP Keys:** Creating an MCP API key as an admin now requires `aal2` MFA, but subsequent `/mcp` calls using that key do not re-prompt for MFA per tool call (inherent to headless API keys).
- **PII in Imported Source Descriptions:** At least one imported WhatsApp/Facebook description contains a poster's name in free text (`SECURITY_TEST_RESULTS.md`; the raw dataset files and `data_quality_report.md` were removed from the repository on 2026-12-02 because they contained personal data).

## 2. External Infrastructure & Configuration Required
1. **Supabase Dashboard:**
   - Apply pending migration `supabase/migrations/20261201000008_incident_categories_and_locations.sql` if not yet applied on the target project.
   - Enable **Leaked Password Protection** and **Email Confirmation** in Supabase Auth settings.
   - Configure **Admin MFA** enrollment in the frontend for `admin` accounts (`REQUIRE_ADMIN_MFA=true`).
   - Verify **Point-in-Time Recovery (PITR)** / daily automated backups on Supabase.
2. **Edge / DDoS Protection (Cloudflare or Hosting Proxy):**
   - Put the frontend and backend API behind Cloudflare WAF / L7 DDoS protection with HTTPS enforcement.
   - Note: Cloudflare in front of the frontend domain does **not** protect `*.supabase.co` endpoints — Supabase endpoints rely on RLS, JWT auth, and Supabase's own edge protections.
3. **Production Secrets & CI:**
   - Set distinct production `SUPABASE_SERVICE_ROLE_KEY`, `ANTHROPIC_API_KEY`, and `CORS_ORIGINS` in the hosting platform's secret manager.
   - Run `npm audit` and secret scanning in CI before merging to `main`.
