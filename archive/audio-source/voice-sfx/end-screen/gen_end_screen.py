"""Makes the sounds of the end screens with ElevenLabs: the neutral (Draw) voice lines of the three Heroes and the hangar doors of the transition.

    python3 -I archive/audio-source/voice-sfx/end-screen/gen_end_screen.py [job ...]     # no job names: all of them

Every job is ONE call (a retry would start and charge a second generation). The output is asked for lossless first (`wav_44100`, then `pcm_44100`; both refused for this plan, see FORMATS) and `pcm_24000` is used.
The audio goes to raw/, the request and the answer's headers (history id, cost) to api/<job>.json. Access: in a cloud session the proxy puts the key on
requests to api.elevenlabs.io; elsewhere set ELEVENLABS_API_KEY.
"""
import json, os, struct, sys, urllib.request, urllib.error, wave

HERE = os.path.dirname(os.path.abspath(__file__))
API = "https://api.elevenlabs.io/v1"
VOICES = {"max": "SAxJUlDKRc79XAyeWyMu", "tilly": "hpp4J3VqNfWAUOO0d1Us", "kit": "2gPFXx8pN3Avh27Dw5Ma"}
STABILITY = {"max": 0.3, "tilly": 0.5, "kit": 0.5}
LINES = {
    "max_draw_3": ("max", "[shocked] A tie?! [shouting] Request a rematch!"),
    "tilly_draw_1": ("tilly", "[unsure, sing-song] So... nobody wins? [short pause] [giddy] Next time we'll succeed!"),
    "kit_draw_2": ("kit", "[dryly, calm] Split the invoice."),
}
SFX = {
    "doors_close_A": (1.6, "Two huge iron bulkhead doors slam shut: a fast heavy grinding slide, then a massive metallic BOOM as they meet, deep sub-bass thud, ringing steel clang, rattling chains, vast dark hangar"),
    "doors_close_B": (1.6, "A giant steel blast door slammed shut by hydraulics: a short hiss, then a violent iron CLANG with a heavy sub-bass thud and a long metallic ring-out, echoing inside a huge empty hangar"),
    "doors_close_C": (1.6, "Heavy iron shutters crash together with a thunderous steel impact, then two locking bolts shoot home: clack, clack, and a low metallic rumble. Close-mic, dry, no music, no voices"),
    "doors_open_A": (1.5, "Heavy locking bolts release with a hard clunk, then two massive iron doors grind open on rusty rails with hydraulic hiss and a deep low rumble, echoing hangar, no music, no voices"),
    "doors_open_B": (1.5, "Iron bulkhead doors unlock with a deep clunk and slide apart fast on greased rails, steel scraping, a puff of hydraulic steam, a low rumble fading out, no music, no voices"),
}
TAKES = ("a", "b", "c")
# wav_44100 and pcm_44100 were asked first and refused (403, "only available on the Pro tier and above"; nothing was generated or charged);
# the best lossless format of this account is pcm_24000 (24 kHz, 16 bit, mono, wrapped in a WAV file here).
FORMATS = ("pcm_24000",)


def jobs():
    out = {}
    for name, (hero, text) in LINES.items():
        for take in TAKES:
            body = {"text": text, "model_id": "eleven_v4", "voice_settings": {"stability": STABILITY[hero], "similarity_boost": 0.75}}
            out[f"{name}_{take}"] = (f"{API}/text-to-speech/{VOICES[hero]}", body)
    for name, (seconds, text) in SFX.items():
        out[name] = (f"{API}/sound-generation", {"text": text, "duration_seconds": seconds, "prompt_influence": 0.5, "model_id": "eleven_text_to_sound_v2"})
    return out


def post(url, body, fmt):
    request = urllib.request.Request(f"{url}?output_format={fmt}", data=json.dumps(body).encode(), headers={"Content-Type": "application/json", "xi-api-key": os.environ.get("ELEVENLABS_API_KEY", "")})
    try:
        with urllib.request.urlopen(request, timeout=180) as answer:
            return answer.status, dict(answer.headers), answer.read()
    except urllib.error.HTTPError as error:
        return error.code, dict(error.headers), error.read()


def save(job, fmt, audio, channels=1):
    if fmt.startswith("wav"):
        path = os.path.join(HERE, "raw", f"{job}.wav")
        open(path, "wb").write(audio)
        return path
    rate = int(fmt.split("_")[1])
    path = os.path.join(HERE, "raw", f"{job}.wav")
    with wave.open(path, "wb") as wav:  # raw 16-bit little-endian PCM into a WAV container: the voice is mono, the sound effects come back as stereo (first wrapped as mono by mistake, which doubled their length; found by the duration and put right in the header only)
        wav.setnchannels(channels); wav.setsampwidth(2); wav.setframerate(rate); wav.writeframes(audio)
    return path


def main():
    wanted = sys.argv[1:]
    for job, (url, body) in jobs().items():
        if wanted and job not in wanted:
            continue
        if os.path.exists(os.path.join(HERE, "api", f"{job}.json")):
            print(job, "already made, skipped"); continue
        for fmt in FORMATS:
            status, headers, data = post(url, body, fmt)
            if status == 200:
                path = save(job, fmt, data, 2 if job.startswith('doors_') else 1)
                lower = {k.lower(): v for k, v in headers.items()}
                meta = {"job": job, "url": url, "request": body, "output_format": fmt, "file": os.path.relpath(path, HERE), "bytes": len(data),
                        "history_item_id": lower.get("history-item-id"), "request_id": lower.get("request-id"), "character_cost": lower.get("character-cost")}
                json.dump(meta, open(os.path.join(HERE, "api", f"{job}.json"), "w"), indent=1)
                print(job, "OK", fmt, len(data), "bytes, cost", meta["character_cost"], meta["history_item_id"])
                break
            print(job, fmt, "refused:", status, data[:200])
        else:
            print(job, "NO FORMAT WORKED"); return


main()
