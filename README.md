# SJ Face Mask Studio V3 ULTIMATE

**Create Your Identity.**  
Powered by **Learn Coding with Sunil** • Founder: **Sunil Sanjay Jadhav** • *Code • Learn • Grow*

A complete, modular, local-first AI-powered Face Mask and Video Editing Web Application featuring real **MediaPipe Face Landmarker** tracking, 7 handcrafted transparent SVG masks, IndexedDB custom PNG mask importing, continuous video face tracking, timeline trimming, cyberpunk visual effects, Web Audio API mixing, and verified `MediaRecorder` export.

---

## Project Structure

```text
SJ-Face-Mask-Studio-V3/
├── index.html
├── style.css
├── script.js
├── config.js
├── js/
│   ├── face-engine.js      # MediaPipe FaceLandmarker (GPU/CPU fallback, VIDEO & IMAGE modes)
│   ├── face-tracking.js    # Multi-face ID tracking, smoothing, yaw/pitch/roll & landmark HUD
│   ├── camera.js           # WebRTC front/back camera manager & PNG snapshot export
│   ├── video-editor.js     # Continuous per-frame AI video tracking & playback engine
│   ├── timeline.js         # Interactive scrubber, thumbnail filmstrip & trim handles
│   ├── mask-engine.js      # Built-in + IndexedDB custom masks, tinting, glow & alignment
│   ├── effects.js          # Neon glow, cyberpunk, RGB split, glitch, blur & color filters
│   ├── audio-engine.js     # Web Audio API mixer, live visualizer & export audio stream
│   └── export-engine.js    # Real MediaRecorder codec probing (WebM / MP4 if available)
├── assets/
│   ├── masks/              # 7 transparent SVG masks calibrated for human facial landmarks
│   ├── icons/              # SVG favicon
│   └── logo/               # SJ hexagonal neon brand logo
└── README.md
```

---

## Features

1. **Real AI Face Engine (`face-engine.js`, `face-tracking.js`)**
   - Uses Google **MediaPipe Face Landmarker** (`@mediapipe/tasks-vision`) with automatic GPU → CPU fallback.
   - Multi-face tracking (1–4 faces configurable), persistent track IDs, EMA smoothing, yaw/pitch/roll perspective foreshortening.
   - Zero simulated face tracking: reports real initialization, offline, and camera permission errors.
2. **Live Face Studio (`camera.js`)**
   - Start/Stop camera, Front/Back camera switching, real-time mask overlay, **Test on Photo**, PNG screenshot capture, and live recording.
3. **Video Editor & Timeline (`video-editor.js`, `timeline.js`)**
   - Upload & validate MP4, WebM, MOV, OGG, or MKV videos (up to 500 MB).
   - Continuous face detection across every video frame (not just frame 1).
   - Thumbnail filmstrip, draggable playhead, Trim Start / Trim End handles, speed selector, step frame, loop toggle.
4. **Mask Gallery & Custom Mask Studio (`mask-engine.js`)**
   - 7 built-in masks: *SJ Signature Mask*, *Black Ninja Mask*, *Cyberpunk LED Mask*, *Plain Black Full Face Mask*, *Robot Mask*, *Futuristic Blue Mask*, *Neon Tech Mask*.
   - Import custom transparent PNG/WebP/SVG masks (validated <= 10 MB) saved locally in **IndexedDB**.
   - Full customization: Size, Position X/Y, Rotation, Opacity, Color Tint & Swatches, LED Glow, Brightness, Horizontal Alignment, Flip, 3D perspective, Reset.
5. **Effects Studio (`effects.js`)**
   - Blue Neon Glow, Cyberpunk Effect, RGB Split, Digital Glitch, Futuristic Lighting, Background Blur (face-oval cutout), 7 Color Filters, CRT Scanlines.
6. **Audio Studio (`audio-engine.js`)**
   - Upload background music (MP3, WAV, OGG, M4A, AAC), independent original/music volume, start offset, loop, mute, real-time FFT spectrum visualizer, and A/V sync.
7. **Export Studio (`export-engine.js`)**
   - Probes `MediaRecorder.isTypeSupported()` directly in the browser.
   - Exports WebM by default, and **MP4 only when a compatible browser encoder is actually available**.
   - Resolution (`Source`, `1080p`, `720p`, `480p`), Quality/Bitrate, FPS, real progress bar, Cancel, and non-empty Blob verification before showing Download.

---

## How to Run Locally

Because the application uses ES modules (`type="module"`), WebRTC camera access (`getUserMedia`), and MediaPipe WASM, serve it over `http://localhost` (not `file://`).

### Option 1: Python 3
```bash
cd SJ-Face-Mask-Studio-V3
python3 -m http.server 8080
```
Open `http://localhost:8080` in Chrome, Edge, Firefox, or Safari.

### Option 2: Node.js (`npx serve`)
```bash
cd SJ-Face-Mask-Studio-V3
npx serve -l 8080 .
```

### Android Mobile / Tablet Testing
- Connect to the same Wi-Fi network and serve over HTTPS (required by mobile browsers for `getUserMedia` camera access outside `localhost`), or use Chrome port forwarding (`chrome://inspect`) to access `http://localhost:8080` on Android.

---

## Privacy & Security

- All camera streams, uploaded videos, audio tracks, AI inference, and exports stay **100% inside your browser**.
- Zero API keys or secrets are embedded in frontend code.
- Custom masks are saved locally in IndexedDB; preferences are saved in LocalStorage and can be cleared anytime in **Settings**.
- *Note*: Loading MediaPipe Face Landmarker requires internet access the first time to fetch the official WASM runtime and `.task` model from jsDelivr / Google Cloud Storage.
