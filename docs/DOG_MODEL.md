# The ResQLink dog: 3D model brief

**Status:** no 3D model exists yet. The site shows the reference photograph of the real dog
(`frontend/src/assets/dog/reference-resting.jpg`) as a clearly labelled preview, in the home hero
("Photo preview · 3D dog coming") and inside the light/dark theme transition. Nothing claims the
photo is a 3D reconstruction, and no third-party dog model is used.

## How to plug the model in (no code changes)
1. Export the model as **glTF 2.0 binary (`.glb`)**, compressed with Draco or Meshopt, **under ~4 MB**.
2. Put it in `frontend/public/models/resq-dog.glb` and set `VITE_DOG_MODEL_URL=/models/resq-dog.glb`.
3. Reload. `DogHero` (home) and `DogThemeTransition` (theme switch) detect the file and use it on
   devices with WebGL and without reduced motion. Everything else keeps the photo.

All asset knowledge lives in `frontend/src/components/dog/dogAsset.ts` (clip names, bone names,
blink morph names, coat colours). Rendering is in `DogModel.tsx`.

## Model requirements
- Y-up, facing +Z (toward the camera), feet on y = 0, real-world proportions (it is auto-scaled).
- Realistic coat (fur cards or a groomed hair texture), golden/tan with a lighter chest and muzzle,
  dark nose, soft floppy ears, brown eyes, as in the reference photos.
- Rig with bones whose names contain `head`, `neck` and `tail` (used for cursor follow and wag).
- Animation clips (names are matched loosely): `Idle` (breathing), `TailWag`, `Run`, `Jump`/`Hop`.
  Missing clips fall back to procedural motion.
- A blink morph target (name containing `blink` or `eyesClosed`). Without it the dog will not blink.

## Photos still needed for a faithful model
We have 3 photos (standing side view, lying on a blanket, lying on its back). Please add:
- straight front view of the face at eye level, and a 3/4 front view,
- left side and right side, full body, standing, camera at shoulder height,
- rear view (tail, hind legs) and a top-down view of the back,
- close-ups: ears (both sides), eyes, nose/muzzle, paws, and the tail in natural light,
- something for scale (shoulder height in cm if possible).
Even, daylight lighting without flash, plain background where possible.
