#!/bin/sh
# Start Brynfort in the background (if it isn't running) and open it.
exec node "$(dirname "$0")/bin/brynfort.js" start
