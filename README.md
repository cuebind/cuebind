# Cuebind (working name)

A free, fully offline Windows app that puts a friendly interface on FFmpeg:

- **Subtitles**: bulk-merge subtitle files into videos. Matches by file name or season/episode. Adds them as selectable tracks with no re-encoding, or burns them into the picture.
- **Convert & Compress**: shrink videos with H.265/HEVC by quality (CRF), by target bitrate or by **target file size**, or **convert to another format** (MP4, MKV, WebM, MOV, AVI, WMV, FLV, MPEG, TS, OGV, 3GP). Cuebind picks the safest route for every file: it copies the streams the new format can hold (fast, no quality loss) and re-encodes only what it must, with smart skipping of files that need no work.
- **Edit**: **Tracks** removes the audio and subtitle languages you do not need from many videos at once (nothing is re-encoded), and **Trim** cuts the same amount from the start and end of many videos.
- **Queue**: every job from every page runs one after another, with progress, cancel and the exact FFmpeg command.

Nothing is uploaded; everything runs on your PC. Your original files are never modified or overwritten, unless you turn on **Move originals to the Recycle Bin** (see below).

Version 0.5.0. See `KNOWN_ISSUES.md` and `docs/INSTALLER_TEST.md`.

## Setup
Requires Node.js 20+ on Windows 10/11.
```
npm install
npm run fetch-ffmpeg   # downloads ffmpeg.exe + ffprobe.exe into resources/bin (also runs automatically before dev and dist)
npm run dev
```

## Scripts
| Script | What it does |
| --- | --- |
| `npm run dev` | Starts the app with hot reload |
| `npm test` | Unit tests (matcher, name templates, subtitle encoding and timing, track and trim planning, command builders, progress parser, settings, summaries) plus tests that run real FFmpeg (queue, merge, tracks, trim, preview). Those are skipped if FFmpeg is not found |
| `npm run typecheck` | TypeScript strict-mode check of main, preload, shared and renderer |
| `npm run build` | Typecheck, then build into `out/` |
| `npm run dist` | Build and package the installer into `release/Cuebind-Setup-<version>.exe`, then check the result (see below) |
| `npm run check-ffmpeg` | Checks the bundled FFmpeg: runs, is a GPL build, and has everything the core formats (MP4, MKV, WebM, MOV, AVI) and the core input types need. The other formats are only reported |
| `node scripts/list-formats.mjs` | Prints which output formats and input types the current build supports (set `FFMPEG_PATH` to check another build) |
| `npm run verify-dist` | Checks `release/` after a build (also runs automatically after `npm run dist`) |
| `npm run samples` | Writes 10 tiny sample videos plus subtitles into `samples/` for manual testing |

Tests that need FFmpeg look in `resources/bin`. To use another build, set `FFMPEG_PATH` and `FFPROBE_PATH` to the full paths of the executables. The format conversion matrix (`convert.matrix.e2e.test.ts`) runs a representative subset by default to stay fast; set `CUEBIND_E2E_FULL=1` to run every source against every target.

## Using it
1. **Subtitles** (opens first). Drop videos and subtitle files (or whole folders). Check the matches, fix any highlighted row, choose how to add them, choose MKV or MP4 and an output folder, then press Start.
   - **Selectable track** (default): subtitles become tracks you can switch on and off. Fast, and the video is not re-encoded.
   - **Burned into picture**: the subtitles are drawn onto the video so they show in every player (TVs, phones, social media). The video is re-encoded to H.264, so it is slow, and only the default subtitle per video is used. Styled ASS subtitles keep their look, even in MP4. Output files end in `_burned`.
2. **Convert & Compress**. Drop videos, pick a goal ("Smaller file (H.265)", "Same quality"), choose **Convert to** a format, choose an output folder, press Start. Each file shows its plan in plain words before you start: **Fast: no re-encoding** when the new format can hold everything as it is, or **Slower: re-encodes the video to H.264 and the audio to AAC** when something has to change, plus any warnings (a dropped subtitle track, 10-bit colours, a frame rate that was adjusted). Above Start a summary reads like "6 files: 4 fast, 2 re-encoded". A format this installation cannot make is shown greyed out with the reason, never silently removed. Smaller file (H.265) is offered for MP4, MKV, MOV and TS only. Under **Advanced** you can choose constant quality (CRF), a **target bitrate** (with a size estimate) or a **target file size** (each file gets the bitrate that fits its length; files already under the target are skipped), the audio bitrate, encoding speed and audio handling. Target bitrate and Target file size are single-pass, so the file size is predictable but not exact.
   **Presets** (top of the Convert panel): choose your settings, press **Save current settings…**, type a name and press Enter (Esc cancels). A preset remembers Goal, format, quality mode and value, audio, subtitles, encoding speed and resolution, and one click on its chip sets all of them. It never remembers the output folder or the files, so applying one can only change how files are made. Saving under a name that exists asks before replacing it. The chip of the last preset you applied is highlighted and shows "(changed)" once you alter anything. If the preset's format is not available here (or the goal cannot use it), the closest allowed one is used and a line says so. Each chip has Rename and Delete (Delete asks first); the same list is under **Settings > Saved presets**. There are no built-in presets, and you can keep up to 30.
   **Move originals to the Recycle Bin** (just above Start, off by default): when ticked, each original goes to the Recycle Bin right after its new file succeeds, and a confirmation appears when you press Start. The setting is never saved and is not part of a preset, so it is off every time Cuebind starts. An original is only moved when the job finished, the new file exists and has the picture and length it should, and the new file is a different file from the original. With the **Smaller file** goal it is also kept when the new file is not smaller. Originals on a network location are always left alone, and if Windows refuses (the file is open in another program, no permission) the original stays where it is and the job card says so. The job itself is never marked as failed because of this, and nothing is ever deleted permanently: you can restore a file from the Recycle Bin.
3. **Edit**. Three tools on one page, switched at the top.
   - **Tracks**: drop videos and Cuebind lists every audio and subtitle language it finds with the number of files that have it (for example "English audio - 12 files"). Tick the ones to keep, optionally choose which language plays by default, and press Start. The video, chapters and fonts are always kept, nothing is re-encoded, and a video never ends up without sound: if none of the languages you keep are in a file, its original main audio stays and a warning is shown. Files that need no change are skipped. Output keeps the original container; MP4 can only hold text subtitles, so others are dropped with a warning.
   - **Trim**: enter how much to cut from the start and the end (`mm:ss` or `h:mm:ss`). Each file shows its new length. **Fast** copies the streams without re-encoding but can only start at a keyframe, so the result can start a few seconds early. **Exact** re-encodes the video (H.264 CRF 18, HEVC CRF 20, anything else H.264 CRF 18) for a frame-accurate cut and copies the audio. Files too short for the cut are skipped with a message.
   - **Audio**: save the sound of many videos as separate audio files: **MP3**, **AAC** (`.m4a`), **FLAC** or **Opus** (`.opus`). One audio track is saved per video, and the videos are not changed. Each file shows what will happen (for example "Copies the audio, no quality loss" or "Converts to MP3 at 192 kbps"), its length and any warning. By default the track the video plays first is used; when the files have more than one language you can choose **Which track** instead (for example "English audio - 12 files"), and a video without that language uses its default track and says so. Audio that is already in the chosen format is copied as it is (fast, no quality loss); tick **Re-encode anyway** to convert it again, for example for a different bit rate. MP3 holds at most stereo, so surround audio is mixed down with a warning. Title and artist tags are kept; chapters and pictures are not. A format this installation cannot make is shown greyed out with the reason. Files without audio are skipped ("No audio in this file"). Files are named `<name>_audio` by default.
4. **Test encode (Preview)**. On Convert & Compress each file has a **Preview** button. It encodes a 15 second sample (from 40% into the file) with exactly your current settings, without using the queue, and shows the original and compressed picture from the same moment (side by side, or **Flip** to compare in the same spot), plus an estimated final size, percent saved and total encoding time. The numbers are labelled "about" because real results vary by scene. **Cancel** stops it and deletes its temporary files. It is off for files your settings would only copy.
   Above Start, **Estimate savings** works out the total for the whole list (for example "About 41.2 GB → 18.0 GB, saving about 23.2 GB (56%)"). With Target bitrate or Target file size it is instant. With Quality (CRF) it encodes a 15 second sample of one typical file, only when you press the button, and applies what it learns to the rest. If you change a file or a setting afterwards the old result is greyed and marked out of date until you re-run it. Files that are only copied or skipped count as unchanged.
5. **Queue**. Watch progress, cancel jobs, open the finished file's folder, or use **Show command** and **Details** to see exactly what FFmpeg ran and said.

### Fixing subtitles (Subtitles page)
Click **Fix…** under a subtitle to open an inline panel.
- **Text encoding**: Cuebind detects old regional encodings (Windows-1250 to 1256, Shift-JIS, GBK, Big5, EUC-KR, UTF-16) and uses a converted UTF-8 copy so accents and non-Latin text show correctly, both for selectable tracks and burned-in subtitles. Rows that are converted show **Converted to UTF-8**. If the guess looks wrong in the preview, choose another encoding. Detection is a best guess, so short lines can be ambiguous; the language in the file name is used as a hint.
- **Timing**: shift all times by an offset (steps of 0.1 s, plus -1 s / +1 s buttons) and/or stretch them with a speed factor (presets for 25 / 23.976 / 24 / 30 / 29.97 fps mismatches, or a custom factor). Works for SRT, VTT and ASS/SSA. Times that would be negative become 0, and lines that end before 0 are removed. Tick **Apply timing to all subtitles in this batch** to use the same change everywhere.
- A live preview shows the first 5 lines before and after. Your original subtitle files are never changed; the converted copy is temporary and is deleted when the job ends.

## File names
Output files go to a separate folder you choose. By default they are named `<name>_subbed`, `<name>_burned`, `<name>_h265` / `_converted`, `<name>_tracks`, `<name>_trimmed` and `<name>_audio`. In **Settings > File names** each operation has its own pattern. Click an item to insert it: `{name}` `{resolution}` `{vcodec}` `{format}` `{episode}` `{lang}` `{mode}` `{preset}` `{crf}` `{bitrate}` `{date}`. `{format}` is the new file's type (`mp4`, `avi`, `mpeg`, ...). **Change format** is its own pattern (default `{name}_converted`, the same name as before): it is used by the Same quality goal when the new file type differs from the original, for example MKV to AVI. Every other goal uses the Convert & Compress pattern. Settings files from 0.3.0 keep working; the new pattern simply starts at its default. Items with no value disappear together with their empty brackets and separators (`{name} [{resolution}]` gives `name`, not `name []`). Characters Windows does not allow are removed, long names are shortened, and a name that already exists gets `(2)` instead of being overwritten.

## Settings
Open **Settings** in the sidebar.

| Setting | Meaning |
| --- | --- |
| Appearance | Follow Windows (default), or fixed light or dark |
| Output folder | Used on every page. Choosing a folder on a page also saves it here |
| Show technical details | Off by default. Adds the exact command, the full log for each job, and component information. Turn it on when you need to report a problem |
| Show video previews | Small picture next to each video in the file lists (turn off if adding hundreds of files feels slow) |
| Notify me when the queue finishes | Windows notification once all jobs are done. Not shown if everything was cancelled |
| Open the output folder when done | Opens Explorer when the queue finishes |
| Saved presets | Rename or delete the presets you saved on Convert & Compress (up to 30). Stored in `settings.json`; an older file without them simply has none |
| File names | A name pattern per operation, including Extract audio (see **File names** above). Settings files from 0.4.0 keep working; the new pattern starts at its default |
| Jobs at the same time | Fixed at 1 in this version |

Settings are stored in `%APPDATA%\Cuebind\settings.json`. Deleting that file resets everything to defaults.

## Look and feel
Cuebind is deliberately plain: square corners, flat surfaces, compact spacing, system font, and a single red accent. The styling lives in `src/renderer/src/styles.css`; colours are variables at the top, and every text/background pair was checked for at least 4.5:1 contrast in light and dark mode.

The installed app has no menu bar and no developer tools. The screens do not mention the processing engine by name. The licence notices, which do name it, are one click away at **Settings > About > Licenses**; keep that, because the GPL requires users to be able to reach them.

## What happens when things go wrong
- Failed jobs show a plain-language reason (disk full, no permission, damaged file, ...). With **Show technical details** on in Settings, each job also has **Show command** and **Details** (the full log, with **Copy details** for bug reports).
- Cancelling a job, or a job failing, deletes its partial output file. Cuebind only ever deletes a file it created itself (partial output and temp files). The one deliberate exception is **Move originals to the Recycle Bin**: it is your explicit choice for that run, it moves files to the Recycle Bin rather than deleting them, so they can be restored, and it never touches anything but the input files of a job that finished.
- Closing the window while jobs run asks for confirmation, then cancels them and removes partial files before exiting.
- If a required program file is missing (for example, removed by security software), a banner says to reinstall Cuebind.

## Project layout
```
src/main      Electron main process: ffprobe, ffmpeg runner, job queue, settings, command builders
src/preload   Minimal typed contextBridge API (contextIsolation on, nodeIntegration off)
src/renderer  React UI: pages, shared components
src/shared    Types and pure logic used by both sides (matcher, formats table, conversion planner, compat rules, summaries)
scripts       fetch-ffmpeg.mjs, check-ffmpeg.mjs, list-formats.mjs, make-samples.mjs
resources/bin ffmpeg.exe / ffprobe.exe (downloaded, not committed)
```
FFmpeg is always started with an argument array, never a shell command string, so paths with spaces, unicode and special characters are safe.

## Building the installer
```
npm install
npm run dist
```
This downloads FFmpeg if needed (and verifies it), type-checks, builds, and writes **`release/Cuebind-Setup-<version>.exe`** (NSIS, x64, per-user install, Start Menu shortcut, optional Desktop shortcut, uninstaller). A final automatic step checks that ffmpeg, ffprobe and the license files are inside the package.

- The first build needs internet: electron-builder downloads Electron and its NSIS tooling.
- If the build stops with "Cannot create symbolic link ... A required privilege is not held", turn on **Windows Developer Mode** (Settings > System > For developers) or run the terminal once as administrator. This is a known electron-builder quirk on Windows, not a Cuebind bug.
- For a release, pin the FFmpeg build so everyone ships the same one: set `FFMPEG_URL` (a versioned gyan.dev or BtbN zip) and `FFMPEG_SHA256` before `npm run dist`.
- The app icon is a placeholder: replace `build/icon.ico` (must contain a 256x256 image) and `build/icon.png`.
- Run `npm install` once and commit the generated `package-lock.json` so everyone gets identical dependency versions.

Before sharing the installer, test it on a clean Windows machine using `docs/INSTALLER_TEST.md`.

## Note on SmartScreen
The installer is unsigned, so Windows SmartScreen may warn "Windows protected your PC". Click **More info**, then **Run anyway**.

## License
GPL-3.0-only (see `LICENSE`). Bundled FFmpeg and x265 licenses are listed in `THIRD_PARTY_NOTICES.txt`.
