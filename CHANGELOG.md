# Changelog

## [0.2.3]

- The quest tracker only shows accepted quests. Available quests no longer appear there.

## [0.2.2]

- Quests and achievements are saved in the module settings again, instead of a table created by server code. The addon no longer has server code.

## [0.2.1]

- Fixed "Failed to save state": the GM Panel could not save quests or achievements, and the quest list could load empty.

## [0.2.0]

- Quest Item: a new item type for any system (needs LoomVTT 3.2.5 or later), with its own sheet: quantity, description, "removed from the sheet when the quest is completed" and the quests that use it.
- New objective type "Hold quest item": it completes on its own when the quest participants hold the target amount in their sheets, and goes back if the item leaves the sheet.
- Interface in English and Brazilian Portuguese, following the language set in Loom. Addon settings are translated too.
- Scene quests: a search box to add quests to a scene; only the linked quests are listed.
- Vampire: the Masquerade 5e quest rolls now include Blood Surge and item bonuses from the character sheet.
- Achievements linked to a quest or objective fire on their own when it is completed, and are locked again if the progress goes back.
- Quest Log and GM Panel windows: a single close button, set on the corner of the frame.
