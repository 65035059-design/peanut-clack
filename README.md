# Peanut Clack

**English** | [简体中文](./README.zh-CN.md)

**Your keystrokes. A Shiba's little paws.**

A desktop companion for Mac, based on Peanut, the maker's Shiba Inu. Type, move your mouse, or give him a head pat. He has a mechanical keyboard of his own—and a few useful tricks for your workday.

[![License: MIT](https://img.shields.io/badge/License-MIT-b89a62)](./LICENSE)
[![Release](https://img.shields.io/github/v/release/65035059-design/peanut-clack)](https://github.com/65035059-design/peanut-clack/releases)
[![macOS](https://img.shields.io/badge/macOS-26%2B%20%C2%B7%20Apple%20Silicon-343434?logo=apple)](https://github.com/65035059-design/peanut-clack/releases/tag/v0.19.0)

![Peanut at his keyboard, from the in-app welcome illustration](./assets/guide/peanut-welcome.webp)

**[Download v0.19.0 for Mac](https://github.com/65035059-design/peanut-clack/releases/tag/v0.19.0)** · [See the animations](#meet-your-new-coworker) · [Build from source](#develop--build)

## Meet your new coworker

![Peanut alternates his paws while typing, then concentrates and blinks](./docs/media/peanut-typing.gif)

![Peanut enjoys head pats, smiles, and gets sleepy](./docs/media/peanut-moods.gif)

*Looping illustrations assembled from the app's original artwork; these are silent animations, not screen recordings. The app includes 120 artwork frames, rather than running at a claimed 120 fps.*

## Small paws, useful habits

- **Type together.** Keyboard and mouse activity drive Peanut's paws and gaze. Fast typing brings out his focused expression; head pats, blinks, yawns, and sleepy moments add personality.
- **Take a walk along the bottom of your screen.** Leave the computer idle for a few minutes while Peanut is near the bottom edge, and he stands up from his keyboard, strolls along the screen edge to sit and daydream, then trots right back as soon as you touch the keyboard or mouse (can be toggled in the menu bar).
- **Make it sound right.** Choose from three keyboard consoles and six sound options: a soft synthesized sound plus five recorded mechanical switch packs, including Cherry MX Blue, Brown, and Topre.
- **Translate with a paw-marked selection.** On macOS, use a configurable key gesture and mouse drag to select an area. A Swift AppKit overlay handles selection; Apple Vision reads the text. Translate between Simplified Chinese and English with downloaded Apple system language packs, or configure an OpenAI-compatible endpoint, including a local model. Compare with the original or overlay the translation at its original positions.
- **Feed him a file.** Drag a file onto Peanut, review the confirmation, and move it to the system Trash. “Keep” is the default choice. This moves the dropped files; it does **not** empty the Trash.
- **Keep an eye on local AI tools.** The radar reads local Codex, Claude Code, MiMo, and OpenCode activity or usage. Available onWatch data adds quota information. Values depend on the source; local usage is not a universal remaining-quota meter. Completion nudges infer a pause in local activity, rather than receiving an authoritative task-complete event.
- **A workday with a little rhythm.** A daily receipt tracks keystroke counts, active minutes, and peak typing speed. Every 1,000 keystrokes earns a virtual snack. Time-of-day and break reminders round out the day.
- **Fit your desk.** Resize from 0.3× to 1.5×, snap to screen edges, switch UI language (Simplified Chinese, English, and Thai), and toggle visibility with `⌘⇧H`. Reopen the welcome guide from Settings whenever you need it.

## Download & first launch

1. Open the **[v0.19.0 Release](https://github.com/65035059-design/peanut-clack/releases/tag/v0.19.0)** and download the macOS **arm64 DMG** for Apple Silicon.
2. Open the DMG and drag **Peanut Clack.app** into **Applications**.
3. Launch the app and follow the welcome guide.

**Compatibility:** the current native helpers target **macOS 26.0 / arm64**. Use macOS 26 or later for this release's native features. Intel Macs and Windows do not have a verified release in this launch.

**First-open warning:** this build is not Developer ID signed or Apple notarized. If macOS blocks it, try Control-click → **Open** in Finder. If it remains blocked, open **System Settings → Privacy & Security → Open Anyway**, then confirm. Grant access only after you have checked the download's source.

Enable permissions when prompted for the features you use:

| Permission | Used for |
| --- | --- |
| Accessibility / Input Monitoring | Global keyboard and mouse interaction, selection gestures, and external drag handling |
| Screen Recording | Reading the screen region you select for OCR and translation |

Download the system translation language packs before using local translation. API translation requires your own endpoint and model; a remote provider may charge for usage. Loopback endpoints such as `localhost` and `127.0.0.1` can run without an API key.

## Develop & build

The desktop shell uses **Electron**, with **React / Astryx / StyleX** interfaces. macOS selection and OCR/translation use **Swift AppKit, Vision, and Translation** helpers.

Requirements: Node.js **20+**, npm, and macOS **26+** on Apple Silicon for the current native build. Install Xcode Command Line Tools and ensure `swiftc` is available with a toolchain/SDK that supports macOS 26.

```bash
git clone https://github.com/65035059-design/peanut-clack.git
cd peanut-clack
npm ci
npm start
```

`npm start` builds the UI and native helpers before launching Electron.

```bash
npm run build:mac   # Apple Silicon DMG, written to dist/
npm run pack        # Unpacked macOS arm64 app, written to dist/
npm run build:win   # Windows x64 build path; not tested on real hardware
```

Windows builds do not include the macOS native translation/gesture helpers. The Windows command is a development path, not a promise of feature parity.

## Privacy & data

- Keyboard statistics persist as local counters and daily totals. The pet can show key-name bubbles while you type; **Privacy Mode** hides those labels. It does not disable the global input hook.
- The AI radar reads supported local databases and logs. onWatch is optional; without a compatible data source, the corresponding quota information is unavailable.
- Translation settings stay in the app's local `userData` directory. API keys are encrypted using Electron `safeStorage`; saving a key requires system secure storage to be available.
- The screen selection is processed with Apple Vision locally. System translation uses downloaded language packs. If you choose API translation, the recognized text is sent to the endpoint you configure. That provider's data policies and charges apply.

## Credits & license

Made by **北鱼bobo · 九天青年工作室 (Jiutian Youth Studio)**, with Peanut — the maker's adopted black Shiba Inu — as the inspiration. If you can't keep a real dog by your desk right now, feel free to adopt Peanut onto your screen.

<p align="center">
  <img src="./docs/media/peanut-real.jpg" alt="The real Peanut, a happy black Shiba Inu" width="320" />
  <br />
  <em>The real Peanut.</em>
</p>

Source code is free and open source under the [MIT License](./LICENSE). Original Peanut artwork, photography, and branding remain All Rights Reserved — see [ASSETS-LICENSE.md](./ASSETS-LICENSE.md) (free for personal use; no commercial resale or re-skinned re-uploads).

- Recorded switch sounds: [Mechvibes](https://github.com/hainguyents13/mechvibes) (MIT).
- OCR / translation references: [TextFlow](https://github.com/BA7IEE/TextFlow) and [translate](https://github.com/Arthur-Ficial/translate) (MIT).
- Interface: Astryx, React, and StyleX (MIT).

See [third-party licenses](./THIRD_PARTY/) and [translation acknowledgments](./THIRD_PARTY_TRANSLATION.md) for details.

If Peanut makes your desk a little nicer, a star helps other people find him. Bug reports and contributions are welcome through [Issues](https://github.com/65035059-design/peanut-clack/issues) and pull requests.
