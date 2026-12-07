#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
test_dir=$(mktemp -d)
trap 'rm -rf "$test_dir"' EXIT
swiftc modules/here-voice/ios/VoiceOutbox.swift tests/native/VoiceOutboxTests.swift -o "$test_dir/outbox-tests"
"$test_dir/outbox-tests"
