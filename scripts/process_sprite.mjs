/**
 * Reusable Noir-Folklore Pixel-Art Sprite Post-Processor & Strip Packer
 * Offline CLI tool (uses sharp devDependency; zero runtime/browser impact).
 *
 * Features:
 * - Reads configurable profiles from scripts/sprite_profiles.json (unified ACTOR profile across all depth planes).
 * - Magenta/green chroma-key removal + edge halo despilling (auto-skipped if input already has clean alpha).
 * - Hard alpha thresholding (crisp 1-bit pixel edges, zero blurry fringes).
 * - Optional 1px dark perimeter outline suppression for lineless Stage & Background Actors.
 * - Multi-frame horizontal strip packing with shared foot-baseline alignment (zero vertical frame bounce).
 * - Nearest-neighbor downscaling to exact targetHeight + flat no-dither palette quantization.
 * - Clamps all opaque RGB values within Noir-Folklore bounds (#0e0f12 .. #e9e4d9; never pure #000000 or #ffffff).
 * - Optional automatic warm-amber glow_<name>_<NNN>.png emissive mask extraction (--extract-glow).
 * - Automatic aspectRatio, baseScale, and actorPreset registration in www/assets/sprites/sprite_defaults.json.
 *
 * Usage examples:
 *   node scripts/process_sprite.mjs --reprocess raw_sheet.jpg --slice-frames 8 --profile ACTOR --out www/assets/sprites/pedestrian_walk_001.png
 *   node scripts/process_sprite.mjs --in raw_house.png --profile STRUCTURE --extract-glow --out www/assets/sprites/bahay_na_bato_002.png
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import {
  ACTOR_ROLE_PRESETS,
  resolveActorAssetPreset,
} from '../www/js/engine/ClockAndWeatherSys.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');
const PROFILES_PATH = path.join(__dirname, 'sprite_profiles.json');
const SPRITE_DEFAULTS_PATH = path.join(ROOT_DIR, 'www', 'assets', 'sprites', 'sprite_defaults.json');

function parseArgs(argv) {
  const opts = {
    inFiles: [],
    reprocess: null,
    out: null,
    profile: null,
    height: null,
    colors: null,
    alphaCutoff: null,
    sliceFrames: 1,
    extractGlow: false,
    noChroma: false,
    noRegister: false,
    suppressOutlines: null,
    actorPresetKey: null,
    baseScale: null,
  };

  for (let i = 2; i < argv.length; i++) {
    const arg = argv[i];
    const next = () => argv[++i];
    if (arg === '--in') {
      opts.inFiles = String(next() || '')
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
    } else if (arg === '--reprocess') {
      opts.reprocess = next();
    } else if (arg === '--out') {
      opts.out = next();
    } else if (arg === '--profile') {
      opts.profile = String(next() || '').toUpperCase();
    } else if (arg === '--height') {
      opts.height = Number(next());
    } else if (arg === '--colors') {
      opts.colors = Number(next());
    } else if (arg === '--alpha-cutoff') {
      opts.alphaCutoff = Number(next());
    } else if (arg === '--slice-frames') {
      opts.sliceFrames = Math.max(1, Math.floor(Number(next()) || 1));
    } else if (arg === '--extract-glow') {
      opts.extractGlow = true;
    } else if (arg === '--no-chroma') {
      opts.noChroma = true;
    } else if (arg === '--no-register') {
      opts.noRegister = true;
    } else if (arg === '--suppress-outlines') {
      opts.suppressOutlines = true;
    } else if (arg === '--keep-outlines') {
      opts.suppressOutlines = false;
    } else if (arg === '--actor-preset') {
      opts.actorPresetKey = String(next() || '').toUpperCase();
    } else if (arg === '--base-scale') {
      opts.baseScale = Number(next());
    } else if (arg === '--help' || arg === '-h') {
      opts.help = true;
    }
  }
  return opts;
}

function inferDefaultProfile(filename) {
  const f = path.basename(filename).toLowerCase();
  if (/^(bg_crowd|bg_walker|vendor|townsfolk|guardia|watch|cuadrillero|pedestrian|walker|actor)_/.test(f)) {
    return 'ACTOR';
  }
  if (/^horizon_/.test(f)) return 'HORIZON_VISTA';
  if (/^far_/.test(f)) return 'FAR_BG_VISTA';
  if (/^(lamppost|market_stall|banner|bridge_railing|shrine)_/.test(f)) return 'STAGE_PROP';
  return 'STRUCTURE';
}

function colorDist(r1, g1, b1, r2, g2, b2) {
  const dr = r1 - r2;
  const dg = g1 - g2;
  const db = b1 - b2;
  return Math.sqrt(dr * dr + dg * dg + db * db);
}

function isMagentaDominant(r, g, b) {
  return r > 140 && b > 125 && g < Math.min(r, b) * 0.58 && r + b - 2 * g > 140;
}

function isGreenChromaDominant(r, g, b) {
  return g > 155 && r < g * 0.55 && b < g * 0.55 && 2 * g - (r + b) > 150;
}

/**
 * Remove chroma-key background (auto-sampled from image corners + profile chromaKeys)
 * and despill magenta/green bounce fringes on perimeter pixels.
 */
function applyChromaKeyAndDespill(buf, width, height, chromaKeys, alphaCutoff) {
  const cornerCoords = [
    [0, 0],
    [width - 1, 0],
    [0, height - 1],
    [width - 1, height - 1],
  ];
  let transparentCorners = 0;
  const dynamicKeys = [...chromaKeys];

  for (const [cx, cy] of cornerCoords) {
    const idx = (cy * width + cx) * 4;
    if (buf[idx + 3] < 16) {
      transparentCorners += 1;
    } else {
      const r = buf[idx];
      const g = buf[idx + 1];
      const b = buf[idx + 2];
      if (isMagentaDominant(r, g, b) || isGreenChromaDominant(r, g, b)) {
        dynamicKeys.push({ rgb: [r, g, b], tolerance: 74 });
      }
    }
  }

  // Skip chroma removal if image already has clean transparent corners
  const skipChroma = transparentCorners >= 3;

  if (!skipChroma) {
    for (let i = 0; i < width * height; i++) {
      const o = i * 4;
      if (buf[o + 3] === 0) continue;
      const r = buf[o];
      const g = buf[o + 1];
      const b = buf[o + 2];

      let matched = isMagentaDominant(r, g, b) || isGreenChromaDominant(r, g, b);
      if (!matched) {
        for (const k of dynamicKeys) {
          if (colorDist(r, g, b, k.rgb[0], k.rgb[1], k.rgb[2]) <= k.tolerance) {
            matched = true;
            break;
          }
        }
      }
      if (matched) {
        buf[o + 3] = 0;
      }
    }
  }

  // Hard 1-bit pixel-art alpha threshold
  for (let i = 0; i < width * height; i++) {
    const o = i * 4;
    buf[o + 3] = buf[o + 3] >= alphaCutoff ? 255 : 0;
  }

  // Despill purple/magenta halo cast on remaining edge pixels
  if (!skipChroma) {
    const copy = Buffer.from(buf);
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const o = (y * width + x) * 4;
        if (buf[o + 3] === 0) continue;
        const r = buf[o];
        const g = buf[o + 1];
        const b = buf[o + 2];
        const magentaExcess = Math.min(r, b) - g;
        const greenExcess = g - Math.max(r, b);
        const isMagentaSpill = magentaExcess > 24 && r > g + 22 && b > g + 18;
        const isGreenSpill = greenExcess > 20 && g > r + 20 && g > b + 20;
        if (isMagentaSpill || isGreenSpill) {
          // Pull interior neighbor color if adjacent to transparency, otherwise neutralize excess spill
          let sumR = 0;
          let sumG = 0;
          let sumB = 0;
          let count = 0;
          let touchesAlpha = false;
          for (let dy = -2; dy <= 2; dy++) {
            for (let dx = -2; dx <= 2; dx++) {
              const nx = x + dx;
              const ny = y + dy;
              if (nx < 0 || nx >= width || ny < 0 || ny >= height) {
                touchesAlpha = true;
                continue;
              }
              const no = (ny * width + nx) * 4;
              if (copy[no + 3] === 0) {
                touchesAlpha = true;
              } else {
                const nr = copy[no];
                const ng = copy[no + 1];
                const nb = copy[no + 2];
                const neighborClean = isMagentaSpill
                  ? Math.min(nr, nb) - ng <= 18
                  : ng - Math.max(nr, nb) <= 14;
                if (neighborClean) {
                  sumR += nr;
                  sumG += ng;
                  sumB += nb;
                  count += 1;
                }
              }
            }
          }
          if (touchesAlpha && count > 0) {
            buf[o] = Math.round(sumR / count);
            buf[o + 1] = Math.round(sumG / count);
            buf[o + 2] = Math.round(sumB / count);
          } else if (touchesAlpha) {
            if (isMagentaSpill) {
              const cap = g + 10;
              buf[o] = Math.min(r, cap);
              buf[o + 2] = Math.min(b, cap);
            } else {
              buf[o + 1] = Math.min(g, Math.max(r, b) + 6);
            }
          }
        }
      }
    }
  }
}

/**
 * Suppress 1px dark perimeter contour outlines on lineless Actor sprites by replacing
 * dark boundary pixels with the nearest interior garment/skin pixel color.
 */
function suppressDarkPerimeterOutlines(buf, width, height) {
  const orig = Buffer.from(buf);
  const lumAt = (o) => 0.299 * orig[o] + 0.587 * orig[o + 1] + 0.114 * orig[o + 2];

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const o = (y * width + x) * 4;
      if (orig[o + 3] === 0) continue;

      let touchesEmpty = false;
      for (const [dx, dy] of [
        [-1, 0],
        [1, 0],
        [0, -1],
        [0, 1],
      ]) {
        const nx = x + dx;
        const ny = y + dy;
        if (nx < 0 || nx >= width || ny < 0 || ny >= height || orig[(ny * width + nx) * 4 + 3] === 0) {
          touchesEmpty = true;
          break;
        }
      }
      if (!touchesEmpty) continue;

      const edgeLum = lumAt(o);
      if (edgeLum > 38) continue;

      // Look 1-2px inward for a significantly brighter interior fabric/skin shade
      let bestO = -1;
      let bestLum = edgeLum;
      for (let dy = -2; dy <= 2; dy++) {
        for (let dx = -2; dx <= 2; dx++) {
          if (dx === 0 && dy === 0) continue;
          const nx = x + dx;
          const ny = y + dy;
          if (nx < 0 || nx >= width || ny < 0 || ny >= height) continue;
          const no = (ny * width + nx) * 4;
          if (orig[no + 3] === 0) continue;
          const nl = lumAt(no);
          if (nl > bestLum + 26) {
            bestLum = nl;
            bestO = no;
          }
        }
      }
      if (bestO >= 0) {
        buf[o] = orig[bestO];
        buf[o + 1] = orig[bestO + 1];
        buf[o + 2] = orig[bestO + 2];
      }
    }
  }
}

/**
 * Deterministic flat Median-Cut palette quantizer (zero dithering) + Noir-Folklore RGB clamping.
 */
function quantizeAndClampPalette(buf, width, height, { maxColors, minRgb, maxRgb, desaturate = 0, brightnessMult = 1 }) {
  const opaqueIndices = [];
  for (let i = 0; i < width * height; i++) {
    const o = i * 4;
    if (buf[o + 3] === 0) {
      buf[o] = 0;
      buf[o + 1] = 0;
      buf[o + 2] = 0;
      continue;
    }

    let r = buf[o] * brightnessMult;
    let g = buf[o + 1] * brightnessMult;
    let b = buf[o + 2] * brightnessMult;

    if (desaturate > 0) {
      const lum = 0.299 * r + 0.587 * g + 0.114 * b;
      r = r + (lum - r) * desaturate;
      g = g + (lum - g) * desaturate;
      b = b + (lum - b) * desaturate;
    }

    buf[o] = Math.max(minRgb[0], Math.min(maxRgb[0], Math.round(r)));
    buf[o + 1] = Math.max(minRgb[1], Math.min(maxRgb[1], Math.round(g)));
    buf[o + 2] = Math.max(minRgb[2], Math.min(maxRgb[2], Math.round(b)));
    opaqueIndices.push(o);
  }

  if (!maxColors || maxColors >= 256 || opaqueIndices.length === 0) {
    return;
  }

  // Deduplicate unique RGB colors with frequency weights
  const freqMap = new Map();
  for (const o of opaqueIndices) {
    const key = (buf[o] << 16) | (buf[o + 1] << 8) | buf[o + 2];
    freqMap.set(key, (freqMap.get(key) || 0) + 1);
  }

  if (freqMap.size <= maxColors) return;

  const entries = Array.from(freqMap.entries()).map(([key, count]) => ({
    r: (key >> 16) & 255,
    g: (key >> 8) & 255,
    b: key & 255,
    count,
  }));

  // Weighted Median-Cut bucket splitting
  const buckets = [entries];
  while (buckets.length < maxColors) {
    let splitIdx = -1;
    let bestScore = 0;
    let bestChannel = 'r';

    for (let i = 0; i < buckets.length; i++) {
      const bkt = buckets[i];
      if (bkt.length <= 1) continue;
      let minR = 255, maxR = 0, minG = 255, maxG = 0, minB = 255, maxB = 0, total = 0;
      for (const c of bkt) {
        if (c.r < minR) minR = c.r;
        if (c.r > maxR) maxR = c.r;
        if (c.g < minG) minG = c.g;
        if (c.g > maxG) maxG = c.g;
        if (c.b < minB) minB = c.b;
        if (c.b > maxB) maxB = c.b;
        total += c.count;
      }
      const rSpan = maxR - minR;
      const gSpan = maxG - minG;
      const bSpan = maxB - minB;
      const maxSpan = Math.max(rSpan, gSpan, bSpan);
      const score = maxSpan * Math.pow(total, 0.35);
      if (score > bestScore) {
        bestScore = score;
        splitIdx = i;
        bestChannel = rSpan >= gSpan && rSpan >= bSpan ? 'r' : gSpan >= bSpan ? 'g' : 'b';
      }
    }

    if (splitIdx === -1) break;
    const target = buckets.splice(splitIdx, 1)[0];
    target.sort((a, b) => a[bestChannel] - b[bestChannel]);
    const totalWeight = target.reduce((s, x) => s + x.count, 0);
    let acc = 0;
    let mid = 1;
    for (let i = 0; i < target.length - 1; i++) {
      acc += target[i].count;
      if (acc >= totalWeight * 0.5) {
        mid = i + 1;
        break;
      }
    }
    buckets.push(target.slice(0, mid), target.slice(mid));
  }

  const palette = buckets.map((bkt) => {
    let sr = 0, sg = 0, sb = 0, sw = 0;
    for (const c of bkt) {
      sr += c.r * c.count;
      sg += c.g * c.count;
      sb += c.b * c.count;
      sw += c.count;
    }
    return [
      Math.max(minRgb[0], Math.min(maxRgb[0], Math.round(sr / sw))),
      Math.max(minRgb[1], Math.min(maxRgb[1], Math.round(sg / sw))),
      Math.max(minRgb[2], Math.min(maxRgb[2], Math.round(sb / sw))),
    ];
  });

  // Snap every opaque pixel to nearest palette centroid (zero dithering -> clean flat pixel blocks)
  const lookup = new Map();
  for (const o of opaqueIndices) {
    const r = buf[o];
    const g = buf[o + 1];
    const b = buf[o + 2];
    const key = (r << 16) | (g << 8) | b;
    let chosen = lookup.get(key);
    if (!chosen) {
      let bestD = Infinity;
      for (const p of palette) {
        const dr = (r - p[0]) * 0.3;
        const dg = (g - p[1]) * 0.59;
        const db = (b - p[2]) * 0.11;
        const d = dr * dr + dg * dg + db * db;
        if (d < bestD) {
          bestD = d;
          chosen = p;
        }
      }
      lookup.set(key, chosen);
    }
    buf[o] = chosen[0];
    buf[o + 1] = chosen[1];
    buf[o + 2] = chosen[2];
  }
}

function computeOpaqueBounds(buf, width, height) {
  let minX = width, minY = height, maxX = -1, maxY = -1;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (buf[(y * width + x) * 4 + 3] > 0) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }
  if (maxX < minX || maxY < minY) {
    return { minX: 0, minY: 0, maxX: width - 1, maxY: height - 1, w: width, h: height };
  }
  return { minX, minY, maxX, maxY, w: maxX - minX + 1, h: maxY - minY + 1 };
}

function extractCrop(buf, width, bounds) {
  const out = Buffer.alloc(bounds.w * bounds.h * 4);
  for (let y = 0; y < bounds.h; y++) {
    const srcStart = ((bounds.minY + y) * width + bounds.minX) * 4;
    buf.copy(out, y * bounds.w * 4, srcStart, srcStart + bounds.w * 4);
  }
  return out;
}

function buildWarmGlowMask(buf, width, height, minRgb) {
  const glow = Buffer.alloc(width * height * 4);
  let litCount = 0;
  for (let i = 0; i < width * height; i++) {
    const o = i * 4;
    if (buf[o + 3] === 0) continue;
    const r = buf[o];
    const g = buf[o + 1];
    const b = buf[o + 2];
    // Warm amber / capiz / gasera filament detection
    if (r >= 182 && g >= 118 && r > b + 48 && g >= b + 16) {
      glow[o] = r;
      glow[o + 1] = g;
      glow[o + 2] = Math.max(minRgb[2], b);
      glow[o + 3] = 255;
      litCount += 1;
    }
  }
  return { glow, litCount };
}

async function main() {
  const opts = parseArgs(process.argv);
  if (opts.help || (!opts.reprocess && opts.inFiles.length === 0)) {
    console.log(
      'Usage: node scripts/process_sprite.mjs --in <f1[,f2...]> --out <www/assets/sprites/name_001.png> [--profile ACTOR|STRUCTURE|STAGE_PROP|FG_SILHOUETTE|FAR_BG_VISTA|HORIZON_VISTA] [--slice-frames 8] [--height N] [--colors N] [--extract-glow] [--no-register]'
    );
    process.exit(opts.help ? 0 : 1);
  }

  const config = JSON.parse(fs.readFileSync(PROFILES_PATH, 'utf8'));
  const targetOut = path.resolve(ROOT_DIR, opts.out || opts.reprocess);
  const outBasename = path.basename(targetOut);

  if (!opts.noRegister && !/^[a-z0-9_]+_\d{3}\.png$/.test(outBasename)) {
    throw new Error(
      `Output filename "${outBasename}" must follow lowercase snake_case 3-digit convention (<name>_<NNN>.png).`
    );
  }

  const profileKey = opts.profile || inferDefaultProfile(outBasename);
  const profile = config.profiles[profileKey];
  if (!profile) {
    throw new Error(
      `Unknown profile "${profileKey}". Available: ${Object.keys(config.profiles).join(', ')}`
    );
  }

  const targetHeight = Math.max(8, Math.round(opts.height || profile.targetHeight));
  const maxColors = opts.colors !== null && !Number.isNaN(opts.colors) ? opts.colors : profile.maxColors;
  const alphaCutoff =
    opts.alphaCutoff !== null && !Number.isNaN(opts.alphaCutoff) ? opts.alphaCutoff : profile.alphaCutoff ?? 128;
  const doSuppressOutlines =
    opts.suppressOutlines !== null ? opts.suppressOutlines : Boolean(profile.outlineSuppression);

  // 1. Load raw frame buffers (either from --in list or sliced from --reprocess strip)
  const rawFrames = [];
  let reprocessChromaApplied = false;
  if (opts.reprocess) {
    const srcPath = path.resolve(ROOT_DIR, opts.reprocess);
    const { data, info } = await sharp(srcPath).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
    const fullBuf = Buffer.from(data);
    if (!opts.noChroma) {
      applyChromaKeyAndDespill(
        fullBuf,
        info.width,
        info.height,
        config.paletteBounds.chromaKeys,
        alphaCutoff
      );
      reprocessChromaApplied = true;
    }
    const sliceCount = Math.max(1, opts.sliceFrames);

    // Detect clean vertical gaps between N horizontal sprite islands so wide strides never clip across 1/N borders
    let xRanges = null;
    if (sliceCount > 1) {
      const colCounts = new Int32Array(info.width);
      for (let y = 0; y < info.height; y++) {
        for (let x = 0; x < info.width; x++) {
          if (fullBuf[(y * info.width + x) * 4 + 3] > 0) colCounts[x] += 1;
        }
      }
      const islands = [];
      let inRun = false;
      let runStart = 0;
      let runMass = 0;
      for (let x = 0; x < info.width; x++) {
        if (colCounts[x] > 2) {
          if (!inRun) {
            inRun = true;
            runStart = x;
            runMass = 0;
          }
          runMass += colCounts[x];
        } else if (inRun) {
          if (x - runStart >= 4 && runMass >= 20) {
            islands.push({ start: runStart, end: x - 1, mass: runMass });
          }
          inRun = false;
        }
      }
      if (inRun && info.width - runStart >= 4 && runMass >= 20) {
        islands.push({ start: runStart, end: info.width - 1, mass: runMass });
      }
      // Merge small detached prop/hand islands into the closest neighbor until sliceCount islands remain
      while (islands.length > sliceCount) {
        let bestIdx = 0;
        let bestGap = Infinity;
        for (let i = 0; i < islands.length - 1; i++) {
          const gap = islands[i + 1].start - islands[i].end;
          if (gap < bestGap) {
            bestGap = gap;
            bestIdx = i;
          }
        }
        islands[bestIdx] = {
          start: islands[bestIdx].start,
          end: islands[bestIdx + 1].end,
          mass: islands[bestIdx].mass + islands[bestIdx + 1].mass,
        };
        islands.splice(bestIdx + 1, 1);
      }
      if (islands.length === sliceCount) {
        xRanges = [];
        for (let i = 0; i < sliceCount; i++) {
          const leftCut = i === 0 ? 0 : Math.floor((islands[i - 1].end + islands[i].start) / 2);
          const rightCut =
            i === sliceCount - 1
              ? info.width - 1
              : Math.floor((islands[i].end + islands[i + 1].start) / 2);
          xRanges.push([leftCut, rightCut]);
        }
      }
    }

    if (!xRanges) {
      xRanges = [];
      const sliceW = Math.floor(info.width / sliceCount);
      for (let f = 0; f < sliceCount; f++) {
        xRanges.push([f * sliceW, f === sliceCount - 1 ? info.width - 1 : (f + 1) * sliceW - 1]);
      }
    }

    for (const [x0, x1] of xRanges) {
      const sliceW = Math.max(1, x1 - x0 + 1);
      const fBuf = Buffer.alloc(sliceW * info.height * 4);
      for (let y = 0; y < info.height; y++) {
        const start = (y * info.width + x0) * 4;
        fullBuf.copy(fBuf, y * sliceW * 4, start, start + sliceW * 4);
      }
      rawFrames.push({ buf: fBuf, width: sliceW, height: info.height });
    }
  } else {
    for (const fPath of opts.inFiles) {
      const abs = path.resolve(ROOT_DIR, fPath);
      const { data, info } = await sharp(abs).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
      rawFrames.push({ buf: Buffer.from(data), width: info.width, height: info.height });
    }
  }

  // 2. Chroma-key, despill, trim each frame, and scale with Nearest-Neighbor to targetHeight
  const croppedFrames = [];
  let maxRawHeight = 1;
  let minRawHeight = Infinity;

  for (const frame of rawFrames) {
    if (!opts.noChroma && !reprocessChromaApplied) {
      applyChromaKeyAndDespill(
        frame.buf,
        frame.width,
        frame.height,
        config.paletteBounds.chromaKeys,
        alphaCutoff
      );
    }
    const bounds = computeOpaqueBounds(frame.buf, frame.width, frame.height);
    const cropped = extractCrop(frame.buf, frame.width, bounds);
    if (bounds.h > maxRawHeight) maxRawHeight = bounds.h;
    if (bounds.h < minRawHeight) minRawHeight = bounds.h;
    croppedFrames.push({ cropped, bounds });
  }

  const innerH = Math.max(4, targetHeight - (profile.padBottom || 0));
  const useSharedHeightScale =
    croppedFrames.length > 1 && minRawHeight >= maxRawHeight * 0.8;

  const scaledFrames = [];
  let maxFrameWidth = 1;

  for (const { cropped, bounds } of croppedFrames) {
    const frameH = useSharedHeightScale
      ? Math.max(4, Math.min(innerH, Math.round(innerH * (bounds.h / Math.max(1, maxRawHeight)))))
      : innerH;
    const aspect = bounds.w / Math.max(1, bounds.h);
    const scaledW = Math.max(4, Math.round(frameH * aspect));

    const resized = await sharp(cropped, {
      raw: { width: bounds.w, height: bounds.h, channels: 4 },
    })
      .resize(scaledW, frameH, { kernel: sharp.kernel.nearest })
      .raw()
      .toBuffer();

    // Enforce crisp binary alpha after nearest resize and optional lineless outline suppression
    for (let i = 0; i < scaledW * frameH; i++) {
      resized[i * 4 + 3] = resized[i * 4 + 3] >= alphaCutoff ? 255 : 0;
    }
    if (doSuppressOutlines) {
      suppressDarkPerimeterOutlines(resized, scaledW, frameH);
    }

    const paddedW = scaledW + (profile.padSides || 0) * 2;
    if (paddedW > maxFrameWidth) maxFrameWidth = paddedW;
    scaledFrames.push({ buf: resized, w: scaledW, h: frameH });
  }

  // 3. Pack frames horizontally on a shared bottom foot-baseline (aligning upper-body/head axis on multi-frame strips)
  const frameCount = scaledFrames.length;
  const padSides = profile.padSides || 0;
  let anchorX = null;

  if (frameCount > 1) {
    let maxLeft = 1;
    let maxRight = 1;
    for (const sf of scaledFrames) {
      const sampleRows = Math.max(4, Math.round(sf.h * 0.28));
      let sx = 0;
      let count = 0;
      for (let y = 0; y < sampleRows; y++) {
        for (let x = 0; x < sf.w; x++) {
          if (sf.buf[(y * sf.w + x) * 4 + 3] > 0) {
            sx += x;
            count += 1;
          }
        }
      }
      sf.headCx = count > 0 ? sx / count : sf.w / 2;
      const leftNeed = Math.ceil(sf.headCx) + padSides;
      const rightNeed = Math.ceil(sf.w - sf.headCx) + padSides;
      if (leftNeed > maxLeft) maxLeft = leftNeed;
      if (rightNeed > maxRight) maxRight = rightNeed;
    }
    if (maxLeft + maxRight > maxFrameWidth) {
      maxFrameWidth = maxLeft + maxRight;
    }
    anchorX = maxLeft + Math.floor((maxFrameWidth - (maxLeft + maxRight)) / 2);
  }

  const stripWidth = maxFrameWidth * frameCount;
  const stripHeight = targetHeight;
  const stripBuf = Buffer.alloc(stripWidth * stripHeight * 4, 0);

  for (let f = 0; f < frameCount; f++) {
    const sf = scaledFrames[f];
    const localX =
      anchorX !== null
        ? Math.max(0, Math.min(maxFrameWidth - sf.w, Math.round(anchorX - sf.headCx)))
        : Math.floor((maxFrameWidth - sf.w) / 2);
    const cellX0 = f * maxFrameWidth + localX;
    const cellY0 = stripHeight - (profile.padBottom || 0) - sf.h;
    for (let y = 0; y < sf.h; y++) {
      const dstRowStart = ((cellY0 + y) * stripWidth + cellX0) * 4;
      const srcRowStart = y * sf.w * 4;
      sf.buf.copy(stripBuf, dstRowStart, srcRowStart, srcRowStart + sf.w * 4);
    }
  }

  // 4. Flat no-dither palette quantization + Noir-Folklore min/max RGB clamping
  quantizeAndClampPalette(stripBuf, stripWidth, stripHeight, {
    maxColors,
    minRgb: config.paletteBounds.minRgb,
    maxRgb: config.paletteBounds.maxRgb,
    desaturate: profile.desaturate || 0,
    brightnessMult: profile.brightnessMult || 1,
  });

  fs.mkdirSync(path.dirname(targetOut), { recursive: true });
  await sharp(stripBuf, {
    raw: { width: stripWidth, height: stripHeight, channels: 4 },
  })
    .png({ compressionLevel: 9 })
    .toFile(targetOut);

  let glowWritten = null;
  if (opts.extractGlow) {
    const { glow, litCount } = buildWarmGlowMask(
      stripBuf,
      stripWidth,
      stripHeight,
      config.paletteBounds.minRgb
    );
    if (litCount > 0) {
      const glowPath = path.join(path.dirname(targetOut), `glow_${outBasename}`);
      await sharp(glow, {
        raw: { width: stripWidth, height: stripHeight, channels: 4 },
      })
        .png({ compressionLevel: 9 })
        .toFile(glowPath);
      glowWritten = glowPath;
    }
  }

  // 5. Auto-register in www/assets/sprites/sprite_defaults.json
  const aspectRatio = Number((stripWidth / stripHeight).toFixed(4));
  const relSpriteKey = `./assets/sprites/${outBasename}`;
  if (!opts.noRegister && fs.existsSync(SPRITE_DEFAULTS_PATH)) {
    const defs = JSON.parse(fs.readFileSync(SPRITE_DEFAULTS_PATH, 'utf8'));
    const existing = defs[relSpriteKey] || {};
    const nextEntry = {
      ...existing,
      baseScale: opts.baseScale ?? existing.baseScale ?? profile.baseScale ?? 1.0,
      defaultX: existing.defaultX ?? 0,
      defaultY: existing.defaultY ?? profile.defaultY ?? 0,
      aspectRatio,
    };

    const preset =
      (opts.actorPresetKey && ACTOR_ROLE_PRESETS[opts.actorPresetKey]) ||
      resolveActorAssetPreset(relSpriteKey, defs);
    if (preset) {
      nextEntry.actorPreset = {
        ...(existing.actorPreset || {}),
        presetKey: preset.presetKey,
        defaultName: existing.actorPreset?.defaultName || preset.defaultName,
        actor_category: preset.actor_category,
        spawner_mode: preset.spawner_mode === 'POOL' ? 'SINGLE' : preset.spawner_mode,
        depth_plane: preset.depth_plane,
        defaultZ: preset.defaultZ,
        frame_count: frameCount,
        anim_fps:
          existing.actorPreset?.frame_count === frameCount
            ? (existing.actorPreset?.anim_fps ?? preset.anim_fps)
            : preset.anim_fps,
        glow_enabled: glowWritten ? 1 : preset.glow_enabled,
        light_color: preset.light_color,
        light_intensity: glowWritten ? 0.75 : preset.light_intensity,
        emissive_path: glowWritten ? `./assets/sprites/glow_${outBasename}` : preset.emissive_path || null,
        direction_mode: preset.direction_mode,
        walk_speed: preset.walk_speed,
        respawn_min_sec: preset.respawn_min_sec,
        respawn_max_sec: preset.respawn_max_sec,
        casts_reflection: preset.casts_reflection,
        spawn_chance: preset.spawn_chance,
        rain_behavior: preset.rain_behavior,
        min_crowd_tier: preset.min_crowd_tier,
        allowed_times_of_day: preset.allowed_times_of_day,
        allowed_weathers: preset.allowed_weathers,
        required_world_tags: preset.required_world_tags,
        forbidden_world_tags: preset.forbidden_world_tags,
        min_spirit_threat: preset.min_spirit_threat,
        max_spirit_threat: preset.max_spirit_threat,
      };
    }

    defs[relSpriteKey] = nextEntry;
    fs.writeFileSync(SPRITE_DEFAULTS_PATH, JSON.stringify(defs, null, 2) + '\n', 'utf8');
  }

  console.log(
    JSON.stringify({
      ok: true,
      out: path.relative(ROOT_DIR, targetOut).replace(/\\/g, '/'),
      profile: profileKey,
      dimensions: `${stripWidth}x${stripHeight}`,
      frameWidth: maxFrameWidth,
      frameCount,
      maxColors,
      aspectRatio,
      glow: glowWritten ? path.relative(ROOT_DIR, glowWritten).replace(/\\/g, '/') : null,
      registered: !opts.noRegister,
    })
  );
}

main().catch((err) => {
  console.error('[process_sprite] ERROR:', err.message);
  process.exit(1);
});
