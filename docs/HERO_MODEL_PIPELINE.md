# Drakareth Hero Model Pipeline

## Status
The loader foundation is on branch `hero-model-pipeline-v1`. It is **not yet wired into the live renderer** and no placeholder models are being passed off as finished hero assets.

## Model format
Use original fantasy character models exported as **glTF 2.0 GLB**. This format can carry mesh, PBR materials, armature, skin weights, and animation clips in one file.

Recommended asset layout:
```
assets/characters/
  heroes/
    hero-01/
      hero-01.glb
      hero-01.json
    hero-02/
      hero-02.glb
      hero-02.json
  equipment/
    weapons/
    armor/
```

## Model requirements
- One coherent humanoid mesh or cleanly joined mesh parts; no Minecraft cubes or disconnected primitive pile.
- Rigged skeleton with deforming skin weights; no static mannequin-only model.
- Readable fantasy silhouette, strong race identity, natural anatomy, stylized hand-painted / Warcraft III-inspired materials. Make original designs, not ripped Blizzard assets.
- Armor and weapon proportions must fit the body and class; avoid floating plates or clipping through shoulders, hips, knees, and hands.
- Include named animation clips when possible: `Idle`, `Walk`, `Run`, `Attack`, `Cast`, `Hit`, `Death`.
- Keep model origin at feet, consistent height/scale, and name key bones for equipment sockets.

## Loader API
`src/characters/hero-model-loader.js` exports `loadHeroModel({ url, scene, position, scale, rotationY, animationNames })`.
Returned handle exposes `root`, `mixer`, `playAnimation(name)`, `attachEquipment(object, boneName, offset, rotation)`, `update(deltaSeconds)`, and `dispose()`.

## Safe integration sequence
1. Keep current game renderer and multiplayer logic intact.
2. Confirm current renderer uses Three.js and locate its scene / update loop.
3. Add one test hero GLB and load it behind a feature flag or isolated preview.
4. Verify scale, facing, animation, shadows, movement, camera framing, and equipment attachment.
5. Only then switch one selectable hero, retaining a fallback and rollback.
6. Validate all races/classes and browser smoke tests before merging.

## Hero roster
Populate the nine entries with the actual existing Drakareth hero identities, race, class, silhouette, skin palette, armor theme, weapon, and role before generating models. Do not invent replacements for established heroes.
