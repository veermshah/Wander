# Wander

**Walk through a home or an indoor route once. After that, your phone talks you through it.**

GPS stops at the door. For someone who is blind or has low vision, getting around a new house, or from a lobby to a particular room, usually means learning the way with a sighted person, then remembering every turn. Wander does the remembering.

Live at [wander.veermshah.com](https://wander.veermshah.com). A practice house and a practice hallway run in the browser, with no camera and nothing to set up.

There are two ways to use it. The **web app** works on any recent phone and needs no account. The **iPhone app** scans a home in 3D with the depth sensor in Pro iPhones, is far more accurate, and lets you sign in on a laptop and walk around the house you scanned.

![A white stippled figure with a cane walks an amber point-cloud hallway, following five parallel lines on the floor.](public/still.jpg)

> Wander is a memory aid for places someone has already walked through. It doesn't replace a cane, a guide dog or mobility training, and it can miss things. **It can miss a drop.** The web app can't see one at all. The iPhone app looks for them, but sees stairs going down from only about five feet away. It has been tested in simulation, not yet with blind travelers in real buildings.

## What it does

- **Map a home.** Walk through every room and name each one. Wander notices when you go up or down stairs, and joins the rooms into one map, floor by floor. After that, start anywhere, pick a room, and it works out where you are, which way you're facing and how to get there.
- **Record a route.** For one walk in a bigger building. Someone who knows the way walks it with you, holding the phone at chest height. Name spots as you pass them: elevator, water fountain, restroom.
- **Walk it on your own.** Wander recognizes where you are and tells you what's next: steps to the turn, when to turn, stairs before you reach them and how many, landmarks as you pass them, and when you've arrived. If it loses its place it tells you to stop instead of guessing.
- **Hear what's in the way.** It warns about anything close in your path, at foot height or head height, says which side is clear, and names what it sees: 145 kinds of things in a home, from chairs and doors to suitcases and pet bowls.
- **Ask.** "Where am I?", "What's ahead?" and "Repeat" are large buttons, and you can say them out loud in browsers that support speech recognition.
- **Share it.** A home or a route is one small file. Send it to someone else who needs it.
- **Look ahead.** Obstacle warnings on their own, with no map.
- **Walk around it on a laptop.** Sign in, open a home you scanned with the iPhone app, and move through it with W, A, S, D and the mouse, like a game. Rooms and furniture are labeled, and clicking a room walks you there.

It's built for people like someone staying in a relative's house or moving into a new apartment, a student learning a new building before the semester starts, a patient with a recurring appointment, or an orientation and mobility instructor who wants a client to be able to practice between sessions.

## What is kept, and where

**Web app.** No account, and nothing is uploaded. The camera picture is processed on the phone and never leaves it. A saved home or route holds place fingerprints and a sparse point cloud, not photos or video. After the first load, about 80 MB, it works without a signal. If you use your voice to ask something, some browsers send that audio to their own speech service; the buttons do the same things without it.

**iPhone app.** Being guided and "what's ahead" run on the phone. Scanning is different, because a walkthrough has to be built from pictures:

- A scan is hundreds of photos and depth pictures of the inside of a home. They are uploaded to private storage only when you tap Send, and only your account can open them.
- A Mac you connected downloads them, builds the walkthrough and deletes its copy. The uploaded photos are deleted as soon as the result is saved.
- What stays is the 3D model of the home, its floor plan, the names of rooms and things, and the map used for positioning. Anyone with your password could look around your home, so choose a good one. Deleting a home deletes all of it.

## How the web app works

```
camera ──► depth + place features ──► floor as ruler ──► distance, obstacles, open side
                    │
steps, heading ─────┴──► particle filter on the map or route ──► guide ──► voice
```

1. **Depth and place from one model.** [Depth Anything V2](https://github.com/DepthAnything/Depth-Anything-V2) (small, metric indoor) runs in the browser on WebGPU, or WebAssembly where that's missing. Its depth map shows what's in the way. Its internal features, pooled, become a fingerprint of the place.
2. **The floor is the ruler.** Depth from a single camera is good at shape and poor at scale. Wander knows roughly how high you hold the phone and which way is down, so the floor in each picture corrects the scale.
3. **Recording** stores a fingerprint, heading and distance about every half meter, plus a thin point cloud for the map.
4. **Mapping a home** adds up steps and turns, then corrects them. Phone sensors drift, so the main compass is the walls: most rooms meet at right angles, and each look at a wall says how far the heading has slipped. The phone's own compass is a weak extra vote, because steel and wiring bend it indoors.
5. **Joining places** happens when you finish. If you came back to somewhere you had been, the map is pulled straight so that both visits land on the same spot. Looking alike is not enough: two similar bedrooms or hallways are merged only when the floor, position, heading and walls agree too, or when you said "I'm back in the kitchen".
6. **Following** compares what the camera sees with the map or recording. 700 guesses about where you are move with your steps and are weighted by how well each place matches. That copes with a different walking pace, different lighting and hallways that look alike.
7. **Stairs come from the map.** While someone maps a home, a long stretch with no level floor in view means stairs; a ramp in view means they lead up. That needs the phone at chest height, held steady. It can't warn about stairs that aren't on the map: a single camera caught 1 to 11% of steps down in tests. So the warning comes early, from the map, and asks for a cane or foot to find the edge. No turns are called while someone is on the stairs.
8. **One voice.** Every line has a rank. Warnings interrupt. A turn that comes due during a warning is held and spoken next, unless it's no longer true by then.

The point cloud on screen is the live depth the guide is using, not a decoration.

### Accuracy of the web app

All of this is measured in simulated buildings, with sensor noise, different lighting and obstacles added. Real ones will be harder.

| | |
| --- | --- |
| Route: position along it | 0.06 to 0.09 m median |
| Two-floor house: rooms and walls on the finished map, against the true plan | 0.4 to 0.7 m median, about 1 m at worst |
| Two-floor house: heading on the finished map | 1° median, under 3° for 95% of views |
| Finding yourself in that map from any room | 0.1 to 0.2 m median, 1° heading, within about half a second |
| Where a staircase starts and ends | within about 0.6 m, or one step |

Turning the compass off made no measurable difference to the house map. Glass walls, open-plan rooms, spiral stairs, crowds, darkness and refurbished corridors are known weak spots, and it still gives some false "in the way" warnings at corners and doorways.

## How the iPhone app works

```
iPhone                    storage                 your Mac                      laptop, iPhone
photos + depth + path ──► private, yours ──► straighten the path ──► walkthrough, floor plan,
                                             build the 3D model       things, positioning map
```

1. **Scanning.** ARKit tracks the phone and the depth sensor measures the room. The app keeps only pictures that show something new, and shows in dots what has been covered. It counts floors by itself, from the phone's path, the depth pictures and the barometer.
2. **Building.** The [builder](builder) runs on a Mac. It corrects drift by matching distinctive spots ([XFeat](https://github.com/verlab/accelerated_features)) between visits to the same place, finds floors, stairs and rooms from the depth pictures, names furniture with [OWLv2](https://huggingface.co/google/owlv2-large-patch14-ensemble), and trains a [Gaussian splat](https://github.com/ArthurBrussee/brush): about a million soft colored specks that together look like the photos from any angle.
3. **Visual positioning.** The phone finds the same distinctive spots in what the camera sees now and looks them up in the map. Two or more pictures have to agree before it believes an answer. ARKit carries the position between answers.
4. **Guiding.** The way is worked out on the floor someone can really stand on. Obstacles, stairs and drops come from the depth sensor. Things are named by [D-FINE](https://github.com/Peterande/D-FINE), running on the phone.

The file formats are described in [docs/scan-format.md](docs/scan-format.md).

### Accuracy of the iPhone app

Measured by replaying simulated walks through the practice house. **No real home has been measured yet**, and real ones will be harder: blank walls, mirrors, dim rooms and furniture that has moved since the scan.

| | |
| --- | --- |
| Position on the map while walking | 3 to 4 cm middle, 6 to 9 cm at worst |
| Direction faced | 0.2° middle |
| Time until it knows where it is | under 2 seconds |
| Stairs climbed, up or down | 5 of 5 noticed, all with the right number of steps |
| Building a two-floor home | about 12 minutes on an M5 Pro |

## Run the web app

Needs Node 22 or newer.

```bash
npm install
npm run dev      # http://localhost:4310
npm test         # unit tests
npm run lint
npm run build
```

Phones only allow camera and motion access over HTTPS, so test on a real phone with a deployed or tunneled URL. Practice mode works anywhere.

To try accounts and scans without the real service, copy `.env.example` to `.env.development.local` and run `npm run backend` beside `npm run dev`. It keeps everything on your computer.

## The iPhone app

It needs an iPhone Pro (12 or newer, for the depth sensor) with iOS 26, and a Mac with Xcode.

1. Open `ios/Wander.xcodeproj`, choose your own team under Signing, and run it on your phone. After changing `ios/project.yml`, run `xcodegen generate` in `ios`.
2. Sign in, tap **Scan a home**, and walk slowly through every room. Aim the phone at floors, corners and doorways, and end where you began. Then send it.
3. Connect a Mac to build it, as below. When it is ready it shows up in the app, and on the website under **Scanned homes**.

### The Mac that builds the walkthroughs

It needs Apple silicon and [uv](https://docs.astral.sh/uv/). Three downloads go into `builder`, which are not in this repository because of their size:

| Put it here | From |
| --- | --- |
| `.tools/brush/brush_app` | [Brush 0.3.0](https://github.com/ArthurBrussee/brush/releases/tag/v0.3.0), `brush-app-aarch64-apple-darwin.tar.xz` |
| `.models/xfeat/xfeat.pt` | `weights/xfeat.pt` in [verlab/accelerated_features](https://github.com/verlab/accelerated_features) |
| `.models/owlv2-l/` | [google/owlv2-large-patch14-ensemble](https://huggingface.co/google/owlv2-large-patch14-ensemble): the JSON files, `merges.txt` and `model.safetensors` |

```bash
cd builder
uv sync
uv run python -m wander_builder connect   # shows a code to type at wander.veermshah.com/app/account
uv run python -m wander_builder start     # builds new scans by itself from now on
uv run python -m wander_builder status
uv run python -m wander_builder stop
```

`uv run pytest` runs the builder's tests, and `swift test` in `ios/WanderKit` the app's.

| Folder | What's there |
| --- | --- |
| `src/engine` | Vision worker, floor scaling, wall headings, house mapping and merging, finding your place, planning, guide, voice, storage |
| `src/scene` | Everything drawn in dots: walker, hallway, live view, route and home maps |
| `src/world` | The practice building and house, rendered as if through a phone camera |
| `src/walk`, `src/scene/explore.ts` | Walking around a scanned home |
| `src/account`, `src/server`, `server` | Signing in, and the service that keeps scans |
| `ios` | The iPhone app. `WanderKit` holds its positioning, stairs, guiding and network code |
| `builder` | Turns a scan into a walkthrough, on a Mac |
| `src/app` | Landing page and the app: your places, map, record, walk, look, explore, account |
| `public/models` | Vision models, converted to half precision and 8-bit |

## Where it came from

Wander began at Hack the North 2026, built by four people in one weekend: [Caleb Bae](https://github.com/balebbae), [Alan Roybal](https://github.com/AlanRoybal), [Veer Shah](https://github.com/veermshah) and [Ayro Escobar](https://github.com/AyroEscobar). That version used an iPhone app, a building scan and Niantic's positioning service. Its full history is in this repository, and the original is at [veermshah/hackthenorth](https://github.com/veermshah/hackthenorth).

This version is a rewrite. Niantic's SDK is replaced by the positioning described above, which runs on the phone and is built from open-source parts. The phone-to-phone haptics are gone.

## Credits

- [Depth Anything V2](https://github.com/DepthAnything/Depth-Anything-V2) Small, Apache-2.0: depth and place features
- [D-FINE](https://github.com/Peterande/D-FINE) Medium and Small, Apache-2.0: naming objects. The medium one was trained on [Objects365](https://www.objects365.org/), whose own terms may limit commercial use
- [XFeat](https://github.com/verlab/accelerated_features), Apache-2.0: distinctive spots, for positioning
- [OWLv2](https://huggingface.co/google/owlv2-large-patch14-ensemble), Apache-2.0: naming furniture in a scan
- [Brush](https://github.com/ArthurBrussee/brush), Apache-2.0: training Gaussian splats
- [Spark](https://github.com/sparkjsdev/spark), MIT: drawing them in the browser
- [ONNX Runtime Web](https://github.com/microsoft/onnxruntime), MIT: running networks in the browser
- [three.js](https://github.com/mrdoob/three.js), MIT: drawing
- [Cesium Man](https://github.com/KhronosGroup/glTF-Sample-Assets/tree/main/Models/CesiumMan) by Cesium, CC BY 4.0: the walking figure, resampled as dots
- [Atkinson Hyperlegible Next](https://www.brailleinstitute.org/freefont/) by the Braille Institute, SIL OFL: the typeface

Licensed under [Apache-2.0](LICENSE).
