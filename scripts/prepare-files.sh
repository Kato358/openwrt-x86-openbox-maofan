#!/usr/bin/env bash
# Prepare ImageBuilder FILES overlay:
#   1. Download & verify latest huladabang/luci-theme-maofan (.ipk + maofan-stun-linux-amd64)
#   2. Download & verify latest liandu2024/Open-Box (linux-x64.tar.gz)
#   3. Lay out both plugins identically to their official installers (supporting native updates/uninstall)
#   4. Overlay repository files/ (router-mode CLI + LuCI view + uci-defaults)

set -euo pipefail
umask 022

ROOT_DIR="$(cd "$(dirname "$0")/.." && pwd)"
OUT_DIR="${1:-${ROOT_DIR}/build_files}"
WORK_DIR="${ROOT_DIR}/.tmp-prepare"

OPENBOX_PORT="${OPENBOX_PORT:-3036}"
PRESET_MODE="${PRESET_MODE:-main}"
PRESET_LAN_IP="${PRESET_LAN_IP:-}"
PRESET_GATEWAY="${PRESET_GATEWAY:-}"
PRESET_DHCP="${PRESET_DHCP:-0}"

rm -rf "$OUT_DIR" "$WORK_DIR"
mkdir -p "$OUT_DIR" "$WORK_DIR/maofan" "$WORK_DIR/openbox"

gh_api_get() {
	local url="$1"
	if [ -n "${GITHUB_TOKEN:-}" ]; then
		curl -fsSL -H "Authorization: Bearer ${GITHUB_TOKEN}" -H "Accept: application/vnd.github+json" "$url"
	else
		curl -fsSL -H "Accept: application/vnd.github+json" "$url"
	fi
}

download_file() {
	local url="$1"
	local dest="$2"
	echo "[prepare] Downloading $(basename "$dest") ..."
	curl -fsSL --retry 3 --retry-delay 2 -o "$dest" "$url"
}

# ==============================================================================
# 1. MaoFan Theme & Dashboard (huladabang/luci-theme-maofan)
# ==============================================================================
echo "[prepare] Resolving latest huladabang/luci-theme-maofan release..."
MAOFAN_JSON="$(gh_api_get "https://api.github.com/repos/huladabang/luci-theme-maofan/releases/latest")"
MAOFAN_TAG="$(printf '%s' "$MAOFAN_JSON" | jq -r '.tag_name')"
echo "[prepare] MaoFan version: ${MAOFAN_TAG}"

find_asset_url() {
	local json="$1"
	local regex="$2"
	printf '%s' "$json" | jq -r --arg re "$regex" '.assets[] | select(.name | test($re)) | .browser_download_url' | head -n 1
}

MAOFAN_DATA_URL="$(find_asset_url "$MAOFAN_JSON" '^maofan-data_.*_all\.ipk$')"
MAOFAN_APP_URL="$(find_asset_url "$MAOFAN_JSON" '^luci-app-maofan_.*_all\.ipk$')"
MAOFAN_THEME_URL="$(find_asset_url "$MAOFAN_JSON" '^luci-theme-maofan_.*_all\.ipk$')"
MAOFAN_STUN_URL="$(find_asset_url "$MAOFAN_JSON" '^maofan-stun-linux-amd64$')"
MAOFAN_SHA_URL="$(find_asset_url "$MAOFAN_JSON" '^SHA256SUMS\.txt$')"
if [ -z "$MAOFAN_SHA_URL" ]; then
	MAOFAN_SHA_URL="$(find_asset_url "$MAOFAN_JSON" '^SHA256SUMS$')"
fi

for u in "$MAOFAN_DATA_URL" "$MAOFAN_APP_URL" "$MAOFAN_THEME_URL" "$MAOFAN_STUN_URL"; do
	[ -n "$u" ] || { echo "[prepare] ERROR: Missing expected MaoFan release asset!" >&2; exit 1; }
done

download_file "$MAOFAN_DATA_URL" "$WORK_DIR/maofan/$(basename "$MAOFAN_DATA_URL")"
download_file "$MAOFAN_APP_URL" "$WORK_DIR/maofan/$(basename "$MAOFAN_APP_URL")"
download_file "$MAOFAN_THEME_URL" "$WORK_DIR/maofan/$(basename "$MAOFAN_THEME_URL")"
download_file "$MAOFAN_STUN_URL" "$WORK_DIR/maofan/maofan-stun-linux-amd64"

if [ -n "$MAOFAN_SHA_URL" ]; then
	download_file "$MAOFAN_SHA_URL" "$WORK_DIR/maofan/SHA256SUMS.txt"
	(
		cd "$WORK_DIR/maofan"
		for f in "$(basename "$MAOFAN_DATA_URL")" "$(basename "$MAOFAN_APP_URL")" "$(basename "$MAOFAN_THEME_URL")" "maofan-stun-linux-amd64"; do
			if grep -q "  ${f}$" SHA256SUMS.txt || grep -q " \*${f}$" SHA256SUMS.txt; then
				grep -E "[ *]${f}$" SHA256SUMS.txt | sha256sum -c -
			fi
		done
	)
fi

echo "[prepare] Extracting MaoFan packages into ImageBuilder overlay..."
mkdir -p "$OUT_DIR/etc/maofan" "$OUT_DIR/usr/libexec"
: > "$WORK_DIR/maofan/manifest.raw"

for ipk in "$WORK_DIR/maofan/"*.ipk; do
	pdir="$WORK_DIR/maofan/unpack-$(basename "$ipk" .ipk)"
	mkdir -p "$pdir"
	if ! tar -xzf "$ipk" -C "$pdir" 2>/dev/null; then
		(cd "$pdir" && ar x "$ipk")
	fi
	[ -f "$pdir/data.tar.gz" ] || { echo "[prepare] ERROR: ${ipk} missing data.tar.gz" >&2; exit 1; }
	tar -tzf "$pdir/data.tar.gz" | sed -n 's:^\./:/:p' >> "$WORK_DIR/maofan/manifest.raw" || true
	tar -xzf "$pdir/data.tar.gz" -C "$OUT_DIR"
done

# Record installed file manifest (compatible with MaoFan's official apk updater & uninstaller)
: > "$WORK_DIR/maofan/manifest.clean"
while IFS= read -r fpath; do
	[ -n "$fpath" ] || continue
	rel="${fpath#/}"
	if [ -f "$OUT_DIR/$rel" ] || [ -L "$OUT_DIR/$rel" ]; then
		printf '%s\n' "$fpath" >> "$WORK_DIR/maofan/manifest.clean"
	fi
done < "$WORK_DIR/maofan/manifest.raw"
sort -u "$WORK_DIR/maofan/manifest.clean" > "$OUT_DIR/etc/maofan/installed-files.list"

install -m 0755 "$WORK_DIR/maofan/maofan-stun-linux-amd64" "$OUT_DIR/usr/libexec/maofan-stun"

# ==============================================================================
# 2. Open-Box Transparent Proxy (liandu2024/Open-Box)
# ==============================================================================
echo "[prepare] Resolving latest liandu2024/Open-Box release..."
OB_JSON="$(gh_api_get "https://api.github.com/repos/liandu2024/Open-Box/releases/latest")"
OB_TAG="$(printf '%s' "$OB_JSON" | jq -r '.tag_name')"
echo "[prepare] Open-Box version: ${OB_TAG}"

OB_TAR_URL="$(find_asset_url "$OB_JSON" "^open-box-${OB_TAG}-linux-x64\\.tar\\.gz$")"
if [ -z "$OB_TAR_URL" ]; then
	OB_TAR_URL="$(find_asset_url "$OB_JSON" '^open-box-linux-x64\.tar\.gz$')"
fi
OB_SHA_URL="${OB_TAR_URL}.sha256"

[ -n "$OB_TAR_URL" ] || { echo "[prepare] ERROR: Missing Open-Box linux-x64.tar.gz asset!" >&2; exit 1; }

OB_TAR_NAME="$(basename "$OB_TAR_URL")"
download_file "$OB_TAR_URL" "$WORK_DIR/openbox/${OB_TAR_NAME}"

if curl -fsSL --retry 2 -o "$WORK_DIR/openbox/${OB_TAR_NAME}.sha256" "$OB_SHA_URL" 2>/dev/null; then
	expected_sha="$(awk '{print $1}' "$WORK_DIR/openbox/${OB_TAR_NAME}.sha256" | head -n 1)"
	actual_sha="$(sha256sum "$WORK_DIR/openbox/${OB_TAR_NAME}" | awk '{print $1}')"
	if [ "$expected_sha" != "$actual_sha" ]; then
		echo "[prepare] ERROR: Open-Box SHA256 mismatch! expected=${expected_sha} actual=${actual_sha}" >&2
		exit 1
	fi
	echo "[prepare] Open-Box SHA256 verified: ${actual_sha}"
fi

echo "[prepare] Extracting Open-Box into /opt/open-box ..."
OB_ROOT="$OUT_DIR/opt/open-box"
mkdir -p "$OB_ROOT/data"
tar -xzf "$WORK_DIR/openbox/${OB_TAR_NAME}" -C "$OB_ROOT"

# Persist configured panel port
printf '%s\n' "$OPENBOX_PORT" > "$OB_ROOT/data/panel-port"

# Install OpenWrt init scripts
mkdir -p "$OUT_DIR/etc/init.d" "$OUT_DIR/usr/bin"
install -m 0755 "$OB_ROOT/openwrt/initd/openbox" "$OUT_DIR/etc/init.d/openbox"
install -m 0755 "$OB_ROOT/openwrt/initd/openbox-panel" "$OUT_DIR/etc/init.d/openbox-panel"

# CLI symlink (must point to runtime absolute path /opt/open-box/...)
if [ -f "$OB_ROOT/openwrt/bin/open-box" ]; then
	chmod 0755 "$OB_ROOT/openwrt/bin/open-box"
	ln -sf "/opt/open-box/openwrt/bin/open-box" "$OUT_DIR/usr/bin/open-box"
fi

# Install Open-Box LuCI fallback page, menu, and rpcd ACL
mkdir -p \
	"$OUT_DIR/www/luci-static/resources/view/openbox" \
	"$OUT_DIR/usr/share/luci/menu.d" \
	"$OUT_DIR/usr/share/rpcd/acl.d"

cp "$OB_ROOT/openwrt/luci/htdocs/luci-static/resources/view/openbox/"*.js \
	"$OUT_DIR/www/luci-static/resources/view/openbox/"
chmod 0644 "$OUT_DIR/www/luci-static/resources/view/openbox/"*.js

install -m 0644 \
	"$OB_ROOT/openwrt/luci/root/usr/share/luci/menu.d/luci-app-openbox.json" \
	"$OUT_DIR/usr/share/luci/menu.d/luci-app-openbox.json"

install -m 0644 \
	"$OB_ROOT/openwrt/luci/root/usr/share/rpcd/acl.d/luci-app-openbox.json" \
	"$OUT_DIR/usr/share/rpcd/acl.d/luci-app-openbox.json"

# ==============================================================================
# 3. Overlay Custom Repository Files (router-mode CLI/Web + uci-defaults)
# ==============================================================================
echo "[prepare] Copying custom overlay files..."
cp -a "$ROOT_DIR/files/." "$OUT_DIR/"

chmod 0755 "$OUT_DIR/usr/bin/router-mode"
chmod 0755 "$OUT_DIR/etc/uci-defaults/"*
chmod 0644 "$OUT_DIR/usr/share/luci/menu.d/luci-app-router-mode.json"
chmod 0644 "$OUT_DIR/usr/share/rpcd/acl.d/luci-app-router-mode.json"
chmod 0644 "$OUT_DIR/www/luci-static/resources/view/router-mode/index.js"

# Write optional build-time preset configuration for first-boot uci-defaults
if [ "$PRESET_MODE" = "bypass" ] || [ -n "$PRESET_LAN_IP" ]; then
	mkdir -p "$OUT_DIR/etc/router-mode"
	cat > "$OUT_DIR/etc/router-mode/preset.conf" <<EOF
PRESET_MODE='${PRESET_MODE}'
PRESET_LAN_IP='${PRESET_LAN_IP}'
PRESET_GATEWAY='${PRESET_GATEWAY}'
PRESET_DHCP='${PRESET_DHCP}'
EOF
	chmod 0644 "$OUT_DIR/etc/router-mode/preset.conf"
fi

# Record build metadata inside firmware
cat > "$OUT_DIR/etc/custom-build-info" <<EOF
BUILD_DATE=$(date -u +%Y-%m-%dT%H:%M:%SZ)
MAOFAN_VERSION=${MAOFAN_TAG}
OPENBOX_VERSION=${OB_TAG}
OPENBOX_PORT=${OPENBOX_PORT}
PRESET_MODE=${PRESET_MODE}
EOF

# Export versions for GitHub Actions if running in CI
if [ -n "${GITHUB_ENV:-}" ]; then
	{
		echo "MAOFAN_TAG=${MAOFAN_TAG}"
		echo "OPENBOX_TAG=${OB_TAG}"
	} >> "$GITHUB_ENV"
fi

echo "[prepare] Done! Overlay prepared at: ${OUT_DIR}"
du -sh "$OUT_DIR" "$OUT_DIR/opt/open-box"
