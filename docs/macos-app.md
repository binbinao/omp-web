# Omp Web for Mac

Omp Web.app starts the Omp Web server and opens Omp Web in your browser.

[简体中文](./macos-app.zh-CN.md)

## Install

1. Download the zip for your Mac:
   - [Apple silicon (M1 and later)](https://github.com/binbinao/omp-web/releases/latest/download/Omp-Web-macos-arm64.zip)
   - [Intel](https://github.com/binbinao/omp-web/releases/latest/download/Omp-Web-macos-x64.zip)

   Not sure which? Apple menu → About This Mac: **Chip** means Apple silicon, **Processor** means Intel.
2. Open the zip and drag **Omp Web** into **Applications**.
3. Open Omp Web from Applications.

The app needs macOS 13.5 or later.

## The First Launch

The app is not notarized by Apple, so macOS stops the first launch with a message that Apple could not verify Omp Web. This happens once:

1. Click **Done** in that message.
2. Open **System Settings → Privacy & Security** and scroll down to **Security**. Next to the line about Omp Web, click **Open Anyway**.
3. Click **Open Anyway** again in the next message and enter your password.

The button appears for about an hour after the blocked launch; if it is gone, open Omp Web again and repeat. Updates from the app itself skip this step.

If macOS says Omp Web **is damaged**, the download is incomplete. Download it again.

## Using It

- Omp Web opens in your default browser. The first start takes up to half a minute, the next ones about a second.
- The app has no window and no Dock icon. It lives in the menu bar as **π**: Open Omp Web, Show Server Log, Port, Start at Login, the version, Check for Updates, Quit Omp Web. If you installed Omp Web as an app from the browser (PWA), that is the one Omp Web icon in the Dock.
- Open Omp Web.app again while it runs and it opens the page. This also works when the menu bar hides the π.
- Quit from the π menu stops the server.
- If its port is already taken, most often by an Omp Web started with `npx` or `omp-web`, the app offers to open what runs there or to use another port.
- **Port: 30141…** in the π menu changes the port. Omp Web restarts at the new address; bookmarks, an installed web app (PWA) and what the browser keeps for Omp Web, such as the theme, stay with the old one.
- **Start at Login** in the π menu starts Omp Web each time you log in, without opening the page: choose Open Omp Web in the π menu when you need it. macOS lists it under System Settings → General → Login Items, where you can turn it off too. After a restart, Omp Web answers only once you have logged in.
- Menus follow the macOS language: English, Simplified and Traditional Chinese, Korean and Russian.

Omp Web.app reads and writes the same omp agent directory (`~/.omp/agent` by default) as the `omp` CLI and the npm version of Omp Web: sessions, settings, models and plugins are shared.

Commands the agent and the terminal run see the same environment as a shell in Terminal: the `PATH` and variables your `~/.zprofile` and `~/.zshrc` set, so tools from Homebrew, nvm or conda and API keys you export there work. The app reads them when the server starts: after editing those files, quit Omp Web from the π menu and open it again. The app's own Node.js comes last in that `PATH`: a Node.js you installed stays the one your projects use.

## Access from Other Devices

To use Omp Web from a phone or tablet on the same Wi-Fi, choose **Allow Access from Other Devices** in the π menu and set a password of at least 8 characters. Omp Web restarts listening on the network; the π menu then copies its address (`http://<this Mac's address>:<port>`) and changes the password. Every browser signs in once with it, this Mac's included. Choose the item again to turn it off.

Anyone on that network who has the password can run commands on this Mac, and the connection is not encrypted: turn it on only on a network you trust, and use a trusted VPN to reach Omp Web from elsewhere. A sleeping Mac does not answer. The password is kept in `~/Library/Application Support/Omp Web/remote-access-password`, readable by your user only.

## Updates

When a new version is released, a red dot appears on the π in the menu bar, and **Check for Updates…** in the π menu becomes **Update to <version>…**. The dot goes once you open the menu; the item stays until you update. Updating downloads the new app, checks it, restarts Omp Web (running sessions stop) and keeps the pages you have open. The app must be in a folder you can write to, such as Applications: one opened straight from Downloads cannot replace itself, and says so.

Omp Web looks for a new version when it starts and once a day; **Check for Updates…** looks right away. The version above it opens the [releases page](https://github.com/binbinao/omp-web/releases), with what changed in each version.

## Files

| Path | What |
| --- | --- |
| `/Applications/Omp Web.app` | The app |
| `~/Library/Caches/Omp Web/runtime/` | The server's copy of Node.js and Omp Web, made at the first start of each version. A cache: Time Machine skips it, and the app makes it again if it is gone |
| `~/Library/Application Support/Omp Web/` | The password for other devices, when you set one |
| `~/Library/Application Support/Omp Web/remote-access-password` | The password for other devices, when you set one |
| `~/Library/Logs/Omp Web/server.log` | The last run's server log (π → Show Server Log) |
| `~/.omp/agent/` | omp's data, shared with the CLI |

To uninstall, quit Omp Web and move the app to the Trash. What stays is small, apart from the runtime copy, a cache that cache cleaners remove too; to remove everything, also delete `~/Library/Caches/Omp Web`, `~/Library/Application Support/Omp Web` and `~/Library/Logs/Omp Web`. Leave `~/.omp/agent` unless you want to remove omp's data too.

## Building It

`packaging/macos/build-app.sh` builds the app and its zip locally. No release workflow builds it in this repository; see the script's header for its options.
