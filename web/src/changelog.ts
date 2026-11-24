// Player-facing changelog for PZ Survivor Studio, shown in the Help popout. Newest entry first.
// To add a release: prepend an entry. Keep it short and user-facing (no internal/dev detail).
export type ChangelogEntry = { date?: string; title: string; items: string[] };

export const CHANGELOG: ChangelogEntry[] = [
  {
    date: '2026-11-01',
    title: 'Freeze single parts',
    items: [
      'Freeze now works per body part. Select a node, open Freeze in the Pose panel and press Freeze from frame N: from there on that part holds still while the rest of the animation keeps playing. A hand, foot, elbow or knee node freezes its whole limb.',
      'Include child bones also freezes what hangs off the part, like the fingers of a hand or the arms and head off the chest.',
      'Each frozen part gets its own lane in the dopesheet. Drag its left edge to change the frame it freezes from, or right-click it to unfreeze.',
      'In the dopesheet header, freeze all holds the whole body as before, and freeze selected freezes the selected nodes at the playhead.',
      'Your keys still move a frozen part, and keys you already made keep looking exactly as you posed them. Saves, projects and exports keep the freezes.',
    ],
  },
  {
    date: '2026-10-20',
    title: 'Animate the camera',
    items: [
      'The camera now has keyframes. Frame a shot, press Key camera in the Camera panel (or the camera button in the timeline), move the playhead, frame the next shot and key again. Playback, GIF and video exports fly between the keys.',
      'A key holds where the camera looks, its distance, angle, tilt and focal length, so you can push in, orbit, crane up or zoom the lens. Depth of field is not keyed.',
      'Camera keys sit on their own Camera lane at the top of the timeline: drag them, delete them, set their easing, and shape every curve in the Graph editor like any other key.',
      'While paused you can move the camera freely. The Camera panel shows when the view differs from the keys, and it snaps back to the keys once the playhead moves unless you key it.',
      'Camera keys past the end of the animation make the scene longer, so the whole move plays and exports. Scenes and projects keep them.',
    ],
  },
  {
    date: '2026-10-18',
    title: 'Pose fbx and glb animations',
    items: [
      'Mod animations in .fbx and .glb now open in Pose mode. The Studio turns each one into a game .x on the fly and plays that, so it looks exactly as it did before, and every pose tool works on it the same as on vanilla clips.',
      'Exporting an edited fbx or glb clip gives you a ready .x for your mod, named after the clip.',
      'Mod glb animations now play the way the game plays them. Before, many of them had frozen hips and odd poses.',
      'Freeze: in the dopesheet, freeze the clip at the playhead and from there on it holds that pose, so only your own keyframes move the body. Keys you already made keep looking exactly as you posed them.',
      'New nodes: root motion (Translation_Data, how far and how fast the game moves the character) and body root (Bip01, the whole-body lean and hip height).',
      'Pasting keyframes from another clip now reproduces the pose exactly, body lean and hip height included.',
      'fbx and glb animations made at 24 fps now edit on the same 30 fps frame grid as vanilla, so keys land on the timeline frames.',
      'Save as (Ctrl+Shift+S, or the button next to Save in the Pose panel): copy the animation you are editing under a new name and keep working on the copy. It shows under Saved animations and exports as its own .x.',
      'Sequence: the new button next to the scene timeline lines up several animations (saved ones included, with your edits) and plays them back to back, each fading in from the last one\'s final pose like the game does. Set how many times each plays and how long each fade takes, then scrub, loop or export it like any clip.',
    ],
  },
  {
    date: '2026-10-01',
    title: 'Animals',
    items: [
      'Add animals to a scene from the Model panel: + add survivor or animal, then Animal. Every animal the game and your mods define is there, from chicks to bulls, with skeletons behind a checkbox.',
      'An animal plays its own animations: with it active, the Animate tab lists its clips, and the Character tab picks its coat and size. Animals are not posed, dressed or given held items.',
      'Animals take part in the scene like survivors do: position keys, auto-face, stick to floor and follow all work, both ways. A pig can trail a cow, a chicken can follow a survivor, and a survivor can follow a bone on an animal, such as its back to ride it. Props stick to animals too.',
      'Auto-face now turns survivors and animals toward the way they travel. Before, everyone walked backwards along their path.',
      'Scenes and projects keep their animals, with coat, clip, size and follows.',
    ],
  },
  {
    date: '2026-09-28',
    title: 'Body types, the same as ProjectLifeZoid',
    items: [
      'A Body type section on the Character tab: the ProjectLifeZoid body editor with the same 24 sliders, the same natural limits and the same ten presets, from Slim and Athletic to Large, with a height readout in feet and centimeters. Double-click or right-click a slider to reset it.',
      'Bodies change only how the survivor is drawn. Animations, poses and exported clips are untouched, clothing and hair follow the body, hats stay on the head, and the feet stay planted.',
      'Bring a ProjectLifeZoid character over with its body: the look code from the Survivor Studio Export mod carries the body type on ProjectLifeZoid servers, and importing a character from a server save picks up its body too.',
      'Copy code and Paste code move a body between survivors, and accept a body code straight from ProjectLifeZoid.',
      'Every survivor in a scene has its own body type, and saved characters and projects keep it.',
    ],
  },
  {
    date: '2026-09-25',
    title: 'Eased keyframes and a graph editor',
    items: [
      'New keyframes ease in and out by default, the way Blender does it: Bezier interpolation with auto-clamped handles, so motion slows into each key instead of snapping between them, and never overshoots a pose you set. This covers pose keys and survivor position keys, and the easing is baked into exported .x files.',
      'A graph editor: switch the timeline from Dope Sheet to Graph (or press Ctrl+Tab over it in the desktop app) to see every keyed bone and survivor as curves. Drag keys and handles, box-select, and press G to grab (X or Y locks time or value). Wheel zooms, middle-drag pans, Home frames everything and Normalize puts rotations and positions on one scale.',
      'Pick how keys move on: T for interpolation (Constant, Linear, Bezier, plus the Sine to Elastic easing presets), Ctrl+E for ease in / out, V for handle type (Auto Clamped, Automatic, Vector, Aligned, Free). The dope sheet has Constant / Linear / Bezier buttons for the selected keys too.',
      'Animations you made before this update keep their straight-line motion. Select their keys and choose Bezier to ease them.',
    ],
  },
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
      'Advanced export options: pick the resolution for PNG, GIF and MP4; choose the MP4 codec (H.264, VP9, and more where your browser supports it) and quality; set the color count and frame rate for GIFs.',
      'Show or hide your survivor\'s skirt or dress, and place props through it.',
      'Posing polish: held props stay glued to the hand as you edit, elbow and knee bends stay steady when you move a hand or foot, clicking a node grabs exactly where you see it, and an edited animation exports exactly as it looks in the editor.',
      'Developer mode (Settings): reveals extra tools, starting with an "Export character data" button that saves a readable JSON of everything worn and where each mesh, texture and item comes from.',
    ],
  },
  {
    date: '2026-07-24',
    title: 'Zombie skins, body-mod support and a new color picker',
    items: [
      'Give your survivor a zombie skin straight from the Character panel, for male or female bodies.',
      'Better support for body mods: pick which body and which skin textures to use (the game’s or the mod’s), and filter clothing down to what’s made for that body. If a body’s custom layout means painted-on clothing won’t line up, you’re warned and can hide it.',
      'Recolor tintable clothing more easily: the color swatch now shows on every tintable item while you browse, and a color you pick before wearing is applied the moment you equip it.',
      'A new color picker with a color square, a hue slider and the hex code shown by default (one tap switches to RGB), plus a “match hair” option for your beard color.',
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
