# <img src="assets/logo.png" height="24px"> Adventurer
A Vencord plugin to automate Discord Quests.

Have questions or want to share experiences? [Join our Discord!](https://discord.gg/2XhF3r4Avg)

> [!CAUTION]
> This plugin is use at your own risk. While this plugin goes through great lengths to ensure minimal detection is possible, Discord updates and gaps can still cause risk.

## Features
- Freely tab out of and autoplay all available video quests
- Window focus spoof so Discord's tab-out detection never sees quest tab-outs
- Idle timer reset whenever a quest video or game starts, so long sessions stay online
- Watch mobile video quests on desktop
- Spoof game exes for play quests
- One click experience quests with ESP, minimap, and adaptive learning capabilities
- Adjust experience quests volume
- Notifications when new quests are available
- Randomized open and close times
- Companion app for spoofing game exes and tracking quests
- Auto updater

## Functionality

### Video Quests
- **Focus Spoof** makes Discord believe the window is always focused and visible, so focus-gated quest heartbeats and foreground telemetry stay consistent with watch time while you are tabbed out. Active only while a quest video is playing.
- **Precise** targets the video player HTML element (default)
- **Quest** ID Match finds the quest ID in the video player HTML element and searches it in users active quests
- **Duration** Match searches for videos that match the duration of users active quests
- **Permissive** prevents pausing on any videos longer than 10 seconds

### Game Quests
- **Internal** actively registers a `RUNNING_GAME_SET_DEBUG_GAME` activity (riskier)
  - **Quest Start Delay Min** sets the minimum delay for starting and ending the activity
  - **Quest Start Delay Max** sets the maximum delay for starting and ending the activity
- **Server** utilizes the optional companion app to spawn a stub game process that matches Discord's exe (safer)

### Experiences Quests
- **Primary Color** sets the color for orb related quest items
- **Secondary Color** sets the color for any interactable items
- **Highlight Color** sets the color when highlighting an item
- **Minimap** shows all the camera points available and lets you jump between them
- **Volume** sets the volume of experiences

### Notifications
- **Server Port** sets the port for the companion app
- **Notify New Quests** toggles whether to notify when new quests are available
  - **Notify Orbs Only** only notifies when the quest rewards orbs
  - **Notify Min Orbs** the minimum number of orbs a quest will award to notify
  - **Notify Video Quests** toggles whether to notify when a video quest is available

## Usage
### Releases (recommended)
1. [Download](https://github.com/RenVencord/Adventurer/releases) the latest release
2. Specify a Vencord directory and click `1-Click Full Setup` if Vencord is not already built or `Sync & Build Vencord` if it is.
3. Reload Discord and enable the plugin

### From Source
1. [Build Vencord](https://docs.vencord.dev/installing/)
2. Clone this repository
    ```bash
    git clone https://github.com/RenVencord/Adventurer.git
    ```
3. Copy the `adventurer` folder into `Vencord/src/userplugins`
4. Build Vencord
   ```bash
   pnpm build
   ```
5. Reload Discord
6. **Optional (highly recommended):** For the companion app, download [Python >=3.7](https://www.python.org/downloads/)
7. Install requirements
   ```bash
   pip install -r requirements.txt
   ```
8. For game quests, the companion app compiles a small stub program on its first start. That needs a C compiler: the system's `cc` on Linux, or [Zig](https://ziglang.org/download/) on any platform (`pip install ziglang`)
9. Start the companion app
   ```bash
   python server.py
   ```

## Planned Features
- Better log output management
- Quest claim fanfare
- Better quest page direct
- Custom quest home page
- See quest expiration date
