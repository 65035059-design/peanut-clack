#!/usr/bin/env python3
"""把带透明通道的待机帧合成到横版纯色背景上，作为"站起来转侧身"这一段的 H3 首帧。

为什么需要横版：走路素材里的狗是侧面站姿，横向占位比正面坐姿宽。
沿用竖版 640x848 时，H3 生成的侧身帧头或尾巴会被画布裁掉，
所以首帧改成 1280x848。狗本身**不缩放**，保证和后续抠图、坐姿帧的像素比例一致。

用法：python3 scripts/prepare-walk-first-frame.py [输出目录]
默认输出到 prepared-media/peanut-walk-first-frame.png，不覆盖任何已有文件。
"""
import sys
from pathlib import Path

from PIL import Image

ROOT = Path(__file__).resolve().parent.parent
SRC = ROOT / 'assets' / 'dogs' / 'frames-normalized' / 'peanut-idle.webp'
BACKDROP = (128, 128, 128)  # 与 prepare-h3-first-frame.py 保持一致，抠图阈值才能共用
CANVAS = (1280, 848)


def main() -> int:
    out_dir = Path(sys.argv[1]) if len(sys.argv) > 1 else ROOT / 'prepared-media'
    out_dir.mkdir(parents=True, exist_ok=True)
    out = out_dir / 'peanut-walk-first-frame.png'

    src = Image.open(SRC)
    src.load()
    if src.mode != 'RGBA':
        src = src.convert('RGBA')
    sw, sh = src.size
    cw, ch = CANVAS
    if sh != ch:
        raise SystemExit(f'源帧高度 {sh} 与目标画布高度 {ch} 不一致，贴底位置无法保持一致')

    canvas = Image.new('RGBA', CANVAS, BACKDROP + (255,))
    offset_x = (cw - sw) // 2  # 水平居中
    offset_y = ch - sh         # 贴底位置与原帧一致
    canvas.alpha_composite(src, dest=(offset_x, offset_y))
    canvas.convert('RGB').save(out, format='PNG', optimize=True)

    check = Image.open(out)
    check.load()
    w, h = check.size
    corners = {
        '左上': check.getpixel((0, 0)),
        '右上': check.getpixel((w - 1, 0)),
        '左下': check.getpixel((0, h - 1)),
        '右下': check.getpixel((w - 1, h - 1)),
    }
    ok = all(px == BACKDROP for px in corners.values())

    print(f'源帧: {SRC.relative_to(ROOT)} {src.size} {src.mode}')
    print(f'偏移: x={offset_x} y={offset_y}（狗未缩放）')
    print(f'输出: {out} {check.format} {w}x{h} {out.stat().st_size} 字节 宽高比 {w / h:.4f}')
    print(f'角点像素: {corners}')
    print(f'背景色校验: {"通过" if ok else "失败"}（期望 {BACKDROP}）')
    return 0 if ok else 1


if __name__ == '__main__':
    raise SystemExit(main())
