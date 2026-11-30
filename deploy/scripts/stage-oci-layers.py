#!/usr/bin/env python3
import hashlib
import json
import re
import sys
import shutil
import tarfile
import tempfile
from pathlib import Path, PurePosixPath


def stage(artifacts, output):
    output.mkdir(parents=True, exist_ok=True)
    for component in ("migrate", "backend", "frontend"):
        with tarfile.open(artifacts / f"{component}.tar", "r") as contents:
            index = json.load(contents.extractfile("index.json"))
            for entry in index["manifests"]:
                manifest = json.load(contents.extractfile(blob_path(entry["digest"])))
                for layer in manifest["layers"]:
                    path = blob_path(layer["digest"])
                    filename = path.rsplit("/", 1)[1]
                    media = layer["mediaType"]
                    if not media.endswith((".tar+gzip", ".tar")):
                        raise SystemExit("Unsupported OCI layer for secret scanning.")
                    target = output / filename
                    if target.exists():
                        continue
                    digest = hashlib.sha256()
                    with contents.extractfile(path) as source, tempfile.TemporaryFile() as verified:
                        while part := source.read(1024 * 1024):
                            digest.update(part)
                            verified.write(part)
                        if digest.hexdigest() != filename:
                            raise SystemExit("OCI layer failed integrity check.")
                        verified.seek(0)
                        stage_regular_files(verified, target)


def stage_regular_files(blob, target):
    target.mkdir()
    with tarfile.open(fileobj=blob, mode="r:*") as layer:
        for member in layer:
            if not member.isfile():
                continue
            path = PurePosixPath(member.name)
            if path.is_absolute() or ".." in path.parts or not path.parts:
                raise SystemExit("Invalid OCI layer member path.")
            destination = target / path
            with layer.extractfile(member) as source:
                header = source.read(2)
                if ".gz" in destination.name and header != b"\x1f\x8b":
                    # Package metadata can contain .gz in the name without being gzip.
                    destination = destination.with_name(destination.name.replace(".gz", "_gz"))
                destination.parent.mkdir(parents=True, exist_ok=True)
                with destination.open("xb") as file:
                    file.write(header)
                    shutil.copyfileobj(source, file)


def blob_path(digest):
    if not re.fullmatch(r"sha256:[a-f0-9]{64}", digest):
        raise SystemExit("Unexpected OCI digest.")
    return f"blobs/{digest.replace(':', '/')}"


if __name__ == "__main__":
    stage(Path(sys.argv[1]), Path(sys.argv[2]))
