# Third-party notices

Cuebind is licensed under the GNU General Public License v3.0 (see LICENSE).

## FFmpeg
Cuebind bundles unmodified `ffmpeg.exe` and `ffprobe.exe` from a GPL build of FFmpeg
(https://ffmpeg.org, builds from https://www.gyan.dev/ffmpeg/builds/).
FFmpeg is a trademark of Fabrice Bellard. The GPL build is licensed under GPL v2 or later;
the license text ships next to the binaries (resources/bin/FFMPEG_LICENSE.txt), and
resources/bin/FFMPEG_VERSION.txt records the exact build and where it was downloaded from.
Source code: https://ffmpeg.org/download.html and the build provider's page above.

## x265 (libx265)
H.265/HEVC encoding is provided by x265 (https://www.videolan.org/developers/x265.html),
statically linked into the FFmpeg build, licensed under GPL v2 or later.
H.265 may be subject to patent licensing in some regions; that is the user's responsibility.

## Other components
- Electron (MIT) and the Chromium components inside it. Their license files (LICENSE and
  LICENSES.chromium.html) are installed next to Cuebind.exe.
- React and React DOM (MIT), lucide-react (ISC), Vite (MIT). These are compiled into the app's
  user interface code. Their license texts are available in their source repositories:
  https://github.com/facebook/react, https://github.com/lucide-icons/lucide, https://github.com/vitejs/vite

The full GPL-3.0 text for Cuebind itself is installed as `LICENSE` in the `resources` folder next to this file.
