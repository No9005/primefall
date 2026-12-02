# Prompts: the sounds of the end screens (Victory, Defeat, Draw)

Every ElevenLabs request made for the neutral (Draw) voice lines of the three Heroes and for the hangar doors of the transition, with the exact text, the ids and the cost. Made by `gen_end_screen.py` (one call per take, no retry). The audio is in `raw/` (WAV, lossless), the request and the answer's headers of each take in `api/<take>.json`, the measurements in `api/measurements.json`.

## Format
- **Lossless as far as the plan allows.** `wav_44100` and then `pcm_44100` were asked first for the first take and **refused** (403, "only available on the Pro tier and above"; nothing was generated or charged). The best lossless format of this account is **`pcm_24000`** (24 kHz, 16 bit), written into WAV files. The voice is mono; the **sound effects come back as stereo** (they were first wrapped as mono by mistake, which doubled their length; the header was put right, the audio is untouched).
- Speech: model `eleven_v4`, `POST /v1/text-to-speech/<voice id>`, `similarity_boost` 0.75, the Hero's fixed voice and stability (`CHARACTERS.md` of the folder above). Three takes per line (a, b, c).
- Sound effects: model `eleven_text_to_sound_v2`, `POST /v1/sound-generation`, `prompt_influence` 0.5, one take per prompt.
- Verdicts: the owner picked Max take a, Tilly take b and Kit take a, and found "the door" good as heard in the test page, whose default pair is closing A and opening A. Those are the ones cut and put into the game; the others stay here unused.

## Voice lines (Draw)
The owner chose the lines (and changed three of them) from the proposals of the session: Max's third line with "A tie?!" as a shocked question, Tilly's first with a new second sentence, Kit's second.


### `max_draw_3`: Max Overload (Morgan, `SAxJUlDKRc79XAyeWyMu`), stability 0.3

Text sent: `[shocked] A tie?! [shouting] Request a rematch!`

| Take | History id | Cost | Length | Level (LUFS) | Verdict |
|---|---|---|---|---|---|
| a | `ceBtMVoNOYYuQd7FJ3VB` | 21 | 2.8 s | -15.5 | **used** (the owner's pick) |
| b | `3XmC2haYDxZU4KbRDfLt` | 21 | 2.88 s | -15.0 | not used |
| c | `rf2ZOYrPm4ijaos69tkw` | 21 | 2.96 s | -15.7 | not used |

### `tilly_draw_1`: Tilly Turnover (Bella, `hpp4J3VqNfWAUOO0d1Us`), stability 0.5

Text sent: `[unsure, sing-song] So... nobody wins? [short pause] [giddy] Next time we'll succeed!`

| Take | History id | Cost | Length | Level (LUFS) | Verdict |
|---|---|---|---|---|---|
| a | `PYGyHh0OQAi8FaUF299B` | 37 | 5.76 s | -22.4 | not used |
| b | `kMvJMjWpDaEDs0XWgojr` | 37 | 4.96 s | -20.6 | **used** (the owner's pick) |
| c | `b9E6g293MdCUuAB8fG3e` | 37 | 5.12 s | -21.6 | not used |

### `kit_draw_2`: Kit Crosshair (Oxley, `2gPFXx8pN3Avh27Dw5Ma`), stability 0.5

Text sent: `[dryly, calm] Split the invoice.`

| Take | History id | Cost | Length | Level (LUFS) | Verdict |
|---|---|---|---|---|---|
| a | `RdLyxaUq0fdh1qIuwM1c` | 14 | 1.68 s | -24.3 | **used** (the owner's pick) |
| b | `DLBRc3MojymentyVRFDA` | 14 | 1.84 s | -25.1 | not used |
| c | `hjpfp2ev4CARgaJbkYx0` | 14 | 1.68 s | -24.3 | not used |

Tilly's line is long (about 5 s, the `[short pause]` is part of it); the usual limit for a line is about 3.5 s. Max's is 2.8 to 3.0 s, Kit's 1.7 to 1.8 s.

## Hangar doors (sound effects)
The doors run 1.67 s (20 pictures at 12 a second): closing 0.5 s, the impact at 0.42 s, held until 0.92 s, opening 0.75 s (`apps/web/src/end-doors.ts`).

| Take | Text sent | Length | Level (LUFS, stereo) | Peak of the mono downmix | Loudest 20 ms at | Cost | Verdict |
|---|---|---|---|---|---|---|---|
| doors_close_A | Two huge iron bulkhead doors slam shut: a fast heavy grinding slide, then a massive metallic BOOM as they meet, deep sub-bass thud, ringing steel clang, rattling chains, vast dark hangar | 1.6 s | -24.9 | -3.1 dBFS | 0.04 s | 18 | **used**: the takes of the owner's listening test (closing A, opening A, the default of the test page) |
| doors_close_B | A giant steel blast door slammed shut by hydraulics: a short hiss, then a violent iron CLANG with a heavy sub-bass thud and a long metallic ring-out, echoing inside a huge empty hangar | 1.6 s | -15.6 | 3.0 dBFS | 0.04 s | 18 | not used |
| doors_close_C | Heavy iron shutters crash together with a thunderous steel impact, then two locking bolts shoot home: clack, clack, and a low metallic rumble. Close-mic, dry, no music, no voices | 1.6 s | -13.5 | 3.0 dBFS | 0.3 s | 18 | not used |
| doors_open_A | Heavy locking bolts release with a hard clunk, then two massive iron doors grind open on rusty rails with hydraulic hiss and a deep low rumble, echoing hangar, no music, no voices | 1.48 s | -18.7 | -1.6 dBFS | 0.22 s | 17 | **used**: the takes of the owner's listening test (closing A, opening A, the default of the test page) |
| doors_open_B | Iron bulkhead doors unlock with a deep clunk and slide apart fast on greased rails, steel scraping, a puff of hydraulic steam, a low rumble fading out, no music, no voices | 1.48 s | -24.8 | -7.6 dBFS | 0.47 s | 17 | not used |

The sound-effect answers carry no `history-item-id` header here; the cost is from `character-cost`. Take B and take C of the closing doors reach full scale (the downmix peaks above 0 dBFS): they are clipped or must be lowered before use.

## In the game (2026-12-02)
`export_end_screen.py` cut the picks and wrote `max|tilly|kit/voice/draw-1.mp3` (80 kbit/s, about -16 LUFS, the voice chain of the other lines) and `map/ui/doors-close.mp3`, `doors-open.mp3` (96 kbit/s, mono downmix, a soft compressor, about -16 LUFS), all in `apps/web/public/assets/audio/`. A cue `matchEnd` with `won: "draw"` plays the Hero's line (the Player Hero only); the doors sound through `ui.doorsClose` (started 375 ms into the transition so that the slam, in the first 50 ms of the file, lands at 417 ms where the doors meet) and `ui.doorsOpen` (when they begin to open). A draw has no music.
