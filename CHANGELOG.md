# Changelog

## [0.3.0]

- "Hold quest item" objectives show the item's icon in the Tracker, with the count in the corner.
- Hover over the icon to see the item's picture, name and description, and who in the group has it.
- New objective type "Use quest item": the player clicks the icon in the Tracker to use the item. Only whoever holds the item can click. Each use adds 1.
- A consumable item loses 1 from the sheet on each use. Uses need the GM to be connected.
- Achievements now have "Applies to": the player (default) or the character.
- Automatic achievements can wait for several quests. They unlock when all of them are complete.
- Automatic achievements go to who took part in every quest. A player who used different characters still counts.
- Manual unlock asks who receives it: the online players or characters are listed, others are found by typing their name, and "All online" picks everyone connected.
- Each unlock keeps who received it. Achievements saved before this version still show for everyone.
- Character sheets get an "Achievements" tab, with the character's achievements and the player's. Needs LoomVTT with sheet tabs.
- Quest givers show a "!" or "?" marker over the NPC. Needs LoomVTT with markers; without them the addon works, just without the markers.
- Clicking a quest giver opens the quest window, with Accept, Decline or Turn in.
- Who accepted a quest is recorded per character. Achievements go to the contributors first, then to who accepted, then to the GM's participants.
- The GM can send a quest to characters or assign it, through a name search picker.
- The Tracker lists the quests available in the current scene.
- Quests can be reordered by dragging their cards in the GM panel.
- Quest items handed to the whole group at the start are removed from everyone when the quest completes.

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
