"""Prevent failed analytics reads from being reported as zero traffic."""
from datetime import date
import importlib.util
import io
import json
from pathlib import Path
import unittest
from unittest.mock import patch

spec = importlib.util.spec_from_file_location(
    "analytics", Path(__file__).resolve().parents[2] / "scripts/cloudflare_web_analytics.py")
analytics = importlib.util.module_from_spec(spec)
spec.loader.exec_module(analytics)


class AnalyticsResponseTests(unittest.TestCase):
    def fetch(self, result):
        body = io.BytesIO(json.dumps(result).encode())
        with patch.object(analytics.urllib.request, "urlopen", return_value=body):
            return analytics.fetch_day("private-token", "account", "site", "www.example.com",
                                       date(2026, 12, 1), date(2026, 12, 2))

    def test_http_success_with_graphql_error_is_not_zero_traffic(self):
        with self.assertRaisesRegex(RuntimeError, "GraphQL errors") as error:
            self.fetch({"data": None, "errors": [{"message": "sensitive provider details"}]})
        self.assertNotIn("sensitive", str(error.exception))

    def test_missing_account_is_not_zero_traffic(self):
        with self.assertRaisesRegex(RuntimeError, "no accessible account"):
            self.fetch({"data": {"viewer": {"accounts": []}}})

    def test_null_and_truncated_results_are_rejected(self):
        for rows in (None, [{}] * 10000):
            with self.subTest(rows_count=None if rows is None else len(rows)):
                with self.assertRaises(RuntimeError):
                    self.fetch({"data": {"viewer": {"accounts": [{"pages": rows}]}}})

    def test_valid_empty_dataset_can_represent_zero(self):
        self.assertEqual(self.fetch({"data": {"viewer": {"accounts": [{"pages": []}]}}}), [])

    def test_report_includes_both_landing_paths_and_preserves_sampling(self):
        rows = [{"count": 2, "avg": {"sampleInterval": 1},
                 "dimensions": {"requestPath": "/digital-nomad-italy"}},
                {"count": 10, "avg": {"sampleInterval": 10},
                 "dimensions": {"requestPath": "/digital-nomad-italy/team/"}},
                {"count": 7, "avg": {"sampleInterval": 1},
                 "dimensions": {"requestPath": "/adults/"}}]
        args = ["analytics", "--start", "2026-12-01", "--end", "2026-12-02",
                "--account", "account", "--site", "site"]
        output = io.StringIO()
        with patch.object(analytics.sys, "argv", args), \
             patch.dict(analytics.os.environ, {"CF_API_TOKEN": "private-token"}), \
             patch.object(analytics, "fetch_day", return_value=rows), \
             patch.object(analytics.sys, "stdout", output):
            analytics.main()
        report = json.loads(output.getvalue())
        self.assertEqual(report["sitewide_pageviews"], 19)
        self.assertEqual(report["section_pageviews"], 12)
        self.assertTrue(report["sampled"])
        self.assertNotIn("private-token", output.getvalue())


if __name__ == "__main__":
    unittest.main()
