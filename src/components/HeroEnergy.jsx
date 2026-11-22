import { useEffect, useRef } from 'react';

// Централизованная конфигурация анимации электрического поля QUATATHON
const CONFIG = {
  // Количество частиц по ширине экрана
  particles: {
    desktop: 700,
    tablet: 300, // ширина < 768 px
    mobile: 180, // ширина < 480 px
    tabletBreakpoint: 768,
    mobileBreakpoint: 480,
    minCount: 90,
  },

  // Цвета и вероятности появления частиц (в сумме 1.0)
  colors: [
    { hex: '#A78BFA', weight: 0.7 }, // основной светло-фиолетовый
    { hex: '#7C3AED', weight: 0.25 }, // глубокий фиолетовый из логотипа
    { hex: '#F5C451', weight: 0.05 }, // редкие золотые искры
  ],

  // Параметры дрейфа частиц (Слой 1)
  drift: {
    speedMin: 0.3, // минимальная скорость (px/кадр при 60 FPS)
    speedMax: 0.8, // максимальная скорость (px/кадр при 60 FPS)
    lineWidthMin: 0.6,
    lineWidthMax: 1.2,
    alphaMin: 0.03,
    alphaMax: 0.07,
    noiseScale: 0.0024, // масштаб поля направлений (curl-noise)
    timeSpeed: 0.00012, // скорость плавного изменения поля во времени
    trailDecay: 0.022, // скорость растворения следов (destination-out)
  },

  // Параметры накопления заряда и разрядов (Слой 2)
  discharge: {
    intervalMinMs: 4000, // минимальная пауза между разрядами (мс)
    intervalMaxMs: 9000, // максимальная пауза между разрядами (мс)
    chargeMinMs: 1200, // длительность накопления узла (мс)
    chargeMaxMs: 2000,
    boltDurationMinMs: 300, // длительность жизни молнии (мс)
    boltDurationMaxMs: 500,
    flashPeakMs: 120, // яркая фаза вспышки в начале разряда (мс)
    attractMin: 60, // минимум стягиваемых частиц
    attractMax: 120, // максимум стягиваемых частиц
    segmentsMin: 6, // число сегментов ломаной молнии
    segmentsMax: 12,
    boltLengthMinRatio: 0.16, // длина молнии относительно ширины Hero
    boltLengthMaxRatio: 0.34,
    centerBandDim: 0.45, // ослабление яркости молнии в центральной текстовой полосе
    glowColor: '#7C3AED',
    glowAlpha: 0.15,
    midColor: '#F5C451',
    midAlpha: 0.6,
    coreColor: '#FFFFFF',
    coreAlpha: 0.95,
    coreWidthMin: 1.5,
    coreWidthMax: 2.5,
  },

  // Реакция на курсор (Слой 3, только десктоп)
  pointer: {
    magnetRadius: 140, // радиус притяжения частиц (px)
    magnetStrength: 0.045, // сила мягкого отклонения к курсору
    sparkCooldownMs: 1500, // минимальный интервал между искрами от движения (мс)
    sparkCountMin: 3,
    sparkCountMax: 5,
    sparkLengthMin: 20,
    sparkLengthMax: 40,
    sparkLifeMs: 280,
    clickBoltSegmentsMin: 5,
    clickBoltSegmentsMax: 8,
    clickBoltLengthMin: 95,
    clickBoltLengthMax: 170,
  },

  // Производительность и адаптация FPS
  performance: {
    maxDpr: 2,
    fpsSampleSize: 45,
    fpsThreshold: 45, // порог просадки FPS
    fpsReduceFactor: 0.7, // уменьшение числа частиц на 30%
    fpsAdjustCooldownMs: 2500,
  },
};

function rand(min, max) {
  return min + Math.random() * (max - min);
}

function randInt(min, max) {
  return Math.floor(rand(min, max + 1));
}

function pickParticleColor() {
  const roll = Math.random();
  let acc = 0;
  for (const item of CONFIG.colors) {
    acc += item.weight;
    if (roll <= acc) return item.hex;
  }
  return CONFIG.colors[0].hex;
}

// Самописный 2D-шум Перлина (без сторонних библиотек и без глобального состояния)
function createPerlin2D(seed = 1337) {
  const perm = new Uint8Array(512);
  const p = new Uint8Array(256);
  for (let i = 0; i < 256; i += 1) p[i] = i;

  let s = seed >>> 0;
  for (let i = 255; i > 0; i -= 1) {
    s = (s * 1664525 + 1013904223) >>> 0;
    const j = s % (i + 1);
    const tmp = p[i];
    p[i] = p[j];
    p[j] = tmp;
  }
  for (let i = 0; i < 512; i += 1) perm[i] = p[i & 255];

  const grad2 = [
    [1, 1], [-1, 1], [1, -1], [-1, -1],
    [1, 0], [-1, 0], [0, 1], [0, -1],
  ];

  const fade = (t) => t * t * t * (t * (t * 6 - 15) + 10);
  const lerp = (a, b, t) => a + t * (b - a);

  return function noise2D(x, y) {
    const xi = Math.floor(x) & 255;
    const yi = Math.floor(y) & 255;
    const xf = x - Math.floor(x);
    const yf = y - Math.floor(y);

    const u = fade(xf);
    const v = fade(yf);

    const aa = perm[perm[xi] + yi] & 7;
    const ab = perm[perm[xi] + yi + 1] & 7;
    const ba = perm[perm[xi + 1] + yi] & 7;
    const bb = perm[perm[xi + 1] + yi + 1] & 7;

    const dot = (g, dx, dy) => grad2[g][0] * dx + grad2[g][1] * dy;

    const x1 = lerp(dot(aa, xf, yf), dot(ba, xf - 1, yf), u);
    const x2 = lerp(dot(ab, xf, yf - 1), dot(bb, xf - 1, yf - 1), u);
    return lerp(x1, x2, v);
  };
}

// Симуляция бездивергентного curl-noise для плавных силовых линий поля
function curlField(noise2D, x, y, t) {
  const eps = 0.015;
  const nx = x * CONFIG.drift.noiseScale;
  const ny = y * CONFIG.drift.noiseScale;

  const n1 = noise2D(nx, ny + eps + t);
  const n2 = noise2D(nx, ny - eps + t);
  const n3 = noise2D(nx + eps + t * 0.7, ny);
  const n4 = noise2D(nx - eps + t * 0.7, ny);

  const dx = (n1 - n2) / (2 * eps);
  const dy = -(n3 - n4) / (2 * eps);
  const len = Math.hypot(dx, dy) || 1;
  return [dx / len, dy / len];
}

function targetParticleCount(width) {
  if (width < CONFIG.particles.mobileBreakpoint) return CONFIG.particles.mobile;
  if (width < CONFIG.particles.tabletBreakpoint) return CONFIG.particles.tablet;
  return CONFIG.particles.desktop;
}

// Генерация ломаной линии молнии (преимущественно горизонтальное направление)
function buildLightningPoints(startX, startY, width, height, isMini = false) {
  const segs = isMini
    ? randInt(CONFIG.pointer.clickBoltSegmentsMin, CONFIG.pointer.clickBoltSegmentsMax)
    : randInt(CONFIG.discharge.segmentsMin, CONFIG.discharge.segmentsMax);

  const length = isMini
    ? rand(CONFIG.pointer.clickBoltLengthMin, CONFIG.pointer.clickBoltLengthMax)
    : rand(width * CONFIG.discharge.boltLengthMinRatio, width * CONFIG.discharge.boltLengthMaxRatio);

  // Горизонтальный вектор влево или вправо (не вертикально вниз)
  const dirX = startX > width * 0.5 ? -1 : 1;
  const baseAngle = dirX > 0 ? rand(-0.36, 0.36) : Math.PI + rand(-0.36, 0.36);

  const endX = Math.max(16, Math.min(width - 16, startX + Math.cos(baseAngle) * length));
  const endY = Math.max(18, Math.min(height - 18, startY + Math.sin(baseAngle) * length));

  const dx = endX - startX;
  const dy = endY - startY;
  const dist = Math.hypot(dx, dy) || 1;
  const perpX = -dy / dist;
  const perpY = dx / dist;

  const points = [{ x: startX, y: startY }];
  const maxJitter = isMini ? 16 : 26;

  for (let i = 1; i < segs; i += 1) {
    const frac = i / segs;
    const envelope = Math.sin(frac * Math.PI);
    const offset = rand(-maxJitter, maxJitter) * envelope;
    points.push({
      x: startX + dx * frac + perpX * offset,
      y: startY + dy * frac + perpY * offset,
    });
  }
  points.push({ x: endX, y: endY });

  return points;
}

function drawPolyline(ctx, points) {
  ctx.beginPath();
  ctx.moveTo(points[0].x, points[0].y);
  for (let i = 1; i < points.length; i += 1) {
    ctx.lineTo(points[i].x, points[i].y);
  }
  ctx.stroke();
}

export default function HeroEnergy() {
  const canvasRef = useRef(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return undefined;

    const ctx = canvas.getContext ? canvas.getContext('2d') : null;
    if (!ctx) return undefined;

    const heroEl = canvas.parentElement;
    const reducedMotionQuery = window.matchMedia?.('(prefers-reduced-motion: reduce)');
    let reducedMotion = Boolean(reducedMotionQuery?.matches);

    const isTouchDevice = Boolean(
      window.matchMedia?.('(pointer: coarse)').matches
      || ('ontouchstart' in window && navigator.maxTouchPoints > 0),
    );

    const noise2D = createPerlin2D(2026);

    // Буфер для плавного растворения тонких следов частиц без заливки фона
    const trailCanvas = document.createElement('canvas');
    const trailCtx = trailCanvas.getContext('2d');

    let width = 0;
    let height = 0;
    let dpr = 1;
    let rafId = 0;
    let isVisible = true;
    let isDocumentVisible = !document.hidden;
    let lastFrameTime = 0;
    let simTime = 0;

    // Состояние частиц
    let particles = [];
    let fpsFrames = 0;
    let fpsAccumMs = 0;
    let lastFpsAdjust = 0;
    let speedFactor = 1;

    // Состояние цикла накопления заряда и разряда (не более 1 молнии одновременно)
    const cycle = {
      phase: 'idle', // 'idle' | 'charging' | 'discharging'
      elapsed: 0,
      duration: rand(CONFIG.discharge.intervalMinMs, CONFIG.discharge.intervalMaxMs),
      nodeX: 0,
      nodeY: 0,
      attracted: new Set(),
      boltPoints: [],
      boltCoreWidth: 2,
      boltIsMini: false,
      boltDimFactor: 1,
    };

    // Состояние указателя и коротких искр (Слой 3)
    const pointer = {
      active: false,
      x: 0,
      y: 0,
      lastSparkAt: 0,
      sparks: [],
    };

    const createParticle = (w, h) => {
      const x = Math.random() * w;
      const y = Math.random() * h;
      return {
        x,
        y,
        px: x,
        py: y,
        vx: 0,
        vy: 0,
        speed: rand(CONFIG.drift.speedMin, CONFIG.drift.speedMax),
        lineWidth: rand(CONFIG.drift.lineWidthMin, CONFIG.drift.lineWidthMax),
        alpha: rand(CONFIG.drift.alphaMin, CONFIG.drift.alphaMax),
        color: pickParticleColor(),
        scatterMs: 0,
      };
    };

    const syncParticleCount = (desired) => {
      const clamped = Math.max(CONFIG.particles.minCount, Math.round(desired));
      if (particles.length > clamped) {
        particles.length = clamped;
        cycle.attracted.clear();
      } else {
        while (particles.length < clamped) {
          particles.push(createParticle(width || 800, height || 500));
        }
      }
    };

    const drawReducedMotionStatic = () => {
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, width, height);

      // Статичное мягкое поле без вспышек и движения
      const grad = ctx.createRadialGradient(
        width * 0.5,
        height * 0.25,
        10,
        width * 0.5,
        height * 0.45,
        Math.max(width, height) * 0.72,
      );
      grad.addColorStop(0, 'rgba(124, 58, 237, 0.20)');
      grad.addColorStop(0.55, 'rgba(11, 17, 64, 0.12)');
      grad.addColorStop(1, 'rgba(5, 10, 36, 0)');
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, width, height);
    };

    const resize = () => {
      const rect = (heroEl || canvas).getBoundingClientRect();
      const nextW = Math.max(1, Math.round(rect.width));
      const nextH = Math.max(1, Math.round(rect.height));
      const nextDpr = Math.min(window.devicePixelRatio || 1, CONFIG.performance.maxDpr);

      if (nextW === width && nextH === height && nextDpr === dpr) return;

      width = nextW;
      height = nextH;
      dpr = nextDpr;

      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(height * dpr);
      trailCanvas.width = canvas.width;
      trailCanvas.height = canvas.height;

      if (trailCtx) {
        trailCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
        trailCtx.clearRect(0, 0, width, height);
      }

      if (reducedMotion) {
        drawReducedMotionStatic();
      } else {
        syncParticleCount(targetParticleCount(width));
      }
    };

    const pickNodePosition = () => {
      // Верхняя половина Hero, преимущественно вне центральной полосы заголовка
      const useUpperBand = Math.random() < 0.55;
      if (useUpperBand) {
        return {
          x: rand(width * 0.12, width * 0.88),
          y: rand(height * 0.08, height * 0.22),
        };
      }
      const leftSide = Math.random() < 0.5;
      return {
        x: leftSide ? rand(width * 0.07, width * 0.22) : rand(width * 0.78, width * 0.93),
        y: rand(height * 0.16, height * 0.46),
      };
    };

    const computeCenterDimFactor = (points) => {
      // Если молния проходит через центральную полосу текста, снижаем яркость
      let insideCount = 0;
      for (const pt of points) {
        const inX = pt.x > width * 0.24 && pt.x < width * 0.76;
        const inY = pt.y > height * 0.22 && pt.y < height * 0.76;
        if (inX && inY) insideCount += 1;
      }
      return insideCount > 0 ? CONFIG.discharge.centerBandDim : 1;
    };

    const startChargeCycle = () => {
      const pos = pickNodePosition();
      cycle.phase = 'charging';
      cycle.elapsed = 0;
      cycle.duration = rand(CONFIG.discharge.chargeMinMs, CONFIG.discharge.chargeMaxMs);
      cycle.nodeX = pos.x;
      cycle.nodeY = pos.y;
      cycle.attracted.clear();

      const desiredAttract = Math.min(
        Math.floor(particles.length * 0.45),
        randInt(CONFIG.discharge.attractMin, CONFIG.discharge.attractMax),
      );

      // Выбираем ближайшие частицы к узлу для спирального стягивания
      const scored = particles.map((p, idx) => ({
        idx,
        d2: (p.x - pos.x) ** 2 + (p.y - pos.y) ** 2,
      }));
      scored.sort((a, b) => a.d2 - b.d2);
      for (let i = 0; i < desiredAttract; i += 1) {
        cycle.attracted.add(scored[i].idx);
      }
    };

    const triggerDischarge = (originX, originY, isMini = false) => {
      cycle.phase = 'discharging';
      cycle.elapsed = 0;
      cycle.duration = isMini
        ? rand(260, 380)
        : rand(CONFIG.discharge.boltDurationMinMs, CONFIG.discharge.boltDurationMaxMs);
      cycle.nodeX = originX;
      cycle.nodeY = originY;
      cycle.boltIsMini = isMini;
      cycle.boltPoints = buildLightningPoints(originX, originY, width, height, isMini);
      cycle.boltCoreWidth = isMini
        ? 1.5
        : rand(CONFIG.discharge.coreWidthMin, CONFIG.discharge.coreWidthMax);
      cycle.boltDimFactor = computeCenterDimFactor(cycle.boltPoints);

      // Разлёт стянутых частиц в стороны после разряда
      for (const idx of cycle.attracted) {
        const p = particles[idx];
        if (!p) continue;
        const angle = Math.atan2(p.y - originY, p.x - originX) + rand(-0.4, 0.4);
        const impulse = rand(1.4, 3.0);
        p.vx = Math.cos(angle) * impulse;
        p.vy = Math.sin(angle) * impulse;
        p.scatterMs = rand(450, 850);
      }
      cycle.attracted.clear();
    };

    const drawLightningBolt = (intensity) => {
      if (cycle.boltPoints.length < 2 || intensity <= 0) return;

      const scale = (cycle.boltIsMini ? 0.72 : 1) * cycle.boltDimFactor * intensity;
      ctx.save();
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';

      // Слой 1: широкое фиолетовое свечение
      ctx.globalAlpha = CONFIG.discharge.glowAlpha * scale;
      ctx.strokeStyle = CONFIG.discharge.glowColor;
      ctx.lineWidth = cycle.boltIsMini ? 5.5 : 8;
      ctx.shadowColor = CONFIG.discharge.glowColor;
      ctx.shadowBlur = 22;
      drawPolyline(ctx, cycle.boltPoints);

      // Слой 2: золотая дуга
      ctx.globalAlpha = CONFIG.discharge.midAlpha * scale;
      ctx.strokeStyle = CONFIG.discharge.midColor;
      ctx.lineWidth = cycle.boltIsMini ? 2.4 : 3.4;
      ctx.shadowColor = CONFIG.discharge.midColor;
      ctx.shadowBlur = 10;
      drawPolyline(ctx, cycle.boltPoints);

      // Слой 3: белое ядро
      ctx.globalAlpha = CONFIG.discharge.coreAlpha * scale;
      ctx.strokeStyle = CONFIG.discharge.coreColor;
      ctx.lineWidth = cycle.boltCoreWidth;
      ctx.shadowBlur = 0;
      drawPolyline(ctx, cycle.boltPoints);

      ctx.restore();
    };

    const drawChargeNode = (progress) => {
      const radius = 26 + progress * 44;
      const peakAlpha = 0.08 + progress * 0.24;

      ctx.save();
      const grad = ctx.createRadialGradient(
        cycle.nodeX,
        cycle.nodeY,
        1,
        cycle.nodeX,
        cycle.nodeY,
        radius,
      );
      grad.addColorStop(0, `rgba(167, 139, 250, ${peakAlpha.toFixed(3)})`);
      grad.addColorStop(0.45, `rgba(124, 58, 237, ${(peakAlpha * 0.45).toFixed(3)})`);
      grad.addColorStop(1, 'rgba(124, 58, 237, 0)');
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.arc(cycle.nodeX, cycle.nodeY, radius, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    };

    const drawPointerSparks = (dt) => {
      if (!pointer.sparks.length) return;
      ctx.save();
      ctx.lineCap = 'round';
      for (let i = pointer.sparks.length - 1; i >= 0; i -= 1) {
        const sp = pointer.sparks[i];
        sp.age += dt;
        if (sp.age >= sp.life) {
          pointer.sparks.splice(i, 1);
          continue;
        }
        const progress = sp.age / sp.life;
        const alpha = (1 - progress) * 0.55;
        const headFrac = Math.min(1, progress * 1.4);
        const tailFrac = Math.max(0, progress * 0.9 - 0.15);

        const x1 = sp.x + Math.cos(sp.angle) * sp.len * tailFrac;
        const y1 = sp.y + Math.sin(sp.angle) * sp.len * tailFrac;
        const x2 = sp.x + Math.cos(sp.angle) * sp.len * headFrac;
        const y2 = sp.y + Math.sin(sp.angle) * sp.len * headFrac;

        ctx.globalAlpha = alpha;
        ctx.strokeStyle = sp.color;
        ctx.lineWidth = 1.25;
        ctx.beginPath();
        ctx.moveTo(x1, y1);
        ctx.lineTo(x2, y2);
        ctx.stroke();
      }
      ctx.restore();
    };

    const step = (now) => {
      if (!isVisible || !isDocumentVisible || reducedMotion) {
        rafId = 0;
        return;
      }

      rafId = requestAnimationFrame(step);

      if (!lastFrameTime) {
        lastFrameTime = now;
        return;
      }

      const rawDt = now - lastFrameTime;
      lastFrameTime = now;
      // Ограничиваем шаг времени, чтобы после возврата из паузы не было скачков
      const dt = Math.min(rawDt, 50);
      const dtScale = dt / 16.667;
      simTime += dt * CONFIG.drift.timeSpeed;

      // Мониторинг FPS и автоматическое снижение частиц на 30% при < 45 FPS
      fpsFrames += 1;
      fpsAccumMs += rawDt;
      if (fpsFrames >= CONFIG.performance.fpsSampleSize) {
        const avgFps = (fpsFrames * 1000) / Math.max(1, fpsAccumMs);
        if (
          avgFps < CONFIG.performance.fpsThreshold
          && now - lastFpsAdjust > CONFIG.performance.fpsAdjustCooldownMs
        ) {
          lastFpsAdjust = now;
          syncParticleCount(particles.length * CONFIG.performance.fpsReduceFactor);
          speedFactor = Math.max(0.65, speedFactor * 0.9);
        }
        fpsFrames = 0;
        fpsAccumMs = 0;
      }

      // Обновляем состояние цикла накопления и разряда (Слой 2)
      cycle.elapsed += dt;
      if (cycle.phase === 'idle' && cycle.elapsed >= cycle.duration) {
        startChargeCycle();
      } else if (cycle.phase === 'charging' && cycle.elapsed >= cycle.duration) {
        triggerDischarge(cycle.nodeX, cycle.nodeY, false);
      } else if (cycle.phase === 'discharging' && cycle.elapsed >= cycle.duration) {
        cycle.phase = 'idle';
        cycle.elapsed = 0;
        cycle.duration = rand(CONFIG.discharge.intervalMinMs, CONFIG.discharge.intervalMaxMs);
        cycle.boltPoints = [];
      }

      // Плавное растворение следов на буфере без заливки фона
      if (trailCtx) {
        const scaledDecay = Math.min(0.08, CONFIG.drift.trailDecay * dtScale);
        trailCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
        trailCtx.globalCompositeOperation = 'destination-out';
        trailCtx.fillStyle = `rgba(0, 0, 0, ${scaledDecay.toFixed(4)})`;
        trailCtx.fillRect(0, 0, width, height);
        trailCtx.globalCompositeOperation = 'source-over';
        trailCtx.lineCap = 'round';
      }

      // Слой 1: обновление частиц и отрисовка тонких следов
      const magR2 = CONFIG.pointer.magnetRadius ** 2;
      for (let i = 0; i < particles.length; i += 1) {
        const p = particles[i];
        p.px = p.x;
        p.py = p.y;

        const [fx, fy] = curlField(noise2D, p.x, p.y, simTime);
        let moveX = fx * p.speed * speedFactor * dtScale;
        let moveY = fy * p.speed * speedFactor * dtScale;

        // После разряда частицы плавно разлетаются и возвращаются в дрейф
        if (p.scatterMs > 0) {
          p.scatterMs = Math.max(0, p.scatterMs - dt);
          moveX += p.vx * dtScale;
          p.vx *= 0.94;
          moveY += p.vy * dtScale;
          p.vy *= 0.94;
        }

        // Стягивание по спирали к узлу в фазе накопления заряда
        if (cycle.phase === 'charging' && cycle.attracted.has(i)) {
          const dx = cycle.nodeX - p.x;
          const dy = cycle.nodeY - p.y;
          const dist = Math.hypot(dx, dy) || 1;
          const pull = Math.min(2.4, 0.7 + (cycle.elapsed / cycle.duration) * 1.4);
          // Радиальное притяжение + тангенциальное закручивание по спирали
          const rx = dx / dist;
          const ry = dy / dist;
          const tx = -ry;
          const ty = rx;
          moveX = (rx * 0.76 + tx * 0.52) * pull * dtScale;
          moveY = (ry * 0.76 + ty * 0.52) * pull * dtScale;
        }

        // Слой 3: мягкий магнит курсора (только десктоп)
        if (!isTouchDevice && pointer.active) {
          const dx = pointer.x - p.x;
          const dy = pointer.y - p.y;
          const d2 = dx * dx + dy * dy;
          if (d2 > 16 && d2 < magR2) {
            const dist = Math.sqrt(d2);
            const falloff = 1 - dist / CONFIG.pointer.magnetRadius;
            moveX += (dx / dist) * falloff * CONFIG.pointer.magnetStrength * 14 * dtScale;
            moveY += (dy / dist) * falloff * CONFIG.pointer.magnetStrength * 14 * dtScale;
          }
        }

        p.x += moveX;
        p.y += moveY;

        let wrapped = false;
        if (p.x < 0) {
          p.x += width;
          wrapped = true;
        } else if (p.x > width) {
          p.x -= width;
          wrapped = true;
        }
        if (p.y < 0) {
          p.y += height;
          wrapped = true;
        } else if (p.y > height) {
          p.y -= height;
          wrapped = true;
        }

        if (wrapped) {
          p.px = p.x;
          p.py = p.y;
        } else if (trailCtx) {
          trailCtx.strokeStyle = p.color;
          trailCtx.globalAlpha = p.alpha;
          trailCtx.lineWidth = p.lineWidth;
          trailCtx.beginPath();
          trailCtx.moveTo(p.px, p.py);
          trailCtx.lineTo(p.x, p.y);
          trailCtx.stroke();
        }
      }

      // Композитинг на основной canvas
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, width, height);
      ctx.drawImage(trailCanvas, 0, 0, width, height);

      // Отрисовка фазы накопления или молнии (Слой 2)
      if (cycle.phase === 'charging') {
        drawChargeNode(Math.min(1, cycle.elapsed / cycle.duration));
      } else if (cycle.phase === 'discharging') {
        const peakMs = CONFIG.discharge.flashPeakMs;
        let intensity = 0;
        if (cycle.elapsed <= peakMs) {
          // Яркая вспышка в первые 120 мс
          const up = Math.min(1, cycle.elapsed / 45);
          intensity = 0.8 + 0.2 * up;
        } else {
          // Плавное затухание
          const remain = Math.max(1, cycle.duration - peakMs);
          intensity = Math.max(0, 1 - (cycle.elapsed - peakMs) / remain);
        }
        drawLightningBolt(intensity);
      }

      // Отрисовка коротких искр от курсора (Слой 3)
      if (!isTouchDevice) {
        drawPointerSparks(dt);
      }
    };

    const startLoop = () => {
      if (reducedMotion) {
        drawReducedMotionStatic();
        return;
      }
      if (!rafId && isVisible && isDocumentVisible) {
        lastFrameTime = 0;
        rafId = requestAnimationFrame(step);
      }
    };

    const stopLoop = () => {
      if (rafId) {
        cancelAnimationFrame(rafId);
        rafId = 0;
      }
      lastFrameTime = 0;
    };

    // Обработчики указателя (Слой 3, только десктоп и без reduced-motion)
    const handleMouseMove = (event) => {
      if (isTouchDevice || reducedMotion || !heroEl) return;
      const rect = heroEl.getBoundingClientRect();
      pointer.x = event.clientX - rect.left;
      pointer.y = event.clientY - rect.top;
      pointer.active = true;

      const now = performance.now();
      if (now - pointer.lastSparkAt >= CONFIG.pointer.sparkCooldownMs) {
        pointer.lastSparkAt = now;
        const count = randInt(CONFIG.pointer.sparkCountMin, CONFIG.pointer.sparkCountMax);
        for (let i = 0; i < count; i += 1) {
          pointer.sparks.push({
            x: pointer.x,
            y: pointer.y,
            angle: rand(0, Math.PI * 2),
            len: rand(CONFIG.pointer.sparkLengthMin, CONFIG.pointer.sparkLengthMax),
            age: 0,
            life: CONFIG.pointer.sparkLifeMs,
            color: i === 0 ? '#F5C451' : '#A78BFA',
          });
        }
      }
    };

    const handleMouseLeave = () => {
      pointer.active = false;
    };

    const handleHeroClick = (event) => {
      if (isTouchDevice || reducedMotion || !heroEl) return;
      if (event.target instanceof Element && event.target.closest('a, button, input, select, textarea, [role="button"]')) {
        return;
      }
      // Одновременно на экране не больше одной молнии
      if (cycle.phase === 'discharging') return;

      const rect = heroEl.getBoundingClientRect();
      const clickX = event.clientX - rect.left;
      const clickY = event.clientY - rect.top;
      triggerDischarge(clickX, clickY, true);
    };

    const handleVisibilityChange = () => {
      isDocumentVisible = !document.hidden;
      if (isDocumentVisible) startLoop();
      else stopLoop();
    };

    const handleReducedMotionChange = (event) => {
      reducedMotion = event.matches;
      if (reducedMotion) {
        stopLoop();
        pointer.sparks = [];
        cycle.phase = 'idle';
        cycle.attracted.clear();
        cycle.boltPoints = [];
        drawReducedMotionStatic();
      } else {
        syncParticleCount(targetParticleCount(width));
        startLoop();
      }
    };

    let observerInitialized = false;
    let cancelled = false;
    let idleCallbackId = 0;
    let startTimerId = 0;

    // Наблюдатель видимости Hero в окне браузера и размера Hero
    let intersectionObserver = null;
    let resizeObserver = null;

    const bootEnergy = () => {
      if (cancelled) return;
      resize();
      startLoop();

      if (!observerInitialized) {
        observerInitialized = true;
        if (heroEl && typeof IntersectionObserver !== 'undefined') {
          intersectionObserver = new IntersectionObserver(
            (entries) => {
              isVisible = Boolean(entries[0]?.isIntersecting);
              if (isVisible) startLoop();
              else stopLoop();
            },
            { threshold: 0.01 },
          );
          intersectionObserver.observe(heroEl);
        }

        if (heroEl && typeof ResizeObserver !== 'undefined') {
          resizeObserver = new ResizeObserver(resize);
          resizeObserver.observe(heroEl);
        }
      }
    };

    if (typeof window.requestIdleCallback === 'function') {
      idleCallbackId = window.requestIdleCallback(bootEnergy, { timeout: 500 });
    } else {
      startTimerId = window.setTimeout(bootEnergy, 120);
    }

    window.addEventListener('resize', resize);
    document.addEventListener('visibilitychange', handleVisibilityChange);
    reducedMotionQuery?.addEventListener?.('change', handleReducedMotionChange);

    if (heroEl && !isTouchDevice) {
      heroEl.addEventListener('mousemove', handleMouseMove, { passive: true });
      heroEl.addEventListener('mouseleave', handleMouseLeave);
      heroEl.addEventListener('click', handleHeroClick);
    }

    return () => {
      cancelled = true;
      if (idleCallbackId && typeof window.cancelIdleCallback === 'function') {
        window.cancelIdleCallback(idleCallbackId);
      }
      if (startTimerId) {
        window.clearTimeout(startTimerId);
      }
      stopLoop();
      window.removeEventListener('resize', resize);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      reducedMotionQuery?.removeEventListener?.('change', handleReducedMotionChange);
      if (heroEl && !isTouchDevice) {
        heroEl.removeEventListener('mousemove', handleMouseMove);
        heroEl.removeEventListener('mouseleave', handleMouseLeave);
        heroEl.removeEventListener('click', handleHeroClick);
      }
      intersectionObserver?.disconnect();
      resizeObserver?.disconnect();
    };
  }, []);

  return <canvas ref={canvasRef} className="qt-hero-canvas" aria-hidden="true" />;
}
