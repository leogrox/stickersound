#!/usr/bin/env bash
# Revisa el APK ya compilado (no lo instala ni lo ejecuta): paquete, versiones de Android, permisos,
# componentes exportados, proveedor que lee WhatsApp, firma y coincidencia con downloads/latest.json.
# Sale con error si algo no es lo esperado.
#   ANDROID_HOME=/ruta/al/sdk ./verify-apk.sh [ruta/al.apk]
set -euo pipefail
cd "$(dirname "$0")"
: "${ANDROID_HOME:?Define ANDROID_HOME con la carpeta del SDK de Android}"
BT="$(ls -d "$ANDROID_HOME"/build-tools/* | sort -V | tail -1)"
APK="${1:-../downloads/stickersound.apk}"
fail=0
check() { if eval "$2"; then echo "  ✓ $1"; else echo "  ✗ FALLA $1"; fail=1; fi; }

badging="$("$BT/aapt2" dump badging "$APK")"
tree="$("$BT/aapt2" dump xmltree --file AndroidManifest.xml "$APK")"

# block <elemento> <texto>: atributos del elemento del manifiesto (activity, provider…) cuyos atributos contienen <texto>.
block() {
  awk -v el="$1" -v frag="$2" '
    /^ *E: /{ n++; name[n]=$2; next }
    /^ *A: /{ txt[n]=txt[n] $0 "\n" }
    END{ for (i=1; i<=n; i++) if (name[i]==el && index(txt[i], frag)) printf "%s", txt[i] }' <<<"$tree"
}
# exported_components: nombre de cada componente con exported=true.
exported_components() {
  awk '
    /^ *E: /{ n++; name[n]=$2; next }
    /^ *A: /{ txt[n]=txt[n] $0 "\n" }
    END{ for (i=1; i<=n; i++) if (name[i] ~ /^(activity|activity-alias|service|receiver|provider)$/ && txt[i] ~ /exported[^\n]*=true/) {
           s=txt[i]; sub(/.*android:name\(0x01010003\)="/, "", s); sub(/".*/, "", s); print s } }' <<<"$tree" | sort
}

echo "APK: $APK ($(stat -c %s "$APK") bytes)"
check "paquete io.github.leogrox.stickersound"        'grep -q "^package: name=.io.github.leogrox.stickersound." <<<"$badging"'
check "minSdk 29 / targetSdk 34"                      'grep -q "^sdkVersion:.29.$" <<<"$badging" && grep -q "^targetSdkVersion:.34.$" <<<"$badging"'
check "único permiso: INTERNET"                        '[ "$(grep -c "^uses-permission:" <<<"$badging")" = 1 ] && grep -q "uses-permission: name=.android.permission.INTERNET." <<<"$badging"'
check "compilación de publicación (no depurable)"      '! grep -q "debuggable" <<<"$tree"'
check "sin copia de seguridad (allowBackup=false)"     'block application allowBackup | grep -q "allowBackup.*=false"'
check "sin tráfico http sin cifrar (usesCleartextTraffic=false)" 'block application usesCleartextTraffic | grep -q "usesCleartextTraffic.*=false"'
check "proveedor de stickers exportado, con el permiso de WhatsApp" \
  'p="$(block provider StickerContentProvider)"; grep -q "exported.*=true" <<<"$p" && grep -q "readPermission.*\"com.whatsapp.sticker.READ\"" <<<"$p"'
check "autoridad io.github.leogrox.stickersound.stickercontentprovider" \
  'block provider StickerContentProvider | grep -q "authorities.*\"io.github.leogrox.stickersound.stickercontentprovider\""'
check "proveedor de archivos compartidos NO exportado"  'block provider SharedFilesProvider | grep -q "exported.*=false"'
check "solo se exportan la pantalla principal y el proveedor de stickers" \
  '[ "$(exported_components | tr "\n" " ")" = "io.github.leogrox.stickersound.MainActivity io.github.leogrox.stickersound.StickerContentProvider " ]'
check "consulta a WhatsApp y WhatsApp Business (queries)" 'grep -q "=\"com.whatsapp\"" <<<"$tree" && grep -q "=\"com.whatsapp.w4b\"" <<<"$tree"'
check "aparece en «Compartir» para videos y enlaces (SEND video/* y text/plain)" 'grep -q "android.intent.action.SEND\"" <<<"$tree" && grep -q "=\"video/\*\"" <<<"$tree" && grep -q "=\"text/plain\"" <<<"$tree"'

# Métodos con @JavascriptInterface dentro del APK de publicación frente a los del contrato web ↔ app.
tmp="$(mktemp -d)"; trap 'rm -rf "$tmp"' EXIT
unzip -q -o "$APK" 'classes*.dex' -d "$tmp"
bridge_apk="$("$BT/dexdump" -a "$tmp"/classes*.dex 2>/dev/null |
  awk '/Annotations on method/{m=$0} /Landroid\/webkit\/JavascriptInterface;/{print m}' |
  sed "s/.*'\(.*\)'/\1/" | sort | tr '\n' ' ' || true)"
bridge_contract="$(grep -o '^ *"[A-Za-z]*": *{ *"args"' bridge-api.json | sed 's/^ *"\([A-Za-z]*\)".*/\1/' | sort | tr '\n' ' ' || true)"
check "el puente de JavaScript expone exactamente los métodos de bridge-api.json" '[ -n "$bridge_apk" ] && [ "$bridge_apk" = "$bridge_contract" ]'

verbose="$("$BT/apksigner" verify --verbose --print-certs "$APK" 2>&1 || true)"
check "firma válida (esquema v2 o v3)"                  'grep -q "Verified using v[23] scheme .*: true" <<<"$verbose"'
check "no está firmado con la clave de depuración"      '! grep -qi "android debug" <<<"$verbose"'
grep -i "certificate SHA-256" <<<"$verbose" | head -1 | sed 's/^/  huella de la firma: /' || true

latest="$(dirname "$APK")/latest.json"
if [ -f "$latest" ]; then
  check "latest.json: tamaño igual al del APK"          '[ "$(grep -o "\"bytes\":[0-9]*" "$latest" | cut -d: -f2)" = "$(stat -c %s "$APK")" ]'
  check "latest.json: SHA-256 igual al del APK"         '[ "$(grep -o "\"sha256\":\"[0-9a-f]*\"" "$latest" | cut -d\" -f4)" = "$(sha256sum "$APK" | cut -d" " -f1)" ]'
fi
[ "$fail" = 0 ] && echo "APK correcto" || { echo "APK con problemas"; exit 1; }
