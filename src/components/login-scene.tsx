import { useEffect, useRef } from "react";
import * as THREE from "three";

type LoginSceneProps = {
  className?: string;
};

export function LoginScene({ className = "" }: LoginSceneProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    let renderer: THREE.WebGLRenderer | null = null;
    try {
      renderer = new THREE.WebGLRenderer({
        canvas,
        antialias: true,
        alpha: false,
        powerPreference: "high-performance",
      });
    } catch {
      return;
    }

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0x0b130e);
    scene.fog = new THREE.FogExp2(0x0b130e, 0.042);

    const host = canvas.parentElement;
    const initialWidth = Math.max(1, host?.clientWidth || window.innerWidth || 800);
    const initialHeight = Math.max(1, host?.clientHeight || window.innerHeight || 600);

    const camera = new THREE.PerspectiveCamera(42, initialWidth / initialHeight, 0.1, 40);
    camera.position.set(0, 0.15, 7.6);

    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setSize(initialWidth, initialHeight, false);
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.12;

    const ambientLight = new THREE.AmbientLight(0xdbe6d5, 0.55);
    scene.add(ambientLight);

    const warmKeyLight = new THREE.DirectionalLight(0xf3ead4, 2.2);
    warmKeyLight.position.set(5, 6, 5.5);
    scene.add(warmKeyLight);

    const rimLight = new THREE.DirectionalLight(0x88ae8b, 0.85);
    rimLight.position.set(-5, -3.5, -4);
    scene.add(rimLight);

    const emeraldPoint = new THREE.PointLight(0xb9d0a4, 3.6, 16, 1.5);
    emeraldPoint.position.set(2.9, 2.1, 3.6);
    scene.add(emeraldPoint);

    const deepGreenPoint = new THREE.PointLight(0x265c3a, 3.8, 16, 1.4);
    deepGreenPoint.position.set(-3.4, -2.4, 2.2);
    scene.add(deepGreenPoint);

    const disposables: Array<{ dispose: () => void }> = [];
    const register = <T extends { dispose: () => void }>(item: T): T => {
      disposables.push(item);
      return item;
    };

    const sculptureGroup = new THREE.Group();
    sculptureGroup.position.set(0.35, 0.2, 0);
    scene.add(sculptureGroup);

    const coreGeometry = register(new THREE.IcosahedronGeometry(1.18, 0));
    const coreMaterial = register(
      new THREE.MeshPhysicalMaterial({
        color: 0x1a3324,
        metalness: 0.72,
        roughness: 0.22,
        clearcoat: 0.92,
        clearcoatRoughness: 0.14,
        flatShading: true,
        emissive: 0x0b1c12,
        emissiveIntensity: 0.35,
      }),
    );
    const coreMesh = new THREE.Mesh(coreGeometry, coreMaterial);
    sculptureGroup.add(coreMesh);

    const wireGeometry = register(new THREE.IcosahedronGeometry(1.22, 0));
    const wireMaterial = register(
      new THREE.MeshBasicMaterial({
        color: 0xb9d0a4,
        wireframe: true,
        transparent: true,
        opacity: 0.2,
      }),
    );
    const wireMesh = new THREE.Mesh(wireGeometry, wireMaterial);
    sculptureGroup.add(wireMesh);

    const innerRingGeometry = register(new THREE.TorusGeometry(1.86, 0.028, 24, 128));
    const innerRingMaterial = register(
      new THREE.MeshPhysicalMaterial({
        color: 0xc5d6b2,
        metalness: 0.88,
        roughness: 0.16,
        clearcoat: 1,
        clearcoatRoughness: 0.1,
      }),
    );
    const innerRing = new THREE.Mesh(innerRingGeometry, innerRingMaterial);
    innerRing.rotation.set(Math.PI * 0.34, Math.PI * 0.14, 0.2);
    sculptureGroup.add(innerRing);

    const midRingGeometry = register(new THREE.TorusGeometry(2.38, 0.018, 24, 144));
    const midRingMaterial = register(
      new THREE.MeshPhysicalMaterial({
        color: 0x7ba17d,
        metalness: 0.82,
        roughness: 0.24,
        clearcoat: 0.85,
        transparent: true,
        opacity: 0.84,
      }),
    );
    const midRing = new THREE.Mesh(midRingGeometry, midRingMaterial);
    midRing.rotation.set(-Math.PI * 0.28, Math.PI * 0.32, 0.45);
    sculptureGroup.add(midRing);

    const outerRingGeometry = register(new THREE.TorusGeometry(2.86, 0.012, 16, 144));
    const outerRingMaterial = register(
      new THREE.MeshStandardMaterial({
        color: 0xf0eedf,
        metalness: 0.65,
        roughness: 0.2,
        transparent: true,
        opacity: 0.42,
      }),
    );
    const outerRing = new THREE.Mesh(outerRingGeometry, outerRingMaterial);
    outerRing.rotation.set(Math.PI * 0.16, -Math.PI * 0.42, -0.35);
    sculptureGroup.add(outerRing);

    const particleCount = 160;
    const positions = new Float32Array(particleCount * 3);
    for (let index = 0; index < particleCount; index += 1) {
      const theta = ((index * 137.508) % 360) * (Math.PI / 180);
      const yNorm = 1 - (index / (particleCount - 1)) * 2;
      const radiusAtY = Math.sqrt(Math.max(0, 1 - yNorm * yNorm));
      const shellRadius = 2.9 + ((index * 17) % 29) * 0.11;
      positions[index * 3] = Math.cos(theta) * radiusAtY * shellRadius;
      positions[index * 3 + 1] = yNorm * shellRadius * 0.85;
      positions[index * 3 + 2] = Math.sin(theta) * radiusAtY * shellRadius;
    }

    const particlesGeometry = register(new THREE.BufferGeometry());
    particlesGeometry.setAttribute("position", new THREE.BufferAttribute(positions, 3));
    const particlesMaterial = register(
      new THREE.PointsMaterial({
        color: 0xb9d0a4,
        size: 0.036,
        transparent: true,
        opacity: 0.56,
        sizeAttenuation: true,
      }),
    );
    const particles = new THREE.Points(particlesGeometry, particlesMaterial);
    scene.add(particles);

    const syncSize = () => {
      const width = Math.max(1, host?.clientWidth || window.innerWidth || 800);
      const height = Math.max(1, host?.clientHeight || window.innerHeight || 600);
      camera.aspect = width / height;
      camera.updateProjectionMatrix();
      renderer?.setSize(width, height, false);
    };

    let resizeObserver: ResizeObserver | null = null;
    if (typeof ResizeObserver !== "undefined" && host) {
      resizeObserver = new ResizeObserver(syncSize);
      resizeObserver.observe(host);
    } else {
      window.addEventListener("resize", syncSize);
    }

    const prefersReducedMotion =
      typeof window.matchMedia === "function" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches;

    if (prefersReducedMotion) {
      coreMesh.rotation.set(0.32, 0.54, 0.1);
      wireMesh.rotation.copy(coreMesh.rotation);
      renderer.render(scene, camera);
      return () => {
        resizeObserver?.disconnect();
        if (!resizeObserver) window.removeEventListener("resize", syncSize);
        for (const item of disposables) item.dispose();
        renderer?.dispose();
      };
    }

    let pointerX = 0;
    let pointerY = 0;
    let smoothX = 0;
    let smoothY = 0;

    const handlePointerMove = (event: PointerEvent) => {
      const width = window.innerWidth || 1;
      const height = window.innerHeight || 1;
      pointerX = (event.clientX / width) * 2 - 1;
      pointerY = -((event.clientY / height) * 2 - 1);
    };
    window.addEventListener("pointermove", handlePointerMove, { passive: true });

    let frameId = 0;
    let lastTime = performance.now();
    let elapsed = 0;

    const animate = (now: number) => {
      frameId = window.requestAnimationFrame(animate);
      const delta = Math.min((now - lastTime) / 1000, 0.05);
      lastTime = now;
      elapsed += delta;

      smoothX += (pointerX - smoothX) * 0.05;
      smoothY += (pointerY - smoothY) * 0.05;

      coreMesh.rotation.y += delta * 0.26;
      coreMesh.rotation.x += delta * 0.14;
      wireMesh.rotation.copy(coreMesh.rotation);

      innerRing.rotation.z += delta * 0.22;
      innerRing.rotation.x = Math.PI * 0.34 + Math.sin(elapsed * 0.45) * 0.08;

      midRing.rotation.y -= delta * 0.18;
      midRing.rotation.z += delta * 0.09;

      outerRing.rotation.x += delta * 0.11;
      outerRing.rotation.y += delta * 0.14;

      particles.rotation.y = elapsed * 0.035;
      particles.rotation.x = Math.sin(elapsed * 0.15) * 0.05;

      sculptureGroup.position.x = 0.35 + smoothX * 0.26;
      sculptureGroup.position.y = 0.2 + smoothY * 0.18 + Math.sin(elapsed * 0.9) * 0.06;
      camera.position.x = smoothX * 0.24;
      camera.position.y = 0.15 + smoothY * 0.16;
      camera.lookAt(0.25, 0.1, 0);

      emeraldPoint.position.x = 2.9 + Math.cos(elapsed * 0.5) * 0.6;
      emeraldPoint.position.y = 2.1 + Math.sin(elapsed * 0.6) * 0.45;

      renderer?.render(scene, camera);
    };

    frameId = window.requestAnimationFrame(animate);

    return () => {
      window.cancelAnimationFrame(frameId);
      window.removeEventListener("pointermove", handlePointerMove);
      resizeObserver?.disconnect();
      if (!resizeObserver) window.removeEventListener("resize", syncSize);
      for (const item of disposables) item.dispose();
      renderer?.dispose();
    };
  }, []);

  return (
    <canvas
      ref={canvasRef}
      className={`login-scene-canvas ${className}`.trim()}
      aria-hidden="true"
    />
  );
}
