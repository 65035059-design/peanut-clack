#!/usr/bin/env python3
"""把一段 H3 图生视频处理成花生可用的动作片段。

流水线（对应 docs/m4/DESIGN.md 第 10 节）：
  抽帧 24fps → 逐帧抠图（纯色背景差分 + 形态学清理 + 取最大连通域 + 补洞）
  → 按首帧缩放到待机帧尺寸 → 对齐（x 用轮廓质心，y 用包围盒底边，保证脚不漂）
  → 裁到 640×848 → 去重（相邻差异 < 0.5%）→ 降到 12fps → 调色（对待机帧做增益匹配）
  → 写 webp 帧 + manifest.json + 闸门报告 + 审片拼图

用法：
  python3 scripts/process-clip.py --video /path/clip.mp4 --name scratch-ear
  python3 scripts/process-clip.py --video /path/clip.mp4 --name scratch-ear --fps 24 --keep-fps 12

产物：assets/dogs/clips/<name>/ 下 <name>-NN.webp、manifest.json、gate.json、sheet.png
"""
import argparse
import json
import subprocess
import sys
import tempfile
from pathlib import Path

import cv2
import numpy as np
from PIL import Image

ROOT = Path(__file__).resolve().parent.parent
IDLE = ROOT / 'assets' / 'dogs' / 'frames-normalized' / 'peanut-idle.webp'
CANVAS = (640, 848)
# 与 scripts/normalize-frames.py 一致的调色参数
GAIN_STRENGTH = 0.85
GAIN_MIN, GAIN_MAX = 0.82, 1.18
DEDUPE_PCT = 0.005  # 相邻帧平均绝对差 / 255 低于此值视为重复
TRIM_PCT = 0.008  # 与待机帧差异低于此值视为静止，首尾静止段裁掉
MAX_FRAMES = 36  # 单段帧数上限，超出按等间隔抽
GATE_IOU = 0.8
SMALL = (160, 212)  # 去重与裁剪在 1/4 降采样上算，压掉视频压缩噪声


def small(fr):
    rgb = cv2.resize(fr['rgb'], SMALL, interpolation=cv2.INTER_AREA).astype(np.int16)
    alpha = cv2.resize(fr['alpha'], SMALL, interpolation=cv2.INTER_AREA).astype(np.int16)
    return rgb, alpha


def diff_pct(a, b):
    """两帧在主体并集区域内的平均绝对差 / 255。"""
    r1, a1 = small(a)
    r2, a2 = small(b)
    union = (a1 > 128) | (a2 > 128)
    if union.sum() == 0:
        return 0.0
    return float(np.abs(r1 - r2)[union].mean() / 255)


def load_idle():
    im = Image.open(IDLE).convert('RGBA')
    arr = np.array(im)
    return arr, arr[:, :, 3] > 128


def estimate_backdrop(rgb):
    """用四周边框像素的中位数估当前帧的背景色（每帧单独估，容忍 H3 的轻微打光变化）。"""
    ring = np.concatenate([
        rgb[:8].reshape(-1, 3), rgb[-8:].reshape(-1, 3),
        rgb[:, :8].reshape(-1, 3), rgb[:, -8:].reshape(-1, 3),
    ])
    return np.median(ring, axis=0)


def fill_holes(mask):
    """补掉主体内部的洞（背景色被毛遮住又露出来的区域）。"""
    h, w = mask.shape
    flood = np.zeros((h + 2, w + 2), np.uint8)
    inv = (mask == 0).astype(np.uint8)
    cv2.floodFill(inv, flood, (0, 0), 2)
    return ((inv != 2) | (mask > 0)).astype(np.uint8)


def matte(rgb):
    """纯色背景抠图：返回 (alpha 0-255, 硬掩码 0/1)。"""
    bd = estimate_backdrop(rgb)
    f = rgb.astype(np.float32)
    diff = np.linalg.norm(f - bd, axis=2)
    lum = f.mean(axis=2)
    chroma = f.max(axis=2) - f.min(axis=2)
    bd_lum = float(bd.mean())
    # 主体 = 明显偏离背景 / 有彩度 / 非常暗（黑毛）。阴影是中性且不够暗，会被排除。
    mask = ((diff > 44) | (chroma > 16) | (lum < bd_lum - 70)).astype(np.uint8)
    mask = cv2.morphologyEx(mask, cv2.MORPH_OPEN, np.ones((3, 3), np.uint8))
    mask = cv2.morphologyEx(mask, cv2.MORPH_CLOSE, np.ones((7, 7), np.uint8))
    n, labels, stats, _ = cv2.connectedComponentsWithStats(mask, 8)
    if n > 1:
        biggest = 1 + int(np.argmax(stats[1:, cv2.CC_STAT_AREA]))
        mask = (labels == biggest).astype(np.uint8)
    mask = fill_holes(mask)
    alpha = cv2.GaussianBlur(mask * 255, (0, 0), 1.2)
    return alpha, mask


def bbox(mask):
    ys, xs = np.where(mask > 0)
    if len(xs) == 0:
        return None
    return int(xs.min()), int(ys.min()), int(xs.max()), int(ys.max())


def centroid(mask):
    ys, xs = np.where(mask > 0)
    if len(xs) == 0:
        return None
    return float(xs.mean()), float(ys.mean())


def iou(a, b):
    inter = np.logical_and(a, b).sum()
    union = np.logical_or(a, b).sum()
    return float(inter / union) if union else 0.0


def extract_frames(video, fps, tmpdir):
    out = Path(tmpdir) / 'raw-%04d.png'
    subprocess.run(
        ['ffmpeg', '-v', 'error', '-y', '-i', str(video), '-vf', f'fps={fps}', str(out)],
        check=True,
    )
    return sorted(Path(tmpdir).glob('raw-*.png'))


def process(video, name, fps, keep_fps, out_root, dry=False):
    idle_rgba, idle_mask = load_idle()
    idle_box = bbox(idle_mask)
    idle_cx, _ = centroid(idle_mask)
    idle_bottom = idle_box[3]

    with tempfile.TemporaryDirectory() as tmp:
        raw_files = extract_frames(video, fps, tmp)
        if not raw_files:
            raise SystemExit('抽不到帧')
        frames = []
        for f in raw_files:
            rgb = np.array(Image.open(f).convert('RGB'))
            alpha, mask = matte(rgb)
            frames.append({'rgb': rgb, 'alpha': alpha, 'mask': mask})
        first_box = bbox(frames[0]['mask'])
        if first_box is None:
            raise SystemExit('首帧抠不出主体')
        fh = first_box[3] - first_box[1] + 1
        fw = first_box[2] - first_box[0] + 1
        ih = idle_box[3] - idle_box[1] + 1
        iw = idle_box[2] - idle_box[0] + 1
        scale = ih / fh
        scale_w = iw / fw
        scale_warn = abs(scale - scale_w) / scale > 0.03

        processed = []
        for fr in frames:
            h, w = fr['mask'].shape
            nw, nh = max(1, int(round(w * scale))), max(1, int(round(h * scale)))
            rgb = cv2.resize(fr['rgb'], (nw, nh), interpolation=cv2.INTER_AREA if scale < 1 else cv2.INTER_CUBIC)
            alpha = cv2.resize(fr['alpha'], (nw, nh), interpolation=cv2.INTER_LINEAR)
            mask = (alpha > 128).astype(np.uint8)
            box = bbox(mask)
            cx, _ = centroid(mask)
            if box is None or cx is None:
                continue
            # x 对齐轮廓质心，y 对齐包围盒底边（脚踩地），再放进 640×848 透明画布
            dx = int(round(idle_cx - cx))
            dy = int(round(idle_bottom - box[3]))
            canvas_rgb = np.zeros((CANVAS[1], CANVAS[0], 3), np.uint8)
            canvas_a = np.zeros((CANVAS[1], CANVAS[0]), np.uint8)
            x0, y0 = dx, dy
            sx0, sy0 = max(0, -x0), max(0, -y0)
            tx0, ty0 = max(0, x0), max(0, y0)
            tw = min(nw - sx0, CANVAS[0] - tx0)
            th = min(nh - sy0, CANVAS[1] - ty0)
            if tw <= 0 or th <= 0:
                continue
            canvas_rgb[ty0:ty0 + th, tx0:tx0 + tw] = rgb[sy0:sy0 + th, sx0:sx0 + tw]
            canvas_a[ty0:ty0 + th, tx0:tx0 + tw] = alpha[sy0:sy0 + th, sx0:sx0 + tw]
            processed.append({'rgb': canvas_rgb, 'alpha': canvas_a})

        # 调色：在 alpha>200 的区域对每通道做增益匹配
        idle_f = idle_rgba[:, :, :3].astype(np.float32)
        idle_sel = idle_rgba[:, :, 3] > 200
        idle_mean = idle_f[idle_sel].mean(axis=0)
        for fr in processed:
            sel = fr['alpha'] > 200
            if sel.sum() < 500:
                continue
            cur = fr['rgb'][sel].astype(np.float32).mean(axis=0)
            gain = np.clip(idle_mean / np.maximum(cur, 1e-3), GAIN_MIN, GAIN_MAX)
            gain = 1 + (gain - 1) * GAIN_STRENGTH
            fr['rgb'] = np.clip(fr['rgb'].astype(np.float32) * gain, 0, 255).astype(np.uint8)

        # 去重：在 1/4 降采样上算，压掉视频压缩噪声
        kept = []
        dropped = 0
        for fr in processed:
            if kept and diff_pct(kept[-1], fr) < DEDUPE_PCT:
                dropped += 1
                continue
            kept.append(fr)

        # 裁掉首尾与待机帧几乎一样的静止段（末帧永远保留）
        idle_fr = {'rgb': idle_rgba[:, :, :3], 'alpha': idle_rgba[:, :, 3]}
        trimmed = 0
        if len(kept) > 2:
            head = 0
            while head < len(kept) - 2 and diff_pct(kept[head], idle_fr) < TRIM_PCT:
                head += 1
            tail = len(kept) - 1
            while tail > head + 1 and diff_pct(kept[tail - 1], idle_fr) < TRIM_PCT:
                tail -= 1
            trimmed = head + (len(kept) - 1 - tail)
            kept = kept[head:tail + 1]

        # 降帧：24 → 12fps 隔帧取；超过上限再等间隔抽
        step = max(1, int(round(fps / keep_fps)))
        final = kept[::step]
        capped = False
        if len(final) > MAX_FRAMES:
            capped = True
            idx = [round(i * (len(final) - 1) / (MAX_FRAMES - 1)) for i in range(MAX_FRAMES)]
            final = [final[i] for i in idx]

        out_dir = Path(out_root) / name
        files = []
        if not dry:
            out_dir.mkdir(parents=True, exist_ok=True)
            for old in out_dir.glob(f'{name}-*.webp'):
                old.unlink()
            for i, fr in enumerate(final, 1):
                rgba = np.dstack([fr['rgb'], fr['alpha']])
                fn = f'{name}-{i:02d}.webp'
                Image.fromarray(rgba).save(out_dir / fn, format='WEBP', quality=92, method=6)
                files.append(fn)

        # 闸门
        def frame_mask(fr):
            return fr['alpha'] > 128

        first_iou = iou(frame_mask(final[0]), idle_mask) if final else 0.0
        last_iou = iou(frame_mask(final[-1]), idle_mask) if final else 0.0
        border_max = 0
        for fr in final:
            a = fr['alpha']
            border_max = max(border_max, int(a[0].max()), int(a[-1].max()), int(a[:, 0].max()), int(a[:, -1].max()))
        gate = {
            'name': name,
            'source': str(video),
            'rawFrames': len(frames),
            'afterDedupe': len(kept),
            'dedupeDropped': dropped,
            'trimmedStatic': trimmed,
            'cappedToMax': capped,
            'finalFrames': len(final),
            'fps': keep_fps,
            'scale': round(scale, 4),
            'scaleWidthMismatch': bool(scale_warn),
            'firstIoU': round(first_iou, 4),
            'lastIoU': round(last_iou, 4),
            'borderAlphaMax': border_max,
            'pass': bool(
                final
                and first_iou >= GATE_IOU
                and border_max == 0
                and not scale_warn
            ),
            'iouThreshold': GATE_IOU,
        }
        if not dry:
            (out_dir / 'gate.json').write_text(json.dumps(gate, ensure_ascii=False, indent=2))
            manifest = {
                'name': name,
                'frames': files,
                'fps': keep_fps,
                'frameCount': len(files),
            }
            (out_dir / 'manifest.json').write_text(json.dumps(manifest, ensure_ascii=False, indent=2))
            # 审片拼图：最多 8 帧
            pick = final[:: max(1, len(final) // 8)][:8]
            sheet = Image.new('RGB', (CANVAS[0] * len(pick), CANVAS[1]), (128, 128, 128))
            for i, fr in enumerate(pick):
                rgba = np.dstack([fr['rgb'], fr['alpha']])
                sheet.paste(Image.fromarray(rgba), (i * CANVAS[0], 0), Image.fromarray(fr['alpha']))
            sheet.save(out_dir / 'sheet.png')
        return gate


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--video', required=True)
    ap.add_argument('--name', required=True)
    ap.add_argument('--fps', type=int, default=24)
    ap.add_argument('--keep-fps', type=int, default=12)
    ap.add_argument('--out', default=str(ROOT / 'assets' / 'dogs' / 'clips'))
    ap.add_argument('--dry', action='store_true')
    args = ap.parse_args()
    gate = process(args.video, args.name, args.fps, args.keep_fps, args.out, args.dry)
    print(json.dumps(gate, ensure_ascii=False, indent=2))
    return 0 if gate['pass'] else 1


if __name__ == '__main__':
    sys.exit(main())
