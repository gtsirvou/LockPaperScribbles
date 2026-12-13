#!/usr/bin/env bash
# Used by .github/workflows/wayland-test.yml: starts a headless Sway, then
# runs the app with Kid Mode on at launch, once normally and once per
# skipped lock step, and reports each result as a GitHub annotation.
set -u
APP="$(realpath "$1")"

export XDG_RUNTIME_DIR="$(mktemp -d)"; chmod 700 "$XDG_RUNTIME_DIR"
export WLR_BACKENDS=headless WLR_LIBINPUT_NO_DEVICES=1 WLR_RENDERER=pixman
cat > "$XDG_RUNTIME_DIR/sway.cfg" <<'EOF'
output HEADLESS-1 resolution 1280x800
bindsym Mod4+Tab exec true
EOF
sway -c "$XDG_RUNTIME_DIR/sway.cfg" > "$XDG_RUNTIME_DIR/sway.log" 2>&1 &
for _ in $(seq 1 50); do
  sock=$(ls "$XDG_RUNTIME_DIR" | grep -m1 '^wayland-[0-9]*$') && break
  sleep 0.2
done
export WAYLAND_DISPLAY="$sock"
echo "compositor socket: $WAYLAND_DISPLAY"
unset DISPLAY
export LIBGL_ALWAYS_SOFTWARE=1 WEBKIT_DISABLE_DMABUF_RENDERER=1

esc() { python3 -c 'import sys; s=sys.stdin.read()[-6000:]; print(s.replace("%","%25").replace("\r","%0D").replace("\n","%0A"), end="")'; }

run_case() {
  local name="$1" skip="$2"
  export HOME="$(mktemp -d)"
  local log="$HOME/out.log"
  LPS_AUTOLOCK=1 LPS_DEBUG=1 LPS_SKIP="$skip" \
    timeout -s TERM 25 dbus-run-session -- "$APP" > "$log" 2>&1
  local code=$?
  local verdict="survived 25 s"
  [ "$code" -ne 124 ] && verdict="ENDED, exit code $code"
  echo "=== $name: $verdict"; cat "$log"
  echo "::notice title=$name: $verdict::$(grep -v 'Fontconfig' "$log" | tail -n 25 | esc)"
  if [ "$code" -ne 124 ]; then
    HOME="$(mktemp -d)" LPS_AUTOLOCK=1 LPS_SKIP="$skip" timeout 60 dbus-run-session -- \
      gdb -q -batch -ex run -ex 'bt 40' --args "$APP" > "$HOME.gdb" 2>&1
    echo "--- backtrace"; cat "$HOME.gdb"
    echo "::warning title=$name backtrace::$(grep -E '^#|signal|Thread .* received|abort|Error' "$HOME.gdb" | head -n 45 | esc)"
  fi
}

run_case "Kid Mode, all steps" ""
run_case "skip grab" "grab"
run_case "skip present+keepabove" "present,keepabove"
run_case "skip fullscreen+topmost" "fullscreen,topmost"
echo "--- sway log"; tail -n 30 "$XDG_RUNTIME_DIR/sway.log"
