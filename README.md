# download.net

A Windows app and game store by Nuttyinc. Built with Electron, Node.js, Go, C#, .NET Aspire, Java, and Vned.

[Website](https://nuttyinc578.github.io/download.net/) · [Download installer v1.0.5](https://github.com/nuttyinc578/download.net/releases/download/v1.0.5/download.net-Setup-1.0.5.exe) · [Portable folder](https://github.com/nuttyinc578/download.net/releases/download/v1.0.5/download.net-launcher-v1-folder.zip) · [Nightly download](https://nightly.link/nuttyinc578/download.net/workflows/nightly.yml/main/download.net-launcher-v1.zip) · [MIT license](LICENSE) · [Code of conduct](CODE_OF_CONDUCT.md) · [Contributing](CONTRIBUTING.md)

The v1.0.5 installer and portable folder include the current launcher and a Nuttyinc backend that starts automatically on this PC. No manual connection setup or separate developer SDKs are needed. Nightly builds are also produced by GitHub Actions; if nightly.link is unavailable, use the permanent release downloads. The catalog includes verified, maintainer-approved submissions, and accounts are local to this PC.

## Community and betas

See [the 1.0.5 guide](docs/RELEASE-v1.0.5.md) for profiles, reviews, free developer enrollment, beta invitations and background updates. For shared testing configure the same [hosted HTTPS API](docs/OPERATIONS.md) in Settings on each PC or visit its store.html page.

## Installation folder recovery

Since version 1.0.4, the launcher checks the app destination before downloading. Protected folders such as Program Files automatically fall back to your Windows account's `%LOCALAPPDATA%\Programs` folder. Settings → **Use recommended folder** restores this location at any time. The launcher saves folder changes only after checking access. Existing installed app folders remain untouched.

## Launcher updates

Starting with 1.0.3, open **Updates** in the sidebar to see the installed and latest launcher versions, progress, and release notes. Windows setup installations check at startup and every six hours, automatically download new stable releases, and install verified updates when the launcher quits. Close hides the window if background mode is enabled. Use the Windows tray menu to quit. **Restart and update** stops the bundled backend and restarts through the installer; finish active app downloads or publishing first.

Install version 1.0.3 or later once to enable this feature. Older versions cannot update themselves. Portable folders receive release notices and a setup link; automatic installation requires the Windows setup edition. Update downloads are separate from the .vfdn app catalog. Accounts and installed apps are preserved.

## Run locally

Install Node.js 22+, .NET SDK 8, Go 1.23+, and a JDK 17+ (Java is used for submission inspection).

```sh
npm ci
npm run build:web
npm run dev
```

Open http://127.0.0.1:5080 for the Aspire-compatible website and account system. The developer script starts the C# website and Go bootstrap with a shared ephemeral secret. Account records persist in the ignored `data/` directory. Default sessions use a session cookie and expire after seven days or a server restart. Remembered sessions last up to 30 days.

The installed Windows launcher includes its own backend. It starts the .NET API and Go Bootstrap automatically on private loopback ports, verifies their connection, and stops both services on exit. Accounts and cache persist under the launcher’s user-data directory. Local accounts belong to this PC. The optional community setting routes account, review and beta requests to your chosen server. It never sends your GitHub publishing token there.

To run Electron from source, first build the Windows service binaries:

```sh
npm run build:runtime
npm start
```

Create a local Nuttyinc account to publish. New accounts must read Contributor Covenant 2.1, scroll to the end, and hold to accept it. The API rejects missing or outdated acceptance and saves the policy version, SHA-256 fingerprint, and server timestamp. Existing accounts can still sign in. The same covenant is included in this repository, the app, and the website; its text uses CC BY 4.0, separately from the MIT software license. Downloads do not require an account. No downloaded third-party executable is automatically run.

## Run with .NET Aspire

Set the Aspire parameter `bootstrap-secret` to a random secret of at least 32 characters using user-secrets:

```sh
dotnet user-secrets init --project services/AppHost
dotnet user-secrets set 'Parameters:bootstrap-secret' 'YOUR_RANDOM_SECRET_AT_LEAST_32_CHARACTERS' --project services/AppHost
dotnet run --project services/AppHost
```

The AppHost orchestrates the C# website and the Go Bootstrap service with service references and startup ordering. Node.js runs the Electron download engine. Java runs executable inspection in the review workflow. Vned generates the launcher’s connection-stage text at build time.

## Build the complete launcher folder

Run `npm run build:desktop` on Windows. It builds the website, publishes the self-contained .NET API, compiles Go Bootstrap, and creates the custom NSIS installer plus `artifacts/win-unpacked`. The installer includes all runtime files; users do not need Node.js, Go, or a .NET SDK. For portable use, keep every file together and open download.net.exe. CI verifies the actual installer payload against the current source and tests account persistence with the packaged services before publishing setup and the folder ZIP.

## Package your own app folder

Build your app with its normal compiler first. Include its executable, DLLs, assets, configuration, and other runtime files in one release folder. Use vfdn.ps1 build or vnedfordownloaddotnet build to bundle every file into one .vfdn package. See [the package format and command guide](docs/FOLDER-PACKAGES.md) for commands and installation behavior.

## How downloads work

1. Electron requests a short-lived HMAC-signed ticket from Nuttyinc Bootstrap.
2. It rejects an unexpected API origin and asks the C# API to verify the ticket. Reused and expired tickets are rejected.
3. The launcher fetches the app manifest from the Aspire website’s reviewed GitHub catalog.
4. Node.js streams the .vfdn folder package into its local cache. Redirects are restricted to GitHub release hosts, with limits on size and SHA-256 validation.
5. After verifying the package hash, the launcher uses the bundled download.net VFDN extractor to extract all files into a temporary folder and verifies each file. Only a completely verified folder is moved to %LOCALAPPDATA%\Programs\<app-id>-<package-hash-prefix>. Settings lets you choose another writable Programs folder, such as C:\Programs. Failed or cancelled partials are discarded; existing downloads and installations are verified before reuse.

SHA-256 verifies integrity, not malware safety. The launcher never starts a downloaded executable automatically. The API caches the reviewed catalog in memory for five minutes and writes a cache snapshot to disk. It fails closed when a new catalog fetch fails after expiry.

## Publishing apps

The desktop form accepts a whole app folder, name, ID, version, category, description, license, and GitHub token. It detects all files, displays their count and total size, and builds the same .vfdn format as the command-line builder. It prepares a submission branch directly in nuttyinc578/download.net for users with write access, or reuses/creates a fork for other contributors. It uploads the package to a public GitHub prerelease, commits one manifest under catalog/submissions/, and opens a pull request. Each submission starts from the current upstream default branch. A maintainer merge approves publication; the catalog workflow verifies the package and each file before updating catalog/apps.json. Older submissions/ paths remain supported. Every file in the selected folder becomes public. Package inspection verifies all file hashes; Java checks contained .exe files without executing them.

The token is kept in process memory only and cleared from the input immediately. It is not stored in settings, sent to Nuttyinc, or committed. It must authorize uploading release assets, writing submission contents, and opening a PR. Contributors without upstream write access also need a fork; an existing fork can be reused. GitHub organization policies and token restrictions can still reject the request; the launcher surfaces that error. The uploaded release can remain if creating the PR later fails, and the launcher links it for cleanup.

See [Hosting and review setup](docs/OPERATIONS.md) before accepting public submissions.

## Vned integration

`vned/launcher.vned` uses the actual `SET`, `IF … THEN`, and `PRINT` syntax in your Python-based Vned runtime. Its output becomes `web/flow.js`, consumed by the launcher download queue. Set `VNED_RUNTIME` to the path of `vned.py from VNED 2` and run `npm run build:web` to recompile. The nightly workflow uses the checked-in compiled flow. Regenerate it when changing the launcher script. Python and the runtime are build-time tools; the Electron app uses the compiled output.

Upstream: [Vned runtime](https://github.com/nuttyinc578/Vned-progeraiming-lingerge/blob/main/vned.py). The GPL-licensed runtime remains separate and is not redistributed as part of this MIT launcher. Only trusted, repository-owned Vned scripts are compiled. Treat .vfdn packages as data and never execute submissions.

## Verification

```sh
dotnet build services/Api/Api.csproj -c Release
npm test
dotnet build services/AppHost/AppHost.csproj -c Release
go test ./...
# Run the Go command from services/bootstrap.
javac --release 17 -d services/inspector/build services/inspector/ExeInspector.java
node scripts/validate-catalog.mjs
```

Tests exercise real account signup/login/logout, password hashing, bootstrap signatures and replay rejection, manifest validation, verified cache reuse, corrupted/truncated/oversized/cancelled downloads, redirect restrictions, Windows PE validation, whole-folder round trips, unsafe paths and junctions, cancelled extraction, deterministic builds, and preservation of existing installations.
