# Changelog

## [Unreleased]

## [0.4.0]

- Arcs: the GM groups quests into arcs in the Quests tab of the panel. Each arc shows as a group with its name, mode and quests. Drag a quest card to reorder it, move it to another arc, or drop it on "No arc" to take it out.
- An arc's mode says how the next quest arrives when one is completed: automatic (already active for whoever accepted the previous one), offer (the Accept / Decline window), through the NPC (a "!" marker), or "group only" (no sequence, just a folder).
- Quest folders are now arcs: quests that had a folder go into a "group only" arc with the folder's name. Achievement folders do not change.
- A quest can lead to another one when it fails ("Next quest on failure").
- Prerequisites: a quest with prerequisites only appears to players once all of them are completed. The GM sees it with a lock and "Requires: ...".
- Turn-in NPC: a quest can be handed in to an NPC other than its giver. The yellow "?" goes to that NPC.
- Completion text: shown in the Quest Log after the description, and in the delivery window.
- Roll objectives have "On failure": try again (default), move on (the objective counts as resolved, shown struck through with ✗ Failed), or fail the quest and follow the failure branch.
- "Fail quest" button in the Quest Log for the GM.
- Quest Log: arcs show as a tree with their quests below, with completed, failed, current and upcoming steps ("???" for players).
- A "New step" banner appears when the next quest of an arc opens for the people who can see it.
- The quest editor is split into tabs: General, Objectives, Sequence and Rewards. Save, Send, Assign and Delete stay fixed at the bottom.
- Factions: the GM creates factions in the new "Factions" tab of the panel. Each faction has a name, an icon (Font Awesome or an image), a colour and its own scale, for example 0 to 5.
- Faction points per level: quests can give points, and the level goes up once enough points add up (for example every 10). Negative points take the level down.
- A faction can be linked to sheet items by dragging them onto it: a positive item (e.g. Status) and one negative item per level (flaws). The addon keeps the level and writes it to a copy of the item on each character's sheet, named after the faction (e.g. "Status (Camarilla)").
- Each level can have a name (e.g. "Banished" at -1), shown as a badge.
- The GM can set a character's reputation by hand, finding the character by name, and can reset a faction's reputation for everyone.
- Quests can change reputation when completed ("Reputation on completion") and when failed ("Reputation on failure"). Only the characters rewarded get it.
- The Quest Log has a "Reputation" tab with each faction's level for your characters. The GM finds the character by typing the name. The character sheet's quest items tab shows the reputation too.
- Reputation changes show a banner such as "+1 Camarilla", and the reward line of a quest shows the change.
- Reward choice: a quest can offer several items, and each rewarded character picks one. The pick shows in the Quest Log and in the delivery window; the GM delivers it, and it waits until the GM is back online.
- Bonus objectives: an objective marked "Bonus" is not needed to complete the quest or to hand it in. It shows a "Bonus" badge, and its achievement still works.
- A quest item can start a quest: the GM picks the quest in the item sheet, and a player who can take that quest sees a band "This item starts a quest" with a "Read" button.
- Players can abandon a quest with one of their characters (with confirmation). The GM does it for any character. If nobody else took the quest, it goes back to Available and its starting items leave the sheet.
- Deadline: a quest can have a free-text deadline (e.g. "until midnight"), shown with an hourglass in the Quest Log, the Tracker and the delivery window. Failing it on time is still the GM's "Fail quest" button.
- Fixed: the quest list in the GM panel could disappear when arcs were shown above it.
- Quests and achievements saved before this version keep working without changes.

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
