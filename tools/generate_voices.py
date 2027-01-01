"""
C.E.P.H.E.U.S. Sci-Fi AI Voice Generator (by 404NyanFound)
Generates clean futuristic ship-AI voice callouts into src/cepheus-ui/public/voice/.
Uses edge-tts neural voices when available, falling back to Windows SAPI + sci-fi holographic DSP.
"""
import asyncio
import math
import os
import struct
import subprocess
import sys
import wave

OUT_DIR = os.path.join(os.path.dirname(__file__), "..", "src", "cepheus-ui", "public", "voice")
os.makedirs(OUT_DIR, exist_ok=True)

VOICE_LINES = {
    "standby": "Cepheus cartography terminal online. Systems nominal. Standing by.",
    "jumping": "Frame shift drive engaged. Entering hyperspace.",
    "dropping": "Hyperspace transit complete. Entering star system.",
    "fuel_scooping": "Fuel scooping engaged.",
    "jetcone_boost": "Frame shift drive supercharged. Jump range multiplier active.",
    "honk": "Discovery scan complete.",
    "terraformable": "Terraformable world candidate detected.",
    "earthlike": "Earth-like world detected.",
    "water": "Water world detected.",
    "ammonia": "Ammonia world detected.",
    "blackhole": "Warning. Black hole detected.",
    "neutron": "Caution. Neutron star detected.",
    "whitedwarf": "White dwarf star detected.",
    "phenomenon": "Notable stellar phenomena signal detected.",
    "first_discovery": "Uncharted body. First discovery logged.",
    "dss": "Surface scan complete.",
    "dss_efficiency": "Surface scan complete. Efficiency bonus achieved.",
    "all_identified": "System scan complete. All bodies and signals identified.",
    "edsm_uplink": "Cartography uplink to E D S M complete.",
    "carto_sold": "Universal Cartographics data sold. Ledger cleared.",
    "screenshot": "Exploration photograph archived to Atlas.",
    "approach": "Planetary approach telemetry locked.",
    "touchdown": "Surface touchdown confirmed.",
    "liftoff": "Surface liftoff confirmed. Ascending to orbit.",
    "srv_eva": "Surface vehicle and E V A telemetry active.",
    "docked": "Docking complete. Starport services online.",
    "undocked": "Undocked. Departing starport.",
    "station_detected": "Orbital station or fleet carrier signal detected.",
    "high_g": "Warning. High gravity planetary approach detected.",
    "low_fuel_route": "Caution. Non-scoopable star sequence ahead. Monitor fuel reserves.",
    "heat_warning": "Warning. Ship thermal load critical.",
    "hull_damage": "Warning. Hull integrity damage detected.",
    "proximity": "Deep space proximity alert. Subspace contact detected on E D D N.",
    "twitch_command": "Incoming viewer telemetry command received."
}


def apply_scifi_dsp(wav_path: str) -> None:
    """Applies subtle futuristic starship AI vocal polish (presence + micro holographic echo + crisp chime lead-in)."""
    with wave.open(wav_path, "rb") as wf:
        channels = wf.getnchannels()
        sampwidth = wf.getsampwidth()
        rate = wf.getframerate()
        nframes = wf.getnframes()
        raw = wf.readframes(nframes)

    if sampwidth != 2:
        return

    samples = list(struct.unpack(f"<{nframes * channels}h", raw))
    if channels == 2:
        mono = [(samples[i] + samples[i + 1]) * 0.5 for i in range(0, len(samples), 2)]
    else:
        mono = [float(s) for s in samples]

    # Prepend subtle 110ms futuristic AI synth cue (soft dual harmonic)
    cue_len = int(rate * 0.11)
    cue = []
    for i in range(cue_len):
        t = i / rate
        env = math.sin(math.pi * (i / cue_len)) ** 1.6
        val = (math.sin(2 * math.pi * 784 * t) * 0.5 + math.sin(2 * math.pi * 1174.66 * t) * 0.35) * 4200 * env
        cue.append(val)

    gap = [0.0] * int(rate * 0.04)
    padded = cue + gap + mono + [0.0] * int(rate * 0.14)

    # Subtle holographic double-tap micro-delay (16ms & 34ms) + crisp presence filter
    d1 = int(rate * 0.016)
    d2 = int(rate * 0.034)
    out = [0.0] * len(padded)
    prev = 0.0
    for i, x in enumerate(padded):
        # Gentle high-shelf presence boost
        hp = x - 0.18 * prev
        prev = x
        e1 = padded[i - d1] * 0.14 if i >= d1 else 0.0
        e2 = padded[i - d2] * 0.07 if i >= d2 else 0.0
        v = hp * 0.96 + e1 + e2
        out[i] = max(-32000.0, min(32000.0, v))

    # Normalize gently to -2dB
    peak = max((abs(v) for v in out), default=1.0)
    if peak > 1.0:
        scale = 26000.0 / peak
        out = [v * scale for v in out]

    packed = struct.pack(f"<{len(out)}h", *(int(v) for v in out))
    with wave.open(wav_path, "wb") as wf:
        wf.setnchannels(1)
        wf.setsampwidth(2)
        wf.setframerate(rate)
        wf.writeframes(packed)


async def generate_with_edge_tts() -> bool:
    try:
        import edge_tts  # type: ignore
    except ImportError:
        return False

    voice = "en-GB-SoniaNeural"
    print(f"Generating {len(VOICE_LINES)} neural sci-fi AI voice callouts with {voice}...")
    for key, text in VOICE_LINES.items():
        out_path = os.path.join(OUT_DIR, f"{key}.mp3")
        comm = edge_tts.Communicate(text, voice=voice, rate="+6%", pitch="-2Hz")
        await comm.save(out_path)
    print("Neural voice generation complete (.mp3).")
    return True


def generate_with_sapi(only_missing: bool = False) -> None:
    targets = [
        (k, t) for k, t in VOICE_LINES.items()
        if not only_missing or not os.path.exists(os.path.join(OUT_DIR, f"{k}.wav"))
    ]
    if not targets:
        print("All voice .wav files already exist.")
        return

    print(f"Generating {len(targets)} local sci-fi AI voice callouts via Windows Speech + Sci-Fi DSP...")
    for key, text in targets:
        out_path = os.path.abspath(os.path.join(OUT_DIR, f"{key}.wav"))
        safe_text = text.replace("'", "''")
        ps = (
            "Add-Type -AssemblyName System.Speech; "
            "$s = New-Object System.Speech.Synthesis.SpeechSynthesizer; "
            "$voices = $s.GetInstalledVoices(); "
            "$v = $voices | Where-Object { $_.VoiceInfo.Name -like '*Hazel*' -or $_.VoiceInfo.Name -like '*Zira*' -or $_.VoiceInfo.Name -like '*Susan*' } | Select-Object -First 1; "
            "if (-not $v) { $v = $voices | Where-Object { $_.VoiceInfo.Gender -eq 'Female' } | Select-Object -First 1 }; "
            "if ($v) { $s.SelectVoice($v.VoiceInfo.Name); Write-Output \"VOICE=$($v.VoiceInfo.Name) ($($v.VoiceInfo.Gender))\" } else { throw 'No female SAPI voice installed!' }; "
            "$s.Rate = 1; "
            f"$s.SetOutputToWaveFile('{out_path}'); "
            f"$s.Speak('{safe_text}'); "
            "$s.Dispose();"
        )
        res = subprocess.run(["powershell", "-NoProfile", "-Command", ps], check=True, capture_output=True, text=True)
        voice_info = res.stdout.strip()
        apply_scifi_dsp(out_path)
        print(f"  + {key}.wav ({voice_info})")
    print("Local sci-fi DSP voice generation complete (.wav).")


if __name__ == "__main__":
    only_missing = "--only-missing" in sys.argv
    if "--sapi" in sys.argv:
        generate_with_sapi(only_missing=only_missing)
    else:
        used_neural = asyncio.run(generate_with_edge_tts())
        if not used_neural:
            generate_with_sapi(only_missing=only_missing)
