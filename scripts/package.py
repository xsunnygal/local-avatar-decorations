#!/usr/bin/env python3
"""Build the single LocalAvatarDecorations ZIP from an existing Vencord dist."""

import argparse
from pathlib import Path
from tempfile import NamedTemporaryFile
from zipfile import ZIP_DEFLATED, ZipFile


ROOT = Path(__file__).resolve().parents[1]
PLUGIN = Path("src/userplugins/localAvatarDecorations")
BUNDLE = "local-avatar-decorations.zip"
RELAY_FILES = (
    "Caddyfile.example", "listener.mjs", "member.mjs", "oauth.mjs",
    "plain-http.env.example", "proof.mjs", "public.env.example", "server.mjs",
)
DIST_FILES = (
    "patcher.js", "preload.js", "renderer.css", "renderer.js",
    "vencordDesktopMain.js", "vencordDesktopPreload.js",
    "vencordDesktopRenderer.css", "vencordDesktopRenderer.js",
)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("dist", type=Path, help="dist folder from a Vencord build that includes the plugin")
    args = parser.parse_args()
    dist = args.dist.expanduser().resolve()
    for name in DIST_FILES:
        if not (dist / name).is_file():
            parser.error(f"Missing Vencord build file: {dist / name}")
    if b"LocalAvatarDecorations" not in (dist / "vencordDesktopRenderer.js").read_bytes():
        parser.error("Build Vencord with LocalAvatarDecorations before packaging.")

    entries = [(ROOT / name, name) for name in ("README.md", "LICENSE", "scripts/package.py")]
    entries.extend((ROOT / "relay" / name, "relay/" + name) for name in RELAY_FILES)
    entries.extend((file, file.relative_to(ROOT).as_posix()) for file in sorted((ROOT / PLUGIN).rglob("*"))
                   if file.is_file() and file.suffix in {".ts", ".tsx", ".css"})
    for name in DIST_FILES:
        for suffix in ("", ".map", ".LEGAL.txt"):
            file = dist / (name + suffix)
            if file.is_file():
                entries.append((file, "dist/" + file.name))

    output = ROOT / BUNDLE
    with NamedTemporaryFile(dir=ROOT, prefix=".lad-package-", suffix=".zip", delete=False) as handle:
        temp = Path(handle.name)
    try:
        with ZipFile(temp, "w", compression=ZIP_DEFLATED) as archive:
            for file, name in entries:
                archive.write(file, name)
        with ZipFile(temp) as archive:
            invalid = archive.testzip()
            if invalid:
                raise RuntimeError(f"ZIP verification failed for {invalid}")
        temp.chmod(0o644)
        temp.replace(output)
    finally:
        temp.unlink(missing_ok=True)
    print(output)


if __name__ == "__main__":
    main()
