#!/bin/bash
# Local evaluation only. Weights and synthetic clips stay out of the repository.
set -euo pipefail
cd "$(dirname "$0")"
mkdir -p Local/{Models,Fixtures,Cache}
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
fetch() {
  local url="$1" file="$2" digest="$3"
  if [ ! -f "$file" ] || ! echo "$digest  $file" | shasum -a 256 -c - >/dev/null 2>&1; then
    curl --fail --location --silent --show-error --retry 2 "$url" -o "$tmp/download"
    echo "$digest  $tmp/download" | shasum -a 256 -c -
    mv "$tmp/download" "$file"
  fi
}
model=https://huggingface.co/Scicom-intl/voice-isolator-cpu/resolve/b5d2c532a322c4a3a851b9fbe1db4854cf201d3d/agent/int8
fetch "$model/enroll.onnx" Local/Models/enroll.onnx 221dfa6d435d7ec996013a5f3110c6c8e9f59e02bbb7d6831331b36c4ded6029
fetch "$model/step.onnx" Local/Models/step.onnx c5c820d8ae51474adca5bbee32e0a6a3f567987af5e0d2f7a4a88125e534d02c
fetch https://api.nuget.org/v3-flatcontainer/microsoft.ml.onnxruntime/1.24.3/microsoft.ml.onnxruntime.1.24.3.nupkg Local/Cache/ort.zip e4ab3b236c1b803e1e7167fe9a75caa1b82a2fd4ae82abbd130937c07517bcdb
unzip -p Local/Cache/ort.zip runtimes/ios/native/onnxruntime.xcframework.zip > "$tmp/ios.zip"
unzip -oq "$tmp/ios.zip" -d Local
unzip -p Local/Cache/ort.zip LICENSE > Local/Cache/ONNX-LICENSE
clip() {
  say -v "$2" -o "$tmp/source.aiff" "$3"
  ffmpeg -nostdin -y -loglevel error -i "$tmp/source.aiff" -ar 16000 -ac 1 -f f32le "Local/Fixtures/$1.f32"
}
clip a Yuna '여기서는 내가 하는 이야기만 들렸으면 좋겠어. 요즘은 낮에도 공기가 꽤 차갑네.'
clip b 'Eddy (한국어(한국))' '개인 컵에 아이스 아메리카노 두 잔 부탁드립니다. 하나는 얼음 조금만 넣어 주세요.'
clip x Yuna '이번 주에는 친구랑 바다 보러 가기로 했어. 날씨가 맑았으면 좋겠어.'
clip y 'Eddy (한국어(한국))' '그럼 저쪽 창가에 앉을까요? 오늘 사람이 많아서 자리가 별로 없네요.'
clip yes Yuna 응
clip uh Yuna 어
xcodegen generate
