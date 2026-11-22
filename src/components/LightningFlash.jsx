import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight, CheckCircle2 } from 'lucide-react';
import { useLanguage } from '../context/LanguageContext';

const FLASH_DURATION_MS = 1200;
const PEAK_END_MS = 150;

function rand(min, max) {
  return min + Math.random() * (max - min);
}

function randInt(min, max) {
  return Math.floor(rand(min, max + 1));
}

function buildMainBolt(width, height) {
  const segments = randInt(8, 12);
  const startX = rand(width * 0.34, width * 0.66);
  const startY = 0;
  const endX = rand(width * 0.25, width * 0.75);
  const endY = height;

  const mainPoints = [{ x: startX, y: startY }];
  for (let i = 1; i < segments; i += 1) {
    const t = i / segments;
    const jitter = Math.sin(t * Math.PI) * Math.min(width * 0.14, 110);
    mainPoints.push({
      x: startX + (endX - startX) * t + rand(-jitter, jitter),
      y: startY + (endY - startY) * t + rand(-14, 14),
    });
  }
  mainPoints.push({ x: endX, y: endY });

  // 2–3 ответвления от основной молнии
  const branchCount = randInt(2, 3);
  const branches = [];
  for (let b = 0; b < branchCount; b += 1) {
    const idx = randInt(2, Math.max(2, mainPoints.length - 3));
    const origin = mainPoints[idx];
    const dirX = b % 2 === 0 ? 1 : -1;
    const branchSegs = randInt(3, 5);
    const branchLen = rand(width * 0.12, width * 0.24);
    const pts = [{ x: origin.x, y: origin.y }];
    for (let s = 1; s <= branchSegs; s += 1) {
      const frac = s / branchSegs;
      pts.push({
        x: origin.x + dirX * branchLen * frac + rand(-18, 18),
        y: origin.y + branchLen * 0.65 * frac + rand(-10, 14),
      });
    }
    branches.push(pts);
  }

  return { mainPoints, branches };
}

function tracePoints(ctx, pts) {
  ctx.beginPath();
  ctx.moveTo(pts[0].x, pts[0].y);
  for (let i = 1; i < pts.length; i += 1) {
    ctx.lineTo(pts[i].x, pts[i].y);
  }
  ctx.stroke();
}

export default function LightningFlash({ needsEmailConfirm = false, onDone }) {
  const { t } = useLanguage();
  const canvasRef = useRef(null);
  const prefersReducedMotion =
    typeof window !== 'undefined'
    && Boolean(window.matchMedia?.('(prefers-reduced-motion: reduce)').matches);

  const [flashDone, setFlashDone] = useState(prefersReducedMotion);

  useEffect(() => {
    if (prefersReducedMotion) return undefined;

    const canvas = canvasRef.current;
    const ctx = canvas?.getContext?.('2d');
    if (!canvas || !ctx) {
      const timer = setTimeout(() => setFlashDone(true), 0);
      return () => clearTimeout(timer);
    }

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const width = window.innerWidth;
    const height = window.innerHeight;
    canvas.width = Math.round(width * dpr);
    canvas.height = Math.round(height * dpr);

    const { mainPoints, branches } = buildMainBolt(width, height);
    const startedAt = performance.now();
    let rafId = 0;

    const draw = (now) => {
      const elapsed = now - startedAt;
      if (elapsed >= FLASH_DURATION_MS) {
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        ctx.clearRect(0, 0, width, height);
        setFlashDone(true);
        return;
      }

      rafId = requestAnimationFrame(draw);

      let intensity = 0;
      if (elapsed <= PEAK_END_MS) {
        intensity = 0.85 + 0.15 * Math.min(1, elapsed / 60);
      } else {
        const fadeProgress = (elapsed - PEAK_END_MS) / (FLASH_DURATION_MS - PEAK_END_MS);
        intensity = Math.max(0, (1 - fadeProgress) ** 1.4);
      }

      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, width, height);

      // База #050A24 + вспышки золотая и фиолетовая
      ctx.fillStyle = '#050A24';
      ctx.globalAlpha = Math.min(1, 0.94 * intensity + 0.15);
      ctx.fillRect(0, 0, width, height);

      // Фиолетовая вспышка rgba(124,58,237,0.4)
      const purpleGrad = ctx.createRadialGradient(
        width * 0.5,
        height * 0.45,
        20,
        width * 0.5,
        height * 0.5,
        Math.max(width, height) * 0.72,
      );
      purpleGrad.addColorStop(0, `rgba(124, 58, 237, ${(0.4 * intensity).toFixed(3)})`);
      purpleGrad.addColorStop(1, 'rgba(124, 58, 237, 0)');
      ctx.globalAlpha = 1;
      ctx.fillStyle = purpleGrad;
      ctx.fillRect(0, 0, width, height);

      // Золотая вспышка rgba(245,196,81,0.35)
      const goldGrad = ctx.createRadialGradient(
        mainPoints[Math.floor(mainPoints.length / 2)].x,
        height * 0.4,
        10,
        width * 0.5,
        height * 0.4,
        Math.max(width, height) * 0.52,
      );
      goldGrad.addColorStop(0, `rgba(245, 196, 81, ${(0.35 * intensity).toFixed(3)})`);
      goldGrad.addColorStop(1, 'rgba(245, 196, 81, 0)');
      ctx.fillStyle = goldGrad;
      ctx.fillRect(0, 0, width, height);

      const drawBoltGroup = (pts, isBranch) => {
        ctx.save();
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';

        // Слой 1: свечение #7C3AED (blur 12px)
        ctx.strokeStyle = '#7C3AED';
        ctx.shadowColor = '#7C3AED';
        ctx.shadowBlur = 12;
        ctx.lineWidth = isBranch ? 5 : 9;
        ctx.globalAlpha = (isBranch ? 0.55 : 0.85) * intensity;
        tracePoints(ctx, pts);

        // Слой 2: жёлтый #F5C451
        ctx.strokeStyle = '#F5C451';
        ctx.shadowColor = '#F5C451';
        ctx.shadowBlur = 8;
        ctx.lineWidth = isBranch ? 2.4 : 4.2;
        ctx.globalAlpha = (isBranch ? 0.7 : 0.92) * intensity;
        tracePoints(ctx, pts);

        // Слой 3: белое ядро #FFFFFF
        ctx.strokeStyle = '#FFFFFF';
        ctx.shadowBlur = 0;
        ctx.lineWidth = isBranch ? 1.2 : 2.2;
        ctx.globalAlpha = (isBranch ? 0.8 : 1) * intensity;
        tracePoints(ctx, pts);

        ctx.restore();
      };

      drawBoltGroup(mainPoints, false);
      for (const branch of branches) {
        drawBoltGroup(branch, true);
      }
    };

    rafId = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(rafId);
  }, [prefersReducedMotion]);

  return (
    <>
      {!flashDone && (
        <div className="qt-flash-layer" aria-hidden="true">
          <canvas ref={canvasRef} className="qt-flash-canvas" />
        </div>
      )}

      {flashDone && (
        <div className="qt-flash-complete" role="dialog" aria-modal="true" aria-labelledby="flash-done-title">
          <div className="qt-flash-card">
            <div className="qt-flash-icon" aria-hidden="true">
              <CheckCircle2 size={36} />
            </div>
            <h1 id="flash-done-title">{t.portal.flash.title}</h1>
            <p>
              {needsEmailConfirm ? t.portal.flash.emailConfirmNote : t.portal.flash.subtitle}
            </p>
            <div className="qt-flash-actions">
              <Link to="/cabinet" className="qt-regbtn" onClick={() => onDone?.()}>
                {t.portal.flash.toCabinet}
                <ArrowRight size={18} aria-hidden="true" />
              </Link>
              {needsEmailConfirm && (
                <Link to="/login" className="qt-btn-secondary" onClick={() => onDone?.()}>
                  {t.portal.login.title}
                </Link>
              )}
            </div>
          </div>
        </div>
      )}
    </>
  );
}
