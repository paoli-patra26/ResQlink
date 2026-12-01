/**
 * Loads the dog GLB/GLTF and brings it to life. Lazy-loaded: three.js never ships with the main bundle.
 * Works with whatever the model provides: clips are used when present, otherwise the idle life
 * (breathing, head follow, tail wag, blink) is driven procedurally from named bones / morph targets.
 */
import { Suspense, useEffect, useMemo, useRef } from 'react';
import { Canvas, useFrame } from '@react-three/fiber';
import { ContactShadows, useAnimations, useGLTF } from '@react-three/drei';
import { Box3, MathUtils, Vector3, type Bone, type Group, type Mesh, type Object3D } from 'three';
import { DOG } from './dogAsset';

export type DogAction = 'idle' | 'run' | 'hop';

const find = <T,>(names: readonly string[], list: T[], key: (t: T) => string) =>
  list.find((x) => names.some((n) => key(x).toLowerCase().includes(n)));

function Dog({ url, action, follow }: { url: string; action: DogAction; follow: boolean }) {
  const root = useRef<Group>(null);
  const { scene, animations } = useGLTF(url);
  const model = useMemo(() => scene.clone(true), [scene]);
  const { actions, names } = useAnimations(animations, root);

  // Normalise size: 2 units tall, centred, feet on y = 0.
  const fit = useMemo(() => {
    const box = new Box3().setFromObject(model);
    const size = box.getSize(new Vector3());
    const centre = box.getCenter(new Vector3());
    const s = 2 / Math.max(size.y, 0.0001);
    return { s, offset: new Vector3(-centre.x * s, -box.min.y * s, -centre.z * s) };
  }, [model]);

  const parts = useMemo(() => {
    const bones: Bone[] = [];
    const morphMeshes: Mesh[] = [];
    model.traverse((o: Object3D) => {
      if ((o as Bone).isBone) bones.push(o as Bone);
      const m = o as Mesh;
      if (m.isMesh && m.morphTargetDictionary) morphMeshes.push(m);
      if (m.isMesh) m.castShadow = true;
    });
    const blink = morphMeshes
      .map((m) => {
        const k = Object.keys(m.morphTargetDictionary!).find((n) => DOG.blinkMorphs.some((b) => n.toLowerCase().includes(b)));
        return k ? { mesh: m, index: m.morphTargetDictionary![k] } : null;
      })
      .filter(Boolean) as { mesh: Mesh; index: number }[];
    return {
      head: find(DOG.bones.head, bones, (b) => b.name),
      tail: find(DOG.bones.tail, bones, (b) => b.name),
      blink,
    };
  }, [model]);

  const clip = (kind: keyof typeof DOG.clips) => {
    const n = names.find((x) => DOG.clips[kind].some((c) => x.toLowerCase().includes(c)));
    return n ? actions[n] : undefined;
  };
  const hasWagClip = useMemo(() => names.some((x) => DOG.clips.wag.some((c) => x.toLowerCase().includes(c))), [names]);

  useEffect(() => {
    const a = clip(action) ?? clip('idle');
    a?.reset().fadeIn(0.25).play();
    const wag = action === 'idle' ? clip('wag') : undefined;
    wag?.reset().play();
    return () => {
      a?.fadeOut(0.25);
      wag?.stop();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [action, actions]);

  const nextBlink = useRef(1.5);
  const baseHead = useRef<{ x: number; y: number } | null>(null);
  useFrame((state, dt) => {
    const t = state.clock.elapsedTime;
    const g = root.current;
    if (!g) return;
    // Breathing (subtle chest rise) — idle only.
    const breathe = action === 'idle' ? 1 + Math.sin(t * 2.2) * 0.008 : 1;
    g.scale.set(fit.s, fit.s * breathe, fit.s);
    // Head gently follows the pointer (or drifts when not following).
    if (parts.head) {
      baseHead.current ??= { x: parts.head.rotation.x, y: parts.head.rotation.y };
      const k = 1 - Math.exp(-dt * 4);
      const px = follow ? state.pointer.x : Math.sin(t * 0.5) * 0.4;
      const py = follow ? state.pointer.y : Math.sin(t * 0.37) * 0.2;
      parts.head.rotation.y = MathUtils.lerp(parts.head.rotation.y, baseHead.current.y + px * 0.45, k);
      parts.head.rotation.x = MathUtils.lerp(parts.head.rotation.x, baseHead.current.x - py * 0.25, k);
    }
    // Tail wag when the model has no wag clip.
    if (parts.tail && !hasWagClip) parts.tail.rotation.z = Math.sin(t * (action === 'run' ? 16 : 11)) * 0.45;
    // Blink every few seconds.
    if (parts.blink.length) {
      nextBlink.current -= dt;
      const v = nextBlink.current < 0.12 && nextBlink.current > 0 ? 1 : 0;
      if (nextBlink.current <= 0) nextBlink.current = 2.5 + Math.random() * 3;
      parts.blink.forEach(({ mesh, index }) => (mesh.morphTargetInfluences![index] = v));
    }
  });

  return (
    <group ref={root} position={fit.offset}>
      <primitive object={model} />
    </group>
  );
}

/** The dog on a transparent canvas. `distance` moves the camera (smaller = closer to the dog). */
export default function DogModel({
  url = DOG.modelUrl,
  action = 'idle',
  follow = true,
  distance = 4.2,
  className,
}: {
  url?: string;
  action?: DogAction;
  follow?: boolean;
  distance?: number;
  className?: string;
}) {
  return (
    <Canvas className={className} shadows dpr={[1, 1.75]} camera={{ position: [0, 1.25, distance], fov: 32 }} gl={{ antialias: true, alpha: true }} aria-hidden>
      {/* Local lights only: no HDR download, works offline. */}
      <hemisphereLight args={['#fff6ee', '#c98e52', 0.9]} />
      <ambientLight intensity={0.35} />
      <directionalLight position={[3, 5, 4]} intensity={1.6} castShadow />
      <Suspense fallback={null}>
        <Dog url={url} action={action} follow={follow} />
        <ContactShadows position={[0, 0, 0]} opacity={0.35} scale={6} blur={2.4} far={2} />
      </Suspense>
    </Canvas>
  );
}
