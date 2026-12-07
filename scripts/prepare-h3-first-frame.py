#!/usr/bin/env python3
"""把带透明通道的待机帧合成到纯色背景上，作为 H3 图生视频的首帧。

为什么需要：原帧是带 alpha 的 webp，H3 首帧模式遇到透明区域会自行补背景，
不同片段补出来的背景不一致，后面抠图阈值就没法统一。合成到同一块纯色背景后，
每段片段的背景一致，抠图可以用同一个阈值。

用法：python3 scripts/prepare-h3-first-frame.py [输出目录]
默认输出到 prepared-media/peanut-idle-first-frame.png，不覆盖原帧。
"""
import sys
from pathlib import Path

from PIL import Image

ROOT = Path(__file__).resolve().parent.parent
SRC = ROOT / 'assets' / 'dogs' / 'frames-normalized' / 'peanut-idle.webp'
BACKDROP = (128, 128, 128)  # 中性灰：与黑棕毛、奶油脸颊、米色背带都拉得开


def main() -> int:
    out_dir = Path(sys.argv[1]) if len(sys.argv) > 1 else ROOT / 'prepared-media'
    out_dir.mkdir(parents=True, exist_ok=True)
    out = out_dir / 'peanut-idle-first-frame.png'

    src = Image.open(SRC)
    src.load()
    if src.mode != 'RGBA':
        src = src.convert('RGBA')
    canvas = Image.new('RGBA', src.size, BACKDROP + (255,))
    canvas.alpha_composite(src)
    canvas.convert('RGB').save(out, format='PNG', optimize=True)

    check = Image.open(out)
    w, h = check.size
    print(f'源帧: {SRC.relative_to(ROOT)} {src.size} {src.mode}')
    print(f'输出: {out} {check.format} {w}x{h} {out.stat().st_size} 字节 宽高比 {w / h:.4f}')
    return 0


if __name__ == '__main__':
    raise SystemExit(main())
