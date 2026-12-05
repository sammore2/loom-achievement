# Loom Achievements & Quests

[![Engine: LoomVTT](https://img.shields.io/badge/LoomVTT-addon-blue.svg)](https://loomvtt.com)
[![Loom](https://img.shields.io/badge/Loom-%E2%89%A53.2.5-8e141e.svg)](addon.json)
[![Version](https://img.shields.io/badge/version-0.2.0-brightgreen.svg)](CHANGELOG.md)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)

**Loom Achievements & Quests** brings a quest log, live objectives and fully editable achievement banners to **LoomVTT**. It works with any game system.

![Quest Log and GM panel](assets/cover.webp)

---

## ✨ Features

- 📜 **Quest Log:** players see their active and completed quests, with objectives that tick off live.
- 🧭 **Quest Tracker:** a compact HUD panel with the active quests, which folds away in Theater Mode.
- 🛠️ **GM Panel:** create and edit quests, objectives, rewards and achievements in one window.
- 🎯 **Objective types:** manual counters, rolls, distinct characters, whole-group checks and **Hold quest item** (completes on its own when the participants carry the target amount).
- 🗝️ **Quest Item:** a new item type for any system, with its own sheet. It can be removed from the sheets when its quest is completed.
- 🏆 **Achievements:** banners in several styles (Epic Fantasy, Gothic, Sci-Fi and more), with custom image, text and sound. Achievements linked to a quest or objective fire on their own.
- 🗺️ **Scene quests:** link quests to a scene with a search box, so the right quests surface where the party is.
- 🩸 **System integrations:** Vampire: the Masquerade 5e rolls include Blood Surge and item bonuses.
- 🌍 **Languages:** English and Brazilian Portuguese, following the language set in Loom.

---

## 📦 Installation

### From the Loom Hub

Search for **Loom Achievements & Quests** in the addon browser of your LoomVTT and install it.

### Manual

1. Download `loom-achievement.zip` from the [latest release](https://github.com/sammore2/loom-achievement/releases/latest).
2. Extract it into `<LoomVTT_Data>/marketplace/addons/loom-achievement/`.
3. Restart LoomVTT and enable the addon in your world.

Requires **LoomVTT 3.2.5 or later**.

---

## 🚀 How to Use

1. As the GM, open the **GM Panel** from the HUD and create a quest with its objectives.
2. Activate the quest and choose the participants. It shows up in their **Quest Log** and **Tracker**.
3. Objectives complete as the players act (rolls, quest items) or when you tick them.
4. Create achievements and link them to a quest or objective, or fire them by hand.

### Quest items

Create an item of type **Quest Item** in the Items directory, then pick it in a **Hold quest item** objective. Give copies to the characters: the objective counts what the participants hold.

---

## ⚙️ Settings

| Setting | Scope | Description |
| :--- | :---: | :--- |
| `showTracker` | Client | Show the compact Quest Tracker on the HUD. |
| `playSound` | Client | Play the achievement's sound when it unlocks. |
| `theaterBehavior` | World | What the Tracker does in Theater Mode: fold, hide or keep. |

---

## 🤝 Contributing

Bug reports, translations and pull requests are welcome. See [CONTRIBUTING.md](CONTRIBUTING.md) and our [Code of Conduct](CODE_OF_CONDUCT.md).

## 📄 License

Code released under the [MIT License](LICENSE).
