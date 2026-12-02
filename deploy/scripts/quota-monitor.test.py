import importlib.util
import os
from pathlib import Path
import shutil
import subprocess
import tempfile
import unittest
from unittest.mock import patch
from datetime import datetime, timedelta, timezone


SCRIPTS = Path(__file__).resolve().parent


class MonitorTest(unittest.TestCase):
    def setUp(self):
        support = tempfile.TemporaryDirectory()
        self.addCleanup(support.cleanup)
        self.root = Path(support.name)
        scripts = self.root / "scripts"
        scripts.mkdir()
        shutil.copy(SCRIPTS / "monitor.sh", scripts)
        (scripts / "host-settings.sh").write_text("""
prepare_trust() { :; }
database_host() { printf 'db.example'; }
read_parameter() { printf 'fake'; }
aws_cmd() {
    if [[ $1 == freetier ]]; then
        printf '%s' '{"accountPlanType":"FREE","accountPlanStatus":"ACTIVE","accountPlanExpirationDate":"2099-01-01T00:00:00Z","accountPlanRemainingCredits":{"amount":100,"unit":"USD"}}'
    elif [[ $1 == sns ]]; then
        if [[ $FAIL_INFO == yes && $6 == *reminder* ]]; then return 1; fi
        printf '%s\\n' "$6" >> "$MAIL"
    fi
}
docker() {
    if [[ $REPORT == unavailable ]]; then return 1; fi
    printf '%s' "$REPORT"
}
systemctl() { return 1; }
date() { printf '%s\\n' "$TEST_NOW"; }
""")
        (self.root / "state").mkdir()

    def run_monitor(self, report, elapsed=0, fail_info=False):
        mail = self.root / "mail"
        mail.write_text("")
        result = subprocess.run(
            ["bash", self.root / "scripts/monitor.sh"],
            env={**os.environ, "REPORT": report, "MAIL": str(mail),
                 "STATE_DIRECTORY": str(self.root / "state"),
                 "TEST_NOW": str(1_800_000_000 + elapsed),
                 "FAIL_INFO": "yes" if fail_info else "no"},
            text=True, capture_output=True,
        )
        return result, mail.read_text()

    def test_informational_cooldown_survives_new_process_and_list_changes(self):
        self.assertIn("r2", self.run_monitor("info|r2")[1])
        self.assertEqual(self.run_monitor("info|resend", 86399)[1], "")
        self.assertIn("resend", self.run_monitor("info|resend", 86400)[1])

    def test_critical_alert_bypasses_cooldown_and_rearms_after_recovery(self):
        self.run_monitor("info|r2")
        report = "critical|resend|missing\nthreshold|r2_write\ninfo|r2"
        first = self.run_monitor(report, 900)[1]
        self.assertIn("resend", first)
        self.assertIn("r2_write", first)
        self.assertNotIn("reminder", first)
        self.assertNotIn("resend", self.run_monitor(report, 1800)[1])
        self.run_monitor("healthy|resend", 2700)
        self.assertIn("resend", self.run_monitor("critical|resend|1800000050", 3600)[1])

    def test_sns_failure_does_not_consume_the_informational_interval(self):
        result, first = self.run_monitor("info|r2", fail_info=True)
        self.assertNotEqual(result.returncode, 0)
        self.assertEqual(first, "")
        self.assertIn("r2", self.run_monitor("info|r2", 900)[1])

    def test_ledger_failure_is_immediate(self):
        self.run_monitor("info|r2")
        self.assertIn("cannot verify the shared provider quota ledger",
                      self.run_monitor("unavailable", 900)[1])


def collector():
    spec = importlib.util.spec_from_file_location("collector", SCRIPTS / "provider-collect.py")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


class CollectorTest(unittest.TestCase):
    def setUp(self):
        self.now = datetime(2032, 1, 14, 21, tzinfo=timezone.utc)

    def test_resend_uses_provider_reset_metadata(self):
        # Fabricated usage and billing windows.
        payload = {"emails": {
            "daily": {"used": 7, "limit": 100, "resets_at": "2032-01-14T23:10:00Z"},
            "monthly": {"used": 47, "limit": 3000, "resets_at": "2032-02-05T05:30:00Z"},
        }}
        values, resets = collector().resend_usage(payload, self.now)
        self.assertEqual(values, [7, 47])
        self.assertEqual(resets[1], "2032-02-05T05:30:00+00:00")

    def test_resend_rejects_missing_paid_or_stale_response(self):
        module = collector()
        for value in (None, {}, {"used": 7, "limit": None, "resets_at": "2032-01-15T03:00:00Z"},
                      {"used": 7, "limit": 100, "resets_at": "2032-01-14T20:00:00Z"}):
            with self.subTest(value=value), self.assertRaises(module.InvalidObservation):
                module.resend_usage({"emails": {"daily": value}}, self.now)

    def test_reservation_decrease_requires_source_evidence(self):
        module = collector()
        previous = {"values": [20, 40], "markers": ["2032-01-14T20:00:00+00:00",
                                                    "2032-02-05T00:00:00+00:00"]}
        markers = ["2032-01-15T20:00:00+00:00", "2032-02-05T00:00:00+00:00"]
        self.assertEqual(module.expected_reserves("resend", [1, 41], markers, previous, self.now),
                         ["20", "-"])
        with self.assertRaises(module.InvalidObservation):
            module.expected_reserves("resend", [1, 39], markers, previous, self.now)

    def test_r2_refuses_sampled_operations_and_uncovered_buckets(self):
        module = collector()
        row = {"sum": {"requests": 3},
               "confidence": {"sum": {"requests": {"estimate": 3, "lower": 2, "upper": 4}}},
               "dimensions": {"actionType": "GetObject", "bucketName": "eu_media"}}
        with self.assertRaises(module.InvalidObservation):
            module.r2_operations([row], {"eu_media"})
        with self.assertRaises(module.InvalidObservation):
            module.r2_storage([], {"eu_media"}, self.now)

    def test_r2_reconciles_both_windows_and_the_latest_storage(self):
        module = collector()
        request_count = {"sum": {"requests": 3},
                         "confidence": {"sum": {"requests": {"estimate": 3, "lower": 3, "upper": 3}}},
                         "dimensions": {"actionType": "GetObject", "bucketName": "eu_media"}}
        storage = {"max": {"payloadSize": 128, "metadataSize": 8},
                   "dimensions": {"datetime": self.now.isoformat(), "bucketName": "eu_media"}}

        def response(field, rows):
            return {"data": {"viewer": {"accounts": [{field: rows}]}}}

        with patch.object(module, "aws_json", return_value={
            "Parameter": {"Value": f"https://{'a' * 32}.r2.cloudflarestorage.com"}
        }), patch.object(module, "request", side_effect=[
            response("r2OperationsAdaptiveGroups", [request_count]),
            response("r2OperationsAdaptiveGroups", [request_count]),
            response("r2StorageAdaptiveGroups", [storage]),
        ]):
            values, _ = module.r2_observation("fixture", self.now, {"eu_media"})
        self.assertEqual(values, [136, 0, 6])

    def test_incomplete_graphql_response_does_not_call_writer(self):
        module = collector()
        with tempfile.TemporaryDirectory() as state, patch.dict(
            os.environ, {"VOLUNTRACK_R2_QUOTA_BUCKETS": "eu_media"}
        ), patch.object(module, "monitoring_token", return_value="fixture"), patch.object(
            module, "aws_json", return_value={"Parameter": {"Value": f"https://{'a' * 32}.r2.cloudflarestorage.com"}}
        ), patch.object(
            module, "request", return_value={"errors": [{"message": "partial"}],
                                             "data": {"viewer": {"accounts": [{}]}}}
        ), patch.object(module.subprocess, "run") as writer:
            with self.assertRaises(module.InvalidObservation):
                module.collect("r2", "apply", Path(state), self.now)
            writer.assert_not_called()
            self.assertEqual(list(Path(state).iterdir()), [])

    def test_observe_mode_and_twelve_hour_cadence(self):
        module = collector()
        resets = ["2032-01-14T22:00:00+00:00", "2032-02-05T00:00:00+00:00"]
        with tempfile.TemporaryDirectory() as state, patch.object(
            module, "monitoring_token", return_value="fixture"
        ) as access, patch.object(module, "request"), patch.object(
            module, "resend_usage", return_value=([11, 37], resets)
        ), patch.object(module.subprocess, "run") as writer:
            module.collect("resend", "observe", Path(state), self.now)
            module.collect("resend", "observe", Path(state), self.now + timedelta(hours=4))
            writer.assert_not_called()
            self.assertEqual(access.call_count, 1)
            self.assertFalse((Path(state) / "apply.json").exists())

    def test_r2_counts_unclassified_operations_in_both_reserves(self):
        module = collector()

        def row(action, count):
            return {"sum": {"requests": count},
                    "confidence": {"sum": {"requests": dict.fromkeys(("estimate", "lower", "upper"), count)}},
                    "dimensions": {"actionType": action, "bucketName": "eu_media"}}

        rows = [row("ListBuckets", 2), row("GetObject", 3), row("DeleteObject", 7), row("NewAction", 5)]
        self.assertEqual(module.r2_operations(rows, {"eu_media"}), (7, 8))

    def test_provider_http_client_identifies_voluntrack(self):
        module = collector()
        with patch.object(module, "build_opener") as opener:
            reply = opener.return_value.open.return_value.__enter__.return_value
            reply.headers = {"Date": module.datetime.now(module.timezone.utc).strftime(
                "%a, %d %b %Y %H:%M:%S GMT")}
            reply.read.return_value = b"{}"
            module.request("https://api.resend.com/usage", "fixture")
            sent = opener.return_value.open.call_args.args[0]
            self.assertEqual(sent.get_header("User-agent"), "VolunTrack-Quota-Monitor/1.0")

    def test_cloudflare_and_resend_redirects_are_not_followed(self):
        self.assertIsNone(collector().NoRedirect().redirect_request(
            None, None, 302, "", None, "https://example.invalid"
        ))

    def test_apply_failure_does_not_advance_the_collector_checkpoint(self):
        module = collector()
        with tempfile.TemporaryDirectory() as state, patch.object(
            module, "monitoring_token", return_value="fixture"
        ), patch.object(module, "request"), patch.object(
            module, "resend_usage", return_value=([7, 47],
                ["2032-01-15T00:00:00+00:00", "2032-02-05T00:00:00+00:00"])
        ), patch.object(module.subprocess, "run", side_effect=subprocess.CalledProcessError(1, ["bash"])):
            with self.assertRaises(subprocess.CalledProcessError):
                module.collect("resend", "apply", Path(state), self.now)
            self.assertEqual(list(Path(state).iterdir()), [])

    def test_assumed_session_is_scoped_to_its_own_parameter(self):
        module = collector()
        fabricated = "fixture_" + "x" * 24
        identity = {"Credentials": {"AccessKeyId": "id", "SecretAccessKey": "fixture",
                                    "SessionToken": "fixture"}}
        parameter = {"Parameter": {"Value": fabricated, "Type": "SecureString"}}
        with patch.dict(os.environ, {"VOLUNTRACK_QUOTA_MONITOR_ROLE_ARN":
                                     "arn:aws:iam::111122223333:role/fixture"}), patch.object(
            module, "aws_json", side_effect=[identity, parameter]
        ) as call:
            self.assertEqual(module.monitoring_token("resend"), fabricated)
            sts, ssm = call.call_args_list
            policy = module.json.loads(sts.args[sts.args.index("--policy") + 1])
            ssm_policy, kms_policy = policy["Statement"]
            self.assertEqual(ssm_policy, {
                "Effect": "Allow", "Action": "ssm:GetParameter",
                "Resource": f"arn:aws:ssm:eu-north-1:111122223333:parameter{module.STACK}/monitor/resend-usage",
            })
            self.assertEqual(kms_policy["Action"], "kms:Decrypt")
            self.assertEqual(kms_policy["Condition"]["StringEquals"], {
                "kms:ViaService": "ssm.eu-north-1.amazonaws.com",
                "kms:EncryptionContext:PARAMETER_ARN": ssm_policy["Resource"],
            })
            self.assertEqual(kms_policy["Condition"]["ForAnyValue:StringEquals"],
                             {"kms:ResourceAliases": "alias/aws/ssm"})
            self.assertEqual(ssm.args[-1], f"{module.STACK}/monitor/resend-usage")
            self.assertNotIn(fabricated, repr(call.call_args_list))


if __name__ == "__main__":
    unittest.main()
