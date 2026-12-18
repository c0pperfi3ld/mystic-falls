# MYSTIC FALLS 🌲🕹️

<p align="center">
  <b>A real-time, persistent 2.5D isometric virtual office & simulation world built with zero runtime dependencies.</b><br>
  <i>Voxel architecture, autonomous AI-style character routines, interactive media & task boards, and LAN-wide collaboration.</i>
</p>

<p align="center">
  <img src="https://img.shields.io/badge/Language-JavaScript%20ES6+-F7DF1E?style=for-the-badge&logo=javascript&logoColor=black" alt="JavaScript ES6+" />
  <img src="https://img.shields.io/badge/Engine-HTML5%20Canvas%202D-E34F26?style=for-the-badge&logo=html5&logoColor=white" alt="HTML5 Canvas" />
  <img src="https://img.shields.io/badge/Backend-Node.js%20(Zero%20Dependencies)-339933?style=for-the-badge&logo=node.js&logoColor=white" alt="Node.js Zero Dependencies" />
  <img src="https://img.shields.io/badge/Perspective-2.5D%20Isometric%20Voxel-8A2BE2?style=for-the-badge" alt="2.5D Isometric Voxel" />
  <img src="https://img.shields.io/badge/Network-LAN%20Multiplayer%20Sync-007ACC?style=for-the-badge" alt="LAN Multiplayer Sync" />
  <img src="https://img.shields.io/badge/License-MIT-blue?style=for-the-badge" alt="License MIT" />
</p>

<p align="center">
  <img src="assets/screenshots/overview.png" width="100%" alt="MYSTIC FALLS — Main Isometric World View" />
</p>

<p align="center">
  <a href="#overview">Overview</a> &bull;
  <a href="#interactive-zones">Interactive Zones</a> &bull;
  <a href="#npc-ensemble">NPC Cast</a> &bull;
  <a href="#real-time-collaboration">Real-Time Chat & @Mentions</a> &bull;
  <a href="#architecture">Architecture & Engine</a> &bull;
  <a href="#controls">Controls</a> &bull;
  <a href="#api-reference">API Reference</a> &bull;
  <a href="#quickstart">Quickstart</a> &bull;
  <a href="#license">License</a>
</p>

---

<a id="overview"></a>
## 🌍 Overview

**MYSTIC FALLS** is a full-featured, persistent 2.5D isometric simulation workspace and interactive virtual world. Inspired by the tactical block aesthetics of Minecraft, the management UI of Software Inc., and modern collaborative spaces, Mystic Falls provides teams and individuals with a cozy, gamified virtual office.

The world is set in a vast 52×52 isometric grid surrounded by an endless, flat natural-grass meadow under gently falling winter snow. Within this world, team members navigate custom robot avatars, work in specialized functional departments, manage real-world tasks, watch and rate cinema media, sync team calendars, and interact with an ensemble of autonomous NPCs modeled on iconic pop-culture characters.

### Core Highlights
- 🧱 **High-Density Voxel Architecture:** Pixel-precise sub-block isometric building blocks with brick textures, wooden furnishings, stone hearths, and warm ambient lighting.
- 🚀 **Zero External Dependencies:** Built with pure HTML5 Canvas and vanilla Node.js using only standard libraries (`http`, `fs`, `path`, `crypto`). No `npm install`, no heavy frameworks, no bloated bundles.
- ⚡ **Optimized Canvas 2D Pipeline:** Static world background baking, viewport screen-culling, integer-aligned blits, and discrete GPU acceleration delivering consistent 60 FPS performance.
- 📣 **Persistent Mention Chat:** Direct `@Username` mentions in chat project floating speech bubbles that stay over your avatar until the recipient acknowledges them.
- 🚨 **Emergency Protocol:** Central plaza chest broadcasts emergency directives, smoothly marshaling all NPCs into a synchronized assembly facing the alert.

---

<a id="interactive-zones"></a>
## 🏛️ Interactive Facilities & Department Zones

<p align="center">
  <img src="assets/screenshots/emergency.png" width="100%" alt="MYSTIC FALLS — Central Plaza Emergency Alert" />
</p>

Each room in Mystic Falls is designed with dedicated mechanics, visual props, real-time tracking plaques, and interactive routines accessible via the **INTERACT** button or by pressing <kbd>F</kbd>.

| Zone | Location | Key Capabilities & Features |
|---|---|---|
| **🎬 Cinema & Media Lounge** | West Wing (Left) | Giant wall-aligned cinema display running pixel-art trailers and movie titles. Features a community DVD collection with 5-star ratings, custom spotlight cones, sound systems, and dwell-time tracking. |
| **📋 Station Management & Todo** | South-West Wing | Interactive 3D Task List mounted directly on the wall. Supports inline task addition, live checkbox toggling, member assignment, and real-time state synchronization. |
| **📅 Operations & Team Calendar** | South-East Wing | Wall-mounted full monthly calendar table. Highlights the active day, tracks team events and sprint deadlines, and provides an event inspector modal. |
| **🍗 Viking Feast Hall** | South Wing | Nordic-inspired banqueting hall with long oak dining tables, stone hearth ovens, and food provisions (roast chicken, meats, vegetables). Sit and feast to recharge. |
| **📚 Study & Research Wing** | North Wing | Multi-story mahogany bookshelves, desk lamps, and research tables. Includes an integrated 25-minute Pomodoro focus timer and a markdown scratchpad for notes and research logs. |
| **🛏️ Living Quarters & Sleep Pods** | East Wing | Private assigned sleeping pods for registered members. Toggling sleep mode dims the avatar with relaxing `zZz` animations while maintaining room occupancy timers. |
| **🚨 Central Plaza & Emergency Chest** | Plaza Center `(27, 27)` | Ancient ironbound chest on an elevated stone dais. Opening the emergency console broadcasts a pixel-art banner across the sky, halts NPC idle chatter, and marshals characters into formation. |
| **🚧 Expansion Sites** | North-East / North-West | Active construction yards featuring animated yellow cranes, warning beacons, and retro hazard banners. |

---

<a id="npc-ensemble"></a>
## 🤖 Autonomous NPC Ensemble

Mystic Falls is inhabited by 8 autonomous non-player characters, each rendered with unique pixel palettes, bespoke clothing styles, distinctive accessories, and over 20+ signature dialogue lines. NPCs dynamically wander along designated stone walkways, engage in room routines, and react to world state.

```
                    ┌───────────────────────────────────────────┐
                    │            MYSTIC FALLS RESIDENTS         │
                    └───────────────────────────────────────────┘
     [Lucifer]          [Damon]           [Dr. House]         [Professor]
   Charcoal Suit     Leather Jacket       Blue Shirt           Red Suit
   Black Wings &       Pet Crow on        Diagnostic          Signature
    Cocktail Glass      Shoulder         Walking Cane          Glasses
         │                 │                  │                   │
         └─────────────────┴────────┬─────────┴───────────────────┘
                                    │
         ┌──────────────────────────┴─────────┬───────────────────┐
         │                                    │                   │
   [Doctor Doom]       [Jerry Seinfeld]     [Ryuk]             [Joey]
    Green Cloak &        Standup Jacket    Flying Demon     Leather Vest &
   Mystic Armaments      & Coffee Mug      Wings (Hover)     Slice of Pizza
```

### Character Profiles
1. **Lucifer Morningstar:** Dressed in a tailored charcoal three-piece suit with burgundy accents, feathered black wings, and a scotch glass in hand.
2. **Damon Salvatore:** Classic leather jacket, brooding demeanor, accompanied by a loyal crow perched on his shoulder.
3. **Dr. Gregory House:** Blue oxford shirt, rumpled blazer, and his trademark walking cane, delivering cynical medical observations.
4. **The Professor (Money Heist):** Crimson suit, tortoiseshell glasses, and meticulous strategic planning commentary.
5. **Doctor Doom:** Latverian armor under a deep green hooded cape, radiating emerald mystical casting energy.
6. **Jerry Seinfeld:** Casual 90s stage attire, observing the quirky absurdities of virtual office life.
7. **Ryuk (Death Note):** Menacing demon wings hovering and gliding gracefully above the stone pathways.
8. **Joey Tribbiani:** Warm-hearted greeting routines, leather jacket, and an ever-present slice of pizza.

---

<a id="real-time-collaboration"></a>
## 💬 Real-Time Chat & Direct `@Mentions`

Mystic Falls introduces a persistent, spatial notification system designed for distraction-free team communication:

```
[User A: @Miraj check logs] ──> Head bubble appears over User A ──> Stays floating indefinitely
                                                                           │
[User B (Miraj) logs in]    <── Server syncs unread mention <──────────────┘
          │
          ├──> Floating Inbox Card: "📣 User A MENTIONED YOU"
          └──> Clicks [✓ Mark as read] ──> Server clears flag ──> User A's bubble disappears!
```

- **In-World Chat Bubbles:** Typing in the bottom chat bar projects a speech bubble directly above your avatar.
- **Persistent Mentions:** Mentioning a team member with `@Username` keeps the bubble pinned over your head until that specific user logs in and marks it as read.
- **Mention Toast Inbox:** Recipients receive a high-visibility toast card on their HUD with the sender's name and message, accompanied by a single-click acknowledgement button.
- **Presence Tracking:** Real-time heartbeats update user coordinates, active rooms, accumulated time spent in each department, and active status (`active`, `asleep`, `offline`).

---

<a id="architecture"></a>
## 🏗️ Architecture & Engine Details

### 1. Dual-Canvas Offscreen Rendering Pipeline
To guarantee seamless 60 FPS performance without frame dips or battery drain, rendering is split into two decoupled layers:
- **Static World Canvas (Offscreen):** The entire 52×52 block world, room brick walls, floor tiles, furniture, carpets, and natural meadow grass are pre-rendered onto an offscreen canvas. This heavy draw loop executes only when the view settles or zoom changes.
- **Dynamic Viewport Canvas (Onscreen):** The active viewport draws the pre-baked static world with a single `drawImage()` blit, then renders dynamic entities on top: animated avatars, walking NPCs, snow particles, spotlights, floating HUD elements, and chat bubbles.

### 2. Isometric Math & Coordinate Transformations
Transforms between screen pixels $(x_s, y_s)$ and grid world coordinates $(gx, gy)$:

$$\begin{aligned}
x_s &= (gx - gy) \times \frac{\text{tileW}}{2} + \text{originX} \\
y_s &= (gx + gy) \times \frac{\text{tileH}}{2} + \text{originY} - (z \times \text{blockHeight})
\end{aligned}$$

- **Tile Dimensions:** 32×16 pixels at 100% zoom.
- **Sub-Pixel Rounding:** Canvas draw origins are rounded to nearest integers to prevent sub-pixel seams, texture shimmering, and edge bleeding.
- **Screen Culling:** Offscreen blocks and grass tiles outside the viewport boundary are culled prior to drawing.

### 3. Zero-Dependency Backend
The backend server (`server.js`) requires no third-party packages:
- **HTTP Engine:** Pure Node.js `http` module handling API routing and static asset delivery.
- **Security & Authentication:** Password hashing using Node's native `crypto.scryptSync` with unique 16-byte cryptographic salts. Sessions are tracked via HttpOnly, SameSite cookies.
- **Atomic Persistence:** State changes to users, tasks, calendar events, media, and mentions are serialized to `data/db.json` via a `.tmp` swap pattern to prevent corruption during sudden power losses.

---

<a id="controls"></a>
## 🎮 Controls & Navigation

| Input | Action |
|---|---|
| **Left Click (Ground)** | Walk to target tile via orthogonal pathfinding. |
| **Left Click + Drag** | Pan and slide the camera freely across the entire world. |
| **Mouse Wheel** | Smooth zoom in and zoom out. |
| <kbd>E</kbd> | Open room inspection modal (Study, Todo, Cinema, Calendar). |
| <kbd>F</kbd> | Toggle active room routine (Feasting, Studying, Watching TV, Resting). |
| <kbd>Space</kbd> | Stand down active emergency alert. |
| **HUD Speed Buttons** | Pause (⏸), Normal (▶), Fast-Forward (⏩) simulation speed. |
| **HUD Zoom Buttons** | Zoom Out (−), Reset (100%), Zoom In (+). |
| <kbd>Enter</kbd> (in Chat) | Broadcast message or send `@mention`. |

---

<a id="api-reference"></a>
## 📡 REST API Reference

All API requests and responses utilize standard JSON payloads.

### Authentication Endpoints
- **`POST /api/register`**  
  Register a new account.
  ```json
  // Request
  { "name": "Miraj", "password": "securepassword", "avatar": "crimson-bot" }
  // Response (200 OK, sets sid cookie)
  { "user": { "id": "...", "name": "Miraj", "avatar": "crimson-bot", "bed": 0 } }
  ```

- **`POST /api/login`**  
  Authenticate existing session.
  ```json
  { "name": "Miraj", "password": "securepassword" }
  ```

- **`POST /api/logout`**  
  Invalidate active session and clear cookies.

- **`GET /api/me`**  
  Retrieve currently authenticated user profile, room times, and active world state.

### World & Collaboration Endpoints
- **`POST /api/world`**  
  Update shared world state (todos, calendar events, media library, emergency status).

- **`POST /api/presence`**  
  Client heartbeat sent every 2 seconds. Reports position, current room, and active routine; returns list of active players and unread mentions.

- **`POST /api/message`**  
  Dispatch a chat message or `@mention`.
  ```json
  { "toName": "Miraj", "text": "@Miraj please check server deployment" }
  ```

- **`POST /api/message/read`**  
  Mark a received mention as read, dismissing the sender's head bubble.
  ```json
  { "id": "m17976363726853eb777" }
  ```

---

<a id="quickstart"></a>
## 🚀 Quickstart & Setup Guide

### 1. Installation
Clone the repository to your local machine:
```bash
git clone https://github.com/c0pperfi3ld/mystic-falls.git
cd mystic-falls
```

### 2. Launching the Server
Run using standard Node.js:
```bash
node server.js
```
*On Windows, you can also simply double-click `start-web.bat`.*

The console will indicate that Mystic Falls is live:
```text
MYSTIC FALLS server running at http://localhost:8787
```

### 3. Accessing the World
- **Local Access:** Open `http://localhost:8787` in any modern web browser (Edge, Chrome, Firefox, Safari).
- **LAN Access:** To invite team members on the same local Wi-Fi or office network, share your machine's local IP address (e.g., `http://192.168.0.200:8787`).

---

<a id="license"></a>
## 📄 License

This project is licensed under the **MIT License**. Feel free to use, modify, and distribute for personal or commercial projects.
