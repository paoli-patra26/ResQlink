import { useEffect, useRef, useState } from 'react';
import { Canvas, useFrame, type ThreeEvent } from '@react-three/fiber';
import { ContactShadows, Float, MeshDistortMaterial } from '@react-three/drei';
import { MathUtils, type Group, type Mesh } from 'three';

const APRICOT = '#ffb99f';
const APRICOT_DEEP = '#f4a088';
const PEACH = '#ffe0d1';
const BUTTER = '#f5de91';
const POWDER = '#b8d2e6';
const PISTACHIO = '#c7ddaf';
const ROSE = '#f2c5d3';

const TOES: { pos: [number, number, number]; rot: number }[] = [
  { pos: [-0.98, 0.62, 0], rot: 0.35 },
  { pos: [-0.38, 1.05, 0.05], rot: 0.12 },
  { pos: [0.38, 1.05, 0.05], rot: -0.12 },
  { pos: [0.98, 0.62, 0], rot: -0.35 },
];

/**
 * The ResQLink paw: one soft main pad and four toe beans (spheres with a clear-coat sheen).
 * Alive at rest: breathing, toes that wiggle in turn, and a little wave every few seconds.
 * Reacts to the cursor (tilts toward it), grows a touch on hover, and squashes + spins on tap.
 */
function Paw() {
  const root = useRef<Group>(null);
  const pad = useRef<Mesh>(null);
  const toes = useRef<(Mesh | null)[]>([]);
  const [hover, setHover] = useState(false);
  const boop = useRef(0); // 1 → 0 after a tap
  const spin = useRef(0);
  const nextWave = useRef(4);
  const wave = useRef(0);

  useEffect(() => {
    document.body.style.cursor = hover ? 'pointer' : '';
    return () => {
      document.body.style.cursor = '';
    };
  }, [hover]);

  useFrame((state, dt) => {
    const t = state.clock.elapsedTime;
    const g = root.current;
    if (!g) return;
    const k = 1 - Math.exp(-dt * 6);
    // Breathing + hover pop + squash-and-stretch after a tap.
    boop.current = Math.max(0, boop.current - dt * 1.6);
    const b = Math.sin(boop.current * Math.PI) * 0.22;
    const breathe = 1 + Math.sin(t * 1.8) * 0.018;
    const s = (hover ? 1.08 : 1) * breathe;
    g.scale.x = MathUtils.lerp(g.scale.x, s * (1 + b), k);
    g.scale.y = MathUtils.lerp(g.scale.y, s * (1 - b * 0.8), k);
    g.scale.z = MathUtils.lerp(g.scale.z, s, k);
    // A full, eased spin after a tap.
    if (spin.current > 0) {
      spin.current = Math.max(0, spin.current - dt * 1.4);
      const e = 1 - spin.current;
      g.rotation.y = Math.PI * 2 * (1 - Math.pow(1 - e, 3));
    } else g.rotation.y = 0;
    // A small "hello" wave now and then.
    nextWave.current -= dt;
    if (nextWave.current <= 0) {
      wave.current = 1;
      nextWave.current = 5 + Math.random() * 4;
    }
    wave.current = Math.max(0, wave.current - dt * 0.9);
    g.rotation.z = Math.sin((1 - wave.current) * Math.PI * 3) * 0.12 * wave.current;
    // Toe beans wiggle one after another.
    toes.current.forEach((m, i) => {
      if (!m) return;
      const w = Math.max(0, Math.sin(t * 2.4 - i * 0.7));
      m.position.z = TOES[i].pos[2] + w * 0.08;
      m.scale.y = 1 + w * 0.06;
    });
    if (pad.current) pad.current.scale.z = 0.5 + Math.sin(t * 1.8) * 0.01;
  });

  const onTap = (e: ThreeEvent<MouseEvent>) => {
    e.stopPropagation();
    boop.current = 1;
    spin.current = 1;
  };

  return (
    <group ref={root} onPointerOver={() => setHover(true)} onPointerOut={() => setHover(false)} onClick={onTap}>
      <mesh ref={pad} scale={[1.05, 0.88, 0.5]} position={[0, -0.42, 0]} castShadow>
        <sphereGeometry args={[0.92, 64, 64]} />
        <meshPhysicalMaterial color={APRICOT} roughness={0.38} clearcoat={0.45} clearcoatRoughness={0.35} sheen={0.6} sheenColor={PEACH} sheenRoughness={0.5} />
      </mesh>
      {TOES.map((toe, i) => (
        <mesh
          key={i}
          ref={(m) => {
            toes.current[i] = m;
          }}
          position={toe.pos}
          rotation={[0, 0, toe.rot]}
          scale={[0.82, 1, 0.55]}
          castShadow
        >
          <sphereGeometry args={[0.36, 48, 48]} />
          <meshPhysicalMaterial color={i % 2 ? APRICOT : APRICOT_DEEP} roughness={0.38} clearcoat={0.45} clearcoatRoughness={0.35} sheen={0.6} sheenColor={PEACH} />
        </mesh>
      ))}
    </group>
  );
}

function Scene() {
  const group = useRef<Group>(null);
  useFrame((state, delta) => {
    const g = group.current;
    if (!g) return;
    const k = 1 - Math.exp(-delta * 3); // frame-rate independent damping
    const { x, y } = state.pointer;
    g.rotation.y = MathUtils.lerp(g.rotation.y, x * 0.35, k);
    g.rotation.x = MathUtils.lerp(g.rotation.x, -y * 0.25, k);
    g.position.x = MathUtils.lerp(g.position.x, x * 0.15, k);
    g.position.y = MathUtils.lerp(g.position.y, y * 0.1, k);
  });

  return (
    <>
      <ambientLight intensity={0.95} />
      <hemisphereLight args={['#fff6ee', '#f2c5d3', 0.6]} />
      <directionalLight position={[3, 4, 5]} intensity={1.7} color="#fff6ee" castShadow />
      <directionalLight position={[-4, -2, 2]} intensity={0.45} color={ROSE} />
      <pointLight position={[0, 0, 3]} intensity={0.4} color={PEACH} />
      <group ref={group}>
        <Float speed={1.4} rotationIntensity={0.25} floatIntensity={0.6}>
          <group rotation={[0.1, -0.25, -0.18]} scale={1.05}>
            <Paw />
          </group>
        </Float>

        <Float speed={1} rotationIntensity={0.4} floatIntensity={0.8}>
          <mesh position={[1.85, 1.3, -1.2]} scale={0.78}>
            <sphereGeometry args={[1, 48, 48]} />
            <MeshDistortMaterial color={BUTTER} roughness={0.5} distort={0.28} speed={1.2} />
          </mesh>
        </Float>

        <Float speed={0.9} rotationIntensity={0.3} floatIntensity={0.7}>
          <mesh position={[-1.9, -1.35, -0.9]} scale={0.62}>
            <sphereGeometry args={[1, 48, 48]} />
            <MeshDistortMaterial color={POWDER} roughness={0.5} distort={0.3} speed={1} />
          </mesh>
        </Float>

        <Float speed={1.2} rotationIntensity={0.2} floatIntensity={0.5}>
          <mesh position={[1.5, -1.55, 0.2]} scale={0.3}>
            <sphereGeometry args={[1, 32, 32]} />
            <MeshDistortMaterial color={PISTACHIO} roughness={0.5} distort={0.25} speed={1.1} />
          </mesh>
        </Float>

        <Float speed={0.8} rotationIntensity={0.6} floatIntensity={0.3}>
          <mesh rotation={[1.15, 0.2, 0.4]} position={[0, 0, -0.6]}>
            <torusGeometry args={[2.25, 0.025, 16, 128]} />
            <meshStandardMaterial color="#35333c" roughness={0.6} />
          </mesh>
        </Float>
      </group>
      <ContactShadows position={[0, -2.25, 0]} opacity={0.28} scale={7} blur={2.6} far={3.2} color="#35333c" />
    </>
  );
}

/**
 * Interactive 3D paw for the Home hero (decorative; the page never depends on it).
 * The render loop stops whenever the canvas is off-screen.
 */
export default function HeroScene({ className }: { className?: string }) {
  const wrap = useRef<HTMLDivElement>(null);
  const [visible, setVisible] = useState(true);

  useEffect(() => {
    const el = wrap.current;
    if (!el) return;
    const io = new IntersectionObserver(([e]) => setVisible(e.isIntersecting), { rootMargin: '80px' });
    io.observe(el);
    return () => io.disconnect();
  }, []);

  return (
    <div ref={wrap} className={className} aria-hidden>
      <Canvas
        dpr={[1, 1.5]}
        shadows
        frameloop={visible ? 'always' : 'never'}
        camera={{ position: [0, 0, 6.6], fov: 42 }}
        gl={{ alpha: true, antialias: true, powerPreference: 'low-power' }}
        style={{ background: 'transparent' }}
      >
        <Scene />
      </Canvas>
    </div>
  );
}
