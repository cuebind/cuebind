# Known issues and limitations (0.5.0)

## Installer and distribution
- **Not code-signed.** Windows SmartScreen shows "Windows protected your PC" until the installer is signed or builds reputation. Click **More info > Run anyway**. Signing needs a code-signing certificate and is outside the MVP.
- **Large download.** The installer contains Electron plus two static FFmpeg executables, so expect well over 100 MB.
- **Windows 10 and 11, 64-bit only.** Electron 33 does not run on Windows 7/8.
- **No auto-update.** Install a newer `Cuebind-Setup-x.y.z.exe` over the old one; settings are kept.
- **Uninstalling keeps `%APPDATA%\Cuebind\settings.json`** on purpose. Delete it by hand for a full reset.
- **The icon is a placeholder.**
- **Red accent and red errors.** The theme colour and the "failed" colour are both red. Failed jobs and unmatched rows are also marked with text and a thick left edge, so they do not rely on colour alone.
- **No menu bar and no developer tools in the installed app.** Standard shortcuts such as copy and paste still work in text boxes. To troubleshoot, turn on **Show technical details** in Settings.
- **The engine is not named on screen, but it is not hidden from the system.** The installed folder contains the program files, and the licence notices (Settings > About > Licenses) name them. That is required by their licences.

## Building from source
- **First `npm run dist` needs internet** (Electron, NSIS tooling, FFmpeg).
- **"Cannot create symbolic link" during the build** is a Windows privilege issue in electron-builder. Enable Developer Mode or run the terminal once as administrator.
- **FFmpeg is not pinned by default.** `fetch-ffmpeg` downloads the current gyan.dev "release essentials" build, so two builds made months apart can contain different FFmpeg versions. Set `FFMPEG_URL` and `FFMPEG_SHA256` for reproducible releases. The shipped version is recorded in `resources/bin/FFMPEG_VERSION.txt`.
- **No `package-lock.json` is committed yet.** Run `npm install` once and commit the lock file.

## Features
- **One job at a time.** The concurrency setting is fixed at 1.
- **MP4 output loses ASS/SSA styling** (fonts, colours, positioning), because MP4 only holds plain text subtitles. Cuebind warns about it; use MKV to keep it. Bitmap subtitles (PGS/VobSub) cannot go into MP4 and are dropped with a warning.
- **Burned-in subtitles re-encode the video** (H.264, CRF 20), so they are slow and the output can be bigger than a small H.265 original. Only the default subtitle per video is drawn. Existing subtitle tracks in the video are kept.
- **ASS fonts:** styled subtitles use fonts installed on your PC. The first burn-in after installing may pause for a while while Windows fonts are indexed, and a missing font is replaced by a similar one.
- **Target bitrate is a single-pass average.** File sizes land near the estimate but not exactly, and very low bitrates for high resolutions look poor. Bitrate mode is ignored for files that are only copied.
- **Video previews** are one frame taken about 10% into the file, so they can be unrepresentative. Files FFmpeg cannot decode show a film icon instead.
- **Subtitle encoding detection is a best guess.** Cuebind converts subtitles in common regional encodings to UTF-8 automatically. Long files are detected reliably; very short files can be ambiguous (for example Turkish or Czech lines that are also valid Western European text, or short Hebrew lines). The language in the file name is used as a hint. When the preview in **Fix…** looks wrong, pick another encoding by hand. Rows with a "not sure" note deserve a look.
- **Subtitle timing** works for SRT, VTT and ASS/SSA only. For ASS only the Dialogue start and end times change. Other formats are left as they are.
- **Trim (Fast) is only as exact as the video's keyframes.** Copying without re-encoding can only start at a keyframe, so the new file usually starts earlier than asked, by up to one keyframe interval (often 1 to 10 seconds, and a little more in videos with B-frames), and is longer by about the same amount. Use **Exact** for a frame-accurate cut; it re-encodes the video.
- **Trim (Exact) re-encodes the video** at high quality (H.264 CRF 18 or HEVC CRF 20), so it is slow and the file can be larger or smaller than the original. A WebM file that must be re-encoded is saved as MKV.
- **Track tool container rules.** Files keep their container. AVI and TS files are saved as MKV. MP4 and WebM cannot hold every kind of subtitle, so those are dropped with a warning (styled ASS loses its formatting in MP4).
- **Test-encode preview numbers are estimates.** The final size is the 15 second sample's size scaled to the whole video, and the total time comes from the speed measured on the sample. Real results vary by scene (busy or fast-moving parts compress less than calm ones), by the quality mode (bitrate mode is steadier than CRF), and by what else the PC is doing while the preview runs. Treat them as a rough guide, not a promise.
- **Language detection is by file name only** (`.en`, `.eng`, `.english`, ...). A subtitle with no recognisable suffix is tagged "und" (unknown); you can edit it in the table.
- **Fuzzy matches are guesses.** They are flagged "low confidence" and should be checked.
- **Closing the window cancels running jobs** (after a confirmation). There is no tray or background mode.
- **Very long paths** (over about 260 characters) may fail on some Windows setups. Use a shorter output folder path if a job reports the file could not be found or written.

## Converting to other formats (0.4.0)
"Any video to any format" means the formats listed in Convert to, as far as the bundled build can encode. Out of scope: copy-protected (DRM) files, DVD/Blu-ray authoring, image sequences, animated GIF, hardware encoders, and resizing or filters beyond what a format needs.
- **Picture-based subtitles (PGS, VobSub, DVB) cannot be converted.** Only MKV keeps them. In every other format they are left out and the file's line says so ("Choose MKV to keep them"). MP4, MOV and WebM convert text subtitles (to MP4 text or WebVTT); AVI, WMV, FLV, MPEG, TS, OGV and 3GP hold no subtitles at all, and the number of dropped tracks is named in the warning.
- **Styled subtitles (ASS/SSA) lose colours, fonts and positions** in MP4, MOV and WebM.
- **HDR and 10-bit video are converted to standard 8-bit colours** whenever the video is re-encoded with anything other than H.265 (for example Same quality into AVI, WMV or WebM, or a format change that needs H.264). The file's line warns about it, and HDR can look flat or washed out afterwards. Cuebind does not do HDR-to-SDR tone mapping. Video that is only copied, or compressed to H.265, keeps its colours.
- **MPEG (.mpg) only allows standard frame rates** (24, 25, 30, 50, 60 and the 23.976/29.97/59.94 variants). Other and variable rates are changed to the nearest legal one, with a warning. MPEG audio is stereo only; surround is mixed down with a warning.
- **Formats with one audio track** (WMV, FLV, MPEG, OGV, 3GP) keep only the default audio track and warn about the rest. MKV, MP4, MOV, WebM, AVI and TS keep every track.
- **Audio channels:** MP3, MP2 and WMA hold at most stereo, so surround audio is mixed down with a warning when it has to be re-encoded for them. Where the audio is copied, nothing changes.
- **Some codecs can only be copied, never created:** H.263 (3GP), VC-1 and WMV3 video and the WMA Pro/WMA v1 audio found in real WMV files. A file that already holds them keeps them when the target allows; anything else is converted to the format's normal codecs.
- **Resolution limits the shorter side.** Choosing 1080p, 720p or 480p means the shorter side of the picture is at most that many pixels, so an upright phone video of 1080x1920 counts as 1080p and is not shrunk to 608 wide. Cuebind never enlarges a video. A video that is shrunk is always re-encoded, even under Same quality, and then uses the format's normal video codec (for example H.264 for MP4), so the HDR and 10-bit rules above apply unchanged. A file name using `{resolution}` shows the new height, so an upright 1080x1920 video shrunk to 720p is named `1280p`. If a file's picture size cannot be read, the limit is not applied to it.
- **Legacy formats look worse per megabyte.** AVI (MPEG-4 Part 2), WMV, FLV (when not H.264), MPEG and OGV use old encoders. The quality slider still means "lower = better", but it maps to each encoder's own scale, and the same number gives different looks and sizes in different formats. Use Preview to check.
- **H.264 in AVI** and **MPEG-2 or VP9 in MP4** are allowed when they are already in the file (copied), with a warning, because many older players refuse them.
- **Some files still cannot be read**: damaged files, DRM-protected files and unusual professional MXF variants show "Could not read this file". They never stop the rest of the batch.
- **Format availability depends on the build.** A format whose encoders are missing from the bundled build is shown disabled with a reason. `node scripts/list-formats.mjs` lists what a build supports; `npm run check-ffmpeg` fails only when a core format (MP4, MKV, WebM, MOV, AVI) is unavailable.
- **Results were verified by decoding every output completely** (a representative set of sources and targets by default, every combination with `CUEBIND_E2E_FULL=1`) against FFmpeg on Linux, not by playing them in Windows players. See `docs/INSTALLER_TEST.md` for the by-hand checks per format family.

## Target file size
- **The result can land over the target.** Target file size uses a single pass: it aims 5% under the target and leaves room for the container, but the encoder only follows the bitrate on average. Measured with a busy 24-second test clip: about 14% over at a 1 MB target, 5% over at 2 MB, 2% over at 3 MB. Short videos and small targets overshoot the most; long videos land closer. The job card shows the target next to the real result and marks a result that is over the target in text, not only colour. Aim a little lower when a site has a hard limit.
- **MB means 1,000,000 bytes**, not 1,048,576. Windows Explorer and the other sizes in Cuebind (the file list, the Target bitrate estimate) count in 1,024s, so a 25 MB result is shown as 23.8 MB there. The Target file size field, its notes, and the job card of a Target file size job all count in 1,000,000s.
- **Very small targets for long videos look poor.** The bitrate has a floor, so when the target is too small for the length the video is still made at that floor and ends up bigger than wanted. The file row says so, with the size to expect ("Too long for 8 MB at a watchable quality. The result will be about X MB."). Below roughly 1 Mbit/s the picture gets visibly soft, depending on the content.
- **The audio cost can be a guess.** For audio that is copied, the share taken off for it is the track's real bit rate when the file states one. Many MKV files do not, so the size is estimated from the codec and channel count (about 128 kbit/s for stereo AAC, 422 for 5.1 AC-3), which can be off by a few hundred kbit/s for high-bitrate surround tracks. Subtitles and chapters are not counted.
- **Files that are only copied are not affected**, and files already at or under the target are skipped (untick to process anyway). An H.265 file over the target is not skipped as "Already H.265" in this mode, because re-encoding it smaller is what was asked for.

## Estimated savings
- **In Quality (CRF) mode the batch estimate is extrapolated from one file.** Cuebind encodes 15 seconds of the file whose bitrate is closest to the middle of the batch and applies the ratio it measures to every file that will be re-encoded. Real results vary by scene and by file: a batch of cartoons and action films, or of old and new codecs, can land well away from the guess. When the files differ a lot (more than one source video codec, or bitrates more than 3 times apart) the estimate says so. Treat it as a rough guide.
- **The test needs a file that is 30 seconds or longer** (and that will be re-encoded, with a known size). With only shorter clips there is nothing reliable to sample, so the button stays off and says why. The per-file Preview still works for them.
- **The estimate is not automatic and is not kept when anything changes.** It costs CPU, so it only runs when you press **Estimate savings**. Changing a file, a skip tick or any option greys the old numbers and marks them out of date until you press **Re-run**.
- **Target bitrate and Target file size need no test**, so their estimate is instant. In Target bitrate mode it uses the chosen audio bitrate for every file, even when the audio is copied (the same simple sum as the line under the bitrate field). In Target file size mode it is the same per-file sum the jobs use, so a target that is too small for a long video shows the real, bigger size.
- **Files that are only copied, skipped, unreadable or still being read count as unchanged** (or are left out when their size is unknown) so the total never promises savings that will not happen.

## Saved presets
- **A preset is a snapshot of the settings, not of the files.** It holds Goal, format, quality mode and value, audio, subtitles, encoding speed and resolution. It never holds the output folder or the file list.
- **A format that is not available falls back.** If a preset's format cannot be made on this PC, or the goal cannot use it (for example AVI with Smaller file), the page uses the closest allowed format and says so in one line. The preset itself is not changed, so it works again on a PC that can make that format. "(changed)" is measured against what was applied, so that fallback alone does not mark it as changed.
- **Edited files are cleaned, not trusted.** A preset in `settings.json` that was edited by hand is checked like a request from the window: broken entries are dropped, names are cut to 40 characters, repeated ids are renumbered, only the first 30 are kept, and values are moved into what the page can show (quality 18 to 32, the offered audio bitrates).
- **Names are matched ignoring capitals.** Saving "phone" when "Phone" exists asks to replace it, and renaming onto another preset's name is refused.

## Move originals to the Recycle Bin
- **It moves files out of their folder.** It is off by default, is never saved (it is off again every time Cuebind starts) and is never part of a saved preset. Pressing Start asks once to confirm. Files go to the Recycle Bin, not to oblivion: restore them from there.
- **Many reasons keep an original, on purpose.** The job did not finish, the new file is missing, empty, has no picture or has a length more than 2 seconds away from the original's (or either length is unknown), the new file would have the same path, the original is on a network location (a `\\server\share` path may have no Recycle Bin, and Cuebind never deletes permanently), or, with the Smaller file goal, the new file is not smaller. The job card says which. Mapped network drives that Windows shows as a drive letter are not recognised as network locations; Windows decides what its Recycle Bin does with them.
- **A locked original is left in place.** If the file is open in another program or protected, Cuebind waits a moment, tries once more and then leaves it, with a note on the job card. The job still counts as done.
- **Only Convert & Compress has it.** Subtitle, track and trim jobs never touch their originals.
- **Cancelled and failed jobs keep their originals**, and so do jobs that were still waiting when Cuebind was closed.
- **The Recycle Bin behaviour itself is verified only by hand on Windows** (see `docs/INSTALLER_TEST.md`); the automated tests use a stand-in.

## Playback
- **H.265/HEVC support depends on the player.** VLC and mpv play it everywhere. The built-in Windows Movies & TV / Media Player may need Microsoft's "HEVC Video Extensions" from the Store. Cuebind writes the `hvc1` tag so Apple players accept the files too.
- H.265 may be subject to patent licensing in some regions; that is the user's responsibility (see `THIRD_PARTY_NOTICES.txt`).

## Notifications
- Windows **Focus Assist / Do Not Disturb** can hide the "queue finished" notification. The result is still visible in the Queue page.
- In `npm run dev` the notification is labelled with Electron's name; the installed app shows "Cuebind".

## Not yet verified on real Windows machines
These were developed and unit-tested against a real FFmpeg, but the installer itself has not been run on a clean Windows 10/11 machine. Use `docs/INSTALLER_TEST.md` and record the outcome here:
- Installing, shortcuts, per-user (no UAC) install, uninstall.
- The Windows notification, the quit confirmation dialog, and "Show in folder".
- Burn-in with ASS subtitles and installed fonts, and video previews, on Windows. They were tested against FFmpeg on Linux, not against the Windows build.
- The format conversions (all of 0.4.0's Convert to targets), the new input types and playback of the results in Windows players, TVs and phones. They were verified against FFmpeg on Linux, not against the Windows build.

## Extract audio
- **No cover art is copied.** Pictures stored in the video are left out of the audio file. Title, artist and similar tags are kept; chapters are not.
- **One audio track per file.** Choose the default track or a language; there is no way to save several tracks of one video, or to join the sound of several videos into one file.
- **Copying is the default** when the track is already in the chosen format, so a bit rate you pick does not apply to those files unless you tick **Re-encode anyway** (the page says how many files this affects). FLAC always copies a FLAC track.
- **Converting between lossy formats costs a little quality**, and FLAC made from a lossy track will not sound better than the original and is much bigger. Rows say so.
- **Surround is mixed down for MP3** (stereo at most), with a warning. AAC, FLAC and Opus keep up to 6 or 8 channels; unusual Opus layouts (for example 5.0) are mixed down to stereo with a warning.
- **Opus needs a player that supports it.** Recent versions of VLC, Firefox, Chrome and most phones do; some older players and car stereos do not. MP3 plays everywhere.
- **A format is greyed out** when the bundled build lacks a component for it. `npm run check-ffmpeg` only reports this for audio formats; it does not fail.
- **Verified by decoding every result completely** against FFmpeg on Linux, not by playing the files in Windows players (see `docs/INSTALLER_TEST.md`).
