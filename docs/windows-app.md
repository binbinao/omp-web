# Omp Web for Windows

Omp Web for Windows starts the Omp Web server and opens Omp Web in your browser.

[简体中文](./windows-app.zh-CN.md)

## Install

1. Download the zip for your PC:
   - [x64 (most PCs)](https://github.com/binbinao/omp-web/releases/latest/download/Omp-Web-windows-x64.zip)

   Not sure? Settings → System → About: **System type** says x64 or ARM.
2. Right-click the zip → **Extract All…**, and extract it to a folder you keep, such as your user folder. Not Program Files: Omp Web writes inside its own folder. The zip holds thousands of small files, which Windows' own extractor takes minutes over; [7-Zip](https://www.7-zip.org/), if you have it, is much faster.
3. Open the **Omp Web** folder and run **Omp Web.exe**. To start it from the Start menu, right-click it → **Pin to Start**.

It needs Windows 10 or 11.

## The First Launch

The app is not signed with a Windows code-signing certificate, so Microsoft Defender SmartScreen may stop the first launch with "Windows protected your PC". Click **More info**, then **Run anyway**. This happens once.

## Shell Commands

The terminal opens the shell Omp Web is configured with (`SHELL`, or PowerShell on Windows). Install [Git for Windows](https://git-scm.com/download/win) if its Git Bash should be that shell.

## Using It

- Omp Web opens in your default browser.
- The app has no window. It lives in the notification area (the system tray) as the Omp Web icon: click it to open Omp Web, right-click it for Open Omp Web, Show Server Log, Port, Start at Login, the version, Check for Updates and Quit Omp Web. Windows may tuck it under the **^** arrow; drag it out to keep it in view.
- Run Omp Web.exe again while it runs and it opens the page.
- Quit stops the server. Ending Omp Web.exe any other way, Task Manager included, stops it too.
- If its port is already taken, most often by an Omp Web started with `npx` or `omp-web`, the app offers to open what runs there or to use another port.
- **Port: 30141…** in the tray icon's menu changes the port. Omp Web restarts at the new address; bookmarks, an installed web app (PWA) and what the browser keeps for Omp Web, such as the theme, stay with the old one.
- **Start at Login** in the tray icon's menu starts Omp Web each time you sign in to Windows, without opening the page: click the icon to open it. Task Manager lists it under Startup apps, where you can turn it off too. After a restart, Omp Web answers only once you have signed in.
- Menus follow the Windows display language: English, Simplified and Traditional Chinese, Korean and Russian.

Omp Web for Windows reads and writes the same omp agent directory (`%USERPROFILE%\.omp\agent` by default) as the `omp` CLI and the npm version of Omp Web: sessions, settings, models and plugins are shared. The app's own Node.js comes last in the `PATH` its commands see: a Node.js you installed stays the one your projects use.

## Access from Other Devices

To use Omp Web from a phone or tablet on the same Wi-Fi, choose **Allow Access from Other Devices** in the tray icon's menu and set a password of at least 8 characters. Omp Web restarts listening on the network; the menu then copies its address (`http://<this PC's address>:<port>`) and changes the password. Every browser signs in once with it, this PC's included. Choose the item again to turn it off. The first time, Windows Defender Firewall asks whether node.exe may accept connections: allow it on private networks.

Anyone on that network who has the password can run commands on this PC, and the connection is not encrypted: turn it on only on a network you trust, and use a trusted VPN to reach Omp Web from elsewhere. A sleeping PC does not answer. The password is kept encrypted for your Windows account in `%LOCALAPPDATA%\Omp Web\remote-access-password`.

## Updates

When a new version is released, a red dot appears on the tray icon, and **Check for Updates…** in its menu becomes **Download Omp Web <version>…**. The dot goes once you open the menu; the item stays until you update. Downloading opens the new zip in your browser. Then quit Omp Web and extract the zip over your Omp Web folder: Windows keeps a running app's files locked, so the app does not replace itself.

Omp Web looks for a new version when it starts and once a day; **Check for Updates…** looks right away. The version above it opens the [releases page](https://github.com/binbinao/omp-web/releases), with what changed in each version.

## Files

| Path | What |
| --- | --- |
| The `Omp Web` folder you extracted | The app, with its Node.js and Omp Web |
| `%LOCALAPPDATA%\Omp Web\remote-access-password` | The password for other devices, encrypted, when you set one |
| `HKEY_CURRENT_USER\Software\Omp Web` | The app's switches |
| `%LOCALAPPDATA%\Omp Web\Logs\server.log` | The last run's server log (tray icon → Show Server Log) |
| `%USERPROFILE%\.omp\agent\` | omp's data, shared with the CLI |

To uninstall, turn off **Start at Login** if you use it, then quit Omp Web and delete the `Omp Web` folder (Shift+Delete skips the Recycle Bin and is much faster for its thousands of files), `%LOCALAPPDATA%\Omp Web` and the registry key `HKEY_CURRENT_USER\Software\Omp Web`. Leave `%USERPROFILE%\.omp\agent` unless you want to remove omp's data too.

## Building It

`packaging/windows/build-app.sh` builds the zip locally (the launcher needs the .NET SDK). No release workflow builds it in this repository; see the script's header for its options.
