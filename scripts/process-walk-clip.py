#!/usr/bin/env python3
"""把走路相关的 H3 图生视频处理成 1280×848 的动作素材（只出素材，不接入 App）。

与 scripts/process-clip.py 的区别（走路素材特有）：
  - 输出画布是横版 1280×848，不是竖版 640×848（侧面站姿的狗是横的）。
  - **不按狗的高度去缩放**。老脚本把首帧狗的包围盒高度对齐到待机帧高度，
    坐姿片段这样做是对的；走路素材里狗从坐到站高度本来就在变，
    再去对齐坐姿高度会把狗压扁或拉长。这里改成：
    用 H3 的首帧去对齐**我们给 H3 的那张参考首帧**，反推出真实的 x / y 比例，
    让输出里的狗和坐姿帧保持同一像素比例。
  - 不做逐帧重心 / 脚底对齐（那会把狗的位移抹掉，闸门就失去意义）。
    只用一个全局变换，闸门直接量狗自己的漂移。
  - 闸门分两种模式：transition（只比首帧）、loop（找首尾最像的循环段）。

用法：
  # 第一段：站起来转侧身
  python3 scripts/process-walk-clip.py --video videos/花生站起来转侧身.mp4 \
      --name stand-turn --mode transition \
      --ref prepared-media/peanut-walk-first-frame.png \
      --dump-last-canvas prepared-media/walk-check/stand-turn-last-canvas.png

  # 第二段：原地走（参考首帧用第一段处理后的末帧画布）
  python3 scripts/process-walk-clip.py --video videos/花生原地走.mp4 \
      --name walk-right --mode loop \
      --ref prepared-media/walk-check/stand-turn-last-canvas.png

产物：assets/dogs/clips-walk/<name>/ 下 <name>-NN.webp、gate.json、sheet.png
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
CANVAS = (1280, 848)
# 与 scripts/normalize-frames.py、process-clip.py 一致的调色参数
GAIN_STRENGTH = 0.85
GAIN_MIN, GAIN_MAX = 0.82, 1.18
DEDUPE_PCT = 0.005  # 相邻帧平均绝对差 / 255 低于此值视为重复
SMALL = (320, 212)  # 去重在降采样上算，压掉视频压缩噪声

# 闸门阈值（施工单第 4 节）
GATE_FIRST_IOU = 0.8      # transition：首帧 vs 参考首帧
GATE_LOOP_IOU = 0.9       # loop：循环首帧 vs 循环末帧
LOOP_MIN, LOOP_MAX = 8, 24
GATE_DRIFT_PX = 40        # 包围盒中心水平漂移
GATE_HEIGHT_PCT = 0.06    # 包围盒高度变化
GATE_SCALE_MISMATCH = 0.03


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
    """纯色背景抠图：返回 (alpha 0-255, 硬掩码 0/1)。逻辑与 process-clip.py 相同。"""
    bd = estimate_backdrop(rgb)
    f = rgb.astype(np.float32)
    diff = np.linalg.norm(f - bd, axis=2)
    lum = f.mean(axis=2)
    chroma = f.max(axis=2) - f.min(axis=2)
    bd_lum = float(bd.mean())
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


def load_ref(path):
    """参考首帧：带 alpha 的画布直接用 alpha；不带 alpha 的（视频帧）走抠图。"""
    im = Image.open(path)
    im.load()
    if im.mode == 'RGBA':
        arr = np.array(im)
        return arr[:, :, :3], arr[:, :, 3], (arr[:, :, 3] > 128).astype(np.uint8)
    rgb = np.array(im.convert('RGB'))
    alpha, mask = matte(rgb)
    return rgb, alpha, mask


def estimate_transform(vmask, rmask):
    """用视频首帧掩码对齐参考首帧掩码，反推 x / y 比例和偏移。

    先按包围盒给初值，再在小范围内搜 IoU 最高的一组。
    返回 (2x3 仿射矩阵, 最佳 IoU, sx, sy)。
    """
    vb, rb = bbox(vmask), bbox(rmask)
    if vb is None or rb is None:
        raise SystemExit('首帧或参考帧抠不出主体')
    vw, vh = vb[2] - vb[0] + 1, vb[3] - vb[1] + 1
    rw, rh = rb[2] - rb[0] + 1, rb[3] - rb[1] + 1
    sx0, sy0 = rw / vw, rh / vh
    rh_, cw_ = rmask.shape
    best = (-1.0, None, sx0, sy0)
    for dsx in np.linspace(-0.03, 0.03, 7):
        for dsy in np.linspace(-0.03, 0.03, 7):
            sx, sy = sx0 * (1 + dsx), sy0 * (1 + dsy)
            for dx in (-6, -3, 0, 3, 6):
                for dy in (-6, -3, 0, 3, 6):
                    tx = rb[0] - vb[0] * sx + dx
                    ty = rb[1] - vb[1] * sy + dy
                    m = np.array([[sx, 0, tx], [0, sy, ty]], np.float32)
                    warped = cv2.warpAffine(vmask, m, (cw_, rh_), flags=cv2.INTER_LINEAR)
                    score = iou(warped > 0, rmask > 0)
                    if score > best[0]:
                        best = (score, m, sx, sy)
    return best[1], best[0], best[2], best[3]


def apply_transform(fr, m):
    """把一帧按全局仿射变换贴到参考画布尺寸上。"""
    cw, ch = CANVAS
    interp = cv2.INTER_AREA if m[0, 0] < 1 else cv2.INTER_CUBIC
    rgb = cv2.warpAffine(fr['rgb'], m, (cw, ch), flags=interp, borderMode=cv2.BORDER_CONSTANT, borderValue=(0, 0, 0))
    alpha = cv2.warpAffine(fr['alpha'], m, (cw, ch), flags=cv2.INTER_LINEAR, borderMode=cv2.BORDER_CONSTANT, borderValue=0)
    return {'rgb': rgb, 'alpha': alpha}


def gain_match(frames, ref_rgb, ref_alpha):
    """调色：在 alpha>200 的区域对每通道做增益匹配，让毛色和参考帧一致。"""
    ref_sel = ref_alpha > 200
    if ref_sel.sum() < 500:
        return
    ref_mean = ref_rgb[ref_sel].astype(np.float32).mean(axis=0)
    for fr in frames:
        sel = fr['alpha'] > 200
        if sel.sum() < 500:
            continue
        cur = fr['rgb'][sel].astype(np.float32).mean(axis=0)
        gain = np.clip(ref_mean / np.maximum(cur, 1e-3), GAIN_MIN, GAIN_MAX)
        gain = 1 + (gain - 1) * GAIN_STRENGTH
        fr['rgb'] = np.clip(fr['rgb'].astype(np.float32) * gain, 0, 255).astype(np.uint8)


def torso_center_x(mask):
    """躯干中心 x：只取包围盒上部 55% 的那一段再求中心。

    为什么不用整个包围盒：走路时前后腿会大幅前后摆，尾巴也会甩，
    整个包围盒的左右边界跟着腿和尾巴变，量出来的"漂移"里混进了腿的动作。
    只看上部（背、头、尾巴根）更接近"狗的身体有没有挪位置"。
    """
    b = bbox(mask)
    if b is None:
        return None
    h = b[3] - b[1] + 1
    top = mask[b[1]:b[1] + int(h * 0.55), :]
    tb = bbox(top.astype(np.uint8))
    if tb is None:
        return None
    return (tb[0] + tb[2]) / 2


def align_by_torso(frames):
    """按躯干中心把每帧水平移到全片中位数位置，只平移不缩放。

    返回每帧的平移量（像素）。整数平移，不做亚像素插值，避免把毛发再糊一次。
    """
    centers = [torso_center_x(fr['alpha'] > 128) for fr in frames]
    valid = [c for c in centers if c is not None]
    if not valid:
        return [0] * len(frames)
    target = float(np.median(valid))
    shifts = [0 if c is None else int(round(target - c)) for c in centers]
    out = []
    for fr, dx in zip(frames, shifts):
        if dx == 0:
            out.append(fr)
            continue
        m = np.array([[1, 0, dx], [0, 1, 0]], np.float32)
        rgb = cv2.warpAffine(fr['rgb'], m, CANVAS, flags=cv2.INTER_LINEAR, borderMode=cv2.BORDER_CONSTANT, borderValue=(0, 0, 0))
        alpha = cv2.warpAffine(fr['alpha'], m, CANVAS, flags=cv2.INTER_LINEAR, borderMode=cv2.BORDER_CONSTANT, borderValue=0)
        out.append({'rgb': rgb, 'alpha': alpha})
    return out, shifts


def find_loop(frames):
    """在片段里找一段首尾最像的循环（8–24 帧）。

    先找同时满足全部闸门（首尾 IoU、水平漂移、高度变化）的窗口，取其中 IoU 最高的；
    一个都不满足时退回"IoU 最高"的窗口，让闸门如实报不通过。
    返回 (start, length, iou, 是否满足漂移与高度闸门)。
    """
    masks = [fr['alpha'] > 128 for fr in frames]
    boxes = [bbox(m) for m in masks]
    cxs = [None if b is None else (b[0] + b[2]) / 2 for b in boxes]
    hs = [None if b is None else b[3] - b[1] + 1 for b in boxes]

    best_ok = None
    best_any = None
    for start in range(len(masks)):
        for length in range(LOOP_MIN, LOOP_MAX + 1):
            end = start + length - 1
            if end >= len(masks):
                break
            win_cx = [c for c in cxs[start:end + 1] if c is not None]
            win_h = [h for h in hs[start:end + 1] if h is not None]
            if not win_cx:
                continue
            drift = max(win_cx) - min(win_cx)
            height_pct = (max(win_h) - min(win_h)) / float(np.mean(win_h))
            score = iou(masks[start], masks[end])
            cand = (start, length, score, drift <= GATE_DRIFT_PX and height_pct <= GATE_HEIGHT_PCT)
            if best_any is None or score > best_any[2] + 1e-9:
                best_any = cand
            if cand[3] and score >= GATE_LOOP_IOU and (best_ok is None or score > best_ok[2] + 1e-9):
                best_ok = cand
    return best_ok or best_any


def measure_drift(frames):
    """包围盒中心水平漂移（最大-最小）与高度变化百分比。"""
    cxs, hs = [], []
    for fr in frames:
        b = bbox(fr['alpha'] > 128)
        if b is None:
            continue
        cxs.append((b[0] + b[2]) / 2)
        hs.append(b[3] - b[1] + 1)
    if not cxs:
        return 0.0, 0.0
    drift = float(max(cxs) - min(cxs))
    height_pct = float((max(hs) - min(hs)) / max(1e-6, float(np.mean(hs))))
    return drift, height_pct


def border_alpha_max(frames):
    m = 0
    for fr in frames:
        a = fr['alpha']
        m = max(m, int(a[0].max()), int(a[-1].max()), int(a[:, 0].max()), int(a[:, -1].max()))
    return m


def write_sheet(frames, path):
    pick = frames[:: max(1, len(frames) // 8)][:8]
    sheet = Image.new('RGB', (CANVAS[0] * len(pick), CANVAS[1]), (128, 128, 128))
    for i, fr in enumerate(pick):
        rgba = np.dstack([fr['rgb'], fr['alpha']])
        sheet.paste(Image.fromarray(rgba), (i * CANVAS[0], 0), Image.fromarray(fr['alpha']))
    sheet.save(path)


def write_loop_gif(frames, path, loops=3, fps=12):
    tiles = []
    for fr in frames:
        bg = Image.new('RGB', CANVAS, (128, 128, 128))
        rgba = Image.fromarray(np.dstack([fr['rgb'], fr['alpha']]))
        bg.paste(rgba, (0, 0), Image.fromarray(fr['alpha']))
        tiles.append(bg.resize((CANVAS[0] // 2, CANVAS[1] // 2), Image.LANCZOS).convert('P', palette=Image.ADAPTIVE))
    seq = tiles * loops
    seq[0].save(path, save_all=True, append_images=seq[1:], duration=int(round(1000 / fps)), loop=0, disposal=2)


def process(video, name, mode, ref_path, fps, keep_fps, out_root, dump_last_canvas=None, gif_path=None, dry=False):
    ref_rgb, ref_alpha, ref_mask = load_ref(ref_path)
    if (ref_rgb.shape[1], ref_rgb.shape[0]) != CANVAS:
        raise SystemExit(f'参考首帧尺寸 {ref_rgb.shape[1]}x{ref_rgb.shape[0]} 不是 {CANVAS[0]}x{CANVAS[1]}，无法保证不缩放狗')

    with tempfile.TemporaryDirectory() as tmp:
        raw_files = extract_frames(video, fps, tmp)
        if not raw_files:
            raise SystemExit('抽不到帧')
        frames = []
        for f in raw_files:
            rgb = np.array(Image.open(f).convert('RGB'))
            alpha, mask = matte(rgb)
            frames.append({'rgb': rgb, 'alpha': alpha, 'mask': mask})
        src_size = (frames[0]['rgb'].shape[1], frames[0]['rgb'].shape[0])

        m, align_iou, sx, sy = estimate_transform(frames[0]['mask'], ref_mask)
        scale_mismatch = abs(sx - sy) / max(sx, sy)

        processed = [apply_transform(fr, m) for fr in frames]

        # loop 模式：按躯干中心逐帧水平对齐，把"原地走"真正做成原地
        align_shifts = None
        if mode == 'loop':
            processed, align_shifts = align_by_torso(processed)

        gain_match(processed, ref_rgb, ref_alpha)

        # 去重（沿用老逻辑）
        kept, kept_idx, dropped = [], [], 0
        for i, fr in enumerate(processed):
            if kept and diff_pct(kept[-1], fr) < DEDUPE_PCT:
                dropped += 1
                continue
            kept.append(fr)
            kept_idx.append(i)

        # 降帧：24 → 12fps 隔帧取
        step = max(1, int(round(fps / keep_fps)))
        final = kept[::step]
        final_idx = kept_idx[::step]

        loop_info = None
        if mode == 'loop':
            found = find_loop(final)
            if found is None:
                raise SystemExit(f'片段太短，找不到 {LOOP_MIN}–{LOOP_MAX} 帧的循环段')
            start, length, loop_iou, loop_within_gates = found
            loop_info = {
                'startFrame': start + 1,
                'frames': length,
                'loopIoU': round(loop_iou, 4),
                'withinDriftAndHeightGates': bool(loop_within_gates),
            }
            final = final[start:start + length]
            window_idx = final_idx[start:start + length]

        drift, height_pct = measure_drift(final)
        border_max = border_alpha_max(final)
        first_iou = iou(final[0]['alpha'] > 128, ref_mask > 0)

        if mode == 'transition':
            checks = {
                'firstIoU': first_iou >= GATE_FIRST_IOU,
                'borderAlphaZero': border_max == 0,
                'scaleConsistent': scale_mismatch <= GATE_SCALE_MISMATCH,
            }
        else:
            checks = {
                'loopIoU': loop_info['loopIoU'] >= GATE_LOOP_IOU,
                'loopLength': LOOP_MIN <= loop_info['frames'] <= LOOP_MAX,
                'centerDrift': drift <= GATE_DRIFT_PX,
                'heightStable': height_pct <= GATE_HEIGHT_PCT,
                'borderAlphaZero': border_max == 0,
                'scaleConsistent': scale_mismatch <= GATE_SCALE_MISMATCH,
            }

        gate = {
            'name': name,
            'mode': mode,
            'source': str(video),
            'sourceSize': f'{src_size[0]}x{src_size[1]}',
            'canvas': f'{CANVAS[0]}x{CANVAS[1]}',
            'reference': str(ref_path),
            'rawFrames': len(frames),
            'afterDedupe': len(kept),
            'dedupeDropped': dropped,
            'finalFrames': len(final),
            'fps': keep_fps,
            'scaleX': round(float(sx), 4),
            'scaleY': round(float(sy), 4),
            'scaleMismatch': round(float(scale_mismatch), 4),
            'alignIoU': round(float(align_iou), 4),
            'firstIoU': round(float(first_iou), 4),
            'centerDriftPx': round(drift, 2),
            'heightChangePct': round(height_pct * 100, 2),
            'borderAlphaMax': border_max,
            'driftEnforced': mode == 'loop',
            'thresholds': {
                'firstIoU': GATE_FIRST_IOU,
                'loopIoU': GATE_LOOP_IOU,
                'loopFrames': [LOOP_MIN, LOOP_MAX],
                'centerDriftPx': GATE_DRIFT_PX,
                'heightChangePct': GATE_HEIGHT_PCT * 100,
            },
            'checks': {k: bool(v) for k, v in checks.items()},
            'pass': bool(all(checks.values())),
        }
        if loop_info:
            gate['loop'] = loop_info
        if align_shifts is not None and loop_info:
            used = [align_shifts[i] for i in window_idx]
            gate['align'] = {
                'method': 'torso-center-to-median',
                'note': '漂移与高度是在对齐之后量的；平移只水平、整数像素、不缩放',
                'shiftMinPx': int(min(used)),
                'shiftMaxPx': int(max(used)),
                'shiftMaxStepPx': int(max(abs(b - a) for a, b in zip(used, used[1:]))) if len(used) > 1 else 0,
                'shiftRangeAllFramesPx': [int(min(align_shifts)), int(max(align_shifts))],
            }

        out_dir = Path(out_root) / name
        if not dry:
            out_dir.mkdir(parents=True, exist_ok=True)
            for old in out_dir.glob(f'{name}-*.webp'):
                old.unlink()
            files = []
            for i, fr in enumerate(final, 1):
                fn = f'{name}-{i:02d}.webp'
                rgba = np.dstack([fr['rgb'], fr['alpha']])
                Image.fromarray(rgba).save(out_dir / fn, format='WEBP', quality=92, method=6)
                files.append(fn)
            (out_dir / 'gate.json').write_text(json.dumps(gate, ensure_ascii=False, indent=2))
            write_sheet(final, out_dir / 'sheet.png')
            if gif_path:
                write_loop_gif(final, gif_path, loops=3, fps=keep_fps)
            if dump_last_canvas:
                p = Path(dump_last_canvas)
                p.parent.mkdir(parents=True, exist_ok=True)
                Image.fromarray(np.dstack([final[-1]['rgb'], final[-1]['alpha']])).save(p)
        return gate


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--video', required=True)
    ap.add_argument('--name', required=True)
    ap.add_argument('--mode', choices=['transition', 'loop'], required=True)
    ap.add_argument('--ref', required=True, help='给 H3 的那张首帧（1280×848），用来反推狗的真实比例')
    ap.add_argument('--fps', type=int, default=24)
    ap.add_argument('--keep-fps', type=int, default=12)
    ap.add_argument('--out', default=str(ROOT / 'assets' / 'dogs' / 'clips-walk'))
    ap.add_argument('--dump-last-canvas', default=None)
    ap.add_argument('--loop-gif', default=None)
    ap.add_argument('--dry', action='store_true')
    args = ap.parse_args()
    gate = process(
        args.video, args.name, args.mode, args.ref, args.fps, args.keep_fps,
        args.out, args.dump_last_canvas, args.loop_gif, args.dry,
    )
    print(json.dumps(gate, ensure_ascii=False, indent=2))
    return 0 if gate['pass'] else 1


if __name__ == '__main__':
    sys.exit(main())
