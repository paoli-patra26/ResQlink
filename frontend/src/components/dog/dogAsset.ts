/**
 * The ResQLink dog — ONE place that describes the dog asset, so the model can be replaced later
 * without touching the homepage or the theme transition.
 *
 * STATUS: no 3D model of our dog exists yet. Until `VITE_DOG_MODEL_URL` points at a real
 * GLB/GLTF file, every dog surface uses the reference PHOTOGRAPHS of the actual dog
 * (src/assets/dog/*) as a clearly labelled temporary substitute. We do not ship a random
 * downloaded dog model and we do not claim the photos are a 3D reconstruction.
 *
 * Model requirements (see docs/DOG_MODEL.md): glTF 2.0 binary (.glb), Y-up, facing +Z,
 * standing on y = 0, under ~4 MB with Draco/Meshopt compression, a rig with named bones for the
 * head and tail, and (ideally) animation clips listed in CLIPS below plus a blink morph target.
 */
import { useEffect, useState } from 'react';
import resting from '@/assets/dog/reference-resting.jpg';
import standing from '@/assets/dog/reference-standing.jpg';
import belly from '@/assets/dog/reference-belly.jpg';

const configured = (import.meta.env.VITE_DOG_MODEL_URL as string | undefined)?.trim();

export const DOG = {
  name: 'ResQLink dog',
  /** GLB/GLTF to load. Empty = use the photo substitute. */
  modelUrl: configured || '',
  /** Animation clip names we look for, in order of preference (case-insensitive substring match). */
  clips: {
    idle: ['idle', 'breath', 'sit', 'survey'],
    wag: ['wag', 'tail'],
    run: ['run', 'gallop', 'trot', 'walk'],
    hop: ['jump', 'hop', 'leap'],
  },
  /** Bone names (substring, case-insensitive) used for procedural head-follow and tail wag. */
  bones: { head: ['head'], neck: ['neck'], tail: ['tail'] },
  /** Morph targets used for blinking, if the model has them. */
  blinkMorphs: ['blink', 'eyesclosed', 'eye_close', 'eyeclose'],
  /** Reference photographs of the real dog (appearance reference + temporary substitute). */
  photos: {
    portrait: { src: resting, alt: 'A golden-tan rescue dog resting on a blanket, looking up with a soft smile', focus: '72% 42%' },
    standing: { src: standing, alt: 'The same golden-tan dog standing on a wet tiled courtyard', focus: '50% 70%' },
    closeUp: { src: belly, alt: 'The golden-tan dog lying on its back, looking at the camera', focus: '50% 33%' },
  },
  /** Warm coat tones sampled from the reference photos (used behind the dog). */
  coat: { light: '#E9C08A', mid: '#C98E52', deep: '#8E5A2C' },
} as const;

let probe: Promise<boolean> | null = null;

/** True only when a real model file is reachable (Vite's SPA fallback returns HTML for missing files). */
export function checkDogModel(): Promise<boolean> {
  if (!DOG.modelUrl) return Promise.resolve(false);
  probe ??= fetch(DOG.modelUrl, { method: 'HEAD' })
    .then((r) => r.ok && !(r.headers.get('content-type') ?? '').includes('text/html'))
    .catch(() => false);
  return probe;
}

export function useDogModelAvailable() {
  const [ok, setOk] = useState<boolean | null>(DOG.modelUrl ? null : false);
  useEffect(() => {
    let live = true;
    checkDogModel().then((v) => live && setOk(v));
    return () => {
      live = false;
    };
  }, []);
  return ok;
}

export function hasWebGL() {
  try {
    const c = document.createElement('canvas');
    const ctx = c.getContext('webgl2') || c.getContext('webgl');
    (ctx as WebGLRenderingContext | null)?.getExtension('WEBGL_lose_context')?.loseContext();
    return Boolean(ctx);
  } catch {
    return false;
  }
}

export const prefersReducedMotion = () => typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
