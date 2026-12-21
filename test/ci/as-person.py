#!/usr/bin/env python3
"""Run a command at a terminal of its own, as a person would: as-person.py PASSWORD command args...
Types PASSWORD when a password is asked for, and $ANSWER (if set) at a [y/N] question."""
import os, pty, sys
password, answer, seen = sys.argv[1].encode(), os.environ.get("ANSWER"), b""
def read(fd):
    global seen
    data = os.read(fd, 1024); seen += data
    if b"assword:" in seen or b"assword for" in seen: seen = b""; os.write(fd, password + b"\n")
    elif answer is not None and b"[y/N]" in seen: seen = b""; os.write(fd, answer.encode() + b"\n")
    return data
status = pty.spawn(sys.argv[2:], read)
sys.exit(os.waitstatus_to_exitcode(status) if hasattr(os, "waitstatus_to_exitcode") else (os.WEXITSTATUS(status) if os.WIFEXITED(status) else 1))
