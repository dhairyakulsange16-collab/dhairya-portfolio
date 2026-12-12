import os
import json
import re

workspace = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
json_path = os.path.join(os.path.dirname(os.path.abspath(__file__)), "local_mapped_drive_files.json")
with open(json_path, "r", encoding="utf-8") as f:
    drive_files = json.load(f)

projects_path = os.path.join(workspace, "src", "data", "projects.ts")
with open(projects_path, "r", encoding="utf-8") as f:
    content = f.read()

json_str = re.search(r"export const PROJECTS: Project\[\] = (\[[\s\S]*?\]);", content).group(1)
projects = json.loads(json_str)

drive_file_map = {item["fileId"]: item for item in drive_files}

drive_count = len(drive_files)
site_count = len(projects)
manual_approved = 0
mismatches = 0

with open(os.path.join(workspace, "tools", "manual-sources.json"), encoding="utf-8") as manifest:
    expected_manual = {item["id"] for item in json.load(manifest) if item.get("approved")}

removed_path = os.path.join(workspace, "tools", "removed-videos.json")
removed_drive_ids = set()
if os.path.exists(removed_path):
    with open(removed_path, encoding="utf-8") as rf:
        removed_drive_ids = {item["driveFileId"] for item in json.load(rf) if item.get("driveFileId")}

expected_active_drive = set(drive_file_map) - removed_drive_ids
actual_manual = {p["id"] for p in projects if p.get("source") == "manual-local"}
actual_drive = {p["driveFileId"] for p in projects if p.get("source") != "manual-local"}
mismatches += len(actual_manual ^ expected_manual) + len(actual_drive ^ expected_active_drive)
mismatches += len(projects) - len({p["id"] for p in projects})

for directory, _, filenames in os.walk(os.path.join(workspace, "public", "assets")):
    for name in filenames:
        if os.path.getsize(os.path.join(directory, name)) > 50_000_000:
            print("Oversized asset:", name)
            mismatches += 1

for p in projects:
    # Verify optimized delivery assets: previewSrc, sdSrc, posterSm, posterLg (hdSrc is optional / external)
    for v_key in ("previewSrc", "sdSrc"):
        rel_v = p.get(v_key)
        if not rel_v:
            print(f"Missing {v_key} on:", p["id"])
            mismatches += 1
        else:
            v_abs = os.path.join(workspace, "public", rel_v.lstrip("/"))
            if not os.path.exists(v_abs) or os.path.getsize(v_abs) < 1000:
                print(f"Missing or empty {v_key} file:", rel_v)
                mismatches += 1

    if p.get("videoPath"):
        v_abs = os.path.join(workspace, "public", p["videoPath"].lstrip("/"))
        if not os.path.exists(v_abs) or os.path.getsize(v_abs) < 1000:
            print("Mismatch fallback videoPath:", p["videoPath"])
            mismatches += 1

    for p_key in ("posterSm", "posterLg", "posterPath"):
        rel_p = p.get(p_key)
        if not rel_p:
            print(f"Missing {p_key} on:", p["id"])
            mismatches += 1
        else:
            p_abs = os.path.join(workspace, "public", rel_p.lstrip("/"))
            if not os.path.exists(p_abs) or os.path.getsize(p_abs) < 100:
                print(f"Missing or empty {p_key} file:", rel_p)
                mismatches += 1

    # Check source: manual-local is approved exception
    if p.get("source") == "manual-local":
        manual_approved += int(p["id"] in expected_manual)
    else:
        if p["driveFileId"] not in drive_file_map:
            print("Mismatch driveFileId:", p["title"])
            mismatches += 1

print(f"Drive files found: {drive_count}, videos in site: {site_count}, manual approved: {manual_approved}, mismatches: {mismatches}")

raise SystemExit(1 if mismatches else 0)
