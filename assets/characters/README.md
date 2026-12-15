# Drakareth original 3D character assets

This folder is for original, game-ready character assets created for Drakareth. Do not add extracted proprietary Warcraft III/WoW models or textures.

## Target format and requirements
- GLB (glTF 2.0 binary) for browser loading
- Humanoid rig with consistent skeleton/bone names across player heroes
- T-pose or A-pose source; feet at ground origin; forward facing +Z (confirm and normalize during export)
- PBR materials with packed/optimized textures; no external dependencies
- Character mesh budget target: 15k–30k triangles for hero models; LODs later
- Separate mesh/material groups for body, armor, weapon, and optional accessories where practical
- Include idle, walk, run, attack, cast, hit, and death animations or use a shared compatible rig

## Proposed layout

```text
assets/characters/
  manifest.json
  README.md
  heroes/
    hero-01/character.glb
    hero-02/character.glb
    ...
```

## Integration safety
The current game is primarily a single `index.html` renderer. Do not replace the live renderer or merge a model until a test page can load the GLB, verify materials and scale, play animation, and fall back cleanly if loading fails. Preserve existing race/class/gameplay data and use a mapping layer from race/class/hero ID to model URL.

## Status
Pipeline specification only. No finished character GLBs are included yet. Models must be generated or authored, inspected, rigged, and tested before game integration.
