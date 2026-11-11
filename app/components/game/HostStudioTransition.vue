<script setup lang="ts">
import {
  synthCameraDolly,
  synthComicPop,
  synthComicZap,
  synthCrtPowerOff,
  synthCrtPowerOn,
  synthRelayClick,
} from '~/utils/soundSynthesizer';

export type TransitionMode = 'question_to_results' | 'results_to_question';
export type TransitionPhase =
  | 'idle'
  | 'glitch_collapse'
  | 'camera_pullback'
  | 'camera_pan'
  | 'camera_pushin'
  | 'monitor_ignite'
  | 'finished';

type ScreenPower = 'on' | 'off' | 'glitch' | 'standby';

const props = withDefaults(
  defineProps<{
    active: boolean;
    mode?: TransitionMode;
    phase?: TransitionPhase;
    questionCategory?: string;
    questionText?: string;
    roundTitle?: string;
    roundNumber?: number;
    questionNumber?: number;
    totalQuestions?: number;
  }>(),
  {
    mode: 'question_to_results',
    phase: 'idle',
    questionCategory: '',
    questionText: '',
    roundTitle: 'РАУНД 1',
    roundNumber: 1,
    questionNumber: 1,
    totalQuestions: 5,
  },
);

const emit = defineEmits<{
  (e: 'swapped'): void;
  (e: 'ignited'): void;
  (e: 'completed'): void;
}>();

const localPhase = ref<TransitionPhase>('idle');
const tv1Power = ref<ScreenPower>('on');
const tv2Power = ref<ScreenPower>('off');
const scoreTease = ref(false);
const canvasEl = ref<HTMLCanvasElement | null>(null);

let stepTimers: number[] = [];
let teaseAt = 0;
let sceneToken = 0;
let disposeScene: (() => void) | null = null;
let requestPaint: (() => void) | null = null;

const clearTimers = () => {
  stepTimers.forEach((t) => window.clearTimeout(t));
  stepTimers = [];
};

const runQuestionToResults = () => {
  clearTimers();
  scoreTease.value = false;
  localPhase.value = 'glitch_collapse';
  tv1Power.value = 'glitch';
  tv2Power.value = 'standby';

  synthComicZap(0.28);
  stepTimers.push(window.setTimeout(() => {
    synthComicPop(0.24);
    synthCrtPowerOff(0.32);
    tv1Power.value = 'off';
  }, 420));

  stepTimers.push(window.setTimeout(() => {
    localPhase.value = 'camera_pullback';
    synthCameraDolly(0.28);
  }, 800));

  stepTimers.push(window.setTimeout(() => {
    teaseAt = performance.now();
    scoreTease.value = true;
    synthComicPop(0.26);
    stepTimers.push(window.setTimeout(() => synthComicPop(0.22), 110));
    stepTimers.push(window.setTimeout(() => synthComicPop(0.2), 220));
  }, 2000));

  stepTimers.push(window.setTimeout(() => {
    localPhase.value = 'camera_pan';
    synthCameraDolly(0.22);
  }, 3400));

  stepTimers.push(window.setTimeout(() => {
    emit('swapped');
    tv2Power.value = 'on';
    synthRelayClick(0.32);
  }, 4300));

  stepTimers.push(window.setTimeout(() => {
    localPhase.value = 'camera_pushin';
  }, 4700));

  stepTimers.push(window.setTimeout(() => {
    localPhase.value = 'monitor_ignite';
    synthCrtPowerOn(0.38);
    emit('ignited');
  }, 5900));

  stepTimers.push(window.setTimeout(() => {
    localPhase.value = 'finished';
    emit('completed');
  }, 6600));
};

const runResultsToQuestion = () => {
  clearTimers();
  scoreTease.value = false;
  localPhase.value = 'camera_pullback';
  tv2Power.value = 'standby';
  tv1Power.value = 'standby';
  synthCameraDolly(0.24);

  stepTimers.push(window.setTimeout(() => {
    localPhase.value = 'camera_pan';
    synthCameraDolly(0.2);
  }, 1400));

  stepTimers.push(window.setTimeout(() => {
    emit('swapped');
    tv1Power.value = 'on';
    synthRelayClick(0.3);
  }, 2500));

  stepTimers.push(window.setTimeout(() => {
    localPhase.value = 'camera_pushin';
  }, 2900));

  stepTimers.push(window.setTimeout(() => {
    localPhase.value = 'monitor_ignite';
    synthCrtPowerOn(0.36);
    emit('ignited');
  }, 4100));

  stepTimers.push(window.setTimeout(() => {
    localPhase.value = 'finished';
    emit('completed');
  }, 4800));
};

const TV_X = 2.35;
const TV_Y = 1.5;
const TV_DEPTH = 1.42;
const TV_PITCH = 0.1;
const SCREEN_Z = TV_DEPTH / 2 + 0.03;

type Pose = {
  pos: [number, number, number];
  look: [number, number, number];
  yaw1: number;
  yaw2: number;
  pitch1: number;
  pitch2: number;
};

const widePitch = { pitch1: TV_PITCH, pitch2: TV_PITCH };

/** Camera sits on the screen normal, TV squared to the lens. */
const closeOn = (x: number): Pick<Pose, 'pos' | 'look'> => ({
  pos: [x, TV_Y, SCREEN_Z + 1.86],
  look: [x, TV_Y, 0],
});

const poseFor = (phase: TransitionPhase, mode: TransitionMode): Pose => {
  const toResults = mode === 'question_to_results';
  if (toResults && phase === 'glitch_collapse') {
    return { pos: [-TV_X, 1.42, 2.7], look: [-TV_X, 1.28, 0], yaw1: 0.04, yaw2: -0.52, ...widePitch };
  }
  if (phase === 'camera_pullback' || phase === 'idle') {
    return { pos: [0.05, 2.4, 8.5], look: [0, 1.12, 0], yaw1: 0.72, yaw2: -0.72, ...widePitch };
  }
  if (phase === 'camera_pan') {
    return toResults
      ? { pos: [1.55, 1.85, 6.35], look: [2.05, 1.22, 0], yaw1: 0.58, yaw2: -0.22, ...widePitch }
      : { pos: [-1.55, 1.85, 6.35], look: [-2.05, 1.22, 0], yaw1: 0.22, yaw2: -0.58, ...widePitch };
  }
  return toResults
    ? { ...closeOn(TV_X), yaw1: 0.72, yaw2: 0, pitch1: TV_PITCH, pitch2: 0 }
    : { ...closeOn(-TV_X), yaw1: 0, yaw2: -0.72, pitch1: 0, pitch2: TV_PITCH };
};

const roundPath = (ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) => {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
};

const wrapLines = (ctx: CanvasRenderingContext2D, text: string, maxW: number) => {
  const words = text.split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let line = '';
  for (const word of words) {
    const next = line ? `${line} ${word}` : word;
    if (ctx.measureText(next).width > maxW && line) {
      lines.push(line);
      line = word;
    } else {
      line = next;
    }
  }
  if (line) lines.push(line);
  return lines;
};

const paintScan = (ctx: CanvasRenderingContext2D, w: number, h: number) => {
  ctx.save();
  ctx.globalAlpha = 0.16;
  ctx.fillStyle = '#000';
  for (let y = 0; y < h; y += 4) ctx.fillRect(0, y, w, 1);
  ctx.restore();
};

const paintQuestion = (ctx: CanvasRenderingContext2D, w: number, h: number, power: ScreenPower) => {
  ctx.clearRect(0, 0, w, h);
  ctx.fillStyle = '#07080d';
  ctx.fillRect(0, 0, w, h);
  if (power === 'off') {
    ctx.fillStyle = 'rgba(255,255,255,0.9)';
    ctx.fillRect(w * 0.18, h * 0.49, w * 0.64, 5);
    paintScan(ctx, w, h);
    return;
  }

  roundPath(ctx, 46, 34, w - 92, h - 68, 36);
  ctx.fillStyle = '#f4e6c4';
  ctx.fill();
  ctx.lineWidth = 10;
  ctx.strokeStyle = '#1a1208';
  ctx.stroke();

  const category = (props.questionCategory || 'ВОПРОС').toUpperCase();
  ctx.font = '700 42px system-ui, sans-serif';
  const catW = Math.min(ctx.measureText(category).width + 48, w - 180);
  roundPath(ctx, (w - catW) / 2, 78, catW, 64, 32);
  ctx.fillStyle = '#111';
  ctx.fill();
  ctx.fillStyle = '#fde047';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(category, w / 2, 110);

  const question = props.questionText || 'Вопрос';
  let size = 72;
  let lines: string[] = [];
  while (size >= 34) {
    ctx.font = `800 ${size}px system-ui, sans-serif`;
    lines = wrapLines(ctx, question, w - 200);
    if (lines.length * size * 1.18 < h * 0.46) break;
    size -= 4;
  }
  ctx.fillStyle = '#1a1208';
  ctx.textAlign = 'center';
  const blockH = lines.length * size * 1.18;
  let y = h * 0.46 - blockH / 2 + size * 0.5;
  for (const line of lines) {
    ctx.fillText(line, w / 2, y);
    y += size * 1.18;
  }

  ctx.font = '800 36px system-ui, sans-serif';
  ctx.fillStyle = '#b45309';
  ctx.fillText('УГАДАЙ!', w / 2, h - 78);
  paintScan(ctx, w, h);

  if (power === 'glitch') {
    const scratch = document.createElement('canvas');
    scratch.width = w;
    scratch.height = h;
    const sctx = scratch.getContext('2d');
    if (!sctx) return;
    sctx.drawImage(ctx.canvas, 0, 0);
    const bands = 8;
    const bh = h / bands;
    for (let i = 0; i < bands; i += 1) {
      const dx = (Math.random() - 0.5) * 56;
      ctx.drawImage(scratch, 0, i * bh, w, bh + 1, dx, i * bh, w, bh + 1);
    }
  }
};

const paintScore = (ctx: CanvasRenderingContext2D, w: number, h: number, digits: boolean, pop: number) => {
  ctx.clearRect(0, 0, w, h);
  const sky = ctx.createRadialGradient(w / 2, h * 0.4, 40, w / 2, h * 0.45, h * 0.75);
  sky.addColorStop(0, '#24356e');
  sky.addColorStop(1, '#0b1024');
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, w, h);

  ctx.save();
  ctx.translate(w / 2, h * 0.46);
  for (let i = 0; i < 14; i += 1) {
    ctx.rotate(Math.PI / 7);
    ctx.fillStyle = i % 2 === 0 ? 'rgba(255,255,255,0.05)' : 'rgba(37,99,235,0.28)';
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.arc(0, 0, h, -0.22, 0.22);
    ctx.fill();
  }
  ctx.restore();

  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  if (!digits) {
    ctx.fillStyle = '#fde047';
    ctx.font = '900 120px system-ui, sans-serif';
    ctx.fillText('ТАБЛО', w / 2, h * 0.42);
    ctx.fillStyle = '#fff';
    ctx.font = '800 64px system-ui, sans-serif';
    ctx.fillText('ОЧКОВ', w / 2, h * 0.6);
    paintScan(ctx, w, h);
    return;
  }

  const scale = 0.55 + 0.45 * pop;
  const nums = ['1', '2', '3'];
  ctx.save();
  ctx.translate(w / 2, h * 0.48);
  ctx.scale(scale, scale);
  ctx.translate(-w / 2, -h * 0.48);
  ctx.font = '900 250px Impact, "Arial Black", system-ui, sans-serif';
  ctx.lineJoin = 'round';
  nums.forEach((num, i) => {
    const x = w * (0.24 + i * 0.26);
    const y = h * 0.48;
    ctx.lineWidth = 22;
    ctx.strokeStyle = '#fde047';
    ctx.strokeText(num, x + 10, y + 12);
    ctx.lineWidth = 18;
    ctx.strokeStyle = '#0b1020';
    ctx.strokeText(num, x, y);
    ctx.fillStyle = '#2563eb';
    ctx.fillText(num, x, y);
  });
  ctx.restore();

  roundPath(ctx, w / 2 - 210, h - 128, 420, 70, 16);
  ctx.fillStyle = '#f6ecd4';
  ctx.fill();
  ctx.fillStyle = '#1a1208';
  ctx.font = '800 36px system-ui, sans-serif';
  ctx.fillText('считаем места', w / 2, h - 93);
  paintScan(ctx, w, h);
};

const ensureScene = async () => {
  const token = ++sceneToken;
  await nextTick();
  const canvas = canvasEl.value;
  if (!canvas || token !== sceneToken) return;

  const THREE = await import('three');
  if (token !== sceneToken || !canvasEl.value) return;

  let renderer: import('three').WebGLRenderer;
  try {
    renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: true,
      alpha: false,
      powerPreference: 'high-performance',
      stencil: false,
    });
  } catch (err) {
    console.error('[studio] webgl unavailable', err);
    return;
  }
  if (!renderer.getContext()) {
    console.error('[studio] webgl context missing');
    return;
  }

  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.12;

  const scene = new THREE.Scene();
  scene.background = new THREE.Color('#12183a');
  const camera = new THREE.PerspectiveCamera(36, 1, 0.1, 40);
  const trash: { dispose: () => void }[] = [];
  const track = <T extends { dispose: () => void }>(item: T) => {
    trash.push(item);
    return item;
  };

  scene.add(new THREE.HemisphereLight(0xdbe7ff, 0x1a1028, 1.6));
  const key = new THREE.DirectionalLight(0xfff4dc, 3.2);
  key.position.set(-2.5, 8, 7);
  scene.add(key);
  const fill = new THREE.DirectionalLight(0x9ec5ff, 1.5);
  fill.position.set(6, 3, 4);
  scene.add(fill);

  const floor = new THREE.Mesh(
    track(new THREE.CircleGeometry(14, 48)),
    track(new THREE.MeshStandardMaterial({ color: 0x161226, roughness: 0.92 })),
  );
  floor.rotation.x = -Math.PI / 2;
  scene.add(floor);

  const wallCanvas = document.createElement('canvas');
  wallCanvas.width = 8;
  wallCanvas.height = 128;
  const wallCtx = wallCanvas.getContext('2d');
  if (wallCtx) {
    const grd = wallCtx.createLinearGradient(0, 0, 0, 128);
    grd.addColorStop(0, '#2a3d86');
    grd.addColorStop(0.55, '#141833');
    grd.addColorStop(1, '#0a0816');
    wallCtx.fillStyle = grd;
    wallCtx.fillRect(0, 0, 8, 128);
  }
  const wallTex = track(new THREE.CanvasTexture(wallCanvas));
  wallTex.colorSpace = THREE.SRGBColorSpace;
  const wall = new THREE.Mesh(
    track(new THREE.PlaneGeometry(22, 10)),
    track(new THREE.MeshBasicMaterial({ map: wallTex })),
  );
  wall.position.set(0, 4.2, -3.2);
  scene.add(wall);

  type Tv = {
    group: import('three').Group;
    canvas: HTMLCanvasElement;
    ctx: CanvasRenderingContext2D;
    tex: import('three').CanvasTexture;
    role: 'question' | 'score';
    yaw: number;
  };

  const makeTv = (role: 'question' | 'score', x: number, color: number, sideColor: number, label: string): Tv => {
    const group = new THREE.Group();
    group.position.set(x, TV_Y, 0);
    group.rotation.x = TV_PITCH;
    scene.add(group);

    const w = 2.55;
    const h = 1.62;
    const d = TV_DEPTH;
    const plastic = (c: number, rough = 0.45) => track(new THREE.MeshStandardMaterial({
      color: c,
      roughness: rough,
      metalness: 0.06,
    }));
    const body = new THREE.Mesh(
      track(new THREE.BoxGeometry(w, h, d)),
      [plastic(sideColor, 0.52), plastic(sideColor, 0.52), plastic(color, 0.34), plastic(sideColor), plastic(color, 0.4), plastic(0x140c18, 0.75)],
    );
    group.add(body);

    const bezel = new THREE.Mesh(
      track(new THREE.PlaneGeometry(w * 0.84, h * 0.76)),
      track(new THREE.MeshBasicMaterial({ color: 0x07060c })),
    );
    bezel.position.z = d / 2 + 0.012;
    group.add(bezel);

    const screenCanvas = document.createElement('canvas');
    screenCanvas.width = 1024;
    screenCanvas.height = 576;
    const ctx = screenCanvas.getContext('2d');
    if (!ctx) throw new Error('2d context missing');
    const tex = track(new THREE.CanvasTexture(screenCanvas));
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 4;
    const screen = new THREE.Mesh(
      track(new THREE.PlaneGeometry(w * 0.76, h * 0.68)),
      track(new THREE.MeshBasicMaterial({ map: tex, toneMapped: false })),
    );
    screen.position.z = d / 2 + 0.03;
    group.add(screen);

    const knob = new THREE.Mesh(
      track(new THREE.CylinderGeometry(0.16, 0.18, 0.12, 20)),
      track(new THREE.MeshStandardMaterial({ color: 0xe8e8ee, roughness: 0.28, metalness: 0.55 })),
    );
    knob.rotation.z = Math.PI / 2;
    knob.position.set(w / 2 + 0.04, -0.05, d * 0.12);
    group.add(knob);

    const antennaGeo = track(new THREE.CylinderGeometry(0.025, 0.025, 0.55, 8));
    const antennaMat = track(new THREE.MeshStandardMaterial({ color: 0xd5d5de, metalness: 0.6, roughness: 0.3 }));
    [-0.55, 0.55].forEach((side, i) => {
      const rod = new THREE.Mesh(antennaGeo, antennaMat);
      rod.position.set(side, h / 2 + 0.22, 0);
      rod.rotation.z = i === 0 ? 0.45 : -0.45;
      group.add(rod);
    });

    const labelCanvas = document.createElement('canvas');
    labelCanvas.width = 512;
    labelCanvas.height = 128;
    const lctx = labelCanvas.getContext('2d');
    if (lctx) {
      lctx.fillStyle = '#111';
      lctx.fillRect(0, 0, 512, 128);
      lctx.fillStyle = '#fde047';
      lctx.font = '800 64px system-ui, sans-serif';
      lctx.textAlign = 'center';
      lctx.textBaseline = 'middle';
      lctx.fillText(label, 256, 64);
    }
    const labelTex = track(new THREE.CanvasTexture(labelCanvas));
    labelTex.colorSpace = THREE.SRGBColorSpace;
    const badge = new THREE.Mesh(
      track(new THREE.PlaneGeometry(1.35, 0.34)),
      track(new THREE.MeshBasicMaterial({ map: labelTex, toneMapped: false })),
    );
    badge.position.y = h / 2 + 0.62;
    group.add(badge);

    const legGeo = track(new THREE.BoxGeometry(0.09, 0.62, 0.09));
    const legMat = track(new THREE.MeshStandardMaterial({ color: 0x111827, roughness: 0.6 }));
    [[-0.62, -1.12], [0.62, -1.12]].forEach(([lx, ly]) => {
      const leg = new THREE.Mesh(legGeo, legMat);
      leg.position.set(lx, ly, 0);
      group.add(leg);
    });
    const shelf = new THREE.Mesh(
      track(new THREE.BoxGeometry(1.7, 0.1, 0.72)),
      legMat,
    );
    shelf.position.y = -0.95;
    group.add(shelf);

    const shadow = new THREE.Mesh(
      track(new THREE.CircleGeometry(1.35, 24)),
      track(new THREE.MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.38, depthWrite: false })),
    );
    shadow.rotation.x = -Math.PI / 2;
    shadow.position.set(x, 0.02, 0.2);
    scene.add(shadow);

    return { group, canvas: screenCanvas, ctx, tex, role, yaw: 0 };
  };

  const tv1 = makeTv('question', -TV_X, 0xfacc15, 0x854d0e, 'ВОПРОСЫ');
  const tv2 = makeTv('score', TV_X, 0x3b82f6, 0x172554, 'ОЧКИ');

  const camTarget = new THREE.Vector3();
  const lookTarget = new THREE.Vector3();
  const look = new THREE.Vector3();
  let yaw1 = 0;
  let yaw2 = 0;
  let pitch1 = TV_PITCH;
  let pitch2 = TV_PITCH;
  let glitchAt = 0;

  const paint = () => {
    const popRaw = scoreTease.value ? Math.min(1, (performance.now() - teaseAt) / 420) : 1;
    const pop = 1 - (1 - popRaw) ** 3;
    const showDigits = scoreTease.value || props.mode === 'results_to_question';
    paintQuestion(tv1.ctx, tv1.canvas.width, tv1.canvas.height, tv1Power.value);
    paintScore(tv2.ctx, tv2.canvas.width, tv2.canvas.height, showDigits, scoreTease.value ? pop : 1);
    tv1.tex.needsUpdate = true;
    tv2.tex.needsUpdate = true;
  };
  requestPaint = paint;

  const applyPose = (snap: boolean) => {
    const pose = poseFor(localPhase.value, props.mode);
    camTarget.set(...pose.pos);
    lookTarget.set(...pose.look);
    if (snap) {
      camera.position.copy(camTarget);
      look.copy(lookTarget);
      yaw1 = pose.yaw1;
      yaw2 = pose.yaw2;
      pitch1 = pose.pitch1;
      pitch2 = pose.pitch2;
      tv1.group.rotation.y = yaw1;
      tv2.group.rotation.y = yaw2;
      tv1.group.rotation.x = pitch1;
      tv2.group.rotation.x = pitch2;
      camera.lookAt(look);
    }
    paint();
  };

  const resize = () => {
    const w = canvas.clientWidth || window.innerWidth;
    const h = canvas.clientHeight || window.innerHeight;
    if (!w || !h) return;
    const dpr = Math.min(window.devicePixelRatio || 1, w > 1600 ? 1600 / w : 1.35);
    renderer.setPixelRatio(dpr);
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
  };

  resize();
  applyPose(true);
  const observer = new ResizeObserver(resize);
  observer.observe(canvas.parentElement || canvas);

  let raf = 0;
  let last = performance.now();
  const tick = (now: number) => {
    raf = requestAnimationFrame(tick);
    const dt = Math.min(0.05, (now - last) / 1000);
    last = now;
    const pose = poseFor(localPhase.value, props.mode);
    const locked = localPhase.value === 'monitor_ignite' || localPhase.value === 'finished';
    const lambda = localPhase.value === 'camera_pushin' || locked ? 8 : 2.8;
    const k = locked ? 1 : 1 - Math.exp(-lambda * dt);
    camTarget.set(...pose.pos);
    lookTarget.set(...pose.look);
    camera.position.lerp(camTarget, k);
    look.lerp(lookTarget, k);
    yaw1 += (pose.yaw1 - yaw1) * k;
    yaw2 += (pose.yaw2 - yaw2) * k;
    pitch1 += (pose.pitch1 - pitch1) * k;
    pitch2 += (pose.pitch2 - pitch2) * k;
    tv1.group.rotation.y = yaw1;
    tv2.group.rotation.y = yaw2;
    tv1.group.rotation.x = pitch1;
    tv2.group.rotation.x = pitch2;

    let sx = 0;
    let sy = 0;
    if (localPhase.value === 'glitch_collapse') {
      sx = Math.sin(now * 0.05) * 0.035;
      sy = Math.cos(now * 0.04) * 0.02;
      camera.position.x += sx;
      camera.position.y += sy;
      if (tv1Power.value === 'glitch' && now - glitchAt > 70) {
        glitchAt = now;
        paint();
      }
    }
    if (scoreTease.value && now - teaseAt < 460) paint();

    camera.lookAt(look);
    renderer.render(scene, camera);
    if (sx || sy) {
      camera.position.x -= sx;
      camera.position.y -= sy;
    }
  };
  raf = requestAnimationFrame(tick);

  disposeScene = () => {
    requestPaint = null;
    cancelAnimationFrame(raf);
    observer.disconnect();
    trash.forEach((item) => item.dispose());
    renderer.dispose();
    renderer.forceContextLoss();
    disposeScene = null;
  };
};

watch(
  () => props.active,
  (isActive) => {
    if (isActive) {
      if (props.mode === 'question_to_results') runQuestionToResults();
      else runResultsToQuestion();
      void ensureScene();
    } else {
      clearTimers();
      sceneToken += 1;
      disposeScene?.();
      localPhase.value = 'idle';
    }
  },
  { immediate: true },
);

watch([localPhase, scoreTease, tv1Power, tv2Power, () => props.questionText, () => props.questionCategory], () => {
  requestPaint?.();
});

onMounted(() => {
  if (import.meta.client) void import('three');
});

onUnmounted(() => {
  clearTimers();
  sceneToken += 1;
  disposeScene?.();
});
</script>

<template>
  <div v-if="active && localPhase !== 'idle'" class="studio-gl">
    <canvas ref="canvasEl" />
    <div v-if="localPhase === 'monitor_ignite'" class="studio-gl-flare" />
  </div>
</template>

<style scoped>
.studio-gl {
  position: fixed;
  inset: 0;
  z-index: 120;
  overflow: hidden;
  pointer-events: none;
  background: #0a0816;
}

.studio-gl canvas {
  display: block;
  width: 100%;
  height: 100%;
}

.studio-gl-flare {
  position: absolute;
  inset: 0;
  background: radial-gradient(circle, rgba(255, 255, 255, 0.95), rgba(255, 255, 255, 0) 68%);
  animation: studio-flare 0.48s ease-out forwards;
}

@keyframes studio-flare {
  from { opacity: 1; }
  to { opacity: 0; }
}
</style>
