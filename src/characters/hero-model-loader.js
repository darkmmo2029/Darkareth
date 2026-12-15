/**
 * Drakareth hero model loader (GLB/glTF).
 *
 * This module is intentionally separate from index.html until the current
 * renderer is wired to it. It loads real skinned models, exposes animation
 * updates, and supports attaching class/race equipment to named bones.
 *
 * Model authoring target: glTF 2.0 / GLB, humanoid skeleton, meters, forward +Z
 * (Three.js models commonly face -Z; author/test consistently), clips named
 * Idle, Walk, Run, Attack, Cast, Hit, Death where available.
 */
import * as THREE from "https://cdn.jsdelivr.net/npm/three@0.170.0/build/three.module.js";
import { GLTFLoader } from "https://cdn.jsdelivr.net/npm/three@0.170.0/examples/jsm/loaders/GLTFLoader.js";

const loader = new GLTFLoader();

export async function loadHeroModel({
  url,
  scene,
  position = [0, 0, 0],
  scale = 1,
  rotationY = Math.PI,
  castShadow = true,
  receiveShadow = true,
  animationNames = {},
} = {}) {
  if (!url || typeof url !== "string") throw new TypeError("loadHeroModel requires a model URL");
  if (!scene) throw new TypeError("loadHeroModel requires the active THREE.Scene");

  const gltf = await loader.loadAsync(url);
  const root = gltf.scene;
  root.position.set(...position);
  root.scale.setScalar(scale);
  root.rotation.y = rotationY;

  root.traverse((node) => {
    if (node.isMesh) {
      node.castShadow = castShadow;
      node.receiveShadow = receiveShadow;
      if (node.material) {
        node.material.needsUpdate = true;
      }
    }
  });
  scene.add(root);

  const mixer = gltf.animations.length ? new THREE.AnimationMixer(root) : null;
  const clips = new Map(gltf.animations.map((clip) => [clip.name.toLowerCase(), clip]));
  const actions = new Map();

  if (mixer) {
    for (const [key, requestedName] of Object.entries(animationNames)) {
      const clip = clips.get(String(requestedName).toLowerCase())
        || clips.get(String(key).toLowerCase());
      if (clip) actions.set(key, mixer.clipAction(clip));
    }
    for (const clip of gltf.animations) {
      if (!actions.has(clip.name)) actions.set(clip.name, mixer.clipAction(clip));
    }
  }

  function playAnimation(name, { fade = 0.18, loop = true, restart = false } = {}) {
    if (!mixer) return false;
    const next = actions.get(name) || actions.get(String(name).toLowerCase());
    if (!next) return false;
    next.setLoop(loop ? THREE.LoopRepeat : THREE.LoopOnce, loop ? Infinity : 1);
    if (!loop) next.clampWhenFinished = true;
    if (restart) next.reset();
    for (const action of actions.values()) {
      if (action !== next && action.isRunning()) action.fadeOut(fade);
    }
    next.reset().fadeIn(fade).play();
    return true;
  }

  function attachEquipment(equipmentObject, boneName, offset = [0, 0, 0], rotation = [0, 0, 0]) {
    if (!equipmentObject) throw new TypeError("Equipment object is required");
    let bone = null;
    root.traverse((node) => {
      if (!bone && node.isBone && node.name.toLowerCase() === String(boneName).toLowerCase()) bone = node;
    });
    if (!bone) return false;
    equipmentObject.position.set(...offset);
    equipmentObject.rotation.set(...rotation);
    bone.add(equipmentObject);
    return true;
  }

  return {
    root,
    mixer,
    clips: gltf.animations,
    actions,
    playAnimation,
    attachEquipment,
    update(deltaSeconds) { if (mixer) mixer.update(deltaSeconds); },
    dispose() {
      scene.remove(root);
      root.traverse((node) => {
        if (node.isMesh) {
          node.geometry?.dispose?.();
          const materials = Array.isArray(node.material) ? node.material : [node.material];
          for (const material of materials) material?.dispose?.();
        }
      });
    },
  };
}
