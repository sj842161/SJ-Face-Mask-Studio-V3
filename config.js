/**
 * SJ Face Mask Studio V3 ULTIMATE — Central Configuration
 * Brand: Learn Coding with Sunil
 * Founder: Sunil Sanjay Jadhav
 * Code • Learn • Grow
 */

export const APP_CONFIG = {
  name: 'SJ Face Mask Studio',
  version: 'V3 ULTIMATE',
  brand: 'Learn Coding with Sunil',
  founder: 'Sunil Sanjay Jadhav',
  tagline: 'Create Your Identity.',
  motto: 'Code • Learn • Grow',

  storage: {
    settingsKey: 'sj_mask_studio_v3_settings',
    maskParamsKey: 'sj_mask_studio_v3_mask_params',
    perMaskParamsKey: 'sj_mask_studio_v3_per_mask_params',
    effectsKey: 'sj_mask_studio_v3_effects',
    dbName: 'SJFaceMaskStudioDB',
    dbVersion: 1,
    customMasksStore: 'custom_masks',
  },

  mediapipe: {
    // Official Google MediaPipe Tasks Vision bundle & Face Landmarker float16 model
    visionBundleUrl: 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.18/vision_bundle.mjs',
    wasmRootUrl: 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.18/wasm',
    modelAssetPath:
      'https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task',
  },

  limits: {
    maxMaskFileBytes: 10 * 1024 * 1024, // 10 MB
    maxVideoFileBytes: 500 * 1024 * 1024, // 500 MB
    maxAudioFileBytes: 50 * 1024 * 1024, // 50 MB
    allowedMaskTypes: ['image/png', 'image/webp', 'image/svg+xml'],
    allowedVideoTypes: ['video/mp4', 'video/webm', 'video/quicktime', 'video/ogg', 'video/x-matroska'],
    allowedAudioTypes: ['audio/mpeg', 'audio/mp3', 'audio/wav', 'audio/ogg', 'audio/aac', 'audio/mp4', 'audio/webm', 'audio/x-m4a'],
  },

  defaultSettings: {
    maxFaces: 2,
    delegate: 'auto', // 'auto' | 'GPU' | 'CPU'
    smoothing: 0.65, // 0..0.95 (maps to One-Euro Filter minCutoff/beta)
    showLandmarks: false,
    showMeshWireframe: false,
    showBoundingBox: false,
    showCameraGuides: false,
    mirrorCamera: true,
    mobilePerfMode: false,
    defaultResolution: 'source',
    accentTheme: 'cyan', // 'cyan' | 'electric-blue' | 'ice' | 'emerald'
    rememberPerMask: true,
  },

  defaultMaskParams: {
    size: 1.15,
    offsetX: 0,
    offsetY: -8,
    rotation: 0,
    opacity: 100,
    tintColor: '#00d9ff',
    tintStrength: 0,
    ledGlow: 14,
    brightness: 100,
    horizontalAlign: 0,
    flipX: false,
    blendMode: 'source-over',
    perspective3D: true,
    expressionSync: true,
  },

  maskBlendModes: [
    { id: 'source-over', label: 'Normal' },
    { id: 'screen', label: 'Screen (Neon Glow)' },
    { id: 'lighter', label: 'Additive (LED Light)' },
    { id: 'overlay', label: 'Overlay' },
    { id: 'hard-light', label: 'Hard Light' },
    { id: 'multiply', label: 'Multiply' },
  ],

  maskFitPresets: [
    { id: 'full-face', label: 'Full Face', patch: { size: 1.15, offsetX: 0, offsetY: -8, rotation: 0 } },
    { id: 'cyber-wide', label: 'Cyber Wide', patch: { size: 1.32, offsetX: 0, offsetY: -10, rotation: 0 } },
    { id: 'lower-jaw', label: 'Lower Jaw', patch: { size: 0.98, offsetX: 0, offsetY: 36, rotation: 0 } },
    { id: 'visor-eyes', label: 'Visor / Eyes', patch: { size: 1.08, offsetX: 0, offsetY: -34, rotation: 0 } },
  ],

  defaultEffects: {
    blueNeonGlow: { enabled: false, intensity: 45 },
    cyberpunk: { enabled: false, intensity: 55 },
    rgbSplit: { enabled: false, intensity: 35 },
    digitalGlitch: { enabled: false, intensity: 30 },
    futuristicLight: { enabled: false, intensity: 45 },
    backgroundBlur: { enabled: false, intensity: 50 },
    colorFilter: 'none', // 'none' | 'cyber-noir' | 'electric-blue' | 'matrix-slate' | 'synth-chrome' | 'warm-amber' | 'mono-pro'
    filterIntensity: 75,
    scanlines: false,
    neonPulse: false,
  },

  fxPresets: [
    {
      id: 'off',
      label: 'Clean (Off)',
      state: {
        blueNeonGlow: { enabled: false, intensity: 45 },
        cyberpunk: { enabled: false, intensity: 55 },
        rgbSplit: { enabled: false, intensity: 35 },
        digitalGlitch: { enabled: false, intensity: 30 },
        futuristicLight: { enabled: false, intensity: 45 },
        backgroundBlur: { enabled: false, intensity: 50 },
        colorFilter: 'none',
        filterIntensity: 75,
        scanlines: false,
        neonPulse: false,
      },
    },
    {
      id: 'cyberpunk-pro',
      label: 'Cyberpunk Pro',
      state: {
        blueNeonGlow: { enabled: true, intensity: 48 },
        cyberpunk: { enabled: true, intensity: 60 },
        rgbSplit: { enabled: false, intensity: 25 },
        digitalGlitch: { enabled: false, intensity: 20 },
        futuristicLight: { enabled: true, intensity: 55 },
        backgroundBlur: { enabled: true, intensity: 38 },
        colorFilter: 'electric-blue',
        filterIntensity: 68,
        scanlines: false,
        neonPulse: true,
      },
    },
    {
      id: 'glitch-core',
      label: 'Glitch Core',
      state: {
        blueNeonGlow: { enabled: true, intensity: 35 },
        cyberpunk: { enabled: true, intensity: 50 },
        rgbSplit: { enabled: true, intensity: 52 },
        digitalGlitch: { enabled: true, intensity: 45 },
        futuristicLight: { enabled: false, intensity: 40 },
        backgroundBlur: { enabled: false, intensity: 40 },
        colorFilter: 'cyber-noir',
        filterIntensity: 80,
        scanlines: true,
        neonPulse: false,
      },
    },
    {
      id: 'neon-portrait',
      label: 'Neon Portrait',
      state: {
        blueNeonGlow: { enabled: true, intensity: 38 },
        cyberpunk: { enabled: false, intensity: 40 },
        rgbSplit: { enabled: false, intensity: 20 },
        digitalGlitch: { enabled: false, intensity: 20 },
        futuristicLight: { enabled: true, intensity: 62 },
        backgroundBlur: { enabled: true, intensity: 65 },
        colorFilter: 'synth-chrome',
        filterIntensity: 55,
        scanlines: false,
        neonPulse: false,
      },
    },
    {
      id: 'noir-blade',
      label: 'Noir Blade',
      state: {
        blueNeonGlow: { enabled: false, intensity: 25 },
        cyberpunk: { enabled: false, intensity: 30 },
        rgbSplit: { enabled: false, intensity: 20 },
        digitalGlitch: { enabled: false, intensity: 15 },
        futuristicLight: { enabled: true, intensity: 50 },
        backgroundBlur: { enabled: true, intensity: 45 },
        colorFilter: 'mono-pro',
        filterIntensity: 85,
        scanlines: true,
        neonPulse: false,
      },
    },
  ],

  builtInMasks: [
    {
      id: 'matte-black-ninja-cloth',
      name: 'Matte Black Ninja Cloth',
      category: 'Tactical',
      src: './assets/masks/matte-black-ninja-cloth.svg',
      description: 'Plain matte-black woven cloth mask covering nose, mouth & chin. Keeps eyes 100% visible.',
      recommendedGlow: 0,
      scaleFactor: 1.12,
      yOffsetFactor: 0.0,
      anchorMode: 'lower-face',
      maskStyle: 'cloth',
    },
    {
      id: 'sj-signature',
      name: 'SJ Signature Mask',
      category: 'Signature',
      src: './assets/masks/sj-signature.svg',
      description: 'Flagship armored obsidian shell with glowing SJ crest and cyber-wing fins.',
      recommendedGlow: 20,
      scaleFactor: 1.24,
      yOffsetFactor: -0.05,
    },
    {
      id: 'black-ninja',
      name: 'Black Ninja Mask',
      category: 'Tactical',
      src: './assets/masks/black-ninja.svg',
      description: 'Tactical shinobi weave with armored forehead band and razor eye slits.',
      recommendedGlow: 4,
      scaleFactor: 1.28,
      yOffsetFactor: -0.06,
    },
    {
      id: 'cyberpunk-led',
      name: 'Cyberpunk LED Mask',
      category: 'Cyberpunk',
      src: './assets/masks/cyberpunk-led.svg',
      description: 'Matte cyber chassis featuring neon LED chevron visor and jaw equalizer bars.',
      recommendedGlow: 24,
      scaleFactor: 1.24,
      yOffsetFactor: -0.04,
    },
    {
      id: 'plain-black',
      name: 'Plain Black Full Face Mask',
      category: 'Minimal',
      src: './assets/masks/plain-black.svg',
      description: 'Sculpted obsidian full-face shell with subtle specular bevels and micro-vents.',
      recommendedGlow: 0,
      scaleFactor: 1.18,
      yOffsetFactor: -0.04,
    },
    {
      id: 'robot',
      name: 'Robot Mask',
      category: 'Mecha',
      src: './assets/masks/robot.svg',
      description: 'Articulated metallic faceplate with glowing optic rings and hydraulic cheeks.',
      recommendedGlow: 16,
      scaleFactor: 1.26,
      yOffsetFactor: -0.05,
    },
    {
      id: 'futuristic-blue',
      name: 'Futuristic Blue Mask',
      category: 'Holo',
      src: './assets/masks/futuristic-blue.svg',
      description: 'Electric-blue aerodynamic helm with holographic wrap visor and turbine pods.',
      recommendedGlow: 22,
      scaleFactor: 1.22,
      yOffsetFactor: -0.05,
    },
    {
      id: 'neon-tech',
      name: 'Neon Tech Mask',
      category: 'Cyberpunk',
      src: './assets/masks/neon-tech.svg',
      description: 'High-contrast PCB circuit shell traced with cyan neon bus pathways.',
      recommendedGlow: 22,
      scaleFactor: 1.22,
      yOffsetFactor: -0.05,
    },
  ],

  exportPresets: {
    resolutions: {
      source: { label: 'Source (Original)', width: 0, height: 0 },
      '1080p': { label: 'Full HD (1920×1080)', width: 1920, height: 1080 },
      '720p': { label: 'HD (1280×720)', width: 1280, height: 720 },
      '480p': { label: 'SD (854×480)', width: 854, height: 480 },
    },
    qualities: {
      high: { label: 'High Quality', videoBitsPerSecond: 8_000_000, audioBitsPerSecond: 192_000 },
      medium: { label: 'Balanced', videoBitsPerSecond: 4_000_000, audioBitsPerSecond: 128_000 },
      compact: { label: 'Compact (Mobile)', videoBitsPerSecond: 2_000_000, audioBitsPerSecond: 96_000 },
    },
  },
};
