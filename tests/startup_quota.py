"""Real local Core HTTP/process tests with fake Codex account RPC; no credentials/inference."""
import concurrent.futures
import http.client
import json
from pathlib import Path
import threading
import time
import unittest
from urllib.parse import parse_qs, urlsplit

import core_fixture
from core_e2e import until
import workspaces


BASE = '/v1/accounts/codex/startup-quota'
INPUT = {'session': 'cr_first', 'request': 'first', 'model': 'fixture'}


class StartupQuotaTests(unittest.TestCase):
    setUp, tearDown, start = core_fixture.ReplayTests.setUp, core_fixture.ReplayTests.tearDown, core_fixture.ReplayTests.start

    def launch(self, mode='limited'):
        self.history = workspaces.WorkspaceTests.api(self)
        workspaces.WorkspaceTests.pi(self)
        (self.repo / 'auth-state').write_text(mode)
        self.start()
        self.api = self.service.request

    def observe(self, expected=200):
        return self.api('POST', BASE, INPUT, expected)

    def proof(self):
        return self.observe()['proof']

    def reject_shape(self, path, body):
        connection = http.client.HTTPConnection(self.service.address, timeout=5)
        connection.request('POST', path, json.dumps(body), headers={
            'Authorization': 'Bearer ' + self.env['CLOUDROOM_TOKEN'],
            'Content-Type': 'application/json'})
        response = connection.getresponse()
        response.read()
        connection.close()
        self.assertEqual(response.status, 422)

    def seed_external(self):
        self.history.seed('cr_first', [{'sequence': 1, 'session_id': 'cr_first',
            'kind': 'receipt', 'data': {'request_id': 'first', 'command': 'start',
                'state': 'accepted', 'input': {}, 'model': 'fixture'}}])

    def hold_history(self):
        arrived, release = threading.Event(), threading.Event()
        self.addCleanup(release.set)
        handler = self.history.server.RequestHandlerClass
        original = handler.do_GET
        def get(request):
            query = parse_qs(urlsplit(request.path).query)
            if query.get('session') == ['cr_first']:
                arrived.set()
                if not release.wait(5):
                    return request.answer(503, {'error': 'fixture deadline'})
            return original(request)
        handler.do_GET = get
        return arrived, release

    def test_first_limit_has_no_session_and_restart_creates_prompt_exactly_once(self):
        self.launch()
        start = {'request_id': 'first', 'harness': 'codex', 'model': 'fixture'}
        self.assertEqual(self.api('POST', '/v1/sessions', start, 409)['code'], 'codex_usage_limit')
        self.assertEqual(self.api('GET', '/v1/accounts/codex/quota')['limits'], [])
        self.api('POST', BASE, INPUT, 401, token=None)
        observed = self.observe()
        proof = observed['proof']
        self.assertEqual(set(proof), {'kind', 'session', 'request', 'model', 'revision', 'nonce'})
        self.assertEqual(proof['kind'], 'startup')
        self.assertRegex(proof['nonce'], '^[a-f0-9]{64}$')
        self.assertEqual(self.api('GET', '/v1/health')['startupQuotaRecovery'],
                         {'version': 1, 'revision': proof['revision']})
        self.assertEqual(self.proof(), proof)
        self.assertTrue(observed['complete'] and observed['safeToRestart'])
        prepared = self.api('POST', BASE + '/prepare', proof)
        self.assertEqual(self.api('POST', BASE + '/prepare', proof), prepared)
        self.assertEqual(prepared['proof'], proof)
        self.assertTrue(prepared['processes'])
        self.assertTrue(all(set(p) == {'pid', 'start'} and p['pid'] > 0 and p['start'] > 0
                            for p in prepared['processes']))
        self.assertEqual(list(self.state.glob('*.record')), [])
        self.assertFalse(list(self.repo.glob('*.requests')))
        self.service.stop()
        (self.repo / 'auth-state').write_text('ready')
        self.service.start()
        self.api('POST', BASE + '/prepare', proof, 409)
        accepted = self.api('POST', '/v1/sessions', start, 202)
        self.assertEqual(accepted['session_id'], 'cr_first')
        self.api('POST', '/v1/sessions', start, 202)
        until(lambda: self.service.session('cr_first')['state'] == 'idle', 'first start', 10)
        prompt = {'request_id': 'original_prompt', 'text': 'hello'}
        self.api('POST', '/v1/sessions/cr_first/prompts', prompt, 202)
        self.api('POST', '/v1/sessions/cr_first/prompts', prompt, 202)
        until(lambda: self.service.session('cr_first')['receipts']['original_prompt']['state'] == 'completed', 'one prompt', 10)
        native = self.service.session('cr_first')['native_id']
        self.assertEqual((self.repo / (native + '.requests')).read_text().splitlines(), ['original_prompt'])

    def test_cancel_is_exact_and_guard_rejects_new_terminal_and_session(self):
        self.launch()
        proof = self.proof()
        self.api('POST', BASE + '/prepare', proof)
        wrong = {**proof, 'nonce': '0' * 64}
        self.api('POST', BASE + '/cancel', wrong)
        start = {'request_id': 'other', 'harness': 'pi'}
        self.assertEqual(self.api('POST', '/v1/sessions', start, 409)['code'], 'service_draining')
        connection = http.client.HTTPConnection(self.service.address, timeout=5)
        connection.request('GET', '/v1/terminals/term_blocked?cols=80&rows=24&since=0', headers={
            'Authorization': 'Bearer ' + self.env['CLOUDROOM_TOKEN'],
            'Connection': 'Upgrade', 'Upgrade': 'cloudroom-tunnel'})
        response = connection.getresponse()
        self.assertEqual(response.status, 503, response.read())
        connection.close()
        self.assertEqual(self.api('POST', BASE + '/cancel', proof), {'released': True})
        self.api('POST', BASE + '/prepare', proof, 409)
        self.api('POST', '/v1/sessions', start, 202)

    def test_live_limit_not_cache_missing_auth_or_credits_is_required(self):
        self.launch()
        self.assertEqual(self.api('GET', '/v1/accounts/codex')['state'], 'limited')
        for mode in ['ready', 'credits', 'missing', 'offline', 'unauthorized']:
            with self.subTest(mode=mode):
                (self.repo / 'auth-state').write_text(mode)
                self.assertEqual(self.observe(409)['code'], 'startup_quota_unavailable')
        (self.repo / 'auth-state').write_text('limited')
        proof = self.proof()
        (self.repo / 'auth-state').write_text('ready')
        self.api('POST', BASE + '/prepare', proof, 409)
        self.assertEqual(list(self.state.glob('*.record')), [])

    def test_local_or_saved_acceptance_and_uncertain_history_refuse_startup_proof(self):
        self.launch()
        self.seed_external()
        self.observe(409)
        self.history.files.clear()
        proof = self.proof()
        self.seed_external()
        self.api('POST', BASE + '/prepare', proof, 409)
        self.history.files.clear()
        self.history.down = True
        result = self.observe(409)
        self.assertNotIn('down for the test', json.dumps(result))
        self.history.down = False
        handler = self.history.server.RequestHandlerClass
        original = handler.do_GET
        handler.do_GET = lambda request: request.answer(200, {'records': [], 'more': True})
        self.observe(409)
        self.assertEqual(list(self.state.glob('*.record')), [])
        handler.do_GET = original
        self.api('POST', '/v1/sessions', {'request_id': 'first', 'harness': 'pi'}, 202)
        self.observe(409)

    def test_open_terminal_keeps_startup_recovery_waiting(self):
        self.launch()
        connection = http.client.HTTPConnection(self.service.address, timeout=5)
        connection.request('GET', '/v1/terminals/term_active?cols=80&rows=24&since=0', headers={
            'Authorization': 'Bearer ' + self.env['CLOUDROOM_TOKEN'],
            'Connection': 'Upgrade', 'Upgrade': 'cloudroom-tunnel'})
        response = connection.getresponse()
        self.assertEqual(response.status, 101)
        connection.close()
        observed = self.observe()
        self.assertFalse(observed['safeToRestart'])
        self.api('POST', BASE + '/prepare', observed['proof'], 409)
        self.api('DELETE', '/v1/terminals/term_active')

    def test_prepared_startup_proof_cannot_enter_terminal_recovery_api(self):
        self.launch()
        proof = self.proof()
        for action in ['prepare', 'cancel', 'continue']:
            self.reject_shape('/v1/accounts/codex/quota/' + action, proof)
        for replacement in [{'kind': 'terminal'}, {'nonce': 'f' * 64}, {'revision': '0' * 12},
                            {'session': 'first'}, {'model': 'other'}, {'request': 'other'}]:
            candidate = {**proof, **replacement}
            if replacement.get('kind'):
                self.reject_shape(BASE + '/prepare', candidate)
            else:
                self.api('POST', BASE + '/prepare', candidate, 409)
        for extra in [{'text': 'must not become a prompt'}, {'sequence': 2}, {'userEpoch': 1}]:
            self.reject_shape(BASE + '/prepare', {**proof, **extra})
        for candidate in [{**INPUT, 'session': 'wrong'}, {**INPUT, 'request': '../path'},
                          {**INPUT, 'model': ''}, {**INPUT, 'model': 'a\nsecret'}]:
            self.api('POST', BASE, candidate, 409)
        self.reject_shape(BASE, {**INPUT, 'prompt': 'forbidden'})

    def test_cancel_during_history_check_wins_before_guard(self):
        self.launch()
        proof = self.proof()
        arrived, release = self.hold_history()
        with concurrent.futures.ThreadPoolExecutor(1) as pool:
            pending = pool.submit(self.api, 'POST', BASE + '/prepare', proof, 409)
            self.assertTrue(arrived.wait(3))
            self.api('POST', BASE + '/cancel', proof)
            release.set()
            self.assertEqual(pending.result(10)['code'], 'startup_quota_unavailable')
        self.api('POST', '/v1/sessions', {'request_id': 'other', 'harness': 'pi'}, 202)

    def test_new_accepted_work_during_history_check_invalidates_proof(self):
        self.launch()
        proof = self.proof()
        arrived, release = self.hold_history()
        with concurrent.futures.ThreadPoolExecutor(1) as pool:
            pending = pool.submit(self.api, 'POST', BASE + '/prepare', proof, 409)
            self.assertTrue(arrived.wait(3))
            self.api('POST', '/v1/sessions', {'request_id': 'other', 'harness': 'pi'}, 202)
            release.set()
            self.assertEqual(pending.result(10)['code'], 'startup_quota_unavailable')

    def test_general_drain_release_invalidates_proof(self):
        self.launch()
        proof = self.proof()
        self.api('POST', BASE + '/prepare', proof)
        self.api('POST', '/v1/drain', {'hold': False})
        self.api('POST', BASE + '/prepare', proof, 409)
        self.assertNotEqual(self.proof()['nonce'], proof['nonce'])

    def test_unprepared_cancel_cannot_release_a_general_drain(self):
        self.launch()
        proof = self.proof()
        self.assertTrue(self.api('POST', '/v1/drain', {'hold': True})['drained'])
        self.api('POST', BASE + '/cancel', proof)
        self.assertEqual(self.api('POST', '/v1/sessions', {'request_id': 'other', 'harness': 'pi'}, 409)['code'], 'service_draining')
        self.api('POST', '/v1/drain', {'hold': False})
        self.api('POST', '/v1/sessions', {'request_id': 'other', 'harness': 'pi'}, 202)

    def test_stalled_history_has_bounded_prepare_and_never_acquires_drain(self):
        self.launch()
        proof = self.proof()
        release = threading.Event()
        self.addCleanup(release.set)
        handler = self.history.server.RequestHandlerClass
        original = handler.do_GET
        def get(request):
            if parse_qs(urlsplit(request.path).query).get('session') == ['cr_first']:
                release.wait(25)
            try:
                original(request)
            except (BrokenPipeError, ConnectionResetError):
                pass
        handler.do_GET = get
        connection = http.client.HTTPConnection(self.service.address, timeout=25)
        started = time.monotonic()
        try:
            connection.request('POST', BASE + '/prepare', json.dumps(proof), headers={
                'Authorization': 'Bearer ' + self.env['CLOUDROOM_TOKEN'],
                'Content-Type': 'application/json'})
            response = connection.getresponse()
            result = json.loads(response.read())
            self.assertEqual(response.status, 409)
            self.assertEqual(result, {'code': 'startup_quota_unavailable',
                                     'error': 'startup quota check timed out'})
            self.assertGreaterEqual(time.monotonic() - started, 19)
            self.assertLess(time.monotonic() - started, 25)
        finally:
            release.set()
            connection.close()
        self.assertEqual(list(self.state.glob('*.record')), [])
        self.api('POST', BASE + '/cancel', proof)
        self.api('POST', '/v1/sessions', {'request_id': 'other', 'harness': 'pi'}, 202)

    def test_recent_terminal_activity_also_blocks_prepare(self):
        self.launch()
        connection = http.client.HTTPConnection(self.service.address, timeout=5)
        connection.request('GET', '/v1/terminals/term_done?cols=80&rows=24&command=exit', headers={
            'Authorization': 'Bearer ' + self.env['CLOUDROOM_TOKEN'],
            'Connection': 'Upgrade', 'Upgrade': 'cloudroom-tunnel'})
        response = connection.getresponse()
        self.assertEqual(response.status, 101)
        connection.close()
        until(lambda: self.api('GET', '/v1/dashboard')['terminals']['open'] == 0, 'terminal exit', 5)
        observed = self.observe()
        self.assertFalse(observed['safeToRestart'])
        self.api('POST', BASE + '/prepare', observed['proof'], 409)
        self.api('DELETE', '/v1/terminals/term_done')


if __name__ == '__main__':
    unittest.main()
