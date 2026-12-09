"""Mirror public preview images in Object Storage."""
import json
import os
from pathlib import Path
import re
import subprocess
import sys
import tempfile
from urllib.parse import unquote, urlencode, urlsplit
from urllib.request import HTTPRedirectHandler, Request, build_opener

ORIGINS = {"i.ytimg.com": "ytimg", "images.unsplash.com": "unsplash"}
LIMIT = 2_000_000
CACHE = "public, max-age=604800"


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        return None


opener = build_opener(NoRedirect())


def published_previews():
    base = os.environ["SUPABASE_URL"].rstrip("/")
    key = os.environ["SUPABASE_ANON_KEY"]
    for offset in range(0, 100000, 500):
        params = urlencode(dict(select="image_url,image_path", is_published="eq.true",
                                order="id.asc", limit=500, offset=offset))
        request = Request(f"{base}/rest/v1/parents_materials?{params}", headers={"apikey": key})
        with opener.open(request, timeout=20) as response:
            rows = json.load(response)
        yield from (row["image_url"] for row in rows if row["image_url"] and not row["image_path"])
        if len(rows) < 500:
            return
    raise RuntimeError("Published preview pagination limit reached")


def sources():
    pattern = re.compile(r'https://(?:i[.]ytimg[.]com|images[.]unsplash[.]com|img[.]youtube[.]com)/[^\s"\x27<>`]+')
    for file in Path("src").rglob("*"):
        if file.suffix in {".ts", ".tsx"} and not file.name.endswith((".test.ts", ".test.tsx")):
            yield from pattern.findall(file.read_text())
    yield from published_previews()


def map_source(url):
    parsed = urlsplit(url)
    host = parsed.hostname
    if host == "img.youtube.com":
        host = "i.ytimg.com"
    if parsed.scheme != "https" or host not in ORIGINS or parsed.netloc != parsed.hostname:
        return None
    path = unquote(parsed.path)
    if not re.fullmatch(r"/[A-Za-z0-9._/-]+", path) or any(
        part in {"", ".", ".."} for part in path[1:].split("/")
    ):
        return None
    query = "?w=400&fit=max&fm=jpg&q=82" if host == "images.unsplash.com" else ""
    prefix = "unsplash/v400" if host == "images.unsplash.com" else ORIGINS[host]
    return prefix + path, f"https://{host}{path}{query}"


def run_s3(*args):
    return subprocess.run(
        ["aws", "--endpoint-url", "https://storage.yandexcloud.net", "s3api", *args],
        capture_output=True, check=True, timeout=25,
    )


def upload(bucket, target, url):
    with opener.open(Request(url, headers={"Accept": "image/jpeg,image/*"}), timeout=15) as response:
        payload = response.read(LIMIT + 1)
        kind = response.headers.get_content_type()
    if not (kind == "image/jpeg" and 4 <= len(payload) <= LIMIT
            and payload.startswith(b"\xff\xd8") and payload.endswith(b"\xff\xd9")):
        raise ValueError("Invalid JPEG or image exceeds size limit")
    with tempfile.NamedTemporaryFile() as file:
        file.write(payload)
        file.flush()
        run_s3("put-object", "--bucket", bucket, "--key", target,
               "--body", file.name, "--content-type", kind, "--cache-control", CACHE)


def main():
    targets = dict(pair for source in sources() if (pair := map_source(source)))
    if not targets:
        raise RuntimeError("No matching preview URLs")
    bucket = os.environ["PREVIEW_BUCKET"]
    # One listing per run. Existing immutable preview paths are not downloaded again.
    result = run_s3("list-objects-v2", "--bucket", bucket, "--output", "json")
    existing = {item["Key"] for item in json.loads(result.stdout).get("Contents", [])}
    errors = 0
    uploaded = 0
    for target, url in sorted(targets.items()):
        if target in existing:
            continue
        try:
            upload(bucket, target, url)
            uploaded += 1
        except (OSError, ValueError, subprocess.SubprocessError) as error:
            print(f"Failed {target}: {type(error).__name__}", file=sys.stderr)
            errors += 1
    print(f"Candidates={len(targets)} uploaded={uploaded} failed={errors}")
    return int(errors > 0)


if __name__ == "__main__":
    sys.exit(main())
