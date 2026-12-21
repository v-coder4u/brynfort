#!/usr/bin/env python3
"""Run a command at a terminal of its own and type a password when asked: as-person.py PASSWORD command args..."""
import os, pty, sys
password, seen = sys.argv[1].encode(), b""
def read(fd):
    global seen
    data = os.read(fd, 1024); seen += data
    if b"assword:" in seen: seen = b""; os.write(fd, password + b"\n")
    return data
status = pty.spawn(sys.argv[2:], read)
sys.exit(os.waitstatus_to_exitcode(status))
