#!/usr/bin/env python3
"""Before a release: what changed since the last one that the privacy policy
(tools/site/privacy/index.html) speaks about. CONTRIBUTING.md "Releasing".

  python3 tools/privacy_check.py            # since the latest v* tag
  python3 tools/privacy_check.py v0.1.14    # since that tag

It lists, it doesn't judge: read each item against the policy, and change the
code or the policy (with a new effective date) before releasing. Nothing
listed: nothing the policy covers changed.
"""

from __future__ import annotations

import re
import subprocess
import sys

# shipped code (not tests, docs or tools)
CODE = [
    "custom_components/room_tiles",
    "frontend/src",
    "firmware/components",
    "firmware/room_tiles.yaml",
    "app/android/app/src",
    "app/src",
]
TESTS = re.compile(r"(\.test\.ts|_test\.cpp|/tests?/)")

# what the policy promises, and the files that keep each promise
AREAS = {
    "Lock PINs (never logged; sealed from panels; remembered only encrypted on the device)": [
        "frontend/src/pin-store.ts",
        "firmware/components/room_tiles/signing.cpp",
        "firmware/components/room_tiles/signing.h",
        "firmware/components/room_tiles/actions.cpp",
    ],
    "Reports (never sent on their own; scrubbed; shown first)": [
        "frontend/src/core/report.ts",
        "frontend/src/report.ts",
        "frontend/src/errors.ts",
        "custom_components/room_tiles/report.py",
        "custom_components/room_tiles/model_report.py",
    ],
    "Google Home (what's kept; deleted when access is taken back)": [
        "app/android/app/src/google",
        "frontend/src/app/google-source.ts",
        "frontend/src/host/google-doc.ts",
        "frontend/src/data/local-shared.ts",
    ],
    "Google Drive (only its own files; drive.file)": [
        "app/android/app/src/main/java/com/roomtiles/app/GoogleDrivePlugin.java",
        "frontend/src/data/drive.ts",
    ],
    "The app's sign-in, logging and permissions": [
        "app/android/app/src/main/AndroidManifest.xml",
        "app/capacitor.config.json",
        "app/android/app/build.gradle",
        "app/package.json",
    ],
    "Back up and restore (what a copy holds)": [
        "custom_components/room_tiles/transfer.py",
    ],
}

# new lines that may mean a new connection, something logged, or something kept
LINE_CHECKS = {
    "a web address": re.compile(r"https?://(?!localhost|127\.0\.0\.1|example\.)"),
    "a network call": re.compile(r"\b(fetch\(|XMLHttpRequest|WebSocket\(|aiohttp|async_get_clientsession|requests\.|urllib|esp_http_client_init|HttpURLConnection|OkHttp)"),
    "logging that names a code or PIN": re.compile(r"(?i)(log|console\.|print|ESP_LOG).*\b(pin|code|password|token)\b"),
    "something kept on the device": re.compile(r"\b(localStorage\.setItem|indexedDB|Preferences\.set|SharedPreferences|Filesystem\.writeFile)"),
}


def git(*args: str) -> str:
    return subprocess.run(["git", *args], check=True, capture_output=True, text=True).stdout


def main() -> int:
    since = sys.argv[1] if len(sys.argv) > 1 else git("describe", "--tags", "--abbrev=0", "--match", "v*", "HEAD").strip()
    print(f"Changed since {since} - check each against tools/site/privacy/index.html:\n")
    found = False

    changed = set(git("diff", "--name-only", since, "--", *CODE).split())
    for area, paths in AREAS.items():
        hits = sorted(f for f in changed if any(f == p or f.startswith(p + "/") for p in paths))
        if hits:
            found = True
            print(f"* {area}")
            for f in hits:
                print(f"    {f}")

    diff = git("diff", "-U0", since, "--", *CODE)
    current = ""
    lines: dict[str, list[str]] = {}
    for line in diff.splitlines():
        if line.startswith("+++ "):
            current = line[6:]
            continue
        if not line.startswith("+") or line.startswith("+++") or TESTS.search(current):
            continue
        text = line[1:].strip()
        for what, rx in LINE_CHECKS.items():
            if rx.search(text):
                lines.setdefault(what, []).append(f"    {current}: {text[:140]}")
    for what, hits in lines.items():
        found = True
        print(f"* New lines with {what}:")
        print("\n".join(hits))

    deps = git("diff", since, "--", "frontend/package.json", "app/package.json", "app/android/app/build.gradle",
               "custom_components/room_tiles/manifest.json")
    added = [d[1:].strip() for d in deps.splitlines() if d.startswith("+") and not d.startswith("+++")
             and re.search(r"implementation|\"[@a-z][^\"]*\": \"[\^~]?\d|requirements", d)]
    if added:
        found = True
        print("* Dependencies added or changed (analytics, crash reporting or ads would break the policy):")
        for d in added:
            print(f"    {d}")

    if not found:
        print("Nothing the policy covers changed.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
