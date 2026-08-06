# Hasi Aruba — Trusted Web Activity (TWA) Android App

This directory contains the [Bubblewrap](https://github.com/GoogleChromeLabs/bubblewrap) configuration for building a signed Android APK from the Hasi Aruba PWA. The manifest targets `targetSdkVersion 34` (Android 14), which satisfies Google Play Protect's requirement and eliminates the "Unsafe app blocked — This app was built for an older version of Android" warning on Android 12+ devices.

---

## Prerequisites

- **Node.js** 18 or later
- **Java JDK** 11 or later (required by Bubblewrap to invoke Gradle)
- **Android SDK** (Bubblewrap will prompt to download it automatically on first run)
- **Bubblewrap CLI**:
  ```bash
  npm install -g @bubblewrap/cli
  ```

---

## One-time setup

### 1. Generate a signing keystore

The keystore is **not** committed to the repo. The app owner must generate it once and keep it secure:

```bash
keytool -genkeypair \
  -v \
  -keystore android.keystore \
  -alias android \
  -keyalg RSA \
  -keysize 2048 \
  -validity 10000 \
  -dname "CN=Hasi Aruba, OU=Mobile, O=Hasi Aruba, L=Oranjestad, S=Aruba, C=AW"
```

Place the resulting `android.keystore` file in this `twa/` directory (it matches the `signingKey.path` in `twa-manifest.json`).

### 2. Get the SHA-256 certificate fingerprint

```bash
keytool -list -v -keystore android.keystore -alias android
```

Copy the **SHA-256** fingerprint that is printed (format: `AA:BB:CC:…`).

### 3. Update `assetlinks.json`

Open `artifacts/hasi-aruba/public/.well-known/assetlinks.json` and replace the placeholder value with the real fingerprint:

```json
"sha256_cert_fingerprints": ["AA:BB:CC:DD:…your actual fingerprint here…"]
```

Deploy the updated file so that `https://hasiaruba.com/.well-known/assetlinks.json` returns HTTP 200 with `Content-Type: application/json` **before** building or distributing the APK. Chrome verifies this endpoint at install time to confirm the TWA is trusted.

> **Note:** The Vite-based web app already serves everything under `public/` at the root path, so no extra server configuration is needed — the file will be available at `/.well-known/assetlinks.json` automatically.

---

## Building the APK

```bash
# From inside the twa/ directory:
cd twa

# (Optional) Re-initialize from the live web manifest — use the checked-in manifest instead:
# bubblewrap init --manifest https://hasiaruba.com/manifest.webmanifest

# Build a signed APK (prompts for keystore passwords):
bubblewrap build
```

The signed APK will be written to `twa/app-release-signed.apk`.

---

## SDK version targets

| Field               | Value | Meaning                                      |
|---------------------|-------|----------------------------------------------|
| `minSdkVersion`     | 24    | Android 7.0 Nougat — lowest supported device |
| `targetSdkVersion`  | 34    | Android 14 — satisfies Play Protect check    |
| `compileSdkVersion` | 34    | Must match or exceed `targetSdkVersion`       |
| `appVersionCode`    | 2     | Increment on each new release                |
| `appVersionName`    | 1.1.0 | Human-readable version shown to users        |

`targetSdkVersion 34` is required to clear the **"Unsafe app blocked"** Play Protect warning that appeared when `targetSdkVersion` was below Android 12 (API 31).

---

## Distributing the APK

The built APK can be distributed via a direct download link (e.g. hosted on the Hasi Aruba website). Users must enable "Install from unknown sources" in Android Settings. For Play Store distribution, a separate Play Console submission process applies.
