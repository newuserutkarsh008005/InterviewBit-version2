# Menu bar organization

The menu bar's contents are built in `menus.ts` from the application registry (`os/desktop/apps.ts`). Nothing here is a second registry:
labels, icons and launch handlers all come from the registry entry. `APP_CATEGORIES` only says which heading an app id sits under.

## Before → after checklist

Every item that existed before the change, and where it is now. `n` is the number of apps in the registry (22).

### File
| Before | After |
|---|---|
| `Open <app>` × n (one flat list) | Same label, icon and handler, inside a category submenu (see below) |
| Close window (disabled with no window) | Unchanged, same place, same disabled rule |

### Window
| Before | After |
|---|---|
| Minimize (disabled with no window) | Window controls › Minimize |
| Maximize / Restore size (disabled with no window or on mobile) | Window controls › Maximize / Restore size |
| Snap to left half, right half, top left, top right, bottom left, bottom right (disabled with no window; absent on mobile) | Arrange windows › the same six items, same labels, same rules |
| Show desktop (disabled with no window) | Desktop › Show desktop |
| `<app>` × n, launching or focusing an app, check on the current app | Moved to File › category submenus, which still launch or focus every app. This menu now lists the windows that are actually open (new, see below) |
| (not present) | Window controls › Close window (same handler as File › Close window, which stays) |

Open windows (new section): one entry per open window. Selecting it focuses that window, restores it if minimized and switches to its workspace.

### View
All eight items kept, same labels, handlers and order, now under three headings: **Appearance** (glass or solid, theme, Wallpapers…, system diagnostics),
**Dock** (hide dock automatically, Dock settings), **Display** (12 or 24-hour clock, Toggle full screen).

### Workspace
Mission Control, New workspace, Switch to `<workspace>` × k, Move window to `<workspace>` × (k − 1): all kept, with headings added before the switch and move groups.

### Edit, Help, InterviewBit OS menu
Unchanged: Copy page link; Using the desktop; About, Replay startup, Sign in or out.

### Desktop right-click menu
Same items. The flat application list is replaced by the same category submenus (without the `Open ` prefix, with the check on the current app, as before).

### Narrow screens (the single "Menus" button)
Each menu becomes one submenu, so every item is still reachable and the list stays short.

## File menu categories

| Category | Apps (registry ids) |
|---|---|
| Workspace | dashboard, reports (Analytics), monitor (System Monitor) |
| Coding | questions, studio, terminal, visualizer |
| Learning | graph, constellation, notebook, snippets, adaptive, modes |
| Interviews & Career | interview, voice, company, contest |
| Intelligence & Performance | skills, twin, stress, focus, achievements |
| System | settings |

An app that is in the registry but in no category is appended under "More", so a new app can never disappear from the menu.
A test fails if that happens, so the category is chosen deliberately.

## Interaction

* Hover opens a submenu after a short delay and closes it after a short grace period, so the pointer can cross the gap.
* Click or tap opens it (tap again to close); ArrowRight, Enter or Space opens it and focuses its first item.
* ArrowLeft or Escape closes only the submenu and returns focus to its trigger; Escape on the main menu closes the whole menu.
* Choosing an item closes the whole menu and runs its handler.
* A submenu opens to the right, flips to the left if there is no room, and is clamped inside the viewport.
