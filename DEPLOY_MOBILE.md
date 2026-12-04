# From web game to TestFlight, with no Mac

How to turn a browser game (Phaser, or any HTML/JS app) into an installable
iPhone app on TestFlight. Everything runs from a Linux server and a browser.
The only macOS in the chain is a CI runner. Proven with `snake/` in this
folder: 2 minutes 8 seconds from dispatch to upload.

## The parts

| Part | Function |
|---|---|
| Capacitor | Wraps the web build in a native iOS project (a WKWebView shell). |
| GitHub + Blacksmith | macOS runners build, sign, and upload. Blacksmith works only for organisations. |
| App Store Connect API key | Replaces an Apple ID in CI, and also creates App IDs and profiles from a script. |
| One distribution certificate | Made one time with OpenSSL on Linux (see `random/PIPELINE.md` §6.2). Shared by all apps. |

## One-time setup (already done, reused by every app)

These exist and live in `~/ci-signing/`:

- `ci-dist.p12` + `.p12pass` — the Apple Distribution certificate and its password.
- `AuthKey_<KEY_ID>.p8` — the App Store Connect API key (role: App Manager).
  The Key ID is in the file name. The Issuer ID is shown at
  App Store Connect → Users and Access → Integrations.
- `asc.py` — a small script that talks to the Apple API (verify, bundle, profile, app).

## Per-app steps

### 1. Wrap the game

```sh
cd <game>
npm install @capacitor/core @capacitor/ios
npm install -D @capacitor/cli
npx cap init <Name> com.<you>.<game> --web-dir dist
npx cap add ios
```

This generates `ios/App/App.xcodeproj`. It is a normal Xcode project; commit it.
After each web change: `npm run build && npx cap sync ios` (CI does this too).

### 2. Guard the secrets

Before the first commit, put in `.gitignore`:

```
certs/
*.p8
*.p12
*.mobileprovision
.p12pass
.env
```

Verify with `git check-ignore` before you push. Never trust the list alone.

### 3. App ID and provisioning profile — from the API, no portal clicking

```sh
cd ~/ci-signing
uv run --with pyjwt --with cryptography --with requests python asc.py verify   # sanity check; prints the cert id
uv run ... python asc.py bundle    # registers com.<you>.<game>, prints its database id
uv run ... python asc.py profile <bundle_db_id> <cert_id>   # creates the App Store profile, saves the .mobileprovision
```

Adjust the bundle id and names inside `asc.py` for the new app first.

### 4. Repository and secrets

```sh
git init && git add -A && git commit
gh repo create <org>/<game> --private --source=. --push
base64 -w0 ~/ci-signing/ci-dist.p12 | gh secret set IOS_DIST_CERT_P12 --repo <org>/<game>
gh secret set IOS_DIST_CERT_PASSWORD --repo <org>/<game> < ~/ci-signing/.p12pass
base64 -w0 ~/ci-signing/AuthKey_<KEY_ID>.p8 | gh secret set ASC_KEY_P8 --repo <org>/<game>
gh secret set ASC_KEY_ID --repo <org>/<game> --body "<KEY_ID>"
gh secret set ASC_ISSUER_ID --repo <org>/<game> --body "<ISSUER_ID>"
base64 -w0 ~/ci-signing/inbox/appstore_<game>.mobileprovision | gh secret set IOS_PROFILE_APPSTORE_B64 --repo <org>/<game>
```

Six secrets. (A seventh, `IOS_PROFILE_ADHOC_B64`, only if you also want
ad-hoc dev builds — that profile needs registered device UDIDs.)

### 5. The workflow

Copy `snake/.github/workflows/ios-testflight.yml`. Change two values at the
top: `BUNDLE_ID` and, if the team differs, `TEAM_ID`. The Capacitor-specific
lines are:

- build step: `npm run build && npx cap sync ios` (replaces `expo prebuild`
  from the Expo variant in `random/`);
- archive step: `-project ios/App/App.xcodeproj -scheme App` (Capacitor with
  SPM has no `.xcworkspace` at the repo level).

Everything else — Xcode selection (newest `Xcode_26*` only, never the beta),
temporary keychain, profile install, export options, `altool` upload — is
identical to `random/PIPELINE.md` §6.5.

**Fresh-repo trap:** GitHub sometimes does not register workflows of a
brand-new repository, and `gh workflow run` answers "not found" while
`/actions/workflows` returns an empty list. Fix: delete the workflow file in
one commit and re-add it in the next. Registration follows within seconds.

### 6. The app record — the one browser-only step

App Store Connect → My Apps → ➕ New App: platform iOS, any name, select the
bundle id (it exists because of step 3), any SKU. Apple's public API cannot
create app records, and the upload fails without one.

### 7. Ship

```sh
gh workflow run ios-testflight.yml --repo <org>/<game>
```

Approximately 3 minutes later the build is at Apple. Apple processes it for
5–15 minutes. First build only: answer the export-compliance question (HTTPS
only → exempt). Then TestFlight → Internal Testing → add yourself → install
through the TestFlight app on the phone. Internal testers need no Apple
review.

## Timing and cost

- Build + upload: ~2–3 minutes on `blacksmith-6vcpu-macos-26`.
- Blacksmith free tier: 3,000 min/month; one macOS minute counts as 20,
  thus ~150 real minutes ≈ 45–70 builds. After that $0.08/minute.
- New app marginal effort once this exists: steps 1–7 ≈ 15 minutes,
  most of it Apple's processing queue.

## What carries over vs what is per-app

| Made once, shared | Made for each app |
|---|---|
| Distribution certificate + password | Bundle id (App ID) |
| ASC API key (+ Key ID, Issuer ID) | App Store provisioning profile |
| The workflow file (template) | App record in App Store Connect |
| Blacksmith org setup | Repository + its secrets |
