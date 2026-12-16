#!/bin/bash
# Run only on an explicitly selected, already booted simulator.
set -euo pipefail
cd "$(dirname "$0")"
device=${1:?Pass a booted simulator UDID}
app=app.here.prototype.voiceisolation
xcrun simctl list devices booted | grep -F "($device) (Booted)" >/dev/null
xcodebuild -quiet -project HereVoiceLab.xcodeproj -scheme HereVoiceLab -configuration Release \
    -sdk iphonesimulator -destination "platform=iOS Simulator,id=$device" -derivedDataPath Local/build build
xcrun simctl install "$device" Local/build/Build/Products/Release-iphonesimulator/HereVoiceLab.app
dir="$(xcrun simctl get_app_container "$device" "$app" data)/Documents"
rm -f "$dir"/report.txt "$dir"/sample-{0,1,2,3,4,5}.f32
xcrun simctl launch --terminate-running-process "$device" "$app" --benchmark
for _ in {1..90}; do
  if [[ -s "$dir/sample-5.f32" ]]; then break; fi
  sleep 1
done
python3 - "$dir" <<'PY'
import array, math, pathlib, sys
data = pathlib.Path(sys.argv[1])
print((data / "report.txt").read_text())
def load(file):
    samples = array.array("f",file.read_bytes())
    assert samples and all(map(math.isfinite,samples))
    return samples
def corr(actual, name, offset=0):
    ref = load(pathlib.Path("Local/Fixtures") / (name+".f32"))
    dot = sum(x*y for x,y in zip(actual[offset:],ref))
    return dot / math.sqrt(sum(x*x for x in ref) * sum(x*x for x in actual))
out = [load(data / f"sample-{i}.f32") for i in range(6)]
for i, name, other in [(0,"x","y"),(1,"y","x")]:
    assert corr(out[i],name) > 0.75 and corr(out[i],name) > abs(corr(out[i],other))
assert max(map(abs,out[2])) < 0.001
assert corr(out[3],"yes",24000) > 0.7 and corr(out[4],"uh",44000) > 0.7
assert corr(out[5],"x") > 0.95
print("PASS: both targets, bystander only, two short utterances, clean speech")
PY
