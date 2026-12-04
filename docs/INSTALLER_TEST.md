# Installer test checklist

`npm run dist` and `npm run verify-dist` prove the package is **complete**. They cannot prove it **installs and works** on a machine that has never seen Cuebind. Do this once per release candidate and fill in the results table.

## Prepare a clean machine
- Windows 10 22H2 and Windows 11, each as a fresh VM (or Windows Sandbox) with **no** Node.js, FFmpeg, or Cuebind. Take a snapshot so you can repeat the test.
- Copy `release/Cuebind-Setup-<version>.exe` and a `samples` folder into it. Create the samples on your dev machine with `npm run samples` (10 videos and 14 subtitle files: 10 matching, 3 second-language, 1 unrelated that should stay unmatched).

## 1. Install
- [ ] Double-click the installer. SmartScreen warns (the installer is unsigned): **More info > Run anyway**.
- [ ] No administrator (UAC) prompt appears.
- [ ] The options page offers the install folder and a Desktop shortcut checkbox.
- [ ] Installs under `%LOCALAPPDATA%\Programs\Cuebind` by default.
- [ ] Start Menu shortcut "Cuebind" exists, and the Desktop shortcut exists if ticked.
- [ ] The app starts after install and shows the new icon (window and taskbar).
- [ ] Turn on Settings > "Show technical details". Settings > About then shows Components **Found**, with the location under `...\Cuebind\resources\bin`. Turn it off again afterwards.

## 2. Acceptance criteria (on the clean machine)
- [ ] **Merge:** on Subtitles, add the `samples` folder, set an output folder, Start. 10 `_subbed.mkv` files are created and each plays with a selectable subtitle track. Videos were not re-encoded: Queue > Show command contains `-c copy`, and `resources\bin\ffprobe.exe` reports the same video codec on input and output.
- [ ] **Compress:** on Convert & Compress, pick "Smaller file (H.265)" for one sample. The queue shows before/after size and the percentage saved, the output is smaller, and it plays in VLC.
- [ ] **Cancel:** start a compress of a larger file, press Cancel. The job shows Cancelled, no `ffmpeg.exe` remains in Task Manager, and no partial file is left in the output folder.
- [ ] **Quit mid-job:** start a long job and close the window. A confirmation appears. Choose "Cancel jobs and quit": no partial file remains and no `ffmpeg.exe` is left running.
- [ ] **Notification:** let a short queue finish with the window in the background. A Windows notification appears, and clicking it focuses Cuebind.
- [ ] **Settings:** change theme, output folder and "Open the output folder when done". Restart Cuebind: they are remembered.
- [ ] **Burn-in:** on Subtitles choose "Burned into picture", add one video and an `.ass` subtitle, Start. The output ends in `_burned`, the subtitle text is visible in every player with no track to switch on, and styled colours/fonts are kept. Repeat once with a subtitle in a folder whose name contains an apostrophe and brackets, for example `C:\Subs (copy) [1]\it's.srt`.
- [ ] **Bitrate:** on Convert & Compress open Advanced, choose Target bitrate, set about 1000 kbps, compress a 2+ minute sample. The size estimate is roughly right, and the output is clearly smaller than the same file at 5000 kbps.
- [ ] **Previews:** adding 10+ videos shows a picture next to each one without freezing the window. Turning "Show video previews" off in Settings hides them.
- [ ] **File names (Settings):** in Settings > File names, change the Convert & Compress pattern to `{name} [{resolution}] {date}`, check the live example, Save, then compress one video: the output uses that name, and a video whose height is unknown has no empty `[]`. Press "Reset to default" and confirm the old `_h265` style returns. Enter `{oops}` and confirm an inline error appears and Save is disabled.
- [ ] **Subtitle encoding fix:** take an `.srt` saved as Windows-1252 with accents (for example "café señor", save it from Notepad as "ANSI"), add it to a video on Subtitles. The row shows "Converted to UTF-8". Burn it in: accents look right. Check the original `.srt` is unchanged and that `%TEMP%\Cuebind` is empty after the job. Open Fix… and confirm the preview shows the garbled text next to the fixed text.
- [ ] **Subtitle timing fix:** in Fix…, press +1 s and set a 25 -> 23.976 fps speed; the preview times change. Add as a selectable track and confirm in a player that the text now appears later. Tick "Apply timing to all subtitles in this batch" with two subtitles and confirm both change.
- [ ] **Bulk track stripper:** on Edit > Tracks, drop 3+ videos that have several audio and subtitle languages. The language list shows file counts. Untick one audio and one subtitle language, choose a preferred default, press Start. In a player the removed tracks are gone, the preferred language plays by default, chapters still work, and the picture was not re-encoded (fast, same video size). Include a video with only one audio language you untick: it keeps its audio and shows a warning.
- [ ] **Batch trim:** on Edit > Trim, enter 0:10 from the start and 0:05 from the end. Each row shows its new length. Run Fast: the file starts a little early (keyframe) but plays. Run Exact: the cut is accurate and audio stays in sync. Add one very short video and confirm it is skipped with a message.
- [ ] **Test-encode preview:** on Convert & Compress choose "Smaller file (H.265)", click Preview on one video. Progress and Cancel appear and nothing shows on the Queue page. Cancel one run: no `ffmpeg.exe` stays in Task Manager and `%TEMP%\Cuebind` is empty. Run one to the end: two pictures appear, Flip works, and the estimated size and time look plausible (compare with the real result). Choose "Same quality" for an H.264 MP4: Preview is disabled with a short reason.
- [ ] **Convert to (formats), one clip per family.** On Convert & Compress choose the goal **Same quality**, add a typical H.264/AAC MKV that has two audio tracks and a subtitle track, then convert it to each format below. For every output: it plays to the end in the named player with picture and sound, the file name ends in `_converted` with the right extension, and the original is unchanged. The line next to the file should say **Fast: no re-encoding** or **Slower: re-encodes ...** before you start, and the summary above Start should match.
  - [ ] **MP4** (Windows Movies & TV and VLC): shows **Fast** for H.264/AAC, starts instantly, the subtitle track is selectable.
  - [ ] **MKV / WebM** (VLC and a browser for WebM): WebM re-encodes to VP9 and Opus and plays in the browser.
  - [ ] **MOV** (QuickTime or VLC): plays, subtitles selectable.
  - [ ] **AVI and WMV** (Windows Media Player and VLC): plays with sound. The line warns that subtitles were left out and names the count, with "Choose MKV to keep them".
  - [ ] **FLV and 3GP** (VLC; 3GP on a phone if available): plays with sound; only the default audio track is kept and a warning says so.
  - [ ] **MPEG and TS** (VLC, and a TV or DVD player from USB if available): plays. For MPEG use a 23.976 or odd-frame-rate source and check the warning about the changed frame rate.
  - [ ] **OGV** (VLC or a browser): plays with sound.
  - [ ] A format shown greyed out (if any on this build) shows a plain reason next to it and cannot be picked; no format is missing without a reason.
- [ ] **Smaller file (H.265) with other formats:** choose it, then check that only MP4, MKV, MOV and TS can be chosen, and the others explain why.
- [ ] **Change format naming:** convert an MKV to AVI with Same quality: the output is `<name>_converted.avi`. In Settings > File names, change **Change format** to `{name} [{format}]`, Save, convert again: `<name> [avi].avi`. Convert an MPEG: the item `{format}` gives `mpeg` and the file ends in `.mpg`. Smaller file still uses the Convert & Compress pattern.
- [ ] **Input types:** drop one clip each of `.flv .wmv .3gp .mpg .vob .m2ts .ogv` (and `.mxf` if you have one) on Convert & Compress. Each row shows a picture and its length, or the plain message "Could not read this file"; none freezes the window. Add one damaged file in the same batch: only it fails, the others finish.
- [ ] **No engine names:** read the Convert page, the Queue page, Settings and any message you saw. None mentions the processing tool's name or its codec libraries unless **Show technical details** is on.
- [ ] **Paths:** repeat one merge with a source folder named with spaces and non-English characters.

## 3. Reinstall and upgrade
- [ ] Running the installer again over an existing install succeeds and keeps `settings.json`.

## 4. Uninstall
- [ ] Settings > Apps > Installed apps > Cuebind > Uninstall completes without errors.
- [ ] Start Menu and Desktop shortcuts are gone, and the install folder is removed.
- [ ] Files Cuebind created in your output folders are untouched.
- [ ] `%APPDATA%\Cuebind\settings.json` is still there (kept on purpose, so a reinstall remembers your settings).

## 5. Saved presets (quick check on the installed app)
- [ ] On Convert & Compress choose a format and quality, **Save current settings…**, type a name, press Enter. A chip appears and is highlighted.
- [ ] Close and reopen Cuebind: the chip is still there; click it after changing the settings and everything returns.
- [ ] Settings > Saved presets lists it with Rename and Delete; Delete asks first.

## 6. Move originals to the Recycle Bin (needs real Windows)
The automated tests use a stand-in for the Recycle Bin, so this can only be checked here. Use copies of sample files.
- [ ] On Convert & Compress add two sample videos (copies). Tick **Move originals to the Recycle Bin after each file succeeds**: a warning line appears under it. Press Start: a dialog asks "Move 2 original files to the Recycle Bin as each one finishes?". Choose **Cancel**: nothing is added to the queue and the files are untouched.
- [ ] Press Start again and confirm. As each file finishes, its original disappears from its folder, appears in the **Recycle Bin**, and **Restore** puts it back. The job card says "Original moved to the Recycle Bin", the new file is in the output folder, and the notification mentions the originals moved.
- [ ] Close and reopen Cuebind: the checkbox is off again. Save a preset with the box ticked and apply it: the box does not change.
- [ ] **Smaller file** on a clip that gets bigger (for example a tiny, already well-compressed H.265 file): the job finishes, the original stays, and the card says the new file is not smaller.
- [ ] **Cancel a running job** with the option on: the original stays and the partial output is removed.
- [ ] **Open file lock:** play an original in VLC (or hold it open) and let its job finish: the original stays in place, the card says it could not be moved, and the job is still Done. Close the player and confirm nothing was deleted.
- [ ] **Network share:** put a copy of a clip on a network share and add it by its `\\server\share\...` path. After the job finishes the original is still on the share and the card says network locations are left alone. Nothing was deleted from the share and the Recycle Bin shows no new item.
- [ ] A file on a **USB drive** or another drive: the Recycle Bin behaviour is whatever Windows does for that drive; if the move fails, the original must be untouched and the card must say so.

## 7. Extract audio (Edit > Audio)
The conversions are verified by decoding on Linux; only playback in real Windows players can be checked here. Use a sample video with two audio tracks.
- [ ] Edit > **Audio**: all four formats are listed. Pick each in turn, add the sample, press Start, and open the results in Windows Media Player or Movies & TV (MP3, AAC `.m4a`, FLAC) and VLC (Opus `.opus`). Each plays from start to end.
- [ ] Right-click an `.mp3` or `.m4a` result > Properties > Details: title and artist are shown when the video had them.
- [ ] A video whose audio is already AAC, saved as AAC: the row says "Copies the audio, no quality loss" and the job is nearly instant.
- [ ] A 5.1 video saved as MP3: the row warns it is mixed down to stereo, and the result plays in stereo.
- [ ] A video without sound is listed as skipped and the others still run.

## Results
| Date | Windows version | Installer build | Everything passed? | Notes |
| --- | --- | --- | --- | --- |
|  |  |  |  |  |
