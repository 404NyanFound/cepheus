# C.E.P.H.E.U.S. — Installation, Building & Ship Models Guide

This guide covers downloading a pre-built Windows release, building **C.E.P.H.E.U.S.** from source, launching the desktop terminal and OBS Stream View, adding custom 3D ship models, and configuring optional integrations.

---

## 0. Quick Start — Pre-Built Windows Release (No Build Tools Needed)

If you just want to run **C.E.P.H.E.U.S.** without installing `.NET` or `Node.js`:

1. Visit **[GitHub Releases](https://github.com/404NyanFound/cepheus/releases)** and download the latest `Cepheus-win-x64-*.zip` (self-contained `.NET 11` runtime included).
2. Extract the ZIP to a folder of your choice (e.g. `C:\Tools\Cepheus\`).
3. Double-click **`Cepheus.exe`** (requires Windows 10/11 with Microsoft Edge WebView2 Runtime, pre-installed on Windows 11).
4. Your *Elite Dangerous* journals are auto-detected at `%USERPROFILE%\Saved Games\Frontier Developments\Elite Dangerous` (or set a custom path in Settings). **No *Elite Dangerous* installed?** You can still launch `Cepheus.exe`, open **`ARCHIVE → ★ NASA REAL`**, and explore 5,600+ real confirmed NASA exoplanet systems (`WASP-12`, `TRAPPIST-1`, `KELT-9`, `GJ 436`, etc.) in live 1:1 3D right away!
5. To add custom 3D ship hull models (`.stl`/`.glb`) to a pre-built release so they **survive future updates automatically**, open **Settings → ARCHIVE → SHIPS** (or `%LocalAppData%\Cepheus\models\ships\`) and drop your ship models & optional `manifest.json` there (see Section 4 below).

---

## 1. Prerequisites (Building From Source)

* **Windows 10 / 11 (x64)** with Microsoft Edge **WebView2 Runtime** (pre-installed on Windows 11).
* **[.NET 11 SDK](https://dotnet.microsoft.com/download)** (or matching preview/release SDK targeted by `Cepheus.sln`).
* **[Node.js 20+ (LTS)](https://nodejs.org/)** and `npm`.
* *Elite Dangerous* installed locally (journals are auto-detected at `%USERPROFILE%\Saved Games\Frontier Developments\Elite Dangerous`, or configurable in Settings).
* *(Optional)* **Python 3.10+** with `edge-tts` if you want to regenerate the sci-fi AI voice clips.

---

## 2. Install Dependencies & Build

Clone the repository and install frontend dependencies once:

```powershell
git clone https://github.com/404NyanFound/cepheus.git
cd cepheus
npm --prefix src\cepheus-ui install
```

Run the one-command build script (compiles TypeScript/Vite, syncs the bundle into `src\Cepheus.Server\wwwroot`, and builds the Release `.NET 11` desktop & server binaries):

```powershell
.\build.ps1
```

### Launching the Terminal
Run `Launch-Cepheus.bat` or launch the built desktop executable directly:

```text
src\Cepheus.Desktop\bin\Release\net11.0-windows\Cepheus.exe
```

* Press **`F11`** inside the window to toggle borderless fullscreen.
* Local database (`cepheus.db`), backups, compact WebP Telemetry Plate thumbnails, and custom drop-in 3D ship models are stored cleanly in `%LocalAppData%\Cepheus\` (and can be relocated anytime with safe automatic migration in **Settings → ARCHIVE → Data Storage Directory**).
* Full-resolution exported PNG Telemetry Plates save to `%USERPROFILE%\Pictures\CEPHEUS\`.

---

## 3. OBS Browser Source / Stream View

While `Cepheus.exe` is running, the embedded ASP.NET Core + SignalR server listens locally on:

* **Full Terminal:** `http://127.0.0.1:47840`
* **OBS Stream View (Clean Broadcast Mode, Auto-60 FPS, Cockpit Porthole & Fullscreen Plate Showcase):**
  ```text
  http://127.0.0.1:47840/?stream=1
  ```

Recommended OBS Browser Source settings: `1920 × 1080`, `60 FPS`, hardware acceleration enabled.

---

## 4. Adding Custom 3D Ship Models (`.stl` / `.glb` / `.gltf`)

Third-party 3D ship hull binaries are excluded from this repository (`.gitignore`) to keep the repo lightweight and respect model authors' licenses. **C.E.P.H.E.U.S. works out of the box without them** by rendering a clean procedural explorer hull, and automatically loads your custom 3D hull whenever a matching model file is present.

### Where to Find Community Ship Models
Community-made *Elite Dangerous* ship models (typically `.stl` for 3D printing or `.glb`/`.gltf`) are widely available on community 3D repositories:
* **Thingiverse** — Search `"Elite Dangerous <ship name>"` (e.g., *Type-10 Defender*, *Krait Phantom*, *Anaconda*, *Mandalay*, *Asp Explorer*, *DBX*).
* **Printables** — Search `"Elite Dangerous"` for clean high-detail `.stl` hulls.
* **Sketchfab / Cults3D** — Many free `.glb` / `.gltf` / `.stl` fan meshes (always check each creator's license for personal/stream use).

### How to Install & Map a Ship Model
1. Open **Settings → ARCHIVE** and click **`SHIPS`** (which opens `<DataDir>\models\ships\`, defaulting to `%LocalAppData%\Cepheus\models\ships\`), and drop your `.stl`, `.glb`, or `.gltf` file inside! *(You can also place them in `src\cepheus-ui\public\models\ships\` when building from source — files in `<DataDir>\models\ships\` always take priority and survive app updates.)*
2. Optionally copy [`src/cepheus-ui/public/models/ships/manifest.json`](src/cepheus-ui/public/models/ships/manifest.json) into `<DataDir>\models\ships\manifest.json` and add or update the entry matching the *Elite Dangerous* internal `Ship` identifier from your `Loadout` journal event (lowercase):
   ```json
   {
     "ships": {
       "type9_military": {
         "file": "type10.stl",
         "rotDeg": [-90, 0, 0],
         "scale": 1.0,
         "color": "#454f60",
         "thrusters": [
           [-0.6931, 0.0016, -0.5090],
           [0.6919, 0.0024, -0.5090]
         ]
       },
       "krait_light": {
         "file": "krait_phantom.glb",
         "rotDeg": [0, 0, 0],
         "scale": 1.0,
         "color": "#4b5563"
       }
     }
   }
   ```
   * **Common internal ship keys:** `type9_military` (Type-10 Defender), `mandalay`, `anaconda`, `krait_light` (Krait Phantom), `krait_mkii`, `asp` (Asp Explorer), `diamondbackxl` (DBX), `belugaliner`, `cutter`, `corvette`, `caspian` / newer ships match whatever `Loadout.Ship` logs.
   * **`rotDeg` `[rx, ry, rz]`:** Adjust in 90° steps so the ship's **nose points along `+Z`** and **dorsal top points along `+Y`**.
   * **`color`:** Base hull tint applied to untextured `.stl` meshes (ignored on textured `.glb`/`.gltf`).
   * **`thrusters`** *(optional)*: Normalized `[x, y, z]` engine glow emitter positions on the stern (auto-probed from the stern bulkhead if omitted).
3. Press **`Ctrl+R`** in C.E.P.H.E.U.S. — your ship loads immediately!

---

## 5. Optional Integrations (Configured In-App via Settings)

All tokens, webhook URLs, and API keys are stored locally in `%LocalAppData%\Cepheus\cepheus.db` (or your chosen Data Directory) — never in repo files.

* **Journal Directory:** Auto-detected on launch; override in **Settings → Telemetry & Journal**.
* **NASA Exoplanet Archive (`★ NASA REAL`):** Keyless live TAP queries to `exoplanetarchive.ipac.caltech.edu` (`pscomppars`) — works out of the box with zero API keys or game files required.
* **EDSM / Spansh / EDDN:** Public Spansh full-ephemeris lookups, 1,000 Ly Spansh sector radar, and EDDN live telemetry work without API keys. Add your EDSM Commander Name & API Key in **Settings → EDSM** for optional Journal v1 uplink.
* **Discord:** Toggle Rich Presence or paste a Discord Webhook URL in **Settings → Discord** to auto-post full-resolution PNG Telemetry Plates.
* **Twitch Chat Bot:** Enter your channel name, bot username, and OAuth/Refresh token in **Settings → Twitch** (supports automatic 4-hour OAuth rotation). Ready-to-paste Twitch About panel descriptions and banners live in [`assets/twitch-panels/`](assets/twitch-panels/twitch-panel-descriptions.md).

---

## 6. Regenerating Sci-Fi AI Voice Audio *(Optional)*

All voice clips in `src\cepheus-ui\public\voice\` are already included. If you want to customize or regenerate them:

```powershell
pip install edge-tts
python tools\generate_voices.py
```
