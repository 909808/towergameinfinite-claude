#!/bin/bash
# Double-click this file on a Mac to start the game in your browser.
cd "$(dirname "$0")"
if ! command -v npm >/dev/null 2>&1; then
  echo "Node.js is not installed. Get the LTS version from https://nodejs.org and then double-click this file again."
  read -r -p "Press Enter to close."
  exit 1
fi
[ -d node_modules ] || npm install
npm run dev -- --open
