import pathlib
import sys
import unittest

sys.path.insert(0, str(pathlib.Path(__file__).parent))
import smoke  # noqa: E402


class MergedServiceChangeTest(unittest.TestCase):
    def test_push_gives_head_commit_time(self):
        event = {'head_commit': {'timestamp': '2026-12-09T22:00:00+05:30'}}
        self.assertEqual(smoke.merged_service_change(event), smoke.parse_time('2026-12-09T16:30:00Z'))

    def test_actions_push_without_file_lists_still_waits(self):
        # Actions push events list commits without added/modified/removed (seen on the #785 merge).
        event = {'commits': [{'id': 'a', 'timestamp': '2026-12-09T18:11:00Z'}],
                 'head_commit': {'id': 'a', 'timestamp': '2026-12-09T18:11:00Z'}}
        self.assertEqual(smoke.merged_service_change(event), smoke.parse_time('2026-12-09T18:11:00Z'))

    def test_dispatch_waits_for_nothing(self):
        self.assertIsNone(smoke.merged_service_change(None))
        self.assertIsNone(smoke.merged_service_change({'head_commit': None}))

    def test_build_time_compares_with_merge_time(self):
        self.assertLess(smoke.parse_time('2026-12-09T16:29:29Z'), smoke.parse_time('2026-12-09T16:31:02.123Z'))
        self.assertIsNone(smoke.parse_time('not a time'))
        self.assertIsNone(smoke.parse_time(None))


if __name__ == '__main__':
    unittest.main()
