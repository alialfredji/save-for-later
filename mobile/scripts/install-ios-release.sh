#!/usr/bin/env bash
set -euo pipefail

cd "$(dirname "$0")/.."
unset APP_VARIANT

team_id=$(node -p "require('./app.json').expo.ios.appleTeamId")
bundle_id=$(node -p "require('./app.json').expo.ios.bundleIdentifier")
device_id=${1:-}

if [[ -z "$device_id" ]]; then
  device_id=$(xcrun devicectl list devices --json-output - 2>/dev/null | node -e '
    let input = "";
    process.stdin.on("data", (chunk) => { input += chunk; });
    process.stdin.on("end", () => {
      const devices = JSON.parse(input).result.devices.filter((device) =>
        device.properties?.hardware?.deviceType === "iPhone" &&
        device.properties?.hardware?.reality === "physical" &&
        device.properties?.connection?.pairingState === "paired"
      );
      if (devices.length !== 1) {
        console.error(`Expected one paired physical iPhone; found ${devices.length}. Pass its UDID as the first argument.`);
        process.exit(1);
      }
      process.stdout.write(devices[0].properties.hardware.udid);
    });
  ')
fi

if ! xcrun devicectl device info details --device "$device_id" --timeout 15 >/dev/null 2>&1; then
  echo "Cannot connect to iPhone $device_id. Unlock it, reconnect its cable, and trust this Mac." >&2
  exit 1
fi

npm ci
npx expo prebuild --clean --platform ios

mkdir -p .expo
build_log=.expo/ios-release-build.log
echo "Building Release for $device_id with Apple team $team_id..."
if ! xcodebuild \
  -workspace ios/Later.xcworkspace \
  -scheme Later \
  -configuration Release \
  -destination "platform=iOS,id=$device_id" \
  "DEVELOPMENT_TEAM=$team_id" \
  -allowProvisioningUpdates \
  -quiet build >"$build_log" 2>&1; then
  tail -n 60 "$build_log"
  echo "Full build log: $PWD/$build_log" >&2
  exit 1
fi

app_path=$(xcodebuild \
  -workspace ios/Later.xcworkspace \
  -scheme Later \
  -configuration Release \
  -destination "platform=iOS,id=$device_id" \
  -showBuildSettings -json 2>/dev/null | node -e '
    let input = "";
    process.stdin.on("data", (chunk) => { input += chunk; });
    process.stdin.on("end", () => {
      const target = JSON.parse(input).find((entry) => entry.target === "Later");
      if (!target) process.exit(1);
      process.stdout.write(`${target.buildSettings.TARGET_BUILD_DIR}/${target.buildSettings.FULL_PRODUCT_NAME}`);
    });
  ')

extension_path="$app_path/PlugIns/expo-sharing-extension.appex"
if [[ ! -d "$extension_path" ]]; then
  echo "Share extension is missing from $app_path; refusing to install." >&2
  exit 1
fi

codesign --verify --deep --strict "$app_path"
for profile in "$app_path/embedded.mobileprovision" "$extension_path/embedded.mobileprovision"; do
  signed_team=$(security cms -D -i "$profile" | plutil -extract TeamIdentifier.0 raw -o - -)
  if [[ "$signed_team" != "$team_id" ]]; then
    echo "Wrong signing team in $profile: $signed_team" >&2
    exit 1
  fi
done

expires_at=$(security cms -D -i "$app_path/embedded.mobileprovision" | plutil -extract ExpirationDate raw -o - -)
xcrun devicectl device install app --device "$device_id" "$app_path"
launch_log=.expo/ios-release-launch.log
if xcrun devicectl device process launch --terminate-existing --device "$device_id" "$bundle_id" >"$launch_log" 2>&1; then
  cat "$launch_log"
elif grep -q 'reason: Locked' "$launch_log"; then
  echo "The iPhone locked during the build. Unlock it and open Later."
else
  cat "$launch_log" >&2
  exit 1
fi
echo "Installed $bundle_id with its share extension. Provisioning expires $expires_at."
