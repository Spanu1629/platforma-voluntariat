#!/usr/bin/env python3
import hashlib
import json
import os
import re
import subprocess
import sys
import tarfile
from pathlib import Path


def aws(*args):
    cli = os.getenv("VOLUNTRACK_AWS_CLI", "aws")
    return subprocess.check_output(
        [cli, "--region", "eu-north-1", "--no-cli-pager", *args], text=True,
    ).strip()


def digest_from_archive(archive):
    with tarfile.open(archive, "r") as contents:
        index = json.load(contents.extractfile("index.json"))
        leaves = index["manifests"]
        if len(leaves) != 1 or leaves[0]["mediaType"] != "application/vnd.oci.image.manifest.v1+json":
            raise SystemExit("Expected one platform-specific OCI manifest.")
        expected = leaves[0]["digest"]
        manifest = contents.extractfile(f"blobs/{expected.replace(':', '/')}").read()
        if "sha256:" + hashlib.sha256(manifest).hexdigest() != expected:
            raise SystemExit("OCI manifest digest does not match the layout.")
        return expected


def publish(image_dir):
    subprocess.run(["sha256sum", "--strict", "-c", "SHA256SUMS"], cwd=image_dir, check=True, stdout=subprocess.DEVNULL)
    revision = (image_dir / "revision").read_text().strip()
    if not re.fullmatch(r"[a-f0-9]{40}", revision):
        raise SystemExit("Expected a complete source revision.")
    if (image_dir / "platform").read_text().strip() not in ("linux/arm64", "linux/amd64"):
        raise SystemExit("Unexpected platform.")
    plan = json.loads(aws("freetier", "get-account-plan-state", "--region", "us-east-1", "--output", "json"))
    if plan["accountPlanType"] != "FREE" or plan["accountPlanStatus"] != "ACTIVE":
        raise SystemExit("An active AWS Free Plan is required.")
    repository = aws("cloudformation", "describe-stacks", "--stack-name", "voluntrack-demo",
                     "--query", "Stacks[0].Outputs[?OutputKey=='RegistryUri'].OutputValue | [0]", "--output", "text")
    if not re.fullmatch(r"[0-9]{12}\.dkr\.ecr\.eu-north-1\.amazonaws\.com/[a-z0-9/-]+", repository):
        raise SystemExit("Unexpected private registry.")
    registry = repository.split("/", 1)[0]
    token = aws("ecr", "get-authorization-token", "--query", "authorizationData[0].authorizationToken", "--output", "text")
    skopeo = os.getenv("VOLUNTRACK_SKOPEO", "skopeo")
    published = {}
    with os.fdopen(os.memfd_create("ecr-auth"), "w+b") as auth, os.fdopen(os.memfd_create("oci-policy"), "w+b") as policy:
        auth.write(json.dumps({"auths": {registry: {"auth": token}}}).encode())
        auth.flush()
        policy.write(json.dumps({"default": [{"type": "reject"}],
                                 "transports": {"oci-archive": {"": [{"type": "insecureAcceptAnything"}]}}}).encode())
        policy.flush()
        for component in ("migrate", "backend", "frontend"):
            archive = image_dir / f"{component}.tar"
            expected = digest_from_archive(archive)
            tag = f"{component}-{revision}"
            repo_name = repository.split("/", 1)[1]
            lookup = ["ecr", "batch-get-image", "--repository-name", repo_name,
                      "--image-ids", f"imageTag={tag}", "--query", "images[0].imageId.imageDigest", "--output", "text"]
            state = aws(*lookup)
            if state == "None":
                auth.seek(0)
                policy.seek(0)
                result = subprocess.run(
                    [skopeo, "--policy", f"/proc/self/fd/{policy.fileno()}", "copy", "--preserve-digests",
                     "--dest-authfile", f"/proc/self/fd/{auth.fileno()}", f"oci-archive:{archive}",
                     f"docker://{repository}:{tag}"],
                    pass_fds=(auth.fileno(), policy.fileno()), capture_output=True,
                )
                if result.returncode:
                    raise SystemExit(f"Could not publish the {component} OCI image.")
                state = aws(*lookup)
            if state != expected:
                raise SystemExit(f"Private registry digest mismatch for the {component} OCI image.")
            published[component] = f"{repository}@{expected}"

    blocked = []
    for component, reference in published.items():
        digest = reference.split("@", 1)[1]
        image = ["--repository-name", repo_name, "--image-id", f"imageDigest={digest}"]
        aws("ecr", "wait", "image-scan-complete", *image)
        report = json.loads(aws("ecr", "describe-image-scan-findings", *image,
                                "--query", "{status:imageScanStatus.status,counts:imageScanFindings.findingSeverityCounts}",
                                "--output", "json"))
        if report["status"] != "COMPLETE":
            raise SystemExit(f"The security scan is unavailable for {component}.")
        counts = report["counts"] or {}
        if counts.get("CRITICAL", 0) or counts.get("HIGH", 0):
            blocked.append(f"{component} (critical: {counts.get('CRITICAL', 0)}, high: {counts.get('HIGH', 0)})")
    if blocked:
        raise SystemExit("Release blocked by ECR security findings: " + ", ".join(blocked))
    return published


if __name__ == "__main__":
    print(json.dumps(publish(Path(sys.argv[1]).resolve()), indent=2))
