<p align="center">
  <img src="assets/cepheus-icon-512.png" alt="C.E.P.H.E.U.S. Emblem" width="132" />
</p>

<h1 align="center">C.E.P.H.E.U.S.</h1>

<p align="center">
  <strong>Cartographic Exploration, Planetary Hierarchy &amp; Exoplanet Utility Suite</strong><br/>
  <em>Live 3D Galactic Cartography, Real-Time Astrophysics &amp; NASA Exoplanet Archive Terminal</em>
</p>

<p align="center">
  <a href="https://github.com/404NyanFound/cepheus/actions/workflows/ci.yml"><img src="https://github.com/404NyanFound/cepheus/actions/workflows/ci.yml/badge.svg" alt="CI Build" /></a>
  <a href="https://github.com/404NyanFound/cepheus/releases"><img src="https://img.shields.io/github/v/release/404NyanFound/cepheus?label=download&color=34d399" alt="Latest Release" /></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-38bdf8" alt="MIT License" /></a>
</p>

<p align="center">
  <strong>Project Lead &amp; Calibration:</strong> CMDR <code>404NyanFound</code> &nbsp;·&nbsp;
  <strong>Stack:</strong> <code>.NET 11</code> · <code>SQLite (WAL)</code> · <code>ASP.NET Core + SignalR</code> · <code>WinForms WebView2</code> · <code>React + TypeScript + Three.js + GLSL</code>
</p>

---

**C.E.P.H.E.U.S.** is a live, broadcast-ready **3D Galactic Cartography, Real-Time Astrophysics & Exoplanet Visualization Terminal** built for *Elite Dangerous: Odyssey* — **and standalone NASA Exoplanet Archive exploration**. Everything displayed on screen is rendered live from real commander `Journal.*.log` files, `Status.json` / `Cargo.json` / `NavRoute.json`, **NASA's live Exoplanet Archive (`pscomppars` TAP)**, **Spansh** full-ephemeris telemetry, **EDDN**, and **EDSM** — *not* game capture.

> **Want to run without building (or without *Elite Dangerous* installed)?** Grab the self-contained Windows ZIP from **[GitHub Releases](https://github.com/404NyanFound/cepheus/releases)** (unzip & launch `Cepheus.exe` — no `.NET` or `Node.js` required!). Even without *Elite Dangerous*, open **`ARCHIVE → ★ NASA REAL`** to fly around **5,600+ real confirmed NASA exoplanet systems** (`WASP-12`, `TRAPPIST-1`, `KELT-9`, `GJ 436`, `HR 8799`, `TOI-178`, etc.) in live 1:1 3D with peer-reviewed physics and observational proofs!  
> Building from source or adding custom 3D ship hull models? See **[SETUP.md](SETUP.md)**.

---

## Visual Showcase

| Live NASA Exoplanet Archive (`★ NASA REAL` · `WASP-12 b`) | Binary Star Gravitational-Wave Merger &amp; Tidal Decay (`Blo Airm FL-Y f154`) |
| :---: | :---: |
| ![NASA Real Exoplanet WASP-12 b](assets/showcase/nasa-real-wasp12.jpg)<br/><sub>Keyless live query to NASA's `pscomppars` TAP API: disintegrating Hot Jupiter `WASP-12 b` at `1.00×` fluid Roche limit, bow shock, Alfvén SPI bridge, eastward jet shift &amp; `OBSERVED · 97%` fidelity badges.</sub> | ![Binary Star GW Merger &amp; Tidal Decay](assets/showcase/genesis-gw-merger-blo-airm.jpg)<br/><sub>Black Hole + Neutron Star binary (`A + B`): Peters (1964) GR inspiral (`-8.0 μs/yr`, `+1.72 GY`, `94% HIGH`, LIGO/Virgo proof) alongside 3 decaying Gas Giant moons (`Goldreich–Soter`) and 3D Holman–Wiegert cavity.</sub> |

| Multi-Inset Phenomenon Blueprint (`FOETT CL-Y G8 A + B`) | 4-Tab Mission Control Dock &amp; Roche-Edge Moon Spawning |
| :---: | :---: |
| ![Multi-Inset Phenomenon Plate](assets/showcase/plate-multi-inset-phenomena.jpg)<br/><sub>5 co-located astrophysical phenomena in one pass with dual 1:1 telephoto insets (Black Hole Einstein Lensing + Herbig Proto-Disk &amp; Superflare CME).</sub> | ![Live 3D Orrery & 4-Tab Dock](assets/showcase/terminal-orrery-roche.jpg)<br/><sub>Edge-to-edge 3D Orrery with 4-tab right sidebar (`DOSSIER · SURVEY · ASTRO · GENESIS`) and co-planar Crida–Charnoz Roche-edge halo on tilted planetary rings.</sub> |

| Planetary Genesis Forecast Blueprint (`NOW`) | Future Epoch Synthetic Projection (`+100 MY`) |
| :---: | :---: |
| ![Planetary Genesis Forecast Plate](assets/showcase/plate-genesis-present.jpg)<br/><sub>Auto-framed 2 MY Herbig Ae/Be nursery (`Ellaisms EB-X f1-71`): Frost/Snow Line, Hill-stability gaps, 109× zoomed host inset, 4-node Fate Timeline &amp; Confidence Rating.</sub> | ![Future Epoch +100 MY Plate](assets/showcase/plate-genesis-future-100my.jpg)<br/><sub>Non-destructive `+100 MY` simulation: host star ignites onto B-type Main Sequence with a Be decretion disk while newborn `✦ GENESIS-2` (1857× zoom) sprouts a live photoevaporating comet tail.</sub> |

---

## Core Capabilities

### 1. 3D Volumetric Milky Way & Deep-Space Sector Radar
* **Gaia DR3 Barred-Spiral Galaxy:** Volumetric starfields, dust lanes, Sagittarius A* core glow, expedition jump trail, animated `NavRoute.json` course plotting with just-in-time strict **KGBFOAM** (`O B A F G K M`) non-scoopable stretch alerts (excluding `TTS`, `AeBe`, `L/T/Y`, etc.), and 3D **Flight Recorder Expedition Replay**.
* **1,000 Ly Spansh Sector Radar & 3D Exploration Density Highways:** Streams nearby discovered systems (up to 500 per query around your ship or any archived system) and renders volumetric 3D exploration density tunnels showing real commander traffic corridors.
* **Visited vs. Unvisited & Coords Lock Tracking:** Instant EDSM status checks, coordinate lock state, and Notable Stellar Phenomena markers.

### 2. 64-Bit Floating-Origin 3D System Orrery & Astrophysics Engine
* **Three Scale Modes:** `LOG-KEPLER`, `TRUE AU`, and **64-bit Camera-Relative Floating-Origin `TRUE 1:1`** (`1 unit = 100,000 km`) eliminating GPU Float32 precision jitter even on 12 km neutron stars and black holes thousands of AU from the barycenter.
* **Exact Keplerian Mechanics & Real-Time Eclipses:** Nested barycenter hierarchies, live orbital time-warp (`Pause`, `1x Live`, `10kx`, `100kx`, `1Mx`, `10Mx`), exact **48-hour Eclipse Predictor**, and real-time umbral/penumbral moon & ring shadows.
* **30 Dynamic Astrophysical Phenomena with Epistemic Tiers & Observational Proofs:** All 30 regimes scale dynamically from real body telemetry (mass, radius, Eggleton Roche fill, spin period, luminosity, age, eccentricity), stamped with honest **`OBSERVED` / `MODELLED` / `THEORETICAL`** fidelity scores (`48–98%`), peer-reviewed citations, and real-world observatory proof callouts (JWST, Hubble, Cassini, LIGO/Virgo, TESS, Chandra, ALMA, Juno):
  * *Compact & Relativistic:* Roche-Lobe Microquasars & Accretion Disks (`L₁` plasma streams + synchrotron jets), Kerr Ergospheres, Schwarzschild/Kerr Einstein Lensing Rings, Binary GW Inspirals (Peters 1964), Pulsar Wind Nebulae, Magnetar Twisted Flux Loops, Spider Pulsars (Black Widow / Redback), Thorne–Żytkow Object candidates.
  * *Stellar & Binary:* W UMa Contact Binaries, Tidal Teardrops (von Zeipel gravity darkening), Colliding-Wind Shocks & Wolf–Rayet Pinwheels, Wind-Fed X-Ray Binaries, Wolf–Rayet / LBV Bipolar Nebulae, AGB Carbon Dust Shells, Circumbinary ("Tatooine") Disks, Common-Envelope Spirals, Be / Herbig Ae/Be Decretion Disks, Thermally Calibrated Superflare CME Arches, Periastron Heartbeat Binaries.
  * *Planetary & Moon:* Magnetospheric Bow Shocks, Curved Thermospheric Polar Aurorae, 3D Corrugated Cassini Shepherd Ring Bending Waves, Volcanic & Cryovolcanic Plasma Tori (Io/Enceladus), Supersonic Cryo-Geyser Plumes, Magnetic Star–Planet Interaction (SPI) Bridges, Evaporating Hot Jupiters & Bleeding Warm Neptunes (Jeans H-escape + Owen–Wu XUV), Super-Rotating Hot-Jupiter Eastward Hotspot Shifts, Tidally Locked Eyeball Ocean Worlds, Roche-Limit Disintegrating Worlds, and L4/L5 Trojan Swarms.
* **Procedural 4K Planets, CIE 1931 Atmospheres & Dual-Scale HDR Bloom:** Off-thread Web Worker texture baking, Sudarsky Class I–V gas giants, supercritical steam/ammonia regimes, Rayleigh/Mie atmospheric scattering, and selective HalfFloat HDR optical bloom.
* **NASA-Calibrated Planetary Genesis, Orbital Decay & Binary Star Mergers:** Pure-physics diagnostic overlay & non-destructive cosmic time-scrubber (`NOW`, `+10 MY` to `+5 GY`) calibrated empirically against **5,633 real NASA exoplanets**:
  * *Calibrated Formation Physics:* Eker et al. (2018) 6-piece MLR, Ida & Lin (2004) condensation lines, Chen & Kipping (2017) + Owen & Wu (2017) Fulton Valley + Thorngren & Fortney (2018) Ohmic inflation M–R law, Weiss et al. (2018) *Peas-in-a-Pod* neighbor mass anchoring (cutting blind NASA radius error from `58.5%` → `28.2%`), Limbach & Turner (2015) eccentricities, Holman & Wiegert (1999) binary stability cavities, and Crida & Charnoz (2012) Roche-edge moonlet spawning.
  * *Goldreich & Soter (1966) Tidal Orbital Decay:* Detects decaying ultra-short-period Hot Jupiters (`WASP-12 b`, `WASP-19 b`, `NGTS-10 b`) and Phobos-like moons with `dP/dt` (`ms/yr`), Roche disruption detection, confidence %, observational proofs, and live `MID-DECAY` / `INFALL →` 3D orbital shrinking.
  * *Binary Star Decay & 3D Mergers:* Predicts **Peters (1964) Gravitational-Wave Inspirals** (BH–BH, BH–NS, Kilonova, Type Ia Supernova), **Darwin / Magnetic-Braking Contact Mergers** (Luminous Red Novae / `V1309 Sco`), **Paczyński (1976) Common-Envelope Binary Inspirals**, and theoretical ultra-tight binary-planet Darwin anomalies — physically spiraling and coalescing the stars into their remnant in 3D when scrubbing past `MERGE →`!
  * *Strict Safety Guards:* Local partial-scan protection, quantitative `0–100%` Confidence Gauge with actionable FSS/DSS boosters, and stamped `THEORETICAL GENESIS FORECAST` PNG export to `Pictures\CEPHEUS\`.
* **4-Tab Mission Control Sidebar (`DOSSIER | SURVEY | ⚡ ASTRO | ✦ GENESIS`):** Keeps 100% of the desktop 3D Orrery viewport unobstructed, with an automatic post-FSS `SURVEY` director when high-value DSS targets, priority rings, or Genesis confidence boosters remain.

### 3. Scientific Telemetry Plates & Hybrid Storage Pipeline
* **Multi-Inset Option B Engineering Blueprints:** When 2+ phenomena share a spot, C.E.P.H.E.U.S. automatically captures up to 2 synchronous **telephoto 1:1 zoomed inset windows** (with exact zoom ratios, dashed JWST-style zoom brackets, and hollow non-occluding optical reticles) in a single render pass.
* **Smart Hybrid Storage:** Stores compact **`640×360` WebP thumbnails (~25 KB)** locally in `%LocalAppData%\Cepheus\Snapshots` (or your custom Data Directory configured in **Settings → ARCHIVE**) for fast Atlas browsing, uploads **full-resolution lossless PNGs** directly from RAM to Discord webhooks and the Stream View FIFO showcase (auto-discarded from RAM after display), and supports one-click on-demand **`EXPORT PNG → Pictures\CEPHEUS\`** at full `1080p / 2K / 4K`.

### 4. Live NASA Exoplanet Archive, Exploration Atlas & Ship Showcase
* **★ NASA REAL Exoplanet Archive Mode (Keyless, Standalone):** Query NASA's live `pscomppars` TAP database directly inside the Archive tab (with 10 one-click benchmark systems like `TRAPPIST-1`, `WASP-12`, `KELT-9`, `GJ 436`, `HR 8799`, `55 Cnc`, `HD 189733`, `Kepler-16`, `TOI-178`, `Proxima Cen`) and explore confirmed real-world exoplanet systems in live 1:1 3D with full `ASTRO` & `GENESIS` diagnostics.
* **Cartographic Archive Simulator:** Query your full local SQLite archive by star class, world type, rings, hotspots, volcanism, or bio/geo signals — or look up and simulate *any* unvisited system in the galaxy via **Spansh full-ephemeris** and **EDSM**.
* **1:1 True-Scale Body Lineup:** Interactive proportional radius comparison alongside Sol, Jupiter, and Earth benchmarks.
* **Exploration Atlas:** Unsold Universal Cartographics risk ledger, Personal Galactic Records Hall of Fame, deep-space Synthesis Readiness tracker, Multi-Expedition Archive & Mission Waypoint Queue, and Telemetry Plate Gallery.
* **Ship Systems, Dynamic PBR Livery & Cinema Flyover:** Live `Status.json`, `Loadout`, fuel, heat, cargo, pluggable `.stl`/`.glb` 3D ship hulls with dynamic 2048px multi-ship PBR livery synthesis, and a 22-second orchestral **`★ FLYOVER`** sequence (falls back cleanly to a procedural explorer hull when no custom model is installed).

### 5. Broadcast, OBS Stream View, Twitch Bot & Discord
* **Dedicated OBS Stream View (`?stream=1`):** Cockpit porthole framing, Broadcast Stinger transitions, Auto-Director camera framing, full-screen ephemeral PNG Telemetry Plate FIFO showcase, and automatic 60 FPS stream lock.
* **Interactive Twitch Chat Bot (TLS IRC):** Zero-cooldown **Turn-Taking Control Queue** (`!turn`, `!done`, `!leave`), 30+ live view/camera/search/science commands (`!galaxy`, `!orrery`, `!lineup`, `!archive`, `!search`, `!body`, `!1:1`, `!hz`, `!astro`, `!genesis`, `!warp`, `!science`, `!suggest`, etc.), automatic OAuth token rotation, and ready-to-paste Twitch About panel copy in [`assets/twitch-panels/`](assets/twitch-panels/twitch-panel-descriptions.md).
* **Discord Rich Presence & Webhooks:** Live system/ship Rich Presence plus automatic or manual full-resolution PNG Telemetry Plate posting.
* **Multi-Tier Smart Auto-FPS:** Desktop ladder (`165 / 120 / 60 / 30` with optional Auto-Idle GPU downshift) + live FPS & VRAM telemetry bar.

---

## Scientific Fidelity & Disclaimer

* **Orbits, Barycenters & Eclipses (~99%):** Exact 3D Keplerian ephemerides and real-time umbra/penumbra shadow geometry.
* **Astrophysical Phenomena & NASA Calibration (72–98%):** 30 IRL-observed, modelled, and theoretical regimes stamped with explicit `OBSERVED` / `MODELLED` / `THEORETICAL` epistemic tiers, observatory proof notes, and peer-reviewed citations — empirically benchmarked against 5,633 confirmed NASA `pscomppars` exoplanets (`0.188 dex` mass error, `71.8%` blind radius fidelity, `WASP-12 b` tidal decay `-24.2 ms/yr` vs TESS `-29.8 ms/yr`).
* **Atmospheres, Stars & 3D Rings (~96%):** CIE 1931 spectral scattering, Sudarsky giant models, calibrated O–Y/exotic photospheres, and 3D Cassini ring waves.
* **3D Milky Way (~90%):** Gaia DR3 barred-spiral geometry + live Spansh 1,000 Ly radar & exploration density highways.
* *Note:* Planetary surface terrain is procedurally synthesized from scan composition/temperature/volcanism data, and *Elite Dangerous* does not export planetary prime meridian epoch ($W_0$), so surface markings and exact cloud/continent rotation differ from in-game visuals.

---

## AI Development Disclosure

In the spirit of transparency:

* **Direction, Design, Testing & Calibration — CMDR `404NyanFound`:** Concept, feature ideation, UX/HUD layout feedback, live *Elite Dangerous* exploration testing, visual tuning, and in-game screenshot calibration.
* **Code Generation, Shaders & Research — Google Antigravity (AI Assistant):** Application architecture, C#/.NET backend, React/TypeScript/Three.js frontend, GLSL shaders, refactoring, and astrophysics literature synthesis were generated iteratively with AI assistance under human review and live verification.

All astrophysical models are based on published science where applicable, and synthetic/theoretical visualizations are clearly labeled in the UI and on generated Telemetry Plates.

---

## Documentation
* **[SETUP.md](SETUP.md)** — Prerequisites, building from source, OBS Stream View setup, adding custom 3D ship models, and regenerating voice packs.
* **[assets/twitch-panels/twitch-panel-descriptions.md](assets/twitch-panels/twitch-panel-descriptions.md)** — Ready-to-paste Twitch About panel Markdown and banners.
