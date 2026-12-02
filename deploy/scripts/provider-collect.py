"""Reconcile official usage observations through the existing quota writer."""

import argparse
from datetime import datetime, timedelta, timezone
from email.utils import parsedate_to_datetime
import json
import os
from pathlib import Path
import re
import subprocess
import sys
import tempfile
from urllib.request import HTTPRedirectHandler, ProxyHandler, Request, build_opener


AWS = ("aws", "--region", "eu-north-1", "--no-cli-pager")
STACK = "/voluntrack-demo"
RESPONSE_LIMIT = 4 * 1024 * 1024

R2_OPERATIONS = """
query($account: string!, $start: Time!, $end: Time!) {
  viewer { accounts(filter: {accountTag: $account}) {
    r2OperationsAdaptiveGroups(limit: 10000, filter: {datetime_geq: $start, datetime_lt: $end}) {
      sum { requests }
      confidence(level: 0.99) { sum { requests { estimate lower upper } } }
      dimensions { bucketName actionType }
    }
  } }
}
"""
R2_STORAGE = """
query($account: string!, $start: Time!, $end: Time!) {
  viewer { accounts(filter: {accountTag: $account}) {
    r2StorageAdaptiveGroups(limit: 10000, filter: {datetime_geq: $start, datetime_lt: $end}) {
      max { payloadSize metadataSize }
      dimensions { bucketName datetime }
    }
  } }
}
"""
CLASS_A = {
    "ListBuckets", "PutBucket", "ListObjects", "ListObjectsV2", "PutObject", "CopyObject",
    "CompleteMultipartUpload", "CreateMultipartUpload", "LifecycleStorageTierTransition",
    "ListMultipartUploads", "UploadPart", "UploadPartCopy", "ListParts",
    "PutBucketEncryption", "PutBucketCors", "PutBucketLifecycleConfiguration",
}
CLASS_B = {
    "HeadBucket", "HeadObject", "GetObject", "UsageSummary", "GetBucketEncryption",
    "GetBucketLocation", "GetBucketCors", "GetBucketLifecycleConfiguration",
}
FREE_R2_OPERATIONS = {"DeleteObject", "DeleteBucket", "AbortMultipartUpload"}


class InvalidObservation(Exception):
    pass


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        return None


def number(value):
    if type(value) is not int or not 0 <= value < 10**14:
        raise InvalidObservation("invalid usage counter")
    return value


def instant(value):
    try:
        result = datetime.fromisoformat(value.replace("Z", "+00:00"))
        if result.tzinfo is None:
            raise ValueError
        return result.astimezone(timezone.utc)
    except (AttributeError, TypeError, ValueError):
        raise InvalidObservation("invalid observation time") from None


def resend_usage(payload, now):
    values, resets = [], []
    try:
        for period, limit, days in (("daily", 100, 1), ("monthly", 3000, 33)):
            row = payload["emails"][period]
            used = number(row["used"])
            if number(row["limit"]) != limit or used > limit:
                raise InvalidObservation("unexpected Resend plan or usage")
            reset = instant(row["resets_at"])
            if not now < reset <= now + timedelta(days=days, minutes=5):
                raise InvalidObservation("stale Resend quota window")
            values.append(used)
            resets.append(reset.isoformat())
    except (KeyError, TypeError):
        raise InvalidObservation("incomplete Resend quota data") from None
    return values, resets


def r2_operations(rows, buckets):
    if not isinstance(rows, list) or len(rows) >= 10000:
        raise InvalidObservation("incomplete R2 operation data")
    writes, reads = 0, 0
    try:
        for row in rows:
            requests = number(row["sum"]["requests"])
            bounds = row["confidence"]["sum"]["requests"]
            if any(type(bounds[key]) not in (int, float) or bounds[key] != requests
                   for key in ("estimate", "lower", "upper")):
                raise InvalidObservation("sampled R2 operation data")
            dimensions = row["dimensions"]
            bucket, action = dimensions["bucketName"], dimensions["actionType"]
            if bucket and bucket not in buckets:
                raise InvalidObservation("unexpected R2 operation bucket")
            if not isinstance(action, str) or not action:
                raise InvalidObservation("unknown R2 operation type")
            if action in FREE_R2_OPERATIONS:
                continue
            # Put unclassified actions in both reserves so a new action cannot
            # create spare capacity through an incomplete pricing map.
            if action not in CLASS_B:
                writes += requests
            if action not in CLASS_A:
                reads += requests
    except (KeyError, TypeError):
        raise InvalidObservation("incomplete R2 operation data") from None
    return number(writes), number(reads)


def r2_storage(rows, buckets, now):
    if not isinstance(rows, list) or len(rows) >= 10000:
        raise InvalidObservation("incomplete R2 storage data")
    latest = {}
    try:
        for row in rows:
            bucket = row["dimensions"]["bucketName"]
            time = instant(row["dimensions"]["datetime"])
            if bucket not in buckets or time > now + timedelta(minutes=5):
                raise InvalidObservation("unexpected R2 storage bucket or time")
            size = number(row["max"]["payloadSize"]) + number(row["max"]["metadataSize"])
            if bucket not in latest or time > latest[bucket][0]:
                latest[bucket] = (time, size)
            elif time == latest[bucket][0] and size != latest[bucket][1]:
                raise InvalidObservation("conflicting R2 storage observations")
    except (KeyError, TypeError):
        raise InvalidObservation("incomplete R2 storage data") from None
    if latest.keys() != buckets or not latest:
        raise InvalidObservation("incomplete R2 bucket coverage")
    oldest = min(time for time, _ in latest.values())
    if now - oldest > timedelta(hours=4):
        raise InvalidObservation("stale R2 bucket snapshot")
    return number(sum(size for _, size in latest.values())), oldest.isoformat()


def expected_reserves(provider, values, markers, previous, now):
    expected = ["-"] * len(values)
    if previous is None:
        return expected
    for index, value in enumerate(values):
        before = number(previous["values"][index])
        old_marker = instant(previous["markers"][index])
        marker = instant(markers[index])
        if marker < old_marker:
            raise InvalidObservation("provider observation moved backwards")
        if value >= before:
            continue
        if provider == "resend":
            explained = old_marker <= now < marker
        elif index == 0:
            explained = old_marker < marker
        else:
            explained = old_marker.date() < marker.date()
        if not explained:
            raise InvalidObservation("unexplained decrease in reported usage")
        expected[index] = str(before)
    return expected


def aws_json(*args, env=None):
    try:
        response = subprocess.run([*AWS, *args, "--output", "json"], env=env, check=True,
                                  capture_output=True, timeout=15)
        return json.loads(response.stdout)
    except (OSError, ValueError, subprocess.SubprocessError):
        raise InvalidObservation("AWS credential or parameter lookup failed") from None


def monitoring_token(provider):
    role = os.environ.get("VOLUNTRACK_QUOTA_MONITOR_ROLE_ARN", "")
    match = re.fullmatch(r"arn:aws:iam::([0-9]{12}):role/[A-Za-z0-9+=,.@_/-]+", role)
    if match is None:
        raise InvalidObservation("monitoring IAM role is missing or invalid")
    name = {"r2": "cloudflare-analytics", "resend": "resend-usage"}[provider]
    path = f"{STACK}/monitor/{name}"
    parameter_arn = f"arn:aws:ssm:eu-north-1:{match[1]}:parameter{path}"
    policy = json.dumps({"Version": "2012-10-17", "Statement": [
        {"Effect": "Allow", "Action": "ssm:GetParameter", "Resource": parameter_arn},
        {"Effect": "Allow", "Action": "kms:Decrypt",
         "Resource": f"arn:aws:kms:eu-north-1:{match[1]}:key/*",
         "Condition": {
             "StringEquals": {"kms:ViaService": "ssm.eu-north-1.amazonaws.com",
                              "kms:EncryptionContext:PARAMETER_ARN": parameter_arn},
             "ForAnyValue:StringEquals": {"kms:ResourceAliases": "alias/aws/ssm"},
         }},
    ]})
    session = aws_json("sts", "assume-role", "--role-arn", role, "--duration-seconds", "900",
                       "--role-session-name", f"voluntrack-quota-{provider}",
                       "--policy", policy)["Credentials"]
    env = {**os.environ, "AWS_ACCESS_KEY_ID": session["AccessKeyId"],
           "AWS_SECRET_ACCESS_KEY": session["SecretAccessKey"],
           "AWS_SESSION_TOKEN": session["SessionToken"]}
    parameter = aws_json("ssm", "get-parameter", "--with-decryption", "--name", path,
                         env=env)["Parameter"]
    token = parameter["Value"]
    if parameter["Type"] != "SecureString" or not re.fullmatch(r"[a-zA-Z0-9_-]{20,128}", token):
        raise InvalidObservation("monitoring parameter must be a dedicated SecureString")
    return token


def request(url, token, body=None):
    headers = {"Authorization": f"Bearer {token}", "Accept": "application/json",
               "Cache-Control": "no-cache", "User-Agent": "VolunTrack-Quota-Monitor/1.0"}
    if body is not None:
        headers["Content-Type"] = "application/json"
        body = json.dumps(body).encode()
    opener = build_opener(ProxyHandler({}), NoRedirect)
    try:
        with opener.open(Request(url, data=body, headers=headers), timeout=12) as result:
            date = parsedate_to_datetime(result.headers.get("Date", ""))
            age = int(result.headers.get("Age", "0"))
            if (not 0 <= age <= 300 or date.tzinfo is None
                    or abs(datetime.now(timezone.utc) - date) > timedelta(minutes=5)):
                raise InvalidObservation("stale provider HTTP response")
            payload = result.read(RESPONSE_LIMIT + 1)
            if len(payload) > RESPONSE_LIMIT:
                raise InvalidObservation("oversized provider response")
            return json.loads(payload)
    except (OSError, ValueError, TypeError, OverflowError):
        raise InvalidObservation("provider HTTP or JSON response failed") from None


def r2_observation(token, now, buckets):
    endpoint = aws_json("ssm", "get-parameter", "--name", f"{STACK}/config/r2-endpoint")["Parameter"]["Value"]
    match = re.fullmatch(r"https://([a-f0-9]{32})(?:\.eu)?\.r2\.cloudflarestorage\.com/?", endpoint)
    if match is None:
        raise InvalidObservation("invalid configured R2 account endpoint")

    def query(graphql, dataset, start, end):
        body = {"query": graphql, "variables": {
            "account": match[1], "start": start.isoformat(), "end": end.isoformat(),
        }}
        payload = request("https://api.cloudflare.com/client/v4/graphql", token, body)
        try:
            accounts = payload["data"]["viewer"]["accounts"]
            if payload.get("errors") or len(accounts) != 1:
                raise InvalidObservation("partial or ambiguous Cloudflare GraphQL response")
            return accounts[0][dataset]
        except (KeyError, TypeError):
            raise InvalidObservation("incomplete Cloudflare GraphQL response") from None

    cutoff = now.replace(hour=0, minute=0, second=0, microsecond=0) - timedelta(days=32)
    split = cutoff + timedelta(days=30)
    first = r2_operations(query(R2_OPERATIONS, "r2OperationsAdaptiveGroups", cutoff, split), buckets)
    second = r2_operations(query(R2_OPERATIONS, "r2OperationsAdaptiveGroups", split, now), buckets)
    storage, latest = r2_storage(query(R2_STORAGE, "r2StorageAdaptiveGroups",
                                        now - timedelta(hours=4), now), buckets, now)
    return [storage, *(number(x + y) for x, y in zip(first, second))], [
        latest, now.isoformat(), now.isoformat(),
    ]


def save_state(path, data):
    with tempfile.NamedTemporaryFile(mode="w", dir=path.parent, delete=False) as handle:
        temp = Path(handle.name)
        try:
            json.dump(data, handle)
            handle.close()
            temp.replace(path)
        finally:
            temp.unlink(missing_ok=True)


def collect(provider, mode, state_dir, now):
    path = state_dir / f"{mode}.json"
    try:
        previous = json.loads(path.read_text())
    except FileNotFoundError:
        previous = None
    if previous is not None:
        observed = instant(previous["observed"])
        if observed > now:
            raise InvalidObservation("collector clock moved backwards")
        if now - observed < timedelta(hours=12):
            return
    token = monitoring_token(provider)
    if provider == "resend":
        values, markers = resend_usage(request("https://api.resend.com/usage", token), now)
    else:
        buckets = set(os.environ.get("VOLUNTRACK_R2_QUOTA_BUCKETS", "").split())
        if not buckets or any(not re.fullmatch(r"[a-z0-9_-]+", bucket) for bucket in buckets):
            raise InvalidObservation("R2 bucket inventory is missing or invalid")
        values, markers = r2_observation(token, now, buckets)
    expected = expected_reserves(provider, values, markers, previous, now)
    if mode == "apply":
        writer = Path(__file__).with_name("provider-check.sh")
        subprocess.run(["bash", writer, "--automatic", provider, *map(str, values), *expected],
                       capture_output=True, check=True, timeout=45)
    save_state(path, {"observed": now.isoformat(), "values": values, "markers": markers})
    print(f"VolunTrack {provider} quota {mode}: {values}", flush=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("provider", choices=("r2", "resend"))
    provider = parser.parse_args().provider
    mode = os.environ.get(f"VOLUNTRACK_{provider.upper()}_QUOTA_MODE", "off")
    if mode == "off":
        return 0
    if mode not in ("observe", "apply"):
        print("Invalid quota collector mode.", file=sys.stderr)
        return 1
    try:
        collect(provider, mode, Path(os.environ["STATE_DIRECTORY"]), datetime.now(timezone.utc))
    except InvalidObservation as error:
        print(f"VolunTrack {provider} quota check refused: {error}.", file=sys.stderr)
        return 1
    except (OSError, ValueError, KeyError, TypeError, IndexError, subprocess.SubprocessError):
        print(f"VolunTrack {provider} quota check failed without recording a new observation.", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
