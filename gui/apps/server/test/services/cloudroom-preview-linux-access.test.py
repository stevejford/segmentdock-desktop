import errno
import importlib.util
import json
import os
from pathlib import Path
import socket
import subprocess
import sys
import tempfile
import unittest
from types import SimpleNamespace
from unittest.mock import patch

SOURCE = Path(__file__).resolve().parents[2] / 'src/assets/cloudroom-preview/client.py'
sys.dont_write_bytecode = True
spec = importlib.util.spec_from_file_location('preview_linux_access', SOURCE)
preview = importlib.util.module_from_spec(spec)
spec.loader.exec_module(preview)
ROOT = SOURCE.parents[6]

@unittest.skipUnless(sys.platform == 'linux', 'Linux only')
class LinuxRead(unittest.TestCase):
    def run_read(self, program, folder):
        with preview.read_only_command([sys.executable, '-c', program], folder) as (command, descriptors):
            return subprocess.run(command, pass_fds=descriptors, close_fds=True, capture_output=True, timeout=15)

    def test_real_namespace_reads_stdout_and_blocks_host_writes_ipc_network_and_new_interfaces(self):
        with tempfile.TemporaryDirectory(dir=ROOT, prefix='linux-read-') as temporary:
            folder = Path(temporary)
            target = folder / 'unchanged'; target.write_text('original')
            fifo = folder / 'pipe'; os.mkfifo(fifo)
            program = '''import ctypes,errno,json,os,socket
from pathlib import Path
p=Path.cwd()
assert (p/'unchanged').read_text()=='original'
checks={}
def denied(name,call):
 try: call()
 except OSError as error:
  assert error.errno in (errno.EPERM,errno.EACCES,errno.EROFS), (name,error)
  checks[name]=True
 else: raise AssertionError(name+' unexpectedly allowed')
for flag in (os.O_WRONLY,os.O_RDWR,os.O_RDONLY|os.O_CREAT,os.O_RDONLY|os.O_TRUNC,os.O_RDONLY|os.O_APPEND):
 denied('write-open-'+str(flag),lambda:os.open(p/'unchanged',flag))
denied('create',lambda:os.open(p/'created',os.O_CREAT|os.O_WRONLY,0o600))
denied('unlink',lambda:os.unlink(p/'unchanged'))
denied('rename',lambda:os.rename(p/'unchanged',p/'renamed'))
denied('fifo-write',lambda:os.open(p/'pipe',os.O_WRONLY|os.O_NONBLOCK))
denied('fifo-rdwr',lambda:os.open(p/'pipe',os.O_RDWR|os.O_NONBLOCK))
denied('network',lambda:socket.socket(socket.AF_INET))
denied('unix-dbus',lambda:socket.socket(socket.AF_UNIX))
assert 'DBUS_SESSION_BUS_ADDRESS' not in os.environ
assert os.environ['TMPDIR']=='/tmp'
assert not (Path('/tmp')/'host-only-test').exists()
lib=ctypes.CDLL('libseccomp.so.2');lib.seccomp_syscall_resolve_name.argtypes=[ctypes.c_char_p];lib.seccomp_syscall_resolve_name.restype=ctypes.c_int
c=ctypes.CDLL(None,use_errno=True)
for name in ('openat2','io_uring_setup','io_uring_enter','io_uring_register'):
 number=lib.seccomp_syscall_resolve_name(name.encode())
 if number>=0:
  assert c.syscall(number,-1,0,0,0,0,0)==-1 and ctypes.get_errno()==errno.EPERM,name
  checks[name]=True
print(json.dumps(checks,sort_keys=True))
'''
            result = self.run_read(program, folder)
            self.assertEqual(result.returncode, 0, result.stderr.decode())
            checks = json.loads(result.stdout)
            self.assertTrue(checks['fifo-write']); self.assertTrue(checks['network']); self.assertTrue(checks['unix-dbus'])
            self.assertEqual(target.read_text(), 'original'); self.assertFalse((folder / 'created').exists())

    def test_missing_protection_fails_closed(self):
        with patch.object(preview.ctypes, 'CDLL', side_effect=OSError('missing')):
            with self.assertRaises(PermissionError):
                with preview.read_only_command(['/usr/bin/true'], ROOT):
                    self.fail('Unprotected command was yielded')

    def test_off_and_denied_ask_do_not_execute(self):
        for level in ('off', 'ask', 'read-only'):
            jobs = preview.MacJobs(ROOT)
            jobs.enabled = lambda: {'macAccess': level}
            jobs.approve = lambda *_: False
            results = []
            core = SimpleNamespace(url='https://fixture.invalid', headers={}, key=('fixture', 'test'), fetch=lambda url, body, *args: results.append(body))
            with patch.object(preview, 'review'), patch.object(preview.subprocess, 'Popen') as launch:
                jobs.execute(core, 'device', {'id': 'denied', 'command': 'touch should-not-exist', 'write': True})
                launch.assert_not_called()
            self.assertEqual(results[-1]['code'], 126)

    def test_linux_ask_defaults_to_deny_and_preserves_hidden_input_warning_and_thread_approval(self):
        jobs = preview.MacJobs(ROOT)
        core = SimpleNamespace(key=('fixture', 'test'))
        job = {'id': 'ask', 'command': 'x' * 700, 'stdin': '61' * 4, 'write': True}
        process = SimpleNamespace(returncode=0, communicate=lambda **_: ('Deny\n', ''))
        with patch.object(preview.subprocess, 'Popen', return_value=process) as launch:
            self.assertFalse(jobs.approve(core, job))
            command = launch.call_args.args[0]
            self.assertEqual(command[0], '/usr/bin/zenity')
            self.assertEqual(command[-6:], ['TRUE', 'Deny', 'FALSE', 'Allow', 'FALSE', 'Allow for this thread'])
            text = next(arg for arg in command if arg.startswith('--text='))
            self.assertIn('100 more characters', text); self.assertIn('4 bytes of input', text)
        process.communicate = lambda **_: ('Allow for this thread\n', '')
        with patch.object(preview.subprocess, 'Popen', return_value=process) as launch:
            self.assertTrue(jobs.approve(core, job)); self.assertTrue(jobs.approve(core, job))
            self.assertEqual(launch.call_count, 1)
        self.assertNotIn(core.key, preview.MacJobs(ROOT).trusted)

if __name__ == '__main__':
    unittest.main()
