"""Copy the browser runtime from the user's Three.js source ZIP, without extracting the repo."""
import argparse
import hashlib
import json
from pathlib import Path
import zipfile

ROOT = Path(__file__).resolve().parent.parent
FILES = {
    "build/three.module.js": "three.module.js",
    "build/three.core.js": "three.core.js",
    "examples/jsm/controls/OrbitControls.js": "addons/controls/OrbitControls.js",
    "LICENSE": "LICENSE",
}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--archive", type=Path, default=ROOT.parent / "three.js-master.zip")
    args = parser.parse_args()
    archive = args.archive.resolve(strict=True)
    with zipfile.ZipFile(archive) as source:
        packages = [name for name in source.namelist() if name.count("/") == 1 and name.endswith("/package.json")]
        if len(packages) != 1:
            raise ValueError("Expected one repository-root package.json")
        prefix = packages[0].rsplit("/", 1)[0] + "/"
        package = json.loads(source.read(packages[0]))
        if package["name"] != "three":
            raise ValueError("This is not a Three.js source archive")
        # Read all inputs before writing; never call extractall on an arbitrary ZIP.
        contents = {target: source.read(prefix + original) for original, target in FILES.items()}
    target_root = ROOT / "vendor" / "three"
    for name, content in contents.items():
        target = target_root / name
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_bytes(content)
    with archive.open("rb") as stream:
        archive_hash = hashlib.file_digest(stream, "sha256").hexdigest()
    manifest = {
        "name": package["name"],
        "version": package["version"],
        "source_archive": archive.name,
        "source_sha256": archive_hash,
        "files": {name: hashlib.sha256(content).hexdigest() for name, content in contents.items()},
    }
    (target_root / "manifest.json").write_text(json.dumps(manifest, indent=2) + "\n", encoding="utf-8")
    print(f"Installed Three.js {package['version']} in {target_root}")
    print(f"Browser runtime: {sum(len(content) for content in contents.values()):,} bytes; MIT license retained.")


if __name__ == "__main__":
    main()
