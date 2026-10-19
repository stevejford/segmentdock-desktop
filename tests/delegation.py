"""Real local Core HTTP/process delegation checks; fixture harnesses, no model or credentials."""
import http.client
import json
from pathlib import Path
import time
import unittest
from urllib.parse import urlsplit

import core_fixture
from core_e2e import until
import workspaces


class DelegationTests(unittest.TestCase):
    setUp, tearDown, start = core_fixture.ReplayTests.setUp, core_fixture.ReplayTests.tearDown, core_fixture.ReplayTests.start

    def launch(self, status=200):
        self.history = workspaces.WorkspaceTests.api(self)
        self.relay_status, self.relay_calls = status, []
        self.forward_reports = False
        fixture = self
        handler = self.history.server.RequestHandlerClass
        original = handler.handle_any

        def handle(request, method):
            if method == 'POST' and urlsplit(request.path).path == '/api/core/relay':
                assert request.headers['Authorization'] == 'Bearer ' + fixture.env['CLOUDROOM_TOKEN']
                assert request.headers['X-Cloudroom-Store'] == fixture.env['CLOUDROOM_STORE']
                assert request.headers['X-Cloudroom-Instance'] == 'delegation-fixture'
                body = json.loads(request.body())
                fixture.relay_calls.append((time.monotonic(), body))
                if fixture.forward_reports:
                    forwarded = {**body, 'request_id': 'relay_forwarded', 'child': 'thr_child', 'title': 'Fixture child'}
                    try:
                        fixture.service.request('POST', '/v1/sessions/cr_parent/relay', forwarded)
                    except OSError:
                        # Core can replay its outbox before Service.start publishes the new listener address.
                        # The website reports a transient delivery failure, retaining the same frozen body.
                        return request.answer(503, {'error': 'fixture listener restarting'})
                return request.answer(fixture.relay_status, {'id': 'cr_parent', 'state': 'completed'}
                                      if fixture.relay_status == 200 else {'error': 'fixture unavailable'})
            return original(request, method)

        handler.handle_any = handle
        self.env['CLOUDROOM_INSTANCE'] = 'delegation-fixture'
        self.start()
        self.api = self.service.request
        self.assertTrue(self.api('GET', '/v1/capabilities')['relay'])

    def session(self, key='parent', **extra):
        accepted = self.api('POST', '/v1/sessions', {'request_id': key, 'harness': 'codex',
                                                  'model': 'fixture', **extra}, 202)
        sid = accepted['session_id']
        until(lambda: self.service.session(sid)['state'] == 'idle', 'session idle', 10)
        return sid

    def prompt(self, sid, request='turn', text='hello'):
        self.api('POST', f'/v1/sessions/{sid}/prompts', {'request_id': request, 'text': text}, 202)
        until(lambda: self.service.session(sid)['receipts'][request]['state'] == 'completed', 'turn completed', 10)

    def relay(self, sid, request='relay_once', **extra):
        return self.api('POST', f'/v1/sessions/{sid}/relay', {'request_id': request, **extra})

    def test_local_only_core_keeps_desktop_report_delivery(self):
        self.start()
        self.api = self.service.request
        self.assertFalse(self.api('GET', '/v1/capabilities')['relay'])
        self.assertFalse(self.api('GET', '/v1/dashboard')['runtime']['pendingReports'])
        self.session()

    def test_relay_auth_exact_bounds_replay_and_restored_identity(self):
        self.launch()
        sid = self.session()
        path = f'/v1/sessions/{sid}/relay'
        body = {'request_id': 'relay_once', 'action': 'tell', 'text': 'hello'}
        self.api('POST', path, body, 401, token=None)
        for patch in [{'request_id': 'x' * 59}, {'request_id': '../other'}, {'request_id': ''},
                      {'text': ' '}, {'text': 'x' * 32769}, {'action': 'unrecognized'}]:
            self.api('POST', path, {**body, **patch}, 400)
        for patch in [{'token': 'not permitted'}, {'parent': 'thr_other'}]:
            connection = http.client.HTTPConnection(self.service.address, timeout=5)
            connection.request('POST', path, json.dumps({**body, **patch}), headers={
                'Authorization': 'Bearer ' + self.env['CLOUDROOM_TOKEN'], 'Content-Type': 'application/json'})
            response = connection.getresponse()
            response.read()
            connection.close()
            self.assertEqual(response.status, 422)
        first = self.api('POST', path, body)
        self.assertEqual(first['id'], sid)
        until(lambda: self.service.session(sid)['receipts']['relay_once']['state'] == 'completed', 'relay completed', 10)
        self.api('POST', path, body)
        native = self.service.session(sid)['native_id']
        self.assertEqual((self.repo / (native + '.requests')).read_text().splitlines(), ['relay_once'])
        self.service.stop()
        self.service.start()
        self.assertEqual(self.api('POST', path, body)['id'], sid)
        self.assertEqual((self.repo / (native + '.requests')).read_text().splitlines(), ['relay_once'])
        self.assertEqual(self.service.session(sid)['native_id'], native)

    def test_report_retry_keeps_same_body_blocks_drain_and_survives_restart(self):
        self.launch(503)
        parent = self.session()
        parent_native = self.service.session(parent)['native_id']
        self.forward_reports = True
        sid = self.session('child', parent_thread='thr_parent')
        self.prompt(sid)
        until(lambda: self.relay_calls, 'first failed report', 5)
        first_at, first = self.relay_calls[0]
        self.assertEqual(set(first), {'action', 'request_id', 'state', 'error', 'reply'})
        self.assertEqual(first['action'], 'report')
        self.assertEqual(first['state'], 'completed')
        self.assertIsInstance(first['reply'], str)
        self.assertNotIn('turn', self.service.session(sid).get('reported', []))
        self.assertNotIn('pending_reports', self.service.session(sid))
        self.assertTrue(self.api('GET', '/v1/dashboard')['runtime']['pendingReports'])
        until(lambda: self.service.session(parent)['receipts'].get('relay_forwarded', {}).get('state') == 'completed', 'parent got first report', 10)
        self.assertEqual(self.api('POST', '/v1/drain', {'hold': True})['reason'], 'report_pending')
        self.assertFalse(self.api('GET', '/v1/accounts/codex/quota')['safeToRestart'])
        until(lambda: len(self.relay_calls) >= 2, 'report retry', 8)
        self.assertGreaterEqual(self.relay_calls[1][0] - first_at, 4.8)
        self.assertEqual(self.relay_calls[1][1], first)
        self.service.stop(crash=True)
        self.relay_status = 200
        self.service.start()
        until(lambda: 'turn' in self.service.session(sid).get('reported', []), 'restored report acknowledged', 10)
        self.assertFalse(self.api('GET', '/v1/dashboard')['runtime']['pendingReports'])
        self.assertEqual(self.relay_calls[-1][1], first)
        count = len(self.relay_calls)
        self.service.stop()
        self.service.start()
        until(lambda: self.service.session(sid)['state'] == 'idle', 'restored child ready', 10)
        time.sleep(.3)
        self.assertEqual(len(self.relay_calls), count)
        self.assertEqual((self.repo / (parent_native + '.requests')).read_text().splitlines(), ['relay_forwarded'])
        self.assertEqual(self.service.session(sid)['receipts']['child']['input']['parent_thread'], 'thr_parent')

    def test_terminal_report_refusals_acknowledge_but_unknown_failure_retains(self):
        self.launch()
        for status in [400, 403, 410]:
            self.relay_status = status
            sid = self.session('child' + str(status), parent_thread='thr_parent')
            self.prompt(sid)
            until(lambda: 'turn' in self.service.session(sid).get('reported', []), 'terminal report refusal', 8)
        self.relay_status = 404
        sid = self.session('retry404', parent_thread='thr_parent')
        self.prompt(sid)
        until(lambda: any(c[1]['request_id'].startswith('notice_cr_retry404') for c in self.relay_calls), 'unknown refusal', 5)
        self.assertNotIn('turn', self.service.session(sid).get('reported', []))
        self.assertEqual(self.api('POST', '/v1/drain', {'hold': True})['reason'], 'report_pending')

    def test_received_report_once_then_stop_archive_remain_effective(self):
        self.launch()
        sid = self.session()
        body = {'action': 'report', 'child': 'thr_child', 'title': 'Fixture child',
                'state': 'completed', 'reply': 'public fixture result', 'error': None}
        self.relay(sid, **body)
        until(lambda: self.service.session(sid)['receipts']['relay_once']['state'] == 'completed', 'parent notice', 10)
        self.relay(sid, **body)
        current = self.service.session(sid)
        self.assertEqual(current['child_states']['thr_child'], 'replied')
        self.assertIn('public fixture result', current['receipts']['relay_once']['input']['text'])
        native = current['native_id']
        self.assertEqual((self.repo / (native + '.requests')).read_text().splitlines(), ['relay_once'])
        self.api('POST', f'/v1/sessions/{sid}/prompts', {'request_id': 'busy', 'text': 'hold'}, 202)
        until(lambda: (self.repo / (native + '.pid')).exists(), 'owned fixture tool', 5)
        self.assertEqual(self.relay(sid, 'relay_stop', action='stop')['id'], sid)
        until(lambda: self.service.session(sid)['receipts']['busy']['state'] == 'interrupted', 'stop active turn', 10)
        self.assertEqual(self.relay(sid, 'relay_archive', action='archive')['state'], 'archived')
        until(lambda: self.service.session(sid)['state'] == 'sleeping', 'archived harness exits', 10)
        self.assertTrue(self.service.session(sid)['archived'])
        self.assertEqual(self.relay(sid, 'relay_archive', action='archive')['id'], sid)

    def test_parent_binding_and_shared_child_admission_do_not_bypass_quota(self):
        self.launch()
        for parent in ['', 'cr_other', 'thr_../other', 'thr_' + 'x' * 61]:
            self.api('POST', '/v1/sessions', {'request_id': 'invalid', 'parent_thread': parent}, 409)
        sid = self.session()
        shared = {'request_id': 'shared', 'parent_session': sid, 'harness': 'codex', 'prompt': 'hello'}
        self.api('POST', '/v1/sessions', {**shared, 'parent_thread': 'thr_other'}, 409)
        self.api('POST', '/v1/sessions', {'request_id': 'forked', 'fork': {'session': sid},
                                       'parent_thread': 'thr_other'}, 409)
        child = self.api('POST', '/v1/sessions', shared, 202)['session_id']
        self.assertEqual(child, 'cr_child_shared')
        until(lambda: self.service.session(child)['receipts']['task_shared']['state'] == 'completed', 'shared child', 10)
        self.assertEqual(self.api('POST', '/v1/sessions', shared, 202)['session_id'], child)
        self.assertEqual(self.service.session(child)['parent_session'], sid)
        self.assertEqual(self.relay_calls, [])
        until(lambda: self.service.session(sid)['state'] == 'idle', 'parent shared notice', 10)
        self.assertEqual(self.api('POST', '/v1/drain', {'hold': True})['drained'], True)
        self.api('POST', '/v1/sessions', {**shared, 'request_id': 'fenced'}, 409)
        self.api('POST', f'/v1/sessions/{sid}/relay', {'action': 'tell', 'text': 'forbidden', 'request_id': 'fenced'}, 409)


if __name__ == '__main__':
    unittest.main()
