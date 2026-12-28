# dsh-cgss-idol-theme

[中文说明](README.md) · [Showcase](https://alycestocking.github.io/dsh-cgss-idol-theme/)

A multi-character **Web theme and Windows desktop companion** for [DeepSeek Harness](https://deepseek-harness.github.io/deepseek-harness/), featuring idols from THE IDOLM@STER Cinderella Girls. Yukimi Sajo is the default character; search by name or romanization to choose another idol.

This is the original `dsh-yukimi-theme` repository with `dsh-idol-theme` integrated and the repository renamed. Shared history and the multi-character development commits are preserved. It is no longer a Yukimi-only theme or a separate two-character trial. The package is `dsh-cgss-idol-theme`; its internal plugin entry is `cgss-idol-theme`.

## Features and coverage

- **1.6.0 · Idol office and DSH 0.4:** Supports the `std:timer` service in DSH `0.4.0-rc.1`, fixing a missing Web theme even when the companion was running. Long-press the pet or right-click the Windows companion and choose 偶像事务所 to manage personalized looks for 190 idols. The page hides its own pet while the companion is active.
- **Conversation motion and toolbar fix (1.5.1):** The selection indicator slides between Chat and Trajectory, and the composer glows in the idol’s color when focused. Hover over your message or an assistant reply to reveal the timestamp and actions with a downward fade. The left corners of the assistant toolbar are no longer clipped. Actions stay visible on touch devices and appear on keyboard focus. Animations respect reduced motion preferences.
- **Companion integration and readability (1.5.0):** Plugins on the same Host can sync appearance, request interactions or outfit changes, and receive character changes and displayed dialogue. The Web theme unifies chat headers, improves timestamp and reading contrast in both modes, and keeps artwork clear of right-hand previews and toolbars.
- **Idol palettes and companion interactions (1.4.0):** Adds per-idol light and dark palettes for Web and the companion, improves home and chat readability, preserves autograph colors, and adds companion profiles, room interactions and controls.
- **New DSH compatibility and tab layout (1.3.5):** Fixes companion initialization failing with `agents.roots is not a function`, supporting the new agent enumeration API while excluding subagents. Resets inherited negative margins on themed conversation/trajectory tabs to prevent overlap. Fully restart the Host after updating.

- **Empty-surface fixes (1.3.4):** Removes the blank thinking-state box and the translucent bar in new conversations while preserving status text, layout controls, normal titles/tabs, and responsive light/dark styling. See the [validation notes](docs/empty-surfaces-validation.md).

- **Companion startup fix (1.3.3):** Fixes valid standalone runtimes being reported as missing inside the DSH Electron Host. Physical runtime verification uses Electron `original-fs`, preserving hash and path checks without changing global ASAR behavior. Existing valid Electron 44.5.1 caches can be reused; fully restart the Host after updating.

- **Idol search and favorites (1.3.2):** Both Web and Windows settings use one searchable dropdown. Filter by name or romanization, and use the five-point star beside it to favorite the current idol. Favorites have an orange filled star, are marked in the dropdown, and appear first while preserving catalog order within each group. Arrow keys, Enter and Escape are supported. Favorites persist in local storage for each surface; Web and desktop favorites are not shared.

- **Idol office:** Search by name or romanization with portrait thumbnails. Under 衣装与姿态, star individual outfits and filter with 只看收藏. The star beside the search field still favorites the idol. In 卡面画廊, open a full-size preview, browse with ←/→ and apply to change the background, or press Esc to cancel. 搭配预设 provides three slots per idol. Overwriting and clearing require confirmation.
- **190/190 selectable idols.** Web and Windows now include Takumi Mukai and Tomoe Murakami. All eight previously excluded outfits are back, with 100 earlier icon associations corrected and existing indices preserved. See the [roster report](research/roster/README.md) and [coverage exceptions](research/roster/coverage.json).
- **Asset catalog:** 1,883 selectable outfits, 7,532 petit poses and 3,752 CGSS background URLs. Character colors, signatures, Mobamas cards, stickers and transition animations are used where available; not every idol has a sticker or animation.
- **Web backgrounds and performance:** A new card replaces the last good one only after decoding. If the first load fails, the theme color remains visible. Reconnecting retries a failed selection. You can also reopen and apply the same card in the Web gallery, or switch away and back using the standalone companion. Search no longer expands every idol and line up front, and idle pages no longer check companion state every second. [Implementation and measurements](docs/phase2-performance.md)
- **Character styling:** impression-color accents and glows, light/dark adaptation, translucent frosted reading surfaces, fading history edges and a separate composer surface.
- **Pet interaction:** drag, single-click to flip and show text, double-click to change outfits, or long-press for settings. Enter/Space interact, the menu key opens settings, and Escape closes them. Resize the Web office from its bottom-right corner or use the expand/restore button. The separate desktop settings window remembers its position and size.
- **Decorations:** signature watermarks and optional Mobamas card rotation (off by default), without reserving an extra sidebar. Below 1100px width or 640px height, cards/signatures hide and the pet shrinks. Immersive modes have separate visibility rules.
- **Background-only mode:** click empty chat background or press Alt+I to hide sidebars, title, composer and history temporarily. Click the background again, scroll upward or press Esc to restore. History messages and interactive controls are not ordinary background-click targets.
- **Immersive reading:** long-press history for 650ms or press Alt+Shift+I to retain scrollable history while hiding sidebars, title and composer. Repeat the gesture/shortcut or press Esc to restore the previous layout. Movement, scrolling and changes to the text selection cancel the hold; buttons, links, inputs and wide tables do not trigger it.
- Both modes work only in the main Chat view. DSH handles blank clicks on the home screen. Trajectory, Statistics and embedded chats do not trigger either mode. Switching sessions or leaving Chat restores the layout automatically.
- **Dialogue:** taps use the current outfit's Chinese translated lines first, then common lines, then `。。。。。`. Each pool uses a shuffled queue; after a cycle is exhausted it reshuffles, avoiding a repeated boundary line when multiple lines exist. Startup greetings use local time (morning before 11:00, noon from 11:00 to before 17:00, night from 17:00); switching characters uses the stamina-full scene. **Text only: no voice playback or model-generated conversation.**
- **Automatic dialogue differs by platform:** Windows tries every ten minutes and skips while flipping; 30% of attempts use a scene (treadmill while a task is running, otherwise stamina-full), with ordinary dialogue otherwise. Web checks every five seconds and triggers only after at least ten minutes and mouse/keyboard activity within the last 30 seconds; 30% use stamina-full, without task-dependent treadmill selection.

Images load online from the BWiki CDN and require connectivity. These counts describe the checked-in metadata snapshot, not a download/visual audit of every image or idol. **The current source contains 1,876 outfit-specific dialogue pools with 95,544 lines.** Seven outfits (outfit 1 for Uzuki Shimamura, Chitose Kurosaki, Chiyo Shirayuki, Rin Shibuya, Hayate Hisakawa, Mio Honda and Nagi Hisakawa) fall back to common dialogue. Each of the 190 selectable idols has 19 common/scene lines, totaling 3,610 (one corpus, counted once). Among selectable idols, 130 have sticker references and 151 have transition-animation references.

## Windows companion

The separate companion starts only in the **desktop profile on Windows**; an ordinary Web profile does not launch it. The transparent window remains when the main DSH window is minimized or hidden, and closes when the plugin is disabled or the Host exits. The in-page pet hides only after the companion is ready; it remains available if startup fails.

- Monitors live root sessions and outstanding requests; child agents do not get separate notices.
- Distinguishes turn completion, failure, cancellation, questions and approvals using labels and the selected idol's scene dialogue, rather than a uniform placeholder. Turn completion does not mean the entire project is complete.
- Questions/approvals remain until settled. Terminal notices last about five seconds and queue behind outstanding requests. Each new notice triggers one flip; visible notices maintain topmost positioning without taking keyboard focus.
- Clicking a bubble opens the corresponding Harness session; it does not answer or approve anything.
- Supports multi-monitor dragging, screen bounds and click-through transparent regions. Pet and settings-window positions are saved separately.
- Warms only the current and next outfit for the current idol (up to eight poses), with bounded decoding concurrency/cache size. Outfit changes wait for decoding; failure preserves the current image. The settings window does not batch-preload outfits.

**Look memory:** Reloading the Web page restores the last idol. Switching back recalls that idol’s outfit, pose and background without using a preset slot. Signature and Mobamas visibility are global. Web data is local to the site. Desktop saves the current appearance and per-idol looks at `$DSH_HOME/idol-desktop/preferences.json` and reads older saves. Pages in the same desktop profile follow the companion’s current appearance; an existing desktop save takes precedence over the browser cache. Idol stars, outfit stars and the three presets are local to each surface and **do not merge across Web and desktop**. Clearing site data removes the corresponding records. With restricted storage, edits may last only for the session.

Host/helper communication uses a local named pipe with a random handshake; pages use authenticated DSH RPC. The legacy `/yukimi` RPC and some internal names remain for compatibility. No additional TCP listener is opened. The helper receives session identifiers, titles, status and preset lines—not chat message bodies.

### Public Host events (v1)

In the Windows `desktop` profile, subscribe with `ctx.on('idol/dialogue', handler, { global: true })` in another Host plugin. No theme import, RPC polling or running companion window is required. Check `event.version === 1` before consuming a frozen snapshot.

- `idol/appearance`: `{ version: 1, characterId, name, outfit, avatarUrl }` on companion readiness, preference updates (including character and outfit changes), and sync requests. Duplicates are possible. `outfit` is a string ID; `avatarUrl` is the current outfit's catalog icon. Subscribe before requesting sync.
- `ctx.emit('idol/pet-request', { version: 1, action: 'sync' })` requests the current Host appearance only. The other allowed actions require a ready companion: `interact` reuses single-click dialogue, `previous` and `next` wrap outfits and sync preferences after successful decoding. No offline queue, new network endpoint, arbitrary text, URL, preference patch, session action or approval control.
- `idol/character-changed`: `{ version: 1, characterId, previousCharacterId }` on a normalized ID change from the page or companion. No initial replay or outfit-only event.
- `idol/dialogue`: `{ version: 1, source: 'notification', noticeId, sessionId, kind, characterId, scene, text, turn? }`. Kinds map to scenes: `completed → pushBusiness`, `error/aborted → idle`, `question → story`, `approval → colleague`. Only turn endings include numeric `turn`. Notices still pending after coalescing (~25 ms) publish once per notice instance; deduplicate restored requests by `noticeId`.
- Notification text and character are captured at notice creation without interpolating session titles. Notification publication does not imply display.
- `idol/dialogue` also emits `{ version: 1, source: 'idle', characterId, outfit, scene, text }` when the Windows companion shows an automatic bubble. `outfit` is a string ID. `scene` is `stamina`, `treadmill` or `random`. The exact displayed line is reused, never drawn twice. Disabled or suppressed bubbles emit nothing. Filter by `source`, not by the unrelated notification scene `idle`.
- `idol/dialogue` sends `{ version: 1, source: 'click', characterId, outfit, scene: 'random', text }` for the exact line displayed on a single click or focused Enter/Space press, even with auto talk disabled. Double-clicks, drags, long presses, key repeats and suppressed bubbles emit nothing.
- No session titles, chat bodies, audio, greetings or Web-only interactions are sent.

## Installation

**Upgrading the same package:** No uninstall is necessary. On Windows, wait for sessions to go idle, disable the theme and let the companion exit before updating. An older running companion can lock the package directory (`EPERM`). Back up `$DSH_HOME/idol-desktop/preferences.json`, especially before downgrading: older versions discard per-idol looks when saving. Favorites and presets are stored separately. After upgrading, enable both the bundle and the `cgss-idol-theme` entry, then fully restart Desktop and its Host. A valid Electron 44.5.1 cache can be reused.

### Migrating from the old packages

Renaming the GitHub repository does not automatically rename existing profile dependencies. Work while sessions are idle and back up your companion preferences first.

1. Disable and remove any installed `dsh-yukimi-theme` or `dsh-idol-theme` through the Plugins page before installing the new package. Do not enable old and new themes together: they share parts of the RPC, CSS and storage implementation.
2. Existing `dsh-idol-theme` preferences under `idol-desktop` continue to be used. The older Yukimi-only package used `yukimi-desktop`; this rename **does not automatically migrate that directory**. Keep it as a backup and reconfigure the new theme if needed.
3. Check both the new package switch and its internal `cgss-idol-theme` entry, then fully restart the corresponding DSH service or desktop application and Host.

For a Web profile, remove only the old packages actually installed:

~~~sh
dsh plugin --profile web remove dsh-yukimi-theme
dsh plugin --profile web remove dsh-idol-theme
~~~

### Lightweight package (1.6.0)

Download `dsh-cgss-idol-theme-1.6.0.tgz` from [GitHub Release v1.6.0](https://github.com/AlyceStocking/dsh-cgss-idol-theme/releases/tag/v1.6.0). Use **Plugins → Add plugin** with the local archive, or replace `dsh-cgss-idol-theme@1.6.0` in the commands below with the absolute archive path (including for `npx --package`). Keep the archive for future dependency reinstalls.

The lightweight package contains all Web theme and companion code, **but no Electron binaries**. Web users do not need the companion runtime; Windows x64 companion users must install it explicitly after installing the plugin. There is no `postinstall`, and plugin startup never downloads Electron automatically.

- npm page: <https://www.npmjs.com/package/dsh-cgss-idol-theme>
- **Check the registry for available npm versions.** If the specified version is not yet listed, use the GitHub Release archive above.

Choose the profile you actually use; for desktop installation, use **DSH Desktop's own CLI**:

~~~sh
# Web theme
dsh plugin --profile web add dsh-cgss-idol-theme@1.6.0
# Windows companion (also requires the runtime step below)
dsh plugin --profile desktop add dsh-cgss-idol-theme@1.6.0
~~~

### Lightweight package: explicitly install the Windows companion runtime

On Windows x64, with Node.js **22.12.0 or newer** and npm, explicitly run:

~~~powershell
npx --yes --package=dsh-cgss-idol-theme@1.6.0 dsh-cgss-idol-runtime install
npx --yes --package=dsh-cgss-idol-theme@1.6.0 dsh-cgss-idol-runtime status
~~~

If the Host uses a custom `DSH_HOME`, installation and status checks must target the same directory, for example:

~~~powershell
npx --yes --package=dsh-cgss-idol-theme@1.6.0 dsh-cgss-idol-runtime install --dsh-home "D:\DSHData"
npx --yes --package=dsh-cgss-idol-theme@1.6.0 dsh-cgss-idol-runtime status --dsh-home "D:\DSHData"
~~~

The runtime is pinned to Electron **44.5.1 / Windows x64**, stored under `$DSH_HOME/idol-desktop/runtimes/electron-44.5.1-win32-x64/` (`DSH_HOME` defaults to `~/.dsh`), not an npx temporary directory. A valid cache of the same version is reused without downloading again. Currently, every `status` check and every Host startup that resolves the cache reads and SHA-256-verifies each file across the entire Electron cache (roughly several hundred MB). This verification is offline, but incurs disk I/O on every check/startup, not just the first validation. After installation and verification with `status`, check activation switches and **fully restart DSH Desktop and its Host**. The Host uses Electron from this fixed cache to run [desktop/main.cjs](<desktop/main.cjs>) from the currently installed plugin; retaining an npx temporary directory is unnecessary.

Use `--archive` with a previously downloaded [official Electron zip](https://github.com/electron/electron/releases/download/v44.5.1/electron-v44.5.1-win32-x64.zip) for offline runtime installation:

~~~powershell
npx --yes --package=dsh-cgss-idol-theme@1.6.0 dsh-cgss-idol-runtime install --archive "D:\Downloads\electron-v44.5.1-win32-x64.zip" --dsh-home "D:\DSHData"
~~~

Online downloads and `--archive` must both pass the same pinned SHA-256 check: `9b382492dcfee91f8f9e92c91f7972550a1b95d2299cac72279dab33a600d7db`, from the [official v44.5.1 SHASUMS256.txt](https://github.com/electron/electron/releases/download/v44.5.1/SHASUMS256.txt). `--archive` only avoids downloading the runtime; the npm package and dependencies needed by npx must also be cached to run fully offline.

**A smaller download does not mean a smaller total companion disk footprint**: first use still requires a separate Electron download and extraction. A `Ready` status verifies the runtime, not a running companion.

### GitHub Web theme installation (when npm is unavailable)

~~~sh
dsh plugin --profile web add github:AlyceStocking/dsh-cgss-idol-theme
~~~

Stop the old Web service, start `dsh web`, then refresh the page. Built browser JavaScript is committed, so no install-time prepare build is required. Append `#<commit SHA>` to the GitHub specification to pin a revision.

Use official plugin management rather than copying into node_modules and adding manual patch rows.

### Prebuilt complete package (an alternative for the Windows companion)

[GitHub Release v1.3.0](https://github.com/AlyceStocking/dsh-cgss-idol-theme/releases/tag/v1.3.0) provides the complete plugin with the Windows x64 Electron runtime and a SHA-256 checksum file. Remove old packages as described above, then install using **DSH Desktop's own CLI**:

```powershell
dsh plugin --profile desktop add "https://github.com/AlyceStocking/dsh-cgss-idol-theme/releases/download/v1.3.0/dsh-cgss-idol-theme-1.3.0.tgz"
```

Web users may replace the profile with `web`, but the complete archive includes the large Windows runtime. Prefer the lightweight npm package or GitHub source installation above if you only need the Web theme. Check activation switches and fully restart the relevant application. The v1.3.0 complete package remains available and is not overwritten by the lightweight npm package; its bundled runtime needs no separate runtime-install command. A Release archive is a pinned version; later `main` commits do not change its contents.

### Build a complete Windows desktop package

Requires Node.js **22.12.0 or newer**, npm, and access to Electron downloads. Electron is pinned to 44.5.1; the packaging target is Windows x64.

~~~powershell
git clone https://github.com/AlyceStocking/dsh-cgss-idol-theme.git
cd dsh-cgss-idol-theme
npm ci
npm run build:characters
npm run build:client
npm run check
npm test
npm run desktop:package
# Disable old themes and fully quit DSH while sessions are idle.
# The installer does not terminate running processes.
npm run desktop:install
~~~

Git sources do not include the ignored Electron binaries. This complete-package workflow still builds `desktop/runtime/win32-x64/CGSS Idol Desktop.exe` first and remains available; do not confuse it with the lightweight package's explicit runtime installation. Installing GitHub sources alone does not guarantee a runnable standalone companion. If downloads fail, use `npm run desktop:package -- --electron-zip-dir <directory>` with a local Electron zip directory.

The installer verifies the complete runtime, stores an immutable content-addressed archive containing lib, desktop and Electron under `$DSH_HOME/idol-desktop/packages/`, then invokes **DSH Desktop's own CLI** to update the desktop profile. Keep that archive for dependency reinstalls. Harness program files are not modified. To create an archive without installation: `npm run desktop:install -- --bundle-only`.

Updating an existing package can preserve disabled switches. Successful installation does not imply activation: check both package and internal entry switches. Fully restart DSH Desktop and its Host after Host-code updates; refreshing a page or closing only the main window can retain cached modules.

## Development and validation

- Edit non-generated sections of [the client](lib/client.js) for page logic. After asset/catalog changes, run `npm run build:characters` and `npm run build:client`, and commit generated output for GitHub installs.
- `npm run check` validates syntax and generated-data freshness. `npm test` covers cleanup, character switching, dialogue, notices, preferences, image-loading races, window bounds and package identity.
- Optional installed-runtime checks (DSH Desktop 0.4.0-rc.1): set `DSH_TEST_HOST_ROOT` to the installed `app.asar/dsh` and `DSH_TEST_ELECTRON` to the app executable, then run `node --test tests/host-installed-api.test.mjs tests/client-installed-timer.test.mjs`. Isolated processes check Cordis dependency resolution, timed requests and disposal, plus titles, pending questions, approvals, forks and subagents in memory. They do not open user sessions or launch the companion window.
- `npm run pack:npm` builds and checks the lightweight archive, rejecting bundled Electron binaries and archives of 10 MB or larger. Full distributions still use `desktop:package` and `desktop:install -- --bundle-only`.
- `npm run desktop:preview` uses synthetic state and isolated `build/preview-data/`; it does not call a model or alter production preferences.
- `desktop:sync` is only a temporary development copy, not a dependency-source update or an old-package rename migration. Prefer `desktop:install` for managed installation; dependency reinstalls may overwrite temporary copies.
- The earlier repository merge passed 120 tests. The 1.3.1 lightweight distribution passed 148 automated tests, official runtime ZIP validation, isolated installation and full-package compatibility checks. **Live DSH GUI acceptance has not been completed.** See [validation records](docs/validation.md) for historical evidence and current boundaries.

## Rights and sources

- **Code** is by AlyceStocking and licensed under the [MIT License](LICENSE).
- Character, official artwork and original dialogue rights belong to Bandai Namco Entertainment / Cygames and the relevant rights holders. This is an unofficial fan theme, not an official endorsement or license.
- Images are referenced online from [BWiki imascg](https://wiki.biligame.com/imascg); official image/audio binaries are not bundled. However, the repository **does contain collected Chinese dialogue/translation text and asset metadata**, and dialogue is embedded in the distributed [character registry](<lib/characters.js>) and [browser entry](<lib/client.js>). It would be inaccurate to claim that no official content is redistributed at all. Images are still downloaded/cached at runtime; remote referencing does not establish permission.
- Wiki/translation content remains subject to its contributors' and rights holders' terms; placing it here does **not** make it part of the code's MIT grant. This project grants no commercial rights to characters, artwork, original dialogue or translations.
- This document does not establish that all text redistribution permissions have been obtained. Before publication or redistribution, verify source terms, attribution requirements and rights-holder permissions; fan/noncommercial use does not automatically resolve licensing.
- Thanks to BWiki imascg's editors, translators and maintainers. External asset availability depends on the source site; metadata checks do not guarantee permanent URLs.
