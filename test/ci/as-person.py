#!/usr/bin/env python3
"""Run a command at a terminal of its own, as a person would: as-person.py PASSWORD command args...
Types PASSWORD when a password is asked for, and $ANSWER (if set) at a [y/N] question. Gives up after $LIMIT seconds.
(Not pty.spawn: in the Python 3.9 that Macs come with, it never returns there.)"""
import os, pty, select, signal, sys, time
password, answer = sys.argv[1].encode(), os.environ.get("ANSWER")
end = time.time() + float(os.environ.get("LIMIT", "300"))
pid, fd = pty.fork()
if pid == 0:
    try: os.execvp(sys.argv[2], sys.argv[2:])
    except OSError as e: os.write(2, str(e).encode()); os._exit(127)
seen, late = b"", False
def say(text):
    time.sleep(0.3)  # a prompt may throw away what was typed before it was ready
    os.write(fd, text + b"\n")
while True:
    if time.time() > end:
        late = True; os.kill(pid, signal.SIGKILL); break
    if not select.select([fd], [], [], 0.5)[0]: continue
    try: data = os.read(fd, 4096)
    except OSError: data = b""
    if not data: break
    os.write(1, data); seen += data
    if b"assword:" in seen or b"assword for" in seen: seen = b""; say(password)
    elif answer is not None and b"[y/N]" in seen: seen = b""; say(answer.encode())
_, status = os.waitpid(pid, 0)
if late: os.write(1, b"\nTOOK TOO LONG. It was last showing: " + seen[-300:] + b"\n"); sys.exit(124)
sys.exit(os.WEXITSTATUS(status) if os.WIFEXITED(status) else 128 + os.WTERMSIG(status))
