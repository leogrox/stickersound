#!/usr/bin/env bash
# Compila la app de Android, pasa sus pruebas y publica el APK en ../downloads para que la web lo ofrezca.
#   ANDROID_HOME=/ruta/al/sdk ./build-apk.sh
# Necesita: JDK 17+ y el SDK de Android con "platforms;android-34" y "build-tools;34.0.0".
# La clave de firma se crea una vez en ~/.stickersound/ (NO se sube al repositorio). Si la pierdes,
# el siguiente APK no podrá instalarse encima del anterior: habrá que desinstalar la app primero.
set -euo pipefail
cd "$(dirname "$0")"
: "${ANDROID_HOME:?Define ANDROID_HOME con la carpeta del SDK de Android}"

KEYDIR="${STICKERSOUND_KEYS:-$HOME/.stickersound}"
if [ ! -f "$KEYDIR/release.jks" ]; then
  mkdir -p "$KEYDIR"
  pass="$(head -c 48 /dev/urandom | base64 | tr -dc 'A-Za-z0-9' | head -c 24)"
  keytool -genkeypair -keystore "$KEYDIR/release.jks" -alias stickersound -keyalg RSA -keysize 2048 \
    -validity 10000 -storepass "$pass" -keypass "$pass" -dname "CN=StickerSound" >/dev/null
  printf 'storeFile=%s\nstorePassword=%s\nkeyAlias=stickersound\nkeyPassword=%s\n' "$KEYDIR/release.jks" "$pass" "$pass" > "$KEYDIR/keystore.properties"
  chmod 600 "$KEYDIR/release.jks" "$KEYDIR/keystore.properties"
  echo "Clave de firma creada en $KEYDIR (guárdala: sin ella no podrás actualizar la app instalada)."
fi
cp "$KEYDIR/keystore.properties" keystore.properties
echo "sdk.dir=$ANDROID_HOME" > local.properties

./gradlew :app:testDebugUnitTest :app:assembleRelease --console=plain

APK="app/build/outputs/apk/release/app-release.apk"
OUT="../downloads"
mkdir -p "$OUT"
cp "$APK" "$OUT/stickersound.apk"
version="$(sed -n 's/.*versionName "\(.*\)".*/\1/p' app/build.gradle | head -1)"
bytes="$(stat -c %s "$OUT/stickersound.apk")"
sha="$(sha256sum "$OUT/stickersound.apk" | cut -d' ' -f1)"
printf '{"version":"%s","bytes":%s,"sha256":"%s"}\n' "$version" "$bytes" "$sha" > "$OUT/latest.json"
echo "Publicado $OUT/stickersound.apk  versión $version  $bytes bytes  sha256 $sha"
