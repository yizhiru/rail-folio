# clipper-sys needs libc++ headers, including on CLT-only Macs.
if [[ "$(uname -s)" == Darwin ]]; then
  sdk="$(xcrun --sdk macosx --show-sdk-path)"
  if ! printf '#include <vector>\n' | c++ -std=c++14 -x c++ -fsyntax-only - >/dev/null 2>&1; then
    if [[ ! -f "$sdk/usr/include/c++/v1/vector" ]]; then
      echo "未找到 libc++ 头文件，请检查 Xcode Command Line Tools。" >&2
      exit 1
    fi
    export CXXFLAGS="${CXXFLAGS:-} -isystem $sdk/usr/include/c++/v1"
  fi
fi
