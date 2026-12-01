#!/usr/bin/env python3
"""
Upload ResQLink media files from WhatsApp export to Supabase Storage bucket 'resqlink-media'.
Requires environment variables:
  SUPABASE_URL="https://mfevwxeccikotpvitdpd.supabase.co"
  SUPABASE_SERVICE_ROLE_KEY="<your-service-role-key>"
Never commit or share your service-role key.
"""

import csv
import os
import sys
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path

MEDIA_DIR = Path("/Users/tanvi/Downloads/WhatsApp Chat - data")
CSV_PATH = Path("/Users/tanvi/Desktop/resqlink/incident_media.csv")


def main():
    supabase_url = os.environ.get("SUPABASE_URL", "https://mfevwxeccikotpvitdpd.supabase.co").rstrip("/")
    service_key = os.environ.get("SUPABASE_SERVICE_ROLE_KEY", "").strip()
    if not service_key:
        print("Error: Set SUPABASE_SERVICE_ROLE_KEY in your environment before running.", file=sys.stderr)
        sys.exit(1)

    with open(CSV_PATH, newline="", encoding="utf-8") as f:
        rows = list(csv.DictReader(f))

    uploaded = 0
    for row in rows:
        bucket = row["storage_bucket"]
        storage_path = row["storage_path"]
        filename = row["original_filename"]
        mime_type = row["mime_type"] or "application/octet-stream"
        local_file = MEDIA_DIR / filename

        if not local_file.exists():
            print(f"SKIP missing local file: {local_file}")
            continue

        encoded_path = urllib.parse.quote(storage_path, safe="/")
        url = f"{supabase_url}/storage/v1/object/{bucket}/{encoded_path}"
        data = local_file.read_bytes()

        req = urllib.request.Request(url, data=data, method="POST")
        req.add_header("Authorization", f"Bearer {service_key}")
        req.add_header("apikey", service_key)
        req.add_header("Content-Type", mime_type)
        req.add_header("x-upsert", "true")

        try:
            with urllib.request.urlopen(req, timeout=60) as resp:
                print(f"OK [{resp.status}] -> {storage_path}")
                uploaded += 1
        except urllib.error.HTTPError as e:
            body = e.read().decode("utf-8", errors="replace")
            print(f"FAIL [{e.code}] {storage_path}: {body}", file=sys.stderr)

    print(f"\nCompleted: {uploaded}/{len(rows)} files uploaded to '{bucket}'.")


if __name__ == "__main__":
    main()
