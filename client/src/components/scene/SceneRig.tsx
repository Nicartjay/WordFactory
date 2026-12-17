import { useLayoutEffect } from "react";
import * as THREE from "three";
import { useThree } from "@react-three/fiber";
import { Environment, Lightformer } from "@react-three/drei";
import { FOV, fitCamera } from "./constants";
import { Atmosphere } from "./Atmosphere";

/**
 * Fits the entire 5x5 chunky 3D tray cleanly into any viewport size — tall desktop,
 * portrait phone, or a compact 200px strip above a mobile virtual keyboard.
 */
export function AutoFitCameraRig() {
  const size = useThree((s) => s.size);
  const camera = useThree((s) => s.camera) as THREE.PerspectiveCamera;

  useLayoutEffect(() => {
    const aspect = size.width / Math.max(1, size.height);
    // Rich 3D tabletop angle (72 deg on desktop so chunky sides & carved side letters peek out cleanly,
    // rising slightly only on ultra-short mobile keyboard strips so all 5x5 rows stay legible)
    const { elev, dist } = fitCamera(aspect);

    camera.fov = FOV;
    camera.near = 0.5;
    camera.far = 80;
    camera.position.set(0, Math.sin(elev) * dist, Math.cos(elev) * dist);
    camera.lookAt(0, 0.2, 0);
    camera.updateProjectionMatrix();
  }, [size.width, size.height, camera]);

  return null;
}

/**
 * The warm tabletop studio around the tray: lamp light, reflections and a shadow-catching table. The match arena
 * and the spellbook's board preview both stand the tray in it, so a spell looks the same in either place.
 */
export function StudioScene() {
  return (
    <>
      <AutoFitCameraRig />

      {/* Warm tabletop studio lighting matching WordfactorySonnet2 */}
      <hemisphereLight args={["#fff4e0", "#4a3a2a", 0.58]} />
      <directionalLight
        position={[-4.5, 9, -2.5]}
        intensity={2.3}
        color="#fff0d6"
        castShadow
        shadow-mapSize={[2048, 2048]}
        shadow-normalBias={0.02}
        shadow-camera-left={-4.5}
        shadow-camera-right={4.5}
        shadow-camera-top={4.5}
        shadow-camera-bottom={-4.5}
        shadow-camera-near={1}
        shadow-camera-far={24}
      />

      <Atmosphere />

      <Environment resolution={256} frames={1}>
        <Lightformer
          form="rect"
          intensity={2.2}
          position={[0, 6, 2]}
          rotation-x={Math.PI / 2}
          scale={[8, 5, 1]}
          color="#fff6e6"
        />
        <Lightformer
          form="rect"
          intensity={1.1}
          position={[-6, 2, 0]}
          rotation-y={Math.PI / 2}
          scale={[6, 3, 1]}
          color="#dcecff"
        />
        <Lightformer
          form="rect"
          intensity={0.9}
          position={[6, 2, -2]}
          rotation-y={-Math.PI / 2}
          scale={[6, 3, 1]}
          color="#ffe3c0"
        />
        <Lightformer
          form="ring"
          intensity={1.5}
          position={[0, 3, -6]}
          scale={3}
          color="#ffffff"
        />
      </Environment>

      {/* Subtle shadow-receiving tabletop plane */}
      <mesh
        rotation={[-Math.PI / 2, 0, 0]}
        position={[0, -0.39, 0]}
        receiveShadow
      >
        <planeGeometry args={[28, 28]} />
        <shadowMaterial transparent opacity={0.34} />
      </mesh>
    </>
  );
}
