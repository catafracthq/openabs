# iOS development without a Mac: research and Limrun setup

This document records the research and the setup that we did on 2026-11-24 to 2026-12-05.
The goal: write, compile and see iOS apps from a Linux server, without a Mac.
The production builds will still use a Mac.

## 1. Options that we examined

| Option | What it does | Result |
|---|---|---|
| **xtool** (open source) | Builds Swift / SwiftUI apps on Linux and Windows (WSL), signs them with an Apple ID and installs them on an iPhone. | It works, but you must connect the iPhone with USB. There is no Simulator. Hot reload (2.0 beta) works only on macOS. On Linux, 2.0 cannot compile asset catalogs, storyboards or App Intents. |
| **iOS Simulator on Linux** | – | Not possible. The Simulator is part of Xcode and needs macOS. No open-source project replaces it. |
| **SideStore** (open source) | Installs an `.ipa` on the iPhone without a computer. | Possible with xtool. You must pair the iPhone with USB one time. With a free Apple ID: max. 3 apps, and each app stops after 7 days. |
| **Expo Go** | Runs React Native code on the iPhone. | Not sufficient when the app uses custom native modules. |
| **Expo development build** | Your own "Expo Go" with all your native modules. JavaScript changes show in about 1 second. | Good, but the iOS build needs a Mac or EAS Build (Expo cloud), and installing on an iPhone needs a paid Apple Developer account. |
| **Docker-OSX / OSX-KVM** | Real macOS and Xcode in a QEMU/KVM virtual machine. | Needs an x86_64 CPU with VT-x/AMD-V and KVM. It does not work on this server (ARM, no `/dev/kvm`). It is slow, the Apple licence does not permit it, and it will stop working when Xcode needs a macOS version without Intel support (macOS Tahoe 26 is the last Intel version). |
| **Expo web + mocks** | Runs the app in a browser. Use `.web.ts` files to replace native modules with test data. | Good for UI work. It cannot show iOS memory limits or native behaviour. |
| **Android emulator** | Real native emulator on Linux / Windows. `npx expo run:android` builds locally. | Good for native tests. It does not run well on this server (ARM, no KVM). Use the Windows PC. |
| **Limrun** (paid service) | Cloud Macs: remote Xcode builds, iOS Simulator and Android emulator in the browser. | **Selected for tests.** See below. |

### Server facts (this server)

- CPU: ARM (Neoverse-N1), 2 cores, 11 GB RAM.
- No `/dev/kvm`. Thus no local virtual machines and no local Android emulator.

## 2. Limrun

### 2.1 What it gives

- Remote Xcode builds from Linux: `lim xcode build`.
- iOS Simulator streamed to the browser.
- XcodeGen support: Limrun makes the Xcode project from `project.yml`. You do not need an `.xcodeproj` file.
- Swift hot reload (`--hot-reload`): the running app gets the change and keeps its state.
- Expo / React Native: development builds, and a tunnel to Metro on your own server.
- Simulated camera, microphone, Face ID / Touch ID, permissions, Keychain, in-app purchases, network inspection, video recording, logs, CPU and memory data (`lim ios perf`).

### 2.2 Limits

- Simulator only. The documentation does not mention physical iPhones.
- The simulator has **no iOS memory limit**. A crash from high memory use on a real iPhone does not occur on Limrun. Do memory tests on a real iPhone.
- Not documented: GPS position simulation, remote push notifications (APNs), HealthKit data, Instruments.

### 2.3 Prices (USD, from limrun.com/pricing)

| Plan | Price | Included usage | Approx. iOS Simulator time |
|---|---|---|---|
| Trial | 0 | 2,000 minutes, one time | – |
| Entry | 20 / month | 20 USD of usage | approx. 4 hours / month |
| Individual | 200 / month | 200 USD of usage | approx. 41 hours / month |

- iOS Simulator: 0.08 USD / minute. Xcode build (active): 0.08 USD / minute. Android emulator: 0.04 USD / minute.
- After the included usage: 0.10 USD / minute (iOS).
- The included usage is a USD amount, not a number of minutes. Example: 20 USD / 0.08 USD = 250 minutes.
- While a Metro or simulator connection is open, the instance stays active and Limrun charges for it. **Always stop the instances when you stop work.**

## 3. What we did

### 3.1 Account and CLI

1. Logged in to https://console.limrun.com with **Continue with Email** and `<your-email>`.
   - The Limrun email went to the Gmail **spam** folder. We used the 6-digit code from that email.
   - Organization: `<your-name>'s Organization`. Plan: Trial.
2. Installed the CLI on this server: `npm install -g lim` (version 0.71.2, linux-arm64).
3. Ran `lim login`. The CLI showed a phrase and a URL. We opened the URL, checked that the phrase was the same, and clicked **Approve CLI Session**.
4. The CLI saved the API key in `~/.lim/config.yaml` (permissions `600`).
5. Saved a copy of the API key in 1Password:
   - Vault: `developer`
   - Item: `lim` (API Credential)
   - Fields: `credential` (the key), `username` (`<your-email>`), `hostname` (`console.limrun.com`)

### 3.2 The test app (SwiftUI todo list)

Location: `<scratch-dir>/TodoApp`

```
TodoApp/
├── project.yml            XcodeGen spec (iOS 17+, bundle ID com.doasfrancisco.todoapp)
├── dev.sh                 Builds on Limrun and hot-reloads into the simulator
└── TodoApp/
    ├── TodoApp.swift      App entry point, SwiftData container
    ├── TodoItem.swift     SwiftData model: title, notes, done, priority, due date
    └── ContentView.swift  List, add, filter (All/Open/Done), search, swipe actions,
                           edit sheet, "Clear done"
```

> Note: the folder is in a scratch directory. Move it to a permanent location if you want to keep it.

### 3.3 Build and run

```bash
# 1. Start an iOS simulator with an attached Xcode sandbox.
#    It stops automatically after 15 minutes without activity.
lim ios create --xcode --reuse-if-exists --label session=todo --inactivity-timeout 15m --model iphone

# 2. Build on the cloud Mac and install on the simulator.
cd TodoApp
lim xcode build . --ios --hot-reload --scheme TodoApp   # or: ./dev.sh
```

The `create` command shows the console URL. Open it to see and control the simulator:
`https://console.limrun.com/stream/<ios-instance-id>`

Each build also shows a **signed stream URL**. It opens without a login, because it contains a temporary token. Do not share it: anyone with the URL can control the simulator until the token expires.

### 3.4 Results

| Step | Time |
|---|---|
| Make simulator + Xcode sandbox | < 1 s |
| First build (cloud Mac) | 6 s |
| Install on simulator | 1.5 s |
| Hot reload after a Swift change (full command) | 5 s |

- Hot reload test: we changed the title from "Todo" to "My Tasks". The app did not restart. It kept its tasks and the "done" state.
- We used `lim ios tap`, `lim ios type` and `lim ios screenshot` to add tasks and check the screen from the CLI.

### 3.5 Clean-up

We deleted both instances after the test:

```bash
lim ios delete <ios-instance-id>
lim xcode delete <xcode-instance-id>
lim ios list      # must be empty
lim xcode list    # must be empty
```

## 4. Use the API key on a different computer

The CLI needs only the API key. The email login is necessary only for the web console.

```bash
npm install -g lim
export LIM_API_KEY=$(op read 'op://developer/lim/credential')
lim ios list
```

You can also give the key with `--api-key <key>` on each command.

## 5. Recommended workflow

1. **UI and logic:** Expo web or SwiftUI with Limrun hot reload, in short sessions.
2. **Native features:** Limrun iOS Simulator, or the Android emulator on the Windows PC.
3. **Memory and real-device behaviour:** a real iPhone (Mac, or xtool + USB).
4. **Production:** build on the Mac.

To keep cost low: do most work where it is free (browser, Android emulator), use Limrun for short checks, and always delete the instances at the end.

## 6. Useful commands

| Command | Purpose |
|---|---|
| `lim ios list` / `lim xcode list` | Show running instances |
| `lim ios screenshot out.png` | Screenshot of the simulator |
| `lim ios element-tree --json` | UI element tree (positions, labels) |
| `lim ios tap X Y` / `lim ios type "text" --enter` | Control the simulator |
| `lim ios perf` | CPU and memory of running apps |
| `lim ios app-log` / `lim ios syslog` | Logs |
| `lim ios tunnel --selector "localhost:8081"` | Let the simulator reach Metro on this server |
| `lim xcode build --help` | All build options (signing, App Store upload, Expo) |
