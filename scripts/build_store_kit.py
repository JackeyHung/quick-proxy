#!/usr/bin/env python3
"""Build & verify the Chrome Web Store release kit for JadeSwitch Proxy.

Reads `manifest.json`, packages the allowlisted extension files into
`<out>/<slug>-v<version>.zip`, verifies zip integrity (`zipfile.testzip()` and
`unzip -t` when available) and manifest consistency, validates or optionally
renders store graphics (1280x800 screenshot & 440x280 promo tile via Pillow),
and warns if `quick-proxy` has uncommitted Git changes.
"""

from __future__ import annotations

import argparse
import json
import os
import re
import shutil
import struct
import subprocess
import sys
import zipfile
from pathlib import Path

EXT_DIR = Path(__file__).resolve().parent.parent
DEFAULT_OUT_DIR = EXT_DIR.parent / "quick-proxy-store-kit"

PACKAGE_ALLOWLIST = (
    "manifest.json",
    "background.js",
    "proxy-parser.js",
    "i18n.js",
    "popup.html",
    "popup.css",
    "popup.js",
    "icons/icon16.png",
    "icons/icon32.png",
    "icons/icon48.png",
    "icons/icon128.png",
)

STORE_ASSETS = (
    ("screenshot-1280x800.png", (1280, 800)),
    ("promo-tile-440x280.png", (440, 280)),
)


def slugify(name: str) -> str:
    slug = re.sub(r"[^a-z0-9]+", "-", name.lower()).strip("-")
    return slug or "extension"


def load_manifest() -> dict:
    manifest_path = EXT_DIR / "manifest.json"
    if not manifest_path.exists():
        raise FileNotFoundError(f"manifest.json not found at {manifest_path}")
    data = json.loads(manifest_path.read_text(encoding="utf-8"))
    if data.get("manifest_version") != 3:
        raise ValueError(f"Expected manifest_version=3, got {data.get('manifest_version')!r}")
    if not str(data.get("name", "")).strip():
        raise ValueError("manifest.json missing non-empty name")
    if not str(data.get("version", "")).strip():
        raise ValueError("manifest.json missing non-empty version")
    return data


def inspect_png_header(path: Path) -> tuple[int, int, str]:
    """Read PNG width, height, and color mode using standard library only."""
    data = path.read_bytes()
    if len(data) < 26 or data[:8] != b"\x89PNG\r\n\x1a\n" or data[12:16] != b"IHDR":
        raise ValueError(f"Not a valid PNG file: {path}")
    width, height, _bit_depth, color_type = struct.unpack(">IIBB", data[16:26])
    mode_map = {0: "L", 2: "RGB", 3: "P", 4: "LA", 6: "RGBA"}
    return width, height, mode_map.get(color_type, f"UNKNOWN({color_type})")


def _load_font(size: int):
    from PIL import ImageFont

    candidates = [
        "/System/Library/Fonts/SFNS.ttf",
        "/System/Library/Fonts/Helvetica.ttc",
        "/System/Library/Fonts/Supplemental/Arial.ttf",
        "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf",
        "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf",
    ]
    for path in candidates:
        if Path(path).exists():
            try:
                return ImageFont.truetype(path, size)
            except Exception:
                continue
    return ImageFont.load_default()


def _render_assets_with_pillow(out_dir: Path, name: str, version: str) -> None:
    try:
        from PIL import Image, ImageDraw
    except ImportError:
        print(
            "[WARN] Pillow is not installed; skipping store asset rendering. "
            "Install Pillow (`pip install pillow`) to render PNG store graphics."
        )
        return

    icon_path = EXT_DIR / "icons" / "icon128.png"
    icon = Image.open(icon_path).convert("RGBA") if icon_path.exists() else None

    # 1. Screenshot 1280x800 RGB
    shot_path = out_dir / "screenshot-1280x800.png"
    shot = Image.new("RGB", (1280, 800), (15, 23, 42))
    draw = ImageDraw.Draw(shot)
    draw.rounded_rectangle((64, 64, 1216, 736), radius=28, fill=(248, 250, 252))
    draw.rounded_rectangle((64, 64, 1216, 176), radius=28, fill=(5, 150, 105))
    draw.rectangle((64, 140, 1216, 176), fill=(5, 150, 105))
    if icon is not None:
        resized = icon.resize((72, 72))
        shot.paste(resized, (104, 84), resized)
    title_x = 196 if icon is not None else 104
    draw.text((title_x, 90), name, fill=(255, 255, 255), font=_load_font(40))
    draw.text(
        (title_x, 140),
        f"v{version}  |  One-Line Browser-Only Proxy Switcher (Manifest V3)",
        fill=(209, 250, 229),
        font=_load_font(20),
    )

    bullets = [
        "Paste host:port:user:pass or bulk-import lists to switch browser IP",
        "Silent HTTP/HTTPS proxy auth + password masking, zero login popups",
        "Labels, pinning, search, one-click rotate, and custom bypass list",
        "Live exit IP with country flag, click-to-copy, ISP & latency check",
        "8 languages built in · 100% local storage · Open source, zero tracking",
    ]
    y = 240
    for bullet in bullets:
        draw.ellipse((116, y + 10, 130, y + 24), fill=(16, 185, 129))
        draw.text((150, y), bullet, fill=(15, 23, 42), font=_load_font(26))
        y += 74

    draw.rounded_rectangle((116, 630, 1164, 694), radius=14, fill=(236, 253, 245), outline=(16, 185, 129), width=2)
    draw.text(
        (144, 650),
        "Example: 203.0.113.10:8080:username:password   ->   Badge: ON",
        fill=(6, 95, 70),
        font=_load_font(24),
    )
    assert shot.size == (1280, 800) and shot.mode == "RGB"
    shot.save(shot_path, format="PNG")

    # 2. Promo tile 440x280 RGB
    promo_path = out_dir / "promo-tile-440x280.png"
    promo = Image.new("RGB", (440, 280), (6, 78, 59))
    pdraw = ImageDraw.Draw(promo)
    pdraw.rounded_rectangle((18, 18, 422, 262), radius=20, fill=(5, 150, 105))
    if icon is not None:
        picon = icon.resize((68, 68))
        promo.paste(picon, (38, 42), picon)
    pdraw.text((122, 48), name, fill=(255, 255, 255), font=_load_font(28))
    pdraw.text((122, 86), f"Manifest V3 · v{version}", fill=(209, 250, 229), font=_load_font(16))
    pdraw.text((38, 146), "One-Line Browser Proxy Switcher", fill=(255, 255, 255), font=_load_font(20))
    pdraw.text((38, 182), "host:port:user:pass -> Instant IP", fill=(236, 253, 245), font=_load_font(16))
    pdraw.text((38, 210), "8 Languages · Local-Only · MV3", fill=(209, 250, 229), font=_load_font(15))
    assert promo.size == (440, 280) and promo.mode == "RGB"
    promo.save(promo_path, format="PNG")
    print(f"[ASSETS] Rendered {shot_path.name} (1280x800 RGB) and {promo_path.name} (440x280 RGB)")


def ensure_and_verify_assets(out_dir: Path, name: str, version: str, render_assets: bool, skip_assets: bool) -> None:
    if skip_assets:
        print("[ASSETS] Skipped (--skip-assets).")
        return

    missing = [fname for fname, _ in STORE_ASSETS if not (out_dir / fname).exists()]
    if render_assets or missing:
        _render_assets_with_pillow(out_dir, name, version)

    for fname, expected_size in STORE_ASSETS:
        asset_path = out_dir / fname
        if not asset_path.exists():
            print(f"[WARN] Store asset missing: {asset_path}")
            continue
        w, h, mode = inspect_png_header(asset_path)
        if (w, h) != expected_size or mode != "RGB":
            raise ValueError(
                f"Invalid store asset {asset_path.name}: expected {expected_size} RGB, got {(w, h)} {mode}"
            )
        print(f"[ASSETS] Verified {asset_path.name}: {w}x{h} {mode} ({asset_path.stat().st_size} bytes)")


def collect_package_files() -> list[str]:
    """Collect allowlisted core files and sorted _locales/*/messages.json entries."""
    missing_files = [rel for rel in PACKAGE_ALLOWLIST if not (EXT_DIR / rel).exists()]
    if missing_files:
        raise FileNotFoundError(f"Missing allowlisted extension files: {', '.join(missing_files)}")

    locales_dir = EXT_DIR / "_locales"
    locale_files = (
        sorted(p.relative_to(EXT_DIR).as_posix() for p in locales_dir.glob("*/messages.json") if p.is_file())
        if locales_dir.is_dir()
        else []
    )
    if "_locales/en/messages.json" not in locale_files:
        raise FileNotFoundError("Missing required default locale file: _locales/en/messages.json")

    return [*PACKAGE_ALLOWLIST, *locale_files]


def build_package_zip(out_dir: Path, manifest: dict) -> Path:
    name = str(manifest["name"])
    version = str(manifest["version"])
    zip_name = f"{slugify(name)}-v{version}.zip"
    target_zip = out_dir / zip_name
    tmp_zip = out_dir / f".{zip_name}.tmp"

    package_files = collect_package_files()

    with zipfile.ZipFile(tmp_zip, "w", compression=zipfile.ZIP_DEFLATED) as zf:
        for rel in package_files:
            zf.write(EXT_DIR / rel, arcname=rel)

    # Verify zip integrity & manifest match
    with zipfile.ZipFile(tmp_zip, "r") as zf:
        bad = zf.testzip()
        if bad is not None:
            tmp_zip.unlink(missing_ok=True)
            raise RuntimeError(f"Zip integrity check failed on entry: {bad}")
        zip_manifest = json.loads(zf.read("manifest.json").decode("utf-8"))
        if zip_manifest.get("name") != name or zip_manifest.get("version") != version:
            tmp_zip.unlink(missing_ok=True)
            raise RuntimeError("Zip manifest.json does not match source manifest.json")

    os.replace(tmp_zip, target_zip)

    # Remove stale versioned store zips in the same output directory
    for old_zip in sorted(out_dir.glob("*-v*.zip")):
        if old_zip != target_zip:
            old_zip.unlink()
            print(f"[CLEAN] Removed superseded store zip: {old_zip.name}")

    # Run external `unzip -t` if available
    unzip_bin = shutil.which("unzip")
    if unzip_bin:
        res = subprocess.run([unzip_bin, "-t", str(target_zip)], capture_output=True, text=True)
        if res.returncode != 0:
            raise RuntimeError(f"unzip -t failed:\n{res.stdout}\n{res.stderr}")

    print(
        f"[PACKAGE] Built & verified {target_zip} "
        f"({len(package_files)} files, {target_zip.stat().st_size} bytes)"
    )
    return target_zip


def _clean_git_env() -> dict[str, str]:
    """Strip inherited GIT_* repo overrides (e.g. when invoked from git hooks)."""
    return {k: v for k, v in os.environ.items() if not k.startswith("GIT_")}


def check_git_tag_conflict(
    version: str,
    strict: bool = False,
    allow_retag: bool = False,
    repo_dir: Path | None = None,
) -> bool:
    """Block overwriting a store zip when Git tag v<version> already points to a different commit."""
    target_dir = repo_dir if repo_dir is not None else EXT_DIR
    if not (target_dir / ".git").exists():
        return True

    git_env = _clean_git_env()
    tag_name = f"v{version}"
    tag_ref = f"refs/tags/{tag_name}"
    tag_res = subprocess.run(
        ["git", "-C", str(target_dir), "rev-parse", "-q", "--verify", tag_ref],
        capture_output=True,
        text=True,
        env=git_env,
    )
    if tag_res.returncode != 0 or not tag_res.stdout.strip():
        return True

    tag_commit_res = subprocess.run(
        ["git", "-C", str(target_dir), "rev-parse", "-q", "--verify", f"{tag_ref}^{{commit}}"],
        capture_output=True,
        text=True,
        env=git_env,
    )
    head_res = subprocess.run(
        ["git", "-C", str(target_dir), "rev-parse", "-q", "--verify", "HEAD^{commit}"],
        capture_output=True,
        text=True,
        env=git_env,
    )
    if tag_commit_res.returncode != 0 or head_res.returncode != 0:
        print(
            f"[WARN] Unable to resolve commits for {tag_ref} vs HEAD in {target_dir}; "
            "skipping tag conflict check."
        )
        return True

    tag_commit = tag_commit_res.stdout.strip()
    head_commit = head_res.stdout.strip()
    if tag_commit == head_commit:
        print(f"[GIT] Tag {tag_name} matches HEAD ({head_commit[:7]}).")
        return True

    if allow_retag:
        print(
            f"[WARN] Git tag {tag_name} already points to {tag_commit[:7]} "
            f"(HEAD is {head_commit[:7]}), continuing due to --allow-retag."
        )
        return True

    if strict:
        print(
            f"[ERROR] Git tag {tag_name} already exists at {tag_commit[:7]}, "
            f"which differs from HEAD ({head_commit[:7]}).\n"
            f'Bump "version" in manifest.json before packaging a new release, '
            f"or pass --allow-retag to override.",
            file=sys.stderr,
        )
        return False

    print(
        f"[WARN] Git tag {tag_name} already points to {tag_commit[:7]} "
        f"(HEAD is {head_commit[:7]}). Bump manifest.json version before releasing "
        f"(enforced under --strict-git)."
    )
    return True


def check_git_clean(strict: bool = False, repo_dir: Path | None = None) -> bool:
    target_dir = repo_dir if repo_dir is not None else EXT_DIR
    if not (target_dir / ".git").exists():
        return True
    res = subprocess.run(
        ["git", "-C", str(target_dir), "status", "--porcelain"],
        capture_output=True,
        text=True,
        env=_clean_git_env(),
    )
    if res.returncode != 0:
        print(f"[WARN] Unable to check git status in {target_dir}: {res.stderr.strip()}")
        return True
    dirty_lines = [ln for ln in res.stdout.splitlines() if ln.strip()]
    if dirty_lines:
        print("[WARN] quick-proxy has uncommitted changes (commit & push before store submission so online PRIVACY.md matches):")
        for ln in dirty_lines:
            print(f"  {ln}")
        if strict:
            return False
    else:
        print("[GIT] quick-proxy working tree is clean.")
    return True


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Package & verify Chrome Web Store release kit.")
    parser.add_argument(
        "--out",
        type=Path,
        default=None,
        help="Output directory (defaults to ../quick-proxy-store-kit relative to quick-proxy/)",
    )
    parser.add_argument(
        "--render-assets",
        action="store_true",
        help="Re-render screenshot-1280x800.png and promo-tile-440x280.png with Pillow",
    )
    parser.add_argument(
        "--skip-assets",
        action="store_true",
        help="Skip store graphic asset verification/rendering (package zip only)",
    )
    parser.add_argument(
        "--strict-git",
        action="store_true",
        help="Exit non-zero if quick-proxy has uncommitted Git changes or if Git tag v<version> already points to another commit",
    )
    parser.add_argument(
        "--allow-retag",
        action="store_true",
        help="Allow packaging even if Git tag v<version> already exists on a different commit (overrides --strict-git tag guard)",
    )
    args = parser.parse_args(argv)

    manifest = load_manifest()
    if not check_git_tag_conflict(
        str(manifest["version"]),
        strict=args.strict_git,
        allow_retag=args.allow_retag,
    ):
        return 1

    out_dir = args.out.resolve() if args.out is not None else DEFAULT_OUT_DIR.resolve()
    out_dir.mkdir(parents=True, exist_ok=True)

    ensure_and_verify_assets(
        out_dir,
        name=str(manifest["name"]),
        version=str(manifest["version"]),
        render_assets=args.render_assets,
        skip_assets=args.skip_assets,
    )
    build_package_zip(out_dir, manifest)
    if not check_git_clean(strict=args.strict_git):
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
