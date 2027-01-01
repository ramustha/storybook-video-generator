# Production reference: approved natural-narration profile

This is a reproducible creative and technical target, not a bundle of private pilot material.

## Visual direction and shot design

- Original layered cut-paper vector picture book: paper grain, warm muted palette, rounded shapes, gentle lighting, clear composition. Editable SVG/source and text-free 16:9 PNG at least 1600×900, preferably 1920×1080. No watermarks, baked text or borrowed illustration.
- Character bible: species/shape, relative scale, silhouette, eyes, accessory, fixed palette, pose/expression range. World bible: location, time, palette, lighting, recurring objects. Keep consistent character designs within a series; change settings/action according to each story.
- Make each plate a genuine visual beat: establishing world, trigger, response, companion notices, cooperative action, obstacle resolves, reunion, comforting ending are examples, not a rigid plot template. Vary shot size (wide/medium/close/overhead), staging, poses and props with narration. Keep focal faces and important props out of the lower 20–25% caption zone; allow gentle camera movement and top title space.
- Review an eight-panel contact sheet in scene order. Check narrative fit, character continuity, caption-safe composition, missing or cropped subjects, accidental duplicates and visual artifacts. Revise mismatched panels. Repeated character models are fine; repeated compositions with captions changed are not. Prioritize quality over quantity.

## Narration and alignment

Approved reference TTS: **Talia – Warm Soft Guide** (ElevenLabs stock voice ID OZ0L6eISlOejga3XjDFt), eleven_flash_v2_5, language_code en. Provider speed 0.84, stability 0.65, similarity boost 0.75. Confirm current availability, non-beta commercial licensing and plan eligibility. Model and pricing can change; never silently substitute a provider or voice.

- Dedicated restricted short-lived key: TTS and minimum read scopes needed for preflight. Enter via hidden interactive prompt, not chat, command-line argument or committed configuration. Never use another project's key.
- Verify current included balance, paid plan, voice/model rate and disabled automatic overage/top-up. Estimate approved maximum at current verified rate, historically up to 0.5 credits/character for Flash API depending on plan and voice. Count exact submitted characters including separators, round per request, reserve a buffer and enforce owner-approved provider-side key cap. A single pilot's observed cost is not a guarantee. Record an attempt marker before paid POST; check History if ambiguous, no automatic retry.
- Submit the exact 8 approved paragraphs joined by two newlines in one call to [create speech with timing](https://elevenlabs.io/docs/api-reference/text-to-speech/convert-with-timestamps/). Preserve raw audio, original text, hash, alignment and request/history ID if supplied. Check text equality, finite monotonic character timings and actual audio duration. Do not invent a generation ID.
- If timing response is absent, align the known exact transcript locally (tested: PocketSphinx 5.0.4 US English; add pronunciation dictionary entries for unusual names). Mark locally estimated times as such. Complete forced alignment is not proof of pronunciation or natural delivery; listen to the actual recording.
- Reference delivery was approximately 131 words/minute; target ~115–140 wpm while respecting natural pauses. The approved pilot used a second pitch-preserving FFmpeg atempo=0.84 after provider generation; apply only if raw delivery is too brisk, not automatically to a slower voice. Scale real provider timings by the actual tempo ratio; validate against decoded speech and final duration.
- Two-pass FFmpeg loudness normalization to -17 LUFS integrated, -2 dBTP true peak, LRA target 7, 48 kHz mono master. Measure after tempo, use actual measured values in second pass, never copy measurements from another episode. No music/SFX by default. Reject clipping, garbling, omissions and abrupt gains.
- Captions preserve exact original words, punctuation and capitalization, grouped by sentence/natural phrase, roughly 2–15 words and at most two readable lines. Use actual word/character timings rather than proportional guesses.

Official references: [model list](https://elevenlabs.io/docs/api-reference/models/list), [subscription](https://elevenlabs.io/docs/api-reference/user/subscription/get), [pricing](https://elevenlabs.io/pricing), [commercial-use terms](https://elevenlabs.io/docs/help-center/legal/can-i-publish-the-content-i-generate-on-the-platform).

## Offline render contract

Tested toolchain: Python, Pillow, FFmpeg/ffprobe with libx264/libass/AAC/libmp3lame, DejaVu Sans; PocketSphinx optional for local forced alignment. Equivalent tools are fine if the result meets the same visual/audio targets.

1. Read verified manifest with 8 scene plates, original speech and actual character/word timestamps. Validate input checksums, file types and rights; never generate missing audio or placeholder art in a renderer.
2. Use the continuous normalized soundtrack. Cut scenes at midpoints between adjacent last/first spoken tokens, snapped to 24 fps. Start visual at frame 0; end on the audio duration rounded up to next frame. Keep pauses, do not splice independent TTS clips.
3. Gentle centered Ken Burns motion, reference ~1.7% gradual zoom; no shake. 1920×1080 at 24 fps, H.264 libx264 CRF 21, veryfast preset, yuv420p. Preserve aspect ratio and composition. Render captions after camera motion so text stays stationary.
4. Caption baseline (ASS/libass): DejaVu Sans bold 48 px, off-white on dark high-contrast panel, bottom-center ~68 px margin, 120 px left/right, wrap about 47 characters/line; visually test every cue. Separate opening title top-safe ~54px for ~2.6s. No persistent visual clutter. Exact text/timing in standalone SRT.
5. Concatenate matching encoded scene clips if needed; mux the single normalized 48 kHz narration as AAC 160 kbps mono and faststart MP4. Only pad a tiny frame-rounding difference. Decode entire exported movie; verify dimensions, fps, streams, durations, sync and peak.
6. Vertical 1080×1920 must preserve all important visuals (ambient canvas or authored layout, no blind crop), leave right rail and lower ~400 px clear. Teaser audio must match its actual script; different rewrite requires separately approved narration, otherwise mark missing.

Quality is judged from the finished decoded movie and actual story, not merely file presence or template coordinates.
