import { useEffect, useRef, useState } from 'react';
import { Canvas, useFrame } from '@react-three/fiber';
import { Float, MeshDistortMaterial } from '@react-three/drei';
import { MathUtils, type Group } from 'three';

const APRICOT = '#ffb99f';
const PEACH = '#ffe0d1';
const BUTTER = '#f5de91';
const POWDER = '#b8d2e6';
const PISTACHIO = '#c7ddaf';
const ROSE = '#f2c5d3';

/** Main pad + four toes, built only from spheres. */
function Paw() {
  const toes: { pos: [number, number, number]; rot: number }[] = [
    { pos: [-0.98, 0.62, 0], rot: 0.35 },
    { pos: [-0.38, 1.05, 0.05], rot: 0.12 },
    { pos: [0.38, 1.05, 0.05], rot: -0.12 },
    { pos: [0.98, 0.62, 0], rot: -0.35 },
  ];
  return (
    <group>
      <mesh scale={[1.05, 0.88, 0.5]} position={[0, -0.42, 0]}>
        <sphereGeometry args={[0.92, 48, 48]} />
        <meshPhysicalMaterial color={APRICOT} roughness={0.42} clearcoat={0.35} clearcoatRoughness={0.4} sheen={0.4} sheenColor={PEACH} />
      </mesh>
      {toes.map((t, i) => (
        <mesh key={i} position={t.pos} rotation={[0, 0, t.rot]} scale={[0.82, 1, 0.55]}>
          <sphereGeometry args={[0.36, 32, 32]} />
          <meshPhysicalMaterial color={i % 2 ? APRICOT : '#ffc8b3'} roughness={0.42} clearcoat={0.35} clearcoatRoughness={0.4} />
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
    g.rotation.y = MathUtils.lerp(g.rotation.y, x * 0.3, k);
    g.rotation.x = MathUtils.lerp(g.rotation.x, -y * 0.22, k);
    g.position.x = MathUtils.lerp(g.position.x, x * 0.18, k);
    g.position.y = MathUtils.lerp(g.position.y, y * 0.12, k);
  });

  return (
    <>
      <ambientLight intensity={1.15} />
      <directionalLight position={[3, 4, 5]} intensity={1.6} color="#fff6ee" />
      <directionalLight position={[-4, -2, 2]} intensity={0.45} color={ROSE} />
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
    </>
  );
}

/**
 * Cursor-reactive 3D paw for the Home hero. Decorative only.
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
        frameloop={visible ? 'always' : 'never'}
        camera={{ position: [0, 0, 6.2], fov: 42 }}
        gl={{ alpha: true, antialias: true, powerPreference: 'low-power' }}
        style={{ background: 'transparent' }}
      >
        <Scene />
      </Canvas>
    </div>
  );
}
