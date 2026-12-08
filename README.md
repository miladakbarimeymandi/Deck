<p align="center"><img src="src/Resources/app/public/icon.png" width="96" alt="Deck icon"></p>

# Deck

A free, software-only macro pad for your Mac. Press a key on screen, on your keyboard, or on your iPhone, and Deck opens an app, sends a shortcut, controls your music or runs a system action.

I always wanted a hardware macro deck and never bought one, so I built the software version instead.

![Deck showing a page of system keys](screenshots/01-system-keys.jpg)

| Your favourite sites, one press away | Every key is yours to design |
| --- | --- |
| ![A page of website keys](screenshots/02-web-keys.jpg) | ![Editing a key: title, icon and light colour](screenshots/03-edit-key.jpg) |

<p align="center"><img src="screenshots/04-iphone.jpg" width="520" alt="Deck running on an iPhone"></p>

## What it does

- **A grid of keys** you fully control: title, icon and colour for every key
- **Key types:** open an app, open a website, send a keyboard shortcut, media controls, system actions (screenshot, Mission Control, dark mode, lock, display off) and open a folder
- **Toggle keys** that show their state, such as Mute
- **Pages:** switch between up to 9 pages with the number keys
- **Three ways to open it:** `Option + D` from anywhere, a click on the Dock icon, or a click on the notch
- **Keyboard grid:** `Q W E R T` / `A S D F G` / `Z X C V B` press the keys without touching the mouse
- **iPhone as the deck:** open Deck on your phone over your local network, pair once with a 6-digit PIN, and add it to the Home Screen
- **Starts with your Mac** and lives in the menu bar

Deck ships with a generic starter layout (common apps, websites, media and system keys). Everything you customise is stored on your own Mac.

## Install

1. Install [Node.js](https://nodejs.org) (LTS).
2. Download `Deck-1.3.zip` from the [Releases](../../releases) page and unzip it.
3. Drag `Deck.app` into your Applications folder and open it.
4. The first time, macOS says it cannot verify the app, because it is not from the App Store. Go to **System Settings > Privacy & Security**, scroll down and click **Open Anyway**.
5. Deck sets itself up in about 30 seconds and appears as a grid icon in the menu bar. It offers to install Apple's Command Line Tools if they are missing; they are needed to build the small menu-bar helper.

The first time a key sends a keyboard shortcut, macOS asks for Accessibility permission. Allow it once.

Please use the release zip rather than "Download ZIP" on this page: the green button does not keep the launcher's executable permission.

## Use

| Action | How |
| --- | --- |
| Show or hide Deck | `Option + D` |
| Press keys from the keyboard | `Q W E R T` / `A S D F G` / `Z X C V B` |
| Switch pages | `1` to `9` |
| Customise keys | Menu bar icon > Edit Keys… |
| Use your iPhone | Menu bar icon > Settings & iPhone… |

## Privacy and security

- Deck runs entirely on your Mac. No account, no analytics, no outside servers.
- It starts a small local server on port `7777` so the panel and your iPhone can talk to it. Other devices on your network must pair with the PIN before they can press keys.
- Your layout, icons and pairing data live in `~/Library/Application Support/Deck`. Nothing personal is in this repository.
- Only use the iPhone feature on a network you trust.

## How it works

```
src/                           (becomes Deck.app/Contents in the release)
  MacOS/Deck                    Launcher script: first-run setup, builds the helper, starts the server
  Resources/app/server.js       Local server and key actions, plain Node.js with zero dependencies
  Resources/app/public/         The deck UI, one HTML file that also works as a phone web app
  Resources/native/Deck.swift   Menu-bar helper: global hotkey, panel window, Dock and notch triggers
screenshots/                    Images used in this README
```

There is no build system and there are no npm packages. The Swift helper is compiled on your Mac on first launch.

## Requirements

macOS 12 or later, Node.js, and Apple's Command Line Tools.

## Contributing

Bug reports, ideas and pull requests are welcome. See [CONTRIBUTING.md](CONTRIBUTING.md).

## About

Deck is a personal hobby project, vibe-coded with AI (Claude) as a way to learn how macOS menu-bar apps and local web apps work. It is free and open source.

It is an independent project and is not affiliated with Elgato, Stream Deck or Apple.

## License

[MIT](LICENSE)
