# FlowGlass — Liquid Glass New Tab

*[繁體中文說明](README.zh-TW.md)*

A liquid-glass new tab page for Chrome. Offline-first: everything stays on your machine and the page makes no network requests of its own, apart from the optional weather widget (Open-Meteo). No analytics, tracking, or ad code of any kind.

## Features

- **Wallpaper** — your own images or video (200 MB max) — pick a file or just drag it onto the page — 6 built-in gradients, slideshow (on every new tab or on a timer), adjustable dimming
- **Liquid glass** — a smooth-edged lens refraction (flat and clear in the middle, bending toward the edges) generated once and cached, or the classic ripple filter; adjustable blur / opacity / refraction, edge highlights, mouse parallax, entrance animation
- **Theme color** — sampled automatically from the wallpaper, or pick your own
- **Clock** — digital, minimal, flip and analog faces that can be stacked freely, plus a standalone flip clock; adjustable size and optional glass card; Chinese lunar date in Traditional or Simplified Chinese
- **Search (v2.0)**
  - Google, Bing, DuckDuckGo, Yahoo, YouTube, Wikipedia, plus AI engines: Google AI Mode, Perplexity, ChatGPT and Gemini
  - **AI mode** pill: one click (or <kbd>Tab</kbd>) sends the query to your chosen AI engine; <kbd>Shift</kbd>+<kbd>Enter</kbd> asks AI directly
  - **Prefix switching** — type `@g`, `@ai`, `@yt`, `@w`, `@p` (and more) followed by a space to use another engine for one search
  - **Custom search engines** with your own `%s` URL template and optional prefix
  - Grows to up to 5 lines for long prompts (<kbd>Alt</kbd>+<kbd>Enter</kbd> for a new line); typing an address such as `github.com` or `localhost:3000` goes straight there
  - Optional Google Lens and voice-search buttons, on-device history suggestions with per-item delete
- **Shortcut dock** — real links (middle-click / <kbd>Ctrl</kbd>+click to open in a new tab), drag to reorder, one-click add for common services, automatic favicons with a letter fallback, or your own emoji / image icon
- **More** — quick notes, Pomodoro timer that keeps running across tabs, weather in °C or °F, privacy-aware export/import, drag any widget anywhere
- **Live sync between tabs** — settings, dock, notes, search history and the timer stay in step across every open new tab
- **11 languages** — English, 繁體中文, 简体中文, 日本語, 한국어, Español, Français, Deutsch, Português, Русский, Tiếng Việt — detected automatically on first run

## Keyboard shortcuts

| Key | Action |
| --- | --- |
| <kbd>/</kbd> | Focus the search bar |
| <kbd>Enter</kbd> | Search (or open the typed address) |
| <kbd>Shift</kbd>+<kbd>Enter</kbd> | Ask the AI engine |
| <kbd>Tab</kbd> (with text) | Toggle AI mode |
| <kbd>Alt</kbd>+<kbd>Enter</kbd> | New line |
| <kbd>↑</kbd> / <kbd>↓</kbd> | Move through suggestions |
| `@yt ` … | Search YouTube just this once (any engine prefix works) |
| <kbd>Esc</kbd> | Close suggestions / menus / the settings panel |

## Install

1. Unzip this folder anywhere you like (keep the folder — deleting it uninstalls the extension)
2. Open Chrome and go to `chrome://extensions`
3. Turn on **Developer mode** (top right)
4. Click **Load unpacked** (top left) and select the `FlowGlass` folder
5. Press Ctrl+T to open a new tab

> Chrome may show a "Disable developer mode extensions" prompt on later startups. Choose **Keep** — this is normal for extensions not installed from the Web Store.

Requires Chrome 111 or newer. Upgrading from 1.x keeps all of your settings, shortcuts, notes and wallpapers — they are migrated automatically the first time v2.0 opens.

## Usage

- The gear button in the bottom right opens the settings panel; press <kbd>Esc</kbd> or click an empty part of the page to close it
- Hover a widget and grab the `⠿` handle to drag it anywhere; **Reset layout** in the settings panel restores the defaults
- **Backup**: *Export look & layout* leaves out your location, city, name, notes and search history, so it is safe to share; *Full backup* includes everything and is meant for you only
- Weather is off by default. Once enabled, leave the city blank to use your location, or type a city name

## Permissions

| Permission | Why |
| --- | --- |
| `unlimitedStorage` | Keeps your uploaded wallpapers (IndexedDB) from being evicted |
| `favicon` | Shows shortcut icons from Chrome's own local favicon cache — no network requests |
| `geolocation` | Only used when weather is on and the city is left blank; the position is rounded to about 1 km and refreshed at most every 6 hours |

## Privacy

See [PRIVACY.md](PRIVACY.md). Short version: no personal data is collected, transmitted to the developer, or sold.

## Development

`node tools/verify.mjs` runs the pre-release checks: JSON validity and store-description length, JS syntax, identical i18n keys across all 11 languages, every used key defined, no `innerHTML`, no unused permissions. The `tools/` folder is not needed in the published package.

## License

MIT License
