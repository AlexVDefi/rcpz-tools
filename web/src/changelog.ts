// Player-facing changelog for PZ Survivor Studio, shown in the Help popout. Newest entry first.
// To add a release: prepend an entry. Keep it short and user-facing (no internal/dev detail).
export type ChangelogEntry = { date?: string; title: string; items: string[] };

export const CHANGELOG: ChangelogEntry[] = [
  {
    date: '2026-09-21',
    title: 'Several survivors in one scene, and a timeline to move them on',
    items: [
      'Put more than one survivor in the scene. The new Model panel (top right) holds the cast: add a blank one, add one from a saved preset, or duplicate whoever is active, with their clothing, held items and pose edits.',
      'Click a survivor in the view to select it and drag it around the floor. Click empty space to deselect. Whoever you clicked last stays the active one, so the Character, Clothing, Held and Animate tabs, the pose editor and any prop you stick on all keep working on that survivor until you pick another.',
      'Stick to floor: with it on, a survivor rests on whatever is directly under it, a crate, a floor tile or the ground, and keeps doing so while the scene plays.',
      'Follow another survivor: pick a target (and one of its bones if you want, for carrying or dragging shots), set the offset in the target\'s own facing so "behind" stays behind as it turns, and give it a few frames of lag to trail along. Chains work, and a loop is refused rather than hanging.',
      'A scene timeline under the view: keyframe where each survivor stands, scrub between the keys, and choose straight or smoothed segments. Turn on auto-face and a survivor turns to face the way it is walking, and the path preview draws its route on the floor.',
      'Each survivor has its own animation, with a start offset, a speed and a loop toggle, all playing off one scene playhead, so one can walk while another idles without the two being in lockstep.',
      'Pose edits belong to the survivor, not just to the clip: two survivors can play the same animation and be posed differently.',
      'PNG, GIF and MP4 exports now play the scene timeline, so movement, follow constraints and floor sticking all end up in the file.',
      'Your whole scene autosaves and comes back next time, and an older single-character autosave still opens (as a one-survivor scene). Saved character presets are unchanged.',
    ],
  },
  {
    date: '2026-09-20',
    title: 'Animation worklists, a bigger export window and a list view',
    items: [
      'Worklists: import a list of clips you mean to author (paste it, or open a markdown or text file) and the Animate tab gets a Worklist view holding just those, grouped the way your document groups them. Series like "Bob_IdleExt01 .. Bob_IdleExt05" expand on the way in.',
      'Track progress: every clip on the list carries a mark you click to cycle between to do, in progress and done, with a progress bar on the Animate tab and a per-group breakdown in the worklist window. It saves with the project, so a long job survives closing the tab.',
      'Bulk export: the export window is much bigger and now lists every animation you have edited, with tick boxes. Pick as many as you like and download them as one zip, or (in the desktop app) write them straight into a folder.',
      'Name your exports: rename each baked AnimationSet with a prefix or a suffix of your choosing, so forked clips never overwrite vanilla.',
      'Browse as a list: every asset grid can switch between thumbnails and a compact list, and animations can now be sorted by name (either direction) or by when you last edited them.',
    ],
  },
  {
    date: '2026-08-14',
    title: 'Resizable dopesheet, steadier camera and posing fixes',
    items: [
      'Resize the animation dopesheet: drag its top edge to set the height. When you have more bones than fit, the rows now scroll instead of growing the panel - drag the scrollbar, swipe on a touchscreen, or middle-drag to pan up and down (as well as left and right).',
      'The isometric facing compass stays reachable while the pose editor is open, instead of hiding behind the panel.',
      'Free orbit and the PZ iso camera are now independent: choosing a facing in the iso view no longer rotates your orbit view, and the orbit button always snaps the character front-on to the camera.',
      'Add a keyframe for just the bone you have selected (and the limb it drives), rather than for every edited bone at once.',
    ],
  },
  {
    date: '2026-08-13',
    title: 'Animation pose editor, advanced exports and more control',
    items: [
      'Pose your survivor by hand: grab any joint to move or rotate it, adjust finger and hand-held prop bones, and scrub a timeline to pose at any frame. Save your edits as reusable poses and reload them later.',
      'Keyboard control: Space plays/pauses, the arrow keys step a frame, and Shift+Arrow jumps to the clip start or end. A new Settings panel lets you rebind every shortcut, remap the camera buttons, and restyle the pose nodes.',
      'Advanced export options: pick the resolution for PNG, GIF and MP4; choose the MP4 codec (H.264, VP9, and more where your browser supports it) and quality; set the colour count and frame rate for GIFs.',
      'Show or hide your survivor\'s skirt or dress, and place props through it.',
      'Posing polish: held props stay glued to the hand as you edit, elbow and knee bends stay steady when you move a hand or foot, clicking a node grabs exactly where you see it, and an edited animation exports exactly as it looks in the editor.',
      'Developer mode (Settings): reveals extra tools, starting with an "Export character data" button that saves a readable JSON of everything worn and where each mesh, texture and item comes from.',
    ],
  },
  {
    date: '2026-07-24',
    title: 'Zombie skins, body-mod support and a new colour picker',
    items: [
      'Give your survivor a zombie skin straight from the Character panel, for male or female bodies.',
      'Better support for body mods: pick which body and which skin textures to use (the game’s or the mod’s), and filter clothing down to what’s made for that body. If a body’s custom layout means painted-on clothing won’t line up, you’re warned and can hide it.',
      'Recolour tintable clothing more easily: the colour swatch now shows on every tintable item while you browse, and a colour you pick before wearing is applied the moment you equip it.',
      'A new colour picker with a colour square, a hue slider and the hex code shown by default (one tap switches to RGB), plus a “match hair” option for your beard colour.',
      'Modded and vanilla hairstyles now appear together, with a tag on the modded ones.',
      'Fixes: unloaded local mods no longer come back on refresh, a modded item with no attach point no longer sticks to the head, and browsing hair and beards is smoother.',
    ],
  },
  {
    date: '2026-07-23',
    title: 'Body attachments, faithful layering & fixes',
    items: [
      'Attach weapons and gear to the body: sling a weapon on your back or belt, holster a pistol, clip a light onto webbing. Placement follows the game’s own rules and locations (a bat can’t go on a belt; a holster has to be worn before a gun goes in it).',
      'Clothing textures now stack in Project Zomboid’s real layer order (socks under longjohns under shoes, tank top under t-shirt under shirt…) no matter which order you put them on.',
      'Modular weapons that pack several parts into one model file now show the correct part.',
      'Saving or loading a character now keeps everything: worn clothing, held items, body attachments and the full scene setup.',
      'Animation loop fixes: turning loop off now plays a clip once and stops, with a new replay button to play it again.',
      'Polish for the equipment and attachment menus on mobile.',
    ],
  },
  {
    title: 'PZ Survivor Studio',
    items: [
      'Dress and pose Project Zomboid survivors: clothing, held items, hair, beards and skin tones.',
      'Play any in-game animation, scrub frame by frame, and set the camera, lighting, floor and background.',
      'Export your survivor as a PNG, a looping GIF or an MP4.',
      'Optional account to share your survivors, plus item names in many languages.',
      'Runs from the built-in asset library or from your own installed game files.',
    ],
  },
];
