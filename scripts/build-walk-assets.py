#!/usr/bin/env python3
"""把施工单 01 出的走路素材瘦身后放进 assets/dogs/walk/，供散步窗口使用。

做四件事：
  1. 修灰边：抠图边缘残留的背景灰 (128,128,128) 在深色桌面上会显出一圈浅灰描边。
     对半透明像素做去灰 color = (c − (1−a)·128) / a，夹到 0–255；alpha < 0.08 的像素清零。
  2. 降帧：站起转身 54 帧 → 30 帧，等间隔抽，保留首帧和末帧。走路 14 帧不动。
  3. 统一裁切：两段所有**输出帧**合起来的狗的最小包围盒，四周留 8px，
     两段共用同一个裁切框（保证交接处不跳）。裁切框夹在 1280×848 画布内。
  4. 写 walk-manifest.json：帧列表、fps、裁切框、座位对齐信息、步速。

用法：
  python3 scripts/build-walk-assets.py            # 出素材 + 清单 + 对比图
  python3 scripts/build-walk-assets.py --check    # 只打印内存估算，不写文件

产物：
  assets/dogs/walk/stand-turn/stand-turn-NN.webp
  assets/dogs/walk/walk-right/walk-right-NN.webp
  assets/dogs/walk/walk-manifest.json
  prepared-media/walk-check/halo-before-after.png
"""
import argparse
import json
import sys
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw

ROOT = Path(__file__).resolve().parent.parent
SRC = ROOT / 'assets' / 'dogs' / 'clips-walk'
OUT = ROOT / 'assets' / 'dogs' / 'walk'
CHECK_DIR = ROOT / 'prepared-media' / 'walk-check'

CANVAS = (1280, 848)
BACKDROP = 128.0          # 抠图背景灰 (128,128,128)
PAD = 8                   # 裁切四周留白
ALPHA_FLOOR = 0.08        # 低于此值的 alpha 清零
STAND_TURN_MAX = 30       # 站起转身最多留几帧
FPS = 12
MEM_LIMIT_MB = 160.0      # 全部帧解码后的内存上限（2026-12-07 用户拍板从 120MB 放宽到 160MB）

# 原画布里的座位：待机帧 640×848 水平居中贴底（见 scripts/prepare-walk-first-frame.py）
SEAT_IDLE_W, SEAT_IDLE_H = 640, 848
SEAT_IDLE_X, SEAT_IDLE_Y = (CANVAS[0] - SEAT_IDLE_W) // 2, 0

# 步速测量参数
GROUND_BAND = 14          # 判定"着地"用底部多少行
GROUND_MIN_ROWS = 8       # 该列在底带里至少多少行有像素才算踩在地上
GROUND_MIN_W = 8          # 着地块最小宽度（像素）

# 对比图取样窗口：原画布 x 700–1120、y 60–380（走路第 6 帧的头部），放大 2 倍
HALO_CHECK_BOX = (700, 60, 420, 320)


def load(path):
    im = Image.open(path)
    im.load()
    if im.mode != 'RGBA':
        im = im.convert('RGBA')
    return np.array(im)


def degray(rgba):
    """修灰边。返回新的 RGBA uint8 数组。"""
    out = rgba.astype(np.float32).copy()
    rgb = out[:, :, :3]
    a = out[:, :, 3] / 255.0
    semi = (a > 0) & (a < 1)
    if semi.any():
        fixed = (rgb[semi] - (1.0 - a[semi])[:, None] * BACKDROP) / a[semi][:, None]
        rgb[semi] = np.clip(fixed, 0, 255)
    out[:, :, :3] = rgb
    a255 = out[:, :, 3]
    a255[a255 / 255.0 < ALPHA_FLOOR] = 0
    out[:, :, 3] = a255
    return np.clip(out, 0, 255).astype(np.uint8)


def bbox(alpha, th=0):
    ys, xs = np.where(alpha > th)
    if len(xs) == 0:
        return None
    return int(xs.min()), int(ys.min()), int(xs.max()), int(ys.max())


def pick_even(n, keep):
    """从 n 帧里等间隔抽 keep 帧，保留首帧和末帧。"""
    if keep >= n:
        return list(range(n))
    return sorted({int(round(i * (n - 1) / (keep - 1))) for i in range(keep)})


def measure_stride(frames):
    """量走路循环里着地脚相对身体的后退速度。

    做法：
      1. 每帧取狗包围盒最底下 GROUND_BAND 行，某一列在这段里至少有 GROUND_MIN_ROWS 行
         有不透明像素，就算"这一列踩在地上"。把连续的列合并成着地块（一只或两只并拢的爪子）。
      2. 对相邻两帧，把第 i 帧的着地块（连同它上方 40 行）在第 i+1 帧里水平滑动 −90…+30 像素，
         取平均绝对差最小的那一档，作为这只爪子这一帧的后退量。
      3. 只保留"着地块宽度 ≥ 60 且匹配误差 < 45"的帧对（爪子正在落地或离地时形状变化大，
         匹配不可靠，剔除）。取剩余后退量的中位数。

    为什么取中位数而不是平均：素材是 AI 生成的原地走，四只爪子的后退速度并不一致，
    中位数最接近"多数爪子"的速度。
    """
    alphas = [f[:, :, 3].astype(np.float32) for f in frames]
    bots = [int(np.where(a > 128)[0].max()) for a in alphas]
    H = 40

    def ground_runs(i):
        a, bot = alphas[i], bots[i]
        col = (a[bot - GROUND_BAND:bot + 1, :] > 128).sum(axis=0) >= GROUND_MIN_ROWS
        runs, s = [], None
        for x in range(len(col)):
            if col[x] and s is None:
                s = x
            elif not col[x] and s is not None:
                if x - s >= GROUND_MIN_W:
                    runs.append((s, x - 1))
                s = None
        if s is not None and len(col) - s >= GROUND_MIN_W:
            runs.append((s, len(col) - 1))
        return runs

    samples = []
    for i in range(len(alphas) - 1):
        bot = bots[i]
        y0, y1 = bot - H + 1, bot + 1
        for s, e in ground_runs(i):
            if e - s + 1 < 60:
                continue
            patch = alphas[i][y0:y1, s:e + 1]
            best = None
            for dx in range(-90, 31):
                ss, ee = s + dx, e + dx
                if ss < 0 or ee >= alphas[i + 1].shape[1]:
                    continue
                d = float(np.abs(patch - alphas[i + 1][y0:y1, ss:ee + 1]).mean())
                if best is None or d < best[0]:
                    best = (d, dx)
            if best and best[0] < 45:
                samples.append({'from': i + 1, 'to': i + 2, 'x': [s, e], 'dx': best[1], 'err': round(best[0], 1)})
    if not samples:
        return None
    dxs = sorted(s['dx'] for s in samples)
    med = dxs[len(dxs) // 2] if len(dxs) % 2 else (dxs[len(dxs) // 2 - 1] + dxs[len(dxs) // 2]) / 2
    return {
        'samples': samples,
        'medianDxPerFrame': med,
        'minDx': dxs[0],
        'maxDx': dxs[-1],
    }


def panel(rgba, bg, box, zoom, label):
    """把 rgba 的一小块贴到纯色底上并放大。"""
    x0, y0, w, h = box
    sub = rgba[y0:y0 + h, x0:x0 + w]
    canvas = Image.new('RGBA', (w, h), bg + (255,))
    canvas.alpha_composite(Image.fromarray(sub))
    canvas = canvas.resize((w * zoom, h * zoom), Image.NEAREST)
    d = ImageDraw.Draw(canvas)
    d.rectangle([0, 0, 8 + 7 * len(label), 18], fill=(0, 0, 0))
    d.text((4, 3), label, fill=(255, 255, 255))
    return canvas.convert('RGB')


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--check', action='store_true', help='只打印内存估算，不写文件')
    args = ap.parse_args()

    st_files = sorted(SRC.glob('stand-turn/stand-turn-*.webp'))
    wr_files = sorted(SRC.glob('walk-right/walk-right-*.webp'))
    if not st_files or not wr_files:
        raise SystemExit('找不到 clips-walk 素材')

    st_idx = pick_even(len(st_files), STAND_TURN_MAX)
    st_raw = [load(st_files[i]) for i in st_idx]
    wr_raw = [load(f) for f in wr_files]
    for arr in st_raw + wr_raw:
        if (arr.shape[1], arr.shape[0]) != CANVAS:
            raise SystemExit(f'素材尺寸 {arr.shape[1]}x{arr.shape[0]} 不是 {CANVAS[0]}x{CANVAS[1]}')

    st = [degray(f) for f in st_raw]
    wr = [degray(f) for f in wr_raw]

    # 统一裁切框：两段所有输出帧合起来的最小包围盒 + 四周 8px，夹在画布内
    boxes = [bbox(f[:, :, 3]) for f in st + wr]
    x0 = min(b[0] for b in boxes)
    y0 = min(b[1] for b in boxes)
    x1 = max(b[2] for b in boxes)
    y1 = max(b[3] for b in boxes)
    cx0, cy0 = max(0, x0 - PAD), max(0, y0 - PAD)
    cx1, cy1 = min(CANVAS[0] - 1, x1 + PAD), min(CANVAS[1] - 1, y1 + PAD)
    cw, ch = cx1 - cx0 + 1, cy1 - cy0 + 1
    clipped = {
        'left': (x0 - PAD) < 0, 'top': (y0 - PAD) < 0,
        'right': (x1 + PAD) > CANVAS[0] - 1, 'bottom': (y1 + PAD) > CANVAS[1] - 1,
    }

    total_frames = len(st) + len(wr)
    mem_bytes = cw * ch * 4 * total_frames
    mem_mb = mem_bytes / 1048576

    # 座位对齐信息
    seat = {
        'note': '原画布里待机帧 640×848 水平居中贴底；裁切后按下面的偏移把散步窗口第一帧摆回座位',
        'idleCanvasX': SEAT_IDLE_X,
        'idleCanvasY': SEAT_IDLE_Y,
        'idleCanvasW': SEAT_IDLE_W,
        'idleCanvasH': SEAT_IDLE_H,
        'idleInCropX': SEAT_IDLE_X - cx0,
        'idleInCropY': SEAT_IDLE_Y - cy0,
        'sitGroundY': int(bbox(st[0][:, :, 3], 128)[3]),      # 坐姿狗脚底在原画布里的 y（实心像素）
        'standGroundY': int(max(bbox(f[:, :, 3], 128)[3] for f in wr)),  # 走路帧脚底在原画布里的 y（实心像素）
        'groundNote': '按 alpha > 128 的实心像素量；待机帧在这两处的脚底都是 y≈813–814',
    }

    stride = measure_stride(wr)
    stride_px_per_sec = None
    if stride:
        stride_px_per_sec = abs(stride['medianDxPerFrame']) * FPS

    # 走路的狗相对「坐姿帧中心」往两边各伸出多远（裁切后坐标）。
    # 散步窗口往左走是水平镜像，所以两边都要按最大的一侧算。
    anchor_in_crop = seat['idleInCropX'] + SEAT_IDLE_W // 2
    # 镜像轴：第 0 帧里狗自己的左右中心（不是帧中心）。
    # 狗在帧里本来就偏右（尾巴在右边），绕帧中心翻会把狗整体挪走 2×偏差 ≈ 8.5px，
    # 交接时狗会往旁边跳一下。实测（probe-walk-align）：绕帧中心翻，水平中心差 8.5px；
    # 绕狗自己的中心翻，差 0–1px。
    sit_box = bbox(st[0][:, :, 3], 128)
    mirror_axis_in_crop = int(round((sit_box[0] + sit_box[2]) / 2.0)) - cx0
    walk_boxes = [bbox(f[:, :, 3], 128) for f in wr]
    # bbox 是原画布坐标，换算成裁切后坐标
    walk_min_x = min(b[0] for b in walk_boxes) - cx0
    walk_max_x = max(b[2] for b in walk_boxes) - cx0
    dog = {
        'note': 'anchorInCrop = 坐姿帧中心在裁切帧里的 x；mirrorAxisInCrop = 第 0 帧里狗自己的左右中心（镜像绕它翻）；halfExtentPx = 走路的狗离这个中心最远能到多少像素（去程回程、镜像与否都按这个数算）',
        'anchorInCrop': anchor_in_crop,
        'mirrorAxisInCrop': mirror_axis_in_crop,
        'walkMinX': int(walk_min_x),
        'walkMaxX': int(walk_max_x),
        'halfExtentPx': int(max(anchor_in_crop - walk_min_x, walk_max_x - anchor_in_crop)),
    }

    manifest = {
        'version': 1,
        'source': 'assets/dogs/clips-walk',
        'canvas': {'w': CANVAS[0], 'h': CANVAS[1]},
        'fps': FPS,
        'crop': {'x': cx0, 'y': cy0, 'w': cw, 'h': ch, 'pad': PAD, 'clippedByCanvas': clipped},
        'degray': {'backdrop': [128, 128, 128], 'alphaFloor': ALPHA_FLOOR},
        'seat': seat,
        'dog': dog,
        'clips': {
            'standTurn': {
                'dir': 'assets/dogs/walk/stand-turn',
                'frames': [f'stand-turn-{i + 1:02d}.webp' for i in range(len(st))],
                'sourceFrames': [i + 1 for i in st_idx],
                'frameCount': len(st),
                'durationMs': round(len(st) * 1000 / FPS),
                'note': '从坐到站并转成朝右的侧面；倒着播就是从站回到坐',
            },
            'walkRight': {
                'dir': 'assets/dogs/walk/walk-right',
                'frames': [f'walk-right-{i + 1:02d}.webp' for i in range(len(wr))],
                'sourceFrames': [i + 1 for i in range(len(wr))],
                'frameCount': len(wr),
                'durationMs': round(len(wr) * 1000 / FPS),
                'note': '朝右原地走，循环播放；往左走时水平镜像',
            },
        },
        'stridePxPerSec': stride_px_per_sec,
        'strideMeasurement': {
            'unit': '1280×848 原画布像素 / 秒',
            'method': (
                '每帧取狗包围盒最底下 14 行，列上至少 8 行有不透明像素算着地，连续列合并成着地块；'
                '相邻帧之间把着地块（连同上方 40 行）水平滑动 −90…+30 像素找平均绝对差最小的一档，'
                '得到这只爪子这一帧的后退量；只保留块宽 ≥ 60 且匹配误差 < 45 的帧对，取中位数。'
            ),
            'whyMedian': '素材是 AI 生成的原地走，四只爪子后退速度不一致，中位数最接近多数爪子的速度',
            'whyNotLiteral': (
                '施工单字面写"一圈往后退多少像素 ÷ 一圈时长"。着地脚只在一圈里的部分帧着地，'
                '按字面算会得到身体速度的一半左右，脚会明显打滑。'
                '脚不打滑的物理条件是"身体速度 = 着地脚相对身体的后退速度"，所以这里取逐帧后退速度 × 12fps。'
            ),
            'cycleSeconds': round(len(wr) / FPS, 4),
            'medianDxPerFrame': stride['medianDxPerFrame'] if stride else None,
            'minDxPerFrame': stride['minDx'] if stride else None,
            'maxDxPerFrame': stride['maxDx'] if stride else None,
            'samples': stride['samples'] if stride else [],
        },
        'decodedMemory': {
            'frameW': cw, 'frameH': ch, 'frames': total_frames,
            'bytes': mem_bytes, 'mb': round(mem_mb, 1), 'limitMb': MEM_LIMIT_MB,
            'withinLimit': mem_mb <= MEM_LIMIT_MB,
            'limitNote': '施工单原定 120MB；实测 157.0MB 超限，2026-12-07 用户拍板放宽到 160MB',
        },
    }

    # 打印
    print('=== 第 1 段：素材瘦身 ===')
    print(f'站起转身：{len(st_files)} 帧 → {len(st)} 帧（等间隔，保留首帧和末帧）')
    print(f'  保留的原帧序号：{manifest["clips"]["standTurn"]["sourceFrames"]}')
    print(f'走路：    {len(wr_files)} 帧 → {len(wr)} 帧（不动）')
    print(f'统一裁切框：原画布 x={cx0} y={cy0} w={cw} h={ch}（四周留 {PAD}px）')
    print(f'  狗的联合包围盒：x {x0}–{x1}，y {y0}–{y1}')
    print(f'  被画布边界夹住的方向：{clipped}')
    print(f'单帧尺寸：{cw}×{ch}')
    if stride:
        print(f'步速：着地脚逐帧后退中位数 {stride["medianDxPerFrame"]} px/帧 '
              f'（范围 {stride["minDx"]}…{stride["maxDx"]}，{len(stride["samples"])} 个样本）'
              f' → stridePxPerSec = {stride_px_per_sec} px/s')
    print(f'座位对齐：待机帧在原画布 x={SEAT_IDLE_X} y={SEAT_IDLE_Y} {SEAT_IDLE_W}×{SEAT_IDLE_H}；'
          f'裁切后 x={seat["idleInCropX"]} y={seat["idleInCropY"]}；'
          f'坐姿脚底 y={seat["sitGroundY"]}，走路脚底 y={seat["standGroundY"]}')
    print(f'狗的伸展：坐姿帧中心在裁切帧 x={dog["anchorInCrop"]}；镜像轴（第 0 帧狗自己的中心）x={dog["mirrorAxisInCrop"]}；'
          f'走路帧占 x {dog["walkMinX"]}–{dog["walkMaxX"]}；halfExtentPx={dog["halfExtentPx"]}')

    if args.check:
        print(f'全部 {total_frames} 帧解码内存估算：{mem_bytes} 字节 = {mem_mb:.1f} MB'
              f'（上限 {MEM_LIMIT_MB} MB）→ {"通过" if mem_mb <= MEM_LIMIT_MB else "超限"}')
        return 0

    # 写文件
    for name, frames in (('stand-turn', st), ('walk-right', wr)):
        d = OUT / name
        d.mkdir(parents=True, exist_ok=True)
        for old in d.glob(f'{name}-*.webp'):
            old.unlink()
        for i, fr in enumerate(frames, 1):
            crop = fr[cy0:cy1 + 1, cx0:cx1 + 1]
            Image.fromarray(crop).save(d / f'{name}-{i:02d}.webp', format='WEBP', quality=90, method=6)
    OUT.mkdir(parents=True, exist_ok=True)
    (OUT / 'walk-manifest.json').write_text(json.dumps(manifest, ensure_ascii=False, indent=2))

    for name, frames in (('stand-turn', st), ('walk-right', wr)):
        files = sorted((OUT / name).glob(f'{name}-*.webp'))
        total = sum(f.stat().st_size for f in files)
        print(f'{name}：{len(files)} 帧，单帧 {cw}×{ch}，磁盘总字节 {total}（{total / 1048576:.2f} MB）')
    print(f'全部 {total_frames} 帧解码内存估算：{mem_bytes} 字节 = {mem_mb:.1f} MB'
          f'（上限 {MEM_LIMIT_MB} MB）→ {"通过" if mem_mb <= MEM_LIMIT_MB else "超限"}')

    # 对比图：同一帧（走路第 6 帧），修灰边前后 × 白底 / 深底，共 4 格。
    # 取头部这块：黑背的边缘挨着背景，灰边最明显；同一块里也有浅色毛，两种情况都能看到。
    src_i = 5
    before = wr_raw[src_i]
    after = wr[src_i]
    box = HALO_CHECK_BOX
    zoom = 2
    panels = [
        panel(before, (255, 255, 255), box, zoom, 'BEFORE / white'),
        panel(after, (255, 255, 255), box, zoom, 'AFTER / white'),
        panel(before, (20, 20, 20), box, zoom, 'BEFORE / dark(20,20,20)'),
        panel(after, (20, 20, 20), box, zoom, 'AFTER / dark(20,20,20)'),
    ]
    pw, ph = panels[0].size
    sheet = Image.new('RGB', (pw * 2 + 10, ph * 2 + 10), (128, 128, 128))
    for i, p in enumerate(panels):
        sheet.paste(p, ((i % 2) * (pw + 10), (i // 2) * (ph + 10)))
    CHECK_DIR.mkdir(parents=True, exist_ok=True)
    out_img = CHECK_DIR / 'halo-before-after.png'
    sheet.save(out_img)
    print(f'对比图：{out_img}（{sheet.size[0]}×{sheet.size[1]}，取走路第 {src_i + 1} 帧 '
          f'原画布 x {box[0]}–{box[0] + box[2]} y {box[1]}–{box[1] + box[3]}，放大 {zoom} 倍）')
    print(f'清单：{OUT / "walk-manifest.json"}')

    if mem_mb > MEM_LIMIT_MB:
        print(f'!! 解码内存 {mem_mb:.1f} MB 超过上限 {MEM_LIMIT_MB} MB，按施工单停下报告，不自行继续压。')
        return 2
    return 0


if __name__ == '__main__':
    sys.exit(main())
