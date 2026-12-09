import pathlib
import sys
import unittest

sys.path.insert(0, str(pathlib.Path(__file__).parent))
import smoke  # noqa: E402


class MergedServiceChangeTest(unittest.TestCase):
    def test_service_change_gives_commit_time(self):
        event = {'head_commit': {'timestamp': '2026-12-09T22:00:00+05:30', 'modified': ['services/advanced-features-service/pom.xml']}}
        self.assertEqual(smoke.merged_service_change(event), smoke.parse_time('2026-12-09T16:30:00Z'))

    def test_every_pushed_commit_counts(self):
        event = {'commits': [{'timestamp': '2026-12-09T16:00:00Z', 'modified': ['services/advanced-features-service/pom.xml']},
                             {'timestamp': '2026-12-09T16:10:00Z', 'modified': ['contracts/openapi/advanced/x-v1.yaml']}],
                 'head_commit': {'timestamp': '2026-12-09T16:10:00Z', 'modified': ['contracts/openapi/advanced/x-v1.yaml']}}
        self.assertEqual(smoke.merged_service_change(event), smoke.parse_time('2026-12-09T16:00:00Z'))

    def test_contract_only_change_or_dispatch_waits_for_nothing(self):
        self.assertIsNone(smoke.merged_service_change({'head_commit': {'timestamp': '2026-12-09T16:30:00Z', 'added': ['contracts/openapi/advanced/x-v1.yaml']}}))
        self.assertIsNone(smoke.merged_service_change(None))

    def test_build_time_compares_with_merge_time(self):
        self.assertLess(smoke.parse_time('2026-12-09T16:29:29Z'), smoke.parse_time('2026-12-09T16:31:02.123Z'))
        self.assertIsNone(smoke.parse_time('not a time'))
        self.assertIsNone(smoke.parse_time(None))


if __name__ == '__main__':
    unittest.main()
