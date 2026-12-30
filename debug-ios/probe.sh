# which way of tapping works, and how long does each take?
mkdir -p out; n=0
try() { n=$((n+1)); local t=$SECONDS; echo "--- $n: $*"; timeout -k 2 25 "$@" > /tmp/o 2>&1 < /dev/null; echo "exit $? after $((SECONDS-t))s: $(head -c 600 /tmp/o | tr '\n' ' ')"; }
pic() { sleep 1.5; xcrun simctl io "$UDID" screenshot out/$1.png > /dev/null 2>&1; sips -Z 900 out/$1.png > /dev/null; }
brew install coreutils > /dev/null 2>&1; axe --version; xcodebuild -version; xcrun simctl list devices | grep Booted; open -Ra Simulator && echo has Simulator.app
pic 0
try axe describe-ui --udid "$UDID"
try axe doctor --udid "$UDID"
try axe displays --udid "$UDID"
try axe tap --label Chef --udid "$UDID"; pic 1-label
try axe tap -x 100 -y 700 --verbose --udid "$UDID"; pic 2-xy
ps aux | grep -i "[a]xe " | head
try axe tap --label Chef --tap-style physical --udid "$UDID"; pic 3-physical
try axe tap --label Customer --input-mode selected --verbose --udid "$UDID"; pic 4-selected
try axe tap --label Chef --tap-style simulator --udid "$UDID"; pic 5-simulator
try axe touch -x 100 -y 700 --down --up --udid "$UDID"; pic 6-touch
try axe swipe --start-x 200 --start-y 700 --end-x 200 --end-y 400 --udid "$UDID"; pic 7-swipe
open -a Simulator; sleep 12
try axe tap --label Chef --udid "$UDID"; pic 8-with-simulator-open
try axe tap --label Customer --input-mode selected --udid "$UDID"; pic 9-selected-open
try axe tap --label-regex '^Continue' --agent --udid "$UDID"; pic 10-agent
try axe tap --label 'Continue as Customer' --udid "$UDID"; pic 11-continue
try axe tap --label 'Phone number' --udid "$UDID"; try axe type 9000000000 --udid "$UDID"; pic 12-type
(brew tap facebook/fb && brew install idb-companion) > brew2.log 2>&1 || tail -5 brew2.log; python3 -m pip -q install --break-system-packages fb-idb 2>&1 | tail -2
try idb ui tap 100 700 --udid "$UDID"; pic 13-idb
try idb ui describe-all --udid "$UDID"
