#!/usr/bin/env python3
"""把花生帧的亮度/色彩统一到待机帧基准，消除换帧时的亮度跳变。

用法（在项目根目录）：
    python3 scripts/normalize-frames.py

输入：assets/dogs/frames/*.webp（原始帧，保持不动）
输出：assets/dogs/frames-normalized/*.webp + gains.json（每帧统计与增益，便于追溯）

做法：以 peanut-idle.webp 在不透明区域（alpha > 200）的 RGB 均值为基准，
对每帧按通道算增益，按 STRENGTH 部分修正（保留有意的表情差异），并夹在 [MIN_GAIN, MAX_GAIN]。
"""
import json
import pathlib

from PIL import Image, ImageStat

ROOT = pathlib.Path(__file__).resolve().parent.parent
SRC = ROOT / "assets" / "dogs" / "frames"
DST = ROOT / "assets" / "dogs" / "frames-normalized"
REF = "peanut-idle.webp"

STRENGTH = 0.85   # 修正强度：1.0 = 完全对齐基准
MIN_GAIN, MAX_GAIN = 0.82, 1.18
ALPHA_SOLID = 200
WEBP_QUALITY = 96


def solid_means(path):
    im = Image.open(path).convert("RGBA")
    mask = im.getchannel("A").point(lambda v: 255 if v > ALPHA_SOLID else 0)
    stat = ImageStat.Stat(im.convert("RGB"), mask)
    return im, [m for m in stat.mean]


def apply_gain(im, gains):
    channels = im.split()
    out = []
    for ch, g in zip(channels[:3], gains):
        lut = [min(255, max(0, int(round(v * g)))) for v in range(256)]
        out.append(ch.point(lut))
    out.append(channels[3])
    return Image.merge("RGBA", out)


def main():
    DST.mkdir(parents=True, exist_ok=True)
    ref_im, ref_mean = solid_means(SRC / REF)
    report = {"reference": REF, "reference_mean_rgb": ref_mean,
              "strength": STRENGTH, "gain_range": [MIN_GAIN, MAX_GAIN], "frames": {}}

    files = sorted(p for p in SRC.glob("*.webp"))
    for path in files:
        im, mean = solid_means(path)
        gains = []
        for c in range(3):
            raw = ref_mean[c] / mean[c] if mean[c] else 1.0
            g = 1 + STRENGTH * (raw - 1)
            gains.append(round(min(MAX_GAIN, max(MIN_GAIN, g)), 4))
        out = apply_gain(im, gains)
        out.save(DST / path.name, "WEBP", quality=WEBP_QUALITY, method=6)

        _, new_mean = solid_means(DST / path.name)
        report["frames"][path.name] = {
            "before_mean_rgb": [round(v, 2) for v in mean],
            "gain_rgb": gains,
            "after_mean_rgb": [round(v, 2) for v in new_mean],
        }

    (DST / "gains.json").write_text(json.dumps(report, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")

    def lum(m):
        return 0.2126 * m[0] + 0.7152 * m[1] + 0.0722 * m[2]

    ref_l = lum(ref_mean)
    before = [abs(lum(v["before_mean_rgb"]) / ref_l - 1) for v in report["frames"].values()]
    after = [abs(lum(v["after_mean_rgb"]) / ref_l - 1) for v in report["frames"].values()]
    print(f"帧数 {len(files)}  基准亮度 {ref_l:.1f}")
    print(f"修正前亮度偏差：最大 {max(before) * 100:.1f}%  平均 {sum(before) / len(before) * 100:.1f}%")
    print(f"修正后亮度偏差：最大 {max(after) * 100:.1f}%  平均 {sum(after) / len(after) * 100:.1f}%")
    print(f"输出目录 {DST}")


if __name__ == "__main__":
    main()
