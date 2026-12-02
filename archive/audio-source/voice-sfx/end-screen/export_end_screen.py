"""Cuts and levels the picked takes of raw/ into the game's files (apps/web/public/assets/audio/).

    python3 -I archive/audio-source/voice-sfx/end-screen/export_end_screen.py

Voice: the chain of the other lines (a little EQ and compression, silence cut at head and tail, volume to -16 LUFS, a limiter at 0.89), mono MP3 at 80 kbit/s.
Doors: the stereo take is mixed down as the game plays it (0.7071 x (L + R)), a high-pass, a soft compressor (the slam is 20 dB above the rest of the take), silence cut,
volume to -16 LUFS, a limiter at 0.89, mono MP3 at 96 kbit/s. Every file is 44.1 kHz (the takes are 24 kHz).
Prints length, level and peak of what it wrote; the picks are the owner's (see PROMPTS.md).
"""
import json, os, re, subprocess
HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(HERE, "..", "..", "..", "..", "apps", "web", "public", "assets", "audio")
RAW = os.path.join(HERE, "raw")

VOICE = "highpass=f=80,equalizer=f=200:t=q:w=1:g=2.5,equalizer=f=3500:t=q:w=1.2:g=3,acompressor=threshold=-20dB:ratio=3:attack=5:release=120"
TRIM = "silenceremove=start_periods=1:start_threshold=-46dB:start_silence=0.03:stop_periods=-1:stop_threshold=-50dB:stop_duration=0.15:stop_silence=0.12,areverse,silenceremove=start_periods=1:start_threshold=-46dB:start_silence=0.10,areverse"
DOOR = "pan=mono|c0=0.7071*c0+0.7071*c1,highpass=f=30,acompressor=threshold=-24dB:ratio=3:attack=3:release=150:makeup=1,silenceremove=start_periods=1:start_threshold=-50dB:start_silence=0.01,areverse,silenceremove=start_periods=1:start_threshold=-55dB:start_silence=0.01,areverse"

JOBS = [  # (take, file in the game, chain, target LUFS, bitrate)
    ("max_draw_3_a", "max/voice/draw-1.mp3", VOICE + "," + TRIM, -16, "80k"),
    ("tilly_draw_1_b", "tilly/voice/draw-1.mp3", VOICE + "," + TRIM, -16, "80k"),
    ("kit_draw_2_a", "kit/voice/draw-1.mp3", VOICE + "," + TRIM, -16, "80k"),
    ("doors_close_A", "map/ui/doors-close.mp3", DOOR, -16, "96k"),
    ("doors_open_A", "map/ui/doors-open.mp3", DOOR, -16, "96k"),
]


def run(*args):
    return subprocess.run(args, check=True, capture_output=True, text=True)


def lufs(path):
    log = run("ffmpeg", "-hide_banner", "-i", path, "-af", "ebur128=peak=true", "-f", "null", "-").stderr
    return float(re.findall(r"I:\s+(-?[\d.]+) LUFS", log)[-1])


def main():
    tmp = os.path.join(HERE, ".tmp.wav")
    for take, target, chain, level, bitrate in JOBS:
        run("ffmpeg", "-v", "error", "-y", "-i", os.path.join(RAW, take + ".wav"), "-af", chain, tmp)
        gain = round(level - lufs(tmp), 2)
        out = os.path.join(OUT, target)
        os.makedirs(os.path.dirname(out), exist_ok=True)
        run("ffmpeg", "-v", "error", "-y", "-i", tmp, "-af", f"volume={gain}dB,alimiter=limit=0.89:level=false", "-ar", "44100", "-ac", "1", "-codec:a", "libmp3lame", "-b:a", bitrate, out)
        duration = float(run("ffprobe", "-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", out).stdout)
        peak = re.findall(r"Peak:\s+(-?[\d.]+) dBFS", run("ffmpeg", "-hide_banner", "-i", out, "-af", "ebur128=peak=true", "-f", "null", "-").stderr)[-1]
        print(f"{target:28s} from {take:16s} gain {gain:+6.2f} dB  {duration * 1000:6.0f} ms  {lufs(out):6.1f} LUFS  peak {peak} dBFS")
    os.remove(tmp)


main()
